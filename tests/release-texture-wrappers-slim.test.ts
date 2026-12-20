import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build as viteBuild, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_TEXTURE_SOURCE,
  PHASER_SLIM_WEBGL_TEXTURE_WRAPPER,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface MockGlTextureHandle {
  readonly id: number;
  deleted: boolean;
  __SPECTOR_Metadata?: unknown;
}

interface TexImage2DCall {
  readonly args: readonly unknown[];
}

interface CompressedTexImage2DCall {
  readonly args: readonly unknown[];
}

interface TexParamCall {
  readonly target: number;
  readonly pname: number;
  readonly param: number;
}

interface PixelStoreCall {
  readonly pname: number;
  readonly param: unknown;
}

type GlTexMethod =
  | 'isContextLost'
  | 'createTexture'
  | 'deleteTexture'
  | 'activeTexture'
  | 'getParameter'
  | 'bindTexture'
  | 'texParameteri'
  | 'pixelStorei'
  | 'texImage2D'
  | 'compressedTexImage2D'
  | 'generateMipmap';

interface MockTexGlOptions {
  contextLost?: boolean;
  initialBinding?: MockGlTextureHandle | null;
  returnNullTexture?: boolean;
  hooks?: Partial<Record<GlTexMethod, (callCount: number, args: readonly unknown[]) => void>>;
}

interface MockTexGl {
  readonly TEXTURE0: number;
  readonly TEXTURE_2D: number;
  readonly TEXTURE_BINDING_2D: number;
  readonly TEXTURE_MIN_FILTER: number;
  readonly TEXTURE_MAG_FILTER: number;
  readonly TEXTURE_WRAP_S: number;
  readonly TEXTURE_WRAP_T: number;
  readonly UNPACK_PREMULTIPLY_ALPHA_WEBGL: number;
  readonly UNPACK_FLIP_Y_WEBGL: number;
  readonly UNSIGNED_BYTE: number;
  readonly RGBA: number;
  readonly LINEAR: number;
  readonly NEAREST: number;
  readonly CLAMP_TO_EDGE: number;
  readonly REPEAT: number;
  isContextLost(): boolean;
  createTexture(): MockGlTextureHandle | null;
  deleteTexture(tex: MockGlTextureHandle | null): void;
  activeTexture(unit: number): void;
  getParameter(pname: number): unknown;
  bindTexture(target: number, tex: MockGlTextureHandle | null): void;
  texParameteri(target: number, pname: number, param: number): void;
  pixelStorei(pname: number, param: unknown): void;
  texImage2D(...args: unknown[]): void;
  compressedTexImage2D(...args: unknown[]): void;
  generateMipmap(target: number): void;
}

interface MockTexGlHarness {
  readonly gl: MockTexGl;
  contextLost: boolean;
  boundTexture: MockGlTextureHandle | null;
  readonly created: MockGlTextureHandle[];
  readonly deleted: MockGlTextureHandle[];
  readonly texImageCalls: TexImage2DCall[];
  readonly compressedCalls: CompressedTexImage2DCall[];
  readonly texParamCalls: TexParamCall[];
  readonly pixelStoreCalls: PixelStoreCall[];
  readonly bindCalls: Array<MockGlTextureHandle | null>;
  readonly mipmapCalls: number[];
  readonly methodCounts: Record<GlTexMethod, number>;
  liveTextures(): number;
  simulateContextLoss(): void;
  simulateContextRestore(): void;
}

interface WebGLTextureWrapperInstance {
  webGLTexture: MockGlTextureHandle | null;
  isRenderTexture: boolean;
  gl: MockTexGl | null;
  mipLevel: number;
  minFilter: number;
  magFilter: number;
  wrapT: number;
  wrapS: number;
  format: number;
  pixels: unknown;
  width: number;
  height: number;
  pma: boolean;
  forceSize: boolean;
  flipY: boolean;
  __SPECTOR_Metadata: unknown;
  spectorMetadata: unknown;
  _destroyed?: boolean;
  createResource(): void;
  update(
    source: unknown,
    width: number,
    height: number,
    flipY: boolean,
    wrapS: number,
    wrapT: number,
    minFilter: number,
    magFilter: number,
    format: number,
  ): void;
  _processTexture(): void;
  destroy(): void;
}

interface WebGLTextureWrapperCtor {
  new (
    gl: MockTexGl | null,
    mipLevel: number,
    minFilter: number,
    magFilter: number,
    wrapT: number,
    wrapS: number,
    format: number,
    pixels: unknown,
    width: number,
    height: number,
    pma?: boolean | null,
    forceSize?: boolean,
    flipY?: boolean,
  ): WebGLTextureWrapperInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: Record<string, unknown>;
}

interface TextureSourceInstance {
  renderer: MockRenderer | null;
  texture: MockTexture | null;
  source: unknown;
  image: unknown;
  compressionAlgorithm: number | null;
  resolution: number;
  width: number;
  height: number;
  scaleMode: number;
  isCanvas: boolean;
  isVideo: boolean;
  isRenderTexture: boolean;
  isGLTexture: boolean;
  isPowerOf2: boolean;
  glTexture: MockGlTextureWrapperLike | null;
  flipY: boolean;
  _destroying?: boolean;
  _destroyed?: boolean;
  init(game: MockGame | null | undefined): void;
  setFilter(filterMode: number): void;
  setFlipY(value?: boolean): TextureSourceInstance;
  update(): void;
  destroy(): void;
}

interface TextureSourceCtor {
  new (
    texture: MockTexture,
    source: unknown,
    width?: number,
    height?: number,
    flipY?: boolean,
  ): TextureSourceInstance;
  readonly name: string;
  readonly length: number;
  readonly prototype: Record<string, unknown>;
}

interface MockGlTextureWrapperLike {
  readonly tag: string;
  readonly args?: readonly unknown[];
  spectorMetadata?: unknown;
  spectorSetCount?: number;
}

interface MockRenderer {
  gl: Record<string, unknown> | null;
  readonly calls: Array<{ readonly method: string; readonly args: readonly unknown[] }>;
  createCanvasTexture(image: unknown, noRepeat: boolean, flipY: boolean): MockGlTextureWrapperLike | null;
  createVideoTexture(image: unknown, noRepeat: boolean, flipY: boolean): MockGlTextureWrapperLike | null;
  createUint8ArrayTexture(data: unknown, w: number, h: number, scaleMode: number): MockGlTextureWrapperLike | null;
  createTextureFromSource(src: unknown, w: unknown, h: unknown, scaleMode: number): MockGlTextureWrapperLike | null;
  setTextureFilter(tex: unknown, filterMode: number): void;
  updateCanvasTexture(image: unknown, glTex: unknown, flipY: boolean): void;
  updateVideoTexture(image: unknown, glTex: unknown, flipY: boolean): void;
  deleteTexture(glTex: unknown): void;
}

interface MockGame {
  renderer: MockRenderer | null;
  config: { antialias: boolean };
}

interface MockTexture {
  key: string;
  manager: { game: MockGame };
}

interface LoadModuleOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Readonly<Record<string, unknown>>;
}

