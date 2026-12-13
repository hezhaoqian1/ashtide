import { describe, expect, it, vi } from 'vitest';
import {
  COMBAT_PARTICLE_HARD_CAP,
  COMBAT_PARTICLE_SOFT_CAP,
  CONGESTED_SPARK_FULL_COUNT,
  CONGESTED_SPARK_START_COUNT,
  MAX_HIT_SPARKS_PER_TICK,
  MAX_HIT_SPARK_BURSTS_PER_TICK,
  fillCongestedSparkStyle,
  resolveKillShardCount,
  resolveMultiHitSparkCount,
  selectCombatParticleSlot,
  type CombatParticlePriority,
  type CongestedSparkStyle,
  type KillClusterOutput,
  type ParticleSlotLike,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedCanvasOp {
  readonly order: number;
  readonly kind: 'fillPath' | 'strokePath' | 'fillRect';
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly color: number;
  readonly alpha: number;
}

class WebGLRecordingGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public depth = 0;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public nanCount = 0;

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokePathCount = 0;
    this.fillPathCount = 0;
    this.nanCount = 0;
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public fillCircle(): this {
    return this;
  }
  public strokeCircle(): this {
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
    this.triangles.push({
      order: this.opSeq++,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    this.fillPathCount += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class Canvas2DRecordingGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public lineWidth = 1;
  public depth = 0;
  public opSeq = 0;
  public nanCount = 0;
  public ops: RecordedCanvasOp[] = [];
  private pathXs: number[] = [];
  private pathYs: number[] = [];

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.opSeq = 0;
    this.nanCount = 0;
    this.ops.length = 0;
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.ops.push({
      order: this.opSeq++,
      kind: 'fillRect',
      minX: Math.min(x, x + w),
      maxX: Math.max(x, x + w),
      minY: Math.min(y, y + h),
      maxY: Math.max(y, y + h),
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public fillCircle(): this {
    return this;
  }
  public strokeCircle(): this {
    return this;
  }
  public beginPath(): this {
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    if (this.pathXs.length > 0) {
      this.ops.push({
        order: this.opSeq++,
        kind: 'fillPath',
        minX: Math.min(...this.pathXs),
        maxX: Math.max(...this.pathXs),
        minY: Math.min(...this.pathYs),
        maxY: Math.max(...this.pathYs),
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
    }
    return this;
  }
  public strokePath(): this {
    if (this.pathXs.length > 0) {
      this.ops.push({
        order: this.opSeq++,
        kind: 'strokePath',
        minX: Math.min(...this.pathXs),
        maxX: Math.max(...this.pathXs),
        minY: Math.min(...this.pathYs),
        maxY: Math.max(...this.pathYs),
        color: this.lineColor,
        alpha: this.lineAlpha,
      });
    }
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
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
        this.off(event, wrapped);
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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public setStroke(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public depth = 0;
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public depth = 0;
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillTriangle(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this { return this; }
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly scale = { width: 540, height: 960, on: () => {}, off: () => {} };
    public readonly cameras = {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
        setRotation: () => {},
      },
    };
    public readonly textures = { exists: () => false, addCanvas: () => null, remove: () => {} };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
        },
      },
    };
  }

  return { MockSceneBase };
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
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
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

interface SceneParticleSlot {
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
  rotation: number;
  vRot: number;
  kind: 'spark' | 'shard' | 'steam';
  priority?: CombatParticlePriority;
  clipToHighway?: boolean;
  bright?: boolean;
  renderColorHint?: number;
}

interface SceneInternals {
  sim: SimState;
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  worldGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  fxGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  hudGfx: WebGLRecordingGraphics | Canvas2DRecordingGraphics;
  particles: SceneParticleSlot[];
  sparkBrightCooldownMs: number;
  hitSparkRemainingBudget: number;
  muzzleFlash: { remainingMs: number };
  hordeSpecialFx: { reset: () => void };
  bossDeathFx: { reset: () => void };
  aimX: number;
  aimY: number;
  renderWorld: (renderAlpha?: number) => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  spawnParticle: (
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    color: number,
    lifeMs: number,
    kind: 'spark' | 'shard' | 'steam',
    clipToHighway?: boolean,
    bright?: boolean,
    renderColorHint?: number,
    priority?: CombatParticlePriority,
    knownActiveCombat?: number,
  ) => boolean;
  emitHitSparks: (
    x: number,
    y: number,
    angle: number,
    isCrit: boolean,
    _flashVisible: boolean,
    isRedline?: boolean,
    isLawCounter?: boolean,
    tick?: number,
    priorityOverride?: CombatParticlePriority,
  ) => boolean;
  emitKillShatter: (
    x: number,
    y: number,
    radius: number,
    angle: number,
    isCrit: boolean,
    maxParticles?: number,
    tick?: number,
    priorityOverride?: CombatParticlePriority,
  ) => void;
  emitAshCollapsePlume: (cluster: KillClusterOutput, flashVisible: boolean) => void;
  emitBarrierDeflectFeedback: (
    hitX: number,
    defenseLineY: number,
    flashVisible: boolean,
    tick?: number,
  ) => void;
  emitOverheatSteamBurst: () => void;
  events: { emit: (event: string, ...args: unknown[]) => void };
}

function createSceneHarness(useCanvas2D = false) {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneInternals;
  const worldGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  const fxGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  const hudGfx = useCanvas2D ? new Canvas2DRecordingGraphics() : new WebGLRecordingGraphics();
  worldGfx.setDepth(s.worldGfx.depth);
  fxGfx.setDepth(s.fxGfx.depth);
  hudGfx.setDepth(s.hudGfx.depth);
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.sim.deployables = [];
  s.sim.turret.heat = 0;
  s.sim.turret.overheated = false;
  s.sim.turret.inRedlineZone = false;
  s.muzzleFlash.remainingMs = 0;
  s.hordeSpecialFx.reset();
  s.bossDeathFx.reset();
  s.aimX = TURRET_X;
  s.aimY = 760;
  s.accessibility = {
    shakeEnabled: true,
    shakeIntensity: 1,
    flashEnabled: true,
    flashIntensity: 1,
  };
  s.resetTransientWorldFxPools(false);
  return { scene, s, worldGfx, fxGfx };
}

function makeHitEvent(
  tick: number,
  targetId: number,
  overrides: Partial<Extract<SimEvent, { type: 'hit' }>> = {},
): Extract<SimEvent, { type: 'hit' }> {
  return {
    type: 'hit',
    tick,
    targetId,
    x: 270,
    y: 400,
    angle: -Math.PI / 2,
    damage: 25,
    hpDamage: 25,
    shieldDamage: 0,
    armorMitigated: 0,
    hardness: 1,
    isCrit: false,
    flashMs: 80,
    piercedCount: 0,
    ...overrides,
  };
}

function triBoundsInBand(
  tris: readonly RecordedTri[],
  xCenter: number,
  yCenter: number,
  halfBandX = 20,
  halfBandY = 10,
) {
  const matched = tris.filter((t) => {
    const cx = (t.x0 + t.x1 + t.x2) / 3;
    const cy = (t.y0 + t.y1 + t.y2) / 3;
    return Math.abs(cx - xCenter) <= halfBandX && Math.abs(cy - yCenter) <= halfBandY;
  });
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of matched) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  return {
    count: matched.length,
    minX,
    maxX,
    minY,
    maxY,
    widthX: maxX - minX,
    heightY: maxY - minY,
  };
}

describe('vfxBudget pure logic (ART.md §5.2 80 hard cap & congestion taper)', () => {
  it('exports exact budget constants aligned with ART.md §5.2', () => {
    expect(COMBAT_PARTICLE_SOFT_CAP).toBe(48);
    expect(COMBAT_PARTICLE_HARD_CAP).toBe(80);
    expect(MAX_HIT_SPARKS_PER_TICK).toBe(16);
    expect(MAX_HIT_SPARK_BURSTS_PER_TICK).toBe(4);
    expect(CONGESTED_SPARK_START_COUNT).toBe(28);
    expect(CONGESTED_SPARK_FULL_COUNT).toBe(64);
  });

  it('resolveMultiHitSparkCount preserves sparse single hits, tapers same-tick multi-hits, and enforces hard-cap rules', () => {
    // Non-finite / non-positive guards
    expect(resolveMultiHitSparkCount(0, 0, 0, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(-5, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(Number.NaN, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(Number.POSITIVE_INFINITY, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, 0, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NaN, true)).toBe(0);

    // Sparse single hit: preserves full single-hit spark count up to remaining budget
    expect(resolveMultiHitSparkCount(6, 0, 0, 16, false)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 0, 47, 16, true)).toBe(10);
    expect(resolveMultiHitSparkCount(16, 0, 12, 16, true)).toBe(16);
    expect(resolveMultiHitSparkCount(16, 0, 12, 10, true)).toBe(10);

    // Same-tick multi-target decay (normal hits drop to 0 at burstIndex >= 4)
    expect(resolveMultiHitSparkCount(6, 1, 10, 16, false)).toBe(3);
    expect(resolveMultiHitSparkCount(6, 2, 10, 16, false)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 3, 10, 16, false)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 4, 10, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 9, 10, 16, false)).toBe(0);

    // High-priority burstIndex >= 4 uses 0.2x factor
    expect(resolveMultiHitSparkCount(10, 4, 10, 16, true)).toBe(2);

    // Soft -> hard congestion linear taper (monotonically non-increasing)
    const soft = resolveMultiHitSparkCount(10, 0, 48, 16, false);
    const mid = resolveMultiHitSparkCount(10, 0, 64, 16, false);
    const nearHard = resolveMultiHitSparkCount(10, 0, 79, 16, false);
    expect(soft).toBe(10);
    expect(mid).toBeLessThan(soft);
    expect(nearHard).toBeLessThanOrEqual(mid);
    expect(nearHard).toBeGreaterThanOrEqual(1);

    // At/above hard cap (80): normal returns 0, high-priority returns <= min(2, budget, base)
    expect(resolveMultiHitSparkCount(6, 0, 80, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, 95, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, 80, 16, true)).toBe(2);
    expect(resolveMultiHitSparkCount(10, 0, 80, 1, true)).toBe(1);
    expect(resolveMultiHitSparkCount(1, 0, 80, 16, true)).toBe(1);
  });

  it('resolveKillShardCount preserves sparse kills and smoothly tapers to 4 (normal) / 6 (crit/boss) at hard cap', () => {
    expect(resolveKillShardCount(0, 0, false)).toBe(0);
    expect(resolveKillShardCount(-3, 0, true)).toBe(0);
    expect(resolveKillShardCount(Number.NaN, 20, true)).toBe(0);

    // Sparse (< 48): exact floor(baseCount)
    expect(resolveKillShardCount(13, 0, false)).toBe(13);
    expect(resolveKillShardCount(13, 47, false)).toBe(13);
    expect(resolveKillShardCount(18, 47, true)).toBe(18);

    // Congested (48..80+): linear convergence to 4 / 6
    const midNormal = resolveKillShardCount(13, 64, false);
    expect(midNormal).toBeGreaterThan(4);
    expect(midNormal).toBeLessThan(13);
    expect(resolveKillShardCount(13, 80, false)).toBe(4);
    expect(resolveKillShardCount(13, 120, false)).toBe(4);

    const midCrit = resolveKillShardCount(18, 64, true);
    expect(midCrit).toBeGreaterThan(6);
    expect(midCrit).toBeLessThan(18);
    expect(resolveKillShardCount(18, 80, true)).toBe(6);

    // Never inflates a small requested count above baseCount
    expect(resolveKillShardCount(3, 80, false)).toBe(3);
    expect(resolveKillShardCount(4, 80, true)).toBe(4);
  });

  it('selectCombatParticleSlot enforces 80 hard cap, priority eviction, and steam/priority-3 exemption', () => {
    expect(selectCombatParticleSlot([], 0, 1, false, 0)).toBe(-1);

    // 1. Pool of 100 slots with 80 active priority-1 combat particles and 20 idle slots
    const slots: Array<{
      active: boolean;
      kind: 'spark' | 'shard' | 'steam';
      priority: CombatParticlePriority;
      elapsedMs: number;
      lifeMs: number;
    }> = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: 1,
      elapsedMs: i < 80 ? i * 2 : 0,
      lifeMs: 200,
    }));

    // At hard cap (80): normal/high combat particle MUST NOT take an idle slot (80..99)
    // Must recycle oldest active slot (index 79 has highest progress 158/200)
    const recycledP1 = selectCombatParticleSlot(slots, 80, 1, false, 80, 80);
    expect(recycledP1).toBe(79);

    // Priority-2 evicts lowest-priority (1) oldest slot even if a priority-2 slot is older
    slots[10]!.priority = 2;
    slots[10]!.elapsedMs = 199;
    const recycledP2 = selectCombatParticleSlot(slots, 0, 2, false, 80, 80);
    expect(recycledP2).toBe(79);

    // Steam bypasses combatHardCap and acquires the idle slot at cursor (80);
    // Non-steam priority-3 enforces the 80 combat hard cap by evicting the oldest lowest-priority combat slot (79)
    expect(selectCombatParticleSlot(slots, 80, 3, true, 80, 80)).toBe(80);
    expect(selectCombatParticleSlot(slots, 80, 3, false, 80, 80)).toBe(79);

    // At 80 active priority-3 combat slots + 20 idle slots: non-steam priority-3 evicts oldest priority-3 (index 79), never exceeding 80
    const allP3Combat: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: 3,
      elapsedMs: i < 80 ? i * 2 : 0,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(allP3Combat, 80, 3, false, 80, 80)).toBe(79);

    // When all 80 active combat slots are strictly higher priority (priority 2 or 3), priority 1 returns -1
    const highOnly: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: i < 40 ? 2 : 3,
      elapsedMs: 100,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(highOnly, 0, 1, false, 80, 80)).toBe(-1);
    // Priority 2 can recycle priority 2 (0..39) but never priority 3 (40..79)
    const p2Idx = selectCombatParticleSlot(highOnly, 50, 2, false, 80, 80);
    expect(p2Idx).toBeGreaterThanOrEqual(0);
    expect(p2Idx).toBeLessThan(40);
    // Priority 3 evicts priority 2 (0..39) before touching priority 3 (40..79)
    const p3OverP2Idx = selectCombatParticleSlot(highOnly, 50, 3, false, 80, 80);
    expect(p3OverP2Idx).toBeGreaterThanOrEqual(0);
    expect(p3OverP2Idx).toBeLessThan(40);

    // Physically full small pool (4 slots: 2 steam + 2 p3) while activeCombat < hardCap
    const fullProtected: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 3, elapsedMs: 180, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: 100, lifeMs: 200 },
      { active: true, kind: 'shard', priority: 3, elapsedMs: 50, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(fullProtected, -3, 1, false, 2, 80)).toBe(-1);
    // Steam with strictly lower priority (1) on a full priority-3 pool must return -1 (honors JSDoc priority protection)
    expect(selectCombatParticleSlot(fullProtected, 0, 1, true, 2, 80)).toBe(-1);
    // Priority-3 non-steam on physically full pool evicts oldest non-steam slot (index 1, progress 190/200) and skips steam
    expect(selectCombatParticleSlot(fullProtected, 0, 3, false, 2, 80)).toBe(1);

    // Non-steam caller skips synthetic low-priority steam slot consistently even when activeCombat < hardCap
    const fullWithLowSteam: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 2, elapsedMs: 100, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(fullWithLowSteam, 0, 1, false, 1, 80)).toBe(-1);
    expect(selectCombatParticleSlot(fullWithLowSteam, 0, 2, false, 1, 80)).toBe(1);
  });

  it('fillCongestedSparkStyle smoothly slims sparks from 28 -> 64 zero-GC', () => {
    const scratch: CongestedSparkStyle = { lengthScale: 0, widthPx: 0 };

    const low = fillCongestedSparkStyle(0, scratch);
    expect(low).toBe(scratch);
    expect(low.lengthScale).toBe(1);
    expect(low.widthPx).toBe(2);

    fillCongestedSparkStyle(28, scratch);
    expect(scratch.lengthScale).toBe(1);
    expect(scratch.widthPx).toBe(2);

    fillCongestedSparkStyle(46, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.81, 6);
    expect(scratch.widthPx).toBeCloseTo(1.75, 6);

    fillCongestedSparkStyle(64, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);

    fillCongestedSparkStyle(120, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);

    // Non-finite safety
    fillCongestedSparkStyle(Number.NaN, scratch);
    expect(scratch.lengthScale).toBe(1);
    expect(scratch.widthPx).toBe(2);
    fillCongestedSparkStyle(Number.POSITIVE_INFINITY, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);
  });

  it('hardens selectCombatParticleSlot and resolveMultiHitSparkCount against NaN, ±Infinity, and zero/negative caps/lifetimes (P1-1, P1-2, P1-3, P2-2)', () => {
    // P2-2: resolveMultiHitSparkCount allows +Infinity remainingTickSparkBudget (treats as base) while rejecting NaN / -Infinity
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.POSITIVE_INFINITY, false)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 1, 10, Number.POSITIVE_INFINITY, true)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 0, 80, Number.POSITIVE_INFINITY, true)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NEGATIVE_INFINITY, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NaN, false)).toBe(0);

    // P1-1: combatHardCap <= 0 and -Infinity MUST return -1 for combat particles (never evict active slots!)
    const activePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 100, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(activePool, 0, 1, false, 1, 0)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 1, 0)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, -5)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, 0.5)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, Number.NEGATIVE_INFINITY)).toBe(-1);
    // Steam bypasses combatHardCap <= 0 / -Infinity and still acquires idle slot 1
    expect(selectCombatParticleSlot(activePool, 0, 3, true, 1, 0)).toBe(1);
    expect(selectCombatParticleSlot(activePool, 0, 3, true, 1, Number.NEGATIVE_INFINITY)).toBe(1);

    // P1-1: combatHardCap = +Infinity allows acquiring idle slots beyond default 80 up to len
    const largePool: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 85,
      kind: 'spark',
      priority: 1,
      elapsedMs: i,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(largePool, 0, 1, false, 85, Number.POSITIVE_INFINITY)).toBe(85);
    // combatHardCap = NaN falls back to default 80 (evicts oldest active slot 84 instead of taking idle slot 85)
    expect(selectCombatParticleSlot(largePool, 0, 1, false, 85, Number.NaN)).toBe(84);

    // P1-2: invalid incomingPriority (NaN, 0, -1, ±Infinity) MUST return -1 and NEVER evict priority-3 slots
    const p3Pool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 3, elapsedMs: 180, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: 180, lifeMs: 200 },
    ];
    for (const badPrio of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        selectCombatParticleSlot(p3Pool, 0, badPrio as CombatParticlePriority, false, 80, 80),
      ).toBe(-1);
      expect(
        selectCombatParticleSlot(p3Pool, 0, badPrio as CombatParticlePriority, true, 80, 80),
      ).toBe(-1);
    }

    // P1-2: corrupted NaN / ±Infinity slot.priority is sanitized to lowest priority 1 (never poisons eviction scan)
    const poisonedCombatPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: Number.NaN as CombatParticlePriority, elapsedMs: 10, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 2, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 199, lifeMs: 200 },
    ];
    // Priority-1 caller evicts corrupted NaN-priority slot (sanitized to 1) and NEVER touches priority-2/3
    expect(selectCombatParticleSlot(poisonedCombatPool, 0, 1, false, 3, 3)).toBe(0);
    // Priority-3 caller still evicts corrupted slot (sanitized to 1) ahead of priority-2/3
    expect(selectCombatParticleSlot(poisonedCombatPool, 0, 3, false, 3, 3)).toBe(0);
    // Steam-full eviction loop also sanitizes NaN slot.priority to 1 without poisoning scan
    const poisonedSteamPool: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: Number.NaN as CombatParticlePriority, elapsedMs: 10, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 199, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(poisonedSteamPool, 0, 1, true, 2, 80)).toBe(0);
    expect(selectCombatParticleSlot(poisonedSteamPool, 0, 2, true, 2, 80)).toBe(0);

    // P1-3: resolveSlotProgress lifetime edge cases
    // 1. lifeMs <= 0 or NaN or -Infinity -> evicted FIRST (+Infinity progress) ahead of nearly-expired finite slots
    const zeroLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 0 },
    ];
    expect(selectCombatParticleSlot(zeroLifePool, 0, 1, false, 2, 2)).toBe(1);

    const negLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: -50 },
    ];
    expect(selectCombatParticleSlot(negLifePool, 0, 1, false, 2, 2)).toBe(1);

    const nanLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: Number.NaN },
    ];
    expect(selectCombatParticleSlot(nanLifePool, 0, 1, false, 2, 2)).toBe(1);

    // 2. lifeMs = +Infinity with finite elapsedMs -> progress 0 (newest, never evicted before finite expiring slots)
    const infLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 500, lifeMs: Number.POSITIVE_INFINITY },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 10, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(infLifePool, 0, 1, false, 2, 2)).toBe(1);

    // 3. elapsedMs = +Infinity -> progress +Infinity (evicted FIRST even if lifeMs is +Infinity)
    const infElapsedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.POSITIVE_INFINITY, lifeMs: Number.POSITIVE_INFINITY },
    ];
    expect(selectCombatParticleSlot(infElapsedPool, 0, 1, false, 2, 2)).toBe(1);

    // 4. cursor = NaN / ±Infinity falls back safely to 0
    const cursorPool: ParticleSlotLike[] = [
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(cursorPool, Number.NaN, 1, false, 0, 80)).toBe(0);
    expect(selectCombatParticleSlot(cursorPool, Number.POSITIVE_INFINITY, 1, false, 0, 80)).toBe(0);
    expect(selectCombatParticleSlot(cursorPool, Number.NEGATIVE_INFINITY, 1, false, 0, 80)).toBe(0);

    // P2-2: activeCombatParticles = NaN (or +Infinity) is treated conservatively as hardCap (never activates idle slots past hardCap)
    const mixedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 120, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(mixedPool, 1, 1, false, Number.NaN, 80)).toBe(0);
    expect(selectCombatParticleSlot(mixedPool, 1, 1, false, Number.POSITIVE_INFINITY, 80)).toBe(0);
    // And when all active slots are higher priority and activeCombatParticles is NaN, returns -1 instead of taking idle slot!
    const protectedWithIdle: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 3, elapsedMs: 120, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(protectedWithIdle, 1, 1, false, Number.NaN, 80)).toBe(-1);
  });

  it('evicts elapsedMs = NaN slots first ahead of healthy slots in selectCombatParticleSlot (P1-3)', () => {
    const nanElapsedCombatPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NaN, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(nanElapsedCombatPool, 0, 1, false, 2, 2)).toBe(1);

    // Even when lifeMs is +Infinity, elapsedMs = NaN is corrupted and must be evicted first
    const nanElapsedInfLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NaN, lifeMs: Number.POSITIVE_INFINITY },
    ];
    expect(selectCombatParticleSlot(nanElapsedInfLifePool, 0, 1, false, 2, 2)).toBe(1);

    // Steam full-pool eviction path must also evict elapsedMs = NaN slots first
    const nanElapsedSteamPool: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 3, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: Number.NaN, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(nanElapsedSteamPool, 0, 3, true, 0, 80)).toBe(1);

    // Contrast: -Infinity elapsedMs remains progress 0 (newest), so healthy older slot 0 is evicted
    const negInfElapsedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 100, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NEGATIVE_INFINITY, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(negInfElapsedPool, 0, 1, false, 2, 2)).toBe(0);
  });

  it('applies conservative fail-safe taper when activeCombatParticles or burstIndexInTick is NaN (P2-1)', () => {
    // activeCombatParticles = NaN -> conservatively treated as COMBAT_PARTICLE_HARD_CAP (80)
    expect(resolveMultiHitSparkCount(6, 0, Number.NaN, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, Number.NaN, 16, true)).toBe(2);
    expect(resolveKillShardCount(13, Number.NaN, false)).toBe(4);
    expect(resolveKillShardCount(18, Number.NaN, true)).toBe(6);
    expect(resolveKillShardCount(3, Number.NaN, false)).toBe(3);

    // burstIndexInTick = NaN -> conservatively treated as MAX_HIT_SPARK_BURSTS_PER_TICK (4)
    expect(resolveMultiHitSparkCount(6, Number.NaN, 10, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, Number.NaN, 10, 16, true)).toBe(2);
    expect(resolveMultiHitSparkCount(10, Number.NaN, 80, 16, true)).toBe(1);

    // Negative infinity stays 0 (non-congested / first burst)
    expect(resolveMultiHitSparkCount(6, Number.NEGATIVE_INFINITY, 10, 16, false)).toBe(6);
    expect(resolveMultiHitSparkCount(6, 0, Number.NEGATIVE_INFINITY, 16, false)).toBe(6);
    expect(resolveKillShardCount(13, Number.NEGATIVE_INFINITY, false)).toBe(13);
  });
});

