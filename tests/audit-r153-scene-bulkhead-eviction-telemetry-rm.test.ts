import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';
import { getOrCreateExpansionMods } from '../src/sim/cardsExpansion.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import type { KillClusterOutput } from '../src/render/killCluster.ts';

type ListenerFn = (...args: readonly unknown[]) => void;

interface RecordedOp {
  readonly kind: 'rect' | 'tri' | 'stroke' | 'fillPath' | 'strokeRect';
  readonly color: number;
  readonly alpha: number;
}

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
    public readonly ops: RecordedOp[] = [];
    private currentColor = 0;
    private currentAlpha = 1;
    private currentLineColor = 0;
    private currentLineAlpha = 1;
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
      this.ops.length = 0;
      this.strokePathCalls = 0;
      this.nanCount = 0;
      this.outOfRangeAlphaCount = 0;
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
      this.currentLineColor = color;
      this.currentLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({ kind: 'rect', color: this.currentColor, alpha: this.currentAlpha });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      this.ops.push({
        kind: 'strokeRect',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
      });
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
      this.ops.push({ kind: 'tri', color: this.currentColor, alpha: this.currentAlpha });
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
      this.ops.push({ kind: 'fillPath', color: this.currentColor, alpha: this.currentAlpha });
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      this.ops.push({
        kind: 'stroke',
        color: this.currentLineColor,
        alpha: this.currentLineAlpha,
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

interface EmergencyBulkheadSlot {
  active: boolean;
  invulnTicks: number;
  bright: boolean;
  remainingMs: number;
  lifeMs: number;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'single' | 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  readonly xs: Float64Array;
  readonly ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
  spawnSeq: number;
}

interface AegisBoltSlot {
  active: boolean;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  elapsedMs: number;
  durationMs: number;
  bright: boolean;
  impactBrightEvaluated: boolean;
  impactBright: boolean;
  spawnSeq: number;
}

interface TelemetryAccessibilityView {
  readonly accessibility: AccessibilitySettings;
}

interface SceneInternals {
  sim: SimState;
  worldGfx: MockWebGLGraphicsInst;
  fxGfx: MockWebGLGraphicsInst;
  accessibility: AccessibilitySettings & { reducedMotion?: boolean };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  emergencyBulkheadFxPool: EmergencyBulkheadSlot[];
  emergencyBulkheadFxCursor: number;
  emergencyBulkheadSteadyBright: boolean;
  chainSweeps: ChainSweepSlot[];
  chainSweepBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  aegisDeflectedBolts: AegisBoltSlot[];
  aegisDeflectedBoltCursor: number;
  aegisDeflectedBoltActiveCount: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  aegisDeflectedBoltClockMs: number;
  events: { emit(event: string): void };
  resetExpansionFxPools(preserveCooldown?: boolean): void;
  resetAegisDeflectedBolts(preserveCooldown?: boolean): void;
  countThrottledExpansionPoolFx(): number;
  selectExpansionFxSlotIndex(
    pool: readonly {
      readonly active: boolean;
      readonly bright: boolean;
      readonly remainingMs: number;
      readonly lifeMs: number;
    }[],
    cursor: number,
    incomingBright: boolean,
  ): number;
  spawnEmergencyBulkheadFx(invulnTicks: number, bright: boolean): void;
  spawnChainSweep(cluster: KillClusterOutput): void;
  spawnAegisDeflectedBolt(sx: number, sy: number, tx: number, ty: number): boolean;
  renderWorld(alpha: number): void;
}

const activeScenes: AshtideScene[] = [];
const hadOriginalWindow = 'window' in globalThis;
const originalWindow = (globalThis as { window?: unknown }).window;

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
  s.resetExpansionFxPools(false);
  s.resetAegisDeflectedBolts(false);
  for (const sw of s.chainSweeps) sw.active = false;
  return s;
}

function makeSweepCluster(x: number, y: number): KillClusterOutput {
  return {
    tier: 'sweep',
    count: 3,
    x,
    y,
    spanRadius: 48,
    angle: -Math.PI * 0.5,
    isBoss: false,
    hasCrit: false,
    particleBudget: 4,
    ringCount: 1,
    ringRadius: 48,
    ringAlpha: 0.48,
    chainPointsX: [x - 16, x + 16, 0, 0, 0, 0],
    chainPointsY: [y, y, 0, 0, 0, 0],
    chainPointCount: 2,
    shakePower: 0,
    calloutText: null,
    colorHex: 0xf59e0b,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    (scene as unknown as SceneInternals).events.emit('shutdown');
  }
  if (hadOriginalWindow) {
    (globalThis as { window?: unknown }).window = originalWindow;
  } else {
    delete (globalThis as { window?: unknown }).window;
  }
});

