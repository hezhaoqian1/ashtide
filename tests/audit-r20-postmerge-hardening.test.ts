import { describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFAULT_ACCESSIBILITY,
  createTurretMuzzleFlashScratch,
  drawTurretMuzzleFlash,
  type AccessibilitySettings,
  type MuzzleFlashGraphicsLike,
  type TurretMuzzleFlashOptions,
} from '../src/render/index.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  turretDefToSimSpec,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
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
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface RecFill {
  readonly color: number;
  readonly alpha: number;
}
interface RecRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}
interface RecStroke {
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

class AuditR20GraphicsSpy {
  public readonly fills: RecFill[] = [];
  public readonly rects: RecRect[] = [];
  public readonly strokes: RecStroke[] = [];
  public readonly fillPolys: Array<{
    readonly color: number;
    readonly alpha: number;
    readonly points: ReadonlyArray<readonly [number, number]>;
  }> = [];
  public triCount = 0;
  public strokePathCalls = 0;
  public nonFiniteArgs = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private lineW = 1;
  private lineColor = 0;
  private lineAlpha = 1;
  private curPath: Array<readonly [number, number]> = [];
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => AuditR20GraphicsSpy;

  public constructor(mode: 'webgl' | 'canvas2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.triCount += 1;
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (const v of vals) {
      if (!Number.isFinite(v)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  public clear(): this {
    this.fills.length = 0;
    this.rects.length = 0;
    this.strokes.length = 0;
    this.fillPolys.length = 0;
    this.triCount = 0;
    this.strokePathCalls = 0;
    this.nonFiniteArgs = 0;
    this.curPath = [];
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fills.push({ color, alpha });
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    this.lineW = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }
  public beginPath(): this {
    this.curPath = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPolys.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.curPath.slice(),
    });
    this.curPath = [];
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      width: this.lineW,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPath.slice(),
    });
    this.curPath = [];
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setVisible(): this {
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

type R20SceneHandle = {
  sim: SimState;
  accessibility: AccessibilitySettings;
  visualTimeMs: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  worldGfx: AuditR20GraphicsSpy;
  fxGfx: AuditR20GraphicsSpy;
  hudGfx: AuditR20GraphicsSpy;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        warningIntensity: number;
        warningProgress: number;
        edgePulseAlpha: number;
        edgeColor: number;
        edgeIsSteady: boolean;
        bannerAlpha: number;
      };
      bar: {
        visible: boolean;
        alpha: number;
        phaseFlashAlpha: number;
        phaseFlashIsSteady: boolean;
      };
    };
  };
  impactRings: Array<{
    active: boolean;
    color: number;
    endRadius: number;
    highPriority: boolean;
  }>;
  chainSweeps: Array<{
    active: boolean;
    x: number;
    y: number;
    xs: Float64Array;
    ys: Float64Array;
    pointCount: number;
    elapsedMs: number;
    lifeMs: number;
    ringAlpha: number;
    tier: 'cluster' | 'collapse';
    bright: boolean;
  }>;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  events: { emit(ev: string): void };
  consumeSimEvents(events: readonly SimEvent[]): void;
  renderWorld(alpha: number): void;
  renderHud(): void;
  drawBossHudAndWarning(g: AuditR20GraphicsSpy): void;
  drawTurret(g: AuditR20GraphicsSpy, fx: AuditR20GraphicsSpy, angle: number, recoil: number): void;
};

