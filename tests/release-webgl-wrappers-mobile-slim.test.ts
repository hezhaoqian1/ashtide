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
  PHASER_SLIM_MOBILE_PIPELINE,
  PHASER_SLIM_MULTI_PIPELINE,
  PHASER_SLIM_TRANSFORM_MATRIX,
  PHASER_SLIM_WEBGL_ATTRIB_LOCATION_WRAPPER,
  PHASER_SLIM_WEBGL_BUFFER_WRAPPER,
  PHASER_SLIM_WEBGL_PIPELINE,
  PHASER_SLIM_WEBGL_SHADER,
  PHASER_SLIM_WEBGL_UNIFORM_LOCATION_WRAPPER,
  PHASER_SLIM_WEBGL_UTILS,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

// ---------------------------------------------------------------------------
// Shared VM CJS module loader (isolated per stack so stock vs slim never mix)
// ---------------------------------------------------------------------------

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
    Uint16Array,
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

function captureThrow(fn: () => void): { readonly name?: string; readonly message?: string } {
  try {
    fn();
  } catch (err) {
    expect(err).toBeDefined();
    return err as { readonly name?: string; readonly message?: string };
  }
  throw new Error('Expected function to throw');
}

// ---------------------------------------------------------------------------
// Module paths & loaded Stock vs Slim constructors
// ---------------------------------------------------------------------------

const STOCK_BUFFER_WRAPPER_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/wrappers/WebGLBufferWrapper.js',
);
const STOCK_UNIFORM_WRAPPER_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/wrappers/WebGLUniformLocationWrapper.js',
);
const STOCK_ATTRIB_WRAPPER_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/wrappers/WebGLAttribLocationWrapper.js',
);
const STOCK_MOBILE_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/pipelines/MobilePipeline.js',
);
const STOCK_MULTI_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js',
);
const STOCK_WEBGL_PIPELINE_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/WebGLPipeline.js',
);
const STOCK_TRANSFORM_MATRIX_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/TransformMatrix.js',
);
const STOCK_SINGLE_FRAG_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Single-frag.js',
);
const STOCK_SINGLE_VERT_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Single-vert.js',
);

const StockSingleFrag = loadCjsModule(STOCK_SINGLE_FRAG_PATH) as string;
const StockSingleVert = loadCjsModule(STOCK_SINGLE_VERT_PATH) as string;

// ---------------------------------------------------------------------------
// 1. WebGLBufferWrapper types & mock GL harness
// ---------------------------------------------------------------------------

interface MockGlBufferHandle {
  readonly kind: 'buffer';
  readonly id: number;
  deleted: boolean;
}

type BufGlMethod =
  | 'isContextLost'
  | 'createBuffer'
  | 'deleteBuffer'
  | 'bindBuffer'
  | 'bufferData'
  | 'getParameter';

interface MockBufGlOptions {
  contextLost?: boolean;
  initialArrayBinding?: MockGlBufferHandle | null;
  initialElementBinding?: MockGlBufferHandle | null;
  returnNullBuffer?: boolean;
  omitGetParameter?: boolean;
  omitIsContextLost?: boolean;
  autoUnbindOnDelete?: boolean;
  hooks?: Partial<Record<BufGlMethod, (callCount: number, args: readonly unknown[]) => void>>;
}

interface MockBufGl {
  readonly ARRAY_BUFFER: number;
  readonly ELEMENT_ARRAY_BUFFER: number;
  readonly ARRAY_BUFFER_BINDING: number;
  readonly ELEMENT_ARRAY_BUFFER_BINDING: number;
  readonly STATIC_DRAW: number;
  readonly DYNAMIC_DRAW: number;
  readonly STREAM_DRAW: number;
  isContextLost?: () => boolean;
  createBuffer(): MockGlBufferHandle | null;
  deleteBuffer(buf: MockGlBufferHandle | null): void;
  bindBuffer(target: number, buf: MockGlBufferHandle | null): void;
  bufferData(target: number, dataOrSize: unknown, usage: number): void;
  getParameter?: (pname: number) => unknown;
}

interface MockBufGlHarness {
  readonly gl: MockBufGl;
  contextLost: boolean;
  arrayBinding: MockGlBufferHandle | null;
  elementBinding: MockGlBufferHandle | null;
  readonly created: MockGlBufferHandle[];
  readonly deleted: Array<MockGlBufferHandle | null>;
  readonly bindCalls: Array<{ target: number; buf: MockGlBufferHandle | null }>;
  readonly bufferDataCalls: Array<{ target: number; dataOrSize: unknown; usage: number }>;
  readonly methodCounts: Record<BufGlMethod, number>;
  liveBuffers(): number;
  simulateContextLoss(): void;
  simulateContextRestore(): void;
}

interface WebGLBufferWrapperInstance {
  webGLBuffer: MockGlBufferHandle | null;
  gl: MockBufGl | null;
  initialDataOrSize: unknown;
  bufferType: number;
  bufferUsage: number;
  _destroyed?: boolean;
  createResource(): void;
  destroy(): void;
}

interface WebGLBufferWrapperCtor {
  new (
    gl: MockBufGl | null,
    initialDataOrSize: unknown,
    bufferType: number,
    bufferUsage: number,
  ): WebGLBufferWrapperInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: {
    constructor: unknown;
    createResource: () => void;
    destroy: () => void;
  };
}

function createMockBufGl(options: MockBufGlOptions = {}): MockBufGlHarness {
  let nextId = 1;
  const liveSet = new Set<MockGlBufferHandle>();
  const created: MockGlBufferHandle[] = [];
  const deleted: Array<MockGlBufferHandle | null> = [];
  const bindCalls: Array<{ target: number; buf: MockGlBufferHandle | null }> = [];
  const bufferDataCalls: Array<{ target: number; dataOrSize: unknown; usage: number }> = [];
  const methodCounts: Record<BufGlMethod, number> = {
    isContextLost: 0,
    createBuffer: 0,
    deleteBuffer: 0,
    bindBuffer: 0,
    bufferData: 0,
    getParameter: 0,
  };
  const state = {
    contextLost: options.contextLost ?? false,
    arrayBinding: options.initialArrayBinding ?? null,
    elementBinding: options.initialElementBinding ?? null,
  };
  const autoUnbindOnDelete = options.autoUnbindOnDelete ?? true;

  const track = (receiver: unknown, method: BufGlMethod, args: readonly unknown[]): number => {
    if (receiver !== gl) {
      throw new TypeError(`Illegal invocation of gl.${method}`);
    }
    const count = ++methodCounts[method];
    options.hooks?.[method]?.(count, args);
    return count;
  };

  const gl: MockBufGl = {
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    ARRAY_BUFFER_BINDING: 0x8894,
    ELEMENT_ARRAY_BUFFER_BINDING: 0x8895,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    STREAM_DRAW: 0x88e0,

    createBuffer() {
      track(this, 'createBuffer', []);
      if (state.contextLost || options.returnNullBuffer) {
        return null;
      }
      const handle: MockGlBufferHandle = { kind: 'buffer', id: nextId++, deleted: false };
      liveSet.add(handle);
      created.push(handle);
      return handle;
    },

    deleteBuffer(buf: MockGlBufferHandle | null) {
      track(this, 'deleteBuffer', [buf]);
      deleted.push(buf);
      if (!state.contextLost && buf) {
        buf.deleted = true;
        liveSet.delete(buf);
        if (autoUnbindOnDelete) {
          if (state.arrayBinding === buf) state.arrayBinding = null;
          if (state.elementBinding === buf) state.elementBinding = null;
        }
      }
    },

    bindBuffer(target: number, buf: MockGlBufferHandle | null) {
      track(this, 'bindBuffer', [target, buf]);
      bindCalls.push({ target, buf });
      if (!state.contextLost) {
        if (target === gl.ARRAY_BUFFER) {
          state.arrayBinding = buf;
        } else if (target === gl.ELEMENT_ARRAY_BUFFER) {
          state.elementBinding = buf;
        }
      }
    },

    bufferData(target: number, dataOrSize: unknown, usage: number) {
      track(this, 'bufferData', [target, dataOrSize, usage]);
      bufferDataCalls.push({ target, dataOrSize, usage });
    },
  };

  if (!options.omitIsContextLost) {
    gl.isContextLost = function isContextLost() {
      track(this, 'isContextLost', []);
      return state.contextLost;
    };
  }

  if (!options.omitGetParameter) {
    gl.getParameter = function getParameter(pname: number) {
      track(this, 'getParameter', [pname]);
      if (pname === gl.ARRAY_BUFFER_BINDING) return state.arrayBinding;
      if (pname === gl.ELEMENT_ARRAY_BUFFER_BINDING) return state.elementBinding;
      return null;
    };
  }

  return {
    gl,
    get contextLost() {
      return state.contextLost;
    },
    set contextLost(value: boolean) {
      state.contextLost = value;
    },
    get arrayBinding() {
      return state.arrayBinding;
    },
    set arrayBinding(value: MockGlBufferHandle | null) {
      state.arrayBinding = value;
    },
    get elementBinding() {
      return state.elementBinding;
    },
    set elementBinding(value: MockGlBufferHandle | null) {
      state.elementBinding = value;
    },
    created,
    deleted,
    bindCalls,
    bufferDataCalls,
    methodCounts,
    liveBuffers() {
      return liveSet.size;
    },
    simulateContextLoss() {
      state.contextLost = true;
      state.arrayBinding = null;
      state.elementBinding = null;
      liveSet.clear();
    },
    simulateContextRestore() {
      state.contextLost = false;
    },
  };
}

const StockWebGLBufferWrapper = loadCjsModule(STOCK_BUFFER_WRAPPER_PATH) as WebGLBufferWrapperCtor;
const SlimWebGLBufferWrapper = loadCjsModule(
  PHASER_SLIM_WEBGL_BUFFER_WRAPPER,
) as WebGLBufferWrapperCtor;

// ---------------------------------------------------------------------------
// 2 & 3. WebGLUniformLocationWrapper & WebGLAttribLocationWrapper types
// ---------------------------------------------------------------------------

