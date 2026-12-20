import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_ARRAY_EACH,
  PHASER_SLIM_ARRAY_REMOVE,
  PHASER_SLIM_ARRAY_UTILS,
  PHASER_SLIM_GET_TARGET,
  PHASER_SLIM_SCENE,
  PHASER_SLIM_SCROLL_FACTOR,
  PHASER_SLIM_SYSTEMS,
  PHASER_SLIM_VISIBLE,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface LoadEnvOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
  readonly onRequire?: (spec: string, resolvedNorm: string) => void;
  readonly omitDocument?: boolean;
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
    RangeError,
    ReferenceError,
    RegExp,
    isFinite,
    isNaN,
    ...(options.globals ?? {}),
  };
  if (options.omitDocument) {
    delete sandbox['document'];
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

const STOCK_CLASS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js');
const STOCK_SCENE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/Scene.js');
const STOCK_ARRAY_REMOVE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/Remove.js');
const STOCK_ARRAY_EACH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/Each.js');
const STOCK_VISIBLE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/Visible.js',
);
const STOCK_SCROLL_FACTOR = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/ScrollFactor.js',
);
const STOCK_GET_TARGET = resolve(CONFIG_ROOT, 'node_modules/phaser/src/dom/GetTarget.js');

describe('1. phaser-slim-scene.cjs vs stock scene/Scene.js', () => {
  type SceneCtor = {
    new (config?: unknown): { sys: unknown; update: (...a: unknown[]) => unknown };
    call(thisArg: unknown, config?: unknown): unknown;
    name: string;
    length: number;
    prototype: { constructor: unknown; update: (...a: unknown[]) => unknown };
  };

  it('preserves Class shape, Scene.name, Scene.length, prototype descriptors, instanceof, and subclassing while dropping 22 dead JSDoc property reads', () => {
    const stockSysCalls: Array<{ scene: unknown; config: unknown }> = [];
    const slimSysCalls: Array<{ scene: unknown; config: unknown }> = [];

    function MockStockSystems(this: Record<string, unknown>, scene: unknown, config: unknown) {
      stockSysCalls.push({ scene, config });
      this['scene'] = scene;
      this['config'] = config;
    }
    function MockSlimSystems(this: Record<string, unknown>, scene: unknown, config: unknown) {
      slimSysCalls.push({ scene, config });
      this['scene'] = scene;
      this['config'] = config;
    }

    const StockScene = loadCjsModule(STOCK_SCENE, {
      overrides: { 'scene/Systems.js': MockStockSystems },
    }) as SceneCtor;
    const SlimScene = loadCjsModule(PHASER_SLIM_SCENE, {
      overrides: { 'scene/Systems.js': MockSlimSystems },
    }) as SceneCtor;

    expect(SlimScene.name).toBe('Scene');
    expect(SlimScene.name).toBe(StockScene.name);
    expect(SlimScene.length).toBe(1);
    expect(SlimScene.length).toBe(StockScene.length);
    expect(SlimScene.prototype.constructor).toBe(SlimScene);

    const stockProtoKeys = Object.getOwnPropertyNames(StockScene.prototype).sort();
    const slimProtoKeys = Object.getOwnPropertyNames(SlimScene.prototype).sort();
    expect(slimProtoKeys).toEqual(stockProtoKeys);
    expect(slimProtoKeys).toEqual(['constructor', 'update']);

    const stockUpdateDesc = Object.getOwnPropertyDescriptor(StockScene.prototype, 'update')!;
    const slimUpdateDesc = Object.getOwnPropertyDescriptor(SlimScene.prototype, 'update')!;
    expect(slimUpdateDesc.writable).toBe(stockUpdateDesc.writable);
    expect(slimUpdateDesc.enumerable).toBe(stockUpdateDesc.enumerable);
    expect(slimUpdateDesc.configurable).toBe(stockUpdateDesc.configurable);
    expect(typeof slimUpdateDesc.value).toBe('function');
    expect(SlimScene.prototype.update.length).toBe(0);
    expect(SlimScene.prototype.update.name).toBe('update');

    for (const cfg of ['MainScene', { key: 'Battle', active: true }, undefined]) {
      const sInst = new StockScene(cfg);
      const lInst = new SlimScene(cfg);

      expect(lInst instanceof SlimScene).toBe(true);
      expect(Object.getOwnPropertyNames(lInst)).toEqual(Object.getOwnPropertyNames(sInst));
      expect(Object.getOwnPropertyNames(lInst)).toEqual(['sys']);
      expect(lInst.update(100, 16)).toBeUndefined();
      expect(sInst.update(100, 16)).toBeUndefined();
    }

    expect(slimSysCalls.map((c) => c.config)).toEqual(stockSysCalls.map((c) => c.config));
    expect(slimSysCalls.every((c) => c.scene instanceof SlimScene)).toBe(true);

    // ES6 class subclassing + instanceof
    class ChildScene extends SlimScene {
      label: string;
      constructor(cfg: string) {
        super(cfg);
        this.label = cfg;
      }
    }
    const child = new ChildScene('Child');
    expect(child instanceof ChildScene).toBe(true);
    expect(child instanceof SlimScene).toBe(true);
    expect(child.label).toBe('Child');
    expect((child.sys as { config: unknown }).config).toBe('Child');

    // Phaser Class ES5 subclassing (`Scene.call(this, config)`)
    const PhaserClass = loadCjsModule(STOCK_CLASS) as (def: Record<string, unknown>) => new (
      cfg?: unknown,
    ) => { sys: unknown; update: () => unknown };
    const LegacyChild = PhaserClass({
      Extends: SlimScene,
      initialize: function LegacyChild(this: unknown, cfg: unknown) {
        SlimScene.call(this, cfg);
      },
    });
    const legacy = new LegacyChild('Legacy');
    expect(legacy instanceof LegacyChild).toBe(true);
    expect(legacy instanceof SlimScene).toBe(true);
    expect((legacy.sys as { config: unknown }).config).toBe('Legacy');

    // Verify slim Scene drops the 22 dead JSDoc-only `this.<plugin>;` reads
    const deadPlugins = [
      'game', 'anims', 'cache', 'registry', 'sound', 'textures', 'events', 'cameras',
      'add', 'make', 'scene', 'children', 'lights', 'data', 'input', 'load', 'time',
      'tweens', 'physics', 'matter', 'scale', 'plugins', 'renderer',
    ];
    const stockReads: string[] = [];
    const slimReads: string[] = [];
    class StockProbe extends StockScene {}
    class SlimProbe extends SlimScene {}
    for (const prop of deadPlugins) {
      Object.defineProperty(StockProbe.prototype, prop, {
        get() {
          stockReads.push(prop);
          return undefined;
        },
        configurable: true,
      });
      Object.defineProperty(SlimProbe.prototype, prop, {
        get() {
          slimReads.push(prop);
          return undefined;
        },
        configurable: true,
      });
    }
    new StockProbe('probe');
    new SlimProbe('probe');
    expect(stockReads.length).toBeGreaterThanOrEqual(22);
    expect(slimReads).toEqual([]);
  });

  it('integrates cleanly with phaser-slim-systems.cjs', () => {
    const SlimSystems = loadCjsModule(PHASER_SLIM_SYSTEMS);
    const SlimScene = loadCjsModule(PHASER_SLIM_SCENE, {
      overrides: { 'scene/Systems.js': SlimSystems },
    }) as new (cfg?: unknown) => {
      sys: { scene: unknown; settings: { key: string; active: boolean } };
      update: (t: number, d: number) => unknown;
    };

    const scene = new SlimScene({ key: 'AshtideScene', active: true });
    expect(scene instanceof SlimScene).toBe(true);
    expect(scene.sys.scene).toBe(scene);
    expect(scene.sys.settings.key).toBe('AshtideScene');
    expect(scene.sys.settings.active).toBe(true);
    expect(scene.update(16, 16)).toBeUndefined();
  });
});

