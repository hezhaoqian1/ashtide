import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDelivery, TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  getTurretMuzzleTipAxial,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  stepSim,
  type FireEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { hashSimState } from '../src/sim/hash.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

const BOTTOM_BAR_TOP_Y = 906;
const DARK_BACKING_HEX = 0x0d1015;

interface RecordedShape {
  readonly order: number;
  readonly kind: 'tri' | 'fillPath' | 'rect' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<readonly [number, number]>;
}

const { MockSceneBase, StrictWebGLSpy, StrictCanvas2DSpy } = vi.hoisted(() => {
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

  class StrictCanvas2DSpy {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public readonly shapes: RecordedShape[] = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    protected orderCounter = 0;
    protected fillColor = 0xffffff;
    protected fillAlpha = 1;
    protected lineColor = 0xffffff;
    protected lineAlpha = 1;
    private pathPts: Array<readonly [number, number]> = [];
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) {
          this.nanCount += 1;
        }
      }
    }

    protected checkColorAlpha(color: number, alpha: number): void {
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
      this.shapes.length = 0;
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.orderCounter = 0;
      this.pathPts = [];
      return this;
    }

    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.fillColor = color;
      this.fillAlpha = alpha;
      return this;
    }

    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.lineColor = color;
      this.lineAlpha = alpha;
      return this;
    }

    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'rect',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: [
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ],
      });
      return this;
    }

    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }

    public arc(x: number, y: number, r: number, s: number, e: number): this {
      this.checkFinite(x, y, r, s, e);
      return this;
    }

    public fillRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public strokeRoundedRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }

    public beginPath(): this {
      this.pathPts = [];
      return this;
    }

    public moveTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }

    public lineTo(x: number, y: number): this {
      this.checkFinite(x, y);
      this.pathPts.push([x, y]);
      return this;
    }

    public closePath(): this {
      return this;
    }

    public fillPath(): this {
      this.fillPathCalls += 1;
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'fillPath',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: this.pathPts.slice(),
      });
      this.pathPts = [];
      return this;
    }

    public strokePath(): this {
      this.strokePathCalls += 1;
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'strokePath',
        color: this.lineColor,
        alpha: this.lineAlpha,
        points: this.pathPts.slice(),
      });
      this.pathPts = [];
      return this;
    }

    public generateTexture(key: string, width = 0, height = 0): this {
      this.textures.keys.set(key, { width, height });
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

    public destroy(): void {
      this.destroyed = true;
    }
  }

  class StrictWebGLSpy extends StrictCanvas2DSpy {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.shapes.push({
        order: this.orderCounter++,
        kind: 'tri',
        color: this.fillColor,
        alpha: this.fillAlpha,
        points: [
          [x0, y0],
          [x1, y1],
          [x2, y2],
        ],
      });
      return this;
    }
  }

  class MockImage {
    public destroyed = false;
    public constructor(_x: number, _y: number, _key: string) {}
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void { this.destroyed = true; }
  }

  class MockText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public depth = 0;
    public destroyed = false;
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

    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      const res = typeof style.resolution === 'number' ? style.resolution : 1;
      this.frame = { source: { resolution: res } };
      this.style = {
        color: typeof style.color === 'string' ? style.color : '#ffffff',
        fontSize: typeof style.fontSize === 'string' ? style.fontSize : '16px',
        stroke: typeof style.stroke === 'string' ? style.stroke : '#000000',
        strokeThickness: typeof style.strokeThickness === 'number' ? style.strokeThickness : 0,
        resolution: res,
        setStyle: (next) => this.setStyle(next),
      };
    }

    public setResolution(res: number): this { this.style.resolution = res; return this; }
    public getTextMetrics(): { ascent: number; descent: number; fontSize: number } {
      return { ascent: 16, descent: 4, fontSize: 20 };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setAlpha(a: number): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(next: string): this { this.text = next; return this; }
    public setColor(color: string): this { this.style.color = color; return this; }
    public setFontSize(size: number | string): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setStroke(color: string, thickness: number): this {
      this.style.stroke = color;
      this.style.strokeThickness = thickness;
      return this;
    }
    public setStyle(style: Record<string, unknown>): this {
      if (typeof style.color === 'string') this.style.color = style.color;
      if (typeof style.fontSize === 'string') this.style.fontSize = style.fontSize;
      if (typeof style.stroke === 'string') this.style.stroke = style.stroke;
      if (typeof style.strokeThickness === 'number') this.style.strokeThickness = style.strokeThickness;
      return this;
    }
    public setLineSpacing(): this { return this; }
    public setWordWrapWidth(): this { return this; }
    public destroy(): void { this.destroyed = true; }
  }

  class MockKey extends MockEventEmitter {
    public isDown = false;
  }

  class MockDomTarget {
    private readonly handlers = new Map<string, Set<ListenerFn>>();
    public addEventListener(type: string, fn: ListenerFn): void {
      let set = this.handlers.get(type);
      if (set === undefined) {
        set = new Set<ListenerFn>();
        this.handlers.set(type, set);
      }
      set.add(fn);
    }
    public removeEventListener(type: string, fn: ListenerFn): void {
      const set = this.handlers.get(type);
      if (set !== undefined) set.delete(fn);
    }
  }

  class MockSceneBase {
    public readonly events = new MockEventEmitter();
    public readonly textures = new MockTextureManager();
    public readonly scale = {
      width: 540,
      height: 960,
      canvas: new MockDomTarget(),
      on: (): void => {},
      off: (): void => {},
    };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        rotation: 0,
        setBackgroundColor: (): void => {},
        setScroll: (): void => {},
        setRotation: (): void => {},
      },
    };
    public readonly game = { canvas: new MockDomTarget() };
    public readonly add = {
      graphics: (): StrictWebGLSpy => new StrictWebGLSpy(this.textures),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>): MockText =>
        new MockText(x, y, text, style),
      image: (x: number, y: number, key: string): MockImage => new MockImage(x, y, key),
    };
    public readonly input = {
      activePointer: {
        x: TURRET_X,
        y: 460,
        worldX: TURRET_X,
        worldY: 460,
        isDown: false,
        leftButtonDown: (): boolean => false,
        rightButtonDown: (): boolean => false,
      },
      mouse: { disableContextMenu: (): void => {} },
      keyboard: { addKey: (): MockKey => new MockKey() },
      on: (): void => {},
      off: (): void => {},
    };
    public constructor(_config?: unknown) {}
  }

  return { MockSceneBase, StrictWebGLSpy, StrictCanvas2DSpy };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
        },
      },
    },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type SpyGfx = InstanceType<typeof StrictWebGLSpy> | InstanceType<typeof StrictCanvas2DSpy>;

