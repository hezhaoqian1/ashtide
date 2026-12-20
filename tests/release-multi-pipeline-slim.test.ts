import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build as viteBuild, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_EARCUT,
  PHASER_SLIM_MATRIX4,
  PHASER_SLIM_MULTI_PIPELINE,
  PHASER_SLIM_TRANSFORM_MATRIX,
  PHASER_SLIM_WEBGL_PIPELINE,
  PHASER_SLIM_WEBGL_SHADER,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface TransformMatrixLike {
  matrix: Float32Array | null;
  quad: Float32Array | null;
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  loadIdentity(): TransformMatrixLike;
  setTransform(a: number, b: number, c: number, d: number, tx: number, ty: number): TransformMatrixLike;
  applyITRS(x: number, y: number, rotation: number, scaleX: number, scaleY: number): TransformMatrixLike;
  multiply(rhs: TransformMatrixLike, out?: TransformMatrixLike): Float32Array;
  multiplyWithOffset(src: TransformMatrixLike, offsetX: number, offsetY: number): TransformMatrixLike;
  copyFrom(src: TransformMatrixLike): TransformMatrixLike;
  setQuad(x: number, y: number, xw: number, yh: number, roundPixels?: boolean): Float32Array;
  getX(x: number, y: number): number;
  getY(x: number, y: number): number;
  destroy(): void;
}

interface TransformMatrixCtor {
  new (a?: number, b?: number, c?: number, d?: number, tx?: number, ty?: number): TransformMatrixLike;
}

interface ShaderAttributeLike {
  name: string;
  size: number;
  type: number;
  normalized: boolean;
  offset: number;
  enabled: boolean;
  location: unknown;
}

interface WebGLShaderLike {
  name: string;
  vertexSize: number;
  vertexComponentCount: number;
  attributes: ShaderAttributeLike[];
  program: unknown;
  uniforms: Record<string, unknown>;
  destroy(): void;
}

interface PipelinePoint {
  x: number;
  y: number;
  width: number;
}

interface TintQuad {
  TL: number;
  TR: number;
  BL: number;
  BR: number;
}

interface PipelineCall {
  readonly method: string;
  readonly args: readonly unknown[];
}

interface MockShaderUniformCall {
  readonly method: 'set1i' | 'set1iv' | 'set2f' | 'setMatrix4fv';
  readonly name: string;
  readonly value: unknown;
}

interface MockWebGLBufferWrapper {
  readonly id: number;
  readonly webGLBuffer: { readonly id: number };
}

interface MockProgramWrapper {
  readonly id: number;
  readonly webGLProgram: { readonly id: number };
  readonly vert: string;
  readonly frag: string;
}

interface MockRendererHarness {
  readonly renderer: {
    width: number;
    height: number;
    projectionWidth: number;
    projectionHeight: number;
    maxTextures: number;
    textureIndexes: number[];
    config: { batchSize: number };
    gl: Record<string, unknown>;
    currentProgram: unknown;
    whiteTexture: { readonly tag: string };
    pipelines: {
      set(pipeline: unknown, gameObject?: unknown): unknown;
      preBatch(gameObject: unknown): void;
      postBatch(gameObject: unknown): void;
    };
    createProgram(vert: string, frag: string): MockProgramWrapper;
    deleteProgram(prog: unknown): void;
    setProgram(prog: unknown): void;
    createAttribLocation(prog: unknown, name: string): { webGLAttribLocation: number };
    deleteAttribLocation(loc: unknown): void;
    createUniformLocation(prog: unknown, name: string): { webGLUniformLocation: { name: string } };
    deleteUniformLocation(loc: unknown): void;
    createVertexBuffer(dataOrSize: unknown, usage: number): MockWebGLBufferWrapper;
    deleteBuffer(buf: unknown): void;
    on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): void;
    off(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): void;
  };
  readonly game: {
    canvas: Record<string, unknown>;
    renderer: MockRendererHarness['renderer'];
  };
  readonly calls: PipelineCall[];
  readonly deletedBuffers: unknown[];
  readonly deletedPrograms: unknown[];
  readonly rendererListeners: Array<{ event: string; fn: unknown; ctx: unknown }>;
  readonly uniformCalls: MockShaderUniformCall[];
}

interface MultiPipelineInstance {
  name: string;
  game: unknown;
  renderer: unknown;
  manager: MockRendererHarness['renderer']['pipelines'] | null;
  config: Record<string, unknown> | null;
  shaders: WebGLShaderLike[] | null;
  currentShader: WebGLShaderLike | null | undefined;
  vertexBuffer: MockWebGLBufferWrapper | null | undefined;
  vertexViewF32: Float32Array | null | undefined;
  vertexViewU32: Uint32Array | null | undefined;
  vertexCapacity: number;
  vertexCount: number;
  currentUnit: number;
  topology: number;
  forceZero: boolean;
  hasBooted: boolean;
  _destroying?: boolean;
  _destroyed?: boolean;
  _tempMatrix1: TransformMatrixLike | null;
  _tempMatrix2: TransformMatrixLike | null;
  _tempMatrix3: TransformMatrixLike | null;
  calcMatrix: TransformMatrixLike | null;
  tempTriangle: PipelinePoint[] | null;
  strokeTint: TintQuad | null;
  fillTint: TintQuad | null;
  currentFrame: { u0: number; v0: number; u1: number; v1: number } | null;
  firstQuad: number[] | null;
  prevQuad: number[] | null;
  polygonCache: number[] | null;
  on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): unknown;
  onBoot: () => void;
  onBatch: () => void;
  boot(): void;
  resize(width: number, height: number): unknown;
  width: number;
  height: number;
  shouldFlush(amount?: number): boolean;
  flush(isPostFlush?: boolean): unknown;
  setTexture2D(texture?: unknown): number;
  setGameObject(gameObject: unknown, frame?: unknown): number;
  set1i(name: string, x: number): unknown;
  set1iv(name: string, value: number[]): unknown;
  set2f(name: string, x: number, y: number): unknown;
  batchQuad(...args: unknown[]): boolean;
  batchTri(...args: unknown[]): boolean;
  batchSprite(gameObject: unknown, camera: unknown, parentTransformMatrix?: TransformMatrixLike): void;
  batchTexture(...args: unknown[]): void;
  batchTextureFrame(
    frame: unknown,
    x: number,
    y: number,
    tint: number,
    alpha: number,
    transformMatrix: TransformMatrixLike,
    parentTransformMatrix?: TransformMatrixLike,
  ): void;
  batchFillRect(
    x: number,
    y: number,
    width: number,
    height: number,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  batchFillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  batchStrokeTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    lineWidth: number,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  batchFillPath(
    path: Array<{ x: number; y: number }>,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  batchStrokePath(
    path: PipelinePoint[],
    lineWidth: number,
    pathOpen: boolean,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  batchLine(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    aLineWidth: number,
    bLineWidth: number,
    lineWidth: number,
    index: number,
    closePath: boolean,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  destroy(): MultiPipelineInstance;
}

interface MultiPipelineCtor {
  new (config: Record<string, unknown>): MultiPipelineInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: Record<string, unknown>;
}

interface LoadModuleOptions {
  readonly overrides?: Readonly<Record<string, string>>;
}

function loadCjsModule(
  absPath: string,
  options: LoadModuleOptions = {},
  cache = new Map<string, unknown>(),
): unknown {
  const candidates = [absPath, `${absPath}.js`, `${absPath}.cjs`, join(absPath, 'index.js')];
  let resolvedPath = candidates.find((p) => existsSync(p) && statSync(p).isFile());
  if (!resolvedPath) {
    throw new Error(`Unable to resolve CJS module: ${absPath}`);
  }
  const normalized = resolvedPath.replace(/\\/g, '/');
  if (options.overrides) {
    for (const [suffix, targetAbsPath] of Object.entries(options.overrides)) {
      if (normalized.endsWith(suffix)) {
        resolvedPath = targetAbsPath;
        break;
      }
    }
  }
  if (cache.has(resolvedPath)) {
    return cache.get(resolvedPath);
  }
  const mod: { exports: unknown } = { exports: {} };
  cache.set(resolvedPath, mod.exports);
  const code = readFileSync(resolvedPath, 'utf8');
  const dir = dirname(resolvedPath);
  const req = (spec: string): unknown => {
    if (spec === 'eventemitter3') {
      return loadCjsModule(
        resolve(CONFIG_ROOT, 'node_modules/eventemitter3/index.js'),
        options,
        cache,
      );
    }
    if (spec.startsWith('.')) {
      return loadCjsModule(resolve(dir, spec), options, cache);
    }
    if (spec.startsWith('phaser/src/')) {
      return loadCjsModule(resolve(CONFIG_ROOT, 'node_modules', spec), options, cache);
    }
    throw new Error(`Unexpected require "${spec}" from ${resolvedPath}`);
  };
  const ctx = createContext({
    Error,
    TypeError,
    RangeError,
    Object,
    Array,
    Boolean,
    Number,
    String,
    Math,
    ArrayBuffer,
    Float32Array,
    Uint32Array,
    Uint8Array,
    Int32Array,
    Set,
    Map,
    console,
    isFinite,
    parseInt,
    parseFloat,
  });
  const wrapperFn = runInContext(
    `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`,
    ctx,
  ) as (
    exports: unknown,
    require: (spec: string) => unknown,
    module: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;
  wrapperFn(mod.exports, req, mod, resolvedPath, dir);
  cache.set(resolvedPath, mod.exports);
  return mod.exports;
}

const STOCK_MULTI_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js',
);
const STOCK_MOBILE_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/pipelines/MobilePipeline.js',
);
const STOCK_TRANSFORM_MATRIX_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/TransformMatrix.js',
);
const STOCK_WEBGL_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/WebGLPipeline.js',
);

