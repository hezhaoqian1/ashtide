import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import type { Plugin } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_RAF,
  PHASER_SLIM_TIME_STEP,
  PHASER_SLIM_VISIBILITY_HANDLER,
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
}

interface MockDocument {
  hidden?: unknown;
  webkitHidden?: unknown;
  mozHidden?: unknown;
  msHidden?: unknown;
  readonly activeListeners: Array<{ type: string; fn: (ev?: unknown) => void; capture: boolean }>;
  readonly addLog: Array<{ type: string; fn: unknown; capture: boolean }>;
  readonly removeLog: Array<{ type: string; fn: unknown; capture: boolean }>;
  addEventListener: (type: string, fn: (ev?: unknown) => void, capture?: boolean) => void;
  removeEventListener: (type: string, fn: (ev?: unknown) => void, capture?: boolean) => void;
  dispatch: (type: string, event?: Record<string, unknown>) => void;
}

function createMockDocument(initial: {
  hidden?: unknown;
  webkitHidden?: unknown;
  mozHidden?: unknown;
  msHidden?: unknown;
  throwOnAdd?: Error;
  throwOnRemove?: Error;
} = { hidden: false }): MockDocument {
  const activeListeners: Array<{ type: string; fn: (ev?: unknown) => void; capture: boolean }> = [];
  const addLog: Array<{ type: string; fn: unknown; capture: boolean }> = [];
  const removeLog: Array<{ type: string; fn: unknown; capture: boolean }> = [];

  const doc: MockDocument = {
    activeListeners,
    addLog,
    removeLog,
    addEventListener(type, fn, capture = false) {
      addLog.push({ type, fn, capture: Boolean(capture) });
      if (initial.throwOnAdd) throw initial.throwOnAdd;
      activeListeners.push({ type, fn, capture: Boolean(capture) });
    },
    removeEventListener(type, fn, capture = false) {
      removeLog.push({ type, fn, capture: Boolean(capture) });
      if (initial.throwOnRemove) throw initial.throwOnRemove;
      const idx = activeListeners.findIndex(
        (entry) =>
          entry.type === type && entry.fn === fn && entry.capture === Boolean(capture),
      );
      if (idx >= 0) activeListeners.splice(idx, 1);
    },
    dispatch(type, event = { type }) {
      const snapshot = activeListeners.filter((entry) => entry.type === type);
      for (const entry of snapshot) {
        entry.fn(event);
      }
    },
  };

  if ('hidden' in initial) doc.hidden = initial.hidden;
  if ('webkitHidden' in initial) doc.webkitHidden = initial.webkitHidden;
  if ('mozHidden' in initial) doc.mozHidden = initial.mozHidden;
  if ('msHidden' in initial) doc.msHidden = initial.msHidden;

  return doc;
}

interface FakeClockWindow {
  nowValue: number;
  nextRafId: number;
  nextTimeoutId: number;
  readonly activeRafs: Map<number, (time: number) => void>;
  readonly activeTimeouts: Map<number, { fn: () => void; delay: number }>;
  readonly cancelRafLog: Array<unknown>;
  readonly clearTimeoutLog: Array<unknown>;
  readonly focusCalls: number[];
  onblur: (() => void) | null;
  onfocus: (() => void) | null;
  focus: () => void;
  performance: { now: () => number };
  requestAnimationFrame: (fn: (time: number) => void) => number;
  cancelAnimationFrame: (id: unknown) => void;
  setTimeout: (fn: () => void, delay?: number) => number;
  clearTimeout: (id: unknown) => void;
  fireNextRaf: (timestamp?: number) => boolean;
  fireNextTimeout: () => boolean;
}

function createFakeWindow(options: {
  startNow?: number;
  firstRafId?: number;
  firstTimeoutId?: number;
  onFocusCall?: (win: FakeClockWindow) => void;
  throwOnFocus?: Error;
  throwOnRaf?: () => Error | null;
  throwOnSetTimeout?: () => Error | null;
  throwOnCancelRaf?: Error;
  throwOnClearTimeout?: Error;
} = {}): FakeClockWindow {
  const activeRafs = new Map<number, (time: number) => void>();
  const activeTimeouts = new Map<number, { fn: () => void; delay: number }>();
  const cancelRafLog: Array<unknown> = [];
  const clearTimeoutLog: Array<unknown> = [];
  const focusCalls: number[] = [];

  const win: FakeClockWindow = {
    nowValue: options.startNow ?? 1000,
    nextRafId: options.firstRafId ?? 1,
    nextTimeoutId: options.firstTimeoutId ?? 100,
    activeRafs,
    activeTimeouts,
    cancelRafLog,
    clearTimeoutLog,
    focusCalls,
    onblur: null,
    onfocus: null,
    focus() {
      focusCalls.push(win.nowValue);
      if (options.throwOnFocus) throw options.throwOnFocus;
      options.onFocusCall?.(win);
    },
    performance: {
      now() {
        return win.nowValue;
      },
    },
    requestAnimationFrame(fn) {
      const err = options.throwOnRaf?.();
      if (err) throw err;
      const id = win.nextRafId++;
      activeRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelRafLog.push(id);
      if (options.throwOnCancelRaf) throw options.throwOnCancelRaf;
      if (typeof id === 'number') activeRafs.delete(id);
    },
    setTimeout(fn, delay = 0) {
      const err = options.throwOnSetTimeout?.();
      if (err) throw err;
      const id = win.nextTimeoutId++;
      activeTimeouts.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) {
      clearTimeoutLog.push(id);
      if (options.throwOnClearTimeout) throw options.throwOnClearTimeout;
      if (typeof id === 'number') activeTimeouts.delete(id);
    },
    fireNextRaf(timestamp) {
      const first = activeRafs.entries().next();
      if (first.done) return false;
      const [id, fn] = first.value;
      activeRafs.delete(id);
      fn(timestamp ?? win.nowValue);
      return true;
    },
    fireNextTimeout() {
      const first = activeTimeouts.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      activeTimeouts.delete(id);
      entry.fn();
      return true;
    },
  };

  return win;
}

