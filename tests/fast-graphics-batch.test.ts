import { describe, expect, it, vi } from 'vitest';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch';

const CMD_ARC = 0;
const CMD_BEGIN_PATH = 1;
const CMD_CLOSE_PATH = 2;
const CMD_FILL_RECT = 3;
const CMD_LINE_TO = 4;
const CMD_MOVE_TO = 5;
const CMD_LINE_STYLE = 6;
const CMD_FILL_STYLE = 7;
const CMD_FILL_PATH = 8;
const CMD_STROKE_PATH = 9;
const CMD_FILL_TRIANGLE = 10;
const CMD_STROKE_TRIANGLE = 11;
const CMD_SAVE = 14;
const CMD_RESTORE = 15;
const CMD_TRANSLATE = 16;
const CMD_SCALE = 17;
const CMD_ROTATE = 18;
const CMD_GRADIENT_FILL_STYLE = 21;
const CMD_GRADIENT_LINE_STYLE = 22;

function countCommandOpcodes(
  buf: ReadonlyArray<number | boolean>,
  targetOpcode: number,
): number {
  let count = 0;
  let i = 0;
  while (i < buf.length) {
    const cmd = buf[i];
    if (cmd === targetOpcode) {
      count += 1;
    }
    switch (cmd) {
      case CMD_ARC:
        i += 8;
        break;
      case CMD_BEGIN_PATH:
      case CMD_CLOSE_PATH:
      case CMD_FILL_PATH:
      case CMD_STROKE_PATH:
      case CMD_SAVE:
      case CMD_RESTORE:
        i += 1;
        break;
      case CMD_FILL_RECT:
        i += 5;
        break;
      case CMD_LINE_TO:
      case CMD_MOVE_TO:
      case CMD_FILL_STYLE:
      case CMD_TRANSLATE:
      case CMD_SCALE:
        i += 3;
        break;
      case CMD_LINE_STYLE:
        i += 4;
        break;
      case CMD_FILL_TRIANGLE:
      case CMD_STROKE_TRIANGLE:
      case CMD_GRADIENT_LINE_STYLE:
        i += 7;
        break;
      case CMD_ROTATE:
        i += 2;
        break;
      case CMD_GRADIENT_FILL_STYLE:
        i += 9;
        break;
      default:
        throw new Error(`Unexpected command opcode ${String(cmd)} at index ${i}`);
    }
  }
  expect(i).toBe(buf.length);
  return count;
}

interface MockBatch {
  start: number;
  count: number;
}

interface FlushedSnapshot {
  readonly vertexCount: number;
  readonly f32: Float32Array;
  readonly u32: Uint32Array;
  readonly batchStart: number;
  readonly batchCount: number;
}

interface MockPipelineShaderAttribute {
  readonly name: string;
  readonly size?: number;
  readonly type?: number;
  readonly normalized?: boolean;
  readonly offset?: number;
}

interface MockPipeline {
  readonly vertexCapacity: number;
  readonly vertexData: ArrayBuffer;
  readonly vertexViewF32: Float32Array;
  readonly vertexViewU32: Uint32Array;
  readonly currentShader: {
    vertexComponentCount: number;
    vertexSize?: number;
    attributes?: unknown;
  };
  topology?: number;
  vertexCount: number;
  currentBatch: MockBatch | null;
  currentUnit: number;
  readonly flushes: FlushedSnapshot[];
  setTexture2DCalls: number;
  onBatch?: (() => void) | undefined;
  shouldFlush(amount?: number): boolean;
  flush(isPostFlush?: boolean): MockPipeline;
  setTexture2D(texture?: unknown): number;
}