const SLIM_OVERRIDES: Readonly<Record<string, string>> = {
  'renderer/webgl/pipelines/MultiPipeline.js': PHASER_SLIM_MULTI_PIPELINE,
  'renderer/webgl/WebGLPipeline.js': PHASER_SLIM_WEBGL_PIPELINE,
  'renderer/webgl/WebGLShader.js': PHASER_SLIM_WEBGL_SHADER,
  'gameobjects/components/TransformMatrix.js': PHASER_SLIM_TRANSFORM_MATRIX,
  'geom/polygon/Earcut.js': PHASER_SLIM_EARCUT,
  'math/Matrix4.js': PHASER_SLIM_MATRIX4,
};

function loadStockStack(): {
  MultiPipeline: MultiPipelineCtor;
  MobilePipeline: MultiPipelineCtor;
  WebGLPipeline: unknown;
  TransformMatrix: TransformMatrixCtor;
} {
  const cache = new Map<string, unknown>();
  return {
    MultiPipeline: loadCjsModule(STOCK_MULTI_PIPELINE_PATH, {}, cache) as MultiPipelineCtor,
    MobilePipeline: loadCjsModule(STOCK_MOBILE_PIPELINE_PATH, {}, cache) as MultiPipelineCtor,
    WebGLPipeline: loadCjsModule(STOCK_WEBGL_PIPELINE_PATH, {}, cache),
    TransformMatrix: loadCjsModule(STOCK_TRANSFORM_MATRIX_PATH, {}, cache) as TransformMatrixCtor,
  };
}

function loadSlimStack(): {
  MultiPipeline: MultiPipelineCtor;
  MobilePipeline: MultiPipelineCtor;
  WebGLPipeline: unknown;
  TransformMatrix: TransformMatrixCtor;
} {
  const cache = new Map<string, unknown>();
  return {
    MultiPipeline: loadCjsModule(PHASER_SLIM_MULTI_PIPELINE, { overrides: SLIM_OVERRIDES }, cache) as MultiPipelineCtor,
    MobilePipeline: loadCjsModule(STOCK_MOBILE_PIPELINE_PATH, { overrides: SLIM_OVERRIDES }, cache) as MultiPipelineCtor,
    WebGLPipeline: loadCjsModule(PHASER_SLIM_WEBGL_PIPELINE, { overrides: SLIM_OVERRIDES }, cache),
    TransformMatrix: loadCjsModule(PHASER_SLIM_TRANSFORM_MATRIX, { overrides: SLIM_OVERRIDES }, cache) as TransformMatrixCtor,
  };
}

const stockStack = loadStockStack();
const slimStack = loadSlimStack();

function createMockRendererHarness(maxTextures = 8): MockRendererHarness {
  const calls: PipelineCall[] = [];
  const deletedBuffers: unknown[] = [];
  const deletedPrograms: unknown[] = [];
  const rendererListeners: Array<{ event: string; fn: unknown; ctx: unknown }> = [];
  const uniformCalls: MockShaderUniformCall[] = [];

  let nextBufferId = 1;
  let nextProgramId = 1;
  let boundBuffer: unknown = null;

  const glUniforms = [
    { name: 'uProjectionMatrix' },
    { name: 'uResolution' },
    { name: 'uMainSampler[0]' },
  ];
  const attribMap: Record<string, number> = {
    inPosition: 0,
    inTexCoord: 1,
    inTexId: 2,
    inTintEffect: 3,
    inTint: 4,
  };

  const gl: Record<string, unknown> = {
    TRIANGLES: 4,
    ARRAY_BUFFER: 0x8892,
    ARRAY_BUFFER_BINDING: 0x8894,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    ACTIVE_UNIFORMS: 0x8b86,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    FLOAT: 5126,
    UNSIGNED_BYTE: 5121,
    getParameter(pname: number): unknown {
      return pname === 0x8894 ? boundBuffer : null;
    },
    bindBuffer(_target: number, buf: unknown): void {
      boundBuffer = buf;
    },
    getProgramParameter(_prog: unknown, pname: number): number {
      return pname === 0x8b86 ? glUniforms.length : 0;
    },
    getActiveUniform(_prog: unknown, index: number): { name: string } | null {
      return glUniforms[index] ?? null;
    },
    enableVertexAttribArray(_loc: number): void {},
    disableVertexAttribArray(_loc: number): void {},
    vertexAttribPointer(
      _loc: number,
      _size: number,
      _type: number,
      _normalized: boolean,
      _stride: number,
      _offset: number,
    ): void {},
    uniform1i(loc: { name: string }, x: number): void {
      uniformCalls.push({ method: 'set1i', name: loc.name, value: x });
    },
    uniform1iv(loc: { name: string }, value: number[]): void {
      uniformCalls.push({ method: 'set1iv', name: loc.name, value: [...value] });
    },
    uniform2f(loc: { name: string }, x: number, y: number): void {
      uniformCalls.push({ method: 'set2f', name: loc.name, value: [x, y] });
    },
    uniformMatrix4fv(loc: { name: string }, _transpose: boolean, value: Float32Array): void {
      uniformCalls.push({ method: 'setMatrix4fv', name: loc.name, value: Array.from(value) });
    },
    bufferData(): void {},
    bufferSubData(): void {},
    activeTexture(): void {},
    bindTexture(): void {},
    drawArrays(): void {},
  };

  const textureIndexes: number[] = [];
  for (let i = 0; i < maxTextures; i += 1) {
    textureIndexes.push(i);
  }

  const pipelines = {
    set(pipeline: unknown, gameObject?: unknown): unknown {
      calls.push({
        method: 'pipelines.set',
        args: gameObject === undefined ? [pipeline === activeRef ? '<self>' : pipeline] : [pipeline === activeRef ? '<self>' : pipeline, gameObject],
      });
      return pipeline;
    },
    preBatch(gameObject: unknown): void {
      calls.push({ method: 'pipelines.preBatch', args: [gameObject] });
    },
    postBatch(gameObject: unknown): void {
      calls.push({ method: 'pipelines.postBatch', args: [gameObject] });
    },
  };

  let activeRef: unknown = null;

  const renderer: MockRendererHarness['renderer'] = {
    width: 1280,
    height: 720,
    projectionWidth: 1280,
    projectionHeight: 720,
    maxTextures,
    textureIndexes,
    config: { batchSize: 16 },
    gl,
    currentProgram: null,
    whiteTexture: { tag: 'white' },
    pipelines,
    createProgram(vert: string, frag: string): MockProgramWrapper {
      const id = nextProgramId++;
      return { id, webGLProgram: { id }, vert, frag };
    },
    deleteProgram(prog: unknown): void {
      deletedPrograms.push(prog);
    },
    setProgram(prog: unknown): void {
      renderer.currentProgram = prog;
    },
    createAttribLocation(_prog: unknown, name: string): { webGLAttribLocation: number } {
      return { webGLAttribLocation: attribMap[name] ?? -1 };
    },
    deleteAttribLocation(): void {},
    createUniformLocation(_prog: unknown, name: string): { webGLUniformLocation: { name: string } } {
      return { webGLUniformLocation: { name } };
    },
    deleteUniformLocation(): void {},
    createVertexBuffer(): MockWebGLBufferWrapper {
      const id = nextBufferId++;
      return { id, webGLBuffer: { id } };
    },
    deleteBuffer(buf: unknown): void {
      deletedBuffers.push(buf);
    },
    on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): void {
      rendererListeners.push({ event, fn, ctx });
    },
    off(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): void {
      for (let i = rendererListeners.length - 1; i >= 0; i -= 1) {
        const entry = rendererListeners[i]!;
        if (entry.event === event && entry.fn === fn && entry.ctx === ctx) {
          rendererListeners.splice(i, 1);
        }
      }
    },
  };

  const game = {
    canvas: { width: 1280, height: 720 },
    renderer,
  };

  const harness: MockRendererHarness = {
    renderer,
    game,
    calls,
    deletedBuffers,
    deletedPrograms,
    rendererListeners,
    uniformCalls,
  };

  // Helper setter so pipelines.set logs '<self>' cleanly without leaking instance identity
  Object.defineProperty(harness, '_setSelf', {
    value(inst: unknown) {
      activeRef = inst;
    },
    enumerable: false,
  });

  return harness;
}

