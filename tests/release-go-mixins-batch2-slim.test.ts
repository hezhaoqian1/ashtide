import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_ALPHA_SINGLE,
  PHASER_SLIM_BLEND_MODE,
  PHASER_SLIM_COMPUTED_SIZE,
  PHASER_SLIM_CROP,
  PHASER_SLIM_FLIP,
  PHASER_SLIM_FRAME,
  PHASER_SLIM_SIZE,
  PHASER_SLIM_SIZE_COMPONENT,
  PHASER_SLIM_TEXTURE_CROP,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface LoadEnvOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
}

function loadCjsModule(absPath: string, options: LoadEnvOptions = {}): unknown {
  const cache = new Map<string, unknown>();
  const overrides = options.overrides ?? {};

  const sandbox: Record<string, unknown> = {
    console,
    Object,
    Array,
    Math,
    Number,
    String,
    Boolean,
    Symbol,
    Error,
    TypeError,
    ReferenceError,
    RegExp,
    isFinite,
    isNaN,
    ...(options.globals ?? {}),
  };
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
      if (spec in overrides) return overrides[spec];
      const target = resolveCjsPath(spec, filePath);
      const targetNorm = target.replace(/\\/g, '/');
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

function expectVmError(fn: () => void, name: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect((caught as { name?: string }).name).toBe(name);
}

const STOCK_CLASS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js');
const STOCK_SIZE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Size.js');
const STOCK_COMPUTED_SIZE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/ComputedSize.js',
);
const STOCK_CROP = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Crop.js');
const STOCK_FLIP = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Flip.js');
const STOCK_ALPHA_SINGLE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/AlphaSingle.js',
);
const STOCK_BLEND_MODE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/BlendMode.js',
);
const STOCK_TEXTURE_CROP = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/TextureCrop.js',
);
const STOCK_BLEND_MODES = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/BlendModes.js');

type PhaserClassCtor = new (def: Record<string, unknown>) => new (...args: unknown[]) => Record<
  string,
  unknown
>;

function loadClass(): PhaserClassCtor {
  return loadCjsModule(STOCK_CLASS) as PhaserClassCtor;
}

interface SizeFrameLike {
  realWidth: number;
  realHeight: number;
}

interface SizeInputLike {
  customHitArea: boolean;
  hitArea: { width: number; height: number } | null;
}

interface SizeHost {
  _sizeComponent: boolean;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  frame: SizeFrameLike | null | undefined;
  input?: SizeInputLike | null;
  displayWidth: number;
  displayHeight: number;
  setSizeToFrame(frame?: SizeFrameLike | boolean | null): SizeHost;
  setSize(width: number, height: number): SizeHost;
  setDisplaySize(width: number, height: number): SizeHost;
}

interface ComputedSizeHost {
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  displayWidth: number;
  displayHeight: number;
  setSize(width: number, height: number): ComputedSizeHost;
  setDisplaySize(width: number, height: number): ComputedSizeHost;
}

interface CropObject {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  width: number;
  height: number;
  x: number;
  y: number;
  flipX: boolean;
  flipY: boolean;
  cx: number;
  cy: number;
  cw: number;
  ch: number;
}

interface CropFrameLike {
  setCropUVs(
    crop: CropObject,
    x: unknown,
    y: unknown,
    width: unknown,
    height: unknown,
    flipX: boolean,
    flipY: boolean,
  ): void;
}

interface CropHost {
  texture: unknown;
  frame: CropFrameLike | null;
  isCropped: boolean;
  _crop: CropObject;
  flipX: boolean;
  flipY: boolean;
  setCrop(x?: unknown, y?: number, width?: number, height?: number): CropHost;
  resetCropObject(): CropObject;
}

interface FlipHost {
  flipX: unknown;
  flipY: unknown;
  toggleFlipX(): FlipHost;
  toggleFlipY(): FlipHost;
  setFlipX(value: unknown): FlipHost;
  setFlipY(value: unknown): FlipHost;
  setFlip(x: unknown, y?: unknown): FlipHost;
  resetFlip(): FlipHost;
}

interface AlphaSingleHost {
  renderFlags: number;
  _alpha: number;
  alpha: number;
  clearAlpha(): AlphaSingleHost;
  setAlpha(value?: number): AlphaSingleHost;
}

interface BlendModeHost {
  _blendMode: number;
  blendMode: unknown;
  setBlendMode(value: unknown): BlendModeHost;
}

