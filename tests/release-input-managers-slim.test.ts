import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_INPUT_MANAGER,
  PHASER_SLIM_KEYBOARD_MANAGER,
  PHASER_SLIM_MOUSE_MANAGER,
  PHASER_SLIM_TOUCH_MANAGER,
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
  onHook?: (
    ev: string,
    fn: (...args: unknown[]) => void,
    ctx: unknown,
    register: () => void,
  ) => void;
  offHook?: (ev: string, fn?: (...args: unknown[]) => void, ctx?: unknown) => void;

  on(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): this {
    const register = (): void => {
      const list = this.listeners.get(ev) ?? [];
      list.push({ fn, ctx, once: false });
      this.listeners.set(ev, list);
    };
    if (this.onHook) {
      this.onHook(ev, fn, ctx, register);
    } else {
      register();
    }
    return this;
  }

  once(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): this {
    const list = this.listeners.get(ev) ?? [];
    list.push({ fn, ctx, once: true });
    this.listeners.set(ev, list);
    return this;
  }

  off(ev: string, fn?: (...args: unknown[]) => void, ctx?: unknown): this {
    this.offHook?.(ev, fn, ctx);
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
    if (ev === undefined) {
      this.listeners.clear();
    } else {
      this.listeners.delete(ev);
    }
    return this;
  }

  listenerCount(ev: string): number {
    return this.listeners.get(ev)?.length ?? 0;
  }

  totalListeners(): number {
    let total = 0;
    for (const list of this.listeners.values()) {
      total += list.length;
    }
    return total;
  }
}

interface ListenerRecord {
  readonly type: string;
  readonly listener: (event: Record<string, unknown>) => unknown;
  readonly capture: boolean;
  readonly options: unknown;
}

interface TrackedEventTarget {
  readonly name: string;
  readonly addLog: Array<{ type: string; listener: unknown; options: unknown; capture: boolean }>;
  readonly removeLog: Array<{ type: string; listener: unknown; options: unknown; capture: boolean }>;
  addHook?: (
    type: string,
    listener: (event: Record<string, unknown>) => unknown,
    options: unknown,
    register: () => void,
  ) => void;
  removeHook?: (
    type: string,
    listener: (event: Record<string, unknown>) => unknown,
    options: unknown,
    unregister: () => void,
  ) => void;
  addEventListener(
    type: string,
    listener: (event: Record<string, unknown>) => unknown,
    options?: unknown,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: Record<string, unknown>) => unknown,
    options?: unknown,
  ): void;
  dispatch(type: string, event: Record<string, unknown>): unknown[];
  liveCount(type?: string): number;
  liveEntries(type?: string): ListenerRecord[];
  hasListener(type: string, listener: unknown, capture?: boolean): boolean;
}

function extractCapture(options: unknown): boolean {
  if (typeof options === 'boolean') return options;
  if (options && typeof options === 'object' && 'capture' in options) {
    return Boolean((options as { capture?: unknown }).capture);
  }
  return false;
}

function createTrackedTarget(name: string): TrackedEventTarget {
  const buckets = new Map<string, ListenerRecord[]>();
  const addLog: TrackedEventTarget['addLog'] = [];
  const removeLog: TrackedEventTarget['removeLog'] = [];

  const keyFor = (type: string, capture: boolean): string => `${type}:${capture ? '1' : '0'}`;

  const target: TrackedEventTarget = {
    name,
    addLog,
    removeLog,
    addEventListener(type, listener, options) {
      const capture = extractCapture(options);
      addLog.push({ type, listener, options, capture });
      const register = (): void => {
        const key = keyFor(type, capture);
        const list = buckets.get(key) ?? [];
        if (!list.some((r) => r.listener === listener)) {
          list.push({ type, listener, capture, options });
          buckets.set(key, list);
        }
      };
      if (target.addHook) {
        target.addHook(type, listener, options, register);
      } else {
        register();
      }
    },
    removeEventListener(type, listener, options) {
      const capture = extractCapture(options);
      removeLog.push({ type, listener, options, capture });
      const unregister = (): void => {
        const key = keyFor(type, capture);
        const list = buckets.get(key);
        if (!list) return;
        const kept = list.filter((r) => r.listener !== listener);
        if (kept.length === 0) {
          buckets.delete(key);
        } else {
          buckets.set(key, kept);
        }
      };
      if (target.removeHook) {
        target.removeHook(type, listener, options, unregister);
      } else {
        unregister();
      }
    },
    dispatch(type, event) {
      const results: unknown[] = [];
      for (const capture of [true, false]) {
        const list = buckets.get(keyFor(type, capture));
        if (!list) continue;
        for (const rec of list.slice()) {
          results.push(rec.listener(event));
        }
      }
      return results;
    },
    liveCount(type) {
      let count = 0;
      for (const list of buckets.values()) {
        for (const rec of list) {
          if (type === undefined || rec.type === type) count += 1;
        }
      }
      return count;
    },
    liveEntries(type) {
      const out: ListenerRecord[] = [];
      for (const list of buckets.values()) {
        for (const rec of list) {
          if (type === undefined || rec.type === type) out.push(rec);
        }
      }
      return out;
    },
    hasListener(type, listener, capture = false) {
      const list = buckets.get(keyFor(type, capture));
      return Boolean(list && list.some((r) => r.listener === listener));
    },
  };

  return target;
}

interface DomEnv {
  readonly canvas: TrackedEventTarget;
  readonly otherElement: TrackedEventTarget;
  readonly win: TrackedEventTarget & {
    top: unknown;
    focusCalls: number;
    focus: () => void;
  };
  readonly topWin: TrackedEventTarget;
  readonly doc: TrackedEventTarget & {
    pointerLockElement: unknown;
    getElementById: (id: string) => TrackedEventTarget | null;
    elements: Map<string, TrackedEventTarget>;
  };
  totalLiveListeners(): number;
}

function createDomEnv(options?: {
  separateTop?: boolean;
  crossOriginTop?: boolean;
}): DomEnv {
  const canvas = createTrackedTarget('canvas');
  const otherElement = createTrackedTarget('other');
  const topWin = options?.separateTop ? createTrackedTarget('window.top') : createTrackedTarget('window');
  const winBase = options?.separateTop ? createTrackedTarget('window') : topWin;

  const win = Object.assign(winBase, {
    focusCalls: 0,
    focus() {
      win.focusCalls += 1;
    },
    top: topWin as unknown,
  });

  if (options?.crossOriginTop) {
    Object.defineProperty(win, 'top', {
      configurable: true,
      get() {
        throw new Error('Blocked a frame from accessing a cross-origin frame.');
      },
    });
  }

  const elements = new Map<string, TrackedEventTarget>([
    ['game-canvas', canvas],
    ['alt-target', otherElement],
  ]);
  const doc = Object.assign(createTrackedTarget('document'), {
    pointerLockElement: null as unknown,
    elements,
    getElementById(id: string) {
      return elements.get(id) ?? null;
    },
  });

  return {
    canvas,
    otherElement,
    win,
    topWin,
    doc,
    totalLiveListeners() {
      const unique = new Set<TrackedEventTarget>([canvas, otherElement, win, topWin, doc]);
      let total = 0;
      for (const t of unique) {
        total += t.liveCount();
      }
      return total;
    },
  };
}

interface MockInputManager {
  enabled: boolean;
  canvas: TrackedEventTarget;
  events: MiniEmitter;
  config: Record<string, unknown>;
  game: {
    canvas: TrackedEventTarget;
    config: Record<string, unknown>;
    events: MiniEmitter;
  };
  calls: Array<{ method: string; event: unknown }>;
  onMouseMove(e: unknown): void;
  onMouseDown(e: unknown): void;
  onMouseUp(e: unknown): void;
  onMouseWheel(e: unknown): void;
  setCanvasOver(e: unknown): void;
  setCanvasOut(e: unknown): void;
  onPointerLockChange(e: unknown): void;
  onTouchStart(e: unknown): void;
  onTouchMove(e: unknown): void;
  onTouchEnd(e: unknown): void;
  onTouchCancel(e: unknown): void;
}

