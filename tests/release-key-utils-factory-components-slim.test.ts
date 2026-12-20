import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_FRAME,
  PHASER_SLIM_GAME_OBJECT_FACTORY,
  PHASER_SLIM_KEY,
  PHASER_SLIM_PIPELINE_COMPONENT,
  PHASER_SLIM_TEXTURE_CROP,
  PHASER_SLIM_WEBGL_UTILS,
  createAshtideViteConfig,
  createPhaserSlimInternalsPlugin,
} from '../vite.config.ts';

interface EmitterEntry {
  fn: (...args: unknown[]) => void;
  ctx: unknown;
  once: boolean;
}

class MiniEmitter {
  readonly listeners = new Map<string, EmitterEntry[]>();
  readonly emitted: Array<{ event: string; args: unknown[] }> = [];
  readonly offCalls: Array<{ ev: string; fn?: unknown; ctx?: unknown }> = [];

  on(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): this {
    const list = this.listeners.get(ev) ?? [];
    list.push({ fn, ctx, once: false });
    this.listeners.set(ev, list);
    return this;
  }

  once(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): this {
    const list = this.listeners.get(ev) ?? [];
    list.push({ fn, ctx, once: true });
    this.listeners.set(ev, list);
    return this;
  }

  off(ev: string, fn?: (...args: unknown[]) => void, ctx?: unknown): this {
    this.offCalls.push({ ev, fn, ctx });
    if (!fn) {
      this.listeners.delete(ev);
      return this;
    }
    const list = this.listeners.get(ev);
    if (!list) return this;
    const kept = list.filter(
      (entry) => entry.fn !== fn || (ctx !== undefined && entry.ctx !== ctx),
    );
    if (kept.length === 0) {
      this.listeners.delete(ev);
    } else {
      this.listeners.set(ev, kept);
    }
    return this;
  }

  emit(ev: string, ...args: unknown[]): boolean {
    this.emitted.push({ event: ev, args });
    const list = this.listeners.get(ev);
    if (!list || list.length === 0) return false;
    const snapshot = list.slice();
    const remaining = list.filter((entry) => !entry.once);
    if (remaining.length === 0) {
      this.listeners.delete(ev);
    } else {
      this.listeners.set(ev, remaining);
    }
    for (const entry of snapshot) {
      entry.fn.apply(entry.ctx, args);
    }
    return true;
  }

  removeAllListeners(ev?: string): this {
    if (ev === undefined) this.listeners.clear();
    else this.listeners.delete(ev);
    return this;
  }

  listenerCount(ev: string): number {
    return this.listeners.get(ev)?.length ?? 0;
  }

  totalListenerCount(): number {
    let total = 0;
    for (const list of this.listeners.values()) total += list.length;
    return total;
  }
}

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
    Float32Array,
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

const STOCK_KEY = resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/keyboard/keys/Key.js');
const STOCK_WEBGL_UTILS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/webgl/Utils.js');
const STOCK_GAME_OBJECT_FACTORY = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/GameObjectFactory.js',
);
const STOCK_PIPELINE_COMPONENT = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/Pipeline.js',
);
const STOCK_TEXTURE_CROP = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/TextureCrop.js',
);
const STOCK_CROP = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/components/Crop.js',
);
const STOCK_MULTI_FRAG = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/renderer/webgl/shaders/Multi-frag.js',
);
const SCENE_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/events/index.js'),
) as {
  BOOT: string;
  START: string;
  SHUTDOWN: string;
  DESTROY: string;
};
const KB_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/keyboard/events/index.js'),
) as {
  DOWN: string;
  UP: string;
};

interface KeyLike {
  plugin: unknown;
  keyCode: number;
  originalEvent: unknown;
  enabled: boolean;
  isDown: boolean;
  isUp: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  location: number;
  timeDown: number;
  duration: number;
  timeUp: number;
  emitOnRepeat: boolean;
  repeats: number;
  _justDown: boolean;
  _justUp: boolean;
  _tick: number;
  setEmitOnRepeat(value: boolean): KeyLike;
  onDown(event: Record<string, unknown>): void;
  onUp(event: Record<string, unknown>): void;
  reset(): KeyLike;
  getDuration(): number;
  destroy(): void;
  on(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): KeyLike;
  listenerCount(ev: string): number;
  removeAllListeners(): KeyLike;
}

type KeyCtor = new (plugin: unknown, keyCode: number) => KeyLike;

function snapshotKeyState(k: KeyLike) {
  return {
    keyCode: k.keyCode,
    originalEvent: k.originalEvent,
    enabled: k.enabled,
    isDown: k.isDown,
    isUp: k.isUp,
    altKey: k.altKey,
    ctrlKey: k.ctrlKey,
    shiftKey: k.shiftKey,
    metaKey: k.metaKey,
    location: k.location,
    timeDown: k.timeDown,
    duration: k.duration,
    timeUp: k.timeUp,
    emitOnRepeat: k.emitOnRepeat,
    repeats: k.repeats,
    _justDown: k._justDown,
    _justUp: k._justUp,
    _tick: k._tick,
  };
}