interface MockProgramHandle {
  readonly id: number;
}

interface MockProgramWrapper {
  webGLProgram: MockProgramHandle | null | undefined;
}

interface MockUniformLocHandle {
  readonly progId: number;
  readonly name: string;
}

type LocGlMethod = 'isContextLost' | 'getUniformLocation' | 'getAttribLocation';

interface MockLocGlOptions {
  contextLost?: boolean;
  omitIsContextLost?: boolean;
  uniformMap?: Readonly<Record<string, MockUniformLocHandle | null>>;
  attribMap?: Readonly<Record<string, number>>;
  hooks?: Partial<Record<LocGlMethod, (callCount: number, args: readonly unknown[]) => void>>;
}

interface MockLocGl {
  isContextLost?: () => boolean;
  getUniformLocation(program: unknown, name: string): MockUniformLocHandle | null;
  getAttribLocation(program: unknown, name: string): number;
}

interface MockLocGlHarness {
  readonly gl: MockLocGl;
  contextLost: boolean;
  readonly uniformQueries: Array<{ program: unknown; name: string }>;
  readonly attribQueries: Array<{ program: unknown; name: string }>;
  readonly methodCounts: Record<LocGlMethod, number>;
}

interface WebGLUniformLocationWrapperInstance {
  webGLUniformLocation: MockUniformLocHandle | null;
  gl: MockLocGl | null;
  program: MockProgramWrapper | null;
  name: string | null;
  _destroyed?: boolean;
  createResource(): void;
  destroy(): void;
}

interface WebGLUniformLocationWrapperCtor {
  new (
    gl: MockLocGl | null,
    program: MockProgramWrapper | null,
    name: string,
  ): WebGLUniformLocationWrapperInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: {
    constructor: unknown;
    createResource: () => void;
    destroy: () => void;
  };
}

interface WebGLAttribLocationWrapperInstance {
  webGLAttribLocation: number;
  gl: MockLocGl | null;
  program: MockProgramWrapper | null;
  name: string | null;
  _destroyed?: boolean;
  createResource(): void;
  destroy(): void;
}

interface WebGLAttribLocationWrapperCtor {
  new (
    gl: MockLocGl | null,
    program: MockProgramWrapper | null,
    name: string,
  ): WebGLAttribLocationWrapperInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: {
    constructor: unknown;
    createResource: () => void;
    destroy: () => void;
  };
}

function createMockLocGl(options: MockLocGlOptions = {}): MockLocGlHarness {
  const uniformQueries: Array<{ program: unknown; name: string }> = [];
  const attribQueries: Array<{ program: unknown; name: string }> = [];
  const methodCounts: Record<LocGlMethod, number> = {
    isContextLost: 0,
    getUniformLocation: 0,
    getAttribLocation: 0,
  };
  const state = { contextLost: options.contextLost ?? false };

  const track = (receiver: unknown, method: LocGlMethod, args: readonly unknown[]): number => {
    if (receiver !== gl) {
      throw new TypeError(`Illegal invocation of gl.${method}`);
    }
    const count = ++methodCounts[method];
    options.hooks?.[method]?.(count, args);
    return count;
  };

  const gl: MockLocGl = {
    getUniformLocation(program: unknown, name: string) {
      track(this, 'getUniformLocation', [program, name]);
      uniformQueries.push({ program, name });
      if (options.uniformMap && Object.prototype.hasOwnProperty.call(options.uniformMap, name)) {
        return options.uniformMap[name] ?? null;
      }
      const progId =
        program && typeof program === 'object' && 'id' in program
          ? Number((program as { id: number }).id)
          : 0;
      return { progId, name };
    },

    getAttribLocation(program: unknown, name: string) {
      track(this, 'getAttribLocation', [program, name]);
      attribQueries.push({ program, name });
      if (options.attribMap && Object.prototype.hasOwnProperty.call(options.attribMap, name)) {
        return options.attribMap[name]!;
      }
      return -1;
    },
  };

  if (!options.omitIsContextLost) {
    gl.isContextLost = function isContextLost() {
      track(this, 'isContextLost', []);
      return state.contextLost;
    };
  }

  return {
    gl,
    get contextLost() {
      return state.contextLost;
    },
    set contextLost(value: boolean) {
      state.contextLost = value;
    },
    uniformQueries,
    attribQueries,
    methodCounts,
  };
}

const StockWebGLUniformLocationWrapper = loadCjsModule(
  STOCK_UNIFORM_WRAPPER_PATH,
) as WebGLUniformLocationWrapperCtor;
const SlimWebGLUniformLocationWrapper = loadCjsModule(
  PHASER_SLIM_WEBGL_UNIFORM_LOCATION_WRAPPER,
) as WebGLUniformLocationWrapperCtor;

const StockWebGLAttribLocationWrapper = loadCjsModule(
  STOCK_ATTRIB_WRAPPER_PATH,
) as WebGLAttribLocationWrapperCtor;
const SlimWebGLAttribLocationWrapper = loadCjsModule(
  PHASER_SLIM_WEBGL_ATTRIB_LOCATION_WRAPPER,
) as WebGLAttribLocationWrapperCtor;

// ---------------------------------------------------------------------------
// 4. MobilePipeline stack & renderer harness
// ---------------------------------------------------------------------------

interface TransformMatrixLike {
  matrix: Float32Array | null;
  destroy(): void;
}

interface TransformMatrixCtor {
  new (a?: number, b?: number, c?: number, d?: number, tx?: number, ty?: number): TransformMatrixLike;
}

interface MobilePipelineInstance {
  name: string;
  game: unknown;
  renderer: unknown;
  manager: unknown;
  config: Record<string, unknown> | null;
  shaders: Array<{
    vertexSize: number;
    vertexComponentCount: number;
    attributes: Array<{
      name: string;
      size: number;
      type: number;
      normalized: boolean;
      offset: number;
    }>;
    destroy(): void;
  }> | null;
  currentShader: {
    vertexSize: number;
    vertexComponentCount: number;
    attributes: Array<{
      name: string;
      size: number;
      type: number;
      normalized: boolean;
      offset: number;
    }>;
  } | null | undefined;
  vertexViewF32: Float32Array | null | undefined;
  vertexViewU32: Uint32Array | null | undefined;
  vertexCapacity: number;
  vertexCount: number;
  topology: number;
  forceZero: boolean;
  resizeUniform: string;
  hasBooted: boolean;
  _destroyed?: boolean;
  _destroying?: boolean;
  _tempMatrix1: TransformMatrixLike | null;
  _tempMatrix2: TransformMatrixLike | null;
  _tempMatrix3: TransformMatrixLike | null;
  calcMatrix: TransformMatrixLike | null;
  tempTriangle: unknown;
  strokeTint: { TL: number; TR: number; BL: number; BR: number } | null;
  fillTint: { TL: number; TR: number; BL: number; BR: number } | null;
  currentFrame: unknown;
  firstQuad: number[] | null;
  prevQuad: number[] | null;
  polygonCache: number[] | null;
  on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown): unknown;
  onBoot: () => void;
  onBatch: () => void;
  shouldFlush(amount?: number): boolean;
  flush(isPostFlush?: boolean): unknown;
  setTexture2D(texture?: unknown): number;
  pushBatch(texture: unknown): number;
  batchFillRect(
    x: number,
    y: number,
    width: number,
    height: number,
    currentMatrix: TransformMatrixLike,
    parentMatrix?: TransformMatrixLike,
  ): void;
  boot(): void;
  destroy(): MobilePipelineInstance;
}

interface MobilePipelineCtor {
  new (config: Record<string, unknown>): MobilePipelineInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: Record<string, unknown>;
}

const SLIM_PIPELINE_OVERRIDES: Readonly<Record<string, string>> = {
  'renderer/webgl/pipelines/MobilePipeline.js': PHASER_SLIM_MOBILE_PIPELINE,
  'renderer/webgl/pipelines/MultiPipeline.js': PHASER_SLIM_MULTI_PIPELINE,
  'renderer/webgl/WebGLPipeline.js': PHASER_SLIM_WEBGL_PIPELINE,
  'renderer/webgl/WebGLShader.js': PHASER_SLIM_WEBGL_SHADER,
  'renderer/webgl/Utils.js': PHASER_SLIM_WEBGL_UTILS,
  'gameobjects/components/TransformMatrix.js': PHASER_SLIM_TRANSFORM_MATRIX,
  'geom/polygon/Earcut.js': PHASER_SLIM_EARCUT,
  'math/Matrix4.js': PHASER_SLIM_MATRIX4,
};

function loadStockPipelineStack() {
  const cache = new Map<string, unknown>();
  return {
    MobilePipeline: loadCjsModule(STOCK_MOBILE_PIPELINE_PATH, {}, cache) as MobilePipelineCtor,
    MultiPipeline: loadCjsModule(STOCK_MULTI_PIPELINE_PATH, {}, cache) as MobilePipelineCtor,
    WebGLPipeline: loadCjsModule(STOCK_WEBGL_PIPELINE_PATH, {}, cache),
    TransformMatrix: loadCjsModule(STOCK_TRANSFORM_MATRIX_PATH, {}, cache) as TransformMatrixCtor,
  };
}

function loadSlimPipelineStack() {
  const cache = new Map<string, unknown>();
  return {
    MobilePipeline: loadCjsModule(
      PHASER_SLIM_MOBILE_PIPELINE,
      { overrides: SLIM_PIPELINE_OVERRIDES },
      cache,
    ) as MobilePipelineCtor,
    MultiPipeline: loadCjsModule(
      PHASER_SLIM_MULTI_PIPELINE,
      { overrides: SLIM_PIPELINE_OVERRIDES },
      cache,
    ) as MobilePipelineCtor,
    WebGLPipeline: loadCjsModule(
      PHASER_SLIM_WEBGL_PIPELINE,
      { overrides: SLIM_PIPELINE_OVERRIDES },
      cache,
    ),
    TransformMatrix: loadCjsModule(
      PHASER_SLIM_TRANSFORM_MATRIX,
      { overrides: SLIM_PIPELINE_OVERRIDES },
      cache,
    ) as TransformMatrixCtor,
  };
}

