import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const { MockSceneBase, MockWebGLGraphics } = vi.hoisted(() => {
  class MockEventEmitter {
    private readonly listeners = new Map<string, Array<{ fn: ListenerFn; once: boolean }>>();

    public on(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: false });
      this.listeners.set(event, list);
      return this;
    }

    public once(event: string, fn: ListenerFn): this {
      const list = this.listeners.get(event) ?? [];
      list.push({ fn, once: true });
      this.listeners.set(event, list);
      return this;
    }

    public off(event: string, fn?: ListenerFn): this {
      if (fn === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const list = this.listeners.get(event);
      if (list !== undefined) {
        const next = list.filter((entry) => entry.fn !== fn);
        if (next.length === 0) this.listeners.delete(event);
        else this.listeners.set(event, next);
      }
      return this;
    }

    public emit(event: string, ...args: readonly unknown[]): void {
      const list = this.listeners.get(event);
      if (list === undefined) return;
      const snapshot = [...list];
      const remaining = list.filter((entry) => !entry.once);
      if (remaining.length === 0) this.listeners.delete(event);
      else this.listeners.set(event, remaining);
      for (let i = 0; i < snapshot.length; i += 1) {
        snapshot[i]!.fn(...args);
      }
    }
  }

  class MockTextureManager {
    public readonly keys = new Map<string, { width: number; height: number }>();
    public exists(key: string): boolean {
      return this.keys.has(key);
    }
    public remove(key: string): void {
      this.keys.delete(key);
    }
  }

  class MockWebGLGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public strokePathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public drawOps = 0;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    private checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }

    private checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
      }
    }

    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(x: number, y?: number): this {
      this.scrollFactorX = x;
      this.scrollFactorY = y ?? x;
      return this;
    }
    public clear(): this {
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.drawOps = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.drawOps += 1;
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.drawOps += 1;
      return this;
    }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.drawOps += 1;
      return this;
    }
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.drawOps += 1;
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      this.drawOps += 1;
      return this;
    }
    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }
    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.drawOps += 1;
      return this;
    }
    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.drawOps += 1;
      return this;
    }
    public beginPath(): this {
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      this.drawOps += 1;
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.drawOps += 1;
      return this;
    }
    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
      return this;
    }
    public setScale(): this {
      return this;
    }
    public destroy(): void {
      this.destroyed = true;
    }
  }

  class MockImage {
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public style: {
      color: string;
      fontSize: string;
      stroke: string;
      strokeThickness: number;
      resolution: number;
      setStyle: (next: Record<string, unknown>) => MockText;
    };
    public frame: { source: { resolution: number } };
    public readonly context = {
      measureText: (s: string): { width: number } => ({ width: s.length * 10 }),
    };

    public constructor(
      x: number,
      y: number,
      text: string,
      style: {
        color?: string;
        fontSize?: string;
        stroke?: string;
        strokeThickness?: number;
        resolution?: number;
      } = {},
    ) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = style.resolution ?? 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: style.color ?? '#ffffff',
        fontSize: style.fontSize ?? '16px',
        stroke: style.stroke ?? '#000000',
        strokeThickness: style.strokeThickness ?? 0,
        resolution: res,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this {
      this.style.resolution = res;
      return this;
    }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setText(text: string): this {
      this.text = text;
      return this;
    }
    public setColor(color: string): this {
      this.style.color = color;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setStyle(next: Record<string, unknown>): this {
      if (typeof next.color === 'string') this.style.color = next.color;
      if (typeof next.fontSize === 'string') this.style.fontSize = next.fontSize;
      if (typeof next.stroke === 'string') this.style.stroke = next.stroke;
      if (typeof next.strokeThickness === 'number') {
        this.style.strokeThickness = next.strokeThickness;
      }
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(size: string | number): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setPadding(): this {
      return this;
    }
    public setAlign(): this {
      return this;
    }
    public destroy(): void {}
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockCamera {
    public scrollX = 0;
    public scrollY = 0;
    public width = WORLD_WIDTH;
    public height = WORLD_HEIGHT;
    public setBackgroundColor(): this {
      return this;
    }
    public setScroll(x: number, y: number): this {
      this.scrollX = x;
      this.scrollY = y;
      return this;
    }
    public setZoom(): this {
      return this;
    }
    public setViewport(): this {
      return this;
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly cameras = { main: new MockCamera() };
    public readonly time = { now: 0 };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
      on: () => {},
      off: () => {},
    };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: WORLD_WIDTH,
          height: WORLD_HEIGHT,
        }),
      },
      renderer: { type: 2 },
    };
    public readonly input = {
      activePointer: {
        x: WORLD_WIDTH * 0.5,
        y: WORLD_HEIGHT * 0.5,
        isDown: false,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: () => new MockKey(),
        resetKeys: () => {},
      },
    };
    public readonly add = {
      graphics: () => new MockWebGLGraphics(this.textures),
      image: () => new MockImage(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new MockText(
          x,
          y,
          text,
          style as {
            color?: string;
            fontSize?: string;
            stroke?: string;
            strokeThickness?: number;
            resolution?: number;
          },
        ),
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, MockWebGLGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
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
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type MockWebGLGraphicsInst = InstanceType<typeof MockWebGLGraphics>;

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
}

interface BarrageBoltSlot {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  elapsedMs: number;
  lifeMs: number;
}

interface BossFlankCueSlot {
  active: boolean;
  bossId: number;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  targetRadius: number;
  isWarder: boolean;
  cueKind: number;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface BossInterruptRecoilSlot {
  active: boolean;
  bossId: number;
  x: number;
  fromY: number;
  toY: number;
  radius: number;
  accentHex: number;
  elapsedMs: number;
  durationMs: number;
}

interface OverheatRecoveryInternals {
  brightCooldownMs: number;
  getBrightCooldownRemainingMs(): number;
  reset(preserveCooldown?: boolean): void;
}

interface SceneInternals {
  sim: SimState;
  fxGfx: MockWebGLGraphicsInst;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  blastBands: BlastBandSlot[];
  blastBandBrightCooldownMs: number;
  barrageBoltPool: BarrageBoltSlot[];
  barrageBoltCursor: number;
  bossFlankCuePool: BossFlankCueSlot[];
  bossFlankCueCursor: number;
  bossFlankCueBrightCooldownMs: number;
  externalBossSpitBrightLockMs: number;
  bossInterruptRecoilTrails: BossInterruptRecoilSlot[];
  bossInterruptRecoilCursor: number;
  overheatRecoveryFx: OverheatRecoveryInternals;
  events: { emit(event: string): void };
  resetTransientWorldFxPools(preserveCooldown?: boolean): void;
  updateVisualEffects(
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ): void;
  spawnBlastBand(
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
    bright?: boolean,
  ): void;
  spawnBarrageBoltFx(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    bossId?: number,
  ): void;
  drawBarrageBolts(
    fx: MockWebGLGraphicsInst,
    flashVisible: boolean,
    flashIntensity: number,
  ): boolean;
  spawnBossFlankCueFx(
    sx: number,
    sy: number,
    tx: number,
    ty: number,
    targetRadius: number,
    isWarder: boolean,
    tick: number,
    cueKind?: number,
    bossId?: number,
  ): void;
  spawnBossInterruptRecoilTrail(
    bossId: number,
    x: number,
    fromY: number,
    toY: number,
    radius: number,
    accentHex: number,
    durationMs?: number,
  ): void;
}

const activeScenes: AshtideScene[] = [];

function mountScene(): SceneInternals {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.resetTransientWorldFxPools(false);
  return s;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    (scene as unknown as SceneInternals).events.emit('shutdown');
  }
});