function createMockInputManager(
  dom: DomEnv,
  configOverrides: Record<string, unknown> = {},
): MockInputManager {
  const calls: MockInputManager['calls'] = [];
  const config: Record<string, unknown> = {
    inputMouse: true,
    inputMouseEventTarget: null,
    inputMousePassive: undefined,
    inputMousePreventDefaultDown: true,
    inputMousePreventDefaultUp: true,
    inputMousePreventDefaultMove: true,
    inputMousePreventDefaultWheel: false,
    inputTouch: true,
    inputTouchEventTarget: null,
    inputTouchCapture: true,
    inputKeyboard: true,
    inputKeyboardEventTarget: null,
    inputKeyboardCapture: [],
    inputWindowEvents: true,
    autoFocus: true,
    disableContextMenu: false,
    ...configOverrides,
  };
  const gameEvents = new MiniEmitter();
  return {
    enabled: true,
    canvas: dom.canvas,
    events: new MiniEmitter(),
    config,
    game: {
      canvas: dom.canvas,
      config,
      events: gameEvents,
    },
    calls,
    onMouseMove(e) {
      calls.push({ method: 'onMouseMove', event: e });
    },
    onMouseDown(e) {
      calls.push({ method: 'onMouseDown', event: e });
    },
    onMouseUp(e) {
      calls.push({ method: 'onMouseUp', event: e });
    },
    onMouseWheel(e) {
      calls.push({ method: 'onMouseWheel', event: e });
    },
    setCanvasOver(e) {
      calls.push({ method: 'setCanvasOver', event: e });
    },
    setCanvasOut(e) {
      calls.push({ method: 'setCanvasOut', event: e });
    },
    onPointerLockChange(e) {
      calls.push({ method: 'onPointerLockChange', event: e });
    },
    onTouchStart(e) {
      calls.push({ method: 'onTouchStart', event: e });
    },
    onTouchMove(e) {
      calls.push({ method: 'onTouchMove', event: e });
    },
    onTouchEnd(e) {
      calls.push({ method: 'onTouchEnd', event: e });
    },
    onTouchCancel(e) {
      calls.push({ method: 'onTouchCancel', event: e });
    },
  };
}

function makeDomEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> & {
  preventDefaultCount: number;
  defaultPrevented: boolean;
  preventDefault: () => void;
} {
  const ev = {
    defaultPrevented: false,
    cancelable: true,
    preventDefaultCount: 0,
    preventDefault() {
      ev.preventDefaultCount += 1;
      ev.defaultPrevented = true;
    },
    ...overrides,
  };
  return ev;
}

const INPUT_EVENTS = {
  MANAGER_BOOT: 'boot',
  MANAGER_PROCESS: 'process',
  MANAGER_UPDATE: 'update',
  GAME_OVER: 'gameover',
  GAME_OUT: 'gameout',
  POINTERLOCK_CHANGE: 'pointerlockchange',
};

const GAME_EVENTS = {
  BOOT: 'boot',
  PRE_RENDER: 'prerender',
  POST_STEP: 'poststep',
  POST_RENDER: 'postrender',
  DESTROY: 'destroy',
};

