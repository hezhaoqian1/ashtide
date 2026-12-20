import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  TURRET_X,
  TURRET_Y,
  createSimState,
  turretDefToCreateSimOptions,
  type FireEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

type TurretId = keyof typeof TURRET_BY_ID;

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
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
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

type CrossPoolOrigin =
  | 'shatter'
  | 'collapse'
  | 'horde'
  | 'boss'
  | 'boss_flank'
  | 'boss_backwash'
  | 'boss_law'
  | 'boss_death'
  | 'aegis'
  | 'hitflash'
  | 'scene_fx'
  | 'expansion'
  | 'overheat'
  | 'armorDeflect'
  | 'knockback'
  | 'muzzleFlash'
  | 'chainSweep';

interface ChainSweepSlot {
  active: boolean;
  bright: boolean;
}

interface Batch2bSlot {
  active: boolean;
  bright: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  overheatMisfireCooldownMs: number;
  overheatMisfireTwitchMs: number;
  overheatMisfireTapMs: number;
  manualCoolSteamCooldownMs: number;
  manualCoolBarrelTwitchMs: number;
  manualCoolEngageMs: number;
  spitLockMs: number;
  externalSceneBrightLockMs: number;
  externalExpansionBrightLockMs: number;
  externalExpansionBrightLockJustHealed: boolean;
  sceneBrightBurstTick: number;
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  chainSweepBrightCooldownMs: number;
  chainSweepBrightBurstTick: number;
  chainSweepBrightBurstState: boolean;
  muzzleFlashBrightCooldownMs: number;
  muzzleFlash: { bright: boolean; remainingMs: number; totalMs: number };
  expansionBrightCooldownMs: number;
  expansionBrightBurstTick: number;
  expansionBrightBurstState: boolean;
  arcChainBrightCooldownMs: number;
  arcChainBrightBurstTick: number;
  arcChainBrightBurstState: boolean;
  batch2bBrightCooldownMs: number;
  batch2bBrightBurstTick: number;
  batch2bBrightBurstState: boolean;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  bossFlankCueBrightBurstTick: number;
  bossFlankCueBrightBurstState: number | boolean;
  bossLawSweepBrightBurstTick: number;
  bossLawSweepBrightBurstState: number | boolean;
  chainSweeps: ChainSweepSlot[];
  furnaceBlastFxPool: Batch2bSlot[];
  resonanceCraterFxPool: Batch2bSlot[];
  capacitorStrikeFxPool: Batch2bSlot[];
  slagMineBlastFxPool: Batch2bSlot[];
  frameDamageNumberStrobeDtMs: number;
  sceneBrightOpenedThisFrame: boolean;
  damageNumberPool: {
    clear: () => void;
    spawn: (opts: {
      x: number;
      y: number;
      damage: number;
      isCrit: boolean;
      armorMitigated: boolean;
      targetId: string;
    }) => void;
  };
  damageNumberRenderer: {
    clear: () => void;
    openedBrightBurstThisFrame: boolean;
  };
  soundEngine: {
    playOverheatMisfireClick: () => void;
  };
  touchTracker: {
    isCoolPadHeld: () => boolean;
  };
  spaceKey: { isDown: boolean } | null;
  input: { emit: (ev: string, ...args: unknown[]) => void };
  events: { emit: (ev: string) => void };
  notifyCrossPoolBrightBurstOpened: (
    origin: CrossPoolOrigin,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
  ) => void;
  isSceneBrightLocked: (safeTick: number) => boolean;
  clearSceneBurstCaches: () => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  canEmitBrightSpark: (tick: number) => boolean;
  spawnChainSweep: (cluster: {
    count: number;
    centroidX: number;
    centroidY: number;
    radiusPx: number;
    tier: 'double' | 'sweep' | 'clean';
  }) => void;
  resolveArcChainBright: (tick: number) => boolean;
  acquireBatch2bBurstBright: (poolCooldownMs: number, tick: number) => boolean;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  openArmory: (initialTab?: number) => void;
  update: (time: number, delta: number) => void;
}

const activeScenes: AshtideScene[] = [];

function mountScene(seed: number, turretId: TurretId = 'ashrain'): SceneProbe {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as SceneProbe;
  const spec = TURRET_BY_ID[turretId];
  s.sim = createSimState(seed, turretDefToCreateSimOptions(spec));
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.tick = 700;
  s.sim.ashers = [];
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: true,
    reducedMotion: false,
  };
  return s;
}

function makeFireEvent(tick: number): FireEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ashrain',
    muzzleX: TURRET_X,
    muzzleY: TURRET_Y,
    angle: -Math.PI / 2,
    heatRatio: 0.4,
    inRedline: false,
    delivery: 'rapid_stream',
  };
}

