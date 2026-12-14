import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_VISUAL_TIME_MS,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { CameraShakeController } from '../src/game/cameraShake.ts';
import type { TurretShowcaseController } from '../src/game/turretShowcase.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 SC 2.3.1 Exact Float & 8-Bit Multi-Layer Luminance Helpers
// ---------------------------------------------------------------------------

const MAX_THROTTLED_DELTA_L = 0.09;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const f = blendFloat(fg, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

const AUDIT_SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  { label: '#090c11', hex: 0x090c11 },
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#4e5460', hex: 0x4e5460 },
  { label: '#bc8025', hex: 0xbc8025 },
  { label: '#fffdf7', hex: 0xfffdf7 },
];

// ---------------------------------------------------------------------------
// Headless Scene Harness with Recording Graphics
// ---------------------------------------------------------------------------

interface RecordedRectOp {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingSceneGraphics {
  public readonly rects: RecordedRectOp[] = [];
  public strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.rects.length = 0;
    this.strokePathCalls = 0;
    this.fillColor = 0xffffff;
    this.fillAlpha = 1;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }

  public fillRoundedRect(): this {
    return this;
  }

  public fillTriangle(): this {
    return this;
  }

  public fillCircle(): this {
    return this;
  }

  public lineBetween(): this {
    return this;
  }

  public strokeRect(): this {
    return this;
  }

  public strokeCircle(): this {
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
    this.strokePathCalls += 1;
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public setScrollFactor(): this {
    return this;
  }

  public setVisible(): this {
    return this;
  }

  public setAlpha(): this {
    return this;
  }

  public setBlendMode(): this {
    return this;
  }

  public setScale(): this {
    return this;
  }

  public generateTexture(): this {
    return this;
  }

  public destroy(): void {}
}

class MockEventEmitter {
  private readonly listeners = new Map<string, Array<() => void>>();

  public on(ev: string, fn: () => void): this {
    const list = this.listeners.get(ev) ?? [];
    list.push(fn);
    this.listeners.set(ev, list);
    return this;
  }

  public once(ev: string, fn: () => void): this {
    return this.on(ev, fn);
  }

  public off(): this {
    return this;
  }

  public emit(ev: string): boolean {
    const list = this.listeners.get(ev);
    if (!list) {
      return false;
    }
    for (const fn of list) {
      fn();
    }
    return list.length > 0;
  }

