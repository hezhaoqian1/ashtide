import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { build as viteBuild, type Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_DEFINES,
  PHASER_SLIM_DEVICE_INPUT,
  PHASER_SLIM_EARCUT,
  PHASER_SLIM_GET_SCREEN_ORIENTATION,
  PHASER_SLIM_GRAPHICS,
  PHASER_SLIM_GRAPHICS_CANVAS_RENDERER,
  PHASER_SLIM_GRAPHICS_WEBGL_RENDERER,
  PHASER_SLIM_MATRIX4,
  PHASER_SLIM_MOBILE_PIPELINE,
  PHASER_SLIM_MULTI_FRAG,
  PHASER_SLIM_MULTI_PIPELINE,
  PHASER_SLIM_MULTI_VERT,
  PHASER_SLIM_TEXT,
  PHASER_SLIM_TEXT_WEBGL_RENDERER,
  PHASER_SLIM_TRANSFORM_MATRIX,
  PHASER_SLIM_WEBGL_PIPELINE,
  PHASER_SLIM_WEBGL_SHADER,
  PHASER_SLIM_WEBGL_UTILS,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

// ---------------------------------------------------------------------------
// Isolated VM CJS loader
// ---------------------------------------------------------------------------

interface LoadCjsOptions {
  readonly globals?: Record<string, unknown>;
  readonly overrides?: Record<string, unknown>;
  readonly pathOverrides?: Record<string, string>;
  readonly onRequire?: (spec: string, resolvedPath: string) => void;
}

function loadCjsModule(
  absPath: string,
  options: LoadCjsOptions = {},
  cache = new Map<string, unknown>(),
): unknown {
  const sandbox: Record<string, unknown> = {
    Error,
    TypeError,
    RangeError,
    ReferenceError,
    Object,
    Array,
    Boolean,
    Number,
    String,
    Math,
    RegExp,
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
    isNaN,
    parseInt,
    parseFloat,
    ...(options.globals ?? {}),
  };
  const ctx = createContext(sandbox);

  function resolveFile(rawAbs: string): string {
    const candidates = [rawAbs, `${rawAbs}.js`, `${rawAbs}.cjs`, join(rawAbs, 'index.js')];
    const found = candidates.find((p) => existsSync(p) && statSync(p).isFile());
    if (!found) {
      throw new Error(`Unable to resolve CJS module: ${rawAbs}`);
    }
    return found;
  }

  function loadFile(rawAbs: string): unknown {
    let resolved = resolveFile(rawAbs);
    let norm = resolved.replace(/\\/g, '/');

    if (options.pathOverrides) {
      for (const [suffix, replacement] of Object.entries(options.pathOverrides)) {
        if (norm.endsWith(suffix)) {
          resolved = replacement;
          norm = resolved.replace(/\\/g, '/');
          break;
        }
      }
    }

    if (options.overrides) {
      for (const [suffix, val] of Object.entries(options.overrides)) {
        if (norm.endsWith(suffix)) {
          return val;
        }
      }
    }

    if (cache.has(norm)) {
      return cache.get(norm);
    }

    const mod: { exports: unknown } = { exports: {} };
    cache.set(norm, mod.exports);
    const code = readFileSync(resolved, 'utf8');
    const dir = dirname(resolved);

    const localReq = (spec: string): unknown => {
      if (options.overrides && Object.prototype.hasOwnProperty.call(options.overrides, spec)) {
        options.onRequire?.(spec, spec);
        return options.overrides[spec];
      }
      let target: string;
      if (spec === 'eventemitter3') {
        target = resolve(CONFIG_ROOT, 'node_modules/eventemitter3/index.js');
      } else if (spec.startsWith('phaser/src/')) {
        target = resolveFile(resolve(CONFIG_ROOT, 'node_modules', spec));
      } else if (spec.startsWith('.')) {
        target = resolveFile(resolve(dir, spec));
      } else {
        throw new Error(`Unexpected require "${spec}" from ${resolved}`);
      }
      const targetNorm = target.replace(/\\/g, '/');
      options.onRequire?.(spec, targetNorm);
      return loadFile(target);
    };

    const fn = runInContext(
      `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`,
      ctx,
    ) as (
      exports: unknown,
      require: (spec: string) => unknown,
      module: { exports: unknown },
      filename: string,
      dirname: string,
    ) => void;
    fn(mod.exports, localReq, mod, resolved, dir);
    cache.set(norm, mod.exports);
    return mod.exports;
  }

  return loadFile(absPath);
}

// ---------------------------------------------------------------------------
// GLSL ES 1.00 tokenizer & preprocessor directive validator
// ---------------------------------------------------------------------------

function tokenizeGlsl(source: string): string[] {
  const tokens: string[] = [];
  const lines = source.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith('#')) {
      tokens.push(trimmed.replace(/\s+/g, ' '));
      continue;
    }
    const tokenRe =
      /%[A-Za-z_][A-Za-z0-9_]*%|[A-Za-z_][A-Za-z0-9_]*|\d+\.\d*|\.\d+|\d+|==|!=|<=|>=|&&|\|\||[{}()[\];.,=+\-*/<>!?:]/g;
    let m: RegExpExecArray | null;
    let covered = '';
    while ((m = tokenRe.exec(trimmed)) !== null) {
      tokens.push(m[0]);
      covered += m[0];
    }
    const stripped = trimmed.replace(/\s+/g, '');
    expect(covered).toBe(stripped);
  }
  return tokens;
}

