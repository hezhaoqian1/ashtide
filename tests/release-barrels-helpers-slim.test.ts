import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_DEFAULT_PLUGINS,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_GET_FAST_VALUE,
  PHASER_SLIM_IS_SIZE_POWER_OF_TWO,
  PHASER_SLIM_SCALE_CONST,
  PHASER_SLIM_SCALE_INDEX,
  PHASER_SLIM_TEXTURES_INDEX,
  PHASER_SLIM_TEXTURE_PARSERS,
  PHASER_SLIM_UUID,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface LoadEnvOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
  readonly defines?: Readonly<Record<string, string>>;
  readonly onRequire?: (spec: string, fromFile: string) => void;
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
    BigInt,
    Date,
    RegExp,
    Map,
    Set,
    Error,
    TypeError,
    RangeError,
    isFinite,
    isNaN,
    ...(options.globals ?? {}),
  };
  const ctx = createContext(sandbox);

  function resolveCjsPath(spec: string, fromFile: string): string {
    if (spec.startsWith('phaser/src/')) {
      const base = resolve(CONFIG_ROOT, 'node_modules', spec);
      if (existsSync(base) && !existsSync(resolve(base, 'index.js'))) return base;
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
    let code = readFileSync(filePath, 'utf8');
    if (options.defines) {
      for (const [pattern, replacement] of Object.entries(options.defines)) {
        code = code.split(pattern).join(replacement);
      }
    }
    const wrapped = `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`;
    const fn = runInContext(wrapped, ctx) as (
      exports: unknown,
      req: (spec: string) => unknown,
      moduleObj: { exports: unknown },
      filename: string,
      dirnameVal: string,
    ) => void;

    const localReq = (spec: string): unknown => {
      options.onRequire?.(spec, filePath);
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

const STOCK_SCALE_CONST_INDEX = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/scale/const/index.js',
);
const STOCK_CENTER_CONST = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/scale/const/CENTER_CONST.js',
);
const STOCK_ORIENTATION_CONST = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/scale/const/ORIENTATION_CONST.js',
);
const STOCK_SCALE_MODE_CONST = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/scale/const/SCALE_MODE_CONST.js',
);
const STOCK_ZOOM_CONST = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/scale/const/ZOOM_CONST.js',
);
const STOCK_SCALE_INDEX = resolve(CONFIG_ROOT, 'node_modules/phaser/src/scale/index.js');
const STOCK_TEXTURES_INDEX = resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/index.js');
const STOCK_TEXTURES_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/const.js');
const STOCK_PARSER_CANVAS = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/textures/parsers/Canvas.js',
);
const STOCK_PARSER_IMAGE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/textures/parsers/Image.js',
);
const STOCK_DEFAULT_PLUGINS = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/plugins/DefaultPlugins.js',
);
const STOCK_GET_FAST_VALUE = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/utils/object/GetFastValue.js',
);
const STOCK_UUID = resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/string/UUID.js');
const STOCK_IS_SIZE_POT = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/math/pow2/IsSizePowerOfTwo.js',
);