describe('2. phaser-slim-array-remove.cjs vs stock utils/array/Remove.js', () => {
  type RemoveFn = (
    array: unknown[],
    item: unknown,
    callback?: unknown,
    context?: unknown,
  ) => unknown;

  const stockRemove = loadCjsModule(STOCK_ARRAY_REMOVE) as RemoveFn;
  const slimRequires: string[] = [];
  const slimRemove = loadCjsModule(PHASER_SLIM_ARRAY_REMOVE, {
    onRequire: (spec) => slimRequires.push(spec),
  }) as RemoveFn;

  it('has zero external requires (inlines zero-GC shift helper, eliminating SpliceOne.js)', () => {
    expect(slimRequires).toEqual([]);
  });

  it('matches stock single-item fast path across found/missing, falsy items, NaN, duplicates, and context/callback edge cases', () => {
    const cases: Array<{
      initial: unknown[];
      item: unknown;
      useCallback: boolean;
      rawCallback?: unknown;
      context?: unknown;
      passContext?: boolean;
    }> = [
      { initial: ['a', 'b', 'c'], item: 'a', useCallback: true },
      { initial: ['a', 'b', 'c'], item: 'b', useCallback: true },
      { initial: ['a', 'b', 'c'], item: 'c', useCallback: true },
      { initial: ['only'], item: 'only', useCallback: true },
      { initial: ['a', 'b', 'c'], item: 'missing', useCallback: true },
      { initial: [], item: 'a', useCallback: true },
      { initial: ['x', 'y', 'x'], item: 'x', useCallback: true },
      { initial: [0, 1, 2], item: 0, useCallback: true },
      { initial: [0, 1, 2], item: -0, useCallback: true },
      { initial: [false, true], item: false, useCallback: true },
      { initial: ['', 'a'], item: '', useCallback: true },
      { initial: [undefined, 1], item: undefined, useCallback: true },
      { initial: [null, 1], item: null, useCallback: true },
      { initial: [Number.NaN, 1], item: Number.NaN, useCallback: true },
      { initial: ['a', 'b'], item: 'a', useCallback: true, context: { tag: 'ctx' }, passContext: true },
      { initial: ['a', 'b'], item: 'a', useCallback: true, context: null, passContext: true },
      { initial: ['a', 'b'], item: 'a', useCallback: true, context: 0, passContext: true },
      { initial: ['a', 'b'], item: 'a', useCallback: true, context: false, passContext: true },
      { initial: ['a', 'b'], item: 'a', useCallback: true, context: undefined, passContext: true },
      { initial: ['a', 'b'], item: 'a', useCallback: false, rawCallback: undefined },
      { initial: ['a', 'b'], item: 'a', useCallback: false, rawCallback: null },
      { initial: ['a', 'b'], item: 'a', useCallback: false, rawCallback: false },
      { initial: ['a', 'b'], item: 'a', useCallback: false, rawCallback: 0 },
    ];

    for (const c of cases) {
      const sArr = c.initial.slice();
      const lArr = c.initial.slice();
      const sCalls: Array<{ ctx: unknown; item: unknown; lenAtCall: number }> = [];
      const lCalls: Array<{ ctx: unknown; item: unknown; lenAtCall: number }> = [];

      const sCb = c.useCallback
        ? function (this: unknown, entry: unknown) {
            sCalls.push({ ctx: this === sArr ? '<array>' : this, item: entry, lenAtCall: sArr.length });
          }
        : c.rawCallback;
      const lCb = c.useCallback
        ? function (this: unknown, entry: unknown) {
            lCalls.push({ ctx: this === lArr ? '<array>' : this, item: entry, lenAtCall: lArr.length });
          }
        : c.rawCallback;

      const sRet = c.passContext
        ? stockRemove(sArr, c.item, sCb, c.context)
        : stockRemove(sArr, c.item, sCb);
      const lRet = c.passContext
        ? slimRemove(lArr, c.item, lCb, c.context)
        : slimRemove(lArr, c.item, lCb);

      expect(Object.is(lRet, sRet)).toBe(true);
      expect(lArr).toEqual(sArr);
      expect(lCalls).toEqual(sCalls);
    }

    // Sparse array parity
    // eslint-disable-next-line no-sparse-arrays
    const sSparse = [1, , 3];
    // eslint-disable-next-line no-sparse-arrays
    const lSparse = [1, , 3];
    expect(slimRemove(lSparse, 1)).toBe(stockRemove(sSparse, 1));
    expect(lSparse.length).toBe(sSparse.length);
    expect(lSparse[0]).toBe(sSparse[0]);
    expect(lSparse[1]).toBe(sSparse[1]);
  });

  it('matches stock array-of-items reverse walk, self-removal, mutation during callback, and ArrayUtils integration', () => {
    const arrayCases: Array<{
      initial: unknown[];
      items: unknown[];
      context?: unknown;
      passContext?: boolean;
    }> = [
      { initial: ['a', 'b', 'c', 'd'], items: [] },
      { initial: ['a', 'b', 'c', 'd'], items: ['a', 'c'] },
      { initial: ['a', 'b', 'c', 'd'], items: ['d', 'missing', 'b', 'a'] },
      { initial: ['x', 'y', 'x', 'z'], items: ['x', 'x', 'x'] },
      { initial: [0, false, null, undefined, ''], items: [0, false, null, undefined, ''] },
      { initial: ['a', 'b', 'c'], items: ['a', 'b', 'c'], context: { custom: 1 }, passContext: true },
      { initial: ['a', 'b', 'c'], items: ['a', 'b'], context: null, passContext: true },
    ];

    for (const c of arrayCases) {
      const sArr = c.initial.slice();
      const lArr = c.initial.slice();
      const sCalls: Array<{ ctx: unknown; entry: unknown; snap: unknown[] }> = [];
      const lCalls: Array<{ ctx: unknown; entry: unknown; snap: unknown[] }> = [];
      const sCb = function (this: unknown, entry: unknown) {
        sCalls.push({ ctx: this === sArr ? '<array>' : this, entry, snap: sArr.slice() });
      };
      const lCb = function (this: unknown, entry: unknown) {
        lCalls.push({ ctx: this === lArr ? '<array>' : this, entry, snap: lArr.slice() });
      };

      const sRet = c.passContext
        ? stockRemove(sArr, c.items.slice(), sCb, c.context)
        : stockRemove(sArr, c.items.slice(), sCb);
      const lRet = c.passContext
        ? slimRemove(lArr, c.items.slice(), lCb, c.context)
        : slimRemove(lArr, c.items.slice(), lCb);

      expect(lRet).toEqual(sRet);
      expect(lArr).toEqual(sArr);
      expect(lCalls).toEqual(sCalls);
    }

    // Self-removal: Remove(arr, arr, cb)
    const sSelf = [10, 20, 30, 40];
    const lSelf = [10, 20, 30, 40];
    const sSelfLog: unknown[] = [];
    const lSelfLog: unknown[] = [];
    const sSelfRet = stockRemove(sSelf, sSelf, (e: unknown) => sSelfLog.push(e));
    const lSelfRet = slimRemove(lSelf, lSelf, (e: unknown) => lSelfLog.push(e));
    expect(lSelfRet).toEqual(sSelfRet);
    expect(lSelf).toEqual(sSelf);
    expect(lSelf).toEqual([]);
    expect(lSelfLog).toEqual(sSelfLog);

    // Callback mutates both target array and items array mid-walk
    const sMutArr = ['a', 'b', 'c'];
    const lMutArr = ['a', 'b', 'c'];
    const sMutItems = ['a', 'b'];
    const lMutItems = ['a', 'b'];
    const sMutRet = stockRemove(sMutArr, sMutItems, (entry: unknown) => {
      if (entry === 'b') {
        sMutArr.push('d');
        sMutItems.push('d');
      }
    });
    const lMutRet = slimRemove(lMutArr, lMutItems, (entry: unknown) => {
      if (entry === 'b') {
        lMutArr.push('d');
        lMutItems.push('d');
      }
    });
    expect(lMutRet).toEqual(sMutRet);
    expect(lMutArr).toEqual(sMutArr);

    // Callback throwing mid-way preserves exact partial state
    const sThrowArr = ['a', 'b', 'c'];
    const lThrowArr = ['a', 'b', 'c'];
    expect(() =>
      stockRemove(sThrowArr, ['a', 'b'], (entry: unknown) => {
        if (entry === 'b') throw new Error('stop');
      }),
    ).toThrow('stop');
    expect(() =>
      slimRemove(lThrowArr, ['a', 'b'], (entry: unknown) => {
        if (entry === 'b') throw new Error('stop');
      }),
    ).toThrow('stop');
    expect(lThrowArr).toEqual(sThrowArr);

    // Integration with phaser-slim-array-utils.cjs
    const ArrayUtils = loadCjsModule(PHASER_SLIM_ARRAY_UTILS, {
      overrides: { 'utils/array/Remove.js': slimRemove },
    }) as { Remove: RemoveFn };
    const list = [1, 2, 3];
    expect(ArrayUtils.Remove(list, 2)).toBe(2);
    expect(list).toEqual([1, 3]);
  });
});