function loadCjsInSandbox<T>(
  entryFile: string,
  env: {
    window?: unknown;
    document?: unknown;
    clearTimeout?: (id: unknown) => void;
    overrides?: Record<string, unknown>;
  } = {},
): T {
  const cache = new Map<string, { exports: unknown }>();
  const context = createContext({
    Object,
    Array,
    Math,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    Map,
    Set,
    console,
    performance: (env.window as FakeClockWindow | undefined)?.performance ?? { now: () => 0 },
    window: env.window,
    document: env.document,
    clearTimeout:
      env.clearTimeout ??
      ((id: unknown) => {
        const w = env.window as FakeClockWindow | undefined;
        w?.clearTimeout(id);
      }),
  });

  function resolveModulePath(request: string, fromDir: string): string {
    const candidates: string[] = [];
    if (request.startsWith('phaser/')) {
      const base = resolve(CONFIG_ROOT, 'node_modules', request);
      candidates.push(base, `${base}.js`, resolve(base, 'index.js'));
    } else if (request.startsWith('.')) {
      const base = resolve(fromDir, request);
      candidates.push(base, `${base}.js`, `${base}.cjs`, resolve(base, 'index.js'));
    } else {
      const base = resolve(CONFIG_ROOT, 'node_modules', request);
      candidates.push(base, `${base}.js`, resolve(base, 'index.js'));
    }
    for (const candidate of candidates) {
      if (existsSync(candidate) && !candidate.endsWith('node_modules')) {
        try {
          readFileSync(candidate, 'utf8');
          return candidate;
        } catch {
          // directory
        }
      }
    }
    throw new Error(`Unable to resolve "${request}" from "${fromDir}"`);
  }

  function loadFile(absPath: string): unknown {
    const normalized = absPath.replace(/\\/g, '/');
    if (env.overrides) {
      for (const [suffix, value] of Object.entries(env.overrides)) {
        if (normalized.endsWith(suffix)) {
          return value;
        }
      }
    }
    const cached = cache.get(normalized);
    if (cached) return cached.exports;

    const mod = { exports: {} as unknown };
    cache.set(normalized, mod);
    const source = readFileSync(absPath, 'utf8');
    const dir = dirname(absPath);
    const localRequire = (req: string): unknown => {
      const resolved = resolveModulePath(req, dir);
      return loadFile(resolved);
    };
    const wrapped = `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`;
    const fn = runInContext(wrapped, context) as (
      exports: unknown,
      require: (req: string) => unknown,
      module: { exports: unknown },
      filename: string,
      dirname: string,
    ) => void;
    fn(mod.exports, localRequire, mod, absPath, dir);
    return mod.exports;
  }

  return loadFile(entryFile) as T;
}

const STOCK_VISIBILITY_HANDLER = resolve(
  CONFIG_ROOT,
  'node_modules/phaser/src/core/VisibilityHandler.js',
);
const STOCK_RAF = resolve(CONFIG_ROOT, 'node_modules/phaser/src/dom/RequestAnimationFrame.js');
const STOCK_TIME_STEP = resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/TimeStep.js');

