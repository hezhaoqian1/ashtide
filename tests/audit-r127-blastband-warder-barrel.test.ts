import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TurretDelivery } from '../src/data/types.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import {
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AshlingShieldShatterPool,
  SHIELD_SHATTER_FLASH_EDGE_COLOR,
  SHIELD_SHATTER_LIFE_MS,
  SHIELD_SHATTER_RING_LIFE_MS,
  SHIELD_SHATTER_STEADY_EDGE_COLOR,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import { getTurretMuzzleTipAxial } from '../src/render/turretVisuals.ts';

// ---------------------------------------------------------------------------
// Shared Color, Luminance & Compositing Helpers
// ---------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function lerpHex(a: number, b: number, t: number): number {
  const c1 = unpackHex(a);
  const c2 = unpackHex(b);
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  const bl = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

const AUDIT_SURFACES_10: ReadonlyArray<readonly [string, Rgb]> = [
  ['#090c11', unpackHex(0x090c11)],
  ['#0d1015', unpackHex(0x0d1015)],
  ['#181c23', unpackHex(0x181c23)],
  ['#25282d', unpackHex(0x25282d)],
  ['#25282f', unpackHex(0x25282f)],
  ['#2f343e', unpackHex(0x2f343e)],
  ['#333845', unpackHex(0x333845)],
  ['#4e5460', unpackHex(0x4e5460)],
  ['#685434', unpackHex(0x685434)],
  ['#bc8025', unpackHex(0xbc8025)],
];

const AUDIT_SURFACES_11: ReadonlyArray<readonly [string, Rgb]> = [
  ...AUDIT_SURFACES_10,
  ['#fffdf7', unpackHex(0xfffdf7)],
];

const ROAD_CLIP = { minX: 48, maxX: 492, minY: 74, maxY: 820 } as const;

function makeBackedSurfaces(
  fade: number,
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
): ReadonlyArray<readonly [string, Rgb]> {
  const out: Array<readonly [string, Rgb]> = [];
  for (const [name, bg] of surfaces) {
    out.push([`direct:${name}`, bg]);
    out.push([`backedF:${name}`, blendFloat(0x0d1015, 0.86 * fade, bg)]);
    out.push([`backed8:${name}`, blend8Bit(0x0d1015, 0.86 * fade, bg)]);
  }
  return out;
}

