import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_CANVAS_TEXTURE,
  PHASER_SLIM_FRAME,
  PHASER_SLIM_TEXTURE,
  PHASER_SLIM_TEXTURE_MANAGER,
} from '../vite.config.ts';

interface EmitterEntry {
  fn: (...args: unknown[]) => void;
  ctx: unknown;
  once: boolean;
}

interface MiniEmitterInstance {
  listeners: Map<string, EmitterEntry[]>;
  on(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
  once(ev: string, fn: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
  off(ev: string, fn?: (...args: unknown[]) => void, ctx?: unknown): MiniEmitterInstance;
  emit(ev: string, ...args: unknown[]): boolean;
  removeAllListeners(ev?: string): MiniEmitterInstance;
  listenerCount(ev: string): number;
}

const MiniEmitter = function (this: MiniEmitterInstance) {
  this.listeners = new Map();
} as unknown as new () => MiniEmitterInstance;

MiniEmitter.prototype.on = function (
  this: MiniEmitterInstance,
  ev: string,
  fn: (...args: unknown[]) => void,
  ctx?: unknown,
) {
  const list = this.listeners.get(ev) ?? [];
  list.push({ fn, ctx, once: false });
  this.listeners.set(ev, list);
  return this;
};

MiniEmitter.prototype.once = function (
  this: MiniEmitterInstance,
  ev: string,
  fn: (...args: unknown[]) => void,
  ctx?: unknown,
) {
  const list = this.listeners.get(ev) ?? [];
  list.push({ fn, ctx, once: true });
  this.listeners.set(ev, list);
  return this;
};

MiniEmitter.prototype.off = function (
  this: MiniEmitterInstance,
  ev: string,
  fn?: (...args: unknown[]) => void,
  ctx?: unknown,
) {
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
};

MiniEmitter.prototype.emit = function (
  this: MiniEmitterInstance,
  ev: string,
  ...args: unknown[]
) {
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
};

MiniEmitter.prototype.removeAllListeners = function (
  this: MiniEmitterInstance,
  ev?: string,
) {
  if (ev === undefined) {
    this.listeners.clear();
  } else {
    this.listeners.delete(ev);
  }
  return this;
};

MiniEmitter.prototype.listenerCount = function (this: MiniEmitterInstance, ev: string) {
  return this.listeners.get(ev)?.length ?? 0;
};

const RealClass = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/utils/Class.js'));
const RealConst = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/const.js'));
const RealClamp = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Clamp.js'));
const RealIsPowerOfTwo = loadCjs(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/pow2/IsSizePowerOfTwo.js'),
);
const RealScaleModes = loadCjs(
  resolve(CONFIG_ROOT, 'node_modules/phaser/src/renderer/ScaleModes.js'),
);
const SlimUnsupported = loadCjs(
  resolve(CONFIG_ROOT, 'tools/release/phaser-slim-unsupported.cjs'),
);

function loadCjs(
  absPath: string,
  customRequire?: (id: string) => unknown,
  extraGlobals?: Record<string, unknown>,
): unknown {
  const code = readFileSync(absPath, 'utf8');
  const mod: { exports: unknown } = { exports: {} };
  const dir = dirname(absPath);
  const req = (id: string): unknown => {
    if (id === 'phaser/src/utils/Class.js' || id === '../utils/Class') return RealClass;
    if (id === 'phaser/src/const.js' || id === '../../const') return RealConst;
    if (id === 'phaser/src/math/Clamp.js') return RealClamp;
    if (id === 'phaser/src/math/pow2/IsSizePowerOfTwo.js' || id === '../math/pow2/IsSizePowerOfTwo') {
      return RealIsPowerOfTwo;
    }
    if (id === '../renderer/ScaleModes') return RealScaleModes;
    if (id === './phaser-slim-unsupported.cjs') return SlimUnsupported;
    if (customRequire) {
      return customRequire(id);
    }
    if (id.startsWith('.')) {
      const target = id.endsWith('.js') || id.endsWith('.cjs') ? id : `${id}.js`;
      return loadCjs(resolve(dir, target), undefined, extraGlobals);
    }
    throw new Error(`Unexpected require(${id}) in ${absPath}`);
  };
  const ctx = createContext({
    module: mod,
    exports: mod.exports,
    require: req,
    Uint8Array,
    console,
    ...(extraGlobals ?? {}),
  });
  runInContext(code, ctx);
  return mod.exports;
}

class FakeHTMLCanvasElement {
  width = 1;
  height = 1;
  getContext() {
    return {
      clearRect: () => undefined,
      drawImage: () => undefined,
    };
  }
}

class FakeWebGLTextureWrapper {
  id: number;
  constructor(id: number) {
    this.id = id;
  }
}

interface SpawnedImage {
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  src: string;
}

interface CanvasPoolLike {
  create(
    parent: unknown,
    width?: number,
    height?: number,
    canvasType?: number,
    selfParent?: boolean,
  ): FakeHTMLCanvasElement;
  remove(parent: unknown): void;
  total(): number;
  free(): number;
  pool: Array<{ parent: unknown; canvas: FakeHTMLCanvasElement; type: number }>;
}

interface SlimTextureManagerInstance extends MiniEmitterInstance {
  game: unknown;
  list: Record<string, { key: string; destroy: () => void; source?: unknown[]; _destroyed?: boolean }>;
  _pending: number;
  _booted: boolean;
  _booting: boolean;
  _destroying: boolean;
  _destroyed: boolean;
  silentWarnings: boolean;
  boot(): void;
  updatePending(): void;
  checkKey(key: string): boolean;
  remove(key: unknown): SlimTextureManagerInstance;
  removeKey(key: string): SlimTextureManagerInstance;
  addBase64(key: string, data: string): SlimTextureManagerInstance;
  addImage(key: string, source: unknown, dataSource?: unknown): unknown;
  createCanvas(key: string, width?: number, height?: number): unknown;
  addCanvas(key: string, source: unknown, skipCache?: boolean): unknown;
  addUint8Array(key: string, data: Uint8Array, width: number, height: number): unknown;
  create(key: string, source: unknown, width?: number, height?: number): unknown;
  exists(key: string): boolean;
  get(key?: unknown): unknown;
  renameTexture(currentKey: string, newKey: string): boolean;
  each(callback: (...args: unknown[]) => void, scope?: unknown, ...extra: unknown[]): void;
  destroy(): void;
}

function loadSlimTextureStack(options?: {
  onImageSrc?: (img: SpawnedImage, value: string) => void;
  onImageCtor?: (img: SpawnedImage) => void;
}) {
  const spawnedImages: SpawnedImage[] = [];

  class FakeImage implements SpawnedImage {
    width = 16;
    height = 16;
    naturalWidth = 16;
    naturalHeight = 16;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private _src = '';
    constructor() {
      spawnedImages.push(this);
      options?.onImageCtor?.(this);
    }
    get src() {
      return this._src;
    }
    set src(value: string) {
      this._src = value;
      options?.onImageSrc?.(this, value);
    }
  }

  const domGlobals: Record<string, unknown> = {
    HTMLCanvasElement: FakeHTMLCanvasElement,
    window: {},
    document: {
      createElement: (tag: string) => {
        if (tag === 'canvas') return new FakeHTMLCanvasElement();
        throw new Error(`Unexpected tag: ${tag}`);
      },
    },
    Image: FakeImage,
  };

  const RealSmoothing = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/display/canvas/Smoothing.js'),
    undefined,
    domGlobals,
  );
  const RealCanvasPool = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/display/canvas/CanvasPool.js'),
    (id) => {
      if (id === './Smoothing') return RealSmoothing;
      throw new Error(`Unexpected CanvasPool require: ${id}`);
    },
    domGlobals,
  ) as CanvasPoolLike;

