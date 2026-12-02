import type Phaser from 'phaser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioContextLike } from '../src/audio/index.ts';
import { ProceduralSoundEngine } from '../src/audio/index.ts';

type Listener = (...args: unknown[]) => void;

class TrackingEventTarget {
  private readonly listeners = new Map<string, Set<Listener>>();

  public readonly addEventListener = vi.fn((type: string, listener: Listener) => {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  });

  public readonly removeEventListener = vi.fn((type: string, listener: Listener) => {
    this.listeners.get(type)?.delete(listener);
  });

  public dispatch(type: string, event?: unknown): void {
    const set = this.listeners.get(type);
    if (!set) {
      return;
    }
    for (const listener of [...set]) {
      listener(event);
    }
  }

  public listenerCount(type?: string): number {
    if (type !== undefined) {
      return this.listeners.get(type)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }

  public registeredTypes(): string[] {
    return [...this.listeners.entries()]
      .filter(([, set]) => set.size > 0)
      .map(([type]) => type)
      .sort();
  }
}

const {
  capturedGames,
  MockPhaser,
  MockSceneBase,
} = vi.hoisted(() => {
  type EvListener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<EvListener>>();

    public on(event: string, fn: EvListener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }

    public once(event: string, fn: EvListener): this {
      // Mirrors lightweight test emitters where once() wraps fn, exercising idempotency when
      // SHUTDOWN and DESTROY fire in sequence.
      const wrapped: EvListener = (...args: unknown[]) => {
        this.off(event, wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }

    public off(event: string, fn: EvListener): this {
      this.map.get(event)?.delete(fn);
      return this;
    }

    public emit(event: string, ...args: unknown[]): void {
      const set = this.map.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }

    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public destroyCount = 0;
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public fillTriangle(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillRoundedRect(): this {
      return this;
    }
    public strokeRoundedRect(): this {
      return this;
    }
    public fillCircle(): this {
      return this;
    }
    public strokeCircle(): this {
      return this;
    }
    public arc(): this {
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(): this {
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(): this {
      return this;
    }
    public lineTo(): this {
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public strokePath(): this {
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {
      this.destroyCount += 1;
    }
  }

  class StubImage {
    public destroyCount = 0;
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {
      this.destroyCount += 1;
    }
  }

  class StubText {
    public destroyCount = 0;
    public setVisibleAfterDestroyCalls = 0;
    public visible = true;
    public readonly style: { color: string } = { color: '#ffffff' };

    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      if (this.destroyCount > 0) {
        this.setVisibleAfterDestroyCalls += 1;
      }
      this.visible = v;
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setY(): this {
      return this;
    }
    public setText(): this {
      return this;
    }
    public setColor(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public destroy(): void {
      this.destroyCount += 1;
    }
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), { width: 540, height: 960 });
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly createdGraphics: StubGraphics[] = [];
    public readonly createdTexts: StubText[] = [];
    public input: {
      on: Emitter['on'];
      off: Emitter['off'];
      listenerCount: Emitter['listenerCount'];
      keyboard: {
        addKey: (code: number) => StubKey;
        resetKeys: () => void;
      } | null;
    };
    public readonly textures = {
      exists: () => false,
      remove: () => {},
    };
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: () => {},
      },
    };
    public game: { canvas: unknown } = { canvas: null };
    public readonly add = {
      graphics: () => {
        const gfx = new StubGraphics();
        this.createdGraphics.push(gfx);
        return gfx;
      },
      image: () => new StubImage(),
      text: () => {
        const txt = new StubText();
        this.createdTexts.push(txt);
        return txt;
      },
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };

    public constructor() {
      const inputEmitter = new Emitter();
      this.input = Object.assign(inputEmitter, {
        keyboard: {
          addKey: (code: number) => {
            let key = this.keysByCode.get(code);
            if (!key) {
              key = new StubKey();
              this.keysByCode.set(code, key);
            }
            return key;
          },
          resetKeys: () => {
            for (const k of this.keysByCode.values()) {
              k.isDown = false;
            }
          },
        },
      });
    }
  }

  class MockPhaserGame {
    public readonly config: Phaser.Types.Core.GameConfig;
    public isRunning = true;
    public pendingDestroy = false;
    public readonly scale = {
      setGameSize: vi.fn(),
      getParentBounds: vi.fn(),
      refresh: vi.fn(),
    };
    public readonly events = new Emitter();
    public readonly destroy = vi.fn((_removeCanvas: boolean, _noReturn?: boolean) => {
      // Mirrors real Phaser.Game#destroy: defers runDestroy() until the next step().
      this.pendingDestroy = true;
    });
    public readonly step = vi.fn((_time: number, _delta: number) => {
      if (this.pendingDestroy) {
        this.pendingDestroy = false;
        this.isRunning = false;
        this.events.emit('destroy');
      }
    });

    public constructor(config: Phaser.Types.Core.GameConfig) {
      this.config = config;
      capturedGames.push(this);
    }
  }

  const capturedGames: MockPhaserGame[] = [];

  const MockPhaser = {
    AUTO: 0,
    Game: MockPhaserGame,
    Scene: MockSceneBase,
    Scale: {
      FIT: 3,
      NO_CENTER: 0,
      Events: { RESIZE: 'resize' },
    },
    Core: {
      Events: { DESTROY: 'destroy' },
    },
    Scenes: {
      Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' },
    },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  };

  return {
    capturedGames,
    MockPhaser,
    MockSceneBase,
  };
});

vi.mock('phaser', () => ({
  default: MockPhaser,
}));

function createMockAudioContext(): { ctx: AudioContextLike; closeSpy: ReturnType<typeof vi.fn> } {
  let state: AudioContextLike['state'] = 'running';
  const closeSpy = vi.fn(async () => {
    state = 'closed';
  });
  const createGain = () => ({
    gain: {
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    },
    connect: vi.fn(),
    disconnect: vi.fn(),
  });
  const ctx: AudioContextLike = {
    get state() {
      return state;
    },
    currentTime: 0,
    sampleRate: 44100,
    destination: {
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
    resume: vi.fn(async () => undefined),
    close: closeSpy,
    createGain,
    createDynamicsCompressor: () => ({
      threshold: { value: -10, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      knee: { value: 12, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      ratio: { value: 6, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      attack: { value: 0.004, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      release: { value: 0.08, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }),
    createOscillator: vi.fn() as unknown as AudioContextLike['createOscillator'],
    createBiquadFilter: vi.fn() as unknown as AudioContextLike['createBiquadFilter'],
    createBuffer: vi.fn(() => ({
      length: 44100,
      sampleRate: 44100,
      getChannelData: () => new Float32Array(44100),
    })),
    createBufferSource: vi.fn() as unknown as AudioContextLike['createBufferSource'],
  };
  return { ctx, closeSpy };
}

describe('src/main.ts game lifecycle teardown (R41 Observation #4)', () => {
  beforeEach(() => {
    vi.resetModules();
    capturedGames.length = 0;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('invokes game.destroy(true) idempotently on pagehide (and flushes Phaser pendingDestroy synchronously) even if beforeunload and HMR dispose also fire', async () => {
    const mainModule = await import('../src/main.ts');
    expect(typeof mainModule.bindGameLifecycleTeardown).toBe('function');

    const target = new TrackingEventTarget();
    const hotCallbacks: Array<() => void> = [];
    const hot = {
      dispose: vi.fn((cb: () => void) => {
        hotCallbacks.push(cb);
      }),
    };
    const onDestroy = vi.fn();

    const game = new MockPhaser.Game({});
    mainModule.bindGameLifecycleTeardown(game, { target, hot, onDestroy });

    expect(target.listenerCount('pagehide')).toBe(1);
    expect(target.listenerCount('beforeunload')).toBe(1);
    expect(hot.dispose).toHaveBeenCalledTimes(1);

    target.dispatch('pagehide');
    target.dispatch('beforeunload');
    target.dispatch('pagehide');
    for (const cb of hotCallbacks) {
      cb();
    }

    expect(game.destroy).toHaveBeenCalledTimes(1);
    expect(game.destroy).toHaveBeenCalledWith(true);
    // Real Phaser defers runDestroy() to step(); synchronous flush runs while isRunning && pendingDestroy.
    expect(game.step).toHaveBeenCalledTimes(1);
    expect(game.pendingDestroy).toBe(false);
    expect(onDestroy).toHaveBeenCalledTimes(1);
    expect(target.listenerCount('pagehide')).toBe(0);
    expect(target.listenerCount('beforeunload')).toBe(0);
  });

  it('invokes game.destroy(true) idempotently on beforeunload and on Vite HMR hot.dispose, detaching pagehide/beforeunload listeners', async () => {
    const mainModule = await import('../src/main.ts');

    // Case 1: beforeunload triggers teardown
    const targetA = new TrackingEventTarget();
    const gameA = new MockPhaser.Game({});
    mainModule.bindGameLifecycleTeardown(gameA, { target: targetA });

    targetA.dispatch('beforeunload');
    targetA.dispatch('beforeunload');
    targetA.dispatch('pagehide');

    expect(gameA.destroy).toHaveBeenCalledTimes(1);
    expect(gameA.destroy).toHaveBeenCalledWith(true);
    expect(targetA.listenerCount('pagehide')).toBe(0);
    expect(targetA.listenerCount('beforeunload')).toBe(0);

    // Case 2: Vite HMR hot.dispose triggers teardown
    const targetB = new TrackingEventTarget();
    const hotCallbacks: Array<() => void> = [];
    const hotB = {
      dispose: vi.fn((cb: () => void) => {
        hotCallbacks.push(cb);
      }),
    };
    const gameB = new MockPhaser.Game({});
    mainModule.bindGameLifecycleTeardown(gameB, { target: targetB, hot: hotB });

    expect(hotCallbacks).toHaveLength(1);
    hotCallbacks[0]!();
    hotCallbacks[0]!();
    targetB.dispatch('pagehide');

    expect(gameB.destroy).toHaveBeenCalledTimes(1);
    expect(gameB.destroy).toHaveBeenCalledWith(true);
    expect(targetB.listenerCount('pagehide')).toBe(0);
    expect(targetB.listenerCount('beforeunload')).toBe(0);
  });

  it('cleans up its own pagehide/beforeunload listeners when Phaser.Core.Events.DESTROY fires externally without re-invoking game.destroy(true)', async () => {
    const mainModule = await import('../src/main.ts');

    const target = new TrackingEventTarget();
    const hotCallbacks: Array<() => void> = [];
    const hot = {
      dispose: vi.fn((cb: () => void) => {
        hotCallbacks.push(cb);
      }),
    };
    const onDestroy = vi.fn();
    const game = new MockPhaser.Game({});
    mainModule.bindGameLifecycleTeardown(game, { target, hot, onDestroy });

    expect(target.listenerCount('pagehide')).toBe(1);
    expect(target.listenerCount('beforeunload')).toBe(1);

    // External destruction emits DESTROY directly
    game.events.emit(MockPhaser.Core.Events.DESTROY);

    expect(target.listenerCount('pagehide')).toBe(0);
    expect(target.listenerCount('beforeunload')).toBe(0);
    expect(onDestroy).toHaveBeenCalledTimes(1);

    // Subsequent navigation or HMR callbacks must not call game.destroy(true)
    target.dispatch('pagehide');
    target.dispatch('beforeunload');
    hotCallbacks[0]!();
    expect(game.destroy).not.toHaveBeenCalled();
    expect(onDestroy).toHaveBeenCalledTimes(1);
  });

  it('does not invoke step(0, 0) when game has not finished starting yet (isRunning === false) but still destroys and runs onDestroy', async () => {
    const mainModule = await import('../src/main.ts');

    const target = new TrackingEventTarget();
    const onDestroy = vi.fn();
    const game = new MockPhaser.Game({});
    game.isRunning = false;

    mainModule.bindGameLifecycleTeardown(game, { target, onDestroy });
    target.dispatch('pagehide');

    expect(game.destroy).toHaveBeenCalledTimes(1);
    expect(game.destroy).toHaveBeenCalledWith(true);
    expect(game.step).not.toHaveBeenCalled();
    expect(onDestroy).toHaveBeenCalledTimes(1);
    expect(target.listenerCount()).toBe(0);
  });

  it('boots src/main.ts with pagehide/beforeunload teardown and leaves zero leaked window/viewport/observer bindings after pagehide', async () => {
    const winTarget = new TrackingEventTarget();
    const visualViewportTarget = new TrackingEventTarget();
    const dprTarget = new TrackingEventTarget();
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      public observe = observeSpy;
      public disconnect = disconnectSpy;
    }

    const appContainer = {
      clientWidth: 1280,
      clientHeight: 720,
    };

    vi.stubGlobal('window', {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      visualViewport: {
        addEventListener: visualViewportTarget.addEventListener,
        removeEventListener: visualViewportTarget.removeEventListener,
      },
      matchMedia: vi.fn(() => ({
        addEventListener: dprTarget.addEventListener,
        removeEventListener: dprTarget.removeEventListener,
      })),
      requestAnimationFrame: vi.fn(() => 1),
      cancelAnimationFrame: vi.fn(),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
    });
    vi.stubGlobal('document', {
      getElementById: vi.fn((id: string) => (id === 'app' ? appContainer : null)),
    });
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    await import('../src/main.ts');

    expect(capturedGames).toHaveLength(1);
    const game = capturedGames[0]!;
    expect(winTarget.registeredTypes()).toEqual([
      'beforeunload',
      'orientationchange',
      'pagehide',
      'resize',
    ]);

    winTarget.dispatch('pagehide');

    expect(game.destroy).toHaveBeenCalledTimes(1);
    expect(game.destroy).toHaveBeenCalledWith(true);
    expect(game.step).toHaveBeenCalledTimes(1);
    expect(winTarget.listenerCount()).toBe(0);
    expect(visualViewportTarget.listenerCount()).toBe(0);
    expect(dprTarget.listenerCount()).toBe(0);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });
});

describe('AshtideScene SHUTDOWN/DESTROY global listener & soundEngine cleanup', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detaches every window/document/canvas/telemetry binding and disposes soundEngine exactly once across SHUTDOWN -> DESTROY without post-destroy text mutations', async () => {
    const winTarget = new TrackingEventTarget();
    const docTarget = new TrackingEventTarget();
    const canvasTarget = new TrackingEventTarget();

    const stubWin = {
      innerWidth: 540,
      innerHeight: 960,
      location: { search: '?stress=1' },
      navigator: { maxTouchPoints: 0 },
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      __ashtideTelemetry: undefined as unknown,
    };
    const stubDoc = {
      hidden: false,
      addEventListener: docTarget.addEventListener,
      removeEventListener: docTarget.removeEventListener,
    };

    vi.stubGlobal('window', stubWin);
    vi.stubGlobal('document', stubDoc);

    const { AshtideScene } = await import('../src/game/AshtideScene.ts');
    const scene = new AshtideScene();
    const raw = scene as unknown as InstanceType<typeof MockSceneBase> & {
      soundEngine: ProceduralSoundEngine;
      soundEngineDisposed: boolean;
    };
    raw.game = {
      canvas: {
        addEventListener: canvasTarget.addEventListener,
        removeEventListener: canvasTarget.removeEventListener,
      },
    };

    const { ctx, closeSpy } = createMockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });
    const disposeSpy = vi.spyOn(engine, 'dispose');
    raw.soundEngine = engine;
    raw.soundEngineDisposed = false;

    scene.create();
    // Unlock audio so an active AudioContext exists and must be closed on teardown.
    engine.unlock();
    expect(ctx.state).toBe('running');

    expect(winTarget.registeredTypes()).toEqual([
      'blur',
      'keydown',
      'pointercancel',
      'storage',
      'touchcancel',
    ]);
    expect(docTarget.registeredTypes()).toEqual(['visibilitychange']);
    expect(canvasTarget.registeredTypes()).toEqual(['contextmenu', 'wheel']);
    expect(typeof stubWin.__ashtideTelemetry).toBe('function');

    // Emit SHUTDOWN followed by DESTROY (normal stop -> game destroy sequence)
    raw.events.emit(MockPhaser.Scenes.Events.SHUTDOWN);
    raw.events.emit(MockPhaser.Scenes.Events.DESTROY);
    // Repeated emissions must remain safe no-ops
    raw.events.emit(MockPhaser.Scenes.Events.SHUTDOWN);
    raw.events.emit(MockPhaser.Scenes.Events.DESTROY);

    expect(winTarget.listenerCount()).toBe(0);
    expect(docTarget.listenerCount()).toBe(0);
    expect(canvasTarget.listenerCount()).toBe(0);
    expect(raw.scale.listenerCount(MockPhaser.Scale.Events.RESIZE)).toBe(0);
    expect(raw.input.listenerCount('pointermove')).toBe(0);
    expect(raw.input.listenerCount('pointerdown')).toBe(0);
    expect(raw.input.listenerCount('pointerup')).toBe(0);
    expect(raw.input.listenerCount('pointerupoutside')).toBe(0);
    expect(raw.input.listenerCount('pointercancel')).toBe(0);
    expect(raw.input.listenerCount(MockPhaser.Input.Events.GAME_OUT)).toBe(0);
    expect(stubWin.__ashtideTelemetry).toBeUndefined();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(raw.soundEngineDisposed).toBe(true);

    // No display object may be destroyed twice or mutated after destroy()
    for (const gfx of raw.createdGraphics) {
      expect(gfx.destroyCount).toBe(1);
    }
    for (const txt of raw.createdTexts) {
      expect(txt.destroyCount).toBe(1);
      expect(txt.setVisibleAfterDestroyCalls).toBe(0);
    }
  });

  it('cleans up cleanly when DESTROY fires directly (game.destroy path without prior SHUTDOWN)', async () => {
    const winTarget = new TrackingEventTarget();
    const docTarget = new TrackingEventTarget();
    const stubWin = {
      innerWidth: 540,
      innerHeight: 960,
      location: { search: '?stress=1' },
      navigator: { maxTouchPoints: 0 },
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      __ashtideTelemetry: undefined as unknown,
    };
    const stubDoc = {
      hidden: false,
      addEventListener: docTarget.addEventListener,
      removeEventListener: docTarget.removeEventListener,
    };

    vi.stubGlobal('window', stubWin);
    vi.stubGlobal('document', stubDoc);

    const { AshtideScene } = await import('../src/game/AshtideScene.ts');
    const scene = new AshtideScene();
    const raw = scene as unknown as InstanceType<typeof MockSceneBase> & {
      soundEngine: ProceduralSoundEngine;
      soundEngineDisposed: boolean;
    };
    const { ctx, closeSpy } = createMockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });
    raw.soundEngine = engine;
    raw.soundEngineDisposed = false;

    scene.create();
    engine.unlock();

    raw.events.emit(MockPhaser.Scenes.Events.DESTROY);
    raw.events.emit(MockPhaser.Scenes.Events.DESTROY);

    expect(winTarget.listenerCount()).toBe(0);
    expect(docTarget.listenerCount()).toBe(0);
    expect(stubWin.__ashtideTelemetry).toBeUndefined();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(raw.soundEngineDisposed).toBe(true);
  });

  it('runs create() and repeated SHUTDOWN/DESTROY cleanly in a headless Node environment without window, document, or keyboard', async () => {
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');

    const { AshtideScene } = await import('../src/game/AshtideScene.ts');
    const scene = new AshtideScene();
    const raw = scene as unknown as InstanceType<typeof MockSceneBase> & {
      soundEngine: ProceduralSoundEngine;
      soundEngineDisposed: boolean;
    };
    raw.input.keyboard = null;
    raw.game = { canvas: null };

    const disposeSpy = vi.spyOn(raw.soundEngine, 'dispose');

    expect(() => scene.create()).not.toThrow();
    expect(() => raw.events.emit(MockPhaser.Scenes.Events.SHUTDOWN)).not.toThrow();
    expect(() => raw.events.emit(MockPhaser.Scenes.Events.DESTROY)).not.toThrow();
    expect(() => raw.events.emit(MockPhaser.Scenes.Events.SHUTDOWN)).not.toThrow();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(raw.soundEngineDisposed).toBe(true);
  });

  it('still removes listeners from original window/document and disposes soundEngine without throwing if globals disappear before DESTROY', async () => {
    const winTarget = new TrackingEventTarget();
    const docTarget = new TrackingEventTarget();
    const stubWin = {
      innerWidth: 540,
      innerHeight: 960,
      location: { search: '?stress=1' },
      navigator: { maxTouchPoints: 0 },
      addEventListener: winTarget.addEventListener,
      removeEventListener: winTarget.removeEventListener,
      __ashtideTelemetry: undefined as unknown,
    };
    const stubDoc = {
      hidden: false,
      addEventListener: docTarget.addEventListener,
      removeEventListener: docTarget.removeEventListener,
    };

    vi.stubGlobal('window', stubWin);
    vi.stubGlobal('document', stubDoc);

    const { AshtideScene } = await import('../src/game/AshtideScene.ts');
    const scene = new AshtideScene();
    const raw = scene as unknown as InstanceType<typeof MockSceneBase> & {
      soundEngine: ProceduralSoundEngine;
      soundEngineDisposed: boolean;
    };
    const { ctx, closeSpy } = createMockAudioContext();
    const engine = new ProceduralSoundEngine({ contextFactory: () => ctx });
    raw.soundEngine = engine;
    raw.soundEngineDisposed = false;

    scene.create();
    engine.unlock();

    // Simulate globals torn down/unstubbed before scene DESTROY runs
    vi.unstubAllGlobals();
    expect(typeof window).toBe('undefined');
    expect(typeof document).toBe('undefined');

    expect(() => raw.events.emit(MockPhaser.Scenes.Events.DESTROY)).not.toThrow();
    expect(winTarget.listenerCount()).toBe(0);
    expect(docTarget.listenerCount()).toBe(0);
    expect(stubWin.__ashtideTelemetry).toBeUndefined();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(raw.soundEngineDisposed).toBe(true);
  });
});
