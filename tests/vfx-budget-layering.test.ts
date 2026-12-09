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

import { AshtideScene } from '../src/game/AshtideScene.ts';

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
  worldGfx: LayerRecordingMockGraphics;
  fxGfx: LayerRecordingMockGraphics;
  reticleGfx: LayerRecordingMockGraphics;
  hudGfx: LayerRecordingMockGraphics;
  overheatReticleLabel: { depth: number };
  damageNumberRenderer: {
    baseGfx: { depth: number };
    critGfx: { depth: number };
    mainTexts: Array<{ obj: { depth: number } }>;
    critBadges: Array<{ obj: { depth: number } }>;
  };
  particles: MutableSceneParticle[];
  impactRings: Array<{
    active: boolean;
    x: number;
    y: number;
    startRadius: number;
    endRadius: number;
    color: number;
    alpha: number;
    bright: boolean;
    elapsedMs: number;
    lifeMs: number;
  }>;
  blastBands: Array<{ active: boolean }>;
  chainSweeps: Array<{ active: boolean }>;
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
  renderWorld: (renderAlpha?: number) => void;
  emitOverheatSteamBurst: () => void;
  emitAshCollapsePlume: (
    cluster: {
      x: number;
      y: number;
      spanRadius: number;
      ringRadius: number;
      ringAlpha: number;
      ringCount: number;
      shakePower: number;
      angle: number;
      count: number;
      hasCrit: boolean;
      isBoss: boolean;
      tier: 'single' | 'sweep' | 'collapse';
      particleBudget: number;
      pointCount: number;
      xs: number[];
      ys: number[];
    },
    flashVisible: boolean,
  ) => void;
  spawnImpactRing: (
    x: number,
    y: number,
    startRadius: number,
    endRadius: number,
    color: number,
    lifeMs: number,
    alpha?: number,
    bright?: boolean,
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
        pointCount: 3,
        xs: [250, 270, 290],
        ys: [330, 340, 350],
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
        pointCount: 2,
        xs: [260, 280],
        ys: [355, 365],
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
});
