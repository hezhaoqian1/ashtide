import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import type { Asher, Projectile, SimEvent } from '../src/sim/types.ts';

interface RecordedTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

interface RecordedCanvas2DDraw {
  kind: 'fillPath' | 'strokePath' | 'fillRect' | 'strokeRect' | 'fillCircle' | 'strokeCircle';
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
  color: number;
  alpha: number;
  lineWidth: number;
}

class Canvas2DLayerRecordingMockGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  lineColor = 0xffffff;
  lineAlpha = 1;
  lineWidth = 1;
  depth = 0;
  draws: RecordedCanvas2DDraw[] = [];
  private pathXs: number[] = [];
  private pathYs: number[] = [];

  clear(): this {
    this.draws.length = 0;
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    const minX = Math.min(x, x + w);
    const maxX = Math.max(x, x + w);
    const minY = Math.min(y, y + h);
    const maxY = Math.max(y, y + h);
    this.draws.push({
      kind: 'fillRect',
      minX,
      maxX,
      minY,
      maxY,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
    });
    return this;
  }
  strokeRect(x: number, y: number, w: number, h: number): this {
    const minX = Math.min(x, x + w);
    const maxX = Math.max(x, x + w);
    const minY = Math.min(y, y + h);
    const maxY = Math.max(y, y + h);
    this.draws.push({
      kind: 'strokeRect',
      minX,
      maxX,
      minY,
      maxY,
      cx: (minX + maxX) * 0.5,
      cy: (minY + maxY) * 0.5,
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
    });
    return this;
  }
  fillCircle(x: number, y: number, r: number): this {
    this.draws.push({
      kind: 'fillCircle',
      minX: x - r,
      maxX: x + r,
      minY: y - r,
      maxY: y + r,
      cx: x,
      cy: y,
      color: this.fillColor,
      alpha: this.fillAlpha,
      lineWidth: 0,
    });
    return this;
  }
  strokeCircle(x: number, y: number, r: number): this {
    this.draws.push({
      kind: 'strokeCircle',
      minX: x - r,
      maxX: x + r,
      minY: y - r,
      maxY: y + r,
      cx: x,
      cy: y,
      color: this.lineColor,
      alpha: this.lineAlpha,
      lineWidth: this.lineWidth,
    });
    return this;
  }
  beginPath(): this {
    this.pathXs.length = 0;
    this.pathYs.length = 0;
    return this;
  }
  moveTo(x: number, y: number): this {
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.pathXs.push(x);
    this.pathYs.push(y);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    if (this.pathXs.length > 0) {
      const minX = Math.min(...this.pathXs);
      const maxX = Math.max(...this.pathXs);
      const minY = Math.min(...this.pathYs);
      const maxY = Math.max(...this.pathYs);
      this.draws.push({
        kind: 'fillPath',
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        color: this.fillColor,
        alpha: this.fillAlpha,
        lineWidth: 0,
      });
    }
    return this;
  }
  strokePath(): this {
    if (this.pathXs.length > 0) {
      const minX = Math.min(...this.pathXs);
      const maxX = Math.max(...this.pathXs);
      const minY = Math.min(...this.pathYs);
      const maxY = Math.max(...this.pathYs);
      this.draws.push({
        kind: 'strokePath',
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) * 0.5,
        cy: (minY + maxY) * 0.5,
        color: this.lineColor,
        alpha: this.lineAlpha,
        lineWidth: this.lineWidth,
      });
    }
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
}

class LayerRecordingMockGraphics {
  fillColor = 0xffffff;
  fillAlpha = 1;
  triangles: RecordedTri[] = [];
  strokePathCount = 0;
  depth = 0;

  clear(): this {
    this.triangles.length = 0;
    this.strokePathCount = 0;
    return this;
  }
  setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  setScrollFactor(): this {
    return this;
  }
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(x: number, y: number, w: number, h: number): this {
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  strokeRect(): this {
    return this;
  }
  fillCircle(): this {
    return this;
  }
  strokeCircle(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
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
    return this;
  }
  strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  generateTexture(): this {
    return this;
  }
  destroy(): void {}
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
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
    public depth = 0;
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
    public setVisible(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubGraphics {
    public depth = 0;
    public scrollFactorX = 1;
    public scrollFactorY = 1;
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
    public strokeRect(): this {
      return this;
    }
    public fillTriangle(): this {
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
    public strokePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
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

import { AshtideScene, drawPrecomputedRingFast } from '../src/game/AshtideScene.ts';

interface MutableSceneParticle {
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
  priority: CombatParticlePriority;
  clipToHighway?: boolean;
}

interface SceneInternals {
  sim: {
    phase: string;
    tick: number;
    hp: number;
    ashers: Asher[];
    projectiles: Projectile[];
    burnZones: unknown[];
    world: {
      roadLeft: number;
      roadRight: number;
      defenseLineY: number;
    };
    turret: {
      x: number;
      y: number;
      aimAngle: number;
      recoil: number;
      heat: number;
      overheated: boolean;
      inRedlineZone: boolean;
      spec: { maxHeat: number };
    };
  };
  accessibility: {
    shakeEnabled: boolean;
    shakeIntensity: number;
    flashEnabled: boolean;
    flashIntensity: number;
  };
  worldGfx: LayerRecordingMockGraphics | Canvas2DLayerRecordingMockGraphics;
  fxGfx: LayerRecordingMockGraphics | Canvas2DLayerRecordingMockGraphics;
  reticleGfx: LayerRecordingMockGraphics | Canvas2DLayerRecordingMockGraphics;
  hudGfx: LayerRecordingMockGraphics | Canvas2DLayerRecordingMockGraphics;
  overheatReticleLabel: { depth: number };
  damageNumberRenderer: {
    baseGfx: { depth: number };
    critGfx: { depth: number };
    mainTexts: Array<{ obj: { depth: number } }>;
    critBadges: Array<{ obj: { depth: number } }>;
  };
  particles: MutableSceneParticle[];
  particleCursor: number;
  lastSpawnActivatedNewCombatSlot: boolean;
  lastSpawnCombatCountDelta: number;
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
  }>;
  impactRingCursor: number;
  blastBands: Array<{
    active: boolean;
    leftX: number;
    rightX: number;
    startY: number;
    endY: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  chainSweeps: Array<{ active: boolean }>;
  bossDeathFx: { reset: () => void };
  barrageBoltPool: Array<{
    active: boolean;
    sx: number;
    sy: number;
    tx: number;
    ty: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  hordeSpecialFx: {
    reset: () => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a11y: {
        shakeEnabled: boolean;
        shakeIntensity: number;
        flashEnabled: boolean;
        flashIntensity: number;
      },
      variant?: 'acid' | 'heat',
    ) => void;
    update: (dtMs: number) => void;
  };
  muzzleFlash: { remainingMs: number };
  aimX: number;
  aimY: number;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (renderAlpha?: number) => void;
  countActiveCombatParticles: () => number;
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
    priority?: CombatParticlePriority,
    knownActiveCombatCount?: number,
  ) => boolean;
  emitOverheatSteamBurst: () => void;
  emitHitSparks: (
    x: number,
    y: number,
    angle: number,
    isCrit: boolean,
    flashVisible: boolean,
    isRedline?: boolean,
    isLawCounter?: boolean,
    maxCount?: number,
    knownActiveCombatCount?: number,
  ) => number;
  emitAshCollapsePlume: (cluster: KillClusterOutput, flashVisible: boolean) => void;
  dispatchKillClusters: (
    clusters: readonly KillClusterOutput[],
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
    knownActiveCombatCount?: number,
  ) => number;
  spawnImpactRing: (
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha?: number,
    bright?: boolean,
    highPriority?: boolean,
  ) => void;
  spawnBlastBand: (
    leftX: number,
    rightX: number,
    startY: number,
    endY: number,
    lifeMs: number,
  ) => void;
  spawnBarrageBoltFx: (sx: number, sy: number, ex: number, ey: number) => void;
}

function createSceneHarness() {
  const scene = new AshtideScene();
  const worldGfx = new LayerRecordingMockGraphics();
  const fxGfx = new LayerRecordingMockGraphics();
  const reticleGfx = new LayerRecordingMockGraphics();
  const hudGfx = new LayerRecordingMockGraphics();
  scene.create();
  const s = scene as unknown as SceneInternals;
  const createdDepths = {
    worldGfx: s.worldGfx.depth,
    fxGfx: s.fxGfx.depth,
    damageBaseGfx: s.damageNumberRenderer.baseGfx.depth,
    damageNormalText: s.damageNumberRenderer.mainTexts[0]!.obj.depth,
    damageCritGfx: s.damageNumberRenderer.critGfx.depth,
    damageCritText: s.damageNumberRenderer.critBadges[0]!.obj.depth,
    reticleGfx: s.reticleGfx.depth,
    hudGfx: s.hudGfx.depth,
    overheatReticleLabel: s.overheatReticleLabel.depth,
  };
  const reticleScrollFactor = {
    x: (s.reticleGfx as unknown as { scrollFactorX: number }).scrollFactorX,
    y: (s.reticleGfx as unknown as { scrollFactorY: number }).scrollFactorY,
  };
  const hudScrollFactor = {
    x: (s.hudGfx as unknown as { scrollFactorX: number }).scrollFactorX,
    y: (s.hudGfx as unknown as { scrollFactorY: number }).scrollFactorY,
  };
  worldGfx.setDepth(createdDepths.worldGfx);
  fxGfx.setDepth(createdDepths.fxGfx);
  reticleGfx.setDepth(createdDepths.reticleGfx);
  hudGfx.setDepth(createdDepths.hudGfx);
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.reticleGfx = reticleGfx;
  s.hudGfx = hudGfx;
  return {
    scene,
    s,
    worldGfx,
    fxGfx,
    reticleGfx,
    hudGfx,
    createdDepths,
    reticleScrollFactor,
    hudScrollFactor,
  };
}

function makeAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-husk',
    name: '灰壳兵',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 20,
    radius: 14,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 60,
    contactDamage: 5,
    reward: 5,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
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

describe('AshtideScene VFX budget enforcement & strict fxGfx layering', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
      },
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('caps same-tick multi-target hit sparks <= 16 and keeps active combat particles strictly <= 80 across sustained AoE bursts', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    for (const p of s.particles) {
      p.active = false;
    }

    const targets: Asher[] = [];
    for (let i = 0; i < 24; i += 1) {
      targets.push(makeAsher(1000 + i, 120 + (i % 6) * 60, 260 + Math.floor(i / 6) * 45));
    }
    s.sim.ashers = targets;

    // Single tick with 24 simultaneous hits (mix of normal + crit)
    const burstEvents: SimEvent[] = targets.map((t, i) => ({
      type: 'hit',
      tick: 50,
      targetId: t.id,
      damage: 18,
      hpDamage: 18,
      shieldDamage: 0,
      armorMitigated: 0,
      isCrit: i % 5 === 0,
      hardness: 0.2,
      flashMs: 80,
      x: t.x,
      y: t.y,
      angle: -Math.PI / 2,
      piercedCount: i,
    }));

    s.consumeSimEvents(burstEvents);

    const activeSparksTick1 = s.particles.filter((p) => p.active && p.kind === 'spark').length;
    const activeCombatTick1 = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
    expect(activeSparksTick1).toBeGreaterThan(0);
    expect(activeSparksTick1).toBeLessThanOrEqual(MAX_HIT_SPARKS_PER_TICK);
    expect(activeCombatTick1).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);

    // Sustain 10 consecutive ticks of 24 hits + 6 kills without advancing particle lifetimes -> must never exceed 80
    for (let tickOffset = 1; tickOffset <= 10; tickOffset += 1) {
      const tick = 50 + tickOffset;
      const events: SimEvent[] = [];
      for (let i = 0; i < 24; i += 1) {
        const t = targets[i]!;
        events.push({
          type: 'hit',
          tick,
          targetId: t.id,
          damage: 14,
          hpDamage: 14,
          shieldDamage: 0,
          armorMitigated: 0,
          isCrit: i % 4 === 0,
          hardness: 0.2,
          flashMs: 80,
          x: t.x,
          y: t.y,
          angle: -Math.PI / 2,
          piercedCount: 0,
        });
      }
      for (let k = 0; k < 6; k += 1) {
        const t = targets[k]!;
        events.push({
          type: 'kill',
          tick,
          targetId: t.id,
          x: t.x,
          y: t.y,
          radius: t.radius,
          kind: t.kind,
          isBoss: false,
          isSplit: false,
          reward: 5,
          overkillDamage: 4,
          angle: -Math.PI / 2,
          isCrit: k === 0,
        });
      }
      s.consumeSimEvents(events);

      const activeCombatNow = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
      expect(
        activeCombatNow,
        `active combat particles on sustained tick ${tick} must stay <= ${COMBAT_PARTICLE_HARD_CAP}`,
      ).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);
    }
  });

