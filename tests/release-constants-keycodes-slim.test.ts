import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build as viteBuild, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_BLEND_MODE,
  PHASER_SLIM_CANVAS_FEATURES,
  PHASER_SLIM_CONST,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_DEVICE_AUDIO,
  PHASER_SLIM_DEVICE_INDEX,
  PHASER_SLIM_DEVICE_VIDEO,
  PHASER_SLIM_ENTRY,
  PHASER_SLIM_FULLSCREEN,
  PHASER_SLIM_GEOM_CONST,
  PHASER_SLIM_GRAPHICS_COMMANDS,
  PHASER_SLIM_INPUT_CONST,
  PHASER_SLIM_KEY_CODES,
  PHASER_SLIM_KEYBOARD_MANAGER,
  PHASER_SLIM_MATH_CONST,
  PHASER_SLIM_PIPELINES_CONST,
  PHASER_SLIM_SCENE_CONST,
  PHASER_SLIM_WEBGL_CONST,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface LoadEnvOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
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

function assertMutableConstantParity(
  label: string,
  slim: Record<string, unknown>,
  stock: Record<string, unknown>,
): void {
  const stockKeys = Object.keys(stock).sort();
  const slimKeys = Object.keys(slim).sort();
  expect(slimKeys, `${label}: key set must match stock`).toEqual(stockKeys);
  expect(Object.isExtensible(slim), `${label}: must remain mutable/extensible`).toBe(true);
  expect(Object.isFrozen(slim), `${label}: must not be frozen`).toBe(false);

  for (const key of stockKeys) {
    const stockVal = stock[key];
    const slimVal = slim[key];
    if (typeof stockVal === 'object' && stockVal !== null) {
      expect(slimVal, `${label}.${key}`).toEqual(stockVal);
    } else {
      expect(Object.is(slimVal, stockVal), `${label}.${key}: ${String(slimVal)} vs ${String(stockVal)}`).toBe(true);
    }

    const stockDesc = Object.getOwnPropertyDescriptor(stock, key);
    const slimDesc = Object.getOwnPropertyDescriptor(slim, key);
    expect(slimDesc?.writable, `${label}.${key} writable`).toBe(stockDesc?.writable);
    expect(slimDesc?.enumerable, `${label}.${key} enumerable`).toBe(stockDesc?.enumerable);
    expect(slimDesc?.configurable, `${label}.${key} configurable`).toBe(stockDesc?.configurable);
  }
}

const PHASER_SLIM_UNSUPPORTED = resolve(CONFIG_ROOT, 'tools/release/phaser-slim-unsupported.cjs');
const STOCK_KEY_CODES = resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/keyboard/keys/KeyCodes.js');
const STOCK_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/const.js');
const STOCK_BLEND_MODES = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/BlendModes.js');
const STOCK_SCALE_MODES = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/ScaleModes.js');
const STOCK_PIPELINES_CONST = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/pipelines/const.js',
);
const STOCK_WEBGL_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/const.js');
const STOCK_COMMANDS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/graphics/Commands.js');
const STOCK_MATH_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/const.js');
const STOCK_INPUT_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/const.js');
const STOCK_SCENE_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/const.js');
const STOCK_GEOM_CONST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/geom/const.js');
const STOCK_DEVICE_INDEX = resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/index.js');