describe('3. phaser-slim-array-each.cjs vs stock utils/array/Each.js', () => {
  type EachFn = (
    array: unknown[],
    callback: unknown,
    context: unknown,
    ...rest: unknown[]
  ) => unknown[];

  const stockEach = loadCjsModule(STOCK_ARRAY_EACH) as EachFn;
  const slimEach = loadCjsModule(PHASER_SLIM_ARRAY_EACH) as EachFn;

  it('preserves arity, exact args forwarding via callback.apply, reusable args buffer, live length, and array-like/sparse parity', () => {
    expect(slimEach.length).toBe(3);
    expect(slimEach.length).toBe(stockEach.length);

    const ctx = { tag: 'pipeline-manager' };
    const cases: Array<{ arr: unknown[]; context: unknown; extra: unknown[] }> = [
      { arr: [], context: ctx, extra: [] },
      { arr: [], context: ctx, extra: ['a', 'b'] },
      { arr: ['p1', 'p2', 'p3'], context: ctx, extra: [] },
      { arr: ['p1', 'p2'], context: ctx, extra: [42] },
      { arr: [1, 2, 3], context: undefined, extra: [undefined, null, 0, { k: 1 }] },
      { arr: [10], context: null, extra: ['x', 'y', 'z'] },
    ];

    for (const c of cases) {
      const sLog: Array<{ ctx: unknown; args: unknown[]; argLen: number }> = [];
      const lLog: Array<{ ctx: unknown; args: unknown[]; argLen: number }> = [];
      const sRet = stockEach(
        c.arr,
        function (this: unknown) {
          sLog.push({ ctx: this, args: Array.from(arguments), argLen: arguments.length });
        },
        c.context,
        ...c.extra,
      );
      const lRet = slimEach(
        c.arr,
        function (this: unknown) {
          lLog.push({ ctx: this, args: Array.from(arguments), argLen: arguments.length });
        },
        c.context,
        ...c.extra,
      );
      expect(lRet).toBe(c.arr);
      expect(sRet).toBe(c.arr);
      expect(lLog).toEqual(sLog);
    }

    // Verify `callback.apply(context, args)` is called with a single reused args array
    const sApplyBuffers = new Set<unknown>();
    const lApplyBuffers = new Set<unknown>();
    const makeSpy = (seen: Set<unknown>) => ({
      apply(thisArg: unknown, argArr: unknown[]) {
        seen.add(argArr);
        expect(thisArg).toBe(ctx);
      },
    });
    stockEach([1, 2, 3], makeSpy(sApplyBuffers), ctx, 'extra');
    slimEach([1, 2, 3], makeSpy(lApplyBuffers), ctx, 'extra');
    expect(lApplyBuffers.size).toBe(1);
    expect(lApplyBuffers.size).toBe(sApplyBuffers.size);

    // Live array mutation during iteration (push + pop)
    const sGrow = [1, 2];
    const lGrow = [1, 2];
    const sGrowSeen: unknown[] = [];
    const lGrowSeen: unknown[] = [];
    stockEach(
      sGrow,
      (v: number) => {
        sGrowSeen.push(v);
        if (v === 1) sGrow.push(3);
      },
      null,
    );
    slimEach(
      lGrow,
      (v: number) => {
        lGrowSeen.push(v);
        if (v === 1) lGrow.push(3);
      },
      null,
    );
    expect(lGrowSeen).toEqual(sGrowSeen);
    expect(lGrowSeen).toEqual([1, 2, 3]);

    // Sparse array & array-like parity
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [1, , 3];
    const sSparseSeen: unknown[] = [];
    const lSparseSeen: unknown[] = [];
    stockEach(sparse, (v: unknown) => sSparseSeen.push(v), null);
    slimEach(sparse, (v: unknown) => lSparseSeen.push(v), null);
    expect(lSparseSeen).toEqual(sSparseSeen);

    const arrayLike = { length: 2, 0: 'alpha', 1: 'beta' } as unknown as unknown[];
    const sLikeSeen: unknown[] = [];
    const lLikeSeen: unknown[] = [];
    expect(slimEach(arrayLike, (v: unknown) => lLikeSeen.push(v), null)).toBe(arrayLike);
    stockEach(arrayLike, (v: unknown) => sLikeSeen.push(v), null);
    expect(lLikeSeen).toEqual(sLikeSeen);
  });
});

