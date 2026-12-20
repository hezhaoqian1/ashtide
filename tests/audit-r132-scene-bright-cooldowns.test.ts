import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_VISUAL_TIME_MS,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness (R132-2 Scene Bright Cooldown & Aegis Audit)
// ---------------------------------------------------------------------------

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
}

interface ChainSweepSlot {
  active: boolean;
  bright: boolean;
  elapsedMs: number;
  lifeMs: number;
}

interface KillClusterArg {
  readonly tier: 'cluster' | 'collapse';
  readonly x: number;
  readonly y: number;
  readonly spanRadius: number;
  readonly ringAlpha: number;
  readonly chainPointCount: number;
  readonly chainPointsX: readonly number[];
  readonly chainPointsY: readonly number[];
  readonly angle: number;
  readonly particleBudget: number;
  readonly isBoss?: boolean;
  readonly hasCrit?: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  fxGfx: unknown;
  armoryOpen: boolean;
  muzzleFlash: { remainingMs: number; bright: boolean };
  chainSweeps: ChainSweepSlot[];
  aegisDeflectedBolts: AegisBoltSlot[];
  aegisDeflectedBoltClockMs: number;
  aegisDeflectedBoltOnsetTimesMs: Float64Array;
  aegisDeflectedBoltOnsetCursor: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  externalSceneBrightLockMs: number;
  sceneBrightBurstTick: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  muzzleFlashBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  externalExpansionBrightLockMs: number;
  expansionBrightCooldownMs: number;
  expansionBrightOwnerMask: number;
  vacuumLaneBrightCooldownMs: number;
  arcChainBrightCooldownMs: number;
  bankshotBrightCooldownMs: number;
  overkillBrightCooldownMs: number;
  emberBurstBrightCooldownMs: number;
  fuelAirBrightCooldownMs: number;
  aegisDischargeBrightCooldownMs: number;
  quenchConeBrightCooldownMs: number;
  bulwarkSlamBrightCooldownMs: number;
  batch2bBrightCooldownMs: number;
  furnaceBlastBrightCooldownMs: number;
  resonanceCraterBrightCooldownMs: number;
  capacitorStrikeBrightCooldownMs: number;
  slagMineBlastBrightCooldownMs: number;
  terminalExecutionBrightCooldownMs: number;
  cinderletDetonateBrightCooldownMs: number;
  trenchSpikeBrightCooldownMs: number;
  slagContagionBrightCooldownMs: number;
  shredResonanceBrightCooldownMs: number;
  emergencyBulkheadBrightCooldownMs: number;
  volatileAshfallBrightCooldownMs: number;
  thermalShieldBrightCooldownMs: number;
  gravityBarricadeBrightCooldownMs: number;
  kilnDraftWindBrightCooldownMs: number;
  shatterBreachBrightCooldownMs: number;
  filamentSpawnBrightCooldownMs: number;
  armoryShowcasePulseCooldownMs: number;
  reticleCounterplayBreakMs: number;
  reticleCounterplayBreakKind: number;
  reticleCounterplayBreakVisualActive: boolean;
  reticleCounterplayBreakCooldownMs: number;
  events: { emit: (ev: string) => void };
  create: () => void;
  update: (time: number, delta: number) => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  resetTransientWorldFxPools: (preserveCooldown?: boolean) => void;
  resetExpansionFxPools: (preserveCooldown?: boolean) => void;
  resetAegisDeflectedBolts: (preserveCooldown?: boolean) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  isSceneBrightLocked: (safeTick: number) => boolean;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  canEmitBrightSpark: (tick: number) => boolean;
  spawnChainSweep: (cluster: KillClusterArg) => void;
  acquireExpansionBright: (poolCooldownMs: number, tick: number, ownerBit: number) => boolean;
  resolveArcChainBright: (tick: number) => boolean;
  acquireBatch2bBurstBright: (poolCooldownMs: number, tick: number) => boolean;
  tryConsumeAegisDeflectedBoltBrightOnset: () => boolean;
  spawnAegisDeflectedBolt: (sx: number, sy: number, tx: number, ty: number) => boolean;
  updateAegisDeflectedBolts: (dtMs: number, advanceClock?: boolean) => void;
  drawAegisDeflectedBolts: (fx: unknown, flashVisible: boolean) => void;
  canTriggerArmoryShowcasePulse: (cooldownMs?: number) => boolean;
  armReticleCounterplayBreakCue: (kind: 1 | 2) => void;
  notifyCrossPoolBrightBurstOpened: (
    origin: string,
    isDelayedSpitImpact?: boolean,
    deferHordeBrightNotify?: boolean,
    burstTick?: number,
    deferArmorDeflectBrightNotify?: boolean,
  ) => void;
}

const activeScenes: SceneProbe[] = [];

function mountScene(seed = 13201): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  try {
    scene.startNewRun(seed);
    scene.sim.phase = 'combat';
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  } catch (err) {
    try {
      scene.events.emit('shutdown');
    } catch {
      // isolate teardown
    }
    throw err;
  }
  activeScenes.push(scene);
  return scene;
}