interface InstrumentedPipeline {
  readonly pipeline: MultiPipelineInstance;
  readonly harness: MockRendererHarness;
  readonly calls: PipelineCall[];
  setForceFlush(flag: boolean): void;
  setTextureUnitReturn(unit: number): void;
  setGameObjectUnitReturn(unit: number): void;
}

function createInstrumentedPipeline(
  Ctor: MultiPipelineCtor,
  configOverrides: Record<string, unknown> = {},
): InstrumentedPipeline {
  const harness = createMockRendererHarness(8);
  const pipeline = new Ctor({ game: harness.game, ...configOverrides });
  (harness as unknown as { _setSelf(inst: unknown): void })._setSelf(pipeline);
  pipeline.manager = harness.renderer.pipelines;

  let forceFlush = false;
  let texUnitReturn = 2;
  let goUnitReturn = 5;

  pipeline.shouldFlush = (amount?: number): boolean => {
    harness.calls.push({ method: 'shouldFlush', args: [amount] });
    return forceFlush;
  };
  pipeline.flush = (isPostFlush?: boolean): unknown => {
    harness.calls.push({ method: 'flush', args: isPostFlush === undefined ? [] : [isPostFlush] });
    return pipeline;
  };
  pipeline.setTexture2D = (texture?: unknown): number => {
    harness.calls.push({ method: 'setTexture2D', args: [texture] });
    return texUnitReturn;
  };
  pipeline.setGameObject = (gameObject: unknown, frame?: unknown): number => {
    harness.calls.push({ method: 'setGameObject', args: [gameObject, frame] });
    return goUnitReturn;
  };
  pipeline.batchQuad = (...args: unknown[]): boolean => {
    harness.calls.push({ method: 'batchQuad', args });
    return false;
  };
  pipeline.batchTri = (...args: unknown[]): boolean => {
    harness.calls.push({ method: 'batchTri', args });
    return false;
  };

  return {
    pipeline,
    harness,
    calls: harness.calls,
    setForceFlush(flag: boolean) {
      forceFlush = flag;
    },
    setTextureUnitReturn(unit: number) {
      texUnitReturn = unit;
    },
    setGameObjectUnitReturn(unit: number) {
      goUnitReturn = unit;
    },
  };
}

function makeMatrixPair(
  a: number,
  b: number,
  c: number,
  d: number,
  tx: number,
  ty: number,
): { stock: TransformMatrixLike; slim: TransformMatrixLike } {
  return {
    stock: new stockStack.TransformMatrix(a, b, c, d, tx, ty),
    slim: new slimStack.TransformMatrix(a, b, c, d, tx, ty),
  };
}

function snapshotMatrix(m: TransformMatrixLike | null): number[] | null {
  return m && m.matrix ? Array.from(m.matrix) : null;
}