describe('Audit R153-3 [P2]: #53 bulkhead steady fallback & poisoned-slot eviction', () => {
  it('R153-3a: poisoned emergencyBulkheadFxPool entries never suppress steady #53 barrier while valid remainingMs=2/lifeMs=480 keeps pool rendering', () => {
    const s = mountScene();
    const em = getOrCreateExpansionMods(s.sim);
    em.hasEmergencyBulkhead = true;
    em.bulkheadInvulnDurationTicks = 132;

    // Baseline without bulkhead invulnerability
    em.bulkheadInvulnTicksLeft = 0;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    const noBulkheadWorldOps = s.worldGfx.ops.length;
    const noBulkheadFxOps = s.fxGfx.ops.length;

    // Healthy steady bulkhead reference (pool inactive)
    em.bulkheadInvulnTicksLeft = 90;
    s.emergencyBulkheadSteadyBright = true;
    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    const steadyWorldOps = s.worldGfx.ops.length;
    expect(steadyWorldOps).toBeGreaterThan(noBulkheadWorldOps);
    expect(s.fxGfx.ops.length).toBe(noBulkheadFxOps);

    const poisonedBulkheadCases: readonly {
      readonly label: string;
      readonly remainingMs: number;
      readonly lifeMs: number;
    }[] = [
      { label: 'remainingMs=NaN', remainingMs: Number.NaN, lifeMs: 480 },
      { label: 'remainingMs=0', remainingMs: 0, lifeMs: 480 },
      { label: 'remainingMs=-5', remainingMs: -5, lifeMs: 480 },
      { label: 'remainingMs=+Infinity', remainingMs: Number.POSITIVE_INFINITY, lifeMs: 480 },
      { label: 'lifeMs=NaN', remainingMs: 240, lifeMs: Number.NaN },
      { label: 'lifeMs=0', remainingMs: 240, lifeMs: 0 },
      { label: 'lifeMs=-10', remainingMs: 240, lifeMs: -10 },
      { label: 'lifeMs=+Infinity', remainingMs: 240, lifeMs: Number.POSITIVE_INFINITY },
    ];

    for (const tc of poisonedBulkheadCases) {
      for (const bright of [true, false] as const) {
        s.resetExpansionFxPools(false);
        const slot = s.emergencyBulkheadFxPool[0]!;
        slot.active = true;
        slot.bright = bright;
        slot.invulnTicks = 132;
        slot.remainingMs = tc.remainingMs;
        slot.lifeMs = tc.lifeMs;

        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);

        expect(
          s.worldGfx.ops.length,
          `steady #53 barrier must still render when pool[0] is poisoned (${tc.label}, bright=${bright})`,
        ).toBe(steadyWorldOps);
        expect(
          s.fxGfx.ops.length,
          `poisoned pool[0] (${tc.label}, bright=${bright}) must emit 0 pool draws`,
        ).toBe(noBulkheadFxOps);
        expect(s.worldGfx.nanCount + s.fxGfx.nanCount).toBe(0);
        expect(s.worldGfx.outOfRangeAlphaCount + s.fxGfx.outOfRangeAlphaCount).toBe(0);
        expect(s.worldGfx.strokePathCalls + s.fxGfx.strokePathCalls).toBe(0);
      }
    }

    // Valid live pool entry (remainingMs=2, lifeMs=480 per card-scene-integration.test.ts:6199) keeps pool rendering and suppresses steady duplicate
    s.resetExpansionFxPools(false);
    const liveSlot = s.emergencyBulkheadFxPool[0]!;
    liveSlot.active = true;
    liveSlot.bright = false;
    liveSlot.invulnTicks = 132;
    liveSlot.remainingMs = 2;
    liveSlot.lifeMs = 480;
    expect(s.countThrottledExpansionPoolFx()).toBe(1);

    s.worldGfx.clear();
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(s.worldGfx.ops.length).toBe(noBulkheadWorldOps);
    expect(s.fxGfx.ops.length).toBeGreaterThan(noBulkheadFxOps);
  });

  it('R153-3b: selectExpansionFxSlotIndex reclaims poisoned lifeMs and poisoned bright remainingMs before evicting healthy slots', () => {
    const s = mountScene();

    // 1. Poisoned lifeMs (even with higher remainingMs than healthy siblings) must be reclaimed first for both bright & !bright
    for (const badLifeMs of [Number.NaN, 0, -20, Number.POSITIVE_INFINITY]) {
      const pool = [
        { active: true, bright: false, remainingMs: 120, lifeMs: 360 },
        { active: true, bright: true, remainingMs: 300, lifeMs: badLifeMs },
        { active: true, bright: false, remainingMs: 180, lifeMs: 360 },
      ];
      expect(
        s.selectExpansionFxSlotIndex(pool, 0, false),
        `!bright must reclaim poisoned lifeMs=${badLifeMs} slot 1`,
      ).toBe(1);
      expect(
        s.selectExpansionFxSlotIndex(pool, 0, true),
        `bright must reclaim poisoned lifeMs=${badLifeMs} slot 1`,
      ).toBe(1);
    }

    // 2. Poisoned bright remainingMs must be reclaimed first even when incoming is !bright and healthy dim slots exist
    for (const badRemMs of [Number.NaN, 0, -5, Number.POSITIVE_INFINITY]) {
      const pool = [
        { active: true, bright: false, remainingMs: 140, lifeMs: 360 },
        { active: true, bright: true, remainingMs: badRemMs, lifeMs: 360 },
        { active: true, bright: false, remainingMs: 220, lifeMs: 360 },
      ];
      expect(
        s.selectExpansionFxSlotIndex(pool, 0, false),
        `!bright must reclaim poisoned bright remainingMs=${badRemMs} slot 1 instead of healthy dim slot 0`,
      ).toBe(1);
      expect(
        s.selectExpansionFxSlotIndex(pool, 0, true),
        `bright must reclaim poisoned bright remainingMs=${badRemMs} slot 1`,
      ).toBe(1);
    }

    // 3. End-to-end pool spawn: fill emergencyBulkheadFxPool with healthy dim slots + 1 poisoned bright slot -> new throttled spawn reclaims poisoned slot
    s.resetExpansionFxPools(false);
    const bhPool = s.emergencyBulkheadFxPool;
    expect(bhPool.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < bhPool.length; i += 1) {
      bhPool[i]!.active = true;
      bhPool[i]!.bright = false;
      bhPool[i]!.invulnTicks = 100 + i;
      bhPool[i]!.remainingMs = 200;
      bhPool[i]!.lifeMs = 480;
    }
    const poisonedIdx = bhPool.length - 1;
    bhPool[poisonedIdx]!.bright = true;
    bhPool[poisonedIdx]!.remainingMs = Number.NaN;
    s.emergencyBulkheadFxCursor = 0;

    s.spawnEmergencyBulkheadFx(132, false);
    expect(bhPool[poisonedIdx]!.active).toBe(true);
    expect(bhPool[poisonedIdx]!.bright).toBe(false);
    expect(bhPool[poisonedIdx]!.invulnTicks).toBe(132);
    expect(bhPool[poisonedIdx]!.remainingMs).toBe(480);
    // Healthy dim sibling at slot 0 must survive untouched
    expect(bhPool[0]!.invulnTicks).toBe(100);
    expect(bhPool[0]!.remainingMs).toBe(200);
  });

  it('R153-3c: spawnChainSweep reclaims poisoned slots first and prevents slot-0 NaN from latching lowestRemainingMs', () => {
    const s = mountScene();
    const poisonedPairs: readonly { readonly label: string; readonly elapsedMs: number; readonly lifeMs: number }[] = [
      { label: 'elapsedMs=NaN', elapsedMs: Number.NaN, lifeMs: 240 },
      { label: 'elapsedMs=-5', elapsedMs: -5, lifeMs: 240 },
      { label: 'elapsedMs=lifeMs', elapsedMs: 240, lifeMs: 240 },
      { label: 'lifeMs=NaN', elapsedMs: 20, lifeMs: Number.NaN },
      { label: 'lifeMs=0', elapsedMs: 20, lifeMs: 0 },
    ];

    const seedHealthySweep = (slot: ChainSweepSlot, bright: boolean, elapsedMs: number, x: number, seq: number): void => {
      slot.active = true;
      slot.tier = 'sweep';
      slot.x = x;
      slot.y = 360;
      slot.spanRadius = 44;
      slot.ringAlpha = 0.46;
      slot.bright = bright;
      slot.pointCount = 2;
      slot.elapsedMs = elapsedMs;
      slot.lifeMs = 240;
      slot.spawnSeq = seq;
    };

    // 1. Non-0 poisoned throttled slot + 1 healthy throttled slot + bright healthy rest -> !bright spawn reclaims poisoned slot 1
    for (const tc of poisonedPairs) {
      for (let i = 0; i < s.chainSweeps.length; i += 1) {
        seedHealthySweep(s.chainSweeps[i]!, i >= 2, 15 + i * 5, 120 + i * 20, i + 1);
      }
      s.chainSweeps[1]!.bright = false;
      s.chainSweeps[1]!.elapsedMs = tc.elapsedMs;
      s.chainSweeps[1]!.lifeMs = tc.lifeMs;
      s.chainSweepBrightCooldownMs = 340;
      s.externalSceneBrightLockMs = 340;

      s.spawnChainSweep(makeSweepCluster(TURRET_X, 420));

      expect(s.chainSweeps[1]!.x, `non-0 poisoned (${tc.label}) must be reclaimed at slot 1`).toBe(TURRET_X);
      expect(s.chainSweeps[1]!.elapsedMs).toBe(0);
      expect(s.chainSweeps[0]!.x, `healthy throttled slot 0 must survive (${tc.label})`).toBe(120);
      expect(s.chainSweeps[2]!.x, `healthy bright slot 2 must survive (${tc.label})`).toBe(160);
    }

    // 2. Slot-0 poisoned throttled + 1 healthy throttled + bright healthy rest -> !bright spawn reclaims poisoned slot 0
    for (const tc of poisonedPairs) {
      for (let i = 0; i < s.chainSweeps.length; i += 1) {
        seedHealthySweep(s.chainSweeps[i]!, i >= 2, 15 + i * 5, 120 + i * 20, i + 1);
      }
      s.chainSweeps[0]!.bright = false;
      s.chainSweeps[0]!.elapsedMs = tc.elapsedMs;
      s.chainSweeps[0]!.lifeMs = tc.lifeMs;
      s.chainSweepBrightCooldownMs = 340;
      s.externalSceneBrightLockMs = 340;

      s.spawnChainSweep(makeSweepCluster(TURRET_X, 430));

      expect(s.chainSweeps[0]!.x, `slot-0 poisoned (${tc.label}) must be reclaimed at slot 0`).toBe(TURRET_X);
      expect(s.chainSweeps[0]!.elapsedMs).toBe(0);
      expect(s.chainSweeps[1]!.x, `healthy throttled slot 1 must survive (${tc.label})`).toBe(140);
    }

    // 3. Slot-0 NaN + 2 healthy throttled slots (slot 1 young, slot 2 older) -> slot 0 is purged, slot 2 (oldest healthy) is evicted, slot 1 survives, live throttled stays <= 2
    for (const sw of s.chainSweeps) sw.active = false;
    seedHealthySweep(s.chainSweeps[0]!, false, Number.NaN, 111, 1);
    seedHealthySweep(s.chainSweeps[1]!, false, 10, 222, 2);
    seedHealthySweep(s.chainSweeps[2]!, false, 200, 333, 3);
    s.chainSweepBrightCooldownMs = 340;
    s.externalSceneBrightLockMs = 340;

    s.spawnChainSweep(makeSweepCluster(TURRET_X, 440));
    expect(s.chainSweeps[0]!.active, 'poisoned slot 0 must be deactivated').toBe(false);
    expect(s.chainSweeps[1]!.active && s.chainSweeps[1]!.x === 222, 'young healthy slot 1 must survive').toBe(true);
    expect(s.chainSweeps[2]!.active && s.chainSweeps[2]!.x === TURRET_X, 'oldest healthy slot 2 must be replaced').toBe(true);
    const liveThrottledCount = s.chainSweeps.filter((sw) => sw.active && !sw.bright).length;
    expect(liveThrottledCount).toBe(2);

    // 4. Full bright pool with poisoned bright slot 3 -> incoming bright reclaims slot 3
    for (let i = 0; i < s.chainSweeps.length; i += 1) {
      seedHealthySweep(s.chainSweeps[i]!, true, 20 + i * 10, 120 + i * 20, i + 1);
    }
    s.chainSweeps[3]!.lifeMs = Number.NaN;
    s.chainSweepBrightCooldownMs = 0;
    s.externalSceneBrightLockMs = 0;

    s.spawnChainSweep(makeSweepCluster(TURRET_X, 450));
    expect(s.chainSweeps[3]!.x).toBe(TURRET_X);
    expect(s.chainSweeps[3]!.lifeMs).toBe(240);
    expect(s.chainSweeps[5]!.x).toBe(220);
  });

  it('R153-3d: spawnAegisDeflectedBolt reclaims poisoned slots first and prevents slot-0 NaN from latching lowestRemainingMs', () => {
    const s = mountScene();
    const poisonedPairs: readonly { readonly label: string; readonly elapsedMs: number; readonly durationMs: number }[] = [
      { label: 'elapsedMs=NaN', elapsedMs: Number.NaN, durationMs: 400 },
      { label: 'elapsedMs=-5', elapsedMs: -5, durationMs: 400 },
      { label: 'elapsedMs=durationMs', elapsedMs: 400, durationMs: 400 },
      { label: 'durationMs=NaN', elapsedMs: 20, durationMs: Number.NaN },
      { label: 'durationMs=0', elapsedMs: 20, durationMs: 0 },
    ];

    const seedHealthyBolt = (slot: AegisBoltSlot, bright: boolean, elapsedMs: number, startX: number, seq: number): void => {
      slot.active = true;
      slot.startX = startX;
      slot.startY = 340;
      slot.targetX = TURRET_X;
      slot.targetY = DEFENSE_LINE_Y;
      slot.elapsedMs = elapsedMs;
      slot.durationMs = 400;
      slot.bright = bright;
      slot.impactBrightEvaluated = false;
      slot.impactBright = false;
      slot.spawnSeq = seq;
    };

    const forceThrottled = (): void => {
      s.aegisDeflectedBoltClockMs = 5000;
      s.aegisDeflectedBoltBrightCooldownMs = 340;
      s.externalAegisDeflectedBoltBrightLockMs = 340;
    };

    // 1. Non-0 poisoned throttled slot + 1 healthy throttled + healthy bright rest -> !bright reclaims poisoned slot 1
    for (const tc of poisonedPairs) {
      s.resetAegisDeflectedBolts(false);
      for (let i = 0; i < s.aegisDeflectedBolts.length; i += 1) {
        seedHealthyBolt(s.aegisDeflectedBolts[i]!, i >= 2, 15 + i * 5, ROAD_LEFT + 30 + i * 20, i + 1);
      }
      s.aegisDeflectedBolts[1]!.bright = false;
      s.aegisDeflectedBolts[1]!.elapsedMs = tc.elapsedMs;
      s.aegisDeflectedBolts[1]!.durationMs = tc.durationMs;
      forceThrottled();

      expect(s.spawnAegisDeflectedBolt(ROAD_RIGHT - 20, 360, TURRET_X, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBolts[1]!.startX, `non-0 poisoned (${tc.label}) must be reclaimed at slot 1`).toBe(ROAD_RIGHT - 20);
      expect(s.aegisDeflectedBolts[1]!.elapsedMs).toBe(0);
      expect(s.aegisDeflectedBolts[0]!.startX, `healthy throttled slot 0 must survive (${tc.label})`).toBe(ROAD_LEFT + 30);
    }

    // 2. Slot-0 poisoned throttled + 1 healthy throttled + healthy bright rest -> !bright reclaims poisoned slot 0
    for (const tc of poisonedPairs) {
      s.resetAegisDeflectedBolts(false);
      for (let i = 0; i < s.aegisDeflectedBolts.length; i += 1) {
        seedHealthyBolt(s.aegisDeflectedBolts[i]!, i >= 2, 15 + i * 5, ROAD_LEFT + 30 + i * 20, i + 1);
      }
      s.aegisDeflectedBolts[0]!.bright = false;
      s.aegisDeflectedBolts[0]!.elapsedMs = tc.elapsedMs;
      s.aegisDeflectedBolts[0]!.durationMs = tc.durationMs;
      forceThrottled();

      expect(s.spawnAegisDeflectedBolt(ROAD_RIGHT - 24, 360, TURRET_X, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBolts[0]!.startX, `slot-0 poisoned (${tc.label}) must be reclaimed at slot 0`).toBe(ROAD_RIGHT - 24);
      expect(s.aegisDeflectedBolts[0]!.elapsedMs).toBe(0);
      expect(s.aegisDeflectedBolts[1]!.startX, `healthy throttled slot 1 must survive (${tc.label})`).toBe(ROAD_LEFT + 50);
    }

    // 3. Slot-0 NaN + 2 healthy throttled (slot 1 young, slot 2 older) -> slot 0 purged, slot 2 replaced, slot 1 survives, live throttled === 2
    s.resetAegisDeflectedBolts(false);
    seedHealthyBolt(s.aegisDeflectedBolts[0]!, false, Number.NaN, 150, 1);
    seedHealthyBolt(s.aegisDeflectedBolts[1]!, false, 10, 210, 2);
    seedHealthyBolt(s.aegisDeflectedBolts[2]!, false, 300, 270, 3);
    forceThrottled();

    expect(s.spawnAegisDeflectedBolt(ROAD_RIGHT - 30, 360, TURRET_X, DEFENSE_LINE_Y)).toBe(true);
    expect(s.aegisDeflectedBolts[0]!.active, 'poisoned slot 0 must be deactivated').toBe(false);
    expect(s.aegisDeflectedBolts[1]!.active && s.aegisDeflectedBolts[1]!.startX === 210, 'young healthy slot 1 must survive').toBe(true);
    expect(s.aegisDeflectedBolts[2]!.active && s.aegisDeflectedBolts[2]!.startX === ROAD_RIGHT - 30, 'oldest healthy slot 2 must be replaced').toBe(true);
    const liveThrottled = s.aegisDeflectedBolts.filter((b) => b.active && !b.bright).length;
    expect(liveThrottled).toBe(2);
    expect(s.aegisDeflectedBoltActiveCount).toBe(2);

    // 4. Full pool of healthy slots + 1 poisoned slot at index 3 (cursor=0) -> bright spawn reclaims slot 3 instead of evicting healthy slot 0
    s.resetAegisDeflectedBolts(false);
    for (let i = 0; i < s.aegisDeflectedBolts.length; i += 1) {
      seedHealthyBolt(s.aegisDeflectedBolts[i]!, true, 20 + i * 10, ROAD_LEFT + 30 + i * 20, i + 1);
    }
    s.aegisDeflectedBolts[3]!.durationMs = Number.NaN;
    s.aegisDeflectedBoltCursor = 0;
    s.aegisDeflectedBoltClockMs = 12000;
    s.aegisDeflectedBoltBrightCooldownMs = 0;
    s.externalAegisDeflectedBoltBrightLockMs = 0;

    expect(s.spawnAegisDeflectedBolt(ROAD_RIGHT - 16, 360, TURRET_X, DEFENSE_LINE_Y)).toBe(true);
    expect(s.aegisDeflectedBolts[3]!.startX).toBe(ROAD_RIGHT - 16);
    expect(s.aegisDeflectedBolts[3]!.durationMs).toBe(400);
    expect(s.aegisDeflectedBolts[0]!.startX).toBe(ROAD_LEFT + 30);
  });
});

describe('Audit R168Play-2 [P3]: __ashtideTelemetry().accessibility.reducedMotion mirrors isReducedMotionActive()', () => {
  it('exposes live boolean reducedMotion under OS prefers-reduced-motion: reduce, live toggle, and in-game accessibility.reducedMotion', () => {
    let osMatches = true;
    const listeners = new Set<(ev: { readonly matches: boolean }) => void>();
    const mql = {
      get matches(): boolean {
        return osMatches;
      },
      addEventListener: (_type: string, fn: (ev: { readonly matches: boolean }) => void) => {
        listeners.add(fn);
      },
      removeEventListener: (_type: string, fn: (ev: { readonly matches: boolean }) => void) => {
        listeners.delete(fn);
      },
    };
    const mockWin: {
      location: { search: string };
      matchMedia: (query: string) => typeof mql;
      addEventListener: () => void;
      removeEventListener: () => void;
      __ashtideTelemetry?: () => TelemetryAccessibilityView;
    } = {
      location: { search: '' },
      matchMedia: () => mql,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as { window?: unknown }).window = mockWin;

    const scene = new AshtideScene();
    scene.create();
    activeScenes.push(scene);
    const s = scene as unknown as SceneInternals;

    expect(typeof mockWin.__ashtideTelemetry).toBe('function');
    const readA11y = (): AccessibilitySettings => mockWin.__ashtideTelemetry!().accessibility;

    // 1. OS prefers-reduced-motion: reduce === true while accessibility.reducedMotion is undefined -> true
    expect(s.prefersReducedMotion).toBe(true);
    expect(s.accessibility.reducedMotion).toBeUndefined();
    const snapOsOn = readA11y();
    expect(snapOsOn.reducedMotion).toBe(true);
    expect(snapOsOn.shakeEnabled).toBe(s.accessibility.shakeEnabled);
    expect(snapOsOn.shakeIntensity).toBe(s.accessibility.shakeIntensity);
    expect(snapOsOn.flashEnabled).toBe(s.accessibility.flashEnabled);
    expect(snapOsOn.flashIntensity).toBe(s.accessibility.flashIntensity);

    // 2. Live OS matchMedia change -> false (and in-game accessibility.reducedMotion still undefined) -> false
    osMatches = false;
    for (const fn of listeners) fn({ matches: false });
    expect(s.prefersReducedMotion).toBe(false);
    expect(readA11y().reducedMotion).toBe(false);

    // 3. In-game accessibility.reducedMotion = true while OS prefersReducedMotion = false -> true
    s.accessibility = { ...s.accessibility, reducedMotion: true };
    expect(readA11y().reducedMotion).toBe(true);

    // 4. OS prefersReducedMotion = true overrides explicit accessibility.reducedMotion = false -> true
    s.accessibility = { ...s.accessibility, reducedMotion: false };
    expect(readA11y().reducedMotion).toBe(false);
    osMatches = true;
    for (const fn of listeners) fn({ matches: true });
    expect(readA11y().reducedMotion).toBe(true);
  });
});
