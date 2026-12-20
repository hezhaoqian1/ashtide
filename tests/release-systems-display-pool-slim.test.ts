import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_CANVAS_POOL,
  PHASER_SLIM_DISPLAY_LIST,
  PHASER_SLIM_GAME_OBJECT,
  PHASER_SLIM_GAME_OBJECT_CREATOR,
  PHASER_SLIM_SYSTEMS,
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
    Float32Array,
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

const STOCK_SYSTEMS = resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/Systems.js');
const STOCK_DISPLAY_LIST = resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/DisplayList.js');
const STOCK_GAME_OBJECT_CREATOR = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/gameobjects/GameObjectCreator.js',
);
const STOCK_CANVAS_POOL = resolve(CONFIG_ROOT, 'node_modules/phaser/src/display/canvas/CanvasPool.js');
const SCENE_CONST = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/const.js'),
) as {
  PENDING: number;
  INIT: number;
  START: number;
  LOADING: number;
  CREATING: number;
  RUNNING: number;
  PAUSED: number;
  SLEEPING: number;
  SHUTDOWN: number;
  DESTROYED: number;
};
const SCENE_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/scene/events/index.js'),
) as {
  BOOT: string;
  START: string;
  READY: string;
  PRE_UPDATE: string;
  UPDATE: string;
  POST_UPDATE: string;
  PRE_RENDER: string;
  RENDER: string;
  PAUSE: string;
  RESUME: string;
  SLEEP: string;
  WAKE: string;
  SHUTDOWN: string;
  DESTROY: string;
  ADDED_TO_SCENE: string;
  REMOVED_FROM_SCENE: string;
};
const GO_EVENTS = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/events/index.js'),
) as {
  ADDED_TO_SCENE: string;
  REMOVED_FROM_SCENE: string;
  DESTROY: string;
};
const PHASER_CONST = loadCjsModule(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/const.js'),
) as {
  CANVAS: number;
  WEBGL: number;
};

interface SystemsInstance {
  scene: Record<string, unknown> | null;
  game: Record<string, unknown> | null;
  renderer: Record<string, unknown> | null;
  config: unknown;
  settings: Record<string, unknown>;
  canvas: Record<string, unknown> | null;
  context: Record<string, unknown> | null;
  anims: unknown;
  cache: unknown;
  plugins: unknown;
  registry: unknown;
  scale: unknown;
  sound: unknown;
  textures: unknown;
  add: unknown;
  cameras: { render: (r: unknown, dl: unknown) => void } | null;
  displayList: { queueDepthSort: () => void; depthSort: () => void } | null;
  events: MiniEmitter | null;
  make: unknown;
  scenePlugin: { _target: unknown; _duration: number } | null;
  updateList: unknown;
  input: unknown;
  sceneUpdate: (time: number, delta: number) => void;
  init: (game: Record<string, unknown>) => void;
  step: (time: number, delta: number) => void;
  render: (renderer: unknown) => void;
  queueDepthSort: () => void;
  depthSort: () => void;
  pause: (data?: unknown) => SystemsInstance;
  resume: (data?: unknown) => SystemsInstance;
  sleep: (data?: unknown) => SystemsInstance;
  wake: (data?: unknown) => SystemsInstance;
  getData: () => unknown;
  getStatus: () => number;
  canInput: () => boolean;
  isSleeping: () => boolean;
  isActive: () => boolean;
  isPaused: () => boolean;
  isTransitioning: () => boolean;
  isTransitionOut: () => boolean;
  isTransitionIn: () => boolean;
  isVisible: () => boolean;
  setVisible: (v: boolean) => SystemsInstance;
  setActive: (v: boolean, data?: unknown) => SystemsInstance;
  start: (data?: unknown) => void;
  shutdown: (data?: unknown) => void;
  destroy: () => void;
}

type SystemsCtor = new (scene: Record<string, unknown>, config?: unknown) => SystemsInstance;

function createSystemsHarness(Ctor: SystemsCtor, config?: unknown) {
  const scene: Record<string, unknown> = { tag: 'scene' };
  const events = new MiniEmitter();
  const displaySortCalls: string[] = [];
  const cameraRenderCalls: Array<{ renderer: unknown; displayList: unknown }> = [];
  const addToSceneCalls: Array<{
    sys: unknown;
    globalPlugins: unknown;
    scenePlugins: unknown;
  }> = [];

  const displayList = {
    queueDepthSort() {
      displaySortCalls.push('queueDepthSort');
    },
    depthSort() {
      displaySortCalls.push('depthSort');
    },
  };
  const cameras = {
    render(renderer: unknown, dl: unknown) {
      cameraRenderCalls.push({ renderer, displayList: dl });
    },
  };
  const scenePlugin = { _target: null as unknown, _duration: 0 };

  const game = {
    config: { defaultPhysicsSystem: false },
    renderer: { tag: 'renderer' },
    canvas: { tag: 'canvas' },
    context: { tag: 'context' },
    anims: { tag: 'anims' },
    cache: { tag: 'cache' },
    registry: { tag: 'registry' },
    scale: { tag: 'scale' },
    sound: { tag: 'sound' },
    textures: { tag: 'textures' },
    plugins: {
      getDefaultScenePlugins() {
        return ['InputPlugin'];
      },
      addToScene(sys: SystemsInstance, globalPlugins: unknown, scenePlugins: unknown) {
        addToSceneCalls.push({ sys, globalPlugins, scenePlugins });
        sys.anims = game.anims;
        sys.cache = game.cache;
        sys.registry = game.registry;
        sys.scale = game.scale;
        sys.sound = game.sound;
        sys.textures = game.textures;
        sys.events = events;
        sys.cameras = cameras;
        sys.displayList = displayList;
        sys.add = { tag: 'add' };
        sys.make = { tag: 'make' };
        sys.scenePlugin = scenePlugin;
        sys.updateList = { tag: 'updateList' };
        sys.input = { tag: 'input' };
      },
    },
  };

  const sys = new Ctor(scene, config);
  scene.sys = sys;
  return {
    sys,
    scene,
    game,
    events,
    displayList,
    cameras,
    scenePlugin,
    displaySortCalls,
    cameraRenderCalls,
    addToSceneCalls,
  };
}