describe('phaser-slim-visibility-handler.cjs (W198: 0/0 DOM listeners on DESTROY & vendor/rollback safety)', () => {
  type VisFn = (game: unknown) => void;

  it('proves stock VisibilityHandler leaks document:visibilitychange + window.onblur/onfocus on DESTROY while slim cleans up to 0/0 listeners', () => {
    const stockDoc = createMockDocument({ hidden: false });
    const stockWin = createFakeWindow();
    const stockEvents = new MiniEmitter();
    const StockVisibility = loadCjsInSandbox<VisFn>(STOCK_VISIBILITY_HANDLER, {
      window: stockWin,
      document: stockDoc,
    });

    StockVisibility({ events: stockEvents, config: { autoFocus: true } });
    expect(stockDoc.activeListeners.length).toBe(1);
    expect(typeof stockWin.onblur).toBe('function');
    expect(typeof stockWin.onfocus).toBe('function');
    expect(stockWin.focusCalls.length).toBe(1);

    // Stock Phaser never detaches anything on DESTROY:
    stockEvents.emit('destroy');
    expect(stockDoc.activeListeners.length).toBe(1);
    expect(typeof stockWin.onblur).toBe('function');
    expect(typeof stockWin.onfocus).toBe('function');

    // Slim preserves exact live behavior AND detaches every listener on DESTROY:
    const slimDoc = createMockDocument({ hidden: false });
    const slimWin = createFakeWindow();
    const slimEvents = new MiniEmitter();
    const SlimVisibility = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: slimWin,
      document: slimDoc,
    });

    SlimVisibility({ events: slimEvents, config: { autoFocus: true } });
    expect(slimDoc.activeListeners.length).toBe(1);
    expect(slimDoc.activeListeners[0]?.type).toBe('visibilitychange');
    expect(slimWin.focusCalls.length).toBe(1);

    // Live events match stock 1:1
    slimDoc.hidden = true;
    slimDoc.dispatch('visibilitychange');
    slimDoc.hidden = false;
    slimDoc.dispatch('visibilitychange');
    slimDoc.dispatch('visibilitychange', { type: 'pause' });
    slimWin.onblur?.();
    slimWin.onfocus?.();

    expect(slimEvents.emitted.map((e) => e.event)).toEqual([
      'hidden',
      'visible',
      'hidden',
      'blur',
      'focus',
    ]);

    // Save references before DESTROY to verify stale closures also no-op
    const savedBlur = slimWin.onblur;
    const savedFocus = slimWin.onfocus;
    const savedChange = slimDoc.activeListeners[0]!.fn;

    // Emit DESTROY -> literal 0/0 listeners, null window handlers
    slimEvents.emit('destroy');
    expect(slimDoc.activeListeners.length).toBe(0);
    expect(slimDoc.removeLog.length).toBe(1);
    expect(slimDoc.removeLog[0]?.type).toBe('visibilitychange');
    expect(slimDoc.removeLog[0]?.capture).toBe(false);
    expect(slimWin.onblur).toBeNull();
    expect(slimWin.onfocus).toBeNull();
    expect(slimEvents.listenerCount('destroy')).toBe(0);

    // Idempotent repeat DESTROY & stale handler calls do not re-remove or emit
    const emittedBefore = slimEvents.emitted.length;
    slimEvents.emit('destroy');
    savedBlur?.();
    savedFocus?.();
    savedChange({ type: 'visibilitychange' });
    expect(slimDoc.removeLog.length).toBe(1);
    expect(slimEvents.emitted.length).toBe(emittedBefore + 1); // only the explicit 'destroy'
  });

  it('preserves third-party or sibling-game window.onblur/onfocus handlers on DESTROY while still detaching owned handlers & visibilitychange', () => {
    const doc = createMockDocument({ hidden: false });
    const win = createFakeWindow();
    const SlimVisibility = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: win,
      document: doc,
    });

    const game1Events = new MiniEmitter();
    SlimVisibility({ events: game1Events, config: { autoFocus: false } });
    expect(win.focusCalls.length).toBe(0);
    expect(doc.activeListeners.length).toBe(1);

    const thirdPartyBlur = (): void => {};
    win.onblur = thirdPartyBlur;

    game1Events.emit('destroy');
    expect(doc.activeListeners.length).toBe(0);
    expect(win.onblur).toBe(thirdPartyBlur); // not clobbered!
    expect(win.onfocus).toBeNull(); // still owned -> cleaned!

    // Overlapping two Game instances
    const gA = new MiniEmitter();
    const gB = new MiniEmitter();
    SlimVisibility({ events: gA, config: { autoFocus: false } });
    SlimVisibility({ events: gB, config: { autoFocus: false } });
    expect(doc.activeListeners.length).toBe(2);
    const gBBlur = win.onblur;
    const gBFocus = win.onfocus;

    gA.emit('destroy');
    expect(doc.activeListeners.length).toBe(1);
    expect(win.onblur).toBe(gBBlur);
    expect(win.onfocus).toBe(gBFocus);

    gB.emit('destroy');
    expect(doc.activeListeners.length).toBe(0);
    expect(win.onblur).toBeNull();
    expect(win.onfocus).toBeNull();
  });

  it('fixes stock vendor-prefix bug (webkitHidden=false emits VISIBLE) and detaches vendor visibilitychange on DESTROY', () => {
    const stockDoc = createMockDocument({ webkitHidden: false });
    const stockWin = createFakeWindow();
    const stockEvents = new MiniEmitter();
    const StockVisibility = loadCjsInSandbox<VisFn>(STOCK_VISIBILITY_HANDLER, {
      window: stockWin,
      document: stockDoc,
    });
    StockVisibility({ events: stockEvents, config: { autoFocus: false } });
    stockDoc.dispatch('webkitvisibilitychange');
    // Stock bug: assigned `document.hidden = function() { ... }` which is truthy -> emits 'hidden' even when webkitHidden is false!
    expect(stockEvents.emitted.map((e) => e.event)).toEqual(['hidden']);

    const slimDoc = createMockDocument({ webkitHidden: false });
    const slimWin = createFakeWindow();
    const slimEvents = new MiniEmitter();
    const SlimVisibility = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: slimWin,
      document: slimDoc,
    });
    SlimVisibility({ events: slimEvents, config: { autoFocus: false } });
    expect(slimDoc.activeListeners[0]?.type).toBe('webkitvisibilitychange');
    expect(slimDoc.hidden).toBeUndefined(); // does not mutate document.hidden

    slimDoc.dispatch('webkitvisibilitychange');
    slimDoc.webkitHidden = true;
    slimDoc.dispatch('webkitvisibilitychange');
    expect(slimEvents.emitted.map((e) => e.event)).toEqual(['visible', 'hidden']);

    slimEvents.emit('destroy');
    expect(slimDoc.activeListeners.length).toBe(0);
  });

  it('guards missing document/window/game, rolls back on setup throw or synchronous DESTROY in window.focus(), and isolates removeEventListener throw', () => {
    // 1. SSR (undefined window & document) + null game
    const SsrVisibility = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: undefined,
      document: undefined,
    });
    const ssrEvents = new MiniEmitter();
    expect(() => SsrVisibility(null)).not.toThrow();
    expect(() => SsrVisibility({})).not.toThrow();
    expect(() => SsrVisibility({ events: ssrEvents, config: { autoFocus: true } })).not.toThrow();
    expect(() => ssrEvents.emit('destroy')).not.toThrow();

    // 2. Throw in addEventListener -> detaches DESTROY, leaves 0 listeners
    const addFailDoc = createMockDocument({ hidden: false, throwOnAdd: new Error('add-boom') });
    const addFailWin = createFakeWindow();
    const addFailEvents = new MiniEmitter();
    const AddFailVis = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: addFailWin,
      document: addFailDoc,
    });
    expect(() =>
      AddFailVis({ events: addFailEvents, config: { autoFocus: true } }),
    ).toThrow('add-boom');
    expect(addFailEvents.listenerCount('destroy')).toBe(0);
    expect(addFailWin.onblur).toBeNull();
    expect(addFailWin.onfocus).toBeNull();

    // 3. Throw in window.focus() -> rolls back visibilitychange + onblur/onfocus + DESTROY
    const focusFailDoc = createMockDocument({ hidden: false });
    const focusFailWin = createFakeWindow({ throwOnFocus: new Error('focus-boom') });
    const focusFailEvents = new MiniEmitter();
    const FocusFailVis = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: focusFailWin,
      document: focusFailDoc,
    });
    expect(() =>
      FocusFailVis({ events: focusFailEvents, config: { autoFocus: true } }),
    ).toThrow('focus-boom');
    expect(focusFailDoc.activeListeners.length).toBe(0);
    expect(focusFailWin.onblur).toBeNull();
    expect(focusFailWin.onfocus).toBeNull();
    expect(focusFailEvents.listenerCount('destroy')).toBe(0);

    // 4. Synchronous DESTROY triggered inside window.focus() -> cleans up immediately
    const syncDestroyDoc = createMockDocument({ hidden: false });
    const syncDestroyEvents = new MiniEmitter();
    syncDestroyEvents.on('focus', () => {
      syncDestroyEvents.emit('destroy');
    });
    const syncDestroyWin = createFakeWindow({
      onFocusCall(w) {
        w.onfocus?.();
      },
    });
    const SyncDestroyVis = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: syncDestroyWin,
      document: syncDestroyDoc,
    });
    SyncDestroyVis({ events: syncDestroyEvents, config: { autoFocus: true } });
    expect(syncDestroyDoc.activeListeners.length).toBe(0);
    expect(syncDestroyWin.onblur).toBeNull();
    expect(syncDestroyWin.onfocus).toBeNull();

    // 5. removeEventListener throw during DESTROY still clears window.onblur/onfocus
    const rmFailDoc = createMockDocument({ hidden: false, throwOnRemove: new Error('rm-boom') });
    const rmFailWin = createFakeWindow();
    const rmFailEvents = new MiniEmitter();
    const RmFailVis = loadCjsInSandbox<VisFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
      window: rmFailWin,
      document: rmFailDoc,
    });
    RmFailVis({ events: rmFailEvents, config: { autoFocus: false } });
    expect(() => rmFailEvents.emit('destroy')).not.toThrow();
    expect(rmFailWin.onblur).toBeNull();
    expect(rmFailWin.onfocus).toBeNull();
  });
});

