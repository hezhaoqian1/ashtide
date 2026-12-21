import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_CANVAS_POOL,
  PHASER_SLIM_CREATE_RENDERER,
  PHASER_SLIM_GAME,
  PHASER_SLIM_MEASURE_TEXT,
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
  removeAllCalls = 0;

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
    if (kept.length === 0) this.listeners.delete(ev);
    else this.listeners.set(ev, kept);
    return this;
  }

  emit(ev: string, ...args: unknown[]): boolean {
    this.emitted.push({ event: ev, args });
    const list = this.listeners.get(ev);
    if (!list || list.length === 0) return false;
    const snapshot = list.slice();
    const remaining = list.filter((entry) => !entry.once);
    if (remaining.length === 0) this.listeners.delete(ev);
    else this.listeners.set(ev, remaining);
    for (const entry of snapshot) {
      entry.fn.apply(entry.ctx, args);
    }
    return true;
  }

  removeAllListeners(ev?: string): this {
    this.removeAllCalls += 1;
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
  readonly defines?: Record<string, string>;
  readonly consoleWarn?: (...args: unknown[]) => void;
}

function loadCjsModule(absPath: string, options: LoadEnvOptions = {}): unknown {
  const cache = new Map<string, unknown>();
  const overrides = options.overrides ?? {};
  const warnFn = options.consoleWarn ?? (() => undefined);

  const sandbox: Record<string, unknown> = {
    console: { ...console, warn: warnFn },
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
    Uint8ClampedArray,
    ...(options.globals ?? {}),
  };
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
    let code = readFileSync(filePath, 'utf8');
    if (options.defines) {
      for (const [k, v] of Object.entries(options.defines)) {
        code = code.split(k).join(v);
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

const STOCK_GAME = resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/Game.js');
const STOCK_CREATE_RENDERER = resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/CreateRenderer.js');
const STOCK_MEASURE_TEXT = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/text/MeasureText.js');
const STOCK_CANVAS_POOL = resolve(CONFIG_ROOT, 'node_modules/phaser/src/display/canvas/CanvasPool.js');
const PHASER_CONST = loadCjsModule(resolve(CONFIG_ROOT, 'node_modules/phaser/src/const.js')) as {
  AUTO: number;
  CANVAS: number;
  WEBGL: number;
  HEADLESS: number;
};
const CORE_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/events/index.js'),
) as {
  BOOT: string;
  READY: string;
  PRE_STEP: string;
  STEP: string;
  POST_STEP: string;
  PRE_RENDER: string;
  POST_RENDER: string;
  PAUSE: string;
  RESUME: string;
  HIDDEN: string;
  VISIBLE: string;
  BLUR: string;
  FOCUS: string;
  DESTROY: string;
};
const TEXTURE_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/events/index.js'),
) as {
  READY: string;
};

interface MockElement {
  nodeType: number;
  id?: string;
  children: MockElement[];
  parentNode: MockElement | null;
  parentElement: MockElement | null;
  width?: number;
  height?: number;
  style?: Record<string, unknown> | string;
  appendChild: (child: MockElement) => MockElement;
  removeChild: (child: MockElement) => MockElement;
}

function createMockElement(id?: string): MockElement {
  const el: MockElement = {
    nodeType: 1,
    id,
    children: [],
    parentNode: null,
    parentElement: null,
    style: {},
    appendChild(child) {
      child.parentNode = el;
      child.parentElement = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      child.parentNode = null;
      child.parentElement = null;
      return child;
    },
  };
  return el;
}

interface MockCanvasPool {
  pool: Array<{ parent: unknown; canvas: MockElement; type: number }>;
  disableSmoothingCalls: number;
  createCalls: Array<{ parent: unknown; width: number; height: number; type: number }>;
  removeCalls: unknown[];
  create: (parent: unknown, width?: number, height?: number, type?: number) => MockElement;
  remove: (parent: unknown) => void;
  disableSmoothing: () => void;
  total: () => number;
}

function createMockCanvasPool(createCanvas?: () => MockElement): MockCanvasPool {
  const pool: Array<{ parent: unknown; canvas: MockElement; type: number }> = [];
  const createCalls: Array<{ parent: unknown; width: number; height: number; type: number }> = [];
  const removeCalls: unknown[] = [];
  const mock: MockCanvasPool = {
    pool,
    disableSmoothingCalls: 0,
    createCalls,
    removeCalls,
    create(parent, width = 1, height = 1, type = PHASER_CONST.CANVAS) {
      createCalls.push({ parent, width, height, type });
      const free = pool.find((entry) => !entry.parent && entry.type === type);
      let entry = free;
      if (!entry) {
        const canvas = createCanvas ? createCanvas() : createMockElement('pooled-canvas');
        entry = { parent, canvas, type };
        pool.push(entry);
      } else {
        entry.parent = parent;
      }
      entry.canvas.width = width;
      entry.canvas.height = height;
      return entry.canvas;
    },
    remove(parent) {
      removeCalls.push(parent);
      for (const entry of pool) {
        if (entry.canvas === parent || entry.parent === parent) {
          entry.parent = null;
          entry.canvas.width = 1;
          entry.canvas.height = 1;
        }
      }
    },
    disableSmoothing() {
      mock.disableSmoothingCalls += 1;
    },
    total() {
      return pool.filter((entry) => Boolean(entry.parent)).length;
    },
  };
  return mock;
}

interface GameHarnessOptions {
  readonly readyState?: 'complete' | 'interactive' | 'loading';
  readonly hasEventEmitterCore?: boolean;
  readonly headless?: boolean;
  readonly autoTexturesReadyOnBoot?: boolean;
  readonly sceneDestroyError?: Error;
  readonly rendererDestroyThrows?: Error;
  readonly loopDestroyThrows?: Error;
  readonly configOverrides?: Record<string, unknown>;
  readonly parentById?: Record<string, MockElement>;
  readonly domContainer?: MockElement | null;
}

interface GameInstanceLike {
  config: Record<string, unknown>;
  renderer: Record<string, unknown> | null;
  domContainer: MockElement | null;
  canvas: MockElement | null;
  context: unknown;
  isBooted: boolean;
  isRunning: boolean;
  events: MiniEmitter;
  anims: Record<string, unknown>;
  textures: MiniEmitter;
  cache: Record<string, unknown>;
  registry: Record<string, unknown>;
  input: Record<string, unknown>;
  scene: Record<string, unknown>;
  device: Record<string, unknown>;
  scale: Record<string, unknown>;
  sound: unknown;
  loop: Record<string, unknown>;
  plugins: Record<string, unknown>;
  pendingDestroy: boolean;
  removeCanvas: boolean;
  noReturn: boolean;
  hasFocus: boolean;
  isPaused: boolean;
  boot: () => void;
  texturesReady: () => void;
  start: () => void;
  step: (time: number, delta: number) => void;
  headlessStep: (time: number, delta: number) => void;
  onHidden: () => void;
  pause: () => void;
  onVisible: () => void;
  resume: () => void;
  onBlur: () => void;
  onFocus: () => void;
  getFrame: () => number;
  getTime: () => number;
  destroy: (removeCanvas: boolean, noReturn?: boolean) => void;
  runDestroy: () => void;
}

function createGameHarness(isSlim: boolean, options: GameHarnessOptions = {}) {
  const callLog: string[] = [];
  const warns: unknown[][] = [];
  const docListeners = new Map<string, Array<{ fn: () => void; capture: boolean }>>();
  const winListeners = new Map<string, Array<{ fn: () => void; capture: boolean }>>();
  const body = createMockElement('body');
  const parentById = options.parentById ?? {};
  const canvasPool = createMockCanvasPool();

  const mockDocument = {
    readyState: options.readyState ?? 'complete',
    body,
    getElementById(id: string) {
      return parentById[id] ?? null;
    },
    addEventListener(type: string, fn: () => void, capture = false) {
      const list = docListeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: () => void, capture = false) {
      const list = docListeners.get(type);
      if (!list) return;
      const kept = list.filter((e) => e.fn !== fn || e.capture !== Boolean(capture));
      if (kept.length === 0) docListeners.delete(type);
      else docListeners.set(type, kept);
    },
    fire(type: string) {
      const list = (docListeners.get(type) ?? []).slice();
      for (const e of list) e.fn();
    },
  };

  const mockWindow = {
    addEventListener(type: string, fn: () => void, capture = false) {
      const list = winListeners.get(type) ?? [];
      list.push({ fn, capture: Boolean(capture) });
      winListeners.set(type, list);
    },
    removeEventListener(type: string, fn: () => void, capture = false) {
      const list = winListeners.get(type);
      if (!list) return;
      const kept = list.filter((e) => e.fn !== fn || e.capture !== Boolean(capture));
      if (kept.length === 0) winListeners.delete(type);
      else winListeners.set(type, kept);
    },
    fire(type: string) {
      const list = (winListeners.get(type) ?? []).slice();
      for (const e of list) e.fn();
    },
  };

  let corePluginsDestroyed = 0;
  const pluginCache = {
    hasCore(key: string) {
      if (key === 'EventEmitter') return options.hasEventEmitterCore ?? true;
      return true;
    },
    destroyCorePlugins() {
      corePluginsDestroyed += 1;
      callLog.push('PluginCache.destroyCorePlugins');
    },
  };

  let createRendererCalls = 0;
  let visibilityHandlerCalls = 0;
  let sceneDestroyCalls = 0;
  let rendererDestroyCalls = 0;
  let loopDestroyCalls = 0;
  let loopStartCallback: ((time: number, delta: number) => void) | null = null;
  let pluginDestroyCalls = 0;

  function MockConfig(this: Record<string, unknown>, raw: Record<string, unknown> = {}) {
    this.parent = 'parent' in raw ? raw.parent : undefined;
    this.domCreateContainer = Boolean(raw.domCreateContainer);
    this.sceneConfig = raw.scene ?? [];
    this.fps = raw.fps ?? {};
    this.renderType = raw.type ?? (options.headless ? PHASER_CONST.HEADLESS : PHASER_CONST.WEBGL);
    this.preBoot =
      typeof raw.preBoot === 'function'
        ? raw.preBoot
        : () => {
            callLog.push('config.preBoot');
          };
    this.postBoot =
      typeof raw.postBoot === 'function'
        ? raw.postBoot
        : () => {
            callLog.push('config.postBoot');
          };
    Object.assign(this, options.configOverrides ?? {});
  }

  function MockAnimationManager(this: Record<string, unknown>, game: unknown) {
    this.game = game;
  }
  function MockCacheManager(this: Record<string, unknown>, game: unknown) {
    this.game = game;
  }
  function MockDataManager(this: Record<string, unknown>, parent: unknown, events: unknown) {
    this.parent = parent;
    this.events = events;
  }
  function MockInputManager(this: Record<string, unknown>, game: unknown, config: unknown) {
    this.game = game;
    this.config = config;
  }

  function MockTextureManager(this: MiniEmitter & { game?: unknown }, game: GameInstanceLike) {
    const emitter = new MiniEmitter() as MiniEmitter & { game?: unknown };
    emitter.game = game;
    game.events.once(CORE_EVENTS.BOOT, () => {
      callLog.push('textures.boot');
      if (options.autoTexturesReadyOnBoot) {
        emitter.emit(TEXTURE_EVENTS.READY);
      }
    });
    return emitter;
  }

  function MockSceneManager(this: Record<string, unknown>, game: unknown, sceneConfig: unknown) {
    this.game = game;
    this.sceneConfig = sceneConfig;
    this.isProcessing = true;
    this.update = (time: number, delta: number) => {
      callLog.push(`scene.update(${time},${delta})`);
    };
    this.render = (renderer: unknown) => {
      callLog.push(`scene.render(${renderer ? 'r' : 'null'})`);
    };
    this.destroy = () => {
      sceneDestroyCalls += 1;
      callLog.push('scene.destroy');
      if (options.sceneDestroyError) throw options.sceneDestroyError;
    };
  }

  function MockScaleManager(this: Record<string, unknown>, game: unknown, config: unknown) {
    this.game = game;
    this.config = config;
    this.preBoot = () => {
      callLog.push('scale.preBoot');
    };
  }

  function MockTimeStep(this: Record<string, unknown>, game: unknown, fps: unknown) {
    this.game = game;
    this.fps = fps;
    this.frame = 42;
    this.now = 1234.5;
    this.pauseDuration = 250;
    this.destroyed = false;
    this.start = (cb: (time: number, delta: number) => void) => {
      loopStartCallback = cb;
      callLog.push('loop.start');
    };
    this.pause = () => {
      callLog.push('loop.pause');
    };
    this.resume = () => {
      callLog.push('loop.resume');
    };
    this.blur = () => {
      callLog.push('loop.blur');
    };
    this.focus = () => {
      callLog.push('loop.focus');
    };
    this.destroy = () => {
      loopDestroyCalls += 1;
      callLog.push('loop.destroy');
      if (this.destroyed && !isSlim) {
        throw new TypeError('Stock TimeStep.destroy crashes on repeat call');
      }
      this.destroyed = true;
      if (options.loopDestroyThrows) throw options.loopDestroyThrows;
    };
  }

  function MockPluginManager(this: Record<string, unknown>, game: GameInstanceLike, config: unknown) {
    const pm = this;
    pm.game = game;
    pm.config = config;
    pm.boot = () => {
      game.events.once(CORE_EVENTS.DESTROY, pm.destroy as () => void, pm);
    };
    pm.destroy = () => {
      if (!pm.game) return;
      pluginDestroyCalls += 1;
      callLog.push('plugins.destroy');
      if ((pm.game as GameInstanceLike).noReturn) {
        pluginCache.destroyCorePlugins();
      }
      pm.game = null;
    };
    if (game.isBooted || (config as { renderType?: number }).renderType === PHASER_CONST.HEADLESS) {
      (pm.boot as () => void)();
    } else {
      game.events.once(CORE_EVENTS.BOOT, pm.boot as () => void, pm);
    }
  }

  function mockCreateRenderer(game: GameInstanceLike) {
    createRendererCalls += 1;
    callLog.push('CreateRenderer');
    game.canvas = canvasPool.create(game, 800, 600, PHASER_CONST.CANVAS);
    if (!options.headless) {
      game.renderer = {
        preRender() {
          callLog.push('renderer.preRender');
        },
        postRender() {
          callLog.push('renderer.postRender');
        },
        destroy() {
          rendererDestroyCalls += 1;
          callLog.push('renderer.destroy');
          if (options.rendererDestroyThrows) throw options.rendererDestroyThrows;
        },
      };
    }
    if (options.domContainer) {
      game.domContainer = options.domContainer;
    }
  }

  function mockVisibilityHandler() {
    visibilityHandlerCalls += 1;
    callLog.push('VisibilityHandler');
  }

  const deviceStub = { os: { cordova: false } };

  const overrides: Record<string, unknown> = {
    'eventemitter3': MiniEmitter,
    'phaser/src/events/EventEmitter.js': MiniEmitter,
    'phaser/src/animations/AnimationManager.js': MockAnimationManager,
    'phaser/src/cache/CacheManager.js': MockCacheManager,
    'phaser/src/display/canvas/CanvasPool.js': canvasPool,
    'phaser/src/core/Config.js': MockConfig,
    'phaser/src/core/CreateRenderer.js': mockCreateRenderer,
    'phaser/src/data/DataManager.js': MockDataManager,
    'phaser/src/device/index.js': deviceStub,
    'phaser/src/device/OS.js': deviceStub.os,
    'phaser/src/input/InputManager.js': MockInputManager,
    'phaser/src/plugins/PluginCache.js': pluginCache,
    'phaser/src/plugins/PluginManager.js': MockPluginManager,
    'phaser/src/scale/ScaleManager.js': MockScaleManager,
    'phaser/src/scene/SceneManager.js': MockSceneManager,
    'phaser/src/textures/TextureManager.js': MockTextureManager,
    'phaser/src/core/TimeStep.js': MockTimeStep,
    'phaser/src/core/VisibilityHandler.js': mockVisibilityHandler,
    'phaser/src/core/DebugHeader.js': () => undefined,
    'phaser/src/sound/SoundManagerCreator.js': { create: () => null },
    'phaser/src/dom/CreateDOMContainer.js': loadCjsModule(
      resolve(CONFIG_ROOT, 'tools/release/phaser-slim-create-dom-container.cjs'),
    ),
  };

  const GameCtor = loadCjsModule(isSlim ? PHASER_SLIM_GAME : STOCK_GAME, {
    globals: {
      document: mockDocument,
      window: mockWindow,
    },
    overrides,
    defines: isSlim
      ? undefined
      : {
          'typeof FEATURE_SOUND': 'false',
          'typeof PLUGIN_FBINSTANT': 'false',
          'typeof WEBGL_DEBUG': 'false',
        },
    consoleWarn: (...args) => warns.push(args),
  }) as new (config?: Record<string, unknown>) => GameInstanceLike;

  return {
    GameCtor,
    callLog,
    warns,
    body,
    canvasPool,
    mockDocument,
    mockWindow,
    docListeners,
    winListeners,
    getStats: () => ({
      createRendererCalls,
      visibilityHandlerCalls,
      sceneDestroyCalls,
      rendererDestroyCalls,
      loopDestroyCalls,
      pluginDestroyCalls,
      corePluginsDestroyed,
      loopStartCallback,
    }),
  };
}

describe('Slim Core.Game, Core.CreateRenderer & GameObjects.MeasureText parity, leak/teardown fixes, and Vite wiring', () => {
  describe('1. Core.Game differential parity (stock vs slim)', () => {
    it('initializes all 24 live fields, runs full boot -> texturesReady -> start -> step / headlessStep -> visibility -> pause/resume -> destroy parity', () => {
      const expectedKeys = [
        'config',
        'renderer',
        'domContainer',
        'canvas',
        'context',
        'isBooted',
        'isRunning',
        'events',
        'anims',
        'textures',
        'cache',
        'registry',
        'input',
        'scene',
        'device',
        'scale',
        'sound',
        'loop',
        'plugins',
        'pendingDestroy',
        'removeCanvas',
        'noReturn',
        'hasFocus',
        'isPaused',
      ];

      const runScenario = (isSlim: boolean, headless: boolean) => {
        const parentDiv = createMockElement('app');
        const h = createGameHarness(isSlim, {
          readyState: 'complete',
          headless,
          autoTexturesReadyOnBoot: true,
          parentById: { app: parentDiv },
        });
        const game = new h.GameCtor({ parent: 'app' });

        for (const key of expectedKeys) {
          expect(Object.prototype.hasOwnProperty.call(game, key), `${isSlim ? 'slim' : 'stock'} missing ${key}`).toBe(true);
        }
        expect(game.sound).toBeNull();
        expect(game.isBooted).toBe(true);
        expect(game.isRunning).toBe(true);
        expect(parentDiv.children).toContain(game.canvas);

        // Run a step through loopStartCallback
        const cb = h.getStats().loopStartCallback!;
        cb(100, 16.67);

        // Pause / resume idempotence
        game.pause();
        game.pause();
        cb(116, 16.67); // skipped while paused
        game.resume();
        game.resume();

        // Visibility events
        game.events.emit(CORE_EVENTS.HIDDEN);
        game.events.emit(CORE_EVENTS.VISIBLE);
        game.events.emit(CORE_EVENTS.BLUR);
        const focusAfterBlur = game.hasFocus;
        game.events.emit(CORE_EVENTS.FOCUS);
        const focusAfterFocus = game.hasFocus;

        const frame = game.getFrame();
        const time = game.getTime();

        // src/main.ts synchronous pagehide teardown contract:
        game.destroy(true);
        expect(game.pendingDestroy).toBe(true);
        expect(game.removeCanvas).toBe(true);
        expect(game.noReturn).toBe(false);
        if (game.isRunning === true && game.pendingDestroy === true) {
          game.step(0, 0);
        }

        return {
          callLog: h.callLog,
          emittedEvents: game.events.emitted.map((e) => [
            e.event,
            e.args.map((a) => (a && typeof a === 'object' ? '<obj>' : a)),
          ]),
          focusAfterBlur,
          focusAfterFocus,
          frame,
          time,
          pendingDestroyAfter: game.pendingDestroy,
          canvasRemovedFromParent: parentDiv.children.length === 0,
          poolTotalAfter: h.canvasPool.total(),
          stats: {
            sceneDestroyCalls: h.getStats().sceneDestroyCalls,
            rendererDestroyCalls: h.getStats().rendererDestroyCalls,
            loopDestroyCalls: h.getStats().loopDestroyCalls,
            pluginDestroyCalls: h.getStats().pluginDestroyCalls,
            corePluginsDestroyed: h.getStats().corePluginsDestroyed,
          },
        };
      };

      expect(runScenario(true, false)).toEqual(runScenario(false, false));
      expect(runScenario(true, true)).toEqual(runScenario(false, true));
    });

    it('matches stock AddToDOM parent modes, missing EventEmitter core abort, DOM.CreateDOMContainer fail-loud, removeCanvas=false, domContainer removal, and noReturn=true', () => {
      // 1. Missing EventEmitter core plugin
      for (const isSlim of [false, true]) {
        const h = createGameHarness(isSlim, { hasEventEmitterCore: false });
        const game = new h.GameCtor({});
        expect(game.isBooted).toBe(false);
        expect(h.warns).toEqual([['Aborting. Core Plugins missing.']]);
        expect(h.getStats().createRendererCalls).toBe(0);
      }

      // 2. AddToDOM parent modes: HTMLElement, missing ID fallback to body, parent: null skip
      const runAddToDom = (isSlim: boolean) => {
        const explicitEl = createMockElement('explicit');
        const h1 = createGameHarness(isSlim);
        const g1 = new h1.GameCtor({ parent: explicitEl });

        const h2 = createGameHarness(isSlim);
        const g2 = new h2.GameCtor({ parent: 'nonexistent-id' });

        const h3 = createGameHarness(isSlim);
        const g3 = new h3.GameCtor({ parent: null });

        return {
          explicitAttached: explicitEl.children.includes(g1.canvas!),
          fallbackToBody: h2.body.children.includes(g2.canvas!),
          nullParentSkipped: h3.body.children.length === 0 && g3.canvas!.parentNode === null,
        };
      };
      expect(runAddToDom(true)).toEqual(runAddToDom(false));

      // 3. DOM.CreateDOMContainer fail-loud when domCreateContainer=true + parent
      const hDom = createGameHarness(true, { parentById: { app: createMockElement('app') } });
      expect(() => new hDom.GameCtor({ parent: 'app', domCreateContainer: true })).toThrow(
        /\[Ashtide Phaser Slim\] DOM\.CreateDOMContainer is pruned/,
      );

      // 4. removeCanvas=false leaves canvas intact, domContainer is removed, and noReturn=true destroys core plugins
      const runDestroyFlags = (isSlim: boolean) => {
        const parentDiv = createMockElement('app');
        const domParent = createMockElement('dom-parent');
        const domContainer = createMockElement('dom-container');
        domParent.appendChild(domContainer);

        const h = createGameHarness(isSlim, {
          autoTexturesReadyOnBoot: true,
          parentById: { app: parentDiv },
          domContainer,
        });
        const game = new h.GameCtor({ parent: 'app' });
        game.destroy(false, true);
        expect(game.noReturn).toBe(true);
        game.step(0, 0);

        return {
          canvasStillAttached: parentDiv.children.includes(game.canvas!),
          poolTotal: h.canvasPool.total(),
          domContainerRemoved: domParent.children.length === 0,
          corePluginsDestroyed: h.getStats().corePluginsDestroyed,
        };
      };
      expect(runDestroyFlags(true)).toEqual(runDestroyFlags(false));
    });

    it('defers boot until DOMContentLoaded or window load when document.readyState is loading and removes listeners on fire', () => {
      for (const isSlim of [false, true]) {
        const h = createGameHarness(isSlim, { readyState: 'loading', autoTexturesReadyOnBoot: true });
        const game = new h.GameCtor({});
        expect(game.isBooted).toBe(false);
        expect(h.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(1);
        expect(h.winListeners.get('load')?.length ?? 0).toBe(1);

        h.mockDocument.fire('DOMContentLoaded');
        expect(game.isBooted).toBe(true);
        expect(game.isRunning).toBe(true);
        expect(h.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(0);
        expect(h.winListeners.get('load')?.length ?? 0).toBe(0);
      }
    });
  });

  describe('2. Core.Game upstream bug proofs (stock leaks/crashes vs slim isolation & idempotency)', () => {
    it('proves stock Game.runDestroy skips renderer/CanvasPool/DOM/loop teardown when scene.destroy throws, whereas slim runs ALL cleanup and rethrows', () => {
      const boom = new Error('scene destroy boom');
      const runCase = (isSlim: boolean) => {
        const parentDiv = createMockElement('app');
        const domParent = createMockElement('dom-parent');
        const domContainer = createMockElement('dom-container');
        domParent.appendChild(domContainer);

        const h = createGameHarness(isSlim, {
          autoTexturesReadyOnBoot: true,
          sceneDestroyError: boom,
          parentById: { app: parentDiv },
          domContainer,
        });
        const game = new h.GameCtor({ parent: 'app' });
        let destroyEventFired = false;
        game.events.once(CORE_EVENTS.DESTROY, () => {
          destroyEventFired = true;
        });

        game.destroy(true);
        let caught: unknown = null;
        try {
          game.step(0, 0);
        } catch (err) {
          caught = err;
        }

        return {
          caught,
          destroyEventFired,
          remainingListeners: game.events.totalListenerCount(),
          rendererDestroyCalls: h.getStats().rendererDestroyCalls,
          canvasRemovedFromDom: parentDiv.children.length === 0,
          poolTotal: h.canvasPool.total(),
          domContainerRemoved: domParent.children.length === 0,
          loopDestroyCalls: h.getStats().loopDestroyCalls,
          pendingDestroy: game.pendingDestroy,
        };
      };

      const stockRes = runCase(false);
      expect(stockRes.caught).toBe(boom);
      expect(stockRes.destroyEventFired).toBe(false);
      expect(stockRes.rendererDestroyCalls).toBe(0); // GPU leak!
      expect(stockRes.canvasRemovedFromDom).toBe(false);
      expect(stockRes.poolTotal).toBe(1); // CanvasPool leak!
      expect(stockRes.domContainerRemoved).toBe(false);
      expect(stockRes.loopDestroyCalls).toBe(0); // RAF leak!
      expect(stockRes.pendingDestroy).toBe(true); // Infinite throw loop on next RAF!

      const slimRes = runCase(true);
      expect(slimRes.caught).toBe(boom);
      expect(slimRes.destroyEventFired).toBe(true);
      expect(slimRes.remainingListeners).toBe(0);
      expect(slimRes.rendererDestroyCalls).toBe(1);
      expect(slimRes.canvasRemovedFromDom).toBe(true);
      expect(slimRes.poolTotal).toBe(0);
      expect(slimRes.domContainerRemoved).toBe(true);
      expect(slimRes.loopDestroyCalls).toBe(1);
      expect(slimRes.pendingDestroy).toBe(false);
    });

    it('proves stock Game.runDestroy skips removeAllListeners/renderer/CanvasPool/DOM/loop teardown when Events.DESTROY throws, whereas slim completes ALL cleanup and rethrows', () => {
      const boom = new Error('destroy listener boom');
      const runCase = (isSlim: boolean) => {
        const parentDiv = createMockElement('app');
        const h = createGameHarness(isSlim, {
          autoTexturesReadyOnBoot: true,
          parentById: { app: parentDiv },
        });
        const game = new h.GameCtor({ parent: 'app' });
        game.events.once(CORE_EVENTS.DESTROY, () => {
          throw boom;
        });

        game.destroy(true);
        let caught: unknown = null;
        try {
          game.step(0, 0);
        } catch (err) {
          caught = err;
        }

        return {
          caught,
          removeAllCalls: game.events.removeAllCalls,
          rendererDestroyCalls: h.getStats().rendererDestroyCalls,
          canvasRemoved: parentDiv.children.length === 0,
          poolTotal: h.canvasPool.total(),
          loopDestroyCalls: h.getStats().loopDestroyCalls,
          pendingDestroy: game.pendingDestroy,
        };
      };

      const stockRes = runCase(false);
      expect(stockRes.caught).toBe(boom);
      expect(stockRes.removeAllCalls).toBe(0);
      expect(stockRes.rendererDestroyCalls).toBe(0);
      expect(stockRes.canvasRemoved).toBe(false);
      expect(stockRes.poolTotal).toBe(1);
      expect(stockRes.loopDestroyCalls).toBe(0);
      expect(stockRes.pendingDestroy).toBe(true);

      const slimRes = runCase(true);
      expect(slimRes.caught).toBe(boom);
      expect(slimRes.removeAllCalls).toBe(1);
      expect(slimRes.rendererDestroyCalls).toBe(1);
      expect(slimRes.canvasRemoved).toBe(true);
      expect(slimRes.poolTotal).toBe(0);
      expect(slimRes.loopDestroyCalls).toBe(1);
      expect(slimRes.pendingDestroy).toBe(false);
    });

    it('[R221-1 P1] tears down VisibilityHandler DOM/window listeners and CacheManager even when an earlier Events.DESTROY listener throws', () => {
      const boom = new Error('earlier destroy listener boom');
      const docListeners = new Map<string, Array<{ fn: (...args: unknown[]) => void; capture: boolean }>>();
      const mockDocument: Record<string, unknown> = {
        readyState: 'complete',
        hidden: false,
        body: createMockElement('body'),
        getElementById: () => null,
        addEventListener(type: string, fn: (...args: unknown[]) => void, capture = false) {
          const list = docListeners.get(type) ?? [];
          list.push({ fn, capture: Boolean(capture) });
          docListeners.set(type, list);
        },
        removeEventListener(type: string, fn: (...args: unknown[]) => void, capture = false) {
          const list = docListeners.get(type);
          if (!list) return;
          const kept = list.filter((e) => e.fn !== fn || e.capture !== Boolean(capture));
          if (kept.length === 0) docListeners.delete(type);
          else docListeners.set(type, kept);
        },
      };
      const mockWindow: Record<string, unknown> = {
        onblur: null,
        onfocus: null,
        focus: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      const canvasPool = createMockCanvasPool();
      const deviceStub = { os: { cordova: false } };
      const realSlimVisibility = loadCjsModule(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-visibility-handler.cjs'),
        {
          globals: { document: mockDocument, window: mockWindow },
          overrides: { 'phaser/src/core/events/index.js': CORE_EVENTS },
        },
      );
      const realSlimCache = loadCjsModule(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-cache-manager.cjs'),
      );

      function StubConfig(this: Record<string, unknown>) {
        this.parent = undefined;
        this.domCreateContainer = false;
        this.sceneConfig = [];
        this.fps = {};
        this.autoFocus = false;
        this.renderType = PHASER_CONST.HEADLESS;
        this.preBoot = () => undefined;
        this.postBoot = () => undefined;
      }
      function StubManager(this: Record<string, unknown>, game: unknown) {
        this.game = game;
      }
      function StubTextureManager(this: Record<string, unknown>, game: GameInstanceLike) {
        const em = new MiniEmitter();
        this.on = em.on.bind(em);
        this.once = em.once.bind(em);
        this.off = em.off.bind(em);
        this.emit = em.emit.bind(em);
        this.game = game;
        game.events.once(CORE_EVENTS.BOOT, () => em.emit(TEXTURE_EVENTS.READY));
      }
      function StubTimeStep(this: Record<string, unknown>) {
        this.start = () => undefined;
        this.destroy = () => undefined;
      }
      function StubScale(this: Record<string, unknown>, game: unknown) {
        this.game = game;
        this.preBoot = () => undefined;
        this.destroy = () => {
          this.game = null;
        };
      }
      function StubScene(this: Record<string, unknown>) {
        this.destroy = () => undefined;
      }

      const SlimGame = loadCjsModule(PHASER_SLIM_GAME, {
        globals: { document: mockDocument, window: mockWindow },
        overrides: {
          'eventemitter3': MiniEmitter,
          'phaser/src/events/EventEmitter.js': MiniEmitter,
          'phaser/src/animations/AnimationManager.js': StubManager,
          'phaser/src/cache/CacheManager.js': realSlimCache,
          'phaser/src/display/canvas/CanvasPool.js': canvasPool,
          'phaser/src/core/Config.js': StubConfig,
          'phaser/src/core/CreateRenderer.js': () => undefined,
          'phaser/src/data/DataManager.js': StubManager,
          'phaser/src/device/index.js': deviceStub,
          'phaser/src/input/InputManager.js': StubManager,
          'phaser/src/plugins/PluginCache.js': { hasCore: () => true },
          'phaser/src/plugins/PluginManager.js': StubManager,
          'phaser/src/scale/ScaleManager.js': StubScale,
          'phaser/src/scene/SceneManager.js': StubScene,
          'phaser/src/textures/TextureManager.js': StubTextureManager,
          'phaser/src/core/TimeStep.js': StubTimeStep,
          'phaser/src/core/VisibilityHandler.js': realSlimVisibility,
        },
      }) as new (cfg?: Record<string, unknown>) => GameInstanceLike;

      // Register a throwing DESTROY listener BEFORE VisibilityHandler (and prepend ahead of CacheManager)
      const game = new SlimGame({});
      expect(docListeners.get('visibilitychange')?.length).toBe(1);
      expect(typeof mockWindow.onblur).toBe('function');
      expect(typeof mockWindow.onfocus).toBe('function');
      expect(game.cache.game).toBe(game);

      const destroyList = game.events.listeners.get(CORE_EVENTS.DESTROY) ?? [];
      destroyList.unshift({
        fn: () => {
          throw boom;
        },
        ctx: undefined,
        once: true,
      });
      game.events.listeners.set(CORE_EVENTS.DESTROY, destroyList);

      game.destroy(true);
      let caught: unknown = null;
      try {
        game.step(0, 0);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBe(boom);
      expect(docListeners.get('visibilitychange')?.length ?? 0).toBe(0);
      expect(mockWindow.onblur).toBeNull();
      expect(mockWindow.onfocus).toBeNull();
      expect(game.cache.game).toBeNull();
      expect(game.cache.json).toBeNull();
    });

    it('[R225-3 P1 & R225-4 P2] direct boot() detaches pending DOMContentLoaded/load listeners, and Game.prototype.constructor/destroy match stock descriptors & arity', () => {
      const hStock = createGameHarness(false, { readyState: 'loading' });
      const hSlim = createGameHarness(true, { readyState: 'loading' });

      // [R225-4] Game.prototype.constructor must be non-enumerable (no for..in / Object.keys leak) and destroy.length === 2
      const stockCtorDesc = Object.getOwnPropertyDescriptor(hStock.GameCtor.prototype, 'constructor');
      const slimCtorDesc = Object.getOwnPropertyDescriptor(hSlim.GameCtor.prototype, 'constructor');
      expect(slimCtorDesc?.enumerable).toBe(false);
      expect(slimCtorDesc?.enumerable).toBe(stockCtorDesc?.enumerable);
      expect(Object.keys(hSlim.GameCtor.prototype)).not.toContain('constructor');
      expect(hSlim.GameCtor.prototype.destroy.length).toBe(hStock.GameCtor.prototype.destroy.length);
      expect(hSlim.GameCtor.prototype.destroy.length).toBe(2);

      // [R225-3] Calling boot() directly while readyState === 'loading' MUST detach both DOMContentLoaded and load listeners
      const g = new hSlim.GameCtor({});
      expect(hSlim.docListeners.get('DOMContentLoaded')?.length).toBe(1);
      expect(hSlim.winListeners.get('load')?.length).toBe(1);
      g.boot();
      expect(hSlim.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(0);
      expect(hSlim.winListeners.get('load')?.length ?? 0).toBe(0);
      g.destroy(true, false);
      g.runDestroy();
      expect(hSlim.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(0);
      expect(hSlim.winListeners.get('load')?.length ?? 0).toBe(0);
    });

    it('[R230-1 & R230-2 P1] cleans up VisibilityHandler if runDestroy finishes inside window.focus() after throwing DESTROY, and halts boot() after scale.preBoot/CreateRenderer/addToDOM', () => {
      // [R230-1] Synchronous destroy()+step(0,0) inside window.focus() with an earlier throwing Events.DESTROY listener (isolated by browser focus)
      const docListeners = new Map<string, Array<{ fn: (...args: unknown[]) => void; capture: boolean }>>();
      const mockDocument: Record<string, unknown> = {
        readyState: 'complete',
        hidden: false,
        body: createMockElement('body'),
        getElementById: () => null,
        addEventListener(type: string, fn: (...args: unknown[]) => void, capture = false) {
          const list = docListeners.get(type) ?? [];
          list.push({ fn, capture: Boolean(capture) });
          docListeners.set(type, list);
        },
        removeEventListener(type: string, fn: (...args: unknown[]) => void, capture = false) {
          const list = docListeners.get(type);
          if (!list) return;
          const kept = list.filter((e) => e.fn !== fn || e.capture !== Boolean(capture));
          if (kept.length === 0) docListeners.delete(type);
          else docListeners.set(type, kept);
        },
      };
      let gameRef: GameInstanceLike | null = null;
      const mockWindow: Record<string, unknown> = {
        onblur: null,
        onfocus: null,
        focus: () => {
          try {
            gameRef?.destroy(true, false);
            gameRef?.step(0, 0);
          } catch {
            // Browsers isolate exceptions thrown by focus listeners from window.focus()
          }
        },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      const realSlimVisibility = loadCjsModule(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-visibility-handler.cjs'),
        {
          globals: { document: mockDocument, window: mockWindow },
          overrides: { 'phaser/src/core/events/index.js': CORE_EVENTS },
        },
      );
      const canvasPool1 = createMockCanvasPool();
      function StubConfig1(this: Record<string, unknown>) {
        this.parent = undefined;
        this.domCreateContainer = false;
        this.sceneConfig = [];
        this.fps = {};
        this.autoFocus = true;
        this.renderType = PHASER_CONST.HEADLESS;
        this.preBoot = () => undefined;
        this.postBoot = (g: GameInstanceLike) => {
          gameRef = g;
          g.events.once(CORE_EVENTS.DESTROY, () => {
            throw new Error('r230-1-earlier-destroy-boom');
          });
        };
      }
      function StubMgr(this: Record<string, unknown>, game: unknown) {
        this.game = game;
      }
      function StubTexMgr(this: Record<string, unknown>, game: GameInstanceLike) {
        const em = new MiniEmitter();
        this.on = em.on.bind(em);
        this.once = em.once.bind(em);
        this.off = em.off.bind(em);
        this.emit = em.emit.bind(em);
        this.game = game;
        game.events.once(CORE_EVENTS.BOOT, () => em.emit(TEXTURE_EVENTS.READY));
      }
      function StubLoop(this: Record<string, unknown>) {
        this.start = () => undefined;
        this.destroy = () => undefined;
      }
      function StubScale(this: Record<string, unknown>, game: unknown) {
        this.game = game;
        this.preBoot = () => undefined;
        this.destroy = () => {
          this.game = null;
        };
      }
      function StubScene(this: Record<string, unknown>) {
        this.destroy = () => undefined;
      }
      const SlimGame1 = loadCjsModule(PHASER_SLIM_GAME, {
        globals: { document: mockDocument, window: mockWindow },
        overrides: {
          'eventemitter3': MiniEmitter,
          'phaser/src/events/EventEmitter.js': MiniEmitter,
          'phaser/src/animations/AnimationManager.js': StubMgr,
          'phaser/src/cache/CacheManager.js': StubMgr,
          'phaser/src/display/canvas/CanvasPool.js': canvasPool1,
          'phaser/src/core/Config.js': StubConfig1,
          'phaser/src/core/CreateRenderer.js': () => undefined,
          'phaser/src/data/DataManager.js': StubMgr,
          'phaser/src/device/index.js': { os: { cordova: false } },
          'phaser/src/input/InputManager.js': StubMgr,
          'phaser/src/plugins/PluginCache.js': { hasCore: () => true },
          'phaser/src/plugins/PluginManager.js': StubMgr,
          'phaser/src/scale/ScaleManager.js': StubScale,
          'phaser/src/scene/SceneManager.js': StubScene,
          'phaser/src/textures/TextureManager.js': StubTexMgr,
          'phaser/src/core/TimeStep.js': StubLoop,
          'phaser/src/core/VisibilityHandler.js': realSlimVisibility,
        },
      }) as new (cfg?: Record<string, unknown>) => GameInstanceLike & Record<string, unknown>;

      const g1 = new SlimGame1({});
      expect(g1._d).toBe(2);
      expect(g1._v).toBeNull();
      expect(docListeners.get('visibilitychange')?.length ?? 0).toBe(0);
      expect(mockWindow.onblur).toBeNull();
      expect(mockWindow.onfocus).toBeNull();

      // [R230-2a] Synchronous destroy()+runDestroy() inside scale.preBoot() must abort boot() before CreateRenderer/addToDOM/textures.once
      let rendererCreated2a = 0;
      let texReadyListeners2a = 0;
      const body2a = createMockElement('body');
      const SlimGame2a = loadCjsModule(PHASER_SLIM_GAME, {
        globals: {
          document: { readyState: 'complete', body: body2a, getElementById: () => null },
          window: {},
        },
        overrides: {
          'eventemitter3': MiniEmitter,
          'phaser/src/events/EventEmitter.js': MiniEmitter,
          'phaser/src/animations/AnimationManager.js': StubMgr,
          'phaser/src/cache/CacheManager.js': StubMgr,
          'phaser/src/display/canvas/CanvasPool.js': createMockCanvasPool(),
          'phaser/src/core/Config.js': StubConfig1,
          'phaser/src/core/CreateRenderer.js': (g: GameInstanceLike) => {
            rendererCreated2a += 1;
            g.canvas = createMockElement('leaked-canvas');
          },
          'phaser/src/data/DataManager.js': StubMgr,
          'phaser/src/device/index.js': { os: { cordova: false } },
          'phaser/src/input/InputManager.js': StubMgr,
          'phaser/src/plugins/PluginCache.js': { hasCore: () => true },
          'phaser/src/plugins/PluginManager.js': StubMgr,
          'phaser/src/scale/ScaleManager.js': function ScaleDestroyInPreBoot(
            this: Record<string, unknown>,
            g: GameInstanceLike,
          ) {
            this.game = g;
            this.preBoot = () => {
              g.destroy(true, false);
              g.runDestroy();
            };
            this.destroy = () => {
              this.game = null;
            };
          },
          'phaser/src/scene/SceneManager.js': StubScene,
          'phaser/src/textures/TextureManager.js': function TexSpy(
            this: Record<string, unknown>,
            g: GameInstanceLike,
          ) {
            this.game = g;
            this.once = () => {
              texReadyListeners2a += 1;
            };
            this.off = () => undefined;
          },
          'phaser/src/core/TimeStep.js': StubLoop,
          'phaser/src/core/VisibilityHandler.js': () => undefined,
        },
      }) as new (cfg?: Record<string, unknown>) => GameInstanceLike & Record<string, unknown>;

      const g2a = new SlimGame2a({});
      expect(g2a._d).toBe(2);
      expect(rendererCreated2a).toBe(0);
      expect(body2a.children).toHaveLength(0);
      expect(texReadyListeners2a).toBe(0);

      // [R230-2b] Synchronous runDestroy() inside CreateRenderer BEFORE game.renderer is assigned must destroy the newly attached renderer & release CanvasPool
      let rendererDestroyed2b = 0;
      const pool2b = createMockCanvasPool();
      const body2b = createMockElement('body');
      const SlimGame2b = loadCjsModule(PHASER_SLIM_GAME, {
        globals: {
          document: { readyState: 'complete', body: body2b, getElementById: () => null },
          window: {},
        },
        overrides: {
          'eventemitter3': MiniEmitter,
          'phaser/src/events/EventEmitter.js': MiniEmitter,
          'phaser/src/animations/AnimationManager.js': StubMgr,
          'phaser/src/cache/CacheManager.js': StubMgr,
          'phaser/src/display/canvas/CanvasPool.js': pool2b,
          'phaser/src/core/Config.js': StubConfig1,
          'phaser/src/core/CreateRenderer.js': (g: GameInstanceLike) => {
            g.destroy(true, false);
            g.runDestroy();
            g.canvas = pool2b.create(g, 100, 100, PHASER_CONST.WEBGL);
            g.renderer = {
              destroy() {
                rendererDestroyed2b += 1;
              },
            };
          },
          'phaser/src/data/DataManager.js': StubMgr,
          'phaser/src/device/index.js': { os: { cordova: false } },
          'phaser/src/input/InputManager.js': StubMgr,
          'phaser/src/plugins/PluginCache.js': { hasCore: () => true },
          'phaser/src/plugins/PluginManager.js': StubMgr,
          'phaser/src/scale/ScaleManager.js': StubScale,
          'phaser/src/scene/SceneManager.js': StubScene,
          'phaser/src/textures/TextureManager.js': function TexSpy2b(
            this: Record<string, unknown>,
            g: GameInstanceLike,
          ) {
            this.game = g;
            this.once = () => {
              throw new Error('textures.once must not be called after CreateRenderer destroy');
            };
            this.off = () => undefined;
          },
          'phaser/src/core/TimeStep.js': StubLoop,
          'phaser/src/core/VisibilityHandler.js': () => undefined,
        },
      }) as new (cfg?: Record<string, unknown>) => GameInstanceLike & Record<string, unknown>;

      const g2b = new SlimGame2b({});
      expect(g2b._d).toBe(2);
      expect(rendererDestroyed2b).toBe(1);
      expect(pool2b.total()).toBe(0);
      expect(body2b.children).toHaveLength(0);
    });

    it('[R232-2 P1] Game.runDestroy() destroys real slim DataManager game.registry so parent and separate EventEmitter listeners do not leak', () => {
      const SlimDataManager = loadCjsModule(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-data-manager.cjs'),
        {
          overrides: {
            'phaser/src/utils/Class.js': loadCjsModule(
              resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'),
            ),
            'phaser/src/data/events/index.js': {
              CHANGE_DATA: 'changedata',
              CHANGE_DATA_KEY: 'changedata-',
              REMOVE_DATA: 'removedata',
              SET_DATA: 'setdata',
            },
          },
        },
      );
      const StubMgr = function (this: Record<string, unknown>, g: unknown) {
        this.game = g;
        this.destroyed = 0;
        this.destroy = () => {
          this.destroyed = (this.destroyed as number) + 1;
        };
      };
      let loopDestroyed = 0;
      const StubLoop = function (this: Record<string, unknown>, g: unknown) {
        this.game = g;
        this.start = () => undefined;
        this.destroy = () => {
          loopDestroyed += 1;
        };
      };
      const StubConfig = function (this: Record<string, unknown>) {
        this.sceneConfig = null;
        this.fps = {};
        this.parent = null;
        this.domCreateContainer = false;
        this.preBoot = () => undefined;
        this.postBoot = () => undefined;
      };
      const SlimGameReg = loadCjsModule(PHASER_SLIM_GAME, {
        globals: {
          document: { readyState: 'loading', addEventListener: () => undefined, removeEventListener: () => undefined },
          window: { addEventListener: () => undefined, removeEventListener: () => undefined },
        },
        overrides: {
          'eventemitter3': MiniEmitter,
          'phaser/src/events/EventEmitter.js': MiniEmitter,
          'phaser/src/animations/AnimationManager.js': StubMgr,
          'phaser/src/cache/CacheManager.js': StubMgr,
          'phaser/src/display/canvas/CanvasPool.js': createMockCanvasPool(),
          'phaser/src/core/Config.js': StubConfig,
          'phaser/src/core/CreateRenderer.js': () => undefined,
          'phaser/src/data/DataManager.js': SlimDataManager,
          'phaser/src/device/index.js': { os: { cordova: false } },
          'phaser/src/input/InputManager.js': StubMgr,
          'phaser/src/plugins/PluginCache.js': { hasCore: () => true },
          'phaser/src/plugins/PluginManager.js': StubMgr,
          'phaser/src/scale/ScaleManager.js': StubMgr,
          'phaser/src/scene/SceneManager.js': StubMgr,
          'phaser/src/textures/TextureManager.js': StubMgr,
          'phaser/src/core/TimeStep.js': StubLoop,
          'phaser/src/core/VisibilityHandler.js': () => undefined,
        },
      }) as new (cfg?: Record<string, unknown>) => GameInstanceLike & Record<string, unknown>;

      const g = new SlimGameReg({});
      const reg = g.registry as {
        parent: unknown;
        events: InstanceType<typeof MiniEmitter> | null;
        destroy: () => void;
      };
      const regEvents = reg.events!;
      expect(reg.parent).toBe(g);
      expect(regEvents.listenerCount('destroy')).toBe(1);

      g.runDestroy();
      expect(reg.parent).toBeNull();
      expect(reg.events).toBeNull();
      expect(regEvents.listenerCount('destroy')).toBe(0);
      expect(loopDestroyed).toBe(1);

      // Throwing registry.destroy must still complete loop teardown and rethrow
      const gFail = new SlimGameReg({});
      (gFail.registry as { destroy: () => void }).destroy = () => {
        throw new Error('registry-destroy-boom');
      };
      expect(() => gFail.runDestroy()).toThrow('registry-destroy-boom');
      expect(loopDestroyed).toBe(2);
    });

    it('proves slim runDestroy is idempotent & re-entrancy safe, aborts pre-boot & in-boot destroy cleanly, and guards all post-destroy calls', () => {
      // A. Repeat & re-entrant runDestroy (stock crashes on repeat loop.destroy)
      const hStock = createGameHarness(false, { autoTexturesReadyOnBoot: true });
      const stockGame = new hStock.GameCtor({});
      stockGame.destroy(true);
      stockGame.step(0, 0);
      expect(() => stockGame.runDestroy()).toThrow(TypeError);

      const hSlim = createGameHarness(true, { autoTexturesReadyOnBoot: true });
      const slimGame = new hSlim.GameCtor({});
      slimGame.events.on(CORE_EVENTS.DESTROY, () => {
        // Re-entrant destroy & runDestroy during DESTROY must be no-ops
        slimGame.destroy(false, true);
        slimGame.runDestroy();
      });
      slimGame.destroy(true, false);
      slimGame.step(0, 0);
      expect(slimGame.isRunning).toBe(false);
      expect(slimGame.pendingDestroy).toBe(false);
      expect(() => slimGame.runDestroy()).not.toThrow();
      expect(hSlim.getStats().sceneDestroyCalls).toBe(1);
      expect(hSlim.getStats().rendererDestroyCalls).toBe(1);
      expect(hSlim.getStats().loopDestroyCalls).toBe(1);

      // Post-destroy lifecycle & query methods must NEVER crash or re-arm state
      expect(() => {
        slimGame.destroy(true);
        slimGame.boot();
        slimGame.texturesReady();
        slimGame.start();
        slimGame.step(200, 16);
        slimGame.headlessStep(200, 16);
        slimGame.onHidden();
        slimGame.pause();
        slimGame.onVisible();
        slimGame.resume();
        slimGame.onBlur();
        slimGame.onFocus();
        expect(slimGame.getFrame()).toBe(42);
        expect(slimGame.getTime()).toBe(1234.5);
      }).not.toThrow();
      expect(slimGame.pendingDestroy).toBe(false);
      expect(slimGame.isRunning).toBe(false);

      // B. Pre-boot destroy() before DOMContentLoaded: stock still boots renderer & loop; slim aborts boot cleanly!
      const hStockPre = createGameHarness(false, { readyState: 'loading', autoTexturesReadyOnBoot: true });
      const stockPre = new hStockPre.GameCtor({});
      stockPre.destroy(true, true);
      hStockPre.mockDocument.fire('DOMContentLoaded');
      expect(hStockPre.getStats().createRendererCalls).toBe(1); // Stock wasted WebGL boot!

      const hSlimPre = createGameHarness(true, { readyState: 'loading', autoTexturesReadyOnBoot: true });
      const slimPre = new hSlimPre.GameCtor({});
      slimPre.destroy(true, true);
      hSlimPre.mockDocument.fire('DOMContentLoaded');
      expect(slimPre.isBooted).toBe(false);
      expect(slimPre.isRunning).toBe(false);
      expect(slimPre.pendingDestroy).toBe(false);
      expect(hSlimPre.getStats().createRendererCalls).toBe(0);
      expect(hSlimPre.getStats().visibilityHandlerCalls).toBe(0);
      expect(hSlimPre.getStats().sceneDestroyCalls).toBe(1);
      expect(hSlimPre.getStats().loopDestroyCalls).toBe(1);
      expect(hSlimPre.getStats().corePluginsDestroyed).toBe(1); // noReturn honored pre-boot!

      // C. Pre-boot direct runDestroy immediately cancels dangling DOMContentLoaded / load listeners
      const hCancel = createGameHarness(true, { readyState: 'loading' });
      const cancelGame = new hCancel.GameCtor({});
      expect(hCancel.docListeners.get('DOMContentLoaded')?.length).toBe(1);
      expect(hCancel.winListeners.get('load')?.length).toBe(1);
      cancelGame.runDestroy();
      expect(hCancel.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(0);
      expect(hCancel.winListeners.get('load')?.length ?? 0).toBe(0);
      cancelGame.boot();
      expect(hCancel.getStats().createRendererCalls).toBe(0);

      // D. In-boot destroy inside preBoot & inside Events.BOOT aborts cleanly without starting RAF
      const hPreBoot = createGameHarness(true, { readyState: 'complete' });
      const gPreBoot = new hPreBoot.GameCtor({
        preBoot: (g: GameInstanceLike) => {
          g.destroy(true, true);
        },
      });
      expect(hPreBoot.getStats().createRendererCalls).toBe(0);
      expect(gPreBoot.pendingDestroy).toBe(false);
      expect(hPreBoot.getStats().loopDestroyCalls).toBe(1);
      // [R214-1] noReturn = true & plugins.destroy() MUST run even when destroy() aborts inside preBoot
      expect(hPreBoot.getStats().pluginDestroyCalls).toBe(1);
      expect(hPreBoot.getStats().corePluginsDestroyed).toBe(1);

      // [R214-1b] Throwing earlier Events.DESTROY listener MUST NOT skip plugins.destroy() / noReturn
      const hDestroyThrow = createGameHarness(true, {
        readyState: 'complete',
        autoTexturesReadyOnBoot: true,
      });
      const gDestroyThrow = new hDestroyThrow.GameCtor({});
      gDestroyThrow.events.listeners.get(CORE_EVENTS.DESTROY)?.unshift({
        fn: () => {
          throw new Error('early-destroy-listener-boom');
        },
        ctx: undefined,
        once: true,
      });
      gDestroyThrow.destroy(true, true);
      expect(() => gDestroyThrow.step(0, 0)).toThrow('early-destroy-listener-boom');
      expect(hDestroyThrow.getStats().pluginDestroyCalls).toBe(1);
      expect(hDestroyThrow.getStats().corePluginsDestroyed).toBe(1);

      // [R214-2] Synchronous runDestroy() inside PRE_STEP, PRE_RENDER, or scene.render MUST halt remaining step/render hooks
      for (const stage of ['prestep', 'prerender', 'scenerender'] as const) {
        const hStepRe = createGameHarness(true, {
          readyState: 'complete',
          autoTexturesReadyOnBoot: true,
        });
        const gStepRe = new hStepRe.GameCtor({});
        hStepRe.callLog.length = 0;
        if (stage === 'prestep') {
          gStepRe.events.once(CORE_EVENTS.PRE_STEP, () => {
            gStepRe.destroy(true);
            gStepRe.step(0, 0);
          });
        } else if (stage === 'prerender') {
          gStepRe.events.once(CORE_EVENTS.PRE_RENDER, () => {
            gStepRe.destroy(true);
            gStepRe.step(0, 0);
          });
        } else {
          const origRender = gStepRe.scene.render as (r: unknown) => void;
          gStepRe.scene.render = (r: unknown) => {
            origRender(r);
            gStepRe.destroy(true);
            gStepRe.step(0, 0);
          };
        }
        gStepRe.step(10, 16);
        if (stage === 'prestep') {
          expect(hStepRe.callLog.some((e) => e.startsWith('scene.update'))).toBe(false);
          expect(hStepRe.callLog.includes('renderer.preRender')).toBe(false);
        }
        if (stage === 'prerender') {
          expect(hStepRe.callLog.some((e) => e.startsWith('scene.render'))).toBe(false);
          expect(hStepRe.callLog.includes('renderer.postRender')).toBe(false);
        }
        if (stage === 'scenerender') {
          expect(hStepRe.callLog.includes('renderer.postRender')).toBe(false);
        }
      }

      // [R214-3] DOM.CreateDOMContainer fail-loud MUST throw BEFORE CreateRenderer (0 CanvasPool/renderer leaks)
      const hDomFail = createGameHarness(true, { readyState: 'complete' });
      expect(() => new hDomFail.GameCtor({ parent: 'app', domCreateContainer: true })).toThrow(
        /DOM\.CreateDOMContainer/,
      );
      expect(hDomFail.getStats().createRendererCalls).toBe(0);
      expect(hDomFail.canvasPool.total()).toBe(0);

      // [R214-4] onDOMReady rolls back DOMContentLoaded if window.addEventListener throws, and isolates throwing removeEventListener
      const hOnDomAddFail = createGameHarness(true, { readyState: 'loading' });
      const origWinAdd = hOnDomAddFail.mockWindow.addEventListener;
      hOnDomAddFail.mockWindow.addEventListener = () => {
        throw new Error('win-add-boom');
      };
      expect(() => new hOnDomAddFail.GameCtor({})).toThrow('win-add-boom');
      expect(hOnDomAddFail.docListeners.get('DOMContentLoaded')?.length ?? 0).toBe(0);
      hOnDomAddFail.mockWindow.addEventListener = origWinAdd;

      const hOnDomRmFail = createGameHarness(true, { readyState: 'loading' });
      const gRmFail = new hOnDomRmFail.GameCtor({});
      hOnDomRmFail.mockDocument.removeEventListener = () => {
        throw new Error('doc-rm-boom');
      };
      expect(() => gRmFail.runDestroy()).toThrow('doc-rm-boom');
      expect(hOnDomRmFail.winListeners.get('load')?.length ?? 0).toBe(0);

      const hInBoot = createGameHarness(true, { readyState: 'loading' });
      const gInBoot = new hInBoot.GameCtor({});
      gInBoot.events.once(CORE_EVENTS.BOOT, () => {
        gInBoot.destroy(true);
      });
      hInBoot.mockDocument.fire('DOMContentLoaded');
      expect(gInBoot.pendingDestroy).toBe(false);
      expect(gInBoot.isRunning).toBe(false);
      expect(hInBoot.getStats().rendererDestroyCalls).toBe(1);
      expect(hInBoot.getStats().loopDestroyCalls).toBe(1);
      expect(hInBoot.canvasPool.total()).toBe(0);
    });

    it('never directly requires eventemitter3 in any of the three new production slim .cjs files', () => {
      for (const file of [PHASER_SLIM_GAME, PHASER_SLIM_CREATE_RENDERER, PHASER_SLIM_MEASURE_TEXT]) {
        const src = readFileSync(file, 'utf8');
        expect(src).not.toMatch(/require\(\s*['"]eventemitter3['"]\s*\)/);
      }
    });
  });

  describe('3. Core.CreateRenderer differential parity & CanvasPool rollback leak proof', () => {
    function loadCreateRenderer(
      isSlim: boolean,
      opts: {
        webGL?: boolean;
        canvas?: boolean;
        webglError?: Error;
        canvasError?: Error;
        canvasPool?: MockCanvasPool;
      } = {},
    ) {
      const pool = opts.canvasPool ?? createMockCanvasPool();
      const webglCalls: unknown[] = [];
      const canvasCalls: unknown[] = [];
      const features = {
        webGL: opts.webGL ?? true,
        canvas: opts.canvas ?? true,
      };

      function MockWebGLRenderer(this: Record<string, unknown>, game: unknown) {
        webglCalls.push(game);
        if (opts.webglError) throw opts.webglError;
        this.kind = 'webgl';
        this.game = game;
      }

      function MockCanvasRenderer(this: Record<string, unknown>, game: unknown) {
        canvasCalls.push(game);
        if (opts.canvasError) throw opts.canvasError;
        this.kind = 'canvas';
        this.game = game;
        this.gameContext = { kind: '2d-ctx' };
      }

      const fn = loadCjsModule(isSlim ? PHASER_SLIM_CREATE_RENDERER : STOCK_CREATE_RENDERER, {
        globals: {
          WEBGL_RENDERER: true,
          CANVAS_RENDERER: true,
        },
        overrides: {
          'phaser/src/display/canvas/CanvasPool.js': pool,
          'phaser/src/device/Features.js': features,
          'phaser/src/renderer/webgl/WebGLRenderer.js': MockWebGLRenderer,
          'phaser/src/renderer/canvas/CanvasRenderer.js': MockCanvasRenderer,
        },
      }) as (game: Record<string, unknown>) => void;

      return { fn, pool, webglCalls, canvasCalls };
    }

    it('matches stock CreateRenderer across AUTO/WEBGL/CANVAS/HEADLESS, capability errors, custom canvas, canvasStyle, and pixel-art crisp interpolation', () => {
      const runMatrix = (isSlim: boolean) => {
        // 1. customEnvironment / canvas + AUTO throws
        const m1 = loadCreateRenderer(isSlim);
        let customEnvErr = '';
        try {
          m1.fn({ config: { customEnvironment: true, renderType: PHASER_CONST.AUTO }, scale: { baseSize: { width: 10, height: 10 } } });
        } catch (e) {
          customEnvErr = (e as Error).message;
        }
        let customCanvasErr = '';
        try {
          m1.fn({ config: { canvas: createMockElement(), renderType: PHASER_CONST.AUTO }, scale: { baseSize: { width: 10, height: 10 } } });
        } catch (e) {
          customCanvasErr = (e as Error).message;
        }

        // 2. AUTO -> WEBGL when Features.webGL=true
        const mWebgl = loadCreateRenderer(isSlim, { webGL: true, canvas: true });
        const gWebgl: Record<string, unknown> = {
          config: { renderType: PHASER_CONST.AUTO, antialias: true },
          scale: { baseSize: { width: 640, height: 360 } },
          canvas: null,
          renderer: null,
          context: null,
        };
        mWebgl.fn(gWebgl);

        // 3. AUTO -> CANVAS when Features.webGL=false, antialias=false (records exact image-rendering sequence)
        const imageRenderingLog: string[] = [];
        const crispPool = createMockCanvasPool(() => {
          const el = createMockElement('crisp');
          const rawStyle: Record<string, unknown> = {};
          el.style = new Proxy(rawStyle, {
            set(target, prop, value) {
              if (prop === 'image-rendering') imageRenderingLog.push(String(value));
              target[String(prop)] = value;
              return true;
            },
          });
          return el;
        });
        const mCanvas = loadCreateRenderer(isSlim, { webGL: false, canvas: true, canvasPool: crispPool });
        const gCanvas: Record<string, unknown> = {
          config: { renderType: PHASER_CONST.AUTO, antialias: false },
          scale: { baseSize: { width: 320, height: 240 } },
          canvas: null,
          renderer: null,
          context: null,
        };
        mCanvas.fn(gCanvas);

        // 4. Capability & unknown rendererType throws
        const mNoGl = loadCreateRenderer(isSlim, { webGL: false, canvas: false });
        const catchMsg = (cfg: Record<string, unknown>) => {
          try {
            mNoGl.fn({ config: cfg, scale: { baseSize: { width: 10, height: 10 } } });
            return '';
          } catch (e) {
            return (e as Error).message;
          }
        };
        const noWebglErr = catchMsg({ renderType: PHASER_CONST.WEBGL });
        const noCanvasErr = catchMsg({ renderType: PHASER_CONST.CANVAS });
        const unknownErr = catchMsg({ renderType: 99 });

        // 5. Supplied config.canvas + canvasStyle + HEADLESS early return
        const suppliedCanvas = createMockElement('user-canvas');
        const mHeadless = loadCreateRenderer(isSlim);
        const gHeadless: Record<string, unknown> = {
          config: {
            renderType: PHASER_CONST.HEADLESS,
            antialias: true,
            canvas: suppliedCanvas,
            canvasStyle: 'display:block',
          },
          scale: { baseSize: { width: 400, height: 300 } },
          canvas: null,
          renderer: null,
          context: null,
        };
        mHeadless.fn(gHeadless);

        return {
          customEnvErr,
          customCanvasErr,
          webglType: (gWebgl.config as { renderType: number }).renderType,
          webglRendererKind: (gWebgl.renderer as { kind: string }).kind,
          webglCanvasDims: [(gWebgl.canvas as MockElement).width, (gWebgl.canvas as MockElement).height],
          canvasType: (gCanvas.config as { renderType: number }).renderType,
          canvasRendererKind: (gCanvas.renderer as { kind: string }).kind,
          canvasContext: gCanvas.context,
          disableSmoothingCalls: crispPool.disableSmoothingCalls,
          imageRenderingLog,
          msInterpolationMode: ((gCanvas.canvas as MockElement).style as Record<string, unknown>).msInterpolationMode,
          noWebglErr,
          noCanvasErr,
          unknownErr,
          headlessCanvasIsSupplied: gHeadless.canvas === suppliedCanvas,
          headlessDims: [suppliedCanvas.width, suppliedCanvas.height],
          headlessStyle: suppliedCanvas.style,
          headlessPoolCreates: mHeadless.pool.createCalls.length,
          headlessRenderer: gHeadless.renderer,
        };
      };

      expect(runMatrix(true)).toEqual(runMatrix(false));
    });

    it('proves stock CreateRenderer leaks CanvasPool entry when WebGLRenderer or CanvasRenderer throws, whereas slim rolls back cleanly (and spares user-owned config.canvas)', () => {
      const glErr = new Error('WebGL context lost during init');
      const runThrow = (isSlim: boolean, renderType: number, withUserCanvas: boolean) => {
        const userCanvas = withUserCanvas ? createMockElement('owned') : undefined;
        const m = loadCreateRenderer(isSlim, {
          webGL: true,
          canvas: true,
          webglError: renderType === PHASER_CONST.WEBGL ? glErr : undefined,
          canvasError: renderType === PHASER_CONST.CANVAS ? glErr : undefined,
        });
        const game: Record<string, unknown> = {
          config: { renderType, antialias: true, canvas: userCanvas },
          scale: { baseSize: { width: 800, height: 600 } },
          canvas: null,
          renderer: null,
          context: null,
        };
        let caught: unknown = null;
        try {
          m.fn(game);
        } catch (err) {
          caught = err;
        }
        return {
          caught,
          poolTotal: m.pool.total(),
          removeCalls: m.pool.removeCalls.length,
          gameCanvas: game.canvas,
        };
      };

      // Stock leaks pooled canvas on WebGLRenderer & CanvasRenderer throw
      const stockGl = runThrow(false, PHASER_CONST.WEBGL, false);
      expect(stockGl.caught).toBe(glErr);
      expect(stockGl.poolTotal).toBe(1);
      expect(stockGl.removeCalls).toBe(0);
      expect(stockGl.gameCanvas).not.toBeNull();

      const stockCanvas = runThrow(false, PHASER_CONST.CANVAS, false);
      expect(stockCanvas.caught).toBe(glErr);
      expect(stockCanvas.poolTotal).toBe(1);
      expect(stockCanvas.removeCalls).toBe(0);

      // Slim rolls back pooled canvas and clears game.canvas
      const slimGl = runThrow(true, PHASER_CONST.WEBGL, false);
      expect(slimGl.caught).toBe(glErr);
      expect(slimGl.poolTotal).toBe(0);
      expect(slimGl.removeCalls).toBe(1);
      expect(slimGl.gameCanvas).toBeNull();

      const slimCanvas = runThrow(true, PHASER_CONST.CANVAS, false);
      expect(slimCanvas.caught).toBe(glErr);
      expect(slimCanvas.poolTotal).toBe(0);
      expect(slimCanvas.removeCalls).toBe(1);
      expect(slimCanvas.gameCanvas).toBeNull();

      // User-owned config.canvas MUST NOT be passed to CanvasPool.remove
      const slimOwned = runThrow(true, PHASER_CONST.WEBGL, true);
      expect(slimOwned.caught).toBe(glErr);
      expect(slimOwned.removeCalls).toBe(0);
      expect(slimOwned.gameCanvas).not.toBeNull();
    });
  });

  describe('4. GameObjects.MeasureText differential parity & CanvasPool leak proof', () => {
    function loadMeasureText(
      isSlim: boolean,
      getContextImpl: (canvas: Record<string, unknown>) => Record<string, unknown> | null,
      useRealSlimPool = false,
    ) {
      const mockDoc = {
        createElement() {
          const canvas: Record<string, unknown> = {
            width: 1,
            height: 1,
            getContext() {
              return getContextImpl(canvas);
            },
          };
          return canvas;
        },
      };

      const pool = useRealSlimPool
        ? (loadCjsModule(isSlim ? PHASER_SLIM_CANVAS_POOL : STOCK_CANVAS_POOL, {
            globals: { document: mockDoc },
          }) as { total: () => number; pool: Array<{ parent: unknown; canvas: unknown }> })
        : createMockCanvasPool(() => {
            const el = createMockElement('measure-canvas') as MockElement & {
              getContext?: () => Record<string, unknown> | null;
            };
            el.getContext = () => getContextImpl(el as unknown as Record<string, unknown>);
            return el;
          });

      const fn = loadCjsModule(isSlim ? PHASER_SLIM_MEASURE_TEXT : STOCK_MEASURE_TEXT, {
        globals: { document: mockDoc },
        overrides: {
          'phaser/src/display/canvas/CanvasPool.js': pool,
        },
      }) as (textStyle: Record<string, unknown>) => {
        ascent: number;
        descent: number;
        fontSize: number;
      };

      return { fn, pool };
    }

    it('matches stock MeasureText on actualBoundingBox fast path (incl. 0/0 metrics), pixel-scan fallback (ink, blank, edge rows), and null ImageData fallback', () => {
      const makeStyle = () => ({
        _font: '16px sans-serif',
        testString: '|MÉqgy',
        baselineX: 1.2,
        baselineY: 1.4,
        syncFont(_canvas: unknown, ctx: { font: string }) {
          ctx.font = this._font;
        },
      });

      const runAll = (isSlim: boolean) => {
        // 1. Modern fast path
        const fast = loadMeasureText(isSlim, () => ({
          font: '',
          measureText: () => ({ width: 40, actualBoundingBoxAscent: 14, actualBoundingBoxDescent: 4 }),
        }));
        const fastMetrics = fast.fn(makeStyle());

        // 2. Zero metrics fast path
        const zero = loadMeasureText(isSlim, () => ({
          font: '',
          measureText: () => ({ width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 }),
        }));
        const zeroMetrics = zero.fn(makeStyle());

        // 3. Pixel-scan fallback with ink on rows 4..16 inside a 10x20 buffer (baseline = floor(10 * 1.4) = 14)
        // Wait: width = ceil(8 * 1.2) = 10, height = 20, baseline = 14
        const makePixelCanvas = (inkRows: number[]) =>
          loadMeasureText(isSlim, () => ({
            font: '',
            fillStyle: '',
            textBaseline: '',
            measureText: () => ({ width: 8 }),
            fillRect() {},
            fillText() {},
            getImageData(_x: number, _y: number, w: number, h: number) {
              const data = new Uint8ClampedArray(w * h * 4);
              // Fill all pixels with pure red (#f00: R=255, G=0, B=0, A=255)
              for (let p = 0; p < data.length; p += 4) {
                data[p] = 255;
                data[p + 3] = 255;
              }
              for (const row of inkRows) {
                const offset = row * w * 4 + 4; // column 1 -> black ink (R=0)
                data[offset] = 0;
              }
              return { data };
            },
          }));

        const scanMid = makePixelCanvas([4, 16]).fn(makeStyle());
        const scanEdges = makePixelCanvas([0, 19]).fn(makeStyle());
        const scanBlank = makePixelCanvas([]).fn(makeStyle());

        // 4. Null getImageData fallback
        const nullImg = loadMeasureText(isSlim, () => ({
          font: '',
          fillStyle: '',
          textBaseline: '',
          measureText: () => ({ width: 8 }),
          fillRect() {},
          fillText() {},
          getImageData: () => null,
        }));
        const nullImgMetrics = nullImg.fn(makeStyle());

        return {
          fastMetrics,
          fastPoolLeft: fast.pool.total(),
          zeroMetrics,
          scanMid,
          scanEdges,
          scanBlank,
          nullImgMetrics,
          nullImgPoolLeft: nullImg.pool.total(),
        };
      };

      const slim = runAll(true);
      const stock = runAll(false);
      expect(slim).toEqual(stock);
      expect(slim.fastMetrics).toEqual({ ascent: 14, descent: 4, fontSize: 18 });
      expect(slim.zeroMetrics).toEqual({ ascent: 0, descent: 0, fontSize: 0 });
      expect(slim.scanMid).toEqual({ ascent: 10, descent: 3, fontSize: 13 });
      expect(slim.scanEdges).toEqual({ ascent: 14, descent: 6, fontSize: 20 });
      expect(slim.scanBlank).toEqual({ ascent: 0, descent: 0, fontSize: 0 });
      expect(slim.nullImgMetrics).toEqual({ ascent: 14, descent: 20, fontSize: 34 });
      expect(slim.fastPoolLeft).toBe(0);
      expect(slim.nullImgPoolLeft).toBe(0);
    });

    it('proves stock MeasureText leaks CanvasPool on syncFont/measureText/getImageData throw or null 2D context, whereas slim always releases via finally and tracks strict-mode ownership', () => {
      const boom = new Error('measureText boom');
      const runFailure = (
        isSlim: boolean,
        mode: 'syncFont' | 'measureText' | 'getImageData' | 'nullCtx',
      ) => {
        const loaded = loadMeasureText(
          isSlim,
          () =>
            mode === 'nullCtx'
              ? null
              : {
                  font: '',
                  fillStyle: '',
                  textBaseline: '',
                  measureText() {
                    if (mode === 'measureText') throw boom;
                    return { width: 10 };
                  },
                  fillRect() {},
                  fillText() {},
                  getImageData() {
                    if (mode === 'getImageData') throw boom;
                    return null;
                  },
                },
          true,
        );

        const style = {
          _font: '16px sans-serif',
          testString: '|MÉqgy',
          baselineX: 1.2,
          baselineY: 1.4,
          syncFont(_canvas: unknown, ctx: { font: string } | null) {
            if (mode === 'syncFont') throw boom;
            ctx!.font = this._font;
          },
        };

        let threw = false;
        try {
          loaded.fn(style);
        } catch {
          threw = true;
        }
        return { threw, leakedTotal: loaded.pool.total() };
      };

      for (const mode of ['syncFont', 'measureText', 'getImageData', 'nullCtx'] as const) {
        const stock = runFailure(false, mode);
        expect(stock.threw, `stock ${mode} should throw`).toBe(true);
        expect(stock.leakedTotal, `stock ${mode} leaks CanvasPool`).toBe(1);

        const slim = runFailure(true, mode);
        expect(slim.threw, `slim ${mode} should throw`).toBe(true);
        expect(slim.leakedTotal, `slim ${mode} must release CanvasPool`).toBe(0);
      }

      // Verify non-null pool parent ownership while measuring in strict mode (total === 1 mid-call, 0 after)
      let totalDuringMeasure = -1;
      const owned = loadMeasureText(
        true,
        () => ({
          font: '',
          measureText: () => {
            totalDuringMeasure = owned.pool.total();
            return { actualBoundingBoxAscent: 12, actualBoundingBoxDescent: 3 };
          },
        }),
        true,
      );
      const res = owned.fn({
        _font: '16px sans-serif',
        testString: 'A',
        baselineX: 1.2,
        baselineY: 1.4,
        syncFont(this: { _font: string }, _c: unknown, ctx: { font: string }) {
          ctx.font = this._font;
        },
      });
      expect(totalDuringMeasure).toBe(1);
      expect(owned.pool.total()).toBe(0);
      expect(res).toEqual({ ascent: 12, descent: 3, fontSize: 15 });
    });
  });

  describe('5. Vite slim-vs-full wiring for Game, CreateRenderer & MeasureText', () => {
    it('exports canonical paths, intercepts bare/absolute/relative imports in slim build + optimizeDeps, and leaves ASHTIDE_PHASER_MODE=full untouched', async () => {
      expect(PHASER_SLIM_GAME).toBe(resolve(CONFIG_ROOT, 'tools/release/phaser-slim-game.cjs'));
      expect(PHASER_SLIM_CREATE_RENDERER).toBe(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-create-renderer.cjs'),
      );
      expect(PHASER_SLIM_MEASURE_TEXT).toBe(
        resolve(CONFIG_ROOT, 'tools/release/phaser-slim-measure-text.cjs'),
      );

      const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
      const resolveHook =
        typeof plugin.resolveId === 'function' ? plugin.resolveId : plugin.resolveId?.handler;
      expect(resolveHook).toBeTypeOf('function');

      const invoke = async (source: string, importer?: string) =>
        resolveHook!.call({} as never, source, importer, {} as never);
      const norm = (p: string) => p.replace(/\\/g, '/');

      expect(await invoke('phaser/src/core/Game.js')).toBe(norm(PHASER_SLIM_GAME));
      expect(await invoke('phaser/src/core/CreateRenderer.js')).toBe(norm(PHASER_SLIM_CREATE_RENDERER));
      expect(await invoke('phaser/src/gameobjects/text/MeasureText.js')).toBe(norm(PHASER_SLIM_MEASURE_TEXT));

      expect(
        await invoke('./CreateRenderer', 'D:/repo/node_modules/phaser/src/core/Game.js'),
      ).toBe(norm(PHASER_SLIM_CREATE_RENDERER));
      expect(
        await invoke('./MeasureText', 'D:/repo/node_modules/phaser/src/gameobjects/text/TextStyle.js'),
      ).toBe(norm(PHASER_SLIM_MEASURE_TEXT));
      expect(
        await invoke('./core/Game', 'D:/repo/node_modules/phaser/src/phaser.js'),
      ).toBe(norm(PHASER_SLIM_GAME));
      expect(
        await invoke('../core/Game', 'D:/repo/node_modules/phaser/src/scene/Scene.js'),
      ).toBe(norm(PHASER_SLIM_GAME));

      // Virtual \0 and asset queries MUST NOT be intercepted
      expect(await invoke('\0phaser/src/core/Game.js?commonjs-exports')).toBeNull();
      expect(await invoke('phaser/src/core/Game.js?raw')).toBeNull();

      // Slim config wires plugin in BOTH build plugins and optimizeDeps; full config leaves Phaser untouched
      const slimCfg = createAshtideViteConfig({ env: { ASHTIDE_PHASER_MODE: 'slim' } });
      const slimPlugins = (slimCfg.plugins ?? []) as Plugin[];
      const buildInternals = slimPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
      expect(buildInternals).toBeDefined();
      expect(buildInternals?.apply).toBe('build');
      const optDepsPlugins = (
        slimCfg.optimizeDeps as { rolldownOptions?: { plugins?: Plugin[] } } | undefined
      )?.rolldownOptions?.plugins;
      expect(optDepsPlugins?.some((p) => p?.name === 'ashtide-phaser-slim-internals')).toBe(true);

      const fullCfg = createAshtideViteConfig({ env: { ASHTIDE_PHASER_MODE: 'full' } });
      expect(fullCfg.resolve?.alias).toBeUndefined();
      expect(fullCfg.define).toBeUndefined();
      expect(fullCfg.optimizeDeps).toBeUndefined();
      expect(
        ((fullCfg.plugins ?? []) as Plugin[]).some((p) => p?.name === 'ashtide-phaser-slim-internals'),
      ).toBe(false);
    });
  });
});