describe('Slim MultiPipeline (W203): constructor, shader attributes & fastGraphicsBatch compatibility', () => {
  it('preserves constructor metadata, prototype arities, default shaders/attributes, and zero cross-instance aliasing', () => {
    expect(slimStack.MultiPipeline.name).toBe('MultiPipeline');
    expect(slimStack.MultiPipeline.length).toBe(stockStack.MultiPipeline.length);

    const methods = [
      'boot',
      'batchSprite',
      'batchTexture',
      'batchTextureFrame',
      'batchFillRect',
      'batchFillTriangle',
      'batchStrokeTriangle',
      'batchFillPath',
      'batchStrokePath',
      'batchLine',
      'destroy',
    ] as const;

    for (const name of methods) {
      const stockFn = stockStack.MultiPipeline.prototype[name] as (...args: unknown[]) => unknown;
      const slimFn = slimStack.MultiPipeline.prototype[name] as (...args: unknown[]) => unknown;
      expect(typeof slimFn).toBe('function');
      expect(slimFn.length).toBe(stockFn.length);
    }

    const hStock = createMockRendererHarness(8);
    const hSlim1 = createMockRendererHarness(8);
    const hSlim2 = createMockRendererHarness(8);

    const cfgStock: Record<string, unknown> = { game: hStock.game };
    const cfgSlim1: Record<string, unknown> = { game: hSlim1.game };
    const cfgSlim2: Record<string, unknown> = { game: hSlim2.game };

    const pStock = new stockStack.MultiPipeline(cfgStock);
    const pSlim1 = new slimStack.MultiPipeline(cfgSlim1);
    const pSlim2 = new slimStack.MultiPipeline(cfgSlim2);

    expect(pSlim1 instanceof (slimStack.WebGLPipeline as new (...a: unknown[]) => unknown)).toBe(true);
    expect(cfgSlim1['fragShader']).toBe(cfgStock['fragShader']);
    expect(cfgSlim1['vertShader']).toBe(cfgStock['vertShader']);
    expect(cfgSlim1['attributes']).toEqual(cfgStock['attributes']);
    expect(cfgSlim1['resizeUniform']).toBe('uResolution');

    // Custom fragShader still runs through parseFragmentShaderMaxTextures
    const hCustom = createMockRendererHarness(4);
    const cfgCustom: Record<string, unknown> = {
      game: hCustom.game,
      fragShader: 'uniform sampler2D uMainSampler[%count%]; void main() { %forloop% }',
      vertShader: 'void main() {}',
      attributes: [{ name: 'inPosition', size: 2 }],
    };
    const pCustom = new slimStack.MultiPipeline(cfgCustom);
    expect(String(cfgCustom['fragShader'])).toContain('uMainSampler[4]');
    expect(String(cfgCustom['fragShader'])).toContain('uMainSampler[3]');
    expect(cfgCustom['vertShader']).toBe('void main() {}');
    expect(cfgCustom['attributes']).toEqual([{ name: 'inPosition', size: 2 }]);
    expect(cfgCustom['resizeUniform']).toBe('uResolution');
    pCustom.destroy();

    // Distinct mutable state per instance
    expect(pSlim1._tempMatrix1).not.toBe(pSlim2._tempMatrix1);
    expect(pSlim1._tempMatrix2).not.toBe(pSlim2._tempMatrix2);
    expect(pSlim1._tempMatrix3).not.toBe(pSlim2._tempMatrix3);
    expect(pSlim1.calcMatrix).not.toBe(pSlim2.calcMatrix);
    expect(pSlim1.tempTriangle).not.toBe(pSlim2.tempTriangle);
    expect(pSlim1.tempTriangle![0]).not.toBe(pSlim1.tempTriangle![1]);
    expect(pSlim1.strokeTint).not.toBe(pSlim1.fillTint);
    expect(pSlim1.strokeTint).not.toBe(pSlim2.strokeTint);
    expect(pSlim1.fillTint).not.toBe(pSlim2.fillTint);
    expect(pSlim1.currentFrame).toEqual({ u0: 0, v0: 0, u1: 1, v1: 1 });
    expect(pSlim1.currentFrame).not.toBe(pSlim2.currentFrame);
    expect(pSlim1.firstQuad).toEqual([0, 0, 0, 0, 0]);
    expect(pSlim1.prevQuad).toEqual([0, 0, 0, 0, 0]);
    expect(pSlim1.firstQuad).not.toBe(pSlim1.prevQuad);
    expect(pSlim1.polygonCache).toEqual([]);
    expect(pSlim1.polygonCache).not.toBe(pSlim2.polygonCache);
    expect(cfgSlim1['attributes']).not.toBe(cfgSlim2['attributes']);

    pStock.destroy();
    pSlim1.destroy();
    pSlim2.destroy();
  });

  it('boots with exact fastGraphicsBatch.ts attribute layout (28 B stride, 7 components, 5 attributes) and matches stock boot()', () => {
    const hStock = createMockRendererHarness(6);
    const hSlim = createMockRendererHarness(6);

    const pStock = new stockStack.MultiPipeline({ game: hStock.game });
    const pSlim = new slimStack.MultiPipeline({ game: hSlim.game });

    pStock.boot();
    pSlim.boot();

    expect(pSlim.hasBooted).toBe(true);
    expect(pSlim.topology).toBe(4);
    expect(pSlim.vertexViewF32).toBeInstanceOf(Float32Array);
    expect(pSlim.vertexViewU32).toBeInstanceOf(Uint32Array);
    expect(pSlim.vertexCapacity).toBe(16 * 6);

    // Exact attribute layout required by src/render/fastGraphicsBatch.ts hasCompatibleMultiPipelineAttributes
    const shader = pSlim.currentShader!;
    expect(shader.vertexSize).toBe(28);
    expect(shader.vertexComponentCount).toBe(7);
    expect(shader.attributes.map((a) => ({
      name: a.name,
      size: a.size,
      type: a.type,
      normalized: a.normalized,
      offset: a.offset,
    }))).toEqual([
      { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
      { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
      { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
      { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
      { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
    ]);

    // Uniform uploads from boot() match stock identically
    expect(hSlim.uniformCalls).toEqual(hStock.uniformCalls);
    expect(hSlim.uniformCalls).toContainEqual({
      method: 'set1iv',
      name: 'uMainSampler',
      value: [0, 1, 2, 3, 4, 5],
    });
    expect(hSlim.uniformCalls).toContainEqual({
      method: 'set2f',
      name: 'uResolution',
      value: [1280, 720],
    });

    pStock.destroy();
    pSlim.destroy();
  });

  it('guards boot() cleanly when destroyed beforehand or destroyed inside Events.BOOT / onBoot()', () => {
    const h1 = createMockRendererHarness(4);
    const preDestroyed = new slimStack.MultiPipeline({ game: h1.game });
    preDestroyed.destroy();
    expect(() => preDestroyed.boot()).not.toThrow();
    expect(h1.uniformCalls).toEqual([]);

    // Destroy inside onBoot() during WebGLPipeline.prototype.boot()
    const h2 = createMockRendererHarness(4);
    const pSlim = new slimStack.MultiPipeline({ game: h2.game });
    pSlim.onBoot = () => {
      pSlim.destroy();
    };
    expect(() => pSlim.boot()).not.toThrow();
    expect(pSlim._destroyed).toBe(true);
    expect(pSlim.renderer).toBeNull();
    expect(h2.uniformCalls).toEqual([]);

    // Contrast: stock MultiPipeline.boot() crashes with TypeError when destroyed inside onBoot()
    const hStock = createMockRendererHarness(4);
    const pStock = new stockStack.MultiPipeline({ game: hStock.game });
    pStock.onBoot = () => {
      pStock.destroy();
    };
    let stockBootErr: unknown;
    try {
      pStock.boot();
    } catch (err) {
      stockBootErr = err;
    }
    expect(stockBootErr).toBeDefined();
    expect((stockBootErr as { name?: string }).name).toBe('TypeError');
    expect(String((stockBootErr as { message?: string }).message)).toMatch(/textureIndexes/);
  });

  it('[R204-1 P2] guards duplicate and re-entrant boot() so uResolution, currentProgram, and uniform uploads are never corrupted or doubled', () => {
    // 1. Duplicate boot() after resize() must not clobber uResolution or hijack renderer.currentProgram
    const hDup = createMockRendererHarness(4);
    const pDup = new slimStack.MultiPipeline({ game: hDup.game });
    pDup.boot();
    expect(pDup.hasBooted).toBe(true);
    pDup.resize(640, 360);
    expect(pDup.width).toBe(640);
    expect(pDup.height).toBe(360);
    const resCallsAfterResize = hDup.uniformCalls.filter((c) => c.name === 'uResolution');
    expect(resCallsAfterResize[resCallsAfterResize.length - 1]?.value).toEqual([640, 360]);

    const foreignProg = { id: 999, webGLProgram: { id: 999 } };
    hDup.renderer.currentProgram = foreignProg;
    const uniformCountBeforeDup = hDup.uniformCalls.length;

    pDup.boot();

    expect(hDup.uniformCalls.length).toBe(uniformCountBeforeDup);
    expect(hDup.renderer.currentProgram).toBe(foreignProg);
    expect(pDup.width).toBe(640);
    expect(pDup.height).toBe(360);
    pDup.destroy();

    // 2. Re-entrant boot() inside onBoot() must emit uMainSampler and uResolution exactly once
    const hReOnBoot = createMockRendererHarness(4);
    const pReOnBoot = new slimStack.MultiPipeline({ game: hReOnBoot.game });
    let onBootCalls = 0;
    pReOnBoot.onBoot = () => {
      onBootCalls += 1;
      if (onBootCalls === 1) {
        pReOnBoot.boot();
      }
    };
    pReOnBoot.boot();
    expect(onBootCalls).toBe(1);
    expect(pReOnBoot.hasBooted).toBe(true);
    expect(hReOnBoot.uniformCalls.filter((c) => c.name === 'uMainSampler')).toHaveLength(1);
    expect(hReOnBoot.uniformCalls.filter((c) => c.name === 'uResolution')).toHaveLength(1);
    pReOnBoot.destroy();

    // 3. Re-entrant boot() inside Events.BOOT ('pipelineboot') must emit uMainSampler and uResolution exactly once
    const hReEv = createMockRendererHarness(4);
    const pReEv = new slimStack.MultiPipeline({ game: hReEv.game });
    let evCalls = 0;
    pReEv.on('pipelineboot', () => {
      evCalls += 1;
      if (evCalls === 1) {
        pReEv.boot();
      }
    });
    pReEv.boot();
    expect(evCalls).toBe(1);
    expect(pReEv.hasBooted).toBe(true);
    expect(hReEv.uniformCalls.filter((c) => c.name === 'uMainSampler')).toHaveLength(1);
    expect(hReEv.uniformCalls.filter((c) => c.name === 'uResolution')).toHaveLength(1);
    pReEv.destroy();
  });
});

describe('Slim MultiPipeline (W203): stock-vs-slim differential parity across all 9 batching methods', () => {
  it('matches stock batchSprite across normal, flipped, customPivot, cropped, updateCropUVs, parentMatrix, roundPixels, and flush paths', () => {
    const scenarios = [
      {
        label: 'normal rotated + scaled + scrolled + flush',
        forceFlush: true,
        flipX: false,
        flipY: false,
        customPivot: false,
        isCropped: false,
        cropFlipMismatch: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        tintFill: 0,
      },
      {
        label: 'flipped X+Y without customPivot',
        forceFlush: false,
        flipX: true,
        flipY: true,
        customPivot: false,
        isCropped: false,
        cropFlipMismatch: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        tintFill: 1,
      },
      {
        label: 'flipped X+Y WITH customPivot',
        forceFlush: false,
        flipX: true,
        flipY: true,
        customPivot: true,
        isCropped: false,
        cropFlipMismatch: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        tintFill: 0,
      },
      {
        label: 'cropped with stale crop flip flags triggering updateCropUVs + parentMatrix + roundPixels',
        forceFlush: false,
        flipX: true,
        flipY: false,
        customPivot: false,
        isCropped: true,
        cropFlipMismatch: true,
        withParent: true,
        roundPixels: true,
        renderRoundPixels: true,
        tintFill: 1,
      },
      {
        label: 'cropped with matching crop flip flags (no updateCropUVs)',
        forceFlush: false,
        flipX: false,
        flipY: true,
        customPivot: false,
        isCropped: true,
        cropFlipMismatch: false,
        withParent: true,
        roundPixels: false,
        renderRoundPixels: true,
        tintFill: 0,
      },
    ] as const;

    for (const sc of scenarios) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);
      stockInst.setForceFlush(sc.forceFlush);
      slimInst.setForceFlush(sc.forceFlush);

      const camMat = makeMatrixPair(1.15, 0.12, -0.08, 0.95, 24.3, -13.7);
      const parentMat = sc.withParent ? makeMatrixPair(0.9, 0.25, -0.25, 0.9, 41.5, 19.25) : null;

      const makeSpriteAndCam = (matrix: TransformMatrixLike) => {
        const cropUpdates: Array<{ flipX: boolean; flipY: boolean }> = [];
        const tex = { tag: 'sprite-tex' };
        const frame = {
          glTexture: tex,
          source: { glTexture: tex },
          u0: 0.1,
          v0: 0.2,
          u1: 0.85,
          v1: 0.95,
          x: 4,
          y: 6,
          cutWidth: 48,
          cutHeight: 64,
          realWidth: 64,
          realHeight: 80,
          customPivot: sc.customPivot,
          updateCropUVs(crop: Record<string, unknown>, fx: boolean, fy: boolean): void {
            cropUpdates.push({ flipX: fx, flipY: fy });
            crop['flipX'] = fx;
            crop['flipY'] = fy;
            crop['u0'] = fx ? 0.65 : 0.2;
            crop['v0'] = fy ? 0.75 : 0.3;
            crop['u1'] = fx ? 0.9 : 0.55;
            crop['v1'] = fy ? 0.95 : 0.7;
          },
        };
        const go = {
          frame,
          x: 103.67,
          y: 217.89,
          rotation: 0.42,
          scaleX: 1.35,
          scaleY: 0.78,
          scrollFactorX: 0.8,
          scrollFactorY: 1.2,
          displayOriginX: 22,
          displayOriginY: 30,
          flipX: sc.flipX,
          flipY: sc.flipY,
          isCropped: sc.isCropped,
          _crop: {
            flipX: sc.cropFlipMismatch ? !sc.flipX : sc.flipX,
            flipY: sc.cropFlipMismatch ? !sc.flipY : sc.flipY,
            u0: 0.22,
            v0: 0.33,
            u1: 0.66,
            v1: 0.77,
            x: 8,
            y: 10,
            width: 28,
            height: 36,
          },
          tintTopLeft: 0xff1122,
          tintTopRight: 0x33dd44,
          tintBottomLeft: 0x5566ee,
          tintBottomRight: 0xaabbcc,
          _alphaTL: 0.9,
          _alphaTR: 0.8,
          _alphaBL: 0.7,
          _alphaBR: 0.6,
          tintFill: sc.tintFill,
        };
        const cam = {
          matrix,
          scrollX: 37.4,
          scrollY: -18.6,
          alpha: 0.85,
          roundPixels: sc.roundPixels,
          renderRoundPixels: sc.renderRoundPixels,
        };
        return { go, cam, cropUpdates };
      };

      const sArgs = makeSpriteAndCam(camMat.stock);
      const lArgs = makeSpriteAndCam(camMat.slim);

      stockInst.pipeline.batchSprite(sArgs.go, sArgs.cam, parentMat?.stock);
      slimInst.pipeline.batchSprite(lArgs.go, lArgs.cam, parentMat?.slim);

      expect(lArgs.cropUpdates, sc.label).toEqual(sArgs.cropUpdates);
      expect(slimInst.calls.map((c) => c.method), sc.label).toEqual(
        stockInst.calls.map((c) => c.method),
      );
      const stockQuad = stockInst.calls.find((c) => c.method === 'batchQuad')!;
      const slimQuad = slimInst.calls.find((c) => c.method === 'batchQuad')!;
      expect(slimQuad.args.length, sc.label).toBe(20);
      expect(slimQuad.args.slice(1, 18), sc.label).toEqual(stockQuad.args.slice(1, 18));
      expect(slimQuad.args[19], sc.label).toBe(stockQuad.args[19]);

      expect(snapshotMatrix(slimInst.pipeline._tempMatrix1), sc.label).toEqual(
        snapshotMatrix(stockInst.pipeline._tempMatrix1),
      );
      expect(snapshotMatrix(slimInst.pipeline._tempMatrix2), sc.label).toEqual(
        snapshotMatrix(stockInst.pipeline._tempMatrix2),
      );
      expect(snapshotMatrix(slimInst.pipeline._tempMatrix3), sc.label).toEqual(
        snapshotMatrix(stockInst.pipeline._tempMatrix3),
      );
    }
  });

  it('matches stock batchTexture across RenderTexture flipY, skipFlip, cropped+flipped, parentMatrix, custom textureUnit, and skipPrePost', () => {
    const cases = [
      {
        label: 'standard texture, default textureUnit, pre/post enabled',
        isRenderTexture: false,
        skipFlip: false,
        flipX: false,
        flipY: false,
        isCropped: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        textureUnit: undefined as number | null | undefined,
        skipPrePost: undefined as boolean | undefined,
      },
      {
        label: 'RenderTexture flipY inversion (skipFlip=false, flipY=false -> inverted)',
        isRenderTexture: true,
        skipFlip: false,
        flipX: false,
        flipY: false,
        isCropped: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        textureUnit: null,
        skipPrePost: false,
      },
      {
        label: 'RenderTexture flipY double inversion (skipFlip=false, flipY=true -> uninverted)',
        isRenderTexture: true,
        skipFlip: false,
        flipX: true,
        flipY: true,
        isCropped: false,
        withParent: true,
        roundPixels: true,
        renderRoundPixels: true,
        textureUnit: 0,
        skipPrePost: true,
      },
      {
        label: 'RenderTexture with skipFlip=true (no flipY inversion)',
        isRenderTexture: true,
        skipFlip: true,
        flipX: false,
        flipY: false,
        isCropped: false,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        textureUnit: 3,
        skipPrePost: false,
      },
      {
        label: 'cropped + flipped X/Y + RenderTexture + parentMatrix + u/v offsets',
        isRenderTexture: true,
        skipFlip: false,
        flipX: true,
        flipY: true,
        isCropped: true,
        withParent: true,
        roundPixels: true,
        renderRoundPixels: true,
        textureUnit: undefined,
        skipPrePost: false,
      },
      {
        label: 'cropped + unflipped + skipPrePost=true',
        isRenderTexture: false,
        skipFlip: false,
        flipX: false,
        flipY: false,
        isCropped: true,
        withParent: false,
        roundPixels: false,
        renderRoundPixels: false,
        textureUnit: 4,
        skipPrePost: true,
      },
    ] as const;

    for (const tc of cases) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);
      const camMat = makeMatrixPair(1.2, -0.05, 0.07, 1.1, -12.4, 33.8);
      const parentMat = tc.withParent ? makeMatrixPair(0.85, -0.2, 0.2, 0.85, 50.2, -14.7) : null;

      const runOne = (
        inst: InstrumentedPipeline,
        cMat: TransformMatrixLike,
        pMat: TransformMatrixLike | undefined,
      ) => {
        const go = {
          tag: 'go',
          isCropped: tc.isCropped,
          _crop: { x: 10, y: 12, width: 32, height: 24 },
        };
        const tex = { tag: 'tex', isRenderTexture: tc.isRenderTexture };
        const cam = {
          matrix: cMat,
          scrollX: 25.5,
          scrollY: 14.25,
          roundPixels: tc.roundPixels,
          renderRoundPixels: tc.renderRoundPixels,
        };
        inst.pipeline.batchTexture(
          go,
          tex,
          256, 128,
          75.6, 88.9,
          64, 48,
          1.25, 0.9,
          0.35,
          tc.flipX, tc.flipY,
          0.75, 1.15,
          16, 12,
          32, 16, 64, 48,
          0xff112233, 0xff445566, 0xff778899, 0xffaabbcc, 1,
          0.05, -0.02,
          cam,
          pMat,
          tc.skipFlip,
          tc.textureUnit,
          tc.skipPrePost,
        );
      };

      runOne(stockInst, camMat.stock, parentMat?.stock);
      runOne(slimInst, camMat.slim, parentMat?.slim);

      expect(slimInst.calls.map((c) => c.method), tc.label).toEqual(
        stockInst.calls.map((c) => c.method),
      );
      const stockQuad = stockInst.calls.find((c) => c.method === 'batchQuad')!;
      const slimQuad = slimInst.calls.find((c) => c.method === 'batchQuad')!;
      expect(slimQuad.args.length, tc.label).toBe(20);
      expect(slimQuad.args.slice(1, 18), tc.label).toEqual(stockQuad.args.slice(1, 18));
      expect(slimQuad.args[19], tc.label).toBe(stockQuad.args[19]);
    }

    // Slim bonus safety: null gameObject does not crash on isCropped check and skips pre/post
    const slimNullGo = createInstrumentedPipeline(slimStack.MultiPipeline);
    const cam = {
      matrix: new slimStack.TransformMatrix(),
      scrollX: 0,
      scrollY: 0,
      roundPixels: false,
      renderRoundPixels: false,
    };
    expect(() =>
      slimNullGo.pipeline.batchTexture(
        null,
        { isRenderTexture: false },
        128, 128,
        10, 20, 32, 32,
        1, 1, 0,
        false, false,
        1, 1,
        0, 0,
        0, 0, 32, 32,
        0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0,
        0, 0,
        cam,
        undefined,
        false,
        undefined,
        false,
      ),
    ).not.toThrow();
    expect(slimNullGo.calls.map((c) => c.method)).toEqual([
      'pipelines.set',
      'setTexture2D',
      'batchQuad',
    ]);
  });

  it('matches stock batchTextureFrame with and without parentTransformMatrix', () => {
    for (const withParent of [false, true]) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);
      const tm = makeMatrixPair(1.4, 0.3, -0.2, 0.8, 15, 25);
      const pm = withParent ? makeMatrixPair(0.7, -0.1, 0.15, 1.2, -10, 40) : null;

      const srcTex = { tag: 'source-gl-tex' };
      const frameTex = { tag: 'frame-gl-tex' };
      const frame = {
        width: 40,
        height: 28,
        u0: 0.125,
        v0: 0.25,
        u1: 0.625,
        v1: 0.75,
        source: { glTexture: srcTex },
        glTexture: frameTex,
      };

      stockInst.pipeline.batchTextureFrame(frame, 12, -8, 0x336699, 0.75, tm.stock, pm?.stock);
      slimInst.pipeline.batchTextureFrame(frame, 12, -8, 0x336699, 0.75, tm.slim, pm?.slim);

      expect(slimInst.calls).toEqual(stockInst.calls);
      const quadCall = slimInst.calls.find((c) => c.method === 'batchQuad')!;
      expect(quadCall.args.length).toBe(20);
      expect(quadCall.args[18]).toBe(frameTex);
      const setTexCall = slimInst.calls.find((c) => c.method === 'setTexture2D')!;
      expect(setTexCall.args[0]).toBe(srcTex);
    }
  });

  it('matches stock batchFillRect, batchFillTriangle, and batchStrokeTriangle with and without parentMatrix', () => {
    for (const withParent of [false, true]) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);

      const tintFill: TintQuad = { TL: 0xff112233, TR: 0xee445566, BL: 0xdd778899, BR: 0xccaabbcc };
      const tintStroke: TintQuad = { TL: 0xffabcdef, TR: 0xee123456, BL: 0xdd654321, BR: 0xccfedcba };
      Object.assign(stockInst.pipeline.fillTint!, tintFill);
      Object.assign(slimInst.pipeline.fillTint!, tintFill);
      Object.assign(stockInst.pipeline.strokeTint!, tintStroke);
      Object.assign(slimInst.pipeline.strokeTint!, tintStroke);

      // Pre-seed calcMatrix so the parentMatrix=undefined branch proves pre-existing calcMatrix is used
      stockInst.pipeline.calcMatrix!.setTransform(1.1, 0.2, -0.15, 0.95, 7, 11);
      slimInst.pipeline.calcMatrix!.setTransform(1.1, 0.2, -0.15, 0.95, 7, 11);

      const cur = makeMatrixPair(0.8, 0.1, -0.1, 1.3, 18, -9);
      const par = withParent ? makeMatrixPair(1.2, -0.25, 0.25, 0.9, 30, 15) : null;

      stockInst.pipeline.batchFillRect(10, 20, 80, 45, cur.stock, par?.stock);
      slimInst.pipeline.batchFillRect(10, 20, 80, 45, cur.slim, par?.slim);

      stockInst.pipeline.batchFillTriangle(0, 0, 50, 12, 18, 60, cur.stock, par?.stock);
      slimInst.pipeline.batchFillTriangle(0, 0, 50, 12, 18, 60, cur.slim, par?.slim);

      stockInst.pipeline.batchStrokeTriangle(5, 10, 90, 25, 35, 85, 2, cur.stock, par?.stock);
      slimInst.pipeline.batchStrokeTriangle(5, 10, 90, 25, 35, 85, 2, cur.slim, par?.slim);

      stockInst.pipeline.batchStrokeTriangle(5, 10, 90, 25, 35, 85, 7, cur.stock, par?.stock);
      slimInst.pipeline.batchStrokeTriangle(5, 10, 90, 25, 35, 85, 7, cur.slim, par?.slim);

      expect(slimInst.calls).toEqual(stockInst.calls);
      expect(slimInst.pipeline.tempTriangle).toEqual(stockInst.pipeline.tempTriangle);
      // Verify exact argument arities for batchQuad (18) and batchTri (15)
      for (const c of slimInst.calls) {
        if (c.method === 'batchQuad') expect(c.args.length).toBe(18);
        if (c.method === 'batchTri') expect(c.args.length).toBe(15);
      }
    }
  });

  it('matches stock batchFillPath (Earcut convex, concave, empty) and clears polygonCache even if batchTri throws', () => {
    const polygons = [
      // Convex quad
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 60 },
        { x: 0, y: 60 },
      ],
      // Concave L-shape polygon
      [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
        { x: 80, y: 20 },
        { x: 20, y: 20 },
        { x: 20, y: 80 },
        { x: 0, y: 80 },
      ],
      // Empty path
      [],
    ];

    for (const poly of polygons) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);
      const fillTint: TintQuad = { TL: 0xff102030, TR: 0xff405060, BL: 0xff708090, BR: 0xffa0b0c0 };
      Object.assign(stockInst.pipeline.fillTint!, fillTint);
      Object.assign(slimInst.pipeline.fillTint!, fillTint);

      const cur = makeMatrixPair(1, 0, 0, 1, 5, 10);
      const par = makeMatrixPair(1.5, 0.2, -0.2, 1.5, -20, 35);

      stockInst.pipeline.batchFillPath(poly, cur.stock, par.stock);
      slimInst.pipeline.batchFillPath(poly, cur.slim, par.slim);

      expect(slimInst.calls).toEqual(stockInst.calls);
      expect(slimInst.pipeline.polygonCache).toEqual([]);
      expect(stockInst.pipeline.polygonCache).toEqual([]);
    }

    // Slim cleans polygonCache in finally even when batchTri throws mid-polygon
    const throwingSlim = createInstrumentedPipeline(slimStack.MultiPipeline);
    throwingSlim.pipeline.batchTri = () => {
      throw new Error('batchTri boom');
    };
    const m = new slimStack.TransformMatrix();
    expect(() =>
      throwingSlim.pipeline.batchFillPath(
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 50 },
        ],
        m,
        m,
      ),
    ).toThrow('batchTri boom');
    expect(throwingSlim.pipeline.polygonCache).toEqual([]);
  });

  it('matches stock batchStrokePath (open & closed, thin & thick) and batchLine (<=2, >2 joins, zero-length guard)', () => {
    const strokeTint: TintQuad = { TL: 0xff223344, TR: 0xff556677, BL: 0xff8899aa, BR: 0xffbbccdd };
    const paths: Array<{ label: string; pts: PipelinePoint[]; lw: number; open: boolean }> = [
      {
        label: 'open thin path (lineWidth=2, no joins)',
        pts: [
          { x: 0, y: 0, width: 2 },
          { x: 40, y: 10, width: 2 },
          { x: 70, y: 55, width: 2 },
        ],
        lw: 2,
        open: true,
      },
      {
        label: 'open thick path (lineWidth=6, variable vertex widths, interior joins)',
        pts: [
          { x: 10, y: 15, width: 4 },
          { x: 60, y: 20, width: 8 },
          { x: 80, y: 90, width: 6 },
          { x: 20, y: 75, width: 10 },
        ],
        lw: 6,
        open: true,
      },
      {
        label: 'closed thick path (closing join to firstQuad)',
        pts: [
          { x: 0, y: 0, width: 6 },
          { x: 50, y: 0, width: 6 },
          { x: 50, y: 50, width: 6 },
          { x: 0, y: 0, width: 6 },
        ],
        lw: 6,
        open: false,
      },
      {
        label: 'closed thick path with zero-length initial & middle degenerate segments',
        pts: [
          { x: 12, y: 12, width: 8 },
          { x: 12, y: 12, width: 8 },
          { x: 60, y: 12, width: 8 },
          { x: 60, y: 12, width: 8 },
          { x: 60, y: 70, width: 8 },
          { x: 12, y: 12, width: 8 },
        ],
        lw: 8,
        open: false,
      },
    ];

    for (const tc of paths) {
      const stockInst = createInstrumentedPipeline(stockStack.MultiPipeline);
      const slimInst = createInstrumentedPipeline(slimStack.MultiPipeline);
      Object.assign(stockInst.pipeline.strokeTint!, strokeTint);
      Object.assign(slimInst.pipeline.strokeTint!, strokeTint);

      const cur = makeMatrixPair(1, 0, 0, 1, 4, -6);
      const par = makeMatrixPair(1.1, 0.15, -0.15, 0.9, 12, 22);

      stockInst.pipeline.batchStrokePath(tc.pts, tc.lw, tc.open, cur.stock, par.stock);
      slimInst.pipeline.batchStrokePath(tc.pts, tc.lw, tc.open, cur.slim, par.slim);

      expect(slimInst.calls, tc.label).toEqual(stockInst.calls);
      expect(slimInst.pipeline.firstQuad, tc.label).toEqual(stockInst.pipeline.firstQuad);
      expect(slimInst.pipeline.prevQuad, tc.label).toEqual(stockInst.pipeline.prevQuad);
    }

    // Direct batchLine zero-length guard produces zero batchQuad calls and zero NaN
    const zeroSlim = createInstrumentedPipeline(slimStack.MultiPipeline);
    const idMat = new slimStack.TransformMatrix();
    zeroSlim.pipeline.batchLine(25, 30, 25, 30, 3, 3, 6, 0, true, idMat, idMat);
    expect(zeroSlim.calls.filter((c) => c.method === 'batchQuad')).toEqual([]);
    expect(zeroSlim.pipeline.firstQuad![4]).toBe(0);
    expect(zeroSlim.pipeline.prevQuad![4]).toBe(0);
  });
});