  it('keeps priority-3 barrier deflect & overheat steam exempt at 80 normal sparks and immune to eviction by subsequent hits', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // Pre-fill exactly 80 priority-1 normal sparks
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      if (i < COMBAT_PARTICLE_HARD_CAP) {
        p.active = true;
        p.kind = 'spark';
        p.priority = 1;
        p.x = 270;
        p.y = 360;
        p.vx = 120;
        p.vy = -80;
        p.size = 3;
        p.color = 0xffb347;
        p.alpha = 1;
        p.elapsedMs = 40;
        p.lifeMs = 240;
      } else {
        p.active = false;
        p.priority = 1;
      }
    }

    const attacker = makeAsher(8801, 270, 420, {
      kind: 'tidebringer-ironspine',
      isBoss: true,
      radius: 44,
    });
    s.sim.ashers = [attacker];

    // Emit priority-3 barrier deflect (damage: 0 boss melee) + overheat steam burst while 80 p1 sparks are active
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 90,
        targetId: attacker.id,
        damage: 0,
        remainingHp: s.sim.hp,
        sourceX: 270,
        sourceY: s.sim.world.defenseLineY,
        attackKind: 'melee',
      },
    ]);
    s.emitOverheatSteamBurst();

    const p3CombatBefore = s.particles.filter(
      (p) => p.active && p.kind !== 'steam' && p.priority === 3,
    );
    const activeCombatAfterP3 = s.particles.filter((p) => p.active && p.kind !== 'steam').length;
    const steamBefore = s.particles.filter((p) => p.active && p.kind === 'steam');
    // Boss melee (10) + barrier deflect (6) = 16 priority-3 sparks evicting priority-1 slots (total combat stays strictly <= 80),
    // while 22 overheat steam puffs use exempt reserve slots
    expect(p3CombatBefore.length).toBeGreaterThanOrEqual(16);
    expect(activeCombatAfterP3).toBeLessThanOrEqual(COMBAT_PARTICLE_HARD_CAP);
    expect(steamBefore.length).toBe(22);

    const p3SlotsBefore = new Set(p3CombatBefore);
    const steamSlotsBefore = new Set(steamBefore);

    // Flood 25 subsequent normal & crit hits -> must NEVER evict any priority-3 combat spark or steam puff
    const floodHits: SimEvent[] = Array.from({ length: 25 }, (_, i) => ({
      type: 'hit',
      tick: 91,
      targetId: attacker.id,
      damage: 20,
      hpDamage: 20,
      shieldDamage: 0,
      armorMitigated: 0,
      isCrit: i % 2 === 0,
      hardness: 0.3,
      flashMs: 80,
      x: 270,
      y: 360,
      angle: -Math.PI / 2,
      piercedCount: 0,
    }));
    s.consumeSimEvents(floodHits);

    for (const slot of p3SlotsBefore) {
      expect(slot.active).toBe(true);
      expect(slot.priority).toBe(3);
    }
    for (const slot of steamSlotsBefore) {
      expect(slot.active).toBe(true);
      expect(slot.kind).toBe('steam');
    }
  });

  it('slims spark length and width under congestion (>= 64 sparks) without changing color or alpha', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const p of s.particles) p.active = false;
    s.aimX = 270;
    s.aimY = 760;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    const configureProbeSpark = (slot: MutableSceneParticle): void => {
      slot.active = true;
      slot.kind = 'spark';
      slot.priority = 1;
      slot.x = 270;
      slot.y = 320;
      slot.vx = 100;
      slot.vy = 0;
      slot.size = 5;
      slot.color = 0xffb347;
      slot.alpha = 1;
      slot.elapsedMs = 0;
      slot.lifeMs = 240;
      slot.clipToHighway = true;
    };

    const measureProbeQuad = () => {
      fxGfx.clear();
      s.renderWorld(1);
      const tris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 245 && cx <= 275 && Math.abs(cy - 320) <= 6;
      });
      expect(tris.length).toBe(2);
      const xs = tris.flatMap((t) => [t.x0, t.x1, t.x2]);
      const ys = tris.flatMap((t) => [t.y0, t.y1, t.y2]);
      return {
        length: Math.max(...xs) - Math.min(...xs),
        width: Math.max(...ys) - Math.min(...ys),
        color: tris[0]!.color,
        alpha: tris[0]!.alpha,
      };
    };

    // Sparse: 1 active spark -> length = 5 * 2.4 = 12, width = 2.0
    configureProbeSpark(s.particles[0]!);
    const sparse = measureProbeQuad();
    expect(sparse.length).toBeCloseTo(12, 3);
    expect(sparse.width).toBeCloseTo(2, 3);

    // Congested: 68 active sparks (>= 64) elsewhere on the highway -> length = 12 * 0.62, width = 1.5, same color & alpha
    for (let i = 1; i < 68; i += 1) {
      const p = s.particles[i]!;
      p.active = true;
      p.kind = 'spark';
      p.priority = 1;
      p.x = 120 + (i % 5) * 20;
      p.y = 520 + Math.floor(i / 5) * 4;
      p.vx = 0;
      p.vy = -100;
      p.size = 3;
      p.color = 0xfde047;
      p.alpha = 1;
      p.elapsedMs = 0;
      p.lifeMs = 240;
      p.clipToHighway = true;
    }
    const congested = measureProbeQuad();
    expect(congested.length).toBeCloseTo(12 * 0.62, 3);
    expect(congested.width).toBeCloseTo(1.5, 3);
    expect(congested.color).toBe(sparse.color);
    expect(congested.alpha).toBeCloseTo(sparse.alpha, 6);
  });

  it('orders fxGfx strictly (impactRings < projectiles < sparks/shards < acid & barrage) and isolates reticle onto world-space reticleGfx above damage popups (depth 39.5 < hudGfx 40)', () => {
    const { s, fxGfx, reticleGfx, createdDepths, reticleScrollFactor, hudScrollFactor } =
      createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    for (const p of s.particles) p.active = false;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // Place each visual element in a non-overlapping vertical/horizontal band on the highway
    // so every recorded fxGfx / reticleGfx triangle maps unambiguously to its exact layer:
    // Layer 2: impactRing centered at (150, 260)
    s.spawnImpactRing(150, 260, 12, 24, 0xfbbf24, 240, 0.85, true);

    // Layer 3: player rapid_stream projectile at (230, 360)
    const proj: Projectile = {
      id: 9001,
      x: 230,
      y: 360,
      prevX: 230,
      prevY: 375,
      vx: 0,
      vy: -900,
      radius: 4,
      damage: 14,
      baseDamage: 14,
      isCrit: false,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 30,
      hitIds: [],
      weaponId: 'vulcan',
      delivery: 'rapid_stream',
    };
    s.sim.projectiles = [proj];

    // Layer 4: player spark at (330, 360) and shard at (360, 360)
    const sparkSlot = s.particles[0]!;
    sparkSlot.active = true;
    sparkSlot.kind = 'spark';
    sparkSlot.priority = 1;
    sparkSlot.x = 330;
    sparkSlot.y = 360;
    sparkSlot.vx = 140;
    sparkSlot.vy = -40;
    sparkSlot.size = 4;
    sparkSlot.color = 0xffb347;
    sparkSlot.alpha = 1;
    sparkSlot.elapsedMs = 0;
    sparkSlot.lifeMs = 240;
    sparkSlot.clipToHighway = true;

    const shardSlot = s.particles[1]!;
    shardSlot.active = true;
    shardSlot.kind = 'shard';
    shardSlot.priority = 1;
    shardSlot.x = 360;
    shardSlot.y = 360;
    shardSlot.vx = 60;
    shardSlot.vy = 60;
    shardSlot.size = 6;
    shardSlot.color = 0x9ca3af;
    shardSlot.alpha = 1;
    shardSlot.elapsedMs = 0;
    shardSlot.lifeMs = 240;
    shardSlot.rotation = 0.4;
    shardSlot.clipToHighway = true;

    // Layer 5a: enemy acid bolt (hordeSpecialFx) traveling near x = 420, y = 460
    s.hordeSpecialFx.triggerSpitterAttack(420, 420, 420, 560, s.accessibility, 'acid');
    s.hordeSpecialFx.update(80);

    // Layer 5b: Boss barrage bolt traveling near x = 150, y = 520
    s.spawnBarrageBoltFx(150, 460, 150, 620);
    s.barrageBoltPool[0]!.elapsedMs = 70;

    // Dedicated reticle layer (depth 39.5): Reticle positioned at (270, 660)
    s.aimX = 270;
    s.aimY = 660;

    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);

    const indicesInBox = (
      gfx: LayerRecordingMockGraphics,
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
    ): number[] => {
      const out: number[] = [];
      for (let i = 0; i < gfx.triangles.length; i += 1) {
        const t = gfx.triangles[i]!;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) {
          out.push(i);
        }
      }
      return out;
    };

    const ringIndices = indicesInBox(fxGfx, 110, 190, 220, 300);
    const projIndices = indicesInBox(fxGfx, 215, 245, 330, 395);
    const particleIndices = indicesInBox(fxGfx, 305, 385, 335, 385);
    const acidBoltIndices = indicesInBox(fxGfx, 395, 445, 405, 580);
    const barrageIndices = indicesInBox(fxGfx, 120, 180, 445, 640);
    const fxReticleIndices = indicesInBox(fxGfx, 245, 295, 635, 685);
    const reticleIndices = indicesInBox(reticleGfx, 245, 295, 635, 685);

    expect(ringIndices.length, 'impactRing triangles rendered on fxGfx').toBeGreaterThan(0);
    expect(projIndices.length, 'player projectile triangles rendered on fxGfx').toBeGreaterThan(0);
    expect(particleIndices.length, 'player spark & shard triangles rendered on fxGfx').toBeGreaterThanOrEqual(4);
    expect(acidBoltIndices.length, 'enemy acid bolt triangles rendered on fxGfx').toBeGreaterThan(0);
    expect(barrageIndices.length, 'Boss barrage bolt triangles rendered on fxGfx').toBeGreaterThan(0);
    expect(fxReticleIndices, 'zero reticle triangles leaked onto fxGfx').toHaveLength(0);
    expect(reticleIndices.length, 'reticle triangles rendered on dedicated reticleGfx').toBeGreaterThan(0);

    const maxIdx = (arr: readonly number[]) => Math.max(...arr);
    const minIdx = (arr: readonly number[]) => Math.min(...arr);

    // Within fxGfx: Layer 2 (impactRings) < Layer 3 (player projectiles)
    expect(maxIdx(ringIndices)).toBeLessThan(minIdx(projIndices));
    // Layer 3 (player projectiles) < Layer 4 (player sparks & shards)
    expect(maxIdx(projIndices)).toBeLessThan(minIdx(particleIndices));
    // Layer 4 (player sparks & shards) < Layer 5 (enemy acid bolt & Boss barrage bolts)
    expect(maxIdx(particleIndices)).toBeLessThan(minIdx(acidBoltIndices));
    expect(maxIdx(particleIndices)).toBeLessThan(minIdx(barrageIndices));
    // WebGL fast-path compliance: zero strokePath() calls on fxGfx & reticleGfx
    expect(fxGfx.strokePathCount).toBe(0);
    expect(reticleGfx.strokePathCount).toBe(0);

    // Strict scene depth Z-order (ART.md §2.2: DamagePopups < Reticle < BattleHUD):
    // fxGfx (20) < damageNumberRenderer baseGfx (36) < normal text (37) < critGfx (38) < crit text (39) < reticleGfx (39.5) < hudGfx (40) < overheatReticleLabel (47)
    expect(createdDepths.fxGfx).toBe(20);
    expect(createdDepths.damageBaseGfx).toBe(36);
    expect(createdDepths.damageNormalText).toBe(37);
    expect(createdDepths.damageCritGfx).toBe(38);
    expect(createdDepths.damageCritText).toBe(39);
    expect(createdDepths.reticleGfx).toBe(39.5);
    expect(createdDepths.hudGfx).toBe(40);
    expect(createdDepths.overheatReticleLabel).toBe(47);
    expect(createdDepths.fxGfx).toBeLessThan(createdDepths.damageBaseGfx);
    expect(createdDepths.damageBaseGfx).toBeLessThan(createdDepths.damageCritGfx);
    expect(createdDepths.damageCritGfx).toBeLessThan(createdDepths.damageCritText);
    expect(createdDepths.damageCritText).toBeLessThan(createdDepths.reticleGfx);
    expect(createdDepths.reticleGfx).toBeLessThan(createdDepths.hudGfx);
    expect(createdDepths.hudGfx).toBeLessThan(createdDepths.overheatReticleLabel);

    // reticleGfx stays world-space (scrollFactor 1,1 — shakes 1:1 with world/damage popups, unlike hudGfx 0,0)
    expect(reticleScrollFactor).toEqual({ x: 1, y: 1 });
    expect(hudScrollFactor).toEqual({ x: 0, y: 0 });
  });

  it('preserves high-priority sweep cluster shards (hasCrit / isBoss) and tapers mortar_detonate sparks under congestion', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      if (i < COMBAT_PARTICLE_HARD_CAP) {
        p.active = true;
        p.kind = 'spark';
        p.priority = 1;
        p.x = 200;
        p.y = 300;
        p.vx = 40;
        p.vy = -40;
        p.size = 3;
        p.color = 0xffb347;
        p.alpha = 1;
        p.elapsedMs = i;
        p.lifeMs = 200;
      } else {
        p.active = false;
        p.priority = 1;
      }
    }

    // 1. Boss 'sweep' cluster under congestion (>= 80): must emit 6 priority-3 particles and stay <= 80 combat
    s.emitAshCollapsePlume(
      {
        x: 270,
        y: 340,
        spanRadius: 40,
        ringRadius: 48,
        ringAlpha: 0.72,
        ringCount: 1,
        shakePower: 1,
        angle: -Math.PI / 2,
        count: 3,
        hasCrit: false,
        isBoss: true,
        tier: 'sweep',
        particleBudget: 12,
        chainPointCount: 3,
        chainPointsX: [250, 270, 290],
        chainPointsY: [330, 340, 350],
        calloutText: null,
        colorHex: 0xfbbf24,
      },
      true,
    );
    const bossSweepP3 = s.particles.filter((p) => p.active && p.kind !== 'steam' && p.priority === 3);
    expect(bossSweepP3.length).toBe(6);
    expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBeLessThanOrEqual(
      COMBAT_PARTICLE_HARD_CAP,
    );

    // 2. Crit 'sweep' cluster under congestion: must emit 6 priority-2 particles
    s.emitAshCollapsePlume(
      {
        x: 270,
        y: 360,
        spanRadius: 36,
        ringRadius: 44,
        ringAlpha: 0.68,
        ringCount: 1,
        shakePower: 1,
        angle: -Math.PI / 2,
        count: 2,
        hasCrit: true,
        isBoss: false,
        tier: 'sweep',
        particleBudget: 10,
        chainPointCount: 2,
        chainPointsX: [260, 280],
        chainPointsY: [355, 365],
        calloutText: null,
        colorHex: 0xfbbf24,
      },
      true,
    );
    const critSweepP2 = s.particles.filter((p) => p.active && p.kind !== 'steam' && p.priority === 2);
    expect(critSweepP2.length).toBe(6);

    // 3. mortar_detonate tapers from 12 (sparse) -> 6 (congested >= 80) while obeying <= 80 hard cap
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = i < COMBAT_PARTICLE_HARD_CAP;
      p.kind = 'spark';
      p.priority = 1;
      p.elapsedMs = i;
      p.lifeMs = 200;
    }
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 120,
        x: 270,
        y: 350,
        radius: 68,
        damage: 45,
        hitCount: 3,
        burnDurationTicks: 120,
      },
    ]);
    const mortarP2 = s.particles.filter((p) => p.active && p.kind === 'spark' && p.priority === 2);
    expect(mortarP2.length).toBe(6);
    expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBeLessThanOrEqual(
      COMBAT_PARTICLE_HARD_CAP,
    );
  });

  it('does not burn sparkBurstsThisTick or remainingHitSparkBudget when priority-2 hit sparks fail to allocate into an all-priority-3 pool', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    const target = makeAsher(9901, 270, 340);
    s.sim.ashers = [target];

    // Fill 80 combat slots with priority-3, leaving slot 0..79 immune to priority-2 hits
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = i < COMBAT_PARTICLE_HARD_CAP;
      p.kind = 'spark';
      p.priority = 3;
      p.x = 270;
      p.y = 340;
      p.vx = 0;
      p.vy = -50;
      p.size = 3;
      p.color = 0xfde047;
      p.alpha = 1;
      p.elapsedMs = 10;
      p.lifeMs = 300;
    }

    // 4 crit hits blocked by priority-3 pool, then verify zero p2 leaked and budget stays intact
    const blockedCritHits: SimEvent[] = Array.from({ length: 4 }, () => ({
      type: 'hit',
      tick: 150,
      targetId: target.id,
      damage: 25,
      hpDamage: 25,
      shieldDamage: 0,
      armorMitigated: 0,
      isCrit: true,
      hardness: 0.2,
      flashMs: 80,
      x: target.x,
      y: target.y,
      angle: -Math.PI / 2,
      piercedCount: 0,
    }));
    s.consumeSimEvents(blockedCritHits);
    expect(s.particles.filter((p) => p.active && p.priority === 2).length).toBe(0);
    expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBe(
      COMBAT_PARTICLE_HARD_CAP,
    );

    // Spy-verified P1-2 check: when the 1st redline hit fails to emit any sparks (emitted === 0)
    // and only emits a redline impact ring, the 2nd hit on the SAME tick must STILL receive
    // burstIdx = 0 (full 6 sparks, NOT tapered to 3) and full remainingHitSparkBudget!
    for (const p of s.particles) {
      p.active = false;
      p.priority = 1;
    }
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.82;
    s.sim.turret.inRedlineZone = true;
    const sceneAny = s as unknown as {
      emitHitSparks: (
        x: number,
        y: number,
        angle: number,
        isCrit: boolean,
        flashVisible: boolean,
        isRedline?: boolean,
        isLawCounter?: boolean,
        maxCount?: number,
        knownActiveCombatCount?: number,
      ) => number;
    };
    const origEmitHitSparks = sceneAny.emitHitSparks.bind(sceneAny);
    let callCount = 0;
    const requestedCounts: number[] = [];
    vi.spyOn(sceneAny, 'emitHitSparks').mockImplementation(
      (x, y, angle, isCrit, flashVis, isRedline, isLawCounter, maxCount, knownActive) => {
        callCount += 1;
        requestedCounts.push(maxCount ?? -1);
        if (callCount === 1) {
          return 0; // simulate 0 allocated sparks on first hit
        }
        return origEmitHitSparks(
          x,
          y,
          angle,
          isCrit,
          flashVis,
          isRedline,
          isLawCounter,
          maxCount,
          knownActive,
        );
      },
    );
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 151,
        targetId: target.id,
        damage: 25,
        hpDamage: 25,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'hit',
        tick: 151,
        targetId: target.id,
        damage: 25,
        hpDamage: 25,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    // Both hits received full burstIdx=0 redline base count (10 sparks), NOT tapered 5 or capped to remaining 6!
    expect(requestedCounts).toEqual([10, 10]);
    expect(s.particles.filter((p) => p.active && p.kind === 'spark').length).toBe(10);
  });

  it('rejects non-positive/NaN lifeMs in spawnParticle and clears NaN-corrupted lifetimes in updateVisualEffects (P1-3)', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    for (const p of s.particles) {
      p.active = false;
    }

    for (const badLife of [0, -100, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(s.spawnParticle(270, 360, 10, -10, 3, 0xffb347, badLife, 'spark', false, 1)).toBe(false);
    }
    expect(s.particles.some((p) => p.active)).toBe(false);

    // Synthetically corrupt lifeMs / elapsedMs with NaN -> updateVisualEffects must immediately deactivate them
    const p0 = s.particles[0]!;
    p0.active = true;
    p0.kind = 'spark';
    p0.elapsedMs = 10;
    p0.lifeMs = Number.NaN;

    const p1 = s.particles[1]!;
    p1.active = true;
    p1.kind = 'shard';
    p1.elapsedMs = Number.NaN;
    p1.lifeMs = 200;

    const p2 = s.particles[2]!;
    p2.active = true;
    p2.kind = 'spark';
    p2.elapsedMs = 10;
    p2.lifeMs = 200;

    s.updateVisualEffects(16, 16, 0);
    expect(p0.active).toBe(false);
    expect(p1.active).toBe(false);
    expect(p2.active).toBe(true);
  });

  it('preserves real unmocked burstIdx=0 crit budget at 80 priority-2 slots, scans countActiveCombatParticles <= 1x per 24-hit tick, and early-breaks rejected burst loops (P1-4, P2-4)', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    const target = makeAsher(9951, 270, 340);
    s.sim.ashers = [target];

    // 1. Real (unmocked!) budget-preservation test: pre-fill 80 priority-2 slots with elapsedMs = 100
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = i < COMBAT_PARTICLE_HARD_CAP;
      p.kind = 'spark';
      p.priority = 2;
      p.x = 200;
      p.y = 300;
      p.vx = 10;
      p.vy = -10;
      p.size = 3;
      p.color = 0x112233;
      p.alpha = 1;
      p.elapsedMs = 100;
      p.lifeMs = 240;
    }

    // Send a priority-1 normal hit followed by a priority-2 crit hit on the same tick WITHOUT mocking emitHitSparks:
    // the normal hit drops cleanly at cap 80 without burning burstIdx=0, so the crit hit receives full burstIdx=0 (2 fresh sparks)
    const countSpy1 = vi.spyOn(s, 'countActiveCombatParticles');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 210,
        targetId: target.id,
        damage: 14,
        hpDamage: 14,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'hit',
        tick: 210,
        targetId: target.id,
        damage: 28,
        hpDamage: 28,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: true,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    const freshlySpawned = s.particles.filter((p) => p.active && p.elapsedMs === 0);
    expect(freshlySpawned.length).toBe(2);
    expect(countSpy1.mock.calls.length).toBeLessThanOrEqual(1);
    countSpy1.mockRestore();

    // 1b. Strengthened real unmocked emitHitSparks() === 0 budget test (P2-3):
    // Fill all 220 slots with 79 priority-2 combat sparks (< 80 hard cap) + 141 priority-3 steam puffs (0 idle slots).
    // Hit 1 (normal P1) gets resolvedSparkCount = 2 > 0, enters REAL unmocked emitHitSparks(), fails with emitted === 0,
    // and MUST NOT burn sparkBurstsThisTick so Hit 2 (crit P2) still gets full burstIdx = 0 (3 fresh sparks, NOT 2)!
    s.sim.turret.heat = 0;
    s.sim.turret.inRedlineZone = false;
    s.sim.turret.overheated = false;
    expect(s.particles.length).toBe(220);
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = true;
      p.x = 200;
      p.y = 300;
      p.vx = 10;
      p.vy = -10;
      p.size = 3;
      p.alpha = 1;
      p.elapsedMs = 100;
      p.lifeMs = 240;
      if (i < 79) {
        p.kind = 'spark';
        p.priority = 2;
        p.color = 0x112233;
      } else {
        p.kind = 'steam';
        p.priority = 3;
        p.color = 0x94a3b8;
      }
    }
    const realEmitSpy = vi.spyOn(s, 'emitHitSparks');
    const fullPoolCountSpy = vi.spyOn(s, 'countActiveCombatParticles');
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 214,
        targetId: target.id,
        damage: 14,
        hpDamage: 14,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: false,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
      {
        type: 'hit',
        tick: 214,
        targetId: target.id,
        damage: 28,
        hpDamage: 28,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: true,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    expect(realEmitSpy.mock.calls.length).toBe(2);
    expect(realEmitSpy.mock.calls[0]?.[7]).toBe(2); // Hit 1 entered real emitHitSparks with resolvedSparkCount > 0
    expect(realEmitSpy.mock.results[0]?.value).toBe(0); // Hit 1 failed to allocate any slot (emitted === 0)
    expect(realEmitSpy.mock.calls[1]?.[7]).toBe(3); // Hit 2 kept full burstIdx = 0 budget (3 sparks, NOT tapered 2)
    expect(realEmitSpy.mock.results[1]?.value).toBe(3);
    const freshFullPool = s.particles.filter((p) => p.active && p.elapsedMs === 0);
    expect(freshFullPool.length).toBe(3);
    expect(freshFullPool.every((p) => p.kind === 'spark' && p.priority === 2)).toBe(true);
    expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBe(79);
    expect(s.particles.filter((p) => p.active && p.kind === 'steam').length).toBe(141);
    expect(fullPoolCountSpy.mock.calls.length).toBeLessThanOrEqual(1);
    realEmitSpy.mockRestore();
    fullPoolCountSpy.mockRestore();

    // 2. Zero O(H*N) repeat scan across 24 hits in one consumeSimEvents (both at cap 80 and sparse)
    const twentyFourHits: SimEvent[] = Array.from({ length: 24 }, (_, i) => ({
      type: 'hit',
      tick: 211,
      targetId: target.id,
      damage: 14,
      hpDamage: 14,
      shieldDamage: 0,
      armorMitigated: 0,
      isCrit: i === 23,
      hardness: 0.2,
      flashMs: 80,
      x: target.x,
      y: target.y,
      angle: -Math.PI / 2,
      piercedCount: i,
    }));

    const capScanSpy = vi.spyOn(s, 'countActiveCombatParticles');
    s.consumeSimEvents(twentyFourHits);
    expect(capScanSpy.mock.calls.length).toBeLessThanOrEqual(1);
    capScanSpy.mockRestore();

    for (const p of s.particles) {
      p.active = false;
    }
    const sparseScanSpy = vi.spyOn(s, 'countActiveCombatParticles');
    s.consumeSimEvents(twentyFourHits);
    expect(sparseScanSpy.mock.calls.length).toBeLessThanOrEqual(1);
    sparseScanSpy.mockRestore();

    // 3. Early-break on rejected spawnParticle in burst loops (80 priority-3 pool rejects priority-2 mortar burst on 1st attempt)
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = i < COMBAT_PARTICLE_HARD_CAP;
      p.kind = 'spark';
      p.priority = 3;
      p.elapsedMs = 10;
      p.lifeMs = 240;
    }
    const spawnSpy = vi.spyOn(s, 'spawnParticle');
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 212,
        x: 270,
        y: 350,
        radius: 68,
        damage: 45,
        hitCount: 3,
        burnDurationTicks: 120,
      },
    ]);
    expect(spawnSpy.mock.calls.length).toBe(1);
    spawnSpy.mockClear();

    // Real unmocked emitHitSparks on 80 priority-3 pool also early-breaks on 1st rejected spawnParticle (instead of looping 2x)
    s.consumeSimEvents([
      {
        type: 'hit',
        tick: 213,
        targetId: target.id,
        damage: 30,
        hpDamage: 30,
        shieldDamage: 0,
        armorMitigated: 0,
        isCrit: true,
        hardness: 0.2,
        flashMs: 80,
        x: target.x,
        y: target.y,
        angle: -Math.PI / 2,
        piercedCount: 0,
      },
    ]);
    expect(spawnSpy.mock.calls.length).toBe(1);
    spawnSpy.mockRestore();
  });

  it('draws high-priority tactical/Boss impactRings in Layer 5 ABOVE blastBands/projectiles/sparks while keeping routine impactRings in Layer 2 (P1-5)', () => {
    const { s, fxGfx, reticleGfx } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    for (const p of s.particles) p.active = false;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    const boss = makeAsher(9501, 270, 320, {
      kind: 'tidebringer-ironspine',
      isBoss: true,
      radius: 44,
    });
    s.sim.ashers = [boss];

    // Verify event-driven semantic classification of highPriority impactRings
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 220,
        x: 150,
        y: 260,
        radius: 40,
        damage: 30,
        hitCount: 1,
        burnDurationTicks: 60,
      },
      {
        type: 'boss_ability',
        tick: 220,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'heat_flare',
        phase: 'trigger',
        x: 390,
        y: 260,
        value: 20,
      },
      {
        type: 'turret_hit',
        tick: 220,
        targetId: boss.id,
        damage: 0,
        remainingHp: s.sim.hp,
        sourceX: 390,
        sourceY: s.sim.world.defenseLineY,
        attackKind: 'melee',
      },
    ]);
    const mortarRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 150) < 1);
    const heatFlareBossRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 390) < 1 && Math.abs(r.y - 260) < 1);
    const heatFlareTurretRing = s.impactRings.find(
      (r) => r.active && Math.abs(r.x - s.sim.turret.x) < 1 && Math.abs(r.y - s.sim.turret.y) < 1,
    );
    const bossMeleeRing = s.impactRings.find(
      (r) => r.active && Math.abs(r.x - 390) < 1 && Math.abs(r.y - s.sim.world.defenseLineY) < 1 && r.endRadius === 74,
    );
    const deflectRing = s.impactRings.find(
      (r) => r.active && Math.abs(r.x - 390) < 1 && Math.abs(r.y - s.sim.world.defenseLineY) < 1 && r.endRadius === 44,
    );
    expect(mortarRing?.highPriority).toBe(false);
    expect(heatFlareBossRing?.highPriority).toBe(true);
    expect(heatFlareTurretRing?.highPriority).toBe(true);
    expect(bossMeleeRing?.highPriority).toBe(true);
    expect(deflectRing?.highPriority).toBe(true);

    // Also verify ranged_barrage defense-line impacts, lunge_surge, shield_tether, charge_interrupt, rule_override, and overheat unlock rings are highPriority=true
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 221,
        targetId: boss.id,
        damage: 10,
        remainingHp: Math.max(1, s.sim.hp - 10),
        sourceX: 270,
        sourceY: s.sim.world.defenseLineY,
        attackKind: 'barrage',
      },
      {
        type: 'boss_ability',
        tick: 221,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'lunge_surge',
        phase: 'trigger',
        x: 220,
        y: 300,
        value: 1,
      },
      {
        type: 'boss_ability',
        tick: 221,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'shield_tether',
        phase: 'trigger',
        x: 260,
        y: 300,
        value: 0,
      },
      {
        type: 'boss_ability',
        tick: 221,
        targetId: boss.id,
        kind: 'tidebringer-ironspine',
        abilityKind: 'charge_interrupt',
        phase: 'trigger',
        x: 300,
        y: 300,
        value: 0,
        backfireShieldDamage: 120,
      },
      {
        type: 'boss_ability',
        tick: 221,
        targetId: boss.id,
        kind: 'tidebringer-ashencrown',
        abilityKind: 'rule_override',
        phase: 'trigger',
        x: 340,
        y: 300,
        value: 3,
      },
      {
        type: 'overheat',
        tick: 221,
        entered: false,
      },
    ]);
    const tacticalActiveRings = s.impactRings.filter((r) => r.active);
    expect(tacticalActiveRings.length).toBeGreaterThanOrEqual(8);
    expect(tacticalActiveRings.every((r) => r.highPriority === true)).toBe(true);

    // Routine single kill ring stays highPriority=false (Layer 2)
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 222,
        targetId: 9599,
        x: 200,
        y: 300,
        radius: 14,
        kind: 'ash-husk',
        isBoss: false,
        isSplit: false,
        reward: 5,
        overkillDamage: 4,
        angle: -Math.PI / 2,
        isCrit: false,
      },
    ]);
    const killActiveRings = s.impactRings.filter((r) => r.active);
    expect(killActiveRings.length).toBeGreaterThan(0);
    expect(killActiveRings.every((r) => r.highPriority === false)).toBe(true);

    // Clear and set up an unambiguous spatial layering probe across Layers 2 -> 6
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const p of s.particles) p.active = false;
    s.sim.ashers = [];

    // Layer 2a: routine low-priority impactRing at (150, 260)
    s.spawnImpactRing(150, 260, 12, 24, 0xff6b2b, 240, 0.85, true, false);
    // Layer 2b: blastBand sweeping around y = 310
    s.spawnBlastBand(100, 440, 300, 330, 340);
    s.blastBands[0]!.elapsedMs = 100;
    // Layer 3: player projectile at (230, 380)
    s.sim.projectiles = [
      {
        id: 9502,
        x: 230,
        y: 380,
        prevX: 230,
        prevY: 395,
        vx: 0,
        vy: -900,
        radius: 4,
        damage: 14,
        baseDamage: 14,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        lifeTicks: 30,
        hitIds: [],
        weaponId: 'vulcan',
        delivery: 'rapid_stream',
      },
    ];
    // Layer 4: player spark at (330, 440)
    const sp = s.particles[0]!;
    sp.active = true;
    sp.kind = 'spark';
    sp.priority = 1;
    sp.x = 330;
    sp.y = 440;
    sp.vx = 120;
    sp.vy = 0;
    sp.size = 4;
    sp.color = 0xffb347;
    sp.alpha = 1;
    sp.elapsedMs = 0;
    sp.lifeMs = 240;
    sp.clipToHighway = true;
    // Layer 5: high-priority Boss/tactical impactRing at (390, 520)
    s.spawnImpactRing(390, 520, 14, 28, 0xf87171, 240, 0.9, true, true);
    // Dedicated reticleGfx (depth 39.5 > fxGfx 20): reticle at (270, 660)
    s.aimX = 270;
    s.aimY = 660;

    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);

    const indicesInBox = (
      gfx: LayerRecordingMockGraphics,
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
    ): number[] => {
      const out: number[] = [];
      for (let i = 0; i < gfx.triangles.length; i += 1) {
        const t = gfx.triangles[i]!;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) {
          out.push(i);
        }
      }
      return out;
    };

    const lowRingIdx = indicesInBox(fxGfx, 110, 190, 220, 295);
    const blastBandIdx = indicesInBox(fxGfx, 100, 440, 296, 345);
    const projIdx = indicesInBox(fxGfx, 215, 245, 355, 410);
    const sparkIdx = indicesInBox(fxGfx, 300, 350, 425, 455);
    const highRingIdx = indicesInBox(fxGfx, 350, 430, 480, 560);
    const reticleOnFxIdx = indicesInBox(fxGfx, 245, 295, 635, 685);
    const reticleIdx = indicesInBox(reticleGfx, 245, 295, 635, 685);

    expect(lowRingIdx.length).toBeGreaterThan(0);
    expect(blastBandIdx.length).toBeGreaterThan(0);
    expect(projIdx.length).toBeGreaterThan(0);
    expect(sparkIdx.length).toBeGreaterThan(0);
    expect(highRingIdx.length).toBeGreaterThan(0);
    expect(reticleOnFxIdx.length).toBe(0);
    expect(reticleIdx.length).toBeGreaterThan(0);

    expect(Math.max(...lowRingIdx)).toBeLessThan(Math.min(...blastBandIdx));
    expect(Math.max(...blastBandIdx)).toBeLessThan(Math.min(...projIdx));
    expect(Math.max(...projIdx)).toBeLessThan(Math.min(...sparkIdx));
    expect(Math.max(...sparkIdx)).toBeLessThan(Math.min(...highRingIdx));
    expect(reticleGfx.depth).toBeGreaterThan(fxGfx.depth);
    expect(fxGfx.strokePathCount).toBe(0);
    expect(reticleGfx.strokePathCount).toBe(0);
  });

  it('exempts priority-3 sparks from congestion slimming and enforces the 4px minimum length floor under Flash-ON and Flash-OFF (P2-1)', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const p of s.particles) p.active = false;
    s.aimX = 270;
    s.aimY = 760;

    // Probe 0: small priority-1 spark (size = 2.2) at (220, 320) -> congested 2.2*2.4*0.62 = 3.2736 MUST clamp to 4px floor
    const smallP1 = s.particles[0]!;
    smallP1.active = true;
    smallP1.kind = 'spark';
    smallP1.priority = 1;
    smallP1.x = 220;
    smallP1.y = 320;
    smallP1.vx = 100;
    smallP1.vy = 0;
    smallP1.size = 2.2;
    smallP1.color = 0xffb347;
    smallP1.alpha = 1;
    smallP1.elapsedMs = 0;
    smallP1.lifeMs = 240;
    smallP1.clipToHighway = true;

    // Probe 1: small priority-3 spark (size = 2.2) at (340, 320) -> exempt from slimming: length = 5.28, width = 2.0
    const p3Spark = s.particles[1]!;
    p3Spark.active = true;
    p3Spark.kind = 'spark';
    p3Spark.priority = 3;
    p3Spark.x = 340;
    p3Spark.y = 320;
    p3Spark.vx = 100;
    p3Spark.vy = 0;
    p3Spark.size = 2.2;
    p3Spark.color = 0x7dd3fc;
    p3Spark.alpha = 1;
    p3Spark.elapsedMs = 0;
    p3Spark.lifeMs = 240;
    p3Spark.clipToHighway = true;

    // Congestion crowd: 68 total active sparks (>= 64)
    for (let i = 2; i < 68; i += 1) {
      const p = s.particles[i]!;
      p.active = true;
      p.kind = 'spark';
      p.priority = 1;
      p.x = 120 + (i % 5) * 20;
      p.y = 520 + Math.floor(i / 5) * 4;
      p.vx = 0;
      p.vy = -100;
      p.size = 3;
      p.color = 0xfde047;
      p.alpha = 1;
      p.elapsedMs = 0;
      p.lifeMs = 240;
      p.clipToHighway = true;
    }

    const measureBox = (minX: number, maxX: number, centerY: number) => {
      const tris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= minX && cx <= maxX && Math.abs(cy - centerY) <= 6;
      });
      expect(tris.length).toBe(2);
      const xs = tris.flatMap((t) => [t.x0, t.x1, t.x2]);
      const ys = tris.flatMap((t) => [t.y0, t.y1, t.y2]);
      return {
        length: Math.max(...xs) - Math.min(...xs),
        width: Math.max(...ys) - Math.min(...ys),
      };
    };

    for (const flashEnabled of [true, false]) {
      s.accessibility = {
        shakeEnabled: true,
        shakeIntensity: 1,
        flashEnabled,
        flashIntensity: flashEnabled ? 1 : 0,
      };
      fxGfx.clear();
      s.renderWorld(1);

      const p1Dims = measureBox(200, 225, 320);
      expect(p1Dims.length).toBeCloseTo(4, 3);
      expect(p1Dims.width).toBeCloseTo(1.5, 3);

      const p3Dims = measureBox(320, 345, 320);
      expect(p3Dims.length).toBeCloseTo(2.2 * 2.4, 3);
      expect(p3Dims.width).toBeCloseTo(2, 3);
    }
  });

  it('maintains Canvas2D (!hasFastTri) layering order and spark slimming parity including 4px floor and priority-3 exemption (P1-5, P2-1, P2-4)', () => {
    const { s } = createSceneHarness();
    const worldCanvas = new Canvas2DLayerRecordingMockGraphics();
    const fxCanvas = new Canvas2DLayerRecordingMockGraphics();
    const reticleCanvas = new Canvas2DLayerRecordingMockGraphics();
    const hudCanvas = new Canvas2DLayerRecordingMockGraphics();
    worldCanvas.setDepth(s.worldGfx.depth);
    fxCanvas.setDepth(s.fxGfx.depth);
    reticleCanvas.setDepth(s.reticleGfx.depth);
    hudCanvas.setDepth(s.hudGfx.depth);
    s.worldGfx = worldCanvas;
    s.fxGfx = fxCanvas;
    s.reticleGfx = reticleCanvas;
    s.hudGfx = hudCanvas;
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    for (const p of s.particles) p.active = false;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // 1. Canvas2D Layering parity: low impactRing < projectile < spark < high impactRing & barrage bolt < reticle
    s.spawnImpactRing(150, 260, 12, 24, 0xfbbf24, 240, 0.85, true, false);
    s.sim.projectiles = [
      {
        id: 9601,
        x: 230,
        y: 360,
        prevX: 230,
        prevY: 375,
        vx: 0,
        vy: -900,
        radius: 4,
        damage: 14,
        baseDamage: 14,
        isCrit: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        lifeTicks: 30,
        hitIds: [],
        weaponId: 'vulcan',
        delivery: 'rapid_stream',
      },
    ];
    const sp = s.particles[0]!;
    sp.active = true;
    sp.kind = 'spark';
    sp.priority = 1;
    sp.x = 330;
    sp.y = 400;
    sp.vx = 100;
    sp.vy = 0;
    sp.size = 5;
    sp.color = 0xffb347;
    sp.alpha = 1;
    sp.elapsedMs = 0;
    sp.lifeMs = 240;
    sp.clipToHighway = true;

    s.spawnImpactRing(390, 480, 14, 28, 0xf87171, 240, 0.9, true, true);
    s.spawnBarrageBoltFx(150, 460, 150, 600);
    s.barrageBoltPool[0]!.elapsedMs = 70;
    s.aimX = 270;
    s.aimY = 660;

    fxCanvas.clear();
    reticleCanvas.clear();
    s.renderWorld(1);

    const drawIndicesInBox = (
      canvas: Canvas2DLayerRecordingMockGraphics,
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
    ): number[] => {
      const out: number[] = [];
      for (let i = 0; i < canvas.draws.length; i += 1) {
        const d = canvas.draws[i]!;
        if (d.cx >= minX && d.cx <= maxX && d.cy >= minY && d.cy <= maxY) {
          out.push(i);
        }
      }
      return out;
    };

    const lowRingDraws = drawIndicesInBox(fxCanvas, 110, 190, 220, 300);
    const projDraws = drawIndicesInBox(fxCanvas, 215, 245, 330, 395);
    const sparkDraws = drawIndicesInBox(fxCanvas, 305, 345, 390, 410);
    const highRingDraws = drawIndicesInBox(fxCanvas, 350, 430, 440, 520);
    const barrageDraws = drawIndicesInBox(fxCanvas, 120, 180, 445, 620);
    const reticleOnFxDraws = drawIndicesInBox(fxCanvas, 245, 295, 635, 685);
    const reticleDraws = drawIndicesInBox(reticleCanvas, 245, 295, 635, 685);

    expect(lowRingDraws.length).toBeGreaterThan(0);
    expect(projDraws.length).toBeGreaterThan(0);
    expect(sparkDraws.length).toBeGreaterThan(0);
    expect(highRingDraws.length).toBeGreaterThan(0);
    expect(barrageDraws.length).toBeGreaterThan(0);
    expect(reticleOnFxDraws.length).toBe(0);
    expect(reticleDraws.length).toBeGreaterThan(0);

    expect(Math.max(...lowRingDraws)).toBeLessThan(Math.min(...projDraws));
    expect(Math.max(...projDraws)).toBeLessThan(Math.min(...sparkDraws));
    expect(Math.max(...sparkDraws)).toBeLessThan(Math.min(...highRingDraws));
    expect(Math.max(...sparkDraws)).toBeLessThan(Math.min(...barrageDraws));
    expect(reticleCanvas.depth).toBeGreaterThan(fxCanvas.depth);
    expect(reticleCanvas.depth).toBeLessThan(hudCanvas.depth);

    // 2. Canvas2D spark slimming parity (4px floor + priority-3 exemption under >= 64 sparks)
    for (const r of s.impactRings) r.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    s.sim.projectiles = [];
    for (const p of s.particles) p.active = false;

    const cSmallP1 = s.particles[0]!;
    cSmallP1.active = true;
    cSmallP1.kind = 'spark';
    cSmallP1.priority = 1;
    cSmallP1.x = 220;
    cSmallP1.y = 320;
    cSmallP1.vx = 100;
    cSmallP1.vy = 0;
    cSmallP1.size = 2.2;
    cSmallP1.color = 0xffb347;
    cSmallP1.alpha = 1;
    cSmallP1.elapsedMs = 0;
    cSmallP1.lifeMs = 240;
    cSmallP1.clipToHighway = true;

    const cP3 = s.particles[1]!;
    cP3.active = true;
    cP3.kind = 'spark';
    cP3.priority = 3;
    cP3.x = 340;
    cP3.y = 320;
    cP3.vx = 100;
    cP3.vy = 0;
    cP3.size = 2.2;
    cP3.color = 0x7dd3fc;
    cP3.alpha = 1;
    cP3.elapsedMs = 0;
    cP3.lifeMs = 240;
    cP3.clipToHighway = true;

    for (let i = 2; i < 68; i += 1) {
      const p = s.particles[i]!;
      p.active = true;
      p.kind = 'spark';
      p.priority = 1;
      p.x = 120 + (i % 5) * 20;
      p.y = 520 + Math.floor(i / 5) * 4;
      p.vx = 0;
      p.vy = -100;
      p.size = 3;
      p.color = 0xfde047;
      p.alpha = 1;
      p.elapsedMs = 0;
      p.lifeMs = 240;
      p.clipToHighway = true;
    }

    fxCanvas.clear();
    s.renderWorld(1);

    const p1CanvasQuad = fxCanvas.draws.find(
      (d) => d.kind === 'fillPath' && d.cx >= 200 && d.cx <= 225 && Math.abs(d.cy - 320) <= 6,
    );
    const p3CanvasQuad = fxCanvas.draws.find(
      (d) => d.kind === 'fillPath' && d.cx >= 320 && d.cx <= 345 && Math.abs(d.cy - 320) <= 6,
    );
    expect(p1CanvasQuad).toBeDefined();
    expect(p3CanvasQuad).toBeDefined();
    expect(p1CanvasQuad!.maxX - p1CanvasQuad!.minX).toBeCloseTo(4, 3);
    expect(p1CanvasQuad!.maxY - p1CanvasQuad!.minY).toBeCloseTo(1.5, 3);
    expect(p3CanvasQuad!.maxX - p3CanvasQuad!.minX).toBeCloseTo(2.2 * 2.4, 3);
    expect(p3CanvasQuad!.maxY - p3CanvasQuad!.minY).toBeCloseTo(2, 3);
  });

  it('gives defense-line breach shatter priority=3 so breach debris survives an 80 priority-2 pool (P2-3)', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];

    // Pre-fill 80 priority-2 combat sparks
    for (let i = 0; i < s.particles.length; i += 1) {
      const p = s.particles[i]!;
      p.active = i < COMBAT_PARTICLE_HARD_CAP;
      p.kind = 'spark';
      p.priority = 2;
      p.x = 270;
      p.y = 360;
      p.vx = 50;
      p.vy = -50;
      p.size = 3;
      p.color = 0xffdf5a;
      p.alpha = 1;
      p.elapsedMs = 100;
      p.lifeMs = 240;
    }

    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 240,
        targetId: 7777,
        damage: 12,
        remainingHp: Math.max(1, s.sim.hp - 12),
        sourceX: 270,
        sourceY: s.sim.world.defenseLineY,
        attackKind: 'breach',
      },
    ]);

    const breachShards = s.particles.filter(
      (p) => p.active && p.kind === 'shard' && p.priority === 3,
    );
    expect(breachShards.length).toBeGreaterThanOrEqual(4);
    expect(s.particles.filter((p) => p.active && p.kind !== 'steam').length).toBeLessThanOrEqual(
      COMBAT_PARTICLE_HARD_CAP,
    );
  });

  it('protects active highPriority impactRings from routine eviction and evicts oldest routine rings first (P1-1)', () => {
    const { s } = createSceneHarness();
    const poolLen = s.impactRings.length;
    expect(poolLen).toBe(24);

    // 1. Slot 0 is an almost-expired highPriority ring; slots 1..23 are routine rings (slot 23 is oldest routine).
    // Even with cursor pointing directly at slot 0, an incoming routine ring MUST NOT evict slot 0 and MUST evict slot 23.
    for (let i = 0; i < poolLen; i += 1) {
      const r = s.impactRings[i]!;
      r.active = true;
      r.x = 100 + i;
      r.y = 200 + i;
      r.startRadius = 8;
      r.endRadius = 28;
      r.color = 0xfbbf24;
      r.alpha = 0.72;
      r.bright = true;
      r.highPriority = i === 0;
      r.elapsedMs = i === 0 ? 195 : i * 5;
      r.lifeMs = 200;
    }
    s.impactRingCursor = 0;

    s.spawnImpactRing(300, 400, 10, 30, 0xf8fafc, 180, 0.72, true, false);
    expect(s.impactRings[0]!.highPriority).toBe(true);
    expect(s.impactRings[0]!.x).toBe(100);
    expect(s.impactRings[0]!.elapsedMs).toBe(195);
    expect(s.impactRings[23]!.x).toBe(300);
    expect(s.impactRings[23]!.y).toBe(400);
    expect(s.impactRings[23]!.highPriority).toBe(false);
    expect(s.impactRings[23]!.elapsedMs).toBe(0);

    // 2. Incoming highPriority ring with routine slots available MUST evict oldest routine slot (slot 12) before any highPriority slot
    for (let i = 0; i < poolLen; i += 1) {
      const r = s.impactRings[i]!;
      r.active = true;
      r.x = 100 + i;
      r.y = 200 + i;
      r.highPriority = i === 0;
      r.elapsedMs = i === 0 ? 198 : i === 12 ? 180 : 20;
      r.lifeMs = 200;
    }
    s.impactRingCursor = 0;

    s.spawnImpactRing(310, 410, 12, 42, 0xef4444, 220, 0.85, true, true);
    expect(s.impactRings[0]!.highPriority).toBe(true);
    expect(s.impactRings[0]!.x).toBe(100);
    expect(s.impactRings[12]!.x).toBe(310);
    expect(s.impactRings[12]!.y).toBe(410);
    expect(s.impactRings[12]!.highPriority).toBe(true);
    expect(s.impactRings[12]!.elapsedMs).toBe(0);

    // 3. When all 24 slots are highPriority: routine ring returns early without evicting ANY slot;
    // incoming highPriority ring evicts oldest highPriority slot (slot 7) rather than cursor slot 0.
    for (let i = 0; i < poolLen; i += 1) {
      const r = s.impactRings[i]!;
      r.active = true;
      r.x = 150 + i;
      r.y = 250 + i;
      r.highPriority = true;
      r.elapsedMs = i === 7 ? 190 : i * 4;
      r.lifeMs = 200;
    }
    s.impactRingCursor = 0;

    s.spawnImpactRing(320, 420, 8, 22, 0xf8fafc, 160, 0.7, true, false);
    expect(s.impactRings.every((r) => r.active && r.highPriority)).toBe(true);
    expect(s.impactRings.some((r) => r.x === 320)).toBe(false);

    s.spawnImpactRing(330, 430, 14, 48, 0xf87171, 240, 0.9, true, true);
    expect(s.impactRings[0]!.x).toBe(150);
    expect(s.impactRings[7]!.x).toBe(330);
    expect(s.impactRings[7]!.y).toBe(430);
    expect(s.impactRings[7]!.elapsedMs).toBe(0);
    expect(s.impactRings[7]!.highPriority).toBe(true);

    // 4. Corrupted routine ring (elapsedMs = NaN or lifeMs <= 0) is treated as +Infinity progress and evicted first
    for (let i = 0; i < poolLen; i += 1) {
      const r = s.impactRings[i]!;
      r.active = true;
      r.x = 100 + i;
      r.y = 200 + i;
      r.highPriority = false;
      r.elapsedMs = i === 15 ? Number.NaN : 190;
      r.lifeMs = 200;
    }
    s.impactRingCursor = 0;
    s.spawnImpactRing(340, 440, 10, 26, 0xfbbf24, 180, 0.72, true, false);
    expect(s.impactRings[15]!.x).toBe(340);
    expect(s.impactRings[15]!.elapsedMs).toBe(0);
  });

  it('rejects invalid spawnImpactRing inputs, clears corrupted rings in updateVisualEffects, and skips corrupted NaN rings in drawImpactRingLayer (P1-2)', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    for (const p of s.particles) p.active = false;

    // 1. Reject invalid lifeMs and non-finite coords/radii/color
    for (const badLife of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.spawnImpactRing(270, 320, 10, 30, 0xfbbf24, badLife, 0.72, true, false);
    }
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      s.spawnImpactRing(badNum, 320, 10, 30, 0xfbbf24, 180, 0.72, true, false);
      s.spawnImpactRing(270, badNum, 10, 30, 0xfbbf24, 180, 0.72, true, false);
      s.spawnImpactRing(270, 320, badNum, 30, 0xfbbf24, 180, 0.72, true, false);
      s.spawnImpactRing(270, 320, 10, badNum, 0xfbbf24, 180, 0.72, true, false);
      s.spawnImpactRing(270, 320, 10, 30, badNum, 180, 0.72, true, false);
    }
    expect(s.impactRings.some((r) => r.active)).toBe(false);

    // 2. Clamp negative radii >= 0 and default non-finite alpha to 0.72 before clamp [0.1, 0.9]
    s.spawnImpactRing(200, 300, -12, -5, 0xfbbf24, 180, Number.NaN, true, false);
    s.spawnImpactRing(220, 320, -4, 24, 0xfbbf24, 180, Number.POSITIVE_INFINITY, true, false);
    const clampedRings = s.impactRings.filter((r) => r.active);
    expect(clampedRings.length).toBe(2);
    expect(clampedRings[0]!.startRadius).toBe(0);
    expect(clampedRings[0]!.endRadius).toBe(0);
    expect(clampedRings[0]!.alpha).toBeCloseTo(0.72, 6);
    expect(clampedRings[1]!.startRadius).toBe(0);
    expect(clampedRings[1]!.endRadius).toBe(24);
    expect(clampedRings[1]!.alpha).toBeCloseTo(0.72, 6);

    // 3. Synthetically corrupt active rings -> drawImpactRingLayer skips them with 0 NaN verts & renders healthy ring;
    // updateVisualEffects deactivates corrupted rings while preserving the healthy ring.
    for (const r of s.impactRings) r.active = false;
    const r0 = s.impactRings[0]!;
    r0.active = true;
    r0.x = 160;
    r0.y = 260;
    r0.startRadius = 10;
    r0.endRadius = 28;
    r0.color = 0xfbbf24;
    r0.alpha = 0.8;
    r0.bright = true;
    r0.highPriority = false;
    r0.elapsedMs = Number.NaN;
    r0.lifeMs = 200;

    const r1 = s.impactRings[1]!;
    r1.active = true;
    r1.x = 180;
    r1.y = 260;
    r1.startRadius = 10;
    r1.endRadius = 28;
    r1.color = 0xfbbf24;
    r1.alpha = 0.8;
    r1.bright = true;
    r1.highPriority = false;
    r1.elapsedMs = 10;
    r1.lifeMs = Number.NaN;

    const r2 = s.impactRings[2]!;
    r2.active = true;
    r2.x = 200;
    r2.y = 260;
    r2.startRadius = 10;
    r2.endRadius = 28;
    r2.color = 0xfbbf24;
    r2.alpha = 0.8;
    r2.bright = true;
    r2.highPriority = true;
    r2.elapsedMs = 10;
    r2.lifeMs = 0;

    const rHealthy = s.impactRings[3]!;
    rHealthy.active = true;
    rHealthy.x = 340;
    rHealthy.y = 320;
    rHealthy.startRadius = 12;
    rHealthy.endRadius = 28;
    rHealthy.color = 0xfbbf24;
    rHealthy.alpha = 0.85;
    rHealthy.bright = true;
    rHealthy.highPriority = false;
    rHealthy.elapsedMs = 40;
    rHealthy.lifeMs = 200;

    // P1-3: non-finite ring.color (NaN), ring.lifeMs (+Infinity), and ring.elapsedMs (-Infinity)
    const rNanColor = s.impactRings[4]!;
    rNanColor.active = true;
    rNanColor.x = 150;
    rNanColor.y = 260;
    rNanColor.startRadius = 10;
    rNanColor.endRadius = 28;
    rNanColor.color = Number.NaN;
    rNanColor.alpha = 0.8;
    rNanColor.bright = true;
    rNanColor.highPriority = false;
    rNanColor.elapsedMs = 10;
    rNanColor.lifeMs = 200;

    const rInfLife = s.impactRings[5]!;
    rInfLife.active = true;
    rInfLife.x = 170;
    rInfLife.y = 260;
    rInfLife.startRadius = 10;
    rInfLife.endRadius = 28;
    rInfLife.color = 0xfbbf24;
    rInfLife.alpha = 0.8;
    rInfLife.bright = true;
    rInfLife.highPriority = false;
    rInfLife.elapsedMs = 10;
    rInfLife.lifeMs = Number.POSITIVE_INFINITY;

    const rNegInfElapsed = s.impactRings[6]!;
    rNegInfElapsed.active = true;
    rNegInfElapsed.x = 190;
    rNegInfElapsed.y = 260;
    rNegInfElapsed.startRadius = 10;
    rNegInfElapsed.endRadius = 28;
    rNegInfElapsed.color = 0xfbbf24;
    rNegInfElapsed.alpha = 0.8;
    rNegInfElapsed.bright = true;
    rNegInfElapsed.highPriority = true;
    rNegInfElapsed.elapsedMs = Number.NEGATIVE_INFINITY;
    rNegInfElapsed.lifeMs = 200;

    // Check BOTH flashEnabled=true (where ring.color=NaN would pass through to drawPrecomputedRingFast)
    // AND flashEnabled=false (where drawImpactRingLayer must still skip !Number.isFinite(ring.color))
    for (const flashEnabled of [true, false]) {
      s.accessibility.flashEnabled = flashEnabled;
      s.accessibility.flashIntensity = flashEnabled ? 1 : 0;
      fxGfx.clear();
      s.renderWorld(1);
      expect(fxGfx.triangles.length).toBeGreaterThan(0);
      const hasNanTri = fxGfx.triangles.some(
        (t) =>
          !Number.isFinite(t.x0) ||
          !Number.isFinite(t.y0) ||
          !Number.isFinite(t.x1) ||
          !Number.isFinite(t.y1) ||
          !Number.isFinite(t.x2) ||
          !Number.isFinite(t.y2) ||
          !Number.isFinite(t.color) ||
          !Number.isFinite(t.alpha),
      );
      expect(hasNanTri, `flashEnabled=${flashEnabled} must emit zero NaN/non-finite tri verts, color, or alpha`).toBe(
        false,
      );
      // Zero triangles emitted from corrupted r0/r1/r2/rNanColor/rInfLife/rNegInfElapsed around x = 150..200, y = 260
      const corruptedTris = fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 110 && cx <= 240 && cy >= 220 && cy <= 300;
      });
      expect(corruptedTris.length, `flashEnabled=${flashEnabled} must emit 0 corrupted ring tris`).toBe(0);
    }

    s.updateVisualEffects(16, 16, 0);
    expect(r0.active).toBe(false);
    expect(r1.active).toBe(false);
    expect(r2.active).toBe(false);
    expect(rNanColor.active).toBe(false);
    expect(rInfLife.active).toBe(false);
    expect(rNegInfElapsed.active).toBe(false);
    expect(rHealthy.active).toBe(true);

    // Direct drawPrecomputedRingFast guard against non-finite color (NaN / +-Infinity) on both WebGL & Canvas2D
    for (const badColor of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const directWebgl = new LayerRecordingMockGraphics();
      drawPrecomputedRingFast(
        directWebgl as unknown as Parameters<typeof drawPrecomputedRingFast>[0],
        270,
        320,
        24,
        14,
        3,
        badColor,
        0.8,
      );
      expect(directWebgl.triangles.length, `WebGL drawPrecomputedRingFast(${badColor}) emits 0 tris`).toBe(0);
      expect(directWebgl.strokePathCount).toBe(0);

      const directCanvas = new Canvas2DLayerRecordingMockGraphics();
      drawPrecomputedRingFast(
        directCanvas as unknown as Parameters<typeof drawPrecomputedRingFast>[0],
        270,
        320,
        24,
        14,
        3,
        badColor,
        0.8,
      );
      expect(directCanvas.draws.length, `Canvas2D drawPrecomputedRingFast(${badColor}) emits 0 draws`).toBe(0);
    }
  });

  it('evicts corrupted elapsedMs=-Infinity and color=NaN Boss impactRings FIRST ahead of healthy highPriority Boss rings in a full pool (Audit F3)', () => {
    const { s } = createSceneHarness();
    for (let i = 0; i < s.impactRings.length; i += 1) {
      const r = s.impactRings[i]!;
      r.active = true;
      r.x = 100 + i;
      r.y = 260;
      r.startRadius = 12;
      r.endRadius = 40;
      r.color = 0xf87171;
      r.alpha = 0.85;
      r.bright = true;
      r.highPriority = true;
      r.elapsedMs = 40;
      r.lifeMs = 200;
    }
    s.impactRings[11]!.elapsedMs = Number.NEGATIVE_INFINITY;
    s.impactRings[17]!.color = Number.NaN;
    s.impactRings[17]!.elapsedMs = 10; // younger than healthy Boss rings (40ms) but corrupted!
    s.impactRingCursor = 0;

    s.spawnImpactRing(310, 350, 14, 48, 0xf87171, 240, 0.9, true, true);
    expect(s.impactRings[11]!.x, 'elapsedMs=-Infinity Boss slot evicted first').toBe(310);
    expect(s.impactRings[11]!.elapsedMs).toBe(0);
    expect(s.impactRings[0]!.x, 'healthy Boss slot 0 preserved').toBe(100);
    expect(s.impactRings[0]!.elapsedMs).toBe(40);

    s.spawnImpactRing(320, 360, 14, 48, 0xf87171, 240, 0.9, true, true);
    expect(s.impactRings[17]!.x, 'color=NaN Boss slot evicted ahead of healthy Boss rings').toBe(320);
    expect(s.impactRings[17]!.color).toBe(0xf87171);
    expect(s.impactRings[17]!.elapsedMs).toBe(0);
    expect(s.impactRings[0]!.x, 'healthy Boss slot 0 still preserved').toBe(100);
    expect(s.impactRings[0]!.elapsedMs).toBe(40);

    // R1 P1-1(a): routine (highPriority=false) spawn MUST reclaim a corrupted highPriority=true Boss slot instead of dropping
    s.impactRings[11]!.elapsedMs = Number.NEGATIVE_INFINITY;
    s.impactRings[11]!.highPriority = true;
    s.impactRingCursor = 0;
    s.spawnImpactRing(330, 370, 10, 28, 0xfbbf24, 180, 0.75, false, false);
    expect(s.impactRings[11]!.x, 'routine spawn reclaims corrupted highPriority Boss slot').toBe(330);
    expect(s.impactRings[11]!.highPriority).toBe(false);
    expect(s.impactRings[11]!.elapsedMs).toBe(0);

    // R1 P1-1(b): corrupted highPriority=true Boss slot MUST be evicted ahead of a healthy routine (highPriority=false) slot
    s.impactRings[5]!.highPriority = false;
    s.impactRings[5]!.x = 155;
    s.impactRings[5]!.elapsedMs = 10;
    s.impactRings[5]!.lifeMs = 200;
    s.impactRings[17]!.highPriority = true;
    s.impactRings[17]!.color = Number.NaN;
    s.impactRings[17]!.elapsedMs = 10;
    s.impactRingCursor = 0;
    s.spawnImpactRing(340, 380, 14, 48, 0xf87171, 240, 0.9, true, true);
    expect(s.impactRings[17]!.x, 'corrupted Boss slot reclaimed before healthy routine slot').toBe(340);
    expect(s.impactRings[5]!.x, 'healthy routine slot preserved when corrupted Boss slot exists').toBe(155);
  });

  it('marks Boss kill rings highPriority=true in dispatchKillClusters (single & sweep/collapse) and renders them in Layer 5 above sparks (P1-4)', () => {
    const { s, fxGfx } = createSceneHarness();
    s.sim.phase = 'combat';
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.burnZones = [];
    s.muzzleFlash.remainingMs = 0;
    s.hordeSpecialFx.reset();
    for (const r of s.impactRings) r.active = false;
    for (const b of s.blastBands) b.active = false;
    for (const c of s.chainSweeps) c.active = false;
    for (const b of s.barrageBoltPool) b.active = false;
    for (const p of s.particles) p.active = false;
    s.accessibility = {
      shakeEnabled: true,
      shakeIntensity: 1,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // 1. Single-tier Boss kill via consumeSimEvents -> highPriority = true & rendered in Layer 5 ABOVE Layer 4 sparks
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 260,
        targetId: 9801,
        x: 180,
        y: 300,
        radius: 44,
        kind: 'tidebringer-ironspine',
        isBoss: true,
        isSplit: false,
        reward: 120,
        overkillDamage: 20,
        angle: -Math.PI / 2,
        isCrit: false,
      },
    ]);
    const bossSingleRing = s.impactRings.find(
      (r) => r.active && Math.abs(r.x - 180) < 1 && Math.abs(r.y - 300) < 1,
    );
    expect(bossSingleRing).toBeDefined();
    expect(bossSingleRing!.highPriority).toBe(true);

    // Isolate the spawned Boss kill impactRing vs a single Layer 4 spark at (340, 460)
    // (clear chainSweeps & bossDeathFx so only the Boss impactRing renders at (180, 300))
    for (const c of s.chainSweeps) c.active = false;
    s.bossDeathFx.reset();
    for (const p of s.particles) p.active = false;
    const sp = s.particles[0]!;
    sp.active = true;
    sp.kind = 'spark';
    sp.priority = 1;
    sp.x = 340;
    sp.y = 460;
    sp.vx = 120;
    sp.vy = 0;
    sp.size = 4;
    sp.color = 0xffb347;
    sp.alpha = 1;
    sp.elapsedMs = 0;
    sp.lifeMs = 240;
    sp.clipToHighway = true;

    fxGfx.clear();
    s.renderWorld(1);

    const sparkIndices: number[] = [];
    const bossRingIndices: number[] = [];
    for (let i = 0; i < fxGfx.triangles.length; i += 1) {
      const t = fxGfx.triangles[i]!;
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      if (cx >= 310 && cx <= 360 && cy >= 445 && cy <= 475) {
        sparkIndices.push(i);
      } else if (cx >= 110 && cx <= 250 && cy >= 230 && cy <= 370) {
        bossRingIndices.push(i);
      }
    }
    expect(sparkIndices.length).toBeGreaterThan(0);
    expect(bossRingIndices.length).toBeGreaterThan(0);
    expect(Math.max(...sparkIndices)).toBeLessThan(Math.min(...bossRingIndices));

    // 2. Both single-tier and sweep/collapse-tier Boss clusters -> highPriority = true; non-Boss clusters -> highPriority = false
    for (const r of s.impactRings) r.active = false;
    const makeCluster = (
      tier: 'single' | 'sweep' | 'collapse',
      isBoss: boolean,
      x: number,
      y: number,
    ): KillClusterOutput => ({
      x,
      y,
      spanRadius: 40,
      ringRadius: 56,
      ringAlpha: 0.78,
      ringCount: 1,
      shakePower: 1,
      angle: -Math.PI / 2,
      count: tier === 'collapse' ? 8 : tier === 'sweep' ? 3 : 1,
      hasCrit: false,
      isBoss,
      tier,
      particleBudget: 12,
      chainPointCount: tier === 'single' ? 1 : 2,
      chainPointsX: tier === 'single' ? [x] : [x - 10, x + 10],
      chainPointsY: tier === 'single' ? [y] : [y, y],
      calloutText: null,
      colorHex: 0xfbbf24,
    });
    s.dispatchKillClusters(
      [
        makeCluster('single', true, 120, 320),
        makeCluster('sweep', true, 200, 320),
        makeCluster('collapse', true, 280, 320),
        makeCluster('single', false, 350, 320),
        makeCluster('sweep', false, 420, 320),
      ],
      true,
      true,
      false,
    );
    const bossSingleTierRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 120) < 1);
    const bossSweepRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 200) < 1);
    const bossCollapseRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 280) < 1);
    const routineSingleTierRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 350) < 1);
    const routineSweepRing = s.impactRings.find((r) => r.active && Math.abs(r.x - 420) < 1);
    expect(bossSingleTierRing?.highPriority).toBe(true);
    expect(bossSweepRing?.highPriority).toBe(true);
    expect(bossCollapseRing?.highPriority).toBe(true);
    expect(routineSingleTierRing?.highPriority).toBe(false);
    expect(routineSweepRing?.highPriority).toBe(false);
  });

  it('rejects non-finite coordinates/velocity/color and non-positive/non-finite size in spawnParticle (P2-2)', () => {
    const { s } = createSceneHarness();
    s.sim.phase = 'combat';
    for (const p of s.particles) p.active = false;

    // Seed one valid spawn so lastSpawnActivatedNewCombatSlot / Delta start non-zero before testing invalid rejection
    expect(s.spawnParticle(270, 360, 10, -10, 3, 0xffb347, 180, 'spark', false, 1)).toBe(true);
    expect(s.lastSpawnActivatedNewCombatSlot).toBe(true);
    expect(s.lastSpawnCombatCountDelta).toBe(1);
    const cursorAfterValid = s.particleCursor;

    const invalidCases: Array<[number, number, number, number, number, number]> = [
      [Number.NaN, 360, 10, -10, 3, 0xffb347],
      [Number.POSITIVE_INFINITY, 360, 10, -10, 3, 0xffb347],
      [270, Number.NaN, 10, -10, 3, 0xffb347],
      [270, Number.NEGATIVE_INFINITY, 10, -10, 3, 0xffb347],
      [270, 360, Number.NaN, -10, 3, 0xffb347],
      [270, 360, 10, Number.POSITIVE_INFINITY, 3, 0xffb347],
      [270, 360, 10, -10, 0, 0xffb347],
      [270, 360, 10, -10, -2.5, 0xffb347],
      [270, 360, 10, -10, Number.NaN, 0xffb347],
      [270, 360, 10, -10, Number.POSITIVE_INFINITY, 0xffb347],
      [270, 360, 10, -10, 3, Number.NaN],
      [270, 360, 10, -10, 3, Number.POSITIVE_INFINITY],
    ];
    for (const [x, y, vx, vy, size, color] of invalidCases) {
      expect(s.spawnParticle(x, y, vx, vy, size, color, 180, 'spark', false, 1)).toBe(false);
      expect(s.lastSpawnActivatedNewCombatSlot).toBe(false);
      expect(s.lastSpawnCombatCountDelta).toBe(0);
    }

    expect(s.particles.filter((p) => p.active).length).toBe(1);
    expect(s.particleCursor).toBe(cursorAfterValid);
  });
});