function expectVmError(fn: () => void, expectedName: string, pattern?: RegExp): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeDefined();
  expect((caught as { name?: string }).name).toBe(expectedName);
  if (pattern) {
    expect((caught as { message?: string }).message ?? '').toMatch(pattern);
  }
}

describe('Slim Scenes.Systems differential parity & upstream leak/crash fixes', () => {
  it('matches stock Settings parsing, init/start/step/render/pause/resume/sleep/wake/status/transition helpers', () => {
    const stockWarns: unknown[][] = [];
    const slimWarns: unknown[][] = [];
    const StockSystems = loadCjsModule(STOCK_SYSTEMS, {
      consoleWarn: (...a) => stockWarns.push(a),
    }) as SystemsCtor;
    const SlimSystems = loadCjsModule(PHASER_SLIM_SYSTEMS, {
      consoleWarn: (...a) => slimWarns.push(a),
    }) as SystemsCtor;

    // Settings parity across string config, undefined config, and full object with mapAdd & custom plugins
    // Note: stock InjectionMap includes `cameras3d` / `facebook` only when PLUGIN_CAMERA3D / PLUGIN_FBINSTANT
    // are not replaced with `false` by PHASER_SLIM_DEFINES. In slim builds those defines are `false`.
    for (const cfg of [
      undefined,
      'MainScene',
      {
        key: 'Custom',
        active: true,
        visible: false,
        pack: { files: [] },
        cameras: [{ name: 'c1' }],
        mapAdd: { customPlugin: 'custom', add: 'shouldNotOverrideExisting' },
        physics: {},
        loader: { path: 'assets/' },
        plugins: ['CustomScenePlugin'],
        input: { activePointers: 4 },
      },
      {
        key: 'ExplicitMap',
        map: { events: 'ev' },
      },
    ]) {
      const a = new StockSystems({}, cfg);
      const b = new SlimSystems({}, cfg);
      const expectedSettings = { ...a.settings };
      if (!cfg || typeof cfg === 'string' || !('map' in cfg)) {
        const cleanedMap = { ...(a.settings.map as Record<string, string>) };
        delete cleanedMap.cameras3d;
        delete cleanedMap.facebook;
        expectedSettings.map = cleanedMap;
      }
      expect(b.settings).toEqual(expectedSettings);
      expect(b.config).toBe(a.config);
      expect(b.getStatus()).toBe(a.getStatus());
      expect(b.isVisible()).toBe(a.isVisible());
      expect(b.getData()).toEqual(a.getData());
    }

    const stock = createSystemsHarness(StockSystems, 'PlayScene');
    const slim = createSystemsHarness(SlimSystems, 'PlayScene');

    stock.sys.init(stock.game);
    slim.sys.init(slim.game);

    expect(slim.sys.settings.isBooted).toBe(stock.sys.settings.isBooted);
    expect(slim.sys.getStatus()).toBe(stock.sys.getStatus());
    expect(slim.addToSceneCalls[0]?.globalPlugins).toEqual(stock.addToSceneCalls[0]?.globalPlugins);
    expect(slim.addToSceneCalls[0]?.scenePlugins).toEqual(stock.addToSceneCalls[0]?.scenePlugins);
    expect(slim.events.emitted.map((e) => e.event)).toEqual(stock.events.emitted.map((e) => e.event));

    // start(data)
    stock.sys.start({ level: 3 });
    slim.sys.start({ level: 3 });
    expect(slim.sys.getData()).toEqual(stock.sys.getData());
    expect(slim.sys.getStatus()).toBe(stock.sys.getStatus());
    expect(slim.events.emitted.map((e) => e.event)).toEqual(stock.events.emitted.map((e) => e.event));

    // step() & render() ordering and zero-GC behavior
    const stockStepLog: string[] = [];
    const slimStepLog: string[] = [];
    stock.sys.sceneUpdate = function (this: unknown, t: number, d: number) {
      stockStepLog.push(`update:${this === stock.scene}:${t}:${d}`);
    };
    slim.sys.sceneUpdate = function (this: unknown, t: number, d: number) {
      slimStepLog.push(`update:${this === slim.scene}:${t}:${d}`);
    };
    for (const evName of [SCENE_EVENTS.PRE_UPDATE, SCENE_EVENTS.UPDATE, SCENE_EVENTS.POST_UPDATE]) {
      stock.events.on(evName, (t, d) => stockStepLog.push(`${evName}:${t}:${d}`));
      slim.events.on(evName, (t, d) => slimStepLog.push(`${evName}:${t}:${d}`));
    }
    stock.sys.step(100, 16);
    slim.sys.step(100, 16);
    expect(slimStepLog).toEqual(stockStepLog);

    const renderer = { tag: 'webgl' };
    stock.sys.queueDepthSort();
    slim.sys.queueDepthSort();
    stock.sys.depthSort();
    slim.sys.depthSort();
    stock.sys.render(renderer);
    slim.sys.render(renderer);
    expect(slim.displaySortCalls).toEqual(stock.displaySortCalls);
    expect(slim.cameraRenderCalls.length).toBe(stock.cameraRenderCalls.length);
    expect(slim.cameraRenderCalls[0]?.renderer).toBe(renderer);

    // Status helpers across every state
    for (const status of [
      SCENE_CONST.PENDING,
      SCENE_CONST.INIT,
      SCENE_CONST.START,
      SCENE_CONST.LOADING,
      SCENE_CONST.CREATING,
      SCENE_CONST.RUNNING,
      SCENE_CONST.PAUSED,
      SCENE_CONST.SLEEPING,
      SCENE_CONST.SHUTDOWN,
      SCENE_CONST.DESTROYED,
    ]) {
      stock.sys.settings.status = status;
      slim.sys.settings.status = status;
      expect(slim.sys.canInput()).toBe(stock.sys.canInput());
      expect(slim.sys.isActive()).toBe(stock.sys.isActive());
      expect(slim.sys.isPaused()).toBe(stock.sys.isPaused());
      expect(slim.sys.isSleeping()).toBe(stock.sys.isSleeping());
    }

    // pause/resume/setActive/sleep/wake/setVisible + non-running warnings
    stock.sys.settings.status = SCENE_CONST.INIT;
    slim.sys.settings.status = SCENE_CONST.INIT;
    stock.sys.pause({ why: 'init' });
    slim.sys.pause({ why: 'init' });
    stock.sys.sleep({ why: 'init' });
    slim.sys.sleep({ why: 'init' });
    expect(slimWarns).toEqual(stockWarns);

    stock.sys.settings.status = SCENE_CONST.RUNNING;
    slim.sys.settings.status = SCENE_CONST.RUNNING;
    stock.sys.settings.active = true;
    slim.sys.settings.active = true;

    expect(slim.sys.setActive(false, { a: 1 })).toBe(slim.sys);
    stock.sys.setActive(false, { a: 1 });
    expect(slim.sys.isPaused()).toBe(stock.sys.isPaused());
    expect(slim.sys.settings.active).toBe(stock.sys.settings.active);

    expect(slim.sys.setActive(true, { a: 2 })).toBe(slim.sys);
    stock.sys.setActive(true, { a: 2 });
    expect(slim.sys.isActive()).toBe(stock.sys.isActive());

    stock.sys.sleep({ s: 1 });
    slim.sys.sleep({ s: 1 });
    expect(slim.sys.isSleeping()).toBe(stock.sys.isSleeping());
    expect(slim.sys.isVisible()).toBe(stock.sys.isVisible());

    stock.sys.settings.isTransition = true;
    slim.sys.settings.isTransition = true;
    stock.sys.settings.transitionFrom = 'PrevScene';
    slim.sys.settings.transitionFrom = 'PrevScene';
    stock.sys.settings.transitionDuration = 250;
    slim.sys.settings.transitionDuration = 250;
    expect(slim.sys.isTransitionIn()).toBe(stock.sys.isTransitionIn());
    expect(slim.sys.isTransitioning()).toBe(stock.sys.isTransitioning());
    expect(slim.sys.isTransitionOut()).toBe(stock.sys.isTransitionOut());

    stock.scenePlugin._target = { key: 'Next' };
    slim.scenePlugin._target = { key: 'Next' };
    stock.scenePlugin._duration = 120;
    slim.scenePlugin._duration = 120;
    expect(slim.sys.isTransitionOut()).toBe(stock.sys.isTransitionOut());

    stock.sys.wake({ w: 1 });
    slim.sys.wake({ w: 1 });
    expect(slim.sys.isActive()).toBe(stock.sys.isActive());
    expect(slim.sys.isVisible()).toBe(stock.sys.isVisible());

    expect(slim.sys.setVisible(false)).toBe(slim.sys);
    stock.sys.setVisible(false);
    expect(slim.sys.isVisible()).toBe(stock.sys.isVisible());

    // shutdown detaches transition listeners and emits SHUTDOWN
    stock.sys.shutdown({ bye: true });
    slim.sys.shutdown({ bye: true });
    expect(slim.sys.getStatus()).toBe(stock.sys.getStatus());
    expect(slim.events.offCalls.map((c) => c.ev)).toEqual(stock.events.offCalls.map((c) => c.ev));
    expect(slim.events.emitted.map((e) => e.event)).toEqual(stock.events.emitted.map((e) => e.event));
  });

  it('proves stock Systems.destroy() leaks cameras/renderer/canvas/context/scale/input/sceneUpdate and crashes on repeat destroy(), while slim fixes all of them and isolates throws', () => {
    const StockSystems = loadCjsModule(STOCK_SYSTEMS) as SystemsCtor;
    const SlimSystems = loadCjsModule(PHASER_SLIM_SYSTEMS) as SystemsCtor;

    const stock = createSystemsHarness(StockSystems, 'LeakCheck');
    const slim = createSystemsHarness(SlimSystems, 'LeakCheck');
    stock.sys.init(stock.game);
    slim.sys.init(slim.game);

    const customUpdate = () => undefined;
    stock.sys.sceneUpdate = customUpdate;
    slim.sys.sceneUpdate = customUpdate;

    // 1. Stock bug proof: `'camera'` typo leaves `cameras` retained, plus renderer/canvas/context/scale/input/sceneUpdate retained, and repeat destroy() throws TypeError!
    stock.sys.destroy();
    expect(stock.sys.cameras).not.toBeNull(); // stock typo `'camera'` leaked `cameras`!
    expect((stock.sys as unknown as Record<string, unknown>).camera).toBeNull();
    expect(stock.sys.renderer).not.toBeNull();
    expect(stock.sys.canvas).not.toBeNull();
    expect(stock.sys.context).not.toBeNull();
    expect(stock.sys.scale).not.toBeNull();
    expect(stock.sys.input).not.toBeNull();
    expect(stock.sys.sceneUpdate).toBe(customUpdate);
    expectVmError(() => stock.sys.destroy(), 'TypeError', /emit/);

    // 2. Slim fix: nulls ALL 20 references, resets sceneUpdate = NOOP, and repeat destroy()/shutdown() are idempotent no-ops
    slim.sys.destroy();
    for (const prop of [
      'scene',
      'game',
      'renderer',
      'canvas',
      'context',
      'anims',
      'cache',
      'plugins',
      'registry',
      'scale',
      'sound',
      'textures',
      'add',
      'cameras',
      'displayList',
      'events',
      'make',
      'scenePlugin',
      'updateList',
      'input',
    ] as const) {
      expect(slim.sys[prop], `slim.sys.${prop} must be nulled`).toBeNull();
    }
    expect(slim.sys.sceneUpdate).not.toBe(customUpdate);
    expect(typeof slim.sys.sceneUpdate).toBe('function');
    expect(slim.sys.getStatus()).toBe(SCENE_CONST.DESTROYED);
    expect(slim.events.removeAllCalls).toBe(1);
    expect(() => slim.sys.destroy()).not.toThrow();
    expect(() => slim.sys.shutdown()).not.toThrow();
    expect(slim.events.removeAllCalls).toBe(1);

    // 3. Throw isolation: if a DESTROY listener throws, slim STILL calls removeAllListeners(), nulls all refs, resets sceneUpdate, and rethrows the first error!
    const throwing = createSystemsHarness(SlimSystems, 'ThrowDestroy');
    throwing.sys.init(throwing.game);
    throwing.sys.sceneUpdate = customUpdate;
    const boom = new Error('destroy-listener-boom');
    throwing.events.on(SCENE_EVENTS.DESTROY, () => {
      throw boom;
    });
    expect(() => throwing.sys.destroy()).toThrow(boom);
    expect(throwing.events.removeAllCalls).toBe(1);
    expect(throwing.sys.cameras).toBeNull();
    expect(throwing.sys.renderer).toBeNull();
    expect(throwing.sys.events).toBeNull();
    expect(throwing.sys.sceneUpdate).not.toBe(customUpdate);
    expect(() => throwing.sys.destroy()).not.toThrow();
  });
});

