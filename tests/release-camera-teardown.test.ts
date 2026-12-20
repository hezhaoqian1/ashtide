import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  CONFIG_ROOT,
  PHASER_SLIM_BASE_CAMERA,
  PHASER_SLIM_CAMERA,
  PHASER_SLIM_CAMERA_EFFECTS,
  PHASER_SLIM_CAMERA_MANAGER,
  PHASER_SLIM_FX_STUB,
  PHASER_SLIM_GEOM_RECTANGLE,
  PHASER_SLIM_POST_PIPELINE,
  PHASER_SLIM_TRANSFORM_MATRIX,
  PHASER_SLIM_VECTOR2,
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
const SlimUnsupported = loadCjs(resolve(CONFIG_ROOT, 'tools/release/phaser-slim-unsupported.cjs'));

function loadCjs(
  absPath: string,
  customRequire?: (id: string) => unknown,
  extraGlobals?: Record<string, unknown>,
): unknown {
  const code = readFileSync(absPath, 'utf8');
  const mod: { exports: unknown } = { exports: {} };
  const dir = dirname(absPath);
  const req = (id: string): unknown => {
    if (id === 'phaser/src/utils/Class.js') return RealClass;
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
    Float32Array,
    ...(extraGlobals ?? {}),
  });
  runInContext(code, ctx);
  return mod.exports;
}

interface EffectStubInstance {
  camera: unknown;
  isRunning: boolean;
  isComplete?: boolean;
  duration: number;
  progress: number;
  reset(): void;
  destroy(): void;
  update(time?: number, delta?: number): void;
}

interface FxStubInstance {
  gameObject: unknown;
  isPost: boolean;
  enabled: boolean;
  list: unknown[];
  clear(): unknown;
  destroy(): void;
}

interface SlimBaseCameraInstance extends MiniEmitterInstance {
  scene: unknown;
  sceneManager: { customViewports: number } | null;
  scaleManager: unknown;
  cameraManager: unknown;
  matrix: { matrix: Float32Array | null; quad: Float32Array | null; destroy(): void };
  _bounds: unknown;
  _customViewport: boolean;
  _destroying: boolean;
  _destroyed: boolean;
  mask: unknown;
  _maskCamera: unknown;
  renderList: unknown[];
  culledObjects: unknown[];
  setScene(scene: unknown, isSceneCamera?: boolean): SlimBaseCameraInstance;
  setViewport(x: number, y: number, w: number, h: number): SlimBaseCameraInstance;
  addToRenderList(child: unknown): void;
  destroy(): void;
}

interface SlimCameraInstance extends SlimBaseCameraInstance {
  fadeEffect: EffectStubInstance | null;
  flashEffect: EffectStubInstance | null;
  shakeEffect: EffectStubInstance | null;
  panEffect: EffectStubInstance | null;
  rotateToEffect: EffectStubInstance | null;
  zoomEffect: EffectStubInstance | null;
  postFX: FxStubInstance | null;
  preFX: FxStubInstance | null;
  postPipelines: Array<{ destroy?: () => void }>;
  postPipelineData: Record<string, unknown>;
  hasPostPipeline: boolean;
  _follow: unknown;
  deadzone: unknown;
  setPostPipelineData(key: string, value: unknown): SlimCameraInstance;
  resetPostPipeline(resetData?: boolean): void;
  resetFX(): SlimCameraInstance;
  preRender(): void;
  update(time: number, delta: number): void;
}

interface SlimCameraManagerInstance {
  scene: unknown;
  systems: unknown;
  cameras: SlimCameraInstance[];
  main: SlimCameraInstance | undefined;
  default: SlimCameraInstance | null | undefined;
  _booted: boolean;
  _booting: boolean;
  _shuttingDown: boolean;
  _destroying: boolean;
  _destroyed: boolean;
  boot(): void;
  start(): void;
  add(
    x?: number,
    y?: number,
    width?: number,
    height?: number,
    makeMain?: boolean,
    name?: string,
  ): SlimCameraInstance | null;
  shutdown(): void;
  destroy(): void;
}

function loadSlimCameraStack(options?: {
  CameraClassOverride?: new (x?: number, y?: number, w?: number, h?: number) => SlimCameraInstance;
}) {
  const RealClamp = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/Clamp.js'));
  const RealAlphaSingle = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/AlphaSingle.js'),
    (id) => {
      if (id === '../../math/Clamp') return RealClamp;
      throw new Error(`Unexpected AlphaSingle require: ${id}`);
    },
  );
  const RealVisible = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/gameobjects/components/Visible.js'),
  );
  const RealMathConst = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/const.js'));
  const RealDegToRad = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/math/DegToRad.js'),
    (id) => {
      if (id === './const') return RealMathConst;
      throw new Error(`Unexpected DegToRad require: ${id}`);
    },
  );
  const SlimTransformMatrix = loadCjs(PHASER_SLIM_TRANSFORM_MATRIX);
  const SlimVector2 = loadCjs(PHASER_SLIM_VECTOR2);
  const RealRectContains = loadCjs(
    resolve(CONFIG_ROOT, 'node_modules/phaser/src/geom/rectangle/Contains.js'),
  );
  const RealGeomConst = loadCjs(resolve(CONFIG_ROOT, 'node_modules/phaser/src/geom/const.js'));
  const SlimRect = loadCjs(PHASER_SLIM_GEOM_RECTANGLE, (id) => {
    if (id === 'phaser/src/geom/rectangle/Contains.js') return RealRectContains;
    if (id === 'phaser/src/geom/const.js') return RealGeomConst;
    throw new Error(`Unexpected Rect require: ${id}`);
  });
  const SlimEffects = loadCjs(PHASER_SLIM_CAMERA_EFFECTS) as Record<
    string,
    new (cam: unknown) => EffectStubInstance
  >;
  const SlimFxStub = loadCjs(PHASER_SLIM_FX_STUB);
  const SlimPostPipeline = loadCjs(PHASER_SLIM_POST_PIPELINE, (id) => {
    if (id === './phaser-slim-fx-stub.cjs') return SlimFxStub;
    throw new Error(`Unexpected PostPipeline require: ${id}`);
  });

  const SlimBaseCamera = loadCjs(PHASER_SLIM_BASE_CAMERA, (id) => {
    if (id === './phaser-slim-components-index.cjs') {
      return { AlphaSingle: RealAlphaSingle, Visible: RealVisible };
    }
    if (id === 'phaser/src/math/DegToRad.js') return RealDegToRad;
    if (id === 'phaser/src/events/EventEmitter.js') return MiniEmitter;
    if (id === 'phaser/src/cameras/2d/events/index.js') return { DESTROY: 'cameradestroy' };
    if (id === './phaser-slim-geom-rectangle.cjs') return SlimRect;
    if (id === 'phaser/src/gameobjects/components/TransformMatrix.js') return SlimTransformMatrix;
    if (id === './phaser-slim-value-to-color.cjs') {
      return (v: unknown) => ({ alpha: v === 'rgba(0,0,0,0)' ? 0 : 255, rgba: String(v) });
    }
    if (id === './phaser-slim-vector2.cjs') return SlimVector2;
    throw new Error(`Unexpected BaseCamera require: ${id}`);
  }) as new (x?: number, y?: number, w?: number, h?: number) => SlimBaseCameraInstance;

  const SlimCamera = loadCjs(PHASER_SLIM_CAMERA, (id) => {
    if (id === 'phaser/src/cameras/2d/BaseCamera.js') return SlimBaseCamera;
    if (id === './phaser-slim-components-index.cjs') return { PostPipeline: SlimPostPipeline };
    if (id === './phaser-slim-camera-effects.cjs') return SlimEffects;
    if (id === './phaser-slim-vector2.cjs') return SlimVector2;
    throw new Error(`Unexpected Camera require: ${id}`);
  }) as new (x?: number, y?: number, w?: number, h?: number) => SlimCameraInstance;

  const CameraForMgr = options?.CameraClassOverride ?? SlimCamera;

  const SlimCameraManager = loadCjs(PHASER_SLIM_CAMERA_MANAGER, (id) => {
    if (id === './phaser-slim-camera.cjs') return CameraForMgr;
    if (id === 'phaser/src/plugins/PluginCache.js') return { register: () => {} };
    if (id === 'phaser/src/scale/events/index.js') return { RESIZE: 'resize' };
    if (id === 'phaser/src/scene/events/index.js') {
      return {
        BOOT: 'boot',
        START: 'start',
        UPDATE: 'update',
        SHUTDOWN: 'shutdown',
        DESTROY: 'destroy',
      };
    }
    throw new Error(`Unexpected CameraManager require: ${id}`);
  }) as new (scene: unknown) => SlimCameraManagerInstance;

  return { SlimEffects, SlimBaseCamera, SlimCamera, SlimCameraManager };
}

