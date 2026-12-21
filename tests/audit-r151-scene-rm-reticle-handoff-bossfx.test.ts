import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
  readonly lineWidth?: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

const { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics } = vi.hoisted(() => {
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

  class MockCanvas2DGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
    public destroyed = false;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public nanCount = 0;
    public outOfRangeAlphaCount = 0;
    public readonly ops: RecordedOp[] = [];
    protected currentColor = 0;
    protected currentAlpha = 1;
    protected currentLineWidth = 1;
    protected currentLineColor = 0;
    protected currentLineAlpha = 1;
    private pathMinX = Number.POSITIVE_INFINITY;
    private pathMaxX = Number.NEGATIVE_INFINITY;
    private pathMinY = Number.POSITIVE_INFINITY;
    private pathMaxY = Number.NEGATIVE_INFINITY;
    private pathPoints = 0;
    private readonly textures: MockTextureManager;

    public constructor(textures: MockTextureManager) {
      this.textures = textures;
    }

    protected checkFinite(...vals: readonly number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i]!)) this.nanCount += 1;
      }
    }

    protected checkColorAlpha(color: number, alpha: number): void {
      this.checkFinite(color, alpha);
      if (!Number.isFinite(alpha) || alpha < -1e-6 || alpha > 1 + 1e-6) {
        this.outOfRangeAlphaCount += 1;
      }
    }

    private resetPath(): void {
      this.pathMinX = Number.POSITIVE_INFINITY;
      this.pathMaxX = Number.NEGATIVE_INFINITY;
      this.pathMinY = Number.POSITIVE_INFINITY;
      this.pathMaxY = Number.NEGATIVE_INFINITY;
      this.pathPoints = 0;
    }

    private pushPt(x: number, y: number): void {
      this.checkFinite(x, y);
      if (x < this.pathMinX) this.pathMinX = x;
      if (x > this.pathMaxX) this.pathMaxX = x;
      if (y < this.pathMinY) this.pathMinY = y;
      if (y > this.pathMaxY) this.pathMaxY = y;
      this.pathPoints += 1;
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
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
      this.resetPath();
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkColorAlpha(color, alpha);
      this.currentColor = color;
      this.currentAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkFinite(width);
      this.checkColorAlpha(color, alpha);
      this.currentLineWidth = width;
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        kind: 'rect',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.strokeRectCalls += 1;
      this.ops.push({
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        minX: Math.min(x, x + w),
        maxX: Math.max(x, x + w),
        minY: Math.min(y, y + h),
        maxY: Math.max(y, y + h),
      });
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
      this.resetPath();
      return this;
    }
    public moveTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }
    public lineTo(x: number, y: number): this {
      this.pushPt(x, y);
      return this;
    }
    public closePath(): this {
      return this;
    }
    public fillPath(): this {
      this.ops.push({
        kind: 'fillPath',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: this.pathPoints > 0 ? this.pathMinX : 0,
        maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
        minY: this.pathPoints > 0 ? this.pathMinY : 0,
        maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
      });
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.ops.push({
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
        lineWidth: this.currentLineWidth,
        minX: this.pathPoints > 0 ? this.pathMinX : 0,
        maxX: this.pathPoints > 0 ? this.pathMaxX : 0,
        minY: this.pathPoints > 0 ? this.pathMinY : 0,
        maxY: this.pathPoints > 0 ? this.pathMaxY : 0,
      });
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

  class MockWebGLGraphics extends MockCanvas2DGraphics {
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.checkFinite(x0, y0, x1, y1, x2, y2);
      this.ops.push({
        kind: 'tri',
        color: this.currentColor,
        alpha: this.currentAlpha,
        minX: Math.min(x0, x1, x2),
        maxX: Math.max(x0, x1, x2),
        minY: Math.min(y0, y1, y2),
        maxY: Math.max(y0, y1, y2),
      });
      return this;
    }
  }

  class MockImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setDisplaySize(): this { return this; }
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
    public setOrigin(): this { return this; }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this { return this; }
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
    public setScale(): this { return this; }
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
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(size: string | number): this {
      this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
      return this;
    }
    public setPadding(): this { return this; }
    public setAlign(): this { return this; }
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
    public setBackgroundColor(): this { return this; }
    public setScroll(x: number, y: number): this {
      this.scrollX = x;
      this.scrollY = y;
      return this;
    }
    public setZoom(): this { return this; }
    public setViewport(): this { return this; }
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

  return { MockSceneBase, MockWebGLGraphics, MockCanvas2DGraphics };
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
type MockCanvas2DGraphicsInst = InstanceType<typeof MockCanvas2DGraphics>;

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  bright: boolean;
  highPriority: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  kind: 'spark' | 'shard' | 'steam';
  bright?: boolean;
}

