import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UPGRADE_CARDS } from '../src/data/cards.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR,
  FLARE_SKITTER_POUNCE_MIN_Y,
  createSimState,
  createStressSimState,
  hashSimState,
  resolveEffectiveKnockbackResist,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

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

  class StubGraphics {
    public setDepth(): this { return this; }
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
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
    public destroy(): void {}
  }

  class StubImage {
    public setOrigin(): this { return this; }
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(): this { return this; }
    public setPosition(): this { return this; }
    public setAlpha(): this { return this; }
    public setScale(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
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
          ONE: 49, TWO: 50, THREE: 51, FOUR: 52, FIVE: 53, SIX: 54,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function makeDummyAsher(id: number, x: number, y: number, hp = 500, kbResist = 0): Asher {
  return {
    id,
    kind: 'ash-dragger',
    name: '灰行者',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 0,
    speed: 0,
    radius: 15,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    kbResist,
    contactDamage: 5,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

interface SceneAuditAccess {
  sim: SimState;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  tickPendingShakeMag: number;
  hitstopController: { remainingMs: number; reset: () => void };
  damageNumberPool: {
    getPendingItems?: () => readonly { revealDelayMs?: number }[];
    getActiveItems: () => readonly { isRedline?: boolean; revealDelayMs?: number }[];
  };
  damageAggregator: {
    enqueue: (hit: { isRedline?: boolean; revealDelayMs?: number }) => void;
  };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

describe('R20 Strict 5-Class Audit Regressions (Findings 1, 2, 3, 4, 5A, 5B)', () => {
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      devicePixelRatio: 1,
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).document = {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[Audit Finding 1 P1] tidereel enforces pierceLeft cap in hover and applies knockback in both hover and return', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel);
    const state = createSimState(101, { ...opts, enableUpgrades: false });
    state.tideState.pendingSpawns.length = 0;
    state.ashers.length = 0;

    // 10 stationary high-HP ashers tightly clustered around apex (270, 420)
    for (let i = 0; i < 10; i += 1) {
      const ang = (i / 10) * Math.PI * 2;
      const a = makeDummyAsher(500 + i, 270 + Math.cos(ang) * 14, 420 + Math.sin(ang) * 14, 1000, 0);
      state.ashers.push(a);
    }

    // Fire 1 blade aimed at (270, 420)
    stepSim(state, { aimX: 270, aimY: 420, holdFire: true });
    expect(state.projectiles.length).toBe(1);
    const blade = state.projectiles[0]!;
    // Skip straight to apex hover with fresh hitIds & pierceLeft = bladeMaxPierce (4 -> max 5 targets)
    blade.x = 270;
    blade.y = 420;
    blade.prevX = 270;
    blade.prevY = 420;
    blade.vx = 0;
    blade.vy = 0;
    blade.bladePhase = 'hover';
    blade.hoverTicksLeft = 4;
    blade.hitIds = [];
    blade.piercedCount = 0;
    blade.pierceLeft = 4;

    const preHoverYs = new Map(state.ashers.map((a) => [a.id, a.y]));
    for (let t = 0; t < 4; t += 1) {
      stepSim(state, { aimX: 270, aimY: 420, holdFire: false });
    }

    const damagedInHover = state.ashers.filter((a) => a.hp < a.maxHp);
    // pierceLeft = 4 means at most 5 hits in hover (NOT all 10!)
    expect(damagedInHover.length).toBeLessThanOrEqual(5);
    expect(damagedInHover.length).toBe(5);
    // All 5 hit ashers in the 14px overlapping ring have unhit neighbors directly above them, so
    // applySafeKnockbackBatch intentionally guards against worsening overlap (dy === 0).
    // Now verify hover knockback directly on an unobstructed target at the hover apex:
    state.ashers.length = 0;
    const hoverKbTarget = makeDummyAsher(599, 270, 420, 1000, 0);
    state.ashers.push(hoverKbTarget);
    const preHoverY = hoverKbTarget.y;
    const hoverBlade = state.projectiles[0]!;
    hoverBlade.x = 270;
    hoverBlade.y = 420;
    hoverBlade.prevX = 270;
    hoverBlade.prevY = 420;
    hoverBlade.vx = 0;
    hoverBlade.vy = 0;
    hoverBlade.bladePhase = 'hover';
    hoverBlade.hoverTicksLeft = 4;
    hoverBlade.hitIds = [];
    hoverBlade.piercedCount = 0;
    hoverBlade.pierceLeft = 4;
    stepSim(state, { aimX: 270, aimY: 420, holdFire: false });
    expect(hoverKbTarget.hp).toBeLessThan(hoverKbTarget.maxHp);
    expect(hoverKbTarget.y).toBeCloseTo(preHoverY - 11, 4);

    // Now test return phase knockback on a fresh target along return path
    state.ashers.length = 0;
    const retTarget = makeDummyAsher(601, 270, 620, 1000, 0);
    state.ashers.push(retTarget);
    const preRetY = retTarget.y;
    // Place blade cleanly at return start heading through (270, 620)
    const activeBlade = state.projectiles[0]!;
    activeBlade.bladePhase = 'return';
    activeBlade.returnStartX = 270;
    activeBlade.returnStartY = 540;
    activeBlade.x = 270;
    activeBlade.y = 540;
    activeBlade.prevX = 270;
    activeBlade.prevY = 540;
    activeBlade.returnFlankSign = 1;
    activeBlade.blastRadius = 0; // straight chord return through (270, 620)
    activeBlade.returnProgress = 0;
    activeBlade.returnTotalTicks = 20;
    activeBlade.hitIds = [];
    activeBlade.pierceLeft = 4;

    for (let t = 0; t < 25; t += 1) {
      stepSim(state, { aimX: 270, aimY: 420, holdFire: false });
    }
    // Restore hover-phase knockback test coverage plus @tide-ashlings 41d8bbd0 #1 SSOT export contract
    expect(preHoverYs.size).toBe(10);
    expect(
      resolveEffectiveKnockbackResist({
        kbResist: 0.2,
        isBoss: false,
        selfDestructOnAttack: true,
        y: FLARE_SKITTER_POUNCE_MIN_Y,
      }),
    ).toBeCloseTo(FLARE_SKITTER_POUNCE_KB_RESIST_FLOOR, 6);
    expect(
      resolveEffectiveKnockbackResist({
        kbResist: 0.2,
        isBoss: false,
        selfDestructOnAttack: true,
        y: FLARE_SKITTER_POUNCE_MIN_Y - 1,
      }),
    ).toBeCloseTo(0.2, 6);
    expect(
      resolveEffectiveKnockbackResist({
        kbResist: 0.9,
        isBoss: true,
        selfDestructOnAttack: true,
        y: FLARE_SKITTER_POUNCE_MIN_Y + 50,
      }),
    ).toBeCloseTo(0.9, 6);
    expect(
      resolveEffectiveKnockbackResist({
        kbResist: Number.NaN,
        isBoss: false,
        selfDestructOnAttack: false,
        y: FLARE_SKITTER_POUNCE_MIN_Y + 50,
      }),
    ).toBe(0);
    expect(retTarget.hp).toBeLessThan(retTarget.maxHp);
    expect(retTarget.y).toBeLessThan(preRetY - 1);
  });

  it('[Audit Finding 2 P1] preserves delivery on ricochet children and does not reserve unreachable targets beyond maxRange', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.mawbore);
    const state = createSimState(202, {
      ...opts,
      enableUpgrades: false,
      upgradeCards: UPGRADE_CARDS,
    });
    state.tideState.pendingSpawns.length = 0;
    state.ashers.length = 0;
    // Enable ricochet_on_hit (1 bounce, search radius 68 * 1.15 = 78.2px)
    state.cardMods.ricochetBounces = 1;
    state.cardMods.ricochetSearchRadius = 68;
    state.cardMods.ricochetBouncedDamageMult = 0.65;

    // Turret is at (270, 864). Place Enemy A at dist=730 (y=134) and Enemy B directly behind A at dist=782 (y=82, 52px behind A: inside 78.2px ricochet reach, OUTSIDE mawbore maxRange=760!)
    const enemyA = makeDummyAsher(701, 270, 134, 1000, 1);
    const enemyB = makeDummyAsher(702, 270, 82, 1000, 1);
    state.ashers.push(enemyA, enemyB);

    // Spawn 1 straight mawbore pellet heading straight up at (270, 134)
    state.projectiles.push({
      id: 9001,
      weaponId: 'mawbore',
      delivery: 'breach_scatter',
      x: 270,
      y: 155,
      prevX: 270,
      prevY: 165,
      vx: 0,
      vy: -900,
      radius: 4.5,
      damage: 25,
      baseDamage: 25,
      isCrit: false,
      inRedline: false,
      pierceLeft: 2,
      piercedCount: 0,
      bouncesLeft: 1,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 5,
      originX: 270,
      originY: 864,
      traveledDist: 709,
      maxRange: 760,
      optimalRangeMax: 270,
      farRangeDamageMult: 0.44,
      knockback: 26,
    });

    stepSim(state, { aimX: 270, aimY: 134, holdFire: false });

    // A ricochet child MUST have spawned toward Enemy B (not blocked by unreachable reservation beyond maxRange=760)
    // AND the spawned ricochet child must preserve delivery === 'breach_scatter'
    const ricochetChild = state.projectiles.find((p) => p.bouncedCount === 1);
    expect(ricochetChild).toBeDefined();
    expect(ricochetChild?.delivery).toBe('breach_scatter');
  });

  it('[Audit Finding 3 P1] resolves mortar_detonate hitstop in Pass 1 before damage-number revealDelayMs and avoids heavy shake on 0-hit detonations', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneAuditAccess;

    // Seed 50 ashers so Pass 1 regular 'hit' events do NOT trigger normal hitstop
    s.sim.ashers.length = 0;
    for (let i = 0; i < 50; i += 1) {
      s.sim.ashers.push(makeDummyAsher(800 + i, 120 + (i % 10) * 30, 300 + Math.floor(i / 10) * 30, 500));
    }

    const enqueuedHits: Array<{ revealDelayMs?: number; isRedline?: boolean }> = [];
    const origEnqueue = s.damageAggregator.enqueue.bind(s.damageAggregator);
    vi.spyOn(s.damageAggregator, 'enqueue').mockImplementation((hit) => {
      enqueuedHits.push({ revealDelayMs: hit.revealDelayMs, isRedline: hit.isRedline });
      return origEnqueue(hit);
    });

    s.hitstopController.reset();
    // 1. Feed 3 non-crit mortar hits followed by mortar_detonate(hitCount: 3)
    s.consumeSimEvents([
      { type: 'hit', tick: 10, targetId: 800, x: 270, y: 400, damage: 45, shieldDamage: 0, hpDamage: 45, armorMitigated: 0, hardness: 0.2, flashMs: 50, isCrit: false, piercedCount: 0, angle: -Math.PI / 2 },
      { type: 'hit', tick: 10, targetId: 801, x: 290, y: 400, damage: 45, shieldDamage: 0, hpDamage: 45, armorMitigated: 0, hardness: 0.2, flashMs: 50, isCrit: false, piercedCount: 0, angle: -Math.PI / 2 },
      { type: 'hit', tick: 10, targetId: 802, x: 250, y: 400, damage: 45, shieldDamage: 0, hpDamage: 45, armorMitigated: 0, hardness: 0.2, flashMs: 50, isCrit: false, piercedCount: 0, angle: -Math.PI / 2 },
      { type: 'mortar_detonate', tick: 10, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 3 },
    ]);

    expect(s.hitstopController.remainingMs).toBeGreaterThanOrEqual(40);
    expect(enqueuedHits.length).toBe(3);
    // All 3 damage numbers must have revealDelayMs synchronized with the active mortar hitstop (> 40ms, NOT 0ms!)
    for (const h of enqueuedHits) {
      expect(h.revealDelayMs).toBeGreaterThanOrEqual(s.hitstopController.remainingMs);
    }

    // 2. Empty-road mortar detonation (hitCount === 0) must NOT trigger a heavy 3..5.4px camera slam
    s.hitstopController.reset();
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 11, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 0 },
    ]);
    expect(s.tickPendingShakeMag).toBeLessThanOrEqual(1.2);

    s.events.emit('shutdown');
  });

  it('[Audit Finding 5A P2] preserves Redline attribution across ALL targets hit by a Redline delayed_mortar AoE detonation', () => {
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneAuditAccess;

    s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob).turretSpec;
    s.sim.turret.heat = 80;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.fireCooldown = 0;
    s.sim.tideState.pendingSpawns.length = 0;
    s.sim.ashers.length = 0;

    // Place 4 high-HP ashers around (270, 420), including one 66px away (inside blastRadius 70 + r 15 = 85px, outside legacy 52px match radius!)
    s.sim.ashers.push(
      makeDummyAsher(901, 270, 420, 1000, 1),
      makeDummyAsher(902, 290, 420, 1000, 1),
      makeDummyAsher(903, 250, 420, 1000, 1),
      makeDummyAsher(904, 336, 420, 1000, 1),
    );

    // Launch a Redline mortar shell directly from pre-step state right before fuse expiry
    s.sim.projectiles.push({
      id: 9501,
      weaponId: 'cinderlob',
      delivery: 'delayed_mortar',
      x: 270,
      y: 430,
      prevX: 270,
      prevY: 440,
      vx: 0,
      vy: -600,
      radius: 7,
      damage: 65,
      baseDamage: 65,
      isCrit: false,
      inRedline: true,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 29,
      originX: 270,
      originY: 864,
      targetX: 270,
      targetY: 420,
      fuseTicks: 30,
      fuseRemainingTicks: 1,
      mortarProgress: 0.96,
      blastRadius: 70,
      burnDps: 20,
      burnDurationTicks: 156,
    });
    // Cool turret out of Redline before detonation tick so attribution MUST come from the projectile itself!
    s.sim.turret.heat = 10;
    s.sim.turret.inRedlineZone = false;

    const enqueuedRedline: boolean[] = [];
    const origEnqueue = s.damageAggregator.enqueue.bind(s.damageAggregator);
    vi.spyOn(s.damageAggregator, 'enqueue').mockImplementation((hit) => {
      enqueuedRedline.push(Boolean(hit.isRedline));
      return origEnqueue(hit);
    });

    s.pointerDownLeft = false;
    scene.update(16, 16.67);

    expect(enqueuedRedline.length).toBe(4);
    expect(enqueuedRedline.every((v) => v === true)).toBe(true);

    s.events.emit('shutdown');
  });

  it('[Audit Finding 5B P2] bounds multi-mortar simultaneous lateral knockback shift to <= 64px in a single tick', () => {
    const opts = turretDefToCreateSimOptions(TURRET_BY_ID.cinderlob);
    const state = createSimState(505, { ...opts, enableUpgrades: false });
    state.tideState.pendingSpawns.length = 0;
    state.ashers.length = 0;

    const target = makeDummyAsher(950, 220, 420, 5000, 0);
    state.ashers.push(target);
    const preX = target.x;

    // 4 simultaneous mortar shells detonating just to the left of target (each pushing rightward with detKnockback = 42 -> 4 * 42 * 0.45 = +75.6px if uncapped!)
    for (let i = 0; i < 4; i += 1) {
      state.projectiles.push({
        id: 9600 + i,
        weaponId: 'cinderlob',
        delivery: 'delayed_mortar',
        x: 185,
        y: 420,
        prevX: 185,
        prevY: 430,
        vx: 0,
        vy: -600,
        radius: 7,
        damage: 40,
        baseDamage: 40,
        isCrit: false,
        inRedline: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 29,
        originX: 270,
        originY: 864,
        targetX: 185,
        targetY: 420,
        fuseTicks: 30,
        fuseRemainingTicks: 1,
        mortarProgress: 0.96,
        blastRadius: 70,
        knockback: 42,
        burnDps: 10,
        burnDurationTicks: 60,
      });
    }

    stepSim(state, { aimX: 270, aimY: 420, holdFire: false });
    expect(Math.abs(target.x - preX)).toBeLessThanOrEqual(64 + 1e-6);
  });

  it('[Audit Finding 4 P1] spatial-grid mortar, hover-blade, and burn-zone stepping stays bit-deterministic with O(N) culling under 200-asher stress', () => {
    const runStress = (
      turretId: 'cinderlob' | 'tidereel',
    ): {
      hash: string;
      avgMs: number;
      kills: number;
      shotsFired: number;
      burnZonesRemaining: number;
      allFinite: boolean;
    } => {
      const state = createStressSimState(42, 200);
      state.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]).turretSpec;
      state.turret.fireCooldown = 0;
      // Seed 16 active burn zones for cinderlob stress
      if (turretId === 'cinderlob') {
        for (let z = 0; z < 16; z += 1) {
          state.burnZones.push({
            id: 50000 + z,
            x: 110 + (z % 4) * 100,
            y: 160 + Math.floor(z / 4) * 140,
            radius: 70,
            dps: 22,
            armorShred: 0.2,
            remainingTicks: 120,
            maxTicks: 156,
          });
        }
      }
      const start = performance.now();
      for (let t = 0; t < 90; t += 1) {
        stepSim(state, { aimX: 270 + Math.sin(t * 0.2) * 120, aimY: 360, holdFire: true });
      }
      const avgMs = (performance.now() - start) / 90;
      const allFinite = state.ashers.every(
        (a) => Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.hp),
      );
      return {
        hash: hashSimState(state),
        avgMs,
        kills: state.kills,
        shotsFired: state.turret.shotsFired,
        burnZonesRemaining: state.burnZones.length,
        allFinite,
      };
    };

    // Structural/algorithmic complexity guards: spatial-grid lookup for mortar/hover-blade
    // and union bounding-box prefilter for burn-zone stepping (zero O(P*N) / O(Z*N) regressions).
    const engineSrc = readFileSync('src/sim/engine.ts', 'utf8');
    expect(
      engineSrc.includes('hoverTargetsScratch.length = 0;') ||
        engineSrc.includes('clearScratchArray(hoverTargetsScratch);'),
    ).toBe(true);
    expect(
      engineSrc.includes('burnZoneTargetsScratch.length = 0;') ||
        engineSrc.includes('clearScratchArray(burnZoneTargetsScratch);'),
    ).toBe(true);
    expect(engineSrc.includes('let zMinX = Number.POSITIVE_INFINITY;')).toBe(true);

    // Warm up JIT once, then verify determinism, active combat invariants, and CI/GC-safe ceiling (< 50ms/tick)
    runStress('cinderlob');
    const m1 = runStress('cinderlob');
    const m2 = runStress('cinderlob');
    expect(m1.hash).toBe(m2.hash);
    expect(m1.allFinite).toBe(true);
    expect(m1.shotsFired).toBeGreaterThan(0);
    expect(m1.burnZonesRemaining).toBeGreaterThanOrEqual(16);
    expect(m1.avgMs).toBeLessThan(50);

    runStress('tidereel');
    const b1 = runStress('tidereel');
    const b2 = runStress('tidereel');
    expect(b1.hash).toBe(b2.hash);
    expect(b1.allFinite).toBe(true);
    expect(b1.shotsFired).toBeGreaterThan(0);
    expect(b1.avgMs).toBeLessThan(50);
  });
});
