import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TIDEBRINGER_BY_ID } from '../src/data/tidebringers.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  MAX_SPLIT_POD_BURSTS,
  type HordeSpecialFxController,
  type SplitPodBurst,
} from '../src/render/hordeSpecialFx.ts';
import {
  DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
  type PhaserDamageNumberRenderer,
} from '../src/render/phaserDamageNumbers.ts';
import {
  DEFAULT_ASHER_SPEC,
  HEAT_FLARE_CEASE_FIRE_TICKS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  createDefaultExpansionCardModifiers,
  createSimState,
  fastForwardSimToTide,
  hashSimState,
  isTurretHeatFlareVentReady,
  makeDataAsherSpec,
  makeTidebringerSpec,
  stepSim,
  turretDefToCreateSimOptions,
  type Asher,
  type BossAbilityEvent,
  type Projectile,
  type SimEvent,
  type SimState,
  type TurretState,
  type VacuumSlipstreamLane,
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
    public listenerCount(event?: string): number {
      if (event !== undefined) {
        return this.map.get(event)?.size ?? 0;
      }
      let sum = 0;
      for (const set of this.map.values()) {
        sum += set.size;
      }
      return sum;
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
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
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this { return this; }
    public fillStyle(): this { return this; }
    public lineStyle(): this { return this; }
    public fillRect(): this { return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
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
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
    public readonly add = {
      graphics: () => new StubGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      listenerCount: () => this.inputEmitter.listenerCount(),
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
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
          NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface BarClearanceOut {
  entityTopClearancePx?: number;
  entityBottomClearancePx?: number;
  entityBarHalfWidthPx?: number;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  hordeSpecialFx: HordeSpecialFxController;
  damageNumberRenderer: PhaserDamageNumberRenderer;
  damageNumberPool: {
    spawn: (input: {
      x: number;
      y: number;
      amount: number;
      isCrit: boolean;
      targetId?: string;
    }) => void;
    clear: () => void;
  };
  frameDamageNumberStrobeDtMs: number;
  sceneBrightOpenedThisFrame?: boolean;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  muzzleFlashBrightCooldownMs: number;
  bossFlankCueBrightCooldownMs: number;
  overheatUnlockBrightCooldownMs: number;
  overheatRecoveryFx: {
    clear: () => void;
  };
  bossLawSweepBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  expansionBrightCooldownMs: number;
  vacuumLaneBrightCooldownMs: number;
  ashlingShatterPool: {
    hasActiveBrightCooldown: () => boolean;
    notifyExternalBrightBurst: (cooldownMs?: number) => void;
    clear?: () => void;
    reset?: () => void;
  };
  ashlingAuraCollapsePool: {
    hasActiveBrightCooldown: () => boolean;
    notifyExternalBrightBurst: (cooldownMs?: number) => void;
    clear?: () => void;
    reset?: () => void;
  };
  activeLaw2TempoSurge: boolean;
  bossLawBadgeVisible: boolean;
  activeBulwarkEmitterCount: number;
  bulwarkEmitterPool: Array<{
    id: number;
    simX: number;
    simY: number;
    radiusSq: number;
    dr: number;
  }>;
  create: () => void;
  startNewRun: (seed?: number) => void;
  renderWorld: (alpha: number) => void;
  resetTransientWorldFxPools: () => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  acquireBossFlankCueBright: (tick: number) => boolean;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  syncVacuumLaneBrightStates: (vacuumLanes: readonly VacuumSlipstreamLane[] | undefined) => number;
  spawnAegisDeflectedBolt: (
    startX: number,
    startY: number,
    targetX: number,
    targetY: number,
  ) => boolean;
  spawnChainSweep: (cluster: {
    active: boolean;
    count: number;
    anchorX: number;
    anchorY: number;
    tier: number;
    label: string;
    intensity: number;
    chainPoints: ReadonlyArray<{ x: number; y: number }>;
  }) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  triggerTaggedSplitterRupture: (
    x: number,
    y: number,
    radius: number,
    splitCount: 2 | 3,
    isCinderBrood: boolean,
  ) => void;
  isCinderBroodSplitBurst: (burst: SplitPodBurst) => boolean;
  writeNonBossBarClearances: (
    asher: Asher,
    renderX: number,
    renderY: number,
    out: BarClearanceOut,
  ) => void;
  events: { emit: (event: string) => void };
}

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 73001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown failure so original setup error propagates
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function shutdownTestScene(scene: SceneProbe): void {
  const idx = activeScenes.indexOf(scene);
  if (idx !== -1) {
    activeScenes.splice(idx, 1);
  }
  scene.events.emit('shutdown');
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const sc = activeScenes.pop()!;
    try {
      sc.events.emit('shutdown');
    } catch {
      // isolate teardown failure so remaining scenes are still shut down
    }
  }
  vi.restoreAllMocks();
});

function makeEmptyCombatState(seed: number, turretId?: TurretId): SimState {
  const baseOpts =
    turretId !== undefined ? turretDefToCreateSimOptions(TURRET_BY_ID[turretId]!) : {};
  const state = createSimState(seed, {
    ...baseOpts,
    totalTides: 2,
    maxHp: 1000,
    enableUpgrades: false,
    tideProvider: (tide) => ({
      tide,
      name: `R73-Test-T${tide}`,
      isBossTide: false,
      intermissionTicks: 0,
      groups: [
        {
          spec: { ...DEFAULT_ASHER_SPEC, maxHp: 999_999 },
          count: 1,
          spawnIntervalTicks: 999_999,
          startDelayTicks: 999_999,
          laneX: [TURRET_X],
        },
      ],
    }),
  });
  state.phase = 'combat';
  return state;
}

function makeAsher(overrides: Partial<Asher> & { id: number; x: number; y: number }): Asher {
  return {
    kind: 'cinder-walker',
    name: 'Test Asher',
    archetype: 'crawler',
    vx: 0,
    vy: 0,
    radius: 16,
    hp: 100,
    maxHp: 100,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0,
    speed: 30,
    contactDamage: 5,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeSlagAegis(id: number, x: number, y: number, shield: number, hp: number): Asher {
  const spec = makeDataAsherSpec('slag-aegis', 10);
  return makeAsher({
    id,
    kind: spec.id,
    name: spec.name,
    archetype: spec.archetype,
    x,
    y,
    radius: spec.radius,
    hp,
    maxHp: Math.max(hp, 50),
    shield,
    maxShield: Math.max(shield, 50),
    armor: 0,
    hardness: 0,
    baseHardness: 0,
    unshieldedHardness: 0,
    shieldBlocksPierce: true,
    speed: 0,
  });
}

function makeTerminalProjectile(
  id: number,
  overrides: Partial<Projectile>,
): Projectile {
  return {
    id,
    weaponId: 'ridgebreaker',
    x: TURRET_X,
    y: 420,
    prevX: TURRET_X,
    prevY: 420,
    vx: 0,
    vy: -1200,
    radius: 8,
    damage: 5000,
    baseDamage: 5000,
    isCrit: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 0,
    knockback: 0,
    ...overrides,
  };
}

describe('R73 Strict 5-Class Audit Fixes (D1, D2, D3, D4, D6, D7)', () => {
  describe('R73-D1: TurretState.ceaseFireTicks + isTurretHeatFlareVentReady()', () => {
    it('exports HEAT_FLARE_CEASE_FIRE_TICKS = 7 and evaluates ceaseFireTicks & FIRE_COOLDOWN_EPS cleanly', () => {
      expect(HEAT_FLARE_CEASE_FIRE_TICKS).toBe(7);

      const base: Pick<
        TurretState,
        'overheated' | 'shotsFired' | 'heat' | 'recoil' | 'fireCooldown' | 'ceaseFireTicks'
      > = {
        overheated: false,
        shotsFired: 1,
        heat: 25,
        recoil: 0,
        fireCooldown: 0.9,
      };

      expect(isTurretHeatFlareVentReady(base)).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 6 })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 7 })).toBe(true);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 20 })).toBe(true);
      expect(isTurretHeatFlareVentReady({ ...base, fireCooldown: 5e-10 })).toBe(true);

      // Fail-closed guards even with ceaseFireTicks >= 7
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, overheated: true })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, shotsFired: 0 })).toBe(false);
      // Commit #79B (R39-F1) accepts heat === 0 low-heat monotonicity; negative heat still fails closed
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, heat: 0 })).toBe(true);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, heat: -0.01 })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, recoil: 0.01 })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: Number.NaN })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: Number.POSITIVE_INFINITY })).toBe(false);
      // P2-2: non-finite fireCooldown must stay false even when ceaseFireTicks >= 7
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, fireCooldown: Number.NaN })).toBe(false);
      expect(isTurretHeatFlareVentReady({ ...base, ceaseFireTicks: 10, fireCooldown: Number.POSITIVE_INFINITY })).toBe(false);
    });

    it('P2-1/P2-2/P2-3: clears ceaseFireTicks on fastForwardSimToTide and non-finite fireCooldown, while preserving ceaseFireTicks when non-overheated killHeatRefund cools heat to 0 mid-fireCooldown (R76-D1)', () => {
      // P2-1: fastForwardSimToTide clears ceaseFireTicks
      const ffState = makeEmptyCombatState(73161, 'cinderlob');
      ffState.turret.shotsFired = 1;
      ffState.turret.heat = 20;
      ffState.turret.fireCooldown = 1.0;
      ffState.turret.ceaseFireTicks = 7;
      fastForwardSimToTide(ffState, 2);
      expect(ffState.turret.ceaseFireTicks).toBeUndefined();

      // P2-2: non-finite fireCooldown resets ceaseFireTicks in stepTurret
      const infState = makeEmptyCombatState(73162, 'cinderlob');
      infState.turret.shotsFired = 1;
      infState.turret.heat = 20;
      infState.turret.spec = { ...infState.turret.spec, coolRate: 0 };
      infState.turret.fireCooldown = Number.POSITIVE_INFINITY;
      infState.turret.ceaseFireTicks = 5;
      stepSim(infState, { aimX: TURRET_X, aimY: 260, holdFire: false });
      expect(infState.turret.ceaseFireTicks).toBeUndefined();

      // P2-3 (updated for R76-D1 / #79B heat >= 0): non-overheated kill heat refund dropping heat to 0 mid-fireCooldown preserves ceaseFireTicks & vent-ready
      const kvState = makeEmptyCombatState(73163, 'cinderlob');
      kvState.turret.shotsFired = 1;
      kvState.turret.heat = 10;
      kvState.turret.fireCooldown = 1.0;
      kvState.turret.ceaseFireTicks = 6;
      kvState.turret.spec = { ...kvState.turret.spec, coolRate: 0 };
      kvState.killHeatRefund = 25;
      const target = makeAsher({ id: kvState.nextEntityId++, x: TURRET_X, y: 360, hp: 5, maxHp: 5, speed: 0 });
      kvState.ashers.push(target);
      kvState.projectiles.push(
        makeTerminalProjectile(kvState.nextEntityId++, {
          x: TURRET_X,
          y: 390,
          prevX: TURRET_X,
          prevY: 390,
          vy: -6000,
          damage: 500,
          baseDamage: 500,
        }),
      );
      stepSim(kvState, { aimX: TURRET_X, aimY: 260, holdFire: false });
      expect(target.hp).toBeLessThanOrEqual(0);
      expect(kvState.turret.heat).toBe(0);
      expect(kvState.turret.ceaseFireTicks).toBe(7);
      expect(isTurretHeatFlareVentReady(kvState.turret)).toBe(true);
    });

    it('lets all 4 slow Tier-0 turrets (cinderlob, mawbore, ridgebreaker, tidereel) reach vent-ready in 7 cease-fire ticks and deflect heat_flare', () => {
      const slowTurrets: readonly TurretId[] = [
        'cinderlob',
        'mawbore',
        'ridgebreaker',
        'tidereel',
      ];
      for (const turretId of slowTurrets) {
        const state = makeEmptyCombatState(73100 + slowTurrets.indexOf(turretId), turretId);
        state.turret.throttleTier = 0;
        // Keep barrel warm and slow cooling for crisp assertion
        state.turret.spec = { ...state.turret.spec, coolRate: 0.1 };
        const bossSpec = makeTidebringerSpec(TIDEBRINGER_BY_ID['tidebringer-breachfang']!, 15);
        const boss: Asher = makeAsher({
          id: state.nextEntityId++,
          kind: bossSpec.id,
          name: bossSpec.name,
          archetype: bossSpec.archetype,
          x: TURRET_X,
          y: 260,
          radius: bossSpec.radius,
          hp: Math.floor(bossSpec.maxHp * 0.5),
          maxHp: bossSpec.maxHp,
          shield: 0,
          maxShield: bossSpec.maxShield,
          speed: 0,
          isBoss: true,
          formIndex: 2,
          phaseTransitionTicks: 0,
          entranceComplete: true,
          tidebringerId: 'tidebringer-breachfang',
          pressureCooldownTicks: 999,
          summonCooldownTicks: 999,
          telegraphKind: null,
          telegraphTicksLeft: 0,
          telegraphTotalTicks: 0,
        });
        state.ashers.push(boss);

        // Fire 1 shot at Tier 0
        stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: true, throttleDelta: 0 });
        expect(state.turret.shotsFired, `${turretId} fired`).toBeGreaterThanOrEqual(1);
        expect(state.turret.fireCooldown, `${turretId} Tier-0 cooldown > 0.90s`).toBeGreaterThan(0.9);
        expect((state.turret as { ceaseFireTicks?: number }).ceaseFireTicks).toBeUndefined();

        // Release fire for 6 ticks -> still not ready (recoil & ceaseFireTicks=6)
        for (let t = 0; t < 6; t += 1) {
          stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
        }
        expect((state.turret as { ceaseFireTicks?: number }).ceaseFireTicks, `${turretId} @6t`).toBe(6);
        expect(isTurretHeatFlareVentReady(state.turret), `${turretId} not ready @6t`).toBe(false);

        // 7th cease-fire tick coincides with heat_flare detonation while fireCooldown is STILL > 0.7s
        boss.telegraphKind = 'heat_flare';
        boss.telegraphTicksLeft = 1;
        boss.telegraphTotalTicks = 54;
        const heatBefore = state.turret.heat;
        const evs = stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
        const flareEv = evs.find(
          (e): e is BossAbilityEvent =>
            e.type === 'boss_ability' && e.abilityKind === 'heat_flare' && e.phase === 'trigger',
        );
        expect(state.turret.fireCooldown, `${turretId} cooldown still active on deflect`).toBeGreaterThan(0.7);
        expect(flareEv?.counterplayBreak, `${turretId} must vent-deflect inside telegraph`).toBe(true);
        expect(flareEv?.value, `${turretId} deflected flare value`).toBe(0);
        expect(state.turret.heat, `${turretId} cooled after vent-deflect`).toBeLessThan(heatBefore);
      }
    });

    it('resets ceaseFireTicks on holdFire:true mid-cooldown, clears when cooldown expires, and hashes conditionally', () => {
      const state = makeEmptyCombatState(73150, 'cinderlob');
      state.turret.throttleTier = 0;
      state.turret.spec = { ...state.turret.spec, coolRate: 0 };

      stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: true });
      for (let t = 0; t < 7; t += 1) {
        stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
      }
      const turretWithCease = state.turret as TurretState & { ceaseFireTicks?: number };
      expect(turretWithCease.ceaseFireTicks).toBe(7);
      expect(isTurretHeatFlareVentReady(state.turret)).toBe(true);

      // Conditional hash sensitivity when ceaseFireTicks > 0
      const hashAt7 = hashSimState(state);
      turretWithCease.ceaseFireTicks = 3;
      const hashAt3 = hashSimState(state);
      turretWithCease.ceaseFireTicks = undefined;
      const hashAtUndef = hashSimState(state);
      expect(hashAt7).not.toBe(hashAt3);
      expect(hashAt7).not.toBe(hashAtUndef);
      expect(hashAt3).not.toBe(hashAtUndef);
      turretWithCease.ceaseFireTicks = 7;

      // Re-pressing holdFire:true before cooldown expires clears ceaseFireTicks immediately
      const shotsBefore = state.turret.shotsFired;
      stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: true });
      expect(state.turret.shotsFired).toBe(shotsBefore);
      expect(turretWithCease.ceaseFireTicks).toBeUndefined();
      expect(isTurretHeatFlareVentReady(state.turret)).toBe(false);

      // Drain cooldown to 0 while releasing -> ceaseFireTicks clears back to undefined for golden-hash parity
      let guard = 0;
      while (state.turret.fireCooldown > 0 && guard < 200) {
        stepSim(state, { aimX: TURRET_X, aimY: 260, holdFire: false });
        guard += 1;
      }
      expect(state.turret.fireCooldown).toBe(0);
      expect(turretWithCease.ceaseFireTicks).toBeUndefined();
      const settledHash = hashSimState(state);
      delete turretWithCease.ceaseFireTicks;
      expect(settledHash).toBe(hashSimState(state));
    });
  });

  describe('R73-D2: #33 Terminal Pierce Execution must NOT bypass #7 slag-aegis tower shield', () => {
    function enableTerminalExecution(state: SimState): void {
      state.expansionMods = {
        ...(state.expansionMods ?? createDefaultExpansionCardModifiers()),
        hasTerminalExecution: true,
        terminalInitialPierceDelta: 0,
        terminalDamageMult: 1.5,
        terminalGuaranteedCrit: false,
        terminalKillPierceRefund: 1,
        terminalMaxRefundsPerProj: 2,
      };
    }

    it('blocks #33 terminal pierce refund on linear ballistic lethal hit against shielded slag-aegis (and allows unshielded)', () => {
      // Shielded slag-aegis
      const shielded = makeEmptyCombatState(73201);
      enableTerminalExecution(shielded);
      const aegis = makeSlagAegis(shielded.nextEntityId++, TURRET_X, 380, 40, 20);
      const behind = makeAsher({ id: shielded.nextEntityId++, x: TURRET_X, y: 310, hp: 500, maxHp: 500, speed: 0 });
      shielded.ashers.push(aegis, behind);
      shielded.projectiles.push(
        makeTerminalProjectile(shielded.nextEntityId++, {
          x: TURRET_X,
          y: 410,
          prevX: TURRET_X,
          prevY: 410,
          vy: -12000, // sweeps through y=380 and y=310 in a single tick
          damage: 5000,
          baseDamage: 5000,
          pierceLeft: 0,
        }),
      );

      stepSim(shielded, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(aegis.hp).toBeLessThanOrEqual(0);
      expect(behind.hp, 'behind asher must NOT be damaged through shielded slag-aegis').toBe(500);

      // Control: unshielded slag-aegis DOES grant #33 terminal pierce refund
      const unshielded = makeEmptyCombatState(73202);
      enableTerminalExecution(unshielded);
      const openAegis = makeSlagAegis(unshielded.nextEntityId++, TURRET_X, 380, 0, 20);
      const behindOpen = makeAsher({ id: unshielded.nextEntityId++, x: TURRET_X, y: 310, hp: 500, maxHp: 500, speed: 0 });
      unshielded.ashers.push(openAegis, behindOpen);
      unshielded.projectiles.push(
        makeTerminalProjectile(unshielded.nextEntityId++, {
          x: TURRET_X,
          y: 410,
          prevX: TURRET_X,
          prevY: 410,
          vy: -12000,
          damage: 5000,
          baseDamage: 5000,
          pierceLeft: 0,
        }),
      );

      stepSim(unshielded, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(openAegis.hp).toBeLessThanOrEqual(0);
      expect(behindOpen.hp, 'unshielded slag-aegis kill must refund #33 terminal pierce').toBeLessThan(500);
    });

    it('blocks #33 terminal pierce refund on returning_blade outbound lethal hit against shielded slag-aegis', () => {
      const state = makeEmptyCombatState(73203, 'tidereel');
      enableTerminalExecution(state);
      const aegis = makeSlagAegis(state.nextEntityId++, TURRET_X, 380, 40, 20);
      const behind = makeAsher({ id: state.nextEntityId++, x: TURRET_X, y: 320, hp: 500, maxHp: 500, speed: 0 });
      state.ashers.push(aegis, behind);
      const blade = makeTerminalProjectile(state.nextEntityId++, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: 'outbound',
        x: TURRET_X,
        y: 410,
        prevX: TURRET_X,
        prevY: 410,
        targetX: TURRET_X,
        targetY: 200,
        vy: -9000,
        damage: 5000,
        baseDamage: 5000,
        pierceLeft: 0,
        hoverTicksLeft: 0,
        returnDamageMult: 1.34,
      });
      state.projectiles.push(blade);

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(aegis.hp).toBeLessThanOrEqual(0);
      expect(blade.terminalRefundsUsed ?? 0).toBe(0);
      expect(behind.hp, 'outbound returning_blade must NOT pierce past shielded slag-aegis').toBe(500);
    });

    it('blocks #33 terminal pierce refund on returning_blade hover lethal hit against shielded slag-aegis', () => {
      const state = makeEmptyCombatState(73204, 'tidereel');
      enableTerminalExecution(state);
      const aegis = makeSlagAegis(state.nextEntityId++, TURRET_X, 380, 40, 20);
      const second = makeAsher({ id: state.nextEntityId++, x: TURRET_X + 6, y: 380, hp: 500, maxHp: 500, speed: 0 });
      state.ashers.push(aegis, second);
      const blade = makeTerminalProjectile(state.nextEntityId++, {
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        bladePhase: 'hover',
        x: TURRET_X,
        y: 380,
        prevX: TURRET_X,
        prevY: 380,
        vx: 0,
        vy: 0,
        radius: 20,
        damage: 5000,
        baseDamage: 5000,
        pierceLeft: 0,
        hoverTicksLeft: 5,
        returnDamageMult: 1.34,
      });
      state.projectiles.push(blade);

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(aegis.hp).toBeLessThanOrEqual(0);
      expect(blade.terminalRefundsUsed ?? 0).toBe(0);
      expect(second.hp, 'hover returning_blade must NOT hit second asher after shielded slag-aegis').toBe(500);
    });
  });

  describe('R73-D3: Bidirectional Scene <-> PhaserDamageNumberRenderer 340ms bright lockstep', () => {
    it('notifies damageNumberRenderer(340) on scene bright bursts (ring, spark, chainSweep, splitter) and clears flag after render', () => {
      const s = createTestScene(73301);
      try {
        const notifySpy = vi.spyOn(s.damageNumberRenderer, 'notifyExternalBrightBurst');

        // 1. Hit impact ring bright onset -> notifies damageNumberRenderer before render
        expect(s.acquireHitImpactRingBright(10)).toBe(true);
        s.damageNumberPool.spawn({ x: TURRET_X, y: 360, amount: 120, isCrit: true, targetId: '1' });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.damageNumberRenderer.globalBrightCooldownRemainingMs).toBe(
          DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS,
        );
        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(false);

        // Next frame with no scene bright burst does NOT re-notify
        notifySpy.mockClear();
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).not.toHaveBeenCalled();

        // 2. Spark bright onset
        s.damageNumberRenderer.clear();
        s.sparkBrightCooldownMs = 0;
        expect(s.acquireSparkBright(20)).toBe(true);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        // 3. Chain sweep bright onset
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.chainSweepBrightCooldownMs = 0;
        s.spawnChainSweep({
          active: true,
          count: 3,
          anchorX: TURRET_X,
          anchorY: 360,
          tier: 1,
          label: '3x',
          intensity: 1,
          chainPoints: [
            { x: TURRET_X - 20, y: 360 },
            { x: TURRET_X, y: 350 },
            { x: TURRET_X + 20, y: 340 },
          ],
        });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);

        // 4. hordeSpecialFx bright splitter rupture onset
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.hordeSpecialFx.reset();
        s.triggerTaggedSplitterRupture(270, 340, 16, 2, false);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);

        // 4b. hordeSpecialFx bright acid-spit impact onset during updateVisualEffects
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, 740, s.accessibility, 'acid');
        // Advance close to impact (160ms < 171ms trigger), verify no false notification yet
        for (let step = 0; step < 4; step += 1) {
          s.updateVisualEffects(40, 40, 0);
        }
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).not.toHaveBeenCalled();
        // Cross 171ms threshold -> bright impact splash opens -> notifies damageNumberRenderer(340)
        s.updateVisualEffects(20, 20, 0);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        // 4c. Muzzle flash bright onset from a 'fire' SimEvent
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.muzzleFlashBrightCooldownMs = 0;
        s.consumeSimEvents([
          {
            type: 'fire',
            tick: 25,
            weaponId: s.sim.turret.spec.id,
            muzzleX: TURRET_X,
            muzzleY: 820,
            angle: -Math.PI / 2,
            heatRatio: 0.25,
            inRedline: false,
            delivery: 'rapid_stream',
          },
        ]);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        // 5. Reset clears pending flag so stale bright burst never leaks across run reset
        notifySpy.mockClear();
        s.hitImpactRingBrightCooldownMs = 0;
        expect(s.acquireHitImpactRingBright(30)).toBe(true);
        s.resetTransientWorldFxPools();
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy).not.toHaveBeenCalled();
      } finally {
        shutdownTestScene(s);
      }
    });

    it('clamps hitImpactRing/spark/chainSweep/muzzleFlash/flank/overheatUnlock/bossLawSweep/deflectedBolt cooldowns with NaN/Infinity recovery and notifies shatter/collapse pools', () => {
      const s = createTestScene(73302);
      try {
        s.hitImpactRingBrightCooldownMs = Number.NaN;
        s.sparkBrightCooldownMs = Number.POSITIVE_INFINITY;
        s.chainSweepBrightCooldownMs = Number.NEGATIVE_INFINITY;
        s.muzzleFlashBrightCooldownMs = 0;
        s.bossFlankCueBrightCooldownMs = 0;
        s.overheatUnlockBrightCooldownMs = 0;
        s.bossLawSweepBrightCooldownMs = 0;
        s.aegisDeflectedBoltBrightCooldownMs = 500; // finite > 340 must be preserved
        s.expansionBrightCooldownMs = 0; // must NOT be mutated (preserves hasActiveExpansionBrightOwner invariant)
        const shatterSpy = vi.spyOn(s.ashlingShatterPool, 'notifyExternalBrightBurst');
        const collapseSpy = vi.spyOn(s.ashlingAuraCollapsePool, 'notifyExternalBrightBurst');
        s.damageNumberRenderer.clear();

        s.damageNumberPool.spawn({ x: TURRET_X, y: 360, amount: 250, isCrit: true, targetId: '42' });
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);

        expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(true);
        expect(s.hitImpactRingBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.sparkBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.chainSweepBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.muzzleFlashBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.bossFlankCueBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.overheatUnlockBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.bossLawSweepBrightCooldownMs).toBe(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(500);
        expect(s.expansionBrightCooldownMs).toBe(0);
        expect(shatterSpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
        expect(collapseSpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);
      } finally {
        shutdownTestScene(s);
      }
    });

    it('P1-2: notifies damageNumberRenderer(340) from acquireExpansionBright, pre-aged vacuumLane, acquireBossFlankCueBright, overheatUnlock, bossLawSweep, and aegisDeflectedBolt', () => {
      const s = createTestScene(73303);
      try {
        const notifySpy = vi.spyOn(s.damageNumberRenderer, 'notifyExternalBrightBurst');

        // 1. acquireExpansionBright
        s.expansionBrightCooldownMs = 0;
        expect(s.acquireExpansionBright(0, 10, 1)).toBe(true);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'acquireExpansionBright must notify').toHaveBeenCalledTimes(1);
        expect(notifySpy).toHaveBeenCalledWith(DAMAGE_NUMBER_BRIGHT_COOLDOWN_MS);

        // 2. pre-aged vacuumLane bright grant
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.expansionBrightCooldownMs = 0;
        s.vacuumLaneBrightCooldownMs = 0;
        s.sim.tick = 100;
        s.syncVacuumLaneBrightStates([
          {
            id: 901,
            x0: TURRET_X,
            y0: 200,
            x1: TURRET_X,
            y1: 600,
            halfWidthPx: 40,
            remainingTicks: 30,
            maxTicks: 60, // elapsedTicks = 30 -> 500ms >= 340ms, tickDelta = 30 >= 20
            createdAtTick: 70,
          },
        ]);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'pre-aged vacuumLane must notify').toHaveBeenCalledTimes(1);

        // 3. acquireBossFlankCueBright
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.bossFlankCueBrightCooldownMs = 0;
        expect(s.acquireBossFlankCueBright(105)).toBe(true);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'acquireBossFlankCueBright must notify').toHaveBeenCalledTimes(1);

        // 4. overheatUnlockBrightCooldownMs (keep hitImpactRingBrightCooldownMs=340 to isolate overheatUnlock!)
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.overheatUnlockBrightCooldownMs = 0;
        s.overheatRecoveryFx.clear();
        s.hitImpactRingBrightCooldownMs = 340;
        s.consumeSimEvents([{ type: 'overheat', tick: 110, entered: false }]);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'overheatUnlock must notify even when hitImpactRing is throttled').toHaveBeenCalledTimes(1);

        // 5. bossLawSweepBrightCooldownMs
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.bossLawSweepBrightCooldownMs = 0;
        s.hitImpactRingBrightCooldownMs = 340;
        s.sparkBrightCooldownMs = 340;
        s.consumeSimEvents([
          {
            type: 'boss_ability',
            tick: 115,
            targetId: 1,
            kind: 'tidebringer-ashencrown',
            abilityKind: 'rule_override',
            phase: 'trigger',
            x: TURRET_X,
            y: 260,
            value: 2,
          },
        ]);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'bossLawSweep must notify').toHaveBeenCalledTimes(1);

        // 6. aegisDeflectedBoltBrightCooldownMs
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.aegisDeflectedBoltBrightCooldownMs = 0;
        s.externalAegisDeflectedBoltBrightLockMs = 0;
        expect(s.spawnAegisDeflectedBolt(TURRET_X, 340, TURRET_X + 80, 260)).toBe(true);
        s.frameDamageNumberStrobeDtMs = 16;
        s.renderWorld(1);
        expect(notifySpy, 'aegisDeflectedBolt must notify').toHaveBeenCalledTimes(1);

        // P2-4: thrown frame inside renderWorld() still clears sceneBrightOpenedThisFrame in finally
        notifySpy.mockClear();
        s.damageNumberRenderer.clear();
        s.sceneBrightOpenedThisFrame = true;
        const origRender = s.damageNumberRenderer.render.bind(s.damageNumberRenderer);
        const throwSpy = vi.spyOn(s.damageNumberRenderer, 'render').mockImplementationOnce(() => {
          s.sceneBrightOpenedThisFrame = true;
          throw new Error('simulated renderWorld fault');
        });
        expect(() => s.renderWorld(1)).toThrow('simulated renderWorld fault');
        throwSpy.mockRestore();
        expect(s.sceneBrightOpenedThisFrame).toBe(false);
        notifySpy.mockClear();
        origRender([], [], 1, 16);
        s.renderWorld(1);
        expect(notifySpy).not.toHaveBeenCalled();
      } finally {
        shutdownTestScene(s);
      }
    });
  });

  describe('R73-D4: dampClosingVacuumPullOverlap includes bosses in inner loop', () => {
    it('damps non-boss lateral vacuum pull closing into a boss flank instead of compressing past 0.90*sumR', () => {
      const state = makeEmptyCombatState(73401);
      const bossRadius = 40;
      const minionRadius = 16;
      const sumR = bossRadius + minionRadius; // 56
      const targetDist = sumR * 0.9; // 50.4

      const boss = makeAsher({
        id: state.nextEntityId++,
        kind: 'tidebringer-breachfang',
        name: 'Boss',
        archetype: 'warden',
        x: TURRET_X,
        y: 360,
        radius: bossRadius,
        hp: 50_000,
        maxHp: 50_000,
        speed: 0,
        isBoss: true,
        entranceComplete: true,
      });
      // Start exactly at 0.90 * sumR to the right of boss; vacuum lane pulls left toward boss x
      const startX = TURRET_X + targetDist;
      const minion = makeAsher({
        id: state.nextEntityId++,
        kind: 'cinder-walker',
        x: startX,
        y: 360,
        vy: 18,
        speed: 18,
        radius: minionRadius,
        hp: 500,
        maxHp: 500,
      });
      state.ashers.push(boss, minion);
      state.expansionMods = {
        ...(state.expansionMods ?? createDefaultExpansionCardModifiers()),
        hasVacuumSlipstream: true,
        vacuumPullSpeedRoadUnitsPerSec: 360,
      };
      state.vacuumLanes = [
        {
          id: 1,
          x0: TURRET_X,
          y0: 120,
          x1: TURRET_X,
          y1: 720,
          halfWidthPx: 140,
          remainingTicks: 30,
          maxTicks: 30,
          createdAtTick: 0,
        },
      ];

      stepSim(state, { aimX: TURRET_X, aimY: 200, holdFire: false });
      expect(boss.x).toBe(TURRET_X);
      expect(
        minion.x,
        'minion must not be pulled laterally inside 0.90*sumR of boss',
      ).toBeGreaterThanOrEqual(startX - 1e-6);

      const engineSrc = readFileSync(resolve(process.cwd(), 'src/sim/engine.ts'), 'utf8');
      const fnStart = engineSrc.indexOf('function dampClosingVacuumPullOverlap(');
      const fnSlice = engineSrc.slice(fnStart, fnStart + 2200);
      expect(fnSlice).not.toContain('if (b.hp <= 0 || b.isBoss)');
    });
  });

  describe('R73-D6: Conditionally hash asher.lastStunWakeTick', () => {
    it('leaves hash unchanged for undefined/-1 and differentiates distinct non-negative lastStunWakeTick values', () => {
      const state = makeEmptyCombatState(73601);
      const asher = makeAsher({ id: state.nextEntityId++, x: TURRET_X, y: 340 });
      state.ashers.push(asher);

      const hUndef = hashSimState(state);
      asher.lastStunWakeTick = -1;
      expect(hashSimState(state)).toBe(hUndef);

      asher.lastStunWakeTick = 0;
      const h0 = hashSimState(state);
      expect(h0).not.toBe(hUndef);

      asher.lastStunWakeTick = 12;
      const h12 = hashSimState(state);
      expect(h12).not.toBe(hUndef);
      expect(h12).not.toBe(h0);

      asher.lastStunWakeTick = 13;
      const h13 = hashSimState(state);
      expect(h13).not.toBe(h12);
    });
  });

  describe('R73-D7: AshtideScene merge-integration alignments (wakeLeadPx & getLastTriggeredSplitBurst)', () => {
    it('6a: writeNonBossBarClearances aligns wakeLeadPx with renderWorld for Bulwark-protected ashers and Warders under Law-2 surge', () => {
      const s = createTestScene(73701);
      try {
        // Place enraged non-boss with bossLawBadgeVisible=true (overlayMinY=131, barSafeTopY=147)
        // and shield>0 so its overhead bar flips below while chevrons stay unclipped above overlayMinY.
        const renderX = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
        const renderY = 178;
        const radius = 16;
        s.bossLawBadgeVisible = true;

        const enragedAsher = makeAsher({
          id: 7001,
          x: renderX,
          y: renderY,
          radius,
          hp: 40,
          maxHp: 100,
          shield: 50,
          maxShield: 50,
          enraged: true,
        });
        s.sim.ashers.push(enragedAsher);

        const unprotectedNoLaw: BarClearanceOut = {};
        s.activeLaw2TempoSurge = false;
        s.activeBulwarkEmitterCount = 0;
        s.writeNonBossBarClearances(enragedAsher, renderX, renderY, unprotectedNoLaw);
        expect(unprotectedNoLaw.entityTopClearancePx).toBe(29);

        // Case 1: Bulwark-protected enraged non-boss (no Law-2) MUST use wakeLeadPx=13.5 (ceil(30.1)=31 vs ceil(28.6)=29)
        s.activeBulwarkEmitterCount = 1;
        s.bulwarkEmitterPool[0] = {
          id: 9999,
          simX: renderX,
          simY: renderY + 20,
          radiusSq: 120 * 120,
          dr: 0.3,
        };
        const bulwarkProtected: BarClearanceOut = {};
        s.writeNonBossBarClearances(enragedAsher, renderX, renderY, bulwarkProtected);
        expect(bulwarkProtected.entityTopClearancePx).toBe(31);

        // Case 2: Enraged Bulwark emitter (bulwarkAura !== undefined) under Law-2 with no external protection MUST use wakeLeadPx=12 (29), NOT 13.5 (31)
        const warderEnraged = makeAsher({
          id: 7002,
          kind: 'bulwark-warder',
          x: renderX,
          y: renderY,
          radius,
          hp: 40,
          maxHp: 100,
          shield: 50,
          maxShield: 50,
          enraged: true,
          bulwarkAura: { radius: 120, damageReduction: 0.3 },
        });
        s.activeBulwarkEmitterCount = 0;
        s.activeLaw2TempoSurge = true;
        const warderLaw2: BarClearanceOut = {};
        s.writeNonBossBarClearances(warderEnraged, renderX, renderY, warderLaw2);
        expect(warderLaw2.entityTopClearancePx).toBe(29);

        // Control: non-emitter enraged under Law-2 gets wakeLeadPx=13.5 (31)
        const normalLaw2: BarClearanceOut = {};
        s.writeNonBossBarClearances(enragedAsher, renderX, renderY, normalLaw2);
        expect(normalLaw2.entityTopClearancePx).toBe(31);
      } finally {
        shutdownTestScene(s);
      }
    });

    it('6b: triggerTaggedSplitterRupture tags the exact slot returned by getLastTriggeredSplitBurst() when bright-preserving eviction skips Slot 0', () => {
      const s = createTestScene(73702);
      try {
        s.hordeSpecialFx.reset();

        // Fill all 12 split slots at progress=0 at identical (270, 340, splitCount=2), all non-brood.
        // Slot 0 is bright=true (seq=1); slots 1..11 are throttled bright=false (seq=2..12).
        s.triggerTaggedSplitterRupture(270, 340, 16, 2, false);
        const brightSlot0 = s.hordeSpecialFx.getLastTriggeredSplitBurst();
        expect(brightSlot0).not.toBeNull();
        expect(brightSlot0!.bright).toBe(true);

        // Advance tiny dt? Keep progress=0 so all 12 tie on progress=0, x, y, splitCount!
        for (let i = 1; i < MAX_SPLIT_POD_BURSTS; i += 1) {
          s.triggerTaggedSplitterRupture(270, 340, 16, 2, false);
        }
        expect(s.hordeSpecialFx.getActiveSplitsView()).toHaveLength(MAX_SPLIT_POD_BURSTS);

        // Wait: consumeBrightBurst shares same clockMs unless clockMs advances; advance 0? No, check bright count!
        const splitsBefore = s.hordeSpecialFx.getActiveSplitsView();
        const nonBrightBefore = splitsBefore.filter((b) => !b.bright);
        if (nonBrightBefore.length === 0) {
          // Same-clockMs co-burst marks first batch bright only if poolCooldownMs===0;
          // triggerSplitterRupture sets splitBrightCdMs=340 on slot 0 so slots 1..11 are ALREADY bright=false!
          throw new Error('Expected slots 1..11 to be throttled (!bright)');
        }

        // 13th trigger: throttled (!bright) cinder-brood at IDENTICAL (270, 340, splitCount=2).
        // Bright-preserving pool keeps brightSlot0 and evicts oldest !bright slot (Slot 1).
        s.triggerTaggedSplitterRupture(270, 340, 16, 2, true);
        const writtenBurst = s.hordeSpecialFx.getLastTriggeredSplitBurst();
        expect(writtenBurst).not.toBeNull();
        expect(writtenBurst).not.toBe(brightSlot0);
        expect(
          s.isCinderBroodSplitBurst(brightSlot0!),
          'preserved bright fissure-husk Slot 0 must NOT be mistagged as cinder-brood',
        ).toBe(false);
        expect(
          s.isCinderBroodSplitBurst(writtenBurst!),
          'evicted/overwritten Slot 1 returned by getLastTriggeredSplitBurst() MUST be tagged as cinder-brood',
        ).toBe(true);
      } finally {
        shutdownTestScene(s);
      }
    });
  });
});