describe('phaser-slim-raf.cjs (W198: RequestAnimationFrame parity, null-ID fix, rollback & timer-leak safety)', () => {
  interface RafLike {
    isRunning: boolean;
    callback: (time: number) => void;
    isSetTimeOut: boolean;
    timeOutID: number | null;
    delay: number;
    _destroyed?: boolean;
    step: (time: number) => void;
    stepTimeout: () => void;
    start: (cb: (time: number) => void, forceSetTimeOut: boolean, delay: number) => void;
    stop: () => void;
    destroy: () => void;
  }
  type RafCtor = new () => RafLike;

  it('proves stock stop()/destroy() passes null/stale IDs while slim only cancels non-null IDs (including ID 0) and blocks restart after destroy', () => {
    const stockWin = createFakeWindow({ firstRafId: 0 });
    const StockRaf = loadCjsInSandbox<RafCtor>(STOCK_RAF, { window: stockWin });
    const stockRaf = new StockRaf();
    stockRaf.stop(); // stock calls cancelAnimationFrame(null)!
    expect(stockWin.cancelRafLog).toEqual([null]);
    stockRaf.start(() => {}, false, 16);
    stockRaf.destroy();
    stockRaf.destroy(); // stock calls cancelAnimationFrame(0) TWICE!
    expect(stockWin.cancelRafLog).toEqual([null, 0, 0]);

    const slimWin = createFakeWindow({ firstRafId: 0 });
    const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: slimWin });
    const slimRaf = new SlimRaf();
    slimRaf.stop(); // pre-start stop -> 0 cancel calls
    expect(slimWin.cancelRafLog).toEqual([]);

    const seen: number[] = [];
    slimRaf.start((t) => seen.push(t), false, 16);
    expect(slimRaf.isRunning).toBe(true);
    expect(slimRaf.timeOutID).toBe(0); // falsy ID 0 handled!
    expect(slimWin.activeRafs.size).toBe(1);

    // Running tick reschedules cleanly
    expect(slimWin.fireNextRaf(1016)).toBe(true);
    expect(seen).toEqual([1016]);
    expect(slimRaf.timeOutID).toBe(1);
    expect(slimWin.activeRafs.size).toBe(1);

    // destroy() cancels active ID 1 once, repeat destroy()/stop() are no-ops
    slimRaf.destroy();
    slimRaf.stop();
    slimRaf.destroy();
    expect(slimWin.cancelRafLog).toEqual([1]);
    expect(slimWin.activeRafs.size).toBe(0);
    expect(slimRaf.isRunning).toBe(false);
    expect(slimRaf.timeOutID).toBeNull();
    expect(slimRaf._destroyed).toBe(true);

    // start() after destroy() is blocked, stale step() is a no-op
    slimRaf.start((t) => seen.push(t), false, 16);
    expect(slimRaf.isRunning).toBe(false);
    expect(slimWin.activeRafs.size).toBe(0);
    slimRaf.step(2000);
    slimRaf.stepTimeout();
    expect(seen).toEqual([1016]);
  });

  it('prevents duplicate concurrent rAF loops on re-entrant stop+start inside step, rolls back start() throw, and prevents orphaned setTimeout leaks', () => {
    // 1. Re-entrant stop + start inside rAF callback: stock leaks a 2nd concurrent rAF!
    const stockWin = createFakeWindow();
    const StockRaf = loadCjsInSandbox<RafCtor>(STOCK_RAF, { window: stockWin });
    const stockRaf = new StockRaf();
    stockRaf.start(() => {
      stockRaf.stop();
      stockRaf.start(() => {}, false, 16);
    }, false, 16);
    stockWin.fireNextRaf(100);
    expect(stockWin.activeRafs.size).toBe(2); // stock bug: 2 concurrent rAFs!

    const slimWin = createFakeWindow();
    const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: slimWin });
    const slimRaf = new SlimRaf();
    slimRaf.start(() => {
      slimRaf.stop();
      slimRaf.start(() => {}, false, 16);
    }, false, 16);
    slimWin.fireNextRaf(100);
    expect(slimWin.activeRafs.size).toBe(1); // slim fix: exactly 1 active rAF!
    slimRaf.destroy();
    expect(slimWin.activeRafs.size).toBe(0);

    // 2. start() throw rollback
    let shouldFail = true;
    const errWin = createFakeWindow({
      throwOnRaf: () => (shouldFail ? new Error('raf-denied') : null),
    });
    const ErrRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: errWin });
    const errRaf = new ErrRaf();
    expect(() => errRaf.start(() => {}, false, 16)).toThrow('raf-denied');
    expect(errRaf.isRunning).toBe(false);
    expect(errRaf.timeOutID).toBeNull();
    // Retry succeeds after rollback!
    shouldFail = false;
    errRaf.start(() => {}, false, 16);
    expect(errRaf.isRunning).toBe(true);
    expect(errWin.activeRafs.size).toBe(1);
    errRaf.destroy();
    expect(errWin.activeRafs.size).toBe(0);

    // 3. setTimeout mode: preserves schedule-before-callback timing AND cancels on stop/destroy/isRunning=false
    const toWin = createFakeWindow({ startNow: 500, firstTimeoutId: 0 });
    const ToRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: toWin });
    const toRaf = new ToRaf();
    const ticks: number[] = [];
    toRaf.start((now) => {
      ticks.push(now);
      // Pre-scheduled timer exists during callback (timing parity with stock)
      expect(toWin.activeTimeouts.size).toBe(1);
      if (ticks.length === 2) {
        toRaf.destroy();
      }
    }, true, 20);
    expect(toRaf.timeOutID).toBe(0);
    expect(toWin.activeTimeouts.size).toBe(1);

    toWin.nowValue = 520;
    toWin.fireNextTimeout();
    expect(ticks).toEqual([520]);
    expect(toWin.activeTimeouts.size).toBe(1);

    toWin.nowValue = 540;
    toWin.fireNextTimeout();
    expect(ticks).toEqual([520, 540]);
    expect(toWin.activeTimeouts.size).toBe(0); // pre-scheduled timer cancelled on destroy!

    // 4. setTimeout callback sets isRunning=false then throws -> finally cancels pre-scheduled timer!
    const flipWin = createFakeWindow({ startNow: 800 });
    const FlipRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: flipWin });
    const flipRaf = new FlipRaf();
    flipRaf.start(() => {
      flipRaf.isRunning = false;
      throw new Error('cb-crash');
    }, true, 16);
    expect(() => flipWin.fireNextTimeout()).toThrow('cb-crash');
    expect(flipWin.activeTimeouts.size).toBe(0);
    expect(flipRaf.timeOutID).toBeNull();

    // 5. destroy() resets callback even if cancelAnimationFrame throws
    const cancelThrowWin = createFakeWindow({ throwOnCancelRaf: new Error('cancel-err') });
    const CancelThrowRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: cancelThrowWin });
    const cancelThrowRaf = new CancelThrowRaf();
    const myCb = (): void => {};
    cancelThrowRaf.start(myCb, false, 16);
    expect(() => cancelThrowRaf.destroy()).toThrow('cancel-err');
    expect(cancelThrowRaf.isRunning).toBe(false);
    expect(cancelThrowRaf.timeOutID).toBeNull();
    expect(cancelThrowRaf._destroyed).toBe(true);
    expect(cancelThrowRaf.callback).not.toBe(myCb);

    // 6. [Audit Q1-A1 P1] stepTimeout uncaught throw MUST cancel the pre-scheduled setTimeout
    //    and halt cleanly (no infinite crash loop / leaked timer), while preserving intentional restart
    //    and never masking the original callback error if clearTimeout throws.
    {
      const crashWin = createFakeWindow({ startNow: 900 });
      const CrashRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: crashWin });
      const crashRaf = new CrashRaf();
      let calls = 0;
      crashRaf.start(() => {
        calls += 1;
        throw new Error('timeout-cb-boom');
      }, true, 16);
      expect(crashWin.activeTimeouts.size).toBe(1);
      expect(() => crashWin.fireNextTimeout()).toThrow('timeout-cb-boom');
      expect(calls).toBe(1);
      expect(crashRaf.isRunning).toBe(false);
      expect(crashRaf.timeOutID).toBeNull();
      expect(crashWin.activeTimeouts.size).toBe(0);

      // Recovery: start() succeeds cleanly after uncaught throw in stepTimeout
      let recovered = 0;
      crashRaf.start(() => {
        recovered += 1;
      }, true, 16);
      expect(crashRaf.isRunning).toBe(true);
      expect(crashWin.activeTimeouts.size).toBe(1);
      crashWin.fireNextTimeout();
      expect(recovered).toBe(1);
      crashRaf.destroy();
      expect(crashWin.activeTimeouts.size).toBe(0);
    }

    // 6b. If stepTimeout callback restarts the loop (stop + start) and THEN throws, the new loop MUST survive
    {
      const restartWin = createFakeWindow({ startNow: 950 });
      const RestartRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: restartWin });
      const restartRaf = new RestartRaf();
      let secondTicks = 0;
      restartRaf.start(() => {
        restartRaf.stop();
        restartRaf.start(() => {
          secondTicks += 1;
        }, true, 25);
        throw new Error('post-restart-boom');
      }, true, 16);
      expect(() => restartWin.fireNextTimeout()).toThrow('post-restart-boom');
      expect(restartRaf.isRunning).toBe(true);
      expect(restartWin.activeTimeouts.size).toBe(1);
      restartWin.fireNextTimeout();
      expect(secondTicks).toBe(1);
      restartRaf.destroy();
      expect(restartWin.activeTimeouts.size).toBe(0);
    }

    // 6c. If clearTimeout throws while unwinding an uncaught stepTimeout error, preserve the original callback error
    {
      const maskWin = createFakeWindow({
        startNow: 980,
        throwOnClearTimeout: new Error('clear-timeout-secondary-boom'),
      });
      const MaskRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: maskWin });
      const maskRaf = new MaskRaf();
      maskRaf.start(() => {
        throw new Error('primary-timeout-boom');
      }, true, 16);
      expect(() => maskWin.fireNextTimeout()).toThrow('primary-timeout-boom');
      expect(maskRaf.isRunning).toBe(false);
      expect(maskRaf.timeOutID).toBeNull();
    }
  });
});