function loadCjsModule(
  absPath: string,
  options: LoadModuleOptions = {},
  cache = new Map<string, unknown>(),
): unknown {
  const candidates = [absPath, `${absPath}.js`, `${absPath}.cjs`, join(absPath, 'index.js')];
  const resolvedPath = candidates.find((p) => existsSync(p) && statSync(p).isFile());
  if (!resolvedPath) {
    throw new Error(`Unable to resolve CJS module: ${absPath}`);
  }
  const normalized = resolvedPath.replace(/\\/g, '/');
  if (options.overrides) {
    for (const [suffix, modExport] of Object.entries(options.overrides)) {
      if (normalized.endsWith(suffix)) {
        return modExport;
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
    Object,
    Array,
    Boolean,
    Number,
    Math,
    Uint8Array,
    Set,
    ...(options.globals ?? {}),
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

const STOCK_WEBGL_TEX_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/wrappers/WebGLTextureWrapper.js',
);
const STOCK_TEX_SOURCE_PATH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/TextureSource.js');

const StockWebGLTextureWrapper = loadCjsModule(STOCK_WEBGL_TEX_PATH) as WebGLTextureWrapperCtor;
const SlimWebGLTextureWrapper = loadCjsModule(
  PHASER_SLIM_WEBGL_TEXTURE_WRAPPER,
) as WebGLTextureWrapperCtor;

function createMockTexGl(options: MockTexGlOptions = {}): MockTexGlHarness {
  let nextId = 1;
  const liveSet = new Set<MockGlTextureHandle>();
  const created: MockGlTextureHandle[] = [];
  const deleted: MockGlTextureHandle[] = [];
  const texImageCalls: TexImage2DCall[] = [];
  const compressedCalls: CompressedTexImage2DCall[] = [];
  const texParamCalls: TexParamCall[] = [];
  const pixelStoreCalls: PixelStoreCall[] = [];
  const bindCalls: Array<MockGlTextureHandle | null> = [];
  const mipmapCalls: number[] = [];
  const methodCounts: Record<GlTexMethod, number> = {
    isContextLost: 0,
    createTexture: 0,
    deleteTexture: 0,
    activeTexture: 0,
    getParameter: 0,
    bindTexture: 0,
    texParameteri: 0,
    pixelStorei: 0,
    texImage2D: 0,
    compressedTexImage2D: 0,
    generateMipmap: 0,
  };

  const state = {
    contextLost: options.contextLost ?? false,
    boundTexture: options.initialBinding ?? null,
  };

  const track = (receiver: unknown, method: GlTexMethod, args: readonly unknown[]): number => {
    if (receiver !== gl) {
      throw new TypeError(`Illegal invocation of gl.${method}`);
    }
    const count = ++methodCounts[method];
    options.hooks?.[method]?.(count, args);
    return count;
  };

  const gl: MockTexGl = {
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9240,
    UNPACK_FLIP_Y_WEBGL: 0x9241,
    UNSIGNED_BYTE: 0x1401,
    RGBA: 0x1908,
    LINEAR: 0x2601,
    NEAREST: 0x2600,
    CLAMP_TO_EDGE: 0x812f,
    REPEAT: 0x2901,

    isContextLost() {
      track(this, 'isContextLost', []);
      return state.contextLost;
    },

    createTexture() {
      track(this, 'createTexture', []);
      if (state.contextLost || options.returnNullTexture) {
        return null;
      }
      const handle: MockGlTextureHandle = { id: nextId++, deleted: false };
      liveSet.add(handle);
      created.push(handle);
      return handle;
    },

    deleteTexture(tex: MockGlTextureHandle | null) {
      track(this, 'deleteTexture', [tex]);
      if (!state.contextLost && tex && liveSet.has(tex)) {
        tex.deleted = true;
        liveSet.delete(tex);
        deleted.push(tex);
      }
    },

    activeTexture(unit: number) {
      track(this, 'activeTexture', [unit]);
    },

    getParameter(pname: number) {
      track(this, 'getParameter', [pname]);
      if (pname === gl.TEXTURE_BINDING_2D) {
        return state.boundTexture;
      }
      return null;
    },

    bindTexture(target: number, tex: MockGlTextureHandle | null) {
      track(this, 'bindTexture', [target, tex]);
      state.boundTexture = tex;
      bindCalls.push(tex);
    },

    texParameteri(target: number, pname: number, param: number) {
      track(this, 'texParameteri', [target, pname, param]);
      texParamCalls.push({ target, pname, param });
    },

    pixelStorei(pname: number, param: unknown) {
      track(this, 'pixelStorei', [pname, param]);
      pixelStoreCalls.push({ pname, param });
    },

    texImage2D(...args: unknown[]) {
      track(this, 'texImage2D', args);
      texImageCalls.push({ args });
    },

    compressedTexImage2D(...args: unknown[]) {
      track(this, 'compressedTexImage2D', args);
      compressedCalls.push({ args });
    },

    generateMipmap(target: number) {
      track(this, 'generateMipmap', [target]);
      mipmapCalls.push(target);
    },
  };

  return {
    gl,
    get contextLost() {
      return state.contextLost;
    },
    set contextLost(value: boolean) {
      state.contextLost = value;
    },
    get boundTexture() {
      return state.boundTexture;
    },
    set boundTexture(value: MockGlTextureHandle | null) {
      state.boundTexture = value;
    },
    created,
    deleted,
    texImageCalls,
    compressedCalls,
    texParamCalls,
    pixelStoreCalls,
    bindCalls,
    mipmapCalls,
    methodCounts,
    liveTextures() {
      return liveSet.size;
    },
    simulateContextLoss() {
      state.contextLost = true;
      liveSet.clear();
    },
    simulateContextRestore() {
      state.contextLost = false;
    },
  };
}

function createMockTextureSourceEnv(options: {
  readonly globals?: Record<string, unknown>;
  readonly useSlimWebGLWrapper?: boolean;
  readonly canvasPoolRemoveHook?: (img: unknown) => void;
} = {}) {
  const removedCanvases: unknown[] = [];
  const canvasPool = {
    remove(img: unknown) {
      removedCanvases.push(img);
      options.canvasPoolRemoveHook?.(img);
    },
  };
  const sharedWrapper = loadCjsModule(
    options.useSlimWebGLWrapper ? PHASER_SLIM_WEBGL_TEXTURE_WRAPPER : STOCK_WEBGL_TEX_PATH,
    { globals: options.globals },
  ) as WebGLTextureWrapperCtor;

  const overrides: Record<string, unknown> = {
    '/display/canvas/CanvasPool.js': canvasPool,
    '/renderer/webgl/wrappers/WebGLTextureWrapper.js': sharedWrapper,
  };

  const StockTextureSource = loadCjsModule(STOCK_TEX_SOURCE_PATH, {
    globals: options.globals,
    overrides,
  }) as TextureSourceCtor;
  const SlimTextureSource = loadCjsModule(PHASER_SLIM_TEXTURE_SOURCE, {
    globals: options.globals,
    overrides,
  }) as TextureSourceCtor;

  return { StockTextureSource, SlimTextureSource, WebGLTextureWrapper: sharedWrapper, removedCanvases };
}

function createTrackedGlWrapper(tag: string, args: readonly unknown[]): MockGlTextureWrapperLike {
  let meta: unknown = undefined;
  let setCount = 0;
  return {
    tag,
    args,
    get spectorMetadata() {
      return meta;
    },
    set spectorMetadata(value: unknown) {
      setCount += 1;
      meta = value;
    },
    get spectorSetCount() {
      return setCount;
    },
  };
}

function createMockRenderer(opts: {
  readonly hasGl?: boolean;
  readonly returnNullGlTexture?: boolean;
  readonly onDeleteTexture?: (tex: unknown) => void;
} = {}): MockRenderer {
  const calls: Array<{ readonly method: string; readonly args: readonly unknown[] }> = [];
  const mk = (method: string, args: readonly unknown[]): MockGlTextureWrapperLike | null => {
    calls.push({ method, args });
    return opts.returnNullGlTexture ? null : createTrackedGlWrapper(method, args);
  };
  return {
    gl: opts.hasGl === false ? null : {},
    calls,
    createCanvasTexture(image, noRepeat, flipY) {
      return mk('createCanvasTexture', [image, noRepeat, flipY]);
    },
    createVideoTexture(image, noRepeat, flipY) {
      return mk('createVideoTexture', [image, noRepeat, flipY]);
    },
    createUint8ArrayTexture(data, w, h, scaleMode) {
      return mk('createUint8ArrayTexture', [data, w, h, scaleMode]);
    },
    createTextureFromSource(src, w, h, scaleMode) {
      return mk('createTextureFromSource', [src, w, h, scaleMode]);
    },
    setTextureFilter(tex, filterMode) {
      calls.push({ method: 'setTextureFilter', args: [tex, filterMode] });
      if (!tex) {
        throw new TypeError('Cannot read properties of null (reading webGLTexture)');
      }
    },
    updateCanvasTexture(image, glTex, flipY) {
      calls.push({ method: 'updateCanvasTexture', args: [image, glTex, flipY] });
    },
    updateVideoTexture(image, glTex, flipY) {
      calls.push({ method: 'updateVideoTexture', args: [image, glTex, flipY] });
    },
    deleteTexture(glTex) {
      calls.push({ method: 'deleteTexture', args: [glTex] });
      opts.onDeleteTexture?.(glTex);
    },
  };
}

function makeMockTexture(renderer: MockRenderer | null, antialias = true, key = 'hero'): MockTexture {
  return {
    key,
    manager: {
      game: {
        renderer,
        config: { antialias },
      },
    },
  };
}

function captureError(fn: () => void): { name: string; message: string } {
  try {
    fn();
  } catch (err) {
    expect(err && typeof err === 'object').toBe(true);
    return err as { name: string; message: string };
  }
  throw new Error('Expected function to throw');
}

describe('phaser-slim-webgl-texture-wrapper.cjs (W196)', () => {
  describe('stock-vs-slim differential parity', () => {
    it('matches constructor metadata, prototype descriptors (incl. enumerable configurable spectorMetadata), and fields', () => {
      expect(SlimWebGLTextureWrapper.name).toBe(StockWebGLTextureWrapper.name);
      expect(SlimWebGLTextureWrapper.length).toBe(StockWebGLTextureWrapper.length);
      expect(SlimWebGLTextureWrapper.prototype.constructor).toBe(SlimWebGLTextureWrapper);
      expect(
        Object.getOwnPropertyDescriptor(SlimWebGLTextureWrapper.prototype, 'constructor')?.enumerable,
      ).toBe(false);
      expect(
        (SlimWebGLTextureWrapper.prototype.update as (...a: unknown[]) => void).length,
      ).toBe(9);

      const stockMetaDesc = Object.getOwnPropertyDescriptor(
        StockWebGLTextureWrapper.prototype,
        'spectorMetadata',
      );
      const slimMetaDesc = Object.getOwnPropertyDescriptor(
        SlimWebGLTextureWrapper.prototype,
        'spectorMetadata',
      );
      expect(slimMetaDesc?.enumerable).toBe(true);
      expect(slimMetaDesc?.configurable).toBe(true);
      expect(typeof slimMetaDesc?.get).toBe('function');
      expect(typeof slimMetaDesc?.set).toBe('function');
      expect(slimMetaDesc?.enumerable).toBe(stockMetaDesc?.enumerable);
      expect(slimMetaDesc?.configurable).toBe(stockMetaDesc?.configurable);

      const sGl = createMockTexGl();
      const lGl = createMockTexGl();
      const stock = new StockWebGLTextureWrapper(
        sGl.gl, 0, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.CLAMP_TO_EDGE, sGl.gl.REPEAT,
        sGl.gl.RGBA, null, 64, 32, undefined, 0 as unknown as boolean, 1 as unknown as boolean,
      );
      const slim = new SlimWebGLTextureWrapper(
        lGl.gl, 0, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.CLAMP_TO_EDGE, lGl.gl.REPEAT,
        lGl.gl.RGBA, null, 64, 32, undefined, 0 as unknown as boolean, 1 as unknown as boolean,
      );

      for (const field of [
        'isRenderTexture', 'mipLevel', 'minFilter', 'magFilter', 'wrapT', 'wrapS',
        'format', 'pixels', 'width', 'height', 'pma', 'forceSize', 'flipY', '__SPECTOR_Metadata',
      ] as const) {
        expect(slim[field], field).toEqual(stock[field]);
      }
      expect(slim.pma).toBe(true);
      expect(slim.forceSize).toBe(false);
      expect(slim.flipY).toBe(true);

      // Explicit pma=false and pma=null semantics
      const pmaFalse = new SlimWebGLTextureWrapper(
        lGl.gl, 0, lGl.gl.NEAREST, lGl.gl.NEAREST, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
        lGl.gl.RGBA, null, 16, 16, false, true, false,
      );
      expect(pmaFalse.pma).toBe(false);
      expect(pmaFalse.forceSize).toBe(true);
      const pmaNull = new SlimWebGLTextureWrapper(
        lGl.gl, 0, lGl.gl.NEAREST, lGl.gl.NEAREST, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
        lGl.gl.RGBA, null, 16, 16, null, false, false,
      );
      expect(pmaNull.pma).toBe(true);
    });

    it('matches all 4 _processTexture upload paths (null, compressed, Uint8Array, Canvas/Image with forceSize), POT mipmaps, and currentTexture restore', () => {
      const prevBound: MockGlTextureHandle = { id: 999, deleted: false };

      // 1. pixels == null (POT 64x64 -> generateMipmap; NPOT 100x50 -> no mipmap)
      for (const [w, h, expectMip] of [[64, 64, 1], [100, 50, 0]] as const) {
        const sGl = createMockTexGl({ initialBinding: prevBound });
        const lGl = createMockTexGl({ initialBinding: prevBound });
        new StockWebGLTextureWrapper(
          sGl.gl, 0, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.CLAMP_TO_EDGE, sGl.gl.CLAMP_TO_EDGE,
          sGl.gl.RGBA, null, w, h, true, false, false,
        );
        new SlimWebGLTextureWrapper(
          lGl.gl, 0, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
          lGl.gl.RGBA, null, w, h, true, false, false,
        );
        expect(lGl.texImageCalls).toEqual(sGl.texImageCalls);
        expect(lGl.texParamCalls).toEqual(sGl.texParamCalls);
        expect(lGl.pixelStoreCalls).toEqual(sGl.pixelStoreCalls);
        expect(lGl.mipmapCalls.length).toBe(expectMip);
        expect(lGl.mipmapCalls).toEqual(sGl.mipmapCalls);
        expect(lGl.boundTexture).toBe(prevBound);
        expect(sGl.boundTexture).toBe(prevBound);
      }

      // 2. pixels.compressed (multi-mipmap + generateMipmap true & false)
      for (const genMip of [false, true]) {
        const mip0 = new Uint8Array([1, 2, 3, 4]);
        const mip1 = new Uint8Array([5, 6]);
        const compressed = {
          compressed: true,
          internalFormat: 0x83f3,
          width: 32,
          height: 32,
          generateMipmap: genMip,
          mipmaps: [
            { width: 32, height: 32, data: mip0 },
            { width: 16, height: 16, data: mip1 },
          ],
        };
        const sGl = createMockTexGl();
        const lGl = createMockTexGl();
        new StockWebGLTextureWrapper(
          sGl.gl, 0, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.CLAMP_TO_EDGE, sGl.gl.CLAMP_TO_EDGE,
          sGl.gl.RGBA, compressed, 32, 32,
        );
        new SlimWebGLTextureWrapper(
          lGl.gl, 0, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
          lGl.gl.RGBA, compressed, 32, 32,
        );
        expect(lGl.compressedCalls).toEqual(sGl.compressedCalls);
        expect(lGl.compressedCalls).toHaveLength(2);
        expect(lGl.mipmapCalls).toEqual(sGl.mipmapCalls);
        expect(lGl.mipmapCalls.length).toBe(genMip ? 1 : 0);
        expect(lGl.boundTexture).toBeNull();
      }

      // 3. pixels instanceof Uint8Array (POT & NPOT)
      const data = new Uint8Array([255, 0, 128, 255]);
      const sGlU8 = createMockTexGl({ initialBinding: prevBound });
      const lGlU8 = createMockTexGl({ initialBinding: prevBound });
      new StockWebGLTextureWrapper(
        sGlU8.gl, 0, sGlU8.gl.NEAREST, sGlU8.gl.NEAREST, sGlU8.gl.REPEAT, sGlU8.gl.REPEAT,
        sGlU8.gl.RGBA, data, 1, 1,
      );
      new SlimWebGLTextureWrapper(
        lGlU8.gl, 0, lGlU8.gl.NEAREST, lGlU8.gl.NEAREST, lGlU8.gl.REPEAT, lGlU8.gl.REPEAT,
        lGlU8.gl.RGBA, data, 1, 1,
      );
      expect(lGlU8.texImageCalls).toEqual(sGlU8.texImageCalls);
      expect(lGlU8.mipmapCalls).toEqual(sGlU8.mipmapCalls);
      expect(lGlU8.mipmapCalls).toHaveLength(1);
      expect(lGlU8.boundTexture).toBe(prevBound);

      // 4. HTMLCanvas/HTMLImage source with forceSize=false (uses pixels.width/height for POT) vs forceSize=true (uses wrapper width/height)
      const imgPot = { width: 32, height: 32 };
      for (const forceSize of [false, true]) {
        const sGlImg = createMockTexGl({ initialBinding: prevBound });
        const lGlImg = createMockTexGl({ initialBinding: prevBound });
        new StockWebGLTextureWrapper(
          sGlImg.gl, 0, sGlImg.gl.LINEAR, sGlImg.gl.LINEAR, sGlImg.gl.CLAMP_TO_EDGE, sGlImg.gl.CLAMP_TO_EDGE,
          sGlImg.gl.RGBA, imgPot, 100, 50, true, forceSize, true,
        );
        new SlimWebGLTextureWrapper(
          lGlImg.gl, 0, lGlImg.gl.LINEAR, lGlImg.gl.LINEAR, lGlImg.gl.CLAMP_TO_EDGE, lGlImg.gl.CLAMP_TO_EDGE,
          lGlImg.gl.RGBA, imgPot, 100, 50, true, forceSize, true,
        );
        expect(lGlImg.texImageCalls).toEqual(sGlImg.texImageCalls);
        expect(lGlImg.mipmapCalls).toEqual(sGlImg.mipmapCalls);
        // forceSize=false uses pixels 32x32 (POT -> mipmap); forceSize=true uses 100x50 (NPOT -> no mipmap)
        expect(lGlImg.mipmapCalls.length).toBe(forceSize ? 0 : 1);
        expect(lGlImg.boundTexture).toBe(prevBound);
      }
    });

    it('matches borrowed WebGLTextureWrapper sharing, update(), and spectorMetadata live semantics', () => {
      const harness = createMockTexGl();
      const base = new SlimWebGLTextureWrapper(
        harness.gl, 0, harness.gl.LINEAR, harness.gl.LINEAR, harness.gl.CLAMP_TO_EDGE,
        harness.gl.CLAMP_TO_EDGE, harness.gl.RGBA, { width: 16, height: 16 }, 16, 16,
      );
      const borrowed = new SlimWebGLTextureWrapper(
        harness.gl, 0, harness.gl.LINEAR, harness.gl.LINEAR, harness.gl.CLAMP_TO_EDGE,
        harness.gl.CLAMP_TO_EDGE, harness.gl.RGBA, base, 16, 16,
      );
      expect(borrowed.webGLTexture).toBe(base.webGLTexture);
      expect(harness.created).toHaveLength(1);
      expect(harness.liveTextures()).toBe(1);

      // Even if pixels is overwritten after borrowing, destroying borrowed MUST NOT delete base's GPU texture
      borrowed.pixels = { width: 16, height: 16 };
      borrowed.destroy();
      expect(harness.liveTextures()).toBe(1);
      expect(harness.deleted).toHaveLength(0);
      expect(borrowed.pixels).toBeNull();
      expect(borrowed.webGLTexture).toBeNull();
      expect(borrowed.gl).toBeNull();

      // spectorMetadata propagates to webGLTexture when live
      const meta = { textureKey: 'ui-atlas' };
      base.spectorMetadata = meta;
      expect(base.spectorMetadata).toBe(meta);
      expect(base.webGLTexture?.__SPECTOR_Metadata).toBe(meta);

      // update() skips 0 dimensions without mutating, uploads non-zero dimensions
      const prevCalls = harness.texImageCalls.length;
      base.update({ width: 0, height: 0 }, 0, 16, true, harness.gl.REPEAT, harness.gl.REPEAT, harness.gl.NEAREST, harness.gl.NEAREST, harness.gl.RGBA);
      expect(harness.texImageCalls.length).toBe(prevCalls);
      expect(base.width).toBe(16);

      const newCanvas = { width: 32, height: 32 };
      base.update(newCanvas, 32, 32, true, harness.gl.REPEAT, harness.gl.REPEAT, harness.gl.NEAREST, harness.gl.NEAREST, harness.gl.RGBA);
      expect(harness.texImageCalls.length).toBe(prevCalls + 1);
      expect(base.pixels).toBe(newCanvas);
      expect(base.width).toBe(32);
      expect(base.flipY).toBe(true);

      base.destroy();
      expect(harness.liveTextures()).toBe(0);

      // [R202-4 P2] Owned wrapper whose update(otherWrapper, ...) mutates pixels (via upload throw OR transient context loss)
      // MUST STILL delete its owned GPU texture on destroy()
      let rejectWrapperUpload = false;
      const ownedHarness = createMockTexGl({
        hooks: {
          texImage2D() {
            if (rejectWrapperUpload) {
              throw new TypeError('Invalid TexImageSource');
            }
          },
        },
      });
      const owned = new SlimWebGLTextureWrapper(
        ownedHarness.gl, 0, ownedHarness.gl.LINEAR, ownedHarness.gl.LINEAR,
        ownedHarness.gl.CLAMP_TO_EDGE, ownedHarness.gl.CLAMP_TO_EDGE, ownedHarness.gl.RGBA,
        null, 4, 4,
      );
      const otherWrapper = new SlimWebGLTextureWrapper(
        ownedHarness.gl, 0, ownedHarness.gl.LINEAR, ownedHarness.gl.LINEAR,
        ownedHarness.gl.CLAMP_TO_EDGE, ownedHarness.gl.CLAMP_TO_EDGE, ownedHarness.gl.RGBA,
        null, 4, 4,
      );
      expect(ownedHarness.liveTextures()).toBe(2);
      rejectWrapperUpload = true;
      expect(() =>
        owned.update(
          otherWrapper, 4, 4, false, ownedHarness.gl.CLAMP_TO_EDGE, ownedHarness.gl.CLAMP_TO_EDGE,
          ownedHarness.gl.LINEAR, ownedHarness.gl.LINEAR, ownedHarness.gl.RGBA,
        ),
      ).toThrow('Invalid TexImageSource');
      expect(owned.pixels).toBe(otherWrapper);
      expect(owned.webGLTexture).toBe(ownedHarness.created[0]);
      owned.destroy();
      expect(ownedHarness.deleted).toEqual([ownedHarness.created[0]]);
      expect(ownedHarness.liveTextures()).toBe(1);
      otherWrapper.destroy();
      expect(ownedHarness.liveTextures()).toBe(0);
    });
  });

  describe('real upstream Phaser 3.90 leak & crash fixes', () => {
    it('fixes stock destroy() early-return leak when webGLTexture === null (context-lost teardown)', () => {
      const fakeCanvas = { width: 256, height: 256 };
      const sGl = createMockTexGl({ contextLost: true });
      const lGl = createMockTexGl({ contextLost: true });

      const stock = new StockWebGLTextureWrapper(
        sGl.gl, 0, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.CLAMP_TO_EDGE, sGl.gl.CLAMP_TO_EDGE,
        sGl.gl.RGBA, fakeCanvas, 256, 256,
      );
      const slim = new SlimWebGLTextureWrapper(
        lGl.gl, 0, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
        lGl.gl.RGBA, fakeCanvas, 256, 256,
      );

      expect(stock.webGLTexture).toBeNull();
      expect(slim.webGLTexture).toBeNull();

      stock.destroy();
      slim.destroy();

      // Proof of real upstream Phaser 3.90 bug: stock leaks pixels AND gl reference!
      expect(stock.pixels).toBe(fakeCanvas);
      expect(stock.gl).toBe(sGl.gl);

      // Slim clears all references and marks _destroyed = true
      expect(slim.pixels).toBeNull();
      expect(slim.webGLTexture).toBeNull();
      expect(slim.gl).toBeNull();
      expect(slim._destroyed).toBe(true);
    });

    it('fixes stock crash on null gl.createTexture(), duplicate createResource() GPU leak, and _processTexture() throw GPU leak + binding corruption', () => {
      // 1. gl.createTexture() returns null (OOM / context lost race)
      const sNull = createMockTexGl({ returnNullTexture: true });
      const lNull = createMockTexGl({ returnNullTexture: true });
      expect(
        captureError(
          () =>
            new StockWebGLTextureWrapper(
              sNull.gl, 0, sNull.gl.LINEAR, sNull.gl.LINEAR, sNull.gl.CLAMP_TO_EDGE, sNull.gl.CLAMP_TO_EDGE,
              sNull.gl.RGBA, null, 32, 32,
            ),
        ).name,
      ).toBe('TypeError');

      const slimNull = new SlimWebGLTextureWrapper(
        lNull.gl, 0, lNull.gl.LINEAR, lNull.gl.LINEAR, lNull.gl.CLAMP_TO_EDGE, lNull.gl.CLAMP_TO_EDGE,
        lNull.gl.RGBA, null, 32, 32,
      );
      expect(slimNull.webGLTexture).toBeNull();
      expect(lNull.texImageCalls).toHaveLength(0);

      // 2. Duplicate createResource() on live wrapper
      const sDup = createMockTexGl();
      const lDup = createMockTexGl();
      const stockDup = new StockWebGLTextureWrapper(
        sDup.gl, 0, sDup.gl.LINEAR, sDup.gl.LINEAR, sDup.gl.CLAMP_TO_EDGE, sDup.gl.CLAMP_TO_EDGE,
        sDup.gl.RGBA, null, 32, 32,
      );
      const slimDup = new SlimWebGLTextureWrapper(
        lDup.gl, 0, lDup.gl.LINEAR, lDup.gl.LINEAR, lDup.gl.CLAMP_TO_EDGE, lDup.gl.CLAMP_TO_EDGE,
        lDup.gl.RGBA, null, 32, 32,
      );
      stockDup.createResource();
      slimDup.createResource();
      // Stock leaks first GPU texture (2 live); slim deletes prior owned texture first (1 live)
      expect(sDup.liveTextures()).toBe(2);
      expect(lDup.liveTextures()).toBe(1);
      expect(lDup.deleted).toHaveLength(1);
      expect(slimDup.webGLTexture).toBe(lDup.created[1]);

      // 3. _processTexture() throws during texImage2D: stock leaks GPU texture AND corrupts TEXTURE_BINDING_2D
      const prevBound: MockGlTextureHandle = { id: 777, deleted: false };
      const sThrow = createMockTexGl({
        initialBinding: prevBound,
        hooks: {
          texImage2D() {
            throw new Error('GL_OUT_OF_MEMORY');
          },
        },
      });
      const lThrow = createMockTexGl({
        initialBinding: prevBound,
        hooks: {
          texImage2D() {
            throw new Error('GL_OUT_OF_MEMORY');
          },
        },
      });

      expect(
        () =>
          new StockWebGLTextureWrapper(
            sThrow.gl, 0, sThrow.gl.LINEAR, sThrow.gl.LINEAR, sThrow.gl.CLAMP_TO_EDGE, sThrow.gl.CLAMP_TO_EDGE,
            sThrow.gl.RGBA, null, 32, 32,
          ),
      ).toThrow('GL_OUT_OF_MEMORY');
      expect(sThrow.liveTextures()).toBe(1); // Stock leaked the texture!
      expect(sThrow.boundTexture).not.toBe(prevBound); // Stock left binding corrupted!

      const slimThrow = new SlimWebGLTextureWrapper(
        createMockTexGl({ contextLost: true }).gl, 0, lThrow.gl.LINEAR, lThrow.gl.LINEAR,
        lThrow.gl.CLAMP_TO_EDGE, lThrow.gl.CLAMP_TO_EDGE, lThrow.gl.RGBA, null, 32, 32,
      );
      slimThrow.gl = lThrow.gl;
      const err = captureError(() => slimThrow.createResource());
      expect(err.message).toBe('GL_OUT_OF_MEMORY');
      expect(lThrow.liveTextures()).toBe(0); // Slim deleted the failed texture!
      expect(slimThrow.webGLTexture).toBeNull();
      expect(lThrow.boundTexture).toBe(prevBound); // Slim restored TEXTURE_BINDING_2D in finally!

      // 4. Primary upload error is never masked even if bindTexture restore throws in finally
      const lMask = createMockTexGl({
        initialBinding: prevBound,
        hooks: {
          texImage2D() {
            throw new Error('PRIMARY_UPLOAD_ERR');
          },
          bindTexture(count) {
            if (count === 2) {
              throw new Error('SECONDARY_RESTORE_ERR');
            }
          },
        },
      });
      const maskErr = captureError(
        () =>
          new SlimWebGLTextureWrapper(
            lMask.gl, 0, lMask.gl.LINEAR, lMask.gl.LINEAR, lMask.gl.CLAMP_TO_EDGE, lMask.gl.CLAMP_TO_EDGE,
            lMask.gl.RGBA, null, 16, 16,
          ),
      );
      expect(maskErr.message).toBe('PRIMARY_UPLOAD_ERR');
      expect(lMask.liveTextures()).toBe(0);
    });

    it('fixes stock post-destroy spectorMetadata & update() crashes, guards repeat/re-entrant destroy(), and blocks post-destroy createResource()', () => {
      const sGl = createMockTexGl();
      const lGl = createMockTexGl();
      const stock = new StockWebGLTextureWrapper(
        sGl.gl, 0, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.CLAMP_TO_EDGE, sGl.gl.CLAMP_TO_EDGE,
        sGl.gl.RGBA, { width: 16, height: 16 }, 16, 16,
      );
      const slim = new SlimWebGLTextureWrapper(
        lGl.gl, 0, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE,
        lGl.gl.RGBA, { width: 16, height: 16 }, 16, 16,
      );

      stock.destroy();
      slim.destroy();

      // Stock crashes on post-destroy spectorMetadata & update()
      expect(
        captureError(() => {
          stock.spectorMetadata = { textureKey: 'dead' };
        }).name,
      ).toBe('TypeError');
      expect(
        captureError(() =>
          stock.update({ width: 8, height: 8 }, 8, 8, false, sGl.gl.CLAMP_TO_EDGE, sGl.gl.CLAMP_TO_EDGE, sGl.gl.LINEAR, sGl.gl.LINEAR, sGl.gl.RGBA),
        ).name,
      ).toBe('TypeError');

      // Slim handles post-destroy spectorMetadata, update(), createResource(), repeat destroy() safely
      expect(() => {
        slim.spectorMetadata = { textureKey: 'dead' };
      }).not.toThrow();
      expect(slim.spectorMetadata).toEqual({ textureKey: 'dead' });
      expect(() =>
        slim.update({ width: 8, height: 8 }, 8, 8, false, lGl.gl.CLAMP_TO_EDGE, lGl.gl.CLAMP_TO_EDGE, lGl.gl.LINEAR, lGl.gl.LINEAR, lGl.gl.RGBA),
      ).not.toThrow();
      expect(slim.pixels).toBeNull();
      expect(() => slim.createResource()).not.toThrow();
      expect(slim.webGLTexture).toBeNull();
      expect(lGl.liveTextures()).toBe(0);
      expect(() => slim.destroy()).not.toThrow();

      // Null webGLTexture with live context: stock crashes on spectorMetadata setter; slim does not
      const sLiveNull = createMockTexGl({ contextLost: true });
      const stockNullTex = new StockWebGLTextureWrapper(
        sLiveNull.gl, 0, sLiveNull.gl.LINEAR, sLiveNull.gl.LINEAR, sLiveNull.gl.CLAMP_TO_EDGE, sLiveNull.gl.CLAMP_TO_EDGE,
        sLiveNull.gl.RGBA, null, 16, 16,
      );
      sLiveNull.simulateContextRestore();
      expect(
        captureError(() => {
          stockNullTex.spectorMetadata = { key: 'x' };
        }).name,
      ).toBe('TypeError');

      const lLiveNull = createMockTexGl({ contextLost: true });
      const slimNullTex = new SlimWebGLTextureWrapper(
        lLiveNull.gl, 0, lLiveNull.gl.LINEAR, lLiveNull.gl.LINEAR, lLiveNull.gl.CLAMP_TO_EDGE, lLiveNull.gl.CLAMP_TO_EDGE,
        lLiveNull.gl.RGBA, null, 16, 16,
      );
      lLiveNull.simulateContextRestore();
      expect(() => {
        slimNullTex.spectorMetadata = { key: 'x' };
      }).not.toThrow();

      // Re-entrant destroy() inside gl.deleteTexture does not double-delete or recurse
      let wrapperRef: WebGLTextureWrapperInstance | null = null;
      const reentrantGl = createMockTexGl({
        hooks: {
          deleteTexture() {
            wrapperRef?.destroy();
          },
        },
      });
      wrapperRef = new SlimWebGLTextureWrapper(
        reentrantGl.gl, 0, reentrantGl.gl.LINEAR, reentrantGl.gl.LINEAR,
        reentrantGl.gl.CLAMP_TO_EDGE, reentrantGl.gl.CLAMP_TO_EDGE, reentrantGl.gl.RGBA, null, 16, 16,
      );
      wrapperRef.destroy();
      expect(reentrantGl.methodCounts.deleteTexture).toBe(1);
      expect(reentrantGl.liveTextures()).toBe(0);

      // Re-entrant destroy() inside gl.createTexture() cleans up returned texture handle (0 leaks)
      let createRef: WebGLTextureWrapperInstance | null = null;
      const createHookGl = createMockTexGl({
        hooks: {
          createTexture() {
            createRef?.destroy();
          },
        },
      });
      createRef = new SlimWebGLTextureWrapper(
        createMockTexGl({ contextLost: true }).gl, 0, createHookGl.gl.LINEAR, createHookGl.gl.LINEAR,
        createHookGl.gl.CLAMP_TO_EDGE, createHookGl.gl.CLAMP_TO_EDGE, createHookGl.gl.RGBA, null, 16, 16,
      );
      createRef.gl = createHookGl.gl;
      createRef.createResource();
      expect(createRef._destroyed).toBe(true);
      expect(createRef.webGLTexture).toBeNull();
      expect(createHookGl.liveTextures()).toBe(0);

      // Throwing gl.deleteTexture() during destroy() still clears all refs & marks _destroyed = true
      const throwDestroyGl = createMockTexGl({
        hooks: {
          deleteTexture() {
            throw new Error('DELETE_GPU_ERR');
          },
        },
      });
      const throwWrapper = new SlimWebGLTextureWrapper(
        throwDestroyGl.gl, 0, throwDestroyGl.gl.LINEAR, throwDestroyGl.gl.LINEAR,
        throwDestroyGl.gl.CLAMP_TO_EDGE, throwDestroyGl.gl.CLAMP_TO_EDGE, throwDestroyGl.gl.RGBA,
        { width: 8, height: 8 }, 8, 8,
      );
      expect(captureError(() => throwWrapper.destroy()).message).toBe('DELETE_GPU_ERR');
      expect(throwWrapper.pixels).toBeNull();
      expect(throwWrapper.webGLTexture).toBeNull();
      expect(throwWrapper.gl).toBeNull();
      expect(throwWrapper._destroyed).toBe(true);
      // Repeat destroy() is a strict no-op
      expect(() => throwWrapper.destroy()).not.toThrow();
      expect(throwDestroyGl.methodCounts.deleteTexture).toBe(1);
    });
  });
});

describe('phaser-slim-texture-source.cjs (W196)', () => {
  class FakeCanvas {
    width: number;
    height: number;
    constructor(w = 64, h = 64) {
      this.width = w;
      this.height = h;
    }
  }

  class FakeVideo {
    videoWidth: number;
    videoHeight: number;
    constructor(w = 320, h = 180) {
      this.videoWidth = w;
      this.videoHeight = h;
    }
  }

  const domGlobals = {
    HTMLCanvasElement: FakeCanvas,
    HTMLVideoElement: FakeVideo,
    window: { HTMLVideoElement: FakeVideo },
  };

  describe('stock-vs-slim differential parity', () => {
    it('matches constructor metadata, all 7 WebGL source paths, Canvas2D RenderTexture path, setFilter, setFlipY, and update', () => {
      const env = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
      expect(env.SlimTextureSource.name).toBe(env.StockTextureSource.name);
      expect(env.SlimTextureSource.length).toBe(env.StockTextureSource.length);
      expect(env.SlimTextureSource.prototype.constructor).toBe(env.SlimTextureSource);
      expect(
        Object.getOwnPropertyDescriptor(env.SlimTextureSource.prototype, 'constructor')?.enumerable,
      ).toBe(false);
      expect((env.SlimTextureSource.prototype.setFlipY as (v?: boolean) => unknown).length).toBe(1);

      const glHarness = createMockTexGl();
      const glWrapper = new env.WebGLTextureWrapper(
        glHarness.gl, 0, glHarness.gl.LINEAR, glHarness.gl.LINEAR,
        glHarness.gl.CLAMP_TO_EDGE, glHarness.gl.CLAMP_TO_EDGE, glHarness.gl.RGBA, null, 16, 16,
      );

      const sources: ReadonlyArray<{
        readonly label: string;
        readonly src: unknown;
        readonly w?: number;
        readonly h?: number;
        readonly flipY?: boolean;
        readonly antialias?: boolean;
        readonly hasGl?: boolean;
      }> = [
        { label: 'canvas', src: new FakeCanvas(64, 64), flipY: true },
        { label: 'video', src: new FakeVideo(320, 180), flipY: false },
        { label: 'RenderTexture WebGL', src: { type: 'RenderTexture', width: 128, height: 64 } },
        { label: 'DynamicTexture Canvas2D', src: { type: 'DynamicTexture', width: 64, height: 64, canvas: { id: 'rt-c' } }, hasGl: false },
        { label: 'WebGLTextureWrapper', src: glWrapper, w: 16, h: 16 },
        { label: 'compressed', src: { compressed: true, format: 0x83f3, width: 32, height: 32 } },
        { label: 'Uint8Array', src: new Uint8Array(16), w: 2, h: 2 },
        { label: 'HTMLImage antialias=false', src: { naturalWidth: 48, naturalHeight: 24 }, antialias: false },
      ];

      for (const tc of sources) {
        const sRen = createMockRenderer({ hasGl: tc.hasGl ?? true });
        const lRen = createMockRenderer({ hasGl: tc.hasGl ?? true });
        const sTex = makeMockTexture(sRen, tc.antialias ?? true, tc.label);
        const lTex = makeMockTexture(lRen, tc.antialias ?? true, tc.label);

        const stock = new env.StockTextureSource(sTex, tc.src, tc.w, tc.h, tc.flipY);
        const slim = new env.SlimTextureSource(lTex, tc.src, tc.w, tc.h, tc.flipY);

        for (const field of [
          'source', 'image', 'compressionAlgorithm', 'resolution', 'width', 'height',
          'scaleMode', 'isCanvas', 'isVideo', 'isRenderTexture', 'isGLTexture', 'isPowerOf2', 'flipY',
        ] as const) {
          expect(slim[field], `${tc.label}.${field}`).toEqual(stock[field]);
        }
        expect(lRen.calls.map((c) => c.method), `${tc.label} renderer calls`).toEqual(
          sRen.calls.map((c) => c.method),
        );
        if (tc.label === 'WebGLTextureWrapper') {
          expect(slim.glTexture).toBe(glWrapper);
        }
      }

      // setFlipY + update parity on canvas and video
      for (const [src, expectedMethod] of [
        [new FakeCanvas(32, 32), 'updateCanvasTexture'],
        [new FakeVideo(100, 50), 'updateVideoTexture'],
      ] as const) {
        const ren = createMockRenderer({ hasGl: true });
        const ts = new env.SlimTextureSource(makeMockTexture(ren), src);
        expect(ts.flipY).toBe(false);
        expect(ts.setFlipY()).toBe(ts); // default undefined -> true
        expect(ts.flipY).toBe(true);
        expect(ren.calls.at(-1)?.method).toBe(expectedMethod);
        expect(ren.calls.at(-1)?.args).toEqual([src, ts.glTexture, true]);
        const countAfterFlip = ren.calls.length;
        ts.setFlipY(true); // unchanged -> no-op
        expect(ren.calls.length).toBe(countAfterFlip);
      }
    });

    it('constructs safely in Node/VM environments without HTMLCanvasElement, window, or HTMLVideoElement', () => {
      const env = createMockTextureSourceEnv({ globals: {}, useSlimWebGLWrapper: true });
      const ren = createMockRenderer({ hasGl: false });
      const img = { naturalWidth: 32, naturalHeight: 32 };

      // Stock crashes in Node/VM because HTMLCanvasElement & window are undefined
      expect(captureError(() => new env.StockTextureSource(makeMockTexture(ren), img)).name).toBe(
        'ReferenceError',
      );

      // Slim handles missing browser globals cleanly
      const slim = new env.SlimTextureSource(makeMockTexture(ren), img);
      expect(slim.isCanvas).toBe(false);
      expect(slim.isVideo).toBe(false);
      expect(slim.width).toBe(32);
      expect(slim.height).toBe(32);
      expect(slim.isPowerOf2).toBe(true);
    });
  });

  describe('real upstream Phaser 3.90 leak & crash fixes', () => {
    it('fixes stock typeof WEBGL_DEBUG bug (0 debug allocations when undeclared or false; sets when true)', () => {
      // 1. WEBGL_DEBUG undeclared
      const envUndef = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
      const sRen = createMockRenderer({ hasGl: true });
      const lRen = createMockRenderer({ hasGl: true });
      const stock = new envUndef.StockTextureSource(makeMockTexture(sRen, true, 'boot-logo'), new FakeCanvas(32, 32));
      const slim = new envUndef.SlimTextureSource(makeMockTexture(lRen, true, 'boot-logo'), new FakeCanvas(32, 32));

      // Stock bug: `typeof WEBGL_DEBUG` is `'undefined'` (truthy!) -> allocates `{ textureKey }` on EVERY texture!
      expect(stock.glTexture?.spectorSetCount).toBe(1);
      expect(stock.glTexture?.spectorMetadata).toEqual({ textureKey: 'boot-logo' });

      // Slim: 0 spectorMetadata allocations!
      expect(slim.glTexture?.spectorSetCount).toBe(0);
      expect(slim.glTexture?.spectorMetadata).toBeUndefined();

      // 2. WEBGL_DEBUG = false -> 0 allocations
      const envFalse = createMockTextureSourceEnv({
        globals: { ...domGlobals, WEBGL_DEBUG: false },
        useSlimWebGLWrapper: true,
      });
      const renFalse = createMockRenderer({ hasGl: true });
      const slimFalse = new envFalse.SlimTextureSource(makeMockTexture(renFalse, true, 'k'), new FakeCanvas(16, 16));
      expect(slimFalse.glTexture?.spectorSetCount).toBe(0);

      // 3. WEBGL_DEBUG = true -> sets spectorMetadata when glTexture is non-null, and does not crash when glTexture is null
      const envTrue = createMockTextureSourceEnv({
        globals: { ...domGlobals, WEBGL_DEBUG: true },
        useSlimWebGLWrapper: true,
      });
      const renTrue = createMockRenderer({ hasGl: true });
      const slimTrue = new envTrue.SlimTextureSource(makeMockTexture(renTrue, true, 'dbg-tex'), new FakeCanvas(16, 16));
      expect(slimTrue.glTexture?.spectorSetCount).toBe(1);
      expect(slimTrue.glTexture?.spectorMetadata).toEqual({ textureKey: 'dbg-tex' });

      const renNullTex = createMockRenderer({ hasGl: true, returnNullGlTexture: true });
      expect(
        () => new envTrue.SlimTextureSource(makeMockTexture(renNullTex, true, 'null-tex'), new FakeCanvas(16, 16)),
      ).not.toThrow();
    });

    it('hardens destroy(): always recycles CanvasPool + nulls all refs even when deleteTexture throws, rethrows first error, and makes repeat/re-entrant destroy() a no-op', () => {
      // 1. deleteTexture throws -> stock skips CanvasPool.remove & leaks refs; slim recycles + nulls + rethrows
      const stockEnv = createMockTextureSourceEnv({ globals: domGlobals });
      const stockCanvas = new FakeCanvas(64, 64);
      const stockRen = createMockRenderer({
        hasGl: true,
        onDeleteTexture() {
          throw new Error('DELETE_TEX_FAIL');
        },
      });
      const stock = new stockEnv.StockTextureSource(makeMockTexture(stockRen), stockCanvas);
      expect(() => stock.destroy()).toThrow('DELETE_TEX_FAIL');
      expect(stockEnv.removedCanvases).toHaveLength(0); // Stock leaked CanvasPool!
      expect(stock.renderer).toBe(stockRen); // Stock leaked all refs!
      expect(stock.image).toBe(stockCanvas);

      const slimEnv = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
      const slimCanvas = new FakeCanvas(64, 64);
      const slimRen = createMockRenderer({
        hasGl: true,
        onDeleteTexture() {
          throw new Error('DELETE_TEX_FAIL');
        },
      });
      const slim = new slimEnv.SlimTextureSource(makeMockTexture(slimRen), slimCanvas);
      const err1 = captureError(() => slim.destroy());
      expect(err1.message).toBe('DELETE_TEX_FAIL');
      expect(slimEnv.removedCanvases).toEqual([slimCanvas]); // CanvasPool ALWAYS recycled!
      expect(slim.renderer).toBeNull();
      expect(slim.texture).toBeNull();
      expect(slim.source).toBeNull();
      expect(slim.image).toBeNull();
      expect(slim.glTexture).toBeNull();
      expect(slim._destroyed).toBe(true);
      expect(slim._destroying).toBe(false);

      // Repeat destroy() is a strict no-op (no throw, no extra calls)
      expect(() => slim.destroy()).not.toThrow();
      expect(slimEnv.removedCanvases).toHaveLength(1);
      expect(slimRen.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(1);

      // 2. Both deleteTexture AND CanvasPool.remove throw -> rethrows FIRST captured error, nulls all refs
      const dualEnv = createMockTextureSourceEnv({
        globals: domGlobals,
        useSlimWebGLWrapper: true,
        canvasPoolRemoveHook() {
          throw new Error('POOL_REMOVE_FAIL');
        },
      });
      const dualCanvas = new FakeCanvas(32, 32);
      const dualRen = createMockRenderer({
        hasGl: true,
        onDeleteTexture() {
          throw new Error('FIRST_DELETE_ERR');
        },
      });
      const dual = new dualEnv.SlimTextureSource(makeMockTexture(dualRen), dualCanvas);
      const dualErr = captureError(() => dual.destroy());
      expect(dualErr.message).toBe('FIRST_DELETE_ERR');
      expect(dualEnv.removedCanvases).toEqual([dualCanvas]);
      expect(dual.renderer).toBeNull();
      expect(dual.image).toBeNull();
      expect(dual._destroyed).toBe(true);

      // 3. Re-entrant destroy() inside deleteTexture does not recurse or double-remove
      const reEnv = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
      let tsRef: TextureSourceInstance | null = null;
      const reCanvas = new FakeCanvas(32, 32);
      const reRen = createMockRenderer({
        hasGl: true,
        onDeleteTexture() {
          tsRef?.destroy();
        },
      });
      tsRef = new reEnv.SlimTextureSource(makeMockTexture(reRen), reCanvas);
      tsRef.destroy();
      expect(reRen.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(1);
      expect(reEnv.removedCanvases).toEqual([reCanvas]);
    });

    it('guards init/setFilter/setFlipY/update/destroy against null renderer, null glTexture, and post-destroy calls', () => {
      const env = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
      const canvas = new FakeCanvas(64, 64);

      // 1. Headless (renderer === null): stock update() crashes with TypeError; slim is a safe no-op
      const stockHeadless = new env.StockTextureSource(makeMockTexture(null), canvas);
      expect(captureError(() => stockHeadless.update()).name).toBe('TypeError');

      const slimHeadless = new env.SlimTextureSource(makeMockTexture(null), canvas);
      expect(() => slimHeadless.update()).not.toThrow();
      expect(() => slimHeadless.setFilter(1)).not.toThrow();
      expect(slimHeadless.scaleMode).toBe(1);
      expect(() => slimHeadless.setFlipY(true)).not.toThrow();

      // Orphan glTexture with null renderer: stock destroy() crashes & leaks CanvasPool; slim cleans cleanly
      const fakeOrphan = createTrackedGlWrapper('orphan', []);
      stockHeadless.glTexture = fakeOrphan;
      expect(captureError(() => stockHeadless.destroy()).name).toBe('TypeError');

      slimHeadless.glTexture = fakeOrphan;
      expect(() => slimHeadless.destroy()).not.toThrow();
      expect(env.removedCanvases).toEqual([canvas]);
      expect(slimHeadless.glTexture).toBeNull();

      // 2. Null glTexture in WebGL mode: stock update() calls updateCanvasTexture(img, null) (leaking an orphan texture) & setFilter(1) crashes; slim skips safely
      const sRen = createMockRenderer({ hasGl: true });
      const lRen = createMockRenderer({ hasGl: true });
      const stockNullGl = new env.StockTextureSource(makeMockTexture(sRen), new FakeCanvas(32, 32));
      const slimNullGl = new env.SlimTextureSource(makeMockTexture(lRen), new FakeCanvas(32, 32));
      stockNullGl.glTexture = null;
      slimNullGl.glTexture = null;

      stockNullGl.update();
      expect(sRen.calls.at(-1)?.method).toBe('updateCanvasTexture');
      expect(sRen.calls.at(-1)?.args[1]).toBeNull(); // Stock passes null dstTexture!
      expect(captureError(() => stockNullGl.setFilter(1)).name).toBe('TypeError');

      const lCallsBefore = lRen.calls.length;
      slimNullGl.update();
      slimNullGl.setFilter(1);
      expect(lRen.calls.length).toBe(lCallsBefore); // Slim skips both safely!
      expect(slimNullGl.scaleMode).toBe(1);

      // 3. Post-destroy calls to init/setFilter/setFlipY/update are strict no-ops
      slimNullGl.destroy();
      const lCallsAfterDestroy = lRen.calls.length;
      expect(() => slimNullGl.init(makeMockTexture(lRen).manager.game)).not.toThrow();
      expect(() => slimNullGl.setFilter(0)).not.toThrow();
      expect(() => slimNullGl.setFlipY(true)).not.toThrow();
      expect(() => slimNullGl.update()).not.toThrow();
      expect(lRen.calls.length).toBe(lCallsAfterDestroy);
    });

    it('[R193-R4-1 & R193-R4-2 P2] blocks mid-destroy re-entrancy across init/setFilter/setFlipY/update and rolls back owned glTexture on mid-create destroy or post-create throw', () => {
      // 1. Mid-destroy re-entrancy inside deleteTexture: init/update/setFilter/setFlipY MUST all no-op (no leaked GPU texture or stale calls)
      {
        const env = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
        let tsRef: TextureSourceInstance | null = null;
        let gameRef: MockGame | null = null;
        const canvas = new FakeCanvas(64, 64);
        const ren = createMockRenderer({
          hasGl: true,
          onDeleteTexture() {
            expect(tsRef!._destroying).toBe(true);
            expect(tsRef!.glTexture).toBeNull();
            expect(tsRef!.renderer).toBeNull();
            tsRef!.init(gameRef);
            tsRef!.setFilter(1);
            tsRef!.setFlipY(true);
            tsRef!.update();
          },
        });
        const mockTex = makeMockTexture(ren);
        gameRef = mockTex.manager.game;
        tsRef = new env.SlimTextureSource(mockTex, canvas);
        expect(ren.calls.filter((c) => c.method === 'createCanvasTexture')).toHaveLength(1);

        tsRef.destroy();
        // Still only 1 createCanvasTexture, 0 updateCanvasTexture, 0 setTextureFilter, 1 deleteTexture, 1 CanvasPool.remove
        expect(ren.calls.filter((c) => c.method === 'createCanvasTexture')).toHaveLength(1);
        expect(ren.calls.filter((c) => c.method === 'updateCanvasTexture')).toHaveLength(0);
        expect(ren.calls.filter((c) => c.method === 'setTextureFilter')).toHaveLength(0);
        expect(ren.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(1);
        expect(env.removedCanvases).toEqual([canvas]);
        expect(tsRef.glTexture).toBeNull();
      }

      // 2. Re-entrant destroy() triggered during r.createCanvasTexture() MUST delete newly returned owned glTexture without assigning it
      {
        const env = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
        const ren = createMockRenderer({ hasGl: true });
        let tsRef: TextureSourceInstance | null = null;
        const origCreate = ren.createCanvasTexture;
        let createdTex: unknown = null;
        ren.createCanvasTexture = (image, noRepeat, flipY) => {
          const tex = origCreate(image, noRepeat, flipY);
          createdTex = tex;
          if (tsRef) {
            tsRef.destroy();
          }
          return tex;
        };
        const mockTex = makeMockTexture(ren);
        const canvas = new FakeCanvas(32, 32);
        // First construct cleanly in headless mode, then attach renderer and invoke init()
        tsRef = new env.SlimTextureSource(makeMockTexture(null), canvas);
        tsRef.renderer = ren;
        tsRef.init(mockTex.manager.game);
        expect(tsRef._destroyed).toBe(true);
        expect(tsRef.glTexture).toBeNull();
        expect(ren.calls.filter((c) => c.method === 'deleteTexture').map((c) => c.args[0])).toEqual([
          createdTex,
        ]);
      }

      // 3. Throw in setFilter(1) (antialias: false) during new TextureSource() MUST delete owned glTexture (and NOT delete borrowed isGLTexture)
      {
        const env = createMockTextureSourceEnv({ globals: domGlobals, useSlimWebGLWrapper: true });
        const ren = createMockRenderer({ hasGl: true });
        ren.setTextureFilter = () => {
          throw new Error('SET_FILTER_BOOM');
        };
        const mockTexOwned = makeMockTexture(ren, false);
        const canvas = new FakeCanvas(32, 32);
        expect(() => new env.SlimTextureSource(mockTexOwned, canvas)).toThrow('SET_FILTER_BOOM');
        expect(ren.calls.filter((c) => c.method === 'createCanvasTexture')).toHaveLength(1);
        expect(ren.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(1);

        // Borrowed WebGLTextureWrapper (isGLTexture=true): setFilter throw MUST NOT delete caller's borrowed wrapper!
        const renBorrowed = createMockRenderer({ hasGl: true });
        renBorrowed.setTextureFilter = () => {
          throw new Error('BORROWED_FILTER_BOOM');
        };
        const glHarness = createMockTexGl();
        const borrowedWrapper = new env.WebGLTextureWrapper(
          glHarness.gl, 0, glHarness.gl.LINEAR, glHarness.gl.LINEAR, glHarness.gl.CLAMP_TO_EDGE,
          glHarness.gl.CLAMP_TO_EDGE, glHarness.gl.RGBA, null, 16, 16,
        );
        const mockTexBorrowed = makeMockTexture(renBorrowed, false);
        expect(() => new env.SlimTextureSource(mockTexBorrowed, borrowedWrapper)).toThrow(
          'BORROWED_FILTER_BOOM',
        );
        expect(renBorrowed.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(0);
      }

      // 4. Throw in spectorMetadata setter (WEBGL_DEBUG=true) MUST delete owned glTexture
      {
        const env = createMockTextureSourceEnv({
          globals: { ...domGlobals, WEBGL_DEBUG: true },
          useSlimWebGLWrapper: true,
        });
        const ren = createMockRenderer({ hasGl: true });
        const origCreate = ren.createCanvasTexture;
        ren.createCanvasTexture = (image, noRepeat, flipY) => {
          const tex = origCreate(image, noRepeat, flipY)!;
          Object.defineProperty(tex, 'spectorMetadata', {
            configurable: true,
            set() {
              throw new Error('SPECTOR_META_BOOM');
            },
          });
          return tex;
        };
        expect(() => new env.SlimTextureSource(makeMockTexture(ren), new FakeCanvas(16, 16))).toThrow(
          'SPECTOR_META_BOOM',
        );
        expect(ren.calls.filter((c) => c.method === 'deleteTexture')).toHaveLength(1);
      }
    });
  });
});

describe('Vite slim-vs-full wiring & production WEBGL_DEBUG DCE (W196)', () => {
  it('wires WebGLTextureWrapper and TextureSource in build + optimizeDeps in slim mode only, leaving full mode untouched', async () => {
    expect(existsSync(PHASER_SLIM_WEBGL_TEXTURE_WRAPPER)).toBe(true);
    expect(existsSync(PHASER_SLIM_TEXTURE_SOURCE)).toBe(true);

    const expectedTexWrapper = PHASER_SLIM_WEBGL_TEXTURE_WRAPPER.replace(/\\/g, '/');
    const expectedTexSource = PHASER_SLIM_TEXTURE_SOURCE.replace(/\\/g, '/');

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const buildPlugin = (slimCfg.plugins ?? []).find(
      (p): p is Plugin =>
        Boolean(p && typeof p === 'object' && !Array.isArray(p) && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
    );
    expect(buildPlugin).toBeDefined();
    expect(buildPlugin?.apply).toBe('build');

    const optPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
    const optList = Array.isArray(optPlugins) ? optPlugins : optPlugins ? [optPlugins] : [];
    const optPlugin = optList.find(
      (p): p is Plugin =>
        Boolean(p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
    );
    expect(optPlugin).toBeDefined();
    expect(optPlugin?.apply).toBeUndefined();

    const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    for (const plugin of [buildPlugin!, optPlugin!, directPlugin]) {
      const resolveId = plugin.resolveId as (
        source: string,
        importer?: string,
      ) => Promise<string | null> | string | null;

      expect(await resolveId('phaser/src/renderer/webgl/wrappers/WebGLTextureWrapper.js')).toBe(
        expectedTexWrapper,
      );
      expect(
        await resolveId(
          './WebGLTextureWrapper',
          `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/wrappers/index.js`,
        ),
      ).toBe(expectedTexWrapper);
      expect(
        await resolveId(
          '../renderer/webgl/wrappers/WebGLTextureWrapper',
          `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/textures/TextureSource.js`,
        ),
      ).toBe(expectedTexWrapper);

      expect(await resolveId('phaser/src/textures/TextureSource.js')).toBe(expectedTexSource);
      expect(
        await resolveId(
          './TextureSource',
          `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/textures/Texture.js`,
        ),
      ).toBe(expectedTexSource);
      expect(
        await resolveId(
          './TextureSource',
          `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/textures/index.js`,
        ),
      ).toBe(expectedTexSource);
    }

    // Full mode must NOT wire slim internals plugin or slim optimizeDeps
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullHasSlimPlugin = (fullCfg.plugins ?? []).some(
      (p) => Boolean(p && typeof p === 'object' && !Array.isArray(p) && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
    );
    expect(fullHasSlimPlugin).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });

  it('dead-code-eliminates WEBGL_DEBUG cleanly under PHASER_SLIM_DEFINES without ReferenceError', async () => {
    const built = await viteBuild({
      configFile: false,
      logLevel: 'silent',
      define: { ...PHASER_SLIM_DEFINES },
      build: {
        write: false,
        minify: true,
        target: 'es2022',
        lib: {
          entry: PHASER_SLIM_TEXTURE_SOURCE,
          formats: ['cjs'],
        },
        rolldownOptions: {
          external: [/^phaser\//, /^\.\/phaser-slim-/],
        },
      },
    });
    const out = Array.isArray(built) ? built[0] : built;
    expect(out && 'output' in out).toBe(true);
    const code = (out as { output: Array<{ code?: string }> }).output[0]?.code ?? '';
    expect(code.length).toBeGreaterThan(0);
    // Crucial: `'typeof WEBGL_DEBUG': 'false'` MUST fold the entire branch away so bare `WEBGL_DEBUG` never survives into production
    expect(code).not.toContain('WEBGL_DEBUG');
    expect(code).not.toContain('spectorMetadata');

    // Execute the Vite-compiled CJS bundle in a clean VM without WEBGL_DEBUG to prove zero runtime ReferenceError
    const mod: { exports: unknown } = { exports: {} };
    const builtReq = (spec: string): unknown => {
      if (spec.endsWith('CanvasPool.js')) {
        return { remove() {} };
      }
      if (spec.endsWith('WebGLTextureWrapper.js')) {
        return SlimWebGLTextureWrapper;
      }
      if (spec.startsWith('phaser/src/')) {
        return loadCjsModule(resolve(CONFIG_ROOT, 'node_modules', spec));
      }
      if (spec.startsWith('./phaser-slim-')) {
        return loadCjsModule(resolve(CONFIG_ROOT, 'tools/release', spec.slice(2)));
      }
      throw new Error(`Unexpected built require: ${spec}`);
    };
    const fn = runInContext(
      `(function(exports, require, module) {\n${code}\n})`,
      createContext({ Error, TypeError, Object, Array, Boolean, Number, Math, Uint8Array, Set }),
    ) as (exports: unknown, req: (s: string) => unknown, m: { exports: unknown }) => void;
    fn(mod.exports, builtReq, mod);
    const BuiltTextureSource = mod.exports as TextureSourceCtor;
    const ren = createMockRenderer({ hasGl: true });
    const inst = new BuiltTextureSource(makeMockTexture(ren, true, 'built-tex'), { width: 32, height: 32 });
    expect(inst.glTexture?.spectorSetCount).toBe(0);
    inst.destroy();
    expect(inst._destroyed).toBe(true);
  });

  it('[R232-1 P1] WebGLTextureWrapper skips gl.deleteTexture on stale pre-loss handles via gl.isTexture during context-restore createResource() and destroy()', () => {
    const attachIsTexture = (h: MockTexGlHarness): Set<MockGlTextureHandle> => {
      const epochLive = new Set<MockGlTextureHandle>();
      const origCreate = h.gl.createTexture;
      h.gl.createTexture = function createTexWithEpoch() {
        const tex = origCreate.call(this);
        if (tex) epochLive.add(tex);
        return tex;
      };
      const origDelete = h.gl.deleteTexture;
      h.gl.deleteTexture = function deleteTexWithEpoch(tex: MockGlTextureHandle | null) {
        if (tex) epochLive.delete(tex);
        return origDelete.call(this, tex);
      };
      (h.gl as unknown as { isTexture: (t: MockGlTextureHandle | null) => boolean }).isTexture = (
        t: MockGlTextureHandle | null,
      ) => Boolean(t && !h.contextLost && epochLive.has(t));
      return epochLive;
    };

    const mkWrapper = (h: MockTexGlHarness) =>
      new SlimWebGLTextureWrapper(
        h.gl,
        0,
        h.gl.LINEAR,
        h.gl.LINEAR,
        h.gl.CLAMP_TO_EDGE,
        h.gl.CLAMP_TO_EDGE,
        h.gl.RGBA,
        null,
        16,
        16,
      );

    // Case A: context restore -> createResource() skips deleting stale pre-loss handle; live destroy() deletes restored handle
    const hA = createMockTexGl();
    const liveA = attachIsTexture(hA);
    const wA = mkWrapper(hA);
    const staleTex = wA.webGLTexture;
    expect(staleTex).not.toBeNull();
    hA.simulateContextLoss();
    liveA.clear();
    hA.simulateContextRestore();

    wA.createResource();
    expect(hA.methodCounts.deleteTexture).toBe(0);
    expect(wA.webGLTexture).not.toBeNull();
    expect(wA.webGLTexture).not.toBe(staleTex);
    wA.destroy();
    expect(hA.methodCounts.deleteTexture).toBe(1);
    expect(hA.deleted).toEqual([hA.created[1]]);

    // Case B: context restore -> direct destroy() skips deleting stale pre-loss handle while clearing state
    const hB = createMockTexGl();
    const liveB = attachIsTexture(hB);
    const wB = mkWrapper(hB);
    hB.simulateContextLoss();
    liveB.clear();
    hB.simulateContextRestore();

    wB.destroy();
    expect(hB.methodCounts.deleteTexture).toBe(0);
    expect(wB._destroyed).toBe(true);
    expect(wB.webGLTexture).toBeNull();
    expect(wB.gl).toBeNull();
    expect(wB.pixels).toBeNull();

    // Case C: live repeat createResource() (isTexture === true) still frees prior handle
    const hC = createMockTexGl();
    attachIsTexture(hC);
    const wC = mkWrapper(hC);
    const firstTex = wC.webGLTexture;
    wC.createResource();
    expect(hC.methodCounts.deleteTexture).toBe(1);
    expect(hC.deleted).toEqual([firstTex]);
    wC.destroy();
    expect(hC.methodCounts.deleteTexture).toBe(2);
  });
});