function loadModuleInDom(
  absPath: string,
  dom: DomEnv,
  opts?: { pointerLockFeature?: boolean },
): unknown {
  const cache = new Map<string, unknown>();

  const loadPath = (targetPath: string): unknown => {
    const resolved = existsSync(targetPath)
      ? targetPath
      : existsSync(`${targetPath}.js`)
        ? `${targetPath}.js`
        : existsSync(resolve(targetPath, 'index.js'))
          ? resolve(targetPath, 'index.js')
          : targetPath;

    if (cache.has(resolved)) {
      return cache.get(resolved);
    }

    const mod: { exports: unknown } = { exports: {} };
    cache.set(resolved, mod.exports);
    const code = readFileSync(resolved, 'utf8');
    const dir = dirname(resolved);

    const req = (id: string): unknown => {
      if (id === 'phaser/src/utils/Class.js' || id === '../../utils/Class') {
        return loadPath(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
      }
      if (id === 'phaser/src/utils/NOOP.js' || id === '../../utils/NOOP') {
        return loadPath(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/NOOP.js'));
      }
      if (id === 'phaser/src/input/events/index.js' || id === '../events') {
        return INPUT_EVENTS;
      }
      if (id === 'phaser/src/core/events/index.js' || id === '../../core/events') {
        return GAME_EVENTS;
      }
      if (id === '../../device/Features') {
        return { pointerLock: opts?.pointerLockFeature ?? true };
      }
      if (
        id === 'phaser/src/input/keyboard/keys/KeyCodes.js' ||
        id === '../../input/keyboard/keys/KeyCodes'
      ) {
        return loadPath(
          resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/keyboard/keys/KeyCodes.js'),
        );
      }
      if (id === '../../utils/array/Remove') {
        return loadPath(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/array/Remove.js'));
      }
      if (id === 'phaser/src/events/EventEmitter.js') {
        return MiniEmitter;
      }
      if (id === 'phaser/src/input/const.js') {
        return loadPath(resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/const.js'));
      }
      if (id === 'phaser/src/input/Pointer.js') {
        return class MockPointer {
          manager: { transformPointer(p: unknown, x: number, y: number, m: boolean): void } | null;
          id: number;
          active = false;
          identifier = 0;
          smoothFactor = 0;
          position = { x: 0, y: 0 };
          prevPosition = { x: 0, y: 0 };
          constructor(
            manager: { transformPointer(p: unknown, x: number, y: number, m: boolean): void },
            id: number,
          ) {
            this.manager = manager;
            this.id = id;
          }
          touchstart(touch: { identifier: number; pageX: number; pageY: number }): void {
            this.active = true;
            this.identifier = touch.identifier;
            this.manager!.transformPointer(this, touch.pageX, touch.pageY, false);
          }
          touchmove(touch: { pageX: number; pageY: number }): void {
            this.manager!.transformPointer(this, touch.pageX, touch.pageY, true);
          }
          destroy(): void {
            this.active = false;
            this.manager = null;
          }
        };
      }
      if (id === 'phaser/src/input/mouse/MouseManager.js') {
        return loadPath(PHASER_SLIM_MOUSE_MANAGER);
      }
      if (id === 'phaser/src/input/touch/TouchManager.js') {
        return loadPath(PHASER_SLIM_TOUCH_MANAGER);
      }
      if (id === 'phaser/src/input/keyboard/KeyboardManager.js') {
        return loadPath(PHASER_SLIM_KEYBOARD_MANAGER);
      }
      if (id.startsWith('.')) {
        return loadPath(resolve(dir, id));
      }
      throw new Error(`Unexpected require("${id}") from ${resolved}`);
    };

    const ctx = createContext({
      module: mod,
      exports: mod.exports,
      require: req,
      window: dom.win,
      document: dom.doc,
      Object,
      Array,
      Boolean,
      Number,
      String,
      Error,
      TypeError,
      Math,
    });
    runInContext(code, ctx);
    cache.set(resolved, mod.exports);
    return mod.exports;
  };

  return loadPath(absPath);
}

const STOCK_MOUSE_PATH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/mouse/MouseManager.js');
const STOCK_TOUCH_PATH = resolve(CONFIG_ROOT, 'node_modules/phaser/src/input/touch/TouchManager.js');
const STOCK_KEYBOARD_PATH = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/input/keyboard/KeyboardManager.js',
);

interface MouseManagerInstance {
  manager: MockInputManager | null;
  preventDefaultDown: boolean;
  preventDefaultUp: boolean;
  preventDefaultMove: boolean;
  preventDefaultWheel: boolean;
  enabled: boolean;
  target: unknown;
  locked: boolean;
  isTop: boolean;
  passive?: unknown;
  onMouseMove: (...args: unknown[]) => unknown;
  onMouseDown: (...args: unknown[]) => unknown;
  onMouseUp: (...args: unknown[]) => unknown;
  onMouseDownWindow: (...args: unknown[]) => unknown;
  onMouseUpWindow: (...args: unknown[]) => unknown;
  onMouseOver: (...args: unknown[]) => unknown;
  onMouseOut: (...args: unknown[]) => unknown;
  onMouseWheel: (...args: unknown[]) => unknown;
  _windowTarget?: unknown;
  _onContextMenu?: unknown;
  _destroying?: boolean;
  _destroyed?: boolean;
  boot(): void;
  disableContextMenu(): MouseManagerInstance;
  requestPointerLock(): void;
  releasePointerLock(): void;
  startListeners(): void;
  stopListeners(): void;
  destroy(): void;
}

interface TouchManagerInstance {
  manager: MockInputManager | null;
  capture: boolean;
  enabled: boolean;
  target: unknown;
  isTop: boolean;
  onTouchStart: (...args: unknown[]) => unknown;
  onTouchStartWindow: (...args: unknown[]) => unknown;
  onTouchMove: (...args: unknown[]) => unknown;
  onTouchEnd: (...args: unknown[]) => unknown;
  onTouchEndWindow: (...args: unknown[]) => unknown;
  onTouchCancel: (...args: unknown[]) => unknown;
  onTouchCancelWindow: (...args: unknown[]) => unknown;
  _windowTarget?: unknown;
  _onContextMenu?: unknown;
  _destroying?: boolean;
  _destroyed?: boolean;
  boot(): void;
  disableContextMenu(): TouchManagerInstance;
  startListeners(): void;
  stopListeners(): void;
  destroy(): void;
}

interface KeyboardManagerInstance {
  manager: MockInputManager | null;
  preventDefault: boolean;
  captures: number[];
  enabled: boolean;
  target: unknown;
  onKeyDown: (...args: unknown[]) => unknown;
  onKeyUp: (...args: unknown[]) => unknown;
  queue: unknown[];
  _listenTarget?: unknown;
  _booted?: boolean;
  _destroying?: boolean;
  _destroyed?: boolean;
  boot(): void;
  startListeners(): void;
  stopListeners(): void;
  postUpdate(): void;
  addCapture(keycode: unknown): void;
  removeCapture(keycode: unknown): void;
  clearCaptures(): void;
  destroy(): void;
}

describe('phaser-slim-mouse-manager.cjs (R190 parity, PointerLock prune & zero DOM leaks)', () => {
  it('matches stock Phaser 3.90 live mouse, wheel, window, autoFocus, preventDefault, and iframe fallback parity', () => {
    const stockDom = createDomEnv({ separateTop: true });
    const slimDom = createDomEnv({ separateTop: true });
    const StockMouse = loadModuleInDom(STOCK_MOUSE_PATH, stockDom, {
      pointerLockFeature: true,
    }) as new (m: MockInputManager) => MouseManagerInstance;
    const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, slimDom) as new (
      m: MockInputManager,
    ) => MouseManagerInstance;

    const stockMgr = createMockInputManager(stockDom, {
      inputMousePreventDefaultWheel: true,
      disableContextMenu: true,
    });
    const slimMgr = createMockInputManager(slimDom, {
      inputMousePreventDefaultWheel: true,
      disableContextMenu: true,
    });

    const stock = new StockMouse(stockMgr);
    const slim = new SlimMouse(slimMgr);

    // Pre-boot property parity
    expect([
      slim.manager === slimMgr,
      slim.preventDefaultDown,
      slim.preventDefaultUp,
      slim.preventDefaultMove,
      slim.preventDefaultWheel,
      slim.enabled,
      slim.locked,
      slim.isTop,
    ]).toEqual([
      stock.manager === stockMgr,
      stock.preventDefaultDown,
      stock.preventDefaultUp,
      stock.preventDefaultMove,
      stock.preventDefaultWheel,
      stock.enabled,
      stock.locked,
      stock.isTop,
    ]);
    expect(typeof slim.onMouseMove).toBe('function');
    expect(typeof slim.onMouseDown).toBe('function');
    expect(typeof slim.onMouseUp).toBe('function');
    expect(typeof slim.onMouseDownWindow).toBe('function');
    expect(typeof slim.onMouseUpWindow).toBe('function');
    expect(typeof slim.onMouseOver).toBe('function');
    expect(typeof slim.onMouseOut).toBe('function');
    expect(typeof slim.onMouseWheel).toBe('function');

    stockMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
    slimMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);

    expect(slim.enabled).toBe(true);
    expect(slim.target).toBe(slimDom.canvas);
    expect(slim.isTop).toBe(true);
    expect(slim._windowTarget).toBe(slimDom.topWin);

    // Wheel listener passive option parity (preventDefaultWheel = true -> { passive: false })
    expect(slimDom.canvas.liveEntries('wheel')[0]?.options).toEqual({ passive: false });
    expect(stockDom.canvas.liveEntries('wheel')[0]?.options).toEqual({ passive: false });

    // Dispatch identical events on both stock and slim
    const runEventPair = (
      targetKey: 'canvas' | 'topWin',
      type: string,
      makePayload: (dom: DomEnv) => Record<string, unknown>,
    ): { stockEv: ReturnType<typeof makeDomEvent>; slimEv: ReturnType<typeof makeDomEvent> } => {
      const stockEv = makeDomEvent(makePayload(stockDom));
      const slimEv = makeDomEvent(makePayload(slimDom));
      stockDom[targetKey].dispatch(type, stockEv);
      slimDom[targetKey].dispatch(type, slimEv);
      expect(slimEv.preventDefaultCount, `${targetKey}.${type} preventDefaultCount`).toBe(
        stockEv.preventDefaultCount,
      );
      return { stockEv, slimEv };
    };

    runEventPair('canvas', 'mousemove', (d) => ({ target: d.otherElement }));
    runEventPair('canvas', 'mousedown', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'mousedown', (d) => ({ target: d.otherElement }));
    runEventPair('canvas', 'mouseup', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'mouseup', (d) => ({ target: d.otherElement }));
    runEventPair('canvas', 'mouseover', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'mouseout', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'wheel', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'wheel', (d) => ({ target: d.otherElement }));
    runEventPair('canvas', 'contextmenu', (d) => ({ target: d.canvas }));
    runEventPair('topWin', 'mousedown', (d) => ({ target: d.otherElement }));
    runEventPair('topWin', 'mousedown', (d) => ({ target: d.canvas }));
    runEventPair('topWin', 'mousedown', (d) => ({
      target: d.otherElement,
      sourceCapabilities: { firesTouchEvents: true },
    }));
    runEventPair('topWin', 'mouseup', (d) => ({ target: d.otherElement }));
    runEventPair('topWin', 'mouseup', (d) => ({
      target: d.otherElement,
      sourceCapabilities: { firesTouchEvents: true },
    }));

    // Disabled wheel still calls preventDefault if preventDefaultWheel && target === canvas (exact stock parity)
    stock.enabled = false;
    slim.enabled = false;
    runEventPair('canvas', 'wheel', (d) => ({ target: d.canvas }));
    runEventPair('canvas', 'mousedown', (d) => ({ target: d.canvas }));

    expect(slimMgr.calls.map((c) => c.method)).toEqual(stockMgr.calls.map((c) => c.method));
    expect(slimDom.win.focusCalls).toBe(stockDom.win.focusCalls);
    expect(slimDom.win.focusCalls).toBe(3);

    // String target lookup + preventDefaultWheel: false ({ passive: true }) + cross-origin iframe fallback
    const xDom = createDomEnv({ separateTop: true, crossOriginTop: true });
    const SlimMouseX = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, xDom) as new (
      m: MockInputManager,
    ) => MouseManagerInstance;
    const xMgr = createMockInputManager(xDom, {
      inputMouseEventTarget: 'alt-target',
      inputMousePreventDefaultWheel: false,
    });
    const xMouse = new SlimMouseX(xMgr);
    xMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);

    expect(xMouse.target).toBe(xDom.otherElement);
    expect(xMouse.isTop).toBe(false);
    expect(xMouse._windowTarget).toBe(xDom.win);
    expect(xDom.otherElement.liveEntries('wheel')[0]?.options).toEqual({ passive: true });
    expect(xDom.win.liveCount('mousedown')).toBe(1);
    expect(xDom.win.liveCount('mouseup')).toBe(1);

    // Pruned PointerLock API fails loud with actionable message
    expect(() => slim.requestPointerLock()).toThrow(
      /\[Ashtide Phaser Slim\] Input\.Mouse\.MouseManager\.requestPointerLock is pruned in ASHTIDE_PHASER_MODE=slim.*ASHTIDE_PHASER_MODE=full/,
    );
    expect(() => slim.releasePointerLock()).toThrow(
      /\[Ashtide Phaser Slim\] Input\.Mouse\.MouseManager\.releasePointerLock is pruned in ASHTIDE_PHASER_MODE=slim.*ASHTIDE_PHASER_MODE=full/,
    );

    xMouse.destroy();
    expect(xDom.totalLiveListeners()).toBe(0);
  });

  it('proves stock MouseManager leaks wheel + contextmenu + 3 document pointerlockchange listeners while slim leaves 0 listeners across ALL targets', () => {
    const stockDom = createDomEnv({ separateTop: true });
    const slimDom = createDomEnv({ separateTop: true });
    const StockMouse = loadModuleInDom(STOCK_MOUSE_PATH, stockDom, {
      pointerLockFeature: true,
    }) as new (m: MockInputManager) => MouseManagerInstance;
    const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, slimDom) as new (
      m: MockInputManager,
    ) => MouseManagerInstance;

    const stockMgr = createMockInputManager(stockDom, { disableContextMenu: true });
    const slimMgr = createMockInputManager(slimDom, { disableContextMenu: true });

    const stock = new StockMouse(stockMgr);
    const slim = new SlimMouse(slimMgr);
    stockMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
    slimMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);

    // Live check: stock attaches 3 global document pointerlockchange listeners; slim attaches 0!
    expect(stockDom.doc.liveCount()).toBe(3);
    expect(slimDom.doc.liveCount()).toBe(0);

    // Repeat disableContextMenu(): stock leaks another anonymous closure; slim stays idempotent at 1!
    stock.disableContextMenu();
    slim.disableContextMenu();
    expect(stockDom.canvas.liveCount('contextmenu')).toBe(2);
    expect(slimDom.canvas.liveCount('contextmenu')).toBe(1);

    // Destroy both
    stock.destroy();
    slim.destroy();

    // Proof of real stock leaks: wheel (1) + contextmenu (2) remain stuck on canvas!
    expect(stockDom.canvas.liveCount('wheel')).toBe(1);
    expect(stockDom.canvas.liveCount('contextmenu')).toBe(2);
    expect(stockDom.totalLiveListeners()).toBe(3);

    // Slim leaves ZERO listeners across canvas, window, window.top, document, and inputManager.events!
    expect(slimDom.canvas.liveCount()).toBe(0);
    expect(slimDom.win.liveCount()).toBe(0);
    expect(slimDom.topWin.liveCount()).toBe(0);
    expect(slimDom.doc.liveCount()).toBe(0);
    expect(slimDom.totalLiveListeners()).toBe(0);
    expect(slimMgr.events.totalListeners()).toBe(0);
    expect([
      slim.target,
      slim.manager,
      slim._windowTarget,
      slim._onContextMenu,
      slim.enabled,
      slim._destroyed,
      slim._destroying,
    ]).toEqual([null, null, null, null, false, true, false]);
  });

  it('hardens MouseManager against double startListeners, target mutation, pre-boot/repeat/re-entrant/throwing destroy, and partial addEventListener rollback', () => {
    // 1. Pre-boot destroy() (stock crashes; slim cleans up MANAGER_BOOT safely)
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockMouse = loadModuleInDom(STOCK_MOUSE_PATH, stockDom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;

      const stockMgr = createMockInputManager(stockDom);
      const slimMgr = createMockInputManager(slimDom);
      const stock = new StockMouse(stockMgr);
      const slim = new SlimMouse(slimMgr);

      expect(() => stock.destroy()).toThrow(/removeEventListener/);
      expect(() => slim.destroy()).not.toThrow();
      expect(() => slim.destroy()).not.toThrow();
      expect(slimMgr.events.totalListeners()).toBe(0);
      expect(slimDom.totalLiveListeners()).toBe(0);
      // Boot after destroy is a strict no-op
      slim.boot();
      expect(slimDom.totalLiveListeners()).toBe(0);
    }

    // 2. Double startListeners(), target mutation, and cross-origin inputWindowEvents:false teardown
    {
      const dom = createDomEnv({ separateTop: true, crossOriginTop: true });
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, dom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const mgr = createMockInputManager(dom, {
        inputWindowEvents: false,
        disableContextMenu: true,
      });
      const mouse = new SlimMouse(mgr);
      mgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
      expect(dom.canvas.liveCount()).toBe(7); // 6 mouse/wheel + 1 contextmenu
      expect(mouse._windowTarget).toBeNull();

      // Double startListeners() MUST NOT duplicate listeners or wipe contextmenu
      mouse.startListeners();
      mouse.startListeners();
      expect(dom.canvas.liveCount()).toBe(7);
      expect(dom.canvas.liveCount('contextmenu')).toBe(1);

      // Mutating target externally before destroy() still detaches from exact original target!
      mouse.target = dom.otherElement;
      expect(() => mouse.destroy()).not.toThrow();
      expect(dom.totalLiveListeners()).toBe(0);
    }

    // 3. Partial addEventListener throw rollback (canvas AND partial window.top throw)
    {
      const dom = createDomEnv({ separateTop: true });
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, dom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const mgr = createMockInputManager(dom, { disableContextMenu: true });
      const mouse = new SlimMouse(mgr);

      // Fail on 'wheel' after registering it (adversarial register-then-throw)
      let failWheel = true;
      dom.canvas.addHook = (type, _fn, _opt, register) => {
        register();
        if (type === 'wheel' && failWheel) {
          throw new Error('wheel-add-boom');
        }
      };

      expect(() => mouse.boot()).toThrow('wheel-add-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mouse.enabled).toBe(false);

      // Now fail on window.top 'mouseup' (after 'mousedown' attached) -> must rollback window.top mousedown cleanly before falling back to window!
      failWheel = false;
      dom.topWin.addHook = (type, _fn, _opt, register) => {
        register();
        if (type === 'mouseup') {
          throw new Error('top-mouseup-boom');
        }
      };

      expect(() => mouse.boot()).not.toThrow();
      expect(dom.topWin.liveCount()).toBe(0); // ZERO leak on window.top!
      expect(dom.win.liveCount('mousedown')).toBe(1);
      expect(dom.win.liveCount('mouseup')).toBe(1);
      expect(mouse.isTop).toBe(false);
      expect(mouse._windowTarget).toBe(dom.win);

      mouse.destroy();
      expect(dom.totalLiveListeners()).toBe(0);
    }

    // 4. Throwing removeEventListener + re-entrant destroy() isolation
    {
      const dom = createDomEnv({ separateTop: true });
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, dom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const mgr = createMockInputManager(dom, { disableContextMenu: true });
      const mouse = new SlimMouse(mgr);
      mouse.boot();

      dom.canvas.removeHook = (type, _fn, _opt, unregister) => {
        unregister();
        if (type === 'mousemove') {
          mouse.destroy(); // Re-entrant destroy MUST be a no-op
          throw new Error('first-remove-boom');
        }
        if (type === 'wheel') {
          throw new Error('second-remove-boom');
        }
      };

      expect(() => mouse.destroy()).toThrow('first-remove-boom');
      // All remaining listeners across canvas & topWin were STILL detached!
      expect(dom.totalLiveListeners()).toBe(0);
      expect([
        mouse.target,
        mouse.manager,
        mouse._windowTarget,
        mouse._onContextMenu,
        mouse.enabled,
        mouse._destroyed,
        mouse._destroying,
      ]).toEqual([null, null, null, null, false, true, false]);
      // Subsequent destroy is safe no-op
      expect(() => mouse.destroy()).not.toThrow();
    }

    // 5. Re-entrant destroy() triggered mid-startListeners() BEFORE listener registers
    {
      const dom = createDomEnv({ separateTop: true });
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, dom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const mgr = createMockInputManager(dom);
      const mouse = new SlimMouse(mgr);

      dom.canvas.addHook = (type, _fn, _opt, register) => {
        if (type === 'mouseup') {
          mouse.destroy();
        }
        register();
      };

      expect(() => mouse.boot()).not.toThrow();
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mouse._destroyed).toBe(true);
      expect(mouse.enabled).toBe(false);
    }

    // 6. [R191 R3 #1] stopListeners() -> startListeners() MUST preserve disableContextMenu() (stock Phaser parity), while destroy() still detaches 'contextmenu' even if stopListeners() throws
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockMouse = loadModuleInDom(STOCK_MOUSE_PATH, stockDom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const SlimMouse = loadModuleInDom(PHASER_SLIM_MOUSE_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => MouseManagerInstance;
      const stock = new StockMouse(createMockInputManager(stockDom, { disableContextMenu: true }));
      const slim = new SlimMouse(createMockInputManager(slimDom, { disableContextMenu: true }));
      stock.boot();
      slim.boot();

      stock.stopListeners();
      stock.startListeners();
      slim.stopListeners();
      slim.startListeners();

      const stockEv = makeDomEvent({ target: stockDom.canvas });
      const slimEv = makeDomEvent({ target: slimDom.canvas });
      stockDom.canvas.dispatch('contextmenu', stockEv);
      slimDom.canvas.dispatch('contextmenu', slimEv);
      expect(slimEv.preventDefaultCount).toBe(stockEv.preventDefaultCount);
      expect(slimEv.preventDefaultCount).toBe(1);

      // Even if stopListeners() throws during destroy(), ALL DOM listeners (including 'contextmenu') MUST still be detached
      slim.stopListeners = () => {
        throw new Error('mouse-stop-boom');
      };
      expect(() => slim.destroy()).toThrow('mouse-stop-boom');
      expect(slimDom.canvas.liveCount('contextmenu')).toBe(0);
      expect(slimDom.totalLiveListeners()).toBe(0);
    }
  });
});