function makeChainCluster() {
  return {
    count: 4,
    centroidX: TURRET_X,
    centroidY: 380,
    radiusPx: 64,
    tier: 'sweep' as const,
  };
}

function makeMousePointer(x: number, y: number, leftDown: boolean, button = 0) {
  return {
    id: 1,
    x,
    y,
    worldX: x,
    worldY: y,
    button,
    pointerType: 'mouse',
    wasTouch: false,
    wasCanceled: false,
    leftButtonDown: () => leftDown,
    rightButtonDown: () => false,
  };
}

function resetSceneChannels(s: SceneProbe): void {
  s.resetTransientWorldFxPools(false);
  s.spitLockMs = 0;
  s.externalSceneBrightLockMs = 0;
  s.externalExpansionBrightLockMs = 0;
  s.externalExpansionBrightLockJustHealed = false;
  s.hitImpactRingBrightCooldownMs = 0;
  s.sparkBrightCooldownMs = 0;
  s.chainSweepBrightCooldownMs = 0;
  s.muzzleFlashBrightCooldownMs = 0;
  s.expansionBrightCooldownMs = 0;
  s.arcChainBrightCooldownMs = 0;
  s.batch2bBrightCooldownMs = 0;
  s.furnaceBlastBrightCooldownMs = 0;
  s.resonanceCraterBrightCooldownMs = 0;
  s.capacitorStrikeBrightCooldownMs = 0;
  s.slagMineBlastBrightCooldownMs = 0;
  s.clearSceneBurstCaches();
}

const CORRUPT_VALUES = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  -50,
] as const;

const CORRUPT_OR_OVERCAP = [...CORRUPT_VALUES, 460] as const;

afterEach(() => {
  vi.restoreAllMocks();
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    try {
      scene.events.emit('shutdown');
    } catch {
      // ignore teardown issues
    }
  }
});

// ---------------------------------------------------------------------------
// Suite 1: R137-1 [P1] Missed Burst-Cache Invalidation on Corrupt/Over-Cap
// ---------------------------------------------------------------------------