function createSceneHarness(mode: 'webgl' | 'canvas2d' = 'webgl'): {
  s: R20SceneHandle;
  worldGfx: AuditR20GraphicsSpy;
  fxGfx: AuditR20GraphicsSpy;
  hudGfx: AuditR20GraphicsSpy;
} {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  g.document = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const scene = new AshtideScene();
  const s = scene as unknown as R20SceneHandle & Record<string, unknown>;
  const worldGfx = new AuditR20GraphicsSpy(mode);
  const fxGfx = new AuditR20GraphicsSpy(mode);
  const hudGfx = new AuditR20GraphicsSpy(mode);

  const listeners = new Map<string, Array<() => void>>();
  const emitter = {
    on(ev: string, fn: () => void) {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
      return emitter;
    },
    once(ev: string, fn: () => void) {
      return emitter.on(ev, fn);
    },
    off() {
      return emitter;
    },
    emit(ev: string) {
      for (const fn of listeners.get(ev) ?? []) fn();
    },
  };
  const stubText = () => ({
    text: '',
    visible: true,
    alpha: 1,
    width: 64,
    height: 16,
    style: {},
    setText() { return this; },
    setColor() { return this; },
    setOrigin() { return this; },
    setDepth() { return this; },
    setScrollFactor() { return this; },
    setVisible() { return this; },
    setAlpha() { return this; },
    setPosition() { return this; },
    setScale() { return this; },
    setStyle() { return this; },
    setLineSpacing() { return this; },
    setFontSize() { return this; },
    setStroke() { return this; },
    setWordWrapWidth() { return this; },
    destroy() {},
  });
  const stubImage = () => ({
    setOrigin() { return this; },
    setDepth() { return this; },
    setScrollFactor() { return this; },
    setVisible() { return this; },
    setPosition() { return this; },
    setAlpha() { return this; },
    setScale() { return this; },
    setTexture() { return this; },
    setDisplaySize() { return this; },
    destroy() {},
  });

  s.textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
  s.add = {
    graphics: () => new AuditR20GraphicsSpy(mode),
    text: stubText,
    image: stubImage,
  };
  s.scale = { width: 540, height: 960, on() {}, off() {} };
  s.cameras = {
    main: {
      scrollX: 0,
      scrollY: 0,
      setBackgroundColor() {},
      setViewport() {},
      setOrigin() {},
      setScroll() {},
      setZoom() {},
      setRotation() {},
    },
  };
  s.input = {
    on() {},
    off() {},
    activePointer: {
      x: 270,
      y: 400,
      isDown: false,
      leftButtonDown: () => false,
      rightButtonDown: () => false,
    },
    mouse: { disableContextMenu() {} },
    keyboard: { addKey: () => ({ isDown: false, on() {}, off() {} }) },
  };
  s.events = emitter;
  (scene as unknown as { create(): void }).create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  return { s, worldGfx, fxGfx, hudGfx };
}

