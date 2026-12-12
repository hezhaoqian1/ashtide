import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioStorageLike } from '../src/audio/index.ts';

interface RecordedFillRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface StubGraphicsLike {
  depth: number;
  visible: boolean;
  destroyed: boolean;
  clearCount: number;
  fillPathCount: number;
  strokePathCount: number;
  fillCircleCount: number;
  strokeRectCount: number;
  readonly fillRects: RecordedFillRect[];
  clear(): StubGraphicsLike;
}

interface StubImageLike {
  x: number;
  y: number;
  depth: number;
  visible: boolean;
  textureKey: string;
  readonly setTextureCalls: string[];
}

interface StubTextLike {
  x: number;
  y: number;
  depth: number;
  text: string;
  visible: boolean;
  alpha: number;
}

const { MockSceneBase, trackerState } = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  const state = {
    generateTextureCalls: [] as Array<{ readonly key: string; readonly w: number; readonly h: number }>,
    createdImages: [] as Array<{
      x: number;
      y: number;
      depth: number;
      visible: boolean;
      textureKey: string;
      setTextureCalls: string[];
    }>,
    registeredTextures: new Set<string>(),
  };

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
    public depth = 0;
    public visible = true;
    public destroyed = false;
    public clearCount = 0;
    public fillPathCount = 0;
    public strokePathCount = 0;
    public fillCircleCount = 0;
    public strokeRectCount = 0;
    public readonly fillRects: RecordedFillRect[] = [];
    private currentFillColor = 0;
    private currentFillAlpha = 1;

    public clear(): this {
      this.clearCount += 1;
      this.fillRects.length = 0;
      this.fillPathCount = 0;
      this.strokePathCount = 0;
      this.fillCircleCount = 0;
      this.strokeRectCount = 0;
      return this;
    }

    public setDepth(d = 0): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(): this {
      return this;
    }

    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }

    public fillStyle(color = 0, alpha = 1): this {
      this.currentFillColor = color;
      this.currentFillAlpha = alpha;
      return this;
    }

    public lineStyle(): this {
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.fillRects.push({
        x,
        y,
        w,
        h,
        color: this.currentFillColor,
        alpha: this.currentFillAlpha,
      });
      return this;
    }

    public strokeRect(): this {
      this.strokeRectCount += 1;
      return this;
    }

    public fillRoundedRect(): this {
      return this;
    }

    public strokeRoundedRect(): this {
      return this;
    }

    public fillTriangle(): this {
      return this;
    }

    public strokeTriangle(): this {
      return this;
    }

    public fillCircle(): this {
      this.fillCircleCount += 1;
      return this;
    }

    public strokeCircle(): this {
      return this;
    }

    public fillEllipse(): this {
      return this;
    }

    public strokeEllipse(): this {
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

    public arc(): this {
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCount += 1;
      return this;
    }

    public strokePath(): this {
      this.strokePathCount += 1;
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

    public generateTexture(key: string, width = 0, height = 0): this {
      state.registeredTextures.add(key);
      state.generateTextureCalls.push({ key, w: width, h: height });
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class StubImage {
    public x: number;
    public y: number;
    public depth = 0;
    public visible = true;
    public destroyed = false;
    public textureKey: string;
    public readonly setTextureCalls: string[] = [];

    public constructor(x: number, y: number, key: string) {
      this.x = x;
      this.y = y;
      this.textureKey = key;
      state.createdImages.push(this);
    }

    public setOrigin(): this {
      return this;
    }

    public setDepth(d = 0): this {
      this.depth = d;
      return this;
    }

    public setScrollFactor(): this {
      return this;
    }

    public setDisplaySize(): this {
      return this;
    }

    public setTexture(key: string): this {
      this.textureKey = key;
      this.setTextureCalls.push(key);
      return this;
    }

    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class StubText {
    public x = 0;
    public y = 0;
    public depth = 0;
    public text = '';
    public visible = true;
    public destroyed = false;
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
    public destroy(): void {
      this.destroyed = true;
    }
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
      exists: (key: string) => state.registeredTextures.has(key),
      remove: (key: string) => {
        state.registeredTextures.delete(key);
      },
    };
    public readonly make = {
      graphics: () => new StubGraphics(),
    };
    public readonly add = {
      image: (x = 0, y = 0, key = '') => new StubImage(x, y, key),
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
      renderer: { type: 2 },
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
      },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene, trackerState: state };
});

vi.mock('phaser', () => ({
  default: {
    CANVAS: 1,
    WEBGL: 2,
    HEADLESS: 3,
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
  armoryOpen: boolean;
  armoryInputLockMs: number;
  endCooldownMs: number;
  settlementRollMs: number;
  bannerTimerMs: number;
  a11yToastMs: number;
  windowBlurred: boolean;
  soundEngineDisposed: boolean;
  touchA11yPillDownPointerId: number | null;
  touchA11yPillDownIndex: 0 | 1 | 2 | null;
  touchA11yPillDownMs: number;
  touchA11yPillLongPressTriggered: boolean;
  lastA11yPillsKey: number;
  lastPausedBackdropMode: number;
  worldGfx: StubGraphicsLike;
  hudGfx: StubGraphicsLike;
  a11yPillsGfx: StubGraphicsLike;
  a11yHoldProgressGfx: StubGraphicsLike | null;
  a11yPillsImage: StubImageLike | null;
  overlayGfx: StubGraphicsLike;
  a11yToastLabel: StubTextLike;
  managedTexts: unknown[];
  upgradeInputLockMs: number;
  turretShowcase: {
    isOpen(): boolean;
  };
  climaxVictoryOutro: {
    isHoldingSettlement(): boolean;
  };
  sim: {
    phase: string;
    hp: number;
    maxHp: number;
    upgradeChoices?: unknown[];
  };
  events: { emit(event: string, ...args: unknown[]): void };
  input: { emit(event: string, ...args: unknown[]): void };
  touchTracker: {
    isTouchModeActive(): boolean;
    isPointerSuppressed(pointerId: number): boolean;
    beginModalSession(nowMs?: number): void;
  };
  getTouchAudioPillHoldProgress(): number;
  renderHud(): void;
  openArmory(inputLockMs?: number): void;
  openTurretShowcase(turretId: string, mode: 'unlock' | 'preview', applyEntryInputLock?: boolean): void;
  closeTurretShowcase(): void;
  closeArmoryResumeRun(playAudio?: boolean): void;
  skipClimaxOutroToSettlement(): void;
  consumeSimEvents(events: unknown[]): void;
}

interface MockBrowserEnv {
  emitWindowEvent(event: string, payload?: unknown): void;
  cleanup(): void;
}

function createMockBrowserEnv(): MockBrowserEnv {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const entries = new Map<string, string>();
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

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOver(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >> 16) & 0xff) * a + ((bgHex >> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >> 8) & 0xff) * a + ((bgHex >> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function contrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOver(fgHex, alpha, bgHex) : fgHex;
  const l1 = relLuminance(blended);
  const l2 = relLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// AUDIO_PILL = { x: 390, y: 917, w: 42, h: 32 }
// Progress bar = x: 392..430 (w=38), y: 913 (AUDIO_PILL.y - 4), h: 2
const AUDIO_PILL_X = 390;
const AUDIO_PILL_Y = 917;
const AUDIO_PILL_W = 42;
const AUDIO_PILL_CENTER_X = 411;
const AUDIO_PILL_CENTER_Y = 933;
const SHAKE_PILL_CENTER_X = 460;
const FLASH_PILL_CENTER_X = 509;
const PROGRESS_BAR_X = AUDIO_PILL_X + 2; // 392
const PROGRESS_BAR_W = AUDIO_PILL_W - 4; // 38
const PROGRESS_BAR_Y = AUDIO_PILL_Y - 4; // 913
const PROGRESS_BAR_H = 2;
const TRACK_COLOR = 0x11151d;
const TRACK_ALPHA = 0.9;
const FILL_COLOR = 0xf59e0b;
const FILL_ALPHA = 0.95;

function findHoldProgressRects(gfx: StubGraphicsLike | null | undefined): RecordedFillRect[] {
  if (!gfx) {
    return [];
  }
  return gfx.fillRects.filter(
    (r) => r.y === PROGRESS_BAR_Y && r.h === PROGRESS_BAR_H && r.x >= AUDIO_PILL_X && r.x <= AUDIO_PILL_X + AUDIO_PILL_W,
  );
}

function expectedQuantizedFillPx(progress: number): number {
  return progress > 0 ? Math.max(1, Math.round(PROGRESS_BAR_W * progress)) : 0;
}

function assertOverlayDoesNotObstructProgressBar(overlayGfx: StubGraphicsLike, label: string): void {
  const obstructingOverlayRects = overlayGfx.fillRects.filter(
    (r) =>
      r.x < PROGRESS_BAR_X + PROGRESS_BAR_W &&
      r.x + r.w > PROGRESS_BAR_X &&
      r.y < PROGRESS_BAR_Y + PROGRESS_BAR_H &&
      r.y + r.h > PROGRESS_BAR_Y,
  );
  expect(obstructingOverlayRects, `${label}: overlayGfx must not cover [392..430, 913..915]`).toHaveLength(0);
}

function getA11yPillTextureBakes(): Array<{ readonly key: string; readonly w: number; readonly h: number }> {
  return trackerState.generateTextureCalls.filter((c) => c.key.startsWith('ashtide-a11y-pills-v1-'));
}

describe('M5.17 Touch Long-Press Hold Progress Indicator on AUDIO_PILL (60ms -> 420ms)', () => {
  let env: MockBrowserEnv | null = null;
  let activeScene: AshtideScene | null = null;
  let clockMs = 1000;

  beforeEach(() => {
    env = null;
    activeScene = null;
    clockMs = 1000;
    trackerState.generateTextureCalls.length = 0;
    trackerState.createdImages.length = 0;
    trackerState.registeredTextures.clear();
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

  function createScene(): { readonly scene: AshtideScene; readonly s: SceneInternals; readonly env: MockBrowserEnv } {
    env = createMockBrowserEnv();
    const scene = new AshtideScene();
    activeScene = scene;
    scene.create();
    return { scene, s: scene as unknown as SceneInternals, env };
  }

  it('emits 0 progress draw calls and 0 baked-pill texture re-bakes at rest, on desktop mouse hold, on SHAKE/FLASH pill hold, and during quick taps < 60ms, using a dedicated depth-42 layer above a11yPillsImage (41)', () => {
    const { scene, s } = createScene();

    // Warm up one steady frame so WebGL baked 3-pill texture initializes
    clockMs = 1000;
    scene.update(clockMs, 16);
    expect(s.a11yPillsImage).not.toBeNull();
    expect(s.a11yHoldProgressGfx).not.toBeNull();
    const holdGfx = s.a11yHoldProgressGfx!;
    expect(s.hudGfx.depth).toBe(40);
    expect(s.a11yPillsImage!.depth).toBe(41);
    expect(s.a11yPillsGfx.depth).toBe(41);
    expect(holdGfx.depth).toBe(42);
    expect(holdGfx.depth).toBeGreaterThan(s.a11yPillsImage!.depth);
    expect(holdGfx.depth).toBeLessThan(s.overlayGfx.depth);
    expect(s.overlayGfx.depth).toBe(60);
    expect(holdGfx.visible).toBe(false);
    expect(holdGfx.clearCount).toBe(0);

    // 1. At rest: 0 progress rects, 0 holdGfx clears, & 0 extra bakes
    const restFillRectCount = s.hudGfx.fillRects.length;
    const bakesAfterBoot = getA11yPillTextureBakes().length;
    expect(bakesAfterBoot).toBe(1);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(findHoldProgressRects(s.hudGfx)).toHaveLength(0);
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);

    clockMs = 1016;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.clearCount).toBe(0);
    expect(holdGfx.visible).toBe(false);
    expect(getA11yPillTextureBakes().length).toBe(bakesAfterBoot);

    // 2. Desktop mouse LMB & RMB hold (>= 200ms and >= 450ms): 0 progress rects & 0 holdGfx clears
    clockMs = 1100;
    s.input.emit('pointerdown', makeMousePointer(1, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 0, true));
    clockMs = 1340;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.clearCount).toBe(0);
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    s.input.emit('pointerup', makeMousePointer(1, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 0, false));
    // Restore master audio on
    clockMs = 1400;
    s.input.emit('pointerdown', makeMousePointer(2, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 0, true));
    s.input.emit('pointerup', makeMousePointer(2, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 0, false));

    clockMs = 1500;
    s.input.emit('pointerdown', makeMousePointer(3, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 2, true));
    clockMs = 1750;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.clearCount).toBe(0);
    s.input.emit('pointerup', makeMousePointer(3, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 2, false));
    // Restore BGM on
    clockMs = 1800;
    s.input.emit('pointerdown', makeMousePointer(4, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 2, true));
    s.input.emit('pointerup', makeMousePointer(4, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, 2, false));

    // Switch cleanly into touch mode once so touch-mode pill texture is baked before measuring hold churn
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(10, 260, 420, true));
    s.input.emit('pointerup', makeTouchPointer(10, 260, 420, false));
    scene.update(clockMs, 16);
    const touchSteadyKey = s.lastA11yPillsKey;
    const touchSteadyBakes = getA11yPillTextureBakes().length;

    // 3. Touch hold on SHAKE_PILL (idx 1) and FLASH_PILL (idx 2): 0 progress rects & 0 re-bakes
    clockMs = 2200;
    s.input.emit('pointerdown', makeTouchPointer(11, SHAKE_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    for (const dt of [0, 100, 240, 419, 500]) {
      clockMs = 2200 + dt;
      scene.update(clockMs, 16);
      expect(findHoldProgressRects(holdGfx), `SHAKE_PILL hold @${dt}ms`).toHaveLength(0);
      expect(holdGfx.clearCount, `SHAKE_PILL holdGfx clears @${dt}ms`).toBe(0);
      expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    }
    expect(getA11yPillTextureBakes().length).toBe(touchSteadyBakes);
    expect(s.lastA11yPillsKey).toBe(touchSteadyKey);
    s.input.emit('pointercancel', makeTouchPointer(11, SHAKE_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));

    clockMs = 3000;
    s.input.emit('pointerdown', makeTouchPointer(12, FLASH_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    for (const dt of [0, 100, 240, 419, 500]) {
      clockMs = 3000 + dt;
      scene.update(clockMs, 16);
      expect(findHoldProgressRects(holdGfx), `FLASH_PILL hold @${dt}ms`).toHaveLength(0);
      expect(holdGfx.clearCount, `FLASH_PILL holdGfx clears @${dt}ms`).toBe(0);
      expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    }
    expect(getA11yPillTextureBakes().length).toBe(touchSteadyBakes);
    expect(s.lastA11yPillsKey).toBe(touchSteadyKey);
    s.input.emit('pointercancel', makeTouchPointer(12, FLASH_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));

    // 4. Quick tap on AUDIO_PILL (< 60ms: 0ms, 30ms, 59ms; plus exact 60ms start):
    // 0 progress rects, bit-identical steady HUD fillRects, 0 holdGfx clears, & 0 re-bakes
    clockMs = 4000;
    scene.update(clockMs, 16);
    const touchRestFillRectsSnapshot = [...s.hudGfx.fillRects];
    expect(touchRestFillRectsSnapshot.length).toBeGreaterThanOrEqual(restFillRectCount - 20);

    s.input.emit('pointerdown', makeTouchPointer(13, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    for (const elapsed of [0, 59]) {
      clockMs = 4000 + elapsed;
      s.renderHud();
      expect(s.hudGfx.fillRects, `bit-identical hudGfx.fillRects @${elapsed}ms`).toEqual(
        touchRestFillRectsSnapshot,
      );
    }
    for (const elapsed of [0, 30, 59, 60]) {
      clockMs = 4000 + elapsed;
      scene.update(clockMs, 16);
      expect(findHoldProgressRects(holdGfx), `AUDIO_PILL quick tap @${elapsed}ms`).toHaveLength(0);
      expect(findHoldProgressRects(s.hudGfx), `hudGfx never gets progress rects @${elapsed}ms`).toHaveLength(0);
      expect(holdGfx.clearCount, `0 holdGfx clears @${elapsed}ms`).toBe(0);
      expect(holdGfx.visible).toBe(false);
      expect(s.getTouchAudioPillHoldProgress()).toBe(0);
      expect(getA11yPillTextureBakes().length).toBe(touchSteadyBakes);
      expect(s.lastA11yPillsKey).toBe(touchSteadyKey);
    }
    s.input.emit('pointercancel', makeTouchPointer(13, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));
  });

  it('draws strictly monotonic 2px amber progress bar across 60ms -> 150ms -> 240ms -> 330ms -> 419ms on dedicated depth-42 layer with pure fillRect, duplicate-progress deduplication, 0 hudGfx progress rects, 0 texture re-bakes, and WCAG >= 3.0:1 contrast', () => {
    const { scene, s } = createScene();
    const holdGfx = s.a11yHoldProgressGfx!;
    expect(holdGfx).not.toBeNull();

    // Enter touch mode cleanly so touch-mode baked pill texture is settled
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(20, 260, 420, true));
    s.input.emit('pointerup', makeTouchPointer(20, 260, 420, false));
    scene.update(clockMs, 16);

    const keyBeforeHold = s.lastA11yPillsKey;
    const bakesBeforeHold = getA11yPillTextureBakes().length;
    const setTexCallsBeforeHold = s.a11yPillsImage!.setTextureCalls.length;
    const managedTextCountBeforeHold = s.managedTexts.length;

    // Verify WCAG >= 3.0:1 contrast of amber fill against track (#11151d), bottom bar (#0d1015), and pill (#181c23)
    expect(contrastRatio(FILL_COLOR, FILL_ALPHA, TRACK_COLOR)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(FILL_COLOR, FILL_ALPHA, 0x0d1015)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(FILL_COLOR, FILL_ALPHA, 0x181c23)).toBeGreaterThanOrEqual(3.0);

    // Start touch hold on AUDIO_PILL
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(21, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));

    const sampleElapsedMs = [60, 61, 150, 240, 330, 419];
    const measuredFillWidths: number[] = [];

    for (const elapsed of sampleElapsedMs) {
      clockMs = 2000 + elapsed;
      scene.update(clockMs, 16);

      const rects = findHoldProgressRects(holdGfx);
      // hudGfx must NEVER draw the hold progress bar (isolated on depth-42 layer)
      expect(findHoldProgressRects(s.hudGfx), `hudGfx has 0 progress rects @${elapsed}ms`).toHaveLength(0);
      // Zero earcut / path / circle / text allocations during active hold
      expect(holdGfx.fillPathCount, `fillPath @${elapsed}ms`).toBe(0);
      expect(holdGfx.strokePathCount, `strokePath @${elapsed}ms`).toBe(0);
      expect(holdGfx.fillCircleCount, `fillCircle @${elapsed}ms`).toBe(0);
      expect(s.managedTexts.length, `0 new Text objects @${elapsed}ms`).toBe(managedTextCountBeforeHold);
      // Zero baked-pill texture churn during hold
      expect(getA11yPillTextureBakes().length, `0 generateTexture @${elapsed}ms`).toBe(bakesBeforeHold);
      expect(s.lastA11yPillsKey, `lastA11yPillsKey stable @${elapsed}ms`).toBe(keyBeforeHold);
      expect(s.a11yPillsImage!.setTextureCalls.length, `0 setTexture @${elapsed}ms`).toBe(setTexCallsBeforeHold);

      if (elapsed === 60) {
        expect(s.getTouchAudioPillHoldProgress()).toBe(0);
        expect(rects).toHaveLength(0);
        expect(holdGfx.visible).toBe(false);
        measuredFillWidths.push(0);
      } else {
        const expectedProgress = (elapsed - 60) / (420 - 60);
        expect(s.getTouchAudioPillHoldProgress()).toBeCloseTo(expectedProgress, 6);
        expect(holdGfx.visible).toBe(true);
        expect(rects, `track + fill rects @${elapsed}ms`).toHaveLength(2);

        const [track, fill] = rects as [RecordedFillRect, RecordedFillRect];
        // Strict 2-pass order: dark track first, amber fill second
        expect(track.x).toBe(PROGRESS_BAR_X);
        expect(track.y).toBe(PROGRESS_BAR_Y);
        expect(track.w).toBe(PROGRESS_BAR_W);
        expect(track.h).toBe(PROGRESS_BAR_H);
        expect(track.color).toBe(TRACK_COLOR);
        expect(track.alpha).toBeCloseTo(TRACK_ALPHA, 6);

        expect(fill.x).toBe(PROGRESS_BAR_X);
        expect(fill.y).toBe(PROGRESS_BAR_Y);
        expect(fill.h).toBe(PROGRESS_BAR_H);
        expect(fill.color).toBe(FILL_COLOR);
        expect(fill.alpha).toBeCloseTo(FILL_ALPHA, 6);
        expect(fill.w).toBe(expectedQuantizedFillPx(expectedProgress));

        // Bounds strictly inside [AUDIO_PILL.x + 2, AUDIO_PILL.x + AUDIO_PILL.w - 2] and clear of bottom bar border (906) & AUDIO_PILL top (917) & toast (894)
        expect(fill.x).toBeGreaterThanOrEqual(AUDIO_PILL_X + 2);
        expect(fill.x + fill.w).toBeLessThanOrEqual(AUDIO_PILL_X + AUDIO_PILL_W - 2);
        expect(fill.y).toBe(913);
        expect(fill.y + fill.h).toBeLessThan(AUDIO_PILL_Y);
        expect(fill.y).toBeGreaterThan(906);
        expect(fill.y).toBeGreaterThan(s.a11yToastLabel.y);

        // [Audit 86e74ddb P1] Same-timestamp / unchanged quantized pixel skips redundant clear+redraw
        if (elapsed === 240) {
          const clearsAt240 = holdGfx.clearCount;
          scene.update(clockMs, 16);
          expect(holdGfx.clearCount, 'duplicate-timestamp frame skips holdGfx clear').toBe(clearsAt240);
          clockMs = 2000 + 241;
          scene.update(clockMs, 16);
          expect(holdGfx.clearCount, 'same-quantized-px frame skips holdGfx clear').toBe(clearsAt240);
        }

        measuredFillWidths.push(fill.w);
      }
    }

    // Strictly monotonic fill widths across 60ms -> 61ms -> 150ms -> 240ms -> 330ms -> 419ms
    for (let i = 1; i < measuredFillWidths.length; i += 1) {
      expect(
        measuredFillWidths[i]!,
        `fill width at ${sampleElapsedMs[i]}ms must exceed ${sampleElapsedMs[i - 1]}ms`,
      ).toBeGreaterThan(measuredFillWidths[i - 1]!);
    }

    // At 420ms -> long-press fires BGM mute and progress bar immediately disappears & hides!
    clockMs = 2420;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(s.touchA11yPillLongPressTriggered).toBe(true);
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.visible).toBe(false);

    // Continued holding past 420ms keeps 0 progress rects and 0 extra holdGfx clears
    const clearsAfterTrigger = holdGfx.clearCount;
    clockMs = 2700;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.clearCount).toBe(clearsAfterTrigger);

    s.input.emit('pointerup', makeTouchPointer(21, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));
  });

  it('immediately disappears on pointerup, drag-cancel (>14px / off-pill / >28px), pointercancel, window pointercancel, blur, touchTracker suppression, soundEngineDisposed, and cleans up on shutdown', () => {
    const { scene, s, env: browser } = createScene();
    const holdGfx = s.a11yHoldProgressGfx!;

    const startHoldToMidpoint = (pointerId: number, baseMs: number): void => {
      clockMs = baseMs;
      s.input.emit('pointerdown', makeTouchPointer(pointerId, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
      clockMs = baseMs + 240;
      scene.update(clockMs, 16);
      expect(findHoldProgressRects(holdGfx), `hold active for pointer ${pointerId}`).toHaveLength(2);
      expect(holdGfx.visible).toBe(true);
    };

    // 1. pointerup mid-hold
    startHoldToMidpoint(31, 1000);
    clockMs = 1260;
    s.input.emit('pointerup', makeTouchPointer(31, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.visible).toBe(false);
    // Restore master audio unmuted
    clockMs = 1350;
    s.input.emit('pointerdown', makeTouchPointer(32, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    s.input.emit('pointerup', makeTouchPointer(32, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));

    // 2. Drag-cancel rightward (> 14px into inter-pill dead-zone / off-pill)
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(33, 420, AUDIO_PILL_CENTER_Y, true));
    clockMs = 2240;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    clockMs = 2260;
    s.input.emit('pointermove', makeTouchPointer(33, 436, AUDIO_PILL_CENTER_Y, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.input.emit('pointerup', makeTouchPointer(33, 436, AUDIO_PILL_CENTER_Y, false));

    // 3. Drag-cancel upward off pill
    startHoldToMidpoint(34, 3000);
    clockMs = 3260;
    s.input.emit('pointermove', makeTouchPointer(34, AUDIO_PILL_CENTER_X, 900, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.input.emit('pointerup', makeTouchPointer(34, AUDIO_PILL_CENTER_X, 900, false));

    // 3b. Diagonal drag exceeding tap threshold (> 28px) while inside AUDIO_PILL touch rect
    clockMs = 3500;
    s.input.emit('pointerdown', makeTouchPointer(341, 390, 910, true));
    clockMs = 3740;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    clockMs = 3760;
    s.input.emit('pointermove', makeTouchPointer(341, 425, 945, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.input.emit('pointerup', makeTouchPointer(341, 425, 945, false));

    // 4. Phaser pointercancel
    startHoldToMidpoint(35, 4000);
    clockMs = 4260;
    s.input.emit('pointercancel', makeTouchPointer(35, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);

    // 5. Window pointercancel
    startHoldToMidpoint(36, 5000);
    clockMs = 5260;
    browser.emitWindowEvent('pointercancel', { pointerId: 36, pointerType: 'touch' });
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);

    // 6. Window blur
    startHoldToMidpoint(37, 6000);
    clockMs = 6260;
    browser.emitWindowEvent('blur');
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.input.emit('pointerup', makeTouchPointer(37, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));
    browser.emitWindowEvent('focus');

    // 7. touchTracker suppression (beginModalSession)
    startHoldToMidpoint(38, 7000);
    clockMs = 7260;
    s.touchTracker.beginModalSession(clockMs);
    expect(s.touchTracker.isPointerSuppressed(38)).toBe(true);
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.input.emit('pointerup', makeTouchPointer(38, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));

    // 8. soundEngineDisposed, direct windowBlurred, & non-finite elapsed guards fail closed to 0
    startHoldToMidpoint(39, 8000);
    s.windowBlurred = true;
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    s.windowBlurred = false;
    expect(s.getTouchAudioPillHoldProgress()).toBeGreaterThan(0);

    const savedDownMs = s.touchA11yPillDownMs;
    s.touchA11yPillDownMs = Number.NaN;
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    s.touchA11yPillDownMs = savedDownMs + 1000; // backwards clock -> elapsed < 0
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    s.touchA11yPillDownMs = savedDownMs;

    s.soundEngineDisposed = true;
    expect(s.getTouchAudioPillHoldProgress()).toBe(0);
    clockMs = 8260;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    s.soundEngineDisposed = false;
    s.input.emit('pointercancel', makeTouchPointer(39, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));

    // 9. Shutdown tears down a11yHoldProgressGfx cleanly
    s.events.emit('shutdown');
    expect(holdGfx.destroyed).toBe(true);
    expect(s.a11yHoldProgressGfx).toBeNull();
    activeScene = null;
  });

  it('[Audit 86e74ddb P1/P2] animates and clears across Armory, Turret Showcase, Upgrade, Defeat Settlement, and Victory Settlement with 0 overlayGfx obstruction, 0 paused hudGfx/worldGfx redraws, 0 duplicate-progress clears, and 0 texture re-bakes', () => {
    const { scene, s } = createScene();
    const holdGfx = s.a11yHoldProgressGfx!;
    expect(holdGfx).not.toBeNull();

    // Settle touch mode first
    clockMs = 1000;
    s.input.emit('pointerdown', makeTouchPointer(40, 260, 420, true));
    s.input.emit('pointerup', makeTouchPointer(40, 260, 420, false));
    scene.update(clockMs, 16);

    // --- Part A: Armory overlay (armoryOpen = true, lastPausedBackdropMode === 1) ---
    s.openArmory(0);
    clockMs = 1100;
    scene.update(clockMs, 16);
    expect(s.armoryOpen).toBe(true);
    expect(s.lastPausedBackdropMode).toBe(1);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Armory');

    const armoryRestHudClears = s.hudGfx.clearCount;
    const armoryRestWorldClears = s.worldGfx.clearCount;
    const armoryBakesBeforeHold = getA11yPillTextureBakes().length;
    clockMs = 1116;
    scene.update(clockMs, 16);
    expect(s.hudGfx.clearCount).toBe(armoryRestHudClears);
    expect(s.worldGfx.clearCount).toBe(armoryRestWorldClears);

    clockMs = 1200;
    s.input.emit('pointerdown', makeTouchPointer(41, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));

    // < 60ms: 0 hudGfx redraws, 0 holdGfx clears
    clockMs = 1245;
    scene.update(clockMs, 16);
    expect(s.hudGfx.clearCount).toBe(armoryRestHudClears);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);

    let prevArmoryW = 0;
    for (const elapsed of [150, 240, 330, 419]) {
      clockMs = 1200 + elapsed;
      scene.update(clockMs, 16);
      // [Audit 86e74ddb P1] ZERO hudGfx redraws during entire paused Armory hold!
      expect(s.hudGfx.clearCount, `0 hudGfx redraws in Armory @${elapsed}ms`).toBe(armoryRestHudClears);
      expect(s.worldGfx.clearCount, `0 world redraws in Armory @${elapsed}ms`).toBe(armoryRestWorldClears);
      expect(getA11yPillTextureBakes().length, `0 pill bakes in Armory @${elapsed}ms`).toBe(armoryBakesBeforeHold);
      const rects = findHoldProgressRects(holdGfx);
      expect(rects, `Armory progress bar visible @${elapsed}ms`).toHaveLength(2);
      expect(rects[1]!.w).toBeGreaterThan(prevArmoryW);
      prevArmoryW = rects[1]!.w;

      // Duplicate timestamp frame emits 0 holdGfx clears & 0 hudGfx clears
      const holdClearsSame = holdGfx.clearCount;
      scene.update(clockMs, 16);
      expect(holdGfx.clearCount, `0 dup holdGfx clears in Armory @${elapsed}ms`).toBe(holdClearsSame);
      expect(s.hudGfx.clearCount, `0 dup hudGfx clears in Armory @${elapsed}ms`).toBe(armoryRestHudClears);
    }

    // Reaching 420ms in Armory triggers BGM mute and clears progress bar immediately with 0 hudGfx clears!
    clockMs = 1620;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.visible).toBe(false);
    expect(s.hudGfx.clearCount).toBe(armoryRestHudClears);
    expect(s.worldGfx.clearCount).toBe(armoryRestWorldClears);
    s.input.emit('pointerup', makeTouchPointer(41, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));

    // Mid-hold cancel in Armory clears bar with 0 hudGfx clears
    clockMs = 2000;
    s.input.emit('pointerdown', makeTouchPointer(42, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = 2240;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    expect(s.hudGfx.clearCount).toBe(armoryRestHudClears);
    clockMs = 2260;
    s.input.emit('pointercancel', makeTouchPointer(42, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(s.hudGfx.clearCount).toBe(armoryRestHudClears);

    // --- Part B: Turret Showcase overlay (armoryOpen && turretShowcase.isOpen(), mode 1) ---
    s.openTurretShowcase('ridgebreaker', 'preview', false);
    clockMs = 2400;
    scene.update(clockMs, 16);
    expect(s.armoryOpen).toBe(true);
    expect(s.turretShowcase.isOpen()).toBe(true);
    expect(s.lastPausedBackdropMode).toBe(1);
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Turret Showcase');

    const showcaseRestHudClears = s.hudGfx.clearCount;
    const showcaseRestWorldClears = s.worldGfx.clearCount;
    clockMs = 2500;
    s.input.emit('pointerdown', makeTouchPointer(425, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = 2740;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    expect(s.hudGfx.clearCount, '0 hudGfx redraws in Turret Showcase @240ms').toBe(showcaseRestHudClears);
    expect(s.worldGfx.clearCount, '0 worldGfx redraws in Turret Showcase @240ms').toBe(showcaseRestWorldClears);
    clockMs = 2920;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(s.hudGfx.clearCount, '0 hudGfx redraws in Turret Showcase @420ms').toBe(showcaseRestHudClears);
    s.input.emit('pointerup', makeTouchPointer(425, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));
    s.closeTurretShowcase();

    // --- Part C: Upgrade overlay (sim.phase === 'upgrade') ---
    s.closeArmoryResumeRun(false);
    s.sim.phase = 'upgrade';
    s.upgradeInputLockMs = 0;
    clockMs = 3100;
    scene.update(clockMs, 16);
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Upgrade');

    clockMs = 3200;
    s.input.emit('pointerdown', makeTouchPointer(426, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = 3440;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    expect(findHoldProgressRects(holdGfx)[1]!.w).toBe(expectedQuantizedFillPx(0.5));
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Upgrade mid-hold');
    clockMs = 3620;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(s.sim.phase).toBe('upgrade');
    s.input.emit('pointerup', makeTouchPointer(426, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));

    // --- Part D: Steady Post-Roll Defeat Settlement (lastPausedBackdropMode === 2) ---
    s.sim.phase = 'defeat';
    s.consumeSimEvents([
      { type: 'run_end', tick: 200, outcome: 'defeat', finalTide: 3, kills: 15, score: 300 },
    ]);
    s.settlementRollMs = 2000;
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    for (let i = 0; i < 40 && s.lastPausedBackdropMode !== 2; i += 1) {
      clockMs += 100;
      scene.update(clockMs, 100);
    }
    expect(s.lastPausedBackdropMode).toBe(2);
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Defeat Settlement');

    const defeatWorldClears = s.worldGfx.clearCount;
    const defeatRestHudClears = s.hudGfx.clearCount;
    clockMs += 16;
    scene.update(clockMs, 16);
    expect(s.hudGfx.clearCount).toBe(defeatRestHudClears);

    // Mid-hold cancel in steady Defeat Settlement -> 0 hudGfx/worldGfx redraws
    const defeatCancelStart = clockMs;
    s.input.emit('pointerdown', makeTouchPointer(43, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = defeatCancelStart + 240;
    scene.update(clockMs, 16);
    expect(s.lastPausedBackdropMode).toBe(2);
    expect(s.worldGfx.clearCount).toBe(defeatWorldClears);
    expect(s.hudGfx.clearCount).toBe(defeatRestHudClears);
    const defeatRects = findHoldProgressRects(holdGfx);
    expect(defeatRects).toHaveLength(2);
    expect(defeatRects[1]!.w).toBe(expectedQuantizedFillPx(0.5));
    const defeatDupClears = holdGfx.clearCount;
    scene.update(clockMs, 16);
    expect(holdGfx.clearCount, 'Defeat duplicate frame 0 holdGfx clears').toBe(defeatDupClears);
    expect(s.hudGfx.clearCount).toBe(defeatRestHudClears);

    clockMs = defeatCancelStart + 260;
    s.input.emit('pointercancel', makeTouchPointer(43, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false, true));
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(s.hudGfx.clearCount).toBe(defeatRestHudClears);

    // Full 420ms hold trigger + immediate clear in steady Defeat Settlement (mode 2) -> 0 hudGfx/worldGfx redraws
    const defeatFullStart = clockMs + 50;
    clockMs = defeatFullStart;
    s.input.emit('pointerdown', makeTouchPointer(44, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = defeatFullStart + 330;
    scene.update(clockMs, 16);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    expect(s.hudGfx.clearCount).toBe(defeatRestHudClears);
    clockMs = defeatFullStart + 420;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(true);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.visible).toBe(false);
    // Toggling BGM intentionally displays the a11y toast (exiting steady mode 2 only to animate the toast)
    expect(s.a11yToastMs).toBeGreaterThan(0);
    s.input.emit('pointerup', makeTouchPointer(44, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));

    // --- Part E: Steady Post-Roll Victory Settlement (lastPausedBackdropMode === 2) ---
    s.sim.phase = 'victory';
    s.consumeSimEvents([
      { type: 'run_end', tick: 500, outcome: 'victory', finalTide: 20, kills: 300, score: 9000 },
    ]);
    if (s.climaxVictoryOutro.isHoldingSettlement()) {
      s.skipClimaxOutroToSettlement();
    }
    s.settlementRollMs = 2000;
    s.endCooldownMs = 0;
    s.bannerTimerMs = 0;
    s.a11yToastMs = 0;
    for (let i = 0; i < 40 && s.lastPausedBackdropMode !== 2; i += 1) {
      clockMs += 100;
      scene.update(clockMs, 100);
    }
    expect(s.lastPausedBackdropMode).toBe(2);
    assertOverlayDoesNotObstructProgressBar(s.overlayGfx, 'Victory Settlement');

    const victoryWorldClears = s.worldGfx.clearCount;
    const victoryRestHudClears = s.hudGfx.clearCount;
    const victoryHoldStart = clockMs + 50;
    clockMs = victoryHoldStart;
    s.input.emit('pointerdown', makeTouchPointer(45, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, true));
    clockMs = victoryHoldStart + 240;
    scene.update(clockMs, 16);
    expect(s.lastPausedBackdropMode).toBe(2);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(2);
    expect(s.hudGfx.clearCount, '0 hudGfx redraws in Victory Settlement @240ms').toBe(victoryRestHudClears);
    expect(s.worldGfx.clearCount, '0 worldGfx redraws in Victory Settlement @240ms').toBe(victoryWorldClears);

    clockMs = victoryHoldStart + 420;
    scene.update(clockMs, 16);
    expect(s.musicEnabled).toBe(false);
    expect(findHoldProgressRects(holdGfx)).toHaveLength(0);
    expect(holdGfx.visible).toBe(false);
    expect(s.a11yToastMs).toBeGreaterThan(0);
    s.input.emit('pointerup', makeTouchPointer(45, AUDIO_PILL_CENTER_X, AUDIO_PILL_CENTER_Y, false));
  });
});