describe('R137-1 [P1]: burst-cache invalidation on corrupt/over-cap cooldowns in notifyCrossPoolBrightBurstOpened & ring/spark cross-raises', () => {
  it('1.1 invalidates chainSweepBrightBurstTick/State on corrupt/over-cap chainSweepBrightCooldownMs while preserving finite >340', () => {
    const s = mountScene(13711);

    for (const bad of CORRUPT_OR_OVERCAP) {
      resetSceneChannels(s);
      s.sim.tick = 710;
      s.chainSweepBrightCooldownMs = bad;
      s.chainSweepBrightBurstTick = 710;
      s.chainSweepBrightBurstState = true;

      s.notifyCrossPoolBrightBurstOpened('scene_fx', false, false, 710);
      expect(
        s.chainSweepBrightBurstTick,
        `chainSweep bad=${String(bad)} clears burstTick`,
      ).toBe(-1);
      expect(
        s.chainSweepBrightBurstState,
        `chainSweep bad=${String(bad)} clears burstState`,
      ).toBe(false);
      expect(
        s.chainSweepBrightCooldownMs,
        `chainSweep bad=${String(bad)} heals corrupt->340 or preserves 460`,
      ).toBe(bad === 460 ? 460 : 340);

      // Same-tick spawnChainSweep must NOT bypass via stale cache
      for (const sw of s.chainSweeps) sw.active = false;
      s.spawnChainSweep(makeChainCluster());
      expect(
        s.chainSweeps.find((sw) => sw.active)?.bright,
        `chainSweep bad=${String(bad)} stays throttled on tick 710`,
      ).toBe(false);
    }

    // Delayed spit impact with finite >340 (460) also clears stale burst cache while preserving 460
    resetSceneChannels(s);
    s.chainSweepBrightCooldownMs = 460;
    s.chainSweepBrightBurstTick = 711;
    s.chainSweepBrightBurstState = true;
    s.notifyCrossPoolBrightBurstOpened('horde', false, true, 711);
    expect(s.chainSweepBrightBurstTick).toBe(-1);
    expect(s.chainSweepBrightBurstState).toBe(false);
    expect(s.chainSweepBrightCooldownMs).toBe(460);
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.chainSweepBrightCooldownMs).toBe(240);
  });

  it('1.2 invalidates expansion/arcChain/batch2b burst caches on corrupt/over-cap externalExpansionBrightLockMs OR delayed spit impact', () => {
    const s = mountScene(13712);

    for (const bad of CORRUPT_OR_OVERCAP) {
      resetSceneChannels(s);
      s.externalExpansionBrightLockMs = bad;
      s.expansionBrightBurstTick = 712;
      s.expansionBrightBurstState = true;
      s.arcChainBrightBurstTick = 712;
      s.arcChainBrightBurstState = true;
      s.batch2bBrightBurstTick = 712;
      s.batch2bBrightBurstState = true;

      s.notifyCrossPoolBrightBurstOpened('scene_fx', false, false, 712);
      expect(s.externalExpansionBrightLockMs).toBe(bad === 460 ? 460 : 340);
      expect([
        s.expansionBrightBurstTick,
        s.expansionBrightBurstState,
        s.arcChainBrightBurstTick,
        s.arcChainBrightBurstState,
        s.batch2bBrightBurstTick,
        s.batch2bBrightBurstState,
      ], `extExp bad=${String(bad)} clears all 3 expansion burst caches`).toEqual([
        -1, false, -1, false, -1, false,
      ]);
    }

    // Valid 0 + delayed spit impact MUST also invalidate all 3 expansion burst caches
    resetSceneChannels(s);
    s.externalExpansionBrightLockMs = 0;
    s.expansionBrightBurstTick = 713;
    s.expansionBrightBurstState = true;
    s.arcChainBrightBurstTick = 713;
    s.arcChainBrightBurstState = true;
    s.batch2bBrightBurstTick = 713;
    s.batch2bBrightBurstState = true;

    s.notifyCrossPoolBrightBurstOpened('horde', false, true, 713);
    expect(s.externalExpansionBrightLockMs).toBe(340);
    expect([
      s.expansionBrightBurstTick,
      s.expansionBrightBurstState,
      s.arcChainBrightBurstTick,
      s.arcChainBrightBurstState,
      s.batch2bBrightBurstTick,
      s.batch2bBrightBurstState,
    ]).toEqual([-1, false, -1, false, -1, false]);
  });

  it('1.3 invalidates hitImpactRing & spark burst caches on corrupt/over-cap across horde, muzzleFlash & chainSweep origins', () => {
    const s = mountScene(13713);

    for (const origin of ['horde', 'muzzleFlash', 'chainSweep'] as const) {
      for (const bad of CORRUPT_OR_OVERCAP) {
        resetSceneChannels(s);
        s.hitImpactRingBrightCooldownMs = bad;
        s.hitImpactRingBrightBurstTick = 714;
        s.hitImpactRingBrightBurstState = true;
        s.sparkBrightCooldownMs = bad;
        s.sparkBrightBurstTick = 714;
        s.sparkBrightBurstState = true;

        s.notifyCrossPoolBrightBurstOpened(origin, false, false, 714);
        expect(
          [
            s.hitImpactRingBrightCooldownMs,
            s.hitImpactRingBrightBurstTick,
            s.hitImpactRingBrightBurstState,
            s.sparkBrightCooldownMs,
            s.sparkBrightBurstTick,
            s.sparkBrightBurstState,
          ],
          `origin=${origin} bad=${String(bad)} clears ring & spark caches`,
        ).toEqual([
          bad === 460 ? 460 : 340,
          -1,
          false,
          bad === 460 ? 460 : 340,
          -1,
          false,
        ]);

        // Same-tick ring & spark gates must NOT bypass via stale burst caches
        expect(s.acquireHitImpactRingBright(714), `${origin}/${String(bad)} ring blocked`).toBe(false);
        expect(s.canEmitBrightSpark(714), `${origin}/${String(bad)} canEmitSpark blocked`).toBe(false);
        expect(s.acquireSparkBright(714), `${origin}/${String(bad)} spark blocked`).toBe(false);
      }
    }
  });

  it('1.4 invalidates hitImpactRing, spark & chainSweep burst caches on corrupt/over-cap externalSceneBrightLockMs', () => {
    const s = mountScene(13714);

    for (const bad of CORRUPT_OR_OVERCAP) {
      resetSceneChannels(s);
      s.sim.tick = 715;
      s.externalSceneBrightLockMs = bad;
      s.hitImpactRingBrightCooldownMs = 340;
      s.hitImpactRingBrightBurstTick = 715;
      s.hitImpactRingBrightBurstState = true;
      s.sparkBrightCooldownMs = 340;
      s.sparkBrightBurstTick = 715;
      s.sparkBrightBurstState = true;
      s.chainSweepBrightCooldownMs = 340;
      s.chainSweepBrightBurstTick = 715;
      s.chainSweepBrightBurstState = true;

      s.notifyCrossPoolBrightBurstOpened('hitflash', false, false, 715);
      expect(s.externalSceneBrightLockMs).toBe(bad === 460 ? 460 : 340);
      expect([
        s.hitImpactRingBrightBurstTick,
        s.hitImpactRingBrightBurstState,
        s.sparkBrightBurstTick,
        s.sparkBrightBurstState,
        s.chainSweepBrightBurstTick,
        s.chainSweepBrightBurstState,
      ], `externalSceneBrightLockMs bad=${String(bad)} clears all 3 scene caches`).toEqual([
        -1, false, -1, false, -1, false,
      ]);

      expect(s.acquireHitImpactRingBright(715)).toBe(false);
      expect(s.canEmitBrightSpark(715)).toBe(false);
      expect(s.acquireSparkBright(715)).toBe(false);
      for (const sw of s.chainSweeps) sw.active = false;
      s.spawnChainSweep(makeChainCluster());
      expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(false);
    }
  });

  it('1.5 invalidates sibling burst cache on corrupt/over-cap cross-raise between acquireHitImpactRingBright & acquireSparkBright', () => {
    const s = mountScene(13715);

    for (const bad of CORRUPT_OR_OVERCAP) {
      // Ring acquires bright -> cross-raises corrupt/over-cap spark
      resetSceneChannels(s);
      s.hitImpactRingBrightCooldownMs = 0;
      s.sparkBrightCooldownMs = bad;
      s.sparkBrightBurstTick = 720;
      s.sparkBrightBurstState = true;

      expect(s.acquireHitImpactRingBright(720)).toBe(true);
      expect(s.sparkBrightCooldownMs).toBe(bad === 460 ? 460 : 340);
      expect(s.sparkBrightBurstTick, `ring->spark bad=${String(bad)} clears burstTick`).toBe(-1);
      expect(s.sparkBrightBurstState, `ring->spark bad=${String(bad)} clears burstState`).toBe(false);
      expect(s.canEmitBrightSpark(720)).toBe(false);
      expect(s.acquireSparkBright(720)).toBe(false);

      // Spark acquires bright -> cross-raises corrupt/over-cap ring
      resetSceneChannels(s);
      s.sparkBrightCooldownMs = 0;
      s.hitImpactRingBrightCooldownMs = bad;
      s.hitImpactRingBrightBurstTick = 721;
      s.hitImpactRingBrightBurstState = true;

      expect(s.acquireSparkBright(721)).toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBe(bad === 460 ? 460 : 340);
      expect(s.hitImpactRingBrightBurstTick, `spark->ring bad=${String(bad)} clears burstTick`).toBe(-1);
      expect(s.hitImpactRingBrightBurstState, `spark->ring bad=${String(bad)} clears burstState`).toBe(false);
      expect(s.acquireHitImpactRingBright(721)).toBe(false);
    }

    // Control: valid 0 sibling preserves same-tick co-burst
    resetSceneChannels(s);
    expect(s.acquireHitImpactRingBright(722)).toBe(true);
    expect(s.sparkBrightBurstTick).toBe(722);
    expect(s.sparkBrightBurstState).toBe(true);
    expect(s.acquireSparkBright(722)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: R137-2 [P1] isSceneBrightLocked() Gate-Side spitLockMs Guard
// ---------------------------------------------------------------------------

describe('R137-2 [P1]: isSceneBrightLocked() gate-side spitLockMs fail-closed guard', () => {
  it('2.1 fails closed on corrupt & over-cap spitLockMs before updateVisualEffects across all 5 gate callers', () => {
    const s = mountScene(13721);
    const badSpitValues = [...CORRUPT_VALUES, 341, 9999] as const;

    for (const badSpit of badSpitValues) {
      // Direct gate check when externalSceneBrightLockMs = 0
      resetSceneChannels(s);
      s.sceneBrightBurstTick = 750;
      s.spitLockMs = badSpit;
      expect(s.isSceneBrightLocked(750), `direct badSpit=${String(badSpit)}`).toBe(true);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(s.sceneBrightBurstTick).toBe(-1);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Direct gate check even during same-tick externalSceneBrightLockMs exemption
      resetSceneChannels(s);
      s.externalSceneBrightLockMs = 200;
      s.sceneBrightBurstTick = 750;
      s.spitLockMs = badSpit;
      expect(s.isSceneBrightLocked(750), `same-tick extLock + badSpit=${String(badSpit)}`).toBe(true);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(s.sceneBrightBurstTick).toBe(-1);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Caller 1: acquireHitImpactRingBright
      resetSceneChannels(s);
      s.spitLockMs = badSpit;
      expect(s.acquireHitImpactRingBright(751)).toBe(false);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Caller 2: acquireSparkBright
      resetSceneChannels(s);
      s.spitLockMs = badSpit;
      expect(s.acquireSparkBright(752)).toBe(false);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Caller 3: canEmitBrightSpark
      resetSceneChannels(s);
      s.spitLockMs = badSpit;
      expect(s.canEmitBrightSpark(753)).toBe(false);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Caller 4: spawnChainSweep
      resetSceneChannels(s);
      s.sim.tick = 754;
      s.spitLockMs = badSpit;
      for (const sw of s.chainSweeps) sw.active = false;
      s.spawnChainSweep(makeChainCluster());
      expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(false);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);

      // Caller 5: consumeSimEvents('fire') muzzleFlash
      resetSceneChannels(s);
      s.sim.tick = 755;
      s.spitLockMs = badSpit;
      s.muzzleFlash.bright = false;
      s.consumeSimEvents([makeFireEvent(755)]);
      expect(s.muzzleFlash.bright).toBe(false);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(Object.is(s.spitLockMs, 0)).toBe(true);
    }
  });

  it('2.2 blocks all 5 callers when spitLockMs > 0 without erasing spitLockMs, and normalizes -0 -> +0', () => {
    const s = mountScene(13722);

    // Active spitLockMs = 160 must stay intact and block all 5 callers
    resetSceneChannels(s);
    s.sim.tick = 760;
    s.spitLockMs = 160;
    expect(s.isSceneBrightLocked(760)).toBe(true);
    expect(s.spitLockMs).toBe(160);

    expect(s.acquireHitImpactRingBright(760)).toBe(false);
    expect(s.spitLockMs).toBe(160);

    expect(s.acquireSparkBright(760)).toBe(false);
    expect(s.spitLockMs).toBe(160);

    expect(s.canEmitBrightSpark(760)).toBe(false);
    expect(s.spitLockMs).toBe(160);

    for (const sw of s.chainSweeps) sw.active = false;
    s.spawnChainSweep(makeChainCluster());
    expect(s.chainSweeps.find((sw) => sw.active)?.bright).toBe(false);
    expect(s.spitLockMs).toBe(160);

    s.muzzleFlash.bright = false;
    s.consumeSimEvents([makeFireEvent(760)]);
    expect(s.muzzleFlash.bright).toBe(false);
    expect(s.spitLockMs).toBe(160);

    // -0 normalizes to +0 and unlocks cleanly
    resetSceneChannels(s);
    s.spitLockMs = -0;
    expect(s.isSceneBrightLocked(761)).toBe(false);
    expect(Object.is(s.spitLockMs, 0)).toBe(true);
    expect(s.acquireHitImpactRingBright(761)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: R138-2 [P1] clearSceneBurstCaches() + ArcChain/Batch2B ExtLock Gate
// ---------------------------------------------------------------------------

describe('R138-2 [P1]: clearSceneBurstCaches() & resolveArcChainBright/acquireBatch2bBurstBright externalExpansionBrightLockMs guard', () => {
  it('3.1 clearSceneBurstCaches() clears arcChain & batch2b burst caches, including DamageNumber renderWorld bright onset', () => {
    const s = mountScene(13821);
    resetSceneChannels(s);

    s.sceneBrightBurstTick = 780;
    s.sparkBrightBurstTick = 780;
    s.sparkBrightBurstState = true;
    s.hitImpactRingBrightBurstTick = 780;
    s.hitImpactRingBrightBurstState = true;
    s.chainSweepBrightBurstTick = 780;
    s.chainSweepBrightBurstState = true;
    s.expansionBrightBurstTick = 780;
    s.expansionBrightBurstState = true;
    s.arcChainBrightBurstTick = 780;
    s.arcChainBrightBurstState = true;
    s.batch2bBrightBurstTick = 780;
    s.batch2bBrightBurstState = true;
    s.bossFlankCueBrightBurstTick = 780;
    s.bossFlankCueBrightBurstState = true;
    s.bossLawSweepBrightBurstTick = 780;
    s.bossLawSweepBrightBurstState = true;

    s.clearSceneBurstCaches();
    expect([
      s.sceneBrightBurstTick,
      s.sparkBrightBurstTick,
      s.sparkBrightBurstState,
      s.hitImpactRingBrightBurstTick,
      s.hitImpactRingBrightBurstState,
      s.chainSweepBrightBurstTick,
      s.chainSweepBrightBurstState,
      s.expansionBrightBurstTick,
      s.expansionBrightBurstState,
      s.arcChainBrightBurstTick,
      s.arcChainBrightBurstState,
      s.batch2bBrightBurstTick,
      s.batch2bBrightBurstState,
      s.bossFlankCueBrightBurstTick,
      s.bossFlankCueBrightBurstState,
      s.bossLawSweepBrightBurstTick,
      s.bossLawSweepBrightBurstState,
    ]).toEqual([
      -1,
      -1, false,
      -1, false,
      -1, false,
      -1, false,
      -1, false,
      -1, false,
      -1, false,
      -1, false,
    ]);

    // Live DamageNumber bright onset in renderWorld() invalidates stale same-tick arcChain & batch2b caches
    resetSceneChannels(s);
    s.damageNumberRenderer.clear();
    s.damageNumberPool.clear();
    expect(s.resolveArcChainBright(781)).toBe(true);
    expect(s.arcChainBrightBurstTick).toBe(781);
    expect(s.arcChainBrightBurstState).toBe(true);
    s.batch2bBrightBurstTick = 781;
    s.batch2bBrightBurstState = true;
    s.batch2bBrightCooldownMs = 340;
    s.sceneBrightOpenedThisFrame = false;

    s.damageNumberPool.spawn({
      x: TURRET_X,
      y: 360,
      damage: 420,
      isCrit: true,
      armorMitigated: false,
      targetId: 'r138-dn-781',
    });
    s.frameDamageNumberStrobeDtMs = 16;
    s.renderWorld(1);
    expect(s.damageNumberRenderer.openedBrightBurstThisFrame).toBe(true);
    expect(s.externalExpansionBrightLockMs).toBe(340);
    expect(s.arcChainBrightBurstTick).toBe(-1);
    expect(s.arcChainBrightBurstState).toBe(false);
    expect(s.batch2bBrightBurstTick).toBe(-1);
    expect(s.batch2bBrightBurstState).toBe(false);
    expect(s.resolveArcChainBright(781)).toBe(false);
    expect(s.acquireBatch2bBurstBright(0, 781)).toBe(false);
  });

  it('3.2 resolveArcChainBright & acquireBatch2bBurstBright enforce externalExpansionBrightLockMs BEFORE tick cache (corrupt, over-cap, active, -0, multi-card Batch 2B)', () => {
    const s = mountScene(13822);
    const badLocks = [...CORRUPT_VALUES, 341, 9999] as const;

    for (const badLock of badLocks) {
      const isCorrupt = !Number.isFinite(badLock) || badLock < 0;

      // (a) resolveArcChainBright with stale same-tick true cache
      resetSceneChannels(s);
      s.externalExpansionBrightLockMs = badLock;
      s.sceneBrightBurstTick = 782;
      s.arcChainBrightCooldownMs = 340;
      s.arcChainBrightBurstTick = 782;
      s.arcChainBrightBurstState = true;

      expect(s.resolveArcChainBright(782), `arcChain badLock=${String(badLock)}`).toBe(false);
      expect(s.externalExpansionBrightLockMs).toBe(340);
      expect(s.sceneBrightBurstTick).toBe(-1);
      expect(s.externalExpansionBrightLockJustHealed).toBe(isCorrupt);
      expect(s.arcChainBrightBurstTick).toBe(-1);
      expect(s.arcChainBrightBurstState).toBe(false);

      // Verify core-r76:1112 hold semantics on next decaying updateVisualEffects
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs).toBeCloseTo(isCorrupt ? 340 : 324, 4);

      // (b) acquireBatch2bBurstBright with stale same-tick true cache
      resetSceneChannels(s);
      s.externalExpansionBrightLockMs = badLock;
      s.sceneBrightBurstTick = 782;
      s.batch2bBrightCooldownMs = 340;
      s.batch2bBrightBurstTick = 782;
      s.batch2bBrightBurstState = true;

      expect(s.acquireBatch2bBurstBright(0, 782), `batch2b badLock=${String(badLock)}`).toBe(false);
      expect(s.externalExpansionBrightLockMs).toBe(340);
      expect(s.sceneBrightBurstTick).toBe(-1);
      expect(s.externalExpansionBrightLockJustHealed).toBe(isCorrupt);
      expect(s.batch2bBrightBurstTick).toBe(-1);
      expect(s.batch2bBrightBurstState).toBe(false);

      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs).toBeCloseTo(isCorrupt ? 340 : 324, 4);
    }

    // Active externalExpansionBrightLockMs > 0 without matching sceneBrightBurstTick blocks BEFORE cache
    resetSceneChannels(s);
    s.externalExpansionBrightLockMs = 200;
    s.sceneBrightBurstTick = -1;
    s.arcChainBrightCooldownMs = 340;
    s.arcChainBrightBurstTick = 783;
    s.arcChainBrightBurstState = true;
    expect(s.resolveArcChainBright(783)).toBe(false);
    expect(s.arcChainBrightBurstTick).toBe(-1);
    expect(s.arcChainBrightBurstState).toBe(false);

    s.batch2bBrightCooldownMs = 340;
    s.batch2bBrightBurstTick = 783;
    s.batch2bBrightBurstState = true;
    expect(s.acquireBatch2bBurstBright(0, 783)).toBe(false);
    expect(s.batch2bBrightBurstTick).toBe(-1);
    expect(s.batch2bBrightBurstState).toBe(false);

    // -0 normalizes to +0 and clears JustHealed
    resetSceneChannels(s);
    s.externalExpansionBrightLockMs = -0;
    s.externalExpansionBrightLockJustHealed = true;
    expect(s.resolveArcChainBright(784)).toBe(true);
    expect(Object.is(s.externalExpansionBrightLockMs, 0)).toBe(true);
    expect(s.externalExpansionBrightLockJustHealed).toBe(false);

    // Control: same-tick multi-card Batch 2B burst stays 100% intact (audit-r51:753-774)
    resetSceneChannels(s);
    for (const p of s.furnaceBlastFxPool) p.active = false;
    for (const p of s.resonanceCraterFxPool) p.active = false;
    for (const p of s.capacitorStrikeFxPool) p.active = false;
    for (const p of s.slagMineBlastFxPool) p.active = false;
    s.consumeSimEvents([
      { type: 'furnace_blast', tick: 785, x: TURRET_X, y: 360, radiusPx: 90, stacks: 5, damage: 290, hitCount: 2 },
      { type: 'resonance_crater', tick: 785, x: TURRET_X, y: 380, radiusPx: 80, damage: 110, hitCount: 2 },
      { type: 'capacitor_strike', tick: 785, x: TURRET_X, y: 400, radiusPx: 96, damage: 72, hopCount: 3, stunnedCount: 1 },
      { type: 'slag_mine_detonate', tick: 785, deployableId: 9, x: TURRET_X, y: 420, radiusPx: 84, damage: 82, empowered: true, hitCount: 2 },
    ]);
    expect([
      s.furnaceBlastFxPool[0]!.bright,
      s.resonanceCraterFxPool[0]!.bright,
      s.capacitorStrikeFxPool[0]!.bright,
      s.slagMineBlastFxPool[0]!.bright,
    ]).toEqual([true, true, true, true]);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: R137-3 [P2] overheatMisfireTapMs + manualCool Clamps
// ---------------------------------------------------------------------------

describe('R137-3 [P2]: overheatMisfireTapMs manualCoolHold clear + overheatMisfireTapMs, manualCoolBarrelTwitchMs & manualCoolSteamCooldownMs bounds', () => {
  it('4.1 clears overheatMisfireTapMs during manualCoolHold (RMB & CoolPad) so release never triggers phantom misfire click/twitch', () => {
    const s = mountScene(13731);
    const misfireSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');

    // (a) Desktop RMB hold after quick LMB tap while overheated
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.overheatMisfireCooldownMs = 100;
    s.overheatMisfireTwitchMs = 0;
    s.overheatMisfireTapMs = 0;
    s.input.emit('pointerdown', makeMousePointer(270, 400, true, 0));
    s.input.emit('pointerup', makeMousePointer(270, 400, false, 0));
    expect(s.overheatMisfireTapMs).toBe(120);
    expect(misfireSpy).toHaveBeenCalledTimes(0);

    // Hold RMB across 200ms (> 100ms misfire cooldown & > 120ms tap buffer)
    s.pointerDownRight = true;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.overheatMisfireTapMs, 'RMB manualCoolHold clears overheatMisfireTapMs immediately').toBe(0);
    for (let i = 0; i < 12; i += 1) {
      s.updateVisualEffects(16, 16, 0, 16, 16);
    }
    expect(s.overheatMisfireCooldownMs).toBe(0);

    // Release RMB -> ZERO phantom misfire click & ZERO twitch
    s.pointerDownRight = false;
    for (let i = 0; i < 4; i += 1) {
      s.updateVisualEffects(16, 16, 0, 16, 16);
    }
    expect(misfireSpy).toHaveBeenCalledTimes(0);
    expect(s.overheatMisfireTwitchMs).toBe(0);

    // (b) Touch CoolPad hold clears overheatMisfireTapMs cleanly (including hitstop effDtMs=0 frame)
    misfireSpy.mockClear();
    s.overheatMisfireCooldownMs = 100;
    s.overheatMisfireTapMs = 120;
    const coolPadSpy = vi.spyOn(s.touchTracker, 'isCoolPadHeld').mockReturnValue(true);
    s.updateVisualEffects(16, 0, 16, 16, 16);
    expect(s.overheatMisfireTapMs, 'CoolPad manualCoolHold clears overheatMisfireTapMs even on hitstop effDtMs=0').toBe(0);
    s.updateVisualEffects(100, 100, 0, 100, 100);
    coolPadSpy.mockReturnValue(false);
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(misfireSpy).toHaveBeenCalledTimes(0);
    expect(s.overheatMisfireTwitchMs).toBe(0);
  });

  it('4.2 sanitizes & clamps overheatMisfireTapMs and manualCoolBarrelTwitchMs against corrupt & over-cap values', () => {
    const s = mountScene(13732);

    // (a) overheatMisfireTapMs
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.pointerDownLeft = false;
    s.pointerDownRight = false;
    s.leftClickBuffered = false;
    for (const bad of [...CORRUPT_VALUES, -0]) {
      s.overheatMisfireCooldownMs = 200;
      s.overheatMisfireTapMs = bad;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        Object.is(s.overheatMisfireTapMs, 0),
        `overheatMisfireTapMs=${String(bad)} -> +0`,
      ).toBe(true);
    }
    s.overheatMisfireCooldownMs = 200;
    s.overheatMisfireTapMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.overheatMisfireTapMs, '9999 clamps to 120 then drains to 104').toBeCloseTo(104, 4);

    // (b) manualCoolBarrelTwitchMs (cap = 95ms)
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 20;
    if (s.spaceKey) s.spaceKey.isDown = false;
    for (const dt of [16, Number.NaN] as const) {
      for (const bad of [...CORRUPT_VALUES, -0]) {
        s.manualCoolBarrelTwitchMs = bad;
        s.updateVisualEffects(dt, dt, 0, dt, dt);
        expect(
          Object.is(s.manualCoolBarrelTwitchMs, 0),
          `dt=${String(dt)} manualCoolBarrelTwitchMs=${String(bad)} -> +0`,
        ).toBe(true);
      }
    }
    s.manualCoolBarrelTwitchMs = 9999;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.manualCoolBarrelTwitchMs, 'dt=0 clamps 9999 -> 95').toBe(95);
    s.manualCoolBarrelTwitchMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.manualCoolBarrelTwitchMs, 'dt=16 clamps 9999 -> 95 then drains to 79').toBeCloseTo(79, 4);
    s.updateVisualEffects(79, 79, 0, 79, 79);
    expect(s.manualCoolBarrelTwitchMs).toBe(0);
  });

  it('4.3 sanitizes & clamps manualCoolSteamCooldownMs across both updateVisualEffects and Armory update()', () => {
    const s = mountScene(13733);
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 20;
    if (s.spaceKey) s.spaceKey.isDown = false;

    // (a) updateVisualEffects path (preserving core-cool-vent-feel:1505-1511)
    for (const dt of [16, Number.NaN] as const) {
      for (const bad of [...CORRUPT_VALUES, -0]) {
        s.manualCoolSteamCooldownMs = bad;
        s.updateVisualEffects(dt, dt, 0, dt, dt);
        expect(
          Object.is(s.manualCoolSteamCooldownMs, 0),
          `updateVisualEffects dt=${String(dt)} steamCd=${String(bad)} -> +0`,
        ).toBe(true);
      }
    }
    s.manualCoolSteamCooldownMs = 9999;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.manualCoolSteamCooldownMs, 'updateVisualEffects dt=0 clamps 9999 -> 340').toBe(340);
    s.manualCoolSteamCooldownMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(
      s.manualCoolSteamCooldownMs,
      'updateVisualEffects dt=16 clamps 9999 -> 340 then drains to 324',
    ).toBeCloseTo(324, 4);

    // (b) Armory update() path
    s.update(1000, 16);
    s.openArmory(0);
    expect(s.armoryOpen).toBe(true);
    let ts = 1000;
    for (const bad of [...CORRUPT_VALUES, -0]) {
      s.manualCoolSteamCooldownMs = bad;
      ts += 16;
      s.update(ts, 16);
      expect(
        Object.is(s.manualCoolSteamCooldownMs, 0),
        `armory update() steamCd=${String(bad)} -> +0`,
      ).toBe(true);
    }
    s.manualCoolSteamCooldownMs = 9999;
    ts += 40;
    s.update(ts, 40);
    expect(
      s.manualCoolSteamCooldownMs,
      'armory update() dt=40 clamps 9999 -> 340 then drains to 300',
    ).toBeCloseTo(300, 4);
  });
});