describe('1. phaser-slim-scale-const.cjs & phaser-slim-scale-index.cjs vs stock scale/*', () => {
  it('matches stock scale/const/* exact keys, order, values, mutability, and zero sub-requires', () => {
    const slimRequires: string[] = [];
    const stockConst = loadCjsModule(STOCK_SCALE_CONST_INDEX) as Record<
      string,
      Record<string, unknown>
    >;
    const slimConst = loadCjsModule(PHASER_SLIM_SCALE_CONST, {
      onRequire: (spec) => slimRequires.push(spec),
    }) as Record<string, Record<string, unknown>>;

    expect(slimRequires).toEqual([]);
    expect(Object.keys(slimConst)).toEqual(Object.keys(stockConst));
    expect(slimConst).toEqual(stockConst);

    const stockCenter = loadCjsModule(STOCK_CENTER_CONST) as Record<string, unknown>;
    const stockOrientation = loadCjsModule(STOCK_ORIENTATION_CONST) as Record<string, unknown>;
    const stockScaleMode = loadCjsModule(STOCK_SCALE_MODE_CONST) as Record<string, unknown>;
    const stockZoom = loadCjsModule(STOCK_ZOOM_CONST) as Record<string, unknown>;

    expect(Object.keys(slimConst['CENTER']!)).toEqual(Object.keys(stockCenter));
    expect(slimConst['CENTER']).toEqual(stockCenter);
    expect(Object.keys(slimConst['ORIENTATION']!)).toEqual(Object.keys(stockOrientation));
    expect(slimConst['ORIENTATION']).toEqual(stockOrientation);
    expect(Object.keys(slimConst['SCALE_MODE']!)).toEqual(Object.keys(stockScaleMode));
    expect(slimConst['SCALE_MODE']).toEqual(stockScaleMode);
    expect(Object.keys(slimConst['ZOOM']!)).toEqual(Object.keys(stockZoom));
    expect(slimConst['ZOOM']).toEqual(stockZoom);

    // Fresh mutable objects on independent module loads (matching stock)
    const slimConst2 = loadCjsModule(PHASER_SLIM_SCALE_CONST) as Record<
      string,
      Record<string, unknown>
    >;
    expect(slimConst2).not.toBe(slimConst);
    expect(slimConst2['CENTER']).not.toBe(slimConst['CENTER']);
    expect(Object.isFrozen(slimConst)).toBe(false);
    expect(Object.isFrozen(slimConst['SCALE_MODE'])).toBe(false);
  });

  it('matches stock scale/index.js exact keys, order, references, and drops Extend + sub-const requires', () => {
    const mockEvents = { RESIZE: 'resize', ORIENTATION_CHANGE: 'orientationchange' };
    const mockScaleManager = function MockScaleManager() {};

    const stockScale = loadCjsModule(STOCK_SCALE_INDEX, {
      overrides: {
        'scale/events/index.js': mockEvents,
        'scale/ScaleManager.js': mockScaleManager,
      },
    }) as Record<string, unknown>;

    const slimConst = loadCjsModule(PHASER_SLIM_SCALE_CONST) as Record<
      string,
      Record<string, unknown>
    >;
    const slimRequires: string[] = [];
    const slimScale = loadCjsModule(PHASER_SLIM_SCALE_INDEX, {
      onRequire: (spec) => slimRequires.push(spec),
      overrides: {
        'scale/const/index.js': slimConst,
        'scale/events/index.js': mockEvents,
        'scale/ScaleManager.js': mockScaleManager,
      },
    }) as Record<string, unknown>;

    expect(slimRequires.sort()).toEqual([
      'phaser/src/scale/ScaleManager.js',
      'phaser/src/scale/const/index.js',
      'phaser/src/scale/events/index.js',
    ]);
    expect(Object.keys(slimScale)).toEqual(Object.keys(stockScale));
    expect(slimScale).toEqual(stockScale);

    // Identity parity: sub-namespaces point directly to CONST.{CENTER,ORIENTATION,SCALE_MODE,ZOOM}
    expect(slimScale['Center']).toBe(slimConst['CENTER']);
    expect(slimScale['Orientation']).toBe(slimConst['ORIENTATION']);
    expect(slimScale['ScaleModes']).toBe(slimConst['SCALE_MODE']);
    expect(slimScale['Zoom']).toBe(slimConst['ZOOM']);
    expect(slimScale['Events']).toBe(mockEvents);
    expect(slimScale['ScaleManager']).toBe(mockScaleManager);

    // Spot-check flattened constants used by Ashtide runtime
    expect(slimScale['FIT']).toBe(3);
    expect(slimScale['NO_CENTER']).toBe(0);
    expect(slimScale['RESIZE']).toBe(5);
    expect(slimScale['LANDSCAPE']).toBe('landscape-primary');
    expect(slimScale['MAX_ZOOM']).toBe(-1);
  });
});

