import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_ALPHA,
  PHASER_SLIM_DEPTH,
  PHASER_SLIM_GET_TEXT_SIZE,
  PHASER_SLIM_ORIGIN,
  PHASER_SLIM_TEXT,
  PHASER_SLIM_TEXT_STYLE,
  PHASER_SLIM_TINT,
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

function expectVmError(fn: () => void, name: string, msgPattern?: RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect((caught as { name?: string }).name).toBe(name);
  if (msgPattern) {
    expect((caught as { message?: string }).message ?? '').toMatch(msgPattern);
  }
}

const STOCK_CLASS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js');
const STOCK_ALPHA = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Alpha.js');
const STOCK_ORIGIN = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/Origin.js',
);
const STOCK_TINT = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Tint.js');
const STOCK_DEPTH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Depth.js');
const STOCK_GET_TEXT_SIZE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/text/GetTextSize.js',
);

type PhaserClassCtor = new (def: Record<string, unknown>) => new (...args: unknown[]) => Record<
  string,
  unknown
>;

const STOCK_DEPTH_OPTS: LoadEnvOptions = {
  overrides: { 'utils/array/StableSort.js': () => {} },
};

function loadClass(): PhaserClassCtor {
  return loadCjsModule(STOCK_CLASS) as PhaserClassCtor;
}

interface AlphaHost {
  renderFlags: number;
  _alpha: number;
  _alphaTL: number;
  _alphaTR: number;
  _alphaBL: number;
  _alphaBR: number;
  alpha: number;
  alphaTopLeft: number;
  alphaTopRight: number;
  alphaBottomLeft: number;
  alphaBottomRight: number;
  clearAlpha(): AlphaHost;
  setAlpha(tl?: number, tr?: number, bl?: number, br?: number): AlphaHost;
}

interface OriginFrameLike {
  customPivot?: boolean;
  pivotX?: number;
  pivotY?: number;
}

interface OriginHost {
  width: number;
  height: number;
  frame: OriginFrameLike | null | undefined;
  _originComponent: boolean;
  originX: number;
  originY: number;
  _displayOriginX: number;
  _displayOriginY: number;
  displayOriginX: number;
  displayOriginY: number;
  setOrigin(x?: number, y?: number): OriginHost;
  setOriginFromFrame(): OriginHost;
  setDisplayOrigin(x?: number, y?: number): OriginHost;
  updateDisplayOrigin(): OriginHost;
}

interface TintHost {
  tintTopLeft: number;
  tintTopRight: number;
  tintBottomLeft: number;
  tintBottomRight: number;
  tintFill: boolean;
  tint: number;
  readonly isTinted: boolean;
  clearTint(): TintHost;
  setTint(tl?: number, tr?: number, bl?: number, br?: number): TintHost;
  setTintFill(tl?: number, tr?: number, bl?: number, br?: number): TintHost;
}

interface DepthHost {
  id: string;
  scene: unknown;
  displayList: { queueDepthSort?: () => void; list?: DepthHost[] } | null | undefined;
  parentContainer?: { list: DepthHost[] } | null;
  _depth: number;
  depth: number;
  getDisplayList?: () => DepthHost[] | null | undefined;
  setDepth(value?: number): DepthHost;
  setToTop(): DepthHost;
  setToBack(): DepthHost;
  setAbove(go?: DepthHost | null): DepthHost;
  setBelow(go?: DepthHost | null): DepthHost;
}

interface GetTextSizeResult {
  width: number;
  height: number;
  lines: number;
  lineWidths: number[];
  lineSpacing: number;
  lineHeight: number;
}

type GetTextSizeFn = (
  text: {
    canvas: unknown;
    context: { measureText(s: string): { width: number } };
    style: {
      maxLines: number;
      strokeThickness: number;
      wordWrap?: boolean;
      syncFont(canvas: unknown, ctx: unknown): void;
    };
    letterSpacing: number;
    lineSpacing: number;
  },
  size: { fontSize: number; ascent?: number; descent?: number },
  lines: string[],
) => GetTextSizeResult;

