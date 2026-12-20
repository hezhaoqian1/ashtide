import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch';
import {
  CONFIG_ROOT,
  PHASER_SLIM_GAME_OBJECT,
  PHASER_SLIM_GAME_OBJECT_FACTORY,
  PHASER_SLIM_GET_CALC_MATRIX,
  PHASER_SLIM_GRAPHICS,
  PHASER_SLIM_GRAPHICS_CANVAS_RENDERER,
  PHASER_SLIM_GRAPHICS_WEBGL_RENDERER,
  PHASER_SLIM_IMAGE,
  PHASER_SLIM_TEXT_WEBGL_RENDERER,
  PHASER_SLIM_TRANSFORM_MATRIX,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface LoadEnvOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
  readonly onRequire?: (spec: string, resolvedNorm: string) => void;
}

function loadCjsModule(absPath: string, options: LoadEnvOptions = {}): unknown {
  const cache = new Map<string, unknown>();
  const overrides = options.overrides ?? {};

  const sandbox: Record<string, unknown> = {
    console,
    Object,
    Array,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint32Array,
    Uint8Array,
    Math,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    ReferenceError,
    RegExp,
    isFinite,
    isNaN,
    navigator: { userAgent: '' },
    Image: function FakeImage() {},
    HTMLCanvasElement: function FakeHTMLCanvasElement() {},
    document: {
      createElement() {
        return {
          width: 0,
          height: 0,
          style: {},
          getContext(type: string) {
            if (type === '2d') {
              return {
                fillStyle: '',
                globalCompositeOperation: 'source-over',
                fillRect() {},
                drawImage() {},
                putImageData() {},
                getImageData() {
                  return { data: new Uint8Array(16) };
                },
              };
            }
            return null;
          },
        };
      },
      documentElement: {},
    },
    ...(options.globals ?? {}),
  };
  if (!('window' in sandbox)) {
    sandbox['window'] = sandbox;
  }
  const ctx = createContext(sandbox);

  function resolveCjsPath(spec: string, fromFile: string): string {
    if (spec === 'eventemitter3') {
      return resolve(CONFIG_ROOT, 'node_modules/eventemitter3/index.js');
    }
    if (spec.startsWith('phaser/src/')) {
      const base = resolve(CONFIG_ROOT, 'node_modules', spec);
      if (existsSync(base)) return base;
      if (existsSync(`${base}.js`)) return `${base}.js`;
      if (existsSync(resolve(base, 'index.js'))) return resolve(base, 'index.js');
      return base;
    }
    const base = resolve(dirname(fromFile), spec);
    if (existsSync(base)) {
      if (existsSync(resolve(base, 'index.js'))) return resolve(base, 'index.js');
      return base;
    }
    if (existsSync(`${base}.js`)) return `${base}.js`;
    if (existsSync(`${base}.cjs`)) return `${base}.cjs`;
    if (existsSync(resolve(base, 'index.js'))) return resolve(base, 'index.js');
    return base;
  }

  function matchOverride(pathNorm: string): { hit: boolean; value: unknown } {
    for (const [key, val] of Object.entries(overrides)) {
      if (pathNorm.endsWith(key)) return { hit: true, value: val };
    }
    return { hit: false, value: undefined };
  }

  function loadFile(filePath: string): unknown {
    const normalized = filePath.replace(/\\/g, '/');
    const ov = matchOverride(normalized);
    if (ov.hit) return ov.value;
    if (cache.has(normalized)) return cache.get(normalized);

    const mod: { exports: unknown } = { exports: {} };
    cache.set(normalized, mod.exports);
    const code = readFileSync(filePath, 'utf8');
    const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`;
    const fn = runInContext(wrapped, ctx) as (
      exports: unknown,
      req: (spec: string) => unknown,
      moduleObj: { exports: unknown },
      filename: string,
      dirnameVal: string,
    ) => void;

    const localReq = (spec: string): unknown => {
      if (spec in overrides) {
        options.onRequire?.(spec, spec);
        return overrides[spec];
      }
      const target = resolveCjsPath(spec, filePath);
      const targetNorm = target.replace(/\\/g, '/');
      options.onRequire?.(spec, targetNorm);
      const targetOv = matchOverride(targetNorm);
      if (targetOv.hit) return targetOv.value;
      return loadFile(target);
    };

    fn(mod.exports, localReq, mod, filePath, dirname(filePath));
    cache.set(normalized, mod.exports);
    return mod.exports;
  }

  return loadFile(absPath);
}

const STOCK_GRAPHICS_FACTORY = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/graphics/GraphicsFactory.js',
);
const STOCK_TEXT_WEBGL_RENDERER = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/text/TextWebGLRenderer.js',
);
const STOCK_GET_CALC_MATRIX = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/GetCalcMatrix.js',
);
const STOCK_IMAGE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/image/Image.js');
const STOCK_IMAGE_FACTORY = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/image/ImageFactory.js',
);
const STOCK_SET_TRANSFORM = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/canvas/utils/SetTransform.js',
);
const STOCK_TRANSFORM_MATRIX = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/TransformMatrix.js',
);
const STOCK_WEBGL_UTILS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/Utils.js');

interface TransformMatrixLike {
  matrix: Float32Array;
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  applyITRS(x: number, y: number, rotation: number, scaleX: number, scaleY: number): unknown;
  setToContext(ctx: unknown): unknown;
}

type TransformMatrixCtor = new (
  a?: number,
  b?: number,
  c?: number,
  d?: number,
  tx?: number,
  ty?: number,
) => TransformMatrixLike;

interface CalcMatrixResult {
  camera: TransformMatrixLike;
  sprite: TransformMatrixLike;
  calc: TransformMatrixLike;
}

type GetCalcMatrixFn = (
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
    matrix: TransformMatrixLike;
  },
  parentMatrix?: TransformMatrixLike,
) => CalcMatrixResult;

function assertFloat32BitExact(actual: Float32Array, expected: Float32Array): void {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    expect(Object.is(actual[i], expected[i])).toBe(true);
  }
}

describe('1. End-to-end slim GetCalcMatrix + slim Graphics + fastGraphicsBatch integration', () => {
  it('integrates end-to-end with stock GraphicsFactory/SetTransform, slim GameObjectFactory, slim Graphics, slim GetCalcMatrix, and src/render/fastGraphicsBatch.ts', () => {
    const slimOverrides: Record<string, unknown> = {};
    const loadSlim = (p: string) => loadCjsModule(p, { overrides: slimOverrides });

    const SlimTransformMatrix = loadSlim(PHASER_SLIM_TRANSFORM_MATRIX) as TransformMatrixCtor;
    slimOverrides['gameobjects/components/TransformMatrix.js'] = SlimTransformMatrix;
    const SlimGetCalcMatrix = loadSlim(PHASER_SLIM_GET_CALC_MATRIX);
    slimOverrides['gameobjects/GetCalcMatrix.js'] = SlimGetCalcMatrix;
    const StockSetTransform = loadSlim(STOCK_SET_TRANSFORM);
    slimOverrides['renderer/canvas/utils/SetTransform.js'] = StockSetTransform;
    const SlimGraphicsWebGL = loadSlim(PHASER_SLIM_GRAPHICS_WEBGL_RENDERER);
    slimOverrides['gameobjects/graphics/GraphicsWebGLRenderer.js'] = SlimGraphicsWebGL;
    const SlimGraphicsCanvas = loadSlim(PHASER_SLIM_GRAPHICS_CANVAS_RENDERER);
    slimOverrides['gameobjects/graphics/GraphicsCanvasRenderer.js'] = SlimGraphicsCanvas;
    const SlimGameObject = loadSlim(PHASER_SLIM_GAME_OBJECT);
    slimOverrides['gameobjects/GameObject.js'] = SlimGameObject;

    const SlimGraphics = loadSlim(PHASER_SLIM_GRAPHICS) as new (
      scene: unknown,
      options?: unknown,
    ) => Record<string, unknown>;
    slimOverrides['gameobjects/graphics/Graphics.js'] = SlimGraphics;

    const registeredPlugins: Record<string, unknown> = {};
    slimOverrides['plugins/PluginCache.js'] = {
      register(key: string, plugin: unknown, mapping: string) {
        registeredPlugins[key] = { plugin, mapping };
      },
    };
    const SlimFactoryCtor = loadSlim(PHASER_SLIM_GAME_OBJECT_FACTORY) as {
      new (scene: unknown): Record<string, unknown>;
      prototype: Record<string, unknown>;
      register(type: string, fn: unknown): void;
      remove(type: string): void;
    };
    slimOverrides['gameobjects/GameObjectFactory.js'] = SlimFactoryCtor;

    // Load stock GraphicsFactory -> registers `graphics` on SlimFactoryCtor.prototype
    loadSlim(STOCK_GRAPHICS_FACTORY);
    expect(typeof SlimFactoryCtor.prototype['graphics']).toBe('function');

    const displayListItems: unknown[] = [];
    const defaultPipeline = {
      name: 'MultiPipeline',
      vertexCapacity: 1024,
      vertexData: new ArrayBuffer(1024 * 7 * 4),
      vertexViewF32: null as unknown as Float32Array,
      vertexViewU32: null as unknown as Uint32Array,
      currentShader: { vertexComponentCount: 7 },
      vertexCount: 0,
      currentBatch: null as { start: number; count: number } | null,
      currentUnit: 0,
      shouldFlush(amount = 0) {
        return this.vertexCount + amount > this.vertexCapacity;
      },
      flush() {
        this.vertexCount = 0;
        this.currentBatch = null;
        return this;
      },
      setTexture2D() {
        this.currentBatch = { start: this.vertexCount, count: 0 };
        this.currentUnit = 0;
        return 0;
      },
    };
    defaultPipeline.vertexViewF32 = new Float32Array(defaultPipeline.vertexData);
    defaultPipeline.vertexViewU32 = new Uint32Array(defaultPipeline.vertexData);

    const fakeRenderer = {
      antialias: true,
      blendModes: ['source-over'],
      pipelines: {
        default: defaultPipeline,
        get: () => defaultPipeline,
        set: () => defaultPipeline,
        preBatch: () => {},
        postBatch: () => {},
      },
    };
    const listeners = new Map<string, Array<{ fn: (...a: unknown[]) => void; ctx: unknown }>>();
    const events = {
      once(ev: string, fn: (...a: unknown[]) => void, ctx: unknown) {
        const list = listeners.get(ev) ?? [];
        list.push({ fn, ctx });
        listeners.set(ev, list);
      },
      on(ev: string, fn: (...a: unknown[]) => void, ctx: unknown) {
        const list = listeners.get(ev) ?? [];
        list.push({ fn, ctx });
        listeners.set(ev, list);
      },
      off() {},
    };
    const fakeScene = {
      sys: {
        events,
        queueDepthSort() {},
        renderer: fakeRenderer,
        displayList: {
          add(child: unknown) {
            displayListItems.push(child);
            return child;
          },
          queueDepthSort() {},
        },
        updateList: { add: (c: unknown) => c },
      },
    };

    const factory = new SlimFactoryCtor(fakeScene);
    (factory['boot'] as () => void)();
    const gfx = (factory['graphics'] as (cfg?: unknown) => Record<string, unknown>)({
      x: 10,
      y: 20,
    });
    expect(displayListItems).toEqual([gfx]);
    expect(gfx['x']).toBe(10);
    expect(gfx['y']).toBe(20);
    expect(gfx['commandBuffer']).toEqual([6, 1, 0, 0, 7, 0, 0]);

    // Install fastGraphicsBatch and verify WebGL + Canvas2D paths work seamlessly
    expect(installFastWebGLGraphicsBatch(gfx as never)).toBe(true);
    (gfx['fillStyle'] as (c: number, a?: number) => unknown)(0x336699, 0.5);
    (gfx['fillRect'] as (x: number, y: number, w: number, h: number) => unknown)(0, 0, 20, 10);
    (gfx['fillTriangle'] as (...a: number[]) => unknown)(1, 2, 3, 4, 5, 6);

    const stats = getFastWebGLGraphicsBatchStats(gfx as never);
    expect(stats?.triCount).toBe(3);

    const camMat = new SlimTransformMatrix();
    const renderList: unknown[] = [];
    const camera = {
      alpha: 1,
      scrollX: 0,
      scrollY: 0,
      matrix: camMat,
      addToRenderList(c: unknown) {
        renderList.push(c);
      },
    };
    (gfx['renderWebGL'] as (...a: unknown[]) => void)(fakeRenderer, gfx, camera);
    expect(renderList).toEqual([gfx]);
    expect(defaultPipeline.vertexCount).toBe(9);

    // Canvas2D render path exercises slim SetTransform + slim GetCalcMatrix + slim GraphicsCanvasRenderer
    const canvasOps: string[] = [];
    const mockCtx = {
      globalCompositeOperation: '',
      globalAlpha: 1,
      imageSmoothingEnabled: false,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      save() {
        canvasOps.push('save');
      },
      restore() {
        canvasOps.push('restore');
      },
      setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
        canvasOps.push(`setTransform:${a},${b},${c},${d},${e},${f}`);
      },
      beginPath() {
        canvasOps.push('beginPath');
      },
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {
        canvasOps.push('fill');
      },
      fillRect(x: number, y: number, w: number, h: number) {
        canvasOps.push(`fillRect:${x},${y},${w},${h}`);
      },
    };
    (gfx['renderCanvas'] as (...a: unknown[]) => void)(fakeRenderer, gfx, camera, undefined, mockCtx);
    expect(canvasOps[0]).toBe('save');
    expect(canvasOps[1]).toBe('setTransform:1,0,0,1,10,20');
    expect(canvasOps[canvasOps.length - 1]).toBe('restore');
    expect(mockCtx.imageSmoothingEnabled).toBe(true);

    // Zero-alpha Canvas2D render path early-outs in slim SetTransform without save/restore
    canvasOps.length = 0;
    const zeroCam = { ...camera, alpha: 0 };
    (gfx['renderCanvas'] as (...a: unknown[]) => void)(fakeRenderer, gfx, zeroCam, undefined, mockCtx);
    expect(canvasOps).toEqual([]);

    // Legacy WebGL fallback path (lineStyle + strokeRect) exercises slim GraphicsWebGLRenderer + slim GetCalcMatrix
    const legacyGfx = (factory['graphics'] as (cfg?: unknown) => Record<string, unknown>)({
      x: 5,
      y: 7,
    });
    const batchFillCalls: unknown[][] = [];
    const legacyPipeline = {
      ...defaultPipeline,
      fillTint: { TL: 0, TR: 0, BL: 0, BR: 0 },
      strokeTint: { TL: 0, TR: 0, BL: 0, BR: 0 },
      batchFillRect(...a: unknown[]) {
        batchFillCalls.push(a);
      },
    };
    const legacyRenderer = {
      ...fakeRenderer,
      pipelines: {
        ...fakeRenderer.pipelines,
        set: () => legacyPipeline,
      },
    };
    (legacyGfx['fillStyle'] as (c: number, a?: number) => unknown)(0x112233, 0.5);
    (legacyGfx['fillRect'] as (...a: number[]) => unknown)(2, 3, 10, 20);
    const parentMat = new SlimTransformMatrix(1, 0, 0, 1, 100, 200);
    (legacyGfx['renderWebGL'] as (...a: unknown[]) => void)(
      legacyRenderer,
      legacyGfx,
      camera,
      parentMat,
    );
    expect(batchFillCalls).toHaveLength(1);
    const calcArg = batchFillCalls[0]![5] as TransformMatrixLike;
    expect(calcArg.e).toBe(105);
    expect(calcArg.f).toBe(207);
  });
});

describe('2. phaser-slim-text-webgl-renderer.cjs vs stock TextWebGLRenderer.js', () => {
  type TextWebGLRendererFn = (
    renderer: unknown,
    src: unknown,
    camera: unknown,
    parentMatrix?: unknown,
  ) => void;

  const stockRenderer = loadCjsModule(STOCK_TEXT_WEBGL_RENDERER) as TextWebGLRendererFn;
  const slimRenderer = loadCjsModule(PHASER_SLIM_TEXT_WEBGL_RENDERER) as TextWebGLRendererFn;

  function runCall(
    fn: TextWebGLRendererFn,
    src: Record<string, unknown>,
    camera: Record<string, unknown>,
    parentMatrix?: unknown,
    textureUnit = 3,
  ) {
    const log: Array<{ op: string; args: unknown[] }> = [];
    let cameraArgMatched = false;
    const cam = {
      ...camera,
      addToRenderList(s: unknown) {
        log.push({ op: 'addToRenderList', args: [s] });
      },
    };
    const pipeline = {
      setTexture2D(glTex: unknown, s: unknown) {
        log.push({ op: 'setTexture2D', args: [glTex, s] });
        return textureUnit;
      },
      batchTexture(...args: unknown[]) {
        cameraArgMatched = args[28] === cam;
        const normalized = args.slice();
        if (normalized[28] === cam) normalized[28] = '<camera>';
        log.push({ op: 'batchTexture', args: normalized });
      },
    };
    const renderer = {
      pipelines: {
        set(p: unknown, s: unknown) {
          log.push({ op: 'pipelines.set', args: [p, s] });
          return pipeline;
        },
      },
    };
    const ret = fn(renderer, src, cam, parentMatrix);
    return { ret, log, cameraArgMatched };
  }

  function makeTextSrc(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    const glTexture = { id: 'tex-42' };
    return {
      width: 120,
      height: 32,
      x: 15.5,
      y: -40.25,
      scaleX: 1.5,
      scaleY: 0.75,
      rotation: 0.35,
      flipX: false,
      flipY: false,
      scrollFactorX: 1,
      scrollFactorY: 0.5,
      displayOriginX: 60,
      displayOriginY: 16,
      tintTopLeft: 0xff00aa,
      tintTopRight: 0x00ffbb,
      tintBottomLeft: 0x112233,
      tintBottomRight: 0xabcdef,
      _alphaTL: 1,
      _alphaTR: 0.8,
      _alphaBL: 0.5,
      _alphaBR: 0.25,
      tintFill: false,
      pipeline: { name: 'MultiPipeline' },
      frame: { width: 240, height: 64, glTexture },
      style: { resolution: 2 },
      ...overrides,
    };
  }

  it('preserves arity, early-outs on strict width/height === 0 (including -0), and renders NaN/negative parity', () => {
    expect(slimRenderer.length).toBe(stockRenderer.length);

    const edgeCases: Array<Record<string, unknown>> = [
      { width: 0, height: 32 },
      { width: 120, height: 0 },
      { width: 0, height: 0 },
      { width: -0, height: 32 },
      { width: 120, height: -0 },
      { width: Number.NaN, height: 32 },
      { width: 120, height: Number.NaN },
      { width: -10, height: 20 },
    ];

    for (const ov of edgeCases) {
      const src = makeTextSrc(ov);
      const cam = { alpha: 0.9 };
      const s = runCall(stockRenderer, src, cam);
      const l = runCall(slimRenderer, src, cam);
      expect(l.ret).toBe(s.ret);
      expect(l.cameraArgMatched).toBe(s.cameraArgMatched);
      expect(l.log).toEqual(s.log);
    }

    // Confirm zero-size actually early-outs with zero calls
    expect(runCall(slimRenderer, makeTextSrc({ width: 0 }), { alpha: 1 }).log).toEqual([]);
    expect(runCall(slimRenderer, makeTextSrc({ height: 0 }), { alpha: 1 }).log).toEqual([]);
  });

  it('matches stock 32-argument batchTexture call, tint math, call order, and dynamic Utils hook', () => {
    const parentMatrix = { matrix: new Float32Array([1, 0, 0, 1, 5, 10]) };
    const scenarios = [
      { src: makeTextSrc(), cam: { alpha: 1 }, parent: undefined, unit: 0 },
      {
        src: makeTextSrc({
          flipX: true,
          flipY: true,
          tintFill: true,
          style: { resolution: 0.5 },
          _alphaTL: 0,
          _alphaTR: 0.333333,
          _alphaBL: 0.666667,
          _alphaBR: 1,
        }),
        cam: { alpha: 0.73 },
        parent: parentMatrix,
        unit: 7,
      },
      {
        src: makeTextSrc({
          style: { resolution: 3 },
          _alphaTL: Number.NaN,
          _alphaBR: 0.5,
        }),
        cam: { alpha: 0 },
        parent: undefined,
        unit: 2,
      },
    ];

    for (const sc of scenarios) {
      const s = runCall(stockRenderer, sc.src, sc.cam, sc.parent, sc.unit);
      const l = runCall(slimRenderer, sc.src, sc.cam, sc.parent, sc.unit);
      expect(l.ret).toBeUndefined();
      expect(l.cameraArgMatched).toBe(true);
      expect(l.log.map((e) => e.op)).toEqual([
        'addToRenderList',
        'pipelines.set',
        'setTexture2D',
        'batchTexture',
      ]);
      expect(l.log).toEqual(s.log);
      expect(l.log[3]!.args).toHaveLength(32);
      expect(l.log[3]!.args[29]).toBe(sc.parent);
      expect(l.log[3]!.args[30]).toBe(false);
      expect(l.log[3]!.args[31]).toBe(sc.unit);
    }

    // Dynamic Utils.getTintAppendFloatAlpha replacement after module load
    const utilsStock = {
      getTintAppendFloatAlpha: (rgb: number, a: number) =>
        (loadCjsModule(STOCK_WEBGL_UTILS) as { getTintAppendFloatAlpha(r: number, al: number): number }).getTintAppendFloatAlpha(rgb, a),
    };
    const utilsSlim = { getTintAppendFloatAlpha: utilsStock.getTintAppendFloatAlpha };
    const sDyn = loadCjsModule(STOCK_TEXT_WEBGL_RENDERER, {
      overrides: { 'renderer/webgl/Utils.js': utilsStock },
    }) as TextWebGLRendererFn;
    const lDyn = loadCjsModule(PHASER_SLIM_TEXT_WEBGL_RENDERER, {
      overrides: { 'renderer/webgl/Utils.js': utilsSlim },
    }) as TextWebGLRendererFn;

    const customTint = (rgb: number, a: number) => ((rgb ^ 0x555555) + Math.round(a * 100)) >>> 0;
    utilsStock.getTintAppendFloatAlpha = customTint;
    utilsSlim.getTintAppendFloatAlpha = customTint;

    const src = makeTextSrc();
    expect(runCall(lDyn, src, { alpha: 0.5 }).log).toEqual(runCall(sDyn, src, { alpha: 0.5 }).log);
  });
});

describe('3. phaser-slim-get-calc-matrix.cjs vs stock GetCalcMatrix.js', () => {
  const StockMatrix = loadCjsModule(STOCK_TRANSFORM_MATRIX) as TransformMatrixCtor;
  const SlimMatrix = loadCjsModule(PHASER_SLIM_TRANSFORM_MATRIX) as TransformMatrixCtor;

  const stockGetCalc = loadCjsModule(STOCK_GET_CALC_MATRIX) as GetCalcMatrixFn;
  const slimGetCalcWithStockMat = loadCjsModule(PHASER_SLIM_GET_CALC_MATRIX) as GetCalcMatrixFn;
  const slimGetCalcWithSlimMat = loadCjsModule(PHASER_SLIM_GET_CALC_MATRIX, {
    overrides: { 'gameobjects/components/TransformMatrix.js': SlimMatrix },
  }) as GetCalcMatrixFn;

  it('preserves arity and zero-GC persistent { camera, sprite, calc } singleton references', () => {
    expect(slimGetCalcWithStockMat.length).toBe(stockGetCalc.length);

    const camMat = new SlimMatrix();
    const src = {
      x: 10,
      y: 20,
      rotation: 0.25,
      scaleX: 2,
      scaleY: 3,
      scrollFactorX: 1,
      scrollFactorY: 1,
    };
    const cam = { scrollX: 5, scrollY: -7, matrix: camMat };

    const r1 = slimGetCalcWithSlimMat(src, cam);
    const r2 = slimGetCalcWithSlimMat({ ...src, x: -99, rotation: 1.5 }, cam);

    expect(r2).toBe(r1);
    expect(r2.camera).toBe(r1.camera);
    expect(r2.sprite).toBe(r1.sprite);
    expect(r2.calc).toBe(r1.calc);
    expect(Object.keys(r1).sort()).toEqual(['calc', 'camera', 'sprite']);
  });

  it('matches stock Float32 matrix bits across non-parent, parentMatrix, signed-zero, flip, NaN, alternating & aliased calls', () => {
    const camMat1 = new StockMatrix(1, 0, 0, 1, 0, 0);
    const camMat2 = new StockMatrix();
    camMat2.applyITRS(320, 240, 0.42, 1.35, 0.85);
    const parent1 = new StockMatrix();
    parent1.applyITRS(-45.5, 88.25, -1.1, 2.25, -0.5);
    const parent2 = new StockMatrix(0.5, 0.25, -0.75, 1.5, 100, -200);

    const cases: Array<{
      src: Parameters<GetCalcMatrixFn>[0];
      cam: Parameters<GetCalcMatrixFn>[1];
      parent?: TransformMatrixLike;
    }> = [
      // Identity
      {
        src: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, scrollFactorX: 1, scrollFactorY: 1 },
        cam: { scrollX: 0, scrollY: 0, matrix: camMat1 },
      },
      // Signed-zero checks
      {
        src: { x: -0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, scrollFactorX: -1, scrollFactorY: 1 },
        cam: { scrollX: 0, scrollY: -0, matrix: camMat1 },
      },
      // Non-parent with full transform + scroll + parallax
      {
        src: {
          x: 123.45,
          y: -67.89,
          rotation: 0.785398,
          scaleX: -1.5,
          scaleY: 2.25,
          scrollFactorX: 0.35,
          scrollFactorY: 1.25,
        },
        cam: { scrollX: 412.5, scrollY: -188.25, matrix: camMat2 },
      },
      // Parent matrix + scroll + camera transform
      {
        src: {
          x: 18.5,
          y: -29.75,
          rotation: -0.6,
          scaleX: 0.8,
          scaleY: -1.2,
          scrollFactorX: 1,
          scrollFactorY: 0.5,
        },
        cam: { scrollX: 90, scrollY: 140, matrix: camMat2 },
        parent: parent1,
      },
      // Back to non-parent (checks no stale parent state)
      {
        src: {
          x: -500,
          y: 750,
          rotation: Math.PI / 3,
          scaleX: 0.25,
          scaleY: 0.25,
          scrollFactorX: 0,
          scrollFactorY: 0,
        },
        cam: { scrollX: 999, scrollY: 888, matrix: camMat2 },
      },
      // Second parent matrix with negative zero scroll
      {
        src: {
          x: 12,
          y: 34,
          rotation: 2.1,
          scaleX: 3,
          scaleY: 0.5,
          scrollFactorX: 0,
          scrollFactorY: 1,
        },
        cam: { scrollX: -0, scrollY: 0, matrix: camMat1 },
        parent: parent2,
      },
      // NaN propagation parity
      {
        src: {
          x: Number.NaN,
          y: 5,
          rotation: 0,
          scaleX: 1,
          scaleY: 1,
          scrollFactorX: 1,
          scrollFactorY: 1,
        },
        cam: { scrollX: 10, scrollY: 20, matrix: camMat1 },
        parent: parent1,
      },
    ];

    for (const c of cases) {
      const sRes = stockGetCalc(c.src, c.cam, c.parent);
      const lStockMatRes = slimGetCalcWithStockMat(c.src, c.cam, c.parent);
      const lSlimMatRes = slimGetCalcWithSlimMat(c.src, c.cam, c.parent);

      assertFloat32BitExact(lStockMatRes.camera.matrix, sRes.camera.matrix);
      assertFloat32BitExact(lStockMatRes.sprite.matrix, sRes.sprite.matrix);
      assertFloat32BitExact(lStockMatRes.calc.matrix, sRes.calc.matrix);

      assertFloat32BitExact(lSlimMatRes.camera.matrix, sRes.camera.matrix);
      assertFloat32BitExact(lSlimMatRes.sprite.matrix, sRes.sprite.matrix);
      assertFloat32BitExact(lSlimMatRes.calc.matrix, sRes.calc.matrix);
    }

    // Aliasing parity: passing result.sprite as parentMatrix
    const baseSrc = {
      x: 14,
      y: -22,
      rotation: 0.3,
      scaleX: 1.5,
      scaleY: 0.75,
      scrollFactorX: 1,
      scrollFactorY: 1,
    };
    const baseCam = { scrollX: 30, scrollY: 40, matrix: camMat2 };
    const sSeed = stockGetCalc(baseSrc, baseCam);
    const lSeed = slimGetCalcWithStockMat(baseSrc, baseCam);
    const sAliased = stockGetCalc(baseSrc, baseCam, sSeed.sprite);
    const lAliased = slimGetCalcWithStockMat(baseSrc, baseCam, lSeed.sprite);
    assertFloat32BitExact(lAliased.camera.matrix, sAliased.camera.matrix);
    assertFloat32BitExact(lAliased.sprite.matrix, sAliased.sprite.matrix);
    assertFloat32BitExact(lAliased.calc.matrix, sAliased.calc.matrix);
  });
});

describe('4. phaser-slim-image.cjs vs stock Image.js', () => {
  function makeMockScene(frameOverrides: Record<string, unknown> = {}) {
    const defaultPipeline = {
      name: 'MultiPipeline',
      batchSpriteCalls: [] as unknown[][],
      batchSprite(...args: unknown[]) {
        this.batchSpriteCalls.push(args);
      },
    };
    const frame = {
      name: '__BASE',
      width: 64,
      height: 32,
      cutWidth: 64,
      cutHeight: 32,
      realWidth: 64,
      realHeight: 32,
      customPivot: false,
      pivotX: 0,
      pivotY: 0,
      source: { scaleMode: 0, resolution: 1 },
      setCropUVs() {},
      updateCropUVs() {},
      ...frameOverrides,
    };
    const texture = {
      key: 'hero',
      get: () => frame,
    };
    const scene = {
      sys: {
        queueDepthSort() {},
        textures: {
          get: () => texture,
        },
        renderer: {
          pipelines: {
            default: defaultPipeline,
            get: () => defaultPipeline,
          },
        },
        displayList: {
          add: (c: unknown) => c,
          queueDepthSort() {},
        },
      },
    };
    return { scene, defaultPipeline, frame, texture };
  }

  it('preserves constructor metadata, inheritance, all 15 mixin descriptors, and renderWebGL/renderCanvas parity', () => {
    const StockImage = loadCjsModule(STOCK_IMAGE) as {
      new (
        scene: unknown,
        x: number,
        y: number,
        texture: unknown,
        frame?: unknown,
      ): Record<string, unknown>;
      name: string;
      length: number;
      prototype: Record<string, unknown>;
    };
    const SlimImage = loadCjsModule(PHASER_SLIM_IMAGE) as typeof StockImage;

    expect(SlimImage.name).toBe(StockImage.name);
    expect(SlimImage.length).toBe(StockImage.length);

    // Exact prototype own-property & descriptor parity
    const stockKeys = Object.getOwnPropertyNames(StockImage.prototype).sort();
    const slimKeys = Object.getOwnPropertyNames(SlimImage.prototype).sort();
    expect(slimKeys).toEqual(stockKeys);

    for (const key of stockKeys) {
      const sd = Object.getOwnPropertyDescriptor(StockImage.prototype, key)!;
      const ld = Object.getOwnPropertyDescriptor(SlimImage.prototype, key)!;
      expect(ld.configurable).toBe(sd.configurable);
      expect(ld.enumerable).toBe(sd.enumerable);
      expect(typeof ld.get).toBe(typeof sd.get);
      expect(typeof ld.set).toBe(typeof sd.set);
      if (!sd.get && !sd.set) {
        expect(ld.writable).toBe(sd.writable);
        expect(typeof ld.value).toBe(typeof sd.value);
      }
    }

    expect((SlimImage.prototype['renderWebGL'] as (...a: unknown[]) => void).length).toBe(
      (StockImage.prototype['renderWebGL'] as (...a: unknown[]) => void).length,
    );
    expect((SlimImage.prototype['renderCanvas'] as (...a: unknown[]) => void).length).toBe(
      (StockImage.prototype['renderCanvas'] as (...a: unknown[]) => void).length,
    );

    // Construct with default frame and customPivot frame
    for (const frameOv of [
      {},
      { customPivot: true, pivotX: 0.25, pivotY: 0.75, width: 80, height: 40 },
    ]) {
      const sEnv = makeMockScene(frameOv);
      const lEnv = makeMockScene(frameOv);
      const sImg = new StockImage(sEnv.scene, 100, 200, 'hero', 0);
      const lImg = new SlimImage(lEnv.scene, 100, 200, 'hero', 0);

      expect(lImg['type']).toBe('Image');
      expect(lImg['x']).toBe(sImg['x']);
      expect(lImg['y']).toBe(sImg['y']);
      expect(lImg['width']).toBe(sImg['width']);
      expect(lImg['height']).toBe(sImg['height']);
      expect(lImg['originX']).toBe(sImg['originX']);
      expect(lImg['originY']).toBe(sImg['originY']);
      expect(lImg['displayOriginX']).toBe(sImg['displayOriginX']);
      expect(lImg['displayOriginY']).toBe(sImg['displayOriginY']);
      expect(lImg['_crop']).toEqual(sImg['_crop']);
      expect(lImg['renderFlags']).toBe(sImg['renderFlags']);
      expect(lImg['defaultPipeline']).toBe(lEnv.defaultPipeline);
      expect(lImg['pipeline']).toBe(lEnv.defaultPipeline);
      expect(lImg['hasPostPipeline']).toBe(false);
      expect(lImg['postPipelines']).toEqual([]);
      expect(lImg['preFX']).toBeDefined();
      expect(lImg['postFX']).toBeDefined();
    }
  });

  it('matches stock renderWebGL (including dynamic `this.pipeline` binding), renderCanvas, and ImageFactory wiring', () => {
    const StockImage = loadCjsModule(STOCK_IMAGE) as new (
      scene: unknown,
      x: number,
      y: number,
      texture: unknown,
      frame?: unknown,
    ) => Record<string, unknown>;
    const SlimImage = loadCjsModule(PHASER_SLIM_IMAGE) as typeof StockImage;

    const sEnv = makeMockScene();
    const lEnv = makeMockScene();
    const sImg = new StockImage(sEnv.scene, 12, 34, 'hero');
    const lImg = new SlimImage(lEnv.scene, 12, 34, 'hero');

    const parentMat = { tag: 'parent' };

    // 1. Standard renderWebGL
    const sCamLog: string[] = [];
    const lCamLog: string[] = [];
    const sCam = {
      addToRenderList(c: unknown) {
        sCamLog.push(c === sImg ? 'add:self' : 'add:other');
      },
    };
    const lCam = {
      addToRenderList(c: unknown) {
        lCamLog.push(c === lImg ? 'add:self' : 'add:other');
      },
    };
    (sImg['renderWebGL'] as (...a: unknown[]) => void)({}, sImg, sCam, parentMat);
    (lImg['renderWebGL'] as (...a: unknown[]) => void)({}, lImg, lCam, parentMat);
    expect(lCamLog).toEqual(sCamLog);
    expect(lEnv.defaultPipeline.batchSpriteCalls).toEqual([[lImg, lCam, parentMat]]);
    expect(sEnv.defaultPipeline.batchSpriteCalls).toEqual([[sImg, sCam, parentMat]]);

    // 2. Dynamic `this.pipeline` binding parity when `this !== src`
    const sOtherBatch: unknown[][] = [];
    const lOtherBatch: unknown[][] = [];
    const fakeSrc = { id: 'external-src' };
    (sImg['renderWebGL'] as (...a: unknown[]) => void).call(
      { pipeline: { batchSprite: (...a: unknown[]) => sOtherBatch.push(a) } },
      {},
      fakeSrc,
      sCam,
      parentMat,
    );
    (lImg['renderWebGL'] as (...a: unknown[]) => void).call(
      { pipeline: { batchSprite: (...a: unknown[]) => lOtherBatch.push(a) } },
      {},
      fakeSrc,
      lCam,
      parentMat,
    );
    expect(lOtherBatch).toEqual([[fakeSrc, lCam, parentMat]]);
    expect(sOtherBatch).toEqual([[fakeSrc, sCam, parentMat]]);

    // 3. renderCanvas parity
    const sCanvasCalls: unknown[][] = [];
    const lCanvasCalls: unknown[][] = [];
    (sImg['renderCanvas'] as (...a: unknown[]) => void)(
      { batchSprite: (...a: unknown[]) => sCanvasCalls.push(a) },
      sImg,
      sCam,
      parentMat,
    );
    (lImg['renderCanvas'] as (...a: unknown[]) => void)(
      { batchSprite: (...a: unknown[]) => lCanvasCalls.push(a) },
      lImg,
      lCam,
      parentMat,
    );
    expect(lCanvasCalls).toEqual([[lImg, lImg['frame'], lCam, parentMat]]);
    expect(sCanvasCalls).toEqual([[sImg, sImg['frame'], sCam, parentMat]]);

    // 4. ImageFactory.js integration with slim Image + slim GameObjectFactory
    const proto: Record<string, unknown> = {};
    loadCjsModule(STOCK_IMAGE_FACTORY, {
      overrides: {
        'gameobjects/image/Image.js': SlimImage,
        'gameobjects/GameObjectFactory.js': {
          register(type: string, fn: unknown) {
            proto[type] = fn;
          },
        },
      },
    });
    const added: unknown[] = [];
    const factoryCtx = {
      scene: lEnv.scene,
      displayList: {
        add(c: unknown) {
          added.push(c);
          return c;
        },
      },
    };
    const imgViaFactory = (proto['image'] as (...a: unknown[]) => Record<string, unknown>).call(
      factoryCtx,
      50,
      60,
      'hero',
    );
    expect(added).toEqual([imgViaFactory]);
    expect(imgViaFactory instanceof SlimImage).toBe(true);
    expect(imgViaFactory['x']).toBe(50);
    expect(imgViaFactory['y']).toBe(60);
  });
});

describe('5. Vite slim-vs-full wiring and hygiene for all 3 W217 modules', () => {
  async function resolveWithPlugin(
    plugin: Plugin,
    source: string,
    importer?: string,
  ): Promise<string | null> {
    const hook = plugin.resolveId;
    const fn = typeof hook === 'function' ? hook : hook?.handler;
    if (!fn) return null;
    const result = await fn.call({} as never, source, importer, {
      attributes: {},
      isEntry: false,
    });
    if (typeof result === 'string') return result;
    if (result && typeof result === 'object' && 'id' in result) return String(result.id);
    return null;
  }

  it('intercepts all 3 modules in slim build + optimizeDeps, leaves full mode untouched, and passes static hygiene', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    const cases: Array<[string, string | undefined, string]> = [
      ['phaser/src/gameobjects/text/TextWebGLRenderer.js', undefined, PHASER_SLIM_TEXT_WEBGL_RENDERER],
      [
        './TextWebGLRenderer',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/text/TextRender.js`,
        PHASER_SLIM_TEXT_WEBGL_RENDERER,
      ],
      ['phaser/src/gameobjects/GetCalcMatrix.js', undefined, PHASER_SLIM_GET_CALC_MATRIX],
      [
        '../../../gameobjects/GetCalcMatrix',
        `${CONFIG_ROOT}/node_modules/phaser/src/renderer/canvas/utils/SetTransform.js`,
        PHASER_SLIM_GET_CALC_MATRIX,
      ],
      ['phaser/src/gameobjects/image/Image.js', undefined, PHASER_SLIM_IMAGE],
      [
        './Image',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/image/ImageFactory.js`,
        PHASER_SLIM_IMAGE,
      ],
    ];

    for (const [source, importer, expected] of cases) {
      expect(await resolveWithPlugin(plugin, source, importer)).toBe(norm(expected));
    }

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const buildPlugin = (slimCfg.plugins ?? []).find(
      (p) => p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
    ) as Plugin | undefined;
    expect(buildPlugin).toBeDefined();

    const optPlugins =
      (
        slimCfg.optimizeDeps as
          | { rolldownOptions?: { plugins?: Plugin[] } }
          | undefined
      )?.rolldownOptions?.plugins ?? [];
    const devPlugin = optPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(devPlugin).toBeDefined();

    const specPairs: Array<[string, string]> = [
      ['phaser/src/gameobjects/text/TextWebGLRenderer.js', PHASER_SLIM_TEXT_WEBGL_RENDERER],
      ['phaser/src/gameobjects/GetCalcMatrix.js', PHASER_SLIM_GET_CALC_MATRIX],
      ['phaser/src/gameobjects/image/Image.js', PHASER_SLIM_IMAGE],
    ];

    for (const [spec, expected] of specPairs) {
      expect(await resolveWithPlugin(buildPlugin!, spec)).toBe(norm(expected));
      expect(await resolveWithPlugin(devPlugin!, spec)).toBe(norm(expected));
    }

    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullHasSlimPlugin = (fullCfg.plugins ?? []).some(
      (p) => p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
    );
    expect(fullHasSlimPlugin).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();

    // Static hygiene: zero direct eventemitter3 requires, zero hardcoded local paths
    const localPathPattern = new RegExp('(?:^|[^A-Za-z])[A-Za-z]:[\\\\/](?:Users|learn' + '-data)', 'i');
    for (const filePath of [
      PHASER_SLIM_TEXT_WEBGL_RENDERER,
      PHASER_SLIM_GET_CALC_MATRIX,
      PHASER_SLIM_IMAGE,
    ]) {
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathPattern);
    }
  });
});
