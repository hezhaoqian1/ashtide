import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_VISUAL_TIME_MS,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import type { RenderInterpolationTracker } from '../src/game/renderInterpolation.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
type TurretId = keyof typeof TURRET_BY_ID;
import {
  DEFENSE_LINE_Y,
  TURRET_X,
  TURRET_Y,
  createSimState,
  turretDefToCreateSimOptions,
  type FireEvent,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// 1. Headless Phaser Scene Harness (strictly typed, zero-DOM, zero-NaN spy)
// ---------------------------------------------------------------------------

class WebGLSpyGraphics {
  public readonly sigs: string[] = [];
  public nanCount = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private lineColor = 0;
  private lineAlpha = 1;

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        this.nanCount += 1;
      }
    }
  }

  public clear(): this {
    this.sigs.length = 0;
    this.nanCount = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color >>> 0;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(w: number, color: number, alpha = 1): this {
    this.checkFinite(w, color, alpha);
    this.lineColor = color >>> 0;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.sigs.push(
      `rect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`,
    );
    return this;
  }
  public fillRoundedRect(x: number, y: number, w: number, h: number, r: number): this {
    this.checkFinite(x, y, w, h, r);
    this.sigs.push(
      `rrect:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)},${r.toFixed(2)}`,
    );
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
    this.sigs.push(
      `tri:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x0.toFixed(2)},${y0.toFixed(2)},${x1.toFixed(2)},${y1.toFixed(2)},${x2.toFixed(2)},${y2.toFixed(2)}`,
    );
    return this;
  }
  public fillCircle(x: number, y: number, r: number): this {
    this.checkFinite(x, y, r);
    this.sigs.push(
      `circ:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}:${x.toFixed(2)},${y.toFixed(2)},${r.toFixed(2)}`,
    );
    return this;
  }
  public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
    this.checkFinite(x0, y0, x1, y1);
    this.sigs.push(
      `line:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x0.toFixed(2)},${y0.toFixed(2)},${x1.toFixed(2)},${y1.toFixed(2)}`,
    );
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.sigs.push(
      `srect:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`,
    );
    return this;
  }
  public strokeCircle(x: number, y: number, r: number): this {
    this.checkFinite(x, y, r);
    this.sigs.push(
      `scirc:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}:${x.toFixed(2)},${y.toFixed(2)},${r.toFixed(2)}`,
    );
    return this;
  }
  public arc(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(x: number, y: number): this { this.checkFinite(x, y); return this; }
  public lineTo(x: number, y: number): this { this.checkFinite(x, y); return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.sigs.push(`fpath:${this.fillColor.toString(16)}:${this.fillAlpha.toFixed(3)}`);
    return this;
  }
  public strokePath(): this {
    this.sigs.push(`spath:${this.lineColor.toString(16)}:${this.lineAlpha.toFixed(3)}`);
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

interface AegisBoltSlot {
  active: boolean;
  bright: boolean;
  elapsedMs: number;
  durationMs: number;
  impactBrightEvaluated: boolean;
  impactBright: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  worldGfx: unknown;
  fxGfx: unknown;
  renderInterp: RenderInterpolationTracker;
  armoryOpen: boolean;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  leftClickBuffered: boolean;
  overheatMisfireCooldownMs: number;
  overheatMisfireTwitchMs: number;
  overheatMisfireTapMs: number;
  heavyFireShakeCooldownMs: number;
  heavyFireShakeLastDelivery: string;
  spitLockMs: number;
  externalSceneBrightLockMs: number;
  sceneBrightBurstTick: number;
  hitImpactRingBrightCooldownMs: number;
  sparkBrightCooldownMs: number;
  muzzleFlashBrightCooldownMs: number;
  chainSweepBrightCooldownMs: number;
  aegisDeflectedBoltClockMs: number;
  aegisDeflectedBoltOnsetTimesMs: Float64Array;
  aegisDeflectedBoltOnsetCursor: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  externalAegisDeflectedBoltBrightLockMs: number;
  bossExternalAegisImpactLockMs: number;
  aegisDeflectedBolts: AegisBoltSlot[];
  aegisDeflectedBoltActiveCount: number;
  soundEngine: {
    playOverheatMisfireClick: () => boolean;
  };
  events: { emit: (ev: string) => void };
  input: { emit: (ev: string, ...args: unknown[]) => void };
  create: () => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  updateVisualEffects: (
    rawDtMs: number,
    effDtMs: number,
    frozenDtMs: number,
    strobeCooldownDtMs?: number,
    strictStrobeDtMs?: number,
  ) => void;
  renderWorld: (alpha: number) => void;
  drawTurret: (
    g: unknown,
    fx: unknown,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
    deferOverheatRecoveryFx?: boolean,
  ) => boolean;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  considerCustomShake: (mag: number, angle: number, durationMs: number) => void;
  tryConsumeAegisDeflectedBoltBrightOnset: () => boolean;
  spawnAegisDeflectedBolt: (sx: number, sy: number, tx: number, ty: number) => boolean;
  updateAegisDeflectedBolts: (dtMs: number, advanceClock?: boolean) => void;
  resetAegisDeflectedBolts: (preserveCooldown?: boolean) => void;
  isSceneBrightLocked: (tick: number) => boolean;
}

const activeScenes: SceneProbe[] = [];

afterEach(() => {
  while (activeScenes.length > 0) {
    activeScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

function mountScene(seed = 13501, turretId: TurretId = 'ashrain'): SceneProbe {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  activeScenes.push(s);
  s.sim = createSimState(seed, turretDefToCreateSimOptions(TURRET_BY_ID[turretId]));
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1.0,
    shakeEnabled: true,
    shakeIntensity: 1.0,
    reducedMotion: false,
  };
  s.prefersReducedMotion = false;
  s.aimX = TURRET_X;
  s.aimY = 360;
  s.visualTimeMs = 200;
  s.renderInterp.snap(s.sim);
  return s;
}

function makeMousePointer(x: number, y: number, leftDown: boolean) {
  return {
    id: 0,
    x,
    y,
    button: 0 as const,
    wasTouch: false,
    wasCanceled: false,
    pointerType: 'mouse',
    isDown: leftDown,
    leftButtonDown: () => leftDown,
    rightButtonDown: () => false,
  };
}

function makePierceFireEvent(tick: number): FireEvent {
  return {
    type: 'fire',
    tick,
    weaponId: 'ridgebreaker',
    muzzleX: TURRET_X,
    muzzleY: TURRET_Y - 34,
    angle: -Math.PI * 0.5,
    heatRatio: 0.25,
    delivery: 'pierce_slug',
  };
}

const ALL_TURRET_IDS: readonly TurretId[] = [
  'ashrain',
  'ridgebreaker',
  'mawbore',
  'cinderlob',
  'ashlance',
  'tidereel',
];

const FAIL_CLOSED_CORRUPT = [
  -1,
  -50,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
] as const;

// ---------------------------------------------------------------------------
// Suite 1: R135-1 [P1] reducedMotion Barrel Recoil, renderRecoil Clamp & misfireTwitchPx Guard
// ---------------------------------------------------------------------------

describe('R135-1 [P1]: reducedMotion barrel recoil suppression, renderRecoil [0,1] clamp & misfireTwitchPx NaN/over-cap guard', () => {
  it('1.1 suppresses live barrel recoil under accessibility.reducedMotion and prefersReducedMotion across all 6 turret deliveries while preserving 4.5px static overheat-lock retract', () => {
    for (const turretId of ALL_TURRET_IDS) {
      const s = mountScene(13510, turretId);
      const wg = new WebGLSpyGraphics();
      const fg = new WebGLSpyGraphics();
      s.worldGfx = wg;
      s.fxGfx = fg;
      s.sim.turret.aimAngle = -Math.PI * 0.5;
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 0;

      // Positive control: reducedMotion=false MUST visibly kick barrel when recoil=1 vs recoil=0
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false };
      s.prefersReducedMotion = false;
      s.sim.turret.recoil = 0;
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      const fullMotionZero = wg.sigs.join('|');

      s.sim.turret.recoil = 1;
      s.renderInterp.snap(s.sim);
      s.renderWorld(1);
      const fullMotionKick = wg.sigs.join('|');
      expect(fullMotionKick, `${turretId}: reducedMotion=false kicks barrel on recoil=1`).not.toBe(
        fullMotionZero,
      );

      // Both accessibility.reducedMotion=true AND prefersReducedMotion=true MUST freeze barrel recoil
      for (const mode of ['setting', 'osPref'] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          reducedMotion: mode === 'setting',
        };
        s.prefersReducedMotion = mode === 'osPref';

        s.sim.turret.overheated = false;
        s.sim.turret.recoil = 0;
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        const rmZero = wg.sigs.join('|');
        const rmZeroFx = fg.sigs.join('|');

        s.sim.turret.recoil = 1;
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        expect(wg.nanCount, `${turretId}/${mode} worldGfx zero NaN`).toBe(0);
        expect(fg.nanCount, `${turretId}/${mode} fxGfx zero NaN`).toBe(0);
        expect(
          wg.sigs.join('|'),
          `${turretId}/${mode}: recoil=1 MUST match recoil=0 bit-for-bit under reducedMotion`,
        ).toBe(rmZero);
        expect(
          fg.sigs.join('|'),
          `${turretId}/${mode}: fxGfx recoil=1 MUST match recoil=0 under reducedMotion`,
        ).toBe(rmZeroFx);

        // Static overheat-lock retract (overheatBarrelRetractPx = 4.5px) MUST stay intact under reducedMotion
        s.sim.turret.overheated = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat;
        s.sim.turret.recoil = 0;
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        const rmOverheatZero = wg.sigs.join('|');
        expect(
          rmOverheatZero,
          `${turretId}/${mode}: static overheat-lock posture cue preserved under reducedMotion`,
        ).not.toBe(rmZero);

        s.sim.turret.recoil = 1;
        s.renderInterp.snap(s.sim);
        s.renderWorld(1);
        expect(
          wg.sigs.join('|'),
          `${turretId}/${mode}: overheated recoil=1 still matches overheated recoil=0`,
        ).toBe(rmOverheatZero);
      }
    }
  });

  it('1.2 clamps unclamped / hostile renderRecoil (NaN, ±Infinity, -5, +50) to [0, 1] in both renderWorld() and direct drawTurret()', () => {
    const s = mountScene(13512, 'ashrain');
    const wg = new WebGLSpyGraphics();
    const fg = new WebGLSpyGraphics();
    s.worldGfx = wg;
    s.fxGfx = fg;
    s.sim.turret.aimAngle = -Math.PI * 0.5;
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;

    // Baseline recoil=0 and recoil=1 via direct drawTurret
    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 0);
    const base0 = wg.sigs.join('|');

    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 1);
    const base1 = wg.sigs.join('|');
    expect(base1).not.toBe(base0);

    for (const badZero of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -5]) {
      wg.clear();
      fg.clear();
      s.drawTurret(wg, fg, -Math.PI * 0.5, badZero);
      expect(wg.nanCount, `drawTurret(${String(badZero)}) worldGfx zero NaN`).toBe(0);
      expect(fg.nanCount, `drawTurret(${String(badZero)}) fxGfx zero NaN`).toBe(0);
      expect(wg.sigs.join('|'), `drawTurret(${String(badZero)}) clamps to recoil=0`).toBe(base0);
    }

    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 50);
    expect(wg.nanCount).toBe(0);
    expect(wg.sigs.join('|'), 'drawTurret(50) clamps cleanly to recoil=1').toBe(base1);

    // renderWorld() path with unclamped turret.recoil
    s.sim.turret.recoil = 0;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    const world0 = wg.sigs.join('|');

    s.sim.turret.recoil = 1;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    const world1 = wg.sigs.join('|');

    s.sim.turret.recoil = -5;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(wg.nanCount).toBe(0);
    expect(wg.sigs.join('|'), 'renderWorld(recoil=-5) clamps to 0').toBe(world0);

    s.sim.turret.recoil = 50;
    s.renderInterp.snap(s.sim);
    s.renderWorld(1);
    expect(wg.nanCount).toBe(0);
    expect(wg.sigs.join('|'), 'renderWorld(recoil=50) clamps to 1').toBe(world1);
  });

  it('1.3 guards misfireTwitchPx against NaN/±Infinity barrel poison and clamps overheatMisfireTwitchMs ratio to [0, 1]', () => {
    const s = mountScene(13513, 'ashrain');
    const wg = new WebGLSpyGraphics();
    const fg = new WebGLSpyGraphics();
    s.worldGfx = wg;
    s.fxGfx = fg;
    s.sim.turret.aimAngle = -Math.PI * 0.5;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.sim.turret.recoil = 0;

    // Baseline twitch = 0
    s.overheatMisfireTwitchMs = 0;
    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 0);
    const baseZero = wg.sigs.join('|');

    // Positive control: valid mid-twitch 55ms visibly shifts barrel forward
    s.overheatMisfireTwitchMs = 55;
    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 0);
    expect(wg.nanCount).toBe(0);
    expect(wg.sigs.join('|'), 'valid twitch=55ms visibly shifts barrel').not.toBe(baseZero);

    // Non-finite & negative values MUST produce zero NaN and match twitch=0
    for (const badTwitch of [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      -50,
    ]) {
      s.overheatMisfireTwitchMs = badTwitch;
      wg.clear();
      fg.clear();
      s.drawTurret(wg, fg, -Math.PI * 0.5, 0);
      expect(wg.nanCount, `misfireTwitch=${String(badTwitch)} zero NaN worldGfx`).toBe(0);
      expect(fg.nanCount, `misfireTwitch=${String(badTwitch)} zero NaN fxGfx`).toBe(0);
      expect(
        wg.sigs.join('|'),
        `misfireTwitch=${String(badTwitch)} matches twitch=0 cleanly`,
      ).toBe(baseZero);
    }

    // Over-cap 165ms (unclamped sin(1.5*PI) = -1 -> inverted negative twitch!) clamps ratio to 1 (sin(PI) ~ 0)
    s.overheatMisfireTwitchMs = 165;
    wg.clear();
    fg.clear();
    s.drawTurret(wg, fg, -Math.PI * 0.5, 0);
    expect(wg.nanCount).toBe(0);
    expect(wg.sigs.join('|'), 'over-cap twitch=165ms clamps cleanly (no negative sin thrust)').toBe(
      baseZero,
    );
  });
});

