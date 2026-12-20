import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_CLASS,
  PHASER_SLIM_EXTEND,
  PHASER_SLIM_GET_INNER_HEIGHT,
  PHASER_SLIM_GET_VALUE,
  PHASER_SLIM_INPUT_PLUGIN_CACHE,
  PHASER_SLIM_PLUGIN_CACHE,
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
    Date,
    RegExp,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    Proxy,
    isFinite,
    isNaN,
    ...(options.globals ?? {}),
  };
  if (!('window' in sandbox)) {
    sandbox['window'] = sandbox;
  }
  const ctx = createContext(sandbox);

  function resolveCjsPath(spec: string, fromFile: string): string {
    if (spec.startsWith('phaser/src/')) {
      const base = resolve(CONFIG_ROOT, 'node_modules', spec);
      if (existsSync(base)) return base;
      if (existsSync(`${base}.js`)) return `${base}.js`;
      if (existsSync(resolve(base, 'index.js'))) return resolve(base, 'index.js');
      return base;
    }
    const base = resolve(dirname(fromFile), spec);
    if (existsSync(base) && !existsSync(resolve(base, 'index.js'))) return base;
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

const STOCK_CLASS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js');
const STOCK_PLUGIN_CACHE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/plugins/PluginCache.js');
const STOCK_INPUT_PLUGIN_CACHE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/input/InputPluginCache.js',
);
const STOCK_GET_VALUE = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/GetValue.js');
const STOCK_EXTEND = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/object/Extend.js');
const STOCK_GET_INNER_HEIGHT = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/dom/GetInnerHeight.js',
);

interface ClassFactory {
  (definition?: Record<string, unknown> | null): new (...args: unknown[]) => Record<string, unknown>;
  new (
    definition?: Record<string, unknown> | null,
  ): new (...args: unknown[]) => Record<string, unknown>;
  extend(
    ctor: Function,
    definition: Record<string, unknown>,
    isClassDescriptor?: boolean,
    parent?: Function,
  ): void;
  mixin(myClass: Function, mixins: unknown): void;
  ignoreFinals: boolean;
}