interface SceneInternals {
  sim: SimState;
  textures: unknown;
  worldGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  fxGfx: MockWebGLGraphicsInst | MockCanvas2DGraphicsInst;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  visualTimeMs: number;
  aimX: number;
  aimY: number;
  reticleThermalVisualBrink: boolean;
  reticleThermalVisualBrinkCooldownMs: number;
  hitstopController: {
    remainingMs: number;
    reset(): void;
    setConfig(cfg: { enabled?: boolean }): void;
    trigger(reason: string, durationMs: number): boolean;
  };
  hitFlashController: {
    reset(clearCooldowns?: boolean): void;
  };
  damageNumberPool: {
    clear(): void;
    getActiveCount(): number;
    getPendingCount(): number;
    getActiveView(): ReadonlyArray<{ damage: number; text: string }>;
    advancePendingReveals(dtMs: number): void;
  };
  damageAggregator: {
    clear(): void;
  };
  sweepCalloutLabel: {
    text: string;
    visible: boolean;
    style: { color: string };
  };
  sweepCalloutTimerMs: number;
  sweepCalloutIsBossPriority: boolean;
  sweepCalloutBossKind: 'interrupt' | 'tether' | 'vent' | null;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  renderInterp: { snap(sim: SimState): void };
  resetTransientWorldFxPools(resetCooldowns?: boolean): void;
  resetExpansionFxPools(resetCooldowns?: boolean): void;
  resetBossDeathFxState(resetCooldowns?: boolean): void;
  capturePreStepAsherSnapshots(): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  cycleFlashAccessibility(): void;
  renderWorld(alpha?: number): void;
}

const activeScenes: AshtideScene[] = [];

function mountCleanScene(): { scene: AshtideScene; s: SceneInternals } {
  const scene = new AshtideScene();
  scene.getMetaStore().resetForTesting({
    ash: 0,
    onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
  });
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneInternals;
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.cinderlets = [];
  s.sim.vacuumLanes = [];
  s.sim.painShackles = [];
  s.sim.phase = 'combat';
  s.sim.tick = 400;
  s.sim.hp = 90;
  s.sim.maxHp = 100;
  s.sim.turret.overheated = false;
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.throttleTier = 1;
  s.sim.turret.fireCooldown = 999;
  s.aimX = TURRET_X;
  s.aimY = 360;
  s.armoryOpen = false;
  s.prefersReducedMotion = false;
  s.visualTimeMs = 250;
  s.reticleThermalVisualBrink = false;
  s.reticleThermalVisualBrinkCooldownMs = 0;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: true,
    shakeIntensity: 1.0,
    reducedMotion: false,
  };
  s.hitstopController.reset();
  s.hitFlashController.reset(true);
  s.damageNumberPool.clear();
  s.damageAggregator.clear();
  s.resetTransientWorldFxPools(true);
  s.resetExpansionFxPools(true);
  s.resetBossDeathFxState(true);
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeWebGL(s: SceneInternals): MockWebGLGraphicsInst {
  return new MockWebGLGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockWebGLGraphics>[0],
  );
}

function makeCanvas2D(s: SceneInternals): MockCanvas2DGraphicsInst {
  const g = new MockCanvas2DGraphics(
    s.textures as unknown as ConstructorParameters<typeof MockCanvas2DGraphics>[0],
  );
  expect(typeof (g as unknown as { fillTriangle?: unknown }).fillTriangle).toBe('undefined');
  return g;
}

function makeLivingAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 5001,
    kind: 'ash-dragger',
    archetype: 'crawler',
    x: TURRET_X,
    y: 360,
    vx: 0,
    vy: 12,
    radius: 16,
    hp: 300,
    maxHp: 300,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.3,
    speed: 24,
    damage: 10,
    attackCooldown: 30,
    attackInterval: 60,
    isBoss: false,
    isElite: false,
    ...overrides,
  } as unknown as Asher;
}

function makeLivingBoss(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 9001,
    kind: 'tidebringer-ashencrown',
    tidebringerId: 'tidebringer-ashencrown',
    archetype: 'boss',
    x: TURRET_X,
    y: 320,
    vx: 0,
    vy: 8,
    radius: 46,
    hp: 4000,
    maxHp: 5000,
    armor: 0,
    shield: 400,
    maxShield: 720,
    hardness: 0.35,
    speed: 14,
    damage: 20,
    attackCooldown: 30,
    attackInterval: 60,
    isBoss: true,
    isElite: false,
    formIndex: 2,
    entranceComplete: true,
    ...overrides,
  } as unknown as Asher;
}