describe('4. phaser-slim-visible.cjs vs stock gameobjects/components/Visible.js', () => {
  const PhaserClass = loadCjsModule(STOCK_CLASS) as (def: Record<string, unknown>) => new () => {
    _visible: boolean;
    visible: boolean;
    renderFlags: number;
    setVisible(v: unknown): unknown;
  };
  const StockVisible = loadCjsModule(STOCK_VISIBLE) as Record<string, unknown>;
  const SlimVisible = loadCjsModule(PHASER_SLIM_VISIBLE) as Record<string, unknown>;

  it('matches stock mixin descriptors, Class prototype descriptors, bit-1 renderFlags masking, coercion, evaluation order, and setVisible chaining', () => {
    expect(Object.getOwnPropertyNames(SlimVisible).sort()).toEqual(
      Object.getOwnPropertyNames(StockVisible).sort(),
    );
    expect(SlimVisible['_visible']).toBe(true);

    const StockObj = PhaserClass({
      Mixins: [StockVisible],
      initialize: function StockObj(this: { renderFlags: number }) {
        this.renderFlags = 15;
      },
    });
    const SlimObj = PhaserClass({
      Mixins: [SlimVisible],
      initialize: function SlimObj(this: { renderFlags: number }) {
        this.renderFlags = 15;
      },
    });

    const stockKeys = Object.getOwnPropertyNames(StockObj.prototype).sort();
    const slimKeys = Object.getOwnPropertyNames(SlimObj.prototype).sort();
    expect(slimKeys).toEqual(stockKeys);
    for (const k of stockKeys) {
      const sd = Object.getOwnPropertyDescriptor(StockObj.prototype, k)!;
      const ld = Object.getOwnPropertyDescriptor(SlimObj.prototype, k)!;
      expect(ld.enumerable).toBe(sd.enumerable);
      expect(ld.configurable).toBe(sd.configurable);
      expect(typeof ld.get).toBe(typeof sd.get);
      expect(typeof ld.set).toBe(typeof sd.set);
    }
    expect(SlimObj.prototype.setVisible.length).toBe(StockObj.prototype.setVisible.length);

    const s = new StockObj();
    const l = new SlimObj();
    expect(l.visible).toBe(true);
    expect(l._visible).toBe(true);

    const values: unknown[] = [false, true, 0, 1, '', 'yes', null, undefined, Number.NaN, {}, -1];
    const flagSeeds = [15, 14, 0, 0b1010, 0x80000000 | 0];
    for (const seed of flagSeeds) {
      for (const v of values) {
        s.renderFlags = seed;
        l.renderFlags = seed;
        const sRet = s.setVisible(v);
        const lRet = l.setVisible(v);
        expect(lRet).toBe(l);
        expect(sRet).toBe(s);
        expect(l._visible).toBe(s._visible);
        expect(l.visible).toBe(s.visible);
        expect(l.renderFlags).toBe(s.renderFlags);
      }
    }

    // setVisible routes through `this.visible = value`
    const visibleWrites: unknown[] = [];
    Object.defineProperty(l, 'visible', {
      set(v: unknown) {
        visibleWrites.push(v);
      },
      configurable: true,
    });
    expect(l.setVisible(false)).toBe(l);
    expect(visibleWrites).toEqual([false]);

    // Evaluation order: `_visible` is updated BEFORE `renderFlags` is accessed
    const makeOrderProbe = (Mixin: Record<string, unknown>) => {
      const log: string[] = [];
      const Probe = PhaserClass({ Mixins: [Mixin] });
      const inst = new Probe() as unknown as Record<string, unknown>;
      let vis = true;
      let flags = 15;
      Object.defineProperty(inst, '_visible', {
        get: () => vis,
        set: (v: boolean) => {
          log.push(`_visible=${String(v)}`);
          vis = v;
        },
      });
      Object.defineProperty(inst, 'renderFlags', {
        get: () => {
          log.push('get:renderFlags');
          return flags;
        },
        set: (v: number) => {
          log.push(`set:renderFlags=${v}`);
          flags = v;
        },
      });
      inst['visible'] = false;
      inst['visible'] = true;
      return log;
    };
    expect(makeOrderProbe(SlimVisible)).toEqual(makeOrderProbe(StockVisible));
  });
});