  const RealTextureSource = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/textures/TextureSource.js'),
    (id) => {
      if (id === '../display/canvas/CanvasPool') return RealCanvasPool;
      if (id === '../renderer/webgl/wrappers/WebGLTextureWrapper') return FakeWebGLTextureWrapper;
      throw new Error(`Unexpected TextureSource require: ${id}`);
    },
    domGlobals,
  );

  const SlimFrame = loadCjs(PHASER_SLIM_FRAME, undefined, domGlobals);

  const SlimTexture = loadCjs(
    PHASER_SLIM_TEXTURE,
    (id) => {
      if (id === 'phaser/src/textures/Frame.js') return SlimFrame;
      if (id === 'phaser/src/textures/TextureSource.js') return RealTextureSource;
      throw new Error(`Unexpected SlimTexture require: ${id}`);
    },
    domGlobals,
  );

  const SlimCanvasTexture = loadCjs(
    PHASER_SLIM_CANVAS_TEXTURE,
    (id) => {
      if (id === 'phaser/src/textures/Texture.js') return SlimTexture;
      throw new Error(`Unexpected SlimCanvasTexture require: ${id}`);
    },
    domGlobals,
  );

  const SlimTextureManager = loadCjs(
    PHASER_SLIM_TEXTURE_MANAGER,
    (id) => {
      if (id === 'phaser/src/display/canvas/CanvasPool.js') return RealCanvasPool;
      if (id === 'phaser/src/textures/CanvasTexture.js') return SlimCanvasTexture;
      if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
      if (id === 'phaser/src/textures/events/index.js') {
        return {
          ADD: 'addtexture',
          ADD_KEY: 'addtexture-',
          ERROR: 'onerror',
          LOAD: 'onload',
          READY: 'ready',
          REMOVE: 'removetexture',
          REMOVE_KEY: 'removetexture-',
        };
      }
      if (id === 'phaser/src/textures/Frame.js') return SlimFrame;
      if (id === 'phaser/src/core/events/index.js') return { BOOT: 'boot', DESTROY: 'destroy' };
      if (id === 'phaser/src/textures/Texture.js') return SlimTexture;
      throw new Error(`Unexpected SlimTextureManager require: ${id}`);
    },
    domGlobals,
  ) as new (game: unknown) => SlimTextureManagerInstance;

  return {
    RealCanvasPool,
    SlimTexture,
    SlimCanvasTexture,
    SlimTextureManager,
    spawnedImages,
    FakeHTMLCanvasElement,
  };
}