describe('Slim Input.Keyboard.Key differential parity & teardown/null-plugin fixes', () => {
  it('matches stock Key state transitions, repeat emission, disabled handling, reset, and getDuration across full lifecycle', () => {
    const StockKey = loadCjsModule(STOCK_KEY) as KeyCtor;
    const SlimKey = loadCjsModule(PHASER_SLIM_KEY, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as KeyCtor;

    const loop = { time: 100 };
    const plugin = { game: { loop } };
    const stock = new StockKey(plugin, 65);
    const slim = new SlimKey(plugin, 65);

    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slim.plugin).toBe(plugin);
    expect(slim.getDuration()).toBe(0);
    expect(stock.getDuration()).toBe(0);

    const stockEvents: Array<{ type: string; sameKey: boolean; ev: unknown }> = [];
    const slimEvents: Array<{ type: string; sameKey: boolean; ev: unknown }> = [];
    stock.on(KB_EVENTS.DOWN, (k, ev) => stockEvents.push({ type: 'down', sameKey: k === stock, ev }));
    stock.on(KB_EVENTS.UP, (k, ev) => stockEvents.push({ type: 'up', sameKey: k === stock, ev }));
    slim.on(KB_EVENTS.DOWN, (k, ev) => slimEvents.push({ type: 'down', sameKey: k === slim, ev }));
    slim.on(KB_EVENTS.UP, (k, ev) => slimEvents.push({ type: 'up', sameKey: k === slim, ev }));

    // 1. Initial keyDown
    const down1 = {
      altKey: true,
      ctrlKey: false,
      shiftKey: true,
      metaKey: false,
      location: 1,
      timeStamp: 120,
    };
    stock.onDown(down1);
    slim.onDown(down1);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slimEvents).toEqual(stockEvents);

    // 2. Duration while held
    loop.time = 275;
    expect(slim.getDuration()).toBe(155);
    expect(slim.getDuration()).toBe(stock.getDuration());

    // 3. Repeat while emitOnRepeat === false (updates modifiers & repeats, does NOT emit)
    const down2 = {
      altKey: false,
      ctrlKey: true,
      shiftKey: false,
      metaKey: true,
      location: 2,
      timeStamp: 300,
    };
    stock.onDown(down2);
    slim.onDown(down2);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slimEvents).toEqual(stockEvents);
    expect(slimEvents.length).toBe(1);

    // 4. Repeat while emitOnRepeat === true (emits DOWN again without resetting timeDown)
    expect(slim.setEmitOnRepeat(true)).toBe(slim);
    expect(stock.setEmitOnRepeat(true)).toBe(stock);
    const down3 = {
      altKey: false,
      ctrlKey: true,
      shiftKey: true,
      metaKey: true,
      location: 3,
      timeStamp: 340,
    };
    stock.onDown(down3);
    slim.onDown(down3);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slimEvents).toEqual(stockEvents);
    expect(slimEvents.length).toBe(2);

    // 5. KeyUp
    const up1 = { timeStamp: 500 };
    stock.onUp(up1);
    slim.onUp(up1);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slimEvents).toEqual(stockEvents);
    expect(slim.duration).toBe(380);
    expect(slim.getDuration()).toBe(0);

    // 6. Disabled key: updates originalEvent, ignores state changes & events
    stock.enabled = false;
    slim.enabled = false;
    const disabledDown = {
      altKey: true,
      ctrlKey: true,
      shiftKey: true,
      metaKey: true,
      location: 0,
      timeStamp: 600,
    };
    const disabledUp = { timeStamp: 650 };
    stock.onDown(disabledDown);
    slim.onDown(disabledDown);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    stock.onUp(disabledUp);
    slim.onUp(disabledUp);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slimEvents).toEqual(stockEvents);

    // 7. reset() preserves enabled, originalEvent, location, emitOnRepeat, keyCode, plugin
    stock.enabled = true;
    slim.enabled = true;
    stock.onDown(down1);
    slim.onDown(down1);
    stock._tick = 7;
    slim._tick = 7;
    expect(slim.reset()).toBe(slim);
    expect(stock.reset()).toBe(stock);
    expect(snapshotKeyState(slim)).toEqual(snapshotKeyState(stock));
    expect(slim.enabled).toBe(true);
    expect(slim.emitOnRepeat).toBe(true);
    expect(slim.originalEvent).toBe(down1);
    expect(slim.location).toBe(1);
  });

  it('fixes stock getDuration() crash on detached/destroyed held keys and guarantees idempotent leak-free destroy()', () => {
    const StockKey = loadCjsModule(STOCK_KEY) as KeyCtor;
    const SlimKey = loadCjsModule(PHASER_SLIM_KEY, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as KeyCtor;

    const plugin = { game: { loop: { time: 400 } } };
    const stock = new StockKey(plugin, 32);
    const slim = new SlimKey(plugin, 32);
    const ev = { altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, location: 0, timeStamp: 100 };

    stock.onDown(ev);
    slim.onDown(ev);

    // Simulate KeyboardPlugin.removeKey(key, false) setting plugin = null while key is held
    stock.plugin = null;
    slim.plugin = null;
    expectVmError(() => stock.getDuration(), 'TypeError');
    expect(slim.getDuration()).toBe(0);

    // Also guard partial plugin teardown (plugin.game === null)
    slim.plugin = { game: null };
    expect(slim.getDuration()).toBe(0);

    // Idempotent destroy() clears originalEvent, plugin, and all listeners
    slim.plugin = plugin;
    slim.on(KB_EVENTS.DOWN, () => undefined);
    slim.on(KB_EVENTS.UP, () => undefined);
    expect(slim.listenerCount(KB_EVENTS.DOWN)).toBe(1);
    slim.destroy();
    expect(slim.originalEvent).toBeNull();
    expect(slim.plugin).toBeNull();
    expect(slim.listenerCount(KB_EVENTS.DOWN)).toBe(0);
    expect(slim.listenerCount(KB_EVENTS.UP)).toBe(0);
    expect(slim.getDuration()).toBe(0);
    expect(() => slim.destroy()).not.toThrow();

    // Even if removeAllListeners throws, originalEvent & plugin are already nulled
    const slim2 = new SlimKey(plugin, 32);
    slim2.onDown(ev);
    slim2.removeAllListeners = () => {
      throw new Error('listener-boom');
    };
    expect(() => slim2.destroy()).toThrow('listener-boom');
    expect(slim2.originalEvent).toBeNull();
    expect(slim2.plugin).toBeNull();
  });
});

interface WebGLUtilsApi {
  getTintFromFloats(r: number, g: number, b: number, a: number): number;
  getTintAppendFloatAlpha(rgb: number, a: number): number;
  getTintAppendFloatAlphaAndSwap(rgb: number, a: number): number;
  getFloatsFromUintRGB(rgb: number): number[];
  checkShaderMax(gl: { MAX_TEXTURE_IMAGE_UNITS: number; getParameter(p: number): number }, maxTextures?: number): number;
  parseFragmentShaderMaxTextures(src: unknown, maxTextures: number): string;
  setGlowQuality(shader: string, game: unknown, quality?: number, distance?: number): string;
}