describe('5. phaser-slim-scroll-factor.cjs vs stock gameobjects/components/ScrollFactor.js', () => {
  const PhaserClass = loadCjsModule(STOCK_CLASS) as (def: Record<string, unknown>) => new () => {
    scrollFactorX: unknown;
    scrollFactorY: unknown;
    setScrollFactor(x?: unknown, y?: unknown): unknown;
  };
  const StockScrollFactor = loadCjsModule(STOCK_SCROLL_FACTOR) as Record<string, unknown>;
  const SlimScrollFactor = loadCjsModule(PHASER_SLIM_SCROLL_FACTOR) as Record<string, unknown>;

  it('matches stock defaults, Class prototype shape, y=x defaulting, and 0/-0/NaN/null edge cases', () => {
    expect(Object.getOwnPropertyNames(SlimScrollFactor).sort()).toEqual(
      Object.getOwnPropertyNames(StockScrollFactor).sort(),
    );
    expect(SlimScrollFactor['scrollFactorX']).toBe(1);
    expect(SlimScrollFactor['scrollFactorY']).toBe(1);

    const StockObj = PhaserClass({ Mixins: [StockScrollFactor] });
    const SlimObj = PhaserClass({ Mixins: [SlimScrollFactor] });

    const s = new StockObj();
    const l = new SlimObj();
    expect(l.scrollFactorX).toBe(1);
    expect(l.scrollFactorY).toBe(1);

    const invocations: unknown[][] = [
      [0.5],
      [0.5, undefined],
      [0.5, 0],
      [0, 1],
      [0, 0],
      [-0],
      [1, -0],
      [Number.NaN],
      [0.5, Number.NaN],
      [Number.NaN, 0.25],
      [0.5, null],
      [-2.5, 3.75],
      [],
    ];

    for (const args of invocations) {
      const sRet = s.setScrollFactor(...args);
      const lRet = l.setScrollFactor(...args);
      expect(lRet).toBe(l);
      expect(sRet).toBe(s);
      expect(Object.is(l.scrollFactorX, s.scrollFactorX)).toBe(true);
      expect(Object.is(l.scrollFactorY, s.scrollFactorY)).toBe(true);
    }
  });
});