function assert101StepZeroDrops(
  label: string,
  sampleAtPct: (pct: number) => { readonly color: number; readonly alpha: number },
  surfaces: ReadonlyArray<readonly [string, Rgb]>,
): void {
  const prevF = surfaces.map(() => -1);
  const prev8 = surfaces.map(() => -1);
  let prevRaw = -1;

  for (let pct = 0; pct <= 100; pct += 1) {
    const sample = sampleAtPct(pct);
    const rawL = relLum(unpackHex(sample.color));
    if (pct > 0) {
      expect(rawL, `${label} raw luminance ${pct - 1}%->${pct}%`).toBeGreaterThanOrEqual(
        prevRaw - 1e-12,
      );
    }
    prevRaw = rawL;

    for (let si = 0; si < surfaces.length; si += 1) {
      const [sName, bg] = surfaces[si]!;
      const lF = relLum(blendFloat(sample.color, sample.alpha, bg));
      const l8 = relLum(blend8Bit(sample.color, sample.alpha, bg));
      if (pct > 0) {
        expect(
          lF,
          `${label} float monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevF[si]! - 1e-12);
        expect(
          l8,
          `${label} 8-bit monotonic over ${sName} @${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8[si]! - 1e-12);
      }
      prevF[si] = lF;
      prev8[si] = l8;
    }
  }
}

// ---------------------------------------------------------------------------
// Recording Spies (WebGL, Canvas2D, Scene Harness)
// ---------------------------------------------------------------------------

interface RecordedDraw {
  readonly kind: 'tri' | 'rect' | 'poly';
  readonly color: number;
  readonly alpha: number;
}

class SpyWebGLGraphics implements AshlingVisualGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  fillTriangle(): this {
    this.draws.push({ kind: 'tri', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SpyCanvas2DGraphics implements AshlingVisualGraphicsLike {
  readonly draws: RecordedDraw[] = [];
  readonly styles: Array<{ readonly color: number; readonly alpha: number }> = [];
  strokePathCalls = 0;
  private curColor = 0;
  private curAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.curColor = color >>> 0;
    this.curAlpha = alpha;
    this.styles.push({ color: this.curColor, alpha });
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.draws.push({ kind: 'rect', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(): this {
    return this;
  }

  lineTo(): this {
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    this.draws.push({ kind: 'poly', color: this.curColor, alpha: this.curAlpha });
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }

  clear(): void {
    this.draws.length = 0;
    this.styles.length = 0;
    this.strokePathCalls = 0;
    this.curColor = 0;
    this.curAlpha = 1;
  }
}

class SceneRecordingGfx {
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
      setScroll() {},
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
    graphics: () => new SceneRecordingGfx(),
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

async function createInitializedScene(): Promise<{
  readonly mod: Awaited<ReturnType<typeof importSceneModule>>;
  readonly scene: Record<string, unknown>;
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
  const scene = instance as unknown as Record<string, unknown>;
  (scene['create'] as () => void).call(scene);
  const sim = scene['sim'] as SimState & { phase: string };
  sim.phase = 'combat';
  scene['accessibility'] = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    shakeIntensity: 1,
    reducedMotion: false,
  } satisfies AccessibilitySettings;

  const cleanup = () => {
    (scene['events'] as MockEventEmitter).emit('shutdown');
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

  return { mod, scene, cleanup };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. R127-1 [P1]: spawnBlastBand Pool-Saturation & Short-Life 340ms Interlock
// ---------------------------------------------------------------------------

describe('[R127-1 · P1] spawnBlastBand closes pool-saturation and short-life 340ms anti-strobe bypasses', () => {
  it('1.1 blocks bright curtain when replacing an active bright oldest slot under full-pool saturation (< 340ms) and caps repeated 60ms barrage strictly <= 3.0 Hz', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const bands = scene['blastBands'] as BlastBandRecord[];
      expect(bands.length).toBeGreaterThanOrEqual(6);
      const spawnBlastBand = scene['spawnBlastBand'] as (
        leftX: number,
        rightX: number,
        startY: number,
        endY: number,
        lifeMs: number,
        bright?: boolean,
      ) => void;
      const updateVisualEffects = scene['updateVisualEffects'] as (
        rawDtMs: number,
        effDtMs: number,
        frozenDtMs: number,
      ) => void;

      // Case A: All 6 slots full, bands[0] is sole active bright slot at elapsedMs = 60ms (< 340ms)
      // Even if cooldown were manually cleared to 0, replacing bands[0] MUST NOT emit bright=true
      scene['blastBandBrightCooldownMs'] = 0;
      for (let i = 0; i < bands.length; i += 1) {
        bands[i]!.active = true;
        bands[i]!.elapsedMs = 40;
        bands[i]!.lifeMs = 340;
        bands[i]!.bright = false;
      }
      bands[0]!.elapsedMs = 60;
      bands[0]!.bright = true;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.elapsedMs).toBe(0);
      expect(
        bands[0]!.bright,
        'replacing oldest active bright slot at elapsedMs=60ms (< 340ms) MUST downgrade to bright=false',
      ).toBe(false);

      // Case B: Same pool-saturation scenario at elapsedMs = 200ms (< 340ms)
      scene['blastBandBrightCooldownMs'] = 0;
      for (let i = 0; i < bands.length; i += 1) {
        bands[i]!.active = true;
        bands[i]!.elapsedMs = 40;
        bands[i]!.lifeMs = 340;
        bands[i]!.bright = false;
      }
      bands[0]!.elapsedMs = 200;
      bands[0]!.bright = true;
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.elapsedMs).toBe(0);
      expect(
        bands[0]!.bright,
        'replacing oldest active bright slot at elapsedMs=200ms (< 340ms) MUST downgrade to bright=false',
      ).toBe(false);

      // Case C: Continuous 60ms full-pool barrage across 1200ms -> bright curtains spaced >= 340ms (<= 2.94 Hz)
      (scene['resetTransientWorldFxPools'] as (preserve?: boolean) => void).call(scene, false);
      const brightOnsetsMs: number[] = [];
      let clockMs = 0;
      for (let step = 0; step <= 20; step += 1) {
        if (step > 0) {
          updateVisualEffects.call(scene, 60, 60, 0);
          clockMs += 60;
        }
        // Saturate pool with 2 spawns per 60ms tick so pool stays completely full
        for (let k = 0; k < 2; k += 1) {
          spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
        }
        const freshBrightCount = bands.filter(
          (b) => b.active && b.elapsedMs === 0 && b.bright === true,
        ).length;
        expect(freshBrightCount, `at most 1 fresh bright curtain at t=${clockMs}ms`).toBeLessThanOrEqual(1);
        if (freshBrightCount === 1) {
          brightOnsetsMs.push(clockMs);
        }
      }
      expect(brightOnsetsMs.length).toBeGreaterThanOrEqual(3);
      for (let i = 1; i < brightOnsetsMs.length; i += 1) {
        const spacing = brightOnsetsMs[i]! - brightOnsetsMs[i - 1]!;
        expect(
          spacing,
          `WCAG 2.1 SC 2.3.1: bright onset spacing (${spacing}ms) must be >= 340ms`,
        ).toBeGreaterThanOrEqual(340);
      }
    } finally {
      cleanup();
    }
  });

  it('1.2 blocks short-life (lifeMs=200 < 340) expiration bypass via persistent blastBandBrightCooldownMs and re-arms cleanly at 340ms', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const bands = scene['blastBands'] as BlastBandRecord[];
      const spawnBlastBand = scene['spawnBlastBand'] as (
        leftX: number,
        rightX: number,
        startY: number,
        endY: number,
        lifeMs: number,
        bright?: boolean,
      ) => void;
      const updateVisualEffects = scene['updateVisualEffects'] as (
        rawDtMs: number,
        effDtMs: number,
        frozenDtMs: number,
      ) => void;
      const resetPools = scene['resetTransientWorldFxPools'] as (preserve?: boolean) => void;

      resetPools.call(scene, false);
      expect(scene['blastBandBrightCooldownMs']).toBe(0);

      // t = 0ms: spawn bright short-lived band (lifeMs = 200ms)
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.active).toBe(true);
      expect(bands[0]!.bright).toBe(true);
      expect(scene['blastBandBrightCooldownMs']).toBe(340);

      // t = 210ms: band has expired (active === false), but 130ms of refractory cooldown remains
      updateVisualEffects.call(scene, 210, 210, 0);
      expect(bands.some((b) => b.active)).toBe(false);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(130, 5);

      // t = 210ms (4.76 Hz): spawn MUST downgrade to bright=false despite 0 active bands
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.active).toBe(true);
      expect(
        bands[0]!.bright,
        'short-life expired band at 210ms (< 340ms) MUST stay bright=false',
      ).toBe(false);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(130, 5);

      // t = 339ms: 1ms remaining -> still blocked
      updateVisualEffects.call(scene, 129, 129, 0);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(1, 5);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[1]!.bright, '339ms (< 340ms) still blocks bright').toBe(false);

      // t = 340ms: cooldown reaches 0 -> re-arms bright=true cleanly
      updateVisualEffects.call(scene, 1, 1, 0);
      expect(scene['blastBandBrightCooldownMs']).toBe(0);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[2]!.bright, 'exact 340ms re-arms bright=true').toBe(true);
      expect(scene['blastBandBrightCooldownMs']).toBe(340);
    } finally {
      cleanup();
    }
  });

  it('1.3 preserves cooldown on resetTransientWorldFxPools(true), resets on false/shutdown, fails closed on NaN/±Infinity/<0, resists extreme dtMs & hitstop, and stays zero-GC', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const bands = scene['blastBands'] as BlastBandRecord[];
      const originalRefs = bands.slice();
      const spawnBlastBand = scene['spawnBlastBand'] as (
        leftX: number,
        rightX: number,
        startY: number,
        endY: number,
        lifeMs: number,
        bright?: boolean,
      ) => void;
      const updateVisualEffects = scene['updateVisualEffects'] as (
        rawDtMs: number,
        effDtMs: number,
        frozenDtMs: number,
      ) => void;
      const resetPools = scene['resetTransientWorldFxPools'] as (preserve?: boolean) => void;

      resetPools.call(scene, false);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      updateVisualEffects.call(scene, 100, 100, 0);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(240, 5);

      // preserveCooldown = true keeps 240ms lock even after active bands are cleared
      resetPools.call(scene, true);
      expect(bands.some((b) => b.active)).toBe(false);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(240, 5);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      expect(bands[0]!.bright).toBe(false);

      // preserveCooldown = false clears lock to 0
      resetPools.call(scene, false);
      expect(scene['blastBandBrightCooldownMs']).toBe(0);

      // Hostile non-finite & negative cooldowns (NaN, +Infinity, -Infinity, -5) fail closed
      // and heal immediately across spawnBlastBand, updateVisualEffects, and resetTransientWorldFxPools(true)
      for (const badCd of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -5,
      ] as const) {
        // (a) Direct spawnBlastBand: blocks bright & immediately heals cooldown to 340
        resetPools.call(scene, false);
        scene['blastBandBrightCooldownMs'] = badCd;
        spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
        expect(bands[0]!.bright, `spawnBlastBand(${String(badCd)}) fails closed`).toBe(false);
        expect(
          scene['blastBandBrightCooldownMs'],
          `spawnBlastBand(${String(badCd)}) immediately heals to 340`,
        ).toBe(340);
        updateVisualEffects.call(scene, 16, 16, 0);
        expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(324, 5);

        // (b) Direct updateVisualEffects: heals to 340 before decaying (never snaps <0 to 0)
        resetPools.call(scene, false);
        scene['blastBandBrightCooldownMs'] = badCd;
        updateVisualEffects.call(scene, 16, 16, 0);
        expect(
          scene['blastBandBrightCooldownMs'],
          `updateVisualEffects(${String(badCd)}) heals to 340 then decays to 324`,
        ).toBeCloseTo(324, 5);
        spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
        expect(bands[0]!.bright, `post-update spawn(${String(badCd)}) stays throttled`).toBe(false);

        // (c) Direct resetTransientWorldFxPools(true): fails closed to 340 (never snaps to 0)
        resetPools.call(scene, false);
        scene['blastBandBrightCooldownMs'] = badCd;
        resetPools.call(scene, true);
        expect(
          scene['blastBandBrightCooldownMs'],
          `resetTransientWorldFxPools(true) with ${String(badCd)} fails closed to 340`,
        ).toBe(340);
        spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
        expect(
          bands[0]!.bright,
          `post-preserve-reset spawn(${String(badCd)}) fails closed`,
        ).toBe(false);
      }

      // Extreme dtMs (NaN / +Infinity / -Infinity / -1 / 1e9) must never bypass 340ms cooldown
      resetPools.call(scene, false);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(scene['blastBandBrightCooldownMs']).toBe(340);
      for (const badDt of [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -1,
        1e9,
      ] as const) {
        updateVisualEffects.call(scene, badDt, badDt, 0);
        expect(
          scene['blastBandBrightCooldownMs'],
          `extreme dtMs=${String(badDt)} leaves 340ms cooldown intact`,
        ).toBe(340);
      }
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[1]!.bright, 'extreme dtMs cannot unlock bright band').toBe(false);

      // Hitstop (effDtMs = 0): real wall-clock rawDtMs decays strobe cooldown while active band stays frozen
      // and active bright band still prevents overlapping bright burst even once cooldown hits 0
      resetPools.call(scene, false);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[0]!.bright).toBe(true);
      updateVisualEffects.call(scene, 0, 0, 0);
      expect(scene['blastBandBrightCooldownMs']).toBe(340);
      updateVisualEffects.call(scene, 16, 0, 16);
      expect(bands[0]!.active).toBe(true);
      expect(bands[0]!.elapsedMs, 'hitstop keeps active band visual frozen').toBe(0);
      expect(scene['blastBandBrightCooldownMs']).toBeCloseTo(324, 5);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(bands[1]!.bright, 'mid-hitstop spawn stays throttled').toBe(false);
      updateVisualEffects.call(scene, 324, 0, 324);
      expect(scene['blastBandBrightCooldownMs']).toBe(0);
      expect(bands[0]!.active).toBe(true);
      expect(bands[0]!.elapsedMs).toBe(0);
      spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 200, true);
      expect(
        bands[2]!.bright,
        'active frozen bright band still blocks overlapping bright band during extended hitstop',
      ).toBe(false);

      // Zero-GC slot reuse across 100 spawns
      for (let i = 0; i < 100; i += 1) {
        spawnBlastBand.call(scene, ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
      }
      expect(bands.length).toBe(originalRefs.length);
      for (let i = 0; i < originalRefs.length; i += 1) {
        expect(bands[i]).toBe(originalRefs[i]);
      }

      // Shutdown resets cooldown to 0
      (scene['events'] as MockEventEmitter).emit('shutdown');
      expect(scene['blastBandBrightCooldownMs']).toBe(0);
    } finally {
      cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 2. R127-5 [P2]: AshlingShieldShatterPool warder Late-Fade & aegis Temporal Pop
// ---------------------------------------------------------------------------

describe('[R127-5 · P2] AshlingShieldShatterPool eliminates warder late-fade 8-bit inversions and aegis fade=0.45 temporal pop', () => {
  it('2.1 warder bright ring & shard bevel achieve 0 float & 0 8-bit drops across full lifecycle x 101 Flash steps x 11 surfaces (incl. #25282d, #bc8025, #fffdf7 & Pass-0 backed) while preserving exact ms=0 contract and WebGL/Canvas2D parity', () => {
    const wgl = new SpyWebGLGraphics();
    const c2d = new SpyCanvas2DGraphics();
    const timestamps = [0, 24, 60, 100, 120, 154, 180, 210, 225, 230, 250, 280, 288] as const;

    for (const ms of timestamps) {
      const pool = new AshlingShieldShatterPool();
      pool.triggerShieldShatter(270, 360, 20, 'warder');
      if (ms > 0) {
        pool.update(ms);
      }
      const ringFade =
        ms < SHIELD_SHATTER_RING_LIFE_MS
          ? Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15)
          : 0;
      const shardFade = Math.pow(1 - ms / SHIELD_SHATTER_LIFE_MS, 1.15);

      if (ms < SHIELD_SHATTER_RING_LIFE_MS && 0.88 * ringFade > 0.02) {
        assert101StepZeroDrops(
          `warder.brightRing(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const ringDraw = wgl.draws.find((d) => d.color !== 0x0d1015)!;
            expect(ringDraw, `warder ring present at ms=${ms}, pct=${pct}`).toBeDefined();
            if (pct === 0) {
              expect(ringDraw.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
            } else if (ms === 0 && pct === 100) {
              expect(ringDraw.color).toBe(ASH_WARDER_FLASH_TEAL_HEX);
            }
            return { color: ringDraw.color, alpha: ringDraw.alpha };
          },
          makeBackedSurfaces(ringFade, AUDIT_SURFACES_11),
        );
      }

      if (shardFade > 0.02) {
        assert101StepZeroDrops(
          `warder.brightEdge(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            expect(wgl.strokePathCalls).toBe(0);
            const edgeDraw = wgl.draws[wgl.draws.length - 1]!;
            expect(edgeDraw, `warder edge present at ms=${ms}, pct=${pct}`).toBeDefined();
            if (pct === 0) {
              expect(edgeDraw.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
            } else if (ms === 0 && pct === 100) {
              expect(edgeDraw.color).toBe(ASH_WARDER_FLASH_TEAL_HEX);
            }
            return { color: edgeDraw.color, alpha: edgeDraw.alpha };
          },
          makeBackedSurfaces(shardFade, AUDIT_SURFACES_11),
        );
      }

      wgl.clear();
      c2d.clear();
      pool.draw(wgl, true, 0.5, ROAD_CLIP);
      pool.draw(c2d, true, 0.5, ROAD_CLIP);
      expect(wgl.styles, `warder WebGL/Canvas2D parity at ms=${ms}`).toEqual(c2d.styles);
    }

    // Throttled warder ring & edge also stay 0-drop across full lifecycle x 11 surfaces (incl. #fffdf7)
    // for single (cnt=1) AND stacked (cnt=2, 4, 8) bursts while respecting <= 0.085 |ΔL| WCAG 2.3.1 budget
    for (const cnt of [1, 2, 4, 8] as const) {
      const throtTimestamps =
        cnt === 1
          ? ([0, 1, 2, 4, 8, 12, 60, 120, 180, 227, 278] as const)
          : ([0, 12, 60, 120, 180, 227, 278] as const);
      for (const ms of throtTimestamps) {
        const throt = new AshlingShieldShatterPool();
        throt.notifyExternalBrightBurst(340);
        for (let k = 0; k < cnt; k += 1) {
          throt.triggerShieldShatter(270, 360, 20, 'warder');
        }
        expect(throt.getActiveCount()).toBe(cnt);
        expect(throt.getBrightActiveCount()).toBe(0);
        if (ms > 0) {
          throt.update(ms);
        }
        const ringFade =
          ms < SHIELD_SHATTER_RING_LIFE_MS
            ? Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15)
            : 0;
        const shardFade = Math.pow(1 - ms / SHIELD_SHATTER_LIFE_MS, 1.15);

        if (ms < SHIELD_SHATTER_RING_LIFE_MS && (0.1 / cnt) * ringFade > 0.004) {
          assert101StepZeroDrops(
            `warder.throttledRing(cnt=${cnt},ms=${ms})`,
            (pct) => {
              wgl.clear();
              throt.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
              expect(wgl.strokePathCalls).toBe(0);
              const tri = wgl.draws[0]!;
              expect(tri, `throttled ring present cnt=${cnt}, ms=${ms}`).toBeDefined();
              if (pct === 0) {
                expect(tri.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
              } else if (ms === 0 && pct === 100) {
                expect(tri.color).toBe(cnt === 1 ? ASH_WARDER_FLASH_TEAL_HEX : 0x38d4bf);
              }
              return { color: tri.color, alpha: tri.alpha };
            },
            AUDIT_SURFACES_11,
          );
        }
        if (shardFade > 0.02 && (0.095 / cnt) * shardFade > 0.004) {
          assert101StepZeroDrops(
            `warder.throttledEdge(cnt=${cnt},ms=${ms})`,
            (pct) => {
              wgl.clear();
              throt.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
              expect(wgl.strokePathCalls).toBe(0);
              const tri = wgl.draws[wgl.draws.length - 1]!;
              expect(tri, `throttled edge present cnt=${cnt}, ms=${ms}`).toBeDefined();
              if (pct === 0) {
                expect(tri.color).toBe(ASH_WARDER_STEADY_TEAL_HEX);
              } else if (ms === 0 && pct === 100) {
                expect(tri.color).toBe(cnt === 1 ? ASH_WARDER_FLASH_TEAL_HEX : 0x38d4bf);
              }
              return { color: tri.color, alpha: tri.alpha };
            },
            AUDIT_SURFACES_11,
          );
        }
      }
    }

    // Exact ms=0 quarter-tier & peak-alpha contract untouched
    const warder0 = new AshlingShieldShatterPool();
    warder0.triggerShieldShatter(270, 360, 20, 'warder');
    for (const q of [0, 0.05, 0.25, 0.5, 0.75, 1.0] as const) {
      wgl.clear();
      warder0.draw(wgl, q > 0, q, ROAD_CLIP);
      const ring = wgl.draws.find((d) => d.color !== 0x0d1015)!;
      const edge = wgl.draws[wgl.draws.length - 1]!;
      const expectedHex =
        q > 0 ? lerpHex(ASH_WARDER_STEADY_TEAL_HEX, ASH_WARDER_FLASH_TEAL_HEX, q) : ASH_WARDER_STEADY_TEAL_HEX;
      expect(ring.color, `warder ms=0 ring @${q}`).toBe(expectedHex);
      expect(edge.color, `warder ms=0 edge @${q}`).toBe(expectedHex);
      expect(ring.alpha).toBeCloseTo(0.88 + 0.1 * q, 5);
      expect(edge.alpha).toBeCloseTo(0.88 + 0.08 * q, 5);
    }
  });

  it('2.2 aegis eliminates the fade=0.45 temporal pop (0 upward jumps on #25282f, |d2L| < 0.002) while preserving 0 float/8-bit drops across 11 surfaces and exact 26.2 ms=0 contract', () => {
    const wgl = new SpyWebGLGraphics();
    const bgAsphalt = unpackHex(0x25282f);
    const bgHazard = unpackHex(0xbc8025);

    // 1. Temporal smoothness audit across EVERY 1ms frame on ring (0..239) and shard edge (0..299)
    // Sample Flash tiers including former worst-pop tiers 35%, 40%, 60%, 83%, 100%
    const flashPcts = [0, 5, 15, 25, 35, 40, 50, 60, 75, 83, 90, 98, 100] as const;

    for (const pct of flashPcts) {
      const pool = new AshlingShieldShatterPool();
      pool.triggerShieldShatter(270, 360, 20, 'aegis');

      const ringAsph: number[] = [];
      const ringHaz: number[] = [];
      const ringBackedHaz: number[] = [];
      const edgeAsph: number[] = [];
      const edgeHaz: number[] = [];

      for (let ms = 0; ms < SHIELD_SHATTER_LIFE_MS; ms += 1) {
        if (ms > 0) {
          pool.update(1);
        }
        wgl.clear();
        pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
        const nonBack = wgl.draws.filter((d) => d.color !== 0x0d1015);
        if (ms < SHIELD_SHATTER_RING_LIFE_MS) {
          const ringFade = Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15);
          if (nonBack.length > 32) {
            const rDraw = nonBack[0]!;
            ringAsph.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgAsphalt)));
            ringHaz.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgHazard)));
            ringBackedHaz.push(
              relLum(
                blendFloat(
                  rDraw.color,
                  rDraw.alpha,
                  blendFloat(0x0d1015, 0.86 * ringFade, bgHazard),
                ),
              ),
            );
          }
        }
        if (nonBack.length > 0) {
          const eDraw = nonBack[nonBack.length - 1]!;
          edgeAsph.push(relLum(blendFloat(eDraw.color, eDraw.alpha, bgAsphalt)));
          edgeHaz.push(relLum(blendFloat(eDraw.color, eDraw.alpha, bgHazard)));
        }
      }

      // Zero upward pop on asphalt (#25282f) across every single 1ms step!
      for (let i = 1; i < ringAsph.length; i += 1) {
        expect(
          ringAsph[i]!,
          `aegis ring temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(ringAsph[i - 1]! + 1e-12);
      }
      for (let i = 1; i < edgeAsph.length; i += 1) {
        expect(
          edgeAsph[i]!,
          `aegis edge temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(edgeAsph[i - 1]! + 1e-12);
      }

      // Smooth second derivative (no step cliff at fade=0.45 or anywhere else!)
      for (const [seriesName, series] of [
        ['ring:#25282f', ringAsph],
        ['ring:#bc8025', ringHaz],
        ['ring:backed#bc8025', ringBackedHaz],
        ['edge:#25282f', edgeAsph],
        ['edge:#bc8025', edgeHaz],
      ] as const) {
        for (let i = 2; i < series.length; i += 1) {
          const dPrev = series[i - 1]! - series[i - 2]!;
          const dCur = series[i]! - series[i - 1]!;
          expect(
            Math.abs(dCur - dPrev),
            `aegis ${seriesName} temporal kink |d2L| @pct=${pct}, ms=${i}`,
          ).toBeLessThan(0.002);
        }
      }
    }

    // 2. Zero float & 0 8-bit drops across 11 surfaces (including #fffdf7) at critical timestamps
    for (const ms of [0, 60, 118, 120, 122, 154, 192, 226, 250, 288] as const) {
      const pool = new AshlingShieldShatterPool();
      pool.triggerShieldShatter(270, 360, 20, 'aegis');
      if (ms > 0) {
        pool.update(ms);
      }
      const ringFade =
        ms < SHIELD_SHATTER_RING_LIFE_MS
          ? Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15)
          : 0;
      const shardFade = Math.pow(1 - ms / SHIELD_SHATTER_LIFE_MS, 1.15);

      if (ms < SHIELD_SHATTER_RING_LIFE_MS && 0.88 * ringFade > 0.02) {
        assert101StepZeroDrops(
          `aegis.brightRing(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            const ring = wgl.draws.find((d) => d.color !== 0x0d1015)!;
            if (pct === 0) expect(ring.color).toBe(SHIELD_SHATTER_STEADY_EDGE_COLOR);
            if (pct === 100) expect(ring.color).toBe(SHIELD_SHATTER_FLASH_EDGE_COLOR);
            return { color: ring.color, alpha: ring.alpha };
          },
          makeBackedSurfaces(ringFade, AUDIT_SURFACES_11),
        );
      }
      if (shardFade > 0.02) {
        assert101StepZeroDrops(
          `aegis.brightEdge(ms=${ms})`,
          (pct) => {
            wgl.clear();
            pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
            const edge = wgl.draws[wgl.draws.length - 1]!;
            if (pct === 0) expect(edge.color).toBe(SHIELD_SHATTER_STEADY_EDGE_COLOR);
            if (pct === 100) expect(edge.color).toBe(SHIELD_SHATTER_FLASH_EDGE_COLOR);
            return { color: edge.color, alpha: edge.alpha };
          },
          makeBackedSurfaces(shardFade, AUDIT_SURFACES_11),
        );
      }
    }

    // 3. Exact 26.2 contract at ms=0 (including effFlash = 0.05)
    const aegis0 = new AshlingShieldShatterPool();
    aegis0.triggerShieldShatter(270, 360, 20, 'aegis');
    wgl.clear();
    aegis0.draw(wgl, true, 0.05, ROAD_CLIP);
    const ring05 = wgl.draws.find((d) => d.color !== 0x0d1015)!;
    const edge05 = wgl.draws[wgl.draws.length - 1]!;
    expect(ring05.color).toBe(
      lerpHex(SHIELD_SHATTER_STEADY_EDGE_COLOR, SHIELD_SHATTER_FLASH_EDGE_COLOR, 0.05),
    );
    expect(ring05.alpha).toBeCloseTo(0.885, 5);
    expect(edge05.alpha).toBeCloseTo(0.884, 5);
  });

  it('2.3 warder bright & throttled C0 temporal smoothness (|d2L| < 0.002) and Pass-0/Pass-1 ring cutoff symmetry (0 orphan backing, 0 unbacked ring)', () => {
    const wgl = new SpyWebGLGraphics();
    const bgAsphalt = unpackHex(0x25282f);
    const bgHazard = unpackHex(0xbc8025);
    const bgWhite = unpackHex(0xfffdf7);

    for (const pct of [0, 35, 50, 75, 100] as const) {
      const pool = new AshlingShieldShatterPool();
      pool.triggerShieldShatter(270, 360, 20, 'warder');
      const ringLums: number[] = [];
      for (let ms = 0; ms < SHIELD_SHATTER_RING_LIFE_MS; ms += 1) {
        if (ms > 0) {
          pool.update(1);
        }
        wgl.clear();
        pool.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
        const backCount = wgl.draws.filter((d) => d.color === 0x0d1015).length;
        const fgCount = wgl.draws.length - backCount;
        // Ring adds 32 backing tris AND 32 foreground tris; shards add 8 backing + 24 fg
        const hasBackRing = backCount === 40;
        const hasFgRing = fgCount === 56;
        expect(hasBackRing, `warder Pass-0/Pass-1 ring symmetry @pct=${pct}, ms=${ms}`).toBe(
          hasFgRing,
        );
        if (hasFgRing) {
          const rDraw = wgl.draws.find((d) => d.color !== 0x0d1015)!;
          ringLums.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgAsphalt)));
        }
      }
      for (let i = 1; i < ringLums.length; i += 1) {
        expect(ringLums[i]!).toBeLessThanOrEqual(ringLums[i - 1]! + 1e-12);
      }
      for (let i = 2; i < ringLums.length; i += 1) {
        const dPrev = ringLums[i - 1]! - ringLums[i - 2]!;
        const dCur = ringLums[i]! - ringLums[i - 1]!;
        expect(Math.abs(dCur - dPrev)).toBeLessThan(0.002);
      }
    }

    // Throttled warder C0 temporal smoothness across every 1ms frame (ring 0..239 & edge 0..299)
    // over #25282f, #bc8025, and #fffdf7 (zero fade>=1 step discontinuity)
    for (const pct of [0, 25, 50, 75, 100] as const) {
      const throt = new AshlingShieldShatterPool();
      throt.notifyExternalBrightBurst(340);
      throt.triggerShieldShatter(270, 360, 20, 'warder');

      const ringAsph: number[] = [];
      const ringHaz: number[] = [];
      const ringWhite: number[] = [];
      const edgeAsph: number[] = [];
      const edgeHaz: number[] = [];
      const edgeWhite: number[] = [];

      for (let ms = 0; ms < SHIELD_SHATTER_LIFE_MS; ms += 1) {
        if (ms > 0) {
          throt.update(1);
        }
        wgl.clear();
        throt.draw(wgl, pct > 0, pct / 100, ROAD_CLIP);
        const ringFade =
          ms < SHIELD_SHATTER_RING_LIFE_MS
            ? Math.pow(1 - ms / SHIELD_SHATTER_RING_LIFE_MS, 1.15)
            : 0;
        const shardFade = Math.pow(1 - ms / SHIELD_SHATTER_LIFE_MS, 1.15);
        const hasRing = ms < SHIELD_SHATTER_RING_LIFE_MS && 0.1 * ringFade > 0.004;
        const hasEdge = shardFade > 0.02 && 0.095 * shardFade > 0.004;
        if (hasRing) {
          const rDraw = wgl.draws[0]!;
          ringAsph.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgAsphalt)));
          ringHaz.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgHazard)));
          ringWhite.push(relLum(blendFloat(rDraw.color, rDraw.alpha, bgWhite)));
        }
        if (hasEdge) {
          const eDraw = wgl.draws[wgl.draws.length - 1]!;
          edgeAsph.push(relLum(blendFloat(eDraw.color, eDraw.alpha, bgAsphalt)));
          edgeHaz.push(relLum(blendFloat(eDraw.color, eDraw.alpha, bgHazard)));
          edgeWhite.push(relLum(blendFloat(eDraw.color, eDraw.alpha, bgWhite)));
        }
      }

      for (let i = 1; i < ringAsph.length; i += 1) {
        expect(
          ringAsph[i]!,
          `throttled warder ring temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(ringAsph[i - 1]! + 1e-12);
      }
      for (let i = 1; i < edgeAsph.length; i += 1) {
        expect(
          edgeAsph[i]!,
          `throttled warder edge temporal pop on #25282f @pct=${pct}, ms=${i}`,
        ).toBeLessThanOrEqual(edgeAsph[i - 1]! + 1e-12);
      }
      for (const [seriesName, series] of [
        ['throtRing:#25282f', ringAsph],
        ['throtRing:#bc8025', ringHaz],
        ['throtRing:#fffdf7', ringWhite],
        ['throtEdge:#25282f', edgeAsph],
        ['throtEdge:#bc8025', edgeHaz],
        ['throtEdge:#fffdf7', edgeWhite],
      ] as const) {
        for (let i = 2; i < series.length; i += 1) {
          const dPrev = series[i - 1]! - series[i - 2]!;
          const dCur = series[i]! - series[i - 1]!;
          expect(
            Math.abs(dCur - dPrev),
            `throttled warder ${seriesName} temporal kink |d2L| @pct=${pct}, ms=${i}`,
          ).toBeLessThan(0.002);
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. R127-6 [P2]: resolveActiveTurretBarrelLength 6/6 SSOT Sync
// ---------------------------------------------------------------------------

describe('[R127-6 · P2] resolveActiveTurretBarrelLength delegates 6/6 to getTurretMuzzleTipAxial SSOT', () => {
  it('3.1 returns exact getTurretMuzzleTipAxial(delivery, 0) for all 6 deliveries including pierce_slug (49.5) and escalating_lance (53.5)', async () => {
    const mod = await importSceneModule();
    const fakeScene = Object.create(mod.AshtideScene.prototype) as unknown as {
      sim: { turret: { spec: { delivery?: TurretDelivery } } };
      resolveActiveTurretBarrelLength(): number;
    };

    const cases: readonly { readonly delivery: TurretDelivery | undefined; readonly expected: number }[] = [
      { delivery: 'rapid_stream', expected: 38.8 },
      { delivery: undefined, expected: 38.8 },
      { delivery: 'returning_blade', expected: 40.2 },
      { delivery: 'breach_scatter', expected: 37.6 },
      { delivery: 'delayed_mortar', expected: 36.7 },
      { delivery: 'pierce_slug', expected: 49.5 },
      { delivery: 'escalating_lance', expected: 53.5 },
    ];

    for (const tc of cases) {
      fakeScene.sim = { turret: { spec: { delivery: tc.delivery } } };
      const resolved = fakeScene.resolveActiveTurretBarrelLength();
      const ssot = getTurretMuzzleTipAxial(tc.delivery ?? 'rapid_stream', 0);
      expect(resolved, `delivery=${String(tc.delivery)} matches expected`).toBeCloseTo(
        tc.expected,
        6,
      );
      expect(resolved, `delivery=${String(tc.delivery)} matches getTurretMuzzleTipAxial SSOT`).toBe(
        ssot,
      );
    }
  });

  it('3.2 live overheat recovery feeds 49.5 (pierce_slug) and 53.5 (escalating_lance) into overheatRecoveryFx', async () => {
    const { scene, cleanup } = await createInitializedScene();
    try {
      const sim = scene['sim'] as SimState;
      const consumeSimEvents = scene['consumeSimEvents'] as (events: readonly SimEvent[]) => void;
      const overheatRecoveryFx = scene['overheatRecoveryFx'] as {
        clear(): void;
        getSnapshot(): { barrelLength: number } | null;
      };
      const turretMutable = sim.turret as unknown as {
        aimAngle: number;
        spec: SimState['turret']['spec'];
      };

      for (const [delivery, expected] of [
        ['pierce_slug', 49.5],
        ['escalating_lance', 53.5],
      ] as const) {
        turretMutable.spec = { ...sim.turret.spec, delivery };
        turretMutable.aimAngle = -Math.PI / 2;
        overheatRecoveryFx.clear();
        consumeSimEvents.call(scene, [{ type: 'overheat', tick: 40, entered: false } as SimEvent]);
        expect(
          overheatRecoveryFx.getSnapshot()?.barrelLength,
          `${delivery} overheatRecoveryFx barrelLength`,
        ).toBeCloseTo(expected, 4);
      }
    } finally {
      cleanup();
    }
  });
});