const PHASER_MULTI_PIPELINE_ATTRIBUTES: ReadonlyArray<MockPipelineShaderAttribute> = [
  { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
  { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
  { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
  { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
  { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
];

function createMockPipeline(
  vertexCapacity = 1024,
  options?: {
    vertexComponentCount?: number;
    vertexSize?: number;
    attributes?: unknown;
    topology?: number;
    initialVertexCount?: number;
    onBatch?: () => void;
    initialUnit?: number;
    nextUnitOnSetTexture?: number;
  },
): MockPipeline {
  const comps = options?.vertexComponentCount ?? 7;
  const slots = Math.max(vertexCapacity, 3) * Math.max(comps, 7);
  const vertexData = new ArrayBuffer(slots * 4);
  const vertexViewF32 = new Float32Array(vertexData);
  const vertexViewU32 = new Uint32Array(vertexData);
  const flushes: FlushedSnapshot[] = [];
  const nextUnit = options?.nextUnitOnSetTexture ?? 0;

  const currentShader: {
    vertexComponentCount: number;
    vertexSize?: number;
    attributes?: unknown;
  } = { vertexComponentCount: comps };
  if (options && 'vertexSize' in options) {
    currentShader.vertexSize = options.vertexSize;
  }
  if (options && 'attributes' in options) {
    currentShader.attributes = options.attributes;
  }

  const pipeline: MockPipeline = {
    vertexCapacity,
    vertexData,
    vertexViewF32,
    vertexViewU32,
    currentShader,
    vertexCount: options?.initialVertexCount ?? 0,
    currentBatch: null,
    currentUnit: options?.initialUnit ?? 0,
    flushes,
    setTexture2DCalls: 0,
    onBatch:
      options && 'onBatch' in options
        ? options.onBatch
        : function () {
            // Phaser default empty hook
          },
    shouldFlush(amount = 0): boolean {
      return this.vertexCount + amount > this.vertexCapacity;
    },
    flush(): MockPipeline {
      if (this.vertexCount > 0) {
        const usedSlots = this.vertexCount * this.currentShader.vertexComponentCount;
        flushes.push({
          vertexCount: this.vertexCount,
          f32: new Float32Array(this.vertexViewF32.subarray(0, usedSlots)),
          u32: new Uint32Array(this.vertexViewU32.subarray(0, usedSlots)),
          batchStart: this.currentBatch?.start ?? 0,
          batchCount: this.currentBatch?.count ?? 0,
        });
        this.vertexCount = 0;
        this.currentBatch = null;
        this.currentUnit = 0;
      }
      return this;
    },
    setTexture2D(): number {
      this.setTexture2DCalls += 1;
      this.currentBatch = { start: this.vertexCount, count: 0 };
      this.currentUnit = nextUnit;
      return nextUnit;
    },
  };
  if (options && 'topology' in options) {
    pipeline.topology = options.topology;
  }

  return pipeline;
}

interface Matrix2DPlain {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

interface MockCamera {
  alpha: number;
  scrollX: number;
  scrollY: number;
  matrix: Matrix2DPlain | { matrix: Float32Array };
  readonly renderList: unknown[];
  addToRenderList: ReturnType<typeof vi.fn<(child: unknown) => void>>;
}

function createMockCamera(overrides?: Partial<Omit<MockCamera, 'renderList' | 'addToRenderList'>>): MockCamera {
  const renderList: unknown[] = [];
  const addToRenderList = vi.fn<(child: unknown) => void>((child: unknown) => {
    renderList.push(child);
  });
  return {
    alpha: overrides?.alpha ?? 1,
    scrollX: overrides?.scrollX ?? 0,
    scrollY: overrides?.scrollY ?? 0,
    matrix: overrides?.matrix ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    renderList,
    addToRenderList,
  };
}

interface MockRenderer {
  readonly pipelines: {
    set: ReturnType<typeof vi.fn<(pipeline: unknown, gameObject?: unknown) => MockPipeline>>;
    preBatch: ReturnType<typeof vi.fn<(gameObject?: unknown) => void>>;
    postBatch: ReturnType<typeof vi.fn<(gameObject?: unknown) => void>>;
  };
}

function createMockRenderer(pipeline: MockPipeline): MockRenderer {
  return {
    pipelines: {
      set: vi.fn<(pipeline: unknown, gameObject?: unknown) => MockPipeline>(() => pipeline),
      preBatch: vi.fn<(gameObject?: unknown) => void>(),
      postBatch: vi.fn<(gameObject?: unknown) => void>(),
    },
  };
}

interface FakePhaserGraphics {
  commandBuffer: Array<number | boolean>;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  scrollFactorX: number;
  scrollFactorY: number;
  alpha: number;
  pipeline: unknown;
  hasPostPipeline: boolean;
  defaultFillColor: number;
  defaultFillAlpha: number;
  defaultStrokeWidth: number;
  defaultStrokeColor: number;
  defaultStrokeAlpha: number;
  _lineWidth: number;
  clear: () => FakePhaserGraphics;
  fillStyle: (color: number, alpha?: number) => FakePhaserGraphics;
  fillGradientStyle: (
    tl: number,
    tr: number,
    bl: number,
    br: number,
    atl?: number,
    atr?: number,
    abl?: number,
    abr?: number,
  ) => FakePhaserGraphics;
  lineStyle: (lineWidth: number, color: number, alpha?: number) => FakePhaserGraphics;
  lineGradientStyle: (
    lineWidth: number,
    tl: number,
    tr: number,
    bl: number,
    br: number,
    alpha?: number,
  ) => FakePhaserGraphics;
  fillTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => FakePhaserGraphics;
  fillRect: (x: number, y: number, width: number, height: number) => FakePhaserGraphics;
  fillPoint: (x: number, y: number, size?: number) => FakePhaserGraphics;
  strokeRect: (x: number, y: number, width: number, height: number) => FakePhaserGraphics;
  strokeTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => FakePhaserGraphics;
  beginPath: () => FakePhaserGraphics;
  closePath: () => FakePhaserGraphics;
  moveTo: (x: number, y: number) => FakePhaserGraphics;
  lineTo: (x: number, y: number) => FakePhaserGraphics;
  arc: (
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ) => FakePhaserGraphics;
  slice: (
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
    overshoot?: number,
  ) => FakePhaserGraphics;
  fillPath: () => FakePhaserGraphics;
  fill: () => FakePhaserGraphics;
  strokePath: () => FakePhaserGraphics;
  stroke: () => FakePhaserGraphics;
  save: () => FakePhaserGraphics;
  restore: () => FakePhaserGraphics;
  translateCanvas: (x: number, y: number) => FakePhaserGraphics;
  scaleCanvas: (x: number, y: number) => FakePhaserGraphics;
  rotateCanvas: (radians: number) => FakePhaserGraphics;
  renderWebGL: (
    renderer: unknown,
    src: unknown,
    camera: unknown,
    parentMatrix?: unknown,
  ) => void;
  renderCanvas: (
    renderer: unknown,
    src: unknown,
    camera: unknown,
    parentMatrix?: unknown,
    renderTargetCtx?: unknown,
    allowClip?: boolean,
  ) => void;
  preDestroy: () => void;
}

function createFakePhaserGraphics(options?: {
  pipeline?: unknown;
  initialCommandBuffer?: Array<number | boolean>;
  onOrigRenderWebGL?: (
    renderer: unknown,
    src: FakePhaserGraphics,
    camera: unknown,
    parentMatrix?: unknown,
  ) => void;
  onOrigRenderCanvas?: (
    renderer: unknown,
    src: FakePhaserGraphics,
    camera: unknown,
    parentMatrix?: unknown,
    renderTargetCtx?: unknown,
    allowClip?: boolean,
  ) => void;
  onOrigPreDestroy?: () => void;
}): FakePhaserGraphics {
  const gfx: FakePhaserGraphics = {
    // Matches Phaser.GameObjects.Graphics constructor initial commandBuffer
    commandBuffer: options?.initialCommandBuffer ?? [
      CMD_LINE_STYLE,
      1,
      0,
      0,
      CMD_FILL_STYLE,
      0,
      0,
    ],
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    scrollFactorX: 1,
    scrollFactorY: 1,
    alpha: 1,
    pipeline: options?.pipeline ?? null,
    hasPostPipeline: false,
    defaultFillColor: -1,
    defaultFillAlpha: 1,
    defaultStrokeWidth: 1,
    defaultStrokeColor: -1,
    defaultStrokeAlpha: 1,
    _lineWidth: 1,
    clear() {
      this.commandBuffer.length = 0;
      if (this.defaultFillColor > -1) {
        this.fillStyle(this.defaultFillColor, this.defaultFillAlpha);
      }
      if (this.defaultStrokeColor > -1) {
        this.lineStyle(
          this.defaultStrokeWidth,
          this.defaultStrokeColor,
          this.defaultStrokeAlpha,
        );
      }
      return this;
    },
    fillStyle(color: number, alpha = 1) {
      this.commandBuffer.push(CMD_FILL_STYLE, color, alpha);
      return this;
    },
    fillGradientStyle(
      tl: number,
      tr: number,
      bl: number,
      br: number,
      atl = 1,
      atr = atl,
      abl = atl,
      abr = atl,
    ) {
      this.commandBuffer.push(CMD_GRADIENT_FILL_STYLE, atl, atr, abl, abr, tl, tr, bl, br);
      return this;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      this.commandBuffer.push(CMD_LINE_STYLE, lineWidth, color, alpha);
      this._lineWidth = lineWidth;
      return this;
    },
    lineGradientStyle(
      lineWidth: number,
      tl: number,
      tr: number,
      bl: number,
      br: number,
      alpha = 1,
    ) {
      this.commandBuffer.push(CMD_GRADIENT_LINE_STYLE, lineWidth, alpha, tl, tr, bl, br);
      return this;
    },
    fillTriangle(x0, y0, x1, y1, x2, y2) {
      this.commandBuffer.push(CMD_FILL_TRIANGLE, x0, y0, x1, y1, x2, y2);
      return this;
    },
    fillRect(x, y, width, height) {
      this.commandBuffer.push(CMD_FILL_RECT, x, y, width, height);
      return this;
    },
    fillPoint(x, y, size) {
      let s = size;
      let px = x;
      let py = y;
      if (!s || s < 1) {
        s = 1;
      } else {
        px -= s / 2;
        py -= s / 2;
      }
      this.commandBuffer.push(CMD_FILL_RECT, px, py, s, s);
      return this;
    },
    // Matches Phaser 3.90 Graphics.prototype.strokeRect exactly (delegates to beginPath/moveTo/lineTo/strokePath)
    strokeRect(x, y, width, height) {
      const half = this._lineWidth / 2;
      const minx = x - half;
      const maxx = x + half;
      this.beginPath();
      this.moveTo(x, y);
      this.lineTo(x, y + height);
      this.strokePath();
      this.beginPath();
      this.moveTo(x + width, y);
      this.lineTo(x + width, y + height);
      this.strokePath();
      this.beginPath();
      this.moveTo(minx, y);
      this.lineTo(maxx + width, y);
      this.strokePath();
      this.beginPath();
      this.moveTo(minx, y + height);
      this.lineTo(maxx + width, y + height);
      this.strokePath();
      return this;
    },
    strokeTriangle(x0, y0, x1, y1, x2, y2) {
      this.commandBuffer.push(11, x0, y0, x1, y1, x2, y2);
      return this;
    },
    beginPath() {
      this.commandBuffer.push(CMD_BEGIN_PATH);
      return this;
    },
    closePath() {
      this.commandBuffer.push(CMD_CLOSE_PATH);
      return this;
    },
    moveTo(x, y) {
      this.commandBuffer.push(CMD_MOVE_TO, x, y);
      return this;
    },
    lineTo(x, y) {
      this.commandBuffer.push(CMD_LINE_TO, x, y);
      return this;
    },
    arc(x, y, radius, startAngle, endAngle, anticlockwise = false, overshoot = 0) {
      this.commandBuffer.push(CMD_ARC, x, y, radius, startAngle, endAngle, anticlockwise, overshoot);
      return this;
    },
    slice(x, y, radius, startAngle, endAngle, anticlockwise = false, overshoot = 0) {
      this.commandBuffer.push(
        CMD_BEGIN_PATH,
        CMD_MOVE_TO,
        x,
        y,
        CMD_ARC,
        x,
        y,
        radius,
        startAngle,
        endAngle,
        anticlockwise,
        overshoot,
        CMD_CLOSE_PATH,
      );
      return this;
    },
    fillPath() {
      this.commandBuffer.push(CMD_FILL_PATH);
      return this;
    },
    fill() {
      return this.fillPath();
    },
    strokePath() {
      this.commandBuffer.push(CMD_STROKE_PATH);
      return this;
    },
    stroke() {
      return this.strokePath();
    },
    save() {
      this.commandBuffer.push(CMD_SAVE);
      return this;
    },
    restore() {
      this.commandBuffer.push(CMD_RESTORE);
      return this;
    },
    translateCanvas(x, y) {
      this.commandBuffer.push(CMD_TRANSLATE, x, y);
      return this;
    },
    scaleCanvas(x, y) {
      this.commandBuffer.push(17, x, y);
      return this;
    },
    rotateCanvas(radians) {
      this.commandBuffer.push(18, radians);
      return this;
    },
    renderWebGL(renderer, src, camera, parentMatrix) {
      options?.onOrigRenderWebGL?.(renderer, src as FakePhaserGraphics, camera, parentMatrix);
    },
    renderCanvas(renderer, src, camera, parentMatrix, renderTargetCtx, allowClip) {
      options?.onOrigRenderCanvas?.(
        renderer,
        src as FakePhaserGraphics,
        camera,
        parentMatrix,
        renderTargetCtx,
        allowClip,
      );
    },
    preDestroy() {
      this.commandBuffer = [];
      options?.onOrigPreDestroy?.();
    },
  };

  return gfx;
}

function readVertex(
  f32: Float32Array,
  u32: Uint32Array,
  vertexIndex: number,
): {
  x: number;
  y: number;
  u: number;
  v: number;
  unit: number;
  tintEffect: number;
  tint: number;
} {
  const off = vertexIndex * 7;
  return {
    x: f32[off]!,
    y: f32[off + 1]!,
    u: f32[off + 2]!,
    v: f32[off + 3]!,
    unit: f32[off + 4]!,
    tintEffect: f32[off + 5]!,
    tint: u32[off + 6]!,
  };
}

/**
 * Independent reference implementation of Phaser 3.90 GetCalcMatrix + TransformMatrix
 * for exact numerical verification of affine transforms and parentMatrix composition.
 */
function referenceTransformPoint(
  px: number,
  py: number,
  src: {
    x: number;
    y: number;
    rotation: number;
    scaleX: number;
    scaleY: number;
    scrollFactorX: number;
    scrollFactorY: number;
  },
  camera: {
    scrollX: number;
    scrollY: number;
    matrix: Matrix2DPlain;
  },
  parentMatrix?: Matrix2DPlain,
): { x: number; y: number } {
  const sin = Math.sin(src.rotation);
  const cos = Math.cos(src.rotation);
  const spA = cos * src.scaleX;
  const spB = sin * src.scaleX;
  const spC = -sin * src.scaleY;
  const spD = cos * src.scaleY;
  let spE = src.x;
  let spF = src.y;

  let camA = camera.matrix.a;
  let camB = camera.matrix.b;
  let camC = camera.matrix.c;
  let camD = camera.matrix.d;
  let camE = camera.matrix.e;
  let camF = camera.matrix.f;

  if (parentMatrix) {
    const ox = -camera.scrollX * src.scrollFactorX;
    const oy = -camera.scrollY * src.scrollFactorY;
    const pse = ox * camA + oy * camC + camE;
    const psf = ox * camB + oy * camD + camF;

    const na = parentMatrix.a * camA + parentMatrix.b * camC;
    const nb = parentMatrix.a * camB + parentMatrix.b * camD;
    const nc = parentMatrix.c * camA + parentMatrix.d * camC;
    const nd = parentMatrix.c * camB + parentMatrix.d * camD;
    const ne = parentMatrix.e * camA + parentMatrix.f * camC + pse;
    const nf = parentMatrix.e * camB + parentMatrix.f * camD + psf;

    camA = na;
    camB = nb;
    camC = nc;
    camD = nd;
    camE = ne;
    camF = nf;
  } else {
    spE -= camera.scrollX * src.scrollFactorX;
    spF -= camera.scrollY * src.scrollFactorY;
  }

  const calcA = spA * camA + spB * camC;
  const calcB = spA * camB + spB * camD;
  const calcC = spC * camA + spD * camC;
  const calcD = spC * camB + spD * camD;
  const calcE = spE * camA + spF * camC + camE;
  const calcF = spE * camB + spF * camD + camF;

  return {
    x: px * calcA + py * calcC + calcE,
    y: px * calcB + py * calcD + calcF,
  };
}

describe('fastGraphicsBatch', () => {
  it('1. writes exact F32/U32 vertices, UV, unit, tintEffect=2, non-swapped 0xAARRGGBB tint, and batch counts for FAST triangles and rects', () => {
    const pipeline = createMockPipeline(120, { nextUnitOnSetTexture: 2 });
    const renderer = createMockRenderer(pipeline);
    const camera = createMockCamera({ alpha: 0.8 });
    const origWebGL = vi.fn();
    const gfx = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL: origWebGL,
    });
    gfx.alpha = 0.5;

    expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);
    // Constructor default style buffer should be drained cleanly without creating legacy segments
    expect(gfx.commandBuffer.length).toBe(0);

    gfx.fillStyle(0x123456, 0.75);
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);

    gfx.fillStyle(0xabcdef, 1.5); // alpha * 0.4 = 0.6 -> clamped properly
    gfx.fillRect(10, 20, 30, 40);

    // Negative alpha clamps to 0 (no underflow wraparound)
    gfx.fillStyle(0xaa55ff, -0.5);
    gfx.fillTriangle(7, 8, 9, 10, 11, 12);

    // >1 combined alpha clamps to 1 (0xff, no overflow wraparound)
    gfx.fillStyle(0x010203, 5.0);
    gfx.fillTriangle(13, 14, 15, 16, 17, 18);

    expect(gfx.commandBuffer.length).toBe(0);

    gfx.renderWebGL(renderer, gfx, camera);

    expect(origWebGL).not.toHaveBeenCalled();
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(camera.addToRenderList).toHaveBeenCalledWith(gfx);
    expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
    expect(renderer.pipelines.preBatch).toHaveBeenCalledTimes(1);
    expect(renderer.pipelines.postBatch).toHaveBeenCalledTimes(1);
    expect(pipeline.setTexture2DCalls).toBe(1);

    // 1 tri + 2 tris (rect) + 1 tri + 1 tri = 5 tris = 15 vertices
    expect(pipeline.vertexCount).toBe(15);
    expect(pipeline.currentBatch).toEqual({ start: 0, count: 15 });

    // Expected tint for run 0: alpha = 0.75 * (0.8 * 0.5) = 0.3 -> (0.3 * 255) | 0 = 76 = 0x4c
    const expectedTint0 = ((0x4c << 24) | 0x123456) >>> 0;
    const v0 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0);
    const v1 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 1);
    const v2 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 2);

    expect(v0).toEqual({ x: 1, y: 2, u: 0, v: 0, unit: 2, tintEffect: 2, tint: expectedTint0 });
    expect(v1).toEqual({ x: 3, y: 4, u: 0, v: 1, unit: 2, tintEffect: 2, tint: expectedTint0 });
    expect(v2).toEqual({ x: 5, y: 6, u: 1, v: 1, unit: 2, tintEffect: 2, tint: expectedTint0 });

    // Expected tint for rect (run 1): alpha = 1.5 * 0.4 = 0.6 -> (0.6 * 255) | 0 = 153 = 0x99
    // Verify R/B NOT swapped: 0x99abcdef
    const expectedTint1 = ((0x99 << 24) | 0xabcdef) >>> 0;
    const rectExpectedCoords: ReadonlyArray<readonly [number, number, number, number]> = [
      // Tri 1: (10,20), (10,60), (40,60)
      [10, 20, 0, 0],
      [10, 60, 0, 1],
      [40, 60, 1, 1],
      // Tri 2: (10,20), (40,60), (40,20) with Phaser batchQuad UVs (0,0), (1,1), (1,0)
      [10, 20, 0, 0],
      [40, 60, 1, 1],
      [40, 20, 1, 0],
    ];
    for (let i = 0; i < rectExpectedCoords.length; i += 1) {
      const [ex, ey, eu, ev] = rectExpectedCoords[i]!;
      const vert = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 3 + i);
      expect(vert).toEqual({
        x: ex,
        y: ey,
        u: eu,
        v: ev,
        unit: 2,
        tintEffect: 2,
        tint: expectedTint1,
      });
    }

    // Clamped negative alpha -> 0x00aa55ff
    const vNeg = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 9);
    expect(vNeg.tint).toBe(0x00aa55ff);

    // Clamped >1 alpha -> 0xff010203
    const vOver = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 12);
    expect(vOver.tint).toBe(0xff010203);

    // Appending into an already-open pipeline batch preserves existing start and currentUnit
    pipeline.vertexCount = 6;
    pipeline.currentBatch = { start: 3, count: 3 };
    pipeline.currentUnit = 5;
    gfx.clear();
    gfx.fillStyle(0x445566, 1);
    gfx.fillTriangle(0, 0, 2, 0, 1, 2);
    gfx.renderWebGL(renderer, gfx, camera);
    expect(pipeline.setTexture2DCalls).toBe(1); // did not reopen batch
    expect(pipeline.vertexCount).toBe(9);
    expect(pipeline.currentBatch).toEqual({ start: 3, count: 6 });
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 6).unit).toBe(5);
  });

  it('2. matches Phaser GetCalcMatrix for axis-aligned zoom+shake scroll and rotated affine + parentMatrix', () => {
    // 2A: Axis-aligned camera zoom + shake scroll with Float32Array-backed TransformMatrix
    const pipelineA = createMockPipeline(60);
    const rendererA = createMockRenderer(pipelineA);
    const camMatA: Matrix2DPlain = { a: 1.5, b: 0, c: 0, d: 1.25, e: 40, f: -18 };
    const cameraA = createMockCamera({
      scrollX: 120.5,
      scrollY: -34.25,
      matrix: {
        matrix: new Float32Array([camMatA.a, camMatA.b, camMatA.c, camMatA.d, camMatA.e, camMatA.f, 0, 0, 1]),
      },
    });
    const gfxA = createFakePhaserGraphics({ pipeline: pipelineA });
    gfxA.x = 12;
    gfxA.y = -7;
    gfxA.scaleX = 2;
    gfxA.scaleY = 0.5;
    gfxA.scrollFactorX = 0.75;
    gfxA.scrollFactorY = 1.2;
    installFastWebGLGraphicsBatch(gfxA);
    gfxA.clear();
    gfxA.fillStyle(0xffffff, 1);
    const ptsA: ReadonlyArray<readonly [number, number]> = [
      [10, 20],
      [-5.5, 32.25],
      [88, -14],
    ];
    gfxA.fillTriangle(ptsA[0]![0], ptsA[0]![1], ptsA[1]![0], ptsA[1]![1], ptsA[2]![0], ptsA[2]![1]);
    gfxA.renderWebGL(rendererA, gfxA, cameraA);

    for (let i = 0; i < 3; i += 1) {
      const [px, py] = ptsA[i]!;
      const expected = referenceTransformPoint(px, py, gfxA, {
        scrollX: cameraA.scrollX,
        scrollY: cameraA.scrollY,
        matrix: camMatA,
      });
      const actual = readVertex(pipelineA.vertexViewF32, pipelineA.vertexViewU32, i);
      expect(actual.x).toBeCloseTo(expected.x, 4);
      expect(actual.y).toBeCloseTo(expected.y, 4);
    }

    // 2B: General rotated affine + rotated camera + parentMatrix
    const pipelineB = createMockPipeline(60);
    const rendererB = createMockRenderer(pipelineB);
    const camAngle = 0.37;
    const camMatB: Matrix2DPlain = {
      a: Math.cos(camAngle) * 1.4,
      b: Math.sin(camAngle) * 1.4,
      c: -Math.sin(camAngle) * 1.4,
      d: Math.cos(camAngle) * 1.4,
      e: 210,
      f: 95,
    };
    const parentMat: Matrix2DPlain = {
      a: 0.8,
      b: 0.6,
      c: -0.6,
      d: 0.8,
      e: -45,
      f: 62,
    };
    const cameraB = createMockCamera({
      scrollX: 64,
      scrollY: 128,
      matrix: camMatB,
    });
    const gfxB = createFakePhaserGraphics({ pipeline: pipelineB });
    gfxB.x = 33;
    gfxB.y = -19;
    gfxB.rotation = 0.73;
    gfxB.scaleX = 1.7;
    gfxB.scaleY = 0.85;
    gfxB.scrollFactorX = 0.5;
    gfxB.scrollFactorY = 0.25;
    installFastWebGLGraphicsBatch(gfxB);
    gfxB.clear();
    gfxB.fillStyle(0xffaa00, 1);
    const ptsB: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [42.5, -17.25],
      [-23, 61.75],
    ];
    gfxB.fillTriangle(ptsB[0]![0], ptsB[0]![1], ptsB[1]![0], ptsB[1]![1], ptsB[2]![0], ptsB[2]![1]);
    gfxB.renderWebGL(rendererB, gfxB, cameraB, parentMat);

    for (let i = 0; i < 3; i += 1) {
      const [px, py] = ptsB[i]!;
      const expected = referenceTransformPoint(
        px,
        py,
        gfxB,
        {
          scrollX: cameraB.scrollX,
          scrollY: cameraB.scrollY,
          matrix: camMatB,
        },
        parentMat,
      );
      const actual = readVertex(pipelineB.vertexViewF32, pipelineB.vertexViewU32, i);
      expect(actual.x).toBeCloseTo(expected.x, 3);
      expect(actual.y).toBeCloseTo(expected.y, 3);
    }
  });

  it('3. chunks 3,000 triangles across vertexCapacity=99 with exact flushes and zero vertex loss or overflow', () => {
    const pipeline = createMockPipeline(99);
    const renderer = createMockRenderer(pipeline);
    const camera = createMockCamera();
    const gfx = createFakePhaserGraphics({ pipeline });

    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    const totalTris = 3000;
    for (let t = 0; t < totalTris; t += 1) {
      if (t % 250 === 0) {
        gfx.fillStyle((t * 17) & 0xffffff, 1);
      }
      gfx.fillTriangle(t, t + 0.25, t + 0.5, t + 0.75, t + 1, t + 1.25);
    }

    gfx.renderWebGL(renderer, gfx, camera);

    // 3000 tris = 9000 verts; capacity 99 = 33 tris per flush -> 90 flushes (8910 verts) + 90 verts buffered
    expect(pipeline.flushes.length).toBe(90);
    expect(pipeline.vertexCount).toBe(90);
    expect(pipeline.currentBatch).toEqual({ start: 0, count: 90 });
    expect(pipeline.setTexture2DCalls).toBe(91);

    // Flush the remaining tail and verify EVERY SINGLE triangle in order
    pipeline.flush();
    expect(pipeline.flushes.length).toBe(91);

    let verifiedTri = 0;
    for (const snap of pipeline.flushes) {
      expect(snap.vertexCount).toBeLessThanOrEqual(99);
      expect(snap.vertexCount % 3).toBe(0);
      expect(snap.batchStart).toBe(0);
      expect(snap.batchCount).toBe(snap.vertexCount);

      for (let v = 0; v < snap.vertexCount; v += 3) {
        const expectedColor = ((Math.floor(verifiedTri / 250) * 250 * 17) & 0xffffff) >>> 0;
        const expectedTint = ((0xff << 24) | expectedColor) >>> 0;

        const a = readVertex(snap.f32, snap.u32, v);
        const b = readVertex(snap.f32, snap.u32, v + 1);
        const c = readVertex(snap.f32, snap.u32, v + 2);

        expect(a.x).toBe(verifiedTri);
        expect(a.y).toBe(verifiedTri + 0.25);
        expect(b.x).toBe(verifiedTri + 0.5);
        expect(b.y).toBe(verifiedTri + 0.75);
        expect(c.x).toBe(verifiedTri + 1);
        expect(c.y).toBe(verifiedTri + 1.25);
        expect(a.tint).toBe(expectedTint);
        expect(b.tint).toBe(expectedTint);
        expect(c.tint).toBe(expectedTint);

        verifiedTri += 1;
      }
    }
    expect(verifiedTri).toBe(totalTris);

    // Also test non-multiple-of-3 vertexCapacity (100 -> max 99 verts per chunk)
    const pipeline100 = createMockPipeline(100);
    const renderer100 = createMockRenderer(pipeline100);
    gfx.clear();
    gfx.fillStyle(0xffffff, 1);
    for (let i = 0; i < 67; i += 1) {
      gfx.fillTriangle(i, 0, i, 1, i + 1, 1);
    }
    gfx.renderWebGL(renderer100, gfx, camera);
    // 67 tris = 33 + 33 + 1 -> 2 flushes of 99 verts + 3 verts left
    expect(pipeline100.flushes.length).toBe(2);
    expect(pipeline100.flushes[0]!.vertexCount).toBe(99);
    expect(pipeline100.flushes[1]!.vertexCount).toBe(99);
    expect(pipeline100.vertexCount).toBe(3);
  });

  it('4. coalesces redundant fillStyle and same-color runs with exact Float64 alpha (0.3, 0.6*(1/3)=50, NaN) and preserves zero-area fillRect via SEG_ZERO_RECT', () => {
    const materialized: Array<number | boolean> = [];
    const gfx = createFakePhaserGraphics({
      onOrigRenderCanvas(_r, src) {
        materialized.push(...src.commandBuffer);
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    // Redundant fillStyle before first draw + repeated identical 0.3 alpha
    gfx.fillStyle(0x111111, 0.2);
    gfx.fillStyle(0x222222, 0.5);
    gfx.fillStyle(0xff00aa, 0.3);
    // Include coordinate value 7 (= CMD_FILL_STYLE) to verify structural opcode walking
    gfx.fillTriangle(7, 0, 1, 0, 0, 1);

    // Identical style again -> must coalesce into run 0
    gfx.fillStyle(0xff00aa, 0.3);
    gfx.fillTriangle(2, 0, 3, 0, 2, 1);

    // Switch style away and back without drawing -> must STILL coalesce into run 0
    gfx.fillStyle(0x00ff00, 0.9);
    gfx.fillStyle(0xff00aa, 0.3);
    gfx.fillTriangle(4, 0, 5, 0, 4, 1);

    const stats = getFastWebGLGraphicsBatchStats(gfx);
    expect(stats).not.toBeNull();
    expect(stats?.triCount).toBe(3);
    expect(stats?.runCount).toBe(1);
    expect(stats?.segCount).toBe(1);

    // Verify materialized commandBuffer contains ONLY ONE CMD_FILL_STYLE opcode (walking by stride)
    gfx.renderCanvas({}, gfx, createMockCamera());
    expect(countCommandOpcodes(materialized, CMD_FILL_STYLE)).toBe(1);
    expect(countCommandOpcodes(materialized, CMD_FILL_TRIANGLE)).toBe(3);
    expect(materialized[0]).toBe(CMD_FILL_STYLE);
    expect(materialized[1]).toBe(0xff00aa);
    // Exact Float64 preservation (not Math.fround(0.3) = 0.30000001192092896)
    expect(materialized[2]).toBe(0.3);
    // 3 (FILL_STYLE) + 3 * 7 (FILL_TRIANGLE) = 24 tokens
    expect(materialized.length).toBe(24);
    expect(materialized[3]).toBe(CMD_FILL_TRIANGLE);
    expect(materialized[10]).toBe(CMD_FILL_TRIANGLE);
    expect(materialized[17]).toBe(CMD_FILL_TRIANGLE);

    // Zero-area fillRects (w=0 or h=0) must NOT be dropped and must NOT pollute WebGL LEGACY (stored in SEG_ZERO_RECT)
    materialized.length = 0;
    gfx.clear();
    gfx.fillStyle(0xff00aa, 0.3);
    gfx.fillRect(10, 10, 0, 20);
    gfx.fillRect(10, 10, 20, 0);
    gfx.fillRect(10, 10, 0, 0);
    const zeroRectStats = getFastWebGLGraphicsBatchStats(gfx);
    expect(zeroRectStats?.triCount).toBe(0);
    expect(zeroRectStats?.hasLegacySeg).toBe(false);
    gfx.renderCanvas({}, gfx, createMockCamera());
    expect(countCommandOpcodes(materialized, CMD_FILL_RECT)).toBe(3);
    expect(materialized).toEqual([
      CMD_FILL_STYLE,
      0xff00aa,
      0.3,
      CMD_FILL_RECT,
      10,
      10,
      0,
      20,
      CMD_FILL_RECT,
      10,
      10,
      20,
      0,
      CMD_FILL_RECT,
      10,
      10,
      0,
      0,
    ]);

    // Float64 alpha precision: 0.6 * (1/3) * 255 = 50.99999999999999 -> |0 = 50 (NOT Float32 51!)
    const pipeline = createMockPipeline(60);
    const renderer = createMockRenderer(pipeline);
    const camOneThird = createMockCamera({ alpha: 1 / 3 });
    const gfxPrec = createFakePhaserGraphics({ pipeline });
    installFastWebGLGraphicsBatch(gfxPrec);
    gfxPrec.clear();
    gfxPrec.fillStyle(0x123456, 0.6);
    gfxPrec.fillTriangle(0, 0, 1, 0, 0, 1);
    gfxPrec.renderWebGL(renderer, gfxPrec, camOneThird);
    const vPrec = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0);
    expect((vPrec.tint >>> 24) & 0xff).toBe(50);
    expect(vPrec.tint & 0xffffff).toBe(0x123456);

    // Repeated NaN alpha (consecutive and after unused style switch) must NOT split runs
    const gfxNaN = createFakePhaserGraphics({ pipeline });
    installFastWebGLGraphicsBatch(gfxNaN);
    gfxNaN.clear();
    gfxNaN.fillStyle(0x445566, Number.NaN);
    gfxNaN.fillTriangle(0, 0, 1, 0, 0, 1);
    gfxNaN.fillStyle(0x445566, Number.NaN);
    gfxNaN.fillTriangle(2, 0, 3, 0, 2, 1);
    gfxNaN.fillStyle(0x112233, 0.5);
    gfxNaN.fillStyle(0x445566, Number.NaN);
    gfxNaN.fillTriangle(4, 0, 5, 0, 4, 1);
    const nanStats = getFastWebGLGraphicsBatchStats(gfxNaN);
    expect(nanStats?.triCount).toBe(3);
    expect(nanStats?.runCount).toBe(1);
    expect(nanStats?.segCount).toBe(1);
  });

  it('5. preserves strict Z-order and style sync across interleaved FAST and LEGACY commands (including fillPath, strokeRect, and fillGradientStyle)', () => {
    const pipeline = createMockPipeline(256);
    const renderer = createMockRenderer(pipeline);
    const camera = createMockCamera();
    const replayLog: Array<
      | { readonly kind: 'legacy'; readonly vertexBefore: number; readonly cmds: ReadonlyArray<number | boolean> }
    > = [];

    const gfx = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL(_renderer, src) {
        const snap = src.commandBuffer.slice();
        replayLog.push({
          kind: 'legacy',
          vertexBefore: pipeline.vertexCount,
          cmds: snap,
        });
        // Simulate legacy renderer emitting 3 vertices per call to prove interleaving in vertex buffer
        if (!pipeline.currentBatch) {
          pipeline.setTexture2D(undefined);
        }
        const off = pipeline.vertexCount * 7;
        pipeline.vertexViewF32[off] = -999; // marker vertex from legacy draw
        pipeline.vertexCount += 3;
        pipeline.currentBatch!.count = pipeline.vertexCount - pipeline.currentBatch!.start;
      },
    });

    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    // Set styles BEFORE FAST #0
    gfx.lineStyle(4, 0x00ff88, 0.75);
    gfx.fillStyle(0x112233, 0.8);

    // SEG 0 (FAST): 14 rects -> 28 tris = 84 verts [0..83] (total 30 tris >= 5*6 so mixed fast path engages)
    for (let i = 0; i < 14; i += 1) {
      gfx.fillRect(i * 12, 0, 10, 10);
    }

    // SEG 1 (LEGACY): path fill -> must receive FILL_STYLE(0x112233, 0.8) AND LINE_STYLE(4, 0x00ff88, 0.75)
    // Emits 3 marker verts [84..86]
    gfx.beginPath();
    gfx.moveTo(1, 1);
    gfx.lineTo(5, 1);
    gfx.lineTo(3, 5);
    gfx.closePath();
    gfx.fillPath();

    // SEG 2 (FAST): 1 triangle -> 3 verts [87..89]
    gfx.fillStyle(0xabcdef, 1);
    gfx.fillTriangle(50, 60, 70, 80, 90, 100);

    // SEG 3 (LEGACY): strokeRect -> must STILL receive LINE_STYLE(4, 0x00ff88, 0.75) and _lineWidth=4!
    // Emits 3 marker verts [90..92]
    gfx.strokeRect(20, 30, 40, 50);

    // SEG 4 (LEGACY continued via fillGradientStyle): gradient fillRect routes to legacy
    gfx.fillGradientStyle(0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 1, 0.5, 0.25, 0.75);
    gfx.fillRect(100, 100, 20, 20);

    // SEG 5 (FAST resumed after fillStyle): 1 triangle -> 3 verts [93..95]
    gfx.fillStyle(0x445566, 1);
    gfx.fillTriangle(200, 201, 202, 203, 204, 205);

    gfx.renderWebGL(renderer, gfx, camera);

    // 2 legacy segments: SEG 1 (after 84 fast verts), and SEG 3+4 merged (after 84+3+3 = 90 verts)
    expect(replayLog.length).toBe(2);
    expect(replayLog[0]!.vertexBefore).toBe(84);
    expect(replayLog[1]!.vertexBefore).toBe(90);

    // Verify LEGACY #1 synced both LINE_STYLE and FILL_STYLE before BEGIN_PATH/FILL_PATH
    expect(replayLog[0]!.cmds).toEqual([
      CMD_LINE_STYLE,
      4,
      0x00ff88,
      0.75,
      CMD_FILL_STYLE,
      0x112233,
      0.8,
      CMD_BEGIN_PATH,
      CMD_MOVE_TO,
      1,
      1,
      CMD_LINE_TO,
      5,
      1,
      CMD_LINE_TO,
      3,
      5,
      CMD_CLOSE_PATH,
      CMD_FILL_PATH,
    ]);

    // Verify LEGACY #2 synced LINE_STYLE(4, 0x00ff88, 0.75) before strokeRect AND included gradient fillRect
    const seg2Cmds = replayLog[1]!.cmds;
    expect(seg2Cmds.slice(0, 7)).toEqual([
      CMD_LINE_STYLE,
      4,
      0x00ff88,
      0.75,
      CMD_FILL_STYLE,
      0xabcdef,
      1,
    ]);
    // Verify strokeRect used _lineWidth = 4 (half = 2 -> minx = 18, maxx + width = 62)
    expect(seg2Cmds).toContain(18);
    expect(seg2Cmds).toContain(62);
    // Verify gradient fill style + rect appeared at the end of legacy segment 2
    expect(seg2Cmds.slice(-14)).toEqual([
      CMD_GRADIENT_FILL_STYLE,
      1,
      0.5,
      0.25,
      0.75,
      0xff0000,
      0x00ff00,
      0x0000ff,
      0xffff00,
      CMD_FILL_RECT,
      100,
      100,
      20,
      20,
    ]);

    // Verify strict Z-order placement in the shared vertex buffer!
    expect(pipeline.vertexCount).toBe(96);
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0).x).toBe(0); // SEG 0 fast rect #0
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 84).x).toBe(-999); // SEG 1 legacy
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 87).x).toBe(50); // SEG 2 fast tri
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 90).x).toBe(-999); // SEG 3+4 legacy
    expect(readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 93).x).toBe(200); // SEG 5 fast tri

    // Original commandBuffer must be restored and empty
    expect(gfx.commandBuffer.length).toBe(0);
  });

  it('6. falls back to legacy command stream on save/translateCanvas/restore and cleanly recovers FAST path & defaultFillColor after clear()', () => {
    const pipeline = createMockPipeline(128);
    const renderer = createMockRenderer(pipeline);
    const camera = createMockCamera();
    const legacySnapshots: Array<ReadonlyArray<number | boolean>> = [];

    const gfx = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL(_renderer, src) {
        legacySnapshots.push(src.commandBuffer.slice());
      },
    });
    gfx.defaultFillColor = 0x336699;
    gfx.defaultFillAlpha = 0.5;

    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    gfx.fillStyle(0xff0000, 1);
    gfx.save();
    gfx.translateCanvas(15, 25);
    gfx.fillStyle(0x00ff00, 0.75);
    gfx.fillRect(0, 0, 10, 20);
    gfx.restore();
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);

    expect(getFastWebGLGraphicsBatchStats(gfx)?.hasCanvasTransform).toBe(true);
    expect(getFastWebGLGraphicsBatchStats(gfx)?.triCount).toBe(0);

    gfx.renderWebGL(renderer, gfx, camera);
    expect(legacySnapshots.length).toBe(1);
    expect(legacySnapshots[0]).toEqual([
      CMD_FILL_STYLE,
      0xff0000,
      1,
      CMD_SAVE,
      CMD_TRANSLATE,
      15,
      25,
      CMD_FILL_STYLE,
      0x00ff00,
      0.75,
      CMD_FILL_RECT,
      0,
      0,
      10,
      20,
      CMD_RESTORE,
      CMD_FILL_TRIANGLE,
      1,
      2,
      3,
      4,
      5,
      6,
    ]);

    // After clear(): canvas transform flag resets, defaultFillColor/defaultFillAlpha take effect, FAST path resumes!
    gfx.clear();
    expect(getFastWebGLGraphicsBatchStats(gfx)?.hasCanvasTransform).toBe(false);

    gfx.fillTriangle(2, 3, 4, 5, 6, 7); // no explicit fillStyle -> uses defaultFillColor 0x336699 @ 0.5
    gfx.renderWebGL(renderer, gfx, camera);

    expect(legacySnapshots.length).toBe(1); // did NOT fall back to legacy!
    expect(pipeline.vertexCount).toBe(3);
    const v0 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0);
    // alpha = 0.5 -> (0.5 * 255) | 0 = 127 = 0x7f
    expect(v0.tint).toBe(((0x7f << 24) | 0x336699) >>> 0);
    expect(v0.x).toBe(2);
    expect(v0.y).toBe(3);
  });

  it('7. materializes all segments in exact Z-order for renderCanvas (and generateTexture) and clears commandBuffer in finally', () => {
    const receivedCalls: Array<{
      readonly cmds: ReadonlyArray<number | boolean>;
      readonly ctx: unknown;
      readonly allowClip: boolean | undefined;
    }> = [];

    const gfx = createFakePhaserGraphics({
      onOrigRenderCanvas(_r, src, _cam, _parent, renderTargetCtx, allowClip) {
        receivedCalls.push({
          cmds: src.commandBuffer.slice(),
          ctx: renderTargetCtx,
          allowClip,
        });
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    gfx.fillStyle(0xff0000, 1);
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);
    gfx.fillPoint(10, 20, 4); // square centered at (10,20) size 4 -> (8,18,4,4) -> 2 tris

    gfx.lineStyle(2, 0x00ff00, 1);
    gfx.beginPath();
    gfx.moveTo(0, 0);
    gfx.lineTo(10, 10);
    gfx.strokePath();

    gfx.fillStyle(0x0000ff, 0.5);
    gfx.fillTriangle(7, 8, 9, 10, 11, 12);

    const fakeCtx = { tag: 'canvas2d-target' };
    gfx.renderCanvas({}, gfx, createMockCamera(), null, fakeCtx, true);

    expect(receivedCalls.length).toBe(1);
    expect(receivedCalls[0]!.ctx).toBe(fakeCtx);
    expect(receivedCalls[0]!.allowClip).toBe(true);
    expect(receivedCalls[0]!.cmds).toEqual([
      // SEG 0 (FAST): 1 tri + fillPoint(10,20,4) restored cleanly as CMD_FILL_RECT
      CMD_FILL_STYLE,
      0xff0000,
      1,
      CMD_FILL_TRIANGLE,
      1,
      2,
      3,
      4,
      5,
      6,
      CMD_FILL_RECT,
      8,
      18,
      4,
      4,
      // SEG 1 (LEGACY): synced LINE_STYLE + FILL_STYLE + path stroke
      CMD_LINE_STYLE,
      2,
      0x00ff00,
      1,
      CMD_FILL_STYLE,
      0xff0000,
      1,
      CMD_BEGIN_PATH,
      CMD_MOVE_TO,
      0,
      0,
      CMD_LINE_TO,
      10,
      10,
      CMD_STROKE_PATH,
      // SEG 2 (FAST): blue triangle
      CMD_FILL_STYLE,
      0x0000ff,
      0.5,
      CMD_FILL_TRIANGLE,
      7,
      8,
      9,
      10,
      11,
      12,
    ]);
    // Restored & cleared after renderCanvas
    expect(gfx.commandBuffer.length).toBe(0);

    // Even if origRenderCanvas throws, commandBuffer is still cleared in finally
    const throwingGfx = createFakePhaserGraphics({
      onOrigRenderCanvas() {
        throw new Error('canvas boom');
      },
    });
    installFastWebGLGraphicsBatch(throwingGfx);
    throwingGfx.clear();
    throwingGfx.fillStyle(0xffffff, 1);
    throwingGfx.fillTriangle(0, 0, 1, 0, 0, 1);
    expect(() => throwingGfx.renderCanvas({}, throwingGfx, createMockCamera())).toThrow(
      'canvas boom',
    );
    expect(throwingGfx.commandBuffer.length).toBe(0);
  });

  it('8. safely falls back to origRenderWebGL for incompatible pipelines and mixed PostFX graphics', () => {
    // 8A: vertexComponentCount !== 7
    const badShaderPipeline = createMockPipeline(60, { vertexComponentCount: 8 });
    const badShaderRenderer = createMockRenderer(badShaderPipeline);
    const camera = createMockCamera();
    const fallbackBufsA: Array<ReadonlyArray<number | boolean>> = [];
    const gfxA = createFakePhaserGraphics({
      pipeline: badShaderPipeline,
      onOrigRenderWebGL(_r, src) {
        fallbackBufsA.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfxA);
    gfxA.clear();
    gfxA.fillStyle(0x123456, 1);
    gfxA.fillTriangle(1, 2, 3, 4, 5, 6);
    gfxA.renderWebGL(badShaderRenderer, gfxA, camera);

    expect(fallbackBufsA.length).toBe(1);
    expect(fallbackBufsA[0]).toEqual([CMD_FILL_STYLE, 0x123456, 1, CMD_FILL_TRIANGLE, 1, 2, 3, 4, 5, 6]);
    expect(badShaderPipeline.vertexCount).toBe(0);
    expect(gfxA.commandBuffer.length).toBe(0);

    // 8B: custom non-empty onBatch hook
    let onBatchRuns = 0;
    const customHookPipeline = createMockPipeline(60, {
      onBatch() {
        onBatchRuns += 1;
      },
    });
    const customHookRenderer = createMockRenderer(customHookPipeline);
    const fallbackBufsB: Array<ReadonlyArray<number | boolean>> = [];
    const gfxB = createFakePhaserGraphics({
      pipeline: customHookPipeline,
      onOrigRenderWebGL(_r, src) {
        fallbackBufsB.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfxB);
    gfxB.clear();
    gfxB.fillStyle(0x654321, 0.5);
    gfxB.fillTriangle(0, 0, 2, 0, 1, 2);
    gfxB.renderWebGL(customHookRenderer, gfxB, camera);

    expect(fallbackBufsB.length).toBe(1);
    expect(customHookPipeline.vertexCount).toBe(0);
    expect(onBatchRuns).toBe(0);
    expect(gfxB.commandBuffer.length).toBe(0);

    // 8C: absent onBatch (undefined) is treated as compatible and uses FAST path
    const noHookPipeline = createMockPipeline(60, { onBatch: undefined });
    const noHookRenderer = createMockRenderer(noHookPipeline);
    const fallbackSpyC = vi.fn();
    const gfxC = createFakePhaserGraphics({
      pipeline: noHookPipeline,
      onOrigRenderWebGL: fallbackSpyC,
    });
    installFastWebGLGraphicsBatch(gfxC);
    gfxC.clear();
    gfxC.fillStyle(0xffffff, 1);
    gfxC.fillTriangle(0, 0, 1, 0, 0, 1);
    gfxC.renderWebGL(noHookRenderer, gfxC, camera);
    expect(fallbackSpyC).not.toHaveBeenCalled();
    expect(noHookPipeline.vertexCount).toBe(3);

    // 8D: hasPostPipeline on mixed FAST + LEGACY invokes origRenderWebGL ONCE with full materialized buffer
    const postPipeline = createMockPipeline(60);
    const postRenderer = createMockRenderer(postPipeline);
    const postFallbacks: Array<ReadonlyArray<number | boolean>> = [];
    const gfxD = createFakePhaserGraphics({
      pipeline: postPipeline,
      onOrigRenderWebGL(_r, src) {
        postFallbacks.push(src.commandBuffer.slice());
      },
    });
    gfxD.hasPostPipeline = true;
    installFastWebGLGraphicsBatch(gfxD);
    gfxD.clear();
    gfxD.fillStyle(0x112233, 1);
    gfxD.fillTriangle(0, 0, 1, 0, 0, 1);
    gfxD.beginPath();
    gfxD.moveTo(0, 0);
    gfxD.lineTo(5, 5);
    gfxD.strokePath();
    gfxD.renderWebGL(postRenderer, gfxD, camera);
    expect(postFallbacks.length).toBe(1);
    expect(postFallbacks[0]![0]).toBe(CMD_FILL_STYLE);
    expect(postFallbacks[0]).toContain(CMD_STROKE_PATH);
    expect(gfxD.commandBuffer.length).toBe(0);
  });

  it('9. releases TypedArrays in preDestroy(), safely returns false on mock GraphicsLike, and is idempotent', () => {
    // 9A: Mock GraphicsLike without commandBuffer / renderWebGL returns false safely
    const mockGraphicsLike = {
      clear: vi.fn(),
      fillStyle: vi.fn(),
      fillTriangle: vi.fn(),
      fillRect: vi.fn(),
    };
    expect(installFastWebGLGraphicsBatch(mockGraphicsLike)).toBe(false);
    expect(installFastWebGLGraphicsBatch(null)).toBe(false);
    expect(installFastWebGLGraphicsBatch(undefined)).toBe(false);
    expect(installFastWebGLGraphicsBatch({})).toBe(false);
    expect(getFastWebGLGraphicsBatchStats(mockGraphicsLike)).toBeNull();

    // 9B: Idempotent installation preserves buffered state and does not double-wrap
    const origPreDestroy = vi.fn();
    const gfx = createFakePhaserGraphics({ onOrigPreDestroy: origPreDestroy });
    expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);

    gfx.fillStyle(0xff0000, 1);
    gfx.fillTriangle(0, 0, 1, 0, 0, 1);
    const renderRef = gfx.renderWebGL;
    const fillTriRef = gfx.fillTriangle;

    expect(installFastWebGLGraphicsBatch(gfx)).toBe(true);
    expect(gfx.renderWebGL).toBe(renderRef);
    expect(gfx.fillTriangle).toBe(fillTriRef);
    expect(getFastWebGLGraphicsBatchStats(gfx)?.triCount).toBe(1);

    // 9C: preDestroy releases all TypedArray capacities to 0 and invokes origPreDestroy
    gfx.preDestroy();
    expect(origPreDestroy).toHaveBeenCalledTimes(1);
    const postDestroyStats = getFastWebGLGraphicsBatchStats(gfx);
    expect(postDestroyStats).toEqual({
      triCount: 0,
      triCapacity: 0,
      runCount: 0,
      runCapacity: 0,
      segCount: 0,
      segCapacity: 0,
      legacyCmdCount: 0,
      hasFastSeg: false,
      hasLegacySeg: false,
      hasCanvasTransform: false,
      mustMaterializeWebGL: false,
    });

    // Calling preDestroy a second time does not throw
    expect(() => gfx.preDestroy()).not.toThrow();
    expect(origPreDestroy).toHaveBeenCalledTimes(2);
  });

  it('10. [P0-1] materializes cross-FAST path reuse (fillPath->fillRect->strokePath, strokePath->fillTriangle->fillPath, fillPath->fillRect->lineTo->strokePath) while keeping fresh beginPath fast', () => {
    // 10A: fillPath -> fillRect -> strokePath
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(r, src, cam) {
          (cam as MockCamera).addToRenderList(src);
          (r as MockRenderer).pipelines.set(src.pipeline, src);
          origCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.fillStyle(0x112233, 1);
      gfx.lineStyle(2, 0x445566, 1);
      gfx.beginPath();
      gfx.moveTo(0, 0);
      gfx.lineTo(10, 0);
      gfx.lineTo(5, 10);
      gfx.closePath();
      gfx.fillPath();
      gfx.fillRect(20, 20, 15, 15);
      gfx.strokePath();

      expect(getFastWebGLGraphicsBatchStats(gfx)?.mustMaterializeWebGL).toBe(true);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(origCalls.length).toBe(1);
      expect(origCalls[0]).toEqual([
        CMD_LINE_STYLE,
        2,
        0x445566,
        1,
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_BEGIN_PATH,
        CMD_MOVE_TO,
        0,
        0,
        CMD_LINE_TO,
        10,
        0,
        CMD_LINE_TO,
        5,
        10,
        CMD_CLOSE_PATH,
        CMD_FILL_PATH,
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_FILL_RECT,
        20,
        20,
        15,
        15,
        CMD_LINE_STYLE,
        2,
        0x445566,
        1,
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_STROKE_PATH,
      ]);
      // Verify single continuous stream has ONLY 1 BEGIN_PATH before BOTH FILL_PATH and STROKE_PATH
      expect(countCommandOpcodes(origCalls[0]!, CMD_BEGIN_PATH)).toBe(1);
      expect(countCommandOpcodes(origCalls[0]!, CMD_FILL_PATH)).toBe(1);
      expect(countCommandOpcodes(origCalls[0]!, CMD_STROKE_PATH)).toBe(1);
      // No redundant pipelines.set before fallback; single addToRenderList
      expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
      expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
      expect(pipeline.vertexCount).toBe(0);
      expect(gfx.commandBuffer.length).toBe(0);

      // clear() must reset mustMaterializeWebGL back to false
      gfx.clear();
      expect(getFastWebGLGraphicsBatchStats(gfx)?.mustMaterializeWebGL).toBe(false);
    }

    // 10B: strokePath -> fillTriangle -> fillPath
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          origCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.lineStyle(3, 0xff0000, 1);
      gfx.fillStyle(0x00ff00, 0.8);
      gfx.beginPath();
      gfx.moveTo(0, 0);
      gfx.lineTo(12, 0);
      gfx.lineTo(6, 12);
      gfx.closePath();
      gfx.strokePath();
      gfx.fillTriangle(30, 30, 40, 30, 35, 40);
      gfx.fillPath();

      expect(getFastWebGLGraphicsBatchStats(gfx)?.mustMaterializeWebGL).toBe(true);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(origCalls.length).toBe(1);
      expect(origCalls[0]).toContain(CMD_STROKE_PATH);
      expect(origCalls[0]).toContain(CMD_FILL_TRIANGLE);
      expect(origCalls[0]).toContain(CMD_FILL_PATH);
      expect(renderer.pipelines.set).toHaveBeenCalledTimes(0);
      expect(gfx.commandBuffer.length).toBe(0);
    }

    // 10C: fillPath -> fillRect -> lineTo -> strokePath
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          origCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.fillStyle(0x0000ff, 1);
      gfx.lineStyle(1, 0xffffff, 1);
      gfx.beginPath();
      gfx.moveTo(0, 0);
      gfx.lineTo(10, 0);
      gfx.fillPath();
      gfx.fillRect(50, 50, 10, 10);
      gfx.lineTo(10, 10);
      gfx.strokePath();

      expect(getFastWebGLGraphicsBatchStats(gfx)?.mustMaterializeWebGL).toBe(true);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(origCalls.length).toBe(1);
      expect(origCalls[0]).toContain(CMD_FILL_PATH);
      expect(origCalls[0]).toContain(CMD_FILL_RECT);
      expect(origCalls[0]).toContain(CMD_LINE_TO);
      expect(origCalls[0]).toContain(CMD_STROKE_PATH);
      expect(renderer.pipelines.set).toHaveBeenCalledTimes(0);
      expect(gfx.commandBuffer.length).toBe(0);
    }

    // 10D: Normal fillCircle/beginPath -> fillPath -> fillRect -> beginPath -> fillPath MUST keep fast path
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          origCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.fillStyle(0xaa00ff, 1);
      // Simulated fillCircle #1
      gfx.beginPath();
      gfx.arc(10, 10, 5, 0, Math.PI * 2);
      gfx.closePath();
      gfx.fillPath();

      // Interleaved FAST rects (8 rects = 16 tris = 48 verts, above small-mixed fold threshold)
      for (let i = 0; i < 8; i += 1) {
        gfx.fillRect(30 + i * 12, 40, 10, 20);
      }

      // Simulated fillCircle #2 (starts fresh beginPath)
      gfx.beginPath();
      gfx.arc(80, 80, 5, 0, Math.PI * 2);
      gfx.closePath();
      gfx.fillPath();

      const stats = getFastWebGLGraphicsBatchStats(gfx);
      expect(stats?.mustMaterializeWebGL).toBe(false);
      expect(stats?.hasFastSeg).toBe(true);
      expect(stats?.hasLegacySeg).toBe(true);
      expect(stats?.triCount).toBe(16);

      gfx.renderWebGL(renderer, gfx, camera);
      // 2 separate legacy circle segments + 48 fast vertices for the 8 rects
      expect(origCalls.length).toBe(2);
      expect(pipeline.vertexCount).toBe(48);
    }

    // 10E: Unclosed beginPath interleaved with fillRect/fillTriangle stays in ONE legacy segment
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          origCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.fillStyle(0x224466, 1);
      gfx.beginPath();
      gfx.moveTo(0, 0);
      gfx.fillRect(10, 10, 5, 5);
      gfx.lineTo(20, 0);
      gfx.fillTriangle(1, 2, 3, 4, 5, 6);
      gfx.lineTo(10, 20);
      gfx.closePath();
      gfx.fillPath();

      const stats = getFastWebGLGraphicsBatchStats(gfx);
      expect(stats?.segCount).toBe(1);
      expect(stats?.hasFastSeg).toBe(false);
      expect(stats?.hasLegacySeg).toBe(true);
      expect(stats?.triCount).toBe(0);
      expect(stats?.mustMaterializeWebGL).toBe(false);

      gfx.renderWebGL(renderer, gfx, camera);
      expect(origCalls.length).toBe(1);
      expect(origCalls[0]).toContain(CMD_FILL_RECT);
      expect(origCalls[0]).toContain(CMD_FILL_TRIANGLE);
      expect(origCalls[0]).toContain(CMD_FILL_PATH);
    }
  });

  it('11. [P0-2] materializes fillRect/fillPoint as CMD_FILL_RECT for renderCanvas(allowClip=true), grows triIsRectHead past initial capacity, and clears stale rect flags across frames', () => {
    const receivedCalls: Array<{
      readonly cmds: ReadonlyArray<number | boolean>;
      readonly allowClip: boolean | undefined;
    }> = [];
    const gfx = createFakePhaserGraphics({
      onOrigRenderCanvas(_r, src, _cam, _parent, _ctx, allowClip) {
        receivedCalls.push({ cmds: src.commandBuffer.slice(), allowClip });
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    gfx.fillStyle(0x112233, 1);
    gfx.fillRect(10, 20, 30, 40);
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);
    gfx.fillPoint(50, 60, 6); // -> (47, 57, 6, 6)
    gfx.fillPoint(5, 6); // size omitted -> (5, 6, 1, 1)

    gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask-ctx' }, true);
    expect(receivedCalls.length).toBe(1);
    expect(receivedCalls[0]!.allowClip).toBe(true);
    expect(receivedCalls[0]!.cmds).toEqual([
      CMD_FILL_STYLE,
      0x112233,
      1,
      CMD_FILL_RECT,
      10,
      20,
      30,
      40,
      CMD_FILL_TRIANGLE,
      1,
      2,
      3,
      4,
      5,
      6,
      CMD_FILL_RECT,
      47,
      57,
      6,
      6,
      CMD_FILL_RECT,
      5,
      6,
      1,
      1,
    ]);
    expect(countCommandOpcodes(receivedCalls[0]!.cmds, CMD_FILL_RECT)).toBe(3);
    expect(countCommandOpcodes(receivedCalls[0]!.cmds, CMD_FILL_TRIANGLE)).toBe(1);

    // Frame 2: clear() and write ONLY triangles at slot 0..1 -> must NOT inherit stale rect head flag!
    gfx.clear();
    gfx.fillStyle(0xabcdef, 0.5);
    gfx.fillTriangle(0, 0, 1, 0, 0, 1);
    gfx.fillTriangle(2, 0, 3, 0, 2, 1);
    gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask-ctx' }, true);
    expect(receivedCalls.length).toBe(2);
    expect(countCommandOpcodes(receivedCalls[1]!.cmds, CMD_FILL_RECT)).toBe(0);
    expect(countCommandOpcodes(receivedCalls[1]!.cmds, CMD_FILL_TRIANGLE)).toBe(2);

    // Frame 3: exceed INITIAL_TRI_CAPACITY (256) with interleaved rects & triangles to verify triIsRectHead growth
    gfx.clear();
    gfx.fillStyle(0x778899, 1);
    for (let i = 0; i < 160; i += 1) {
      gfx.fillRect(i, i * 2, 10, 20); // 2 tris each -> 320 tris total (> 256)
    }
    gfx.fillTriangle(1, 1, 2, 2, 3, 1);
    gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask-ctx' }, true);
    expect(receivedCalls.length).toBe(3);
    expect(countCommandOpcodes(receivedCalls[2]!.cmds, CMD_FILL_RECT)).toBe(160);
    expect(countCommandOpcodes(receivedCalls[2]!.cmds, CMD_FILL_TRIANGLE)).toBe(1);
  });

  it('12. [P1-1] calls camera.addToRenderList exactly once in mixed 2+ LEGACY mode, clears scratch camera matrix, and avoids duplicate pipelines.set on PostFX fallback', () => {
    // 12A: Mixed mode with 3 LEGACY segments interleaved with FAST segments
    const pipeline = createMockPipeline(256);
    const renderer = createMockRenderer(pipeline);
    const camMatrix: Matrix2DPlain = { a: 1.5, b: 0, c: 0, d: 1.5, e: 12, f: -8 };
    const camera = createMockCamera({
      alpha: 0.7,
      scrollX: 40,
      scrollY: 80,
      matrix: camMatrix,
    });
    const observedCams: Array<{
      readonly camRef: unknown;
      readonly alpha: number;
      readonly scrollX: number;
      readonly scrollY: number;
      readonly matrix: unknown;
    }> = [];

    const gfx = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL(_r, src, cam) {
        const c = cam as {
          alpha: number;
          scrollX: number;
          scrollY: number;
          matrix: unknown;
          addToRenderList?: (child: unknown) => void;
        };
        observedCams.push({
          camRef: cam,
          alpha: c.alpha,
          scrollX: c.scrollX,
          scrollY: c.scrollY,
          matrix: c.matrix,
        });
        c.addToRenderList?.(src);
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    gfx.fillStyle(0xff0000, 1);
    gfx.lineStyle(2, 0x00ff00, 1);
    // SEG 0: FAST (6 rects = 12 tris)
    for (let i = 0; i < 6; i += 1) {
      gfx.fillRect(i * 12, 0, 10, 10);
    }
    // SEG 1: LEGACY #1
    gfx.beginPath();
    gfx.moveTo(0, 0);
    gfx.lineTo(5, 5);
    gfx.strokePath();
    // SEG 2: FAST (12 tris)
    for (let i = 0; i < 12; i += 1) {
      gfx.fillTriangle(10 + i, 10, 20 + i, 10, 15 + i, 20);
    }
    // SEG 3: LEGACY #2
    gfx.beginPath();
    gfx.moveTo(1, 1);
    gfx.lineTo(6, 6);
    gfx.strokePath();
    // SEG 4: FAST (6 rects = 12 tris -> 36 tris total >= 6*6 so multi-segment mixed fast path engages)
    for (let i = 0; i < 6; i += 1) {
      gfx.fillRect(30 + i * 8, 30, 5, 5);
    }
    // SEG 5: LEGACY #3
    gfx.strokeTriangle(0, 0, 4, 0, 2, 4);

    gfx.renderWebGL(renderer, gfx, camera);

    expect(observedCams.length).toBe(3);
    // camera.addToRenderList(gfx) runs ONCE before segment replay; all 3 legacy segments share zero-GC legacyCamProxy!
    expect(observedCams[0]!.camRef).not.toBe(camera);
    expect(observedCams[1]!.camRef).toBe(observedCams[0]!.camRef);
    expect(observedCams[2]!.camRef).toBe(observedCams[0]!.camRef);
    expect(observedCams[0]!.alpha).toBe(0.7);
    expect(observedCams[0]!.scrollX).toBe(40);
    expect(observedCams[0]!.scrollY).toBe(80);
    expect(observedCams[0]!.matrix).toBe(camMatrix);
    expect(observedCams[1]!.alpha).toBe(0.7);
    expect(observedCams[1]!.scrollX).toBe(40);
    expect(observedCams[1]!.scrollY).toBe(80);
    expect(observedCams[1]!.matrix).toBe(camMatrix);
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(camera.renderList).toEqual([gfx]);
    // Scratch camera matrix must be nulled in finally to avoid retaining stale references
    expect((observedCams[0]!.camRef as { matrix: unknown }).matrix).toBeNull();

    // 12B: Mixed FAST + LEGACY with hasPostPipeline=true must NOT call pipelines.set twice
    const postPipeline = createMockPipeline(128);
    const postRenderer = createMockRenderer(postPipeline);
    const postCamera = createMockCamera();
    const postGfx = createFakePhaserGraphics({
      pipeline: postPipeline,
      onOrigRenderWebGL(r, src, cam) {
        (cam as MockCamera).addToRenderList(src);
        (r as MockRenderer).pipelines.set(src.pipeline, src);
      },
    });
    postGfx.hasPostPipeline = true;
    installFastWebGLGraphicsBatch(postGfx);
    postGfx.clear();
    postGfx.fillStyle(0x112233, 1);
    postGfx.fillRect(0, 0, 10, 10);
    postGfx.strokeTriangle(0, 0, 5, 0, 2, 5);
    postGfx.renderWebGL(postRenderer, postGfx, postCamera);

    expect(postRenderer.pipelines.set).toHaveBeenCalledTimes(1);
    expect(postCamera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(postCamera.renderList).toEqual([postGfx]);

    // 12C: Pure FAST + hasPostPipeline=true delegates to materializeAndInvokeWebGL (matching mixed path)
    const pureFastPipe = createMockPipeline(128);
    const pureFastRenderer = createMockRenderer(pureFastPipe);
    const pureFastCam = createMockCamera();
    const origCmdsC: Array<ReadonlyArray<number | boolean>> = [];
    const pureFastGfx = createFakePhaserGraphics({
      pipeline: pureFastPipe,
      onOrigRenderWebGL(r, src, cam) {
        (cam as MockCamera).addToRenderList(src);
        (r as MockRenderer).pipelines.set(src.pipeline, src);
        origCmdsC.push(src.commandBuffer.slice());
      },
    });
    pureFastGfx.hasPostPipeline = true;
    installFastWebGLGraphicsBatch(pureFastGfx);
    pureFastGfx.clear();
    pureFastGfx.fillStyle(0xabcdef, 1);
    pureFastGfx.fillTriangle(1, 2, 3, 4, 5, 6);
    pureFastGfx.renderWebGL(pureFastRenderer, pureFastGfx, pureFastCam);

    expect(origCmdsC.length).toBe(1);
    expect(origCmdsC[0]).toEqual([
      CMD_FILL_STYLE,
      0xabcdef,
      1,
      CMD_FILL_TRIANGLE,
      1,
      2,
      3,
      4,
      5,
      6,
    ]);
    expect(pureFastRenderer.pipelines.set).toHaveBeenCalledTimes(1);
    expect(pureFastCam.addToRenderList).toHaveBeenCalledTimes(1);
    expect(pureFastPipe.vertexCount).toBe(0);
    expect(pureFastGfx.commandBuffer.length).toBe(0);
  });

  it('13. [P2-2] covers edge cases: default alpha, negative fillRect, NaN/Infinity inputs, empty frame, src!==gfx, defaultStroke*, importExistingCommandBuffer, path/canvas APIs, arrow onBatch, and post-preDestroy calls', () => {
    // 13A: fillStyle(color) omitting alpha defaults to 1; negative width/height fillRect
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const canvasBuf: Array<number | boolean> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderCanvas(_r, src) {
          canvasBuf.push(...src.commandBuffer);
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233); // alpha omitted -> 1
      gfx.fillRect(10, 20, -30, -40);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(pipeline.vertexCount).toBe(6);
      const v0 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0);
      const v1 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 1);
      const v2 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 2);
      expect(v0.tint).toBe(0xff112233);
      expect([v0.x, v0.y, v1.x, v1.y, v2.x, v2.y]).toEqual([10, 20, 10, -20, -20, -20]);

      gfx.renderCanvas({}, gfx, camera);
      expect(canvasBuf).toEqual([CMD_FILL_STYLE, 0x112233, 1, CMD_FILL_RECT, 10, 20, -30, -40]);
    }

    // 13B: NaN / Infinity alpha clamps tint alpha cleanly on FAST path, and non-finite triangle coords route safely to LEGACY
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const legacyBufs: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          legacyBufs.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.fillStyle(0x123456, Number.NaN);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.fillStyle(0x654321, Number.POSITIVE_INFINITY);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.fillStyle(0xabcdef, Number.NEGATIVE_INFINITY);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);

      expect(() => gfx.renderWebGL(renderer, gfx, camera)).not.toThrow();
      expect(pipeline.vertexCount).toBe(9);
      const vNaN = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 0);
      const vPosInf = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 3);
      const vNegInf = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, 6);
      expect(vNaN.tint).toBe(0x00123456);
      expect(vPosInf.tint).toBe(0xff654321);
      expect(vNegInf.tint).toBe(0x00abcdef);

      // Non-finite coordinates route safely to LEGACY without throwing or truncating
      gfx.clear();
      gfx.fillStyle(0x123456, Number.NaN);
      gfx.fillTriangle(Number.NaN, 0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1, 2);
      expect(() => gfx.renderWebGL(renderer, gfx, camera)).not.toThrow();
      expect(legacyBufs.length).toBe(1);
      expect(Number.isNaN(legacyBufs[0]![4])).toBe(true);
      expect(legacyBufs[0]![6]).toBe(Number.POSITIVE_INFINITY);
      expect(legacyBufs[0]![7]).toBe(Number.NEGATIVE_INFINITY);
    }

    // 13C: Empty frame (segCount === 0) and src !== gfx passthrough for both WebGL & Canvas
    {
      const pipeline = createMockPipeline(64);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origWebGL = vi.fn();
      const origCanvas = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL: origWebGL,
        onOrigRenderCanvas: origCanvas,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      // Empty frame -> complete no-op
      gfx.renderWebGL(renderer, gfx, camera);
      gfx.renderCanvas({}, gfx, camera);
      expect(origWebGL).not.toHaveBeenCalled();
      expect(origCanvas).not.toHaveBeenCalled();
      expect(renderer.pipelines.set).not.toHaveBeenCalled();
      expect(camera.addToRenderList).not.toHaveBeenCalled();

      // src !== gfx -> passthrough directly to original renderers
      const otherSrc = { commandBuffer: [CMD_BEGIN_PATH] };
      gfx.renderWebGL(renderer, otherSrc, camera, { a: 1 });
      gfx.renderCanvas({ tag: 'r' }, otherSrc, camera, null, { tag: 'ctx' }, true);
      expect(origWebGL).toHaveBeenCalledTimes(1);
      expect(origWebGL).toHaveBeenCalledWith(renderer, otherSrc, camera, { a: 1 });
      expect(origCanvas).toHaveBeenCalledTimes(1);
      expect(origCanvas).toHaveBeenCalledWith(
        { tag: 'r' },
        otherSrc,
        camera,
        null,
        { tag: 'ctx' },
        true,
      );
    }

    // 13D: defaultStrokeWidth / defaultStrokeColor / defaultStrokeAlpha restored on clear()
    {
      const pipeline = createMockPipeline(64);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const snaps: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          snaps.push(src.commandBuffer.slice());
        },
      });
      gfx.defaultStrokeWidth = 6;
      gfx.defaultStrokeColor = 0x33aa55;
      gfx.defaultStrokeAlpha = 0.4;
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      expect(gfx._lineWidth).toBe(6);

      gfx.strokeTriangle(0, 0, 10, 0, 5, 10);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(snaps.length).toBe(1);
      expect(snaps[0]).toEqual([
        CMD_LINE_STYLE,
        6,
        0x33aa55,
        0.4,
        CMD_STROKE_TRIANGLE,
        0,
        0,
        10,
        0,
        5,
        10,
      ]);
    }

    // 13E: importExistingCommandBuffer with pre-existing draw commands (including path reuse after import)
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const snaps: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        initialCommandBuffer: [
          CMD_LINE_STYLE,
          3,
          0x112233,
          0.9,
          CMD_FILL_STYLE,
          0x445566,
          0.8,
          CMD_BEGIN_PATH,
          CMD_MOVE_TO,
          0,
          0,
          CMD_LINE_TO,
          10,
          0,
          CMD_LINE_TO,
          5,
          10,
          CMD_CLOSE_PATH,
          CMD_FILL_PATH,
        ],
        onOrigRenderWebGL(_r, src) {
          snaps.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      expect(gfx.commandBuffer.length).toBe(0);
      expect(gfx._lineWidth).toBe(3);

      // Interleave FAST fillRect then reuse imported path via stroke()
      gfx.fillRect(20, 20, 10, 10);
      gfx.stroke();

      expect(getFastWebGLGraphicsBatchStats(gfx)?.mustMaterializeWebGL).toBe(true);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(snaps.length).toBe(1);
      expect(snaps[0]).toEqual([
        CMD_LINE_STYLE,
        3,
        0x112233,
        0.9,
        CMD_FILL_STYLE,
        0x445566,
        0.8,
        CMD_BEGIN_PATH,
        CMD_MOVE_TO,
        0,
        0,
        CMD_LINE_TO,
        10,
        0,
        CMD_LINE_TO,
        5,
        10,
        CMD_CLOSE_PATH,
        CMD_FILL_PATH,
        CMD_FILL_STYLE,
        0x445566,
        0.8,
        CMD_FILL_RECT,
        20,
        20,
        10,
        10,
        CMD_LINE_STYLE,
        3,
        0x112233,
        0.9,
        CMD_FILL_STYLE,
        0x445566,
        0.8,
        CMD_STROKE_PATH,
      ]);
    }

    // 13F: slice / arc / lineGradientStyle / strokeTriangle / fill / stroke / scaleCanvas / rotateCanvas
    {
      const pipeline = createMockPipeline(128);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const snaps: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL(_r, src) {
          snaps.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();

      gfx.lineGradientStyle(5, 0xff0000, 0x00ff00, 0x0000ff, 0xffff00); // default alpha = 1
      gfx.slice(10, 20, 15, 0, Math.PI / 2); // default anticlockwise=false, overshoot=0
      gfx.fill();
      gfx.arc(30, 40, 8, 0, Math.PI, true, 0.05);
      gfx.stroke();
      gfx.strokeTriangle(1, 2, 3, 4, 5, 6);
      gfx.scaleCanvas(2, 3);
      gfx.rotateCanvas(0.5);

      expect(getFastWebGLGraphicsBatchStats(gfx)?.hasCanvasTransform).toBe(true);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(snaps.length).toBe(1);
      expect(snaps[0]).toEqual([
        CMD_GRADIENT_LINE_STYLE,
        5,
        1,
        0xff0000,
        0x00ff00,
        0x0000ff,
        0xffff00,
        CMD_BEGIN_PATH,
        CMD_MOVE_TO,
        10,
        20,
        CMD_ARC,
        10,
        20,
        15,
        0,
        Math.PI / 2,
        false,
        0,
        CMD_CLOSE_PATH,
        CMD_FILL_PATH,
        CMD_ARC,
        30,
        40,
        8,
        0,
        Math.PI,
        true,
        0.05,
        CMD_STROKE_PATH,
        CMD_STROKE_TRIANGLE,
        1,
        2,
        3,
        4,
        5,
        6,
        CMD_SCALE,
        2,
        3,
        CMD_ROTATE,
        0.5,
      ]);
    }

    // 13G: [P1-3] isNoopOnBatch fail-closed on destructuring & default-arg side effects; allows pure simple no-ops
    {
      let sideEffects = 0;
      const sideEffect = () => {
        sideEffects += 1;
        return sideEffects;
      };

      const failClosedHooks: ReadonlyArray<unknown> = [
        ({}) => sideEffect(),
        () => ({}),
        ({}) => {},
        (x = sideEffect()) => {
          void x;
        },
        (_x = sideEffect()) => {},
        function (x = sideEffect()) {
          void x;
        },
        function (_x = sideEffect()) {},
        ([_a]: ReadonlyArray<unknown>) => {},
        (_x = `${sideEffect()}`) => {},
        async () => {},
        function* () {},
      ];

      for (const hook of failClosedHooks) {
        const pipe = createMockPipeline(64, {
          onBatch: hook as () => void,
        });
        const fallbackSpy = vi.fn();
        const g = createFakePhaserGraphics({
          pipeline: pipe,
          onOrigRenderWebGL: fallbackSpy,
        });
        installFastWebGLGraphicsBatch(g);
        g.clear();
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(0, 0, 1, 0, 0, 1);
        g.renderWebGL(createMockRenderer(pipe), g, createMockCamera());
        expect(fallbackSpy).toHaveBeenCalledTimes(1);
        expect(pipe.vertexCount).toBe(0);
      }
      expect(sideEffects).toBe(0);

      const methodHost = {
        onBatch(_go: unknown) {
          /* Phaser class/method shorthand */
        },
      };
      const allowedNoopHooks: ReadonlyArray<unknown> = [
        () => {},
        (_go: unknown) => {
          /* noop */
        },
        function (_gameObject: unknown) {},
        (_go: unknown) => {
          // single-line comment noop
        },
        methodHost.onBatch,
      ];

      for (const hook of allowedNoopHooks) {
        const pipe = createMockPipeline(64, {
          onBatch: hook as () => void,
        });
        const fallbackSpy = vi.fn();
        const g = createFakePhaserGraphics({
          pipeline: pipe,
          onOrigRenderWebGL: fallbackSpy,
        });
        installFastWebGLGraphicsBatch(g);
        g.clear();
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(0, 0, 1, 0, 0, 1);
        g.renderWebGL(createMockRenderer(pipe), g, createMockCamera());
        expect(fallbackSpy).not.toHaveBeenCalled();
        expect(pipe.vertexCount).toBe(3);
      }
    }

    // 13H: [P2-9] Post-preDestroy() accidental calls must not crash AND must NOT resurrect / reallocate TypedArrays
    {
      const pipeline = createMockPipeline(64);
      const renderer = createMockRenderer(pipeline);
      const camera = createMockCamera();
      const origWebGL = vi.fn();
      const origCanvas = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline,
        onOrigRenderWebGL: origWebGL,
        onOrigRenderCanvas: origCanvas,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xff0000, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.preDestroy();

      expect(() => gfx.renderWebGL(renderer, gfx, camera)).not.toThrow();
      expect(() => gfx.renderCanvas({}, gfx, camera, null, null, true)).not.toThrow();
      expect(() => gfx.clear()).not.toThrow();
      expect(() => gfx.fillStyle(0x00ff00, 1)).not.toThrow();
      expect(() => gfx.fillTriangle(0, 0, 2, 0, 1, 2)).not.toThrow();
      expect(() => gfx.fillRect(1, 2, 10, 10)).not.toThrow();
      expect(() => gfx.beginPath()).not.toThrow();
      expect(() => gfx.moveTo(0, 0)).not.toThrow();
      expect(() => gfx.lineTo(5, 5)).not.toThrow();
      expect(() => gfx.strokePath()).not.toThrow();
      expect(() => gfx.renderWebGL(renderer, gfx, camera)).not.toThrow();
      expect(() => gfx.renderCanvas({}, gfx, camera, null, null, true)).not.toThrow();

      expect(pipeline.vertexCount).toBe(0);
      expect(origWebGL).not.toHaveBeenCalled();
      expect(origCanvas).not.toHaveBeenCalled();
      const postStats = getFastWebGLGraphicsBatchStats(gfx);
      expect(postStats?.triCapacity).toBe(0);
      expect(postStats?.runCapacity).toBe(0);
      expect(postStats?.segCapacity).toBe(0);
      expect(postStats?.triCount).toBe(0);
    }
  });

  it('14. [P1-1] rejects non-integer/NaN/Infinity/out-of-range vertexCount, non-TRIANGLES topology (RopePipeline=5), and mismatched shader attributes while allowing Phaser MultiPipeline contract', () => {
    const camera = createMockCamera();

    // 14A: Invalid vertexCount values (NaN, Infinity, 1.5, > vertexCapacity) must fail closed
    for (const badVertexCount of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 65]) {
      const pipe = createMockPipeline(64, {
        topology: 4,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
        initialVertexCount: badVertexCount,
      });
      const renderer = createMockRenderer(pipe);
      const fallbackSpy = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline: pipe,
        onOrigRenderWebGL: fallbackSpy,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(fallbackSpy).toHaveBeenCalledTimes(1);
    }

    // 14B: RopePipeline topology=5 (gl.TRIANGLE_STRIP) must fail closed
    {
      const ropePipe = createMockPipeline(64, {
        topology: 5,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const renderer = createMockRenderer(ropePipe);
      const fallbackSpy = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline: ropePipe,
        onOrigRenderWebGL: fallbackSpy,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(fallbackSpy).toHaveBeenCalledTimes(1);
      expect(ropePipe.vertexCount).toBe(0);
    }

    // 14C: Mismatched 7-component shader attributes must fail closed
    const badAttributeLayouts: ReadonlyArray<unknown> = [
      [],
      null,
      [
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inNormal', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inCustom', size: 3, type: 5126, normalized: false, offset: 16 },
      ],
      [
        // Swapped order vs MultiPipeline
        { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 0 },
        { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 8 },
        { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
        { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
        { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
      ],
    ];
    for (const badAttrs of badAttributeLayouts) {
      const customPipe = createMockPipeline(64, {
        topology: 4,
        attributes: badAttrs,
      });
      const fallbackSpy = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline: customPipe,
        onOrigRenderWebGL: fallbackSpy,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xabcdef, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(createMockRenderer(customPipe), gfx, camera);
      expect(fallbackSpy).toHaveBeenCalledTimes(1);
      expect(customPipe.vertexCount).toBe(0);
    }

    // 14D: Authentic Phaser 3.90 MultiPipeline (topology=4, vertexSize=28, exact 5 attributes) takes FAST path
    {
      const multiPipe = createMockPipeline(64, {
        topology: 4,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const fallbackSpy = vi.fn();
      const gfx = createFakePhaserGraphics({
        pipeline: multiPipe,
        onOrigRenderWebGL: fallbackSpy,
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x38bdf8, 1);
      gfx.fillTriangle(1, 2, 3, 4, 5, 6);
      gfx.renderWebGL(createMockRenderer(multiPipe), gfx, camera);
      expect(fallbackSpy).not.toHaveBeenCalled();
      expect(multiPipe.vertexCount).toBe(3);
    }
  });

  it('15. [P1-2] isolates per-instance calcMat and legacyCamera across re-entrant mixed-segment rendering (gfxA -> gfxB)', () => {
    const pipeline = createMockPipeline(512);
    const renderer = createMockRenderer(pipeline);

    const camMatA: Matrix2DPlain = { a: 1, b: 0, c: 0, d: 1, e: 10, f: 20 };
    const camA = createMockCamera({ alpha: 0.8, scrollX: 15, scrollY: 5, matrix: camMatA });

    const camMatB: Matrix2DPlain = { a: 0.5, b: 0, c: 0, d: 0.5, e: -300, f: 400 };
    const camB = createMockCamera({ alpha: 0.3, scrollX: 900, scrollY: -450, matrix: camMatB });

    // gfxB is also a mixed graphics with completely different transform & camera
    const gfxB = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL(_r, src, cam) {
        (cam as { addToRenderList?: (c: unknown) => void }).addToRenderList?.(src);
      },
    });
    gfxB.x = -500;
    gfxB.y = 700;
    gfxB.scaleX = 0.25;
    gfxB.scaleY = 4;
    installFastWebGLGraphicsBatch(gfxB);
    gfxB.clear();
    gfxB.lineStyle(2, 0x00ff00, 1);
    gfxB.fillStyle(0x00ff00, 1);
    // LEGACY #1 -> FAST (24 tris) -> LEGACY #2 so gfxB overwrites its own calcMat and legacyCamera
    gfxB.strokeTriangle(0, 0, 1, 0, 0, 1);
    for (let i = 0; i < 12; i += 1) {
      gfxB.fillRect(i, 0, 2, 2);
    }
    gfxB.strokeTriangle(2, 2, 3, 2, 2, 3);

    const observedLegacyCamsA: Array<{
      readonly alpha: number;
      readonly scrollX: number;
      readonly scrollY: number;
      readonly matrix: unknown;
      readonly camRef: unknown;
    }> = [];
    let gfxAFastStartVert = -1;

    const gfxA = createFakePhaserGraphics({
      pipeline,
      onOrigRenderWebGL(r, src, cam) {
        const c = cam as {
          alpha: number;
          scrollX: number;
          scrollY: number;
          matrix: unknown;
          addToRenderList?: (child: unknown) => void;
        };
        observedLegacyCamsA.push({
          alpha: c.alpha,
          scrollX: c.scrollX,
          scrollY: c.scrollY,
          matrix: c.matrix,
          camRef: cam,
        });
        c.addToRenderList?.(src);
        if (observedLegacyCamsA.length === 1) {
          // Re-entrant nested render of gfxB during gfxA's first LEGACY segment!
          gfxB.renderWebGL(r, gfxB, camB);
          gfxAFastStartVert = pipeline.vertexCount;
        }
      },
    });
    gfxA.x = 100;
    gfxA.y = 50;
    gfxA.scaleX = 2;
    gfxA.scaleY = 3;
    installFastWebGLGraphicsBatch(gfxA);
    gfxA.clear();
    gfxA.lineStyle(2, 0xff0000, 1);
    gfxA.fillStyle(0xff0000, 1);
    // SEG 0 (LEGACY) -> SEG 1 (FAST, 24 tris) -> SEG 2 (LEGACY)
    gfxA.strokeTriangle(0, 0, 5, 0, 2, 5);
    for (let i = 0; i < 12; i += 1) {
      gfxA.fillRect(i * 10, 0, 4, 4);
    }
    gfxA.strokeTriangle(10, 10, 15, 10, 12, 15);

    gfxA.renderWebGL(renderer, gfxA, camA);

    // gfxA must have run 2 LEGACY segments and emitted its FAST segment AFTER gfxB finished
    expect(observedLegacyCamsA.length).toBe(2);
    expect(gfxAFastStartVert).toBe(24 * 3); // gfxB emitted 24 tris = 72 verts

    // Verify gfxA's 2nd segment (FAST) first vertex (0,0) was transformed by gfxA + camA, NOT gfxB + camB!
    const expectedA0 = referenceTransformPoint(0, 0, gfxA, {
      scrollX: camA.scrollX,
      scrollY: camA.scrollY,
      matrix: camMatA,
    });
    const actualA0 = readVertex(pipeline.vertexViewF32, pipeline.vertexViewU32, gfxAFastStartVert);
    expect(actualA0.x).toBeCloseTo(expectedA0.x, 4);
    expect(actualA0.y).toBeCloseTo(expectedA0.y, 4);

    // Verify gfxA's 3rd segment (2nd LEGACY) still received gfxA's camA matrix/scroll/alpha, NOT camB's or null!
    expect(observedLegacyCamsA[1]!.matrix).toBe(camMatA);
    expect(observedLegacyCamsA[1]!.alpha).toBe(0.8);
    expect(observedLegacyCamsA[1]!.scrollX).toBe(15);
    expect(observedLegacyCamsA[1]!.scrollY).toBe(5);
    expect(camA.addToRenderList).toHaveBeenCalledTimes(1);
    // And finally cleared gfxA's proxy legacyCamera.matrix to null
    expect((observedLegacyCamsA[1]!.camRef as { matrix: unknown }).matrix).toBeNull();
  });

  it('16. [P1-4] invokes origRenderCanvas on allowClip=true with empty or zero-area fillRect, and avoids injecting CMD_FILL_STYLE(0,0) after clear() without fillStyle()', () => {
    // 16A: clear() -> fillRect(0,0,0,100) -> renderCanvas(..., allowClip=true) MUST call origRenderCanvas (not early return)
    {
      const calls: Array<{ readonly cmds: ReadonlyArray<number | boolean>; readonly allowClip: boolean | undefined }> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src, _cam, _pm, _ctx, allowClip) {
          calls.push({ cmds: src.commandBuffer.slice(), allowClip });
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillRect(0, 0, 0, 100);
      gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask' }, true);

      expect(calls.length).toBe(1);
      expect(calls[0]!.allowClip).toBe(true);
      expect(calls[0]!.cmds).toEqual([CMD_FILL_RECT, 0, 0, 0, 100]);
    }

    // 16B: clear() -> fillStyle(...) -> fillRect(0,0,0,100) -> renderCanvas(..., allowClip=true) MUST still call origRenderCanvas
    {
      const calls: Array<{ readonly cmds: ReadonlyArray<number | boolean>; readonly allowClip: boolean | undefined }> = [];
      const pipe = createMockPipeline(64);
      const gfx = createFakePhaserGraphics({
        pipeline: pipe,
        onOrigRenderCanvas(_r, src, _cam, _pm, _ctx, allowClip) {
          calls.push({ cmds: src.commandBuffer.slice(), allowClip });
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillRect(0, 0, 0, 100);

      // WebGL FAST still skips degenerate 0-area triangles
      gfx.renderWebGL(createMockRenderer(pipe), gfx, createMockCamera());
      expect(pipe.vertexCount).toBe(0);

      // Canvas GeometryMask allowClip=true MUST invoke origRenderCanvas with active FILL_STYLE + CMD_FILL_RECT
      gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask' }, true);
      expect(calls.length).toBe(1);
      expect(calls[0]!.allowClip).toBe(true);
      expect(calls[0]!.cmds).toEqual([CMD_FILL_STYLE, 0xffffff, 1, CMD_FILL_RECT, 0, 0, 0, 100]);
    }

    // 16C: Completely empty gfx with allowClip=true MUST still call origRenderCanvas to clear stale clip paths
    {
      const calls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src) {
          calls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask' }, true);
      expect(calls.length).toBe(1);
      expect(calls[0]).toEqual([]);
    }

    // 16D: clear() with defaultFillColor=-1 and NO fillStyle() -> fillRect/fillTriangle stays LEGACY without injecting CMD_FILL_STYLE(0,0);
    // once fillStyle() is called, FAST resumes immediately!
    {
      const pipe = createMockPipeline(64);
      const renderer = createMockRenderer(pipe);
      const camera = createMockCamera();
      const webglCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline: pipe,
        onOrigRenderWebGL(_r, src) {
          webglCalls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillRect(10, 20, 30, 40);
      gfx.fillTriangle(1, 2, 3, 4, 5, 6);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(webglCalls.length).toBe(1);
      expect(countCommandOpcodes(webglCalls[0]!, CMD_FILL_STYLE)).toBe(0);
      expect(webglCalls[0]).toEqual([
        CMD_FILL_RECT,
        10,
        20,
        30,
        40,
        CMD_FILL_TRIANGLE,
        1,
        2,
        3,
        4,
        5,
        6,
      ]);

      // Now call fillStyle() -> FAST path must resume immediately
      gfx.clear();
      gfx.fillStyle(0x22cc88, 1);
      gfx.fillRect(0, 0, 10, 10);
      gfx.renderWebGL(renderer, gfx, camera);
      expect(webglCalls.length).toBe(1); // did NOT call legacy again
      expect(pipe.vertexCount).toBe(6);
    }
  });

  it('17. [P1-5] auto-folds small high-segment mixed graphics (a11yPillsGfx pattern: 3 LEGACY + 3 FAST, 6 rects) into a single origRenderWebGL with 1 pipelines.set', () => {
    const pipe = createMockPipeline(256);
    const renderer = createMockRenderer(pipe);
    const camera = createMockCamera();
    const origCalls: Array<ReadonlyArray<number | boolean>> = [];

    const gfx = createFakePhaserGraphics({
      pipeline: pipe,
      onOrigRenderWebGL(r, src, cam) {
        (cam as MockCamera).addToRenderList(src);
        (r as MockRenderer).pipelines.set(src.pipeline, src);
        origCalls.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();

    // Simulate a11yPillsGfx: 3 alternating pills (rounded-rect/path LEGACY + 2 icon rects FAST each = 6 segments, 6 rects = 12 tris)
    for (let i = 0; i < 3; i += 1) {
      gfx.fillStyle(0x1e293b, 0.9);
      gfx.beginPath();
      gfx.arc(20 + i * 60, 20, 8, 0, Math.PI * 2);
      gfx.closePath();
      gfx.fillPath();

      gfx.fillStyle(0x38bdf8, 1);
      gfx.fillRect(10 + i * 60, 15, 8, 4);
      gfx.fillRect(10 + i * 60, 22, 8, 4);
    }

    const stats = getFastWebGLGraphicsBatchStats(gfx);
    expect(stats?.segCount).toBe(6);
    expect(stats?.triCount).toBe(12);

    gfx.renderWebGL(renderer, gfx, camera);

    // Must fold into ONE origRenderWebGL call and ONE pipelines.set call (no 4x pipeline switching overhead!)
    expect(origCalls.length).toBe(1);
    expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(pipe.vertexCount).toBe(0);
    expect(countCommandOpcodes(origCalls[0]!, CMD_FILL_PATH)).toBe(3);
    expect(countCommandOpcodes(origCalls[0]!, CMD_FILL_RECT)).toBe(6);
    expect(gfx.commandBuffer.length).toBe(0);
  });

  it('18. [P2-6] guards non-array gfx.commandBuffer on WebGL and Canvas fallback materialization without throwing TypeError', () => {
    const badPipe = createMockPipeline(64, { vertexComponentCount: 8 });
    const renderer = createMockRenderer(badPipe);
    const camera = createMockCamera();
    const webglSnapshots: Array<ReadonlyArray<number | boolean>> = [];
    const canvasSnapshots: Array<ReadonlyArray<number | boolean>> = [];

    const gfx = createFakePhaserGraphics({
      pipeline: badPipe,
      onOrigRenderWebGL(_r, src) {
        webglSnapshots.push(src.commandBuffer.slice());
      },
      onOrigRenderCanvas(_r, src) {
        canvasSnapshots.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();
    gfx.fillStyle(0xabcdef, 1);
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);

    // Corrupt gfx.commandBuffer to null
    (gfx as unknown as { commandBuffer: unknown }).commandBuffer = null;

    expect(() => gfx.renderWebGL(renderer, gfx, camera)).not.toThrow();
    expect(webglSnapshots.length).toBe(1);
    expect(webglSnapshots[0]).toEqual([CMD_FILL_STYLE, 0xabcdef, 1, CMD_FILL_TRIANGLE, 1, 2, 3, 4, 5, 6]);

    expect(() => gfx.renderCanvas({}, gfx, camera, null, null, false)).not.toThrow();
    expect(canvasSnapshots.length).toBe(1);
    expect(canvasSnapshots[0]).toEqual([CMD_FILL_STYLE, 0xabcdef, 1, CMD_FILL_TRIANGLE, 1, 2, 3, 4, 5, 6]);

    // Also empty allowClip=true with null commandBuffer
    gfx.clear();
    (gfx as unknown as { commandBuffer: unknown }).commandBuffer = null;
    expect(() => gfx.renderCanvas({}, gfx, camera, null, null, true)).not.toThrow();
    expect(canvasSnapshots.length).toBe(2);
    expect(canvasSnapshots[1]).toEqual([]);
  });

  it('19. [P2-7] emits Phaser batchQuad Tri-2 UVs (0,0),(1,1),(1,0) across axis-aligned, rotated, and chunk-split rects, and preserves Float64 precision for extreme/non-finite fillRect', () => {
    // 19A: Rotated affine + odd-capacity chunk boundary splitting Tri 1 and Tri 2 of a fillRect across flush
    {
      // Capacity = 9 verts = 3 tris: 2 normal tris + rect Tri 1 in flush #1 (9 verts), rect Tri 2 in remaining buffer (3 verts)!
      const pipe = createMockPipeline(9);
      const renderer = createMockRenderer(pipe);
      const camera = createMockCamera();
      const gfx = createFakePhaserGraphics({ pipeline: pipe });
      gfx.rotation = 0.4; // force general affine path (b !== 0, c !== 0)
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1); // tri 0 (verts 0..2 in flush #1)
      gfx.fillTriangle(2, 0, 3, 0, 2, 1); // tri 1 (verts 3..5 in flush #1)
      gfx.fillRect(10, 20, 30, 40); // tri 2 (verts 6..8 in flush #1) + tri 3 (verts 0..2 after flush)

      gfx.renderWebGL(renderer, gfx, camera);
      expect(pipe.flushes.length).toBe(1);
      expect(pipe.flushes[0]!.vertexCount).toBe(9);
      // Rect Tri 1 UVs in flush #1 (verts 6,7,8): (0,0), (0,1), (1,1)
      expect([
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 6).u,
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 6).v,
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 7).u,
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 7).v,
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 8).u,
        readVertex(pipe.flushes[0]!.f32, pipe.flushes[0]!.u32, 8).v,
      ]).toEqual([0, 0, 0, 1, 1, 1]);

      // Rect Tri 2 UVs after flush (verts 0,1,2): (0,0), (1,1), (1,0)
      expect(pipe.vertexCount).toBe(3);
      expect([
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 0).u,
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 0).v,
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 1).u,
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 1).v,
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 2).u,
        readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 2).v,
      ]).toEqual([0, 0, 1, 1, 1, 0]);
    }

    // 19B: Non-finite (Infinity) and huge coordinates (1e6 + 0.01) route to LEGACY to avoid Infinity-Infinity=NaN / Float32 width loss
    {
      const canvasCmds: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src) {
          canvasCmds.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillRect(Number.POSITIVE_INFINITY, 0, 10, 10);
      gfx.fillRect(1e6, 0, 0.01, 10);
      gfx.renderCanvas({}, gfx, createMockCamera());

      expect(canvasCmds.length).toBe(1);
      expect(canvasCmds[0]).toEqual([
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_FILL_RECT,
        Number.POSITIVE_INFINITY,
        0,
        10,
        10,
        CMD_FILL_RECT,
        1e6,
        0,
        0.01,
        10,
      ]);
    }
  });

  it('20. [P2-8] calls camera.addToRenderList BEFORE pipelines.set on pure FAST and calls pipelines.set only ONCE for incompatible gfx.pipeline', () => {
    // 20A: Pure FAST callback order matches Phaser GraphicsWebGLRenderer.js:50-54
    {
      const order: string[] = [];
      const pipe = createMockPipeline(64, {
        topology: 4,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const renderer = {
        pipelines: {
          set: vi.fn((p: unknown) => {
            order.push('pipelines.set');
            return p;
          }),
          preBatch: vi.fn(() => {
            order.push('pipelines.preBatch');
          }),
          postBatch: vi.fn(() => {
            order.push('pipelines.postBatch');
          }),
        },
      };
      const camera = createMockCamera();
      camera.addToRenderList.mockImplementation(() => {
        order.push('camera.addToRenderList');
      });
      const gfx = createFakePhaserGraphics({ pipeline: pipe });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(order).toEqual([
        'camera.addToRenderList',
        'pipelines.set',
        'pipelines.preBatch',
        'pipelines.postBatch',
      ]);
    }

    // 20B: Incompatible gfx.pipeline must NOT double-call pipelines.set (0 outer + 1 inside origRenderWebGL = 1 total)
    {
      const badPipe = createMockPipeline(64, { topology: 5 });
      const renderer = createMockRenderer(badPipe);
      const camera = createMockCamera();
      const gfx = createFakePhaserGraphics({
        pipeline: badPipe,
        onOrigRenderWebGL(r, src, cam) {
          (cam as MockCamera).addToRenderList(src);
          (r as MockRenderer).pipelines.set(src.pipeline, src);
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
      expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    }

    // 20C: If declared gfx.pipeline is compatible but pipelines.set returns an incompatible override,
    // camera.addToRenderList must still only be called ONCE (via proxy camera on fallback)
    {
      const goodPipe = createMockPipeline(64, { topology: 4 });
      const overrideBadPipe = createMockPipeline(64, { topology: 5 });
      const renderer = createMockRenderer(overrideBadPipe);
      const camera = createMockCamera();
      let capturedFallbackCam: unknown = null;
      const gfx = createFakePhaserGraphics({
        pipeline: goodPipe,
        onOrigRenderWebGL(_r, src, cam) {
          capturedFallbackCam = cam;
          (cam as { addToRenderList?: (c: unknown) => void }).addToRenderList?.(src);
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.renderWebGL(renderer, gfx, camera);

      expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
      expect(capturedFallbackCam).not.toBe(camera);
      expect((capturedFallbackCam as { matrix: unknown }).matrix).toBeNull();
    }
  });

  it('21. [P2-9 & P2-10] shrinks spike-grown buffers after 120 low-usage frames, supports multi-camera dual render of same Graphics, and recovers cleanly from WebGL context loss (currentBatch=null)', () => {
    // 21A: Spike shrink protection (>16384 tris then 120 frames <2048 tris shrinks back to 4096)
    {
      const gfx = createFakePhaserGraphics();
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      for (let i = 0; i < 16500; i += 1) {
        gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      }
      expect(getFastWebGLGraphicsBatchStats(gfx)?.triCapacity).toBe(32768);

      // Clear after spike counts as frame 1 (triCount was 16500 >= 2048 so resets counter),
      // then 120 subsequent low-usage frames (< 2048 tris) trigger shrink to 4096.
      gfx.clear();
      expect(getFastWebGLGraphicsBatchStats(gfx)?.triCapacity).toBe(32768);
      for (let frame = 0; frame < 119; frame += 1) {
        gfx.fillStyle(0xffffff, 1);
        gfx.fillTriangle(0, 0, 1, 0, 0, 1);
        gfx.clear();
      }
      expect(getFastWebGLGraphicsBatchStats(gfx)?.triCapacity).toBe(32768);
      gfx.fillStyle(0xffffff, 1);
      gfx.fillTriangle(0, 0, 1, 0, 0, 1);
      gfx.clear();
      expect(getFastWebGLGraphicsBatchStats(gfx)?.triCapacity).toBe(4096);
    }

    // 21B: Multi-camera dual render of the SAME Graphics in one frame + WebGL context loss recovery
    {
      const pipe = createMockPipeline(128);
      const renderer = createMockRenderer(pipe);
      const cam1 = createMockCamera({
        alpha: 1,
        scrollX: 10,
        scrollY: 20,
        matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      });
      const cam2 = createMockCamera({
        alpha: 0.5,
        scrollX: -50,
        scrollY: 100,
        matrix: { a: 2, b: 0, c: 0, d: 2, e: 30, f: -10 },
      });

      const gfx = createFakePhaserGraphics({ pipeline: pipe });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillTriangle(10, 20, 20, 20, 15, 30);

      // Render #1 into camera 1
      gfx.renderWebGL(renderer, gfx, cam1);
      expect(pipe.vertexCount).toBe(3);
      const vCam1 = readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 0);
      expect(vCam1.x).toBeCloseTo(0, 4); // 10 - 10
      expect(vCam1.y).toBeCloseTo(0, 4); // 20 - 20
      expect(vCam1.tint).toBe(0xff112233);

      // Simulate WebGL context loss / pipeline reset between camera passes
      pipe.currentBatch = null;
      pipe.vertexCount = 0;
      const setTexBefore = pipe.setTexture2DCalls;

      // Render #2 of the SAME Graphics into camera 2 (without redrawing gfx)
      gfx.renderWebGL(renderer, gfx, cam2);
      expect(pipe.setTexture2DCalls).toBe(setTexBefore + 1);
      expect(pipe.vertexCount).toBe(3);
      expect(pipe.currentBatch).toEqual({ start: 0, count: 3 });

      const expectedCam2 = referenceTransformPoint(10, 20, gfx, {
        scrollX: cam2.scrollX,
        scrollY: cam2.scrollY,
        matrix: { a: 2, b: 0, c: 0, d: 2, e: 30, f: -10 },
      });
      const vCam2 = readVertex(pipe.vertexViewF32, pipe.vertexViewU32, 0);
      expect(vCam2.x).toBeCloseTo(expectedCam2.x, 4);
      expect(vCam2.y).toBeCloseTo(expectedCam2.y, 4);
      // alpha = 0.5 * 1 = 0.5 -> 0x7f
      expect(vCam2.tint).toBe(0x7f112233);
    }
  });

  it('22. [P1] falls back to materializeAndInvokeWebGL for pure FAST hasPostPipeline=true', () => {
    const pipe = createMockPipeline(128, {
      topology: 4,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    });
    const renderer = createMockRenderer(pipe);
    const camera = createMockCamera();
    const origCmds: Array<ReadonlyArray<number | boolean>> = [];
    const gfx = createFakePhaserGraphics({
      pipeline: pipe,
      onOrigRenderWebGL(r, src, cam) {
        (cam as MockCamera).addToRenderList(src);
        (r as MockRenderer).pipelines.set(src.pipeline, src);
        origCmds.push(src.commandBuffer.slice());
      },
    });
    gfx.hasPostPipeline = true;
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();
    gfx.fillStyle(0xabcdef, 1);
    gfx.fillTriangle(1, 2, 3, 4, 5, 6);
    gfx.renderWebGL(renderer, gfx, camera);

    expect(origCmds.length).toBe(1);
    expect(origCmds[0]).toEqual([
      CMD_FILL_STYLE,
      0xabcdef,
      1,
      CMD_FILL_TRIANGLE,
      1,
      2,
      3,
      4,
      5,
      6,
    ]);
    expect(pipe.vertexCount).toBe(0);
    expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(gfx.commandBuffer.length).toBe(0);
  });

  it('23. [P1] guarantees pipelines.postBatch(gfx) via try/finally when pure FAST flush() throws', () => {
    const pipe = createMockPipeline(9, {
      topology: 4,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    });
    pipe.flush = () => {
      throw new Error('simulated WebGL flush failure');
    };
    const renderer = createMockRenderer(pipe);
    const camera = createMockCamera();
    const gfx = createFakePhaserGraphics({ pipeline: pipe });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();
    gfx.fillStyle(0x38bdf8, 1);
    // 4 tris = 12 verts > vertexCapacity(9) -> forces flush() inside emitFastRunRange
    for (let i = 0; i < 4; i += 1) {
      gfx.fillTriangle(i, 0, i + 1, 0, i, 1);
    }

    expect(() => gfx.renderWebGL(renderer, gfx, camera)).toThrow('simulated WebGL flush failure');
    expect(renderer.pipelines.preBatch).toHaveBeenCalledTimes(1);
    expect(renderer.pipelines.preBatch).toHaveBeenCalledWith(gfx);
    expect(renderer.pipelines.postBatch).toHaveBeenCalledTimes(1);
    expect(renderer.pipelines.postBatch).toHaveBeenCalledWith(gfx);
  });

  it('24. [P1] mixed FAST+LEGACY calls camera.addToRenderList before s=0 FAST flush and passes legacyCamProxy to all LEGACY segments', () => {
    const events: string[] = [];
    const pipe = createMockPipeline(12, {
      topology: 4,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    });
    const origFlush = pipe.flush.bind(pipe);
    pipe.flush = () => {
      events.push(`flush:inRenderList=${String(camera.renderList.includes(gfx))}`);
      return origFlush();
    };
    const renderer = createMockRenderer(pipe);
    renderer.pipelines.set.mockImplementation(() => {
      events.push('pipelines.set');
      return pipe;
    });
    const camMat: Matrix2DPlain = { a: 1.25, b: 0, c: 0, d: 1.25, e: 8, f: -4 };
    const camera = createMockCamera({ alpha: 0.9, scrollX: 12, scrollY: 34, matrix: camMat });
    camera.addToRenderList.mockImplementation((child: unknown) => {
      camera.renderList.push(child);
      events.push('camera.addToRenderList');
    });

    const observedCams: Array<{
      readonly camRef: unknown;
      readonly alpha: number;
      readonly scrollX: number;
      readonly scrollY: number;
      readonly matrix: unknown;
    }> = [];

    const gfx = createFakePhaserGraphics({
      pipeline: pipe,
      onOrigRenderWebGL(_r, src, cam) {
        const c = cam as {
          alpha: number;
          scrollX: number;
          scrollY: number;
          matrix: unknown;
          addToRenderList?: (child: unknown) => void;
        };
        observedCams.push({
          camRef: cam,
          alpha: c.alpha,
          scrollX: c.scrollX,
          scrollY: c.scrollY,
          matrix: c.matrix,
        });
        events.push(`legacy#${observedCams.length}`);
        c.addToRenderList?.(src);
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();
    gfx.fillStyle(0xff0000, 1);
    gfx.lineStyle(2, 0x00ff00, 1);

    // SEG 0 (FAST): 10 rects = 20 tris = 60 verts > capacity 12 -> triggers multiple flushes during s=0
    for (let i = 0; i < 10; i += 1) {
      gfx.fillRect(i * 5, 0, 4, 4);
    }
    // SEG 1 (LEGACY #1)
    gfx.strokeTriangle(0, 0, 4, 0, 2, 4);
    // SEG 2 (FAST): 4 rects = 8 tris
    for (let i = 0; i < 4; i += 1) {
      gfx.fillRect(i * 5, 20, 4, 4);
    }
    // SEG 3 (LEGACY #2)
    gfx.strokeTriangle(10, 10, 14, 10, 12, 14);

    gfx.renderWebGL(renderer, gfx, camera);

    expect(events[0]).toBe('camera.addToRenderList');
    expect(events[1]).toBe('pipelines.set');
    expect(events[2]).toBe('flush:inRenderList=true');
    expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    expect(camera.renderList).toEqual([gfx]);
    expect(observedCams.length).toBe(2);
    // Both 1st and 2nd LEGACY segments use the same legacyCamProxy (never raw camera)
    expect(observedCams[0]!.camRef).not.toBe(camera);
    expect(observedCams[1]!.camRef).toBe(observedCams[0]!.camRef);
    expect(observedCams[0]!.matrix).toBe(camMat);
    expect(observedCams[0]!.alpha).toBe(0.9);
    expect(observedCams[0]!.scrollX).toBe(12);
    expect(observedCams[0]!.scrollY).toBe(34);
    expect((observedCams[0]!.camRef as { matrix: unknown }).matrix).toBeNull();
  });

  it('25. [P1] mixed FAST+LEGACY re-acquires and re-validates pipeline after every SEG_LEGACY, falling back only remaining segments on incompatible pipeline', () => {
    // 25A: SEG_LEGACY causes pipelines.set to return an incompatible pipeline -> next SEG_FAST writes ZERO vertices
    // to badPipe and materializes ONLY remaining segments [SEG 2, SEG 3].
    {
      const goodPipe = createMockPipeline(256, {
        topology: 4,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const badPipe = createMockPipeline(256, {
        topology: 5,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      let switchToBad = false;
      const renderer = createMockRenderer(goodPipe);
      renderer.pipelines.set.mockImplementation(() => (switchToBad ? badPipe : goodPipe));
      const camera = createMockCamera();

      const legacyCalls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        pipeline: goodPipe,
        onOrigRenderWebGL(_r, src, cam) {
          (cam as { addToRenderList?: (child: unknown) => void }).addToRenderList?.(src);
          legacyCalls.push(src.commandBuffer.slice());
          if (legacyCalls.length === 1) {
            switchToBad = true;
          }
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x111111, 1);
      gfx.lineStyle(2, 0x222222, 1);

      // SEG 0 (FAST): 10 rects = 20 tris = 60 verts
      for (let i = 0; i < 10; i += 1) {
        gfx.fillRect(i * 10, 0, 5, 5);
      }
      // SEG 1 (LEGACY): strokeTriangle with marker coord 111
      gfx.strokeTriangle(111, 0, 112, 0, 111, 1);
      // SEG 2 (FAST): 2 rects = 4 tris (fillStyle 0x333333)
      gfx.fillStyle(0x333333, 0.5);
      gfx.fillRect(200, 10, 6, 6);
      gfx.fillRect(210, 10, 6, 6);
      // SEG 3 (LEGACY): strokeTriangle with marker coord 333
      gfx.strokeTriangle(333, 0, 334, 0, 333, 1);

      gfx.renderWebGL(renderer, gfx, camera);

      // SEG 0 wrote exactly 60 verts to goodPipe; SEG 2 wrote ZERO verts to badPipe or goodPipe!
      expect(goodPipe.vertexCount).toBe(60);
      expect(badPipe.vertexCount).toBe(0);
      // 2 origRenderWebGL calls: call #1 = SEG 1, call #2 = materialized remaining [SEG 2, SEG 3] ONLY!
      expect(legacyCalls.length).toBe(2);
      expect(legacyCalls[0]).toContain(111);
      expect(legacyCalls[1]).not.toContain(111);
      expect(countCommandOpcodes(legacyCalls[1]!, CMD_FILL_RECT)).toBe(2);
      expect(legacyCalls[1]).toContain(0x333333);
      expect(legacyCalls[1]).toContain(200);
      expect(legacyCalls[1]).toContain(210);
      expect(legacyCalls[1]).toContain(333);
      expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
      expect(gfx.commandBuffer.length).toBe(0);
    }

    // 25B: SEG_LEGACY mutates gfx.pipeline itself to an incompatible pipeline -> next SEG_FAST falls back
    // remaining segments without writing to badPipe or calling outer pipelines.set on badPipe.
    {
      const goodPipe = createMockPipeline(256, {
        topology: 4,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const badPipe = createMockPipeline(256, {
        topology: 5,
        vertexSize: 28,
        attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
      });
      const renderer = createMockRenderer(goodPipe);
      const camera = createMockCamera();
      const legacyCalls: Array<ReadonlyArray<number | boolean>> = [];

      const gfx = createFakePhaserGraphics({
        pipeline: goodPipe,
        onOrigRenderWebGL(r, src, cam) {
          (cam as { addToRenderList?: (child: unknown) => void }).addToRenderList?.(src);
          (r as MockRenderer).pipelines.set(src.pipeline, src);
          legacyCalls.push(src.commandBuffer.slice());
          if (legacyCalls.length === 1) {
            src.pipeline = badPipe;
          }
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.lineStyle(1, 0x445566, 1);
      for (let i = 0; i < 10; i += 1) {
        gfx.fillRect(i * 4, 0, 3, 3);
      }
      gfx.strokeTriangle(11, 0, 12, 0, 11, 1);
      gfx.fillStyle(0x778899, 1);
      gfx.fillTriangle(50, 50, 60, 50, 55, 60);

      gfx.renderWebGL(renderer, gfx, camera);

      expect(goodPipe.vertexCount).toBe(60);
      expect(badPipe.vertexCount).toBe(0);
      expect(legacyCalls.length).toBe(2);
      expect(legacyCalls[1]).toEqual([
        CMD_FILL_STYLE,
        0x778899,
        1,
        CMD_FILL_TRIANGLE,
        50,
        50,
        60,
        50,
        55,
        60,
      ]);
      // 1 (SEG 0 FAST) + 1 (inside SEG 1 origRenderWebGL) + 1 (inside fallback origRenderWebGL) = 3 (no extra outer set for badPipe)
      expect(renderer.pipelines.set).toHaveBeenCalledTimes(3);
      expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
    }
  });

  it('26. [P1] avoids duplicate pipelines.set when gfx.pipeline is null/undefined and pipeline is incompatible (mixed and pure FAST)', () => {
    for (const nullishPipeline of [null, undefined] as const) {
      for (const mixed of [true, false] as const) {
        const badPipe = createMockPipeline(256, { topology: 5 });
        const renderer = createMockRenderer(badPipe);
        const camera = createMockCamera();
        const origCalls: Array<ReadonlyArray<number | boolean>> = [];

        const gfx = createFakePhaserGraphics({
          onOrigRenderWebGL(r, src, cam) {
            (cam as MockCamera).addToRenderList(src);
            (r as MockRenderer).pipelines.set(src.pipeline, src);
            origCalls.push(src.commandBuffer.slice());
          },
        });
        gfx.pipeline = nullishPipeline;
        installFastWebGLGraphicsBatch(gfx);
        gfx.clear();
        gfx.fillStyle(0xabcdef, 1);
        for (let i = 0; i < 10; i += 1) {
          gfx.fillRect(i * 4, 0, 3, 3);
        }
        if (mixed) {
          gfx.lineStyle(1, 0xffffff, 1);
          gfx.strokeTriangle(0, 0, 5, 0, 2, 5);
        }

        gfx.renderWebGL(renderer, gfx, camera);

        expect(origCalls.length).toBe(1);
        expect(renderer.pipelines.set).toHaveBeenCalledTimes(1);
        expect(camera.addToRenderList).toHaveBeenCalledTimes(1);
        expect(badPipe.vertexCount).toBe(0);
        expect(gfx.commandBuffer.length).toBe(0);
      }
    }
  });

  it('27. [P2] preserves consecutive and mixed allowClip=true zero-area fillRects in exact Z-order via SEG_ZERO_RECT without WebGL LEGACY fallback', () => {
    // 27A: Consecutive multiple zero-area fillRects must ALL be preserved in exact order (no single scalar slot loss)
    {
      const calls: Array<{ readonly cmds: ReadonlyArray<number | boolean>; readonly allowClip: boolean | undefined }> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src, _cam, _pm, _ctx, allowClip) {
          calls.push({ cmds: src.commandBuffer.slice(), allowClip });
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0xffffff, 1);
      gfx.fillRect(1, 2, 0, 10);
      gfx.fillRect(3, 4, 20, 0);
      gfx.fillRect(5, 6, 0, 0);

      const stats = getFastWebGLGraphicsBatchStats(gfx);
      expect(stats?.triCount).toBe(0);
      expect(stats?.hasLegacySeg).toBe(false);

      gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask' }, true);
      expect(calls.length).toBe(1);
      expect(calls[0]!.allowClip).toBe(true);
      expect(calls[0]!.cmds).toEqual([
        CMD_FILL_STYLE,
        0xffffff,
        1,
        CMD_FILL_RECT,
        1,
        2,
        0,
        10,
        CMD_FILL_RECT,
        3,
        4,
        20,
        0,
        CMD_FILL_RECT,
        5,
        6,
        0,
        0,
      ]);
    }

    // 27B: Mixed non-zero + multiple zero-area fillRects under allowClip=true must preserve EVERY rect in exact Z-order
    {
      const calls: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src) {
          calls.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillRect(10, 10, 50, 50);
      gfx.fillRect(20, 20, 0, 30);
      gfx.fillRect(30, 30, 40, 0);
      gfx.fillRect(40, 40, 15, 15);

      gfx.renderCanvas({}, gfx, createMockCamera(), null, { tag: 'mask' }, true);
      expect(calls.length).toBe(1);
      expect(countCommandOpcodes(calls[0]!, CMD_FILL_RECT)).toBe(4);
      expect(calls[0]).toEqual([
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_FILL_RECT,
        10,
        10,
        50,
        50,
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_FILL_RECT,
        20,
        20,
        0,
        30,
        CMD_FILL_RECT,
        30,
        30,
        40,
        0,
        CMD_FILL_STYLE,
        0x112233,
        1,
        CMD_FILL_RECT,
        40,
        40,
        15,
        15,
      ]);
    }
  });

  it('28. [P2] routes non-finite and >FAST_RECT_MAX_COORD fillTriangle coords to LEGACY preserving Float64 precision while keeping ±65536 boundary FAST', () => {
    const pipe = createMockPipeline(128, {
      topology: 4,
      vertexSize: 28,
      attributes: PHASER_MULTI_PIPELINE_ATTRIBUTES,
    });
    const renderer = createMockRenderer(pipe);
    const camera = createMockCamera();
    const webglCmds: Array<ReadonlyArray<number | boolean>> = [];
    const canvasCmds: Array<ReadonlyArray<number | boolean>> = [];
    const gfx = createFakePhaserGraphics({
      pipeline: pipe,
      onOrigRenderWebGL(_r, src) {
        webglCmds.push(src.commandBuffer.slice());
      },
      onOrigRenderCanvas(_r, src) {
        canvasCmds.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfx);
    gfx.clear();
    gfx.fillStyle(0x445566, 0.8);
    // 1e6 + 0.01 would truncate to 1000000 in Float32Array; must stay exact Float64 via LEGACY
    gfx.fillTriangle(1e6, 0, 1e6 + 0.01, 0, 1e6, 10);
    gfx.fillTriangle(Number.NaN, 0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1, 2);
    gfx.fillTriangle(65_536.5, 0, 1, 0, 0, 1);

    const stats = getFastWebGLGraphicsBatchStats(gfx);
    expect(stats?.triCount).toBe(0);
    expect(stats?.hasFastSeg).toBe(false);
    expect(stats?.hasLegacySeg).toBe(true);

    gfx.renderWebGL(renderer, gfx, camera);
    gfx.renderCanvas({}, gfx, camera);
    expect(pipe.vertexCount).toBe(0);
    expect(webglCmds.length).toBe(1);
    expect(canvasCmds.length).toBe(1);
    expect(webglCmds[0]).toEqual([
      CMD_FILL_STYLE,
      0x445566,
      0.8,
      CMD_FILL_TRIANGLE,
      1e6,
      0,
      1e6 + 0.01,
      0,
      1e6,
      10,
      CMD_FILL_TRIANGLE,
      Number.NaN,
      0,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1,
      2,
      CMD_FILL_TRIANGLE,
      65_536.5,
      0,
      1,
      0,
      0,
      1,
    ]);
    // Exact Float64 precision check (strict === 1e6 + 0.01, not Math.fround(1e6 + 0.01))
    expect(webglCmds[0]![6]).toBe(1e6 + 0.01);
    expect(canvasCmds[0]![6]).toBe(1e6 + 0.01);

    // Exact ±65536 boundary stays on FAST path
    gfx.clear();
    gfx.fillStyle(0x22cc88, 1);
    gfx.fillTriangle(-65_536, 65_536, 65_536, -65_536, 0, 0);
    const boundaryStats = getFastWebGLGraphicsBatchStats(gfx);
    expect(boundaryStats?.triCount).toBe(1);
    expect(boundaryStats?.hasFastSeg).toBe(true);
    expect(boundaryStats?.hasLegacySeg).toBe(false);
    gfx.renderWebGL(renderer, gfx, camera);
    expect(pipe.vertexCount).toBe(3);
  });

  it('29. [Audit-10617d1 · P1-2 / P1-3] keeps zero-area fillRect off WebGL SEG_LEGACY (0 fallback, 0 batch split) and routes Float32-collapsing / x1>65536 fillRect to LEGACY', () => {
    // (a) P1-2: Zero-area fillRect interleaved with non-zero rects must NOT trigger SEG_LEGACY or small-mixed WebGL fallback,
    // while Canvas2D allowClip=true still materializes every rect in exact chronological order.
    {
      let origWebGLCalls = 0;
      const canvasCmds: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderWebGL() {
          origWebGLCalls += 1;
        },
        onOrigRenderCanvas(_r, src) {
          canvasCmds.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      const pipe = createMockPipeline(256);
      const renderer = createMockRenderer(pipe);
      gfx.pipeline = pipe;
      const cam = createMockCamera();

      // Only 2 non-zero rects (4 tris < SMALL_MIXED_MIN_TRIS=16) interleaved with 2 zero-area rects
      gfx.clear();
      gfx.fillStyle(0x112233, 1);
      gfx.fillRect(10, 10, 50, 50);
      gfx.fillRect(20, 20, 0, 30);
      gfx.fillRect(30, 30, 40, 0);
      gfx.fillRect(40, 40, 15, 15);

      const stats = getFastWebGLGraphicsBatchStats(gfx);
      expect(stats?.triCount).toBe(4);
      expect(stats?.hasFastSeg).toBe(true);
      expect(stats?.hasLegacySeg, 'zero-area fillRect must NOT mark hasLegacySeg=true').toBe(false);

      gfx.renderWebGL(renderer, gfx, cam);
      expect(origWebGLCalls, 'WebGL must NOT fall back to origRenderWebGL on zero-area fillRect').toBe(0);
      expect(renderer.pipelines.set, 'WebGL must stay in a single FAST pipeline batch').toHaveBeenCalledTimes(1);
      expect(pipe.vertexCount, 'only the 2 non-zero rects (12 vertices) are emitted to GPU').toBe(12);

      // Canvas2D allowClip=true still preserves ALL 4 rects in exact order
      gfx.renderCanvas({}, gfx, cam, null, { tag: 'mask' }, true);
      expect(canvasCmds).toHaveLength(1);
      expect(countCommandOpcodes(canvasCmds[0]!, CMD_FILL_RECT)).toBe(4);

      // Pure zero-area frame -> 0 WebGL draw/pipeline calls, Canvas2D still receives all rects
      pipe.vertexCount = 0;
      renderer.pipelines.set.mockClear();
      gfx.clear();
      gfx.fillStyle(0xabcdef, 0.5);
      gfx.fillRect(1, 2, 0, 10);
      gfx.fillRect(3, 4, 20, 0);
      gfx.renderWebGL(renderer, gfx, cam);
      expect(origWebGLCalls).toBe(0);
      expect(renderer.pipelines.set).toHaveBeenCalledTimes(0);
      expect(pipe.vertexCount).toBe(0);
      canvasCmds.length = 0;
      gfx.renderCanvas({}, gfx, cam, null, { tag: 'mask' }, true);
      expect(canvasCmds).toHaveLength(1);
      expect(countCommandOpcodes(canvasCmds[0]!, CMD_FILL_RECT)).toBe(2);

      // Mixed WebGL (1 SEG_LEGACY + 10 interleaved non-zero & zero-area bars):
      // SEG_FAST -> SEG_ZERO_RECT -> SEG_FAST must NOT inflate nonZeroSegCount or fold back to origRenderWebGL!
      origWebGLCalls = 0;
      pipe.vertexCount = 0;
      renderer.pipelines.set.mockClear();
      canvasCmds.length = 0;
      gfx.clear();
      gfx.lineStyle(2, 0xffffff, 1);
      gfx.strokeTriangle(0, 0, 10, 0, 5, 10); // 1 SEG_LEGACY
      gfx.fillStyle(0x22aaee, 1);
      for (let i = 0; i < 10; i += 1) {
        gfx.fillRect(i * 24, 20, 20, 4); // 2 tris (SEG_FAST)
        gfx.fillRect(i * 24, 20, 0, 4); // 0 tris (SEG_ZERO_RECT)
      }
      gfx.renderWebGL(renderer, gfx, cam);
      expect(
        origWebGLCalls,
        'mixed 1 SEG_LEGACY + 10 interleaved zero-area bars must invoke origRenderWebGL ONLY once for the legacy strokeTriangle (not fold all 20 tris)',
      ).toBe(1);
      expect(
        renderer.pipelines.set,
        'mixed SEG_FAST segments separated only by SEG_ZERO_RECT must reuse 1 FAST pipeline without switching',
      ).toHaveBeenCalledTimes(1);
      expect(pipe.vertexCount, '10 non-zero rects = 60 GPU vertices').toBe(60);
      gfx.renderCanvas({}, gfx, cam, null, { tag: 'mask' }, true);
      expect(canvasCmds).toHaveLength(1);
      const mixedCmds = canvasCmds[0]!;
      expect(countCommandOpcodes(mixedCmds, CMD_FILL_RECT)).toBe(20);
      // Verify exact alternating Z-order: (x=0,w=20), (x=0,w=0), ..., (x=216,w=20), (x=216,w=0)
      const rectSeq: Array<[number, number]> = [];
      for (let i = 0; i < mixedCmds.length; i += 1) {
        if (mixedCmds[i] === CMD_FILL_RECT) {
          rectSeq.push([mixedCmds[i + 1] as number, mixedCmds[i + 3] as number]);
          i += 4;
        }
      }
      expect(rectSeq).toHaveLength(20);
      expect(rectSeq[0]).toEqual([0, 20]);
      expect(rectSeq[1]).toEqual([0, 0]);
      expect(rectSeq[18]).toEqual([216, 20]);
      expect(rectSeq[19]).toEqual([216, 0]);
    }

    // (b) P1-3: Non-zero fillRect whose x1=x+w or y1=y+h collapses in Float32 (65536 + 0.002 === 65536 in f32)
    // OR exceeds FAST_RECT_MAX_COORD (65536 + 65536 = 131072) must route to LEGACY preserving exact Float64 width/height.
    {
      const canvasCmds: Array<ReadonlyArray<number | boolean>> = [];
      const gfx = createFakePhaserGraphics({
        onOrigRenderCanvas(_r, src) {
          canvasCmds.push(src.commandBuffer.slice());
        },
      });
      installFastWebGLGraphicsBatch(gfx);
      const cam = createMockCamera();

      gfx.clear();
      gfx.fillStyle(0x336699, 1);
      gfx.fillRect(65_536, 0, 0.002, 20); // Math.fround(65536 + 0.002) === 65536 -> Float32 collapse!
      gfx.fillRect(1000, 0, 1e-5, 20); // Math.fround(1000 + 1e-5) === 1000 -> Float32 collapse!
      gfx.fillRect(65_536, 0, 65_536, 10); // x1 = 131072 > FAST_RECT_MAX_COORD!

      const stats = getFastWebGLGraphicsBatchStats(gfx);
      expect(stats?.triCount, 'collapsing/out-of-range rects must NOT enter FAST path').toBe(0);
      expect(stats?.hasFastSeg).toBe(false);
      expect(stats?.hasLegacySeg).toBe(true);

      gfx.renderCanvas({}, gfx, cam);
      expect(canvasCmds).toHaveLength(1);
      expect(canvasCmds[0]).toEqual([
        CMD_FILL_STYLE,
        0x336699,
        1,
        CMD_FILL_RECT,
        65_536,
        0,
        0.002,
        20,
        CMD_FILL_RECT,
        1000,
        0,
        1e-5,
        20,
        CMD_FILL_RECT,
        65_536,
        0,
        65_536,
        10,
      ]);
    }
  });

  it('30. [Audit-753a55d · P1] coalesces SEG_LEGACY -> SEG_ZERO_RECT -> SEG_LEGACY without inflating nonZeroSegCount or splitting mixed WebGL origRenderWebGL', () => {
    const pipe = createMockPipeline(256);
    const renderer = createMockRenderer(pipe);
    const cam = createMockCamera();
    let origWebGLCalls = 0;
    const legacyWebGLSnaps: Array<ReadonlyArray<number | boolean>> = [];
    const canvasCmds: Array<ReadonlyArray<number | boolean>> = [];
    const gfx = createFakePhaserGraphics({
      pipeline: pipe,
      onOrigRenderWebGL(_r, src) {
        origWebGLCalls += 1;
        legacyWebGLSnaps.push(src.commandBuffer.slice());
      },
      onOrigRenderCanvas(_r, src) {
        canvasCmds.push(src.commandBuffer.slice());
      },
    });
    installFastWebGLGraphicsBatch(gfx);

    // 6 SEG_LEGACY strokeTriangles interleaved with 5 zero-area fillRects (SEG_ZERO_RECT), followed by
    // 10 non-zero FAST fillRects (20 tris >= SMALL_MIXED_MIN_TRIS=12).
    // On WebGL, SEG_ZERO_RECT is a no-op so all 6 SEG_LEGACY segments are contiguous -> nonZeroSegCount
    // must be 2 (1 LEGACY run + 1 FAST run, NOT 7 which would fold all 20 tris back to origRenderWebGL!),
    // and mixed WebGL must dispatch ONLY ONE coalesced origRenderWebGL call for all 6 strokeTriangles!
    gfx.clear();
    gfx.lineStyle(2, 0xffaa00, 1);
    gfx.fillStyle(0x22cc88, 1);
    for (let i = 0; i < 6; i += 1) {
      gfx.strokeTriangle(i * 12, 0, i * 12 + 8, 0, i * 12 + 4, 8);
      if (i < 5) {
        gfx.fillRect(i * 12, 16, 0, 4); // SEG_ZERO_RECT between LEGACY commands
      }
    }
    for (let i = 0; i < 10; i += 1) {
      gfx.fillRect(i * 20, 40, 16, 4); // 20 FAST tris
    }

    gfx.renderWebGL(renderer, gfx, cam);
    expect(
      origWebGLCalls,
      'contiguous SEG_LEGACY segments separated only by SEG_ZERO_RECT must coalesce into 1 origRenderWebGL call',
    ).toBe(1);
    expect(
      countCommandOpcodes(legacyWebGLSnaps[0]!, CMD_STROKE_TRIANGLE),
      'coalesced legacy buffer must contain all 6 strokeTriangles',
    ).toBe(6);
    expect(
      countCommandOpcodes(legacyWebGLSnaps[0]!, CMD_FILL_RECT),
      'FAST rects must stay on GPU fast path (not folded into legacy origRenderWebGL)',
    ).toBe(0);
    expect(pipe.vertexCount, '10 non-zero FAST rects = 60 GPU vertices').toBe(60);

    // Canvas2D allowClip=true must still preserve exact interleaved Z-order of all 6 triangles + 5 zero-area rects + 10 non-zero rects
    gfx.renderCanvas({}, gfx, cam, null, { tag: 'mask' }, true);
    expect(canvasCmds).toHaveLength(1);
    const cmds = canvasCmds[0]!;
    expect(countCommandOpcodes(cmds, CMD_STROKE_TRIANGLE)).toBe(6);
    expect(countCommandOpcodes(cmds, CMD_FILL_RECT)).toBe(15);
    const seq: string[] = [];
    for (let i = 0; i < cmds.length; i += 1) {
      const op = cmds[i];
      if (op === CMD_STROKE_TRIANGLE) {
        seq.push('T');
        i += 6;
      } else if (op === CMD_FILL_RECT) {
        const w = cmds[i + 3] as number;
        seq.push(w === 0 ? 'Z' : 'F');
        i += 4;
      }
    }
    expect(seq).toEqual(['T', 'Z', 'T', 'Z', 'T', 'Z', 'T', 'Z', 'T', 'Z', 'T', 'F', 'F', 'F', 'F', 'F', 'F', 'F', 'F', 'F', 'F']);
  });

  it('31. [Audit-eb49793 · P2] shrinks high-water run/seg buffers after 120 low-usage frames and brackets mixed SEG_FAST runs with preBatch/postBatch (including on throw)', () => {
    // (a) Run & seg capacity shrink hysteresis
    {
      const gfx = createFakePhaserGraphics({});
      installFastWebGLGraphicsBatch(gfx);
      gfx.clear();
      // Emit 6,000 alternating-color triangles (6,000 runs > 4096 watermark) and 1,200 alternating FAST/ZERO segments (> 1024 seg watermark)
      for (let i = 0; i < 6000; i += 1) {
        gfx.fillStyle(i % 2 === 0 ? 0xff0000 : 0x00ff00, 1);
        gfx.fillTriangle(0, 0, 10, 0, 5, 10);
        if (i < 600) {
          gfx.fillRect(0, 0, 0, 4); // creates SEG_ZERO_RECT + next SEG_FAST -> 1200+ segs
        }
      }
      const peakStats = getFastWebGLGraphicsBatchStats(gfx)!;
      expect(peakStats.runCapacity).toBeGreaterThan(4096);
      expect(peakStats.segCapacity).toBeGreaterThan(1024);

      // 1 clear to finish spike frame + 120 consecutive low-usage frames trigger hysteresis shrink
      for (let f = 0; f < 121; f += 1) {
        gfx.clear();
      }
      const shrunkStats = getFastWebGLGraphicsBatchStats(gfx)!;
      expect(
        shrunkStats.runCapacity,
        '[Audit-eb49793 · P2] runCapacity must shrink after 120 low-usage frames',
      ).toBeLessThanOrEqual(1024);
      expect(
        shrunkStats.segCapacity,
        '[Audit-eb49793 · P2] segCapacity must shrink after 120 low-usage frames',
      ).toBeLessThanOrEqual(256);
    }

    // (b) Mixed FAST+LEGACY brackets SEG_FAST runs with balanced preBatch/postBatch (even on flush throw)
    {
      const pipe = createMockPipeline(256);
      const renderer = createMockRenderer(pipe);
      const cam = createMockCamera();
      const gfx = createFakePhaserGraphics({ pipeline: pipe });
      installFastWebGLGraphicsBatch(gfx);

      gfx.clear();
      gfx.lineStyle(2, 0xffffff, 1);
      gfx.strokeTriangle(0, 0, 10, 0, 5, 10); // SEG_LEGACY
      gfx.fillStyle(0x33aaff, 1);
      for (let i = 0; i < 10; i += 1) {
        gfx.fillRect(i * 12, 20, 10, 4); // 20 FAST tris
      }
      gfx.renderWebGL(renderer, gfx, cam);
      expect(
        renderer.pipelines.preBatch,
        '[Audit-eb49793 · P2] mixed SEG_FAST must invoke pipelines.preBatch(gfx)',
      ).toHaveBeenCalledTimes(1);
      expect(
        renderer.pipelines.postBatch,
        '[Audit-eb49793 · P2] mixed SEG_FAST must invoke pipelines.postBatch(gfx)',
      ).toHaveBeenCalledTimes(1);

      // Verify postBatch is guaranteed via try/finally when emitFastRunRange throws inside mixed mode
      const throwingPipe = createMockPipeline(6);
      throwingPipe.flush = vi.fn(() => {
        throw new Error('mixed flush boom');
      });
      const throwRenderer = createMockRenderer(throwingPipe);
      const throwGfx = createFakePhaserGraphics({ pipeline: throwingPipe });
      installFastWebGLGraphicsBatch(throwGfx);
      throwGfx.clear();
      throwGfx.lineStyle(2, 0xffffff, 1);
      throwGfx.strokeTriangle(0, 0, 10, 0, 5, 10);
      throwGfx.fillStyle(0x33aaff, 1);
      for (let i = 0; i < 10; i += 1) {
        throwGfx.fillRect(i * 12, 20, 10, 4);
      }
      expect(() => throwGfx.renderWebGL(throwRenderer, throwGfx, cam)).toThrow('mixed flush boom');
      expect(throwRenderer.pipelines.preBatch).toHaveBeenCalledTimes(1);
      expect(throwRenderer.pipelines.postBatch).toHaveBeenCalledTimes(1);

      // [Audit-R10A · P1] If pipelines.preBatch throws in mixed mode, finally MUST NOT invoke an unpaired postBatch!
      const preBatchPipe = createMockPipeline(256);
      const preBatchRenderer = createMockRenderer(preBatchPipe);
      preBatchRenderer.pipelines.preBatch = vi.fn(() => {
        throw new Error('mixed preBatch boom');
      });
      const preBatchGfx = createFakePhaserGraphics({ pipeline: preBatchPipe });
      installFastWebGLGraphicsBatch(preBatchGfx);
      preBatchGfx.clear();
      preBatchGfx.lineStyle(2, 0xffffff, 1);
      preBatchGfx.strokeTriangle(0, 0, 10, 0, 5, 10);
      preBatchGfx.fillStyle(0x33aaff, 1);
      for (let i = 0; i < 10; i += 1) {
        preBatchGfx.fillRect(i * 12, 20, 10, 4);
      }
      expect(() => preBatchGfx.renderWebGL(preBatchRenderer, preBatchGfx, cam)).toThrow(
        'mixed preBatch boom',
      );
      expect(preBatchRenderer.pipelines.preBatch).toHaveBeenCalledTimes(1);
      expect(
        preBatchRenderer.pipelines.postBatch,
        '[Audit-R10A · P1] throwing preBatch must NOT trigger an unpaired postBatch in finally',
      ).toHaveBeenCalledTimes(0);

      // [Audit-R11 · P2] If pipelines.postBatch throws on mixed SEG_FAST -> SEG_LEGACY transition,
      // finally MUST NOT invoke a duplicate second postBatch!
      const postBatchPipe = createMockPipeline(256);
      const postBatchRenderer = createMockRenderer(postBatchPipe);
      postBatchRenderer.pipelines.postBatch = vi.fn(() => {
        throw new Error('mixed postBatch boom');
      });
      const postBatchGfx = createFakePhaserGraphics({ pipeline: postBatchPipe });
      installFastWebGLGraphicsBatch(postBatchGfx);
      postBatchGfx.clear();
      postBatchGfx.fillStyle(0x33aaff, 1);
      for (let i = 0; i < 10; i += 1) {
        postBatchGfx.fillRect(i * 12, 20, 10, 4); // SEG_FAST first (20 tris)
      }
      postBatchGfx.lineStyle(2, 0xffffff, 1);
      postBatchGfx.strokeTriangle(0, 0, 10, 0, 5, 10); // SEG_LEGACY transition triggers postBatch
      expect(() => postBatchGfx.renderWebGL(postBatchRenderer, postBatchGfx, cam)).toThrow(
        'mixed postBatch boom',
      );
      expect(postBatchRenderer.pipelines.preBatch).toHaveBeenCalledTimes(1);
      expect(
        postBatchRenderer.pipelines.postBatch,
        '[Audit-R11 · P2] throwing postBatch on SEG_FAST -> SEG_LEGACY transition must NOT fire a second duplicate postBatch in finally',
      ).toHaveBeenCalledTimes(1);
    }
  });
});