describe('Slim Renderer.WebGL.Utils differential parity & fail-loud pruned export', () => {
  it('matches stock bit-packing, RGB unpacking, checkShaderMax, and parseFragmentShaderMaxTextures identically', () => {
    const stock = loadCjsModule(STOCK_WEBGL_UTILS) as WebGLUtilsApi;
    const slim = loadCjsModule(PHASER_SLIM_WEBGL_UTILS) as WebGLUtilsApi;

    // 1. getTintFromFloats across normal, boundary, negative, overflow, and non-finite inputs
    const floatInputs: Array<[number, number, number, number]> = [
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      [0.5, 0.25, 0.75, 0.125],
      [1 / 255, 128 / 255, 254 / 255, 0.999],
      [-0.5, 1.5, 2.25, -0.1],
      [NaN, Infinity, -Infinity, 0.5],
      [0.2, 0.4, 0.6, NaN],
      [0.2, 0.4, 0.6, 2.0],
    ];
    for (const [r, g, b, a] of floatInputs) {
      expect(slim.getTintFromFloats(r, g, b, a)).toBe(stock.getTintFromFloats(r, g, b, a));
    }

    // 2. getTintAppendFloatAlpha & getTintAppendFloatAlphaAndSwap & getFloatsFromUintRGB
    const rgbs = [0x000000, 0xffffff, 0xff0000, 0x00ff00, 0x0000ff, 0x123456, 0xabcdef, 0xff123456, -1];
    const alphas = [0, 0.001, 0.25, 0.5, 0.75, 1, -0.2, 1.8, NaN, Infinity];
    for (const rgb of rgbs) {
      expect(slim.getFloatsFromUintRGB(rgb)).toEqual(stock.getFloatsFromUintRGB(rgb));
      for (const a of alphas) {
        expect(slim.getTintAppendFloatAlpha(rgb, a)).toBe(stock.getTintAppendFloatAlpha(rgb, a));
        expect(slim.getTintAppendFloatAlphaAndSwap(rgb, a)).toBe(
          stock.getTintAppendFloatAlphaAndSwap(rgb, a),
        );
      }
    }

    // 3. checkShaderMax across GPU caps and config overrides
    for (const gpuUnits of [1, 4, 8, 16, 32]) {
      const gl = {
        MAX_TEXTURE_IMAGE_UNITS: 0x8872,
        getParameter: (param: number) => (param === 0x8872 ? gpuUnits : 0),
      };
      for (const cfgMax of [undefined, 0, -1, 1, 4, 12, 16, 32]) {
        expect(slim.checkShaderMax(gl, cfgMax)).toBe(stock.checkShaderMax(gl, cfgMax));
      }
    }

    // 4. parseFragmentShaderMaxTextures including real stock Multi-frag.js shader
    const multiFrag = loadCjsModule(STOCK_MULTI_FRAG) as string;
    const templates = [
      '',
      null,
      undefined,
      'uniform sampler2D uMainSampler[%count%];\nvoid main() {\n%forloop%\n}',
      '// %COUNT% slots\n%FORLOOP%\n// count=%count%',
      multiFrag,
    ];
    for (const tpl of templates) {
      for (const maxTex of [0, 1, 2, 4, 8, 16]) {
        expect(slim.parseFragmentShaderMaxTextures(tpl, maxTex)).toBe(
          stock.parseFragmentShaderMaxTextures(tpl, maxTex),
        );
      }
    }

    // 5. Dead export setGlowQuality fails loud with actionable diagnostic
    expect(() => slim.setGlowQuality('shader', { config: { glowFXQuality: 0.1, glowFXDistance: 10 } })).toThrow(
      /\[Ashtide Phaser Slim\] Renderer\.WebGL\.Utils\.setGlowQuality.*ASHTIDE_PHASER_MODE=slim.*ASHTIDE_PHASER_MODE=full/,
    );
  });
});

interface FactoryInstance {
  scene: unknown;
  systems: unknown;
  events: MiniEmitter | null;
  displayList: { added: unknown[]; add(c: unknown): unknown } | null;
  updateList: { added: unknown[]; add(c: unknown): unknown } | null;
  boot(): void;
  start(): void;
  existing<T>(child: T): T;
  shutdown(): void;
  destroy(): void;
  [k: string]: unknown;
}

interface FactoryStatic {
  new (scene: Record<string, unknown>): FactoryInstance;
  register(type: string, fn: (...args: unknown[]) => unknown): void;
  remove(type: string): void;
  prototype: Record<string, unknown>;
}