describe('Slim MultiPipeline (W203): MobilePipeline inheritance parity', () => {
  it('supports MobilePipeline (Extends: MultiPipeline) boot, forceZero, batching, and fixed destroy()', () => {
    const hStock = createMockRendererHarness(8);
    const hSlim = createMockRendererHarness(8);

    const mStock = new stockStack.MobilePipeline({ game: hStock.game });
    const mSlim = new slimStack.MobilePipeline({ game: hSlim.game });

    expect(mSlim instanceof (slimStack.MultiPipeline as new (...a: unknown[]) => unknown)).toBe(true);
    expect(mSlim instanceof (slimStack.WebGLPipeline as new (...a: unknown[]) => unknown)).toBe(true);
    expect(mSlim.forceZero).toBe(true);
    expect(mSlim.config!['resizeUniform']).toBe('uResolution');
    expect(mSlim.config!['fragShader']).toBe(mStock.config!['fragShader']);
    expect(mSlim.config!['vertShader']).toBe(mStock.config!['vertShader']);

    mStock.boot();
    mSlim.boot();
    expect(hSlim.uniformCalls).toEqual(hStock.uniformCalls);
    expect(hSlim.uniformCalls).toContainEqual({ method: 'set1i', name: 'uMainSampler', value: 0 });
    expect(hSlim.uniformCalls).toContainEqual({
      method: 'set2f',
      name: 'uResolution',
      value: [1280, 720],
    });

    // Batching through inherited MultiPipeline methods matches stock MobilePipeline
    const sInst = createInstrumentedPipeline(stockStack.MobilePipeline);
    const lInst = createInstrumentedPipeline(slimStack.MobilePipeline);
    const m = makeMatrixPair(1, 0, 0, 1, 8, 12);
    sInst.pipeline.fillTint!.TL = lInst.pipeline.fillTint!.TL = 0xff00ff00;
    sInst.pipeline.batchFillRect(0, 0, 40, 20, m.stock, m.stock);
    lInst.pipeline.batchFillRect(0, 0, 40, 20, m.slim, m.slim);
    expect(lInst.calls).toEqual(sInst.calls);

    // MobilePipeline inherits SlimMultiPipeline's fixed destroy()
    const m1 = mSlim._tempMatrix1!;
    const m2 = mSlim._tempMatrix2!;
    const m3 = mSlim._tempMatrix3!;
    const cm = mSlim.calcMatrix!;

    expect(mSlim.destroy()).toBe(mSlim);
    expect(m1.matrix).toBeNull();
    expect(m2.matrix).toBeNull();
    expect(m3.matrix).toBeNull();
    expect(cm.matrix).toBeNull();
    expect(mSlim._tempMatrix1).toBeNull();
    expect(mSlim._tempMatrix2).toBeNull();
    expect(mSlim._tempMatrix3).toBeNull();
    expect(mSlim.calcMatrix).toBeNull();
    expect(mSlim.tempTriangle).toBeNull();
    expect(mSlim.polygonCache).toBeNull();
    expect(() => mSlim.destroy()).not.toThrow();

    mStock.destroy();
  });
});