function makeGameFixture(configOverride?: {
  defaultImage?: string | null;
  missingImage?: string | null;
  whiteImage?: string | null;
  withWebGL?: boolean;
}) {
  const events = new MiniEmitter();
  let nextGpuId = 1;
  const liveGpuTextures = new Set<FakeWebGLTextureWrapper>();
  let failNextCanvasTexture = false;

  const allocGpu = () => {
    const tex = new FakeWebGLTextureWrapper(nextGpuId++);
    liveGpuTextures.add(tex);
    return tex;
  };

  const withWebGL = configOverride?.withWebGL ?? true;
  const renderer = withWebGL
    ? {
        gl: { ok: true },
        createCanvasTexture: () => {
          if (failNextCanvasTexture) {
            failNextCanvasTexture = false;
            throw new Error('gl-create-canvas-texture-boom');
          }
          return allocGpu();
        },
        createTextureFromSource: () => allocGpu(),
        createUint8ArrayTexture: () => allocGpu(),
        setTextureFilter: () => undefined,
        updateCanvasTexture: () => undefined,
        deleteTexture: (tex: FakeWebGLTextureWrapper) => {
          liveGpuTextures.delete(tex);
        },
      }
    : null;

  const game = {
    events,
    renderer,
    config: {
      antialias: true,
      defaultImage: configOverride && 'defaultImage' in configOverride ? configOverride.defaultImage : 'data:def',
      missingImage: configOverride && 'missingImage' in configOverride ? configOverride.missingImage : 'data:miss',
      whiteImage: configOverride && 'whiteImage' in configOverride ? configOverride.whiteImage : 'data:white',
    },
  };

  return {
    game,
    events,
    liveGpuTextures,
    setFailNextCanvasTexture(v: boolean) {
      failNextCanvasTexture = v;
    },
  };
}