const stockPipelineStack = loadStockPipelineStack();
const slimPipelineStack = loadSlimPipelineStack();

interface PipelineUniformCall {
  readonly method: 'set1i' | 'set1iv' | 'set2f' | 'setMatrix4fv';
  readonly name: string;
  readonly value: unknown;
}

function createPipelineRendererHarness(maxTextures = 8) {
  const uniformCalls: PipelineUniformCall[] = [];
  const deletedBuffers: unknown[] = [];
  const deletedPrograms: unknown[] = [];
  const rendererListeners: Array<{ event: string; fn: unknown; ctx: unknown }> = [];
  const pipelineCalls: Array<{ method: string; args: readonly unknown[] }> = [];
  let nextBufferId = 1;
  let nextProgramId = 1;
  let boundBuffer: unknown = null;

  const glUniforms = [
    { name: 'uProjectionMatrix' },
    { name: 'uResolution' },
    { name: 'uMainSampler' },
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
    getParameter(pname: number) {
      return pname === 0x8894 ? boundBuffer : null;
    },
    bindBuffer(_target: number, buf: unknown) {
      boundBuffer = buf;
    },
    getProgramParameter(_prog: unknown, pname: number) {
      return pname === 0x8b86 ? glUniforms.length : 0;
    },
    getActiveUniform(_prog: unknown, index: number) {
      return glUniforms[index] ?? null;
    },
    enableVertexAttribArray() {},
    disableVertexAttribArray() {},
    vertexAttribPointer() {},
    uniform1i(loc: { name: string }, x: number) {
      uniformCalls.push({ method: 'set1i', name: loc.name, value: x });
    },
    uniform1iv(loc: { name: string }, value: number[]) {
      uniformCalls.push({ method: 'set1iv', name: loc.name, value: [...value] });
    },
    uniform2f(loc: { name: string }, x: number, y: number) {
      uniformCalls.push({ method: 'set2f', name: loc.name, value: [x, y] });
    },
    uniformMatrix4fv(loc: { name: string }, _transpose: boolean, value: Float32Array) {
      uniformCalls.push({ method: 'setMatrix4fv', name: loc.name, value: Array.from(value) });
    },
    bufferData() {},
    bufferSubData() {},
    activeTexture() {},
    bindTexture() {},
    drawArrays() {},
  };

  const textureIndexes: number[] = [];
  for (let i = 0; i < maxTextures; i += 1) textureIndexes.push(i);

  const renderer = {
    width: 960,
    height: 540,
    projectionWidth: 960,
    projectionHeight: 540,
    maxTextures,
    textureIndexes,
    config: { batchSize: 16 },
    gl,
    currentProgram: null as unknown,
    whiteTexture: { tag: 'white' },
    pipelines: {
      set(pipeline: unknown) {
        pipelineCalls.push({ method: 'set', args: [pipeline] });
        return pipeline;
      },
      preBatch(go: unknown) {
        pipelineCalls.push({ method: 'preBatch', args: [go] });
      },
      postBatch(go: unknown) {
        pipelineCalls.push({ method: 'postBatch', args: [go] });
      },
    },
    createProgram(vert: string, frag: string) {
      const id = nextProgramId++;
      return { id, webGLProgram: { id }, vert, frag };
    },
    deleteProgram(prog: unknown) {
      deletedPrograms.push(prog);
    },
    setProgram(prog: unknown) {
      renderer.currentProgram = prog;
    },
    createAttribLocation(_prog: unknown, name: string) {
      return { webGLAttribLocation: attribMap[name] ?? -1 };
    },
    deleteAttribLocation() {},
    createUniformLocation(_prog: unknown, name: string) {
      return { webGLUniformLocation: { name } };
    },
    deleteUniformLocation() {},
    createVertexBuffer() {
      const id = nextBufferId++;
      return { id, webGLBuffer: { id } };
    },
    deleteBuffer(buf: unknown) {
      deletedBuffers.push(buf);
    },
    on(event: string, fn: (...args: unknown[]) => void, ctx?: unknown) {
      rendererListeners.push({ event, fn, ctx });
    },
    off(event: string, fn: (...args: unknown[]) => void, ctx?: unknown) {
      for (let i = rendererListeners.length - 1; i >= 0; i -= 1) {
        const entry = rendererListeners[i]!;
        if (entry.event === event && entry.fn === fn && entry.ctx === ctx) {
          rendererListeners.splice(i, 1);
        }
      }
    },
  };

  return {
    renderer,
    game: { canvas: { width: 960, height: 540 }, renderer },
    uniformCalls,
    deletedBuffers,
    deletedPrograms,
    rendererListeners,
    pipelineCalls,
  };
}

// ===========================================================================
// TEST SUITES
// ===========================================================================

