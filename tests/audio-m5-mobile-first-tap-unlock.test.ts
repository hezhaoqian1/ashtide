import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_PREFS_STORAGE_KEY,
  ProceduralSoundEngine,
  type AudioContextLike,
  type AudioContextStateLike,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioStorageLike,
  type AudioTelemetrySnapshot,
  type MusicTelemetrySnapshot,
} from '../src/audio/index.ts';

const { MockSceneBase } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  class Emitter {
    private readonly map = new Map<string, Set<Listener>>();

    public on(event: string, fn: Listener): this {
      let set = this.map.get(event);
      if (!set) {
        set = new Set();
        this.map.set(event, set);
      }
      set.add(fn);
      return this;
    }

    public once(event: string, fn: Listener): this {
      const wrapped: Listener = (...args: unknown[]) => {
        this.map.get(event)?.delete(wrapped);
        fn(...args);
      };
      return this.on(event, wrapped);
    }

    public off(event: string, fn: Listener): this {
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
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubGraphics {
    public clear(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillEllipse(): this { return this; }
    public strokeEllipse(): this { return this; }
    public lineBetween(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public arc(): this { return this; }
    public closePath(): this { return this; }
    public fillPath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPoints(): this { return this; }
    public strokePoints(): this { return this; }
    public setScale(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setDisplaySize(): this { return this; }
    public setTexture(): this { return this; }
    public setVisible(): this { return this; }
    public destroy(): void {}
  }

  class StubText {
    public x = 0;
    public y = 0;
    public text = '';
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 16;
    public readonly style: { color: string; backgroundColor?: string } = { color: '#ffffff' };

    public constructor(x: number, y: number, text: string) {
      this.x = x;
      this.y = y;
      this.text = text;
    }

    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setResolution(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(c: string): this { this.style.color = c; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setFontSize(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setScale(): this { return this; }
    public setStroke(): this { return this; }
    public setRotation(): this { return this; }
    public setStyle(): this { return this; }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
    });
    public readonly cameras = {
      main: {
        setBackgroundColor: () => {},
        setScroll: () => {},
        scrollX: 0,
        scrollY: 0,
      },
    };
    public readonly textures = {
      exists: () => true,
      remove: () => {},
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
    public readonly add = {
      image: () => new StubImage(),
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
    };
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number) => {
          let key = this.keysByCode.get(code);
          if (!key) {
            key = new StubKey();
            this.keysByCode.set(code, key);
          }
          return key;
        },
        resetKeys: () => {},
      },
    });
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy', PAUSE: 'pause' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          N: 78,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          OPEN_BRACKET: 219,
          BACK_SLASH: 220,
          CLOSED_BRACKET: 221,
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
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface TelemetryView {
  readonly audio: AudioTelemetrySnapshot;
  readonly music: MusicTelemetrySnapshot;
  readonly audioMuted: boolean;
}

interface SceneInternals {
  audioMuted: boolean;
  musicEnabled: boolean;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  upgradeInputLockMs: number;
  endCooldownMs: number;
  windowBlurred: boolean;
  soundEngineDisposed: boolean;
  desktopAudioPillDownPointerId: number | null;
  pointerDownLeft: boolean;
  heldDesktopAimPointerId: number | null;
  activePointerIds: Set<number>;
  touchTracker: {
    beginModalSession(nowMs?: number): void;
    isPointerSuppressed(pointerId: number): boolean;
  };
  openArmory(inputLockMs?: number): void;
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
  pendingCardIndex: number | null;
  pendingThrottleDelta: number;
  soundEngine: ProceduralSoundEngine;
  sim: {
    phase: string;
    ashers: unknown[];
    projectiles: unknown[];
    tideState: { pendingSpawns: unknown[] };
    upgradeChoices: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly category: string;
      readonly summary: string;
      readonly kind?: string;
    }>;
  };
  events: { emit(event: string, ...args: unknown[]): void };
  input: { emit(event: string, ...args: unknown[]): void };
}

function makeParam(initial: number): AudioParamLike {
  return {
    value: initial,
    setValueAtTime(v: number) {
      this.value = v;
    },
    linearRampToValueAtTime(v: number) {
      this.value = v;
    },
    exponentialRampToValueAtTime(v: number) {
      this.value = v;
    },
    cancelScheduledValues() {},
  };
}

function makeNode(): AudioNodeLike {
  return {
    connect(destination: AudioNodeLike): AudioNodeLike {
      return destination;
    },
    disconnect(): void {},
  };
}

/**
 * Simulates real mobile browser (Chrome Android / iOS Safari default autoplay policy):
 * - AudioContext starts 'suspended'.
 * - resume() ONLY transitions to 'running' while `userActivationActive === true`
 *   (which mobile browsers grant during `pointerup`/`touchend`, NOT `pointerdown`/`touchstart`).
 * - Calling resume() when `userActivationActive === false` leaves state === 'suspended'.
 */
class MobileAutoplayMockAudioContext implements AudioContextLike {
  public state: AudioContextStateLike = 'suspended';
  public currentTime = 1.0;
  public readonly sampleRate = 48000;
  public readonly destination: AudioNodeLike = makeNode();
  public userActivationActive = false;
  public resumeCalls = 0;

  public constructor(initialState: AudioContextStateLike = 'suspended') {
    this.state = initialState;
  }

  public resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.state === 'suspended' && this.userActivationActive) {
      this.state = 'running';
    }
    return Promise.resolve();
  }

  public close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  public createGain() {
    return {
      gain: makeParam(1),
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
    };
  }

  public createOscillator() {
    return {
      type: 'sine' as OscillatorType,
      frequency: makeParam(440),
      onended: null as (() => void) | null,
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
      start: () => {},
      stop: () => {},
    };
  }

  public createBiquadFilter() {
    return {
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam(800),
      Q: makeParam(1),
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
    };
  }

  public createBuffer(_channels: number, length: number, sampleRate: number) {
    return {
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    };
  }

  public createBufferSource() {
    return {
      buffer: null,
      loop: false,
      onended: null as (() => void) | null,
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
      start: () => {},
      stop: () => {},
    };
  }

  public createDynamicsCompressor() {
    return {
      threshold: makeParam(-24),
      knee: makeParam(30),
      ratio: makeParam(12),
      attack: makeParam(0.003),
      release: makeParam(0.25),
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
    };
  }

  public createStereoPanner() {
    return {
      pan: makeParam(0),
      connect: (d: AudioNodeLike) => d,
      disconnect: () => {},
    };
  }
}

interface MockBrowserEnv {
  readonly winObj: {
    innerWidth: number;
    innerHeight: number;
    location: { search: string };
    navigator: { maxTouchPoints: number };
    localStorage: AudioStorageLike;
    __ashtideTelemetry?: () => TelemetryView;
    addEventListener(event: string, fn: (ev?: unknown) => void): void;
    removeEventListener(event: string, fn: (ev?: unknown) => void): void;
  };
  readonly docObj: { hidden: boolean };
  emitWindowEvent(event: string, payload?: unknown): void;
  cleanup(): void;
}

function createMobileBrowserEnv(
  initialEntries?: Record<string, string>,
  desktopMode = false,
): MockBrowserEnv {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const entries = new Map<string, string>(initialEntries ? Object.entries(initialEntries) : []);
  const storage: AudioStorageLike = {
    getItem(key: string): string | null {
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      entries.set(key, value);
    },
  };

  const listeners = new Map<string, Set<(ev?: unknown) => void>>();
  const winObj = {
    innerWidth: desktopMode ? 1280 : 390,
    innerHeight: desktopMode ? 960 : 844,
    location: { search: '' },
    navigator: { maxTouchPoints: desktopMode ? 0 : 5 },
    localStorage: storage,
    __ashtideTelemetry: undefined as (() => TelemetryView) | undefined,
    addEventListener(event: string, fn: (ev?: unknown) => void): void {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn);
    },
    removeEventListener(event: string, fn: (ev?: unknown) => void): void {
      listeners.get(event)?.delete(fn);
    },
  };

  const docObj = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  Object.defineProperty(globalThis, 'window', {
    value: winObj,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'document', {
    value: docObj,
    configurable: true,
    writable: true,
  });

  return {
    winObj,
    docObj,
    emitWindowEvent(event: string, payload?: unknown): void {
      const set = listeners.get(event);
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(payload);
      }
    },
    cleanup(): void {
      if (savedWindow) {
        Object.defineProperty(globalThis, 'window', savedWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
      if (savedDocument) {
        Object.defineProperty(globalThis, 'document', savedDocument);
      } else {
        Reflect.deleteProperty(globalThis, 'document');
      }
    },
  };
}

function makeTouchPointer(
  id: number,
  x: number,
  y: number,
  isDown: boolean,
  wasCanceled = false,
) {
  return {
    id,
    x,
    y,
    isDown,
    wasTouch: true,
    wasCanceled,
    button: 0,
    pointerType: 'touch',
    leftButtonDown: () => isDown,
    rightButtonDown: () => false,
  };
}

function makeMousePointer(
  id: number,
  x: number,
  y: number,
  button: 0 | 2,
  isDown: boolean,
) {
  return {
    id,
    x,
    y,
    isDown,
    wasTouch: false,
    wasCanceled: false,
    button,
    pointerType: 'mouse',
    leftButtonDown: () => isDown && button === 0,
    rightButtonDown: () => isDown && button === 2,
  };
}

// Logical coordinates (540x960)
const HIGHWAY_X = 270;
const HIGHWAY_Y = 420;
const AUDIO_PILL_X = 411;
const AUDIO_PILL_Y = 933;
const ARMORY_PILL_X = 60;
const ARMORY_PILL_Y = 878;
const COOL_PAD_X = 473;
const COOL_PAD_Y = 878;
const THROTTLE_UP_X = 353;
const THROTTLE_UP_Y = 933;
const UPGRADE_CARD_0_X = 270;
const UPGRADE_CARD_0_Y = 298;
const SETTLEMENT_CTA_X = 270;
const SETTLEMENT_CTA_Y = 573;

describe('M5.18 Mobile First-Tap pointerup/touchend Web Audio Unlock', () => {
  let env: MockBrowserEnv | null = null;
  let activeScene: AshtideScene | null = null;
  let clockMs = 1000;

  beforeEach(() => {
    env = null;
    activeScene = null;
    clockMs = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
  });

  function cleanupSubcase(): void {
    if (activeScene) {
      (activeScene as unknown as SceneInternals).events.emit('shutdown');
      activeScene = null;
    }
    env?.cleanup();
    env = null;
  }

  afterEach(() => {
    cleanupSubcase();
    vi.restoreAllMocks();
  });

  function createMobileScene(options?: {
    readonly initialAudioState?: AudioContextStateLike;
    readonly initialStorage?: Record<string, string>;
    readonly desktopMode?: boolean;
  }) {
    env = createMobileBrowserEnv(options?.initialStorage, options?.desktopMode ?? false);
    const scene = new AshtideScene();
    activeScene = scene;
    scene.create();
    const s = scene as unknown as SceneInternals;

    const audioCtx = new MobileAutoplayMockAudioContext(options?.initialAudioState ?? 'suspended');
    const engine = new ProceduralSoundEngine({
      contextFactory: () => audioCtx,
      seed: 0x51801,
    });
    // Preserve hydrated preferences from create()
    engine.setMuted(s.audioMuted);
    engine.setMusicEnabled(s.musicEnabled);
    s.soundEngine.dispose();
    s.soundEngine = engine;
    s.soundEngineDisposed = false;

    // Clear enemies for deterministic update() ticks
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.tideState.pendingSpawns = [];

    const emitMobileTouchDown = (id: number, x: number, y: number): void => {
      // Mobile browsers do NOT grant user activation during pointerdown/touchstart
      audioCtx.userActivationActive = false;
      s.input.emit('pointerdown', makeTouchPointer(id, x, y, true));
    };

    const emitMobileTouchUp = (
      id: number,
      x: number,
      y: number,
      event: 'pointerup' | 'pointerupoutside' = 'pointerup',
    ): void => {
      // Mobile browsers grant user activation during pointerup/touchend
      audioCtx.userActivationActive = true;
      try {
        s.input.emit(event, makeTouchPointer(id, x, y, false));
      } finally {
        audioCtx.userActivationActive = false;
      }
    };

    const emitMobileTouchCancel = (id: number, x: number, y: number): void => {
      audioCtx.userActivationActive = false;
      s.input.emit('pointercancel', makeTouchPointer(id, x, y, false, true));
    };

    return {
      scene,
      s,
      env,
      audioCtx,
      engine,
      emitMobileTouchDown,
      emitMobileTouchUp,
      emitMobileTouchCancel,
    };
  }

  it('(a) unlocks suspended AudioContext on first mobile tap pointerup and starts music on the very next update()', () => {
    const {
      scene,
      env: browser,
      audioCtx,
      engine,
      emitMobileTouchDown,
      emitMobileTouchUp,
    } = createMobileScene();

    // Before first touch
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.getMusicTelemetry().playing).toBe(false);

    // 1. Mobile pointerdown: AudioContext created but resume() stays suspended (no user activation yet)
    clockMs = 1000;
    emitMobileTouchDown(1, HIGHWAY_X, HIGHWAY_Y);
    expect(audioCtx.state).toBe('suspended');
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.getMusicTelemetry().playing).toBe(false);

    // Intermediate frame while finger is still down: audio remains locked
    clockMs = 1032;
    audioCtx.currentTime = 1.032;
    scene.update(clockMs, 16);
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(engine.getMusicTelemetry().playing).toBe(false);

    // 2. Mobile pointerup: user activation granted -> unlocks IMMEDIATELY on first tap lift!
    clockMs = 1080;
    emitMobileTouchUp(1, HIGHWAY_X, HIGHWAY_Y);
    expect(audioCtx.state).toBe('running');
    expect(engine.getTelemetry().unlocked).toBe(true);

    // 3. Very next update() tick: BGM starts playing immediately without requiring a 2nd tap
    clockMs = 1096;
    audioCtx.currentTime = 1.096;
    scene.update(clockMs, 16);
    expect(engine.getMusicTelemetry().playing).toBe(true);
    const tel = browser.winObj.__ashtideTelemetry?.();
    expect(tel?.audio.unlocked).toBe(true);
    expect(tel?.music.playing).toBe(true);
  });

  it('(b) never unlocks on pointercancel or canceled pointerup', () => {
    const {
      s,
      audioCtx,
      engine,
      emitMobileTouchDown,
      emitMobileTouchCancel,
    } = createMobileScene();
    const unlockSpy = vi.spyOn(engine, 'unlock');

    // Case 1: Phaser pointercancel
    emitMobileTouchDown(2, HIGHWAY_X, HIGHWAY_Y);
    expect(engine.getTelemetry().unlocked).toBe(false);
    unlockSpy.mockClear();

    emitMobileTouchCancel(2, HIGHWAY_X, HIGHWAY_Y);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(audioCtx.state).toBe('suspended');
    expect(engine.getTelemetry().unlocked).toBe(false);

    // Case 2: pointerup with pointer.wasCanceled === true (even if userActivation flag were set)
    emitMobileTouchDown(3, HIGHWAY_X, HIGHWAY_Y);
    unlockSpy.mockClear();
    audioCtx.userActivationActive = true;
    s.input.emit('pointerup', makeTouchPointer(3, HIGHWAY_X, HIGHWAY_Y, false, true));
    audioCtx.userActivationActive = false;
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(audioCtx.state).toBe('suspended');
    expect(engine.getTelemetry().unlocked).toBe(false);
  });

  it('(c) quick tap (< 420ms) on AUDIO_PILL to mute master on first touch NEVER unlocks audio; subsequent tap to unmute unlocks exactly once', () => {
    const {
      s,
      audioCtx,
      engine,
      emitMobileTouchDown,
      emitMobileTouchUp,
    } = createMobileScene();
    const unlockSpy = vi.spyOn(engine, 'unlock');

    // First touch: quick tap on AUDIO_PILL -> mutes master without ever unlocking
    clockMs = 1000;
    emitMobileTouchDown(4, AUDIO_PILL_X, AUDIO_PILL_Y);
    clockMs = 1120;
    emitMobileTouchUp(4, AUDIO_PILL_X, AUDIO_PILL_Y);

    expect(s.audioMuted).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(engine.getTelemetry().unlocked).toBe(false);
    expect(audioCtx.state).toBe('suspended');

    // Second touch: quick tap on AUDIO_PILL -> unmutes master and unlocks strictly once (no double unlock!)
    clockMs = 1500;
    emitMobileTouchDown(5, AUDIO_PILL_X, AUDIO_PILL_Y);
    clockMs = 1600;
    emitMobileTouchUp(5, AUDIO_PILL_X, AUDIO_PILL_Y);

    expect(s.audioMuted).toBe(false);
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(audioCtx.state).toBe('running');
    expect(engine.getTelemetry().unlocked).toBe(true);
  });

  it('(d) first touch long-press (>= 420ms) on AUDIO_PILL mutes BGM and unlocks SFX on lift while keeping musicEnabled=false and music.playing=false', () => {
    // Subcase 1: standard update()-triggered long-press
    {
      const {
        scene,
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();

      clockMs = 1000;
      emitMobileTouchDown(6, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);

      clockMs = 1420;
      audioCtx.currentTime = 1.42;
      scene.update(clockMs, 16);
      expect(s.musicEnabled).toBe(false);
      expect(s.audioMuted).toBe(false);
      expect(engine.getTelemetry().unlocked).toBe(false);

      // Lifting finger unlocks SFX in the pointerup activation window while BGM stays muted
      clockMs = 1480;
      emitMobileTouchUp(6, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(s.audioMuted).toBe(false);
      expect(s.musicEnabled).toBe(false);
      expect(engine.isMusicEnabled()).toBe(false);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      // Next frame update(): audio unlocked for SFX, BGM stays silent
      clockMs = 1500;
      audioCtx.currentTime = 1.5;
      scene.update(clockMs, 16);
      expect(engine.getMusicTelemetry().playing).toBe(false);

      cleanupSubcase();
    }

    // Subcase 2: slow-frame fallback (>= 420ms held, pointerup with 0 intervening update() ticks)
    {
      const {
        scene,
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();

      clockMs = 2000;
      emitMobileTouchDown(7, AUDIO_PILL_X, AUDIO_PILL_Y);
      clockMs = 2500;
      emitMobileTouchUp(7, AUDIO_PILL_X, AUDIO_PILL_Y);

      expect(s.audioMuted).toBe(false);
      expect(s.musicEnabled).toBe(false);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      clockMs = 2520;
      audioCtx.currentTime = 2.52;
      scene.update(clockMs, 16);
      expect(engine.getMusicTelemetry().playing).toBe(false);
    }
  });

  it('(e) makes strictly 0 redundant unlock() calls on pointerup when pointerdown already reached running state (desktop / non-blocked)', () => {
    const { s, audioCtx, engine } = createMobileScene({ desktopMode: true });
    const unlockSpy = vi.spyOn(engine, 'unlock');

    // Simulate desktop/non-blocked environment where pointerdown grants user activation immediately
    audioCtx.userActivationActive = true;
    s.input.emit('pointerdown', makeMousePointer(10, HIGHWAY_X, HIGHWAY_Y, 0, true));
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(audioCtx.state).toBe('running');
    expect(engine.getTelemetry().unlocked).toBe(true);

    // pointerup must make strictly 0 additional unlock() calls
    unlockSpy.mockClear();
    s.input.emit('pointerup', makeMousePointer(10, HIGHWAY_X, HIGHWAY_Y, 0, false));
    expect(unlockSpy).not.toHaveBeenCalled();

    // Touch tap after already unlocked must also make strictly 0 unlock() calls on pointerup
    s.input.emit('pointerdown', makeTouchPointer(11, HIGHWAY_X, HIGHWAY_Y, true));
    unlockSpy.mockClear();
    s.input.emit('pointerup', makeTouchPointer(11, HIGHWAY_X, HIGHWAY_Y, false));
    expect(unlockSpy).not.toHaveBeenCalled();
  });

  it('(f) unlocks on first mobile tap lift across Armory pill, Upgrade card, Throttle button, Settlement CTA, pointerupoutside, and multi-touch lift', () => {
    // 1. Armory pill first tap -> unlocks AND allows Armory open SFX on first tap
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const armorySfxSpy = vi.spyOn(engine, 'playArmoryAction');

      emitMobileTouchDown(20, ARMORY_PILL_X, ARMORY_PILL_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      emitMobileTouchUp(20, ARMORY_PILL_X, ARMORY_PILL_Y);

      expect(s.armoryOpen).toBe(true);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);
      expect(armorySfxSpy).toHaveBeenCalledWith('open');
      expect(armorySfxSpy.mock.results[0]?.value).toBe(true);

      cleanupSubcase();
    }

    // 2. Upgrade card first tap
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      s.sim.phase = 'upgrade';
      s.upgradeInputLockMs = 0;
      s.sim.upgradeChoices = [
        {
          id: 'test-card-0',
          name: 'Test Card',
          category: '测试',
          summary: 'Test summary',
        },
      ];

      emitMobileTouchDown(21, UPGRADE_CARD_0_X, UPGRADE_CARD_0_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      emitMobileTouchUp(21, UPGRADE_CARD_0_X, UPGRADE_CARD_0_Y);

      expect(s.pendingCardIndex).toBe(0);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      cleanupSubcase();
    }

    // 3. Throttle UP button first tap
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      s.sim.phase = 'combat';

      emitMobileTouchDown(22, THROTTLE_UP_X, THROTTLE_UP_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      emitMobileTouchUp(22, THROTTLE_UP_X, THROTTLE_UP_Y);

      expect(s.pendingThrottleDelta).toBe(1);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      cleanupSubcase();
    }

    // 4. Settlement CTA first tap
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      s.sim.phase = 'defeat';
      s.endCooldownMs = 0;

      emitMobileTouchDown(23, SETTLEMENT_CTA_X, SETTLEMENT_CTA_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      emitMobileTouchUp(23, SETTLEMENT_CTA_X, SETTLEMENT_CTA_Y);

      expect(s.armoryOpen).toBe(true);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      cleanupSubcase();
    }

    // 5. pointerupoutside (allowModalConfirm === false, !wasCanceled) still unlocks
    {
      const {
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();

      emitMobileTouchDown(24, HIGHWAY_X, HIGHWAY_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      emitMobileTouchUp(24, -20, 420, 'pointerupoutside');

      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      cleanupSubcase();
    }

    // 6. Multi-touch lift: Finger #1 holds highway, Finger #2 lifts Cool Pad -> unlocks on Finger #2 lift; Finger #1 lift makes 0 extra unlock calls
    {
      const {
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(25, HIGHWAY_X, HIGHWAY_Y);
      emitMobileTouchDown(26, COOL_PAD_X, COOL_PAD_Y);
      expect(engine.getTelemetry().unlocked).toBe(false);
      unlockSpy.mockClear();

      emitMobileTouchUp(26, COOL_PAD_X, COOL_PAD_Y);
      expect(unlockSpy).toHaveBeenCalledTimes(1);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      unlockSpy.mockClear();
      emitMobileTouchUp(25, HIGHWAY_X, HIGHWAY_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
    }
  });

  it('(g) respects soundEngineDisposed, windowBlurred, document.hidden, persisted master-mute, and desktop right-click AUDIO_PILL mute guards', () => {
    // 1. windowBlurred guard: blur between pointerdown and pointerup blocks unlock on release
    {
      const {
        s,
        env: browser,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(30, HIGHWAY_X, HIGHWAY_Y);
      unlockSpy.mockClear();

      browser.emitWindowEvent('blur');
      expect(s.windowBlurred).toBe(true);

      emitMobileTouchUp(30, HIGHWAY_X, HIGHWAY_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');
      expect(engine.getTelemetry().unlocked).toBe(false);

      // After focus returns, next touch unlocks cleanly
      browser.emitWindowEvent('focus');
      expect(s.windowBlurred).toBe(false);
      emitMobileTouchDown(31, HIGHWAY_X, HIGHWAY_Y);
      emitMobileTouchUp(31, HIGHWAY_X, HIGHWAY_Y);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);

      cleanupSubcase();
    }

    // 2. soundEngineDisposed guard: never calls unlock() when soundEngineDisposed is true
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(32, HIGHWAY_X, HIGHWAY_Y);
      unlockSpy.mockClear();

      s.soundEngineDisposed = true;
      emitMobileTouchUp(32, HIGHWAY_X, HIGHWAY_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');

      cleanupSubcase();
    }

    // 3. document.hidden guard: never unlocks on pointerup while tab is hidden
    {
      const {
        env: browser,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(33, HIGHWAY_X, HIGHWAY_Y);
      unlockSpy.mockClear();

      browser.docObj.hidden = true;
      emitMobileTouchUp(33, HIGHWAY_X, HIGHWAY_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');

      cleanupSubcase();
    }

    // 4. Persisted master-mute guard: pointerup NEVER unlocks while audioMuted === true
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene({
        initialStorage: {
          [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
            version: 1,
            muted: true,
            musicEnabled: true,
            musicVolume: 0.36,
            spatialPanEnabled: true,
          }),
        },
      });
      const unlockSpy = vi.spyOn(engine, 'unlock');

      expect(s.audioMuted).toBe(true);
      emitMobileTouchDown(34, HIGHWAY_X, HIGHWAY_Y);
      emitMobileTouchUp(34, HIGHWAY_X, HIGHWAY_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');

      cleanupSubcase();
    }

    // 5. Desktop right-click on AUDIO_PILL to mute BGM must NOT unlock on mouse-up
    {
      const { s, audioCtx, engine } = createMobileScene({ desktopMode: true });
      const unlockSpy = vi.spyOn(engine, 'unlock');

      audioCtx.userActivationActive = true;
      s.input.emit('pointerdown', makeMousePointer(35, AUDIO_PILL_X, AUDIO_PILL_Y, 2, true));
      s.input.emit('pointerup', makeMousePointer(35, AUDIO_PILL_X, AUDIO_PILL_Y, 2, false));
      audioCtx.userActivationActive = false;

      expect(s.musicEnabled).toBe(false);
      expect(s.audioMuted).toBe(false);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');

      cleanupSubcase();
    }
  });

  it('[Audit 86e74ddb P1/P2] blocks unlock on suppressed AUDIO_PILL release, clears desktopAudioPillDownPointerId across all 5 desktop cleanup paths, and covers persisted BGM-muted long-press unmute (update + slow-frame)', () => {
    // 1. [P1 Path 1] Cold-start touch down on AUDIO_PILL -> modal switch (openArmory -> beginModalSession + clearPendingTouchModalTaps) -> pointerup MUST NOT unlock
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(41, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(unlockSpy).not.toHaveBeenCalled();

      // Modal switch suppresses active pointer 41 and clears touchA11yPillDownPointerId
      s.openArmory(0);
      expect(s.touchTracker.isPointerSuppressed(41)).toBe(true);
      unlockSpy.mockClear();

      emitMobileTouchUp(41, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');
      expect(engine.getTelemetry().unlocked).toBe(false);

      cleanupSubcase();
    }

    // 2. [P1 Path 2] Direct beginModalSession() keeping touchA11yPillDownPointerId set -> suppressed pointerup MUST NOT unlock
    {
      const {
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene();
      const unlockSpy = vi.spyOn(engine, 'unlock');

      emitMobileTouchDown(42, AUDIO_PILL_X, AUDIO_PILL_Y);
      s.touchTracker.beginModalSession(clockMs);
      expect(s.touchTracker.isPointerSuppressed(42)).toBe(true);
      unlockSpy.mockClear();

      emitMobileTouchUp(42, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(audioCtx.state).toBe('suspended');
      expect(engine.getTelemetry().unlocked).toBe(false);

      cleanupSubcase();
    }

    // 3. [P2] desktopAudioPillDownPointerId cleaned across GAME_OUT, pointermove !isDown, startNewRun, and window pointercancel
    {
      const { s, env: browser, audioCtx } = createMobileScene({ desktopMode: true });

      // 3a. GAME_OUT clears desktopAudioPillDownPointerId
      audioCtx.userActivationActive = true;
      s.input.emit('pointerdown', makeMousePointer(50, AUDIO_PILL_X, AUDIO_PILL_Y, 2, true));
      expect(s.desktopAudioPillDownPointerId).toBe(50);
      s.input.emit('gameout', clockMs, { type: 'pointerout', pointerType: 'mouse' });
      expect(s.desktopAudioPillDownPointerId).toBeNull();

      // 3b. pointermove with !isDown on captured UI pointer clears desktopAudioPillDownPointerId
      s.input.emit('pointerdown', makeMousePointer(51, AUDIO_PILL_X, AUDIO_PILL_Y, 2, true));
      expect(s.desktopAudioPillDownPointerId).toBe(51);
      s.input.emit('pointermove', makeMousePointer(51, AUDIO_PILL_X, AUDIO_PILL_Y, 2, false));
      expect(s.desktopAudioPillDownPointerId).toBeNull();

      // 3c. startNewRun clears desktopAudioPillDownPointerId
      s.input.emit('pointerdown', makeMousePointer(52, AUDIO_PILL_X, AUDIO_PILL_Y, 2, true));
      expect(s.desktopAudioPillDownPointerId).toBe(52);
      s.startNewRun(999, true);
      expect(s.desktopAudioPillDownPointerId).toBeNull();

      // 3d. window pointercancel matching stale desktopAudioPillDownPointerId does NOT leak in touchMode
      //     and does NOT clear an unrelated active aim pointer in desktop mode!
      s.input.emit('pointerdown', makeMousePointer(53, HIGHWAY_X, HIGHWAY_Y, 0, true));
      expect(s.pointerDownLeft).toBe(true);
      s.desktopAudioPillDownPointerId = 54; // simulate orphan desktopAudioPillDownPointerId not in activePointerIds
      browser.emitWindowEvent('pointercancel', { pointerId: 54, pointerType: 'mouse' });
      expect(s.desktopAudioPillDownPointerId).toBeNull();
      expect(s.pointerDownLeft).toBe(true);

      // In touchMode, window pointercancel for stale desktopAudioPillDownPointerId must still clear it (not early-return)
      s.input.emit('pointerdown', makeTouchPointer(55, HIGHWAY_X, HIGHWAY_Y, true));
      s.input.emit('pointerup', makeTouchPointer(55, HIGHWAY_X, HIGHWAY_Y, false));
      s.desktopAudioPillDownPointerId = 56;
      browser.emitWindowEvent('pointercancel', { pointerId: 56, pointerType: 'mouse' });
      expect(s.desktopAudioPillDownPointerId).toBeNull();
      audioCtx.userActivationActive = false;

      cleanupSubcase();
    }

    // 4. [Coverage] Persisted musicEnabled: false -> first-touch long-press AUDIO_PILL >= 420ms to UNMUTE BGM
    //    (both standard update() and slow-frame pointerup fallback)
    for (const slowFrame of [false, true]) {
      const {
        scene,
        s,
        audioCtx,
        engine,
        emitMobileTouchDown,
        emitMobileTouchUp,
      } = createMobileScene({
        initialStorage: {
          [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
            version: 1,
            muted: false,
            musicEnabled: false,
            musicVolume: 0.36,
            spatialPanEnabled: true,
          }),
        },
      });
      const unlockSpy = vi.spyOn(engine, 'unlock');
      expect(s.musicEnabled).toBe(false);

      emitMobileTouchDown(slowFrame ? 61 : 60, AUDIO_PILL_X, AUDIO_PILL_Y);
      clockMs += 460;
      if (!slowFrame) {
        scene.update(clockMs, 16);
        expect(s.musicEnabled).toBe(true);
        // Under real mobile autoplay, RAF update() lacked user activation so ctx is still suspended until pointerup
        expect(audioCtx.state).toBe('suspended');
      }
      unlockSpy.mockClear();

      emitMobileTouchUp(slowFrame ? 61 : 60, AUDIO_PILL_X, AUDIO_PILL_Y);
      expect(s.musicEnabled).toBe(true);
      expect(s.audioMuted).toBe(false);
      expect(audioCtx.state).toBe('running');
      expect(engine.getTelemetry().unlocked).toBe(true);
      expect(unlockSpy).toHaveBeenCalledTimes(1);

      clockMs += 16;
      scene.update(clockMs, 16);
      expect(engine.getMusicTelemetry().playing).toBe(true);

      cleanupSubcase();
    }
  });
});