describe('phaser-slim-time-step.cjs (W198: TimeStep math parity, zero-GC hot path & teardown crash closure)', () => {
  interface TimeStepLike {
    game: unknown;
    raf: { isRunning: boolean; timeOutID: number | null; destroy: () => void; stop: () => void } | null;
    started: boolean;
    running: boolean;
    minFps: number;
    targetFps: number;
    fpsLimit: number;
    hasFpsLimit: boolean;
    _limitRate: number;
    _min: number;
    _target: number;
    actualFps: number;
    nextFpsUpdate: number;
    framesThisSecond: number;
    callback: ((time: number, delta: number) => void) | null;
    forceSetTimeOut: boolean;
    time: number;
    startTime: number;
    lastTime: number;
    frame: number;
    inFocus: boolean;
    pauseDuration: number;
    _pauseTime: number;
    _coolDown: number;
    delta: number;
    deltaIndex: number;
    deltaHistory: number[];
    deltaSmoothingMax: number;
    panicMax: number;
    rawDelta: number;
    now: number;
    smoothStep: boolean;
    fpsLimitTriggered?: boolean;
    _destroyed?: boolean;
    blur: () => void;
    focus: () => void;
    pause: () => void;
    resume: () => void;
    resetDelta: () => void;
    start: (cb: (time: number, delta: number) => void) => unknown;
    smoothDelta: (delta: number) => number;
    updateFPS: (time: number) => void;
    stepLimitFPS: (time: number) => void;
    step: (time: number) => void;
    tick: () => void;
    sleep: () => void;
    wake: (seamless?: boolean) => void;
    getDuration: () => number;
    getDurationMS: () => number;
    stop: () => TimeStepLike;
    destroy: () => void;
  }
  type TimeStepCtor = new (game: unknown, config?: unknown) => TimeStepLike;

  function snapshotState(ts: TimeStepLike): Record<string, unknown> {
    return {
      started: ts.started,
      running: ts.running,
      minFps: ts.minFps,
      targetFps: ts.targetFps,
      fpsLimit: ts.fpsLimit,
      hasFpsLimit: ts.hasFpsLimit,
      _limitRate: ts._limitRate,
      _min: ts._min,
      _target: ts._target,
      actualFps: ts.actualFps,
      nextFpsUpdate: ts.nextFpsUpdate,
      framesThisSecond: ts.framesThisSecond,
      forceSetTimeOut: ts.forceSetTimeOut,
      time: ts.time,
      startTime: ts.startTime,
      lastTime: ts.lastTime,
      frame: ts.frame,
      inFocus: ts.inFocus,
      pauseDuration: ts.pauseDuration,
      _pauseTime: ts._pauseTime,
      _coolDown: ts._coolDown,
      delta: ts.delta,
      deltaIndex: ts.deltaIndex,
      deltaHistory: ts.deltaHistory.slice(),
      deltaSmoothingMax: ts.deltaSmoothingMax,
      panicMax: ts.panicMax,
      rawDelta: ts.rawDelta,
      now: ts.now,
      smoothStep: ts.smoothStep,
      duration: ts.getDuration(),
      durationMS: ts.getDurationMS(),
    };
  }

  it('matches stock TimeStep bit-for-bit across start, smoothDelta, step, updateFPS, blur/focus/pause/resume/resetDelta, sleep/wake & getDuration', () => {
    const stockWin = createFakeWindow({ startNow: 1000 });
    const slimWin = createFakeWindow({ startNow: 1000 });
    const StockTS = loadCjsInSandbox<TimeStepCtor>(STOCK_TIME_STEP, { window: stockWin });
    const SlimTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: slimWin });

    const cfg = {
      min: 10,
      target: 60,
      deltaHistory: 4,
      panicMax: 2,
      smoothStep: true,
    };
    const stockTs = new StockTS({ id: 'g' }, cfg);
    const slimTs = new SlimTS({ id: 'g' }, cfg);
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    const stockCalls: Array<[number, number]> = [];
    const slimCalls: Array<[number, number]> = [];
    stockTs.start((t, d) => stockCalls.push([t, d]));
    slimTs.start((t, d) => slimCalls.push([t, d]));
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    // Step through cooldown frames, normal frames, negative delta, panic spike (> _min=100ms), and 1s FPS update
    const timestamps = [1016, 1036, 1030, 1055, 1300, 1318, 2050, 2066];
    for (const t of timestamps) {
      stockWin.fireNextRaf(t);
      slimWin.fireNextRaf(t);
      expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));
    }
    expect(slimCalls).toEqual(stockCalls);

    // blur -> step (clamped to _target while unfocused) -> focus
    stockTs.blur();
    slimTs.blur();
    stockWin.fireNextRaf(2110);
    slimWin.fireNextRaf(2110);
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    stockWin.nowValue = 2200;
    slimWin.nowValue = 2200;
    stockTs.focus();
    slimTs.focus();
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    // pause -> advance clock -> resume
    stockWin.nowValue = 2300;
    slimWin.nowValue = 2300;
    stockTs.pause();
    slimTs.pause();
    stockWin.nowValue = 2800;
    slimWin.nowValue = 2800;
    stockTs.resume();
    slimTs.resume();
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    // sleep -> wake(true) seamless
    stockTs.sleep();
    slimTs.sleep();
    expect(stockWin.activeRafs.size).toBe(0);
    expect(slimWin.activeRafs.size).toBe(0);
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));

    stockWin.nowValue = 3000;
    slimWin.nowValue = 3000;
    stockTs.wake(true);
    slimTs.wake(true);
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));
    expect(slimTs.fpsLimitTriggered).toBe(false);
    expect(slimCalls).toEqual(stockCalls);

    // stop() returns this
    expect(slimTs.stop()).toBe(slimTs);
    expect(stockTs.stop()).toBe(stockTs);
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));
  });

  it('matches stock TimeStep bit-for-bit in fpsLimit (stepLimitFPS) and Ashtide smoothStep=false modes', () => {
    const stockWin = createFakeWindow({ startNow: 500 });
    const slimWin = createFakeWindow({ startNow: 500 });
    const StockTS = loadCjsInSandbox<TimeStepCtor>(STOCK_TIME_STEP, { window: stockWin });
    const SlimTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: slimWin });

    const cfg = { limit: 30, smoothStep: false };
    const stockTs = new StockTS({}, cfg);
    const slimTs = new SlimTS({}, cfg);

    const stockCalls: Array<[number, number]> = [];
    const slimCalls: Array<[number, number]> = [];
    stockTs.start((t, d) => stockCalls.push([t, d]));
    slimTs.start((t, d) => slimCalls.push([t, d]));

    for (const t of [516, 532, 548, 564, 580, 1550]) {
      stockWin.nowValue = t;
      slimWin.nowValue = t;
      stockWin.fireNextRaf(t);
      slimWin.fireNextRaf(t);
      expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));
    }
    // Manual tick() in fpsLimit mode
    stockWin.nowValue = 1600;
    slimWin.nowValue = 1600;
    stockTs.tick();
    slimTs.tick();
    expect(snapshotState(slimTs)).toEqual(snapshotState(stockTs));
    expect(slimCalls).toEqual(stockCalls);
    expect(slimCalls.length).toBeGreaterThan(0);
  });

  it('proves stock TimeStep crashes on repeat destroy()/stop() while slim is 100% idempotent with createGuard() teardown & start/wake throw rollback', () => {
    // Stock crash proof:
    const stockWin = createFakeWindow({ startNow: 100 });
    const StockTS = loadCjsInSandbox<TimeStepCtor>(STOCK_TIME_STEP, { window: stockWin });
    const stockTs = new StockTS({}, { smoothStep: false });
    stockTs.start(() => {});
    stockTs.destroy();
    expect(() => stockTs.destroy()).toThrow(/Cannot read properties of null.*stop/);
    expect(() => stockTs.stop()).toThrow(/Cannot read properties of null.*stop/);
    expect(() => stockTs.step(200)).toThrow(/callback is not a function/);
    expect(() => stockTs.wake()).toThrow(/Cannot read properties of null.*start/);
    expect(() => stockTs.start(() => {})).toThrow(/Cannot read properties of null.*start/);

    // Slim idempotency & post-destroy guard proof:
    const slimWin = createFakeWindow({ startNow: 100 });
    const SlimTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: slimWin });
    const slimTs = new SlimTS({ name: 'ashtide' }, { smoothStep: false });
    const cbCalls: number[] = [];
    slimTs.start((t) => {
      cbCalls.push(t);
      // Simulate Game.step -> runDestroy -> loop.destroy() from inside step()
      slimTs.destroy();
    });
    expect(slimWin.activeRafs.size).toBe(1);
    slimWin.fireNextRaf(116);
    expect(cbCalls).toEqual([116]);
    expect(slimWin.activeRafs.size).toBe(0);
    expect(slimTs._destroyed).toBe(true);
    expect(slimTs.raf).toBeNull();
    expect(slimTs.game).toBeNull();
    expect(slimTs.callback).toBeNull();
    expect(slimTs.running).toBe(false);
    expect(slimTs.started).toBe(false);

    // Every post-destroy lifecycle call is a clean no-op (0 crashes, 0 scheduled rAFs)
    expect(() => slimTs.destroy()).not.toThrow();
    expect(slimTs.stop()).toBe(slimTs);
    expect(() => slimTs.sleep()).not.toThrow();
    expect(() => slimTs.wake(true)).not.toThrow();
    expect(slimTs.start(() => {})).toBe(slimTs);
    expect(() => slimTs.tick()).not.toThrow();
    expect(() => slimTs.step(200)).not.toThrow();
    expect(() => slimTs.stepLimitFPS(200)).not.toThrow();
    expect(slimWin.activeRafs.size).toBe(0);

    // createGuard() + try/finally proof: even if stop() AND raf.destroy() both throw, both run, fields null, first error rethrows
    const guardWin = createFakeWindow({ startNow: 100 });
    const GuardTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: guardWin });
    const guardTs = new GuardTS({ id: 1 });
    let rafDestroyCalled = false;
    guardTs.stop = () => {
      throw new Error('stop-err');
    };
    guardTs.raf!.destroy = () => {
      rafDestroyCalled = true;
      throw new Error('raf-destroy-err');
    };
    expect(() => guardTs.destroy()).toThrow('stop-err');
    expect(rafDestroyCalled).toBe(true);
    expect(guardTs._destroyed).toBe(true);
    expect(guardTs.raf).toBeNull();
    expect(guardTs.game).toBeNull();
    expect(guardTs.callback).toBeNull();
    expect(guardTs.running).toBe(false);
    expect(guardTs.started).toBe(false);

    // start() & wake() rollback if raf.start() throws
    let failRaf = true;
    const rbWin = createFakeWindow({
      startNow: 400,
      throwOnRaf: () => (failRaf ? new Error('raf-fail') : null),
    });
    const RbTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: rbWin });
    const rbTs = new RbTS({});
    expect(() => rbTs.start(() => {})).toThrow('raf-fail');
    expect(rbTs.started).toBe(false);
    expect(rbTs.running).toBe(false);

    failRaf = false;
    rbTs.start(() => {});
    expect(rbTs.started).toBe(true);
    expect(rbTs.running).toBe(true);
    rbTs.sleep();
    const startBeforeWake = rbTs.startTime;
    failRaf = true;
    rbWin.nowValue = 900;
    expect(() => rbTs.wake(true)).toThrow('raf-fail');
    expect(rbTs.running).toBe(false);
    expect(rbTs.startTime).toBe(startBeforeWake);
    rbTs.destroy();
  });

  it('[R199-R2-1/2/3] handles setup & scheduling re-entrancy across VisibilityHandler, RequestAnimationFrame, and TimeStep.wake() without leaks or crashes', () => {
    type VisibilityHandlerFn = (game: unknown) => void;
    type RafCtor = new () => {
      isRunning: boolean;
      timeOutID: number | null;
      _destroyed?: boolean;
      start: (cb: (time: number) => void, forceSetTimeOut: boolean, delay: number) => void;
      stop: () => void;
      destroy: () => void;
    };
    // 1. [R199-R2-1 P1] VisibilityHandler setup re-entrancy & register-then-throw
    {
      // 1a: doc.addEventListener registers then synchronously emits DESTROY -> 0 leaked listeners, no crash
      const doc = createMockDocument({ hidden: false });
      const win = createFakeWindow();
      const events = new MiniEmitter();
      const origAdd = doc.addEventListener.bind(doc);
      doc.addEventListener = (type, fn, capture) => {
        origAdd(type, fn, capture);
        events.emit('destroy');
      };
      const SlimVis = loadCjsInSandbox<VisibilityHandlerFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
        document: doc,
        window: win,
      });
      expect(() => SlimVis({ events, config: { autoFocus: true } })).not.toThrow();
      expect(doc.activeListeners).toHaveLength(0);
      expect(win.onblur).toBeNull();
      expect(win.onfocus).toBeNull();
      expect(win.focusCalls).toHaveLength(0);
      expect(events.listenerCount('destroy')).toBe(0);
    }
    {
      // 1b: doc.addEventListener registers then throws -> listener detached & error rethrown
      const doc = createMockDocument({ hidden: false });
      const win = createFakeWindow();
      const events = new MiniEmitter();
      const origAdd = doc.addEventListener.bind(doc);
      doc.addEventListener = (type, fn, capture) => {
        origAdd(type, fn, capture);
        throw new Error('reg-then-throw');
      };
      const SlimVis = loadCjsInSandbox<VisibilityHandlerFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
        document: doc,
        window: win,
      });
      expect(() => SlimVis({ events, config: { autoFocus: true } })).toThrow('reg-then-throw');
      expect(doc.activeListeners).toHaveLength(0);
      expect(events.listenerCount('destroy')).toBe(0);
    }
    {
      // 1c: win.onblur setter emits DESTROY -> no TypeError on win.onfocus/win.focus, 0 leaked listeners/handlers
      const doc = createMockDocument({ hidden: false });
      const win = createFakeWindow();
      const events = new MiniEmitter();
      let blurSlot: (() => void) | null = null;
      let triggered = false;
      Object.defineProperty(win, 'onblur', {
        configurable: true,
        get: () => blurSlot,
        set: (v: (() => void) | null) => {
          blurSlot = v;
          if (!triggered && v !== null) {
            triggered = true;
            events.emit('destroy');
          }
        },
      });
      const SlimVis = loadCjsInSandbox<VisibilityHandlerFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
        document: doc,
        window: win,
      });
      expect(() => SlimVis({ events, config: { autoFocus: true } })).not.toThrow();
      expect(doc.activeListeners).toHaveLength(0);
      expect(blurSlot).toBeNull();
      expect(win.onfocus).toBeNull();
      expect(win.focusCalls).toHaveLength(0);
      expect(events.listenerCount('destroy')).toBe(0);
    }
    {
      // 1d: win.onfocus setter emits DESTROY -> no TypeError on win.focus, 0 leaked listeners/handlers
      const doc = createMockDocument({ hidden: false });
      const win = createFakeWindow();
      const events = new MiniEmitter();
      let focusSlot: (() => void) | null = null;
      let triggered = false;
      Object.defineProperty(win, 'onfocus', {
        configurable: true,
        get: () => focusSlot,
        set: (v: (() => void) | null) => {
          focusSlot = v;
          if (!triggered && v !== null) {
            triggered = true;
            events.emit('destroy');
          }
        },
      });
      const SlimVis = loadCjsInSandbox<VisibilityHandlerFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
        document: doc,
        window: win,
      });
      expect(() => SlimVis({ events, config: { autoFocus: true } })).not.toThrow();
      expect(doc.activeListeners).toHaveLength(0);
      expect(win.onblur).toBeNull();
      expect(focusSlot).toBeNull();
      expect(win.focusCalls).toHaveLength(0);
    }
    {
      // 1e: ev.once(DESTROY) emits DESTROY BEFORE registering cleanup -> late-bound DESTROY detached
      const doc = createMockDocument({ hidden: false });
      const win = createFakeWindow();
      const events = new MiniEmitter();
      const origOnce = events.once.bind(events);
      events.once = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'destroy') {
          fn.call(ctx); // triggers cleanup() before registration
          return origOnce(ev, fn, ctx);
        }
        return origOnce(ev, fn, ctx);
      };
      const SlimVis = loadCjsInSandbox<VisibilityHandlerFn>(PHASER_SLIM_VISIBILITY_HANDLER, {
        document: doc,
        window: win,
      });
      expect(() => SlimVis({ events, config: { autoFocus: true } })).not.toThrow();
      expect(events.listenerCount('destroy')).toBe(0);
      expect(doc.activeListeners).toHaveLength(0);
      expect(win.onblur).toBeNull();
      expect(win.onfocus).toBeNull();
    }

    // 2. [R199-R2-2 P2] RequestAnimationFrame re-entrant destroy()/stop() inside requestAnimationFrame & setTimeout
    {
      const win = createFakeWindow({ firstRafId: 1 });
      const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: win });
      const raf = new SlimRaf();
      const origRaf = win.requestAnimationFrame.bind(win);
      win.requestAnimationFrame = (fn) => {
        const id = origRaf(fn);
        raf.destroy();
        return id;
      };
      raf.start(() => {}, false, 16);
      expect(raf._destroyed).toBe(true);
      expect(raf.timeOutID).toBeNull();
      expect(win.activeRafs.size).toBe(0);
    }
    {
      const win = createFakeWindow({ firstTimeoutId: 10 });
      const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: win });
      const raf = new SlimRaf();
      const origSetTimeout = win.setTimeout.bind(win);
      let stepCallCount = 0;
      let stopOnSecondSchedule = false;
      win.setTimeout = (fn, delay) => {
        const id = origSetTimeout(fn, delay);
        if (stopOnSecondSchedule) {
          stopOnSecondSchedule = false;
          raf.stop();
        }
        return id;
      };
      raf.start(() => {
        stepCallCount += 1;
      }, true, 16);
      stopOnSecondSchedule = true;
      win.fireNextTimeout();
      expect(stepCallCount).toBe(0);
      expect(raf.isRunning).toBe(false);
      expect(raf.timeOutID).toBeNull();
      expect(win.activeTimeouts.size).toBe(0);
    }
    {
      // [R202-3 P1 Bug 1] Re-entrant stop()+start(cb2, true, 16) inside requestAnimationFrame MUST cancel stale id1,
      // preserve active id2 (setTimeout), and leave 0 leaked timers on stop()/destroy()
      const win = createFakeWindow({ firstRafId: 1, firstTimeoutId: 2 });
      const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: win });
      const raf = new SlimRaf();
      const origRaf = win.requestAnimationFrame.bind(win);
      let switched = false;
      let cb2Calls = 0;
      win.requestAnimationFrame = (fn) => {
        const id1 = origRaf(fn);
        if (!switched) {
          switched = true;
          raf.stop();
          raf.start(() => {
            cb2Calls += 1;
          }, true, 16);
        }
        return id1;
      };
      raf.start(() => {}, false, 0);
      expect(switched).toBe(true);
      expect(raf.isRunning).toBe(true);
      expect(raf.timeOutID).toBe(2);
      expect(win.activeRafs.size).toBe(0);
      expect(win.activeTimeouts.size).toBe(1);
      win.fireNextTimeout();
      expect(cb2Calls).toBe(1);
      raf.destroy();
      expect(win.activeRafs.size).toBe(0);
      expect(win.activeTimeouts.size).toBe(0);
    }
    {
      // [R202-3 P1 Bug 2] Uncaught throw inside step() callback MUST NOT wedge isRunning===true with timeOutID===null
      const win = createFakeWindow({ firstRafId: 1 });
      const SlimRaf = loadCjsInSandbox<RafCtor>(PHASER_SLIM_RAF, { window: win });
      const raf = new SlimRaf();
      raf.start(() => {
        throw new Error('step-cb-boom');
      }, false, 0);
      expect(() => win.fireNextRaf(16)).toThrow('step-cb-boom');
      expect(raf.isRunning).toBe(false);
      expect(raf.timeOutID).toBeNull();
      let recovered = 0;
      raf.start(() => {
        recovered += 1;
      }, false, 0);
      expect(raf.isRunning).toBe(true);
      win.fireNextRaf(32);
      expect(recovered).toBe(1);
      raf.destroy();
    }

    // 3. [R199-R2-3 P2] TimeStep.wake() re-entrant destroy() & stop() inside raf.start()
    {
      const win = createFakeWindow({ startNow: 200 });
      const SlimTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: win });
      const ts = new SlimTS({});
      let cbCalls = 0;
      ts.start(() => {
        cbCalls += 1;
      });
      ts.sleep();
      const origRaf = win.requestAnimationFrame.bind(win);
      win.requestAnimationFrame = (fn) => {
        const id = origRaf(fn);
        ts.destroy();
        return id;
      };
      ts.wake(true);
      expect(ts._destroyed).toBe(true);
      expect(ts.running).toBe(false);
      expect(cbCalls).toBe(0);
      expect(win.activeRafs.size).toBe(0);
    }
    {
      const win = createFakeWindow({ startNow: 200 });
      const SlimTS = loadCjsInSandbox<TimeStepCtor>(PHASER_SLIM_TIME_STEP, { window: win });
      const ts = new SlimTS({});
      let cbCalls = 0;
      ts.start(() => {
        cbCalls += 1;
      });
      ts.sleep();
      const origRaf = win.requestAnimationFrame.bind(win);
      win.requestAnimationFrame = (fn) => {
        const id = origRaf(fn);
        ts.stop();
        return id;
      };
      ts.wake(false);
      expect(ts.running).toBe(false);
      expect(ts.started).toBe(false);
      expect(cbCalls).toBe(0);
      expect(win.activeRafs.size).toBe(0);
    }
  });
});