describe('Slim MultiPipeline (W203): real upstream Phaser 3.90 destroy() bugs proven & fixed', () => {
  it('proves stock Phaser 3.90 MultiPipeline.destroy() leaks _tempMatrix2/_tempMatrix3/calcMatrix and crashes on repeat destroy()', () => {
    const hStock = createMockRendererHarness(4);
    const pStock = new stockStack.MultiPipeline({ game: hStock.game });
    pStock.boot();

    const calcMat = pStock.calcMatrix!;
    pStock.destroy();

    // Upstream bug #1: 3x `this._tempMatrix1 = null` copy-paste typo leaves _tempMatrix2 and _tempMatrix3 non-null!
    expect(pStock._tempMatrix1).toBeNull();
    expect(pStock._tempMatrix2).not.toBeNull();
    expect(pStock._tempMatrix3).not.toBeNull();

    // Upstream bug #2: calcMatrix is never destroyed or nulled, and internal caches remain retained
    expect(pStock.calcMatrix).toBe(calcMat);
    expect(calcMat.matrix).not.toBeNull();
    expect(pStock.tempTriangle).not.toBeNull();
    expect(pStock.polygonCache).not.toBeNull();

    // Upstream bug #3: repeat destroy() crashes with TypeError on `this._tempMatrix1.destroy()`
    let repeatDestroyErr: unknown;
    try {
      pStock.destroy();
    } catch (err) {
      repeatDestroyErr = err;
    }
    expect(repeatDestroyErr).toBeDefined();
    expect((repeatDestroyErr as { name?: string }).name).toBe('TypeError');
    expect(String((repeatDestroyErr as { message?: string }).message)).toMatch(/destroy/);

    // Upstream bug #4: if _tempMatrix1.destroy() throws, WebGLPipeline.prototype.destroy() is skipped (leaking shaders/VBO)
    const hThrow = createMockRendererHarness(4);
    const pThrow = new stockStack.MultiPipeline({ game: hThrow.game });
    pThrow.boot();
    pThrow._tempMatrix1!.destroy = () => {
      throw new Error('matrix1 explode');
    };
    expect(() => pThrow.destroy()).toThrow('matrix1 explode');
    expect(hThrow.deletedBuffers.length).toBe(0);
    expect(hThrow.deletedPrograms.length).toBe(0);
  });

  it('cleanly destroys all 4 matrices + WebGLPipeline resources, nulls all 11 fields, isolates throws, and stays idempotent', () => {
    // 1. Normal booted teardown + repeat destroy idempotency
    const h1 = createMockRendererHarness(4);
    const p1 = new slimStack.MultiPipeline({ game: h1.game });
    p1.boot();

    const m1 = p1._tempMatrix1!;
    const m2 = p1._tempMatrix2!;
    const m3 = p1._tempMatrix3!;
    const cm = p1.calcMatrix!;
    let destroyEvents = 0;
    p1.on('pipelinedestroy', () => {
      destroyEvents += 1;
      // Matrices already nulled before Events.DESTROY so listeners never see half-destroyed matrices
      expect(p1._tempMatrix1).toBeNull();
      expect(p1._tempMatrix2).toBeNull();
      expect(p1._tempMatrix3).toBeNull();
      expect(p1.calcMatrix).toBeNull();
      // Re-entrant destroy() inside Events.DESTROY is a safe no-op
      expect(p1.destroy()).toBe(p1);
      // Re-entrant boot() inside Events.DESTROY is a safe no-op
      p1.boot();
    });

    expect(p1.destroy()).toBe(p1);
    expect(destroyEvents).toBe(1);
    expect(p1._destroyed).toBe(true);
    expect(p1._destroying).toBe(false);
    expect(m1.matrix).toBeNull();
    expect(m2.matrix).toBeNull();
    expect(m3.matrix).toBeNull();
    expect(cm.matrix).toBeNull();
    expect(h1.deletedBuffers.length).toBe(1);
    expect(h1.deletedPrograms.length).toBe(1);
    expect(h1.rendererListeners.length).toBe(0);

    // All 11 MultiPipeline fields nulled
    expect(p1._tempMatrix1).toBeNull();
    expect(p1._tempMatrix2).toBeNull();
    expect(p1._tempMatrix3).toBeNull();
    expect(p1.calcMatrix).toBeNull();
    expect(p1.tempTriangle).toBeNull();
    expect(p1.strokeTint).toBeNull();
    expect(p1.fillTint).toBeNull();
    expect(p1.currentFrame).toBeNull();
    expect(p1.firstQuad).toBeNull();
    expect(p1.prevQuad).toBeNull();
    expect(p1.polygonCache).toBeNull();

    // Repeat destroy() returns `this` cleanly with 0 errors and 0 duplicate resource deletions
    expect(p1.destroy()).toBe(p1);
    expect(destroyEvents).toBe(1);
    expect(h1.deletedBuffers.length).toBe(1);
    expect(h1.deletedPrograms.length).toBe(1);

    // 2. Throw isolation + re-entrant destroy inside _tempMatrix1.destroy()
    const h2 = createMockRendererHarness(4);
    const p2 = new slimStack.MultiPipeline({ game: h2.game });
    p2.boot();

    const destroyedOrder: string[] = [];
    const origM2Destroy = p2._tempMatrix2!.destroy.bind(p2._tempMatrix2!);
    const origCmDestroy = p2.calcMatrix!.destroy.bind(p2.calcMatrix!);
    const origShaderDestroy = p2.shaders![0]!.destroy.bind(p2.shaders![0]!);

    p2._tempMatrix1!.destroy = () => {
      destroyedOrder.push('m1');
      // Re-entrant destroy during matrix teardown must not recurse
      expect(p2.destroy()).toBe(p2);
      throw new Error('err-m1');
    };
    p2._tempMatrix2!.destroy = () => {
      destroyedOrder.push('m2');
      origM2Destroy();
    };
    p2._tempMatrix3!.destroy = () => {
      destroyedOrder.push('m3');
      throw new Error('err-m3');
    };
    p2.calcMatrix!.destroy = () => {
      destroyedOrder.push('calc');
      origCmDestroy();
    };
    p2.shaders![0]!.destroy = () => {
      destroyedOrder.push('shader');
      origShaderDestroy();
      throw new Error('err-shader');
    };

    expect(() => p2.destroy()).toThrow('err-m1');
    expect(destroyedOrder).toEqual(['m1', 'm2', 'm3', 'calc', 'shader']);
    expect(h2.deletedBuffers.length).toBe(1);
    expect(h2.deletedPrograms.length).toBe(1);
    expect(h2.rendererListeners.length).toBe(0);
    expect(p2._destroyed).toBe(true);
    expect(p2._destroying).toBe(false);
    expect(p2._tempMatrix1).toBeNull();
    expect(p2._tempMatrix2).toBeNull();
    expect(p2._tempMatrix3).toBeNull();
    expect(p2.calcMatrix).toBeNull();
    expect(p2.tempTriangle).toBeNull();
    expect(p2.strokeTint).toBeNull();
    expect(p2.fillTint).toBeNull();
    expect(p2.currentFrame).toBeNull();
    expect(p2.firstQuad).toBeNull();
    expect(p2.prevQuad).toBeNull();
    expect(p2.polygonCache).toBeNull();

    // Subsequent destroy() after throwing teardown is idempotent
    expect(p2.destroy()).toBe(p2);

    // 3. Pre-boot destroy() cleans everything safely
    const h3 = createMockRendererHarness(4);
    const p3 = new slimStack.MultiPipeline({ game: h3.game });
    expect(p3.destroy()).toBe(p3);
    expect(p3._destroyed).toBe(true);
    expect(p3._tempMatrix1).toBeNull();
    expect(p3.calcMatrix).toBeNull();
    expect(p3.destroy()).toBe(p3);

    // 4. [Audit Q1-A4 P1] Destroying a pipeline mid-batch (vertexCount > 0) MUST reset
    //    vertexCount/vertexCapacity/currentUnit to 0 so post-destroy flush()/resize() never throw TypeError
    const h4 = createMockRendererHarness(4);
    const p4 = new slimStack.MultiPipeline({ game: h4.game });
    p4.boot();
    p4.fillTint = { TL: 0xffffffff, TR: 0xffffffff, BL: 0xffffffff, BR: 0xffffffff };
    p4.batchFillRect(0, 0, 32, 32, new slimStack.TransformMatrix());
    expect(p4.vertexCount).toBe(6);
    expect(p4.destroy()).toBe(p4);
    expect(p4.vertexCount).toBe(0);
    expect(p4.vertexCapacity).toBe(0);
    expect(p4.currentUnit).toBe(0);
    expect(() => p4.flush()).not.toThrow();
    expect(() => p4.resize(800, 600)).not.toThrow();
  });
});