describe('Phaser.Class mixin descriptor & inheritance parity (Alpha, Origin, Tint, Depth)', () => {
  it('preserves exact mixin keys, enumerable/configurable object-literal accessors, multi-class reuse, and subclass overrides', () => {
    const Class = loadClass();
    const stockMixins = {
      Alpha: loadCjsModule(STOCK_ALPHA) as Record<string, unknown>,
      Origin: loadCjsModule(STOCK_ORIGIN) as Record<string, unknown>,
      Tint: loadCjsModule(STOCK_TINT) as Record<string, unknown>,
      Depth: loadCjsModule(STOCK_DEPTH, STOCK_DEPTH_OPTS) as Record<string, unknown>,
    };
    const slimMixins = {
      Alpha: loadCjsModule(PHASER_SLIM_ALPHA) as Record<string, unknown>,
      Origin: loadCjsModule(PHASER_SLIM_ORIGIN) as Record<string, unknown>,
      Tint: loadCjsModule(PHASER_SLIM_TINT) as Record<string, unknown>,
      Depth: loadCjsModule(PHASER_SLIM_DEPTH) as Record<string, unknown>,
    };

    // 1. Raw mixin own keys & property descriptor shapes match stock 1:1 BEFORE Phaser.Class
    const accessorSpecs: Array<[keyof typeof stockMixins, string, boolean]> = [
      ['Alpha', 'alpha', true],
      ['Alpha', 'alphaTopLeft', true],
      ['Alpha', 'alphaTopRight', true],
      ['Alpha', 'alphaBottomLeft', true],
      ['Alpha', 'alphaBottomRight', true],
      ['Origin', 'displayOriginX', true],
      ['Origin', 'displayOriginY', true],
      ['Tint', 'tint', true],
      ['Tint', 'isTinted', false],
      ['Depth', 'depth', true],
    ];

    for (const name of ['Alpha', 'Origin', 'Tint', 'Depth'] as const) {
      expect(Object.keys(slimMixins[name]).sort()).toEqual(Object.keys(stockMixins[name]).sort());
    }

    for (const [mixinName, prop, hasSetter] of accessorSpecs) {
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
      expect(typeof stockVal?.get).toBe('function');
      if (hasSetter) {
        expect(typeof slimVal?.set).toBe('function');
        expect(typeof stockVal?.set).toBe('function');
      } else {
        expect(slimVal?.set).toBeUndefined();
        expect(stockVal?.set).toBeUndefined();
      }
    }

    // 2. Mix into TWO separate Phaser.Class constructors (reusing the same mixin objects)
    const StockBase1 = new Class({
      Mixins: [stockMixins.Alpha, stockMixins.Origin, stockMixins.Tint, stockMixins.Depth],
      initialize: function () {},
    });
    const SlimBase1 = new Class({
      Mixins: [slimMixins.Alpha, slimMixins.Origin, slimMixins.Tint, slimMixins.Depth],
      initialize: function () {},
    });
    const StockBase2 = new Class({
      Mixins: [stockMixins.Alpha, stockMixins.Origin, stockMixins.Tint, stockMixins.Depth],
      initialize: function () {},
    });
    const SlimBase2 = new Class({
      Mixins: [slimMixins.Alpha, slimMixins.Origin, slimMixins.Tint, slimMixins.Depth],
      initialize: function () {},
    });

    for (const [StockCtor, SlimCtor] of [
      [StockBase1, SlimBase1],
      [StockBase2, SlimBase2],
    ] as const) {
      expect(Object.keys(SlimCtor.prototype).sort()).toEqual(
        Object.keys(StockCtor.prototype).sort(),
      );

      for (const [, prop, hasSetter] of accessorSpecs) {
        const stockDesc = Object.getOwnPropertyDescriptor(StockCtor.prototype, prop);
        const slimDesc = Object.getOwnPropertyDescriptor(SlimCtor.prototype, prop);
        expect(slimDesc).toBeDefined();
        expect(slimDesc?.enumerable).toBe(true);
        expect(slimDesc?.configurable).toBe(true);
        expect(slimDesc?.enumerable).toBe(stockDesc?.enumerable);
        expect(slimDesc?.configurable).toBe(stockDesc?.configurable);
        expect(typeof slimDesc?.get).toBe('function');
        expect(typeof stockDesc?.get).toBe('function');
        if (hasSetter) {
          expect(typeof slimDesc?.set).toBe('function');
          expect(typeof stockDesc?.set).toBe('function');
        } else {
          expect(slimDesc?.set).toBeUndefined();
          expect(stockDesc?.set).toBeUndefined();
        }
      }
    }

    // 3. Subclass overriding accessors must succeed (proves configurable: true for Phaser.Class)
    const SlimSub = new Class({
      Extends: SlimBase1,
      alpha: {
        get() {
          return 0.42;
        },
        set(v: number) {
          (this as Record<string, unknown>)._customAlpha = v;
        },
      },
      displayOriginX: {
        get() {
          return 99;
        },
        set(v: number) {
          (this as Record<string, unknown>)._customDOX = v;
        },
      },
      tint: {
        get() {
          return 0x123456;
        },
        set(v: number) {
          (this as Record<string, unknown>)._customTint = v;
        },
      },
      isTinted: {
        get() {
          return true;
        },
      },
      depth: {
        get() {
          return 77;
        },
        set(v: number) {
          (this as Record<string, unknown>)._customDepth = v;
        },
      },
    });
    const subInst = new SlimSub();
    expect(subInst.alpha).toBe(0.42);
    expect(subInst.displayOriginX).toBe(99);
    expect(subInst.tint).toBe(0x123456);
    expect(subInst.isTinted).toBe(true);
    expect(subInst.depth).toBe(77);

    // 4. Default field values on fresh instances match stock 1:1
    const stockInst = new StockBase1();
    const slimInst = new SlimBase1();
    for (const field of [
      '_alpha',
      '_alphaTL',
      '_alphaTR',
      '_alphaBL',
      '_alphaBR',
      '_originComponent',
      'originX',
      'originY',
      '_displayOriginX',
      '_displayOriginY',
      'tintTopLeft',
      'tintTopRight',
      'tintBottomLeft',
      'tintBottomRight',
      'tintFill',
      '_depth',
    ]) {
      expect(slimInst[field]).toBe(stockInst[field]);
    }
  });
});