describe('Slim WebGLBufferWrapper (W212): differential parity & GPU/context-loss leak fixes', () => {
  it('matches stock constructor metadata, prototype shape, own keys, and ARRAY/ELEMENT buffer creation', () => {
    expect(SlimWebGLBufferWrapper.name).toBe(StockWebGLBufferWrapper.name);
    expect(SlimWebGLBufferWrapper.length).toBe(StockWebGLBufferWrapper.length);
    expect(SlimWebGLBufferWrapper.prototype.constructor).toBe(SlimWebGLBufferWrapper);
    expect(
      Object.getOwnPropertyDescriptor(SlimWebGLBufferWrapper.prototype, 'constructor')?.enumerable,
    ).toBe(
      Object.getOwnPropertyDescriptor(StockWebGLBufferWrapper.prototype, 'constructor')?.enumerable,
    );
    expect(SlimWebGLBufferWrapper.prototype.createResource.length).toBe(
      StockWebGLBufferWrapper.prototype.createResource.length,
    );
    expect(SlimWebGLBufferWrapper.prototype.destroy.length).toBe(
      StockWebGLBufferWrapper.prototype.destroy.length,
    );

    const dataCases: ReadonlyArray<{
      label: string;
      data: unknown;
      useElement?: boolean;
      usage: 'STATIC_DRAW' | 'DYNAMIC_DRAW' | 'STREAM_DRAW';
    }> = [
      { label: 'byte size', data: 1024, usage: 'DYNAMIC_DRAW' },
      { label: 'zero byte size', data: 0, usage: 'DYNAMIC_DRAW' },
      { label: 'ArrayBuffer VBO', data: new ArrayBuffer(64), usage: 'STATIC_DRAW' },
      { label: 'Uint16Array IBO', data: new Uint16Array([0, 1, 2]), useElement: true, usage: 'STREAM_DRAW' },
    ];

    for (const tc of dataCases) {
      const sGl = createMockBufGl();
      const lGl = createMockBufGl();
      const target = tc.useElement ? sGl.gl.ELEMENT_ARRAY_BUFFER : sGl.gl.ARRAY_BUFFER;
      const usage = sGl.gl[tc.usage];

      const stock = new StockWebGLBufferWrapper(sGl.gl, tc.data, target, usage);
      const slim = new SlimWebGLBufferWrapper(lGl.gl, tc.data, target, usage);

      expect(slim instanceof SlimWebGLBufferWrapper, tc.label).toBe(true);
      expect(Object.keys(slim), tc.label).toEqual(Object.keys(stock));
      expect(slim.initialDataOrSize, tc.label).toBe(stock.initialDataOrSize);
      expect(slim.bufferType, tc.label).toBe(stock.bufferType);
      expect(slim.bufferUsage, tc.label).toBe(stock.bufferUsage);
      expect(slim.webGLBuffer, tc.label).toBe(lGl.created[0]);
      expect(lGl.bufferDataCalls, tc.label).toEqual(sGl.bufferDataCalls);
      expect(lGl.arrayBinding, tc.label).toBeNull();
      expect(lGl.elementBinding, tc.label).toBeNull();
      expect(lGl.liveBuffers(), tc.label).toBe(1);

      stock.destroy();
      slim.destroy();
      expect(slim.webGLBuffer, tc.label).toBeNull();
      expect(slim.initialDataOrSize, tc.label).toBeNull();
      expect(slim.gl, tc.label).toBeNull();
      expect(lGl.liveBuffers(), tc.label).toBe(0);
    }

    // initialDataOrSize === null skips resource creation identically to stock
    const sNull = createMockBufGl();
    const lNull = createMockBufGl();
    const stockNull = new StockWebGLBufferWrapper(sNull.gl, null, sNull.gl.ARRAY_BUFFER, sNull.gl.STATIC_DRAW);
    const slimNull = new SlimWebGLBufferWrapper(lNull.gl, null, lNull.gl.ARRAY_BUFFER, lNull.gl.STATIC_DRAW);
    expect(slimNull.webGLBuffer).toBeNull();
    expect(stockNull.webGLBuffer).toBeNull();
    expect(lNull.methodCounts.createBuffer).toBe(0);
    expect(sNull.methodCounts.createBuffer).toBe(0);
  });

  it('proves stock bugs on repeat destroy(), null-buffer destroy(), and throwing destroy() — and verifies slim fixes all', () => {
    // Stock Bug #1: repeat destroy() crashes with TypeError on null gl.isContextLost()
    const sGl = createMockBufGl();
    const stock = new StockWebGLBufferWrapper(sGl.gl, new ArrayBuffer(32), sGl.gl.ARRAY_BUFFER, sGl.gl.STATIC_DRAW);
    stock.destroy();
    const repeatErr = captureThrow(() => stock.destroy());
    expect(repeatErr.name).toBe('TypeError');

    // Stock Bug #2: destroy() with webGLBuffer === null still calls gl.deleteBuffer(null)
    const sNullGl = createMockBufGl();
    const stockNull = new StockWebGLBufferWrapper(sNullGl.gl, null, sNullGl.gl.ARRAY_BUFFER, sNullGl.gl.STATIC_DRAW);
    stockNull.destroy();
    expect(sNullGl.deleted).toEqual([null]);

    // Stock Bug #3: throwing gl.deleteBuffer leaves initialDataOrSize & gl retained (memory leak)
    const payload = new ArrayBuffer(4096);
    const sThrowGl = createMockBufGl({
      hooks: {
        deleteBuffer() {
          throw new Error('driver-delete-fail');
        },
      },
    });
    const stockThrow = new StockWebGLBufferWrapper(sThrowGl.gl, payload, sThrowGl.gl.ARRAY_BUFFER, sThrowGl.gl.STATIC_DRAW);
    expect(() => stockThrow.destroy()).toThrow('driver-delete-fail');
    expect(stockThrow.initialDataOrSize).toBe(payload);
    expect(stockThrow.gl).toBe(sThrowGl.gl);

    // Slim Fix #1: context-lost construction (webGLBuffer === null) -> destroy() clears initialDataOrSize, webGLBuffer, gl, sets _destroyed = true, skips deleteBuffer
    const lLost = createMockBufGl({ contextLost: true });
    const lostPayload = new ArrayBuffer(2048);
    const slimLost = new SlimWebGLBufferWrapper(lLost.gl, lostPayload, lLost.gl.ARRAY_BUFFER, lLost.gl.STATIC_DRAW);
    expect(slimLost.webGLBuffer).toBeNull();
    expect(slimLost.initialDataOrSize).toBe(lostPayload);
    slimLost.destroy();
    expect(slimLost._destroyed).toBe(true);
    expect(slimLost.initialDataOrSize).toBeNull();
    expect(slimLost.webGLBuffer).toBeNull();
    expect(slimLost.gl).toBeNull();
    expect(lLost.methodCounts.deleteBuffer).toBe(0);

    // Slim Fix #2: repeat destroy() & post-destroy createResource() are clean no-ops
    expect(() => slimLost.destroy()).not.toThrow();
    lLost.simulateContextRestore();
    slimLost.initialDataOrSize = 128;
    slimLost.gl = lLost.gl;
    slimLost.createResource();
    expect(slimLost.webGLBuffer).toBeNull();
    expect(lLost.methodCounts.createBuffer).toBe(0);

    // Slim Fix #3: throwing gl.deleteBuffer STILL marks _destroyed & clears all refs before deleteBuffer
    const lThrowGl = createMockBufGl({
      hooks: {
        deleteBuffer() {
          throw new Error('driver-delete-fail');
        },
      },
    });
    const slimThrow = new SlimWebGLBufferWrapper(lThrowGl.gl, payload, lThrowGl.gl.ARRAY_BUFFER, lThrowGl.gl.STATIC_DRAW);
    expect(() => slimThrow.destroy()).toThrow('driver-delete-fail');
    expect(slimThrow._destroyed).toBe(true);
    expect(slimThrow.initialDataOrSize).toBeNull();
    expect(slimThrow.webGLBuffer).toBeNull();
    expect(slimThrow.gl).toBeNull();
    expect(() => slimThrow.destroy()).not.toThrow();

    // Slim Fix #4: null gl or gl without isContextLost never throws
    const slimNoGl = new SlimWebGLBufferWrapper(null, 64, 0x8892, 0x88e8);
    expect(slimNoGl.webGLBuffer).toBeNull();
    expect(() => slimNoGl.createResource()).not.toThrow();
    expect(() => slimNoGl.destroy()).not.toThrow();
    expect(slimNoGl._destroyed).toBe(true);
    expect(slimNoGl.initialDataOrSize).toBeNull();

    // Slim Fix #5: re-entrant destroy() inside gl.deleteBuffer does not double-delete
    let slimRe!: WebGLBufferWrapperInstance;
    const lReGl = createMockBufGl({
      hooks: {
        deleteBuffer() {
          slimRe.destroy();
        },
      },
    });
    slimRe = new SlimWebGLBufferWrapper(lReGl.gl, 64, lReGl.gl.ARRAY_BUFFER, lReGl.gl.DYNAMIC_DRAW);
    slimRe.destroy();
    expect(lReGl.methodCounts.deleteBuffer).toBe(1);
    expect(lReGl.liveBuffers()).toBe(0);
  });

  it('proves stock repeat createResource() leaks GPU VBOs & slim deletes prior owned buffer without rebinding deleted handle', () => {
    // Stock leaks old VBO on repeat createResource()
    const sGl = createMockBufGl();
    const stock = new StockWebGLBufferWrapper(sGl.gl, 256, sGl.gl.ARRAY_BUFFER, sGl.gl.DYNAMIC_DRAW);
    stock.createResource();
    expect(sGl.liveBuffers()).toBe(2);
    expect(sGl.methodCounts.deleteBuffer).toBe(0);

    // Slim deletes prior owned VBO -> liveBuffers stays 1
    const lGl = createMockBufGl({ autoUnbindOnDelete: false });
    const slim = new SlimWebGLBufferWrapper(lGl.gl, 256, lGl.gl.ARRAY_BUFFER, lGl.gl.DYNAMIC_DRAW);
    const firstBuf = slim.webGLBuffer!;
    // Simulate firstBuf currently bound even on a driver/mock that doesn't auto-unbind on delete
    lGl.arrayBinding = firstBuf;
    slim.createResource();
    expect(lGl.liveBuffers()).toBe(1);
    expect(lGl.deleted).toEqual([firstBuf]);
    expect(slim.webGLBuffer).toBe(lGl.created[1]);
    expect(slim.webGLBuffer).not.toBe(firstBuf);
    // Must NEVER rebind the deleted handle!
    expect(lGl.arrayBinding).toBeNull();

    // Context loss -> context restore still recreates cleanly
    lGl.simulateContextLoss();
    lGl.simulateContextRestore();
    slim.createResource();
    expect(lGl.liveBuffers()).toBe(1);
    expect(slim.webGLBuffer).toBe(lGl.created[2]);

    // gl.createBuffer() returning null skips bindBuffer/bufferData cleanly
    const lNullBuf = createMockBufGl({ returnNullBuffer: true });
    const slimNullBuf = new SlimWebGLBufferWrapper(
      lNullBuf.gl,
      128,
      lNullBuf.gl.ARRAY_BUFFER,
      lNullBuf.gl.STATIC_DRAW,
    );
    expect(slimNullBuf.webGLBuffer).toBeNull();
    expect(lNullBuf.methodCounts.bindBuffer).toBe(0);
    expect(lNullBuf.methodCounts.bufferData).toBe(0);
    slimNullBuf.destroy();
    expect(slimNullBuf._destroyed).toBe(true);
    expect(slimNullBuf.initialDataOrSize).toBeNull();
  });

  it('proves stock clobbers ARRAY/ELEMENT bindings & leaks VBO on bufferData throw — and verifies slim restores binding & cleans up via try/finally', () => {
    const existingVbo: MockGlBufferHandle = { kind: 'buffer', id: 901, deleted: false };
    const existingIbo: MockGlBufferHandle = { kind: 'buffer', id: 902, deleted: false };

    // Stock clobbers existing ARRAY_BUFFER and ELEMENT_ARRAY_BUFFER bindings to null
    const sBindGl = createMockBufGl({
      initialArrayBinding: existingVbo,
      initialElementBinding: existingIbo,
    });
    new StockWebGLBufferWrapper(sBindGl.gl, 64, sBindGl.gl.ARRAY_BUFFER, sBindGl.gl.DYNAMIC_DRAW);
    new StockWebGLBufferWrapper(sBindGl.gl, 64, sBindGl.gl.ELEMENT_ARRAY_BUFFER, sBindGl.gl.STATIC_DRAW);
    expect(sBindGl.arrayBinding).toBeNull();
    expect(sBindGl.elementBinding).toBeNull();

    // Slim preserves & restores BOTH ARRAY_BUFFER and ELEMENT_ARRAY_BUFFER bindings!
    const lBindGl = createMockBufGl({
      initialArrayBinding: existingVbo,
      initialElementBinding: existingIbo,
    });
    const slimVbo = new SlimWebGLBufferWrapper(lBindGl.gl, 64, lBindGl.gl.ARRAY_BUFFER, lBindGl.gl.DYNAMIC_DRAW);
    expect(lBindGl.arrayBinding).toBe(existingVbo);
    expect(lBindGl.elementBinding).toBe(existingIbo);
    const slimIbo = new SlimWebGLBufferWrapper(
      lBindGl.gl,
      64,
      lBindGl.gl.ELEMENT_ARRAY_BUFFER,
      lBindGl.gl.STATIC_DRAW,
    );
    expect(lBindGl.arrayBinding).toBe(existingVbo);
    expect(lBindGl.elementBinding).toBe(existingIbo);
    expect(slimVbo.webGLBuffer).toBe(lBindGl.created[0]);
    expect(slimIbo.webGLBuffer).toBe(lBindGl.created[1]);

    // Stock leaks buffer & leaves broken buffer bound when bufferData throws
    const sThrowGl = createMockBufGl({
      initialArrayBinding: existingVbo,
      hooks: {
        bufferData() {
          throw new Error('oom-buffer-data');
        },
      },
    });
    expect(
      () => new StockWebGLBufferWrapper(sThrowGl.gl, 64, sThrowGl.gl.ARRAY_BUFFER, sThrowGl.gl.DYNAMIC_DRAW),
    ).toThrow('oom-buffer-data');
    expect(sThrowGl.liveBuffers()).toBe(1); // leaked!
    expect(sThrowGl.arrayBinding).toBe(sThrowGl.created[0]); // broken buffer still bound!

    // Slim restores BOTH ARRAY_BUFFER & ELEMENT_ARRAY_BUFFER bindings AND deletes newly created buffer on bufferData throw
    for (const targetKey of ['ARRAY_BUFFER', 'ELEMENT_ARRAY_BUFFER'] as const) {
      const lThrowGl = createMockBufGl({
        initialArrayBinding: existingVbo,
        initialElementBinding: existingIbo,
        hooks: {
          bufferData() {
            throw new Error(`oom-${targetKey}`);
          },
        },
      });
      const target = lThrowGl.gl[targetKey];
      expect(
        () => new SlimWebGLBufferWrapper(lThrowGl.gl, 64, target, lThrowGl.gl.DYNAMIC_DRAW),
      ).toThrow(`oom-${targetKey}`);
      expect(lThrowGl.liveBuffers(), targetKey).toBe(0);
      expect(lThrowGl.deleted, targetKey).toEqual(lThrowGl.created);
      expect(lThrowGl.arrayBinding, targetKey).toBe(existingVbo);
      expect(lThrowGl.elementBinding, targetKey).toBe(existingIbo);
    }

    // Even if restore bindBuffer throws inside finally, original bufferData error is NOT masked and buffer is STILL deleted
    const lDoubleThrow = createMockBufGl({
      initialArrayBinding: existingVbo,
      hooks: {
        bufferData() {
          throw new Error('primary-bufferData-err');
        },
        bindBuffer(callCount) {
          if (callCount === 2) throw new Error('secondary-unbind-err');
        },
      },
    });
    expect(
      () =>
        new SlimWebGLBufferWrapper(
          lDoubleThrow.gl,
          64,
          lDoubleThrow.gl.ARRAY_BUFFER,
          lDoubleThrow.gl.DYNAMIC_DRAW,
        ),
    ).toThrow('primary-bufferData-err');
    expect(lDoubleThrow.liveBuffers()).toBe(0);

    // If getParameter throws, newly created buffer is still deleted and no spurious bindBuffer runs
    const lParamThrow = createMockBufGl({
      hooks: {
        getParameter() {
          throw new Error('param-err');
        },
      },
    });
    expect(
      () =>
        new SlimWebGLBufferWrapper(
          lParamThrow.gl,
          64,
          lParamThrow.gl.ARRAY_BUFFER,
          lParamThrow.gl.DYNAMIC_DRAW,
        ),
    ).toThrow('param-err');
    expect(lParamThrow.liveBuffers()).toBe(0);
    expect(lParamThrow.methodCounts.bindBuffer).toBe(0);

    // [R219-1] Re-entrant destroy() inside getParameter(), bindBuffer(), deleteBuffer(prev), and createBuffer()
    // MUST NEVER invoke gl.bufferData(type, null, ...) or leak GPU buffers!
    {
      let bw!: WebGLBufferWrapperInstance;
      const gParamRe = createMockBufGl({
        initialArrayBinding: existingVbo,
        hooks: {
          getParameter(callCount) {
            if (callCount === 2) bw.destroy();
          },
        },
      });
      bw = new SlimWebGLBufferWrapper(gParamRe.gl, 64, gParamRe.gl.ARRAY_BUFFER, gParamRe.gl.DYNAMIC_DRAW);
      const bindBefore = gParamRe.methodCounts.bindBuffer;
      const dataBefore = gParamRe.methodCounts.bufferData;
      bw.createResource();
      expect(bw._destroyed).toBe(true);
      expect(gParamRe.liveBuffers()).toBe(0);
      expect(gParamRe.methodCounts.bindBuffer).toBe(bindBefore);
      expect(gParamRe.methodCounts.bufferData).toBe(dataBefore);
      expect(gParamRe.arrayBinding).toBe(existingVbo);
    }
    {
      let bw!: WebGLBufferWrapperInstance;
      const gBindRe = createMockBufGl({
        initialArrayBinding: existingVbo,
        hooks: {
          bindBuffer(callCount) {
            // 1: initial bind, 2: initial restore, 3: 2nd createResource bind -> destroy here!
            if (callCount === 3) bw.destroy();
          },
        },
      });
      bw = new SlimWebGLBufferWrapper(gBindRe.gl, 64, gBindRe.gl.ARRAY_BUFFER, gBindRe.gl.DYNAMIC_DRAW);
      const dataBefore = gBindRe.methodCounts.bufferData;
      bw.createResource();
      expect(bw._destroyed).toBe(true);
      expect(gBindRe.liveBuffers()).toBe(0);
      expect(gBindRe.methodCounts.bufferData).toBe(dataBefore);
      expect(gBindRe.arrayBinding).toBe(existingVbo);
    }
    {
      let bw!: WebGLBufferWrapperInstance;
      const gDelRe = createMockBufGl({
        hooks: {
          deleteBuffer(callCount) {
            if (callCount === 1) bw.destroy();
          },
        },
      });
      bw = new SlimWebGLBufferWrapper(gDelRe.gl, 64, gDelRe.gl.ARRAY_BUFFER, gDelRe.gl.DYNAMIC_DRAW);
      const createBefore = gDelRe.methodCounts.createBuffer;
      const dataBefore = gDelRe.methodCounts.bufferData;
      bw.createResource();
      expect(bw._destroyed).toBe(true);
      expect(gDelRe.liveBuffers()).toBe(0);
      expect(gDelRe.methodCounts.createBuffer).toBe(createBefore);
      expect(gDelRe.methodCounts.bufferData).toBe(dataBefore);
    }
    {
      let bw!: WebGLBufferWrapperInstance;
      const gCreateRe = createMockBufGl({
        hooks: {
          createBuffer(callCount) {
            if (callCount === 2) bw.destroy();
          },
        },
      });
      bw = new SlimWebGLBufferWrapper(gCreateRe.gl, 64, gCreateRe.gl.ARRAY_BUFFER, gCreateRe.gl.DYNAMIC_DRAW);
      const bindBefore = gCreateRe.methodCounts.bindBuffer;
      const dataBefore = gCreateRe.methodCounts.bufferData;
      bw.createResource();
      expect(bw._destroyed).toBe(true);
      expect(gCreateRe.liveBuffers()).toBe(0);
      expect(gCreateRe.methodCounts.bindBuffer).toBe(bindBefore);
      expect(gCreateRe.methodCounts.bufferData).toBe(dataBefore);
    }

    // Re-entrant destroy() during bufferData deletes newly created buffer and restores binding
    let reWrapper!: WebGLBufferWrapperInstance;
    const lReBuf = createMockBufGl({
      initialArrayBinding: existingVbo,
      hooks: {
        bufferData(callCount) {
          if (callCount === 2) reWrapper.destroy();
        },
      },
    });
    reWrapper = new SlimWebGLBufferWrapper(lReBuf.gl, 64, lReBuf.gl.ARRAY_BUFFER, lReBuf.gl.DYNAMIC_DRAW);
    reWrapper.createResource();
    expect(reWrapper._destroyed).toBe(true);
    expect(reWrapper.webGLBuffer).toBeNull();
    expect(lReBuf.liveBuffers()).toBe(0);
    expect(lReBuf.arrayBinding).toBe(existingVbo);

    // Minimal GL without getParameter or isContextLost still works cleanly
    const lMin = createMockBufGl({ omitGetParameter: true, omitIsContextLost: true });
    const slimMin = new SlimWebGLBufferWrapper(lMin.gl, 32, lMin.gl.ARRAY_BUFFER, lMin.gl.STATIC_DRAW);
    expect(slimMin.webGLBuffer).toBe(lMin.created[0]);
    expect(lMin.arrayBinding).toBeNull();
    slimMin.destroy();
    expect(lMin.liveBuffers()).toBe(0);
  });
});