describe('Audit R154-1 [P1] Part 1: spawnBlastBand poisoned-slot reclamation, bright-count exclusion & eviction', () => {
  it('reclaims poisoned slots first, deactivates remaining dead slots, and preserves all healthy live bands', () => {
    const s = mountScene();
    const bands = s.blastBands;
    expect(bands.length).toBeGreaterThanOrEqual(4);
    const originalRefs = bands.slice();

    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = true;
      bands[i]!.leftX = ROAD_LEFT;
      bands[i]!.rightX = ROAD_RIGHT;
      bands[i]!.startY = 300 + i * 25;
      bands[i]!.endY = 120;
      bands[i]!.elapsedMs = 30 + i * 20;
      bands[i]!.lifeMs = 340;
      bands[i]!.bright = false;
    }

    // Poison slot 1 (NaN elapsedMs) and slot 3 (lifeMs <= 0) while slots 0 & 2 are healthy live
    bands[1]!.elapsedMs = Number.NaN;
    bands[3]!.lifeMs = 0;
    const healthy0StartY = bands[0]!.startY;
    const healthy2StartY = bands[2]!.startY;

    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 520, 200, 300, false);

    // Slot 1 reclaimed, slot 3 deactivated, healthy slots 0 & 2 completely untouched
    expect(bands[1]!.active).toBe(true);
    expect(bands[1]!.startY).toBe(520);
    expect(bands[1]!.elapsedMs).toBe(0);
    expect(bands[1]!.lifeMs).toBe(300);
    expect(bands[3]!.active, 'unchosen poisoned slot must be deactivated').toBe(false);
    expect(bands[0]!.active).toBe(true);
    expect(bands[0]!.startY).toBe(healthy0StartY);
    expect(bands[2]!.active).toBe(true);
    expect(bands[2]!.startY).toBe(healthy2StartY);

    // Zero-GC slot identity preserved
    for (let i = 0; i < originalRefs.length; i += 1) {
      expect(bands[i]).toBe(originalRefs[i]);
    }
  });

  it('excludes poisoned bright slots from recentBrightCount so dead slots never starve bright blast bands', () => {
    const s = mountScene();
    const bands = s.blastBands;
    s.blastBandBrightCooldownMs = 0;

    // 2B-1: Free slot 0 + poisoned bright slots 1..N (negative elapsedMs / lifeMs<=0 / NaN) must NOT starve bright
    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = false;
      bands[i]!.bright = false;
      bands[i]!.elapsedMs = 0;
      bands[i]!.lifeMs = 340;
    }
    bands[1]!.active = true;
    bands[1]!.bright = true;
    bands[1]!.elapsedMs = -5;
    bands[1]!.lifeMs = 340;
    bands[2]!.active = true;
    bands[2]!.bright = true;
    bands[2]!.elapsedMs = 50;
    bands[2]!.lifeMs = 0;
    bands[3]!.active = true;
    bands[3]!.bright = true;
    bands[3]!.elapsedMs = Number.NaN;
    bands[3]!.lifeMs = 340;

    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
    expect(bands[0]!.active).toBe(true);
    expect(bands[0]!.elapsedMs).toBe(0);
    expect(bands[0]!.bright, 'poisoned bright slots must not starve new bright blast band').toBe(true);
    expect(bands[1]!.active).toBe(false);
    expect(bands[2]!.active).toBe(false);
    expect(bands[3]!.active).toBe(false);

    // 2B-2: Full pool of all poisoned bright slots reclaims slot 0 as bright and deactivates rest
    s.blastBandBrightCooldownMs = 0;
    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = true;
      bands[i]!.bright = true;
      bands[i]!.leftX = ROAD_LEFT;
      bands[i]!.rightX = ROAD_RIGHT;
      bands[i]!.startY = 400;
      bands[i]!.endY = 140;
      bands[i]!.elapsedMs = 40;
      bands[i]!.lifeMs = 340;
    }
    bands[0]!.elapsedMs = -5;
    bands[1]!.lifeMs = 0;
    bands[2]!.elapsedMs = Number.NaN;
    bands[3]!.elapsedMs = 340;
    for (let i = 4; i < bands.length; i += 1) {
      bands[i]!.lifeMs = Number.NaN;
    }

    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
    expect(bands[0]!.active).toBe(true);
    expect(bands[0]!.startY).toBe(DEFENSE_LINE_Y);
    expect(bands[0]!.elapsedMs).toBe(0);
    expect(bands[0]!.bright, 'reclaimed slot 0 spawns bright when all prior slots were poisoned').toBe(true);
    expect(bands[1]!.active).toBe(false);
    expect(bands[2]!.active).toBe(false);
    expect(bands[3]!.active).toBe(false);
  });

  it('reclaims poisoned bands[0] (negative elapsedMs) instead of mis-evicting healthy live bands, and evicts strictly oldest live band when full', () => {
    const s = mountScene();
    const bands = s.blastBands;
    s.blastBandBrightCooldownMs = 0;

    // Case A: bands[0] is poisoned with elapsedMs=-5 while rest are healthy live -> MUST reclaim bands[0] (not evict oldest healthy live!)
    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = true;
      bands[i]!.startY = 300 + i * 20;
      bands[i]!.endY = 120;
      bands[i]!.elapsedMs = 50 + i * 30;
      bands[i]!.lifeMs = 340;
      bands[i]!.bright = false;
    }
    bands[0]!.elapsedMs = -5;
    const savedHealthy = bands.slice(1).map((b) => b.startY);

    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 610, 180, 320, false);
    expect(bands[0]!.startY, 'poisoned bands[0] (-5) must be reclaimed instead of evicting healthy live band').toBe(610);
    expect(bands[0]!.elapsedMs).toBe(0);
    expect(bands.slice(1).map((b) => b.startY)).toEqual(savedHealthy);

    // Case B: All slots healthy live -> evicts strictly the oldest live slot (max elapsedMs)
    for (let i = 0; i < bands.length; i += 1) {
      bands[i]!.active = true;
      bands[i]!.startY = 250 + i * 20;
      bands[i]!.endY = 100;
      bands[i]!.elapsedMs = 40 + i * 10;
      bands[i]!.lifeMs = 340;
      bands[i]!.bright = false;
    }
    bands[2]!.elapsedMs = 290;
    s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 700, 150, 300, false);
    expect(bands[2]!.startY, 'oldest healthy live slot (elapsedMs=290) evicted').toBe(700);
    expect(bands[2]!.elapsedMs).toBe(0);
    expect(bands[0]!.startY).toBe(250);
    expect(bands[1]!.startY).toBe(270);
  });
});