describe('phaser-slim-alpha.cjs differential parity vs stock Alpha.js', () => {
  function makePair(): { stock: AlphaHost; slim: AlphaHost } {
    const Class = loadClass();
    const StockAlpha = loadCjsModule(STOCK_ALPHA) as Record<string, unknown>;
    const SlimAlpha = loadCjsModule(PHASER_SLIM_ALPHA) as Record<string, unknown>;
    const StockCtor = new Class({
      Mixins: [StockAlpha],
      initialize: function (this: AlphaHost) {
        this.renderFlags = 15;
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimAlpha],
      initialize: function (this: AlphaHost) {
        this.renderFlags = 15;
      },
    });
    return {
      stock: new StockCtor() as unknown as AlphaHost,
      slim: new SlimCtor() as unknown as AlphaHost,
    };
  }

  function snapshot(h: AlphaHost) {
    return {
      renderFlags: h.renderFlags,
      _alpha: h._alpha,
      _alphaTL: h._alphaTL,
      _alphaTR: h._alphaTR,
      _alphaBL: h._alphaBL,
      _alphaBR: h._alphaBR,
      alpha: h.alpha,
      alphaTopLeft: h.alphaTopLeft,
      alphaTopRight: h.alphaTopRight,
      alphaBottomLeft: h.alphaBottomLeft,
      alphaBottomRight: h.alphaBottomRight,
    };
  }

  it('matches stock alpha setter, setAlpha (0/1/2/4 args), clearAlpha, Clamp, NaN, and renderFlags bit 2', () => {
    const { stock, slim } = makePair();
    expect(snapshot(slim)).toEqual(snapshot(stock));

    // Single-value clamping and renderFlags bit 2 toggling (preserving bits 1, 4, 8)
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
      const rStock = stock.setAlpha(val);
      const rSlim = slim.setAlpha(val);
      expect(rSlim).toBe(slim);
      expect(rStock).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // clearAlpha restores 1 and sets bit 2 without disturbing other bits
    stock.renderFlags = 1;
    slim.renderFlags = 1;
    stock.setAlpha(0);
    slim.setAlpha(0);
    expect(slim.renderFlags).toBe(1);
    expect(slim.clearAlpha()).toBe(slim);
    expect(stock.clearAlpha()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.renderFlags).toBe(3);

    // 4-arg setAlpha clamps corners without touching _alpha or renderFlags
    stock.renderFlags = 15;
    slim.renderFlags = 15;
    stock.setAlpha(0);
    slim.setAlpha(0);
    stock.setAlpha(-2, 0.2, 0.8, 5);
    slim.setAlpha(-2, 0.2, 0.8, 5);
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.renderFlags).toBe(13); // bit 2 still cleared!

    // 2-arg setAlpha: bottomLeft/bottomRight become NaN via Clamp(undefined, 0, 1)
    stock.setAlpha(0.4, 0.6);
    slim.setAlpha(0.4, 0.6);
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(Number.isNaN(slim._alphaBL)).toBe(true);
    expect(Number.isNaN(slim._alphaBR)).toBe(true);

    // topRight === undefined with later args falls into single-alpha branch
    stock.setAlpha(0.3, undefined, 0.7, 0.9);
    slim.setAlpha(0.3, undefined, 0.7, 0.9);
    expect(snapshot(slim)).toEqual(snapshot(stock));
  });

  it('matches stock corner accessors (alphaTopLeft/Right/BottomLeft/Right) for 0, clamped, and NaN values', () => {
    const { stock, slim } = makePair();
    const corners = [
      'alphaTopLeft',
      'alphaTopRight',
      'alphaBottomLeft',
      'alphaBottomRight',
    ] as const;

    for (const corner of corners) {
      // Setting corner to 0 does NOT clear bit 2 if already set
      stock.renderFlags = 15;
      slim.renderFlags = 15;
      stock[corner] = 0;
      slim[corner] = 0;
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.renderFlags).toBe(15);

      // Setting corner to <0 clamps to 0 and does NOT set bit 2 if cleared
      stock.renderFlags = 13;
      slim.renderFlags = 13;
      stock[corner] = -3;
      slim[corner] = -3;
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.renderFlags).toBe(13);

      // Setting corner to >0 sets bit 2 and clamps >1 to 1
      stock[corner] = 2.5;
      slim[corner] = 2.5;
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.renderFlags).toBe(15);

      // Setting corner to NaN sets bit 2 (NaN !== 0)
      stock.renderFlags = 13;
      slim.renderFlags = 13;
      stock[corner] = Number.NaN;
      slim[corner] = Number.NaN;
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.renderFlags).toBe(15);
    }
  });
});