describe('Slim WebGLUniformLocationWrapper & WebGLAttribLocationWrapper (W212)', () => {
  it('WebGLUniformLocationWrapper matches stock parity and fixes post-destroy / null-program / null-gl crashes', () => {
    expect(SlimWebGLUniformLocationWrapper.name).toBe(StockWebGLUniformLocationWrapper.name);
    expect(SlimWebGLUniformLocationWrapper.length).toBe(StockWebGLUniformLocationWrapper.length);
    expect(SlimWebGLUniformLocationWrapper.prototype.constructor).toBe(
      SlimWebGLUniformLocationWrapper,
    );
    expect(
      Object.getOwnPropertyDescriptor(SlimWebGLUniformLocationWrapper.prototype, 'constructor')
        ?.enumerable,
    ).toBe(
      Object.getOwnPropertyDescriptor(StockWebGLUniformLocationWrapper.prototype, 'constructor')
        ?.enumerable,
    );

    const prog1: MockProgramWrapper = { webGLProgram: { id: 1 } };
    const sGl = createMockLocGl({ uniformMap: { uResolution: { progId: 1, name: 'uResolution' }, uDead: null } });
    const lGl = createMockLocGl({ uniformMap: { uResolution: { progId: 1, name: 'uResolution' }, uDead: null } });

    const stock = new StockWebGLUniformLocationWrapper(sGl.gl, prog1, 'uResolution');
    const slim = new SlimWebGLUniformLocationWrapper(lGl.gl, prog1, 'uResolution');

    expect(Object.keys(slim)).toEqual(Object.keys(stock));
    expect(slim.webGLUniformLocation).toEqual(stock.webGLUniformLocation);
    expect(slim.program).toBe(prog1);
    expect(slim.name).toBe('uResolution');

    // Context lost skips query preserving existing handle (exact stock parity)
    sGl.contextLost = true;
    lGl.contextLost = true;
    stock.createResource();
    slim.createResource();
    expect(lGl.methodCounts.getUniformLocation).toBe(1);
    expect(sGl.methodCounts.getUniformLocation).toBe(1);
    expect(slim.webGLUniformLocation).toEqual(stock.webGLUniformLocation);

    // Context restore re-queries new program handle on the EXISTING wrapper instances
    sGl.contextLost = false;
    lGl.contextLost = false;
    prog1.webGLProgram = { id: 2 };
    stock.createResource();
    slim.createResource();
    expect(lGl.methodCounts.getUniformLocation).toBe(2);
    expect(sGl.methodCounts.getUniformLocation).toBe(2);
    expect(lGl.uniformQueries[lGl.uniformQueries.length - 1]).toEqual({
      program: { id: 2 },
      name: 'uResolution',
    });
    expect(slim.webGLUniformLocation).toEqual(stock.webGLUniformLocation);

    const sGl2 = createMockLocGl();
    const lGl2 = createMockLocGl();
    const stock2 = new StockWebGLUniformLocationWrapper(sGl2.gl, prog1, 'uMainSampler');
    const slim2 = new SlimWebGLUniformLocationWrapper(lGl2.gl, prog1, 'uMainSampler');
    expect(slim2.webGLUniformLocation).toEqual({ progId: 2, name: 'uMainSampler' });
    expect(slim2.webGLUniformLocation).toEqual(stock2.webGLUniformLocation);

    // program.webGLProgram === null resets webGLUniformLocation to null
    prog1.webGLProgram = null;
    stock2.createResource();
    slim2.createResource();
    expect(slim2.webGLUniformLocation).toBeNull();
    expect(stock2.webGLUniformLocation).toBeNull();

    // Prove stock crashes: post-destroy createResource(), null program, null gl, undefined webGLProgram
    stock2.destroy();
    expect(captureThrow(() => stock2.createResource()).name).toBe('TypeError');
    expect(captureThrow(() => new StockWebGLUniformLocationWrapper(sGl2.gl, null, 'uX')).name).toBe('TypeError');
    expect(captureThrow(() => new StockWebGLUniformLocationWrapper(null, { webGLProgram: { id: 1 } }, 'uX')).name).toBe('TypeError');
    const sUndefGl = createMockLocGl();
    new StockWebGLUniformLocationWrapper(sUndefGl.gl, { webGLProgram: undefined }, 'uUndef');
    expect(sUndefGl.uniformQueries).toEqual([{ program: undefined, name: 'uUndef' }]);

    // Prove slim guards ALL of them cleanly
    slim2.destroy();
    expect(slim2._destroyed).toBe(true);
    expect(slim2.gl).toBeNull();
    expect(slim2.program).toBeNull();
    expect(slim2.name).toBeNull();
    expect(slim2.webGLUniformLocation).toBeNull();
    expect(() => slim2.destroy()).not.toThrow();
    expect(() => slim2.createResource()).not.toThrow();

    // Post-destroy createResource() stays a no-op even if program/gl are mutated back
    slim2.program = { webGLProgram: { id: 9 } };
    slim2.gl = lGl2.gl;
    const queriesBefore = lGl2.methodCounts.getUniformLocation;
    slim2.createResource();
    expect(lGl2.methodCounts.getUniformLocation).toBe(queriesBefore);
    expect(slim2.webGLUniformLocation).toBeNull();

    // null program, undefined webGLProgram, null gl, missing isContextLost
    const lSafe = createMockLocGl({ omitIsContextLost: true });
    const uNullProg = new SlimWebGLUniformLocationWrapper(lSafe.gl, null, 'uA');
    expect(uNullProg.webGLUniformLocation).toBeNull();
    const uUndefProg = new SlimWebGLUniformLocationWrapper(lSafe.gl, { webGLProgram: undefined }, 'uB');
    expect(uUndefProg.webGLUniformLocation).toBeNull();
    expect(lSafe.uniformQueries).toEqual([]);
    const uNullGl = new SlimWebGLUniformLocationWrapper(null, { webGLProgram: { id: 3 } }, 'uC');
    expect(uNullGl.webGLUniformLocation).toBeNull();
    uNullGl.destroy();
    expect(uNullGl._destroyed).toBe(true);

    // Re-entrant destroy() inside getUniformLocation never writes back stale handle
    let reUni!: WebGLUniformLocationWrapperInstance;
    const lRe = createMockLocGl({
      hooks: {
        getUniformLocation(callCount) {
          if (callCount === 2) reUni.destroy();
        },
      },
    });
    reUni = new SlimWebGLUniformLocationWrapper(lRe.gl, { webGLProgram: { id: 5 } }, 'uRe');
    expect(reUni.webGLUniformLocation).toEqual({ progId: 5, name: 'uRe' });
    reUni.createResource();
    expect(reUni._destroyed).toBe(true);
    expect(reUni.webGLUniformLocation).toBeNull();
  });

  it('WebGLAttribLocationWrapper matches stock parity (incl. index 0) and fixes post-destroy / null-program / null-gl crashes', () => {
    expect(SlimWebGLAttribLocationWrapper.name).toBe(StockWebGLAttribLocationWrapper.name);
    expect(SlimWebGLAttribLocationWrapper.length).toBe(StockWebGLAttribLocationWrapper.length);
    expect(SlimWebGLAttribLocationWrapper.prototype.constructor).toBe(
      SlimWebGLAttribLocationWrapper,
    );
    expect(
      Object.getOwnPropertyDescriptor(SlimWebGLAttribLocationWrapper.prototype, 'constructor')
        ?.enumerable,
    ).toBe(
      Object.getOwnPropertyDescriptor(StockWebGLAttribLocationWrapper.prototype, 'constructor')
        ?.enumerable,
    );

    const prog: MockProgramWrapper = { webGLProgram: { id: 10 } };
    const attribMap = { inPosition: 0, inTint: 4, inUnused: -1 };
    const sGl = createMockLocGl({ attribMap });
    const lGl = createMockLocGl({ attribMap });

    // Index 0 (falsy!) must be preserved identically to stock
    const stock0 = new StockWebGLAttribLocationWrapper(sGl.gl, prog, 'inPosition');
    const slim0 = new SlimWebGLAttribLocationWrapper(lGl.gl, prog, 'inPosition');
    expect(Object.keys(slim0)).toEqual(Object.keys(stock0));
    expect(slim0.webGLAttribLocation).toBe(0);
    expect(stock0.webGLAttribLocation).toBe(0);

    const stock4 = new StockWebGLAttribLocationWrapper(sGl.gl, prog, 'inTint');
    const slim4 = new SlimWebGLAttribLocationWrapper(lGl.gl, prog, 'inTint');
    expect(slim4.webGLAttribLocation).toBe(4);
    expect(stock4.webGLAttribLocation).toBe(4);

    // Context lost skips query preserving existing index
    sGl.contextLost = true;
    lGl.contextLost = true;
    stock4.createResource();
    slim4.createResource();
    expect(slim4.webGLAttribLocation).toBe(4);
    expect(lGl.methodCounts.getAttribLocation).toBe(sGl.methodCounts.getAttribLocation);

    // Context restore re-queries new program handle on the EXISTING attrib wrapper instances
    sGl.contextLost = false;
    lGl.contextLost = false;
    prog.webGLProgram = { id: 11 };
    stock4.createResource();
    slim4.createResource();
    expect(slim4.webGLAttribLocation).toBe(4);
    expect(lGl.attribQueries[lGl.attribQueries.length - 1]).toEqual({
      program: { id: 11 },
      name: 'inTint',
    });
    expect(lGl.methodCounts.getAttribLocation).toBe(sGl.methodCounts.getAttribLocation);

    // program.webGLProgram === null resets webGLAttribLocation to -1
    prog.webGLProgram = null;
    stock4.createResource();
    slim4.createResource();
    expect(slim4.webGLAttribLocation).toBe(-1);
    expect(stock4.webGLAttribLocation).toBe(-1);

    // Prove stock crashes: post-destroy createResource(), null program, null gl, undefined webGLProgram
    stock4.destroy();
    expect(captureThrow(() => stock4.createResource()).name).toBe('TypeError');
    expect(captureThrow(() => new StockWebGLAttribLocationWrapper(sGl.gl, null, 'aPos')).name).toBe('TypeError');
    expect(captureThrow(() => new StockWebGLAttribLocationWrapper(null, { webGLProgram: { id: 1 } }, 'aPos')).name).toBe('TypeError');
    const sUndefGl = createMockLocGl();
    new StockWebGLAttribLocationWrapper(sUndefGl.gl, { webGLProgram: undefined }, 'aUndef');
    expect(sUndefGl.attribQueries).toEqual([{ program: undefined, name: 'aUndef' }]);

    // Prove slim guards ALL of them cleanly
    slim4.destroy();
    expect(slim4._destroyed).toBe(true);
    expect(slim4.gl).toBeNull();
    expect(slim4.program).toBeNull();
    expect(slim4.name).toBeNull();
    expect(slim4.webGLAttribLocation).toBe(-1);
    expect(() => slim4.destroy()).not.toThrow();
    expect(() => slim4.createResource()).not.toThrow();

    slim4.program = { webGLProgram: { id: 12 } };
    slim4.gl = lGl.gl;
    const queriesBefore = lGl.methodCounts.getAttribLocation;
    slim4.createResource();
    expect(lGl.methodCounts.getAttribLocation).toBe(queriesBefore);
    expect(slim4.webGLAttribLocation).toBe(-1);

    const lSafe = createMockLocGl({ omitIsContextLost: true, attribMap });
    expect(new SlimWebGLAttribLocationWrapper(lSafe.gl, null, 'inPosition').webGLAttribLocation).toBe(-1);
    expect(
      new SlimWebGLAttribLocationWrapper(lSafe.gl, { webGLProgram: undefined }, 'inPosition')
        .webGLAttribLocation,
    ).toBe(-1);
    expect(lSafe.attribQueries).toEqual([]);
    expect(
      new SlimWebGLAttribLocationWrapper(null, { webGLProgram: { id: 3 } }, 'inPosition')
        .webGLAttribLocation,
    ).toBe(-1);

    // Re-entrant destroy() inside getAttribLocation keeps webGLAttribLocation === -1
    let reAtt!: WebGLAttribLocationWrapperInstance;
    const lRe = createMockLocGl({
      attribMap,
      hooks: {
        getAttribLocation(callCount) {
          if (callCount === 2) reAtt.destroy();
        },
      },
    });
    reAtt = new SlimWebGLAttribLocationWrapper(lRe.gl, { webGLProgram: { id: 5 } }, 'inTint');
    expect(reAtt.webGLAttribLocation).toBe(4);
    reAtt.createResource();
    expect(reAtt._destroyed).toBe(true);
    expect(reAtt.webGLAttribLocation).toBe(-1);
  });
});