// ---------------------------------------------------------------------------
// Suite 2: R135-4 [P1] Aegis Non-Cursor Slot Corruption & Lossless 1e9 Clock Rebase
// ---------------------------------------------------------------------------

describe('R135-4 [P1]: Aegis non-cursor slot corruption fail-closed & lossless 1e9 clock rebase', () => {
  it('2.1 non-cursor slot corruption fills ALL 3 slots to safeNowMs, resets cursor=0, raises cooldown, and blocks same-tick 2nd call without failing open', () => {
    const s = mountScene(13521, 'ashrain');
    const badSlots = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1e9,
      -500,
      999999,
    ] as const;

    for (const badSlot of badSlots) {
      for (const cursorIdx of [0, 1, 2] as const) {
        const corruptIdx = (cursorIdx + 1) % 3;
        s.resetAegisDeflectedBolts(false);
        s.aegisDeflectedBoltClockMs = 500;
        s.aegisDeflectedBoltOnsetCursor = cursorIdx;
        s.aegisDeflectedBoltOnsetTimesMs[corruptIdx] = badSlot;

        // Call 1 heals ALL 3 slots fail-closed
        expect(
          s.tryConsumeAegisDeflectedBoltBrightOnset(),
          `cursor=${cursorIdx} slot[${corruptIdx}]=${String(badSlot)} Call 1 fails closed`,
        ).toBe(false);
        expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([500, 500, 500]);
        expect(s.aegisDeflectedBoltOnsetCursor).toBe(0);
        expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);

        // Call 2 on the SAME TICK (0ms later!) MUST NOT fail open!
        expect(
          s.tryConsumeAegisDeflectedBoltBrightOnset(),
          `cursor=${cursorIdx} slot[${corruptIdx}]=${String(badSlot)} same-tick Call 2 stays closed`,
        ).toBe(false);

        // spawnAegisDeflectedBolt on same tick MUST also spawn !bright
        expect(s.spawnAegisDeflectedBolt(270, 340, 270, DEFENSE_LINE_Y)).toBe(true);
        expect(s.aegisDeflectedBolts.find((b) => b.active)?.bright).toBe(false);

        // Still blocked at +999ms (1499ms)
        s.aegisDeflectedBoltClockMs = 1499;
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'blocked at +999ms').toBe(false);

        // Clean recovery at +1001ms (1501ms): <= 3 onsets allowed, 4th blocked
        s.aegisDeflectedBoltClockMs = 1501;
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovery #1').toBe(true);
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovery #2').toBe(true);
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovery #3').toBe(true);
        expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'recovery #4 blocked').toBe(false);
      }
    }
  });

  it('2.2 rebases aegisDeflectedBoltClockMs >= 1e9 losslessly across both updateVisualEffects & updateAegisDeflectedBolts, clamps expired slots, normalizes -0, and guards > MAX_SAFE_VISUAL_TIME_MS overflow', () => {
    const s = mountScene(13522, 'ashrain');

    // (a) Lossless 1e9 rebase across both clock-advance paths
    for (const path of ['updateVisualEffects', 'updateAegisDeflectedBolts'] as const) {
      s.resetAegisDeflectedBolts(false);
      s.aegisDeflectedBoltClockMs = 1e9 - 16;
      s.aegisDeflectedBoltOnsetTimesMs[0] = 1e9 - 500;
      s.aegisDeflectedBoltOnsetTimesMs[1] = 1e9 - 200;
      s.aegisDeflectedBoltOnsetTimesMs[2] = 1e9 - 50;
      s.aegisDeflectedBoltOnsetCursor = 0;

      if (path === 'updateVisualEffects') {
        s.updateVisualEffects(16, 16, 0, 16, 16);
      } else {
        s.updateAegisDeflectedBolts(16, true);
      }

      expect(s.aegisDeflectedBoltClockMs, `${path}: rebases 1e9 -> 1e6`).toBe(1e6);
      expect(
        Array.from(s.aegisDeflectedBoltOnsetTimesMs),
        `${path}: lossless onset deltas preserved`,
      ).toEqual([999_500, 999_800, 999_950]);

      // Exact window budget preserved: delta=500ms -> blocked until +501ms
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), `${path}: blocked at delta=500ms`).toBe(
        false,
      );
      s.aegisDeflectedBoltClockMs = 1_000_500;
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), `${path}: blocked at delta=1000ms`).toBe(
        false,
      );
      s.aegisDeflectedBoltClockMs = 1_000_501;
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), `${path}: recovers at delta=1001ms`).toBe(
        true,
      );
    }

    // (b) Very old & boundary expired slots clamp to -10000 (not corrupt negative!) while cold-start stays -10000
    s.resetAegisDeflectedBolts(false);
    s.aegisDeflectedBoltClockMs = 1e9 - 16;
    s.aegisDeflectedBoltOnsetTimesMs[0] = 500;
    s.aegisDeflectedBoltOnsetTimesMs[1] = 998_999_500; // shifted would be -500 without <0 -> -10000 clamp
    s.aegisDeflectedBoltOnsetTimesMs[2] = 1e9 - 100;
    s.aegisDeflectedBoltOnsetCursor = 0;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.aegisDeflectedBoltClockMs).toBe(1e6);
    expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([-10000, -10000, 999_900]);
    expect(s.tryConsumeAegisDeflectedBoltBrightOnset(), 'expired rebased slots allow onset').toBe(
      true,
    );

    // Cold-start [-10000,-10000,-10000] stays intact across rebase
    s.resetAegisDeflectedBolts(false);
    s.aegisDeflectedBoltClockMs = 1e9 - 16;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.aegisDeflectedBoltClockMs).toBe(1e6);
    expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([-10000, -10000, -10000]);

    // Corrupt slot present during 1e9 rebase fails closed to [1e6, 1e6, 1e6], cursor=0, cooldown>=340
    for (const corruptSlot of [-500, Number.NaN, 1e9 + 500] as const) {
      s.resetAegisDeflectedBolts(false);
      s.aegisDeflectedBoltClockMs = 1e9 - 16;
      s.aegisDeflectedBoltOnsetTimesMs[0] = 1e9 - 200;
      s.aegisDeflectedBoltOnsetTimesMs[1] = corruptSlot;
      s.aegisDeflectedBoltOnsetTimesMs[2] = -10000;
      s.aegisDeflectedBoltOnsetCursor = 2;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(s.aegisDeflectedBoltClockMs).toBe(1e6);
      expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([1e6, 1e6, 1e6]);
      expect(s.aegisDeflectedBoltOnsetCursor).toBe(0);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBeGreaterThanOrEqual(340);
      expect(s.tryConsumeAegisDeflectedBoltBrightOnset()).toBe(false);
    }

    // (c) Post-add overflow (> MAX_SAFE_VISUAL_TIME_MS) fails closed cleanly on both paths
    for (const path of ['updateVisualEffects', 'updateAegisDeflectedBolts'] as const) {
      s.resetAegisDeflectedBolts(false);
      expect(s.spawnAegisDeflectedBolt(270, 340, 270, DEFENSE_LINE_Y)).toBe(true);
      const bolt = s.aegisDeflectedBolts.find((b) => b.active)!;
      expect(bolt.bright).toBe(true);
      s.aegisDeflectedBoltClockMs = MAX_SAFE_VISUAL_TIME_MS - 5;
      s.aegisDeflectedBoltOnsetTimesMs[0] = MAX_SAFE_VISUAL_TIME_MS - 100;
      s.aegisDeflectedBoltOnsetTimesMs[1] = MAX_SAFE_VISUAL_TIME_MS - 50;
      s.aegisDeflectedBoltOnsetTimesMs[2] = MAX_SAFE_VISUAL_TIME_MS - 10;

      if (path === 'updateVisualEffects') {
        s.updateVisualEffects(180, 180, 0, 180, 180);
      } else {
        s.updateAegisDeflectedBolts(180, true);
      }

      expect(s.aegisDeflectedBoltClockMs, `${path}: overflow resets clock -> 0`).toBe(0);
      expect(Array.from(s.aegisDeflectedBoltOnsetTimesMs)).toEqual([0, 0, 0]);
      expect(bolt.impactBright, `${path}: overflow tick blocks delayed impactBright`).toBe(false);
    }

    // (d) -0 clock normalizes to +0 on both paths
    for (const path of ['updateVisualEffects', 'updateAegisDeflectedBolts'] as const) {
      s.resetAegisDeflectedBolts(false);
      s.aegisDeflectedBoltClockMs = -0;
      if (path === 'updateVisualEffects') {
        s.updateVisualEffects(0, 0, 0, 0, 0);
      } else {
        s.updateAegisDeflectedBolts(0, true);
      }
      expect(Object.is(s.aegisDeflectedBoltClockMs, 0), `${path}: -0 -> +0`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Suite 3: R135-5 [P2] spitLockMs Negative Fail-Open & Over-Cap Corruption Transfer
// ---------------------------------------------------------------------------

describe('R135-5 [P2]: spitLockMs negative fail-open heal & over-cap clamp before handoff', () => {
  it('3.1 negative and non-finite spitLockMs raise externalSceneBrightLockMs=340, clear sceneBrightBurstTick=-1, and reset spitLockMs=+0', () => {
    const s = mountScene(13531, 'ashrain');

    for (const dt of [16, 0] as const) {
      for (const badSpit of FAIL_CLOSED_CORRUPT) {
        s.spitLockMs = badSpit;
        s.externalSceneBrightLockMs = 0;
        s.sceneBrightBurstTick = 777;
        s.hitImpactRingBrightCooldownMs = 0;
        s.sparkBrightCooldownMs = 0;
        s.muzzleFlashBrightCooldownMs = 0;
        s.chainSweepBrightCooldownMs = 0;

        s.updateVisualEffects(dt, dt, 0, dt, dt);
        expect(
          s.externalSceneBrightLockMs,
          `dt=${dt} spitLockMs=${String(badSpit)} raises externalSceneBrightLockMs -> 340`,
        ).toBe(340);
        expect(
          s.sceneBrightBurstTick,
          `dt=${dt} spitLockMs=${String(badSpit)} clears sceneBrightBurstTick -> -1`,
        ).toBe(-1);
        expect(
          s.isSceneBrightLocked(777),
          `dt=${dt} spitLockMs=${String(badSpit)} blocks same-tick 777 bypass`,
        ).toBe(true);
        expect(Object.is(s.spitLockMs, 0), `dt=${dt} spitLockMs=${String(badSpit)} resets to +0`).toBe(
          true,
        );
      }
    }
  });

  it('3.2 over-cap spitLockMs (> 340ms) clamps to 340 before decay and never injects > 340ms into externalSceneBrightLockMs on handoff; -0 normalizes to +0', () => {
    const s = mountScene(13532, 'ashrain');

    // Clamp without handoff at dt=0 & dt=16
    s.spitLockMs = 9999;
    s.externalSceneBrightLockMs = 0;
    s.hitImpactRingBrightCooldownMs = 200;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(s.spitLockMs, 'dt=0 clamps 9999 -> 340').toBe(340);

    s.spitLockMs = 9999;
    s.externalSceneBrightLockMs = 0;
    s.hitImpactRingBrightCooldownMs = 200;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.spitLockMs, 'dt=16 clamps 9999 -> 340 then decays to 324').toBeCloseTo(324, 4);

    // Handoff when hitImpactRingBrightCooldownMs expires MUST transfer bounded <= 340 (324), NEVER 9983!
    s.spitLockMs = 9999;
    s.externalSceneBrightLockMs = 0;
    s.hitImpactRingBrightCooldownMs = 10;
    s.sparkBrightCooldownMs = 0;
    s.muzzleFlashBrightCooldownMs = 0;
    s.chainSweepBrightCooldownMs = 0;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.spitLockMs, 'handoff consumes spitLockMs -> 0').toBe(0);
    expect(
      s.externalSceneBrightLockMs,
      'handoff transfers bounded 324ms (not 9983ms)',
    ).toBeCloseTo(324, 4);
    expect(s.externalSceneBrightLockMs).toBeLessThanOrEqual(340);

    // Cleanly reaches 0 after remaining 324ms
    s.updateVisualEffects(324, 324, 0, 324, 324);
    expect(s.externalSceneBrightLockMs).toBe(0);

    // -0 normalizes to +0
    s.spitLockMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.spitLockMs, 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Suite 4: R135-6 [P2] heavyFireShakeCooldownMs, overheatMisfireCooldownMs & overheatMisfireTwitchMs
// ---------------------------------------------------------------------------

describe('R135-6 [P2]: heavyFireShakeCooldownMs, overheatMisfireCooldownMs & overheatMisfireTwitchMs fail-closed decay & gates', () => {
  it('4.1 heavyFireShakeCooldownMs heals corrupt -> 450, clamps over-cap -> 450 before decay, normalizes -0, and fails closed at fire gate even on first delivery switch', () => {
    const s = mountScene(13541, 'ridgebreaker');
    const shakeSpy = vi.spyOn(s, 'considerCustomShake');

    // (a) updateVisualEffects decay hardening
    for (const badVal of FAIL_CLOSED_CORRUPT) {
      s.heavyFireShakeCooldownMs = badVal;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        s.heavyFireShakeCooldownMs,
        `updateVisualEffects heals heavyFireShakeCooldownMs=${String(badVal)} -> 450 without draining dt`,
      ).toBe(450);
    }
    s.heavyFireShakeCooldownMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.heavyFireShakeCooldownMs, 'over-cap 9999 clamps to 450 then drains to 434').toBeCloseTo(
      434,
      4,
    );
    s.heavyFireShakeCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.heavyFireShakeCooldownMs, 0)).toBe(true);

    // (b) Fire trigger gate fails closed on corrupt / over-cap for BOTH matching delivery and initial '' delivery
    for (const initialDelivery of ['pierce_slug', ''] as const) {
      for (const badVal of [...FAIL_CLOSED_CORRUPT, 451, 9999]) {
        shakeSpy.mockClear();
        s.heavyFireShakeLastDelivery = initialDelivery;
        s.heavyFireShakeCooldownMs = badVal;
        s.consumeSimEvents([makePierceFireEvent(100)]);
        expect(
          shakeSpy,
          `delivery='${initialDelivery}' bad=${String(badVal)} emits 0 shakes`,
        ).not.toHaveBeenCalled();
        expect(
          s.heavyFireShakeCooldownMs,
          `delivery='${initialDelivery}' bad=${String(badVal)} heals to 450`,
        ).toBe(450);
      }
    }

    // (c) -0 fires cleanly and arms 450ms; recovers cleanly after 450ms
    shakeSpy.mockClear();
    s.heavyFireShakeLastDelivery = 'pierce_slug';
    s.heavyFireShakeCooldownMs = -0;
    s.consumeSimEvents([makePierceFireEvent(101)]);
    expect(shakeSpy).toHaveBeenCalledTimes(1);
    expect(s.heavyFireShakeCooldownMs).toBe(450);

    s.updateVisualEffects(450, 450, 0, 450, 450);
    expect(s.heavyFireShakeCooldownMs).toBe(0);
    s.consumeSimEvents([makePierceFireEvent(102)]);
    expect(shakeSpy).toHaveBeenCalledTimes(2);
  });

  it('4.2 overheatMisfireCooldownMs heals corrupt -> 340, clamps over-cap -> 340, normalizes -0, and fails closed at BOTH pointerdown & updateVisualEffects misfire gates', () => {
    const s = mountScene(13542, 'ashrain');
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    const misfireSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');

    // (a) updateVisualEffects decay + held-trigger gate
    for (const badVal of FAIL_CLOSED_CORRUPT) {
      misfireSpy.mockClear();
      s.pointerDownLeft = true;
      s.overheatMisfireCooldownMs = badVal;
      s.overheatMisfireTwitchMs = 0;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        misfireSpy,
        `updateVisualEffects bad=${String(badVal)} must NOT fire misfire click`,
      ).not.toHaveBeenCalled();
      expect(
        s.overheatMisfireCooldownMs,
        `updateVisualEffects bad=${String(badVal)} heals to 340 without subtracting dt`,
      ).toBe(340);
      expect(s.overheatMisfireTwitchMs).toBe(0);
    }

    misfireSpy.mockClear();
    s.pointerDownLeft = true;
    s.overheatMisfireCooldownMs = 9999;
    s.overheatMisfireTwitchMs = 0;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(misfireSpy).not.toHaveBeenCalled();
    expect(s.overheatMisfireCooldownMs, 'over-cap 9999 -> 340 - 16 = 324').toBeCloseTo(324, 4);

    // -0 normalizes to +0 when not attempting fire
    s.pointerDownLeft = false;
    s.leftClickBuffered = false;
    s.overheatMisfireTapMs = 0;
    s.overheatMisfireCooldownMs = -0;
    s.updateVisualEffects(0, 0, 0, 0, 0);
    expect(Object.is(s.overheatMisfireCooldownMs, 0)).toBe(true);

    // (b) pointerdown trigger gate fails closed on corrupt & over-cap without firing or arming twitch
    for (const badVal of [...FAIL_CLOSED_CORRUPT, 341, 9999]) {
      misfireSpy.mockClear();
      s.pointerDownLeft = false;
      s.overheatMisfireCooldownMs = badVal;
      s.overheatMisfireTwitchMs = 0;
      s.overheatMisfireTapMs = 0;
      s.input.emit('pointerdown', makeMousePointer(270, 400, true));
      s.input.emit('pointerup', makeMousePointer(270, 400, false));
      expect(
        misfireSpy,
        `pointerdown bad=${String(badVal)} emits 0 misfire clicks`,
      ).not.toHaveBeenCalled();
      expect(
        s.overheatMisfireCooldownMs,
        `pointerdown bad=${String(badVal)} heals to 340`,
      ).toBe(340);
      expect(s.overheatMisfireTwitchMs).toBe(0);
      expect(s.overheatMisfireTapMs).toBe(0);
    }

    // -0 fires cleanly on pointerdown and arms 340ms + 110ms twitch
    misfireSpy.mockClear();
    s.overheatMisfireCooldownMs = -0;
    s.overheatMisfireTwitchMs = 0;
    s.input.emit('pointerdown', makeMousePointer(270, 400, true));
    s.input.emit('pointerup', makeMousePointer(270, 400, false));
    expect(misfireSpy).toHaveBeenCalledTimes(1);
    expect(s.overheatMisfireCooldownMs).toBe(340);
    expect(s.overheatMisfireTwitchMs).toBe(110);
  });

  it('4.3 overheatMisfireTwitchMs sanitizes non-finite/negative/-0 -> +0 (never wedges +Infinity) and clamps over-cap to 110ms before draining', () => {
    const s = mountScene(13543, 'ashrain');
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.pointerDownLeft = false;
    s.leftClickBuffered = false;
    s.overheatMisfireTapMs = 0;

    for (const badTwitch of [...FAIL_CLOSED_CORRUPT, -0]) {
      s.overheatMisfireTwitchMs = badTwitch;
      s.updateVisualEffects(16, 16, 0, 16, 16);
      expect(
        Object.is(s.overheatMisfireTwitchMs, 0),
        `twitch=${String(badTwitch)} sanitizes to +0 (never wedges)`,
      ).toBe(true);
    }

    // Over-cap 9999 clamps to 110ms before draining effDtMs
    s.overheatMisfireTwitchMs = 9999;
    s.updateVisualEffects(16, 0, 0, 16, 16);
    expect(s.overheatMisfireTwitchMs, 'hitstop effDt=0 clamps 9999 -> 110').toBe(110);

    s.overheatMisfireTwitchMs = 9999;
    s.updateVisualEffects(16, 16, 0, 16, 16);
    expect(s.overheatMisfireTwitchMs, 'effDt=16 clamps 9999 -> 110 then drains to 94').toBeCloseTo(
      94,
      4,
    );

    s.updateVisualEffects(94, 94, 0, 94, 94);
    expect(s.overheatMisfireTwitchMs).toBe(0);
  });
});