describe('Phaser.Class mixin descriptor & inheritance parity (Size, ComputedSize, Crop, Flip, AlphaSingle, BlendMode)', () => {
  it('preserves exact mixin keys, enumerable/configurable object-literal accessors, multi-class reuse, and subclass overrides', () => {
    const Class = loadClass();
    const stockMixins = {
      Size: loadCjsModule(STOCK_SIZE) as Record<string, unknown>,
      ComputedSize: loadCjsModule(STOCK_COMPUTED_SIZE) as Record<string, unknown>,
      Crop: loadCjsModule(STOCK_CROP) as Record<string, unknown>,
      Flip: loadCjsModule(STOCK_FLIP) as Record<string, unknown>,
      AlphaSingle: loadCjsModule(STOCK_ALPHA_SINGLE) as Record<string, unknown>,
      BlendMode: loadCjsModule(STOCK_BLEND_MODE) as Record<string, unknown>,
    };
    const slimMixins = {
      Size: loadCjsModule(PHASER_SLIM_SIZE_COMPONENT) as Record<string, unknown>,
      ComputedSize: loadCjsModule(PHASER_SLIM_COMPUTED_SIZE) as Record<string, unknown>,
      Crop: loadCjsModule(PHASER_SLIM_CROP) as Record<string, unknown>,
      Flip: loadCjsModule(PHASER_SLIM_FLIP) as Record<string, unknown>,
      AlphaSingle: loadCjsModule(PHASER_SLIM_ALPHA_SINGLE) as Record<string, unknown>,
      BlendMode: loadCjsModule(PHASER_SLIM_BLEND_MODE) as Record<string, unknown>,
    };

    // 1. Raw mixin own keys match stock 1:1 BEFORE Phaser.Class
    for (const name of [
      'Size',
      'ComputedSize',
      'Crop',
      'Flip',
      'AlphaSingle',
      'BlendMode',
    ] as const) {
      expect(Object.keys(slimMixins[name]).sort()).toEqual(Object.keys(stockMixins[name]).sort());
    }

    // Size and ComputedSize must NOT share descriptor objects
    expect(slimMixins.Size.displayWidth).not.toBe(slimMixins.ComputedSize.displayWidth);
    expect(slimMixins.Size.displayHeight).not.toBe(slimMixins.ComputedSize.displayHeight);

    const accessorSpecs: Array<[keyof typeof stockMixins, string]> = [
      ['Size', 'displayWidth'],
      ['Size', 'displayHeight'],
      ['ComputedSize', 'displayWidth'],
      ['ComputedSize', 'displayHeight'],
      ['AlphaSingle', 'alpha'],
      ['BlendMode', 'blendMode'],
    ];

    for (const [mixinName, prop] of accessorSpecs) {
      const stockOwn = Object.getOwnPropertyDescriptor(stockMixins[mixinName], prop);
      const slimOwn = Object.getOwnPropertyDescriptor(slimMixins[mixinName], prop);
      expect(slimOwn?.enumerable).toBe(true);
      expect(slimOwn?.configurable).toBe(true);
      expect(slimOwn?.writable).toBe(true);
      expect(slimOwn?.enumerable).toBe(stockOwn?.enumerable);
      expect(slimOwn?.configurable).toBe(stockOwn?.configurable);
      const slimVal = slimOwn?.value as { get?: unknown; set?: unknown } | undefined;
      const stockVal = stockOwn?.value as { get?: unknown; set?: unknown } | undefined;
      expect(typeof slimVal?.get).toBe('function');
      expect(typeof slimVal?.set).toBe('function');
      expect(typeof stockVal?.get).toBe('function');
      expect(typeof stockVal?.set).toBe('function');
    }

    // 2. Mix into TWO separate Phaser.Class pairs (Size-based & ComputedSize-based) reusing mixins
    const StockFrameGO1 = new Class({
      Mixins: [
        stockMixins.Size,
        stockMixins.Crop,
        stockMixins.Flip,
        stockMixins.AlphaSingle,
        stockMixins.BlendMode,
      ],
      initialize: function () {},
    });
    const SlimFrameGO1 = new Class({
      Mixins: [
        slimMixins.Size,
        slimMixins.Crop,
        slimMixins.Flip,
        slimMixins.AlphaSingle,
        slimMixins.BlendMode,
      ],
      initialize: function () {},
    });
    const StockFrameGO2 = new Class({
      Mixins: [
        stockMixins.Size,
        stockMixins.Crop,
        stockMixins.Flip,
        stockMixins.AlphaSingle,
        stockMixins.BlendMode,
      ],
      initialize: function () {},
    });
    const SlimFrameGO2 = new Class({
      Mixins: [
        slimMixins.Size,
        slimMixins.Crop,
        slimMixins.Flip,
        slimMixins.AlphaSingle,
        slimMixins.BlendMode,
      ],
      initialize: function () {},
    });
    const StockComputedGO = new Class({
      Mixins: [stockMixins.ComputedSize, stockMixins.Crop, stockMixins.Flip],
      initialize: function () {},
    });
    const SlimComputedGO = new Class({
      Mixins: [slimMixins.ComputedSize, slimMixins.Crop, slimMixins.Flip],
      initialize: function () {},
    });

    for (const [StockCtor, SlimCtor, props] of [
      [StockFrameGO1, SlimFrameGO1, ['displayWidth', 'displayHeight', 'alpha', 'blendMode']],
      [StockFrameGO2, SlimFrameGO2, ['displayWidth', 'displayHeight', 'alpha', 'blendMode']],
      [StockComputedGO, SlimComputedGO, ['displayWidth', 'displayHeight']],
    ] as const) {
      expect(Object.keys(SlimCtor.prototype).sort()).toEqual(
        Object.keys(StockCtor.prototype).sort(),
      );

      for (const prop of props) {
        const stockDesc = Object.getOwnPropertyDescriptor(StockCtor.prototype, prop);
        const slimDesc = Object.getOwnPropertyDescriptor(SlimCtor.prototype, prop);
        expect(slimDesc).toBeDefined();
        expect(slimDesc?.enumerable).toBe(true);
        expect(slimDesc?.configurable).toBe(true);
        expect(slimDesc?.enumerable).toBe(stockDesc?.enumerable);
        expect(slimDesc?.configurable).toBe(stockDesc?.configurable);
        expect(typeof slimDesc?.get).toBe('function');
        expect(typeof slimDesc?.set).toBe('function');
        expect(typeof stockDesc?.get).toBe('function');
        expect(typeof stockDesc?.set).toBe('function');
      }
    }

    // 3. Subclass overriding EVERY accessor succeeds (proves configurable: true for Phaser.Class)
    const SlimFrameSub = new Class({
      Extends: SlimFrameGO1,
      displayWidth: {
        get() {
          return 111;
        },
        set(v: number) {
          (this as Record<string, unknown>)._dw = v;
        },
      },
      displayHeight: {
        get() {
          return 222;
        },
        set(v: number) {
          (this as Record<string, unknown>)._dh = v;
        },
      },
      alpha: {
        get() {
          return 0.33;
        },
        set(v: number) {
          (this as Record<string, unknown>)._a = v;
        },
      },
      blendMode: {
        get() {
          return 3;
        },
        set(v: number) {
          (this as Record<string, unknown>)._bm = v;
        },
      },
    });
    const frameSubInst = new SlimFrameSub();
    expect(frameSubInst.displayWidth).toBe(111);
    expect(frameSubInst.displayHeight).toBe(222);
    expect(frameSubInst.alpha).toBe(0.33);
    expect(frameSubInst.blendMode).toBe(3);

    const SlimComputedSub = new Class({
      Extends: SlimComputedGO,
      displayWidth: {
        get() {
          return 333;
        },
        set(v: number) {
          (this as Record<string, unknown>)._cdw = v;
        },
      },
      displayHeight: {
        get() {
          return 444;
        },
        set(v: number) {
          (this as Record<string, unknown>)._cdh = v;
        },
      },
    });
    const compSubInst = new SlimComputedSub();
    expect(compSubInst.displayWidth).toBe(333);
    expect(compSubInst.displayHeight).toBe(444);

    // 4. Default field values on fresh instances match stock 1:1
    const stockFrameInst = new StockFrameGO1();
    const slimFrameInst = new SlimFrameGO1();
    for (const field of [
      '_sizeComponent',
      'width',
      'height',
      'texture',
      'frame',
      'isCropped',
      'flipX',
      'flipY',
      '_alpha',
      '_blendMode',
    ]) {
      expect(slimFrameInst[field]).toBe(stockFrameInst[field]);
    }
    const stockCompInst = new StockComputedGO();
    const slimCompInst = new SlimComputedGO();
    expect(slimCompInst.width).toBe(stockCompInst.width);
    expect(slimCompInst.height).toBe(stockCompInst.height);
    expect(slimCompInst._sizeComponent).toBeUndefined();
    expect(stockCompInst._sizeComponent).toBeUndefined();
  });
});