  public removeAllListeners(): this {
    this.listeners.clear();
    return this;
  }
}

class MockTextObj {
  public text = '';
  public x = 0;
  public y = 0;
  public visible = true;
  public alpha = 1;
  public width = 64;
  public height = 18;
  public readonly style: Record<string, unknown> = {};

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
    this.visible = v;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setColor(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setResolution(): this {
    return this;
  }
  public setWordWrapWidth(): this {
    return this;
  }
  public setAlign(): this {
    return this;
  }
  public setLineSpacing(): this {
    return this;
  }
  public setFontSize(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSimpleObj {
  public visible = true;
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
    this.visible = v;
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setSize(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public setDisplaySize(): this {
    return this;
  }
  public setInteractive(): this {
    return this;
  }
  public disableInteractive(): this {
    return this;
  }
  public on(): this {
    return this;
  }
  public off(): this {
    return this;
  }
  public destroy(): void {}
}

class MockSceneBase {
  public readonly events = new MockEventEmitter();
  public readonly scale = {
    width: WORLD_WIDTH,
    height: WORLD_HEIGHT,
    on() {},
    off() {},
    refresh() {},
  };
  public readonly cameras = {
    main: {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      scrollX: 0,
      scrollY: 0,
      setViewport() {},
      setOrigin() {},
      setScroll(x: number, y: number) {
        this.scrollX = x;
        this.scrollY = y;
      },
      setBackgroundColor() {},
      setZoom() {},
      setRotation() {},
    },
  };
  public readonly time = { now: 0 };
  public readonly textures = {
    exists: () => false,
    addCanvas: () => null,
    remove() {},
  };
  public readonly game = {
    renderer: null,
    loop: { actualFps: 60 },
    events: new MockEventEmitter(),
    canvas: {
      style: { cursor: 'default', touchAction: 'none' },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: WORLD_WIDTH, height: WORLD_HEIGHT }),
    },
  };
  public readonly input = {
    activePointer: {
      x: TURRET_X,
      y: 400,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    },
    mouse: { disableContextMenu() {} },
    keyboard: {
      addKey: () => ({ isDown: false, on() {}, off() {} }),
      on() {},
      off() {},
      removeAllListeners() {},
    },
    on() {},
    off() {},
  };
  public readonly add = {
    graphics: () => new RecordingSceneGraphics(),
    text: () => new MockTextObj(),
    rectangle: () => new MockSimpleObj(),
    container: () => new MockSimpleObj(),
    zone: () => new MockSimpleObj(),
    image: () => new MockSimpleObj(),
  };
}

interface BlastBandRecord {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface SceneInternals {
  readonly sim: SimState & { phase: string; ashers: Asher[] };
  readonly cameras: { readonly main: { scrollX: number; scrollY: number; setScroll(x: number, y: number): void } };
  readonly events: MockEventEmitter;
  readonly cameraShake: CameraShakeController;
  readonly turretShowcase: TurretShowcaseController;
  readonly blastBands: BlastBandRecord[];
  readonly fxGfx: RecordingSceneGraphics;
  accessibility: AccessibilitySettings;
  lastUpdateClockMs: number;
  visualTimeMs: number;
  fireInputBufferMs: number;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  blastBandBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  create(): void;
  update(time: number, delta: number): void;
  renderWorld(alpha?: number): void;
  spawnBlastBand(
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
    bright?: boolean,
  ): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
}

async function importSceneModule() {
  vi.resetModules();
  vi.doMock('phaser', () => ({
    default: {
      Scene: MockSceneBase,
      Scenes: {
        Events: {
          PAUSE: 'pause',
          SLEEP: 'sleep',
          SHUTDOWN: 'shutdown',
          DESTROY: 'destroy',
          RESUME: 'resume',
        },
      },
      Core: {
        Events: {
          BLUR: 'blur',
          HIDDEN: 'hidden',
          FOCUS: 'focus',
          VISIBLE: 'visible',
        },
      },
      Scale: { FIT: 1, CENTER_BOTH: 1, Events: { RESIZE: 'resize' } },
      Input: {
        Events: {
          GAME_OUT: 'gameout',
          POINTER_DOWN: 'pointerdown',
          POINTER_UP: 'pointerup',
          POINTER_MOVE: 'pointermove',
        },
        Keyboard: {
          KeyCodes: {
            SPACE: 32,
            R: 82,
            P: 80,
            ESC: 27,
            ONE: 49,
            TWO: 50,
            THREE: 51,
            M: 77,
            F: 70,
            H: 72,
            A: 65,
            D: 68,
            LEFT: 37,
            RIGHT: 39,
            TAB: 9,
            ENTER: 13,
            UP: 38,
            DOWN: 40,
            W: 87,
            S: 83,
            E: 69,
            Q: 81,
          },
        },
      },
      Math: { Clamp: (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) },
    },
    Scene: MockSceneBase,
  }));
  return import('../src/game/AshtideScene.ts');
}

function makeDistantAnchorAsher(id: number): Asher {
  return {
    id,
    kind: 'ash-dragger',
    archetype: 'dragger',
    x: TURRET_X,
    y: 220,
    vx: 0,
    vy: 0,
    radius: 14,
    hp: 9999,
    maxHp: 9999,
    armor: 0,
    speed: 0,
    contactDamage: 5,
    isBoss: false,
    isElite: false,
    ashReward: 1,
    scoreReward: 10,
    shieldHp: 0,
    maxShieldHp: 0,
    hitFlashMs: 0,
    slowTimerMs: 0,
    burnTimerMs: 0,
    burnDps: 0,
  } as unknown as Asher;
}

async function createInitializedScene(): Promise<{
  readonly scene: SceneInternals;
  readonly fxGfx: RecordingSceneGraphics;
  readonly cleanup: () => void;
}> {
  const g = globalThis as Record<string, unknown>;
  const hadWin = Object.prototype.hasOwnProperty.call(g, 'window');
  const prevWin = g['window'];
  const hadDoc = Object.prototype.hasOwnProperty.call(g, 'document');
  const prevDoc = g['document'];
  g['window'] = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g['document'] = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const mod = await importSceneModule();
  const instance = new mod.AshtideScene();
  const scene = instance as unknown as SceneInternals;
  scene.create();
  scene.sim.phase = 'combat';
  scene.sim.ashers = [makeDistantAnchorAsher(12901)];
  scene.sim.turret.fireCooldown = 9999;
  scene.pointerDownLeft = false;
  scene.leftClickBuffered = false;
  scene.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    shakeIntensity: 1,
    reducedMotion: false,
  } satisfies AccessibilitySettings;

  const cleanup = () => {
    scene.events.emit('shutdown');
    if (hadWin) {
      g['window'] = prevWin;
    } else {
      delete g['window'];
    }
    if (hadDoc) {
      g['document'] = prevDoc;
    } else {
      delete g['document'];
    }
  };

  return { scene, fxGfx: scene.fxGfx, cleanup };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. R129-1 [P1]: AshtideScene.update(time, delta) MAX_SAFE_VISUAL_TIME_MS Upper Bound
// ---------------------------------------------------------------------------

describe('[R129-1 · P1] AshtideScene.update(time, delta) rejects > MAX_SAFE_VISUAL_TIME_MS without latching lastUpdateClockMs', () => {
  it('1.1 mid-stream hostile timestamps (1e12+1, 1e15, 1e308, -1, NaN, ±Infinity) fail closed without latching, and subsequent normal frames resume cooldown, shake, visualTimeMs, fireInputBufferMs, and turretShowcase decay', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      // Establish valid monotonic baseline at t = 1000ms
      scene.update(1000, 16);
      expect(scene.lastUpdateClockMs).toBe(1000);

      // Arm cooldowns, fire input buffer, camera shake, and spy on shake + showcase decay
      scene.blastBandBrightCooldownMs = 340;
      scene.sparkBrightCooldownMs = 340;
      scene.hitImpactRingBrightCooldownMs = 340;
      scene.fireInputBufferMs = 120;
      scene.cameraShake.reset();
      scene.cameraShake.addImpulse(4.5, Math.PI / 2, 220);
      const visBefore = scene.visualTimeMs;
      const shakeSpy = vi.spyOn(scene.cameraShake, 'sample');
      const showcaseSpy = vi.spyOn(scene.turretShowcase, 'decayBrightCooldowns');

      const hostileTimes = [
        MAX_SAFE_VISUAL_TIME_MS + 1,
        1e15,
        1e308,
        -1,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ] as const;

      for (const badTime of hostileTimes) {
        scene.sim.turret.fireCooldown = 9999;
        scene.sim.turret.overheated = false;
        shakeSpy.mockClear();
        showcaseSpy.mockClear();

        scene.update(badTime, 50);

        expect(
          scene.lastUpdateClockMs,
          `badTime=${String(badTime)} MUST NOT latch lastUpdateClockMs above 1000`,
        ).toBe(1000);
        expect(
          scene.blastBandBrightCooldownMs,
          `badTime=${String(badTime)} fails closed with 0ms blastBandBrightCooldownMs drain`,
        ).toBe(340);
        expect(
          scene.sparkBrightCooldownMs,
          `badTime=${String(badTime)} fails closed with 0ms sparkBrightCooldownMs drain`,
        ).toBe(340);
        expect(
          scene.hitImpactRingBrightCooldownMs,
          `badTime=${String(badTime)} fails closed with 0ms hitImpactRingBrightCooldownMs drain`,
        ).toBe(340);
        expect(
          scene.visualTimeMs,
          `badTime=${String(badTime)} freezes visualTimeMs`,
        ).toBe(visBefore);
        expect(
          scene.fireInputBufferMs,
          `badTime=${String(badTime)} freezes fireInputBufferMs (safeBufferDtMs=0)`,
        ).toBe(120);
        expect(
          shakeSpy.mock.calls[0]?.[0],
          `badTime=${String(badTime)} passes wallSafeDt=0 to cameraShake.sample`,
        ).toBe(0);
        expect(scene.cameras.main.scrollX, `badTime=${String(badTime)} centers scrollX`).toBe(0);
        expect(scene.cameras.main.scrollY, `badTime=${String(badTime)} centers scrollY`).toBe(0);
        expect(
          showcaseSpy.mock.calls[0]?.[0],
          `badTime=${String(badTime)} passes wallSafeDt=0 to turretShowcase.decayBrightCooldowns`,
        ).toBe(0);
      }

      // Subsequent normal 60Hz frames (1016.67, 1033.34, ..., 1400) MUST NOT be frozen!
      shakeSpy.mockClear();
      showcaseSpy.mockClear();
      scene.sim.turret.fireCooldown = 9999;
      scene.sim.turret.overheated = false;
      scene.update(1016.67, 16.67);
      expect(scene.lastUpdateClockMs).toBeCloseTo(1016.67, 5);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(340 - 16.67, 4);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 16.67, 4);
      expect(scene.fireInputBufferMs).toBeCloseTo(120 - 16.67, 4);
      expect(shakeSpy.mock.calls[0]?.[0]).toBeCloseTo(16.67, 4);
      expect(showcaseSpy.mock.calls[0]?.[0]).toBeCloseTo(16.67, 4);

      scene.sim.turret.fireCooldown = 9999;
      scene.update(1033.34, 16.67);
      expect(scene.lastUpdateClockMs).toBeCloseTo(1033.34, 5);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(340 - 33.34, 4);
      expect(scene.fireInputBufferMs).toBeCloseTo(120 - 33.34, 4);

      // Step cleanly through 1400ms so all 340ms strobe cooldowns & fire buffer reach 0
      let t = 1033.34;
      while (t < 1400) {
        const nextT = Math.min(1400, t + 25);
        const dt = nextT - t;
        scene.sim.turret.fireCooldown = 9999;
        scene.update(nextT, dt);
        t = nextT;
      }
      expect(scene.lastUpdateClockMs).toBe(1400);
      expect(scene.blastBandBrightCooldownMs).toBe(0);
      expect(scene.sparkBrightCooldownMs).toBe(0);
      expect(scene.hitImpactRingBrightCooldownMs).toBe(0);
      expect(scene.fireInputBufferMs).toBe(0);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 400, 4);
    } finally {
      cleanup();
    }
  });