describe('2. phaser-slim-texture-parsers.cjs & phaser-slim-textures-index.cjs vs stock textures/*', () => {
  it('consolidates Canvas and Image parsers onto shared addBaseFrame with exact stock parity and fail-loud stubs', () => {
    const stockCanvas = loadCjsModule(STOCK_PARSER_CANVAS) as (
      tex: unknown,
      idx: number,
    ) => unknown;
    const stockImage = loadCjsModule(STOCK_PARSER_IMAGE) as (
      tex: unknown,
      idx: number,
    ) => unknown;

    const slimRequires: string[] = [];
    const slimParsers = loadCjsModule(PHASER_SLIM_TEXTURE_PARSERS, {
      onRequire: (spec) => slimRequires.push(spec),
    }) as Record<string, (...args: unknown[]) => unknown>;

    // Eliminates BOTH textures/parsers/Canvas.js and textures/parsers/Image.js
    expect(slimRequires).toEqual(['./phaser-slim-unsupported.cjs']);
    expect(slimParsers['Canvas']).toBe(slimParsers['Image']);
    expect(slimParsers['Canvas']!.length).toBe(stockCanvas.length);
    expect(slimParsers['Image']!.length).toBe(stockImage.length);

    function runParser(fn: (tex: unknown, idx: number) => unknown, idx: number) {
      const calls: unknown[][] = [];
      const tex = {
        source: [
          { width: 128, height: 64 },
          { width: 0, height: 0 },
          { width: 512, height: 256 },
        ],
        add(...args: unknown[]) {
          calls.push(args);
          return 'frame-added';
        },
      };
      const returned = fn(tex, idx);
      return { sameTex: returned === tex, calls };
    }

    for (const idx of [0, 1, 2]) {
      expect(runParser(slimParsers['Canvas'] as (t: unknown, i: number) => unknown, idx)).toEqual(
        runParser(stockCanvas, idx),
      );
      expect(runParser(slimParsers['Image'] as (t: unknown, i: number) => unknown, idx)).toEqual(
        runParser(stockImage, idx),
      );
    }

    // Missing source index throws TypeError identically to stock
    const emptyTex = { source: [], add: () => undefined };
    const captureErrName = (fn: () => unknown): string => {
      try {
        fn();
        return 'NO_THROW';
      } catch (err) {
        return (err as { name?: string })?.name ?? 'UNKNOWN';
      }
    };
    expect(captureErrName(() => stockCanvas(emptyTex, 0))).toBe('TypeError');
    expect(captureErrName(() => slimParsers['Canvas']!(emptyTex, 0))).toBe('TypeError');
    expect(captureErrName(() => slimParsers['Image']!(emptyTex, 0))).toBe('TypeError');

    // All 8 pruned parsers throw actionable fail-loud diagnostics
    for (const pruned of [
      'AtlasXML',
      'JSONArray',
      'JSONHash',
      'KTXParser',
      'PVRParser',
      'SpriteSheet',
      'SpriteSheetFromAtlas',
      'UnityYAML',
    ]) {
      expect(() => slimParsers[pruned]!()).toThrow(
        new RegExp(`Textures\\.Parsers\\.${pruned}[\\s\\S]*ASHTIDE_PHASER_MODE=slim[\\s\\S]*ASHTIDE_PHASER_MODE=full`),
      );
    }
  });

  it('matches stock textures/index.js exact keys, order, FilterMode, LINEAR/NEAREST without Extend or textures/const.js', () => {
    const mocks = {
      CanvasTexture: function MockCanvasTexture() {},
      DynamicTexture: function MockDynamicTexture() {},
      Events: { ADD: 'addtexture', REMOVE: 'removetexture' },
      Frame: function MockFrame() {},
      Parsers: { Canvas: () => null, Image: () => null },
      Texture: function MockTexture() {},
      TextureManager: function MockTextureManager() {},
      TextureSource: function MockTextureSource() {},
    };
    const overrides = {
      'textures/CanvasTexture.js': mocks.CanvasTexture,
      'textures/DynamicTexture.js': mocks.DynamicTexture,
      'textures/events/index.js': mocks.Events,
      'textures/Frame.js': mocks.Frame,
      'textures/parsers/index.js': mocks.Parsers,
      'textures/Texture.js': mocks.Texture,
      'textures/TextureManager.js': mocks.TextureManager,
      'textures/TextureSource.js': mocks.TextureSource,
    };

    const stockConst = loadCjsModule(STOCK_TEXTURES_CONST) as Record<string, unknown>;
    const stockTextures = loadCjsModule(STOCK_TEXTURES_INDEX, { overrides }) as Record<
      string,
      unknown
    >;

    const slimRequires: string[] = [];
    const slimTextures = loadCjsModule(PHASER_SLIM_TEXTURES_INDEX, {
      overrides,
      onRequire: (spec) => slimRequires.push(spec),
    }) as Record<string, unknown>;

    expect(slimRequires.some((r) => r.includes('Extend'))).toBe(false);
    expect(slimRequires.some((r) => r.includes('const'))).toBe(false);
    expect(Object.keys(slimTextures)).toEqual(Object.keys(stockTextures));
    expect(slimTextures).toEqual(stockTextures);
    expect(slimTextures['FilterMode']).toEqual(stockConst);
    expect(Object.keys(slimTextures['FilterMode'] as Record<string, unknown>)).toEqual(
      Object.keys(stockConst),
    );
    expect(Object.isFrozen(slimTextures['FilterMode'])).toBe(false);
    expect(slimTextures['LINEAR']).toBe(0);
    expect(slimTextures['NEAREST']).toBe(1);
  });
});