describe('6. phaser-slim-get-target.cjs vs stock dom/GetTarget.js', () => {
  type GetTargetFn = (element?: unknown) => unknown;

  it('matches stock element ID lookup, nodeType===1 check, empty-string guard, and document.body fallback', () => {
    const appEl = { id: 'app', nodeType: 1 };
    const directEl = { id: 'direct', nodeType: 1 };
    const bodyEl = { tagName: 'BODY', nodeType: 1 };

    let stockGetByIdCalls: string[] = [];
    let slimGetByIdCalls: string[] = [];
    let stockBodyReads = 0;
    let slimBodyReads = 0;

    const makeMockDoc = (calls: string[], onBodyRead: () => void, bodyVal: unknown = bodyEl) => ({
      getElementById(id: string) {
        calls.push(id);
        return id === 'app' ? appEl : null;
      },
      get body() {
        onBodyRead();
        return bodyVal;
      },
    });

    const stockDoc = makeMockDoc(stockGetByIdCalls, () => {
      stockBodyReads += 1;
    });
    const slimDoc = makeMockDoc(slimGetByIdCalls, () => {
      slimBodyReads += 1;
    });

    const stockGetTarget = loadCjsModule(STOCK_GET_TARGET, {
      globals: { document: stockDoc },
    }) as GetTargetFn;
    const slimGetTarget = loadCjsModule(PHASER_SLIM_GET_TARGET, {
      globals: { document: slimDoc },
    }) as GetTargetFn;

    expect(slimGetTarget.length).toBe(1);
    expect(slimGetTarget.length).toBe(stockGetTarget.length);

    const inputs: unknown[] = [
      'app',
      'missing-id',
      '',
      directEl,
      { nodeType: 3 },
      { nodeType: 9 },
      { nodeType: '1' },
      {},
      null,
      undefined,
      0,
      false,
      Number.NaN,
      42,
      true,
      new String('app'),
    ];

    for (const input of inputs) {
      stockGetByIdCalls.length = 0;
      slimGetByIdCalls.length = 0;
      stockBodyReads = 0;
      slimBodyReads = 0;

      const sRet = stockGetTarget(input);
      const lRet = slimGetTarget(input);

      expect(lRet).toBe(sRet);
      expect(slimGetByIdCalls).toEqual(stockGetByIdCalls);
      expect(slimBodyReads).toBe(stockBodyReads);
    }

    // Confirm empty string never calls getElementById('')
    slimGetByIdCalls.length = 0;
    expect(slimGetTarget('')).toBe(bodyEl);
    expect(slimGetByIdCalls).toEqual([]);

    // Confirm document.body === null parity
    const sNullBody = loadCjsModule(STOCK_GET_TARGET, {
      globals: { document: makeMockDoc([], () => {}, null) },
    }) as GetTargetFn;
    const lNullBody = loadCjsModule(PHASER_SLIM_GET_TARGET, {
      globals: { document: makeMockDoc([], () => {}, null) },
    }) as GetTargetFn;
    expect(lNullBody('missing')).toBe(sNullBody('missing'));
    expect(lNullBody('missing')).toBeNull();
  });

  it('safely handles absent or null document without throwing ReferenceError', () => {
    const headlessGetTarget = loadCjsModule(PHASER_SLIM_GET_TARGET, {
      omitDocument: true,
    }) as GetTargetFn;
    const el = { nodeType: 1 };

    expect(headlessGetTarget(el)).toBe(el);
    expect(headlessGetTarget('app')).toBeUndefined();
    expect(headlessGetTarget('')).toBeUndefined();
    expect(headlessGetTarget(null)).toBeUndefined();
    expect(headlessGetTarget({ nodeType: 3 })).toBeUndefined();

    const nullDocGetTarget = loadCjsModule(PHASER_SLIM_GET_TARGET, {
      globals: { document: null },
    }) as GetTargetFn;
    expect(nullDocGetTarget(el)).toBe(el);
    expect(nullDocGetTarget('app')).toBeUndefined();
    expect(nullDocGetTarget('')).toBeUndefined();
  });
});

