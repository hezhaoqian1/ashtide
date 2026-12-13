import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_PREFS_STORAGE_KEY,
  DEFAULT_MUSIC_VOLUME,
  type AudioPreferences,
  type AudioStorageLike,
} from '../src/audio/index.ts';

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
  readonly fillStyles: ReadonlyArray<{ readonly color: number; readonly alpha: number }>;
  readonly lineStyles: ReadonlyArray<{
    readonly width: number;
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
    public readonly fillStyles: Array<{ readonly color: number; readonly alpha: number }> = [];
    public readonly lineStyles: Array<{
      readonly width: number;
      readonly color: number;
      readonly alpha: number;
    }> = [];

    public clear(): this {
      this.clearCount += 1;
      this.fillStyles.length = 0;
      this.lineStyles.length = 0;
      return this;
    }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public fillStyle(color = 0, alpha = 1): this {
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
      text: (
        x: number,
        y: number,
        text: string,
        style?: { color?: string; backgroundColor?: string },
      ) => new StubText(x, y, text, style),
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

interface SceneInternals {
  audioMuted: boolean;
  musicEnabled: boolean;
  musicVolume: number;
  armoryOpen: boolean;
  armoryInputLockMs: number;
  upgradeInputLockMs: number;
  endCooldownMs: number;
  pillPointerCaptured: boolean;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  aimX: number;
  aimY: number;
  touchA11yPillDownPointerId: number | null;
  touchA11yPillDownIndex: 0 | 1 | 2 | null;
  touchA11yPillDownMs: number;
  touchA11yPillLongPressTriggered: boolean;
  a11yToastLabel: StubTextLike;
  a11yPillsGfx: StubGraphicsLike;
  lastA11yPillsKey: number;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  sim: {
    phase: string;
    upgradeChoices: ReadonlyArray<{ readonly id: string; readonly kind?: string }>;
  };
  events: { emit(event: string, ...args: unknown[]): void };
  input: { emit(event: string, ...args: unknown[]): void };
  touchTracker: {
    isAimPointerActive(): boolean;
    isTouchModeActive(): boolean;
    isPointerSuppressed(pointerId: number): boolean;
    beginModalSession(nowMs?: number): void;
  };
  soundEngine: {
    getSettings(): { readonly masterVolume: number; readonly muted: boolean };
    isMusicEnabled(): boolean;
    getMusicVolume(): number;
    playMixPreviewCue(kind: string, level?: number): boolean;
    unlock(): void;
  };
}

interface MockBrowserEnv {
  readonly entries: Map<string, string>;
  emitWindowEvent(event: string, payload?: unknown): void;
  cleanup(): void;
}

function createMockBrowserEnv(initialEntries?: Record<string, string>): MockBrowserEnv {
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
    location: { search: '' },
    localStorage: storage,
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
    entries,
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

// Center logical coordinates of the three bottom-bar accessibility pills:
// AUDIO_PILL = { x: 390, y: 917, w: 42, h: 32 } -> center (411, 933)
// SHAKE_PILL = { x: 439, y: 917, w: 42, h: 32 } -> center (460, 933)
// FLASH_PILL = { x: 488, y: 917, w: 42, h: 32 } -> center (509, 933)
const AUDIO_PILL_X = 411;
const AUDIO_PILL_Y = 933;
const SHAKE_PILL_X = 460;
const FLASH_PILL_X = 509;
const BGM_MUTED_ONLY_KEY_BIT = 1 << 6;

describe('M5.15 Touch Long-Press on AUDIO_PILL (>= 420ms) for Independent BGM Mute Toggle', () => {
  let env: MockBrowserEnv | null = null;
  let activeScene: AshtideScene | null = null;
  let clockMs = 1000;

  beforeEach(() => {
    env = null;
    activeScene = null;
    clockMs = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
  });

  afterEach(() => {
    if (activeScene) {
      (activeScene as unknown as SceneInternals).events.emit('shutdown');
      activeScene = null;
    }
    env?.cleanup();
    env = null;
    vi.restoreAllMocks();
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

  function readPersistedAudioPrefs(browser: MockBrowserEnv): AudioPreferences | null {
    const raw = browser.entries.get(AUDIO_PREFS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AudioPreferences) : null;
  }

  it('quick tap (< 420ms) on AUDIO_PILL still toggles master mute while leaving musicEnabled untouched', () => {
    const { scene, s, env: browser } = createScene();
    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
    const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');

    // Quick tap #1: hold 419ms (strictly < 420ms) -> toggles master mute ON without unlocking
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(1, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    expect(s.touchA11yPillDownPointerId).toBe(1);
    expect(s.touchA11yPillDownIndex).toBe(0);
    expect(s.touchA11yPillDownMs).toBe(1000);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);

    clockMs = 1419;
    scene.update(clockMs, 16);
    expect(s.audioMuted).toBe(false);
    expect(s.musicEnabled).toBe(true);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);

    s.input.emit('pointerup', makeTouchPointer(1, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(true);
    expect(s.musicEnabled).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(readPersistedAudioPrefs(browser)).toMatchObject({ muted: true, musicEnabled: true });
    expect(s.touchA11yPillDownPointerId).toBeNull();
    expect(s.touchA11yPillDownMs).toBe(0);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);

    // Quick tap #2: hold 120ms -> unmutes master audio, still leaves musicEnabled === true
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(2, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 2120;
    s.input.emit('pointerup', makeTouchPointer(2, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(false);
    expect(s.musicEnabled).toBe(true);
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenCalledWith('master');
    expect(readPersistedAudioPrefs(browser)).toMatchObject({ muted: false, musicEnabled: true });
  });

  it('long-pressing AUDIO_PILL >= 420ms fires independent BGM mute toggle during update(), updates amber dual-state pill + storage, and pointerup does not toggle master mute', () => {
    const { scene, s, env: browser } = createScene();
    const unlockSpy = vi.spyOn(s.soundEngine, 'unlock');
    const previewSpy = vi.spyOn(s.soundEngine, 'playMixPreviewCue');

    // Start Finger #1 aiming on highway to also verify multi-touch non-interference
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(10, 260, 420, true));
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    const savedAimX = s.aimX;
    const savedAimY = s.aimY;

    // Finger #2 presses and holds AUDIO_PILL (run initial frame so lastA11yPillsKey initializes from -1)
    clockMs = 1100;
    scene.update(clockMs, 16);
    unlockSpy.mockClear();
    previewSpy.mockClear();
    s.input.emit('pointerdown', makeTouchPointer(11, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    expect(s.touchA11yPillDownPointerId).toBe(11);
    expect(s.touchA11yPillDownMs).toBe(1100);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);
    expect(s.lastA11yPillsKey).toBeGreaterThanOrEqual(0);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(0);

    // 419ms elapsed -> must not fire yet
    clockMs = 1519;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);

    // 420ms elapsed -> fires independent BGM mute toggle!
    clockMs = 1520;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillLongPressTriggered).toBe(true);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(BGM_MUTED_ONLY_KEY_BIT);
    expect(s.a11yPillsGfx.fillStyles.some((f) => f.color === 0xf2a649)).toBe(true);
    expect(s.a11yPillsGfx.lineStyles.some((l) => l.color === 0x9c7440)).toBe(true);
    expect(s.a11yToastLabel.text).toBe('音乐 静音');
    expect(s.a11yToastLabel.visible).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(readPersistedAudioPrefs(browser)).toMatchObject({
      muted: false,
      musicEnabled: false,
    });

    // Continued holding across extra update ticks must NOT re-toggle BGM
    clockMs = 2200;
    scene.update(clockMs, 16);
    clockMs = 2800;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(s.audioMuted).toBe(false);

    // Lifting Finger #2 after long-press must NOT toggle master mute or break Finger #1 aim
    clockMs = 2900;
    s.input.emit('pointerup', makeTouchPointer(11, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(false);
    expect(s.musicEnabled).toBe(false);
    expect(s.touchA11yPillDownPointerId).toBeNull();
    expect(s.touchA11yPillDownIndex).toBeNull();
    expect(s.touchA11yPillDownMs).toBe(0);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);
    expect(s.touchTracker.isAimPointerActive()).toBe(true);
    expect(s.aimX).toBe(savedAimX);
    expect(s.aimY).toBe(savedAimY);

    // Release Finger #1 aim cleanly
    s.input.emit('pointerup', makeTouchPointer(10, 260, 420, false));

    // Second long-press (>= 420ms) unmutes BGM, unlocks + plays 'music' preview cue, clears amber pill bit
    unlockSpy.mockClear();
    previewSpy.mockClear();
    clockMs = 3500;
    s.input.emit('pointerdown', makeTouchPointer(12, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 3920;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(0);
    expect(unlockSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenCalledTimes(1);
    expect(previewSpy).toHaveBeenLastCalledWith('music', DEFAULT_MUSIC_VOLUME);
    expect(readPersistedAudioPrefs(browser)).toMatchObject({
      muted: false,
      musicEnabled: true,
    });

    // Finger lift must NOT toggle master mute
    clockMs = 4000;
    s.input.emit('pointerup', makeTouchPointer(12, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(false);
    expect(s.musicEnabled).toBe(true);
    expect(s.pillPointerCaptured).toBe(false);

    // Master-muted parity: quick-tap to mute master, then long-press AUDIO_PILL toggles BGM state
    // silently (NEVER unlocks or plays preview cue) while preserving master-muted pill precedence
    clockMs = 4200;
    s.input.emit('pointerdown', makeTouchPointer(13, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 4280;
    s.input.emit('pointerup', makeTouchPointer(13, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(true);
    unlockSpy.mockClear();
    previewSpy.mockClear();

    clockMs = 4400;
    s.input.emit('pointerdown', makeTouchPointer(14, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 4820;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeTouchPointer(14, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(true);
    expect(s.musicEnabled).toBe(false);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(0);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(readPersistedAudioPrefs(browser)).toMatchObject({ muted: true, musicEnabled: false });

    clockMs = 5000;
    s.input.emit('pointerdown', makeTouchPointer(15, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 5420;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeTouchPointer(15, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.audioMuted).toBe(true);
    expect(s.musicEnabled).toBe(true);
    expect(unlockSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it('works across Combat, Upgrade, Armory overlay (armoryOpen = true, sim paused), Victory, and Defeat without modal side effects', () => {
    const { scene, s, env: browser } = createScene();

    const holdAndVerify = (
      pointerId: number,
      expectedMusicEnabled: boolean,
      label: string,
    ): void => {
      clockMs += 200;
      s.input.emit('pointerdown', makeTouchPointer(pointerId, AUDIO_PILL_X, AUDIO_PILL_Y, true));
      clockMs += 420;
      scene.update(clockMs, 16);
      expect(s.musicEnabled, `${label}: musicEnabled toggled during update`).toBe(
        expectedMusicEnabled,
      );
      expect(s.soundEngine.isMusicEnabled(), `${label}: soundEngine synced`).toBe(
        expectedMusicEnabled,
      );
      expect(s.audioMuted, `${label}: master audioMuted untouched`).toBe(false);
      expect(readPersistedAudioPrefs(browser), `${label}: persisted`).toMatchObject({
        muted: false,
        musicEnabled: expectedMusicEnabled,
      });
      clockMs += 50;
      s.input.emit('pointerup', makeTouchPointer(pointerId, AUDIO_PILL_X, AUDIO_PILL_Y, false));
      expect(s.audioMuted, `${label}: pointerup does not toggle master mute`).toBe(false);
    };

    // 1. Combat
    s.sim.phase = 'combat';
    holdAndVerify(21, false, 'combat');
    expect(s.sim.phase).toBe('combat');

    // 2. Upgrade phase
    s.sim.phase = 'upgrade';
    s.upgradeInputLockMs = 0;
    holdAndVerify(22, true, 'upgrade');
    expect(s.sim.phase).toBe('upgrade');

    // 3. Armory overlay (armoryOpen = true, sim paused early-return branch in update())
    s.sim.phase = 'combat';
    s.armoryOpen = true;
    s.armoryInputLockMs = 0;
    holdAndVerify(23, false, 'armory');
    expect(s.armoryOpen).toBe(true);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(BGM_MUTED_ONLY_KEY_BIT);
    expect(s.a11yToastLabel.y).toBe(894);
    s.armoryOpen = false;

    // 4. Victory settlement
    s.sim.phase = 'victory';
    s.endCooldownMs = 0;
    holdAndVerify(24, true, 'victory');
    expect(s.sim.phase).toBe('victory');
    expect(s.armoryOpen).toBe(false);

    // 5. Defeat settlement
    s.sim.phase = 'defeat';
    s.endCooldownMs = 0;
    holdAndVerify(25, false, 'defeat');
    expect(s.sim.phase).toBe('defeat');
    expect(s.armoryOpen).toBe(false);
  });

  it('slow-frame fallback: holding >= 420ms and releasing on pointerup without an intervening update() tick still toggles BGM mute and NOT master mute', () => {
    const { s, env: browser } = createScene();

    // Hold 420ms -> pointerup with ZERO update() calls -> toggles BGM off (NOT master mute)
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(31, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 1420;
    s.input.emit('pointerup', makeTouchPointer(31, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(false);
    expect(s.soundEngine.isMusicEnabled()).toBe(false);
    expect(s.audioMuted).toBe(false);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(BGM_MUTED_ONLY_KEY_BIT);
    expect(readPersistedAudioPrefs(browser)).toMatchObject({ muted: false, musicEnabled: false });

    // Second slow-frame hold (650ms) -> pointerup with ZERO update() calls -> toggles BGM back on
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(32, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 2650;
    s.input.emit('pointerup', makeTouchPointer(32, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.soundEngine.isMusicEnabled()).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.lastA11yPillsKey & BGM_MUTED_ONLY_KEY_BIT).toBe(0);

    // pointerupoutside after >= 420ms must NOT confirm BGM or master mute
    clockMs = 3000;
    s.input.emit('pointerdown', makeTouchPointer(33, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 3600;
    s.input.emit('pointerupoutside', makeTouchPointer(33, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
  });

  it('dragging finger off AUDIO_PILL or beyond tap threshold before 420ms cancels long-press cleanly (0 BGM toggle, 0 master mute)', () => {
    const { scene, s } = createScene();

    // Case A: Drag off AUDIO_PILL into inter-pill dead-zone / neighbor (> 14px rightward) before 420ms
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(41, 420, AUDIO_PILL_Y, true));
    clockMs = 1150;
    s.input.emit('pointermove', makeTouchPointer(41, 436, AUDIO_PILL_Y, true));
    expect(s.touchA11yPillDownPointerId).toBeNull();
    expect(s.touchA11yPillDownMs).toBe(0);

    // Even moving finger back onto AUDIO_PILL and holding past 420ms must NOT trigger
    clockMs = 1500;
    s.input.emit('pointermove', makeTouchPointer(41, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    scene.update(clockMs, 16);
    clockMs = 1600;
    s.input.emit('pointerup', makeTouchPointer(41, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);

    // Case B: Drag upward off AUDIO_PILL (above touch slop y < 909) before 420ms
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(42, AUDIO_PILL_X, 920, true));
    clockMs = 2200;
    s.input.emit('pointermove', makeTouchPointer(42, AUDIO_PILL_X, 900, true));
    clockMs = 2600;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeTouchPointer(42, AUDIO_PILL_X, 900, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);

    // Case C: Diagonal drag exceeding isTouchTapWithinThreshold (> 28px) even while remaining inside AUDIO_PILL touch rect
    clockMs = 3000;
    s.input.emit('pointerdown', makeTouchPointer(43, 390, 910, true));
    clockMs = 3180;
    s.input.emit('pointermove', makeTouchPointer(43, 425, 945, true));
    expect(s.touchA11yPillDownPointerId).toBeNull();
    clockMs = 3600;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeTouchPointer(43, 425, 945, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
  });

  it('pointercancel, window pointercancel, blur, and multi-pointer suppression cancel long-press cleanly without firing', () => {
    const { scene, s, env: browser } = createScene();

    // 1. Phaser pointercancel before 420ms
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(51, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 1200;
    s.input.emit('pointercancel', makeTouchPointer(51, AUDIO_PILL_X, AUDIO_PILL_Y, false, true));
    expect(s.touchA11yPillDownPointerId).toBeNull();
    expect(s.touchA11yPillDownMs).toBe(0);
    clockMs = 1700;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);

    // 2. Window pointercancel before 420ms
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(52, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 2200;
    browser.emitWindowEvent('pointercancel', { pointerId: 52, pointerType: 'touch' });
    expect(s.touchA11yPillDownPointerId).toBeNull();
    clockMs = 2700;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);

    // 3. Window blur before 420ms
    clockMs = 3000;
    s.input.emit('pointerdown', makeTouchPointer(53, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 3250;
    browser.emitWindowEvent('blur');
    expect(s.touchA11yPillDownPointerId).toBeNull();
    clockMs = 3800;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeTouchPointer(53, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);

    // 4. Multi-pointer / modal suppression (pointerId suppressed in touchTracker before 420ms)
    clockMs = 4000;
    s.input.emit('pointerdown', makeTouchPointer(54, AUDIO_PILL_X, AUDIO_PILL_Y, true));
    clockMs = 4150;
    s.touchTracker.beginModalSession(clockMs);
    expect(s.touchTracker.isPointerSuppressed(54)).toBe(true);
    clockMs = 4600;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillDownPointerId).toBeNull();
    s.input.emit('pointerup', makeTouchPointer(54, AUDIO_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
  });

  it('SHAKE_PILL (idx 1) and FLASH_PILL (idx 2) are completely unaffected by holding >= 420ms (never toggle BGM)', () => {
    const { scene, s } = createScene();
    const initialShake = s.accessibility.shakeIntensity;
    const initialFlash = s.accessibility.flashIntensity;

    // Hold SHAKE_PILL for 600ms -> NEVER toggles BGM; pointerup cycles shake accessibility normally
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(61, SHAKE_PILL_X, AUDIO_PILL_Y, true));
    expect(s.touchA11yPillDownIndex).toBe(1);
    expect(s.touchA11yPillDownMs).toBe(0);
    clockMs = 1600;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);
    s.input.emit('pointerup', makeTouchPointer(61, SHAKE_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.accessibility.shakeIntensity).not.toBe(initialShake);

    // Hold FLASH_PILL for 600ms -> NEVER toggles BGM; pointerup cycles flash accessibility normally
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(62, FLASH_PILL_X, AUDIO_PILL_Y, true));
    expect(s.touchA11yPillDownIndex).toBe(2);
    expect(s.touchA11yPillDownMs).toBe(0);
    clockMs = 2600;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillLongPressTriggered).toBe(false);
    s.input.emit('pointerup', makeTouchPointer(62, FLASH_PILL_X, AUDIO_PILL_Y, false));
    expect(s.musicEnabled).toBe(true);
    expect(s.audioMuted).toBe(false);
    expect(s.accessibility.flashIntensity).not.toBe(initialFlash);
  });

  it('desktop mouse LMB/RMB clicks on AUDIO_PILL remain 100% unaffected even when held >= 420ms', () => {
    const { scene, s } = createScene();

    // Desktop LMB press & hold >= 420ms -> immediately toggles master mute on pointerdown, NEVER toggles BGM
    clockMs = 1000;
    s.input.emit('pointerdown', makeMousePointer(71, AUDIO_PILL_X, AUDIO_PILL_Y, 0, true));
    expect(s.audioMuted).toBe(true);
    expect(s.musicEnabled).toBe(true);
    expect(s.touchA11yPillDownPointerId).toBeNull();
    clockMs = 1600;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeMousePointer(71, AUDIO_PILL_X, AUDIO_PILL_Y, 0, false));
    expect(s.audioMuted).toBe(true);
    expect(s.musicEnabled).toBe(true);

    // Unmute master via desktop LMB
    clockMs = 2000;
    s.input.emit('pointerdown', makeMousePointer(72, AUDIO_PILL_X, AUDIO_PILL_Y, 0, true));
    s.input.emit('pointerup', makeMousePointer(72, AUDIO_PILL_X, AUDIO_PILL_Y, 0, false));
    expect(s.audioMuted).toBe(false);
    expect(s.musicEnabled).toBe(true);

    // Desktop RMB press & hold >= 420ms -> immediately toggles BGM once on pointerdown, NEVER double-toggles
    clockMs = 3000;
    s.input.emit('pointerdown', makeMousePointer(73, AUDIO_PILL_X, AUDIO_PILL_Y, 2, true));
    expect(s.musicEnabled).toBe(false);
    expect(s.audioMuted).toBe(false);
    expect(s.touchA11yPillDownPointerId).toBeNull();
    clockMs = 3600;
    scene.update(clockMs, 16);
    s.input.emit('pointerup', makeMousePointer(73, AUDIO_PILL_X, AUDIO_PILL_Y, 2, false));
    expect(s.musicEnabled).toBe(false);
    expect(s.audioMuted).toBe(false);
  });
});