describe('3. phaser-slim-default-plugins.cjs vs stock plugins/DefaultPlugins.js', () => {
  interface DefaultPluginsLike {
    Global: string[];
    CoreScene: string[];
    DefaultScene: string[];
  }

  it('matches stock Global, CoreScene, DefaultScene exact order under PHASER_SLIM_DEFINES and returns fresh mutable arrays', () => {
    const stockDefaultPlugins = loadCjsModule(STOCK_DEFAULT_PLUGINS, {
      defines: PHASER_SLIM_DEFINES,
    }) as DefaultPluginsLike;
    const slimRequires: string[] = [];
    const slimA = loadCjsModule(PHASER_SLIM_DEFAULT_PLUGINS, {
      onRequire: (spec) => slimRequires.push(spec),
    }) as DefaultPluginsLike;
    const slimB = loadCjsModule(PHASER_SLIM_DEFAULT_PLUGINS) as DefaultPluginsLike;

    expect(slimRequires).toEqual([]);
    expect(Object.keys(slimA)).toEqual(Object.keys(stockDefaultPlugins));
    expect(slimA).toEqual(stockDefaultPlugins);
    expect(slimA.Global).toEqual([
      'game',
      'anims',
      'cache',
      'plugins',
      'registry',
      'scale',
      'sound',
      'textures',
      'renderer',
    ]);
    expect(slimA.CoreScene).toEqual([
      'EventEmitter',
      'CameraManager',
      'GameObjectCreator',
      'GameObjectFactory',
      'ScenePlugin',
      'DisplayList',
      'UpdateList',
    ]);
    expect(slimA.DefaultScene).toEqual([
      'Clock',
      'DataManagerPlugin',
      'InputPlugin',
      'Loader',
      'TweenManager',
      'LightsPlugin',
    ]);
    expect(slimA.DefaultScene).not.toContain('CameraManager3D');
    expect(slimA.Global).not.toContain('facebook');

    // Fresh mutable arrays per evaluation; mutating one does not affect another
    expect(Array.isArray(slimA.Global)).toBe(true);
    expect(Array.isArray(slimA.CoreScene)).toBe(true);
    expect(Array.isArray(slimA.DefaultScene)).toBe(true);
    expect(slimA.Global).not.toBe(slimB.Global);
    expect(slimA.CoreScene).not.toBe(slimB.CoreScene);
    expect(slimA.DefaultScene).not.toBe(slimB.DefaultScene);
    slimA.DefaultScene.push('CustomScenePlugin');
    expect(slimB.DefaultScene).not.toContain('CustomScenePlugin');
  });
});