interface SceneInternals {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: SpyGfx;
  fxGfx: SpyGfx;
  textures: { keys: Map<string, { width: number; height: number }> };
  renderInterp: {
    captureBeforeTick(sim: SimState): void;
    snap(sim: SimState): void;
  };
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  muzzleFlashBrightCooldownMs: number;
  redlineEnterFlashMs: number;
  aegisDischargeFlashMs: number;
  startNewRun(seed?: number): void;
  consumeSimEvents(events: readonly SimEvent[]): void;
  drawTurret(g: SpyGfx, fx: SpyGfx, angle: number, recoil: number): boolean;
  renderWorld(alpha?: number): void;
  events: { emit(ev: string): void };
}

const CANONICAL_TURRETS: ReadonlyArray<{
  readonly turretId: TurretId;
  readonly delivery: TurretDelivery;
  readonly expectedTipAxial: number;
}> = [
  { turretId: 'ashlance', delivery: 'escalating_lance', expectedTipAxial: 53.5 },
  { turretId: 'ridgebreaker', delivery: 'pierce_slug', expectedTipAxial: 49.5 },
  { turretId: 'tidereel', delivery: 'returning_blade', expectedTipAxial: 40.2 },
  { turretId: 'ashrain', delivery: 'rapid_stream', expectedTipAxial: 38.8 },
  { turretId: 'mawbore', delivery: 'breach_scatter', expectedTipAxial: 37.6 },
  { turretId: 'cinderlob', delivery: 'delayed_mortar', expectedTipAxial: 36.7 },
];

const activeScenes: AshtideScene[] = [];