describe('phaser-slim-origin.cjs differential parity vs stock Origin.js', () => {
  function makePair(width = 100, height = 50): { stock: OriginHost; slim: OriginHost } {
    const Class = loadClass();
    const StockOrigin = loadCjsModule(STOCK_ORIGIN) as Record<string, unknown>;
    const SlimOrigin = loadCjsModule(PHASER_SLIM_ORIGIN) as Record<string, unknown>;
    const StockCtor = new Class({
      Mixins: [StockOrigin],
      initialize: function (this: OriginHost) {
        this.width = width;
        this.height = height;
        this.frame = null;
      },
    });
    const SlimCtor = new Class({
      Mixins: [SlimOrigin],
      initialize: function (this: OriginHost) {
        this.width = width;
        this.height = height;
        this.frame = null;
      },
    });
    return {
      stock: new StockCtor() as unknown as OriginHost,
      slim: new SlimCtor() as unknown as OriginHost,
    };
  }

  function snapshot(h: OriginHost) {
    return {
      _originComponent: h._originComponent,
      originX: h.originX,
      originY: h.originY,
      _displayOriginX: h._displayOriginX,
      _displayOriginY: h._displayOriginY,
      displayOriginX: h.displayOriginX,
      displayOriginY: h.displayOriginY,
    };
  }

  it('matches stock setOrigin, setDisplayOrigin, displayOriginX/Y, updateDisplayOrigin, and zero/NaN edge cases', () => {
    const { stock, slim } = makePair(120, 80);
    expect(snapshot(slim)).toEqual(snapshot(stock));

    const originCalls: Array<[number | undefined, number | undefined]> = [
      [undefined, undefined],
      [0, undefined],
      [0.25, undefined],
      [undefined, 0.75],
      [0.2, 0.8],
      [-0.5, 1.5],
      [Number.NaN, 0.5],
    ];
    for (const [x, y] of originCalls) {
      expect(slim.setOrigin(x, y)).toBe(slim);
      expect(stock.setOrigin(x, y)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    const displayOriginCalls: Array<[number | undefined, number | undefined]> = [
      [undefined, undefined],
      [24, undefined],
      [undefined, 16],
      [30, 60],
      [-12, 100],
      [Number.NaN, 10],
    ];
    for (const [x, y] of displayOriginCalls) {
      expect(slim.setDisplayOrigin(x, y)).toBe(slim);
      expect(stock.setDisplayOrigin(x, y)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Resize + updateDisplayOrigin
    stock.width = 200;
    stock.height = 40;
    slim.width = 200;
    slim.height = 40;
    stock.setOrigin(0.25, 0.75);
    slim.setOrigin(0.25, 0.75);
    stock.width = 400;
    slim.width = 400;
    expect(slim.updateDisplayOrigin()).toBe(slim);
    expect(stock.updateDisplayOrigin()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.displayOriginX).toBe(100);

    // Zero dimension division parity (Infinity / NaN)
    stock.width = 0;
    stock.height = 0;
    slim.width = 0;
    slim.height = 0;
    stock.displayOriginX = 10;
    slim.displayOriginX = 10;
    stock.displayOriginY = 0;
    slim.displayOriginY = 0;
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.originX).toBe(Infinity);
    expect(Number.isNaN(slim.originY)).toBe(true);
  });

  it('matches stock setOriginFromFrame for null/missing frame, non-customPivot, customPivot, and undefined pivot fields', () => {
    const { stock, slim } = makePair(100, 200);

    const frames: Array<OriginFrameLike | null | undefined> = [
      null,
      undefined,
      { customPivot: false, pivotX: 0.1, pivotY: 0.2 },
      { customPivot: true, pivotX: 0.25, pivotY: 0.75 },
      { customPivot: true, pivotX: 0, pivotY: 1 },
      { customPivot: true, pivotX: undefined, pivotY: 0.4 },
    ];
    for (const frame of frames) {
      stock.frame = frame;
      slim.frame = frame;
      expect(slim.setOriginFromFrame()).toBe(slim);
      expect(stock.setOriginFromFrame()).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Verify customPivot branch does NOT call setOrigin (matches stock direct assignment)
    let stockSetOriginCalls = 0;
    let slimSetOriginCalls = 0;
    const origStockSetOrigin = stock.setOrigin.bind(stock);
    const origSlimSetOrigin = slim.setOrigin.bind(slim);
    stock.setOrigin = (...args) => {
      stockSetOriginCalls += 1;
      return origStockSetOrigin(...args);
    };
    slim.setOrigin = (...args) => {
      slimSetOriginCalls += 1;
      return origSlimSetOrigin(...args);
    };
    stock.frame = { customPivot: true, pivotX: 0.1, pivotY: 0.9 };
    slim.frame = { customPivot: true, pivotX: 0.1, pivotY: 0.9 };
    stock.setOriginFromFrame();
    slim.setOriginFromFrame();
    expect(slimSetOriginCalls).toBe(0);
    expect(slimSetOriginCalls).toBe(stockSetOriginCalls);
    expect(snapshot(slim)).toEqual(snapshot(stock));
  });
});

describe('phaser-slim-tint.cjs differential parity vs stock Tint.js', () => {
  function makePair(): { stock: TintHost; slim: TintHost } {
    const Class = loadClass();
    const StockTint = loadCjsModule(STOCK_TINT) as Record<string, unknown>;
    const SlimTint = loadCjsModule(PHASER_SLIM_TINT) as Record<string, unknown>;
    const StockCtor = new Class({ Mixins: [StockTint], initialize: function () {} });
    const SlimCtor = new Class({ Mixins: [SlimTint], initialize: function () {} });
    return {
      stock: new StockCtor() as unknown as TintHost,
      slim: new SlimCtor() as unknown as TintHost,
    };
  }

  function snapshot(h: TintHost) {
    return {
      tintTopLeft: h.tintTopLeft,
      tintTopRight: h.tintTopRight,
      tintBottomLeft: h.tintBottomLeft,
      tintBottomRight: h.tintBottomRight,
      tintFill: h.tintFill,
      tint: h.tint,
      isTinted: h.isTinted,
    };
  }

  it('matches stock setTint, setTintFill, clearTint, tint accessor, and isTinted across all arities and edge cases', () => {
    const { stock, slim } = makePair();
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.isTinted).toBe(false);

    // 0/1/2/4-arg setTint and topRight===undefined fallback
    const argSets: Array<[number | undefined, number | undefined, number | undefined, number | undefined]> = [
      [undefined, undefined, undefined, undefined],
      [0xff0000, undefined, undefined, undefined],
      [0, undefined, undefined, undefined],
      [0xff0000, 0x00ff00, undefined, undefined],
      [0x110000, 0x002200, 0x000033, 0x444444],
      [0x123456, undefined, 0x654321, 0xabcdef],
      [Number.NaN, undefined, undefined, undefined],
      [0xffffff, 0xffffff, 0xffffff, 0xfffffe],
    ];

    for (const args of argSets) {
      expect(slim.setTint(...args)).toBe(slim);
      expect(stock.setTint(...args)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));

      expect(slim.setTintFill(...args)).toBe(slim);
      expect(stock.setTintFill(...args)).toBe(stock);
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.tintFill).toBe(true);
      expect(slim.isTinted).toBe(true);
    }

    // clearTint resets tintFill and all 4 corners to 0xffffff
    expect(slim.clearTint()).toBe(slim);
    expect(stock.clearTint()).toBe(stock);
    expect(snapshot(slim)).toEqual(snapshot(stock));
    expect(slim.isTinted).toBe(false);

    // tint setter (valid hex, 0, undefined -> 0xffffff, NaN)
    for (const val of [0x336699, 0, undefined, Number.NaN, 0xffffff] as Array<number | undefined>) {
      stock.tintFill = true;
      slim.tintFill = true;
      stock.tint = val as number;
      slim.tint = val as number;
      expect(snapshot(slim)).toEqual(snapshot(stock));
    }

    // Each individual corner triggers isTinted
    for (const key of [
      'tintTopLeft',
      'tintTopRight',
      'tintBottomLeft',
      'tintBottomRight',
    ] as const) {
      stock.clearTint();
      slim.clearTint();
      stock[key] = 0xabcdef;
      slim[key] = 0xabcdef;
      expect(snapshot(slim)).toEqual(snapshot(stock));
      expect(slim.isTinted).toBe(true);
    }
  });
});

describe('phaser-slim-depth.cjs differential parity vs stock Depth.js', () => {
  function makePair(): {
    stock: DepthHost;
    slim: DepthHost;
    stockQueueCalls: () => number;
    slimQueueCalls: () => number;
  } {
    const Class = loadClass();
    const StockDepth = loadCjsModule(STOCK_DEPTH, STOCK_DEPTH_OPTS) as Record<string, unknown>;
    const SlimDepth = loadCjsModule(PHASER_SLIM_DEPTH) as Record<string, unknown>;
    let stockSortCount = 0;
    let slimSortCount = 0;

    const StockCtor = new Class({
      Mixins: [StockDepth],
      initialize: function (this: DepthHost, id: string) {
        this.id = id;
        this.scene = { sys: {} };
        this.displayList = {
          queueDepthSort() {
            stockSortCount += 1;
          },
          list: [],
        };
      },
      getDisplayList(this: DepthHost) {
        return this.parentContainer
          ? this.parentContainer.list
          : this.displayList
            ? this.displayList.list
            : null;
      },
    });

    const SlimCtor = new Class({
      Mixins: [SlimDepth],
      initialize: function (this: DepthHost, id: string) {
        this.id = id;
        this.scene = { sys: {} };
        this.displayList = {
          queueDepthSort() {
            slimSortCount += 1;
          },
          list: [],
        };
      },
      getDisplayList(this: DepthHost) {
        return this.parentContainer
          ? this.parentContainer.list
          : this.displayList
            ? this.displayList.list
            : null;
      },
    });

    return {
      stock: new StockCtor('go') as unknown as DepthHost,
      slim: new SlimCtor('go') as unknown as DepthHost,
      stockQueueCalls: () => stockSortCount,
      slimQueueCalls: () => slimSortCount,
    };
  }

  it('matches stock depth getter/setter, setDepth defaults/edge cases, and destroyed scene/displayList guards', () => {
    const { stock, slim, stockQueueCalls, slimQueueCalls } = makePair();
    expect(slim._depth).toBe(0);
    expect(slim.depth).toBe(stock.depth);

    for (const val of [undefined, 0, -10, 42.5, Infinity, -Infinity, Number.NaN] as Array<
      number | undefined
    >) {
      expect(slim.setDepth(val)).toBe(slim);
      expect(stock.setDepth(val)).toBe(stock);
      expect(Object.is(slim.depth, stock.depth)).toBe(true);
      expect(slimQueueCalls()).toBe(stockQueueCalls());
    }

    // Detached / destroyed: scene = null, displayList = null -> no crash, depth updates
    const countBefore = slimQueueCalls();
    stock.scene = null;
    stock.displayList = null;
    slim.scene = null;
    slim.displayList = null;
    stock.depth = 15;
    slim.depth = 15;
    expect(slim.setDepth(22)).toBe(slim);
    expect(stock.setDepth(22)).toBe(stock);
    expect(slim.depth).toBe(22);
    expect(slim.depth).toBe(stock.depth);
    expect(slimQueueCalls()).toBe(countBefore);
    expect(stockQueueCalls()).toBe(countBefore);

    // Destroyed: displayList = undefined
    stock.displayList = undefined;
    slim.displayList = undefined;
    expect(slim.setDepth(-3)).toBe(slim);
    expect(stock.setDepth(-3)).toBe(stock);
    expect(slim.depth).toBe(-3);

    // Slim extra guard: partially torn-down displayList missing queueDepthSort
    stock.displayList = {};
    slim.displayList = {};
    expectVmError(() => {
      stock.depth = 9;
    }, 'TypeError');
    slim.depth = 9;
    expect(slim.depth).toBe(9);
  });

  it('matches stock setToTop, setToBack, setAbove, setBelow list ordering and null/destroyed guards', () => {
    const Class = loadClass();
    const StockDepth = loadCjsModule(STOCK_DEPTH, STOCK_DEPTH_OPTS) as Record<string, unknown>;
    const SlimDepth = loadCjsModule(PHASER_SLIM_DEPTH) as Record<string, unknown>;

    function makeGroup(mixin: Record<string, unknown>) {
      const Ctor = new Class({
        Mixins: [mixin],
        initialize: function (this: DepthHost, id: string) {
          this.id = id;
          this.scene = null;
          this.displayList = null;
        },
        getDisplayList(this: DepthHost) {
          return this.displayList ? this.displayList.list : null;
        },
      });
      const list: DepthHost[] = [];
      const dl = { list, queueDepthSort() {} };
      const items = ['a', 'b', 'c', 'd'].map((id) => {
        const inst = new Ctor(id) as unknown as DepthHost;
        inst.displayList = dl;
        list.push(inst);
        return inst;
      });
      const outsider = new Ctor('outsider') as unknown as DepthHost;
      return { items, list, outsider, Ctor };
    }

    const stockG = makeGroup(StockDepth);
    const slimG = makeGroup(SlimDepth);
    const ids = (list: DepthHost[]) => list.map((x) => x.id);

    // setToTop
    expect(slimG.items[0]!.setToTop()).toBe(slimG.items[0]);
    stockG.items[0]!.setToTop();
    expect(ids(slimG.list)).toEqual(ids(stockG.list));
    expect(ids(slimG.list)).toEqual(['b', 'c', 'd', 'a']);

    // setToBack
    expect(slimG.items[3]!.setToBack()).toBe(slimG.items[3]);
    stockG.items[3]!.setToBack();
    expect(ids(slimG.list)).toEqual(ids(stockG.list));
    expect(ids(slimG.list)).toEqual(['d', 'b', 'c', 'a']);

    // setAbove & setBelow (normal, already ordered, self, null/undefined target)
    expect(slimG.items[3]!.setAbove(slimG.items[2]!)).toBe(slimG.items[3]);
    stockG.items[3]!.setAbove(stockG.items[2]!);
    expect(ids(slimG.list)).toEqual(ids(stockG.list));
    expect(ids(slimG.list)).toEqual(['b', 'c', 'd', 'a']);

    expect(slimG.items[0]!.setBelow(slimG.items[1]!)).toBe(slimG.items[0]);
    stockG.items[0]!.setBelow(stockG.items[1]!);
    expect(ids(slimG.list)).toEqual(ids(stockG.list));
    expect(ids(slimG.list)).toEqual(['a', 'b', 'c', 'd']);

    // Self & falsy target are no-ops returning this
    slimG.items[1]!.setAbove(slimG.items[1]!);
    stockG.items[1]!.setAbove(stockG.items[1]!);
    slimG.items[1]!.setBelow(slimG.items[1]!);
    stockG.items[1]!.setBelow(stockG.items[1]!);
    slimG.items[1]!.setAbove(null);
    stockG.items[1]!.setAbove(null);
    slimG.items[1]!.setBelow(undefined);
    stockG.items[1]!.setBelow(undefined);
    expect(ids(slimG.list)).toEqual(ids(stockG.list));

    // Outsider (not in same list) throws identical Error
    expectVmError(
      () => stockG.items[0]!.setAbove(stockG.outsider),
      'Error',
      /same array/,
    );
    expectVmError(
      () => slimG.items[0]!.setAbove(slimG.outsider),
      'Error',
      /same array/,
    );
    expectVmError(
      () => stockG.items[0]!.setBelow(stockG.outsider),
      'Error',
      /same array/,
    );
    expectVmError(
      () => slimG.items[0]!.setBelow(slimG.outsider),
      'Error',
      /same array/,
    );

    // Detached object (getDisplayList() === null): safe no-ops returning this
    expect(slimG.outsider.setToTop()).toBe(slimG.outsider);
    expect(slimG.outsider.setToBack()).toBe(slimG.outsider);
    expect(slimG.outsider.setAbove(slimG.items[0]!)).toBe(slimG.outsider);
    expect(slimG.outsider.setBelow(slimG.items[0]!)).toBe(slimG.outsider);
    expect(stockG.outsider.setToTop()).toBe(stockG.outsider);
    expect(stockG.outsider.setToBack()).toBe(stockG.outsider);
    expect(stockG.outsider.setAbove(stockG.items[0]!)).toBe(stockG.outsider);
    expect(stockG.outsider.setBelow(stockG.items[0]!)).toBe(stockG.outsider);

    // Slim extra guard: bare object missing getDisplayList method
    const BareSlimCtor = new Class({ Mixins: [SlimDepth], initialize: function () {} });
    const bare = new BareSlimCtor() as unknown as DepthHost;
    expect(bare.setToTop()).toBe(bare);
    expect(bare.setToBack()).toBe(bare);
    expect(bare.setAbove(bare)).toBe(bare);
    expect(bare.setBelow(bare)).toBe(bare);
  });
});

describe('phaser-slim-get-text-size.cjs differential parity vs stock GetTextSize.js', () => {
  const stockGetTextSize = loadCjsModule(STOCK_GET_TEXT_SIZE) as GetTextSizeFn;
  const slimGetTextSize = loadCjsModule(PHASER_SLIM_GET_TEXT_SIZE) as GetTextSizeFn;

  function runBoth(
    opts: {
      lines: string[];
      fontSize?: number;
      strokeThickness?: number;
      maxLines?: number;
      letterSpacing?: number;
      lineSpacing?: number;
      wordWrap?: boolean;
      measureWidth?: (str: string) => number;
    },
  ) {
    const measureWidth = opts.measureWidth ?? ((s: string) => s.length * 7.3);
    const makeText = () => {
      const syncCalls: Array<[unknown, unknown]> = [];
      const measured: string[] = [];
      const canvas = { tag: 'canvas' };
      const context = {
        measureText(s: string) {
          measured.push(s);
          return { width: measureWidth(s) };
        },
      };
      const text = {
        canvas,
        context,
        style: {
          maxLines: opts.maxLines ?? 0,
          strokeThickness: opts.strokeThickness ?? 0,
          wordWrap: opts.wordWrap ?? false,
          syncFont(c: unknown, ctx: unknown) {
            syncCalls.push([c, ctx]);
          },
        },
        letterSpacing: opts.letterSpacing ?? 0,
        lineSpacing: opts.lineSpacing ?? 0,
      };
      return { text, syncCalls, measured };
    };

    const size = { fontSize: opts.fontSize ?? 16 };
    const a = makeText();
    const b = makeText();
    const stockRes = stockGetTextSize(a.text, size, opts.lines);
    const slimRes = slimGetTextSize(b.text, size, opts.lines);

    expect(Object.keys(slimRes)).toEqual(Object.keys(stockRes));
    expect(slimRes).toEqual(stockRes);
    expect(b.syncCalls.length).toBe(1);
    expect(b.syncCalls.length).toBe(a.syncCalls.length);
    expect(b.syncCalls[0]![0]).toBe(b.text.canvas);
    expect(b.syncCalls[0]![1]).toBe(b.text.context);
    expect(b.measured).toEqual(a.measured);
    return slimRes;
  }

  it('matches stock GetTextSize for empty, single-line, multiline, stroke, lineSpacing, maxLines, wordWrap, letterSpacing, and NaN', () => {
    // 1. Empty lines array (even with lineSpacing = NaN or positive)
    const empty = runBoth({ lines: [], lineSpacing: 12, strokeThickness: 2 });
    expect(empty).toEqual({
      width: 0,
      height: 0,
      lines: 0,
      lineWidths: [],
      lineSpacing: 12,
      lineHeight: 18,
    });
    runBoth({ lines: [], lineSpacing: Number.NaN });

    // 2. Single empty string line
    const emptyStr = runBoth({ lines: [''], fontSize: 20, strokeThickness: 3, lineSpacing: 9 });
    expect(emptyStr).toEqual({
      width: 3,
      height: 23,
      lines: 1,
      lineWidths: [3],
      lineSpacing: 9,
      lineHeight: 23,
    });

    // 3. Multiline with fractional widths, strokeThickness, positive & negative lineSpacing
    const multi = runBoth({
      lines: ['Hi', 'Ashtide Naval', 'OK'],
      fontSize: 18,
      strokeThickness: 2,
      lineSpacing: 5,
    });
    expect(multi.lines).toBe(3);
    expect(multi.height).toBe((18 + 2) * 3 + 5 * 2);
    expect(multi.lineWidths).toEqual([
      Math.ceil(2 + 2 * 7.3),
      Math.ceil(2 + 13 * 7.3),
      Math.ceil(2 + 2 * 7.3),
    ]);
    expect(multi.width).toBe(Math.ceil(2 + 13 * 7.3));

    runBoth({
      lines: ['Row 1', 'Row 2'],
      fontSize: 14,
      strokeThickness: 0,
      lineSpacing: -3,
    });

    // 4. maxLines clamping (clamped, larger than length, 0, negative, NaN)
    const clamped = runBoth({
      lines: ['One', 'Two', 'Three', 'Four'],
      maxLines: 2,
      lineSpacing: 4,
    });
    expect(clamped.lines).toBe(2);
    expect(clamped.lineWidths.length).toBe(2);

    runBoth({ lines: ['A', 'B'], maxLines: 10 });
    runBoth({ lines: ['A', 'B'], maxLines: 0 });
    runBoth({ lines: ['A', 'B'], maxLines: -2 });
    runBoth({ lines: ['A', 'B'], maxLines: Number.NaN });

    // 5. wordWrap trailing-space subtraction (including negative lineWidth clamping against 0)
    const wrapped = runBoth({
      lines: ['Hello ', 'World '],
      wordWrap: true,
      strokeThickness: 1,
      measureWidth: (s) => (s === ' ' ? 4.2 : s.length * 8),
    });
    expect(wrapped.lineWidths).toEqual([
      Math.ceil(1 + 48 - 4.2),
      Math.ceil(1 + 48 - 4.2),
    ]);

    const wrappedTiny = runBoth({
      lines: [''],
      wordWrap: true,
      strokeThickness: 0,
      measureWidth: (s) => (s === ' ' ? 5 : 0),
    });
    expect(wrappedTiny.lineWidths).toEqual([-5]);
    expect(wrappedTiny.width).toBe(0);

    // 6. Non-zero letterSpacing (positive, negative, empty/1-char/multi-char/surrogate pair, NaN)
    runBoth({
      lines: ['', 'X', 'ABCD', '\uD83D\uDE80!'],
      letterSpacing: 2.5,
      strokeThickness: 1,
    });
    runBoth({
      lines: ['WIDE', 'TEXT'],
      letterSpacing: -1.5,
      wordWrap: true,
    });
    runBoth({
      lines: ['AB'],
      letterSpacing: Number.NaN,
    });

    // 7. NaN propagation from strokeThickness or measureText().width
    const nanWidth = runBoth({
      lines: ['ok', 'bad'],
      measureWidth: (s) => (s === 'bad' ? Number.NaN : 10),
    });
    expect(Number.isNaN(nanWidth.width)).toBe(true);
    expect(Number.isNaN(nanWidth.lineWidths[1]!)).toBe(true);

    const nanStroke = runBoth({
      lines: ['ok'],
      strokeThickness: Number.NaN,
    });
    expect(Number.isNaN(nanStroke.width)).toBe(true);
    expect(Number.isNaN(nanStroke.lineHeight)).toBe(true);
  });

  it('integrates cleanly with slim Text, TextStyle, Alpha, Origin, Tint, and Depth (padding, fixedWidth/Height, wordWrapCallback)', () => {
    const mockCtx = {
      font: '',
      direction: 'ltr',
      textBaseline: 'alphabetic',
      fillStyle: '#fff',
      strokeStyle: '#fff',
      lineWidth: 0,
      lineJoin: 'round',
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      shadowColor: '#000',
      shadowBlur: 0,
      measureText(str: string) {
        return { width: str.length * 8 };
      },
      clearRect() {},
      save() {},
      restore() {},
      scale() {},
      translate() {},
      fillRect() {},
      fillText() {},
      strokeText() {},
      getImageData() {
        return { data: new Uint8ClampedArray(4) };
      },
    };
    const makeCanvas = () => ({
      width: 1,
      height: 1,
      dir: 'ltr',
      getContext() {
        return mockCtx;
      },
    });
    const fakeFrame = {
      source: { resolution: 1, glTexture: null },
      setSize() {},
    };
    const fakeTexture = {
      context: mockCtx,
      get() {
        return fakeFrame;
      },
      destroy() {},
    };
    const fakeScene = {
      sys: {
        renderer: { gl: null },
        textures: {
          addCanvas() {
            return fakeTexture;
          },
        },
        queueDepthSort() {},
      },
    };

    const SlimText = loadCjsModule(PHASER_SLIM_TEXT, {
      overrides: {
        'gameobjects/components/Alpha.js': loadCjsModule(PHASER_SLIM_ALPHA),
        'gameobjects/components/Origin.js': loadCjsModule(PHASER_SLIM_ORIGIN),
        'gameobjects/components/Tint.js': loadCjsModule(PHASER_SLIM_TINT),
        'gameobjects/components/Depth.js': loadCjsModule(PHASER_SLIM_DEPTH),
        'gameobjects/text/GetTextSize.js': slimGetTextSize,
        'gameobjects/text/TextStyle.js': loadCjsModule(PHASER_SLIM_TEXT_STYLE, {
          overrides: {
            'gameobjects/text/MeasureText.js': () => ({
              ascent: 12,
              descent: 4,
              fontSize: 16,
            }),
          },
        }),
        'display/canvas/CanvasPool.js': {
          create: () => makeCanvas(),
          remove() {},
        },
        'gameobjects/text/TextRender.js': {},
      },
    }) as new (
      scene: unknown,
      x: number,
      y: number,
      text: string,
      style?: Record<string, unknown>,
    ) => Record<string, unknown> & {
      width: number;
      height: number;
      alpha: number;
      originX: number;
      originY: number;
      displayOriginX: number;
      displayOriginY: number;
      tint: number;
      isTinted: boolean;
      depth: number;
      setAlpha(v: number): unknown;
      setOrigin(x: number, y: number): unknown;
      setTint(v: number): unknown;
      setDepth(v: number): unknown;
      preDestroy(): void;
    };

    // Dynamic size with padding, lineSpacing, and wordWrapCallback
    const t1 = new SlimText(fakeScene, 10, 20, 'alpha beta', {
      padding: { left: 4, right: 6, top: 2, bottom: 3 },
      lineSpacing: 5,
      wordWrap: {
        callback: (txt: string) => txt.split(' '),
      },
    });
    // lines = ['alpha', 'beta'] -> max line width = 5 * 8 = 40; + padding (4+6) = 50
    // height = 16 * 2 + 5 = 37; + padding (2+3) = 42
    expect(t1.width).toBe(50);
    expect(t1.height).toBe(42);
    t1.setOrigin(0.5, 0.5);
    expect(t1.displayOriginX).toBe(25);
    expect(t1.displayOriginY).toBe(21);
    t1.setAlpha(0.5);
    expect(t1.alpha).toBe(0.5);
    t1.setTint(0xff8800);
    expect(t1.tint).toBe(0xff8800);
    expect(t1.isTinted).toBe(true);
    t1.setDepth(12);
    expect(t1.depth).toBe(12);
    t1.preDestroy();

    // Fixed width/height overrides measured size
    const t2 = new SlimText(fakeScene, 0, 0, 'hi', {
      fixedWidth: 200,
      fixedHeight: 64,
    });
    expect(t2.width).toBe(200);
    expect(t2.height).toBe(64);
    t2.preDestroy();
  });
});

describe('Vite slim-vs-full wiring and hygiene for Alpha, Origin, Tint, Depth, and GetTextSize', () => {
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

  it('intercepts all 5 modules in slim build + optimizeDeps, leaves full mode untouched, and passes static hygiene checks', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    const cases: Array<[string, string | undefined, string]> = [
      ['phaser/src/gameobjects/components/Alpha.js', undefined, PHASER_SLIM_ALPHA],
      [
        './Alpha',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_ALPHA,
      ],
      ['phaser/src/gameobjects/components/Origin.js', undefined, PHASER_SLIM_ORIGIN],
      [
        './Origin',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_ORIGIN,
      ],
      ['phaser/src/gameobjects/components/Tint.js', undefined, PHASER_SLIM_TINT],
      [
        './Tint',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_TINT,
      ],
      ['phaser/src/gameobjects/components/Depth.js', undefined, PHASER_SLIM_DEPTH],
      [
        './Depth',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_DEPTH,
      ],
      ['phaser/src/gameobjects/text/GetTextSize.js', undefined, PHASER_SLIM_GET_TEXT_SIZE],
      [
        './GetTextSize',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/text/Text.js`,
        PHASER_SLIM_GET_TEXT_SIZE,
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
      ['phaser/src/gameobjects/components/Alpha.js', PHASER_SLIM_ALPHA],
      ['phaser/src/gameobjects/components/Origin.js', PHASER_SLIM_ORIGIN],
      ['phaser/src/gameobjects/components/Tint.js', PHASER_SLIM_TINT],
      ['phaser/src/gameobjects/components/Depth.js', PHASER_SLIM_DEPTH],
      ['phaser/src/gameobjects/text/GetTextSize.js', PHASER_SLIM_GET_TEXT_SIZE],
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
      PHASER_SLIM_ALPHA,
      PHASER_SLIM_ORIGIN,
      PHASER_SLIM_TINT,
      PHASER_SLIM_DEPTH,
      PHASER_SLIM_GET_TEXT_SIZE,
    ]) {
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathPattern);
    }

    // [R225-4 P2] Method arity & GetTextSize function name parity vs stock Phaser 3.90
    const stockAlpha = loadCjsModule(STOCK_ALPHA) as Record<string, (...a: unknown[]) => unknown>;
    const slimAlpha = loadCjsModule(PHASER_SLIM_ALPHA) as Record<string, (...a: unknown[]) => unknown>;
    const stockOrigin = loadCjsModule(STOCK_ORIGIN) as Record<string, (...a: unknown[]) => unknown>;
    const slimOrigin = loadCjsModule(PHASER_SLIM_ORIGIN) as Record<string, (...a: unknown[]) => unknown>;
    const stockTint = loadCjsModule(STOCK_TINT) as Record<string, (...a: unknown[]) => unknown>;
    const slimTint = loadCjsModule(PHASER_SLIM_TINT) as Record<string, (...a: unknown[]) => unknown>;
    const stockDepth = loadCjsModule(STOCK_DEPTH, STOCK_DEPTH_OPTS) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimDepth = loadCjsModule(PHASER_SLIM_DEPTH) as Record<string, (...a: unknown[]) => unknown>;
    const stockGetTextSize = loadCjsModule(STOCK_GET_TEXT_SIZE) as (...a: unknown[]) => unknown;
    const slimGetTextSize = loadCjsModule(PHASER_SLIM_GET_TEXT_SIZE) as (...a: unknown[]) => unknown;

    expect(slimAlpha.setAlpha!.length).toBe(stockAlpha.setAlpha!.length);
    expect(slimOrigin.setOrigin!.length).toBe(stockOrigin.setOrigin!.length);
    expect(slimOrigin.setDisplayOrigin!.length).toBe(stockOrigin.setDisplayOrigin!.length);
    expect(slimTint.setTint!.length).toBe(stockTint.setTint!.length);
    expect(slimDepth.setDepth!.length).toBe(stockDepth.setDepth!.length);
    expect(slimDepth.setToTop!.length).toBe(stockDepth.setToTop!.length);
    expect(slimDepth.setToBack!.length).toBe(stockDepth.setToBack!.length);
    expect(slimDepth.setAbove!.length).toBe(stockDepth.setAbove!.length);
    expect(slimDepth.setBelow!.length).toBe(stockDepth.setBelow!.length);
    expect(slimGetTextSize.name).toBe(stockGetTextSize.name);
    expect(slimGetTextSize.length).toBe(stockGetTextSize.length);
  });
});
