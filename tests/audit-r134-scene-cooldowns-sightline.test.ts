import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { OverheatRecoveryFxController } from '../src/render/overheatRecoveryFx.ts';
import type { RenderInterpolationTracker } from '../src/game/renderInterpolation.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  createSimState,
  turretDefToCreateSimOptions,
  type BossAbilityEvent,
  type OverheatEvent,
  type SimEvent,
  type SimState,
  type TurretHitEvent,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// 1. Headless Phaser Scene Harness (strictly typed, zero-DOM)
// ---------------------------------------------------------------------------

interface RecordedGfxOp {
  readonly kind: 'tri' | 'rect' | 'roundRect' | 'circle' | 'line' | 'strokeRect' | 'strokeCircle' | 'fillPath' | 'strokePath';
  readonly color: number;
  readonly alpha: number;
  readonly sig: string;
}

class WebGLSpyGraphics {
  public readonly ops: RecordedGfxOp[] = [];
  private fillColor = 0;
  private fillAlpha = 1;
  private lineColor = 0;
  private lineAlpha = 1;

  public clear(): this {
    this.ops.length = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(_w: number, color: number, alpha = 1): this {
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'rect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public fillRoundedRect(x: number, y: number, w: number, h: number, r: number): this {
    this.ops.push({
      kind: 'roundRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rrect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)},${r}`,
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
    this.ops.push({
      kind: 'tri',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `tri:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)}`,
    });
    return this;
  }
  public fillCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'circle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `circ:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
    this.ops.push({
      kind: 'line',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `line:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`,
    });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'strokeRect',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `srect:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public strokeCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'strokeCircle',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `scirc:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public arc(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `fpath:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}`,
    });
    return this;
  }
  public strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `spath:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}`,
    });
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(): this { return this; }
  public setAlpha(): this { return this; }
  public setBlendMode(): this { return this; }
  public setScale(): this { return this; }
  public setRotation(): this { return this; }
  public setTint(): this { return this; }
  public setPadding(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

class Canvas2DSpyGraphics {
  public readonly ops: RecordedGfxOp[] = [];
  private fillColor = 0;
  private fillAlpha = 1;
  private lineColor = 0;
  private lineAlpha = 1;

  public clear(): this {
    this.ops.length = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(_w: number, color: number, alpha = 1): this {
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'rect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public fillRoundedRect(x: number, y: number, w: number, h: number, r: number): this {
    this.ops.push({
      kind: 'roundRect',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `rrect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)},${r}`,
    });
    return this;
  }
  public fillCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'circle',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `circ:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
    this.ops.push({
      kind: 'line',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `line:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x0.toFixed(1)},${y0.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`,
    });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.ops.push({
      kind: 'strokeRect',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `srect:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)}`,
    });
    return this;
  }
  public strokeCircle(x: number, y: number, r: number): this {
    this.ops.push({
      kind: 'strokeCircle',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `scirc:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(1)},${y.toFixed(1)},${r.toFixed(1)}`,
    });
    return this;
  }
  public arc(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.ops.push({
      kind: 'fillPath',
      color: this.fillColor,
      alpha: this.fillAlpha,
      sig: `fpath:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}`,
    });
    return this;
  }
  public strokePath(): this {
    this.ops.push({
      kind: 'strokePath',
      color: this.lineColor,
      alpha: this.lineAlpha,
      sig: `spath:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}`,
    });
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setVisible(): this { return this; }
  public setAlpha(): this { return this; }
  public setBlendMode(): this { return this; }
  public setScale(): this { return this; }
  public setRotation(): this { return this; }
  public setTint(): this { return this; }
  public setPadding(): this { return this; }
  public generateTexture(): this { return this; }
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

interface ImpactRingSlot {
  active: boolean;
  bright: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  worldGfx: unknown;
  fxGfx: unknown;
  renderInterp: RenderInterpolationTracker;
  armoryOpen: boolean;
  devTurretOverride: unknown;
  aimX: number;
  aimY: number;
  lastUpgradeOverlayValid: boolean;
  impactRings: ImpactRingSlot[];
  hitImpactRingBrightCooldownMs: number;
  externalSceneBrightLockMs: number;
  bossFlankCueBrightCooldownMs: number;
  bossFlankCueBrightBurstTick: number;
  bossFlankCueBrightBurstState: boolean;
  bossLawSweepBrightCooldownMs: number;
  bossLawSweepBrightBurstTick: number;
  bossLawSweepBrightBurstState: boolean;
  bossLawSweepBright: boolean;
  coolantBackwashSweepBrightCooldownMs: number;
  coolantBackwashSweepBright: boolean;
  externalBossSpitBrightLockMs: number;
  overheatUnlockBrightCooldownMs: number;
  externalOverheatUnlockSpitLockMs: number;
  overheatUnlockReticleMs: number;
  overheatRecoveryFx: OverheatRecoveryFxController;
  breachFlashMs: number;
  breachFlashCooldownMs: number;
  redlineEnterFlashMs: number;
  redlineEnterCooldownMs: number;
  wasInRedlineZone: boolean;
  prevHeatRatioForRedline: number;
  reticleThermalVisualBrink: boolean;
  reticleThermalVisualBrinkCooldownMs: number;
  reticleChamberVisualActive: boolean;
  reticleChamberBackingCooldownMs: number;
  reticleChamberReadyMs: number;
  events: { emit: (ev: string) => void };
  create: () => void;
  update: (time: number, delta: number) => void;
  openArmory: (inputLockMs?: number) => void;
  closeArmoryResumeRun: (fromPointerClick?: boolean) => void;
  enterUpgradePhase: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  acquireBossFlankCueBright: (tick: number) => boolean;
  syncReticleThermalVisualBrink: (
    reticleThermal: { readonly heatFrac: number; readonly valid: boolean },
    active: boolean,
  ) => boolean;
  notifyCrossPoolBrightBurstOpened: (
    origin: string,
    deferHordeBrightNotify?: boolean,
    isDelayedSpitImpact?: boolean,
    burstTick?: number,
  ) => void;
}

const CORRUPT_NO_DRAIN_VALUES = [
  -1,
  -50,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
] as const;

const ALL_BAD_340 = [...CORRUPT_NO_DRAIN_VALUES, 341, 1e9] as const;
const ALL_BAD_550 = [...CORRUPT_NO_DRAIN_VALUES, 551, 50_000] as const;
const ALL_BAD_750 = [...CORRUPT_NO_DRAIN_VALUES, 751, 50_000] as const;

function mountScene(seed = 13401, turretId?: 'ashrain' | 'ashlance'): SceneProbe {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  if (turretId) {
    s.sim = createSimState(seed, turretDefToCreateSimOptions(TURRET_BY_ID[turretId]));
    s.sim.phase = 'combat';
  } else {
    s.startNewRun(seed);
    s.sim.phase = 'combat';
  }
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0, reducedMotion: false };
  s.prefersReducedMotion = false;
  s.aimX = TURRET_X;
  s.aimY = 360;
  s.renderInterp.snap(s.sim);
  return s;
}

function makeBossRuleOverrideEvent(tick: number): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick,
    targetId: 7001,
    kind: 'tidebringer-ashencrown',
    abilityKind: 'rule_override',
    phase: 'trigger',
    x: TURRET_X,
    y: 220,
    value: 1,
  };
}

function makeCoolantBackwashEvent(tick: number): BossAbilityEvent {
  return {
    type: 'boss_ability',
    tick,
    targetId: 7002,
    kind: 'tidebringer-furnace',
    abilityKind: 'heat_flare',
    phase: 'trigger',
    x: TURRET_X,
    y: 260,
    value: 0,
    counterplayBreak: true,
  };
}

function makeOverheatUnlockEvent(tick: number): OverheatEvent {
  return {
    type: 'overheat',
    tick,
    entered: false,
  };
}

function makeTurretBreachEvent(tick: number): TurretHitEvent {
  return {
    type: 'turret_hit',
    tick,
    targetId: 7003,
    damage: 10,
    remainingHp: 90,
    sourceX: TURRET_X,
    sourceY: DEFENSE_LINE_Y - 12,
  };
}

const activeScenes: SceneProbe[] = [];
function track(s: SceneProbe): SceneProbe {
  activeScenes.push(s);
  return s;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Suite 1: R134-1 [P1] Boss Flank Cue, Boss Law Sweep, Coolant-Backwash & externalBossSpitBrightLockMs
// ---------------------------------------------------------------------------

describe('R134-1 [P1]: Boss Flank Cue, Boss Law Sweep, Coolant-Backwash & externalBossSpitBrightLockMs fail-closed guards', () => {
  it('1A. acquireBossFlankCueBright rejects negative/NaN/±Inf/over-cap cooldown & external lock, defeats stale same-tick burst bypass, normalizes -0, and preserves clean same-tick burst', () => {
    const s = track(mountScene(13411));

    for (const bad of ALL_BAD_340) {
      // Primary cooldown corrupt WITH stale same-tick burst cache armed -> must fail closed & clear burst cache!
      s.externalBossSpitBrightLockMs = 0;
      s.bossFlankCueBrightCooldownMs = bad;
      s.bossFlankCueBrightBurstTick = 400;
      s.bossFlankCueBrightBurstState = true;

      expect(
        s.acquireBossFlankCueBright(400),
        `flank cd=${String(bad)} with stale same-tick burst must fail closed`,
      ).toBe(false);
      expect(s.bossFlankCueBrightCooldownMs, `flank cd=${String(bad)} heals to 340`).toBe(340);
      expect(s.bossFlankCueBrightBurstTick, `flank cd=${String(bad)} clears burstTick=-1`).toBe(-1);
      expect(s.bossFlankCueBrightBurstState, `flank cd=${String(bad)} clears burstState=false`).toBe(false);
      // Immediate second call on same tick stays blocked
      expect(s.acquireBossFlankCueBright(400), `flank cd=${String(bad)} blocks immediate same-tick retry`).toBe(false);

      // External boss spit lock corrupt WITH clean cd=0 OR stale same-tick burst -> must fail closed & clear burst cache!
      s.externalBossSpitBrightLockMs = bad;
      s.bossFlankCueBrightCooldownMs = 0;
      s.bossFlankCueBrightBurstTick = 401;
      s.bossFlankCueBrightBurstState = true;

      expect(
        s.acquireBossFlankCueBright(401),
        `externalBossSpitBrightLockMs=${String(bad)} must fail closed`,
      ).toBe(false);
      expect(s.externalBossSpitBrightLockMs, `extLock=${String(bad)} heals to 340`).toBe(340);
      expect(s.bossFlankCueBrightBurstTick, `extLock=${String(bad)} clears flank burstTick=-1`).toBe(-1);
      expect(s.bossFlankCueBrightBurstState, `extLock=${String(bad)} clears flank burstState=false`).toBe(false);
    }

    // -0 normalizes to +0 and opens bright cleanly; legitimate clean same-tick call returns true
    s.externalBossSpitBrightLockMs = -0;
    s.bossFlankCueBrightCooldownMs = -0;
    s.bossFlankCueBrightBurstTick = -1;
    s.bossFlankCueBrightBurstState = false;
    expect(s.acquireBossFlankCueBright(405)).toBe(true);
    expect(Object.is(s.externalBossSpitBrightLockMs, 0)).toBe(true);
    expect(s.bossFlankCueBrightCooldownMs).toBe(340);
    expect(s.acquireBossFlankCueBright(405), 'legitimate same-tick dual-boss flank cue allowed').toBe(true);
  });

  it('1B. bossLawSweepBrightCooldownMs (rule_override) fails closed on negative/NaN/±Inf/over-cap & stale same-tick burst bypass, normalizes -0', () => {
    const s = track(mountScene(13412));

    for (const bad of ALL_BAD_340) {
      // Corrupt primary cooldown with stale same-tick burst cache
      s.externalBossSpitBrightLockMs = 0;
      s.bossLawSweepBrightCooldownMs = bad;
      s.bossLawSweepBrightBurstTick = 500;
      s.bossLawSweepBrightBurstState = true;
      s.bossLawSweepBright = true;

      s.consumeSimEvents([makeBossRuleOverrideEvent(500)]);
      expect(s.bossLawSweepBright, `law cd=${String(bad)} with stale same-tick burst fails closed`).toBe(false);
      expect(s.bossLawSweepBrightCooldownMs, `law cd=${String(bad)} heals to 340`).toBe(340);
      expect(s.bossLawSweepBrightBurstTick, `law cd=${String(bad)} clears burstTick=-1`).toBe(-1);
      expect(s.bossLawSweepBrightBurstState, `law cd=${String(bad)} clears burstState=false`).toBe(false);

      // Corrupt externalBossSpitBrightLockMs with clean primary cd=0 & stale same-tick burst
      s.externalBossSpitBrightLockMs = bad;
      s.bossLawSweepBrightCooldownMs = 0;
      s.bossLawSweepBrightBurstTick = 501;
      s.bossLawSweepBrightBurstState = true;
      s.bossLawSweepBright = true;

      s.consumeSimEvents([makeBossRuleOverrideEvent(501)]);
      expect(s.bossLawSweepBright, `law extLock=${String(bad)} fails closed`).toBe(false);
      expect(s.externalBossSpitBrightLockMs, `law extLock=${String(bad)} heals to 340`).toBe(340);
      expect(s.bossLawSweepBrightBurstTick, `law extLock=${String(bad)} clears burstTick=-1`).toBe(-1);
      expect(s.bossLawSweepBrightBurstState, `law extLock=${String(bad)} clears burstState=false`).toBe(false);
    }

    // -0 opens bright cleanly and preserves clean same-tick burst
    s.externalBossSpitBrightLockMs = -0;
    s.bossLawSweepBrightCooldownMs = -0;
    s.bossLawSweepBrightBurstTick = -1;
    s.bossLawSweepBrightBurstState = false;
    s.consumeSimEvents([makeBossRuleOverrideEvent(505)]);
    expect(s.bossLawSweepBright).toBe(true);
    expect(s.bossLawSweepBrightCooldownMs).toBe(340);
    expect(Object.is(s.externalBossSpitBrightLockMs, 0)).toBe(true);
    s.bossLawSweepBright = false;
    s.consumeSimEvents([makeBossRuleOverrideEvent(505)]);
    expect(s.bossLawSweepBright, 'legitimate same-tick boss law override preserves bright burst').toBe(true);
  });

  it('1C. coolantBackwashSweepBrightCooldownMs fails closed on negative/NaN/±Inf/over-cap & corrupt externalBossSpitBrightLockMs, normalizes -0', () => {
    const s = track(mountScene(13413));

    for (const bad of ALL_BAD_340) {
      s.externalBossSpitBrightLockMs = 0;
      s.coolantBackwashSweepBrightCooldownMs = bad;
      s.coolantBackwashSweepBright = true;

      s.consumeSimEvents([makeCoolantBackwashEvent(600)]);
      expect(s.coolantBackwashSweepBright, `backwash cd=${String(bad)} fails closed`).toBe(false);
      expect(s.coolantBackwashSweepBrightCooldownMs, `backwash cd=${String(bad)} heals to 340`).toBe(340);

      s.externalBossSpitBrightLockMs = bad;
      s.coolantBackwashSweepBrightCooldownMs = 0;
      s.coolantBackwashSweepBright = true;

      s.consumeSimEvents([makeCoolantBackwashEvent(601)]);
      expect(s.coolantBackwashSweepBright, `backwash extLock=${String(bad)} fails closed`).toBe(false);
      expect(s.externalBossSpitBrightLockMs, `backwash extLock=${String(bad)} heals to 340`).toBe(340);
    }

    // -0 opens bright cleanly
    s.externalBossSpitBrightLockMs = -0;
    s.coolantBackwashSweepBrightCooldownMs = -0;
    s.coolantBackwashSweepBright = false;
    s.consumeSimEvents([makeCoolantBackwashEvent(605)]);
    expect(s.coolantBackwashSweepBright).toBe(true);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(340);
    expect(Object.is(s.externalBossSpitBrightLockMs, 0)).toBe(true);
  });

  it('1D. updateVisualEffects heals negative/NaN/±Inf without draining dt, clamps >340 before draining dt, clears stale burst ticks on dt=0, and normalizes -0', () => {
    const s = track(mountScene(13414));

    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.bossFlankCueBrightCooldownMs = bad;
      s.bossFlankCueBrightBurstTick = 700;
      s.bossFlankCueBrightBurstState = true;
      s.bossLawSweepBrightCooldownMs = bad;
      s.bossLawSweepBrightBurstTick = 700;
      s.bossLawSweepBrightBurstState = true;
      s.coolantBackwashSweepBrightCooldownMs = bad;
      s.externalBossSpitBrightLockMs = bad;

      // dt=100: heal fail-closed to full 340ms WITHOUT subtracting 100ms!
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.bossFlankCueBrightCooldownMs, `flank decay(${String(bad)},100)=340`).toBe(340);
      expect(s.bossLawSweepBrightCooldownMs, `law decay(${String(bad)},100)=340`).toBe(340);
      expect(s.coolantBackwashSweepBrightCooldownMs, `backwash decay(${String(bad)},100)=340`).toBe(340);
      expect(s.externalBossSpitBrightLockMs, `extLock decay(${String(bad)},100)=340`).toBe(340);

      // dt=0 with stale same-tick burst ticks -> still heals to 340 and clears burst ticks!
      s.bossFlankCueBrightCooldownMs = bad;
      s.bossFlankCueBrightBurstTick = 701;
      s.bossFlankCueBrightBurstState = true;
      s.bossLawSweepBrightCooldownMs = bad;
      s.bossLawSweepBrightBurstTick = 701;
      s.bossLawSweepBrightBurstState = true;
      s.updateVisualEffects(0, 0, 0, 0, 0);
      expect(s.bossFlankCueBrightBurstTick, `flank dt=0(${String(bad)}) clears burstTick`).toBe(-1);
      expect(s.bossFlankCueBrightBurstState, `flank dt=0(${String(bad)}) clears burstState`).toBe(false);
      expect(s.bossLawSweepBrightBurstTick, `law dt=0(${String(bad)}) clears burstTick`).toBe(-1);
      expect(s.bossLawSweepBrightBurstState, `law dt=0(${String(bad)}) clears burstState`).toBe(false);
    }

    // Over-cap huge finite (1e9) clamps to 340 BEFORE subtracting dt=100 -> 240, then drains cleanly to 0!
    s.bossFlankCueBrightCooldownMs = 1e9;
    s.bossLawSweepBrightCooldownMs = 1e9;
    s.coolantBackwashSweepBrightCooldownMs = 1e9;
    s.externalBossSpitBrightLockMs = 1e9;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.bossFlankCueBrightCooldownMs).toBe(240);
    expect(s.bossLawSweepBrightCooldownMs).toBe(240);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(240);
    expect(s.externalBossSpitBrightLockMs).toBe(240);

    s.updateVisualEffects(240, 240, 0, 240, 240);
    expect(s.bossFlankCueBrightCooldownMs).toBe(0);
    expect(s.bossLawSweepBrightCooldownMs).toBe(0);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(0);
    expect(s.externalBossSpitBrightLockMs).toBe(0);

    // -0 normalization
    s.bossFlankCueBrightCooldownMs = -0;
    s.bossLawSweepBrightCooldownMs = -0;
    s.coolantBackwashSweepBrightCooldownMs = -0;
    s.externalBossSpitBrightLockMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.bossFlankCueBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.bossLawSweepBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.coolantBackwashSweepBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.externalBossSpitBrightLockMs, 0)).toBe(true);

    // Cross-pool notify with corrupt negative cooldown clears stale same-tick burst tick
    s.bossFlankCueBrightCooldownMs = -50;
    s.bossFlankCueBrightBurstTick = 710;
    s.bossFlankCueBrightBurstState = true;
    s.bossLawSweepBrightCooldownMs = -50;
    s.bossLawSweepBrightBurstTick = 710;
    s.bossLawSweepBrightBurstState = true;
    s.notifyCrossPoolBrightBurstOpened('scene_fx', false, false, 710);
    expect(s.bossFlankCueBrightCooldownMs).toBe(340);
    expect(s.bossFlankCueBrightBurstTick).toBe(-1);
    expect(s.bossFlankCueBrightBurstState).toBe(false);
    expect(s.bossLawSweepBrightCooldownMs).toBe(340);
    expect(s.bossLawSweepBrightBurstTick).toBe(-1);
    expect(s.bossLawSweepBrightBurstState).toBe(false);

    // Cross-pool notify preserves sibling finite >340 (460/480) while clearing stale burst ticks,
    // and subsequent updateVisualEffects(100) clamps to 340 before draining -> 240
    s.bossFlankCueBrightCooldownMs = 460;
    s.bossFlankCueBrightBurstTick = 711;
    s.bossFlankCueBrightBurstState = true;
    s.coolantBackwashSweepBrightCooldownMs = 460;
    s.bossLawSweepBrightCooldownMs = 480;
    s.bossLawSweepBrightBurstTick = 711;
    s.bossLawSweepBrightBurstState = true;
    s.overheatUnlockBrightCooldownMs = 470;
    s.notifyCrossPoolBrightBurstOpened('horde', false, false, 711);
    expect(s.bossFlankCueBrightCooldownMs).toBe(460);
    expect(s.bossFlankCueBrightBurstTick).toBe(-1);
    expect(s.bossFlankCueBrightBurstState).toBe(false);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(460);
    expect(s.bossLawSweepBrightCooldownMs).toBe(480);
    expect(s.bossLawSweepBrightBurstTick).toBe(-1);
    expect(s.bossLawSweepBrightBurstState).toBe(false);
    expect(s.overheatUnlockBrightCooldownMs).toBe(470);
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.bossFlankCueBrightCooldownMs).toBe(240);
    expect(s.coolantBackwashSweepBrightCooldownMs).toBe(240);
    expect(s.bossLawSweepBrightCooldownMs).toBe(240);
    expect(s.overheatUnlockBrightCooldownMs).toBe(240);
  });
});

// ---------------------------------------------------------------------------
// Suite 2: R134-2 [P1] overheatUnlockBrightCooldownMs & externalOverheatUnlockSpitLockMs
// ---------------------------------------------------------------------------

describe('R134-2 [P1]: overheatUnlockBrightCooldownMs & externalOverheatUnlockSpitLockMs fail-closed guards', () => {
  it('2A. overheat unlock gate fails closed on negative/NaN/±Inf/over-cap for both primary & companion lock, normalizes -0', () => {
    const s = track(mountScene(13421, 'ashrain'));

    for (const bad of ALL_BAD_340) {
      // Primary overheatUnlockBrightCooldownMs corrupt
      for (const r of s.impactRings) r.active = false;
      s.overheatRecoveryFx.clear();
      s.hitImpactRingBrightCooldownMs = 0;
      s.externalSceneBrightLockMs = 0;
      s.externalOverheatUnlockSpitLockMs = 0;
      s.overheatUnlockReticleMs = 0;
      s.overheatUnlockBrightCooldownMs = bad;

      s.consumeSimEvents([makeOverheatUnlockEvent(800)]);
      expect(s.overheatUnlockBrightCooldownMs, `overheat primary=${String(bad)} heals to 340`).toBe(340);
      expect(s.overheatUnlockReticleMs, `overheat primary=${String(bad)} suppresses bright reticle`).toBe(0);
      expect(s.overheatRecoveryFx.getSnapshot()?.bright, `overheat primary=${String(bad)} throttles recoveryFx`).toBe(false);
      expect(
        s.impactRings.filter((r) => r.active).every((r) => r.bright === false),
        `overheat primary=${String(bad)} throttles exit ring`,
      ).toBe(true);

      // Companion externalOverheatUnlockSpitLockMs corrupt
      for (const r of s.impactRings) r.active = false;
      s.overheatRecoveryFx.clear();
      s.hitImpactRingBrightCooldownMs = 0;
      s.externalSceneBrightLockMs = 0;
      s.overheatUnlockBrightCooldownMs = 0;
      s.overheatUnlockReticleMs = 0;
      s.externalOverheatUnlockSpitLockMs = bad;

      s.consumeSimEvents([makeOverheatUnlockEvent(801)]);
      expect(s.externalOverheatUnlockSpitLockMs, `overheat companion=${String(bad)} heals to 340`).toBe(340);
      expect(s.overheatUnlockReticleMs, `overheat companion=${String(bad)} suppresses bright reticle`).toBe(0);
      expect(s.overheatRecoveryFx.getSnapshot()?.bright, `overheat companion=${String(bad)} throttles recoveryFx`).toBe(false);
    }

    // -0 normalizes cleanly and permits bright unlock
    for (const r of s.impactRings) r.active = false;
    s.overheatRecoveryFx.clear();
    s.hitImpactRingBrightCooldownMs = 0;
    s.externalSceneBrightLockMs = 0;
    s.overheatUnlockBrightCooldownMs = -0;
    s.externalOverheatUnlockSpitLockMs = -0;
    s.consumeSimEvents([makeOverheatUnlockEvent(805)]);
    expect(s.overheatUnlockBrightCooldownMs).toBe(340);
    expect(Object.is(s.externalOverheatUnlockSpitLockMs, 0)).toBe(true);
    expect(s.overheatUnlockReticleMs).toBeGreaterThan(0);
    expect(s.overheatRecoveryFx.getSnapshot()?.bright).toBe(true);
  });

  it('2B. updateVisualEffects heals negative/NaN/±Inf to full 340ms WITHOUT draining dt, clamps 1e308 before subtracting dt (m5-3 lock), and normalizes -0', () => {
    const s = track(mountScene(13422, 'ashrain'));

    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.overheatUnlockBrightCooldownMs = bad;
      s.externalOverheatUnlockSpitLockMs = bad;
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(
        s.overheatUnlockBrightCooldownMs,
        `overheatUnlock(${String(bad)}, dt=100) holds full 340 without draining`,
      ).toBe(340);
      expect(
        s.externalOverheatUnlockSpitLockMs,
        `extOverheatLock(${String(bad)}, dt=100) holds full 340 without draining`,
      ).toBe(340);
    }

    // m5-3 locked contract: finite > 340 (1e308) clamps to 340 BEFORE subtracting 100ms -> 240ms
    s.overheatUnlockBrightCooldownMs = 1e308;
    s.externalOverheatUnlockSpitLockMs = 1e308;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.overheatUnlockBrightCooldownMs).toBe(240);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(240);

    // core-slice-r-r131 locked contract: +Infinity at dt=0 heals to 340
    s.externalOverheatUnlockSpitLockMs = Number.POSITIVE_INFINITY;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.externalOverheatUnlockSpitLockMs).toBe(340);

    // -0 normalizes to +0
    s.overheatUnlockBrightCooldownMs = -0;
    s.externalOverheatUnlockSpitLockMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.overheatUnlockBrightCooldownMs, 0)).toBe(true);
    expect(Object.is(s.externalOverheatUnlockSpitLockMs, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Suite 3: R134-4 [P2] breachFlash (550), redlineEnter (750), reticleThermalVisualBrink (340), reticleChamberBacking (340)
// ---------------------------------------------------------------------------

describe('R134-4 [P2]: 4 remaining scene cooldowns fail closed, clamp huge finite before decay, and normalize -0', () => {
  it('3A. breachFlashCooldownMs (cap 550): gate & decay fail closed on <0/NaN/±Inf, clamp 50_000 before subtracting dt, normalize -0', () => {
    const s = track(mountScene(13431));

    for (const bad of ALL_BAD_550) {
      s.breachFlashMs = 0;
      s.breachFlashCooldownMs = bad;
      s.consumeSimEvents([makeTurretBreachEvent(900)]);
      expect(s.breachFlashMs, `breach gate(${String(bad)}) fails closed (no flash)`).toBe(0);
      expect(s.breachFlashCooldownMs, `breach gate(${String(bad)}) heals to 550`).toBe(550);
    }

    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.breachFlashCooldownMs = bad;
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.breachFlashCooldownMs, `breach decay(${String(bad)}, 100) holds full 550`).toBe(550);
    }

    s.breachFlashCooldownMs = 50_000;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.breachFlashCooldownMs, 'breach decay(50_000, 100) clamps 550 -> 450').toBe(450);

    s.breachFlashCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.breachFlashCooldownMs, 0)).toBe(true);

    // -0 at gate triggers breach flash cleanly
    s.breachFlashMs = 0;
    s.breachFlashCooldownMs = -0;
    s.consumeSimEvents([makeTurretBreachEvent(901)]);
    expect(s.breachFlashMs).toBeGreaterThan(0);
    expect(s.breachFlashCooldownMs).toBe(550);
  });

  it('3B. redlineEnterCooldownMs (cap 750): gate & decay fail closed on <0/NaN/±Inf, clamp 50_000 before subtracting dt, normalize -0', () => {
    const s = track(mountScene(13432, 'ashrain'));
    const maxHeat = s.sim.turret.spec.maxHeat;

    for (const bad of ALL_BAD_750) {
      s.wasInRedlineZone = false;
      s.prevHeatRatioForRedline = 0.2;
      s.sim.turret.heat = maxHeat * 0.85;
      s.sim.turret.inRedlineZone = true;
      s.redlineEnterFlashMs = 999;
      s.redlineEnterCooldownMs = bad;

      s.updateVisualEffects(0, 0, 0, 0, 0);
      expect(s.redlineEnterCooldownMs, `redline gate(${String(bad)}, dt=0) heals to 750`).toBe(750);
      expect(s.redlineEnterFlashMs, `redline gate(${String(bad)}) does not trigger flash`).toBe(999);
    }

    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.wasInRedlineZone = false;
      s.prevHeatRatioForRedline = 0.2;
      s.sim.turret.heat = maxHeat * 0.85;
      s.sim.turret.inRedlineZone = true;
      s.redlineEnterFlashMs = 999;
      s.redlineEnterCooldownMs = bad;

      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.redlineEnterCooldownMs, `redline(${String(bad)}, 100) holds full 750`).toBe(750);
      expect(s.redlineEnterFlashMs, `redline(${String(bad)}) does not trigger flash`).toBe(999);
    }

    // Huge finite 50_000 clamps to 750 BEFORE subtracting 100 -> 650 (no flash, no permanent lockout)
    s.wasInRedlineZone = false;
    s.prevHeatRatioForRedline = 0.2;
    s.sim.turret.heat = maxHeat * 0.85;
    s.sim.turret.inRedlineZone = true;
    s.redlineEnterFlashMs = 999;
    s.redlineEnterCooldownMs = 50_000;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.redlineEnterCooldownMs).toBe(650);
    expect(s.redlineEnterFlashMs).toBe(999);

    // -0 normalizes to +0 and triggers redline enter cleanly
    s.wasInRedlineZone = false;
    s.prevHeatRatioForRedline = 0.2;
    s.sim.turret.heat = maxHeat * 0.85;
    s.sim.turret.inRedlineZone = true;
    s.redlineEnterFlashMs = 999;
    s.redlineEnterCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.redlineEnterFlashMs).toBe(0);
    expect(s.redlineEnterCooldownMs).toBe(750);

    // Clean -0 with low heat normalizes to +0 without triggering
    s.sim.turret.heat = 0;
    s.sim.turret.inRedlineZone = false;
    s.redlineEnterCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.redlineEnterCooldownMs, 0)).toBe(true);
  });

  it('3C. reticleThermalVisualBrinkCooldownMs (cap 340): sync gate, updateVisualEffects, openArmory & Armory update fail closed, clamp 50_000, normalize -0', () => {
    const s = track(mountScene(13433, 'ashrain'));
    s.devTurretOverride = null;
    const maxHeat = s.sim.turret.spec.maxHeat;

    // Gate: syncReticleThermalVisualBrink fails closed on <0/NaN/±Inf/>340
    for (const bad of ALL_BAD_340) {
      s.reticleThermalVisualBrink = false;
      s.reticleThermalVisualBrinkCooldownMs = bad;
      const entered = s.syncReticleThermalVisualBrink({ heatFrac: 0.92, valid: true }, true);
      expect(entered, `brink gate(${String(bad)}) fails closed`).toBe(false);
      expect(s.reticleThermalVisualBrink).toBe(false);
      expect(s.reticleThermalVisualBrinkCooldownMs, `brink gate(${String(bad)}) heals to 340`).toBe(340);
    }

    // Decay in updateVisualEffects (inactive Brink)
    s.sim.turret.heat = maxHeat * 0.2;
    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.reticleThermalVisualBrink = false;
      s.reticleThermalVisualBrinkCooldownMs = bad;
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.reticleThermalVisualBrinkCooldownMs, `brink decay(${String(bad)}, 100) holds 340`).toBe(340);
    }

    s.reticleThermalVisualBrink = false;
    s.reticleThermalVisualBrinkCooldownMs = 50_000;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.reticleThermalVisualBrinkCooldownMs, 'brink decay(50_000, 100) clamps 340 -> 240').toBe(240);

    // -0 normalization & clean entry
    s.reticleThermalVisualBrink = false;
    s.reticleThermalVisualBrinkCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.reticleThermalVisualBrinkCooldownMs, 0)).toBe(true);
    expect(s.syncReticleThermalVisualBrink({ heatFrac: 0.92, valid: true }, true)).toBe(true);
    expect(s.reticleThermalVisualBrinkCooldownMs).toBe(340);

    // openArmory & Armory update(): active Brink + 50_000 clamps to 340; inactive corrupt heals to 340 without draining; inactive 50_000 clamps before draining
    s.update(2000, 16);
    s.reticleThermalVisualBrink = true;
    s.reticleThermalVisualBrinkCooldownMs = 50_000;
    s.openArmory(0);
    expect(s.reticleThermalVisualBrink).toBe(false);
    expect(s.reticleThermalVisualBrinkCooldownMs, 'openArmory clamps over-cap active Brink to 340').toBe(340);

    s.reticleThermalVisualBrinkCooldownMs = -50;
    s.update(2040, 40);
    expect(s.reticleThermalVisualBrinkCooldownMs, 'armory update(-50, dt=40) holds full 340').toBe(340);

    s.reticleThermalVisualBrinkCooldownMs = Number.NaN;
    s.update(2080, 40);
    expect(s.reticleThermalVisualBrinkCooldownMs, 'armory update(NaN, dt=40) holds full 340').toBe(340);

    s.reticleThermalVisualBrinkCooldownMs = 50_000;
    s.update(2120, 40);
    expect(s.reticleThermalVisualBrinkCooldownMs, 'armory update(50_000, dt=40) clamps 340 -> 300').toBe(300);

    s.closeArmoryResumeRun(false);
  });

  it('3D. reticleChamberBackingCooldownMs (cap 340): renderWorld gate, updateVisualEffects & Armory update fail closed, clamp 50_000, normalize -0', () => {
    const s = track(mountScene(13434, 'ashlance'));
    s.devTurretOverride = null;
    s.sim.turret.throttleTier = 0;
    s.sim.turret.fireCooldown = 0.45;
    s.reticleChamberReadyMs = 0;

    // Gate in renderWorld: fails closed on <0/NaN/±Inf/>340
    for (const bad of ALL_BAD_340) {
      s.reticleChamberVisualActive = false;
      s.reticleChamberBackingCooldownMs = bad;
      s.renderWorld(1);
      expect(s.reticleChamberVisualActive, `chamber gate(${String(bad)}) fails closed`).toBe(false);
      expect(s.reticleChamberBackingCooldownMs, `chamber gate(${String(bad)}) heals to 340`).toBe(340);
    }

    // -0 opens chamber backing cleanly
    s.reticleChamberVisualActive = false;
    s.reticleChamberBackingCooldownMs = -0;
    s.renderWorld(1);
    expect(s.reticleChamberVisualActive).toBe(true);
    expect(s.reticleChamberBackingCooldownMs).toBe(340);

    // Decay in updateVisualEffects (inactive)
    for (const bad of CORRUPT_NO_DRAIN_VALUES) {
      s.reticleChamberVisualActive = false;
      s.reticleChamberBackingCooldownMs = bad;
      s.updateVisualEffects(100, 100, 0, 100, 100);
      expect(s.reticleChamberBackingCooldownMs, `chamber decay(${String(bad)}, 100) holds 340`).toBe(340);
    }

    s.reticleChamberVisualActive = false;
    s.reticleChamberBackingCooldownMs = 50_000;
    s.updateVisualEffects(100, 100, 0, 100, 100);
    expect(s.reticleChamberBackingCooldownMs, 'chamber decay(50_000, 100) clamps 340 -> 240').toBe(240);

    s.reticleChamberVisualActive = false;
    s.reticleChamberBackingCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.reticleChamberBackingCooldownMs, 0)).toBe(true);

    // Armory update() decay
    s.update(3000, 16);
    s.openArmory(0);
    s.reticleChamberBackingCooldownMs = -50;
    s.update(3040, 40);
    expect(s.reticleChamberBackingCooldownMs, 'armory chamber(-50, dt=40) holds full 340').toBe(340);

    s.reticleChamberBackingCooldownMs = Number.NaN;
    s.update(3080, 40);
    expect(s.reticleChamberBackingCooldownMs, 'armory chamber(NaN, dt=40) holds full 340').toBe(340);

    s.reticleChamberBackingCooldownMs = 50_000;
    s.update(3120, 40);
    expect(s.reticleChamberBackingCooldownMs, 'armory chamber(50_000, dt=40) clamps 340 -> 300').toBe(300);

    s.closeArmoryResumeRun(false);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: Live 16783 Visual Flaw #1 — Suppress Stray Dashed Turret Sightline Behind Upgrade Modal
// ---------------------------------------------------------------------------

describe('Live 16783 Visual Flaw #1: suppress dashed turret sightline when Upgrade Modal is active (WebGL + Canvas2D)', () => {
  it('4A. hides turret sightline when phase === "upgrade" with upgradeChoices.length > 0 OR lastUpgradeOverlayValid === true, while preserving combat, intermission, defeat, and empty-upgrade-harness controls', () => {
    const s = track(mountScene(13441, 'ashrain'));
    s.sim.ashers = [];
    s.sim.projectiles = [];
    s.sim.turret.aimAngle = -Math.PI / 2 - 0.25;
    s.sim.turret.spec = { ...s.sim.turret.spec, delivery: undefined };
    if (s.sim.expansionMods) {
      s.sim.expansionMods.guardrailMaxWallBounces = 0;
    }
    s.renderInterp.snap(s.sim);

    const sampleChoices = [
      { id: 'c1', name: '强化1', category: '炮体改造' as const, summary: '测试效果' },
      { id: 'c2', name: '强化2', category: '弹道附加' as const, summary: '测试效果' },
    ];

    for (const backend of ['webgl', 'canvas2d'] as const) {
      const worldGfx = backend === 'webgl' ? new WebGLSpyGraphics() : new Canvas2DSpyGraphics();
      const fxGfx = backend === 'webgl' ? new WebGLSpyGraphics() : new Canvas2DSpyGraphics();
      s.worldGfx = worldGfx;
      s.fxGfx = fxGfx;

      // Baseline without sightline (victory always hides sightline)
      s.sim.phase = 'victory';
      s.sim.upgradeChoices = [];
      s.lastUpgradeOverlayValid = false;
      s.renderWorld(1);
      const victoryWorldSigs = worldGfx.ops.map((o) => o.sig);

      // Case 1: Real Upgrade Modal frame 0 (upgradeChoices populated, lastUpgradeOverlayValid still false) -> ZERO sightline!
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = sampleChoices;
      s.lastUpgradeOverlayValid = false;
      s.renderWorld(1);
      expect(
        worldGfx.ops.map((o) => o.sig),
        `${backend}: upgrade with upgradeChoices.length > 0 must emit ZERO sightline ops`,
      ).toEqual(victoryWorldSigs);

      // Case 2: Upgrade Modal with lastUpgradeOverlayValid === true (even with empty choices) -> ZERO sightline!
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = [];
      s.lastUpgradeOverlayValid = true;
      s.renderWorld(1);
      expect(
        worldGfx.ops.map((o) => o.sig),
        `${backend}: upgrade with lastUpgradeOverlayValid=true must emit ZERO sightline ops`,
      ).toEqual(victoryWorldSigs);

      // Case 3: Locked webgl-hotpath-zero-legacy harness control (phase='upgrade', upgradeChoices=[], lastUpgradeOverlayValid=false) -> STILL draws sightline!
      s.sim.phase = 'upgrade';
      s.sim.upgradeChoices = [];
      s.lastUpgradeOverlayValid = false;
      s.renderWorld(1);
      expect(
        worldGfx.ops.length,
        `${backend}: empty upgrade harness control still draws sightline`,
      ).toBeGreaterThan(victoryWorldSigs.length);

      // Case 4: Positive controls — combat, intermission, defeat ALL still draw sightline!
      for (const activePhase of ['combat', 'intermission', 'defeat'] as const) {
        s.sim.phase = activePhase;
        s.sim.upgradeChoices = [];
        s.lastUpgradeOverlayValid = false;
        s.renderWorld(1);
        expect(
          worldGfx.ops.length,
          `${backend}: phase="${activePhase}" positive control draws sightline`,
        ).toBeGreaterThan(victoryWorldSigs.length);
      }
    }
  });
});