describe('4. phaser-slim-get-fast-value.cjs vs stock utils/object/GetFastValue.js', () => {
  type GetFastValueFn = (source: unknown, key: string, defaultValue?: unknown) => unknown;

  const stockGetFast = loadCjsModule(STOCK_GET_FAST_VALUE) as GetFastValueFn;
  const slimGetFast = loadCjsModule(PHASER_SLIM_GET_FAST_VALUE) as GetFastValueFn;

  it('matches Function.length, name, exhaustive stock edge cases, and adds Object.create(null) safety', () => {
    expect(slimGetFast.length).toBe(stockGetFast.length);
    expect(slimGetFast.length).toBe(3);
    expect(slimGetFast.name).toBe(stockGetFast.name);
    expect(slimGetFast.name).toBe('GetFastValue');

    const inherited = Object.create({ protoKey: 'from-proto' }) as Record<string, unknown>;
    inherited['ownKey'] = 'from-own';

    const fnWithProp = Object.assign(() => 1, { tag: 'fn-prop', undef: undefined });
    const boxedString = new String('abc');
    const boxedNum = Object.assign(new Number(7), { extra: 99 });
    const arr = ['zero', undefined, 'two'];

    const cases: Array<[unknown, string, unknown?]> = [
      // Falsy & primitive guards
      [null, 'a', 'def'],
      [undefined, 'a', 'def'],
      [false, 'a', 'def'],
      [true, 'a', 'def'],
      [true, 'toString', 'def'],
      [0, 'a', 'def'],
      [42, 'a', 'def'],
      [42, 'toString', 'def'],
      [Number.NaN, 'a', 'def'],
      ['', 'length', 'def'],
      ['abc', '0', 'def'],
      ['abc', 'length', 'def'],
      [Symbol('sym'), 'description', 'def'],
      [1n, 'a', 'def'],
      // Boxed primitives, functions, arrays
      [boxedString, '0', 'def'],
      [boxedString, 'length', 'def'],
      [boxedNum, 'extra', 'def'],
      [fnWithProp, 'tag', 'def'],
      [fnWithProp, 'undef', 'def'],
      [arr, '0', 'def'],
      [arr, '1', 'def'],
      [arr, 'length', 'def'],
      [arr, '9', 'def'],
      // Plain objects with falsy & undefined values
      [{ a: 0 }, 'a', 99],
      [{ a: -0 }, 'a', 99],
      [{ a: false }, 'a', true],
      [{ a: '' }, 'a', 'fallback'],
      [{ a: null }, 'a', 'fallback'],
      [{ a: Number.NaN }, 'a', 1],
      [{ a: undefined }, 'a', 'fallback'],
      [{ a: 1 }, 'missing', 'fallback'],
      [{ a: 1 }, 'missing'],
      // Inherited prototype properties rejected
      [inherited, 'protoKey', 'def'],
      [inherited, 'ownKey', 'def'],
      [{}, 'toString', 'def'],
      [{}, 'hasOwnProperty', 'def'],
      // Dotted keys treated literally (top-level only, no dot splitting)
      [{ 'a.b': 'literal', a: { b: 'nested' } }, 'a.b', 'def'],
      [{ a: { b: 'nested' } }, 'a.b', 'def'],
    ];

    for (const [src, key, defVal] of cases) {
      const expected = stockGetFast(src, key, defVal);
      const actual = slimGetFast(src, key, defVal);
      expect(Object.is(actual, expected), `key=${key}`).toBe(true);
    }

    // Getter parity
    let stockReads = 0;
    let slimReads = 0;
    const stockGetterObj = {
      get v() {
        stockReads += 1;
        return 42;
      },
    };
    const slimGetterObj = {
      get v() {
        slimReads += 1;
        return 42;
      },
    };
    expect(slimGetFast(slimGetterObj, 'v', 0)).toBe(stockGetFast(stockGetterObj, 'v', 0));
    expect(slimReads).toBe(stockReads);

    // Null-prototype and shadowed hasOwnProperty safety (stock throws TypeError; slim succeeds safely)
    const nullProto = Object.create(null) as Record<string, unknown>;
    nullProto['zero'] = 0;
    nullProto['undef'] = undefined;
    expect(() => stockGetFast(nullProto, 'zero', 9)).toThrow(/hasOwnProperty is not a function/);
    expect(slimGetFast(nullProto, 'zero', 9)).toBe(0);
    expect(slimGetFast(nullProto, 'undef', 'def')).toBe('def');
    expect(slimGetFast(nullProto, 'missing', 'def')).toBe('def');

    const shadowed = { hasOwnProperty: 123, ok: 'yes' };
    expect(() => stockGetFast(shadowed, 'ok', 'no')).toThrow(/hasOwnProperty is not a function/);
    expect(slimGetFast(shadowed, 'ok', 'no')).toBe('yes');
  });
});