function resetCooldownsClean(s: SceneProbe): void {
  s.resetTransientWorldFxPools(false);
  s.resetExpansionFxPools(false);
  s.resetAegisDeflectedBolts(false);
  s.muzzleFlashBrightCooldownMs = 0;
  s.hitImpactRingBrightCooldownMs = 0;
  s.sparkBrightCooldownMs = 0;
  s.chainSweepBrightCooldownMs = 0;
  s.externalSceneBrightLockMs = 0;
  s.externalExpansionBrightLockMs = 0;
  s.expansionBrightCooldownMs = 0;
  s.expansionBrightOwnerMask = 0;
  s.sceneBrightBurstTick = -1;
  s.aegisDeflectedBoltBrightCooldownMs = 0;
  s.externalAegisDeflectedBoltBrightLockMs = 0;
  s.bossExternalAegisImpactLockMs = 0;
  s.armoryShowcasePulseCooldownMs = 0;
  s.reticleCounterplayBreakMs = 0;
  s.reticleCounterplayBreakKind = 0;
  s.reticleCounterplayBreakVisualActive = false;
  s.reticleCounterplayBreakCooldownMs = 0;
}

function makeFireEvent(tick: number): SimEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ashrain',
    muzzleX: TURRET_X,
    muzzleY: 820,
    angle: -Math.PI / 2,
    heatRatio: 0.25,
    inRedline: false,
    delivery: 'rapid_stream',
  };
}

function makeCluster(): KillClusterArg {
  return {
    tier: 'cluster',
    x: TURRET_X,
    y: 420,
    spanRadius: 48,
    ringAlpha: 0.5,
    chainPointCount: 2,
    chainPointsX: [TURRET_X - 20, TURRET_X + 20],
    chainPointsY: [410, 430],
    angle: 0,
    particleBudget: 6,
  };
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const scene = activeScenes.pop()!;
    scene.events.emit('shutdown');
  }
});

const FAIL_CLOSED_CORRUPT_VALUES = [
  Number.NaN,
  -50,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
] as const;

const ALL_INVALID_COOLDOWNS = [
  Number.NaN,
  -50,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  9999,
] as const;

// ---------------------------------------------------------------------------
// 1. Expansion Bright Gate & Expansion Cooldown Self-Heal
// ---------------------------------------------------------------------------