describe('Slim GameObjects.GameObjectFactory differential parity & idempotent teardown', () => {
  it('matches stock PluginCache registration, static register/remove, existing(), and lifecycle', () => {
    const stockReg: unknown[][] = [];
    const slimReg: unknown[][] = [];
    const StockFactory = loadCjsModule(STOCK_GAME_OBJECT_FACTORY, {
      overrides: {
        'plugins/PluginCache.js': { register: (...a: unknown[]) => stockReg.push(a) },
      },
    }) as FactoryStatic;
    const SlimFactory = loadCjsModule(PHASER_SLIM_GAME_OBJECT_FACTORY, {
      overrides: {
        'plugins/PluginCache.js': { register: (...a: unknown[]) => slimReg.push(a) },
      },
    }) as FactoryStatic;

    expect(slimReg).toEqual([['GameObjectFactory', SlimFactory, 'add']]);
    expect(stockReg[0]?.[0]).toBe('GameObjectFactory');
    expect(stockReg[0]?.[2]).toBe('add');

    // Static register / non-overwrite / remove parity
    const fn1 = function (this: FactoryInstance, ...args: unknown[]) {
      return { x: args[0], dl: this.displayList };
    };
    const fn2 = function () {
      return 'should-not-overwrite';
    };
    StockFactory.register('customWidget', fn1);
    StockFactory.register('customWidget', fn2);
    SlimFactory.register('customWidget', fn1);
    SlimFactory.register('customWidget', fn2);
    expect(SlimFactory.prototype.customWidget).toBe(fn1);
    expect(StockFactory.prototype.customWidget).toBe(fn1);

    const makeList = () => {
      const added: unknown[] = [];
      return {
        added,
        add(c: unknown) {
          added.push(c);
          return c;
        },
      };
    };

    const stockEv = new MiniEmitter();
    const slimEv = new MiniEmitter();
    const stockDl = makeList();
    const stockUl = makeList();
    const slimDl = makeList();
    const slimUl = makeList();

    const stockAdd = new StockFactory({
      sys: { events: stockEv, displayList: stockDl, updateList: stockUl },
    });
    const slimAdd = new SlimFactory({
      sys: { events: slimEv, displayList: slimDl, updateList: slimUl },
    });

    stockEv.emit(SCENE_EVENTS.BOOT);
    slimEv.emit(SCENE_EVENTS.BOOT);
    stockEv.emit(SCENE_EVENTS.START);
    slimEv.emit(SCENE_EVENTS.START);

    expect((slimAdd.customWidget as (x: number) => unknown)(99)).toEqual({ x: 99, dl: slimDl });
    expect((stockAdd.customWidget as (x: number) => unknown)(99)).toEqual({ x: 99, dl: stockDl });

    // existing(child) parity across all 4 render/preUpdate combinations
    const canvasOnly = { tag: 'canvas', renderCanvas: () => undefined };
    const webglOnly = { tag: 'webgl', renderWebGL: () => undefined };
    const updateOnly = { tag: 'update', preUpdate: () => undefined };
    const both = { tag: 'both', renderWebGL: () => undefined, preUpdate: () => undefined };
    const plain = { tag: 'plain' };

    for (const child of [canvasOnly, webglOnly, updateOnly, both, plain]) {
      expect(stockAdd.existing(child)).toBe(child);
      expect(slimAdd.existing(child)).toBe(child);
    }
    expect(slimDl.added).toEqual(stockDl.added);
    expect(slimUl.added).toEqual(stockUl.added);
    expect(slimDl.added).toEqual([canvasOnly, webglOnly, both]);
    expect(slimUl.added).toEqual([updateOnly, both]);

    SlimFactory.remove('customWidget');
    StockFactory.remove('customWidget');
    expect('customWidget' in SlimFactory.prototype).toBe(false);
    expect('customWidget' in StockFactory.prototype).toBe(false);

    // Real stock factory modules (GraphicsFactory/ImageFactory/TextFactory) register cleanly onto SlimFactory
    for (const [factoryRel, methodName] of [
      ['node_modules/phaser/src/gameobjects/graphics/GraphicsFactory.js', 'graphics'],
      ['node_modules/phaser/src/gameobjects/image/ImageFactory.js', 'image'],
      ['node_modules/phaser/src/gameobjects/text/TextFactory.js', 'text'],
    ] as const) {
      loadCjsModule(resolve(CONFIG_ROOT, factoryRel), {
        overrides: {
          'gameobjects/GameObjectFactory.js': SlimFactory,
          'graphics/Graphics.js': function MockGraphics() {},
          'image/Image.js': function MockImage() {},
          'text/Text.js': function MockText() {},
        },
      });
      expect(typeof SlimFactory.prototype[methodName]).toBe('function');
      SlimFactory.remove(methodName);
      expect(methodName in SlimFactory.prototype).toBe(false);
    }
  });

  it('fixes duplicate boot/start listener stacking, pre-boot destroy leak, repeat destroy crash, and throw-safe cleanup', () => {
    const StockFactory = loadCjsModule(STOCK_GAME_OBJECT_FACTORY, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as FactoryStatic;
    const SlimFactory = loadCjsModule(PHASER_SLIM_GAME_OBJECT_FACTORY, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as FactoryStatic;

    // 1. Stock bugs: pre-boot destroy leaks BOOT; repeat destroy throws TypeError
    const stockEv = new MiniEmitter();
    const stockAdd = new StockFactory({ sys: { events: stockEv } });
    stockAdd.destroy();
    expect(stockEv.listenerCount(SCENE_EVENTS.BOOT)).toBe(1); // stock leak!
    expectVmError(() => stockAdd.destroy(), 'TypeError', /off/); // stock crash!

    // 2. Slim fix: pre-boot destroy leaks 0 listeners and is idempotent
    const preEv = new MiniEmitter();
    const preAdd = new SlimFactory({ sys: { events: preEv } });
    preAdd.destroy();
    expect(preEv.totalListenerCount()).toBe(0);
    expect(() => preAdd.destroy()).not.toThrow();
    expect(() => preAdd.boot()).not.toThrow();
    expect(() => preAdd.start()).not.toThrow();
    expect(() => preAdd.shutdown()).not.toThrow();
    expect(preAdd.existing({ renderWebGL: () => undefined, preUpdate: () => undefined })).toBeDefined();

    // 3. Duplicate boot()/start() do not stack; restart after shutdown works cleanly
    const ev = new MiniEmitter();
    const dl = { added: [] as unknown[], add(c: unknown) { this.added.push(c); return c; } };
    const ul = { added: [] as unknown[], add(c: unknown) { this.added.push(c); return c; } };
    const slimAdd = new SlimFactory({ sys: { events: ev, displayList: dl, updateList: ul } });

    slimAdd.boot();
    slimAdd.boot();
    slimAdd.start();
    slimAdd.start();
    expect(ev.listenerCount(SCENE_EVENTS.DESTROY)).toBe(1);
    expect(ev.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);

    ev.emit(SCENE_EVENTS.SHUTDOWN);
    expect(ev.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(0);
    ev.emit(SCENE_EVENTS.START);
    expect(ev.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);

    // 4. Throwing off() during destroy() still nulls all external refs and marks destroyed
    const boomErr = new Error('off-boom');
    const origOff = ev.off.bind(ev);
    let threwOnce = false;
    ev.off = (eventName: string, fn?: (...args: unknown[]) => void, ctx?: unknown) => {
      if (!threwOnce && eventName === SCENE_EVENTS.SHUTDOWN) {
        threwOnce = true;
        throw boomErr;
      }
      return origOff(eventName, fn, ctx);
    };
    expect(() => slimAdd.destroy()).toThrow(boomErr);
    expect(slimAdd.scene).toBeNull();
    expect(slimAdd.systems).toBeNull();
    expect(slimAdd.events).toBeNull();
    expect(slimAdd.displayList).toBeNull();
    expect(slimAdd.updateList).toBeNull();
    expect(() => slimAdd.destroy()).not.toThrow();

    // 5. Re-entrant destroy() triggered inside ev.once() during boot()/start() detaches cleanly
    const reEv = new MiniEmitter();
    let target!: FactoryInstance;
    const origOnce = reEv.once.bind(reEv);
    reEv.once = (eventName: string, fn: (...args: unknown[]) => void, ctx?: unknown) => {
      origOnce(eventName, fn, ctx);
      if (eventName === SCENE_EVENTS.DESTROY) {
        target.destroy();
      }
      return reEv;
    };
    target = new SlimFactory({ sys: { events: reEv, displayList: dl, updateList: ul } });
    target.boot();
    expect(target.events).toBeNull();
    expect(reEv.totalListenerCount()).toBe(0);
  });
});

interface PipelineHost {
  scene: { sys?: { renderer?: { pipelines?: { default: unknown; get(p: unknown): unknown } } | null } | null } | null | undefined;
  defaultPipeline: { name: string } | null;
  pipeline: { name: string } | null | undefined;
  pipelineData: Record<string, unknown> | null;
  initPipeline(pipeline?: unknown): boolean;
  setPipeline(pipeline: unknown, pipelineData?: Record<string, unknown>, copyData?: boolean): PipelineHost;
  setPipelineData(key: string, value?: unknown): PipelineHost;
  resetPipeline(resetData?: boolean): boolean;
  getPipelineName(): string | null;
}

describe('Slim GameObjects.Components.Pipeline differential parity & null-safety fixes', () => {
  it('matches stock initPipeline, setPipeline (ref & DeepCopy), setPipelineData, resetPipeline, and getPipelineName', () => {
    const stockMixin = loadCjsModule(STOCK_PIPELINE_COMPONENT) as Record<string, unknown>;
    const slimMixin = loadCjsModule(PHASER_SLIM_PIPELINE_COMPONENT) as Record<string, unknown>;

    expect(Object.keys(slimMixin).sort()).toEqual(Object.keys(stockMixin).sort());

    const defaultPipe = { name: 'MultiPipeline' };
    const altPipe = { name: 'CustomPipeline' };
    const pipelines = {
      default: defaultPipe,
      get(key: unknown) {
        if (key === defaultPipe || key === 'MultiPipeline') return defaultPipe;
        if (key === altPipe || key === 'CustomPipeline') return altPipe;
        return null;
      },
    };

    const makeHost = (mixin: Record<string, unknown>, renderer: unknown): PipelineHost =>
      Object.assign({ scene: { sys: { renderer } } }, mixin) as unknown as PipelineHost;

    // 1. WebGL renderer with pipelines
    const stock = makeHost(stockMixin, { pipelines });
    const slim = makeHost(slimMixin, { pipelines });

    expect(slim.getPipelineName()).toBeNull();
    expect(slim.getPipelineName()).toBe(stock.getPipelineName());

    expect(slim.initPipeline()).toBe(true);
    expect(stock.initPipeline()).toBe(true);
    expect(slim.defaultPipeline).toBe(defaultPipe);
    expect(slim.pipeline).toBe(defaultPipe);
    expect(slim.pipelineData).toEqual({});
    expect(slim.getPipelineName()).toBe('MultiPipeline');
    expect(slim.getPipelineName()).toBe(stock.getPipelineName());

    // setPipeline by reference (copyData omitted / false)
    const sharedData = { tint: 1, nested: { a: [1, 2] } };
    expect(slim.setPipeline('CustomPipeline', sharedData)).toBe(slim);
    expect(stock.setPipeline('CustomPipeline', sharedData)).toBe(stock);
    expect(slim.pipeline).toBe(altPipe);
    expect(slim.pipelineData).toBe(sharedData);
    expect(stock.pipelineData).toBe(sharedData);

    // setPipeline with copyData = true (deep copy isolation)
    const srcData = { alpha: 0.5, arr: [{ k: 1 }, 2], nil: null };
    slim.setPipeline('CustomPipeline', srcData, true);
    stock.setPipeline('CustomPipeline', srcData, true);
    expect(slim.pipelineData).toEqual(stock.pipelineData);
    expect(slim.pipelineData).not.toBe(srcData);
    (srcData.arr[0] as { k: number }).k = 999;
    expect((slim.pipelineData!.arr as Array<{ k: number }>)[0]!.k).toBe(1);
    expect((stock.pipelineData!.arr as Array<{ k: number }>)[0]!.k).toBe(1);

    // setPipeline with unknown pipeline still updates pipelineData (stock parity)
    const fallbackData = { keep: true };
    slim.setPipeline('NonExistent', fallbackData, false);
    stock.setPipeline('NonExistent', fallbackData, false);
    expect(slim.pipeline).toBe(altPipe);
    expect(slim.pipelineData).toBe(fallbackData);
    expect(stock.pipelineData).toBe(fallbackData);

    // setPipelineData set / update / delete
    expect(slim.setPipelineData('foo', 42)).toBe(slim);
    expect(stock.setPipelineData('foo', 42)).toBe(stock);
    expect(slim.pipelineData).toEqual(stock.pipelineData);
    slim.setPipelineData('foo', undefined);
    stock.setPipelineData('foo', undefined);
    expect('foo' in slim.pipelineData!).toBe(false);
    expect(slim.pipelineData).toEqual(stock.pipelineData);

    // resetPipeline(false) preserves data, resetPipeline(true) clears data
    expect(slim.resetPipeline()).toBe(true);
    expect(stock.resetPipeline()).toBe(true);
    expect(slim.pipeline).toBe(defaultPipe);
    expect(slim.pipelineData).toBe(fallbackData);

    expect(slim.resetPipeline(true)).toBe(true);
    expect(stock.resetPipeline(true)).toBe(true);
    expect(slim.pipelineData).toEqual({});

    // 2. CanvasRenderer (no pipelines) & null renderer parity
    const stockCanvas = makeHost(stockMixin, {});
    const slimCanvas = makeHost(slimMixin, {});
    expect(slimCanvas.initPipeline()).toBe(false);
    expect(stockCanvas.initPipeline()).toBe(false);
    expect(slimCanvas.resetPipeline()).toBe(false);
    expect(stockCanvas.resetPipeline()).toBe(false);

    const stockNoRend = makeHost(stockMixin, null);
    const slimNoRend = makeHost(slimMixin, null);
    expect(slimNoRend.initPipeline()).toBe(false);
    expect(stockNoRend.initPipeline()).toBe(false);
    expect(slimNoRend.setPipeline('MultiPipeline', { x: 1 })).toBe(slimNoRend);
    expect(stockNoRend.setPipeline('MultiPipeline', { x: 1 })).toBe(stockNoRend);
  });

  it('fixes stock null crashes in setPipelineData (before initPipeline), initPipeline/setPipeline (destroyed scene), and getPipelineName(undefined)', () => {
    const stockMixin = loadCjsModule(STOCK_PIPELINE_COMPONENT) as Record<string, unknown>;
    const slimMixin = loadCjsModule(PHASER_SLIM_PIPELINE_COMPONENT) as Record<string, unknown>;

    const stock = Object.assign({ scene: null }, stockMixin) as unknown as PipelineHost;
    const slim = Object.assign({ scene: null }, slimMixin) as unknown as PipelineHost;

    // 1. setPipelineData when pipelineData === null (before initPipeline)
    expectVmError(() => stock.setPipelineData('k', 1), 'TypeError');
    expectVmError(() => stock.setPipelineData('k', undefined), 'TypeError');
    expect(slim.setPipelineData('k', undefined)).toBe(slim);
    expect(slim.pipelineData).toBeNull();
    expect(slim.setPipelineData('k', 123)).toBe(slim);
    expect(slim.pipelineData).toEqual({ k: 123 });

    // 2. initPipeline / setPipeline when scene is null (post-destroy)
    expectVmError(() => stock.initPipeline(), 'TypeError');
    expectVmError(() => stock.setPipeline('MultiPipeline'), 'TypeError');
    expect(slim.initPipeline()).toBe(false);
    expect(slim.pipelineData).toEqual({});
    expect(slim.setPipeline('MultiPipeline')).toBe(slim);

    // 3. getPipelineName when pipeline is undefined
    stock.pipeline = undefined;
    slim.pipeline = undefined;
    expectVmError(() => stock.getPipelineName(), 'TypeError');
    expect(slim.getPipelineName()).toBeNull();
  });
});

interface FrameLike {
  texture: { key: string; source: Array<{ width: number; height: number; glTexture: unknown }> } | null;
  name: string | number;
  cutWidth: number;
  cutHeight: number;
  customPivot: boolean;
  pivotX?: number;
  pivotY?: number;
  setCropUVs(crop: Record<string, unknown>, x: number, y: number, w: number, h: number, fx: boolean, fy: boolean): Record<string, unknown>;
  updateCropUVs(crop: Record<string, unknown>, fx: boolean, fy: boolean): Record<string, unknown>;
}

type FrameCtor = new (
  texture: unknown,
  name: string | number,
  sourceIndex: number,
  x: number,
  y: number,
  w: number,
  h: number,
) => FrameLike;

interface TextureCropHost {
  scene: { sys?: { textures?: { get(key: string): unknown } } } | null | undefined;
  texture: { key: string; get(frame?: unknown): FrameLike | undefined } | null;
  frame: FrameLike | null | undefined;
  isCropped: boolean;
  _crop: Record<string, unknown>;
  flipX: boolean;
  flipY: boolean;
  renderFlags: number;
  _sizeComponent: boolean;
  _originComponent: boolean;
  sizeCalls: number;
  originCalls: Array<[number, number]>;
  displayOriginCalls: number;
  setSizeToFrame(): void;
  setOrigin(x: number, y: number): void;
  updateDisplayOrigin(): void;
  setCrop(x?: unknown, y?: number, w?: number, h?: number): TextureCropHost;
  setTexture(key: string, frame?: unknown): TextureCropHost;
  setFrame(frame?: unknown, updateSize?: boolean, updateOrigin?: boolean): TextureCropHost;
  resetCropObject(): Record<string, unknown>;
}

describe('Slim GameObjects.Components.TextureCrop differential parity & null-safety fixes', () => {
  it('matches stock setCrop, setTexture, setFrame (string/index/Frame instance, flags, size, origin, pivot, crop), and resetCropObject without mutating Crop', () => {
    const SlimFrame = loadCjsModule(PHASER_SLIM_FRAME) as FrameCtor;
    const stockCrop = loadCjsModule(STOCK_CROP) as Record<string, unknown>;
    const cropKeysBefore = Object.keys(stockCrop).slice();

    const stockMixin = loadCjsModule(STOCK_TEXTURE_CROP, {
      overrides: { 'textures/Frame.js': SlimFrame },
    }) as Record<string, unknown>;
    const slimMixin = loadCjsModule(PHASER_SLIM_TEXTURE_CROP, {
      overrides: {
        'textures/Frame.js': SlimFrame,
        'components/Crop.js': stockCrop,
      },
    }) as Record<string, unknown>;

    expect(Object.keys(stockCrop)).toEqual(cropKeysBefore);
    expect(Object.keys(slimMixin).sort()).toEqual(Object.keys(stockMixin).sort());

    // Build two fake textures with real SlimFrame instances
    const makeFakeTexture = (key: string, w: number, h: number) => {
      const tex: {
        key: string;
        source: Array<{ width: number; height: number; glTexture: unknown }>;
        frames: Record<string, FrameLike>;
        get(name?: unknown): FrameLike | undefined;
      } = {
        key,
        source: [{ width: w, height: h, glTexture: { id: key } }],
        frames: {},
        get(name?: unknown) {
          const k = name == null || name === '' ? '__BASE' : String(name);
          return this.frames[k] ?? this.frames.__BASE;
        },
      };
      tex.frames.__BASE = new SlimFrame(tex, '__BASE', 0, 0, 0, w, h);
      tex.frames.zero = new SlimFrame(tex, 'zero', 0, 0, 0, 0, 0);
      const pivoted = new SlimFrame(tex, 'pivoted', 0, 4, 8, 32, 16);
      pivoted.customPivot = true;
      pivoted.pivotX = 0.25;
      pivoted.pivotY = 0.75;
      tex.frames.pivoted = pivoted;
      return tex;
    };

    const texA = makeFakeTexture('texA', 64, 32);
    const texB = makeFakeTexture('texB', 128, 64);
    const textures = {
      get(key: string) {
        return key === 'texB' ? texB : texA;
      },
    };

    const makeHost = (mixin: Record<string, unknown>): TextureCropHost => {
      const host = Object.assign(
        {
          scene: { sys: { textures } },
          flipX: false,
          flipY: false,
          renderFlags: 15,
          _sizeComponent: true,
          _originComponent: true,
          sizeCalls: 0,
          originCalls: [] as Array<[number, number]>,
          displayOriginCalls: 0,
          setSizeToFrame() {
            this.sizeCalls += 1;
          },
          setOrigin(x: number, y: number) {
            this.originCalls.push([x, y]);
          },
          updateDisplayOrigin() {
            this.displayOriginCalls += 1;
          },
        },
        mixin,
      ) as unknown as TextureCropHost;
      host._crop = host.resetCropObject();
      return host;
    };

    const stock = makeHost(stockMixin);
    const slim = makeHost(slimMixin);

    // resetCropObject returns fresh 14-key object
    const c1 = slim.resetCropObject();
    const c2 = slim.resetCropObject();
    expect(c1).toEqual(stock.resetCropObject());
    expect(c1).not.toBe(c2);

    // setCrop when frame is null is a no-op
    expect(slim.setCrop(0, 0, 10, 10)).toBe(slim);
    expect(stock.setCrop(0, 0, 10, 10)).toBe(stock);
    expect(slim.isCropped).toBe(false);

    // setTexture('texA')
    expect(slim.setTexture('texA')).toBe(slim);
    expect(stock.setTexture('texA')).toBe(stock);
    expect(slim.texture).toBe(texA);
    expect(slim.frame).toBe(texA.frames.__BASE);
    expect(slim.renderFlags).toBe(stock.renderFlags);
    expect(slim.sizeCalls).toBe(stock.sizeCalls);
    expect(slim.displayOriginCalls).toBe(stock.displayOriginCalls);

    // setCrop numeric + flipX
    slim.flipX = stock.flipX = true;
    slim.setCrop(8, 4, 24, 12);
    stock.setCrop(8, 4, 24, 12);
    expect(slim.isCropped).toBe(true);
    expect(slim._crop).toEqual(stock._crop);

    // setCrop Rectangle object
    const rect = { x: 2, y: 6, width: 20, height: 10 };
    slim.setCrop(rect);
    stock.setCrop(rect);
    expect(slim._crop).toEqual(stock._crop);

    // setFrame with customPivot frame while isCropped === true (updates crop UVs + setOrigin)
    slim.setFrame('pivoted');
    stock.setFrame('pivoted');
    expect(slim.originCalls).toEqual([[0.25, 0.75]]);
    expect(slim.originCalls).toEqual(stock.originCalls);
    expect(slim._crop).toEqual(stock._crop);

    // setFrame with zero-size frame clears bit 8 (15 -> 7), then positive Frame instance restores bit 8 (7 -> 15) and switches texture!
    slim.setFrame('zero', false, false);
    stock.setFrame('zero', false, false);
    expect(slim.renderFlags).toBe(7);
    expect(slim.renderFlags).toBe(stock.renderFlags);
    expect(slim.sizeCalls).toBe(stock.sizeCalls);

    slim.setFrame(texB.frames.__BASE);
    stock.setFrame(texB.frames.__BASE);
    expect(slim.texture).toBe(texB);
    expect(slim.frame).toBe(texB.frames.__BASE);
    expect(slim.renderFlags).toBe(15);
    expect(slim._crop).toEqual(stock._crop);

    // setCrop() with no args resets isCropped
    slim.setCrop();
    stock.setCrop();
    expect(slim.isCropped).toBe(false);
    expect(slim.isCropped).toBe(stock.isCropped);
  });

  it('fixes stock null/destroyed crashes in setTexture() and setFrame()', () => {
    const SlimFrame = loadCjsModule(PHASER_SLIM_FRAME) as FrameCtor;
    const stockMixin = loadCjsModule(STOCK_TEXTURE_CROP, {
      overrides: { 'textures/Frame.js': SlimFrame },
    }) as Record<string, unknown>;
    const slimMixin = loadCjsModule(PHASER_SLIM_TEXTURE_CROP, {
      overrides: { 'textures/Frame.js': SlimFrame },
    }) as Record<string, unknown>;

    const makeHost = (mixin: Record<string, unknown>): TextureCropHost =>
      Object.assign(
        {
          scene: null,
          renderFlags: 15,
          _sizeComponent: true,
          _originComponent: true,
          sizeCalls: 0,
          originCalls: [] as Array<[number, number]>,
          displayOriginCalls: 0,
          setSizeToFrame() {
            this.sizeCalls += 1;
          },
          setOrigin(x: number, y: number) {
            this.originCalls.push([x, y]);
          },
          updateDisplayOrigin() {
            this.displayOriginCalls += 1;
          },
        },
        mixin,
      ) as unknown as TextureCropHost;

    // 1. setTexture on destroyed GameObject (scene === null)
    const stock1 = makeHost(stockMixin);
    const slim1 = makeHost(slimMixin);
    expectVmError(() => stock1.setTexture('any'), 'TypeError');
    expect(slim1.setTexture('any')).toBe(slim1);

    // 2. setFrame when texture is null or destroyed (texture.get returns undefined)
    expectVmError(() => stock1.setFrame('__BASE'), 'TypeError');
    expect(slim1.setFrame('__BASE')).toBe(slim1);
    expect(slim1.frame).toBeNull();
    expect(slim1.renderFlags).toBe(7); // bit 8 cleared cleanly!

    const destroyedTex = { key: 'gone', get: () => undefined };
    slim1.texture = destroyedTex;
    slim1.renderFlags = 15;
    expect(slim1.setFrame('__BASE')).toBe(slim1);
    expect(slim1.frame).toBeUndefined();
    expect(slim1.renderFlags).toBe(7);

    // 3. setFrame with destroyed Frame instance (frame.texture === null)
    const deadFrame = new SlimFrame(null, '__BASE', 0, 0, 0, 0, 0);
    deadFrame.texture = null;
    stock1.scene = { sys: { textures: { get: () => destroyedTex } } };
    slim1.scene = { sys: { textures: { get: () => destroyedTex } } };
    expectVmError(() => stock1.setFrame(deadFrame), 'TypeError');
    expect(slim1.setFrame(deadFrame)).toBe(slim1);
    expect(slim1.frame).toBe(deadFrame);
    expect(slim1.renderFlags).toBe(7);
  });
});

describe('Vite slim-vs-full wiring and hygiene for Key, WebGL Utils, GameObjectFactory, Pipeline, and TextureCrop', () => {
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

  it('intercepts all 5 modules in slim build + optimizeDeps, leaves full mode untouched, and avoids direct eventemitter3 requires', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    const cases: Array<[string, string | undefined, string]> = [
      ['phaser/src/input/keyboard/keys/Key.js', undefined, PHASER_SLIM_KEY],
      [
        './keys/Key',
        `${CONFIG_ROOT}/node_modules/phaser/src/input/keyboard/KeyboardPlugin.js`,
        PHASER_SLIM_KEY,
      ],
      ['phaser/src/renderer/webgl/Utils.js', undefined, PHASER_SLIM_WEBGL_UTILS],
      [
        '../../renderer/webgl/Utils',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/text/TextWebGLRenderer.js`,
        PHASER_SLIM_WEBGL_UTILS,
      ],
      ['phaser/src/gameobjects/GameObjectFactory.js', undefined, PHASER_SLIM_GAME_OBJECT_FACTORY],
      [
        '../GameObjectFactory',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/image/ImageFactory.js`,
        PHASER_SLIM_GAME_OBJECT_FACTORY,
      ],
      [
        'phaser/src/gameobjects/components/Pipeline.js',
        undefined,
        PHASER_SLIM_PIPELINE_COMPONENT,
      ],
      [
        './Pipeline',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_PIPELINE_COMPONENT,
      ],
      [
        'phaser/src/gameobjects/components/TextureCrop.js',
        undefined,
        PHASER_SLIM_TEXTURE_CROP,
      ],
      [
        './TextureCrop',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/components/index.js`,
        PHASER_SLIM_TEXTURE_CROP,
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
    expect(await resolveWithPlugin(buildPlugin!, 'phaser/src/input/keyboard/keys/Key.js')).toBe(
      norm(PHASER_SLIM_KEY),
    );
    expect(await resolveWithPlugin(buildPlugin!, 'phaser/src/renderer/webgl/Utils.js')).toBe(
      norm(PHASER_SLIM_WEBGL_UTILS),
    );

    const optPlugins =
      (
        slimCfg.optimizeDeps as
          | { rolldownOptions?: { plugins?: Plugin[] } }
          | undefined
      )?.rolldownOptions?.plugins ?? [];
    const devPlugin = optPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(devPlugin).toBeDefined();
    expect(
      await resolveWithPlugin(devPlugin!, 'phaser/src/gameobjects/GameObjectFactory.js'),
    ).toBe(norm(PHASER_SLIM_GAME_OBJECT_FACTORY));
    expect(
      await resolveWithPlugin(devPlugin!, 'phaser/src/gameobjects/components/Pipeline.js'),
    ).toBe(norm(PHASER_SLIM_PIPELINE_COMPONENT));
    expect(
      await resolveWithPlugin(devPlugin!, 'phaser/src/gameobjects/components/TextureCrop.js'),
    ).toBe(norm(PHASER_SLIM_TEXTURE_CROP));

    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullHasSlimPlugin = (fullCfg.plugins ?? []).some(
      (p) => p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
    );
    expect(fullHasSlimPlugin).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();

    // Hygiene: none of the 5 production slim .cjs files directly require('eventemitter3')
    for (const filePath of [
      PHASER_SLIM_KEY,
      PHASER_SLIM_WEBGL_UTILS,
      PHASER_SLIM_GAME_OBJECT_FACTORY,
      PHASER_SLIM_PIPELINE_COMPONENT,
      PHASER_SLIM_TEXTURE_CROP,
    ]) {
      const src = readFileSync(filePath, 'utf8');
      expect(src).not.toMatch(/require\s*\(\s*['"]eventemitter3['"]\s*\)/);
    }

    // [R225-4 P2] Method arity parity for Pipeline.resetPipeline and TextureCrop.setFrame vs stock Phaser 3.90
    const stockPipeline = loadCjsModule(STOCK_PIPELINE_COMPONENT) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimPipeline = loadCjsModule(PHASER_SLIM_PIPELINE_COMPONENT) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const stockTextureCrop = loadCjsModule(STOCK_TEXTURE_CROP) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    const slimTextureCrop = loadCjsModule(PHASER_SLIM_TEXTURE_CROP) as Record<
      string,
      (...a: unknown[]) => unknown
    >;
    expect(slimPipeline.resetPipeline!.length).toBe(stockPipeline.resetPipeline!.length);
    expect(slimTextureCrop.setFrame!.length).toBe(stockTextureCrop.setFrame!.length);
  });
});