function serializeOps(ops: readonly RecordedOp[]): string {
  return ops
    .map(
      (op) =>
        `${op.kind}:${op.color.toString(16)}:${op.alpha.toFixed(6)}:${op.lineWidth !== undefined ? op.lineWidth.toFixed(4) : ''}:${op.minX.toFixed(2)},${op.minY.toFixed(2)},${op.maxX.toFixed(2)},${op.maxY.toFixed(2)}`,
    )
    .join('|');
}

function opCenterDist(op: RecordedOp, cx: number, cy: number): number {
  return Math.hypot((op.minX + op.maxX) * 0.5 - cx, (op.minY + op.maxY) * 0.5 - cy);
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    (sc as unknown as { events: { emit: (ev: string) => void } }).events.emit('shutdown');
  }
});

describe('R151-2 & R151-3 — Real-player reducedMotion Reticle, Handoff & Transient Boss/Hit FX Parity', () => {
  describe('[R151-2A · P1] World Reticle Thermal Arc & Redline Tick reducedMotion + >1e6 fail-closed parity', () => {
    it('enforces exact Flash-OFF color & alpha parity across Below-Redline, Redline, Overheat Brink & Redline Tick under BOTH RM pathways and >1e6 flashIntensity (WebGL + Canvas2D)', () => {
      const bands = [
        {
          label: 'below-redline (50%)',
          heatFrac: 0.5,
          inRedline: false,
          offArcColor: 0xc8a472,
          offArcAlpha: 0.88,
          onArcColor: 0xe0be8a,
          offTickColor: 0xd4a458,
          offTickAlpha: 0.88,
          onTickColor: 0xf5be58,
        },
        {
          label: 'redline (75%)',
          heatFrac: 0.75,
          inRedline: true,
          offArcColor: 0xe8a438,
          offArcAlpha: 0.9,
          onArcColor: 0xf5be58,
          offTickColor: 0xe8d5b5,
          offTickAlpha: 0.9,
          onTickColor: 0xfef3c7,
        },
        {
          label: 'brink (92%)',
          heatFrac: 0.92,
          inRedline: false,
          offArcColor: 0xe86d50,
          offArcAlpha: 0.86,
          onArcColor: 0xf27d5f,
          offTickColor: 0xe8d5b5,
          offTickAlpha: 0.9,
          onTickColor: 0xfef3c7,
        },
      ] as const;

      for (const backend of ['webgl', 'canvas2d'] as const) {
        const { s } = mountCleanScene();
        s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        const maxHeat = s.sim.turret.spec.maxHeat;

        for (const band of bands) {
          const renderReticleOps = (
            a11y: AccessibilitySettings & { reducedMotion?: boolean },
            prefersRM: boolean,
            timeMs = 156.25,
          ): readonly RecordedOp[] => {
            s.sim.turret.overheated = false;
            s.sim.turret.heat = maxHeat * band.heatFrac;
            s.sim.turret.inRedlineZone = band.inRedline;
            s.reticleThermalVisualBrink = band.heatFrac >= 0.88;
            s.reticleThermalVisualBrinkCooldownMs = 0;
            s.accessibility = a11y;
            s.prefersReducedMotion = prefersRM;
            s.visualTimeMs = timeMs;
            s.worldGfx.clear();
            s.fxGfx.clear();
            s.renderWorld(1);
            expect(s.fxGfx.nanCount, `${backend}/${band.label}: 0 NaN`).toBe(0);
            expect(s.fxGfx.outOfRangeAlphaCount, `${backend}/${band.label}: 0 out-of-range alpha`).toBe(0);
            if (backend === 'webgl') {
              expect(s.fxGfx.strokePathCalls, `${backend}/${band.label}: 0 WebGL strokePath`).toBe(0);
            }
            return s.fxGfx.ops.filter((op) => opCenterDist(op, TURRET_X, 360) <= 30);
          };

          // 1. Flash-OFF baseline
          const offOps = renderReticleOps(
            { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false },
            false,
          );
          const offArc = offOps.filter((op) => op.color === band.offArcColor);
          const offTick = offOps.filter((op) => op.color === band.offTickColor);
          expect(offArc.length, `${backend}/${band.label}: Flash-OFF arc present`).toBeGreaterThan(0);
          expect(offArc[0]!.alpha).toBeCloseTo(band.offArcAlpha, 6);
          expect(offTick.length, `${backend}/${band.label}: Flash-OFF tick present`).toBeGreaterThan(0);
          expect(offTick[0]!.alpha).toBeCloseTo(band.offTickAlpha, 6);

          // 2. Non-RM Flash-ON negative control brightens both arc & tick
          const onOps = renderReticleOps(
            { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
            false,
          );
          expect(
            onOps.some((op) => op.color === band.onArcColor),
            `${backend}/${band.label}: non-RM Flash-ON arc brightens`,
          ).toBe(true);
          expect(
            onOps.some((op) => op.color === band.onTickColor),
            `${backend}/${band.label}: non-RM Flash-ON tick brightens`,
          ).toBe(true);
          expect(serializeOps(onOps)).not.toBe(serializeOps(offOps));

          // 3. BOTH RM pathways with Flash-ON 100% match Flash-OFF bit-for-bit across time samples
          for (const rm of [
            { label: 'accessibility.reducedMotion', a11yRm: true, prefersRm: false },
            { label: 'prefersReducedMotion', a11yRm: false, prefersRm: true },
          ] as const) {
            for (const t of [0, 156.25, 312.5]) {
              const rmOps = renderReticleOps(
                {
                  ...DEFAULT_ACCESSIBILITY,
                  flashEnabled: true,
                  flashIntensity: 1.0,
                  reducedMotion: rm.a11yRm,
                },
                rm.prefersRm,
                t,
              );
              expect(
                serializeOps(rmOps),
                `${backend}/${band.label}/${rm.label}@t=${t}: exact Flash-OFF parity`,
              ).toBe(serializeOps(offOps));
              expect(
                rmOps.some((op) => op.color === band.onArcColor || op.color === band.onTickColor),
                `${backend}/${band.label}/${rm.label}: 0 Flash-ON hue leaks`,
              ).toBe(false);
            }
          }

          // 4. Hostile > 1e6 / NaN / Infinity flashIntensity fails closed to Flash-OFF baseline
          for (const badFi of [1e6 + 1, 1e9, Number.POSITIVE_INFINITY, Number.NaN] as const) {
            const badOps = renderReticleOps(
              {
                ...DEFAULT_ACCESSIBILITY,
                flashEnabled: true,
                flashIntensity: badFi,
                reducedMotion: false,
              },
              false,
            );
            expect(
              serializeOps(badOps),
              `${backend}/${band.label}/fi=${String(badFi)}: fails closed to Flash-OFF`,
            ).toBe(serializeOps(offOps));
          }
        }
      }
    });
  });

  describe('[R151-2B · P1] World Reticle Overheat Lock Cross reducedMotion parity (matching HUD ghost copy)', () => {
    it('clamps world overheat lock cross to calm 0xe66a6a @ 0.86 under BOTH RM pathways and >1e6 flashIntensity (WebGL + Canvas2D)', () => {
      for (const backend of ['webgl', 'canvas2d'] as const) {
        const { s } = mountCleanScene();
        s.worldGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.fxGfx = backend === 'webgl' ? makeWebGL(s) : makeCanvas2D(s);
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;

        const captureCross = (
          a11y: AccessibilitySettings & { reducedMotion?: boolean },
          prefersRM: boolean,
        ) => {
          s.accessibility = a11y;
          s.prefersReducedMotion = prefersRM;
          s.visualTimeMs = 136;
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.renderWorld(1);
          expect(s.fxGfx.nanCount).toBe(0);
          expect(s.fxGfx.outOfRangeAlphaCount).toBe(0);
          if (backend === 'webgl') {
            expect(s.fxGfx.strokePathCalls).toBe(0);
          }
          return s.fxGfx.ops
            .filter((op) => op.color === 0xe66a6a || op.color === 0xff7a7a)
            .map((op) => ({ color: op.color, alpha: Number(op.alpha.toFixed(6)) }));
        };

        const offCross = captureCross(
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          false,
        );
        expect(offCross.length, `${backend}: Flash-OFF lock cross drawn`).toBeGreaterThan(0);
        expect(offCross.every((c) => c.color === 0xe66a6a && c.alpha === 0.86)).toBe(true);

        const onCross = captureCross(
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          false,
        );
        expect(onCross.length).toBeGreaterThan(0);
        expect(onCross.every((c) => c.color === 0xff7a7a && c.alpha === 0.98)).toBe(true);

        for (const rm of [
          { label: 'accessibility.reducedMotion', a11yRm: true, prefersRm: false },
          { label: 'prefersReducedMotion', a11yRm: false, prefersRm: true },
        ] as const) {
          const rmCross = captureCross(
            {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: rm.a11yRm,
            },
            rm.prefersRm,
          );
          expect(rmCross, `${backend}/${rm.label}: matches HUD ghost 0xe66a6a @ 0.86`).toEqual(
            offCross,
          );
        }

        const hugeFiCross = captureCross(
          {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1e7,
            reducedMotion: false,
          },
          false,
        );
        expect(hugeFiCross, `${backend}/fi=1e7: fails closed to 0xe66a6a @ 0.86`).toEqual(offCross);
      }
    });
  });

  describe('[R151-3A · P2] consumeSimEvents Damage-Number Handoff Delay under reducedMotion', () => {
    it('reveals damage numbers immediately (revealDelayMs === 0) when hitstop === 0 under BOTH RM pathways (while keeping 24-44ms handoff delay for non-RM Flash-ON and preserving hitstop deferral)', () => {
      const hitCases = [
        { label: 'normal hit', isCrit: false, armorMitigated: 0, damage: 28 },
        { label: 'crit hit', isCrit: true, armorMitigated: 0, damage: 56 },
        { label: 'armor-mitigated hit', isCrit: false, armorMitigated: 12, damage: 18 },
      ] as const;

      for (const hc of hitCases) {
        const runHitCase = (
          a11y: AccessibilitySettings & { reducedMotion?: boolean },
          prefersRM: boolean,
          preArmHitstopMs = 0,
        ) => {
          const { s } = mountCleanScene();
          const target = makeLivingAsher({ id: 7001, hp: 400, maxHp: 400, hardness: 0.5 });
          s.sim.ashers = [target];
          s.accessibility = a11y;
          s.prefersReducedMotion = prefersRM;
          if (preArmHitstopMs > 0) {
            s.hitstopController.setConfig({ enabled: true });
            s.hitstopController.trigger('crit', preArmHitstopMs);
          } else {
            s.hitstopController.setConfig({ enabled: false });
          }

          const hitEv: SimEvent = {
            type: 'hit',
            tick: 401,
            targetId: target.id,
            x: target.x,
            y: target.y,
            damage: hc.damage,
            hpDamage: hc.damage,
            shieldDamage: 0,
            armorMitigated: hc.armorMitigated,
            hardness: target.hardness,
            isCrit: hc.isCrit,
            piercedCount: 0,
            angle: -Math.PI / 2,
          } as unknown as SimEvent;

          s.consumeSimEvents([hitEv]);
          return {
            activeCount: s.damageNumberPool.getActiveCount(),
            pendingCount: s.damageNumberPool.getPendingCount(),
            pool: s.damageNumberPool,
          };
        };

        // 1. Non-RM Flash-ON negative control: white hit-flash active -> 24-44ms handoff delay (pending=1, active=0)
        const onRes = runHitCase(
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          false,
        );
        expect(onRes.activeCount, `${hc.label} non-RM Flash-ON: deferred at t=0`).toBe(0);
        expect(onRes.pendingCount, `${hc.label} non-RM Flash-ON: queued in handoff`).toBe(1);
        onRes.pool.advancePendingReveals(15);
        expect(onRes.pool.getActiveCount(), `${hc.label} non-RM Flash-ON: still pending at 15ms`).toBe(0);
        onRes.pool.advancePendingReveals(35);
        expect(onRes.pool.getActiveCount(), `${hc.label} non-RM Flash-ON: reveals by 50ms`).toBe(1);

        // 2. Flash-OFF baseline: immediate reveal (active=1, pending=0)
        const offRes = runHitCase(
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          false,
        );
        expect(offRes.activeCount, `${hc.label} Flash-OFF: immediate reveal`).toBe(1);
        expect(offRes.pendingCount, `${hc.label} Flash-OFF: 0 pending`).toBe(0);

        // 3. BOTH RM pathways with Flash-ON 100% & hitstop=0: immediate reveal (revealDelayMs === 0)
        for (const rm of [
          { label: 'accessibility.reducedMotion', a11yRm: true, prefersRm: false },
          { label: 'prefersReducedMotion', a11yRm: false, prefersRm: true },
        ] as const) {
          const rmRes = runHitCase(
            {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: rm.a11yRm,
            },
            rm.prefersRm,
          );
          expect(
            rmRes.activeCount,
            `${hc.label} ${rm.label}: immediate reveal (revealDelayMs === 0)`,
          ).toBe(1);
          expect(
            rmRes.pendingCount,
            `${hc.label} ${rm.label}: 0 stalled handoff delay`,
          ).toBe(0);

          // Positive control: active hitstop STILL defers reveal even under RM
          const hitstopRes = runHitCase(
            {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: rm.a11yRm,
            },
            rm.prefersRm,
            30,
          );
          expect(
            hitstopRes.activeCount,
            `${hc.label} ${rm.label} with hitstop=30ms: still waits for hitstop`,
          ).toBe(0);
          expect(hitstopRes.pendingCount).toBe(1);
        }
      }
    });
  });

  describe('[R151-3B · P2] consumeSimEvents Transient Hit/Boss Rings, Sparks & Callouts RM Flash-OFF Parity', () => {
    it('routes Boss phase/ability/barrage/melee, tether snap, barrier deflect & shield-pierce-block rings, sparks & callouts to exact Flash-OFF parity under BOTH RM pathways', () => {
      interface FxSnapshot {
        readonly rings: ReadonlyArray<{ color: number; alpha: number }>;
        readonly particles: ReadonlyArray<{ kind: string; color: number }>;
        readonly calloutColor: string | null;
        readonly renderedFxOps: string;
      }

      const captureScenario = (
        setupAndDispatch: (s: SceneInternals) => void,
        a11y: AccessibilitySettings & { reducedMotion?: boolean },
        prefersRM: boolean,
      ): FxSnapshot => {
        const { s } = mountCleanScene();
        s.accessibility = a11y;
        s.prefersReducedMotion = prefersRM;
        setupAndDispatch(s);
        const rings = s.impactRings
          .filter((r) => r.active)
          .map((r) => ({ color: r.color, alpha: Number(r.alpha.toFixed(6)) }));
        const particles = s.particles
          .filter((p) => p.active)
          .map((p) => ({ kind: p.kind, color: p.color }));
        const calloutColor = s.sweepCalloutLabel.visible ? s.sweepCalloutLabel.style.color : null;
        s.aimX = 120;
        s.aimY = 640;
        s.visualTimeMs = 0;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        const renderedFxOps = serializeOps(
          s.fxGfx.ops.filter(
            (op) =>
              opCenterDist(op, 120, 640) > 55 &&
              op.color !== 0xff9e70 &&
              op.color !== 0xffac7d &&
              op.color !== 0xffe4b8 &&
              op.color !== 0xffecc6,
          ),
        );
        return { rings, particles, calloutColor, renderedFxOps };
      };

      const scenarios: ReadonlyArray<{
        readonly name: string;
        readonly run: (s: SceneInternals) => void;
      }> = [
        {
          name: 'boss_phase_change',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9101, formIndex: 2 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'boss_phase_change',
                tick: 410,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                name: '灰冠主宰',
                fromForm: 1,
                toForm: 2,
                phaseName: '二律·灰潮沸腾',
                shieldGranted: 200,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:rule_override (Law 3)',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9102, formIndex: 3 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 411,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'rule_override',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                value: 3,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:charge_interrupt (non-pushback lunge + callout)',
          run: (s) => {
            const boss = makeLivingBoss({
              id: 9103,
              formIndex: 3,
              shield: 0,
              telegraphKind: 'lunge_surge',
            } as Partial<Asher>);
            s.sim.ashers = [boss];
            s.capturePreStepAsherSnapshots();
            (boss as { telegraphKind?: string | null }).telegraphKind = null;
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 412,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'charge_interrupt',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                counterplayBreak: true,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:shield_tether break + callout',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9104, kind: 'tidebringer-veilcaster', tidebringerId: 'tidebringer-veilcaster' });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 413,
                targetId: boss.id,
                kind: 'tidebringer-veilcaster',
                abilityKind: 'shield_tether',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                value: 0,
                counterplayBreak: true,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:ranged_barrage',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9105, formIndex: 2 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 414,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'ranged_barrage',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                value: 3,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:heat_flare (punitive cool-relief)',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9106, formIndex: 1 });
            s.sim.ashers = [boss];
            s.sim.turret.overheated = false;
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 415,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'heat_flare',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                value: 8,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'boss_ability:lunge_surge + summon',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9107, formIndex: 2 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'boss_ability',
                tick: 416,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'lunge_surge',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
              } as unknown as SimEvent,
              {
                type: 'boss_ability',
                tick: 416,
                targetId: boss.id,
                kind: 'tidebringer-ashencrown',
                abilityKind: 'summon',
                phase: 'trigger',
                x: boss.x,
                y: boss.y,
                value: 1,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'turret_hit:boss melee ring & sparks',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9108, y: DEFENSE_LINE_Y - 12 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'turret_hit',
                tick: 417,
                targetId: boss.id,
                damage: 14,
                sourceX: boss.x,
                sourceY: boss.y,
                attackKind: 'melee',
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'turret_hit:boss barrage ring & sparks',
          run: (s) => {
            const boss = makeLivingBoss({ id: 9109, y: 280 });
            s.sim.ashers = [boss];
            s.consumeSimEvents([
              {
                type: 'turret_hit',
                tick: 418,
                targetId: boss.id,
                damage: 8,
                sourceX: boss.x,
                sourceY: boss.y,
                attackKind: 'barrage',
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'turret_hit:barrier deflect feedback',
          run: (s) => {
            const dragger = makeLivingAsher({ id: 9110, y: DEFENSE_LINE_Y - 6 });
            s.sim.ashers = [dragger];
            s.capturePreStepAsherSnapshots();
            // Real stepSim removes breached entity from sim.ashers before consumeSimEvents
            s.sim.ashers = [];
            s.consumeSimEvents([
              {
                type: 'turret_hit',
                tick: 419,
                targetId: dragger.id,
                damage: 0,
                sourceX: Math.max(ROAD_LEFT + 30, Math.min(ROAD_RIGHT - 30, dragger.x)),
                sourceY: dragger.y,
                attackKind: 'breach',
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'hit:shield pierce block ring & sparks',
          run: (s) => {
            const aegis = makeLivingAsher({
              id: 9111,
              kind: 'slag-aegis',
              x: s.sim.turret.x,
              y: s.sim.turret.y - 80,
              shield: 120,
              maxShield: 120,
              shieldBlocksPierce: true,
            } as Partial<Asher>);
            s.sim.ashers = [aegis];
            s.sim.turret.spec = { ...s.sim.turret.spec, pierce: 2 };
            s.capturePreStepAsherSnapshots();
            s.consumeSimEvents([
              {
                type: 'fire',
                tick: 420,
                muzzleX: s.sim.turret.x,
                muzzleY: s.sim.turret.y - 34,
                angle: -Math.PI / 2,
                heatRatio: 0.2,
                inRedline: false,
                delivery: 'pierce_slug',
              } as unknown as SimEvent,
              {
                type: 'hit',
                tick: 420,
                targetId: aegis.id,
                x: aegis.x,
                y: aegis.y,
                damage: 10,
                hpDamage: 0,
                shieldDamage: 10,
                armorMitigated: 0,
                hardness: 0.4,
                isCrit: false,
                piercedCount: 0,
                angle: -Math.PI / 2,
              } as unknown as SimEvent,
            ]);
          },
        },
        {
          name: 'detectBossShieldTetherSnaps (partial escort kill)',
          run: (s) => {
            const boss = makeLivingBoss({
              id: 9112,
              kind: 'tidebringer-veilcaster',
              tidebringerId: 'tidebringer-veilcaster',
              shieldTetherReduction: 0.35,
              activeTetherCount: 2,
            } as Partial<Asher>);
            const escort = makeLivingAsher({
              id: 9113,
              kind: 'ash-warder',
              x: TURRET_X + 60,
              y: 340,
              summonerBossId: boss.id,
            } as Partial<Asher>);
            s.sim.ashers = [boss, escort];
            s.capturePreStepAsherSnapshots();
            // Simulate escort killed & boss tether count drops 2 -> 1
            s.sim.ashers = [boss];
            (boss as { activeTetherCount?: number }).activeTetherCount = 1;
            s.consumeSimEvents([
              {
                type: 'kill',
                tick: 421,
                targetId: escort.id,
                kind: escort.kind,
                x: escort.x,
                y: escort.y,
                radius: escort.radius,
                isBoss: false,
                isElite: false,
                ashDrop: 5,
                overkillDamage: 0,
              } as unknown as SimEvent,
            ]);
          },
        },
      ];

      for (const sc of scenarios) {
        const offSnap = captureScenario(
          sc.run,
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion: false },
          false,
        );
        const onSnap = captureScenario(
          sc.run,
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false },
          false,
        );

        // Negative control: non-RM Flash-ON differs from Flash-OFF in rings/particles/callout
        expect(
          {
            rings: onSnap.rings,
            particles: onSnap.particles,
            calloutColor: onSnap.calloutColor,
          },
          `${sc.name}: non-RM Flash-ON negative control differs from Flash-OFF`,
        ).not.toEqual({
          rings: offSnap.rings,
          particles: offSnap.particles,
          calloutColor: offSnap.calloutColor,
        });

        for (const rm of [
          { label: 'accessibility.reducedMotion', a11yRm: true, prefersRm: false },
          { label: 'prefersReducedMotion', a11yRm: false, prefersRm: true },
        ] as const) {
          const rmSnap = captureScenario(
            sc.run,
            {
              ...DEFAULT_ACCESSIBILITY,
              flashEnabled: true,
              flashIntensity: 1.0,
              reducedMotion: rm.a11yRm,
            },
            rm.prefersRm,
          );
          expect(
            rmSnap.rings,
            `${sc.name}/${rm.label}: ring colors & alphas match Flash-OFF`,
          ).toEqual(offSnap.rings);
          expect(
            rmSnap.particles,
            `${sc.name}/${rm.label}: spark/shard colors match Flash-OFF`,
          ).toEqual(offSnap.particles);
          expect(
            rmSnap.calloutColor,
            `${sc.name}/${rm.label}: callout color matches Flash-OFF`,
          ).toBe(offSnap.calloutColor);
          expect(
            rmSnap.renderedFxOps,
            `${sc.name}/${rm.label}: rendered FX ops match Flash-OFF`,
          ).toBe(offSnap.renderedFxOps);
        }
      }

      // Bonus check: cycleFlashAccessibility() while interrupt/tether callout is active under RM keeps calm CSS color
      for (const kindCase of [
        { kind: 'interrupt' as const, calmCss: '#e0c98a' },
        { kind: 'tether' as const, calmCss: '#9ccce3' },
      ]) {
        const { s } = mountCleanScene();
        s.prefersReducedMotion = true;
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: false,
          flashIntensity: 0,
          reducedMotion: false,
        };
        s.sweepCalloutTimerMs = 600;
        s.sweepCalloutIsBossPriority = true;
        s.sweepCalloutBossKind = kindCase.kind;
        s.sweepCalloutLabel.visible = true;
        s.sweepCalloutLabel.style.color = kindCase.calmCss;

        // Cycle OFF -> 100% under RM: callout MUST stay calm
        s.cycleFlashAccessibility();
        expect(
          s.sweepCalloutLabel.style.color,
          `cycleFlashAccessibility(${kindCase.kind}) under RM stays ${kindCase.calmCss}`,
        ).toBe(kindCase.calmCss);
      }

      // R2 regression [P2]: live OS prefers-reduced-motion media query toggle (false -> true -> false)
      // must immediately resync active 'interrupt', 'tether', and 'vent' boss counterplay callouts
      for (const kindCase of [
        { kind: 'interrupt' as const, brightCss: '#fde047', calmCss: '#e0c98a' },
        { kind: 'tether' as const, brightCss: '#7dd3fc', calmCss: '#9ccce3' },
        { kind: 'vent' as const, brightCss: '#7dd3fc', calmCss: '#9ccce3' },
      ]) {
        let mediaMatches = false;
        const listeners: Array<(ev?: { readonly matches?: boolean }) => void> = [];
        const originalWindow = globalThis.window;
        const mockMql = {
          get matches() {
            return mediaMatches;
          },
          addEventListener: (_ev: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
            listeners.push(fn);
          },
          removeEventListener: (_ev: string, fn: (ev?: { readonly matches?: boolean }) => void) => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) listeners.splice(idx, 1);
          },
        };
        vi.stubGlobal(
          'window',
          Object.assign(Object.create(originalWindow ?? {}), {
            matchMedia: () => mockMql,
          }),
        );
        try {
          const { s } = mountCleanScene();
          expect(listeners.length).toBeGreaterThan(0);
          s.prefersReducedMotion = false;
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: true,
            flashIntensity: 1,
            reducedMotion: false,
          };
          s.sweepCalloutTimerMs = 860;
          s.sweepCalloutIsBossPriority = true;
          s.sweepCalloutBossKind = kindCase.kind;
          s.sweepCalloutLabel.visible = true;
          s.sweepCalloutLabel.style.color = kindCase.brightCss;

          mediaMatches = true;
          for (const fn of [...listeners]) fn({ matches: true });
          expect(
            s.sweepCalloutLabel.style.color,
            `handleReducedMotionChange(true) must clamp ${kindCase.kind} callout to ${kindCase.calmCss}`,
          ).toBe(kindCase.calmCss);

          mediaMatches = false;
          for (const fn of [...listeners]) fn({ matches: false });
          expect(
            s.sweepCalloutLabel.style.color,
            `handleReducedMotionChange(false) must restore ${kindCase.kind} callout to ${kindCase.brightCss}`,
          ).toBe(kindCase.brightCss);
        } finally {
          vi.unstubAllGlobals();
        }
      }
    });
  });
});