describe('5. phaser-slim-uuid.cjs vs stock utils/string/UUID.js', () => {
  type UuidFn = () => string;
  const RFC4122_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  const stockUuid = loadCjsModule(STOCK_UUID) as UuidFn;
  const slimUuid = loadCjsModule(PHASER_SLIM_UUID) as UuidFn;

  it('matches Function.length, name, RFC4122 v4 format, full nibble coverage, and works without crypto global', () => {
    expect(slimUuid.length).toBe(stockUuid.length);
    expect(slimUuid.length).toBe(0);
    expect(slimUuid.name).toBe(stockUuid.name);
    expect(slimUuid.name).toBe('UUID');

    const seen = new Set<string>();
    const variants = new Set<string>();
    const hexDigits = new Set<string>();

    for (let i = 0; i < 500; i += 1) {
      const id = slimUuid();
      expect(id).toHaveLength(36);
      expect(RFC4122_V4_RE.test(id), `invalid v4 uuid: ${id}`).toBe(true);
      expect(id[14]).toBe('4');
      variants.add(id[19]!);
      hexDigits.add(id[0]!);
      hexDigits.add(id[1]!);
      seen.add(id);
    }

    expect(seen.size).toBe(500);
    expect([...variants].sort()).toEqual(['8', '9', 'a', 'b']);
    expect(hexDigits.size).toBe(16);

    // Deterministic Math.random boundary sweeps (0, 0.25, 0.5, 0.75, 0.999999999)
    for (const r of [0, 0.25, 0.5, 0.75, 0.999999999]) {
      const detUuid = loadCjsModule(PHASER_SLIM_UUID, {
        globals: {
          Math: { random: () => r },
        },
      }) as UuidFn;
      const id = detUuid();
      expect(RFC4122_V4_RE.test(id), `boundary r=${r} produced ${id}`).toBe(true);
    }
  });
});

describe('6. phaser-slim-is-size-power-of-two.cjs vs stock math/pow2/IsSizePowerOfTwo.js', () => {
  type IsSizePotFn = (width: number, height: number) => boolean;

  const stockIsSizePot = loadCjsModule(STOCK_IS_SIZE_POT) as IsSizePotFn;
  const slimIsSizePot = loadCjsModule(PHASER_SLIM_IS_SIZE_POWER_OF_TWO) as IsSizePotFn;

  it('matches Function.length, name, and 100% bitmask parity across powers, non-powers, negatives, floats, and extremes', () => {
    expect(slimIsSizePot.length).toBe(stockIsSizePot.length);
    expect(slimIsSizePot.length).toBe(2);
    expect(slimIsSizePot.name).toBe(stockIsSizePot.name);
    expect(slimIsSizePot.name).toBe('IsSizePowerOfTwo');

    const values = [
      -1024,
      -4,
      -2,
      -1,
      -0,
      0,
      0.5,
      1,
      1.5,
      2,
      2.5,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      15,
      16,
      17,
      31,
      32,
      63,
      64,
      127,
      128,
      255,
      256,
      512,
      1023,
      1024,
      2048,
      4096,
      65536,
      2 ** 30,
      2 ** 31 - 1,
      2 ** 31,
      2 ** 31 + 1,
      2 ** 32,
      Number.MAX_SAFE_INTEGER,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ];

    for (const w of values) {
      for (const h of values) {
        expect(slimIsSizePot(w, h), `(${String(w)}, ${String(h)})`).toBe(stockIsSizePot(w, h));
      }
    }

    // Spot-check canonical cases
    expect(slimIsSizePot(256, 512)).toBe(true);
    expect(slimIsSizePot(1, 1)).toBe(true);
    expect(slimIsSizePot(256, 300)).toBe(false);
    expect(slimIsSizePot(0, 256)).toBe(false);
    expect(slimIsSizePot(-256, 256)).toBe(false);
  });
});