describe('phaser-slim-size-component.cjs differential parity vs stock gameobjects/components/Size.js', () => {
  function makePair(frame: SizeFrameLike | null = { realWidth: 64, realHeight: 32 }): {
    stock: SizeHost;
    slim: SizeHost;
  } {
    const Class = loadClass();
    const StockSize = loadCjsModule(STOCK_SIZE) as Record<string, unknown>;
    const SlimSize = loadCjsModule(PHASER_SLIM_SIZE_COMPONENT) as Record<string, unknown>;
    const StockCtor = new Class({
      Mixins: [StockSize],
      initialize: function (this: SizeHost) {
        this.scaleX = 1;
        this.scaleY = 1;
        this.frame = frame ? { ...frame } : frame;
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimSize],
      initialize: function (this: SizeHost) {
        this.scaleX = 1;
        this.scaleY = 1;
        this.frame = frame ? { ...frame } : frame;
      },
    });
    return {
      stock: new StockCtor() as unknown as SizeHost,
      slim: new SlimCtor() as unknown as SizeHost,
    };
  }

  function snapshot(h: SizeHost) {
    return {
      _sizeComponent: h._sizeComponent,
      width: h.width,
      height: h.height,
      scaleX: h.scaleX,
      scaleY: h.scaleY,
      displayWidth: h.frame ? h.displayWidth : 'NO_FRAME',
      displayHeight: h.frame ? h.displayHeight : 'NO_FRAME',
    };
  }

  it('matches stock displayWidth/displayHeight (Math.abs, negative/zero/NaN/Infinity) and missing-frame errors', () => {
    const { stock, slim } = makePair({ realWidth: 64, realHeight: 32 });
    expect(snapshot(slim)).toEqual(snapshot(stock));

    const scalePairs: Array<[number, number]> = [
      [2, 3],
      [-2, -0.5],
      [0, -0],
      [Number.NaN, Infinity],
      [-Infinity, 1.5],
    ];
    for (const [sx, sy] of scalePairs) {
      stock.scaleX = sx;
      stock.scaleY = sy;
      slim.scaleX = sx;
      slim.scaleY = sy;
      expect(Object.is(slim.displayWidth, stock.displayWidth)).toBe(true);
      expect(Object.is(slim.displayHeight, stock.displayHeight)).toBe(true);
    }

    // Negative frame realWidth/realHeight still yields positive displayWidth/Height via Math.abs
    stock.frame = { realWidth: -40, realHeight: -20 };
    slim.frame = { realWidth: -40, realHeight: -20 };
    stock.scaleX = 2;
    stock.scaleY = -3;
    slim.scaleX = 2;
    slim.scaleY = -3;
    expect(slim.displayWidth).toBe(80);
    expect(slim.displayHeight).toBe(60);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // displayWidth/displayHeight setters & setDisplaySize
    stock.frame = { realWidth: 50, realHeight: 25 };
    slim.frame = { realWidth: 50, realHeight: 25 };
    for (const [dw, dh] of [
      [100, 75],
      [-50, 0],
      [Number.NaN, Infinity],
    ] as Array<[number, number]>) {
      expect(slim.setDisplaySize(dw, dh)).toBe(slim);
      expect(stock.setDisplaySize(dw, dh)).toBe(stock);
      expect(Object.is(slim.scaleX, stock.scaleX)).toBe(true);
      expect(Object.is(slim.scaleY, stock.scaleY)).toBe(true);
      expect(Object.is(slim.displayWidth, stock.displayWidth)).toBe(true);
      expect(Object.is(slim.displayHeight, stock.displayHeight)).toBe(true);
    }

    // Division by zero frame dimensions
    stock.frame = { realWidth: 0, realHeight: 0 };
    slim.frame = { realWidth: 0, realHeight: 0 };
    stock.displayWidth = 10;
    slim.displayWidth = 10;
    stock.displayHeight = 0;
    slim.displayHeight = 0;
    expect(Object.is(slim.scaleX, stock.scaleX)).toBe(true);
    expect(Object.is(slim.scaleY, stock.scaleY)).toBe(true);
    expect(slim.scaleX).toBe(Infinity);
    expect(Number.isNaN(slim.scaleY)).toBe(true);

    // Null frame throws TypeError on displayWidth/Height get & set
    stock.frame = null;
    slim.frame = null;
    expectVmError(() => void stock.displayWidth, 'TypeError');
    expectVmError(() => void slim.displayWidth, 'TypeError');
    expectVmError(() => {
      stock.displayHeight = 10;
    }, 'TypeError');
    expectVmError(() => {
      slim.displayHeight = 10;
    }, 'TypeError');
  });

  it('matches stock setSize, setDisplaySize routing, and setSizeToFrame (default/explicit frame, input.hitArea, customHitArea)', () => {
    const { stock, slim } = makePair({ realWidth: 120, realHeight: 80 });

    // setSize updates width/height without touching scale
    stock.scaleX = 2;
    stock.scaleY = 3;
    slim.scaleX = 2;
    slim.scaleY = 3;
    expect(slim.setSize(45, 55)).toBe(slim);
    expect(stock.setSize(45, 55)).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // setSizeToFrame with omitted, false, null -> falls back to this.frame
    for (const arg of [undefined, false, null] as const) {
      expect(slim.setSizeToFrame(arg)).toBe(slim);
      expect(stock.setSizeToFrame(arg)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // setSizeToFrame with explicit frame does NOT overwrite this.frame and does NOT call setSize
    let stockSetSizeCalls = 0;
    let slimSetSizeCalls = 0;
    const origStockSetSize = stock.setSize.bind(stock);
    const origSlimSetSize = slim.setSize.bind(slim);
    stock.setSize = (...a) => {
      stockSetSizeCalls += 1;
      return origStockSetSize(...a);
    };
    slim.setSize = (...a) => {
      slimSetSizeCalls += 1;
      return origSlimSetSize(...a);
    };

    const altFrame = { realWidth: 300, realHeight: 150 };
    expect(slim.setSizeToFrame(altFrame)).toBe(slim);
    expect(stock.setSizeToFrame(altFrame)).toBe(stock);
    expect(slim.width).toBe(300);
    expect(slim.height).toBe(150);
    expect(slim.frame?.realWidth).toBe(120);
    expect(slimSetSizeCalls).toBe(0);
    expect(slimSetSizeCalls).toBe(stockSetSizeCalls);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // input with customHitArea === false updates hitArea
    stock.input = { customHitArea: false, hitArea: { width: 1, height: 2 } };
    slim.input = { customHitArea: false, hitArea: { width: 1, height: 2 } };
    stock.setSizeToFrame();
    slim.setSizeToFrame();
    expect(slim.input.hitArea).toEqual({ width: 120, height: 80 });
    expect(slim.input.hitArea).toEqual(stock.input.hitArea);

    // input with customHitArea === true leaves hitArea untouched
    stock.input = { customHitArea: true, hitArea: { width: 7, height: 9 } };
    slim.input = { customHitArea: true, hitArea: { width: 7, height: 9 } };
    stock.setSizeToFrame(altFrame);
    slim.setSizeToFrame(altFrame);
    expect(slim.input.hitArea).toEqual({ width: 7, height: 9 });
    expect(slim.input.hitArea).toEqual(stock.input.hitArea);

    // input with customHitArea === false and null hitArea throws TypeError
    stock.input = { customHitArea: false, hitArea: null };
    slim.input = { customHitArea: false, hitArea: null };
    expectVmError(() => stock.setSizeToFrame(), 'TypeError');
    expectVmError(() => slim.setSizeToFrame(), 'TypeError');

    // Missing both arg and this.frame throws TypeError
    stock.input = null;
    slim.input = null;
    stock.frame = null;
    slim.frame = null;
    expectVmError(() => stock.setSizeToFrame(), 'TypeError');
    expectVmError(() => slim.setSizeToFrame(), 'TypeError');
  });
});

describe('phaser-slim-computed-size.cjs differential parity vs stock gameobjects/components/ComputedSize.js', () => {
  function makePair(): { stock: ComputedSizeHost; slim: ComputedSizeHost } {
    const Class = loadClass();
    const StockComp = loadCjsModule(STOCK_COMPUTED_SIZE) as Record<string, unknown>;
    const SlimComp = loadCjsModule(PHASER_SLIM_COMPUTED_SIZE) as Record<string, unknown>;
    const StockCtor = new Class({
      Mixins: [StockComp],
      initialize: function (this: ComputedSizeHost) {
        this.scaleX = 1;
        this.scaleY = 1;
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimComp],
      initialize: function (this: ComputedSizeHost) {
        this.scaleX = 1;
        this.scaleY = 1;
      },
    });
    return {
      stock: new StockCtor() as unknown as ComputedSizeHost,
      slim: new SlimCtor() as unknown as ComputedSizeHost,
    };
  }

  it('matches stock setSize, setDisplaySize, displayWidth/Height (signed without Math.abs, -0, zero division, NaN)', () => {
    const { stock, slim } = makePair();
    expect(slim.width).toBe(0);
    expect(slim.height).toBe(0);
    expect(slim.displayWidth).toBe(0);
    expect(slim.displayHeight).toBe(0);

    // Signed displayWidth/displayHeight (NO Math.abs!)
    expect(slim.setSize(80, 40)).toBe(slim);
    expect(stock.setSize(80, 40)).toBe(stock);
    for (const [sx, sy] of [
      [1, 1],
      [2.5, 0.5],
      [-2, -3],
      [-0, 0],
      [Number.NaN, Infinity],
    ] as Array<[number, number]>) {
      stock.scaleX = sx;
      stock.scaleY = sy;
      slim.scaleX = sx;
      slim.scaleY = sy;
      expect(Object.is(slim.displayWidth, stock.displayWidth)).toBe(true);
      expect(Object.is(slim.displayHeight, stock.displayHeight)).toBe(true);
    }
    stock.scaleX = -2;
    slim.scaleX = -2;
    expect(slim.displayWidth).toBe(-160);

    // setDisplaySize updates scaleX/scaleY via accessors
    for (const [dw, dh] of [
      [160, 20],
      [-40, -80],
      [0, Number.NaN],
    ] as Array<[number, number]>) {
      expect(slim.setDisplaySize(dw, dh)).toBe(slim);
      expect(stock.setDisplaySize(dw, dh)).toBe(stock);
      expect(Object.is(slim.scaleX, stock.scaleX)).toBe(true);
      expect(Object.is(slim.scaleY, stock.scaleY)).toBe(true);
    }

    // Division by zero width/height
    stock.setSize(0, 0);
    slim.setSize(0, 0);
    stock.setDisplaySize(25, 0);
    slim.setDisplaySize(25, 0);
    expect(Object.is(slim.scaleX, stock.scaleX)).toBe(true);
    expect(Object.is(slim.scaleY, stock.scaleY)).toBe(true);
    expect(slim.scaleX).toBe(Infinity);
    expect(Number.isNaN(slim.scaleY)).toBe(true);

    // Verify setDisplaySize routes through displayWidth/displayHeight accessors
    const log: string[] = [];
    Object.defineProperty(slim, 'displayWidth', {
      set(v: number) {
        log.push(`w:${v}`);
      },
    });
    Object.defineProperty(slim, 'displayHeight', {
      set(v: number) {
        log.push(`h:${v}`);
      },
    });
    expect(slim.setDisplaySize(12, 34)).toBe(slim);
    expect(log).toEqual(['w:12', 'h:34']);
  });
});

describe('phaser-slim-crop.cjs differential parity vs stock Crop.js & TextureCrop integration', () => {
  function makePair(): {
    stock: CropHost;
    slim: CropHost;
    stockCalls: unknown[][];
    slimCalls: unknown[][];
  } {
    const Class = loadClass();
    const StockCrop = loadCjsModule(STOCK_CROP) as Record<string, unknown>;
    const SlimCrop = loadCjsModule(PHASER_SLIM_CROP) as Record<string, unknown>;
    const stockCalls: unknown[][] = [];
    const slimCalls: unknown[][] = [];

    const StockCtor = new Class({
      Mixins: [StockCrop],
      initialize: function (this: CropHost) {
        this._crop = this.resetCropObject();
        this.flipX = false;
        this.flipY = false;
        this.frame = {
          setCropUVs(...args: unknown[]) {
            stockCalls.push(args);
          },
        };
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimCrop],
      initialize: function (this: CropHost) {
        this._crop = this.resetCropObject();
        this.flipX = false;
        this.flipY = false;
        this.frame = {
          setCropUVs(...args: unknown[]) {
            slimCalls.push(args);
          },
        };
      },
    });
    return {
      stock: new StockCtor() as unknown as CropHost,
      slim: new SlimCtor() as unknown as CropHost,
      stockCalls,
      slimCalls,
    };
  }

  it('matches stock defaults, resetCropObject freshness, numeric/rect/getter/null/no-frame/throwing setCrop', () => {
    const { stock, slim, stockCalls, slimCalls } = makePair();

    // Defaults & resetCropObject
    expect(slim.texture).toBeNull();
    expect(slim.isCropped).toBe(false);
    expect(slim._crop).toEqual(stock._crop);
    expect(slim._crop).toEqual({
      u0: 0,
      v0: 0,
      u1: 0,
      v1: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      flipX: false,
      flipY: false,
      cx: 0,
      cy: 0,
      cw: 0,
      ch: 0,
    });
    const freshA = slim.resetCropObject();
    const freshB = slim.resetCropObject();
    expect(freshA).not.toBe(freshB);
    freshA.u0 = 0.5;
    expect(freshB.u0).toBe(0);

    // Numeric arguments + flipX/flipY forwarding
    stock.flipX = true;
    stock.flipY = false;
    slim.flipX = true;
    slim.flipY = false;
    expect(slim.setCrop(10, 20, 30, 40)).toBe(slim);
    expect(stock.setCrop(10, 20, 30, 40)).toBe(stock);
    expect(slim.isCropped).toBe(true);
    expect(slim.isCropped).toBe(stock.isCropped);
    expect(slimCalls[0]!.slice(1)).toEqual(stockCalls[0]!.slice(1));
    expect(slimCalls[0]![0]).toBe(slim._crop);

    // NaN is typeof 'number'
    slim.setCrop(Number.NaN, 1, 2, 3);
    stock.setCrop(Number.NaN, 1, 2, 3);
    expect(slimCalls[1]!.slice(1)).toEqual(stockCalls[1]!.slice(1));

    // Rectangle object with property-read order verification (x -> y -> width -> height)
    const stockOrder: string[] = [];
    const slimOrder: string[] = [];
    const makeTrackedRect = (order: string[]) => ({
      get x() {
        order.push('x');
        return 4;
      },
      get y() {
        order.push('y');
        return 8;
      },
      get width() {
        order.push('width');
        return 16;
      },
      get height() {
        order.push('height');
        return 32;
      },
    });
    stock.flipY = true;
    slim.flipY = true;
    expect(slim.setCrop(makeTrackedRect(slimOrder))).toBe(slim);
    expect(stock.setCrop(makeTrackedRect(stockOrder))).toBe(stock);
    expect(slimOrder).toEqual(['x', 'y', 'width', 'height']);
    expect(slimOrder).toEqual(stockOrder);
    expect(slimCalls[2]!.slice(1)).toEqual(stockCalls[2]!.slice(1));

    // Non-number primitive (false) extracts undefined fields
    slim.setCrop(false);
    stock.setCrop(false);
    expect(slimCalls[3]!.slice(1)).toEqual(stockCalls[3]!.slice(1));

    // Undefined resets isCropped = false without calling setCropUVs
    const countBefore = slimCalls.length;
    expect(slim.setCrop()).toBe(slim);
    expect(stock.setCrop()).toBe(stock);
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);
    expect(slimCalls.length).toBe(countBefore);

    // null rect with frame present throws TypeError and preserves isCropped
    expectVmError(() => stock.setCrop(null), 'TypeError');
    expectVmError(() => slim.setCrop(null), 'TypeError');
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);

    // Throwing setCropUVs preserves isCropped = false
    stock.frame = {
      setCropUVs() {
        throw new Error('boom');
      },
    };
    slim.frame = {
      setCropUVs() {
        throw new Error('boom');
      },
    };
    expectVmError(() => stock.setCrop(1, 2, 3, 4), 'Error');
    expectVmError(() => slim.setCrop(1, 2, 3, 4), 'Error');
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);

    // Missing frame: setCrop(args) and setCrop(null) are no-ops preserving current isCropped; setCrop() clears it
    stock.frame = null;
    slim.frame = null;
    stock.isCropped = false;
    slim.isCropped = false;
    expect(slim.setCrop(1, 2, 3, 4)).toBe(slim);
    expect(stock.setCrop(1, 2, 3, 4)).toBe(stock);
    expect(slim.setCrop(null)).toBe(slim);
    expect(stock.setCrop(null)).toBe(stock);
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);

    stock.isCropped = true;
    slim.isCropped = true;
    slim.setCrop(1, 2, 3, 4);
    stock.setCrop(1, 2, 3, 4);
    expect(slim.isCropped).toBe(true);
    expect(slim.isCropped).toBe(stock.isCropped);

    slim.setCrop();
    stock.setCrop();
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);
  });

  it('integrates seamlessly with phaser-slim-texture-crop.cjs, phaser-slim-size-component.cjs, and phaser-slim-flip.cjs', () => {
    const Class = loadClass();
    const SlimFrame = loadCjsModule(PHASER_SLIM_FRAME) as new (
      texture: unknown,
      name: string,
      sourceIndex: number,
      x: number,
      y: number,
      width: number,
      height: number,
    ) => {
      realWidth: number;
      realHeight: number;
      cutWidth: number;
      cutHeight: number;
      setCropUVs: (...args: unknown[]) => unknown;
      updateCropUVs: (...args: unknown[]) => unknown;
    };

    const SlimCrop = loadCjsModule(PHASER_SLIM_CROP) as Record<string, unknown>;
    const SlimTextureCrop = loadCjsModule(PHASER_SLIM_TEXTURE_CROP, {
      overrides: {
        'gameobjects/components/Crop.js': SlimCrop,
        'textures/Frame.js': SlimFrame,
      },
    }) as Record<string, unknown>;
    const SlimSize = loadCjsModule(PHASER_SLIM_SIZE_COMPONENT) as Record<string, unknown>;
    const SlimFlip = loadCjsModule(PHASER_SLIM_FLIP) as Record<string, unknown>;

    const StockTextureCrop = loadCjsModule(STOCK_TEXTURE_CROP, {
      overrides: { 'textures/Frame.js': SlimFrame },
    }) as Record<string, unknown>;
    const StockSize = loadCjsModule(STOCK_SIZE) as Record<string, unknown>;
    const StockFlip = loadCjsModule(STOCK_FLIP) as Record<string, unknown>;

    // Verify SlimTextureCrop inherits slim Crop's setCrop & resetCropObject functions
    expect(SlimTextureCrop.setCrop).toBe(SlimCrop.setCrop);
    expect(SlimTextureCrop.resetCropObject).toBe(SlimCrop.resetCropObject);

    const makeFakeTexture = (key: string) => {
      const source = { width: 128, height: 64, glTexture: null, scaleMode: 0 };
      const tex: {
        key: string;
        source: typeof source[];
        frames: Record<string, InstanceType<typeof SlimFrame>>;
        get(name?: string): InstanceType<typeof SlimFrame>;
      } = {
        key,
        source: [source],
        frames: {},
        get(name = '__BASE') {
          return this.frames[name]!;
        },
      };
      tex.frames['__BASE'] = new SlimFrame(tex, '__BASE', 0, 0, 0, 128, 64);
      tex.frames['sub'] = new SlimFrame(tex, 'sub', 0, 16, 8, 64, 32);
      return tex;
    };

    const makeScene = () => {
      const atlas = makeFakeTexture('atlas');
      return {
        sys: {
          textures: {
            get(key: string) {
              return key === 'atlas' ? atlas : null;
            },
          },
        },
      };
    };

    interface ImageLike {
      scene: unknown;
      renderFlags: number;
      width: number;
      height: number;
      scaleX: number;
      scaleY: number;
      displayWidth: number;
      displayHeight: number;
      isCropped: boolean;
      flipX: boolean;
      flipY: boolean;
      _crop: CropObject;
      resetCropObject(): CropObject;
      setTexture(key: string, frame?: string): this;
      setFrame(frame?: unknown, updateSize?: boolean, updateOrigin?: boolean): this;
      setFlip(x: boolean, y: boolean): this;
      resetFlip(): this;
      setCrop(x?: unknown, y?: number, width?: number, height?: number): this;
      setDisplaySize(width: number, height: number): this;
    }

    const StockImgCtor = new Class({
      Mixins: [StockTextureCrop, StockSize, StockFlip],
      initialize: function (this: ImageLike, scene: unknown) {
        this.scene = scene;
        this.scaleX = 1;
        this.scaleY = 1;
        this.renderFlags = 15;
        this._crop = this.resetCropObject();
      },
    });
    const SlimImgCtor = new Class({
      Mixins: [SlimTextureCrop, SlimSize, SlimFlip],
      initialize: function (this: ImageLike, scene: unknown) {
        this.scene = scene;
        this.scaleX = 1;
        this.scaleY = 1;
        this.renderFlags = 15;
        this._crop = this.resetCropObject();
      },
    });

    const stockImg = new StockImgCtor(makeScene()) as unknown as ImageLike;
    const slimImg = new SlimImgCtor(makeScene()) as unknown as ImageLike;

    const snap = (g: ImageLike) => ({
      width: g.width,
      height: g.height,
      displayWidth: g.displayWidth,
      displayHeight: g.displayHeight,
      isCropped: g.isCropped,
      flipX: g.flipX,
      flipY: g.flipY,
      renderFlags: g.renderFlags,
      crop: { ...g._crop },
    });

    stockImg.setTexture('atlas').setFlip(true, false).setCrop(10, 8, 40, 20);
    slimImg.setTexture('atlas').setFlip(true, false).setCrop(10, 8, 40, 20);
    expect(snap(slimImg)).toEqual(snap(stockImg));
    expect(slimImg.width).toBe(128);
    expect(slimImg.height).toBe(64);
    expect(slimImg.isCropped).toBe(true);

    // Switching frame while cropped re-runs updateCropUVs and setSizeToFrame
    stockImg.setFrame('sub');
    slimImg.setFrame('sub');
    expect(snap(slimImg)).toEqual(snap(stockImg));
    expect(slimImg.width).toBe(64);
    expect(slimImg.height).toBe(32);

    // Rectangle crop + clear crop
    stockImg.setCrop({ x: 4, y: 4, width: 24, height: 16 }).setDisplaySize(128, 64);
    slimImg.setCrop({ x: 4, y: 4, width: 24, height: 16 }).setDisplaySize(128, 64);
    expect(snap(slimImg)).toEqual(snap(stockImg));

    stockImg.setCrop().resetFlip();
    slimImg.setCrop().resetFlip();
    expect(snap(slimImg)).toEqual(snap(stockImg));
    expect(slimImg.isCropped).toBe(false);
  });
});