function makeSceneFixture() {
  const events = new MiniEmitter();
  const scaleEvents = new MiniEmitter();
  const sceneManager = { customViewports: 0 };
  const scale = {
    width: 1280,
    height: 720,
    on: scaleEvents.on.bind(scaleEvents),
    off: scaleEvents.off.bind(scaleEvents),
  };
  const scene = {
    sys: {
      settings: { cameras: null as unknown },
      events,
      scale,
      cameras: null as unknown,
      game: {
        config: { roundPixels: false },
        scale: scaleEvents,
        scene: sceneManager,
      },
    },
  };
  return { scene, events, scaleEvents, scale, sceneManager };
}

describe('[R155-2 P2] CameraManager.boot() idempotency, throw rollback & re-entrant destroy safety', () => {
  it('makes duplicate and re-entrant boot() calls strict no-ops and resets _booted in destroy() finally', () => {
    const { SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;

    expect([mgr._booted, mgr._booting]).toEqual([false, false]);

    // Trigger a re-entrant boot() inside scale.on('resize') during the initial boot()
    let reentrantBootAttempted = false;
    const origScaleOn = scaleEvents.on.bind(scaleEvents);
    scaleEvents.on = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
      if (ev === 'resize' && !reentrantBootAttempted) {
        reentrantBootAttempted = true;
        expect(mgr._booting).toBe(true);
        mgr.boot();
      }
      return origScaleOn(ev, fn, ctx);
    };

    events.emit('boot');
    expect(reentrantBootAttempted).toBe(true);
    expect([mgr._booted, mgr._booting]).toEqual([true, false]);

    const firstMain = mgr.main;
    const firstDefault = mgr.default;
    expect(firstMain).toBeDefined();
    expect(firstDefault).toBeDefined();
    expect(mgr.cameras).toHaveLength(1);
    expect(scaleEvents.listenerCount('resize')).toBe(1);
    expect(events.listenerCount('destroy')).toBe(1);
    expect(sceneManager.customViewports).toBe(0);

    // Calling boot() again directly MUST be an idempotent no-op (no leaked main/default/listeners)
    mgr.boot();
    mgr.boot();
    expect(mgr.main).toBe(firstMain);
    expect(mgr.default).toBe(firstDefault);
    expect(mgr.cameras).toHaveLength(1);
    expect(scaleEvents.listenerCount('resize')).toBe(1);
    expect(events.listenerCount('destroy')).toBe(1);
    expect(sceneManager.customViewports).toBe(0);

    // destroy() resets _booted = false even if a camera throws during destroy()
    firstMain!.on('cameradestroy', () => {
      throw new Error('destroy-boom');
    });
    expect(() => mgr.destroy()).toThrow('destroy-boom');
    expect([mgr._booted, mgr._booting, mgr._destroyed, mgr._destroying]).toEqual([
      false,
      false,
      true,
      false,
    ]);
    // Post-destroy boot() remains a safe no-op
    expect(() => mgr.boot()).not.toThrow();
    expect([mgr.main, mgr.default, mgr.cameras]).toEqual([undefined, null, []]);
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(events.listenerCount('destroy')).toBe(0);
  });

  it('rolls back created cameras, customViewports, and RESIZE listener when scale.on(RESIZE) throws and allows clean retry', () => {
    const { SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;

    let capturedMain: SlimCameraInstance | undefined;
    let capturedDefault: SlimCameraInstance | null | undefined;
    let failResize = true;

    const origScaleOn = scaleEvents.on.bind(scaleEvents);
    scaleEvents.on = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
      if (ev === 'resize' && failResize) {
        capturedMain = mgr.main;
        capturedDefault = mgr.default;
        // Simulate custom viewport on main AND a secondary destroy error to ensure primary error wins
        capturedMain!.setViewport(10, 10, 400, 300);
        expect(sceneManager.customViewports).toBe(1);
        capturedMain!.on('cameradestroy', () => {
          throw new Error('secondary-rollback-error');
        });
        // Partially register before throwing to verify rollback detaches it too
        origScaleOn(ev, fn, ctx);
        throw new Error('scale-on-resize-boom');
      }
      return origScaleOn(ev, fn, ctx);
    };

    expect(() => mgr.boot()).toThrow('scale-on-resize-boom');

    expect(capturedMain?._destroyed).toBe(true);
    expect(capturedDefault?._destroyed).toBe(true);
    expect(capturedMain?.fadeEffect).toBeNull();
    expect(capturedDefault?.fadeEffect).toBeNull();
    expect(sceneManager.customViewports).toBe(0);
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(events.listenerCount('destroy')).toBe(0);
    expect(mgr.cameras).toEqual([]);
    expect(mgr.main).toBeUndefined();
    expect(mgr.default).toBeUndefined();
    expect([mgr._booted, mgr._booting, mgr._destroyed]).toEqual([false, false, false]);

    // Clean retry succeeds
    failResize = false;
    expect(() => mgr.boot()).not.toThrow();
    expect([mgr._booted, mgr._booting]).toEqual([true, false]);
    expect(mgr.cameras).toHaveLength(1);
    expect(mgr.main).toBeDefined();
    expect(mgr.default).toBeDefined();
    expect(mgr.main).not.toBe(capturedMain);
    expect(mgr.default).not.toBe(capturedDefault);
    expect(scaleEvents.listenerCount('resize')).toBe(1);
    expect(events.listenerCount('destroy')).toBe(1);

    mgr.destroy();
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(events.listenerCount('destroy')).toBe(0);
    expect(sceneManager.customViewports).toBe(0);
  });

  it('rolls back RESIZE listener, main, default, and customViewports when sys.events.once(DESTROY) throws and allows clean retry', () => {
    const { SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;

    let capturedMain: SlimCameraInstance | undefined;
    let capturedDefault: SlimCameraInstance | null | undefined;
    let failDestroyOnce = true;

    const origOnce = events.once.bind(events);
    events.once = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
      if (ev === 'destroy' && failDestroyOnce) {
        capturedMain = mgr.main;
        capturedDefault = mgr.default;
        capturedDefault!.setViewport(20, 20, 300, 200);
        expect(sceneManager.customViewports).toBe(1);
        expect(scaleEvents.listenerCount('resize')).toBe(1);
        throw new Error('events-once-destroy-boom');
      }
      return origOnce(ev, fn, ctx);
    };

    expect(() => mgr.boot()).toThrow('events-once-destroy-boom');

    expect(capturedMain?._destroyed).toBe(true);
    expect(capturedDefault?._destroyed).toBe(true);
    expect(sceneManager.customViewports).toBe(0);
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(events.listenerCount('destroy')).toBe(0);
    expect(mgr.cameras).toEqual([]);
    expect(mgr.main).toBeUndefined();
    expect(mgr.default).toBeUndefined();
    expect([mgr._booted, mgr._booting]).toEqual([false, false]);

    // Clean retry succeeds
    failDestroyOnce = false;
    expect(() => mgr.boot()).not.toThrow();
    expect([mgr._booted, mgr._booting]).toEqual([true, false]);
    expect(mgr.cameras).toHaveLength(1);
    expect(mgr.main).toBeDefined();
    expect(mgr.default).toBeDefined();
    expect(scaleEvents.listenerCount('resize')).toBe(1);
    expect(events.listenerCount('destroy')).toBe(1);
  });

  it('rolls back main and partially constructed default camera when default.setScene() throws and allows clean retry', () => {
    const { SlimCamera } = loadSlimCameraStack();
    let ctorCount = 0;
    let failDefaultSetScene = true;
    const createdCams: SlimCameraInstance[] = [];

    class FlakyDefaultCamera extends SlimCamera {
      constructor(x?: number, y?: number, w?: number, h?: number) {
        super(x, y, w, h);
        ctorCount += 1;
        createdCams.push(this);
        if (ctorCount === 2 && failDefaultSetScene) {
          const origSetScene = this.setScene.bind(this);
          this.setScene = (s: unknown, isScene?: boolean) => {
            origSetScene(s, isScene);
            this.setViewport(5, 5, 100, 100);
            throw new Error('default-set-scene-boom');
          };
        }
      }
    }

    const { SlimCameraManager } = loadSlimCameraStack({
      CameraClassOverride: FlakyDefaultCamera as unknown as new (
        x?: number,
        y?: number,
        w?: number,
        h?: number,
      ) => SlimCameraInstance,
    });
    const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;

    expect(() => mgr.boot()).toThrow('default-set-scene-boom');
    expect(createdCams).toHaveLength(2);
    expect(createdCams[0]!._destroyed).toBe(true);
    expect(createdCams[1]!._destroyed).toBe(true);
    expect(sceneManager.customViewports).toBe(0);
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(events.listenerCount('destroy')).toBe(0);
    expect([mgr.cameras, mgr.main, mgr.default, mgr._booted, mgr._booting]).toEqual([
      [],
      undefined,
      undefined,
      false,
      false,
    ]);

    failDefaultSetScene = false;
    expect(() => mgr.boot()).not.toThrow();
    expect(mgr._booted).toBe(true);
    expect(mgr.cameras).toHaveLength(1);
    expect(mgr.default).toBeDefined();
  });

  it('cleans up orphaned cameras and late-bound listeners when destroy() is called re-entrantly mid-boot()', () => {
    // Subcase A: destroy() called during default.setScene() (before s.default assignment)
    {
      const { SlimCamera } = loadSlimCameraStack();
      let ctorCount = 0;
      const created: SlimCameraInstance[] = [];
      const destroyCounts: number[] = [];
      let activeMgr!: SlimCameraManagerInstance;

      class ReentrantDefaultCamera extends SlimCamera {
        constructor(x?: number, y?: number, w?: number, h?: number) {
          super(x, y, w, h);
          const idx = ctorCount;
          ctorCount += 1;
          created.push(this);
          destroyCounts.push(0);
          const origDestroy = this.destroy.bind(this);
          this.destroy = () => {
            destroyCounts[idx] = (destroyCounts[idx] ?? 0) + 1;
            origDestroy();
          };
          if (idx === 1) {
            const origSetScene = this.setScene.bind(this);
            this.setScene = (s: unknown, isScene?: boolean) => {
              origSetScene(s, isScene);
              this.setViewport(10, 10, 200, 100);
              activeMgr.destroy();
              return this;
            };
          }
        }
      }

      const { SlimCameraManager } = loadSlimCameraStack({
        CameraClassOverride: ReentrantDefaultCamera as unknown as new (
          x?: number,
          y?: number,
          w?: number,
          h?: number,
        ) => SlimCameraInstance,
      });
      const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
      activeMgr = new SlimCameraManager(scene);
      scene.sys.cameras = activeMgr;

      expect(() => activeMgr.boot()).not.toThrow();
      expect(created).toHaveLength(2);
      expect(created[0]!._destroyed).toBe(true);
      expect(created[1]!._destroyed).toBe(true);
      expect(destroyCounts).toEqual([1, 1]);
      expect(sceneManager.customViewports).toBe(0);
      expect(scaleEvents.listenerCount('resize')).toBe(0);
      expect(events.listenerCount('destroy')).toBe(0);
      expect([
        activeMgr._booted,
        activeMgr._booting,
        activeMgr._destroyed,
        activeMgr.main,
        activeMgr.default,
        activeMgr.cameras,
      ]).toEqual([false, false, true, undefined, null, []]);
    }

    // Subcase B: destroy() called inside scale.on(RESIZE) BEFORE scale.on attaches listener
    {
      const { SlimCamera } = loadSlimCameraStack();
      const destroyCounts = new Map<SlimCameraInstance, number>();

      class CountingCamera extends SlimCamera {
        constructor(x?: number, y?: number, w?: number, h?: number) {
          super(x, y, w, h);
          destroyCounts.set(this, 0);
          const origDestroy = this.destroy.bind(this);
          this.destroy = () => {
            destroyCounts.set(this, (destroyCounts.get(this) ?? 0) + 1);
            origDestroy();
          };
        }
      }

      const { SlimCameraManager } = loadSlimCameraStack({
        CameraClassOverride: CountingCamera as unknown as new (
          x?: number,
          y?: number,
          w?: number,
          h?: number,
        ) => SlimCameraInstance,
      });
      const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
      const mgr = new SlimCameraManager(scene);
      scene.sys.cameras = mgr;

      const origScaleOn = scaleEvents.on.bind(scaleEvents);
      scaleEvents.on = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'resize') {
          mgr.destroy();
          // Simulate listener registered after re-entrant destroy() already ran off()
          return origScaleOn(ev, fn, ctx);
        }
        return origScaleOn(ev, fn, ctx);
      };

      expect(() => mgr.boot()).not.toThrow();
      expect(scaleEvents.listenerCount('resize')).toBe(0);
      expect(events.listenerCount('destroy')).toBe(0);
      expect(sceneManager.customViewports).toBe(0);
      expect(Array.from(destroyCounts.values())).toEqual([1, 1]);
      expect([mgr._booted, mgr._booting, mgr._destroyed, mgr.default, mgr.cameras]).toEqual([
        false,
        false,
        true,
        null,
        [],
      ]);
    }

    // Subcase C: destroy() called inside main.setScene() during initMain
    {
      const { SlimCamera } = loadSlimCameraStack();
      const created: SlimCameraInstance[] = [];
      let activeMgr!: SlimCameraManagerInstance;

      class ReentrantMainCamera extends SlimCamera {
        constructor(x?: number, y?: number, w?: number, h?: number) {
          super(x, y, w, h);
          created.push(this);
          const origSetScene = this.setScene.bind(this);
          this.setScene = (s: unknown, isScene?: boolean) => {
            origSetScene(s, isScene);
            this.setViewport(10, 10, 200, 100);
            activeMgr.destroy();
            return this;
          };
        }
      }

      const { SlimCameraManager } = loadSlimCameraStack({
        CameraClassOverride: ReentrantMainCamera as unknown as new (
          x?: number,
          y?: number,
          w?: number,
          h?: number,
        ) => SlimCameraInstance,
      });
      const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();
      activeMgr = new SlimCameraManager(scene);
      scene.sys.cameras = activeMgr;

      expect(() => activeMgr.boot()).not.toThrow();
      expect(created).toHaveLength(1);
      expect(created[0]!._destroyed).toBe(true);
      expect(sceneManager.customViewports).toBe(0);
      expect(scaleEvents.listenerCount('resize')).toBe(0);
      expect(events.listenerCount('destroy')).toBe(0);
      expect([activeMgr._booted, activeMgr._destroyed, activeMgr.cameras, activeMgr.default]).toEqual([
        false,
        true,
        [],
        null,
      ]);
    }
  });
});