  it('1.2 cold-start hostile timestamps (1e12+1, 1e15, 1e308) on frame 0 fail closed without latching lastUpdateClockMs from -1', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      expect(scene.lastUpdateClockMs).toBe(-1);
      scene.blastBandBrightCooldownMs = 340;
      scene.fireInputBufferMs = 100;
      const visBefore = scene.visualTimeMs;

      for (const badTime of [MAX_SAFE_VISUAL_TIME_MS + 1, 1e15, 1e308] as const) {
        scene.sim.turret.fireCooldown = 9999;
        scene.update(badTime, 16);
        expect(
          scene.lastUpdateClockMs,
          `cold-start badTime=${String(badTime)} keeps lastUpdateClockMs === -1`,
        ).toBe(-1);
        expect(scene.blastBandBrightCooldownMs).toBe(340);
        expect(scene.fireInputBufferMs).toBe(100);
        expect(scene.visualTimeMs).toBe(visBefore);
      }

      // First valid frame establishes clock cleanly
      scene.sim.turret.fireCooldown = 9999;
      scene.update(1000, 16);
      expect(scene.lastUpdateClockMs).toBe(1000);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(324, 5);
      expect(scene.fireInputBufferMs).toBeCloseTo(84, 5);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 16, 5);

      scene.sim.turret.fireCooldown = 9999;
      scene.update(1016.67, 16.67);
      expect(scene.lastUpdateClockMs).toBeCloseTo(1016.67, 5);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(324 - 16.67, 4);
    } finally {
      cleanup();
    }
  });

  it('1.3 accepts exact boundary time === MAX_SAFE_VISUAL_TIME_MS (1e12) normally while rejecting 1e12 + 1', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      scene.blastBandBrightCooldownMs = 340;
      const visBefore = scene.visualTimeMs;

      // Exact upper boundary 1e12 works normally
      scene.sim.turret.fireCooldown = 9999;
      scene.update(MAX_SAFE_VISUAL_TIME_MS, 16);
      expect(scene.lastUpdateClockMs).toBe(MAX_SAFE_VISUAL_TIME_MS);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(324, 5);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 16, 5);

      // Synthetic equal-timestamp fallback at exact boundary 1e12 still works
      scene.sim.turret.fireCooldown = 9999;
      scene.update(MAX_SAFE_VISUAL_TIME_MS, 20);
      expect(scene.lastUpdateClockMs).toBe(MAX_SAFE_VISUAL_TIME_MS);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(304, 5);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 36, 5);

      // One ms past boundary fails closed without advancing watermark
      scene.sim.turret.fireCooldown = 9999;
      scene.update(MAX_SAFE_VISUAL_TIME_MS + 1, 16);
      expect(scene.lastUpdateClockMs).toBe(MAX_SAFE_VISUAL_TIME_MS);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(304, 5);
      expect(scene.visualTimeMs).toBeCloseTo(visBefore + 36, 5);
    } finally {
      cleanup();
    }
  });

  it('1.4 heals externally corrupted lastUpdateClockMs (> MAX_SAFE_VISUAL_TIME_MS, < 0 other than -1, NaN, ±Infinity) by failing closed on detection frame and resuming cleanly on subsequent valid frames', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const corruptClocks = [
        MAX_SAFE_VISUAL_TIME_MS + 1,
        1e15,
        1e308,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -5,
      ] as const;

      for (const badClock of corruptClocks) {
        scene.lastUpdateClockMs = badClock;
        scene.blastBandBrightCooldownMs = 340;
        const visBefore = scene.visualTimeMs;

        // Frame 1: detection fails closed (wallSafeDt=0) and re-anchors to valid positive time=2000
        scene.sim.turret.fireCooldown = 9999;
        scene.update(2000, 16);
        expect(
          scene.lastUpdateClockMs,
          `corrupt lastUpdateClockMs=${String(badClock)} re-anchors to 2000`,
        ).toBe(2000);
        expect(
          scene.blastBandBrightCooldownMs,
          `corrupt lastUpdateClockMs=${String(badClock)} fails closed on recovery frame`,
        ).toBe(340);
        expect(scene.visualTimeMs).toBe(visBefore);

        // Frame 2: next normal frame resumes decaying cleanly
        scene.sim.turret.fireCooldown = 9999;
        scene.update(2016, 16);
        expect(scene.lastUpdateClockMs).toBe(2016);
        expect(
          scene.blastBandBrightCooldownMs,
          `post-recovery frame after ${String(badClock)} decays cooldown normally`,
        ).toBeCloseTo(324, 5);
        expect(scene.visualTimeMs).toBeCloseTo(visBefore + 16, 5);
      }

      // Corrupt lastUpdateClockMs + time=0 heals to -1 and fails closed, then recovers on next valid frame
      scene.lastUpdateClockMs = 1e308;
      scene.blastBandBrightCooldownMs = 340;
      scene.sim.turret.fireCooldown = 9999;
      scene.update(0, 16);
      expect(scene.lastUpdateClockMs).toBe(-1);
      expect(scene.blastBandBrightCooldownMs).toBe(340);

      scene.sim.turret.fireCooldown = 9999;
      scene.update(1000, 16);
      expect(scene.lastUpdateClockMs).toBe(1000);
      expect(scene.blastBandBrightCooldownMs).toBeCloseTo(324, 5);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R129-4 [P2]: renderWorld blastBands Stacked Throttled Strip Alpha Attenuation
// ---------------------------------------------------------------------------

describe('[R129-4 · P2] renderWorld blastBands scales Pass-2 throttled strip alpha by 1/throttledBlastBandCount', () => {
  it('2.1 keeps k=1 throttled strip 100% bit-identical (0.14 * fade) even alongside inactive, invalid, and bright slots', async () => {
    const { scene, fxGfx, cleanup } = await createInitializedScene();
    try {
      const bands = scene.blastBands;
      expect(bands.length).toBeGreaterThanOrEqual(6);

      // Clear pool, populate: 1 live throttled, 1 live bright, 1 expired throttled, 1 inactive throttled, 1 NaN-corrupt throttled
      scene.resetTransientWorldFxPools(false);
      bands[0]!.active = true;
      bands[0]!.leftX = ROAD_LEFT;
      bands[0]!.rightX = ROAD_RIGHT;
      bands[0]!.startY = DEFENSE_LINE_Y;
      bands[0]!.endY = TOP_ENGAGE_Y;
      bands[0]!.elapsedMs = 40;
      bands[0]!.lifeMs = 340;
      bands[0]!.bright = false;

      bands[1]!.active = true;
      bands[1]!.leftX = ROAD_LEFT;
      bands[1]!.rightX = ROAD_RIGHT;
      bands[1]!.startY = 200;
      bands[1]!.endY = 400;
      bands[1]!.elapsedMs = 40;
      bands[1]!.lifeMs = 340;
      bands[1]!.bright = true;

      bands[2]!.active = true;
      bands[2]!.leftX = ROAD_LEFT;
      bands[2]!.rightX = ROAD_RIGHT;
      bands[2]!.startY = DEFENSE_LINE_Y;
      bands[2]!.endY = TOP_ENGAGE_Y;
      bands[2]!.elapsedMs = 340; // expired -> fade = 0
      bands[2]!.lifeMs = 340;
      bands[2]!.bright = false;

      bands[3]!.active = false;
      bands[3]!.bright = false;

      bands[4]!.active = true;
      bands[4]!.leftX = ROAD_LEFT;
      bands[4]!.rightX = ROAD_RIGHT;
      bands[4]!.startY = Number.NaN; // invalid -> fade = 0
      bands[4]!.endY = TOP_ENGAGE_Y;
      bands[4]!.elapsedMs = 20;
      bands[4]!.lifeMs = 340;
      bands[4]!.bright = false;

      fxGfx.clear();
      scene.renderWorld(1);

      // Sole live throttled strip: width = ROAD_RIGHT - ROAD_LEFT, height ≈ 2.2, color 0xfbbf24, alpha strictly === 0.14
      const expectedW = ROAD_RIGHT - ROAD_LEFT;
      const throttledStrips = fxGfx.rects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          Math.abs(r.w - expectedW) < 0.01 &&
          Math.abs(r.h - 2.2) < 0.01 &&
          r.alpha < 0.5,
      );
      expect(throttledStrips.length).toBe(1);
      expect(throttledStrips[0]!.alpha, 'k=1 throttled strip must stay bit-identical at 0.14').toBe(0.14);
      expect(fxGfx.strokePathCalls, 'zero WebGL strokePath calls').toBe(0);

      // Late fade check (t = 260/340 > 0.55): alpha === 0.14 * fade (clipped to 1.1px at TOP_ENGAGE_Y)
      bands[0]!.elapsedMs = 260;
      bands[1]!.active = false;
      const expectedFade = 1 - (260 / 340 - 0.55) / 0.45;
      fxGfx.clear();
      scene.renderWorld(1);
      const lateStrips = fxGfx.rects.filter(
        (r) => r.color === 0xfbbf24 && Math.abs(r.w - expectedW) < 0.01 && r.h > 0 && r.h <= 2.25,
      );
      expect(lateStrips.length).toBe(1);
      expect(lateStrips[0]!.alpha).toBeCloseTo(0.14 * expectedFade, 12);
    } finally {
      cleanup();
    }
  });

  it('2.2 scales k=2..6 overlapping throttled strips to (0.14 / k) * fade so composite |ΔL| < 0.09 over #0d1015, #25282f, #bc8025 and all audit surfaces', async () => {
    const { scene, fxGfx, cleanup } = await createInitializedScene();
    try {
      const bands = scene.blastBands;
      const originalRefs = bands.slice();
      const expectedW = ROAD_RIGHT - ROAD_LEFT;

      for (const k of [1, 2, 3, 4, 5, 6] as const) {
        scene.resetTransientWorldFxPools(false);
        for (let i = 0; i < k; i += 1) {
          bands[i]!.active = true;
          bands[i]!.leftX = ROAD_LEFT;
          bands[i]!.rightX = ROAD_RIGHT;
          bands[i]!.startY = DEFENSE_LINE_Y;
          bands[i]!.endY = TOP_ENGAGE_Y;
          bands[i]!.elapsedMs = 40; // t < 0.55 -> fade = 1.0, exact overlap
          bands[i]!.lifeMs = 340;
          bands[i]!.bright = false;
        }

        fxGfx.clear();
        scene.renderWorld(1);

        const strips = fxGfx.rects.filter(
          (r) => r.color === 0xfbbf24 && Math.abs(r.w - expectedW) < 0.01 && Math.abs(r.h - 2.2) < 0.01,
        );
        expect(strips.length, `k=${k} emits exactly ${k} overlapping throttled strips`).toBe(k);
        expect(fxGfx.strokePathCalls, `k=${k} uses zero strokePath`).toBe(0);

        // No dark 0x0d1015 backing rects emitted for throttled-only bands
        const bandBackings = fxGfx.rects.filter(
          (r) => r.color === 0x0d1015 && Math.abs(r.w - expectedW) < 0.01,
        );
        expect(bandBackings.length, `k=${k} throttled strips remain strictly unbacked`).toBe(0);

        const expectedAlpha = 0.14 / k;
        for (let s = 0; s < strips.length; s += 1) {
          expect(
            strips[s]!.alpha,
            `k=${k} strip[${s}] alpha scales to 0.14/${k}`,
          ).toBeCloseTo(expectedAlpha, 12);
        }

        // Composite all k overlapping strips sequentially in both float & 8-bit over every audit surface
        const fg = unpackHex(0xfbbf24);
        for (const surf of AUDIT_SURFACES) {
          const base = unpackHex(surf.hex);
          const baseLum = relLum(base);
          let curF: RgbTuple = base;
          let cur8: RgbTuple = base;
          for (let s = 0; s < strips.length; s += 1) {
            curF = blendFloat(fg, strips[s]!.alpha, curF);
            cur8 = blend8Bit(fg, strips[s]!.alpha, cur8);
          }
          const deltaF = Math.abs(relLum(curF) - baseLum);
          const delta8 = Math.abs(relLum(cur8) - baseLum);
          expect(
            deltaF,
            `k=${k} float composite |ΔL| over ${surf.label} (${deltaF.toFixed(4)}) must stay < ${MAX_THROTTLED_DELTA_L}`,
          ).toBeLessThan(MAX_THROTTLED_DELTA_L);
          expect(
            delta8,
            `k=${k} 8-bit composite |ΔL| over ${surf.label} (${delta8.toFixed(4)}) must stay < ${MAX_THROTTLED_DELTA_L}`,
          ).toBeLessThan(MAX_THROTTLED_DELTA_L);
        }
      }

      // Live rapid < 340ms spawnBlastBand saturation: 1 bright + 5 overlapping throttled strips
      scene.resetTransientWorldFxPools(false);
      for (let i = 0; i < 6; i += 1) {
        scene.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      }
      expect(bands.filter((b) => b.active && b.bright === true).length).toBe(1);
      expect(bands.filter((b) => b.active && b.bright === false).length).toBe(5);
      for (let i = 0; i < 6; i += 1) {
        bands[i]!.elapsedMs = 40;
      }
      fxGfx.clear();
      scene.renderWorld(1);
      const rapidThrottled = fxGfx.rects.filter(
        (r) =>
          r.color === 0xfbbf24 &&
          Math.abs(r.w - expectedW) < 0.01 &&
          Math.abs(r.h - 2.2) < 0.01 &&
          r.alpha < 0.5,
      );
      expect(rapidThrottled.length).toBe(5);
      for (const r of rapidThrottled) {
        expect(r.alpha).toBeCloseTo(0.14 / 5, 12);
      }

      // Zero-GC slot identity preserved
      for (let i = 0; i < originalRefs.length; i += 1) {
        expect(bands[i]).toBe(originalRefs[i]);
      }
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R129 / #84 Gap Coverage: Over-Ceiling blastBandBrightCooldownMs = 999 Clamped to 340
// ---------------------------------------------------------------------------

describe('[R129 / #84] Over-ceiling blastBandBrightCooldownMs (999) clamps cleanly to 340 in updateVisualEffects, resetTransientWorldFxPools(true), and spawnBlastBand', () => {
  it('3.1 clamps blastBandBrightCooldownMs = 999 to 340 so bright re-arms cleanly after 340ms', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const bands = scene.blastBands;

      // (a) updateVisualEffects: 0ms clamps 999 -> 340; 16ms clamps 999 -> 340 then decays to 324; +324ms reaches 0 and re-arms
      scene.resetTransientWorldFxPools(false);
      scene.blastBandBrightCooldownMs = 999;
      scene.updateVisualEffects(0, 0, 0);
      expect(scene.blastBandBrightCooldownMs, 'updateVisualEffects(0) clamps 999 -> 340').toBe(340);

      scene.blastBandBrightCooldownMs = 999;
      scene.updateVisualEffects(16, 16, 0);
      expect(
        scene.blastBandBrightCooldownMs,
        'updateVisualEffects(16) clamps 999 -> 340 before decaying to 324',
      ).toBeCloseTo(324, 5);
      scene.updateVisualEffects(324, 324, 0);
      expect(scene.blastBandBrightCooldownMs, '340ms total decay reaches 0 (not 659ms)').toBe(0);
      scene.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.bright, 'bright re-arms cleanly at 340ms after 999 clamp').toBe(true);

      // (b) resetTransientWorldFxPools(true): clamps 999 -> 340, blocks immediate bright, re-arms cleanly after 340ms
      scene.resetTransientWorldFxPools(false);
      scene.blastBandBrightCooldownMs = 999;
      scene.resetTransientWorldFxPools(true);
      expect(
        scene.blastBandBrightCooldownMs,
        'resetTransientWorldFxPools(true) clamps 999 -> 340',
      ).toBe(340);
      scene.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.bright, 'clamped 340ms cooldown still blocks immediate bright').toBe(false);
      scene.updateVisualEffects(340, 340, 0);
      expect(scene.blastBandBrightCooldownMs).toBe(0);
      scene.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.bright, 'bright re-arms cleanly after 340ms post-preserve-reset').toBe(true);

      // (c) Direct spawnBlastBand: clamps 999 -> 340 and throttles bright
      scene.resetTransientWorldFxPools(false);
      scene.blastBandBrightCooldownMs = 999;
      scene.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.bright, 'over-ceiling cooldown blocks bright on direct spawn').toBe(false);
      expect(
        scene.blastBandBrightCooldownMs,
        'direct spawnBlastBand clamps over-ceiling 999 -> 340',
      ).toBe(340);
    } finally {
      cleanup();
    }
  });
});