describe('7. Vite slim-vs-full wiring, SpliceOne exclusion, non-collisions, and static hygiene', () => {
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

  it('intercepts all 6 kept modules in build + optimizeDeps, excludes dead SpliceOne, leaves full mode untouched, and passes static hygiene', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    const positiveCases: Array<[string, string | undefined, string]> = [
      ['phaser/src/scene/Scene.js', undefined, PHASER_SLIM_SCENE],
      [
        './Scene',
        `${CONFIG_ROOT}/node_modules/phaser/src/scene/SceneManager.js`,
        PHASER_SLIM_SCENE,
      ],
      ['phaser/src/utils/array/Remove.js', undefined, PHASER_SLIM_ARRAY_REMOVE],
      [
        '../utils/array/Remove',
        `${CONFIG_ROOT}/node_modules/phaser/src/structs/List.js`,
        PHASER_SLIM_ARRAY_REMOVE,
      ],
      ['phaser/src/utils/array/Each.js', undefined, PHASER_SLIM_ARRAY_EACH],
      [
        '../../utils/array/Each',
        `${CONFIG_ROOT}/node_modules/phaser/src/renderer/webgl/PipelineManager.js`,
        PHASER_SLIM_ARRAY_EACH,
      ],
      ['phaser/src/gameobjects/components/Visible.js', undefined, PHASER_SLIM_VISIBLE],
      [
        './Visible',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_VISIBLE,
      ],
      ['phaser/src/gameobjects/components/ScrollFactor.js', undefined, PHASER_SLIM_SCROLL_FACTOR],
      [
        './ScrollFactor',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_SCROLL_FACTOR,
      ],
      ['phaser/src/dom/GetTarget.js', undefined, PHASER_SLIM_GET_TARGET],
      [
        '../dom/GetTarget',
        `${CONFIG_ROOT}/node_modules/phaser/src/scale/ScaleManager.js`,
        PHASER_SLIM_GET_TARGET,
      ],
    ];

    for (const [source, importer, expected] of positiveCases) {
      expect(await resolveWithPlugin(plugin, source, importer)).toBe(norm(expected));
    }

    // SpliceOne is tree-shaken out once slim Remove inlines removeOne (+0 B delta -> excluded)
    expect(await resolveWithPlugin(plugin, 'phaser/src/utils/array/SpliceOne.js')).toBeNull();
    expect(
      existsSync(resolve(CONFIG_ROOT, 'tools/release/phaser-slim-array-splice-one.cjs')),
    ).toBe(false);

    // Non-collision checks for unrelated subpaths
    expect(
      await resolveWithPlugin(
        plugin,
        './Visible',
        `${CONFIG_ROOT}/node_modules/phaser/src/cameras/2d/Camera.js`,
      ),
    ).toBeNull();
    expect(
      await resolveWithPlugin(
        plugin,
        './Remove',
        `${CONFIG_ROOT}/node_modules/phaser/src/structs/Map.js`,
      ),
    ).toBeNull();
    expect(
      await resolveWithPlugin(
        plugin,
        './GetTarget',
        `${CONFIG_ROOT}/node_modules/phaser/src/input/InputManager.js`,
      ),
    ).toBeNull();

    // Both Vite build plugin and dev optimizeDeps plugin intercept all 6 modules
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
      ['phaser/src/scene/Scene.js', PHASER_SLIM_SCENE],
      ['phaser/src/utils/array/Remove.js', PHASER_SLIM_ARRAY_REMOVE],
      ['phaser/src/utils/array/Each.js', PHASER_SLIM_ARRAY_EACH],
      ['phaser/src/gameobjects/components/Visible.js', PHASER_SLIM_VISIBLE],
      ['phaser/src/gameobjects/components/ScrollFactor.js', PHASER_SLIM_SCROLL_FACTOR],
      ['phaser/src/dom/GetTarget.js', PHASER_SLIM_GET_TARGET],
    ];

    for (const [spec, expected] of specPairs) {
      expect(await resolveWithPlugin(buildPlugin!, spec)).toBe(norm(expected));
      expect(await resolveWithPlugin(devPlugin!, spec)).toBe(norm(expected));
    }

    // Full mode leaves Phaser completely untouched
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
      PHASER_SLIM_SCENE,
      PHASER_SLIM_ARRAY_REMOVE,
      PHASER_SLIM_ARRAY_EACH,
      PHASER_SLIM_VISIBLE,
      PHASER_SLIM_SCROLL_FACTOR,
      PHASER_SLIM_GET_TARGET,
    ]) {
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathPattern);
    }

    // Exact Function.length & Function.name parity vs stock Phaser 3.90
    const stockRemove = loadCjsModule(STOCK_ARRAY_REMOVE) as (...a: unknown[]) => unknown;
    const slimRemove = loadCjsModule(PHASER_SLIM_ARRAY_REMOVE) as (...a: unknown[]) => unknown;
    const stockEach = loadCjsModule(STOCK_ARRAY_EACH) as (...a: unknown[]) => unknown;
    const slimEach = loadCjsModule(PHASER_SLIM_ARRAY_EACH) as (...a: unknown[]) => unknown;
    const stockScroll = loadCjsModule(STOCK_SCROLL_FACTOR) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimScroll = loadCjsModule(PHASER_SLIM_SCROLL_FACTOR) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const stockVisible = loadCjsModule(STOCK_VISIBLE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimVisible = loadCjsModule(PHASER_SLIM_VISIBLE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const stockGetTarget = loadCjsModule(STOCK_GET_TARGET) as (...a: unknown[]) => unknown;
    const slimGetTarget = loadCjsModule(PHASER_SLIM_GET_TARGET) as (...a: unknown[]) => unknown;

    expect(slimRemove.name).toBe(stockRemove.name);
    expect(slimRemove.length).toBe(stockRemove.length);
    expect(slimEach.name).toBe(stockEach.name);
    expect(slimEach.length).toBe(stockEach.length);
    expect(slimScroll.setScrollFactor!.length).toBe(stockScroll.setScrollFactor!.length);
    expect(slimVisible.setVisible!.length).toBe(stockVisible.setVisible!.length);
    expect(slimGetTarget.name).toBe(stockGetTarget.name);
    expect(slimGetTarget.length).toBe(stockGetTarget.length);
  });
});