describe('1. phaser-slim-class.cjs vs stock utils/Class.js', () => {
  const StockClass = loadCjsModule(STOCK_CLASS) as ClassFactory;
  const SlimClass = loadCjsModule(PHASER_SLIM_CLASS) as ClassFactory;

  it('matches arity, static helpers, empty definitions, and initialize validation/mutation semantics', () => {
    expect(SlimClass.length).toBe(StockClass.length);
    expect(SlimClass.extend.length).toBe(StockClass.extend.length);
    expect(SlimClass.mixin.length).toBe(StockClass.mixin.length);
    expect(SlimClass.ignoreFinals).toBe(false);
    expect(StockClass.ignoreFinals).toBe(false);

    // Empty / undefined / null definitions
    for (const def of [undefined, null, {}]) {
      const SC = new StockClass(def);
      const LC = new SlimClass(def);
      const si = new SC();
      const li = new LC();
      expect(SC.prototype.constructor).toBe(SC);
      expect(LC.prototype.constructor).toBe(LC);
      expect(si instanceof SC).toBe(true);
      expect(li instanceof LC).toBe(true);
    }

    // Non-function truthy initialize throws exact message without mutating definition
    for (const badInit of [123, 'not-a-fn', {}, [], true]) {
      const sDef: Record<string, unknown> = { initialize: badInit, Extends: function B() {}, a: 1 };
      const lDef: Record<string, unknown> = { initialize: badInit, Extends: function B() {}, a: 1 };
      expect(() => new StockClass(sDef)).toThrow('initialize must be a function');
      expect(() => new SlimClass(lDef)).toThrow('initialize must be a function');
      expect('initialize' in lDef).toBe('initialize' in sDef);
      expect('Extends' in lDef).toBe('Extends' in sDef);
    }

    // Falsy initialize values do NOT throw and remain on prototype (exact stock parity)
    for (const falsyInit of [0, '', false, undefined]) {
      const sDef: Record<string, unknown> = { initialize: falsyInit, tag: 'ok' };
      const lDef: Record<string, unknown> = { initialize: falsyInit, tag: 'ok' };
      const SC = new StockClass(sDef);
      const LC = new SlimClass(lDef);
      expect(LC.prototype['initialize']).toBe(SC.prototype['initialize']);
      expect('initialize' in lDef).toBe('initialize' in sDef);
      expect(LC.prototype['tag']).toBe('ok');
    }

    // Mutating-safe delete of initialize, Extends, Mixins parity
    function Base(this: Record<string, unknown>, v: unknown) {
      this['baseVal'] = v;
    }
    const MixA = { mixed: 7 };
    const sDef: Record<string, unknown> = {
      initialize: function (this: Record<string, unknown>, v: unknown) {
        Base.call(this, v);
      },
      Extends: Base,
      Mixins: MixA,
      keep: 42,
    };
    const lDef: Record<string, unknown> = {
      initialize: function (this: Record<string, unknown>, v: unknown) {
        Base.call(this, v);
      },
      Extends: Base,
      Mixins: MixA,
      keep: 42,
    };
    const SC = new StockClass(sDef);
    const LC = new SlimClass(lDef);
    expect(Object.keys(lDef).sort()).toEqual(Object.keys(sDef).sort());
    expect('initialize' in lDef).toBe(false);
    expect('Extends' in lDef).toBe(false);
    expect('Mixins' in lDef).toBe(false);
    expect((new LC('hi'))['baseVal']).toBe((new SC('hi'))['baseVal']);
  });

  it('matches Extends inheritance, default super-forwarding ctor, and single/array Mixins precedence', () => {
    function runScenario(ClassFn: ClassFactory) {
      const Base = new ClassFn({
        initialize: function (this: Record<string, unknown>, a: number, b: number) {
          this['sum'] = a + b;
        },
        kind: 'base',
        greet() {
          return 'base';
        },
      });

      const DefaultCtorSub = new ClassFn({
        Extends: Base,
        extra: 99,
      });

      const MixinCtor = new ClassFn({
        fromCtorMixin() {
          return 'ctor-mixin';
        },
        shared: 'from-ctor',
      });

      const plainMixinA = {
        shared: 'from-plain-a',
        onlyA: 1,
        prop: {
          get(this: Record<string, unknown>) {
            return (this['_p'] as number) ?? 10;
          },
          set(this: Record<string, unknown>, v: number) {
            this['_p'] = v * 2;
          },
        },
      };

      const plainMixinB = {
        shared: 'from-plain-b',
        onlyB: 2,
      };

      // Single mixin (object) + single mixin (constructor) + array mixins + class overrides
      const SingleObj = new ClassFn({ Mixins: plainMixinA });
      const SingleCtor = new ClassFn({ Mixins: MixinCtor });
      const Combined = new ClassFn({
        Extends: Base,
        Mixins: [MixinCtor, plainMixinA, plainMixinB],
        shared: 'from-class',
        onlyB: 20,
      });

      const subInst = new DefaultCtorSub(11, 31);
      const combInst = new Combined(3, 4);
      combInst['prop'] = 5;

      const sObjInst = new SingleObj();
      const sCtorInst = new SingleCtor();

      return {
        subIsBase: subInst instanceof Base,
        subCtorOk: DefaultCtorSub.prototype.constructor === DefaultCtorSub,
        subSum: subInst['sum'],
        subExtra: subInst['extra'],
        combIsBase: combInst instanceof Base,
        combSum: combInst['sum'],
        combShared: combInst['shared'],
        combOnlyA: combInst['onlyA'],
        combOnlyB: combInst['onlyB'],
        combFromCtor: (combInst['fromCtorMixin'] as () => string)(),
        combProp: combInst['prop'],
        sObjOnlyA: sObjInst['onlyA'],
        sCtorMethod: (sCtorInst['fromCtorMixin'] as () => string)(),
      };
    }

    expect(runScenario(SlimClass)).toEqual(runScenario(StockClass));
  });

  it('matches getter/setter descriptor defaults, explicit flags, final property error, ignoreFinals, and null-proto mixins', () => {
    function runDescriptors(ClassFn: ClassFactory) {
      const Parent = new ClassFn({
        defaultAcc: {
          get() {
            return 1;
          },
        },
        explicitFlags: {
          get() {
            return 2;
          },
          enumerable: false,
          configurable: true,
        },
        nullEnum: {
          get() {
            return 3;
          },
          enumerable: null,
        },
        finalProp: {
          get() {
            return 'final';
          },
          configurable: false,
        },
      });

      const dDefault = Object.getOwnPropertyDescriptor(Parent.prototype, 'defaultAcc')!;
      const dExplicit = Object.getOwnPropertyDescriptor(Parent.prototype, 'explicitFlags')!;
      const dNullEnum = Object.getOwnPropertyDescriptor(Parent.prototype, 'nullEnum')!;
      const dFinal = Object.getOwnPropertyDescriptor(Parent.prototype, 'finalProp')!;

      let errMsg: string | null = null;
      try {
        new ClassFn({
          Extends: Parent,
          finalProp: {
            get() {
              return 'override';
            },
          },
        });
      } catch (e) {
        errMsg = (e as Error).message;
      }

      // Now skip finals via Class.ignoreFinals = true
      let ignoredVal: unknown;
      ClassFn.ignoreFinals = true;
      try {
        const Child = new ClassFn({
          Extends: Parent,
          finalProp: {
            get() {
              return 'should-skip';
            },
          },
          otherProp: {
            set(this: Record<string, unknown>, v: unknown) {
              this['_o'] = v;
            },
          },
        });
        const inst = new Child();
        inst['otherProp'] = 'set-only';
        ignoredVal = { val: inst['finalProp'], other: inst['_o'] };
      } finally {
        ClassFn.ignoreFinals = false;
      }

      // Prototype accessor copied via constructor mixin
      const AccMixin = new ClassFn({
        accessorFromProto: {
          get(this: Record<string, unknown>) {
            return (this['_x'] as number) ?? 5;
          },
          set(this: Record<string, unknown>, v: number) {
            this['_x'] = v + 1;
          },
        },
      });
      const Host = new ClassFn({ Mixins: AccMixin });
      const hostInst = new Host();
      hostInst['accessorFromProto'] = 41;

      // Inherited properties on definition are NOT copied
      const inheritedDef = Object.create({ inheritedKey: 'nope' }) as Record<string, unknown>;
      inheritedDef['ownKey'] = 'yes';
      const OwnOnly = new ClassFn(inheritedDef);

      return {
        defaultEnum: dDefault.enumerable,
        defaultConf: dDefault.configurable,
        explicitEnum: dExplicit.enumerable,
        explicitConf: dExplicit.configurable,
        nullEnum: dNullEnum.enumerable,
        finalConf: dFinal.configurable,
        errMsg,
        ignoredVal,
        hostAcc: hostInst['accessorFromProto'],
        hasInherited: 'inheritedKey' in OwnOnly.prototype,
        ownKey: OwnOnly.prototype['ownKey'],
      };
    }

    const s = runDescriptors(StockClass);
    const l = runDescriptors(SlimClass);
    expect(l).toEqual(s);
    expect(l.errMsg).toBe(
      "cannot override final property 'finalProp', set Class.ignoreFinals = true to skip",
    );
    expect(l.defaultEnum).toBe(true);
    expect(l.defaultConf).toBe(true);
    expect(l.nullEnum).toBe(false);

    // Bonus: Object.create(null) mixin works safely in slim Class
    const nullMixin = Object.create(null) as Record<string, unknown>;
    nullMixin['safe'] = 77;
    const NullHost = new SlimClass({ Mixins: nullMixin });
    expect((new NullHost())['safe']).toBe(77);
  });
});