describe('Audit R154-1 [P1] Part 2: 3 sibling non-expansion FX pools poisoned-slot eviction, coord bounds & cursor sanitization', () => {
  it('3A. spawnBarrageBoltFx rejects >1e6/1e308 coords (no Infinity delta in drawBarrageBolts), reclaims poisoned slots, and sanitizes poisoned cursor', () => {
    const s = mountScene();
    const pool = s.barrageBoltPool;
    const originalRefs = pool.slice();
    const len = pool.length;
    expect(len).toBeGreaterThanOrEqual(4);

    // 1. Reject 1e308 / >1e6 / non-finite coords without mutating pool or cursor
    s.barrageBoltCursor = 0;
    s.spawnBarrageBoltFx(-1e308, 200, 1e308, 300, 7);
    s.spawnBarrageBoltFx(200, 2e6, 300, 300, 7);
    s.spawnBarrageBoltFx(200, 200, -2e6, 300, 7);
    s.spawnBarrageBoltFx(Number.NaN, 200, 300, 300, 7);
    expect(pool.filter((b) => b.active).length).toBe(0);
    expect(s.barrageBoltCursor).toBe(0);

    // Force-injected 1e308 slot in drawBarrageBolts must emit 0 NaN/Infinity ops
    pool[0]!.active = true;
    pool[0]!.sx = -1e308;
    pool[0]!.sy = 200;
    pool[0]!.tx = 1e308;
    pool[0]!.ty = 300;
    pool[0]!.elapsedMs = 40;
    pool[0]!.lifeMs = 260;
    s.fxGfx.clear();
    const drewExtreme = s.drawBarrageBolts(s.fxGfx, true, 1);
    expect(drewExtreme).toBe(false);
    expect(s.fxGfx.nanCount).toBe(0);

    // 2. Poisoned-slot reclamation & cleanup over healthy live bolts
    for (let i = 0; i < len; i += 1) {
      pool[i]!.active = true;
      pool[i]!.bossId = 100 + i;
      pool[i]!.sx = 150 + i;
      pool[i]!.sy = 180;
      pool[i]!.tx = 260 + i;
      pool[i]!.ty = 420;
      pool[i]!.elapsedMs = 40;
      pool[i]!.lifeMs = 260;
    }
    pool[2]!.elapsedMs = Number.NaN;
    pool[4 % len]!.lifeMs = 0;
    s.barrageBoltCursor = 0;

    s.spawnBarrageBoltFx(180, 200, 340, 500, 999);
    expect(pool[2]!.active).toBe(true);
    expect(pool[2]!.bossId).toBe(999);
    expect(pool[2]!.elapsedMs).toBe(0);
    expect(pool[4 % len]!.active, 'non-chosen poisoned barrage slot deactivated').toBe(false);
    expect(pool[0]!.bossId, 'healthy live slot 0 preserved').toBe(100);
    expect(pool[1]!.bossId, 'healthy live slot 1 preserved').toBe(101);

    // 3. Poisoned cursor sanitization (NaN, negative, Infinity, fractional)
    for (const badCursor of [Number.NaN, -7, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 123.8]) {
      for (const b of pool) {
        b.active = true;
        b.elapsedMs = 30;
        b.lifeMs = 260;
      }
      s.barrageBoltCursor = badCursor;
      expect(() => s.spawnBarrageBoltFx(200, 210, 300, 440, 42)).not.toThrow();
      expect(Number.isInteger(s.barrageBoltCursor)).toBe(true);
      expect(s.barrageBoltCursor).toBeGreaterThanOrEqual(0);
      expect(s.barrageBoltCursor).toBeLessThan(len);
    }

    for (let i = 0; i < originalRefs.length; i += 1) {
      expect(pool[i]).toBe(originalRefs[i]);
    }
  });

  it('3B. spawnBossFlankCueFx reclaims poisoned slots before evicting healthy cues, deactivates extra dead slots, and sanitizes poisoned cursor', () => {
    const s = mountScene();
    const pool = s.bossFlankCuePool;
    const originalRefs = pool.slice();
    const len = pool.length;
    expect(len).toBeGreaterThanOrEqual(4);

    for (let i = 0; i < len; i += 1) {
      pool[i]!.active = true;
      pool[i]!.bossId = 200 + i;
      pool[i]!.sx = 200;
      pool[i]!.sy = 180;
      pool[i]!.tx = 280 + i * 5;
      pool[i]!.ty = 400;
      pool[i]!.elapsedMs = 50;
      pool[i]!.lifeMs = 420;
    }
    // Poison slot 1 (expired elapsedMs >= lifeMs) and slot 3 (negative elapsedMs)
    pool[1]!.elapsedMs = 420;
    pool[3]!.elapsedMs = -10;
    s.bossFlankCueCursor = 0;

    s.spawnBossFlankCueFx(210, 190, 330, 410, 18, true, 10, 0, 777);
    expect(pool[1]!.active).toBe(true);
    expect(pool[1]!.bossId).toBe(777);
    expect(pool[1]!.elapsedMs).toBe(0);
    expect(pool[3]!.active, 'unchosen poisoned flank cue deactivated').toBe(false);
    expect(pool[3]!.bossId).toBe(-1);
    expect(pool[0]!.bossId, 'healthy live flank cue 0 preserved').toBe(200);
    expect(pool[2]!.bossId, 'healthy live flank cue 2 preserved').toBe(202);

    // Poisoned cursor sanitization
    for (const badCursor of [Number.NaN, -5, Number.POSITIVE_INFINITY, 99.6]) {
      for (const e of pool) {
        e.active = true;
        e.elapsedMs = 40;
        e.lifeMs = 420;
      }
      s.bossFlankCueCursor = badCursor;
      expect(() => s.spawnBossFlankCueFx(210, 190, 330, 410, 18, false, 11, 1, 888)).not.toThrow();
      expect(Number.isInteger(s.bossFlankCueCursor)).toBe(true);
      expect(s.bossFlankCueCursor).toBeGreaterThanOrEqual(0);
      expect(s.bossFlankCueCursor).toBeLessThan(len);
    }

    for (let i = 0; i < originalRefs.length; i += 1) {
      expect(pool[i]).toBe(originalRefs[i]);
    }
  });

  it('3C. spawnBossInterruptRecoilTrail rejects >1e6/1e308 coords, reclaims poisoned slots over live trails, evicts oldest live trail when full, and self-heals poisoned cursor', () => {
    const s = mountScene();
    const pool = s.bossInterruptRecoilTrails;
    const originalRefs = pool.slice();
    const len = pool.length;
    expect(len).toBeGreaterThanOrEqual(4);

    // 1. Reject 1e308 / >1e6 / non-finite coords
    s.bossInterruptRecoilCursor = 0;
    s.spawnBossInterruptRecoilTrail(1, 1e308, 400, 300, 44, 0xfbbf24, 240);
    s.spawnBossInterruptRecoilTrail(1, 270, 1e308, 300, 44, 0xfbbf24, 240);
    s.spawnBossInterruptRecoilTrail(1, 270, 400, -2e6, 44, 0xfbbf24, 240);
    s.spawnBossInterruptRecoilTrail(1, -2e6, 400, 300, 44, 0xfbbf24, 240);
    expect(pool.filter((t) => t.active).length).toBe(0);
    expect(s.bossInterruptRecoilCursor).toBe(0);

    // 2. Poisoned slots (NaN elapsedMs & durationMs <= 0) reclaimed instead of evicting healthy live trails
    for (let i = 0; i < len; i += 1) {
      pool[i]!.active = true;
      pool[i]!.bossId = 300 + i;
      pool[i]!.x = 270;
      pool[i]!.fromY = 400;
      pool[i]!.toY = 300;
      pool[i]!.elapsedMs = 50 + i * 25;
      pool[i]!.durationMs = 240;
    }
    pool[0]!.elapsedMs = Number.NaN;
    pool[2]!.durationMs = 0;
    s.bossInterruptRecoilCursor = 0;

    s.spawnBossInterruptRecoilTrail(555, 270, 420, 310, 46, 0x7dd3fc, 240);
    expect(pool[0]!.active).toBe(true);
    expect(pool[0]!.bossId).toBe(555);
    expect(pool[0]!.elapsedMs).toBe(0);
    expect(pool[2]!.active, 'unchosen poisoned recoil trail deactivated').toBe(false);
    expect(pool[1]!.bossId, 'healthy live trail 1 preserved').toBe(301);
    expect(pool[3]!.bossId, 'healthy live trail 3 preserved').toBe(303);

    // 3. When all slots are healthy live, strictly oldest live trail is evicted
    for (let i = 0; i < len; i += 1) {
      pool[i]!.active = true;
      pool[i]!.bossId = 400 + i;
      pool[i]!.elapsedMs = 30 + i * 15;
      pool[i]!.durationMs = 240;
    }
    pool[2]!.elapsedMs = 210;
    s.bossInterruptRecoilCursor = 0;
    s.spawnBossInterruptRecoilTrail(666, 270, 420, 310, 46, 0xfbbf24, 240);
    expect(pool[2]!.bossId, 'oldest healthy live trail (elapsedMs=210) evicted').toBe(666);
    expect(pool[2]!.elapsedMs).toBe(0);
    expect(pool[0]!.bossId).toBe(400);
    expect(pool[1]!.bossId).toBe(401);
    expect(pool[3]!.bossId).toBe(403);

    // 4. Poisoned cursor self-heals cleanly without throwing
    for (const badCursor of [Number.NaN, -5, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 77.9]) {
      for (let i = 0; i < len; i += 1) {
        pool[i]!.active = true;
        pool[i]!.bossId = 500 + i;
        pool[i]!.elapsedMs = 40;
        pool[i]!.durationMs = 240;
      }
      s.bossInterruptRecoilCursor = badCursor;
      expect(() =>
        s.spawnBossInterruptRecoilTrail(777, 270, 420, 310, 46, 0xfbbf24, 240),
      ).not.toThrow();
      expect(Number.isInteger(s.bossInterruptRecoilCursor)).toBe(true);
      expect(s.bossInterruptRecoilCursor).toBeGreaterThanOrEqual(0);
      expect(s.bossInterruptRecoilCursor).toBeLessThan(len);
    }

    for (let i = 0; i < originalRefs.length; i += 1) {
      expect(pool[i]).toBe(originalRefs[i]);
    }
  });
});