describe('phaser-slim-touch-manager.cjs (R190 parity & zero DOM leaks)', () => {
  it('matches stock Phaser 3.90 live touch behavior, passive/nonPassive options, capture, cancelable, autoFocus, and window handlers', () => {
    const stockDom = createDomEnv({ separateTop: true });
    const slimDom = createDomEnv({ separateTop: true });
    const StockTouch = loadModuleInDom(STOCK_TOUCH_PATH, stockDom) as new (
      m: MockInputManager,
    ) => TouchManagerInstance;
    const SlimTouch = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, slimDom) as new (
      m: MockInputManager,
    ) => TouchManagerInstance;

    const stockMgr = createMockInputManager(stockDom, {
      inputTouchCapture: true,
      disableContextMenu: true,
    });
    const slimMgr = createMockInputManager(slimDom, {
      inputTouchCapture: true,
      disableContextMenu: true,
    });

    const stock = new StockTouch(stockMgr);
    const slim = new SlimTouch(slimMgr);
    expect([slim.capture, slim.enabled, slim.isTop]).toEqual([
      stock.capture,
      stock.enabled,
      stock.isTop,
    ]);
    stockMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
    slimMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
    expect([slim.enabled, slim.target === slimDom.canvas, slim.isTop]).toEqual([
      stock.enabled,
      stock.target === stockDom.canvas,
      stock.isTop,
    ]);

    // Exact passive:false options when capture === true
    for (const evType of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      expect(slimDom.canvas.liveEntries(evType)[0]?.options).toEqual({ passive: false });
      expect(stockDom.canvas.liveEntries(evType)[0]?.options).toEqual({ passive: false });
    }
    for (const evType of ['touchstart', 'touchend', 'touchcancel']) {
      expect(slimDom.topWin.liveEntries(evType)[0]?.options).toEqual({ passive: false });
      expect(stockDom.topWin.liveEntries(evType)[0]?.options).toEqual({ passive: false });
    }

    const runTouchPair = (
      targetKey: 'canvas' | 'topWin',
      type: string,
      makePayload: (dom: DomEnv) => Record<string, unknown>,
    ): void => {
      const stockEv = makeDomEvent(makePayload(stockDom));
      const slimEv = makeDomEvent(makePayload(slimDom));
      stockDom[targetKey].dispatch(type, stockEv);
      slimDom[targetKey].dispatch(type, slimEv);
      expect(slimEv.preventDefaultCount, `${targetKey}.${type}`).toBe(stockEv.preventDefaultCount);
    };

    runTouchPair('canvas', 'touchstart', (d) => ({ target: d.canvas, cancelable: true }));
    runTouchPair('canvas', 'touchstart', (d) => ({ target: d.canvas, cancelable: false }));
    runTouchPair('canvas', 'touchstart', (d) => ({ target: d.otherElement, cancelable: true }));
    runTouchPair('canvas', 'touchmove', (d) => ({ target: d.otherElement, cancelable: true }));
    runTouchPair('canvas', 'touchmove', (d) => ({ target: d.canvas, cancelable: false }));
    runTouchPair('canvas', 'touchend', (d) => ({ target: d.canvas, cancelable: true }));
    runTouchPair('canvas', 'touchend', (d) => ({ target: d.otherElement, cancelable: true }));
    runTouchPair('canvas', 'touchcancel', (d) => ({ target: d.otherElement, cancelable: false }));
    runTouchPair('topWin', 'touchstart', (d) => ({ target: d.otherElement }));
    runTouchPair('topWin', 'touchstart', (d) => ({ target: d.canvas }));
    runTouchPair('topWin', 'touchend', (d) => ({ target: d.otherElement }));
    runTouchPair('topWin', 'touchend', (d) => ({ target: d.canvas }));
    runTouchPair('topWin', 'touchcancel', (d) => ({ target: d.canvas }));
    runTouchPair('canvas', 'contextmenu', (d) => ({ target: d.canvas }));

    expect(slimMgr.calls.map((c) => c.method)).toEqual(stockMgr.calls.map((c) => c.method));
    expect(slimDom.win.focusCalls).toBe(stockDom.win.focusCalls);
    expect(slimDom.win.focusCalls).toBe(3);

    // Passive mode when capture === false (window listeners remain passive:false per stock)
    const pDom = createDomEnv({ separateTop: true, crossOriginTop: true });
    const SlimTouchP = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, pDom) as new (
      m: MockInputManager,
    ) => TouchManagerInstance;
    const pMgr = createMockInputManager(pDom, { inputTouchCapture: false });
    const pTouch = new SlimTouchP(pMgr);
    pTouch.boot();
    expect(pDom.canvas.liveEntries('touchstart')[0]?.options).toEqual({ passive: true });
    expect(pDom.win.liveEntries('touchstart')[0]?.options).toEqual({ passive: false });
    expect(pTouch.isTop).toBe(false);
    expect(pTouch._windowTarget).toBe(pDom.win);

    pTouch.destroy();
    expect(pDom.totalLiveListeners()).toBe(0);
  });

  it('proves stock TouchManager leaks contextmenu and crashes on pre-boot/double destroy while slim leaves 0 listeners across all failure paths', () => {
    // 1. Stock contextmenu leak + double-destroy crash vs slim zero-leak
    {
      const stockDom = createDomEnv({ separateTop: true });
      const slimDom = createDomEnv({ separateTop: true });
      const StockTouch = loadModuleInDom(STOCK_TOUCH_PATH, stockDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;
      const SlimTouch = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;

      const stockMgr = createMockInputManager(stockDom, { disableContextMenu: true });
      const slimMgr = createMockInputManager(slimDom, { disableContextMenu: true });
      const stock = new StockTouch(stockMgr);
      const slim = new SlimTouch(slimMgr);
      stock.boot();
      slim.boot();

      stock.disableContextMenu();
      slim.disableContextMenu();
      expect(stockDom.canvas.liveCount('contextmenu')).toBe(2);
      expect(slimDom.canvas.liveCount('contextmenu')).toBe(1);

      stock.destroy();
      expect(stockDom.canvas.liveCount('contextmenu')).toBe(2); // stock leaks contextmenu!
      expect(() => stock.destroy()).toThrow(/removeEventListener/); // stock crashes on double destroy!

      slim.destroy();
      expect(slimDom.totalLiveListeners()).toBe(0);
      expect(() => slim.destroy()).not.toThrow();
      expect([
        slim.target,
        slim.manager,
        slim._windowTarget,
        slim._onContextMenu,
        slim.enabled,
        slim._destroyed,
        slim._destroying,
      ]).toEqual([null, null, null, null, false, true, false]);
    }

    // 2. Pre-boot destroy crash in stock vs safe no-op in slim
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockTouch = loadModuleInDom(STOCK_TOUCH_PATH, stockDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;
      const SlimTouch = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;

      const stock = new StockTouch(createMockInputManager(stockDom));
      const slimMgr = createMockInputManager(slimDom);
      const slim = new SlimTouch(slimMgr);

      expect(() => stock.destroy()).toThrow(/removeEventListener/);
      expect(() => slim.destroy()).not.toThrow();
      expect(slimMgr.events.totalListeners()).toBe(0);
      expect(slimDom.totalLiveListeners()).toBe(0);
    }

    // 3. Double startListeners, partial window.top throw rollback, and throwing removeEventListener isolation
    {
      const dom = createDomEnv({ separateTop: true });
      const SlimTouch = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, dom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;
      const mgr = createMockInputManager(dom, { disableContextMenu: true });
      const touch = new SlimTouch(mgr);

      dom.topWin.addHook = (type, _fn, _opt, register) => {
        register();
        if (type === 'touchend') {
          throw new Error('top-touchend-boom');
        }
      };

      touch.boot();
      expect(dom.topWin.liveCount()).toBe(0); // partial touchstart on topWin rolled back!
      expect(dom.win.liveCount()).toBe(3);
      expect(touch.isTop).toBe(false);

      // Duplicate startListeners() -> zero duplicates
      touch.startListeners();
      expect(dom.canvas.liveCount()).toBe(5); // 4 touch + 1 contextmenu
      expect(dom.win.liveCount()).toBe(3);

      // Throwing removeEventListener during destroy() isolates throw & detaches all remaining listeners
      dom.canvas.removeHook = (type, _fn, _opt, unregister) => {
        unregister();
        if (type === 'touchstart') {
          touch.destroy(); // re-entrant no-op
          throw new Error('touch-remove-boom');
        }
      };

      expect(() => touch.destroy()).toThrow('touch-remove-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(touch._destroyed).toBe(true);
      expect(() => touch.destroy()).not.toThrow();
    }

    // 4. [R191 R3 #1] TouchManager stopListeners() -> startListeners() MUST preserve disableContextMenu() (stock parity), while destroy() detaches 'contextmenu' even if stopListeners() throws
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockTouch = loadModuleInDom(STOCK_TOUCH_PATH, stockDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;
      const SlimTouch = loadModuleInDom(PHASER_SLIM_TOUCH_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => TouchManagerInstance;
      const stock = new StockTouch(createMockInputManager(stockDom, { disableContextMenu: true }));
      const slim = new SlimTouch(createMockInputManager(slimDom, { disableContextMenu: true }));
      stock.boot();
      slim.boot();

      stock.stopListeners();
      stock.startListeners();
      slim.stopListeners();
      slim.startListeners();

      const stockEv = makeDomEvent({ target: stockDom.canvas });
      const slimEv = makeDomEvent({ target: slimDom.canvas });
      stockDom.canvas.dispatch('contextmenu', stockEv);
      slimDom.canvas.dispatch('contextmenu', slimEv);
      expect(slimEv.preventDefaultCount).toBe(stockEv.preventDefaultCount);
      expect(slimEv.preventDefaultCount).toBe(1);

      slim.stopListeners = () => {
        throw new Error('touch-stop-boom');
      };
      expect(() => slim.destroy()).toThrow('touch-stop-boom');
      expect(slimDom.canvas.liveCount('contextmenu')).toBe(0);
      expect(slimDom.totalLiveListeners()).toBe(0);
    }
  });
});

describe('phaser-slim-keyboard-manager.cjs (R190 parity, POST_STEP leak closure & crash fixes)', () => {
  it('matches stock Phaser 3.90 live keyboard forwarding, queue drain, and addCapture/removeCapture/clearCaptures parity', () => {
    const stockDom = createDomEnv();
    const slimDom = createDomEnv();
    const StockKb = loadModuleInDom(STOCK_KEYBOARD_PATH, stockDom) as new (
      m: MockInputManager,
    ) => KeyboardManagerInstance;
    const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, slimDom) as new (
      m: MockInputManager,
    ) => KeyboardManagerInstance;

    const stockMgr = createMockInputManager(stockDom, { inputKeyboardCapture: [32] });
    const slimMgr = createMockInputManager(slimDom, { inputKeyboardCapture: [32] });

    const stock = new StockKb(stockMgr);
    const slim = new SlimKb(slimMgr);
    stockMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);
    slimMgr.events.emit(INPUT_EVENTS.MANAGER_BOOT);

    expect(slim.target).toBe(slimDom.win);
    expect(slim._listenTarget).toBe(slimDom.win);
    expect(slim.enabled).toBe(true);
    expect(slim.captures).toEqual(stock.captures);
    expect(slim.preventDefault).toBe(stock.preventDefault);

    // Captures API differential parity: single number, array, string key name, comma-separated string, mixed array
    for (const arg of [65, [38, 40, 32], 'SPACE', 'W,S,A,D', ['left', 39]]) {
      stock.addCapture(arg);
      slim.addCapture(arg);
      expect(slim.captures).toEqual(stock.captures);
      expect(slim.preventDefault).toBe(stock.preventDefault);
    }

    // Key forwarding + modifier bypass + preventDefault check
    let stockProcessCount = 0;
    let slimProcessCount = 0;
    stockMgr.events.on(INPUT_EVENTS.MANAGER_PROCESS, () => {
      stockProcessCount += 1;
    });
    slimMgr.events.on(INPUT_EVENTS.MANAGER_PROCESS, () => {
      slimProcessCount += 1;
    });

    const fireKeyPair = (type: 'keydown' | 'keyup', payload: Record<string, unknown>): void => {
      const sEv = makeDomEvent({ type, ...payload });
      const lEv = makeDomEvent({ type, ...payload });
      stockDom.win.dispatch(type, sEv);
      slimDom.win.dispatch(type, lEv);
      expect(lEv.preventDefaultCount, `${type} ${JSON.stringify(payload)}`).toBe(
        sEv.preventDefaultCount,
      );
    };

    fireKeyPair('keydown', { keyCode: 32 }); // captured -> prevented
    fireKeyPair('keyup', { keyCode: 87 }); // captured 'W' -> prevented
    fireKeyPair('keydown', { keyCode: 32, shiftKey: true }); // modified -> NOT prevented
    fireKeyPair('keydown', { keyCode: 32, ctrlKey: true }); // modified -> NOT prevented
    fireKeyPair('keydown', { keyCode: 32, altKey: true }); // modified -> NOT prevented
    fireKeyPair('keydown', { keyCode: 32, metaKey: true }); // modified -> NOT prevented
    fireKeyPair('keydown', { keyCode: 90 }); // uncaptured 'Z' -> NOT prevented
    fireKeyPair('keydown', { keyCode: 32, defaultPrevented: true }); // already handled -> ignored

    expect(slimProcessCount).toBe(stockProcessCount);
    expect(slimProcessCount).toBe(7);
    expect(slim.queue).toHaveLength(7);
    expect(stock.queue).toHaveLength(7);

    // POST_STEP clears queue on both stock and slim
    stockMgr.game.events.emit(GAME_EVENTS.POST_STEP);
    slimMgr.game.events.emit(GAME_EVENTS.POST_STEP);
    expect(slim.queue).toEqual([]);
    expect(stock.queue).toEqual([]);

    // removeCapture parity (single number, array [AshtideScene pattern], string, comma-separated)
    for (const arg of [65, [32, 38, 40], 'W,S,D', ['LEFT', 39]]) {
      stock.removeCapture(arg);
      slim.removeCapture(arg);
      expect(slim.captures).toEqual(stock.captures);
      expect(slim.preventDefault).toBe(stock.preventDefault);
    }
    expect(slim.captures).toEqual([]);
    expect(slim.preventDefault).toBe(false);

    // Slim also trims whitespace in removeCapture('W, S') symmetrically with addCapture('W, S')
    slim.addCapture('W, S');
    expect(slim.captures).toEqual([87, 83]);
    slim.removeCapture('W, S');
    expect(slim.captures).toEqual([]);
    expect(slim.preventDefault).toBe(false);

    // clearCaptures parity
    stock.addCapture([32, 82]);
    slim.addCapture([32, 82]);
    stock.clearCaptures();
    slim.clearCaptures();
    expect(slim.captures).toEqual([]);
    expect(slim.preventDefault).toBe(false);
  });

  it('proves stock KeyboardManager leaks POST_STEP on game.events and crashes on pre-boot/repeat destroy while slim leaves 0 listeners everywhere', () => {
    // 1. Stock POST_STEP leak + repeat destroy() crash vs slim zero-leak
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockKb = loadModuleInDom(STOCK_KEYBOARD_PATH, stockDom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;
      const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;

      const stockMgr = createMockInputManager(stockDom);
      const slimMgr = createMockInputManager(slimDom);
      const stock = new StockKb(stockMgr);
      const slim = new SlimKb(slimMgr);
      stock.boot();
      slim.boot();

      expect(stockMgr.game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(1);
      expect(slimMgr.game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(1);

      // Attach a POST_RENDER listener too to verify slim cleans BOTH POST_STEP & POST_RENDER
      slimMgr.game.events.on(GAME_EVENTS.POST_RENDER, slim.postUpdate, slim);

      stock.destroy();
      // REAL STOCK PHASER 3.90 BUG: boot() registers POST_STEP, destroy() only calls .off(POST_RENDER) -> POST_STEP LEAKS!
      expect(stockMgr.game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(1);
      // REAL STOCK PHASER 3.90 CRASH: repeat destroy() crashes because this.target and this.manager are null!
      expect(() => stock.destroy()).toThrow(/removeEventListener/);

      slim.destroy();
      expect(slimDom.totalLiveListeners()).toBe(0);
      expect(slimMgr.game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(0);
      expect(slimMgr.game.events.listenerCount(GAME_EVENTS.POST_RENDER)).toBe(0);
      expect(slimMgr.game.events.totalListeners()).toBe(0);
      expect(slimMgr.events.totalListeners()).toBe(0);
      expect([
        slim.target,
        slim.manager,
        slim._listenTarget,
        slim.enabled,
        slim.queue,
        slim.captures,
        slim._booted,
        slim._destroyed,
        slim._destroying,
      ]).toEqual([null, null, null, false, [], [], false, true, false]);

      // Repeat destroy() and post-destroy AshtideScene removeCapture() are safe no-ops
      expect(() => slim.destroy()).not.toThrow();
      expect(() => slim.removeCapture([32, 82])).not.toThrow();
    }

    // 2. Pre-boot destroy() crash in stock vs safe zero-leak in slim
    {
      const stockDom = createDomEnv();
      const slimDom = createDomEnv();
      const StockKb = loadModuleInDom(STOCK_KEYBOARD_PATH, stockDom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;
      const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, slimDom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;

      const stock = new StockKb(createMockInputManager(stockDom));
      const slimMgr = createMockInputManager(slimDom);
      const slim = new SlimKb(slimMgr);

      expect(() => stock.destroy()).toThrow(/removeEventListener/);
      expect(() => slim.destroy()).not.toThrow();
      expect(slimMgr.events.totalListeners()).toBe(0);
      expect(slimMgr.game.events.totalListeners()).toBe(0);
      expect(slimDom.totalLiveListeners()).toBe(0);
    }

    // 3. Duplicate boot(), double startListeners(), partial addEventListener throw, boot() throw rollback & retry
    {
      const dom = createDomEnv();
      const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, dom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;
      const mgr = createMockInputManager(dom);
      const kb = new SlimKb(mgr);

      // Fail on keyup during first boot() -> must roll back keydown + not attach POST_STEP
      let failKeyup = true;
      dom.win.addHook = (type, _fn, _opt, register) => {
        register();
        if (type === 'keyup' && failKeyup) {
          throw new Error('keyup-add-boom');
        }
      };

      expect(() => kb.boot()).toThrow('keyup-add-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mgr.game.events.totalListeners()).toBe(0);
      expect(kb._booted).toBe(false);

      // Now fail on game.events.on(POST_STEP) -> must roll back BOTH keydown & keyup AND POST_STEP
      failKeyup = false;
      let failPostStep = true;
      mgr.game.events.onHook = (ev, _fn, _ctx, register) => {
        register();
        if (ev === GAME_EVENTS.POST_STEP && failPostStep) {
          throw new Error('post-step-boom');
        }
      };

      expect(() => kb.boot()).toThrow('post-step-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mgr.game.events.totalListeners()).toBe(0);
      expect(kb._booted).toBe(false);

      // Clean retry succeeds and duplicate boot()/startListeners() stay at 1x listeners
      failPostStep = false;
      kb.boot();
      kb.boot();
      kb.startListeners();
      expect(kb._booted).toBe(true);
      expect(dom.win.liveCount('keydown')).toBe(1);
      expect(dom.win.liveCount('keyup')).toBe(1);
      expect(mgr.game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(1);

      // Mutated target + throwing removeEventListener in destroy()
      kb.target = dom.otherElement;
      dom.win.removeHook = (type, _fn, _opt, unregister) => {
        unregister();
        if (type === 'keydown') {
          kb.destroy(); // re-entrant no-op
          throw new Error('keydown-remove-boom');
        }
      };

      expect(() => kb.destroy()).toThrow('keydown-remove-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mgr.game.events.totalListeners()).toBe(0);
      expect(kb._destroyed).toBe(true);
      expect(() => kb.destroy()).not.toThrow();
    }

    // 4. Re-entrant destroy() triggered inside game.events.on(POST_STEP) BEFORE register runs
    {
      const dom = createDomEnv();
      const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, dom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;
      const mgr = createMockInputManager(dom);
      const kb = new SlimKb(mgr);

      mgr.game.events.onHook = (ev, _fn, _ctx, register) => {
        if (ev === GAME_EVENTS.POST_STEP) {
          kb.destroy();
        }
        register();
      };

      expect(() => kb.boot()).not.toThrow();
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mgr.game.events.totalListeners()).toBe(0);
      expect(kb._destroyed).toBe(true);
      expect(kb._booted).toBe(false);
    }

    // 5. [R193-5 P2] KeyboardManager destroy() MUST detach all DOM listeners even if stopListeners() is overridden and throws
    {
      const dom = createDomEnv();
      const SlimKb = loadModuleInDom(PHASER_SLIM_KEYBOARD_MANAGER, dom) as new (
        m: MockInputManager,
      ) => KeyboardManagerInstance;
      const mgr = createMockInputManager(dom);
      const kb = new SlimKb(mgr);
      kb.boot();
      expect(dom.totalLiveListeners()).toBe(2);

      kb.stopListeners = () => {
        throw new Error('kb-stop-boom');
      };
      expect(() => kb.destroy()).toThrow('kb-stop-boom');
      expect(dom.totalLiveListeners()).toBe(0);
      expect(mgr.game.events.totalListeners()).toBe(0);
    }
  });
});

describe('InputManager + slim Mouse/Touch/Keyboard integration & Vite slim-vs-full wiring', () => {
  it('boots and destroys all three slim managers through phaser-slim-input-manager.cjs with 0 leaked listeners', () => {
    const dom = createDomEnv({ separateTop: true });
    const SlimInputManager = loadModuleInDom(PHASER_SLIM_INPUT_MANAGER, dom) as new (
      game: unknown,
      config: unknown,
    ) => {
      mouse: MouseManagerInstance | null;
      touch: TouchManagerInstance | null;
      keyboard: KeyboardManagerInstance | null;
      events: MiniEmitter;
      destroy(): void;
    };

    const config = {
      inputKeyboard: true,
      inputKeyboardEventTarget: null,
      inputKeyboardCapture: [32],
      inputMouse: true,
      inputMouseEventTarget: null,
      inputMousePreventDefaultDown: true,
      inputMousePreventDefaultUp: true,
      inputMousePreventDefaultMove: true,
      inputMousePreventDefaultWheel: true,
      inputTouch: true,
      inputTouchEventTarget: null,
      inputTouchCapture: true,
      inputActivePointers: 3,
      inputSmoothFactor: 0,
      inputWindowEvents: true,
      autoFocus: true,
      disableContextMenu: true,
    };
    const game = {
      canvas: dom.canvas,
      scale: {},
      config,
      events: new MiniEmitter(),
    };

    const inputMgr = new SlimInputManager(game, config);
    game.events.emit(GAME_EVENTS.BOOT);

    expect(dom.doc.liveCount()).toBe(0); // 0 pointerlockchange listeners!
    expect(dom.canvas.liveCount('wheel')).toBe(1);
    expect(dom.canvas.liveCount('contextmenu')).toBe(2); // 1 mouse + 1 touch (distinct closures)
    expect(dom.win.liveCount('keydown')).toBe(1);
    expect(dom.win.liveCount('keyup')).toBe(1);
    expect(game.events.listenerCount(GAME_EVENTS.POST_STEP)).toBe(1);

    // Destroy InputManager -> tears down keyboard, mouse, touch cleanly with 0 listeners remaining!
    inputMgr.destroy();
    expect(dom.totalLiveListeners()).toBe(0);
    expect(game.events.totalListeners()).toBe(0);
    expect(inputMgr.events.totalListeners()).toBe(0);
  });

  it('[R193-2 P1] InputManager.boot() guards duplicate/re-entrant boot, rolls back PRE_RENDER/DESTROY on throw or mid-boot destroy, and onTouchMove() guards re-entrant GAME_OVER destroy', () => {
    const makeConfig = () => ({
      inputKeyboard: true,
      inputKeyboardEventTarget: null,
      inputKeyboardCapture: [],
      inputMouse: true,
      inputMouseEventTarget: null,
      inputMousePreventDefaultDown: true,
      inputMousePreventDefaultUp: true,
      inputMousePreventDefaultMove: true,
      inputMousePreventDefaultWheel: false,
      inputTouch: true,
      inputTouchEventTarget: null,
      inputTouchCapture: true,
      inputActivePointers: 2,
      inputSmoothFactor: 0,
      inputWindowEvents: true,
      autoFocus: false,
      disableContextMenu: false,
    });

    type SlimInputMgr = {
      _booted: boolean;
      _booting: boolean;
      _destroyed: boolean;
      isOver: boolean;
      pointers: Array<{ active: boolean; identifier: number; manager: unknown }>;
      activePointer: unknown;
      events: MiniEmitter;
      boot(): void;
      onTouchStart(e: unknown): void;
      onTouchMove(e: unknown): void;
      destroy(): void;
    };

    // (a) Duplicate boot() + re-entrant boot() from MANAGER_BOOT stays at 1x PRE_RENDER and 1x DESTROY
    {
      const dom = createDomEnv();
      const SlimInputManager = loadModuleInDom(PHASER_SLIM_INPUT_MANAGER, dom) as new (
        game: unknown,
        config: unknown,
      ) => SlimInputMgr;
      const config = makeConfig();
      const game = {
        canvas: dom.canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        config,
        events: new MiniEmitter(),
      };
      const mgr = new SlimInputManager(game, config);
      let managerBootCount = 0;
      mgr.events.on(INPUT_EVENTS.MANAGER_BOOT, () => {
        managerBootCount += 1;
        mgr.boot(); // re-entrant while _booting === true
      });

      game.events.emit(GAME_EVENTS.BOOT);
      mgr.boot(); // duplicate while _booted === true
      expect(managerBootCount).toBe(1);
      expect(mgr._booted).toBe(true);
      expect(mgr._booting).toBe(false);
      expect(game.events.listenerCount(GAME_EVENTS.PRE_RENDER)).toBe(1);
      expect(game.events.listenerCount(GAME_EVENTS.DESTROY)).toBe(1);
      mgr.destroy();
      expect(mgr._booted).toBe(false);
      expect(game.events.totalListeners()).toBe(0);
      expect(dom.totalLiveListeners()).toBe(0);
    }

    // (b) Throw inside game.events.once(DESTROY) rolls back PRE_RENDER (and DESTROY) cleanly and allows retry
    {
      const dom = createDomEnv();
      const SlimInputManager = loadModuleInDom(PHASER_SLIM_INPUT_MANAGER, dom) as new (
        game: unknown,
        config: unknown,
      ) => SlimInputMgr;
      const config = makeConfig();
      const events = new MiniEmitter();
      const origOnce = events.once.bind(events);
      let failDestroyOnce = true;
      events.once = (ev, fn, ctx) => {
        origOnce(ev, fn, ctx);
        if (ev === GAME_EVENTS.DESTROY && failDestroyOnce) {
          failDestroyOnce = false;
          throw new Error('destroy-once-boom');
        }
        return events;
      };
      const game = {
        canvas: dom.canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        config,
        events,
      };
      const mgr = new SlimInputManager(game, config);

      expect(() => events.emit(GAME_EVENTS.BOOT)).toThrow('destroy-once-boom');
      expect(mgr._booted).toBe(false);
      expect(mgr._booting).toBe(false);
      expect(events.listenerCount(GAME_EVENTS.PRE_RENDER)).toBe(0);
      expect(events.listenerCount(GAME_EVENTS.DESTROY)).toBe(0);

      // Clean retry succeeds with 1x listeners
      expect(() => mgr.boot()).not.toThrow();
      expect(mgr._booted).toBe(true);
      expect(events.listenerCount(GAME_EVENTS.PRE_RENDER)).toBe(1);
      expect(events.listenerCount(GAME_EVENTS.DESTROY)).toBe(1);
      mgr.destroy();
      expect(events.totalListeners()).toBe(0);
      expect(dom.totalLiveListeners()).toBe(0);
    }

    // (c) Re-entrant destroy() inside game.events.on(PRE_RENDER) BEFORE register runs rolls back PRE_RENDER
    {
      const dom = createDomEnv();
      const SlimInputManager = loadModuleInDom(PHASER_SLIM_INPUT_MANAGER, dom) as new (
        game: unknown,
        config: unknown,
      ) => SlimInputMgr;
      const config = makeConfig();
      const events = new MiniEmitter();
      const game = {
        canvas: dom.canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        config,
        events,
      };
      const mgr = new SlimInputManager(game, config);
      events.onHook = (ev, _fn, _ctx, register) => {
        if (ev === GAME_EVENTS.PRE_RENDER) {
          mgr.destroy();
        }
        register();
      };

      expect(() => events.emit(GAME_EVENTS.BOOT)).not.toThrow();
      expect(mgr._destroyed).toBe(true);
      expect(mgr._booted).toBe(false);
      expect(mgr._booting).toBe(false);
      expect(events.totalListeners()).toBe(0);
      expect(dom.totalLiveListeners()).toBe(0);
    }

    // (d) onTouchMove() re-entrant destroy() from GAME_OVER listener MUST NOT crash on pointer.touchmove() or resurrect activePointer
    {
      const dom = createDomEnv();
      const SlimInputManager = loadModuleInDom(PHASER_SLIM_INPUT_MANAGER, dom) as new (
        game: unknown,
        config: unknown,
      ) => SlimInputMgr;
      const config = makeConfig();
      const game = {
        canvas: dom.canvas,
        scale: { transformX: (x: number) => x, transformY: (y: number) => y },
        scene: { getScenes: () => [] },
        config,
        events: new MiniEmitter(),
      };
      const mgr = new SlimInputManager(game, config);
      game.events.emit(GAME_EVENTS.BOOT);

      mgr.onTouchStart({
        timeStamp: 10,
        changedTouches: [{ identifier: 7, clientX: 10, clientY: 10, pageX: 10, pageY: 10 }],
      });
      mgr.isOver = false;
      let gameOverCalls = 0;
      mgr.events.on(INPUT_EVENTS.GAME_OVER, () => {
        gameOverCalls += 1;
        mgr.destroy();
      });

      expect(() =>
        mgr.onTouchMove({
          timeStamp: 20,
          changedTouches: [{ identifier: 7, clientX: 12, clientY: 14, pageX: 12, pageY: 14 }],
        }),
      ).not.toThrow();
      expect(gameOverCalls).toBe(1);
      expect(mgr._destroyed).toBe(true);
      expect(mgr.activePointer).toBeNull();
      expect(mgr.pointers).toEqual([]);
      expect(dom.totalLiveListeners()).toBe(0);
    }
  });

  it('intercepts MouseManager, TouchManager, and KeyboardManager ONLY in slim mode (build & optimizeDeps) and leaves full mode untouched', async () => {
    const expectedTargets: ReadonlyArray<{
      readonly label: string;
      readonly exportedPath: string;
      readonly subpath: string;
      readonly bareNoExt: string;
      readonly relFromInputMgr: string;
    }> = [
      {
        label: 'MouseManager',
        exportedPath: PHASER_SLIM_MOUSE_MANAGER,
        subpath: 'input/mouse/MouseManager.js',
        bareNoExt: 'phaser/src/input/mouse/MouseManager',
        relFromInputMgr: './mouse/MouseManager',
      },
      {
        label: 'TouchManager',
        exportedPath: PHASER_SLIM_TOUCH_MANAGER,
        subpath: 'input/touch/TouchManager.js',
        bareNoExt: 'phaser/src/input/touch/TouchManager',
        relFromInputMgr: './touch/TouchManager',
      },
      {
        label: 'KeyboardManager',
        exportedPath: PHASER_SLIM_KEYBOARD_MANAGER,
        subpath: 'input/keyboard/KeyboardManager.js',
        bareNoExt: 'phaser/src/input/keyboard/KeyboardManager',
        relFromInputMgr: './keyboard/KeyboardManager',
      },
    ];

    const invokeResolveId = async (
      plugin: Plugin,
      source: string,
      importer?: string,
    ): Promise<unknown> => {
      const hook = plugin.resolveId;
      const fn = typeof hook === 'function' ? hook : hook?.handler;
      expect(typeof fn).toBe('function');
      return await (
        fn as (source: string, importer?: string) => Promise<unknown> | unknown
      )(source, importer);
    };

    const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });

    const buildSlimPlugin = (slimCfg.plugins ?? []).find(
      (p): p is Plugin =>
        Boolean(
          p &&
            typeof p === 'object' &&
            !Array.isArray(p) &&
            'name' in p &&
            p.name === 'ashtide-phaser-slim-internals',
        ),
    );
    expect(buildSlimPlugin).toBeDefined();
    expect(buildSlimPlugin!.apply).toBe('build');

    const rawOptPlugins = slimCfg.optimizeDeps?.rolldownOptions?.plugins;
    const optPlugins = Array.isArray(rawOptPlugins)
      ? rawOptPlugins
      : rawOptPlugins
        ? [rawOptPlugins]
        : [];
    const optSlimPlugin = optPlugins.find(
      (p): p is Plugin =>
        Boolean(
          p &&
            typeof p === 'object' &&
            !Array.isArray(p) &&
            'name' in p &&
            p.name === 'ashtide-phaser-slim-internals',
        ),
    );
    expect(optSlimPlugin).toBeDefined();
    expect(optSlimPlugin!.apply).toBeUndefined();

    const output = slimCfg.build?.rolldownOptions?.output;
    const groups =
      output && !Array.isArray(output) && typeof output.codeSplitting === 'object'
        ? output.codeSplitting.groups
        : undefined;
    const phaserGroup = groups?.find((g) => g.name === 'phaser-engine');
    expect(phaserGroup?.test instanceof RegExp).toBe(true);

    for (const entry of expectedTargets) {
      expect(existsSync(entry.exportedPath), entry.label).toBe(true);
      const norm = entry.exportedPath.replace(/\\/g, '/');

      expect(
        await invokeResolveId(directPlugin, `phaser/src/${entry.subpath}`),
        `${entry.label} bare .js`,
      ).toBe(norm);
      expect(
        await invokeResolveId(directPlugin, entry.bareNoExt),
        `${entry.label} bare no-ext`,
      ).toBe(norm);
      expect(
        await invokeResolveId(directPlugin, `/repo/node_modules/phaser/src/${entry.subpath}`),
        `${entry.label} abs node_modules`,
      ).toBe(norm);
      expect(
        await invokeResolveId(
          directPlugin,
          entry.relFromInputMgr,
          '/repo/node_modules/phaser/src/input/InputManager.js',
        ),
        `${entry.label} relative from InputManager`,
      ).toBe(norm);
      expect(
        await invokeResolveId(directPlugin, `phaser/src/${entry.subpath}?raw`),
        `${entry.label} ?raw excluded`,
      ).toBeNull();
      expect(
        await invokeResolveId(buildSlimPlugin!, `phaser/src/${entry.subpath}`),
        `${entry.label} build plugin`,
      ).toBe(norm);
      expect(
        await invokeResolveId(optSlimPlugin!, `phaser/src/${entry.subpath}`),
        `${entry.label} optimizeDeps plugin`,
      ).toBe(norm);

      if (phaserGroup?.test instanceof RegExp) {
        expect(phaserGroup.test.test(norm), `${entry.label} phaser-engine chunk`).toBe(true);
      }
    }

    // Relative slim-to-slim require (TouchManager / KeyboardManager -> ./phaser-slim-mouse-manager.cjs)
    const normMouse = PHASER_SLIM_MOUSE_MANAGER.replace(/\\/g, '/');
    expect(
      await invokeResolveId(
        optSlimPlugin!,
        './phaser-slim-mouse-manager.cjs',
        PHASER_SLIM_TOUCH_MANAGER,
      ),
    ).toBe(normMouse);
    expect(
      await invokeResolveId(
        buildSlimPlugin!,
        './phaser-slim-mouse-manager.cjs',
        PHASER_SLIM_KEYBOARD_MANAGER,
      ),
    ).toBe(normMouse);

    // Full mode omits slim internals plugin everywhere
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    const fullPluginNames = (fullCfg.plugins ?? []).map((p) =>
      p && typeof p === 'object' && !Array.isArray(p) && 'name' in p ? p.name : undefined,
    );
    expect(fullPluginNames).not.toContain('ashtide-phaser-slim-internals');
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });
});