describe('2. phaser-slim-plugin-cache.cjs vs stock plugins/PluginCache.js', () => {
  interface PluginCacheLike {
    register(key: string, plugin: unknown, mapping?: string, custom?: unknown): void;
    registerCustom(key: string, plugin: unknown, mapping?: string, data?: unknown): void;
    hasCore(key: string): boolean;
    hasCustom(key: string): boolean;
    getCore(key: string): { plugin: unknown; mapping?: string; custom?: unknown } | undefined;
    getCustom(key: string): { plugin: unknown; mapping?: string; data?: unknown } | undefined;
    getCustomClass(key: string): unknown;
    remove(key: string): void;
    removeCustom(key: string): void;
    destroyCorePlugins(): void;
    destroyCustomPlugins(): void;
  }

  it('matches all 11 static methods and full lifecycle parity with stock PluginCache', () => {
    const stock = loadCjsModule(STOCK_PLUGIN_CACHE) as PluginCacheLike;
    const slim = loadCjsModule(PHASER_SLIM_PLUGIN_CACHE) as PluginCacheLike;

    expect(Object.keys(slim).sort()).toEqual(Object.keys(stock).sort());
    expect(Object.keys(slim)).toHaveLength(11);

    function CoreA() {}
    function CoreB() {}
    function CustomA() {}
    function CustomB() {}

    function runLifecycle(cache: PluginCacheLike) {
      const snap: Record<string, unknown> = {};
      snap['initHasCore'] = cache.hasCore('A');
      snap['initHasProto'] = [cache.hasCore('toString'), cache.hasCustom('constructor')];
      snap['initCustomClassMissing'] = [
        cache.getCustomClass('Missing'),
        cache.getCustomClass('toString'),
      ];

      cache.register('A', CoreA, 'a');
      cache.register('B', CoreB, 'b', true);
      cache.register('C', CoreA, 'c', undefined);
      cache.register('D', CoreA, 'd', null);
      cache.registerCustom('CA', CustomA, 'ca', { level: 1 });
      cache.registerCustom('CB', CustomB, 'cb');
      cache.registerCustom('CUndef', undefined, 'cu', null);

      snap['afterReg'] = {
        hasCoreA: cache.hasCore('A'),
        hasCoreMissing: cache.hasCore('Z'),
        hasCustomCA: cache.hasCustom('CA'),
        getCoreA: cache.getCore('A'),
        getCoreB: cache.getCore('B'),
        getCoreC: cache.getCore('C'),
        getCoreD: cache.getCore('D'),
        getCoreMissing: cache.getCore('Missing'),
        getCustomCA: cache.getCustom('CA'),
        getCustomCB: cache.getCustom('CB'),
        getCustomMissing: cache.getCustom('Missing'),
        getCustomClassCA: cache.getCustomClass('CA') === CustomA,
        getCustomClassCUndef: cache.getCustomClass('CUndef'),
      };

      // Cross-isolation on remove & no-op on missing/prototype keys
      cache.remove('CA');
      cache.remove('Missing');
      cache.remove('toString');
      cache.removeCustom('A');
      cache.removeCustom('Missing');
      cache.removeCustom('toString');
      snap['afterCrossRemove'] = {
        hasCoreA: cache.hasCore('A'),
        hasCustomCA: cache.hasCustom('CA'),
      };

      cache.remove('A');
      cache.removeCustom('CA');
      snap['afterDirectRemove'] = {
        hasCoreA: cache.hasCore('A'),
        getCoreA: cache.getCore('A'),
        hasCustomCA: cache.hasCustom('CA'),
        getCustomClassCA: cache.getCustomClass('CA'),
      };

      // destroyCorePlugins leaves custom intact; destroyCustomPlugins leaves re-registered core intact
      cache.destroyCorePlugins();
      snap['afterDestroyCore'] = {
        hasCoreB: cache.hasCore('B'),
        hasCustomCB: cache.hasCustom('CB'),
      };

      cache.register('ReReg', CoreA, 'rr');
      cache.destroyCustomPlugins();
      snap['afterDestroyCustom'] = {
        hasCoreReReg: cache.hasCore('ReReg'),
        hasCustomCB: cache.hasCustom('CB'),
        getCustomClassCB: cache.getCustomClass('CB'),
      };

      return snap;
    }

    expect(runLifecycle(slim)).toEqual(runLifecycle(stock));

    // Bonus safety: registering key 'hasOwnProperty' does not break slim PluginCache
    const slimSafe = loadCjsModule(PHASER_SLIM_PLUGIN_CACHE) as PluginCacheLike;
    function SafePlugin() {}
    slimSafe.register('hasOwnProperty', SafePlugin, 'hp');
    expect(slimSafe.hasCore('hasOwnProperty')).toBe(true);
    expect(slimSafe.hasCore('other')).toBe(false);
    slimSafe.remove('hasOwnProperty');
    expect(slimSafe.hasCore('hasOwnProperty')).toBe(false);
  });
});

describe('3. phaser-slim-input-plugin-cache.cjs vs stock input/InputPluginCache.js', () => {
  interface InputPluginCacheLike {
    register(
      key: string,
      plugin: new (target: unknown) => unknown,
      mapping: string,
      settingsKey: string,
      configKey: string,
    ): void;
    getPlugin(key: string):
      | { plugin: unknown; mapping: string; settingsKey: string; configKey: string }
      | undefined;
    install(target: Record<string, unknown>): void;
    remove(key: string): void;
  }

  it('matches register, getPlugin, GetValue-gated install, and remove parity with stock', () => {
    const stock = loadCjsModule(STOCK_INPUT_PLUGIN_CACHE) as InputPluginCacheLike;
    const slimWithStockGetValue = loadCjsModule(
      PHASER_SLIM_INPUT_PLUGIN_CACHE,
    ) as InputPluginCacheLike;
    const slimGetValue = loadCjsModule(PHASER_SLIM_GET_VALUE);
    const slimWithSlimGetValue = loadCjsModule(PHASER_SLIM_INPUT_PLUGIN_CACHE, {
      overrides: { 'utils/object/GetValue.js': slimGetValue },
    }) as InputPluginCacheLike;

    expect(Object.keys(slimWithSlimGetValue).sort()).toEqual(Object.keys(stock).sort());

    function runScenario(cache: InputPluginCacheLike) {
      const created: string[] = [];
      class KbPlugin {
        public readonly owner: unknown;
        public readonly tag = 'kb';
        constructor(target: unknown) {
          this.owner = target;
          created.push('kb');
        }
      }
      class MousePlugin {
        public readonly owner: unknown;
        public readonly tag = 'mouse';
        constructor(target: unknown) {
          this.owner = target;
          created.push('mouse');
        }
      }
      class NestedPlugin {
        public readonly owner: unknown;
        public readonly tag = 'nested';
        constructor(target: unknown) {
          this.owner = target;
          created.push('nested');
        }
      }

      cache.register('KeyboardPlugin', KbPlugin, 'keyboard', 'keyboard', 'inputKeyboard');
      cache.register('MousePlugin', MousePlugin, 'mouse', 'mouse', 'inputMouse');
      cache.register('NestedPlugin', NestedPlugin, 'nested', 'deep.enabled', 'inputNested');

      const entryKb = cache.getPlugin('KeyboardPlugin');
      const entryMissing = cache.getPlugin('Missing');

      // Case 1: settings overrides config (keyboard=false overrides config true; mouse falls back to config true; nested dotted settings=true overrides config false)
      const target1: Record<string, unknown> = {
        scene: {
          sys: {
            settings: { input: { keyboard: false, deep: { enabled: true } } },
            game: { config: { inputKeyboard: true, inputMouse: true, inputNested: false } },
          },
        },
      };
      cache.install(target1);

      // Case 2: remove MousePlugin and no-op remove missing/toString, then install with empty settings
      cache.remove('MousePlugin');
      cache.remove('DoesNotExist');
      cache.remove('toString');

      const target2: Record<string, unknown> = {
        scene: {
          sys: {
            settings: { input: undefined },
            game: { config: { inputKeyboard: true, inputMouse: true, inputNested: false } },
          },
        },
      };
      cache.install(target2);

      return {
        entryKbMeta: entryKb
          ? {
              mapping: entryKb.mapping,
              settingsKey: entryKb.settingsKey,
              configKey: entryKb.configKey,
              sameCtor: entryKb.plugin === KbPlugin,
            }
          : null,
        entryMissing,
        t1Kb: target1['keyboard'] !== undefined,
        t1MouseOwner: (target1['mouse'] as MousePlugin | undefined)?.owner === target1,
        t1NestedOwner: (target1['nested'] as NestedPlugin | undefined)?.owner === target1,
        t2KbOwner: (target2['keyboard'] as KbPlugin | undefined)?.owner === target2,
        t2Mouse: target2['mouse'] !== undefined,
        t2Nested: target2['nested'] !== undefined,
        created,
        mouseAfterRemove: cache.getPlugin('MousePlugin'),
      };
    }

    const expected = runScenario(stock);
    expect(runScenario(slimWithStockGetValue)).toEqual(expected);
    expect(runScenario(slimWithSlimGetValue)).toEqual(expected);
  });
});