describe('AshtideScene live combat particle budget, priority eviction & congested spark slimming', () => {
  it('1. Sparse single-hit & kill emission (active < 28) is 100% bit-identical (exact counts, 2px fg, 3.8px backing, full length on WebGL & Canvas2D)', () => {
    const { s, worldGfx, fxGfx } = createSceneHarness(false);
    try {
      // Single routine hit on sparse pool -> exact 6 sparks, priority = 1
      s.sim.tick = 10;
      s.consumeSimEvents([makeHitEvent(10, 101, { isCrit: false })]);
      const routineSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(routineSparks).toHaveLength(6);
      expect(routineSparks.every((p) => p.priority === 1)).toBe(true);

      // Single crit hit on fresh sparse tick -> exact 10 sparks, priority = 2
      s.resetTransientWorldFxPools(false);
      s.sim.tick = 20;
      s.consumeSimEvents([makeHitEvent(20, 102, { isCrit: true })]);
      const critSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(critSparks).toHaveLength(10);
      expect(critSparks.every((p) => p.priority === 2)).toBe(true);

      // Single normal kill shatter on sparse pool -> exact 13 shards, priority = 1
      s.resetTransientWorldFxPools(false);
      s.sim.tick = 30;
      s.emitKillShatter(270, 360, 16, -Math.PI / 2, false, undefined, 30);
      const normalShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(normalShards).toHaveLength(13);
      expect(normalShards.every((p) => p.priority === 1)).toBe(true);

      // Single crit kill shatter on sparse pool -> exact 18 shards, priority = 2
      s.resetTransientWorldFxPools(false);
      s.sim.tick = 40;
      s.emitKillShatter(270, 360, 16, -Math.PI / 2, true, undefined, 40);
      const critShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(critShards).toHaveLength(18);
      expect(critShards.every((p) => p.priority === 2)).toBe(true);

      // Sparse ash collapse plume -> exact particleBudget count, priority = 2
      s.resetTransientWorldFxPools(false);
      s.sim.tick = 50;
      s.emitAshCollapsePlume(
        {
          tier: 'collapse',
          count: 8,
          x: 270,
          y: 360,
          spanRadius: 42,
          angle: -Math.PI / 2,
          isBoss: false,
          hasCrit: true,
          particleBudget: 12,
          ringCount: 1,
          ringRadius: 56,
          ringAlpha: 0.85,
          chainPointsX: [240, 300],
          chainPointsY: [350, 370],
          chainPointCount: 2,
          shakePower: 0.5,
          calloutText: null,
          colorHex: 0xf59e0b,
        },
        true,
      );
      const plumeParticles = s.particles.filter((p) => p.active && p.kind !== 'steam');
      expect(plumeParticles).toHaveLength(12);
      expect(plumeParticles.every((p) => p.priority === 2)).toBe(true);

      const wg = worldGfx as WebGLRecordingGraphics;
      const fx = fxGfx as WebGLRecordingGraphics;
      // Measure baseline world triangles with 0 particles so road background never overlaps spark assertions
      s.resetTransientWorldFxPools(false);
      wg.clear();
      fx.clear();
      s.renderWorld(1);
      const baseWorldTris = wg.triangles.length;

      const sp = s.particles[0]!;
      sp.active = true;
      sp.kind = 'spark';
      sp.priority = 1;
      sp.bright = true;
      sp.x = 270;
      sp.y = 400;
      sp.vx = 200;
      sp.vy = 0;
      sp.size = 5;
      sp.color = 0xffb347;
      sp.alpha = 1;
      sp.elapsedMs = 0;
      sp.lifeMs = 200;
      sp.clipToHighway = true;

      wg.clear();
      fx.clear();
      s.renderWorld(1);

      expect(wg.strokePathCount).toBe(0);
      expect(fx.strokePathCount).toBe(0);
      expect(wg.nanCount).toBe(0);
      expect(fx.nanCount).toBe(0);

      const addedBackTris = [...wg.triangles.slice(baseWorldTris), ...fx.triangles].filter(
        (t) => t.color === 0x0d1015,
      );
      const backBounds = triBoundsInBand(addedBackTris, 264, 400, 16, 8);
      const fgBounds = triBoundsInBand(
        fx.triangles.filter((t) => t.color !== 0x0d1015),
        264,
        400,
        16,
        8,
      );
      expect(backBounds.count).toBe(2);
      expect(fgBounds.count).toBe(2);
      expect(backBounds.widthX).toBeCloseTo(12.0, 4);
      expect(backBounds.heightY).toBeCloseTo(3.8, 4);
      expect(fgBounds.widthX).toBeCloseTo(12.0, 4);
      expect(fgBounds.heightY).toBeCloseTo(2.0, 4);
    } finally {
      s.events.emit('shutdown');
    }

    // Canvas2D sparse parity check
    const c2d = createSceneHarness(true);
    try {
      const sp = c2d.s.particles[0]!;
      sp.active = true;
      sp.kind = 'spark';
      sp.priority = 1;
      sp.bright = true;
      sp.x = 270;
      sp.y = 400;
      sp.vx = 200;
      sp.vy = 0;
      sp.size = 5;
      sp.color = 0xffb347;
      sp.alpha = 1;
      sp.elapsedMs = 0;
      sp.lifeMs = 200;
      sp.clipToHighway = true;

      const fx = c2d.fxGfx as Canvas2DRecordingGraphics;
      fx.clear();
      c2d.s.renderWorld(1);
      expect(fx.nanCount).toBe(0);

      const bandOps = fx.ops.filter(
        (op) => op.kind === 'fillPath' && Math.abs((op.minY + op.maxY) * 0.5 - 400) <= 8,
      );
      const backOp = bandOps.find((op) => op.color === 0x0d1015);
      const fgOp = bandOps.find((op) => op.color !== 0x0d1015);
      expect(backOp).toBeDefined();
      expect(fgOp).toBeDefined();
      expect(backOp!.maxX - backOp!.minX).toBeCloseTo(12.0, 4);
      expect(backOp!.maxY - backOp!.minY).toBeCloseTo(3.8, 4);
      expect(fgOp!.maxX - fgOp!.minX).toBeCloseTo(12.0, 4);
      expect(fgOp!.maxY - fgOp!.minY).toBeCloseTo(2.0, 4);
    } finally {
      c2d.s.events.emit('shutdown');
    }
  });

  it('2. Same-tick multi-hit saturation enforces MAX_HIT_SPARKS_PER_TICK (16) & COMBAT_PARTICLE_HARD_CAP (80) while keeping steam unstarved', () => {
    const { s } = createSceneHarness(false);
    try {
      // 2A. 12 routine hits on the SAME tick -> tapered to 6 + 3 + 2 + 2 = 13 <= MAX_HIT_SPARKS_PER_TICK (16)
      s.sim.tick = 100;
      const routineBatch = Array.from({ length: 12 }, (_, idx) =>
        makeHitEvent(100, 1000 + idx, { x: 160 + (idx % 6) * 35, y: 360, isCrit: false }),
      );
      s.consumeSimEvents(routineBatch);
      const activeAfterRoutine = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
      expect(activeAfterRoutine).toBe(13);
      expect(activeAfterRoutine).toBeLessThanOrEqual(MAX_HIT_SPARKS_PER_TICK);

      // 2B. 12 crit hits on a fresh tick -> capped cleanly at exact MAX_HIT_SPARKS_PER_TICK (16)
      s.resetTransientWorldFxPools(false);
      s.sim.tick = 110;
      const critBatch = Array.from({ length: 12 }, (_, idx) =>
        makeHitEvent(110, 2000 + idx, { x: 160 + (idx % 6) * 35, y: 360, isCrit: true }),
      );
      s.consumeSimEvents(critBatch);
      const activeAfterCrit = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
      expect(activeAfterCrit).toBe(MAX_HIT_SPARKS_PER_TICK);

      // 2C. Sustained multi-tick saturation (hits + kills + ash collapse + mortar) NEVER exceeds COMBAT_PARTICLE_HARD_CAP (80)
      for (let step = 0; step < 20; step += 1) {
        const tick = 200 + step;
        s.sim.tick = tick;
        s.sparkBrightCooldownMs = 0;
        s.consumeSimEvents([
          makeHitEvent(tick, 3000 + step * 10, { isCrit: false }),
          makeHitEvent(tick, 3001 + step * 10, { isCrit: true }),
          makeHitEvent(tick, 3002 + step * 10, { isCrit: false }),
          {
            type: 'mortar_detonate',
            tick,
            x: 270,
            y: 380,
            radius: 68,
            damage: 50,
            burnDurationTicks: 90,
            hitCount: 4,
          },
        ]);
        s.sparkBrightCooldownMs = 0;
        s.emitKillShatter(270, 360, 16, -Math.PI / 2, step % 2 === 0, undefined, tick);
        const activeCombatNow = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
        expect(
          activeCombatNow,
          `step=${step}: active combat particles must stay <= ${COMBAT_PARTICLE_HARD_CAP}`,
        ).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);
      }
      expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBe(
        COMBAT_PARTICLE_HARD_CAP,
      );

      // 2D. Under saturation (active === 80):
      //   - First, because 2C saturated all 80 slots with priority=2 mortar/crit cues, a routine
      //     priority=1 normal kill must NOT evict priority=2 cues and must NOT burn bright cooldown;
      //     a priority=2 crit kill legitimately evicts 6 oldest priority=2 slots (returns true).
      //   - Second, when the saturated 80-slot pool contains routine priority=1 slots (typical swarm
      //     saturation), emitKillShatter actually commits 4 (normal) / 6 (crit) shards via resolveKillShardCount.
      let spawnCount = 0;
      let actualCommitted = 0;
      const origSpawn = s.spawnParticle.bind(s);
      const spy = vi.spyOn(s, 'spawnParticle').mockImplementation((...args) => {
        spawnCount += 1;
        const committed = origSpawn(...args);
        if (committed) {
          actualCommitted += 1;
        }
        return committed;
      });
      try {
        // 2D-i: all 80 slots are priority >= 2 -> priority=1 kill yields cleanly without phantom cooldown burn
        s.sparkBrightCooldownMs = 0;
        spawnCount = 0;
        actualCommitted = 0;
        s.emitKillShatter(270, 360, 16, -Math.PI / 2, false, undefined, 300);
        expect(spawnCount).toBe(0);
        expect(actualCommitted).toBe(0);
        expect(s.sparkBrightCooldownMs).toBe(0);

        // 2D-ii: priority=2 crit kill evicts 6 oldest priority=2 slots and actually commits all 6
        s.sparkBrightCooldownMs = 0;
        spawnCount = 0;
        actualCommitted = 0;
        s.emitKillShatter(270, 360, 16, -Math.PI / 2, true, undefined, 301);
        expect(spawnCount).toBe(resolveKillShardCount(18, COMBAT_PARTICLE_HARD_CAP, true));
        expect(spawnCount).toBe(6);
        expect(actualCommitted).toBe(6);

        // 2D-iii: saturated 80-slot pool containing routine priority=1 slots -> both normal (4) and crit (6) commit cleanly
        for (let i = 0; i < s.particles.length; i += 1) {
          const p = s.particles[i]!;
          if (p.active && p.kind !== 'steam') {
            p.priority = 1;
          }
        }
        s.sparkBrightCooldownMs = 0;
        spawnCount = 0;
        actualCommitted = 0;
        s.emitKillShatter(270, 360, 16, -Math.PI / 2, false, undefined, 302);
        expect(spawnCount).toBe(resolveKillShardCount(13, COMBAT_PARTICLE_HARD_CAP, false));
        expect(spawnCount).toBe(4);
        expect(actualCommitted).toBe(4);

        s.sparkBrightCooldownMs = 0;
        spawnCount = 0;
        actualCommitted = 0;
        s.emitKillShatter(270, 360, 16, -Math.PI / 2, true, undefined, 303);
        expect(spawnCount).toBe(resolveKillShardCount(18, COMBAT_PARTICLE_HARD_CAP, true));
        expect(spawnCount).toBe(6);
        expect(actualCommitted).toBe(6);
      } finally {
        spy.mockRestore();
      }
      expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBe(
        COMBAT_PARTICLE_HARD_CAP,
      );

      // 2E. Overheat steam burst is NOT starved when combat particles are at hard cap (80)
      s.emitOverheatSteamBurst();
      const activeSteam = s.particles.filter((p) => p.active && p.kind === 'steam').length;
      const activeCombatAfterSteam = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
      expect(activeSteam).toBe(22);
      expect(activeCombatAfterSteam).toBe(COMBAT_PARTICLE_HARD_CAP);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('3. Priority eviction protects priority=3 Boss/interrupt/tether/defense-line slots from routine priority=1/2 hits and only recycles oldest priority=1 slots', () => {
    const { s } = createSceneHarness(false);
    try {
      // 3A. Verify live emitter priority assignments
      s.sim.tick = 400;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 400,
          targetId: 9001,
          kind: 'tidebringer-ironspine',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 340,
          value: 1,
        },
      ]);
      const interruptParticles = s.particles.filter((p) => p.active && p.kind !== 'steam');
      expect(interruptParticles.length).toBeGreaterThanOrEqual(10);
      expect(interruptParticles.every((p) => p.priority === 3)).toBe(true);

      s.resetTransientWorldFxPools(false);
      // Verify reset resets priority back to 1 on all pool slots
      expect(s.particles.every((p) => !p.active && p.priority === 1)).toBe(true);

      s.sim.tick = 401;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 401,
          targetId: 9001,
          kind: 'tidebringer-veilcaster',
          abilityKind: 'shield_tether',
          phase: 'trigger',
          x: 270,
          y: 320,
          value: 0,
          counterplayBreak: true,
        },
      ]);
      const tetherShards = s.particles.filter((p) => p.active && p.kind === 'shard');
      expect(tetherShards).toHaveLength(10);
      expect(tetherShards.every((p) => p.priority === 3)).toBe(true);

      s.resetTransientWorldFxPools(false);
      s.sim.tick = 402;
      s.emitBarrierDeflectFeedback(270, DEFENSE_LINE_Y, true, 402);
      const barrierSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
      expect(barrierSparks).toHaveLength(6);
      expect(barrierSparks.every((p) => p.priority === 3)).toBe(true);

      // 3B. Fill pool to 80: 30 OLDER priority=3 Boss/interrupt sparks (indices 0..29, elapsedMs=190/200)
      //     + 50 NEWER priority=1 routine sparks (indices 30..79, elapsedMs=10..108/200).
      s.resetTransientWorldFxPools(false);
      for (let i = 0; i < 30; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 3;
        p.x = 150 + i * 5;
        p.y = 300;
        p.vx = 0;
        p.vy = -120;
        p.size = 4;
        p.color = 0x7dd3fc;
        p.alpha = 0.9;
        p.elapsedMs = 190;
        p.lifeMs = 200;
        p.bright = true;
      }
      for (let i = 30; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 1;
        p.x = 150 + (i - 30) * 4;
        p.y = 450;
        p.vx = 80;
        p.vy = -80;
        p.size = 3;
        p.color = 0xffb347;
        p.alpha = 0.8;
        p.elapsedMs = 10 + (i - 30) * 2; // slot 79 is oldest p1 (108/200), slot 78 is next (106/200)...
        p.lifeMs = 200;
        p.bright = true;
      }

      // Spawn 4 routine priority=1 particles -> MUST evict oldest priority=1 slots (79, 78, 77, 76), NEVER any priority=3 slot (0..29)
      for (let k = 0; k < 4; k += 1) {
        s.spawnParticle(270, 500, 100, -100, 3, 0xffe9b0, 200, 'spark', false, true, 0, 1);
      }
      for (let i = 0; i < 30; i += 1) {
        const p = s.particles[i]!;
        expect(p.active, `p3 slot ${i} stays active`).toBe(true);
        expect(p.priority, `p3 slot ${i} stays priority 3`).toBe(3);
        expect(p.color, `p3 slot ${i} color untouched`).toBe(0x7dd3fc);
        expect(p.elapsedMs, `p3 slot ${i} elapsedMs untouched`).toBe(190);
      }
      for (const recycledIdx of [79, 78, 77, 76]) {
        expect(s.particles[recycledIdx]!.color, `oldest p1 slot ${recycledIdx} was recycled`).toBe(
          0xffe9b0,
        );
        expect(s.particles[recycledIdx]!.elapsedMs).toBe(0);
      }
      expect(s.particles.filter((p) => p.active && p.kind !== 'steam')).toHaveLength(
        COMBAT_PARTICLE_HARD_CAP,
      );

      // Fire routine hits & crit hits & normal kills via live scene emitters -> STILL 0 priority=3 evictions!
      for (let t = 0; t < 10; t += 1) {
        const tick = 500 + t;
        s.sim.tick = tick;
        s.sparkBrightCooldownMs = 0;
        s.consumeSimEvents([
          makeHitEvent(tick, 5000 + t, { isCrit: false }),
          makeHitEvent(tick, 5100 + t, { isCrit: true }),
        ]);
        s.sparkBrightCooldownMs = 0;
        s.emitKillShatter(270, 420, 16, -Math.PI / 2, false, undefined, tick);
      }
      for (let i = 0; i < 30; i += 1) {
        const p = s.particles[i]!;
        expect(p.active, `p3 slot ${i} survives sustained routine+crit barrage`).toBe(true);
        expect(p.priority, `p3 slot ${i} priority preserved`).toBe(3);
        expect(p.color, `p3 slot ${i} color preserved`).toBe(0x7dd3fc);
      }
      expect(s.particles.filter((p) => p.active && p.kind !== 'steam')).toHaveLength(
        COMBAT_PARTICLE_HARD_CAP,
      );

      // 3C. When ALL 80 active combat slots are priority=3, routine priority=1 & priority=2 hits evict ZERO slots!
      for (let i = 0; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 3;
        p.color = 0x7dd3fc;
        p.elapsedMs = 150;
        p.lifeMs = 200;
      }
      s.spawnParticle(270, 500, 100, -100, 3, 0xffb347, 200, 'spark', false, true, 0, 1);
      s.spawnParticle(270, 500, 100, -100, 3, 0xffdf5a, 200, 'spark', false, true, 0, 2);
      s.sim.tick = 600;
      s.sparkBrightCooldownMs = 0;
      s.consumeSimEvents([
        makeHitEvent(600, 6001, { isCrit: false }),
        makeHitEvent(600, 6002, { isCrit: true }),
      ]);
      expect(s.particles.filter((p) => p.active && p.kind !== 'steam')).toHaveLength(
        COMBAT_PARTICLE_HARD_CAP,
      );
      for (let i = 0; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
        expect(s.particles[i]!.priority).toBe(3);
        expect(s.particles[i]!.color).toBe(0x7dd3fc);
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('4. Congested rendering (activeSparks >= 64) slims routine sparks (0.62x len, 1.5px fg, 3.3px backing), keeps priority=3 full-size (2.0px fg, 3.8px backing), with 0 WebGL strokePath, 0 NaN & strict highway clipping on WebGL & Canvas2D', () => {
    const seedCongestedSparks = (s: SceneInternals) => {
      s.resetTransientWorldFxPools(false);
      // 60 filler routine sparks placed well away from our 3 inspection bands (y=240, y=300, y=360) and boundary clip band (y=420)
      for (let i = 0; i < 60; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 1;
        p.bright = true;
        p.x = 160 + (i % 10) * 24;
        p.y = 480 + Math.floor(i / 10) * 28;
        p.vx = 180;
        p.vy = 0;
        p.size = 5;
        p.color = 0xffb347;
        p.alpha = 1;
        p.elapsedMs = 10;
        p.lifeMs = 200;
        p.clipToHighway = true;
      }
      // Slot 60: Routine priority=1 probe at y=240 (expected slimmed: len = 12 * 0.62 = 7.44, fgW = 1.5, backW = 3.3)
      const p1 = s.particles[60]!;
      p1.active = true;
      p1.kind = 'spark';
      p1.priority = 1;
      p1.bright = true;
      p1.x = 270;
      p1.y = 240;
      p1.vx = 200;
      p1.vy = 0;
      p1.size = 5;
      p1.color = 0xffb347;
      p1.alpha = 1;
      p1.elapsedMs = 0;
      p1.lifeMs = 200;
      p1.clipToHighway = true;

      // Slot 61: Priority=2 crit probe at y=300 (priority < 3 -> also slimmed: len = 7.44, fgW = 1.5, backW = 3.3)
      const p2 = s.particles[61]!;
      p2.active = true;
      p2.kind = 'spark';
      p2.priority = 2;
      p2.bright = true;
      p2.x = 270;
      p2.y = 300;
      p2.vx = 200;
      p2.vy = 0;
      p2.size = 5;
      p2.color = 0xffdf5a;
      p2.alpha = 1;
      p2.elapsedMs = 0;
      p2.lifeMs = 200;
      p2.clipToHighway = true;

      // Slot 62: Boss/interrupt priority=3 probe at y=360 (UNSLIMMED: len = 12.0, fgW = 2.0, backW = 3.8)
      const p3 = s.particles[62]!;
      p3.active = true;
      p3.kind = 'spark';
      p3.priority = 3;
      p3.bright = true;
      p3.x = 270;
      p3.y = 360;
      p3.vx = 200;
      p3.vy = 0;
      p3.size = 5;
      p3.color = 0x7dd3fc;
      p3.alpha = 1;
      p3.elapsedMs = 0;
      p3.lifeMs = 200;
      p3.clipToHighway = true;

      // Slot 63: Highway boundary straddling spark at ROAD_LEFT + 2 (tail extends left of ROAD_LEFT -> MUST clip strictly >= ROAD_LEFT)
      const edge = s.particles[63]!;
      edge.active = true;
      edge.kind = 'spark';
      edge.priority = 1;
      edge.bright = true;
      edge.x = ROAD_LEFT + 2;
      edge.y = 420;
      edge.vx = 200;
      edge.vy = 0;
      edge.size = 5;
      edge.color = 0xffb347;
      edge.alpha = 1;
      edge.elapsedMs = 0;
      edge.lifeMs = 200;
      edge.clipToHighway = true;
    };

    // 4A. WebGL verification
    const gl = createSceneHarness(false);
    try {
      const wg = gl.worldGfx as WebGLRecordingGraphics;
      const fx = gl.fxGfx as WebGLRecordingGraphics;
      gl.s.resetTransientWorldFxPools(false);
      wg.clear();
      fx.clear();
      gl.s.renderWorld(1);
      const baseWorldTris = wg.triangles.length;

      seedCongestedSparks(gl.s);
      wg.clear();
      fx.clear();
      gl.s.renderWorld(1);

      expect(wg.strokePathCount).toBe(0);
      expect(fx.strokePathCount).toBe(0);
      expect(wg.nanCount).toBe(0);
      expect(fx.nanCount).toBe(0);

      const allBackTris = [...wg.triangles.slice(baseWorldTris), ...fx.triangles].filter(
        (t) => t.color === 0x0d1015,
      );
      const allFgTris = fx.triangles.filter((t) => t.color !== 0x0d1015);

      const p1Back = triBoundsInBand(allBackTris, 266, 240, 16, 8);
      const p1Fg = triBoundsInBand(allFgTris, 266, 240, 16, 8);
      expect(p1Back.count).toBe(2);
      expect(p1Fg.count).toBe(2);
      expect(p1Back.widthX).toBeCloseTo(12 * 0.62, 4);
      expect(p1Back.heightY).toBeCloseTo(3.3, 4);
      expect(p1Fg.widthX).toBeCloseTo(12 * 0.62, 4);
      expect(p1Fg.heightY).toBeCloseTo(1.5, 4);

      const p2Back = triBoundsInBand(allBackTris, 266, 300, 16, 8);
      const p2Fg = triBoundsInBand(allFgTris, 266, 300, 16, 8);
      expect(p2Back.count).toBe(2);
      expect(p2Fg.count).toBe(2);
      expect(p2Back.widthX).toBeCloseTo(12 * 0.62, 4);
      expect(p2Back.heightY).toBeCloseTo(3.3, 4);
      expect(p2Fg.widthX).toBeCloseTo(12 * 0.62, 4);
      expect(p2Fg.heightY).toBeCloseTo(1.5, 4);

      const p3Back = triBoundsInBand(allBackTris, 264, 360, 16, 8);
      const p3Fg = triBoundsInBand(allFgTris, 264, 360, 16, 8);
      expect(p3Back.count).toBe(2);
      expect(p3Fg.count).toBe(2);
      expect(p3Back.widthX).toBeCloseTo(12.0, 4);
      expect(p3Back.heightY).toBeCloseTo(3.8, 4);
      expect(p3Fg.widthX).toBeCloseTo(12.0, 4);
      expect(p3Fg.heightY).toBeCloseTo(2.0, 4);

      // Strict highway clipping on WebGL boundary-straddling spark
      const edgeBack = triBoundsInBand(allBackTris, ROAD_LEFT + 1, 420, 16, 8);
      const edgeFg = triBoundsInBand(allFgTris, ROAD_LEFT + 1, 420, 16, 8);
      expect(edgeBack.count).toBeGreaterThanOrEqual(2);
      expect(edgeFg.count).toBeGreaterThanOrEqual(2);
      expect(edgeBack.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(edgeFg.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(edgeBack.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(edgeFg.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(edgeBack.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(edgeBack.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    } finally {
      gl.s.events.emit('shutdown');
    }

    // 4B. Canvas2D parity & strict highway clipping verification
    const c2d = createSceneHarness(true);
    try {
      seedCongestedSparks(c2d.s);
      const wg = c2d.worldGfx as Canvas2DRecordingGraphics;
      const fx = c2d.fxGfx as Canvas2DRecordingGraphics;
      wg.clear();
      fx.clear();
      c2d.s.renderWorld(1);

      expect(wg.nanCount).toBe(0);
      expect(fx.nanCount).toBe(0);

      const findBand = (yCenter: number) => {
        const ops = fx.ops.filter(
          (op) => op.kind === 'fillPath' && Math.abs((op.minY + op.maxY) * 0.5 - yCenter) <= 8,
        );
        return {
          back: ops.find((op) => op.color === 0x0d1015),
          fg: ops.find((op) => op.color !== 0x0d1015),
        };
      };

      const p1 = findBand(240);
      expect(p1.back).toBeDefined();
      expect(p1.fg).toBeDefined();
      expect(p1.back!.maxX - p1.back!.minX).toBeCloseTo(12 * 0.62, 4);
      expect(p1.back!.maxY - p1.back!.minY).toBeCloseTo(3.3, 4);
      expect(p1.fg!.maxX - p1.fg!.minX).toBeCloseTo(12 * 0.62, 4);
      expect(p1.fg!.maxY - p1.fg!.minY).toBeCloseTo(1.5, 4);

      const p3 = findBand(360);
      expect(p3.back).toBeDefined();
      expect(p3.fg).toBeDefined();
      expect(p3.back!.maxX - p3.back!.minX).toBeCloseTo(12.0, 4);
      expect(p3.back!.maxY - p3.back!.minY).toBeCloseTo(3.8, 4);
      expect(p3.fg!.maxX - p3.fg!.minX).toBeCloseTo(12.0, 4);
      expect(p3.fg!.maxY - p3.fg!.minY).toBeCloseTo(2.0, 4);

      const edge = findBand(420);
      expect(edge.back).toBeDefined();
      expect(edge.fg).toBeDefined();
      expect(edge.back!.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(edge.fg!.minX).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(edge.back!.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(edge.fg!.maxX).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(edge.back!.minY).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(edge.back!.maxY).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    } finally {
      c2d.s.events.emit('shutdown');
    }
  });

  it('[Red-Team Audit P1-1..P1-4, P2-5..P2-6, P3-7] caps hit impact rings on budget exhaustion, prevents phantom bright cooldown/budget burn, avoids O(N^2) per-particle scans, sanitizes throttled ring NaN eviction, counts only rendered sparks, marks barrier/boss rings highPriority, and keeps steam from cannibalizing fresh combat sparks', () => {
    // P3-7: Full-pool steam eviction MUST prefer expiring steam puff over fresh combat spark
    const steamVsSparkSlots = [
      { active: true, kind: 'spark' as const, priority: 1 as const, elapsedMs: 0, lifeMs: 200 },
      { active: true, kind: 'steam' as const, priority: 3 as const, elapsedMs: 755, lifeMs: 760 },
    ];
    expect(
      selectCombatParticleSlot(steamVsSparkSlots, 0, 3, true, 1, COMBAT_PARTICLE_HARD_CAP),
      'P3-7: full-pool steam prefers evicting expiring steam slot (1) over fresh combat spark (0)',
    ).toBe(1);

    const { s, worldGfx, fxGfx } = createSceneHarness(false);
    try {
      const sAny = s as unknown as {
        sparkBrightCooldownMs: number;
        hitImpactRingBrightCooldownMs: number;
        impactRings: Array<{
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
          spawnSeq: number;
        }>;
        impactRingCursor: number;
        spawnImpactRing(
          x: number,
          y: number,
          startR: number,
          endR: number,
          color: number,
          lifeMs: number,
          alpha?: number,
          bright?: boolean,
          hint?: number,
          highPriority?: boolean,
        ): void;
        emitBarrierDeflectFeedback(hitX: number, defY: number, flashVisible: boolean, tick?: number): void;
        emitKillShatter(
          x: number,
          y: number,
          radius: number,
          angle: number,
          isCrit: boolean,
          maxParticles?: number,
          tick?: number,
          priority?: CombatParticlePriority,
        ): void;
        countActiveCombatParticles(): number;
      };

      // P1-1: 15 Redline crit hits in one tick MUST cap spawned impact rings strictly at <= 5 even after hit-spark budget hits 0
      s.resetTransientWorldFxPools();
      sAny.sparkBrightCooldownMs = 0;
      sAny.hitImpactRingBrightCooldownMs = 0;
      s.sim.turret.inRedlineZone = true;
      s.sim.tick = 400;
      const redlineHits = Array.from({ length: 15 }, (_, idx) => ({
        type: 'hit' as const,
        tick: 400,
        targetId: 900 + idx,
        x: 160 + (idx % 5) * 45,
        y: 320 + Math.floor(idx / 5) * 30,
        angle: -Math.PI / 2,
        damage: 40,
        isCrit: true,
        isRedline: true,
        shieldAbsorbed: 0,
        remainingHp: 100,
        remainingShield: 0,
      }));
      s.consumeSimEvents(redlineHits as unknown as SimEvent[]);
      const spawnedHitRings = sAny.impactRings.filter((r) => r.active);
      expect(
        spawnedHitRings.length,
        'P1-1: 15 same-tick Redline hits cap spawned impact rings at exact 5 (neither flooded nor suppressed) even after spark budget exhausts',
      ).toBe(5);

      // P1-2: Under 80 Priority-3 saturation, dropped priority-2/1 emitters MUST NOT arm sparkBrightCooldownMs or burn hitSparkRemainingBudget
      s.resetTransientWorldFxPools();
      sAny.sparkBrightCooldownMs = 0;
      s.sim.tick = 600;
      for (let i = 0; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 3;
        p.x = 270;
        p.y = 360;
        p.vx = 0;
        p.vy = -120;
        p.size = 4;
        p.color = 0x7dd3fc;
        p.alpha = 0.9;
        p.elapsedMs = 10 + i;
        p.lifeMs = 240;
        p.bright = true;
      }
      const p2Emitted = s.emitHitSparks(250, 340, -Math.PI / 2, true, true, true, false, 600, 2);
      expect(p2Emitted, 'P1-2: p2 hit under 80 p3 saturation drops cleanly (returns false)').toBe(false);
      expect(sAny.sparkBrightCooldownMs, 'P1-2: dropped p2 hit does NOT arm 340ms bright cooldown').toBe(0);
      expect(s.hitSparkRemainingBudget, 'P1-2: dropped p2 hit does NOT burn hitSparkRemainingBudget').toBe(
        MAX_HIT_SPARKS_PER_TICK,
      );
      sAny.emitKillShatter(250, 340, 14, -Math.PI / 2, false, 10, 600, 1);
      expect(sAny.sparkBrightCooldownMs, 'P1-2: dropped p1 kill shatter does NOT arm 340ms bright cooldown').toBe(0);
      const p3Emitted = s.emitHitSparks(270, 300, -Math.PI / 2, true, true, false, true, 600, 3);
      expect(p3Emitted, 'P1-2: subsequent same-tick p3 Boss hit still gets full bright emission').toBe(true);
      expect(sAny.sparkBrightCooldownMs, 'P1-2: genuine p3 burst arms bright cooldown').toBeGreaterThan(0);

      // P1-3: countActiveCombatParticles ignores expired/NaN-lifeMs slots & sparse burst scans pool only ONCE (not 1 + count times)
      s.resetTransientWorldFxPools();
      for (let i = 0; i < 10; i += 1) {
        const p = s.particles[i]!;
        p.active = true; p.kind = 'spark'; p.priority = 1; p.elapsedMs = 20; p.lifeMs = 200;
      }
      for (let i = 10; i < 25; i += 1) {
        const p = s.particles[i]!;
        p.active = true; p.kind = 'spark'; p.priority = 1;
        p.elapsedMs = i % 2 === 0 ? 250 : 10;
        p.lifeMs = i % 2 === 0 ? 200 : Number.NaN;
      }
      expect(sAny.countActiveCombatParticles(), 'P1-3: expired/NaN slots excluded from countActiveCombatParticles').toBe(10);
      const countSpy = vi.spyOn(sAny, 'countActiveCombatParticles');
      sAny.sparkBrightCooldownMs = 0;
      s.sim.tick = 700;
      s.emitHitSparks(260, 380, -Math.PI / 2, false, true, false, false, 700, 1);
      expect(countSpy, 'P1-3: sparse 6-spark burst scans countActiveCombatParticles at most ONCE (not O(N^2))').toHaveBeenCalledTimes(1);
      countSpy.mockRestore();

      // P1-4: spawnImpactRing throttled (!bright) eviction clears/reclaims NaN zombie instead of evicting healthy slot
      s.resetTransientWorldFxPools();
      const r0 = sAny.impactRings[0]!;
      r0.active = true; r0.bright = false; r0.highPriority = false; r0.x = 200; r0.y = 300;
      r0.elapsedMs = 10; r0.lifeMs = 200; r0.spawnSeq = 10;
      const r1 = sAny.impactRings[1]!;
      r1.active = true; r1.bright = false; r1.highPriority = false; r1.x = 400; r1.y = 300;
      r1.elapsedMs = 10; r1.lifeMs = Number.NaN; r1.spawnSeq = 11;
      sAny.spawnImpactRing(270, 350, 8, 28, 0xd4a56a, 200, 0.15, false, 0, false);
      expect(r0.active && r0.x === 200, 'P1-4: healthy throttled slot 0 survives NaN zombie in slot 1').toBe(true);
      expect(r1.active && r1.x === 400, 'P1-4: NaN zombie slot 1 is deactivated/reclaimed').toBe(false);

      // P2-5: renderWorld counts only RENDERED sparks (activeBright + min(8, activeThrottled)), so 6 bright + 36 throttled (=14 rendered <= 28) stays unslimmed!
      s.resetTransientWorldFxPools();
      for (let i = 0; i < 6; i += 1) {
        const p = s.particles[i]!;
        p.active = true; p.kind = 'spark'; p.priority = 1; p.bright = true;
        p.x = 270; p.y = 240 + i * 24; p.vx = 180; p.vy = 0; p.size = 5;
        p.color = 0xfbbf24; p.alpha = 0.9; p.elapsedMs = 10; p.lifeMs = 200; p.clipToHighway = true;
      }
      for (let i = 6; i < 42; i += 1) {
        const p = s.particles[i]!;
        p.active = true; p.kind = 'spark'; p.priority = 1; p.bright = false;
        p.x = 180; p.y = 500; p.vx = 180; p.vy = 0; p.size = 4;
        p.color = 0xfbbf24; p.alpha = 0.9; p.elapsedMs = 10; p.lifeMs = 200; p.clipToHighway = true;
      }
      const wg = worldGfx as WebGLRecordingGraphics;
      const fx = fxGfx as WebGLRecordingGraphics;
      wg.clear();
      fx.clear();
      s.renderWorld(1);
      const allFgTris = fx.triangles.filter((t) => t.color !== 0x0d1015);
      const bright0 = triBoundsInBand(allFgTris, 264, 240, 16, 8);
      expect(bright0.count).toBe(2);
      expect(bright0.widthX, 'P2-5: 6 bright + 36 capped throttled (=14 rendered <= 28) stays full sparse 12px length').toBeCloseTo(12.0, 4);
      expect(bright0.heightY, 'P2-5: 6 bright + 36 capped throttled (=14 rendered <= 28) stays full sparse 2.0px width').toBeCloseTo(2.0, 4);

      // P2-6: emitBarrierDeflectFeedback marks its defense-line impact ring highPriority = true (matching its priority=3 sparks)
      s.resetTransientWorldFxPools();
      sAny.emitBarrierDeflectFeedback(270, DEFENSE_LINE_Y, true, 800);
      const deflectRings = sAny.impactRings.filter((r) => r.active);
      expect(deflectRings.length).toBeGreaterThanOrEqual(1);
      expect(deflectRings[0]!.highPriority, 'P2-6: barrier deflect ring is highPriority=true').toBe(true);

      // P1-4b: shutdown resets impactRingCursor to 0
      sAny.impactRingCursor = 9;
      s.events.emit('shutdown');
      expect(sAny.impactRingCursor, 'P1-4b: shutdown() resets impactRingCursor to 0').toBe(0);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[R2 Audit Findings #1..#3] guards negative/NaN/fractional impactRingCursor, reclaims expired/NaN zombie combat particles before cap eviction, and prevents phantom bright cooldown on empty or steam+p3-full pools', () => {
    const { s } = createSceneHarness(false);
    const sAny = s as unknown as {
      impactRings: Array<{
        active: boolean;
        x: number;
        y: number;
        elapsedMs: number;
        lifeMs: number;
        bright: boolean;
        highPriority: boolean;
        spawnSeq: number;
      }>;
      impactRingCursor: number;
      hitImpactRingBrightCooldownMs: number;
      sparkBrightCooldownMs: number;
      countActiveCombatParticles: () => number;
      spawnImpactRing: (
        x: number,
        y: number,
        startRadius: number,
        endRadius: number,
        color: number,
        lifeMs: number,
        alpha?: number,
        bright?: boolean,
        renderColorHint?: number,
        highPriority?: boolean,
      ) => void;
    };
    try {
      // Finding #1 (P1): negative, NaN, and fractional impactRingCursor must NEVER throw on empty, partial, or full pools
      for (const badCursor of [-1, -99, Number.NaN, Number.POSITIVE_INFINITY, 1.5]) {
        s.resetTransientWorldFxPools();
        sAny.impactRingCursor = badCursor;
        expect(() => {
          sAny.spawnImpactRing(270, 350, 8, 28, 0xff6b2b, 180, 0.72, true, 0, true);
        }, `R2-#1 empty pool cursor=${badCursor}`).not.toThrow();
        expect(sAny.impactRings.filter((r) => r.active).length).toBe(1);
        expect(Number.isInteger(sAny.impactRingCursor)).toBe(true);
        expect(sAny.impactRingCursor).toBeGreaterThanOrEqual(0);
        expect(sAny.impactRingCursor).toBeLessThan(sAny.impactRings.length);

        // Full pool with routine + highPriority rings
        for (let i = 0; i < sAny.impactRings.length; i += 1) {
          const r = sAny.impactRings[i]!;
          r.active = true;
          r.bright = true;
          r.highPriority = i > 0;
          r.elapsedMs = 20;
          r.lifeMs = 200;
          r.spawnSeq = i + 1;
        }
        sAny.impactRingCursor = badCursor;
        expect(() => {
          sAny.spawnImpactRing(270, 340, 8, 32, 0xff6b2b, 180, 0.72, true, 0, true);
        }, `R2-#1 full pool cursor=${badCursor}`).not.toThrow();
        expect(Number.isInteger(sAny.impactRingCursor)).toBe(true);
        expect(sAny.impactRingCursor).toBeGreaterThanOrEqual(0);
        expect(sAny.impactRingCursor).toBeLessThan(sAny.impactRings.length);
      }

      // Finding #2 (P1): 80 live priority=3 sparks + 5 expired/NaN priority=1 zombie sparks must NOT let priority=1 shatter climb > 80 or arm bright cooldown
      s.resetTransientWorldFxPools();
      sAny.sparkBrightCooldownMs = 0;
      s.sim.tick = 900;
      for (let i = 0; i < COMBAT_PARTICLE_HARD_CAP; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 3;
        p.elapsedMs = 10;
        p.lifeMs = 240;
        p.bright = true;
      }
      for (let i = COMBAT_PARTICLE_HARD_CAP; i < COMBAT_PARTICLE_HARD_CAP + 5; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 1;
        p.elapsedMs = i % 2 === 0 ? 260 : 10;
        p.lifeMs = i % 2 === 0 ? 200 : Number.NaN;
        p.bright = true;
      }
      s.emitKillShatter(270, 360, 16, -Math.PI / 2, false, undefined, 900, 1);
      expect(
        sAny.countActiveCombatParticles(),
        'R2-#2: zombie slots reclaimed instead of resurrected past COMBAT_PARTICLE_HARD_CAP (80)',
      ).toBe(COMBAT_PARTICLE_HARD_CAP);
      expect(
        sAny.sparkBrightCooldownMs,
        'R2-#2: dropped p1 shatter with only zombie p1 slots does NOT arm 340ms bright cooldown',
      ).toBe(0);
      for (let i = COMBAT_PARTICLE_HARD_CAP; i < COMBAT_PARTICLE_HARD_CAP + 5; i += 1) {
        expect(s.particles[i]!.active, `R2-#2: zombie slot ${i} reclaimed inactive`).toBe(false);
      }

      // Finding #3 (P2): physically full steam + p3 pool (activeCombat = 30 < 80) must NOT burn sparkBrightCooldownMs for dropped p1 hit
      s.resetTransientWorldFxPools();
      sAny.sparkBrightCooldownMs = 0;
      s.sim.tick = 950;
      for (let i = 0; i < s.particles.length; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.elapsedMs = 10;
        p.lifeMs = 240;
        if (i < 30) {
          p.kind = 'spark';
          p.priority = 3;
        } else {
          p.kind = 'steam';
          p.priority = 3;
        }
      }
      const p1SteamFull = s.emitHitSparks(270, 360, -Math.PI / 2, false, true, false, false, 950, 1);
      expect(p1SteamFull, 'R2-#3: p1 hit drops cleanly on physically full steam+p3 pool').toBe(false);
      expect(
        sAny.sparkBrightCooldownMs,
        'R2-#3: dropped p1 hit on steam+p3-full pool does NOT arm 340ms bright cooldown',
      ).toBe(0);

      // Finding #3b (P2): 0-length particle pool must NOT burn sparkBrightCooldownMs in emitHitSparks / emitBarrierDeflectFeedback
      const savedParticles = s.particles;
      try {
        s.particles = [];
        sAny.sparkBrightCooldownMs = 0;
        s.sim.tick = 960;
        const emptyHit = s.emitHitSparks(270, 360, -Math.PI / 2, false, true, false, false, 960, 1);
        expect(emptyHit).toBe(false);
        expect(
          sAny.sparkBrightCooldownMs,
          'R2-#3b: 0-length pool emitHitSparks does NOT burn sparkBrightCooldownMs',
        ).toBe(0);
        // Isolate 0-length particle guard when impactRing cooldown is already active (under #476 cross-pool
        // interlock, a fresh bright barrier deflect ring intentionally locks sparkBrightCooldownMs to 340ms)
        sAny.hitImpactRingBrightCooldownMs = 340;
        s.emitBarrierDeflectFeedback(270, DEFENSE_LINE_Y, true, 961);
        expect(
          sAny.sparkBrightCooldownMs,
          'R2-#3b: 0-length pool emitBarrierDeflectFeedback does NOT burn sparkBrightCooldownMs',
        ).toBe(0);
      } finally {
        s.particles = savedParticles;
      }

      // [R3 Audit Part B #1 (P1) & #5.2 (P3)]: spawnImpactRing bright/full-pool reclaims expired/NaN highPriority zombies,
      // evicts oldest highPriority by progress/spawnSeq (never blindly overwriting fresh slot at baseCursor), and survives bad cursors on all-highPriority pools
      s.resetTransientWorldFxPools();
      for (let i = 0; i < sAny.impactRings.length; i += 1) {
        const r = sAny.impactRings[i]!;
        r.active = true;
        r.bright = true;
        r.highPriority = true;
        r.x = i === 0 ? 270 : 100 + i * 10;
        r.y = 320;
        r.elapsedMs = i === 0 ? 0 : i % 2 === 0 ? 250 : 10;
        r.lifeMs = i === 0 ? 260 : i % 2 === 0 ? 200 : Number.NaN;
        r.spawnSeq = i === 0 ? 100 : i;
      }
      sAny.impactRingCursor = 0;
      sAny.spawnImpactRing(160, 340, 8, 28, 0xfbbf24, 180, 0.72, true, 0, false);
      expect(
        sAny.impactRings.some((r) => r.active && r.x === 160 && r.highPriority === false),
        'R3-B#1a: incoming routine ring reclaims expired/NaN highPriority zombie slot instead of dropping',
      ).toBe(true);
      expect(
        sAny.impactRings[0]!.active && sAny.impactRings[0]!.x === 270,
        'R3-B#1a: fresh highPriority slot 0 remains untouched',
      ).toBe(true);

      // All 24 slots LIVE highPriority=true: slot 0 is fresh (0/260, seq 100), slot 17 is oldest (190/200, seq 1), cursor=0
      for (let i = 0; i < sAny.impactRings.length; i += 1) {
        const r = sAny.impactRings[i]!;
        r.active = true;
        r.bright = true;
        r.highPriority = true;
        r.x = 100 + i * 10;
        r.y = 320;
        r.elapsedMs = i === 0 ? 0 : i === 17 ? 190 : 40;
        r.lifeMs = i === 0 ? 260 : 200;
        r.spawnSeq = i === 0 ? 100 : i === 17 ? 1 : 50 + i;
      }
      // [R4 P3]: Incoming routine (highPriority=false) ring on an all-live-highPriority pool must drop without evicting any slot
      sAny.impactRingCursor = 0;
      sAny.spawnImpactRing(412, 340, 8, 28, 0xfbbf24, 180, 0.72, true, 0, false);
      expect(
        sAny.impactRings.every((r, idx) => r.active && r.highPriority === true && r.x === 100 + idx * 10),
        'R4-P3: incoming routine ring must NOT evict any live highPriority slot when pool is 100% live highPriority',
      ).toBe(true);
      for (const badCursor of [0, -1, Number.NaN, 1.5]) {
        sAny.impactRingCursor = badCursor;
        expect(() => {
          sAny.spawnImpactRing(380, 340, 12, 48, 0x7dd3fc, 220, 0.9, true, 0, true);
        }, `R3-B#1b/#5.2 all-highPriority full pool cursor=${badCursor}`).not.toThrow();
        if (badCursor === 0) {
          expect(
            sAny.impactRings[0]!.x,
            'R3-B#1b: fresh highPriority slot 0 at baseCursor must NOT be blindly overwritten',
          ).toBe(100);
          expect(
            sAny.impactRings[17]!.x,
            'R3-B#1b: oldest highPriority slot 17 (progress 0.95) is evicted instead',
          ).toBe(380);
        }
        expect(Number.isInteger(sAny.impactRingCursor)).toBe(true);
        expect(sAny.impactRingCursor).toBeGreaterThanOrEqual(0);
        expect(sAny.impactRingCursor).toBeLessThan(sAny.impactRings.length);
      }

      // [R3 Audit Part B #2 (P2)]: Boss p3 charge_interrupt bursts hoist activeCombat scan (<= 3 scans, NOT 18-24 per-particle scans)
      s.resetTransientWorldFxPools();
      s.sim.tick = 980;
      const bossCountSpy = vi.spyOn(sAny, 'countActiveCombatParticles');
      try {
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 980,
            targetId: 9901,
            kind: 'tidebringer-ironspine',
            abilityKind: 'charge_interrupt',
            phase: 'trigger',
            x: 270,
            y: 340,
            value: 1,
            backfireShieldDamage: 100,
          },
        ]);
        expect(
          bossCountSpy.mock.calls.length,
          'R3-B#2: Boss charge_interrupt (10 sparks + 8 backfire shards) scans pool once per burst (<= 3), not once per particle (18+)',
        ).toBeLessThanOrEqual(3);
        expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBeGreaterThanOrEqual(18);
      } finally {
        bossCountSpy.mockRestore();
      }

      // [Deep Audit #1 (P1)]: Cross-team #89M4 T20 Ashencrown P1 cease-fire furnace backfire 6 shards MUST spawn at priority=3
      // under 80-cap priority=2 saturation and reuse hoisted backwashActiveCombat (<= 1 total pool scan, NOT 7)
      s.resetTransientWorldFxPools();
      s.sim.tick = 990;
      for (let i = 0; i < 80; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 2;
        p.x = 123;
        p.y = 400;
        p.elapsedMs = 40 + (i % 20);
        p.lifeMs = 200;
      }
      const furnaceCountSpy = vi.spyOn(sAny, 'countActiveCombatParticles');
      try {
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 990,
            targetId: 9902,
            kind: 'tidebringer-ashencrown',
            abilityKind: 'heat_flare',
            phase: 'trigger',
            counterplayBreak: true,
            x: 270,
            y: 340,
            value: 0,
            backfireShieldDamage: 120,
          },
        ]);
        const furnaceShards = s.particles.filter(
          (p) => p.active && p.kind === 'shard' && p.x === 270 && p.y === 340,
        );
        expect(
          furnaceShards.length,
          'Deep-Audit P1-a: T20 Ashencrown P1 cease-fire furnace backfire commits all 6/6 shards at 80-cap p2 saturation',
        ).toBe(6);
        expect(
          furnaceShards.every((p) => p.priority === 3),
          'Deep-Audit P1-a: furnace backfire shards are tagged priority=3',
        ).toBe(true);
        expect(
          s.particles.filter((p) => p.active && p.kind !== 'steam').length,
          'Deep-Audit P1-a: total active combat particles stays strictly <= 80',
        ).toBeLessThanOrEqual(80);
        expect(
          furnaceCountSpy.mock.calls.length,
          'Deep-Audit P1-a: furnace backfire reuses hoisted backwashActiveCombat (<= 1 scan total, not 7)',
        ).toBeLessThanOrEqual(1);
      } finally {
        furnaceCountSpy.mockRestore();
      }

      // [Deep Audit #1 (P1)]: Cross-team #89M4 T20 Ashencrown P2/P3 escort-kill tether backlash 6 shards MUST spawn at priority=3
      // under 80-cap priority=2 saturation with hoisted countActiveCombatParticles (<= 1 scan, NOT 6)
      s.resetTransientWorldFxPools();
      s.sim.tick = 995;
      for (let i = 0; i < 80; i += 1) {
        const p = s.particles[i]!;
        p.active = true;
        p.kind = 'spark';
        p.priority = 2;
        p.x = 123;
        p.y = 400;
        p.elapsedMs = 40 + (i % 20);
        p.lifeMs = 200;
      }
      const prevAshers = s.sim.ashers;
      const bossEscortTarget = {
        id: 9903,
        isBoss: true,
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        archetype: 'warden',
        formIndex: 2,
        hp: 900,
        maxHp: 1000,
        shield: 100,
        maxShield: 200,
        x: 270,
        y: 300,
        radius: 46,
        enteringTicks: 0,
        phaseTransitionTicks: 0,
        shieldTetherReduction: 0,
      };
      (s.sim as unknown as { ashers: unknown[] }).ashers = [bossEscortTarget];
      const sInternals = s as unknown as {
        preStepAsherById: {
          set: (id: number, snap: { hp: number; shield: number; y: number }) => void;
          clear: () => void;
        };
        applyAshencrownEscortBacklashFx: (
          bossId: number,
          events: readonly unknown[],
          bossFxFi: number,
          hasBossPhaseChangeInBatch: boolean,
        ) => void;
      };
      sInternals.preStepAsherById.set(9903, { hp: 1000, shield: 200, y: 300 });
      const backlashCountSpy = vi.spyOn(sAny, 'countActiveCombatParticles');
      try {
        sInternals.applyAshencrownEscortBacklashFx(9903, [], 1, false);
        const backlashShards = s.particles.filter(
          (p) => p.active && p.kind === 'shard' && p.x === 270 && p.y === 300,
        );
        expect(
          backlashShards.length,
          'Deep-Audit P1-b: T20 Ashencrown escort-kill tether backlash commits all 6/6 shards at 80-cap p2 saturation',
        ).toBe(6);
        expect(
          backlashShards.every((p) => p.priority === 3),
          'Deep-Audit P1-b: escort-kill backlash shards are tagged priority=3',
        ).toBe(true);
        expect(
          s.particles.filter((p) => p.active && p.kind !== 'steam').length,
          'Deep-Audit P1-b: total active combat particles stays strictly <= 80',
        ).toBeLessThanOrEqual(80);
        expect(
          backlashCountSpy.mock.calls.length,
          'Deep-Audit P1-b: escort-kill backlash hoists countActiveCombatParticles (<= 1 scan, not 6)',
        ).toBeLessThanOrEqual(1);
      } finally {
        backlashCountSpy.mockRestore();
        sInternals.preStepAsherById.clear();
        (s.sim as unknown as { ashers: unknown }).ashers = prevAshers;
      }
    } finally {
      s.events.emit('shutdown');
    }
  });
});