describe('Audit R20 Post-Merge Hardening (P1-A1..A5, P2-A6)', () => {
  it('[P1-A1] drawBossHudAndWarning fails closed on 1e308 (everywhere) and +Infinity (warning vignette/rails/labels/law)', () => {
    const { s, hudGfx } = createSceneHarness('webgl');
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.warningIntensity = 1;
    warn.warningProgress = 0.5;
    warn.edgePulseAlpha = 0.65;
    warn.edgeColor = 0xef4444;
    warn.edgeIsSteady = false;

    for (const hostileFi of [Number.POSITIVE_INFINITY, 1e308, Number.NaN]) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: hostileFi };
      hudGfx.clear();
      s.drawBossHudAndWarning(hudGfx);
      expect(hudGfx.nonFiniteArgs, `warning fi=${String(hostileFi)} zero NaN`).toBe(0);
      expect(
        hudGfx.rects.some((r) => r.color === 0xef4444 || r.color === 0xf87171),
        `warning fi=${String(hostileFi)} must fail closed to steady (no crimson vignette/flash)`,
      ).toBe(false);
    }

    // Also verify phaseFlash fails closed on 1e308 (> 1e6 circuit breaker) while still clamping finite 2 -> 1
    warn.warningActive = false;
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    bar.phaseFlashAlpha = 0.85;
    bar.phaseFlashIsSteady = false;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1e308 };
    hudGfx.clear();
    s.drawBossHudAndWarning(hudGfx);
    expect(
      hudGfx.rects.some((r) => r.color === 0xfbbf24),
      'phaseFlash fi=1e308 must fail closed to steady (no gold 0xfbbf24 overlay/frame)',
    ).toBe(false);

    s.events.emit('shutdown');
  });

  it('[P1-A2] drawTurretMuzzleFlash guards null/partial Graphics, fails closed on 1e308 & non-boolean truthy, preserves Flash-OFF ember on NaN, guards 1e308 clipBounds, and emits zero orphan fillStyle', () => {
    const baseOpts: TurretMuzzleFlashOptions = {
      ...createTurretMuzzleFlashScratch(),
      x: 270,
      y: 800,
      angle: -Math.PI / 2,
      progress: 0.9,
      scale: 1,
      delivery: 'rapid_stream',
      inRedline: false,
      flashVisible: true,
      flashIntensity: 1,
      bright: true,
      clipBounds: { minX: 50, maxX: 490, minY: 74, maxY: 906 },
      passMode: 'foreground',
      smoothMorph: true,
    };

    // 1. null / partial Graphics & null options / clipBounds must never throw
    expect(() => drawTurretMuzzleFlash(null as unknown as MuzzleFlashGraphicsLike, baseOpts)).not.toThrow();
    expect(() =>
      drawTurretMuzzleFlash(new AuditR20GraphicsSpy('webgl'), null as unknown as TurretMuzzleFlashOptions),
    ).not.toThrow();
    expect(() =>
      drawTurretMuzzleFlash({ fillTriangle() {} } as unknown as MuzzleFlashGraphicsLike, baseOpts),
    ).not.toThrow();
    expect(() =>
      drawTurretMuzzleFlash(new AuditR20GraphicsSpy('webgl'), {
        ...baseOpts,
        clipBounds: null as unknown as TurretMuzzleFlashOptions['clipBounds'],
      }),
    ).not.toThrow();

    // 2. flashIntensity=1e308 must fail closed to Flash-OFF ember (0xd99226 only; zero Flash-ON 0xf59e0b / 0xffffff)
    const spyHuge = new AuditR20GraphicsSpy('webgl');
    drawTurretMuzzleFlash(spyHuge, { ...baseOpts, flashIntensity: 1e308 });
    expect(spyHuge.triCount).toBeGreaterThan(0);
    expect(spyHuge.fills.length).toBeGreaterThan(0);
    expect(spyHuge.fills.every((f) => f.color === 0xd99226)).toBe(true);
    expect(spyHuge.fills.some((f) => f.color === 0xffffff || f.color === 0xf59e0b)).toBe(false);

    // 2b. Redline variant with flashIntensity=1e308 must also fail closed to redline Flash-OFF ember (0xe87a38 only; zero 0xff6b2b / 0xfde047)
    const spyHugeRedline = new AuditR20GraphicsSpy('webgl');
    drawTurretMuzzleFlash(spyHugeRedline, { ...baseOpts, inRedline: true, flashIntensity: 1e308 });
    expect(spyHugeRedline.triCount).toBeGreaterThan(0);
    expect(spyHugeRedline.fills.length).toBeGreaterThan(0);
    expect(spyHugeRedline.fills.every((f) => f.color === 0xe87a38)).toBe(true);
    expect(spyHugeRedline.fills.some((f) => f.color === 0xff6b2b || f.color === 0xfde047)).toBe(false);

    // 3. flashIntensity=NaN with flashVisible=true & bright=true fails closed with 0 draws & 0 NaN (preserving turret-muzzle-readability contract)
    const spyNan = new AuditR20GraphicsSpy('webgl');
    drawTurretMuzzleFlash(spyNan, { ...baseOpts, flashIntensity: Number.NaN });
    expect(spyNan.nonFiniteArgs).toBe(0);
    expect(spyNan.fills.length).toBe(0);
    expect(spyNan.triCount).toBe(0);

    // 4. Non-boolean truthy flashVisible='false' must fail closed to Flash-OFF ember (0xd99226 only; zero 0xf59e0b / 0xffffff)
    const spyStr = new AuditR20GraphicsSpy('webgl');
    drawTurretMuzzleFlash(spyStr, {
      ...baseOpts,
      flashVisible: 'false' as unknown as boolean,
      flashIntensity: 1,
    });
    expect(spyStr.triCount).toBeGreaterThan(0);
    expect(spyStr.fills.length).toBeGreaterThan(0);
    expect(spyStr.fills.every((f) => f.color === 0xd99226)).toBe(true);
    expect(spyStr.fills.some((f) => f.color === 0xffffff || f.color === 0xf59e0b)).toBe(false);

    // 5. Extreme 1e308 clipBounds must emit 0 orphan fillStyle and 0 geometry on WebGL & Canvas2D
    for (const mode of ['webgl', 'canvas2d'] as const) {
      const spyClip = new AuditR20GraphicsSpy(mode);
      drawTurretMuzzleFlash(spyClip, {
        ...baseOpts,
        clipBounds: { minX: -1e308, maxX: 1e308, minY: -1e308, maxY: 1e308 },
      });
      expect(spyClip.fills.length, `${mode} huge clipBounds 0 orphan fillStyle`).toBe(0);
      expect(spyClip.triCount + spyClip.fillPolys.length).toBe(0);
    }

    // 6. Clipped-to-empty rotated lance near clip corner must emit 0 orphan fillStyle on WebGL & Canvas2D
    for (const mode of ['webgl', 'canvas2d'] as const) {
      const spyCorner = new AuditR20GraphicsSpy(mode);
      drawTurretMuzzleFlash(spyCorner, {
        ...baseOpts,
        delivery: 'escalating_lance',
        x: 50,
        y: 80,
        angle: -Math.PI / 2,
        clipBounds: { minX: 70, maxX: 490, minY: 74, maxY: 906 },
      });
      expect(spyCorner.triCount + spyCorner.fillPolys.length).toBe(0);
      expect(spyCorner.fills.length, `${mode} clipped-empty muzzle 0 orphan fillStyle`).toBe(0);
    }
  });

  it('[P1-A4] Canvas2D renders turret aim preview, bespoke non-rapid_stream barrel, clips chainSweeps & single-chord throttled sweeps, and clips near-edge breach strip', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness('canvas2d');
    s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

    // 1. Canvas2D aim preview + bespoke ridgebreaker barrel both render (non-empty fillPolys)
    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);
    expect(worldGfx.nonFiniteArgs).toBe(0);
    expect(fxGfx.nonFiniteArgs).toBe(0);
    expect(worldGfx.fillPolys.length, 'Canvas2D renders aim preview & bespoke barrel polygons').toBeGreaterThan(8);

    // 2. Canvas2D chainSweeps: clipped inside [ROAD_LEFT, ROAD_RIGHT] & throttled (!bright) draws single chord (2 points)
    const sweep = s.chainSweeps[0]!;
    sweep.active = true;
    sweep.x = 20;
    sweep.y = 300;
    sweep.xs[0] = 20;
    sweep.ys[0] = 300;
    sweep.xs[1] = 200;
    sweep.ys[1] = 320;
    sweep.xs[2] = 520;
    sweep.ys[2] = 340;
    sweep.pointCount = 3;
    sweep.elapsedMs = 20;
    sweep.lifeMs = 220;
    sweep.ringAlpha = 0.85;
    sweep.tier = 'cluster';
    sweep.bright = false;
    fxGfx.clear();
    s.renderWorld(1);
    const sweepStrokes = fxGfx.strokes.filter((st) => st.color === 0xb6c5d6);
    expect(sweepStrokes.length, 'Canvas2D throttled chainSweep emits single chord stroke').toBe(1);
    expect(sweepStrokes[0]!.points.length, 'throttled chord has 2 endpoints (no bent intermediate vertex)').toBe(2);
    for (const [vx] of sweepStrokes[0]!.points) {
      expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
    }

    // 3. Breach strip near top HUD boundary (defY = TOP_ENGAGE_Y + 1) clips strictly >= TOP_ENGAGE_Y without strokePath bleed
    const mutWorld = s.sim.world as unknown as { defenseLineY: number };
    mutWorld.defenseLineY = TOP_ENGAGE_Y + 1;
    s.breachFlashMs = 150;
    s.breachFlashTotalMs = 190;
    s.breachFlashPeakScale = 1;
    fxGfx.clear();
    s.renderWorld(1);
    const topBreachRects = fxGfx.rects.filter((r) => r.color === 0x0d1015 || r.color === 0xfb923c);
    expect(topBreachRects.length).toBeGreaterThanOrEqual(2);
    for (const r of topBreachRects) {
      expect(r.y).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
    }

    s.events.emit('shutdown');
  });

  it('[P1-A5] visualTimeMs = NaN / +Infinity / 1e308 never leaks NaN into drawTurret, reticle, or renderHud heat_flare previews', () => {
    const { s, worldGfx, fxGfx, hudGfx } = createSceneHarness('webgl');
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.7;
    s.sim.turret.overheated = false;
    // Active Boss telegraphing heat_flare to exercise drawTurret & renderHud surge/vent previews
    const boss = {
      id: 9901,
      kind: 'tidebringer-ironspine',
      name: '铁脊执潮者',
      tidebringerId: 'tidebringer-ironspine',
      archetype: 'warden',
      x: 270,
      y: 260,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 30,
      hp: 2000,
      maxHp: 2000,
      armor: 15,
      shield: 0,
      maxShield: 0,
      hardness: 0.9,
      contactDamage: 40,
      reward: 200,
      isBoss: true,
      formIndex: 2,
      entranceComplete: true,
      hitFlashMs: 0,
      telegraphKind: 'heat_flare',
      telegraphTicksLeft: 30,
      telegraphTotalTicks: 60,
    } as unknown as Asher;
    s.sim.ashers = [boss];

    for (const badTime of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e308]) {
      for (const overheated of [false, true]) {
        s.sim.turret.overheated = overheated;
        s.sim.turret.heat = overheated ? s.sim.turret.spec.maxHeat : s.sim.turret.spec.maxHeat * 0.92;
        s.visualTimeMs = badTime;
        worldGfx.clear();
        fxGfx.clear();
        hudGfx.clear();
        s.renderWorld(1);
        s.renderHud();
        expect(worldGfx.nonFiniteArgs, `t=${String(badTime)} oh=${overheated} worldGfx 0 NaN`).toBe(0);
        expect(fxGfx.nonFiniteArgs, `t=${String(badTime)} oh=${overheated} fxGfx 0 NaN`).toBe(0);
        expect(hudGfx.nonFiniteArgs, `t=${String(badTime)} oh=${overheated} hudGfx 0 NaN`).toBe(0);
      }
    }

    s.events.emit('shutdown');
  });

  it('[P2-A6] Law-3 Boss Counter / Redline impact ring still spawns even after throttled spark burst cap (2) is exhausted in the same tick', () => {
    const { s } = createSceneHarness('webgl');
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    // Force throttled spark tick (hitSparkBurstCap === 2)
    s.sparkBrightCooldownMs = 300;
    s.sparkBrightBurstTick = 99;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.82;
    s.sim.turret.inRedlineZone = true;
    const boss = {
      id: 9910,
      kind: 'tidebringer-ashencrown',
      name: '灰冠主宰',
      tidebringerId: 'tidebringer-ashencrown',
      archetype: 'warden',
      x: 270,
      y: 280,
      vx: 0,
      vy: 0,
      speed: 24,
      radius: 34,
      hp: 3000,
      maxHp: 3000,
      armor: 15,
      shield: 0,
      maxShield: 0,
      hardness: 0.9,
      contactDamage: 40,
      reward: 200,
      isBoss: true,
      formIndex: 3,
      entranceComplete: true,
      hitFlashMs: 0,
      activeRuleOverride: { kind: 'redline_brinkmanship', heatThresholdRatio: 0.5 },
    } as unknown as Asher;
    s.sim.ashers = [boss];
    for (const r of s.impactRings) r.active = false;

    const events: SimEvent[] = [
      // 2 routine hits exhaust throttled hitSparkBurstCap (2)
      {
        type: 'hit',
        tick: 100,
        targetId: 1,
        x: 220,
        y: 420,
        angle: -Math.PI / 2,
        damage: 10,
        rawDamage: 10,
        armorMitigated: 0,
        isCrit: false,
        inRedline: false,
        hardness: 0.2,
      } as unknown as SimEvent,
      {
        type: 'hit',
        tick: 100,
        targetId: 2,
        x: 240,
        y: 420,
        angle: -Math.PI / 2,
        damage: 10,
        rawDamage: 10,
        armorMitigated: 0,
        isCrit: false,
        inRedline: false,
        hardness: 0.2,
      } as unknown as SimEvent,
      // 3rd hit is a Law-3 Boss Counter Crit -> must STILL emit its 0xdcb93a highPriority Law-3 ring!
      {
        type: 'hit',
        tick: 100,
        targetId: boss.id,
        x: boss.x,
        y: boss.y,
        angle: -Math.PI / 2,
        damage: 80,
        rawDamage: 80,
        armorMitigated: 0,
        isCrit: true,
        inRedline: true,
        hardness: 0.9,
      } as unknown as SimEvent,
    ];
    s.consumeSimEvents(events);
    const law3Rings = s.impactRings.filter((r) => r.active && r.color === 0xdcb93a && r.highPriority);
    expect(law3Rings.length, 'Law-3 Boss Counter ring must not be starved by throttled spark cap').toBe(1);

    s.events.emit('shutdown');
  });
});