describe('4. phaser-slim-get-value.cjs vs stock utils/object/GetValue.js', () => {
  type GetValueFn = (source: unknown, key: string, defaultValue: unknown, altSource?: unknown) => unknown;
  const stockGetValue = loadCjsModule(STOCK_GET_VALUE) as GetValueFn;
  const slimGetValue = loadCjsModule(PHASER_SLIM_GET_VALUE) as GetValueFn;

  it('matches stock across null/number guards, top-level/altSource precedence, falsy leaves, and deep dot paths', () => {
    expect(slimGetValue.length).toBe(stockGetValue.length);

    const inheritedSrc = Object.create({ protoKey: 'fromProto', deep: { x: 1 } });
    inheritedSrc.ownKey = 'fromOwn';

    const cases: Array<[unknown, string, unknown, unknown?]> = [
      // Null / undefined / falsy / number guards
      [null, 'a', 'def'],
      [undefined, 'a', 'def'],
      [false, 'a', 'def'],
      ['', 'a', 'def'],
      [0, 'a', 'def', { a: 99 }],
      [42, 'a', 'def', { a: 99 }],
      [Number.NaN, 'a', 'def', { a: 99 }],
      [null, 'a', 'def', { a: 123 }],
      [undefined, 'a.b', 'def', { a: { b: 456 } }],
      ['', 'a', 'def', { a: 'alt' }],
      ['abc', 'length', -1],
      ['abc', '1', 'def'],
      // Top-level own-property checks & inherited rejection
      [{ a: 1 }, 'a', 0],
      [{ a: 0 }, 'a', 9],
      [{ a: '' }, 'a', 'fallback'],
      [{ a: false }, 'a', true],
      [{ a: null }, 'a', 'fallback'],
      [{ a: undefined }, 'a', 'fallback'],
      [{ a: Number.NaN }, 'a', 1],
      [inheritedSrc, 'protoKey', 'def'],
      [inheritedSrc, 'ownKey', 'def'],
      [inheritedSrc, 'deep.x', 'def'],
      [{ a: 1 }, 'toString', 'def'],
      // Literal dotted key precedence vs nested dot path
      [{ 'a.b': 'flat', a: { b: 'nested' } }, 'a.b', 'def'],
      [{ a: { b: 'nested-src' } }, 'a.b', 'def', { 'a.b': 'flat-alt' }],
      // Nested dot-path traversal + falsy leaves (0, -0, '', false, null, undefined, NaN)
      [{ a: { b: { c: 0 } } }, 'a.b.c', 99, { a: { b: { c: 7 } } }],
      [{ a: { b: { c: -0 } } }, 'a.b.c', 99],
      [{ a: { b: { c: '' } } }, 'a.b.c', 'def', { a: { b: { c: 'alt' } } }],
      [{ a: { b: { c: false } } }, 'a.b.c', true, { a: { b: { c: true } } }],
      [{ a: { b: { c: null } } }, 'a.b.c', 'def', { a: { b: { c: 'alt' } } }],
      [{ a: { b: { c: undefined } } }, 'a.b.c', 'def', { a: { b: { c: 'alt' } } }],
      [{ a: { b: { c: Number.NaN } } }, 'a.b.c', 1, { a: { b: { c: 2 } } }],
      // altSource fallback when source misses at root, middle, or leaf depth
      [{ x: 1 }, 'a.b.c', 'def', { a: { b: { c: 'from-alt' } } }],
      [{ a: { x: 1 } }, 'a.b.c', 'def', { a: { b: { c: 0 } } }],
      [{ a: { b: { x: 1 } } }, 'a.b.c', 'def', { a: { b: { c: false } } }],
      [{ a: null }, 'a.b', 'def', { a: { b: 'alt-after-null' } }],
      [{ a: 1 }, 'a.b', 'def', { a: { b: 'alt-after-prim' } }],
      [{ a: { b: 1 }, c: 2 }, 'a.x.c', 'def', { a: { x: { c: 'alt' } } }],
      [{ a: { b: 1 } }, 'a.b.c', 'def', { a: { b: 2 } }],
      // Edge keys: empty, dots, string indexing
      [{ '': 'empty' }, '', 'def'],
      [{}, '', 'def'],
      [{ '': { '': 'dotdot' } }, '.', 'def'],
      [{ a: { '': 'trailing' } }, 'a.', 'def'],
      [{ s: 'hi' }, 's.0', 'def'],
      [undefined, 'a.b', 'def', 42],
    ];

    for (const [src, key, defVal, alt] of cases) {
      const expected = stockGetValue(src, key, defVal, alt);
      const actual = slimGetValue(src, key, defVal, alt);
      expect(Object.is(actual, expected), `key=${key}`).toBe(true);
    }

    // Bonus safety: Object.create(null) as source, altSource, and nested objects
    const nullLeaf = Object.create(null) as Record<string, unknown>;
    nullLeaf['zero'] = 0;
    nullLeaf['empty'] = '';
    const nullMid = Object.create(null) as Record<string, unknown>;
    nullMid['leaf'] = nullLeaf;
    const nullRoot = Object.create(null) as Record<string, unknown>;
    nullRoot['mid'] = nullMid;
    nullRoot['top'] = false;

    const nullAlt = Object.create(null) as Record<string, unknown>;
    nullAlt['mid'] = Object.create(null);
    (nullAlt['mid'] as Record<string, unknown>)['fallback'] = 'ok';

    expect(slimGetValue(nullRoot, 'top', true)).toBe(false);
    expect(slimGetValue(nullRoot, 'mid.leaf.zero', 99)).toBe(0);
    expect(slimGetValue(nullRoot, 'mid.leaf.empty', 'x')).toBe('');
    expect(slimGetValue(nullRoot, 'mid.fallback', 'miss', nullAlt)).toBe('ok');
    expect(slimGetValue(nullRoot, 'mid.missing', 'miss', nullAlt)).toBe('miss');
  });
});