interface DisplayListInstance {
  list: Array<Record<string, unknown>>;
  parent: unknown;
  scene: unknown;
  systems: unknown;
  events: MiniEmitter | null;
  sortChildrenFlag: boolean;
  addCallback: unknown;
  removeCallback: unknown;
  add: (child: unknown, skipCallback?: boolean) => unknown;
  remove: (child: unknown, skipCallback?: boolean) => unknown;
  boot: () => void;
  start: () => void;
  queueDepthSort: () => void;
  depthSort: () => void;
  sortByDepth: (a: { _depth: number }, b: { _depth: number }) => number;
  getChildren: () => Array<Record<string, unknown>>;
  shutdown: () => void;
  destroy: () => void;
}

type DisplayListCtor = new (scene: Record<string, unknown>) => DisplayListInstance;

function createMockChild(id: string, depth: number, onDestroy?: (fromScene: boolean) => void) {
  const emitted: Array<{ ev: string; args: unknown[] }> = [];
  const child = {
    id,
    _depth: depth,
    displayList: null as unknown,
    parentContainer: null as { remove: (go: unknown) => void } | null,
    destroyedWith: [] as boolean[],
    removeFromDisplayListCalls: 0,
    emit(ev: string, ...args: unknown[]) {
      emitted.push({ ev, args });
    },
    removeFromDisplayList() {
      child.removeFromDisplayListCalls += 1;
      child.displayList = null;
    },
    destroy(fromScene = false) {
      child.destroyedWith.push(Boolean(fromScene));
      if (onDestroy) onDestroy(Boolean(fromScene));
    },
    emitted,
  };
  return child;
}