describe('1. phaser-slim-unsupported.cjs seq() shared enum helper', () => {
  it('builds sequential and jump-indexed mutable objects cleanly with minimal VM globals', () => {
    const code = readFileSync(PHASER_SLIM_UNSUPPORTED, 'utf8');
    const mod: { exports: unknown } = { exports: {} };
    const fn = runInContext(
      `(function(require, module, exports){\n${code}\n})`,
      createContext({ Error, Object }),
    ) as (req: (id: string) => unknown, m: unknown, e: unknown) => void;
    fn(() => {
      throw new Error('Unexpected require');
    }, mod, mod.exports);

    const { seq } = mod.exports as {
      seq: (spec: unknown, target?: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(typeof seq).toBe('function');

    expect(seq('A B C')).toEqual({ A: 0, B: 1, C: 2 });
    expect(seq('-1 NEG ZERO ONE 10 TEN ELEVEN')).toEqual({
      NEG: -1,
      ZERO: 0,
      ONE: 1,
      TEN: 10,
      ELEVEN: 11,
    });
    expect(seq('  EXTRA   SPACES  ')).toEqual({ EXTRA: 0, SPACES: 1 });
    expect(seq('')).toEqual({});
    expect(seq(null)).toEqual({});
    expect(seq(undefined)).toEqual({});

    const seed: Record<string, unknown> = { VERSION: '3.90.0' };
    const returned = seq('AUTO CANVAS', seed);
    expect(returned).toBe(seed);
    expect(returned).toEqual({ VERSION: '3.90.0', AUTO: 0, CANVAS: 1 });
  });
});

describe('2. phaser-slim-key-codes.cjs vs stock input/keyboard/keys/KeyCodes.js', () => {
  it('matches all 98 key names, numeric codes, mutability, and KeyboardManager capture parsing', () => {
    const stock = loadCjsModule(STOCK_KEY_CODES) as Record<string, number>;
    const slim = loadCjsModule(PHASER_SLIM_KEY_CODES) as Record<string, number>;

    expect(Object.keys(stock)).toHaveLength(98);
    assertMutableConstantParity('KeyCodes', slim, stock);

    // Spot-check critical ranges & special/Firefox keys
    expect(slim.A).toBe(65);
    expect(slim.Z).toBe(90);
    expect(slim.F1).toBe(112);
    expect(slim.F12).toBe(123);
    expect(slim.ZERO).toBe(48);
    expect(slim.NINE).toBe(57);
    expect(slim.NUMPAD_ZERO).toBe(96);
    expect(slim.NUMPAD_NINE).toBe(105);
    expect(slim.NUMPAD_ADD).toBe(107);
    expect(slim.NUMPAD_SUBTRACT).toBe(109);
    expect(slim.SPACE).toBe(32);
    expect(slim.ESC).toBe(27);
    expect(slim.SEMICOLON_FIREFOX).toBe(59);
    expect(slim.BRACKET_LEFT_FIREFOX).toBe(175);
    expect(slim.QUOTES).toBe(222);

    // Verify mutability (stock KeyCodes object is mutable)
    slim.CUSTOM_TEST = 999;
    expect(slim.CUSTOM_TEST).toBe(999);
    delete slim.CUSTOM_TEST;
    expect('CUSTOM_TEST' in slim).toBe(false);

    // Integration: KeyboardManager.addCapture resolves string key names via slim KeyCodes
    const KeyboardManager = loadCjsModule(PHASER_SLIM_KEYBOARD_MANAGER, {
      overrides: {
        'phaser/src/input/keyboard/keys/KeyCodes.js': loadCjsModule(PHASER_SLIM_KEY_CODES),
      },
    }) as new (im: unknown) => {
      captures: number[];
      addCapture: (k: string) => void;
    };
    const km = new KeyboardManager({ events: { once() {} }, game: { config: {} } });
    km.addCapture('SPACE, A, Z, F1, F12, ZERO, NUMPAD_NINE, NUMPAD_ADD, NUMPAD_SUBTRACT, ESC');
    expect(km.captures).toEqual([32, 65, 90, 112, 123, 48, 105, 107, 109, 27]);
  });
});

describe('3. phaser-slim-const.cjs consolidated CONST + BlendModes + ScaleModes parity', () => {
  it('matches stock const.js, BlendModes.js (-1..27), ScaleModes.js, BlendMode mixin, and phaser-slim.js exports', () => {
    const stockConst = loadCjsModule(STOCK_CONST) as Record<string, unknown>;
    const stockBlend = loadCjsModule(STOCK_BLEND_MODES) as Record<string, unknown>;
    const stockScale = loadCjsModule(STOCK_SCALE_MODES) as Record<string, unknown>;
    const slimRequires: string[] = [];
    const slimConst = loadCjsModule(PHASER_SLIM_CONST, {
      onRequire: (spec) => slimRequires.push(spec),
    }) as Record<string, unknown>;

    // Consolidated module must NOT require separate BlendModes.js or ScaleModes.js
    expect(slimRequires).toEqual(['./phaser-slim-unsupported.cjs']);

    assertMutableConstantParity('CONST', slimConst, stockConst);
    assertMutableConstantParity(
      'CONST.BlendModes',
      slimConst.BlendModes as Record<string, unknown>,
      stockBlend,
    );
    assertMutableConstantParity(
      'CONST.ScaleModes',
      slimConst.ScaleModes as Record<string, unknown>,
      stockScale,
    );
    expect(Object.keys(slimConst.BlendModes as Record<string, unknown>)).toHaveLength(29);
    expect(Object.keys(slimConst.ScaleModes as Record<string, unknown>)).toHaveLength(3);

    // BlendMode mixin sources BlendModes directly from phaser/src/const.js
    const blendMixinReqs: string[] = [];
    const SlimBlendMixin = loadCjsModule(PHASER_SLIM_BLEND_MODE, {
      overrides: { 'phaser/src/const.js': slimConst },
      onRequire: (spec) => blendMixinReqs.push(spec),
    }) as {
      _blendMode: number;
      blendMode: { get: () => number; set: (v: unknown) => void };
      setBlendMode: (v: unknown) => unknown;
    };
    expect(blendMixinReqs).toEqual(['phaser/src/const.js']);
    const host = { _blendMode: SlimBlendMixin._blendMode };
    Object.defineProperty(host, 'blendMode', SlimBlendMixin.blendMode);
    for (const [name, num] of Object.entries(stockBlend as Record<string, number>)) {
      (host as unknown as { blendMode: unknown }).blendMode = name;
      expect(host._blendMode, `BlendMode string lookup ${name}`).toBe(num);
    }

    // phaser-slim.js must not separately import renderer/BlendModes.js or renderer/ScaleModes.js
    const slimEntrySrc = readFileSync(PHASER_SLIM_ENTRY, 'utf8');
    expect(slimEntrySrc).not.toContain('phaser/src/renderer/BlendModes.js');
    expect(slimEntrySrc).not.toContain('phaser/src/renderer/ScaleModes.js');
    expect(slimEntrySrc).toContain("import CONST from 'phaser/src/const.js';");
  });
});

describe('4. Remaining constant modules differential parity (pipelines, webgl, Commands, math, input, scene, geom)', () => {
  it('phaser-slim-pipelines-const.cjs matches all 11 stock renderer/webgl/pipelines/const.js keys & values', () => {
    const stock = loadCjsModule(STOCK_PIPELINES_CONST) as Record<string, unknown>;
    const slim = loadCjsModule(PHASER_SLIM_PIPELINES_CONST) as Record<string, unknown>;
    expect(Object.keys(stock)).toHaveLength(11);
    assertMutableConstantParity('pipelines/const', slim, stock);
    expect(slim.LIGHT_PIPELINE).toBe('Light2D');
    expect(slim.MULTI_PIPELINE).toBe('MultiPipeline');
    expect(slim.MOBILE_PIPELINE).toBe('MobilePipeline');
  });

  it('phaser-slim-webgl-const.cjs matches all 7 stock renderer/webgl/const.js {enum, size} entries', () => {
    const stock = loadCjsModule(STOCK_WEBGL_CONST) as Record<string, { enum: number; size: number }>;
    const slim = loadCjsModule(PHASER_SLIM_WEBGL_CONST) as Record<string, { enum: number; size: number }>;
    expect(Object.keys(stock)).toHaveLength(7);
    assertMutableConstantParity('webgl/const', slim, stock);
    for (const key of Object.keys(stock)) {
      assertMutableConstantParity(`webgl/const.${key}`, slim[key]!, stock[key]!);
    }
    expect(slim.BYTE).not.toBe(slim.UNSIGNED_BYTE);
    expect(slim.FLOAT).toEqual({ enum: 0x1406, size: 4 });
  });

  it('phaser-slim-graphics-commands.cjs matches all 19 stock gameobjects/graphics/Commands.js opcodes including gaps', () => {
    const stock = loadCjsModule(STOCK_COMMANDS) as Record<string, number>;
    const slim = loadCjsModule(PHASER_SLIM_GRAPHICS_COMMANDS) as Record<string, number>;
    expect(Object.keys(stock)).toHaveLength(19);
    assertMutableConstantParity('graphics/Commands', slim, stock);
    const values = new Set(Object.values(slim));
    for (const gap of [12, 13, 19, 20]) {
      expect(values.has(gap), `gap opcode ${gap} must not be assigned`).toBe(false);
    }
  });

  it('phaser-slim-math-const.cjs matches all 8 stock math/const.js values bit-for-bit', () => {
    const stock = loadCjsModule(STOCK_MATH_CONST) as Record<string, unknown>;
    const slim = loadCjsModule(PHASER_SLIM_MATH_CONST) as Record<string, unknown>;
    expect(Object.keys(stock)).toHaveLength(8);
    assertMutableConstantParity('math/const', slim, stock);
    expect(slim.RND).toBeNull();
    expect(slim.MIN_SAFE_INTEGER).toBe(Number.MIN_SAFE_INTEGER);
    expect(slim.MAX_SAFE_INTEGER).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('phaser-slim-input-const.cjs matches all 9 stock input/const.js constants', () => {
    const stock = loadCjsModule(STOCK_INPUT_CONST) as Record<string, unknown>;
    const slim = loadCjsModule(PHASER_SLIM_INPUT_CONST) as Record<string, unknown>;
    expect(Object.keys(stock)).toHaveLength(9);
    assertMutableConstantParity('input/const', slim, stock);
  });

  it('phaser-slim-scene-const.cjs matches all 10 stock scene/const.js constants', () => {
    const stock = loadCjsModule(STOCK_SCENE_CONST) as Record<string, unknown>;
    const slim = loadCjsModule(PHASER_SLIM_SCENE_CONST) as Record<string, unknown>;
    expect(Object.keys(stock)).toHaveLength(10);
    assertMutableConstantParity('scene/const', slim, stock);
  });

  it('phaser-slim-geom-const.cjs matches all 7 stock geom/const.js constants', () => {
    const stock = loadCjsModule(STOCK_GEOM_CONST) as Record<string, unknown>;
    const slim = loadCjsModule(PHASER_SLIM_GEOM_CONST) as Record<string, unknown>;
    expect(Object.keys(stock)).toHaveLength(7);
    assertMutableConstantParity('geom/const', slim, stock);
  });
});

describe('5. phaser-slim-device-index.cjs vs stock device/index.js & slim device stubs', () => {
  it('matches exact 8-property shape, live probe forwarding, and inlined audio/video/fullscreen/canvasFeatures across Node, Browser, and Worker envs', () => {
    const osStub = { desktop: true };
    const browserStub = { chrome: true };
    const featuresStub = { canvas: true, webGL: true };
    const inputStub = { touch: false };

    const reqs: string[] = [];
    const slimNode = loadCjsModule(PHASER_SLIM_DEVICE_INDEX, {
      overrides: {
        'phaser/src/device/OS.js': osStub,
        'phaser/src/device/Browser.js': browserStub,
        'phaser/src/device/Features.js': featuresStub,
        'phaser/src/device/Input.js': inputStub,
      },
      onRequire: (spec) => reqs.push(spec),
    }) as Record<string, unknown>;

    const sharedDeviceOverrides = { 'phaser/src/device/index.js': slimNode };
    const stockDevice = loadCjsModule(STOCK_DEVICE_INDEX, {
      overrides: {
        './OS': osStub,
        './Browser': browserStub,
        './Features': featuresStub,
        './Input': inputStub,
        './Audio': loadCjsModule(PHASER_SLIM_DEVICE_AUDIO, { overrides: sharedDeviceOverrides }),
        './Video': loadCjsModule(PHASER_SLIM_DEVICE_VIDEO, { overrides: sharedDeviceOverrides }),
        './Fullscreen': loadCjsModule(PHASER_SLIM_FULLSCREEN, { overrides: sharedDeviceOverrides }),
        './CanvasFeatures': loadCjsModule(PHASER_SLIM_CANVAS_FEATURES, {
          overrides: sharedDeviceOverrides,
        }),
      },
    }) as Record<string, unknown>;

    expect(reqs).toEqual([
      'phaser/src/device/OS.js',
      'phaser/src/device/Browser.js',
      'phaser/src/device/Features.js',
      'phaser/src/device/Input.js',
    ]);
    expect(Object.keys(slimNode).sort()).toEqual(Object.keys(stockDevice).sort());
    expect(slimNode.os).toBe(osStub);
    expect(slimNode.browser).toBe(browserStub);
    expect(slimNode.features).toBe(featuresStub);
    expect(slimNode.input).toBe(inputStub);

    assertMutableConstantParity(
      'device.audio',
      slimNode.audio as Record<string, unknown>,
      stockDevice.audio as Record<string, unknown>,
    );
    assertMutableConstantParity(
      'device.fullscreen',
      slimNode.fullscreen as Record<string, unknown>,
      stockDevice.fullscreen as Record<string, unknown>,
    );
    assertMutableConstantParity(
      'device.canvasFeatures (Node)',
      slimNode.canvasFeatures as Record<string, unknown>,
      stockDevice.canvasFeatures as Record<string, unknown>,
    );

    // [R241-3 P2] Preserve stock Device.<subprop> singleton reference identity & Video.getVideoURL.length === 1
    expect((slimNode.video as { getVideoURL: (...a: unknown[]) => unknown }).getVideoURL.length).toBe(1);
    expect(loadCjsModule(PHASER_SLIM_DEVICE_AUDIO, { overrides: sharedDeviceOverrides })).toBe(slimNode.audio);
    expect(loadCjsModule(PHASER_SLIM_DEVICE_VIDEO, { overrides: sharedDeviceOverrides })).toBe(slimNode.video);
    expect(loadCjsModule(PHASER_SLIM_FULLSCREEN, { overrides: sharedDeviceOverrides })).toBe(slimNode.fullscreen);
    expect(loadCjsModule(PHASER_SLIM_CANVAS_FEATURES, { overrides: sharedDeviceOverrides })).toBe(
      slimNode.canvasFeatures,
    );
    expect(slimNode.canvasFeatures).toEqual({
      supportInverseAlpha: false,
      supportNewBlendModes: false,
    });

    const slimVideo = slimNode.video as Record<string, unknown>;
    const stockVideo = stockDevice.video as Record<string, unknown>;
    expect(Object.keys(slimVideo).sort()).toEqual(Object.keys(stockVideo).sort());
    for (const k of Object.keys(stockVideo)) {
      if (k === 'getVideoURL') {
        const fn = slimVideo[k] as (t?: string) => unknown;
        const stockFn = stockVideo[k] as (t?: string) => unknown;
        expect(typeof fn).toBe('function');
        expect(fn.length).toBe(stockFn.length);
        expect(fn()).toBeNull();
        expect(fn('mp4')).toBeNull();
      } else {
        expect(slimVideo[k]).toBe(stockVideo[k]);
      }
    }

    // Browser environment (document defined, no importScripts) -> canvasFeatures true
    const slimBrowser = loadCjsModule(PHASER_SLIM_DEVICE_INDEX, {
      globals: { document: {} },
      overrides: {
        'phaser/src/device/OS.js': osStub,
        'phaser/src/device/Browser.js': browserStub,
        'phaser/src/device/Features.js': featuresStub,
        'phaser/src/device/Input.js': inputStub,
      },
    }) as { canvasFeatures: { supportInverseAlpha: boolean; supportNewBlendModes: boolean } };
    expect(slimBrowser.canvasFeatures).toEqual({
      supportInverseAlpha: true,
      supportNewBlendModes: true,
    });

    // Worker environment (importScripts defined) -> canvasFeatures false
    const slimWorker = loadCjsModule(PHASER_SLIM_DEVICE_INDEX, {
      globals: { document: {}, importScripts: () => {} },
      overrides: {
        'phaser/src/device/OS.js': osStub,
        'phaser/src/device/Browser.js': browserStub,
        'phaser/src/device/Features.js': featuresStub,
        'phaser/src/device/Input.js': inputStub,
      },
    }) as { canvasFeatures: { supportInverseAlpha: boolean; supportNewBlendModes: boolean } };
    expect(slimWorker.canvasFeatures).toEqual({
      supportInverseAlpha: false,
      supportNewBlendModes: false,
    });
  });
});

describe('6. Vite slim-vs-full wiring, optimizeDeps parity, Rolldown graph & hygiene', () => {
  const TARGETS: ReadonlyArray<{
    readonly subpath: string;
    readonly dirAlias?: string;
    readonly relImporter: string;
    readonly relSpec: string;
    readonly slimPath: string;
  }> = [
    {
      subpath: 'input/keyboard/keys/KeyCodes.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/input/keyboard/KeyboardManager.js`,
      relSpec: './keys/KeyCodes',
      slimPath: PHASER_SLIM_KEY_CODES,
    },
    {
      subpath: 'const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/core/Config.js`,
      relSpec: '../const',
      slimPath: PHASER_SLIM_CONST,
    },
    {
      subpath: 'renderer/webgl/pipelines/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/PipelineManager.js`,
      relSpec: './pipelines/const',
      slimPath: PHASER_SLIM_PIPELINES_CONST,
    },
    {
      subpath: 'renderer/webgl/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/renderer/webgl/WebGLShader.js`,
      relSpec: './const',
      slimPath: PHASER_SLIM_WEBGL_CONST,
    },
    {
      subpath: 'gameobjects/graphics/Commands.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/gameobjects/graphics/Graphics.js`,
      relSpec: './Commands',
      slimPath: PHASER_SLIM_GRAPHICS_COMMANDS,
    },
    {
      subpath: 'math/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/math/DegToRad.js`,
      relSpec: './const',
      slimPath: PHASER_SLIM_MATH_CONST,
    },
    {
      subpath: 'input/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/input/InputManager.js`,
      relSpec: './const',
      slimPath: PHASER_SLIM_INPUT_CONST,
    },
    {
      subpath: 'scene/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/scene/SceneManager.js`,
      relSpec: './const',
      slimPath: PHASER_SLIM_SCENE_CONST,
    },
    {
      subpath: 'geom/const.js',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/geom/rectangle/Rectangle.js`,
      relSpec: '../const',
      slimPath: PHASER_SLIM_GEOM_CONST,
    },
    {
      subpath: 'device/index.js',
      dirAlias: 'device',
      relImporter: `${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/core/Game.js`,
      relSpec: '../device',
      slimPath: PHASER_SLIM_DEVICE_INDEX,
    },
  ];

  it('intercepts all 10 targets in slim build & optimizeDeps, preserves geom/rectangle/Contains.js, omits interception in full mode, and keeps hygiene clean', async () => {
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
    const topSlimPlugin = slimPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals') as
      | (Plugin & { apply?: string })
      | undefined;
    expect(topSlimPlugin?.apply).toBe('build');
    expect(fullPlugins.some((p) => p?.name === 'ashtide-phaser-slim-internals')).toBe(false);
    expect(fullCfg.resolve).toBeUndefined();
    expect(fullCfg.optimizeDeps).toBeUndefined();

    // optimizeDeps mirrors slim defines and runs plugin without apply:'build'
    const optPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
    const optList = (Array.isArray(optPlugins) ? optPlugins : optPlugins ? [optPlugins] : []) as Array<
      Plugin & { apply?: string }
    >;
    const optSlimPlugin = optList.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(optSlimPlugin).toBeDefined();
    expect(optSlimPlugin?.apply).toBeUndefined();
    expect(slimCfg.optimizeDeps?.rolldownOptions?.transform?.define).toEqual(PHASER_SLIM_DEFINES);

    const output = slimCfg.build?.rolldownOptions?.output;
    const groups =
      output && !Array.isArray(output) && typeof output.codeSplitting === 'object'
        ? (output.codeSplitting.groups ?? [])
        : [];
    const phaserGroup = groups.find((g) => g.name === 'phaser-engine');
    expect(phaserGroup?.test instanceof RegExp).toBe(true);
    const phaserTest = phaserGroup!.test as RegExp;

    // Control module geom/rectangle/Contains.js must NOT be intercepted
    expect(await resolveId('phaser/src/geom/rectangle/Contains.js')).toBeNull();

    // [R241-3 P2] Direct imports of renderer/BlendModes.js & renderer/ScaleModes.js resolve to virtual singleton re-exports of phaser/src/const.js
    const loadFn = (plugin as { load?: (id: string) => string | null }).load!;
    for (const [subpath, prop] of [
      ['renderer/BlendModes.js', 'BlendModes'],
      ['renderer/ScaleModes.js', 'ScaleModes'],
    ] as const) {
      const virtId = await resolveId(`phaser/src/${subpath}`);
      expect(virtId).toBe(`\0ashtide-phaser-slim-const:${subpath}`);
      expect(loadFn(virtId!)).toBe(`module.exports=require('phaser/src/const.js').${prop};\n`);
      expect(phaserTest.test(virtId!)).toBe(true);
    }

    // Slim-to-slim relative helper resolution stays POSIX-canonical
    const expectedUnsupportedNorm = PHASER_SLIM_UNSUPPORTED.replace(/\\/g, '/');
    expect(await resolveId('./phaser-slim-unsupported.cjs', PHASER_SLIM_KEY_CODES)).toBe(
      expectedUnsupportedNorm,
    );

    for (const t of TARGETS) {
      expect(existsSync(t.slimPath), `missing slim file ${t.slimPath}`).toBe(true);
      const expectedNorm = t.slimPath.replace(/\\/g, '/');

      expect(await resolveId(`phaser/src/${t.subpath}`)).toBe(expectedNorm);
      expect(await resolveId(`phaser/src/${t.subpath.replace(/\.js$/, '')}`)).toBe(expectedNorm);
      if (t.dirAlias) {
        expect(await resolveId(`phaser/src/${t.dirAlias}`)).toBe(expectedNorm);
      }
      expect(await resolveId(t.relSpec, t.relImporter)).toBe(expectedNorm);
      expect(
        await resolveId(`${CONFIG_ROOT.replace(/\\/g, '/')}/node_modules/phaser/src/${t.subpath}`),
      ).toBe(expectedNorm);
      expect(
        await resolveId(`${CONFIG_ROOT}\\node_modules\\phaser\\src\\${t.subpath.replace(/\//g, '\\')}`),
      ).toBe(expectedNorm);

      // Asset query strings must not be hijacked
      expect(await resolveId(`phaser/src/${t.subpath}?raw`)).toBeNull();

      // Chunk grouping matches POSIX, Windows, and ?commonjs-proxy paths
      expect(phaserTest.test(expectedNorm)).toBe(true);
      expect(phaserTest.test(expectedNorm.replace(/\//g, '\\'))).toBe(true);
      expect(phaserTest.test(`${expectedNorm}?commonjs-proxy`)).toBe(true);

      // Hygiene checks: zero direct eventemitter3 require, zero hardcoded local drive paths
      const src = readFileSync(t.slimPath, 'utf8');
      expect(src).not.toMatch(/require\(['"]eventemitter3['"]\)/);
      expect(src).not.toMatch(/[A-Za-z]:\\[^\\\s]+\\/);
      expect(src).not.toContain('D:/learn-data');
      expect(src).not.toContain('C:/Users');
    }
  });

  it('real production Vite build bundles all 10 slim modules into phaser-engine and eliminates 12 stock modules + 4 inlined device stubs', async () => {
    const cfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { SOURCE_DATE_EPOCH: '1700000000' },
    });
    const res = await viteBuild({
      ...cfg,
      configFile: false,
      logLevel: 'silent',
      build: {
        ...cfg.build,
        write: false,
      },
    });
    const outputs = (Array.isArray(res) ? res : [res]).flatMap((r) =>
      'output' in r ? r.output : [],
    );
    const phaserChunk = outputs.find(
      (o) => o.type === 'chunk' && /^assets\/phaser-engine-[^/]+\.js$/.test(o.fileName),
    );
    expect(phaserChunk?.type).toBe('chunk');
    const phaserMods =
      phaserChunk && phaserChunk.type === 'chunk'
        ? phaserChunk.moduleIds.map((id) => id.replace(/\\/g, '/').split('?', 1)[0] ?? '')
        : [];
    const allMods = outputs.flatMap((o) =>
      o.type === 'chunk'
        ? o.moduleIds.map((id) => id.replace(/\\/g, '/').split('?', 1)[0] ?? '')
        : [],
    );

    // Zero duplicate normalized moduleIds
    const seen = new Set<string>();
    for (const id of phaserMods) {
      const lc = id.toLowerCase();
      expect(seen.has(lc), `duplicate moduleId in phaser-engine: ${id}`).toBe(false);
      seen.add(lc);
    }

    // All 10 new slim files must be present in phaser-engine (and nowhere else)
    const expectedSlimEndings = [
      '/tools/release/phaser-slim-key-codes.cjs',
      '/tools/release/phaser-slim-const.cjs',
      '/tools/release/phaser-slim-pipelines-const.cjs',
      '/tools/release/phaser-slim-webgl-const.cjs',
      '/tools/release/phaser-slim-graphics-commands.cjs',
      '/tools/release/phaser-slim-math-const.cjs',
      '/tools/release/phaser-slim-input-const.cjs',
      '/tools/release/phaser-slim-scene-const.cjs',
      '/tools/release/phaser-slim-geom-const.cjs',
      '/tools/release/phaser-slim-device-index.cjs',
    ];
    for (const suffix of expectedSlimEndings) {
      expect(phaserMods.some((id) => id.endsWith(suffix)), `expected ${suffix} in phaser-engine`).toBe(true);
    }
    for (const chunk of outputs) {
      if (chunk.type !== 'chunk' || /^assets\/phaser-engine-[^/]+\.js$/.test(chunk.fileName)) continue;
      for (const suffix of expectedSlimEndings) {
        expect(
          chunk.moduleIds.some((id) => id.replace(/\\/g, '/').split('?', 1)[0]?.endsWith(suffix)),
          `chunk bleed: ${suffix} leaked into ${chunk.fileName}`,
        ).toBe(false);
      }
    }

    // All 12 stock modules + 4 inlined device stubs must be completely absent across ALL chunks
    for (const eliminated of [
      '/node_modules/phaser/src/input/keyboard/keys/KeyCodes.js',
      '/node_modules/phaser/src/const.js',
      '/node_modules/phaser/src/renderer/BlendModes.js',
      '/node_modules/phaser/src/renderer/ScaleModes.js',
      '/node_modules/phaser/src/renderer/webgl/pipelines/const.js',
      '/node_modules/phaser/src/renderer/webgl/const.js',
      '/node_modules/phaser/src/gameobjects/graphics/Commands.js',
      '/node_modules/phaser/src/math/const.js',
      '/node_modules/phaser/src/input/const.js',
      '/node_modules/phaser/src/scene/const.js',
      '/node_modules/phaser/src/geom/const.js',
      '/node_modules/phaser/src/device/index.js',
      '/tools/release/phaser-slim-device-audio.cjs',
      '/tools/release/phaser-slim-device-video.cjs',
      '/tools/release/phaser-slim-fullscreen.cjs',
      '/tools/release/phaser-slim-canvas-features.cjs',
    ]) {
      expect(allMods.some((id) => id.endsWith(eliminated)), `expected ${eliminated} to be eliminated`).toBe(false);
    }

    // Control module geom/rectangle/Contains.js remains bundled in phaser-engine
    expect(
      phaserMods.some((id) => id.endsWith('/node_modules/phaser/src/geom/rectangle/Contains.js')),
    ).toBe(true);
  }, 60_000);
});