describe('5. phaser-slim-extend.cjs vs stock utils/object/Extend.js', () => {
  type ExtendFn = (...args: unknown[]) => unknown;
  const stockExtend = loadCjsModule(STOCK_EXTEND) as ExtendFn;
  const slimExtend = loadCjsModule(PHASER_SLIM_EXTEND) as ExtendFn;

  it('matches shallow, deep, 1-arg this, circular guard, undefined-skip, and IsPlainObject parity', () => {
    expect(slimExtend.length).toBe(stockExtend.length);

    // 0-arg and boolean-only calls (pass explicit `this` for 1-arg `false` where target=this)
    expect(slimExtend()).toEqual(stockExtend());
    expect(slimExtend(true)).toEqual(stockExtend(true));
    const falseHostS = { keep: 1 };
    const falseHostL = { keep: 1 };
    expect(slimExtend.call(falseHostL, false)).toBe(falseHostL);
    expect(stockExtend.call(falseHostS, false)).toBe(falseHostS);
    expect(falseHostL).toEqual(falseHostS);

    // Null/undefined target and skipped null/undefined sources
    expect(slimExtend(null, { a: 1 }, null, undefined, { b: 2 })).toEqual(
      stockExtend(null, { a: 1 }, null, undefined, { b: 2 }),
    );
    expect(slimExtend(true, undefined, { a: { x: 1 } }, { a: { y: 2 } })).toEqual(
      stockExtend(true, undefined, { a: { x: 1 } }, { a: { y: 2 } }),
    );

    // 1-arg target = this (shallow) & 2-arg deep target = this
    const hostS1: Record<string, unknown> = { base: 1 };
    const hostL1: Record<string, unknown> = { base: 1 };
    expect(slimExtend.call(hostL1, { added: 2 })).toBe(hostL1);
    expect(stockExtend.call(hostS1, { added: 2 })).toBe(hostS1);
    expect(hostL1).toEqual(hostS1);

    const hostS2: Record<string, unknown> = { nested: { a: 1 } };
    const hostL2: Record<string, unknown> = { nested: { a: 1 } };
    const deepSrc = { nested: { b: 2 } };
    expect(slimExtend.call(hostL2, true, deepSrc)).toBe(hostL2);
    expect(stockExtend.call(hostS2, true, deepSrc)).toBe(hostS2);
    expect(hostL2).toEqual(hostS2);
    expect(hostL2['nested']).not.toBe(deepSrc.nested);

    // Undefined values skipped; falsy values copied
    const sUndef = stockExtend(
      { a: 1, b: 2, c: 3, d: 4, e: 5 },
      { a: undefined, b: null, c: 0, d: false, e: '' },
    );
    const lUndef = slimExtend(
      { a: 1, b: 2, c: 3, d: 4, e: 5 },
      { a: undefined, b: null, c: 0, d: false, e: '' },
    );
    expect(lUndef).toEqual(sUndef);

    // Circular target === copy guard
    const circS: Record<string, unknown> = { ok: 1 };
    const circL: Record<string, unknown> = { ok: 1 };
    stockExtend(circS, { self: circS, next: 2 });
    slimExtend(circL, { self: circL, next: 2 });
    expect(circL).toEqual(circS);
    expect('self' in circL).toBe(false);

    // Shallow shares nested references
    const sharedInner = { k: 1 };
    const shallowS = stockExtend({}, { inner: sharedInner }) as Record<string, unknown>;
    const shallowL = slimExtend({}, { inner: sharedInner }) as Record<string, unknown>;
    expect(shallowL['inner']).toBe(sharedInner);
    expect(shallowS['inner']).toBe(sharedInner);

    // Deep merges plain objects, null-proto objects, arrays, and replaces mismatched types
    const nullProtoSrc = Object.create(null) as Record<string, unknown>;
    nullProtoSrc['n'] = 9;
    const makeDeepTarget = () => ({
      obj: { a: 1, arr: [1, 2, 3] },
      mismatchToArr: { x: 1 },
      mismatchToObj: [1, 2],
      fromPrim: 5,
    });
    const makeDeepSource = () => ({
      obj: { b: 2, arr: [10, 20] },
      mismatchToArr: [7, 8],
      mismatchToObj: { y: 3 },
      fromPrim: nullProtoSrc,
    });

    const deepTargetS = makeDeepTarget();
    const deepSourceS = makeDeepSource();
    const deepResS = stockExtend(true, deepTargetS, deepSourceS) as Record<string, unknown>;

    const deepTargetL = makeDeepTarget();
    const deepSourceL = makeDeepSource();
    const deepResL = slimExtend(true, deepTargetL, deepSourceL) as Record<string, unknown>;

    expect(deepResL).toEqual(deepResS);
    expect(deepResL['mismatchToArr']).not.toBe(deepSourceL.mismatchToArr);
    expect(deepResL['mismatchToObj']).not.toBe(deepSourceL.mismatchToObj);
    expect(deepResL['fromPrim']).not.toBe(nullProtoSrc);

    // Deep preserves reference identity for non-plain objects (Date, RegExp, custom class, DOM-like, window-like, throwing constructor, null prototype)
    class CustomBox {
      constructor(public v: number) {}
    }
    const dateVal = new Date(1_700_000_000_000);
    const regexVal = /ash/gi;
    const customVal = new CustomBox(7);
    const domLike = { nodeType: 1, tagName: 'DIV' };
    const winLike: Record<string, unknown> = {};
    winLike['window'] = winLike;
    const throwingCtor = {};
    Object.defineProperty(throwingCtor, 'constructor', {
      get() {
        throw new Error('host-object');
      },
    });
    const nullCtorProto = { constructor: { prototype: null }, tag: 'x' };

    const nonPlainSrc = {
      dateVal,
      regexVal,
      customVal,
      domLike,
      winLike,
      throwingCtor,
      nullCtorProto,
    };
    const npS = stockExtend(true, {}, nonPlainSrc) as Record<string, unknown>;
    const npL = slimExtend(true, {}, nonPlainSrc) as Record<string, unknown>;
    for (const k of Object.keys(nonPlainSrc)) {
      expect(npL[k], `non-plain ref identity for ${k}`).toBe(npS[k]);
      expect(npL[k], `non-plain original ref for ${k}`).toBe(
        nonPlainSrc[k as keyof typeof nonPlainSrc],
      );
    }

    // Inherited enumerable properties on source copied (for..in parity)
    const protoSrc = Object.create({ inherited: 'yes' }) as Record<string, unknown>;
    protoSrc['own'] = 1;
    expect(slimExtend({}, protoSrc)).toEqual(stockExtend({}, protoSrc));
  });
});