describe('[R155-3 P2] BaseCamera & Camera destroy() throw isolation, FX teardown & resetFX() zoomEffect parity', () => {
  it('BaseCamera.destroy() isolates cameradestroy/removeAllListeners/matrix.destroy throws, decrements customViewports once, blocks re-entrancy, and preserves primary error', () => {
    const { SlimBaseCamera } = loadSlimCameraStack();

    // Case 1: Throwing cameradestroy + throwing removeAllListeners + throwing matrix.destroy
    {
      const { scene, sceneManager } = makeSceneFixture();
      const cam = new SlimBaseCamera(10, 10, 400, 300);
      cam.setScene(scene);
      cam.addToRenderList({ id: 'sprite' });
      cam.mask = { tag: 'mask' };
      cam._maskCamera = cam;
      expect(sceneManager.customViewports).toBe(1);
      expect([cam._destroying, cam._destroyed]).toEqual([false, false]);

      let emitCalls = 0;
      let sawLiveRefsInEmit = false;
      let sawDestroyingFlagInEmit = false;
      let removeAllCalls = 0;
      let matrixDestroyCalls = 0;

      cam.on('cameradestroy', () => {
        emitCalls += 1;
        sawLiveRefsInEmit =
          cam.scene === scene &&
          cam.sceneManager === sceneManager &&
          cam.scaleManager === scene.sys.scale;
        sawDestroyingFlagInEmit = cam._destroying === true && cam._destroyed === false;
        // Re-entrant destroy() MUST be a no-op
        cam.destroy();
        throw new Error('base-cam-primary-emit-boom');
      });

      const origRemoveAll = cam.removeAllListeners.bind(cam);
      cam.removeAllListeners = (ev?: string) => {
        removeAllCalls += 1;
        origRemoveAll(ev);
        throw new Error('base-cam-secondary-removeAll-boom');
      };

      const origMatrixDestroy = cam.matrix.destroy.bind(cam.matrix);
      cam.matrix.destroy = () => {
        matrixDestroyCalls += 1;
        origMatrixDestroy();
        throw new Error('base-cam-secondary-matrix-boom');
      };

      expect(() => cam.destroy()).toThrow('base-cam-primary-emit-boom');
      expect([emitCalls, removeAllCalls, matrixDestroyCalls]).toEqual([1, 1, 1]);
      expect([sawLiveRefsInEmit, sawDestroyingFlagInEmit]).toEqual([true, true]);
      expect(sceneManager.customViewports).toBe(0);
      expect([cam._customViewport, cam._destroying, cam._destroyed]).toEqual([false, false, true]);
      expect(cam.matrix.matrix).toBeNull();
      expect([cam.renderList, cam.culledObjects]).toEqual([[], []]);
      expect([
        cam._bounds,
        cam.scene,
        cam.scaleManager,
        cam.sceneManager,
        cam.cameraManager,
        cam.mask,
        cam._maskCamera,
      ]).toEqual([null, null, null, null, null, null, null]);

      // Repeat destroy() MUST NOT double-decrement customViewports or re-run matrix.destroy()
      expect(() => cam.destroy()).not.toThrow();
      expect([sceneManager.customViewports, matrixDestroyCalls]).toEqual([0, 1]);
    }

    // Case 2: Non-throwing cameradestroy + throwing matrix.destroy STILL decrements customViewports and nulls all refs
    {
      const { scene, sceneManager } = makeSceneFixture();
      const cam = new SlimBaseCamera(10, 10, 400, 300);
      cam.setScene(scene);
      expect(sceneManager.customViewports).toBe(1);

      cam.matrix.destroy = () => {
        throw new Error('matrix-only-boom');
      };

      expect(() => cam.destroy()).toThrow('matrix-only-boom');
      expect(sceneManager.customViewports).toBe(0);
      expect([cam._customViewport, cam._destroying, cam._destroyed]).toEqual([false, false, true]);
      expect([
        cam._bounds,
        cam.scene,
        cam.scaleManager,
        cam.sceneManager,
        cam.cameraManager,
      ]).toEqual([null, null, null, null, null]);
      expect(() => cam.destroy()).not.toThrow();
      expect(sceneManager.customViewports).toBe(0);
    }
  });

  it('Camera.destroy() destroys all 6 effects & postFX (breaking circular refs), nulls refs even on throws, preserves primary error, and blocks re-entrancy', () => {
    const { SlimCamera } = loadSlimCameraStack();

    // Case 1: Normal destroy() breaks all 6 effect circular refs + postFX ref + destroys pipelines
    {
      const { scene, sceneManager } = makeSceneFixture();
      const cam = new SlimCamera(10, 10, 400, 300);
      cam.setScene(scene);
      expect(sceneManager.customViewports).toBe(1);

      const effects = [
        cam.fadeEffect!,
        cam.flashEffect!,
        cam.shakeEffect!,
        cam.panEffect!,
        cam.rotateToEffect!,
        cam.zoomEffect!,
      ];
      for (const fx of effects) {
        expect(fx.camera).toBe(cam);
        fx.isRunning = true;
      }
      cam.fadeEffect!.isComplete = true;

      const postFX = cam.postFX!;
      expect(postFX.gameObject).toBe(cam);
      postFX.enabled = true;
      let pipelineDestroyed = 0;
      cam.postPipelines.push({
        destroy: () => {
          pipelineDestroyed += 1;
        },
      });
      cam.setPostPipelineData('shader', 'glow');
      cam._follow = { tag: 'player' };
      cam.deadzone = { x: 0, y: 0, width: 100, height: 100 };

      let emitCalls = 0;
      cam.on('cameradestroy', () => {
        emitCalls += 1;
        expect(cam.scene).toBe(scene);
        expect(cam._destroying).toBe(true);
        // Re-entrant destroy() during cameradestroy MUST be a strict no-op
        cam.destroy();
      });

      expect(() => cam.destroy()).not.toThrow();
      expect(emitCalls).toBe(1);
      expect(sceneManager.customViewports).toBe(0);
      expect(cam.matrix.matrix).toBeNull();

      for (const fx of effects) {
        expect(fx.camera).toBeNull();
        expect(fx.isRunning).toBe(false);
      }
      expect(effects[0]!.isComplete).toBe(false);
      expect(postFX.gameObject).toBeNull();
      expect(postFX.enabled).toBe(false);
      expect(pipelineDestroyed).toBe(1);
      expect(cam.postPipelines).toEqual([]);
      expect(cam.postPipelineData).toEqual({});
      expect([
        cam.fadeEffect,
        cam.flashEffect,
        cam.shakeEffect,
        cam.panEffect,
        cam.rotateToEffect,
        cam.zoomEffect,
        cam.postFX,
        cam.preFX,
        cam._follow,
        cam.deadzone,
        cam.scene,
        cam.sceneManager,
        cam.scaleManager,
        cam.cameraManager,
      ]).toEqual([
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
      expect([cam._destroyed, cam._destroying]).toEqual([true, false]);

      // Post-destroy lifecycle calls MUST remain safe no-ops
      expect(() => cam.destroy()).not.toThrow();
      expect(() => cam.resetFX()).not.toThrow();
      expect(() => cam.update(16, 16)).not.toThrow();
      expect(() => cam.preRender()).not.toThrow();
    }

    // Case 2: Throwing cameradestroy + throwing effect destroy() + throwing postFX.destroy()
    {
      const { scene, sceneManager } = makeSceneFixture();
      const cam = new SlimCamera(10, 10, 400, 300);
      cam.setScene(scene);

      const captured = {
        fade: cam.fadeEffect!,
        flash: cam.flashEffect!,
        shake: cam.shakeEffect!,
        pan: cam.panEffect!,
        rotateTo: cam.rotateToEffect!,
        zoom: cam.zoomEffect!,
        postFX: cam.postFX!,
      };
      let pipelineDestroyed = 0;
      cam.postPipelines.push({
        destroy: () => {
          pipelineDestroyed += 1;
        },
      });
      cam.setPostPipelineData('stale', 42);
      cam._follow = { id: 'target' };
      cam.deadzone = { x: 1 };

      cam.on('cameradestroy', () => {
        throw new Error('camera-primary-emit-err');
      });

      const origRotateDestroy = captured.rotateTo.destroy.bind(captured.rotateTo);
      captured.rotateTo.destroy = () => {
        origRotateDestroy();
        throw new Error('rotate-secondary-err');
      };
      const origShakeDestroy = captured.shake.destroy.bind(captured.shake);
      captured.shake.destroy = () => {
        origShakeDestroy();
        throw new Error('shake-secondary-err');
      };
      captured.postFX.destroy = () => {
        captured.postFX.gameObject = null;
        throw new Error('postfx-secondary-err');
      };

      expect(() => cam.destroy()).toThrow('camera-primary-emit-err');
      expect(sceneManager.customViewports).toBe(0);
      for (const fx of [
        captured.fade,
        captured.flash,
        captured.shake,
        captured.pan,
        captured.rotateTo,
        captured.zoom,
      ]) {
        expect(fx.camera).toBeNull();
      }
      expect(captured.postFX.gameObject).toBeNull();
      expect(pipelineDestroyed).toBe(1);
      expect(cam.postPipelines).toEqual([]);
      expect(cam.postPipelineData).toEqual({});
      expect([
        cam.fadeEffect,
        cam.flashEffect,
        cam.shakeEffect,
        cam.panEffect,
        cam.rotateToEffect,
        cam.zoomEffect,
        cam.postFX,
        cam._follow,
        cam.deadzone,
      ]).toEqual([null, null, null, null, null, null, null, null, null]);
      expect([cam._destroyed, cam._destroying]).toEqual([true, false]);
    }

    // Case 3: Effect destroy() throws & triggers re-entrant camera.destroy(); primary effect error preserved & rest still destroyed once
    {
      const { scene } = makeSceneFixture();
      const cam = new SlimCamera(0, 0, 1280, 720);
      cam.setScene(scene);

      let rotateDestroyCalls = 0;
      let zoomDestroyCalls = 0;
      const origRotateDestroy = cam.rotateToEffect!.destroy.bind(cam.rotateToEffect);
      cam.rotateToEffect!.destroy = () => {
        rotateDestroyCalls += 1;
        origRotateDestroy();
      };
      const origPanDestroy = cam.panEffect!.destroy.bind(cam.panEffect);
      cam.panEffect!.destroy = () => {
        origPanDestroy();
        cam.destroy();
        throw new Error('pan-primary-err');
      };
      const origZoomDestroy = cam.zoomEffect!.destroy.bind(cam.zoomEffect);
      cam.zoomEffect!.destroy = () => {
        zoomDestroyCalls += 1;
        origZoomDestroy();
        throw new Error('zoom-secondary-err');
      };

      const capturedZoom = cam.zoomEffect!;
      const capturedFade = cam.fadeEffect!;
      const capturedPostFX = cam.postFX!;

      expect(() => cam.destroy()).toThrow('pan-primary-err');
      expect([rotateDestroyCalls, zoomDestroyCalls]).toEqual([1, 1]);
      expect([capturedZoom.camera, capturedFade.camera, capturedPostFX.gameObject]).toEqual([
        null,
        null,
        null,
      ]);
      expect([cam._destroyed, cam._destroying]).toEqual([true, false]);
      expect(() => cam.destroy()).not.toThrow();
    }
  });

  it('Camera.resetFX() resets all 6 camera effects including zoomEffect, and all 6 slim effect stubs have idempotent reset()/destroy()', () => {
    const { SlimCamera, SlimEffects } = loadSlimCameraStack();
    const cam = new SlimCamera(0, 0, 800, 600);

    const allEffects = [
      cam.fadeEffect!,
      cam.flashEffect!,
      cam.shakeEffect!,
      cam.panEffect!,
      cam.rotateToEffect!,
      cam.zoomEffect!,
    ];

    for (const fx of allEffects) {
      fx.isRunning = true;
    }
    cam.fadeEffect!.isComplete = true;

    let zoomResetCalls = 0;
    const origZoomReset = cam.zoomEffect!.reset.bind(cam.zoomEffect);
    cam.zoomEffect!.reset = () => {
      zoomResetCalls += 1;
      origZoomReset();
    };

    expect(cam.resetFX()).toBe(cam);
    expect(zoomResetCalls).toBe(1);
    for (const fx of allEffects) {
      expect(fx.isRunning).toBe(false);
    }
    expect(cam.fadeEffect!.isComplete).toBe(false);

    // Direct verification of all 6 effect stub classes in phaser-slim-camera-effects.cjs
    for (const name of ['Fade', 'Flash', 'Pan', 'Shake', 'RotateTo', 'Zoom']) {
      const Ctor = SlimEffects[name]!;
      const fx = new Ctor({ id: name });
      fx.isRunning = true;
      if (name === 'Fade') {
        fx.isComplete = true;
      }
      fx.reset();
      expect(fx.isRunning).toBe(false);
      if (name === 'Fade') {
        expect(fx.isComplete).toBe(false);
      }
      fx.isRunning = true;
      fx.destroy();
      expect(fx.isRunning).toBe(false);
      expect(fx.camera).toBeNull();
      // Idempotent second destroy()/reset()
      expect(() => fx.destroy()).not.toThrow();
      expect(() => fx.reset()).not.toThrow();
      expect(fx.camera).toBeNull();
    }
  });

  it('[R191-1 P1] unmocked Camera.destroy() -> FX.destroy() -> PostPipeline.resetPostPipeline() isolates throwing postPipelines & preFX.list, clears gameObject/data, and never double-destroys', () => {
    const { SlimCamera } = loadSlimCameraStack();
    const { scene } = makeSceneFixture();
    const cam = new SlimCamera(0, 0, 800, 600);
    cam.setScene(scene);
    // Attach real preFX too via initPostPipeline(true)
    (cam as unknown as { initPostPipeline: (preFX?: boolean) => void }).initPostPipeline(true);

    const capturedPostFX = cam.postFX!;
    const capturedPreFX = cam.preFX!;
    capturedPostFX.enabled = true;
    capturedPreFX.enabled = true;

    let p1Calls = 0;
    let p2Calls = 0;
    let pre1Calls = 0;
    let pre2Calls = 0;

    (cam.postPipelines as unknown[]).push(
      {
        destroy() {
          p1Calls += 1;
          throw new Error('r191-p1-boom');
        },
      },
      {
        destroy() {
          p2Calls += 1;
        },
      },
    );
    (cam as unknown as { setPostPipelineData: (k: string, v: unknown) => unknown }).setPostPipelineData(
      'k',
      'v',
    );
    (capturedPreFX as unknown as { list: unknown[] }).list.push(
      {
        destroy() {
          pre1Calls += 1;
          throw new Error('r191-pre1-secondary');
        },
      },
      {
        destroy() {
          pre2Calls += 1;
        },
      },
    );

    expect(() => cam.destroy()).toThrow('r191-p1-boom');
    expect([p1Calls, p2Calls, pre1Calls, pre2Calls]).toEqual([1, 1, 1, 1]);
    expect(cam.postPipelines).toEqual([]);
    expect((cam as unknown as { postPipelineData: Record<string, unknown> }).postPipelineData).toEqual({});
    expect((cam as unknown as { hasPostPipeline: boolean }).hasPostPipeline).toBe(false);
    expect([capturedPostFX.gameObject, capturedPostFX.enabled]).toEqual([null, false]);
    expect([capturedPreFX.gameObject, capturedPreFX.enabled]).toEqual([null, false]);
    expect((capturedPreFX as unknown as { list: unknown[] }).list).toEqual([]);
    expect([cam.postFX, cam.preFX, cam._destroyed, cam._destroying]).toEqual([null, null, true, false]);
  });

  it('[R191-5 P2] Camera.destroy() runs resetFX() before Events.DESTROY (stock Phaser order) and never exposes simultaneous _destroyed && _destroying', () => {
    const { SlimCamera } = loadSlimCameraStack();
    const { scene } = makeSceneFixture();
    const cam = new SlimCamera(0, 0, 800, 600);
    cam.setScene(scene);

    cam.fadeEffect!.isRunning = true;
    cam.fadeEffect!.isComplete = true;
    cam.flashEffect!.isRunning = true;

    let statesInDestroyEvent: [boolean, boolean | undefined, boolean, boolean, boolean] | null = null;
    cam.on('cameradestroy', () => {
      statesInDestroyEvent = [
        cam.fadeEffect!.isRunning,
        cam.fadeEffect!.isComplete,
        cam.flashEffect!.isRunning,
        cam._destroying,
        cam._destroyed,
      ];
    });

    const statesDuringEffectDestroy: Array<[boolean, boolean]> = [];
    const origZoomDestroy = cam.zoomEffect!.destroy.bind(cam.zoomEffect);
    cam.zoomEffect!.destroy = () => {
      statesDuringEffectDestroy.push([cam._destroying, cam._destroyed]);
      origZoomDestroy();
    };

    expect(() => cam.destroy()).not.toThrow();
    expect(statesInDestroyEvent).toEqual([false, false, false, true, false]);
    expect(statesDuringEffectDestroy).toEqual([[true, false]]);
    expect([cam._destroying, cam._destroyed]).toEqual([false, true]);
  });

  it('[R191-6 P2] CameraManager.start() guards re-entrant destroy() triggered inside initMain() without TypeError or leaked listeners', () => {
    const { SlimCamera, SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, sceneManager } = makeSceneFixture();

    const mgr = new SlimCameraManager(scene);
    mgr.boot();
    mgr.shutdown();
    expect(mgr.main).toBeUndefined();

    // Trigger re-entrant mgr.destroy() from inside Camera.prototype.setScene during mgr.start() -> initMain() -> add()
    let triggerOnce = true;
    const origSetScene = SlimCamera.prototype.setScene as (s: unknown, isScene?: boolean) => unknown;
    SlimCamera.prototype.setScene = function (this: unknown, sc: unknown, isScene?: boolean) {
      const res = origSetScene.call(this, sc, isScene);
      if (triggerOnce) {
        triggerOnce = false;
        mgr.destroy();
      }
      return res;
    };
    try {
      expect(() => mgr.start()).not.toThrow();
    } finally {
      SlimCamera.prototype.setScene = origSetScene;
    }

    expect([mgr._destroyed, mgr._destroying, mgr.systems]).toEqual([true, false, null]);
    expect(events.listeners.get('update')?.length ?? 0).toBe(0);
    expect(events.listeners.get('shutdown')?.length ?? 0).toBe(0);
    expect(sceneManager.customViewports).toBe(0);
  });
});

describe('[R157-5 P2] CameraManager.start() duplicate-call idempotency, mid-initMain shutdown() epoch guard & listener rollback', () => {
  it('Defect A: aborts start() without leaking UPDATE/SHUTDOWN listeners or orphan cameras when initMain() synchronously triggers shutdown()', () => {
    const { SlimCamera, SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, sceneManager } = makeSceneFixture();

    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;
    mgr.boot();
    mgr.shutdown();
    expect([mgr.main, mgr.cameras.length]).toEqual([undefined, 0]);

    let triggerShutdownOnce = true;
    const origSetScene = SlimCamera.prototype.setScene as (s: unknown, isScene?: boolean) => unknown;
    SlimCamera.prototype.setScene = function (
      this: SlimCameraInstance,
      sc: unknown,
      isScene?: boolean,
    ) {
      const res = origSetScene.call(this, sc, isScene);
      if (triggerShutdownOnce) {
        triggerShutdownOnce = false;
        this.setViewport(10, 10, 200, 100);
        mgr.shutdown();
      }
      return res;
    };

    try {
      expect(() => mgr.start()).not.toThrow();
    } finally {
      SlimCamera.prototype.setScene = origSetScene;
    }

    // shutdown() completed with systems still non-null, so start() MUST NOT leak UPDATE/SHUTDOWN or orphan cameras
    expect(mgr.systems).toBe(scene.sys);
    expect(mgr._shuttingDown).toBe(false);
    expect(mgr._destroyed).toBe(false);
    expect((mgr as unknown as { _started: boolean })._started).toBe(false);
    expect(mgr.main).toBeUndefined();
    expect(mgr.cameras).toEqual([]);
    expect(events.listenerCount('update')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
    expect(sceneManager.customViewports).toBe(0);

    // Subsequent normal restart MUST succeed cleanly
    expect(() => mgr.start()).not.toThrow();
    expect((mgr as unknown as { _started: boolean })._started).toBe(true);
    expect(mgr.main).toBeDefined();
    expect(mgr.cameras).toHaveLength(1);
    expect(events.listenerCount('update')).toBe(1);
    expect(events.listenerCount('shutdown')).toBe(1);

    mgr.destroy();
    expect(events.listenerCount('update')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
    expect(sceneManager.customViewports).toBe(0);
  });

  it('Defect B: makes duplicate and re-entrant start() calls strict no-ops without stacking UPDATE/SHUTDOWN listeners, and supports full boot -> start -> shutdown -> start restart cycles', () => {
    const { SlimCamera, SlimCameraManager } = loadSlimCameraStack();
    const { scene, events, scaleEvents, sceneManager } = makeSceneFixture();

    const mgr = new SlimCameraManager(scene);
    scene.sys.cameras = mgr;
    events.emit('boot');
    events.emit('start');

    const cam1 = mgr.main!;
    expect(cam1).toBeDefined();
    expect(events.listenerCount('update')).toBe(1);
    expect(events.listenerCount('shutdown')).toBe(1);

    // Duplicate start() calls (both direct and via SceneEvents.START) MUST NOT stack listeners
    mgr.start();
    events.emit('start');
    expect(events.listenerCount('update')).toBe(1);
    expect(events.listenerCount('shutdown')).toBe(1);
    expect(mgr.cameras).toHaveLength(1);
    expect(mgr.main).toBe(cam1);

    let cam1UpdateCalls = 0;
    const origUpdate = cam1.update.bind(cam1);
    cam1.update = (t: number, d: number) => {
      cam1UpdateCalls += 1;
      origUpdate(t, d);
    };
    events.emit('update', 16, 16);
    expect(cam1UpdateCalls).toBe(1);

    // Shutdown -> restart cycle with re-entrant start() inside initMain()/setScene()
    events.emit('shutdown');
    expect(cam1._destroyed).toBe(true);
    expect(mgr.main).toBeUndefined();
    expect(mgr.cameras).toEqual([]);
    expect(events.listenerCount('update')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
    expect((mgr as unknown as { _started: boolean })._started).toBe(false);

    let reentrantStartAttempted = false;
    const origSetScene = SlimCamera.prototype.setScene as (s: unknown, isScene?: boolean) => unknown;
    SlimCamera.prototype.setScene = function (
      this: SlimCameraInstance,
      sc: unknown,
      isScene?: boolean,
    ) {
      const res = origSetScene.call(this, sc, isScene);
      if (!reentrantStartAttempted) {
        reentrantStartAttempted = true;
        mgr.start();
      }
      return res;
    };

    try {
      events.emit('start');
    } finally {
      SlimCamera.prototype.setScene = origSetScene;
    }

    expect(reentrantStartAttempted).toBe(true);
    expect(mgr.cameras).toHaveLength(1);
    expect(mgr.main).toBeDefined();
    expect(mgr.main).not.toBe(cam1);
    expect(events.listenerCount('update')).toBe(1);
    expect(events.listenerCount('shutdown')).toBe(1);
    expect((mgr as unknown as { _started: boolean })._started).toBe(true);

    // Second restart cycle
    events.emit('shutdown');
    events.emit('start');
    expect(mgr.cameras).toHaveLength(1);
    expect(events.listenerCount('update')).toBe(1);
    expect(events.listenerCount('shutdown')).toBe(1);

    // Destroy cleans up everything and blocks post-destroy start()
    mgr.destroy();
    expect((mgr as unknown as { _started: boolean })._started).toBe(false);
    expect(events.listenerCount('update')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
    expect(events.listenerCount('start')).toBe(0);
    expect(scaleEvents.listenerCount('resize')).toBe(0);
    expect(sceneManager.customViewports).toBe(0);

    expect(() => mgr.start()).not.toThrow();
    expect(events.listenerCount('update')).toBe(0);
    expect(events.listenerCount('shutdown')).toBe(0);
  });

  it('rolls back UPDATE/SHUTDOWN listeners (and newly created restart camera) on throw or re-entrant shutdown()/destroy() during listener registration', () => {
    // Subcase A: events.once(SHUTDOWN) throws during initial start() -> detaches UPDATE, preserves boot() main, resets _started, allows clean retry
    {
      const { SlimCameraManager } = loadSlimCameraStack();
      const { scene, events } = makeSceneFixture();
      const mgr = new SlimCameraManager(scene);
      scene.sys.cameras = mgr;
      mgr.boot();
      const bootMain = mgr.main!;

      let failShutdownOnce = true;
      const origOnce = events.once.bind(events);
      events.once = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'shutdown' && failShutdownOnce) {
          origOnce(ev, fn, ctx);
          throw new Error('start-once-shutdown-boom');
        }
        return origOnce(ev, fn, ctx);
      };

      expect(() => mgr.start()).toThrow('start-once-shutdown-boom');
      expect(events.listenerCount('update')).toBe(0);
      expect(events.listenerCount('shutdown')).toBe(0);
      expect((mgr as unknown as { _started: boolean })._started).toBe(false);
      expect(mgr.main).toBe(bootMain);
      expect(bootMain._destroyed).toBe(false);

      failShutdownOnce = false;
      expect(() => mgr.start()).not.toThrow();
      expect((mgr as unknown as { _started: boolean })._started).toBe(true);
      expect(events.listenerCount('update')).toBe(1);
      expect(events.listenerCount('shutdown')).toBe(1);
      mgr.destroy();
    }

    // Subcase B: events.once(SHUTDOWN) throws during post-shutdown restart -> destroys freshly created restart camera, detaches UPDATE/SHUTDOWN, allows clean retry
    {
      const { SlimCameraManager } = loadSlimCameraStack();
      const { scene, events, sceneManager } = makeSceneFixture();
      const mgr = new SlimCameraManager(scene);
      scene.sys.cameras = mgr;
      mgr.boot();
      mgr.shutdown();

      let failShutdownOnce = true;
      let capturedRestartCam: SlimCameraInstance | undefined;
      const origOnce = events.once.bind(events);
      events.once = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'shutdown' && failShutdownOnce) {
          capturedRestartCam = mgr.main;
          capturedRestartCam?.setViewport(5, 5, 100, 100);
          throw new Error('restart-once-shutdown-boom');
        }
        return origOnce(ev, fn, ctx);
      };

      expect(() => mgr.start()).toThrow('restart-once-shutdown-boom');
      expect(capturedRestartCam?._destroyed).toBe(true);
      expect(sceneManager.customViewports).toBe(0);
      expect(mgr.main).toBeUndefined();
      expect(mgr.cameras).toEqual([]);
      expect(events.listenerCount('update')).toBe(0);
      expect(events.listenerCount('shutdown')).toBe(0);
      expect((mgr as unknown as { _started: boolean })._started).toBe(false);

      failShutdownOnce = false;
      expect(() => mgr.start()).not.toThrow();
      expect(mgr.main).toBeDefined();
      expect(mgr.main).not.toBe(capturedRestartCam);
      expect(events.listenerCount('update')).toBe(1);
      expect(events.listenerCount('shutdown')).toBe(1);
      mgr.destroy();
    }

    // Subcase C: Re-entrant shutdown() inside events.on(UPDATE) before listener attaches -> detaches late-bound UPDATE and skips SHUTDOWN
    {
      const { SlimCameraManager } = loadSlimCameraStack();
      const { scene, events } = makeSceneFixture();
      const mgr = new SlimCameraManager(scene);
      scene.sys.cameras = mgr;
      mgr.boot();

      const origOn = events.on.bind(events);
      events.on = (ev: string, fn: (...a: unknown[]) => void, ctx?: unknown) => {
        if (ev === 'update') {
          mgr.shutdown();
          return origOn(ev, fn, ctx);
        }
        return origOn(ev, fn, ctx);
      };

      expect(() => mgr.start()).not.toThrow();
      expect((mgr as unknown as { _started: boolean })._started).toBe(false);
      expect(mgr.main).toBeUndefined();
      expect(mgr.cameras).toEqual([]);
      expect(events.listenerCount('update')).toBe(0);
      expect(events.listenerCount('shutdown')).toBe(0);
      mgr.destroy();
    }
  });
});