describe('[R157-2 P1] TextureManager slim lifecycle, CanvasPool & emit rollback hardening', () => {
  it('Defect A: guards all creation entrypoints against _destroyed, _destroying, and !game without CanvasPool/GPU/Image leaks, and recycles CanvasPool on createCanvas failure', () => {
    const { RealCanvasPool, SlimTextureManager, spawnedImages, FakeHTMLCanvasElement } =
      loadSlimTextureStack();
    const { game, liveGpuTextures, setFailNextCanvasTexture } = makeGameFixture({
      defaultImage: null,
      missingImage: null,
      whiteImage: null,
    });
    const tm = new SlimTextureManager(game);
    tm.silentWarnings = true;

    // 1. createCanvas() MUST recycle CanvasPool canvas when renderer/CanvasTexture construction throws
    setFailNextCanvasTexture(true);
    expect(() => tm.createCanvas('failCanvasCtor', 64, 64)).toThrow(
      'gl-create-canvas-texture-boom',
    );
    expect(RealCanvasPool.total()).toBe(0);
    expect(tm.exists('failCanvasCtor')).toBe(false);
    expect(liveGpuTextures.size).toBe(0);

    // 2. createCanvas() MUST recycle CanvasPool canvas if addCanvas returns null
    const origAddCanvas = tm.addCanvas.bind(tm);
    tm.addCanvas = () => null;
    expect(tm.createCanvas('nullAddCanvas', 32, 32)).toBeNull();
    expect(RealCanvasPool.total()).toBe(0);
    tm.addCanvas = origAddCanvas;

    // 3. Re-entrant creation calls during _destroying (inside texture.destroy()) MUST all return null with 0 leaks
    const liveTex = tm.createCanvas('live', 32, 32) as {
      destroy: () => void;
    };
    expect(liveTex).toBeTruthy();
    expect(RealCanvasPool.total()).toBe(1);
    expect(liveGpuTextures.size).toBe(1);

    let sawDestroyingFlag = false;
    let midDestroyResults: unknown[] = [];
    const origLiveDestroy = liveTex.destroy.bind(liveTex);
    liveTex.destroy = () => {
      sawDestroyingFlag = tm._destroying === true && tm._destroyed === false;
      const extCanvas = new FakeHTMLCanvasElement();
      extCanvas.width = 16;
      extCanvas.height = 16;
      const imgsBefore = spawnedImages.length;
      midDestroyResults = [
        tm.createCanvas('midC', 16, 16),
        tm.addCanvas('midAC', extCanvas, false),
        tm.addCanvas('midACSkip', extCanvas, true),
        tm.addImage('midImg', { width: 8, height: 8 }),
        tm.addUint8Array('midU8', new Uint8Array(4), 1, 1),
        tm.create('midRaw', { width: 8, height: 8 }),
        tm.addBase64('midB64', 'data:mid') === tm && spawnedImages.length === imgsBefore,
      ];
      // Re-entrant destroy() MUST be a no-op
      tm.destroy();
      origLiveDestroy();
    };

    expect(() => tm.destroy()).not.toThrow();
    expect(sawDestroyingFlag).toBe(true);
    expect(midDestroyResults).toEqual([null, null, null, null, null, null, true]);
    expect([tm._destroying, tm._destroyed, tm.game]).toEqual([false, true, null]);
    expect(RealCanvasPool.total()).toBe(0);
    expect(liveGpuTextures.size).toBe(0);

    // 4. Post-destroy calls MUST NOT crash with TypeError or leak CanvasPool/GPU/Image resources
    const poolLenBefore = RealCanvasPool.pool.length;
    const imgsBeforePost = spawnedImages.length;
    const extCanvas = new FakeHTMLCanvasElement();
    extCanvas.width = 16;
    extCanvas.height = 16;

    expect(tm.createCanvas('postC', 64, 64)).toBeNull();
    expect(tm.addCanvas('postAC', extCanvas, false)).toBeNull();
    expect(tm.addCanvas('postACSkip', extCanvas, true)).toBeNull();
    expect(tm.addImage('postImg', { width: 8, height: 8 })).toBeNull();
    expect(tm.addUint8Array('postU8', new Uint8Array(4), 1, 1)).toBeNull();
    expect(tm.create('postRaw', { width: 8, height: 8 })).toBeNull();
    expect(tm.addBase64('postB64', 'data:post')).toBe(tm);

    expect(RealCanvasPool.total()).toBe(0);
    expect(RealCanvasPool.pool.length).toBe(poolLenBefore);
    expect(liveGpuTextures.size).toBe(0);
    expect(spawnedImages.length).toBe(imgsBeforePost);
    expect(Object.keys(tm.list)).toEqual([]);

    // 5. Missing game (!this.game) before destroy() MUST also guard cleanly without TypeError or CanvasPool leak
    const { game: game2, liveGpuTextures: gpu2 } = makeGameFixture({
      defaultImage: null,
      missingImage: null,
      whiteImage: null,
    });
    const tmNoGame = new SlimTextureManager(game2);
    tmNoGame.silentWarnings = true;
    tmNoGame.game = null;
    expect(tmNoGame.createCanvas('noGameC', 32, 32)).toBeNull();
    expect(tmNoGame.addCanvas('noGameAC', extCanvas, false)).toBeNull();
    expect(tmNoGame.addCanvas('noGameACSkip', extCanvas, true)).toBeNull();
    expect(tmNoGame.addImage('noGameImg', { width: 8, height: 8 })).toBeNull();
    expect(tmNoGame.addUint8Array('noGameU8', new Uint8Array(4), 1, 1)).toBeNull();
    expect(tmNoGame.create('noGameRaw', { width: 8, height: 8 })).toBeNull();
    expect(RealCanvasPool.total()).toBe(0);
    expect(gpu2.size).toBe(0);
  });

  it('Defect B: rolls back list[key], GPU textures & CanvasPool when Events.ADD or Events.ADD_KEY throws across all creation paths, preserves replacement textures, and guards re-entrant destroy()', () => {
    const { RealCanvasPool, SlimTextureManager, spawnedImages, FakeHTMLCanvasElement } =
      loadSlimTextureStack();
    const { game, liveGpuTextures } = makeGameFixture({
      defaultImage: null,
      missingImage: null,
      whiteImage: null,
    });
    const tm = new SlimTextureManager(game);
    tm.silentWarnings = true;

    // 1. Throw inside Events.ADD across createCanvas, addCanvas, addImage, addUint8Array, addBase64
    let shouldThrowAdd = true;
    tm.on('addtexture', (_key: unknown, tex: unknown) => {
      if (shouldThrowAdd) {
        // Also verify secondary destroy error does not mask primary ADD error
        const t = tex as { destroy: () => void };
        const orig = t.destroy.bind(t);
        t.destroy = () => {
          orig();
          throw new Error('secondary-rollback-destroy-err');
        };
        throw new Error('add-listener-boom');
      }
    });

    expect(() => tm.createCanvas('kCanvas', 32, 32)).toThrow('add-listener-boom');
    expect([tm.exists('kCanvas'), RealCanvasPool.total(), liveGpuTextures.size]).toEqual([false, 0, 0]);

    const c = new FakeHTMLCanvasElement();
    c.width = 16;
    c.height = 16;
    expect(() => tm.addCanvas('kAddCanvas', c)).toThrow('add-listener-boom');
    expect([tm.exists('kAddCanvas'), RealCanvasPool.total(), liveGpuTextures.size]).toEqual([false, 0, 0]);

    expect(() => tm.addImage('kImg', { width: 16, height: 16 })).toThrow('add-listener-boom');
    expect([tm.exists('kImg'), liveGpuTextures.size]).toEqual([false, 0]);

    expect(() => tm.addUint8Array('kU8', new Uint8Array(16), 2, 2)).toThrow('add-listener-boom');
    expect([tm.exists('kU8'), liveGpuTextures.size]).toEqual([false, 0]);

    tm.addBase64('kB64', 'data:kB64');
    const b64Img = spawnedImages[spawnedImages.length - 1]!;
    expect(() => b64Img.onload?.()).toThrow('add-listener-boom');
    expect([tm.exists('kB64'), liveGpuTextures.size]).toEqual([false, 0]);

    // 2. Throw inside Events.ADD_KEY + key MUST also roll back cleanly
    shouldThrowAdd = false;
    tm.once('addtexture-kKeyBoom', () => {
      throw new Error('add-key-listener-boom');
    });
    expect(() => tm.createCanvas('kKeyBoom', 32, 32)).toThrow('add-key-listener-boom');
    expect([tm.exists('kKeyBoom'), RealCanvasPool.total(), liveGpuTextures.size]).toEqual([false, 0, 0]);

    // Retrying same key after rollback MUST succeed
    const retried = tm.createCanvas('kKeyBoom', 32, 32);
    expect(retried).toBeTruthy();
    expect([tm.exists('kKeyBoom'), RealCanvasPool.total(), liveGpuTextures.size]).toEqual([true, 1, 1]);
    tm.remove('kKeyBoom');
    expect([RealCanvasPool.total(), liveGpuTextures.size]).toEqual([0, 0]);

    // 3. Replacement texture inserted by ADD listener before throwing MUST NOT be deleted or destroyed
    let replacement: unknown = null;
    tm.once('addtexture', (key: unknown) => {
      if (key === 'kSwap') {
        tm.remove('kSwap');
        replacement = tm.addImage('kSwap', { width: 8, height: 8 });
        throw new Error('swap-then-throw');
      }
    });
    expect(() => tm.addImage('kSwap', { width: 16, height: 16 })).toThrow('swap-then-throw');
    expect(tm.exists('kSwap')).toBe(true);
    expect(tm.get('kSwap')).toBe(replacement);
    expect(liveGpuTextures.size).toBe(1);
    tm.remove('kSwap');
    expect(liveGpuTextures.size).toBe(0);

    // 3b. [R193-R2-1 P1] createCanvas() swap-then-throw MUST NOT double-free the recycled CanvasPool element
    {
      let canvasReplacement: { canvas: { width: number; height: number } } | null = null;
      tm.once('addtexture', (key: unknown) => {
        if (key === 'kCanvasSwap') {
          tm.remove('kCanvasSwap');
          canvasReplacement = tm.createCanvas('kCanvasSwap', 64, 64) as {
            canvas: { width: number; height: number };
          };
          throw new Error('canvas-swap-then-throw');
        }
      });
      expect(() => tm.createCanvas('kCanvasSwap', 32, 32)).toThrow('canvas-swap-then-throw');
      expect(tm.exists('kCanvasSwap')).toBe(true);
      expect(tm.get('kCanvasSwap')).toBe(canvasReplacement);
      expect(canvasReplacement!.canvas.width).toBe(64);
      expect(canvasReplacement!.canvas.height).toBe(64);
      expect(RealCanvasPool.total()).toBe(1);
      expect(liveGpuTextures.size).toBe(1);
      tm.remove('kCanvasSwap');
      expect([RealCanvasPool.total(), liveGpuTextures.size]).toEqual([0, 0]);
    }

    // 4. Re-entrant destroy() inside Events.ADD (non-throwing) skips ADD_KEY & LOAD, returns null,
    // leaks 0 GPU/CanvasPool, AND MUST NOT double-free if another component recycles the freed canvas!
    {
      const { game: gRe, liveGpuTextures: gpuRe } = makeGameFixture({
        defaultImage: null,
        missingImage: null,
        whiteImage: null,
      });
      const tmRe = new SlimTextureManager(gRe);
      tmRe.silentWarnings = true;
      let addKeyFired = 0;
      let recycledCanvas: { width: number; height: number } | null = null;
      tmRe.on('addtexture', () => {
        tmRe.destroy();
        // Another live owner immediately reuses the freed pool slot
        recycledCanvas = RealCanvasPool.create({ tag: 'other-owner' }, 96, 48, 1, false) as {
          width: number;
          height: number;
        };
      });
      tmRe.on('addtexture-boomCanvas', () => {
        addKeyFired += 1;
      });
      expect(tmRe.createCanvas('boomCanvas', 32, 32)).toBeNull();
      expect(addKeyFired).toBe(0);
      expect([tmRe._destroyed, gpuRe.size]).toEqual([true, 0]);
      expect(recycledCanvas!.width).toBe(96);
      expect(recycledCanvas!.height).toBe(48);
      expect(RealCanvasPool.total()).toBe(1);
      RealCanvasPool.remove(recycledCanvas);
      expect(RealCanvasPool.total()).toBe(0);
      expect(Object.keys(tmRe.list)).toEqual([]);
    }

    // 5. Re-entrant destroy() inside Events.ADD that ALSO throws MUST NOT double-destroy texture
    {
      const { game: gReThrow, liveGpuTextures: gpuReThrow } = makeGameFixture({
        defaultImage: null,
        missingImage: null,
        whiteImage: null,
      });
      const tmReThrow = new SlimTextureManager(gReThrow);
      tmReThrow.silentWarnings = true;
      let texDestroyCalls = 0;
      tmReThrow.on('addtexture', (_k: unknown, tex: unknown) => {
        const t = tex as { destroy: () => void };
        const orig = t.destroy.bind(t);
        t.destroy = () => {
          texDestroyCalls += 1;
          orig();
        };
        tmReThrow.destroy();
        throw new Error('destroy-then-throw');
      });
      expect(() => tmReThrow.addImage('reThrowImg', { width: 16, height: 16 })).toThrow(
        'destroy-then-throw',
      );
      expect(texDestroyCalls).toBe(1);
      expect([tmReThrow._destroyed, gpuReThrow.size]).toEqual([true, 0]);
    }
  });

  it('Defect C: boot() enforces _booted/_booting idempotency, tracks _pending accurately when keys are skipped or load synchronously, and rolls back cleanly on throw or mid-boot destroy()', () => {
    // Case 1: Duplicate & re-entrant boot() MUST be strict no-ops (no duplicate listeners/images/READY)
    {
      let reentrantAttempted = false;
      let activeTm: SlimTextureManagerInstance | null = null;
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack({
        onImageCtor: () => {
          if (!reentrantAttempted && activeTm) {
            reentrantAttempted = true;
            expect(activeTm._booting).toBe(true);
            activeTm.boot();
          }
        },
      });
      const { game, events } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      activeTm = tm;
      tm.silentWarnings = true;

      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
        // Re-entrant boot() inside READY MUST also be a no-op
        tm.boot();
      });

      events.emit('boot');
      expect(reentrantAttempted).toBe(true);
      expect([tm._booted, tm._booting, tm._pending]).toEqual([true, false, 3]);
      expect(spawnedImages).toHaveLength(3);
      expect(events.listenerCount('destroy')).toBe(1);
      expect(tm.listenerCount('onload')).toBe(1);
      expect(tm.listenerCount('onerror')).toBe(1);

      // Direct duplicate boot() while pending MUST be a no-op
      tm.boot();
      expect(spawnedImages).toHaveLength(3);
      expect(events.listenerCount('destroy')).toBe(1);
      expect(tm.listenerCount('onload')).toBe(1);
      expect(tm.listenerCount('onerror')).toBe(1);

      spawnedImages[0]!.onload!();
      spawnedImages[1]!.onload!();
      spawnedImages[2]!.onload!();
      expect(readyCount).toBe(1);
      expect([tm._pending, tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0, 0]);

      // Direct duplicate boot() after READY MUST be a no-op
      tm.boot();
      expect(readyCount).toBe(1);
      expect(spawnedImages).toHaveLength(3);
      expect(events.listenerCount('destroy')).toBe(1);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);

      tm.destroy();
      expect([tm._booted, tm._booting, tm._destroyed]).toEqual([false, false, true]);
      expect(events.listenerCount('destroy')).toBe(0);
    }

    // Case 2: Pre-existing __DEFAULT skips checkKey -> _pending MUST be 2 (not 3), READY fires, 0 leaked LOAD/ERROR listeners
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, events } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      tm.addImage('__DEFAULT', { width: 4, height: 4 });
      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });

      events.emit('boot');
      expect(spawnedImages).toHaveLength(2);
      expect(tm._pending).toBe(2);
      expect(readyCount).toBe(0);

      spawnedImages[0]!.onload!();
      expect(readyCount).toBe(0);
      spawnedImages[1]!.onerror!();
      expect(readyCount).toBe(1);
      expect([tm._pending, tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0, 0]);
      tm.destroy();
    }

    // Case 3: ALL 3 default/base64 keys pre-existing -> 0 Images spawned, READY fires immediately, 0 leaked LOAD/ERROR listeners
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, events } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      tm.addImage('__DEFAULT', { width: 4, height: 4 });
      tm.addImage('__MISSING', { width: 4, height: 4 });
      tm.addImage('__WHITE', { width: 4, height: 4 });

      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });

      events.emit('boot');
      expect(spawnedImages).toHaveLength(0);
      expect(readyCount).toBe(1);
      expect([tm._pending, tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0, 0]);
      tm.destroy();
    }

    // Case 4: __DEFAULT added externally between boot() queueing and async onload -> READY still fires & listeners detach
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, events } = makeGameFixture({
        defaultImage: 'data:def',
        missingImage: null,
        whiteImage: null,
      });
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });

      events.emit('boot');
      expect(spawnedImages).toHaveLength(1);
      expect(tm._pending).toBe(1);
      // Race: external code registers __DEFAULT before async onload completes
      tm.addImage('__DEFAULT', { width: 4, height: 4 });
      spawnedImages[0]!.onload!();
      expect(readyCount).toBe(1);
      expect([tm._pending, tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0, 0]);
      tm.destroy();
    }

    // Case 5: Synchronous image.onload inside image.src = data -> READY fires ONCE after all 3 + __NORMAL are created
    {
      const { SlimTextureManager } = loadSlimTextureStack({
        onImageSrc: (img) => {
          img.onload?.();
        },
      });
      const { game, events } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      let readyCount = 0;
      let hadAllAtReady = false;
      tm.on('ready', () => {
        readyCount += 1;
        hadAllAtReady =
          tm.exists('__DEFAULT') &&
          tm.exists('__MISSING') &&
          tm.exists('__WHITE') &&
          tm.exists('__NORMAL');
      });

      events.emit('boot');
      expect(readyCount).toBe(1);
      expect(hadAllAtReady).toBe(true);
      expect([tm._pending, tm._booted, tm._booting]).toEqual([0, true, false]);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);
      tm.destroy();
    }

    // Case 6: Mid-boot throw (on __NORMAL ADD) rolls back listeners, GPU textures & stale boot images and allows clean retry
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, events, liveGpuTextures } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      let failNormal = true;
      tm.on('addtexture', (key: unknown) => {
        if (key === '__NORMAL' && failNormal) {
          throw new Error('boot-normal-add-boom');
        }
      });

      expect(() => tm.boot()).toThrow('boot-normal-add-boom');
      expect([tm._booted, tm._booting, tm._pending]).toEqual([false, false, 0]);
      expect(tm.exists('__NORMAL')).toBe(false);
      expect(liveGpuTextures.size).toBe(0);
      expect(events.listenerCount('destroy')).toBe(0);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);
      expect(spawnedImages).toHaveLength(3);

      // Stale onload/onerror from the aborted boot MUST be strict no-ops
      spawnedImages[0]!.onload!();
      spawnedImages[1]!.onerror!();
      expect(tm.exists('__DEFAULT')).toBe(false);
      expect(liveGpuTextures.size).toBe(0);

      // Clean retry boot() succeeds
      failNormal = false;
      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });
      expect(() => tm.boot()).not.toThrow();
      expect([tm._booted, tm._booting, tm._pending]).toEqual([true, false, 3]);
      expect(spawnedImages).toHaveLength(6);
      spawnedImages[3]!.onload!();
      spawnedImages[4]!.onload!();
      spawnedImages[5]!.onload!();
      expect(readyCount).toBe(1);
      expect([tm.exists('__DEFAULT'), tm.exists('__MISSING'), tm.exists('__WHITE'), tm.exists('__NORMAL')]).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);
      tm.destroy();
      expect(liveGpuTextures.size).toBe(0);
    }

    // Case 7: Mid-boot re-entrant destroy() inside game.events.once(DESTROY) detaches late-bound DESTROY listener
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, events, liveGpuTextures } = makeGameFixture();
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;

      const origOnce = events.once.bind(events);
      events.once = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'destroy') {
          tm.destroy();
          // Simulate listener registered after re-entrant destroy() ran off()
          return origOnce(ev, fn, ctx);
        }
        return origOnce(ev, fn, ctx);
      };

      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });

      expect(() => tm.boot()).not.toThrow();
      expect(readyCount).toBe(0);
      expect(spawnedImages).toHaveLength(0);
      expect(events.listenerCount('destroy')).toBe(0);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);
      expect([tm._booted, tm._booting, tm._destroyed, tm._pending]).toEqual([false, false, true, 0]);
      expect(liveGpuTextures.size).toBe(0);
    }

    // Case 8: Async boot image.onload where Events.ADD throws MUST still roll back dangling texture,
    // settle _pending, detach LOAD/ERROR listeners, and allow Events.READY once all boot images finish
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, liveGpuTextures } = makeGameFixture({
        defaultImage: 'data:image/png;base64,d',
        missingImage: 'data:image/png;base64,m',
        whiteImage: null,
        withWebGL: false,
      });
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;
      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });
      tm.on('addtexture', (key: unknown) => {
        if (key === '__DEFAULT') {
          throw new Error('async-boot-add-boom');
        }
      });

      tm.boot();
      expect(spawnedImages).toHaveLength(2);
      expect(tm._pending).toBe(2);

      expect(() => spawnedImages[0]!.onload!()).toThrow('async-boot-add-boom');
      expect(tm.exists('__DEFAULT')).toBe(false);
      expect(tm._pending).toBe(1);
      expect(readyCount).toBe(0);

      expect(() => spawnedImages[1]!.onload!()).not.toThrow();
      expect(tm.exists('__MISSING')).toBe(true);
      expect(tm._pending).toBe(0);
      expect(readyCount).toBe(1);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([0, 0]);
      tm.destroy();
      expect(liveGpuTextures.size).toBe(0);
    }

    // Case 9: [R193-R2-2 P1] Pre-boot throwing Events.LOAD & Events.ERROR listeners MUST NOT deadlock _pending or leak listeners
    {
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, liveGpuTextures } = makeGameFixture({
        defaultImage: 'data:image/png;base64,d',
        missingImage: 'data:image/png;base64,m',
        whiteImage: 'data:image/png;base64,w',
        withWebGL: false,
      });
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;
      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });
      // Registered BEFORE boot(), so FIFO order executes BEFORE tm.updatePending!
      tm.on('onload', (key: unknown) => {
        if (key === '__DEFAULT') {
          throw new Error('preboot-load-boom');
        }
      });
      tm.on('onerror', (key: unknown) => {
        if (key === '__MISSING') {
          throw new Error('preboot-error-boom');
        }
      });

      tm.boot();
      expect(spawnedImages).toHaveLength(3);
      expect(tm._pending).toBe(3);

      expect(() => spawnedImages[0]!.onload!()).toThrow('preboot-load-boom');
      expect(tm._pending).toBe(2);
      expect(readyCount).toBe(0);

      expect(() => spawnedImages[1]!.onerror!()).toThrow('preboot-error-boom');
      expect(tm._pending).toBe(1);
      expect(readyCount).toBe(0);

      expect(() => spawnedImages[2]!.onload!()).not.toThrow();
      expect(tm._pending).toBe(0);
      expect(readyCount).toBe(1);
      expect([tm.listenerCount('onload'), tm.listenerCount('onerror')]).toEqual([1, 1]);
      // Only the user's pre-boot listeners remain; tm.updatePending was detached
      tm.destroy();
      expect(liveGpuTextures.size).toBe(0);
    }

    // Case 10: [R193-R2-2 P1] Non-boot addBase64() called during boot() (while _booting===true) MUST NOT capture bootGen:
    // (a) failing/throwing userTex MUST NOT prematurely decrement boot _pending or fire READY early
    // (b) subsequent boot() rollback MUST NOT kill userTex's onload callback
    {
      // Subcase 10a: userTex added inside __NORMAL Events.ADD throws in ADD -> boot _pending MUST stay intact
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, liveGpuTextures } = makeGameFixture({
        defaultImage: 'data:image/png;base64,d',
        missingImage: null,
        whiteImage: 'data:image/png;base64,w',
        withWebGL: true,
      });
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;
      let readyCount = 0;
      tm.on('ready', () => {
        readyCount += 1;
      });
      tm.on('addtexture', (key: unknown) => {
        if (key === '__NORMAL') {
          expect(tm._booting).toBe(true);
          tm.addBase64('userTex', 'data:image/png;base64,user');
        }
        if (key === 'userTex') {
          throw new Error('user-tex-add-boom');
        }
      });

      tm.boot();
      // 2 boot images (__DEFAULT, __WHITE) + 1 non-boot image (userTex)
      expect(spawnedImages).toHaveLength(3);
      expect(tm._pending).toBe(2);

      // userTex fails ADD -> MUST NOT decrement boot _pending!
      expect(() => spawnedImages[2]!.onload!()).toThrow('user-tex-add-boom');
      expect(tm._pending).toBe(2);
      expect(readyCount).toBe(0);

      spawnedImages[0]!.onload!();
      expect(tm._pending).toBe(1);
      expect(readyCount).toBe(0);

      spawnedImages[1]!.onload!();
      expect(tm._pending).toBe(0);
      expect(readyCount).toBe(1);
      tm.destroy();
      expect(liveGpuTextures.size).toBe(0);
    }
    {
      // Subcase 10b: userTex added inside __NORMAL Events.ADD before a second ADD listener throws & rolls back boot()
      // -> userTex's onload MUST still succeed (NOT killed by bootGen rollback)!
      const { SlimTextureManager, spawnedImages } = loadSlimTextureStack();
      const { game, liveGpuTextures } = makeGameFixture({
        defaultImage: 'data:image/png;base64,d',
        missingImage: null,
        whiteImage: null,
        withWebGL: true,
      });
      const tm = new SlimTextureManager(game);
      tm.silentWarnings = true;
      let normalAdds = 0;
      tm.on('addtexture', (key: unknown) => {
        if (key === '__NORMAL') {
          normalAdds += 1;
          tm.addBase64('userSurvivor', 'data:image/png;base64,survive');
          throw new Error('rollback-boot-after-user-addBase64');
        }
      });

      expect(() => tm.boot()).toThrow('rollback-boot-after-user-addBase64');
      expect(normalAdds).toBe(1);
      expect([tm._booted, tm._booting, tm._pending]).toEqual([false, false, 0]);
      // spawnedImages[0] = __DEFAULT (rolled back), spawnedImages[1] = userSurvivor (non-boot)
      expect(spawnedImages).toHaveLength(2);
      spawnedImages[0]!.onload!();
      expect(tm.exists('__DEFAULT')).toBe(false);
      spawnedImages[1]!.onload!();
      expect(tm.exists('userSurvivor')).toBe(true);
      tm.destroy();
      expect(liveGpuTextures.size).toBe(0);
    }
  });

  it('Sibling lifecycle safety: each() stops on mid-iteration destroy() and remove()/renameTexture() safely no-op post-destroy', () => {
    const { SlimTextureManager, RealCanvasPool } = loadSlimTextureStack();
    const { game, liveGpuTextures } = makeGameFixture({
      defaultImage: null,
      missingImage: null,
      whiteImage: null,
    });
    const tm = new SlimTextureManager(game);
    tm.silentWarnings = true;

    tm.createCanvas('a', 16, 16);
    tm.createCanvas('b', 16, 16);
    const visited: string[] = [];
    tm.each((tex: unknown) => {
      const t = tex as { key: string };
      visited.push(t.key);
      if (t.key === 'a') {
        tm.destroy();
      }
    });

    expect(visited).toEqual(['a']);
    expect([tm._destroyed, RealCanvasPool.total(), liveGpuTextures.size]).toEqual([true, 0, 0]);
    expect(tm.remove('a')).toBe(tm);
    expect(tm.renameTexture('a', 'c')).toBe(false);
  });

  it('[Audit Q1-A5 P1] uncached Texture.destroy() and tm.remove(foreignTex) MUST NOT evict or leak an unrelated live cached texture sharing the same key', () => {
    const { SlimTextureManager, RealCanvasPool, FakeHTMLCanvasElement } = loadSlimTextureStack();
    const { game, liveGpuTextures } = makeGameFixture({
      defaultImage: null,
      missingImage: null,
      whiteImage: null,
    });
    const tm = new SlimTextureManager(game);
    tm.silentWarnings = true;

    const live = tm.createCanvas('shared-key', 32, 32) as {
      key: string;
      destroy: () => void;
    };
    expect(live).toBeTruthy();
    expect([tm.exists('shared-key'), RealCanvasPool.total(), liveGpuTextures.size]).toEqual([
      true,
      1,
      1,
    ]);

    const extCanvas = new FakeHTMLCanvasElement();
    extCanvas.width = 16;
    extCanvas.height = 16;
    const uncached = tm.addCanvas('shared-key', extCanvas, true) as {
      key: string;
      destroy: () => void;
    };
    expect(uncached).toBeTruthy();
    expect(uncached).not.toBe(live);
    expect(liveGpuTextures.size).toBe(2);

    let removeEvents = 0;
    tm.on('removetexture', () => {
      removeEvents += 1;
    });

    // 1. tm.remove(uncached) MUST NOT evict or destroy `live` or emit REMOVE for 'shared-key'
    expect(tm.remove(uncached)).toBe(tm);
    expect(removeEvents).toBe(0);
    expect(tm.exists('shared-key')).toBe(true);
    expect(tm.get('shared-key')).toBe(live);
    expect(liveGpuTextures.size).toBe(2);

    // 2. uncached.destroy() MUST destroy ONLY `uncached` without calling removeKey on `live`
    uncached.destroy();
    expect(tm.exists('shared-key')).toBe(true);
    expect(tm.get('shared-key')).toBe(live);
    expect(liveGpuTextures.size).toBe(1);
    expect(RealCanvasPool.total()).toBe(1);

    // 3. Subsequent tm.destroy() still finds and cleanly frees `live` (0 GPU & CanvasPool leaks!)
    tm.destroy();
    expect([tm._destroyed, RealCanvasPool.total(), liveGpuTextures.size]).toEqual([true, 0, 0]);
  });
});