function mountCleanScene(turretId: TurretId, seed: number): SceneInternals {
  const g = globalThis as Record<string, unknown>;
  g.window = {
    location: { search: `?turret=${turretId}` },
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
  activeScenes.push(scene);
  scene.create();
  const s = scene as unknown as SceneInternals;
  s.startNewRun(seed);
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.redlineEnterFlashMs = 9999;
  s.aegisDischargeFlashMs = 0;
  s.muzzleFlash.remainingMs = 0;
  s.muzzleFlashBrightCooldownMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  return s;
}

function makeWebGL(s: SceneInternals): InstanceType<typeof StrictWebGLSpy> {
  return new StrictWebGLSpy(s.textures as never);
}

function makeCanvas2D(s: SceneInternals): InstanceType<typeof StrictCanvas2DSpy> {
  return new StrictCanvas2DSpy(s.textures as never);
}

function measureAxialStats(
  shapes: readonly RecordedShape[],
  tx: number,
  ty: number,
  angle: number,
): { minAxial: number; maxAxial: number; minLatAbs: number; maxLatAbs: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  let minAxial = Number.POSITIVE_INFINITY;
  let maxAxial = Number.NEGATIVE_INFINITY;
  let minLatAbs = Number.POSITIVE_INFINITY;
  let maxLatAbs = 0;
  for (const sh of shapes) {
    for (const [vx, vy] of sh.points) {
      const rx = vx - tx;
      const ry = vy - ty;
      const axial = rx * cos + ry * sin;
      const lat = Math.abs(rx * perpX + ry * perpY);
      if (axial < minAxial) minAxial = axial;
      if (axial > maxAxial) maxAxial = axial;
      if (lat < minLatAbs) minLatAbs = lat;
      if (lat > maxLatAbs) maxLatAbs = lat;
    }
  }
  return { minAxial, maxAxial, minLatAbs, maxLatAbs };
}

function assertAllVerticesInClipBounds(shapes: readonly RecordedShape[], tag: string): void {
  for (const sh of shapes) {
    for (const [vx, vy] of sh.points) {
      expect(Number.isFinite(vx), `${tag}: vx finite`).toBe(true);
      expect(Number.isFinite(vy), `${tag}: vy finite`).toBe(true);
      expect(vx, `${tag}: vx >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(vx, `${tag}: vx <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(vy, `${tag}: vy >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(vy, `${tag}: vy <= BOTTOM_BAR_TOP_Y`).toBeLessThanOrEqual(BOTTOM_BAR_TOP_Y + 1e-4);
    }
  }
}

function countDarkAfterBright(shapes: readonly RecordedShape[]): number {
  let seenBright = false;
  let violations = 0;
  for (const sh of shapes) {
    if (sh.color === DARK_BACKING_HEX) {
      if (seenBright) violations += 1;
    } else {
      seenBright = true;
    }
  }
  return violations;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit(ev: string): void } }).events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

describe('[M5-13A] Muzzle-Flash & Barrel-Tip Alignment across all 6 canonical turrets', () => {
  it('1. aligns live stepSim fire events to each turret getTurretMuzzleTipAxial(delivery, 0) across straight & angled aims (not hardcoded 34px or recoil-retracted)', () => {
    const aimTargets = [
      { label: 'straight-up', aimX: TURRET_X, aimY: 460 },
      { label: 'angled-left', aimX: 110, aimY: 520 },
      { label: 'angled-right', aimX: 430, aimY: 520 },
    ] as const;

    for (const { turretId, delivery, expectedTipAxial } of CANONICAL_TURRETS) {
      expect(getTurretMuzzleTipAxial(delivery, 0)).toBeCloseTo(expectedTipAxial, 4);
      const s = mountCleanScene(turretId, 5131 + turretId.length);
      expect(s.sim.turret.spec.delivery).toBe(delivery);

      for (const aim of aimTargets) {
        s.sim.projectiles = [];
        s.sim.ashers = [];
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.recoil = 0;
        s.muzzleFlashBrightCooldownMs = 0;
        s.muzzleFlash.remainingMs = 0;

        s.renderInterp.captureBeforeTick(s.sim);
        const events = stepSim(s.sim, { aimX: aim.aimX, aimY: aim.aimY, holdFire: true });
        const fireEv = events.find((e): e is FireEvent => e.type === 'fire');
        expect(fireEv, `${turretId} (${aim.label}): stepSim emits fire event`).toBeDefined();
        // Verify precondition: sim itself still emits TURRET_MUZZLE_LENGTH=34px & sets recoil=1
        const simDist = Math.hypot(fireEv!.muzzleX - s.sim.turret.x, fireEv!.muzzleY - s.sim.turret.y);
        expect(simDist, `${turretId}: sim emits 34px baseline`).toBeCloseTo(TURRET_MUZZLE_LENGTH, 4);
        expect(s.sim.turret.recoil, `${turretId}: stepSim sets recoil=1`).toBe(1);

        const hashBefore = hashSimState(s.sim);
        s.consumeSimEvents(events);
        expect(hashSimState(s.sim), `${turretId}: consumeSimEvents leaves SimState immutable`).toBe(hashBefore);

        const cos = Math.cos(fireEv!.angle);
        const sin = Math.sin(fireEv!.angle);
        const rx = s.muzzleFlash.x - s.sim.turret.x;
        const ry = s.muzzleFlash.y - s.sim.turret.y;
        const axial = rx * cos + ry * sin;
        const lateral = Math.abs(rx * -sin + ry * cos);

        expect(
          axial,
          `${turretId} (${delivery}, ${aim.label}): muzzleFlash anchor axial must equal exact resting barrel tip ${expectedTipAxial}px (not 34px or recoiled)`,
        ).toBeCloseTo(expectedTipAxial, 4);
        expect(lateral, `${turretId} (${aim.label}): zero lateral drift from barrel axis`).toBeLessThan(1e-4);
        expect(s.muzzleFlash.angle).toBeCloseTo(fireEv!.angle, 6);
      }
    }
  });

  it('2. eliminates back-bite over front twin rails (ridgebreaker) & forward capacitor coil/ferrule (ashlance) and aligns all 6 turrets cleanly on WebGL + Canvas2D across normal/redline, Flash 0%/100%, and renderAlpha 0/0.5/1', () => {
    // Expected minimum axial floor of rendered foreground muzzle-flash vertices at renderAlpha=0 (recoil=0)
    // and renderAlpha=1 (full tick-0 recoil) for normal & redline bright shots:
    // - ashlance: Ring 2 forward coil ends at 41.2px, ferrule ends at 46.6px, spearhead ends at 53.5px (recoiled 49.0px)
    // - ridgebreaker: front twin rails end at 44.0px, muzzle brake spans 40.0..49.5px (recoiled 31.4..40.9px)
    // - tidereel: fork prongs end at 40.2px (all launch crescent arcs strictly ahead)
    // - ashrain: cooling jacket ends at 26.0px, muzzle-brake spans 31.0..38.8px (recoiled tip 31.3px)
    // - mawbore: choke tubes end at 32.5px, maw cowling spans 27.0..37.6px (recoiled tip 29.7px)
    // - cinderlob: mortar tube ends at 32.7px, crown spans 30.0..36.7px (recoiled tip 31.1px)
    const minFgAxialNormal: Record<TurretDelivery, number> = {
      escalating_lance: 49.5, // clears Ring 2 (41.2) by +8.3px & ferrule (46.6) by +2.9px & recoiled spearhead (49.0)
      pierce_slug: 45.0, // clears front twin rails (44.0) by +1.0px & recoiled brake (40.9) by +4.1px
      returning_blade: 45.0, // strictly ahead of 40.2px fork prongs (0.00px overlap)
      rapid_stream: 35.4, // flush at 36.3..38.8px crown & clears recoiled brake (31.3) by +4.1px
      breach_scatter: 37.0, // flush at 36.55..37.6px maw lip (petals >= 38.5px)
      delayed_mortar: 36.0, // flush at 35.7..36.7px crown lip (crescent/halo >= 42.4px)
    };
    const minFgAxialRedline: Record<TurretDelivery, number> = {
      escalating_lance: 48.3, // clears Ring 2 (41.2) by +7.1px & ferrule (46.6) by +1.7px
      pierce_slug: 43.5, // clears recoiled brake (40.9) by +2.6px (and side-port plumes > 45.0 clear 44.0 rails!)
      returning_blade: 46.8, // strictly ahead of 40.2px fork prongs
      rapid_stream: 34.4, // clears jacket (26.0) & recoiled brake (31.3) by +3.1px
      breach_scatter: 36.8, // flush at maw lip
      delayed_mortar: 35.7, // flush at crown lip
    };

    for (const { turretId, delivery } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 5132 + turretId.length);

      for (const inRedline of [false, true] as const) {
        for (const flashOn of [true, false] as const) {
          for (const renderAlpha of [0, 0.5, 1] as const) {
            s.sim.projectiles = [];
            s.sim.ashers = [];
            s.sim.turret.fireCooldown = 0;
            s.sim.turret.recoil = 0;
            s.sim.turret.heat = 0;
            s.sim.turret.inRedlineZone = false;
            s.sim.turret.overheated = false;
            s.muzzleFlashBrightCooldownMs = 0;
            s.accessibility = {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: flashOn,
              flashIntensity: flashOn ? 1.0 : 0,
              shakeEnabled: false,
              shakeIntensity: 0,
              reducedMotion: false,
            };

            s.renderInterp.captureBeforeTick(s.sim);
            const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
            const fireEv = events.find((e): e is FireEvent => e.type === 'fire')!;
            // Override inRedline on the event so we test both normal and redline flash scales deterministically
            const patchedEvents = events.map((ev) =>
              ev.type === 'fire' ? { ...ev, inRedline } : ev,
            );
            s.consumeSimEvents(patchedEvents);
            // Isolate drawTurret's muzzleFlash on fxGfx cleanly
            s.sim.turret.heat = 0;
            s.sim.turret.inRedlineZone = false;
            s.sim.turret.overheated = false;
            s.sim.projectiles = [];
            s.sim.ashers = [];

            const renderRecoil = renderAlpha; // prevRecoil=0 -> curRecoil=1
            for (const backend of ['webgl', 'canvas2d'] as const) {
              const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
              const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
              const tag = `${turretId} rl=${inRedline} flash=${flashOn} a=${renderAlpha} (${backend})`;

              s.drawTurret(worldGfx, fxGfx, fireEv.angle, renderRecoil);

              expect(fxGfx.nanCount + worldGfx.nanCount, `${tag}: 0 NaN`).toBe(0);
              expect(fxGfx.outOfRangeAlphaCount, `${tag}: alpha in [0,1]`).toBe(0);
              expect(fxGfx.strokePathCalls, `${tag}: 0 strokePath`).toBe(0);
              if (backend === 'webgl') {
                expect(fxGfx.fillPathCalls, `${tag}: WebGL 0 fillPath`).toBe(0);
              }
              expect(countDarkAfterBright(fxGfx.shapes), `${tag}: darkAfterBright === 0`).toBe(0);
              assertAllVerticesInClipBounds(fxGfx.shapes, tag);

              const fgShapes = fxGfx.shapes.filter((sh) => sh.color !== DARK_BACKING_HEX);
              const bkShapes = fxGfx.shapes.filter((sh) => sh.color === DARK_BACKING_HEX);
              expect(fgShapes.length, `${tag}: foreground muzzle flash emitted`).toBeGreaterThan(0);
              expect(bkShapes.length, `${tag}: Pass-1 dark backing emitted`).toBeGreaterThan(0);

              const fgStats = measureAxialStats(fgShapes, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
              const bkStats = measureAxialStats(bkShapes, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
              const floor =
                delivery === 'returning_blade' && !flashOn
                  ? inRedline
                    ? 45.1 // Flash-OFF redline: 45.23px (+5.03px ahead of 40.2px fork prongs)
                    : 43.9 // Flash-OFF normal: 44.01px (+3.81px ahead of 40.2px fork prongs)
                  : inRedline
                    ? minFgAxialRedline[delivery]
                    : minFgAxialNormal[delivery];

              expect(
                fgStats.minAxial,
                `${tag}: foreground rear (${fgStats.minAxial.toFixed(2)}px) must clear ${floor}px (no back-bite!)`,
              ).toBeGreaterThanOrEqual(floor);

              // Specific structural clearance guarantees for the two Port-16807 QA targets:
              if (delivery === 'pierce_slug') {
                // Disjoint side-port baffle plumes (every vertex |lat| >= 6.5) must strictly clear the 44.0px twin rails at ALL renderAlpha
                const sidePortShapes = fgShapes.filter((sh) =>
                  sh.points.every(([vx]) => Math.abs(vx - s.sim.turret.x) >= 6.5),
                );
                expect(sidePortShapes.length, `${tag}: pierce_slug side-port plumes present`).toBeGreaterThan(0);
                const sideStats = measureAxialStats(sidePortShapes, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
                expect(
                  sideStats.minAxial,
                  `${tag}: pierce_slug side-port plumes (${sideStats.minAxial.toFixed(2)}px) strictly clear 44.0px twin rails`,
                ).toBeGreaterThan(44.0);
                // At full tick-0 recoil (renderAlpha=1, recoiled brake tip=40.875px), even Pass-1 backing clears brake!
                if (renderAlpha === 1) {
                  expect(bkStats.minAxial, `${tag}: pierce_slug backing clears recoiled 40.875px brake`).toBeGreaterThan(40.9);
                }
              }
              if (delivery === 'escalating_lance') {
                // Both fg AND Pass-1 backing must strictly clear the 3rd forward capacitor coil (41.2px) at ALL renderAlpha!
                expect(
                  bkStats.minAxial,
                  `${tag}: ashlance backing (${bkStats.minAxial.toFixed(2)}px) strictly clears 41.2px 3rd capacitor coil`,
                ).toBeGreaterThan(46.0);
                // Disjoint side parallel rail-discharge needles (every vertex |lat| >= 4.0) must start strictly ahead of 53.5px spearhead tip!
                const sideNeedleShapes = fgShapes.filter((sh) =>
                  sh.points.every(([vx]) => Math.abs(vx - s.sim.turret.x) >= 4.0),
                );
                expect(sideNeedleShapes.length, `${tag}: ashlance side needles present`).toBeGreaterThan(0);
                const sideStats = measureAxialStats(sideNeedleShapes, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
                expect(
                  sideStats.minAxial,
                  `${tag}: ashlance side needles (${sideStats.minAxial.toFixed(2)}px) start ahead of 53.5px spearhead`,
                ).toBeGreaterThan(53.5);
              }
              if (delivery === 'returning_blade') {
                // Even Pass-1 dark backing clears the 40.2px beveled fork prongs with 0.00px overlap!
                expect(
                  bkStats.minAxial,
                  `${tag}: tidereel backing (${bkStats.minAxial.toFixed(2)}px) strictly clears 40.2px fork prongs`,
                ).toBeGreaterThan(40.2);
              }
            }
          }
        }
      }
    }
  });

  it('3. preserves direct s.muzzleFlash test fixture injection, delivery fallback when ev.delivery is omitted, and fail-closed hostile inputs', () => {
    // 3A. Omitting ev.delivery resolves cleanly via turret.spec.delivery
    for (const { turretId, delivery, expectedTipAxial } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 5133 + turretId.length);
      const legacyEv: FireEvent = {
        type: 'fire',
        tick: 12,
        weaponId: TURRET_BY_ID[turretId].id,
        muzzleX: TURRET_X,
        muzzleY: TURRET_Y - TURRET_MUZZLE_LENGTH,
        angle: -Math.PI / 2,
        heatRatio: 0.25,
        inRedline: false,
      };
      s.consumeSimEvents([legacyEv]);
      expect(
        TURRET_Y - s.muzzleFlash.y,
        `${turretId} (${delivery}): omitted ev.delivery resolves to ${expectedTipAxial}px`,
      ).toBeCloseTo(expectedTipAxial, 4);
    }

    // 3B. Direct s.muzzleFlash = { x, y, ... } injection (audit-r101 / m5-12 contract) is NOT overwritten by drawTurret
    const sInject = mountCleanScene('ashlance', 5134);
    const customX = TURRET_X + 12;
    const customY = TURRET_Y - 34;
    sInject.muzzleFlash = {
      x: customX,
      y: customY,
      angle: -Math.PI / 2,
      remainingMs: 52,
      totalMs: 52,
      inRedline: false,
      bright: true,
    };
    const wglWorld = makeWebGL(sInject);
    const wglFx = makeWebGL(sInject);
    sInject.drawTurret(wglWorld, wglFx, -Math.PI / 2, 0);
    expect(sInject.muzzleFlash.x).toBe(customX);
    expect(sInject.muzzleFlash.y).toBe(customY);
    const fgInject = wglFx.shapes.filter((sh) => sh.color !== DARK_BACKING_HEX);
    expect(fgInject.length).toBeGreaterThan(0);
    // Custom X (+12) is preserved in rendered centroid (centered around TURRET_X + 12)
    let sumX = 0;
    let pts = 0;
    for (const sh of fgInject) {
      for (const [vx] of sh.points) {
        sumX += vx;
        pts += 1;
      }
    }
    expect(sumX / pts).toBeCloseTo(customX, 1);

    // 3C. Hostile turret coordinates / angles fail closed with 0 throws & 0 NaN draws
    const sHostile = mountCleanScene('ridgebreaker', 5135);
    const hostileCases: ReadonlyArray<{
      readonly label: string;
      readonly tx: number;
      readonly ty: number;
      readonly evAngle: number;
      readonly evX: number;
      readonly evY: number;
    }> = [
      { label: 'turret.x=NaN', tx: Number.NaN, ty: TURRET_Y, evAngle: -Math.PI / 2, evX: TURRET_X, evY: TURRET_Y - 34 },
      { label: 'turret.y=2e6', tx: TURRET_X, ty: 2e6, evAngle: -Math.PI / 2, evX: TURRET_X, evY: TURRET_Y - 34 },
      { label: 'ev.angle=NaN', tx: TURRET_X, ty: TURRET_Y, evAngle: Number.NaN, evX: TURRET_X, evY: TURRET_Y - 34 },
      { label: 'ev.angle=2e6', tx: TURRET_X, ty: TURRET_Y, evAngle: 2e6, evX: TURRET_X, evY: TURRET_Y - 34 },
      { label: 'all-NaN', tx: Number.NaN, ty: Number.NaN, evAngle: Number.NaN, evX: Number.NaN, evY: Number.NaN },
    ];
    for (const hc of hostileCases) {
      sHostile.sim.turret.x = hc.tx;
      sHostile.sim.turret.y = hc.ty;
      sHostile.muzzleFlashBrightCooldownMs = 0;
      expect(() =>
        sHostile.consumeSimEvents([
          {
            type: 'fire',
            tick: 20,
            weaponId: 'ridgebreaker',
            delivery: 'pierce_slug',
            muzzleX: hc.evX,
            muzzleY: hc.evY,
            angle: hc.evAngle,
            heatRatio: 0.2,
            inRedline: false,
          },
        ]),
      ).not.toThrow();

      // Must fall back to ev.muzzleX/Y (never compute cos/sin on invalid origin/angle)
      if (Number.isNaN(hc.evX)) {
        expect(Number.isNaN(sHostile.muzzleFlash.x), `${hc.label}: preserves NaN fallback`).toBe(true);
      } else {
        expect(sHostile.muzzleFlash.x, `${hc.label}: falls back to ev.muzzleX`).toBe(hc.evX);
        expect(sHostile.muzzleFlash.y, `${hc.label}: falls back to ev.muzzleY`).toBe(hc.evY);
      }

      // Rendering on valid turret pivot must emit 0 NaN even with hostile muzzleFlash values
      sHostile.sim.turret.x = TURRET_X;
      sHostile.sim.turret.y = TURRET_Y;
      const wg = makeWebGL(sHostile);
      const wf = makeWebGL(sHostile);
      expect(() => sHostile.drawTurret(wg, wf, -Math.PI / 2, 0)).not.toThrow();
      expect(wg.nanCount + wf.nanCount, `${hc.label}: 0 NaN in drawTurret`).toBe(0);
    }
  });

  it('4. preserves M5-12 live tick-0 z-order (aligned muzzleFlash strictly BEFORE emerging projectile) across all 6 turrets on WebGL + Canvas2D', () => {
    for (const { turretId, delivery, expectedTipAxial } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 5136 + turretId.length);
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;
      s.muzzleFlashBrightCooldownMs = 0;
      s.renderInterp.captureBeforeTick(s.sim);
      const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
      s.consumeSimEvents(events);
      expect(TURRET_Y - s.muzzleFlash.y, `${turretId}: aligned before renderWorld`).toBeCloseTo(expectedTipAxial, 4);

      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.sim.ashers = [];
      expect(s.sim.projectiles.length, `${turretId}: live projectile spawned`).toBeGreaterThanOrEqual(1);

      for (const backend of ['webgl', 'canvas2d'] as const) {
        const worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        const fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.worldGfx = worldGfx;
        s.fxGfx = fxGfx;

        // Solo muzzleFlash pass
        const savedProj = s.sim.projectiles.slice();
        s.sim.projectiles = [];
        s.renderWorld(0);
        const muzzleOnlyCount = fxGfx.shapes.length;

        // Combined live tick-0 pass (aligned muzzleFlash + emerging projectile)
        s.sim.projectiles = savedProj;
        s.renderWorld(0);
        expect(fxGfx.nanCount + worldGfx.nanCount, `${turretId} (${backend}): 0 NaN`).toBe(0);
        if (backend === 'webgl') {
          expect(fxGfx.strokePathCalls + worldGfx.strokePathCalls, `${turretId} (${backend}): 0 strokePath`).toBe(0);
        }
        expect(
          fxGfx.shapes.length,
          `${turretId} (${backend}): combined frame emits both aligned muzzleFlash & projectile`,
        ).toBeGreaterThan(muzzleOnlyCount);
        // First shape in fxGfx is still the Pass-1 dark backing of the aligned muzzle flash!
        expect(fxGfx.shapes[0]!.color, `${turretId} (${delivery}, ${backend}): muzzleFlash backing first`).toBe(
          DARK_BACKING_HEX,
        );
      }
    }
  });

  it('5. keeps throttled (!bright) rapid bursts & angled shots aligned to barrel tip with zero back-bite, zero dark backing on !bright, and strict clipBounds', () => {
    // 5A. Throttled (!bright) repeat shot within 340ms across all 6 turrets (WebGL + Canvas2D)
    const minThrottledFgAxial: Record<TurretDelivery, number> = {
      escalating_lance: 50.5, // clears 41.2px Coil 2 & 46.6px ferrule cleanly
      pierce_slug: 46.0, // clears 44.0px twin rails cleanly
      returning_blade: 43.5, // strictly ahead of 40.2px fork prongs
      rapid_stream: 37.5, // throttled rapid_stream 10-gon disk (center +5, r=6 -> rear -1 -> 37.8px)
      breach_scatter: 38.0, // throttled 3-petal bloom (no core disk; petals start +0.8..+1.0*sm >= 38.3px)
      delayed_mortar: 40.0, // throttled mortar crown & halo (no core disk; >= 40.5px)
    };

    for (const { turretId, delivery, expectedTipAxial } of CANONICAL_TURRETS) {
      const s = mountCleanScene(turretId, 5137 + turretId.length);
      // Arm 340ms bright cooldown so the live fire event enters throttled (!bright) mode
      s.muzzleFlashBrightCooldownMs = 200;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.recoil = 0;
      s.renderInterp.captureBeforeTick(s.sim);
      const events = stepSim(s.sim, { aimX: TURRET_X, aimY: 460, holdFire: true });
      const fireEv = events.find((e): e is FireEvent => e.type === 'fire')!;
      s.consumeSimEvents(events);

      expect(s.muzzleFlash.bright, `${turretId}: rapid repeat is cadence-throttled (!bright)`).toBe(false);
      expect(TURRET_Y - s.muzzleFlash.y, `${turretId}: !bright anchor still at ${expectedTipAxial}px`).toBeCloseTo(
        expectedTipAxial,
        4,
      );

      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      for (const backend of ['webgl', 'canvas2d'] as const) {
        const wg = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        const fx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        const tag = `${turretId} throttled (${backend})`;
        s.drawTurret(wg, fx, fireEv.angle, 0);
        expect(fx.nanCount, `${tag}: 0 NaN`).toBe(0);
        expect(fx.strokePathCalls, `${tag}: 0 strokePath`).toBe(0);
        expect(fx.shapes.length, `${tag}: emits throttled ember shapes`).toBeGreaterThan(0);
        expect(
          fx.shapes.some((sh) => sh.color === DARK_BACKING_HEX),
          `${tag}: !bright stays strictly unbacked`,
        ).toBe(false);
        assertAllVerticesInClipBounds(fx.shapes, tag);
        const stats = measureAxialStats(fx.shapes, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
        expect(
          stats.minAxial,
          `${tag}: throttled rear (${stats.minAxial.toFixed(2)}px) >= ${minThrottledFgAxial[delivery]}px`,
        ).toBeGreaterThanOrEqual(minThrottledFgAxial[delivery]);
      }
    }

    // 5B. Angled left/right live shots for ridgebreaker & ashlance preserve rotated axial clearance & clipBounds
    for (const cfg of [
      { turretId: 'ridgebreaker' as const, minFgAxial: 45.0 },
      { turretId: 'ashlance' as const, minFgAxial: 49.5 },
    ]) {
      const s = mountCleanScene(cfg.turretId, 5138 + cfg.turretId.length);
      for (const aim of [
        { label: 'angled-left', aimX: 90, aimY: 540 },
        { label: 'angled-right', aimX: 450, aimY: 540 },
      ]) {
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.recoil = 0;
        s.muzzleFlashBrightCooldownMs = 0;
        s.renderInterp.captureBeforeTick(s.sim);
        const events = stepSim(s.sim, { aimX: aim.aimX, aimY: aim.aimY, holdFire: true });
        const fireEv = events.find((e): e is FireEvent => e.type === 'fire')!;
        s.consumeSimEvents(events);
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.sim.turret.overheated = false;

        for (const backend of ['webgl', 'canvas2d'] as const) {
          const wg = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          const fx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
          const tag = `${cfg.turretId} ${aim.label} (${backend})`;
          s.drawTurret(wg, fx, fireEv.angle, 0);
          expect(fx.nanCount, `${tag}: 0 NaN`).toBe(0);
          expect(fx.strokePathCalls, `${tag}: 0 strokePath`).toBe(0);
          assertAllVerticesInClipBounds(fx.shapes, tag);
          const fg = fx.shapes.filter((sh) => sh.color !== DARK_BACKING_HEX);
          const stats = measureAxialStats(fg, s.sim.turret.x, s.sim.turret.y, fireEv.angle);
          expect(
            stats.minAxial,
            `${tag}: rotated fg rear (${stats.minAxial.toFixed(2)}px) >= ${cfg.minFgAxial}px`,
          ).toBeGreaterThanOrEqual(cfg.minFgAxial);
        }
      }
    }
  });
});