describe('Slim MobilePipeline (W212): shader/config parity, fastGraphicsBatch & guarded boot/destroy', () => {
  it('preserves exact Single-frag/Single-vert shaders, forceZero=true, attributes, fastGraphicsBatch compatibility, and batching parity', () => {
    expect(slimPipelineStack.MobilePipeline.name).toBe('MobilePipeline');
    expect(slimPipelineStack.MobilePipeline.length).toBe(stockPipelineStack.MobilePipeline.length);

    const hStock = createPipelineRendererHarness(8);
    const hSlim = createPipelineRendererHarness(8);
    const cfgStock: Record<string, unknown> = { game: hStock.game, forceZero: false };
    const cfgSlim: Record<string, unknown> = { game: hSlim.game, forceZero: false };

    const mStock = new stockPipelineStack.MobilePipeline(cfgStock);
    const mSlim = new slimPipelineStack.MobilePipeline(cfgSlim);

    expect(
      mSlim instanceof (slimPipelineStack.MultiPipeline as unknown as new (...a: unknown[]) => unknown),
    ).toBe(true);
    expect(
      mSlim instanceof (slimPipelineStack.WebGLPipeline as unknown as new (...a: unknown[]) => unknown),
    ).toBe(true);

    // Exact byte-for-byte Single-frag & Single-vert parity
    expect(cfgSlim['fragShader']).toBe(StockSingleFrag);
    expect(cfgSlim['vertShader']).toBe(StockSingleVert);
    expect(cfgSlim['fragShader']).toBe(cfgStock['fragShader']);
    expect(cfgSlim['vertShader']).toBe(cfgStock['vertShader']);
    expect(cfgSlim['attributes']).toEqual(cfgStock['attributes']);
    expect(cfgSlim['resizeUniform']).toBe('uResolution');
    expect(cfgSlim['forceZero']).toBe(true);
    expect(mSlim.forceZero).toBe(true);
    expect(mSlim.resizeUniform).toBe('uResolution');

    // Custom config overrides preserved identically to stock
    const hCustomS = createPipelineRendererHarness(4);
    const hCustomL = createPipelineRendererHarness(4);
    const customFrag = 'void main(){gl_FragColor=vec4(1.0);}';
    const customVert = 'void main(){gl_Position=vec4(0.0);}';
    const customAttrs = [{ name: 'inPosition', size: 2 }];
    const cfgCS: Record<string, unknown> = {
      game: hCustomS.game,
      fragShader: customFrag,
      vertShader: customVert,
      attributes: customAttrs,
    };
    const cfgCL: Record<string, unknown> = {
      game: hCustomL.game,
      fragShader: customFrag,
      vertShader: customVert,
      attributes: customAttrs,
    };
    const pCS = new stockPipelineStack.MobilePipeline(cfgCS);
    const pCL = new slimPipelineStack.MobilePipeline(cfgCL);
    expect(cfgCL['fragShader']).toBe(cfgCS['fragShader']);
    expect(cfgCL['vertShader']).toBe(cfgCS['vertShader']);
    expect(cfgCL['attributes']).toBe(customAttrs);
    expect(pCL.forceZero).toBe(true);
    pCS.destroy();
    pCL.destroy();

    // boot() uniform uploads + fastGraphicsBatch.ts layout invariants
    mStock.boot();
    mSlim.boot();
    expect(mSlim.hasBooted).toBe(true);
    expect(hSlim.uniformCalls).toEqual(hStock.uniformCalls);
    expect(hSlim.uniformCalls).toContainEqual({ method: 'set1i', name: 'uMainSampler', value: 0 });
    expect(hSlim.uniformCalls).toContainEqual({
      method: 'set2f',
      name: 'uResolution',
      value: [960, 540],
    });

    // Exact fastGraphicsBatch.ts compatibility (28 B stride, 7 components, 5 attributes, noop onBatch, standard shouldFlush)
    const shader = mSlim.currentShader!;
    expect(shader.vertexSize).toBe(28);
    expect(shader.vertexComponentCount).toBe(7);
    expect(
      shader.attributes.map((a) => ({
        name: a.name,
        size: a.size,
        type: a.type,
        normalized: a.normalized,
        offset: a.offset,
      })),
    ).toEqual([
      { name: 'inPosition', size: 2, type: 5126, normalized: false, offset: 0 },
      { name: 'inTexCoord', size: 2, type: 5126, normalized: false, offset: 8 },
      { name: 'inTexId', size: 1, type: 5126, normalized: false, offset: 16 },
      { name: 'inTintEffect', size: 1, type: 5126, normalized: false, offset: 20 },
      { name: 'inTint', size: 4, type: 5121, normalized: true, offset: 24 },
    ]);
    expect(mSlim.topology).toBe(4);
    expect(mSlim.vertexViewF32).toBeInstanceOf(Float32Array);
    expect(mSlim.vertexViewU32).toBeInstanceOf(Uint32Array);
    expect(mSlim.vertexCapacity).toBe(16 * 6);
    expect(typeof mSlim.shouldFlush).toBe('function');
    expect(typeof mSlim.flush).toBe('function');
    expect(typeof mSlim.setTexture2D).toBe('function');
    expect(typeof mSlim.onBatch).toBe('function');

    // forceZero always binds texture unit 0 on pushBatch across distinct textures
    const texA = { id: 'a' };
    const texB = { id: 'b' };
    expect(mSlim.pushBatch(texA)).toBe(0);
    expect(mSlim.pushBatch(texB)).toBe(0);
    expect(mStock.pushBatch(texA)).toBe(0);
    expect(mStock.pushBatch(texB)).toBe(0);

    // Inherited batchFillRect emits exact identical vertex data
    const matS = new stockPipelineStack.TransformMatrix(1, 0, 0, 1, 10, 20);
    const matL = new slimPipelineStack.TransformMatrix(1, 0, 0, 1, 10, 20);
    mStock.fillTint!.TL = mStock.fillTint!.TR = mStock.fillTint!.BL = mStock.fillTint!.BR = 0xff112233;
    mSlim.fillTint!.TL = mSlim.fillTint!.TR = mSlim.fillTint!.BL = mSlim.fillTint!.BR = 0xff112233;
    mStock.batchFillRect(0, 0, 40, 25, matS);
    mSlim.batchFillRect(0, 0, 40, 25, matL);
    expect(mSlim.vertexCount).toBe(mStock.vertexCount);
    expect(Array.from(mSlim.vertexViewF32!.subarray(0, mSlim.vertexCount * 7))).toEqual(
      Array.from(mStock.vertexViewF32!.subarray(0, mStock.vertexCount * 7)),
    );

    mStock.destroy();
    mSlim.destroy();
  });

  it('proves stock MobilePipeline boot()/destroy() bugs and verifies slim guards both cleanly', () => {
    // Stock Bug #1: boot() after destroy() throws TypeError on null renderer
    const hStockPre = createPipelineRendererHarness(4);
    const mStockPre = new stockPipelineStack.MobilePipeline({ game: hStockPre.game });
    mStockPre.destroy();
    expect(captureThrow(() => mStockPre.boot()).name).toBe('TypeError');

    // Stock Bug #2: destroy() inside Events.BOOT causes MobilePipeline.boot() to crash with TypeError
    const hStockMid = createPipelineRendererHarness(4);
    const mStockMid = new stockPipelineStack.MobilePipeline({ game: hStockMid.game });
    mStockMid.on('pipelineboot', () => {
      mStockMid.destroy();
    });
    expect(captureThrow(() => mStockMid.boot()).name).toBe('TypeError');

    // Stock Bug #3: destroy() leaks _tempMatrix2/_tempMatrix3/calcMatrix and crashes on repeat destroy()
    const hStockDes = createPipelineRendererHarness(4);
    const mStockDes = new stockPipelineStack.MobilePipeline({ game: hStockDes.game });
    mStockDes.boot();
    mStockDes.destroy();
    expect(mStockDes._tempMatrix1).toBeNull();
    expect(mStockDes._tempMatrix2).not.toBeNull();
    expect(mStockDes._tempMatrix3).not.toBeNull();
    expect(mStockDes.calcMatrix).not.toBeNull();
    expect(captureThrow(() => mStockDes.destroy()).name).toBe('TypeError');

    // Slim Fix #1: pre-boot destroy() followed by boot() is a safe no-op
    const hPre = createPipelineRendererHarness(4);
    const mPre = new slimPipelineStack.MobilePipeline({ game: hPre.game });
    expect(mPre.destroy()).toBe(mPre);
    expect(() => mPre.boot()).not.toThrow();
    expect(hPre.uniformCalls).toEqual([]);

    // Slim Fix #2: destroy() inside Events.BOOT AND inside onBoot() exits boot() cleanly with zero uniform calls
    const hMid = createPipelineRendererHarness(4);
    const mMid = new slimPipelineStack.MobilePipeline({ game: hMid.game });
    mMid.on('pipelineboot', () => {
      mMid.destroy();
    });
    expect(() => mMid.boot()).not.toThrow();
    expect(mMid._destroyed).toBe(true);
    expect(hMid.uniformCalls).toEqual([]);

    const hOnBoot = createPipelineRendererHarness(4);
    const mOnBoot = new slimPipelineStack.MobilePipeline({ game: hOnBoot.game });
    mOnBoot.onBoot = () => {
      mOnBoot.destroy();
    };
    expect(() => mOnBoot.boot()).not.toThrow();
    expect(mOnBoot._destroyed).toBe(true);
    expect(hOnBoot.uniformCalls).toEqual([]);
    expect(hOnBoot.deletedBuffers).toHaveLength(1);
    expect(hOnBoot.deletedPrograms).toHaveLength(1);

    // Slim Fix #3: duplicate boot() is a clean no-op (no duplicate uniform uploads)
    const hDup = createPipelineRendererHarness(4);
    const mDup = new slimPipelineStack.MobilePipeline({ game: hDup.game });
    mDup.boot();
    const afterFirstBoot = hDup.uniformCalls.length;
    mDup.boot();
    expect(hDup.uniformCalls.length).toBe(afterFirstBoot);

    // Slim Fix #4: destroy() cleans all 4 matrices, shaders, VBO, listeners, nulls fields, and is idempotent
    const m1 = mDup._tempMatrix1!;
    const m2 = mDup._tempMatrix2!;
    const m3 = mDup._tempMatrix3!;
    const cm = mDup.calcMatrix!;
    expect(mDup.destroy()).toBe(mDup);
    expect(m1.matrix).toBeNull();
    expect(m2.matrix).toBeNull();
    expect(m3.matrix).toBeNull();
    expect(cm.matrix).toBeNull();
    expect(mDup._tempMatrix1).toBeNull();
    expect(mDup._tempMatrix2).toBeNull();
    expect(mDup._tempMatrix3).toBeNull();
    expect(mDup.calcMatrix).toBeNull();
    expect(mDup.tempTriangle).toBeNull();
    expect(mDup.polygonCache).toBeNull();
    expect(hDup.deletedBuffers).toHaveLength(1);
    expect(hDup.deletedPrograms).toHaveLength(1);
    expect(hDup.rendererListeners).toHaveLength(0);
    expect(mDup.destroy()).toBe(mDup);
    expect(hDup.deletedBuffers).toHaveLength(1);
    expect(hDup.deletedPrograms).toHaveLength(1);

    // Slim Fix #5: re-entrant destroy() inside Events.DESTROY + throw isolation during MobilePipeline.destroy()
    const hReDes = createPipelineRendererHarness(4);
    const mReDes = new slimPipelineStack.MobilePipeline({ game: hReDes.game });
    mReDes.boot();
    let destroyEvents = 0;
    mReDes.on('pipelinedestroy', () => {
      destroyEvents += 1;
      expect(mReDes.destroy()).toBe(mReDes);
      throw new Error('mobile-destroy-listener-boom');
    });
    expect(() => mReDes.destroy()).toThrow('mobile-destroy-listener-boom');
    expect(destroyEvents).toBe(1);
    expect(mReDes._destroyed).toBe(true);
    expect(mReDes._tempMatrix1).toBeNull();
    expect(mReDes.calcMatrix).toBeNull();
    expect(hReDes.deletedBuffers).toHaveLength(1);
    expect(hReDes.deletedPrograms).toHaveLength(1);
    expect(hReDes.rendererListeners).toHaveLength(0);
    expect(mReDes.destroy()).toBe(mReDes);
  });
});