describe('Audit R154-3 [P2] Part 3: overheatRecoveryFx.tickBrightCooldown zero-dt & hitstop heal', () => {
  it('heals corrupted overheatRecoveryFx.brightCooldownMs (NaN / -5 / ±Infinity / 1e9 / -0) inside updateVisualEffects(0) and hitstop frames', () => {
    const s = mountScene();
    const ctrl = s.overheatRecoveryFx;

    // 1. Zero-dt frame (poolStrobeDecayMs === 0) heals corrupted values to 340
    for (const bad of [Number.NaN, -5, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 1e9]) {
      ctrl.brightCooldownMs = bad;
      s.updateVisualEffects(0, 0, 0);
      expect(
        ctrl.brightCooldownMs,
        `updateVisualEffects(0) must heal overheatRecoveryFx.brightCooldownMs=${String(bad)} -> 340`,
      ).toBe(340);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(340);
    }

    // 2. -0 normalizes to +0 on zero-dt frame
    ctrl.brightCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0);
    expect(Object.is(ctrl.brightCooldownMs, 0)).toBe(true);

    // 3. Hitstop frame (rawDtMs=16, effDtMs=0, frozenDtMs=16 -> poolStrobeDecayMs=0) heals corruption without draining healthy cooldown
    ctrl.brightCooldownMs = Number.NaN;
    s.updateVisualEffects(16, 0, 16);
    expect(ctrl.brightCooldownMs, 'hitstop frame heals NaN -> 340').toBe(340);

    ctrl.brightCooldownMs = 200;
    s.updateVisualEffects(16, 0, 16);
    expect(ctrl.brightCooldownMs, 'hitstop frame preserves healthy 200ms without draining').toBe(200);

    // 4. Subsequent normal 200ms drains cleanly to 0
    s.updateVisualEffects(200, 200, 0);
    expect(ctrl.brightCooldownMs).toBe(0);
  });
});