describe('phaser-slim-flip.cjs differential parity vs stock gameobjects/components/Flip.js', () => {
  function makePair(): { stock: FlipHost; slim: FlipHost } {
    const Class = loadClass();
    const StockFlip = loadCjsModule(STOCK_FLIP) as Record<string, unknown>;
    const SlimFlip = loadCjsModule(PHASER_SLIM_FLIP) as Record<string, unknown>;
    const StockCtor = new Class({ Mixins: [StockFlip], initialize: function () {} });
    const SlimCtor = new Class({ Mixins: [SlimFlip], initialize: function () {} });
    return {
      stock: new StockCtor() as unknown as FlipHost,
      slim: new SlimCtor() as unknown as FlipHost,
    };
  }

  function snapshot(h: FlipHost) {
    return { flipX: h.flipX, flipY: h.flipY };
  }

  it('matches stock toggleFlipX/Y, setFlipX/Y, setFlip, and resetFlip including non-boolean values and direct assignment', () => {
    const { stock, slim } = makePair();
    expect(snapshot(slim)).toEqual({ flipX: false, flipY: false });
    expect(snapshot(slim)).toEqual(snapshot(stock));

    expect(slim.toggleFlipX()).toBe(slim);
    expect(stock.toggleFlipX()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    expect(slim.toggleFlipY()).toBe(slim);
    expect(stock.toggleFlipY()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    expect(slim.toggleFlipX()).toBe(slim);
    expect(stock.toggleFlipX()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // Exact non-coercing assignment on setFlipX/Y and setFlip
    for (const val of [true, false, 1, 0, '', null, undefined]) {
      expect(slim.setFlipX(val)).toBe(slim);
      expect(stock.setFlipX(val)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));

      expect(slim.setFlipY(val)).toBe(slim);
      expect(stock.setFlipY(val)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    expect(slim.setFlip(true, false)).toBe(slim);
    expect(stock.setFlip(true, false)).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    expect(slim.setFlip(true)).toBe(slim);
    expect(stock.setFlip(true)).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // Verify resetFlip/toggleFlip do NOT invoke setFlip/setFlipX/setFlipY
    let slimIndirectCalls = 0;
    let stockIndirectCalls = 0;
    const origSlimSetFlip = slim.setFlip.bind(slim);
    const origStockSetFlip = stock.setFlip.bind(stock);
    slim.setFlip = (...a) => {
      slimIndirectCalls += 1;
      return origSlimSetFlip(...a);
    };
    stock.setFlip = (...a) => {
      stockIndirectCalls += 1;
      return origStockSetFlip(...a);
    };

    expect(slim.resetFlip()).toBe(slim);
    expect(stock.resetFlip()).toBe(stock);
    expect(snapshot(slim)).toEqual({ flipX: false, flipY: false });
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slimIndirectCalls).toBe(0);
    expect(slimIndirectCalls).toBe(stockIndirectCalls);
  });
});

describe('phaser-slim-alpha-single.cjs differential parity vs stock gameobjects/components/AlphaSingle.js', () => {
  function makePair(): { stock: AlphaSingleHost; slim: AlphaSingleHost } {
    const Class = loadClass();
    const StockAlphaSingle = loadCjsModule(STOCK_ALPHA_SINGLE) as Record<string, unknown>;
    const SlimAlphaSingle = loadCjsModule(PHASER_SLIM_ALPHA_SINGLE) as Record<string, unknown>;
    const StockCtor = new Class({
      Mixins: [StockAlphaSingle],
      initialize: function (this: AlphaSingleHost) {
        this.renderFlags = 15;
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimAlphaSingle],
      initialize: function (this: AlphaSingleHost) {
        this.renderFlags = 15;
      },
    });
    return {
      stock: new StockCtor() as unknown as AlphaSingleHost,
      slim: new SlimCtor() as unknown as AlphaSingleHost,
    };
  }

  function snapshot(h: AlphaSingleHost) {
    return {
      renderFlags: h.renderFlags,
      _alpha: h._alpha,
      alpha: h.alpha,
    };
  }

  it('matches stock alpha accessor, setAlpha, clearAlpha, Clamp, NaN, and renderFlags bit 2 masking', () => {
    const { stock, slim } = makePair();
    expect(snapshot(slim)).toEqual({ renderFlags: 15, _alpha: 1, alpha: 1 });
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // setAlpha across boundary/clamp/NaN/undefined values preserving other renderFlags bits
    const values: Array<number | undefined> = [
      0,
      -0,
      -0.5,
      -Infinity,
      0.25,
      1,
      1.75,
      Infinity,
      0,
      Number.NaN,
      0,
      undefined,
    ];
    for (const val of values) {
      stock.renderFlags = 13; // bits 1, 4, 8 set; bit 2 clear
      slim.renderFlags = 13;
      expect(slim.setAlpha(val)).toBe(slim);
      expect(stock.setAlpha(val)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Direct alpha setter with undefined clamps to NaN and sets bit 2
    stock.renderFlags = 13;
    slim.renderFlags = 13;
    stock.alpha = undefined as unknown as number;
    slim.alpha = undefined as unknown as number;
    expect(Number.isNaN(slim._alpha)).toBe(true);
    expect(slim.renderFlags).toBe(15);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // clearAlpha delegates to setAlpha(1) and restores bit 2 without touching bits 1, 4, 8
    stock.renderFlags = 9;
    slim.renderFlags = 9;
    stock.setAlpha(0);
    slim.setAlpha(0);
    expect(slim.renderFlags).toBe(9);

    let slimSetAlphaCalls = 0;
    let stockSetAlphaCalls = 0;
    const origSlimSetAlpha = slim.setAlpha.bind(slim);
    const origStockSetAlpha = stock.setAlpha.bind(stock);
    slim.setAlpha = (v?: number) => {
      slimSetAlphaCalls += 1;
      return origSlimSetAlpha(v);
    };
    stock.setAlpha = (v?: number) => {
      stockSetAlphaCalls += 1;
      return origStockSetAlpha(v);
    };

    expect(slim.clearAlpha()).toBe(slim);
    expect(stock.clearAlpha()).toBe(stock);
    expect(slim.renderFlags).toBe(11);
    expect(slimSetAlphaCalls).toBe(1);
    expect(slimSetAlphaCalls).toBe(stockSetAlphaCalls);
    expect(snapshot(slim)).toEqual(snapshot(stock));
  });
});

describe('phaser-slim-blend-mode.cjs differential parity vs stock gameobjects/components/BlendMode.js', () => {
  function makePair(): {
    stock: BlendModeHost;
    slim: BlendModeHost;
    blendModes: Record<string, number>;
  } {
    const Class = loadClass();
    const StockBlend = loadCjsModule(STOCK_BLEND_MODE) as Record<string, unknown>;
    const SlimBlend = loadCjsModule(PHASER_SLIM_BLEND_MODE) as Record<string, unknown>;
    const blendModes = loadCjsModule(STOCK_BLEND_MODES) as Record<string, number>;
    const StockCtor = new Class({ Mixins: [StockBlend], initialize: function () {} });
    const SlimCtor = new Class({ Mixins: [SlimBlend], initialize: function () {} });
    return {
      stock: new StockCtor() as unknown as BlendModeHost,
      slim: new SlimCtor() as unknown as BlendModeHost,
      blendModes,
    };
  }

  function snapshot(h: BlendModeHost) {
    return { _blendMode: h._blendMode, blendMode: h.blendMode };
  }

  it('matches stock default, every BlendModes string key & constant, SKIP_CHECK (-1), < -1 guard, | 0 coercion, and edge cases', () => {
    const { stock, slim, blendModes } = makePair();
    expect(slim._blendMode).toBe(blendModes.NORMAL);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // Every official BlendModes key by string AND by numeric value
    for (const [key, num] of Object.entries(blendModes)) {
      expect(slim.setBlendMode(key)).toBe(slim);
      expect(stock.setBlendMode(key)).toBe(stock);
      expect(slim.blendMode).toBe(num);
      expect(snapshot(slim)).toEqual(snapshot(stock));

      slim.blendMode = 0;
      stock.blendMode = 0;
      slim.blendMode = num;
      stock.blendMode = num;
      expect(slim.blendMode).toBe(num);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Explicit SKIP_CHECK (-1) accepted, while < -1 leaves previous _blendMode untouched
    slim.setBlendMode(3);
    stock.setBlendMode(3);
    for (const bad of [-2, -100, -2.1, 2147483648]) {
      slim.setBlendMode(bad);
      stock.setBlendMode(bad);
      expect(slim.blendMode).toBe(3);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Float truncation, lowercase/unknown/prototype string keys, and JS coercion edge cases
    const edgeValues: unknown[] = [
      -1,
      -1.9,
      -0.9,
      1.9,
      4.99,
      'SKIP_CHECK',
      'ADD',
      'add',
      'normal',
      'UNKNOWN_MODE',
      '',
      '2',
      'toString',
      Number.NaN,
      undefined,
      null,
      Infinity,
      -Infinity,
      true,
      false,
      { valueOf: () => 5 },
      { valueOf: () => -5 },
    ];
    for (const val of edgeValues) {
      stock.setBlendMode(2);
      slim.setBlendMode(2);
      stock.setBlendMode(val);
      slim.setBlendMode(val);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Symbol throws TypeError during | 0 coercion (matches stock)
    expectVmError(() => stock.setBlendMode(Symbol('bm')), 'TypeError');
    expectVmError(() => slim.setBlendMode(Symbol('bm')), 'TypeError');
  });
});

describe('Vite slim-vs-full wiring and hygiene for GO Mixins Batch 2', () => {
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

  it('intercepts all 6 modules in slim build + optimizeDeps, preserves structs/Size separation, leaves full mode untouched, and passes hygiene checks', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    const componentsIndexImporter = `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`;

    const cases: Array<[string, string | undefined, string]> = [
      ['phaser/src/gameobjects/components/Size.js', undefined, PHASER_SLIM_SIZE_COMPONENT],
      ['phaser/src/gameobjects/components/Size', undefined, PHASER_SLIM_SIZE_COMPONENT],
      ['./Size', componentsIndexImporter, PHASER_SLIM_SIZE_COMPONENT],
      // structs/Size.js MUST still resolve to PHASER_SLIM_SIZE (NOT PHASER_SLIM_SIZE_COMPONENT)
      ['phaser/src/structs/Size.js', undefined, PHASER_SLIM_SIZE],
      [
        '../structs/Size',
        `${CONFIG_ROOT}/node_modules/phaser/src/scale/ScaleManager.js`,
        PHASER_SLIM_SIZE,
      ],
      ['phaser/src/gameobjects/components/ComputedSize.js', undefined, PHASER_SLIM_COMPUTED_SIZE],
      ['./ComputedSize', componentsIndexImporter, PHASER_SLIM_COMPUTED_SIZE],
      ['./phaser-slim-computed-size.cjs', PHASER_SLIM_SIZE_COMPONENT, PHASER_SLIM_COMPUTED_SIZE],
      ['phaser/src/gameobjects/components/Crop.js', undefined, PHASER_SLIM_CROP],
      ['./Crop', componentsIndexImporter, PHASER_SLIM_CROP],
      ['phaser/src/gameobjects/components/Flip.js', undefined, PHASER_SLIM_FLIP],
      ['./Flip', componentsIndexImporter, PHASER_SLIM_FLIP],
      ['phaser/src/gameobjects/components/AlphaSingle.js', undefined, PHASER_SLIM_ALPHA_SINGLE],
      ['./AlphaSingle', componentsIndexImporter, PHASER_SLIM_ALPHA_SINGLE],
      ['phaser/src/gameobjects/components/BlendMode.js', undefined, PHASER_SLIM_BLEND_MODE],
      ['./BlendMode', componentsIndexImporter, PHASER_SLIM_BLEND_MODE],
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
      ['phaser/src/gameobjects/components/Size.js', PHASER_SLIM_SIZE_COMPONENT],
      ['phaser/src/gameobjects/components/ComputedSize.js', PHASER_SLIM_COMPUTED_SIZE],
      ['phaser/src/gameobjects/components/Crop.js', PHASER_SLIM_CROP],
      ['phaser/src/gameobjects/components/Flip.js', PHASER_SLIM_FLIP],
      ['phaser/src/gameobjects/components/AlphaSingle.js', PHASER_SLIM_ALPHA_SINGLE],
      ['phaser/src/gameobjects/components/BlendMode.js', PHASER_SLIM_BLEND_MODE],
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
    const localPathPattern = new RegExp(
      '(?:^|[^A-Za-z])[A-Za-z]:[\\\\/](?:Users|learn' + '-data)',
      'i',
    );
    for (const filePath of [
      PHASER_SLIM_SIZE_COMPONENT,
      PHASER_SLIM_COMPUTED_SIZE,
      PHASER_SLIM_CROP,
      PHASER_SLIM_FLIP,
      PHASER_SLIM_ALPHA_SINGLE,
      PHASER_SLIM_BLEND_MODE,
    ]) {
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathPattern);
    }

    // [R225-4 P2] Method arity parity for AlphaSingle.setAlpha vs stock Phaser 3.90
    const stockAlphaSingle = loadCjsModule(STOCK_ALPHA_SINGLE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimAlphaSingle = loadCjsModule(PHASER_SLIM_ALPHA_SINGLE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    expect(slimAlphaSingle.setAlpha!.length).toBe(stockAlphaSingle.setAlpha!.length);
  });
});