describe('6. phaser-slim-get-inner-height.cjs vs stock dom/GetInnerHeight.js', () => {
  type GetInnerHeightFn = (iOS?: boolean) => number;

  function makeDomHarness(opts: {
    innerHeight?: number;
    innerWidth?: number;
    orientations?: Array<number | undefined>;
    offsetHeight?: number | (() => number);
    throwOnAppend?: boolean;
  }) {
    const children: Array<Record<string, unknown>> = [];
    const styleAttrs: string[] = [];
    let orientIdx = 0;
    const orientations = opts.orientations ?? [0];

    const documentElement = {
      appendChild(el: Record<string, unknown>) {
        if (opts.throwOnAppend) {
          throw new Error('append-boom');
        }
        el['parentNode'] = documentElement;
        children.push(el);
        return el;
      },
      removeChild(el: Record<string, unknown>) {
        const idx = children.indexOf(el);
        if (idx === -1) {
          throw new Error('NotFoundError');
        }
        children.splice(idx, 1);
        el['parentNode'] = null;
        return el;
      },
    };

    const doc = {
      documentElement,
      createElement(tag: string) {
        const el: Record<string, unknown> = {
          tagName: tag,
          parentNode: null,
          setAttribute(name: string, val: string) {
            styleAttrs.push(`${name}=${val}`);
          },
        };
        Object.defineProperty(el, 'offsetHeight', {
          get() {
            return typeof opts.offsetHeight === 'function'
              ? opts.offsetHeight()
              : (opts.offsetHeight ?? 844);
          },
        });
        return el;
      },
    };

    const win: Record<string, unknown> = {
      innerHeight: opts.innerHeight ?? 720,
      innerWidth: opts.innerWidth ?? 390,
    };
    Object.defineProperty(win, 'orientation', {
      get() {
        const val = orientations[Math.min(orientIdx, orientations.length - 1)];
        orientIdx += 1;
        return val;
      },
    });

    return {
      globals: { window: win, document: doc },
      children,
      styleAttrs,
    };
  }

  it('matches stock for !iOS, all iOS orientations, and mid-call orientation flips with zero leaked DOM nodes', () => {
    const stock0 = loadCjsModule(STOCK_GET_INNER_HEIGHT) as GetInnerHeightFn;
    const slim0 = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT) as GetInnerHeightFn;
    expect(slim0.length).toBe(stock0.length);

    // !iOS early return without touching document
    for (const flag of [false, undefined, 0, null] as unknown as Array<boolean | undefined>) {
      const hStock = makeDomHarness({ innerHeight: 912 });
      const hSlim = makeDomHarness({ innerHeight: 912 });
      const sFn = loadCjsModule(STOCK_GET_INNER_HEIGHT, { globals: hStock.globals }) as GetInnerHeightFn;
      const lFn = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT, { globals: hSlim.globals }) as GetInnerHeightFn;
      expect(lFn(flag)).toBe(sFn(flag));
      expect(lFn(flag)).toBe(912);
      expect(hSlim.children).toHaveLength(0);
      expect(hSlim.styleAttrs).toEqual([]);
    }

    // Static orientations + mid-call orientation flips
    const orientationCases: Array<Array<number | undefined>> = [
      [0, 0],
      [90, 90],
      [-90, -90],
      [180, 180],
      [undefined, undefined],
      [90, 0],
      [0, 90],
      [-90, 180],
    ];

    for (const orientations of orientationCases) {
      const hStock = makeDomHarness({
        innerHeight: 700,
        innerWidth: 390,
        offsetHeight: 844,
        orientations,
      });
      const hSlim = makeDomHarness({
        innerHeight: 700,
        innerWidth: 390,
        offsetHeight: 844,
        orientations,
      });
      const sFn = loadCjsModule(STOCK_GET_INNER_HEIGHT, { globals: hStock.globals }) as GetInnerHeightFn;
      const lFn = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT, { globals: hSlim.globals }) as GetInnerHeightFn;

      expect(lFn(true)).toBe(sFn(true));
      expect(hSlim.children).toHaveLength(0);
      expect(hSlim.styleAttrs).toEqual(hStock.styleAttrs);
      expect(hSlim.styleAttrs).toEqual(['style=position: fixed; height: 100vh; width: 0; top: 0']);
    }
  });

  it('cleans up iOS ruler div in try/finally when offsetHeight or appendChild throws', () => {
    // Throwing offsetHeight leaks div in stock, but slim cleans it up in finally and rethrows
    const hStockThrow = makeDomHarness({
      orientations: [0],
      offsetHeight: () => {
        throw new Error('reflow-boom');
      },
    });
    const hSlimThrow = makeDomHarness({
      orientations: [0],
      offsetHeight: () => {
        throw new Error('reflow-boom');
      },
    });
    const sFn = loadCjsModule(STOCK_GET_INNER_HEIGHT, {
      globals: hStockThrow.globals,
    }) as GetInnerHeightFn;
    const lFn = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT, {
      globals: hSlimThrow.globals,
    }) as GetInnerHeightFn;

    expect(() => sFn(true)).toThrow('reflow-boom');
    expect(hStockThrow.children).toHaveLength(1); // Stock leaks!

    expect(() => lFn(true)).toThrow('reflow-boom');
    expect(hSlimThrow.children).toHaveLength(0); // Slim never leaks!

    // Throwing appendChild (parentNode === null) preserves original error without NotFoundError
    const hAppendThrow = makeDomHarness({ orientations: [90], throwOnAppend: true });
    const lAppendFn = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT, {
      globals: hAppendThrow.globals,
    }) as GetInnerHeightFn;
    expect(() => lAppendFn(true)).toThrow('append-boom');
    expect(hAppendThrow.children).toHaveLength(0);
  });
});