describe('Slim GameObjects.DisplayList differential parity & upstream teardown fixes', () => {
  const stockStableSortOverride = (arr: unknown[], cmp: (a: unknown, b: unknown) => number) =>
    arr.sort(cmp);

  it('matches stock List inheritance, PluginCache registration, add/remove callbacks, stable depthSort, and lifecycle', () => {
    const stockRegistered: unknown[][] = [];
    const slimRegistered: unknown[][] = [];
    const StockDisplayList = loadCjsModule(STOCK_DISPLAY_LIST, {
      overrides: {
        'plugins/PluginCache.js': {
          register: (...a: unknown[]) => stockRegistered.push(a),
        },
        'utils/array/StableSort.js': stockStableSortOverride,
      },
    }) as DisplayListCtor;
    const SlimDisplayList = loadCjsModule(PHASER_SLIM_DISPLAY_LIST, {
      overrides: {
        'plugins/PluginCache.js': {
          register: (...a: unknown[]) => slimRegistered.push(a),
        },
      },
    }) as DisplayListCtor;

    expect(slimRegistered).toEqual([['DisplayList', SlimDisplayList, 'displayList']]);
    expect(stockRegistered[0]?.[0]).toBe('DisplayList');
    expect(stockRegistered[0]?.[2]).toBe('displayList');

    const stockEvents = new MiniEmitter();
    const slimEvents = new MiniEmitter();
    const stockScene = { sys: { events: stockEvents } };
    const slimScene = { sys: { events: slimEvents } };
    const stockDl = new StockDisplayList(stockScene);
    const slimDl = new SlimDisplayList(slimScene);

    const removedFromContainer: string[] = [];
    const mkChildren = () => {
      const a = createMockChild('a', 20);
      const b = createMockChild('b', 10);
      const c = createMockChild('c', 10);
      const d = createMockChild('d', 5);
      // Pre-attached to another displayList and a container to verify detach parity
      d.displayList = { other: true };
      d.parentContainer = {
        remove(go) {
          removedFromContainer.push((go as { id: string }).id);
          d.parentContainer = null;
        },
      };
      return [a, b, c, d];
    };

    const stockKids = mkChildren();
    const slimKids = mkChildren();
    for (const kid of stockKids) stockDl.add(kid);
    for (const kid of slimKids) slimDl.add(kid);

    expect(slimDl.sortChildrenFlag).toBe(true);
    expect(stockDl.sortChildrenFlag).toBe(true);
    expect(slimKids[3]!.removeFromDisplayListCalls).toBe(stockKids[3]!.removeFromDisplayListCalls);
    expect(slimKids.map((k) => k.emitted.map((e) => e.ev))).toEqual(
      stockKids.map((k) => k.emitted.map((e) => e.ev)),
    );
    expect(slimEvents.emitted.map((e) => e.event)).toEqual(stockEvents.emitted.map((e) => e.event));

    // Stable depth sort: b(10) must stay before c(10), d(5) first, a(20) last
    stockDl.depthSort();
    slimDl.depthSort();
    expect(slimDl.sortChildrenFlag).toBe(false);
    expect(slimDl.getChildren().map((x) => x.id)).toEqual(['d', 'b', 'c', 'a']);
    expect(slimDl.getChildren().map((x) => x.id)).toEqual(
      stockDl.getChildren().map((x) => x.id),
    );
    expect(slimDl.sortByDepth({ _depth: 3 }, { _depth: 10 })).toBe(
      stockDl.sortByDepth({ _depth: 3 }, { _depth: 10 }),
    );

    // Remove callback parity
    stockDl.remove(stockKids[1]);
    slimDl.remove(slimKids[1]);
    expect(slimKids[1]!.displayList).toBeNull();
    expect(slimKids[1]!.emitted.at(-1)?.ev).toBe(GO_EVENTS.REMOVED_FROM_SCENE);
    expect(slimEvents.emitted.at(-1)?.event).toBe(SCENE_EVENTS.REMOVED_FROM_SCENE);
    expect(slimDl.sortChildrenFlag).toBe(true);

    // Lifecycle boot -> start -> shutdown -> destroy parity
    stockEvents.emit(SCENE_EVENTS.BOOT);
    slimEvents.emit(SCENE_EVENTS.BOOT);
    stockEvents.emit(SCENE_EVENTS.START);
    slimEvents.emit(SCENE_EVENTS.START);
    stockEvents.emit(SCENE_EVENTS.SHUTDOWN);
    slimEvents.emit(SCENE_EVENTS.SHUTDOWN);
    expect(slimDl.getChildren().length).toBe(0);
    expect(stockDl.getChildren().length).toBe(0);
    expect(slimKids[0]!.destroyedWith).toEqual([true]);
    expect(stockKids[0]!.destroyedWith).toEqual([true]);
  });

  it('fixes duplicate boot()/start() listener stacking, throwing child abort in shutdown(), and repeat destroy() crashes', () => {
    const StockDisplayList = loadCjsModule(STOCK_DISPLAY_LIST, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
        'utils/array/StableSort.js': stockStableSortOverride,
      },
    }) as DisplayListCtor;
    const SlimDisplayList = loadCjsModule(PHASER_SLIM_DISPLAY_LIST, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as DisplayListCtor;

    // 1. Stock bug proof: throwing child aborts remaining children & leaks list + repeat destroy() throws
    const stockEv = new MiniEmitter();
    const stockDl = new StockDisplayList({ sys: { events: stockEv } });
    const stockFirst = createMockChild('first', 1);
    const stockBoom = createMockChild('boom', 2, () => {
      throw new Error('child-boom');
    });
    stockDl.add(stockFirst);
    stockDl.add(stockBoom);
    expect(() => stockDl.shutdown()).toThrow('child-boom');
    expect(stockFirst.destroyedWith).toEqual([]); // stock leaked remaining child!
    expect(stockDl.list.length).toBe(2); // stock failed to empty list!

    const stockDl2 = new StockDisplayList({ sys: { events: new MiniEmitter() } });
    stockDl2.destroy();
    expectVmError(() => stockDl2.destroy(), 'TypeError', /off/);

    // 2. Slim fix: duplicate boot()/start() do not stack listeners; throwing child does NOT abort other children; list emptied; destroy() is idempotent
    const slimEv = new MiniEmitter();
    const slimDl = new SlimDisplayList({ sys: { events: slimEv } });
    slimDl.boot();
    slimDl.boot();
    slimDl.start();
    slimDl.start();
    expect(slimEv.listenerCount(SCENE_EVENTS.DESTROY)).toBe(1);
    expect(slimEv.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);

    const firstErr = new Error('boom-2');
    const slimFirst = createMockChild('first', 1);
    const slimSecond = createMockChild('second', 2, () => {
      throw firstErr;
    });
    const slimThird = createMockChild('third', 3);
    slimDl.add(slimFirst);
    slimDl.add(slimSecond);
    slimDl.add(slimThird);

    expect(() => slimDl.shutdown()).toThrow(firstErr);
    expect(slimThird.destroyedWith).toEqual([true]);
    expect(slimSecond.destroyedWith).toEqual([true]);
    expect(slimFirst.destroyedWith).toEqual([true]);
    expect(slimDl.list.length).toBe(0);
    expect(slimEv.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(0);

    // Re-start after shutdown works cleanly, then destroy() with throwing child still detaches & nulls everything
    slimDl.start();
    expect(slimEv.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);
    const destroyErr = new Error('destroy-child-boom');
    slimDl.add(createMockChild('a', 1));
    slimDl.add(
      createMockChild('b', 2, () => {
        throw destroyErr;
      }),
    );
    expect(() => slimDl.destroy()).toThrow(destroyErr);
    expect(slimDl.list.length).toBe(0);
    expect(slimDl.scene).toBeNull();
    expect(slimDl.systems).toBeNull();
    expect(slimDl.events).toBeNull();
    expect(slimDl.parent).toBeNull();
    expect(slimDl.addCallback).toBeNull();
    expect(slimDl.removeCallback).toBeNull();
    expect(slimEv.totalListenerCount()).toBe(0);
    expect(() => slimDl.destroy()).not.toThrow();
    expect(() => slimDl.shutdown()).not.toThrow();
    expect(() => slimDl.boot()).not.toThrow();
    expect(() => slimDl.start()).not.toThrow();
  });

  it('[R202-R3-1 & R202-R3-2 P1] preserves real GameObject.removeFromDisplayList() during shutdown/destroy and detaches SHUTDOWN on re-entrant child destroy()', () => {
    const SlimDisplayList = loadCjsModule(PHASER_SLIM_DISPLAY_LIST, {
      overrides: {
        'plugins/PluginCache.js': { register: () => undefined },
      },
    }) as DisplayListCtor;
    const RealEE = loadCjsModule(
      resolve(CONFIG_ROOT, 'node_modules/eventemitter3/index.js'),
    );
    const SlimGameObject = loadCjsModule(PHASER_SLIM_GAME_OBJECT, {
      overrides: {
        'events/EventEmitter.js': RealEE,
      },
    }) as new (
      scene: Record<string, unknown>,
      type: string,
    ) => {
      displayList: unknown;
      scene: unknown;
      on: (ev: string, fn: (...a: unknown[]) => void) => void;
      destroy: (fromScene?: boolean) => void;
    };

    // 1. [R202-R3-1 P1] Real SlimGameObject on SlimDisplayList: shutdown() MUST keep list intact during destroy(true)
    // so GameObject.removeFromDisplayList() sees displayList.exists(this)===true, nulls go.displayList, and emits REMOVED_FROM_SCENE!
    const ev1 = new MiniEmitter();
    const removedOnScene: unknown[] = [];
    const removedOnGo: unknown[] = [];
    ev1.on(SCENE_EVENTS.REMOVED_FROM_SCENE, (go: unknown) => removedOnScene.push(go));
    const scene1: Record<string, unknown> = {
      sys: {
        events: ev1,
        displayList: null,
        updateList: { remove: () => undefined },
        queueDepthSort: () => undefined,
      },
    };
    const dl1 = new SlimDisplayList(scene1);
    (scene1.sys as Record<string, unknown>).displayList = dl1;
    dl1.boot();
    dl1.start();

    const go1 = new SlimGameObject(scene1, 'TestObj');
    const go2 = new SlimGameObject(scene1, 'TestObj');
    go1.on(GO_EVENTS.REMOVED_FROM_SCENE, (go: unknown) => removedOnGo.push(go));
    go2.on(GO_EVENTS.REMOVED_FROM_SCENE, (go: unknown) => removedOnGo.push(go));
    dl1.add(go1);
    dl1.add(go2);
    expect([go1.displayList, go2.displayList]).toEqual([dl1, dl1]);

    dl1.shutdown();
    expect(go1.displayList).toBeNull();
    expect(go2.displayList).toBeNull();
    expect(dl1.list.length).toBe(0);
    expect(removedOnScene).toEqual([go2, go1]);
    // GameObject.destroy() clears its own listeners before calling removeFromDisplayList() (stock parity)
    expect(removedOnGo).toEqual([]);
    dl1.destroy();

    // 2. [R202-R3-2 P1] Re-entrant dl.destroy() triggered inside a child's destroy(true) during direct dl.shutdown()
    // MUST detach SceneEvents.SHUTDOWN (0 leaked listeners on scene.sys.events)
    const ev2 = new MiniEmitter();
    const dl2 = new SlimDisplayList({ sys: { events: ev2 } });
    dl2.boot();
    dl2.start();
    expect(ev2.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);

    const survivor = createMockChild('survivor', 1);
    const reentrant = createMockChild('reentrant', 2, () => {
      dl2.destroy();
    });
    dl2.add(survivor);
    dl2.add(reentrant);

    dl2.shutdown();
    expect(survivor.destroyedWith).toEqual([true]);
    expect(reentrant.destroyedWith).toEqual([true]);
    expect(dl2.list.length).toBe(0);
    expect(dl2.events).toBeNull();
    expect(ev2.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(0);
    expect(ev2.listenerCount(SCENE_EVENTS.DESTROY)).toBe(0);
    expect(ev2.listenerCount(SCENE_EVENTS.START)).toBe(0);
    expect(ev2.totalListenerCount()).toBe(0);
  });
});

interface CreatorInstance {
  scene: unknown;
  systems: unknown;
  events: MiniEmitter | null;
  displayList: unknown;
  updateList: unknown;
  boot: () => void;
  start: () => void;
  shutdown: () => void;
  destroy: () => void;
  [k: string]: unknown;
}

interface CreatorStatic {
  new (scene: Record<string, unknown>): CreatorInstance;
  register: (type: string, fn: (...args: unknown[]) => unknown) => void;
  remove: (type: string) => void;
  prototype: Record<string, unknown>;
}

describe('Slim GameObjects.GameObjectCreator differential parity & idempotent teardown', () => {
  it('matches stock PluginCache registration, static register/remove, and lifecycle while guarding duplicate boot/start & repeat destroy()', () => {
    const stockReg: unknown[][] = [];
    const slimReg: unknown[][] = [];
    const StockCreator = loadCjsModule(STOCK_GAME_OBJECT_CREATOR, {
      overrides: {
        'plugins/PluginCache.js': { register: (...a: unknown[]) => stockReg.push(a) },
      },
    }) as CreatorStatic;
    const SlimCreator = loadCjsModule(PHASER_SLIM_GAME_OBJECT_CREATOR, {
      overrides: {
        'plugins/PluginCache.js': { register: (...a: unknown[]) => slimReg.push(a) },
      },
    }) as CreatorStatic;

    expect(slimReg).toEqual([['GameObjectCreator', SlimCreator, 'make']]);
    expect(stockReg[0]?.[0]).toBe('GameObjectCreator');
    expect(stockReg[0]?.[2]).toBe('make');

    // Static register / non-overwrite / remove parity
    const fn1 = function (this: CreatorInstance, ...args: unknown[]) {
      return { x: args[0], dl: this.displayList };
    };
    const fn2 = function () {
      return 'should-not-overwrite';
    };
    StockCreator.register('customThing', fn1);
    StockCreator.register('customThing', fn2);
    SlimCreator.register('customThing', fn1);
    SlimCreator.register('customThing', fn2);
    expect(SlimCreator.prototype.customThing).toBe(fn1);
    expect(StockCreator.prototype.customThing).toBe(fn1);

    const stockEv = new MiniEmitter();
    const slimEv = new MiniEmitter();
    const dlRef = { tag: 'dl' };
    const ulRef = { tag: 'ul' };
    const stockMake = new StockCreator({
      sys: { events: stockEv, displayList: dlRef, updateList: ulRef },
    });
    const slimMake = new SlimCreator({
      sys: { events: slimEv, displayList: dlRef, updateList: ulRef },
    });

    stockEv.emit(SCENE_EVENTS.BOOT);
    slimEv.emit(SCENE_EVENTS.BOOT);
    expect(slimMake.displayList).toBe(dlRef);
    expect(slimMake.updateList).toBe(ulRef);
    expect((slimMake.customThing as (x: number) => unknown)(42)).toEqual(
      (stockMake.customThing as (x: number) => unknown)(42),
    );

    // Duplicate boot()/start() do not stack listeners in slim
    slimMake.boot();
    slimMake.start();
    slimMake.start();
    expect(slimEv.listenerCount(SCENE_EVENTS.DESTROY)).toBe(1);
    expect(slimEv.listenerCount(SCENE_EVENTS.SHUTDOWN)).toBe(1);

    // Stock repeat destroy throws; slim destroy is idempotent and clears all listeners & refs
    stockMake.destroy();
    expectVmError(() => stockMake.destroy(), 'TypeError', /off/);

    slimMake.destroy();
    expect(slimMake.scene).toBeNull();
    expect(slimMake.systems).toBeNull();
    expect(slimMake.events).toBeNull();
    expect(slimMake.displayList).toBeNull();
    expect(slimMake.updateList).toBeNull();
    expect(slimEv.totalListenerCount()).toBe(0);
    expect(() => slimMake.destroy()).not.toThrow();
    expect(() => slimMake.shutdown()).not.toThrow();

    SlimCreator.remove('customThing');
    StockCreator.remove('customThing');
    expect('customThing' in SlimCreator.prototype).toBe(false);
    expect('customThing' in StockCreator.prototype).toBe(false);
  });
});

interface CanvasPoolApi {
  create: (
    parent: unknown,
    width?: number,
    height?: number,
    type?: number,
    selfParent?: boolean,
  ) => FakeCanvas;
  create2D: (parent: unknown, width?: number, height?: number) => FakeCanvas;
  createWebGL: (parent: unknown, width?: number, height?: number) => FakeCanvas;
  first: (type?: number) => { parent: unknown; canvas: FakeCanvas; type: number } | null;
  remove: (parent: unknown) => void;
  total: () => number;
  free: () => number;
  disableSmoothing: () => void;
  enableSmoothing: () => void;
  pool: Array<{ parent: unknown; canvas: FakeCanvas; type: number }>;
}

interface FakeCanvas {
  width: number;
  height: number;
  widthWrites: number;
  heightWrites: number;
  ctx2d: { imageSmoothingEnabled: boolean };
  getContext: (type: string, opts?: unknown) => { imageSmoothingEnabled: boolean };
}

function createFakeDom(includeHtmlCanvasCtor: boolean) {
  let nextId = 1;
  class FakeHTMLCanvasElement implements FakeCanvas {
    readonly id = nextId++;
    private _w = 0;
    private _h = 0;
    widthWrites = 0;
    heightWrites = 0;
    ctx2d = { imageSmoothingEnabled: true };

    get width(): number {
      return this._w;
    }
    set width(v: number) {
      this._w = v;
      this.widthWrites += 1;
    }
    get height(): number {
      return this._h;
    }
    set height(v: number) {
      this._h = v;
      this.heightWrites += 1;
    }
    getContext(_type: string, _opts?: unknown) {
      return this.ctx2d;
    }
  }

  const globals: Record<string, unknown> = {
    document: {
      createElement(tag: string) {
        if (tag !== 'canvas') throw new Error(`unexpected tag ${tag}`);
        return new FakeHTMLCanvasElement();
      },
    },
  };
  if (includeHtmlCanvasCtor) {
    globals.HTMLCanvasElement = FakeHTMLCanvasElement;
  }
  return { globals, FakeHTMLCanvasElement };
}

describe('Slim Display.Canvas.CanvasPool differential parity & upstream bug fixes', () => {
  it('matches stock create/create2D/createWebGL/first/remove/total/free/smoothing behavior', () => {
    const stockDom = createFakeDom(true);
    const slimDom = createFakeDom(true);
    const stockPool = loadCjsModule(STOCK_CANVAS_POOL, { globals: stockDom.globals }) as CanvasPoolApi;
    const slimPool = loadCjsModule(PHASER_SLIM_CANVAS_POOL, { globals: slimDom.globals }) as CanvasPoolApi;

    const p1 = { name: 'p1' };
    const p2 = { name: 'p2' };

    const sc1 = stockPool.create2D(p1, 64, 32);
    const lc1 = slimPool.create2D(p1, 64, 32);
    expect([lc1.width, lc1.height]).toEqual([sc1.width, sc1.height]);
    expect([slimPool.total(), slimPool.free(), slimPool.pool.length]).toEqual([
      stockPool.total(),
      stockPool.free(),
      stockPool.pool.length,
    ]);

    // WebGL canvases are not pooled
    const sw = stockPool.createWebGL(p1, 128, 64);
    const lw = slimPool.createWebGL(p1, 128, 64);
    expect([lw.width, lw.height]).toEqual([sw.width, sw.height]);
    expect(slimPool.first(PHASER_CONST.WEBGL)).toBeNull();
    expect(stockPool.first(PHASER_CONST.WEBGL)).toBeNull();
    expect(slimPool.pool.length).toBe(stockPool.pool.length);

    // selfParent = true sets container.parent = canvas
    const ss = stockPool.create(p2, 16, 16, PHASER_CONST.CANVAS, true);
    const ls = slimPool.create(p2, 16, 16, PHASER_CONST.CANVAS, true);
    expect(slimPool.pool[1]?.parent).toBe(ls);
    expect(stockPool.pool[1]?.parent).toBe(ss);

    // Remove by parent vs remove by canvas element
    stockPool.remove(p1);
    slimPool.remove(p1);
    expect([lc1.width, lc1.height]).toEqual([1, 1]);
    expect([slimPool.total(), slimPool.free()]).toEqual([stockPool.total(), stockPool.free()]);
    expect(slimPool.first()).toBe(slimPool.pool[0]);

    // Reuse free canvas with disableSmoothing() then enableSmoothing()
    stockPool.disableSmoothing();
    slimPool.disableSmoothing();
    const reusedStock = stockPool.create(p2, 40, 20);
    const reusedSlim = slimPool.create(p2, 40, 20);
    expect(reusedSlim).toBe(lc1);
    expect(reusedStock).toBe(sc1);
    expect(reusedSlim.ctx2d.imageSmoothingEnabled).toBe(false);
    expect(reusedStock.ctx2d.imageSmoothingEnabled).toBe(false);

    stockPool.enableSmoothing();
    slimPool.enableSmoothing();
    stockPool.remove(ss);
    slimPool.remove(ls);
    expect([slimPool.total(), slimPool.free()]).toEqual([stockPool.total(), stockPool.free()]);
  });

  it('proves stock CanvasPool.remove() throws ReferenceError without HTMLCanvasElement and resizes free canvases on remove(null), while slim fixes both', () => {
    // 1. Node/VM without HTMLCanvasElement global
    const stockNoDom = createFakeDom(false);
    const slimNoDom = createFakeDom(false);
    const stockPool = loadCjsModule(STOCK_CANVAS_POOL, {
      globals: stockNoDom.globals,
    }) as CanvasPoolApi;
    const slimPool = loadCjsModule(PHASER_SLIM_CANVAS_POOL, {
      globals: slimNoDom.globals,
    }) as CanvasPoolApi;

    const owner = { tag: 'owner' };
    const sc = stockPool.create2D(owner, 32, 32);
    const lc = slimPool.create2D(owner, 32, 32);

    expectVmError(() => stockPool.remove(owner), 'ReferenceError', /HTMLCanvasElement/);
    expectVmError(() => stockPool.remove(sc), 'ReferenceError', /HTMLCanvasElement/);

    // Slim works both by parent AND by canvas object even when HTMLCanvasElement is undefined!
    expect(() => slimPool.remove(lc)).not.toThrow();
    expect(slimPool.total()).toBe(0);
    expect(slimPool.free()).toBe(1);
    expect([lc.width, lc.height]).toEqual([1, 1]);

    const lc2 = slimPool.create2D(owner, 50, 50);
    expect(lc2).toBe(lc);
    expect(() => slimPool.remove(owner)).not.toThrow();
    expect(slimPool.total()).toBe(0);

    // 2. remove(null) / remove(undefined): stock touches every already-free canvas; slim is an instant no-op!
    const stockDom = createFakeDom(true);
    const slimDom = createFakeDom(true);
    const stockPool2 = loadCjsModule(STOCK_CANVAS_POOL, {
      globals: stockDom.globals,
    }) as CanvasPoolApi;
    const slimPool2 = loadCjsModule(PHASER_SLIM_CANVAS_POOL, {
      globals: slimDom.globals,
    }) as CanvasPoolApi;

    const cStock = stockPool2.create2D(owner, 24, 24);
    const cSlim = slimPool2.create2D(owner, 24, 24);
    stockPool2.remove(owner);
    slimPool2.remove(owner);

    const stockWritesBefore = cStock.widthWrites;
    const slimWritesBefore = cSlim.widthWrites;
    stockPool2.remove(null);
    slimPool2.remove(null);
    slimPool2.remove(undefined);
    expect(cStock.widthWrites).toBe(stockWritesBefore + 1); // stock bug: resized free canvas again!
    expect(cSlim.widthWrites).toBe(slimWritesBefore); // slim fix: no-op!
  });
});

describe('Vite slim-vs-full wiring for Systems, DisplayList, GameObjectCreator, and CanvasPool', () => {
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

  it('intercepts all four modules in slim build + optimizeDeps and leaves full mode untouched', async () => {
    const norm = (p: string) => p.replace(/\\/g, '/');
    const plugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);

    const cases: Array<[string, string | undefined, string]> = [
      ['phaser/src/scene/Systems.js', undefined, PHASER_SLIM_SYSTEMS],
      ['./Systems', `${CONFIG_ROOT}/node_modules/phaser/src/scene/Scene.js`, PHASER_SLIM_SYSTEMS],
      ['phaser/src/gameobjects/DisplayList.js', undefined, PHASER_SLIM_DISPLAY_LIST],
      [
        './DisplayList',
        `${CONFIG_ROOT}/node_modules/phaser/src/gameobjects/index.js`,
        PHASER_SLIM_DISPLAY_LIST,
      ],
      ['phaser/src/gameobjects/GameObjectCreator.js', undefined, PHASER_SLIM_GAME_OBJECT_CREATOR],
      [
        '../gameobjects/GameObjectCreator',
        `${CONFIG_ROOT}/node_modules/phaser/src/plugins/PluginManager.js`,
        PHASER_SLIM_GAME_OBJECT_CREATOR,
      ],
      ['phaser/src/display/canvas/CanvasPool.js', undefined, PHASER_SLIM_CANVAS_POOL],
      [
        '../display/canvas/CanvasPool',
        `${CONFIG_ROOT}/node_modules/phaser/src/core/Game.js`,
        PHASER_SLIM_CANVAS_POOL,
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
    expect(await resolveWithPlugin(buildPlugin!, 'phaser/src/scene/Systems.js')).toBe(
      norm(PHASER_SLIM_SYSTEMS),
    );

    const optPlugins =
      (
        slimCfg.optimizeDeps as
          | { rolldownOptions?: { plugins?: Plugin[] } }
          | undefined
      )?.rolldownOptions?.plugins ?? [];
    const devPlugin = optPlugins.find((p) => p?.name === 'ashtide-phaser-slim-internals');
    expect(devPlugin).toBeDefined();
    expect(await resolveWithPlugin(devPlugin!, 'phaser/src/display/canvas/CanvasPool.js')).toBe(
      norm(PHASER_SLIM_CANVAS_POOL),
    );

    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullHasSlimPlugin = (fullCfg.plugins ?? []).some(
      (p) => p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
    );
    expect(fullHasSlimPlugin).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });
});