describe('Vite slim-vs-full wiring & hygiene for all 4 W212 modules', () => {
  it('wires all 4 modules in both build and optimizeDeps for slim mode and leaves full mode untouched', async () => {
    const targets: ReadonlyArray<{
      readonly constPath: string;
      readonly bareSpec: string;
      readonly noExtSpec: string;
      readonly relSpec: string;
      readonly importer: string;
    }> = [
      {
        constPath: PHASER_SLIM_WEBGL_BUFFER_WRAPPER,
        bareSpec: 'phaser/src/renderer/webgl/wrappers/WebGLBufferWrapper.js',
        noExtSpec: 'phaser/src/renderer/webgl/wrappers/WebGLBufferWrapper',
        relSpec: './wrappers/WebGLBufferWrapper',
        importer: 'node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
      },
      {
        constPath: PHASER_SLIM_WEBGL_UNIFORM_LOCATION_WRAPPER,
        bareSpec: 'phaser/src/renderer/webgl/wrappers/WebGLUniformLocationWrapper.js',
        noExtSpec: 'phaser/src/renderer/webgl/wrappers/WebGLUniformLocationWrapper',
        relSpec: './wrappers/WebGLUniformLocationWrapper',
        importer: 'node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
      },
      {
        constPath: PHASER_SLIM_WEBGL_ATTRIB_LOCATION_WRAPPER,
        bareSpec: 'phaser/src/renderer/webgl/wrappers/WebGLAttribLocationWrapper.js',
        noExtSpec: 'phaser/src/renderer/webgl/wrappers/WebGLAttribLocationWrapper',
        relSpec: './wrappers/WebGLAttribLocationWrapper',
        importer: 'node_modules/phaser/src/renderer/webgl/WebGLRenderer.js',
      },
      {
        constPath: PHASER_SLIM_MOBILE_PIPELINE,
        bareSpec: 'phaser/src/renderer/webgl/pipelines/MobilePipeline.js',
        noExtSpec: 'phaser/src/renderer/webgl/pipelines/MobilePipeline',
        relSpec: './pipelines/MobilePipeline',
        importer: 'node_modules/phaser/src/renderer/webgl/PipelineManager.js',
      },
    ];

    for (const t of targets) {
      expect(existsSync(t.constPath), t.bareSpec).toBe(true);
      const src = readFileSync(t.constPath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(/[A-Z]:\\(?:learn-data|Users)/i);
    }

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

      for (const t of targets) {
        const expected = t.constPath.replace(/\\/g, '/');
        expect(await resolveId(t.bareSpec)).toBe(expected);
        expect(await resolveId(t.noExtSpec)).toBe(expected);
        expect(await resolveId(t.relSpec, `${rootPosix}/${t.importer}`)).toBe(expected);
        expect(await resolveId(`${rootPosix}/node_modules/${t.bareSpec}`)).toBe(expected);
      }
    }

    // Full mode remains completely untouched
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    expect(
      (fullCfg.plugins ?? []).some((p) =>
        Boolean(
          p &&
            typeof p === 'object' &&
            !Array.isArray(p) &&
            'name' in p &&
            p.name === 'ashtide-phaser-slim-internals',
        ),
      ),
    ).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });

  it('bundles SlimMobilePipeline via Vite without pulling Single-frag.js or Single-vert.js', async () => {
    const loadedIds: string[] = [];
    const spyPlugin: Plugin = {
      name: 'w212-load-spy',
      load(id) {
        loadedIds.push(id.replace(/\\/g, '/'));
        return null;
      },
    };
    const built = await viteBuild({
      configFile: false,
      logLevel: 'silent',
      define: { ...PHASER_SLIM_DEFINES },
      plugins: [createPhaserSlimInternalsPlugin(CONFIG_ROOT), spyPlugin],
      build: {
        write: false,
        minify: true,
        target: 'es2022',
        lib: {
          entry: STOCK_MOBILE_PIPELINE_PATH,
          formats: ['cjs'],
        },
        rolldownOptions: {
          external: [
            /^phaser\/src\/(?!renderer\/webgl\/(?:pipelines\/MobilePipeline\.js|shaders\/(?:Multi|Single)-(?:frag|vert)\.js)$)/,
            /node_modules\/phaser\/src\/(?!renderer\/webgl\/(?:pipelines\/MobilePipeline\.js|shaders\/(?:Multi|Single)-(?:frag|vert)\.js)$)/,
          ],
        },
      },
    });
    const out = Array.isArray(built) ? built[0] : built;
    const code = (out as { output: Array<{ code?: string }> }).output[0]?.code ?? '';
    expect(code.length).toBeGreaterThan(0);
    expect(code).toContain('SINGLE_');
    expect(code).toContain('uMainSampler');
    expect(code).toContain('uResolution');
    expect(loadedIds.some((id) => id.endsWith('Single-frag.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('Single-vert.js'))).toBe(false);
  });

  it('[R232-1 P1] WebGLBufferWrapper skips gl.deleteBuffer on stale pre-loss handles via gl.isBuffer during context-restore createResource() and destroy()', () => {
    const attachIsBuffer = (h: MockBufGlHarness): Set<MockGlBufferHandle> => {
      const epochLive = new Set<MockGlBufferHandle>();
      const origCreate = h.gl.createBuffer;
      h.gl.createBuffer = function createBufferWithEpoch() {
        const buf = origCreate.call(this);
        if (buf) epochLive.add(buf);
        return buf;
      };
      const origDelete = h.gl.deleteBuffer;
      h.gl.deleteBuffer = function deleteBufferWithEpoch(buf: MockGlBufferHandle | null) {
        if (buf) epochLive.delete(buf);
        return origDelete.call(this, buf);
      };
      (h.gl as unknown as { isBuffer: (b: MockGlBufferHandle | null) => boolean }).isBuffer = (
        b: MockGlBufferHandle | null,
      ) => Boolean(b && !h.contextLost && epochLive.has(b));
      return epochLive;
    };

    // Case A: context restore -> createResource() must NOT delete stale pre-loss buffer; subsequent live destroy() deletes the restored handle
    const hA = createMockBufGl();
    const liveA = attachIsBuffer(hA);
    const wA = new SlimWebGLBufferWrapper(hA.gl, new Uint8Array(16), hA.gl.ARRAY_BUFFER, hA.gl.STATIC_DRAW);
    const staleBuf = wA.webGLBuffer;
    expect(staleBuf).not.toBeNull();
    hA.simulateContextLoss();
    liveA.clear();
    hA.simulateContextRestore();

    wA.createResource();
    expect(hA.methodCounts.deleteBuffer).toBe(0);
    expect(wA.webGLBuffer).not.toBeNull();
    expect(wA.webGLBuffer).not.toBe(staleBuf);
    wA.destroy();
    expect(hA.methodCounts.deleteBuffer).toBe(1);
    expect(hA.deleted).toEqual([hA.created[1]]);

    // Case B: context restore -> destroy() directly without createResource() must NOT delete stale pre-loss handle
    const hB = createMockBufGl();
    const liveB = attachIsBuffer(hB);
    const wB = new SlimWebGLBufferWrapper(hB.gl, new Uint8Array(16), hB.gl.ARRAY_BUFFER, hB.gl.STATIC_DRAW);
    hB.simulateContextLoss();
    liveB.clear();
    hB.simulateContextRestore();

    wB.destroy();
    expect(hB.methodCounts.deleteBuffer).toBe(0);
    expect(wB._destroyed).toBe(true);
    expect(wB.webGLBuffer).toBeNull();
    expect(wB.gl).toBeNull();
    expect(wB.initialDataOrSize).toBeNull();

    // Case C: live repeat createResource() (without context loss, isBuffer === true) still frees the previous handle
    const hC = createMockBufGl();
    attachIsBuffer(hC);
    const wC = new SlimWebGLBufferWrapper(hC.gl, new Uint8Array(16), hC.gl.ARRAY_BUFFER, hC.gl.STATIC_DRAW);
    const firstBuf = wC.webGLBuffer;
    wC.createResource();
    expect(hC.methodCounts.deleteBuffer).toBe(1);
    expect(hC.deleted).toEqual([firstBuf]);
    wC.destroy();
    expect(hC.methodCounts.deleteBuffer).toBe(2);
  });
});
