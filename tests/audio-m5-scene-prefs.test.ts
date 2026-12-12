import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_PREFS_SCHEMA_VERSION,
  AUDIO_PREFS_STORAGE_KEY,
  DEFAULT_AUDIO_PREFERENCES,
  DEFAULT_MUSIC_VOLUME,
  ProceduralSoundEngine,
  type AudioContextLike,
  type AudioPreferences,
  type AudioStorageLike,
  type MusicTelemetrySnapshot,
} from '../src/audio/index.ts';

// ── Headless Phaser Mock (tracks every registered KeyCode in exact order) ──

interface StubKeyLike {
  isDown: boolean;
  on(event: string, fn: (...args: unknown[]) => void): StubKeyLike;
  off(event: string, fn: (...args: unknown[]) => void): StubKeyLike;
  emit(event: string, ...args: unknown[]): void;
  listenerCount(event: string): number;
}

interface StubTextLike {
  x: number;
  y: number;
  depth: number;
  text: string;
  visible: boolean;
  alpha: number;
  readonly style: { color: string; backgroundColor?: string };
}

interface StubGraphicsLike {
  clearCount: number;
  fillCircleCalls: number;
  readonly fillStyles: ReadonlyArray<{ readonly color: number; readonly alpha: number }>;
  readonly lineStyles: ReadonlyArray<{
    readonly width: number;
    readonly color: number;
    readonly alpha: number;
  }>;
  readonly fillTriangles: ReadonlyArray<{
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
    readonly x3: number;
    readonly y3: number;
    readonly color: number;
    readonly alpha: number;
  }>;
}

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

    public listenerCount(event: string): number {
      return this.map.get(event)?.size ?? 0;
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
    public clearCount = 0;
    public fillCircleCalls = 0;
    public readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
    public readonly lineStyles: Array<{
      readonly width: number;
      readonly color: number;
      readonly alpha: number;
    }> = [];
    public readonly fillTriangles: Array<{
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x3: number;
      readonly y3: number;
      readonly color: number;
      readonly alpha: number;
    }> = [];
    private currentFillColor = 0;
    private currentFillAlpha = 1;

    public clear(): this {
      this.clearCount += 1;
      this.fillCircleCalls = 0;
      this.fillStyles.length = 0;
      this.lineStyles.length = 0;
      this.fillTriangles.length = 0;
      return this;
    }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      this.fillStyles.push({ color, alpha });
      return this;
    }
    public lineStyle(width = 1, color = 0, alpha = 1): this {
      this.lineStyles.push({ width, color, alpha });
      return this;
    }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillTriangle(
      x1 = 0,
      y1 = 0,
      x2 = 0,
      y2 = 0,
      x3 = 0,
      y3 = 0,
    ): this {
      this.fillTriangles.push({
        x1,
        y1,
        x2,
        y2,
        x3,
        y3,
        color: this.currentFillColor,
        alpha: this.currentFillAlpha,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public fillCircle(): this {
      this.fillCircleCalls += 1;
      return this;
    }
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
    public destroy(): void {}
  }

  class StubText {
    public x = 0;
    public y = 0;
    public depth = 0;
    public text = '';
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 16;
    public readonly style: { color: string; backgroundColor?: string } = { color: '#ffffff' };

    public constructor(
      x: number,
      y: number,
      text: string,
      style?: { color?: string; backgroundColor?: string },
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      if (style?.color) {
        this.style.color = style.color;
      }
      if (style?.backgroundColor !== undefined) {
        this.style.backgroundColor = style.backgroundColor;
      }
    }

    public setOrigin(): this { return this; }
    public setDepth(d = 0): this { this.depth = d; return this; }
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
    public setStyle(next?: { color?: string }): this {
      if (next?.color) {
        this.style.color = next.color;
      }
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      displaySize: { width: 1280, height: 720 },
      parentSize: { width: 1280, height: 720 },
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
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; backgroundColor?: string },
      ) => new StubText(x, y, text, style),
    };
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly addedKeyOrder: number[] = [];
    public readonly addedKeyCapture = new Map<number, boolean | undefined>();
    public readonly input = Object.assign(new Emitter(), {
      mouse: { disableContextMenu: () => {} },
      keyboard: {
        addKey: (code: number, enableCapture?: boolean) => {
          this.addedKeyOrder.push(code);
          this.addedKeyCapture.set(code, enableCapture);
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
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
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

interface SceneInternals {
  audioMuted: boolean;
  audioKeyLabel: StubTextLike;
  a11yToastLabel: StubTextLike;
  a11yToastMs: number;
  audioPillHovered: boolean;
  audioPillHoverHintLabel?: StubTextLike;
  windowBlurred: boolean;
  a11yPillsGfx: StubGraphicsLike;
  lastA11yPillsKey: number;
  aimX: number;
  aimY: number;
  pillPointerCaptured: boolean;
  pointerDownRight: boolean;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  upgradeInputLockMs: number;
  armoryInputLockMs: number;
  endCooldownMs: number;
  keysByCode: Map<number, StubKeyLike>;
  addedKeyOrder: number[];
  events: { emit(event: string, ...args: unknown[]): void };
  input: { emit(event: string, ...args: unknown[]): void };
  touchTracker: {
    isAimPointerActive(): boolean;
    isUiPointerCaptured(pointerId: number): boolean;
    isTouchModeActive(): boolean;
    onPointerDown(ev: {
      pointerId: number;
      x: number;
      y: number;
      wasTouch: boolean;
      role: 'aim' | 'cool' | 'ui';
      nowMs?: number;
    }): void;
    onPointerUp(pointerId: number, nowMs?: number): void;
  };
  soundEngine: {
    getSettings(): { readonly masterVolume: number; readonly muted: boolean };
    isMusicEnabled(): boolean;
    getMusicVolume(): number;
    isSpatialPanEnabled(): boolean;
    setSpatialPanEnabled(enabled: boolean): void;
    playMixPreviewCue(kind: string, level?: number): boolean;
    unlock(): void;
  };
  armoryOpen: boolean;
  sim: { phase: string };
  syncAccessibilityIconPills(): void;
  syncAudioPillHoverHint(): void;
  applyAudioPreferences(prefs: AudioPreferences, syncHudColors: boolean): void;
  startNewRun(seed: number, preserveSuppressedPointers?: boolean): void;
}

interface TelemetryView {
  readonly audioMuted: boolean;
  readonly audioPrefs?: AudioPreferences;
  readonly music?: MusicTelemetrySnapshot;
}

interface MockBrowserEnv {
  readonly storage: AudioStorageLike;
  readonly entries: Map<string, string>;
  readonly setCalls: Array<{ readonly key: string; readonly value: string }>;
  readonly winObj: {
    location: { search: string };
    localStorage: AudioStorageLike;
    __ashtideTelemetry?: () => TelemetryView;
    addEventListener(event: string, fn: (ev?: unknown) => void): void;
    removeEventListener(event: string, fn: (ev?: unknown) => void): void;
  };
  emitWindowEvent(event: string, payload?: unknown): void;
  cleanup(): void;
}

function createMockBrowserEnv(initialEntries?: Record<string, string>): MockBrowserEnv {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const entries = new Map<string, string>(initialEntries ? Object.entries(initialEntries) : []);
  const setCalls: Array<{ readonly key: string; readonly value: string }> = [];
  const storage: AudioStorageLike = {
    getItem(key: string): string | null {
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      setCalls.push({ key, value });
      entries.set(key, value);
    },
  };

  const listeners = new Map<string, Set<(ev?: unknown) => void>>();
  const winObj = {
    location: { search: '' },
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
    storage,
    entries,
    setCalls,
    winObj,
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

describe('M5.2-B AshtideScene Independent BGM Controls & Persistence', () => {
  let env: MockBrowserEnv | null = null;
  let activeScene: AshtideScene | null = null;

  beforeEach(() => {
    env = null;
    activeScene = null;
  });

  afterEach(() => {
    if (activeScene) {
      (activeScene as unknown as SceneInternals).events.emit('shutdown');
      activeScene = null;
    }
    env?.cleanup();
    env = null;
  });

  function createScene(initialEntries?: Record<string, string>): {
    readonly scene: AshtideScene;
    readonly s: SceneInternals;
    readonly env: MockBrowserEnv;
  } {
    env = createMockBrowserEnv(initialEntries);
    const scene = new AshtideScene();
    activeScene = scene;
    scene.create();
    return { scene, s: scene as unknown as SceneInternals, env };
  }

  it('hydrates persisted AudioPreferences in create() without writing storage and survives SHUTDOWN -> create() re-entry', () => {
    const persisted = {
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: true,
      musicEnabled: false,
      musicVolume: 0.78,
      spatialPanEnabled: false,
    };
    const { scene, s, env: browser } = createScene({
      [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify(persisted),
    });

    // Strictly read-only hydration during create()
    expect(browser.setCalls.filter((c) => c.key === AUDIO_PREFS_STORAGE_KEY)).toHaveLength(0);

    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.getSettings().muted).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.78, 5);
    expect(s.soundEngine.isSpatialPanEnabled()).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#8490a3');

    const tel = browser.winObj.__ashtideTelemetry?.();
    expect(tel?.audioMuted).toBe(true);
    expect(tel?.audioPrefs).toEqual({
      muted: true,
      musicEnabled: false,
      musicVolume: 0.78,
      spatialPanEnabled: false,
    });

    // After SHUTDOWN disposes soundEngine, re-entering create() re-applies persisted prefs to the fresh engine
    s.events.emit('shutdown');
    scene.create();

    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.getSettings().muted).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.78, 5);
    expect(s.soundEngine.isSpatialPanEnabled()).toBe(false);
  });

  it('persists [M] master mute toggles while preserving BGM/spatial preferences and ignoring repeat/modifiers', () => {
    const { s, env: browser } = createScene({
      [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
        version: 1,
        muted: false,
        musicEnabled: true,
        musicVolume: 0.56,
        spatialPanEnabled: false,
      }),
    });

    const keyM = s.keysByCode.get(77)!;
    expect(keyM).toBeDefined();

    // Repeat and modifier combos must be ignored
    keyM.emit('down', keyM, { repeat: true });
    keyM.emit('down', keyM, { ctrlKey: true });
    keyM.emit('down', keyM, { metaKey: true });
    keyM.emit('down', keyM, { altKey: true });
    expect(s.audioMuted).toBe(false);
    expect(browser.setCalls.filter((c) => c.key === AUDIO_PREFS_STORAGE_KEY)).toHaveLength(0);

    // Normal press mutes master and persists without clobbering musicVolume or spatialPanEnabled
    keyM.emit('down');
    expect(s.audioMuted).toBe(true);
    expect(s.a11yToastLabel.text).toBe('音效 静音');
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toEqual({
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: true,
      musicEnabled: true,
      musicVolume: 0.56,
      spatialPanEnabled: false,
    });

    // Second press unmutes master and persists
    keyM.emit('down');
    expect(s.audioMuted).toBe(false);
    expect(s.a11yToastLabel.text).toBe('音效 开启');
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!).muted).toBe(false);
  });

  it('toggles independent BGM mute via [N], restores remembered or default volume, persists, and leaves SFX unmuted', () => {
    const { s, env: browser } = createScene();
    const keyN = s.keysByCode.get(78)!;
    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;
    expect(keyN).toBeDefined();
    expect(keyVolDown).toBeDefined();
    expect(keyVolUp).toBeDefined();

    // Raise BGM volume to 56% first
    keyVolUp.emit('down');
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);
    expect(s.a11yToastLabel.text).toBe('音乐音量 56%');

    // Repeat/modifiers on [N] ignored
    keyN.emit('down', keyN, { repeat: true });
    keyN.emit('down', keyN, { ctrlKey: true });
    expect(s.soundEngine.isMusicEnabled()).toBe(true);

    // Press [N]: mutes BGM only, remembers 56% volume, keeps master SFX unmuted
    keyN.emit('down');
    expect(s.audioMuted).toBe(false);
    expect(s.soundEngine.getSettings().muted).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.a11yToastLabel.text).toBe('音乐 静音');
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toEqual({
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: false,
      musicEnabled: false,
      musicVolume: 0.56,
      spatialPanEnabled: true,
    });

    // Press [N] again: re-enables BGM at remembered 56%
    keyN.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);
    expect(s.a11yToastLabel.text).toBe('音乐 开启 · 56%');

    // Step volume all the way down to 0% using '['
    keyVolDown.emit('down'); // 36%
    keyVolDown.emit('down'); // 18%
    keyVolDown.emit('down'); // 0%
    expect(s.soundEngine.getMusicVolume()).toBe(0);
    expect(s.a11yToastLabel.text).toBe('音乐音量 0%（静音）');

    // Pressing [N] while volume is 0% MUST unmute AND restore DEFAULT_MUSIC_VOLUME (36%)!
    keyN.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(DEFAULT_MUSIC_VOLUME, 5);
    expect(s.a11yToastLabel.text).toBe('音乐 开启 · 36%');
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toEqual({
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: false,
      musicEnabled: true,
      musicVolume: DEFAULT_MUSIC_VOLUME,
      spatialPanEnabled: true,
    });
  });

  it('steps BGM volume monotonically across [ / ] presets, auto-enables BGM when raised above 0, and stays muted at 0 floor', () => {
    const { s, env: browser } = createScene({
      [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
        version: 1,
        muted: false,
        musicEnabled: false,
        musicVolume: 0,
        spatialPanEnabled: true,
      }),
    });

    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;

    // Pressing '[' at floor (0% & muted) stays at 0% & disabled
    keyVolDown.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.soundEngine.getMusicVolume()).toBe(0);
    expect(s.a11yToastLabel.text).toBe('音乐音量 0%（静音）');

    // Pressing ']' steps 0 -> 18% and auto-enables music
    keyVolUp.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.18, 5);
    expect(s.a11yToastLabel.text).toBe('音乐音量 18%');

    // Step through remaining presets up to 100% and verify ceiling clamp
    const expectedUp = [
      { vol: 0.36, toast: '音乐音量 36%' },
      { vol: 0.56, toast: '音乐音量 56%' },
      { vol: 0.78, toast: '音乐音量 78%' },
      { vol: 1.0, toast: '音乐音量 100%' },
      { vol: 1.0, toast: '音乐音量 100%' },
    ];
    for (const step of expectedUp) {
      keyVolUp.emit('down');
      expect(s.soundEngine.getMusicVolume()).toBeCloseTo(step.vol, 5);
      expect(s.a11yToastLabel.text).toBe(step.toast);
    }

    // Ignore repeat / modifiers on '[' and ']'
    keyVolDown.emit('down', keyVolDown, { repeat: true });
    keyVolDown.emit('down', keyVolDown, { altKey: true });
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(1.0, 5);

    // Reloading a brand new scene reads persisted 100% cleanly
    const rawSaved = browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!;
    expect(JSON.parse(rawSaved)).toEqual({
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: false,
      musicEnabled: true,
      musicVolume: 1,
      spatialPanEnabled: true,
    });
  });

  it('syncs cross-tab window storage events for AUDIO_PREFS_STORAGE_KEY without re-writing storage', () => {
    const { s, env: browser } = createScene();
    const writesBefore = browser.setCalls.length;

    // Simulate another browser tab updating audio preferences in localStorage
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: true,
        musicEnabled: false,
        musicVolume: 0.18,
        spatialPanEnabled: false,
      }),
    );

    // Unrelated storage key must not alter prefs
    browser.emitWindowEvent('storage', { key: 'unrelated_other_key' });
    expect(s.audioMuted).toBe(false);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(DEFAULT_AUDIO_PREFERENCES.musicVolume, 5);

    // Matching AUDIO_PREFS_STORAGE_KEY syncs live scene + engine + HUD pill color with 0 storage writes
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.getSettings().muted).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.18, 5);
    expect(s.soundEngine.isSpatialPanEnabled()).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#8490a3');
    expect(browser.setCalls.length).toBe(writesBefore);
  });

  it('preserves Q/E as the final two keys in bindInput() and detaches N/[ / ] listeners cleanly on SHUTDOWN and re-entrant create()', () => {
    const { scene, s } = createScene();

    // Critical contract: Q (81) and E (69) MUST remain the last two keys registered in bindInput()
    const order = s.addedKeyOrder;
    expect(order[order.length - 2]).toBe(81);
    expect(order[order.length - 1]).toBe(69);

    const keyN = s.keysByCode.get(78)!;
    const keyOpen = s.keysByCode.get(219)!;
    const keyClose = s.keysByCode.get(221)!;
    expect(keyN.listenerCount('down')).toBe(1);
    expect(keyOpen.listenerCount('down')).toBe(1);
    expect(keyClose.listenerCount('down')).toBe(1);

    // Re-entrant create() without prior SHUTDOWN must NOT leak duplicate listeners
    scene.create();
    expect(keyN.listenerCount('down')).toBe(1);
    expect(keyOpen.listenerCount('down')).toBe(1);
    expect(keyClose.listenerCount('down')).toBe(1);

    // SHUTDOWN must cleanly remove all down listeners
    s.events.emit('shutdown');
    expect(keyN.listenerCount('down')).toBe(0);
    expect(keyOpen.listenerCount('down')).toBe(0);
    expect(keyClose.listenerCount('down')).toBe(0);
  });

  it('[M5.2-B Audit P1-1] pressing Volume Down ([) while BGM is muted steps remembered volume without unmuting, while ] auto-enables', () => {
    const { s, env: browser } = createScene({
      [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: false,
        musicVolume: 0.78,
        spatialPanEnabled: true,
      }),
    });

    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;

    // Pressing '[' while muted MUST step volume 0.78 -> 0.56 while keeping BGM muted and showing muted toast!
    keyVolDown.emit('down');
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.a11yToastLabel.text).toBe('音乐音量 56%（静音）');
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toEqual({
      version: AUDIO_PREFS_SCHEMA_VERSION,
      muted: false,
      musicEnabled: false,
      musicVolume: 0.56,
      spatialPanEnabled: true,
    });

    // Pressing ']' steps volume 0.56 -> 0.78 and auto-enables BGM
    keyVolUp.emit('down');
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.78, 5);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!).musicEnabled).toBe(true);
  });

  it('[M5.2-B Audit P1-2] preserves in-session audio prefs across SHUTDOWN -> create() when localStorage throws SecurityError or QuotaExceededError', () => {
    // Case A: localStorage getter throws SecurityError (private/restricted browser)
    {
      const { scene, s, env: browser } = createScene();
      Object.defineProperty(browser.winObj, 'localStorage', {
        configurable: true,
        get() {
          const err = new Error('Storage denied');
          err.name = 'SecurityError';
          throw err;
        },
      });

      const keyM = s.keysByCode.get(77)!;
      const keyN = s.keysByCode.get(78)!;
      const keyVolUp = s.keysByCode.get(221)!;

      keyVolUp.emit('down'); // 0.56
      keyN.emit('down'); // musicEnabled = false
      keyM.emit('down'); // audioMuted = true

      expect(s.audioMuted).toBe(true);
      expect(s.soundEngine.isMusicEnabled()).toBe(false);
      expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);

      s.events.emit('shutdown');
      scene.create();

      expect(s.audioMuted).toBe(true);
      expect(s.soundEngine.getSettings().muted).toBe(true);
      expect(s.soundEngine.isMusicEnabled()).toBe(false);
      expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // Case B: localStorage.setItem throws QuotaExceededError (writes fail, storage stays empty)
    {
      const { scene, s, env: browser } = createScene();
      browser.winObj.localStorage = {
        getItem: () => null,
        setItem() {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        },
      };

      const keyM = s.keysByCode.get(77)!;
      const keyVolUp = s.keysByCode.get(221)!;
      keyVolUp.emit('down'); // 0.56
      keyM.emit('down'); // audioMuted = true

      s.events.emit('shutdown');
      scene.create();

      expect(s.audioMuted).toBe(true);
      expect(s.soundEngine.getSettings().muted).toBe(true);
      expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.56, 5);
    }
  });

  it('[M5.2-B Audit P2-1] never calls soundEngine.unlock() when muting BGM, stepping down to 0 or while muted, or adjusting BGM while master-muted', () => {
    const { s } = createScene();
    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
    const keyM = s.keysByCode.get(77)!;
    const keyN = s.keysByCode.get(78)!;
    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;

    // 1. Pressing [N] to MUTE music must NOT unlock audio
    keyN.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(unlockSpy).not.toHaveBeenCalled();

    // 2. Pressing '[' while music is muted must NOT unlock audio
    keyVolDown.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(unlockSpy).not.toHaveBeenCalled();

    // 3. Pressing [N] to UNMUTE music while !audioMuted DOES unlock audio
    keyN.emit('down');
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(unlockSpy).toHaveBeenCalledTimes(1);

    // 4. Stepping '[' down to 0% must NOT call unlock()
    unlockSpy.mockClear();
    keyVolDown.emit('down'); // 0.18 -> 0%
    expect(s.soundEngine.getMusicVolume()).toBe(0);
    expect(unlockSpy).not.toHaveBeenCalled();

    // 5. While master-muted ([M]), pressing ']' or [N] must NOT unlock audio
    keyM.emit('down');
    expect(s.audioMuted).toBe(true);
    unlockSpy.mockClear();
    keyVolUp.emit('down'); // 0 -> 0.18 while master-muted
    keyN.emit('down'); // mute while master-muted
    keyN.emit('down'); // unmute while master-muted
    expect(unlockSpy).not.toHaveBeenCalled();
  });

  it('[R5.4 Audit P1-3] window keydown handleAudioUnlock respects master-mute, modifier combos, and mix hotkeys; storage SecurityError never unmutes', () => {
    // 1. Persisted master-muted scene: global window keydown must NOT call soundEngine.unlock()
    const { s, env: browser } = createScene({
      [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: true,
        musicEnabled: true,
        musicVolume: 0.36,
        spatialPanEnabled: true,
      }),
    });
    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');

    browser.emitWindowEvent('keydown', { key: ' ', code: 'Space' });
    browser.emitWindowEvent('keydown', { key: 'q', code: 'KeyQ' });
    browser.emitWindowEvent('keydown', { key: 'm', code: 'KeyM' });
    expect(unlockSpy).not.toHaveBeenCalled();

    // 2. Unmute via [M], then verify modifier combos and mix hotkeys on window keydown do NOT bypass guards
    const keyM = s.keysByCode.get(77)!;
    keyM.emit('down');
    expect(s.audioMuted).toBe(false);
    unlockSpy.mockClear();

    browser.emitWindowEvent('keydown', { key: 'c', code: 'KeyC', ctrlKey: true });
    browser.emitWindowEvent('keydown', { key: 'r', code: 'KeyR', metaKey: true });
    browser.emitWindowEvent('keydown', { key: 'Tab', code: 'Tab', altKey: true });
    browser.emitWindowEvent('keydown', { key: 'm', code: 'KeyM' });
    browser.emitWindowEvent('keydown', { key: 'n', code: 'KeyN' });
    browser.emitWindowEvent('keydown', { key: '[', code: 'BracketLeft' });
    browser.emitWindowEvent('keydown', { key: ']', code: 'BracketRight' });
    expect(unlockSpy).not.toHaveBeenCalled();

    // Normal gameplay keydown while unmuted DOES unlock audio
    browser.emitWindowEvent('keydown', { key: ' ', code: 'Space' });
    expect(unlockSpy).toHaveBeenCalledTimes(1);

    // 3. Cross-tab storage event when storage.getItem throws SecurityError MUST NOT unmute active muted session
    keyM.emit('down'); // mute again
    expect(s.audioMuted).toBe(true);
    browser.winObj.localStorage = {
      getItem() {
        const err = new Error('Storage denied');
        err.name = 'SecurityError';
        throw err;
      },
      setItem() {},
    };
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.getSettings().muted).toBe(true);
  });

  it('[R5.5 Audit P1-1 & P2-1] blocks unlock() across Phaser keys/wheel/pointer while persisted-muted, never unlocks on AUDIO_PILL mute click, and ignores non-localStorage storageArea events', () => {
    // 1. Persisted master-muted scene: Phaser keys, pointerdown, and canvas wheel MUST NOT call unlock()
    {
      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: true,
          musicEnabled: true,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');

      s.keysByCode.get(81)!.emit('down'); // Q
      s.keysByCode.get(69)!.emit('down'); // E
      s.keysByCode.get(86)!.emit('down'); // V
      s.keysByCode.get(66)!.emit('down'); // B
      s.keysByCode.get(72)!.emit('down'); // H
      (
        s as unknown as {
          input: { emit(ev: string, ...args: unknown[]): void };
        }
      ).input.emit('pointerdown', {
        id: 1,
        x: 270,
        y: 360,
        button: 0,
        wasTouch: false,
        rightButtonDown: () => false,
        leftButtonDown: () => true,
      });
      expect(unlockSpy).not.toHaveBeenCalled();

      // Clean up first sub-case
      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 2. Fresh unmuted scene: clicking AUDIO_PILL (x=400, y=930) to MUTE must NOT call unlock() before muting
    {
      const { s, env: browser } = createScene();
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');

      (
        s as unknown as {
          input: { emit(ev: string, ...args: unknown[]): void };
        }
      ).input.emit('pointerdown', {
        id: 2,
        x: 400,
        y: 930,
        button: 0,
        wasTouch: false,
        rightButtonDown: () => false,
        leftButtonDown: () => true,
      });
      expect(s.audioMuted).toBe(true);
      expect(unlockSpy).not.toHaveBeenCalled();

      // Clicking AUDIO_PILL again to UNMUTE DOES call unlock() once
      (
        s as unknown as {
          input: { emit(ev: string, ...args: unknown[]): void };
        }
      ).input.emit('pointerdown', {
        id: 3,
        x: 400,
        y: 930,
        button: 0,
        wasTouch: false,
        rightButtonDown: () => false,
        leftButtonDown: () => true,
      });
      expect(s.audioMuted).toBe(false);
      expect(unlockSpy).toHaveBeenCalledTimes(1);

      // 3. [R5.5 P2-1] QuotaExceededError muted session + sessionStorage.clear() (key=null, foreign storageArea) MUST NOT unmute
      const keyM = s.keysByCode.get(77)!;
      browser.winObj.localStorage = {
        getItem: () => null,
        setItem() {
          const err = new Error('Quota exceeded');
          err.name = 'QuotaExceededError';
          throw err;
        },
      };
      keyM.emit('down'); // mute in-session (write fails)
      expect(s.audioMuted).toBe(true);
      const foreignSessionStorage = { getItem: () => null, setItem: () => undefined };
      browser.emitWindowEvent('storage', { key: null, storageArea: foreignSessionStorage });
      expect(s.audioMuted).toBe(true);
      expect(s.soundEngine.getSettings().muted).toBe(true);
    }
  });

  it('[M5.4-B] plays polite audible mix preview cues on [M] unmute, [N] BGM unmute, and audible [ / ] steps, while staying silent on mute/0%/master-muted', () => {
    const { s } = createScene();
    const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');
    const keyM = s.keysByCode.get(77)!;
    const keyN = s.keysByCode.get(78)!;
    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;

    // 1. Stepping BGM volume UP (36% -> 56%) plays 'music' preview at 0.56
    keyVolUp.emit('down');
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', 0.56);

    // 2. Stepping BGM volume DOWN (56% -> 36% -> 18%) plays 'music' preview at each positive step
    previewSpy.mockClear();
    keyVolDown.emit('down'); // 0.36
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', 0.36);

    // 3. Stepping BGM volume DOWN to 0% stays silent (0 preview calls)
    previewSpy.mockClear();
    keyVolDown.emit('down'); // 0.18 -> plays
    expect(previewSpy).toHaveBeenCalledTimes(1);
    previewSpy.mockClear();
    keyVolDown.emit('down'); // 0% -> silent!
    expect(previewSpy).not.toHaveBeenCalled();

    // 4. Pressing [N] from 0% restores DEFAULT_MUSIC_VOLUME (0.36) and plays 'music' preview at 0.36
    keyN.emit('down');
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', DEFAULT_MUSIC_VOLUME);

    // 5. Pressing [N] to MUTE BGM stays silent; stepping '[' while muted stays silent
    previewSpy.mockClear();
    keyN.emit('down');
    keyVolDown.emit('down');
    expect(previewSpy).not.toHaveBeenCalled();

    // 6. Pressing ']' while muted auto-enables BGM and plays 'music' preview at new volume
    keyVolUp.emit('down');
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', 0.36);

    // 7. Pressing [M] to MUTE master stays silent; adjusting BGM while master-muted stays silent
    previewSpy.mockClear();
    keyM.emit('down'); // mute master
    keyVolUp.emit('down'); // 0.56 while master muted
    keyN.emit('down'); // mute BGM while master muted
    keyN.emit('down'); // unmute BGM while master muted
    expect(previewSpy).not.toHaveBeenCalled();

    // 8. Pressing [M] to UNMUTE master plays 'master' preview cue once!
    keyM.emit('down');
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('master');
  });

  it('[R5.6 Audit P1-2 & P2-2] cold-unmute calls setMuted(false) before unlock() and SecurityError-blocked storage rejects foreign storageArea without syncing MetaStore', () => {
    // 1. Cold unmute from persisted muted: true -> setMuted(false) MUST run BEFORE unlock()
    {
      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: true,
          musicEnabled: true,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      const callOrder: string[] = [];
      const setMutedSpy = vi
        .spyOn(
          s.soundEngine as unknown as { setMuted(v: boolean): void },
          'setMuted',
        )
        .mockImplementation(() => {
          callOrder.push('setMuted');
        });
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock').mockImplementation(() => {
        callOrder.push('unlock');
      });

      s.keysByCode.get(77)!.emit('down'); // [M] unmute
      expect(setMutedSpy).toHaveBeenCalledWith(false);
      expect(unlockSpy).toHaveBeenCalledTimes(1);
      expect(callOrder.indexOf('setMuted')).toBeLessThan(callOrder.indexOf('unlock'));

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 2. [R5.6 P2-2] Throwing localStorage (getBrowserAudioStorage() === null) + foreign storageArea event MUST NOT sync MetaStore
    {
      const { s, env: browser } = createScene();
      const metaStore = (
        s as unknown as { getMetaStore(): { syncFromStorage(): boolean } }
      ).getMetaStore();
      const metaSyncSpy = vi.spyOn(metaStore, 'syncFromStorage');

      Object.defineProperty(browser.winObj, 'localStorage', {
        configurable: true,
        get() {
          const err = new Error('Access denied');
          err.name = 'SecurityError';
          throw err;
        },
      });

      const foreignSessionStorage = { getItem: () => null, setItem: () => undefined };
      browser.emitWindowEvent('storage', { key: null, storageArea: foreignSessionStorage });
      expect(metaSyncSpy).not.toHaveBeenCalled();

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 3. [R5.6 P1-1] Real async-resuming AudioContext wired into AshtideScene synthesizes preview oscillators after resume() settles
    return (async () => {
      let resolveResume!: () => void;
      const createdOscFreqs: number[] = [];
      const makeParam = (init: number) => ({
        value: init,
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
      });
      const asyncCtx: AudioContextLike = {
        state: 'suspended',
        currentTime: 1.0,
        sampleRate: 48000,
        destination: { connect: (d) => d, disconnect: () => {} },
        resume() {
          return new Promise<void>((res) => {
            resolveResume = () => {
              (asyncCtx as { state: string }).state = 'running';
              res();
            };
          });
        },
        close: async () => {
          (asyncCtx as { state: string }).state = 'closed';
        },
        createOscillator() {
          const freq = makeParam(440);
          return {
            type: 'sine' as OscillatorType,
            frequency: freq,
            onended: null,
            connect: (d) => d,
            disconnect: () => {},
            start: () => {
              createdOscFreqs.push(freq.value);
            },
            stop: () => {},
          };
        },
        createGain: () => ({ gain: makeParam(1), connect: (d) => d, disconnect: () => {} }),
        createBiquadFilter: () => ({
          type: 'lowpass' as BiquadFilterType,
          frequency: makeParam(350),
          Q: makeParam(1),
          connect: (d) => d,
          disconnect: () => {},
        }),
        createBuffer: (_c, len, sr) => ({
          length: len,
          sampleRate: sr,
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createDynamicsCompressor: () => ({
          threshold: makeParam(-24),
          knee: makeParam(30),
          ratio: makeParam(12),
          attack: makeParam(0.003),
          release: makeParam(0.25),
          connect: (d) => d,
          disconnect: () => {},
        }),
      };

      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: true,
          musicEnabled: true,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      // Replace soundEngine with real ProceduralSoundEngine backed by async-resuming AudioContext
      const liveEngine = new ProceduralSoundEngine({ contextFactory: () => asyncCtx });
      liveEngine.setMuted(true);
      (s as unknown as { soundEngine: ProceduralSoundEngine }).soundEngine = liveEngine;

      // Press [M] to cold-unmute on suspended async AudioContext
      s.keysByCode.get(77)!.emit('down');
      expect(createdOscFreqs.length).toBe(0);

      // Once browser resolves AudioContext.resume(), deferred 'master' preview synthesizes!
      resolveResume();
      await Promise.resolve();
      await Promise.resolve();
      expect(createdOscFreqs.length).toBe(2);
      expect(createdOscFreqs[0]).toBeCloseTo(440, 2);
      expect(createdOscFreqs[1]).toBeCloseTo(659.25, 2);
      expect(liveEngine.getTelemetry().playedCount).toBe(1);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    })();
  });

  it('[M5.5] [\\] hotkey toggles spatialPanEnabled with persistence, toast, directional A/B preview chime, mute/modifier guards, Q/E tail order & clean teardown', () => {
    // 1. Default unmuted toggle OFF -> ON: ordering, persistence, toast, directional cues, Q/E tail order & enableCapture=false
    {
      const { s, env: browser } = createScene();
      const sExt = s as unknown as {
        addedKeyOrder: number[];
        addedKeyCapture: Map<number, boolean | undefined>;
      };

      expect(s.keysByCode.has(220)).toBe(true);
      expect(sExt.addedKeyCapture.get(220)).toBe(false);
      // Q (81) and E (69) MUST remain the final two registered keys in bindInput()
      expect(sExt.addedKeyOrder.slice(-2)).toEqual([81, 69]);
      expect(sExt.addedKeyOrder.indexOf(220)).toBeGreaterThan(-1);
      expect(sExt.addedKeyOrder.indexOf(220)).toBeLessThan(sExt.addedKeyOrder.indexOf(81));

      const callOrder: string[] = [];
      const setSpatialSpy = vi
        .spyOn(s.soundEngine, 'setSpatialPanEnabled')
        .mockImplementation((enabled: boolean) => {
          callOrder.push(`setSpatial:${String(enabled)}`);
        });
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock').mockImplementation(() => {
        callOrder.push('unlock');
      });
      const previewSpy = vi
        .spyOn(s.soundEngine, 'playMixPreviewCue')
        .mockImplementation((kind) => {
          callOrder.push(`preview:${kind}`);
          return true;
        });

      // Press [\] -> spatialPanEnabled: true -> false
      s.keysByCode.get(220)!.emit('down');
      expect(setSpatialSpy).toHaveBeenLastCalledWith(false);
      expect(unlockSpy).toHaveBeenCalledTimes(1);
      expect(previewSpy).toHaveBeenLastCalledWith('spatial_left');
      expect(callOrder).toEqual(['setSpatial:false', 'unlock', 'preview:spatial_left']);
      expect(s.a11yToastLabel.text).toBe('空间声像 关闭');
      expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toMatchObject({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        spatialPanEnabled: false,
      });

      callOrder.length = 0;

      // Press [\] again -> spatialPanEnabled: false -> true
      s.keysByCode.get(220)!.emit('down');
      expect(setSpatialSpy).toHaveBeenLastCalledWith(true);
      expect(unlockSpy).toHaveBeenCalledTimes(2);
      expect(previewSpy).toHaveBeenLastCalledWith('spatial_right');
      expect(callOrder).toEqual(['setSpatial:true', 'unlock', 'preview:spatial_right']);
      expect(s.a11yToastLabel.text).toBe('空间声像 开启');
      expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toMatchObject({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        spatialPanEnabled: true,
      });

      // Repeat, modifier chords, and Shift punctuation ('|', '{', '}') MUST be ignored completely
      s.keysByCode.get(220)!.emit('down', undefined, { repeat: true });
      s.keysByCode.get(220)!.emit('down', undefined, { ctrlKey: true });
      s.keysByCode.get(220)!.emit('down', undefined, { metaKey: true });
      s.keysByCode.get(220)!.emit('down', undefined, { altKey: true });
      s.keysByCode.get(220)!.emit('down', undefined, { shiftKey: true });
      s.keysByCode.get(219)!.emit('down', undefined, { shiftKey: true });
      s.keysByCode.get(221)!.emit('down', undefined, { shiftKey: true });
      expect(setSpatialSpy).toHaveBeenCalledTimes(2);
      expect(previewSpy).toHaveBeenCalledTimes(2);

      // window keydown handleAudioUnlock MUST ignore Backslash, '\', IntlBackslash, and shifted '|', '{', '}' individually
      browser.emitWindowEvent('keydown', { code: 'Backslash' });
      browser.emitWindowEvent('keydown', { key: '\\' });
      browser.emitWindowEvent('keydown', { code: 'IntlBackslash' });
      browser.emitWindowEvent('keydown', { key: '|' });
      browser.emitWindowEvent('keydown', { key: '{' });
      browser.emitWindowEvent('keydown', { key: '}' });
      expect(unlockSpy).toHaveBeenCalledTimes(2);

      // Re-entrant create() MUST keep exactly 1 listener on key 220 (no duplicate registration)
      (s as unknown as { create(): void }).create();
      expect(s.keysByCode.get(220)!.listenerCount('down')).toBe(1);

      // Clean listener teardown on SHUTDOWN and DESTROY
      s.events.emit('shutdown');
      expect(s.keysByCode.get(220)!.listenerCount('down')).toBe(0);
      s.keysByCode.get(220)!.emit('down');
      expect(setSpatialSpy).toHaveBeenCalledTimes(2);

      // Verify DESTROY also cleanly detaches key 220 listener
      (s as unknown as { create(): void }).create();
      expect(s.keysByCode.get(220)!.listenerCount('down')).toBe(1);
      s.events.emit('destroy');
      expect(s.keysByCode.get(220)!.listenerCount('down')).toBe(0);

      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 2. Master-muted: [\] still flips spatialPanEnabled + persists + shows toast, but NEVER calls unlock() or playMixPreviewCue()
    {
      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: true,
          musicEnabled: true,
          musicVolume: 0.56,
          spatialPanEnabled: true,
        }),
      });
      const setSpatialSpy = vi.spyOn(s.soundEngine, 'setSpatialPanEnabled');
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
      const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');

      s.keysByCode.get(220)!.emit('down');
      expect(setSpatialSpy).toHaveBeenCalledWith(false);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(previewSpy).not.toHaveBeenCalled();
      expect(s.a11yToastLabel.text).toBe('空间声像 关闭');
      expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!).spatialPanEnabled).toBe(
        false,
      );

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 3. BGM-muted but master-unmuted + real ProceduralSoundEngine:
    //    [\] OFF creates 0 StereoPannerNode (mono center); [\] ON creates 1 StereoPannerNode with pan > +0.5!
    {
      let ctxTime = 1.0;
      const pannerValues: number[] = [];
      const makeParam = (init: number) => ({
        value: init,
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
      });
      const mockCtx: AudioContextLike = {
        state: 'running',
        get currentTime() {
          return ctxTime;
        },
        sampleRate: 48000,
        destination: { connect: (d) => d, disconnect: () => {} },
        resume: async () => {},
        close: async () => {},
        createOscillator: () => ({
          type: 'sine' as OscillatorType,
          frequency: makeParam(440),
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createGain: () => ({ gain: makeParam(1), connect: (d) => d, disconnect: () => {} }),
        createBiquadFilter: () => ({
          type: 'lowpass' as BiquadFilterType,
          frequency: makeParam(350),
          Q: makeParam(1),
          connect: (d) => d,
          disconnect: () => {},
        }),
        createStereoPanner: () => {
          const panParam = makeParam(0);
          return {
            pan: panParam,
            connect: (d) => {
              pannerValues.push(panParam.value);
              return d;
            },
            disconnect: () => {},
          };
        },
        createBuffer: (_c, len, sr) => ({
          length: len,
          sampleRate: sr,
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createDynamicsCompressor: () => ({
          threshold: makeParam(-24),
          knee: makeParam(30),
          ratio: makeParam(12),
          attack: makeParam(0.003),
          release: makeParam(0.25),
          connect: (d) => d,
          disconnect: () => {},
        }),
      };

      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: false,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      const liveEngine = new ProceduralSoundEngine({ contextFactory: () => mockCtx });
      liveEngine.setMusicEnabled(false);
      liveEngine.setSpatialPanEnabled(true);
      liveEngine.unlock();
      (s as unknown as { soundEngine: ProceduralSoundEngine }).soundEngine = liveEngine;

      // Press [\] OFF: mono center audition -> 0 StereoPannerNode allocated, playedCount = 1
      s.keysByCode.get(220)!.emit('down');
      expect(liveEngine.isSpatialPanEnabled()).toBe(false);
      expect(liveEngine.getTelemetry().playedCount).toBe(1);
      expect(pannerValues.length).toBe(0);

      // Advance past 80ms preview throttle and press [\] ON: right-panned audition (+0.55)
      ctxTime += 0.15;
      s.keysByCode.get(220)!.emit('down');
      expect(liveEngine.isSpatialPanEnabled()).toBe(true);
      expect(liveEngine.getTelemetry().playedCount).toBe(2);
      expect(pannerValues.length).toBe(1);
      expect(pannerValues[0]).toBeCloseTo(0.55, 2);

      // Cross-tab storage sync sets spatialPanEnabled=false; next [\] press MUST flip false -> true (not stale!)
      browser.entries.set(
        AUDIO_PREFS_STORAGE_KEY,
        JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: false,
          musicVolume: 0.36,
          spatialPanEnabled: false,
        }),
      );
      browser.emitWindowEvent('storage', {
        key: AUDIO_PREFS_STORAGE_KEY,
        storageArea: browser.storage,
      });
      expect(liveEngine.isSpatialPanEnabled()).toBe(false);

      ctxTime += 0.15;
      s.keysByCode.get(220)!.emit('down');
      expect(liveEngine.isSpatialPanEnabled()).toBe(true);
      expect(pannerValues.length).toBe(2);
      expect(pannerValues[1]).toBeCloseTo(0.55, 2);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 4. [R5.7 Audit P2-2] In-session spatialPanEnabled survives SHUTDOWN -> create() under SecurityError/QuotaExceededError
    {
      const { s, env: browser } = createScene();
      Object.defineProperty(browser.winObj, 'localStorage', {
        configurable: true,
        get() {
          const err = new Error('Storage blocked');
          err.name = 'SecurityError';
          throw err;
        },
      });
      s.keysByCode.get(220)!.emit('down'); // spatialPanEnabled: true -> false
      expect(s.soundEngine.isSpatialPanEnabled()).toBe(false);

      s.events.emit('shutdown');
      (s as unknown as { create(): void }).create();
      expect(s.soundEngine.isSpatialPanEnabled()).toBe(false);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 5. [R5.7 Audit P2-2] Cold-start [\] on suspended async-resuming AudioContext (even with overlapping canvas unlock) plays deferred spatial preview once
    return (async () => {
      const resolvers: Array<() => void> = [];
      const pannerValues: number[] = [];
      let oscStarts = 0;
      const makeParam = (init: number) => ({
        value: init,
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
      });
      const asyncCtx: AudioContextLike = {
        state: 'suspended',
        currentTime: 1.0,
        sampleRate: 48000,
        destination: { connect: (d) => d, disconnect: () => {} },
        resume: () =>
          new Promise<void>((res) => {
            resolvers.push(res);
          }),
        close: async () => {
          (asyncCtx as { state: string }).state = 'closed';
        },
        createOscillator: () => ({
          type: 'sine' as OscillatorType,
          frequency: makeParam(440),
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {
            oscStarts += 1;
          },
          stop: () => {},
        }),
        createGain: () => ({ gain: makeParam(1), connect: (d) => d, disconnect: () => {} }),
        createBiquadFilter: () => ({
          type: 'lowpass' as BiquadFilterType,
          frequency: makeParam(350),
          Q: makeParam(1),
          connect: (d) => d,
          disconnect: () => {},
        }),
        createStereoPanner: () => {
          const panParam = makeParam(0);
          return {
            pan: panParam,
            connect: (d) => {
              pannerValues.push(panParam.value);
              return d;
            },
            disconnect: () => {},
          };
        },
        createBuffer: (_c, len, sr) => ({
          length: len,
          sampleRate: sr,
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createDynamicsCompressor: () => ({
          threshold: makeParam(-24),
          knee: makeParam(30),
          ratio: makeParam(12),
          attack: makeParam(0.003),
          release: makeParam(0.25),
          connect: (d) => d,
          disconnect: () => {},
        }),
      };

      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: true,
          musicVolume: 0.36,
          spatialPanEnabled: false,
        }),
      });
      const liveEngine = new ProceduralSoundEngine({ contextFactory: () => asyncCtx });
      liveEngine.setSpatialPanEnabled(false);
      (s as unknown as { soundEngine: ProceduralSoundEngine }).soundEngine = liveEngine;

      // Press [\] to turn spatial ON while AudioContext is still suspended
      s.keysByCode.get(220)!.emit('down');
      // Overlapping gameplay keydown unlocks again before async resume resolves
      browser.emitWindowEvent('keydown', { code: 'KeyW', key: 'w' });
      expect(oscStarts).toBe(0);

      (asyncCtx as { state: string }).state = 'running';
      for (const r of resolvers) {
        r();
      }
      await Promise.resolve();
      await Promise.resolve();

      expect(oscStarts).toBe(2);
      expect(pannerValues.length).toBe(1);
      expect(pannerValues[0]).toBeCloseTo(0.55, 2);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    })();
  });

  it('[R5.8 Audit P1-1 & P2-4] mutates BGM state before unlock() in toggleMusicMute/adjustMusicVolume, prevents consecutive hotkey throttle collision on wake, and handles touch AUDIO_PILL tap safely', async () => {
    // 1. toggleMusicMute() and adjustMusicVolume() call setMusicVolume/setMusicEnabled BEFORE unlock()
    {
      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: false,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      const order: string[] = [];
      const eng = s.soundEngine as unknown as {
        setMusicVolume(v: number): void;
        setMusicEnabled(e: boolean): void;
        unlock(): void;
      };
      vi.spyOn(eng, 'setMusicVolume').mockImplementation(() => {
        order.push('setMusicVolume');
      });
      vi.spyOn(eng, 'setMusicEnabled').mockImplementation(() => {
        order.push('setMusicEnabled');
      });
      vi.spyOn(eng, 'unlock').mockImplementation(() => {
        order.push('unlock');
      });

      s.keysByCode.get(78)!.emit('down'); // [N] unmute BGM
      expect(order.indexOf('setMusicVolume')).toBeLessThan(order.indexOf('unlock'));
      expect(order.indexOf('setMusicEnabled')).toBeLessThan(order.indexOf('unlock'));

      order.length = 0;
      s.keysByCode.get(221)!.emit('down'); // ] step BGM volume up
      expect(order.indexOf('setMusicVolume')).toBeLessThan(order.indexOf('unlock'));
      expect(order.indexOf('setMusicEnabled')).toBeLessThan(order.indexOf('unlock'));

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 2. End-to-end suspended->running consecutive ] press (0.36 -> 0.56 -> 0.78) plays 0.78 preview without throttle steal
    {
      let resolveP1!: () => void;
      const recordedGainPeaks: number[] = [];
      const makeParam = (init: number) => ({
        value: init,
        setValueAtTime(v: number) {
          this.value = v;
        },
        linearRampToValueAtTime(v: number) {
          this.value = v;
          if (v > 0.001 && v < 0.2) {
            recordedGainPeaks.push(v);
          }
        },
        exponentialRampToValueAtTime(v: number) {
          this.value = v;
        },
        cancelScheduledValues() {},
      });
      const asyncCtx: AudioContextLike = {
        state: 'suspended',
        currentTime: 2.0,
        sampleRate: 48000,
        destination: { connect: (d) => d, disconnect: () => {} },
        resume: () =>
          new Promise<void>((res) => {
            resolveP1 = res;
          }),
        close: async () => {
          (asyncCtx as { state: string }).state = 'closed';
        },
        createOscillator: () => ({
          type: 'sine' as OscillatorType,
          frequency: makeParam(440),
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createGain: () => ({ gain: makeParam(1), connect: (d) => d, disconnect: () => {} }),
        createBiquadFilter: () => ({
          type: 'lowpass' as BiquadFilterType,
          frequency: makeParam(350),
          Q: makeParam(1),
          connect: (d) => d,
          disconnect: () => {},
        }),
        createBuffer: (_c, len, sr) => ({
          length: len,
          sampleRate: sr,
          duration: len / sr,
          getChannelData: () => new Float32Array(len),
        }),
        createBufferSource: () => ({
          buffer: null,
          loop: false,
          onended: null,
          connect: (d) => d,
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        }),
        createDynamicsCompressor: () => ({
          threshold: makeParam(-24),
          knee: makeParam(30),
          ratio: makeParam(12),
          attack: makeParam(0.003),
          release: makeParam(0.25),
          connect: (d) => d,
          disconnect: () => {},
        }),
      };

      const { s, env: browser } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: true,
          musicVolume: 0.36,
          spatialPanEnabled: true,
        }),
      });
      const liveEngine = new ProceduralSoundEngine({ contextFactory: () => asyncCtx });
      liveEngine.setMusicVolume(0.36);
      (s as unknown as { soundEngine: ProceduralSoundEngine }).soundEngine = liveEngine;

      // Press #1: ] -> 0.56 while suspended (latched)
      s.keysByCode.get(221)!.emit('down');
      expect(liveEngine.getTelemetry().playedCount).toBe(0);

      // Browser flips running before P1.then(), user presses ] -> 0.78
      (asyncCtx as { state: string }).state = 'running';
      s.keysByCode.get(221)!.emit('down');
      resolveP1();
      await Promise.resolve();
      await Promise.resolve();

      expect(liveEngine.getTelemetry().playedCount).toBe(1);
      expect(recordedGainPeaks[0]).toBeCloseTo(0.076 * (0.25 + 0.75 * 0.78), 4);

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }

    // 3. Touch AUDIO_PILL tap (wasTouch: true pointerdown -> pointerup) mutes without unlock() and unmutes with unlock() + preview
    {
      const { s, env: browser } = createScene();
      const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
      const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');
      const inputEmitter = (
        s as unknown as { input: { emit(ev: string, ...args: unknown[]): void } }
      ).input;

      const touchTap = (id: number): void => {
        const ptr = {
          id,
          x: 400,
          y: 930,
          button: 0,
          wasTouch: true,
          rightButtonDown: () => false,
          leftButtonDown: () => true,
        };
        inputEmitter.emit('pointerdown', ptr);
        inputEmitter.emit('pointerup', ptr);
      };

      touchTap(10); // Mute via touch tap -> MUST NOT call unlock() or preview
      expect(s.audioMuted).toBe(true);
      expect(unlockSpy).not.toHaveBeenCalled();
      expect(previewSpy).not.toHaveBeenCalled();

      touchTap(11); // Unmute via touch tap -> unlocks once & plays 'master' preview
      expect(s.audioMuted).toBe(false);
      expect(unlockSpy).toHaveBeenCalledTimes(1);
      expect(previewSpy).toHaveBeenCalledWith('master');

      s.events.emit('shutdown');
      activeScene = null;
      browser.cleanup();
      env = null;
    }
  });

  it('[M5.8] renders dual-state AUDIO_PILL visual cue for BGM-muted/0%, keeps master-muted & all-active unchanged, and syncs across hotkeys & cross-tab storage', () => {
    const { s, env: browser } = createScene();
    const keyM = s.keysByCode.get(77)!;
    const keyN = s.keysByCode.get(78)!;
    const keyVolDown = s.keysByCode.get(219)!;
    const keyVolUp = s.keysByCode.get(221)!;

    // 1. Default state: both SFX & BGM active -> unchanged #9fb0c2 label, 0x6a7380 border, 0xf4efe6 inner/outer arcs, no amber dot
    s.syncAccessibilityIconPills();
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(0);
    expect((s.lastA11yPillsKey >> 4) & 1).toBe(0);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.2) < 1e-4 && l.color === 0x6a7380 && l.alpha === 1,
      ),
    ).toBe(true);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.5) < 1e-4 && l.color === 0xf4efe6 && Math.abs(l.alpha - 0.92) < 1e-4,
      ),
    ).toBe(true);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.4) < 1e-4 && l.color === 0xf4efe6 && Math.abs(l.alpha - 0.72) < 1e-4,
      ),
    ).toBe(true);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(false);
    expect(s.a11yPillsGfx.lineStyles.some((l) => l.color === 0x9c7440)).toBe(false);
    expect(s.a11yPillsGfx.lineStyles.some((l) => l.color === 0xf25c2a)).toBe(false);
    expect(s.a11yPillsGfx.fillCircleCalls).toBe(0);

    // Cache hit check: unchanged sync must NOT clear/redraw a11yPillsGfx
    const clearsBeforeNoop = s.a11yPillsGfx.clearCount;
    s.syncAccessibilityIconPills();
    expect(s.a11yPillsGfx.clearCount).toBe(clearsBeforeNoop);

    // 2. Press [N] -> SFX ON + BGM muted: immediate sync without renderHud()!
    keyN.emit('down');
    expect(s.audioMuted).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#f2a649');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(1);
    expect((s.lastA11yPillsKey >> 4) & 1).toBe(0);
    // Warm-amber border 0x9c7440 (width 1.2)
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.2) < 1e-4 && l.color === 0x9c7440 && l.alpha === 1,
      ),
    ).toBe(true);
    // Bright speaker body + inner arc (0xf4efe6, alpha 0.92)
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf4efe6 && f.alpha === 1)).toBe(true);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.5) < 1e-4 && l.color === 0xf4efe6 && Math.abs(l.alpha - 0.92) < 1e-4,
      ),
    ).toBe(true);
    // Dimmed outer arc (0x8490a3, alpha 0.38)
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.4) < 1e-4 && l.color === 0x8490a3 && Math.abs(l.alpha - 0.38) < 1e-4,
      ),
    ).toBe(true);
    // Warm-amber low-poly status dot at top-right (390 + 42 - 5.5 = 426.5, 917 + 5.5 = 922.5), radius 2.2, zero fillCircle
    expect(s.a11yPillsGfx.fillCircleCalls).toBe(0);
    const dotTris = s.a11yPillsGfx.fillTriangles.filter(
      (t) => t.color === 0xf2a649 && Math.abs(t.alpha - 0.96) < 1e-4,
    );
    expect(dotTris.length).toBeGreaterThanOrEqual(4);
    for (const tri of dotTris) {
      expect(Math.hypot(tri.x1 - 426.5, tri.y1 - 922.5)).toBeCloseTo(2.2, 2);
      expect(Math.hypot(tri.x2 - 426.5, tri.y2 - 922.5)).toBeCloseTo(2.2, 2);
      expect(Math.hypot(tri.x3 - 426.5, tri.y3 - 922.5)).toBeCloseTo(2.2, 2);
    }
    expect(s.a11yPillsGfx.lineStyles.some((l) => l.color === 0xf25c2a)).toBe(false);

    // 3. Press [M] while BGM is muted -> master-muted takes precedence (unchanged crimson slash + #8490a3, NO amber dot/border)
    keyM.emit('down');
    expect(s.audioMuted).toBe(true);
    expect(s.audioKeyLabel.style.color).toBe('#8490a3');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(0);
    expect((s.lastA11yPillsKey >> 4) & 1).toBe(1);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.8) < 1e-4 && l.color === 0xf25c2a && Math.abs(l.alpha - 0.95) < 1e-4,
      ),
    ).toBe(true);
    expect(
      s.a11yPillsGfx.lineStyles.some(
        (l) => Math.abs(l.width - 1.2) < 1e-4 && l.color === 0x606c80 && l.alpha === 1,
      ),
    ).toBe(true);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(false);
    expect(s.a11yPillsGfx.lineStyles.some((l) => l.color === 0x9c7440)).toBe(false);

    // 4. Unmute master [M] while BGM is still muted -> immediately reveals warm-amber BGM-muted cue again
    keyM.emit('down');
    expect(s.audioMuted).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#f2a649');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(1);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);

    // 5. Re-enable BGM via [N], then step BGM volume down to 0% via '[' -> 0% volume ALSO triggers bgmMutedOnly cue!
    keyN.emit('down');
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(0);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(false);

    keyVolDown.emit('down'); // 36% -> 18%
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(0);

    keyVolDown.emit('down'); // 18% -> 0%
    expect(s.soundEngine.getMusicVolume()).toBe(0);
    expect(s.audioKeyLabel.style.color).toBe('#f2a649');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(1);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);

    // Stepping ']' back up 0% -> 18% clears bgmMutedOnly cue immediately
    keyVolUp.emit('down');
    expect(s.soundEngine.getMusicVolume()).toBeCloseTo(0.18, 5);
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(0);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(false);

    // 6. Cross-tab storage sync updates BOTH audioKeyLabel color and a11yPillsGfx immediately with 0 writes
    const writesBefore = browser.setCalls.length;
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: false,
        musicVolume: 0.56,
        spatialPanEnabled: true,
      }),
    );
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(s.audioKeyLabel.style.color).toBe('#f2a649');
    expect((s.lastA11yPillsKey >> 6) & 1).toBe(1);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);
    expect(browser.setCalls.length).toBe(writesBefore);

    // Guard check: applyAudioPreferences(prefs, true) does not throw if audioKeyLabel or a11yPillsGfx is missing
    const savedGfx = s.a11yPillsGfx;
    const savedLabel = s.audioKeyLabel;
    (s as unknown as { a11yPillsGfx?: StubGraphicsLike }).a11yPillsGfx = undefined;
    (s as unknown as { audioKeyLabel?: StubTextLike }).audioKeyLabel = undefined;
    expect(() =>
      s.applyAudioPreferences(
        { muted: false, musicEnabled: true, musicVolume: 0.36, spatialPanEnabled: true },
        true,
      ),
    ).not.toThrow();
    s.a11yPillsGfx = savedGfx;
    s.audioKeyLabel = savedLabel;
  });

  it('[M5.8] right-clicking AUDIO_PILL toggles BGM mute across combat/upgrade/armory/victory/defeat without unlock/aim/cool/modal side-effects and ignores touch', () => {
    const { s, env: browser } = createScene();
    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
    const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');

    const makeRightClickDown = (id: number, x = 400, y = 930) => ({
      id,
      x,
      y,
      button: 2,
      isDown: true,
      wasTouch: false,
      rightButtonDown: () => true,
      leftButtonDown: () => false,
    });
    const makeRightClickUp = (id: number, x = 400, y = 930) => ({
      id,
      x,
      y,
      button: 2,
      isDown: false,
      wasTouch: false,
      rightButtonDown: () => false,
      leftButtonDown: () => false,
    });

    // 1. Combat right-click on AUDIO_PILL mutes BGM without unlock(), preview, aim snap, or pointerDownRight
    s.sim.phase = 'combat';
    s.aimX = 123;
    s.aimY = 456;
    s.leftClickBuffered = true;
    s.input.emit('pointerdown', makeRightClickDown(21));

    expect(s.audioMuted).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.audioKeyLabel.style.color).toBe('#f2a649');
    expect(s.a11yToastLabel.text).toBe('音乐 静音');
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(s.aimX).toBe(123);
    expect(s.aimY).toBe(456);
    expect(s.pillPointerCaptured).toBe(true);
    expect(s.pointerDownRight).toBe(false);
    expect(s.leftClickBuffered).toBe(false);
    expect(JSON.parse(browser.entries.get(AUDIO_PREFS_STORAGE_KEY)!)).toMatchObject({
      muted: false,
      musicEnabled: false,
    });

    // Dragging while right button is held on captured AUDIO_PILL must NOT snap aim or trigger right-click cooling
    s.input.emit('pointermove', {
      id: 21,
      x: 260,
      y: 420,
      isDown: true,
      wasTouch: false,
      rightButtonDown: () => true,
      leftButtonDown: () => false,
    });
    expect(s.aimX).toBe(123);
    expect(s.aimY).toBe(456);
    expect(s.pointerDownRight).toBe(false);

    // Releasing right button cleanly clears pillPointerCaptured without leaving pointerDownRight stuck
    s.input.emit('pointerup', makeRightClickUp(21, 260, 420));
    expect(s.pillPointerCaptured).toBe(false);
    expect(s.pointerDownRight).toBe(false);

    // Normal hover mouse move resumes aiming cleanly after release
    s.input.emit('pointermove', {
      id: 21,
      x: 240,
      y: 500,
      isDown: false,
      wasTouch: false,
      rightButtonDown: () => false,
      leftButtonDown: () => false,
    });
    expect(s.aimX).toBe(240);
    expect(s.aimY).toBe(500);

    // 2. Second right-click on AUDIO_PILL unmutes BGM -> calls unlock() + playMixPreviewCue('music', 0.36)
    s.aimX = 240;
    s.aimY = 500;
    s.input.emit('pointerdown', makeRightClickDown(22));
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.audioKeyLabel.style.color).toBe('#9fb0c2');
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', DEFAULT_MUSIC_VOLUME);
    expect(s.aimX).toBe(240);
    expect(s.aimY).toBe(500);
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointerup', makeRightClickUp(22));
    expect(s.pillPointerCaptured).toBe(false);

    // 3. Right-click while master-muted toggles BGM state cleanly and NEVER calls unlock() or preview
    s.keysByCode.get(77)!.emit('down'); // mute master
    expect(s.audioMuted).toBe(true);
    unlockSpy.mockClear();
    previewSpy.mockClear();
    s.input.emit('pointerdown', makeRightClickDown(23)); // BGM off while master muted
    s.input.emit('pointerup', makeRightClickUp(23));
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    s.input.emit('pointerdown', makeRightClickDown(24)); // BGM on while master muted
    s.input.emit('pointerup', makeRightClickUp(24));
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(s.audioKeyLabel.style.color).toBe('#8490a3');
    s.keysByCode.get(77)!.emit('down'); // restore master unmuted

    // 4. Works across upgrade, armoryOpen, victory, and defeat without closing armory, picking cards, or restarting!
    // 4a. upgrade phase
    s.sim.phase = 'upgrade';
    s.upgradeInputLockMs = 0;
    s.aimX = 111;
    s.aimY = 222;
    s.input.emit('pointerdown', makeRightClickDown(25));
    s.input.emit('pointerup', makeRightClickUp(25));
    expect(s.sim.phase).toBe('upgrade');
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.aimX).toBe(111);
    expect(s.aimY).toBe(222);
    expect(s.pointerDownRight).toBe(false);

    // 4b. armoryOpen
    s.armoryOpen = true;
    s.armoryInputLockMs = 0;
    s.input.emit('pointerdown', makeRightClickDown(26));
    s.input.emit('pointerup', makeRightClickUp(26));
    expect(s.armoryOpen).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    s.armoryOpen = false;

    // 4c. victory & defeat settlement phases
    s.sim.phase = 'victory';
    s.endCooldownMs = 0;
    s.input.emit('pointerdown', makeRightClickDown(27));
    s.input.emit('pointerup', makeRightClickUp(27));
    expect(s.sim.phase).toBe('victory');
    expect(s.armoryOpen).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);

    s.sim.phase = 'defeat';
    s.endCooldownMs = 0;
    s.input.emit('pointerdown', makeRightClickDown(28));
    s.input.emit('pointerup', makeRightClickUp(28));
    expect(s.sim.phase).toBe('defeat');
    expect(s.armoryOpen).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);

    // 5. Right-clicking SHAKE_PILL (x=455) or FLASH_PILL (x=505) must NOT toggle BGM mute
    s.sim.phase = 'combat';
    s.input.emit('pointerdown', makeRightClickDown(29, 455, 930));
    s.input.emit('pointerup', makeRightClickUp(29, 455, 930));
    s.input.emit('pointerdown', makeRightClickDown(30, 505, 930));
    s.input.emit('pointerup', makeRightClickUp(30, 505, 930));
    expect(s.soundEngine.isMusicEnabled()).toBe(true);

    // 6. Touch pointer (wasTouch: true) NEVER triggers the right-click BGM toggle branch (even if button===2)
    s.input.emit('pointerdown', {
      id: 31,
      x: 400,
      y: 930,
      button: 2,
      isDown: true,
      wasTouch: true,
      rightButtonDown: () => true,
      leftButtonDown: () => false,
    });
    s.input.emit('pointerup', {
      id: 31,
      x: 400,
      y: 930,
      button: 2,
      isDown: false,
      wasTouch: true,
      rightButtonDown: () => false,
      leftButtonDown: () => false,
    });
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
  });

  it('[R5.12 Audit P1/P2] handles LMB+RMB/RMB+LMB/MMB chords on AUDIO_PILL cleanly, survives partial-init missing shake/flash labels, and hydrates cold-boot amber cue', () => {
    // 1. Cold-boot hydration with persisted musicEnabled: false -> immediate amber cue on frame 1
    {
      const { s: bootScene, env: bootEnv } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: false,
          musicVolume: 0.45,
          spatialPanEnabled: true,
        }),
      });
      expect(bootScene.audioKeyLabel.style.color).toBe('#f2a649');
      bootScene.syncAccessibilityIconPills();
      expect((bootScene.lastA11yPillsKey >> 6) & 1).toBe(1);
      expect(bootScene.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);
      bootScene.events.emit('shutdown');
      activeScene = null;
      bootEnv.cleanup();
      env = null;
    }

    // 2. Cold-boot hydration with persisted musicVolume: 0 -> immediate amber cue on frame 1
    {
      const { s: bootScene0, env: bootEnv0 } = createScene({
        [AUDIO_PREFS_STORAGE_KEY]: JSON.stringify({
          version: AUDIO_PREFS_SCHEMA_VERSION,
          muted: false,
          musicEnabled: true,
          musicVolume: 0,
          spatialPanEnabled: true,
        }),
      });
      expect(bootScene0.audioKeyLabel.style.color).toBe('#f2a649');
      bootScene0.syncAccessibilityIconPills();
      expect((bootScene0.lastA11yPillsKey >> 6) & 1).toBe(1);
      bootScene0.events.emit('shutdown');
      activeScene = null;
      bootEnv0.cleanup();
      env = null;
    }

    const { s } = createScene();
    s.sim.phase = 'combat';

    // 3. [Audit P1 Repro A + Finding #4] Hold LMB on highway -> chord RMB on AUDIO_PILL -> keeps live LMB aim/fire
    // without arming manual cool, and releasing LMB while still holding RMB cleanly clears pointerDownLeft without arming cool!
    s.input.emit('pointerdown', {
      id: 0,
      x: 270,
      y: 400,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.pointerDownLeft).toBe(true);

    s.input.emit('pointerdown', {
      id: 0,
      x: 400,
      y: 930,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.pointerDownLeft).toBe(true);
    expect(s.pointerDownRight).toBe(false);
    expect(s.pillPointerCaptured).toBe(false);

    // Release LMB first while RMB is still held -> pointerDownRight MUST stay false (no accidental cool!)
    s.input.emit('pointerup', {
      id: 0,
      x: 400,
      y: 930,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownLeft).toBe(false);
    expect(s.pointerDownRight).toBe(false);

    // Move while suppressed RMB is still held -> pointerDownRight MUST still stay false
    s.input.emit('pointermove', {
      id: 0,
      x: 280,
      y: 420,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(false);

    // Release RMB -> clears suppression; subsequent highway RMB cools normally
    s.input.emit('pointerup', {
      id: 0,
      x: 280,
      y: 420,
      button: 2,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(s.pillPointerCaptured).toBe(false);
    expect(s.pointerDownRight).toBe(false);

    // 4. [Audit P1 Repro B] Hold RMB on highway -> LMB (button=0) on AUDIO_PILL toggles master mute (NOT BGM mute),
    // and MMB (button=1) on AUDIO_PILL does NOT misroute to toggleMusicMute()!
    s.input.emit('pointerdown', {
      id: 1,
      x: 260,
      y: 420,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    const bgmBeforeChord = s.soundEngine.isMusicEnabled();

    // Middle-click (button=1) while RMB held -> must NOT toggle BGM or master mute
    s.input.emit('pointerdown', {
      id: 1,
      x: 400,
      y: 930,
      button: 1,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.soundEngine.isMusicEnabled()).toBe(bgmBeforeChord);
    expect(s.audioMuted).toBe(false);

    // Left-click (button=0) while RMB held -> toggles master mute [M], NOT BGM mute!
    s.input.emit('pointerdown', {
      id: 1,
      x: 400,
      y: 930,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.audioMuted).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(bgmBeforeChord);
    s.input.emit('pointerup', {
      id: 1,
      x: 400,
      y: 930,
      button: 0,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.keysByCode.get(77)!.emit('down'); // restore unmuted

    // 5. [Audit P2] Partial-init null safety: missing shakeKeyLabel / flashKeyLabel must NOT throw in syncAccessibilityKeyColors()
    const rawScene = s as unknown as {
      shakeKeyLabel?: StubTextLike;
      flashKeyLabel?: StubTextLike;
    };
    const savedShake = rawScene.shakeKeyLabel;
    const savedFlash = rawScene.flashKeyLabel;
    rawScene.shakeKeyLabel = undefined;
    rawScene.flashKeyLabel = undefined;
    expect(() => s.keysByCode.get(78)!.emit('down')).not.toThrow();
    expect(() => s.keysByCode.get(77)!.emit('down')).not.toThrow();
    expect(() =>
      s.applyAudioPreferences(
        { muted: false, musicEnabled: true, musicVolume: 0.36, spatialPanEnabled: true },
        true,
      ),
    ).not.toThrow();
    rawScene.shakeKeyLabel = savedShake;
    rawScene.flashKeyLabel = savedFlash;
  });

  it('[R5.13 Audit P1-1 & P1-2] clears suppressRightCoolUntilRelease across pointercancel/dropped-pointerup/highway-RMB, blocks RMB-pill+LMB-highway bypass, and never freezes pointerDownRight on RMB+LMB/MMB pill clicks', () => {
    const { s, env: browser } = createScene();
    s.sim.phase = 'combat';

    // 1A. Right-click AUDIO_PILL -> window pointercancel -> fresh highway RMB + 1px move MUST keep pointerDownRight = true!
    s.input.emit('pointerdown', {
      id: 0,
      x: 400,
      y: 930,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    browser.emitWindowEvent('pointercancel', { pointerType: 'mouse', pointerId: 0 });

    s.input.emit('pointerdown', {
      id: 0,
      x: 270,
      y: 400,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    s.input.emit('pointermove', {
      id: 0,
      x: 271,
      y: 400,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    expect(s.aimX).toBe(271);
    s.input.emit('pointerup', {
      id: 0,
      x: 271,
      y: 400,
      button: 2,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    // 1B. Dropped pointerup after AUDIO_PILL right-click -> fresh highway RMB MUST clear stale UI capture & suppression!
    s.input.emit('pointerdown', {
      id: 10,
      x: 400,
      y: 930,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pillPointerCaptured).toBe(true);
    // No pointerup! Fresh RMB directly on highway:
    s.input.emit('pointerdown', {
      id: 10,
      x: 260,
      y: 410,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pillPointerCaptured).toBe(false);
    expect(s.pointerDownRight).toBe(true);
    s.input.emit('pointermove', {
      id: 10,
      x: 265,
      y: 415,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    expect(s.aimX).toBe(265);
    expect(s.aimY).toBe(415);
    s.input.emit('pointerup', {
      id: 10,
      x: 265,
      y: 415,
      button: 2,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    // 1C. Hold RMB on AUDIO_PILL -> drag to highway -> chord LMB (button=0) MUST NOT bypass suppressRightCoolUntilRelease!
    s.aimX = 150;
    s.aimY = 300;
    s.input.emit('pointerdown', {
      id: 11,
      x: 400,
      y: 930,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointerdown', {
      id: 11,
      x: 270,
      y: 400,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointerup', {
      id: 11,
      x: 270,
      y: 400,
      button: 2,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    // 2. [P1-2] Hold RMB on highway -> LMB on AUDIO_PILL (or MMB on bottom bar) -> release RMB while LMB/MMB still held
    //    MUST NOT leave pointerDownRight stuck true!
    s.input.emit('pointerdown', {
      id: 12,
      x: 260,
      y: 420,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);

    // Chord LMB on AUDIO_PILL while RMB held
    s.input.emit('pointerdown', {
      id: 12,
      x: 400,
      y: 930,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.audioMuted).toBe(true);
    // Active highway RMB cooling stays live while RMB remains held (aligned with Commit M3 chorded LMB+RMB),
    // and MUST immediately clear to false when RMB is released while LMB stays held below (zero stuck cooling).
    expect(s.pointerDownRight).toBe(true);

    // Release RMB while LMB stays held & move mouse -> pointerDownRight MUST stay false!
    s.input.emit('pointermove', {
      id: 12,
      x: 280,
      y: 420,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointerup', {
      id: 12,
      x: 280,
      y: 420,
      button: 0,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    s.keysByCode.get(77)!.emit('down'); // restore unmuted

    // Same check for MMB (button=1) on bottom bar while RMB held
    s.input.emit('pointerdown', {
      id: 13,
      x: 260,
      y: 420,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(true);
    s.input.emit('pointerdown', {
      id: 13,
      x: 400,
      y: 930,
      button: 1,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => true,
    });
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointermove', {
      id: 13,
      x: 290,
      y: 420,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(s.pointerDownRight).toBe(false);
    s.input.emit('pointerup', {
      id: 13,
      x: 290,
      y: 420,
      button: 1,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
  });

  it('[M5.10] hovering AUDIO_PILL on desktop displays exact shortcut hint for all 3 audio states at y=894, depth=66, rgba bg and updates live across phases & cross-tab sync', () => {
    const { scene, s, env: browser } = createScene();
    const hint = s.audioPillHoverHintLabel;
    expect(hint).toBeDefined();
    expect(hint!.visible).toBe(false);
    expect(hint!.x).toBe(526);
    expect(hint!.y).toBe(894);
    expect(hint!.depth).toBe(66);
    expect(s.a11yToastLabel.depth).toBe(66);
    expect(hint!.style.backgroundColor).toBe('rgba(17, 22, 31, 0.9)');

    const emitHover = (
      x: number,
      y: number,
      overrides: Partial<{ isDown: boolean; wasTouch: boolean; leftDown: boolean; rightDown: boolean }> = {},
    ) => {
      const leftDown = overrides.leftDown ?? false;
      const rightDown = overrides.rightDown ?? false;
      s.input.emit('pointermove', {
        id: 1,
        x,
        y,
        isDown: overrides.isDown ?? (leftDown || rightDown),
        wasTouch: overrides.wasTouch ?? false,
        leftButtonDown: () => leftDown,
        rightButtonDown: () => rightDown,
      });
    };

    // 1. Both SFX + BGM active
    s.sim.phase = 'combat';
    emitHover(411, 933);
    expect(s.audioPillHovered).toBe(true);
    expect(hint!.visible).toBe(true);
    expect(hint!.text).toBe('左键 静音 · 右键 关音乐 · [ ] 音量 · \\ 声像');

    // 2. Cross-tab storage sync to BGM muted (musicEnabled: false) updates hint live with no extra pointer move
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: false,
        musicVolume: 0.56,
        spatialPanEnabled: true,
      }),
    );
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(hint!.visible).toBe(true);
    expect(hint!.text).toBe('左键 全静音 · 右键 开音乐 · [ ] 音量 · \\ 声像');

    // 3. Cross-tab storage sync to BGM 0% volume (musicEnabled: true, musicVolume: 0) also shows BGM-muted hint
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: true,
        musicVolume: 0,
        spatialPanEnabled: true,
      }),
    );
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(hint!.visible).toBe(true);
    expect(hint!.text).toBe('左键 全静音 · 右键 开音乐 · [ ] 音量 · \\ 声像');

    // 4. Cross-tab storage sync to master muted (muted: true) shows master-muted hint
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: true,
        musicEnabled: true,
        musicVolume: 0.36,
        spatialPanEnabled: true,
      }),
    );
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(hint!.visible).toBe(true);
    expect(hint!.text).toBe('左键 开音效 · 右键 切音乐 · [ ] 音量 · \\ 声像');

    // 5. Restoring both active returns to active hint
    browser.entries.set(
      AUDIO_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: AUDIO_PREFS_SCHEMA_VERSION,
        muted: false,
        musicEnabled: true,
        musicVolume: 0.36,
        spatialPanEnabled: true,
      }),
    );
    browser.emitWindowEvent('storage', { key: AUDIO_PREFS_STORAGE_KEY });
    expect(hint!.visible).toBe(true);
    expect(hint!.text).toBe('左键 静音 · 右键 关音乐 · [ ] 音量 · \\ 声像');

    // 6. Works across upgrade, armoryOpen, victory, and defeat phases (depth 66 stays above overlays 60..65)
    for (const phase of ['upgrade', 'victory', 'defeat'] as const) {
      s.armoryOpen = false;
      s.sim.phase = phase;
      emitHover(200, 400);
      expect(hint!.visible).toBe(false);
      emitHover(411, 933);
      expect(hint!.visible).toBe(true);
      expect(hint!.text).toBe('左键 静音 · 右键 关音乐 · [ ] 音量 · \\ 声像');
    }

    s.sim.phase = 'combat';
    s.armoryOpen = true;
    emitHover(200, 400);
    expect(hint!.visible).toBe(false);
    emitHover(411, 933);
    expect(hint!.visible).toBe(true);
    expect(hint!.depth).toBe(66);
    // Keep scene clean
    s.armoryOpen = false;
    scene.update(16, 16);
  });

  it('[M5.10] hides AUDIO_PILL hover hint on move-off, click/drag, gameout, window.blur, startNewRun, shutdown, and touch mode', () => {
    const { s, env: browser } = createScene();
    const hint = s.audioPillHoverHintLabel!;
    s.sim.phase = 'combat';

    const hoverPill = () => {
      s.input.emit('pointermove', {
        id: 2,
        x: 411,
        y: 933,
        isDown: false,
        wasTouch: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // Move off to highway / SHAKE_PILL / FLASH_PILL hides hint
    hoverPill();
    expect(hint.visible).toBe(true);
    s.input.emit('pointermove', {
      id: 2,
      x: 455,
      y: 933,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // Dragging over AUDIO_PILL (isDown: true) must NOT show hint
    hoverPill();
    expect(hint.visible).toBe(true);
    s.input.emit('pointermove', {
      id: 2,
      x: 411,
      y: 933,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // Clicking anywhere (pointerdown) dismisses hint immediately
    hoverPill();
    expect(hint.visible).toBe(true);
    s.input.emit('pointerdown', {
      id: 2,
      x: 270,
      y: 420,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);
    s.input.emit('pointerup', {
      id: 2,
      x: 270,
      y: 420,
      button: 0,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    // gameout hides hint
    hoverPill();
    expect(hint.visible).toBe(true);
    s.input.emit('gameout');
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // window.blur hides hint, and hovering while windowBlurred stays hidden
    hoverPill();
    expect(hint.visible).toBe(true);
    browser.emitWindowEvent('blur');
    expect(s.windowBlurred).toBe(true);
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);
    hoverPill();
    expect(hint.visible).toBe(false);
    browser.emitWindowEvent('focus');
    hoverPill();
    expect(hint.visible).toBe(true);

    // startNewRun hides hint
    s.startNewRun(999);
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // Touch move (wasTouch: true) hides hint and touchMode suppresses hover
    hoverPill();
    expect(hint.visible).toBe(true);
    s.input.emit('pointermove', {
      id: 3,
      x: 411,
      y: 933,
      isDown: false,
      wasTouch: true,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // Active touchMode keeps hint hidden even on mouse move within quiet window
    s.touchTracker.onPointerDown({ pointerId: 4, x: 200, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
    expect(s.touchTracker.isTouchModeActive()).toBe(true);
    hoverPill();
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);
    s.touchTracker.onPointerUp(4, 1001);

    // shutdown hides hint cleanly
    s.events.emit('shutdown');
    activeScene = null;
    browser.cleanup();
    env = null;
    const { s: s2 } = createScene();
    const hint2 = s2.audioPillHoverHintLabel!;
    s2.input.emit('pointermove', {
      id: 5,
      x: 411,
      y: 933,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });
    expect(hint2.visible).toBe(true);
    s2.events.emit('shutdown');
    activeScene = null;
    expect(s2.audioPillHovered).toBe(false);
    expect(hint2.visible).toBe(false);
  });

  it('[M5.10] suppresses hover hint with zero overlap whenever a11yToastLabel is active (combat/upgrade/armory/settlement) and restores updated hint on toast expiry + stays null-safe', () => {
    const { scene, s } = createScene();
    const hint = s.audioPillHoverHintLabel!;
    const keyM = s.keysByCode.get(77)!;
    const keyN = s.keysByCode.get(78)!;
    const keyVolDown = s.keysByCode.get(219)!;

    const hoverPill = () => {
      s.input.emit('pointermove', {
        id: 6,
        x: 411,
        y: 933,
        isDown: false,
        wasTouch: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    };

    // 1. Combat: hover AUDIO_PILL -> press [N] -> toast visible & hover hint immediately hidden (zero overlap)
    s.sim.phase = 'combat';
    hoverPill();
    expect(hint.visible).toBe(true);
    keyN.emit('down');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastMs).toBeGreaterThan(0);
    expect(hint.visible).toBe(false);

    // Re-hovering while toast is still active MUST keep hint hidden
    hoverPill();
    expect(hint.visible).toBe(false);

    // Advance update() until toast expires -> toast hides and parked hover hint returns with BGM-muted copy!
    for (let i = 0; i < 25; i += 1) {
      scene.update(i * 50, 50);
    }
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(hint.visible).toBe(true);
    expect(hint.text).toBe('左键 全静音 · 右键 开音乐 · [ ] 音量 · \\ 声像');

    // 2. Armory open (toast at y=894 matching hint y=894 for zero vertical jitter): press [M] -> zero overlap, then expiry restores master-muted hint!
    s.armoryOpen = true;
    hoverPill();
    expect(hint.visible).toBe(true);
    keyM.emit('down');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(s.a11yToastLabel.y).toBe(894);
    expect(hint.y).toBe(894);
    expect(hint.visible).toBe(false);

    for (let i = 0; i < 25; i += 1) {
      scene.update(2000 + i * 50, 50);
    }
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(hint.visible).toBe(true);
    expect(hint.text).toBe('左键 开音效 · 右键 切音乐 · [ ] 音量 · \\ 声像');
    s.armoryOpen = false;

    // 3. Upgrade phase: toast suppresses hover hint and expiry restores updated hint
    s.sim.phase = 'upgrade';
    hoverPill();
    expect(hint.visible).toBe(true);
    keyVolDown.emit('down');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(hint.visible).toBe(false);
    for (let i = 0; i < 25; i += 1) {
      scene.update(4000 + i * 50, 50);
    }
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(hint.visible).toBe(true);

    // 4. Settlement (victory) phase (including steady post-roll settlement cache): toast suppresses hover hint and expiry restores updated hint
    s.sim.phase = 'victory';
    (s as unknown as { settlementRollMs: number }).settlementRollMs = 10_000;
    hoverPill();
    expect(hint.visible).toBe(true);
    keyM.emit('down');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(hint.visible).toBe(false);
    for (let i = 0; i < 25; i += 1) {
      scene.update(6000 + i * 50, 50);
    }
    expect(s.a11yToastMs).toBe(0);
    expect(s.a11yToastLabel.visible).toBe(false);
    expect(hint.visible).toBe(true);
    expect(hint.text).toBe('左键 全静音 · 右键 开音乐 · [ ] 音量 · \\ 声像');

    // 4b. [M5.10 Review P2 #1] Upgrade keyboard focus (e.g. Tab on compact 4-card draft) dismisses & suppresses hover hint (zero overlap with y=815..902 detail panel)
    const keyTab = s.keysByCode.get(9)!;
    const simUpgrade = s.sim as unknown as {
      phase: string;
      upgradeChoices: Array<{ id: string }>;
    };
    simUpgrade.phase = 'upgrade';
    simUpgrade.upgradeChoices = [{ id: 'c0' }, { id: 'c1' }, { id: 'c2' }, { id: 'c3' }];
    hoverPill();
    expect(s.audioPillHovered).toBe(true);
    expect(hint.visible).toBe(true);
    keyTab.emit('down');
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);
    // Defense-in-depth: while keyboardFocusedUpgradeIndex >= 0, syncAudioPillHoverHint keeps hint hidden
    s.audioPillHovered = true;
    s.syncAudioPillHoverHint();
    expect(hint.visible).toBe(false);
    // Re-hovering AUDIO_PILL with mouse clears keyboard focus and immediately restores hint (no 1-move desync!)
    hoverPill();
    expect((s as unknown as { keyboardFocusedUpgradeIndex: number }).keyboardFocusedUpgradeIndex).toBe(-1);
    expect(s.audioPillHovered).toBe(true);
    expect(hint.visible).toBe(true);

    // 4c. [M5.10 Review P2 #2] Phaser pointercancel and window pointercancel both dismiss hover hint when idle (!isDown)
    s.sim.phase = 'combat';
    hoverPill();
    expect(s.audioPillHovered).toBe(true);
    expect(hint.visible).toBe(true);
    s.input.emit('pointercancel', { id: 6, wasTouch: false });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    hoverPill();
    expect(s.audioPillHovered).toBe(true);
    expect(hint.visible).toBe(true);
    env?.emitWindowEvent('pointercancel', { pointerId: 6, pointerType: 'mouse' });
    expect(s.audioPillHovered).toBe(false);
    expect(hint.visible).toBe(false);

    // 5. Null-safety when audioPillHoverHintLabel is undefined
    const savedHint = s.audioPillHoverHintLabel;
    s.audioPillHoverHintLabel = undefined;
    expect(() => hoverPill()).not.toThrow();
    expect(() => s.syncAudioPillHoverHint()).not.toThrow();
    expect(() => keyM.emit('down')).not.toThrow();
    expect(() => keyN.emit('down')).not.toThrow();
    expect(() => keyVolDown.emit('down')).not.toThrow();
    expect(() =>
      s.applyAudioPreferences(
        { muted: false, musicEnabled: true, musicVolume: 0.36, spatialPanEnabled: true },
        true,
      ),
    ).not.toThrow();
    expect(() => s.input.emit('gameout')).not.toThrow();
    expect(() => s.startNewRun(1234)).not.toThrow();
    s.audioPillHoverHintLabel = savedHint;

    // 6. [M5.10 Review P2 #3] shutdown hides hint AND clears audioPillHoverHintLabel reference to undefined (no destroyed Text retention)
    s.a11yToastMs = 0;
    s.a11yToastLabel.visible = false;
    hoverPill();
    expect(hint.visible).toBe(true);
    s.events.emit('shutdown');
    activeScene = null;
    expect(hint.visible).toBe(false);
    expect(s.audioPillHoverHintLabel).toBeUndefined();
    expect(() => s.syncAudioPillHoverHint()).not.toThrow();
  });

  it('[Red-Team Finding #4] desktop LMB+RMB chord on AUDIO_PILL keeps LMB aim & firing alive after RMB release, and bottom/top bar RMB clears stale UI capture', () => {
    const { s } = createScene();
    s.sim.phase = 'combat';

    // 1. Hold LMB on combat lane (pointerId=0 -> role='aim')
    s.input.emit('pointerdown', {
      id: 0,
      x: 220,
      y: 360,
      button: 0,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.pointerDownLeft).toBe(true);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.pillPointerCaptured).toBe(false);

    // 2. While holding LMB, move onto AUDIO_PILL and press RMB -> toggles BGM mute without overwriting live LMB aim pointer
    const wasMusicEnabled = s.soundEngine.isMusicEnabled();
    s.input.emit('pointerdown', {
      id: 0,
      x: 411,
      y: 933,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => true,
    });
    expect(s.soundEngine.isMusicEnabled()).toBe(!wasMusicEnabled);
    expect(s.pointerDownRight).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.pillPointerCaptured).toBe(false);
    expect(s.pointerDownLeft).toBe(true);

    // 3. Release RMB while still holding LMB, then drag back into combat lane -> aim & firing remain 100% responsive!
    s.input.emit('pointerup', {
      id: 0,
      x: 411,
      y: 933,
      button: 2,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    s.input.emit('pointermove', {
      id: 0,
      x: 140,
      y: 320,
      isDown: true,
      wasTouch: false,
      leftButtonDown: () => true,
      rightButtonDown: () => false,
    });
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.pillPointerCaptured).toBe(false);
    expect(s.pointerDownLeft).toBe(true);
    expect(s.aimX).toBe(140);
    expect(s.aimY).toBe(320);

    // Release LMB cleanly
    s.input.emit('pointerup', {
      id: 0,
      x: 140,
      y: 320,
      button: 0,
      isDown: false,
      wasTouch: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    });

    // 4. Bottom-bar RMB and Top-HUD RMB (ly < 66) clear stale UI pointer capture & pillPointerCaptured
    for (const target of [
      { label: 'bottom bar', x: 100, y: 930 },
      { label: 'top HUD', x: 200, y: 30 },
    ] as const) {
      // First capture pointerId=7 on SHAKE_PILL (leaves ui capture + pillPointerCaptured=true)
      s.input.emit('pointerdown', {
        id: 7,
        x: 455,
        y: 933,
        button: 0,
        isDown: true,
        wasTouch: false,
        leftButtonDown: () => true,
        rightButtonDown: () => false,
      });
      expect(s.pillPointerCaptured, `${target.label} setup captured`).toBe(true);
      expect(s.touchTracker.isUiPointerCaptured(7), `${target.label} setup ui capture`).toBe(true);

      // Now press RMB on bottom bar / top HUD with same pointerId=7 -> engages cool-vent & releases stale UI capture
      s.input.emit('pointerdown', {
        id: 7,
        x: target.x,
        y: target.y,
        button: 2,
        isDown: true,
        wasTouch: false,
        leftButtonDown: () => false,
        rightButtonDown: () => true,
      });
      expect(s.pointerDownRight, `${target.label} engages RMB cool`).toBe(true);
      expect(s.pillPointerCaptured, `${target.label} clears pillPointerCaptured`).toBe(false);
      expect(s.touchTracker.isUiPointerCaptured(7), `${target.label} clears ui pointer capture`).toBe(false);

      s.input.emit('pointerup', {
        id: 7,
        x: target.x,
        y: target.y,
        button: 2,
        isDown: false,
        wasTouch: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      });
    }
  });
});