describe('Slim MultiPipeline (W203): Vite slim-vs-full interception wiring', () => {
  it('wires MultiPipeline.js in build + optimizeDeps for slim mode only and leaves full mode untouched', async () => {
    expect(existsSync(PHASER_SLIM_MULTI_PIPELINE)).toBe(true);
    const expectedTarget = PHASER_SLIM_MULTI_PIPELINE.replace(/\\/g, '/');

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const buildPlugin = (slimCfg.plugins ?? []).find(
      (p): p is Plugin =>
        Boolean(
          p &&
            typeof p === 'object' &&
            !Array.isArray(p) &&
            'name' in p &&
            p.name === 'ashtide-phaser-slim-internals',
        ),
    );
    expect(buildPlugin).toBeDefined();
    expect(buildPlugin?.apply).toBe('build');

    const optPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
    const optList = Array.isArray(optPlugins) ? optPlugins : optPlugins ? [optPlugins] : [];
    const optPlugin = optList.find(
      (p): p is Plugin =>
        Boolean(
          p &&
            typeof p === 'object' &&
            !Array.isArray(p) &&
            'name' in p &&
            p.name === 'ashtide-phaser-slim-internals',
        ),
    );
    expect(optPlugin).toBeDefined();
    expect(optPlugin?.apply).toBeUndefined();

    const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    const rootPosix = CONFIG_ROOT.replace(/\\/g, '/');

    for (const plugin of [buildPlugin!, optPlugin!, directPlugin]) {
      const resolveId = plugin.resolveId as (
        source: string,
        importer?: string,
      ) => Promise<string | null> | string | null;

      expect(await resolveId('phaser/src/renderer/webgl/pipelines/MultiPipeline.js')).toBe(
        expectedTarget,
      );
      expect(await resolveId('phaser/src/renderer/webgl/pipelines/MultiPipeline')).toBe(
        expectedTarget,
      );
      expect(
        await resolveId(
          './MultiPipeline',
          `${rootPosix}/node_modules/phaser/src/renderer/webgl/pipelines/MobilePipeline.js`,
        ),
      ).toBe(expectedTarget);
      expect(
        await resolveId(
          './pipelines/MultiPipeline',
          `${rootPosix}/node_modules/phaser/src/renderer/webgl/PipelineManager.js`,
        ),
      ).toBe(expectedTarget);
      expect(
        await resolveId(`${rootPosix}/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js`),
      ).toBe(expectedTarget);
    }

    // Full mode leaves plugins and optimizeDeps completely untouched
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullHasSlimPlugin = (fullCfg.plugins ?? []).some((p) =>
      Boolean(
        p &&
          typeof p === 'object' &&
          !Array.isArray(p) &&
          'name' in p &&
          p.name === 'ashtide-phaser-slim-internals',
      ),
    );
    expect(fullHasSlimPlugin).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });

  it('bundles SlimMultiPipeline cleanly with Vite without the upstream 3x _tempMatrix1 typo', async () => {
    const built = await viteBuild({
      configFile: false,
      logLevel: 'silent',
      define: { ...PHASER_SLIM_DEFINES },
      plugins: [createPhaserSlimInternalsPlugin(CONFIG_ROOT)],
      build: {
        write: false,
        minify: true,
        target: 'es2022',
        lib: {
          entry: STOCK_MULTI_PIPELINE_PATH,
          formats: ['cjs'],
        },
        rolldownOptions: {
          external: [/^phaser\//, /^\.\/phaser-slim-/, /node_modules\/phaser\/src\/(?!renderer\/webgl\/pipelines\/MultiPipeline\.js$)/],
        },
      },
    });
    const out = Array.isArray(built) ? built[0] : built;
    expect(out && 'output' in out).toBe(true);
    const code = (out as { output: Array<{ code?: string }> }).output[0]?.code ?? '';
    expect(code.length).toBeGreaterThan(0);
    // Stock bug signature `this._tempMatrix1=null,this._tempMatrix1=null` must NOT appear
    expect(code).not.toMatch(/_tempMatrix1=null[^;]*_tempMatrix1=null/);
    expect(code).toContain('uMainSampler');
    expect(code).toContain('uResolution');
    expect(code).toContain('polygonCache');
  });
});