function assertValidGlslPreprocessorLines(source: string): void {
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const hashIdx = line.indexOf('#');
    if (hashIdx >= 0) {
      // Preprocessor directives must start at column 0 (only optional leading whitespace)
      expect(line.slice(0, hashIdx).trim()).toBe('');
      // And no GLSL statement (`;` or `{` or `}`) may be glued onto a directive line
      expect(line).not.toMatch(/[;{}]/);
      // Every directive line must be followed by a newline (not EOF without terminating line)
      expect(i).toBeLessThan(lines.length - 1);
    }
  }
}

function assertBalancedDelimiters(source: string): void {
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  for (const ch of source) {
    if (ch === '{') braces += 1;
    else if (ch === '}') braces -= 1;
    else if (ch === '(') parens += 1;
    else if (ch === ')') parens -= 1;
    else if (ch === '[') brackets += 1;
    else if (ch === ']') brackets -= 1;
    expect(braces).toBeGreaterThanOrEqual(0);
    expect(parens).toBeGreaterThanOrEqual(0);
    expect(brackets).toBeGreaterThanOrEqual(0);
  }
  expect(braces).toBe(0);
  expect(parens).toBe(0);
  expect(brackets).toBe(0);
}

// ---------------------------------------------------------------------------
// Stock paths
// ---------------------------------------------------------------------------

const STOCK_GET_SCREEN_ORIENTATION = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/dom/GetScreenOrientation.js',
);
const STOCK_DEVICE_INPUT = resolve(CONFIG_ROOT, 'node_modules/phaser/src/device/Input.js');
const STOCK_MULTI_FRAG = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Multi-frag.js',
);
const STOCK_MULTI_VERT = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Multi-vert.js',
);
const STOCK_SINGLE_FRAG = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Single-frag.js',
);
const STOCK_SINGLE_VERT = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Single-vert.js',
);
const STOCK_WEBGL_UTILS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/Utils.js');
const STOCK_GRAPHICS = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/graphics/Graphics.js',
);
const STOCK_TEXT = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/text/Text.js');
const STOCK_TEXT_CANVAS_RENDERER = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/text/TextCanvasRenderer.js',
);

// ---------------------------------------------------------------------------
// 1. GetScreenOrientation differential parity
// ---------------------------------------------------------------------------