describe('[R132-2 · Cat 1] Expansion bright gates & expansion cooldown decay fail closed and self-heal', () => {
  it('1.1 acquireExpansionBright rejects NaN, <0, ±Infinity, and >0 poolCooldownMs while allowing -0 as ready', () => {
    const s = mountScene(13211);
    let tick = 100;
    for (const badPoolCd of [...ALL_INVALID_COOLDOWNS, 1] as const) {
      resetCooldownsClean(s);
      tick += 10;
      expect(
        s.acquireExpansionBright(badPoolCd, tick, 1),
        `poolCooldownMs=${String(badPoolCd)} must fail closed`,
      ).toBe(false);
    }

    resetCooldownsClean(s);
    expect(s.acquireExpansionBright(-0, tick + 10, 1), 'poolCooldownMs=-0 passes safely as 0').toBe(true);
  });

  it('1.2 acquireExpansionBright heals corrupt/over-ceiling externalExpansionBrightLockMs & expansionBrightCooldownMs to 340 and recovers cleanly after 340ms', () => {
    const s = mountScene(13212);
    let tick = 200;

    for (const badVal of ALL_INVALID_COOLDOWNS) {
      // Corrupt externalExpansionBrightLockMs
      resetCooldownsClean(s);
      tick += 10;
      s.externalExpansionBrightLockMs = badVal;
      expect(
        s.acquireExpansionBright(0, tick, 1),
        `externalExpansionBrightLockMs=${String(badVal)} blocks fail-closed`,
      ).toBe(false);
      expect(
        s.externalExpansionBrightLockMs,
        `externalExpansionBrightLockMs=${String(badVal)} heals/clamps -> 340`,
      ).toBe(340);

      // Corrupt expansionBrightCooldownMs
      resetCooldownsClean(s);
      tick += 10;
      s.expansionBrightCooldownMs = badVal;
      s.expansionBrightOwnerMask = 1; // stale owner bit must not wipe healed 340ms cooldown
      expect(
        s.acquireExpansionBright(0, tick, 1),
        `expansionBrightCooldownMs=${String(badVal)} blocks fail-closed`,
      ).toBe(false);
      expect(
        s.expansionBrightCooldownMs,
        `expansionBrightCooldownMs=${String(badVal)} heals/clamps -> 340`,
      ).toBe(340);

      // Next frame (16ms) stays locked (324ms); after 340ms total, cleanly re-arms
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.expansionBrightCooldownMs).toBeCloseTo(324, 4);
      expect(s.acquireExpansionBright(0, tick + 1, 1), 'stays locked at 324ms').toBe(false);
      s.updateVisualEffects(324, 324, 0, 324, 324);
      expect(s.expansionBrightCooldownMs).toBe(0);
      expect(s.acquireExpansionBright(0, tick + 2, 1), 're-arms cleanly after 340ms').toBe(true);
    }

    // -0 normalizes cleanly to +0 and opens bright
    resetCooldownsClean(s);
    s.externalExpansionBrightLockMs = -0;
    s.expansionBrightCooldownMs = -0;
    expect(s.acquireExpansionBright(-0, tick + 20, 1)).toBe(true);
    expect(Object.is(s.externalExpansionBrightLockMs, 0)).toBe(true);
  });

  it('1.3 updateVisualEffects heals NaN/<0/±Inf to 340 without subtracting dt, clamps 9999->340 before dt, and normalizes -0->+0 across expansion & per-owner cooldowns', () => {
    const s = mountScene(13213);
    const perOwnerFields = [
      'vacuumLaneBrightCooldownMs',
      'arcChainBrightCooldownMs',
      'bankshotBrightCooldownMs',
      'overkillBrightCooldownMs',
      'emberBurstBrightCooldownMs',
      'fuelAirBrightCooldownMs',
      'aegisDischargeBrightCooldownMs',
      'quenchConeBrightCooldownMs',
      'bulwarkSlamBrightCooldownMs',
      'batch2bBrightCooldownMs',
      'furnaceBlastBrightCooldownMs',
      'resonanceCraterBrightCooldownMs',
      'capacitorStrikeBrightCooldownMs',
      'slagMineBlastBrightCooldownMs',
      'terminalExecutionBrightCooldownMs',
      'cinderletDetonateBrightCooldownMs',
      'trenchSpikeBrightCooldownMs',
      'slagContagionBrightCooldownMs',
      'shredResonanceBrightCooldownMs',
      'emergencyBulkheadBrightCooldownMs',
      'volatileAshfallBrightCooldownMs',
      'thermalShieldBrightCooldownMs',
      'gravityBarricadeBrightCooldownMs',
      'kilnDraftWindBrightCooldownMs',
      'shatterBreachBrightCooldownMs',
      'filamentSpawnBrightCooldownMs',
    ] as const;

    for (const badVal of FAIL_CLOSED_CORRUPT_VALUES) {
      resetCooldownsClean(s);
      s.externalExpansionBrightLockMs = badVal;
      s.expansionBrightCooldownMs = badVal;
      for (const field of perOwnerFields) {
        s[field] = badVal;
      }

      // Heal frame with dt=16: MUST heal to exact 340 (no dt subtracted on corruption-heal frame)
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.externalExpansionBrightLockMs, `extLock(${String(badVal)}) heals to 340`).toBe(340);
      expect(s.expansionBrightCooldownMs, `expCd(${String(badVal)}) heals to 340`).toBe(340);
      for (const field of perOwnerFields) {
        expect(s[field], `${field}(${String(badVal)}) heals to 340 without subtracting dt`).toBe(340);
      }

      // Also heals even when poolStrobeDecayMs === 0 (hitstop frame)
      resetCooldownsClean(s);
      s.externalExpansionBrightLockMs = badVal;
      s.expansionBrightCooldownMs = badVal;
      s.thermalShieldBrightCooldownMs = badVal;
      s.arcChainBrightCooldownMs = badVal;
      s.updateVisualEffects(16, 0, 16, 0, 0);
      expect(s.externalExpansionBrightLockMs).toBe(340);
      expect(s.expansionBrightCooldownMs).toBe(340);
      expect(s.thermalShieldBrightCooldownMs).toBe(340);
      expect(s.arcChainBrightCooldownMs).toBe(340);
    }

    // Over-ceiling 9999: clamps to 340 BEFORE subtracting dt (16ms -> 324ms, +324ms -> 0)
    resetCooldownsClean(s);
    s.externalExpansionBrightLockMs = 9999;
    s.expansionBrightCooldownMs = 9999;
    for (const field of perOwnerFields) {
      s[field] = 9999;
    }
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.externalExpansionBrightLockMs).toBeCloseTo(324, 4);
    expect(s.expansionBrightCooldownMs).toBeCloseTo(324, 4);
    for (const field of perOwnerFields) {
      expect(s[field], `${field}(9999) clamps to 340 then decays to 324`).toBeCloseTo(324, 4);
    }
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.externalExpansionBrightLockMs).toBe(0);
    expect(s.expansionBrightCooldownMs).toBe(0);
    for (const field of perOwnerFields) {
      expect(s[field], `${field} drains cleanly to 0 after 340ms`).toBe(0);
    }

    // -0 normalizes to +0
    resetCooldownsClean(s);
    s.externalExpansionBrightLockMs = -0;
    s.expansionBrightCooldownMs = -0;
    s.thermalShieldBrightCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.externalExpansionBrightLockMs, 0)).toBe(true);
    expect(Object.is(s.expansionBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.thermalShieldBrightCooldownMs, 0)).toBe(true);
  });

  it('1.4 resolveArcChainBright & acquireBatch2bBurstBright fail closed on negative/NaN/over-ceiling cooldowns', () => {
    const s = mountScene(13214);
    let tick = 300;
    for (const badVal of ALL_INVALID_COOLDOWNS) {
      resetCooldownsClean(s);
      tick += 5;
      s.arcChainBrightCooldownMs = badVal;
      expect(s.resolveArcChainBright(tick), `arcChain(${String(badVal)}) fails closed`).toBe(false);
      expect(s.arcChainBrightCooldownMs).toBe(340);

      resetCooldownsClean(s);
      tick += 5;
      s.batch2bBrightCooldownMs = badVal;
      expect(s.acquireBatch2bBurstBright(0, tick), `batch2b(${String(badVal)}) fails closed`).toBe(false);
      expect(s.batch2bBrightCooldownMs).toBe(340);

      resetCooldownsClean(s);
      tick += 5;
      expect(
        s.acquireBatch2bBurstBright(badVal, tick),
        `batch2b poolCooldownMs=${String(badVal)} fails closed`,
      ).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Core Scene FX Gates & Decay Self-Heal
// ---------------------------------------------------------------------------

describe('[R132-2 · Cat 2] Core scene FX gates & updateVisualEffects fail closed and self-heal', () => {
  it('2.1 acquireHitImpactRingBright, acquireSparkBright, canEmitBrightSpark, muzzleFlash, spawnChainSweep, and isSceneBrightLocked reject -50/NaN/±Inf/9999 and heal to 340', () => {
    const s = mountScene(13221);
    let tick = 400;

    for (const badVal of ALL_INVALID_COOLDOWNS) {
      // externalSceneBrightLockMs corruption
      resetCooldownsClean(s);
      tick += 5;
      s.externalSceneBrightLockMs = badVal;
      expect(s.isSceneBrightLocked(tick), `isSceneBrightLocked(${String(badVal)}) locks`).toBe(true);
      expect(s.externalSceneBrightLockMs).toBe(340);

      // hitImpactRingBrightCooldownMs corruption
      resetCooldownsClean(s);
      tick += 5;
      s.hitImpactRingBrightCooldownMs = badVal;
      expect(
        s.acquireHitImpactRingBright(tick),
        `acquireHitImpactRingBright(${String(badVal)}) fails closed`,
      ).toBe(false);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);

      // sparkBrightCooldownMs corruption
      resetCooldownsClean(s);
      tick += 5;
      s.sparkBrightCooldownMs = badVal;
      expect(
        s.canEmitBrightSpark(tick),
        `canEmitBrightSpark(${String(badVal)}) fails closed`,
      ).toBe(false);
      expect(
        s.acquireSparkBright(tick),
        `acquireSparkBright(${String(badVal)}) fails closed`,
      ).toBe(false);
      expect(s.sparkBrightCooldownMs).toBe(340);

      // muzzleFlashBrightCooldownMs corruption via fire event
      resetCooldownsClean(s);
      tick += 5;
      s.muzzleFlashBrightCooldownMs = badVal;
      s.consumeSimEvents([makeFireEvent(tick)]);
      expect(s.muzzleFlash.bright, `muzzleFlash(${String(badVal)}) fails closed`).toBe(false);
      expect(s.muzzleFlashBrightCooldownMs).toBe(340);

      // chainSweepBrightCooldownMs corruption via spawnChainSweep
      resetCooldownsClean(s);
      tick += 5;
      s.sim.tick = tick;
      s.chainSweepBrightCooldownMs = badVal;
      s.spawnChainSweep(makeCluster());
      const activeSweep = s.chainSweeps.find((c) => c.active);
      expect(activeSweep?.bright, `chainSweep(${String(badVal)}) fails closed`).toBe(false);
      expect(s.chainSweepBrightCooldownMs).toBe(340);
    }

    // -0 is accepted as ready and opens bright cleanly
    resetCooldownsClean(s);
    s.externalSceneBrightLockMs = -0;
    s.hitImpactRingBrightCooldownMs = -0;
    expect(s.acquireHitImpactRingBright(tick + 10)).toBe(true);
    expect(Object.is(s.externalSceneBrightLockMs, 0)).toBe(true);

    resetCooldownsClean(s);
    s.externalSceneBrightLockMs = -0;
    s.sparkBrightCooldownMs = -0;
    expect(s.acquireSparkBright(tick + 20)).toBe(true);

    resetCooldownsClean(s);
    s.externalSceneBrightLockMs = -0;
    s.muzzleFlashBrightCooldownMs = -0;
    s.consumeSimEvents([makeFireEvent(tick + 30)]);
    expect(s.muzzleFlash.bright).toBe(true);

    resetCooldownsClean(s);
    s.externalSceneBrightLockMs = -0;
    s.chainSweepBrightCooldownMs = -0;
    s.sim.tick = tick + 40;
    s.spawnChainSweep(makeCluster());
    expect(s.chainSweeps.find((c) => c.active)?.bright).toBe(true);
  });

  it('2.2 updateVisualEffects heals NaN/<0/±Inf -> 340 without subtracting dt, clamps 9999->340 before dt, normalizes -0->+0, and preserves hitstop lock on externalSceneBrightLockMs', () => {
    const s = mountScene(13222);

    for (const badVal of FAIL_CLOSED_CORRUPT_VALUES) {
      resetCooldownsClean(s);
      s.hitImpactRingBrightCooldownMs = badVal;
      s.sparkBrightCooldownMs = badVal;
      s.muzzleFlashBrightCooldownMs = badVal;
      s.chainSweepBrightCooldownMs = badVal;
      s.externalSceneBrightLockMs = badVal;

      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      expect(s.sparkBrightCooldownMs).toBe(340);
      expect(s.muzzleFlashBrightCooldownMs).toBe(340);
      expect(s.chainSweepBrightCooldownMs).toBe(340);
      expect(s.externalSceneBrightLockMs).toBe(340);

      // Even under hitstop (effDtMs=0 -> poolStrobeDecayMs=0), externalSceneBrightLockMs still heals to 340
      resetCooldownsClean(s);
      s.externalSceneBrightLockMs = badVal;
      s.updateVisualEffects(16, 0, 16, 16, 16);
      expect(s.externalSceneBrightLockMs).toBe(340);
    }

    // Over-ceiling 9999 clamps to 340 before subtracting dt and re-arms cleanly at 340ms
    resetCooldownsClean(s);
    s.hitImpactRingBrightCooldownMs = 9999;
    s.sparkBrightCooldownMs = 9999;
    s.muzzleFlashBrightCooldownMs = 9999;
    s.chainSweepBrightCooldownMs = 9999;
    s.externalSceneBrightLockMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.hitImpactRingBrightCooldownMs).toBeCloseTo(324, 4);
    expect(s.sparkBrightCooldownMs).toBeCloseTo(324, 4);
    expect(s.muzzleFlashBrightCooldownMs).toBeCloseTo(324, 4);
    expect(s.chainSweepBrightCooldownMs).toBeCloseTo(324, 4);
    expect(s.externalSceneBrightLockMs).toBeCloseTo(324, 4);
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.hitImpactRingBrightCooldownMs).toBe(0);
    expect(s.sparkBrightCooldownMs).toBe(0);
    expect(s.muzzleFlashBrightCooldownMs).toBe(0);
    expect(s.chainSweepBrightCooldownMs).toBe(0);
    expect(s.externalSceneBrightLockMs).toBe(0);
    expect(s.acquireHitImpactRingBright(510)).toBe(true);

    // Hitstop lock preservation (LOCK #1): valid 340 stays 340 when effDtMs=0
    resetCooldownsClean(s);
    s.externalSceneBrightLockMs = 340;
    s.updateVisualEffects(100, 0, 100, 100, 100);
    expect(s.externalSceneBrightLockMs).toBe(340);

    // -0 normalizes to +0
    resetCooldownsClean(s);
    s.hitImpactRingBrightCooldownMs = -0;
    s.sparkBrightCooldownMs = -0;
    s.muzzleFlashBrightCooldownMs = -0;
    s.chainSweepBrightCooldownMs = -0;
    s.externalSceneBrightLockMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.hitImpactRingBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.sparkBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.muzzleFlashBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.chainSweepBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.externalSceneBrightLockMs, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 3. Aegis Deflected Bolt Clock, Onset Ring & Cooldowns
// ---------------------------------------------------------------------------

describe('[R132-2 · Cat 3] Aegis deflected bolt clock, onset ring & cooldowns fail closed and recover cleanly', () => {
  it('3.1 corrupt aegisDeflectedBoltClockMs (<0, >MAX_SAFE_VISUAL_TIME_MS, 1e20, NaN, ±Inf) resets clock=0, cursor=0, clears stale [10000,10340,10680] -> [0,0,0], and recovers at 1001ms (not 10s)', () => {
    const s = mountScene(13231);
    const badClocks = [
      -50,
      MAX_SAFE_VISUAL_TIME_MS + 1,
      1e20,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    for (const badClock of badClocks) {
      resetCooldownsClean(s);
      s.aegisDeflectedBoltOnsetTimesMs[0] = 10000;
      s.aegisDeflectedBoltOnsetTimesMs[1] = 10340;
      s.aegisDeflectedBoltOnsetTimesMs[2] = 10680;
      s.aegisDeflectedBoltOnsetCursor = 2;
      s.aegisDeflectedBoltClockMs = badClock;

      expect(
        s.tryConsumeAegisDeflectedBoltBrightOnset(),
        `badClock=${String(badClock)} fails closed`,
      ).toBe(false);
      expect(s.aegisDeflectedBoltClockMs, `badClock=${String(badClock)} resets clock -> 0`).toBe(0);
      expect(s.aegisDeflectedBoltOnsetCursor, `badClock=${String(badClock)} resets cursor -> 0`).toBe(0);
      expect(
        Array.from(s.aegisDeflectedBoltOnsetTimesMs),
        `badClock=${String(badClock)} zeroes stale onsets to prevent 10s wedge`,
      ).toEqual([0, 0, 0]);

      // Blocked during 1000ms recovery window
      s.aegisDeflectedBoltClockMs = 999;
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'blocked at 999ms').toBe(false);

      // Cleanly recovers right after AEGIS_DEFLECTED_BOLT_WINDOW_MS (1000ms)
      s.aegisDeflectedBoltClockMs = 1001;
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovers at 1001ms').toBe(true);
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'onset #2 at 1001ms').toBe(true);
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'onset #3 at 1001ms').toBe(true);
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'onset #4 blocked (<=3/1000ms)').toBe(false);
    }

    // Cold-start locked contract (124.2): [-10000,-10000,-10000] stays intact on non-finite clock
    resetCooldownsClean(s);
    s.aegisDeflectedBoltClockMs = Number.NaN;
    expect(s.tryConsumeAegisDeflectedBoltBrightOnset()).toBe(false);
    expect(s.aegisDeflectedBoltClockMs).toBe(0);
    expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([-10000, -10000, -10000]);
  });

  it('3.2 hostile onset slots (-1e9 fail-open bypass, -500, future 10000 > nowMs, NaN, ±Inf) clamp to nowMs, fail closed, and recover cleanly after 1000ms', () => {
    const s = mountScene(13232);
    const badSlots = [
      -1e9,
      -10001,
      -500,
      10000,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ] as const;

    for (const badSlot of badSlots) {
      for (const idx of [0, 1, 2] as const) {
        resetCooldownsClean(s);
        s.aegisDeflectedBoltClockMs = 500;
        s.aegisDeflectedBoltOnsetCursor = idx;
        s.aegisDeflectedBoltOnsetTimesMs[idx] = badSlot;

        expect(
          s.tryConsumeAegisDeflectedBoltBrightOnset(),
          `slot[${idx}]=${String(badSlot)} fails closed`,
        ).toBe(false);
        expect(
          s.aegisDeflectedBoltOnsetTimesMs[idx],
          `slot[${idx}]=${String(badSlot)} clamped to nowMs=500`,
        ).toBe(500);

        // Stays blocked at +999ms (1499ms)
        s.aegisDeflectedBoltClockMs = 1499;
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'blocked within 1000ms').toBe(false);

        // Recovers cleanly at +1001ms (1501ms)
        s.aegisDeflectedBoltClockMs = 1501;
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovers at nowMs+1001ms').toBe(true);
      }
    }
  });

  it('3.3 spawnAegisDeflectedBolt, updateAegisDeflectedBolts, drawAegisDeflectedBolts & updateVisualEffects fail closed and self-heal Aegis cooldowns and corrupt clock', () => {
    const s = mountScene(13233);

    for (const badVal of ALL_INVALID_COOLDOWNS) {
      // aegisDeflectedBoltBrightCooldownMs in spawnAegisDeflectedBolt
      resetCooldownsClean(s);
      s.aegisDeflectedBoltBrightCooldownMs = badVal;
      expect(s.spawnAegisDeflectedBolt(270, 340, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(
        s.aegisDeflectedBolts.find((b) => b.active)?.bright,
        `spawn with aegisCd=${String(badVal)} fails closed (!bright)`,
      ).toBe(false);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);

      // externalAegisDeflectedBoltBrightLockMs in spawnAegisDeflectedBolt
      resetCooldownsClean(s);
      s.externalAegisDeflectedBoltBrightLockMs = badVal;
      expect(s.spawnAegisDeflectedBolt(270, 340, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(
        s.aegisDeflectedBolts.find((b) => b.active)?.bright,
        `spawn with extAegisLock=${String(badVal)} fails closed (!bright)`,
      ).toBe(false);
      expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(340);

      // Delayed impactBright in updateAegisDeflectedBolts & drawAegisDeflectedBolts
      for (const path of ['update', 'draw'] as const) {
        resetCooldownsClean(s);
        expect(s.spawnAegisDeflectedBolt(270, 340, 270, DEFENSE_LINE_Y)).toBe(true);
        const bolt = s.aegisDeflectedBolts.find((b) => b.active)!;
        expect(bolt.bright).toBe(true);
        s.externalAegisDeflectedBoltBrightLockMs = badVal;
        if (path === 'update') {
          s.updateAegisDeflectedBolts(180, true);
        } else {
          bolt.elapsedMs = 180;
          s.drawAegisDeflectedBolts(s.fxGfx, true);
        }
        expect(bolt.impactBright, `${path} impactBright with extLock=${String(badVal)} fails closed`).toBe(false);
        expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(340);
      }
    }

    // updateVisualEffects: heal <0/NaN/±Inf -> 340 without subtracting dt; clamp 9999 -> 340 before dt; heal corrupt clock
    for (const badVal of FAIL_CLOSED_CORRUPT_VALUES) {
      resetCooldownsClean(s);
      s.aegisDeflectedBoltBrightCooldownMs = badVal;
      s.externalAegisDeflectedBoltBrightLockMs = badVal;
      s.bossExternalAegisImpactLockMs = badVal;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);
      expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(340);
      expect(s.bossExternalAegisImpactLockMs).toBe(340);
    }

    resetCooldownsClean(s);
    s.aegisDeflectedBoltBrightCooldownMs = 9999;
    s.externalAegisDeflectedBoltBrightLockMs = 9999;
    s.bossExternalAegisImpactLockMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBeCloseTo(324, 4);
    expect(s.externalAegisDeflectedBoltBrightLockMs).toBeCloseTo(324, 4);
    expect(s.bossExternalAegisImpactLockMs).toBeCloseTo(324, 4);
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(0);
    expect(s.externalAegisDeflectedBoltBrightLockMs).toBe(0);
    expect(s.bossExternalAegisImpactLockMs).toBe(0);

    // updateVisualEffects heals corrupt clock (-50 / 1e20) instead of drifting -50 + 100 -> +50
    for (const badClock of [-50, 1e20, Number.NaN] as const) {
      resetCooldownsClean(s);
      s.aegisDeflectedBoltOnsetTimesMs[0] = 10000;
      s.aegisDeflectedBoltOnsetTimesMs[1] = 10340;
      s.aegisDeflectedBoltOnsetTimesMs[2] = 10680;
      s.aegisDeflectedBoltClockMs = badClock;
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.aegisDeflectedBoltClockMs, `updateVisualEffects heals clock=${String(badClock)} -> 0`).toBe(0);
      expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([0, 0, 0]);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Armory Showcase Pulse & Reticle Counterplay Break Cooldowns
// ---------------------------------------------------------------------------

describe('[R132-2 · Cat 4] armoryShowcasePulseCooldownMs & reticleCounterplayBreakCooldownMs fail closed while preserving locked NaN->0 update contracts', () => {
  it('4.1 armoryShowcasePulseCooldownMs rejects -50/NaN/±Inf/9999 on pulse gate, heals -50/±Inf->340 & clamps 9999->340 in update(), normalizes -0->+0, and honors locked NaN->0', () => {
    const s = mountScene(13241);
    s.update(1000, 16);

    for (const badVal of ALL_INVALID_COOLDOWNS) {
      expect(
        s.canTriggerArmoryShowcasePulse(badVal),
        `canTriggerArmoryShowcasePulse(${String(badVal)}) fails closed`,
      ).toBe(false);
    }
    expect(s.canTriggerArmoryShowcasePulse(-0), 'canTriggerArmoryShowcasePulse(-0) allows ready').toBe(true);

    // Negative / ±Infinity heal fail-closed to 340 without subtracting dt
    let t = 1000;
    for (const badVal of [-50, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      s.armoryShowcasePulseCooldownMs = badVal;
      t += 16;
      s.update(t, 16);
      expect(
        s.armoryShowcasePulseCooldownMs,
        `update() heals armoryShowcasePulseCooldownMs=${String(badVal)} -> 340`,
      ).toBe(340);
    }

    // Over-ceiling 9999 clamps to 340 before subtracting dt and drains cleanly after 340ms
    s.armoryShowcasePulseCooldownMs = 9999;
    t += 16;
    s.update(t, 16);
    expect(s.armoryShowcasePulseCooldownMs).toBeCloseTo(324, 4);

    // -0 normalizes to +0
    s.armoryShowcasePulseCooldownMs = -0;
    t += 16;
    s.update(t, 16);
    expect(Object.is(s.armoryShowcasePulseCooldownMs, 0)).toBe(true);

    // Locked settlement-armory-flow.test.ts:16157 contract: NaN -> 0 on update()
    s.armoryShowcasePulseCooldownMs = Number.NaN;
    t += 16;
    s.update(t, 16);
    expect(s.armoryShowcasePulseCooldownMs).toBe(0);
  });

  it('4.2 reticleCounterplayBreakCooldownMs fails closed & self-heals -> 340 in renderWorld() and armReticleCounterplayBreakCue(), heals -50/±Inf->340 & clamps 9999->340 in updateVisualEffects(), and honors locked NaN->0 update contract', () => {
    const s = mountScene(13242);

    // Gate 1: renderWorld() with active counterplay break ms and corrupted cooldown MUST fail closed & heal -> 340
    for (const badVal of ALL_INVALID_COOLDOWNS) {
      resetCooldownsClean(s);
      s.reticleCounterplayBreakMs = 160;
      s.reticleCounterplayBreakKind = 1;
      s.reticleCounterplayBreakVisualActive = false;
      s.reticleCounterplayBreakCooldownMs = badVal;
      s.renderWorld(1);
      expect(
        s.reticleCounterplayBreakVisualActive,
        `renderWorld with cooldown=${String(badVal)} MUST fail closed (visualActive === false)`,
      ).toBe(false);
      expect(
        s.reticleCounterplayBreakCooldownMs,
        `renderWorld heals cooldown=${String(badVal)} -> 340`,
      ).toBe(340);

      // Gate 2: armReticleCounterplayBreakCue() MUST fail closed & heal -> 340
      resetCooldownsClean(s);
      s.reticleCounterplayBreakCooldownMs = badVal;
      s.armReticleCounterplayBreakCue(2);
      expect(
        s.reticleCounterplayBreakVisualActive,
        `armReticleCounterplayBreakCue with cooldown=${String(badVal)} fails closed`,
      ).toBe(false);
      expect(s.reticleCounterplayBreakCooldownMs).toBe(340);
    }

    // -0 is ready in armReticleCounterplayBreakCue
    resetCooldownsClean(s);
    s.reticleCounterplayBreakCooldownMs = -0;
    s.armReticleCounterplayBreakCue(1);
    expect(s.reticleCounterplayBreakVisualActive).toBe(true);
    expect(s.reticleCounterplayBreakCooldownMs).toBe(340);

    // updateVisualEffects: -50 & ±Infinity heal fail-closed to 340 without subtracting dt
    for (const badVal of [-50, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      resetCooldownsClean(s);
      s.reticleCounterplayBreakCooldownMs = badVal;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        s.reticleCounterplayBreakCooldownMs,
        `updateVisualEffects heals reticleCounterplayBreakCooldownMs=${String(badVal)} -> 340`,
      ).toBe(340);
    }

    // Over-ceiling 9999 clamps to 340 before subtracting dt and drains cleanly after 340ms
    resetCooldownsClean(s);
    s.reticleCounterplayBreakCooldownMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.reticleCounterplayBreakCooldownMs).toBeCloseTo(324, 4);
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.reticleCounterplayBreakCooldownMs).toBe(0);

    // -0 normalizes to +0
    resetCooldownsClean(s);
    s.reticleCounterplayBreakCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.reticleCounterplayBreakCooldownMs, 0)).toBe(true);

    // Locked core-counterplay-break-feel.test.ts:1994 contract: NaN -> 0 on updateVisualEffects()
    resetCooldownsClean(s);
    s.reticleCounterplayBreakMs = Number.NaN;
    s.reticleCounterplayBreakCooldownMs = Number.NaN;
    s.reticleCounterplayBreakKind = 1;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.reticleCounterplayBreakCooldownMs).toBe(0);
  });

  it('4.3 clears sceneBrightBurstTick = -1 on corrupt/over-cap externalSceneBrightLockMs & externalExpansionBrightLockMs heal so same-tick second calls never fail open', () => {
    const s = mountScene(13243);
    const tick = 42;
    s.sim.tick = tick;

    const dummyCluster: KillClusterArg = {
      tier: 'cluster',
      x: 270,
      y: 360,
      spanRadius: 44,
      ringAlpha: 0.5,
      chainPointCount: 2,
      chainPointsX: [250, 290],
      chainPointsY: [350, 370],
      angle: 0,
      particleBudget: 6,
    };

    for (const badVal of ALL_INVALID_COOLDOWNS) {
      // A) canEmitBrightSpark(tick) -> same-tick acquireSparkBright(tick) & acquireHitImpactRingBright(tick)
      resetCooldownsClean(s);
      s.sceneBrightBurstTick = tick;
      s.externalSceneBrightLockMs = badVal;
      expect(s.canEmitBrightSpark(tick), `bad=${String(badVal)} canEmitBrightSpark false`).toBe(false);
      expect(s.sceneBrightBurstTick, `bad=${String(badVal)} clears sceneBrightBurstTick`).toBe(-1);
      expect(s.externalSceneBrightLockMs).toBe(340);
      expect(s.acquireSparkBright(tick), `bad=${String(badVal)} follow-up acquireSparkBright false`).toBe(false);
      expect(
        s.acquireHitImpactRingBright(tick),
        `bad=${String(badVal)} follow-up acquireHitImpactRingBright false`,
      ).toBe(false);

      // B) Back-to-back acquireExpansionBright on same tick
      resetCooldownsClean(s);
      s.sceneBrightBurstTick = tick;
      s.externalExpansionBrightLockMs = badVal;
      expect(
        s.acquireExpansionBright(0, tick, 1),
        `bad=${String(badVal)} first acquireExpansionBright false`,
      ).toBe(false);
      expect(s.sceneBrightBurstTick, `bad=${String(badVal)} exp clears sceneBrightBurstTick`).toBe(-1);
      expect(
        s.acquireExpansionBright(0, tick, 2),
        `bad=${String(badVal)} second same-tick acquireExpansionBright MUST remain false`,
      ).toBe(false);

      // C) updateVisualEffects(0) healing corrupt external locks clears sceneBrightBurstTick
      resetCooldownsClean(s);
      s.sceneBrightBurstTick = tick;
      s.externalSceneBrightLockMs = badVal;
      s.externalExpansionBrightLockMs = badVal;
      s.updateVisualEffects(0, 0, 0, 0, 0);
      expect(s.sceneBrightBurstTick, `bad=${String(badVal)} updateVisualEffects clears burstTick`).toBe(-1);
      expect(s.acquireSparkBright(tick)).toBe(false);
      expect(s.acquireExpansionBright(0, tick, 1)).toBe(false);

      // D) Back-to-back spawnChainSweep on same tick
      resetCooldownsClean(s);
      s.sceneBrightBurstTick = tick;
      s.externalSceneBrightLockMs = badVal;
      s.spawnChainSweep(dummyCluster);
      s.spawnChainSweep(dummyCluster);
      const brightSweeps = s.chainSweeps.filter((sw) => sw.active && sw.bright);
      expect(brightSweeps.length, `bad=${String(badVal)} back-to-back spawnChainSweep stays dim`).toBe(0);
    }
  });

  it('4.4 notifyCrossPoolBrightBurstOpened never arms same-tick fail-open co-bursts when core scene FX cooldowns are negative (-50)', () => {
    const s = mountScene(13244);
    const tick = 77;
    s.sim.tick = tick;

    const dummyCluster: KillClusterArg = {
      tier: 'cluster',
      x: 270,
      y: 360,
      spanRadius: 44,
      ringAlpha: 0.5,
      chainPointCount: 2,
      chainPointsX: [250, 290],
      chainPointsY: [350, 370],
      angle: 0,
      particleBudget: 6,
    };

    // 1) origin = 'scene_fx' with chainSweepBrightCooldownMs = -50 -> raises to 340, does NOT arm bright chainSweep
    resetCooldownsClean(s);
    s.chainSweepBrightCooldownMs = -50;
    s.notifyCrossPoolBrightBurstOpened('scene_fx', false, false, tick);
    expect(s.chainSweepBrightCooldownMs).toBe(340);
    s.spawnChainSweep(dummyCluster);
    expect(
      s.chainSweeps.filter((sw) => sw.active && sw.bright).length,
      'origin=scene_fx with chainSweep=-50 must NOT arm same-tick bright chainSweep',
    ).toBe(0);

    // 2) origin = 'horde' | 'muzzleFlash' | 'chainSweep' with ring/spark = -50 -> raises to 340, does NOT arm bright ring/spark
    for (const origin of ['horde', 'muzzleFlash', 'chainSweep'] as const) {
      resetCooldownsClean(s);
      s.hitImpactRingBrightCooldownMs = -50;
      s.sparkBrightCooldownMs = -50;
      s.notifyCrossPoolBrightBurstOpened(origin, false, false, tick);
      expect(s.hitImpactRingBrightCooldownMs, `${origin}: ring raised to 340`).toBe(340);
      expect(s.sparkBrightCooldownMs, `${origin}: spark raised to 340`).toBe(340);
      expect(
        s.acquireHitImpactRingBright(tick),
        `${origin}: ring=-50 must NOT arm same-tick bright co-burst`,
      ).toBe(false);
      expect(
        s.acquireSparkBright(tick),
        `${origin}: spark=-50 must NOT arm same-tick bright co-burst`,
      ).toBe(false);
    }
  });
});