describe('7. Vite slim-vs-full wiring, chunk grouping & hygiene for barrels and tiny-helpers batch', () => {
  const TARGETS: ReadonlyArray<{
    readonly subpath: string;
    readonly dirAlias?: string;
    readonly relImporter: string;
    readonly relSpec: string;
    readonly slimPath: string;
  }> = [
    {
      subpath: 'scale/const/index.js',
      dirAlias: 'scale/const',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/dom/GetScreenOrientation.js`,
      relSpec: '../scale/const',
      slimPath: PHASER_SLIM_SCALE_CONST,
    },
    {
      subpath: 'scale/index.js',
      dirAlias: 'scale',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/phaser-core.js`,
      relSpec: './scale',
      slimPath: PHASER_SLIM_SCALE_INDEX,
    },
    {
      subpath: 'textures/parsers/index.js',
      dirAlias: 'textures/parsers',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/textures/index.js`,
      relSpec: './parsers',
      slimPath: PHASER_SLIM_TEXTURE_PARSERS,
    },
    {
      subpath: 'textures/index.js',
      dirAlias: 'textures',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/phaser-core.js`,
      relSpec: './textures',
      slimPath: PHASER_SLIM_TEXTURES_INDEX,
    },
    {
      subpath: 'plugins/DefaultPlugins.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/core/Config.js`,
      relSpec: '../plugins/DefaultPlugins',
      slimPath: PHASER_SLIM_DEFAULT_PLUGINS,
    },
    {
      subpath: 'utils/object/GetFastValue.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/WebGLPipeline.js`,
      relSpec: '../../utils/object/GetFastValue',
      slimPath: PHASER_SLIM_GET_FAST_VALUE,
    },
    {
      subpath: 'utils/string/UUID.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/text/Text.js`,
      relSpec: '../../utils/string/UUID',
      slimPath: PHASER_SLIM_UUID,
    },
    {
      subpath: 'math/pow2/IsSizePowerOfTwo.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/textures/TextureSource.js`,
      relSpec: '../math/pow2/IsSizePowerOfTwo',
      slimPath: PHASER_SLIM_IS_SIZE_POWER_OF_TWO,
    },
  ];

  it('intercepts all 8 targets in slim mode, omits interception in full mode, and keeps chunks & hygiene clean', async () => {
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
    expect(slimPlugins.some((p) => p?.name === 'ashtide-phaser-slim-internals')).toBe(true);
    expect(fullPlugins.some((p) => p?.name === 'ashtide-phaser-slim-internals')).toBe(false);
    expect(fullCfg.resolve).toBeUndefined();
    expect(fullCfg.optimizeDeps).toBeUndefined();

    const output = slimCfg.build?.rolldownOptions?.output;
    const groups =
      output && !Array.isArray(output) && typeof output.codeSplitting === 'object'
        ? (output.codeSplitting.groups ?? [])
        : [];
    const phaserGroup = groups.find((g) => g.name === 'phaser-engine');
    expect(phaserGroup?.test instanceof RegExp).toBe(true);
    const phaserTest = phaserGroup!.test as RegExp;

    for (const t of TARGETS) {
      expect(existsSync(t.slimPath), `missing slim file ${t.slimPath}`).toBe(true);
      const expectedNorm = t.slimPath.replace(/\\/g, '/');

      // Bare phaser/src/... (with .js, without .js, and directory alias if barrel)
      expect(await resolveId(`phaser/src/${t.subpath}`)).toBe(expectedNorm);
      expect(await resolveId(`phaser/src/${t.subpath.replace(/\.js$/, '')}`)).toBe(expectedNorm);
      if (t.dirAlias) {
        expect(await resolveId(`phaser/src/${t.dirAlias}`)).toBe(expectedNorm);
      }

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

      // Hygiene checks: no direct eventemitter3 require, no hardcoded Windows drive paths
      const src = readFileSync(t.slimPath, 'utf8');
      expect(src).not.toMatch(/require\(['"]eventemitter3['"]\)/);
      expect(src).not.toMatch(/[A-Za-z]:\\[^\\\s]+\\/);
    }
  });
});