describe('1. phaser-slim-get-screen-orientation.cjs vs stock dom/GetScreenOrientation.js', () => {
  type OrientationFn = (width: number, height: number) => string | undefined;

  function loadPair(win?: Record<string, unknown>) {
    const globals = win === undefined ? {} : { window: win };
    return {
      stock: loadCjsModule(STOCK_GET_SCREEN_ORIENTATION, { globals }) as OrientationFn,
      slim: loadCjsModule(PHASER_SLIM_GET_SCREEN_ORIENTATION, { globals }) as OrientationFn,
    };
  }

  it('preserves exact function name, arity, and safe undefined-window fallback', () => {
    const { stock, slim } = loadPair(undefined);
    expect(slim.name).toBe(stock.name);
    expect(slim.length).toBe(stock.length);

    // Stock throws VM ReferenceError when window is undefined; slim safely falls back to height > width
    expect(() => stock(800, 600)).toThrow(/window is not defined/i);
    expect(slim(800, 600)).toBe('landscape-primary');
    expect(slim(600, 800)).toBe('portrait-primary');
    expect(slim(500, 500)).toBe('landscape-primary');
    expect(slim(Number.NaN, 100)).toBe('landscape-primary');
  });

  it('matches stock across every priority tier, fallback, receiver binding, and edge case', () => {
    const makeMatchMedia = (
      portrait: boolean,
      landscape: boolean,
      expectedThis: Record<string, unknown>,
      queries: string[],
    ) =>
      function matchMedia(this: unknown, query: string) {
        if (this !== expectedThis) {
          throw new TypeError('Illegal invocation');
        }
        queries.push(query);
        if (query === '(orientation: portrait)') return { matches: portrait };
        if (query === '(orientation: landscape)') return { matches: landscape };
        return { matches: false };
      };

    const scenarios: Array<{
      label: string;
      buildWindow: (queries: string[]) => Record<string, unknown>;
      dims: [number, number];
      expected: string | undefined;
    }> = [
      {
        label: 'screen.orientation.type takes top priority over all lower tiers',
        buildWindow: (q) => {
          const w: Record<string, unknown> = {
            screen: {
              orientation: { type: 'landscape-secondary' },
              mozOrientation: 'portrait-primary',
              msOrientation: 'portrait-secondary',
            },
            orientation: 0,
          };
          w['matchMedia'] = makeMatchMedia(true, false, w, q);
          return w;
        },
        dims: [300, 900],
        expected: 'landscape-secondary',
      },
      {
        label: 'screen.orientation.type empty string is returned verbatim (stock parity)',
        buildWindow: () => ({
          screen: { orientation: { type: '' } },
          orientation: 90,
        }),
        dims: [900, 300],
        expected: '',
      },
      {
        label: 'screen.mozOrientation string fallback when screen.orientation is missing',
        buildWindow: () => ({
          screen: { mozOrientation: 'portrait-secondary', msOrientation: 'landscape-primary' },
          orientation: 90,
        }),
        dims: [900, 300],
        expected: 'portrait-secondary',
      },
      {
        label: 'screen.msOrientation string fallback',
        buildWindow: () => ({
          screen: { msOrientation: 'landscape-secondary' },
          orientation: 0,
        }),
        dims: [300, 900],
        expected: 'landscape-secondary',
      },
      {
        label: 'all-empty string screen orientation returns empty string (stock parity)',
        buildWindow: () => ({
          screen: { orientation: '', mozOrientation: '', msOrientation: '' },
          orientation: 90,
        }),
        dims: [900, 300],
        expected: '',
      },
      {
        label: 'non-string screen.orientation.type falls through to window.orientation',
        buildWindow: () => ({
          screen: { orientation: { type: 42 } },
          orientation: 180,
        }),
        dims: [900, 300],
        expected: 'portrait-primary',
      },
      {
        label: 'window.orientation === 0 -> portrait-primary (beats matchMedia landscape)',
        buildWindow: (q) => {
          const w: Record<string, unknown> = { screen: null, orientation: 0 };
          w['matchMedia'] = makeMatchMedia(false, true, w, q);
          return w;
        },
        dims: [900, 300],
        expected: 'portrait-primary',
      },
      {
        label: 'window.orientation === -0 -> portrait-primary',
        buildWindow: () => ({ screen: undefined, orientation: -0 }),
        dims: [900, 300],
        expected: 'portrait-primary',
      },
      {
        label: 'window.orientation === 90 -> landscape-primary',
        buildWindow: () => ({ screen: {}, orientation: 90 }),
        dims: [300, 900],
        expected: 'landscape-primary',
      },
      {
        label: 'window.orientation === -90 -> landscape-primary',
        buildWindow: () => ({ screen: {}, orientation: -90 }),
        dims: [300, 900],
        expected: 'landscape-primary',
      },
      {
        label: 'window.orientation === NaN (typeof number) -> landscape-primary',
        buildWindow: () => ({ screen: {}, orientation: Number.NaN }),
        dims: [300, 900],
        expected: 'landscape-primary',
      },
      {
        label: 'non-number window.orientation falls through to matchMedia portrait (1 query only)',
        buildWindow: (q) => {
          const w: Record<string, unknown> = { screen: {}, orientation: '0' };
          w['matchMedia'] = makeMatchMedia(true, true, w, q);
          return w;
        },
        dims: [900, 300],
        expected: 'portrait-primary',
      },
      {
        label: 'matchMedia landscape match (2 queries, preserves window receiver)',
        buildWindow: (q) => {
          const w: Record<string, unknown> = { screen: {} };
          w['matchMedia'] = makeMatchMedia(false, true, w, q);
          return w;
        },
        dims: [300, 900],
        expected: 'landscape-primary',
      },
      {
        label: 'matchMedia matching neither portrait nor landscape returns undefined (stock parity)',
        buildWindow: (q) => {
          const w: Record<string, unknown> = { screen: {} };
          w['matchMedia'] = makeMatchMedia(false, false, w, q);
          return w;
        },
        dims: [300, 900],
        expected: undefined,
      },
      {
        label: 'dimension fallback: height > width -> portrait-primary',
        buildWindow: () => ({ screen: {} }),
        dims: [400, 800],
        expected: 'portrait-primary',
      },
      {
        label: 'dimension fallback: height === width -> landscape-primary',
        buildWindow: () => ({ screen: {} }),
        dims: [500, 500],
        expected: 'landscape-primary',
      },
      {
        label: 'dimension fallback: width > height -> landscape-primary',
        buildWindow: () => ({}),
        dims: [1280, 720],
        expected: 'landscape-primary',
      },
    ];

    for (const sc of scenarios) {
      const qStock: string[] = [];
      const qSlim: string[] = [];
      const wStock = sc.buildWindow(qStock);
      const wSlim = sc.buildWindow(qSlim);

      const stockFn = loadCjsModule(STOCK_GET_SCREEN_ORIENTATION, {
        globals: { window: wStock },
      }) as OrientationFn;
      const slimFn = loadCjsModule(PHASER_SLIM_GET_SCREEN_ORIENTATION, {
        globals: { window: wSlim },
      }) as OrientationFn;

      const sOut = stockFn(sc.dims[0], sc.dims[1]);
      const lOut = slimFn(sc.dims[0], sc.dims[1]);

      expect(lOut, sc.label).toBe(sc.expected);
      expect(lOut, sc.label).toBe(sOut);
      expect(qSlim, sc.label).toEqual(qStock);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. device/Input differential parity
// ---------------------------------------------------------------------------

describe('2. phaser-slim-device-input.cjs vs stock device/Input.js', () => {
  interface DeviceInputShape {
    gamepads: boolean;
    mspointer: boolean;
    touch: boolean;
    wheelEvent: string | null;
  }

  function evalInputPair(
    globals: Record<string, unknown>,
    browser: { ie: boolean; firefox: boolean },
  ) {
    const browserOverride = { 'device/Browser.js': browser };
    const stock = loadCjsModule(STOCK_DEVICE_INPUT, {
      globals,
      overrides: browserOverride,
    }) as DeviceInputShape;
    const slim = loadCjsModule(PHASER_SLIM_DEVICE_INPUT, {
      globals,
      overrides: browserOverride,
    }) as DeviceInputShape;
    return { stock, slim };
  }

  it('preserves exact 4-key object shape, worker importScripts early-return, and decoupled safe globals', () => {
    // Web Worker: importScripts is a function; window/document/navigator do NOT exist!
    const workerGlobals: Record<string, unknown> = {
      importScripts: () => undefined,
    };
    const { stock: sWorker, slim: lWorker } = evalInputPair(workerGlobals, {
      ie: true,
      firefox: true,
    });
    expect(Object.keys(lWorker)).toEqual(['gamepads', 'mspointer', 'touch', 'wheelEvent']);
    expect(Object.keys(lWorker)).toEqual(Object.keys(sWorker));
    expect(lWorker).toEqual(sWorker);
    expect(lWorker).toEqual({
      gamepads: false,
      mspointer: false,
      touch: false,
      wheelEvent: null,
    });

    // SSR / Node without window, document, navigator: slim does not throw
    const slimSsr = loadCjsModule(PHASER_SLIM_DEVICE_INPUT, {
      globals: {},
      overrides: { 'device/Browser.js': { ie: false, firefox: false } },
    }) as DeviceInputShape;
    expect(slimSsr).toEqual({
      gamepads: false,
      mspointer: false,
      touch: false,
      wheelEvent: null,
    });

    // Partial DOM (window without document): slim still detects maxTouchPoints & wheelEvent
    const slimPartial = loadCjsModule(PHASER_SLIM_DEVICE_INPUT, {
      globals: {
        window: { onwheel: null },
        navigator: { maxTouchPoints: 2, getGamepads: () => [] },
      },
      overrides: { 'device/Browser.js': { ie: false, firefox: false } },
    }) as DeviceInputShape;
    expect(slimPartial).toEqual({
      gamepads: true,
      mspointer: false,
      touch: true,
      wheelEvent: 'wheel',
    });

    // Decoupled globals: navigator without window/document still probes gamepads/mspointer/touch
    const slimNavOnly = loadCjsModule(PHASER_SLIM_DEVICE_INPUT, {
      globals: {
        navigator: { maxTouchPoints: 1, pointerEnabled: true, getGamepads: () => [] },
        document: null,
      },
      overrides: { 'device/Browser.js': { ie: false, firefox: false } },
    }) as DeviceInputShape;
    expect(slimNavOnly).toEqual({
      gamepads: true,
      mspointer: true,
      touch: true,
      wheelEvent: null,
    });

    // Decoupled globals: document without window/navigator still probes ontouchstart
    const slimDocOnly = loadCjsModule(PHASER_SLIM_DEVICE_INPUT, {
      globals: {
        document: { documentElement: { ontouchstart: null } },
      },
      overrides: { 'device/Browser.js': { ie: false, firefox: false } },
    }) as DeviceInputShape;
    expect(slimDocOnly).toEqual({
      gamepads: false,
      mspointer: false,
      touch: true,
      wheelEvent: null,
    });
  });

  it('matches stock across touch, mspointer, gamepads, and wheelEvent priority matrix', () => {
    const cases: Array<{
      label: string;
      win: Record<string, unknown>;
      docElem: Record<string, unknown>;
      nav: Record<string, unknown>;
      browser: { ie: boolean; firefox: boolean };
      expected: DeviceInputShape;
    }> = [
      {
        label: 'minimal desktop (nothing supported)',
        win: {},
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'ontouchstart present with undefined value still sets touch=true',
        win: { onwheel: null },
        docElem: { ontouchstart: undefined },
        nav: { maxTouchPoints: 0 },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: true, wheelEvent: 'wheel' },
      },
      {
        label: 'maxTouchPoints edge values: 0.5 -> false, 1 -> true',
        win: {},
        docElem: {},
        nav: { maxTouchPoints: 0.5 },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'maxTouchPoints === 1 sets touch=true',
        win: {},
        docElem: {},
        nav: { maxTouchPoints: 1 },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: true, wheelEvent: null },
      },
      {
        label: 'maxTouchPoints NaN / null -> false',
        win: {},
        docElem: {},
        nav: { maxTouchPoints: Number.NaN },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'msPointerEnabled sets mspointer=true',
        win: {},
        docElem: {},
        nav: { msPointerEnabled: true },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: true, touch: false, wheelEvent: null },
      },
      {
        label: 'pointerEnabled sets mspointer=true',
        win: {},
        docElem: {},
        nav: { pointerEnabled: true },
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: true, touch: false, wheelEvent: null },
      },
      {
        label: 'getGamepads sets gamepads=true',
        win: {},
        docElem: {},
        nav: { getGamepads: () => [] },
        browser: { ie: false, firefox: false },
        expected: { gamepads: true, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'wheelEvent priority: onwheel beats onmousewheel & firefox MouseScrollEvent',
        win: { onwheel: null, onmousewheel: null, MouseScrollEvent: {} },
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: true },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: 'wheel' },
      },
      {
        label: 'wheelEvent priority: Browser.ie + WheelEvent beats onmousewheel',
        win: { WheelEvent: function () {}, onmousewheel: null },
        docElem: {},
        nav: {},
        browser: { ie: true, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: 'wheel' },
      },
      {
        label: 'WheelEvent without Browser.ie does NOT select wheel',
        win: { WheelEvent: function () {} },
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'wheelEvent priority: onmousewheel beats firefox MouseScrollEvent',
        win: { onmousewheel: null, MouseScrollEvent: {} },
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: true },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: 'mousewheel' },
      },
      {
        label: 'wheelEvent priority: Browser.firefox + MouseScrollEvent -> DOMMouseScroll',
        win: { MouseScrollEvent: {} },
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: true },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: 'DOMMouseScroll' },
      },
      {
        label: 'MouseScrollEvent without Browser.firefox -> null',
        win: { MouseScrollEvent: {} },
        docElem: {},
        nav: {},
        browser: { ie: false, firefox: false },
        expected: { gamepads: false, mspointer: false, touch: false, wheelEvent: null },
      },
      {
        label: 'all capabilities enabled together',
        win: { onwheel: null },
        docElem: { ontouchstart: null },
        nav: { maxTouchPoints: 5, pointerEnabled: true, getGamepads: () => [] },
        browser: { ie: false, firefox: false },
        expected: { gamepads: true, mspointer: true, touch: true, wheelEvent: 'wheel' },
      },
    ];

    for (const c of cases) {
      const globals = {
        window: c.win,
        document: { documentElement: c.docElem },
        navigator: c.nav,
      };
      const { stock, slim } = evalInputPair(globals, c.browser);
      expect(slim, c.label).toEqual(c.expected);
      expect(slim, c.label).toEqual(stock);
      expect(Object.keys(slim), c.label).toEqual(Object.keys(stock));
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Multi-frag & Multi-vert GLSL ES 1.00 validation + Multi/MobilePipeline parity
// ---------------------------------------------------------------------------

describe('3. phaser-slim-multi-frag.cjs & phaser-slim-multi-vert.cjs GLSL & pipeline parity', () => {
  const stockMultiFrag = loadCjsModule(STOCK_MULTI_FRAG) as string;
  const slimMultiFrag = loadCjsModule(PHASER_SLIM_MULTI_FRAG) as string;
  const stockMultiVert = loadCjsModule(STOCK_MULTI_VERT) as string;
  const slimMultiVert = loadCjsModule(PHASER_SLIM_MULTI_VERT) as string;
  const stockSingleFrag = loadCjsModule(STOCK_SINGLE_FRAG) as string;
  const slimSingleVertExpected = loadCjsModule(STOCK_SINGLE_VERT) as string;

  const stockUtils = loadCjsModule(STOCK_WEBGL_UTILS) as {
    parseFragmentShaderMaxTextures(src: string, maxTextures: number): string;
  };
  const slimUtils = loadCjsModule(PHASER_SLIM_WEBGL_UTILS) as {
    parseFragmentShaderMaxTextures(src: string, maxTextures: number): string;
  };

  it('preserves exact GLSL ES 1.00 preprocessor lines, SHADER_NAME header, placeholders, and token-for-token parity', () => {
    expect(typeof slimMultiFrag).toBe('string');
    expect(typeof slimMultiVert).toBe('string');
    expect(slimMultiFrag.length).toBeLessThan(stockMultiFrag.length);
    expect(slimMultiVert.length).toBeLessThan(stockMultiVert.length);

    // Line 0 exact `#define SHADER_NAME ...` contract used by WebGLPipeline.setShadersFromConfig()
    expect(slimMultiFrag.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_MULTI_FS');
    expect(slimMultiFrag.split('\n')[0]!.trim().slice(20)).toBe('PHASER_MULTI_FS');
    expect(slimMultiVert.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_MULTI_VS');
    expect(slimMultiVert.split('\n')[0]!.trim().slice(20)).toBe('PHASER_MULTI_VS');

    // Every #define/#ifdef/#else/#endif is cleanly newline-terminated at column 0
    assertValidGlslPreprocessorLines(slimMultiFrag);
    assertValidGlslPreprocessorLines(slimMultiVert);
    assertBalancedDelimiters(slimMultiFrag);
    assertBalancedDelimiters(slimMultiVert);

    // Required placeholders, uniforms, attributes, varyings, and math
    expect(slimMultiFrag).toContain('uniform sampler2D uMainSampler[%count%];');
    expect(slimMultiFrag).toContain('%forloop%');
    expect(slimMultiFrag).toContain('outTintEffect==1.0');
    expect(slimMultiFrag).toContain('outTintEffect==2.0');
    expect(slimMultiFrag).toContain('outTint.bgr*outTint.a');
    expect(slimMultiVert).toContain('uProjectionMatrix*vec4(inPosition,1.0,1.0)');

    // 100% token-for-token GLSL parity vs stock shaders
    expect(tokenizeGlsl(slimMultiFrag)).toEqual(tokenizeGlsl(stockMultiFrag));
    expect(tokenizeGlsl(slimMultiVert)).toEqual(tokenizeGlsl(stockMultiVert));
  });

  it('produces token-identical parsed Multi-frag GLSL across maxTextures = 1, 2, 4, 8, 16', () => {
    for (const maxTex of [1, 2, 4, 8, 16]) {
      const stockParsed = stockUtils.parseFragmentShaderMaxTextures(stockMultiFrag, maxTex);
      const slimParsed = slimUtils.parseFragmentShaderMaxTextures(slimMultiFrag, maxTex);

      expect(slimParsed).not.toContain('%count%');
      expect(slimParsed).not.toContain('%forloop%');
      expect(slimParsed).toContain(`uniform sampler2D uMainSampler[${maxTex}];`);
      assertValidGlslPreprocessorLines(slimParsed);
      assertBalancedDelimiters(slimParsed);
      expect(tokenizeGlsl(slimParsed)).toEqual(tokenizeGlsl(stockParsed));
    }
  });

  it('derives valid token-exact PHASER_SINGLE_FS and PHASER_SINGLE_VS when SlimMobilePipeline loads slim Multi shaders', () => {
    const slimPathOverrides: Record<string, string> = {
      'renderer/webgl/shaders/Multi-frag.js': PHASER_SLIM_MULTI_FRAG,
      'renderer/webgl/shaders/Multi-vert.js': PHASER_SLIM_MULTI_VERT,
      'renderer/webgl/pipelines/MultiPipeline.js': PHASER_SLIM_MULTI_PIPELINE,
      'renderer/webgl/pipelines/MobilePipeline.js': PHASER_SLIM_MOBILE_PIPELINE,
      'renderer/webgl/WebGLPipeline.js': PHASER_SLIM_WEBGL_PIPELINE,
      'renderer/webgl/WebGLShader.js': PHASER_SLIM_WEBGL_SHADER,
      'renderer/webgl/Utils.js': PHASER_SLIM_WEBGL_UTILS,
      'gameobjects/components/TransformMatrix.js': PHASER_SLIM_TRANSFORM_MATRIX,
      'geom/polygon/Earcut.js': PHASER_SLIM_EARCUT,
      'math/Matrix4.js': PHASER_SLIM_MATRIX4,
    };

    interface PipelineInstance {
      boot(): void;
      destroy(): void;
      setShadersFromConfig(cfg: Record<string, unknown>): void;
      currentShader?: { name: string; vertSrc: string; fragSrc: string };
    }

    const cache = new Map<string, unknown>();
    const SlimMultiPipeline = loadCjsModule(
      PHASER_SLIM_MULTI_PIPELINE,
      { pathOverrides: slimPathOverrides },
      cache,
    ) as new (cfg: Record<string, unknown>) => PipelineInstance;
    const SlimMobilePipeline = loadCjsModule(
      PHASER_SLIM_MOBILE_PIPELINE,
      { pathOverrides: slimPathOverrides },
      cache,
    ) as new (cfg: Record<string, unknown>) => PipelineInstance;

    const makeFakeGame = (maxTextures: number) => ({
      renderer: {
        width: 960,
        height: 540,
        projectionWidth: 960,
        projectionHeight: 540,
        maxTextures,
        textureIndexes: Array.from({ length: maxTextures }, (_, i) => i),
        config: { batchSize: 8 },
        gl: {
          TRIANGLES: 4,
          ARRAY_BUFFER: 0x8892,
          STATIC_DRAW: 0x88e4,
          DYNAMIC_DRAW: 0x88e8,
          ACTIVE_UNIFORMS: 0x8b86,
          getProgramParameter: () => 0,
          bindBuffer() {},
          enableVertexAttribArray() {},
          disableVertexAttribArray() {},
          vertexAttribPointer() {},
          bufferData() {},
          uniform1i() {},
          uniform1iv() {},
          uniform2f() {},
          uniformMatrix4fv() {},
        },
        pipelines: {},
        createVertexBuffer: () => ({ webGLBuffer: {}, destroy() {} }),
        createProgram: () => ({ webGLProgram: {} }),
        createAttribLocation: () => ({ webGLAttribLocation: 0 }),
        deleteAttribLocation() {},
        createUniformLocation: () => ({ webGLUniformLocation: {} }),
        deleteUniformLocation() {},
        deleteBuffer() {},
        deleteProgram() {},
        setProgram() {},
        on() {},
        off() {},
      },
    });

    // MultiPipeline with slim shaders (boot creates 'default' shader; shaders[] parses SHADER_NAME)
    const multiCfg: Record<string, unknown> = { game: makeFakeGame(8) };
    const mp = new SlimMultiPipeline(multiCfg);
    mp.boot();
    const multiFrag = String(multiCfg['fragShader']);
    const multiVert = String(multiCfg['vertShader']);
    expect(multiFrag.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_MULTI_FS');
    expect(multiVert.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_MULTI_VS');
    expect(multiFrag).not.toContain('%count%');
    expect(multiFrag).not.toContain('%forloop%');
    expect(mp.currentShader?.name).toBe('default');
    expect(mp.currentShader?.fragSrc).toBe(multiFrag);
    expect(mp.currentShader?.vertSrc).toBe(multiVert);
    mp.setShadersFromConfig({ ...multiCfg, shaders: [multiFrag] });
    expect(mp.currentShader?.name).toBe('PHASER_MULTI_FS');
    assertValidGlslPreprocessorLines(multiFrag);
    assertValidGlslPreprocessorLines(multiVert);
    expect(tokenizeGlsl(multiFrag)).toEqual(
      tokenizeGlsl(stockUtils.parseFragmentShaderMaxTextures(stockMultiFrag, 8)),
    );
    expect(tokenizeGlsl(multiVert)).toEqual(tokenizeGlsl(stockMultiVert));
    mp.destroy();

    // MobilePipeline deriving Single shaders from slim Multi shaders
    const mobileCfg: Record<string, unknown> = { game: makeFakeGame(8) };
    const mob = new SlimMobilePipeline(mobileCfg);
    mob.boot();
    const singleFrag = String(mobileCfg['fragShader']);
    const singleVert = String(mobileCfg['vertShader']);
    expect(singleFrag.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_SINGLE_FS');
    expect(singleVert.split('\n')[0]!.trim()).toBe('#define SHADER_NAME PHASER_SINGLE_VS');
    expect(mob.currentShader?.name).toBe('default');
    expect(mob.currentShader?.fragSrc).toBe(singleFrag);
    expect(mob.currentShader?.vertSrc).toBe(singleVert);
    mob.setShadersFromConfig({ ...mobileCfg, shaders: [singleFrag] });
    expect(mob.currentShader?.name).toBe('PHASER_SINGLE_FS');
    expect(singleFrag).not.toContain('MULTI_');
    expect(singleFrag).not.toContain('%count%');
    expect(singleFrag).not.toContain('%forloop%');
    expect(singleFrag).not.toContain('outTexId');
    expect(singleVert).not.toContain('MULTI_');
    expect(singleVert).not.toContain('outTexId');
    assertValidGlslPreprocessorLines(singleFrag);
    assertValidGlslPreprocessorLines(singleVert);
    assertBalancedDelimiters(singleFrag);
    assertBalancedDelimiters(singleVert);
    expect(tokenizeGlsl(singleFrag)).toEqual(tokenizeGlsl(stockSingleFrag));
    expect(tokenizeGlsl(singleVert)).toEqual(tokenizeGlsl(slimSingleVertExpected));
    mob.destroy();
  });
});

// ---------------------------------------------------------------------------
// 4. Graphics & Text direct renderer wiring (GraphicsRender / TextRender dropped)
// ---------------------------------------------------------------------------

describe('4. phaser-slim-graphics.cjs & phaser-slim-text.cjs direct renderWebGL / renderCanvas wiring', () => {
  const domStubGlobals: Record<string, unknown> = {
    WEBGL_RENDERER: true,
    CANVAS_RENDERER: true,
    window: {},
    document: {
      documentElement: {},
      createElement: () => ({
        getContext: () => ({
          fillRect() {},
          getImageData: () => null,
          putImageData() {},
        }),
      }),
    },
    navigator: { userAgent: '' },
    Image: function FakeImage() {},
  };

  it('wires Graphics.prototype.renderWebGL/renderCanvas directly without requiring GraphicsRender.js', () => {
    const requiredPaths: string[] = [];
    const slimWebGL = loadCjsModule(PHASER_SLIM_GRAPHICS_WEBGL_RENDERER) as (...a: unknown[]) => void;
    const slimCanvas = loadCjsModule(PHASER_SLIM_GRAPHICS_CANVAS_RENDERER) as (...a: unknown[]) => void;

    const SlimGraphics = loadCjsModule(PHASER_SLIM_GRAPHICS, {
      globals: domStubGlobals,
      overrides: {
        'gameobjects/graphics/GraphicsWebGLRenderer.js': slimWebGL,
        'gameobjects/graphics/GraphicsCanvasRenderer.js': slimCanvas,
      },
      onRequire(_spec, resolvedPath) {
        if (resolvedPath.endsWith('GraphicsRender.js')) {
          throw new Error('phaser-slim-graphics.cjs must NOT require GraphicsRender.js');
        }
        requiredPaths.push(resolvedPath);
      },
    }) as { prototype: Record<string, unknown> };

    expect(requiredPaths.some((p) => p.endsWith('GraphicsRender.js'))).toBe(false);
    expect(SlimGraphics.prototype['renderWebGL']).toBe(slimWebGL);
    expect(SlimGraphics.prototype['renderCanvas']).toBe(slimCanvas);

    // Property descriptors match stock Graphics.prototype (writable, enumerable, configurable)
    const StockGraphics = loadCjsModule(STOCK_GRAPHICS, {
      globals: domStubGlobals,
    }) as { prototype: Record<string, unknown> };

    for (const key of ['renderWebGL', 'renderCanvas'] as const) {
      const sDesc = Object.getOwnPropertyDescriptor(StockGraphics.prototype, key)!;
      const lDesc = Object.getOwnPropertyDescriptor(SlimGraphics.prototype, key)!;
      expect(lDesc.writable).toBe(sDesc.writable);
      expect(lDesc.enumerable).toBe(sDesc.enumerable);
      expect(lDesc.configurable).toBe(sDesc.configurable);
      expect(lDesc.writable).toBe(true);
      expect(lDesc.enumerable).toBe(true);
      expect(lDesc.configurable).toBe(true);
    }
  });

  it('wires Text.prototype.renderWebGL/renderCanvas directly without requiring TextRender.js', () => {
    const requiredPaths: string[] = [];
    const slimWebGL = loadCjsModule(PHASER_SLIM_TEXT_WEBGL_RENDERER) as (...a: unknown[]) => void;
    const stockCanvas = loadCjsModule(STOCK_TEXT_CANVAS_RENDERER) as (...a: unknown[]) => void;

    const SlimText = loadCjsModule(PHASER_SLIM_TEXT, {
      globals: domStubGlobals,
      overrides: {
        'gameobjects/text/TextWebGLRenderer.js': slimWebGL,
        'gameobjects/text/TextCanvasRenderer.js': stockCanvas,
      },
      onRequire(_spec, resolvedPath) {
        if (resolvedPath.endsWith('TextRender.js')) {
          throw new Error('phaser-slim-text.cjs must NOT require TextRender.js');
        }
        requiredPaths.push(resolvedPath);
      },
    }) as { prototype: Record<string, unknown> };

    expect(requiredPaths.some((p) => p.endsWith('TextRender.js'))).toBe(false);
    expect(SlimText.prototype['renderWebGL']).toBe(slimWebGL);
    expect(SlimText.prototype['renderCanvas']).toBe(stockCanvas);

    const StockText = loadCjsModule(STOCK_TEXT, {
      globals: domStubGlobals,
    }) as { prototype: Record<string, unknown> };

    for (const key of ['renderWebGL', 'renderCanvas'] as const) {
      const sDesc = Object.getOwnPropertyDescriptor(StockText.prototype, key)!;
      const lDesc = Object.getOwnPropertyDescriptor(SlimText.prototype, key)!;
      expect(lDesc.writable).toBe(sDesc.writable);
      expect(lDesc.enumerable).toBe(sDesc.enumerable);
      expect(lDesc.configurable).toBe(sDesc.configurable);
      expect(lDesc.writable).toBe(true);
      expect(lDesc.enumerable).toBe(true);
      expect(lDesc.configurable).toBe(true);
    }

    // Smoke-check live renderCanvas invocation via Text.prototype.renderCanvas
    const rendered: unknown[] = [];
    const batched: unknown[] = [];
    const fakeSrc = { width: 40, height: 16, frame: { id: 'f1' } };
    const fakeCam = { addToRenderList: (s: unknown) => rendered.push(s) };
    const fakeRenderer = { batchSprite: (...a: unknown[]) => batched.push(a) };
    (SlimText.prototype['renderCanvas'] as (...a: unknown[]) => void)(
      fakeRenderer,
      fakeSrc,
      fakeCam,
      undefined,
    );
    expect(rendered).toEqual([fakeSrc]);
    expect(batched).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// 5. Vite slim-vs-full wiring, real Vite tree-shake verification & hygiene
// ---------------------------------------------------------------------------

describe('5. Vite slim-vs-full wiring, GraphicsRender/TextRender tree-shaking, and static hygiene', () => {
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

  it('intercepts all 4 new slim targets in build + optimizeDeps, leaves full mode untouched, and passes hygiene', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const rootPosix = norm(CONFIG_ROOT);

    const targets = [
      {
        constPath: PHASER_SLIM_GET_SCREEN_ORIENTATION,
        bare: 'phaser/src/dom/GetScreenOrientation.js',
        noExt: 'phaser/src/dom/GetScreenOrientation',
        rel: '../dom/GetScreenOrientation',
        importer: `${rootPosix}/node_modules/phaser/src/scale/ScaleManager.js`,
      },
      {
        constPath: PHASER_SLIM_DEVICE_INPUT,
        bare: 'phaser/src/device/Input.js',
        noExt: 'phaser/src/device/Input',
        rel: './Input',
        importer: `${rootPosix}/node_modules/phaser/src/device/index.js`,
      },
      {
        constPath: PHASER_SLIM_MULTI_FRAG,
        bare: 'phaser/src/renderer/webgl/shaders/Multi-frag.js',
        noExt: 'phaser/src/renderer/webgl/shaders/Multi-frag',
        rel: '../shaders/Multi-frag',
        importer: `${rootPosix}/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js`,
      },
      {
        constPath: PHASER_SLIM_MULTI_VERT,
        bare: 'phaser/src/renderer/webgl/shaders/Multi-vert.js',
        noExt: 'phaser/src/renderer/webgl/shaders/Multi-vert',
        rel: '../shaders/Multi-vert',
        importer: `${rootPosix}/node_modules/phaser/src/renderer/webgl/pipelines/MultiPipeline.js`,
      },
    ];

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const buildPlugin = (slimCfg.plugins ?? []).find(
      (p): p is Plugin =>
        Boolean(p && typeof p === 'object' && !Array.isArray(p) && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
    );
    expect(buildPlugin).toBeDefined();

    const optPlugins =
      (slimCfg.optimizeDeps as { rolldownOptions?: { plugins?: Plugin[] } } | undefined)
        ?.rolldownOptions?.plugins ?? [];
    const devPlugin = optPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(devPlugin).toBeDefined();

    const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    for (const plugin of [buildPlugin!, devPlugin!, directPlugin]) {
      for (const t of targets) {
        const expected = norm(t.constPath);
        expect(await resolveWithPlugin(plugin, t.bare)).toBe(expected);
        expect(await resolveWithPlugin(plugin, t.noExt)).toBe(expected);
        expect(await resolveWithPlugin(plugin, t.rel, t.importer)).toBe(expected);
        expect(await resolveWithPlugin(plugin, `${rootPosix}/node_modules/${t.bare}`)).toBe(
          expected,
        );
      }
    }

    // Full mode remains untouched
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    expect(
      (fullCfg.plugins ?? []).some((p) =>
        Boolean(p && typeof p === 'object' && !Array.isArray(p) && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
      ),
    ).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();

    // Static hygiene across all 6 slim modules touched by this batch
    const localPathPattern = new RegExp('(?:^|[^A-Za-z])[A-Za-z]:[\\\\/](?:Users|learn' + '-data)', 'i');
    for (const filePath of [
      PHASER_SLIM_GET_SCREEN_ORIENTATION,
      PHASER_SLIM_DEVICE_INPUT,
      PHASER_SLIM_MULTI_FRAG,
      PHASER_SLIM_MULTI_VERT,
      PHASER_SLIM_GRAPHICS,
      PHASER_SLIM_TEXT,
      PHASER_SLIM_MOBILE_PIPELINE,
    ]) {
      expect(existsSync(filePath), filePath).toBe(true);
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
      expect(src).not.toMatch(localPathPattern);
    }
  });

  it('bundles phaser-slim.js via Vite with all 4 slim modules active and GraphicsRender/TextRender/ORIENTATION_CONST 100% tree-shaken out', async () => {
    const loadedIds: string[] = [];
    const loadSpy: Plugin = {
      name: 'phaser-slim-tree-shake-spy',
      load(id) {
        loadedIds.push(id.replace(/\\/g, '/'));
        return null;
      },
    };

    const built = await viteBuild({
      configFile: false,
      logLevel: 'silent',
      define: { ...PHASER_SLIM_DEFINES },
      plugins: [createPhaserSlimInternalsPlugin(CONFIG_ROOT), loadSpy],
      build: {
        write: false,
        minify: true,
        target: 'es2022',
        lib: {
          entry: resolve(CONFIG_ROOT, 'tools/release/phaser-slim.js'),
          formats: ['es'],
        },
      },
    });

    const out = Array.isArray(built) ? built[0] : built;
    const code = (out as { output: Array<{ code?: string }> }).output[0]?.code ?? '';
    expect(code.length).toBeGreaterThan(100_000);

    // Tree-shake confirmations: GraphicsRender.js, TextRender.js, Single-frag.js, Single-vert.js, ORIENTATION_CONST.js NEVER loaded
    expect(loadedIds.some((id) => id.endsWith('/gameobjects/graphics/GraphicsRender.js'))).toBe(
      false,
    );
    expect(loadedIds.some((id) => id.endsWith('/gameobjects/text/TextRender.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/shaders/Single-frag.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/shaders/Single-vert.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/scale/const/ORIENTATION_CONST.js'))).toBe(false);

    // Stock replaced modules NEVER loaded
    expect(loadedIds.some((id) => id.endsWith('/dom/GetScreenOrientation.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/device/Input.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/shaders/Multi-frag.js'))).toBe(false);
    expect(loadedIds.some((id) => id.endsWith('/shaders/Multi-vert.js'))).toBe(false);

    // Slim replacements ARE loaded
    expect(loadedIds.some((id) => id.endsWith('/phaser-slim-get-screen-orientation.cjs'))).toBe(
      true,
    );
    expect(loadedIds.some((id) => id.endsWith('/phaser-slim-device-input.cjs'))).toBe(true);
    expect(loadedIds.some((id) => id.endsWith('/phaser-slim-multi-frag.cjs'))).toBe(true);
    expect(loadedIds.some((id) => id.endsWith('/phaser-slim-multi-vert.cjs'))).toBe(true);
  });
});