describe('vite.config.ts W198 slim interception wiring (build + optimizeDeps slim only; full mode untouched)', () => {
  it('wires PHASER_SLIM_VISIBILITY_HANDLER, PHASER_SLIM_TIME_STEP, and PHASER_SLIM_RAF cleanly in slim mode and leaves full mode untouched', async () => {
    expect(existsSync(PHASER_SLIM_VISIBILITY_HANDLER)).toBe(true);
    expect(existsSync(PHASER_SLIM_TIME_STEP)).toBe(true);
    expect(existsSync(PHASER_SLIM_RAF)).toBe(true);

    const expectedVis = PHASER_SLIM_VISIBILITY_HANDLER.replace(/\\/g, '/');
    const expectedTs = PHASER_SLIM_TIME_STEP.replace(/\\/g, '/');
    const expectedRaf = PHASER_SLIM_RAF.replace(/\\/g, '/');

    const slimCfg = createAshtideViteConfig({ projectRoot: CONFIG_ROOT, env: {} });
    const buildPlugin = (slimCfg.plugins ?? []).find(
      (p): p is Plugin =>
        Boolean(p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals'),
    );
    expect(buildPlugin).toBeDefined();
    expect(buildPlugin?.apply).toBe('build');

    const optDepsPlugin = (
      slimCfg.optimizeDeps as { rolldownOptions?: { plugins?: Plugin[] } } | undefined
    )?.rolldownOptions?.plugins?.find((p) => p.name === 'ashtide-phaser-slim-internals');
    expect(optDepsPlugin).toBeDefined();
    expect(optDepsPlugin?.apply).toBeUndefined();

    const directPlugin = createPhaserSlimInternalsPlugin(CONFIG_ROOT);
    const resolveId = (plugin: Plugin, source: string, importer?: string) => {
      const hook = plugin.resolveId;
      const fn = typeof hook === 'function' ? hook : hook?.handler;
      return fn?.call({} as never, source, importer, { attributes: {}, isEntry: false });
    };

    const gameImporter = resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/Game.js').replace(
      /\\/g,
      '/',
    );
    const tsImporter = resolve(CONFIG_ROOT, 'node_modules/phaser/src/core/TimeStep.js').replace(
      /\\/g,
      '/',
    );

    for (const plugin of [buildPlugin!, optDepsPlugin!, directPlugin]) {
      expect(await resolveId(plugin, 'phaser/src/core/VisibilityHandler.js')).toBe(expectedVis);
      expect(await resolveId(plugin, 'phaser/src/core/TimeStep.js')).toBe(expectedTs);
      expect(await resolveId(plugin, 'phaser/src/dom/RequestAnimationFrame.js')).toBe(expectedRaf);
      expect(await resolveId(plugin, './VisibilityHandler', gameImporter)).toBe(expectedVis);
      expect(await resolveId(plugin, './TimeStep', gameImporter)).toBe(expectedTs);
      expect(await resolveId(plugin, '../dom/RequestAnimationFrame', tsImporter)).toBe(expectedRaf);
      expect(await resolveId(plugin, './phaser-slim-raf.cjs', expectedTs)).toBe(expectedRaf);
    }

    // Full mode does NOT attach the slim internals plugin
    const fullCfg = createAshtideViteConfig({
      projectRoot: CONFIG_ROOT,
      env: { ASHTIDE_PHASER_MODE: 'full' },
    });
    expect(
      (fullCfg.plugins ?? []).some(
        (p) => p && typeof p === 'object' && 'name' in p && p.name === 'ashtide-phaser-slim-internals',
      ),
    ).toBe(false);
    expect(fullCfg.optimizeDeps).toBeUndefined();
  });
});