describe('7. Vite slim-vs-full wiring & hygiene for core utils and cache batch', () => {
  const TARGETS: ReadonlyArray<{
    readonly subpath: string;
    readonly relImporter: string;
    readonly relSpec: string;
    readonly slimPath: string;
  }> = [
    {
      subpath: 'utils/Class.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/core/Game.js`,
      relSpec: '../utils/Class',
      slimPath: PHASER_SLIM_CLASS,
    },
    {
      subpath: 'plugins/PluginCache.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/core/Game.js`,
      relSpec: '../plugins/PluginCache',
      slimPath: PHASER_SLIM_PLUGIN_CACHE,
    },
    {
      subpath: 'input/InputPluginCache.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/input/InputPlugin.js`,
      relSpec: './InputPluginCache',
      slimPath: PHASER_SLIM_INPUT_PLUGIN_CACHE,
    },
    {
      subpath: 'utils/object/GetValue.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/input/InputPluginCache.js`,
      relSpec: '../utils/object/GetValue',
      slimPath: PHASER_SLIM_GET_VALUE,
    },
    {
      subpath: 'utils/object/Extend.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/phaser-core.js`,
      relSpec: './utils/object/Extend',
      slimPath: PHASER_SLIM_EXTEND,
    },
    {
      subpath: 'dom/GetInnerHeight.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/scale/ScaleManager.js`,
      relSpec: '../dom/GetInnerHeight',
      slimPath: PHASER_SLIM_GET_INNER_HEIGHT,
    },
  ];

  it('intercepts all 6 modules in slim mode, omits interception in full mode, and groups chunks cleanly', async () => {
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    const resolveId = plugin.resolveId as (
      source: string,
      importer?: string,
    ) => Promise<string | null>;

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });

    const slimPlugins = (slimCfg.plugins ?? []).flat() as Plugin[];
    const fullPlugins = (fullCfg.plugins ?? []).flat() as Plugin[];
    const buildPlugin = slimPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(buildPlugin).toBeDefined();
    expect(fullPlugins.some((p) => p?.name === 'ashtide-phaser-slim-internals')).toBe(false);
    expect(fullCfg.resolve).toBeUndefined();
    expect(fullCfg.optimizeDeps).toBeUndefined();

    const optPlugins =
      (
        slimCfg.optimizeDeps as
          | { rolldownOptions?: { plugins?: Plugin[] } }
          | undefined
      )?.rolldownOptions?.plugins ?? [];
    const devPlugin = optPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(devPlugin).toBeDefined();
    const resolveHook = (p: Plugin) =>
      (typeof p.resolveId === 'function' ? p.resolveId : p.resolveId?.handler) as (
        source: string,
        importer?: string,
      ) => Promise<string | null>;
    const buildResolveId = resolveHook(buildPlugin!);
    const devResolveId = resolveHook(devPlugin!);

    const output = slimCfg.build?.rolldownOptions?.output;
    const groups =
      output && !Array.isArray(output) && typeof output.codeSplitting === 'object'
        ? (output.codeSplitting.groups ?? [])
        : [];
    const phaserGroup = groups.find((g) => g.name === 'phaser-engine');
    expect(phaserGroup?.test instanceof RegExp).toBe(true);
    const phaserTest = phaserGroup!.test as RegExp;

    const localPathRegex = new RegExp('(?:^|[^A-Za-z])(?:[A-Za-z]:[\\\\/]|/(?:Users|home)/)', 'i');

    for (const t of TARGETS) {
      expect(existsSync(t.slimPath), `missing slim file ${t.slimPath}`).toBe(true);
      const expectedNorm = t.slimPath.replace(/\\/g, '/');

      // Bare phaser/src/... (with and without .js) across standalone, build, and optimizeDeps plugins
      expect(await resolveId(`phaser/src/${t.subpath}`)).toBe(expectedNorm);
      expect(await resolveId(`phaser/src/${t.subpath.replace(/\.js$/, '')}`)).toBe(expectedNorm);
      expect(await buildResolveId(`phaser/src/${t.subpath}`)).toBe(expectedNorm);
      expect(await devResolveId(`phaser/src/${t.subpath}`)).toBe(expectedNorm);

      // Relative require from inside node_modules/phaser/src/...
      expect(await resolveId(t.relSpec, t.relImporter)).toBe(expectedNorm);

      // Absolute node_modules/phaser/src/... path
      expect(
        await resolveId(`${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/${t.subpath}`),
      ).toBe(expectedNorm);

      // Chunk grouping matches POSIX, Windows, and ?commonjs-proxy paths
      expect(phaserTest.test(expectedNorm)).toBe(true);
      expect(phaserTest.test(expectedNorm.replace(/\//g, '\\'))).toBe(true);
      expect(phaserTest.test(`${expectedNorm}?commonjs-proxy`)).toBe(true);

      // Hygiene checks: no direct eventemitter3 require, no hardcoded local paths
      const src = readFileSync(t.slimPath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathRegex);
    }

    // [R227-1..3 P2] Function.length & Function.name parity across all 6 W223 modules vs stock Phaser 3.90
    const StockClass = loadCjsModule(STOCK_CLASS) as new (d?: unknown) => { name: string };
    const SlimClass = loadCjsModule(PHASER_SLIM_CLASS) as new (d?: unknown) => { name: string };
    expect(new SlimClass({}).name).toBe(new StockClass({}).name);
    expect(new SlimClass({ Extends: Object }).name).toBe(new StockClass({ Extends: Object }).name);

    const stockPluginCache = loadCjsModule(STOCK_PLUGIN_CACHE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimPluginCache = loadCjsModule(PHASER_SLIM_PLUGIN_CACHE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    for (const k of Object.keys(stockPluginCache)) {
      expect(slimPluginCache[k]!.length, `PluginCache.${k}.length`).toBe(
        stockPluginCache[k]!.length,
      );
    }

    const stockInputCache = loadCjsModule(STOCK_INPUT_PLUGIN_CACHE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimInputCache = loadCjsModule(PHASER_SLIM_INPUT_PLUGIN_CACHE) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    for (const k of Object.keys(stockInputCache)) {
      expect(slimInputCache[k]!.length, `InputPluginCache.${k}.length`).toBe(
        stockInputCache[k]!.length,
      );
    }

    const stockGetValue = loadCjsModule(STOCK_GET_VALUE) as (...a: unknown[]) => unknown;
    const slimGetValue = loadCjsModule(PHASER_SLIM_GET_VALUE) as (...a: unknown[]) => unknown;
    expect(slimGetValue.name).toBe(stockGetValue.name);
    expect(slimGetValue.length).toBe(stockGetValue.length);

    const stockExtend = loadCjsModule(STOCK_EXTEND) as (...a: unknown[]) => unknown;
    const slimExtend = loadCjsModule(PHASER_SLIM_EXTEND) as (...a: unknown[]) => unknown;
    expect(slimExtend.name).toBe(stockExtend.name);
    expect(slimExtend.length).toBe(stockExtend.length);

    const stockGetInnerHeight = loadCjsModule(STOCK_GET_INNER_HEIGHT) as (
      ...a: unknown[]
    ) => unknown;
    const slimGetInnerHeight = loadCjsModule(PHASER_SLIM_GET_INNER_HEIGHT) as (
      ...a: unknown[]
    ) => unknown;
    expect(slimGetInnerHeight.name).toBe(stockGetInnerHeight.name);
    expect(slimGetInnerHeight.length).toBe(stockGetInnerHeight.length);
  });

  it('[R168-3 P1] strict-mode Extend and Class preserve stock sloppy-mode parity for unbound Extend, primitive targets, readonly inherited props, and frozen definitions', () => {
    const StockExtend = loadCjsModule(STOCK_EXTEND) as (...a: unknown[]) => unknown;
    const SlimExtend = loadCjsModule(PHASER_SLIM_EXTEND) as (...a: unknown[]) => unknown;
    const StockClass = loadCjsModule(STOCK_CLASS) as new (d?: unknown) => {
      prototype: Record<string, unknown>;
    };
    const SlimClass = loadCjsModule(PHASER_SLIM_CLASS) as new (d?: unknown) => {
      prototype: Record<string, unknown>;
    };

    // 1. Unbound Extend(src) & Extend(true, src): this === undefined in strict mode must fall back to globalThis (stock parity)
    const tag1 = '__ashtide_r168_3_shallow__';
    const tag2 = '__ashtide_r168_3_deep__';
    const r1 = SlimExtend({ [tag1]: 42 }) as Record<string, unknown>;
    const s1 = StockExtend({ [tag1]: 42 }) as Record<string, unknown>;
    expect(r1[tag1]).toBe(42);
    expect(s1[tag1]).toBe(42);
    delete r1[tag1];
    delete s1[tag1];

    const r2 = SlimExtend(true, { [tag2]: { nested: 7 } }) as Record<string, unknown>;
    const s2 = StockExtend(true, { [tag2]: { nested: 7 } }) as Record<string, unknown>;
    expect(r2[tag2]).toEqual({ nested: 7 });
    expect(s2[tag2]).toEqual({ nested: 7 });
    expect(r2).toBe(r1);
    delete r2[tag2];
    delete s2[tag2];

    // 2. Primitive target Extend(123, { a: 1 }) & Extend(true, 'hi', { a: { b: 1 } }): must NOT throw TypeError, returns primitive
    expect(SlimExtend(123, { a: 1 })).toBe(StockExtend(123, { a: 1 }));
    expect(SlimExtend(true, 123, { a: { b: 1 } })).toBe(StockExtend(true, 123, { a: { b: 1 } }));
    expect(SlimExtend('hi', { a: 1 })).toBe(StockExtend('hi', { a: 1 }));

    // 3. Class({ Extends: BaseWithReadonlyProp, ro: 2 }): silent non-override on inherited read-only property (stock parity)
    function Base() {}
    Object.defineProperty(Base.prototype, 'ro', {
      value: 1,
      writable: false,
      configurable: true,
      enumerable: true,
    });
    const StockSub = new StockClass({ Extends: Base, ro: 2 });
    const SlimSub = new SlimClass({ Extends: Base, ro: 2 });
    expect(SlimSub.prototype.ro).toBe(StockSub.prototype.ro);
    expect(Object.hasOwn(SlimSub.prototype, 'ro')).toBe(Object.hasOwn(StockSub.prototype, 'ro'));

    // 4. Class(Object.freeze(...)): delete on frozen definition must NOT throw TypeError (stock parity)
    const frozenStock = Object.freeze({
      initialize: function FrozenInit() {},
      Extends: Base,
      Mixins: [{ m: 1 }],
      x: 9,
    });
    const frozenSlim = Object.freeze({
      initialize: function FrozenInit() {},
      Extends: Base,
      Mixins: [{ m: 1 }],
      x: 9,
    });
    const StockFrozen = new StockClass(frozenStock);
    const SlimFrozen = new SlimClass(frozenSlim);
    expect(SlimFrozen.prototype.x).toBe(StockFrozen.prototype.x);
    expect(SlimFrozen.prototype.m).toBe(StockFrozen.prototype.m);
    expect(Object.hasOwn(SlimFrozen.prototype, 'initialize')).toBe(
      Object.hasOwn(StockFrozen.prototype, 'initialize'),
    );
    expect(Object.hasOwn(SlimFrozen.prototype, 'Extends')).toBe(
      Object.hasOwn(StockFrozen.prototype, 'Extends'),
    );

    // [R232-R2-1] Remaining Class strict-mode guards: frozen accessor descriptor, readonly inherited constructor, non-writable initialize.prototype
    const frozenGetterDef = Object.freeze({ foo: Object.freeze({ get() { return 1; } }) });
    const StockFrozenAcc = new StockClass(frozenGetterDef);
    const SlimFrozenAcc = new SlimClass(frozenGetterDef);
    expect(SlimFrozenAcc.prototype.foo).toBe(StockFrozenAcc.prototype.foo);

    const StockFrozenMixin = new StockClass({ Mixins: [{ foo: Object.freeze({ get() { return 2; } }) }] });
    const SlimFrozenMixin = new SlimClass({ Mixins: [{ foo: Object.freeze({ get() { return 2; } }) }] });
    expect(SlimFrozenMixin.prototype.foo).toBe(StockFrozenMixin.prototype.foo);

    function BaseRO() {}
    Object.defineProperty(BaseRO.prototype, 'constructor', {
      value: BaseRO,
      writable: false,
      configurable: true,
    });
    const StockRoCtor = new StockClass({ Extends: BaseRO, foo() { return 1; } });
    const SlimRoCtor = new SlimClass({ Extends: BaseRO, foo() { return 1; } });
    expect(SlimRoCtor.prototype.constructor).toBe(StockRoCtor.prototype.constructor);

    function CustomInitStock() {}
    Object.defineProperty(CustomInitStock, 'prototype', { value: Object.freeze({}), writable: false });
    function CustomInitSlim() {}
    Object.defineProperty(CustomInitSlim, 'prototype', { value: Object.freeze({}), writable: false });
    expect(() => new StockClass({ initialize: CustomInitStock, Extends: function B() {} })).not.toThrow();
    expect(() => new SlimClass({ initialize: CustomInitSlim, Extends: function B() {} })).not.toThrow();

    // [R232-R2-2] Extend.call(primitive, src) boxes `this` via Object(this), and primitive 2-arg target still evaluates source getters
    const stockBoxed = StockExtend.call(42, { a: 1 }) as Record<string, unknown>;
    const slimBoxed = SlimExtend.call(42, { a: 1 }) as Record<string, unknown>;
    expect(typeof slimBoxed).toBe(typeof stockBoxed);
    expect(Number(slimBoxed)).toBe(Number(stockBoxed));
    expect(slimBoxed.a).toBe(stockBoxed.a);

    const getterSrc = {
      get a() {
        throw new Error('getter-boom');
      },
    };
    expect(() => StockExtend(42, getterSrc)).toThrow('getter-boom');
    expect(() => SlimExtend(42, getterSrc)).toThrow('getter-boom');
  });
});
