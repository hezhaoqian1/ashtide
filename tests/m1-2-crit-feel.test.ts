import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type RecoilTier, type TurretDelivery, type TurretId } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  HitstopController,
  TURRET_FEEL_SAFETY_CAPS,
  getTurretFeelProfile,
  resolveTurretHitstopTimings,
  type MutableTurretHitstopTimings,
  type TurretHitstopTimings,
} from '../src/render/index.ts';
import {
  MAX_SHAKE_PX,
  SHAKE_IMPULSE_PRESETS,
  type CameraShakeController,
} from '../src/game/cameraShake.ts';
import {
  turretDefToSimSpec,
  type Asher,
  type HitEvent,
  type KillEvent,
  type SimEvent,
  type SimState,
  type TurretSpec,
} from '../src/sim/index.ts';

interface RecordedTriangle {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

const { MockSceneBase, RecordingGraphics } = vi.hoisted(() => {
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
      if (!set) {
        return;
      }
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
  }

  class RecGraphics {
    public strokePathCalls = 0;
    public fillPathCalls = 0;
    public nanCount = 0;
    public maxFillAlpha = 0;
    public triangles: RecordedTriangle[] = [];
    public fillStyles: Array<{ color: number; alpha: number }> = [];
    private curFillColor = 0xffffff;
    private curFillAlpha = 1;

    private checkFinite(...vals: number[]): void {
      for (let i = 0; i < vals.length; i += 1) {
        if (!Number.isFinite(vals[i])) {
          this.nanCount += 1;
        }
      }
    }

    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      this.triangles.length = 0;
      this.fillStyles.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      if (Number.isFinite(alpha) && alpha > this.maxFillAlpha) {
        this.maxFillAlpha = alpha;
      }
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      this.fillStyles.push({ color, alpha });
      return this;
    }
    public lineStyle(lineWidth: number, color: number, alpha = 1): this {
      this.checkFinite(lineWidth, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkFinite(x, y, w, h);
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
    public fillCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public strokeCircle(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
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
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
      });
      return this;
    }
    public arc(x: number, y: number, r: number): this {
      this.checkFinite(x, y, r);
      return this;
    }
    public fillEllipse(): this {
      return this;
    }
    public lineBetween(x0: number, y0: number, x1: number, y1: number): this {
      this.checkFinite(x0, y0, x1, y1);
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
      this.fillPathCalls += 1;
      return this;
    }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPoints(): this {
      return this;
    }
    public strokePoints(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubImage {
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

  class RecText {
    public x: number;
    public y: number;
    public text: string;
    public visible = true;
    public alpha = 1;
    public width = 64;
    public height = 18;
    public fontSize = 14;
    public readonly style: { color: string };
    public readonly context = { measureText: (s: string) => ({ width: s.length * 10 }) };

    public constructor(x: number, y: number, text: string, style?: { color?: string }) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { color: style?.color ?? '#ffffff' };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setAlpha(a: number): this {
      this.alpha = a;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setStroke(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setStyle(): this {
      return this;
    }
    public destroy(): void {}
  }

  class BaseScene {
    public readonly events = new Emitter();
    public readonly scale = Object.assign(new Emitter(), {
      width: 540,
      height: 960,
      displaySize: { width: 540, height: 960 },
      parentSize: { width: 540, height: 960 },
      canvasBounds: { width: 540, height: 960 },
    });
    public readonly textures = { exists: () => false, remove: () => {} };
    public readonly cameras = {
      main: {
        width: 540,
        height: 960,
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor: () => {},
        setViewport: () => {},
        setOrigin: () => {},
        setZoom: () => {},
        centerOn: () => {},
        setScroll: function (x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
      },
    };
    public readonly add = {
      graphics: () => new RecGraphics(),
      image: () => new StubImage(),
      text: (x: number, y: number, text: string, style?: { color?: string }) =>
        new RecText(x, y, text, style),
    };
    public readonly input = Object.assign(new Emitter(), {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      keyboard: { addKey: () => new StubKey(), resetKeys: () => {} },
    });
    public readonly game = {
      canvas: { addEventListener: () => {}, removeEventListener: () => {} },
    };

    public constructor(_key: string) {}
    public update(_time: number, _delta: number): void {}
  }

  return { MockSceneBase: BaseScene, RecordingGraphics: RecGraphics };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    Scale: { Events: { RESIZE: 'resize' } },
    Input: {
      Events: { GAME_OUT: 'gameout' },
      Keyboard: {
        KeyCodes: {
          SPACE: 32,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          H: 72,
          Q: 81,
          E: 69,
          ESC: 27,
          ENTER: 13,
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
          NUMPAD_FIVE: 101,
          NUMPAD_SIX: 102,
        },
      },
    },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

type RecGfxInstance = InstanceType<typeof RecordingGraphics>;

interface ImpactRingSlot {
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
}

interface ParticleSlot {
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
  kind: 'spark' | 'shard' | 'steam';
}

interface SceneAccess {
  sim: SimState;
  devTurretOverride: TurretId | null;
  worldGfx: RecGfxInstance;
  fxGfx: RecGfxInstance;
  hudGfx: RecGfxInstance;
  cameras: { main: { scrollX: number; scrollY: number } };
  accessibility: {
    flashEnabled: boolean;
    flashIntensity: number;
    shakeEnabled: boolean;
    shakeIntensity: number;
  };
  hitstopController: HitstopController;
  cameraShake: CameraShakeController;
  tickPendingShakeMag: number;
  tickPendingShakeDurationMs: number;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  arcChainBrightCooldownMs: number;
  arcChainBrightBurstTick: number;
  arcChainBrightBurstState: boolean;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  overheatMisfireTwitchMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  blastBands: Array<{
    active: boolean;
    leftX: number;
    rightX: number;
    startY: number;
    endY: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  preStepProjectileCount: number;
  hadRedlineProjectileInFlight: boolean;
  throttleCacheTier: number | undefined;
  bossPhaseSubLabel?: { style: { color: string } };
  ashlingDebutBanner: {
    onSpeciesEngaged: (tide: number, kind: string, isStress: boolean) => boolean;
    reset: () => void;
  };
  bossPresentation: {
    getState: () => { warning: { warningActive: boolean; edgeIsSteady: boolean } };
  };
  events: { emit: (ev: string, ...args: unknown[]) => void };
  startNewRun: (seed?: number) => void;
  showBanner: (title: string, durationMs?: number, subtitle?: string) => void;
  update: (time: number, delta: number) => void;
  resetHeatTrendTracker: () => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
  resolveArcChainBright: (tick: number) => boolean;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  applyCameraShake: (dtMs: number, suspended: boolean) => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  sampleThrottleRedlineState: () => {
    redlineGlowAlpha: number;
    turretJitterX: number;
    turretJitterY: number;
  };
  ensureAsherByIdIndex: () => void;
}

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & WCAG 2.3.1 (ΔL < 0.09) Color & Luminance Helpers
// ---------------------------------------------------------------------------

const SURFACES_5 = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const FLASH_TIERS_8 = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  const fg = unpackHex(fgHex);
  const bg = unpackHex(bgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  const f = blendFloat(fgHex, alpha, bgHex);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function contrastRatioRgb(fg: RgbTuple, bg: RgbTuple): number {
  const l1 = rgbLum(fg);
  const l2 = rgbLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function directDeltaLum(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  return Math.abs(rgbLum(blendFloat(fgHex, alpha, bgHex)) - rgbLum(bg));
}

// ---------------------------------------------------------------------------
// Fixture Helpers
// ---------------------------------------------------------------------------

const CANONICAL_TURRET_EXPECTATIONS: ReadonlyArray<{
  readonly id: TurretId;
  readonly delivery: TurretDelivery;
  readonly hitstopMs: number;
  readonly recoilTier: RecoilTier;
  readonly timings: TurretHitstopTimings;
}> = [
  {
    id: 'ashrain',
    delivery: 'rapid_stream',
    hitstopMs: 32,
    recoilTier: 'light',
    timings: { armoredMs: 30, normalMs: 30, critMs: 36, killMs: 42 },
  },
  {
    id: 'ashlance',
    delivery: 'escalating_lance',
    hitstopMs: 42,
    recoilTier: 'medium',
    timings: { armoredMs: 32, normalMs: 34, critMs: 44, killMs: 48 },
  },
  {
    id: 'tidereel',
    delivery: 'returning_blade',
    hitstopMs: 44,
    recoilTier: 'medium',
    timings: { armoredMs: 33, normalMs: 35, critMs: 46, killMs: 50 },
  },
  {
    id: 'cinderlob',
    delivery: 'delayed_mortar',
    hitstopMs: 48,
    recoilTier: 'medium',
    timings: { armoredMs: 36, normalMs: 38, critMs: 50, killMs: 54 },
  },
  {
    id: 'mawbore',
    delivery: 'breach_scatter',
    hitstopMs: 52,
    recoilTier: 'heavy',
    timings: { armoredMs: 40, normalMs: 42, critMs: 54, killMs: 58 },
  },
  {
    id: 'ridgebreaker',
    delivery: 'pierce_slug',
    hitstopMs: 56,
    recoilTier: 'heavy',
    timings: { armoredMs: 43, normalMs: 45, critMs: 56, killMs: 60 },
  },
];

function makeLivingAsher(id: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-dragger',
    archetype: 'standard',
    x: 270,
    y: 420,
    prevX: 270,
    prevY: 420,
    radius: 17,
    hp: 300,
    maxHp: 300,
    shield: 0,
    maxShield: 0,
    armor: 0,
    speed: 48,
    contactDamage: 10,
    reward: 10,
    isBoss: false,
    hardness: 0.25,
    hitFlashTicks: 0,
    spawnTick: 1,
    knockbackVelY: 0,
    ...overrides,
  } as Asher;
}

function makeHitEvent(overrides: Partial<HitEvent> = {}): HitEvent {
  return {
    type: 'hit',
    tick: 50,
    targetId: 101,
    x: 270,
    y: 420,
    damage: 45,
    hpDamage: 45,
    shieldDamage: 0,
    armorMitigated: 0,
    hardness: 0.25,
    isCrit: false,
    angle: -Math.PI / 2,
    piercedCount: 0,
    flashMs: 80,
    ...overrides,
  };
}

function makeKillEvent(overrides: Partial<KillEvent> = {}): KillEvent {
  return {
    type: 'kill',
    tick: 50,
    targetId: 101,
    kind: 'ash-dragger',
    x: 270,
    y: 420,
    radius: 17,
    isBoss: false,
    isCrit: false,
    isSplit: false,
    reward: 10,
    overkillDamage: 10,
    angle: -Math.PI / 2,
    ...overrides,
  };
}

function createSceneHarness(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.phase = 'combat';
  s.sim.turret.heat = 10;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.projectiles.length = 0;
  s.preStepProjectileCount = 0;
  s.hadRedlineProjectileInFlight = false;
  s.sim.ashers = [makeLivingAsher(101)];
  s.ensureAsherByIdIndex();
  for (const r of s.impactRings) {
    r.active = false;
  }
  for (const p of s.particles) {
    p.active = false;
  }
  s.hitImpactRingBrightCooldownMs = 0;
  s.hitImpactRingBrightBurstTick = -1;
  s.hitImpactRingBrightBurstState = false;
  s.hitstopController.reset();
  s.cameraShake.reset();
  return { scene, s };
}

describe('M1-2: Crit Impact Punch & Turret-Calibrated Hitstop', () => {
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

  // -------------------------------------------------------------------------
  // 1. Pure function: resolveTurretHitstopTimings
  // -------------------------------------------------------------------------
  describe('resolveTurretHitstopTimings pure contract', () => {
    it('calibrates all 6 canonical turrets with exact layered timings strictly inside [30..60]ms', () => {
      let prevCrit = -1;
      let prevKill = -1;
      let prevNormal = -1;
      let prevArmored = -1;

      for (const entry of CANONICAL_TURRET_EXPECTATIONS) {
        const def = TURRET_BY_ID[entry.id];
        expect(def.delivery).toBe(entry.delivery);
        expect(def.feel.hitstopMs).toBe(entry.hitstopMs);
        expect(def.feel.recoilTier).toBe(entry.recoilTier);

        const fromSpec = resolveTurretHitstopTimings(def.feel.hitstopMs, def.delivery);
        const fromFallback = resolveTurretHitstopTimings(undefined, def.delivery);
        expect(fromSpec).toEqual(entry.timings);
        expect(fromFallback).toEqual(entry.timings);

        // Per-turret strict invariant: 30 <= armoredMs <= normalMs < critMs < killMs <= 60
        expect(fromSpec.armoredMs).toBeGreaterThanOrEqual(TURRET_FEEL_SAFETY_CAPS.minHitstopMs);
        expect(fromSpec.armoredMs).toBeLessThanOrEqual(fromSpec.normalMs);
        expect(fromSpec.normalMs).toBeLessThan(fromSpec.critMs);
        expect(fromSpec.critMs).toBeLessThan(fromSpec.killMs);
        expect(fromSpec.killMs).toBeLessThanOrEqual(TURRET_FEEL_SAFETY_CAPS.maxHitstopMs);

        // Cross-turret progression from rapid_stream (32ms) to pierce_slug (56ms)
        expect(fromSpec.armoredMs).toBeGreaterThanOrEqual(prevArmored);
        expect(fromSpec.normalMs).toBeGreaterThanOrEqual(prevNormal);
        expect(fromSpec.critMs).toBeGreaterThan(prevCrit);
        expect(fromSpec.killMs).toBeGreaterThan(prevKill);
        prevArmored = fromSpec.armoredMs;
        prevNormal = fromSpec.normalMs;
        prevCrit = fromSpec.critMs;
        prevKill = fromSpec.killMs;
      }
    });

    it('prioritizes finite positive spec.feel.hitstopMs over delivery profile and defends against NaN/Infinity/out-of-range inputs', () => {
      // Custom hitstopMs overrides delivery profile in both directions
      expect(resolveTurretHitstopTimings(56, 'rapid_stream')).toEqual({
        armoredMs: 43,
        normalMs: 45,
        critMs: 56,
        killMs: 60,
      });
      expect(resolveTurretHitstopTimings(32, 'pierce_slug')).toEqual({
        armoredMs: 30,
        normalMs: 30,
        critMs: 36,
        killMs: 42,
      });

      // Invalid / non-positive / non-finite hitstopMs falls back to delivery profile
      const badInputs: ReadonlyArray<number | undefined> = [
        undefined,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        0,
        -1,
        -999,
      ];
      for (const delivery of TURRET_DELIVERIES) {
        const expectedFallback = resolveTurretHitstopTimings(
          getTurretFeelProfile(delivery).targetHitstopMs,
          delivery,
        );
        for (const bad of badInputs) {
          expect(resolveTurretHitstopTimings(bad, delivery)).toEqual(expectedFallback);
        }
      }

      // Extreme positive finite bounds clamp strictly into [30..60]ms with monotonic ordering
      const lowClamped = resolveTurretHitstopTimings(0.1, 'pierce_slug');
      expect(lowClamped).toEqual({ armoredMs: 30, normalMs: 30, critMs: 36, killMs: 42 });

      const highClamped = resolveTurretHitstopTimings(9999, 'rapid_stream');
      expect(highClamped).toEqual({ armoredMs: 46, normalMs: 48, critMs: 56, killMs: 60 });

      // Exhaustive integer sweep across [1..120]ms
      for (let raw = 1; raw <= 120; raw += 1) {
        const t = resolveTurretHitstopTimings(raw, 'rapid_stream');
        expect(t.armoredMs).toBeGreaterThanOrEqual(30);
        expect(t.armoredMs).toBeLessThanOrEqual(t.normalMs);
        expect(t.normalMs).toBeLessThan(t.critMs);
        expect(t.critMs).toBeLessThan(t.killMs);
        expect(t.killMs).toBeLessThanOrEqual(60);
      }
    });

    it('supports zero-GC caller-owned scratch output and leaves DEFAULT_FEEL_CONFIG & SHAKE_IMPULSE_PRESETS untouched', () => {
      const scratch: MutableTurretHitstopTimings = {
        normalMs: 0,
        armoredMs: 0,
        critMs: 0,
        killMs: 0,
      };
      const returned = resolveTurretHitstopTimings(52, 'breach_scatter', scratch);
      expect(returned).toBe(scratch);
      expect(scratch).toEqual({ armoredMs: 40, normalMs: 42, critMs: 54, killMs: 58 });

      // Preserve existing hitFeedback.test.ts and cameraShake.test.ts default contracts
      expect(DEFAULT_FEEL_CONFIG.hitstop.normalMs).toBe(32);
      expect(DEFAULT_FEEL_CONFIG.hitstop.armoredMs).toBe(30);
      expect(DEFAULT_FEEL_CONFIG.hitstop.critMs).toBe(48);
      expect(DEFAULT_FEEL_CONFIG.hitstop.killMs).toBe(56);
      expect(DEFAULT_FEEL_CONFIG.hitstop.minMs).toBe(30);
      expect(DEFAULT_FEEL_CONFIG.hitstop.maxMs).toBe(60);
      expect(SHAKE_IMPULSE_PRESETS.crit).toEqual({ magnitude: 2.2, durationMs: 125 });
    });
  });

  // -------------------------------------------------------------------------
  // 2. Scene hitstop dynamic synchronization across all 6 canonical turrets
  // -------------------------------------------------------------------------
  describe('AshtideScene 6-turret hitstop calibration & zero-GC runtime sync', () => {
    it('syncs armored/normal/crit/kill hitstop durations automatically across all 6 turrets on runtime spec swap', () => {
      const { s } = createSceneHarness();

      for (const entry of CANONICAL_TURRET_EXPECTATIONS) {
        // Runtime spec swap without calling startNewRun
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[entry.id]);

        // 1. Armored hit
        s.hitstopController.reset();
        s.consumeSimEvents([makeHitEvent({ armorMitigated: 12, isCrit: false })]);
        expect(s.hitstopController.remainingMs, `${entry.id} armored hitstop`).toBe(
          entry.timings.armoredMs,
        );

        // 2. Normal hit
        s.hitstopController.reset();
        s.consumeSimEvents([makeHitEvent({ armorMitigated: 0, isCrit: false })]);
        expect(s.hitstopController.remainingMs, `${entry.id} normal hitstop`).toBe(
          entry.timings.normalMs,
        );

        // 3. Crit hit
        s.hitstopController.reset();
        s.consumeSimEvents([makeHitEvent({ armorMitigated: 0, isCrit: true })]);
        expect(s.hitstopController.remainingMs, `${entry.id} crit hitstop`).toBe(
          entry.timings.critMs,
        );

        // 4. Non-boss kill
        s.hitstopController.reset();
        s.consumeSimEvents([makeKillEvent({ isBoss: false, isCrit: false })]);
        expect(s.hitstopController.remainingMs, `${entry.id} kill hitstop`).toBe(
          entry.timings.killMs,
        );
      }

      // Custom spec.feel.hitstopMs override takes precedence over delivery fallback
      const baseAshrain = turretDefToSimSpec(TURRET_BY_ID.ashrain);
      const customSpec: TurretSpec = {
        ...baseAshrain,
        feel: { hitstopMs: 56, recoilTier: 'heavy' },
      };
      s.sim.turret.spec = customSpec;
      s.hitstopController.reset();
      s.consumeSimEvents([makeHitEvent({ isCrit: true })]);
      expect(s.hitstopController.remainingMs).toBe(56);

      // O(1) reference cache: repeated ticks on the same spec reference do NOT re-call setConfig
      const setConfigSpy = vi.spyOn(s.hitstopController, 'setConfig');
      s.hitstopController.reset();
      s.consumeSimEvents([makeHitEvent({ isCrit: false })]);
      s.hitstopController.reset();
      s.consumeSimEvents([makeHitEvent({ isCrit: true })]);
      expect(setConfigSpy).not.toHaveBeenCalled();

      // Swapping to a new spec reference triggers exactly one setConfig sync
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ashrain);
      s.hitstopController.reset();
      s.consumeSimEvents([makeHitEvent({ isCrit: true })]);
      expect(setConfigSpy).toHaveBeenCalledTimes(1);
      expect(s.hitstopController.remainingMs).toBe(36);

      s.events.emit('shutdown');
    });

    it('calibrates hitstop directly in startNewRun without flattening light turrets to 48/56ms', () => {
      const { s } = createSceneHarness();
      s.devTurretOverride = 'ashrain';
      s.startNewRun(20261209);
      s.sim.phase = 'combat';
      s.sim.ashers = [makeLivingAsher(201)];
      s.ensureAsherByIdIndex();

      const setConfigSpy = vi.spyOn(s.hitstopController, 'setConfig');
      s.consumeSimEvents([makeHitEvent({ targetId: 201, isCrit: true })]);
      expect(s.hitstopController.remainingMs).toBe(36);
      expect(setConfigSpy).not.toHaveBeenCalled();

      s.hitstopController.reset();
      s.consumeSimEvents([makeKillEvent({ targetId: 201, isBoss: false })]);
      expect(s.hitstopController.remainingMs).toBe(42);

      // Boss milestone events (boss_phase_change / charge_interrupt) keep >= 48ms floor even on light turrets,
      // while scaling up with heavy turret critMs (56ms) and staying strictly clamped to [30..60]ms.
      s.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'boss_phase_change',
          tick: 60,
          targetId: 901,
          kind: 'tidebringer-ironspine',
          name: '铁脊',
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
        } as SimEvent,
      ]);
      expect(s.hitstopController.remainingMs).toBe(48);

      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 61,
          targetId: 901,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 300,
        } as SimEvent,
      ]);
      expect(s.hitstopController.remainingMs).toBe(56);

      // HitstopController.trigger('crit', override) remains strictly clamped to [minMs..maxMs]
      const hs = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
      expect(hs.trigger('crit', 999)).toBe(true);
      expect(hs.remainingMs).toBe(60);

      // P1-1: Same-tick crit (36ms) followed by boss_phase_change / charge_interrupt MUST escalate to 48ms under ashrain
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ashrain);
      s.hitstopController.reset();
      s.consumeSimEvents([
        makeHitEvent({ targetId: 201, tick: 70, isCrit: true }),
        {
          type: 'boss_phase_change',
          tick: 70,
          targetId: 901,
          kind: 'tidebringer-ironspine',
          name: '铁脊',
          fromForm: 1,
          toForm: 2,
          phaseName: '裂脊召潮',
        } as SimEvent,
      ]);
      expect(
        s.hitstopController.remainingMs,
        'same-tick ashrain crit (36ms) + boss_phase_change escalates to 48ms',
      ).toBe(48);

      s.hitstopController.reset();
      s.consumeSimEvents([
        makeHitEvent({ targetId: 201, tick: 71, isCrit: true }),
        {
          type: 'boss_ability',
          tick: 71,
          targetId: 901,
          kind: 'tidebringer-breachfang',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 300,
        } as SimEvent,
      ]);
      expect(
        s.hitstopController.remainingMs,
        'same-tick ashrain crit (36ms) + charge_interrupt escalates to 48ms',
      ).toBe(48);

      // P2-3: resetHeatTrendTracker clears throttleCacheTier so cross-run restarts never retain prior tier cache
      s.throttleCacheTier = 2;
      s.resetHeatTrendTracker();
      expect(s.throttleCacheTier).toBeUndefined();

      s.events.emit('shutdown');
    });

    it('P1-1: HitstopController escalates same-rank override non-additively (same-frame & mid-freeze) and defends invalid overrides', () => {
      // 1. Same-frame escalation: 36ms crit -> 48ms override upgrades cleanly to 48ms; repeat does not stack
      const hsSame = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
      expect(hsSame.trigger('crit')).toBe(true);
      expect(hsSame.remainingMs).toBe(36);
      expect(hsSame.trigger('crit', 48)).toBe(true);
      expect(hsSame.remainingMs).toBe(48);
      expect(hsSame.trigger('crit', 48)).toBe(false);
      expect(hsSame.remainingMs).toBe(48);

      // 2. Mid-freeze escalation: 36ms crit -> advance 16ms (20ms left) -> 48ms override tops up to 32ms (total 48ms, never 64ms)
      const hsMid = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
      expect(hsMid.trigger('crit')).toBe(true);
      const step = hsMid.advance(16);
      expect(step.frozen).toBe(true);
      expect(hsMid.remainingMs).toBe(20);
      expect(hsMid.trigger('crit', 48)).toBe(true);
      expect(hsMid.remainingMs).toBe(32);
      expect(hsMid.trigger('crit', 48)).toBe(false);
      expect(hsMid.remainingMs).toBe(32);

      // 3. Invalid overrides (NaN / ±Infinity / 0 / -10) fall back to config.critMs (36ms) and never escalate/corrupt
      const badOverrides = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -10];
      for (const bad of badOverrides) {
        const hsBad = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
        expect(hsBad.trigger('crit', bad)).toBe(true);
        expect(hsBad.remainingMs).toBe(36);
        expect(hsBad.trigger('crit', bad)).toBe(false);
        expect(hsBad.remainingMs).toBe(36);
      }

      // 4. Small positive override (10ms) clamps to minMs (30ms) on fresh trigger and never downgrades active 36ms freeze
      const hsSmall = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
      expect(hsSmall.trigger('crit', 10)).toBe(true);
      expect(hsSmall.remainingMs).toBe(30);
      const hsNoDowngrade = new HitstopController({ minMs: 30, maxMs: 60, critMs: 36 });
      expect(hsNoDowngrade.trigger('crit')).toBe(true);
      expect(hsNoDowngrade.trigger('crit', 10)).toBe(false);
      expect(hsNoDowngrade.remainingMs).toBe(36);
    });
  });

  // -------------------------------------------------------------------------
  // 3. Ordinary crit golden impact ring, recoilTier scaling, cap, zero GC,
  //    340ms WCAG 2.3.1 strobe gate, and 8-tier Flash contrast monotonicity
  // -------------------------------------------------------------------------
  describe('ordinary crit golden impact ring (0xffe14d), recoilTier scaling, cap & WCAG safety', () => {
    it('spawns 0xffe14d ring (never 0xff6b2b / 0xdcb93a) scaled strictly light(18) < medium(22) < heavy(27)', () => {
      const { s } = createSceneHarness();

      // Non-crit ordinary hit spawns zero impact rings
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.consumeSimEvents([makeHitEvent({ tick: 10, isCrit: false })]);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);

      const tierCases: ReadonlyArray<{
        readonly id: TurretId;
        readonly tier: RecoilTier;
        readonly startRadius: number;
        readonly endRadius: number;
        readonly lifeMs: number;
        readonly alpha: number;
      }> = [
        { id: 'ashrain', tier: 'light', startRadius: 4, endRadius: 18, lifeMs: 125, alpha: 0.68 },
        { id: 'ashlance', tier: 'medium', startRadius: 5, endRadius: 22, lifeMs: 140, alpha: 0.74 },
        { id: 'tidereel', tier: 'medium', startRadius: 5, endRadius: 22, lifeMs: 140, alpha: 0.74 },
        { id: 'cinderlob', tier: 'medium', startRadius: 5, endRadius: 22, lifeMs: 140, alpha: 0.74 },
        { id: 'mawbore', tier: 'heavy', startRadius: 6, endRadius: 27, lifeMs: 155, alpha: 0.8 },
        { id: 'ridgebreaker', tier: 'heavy', startRadius: 6, endRadius: 27, lifeMs: 155, alpha: 0.8 },
      ];

      const endRadii: Record<RecoilTier, number> = { light: 0, medium: 0, heavy: 0 };

      for (let idx = 0; idx < tierCases.length; idx += 1) {
        const tc = tierCases[idx]!;
        for (const r of s.impactRings) r.active = false;
        s.hitImpactRingBrightCooldownMs = 0;
        s.hitImpactRingBrightBurstTick = -1;
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[tc.id]);

        s.consumeSimEvents([makeHitEvent({ tick: 20 + idx, isCrit: true })]);

        const activeRings = s.impactRings.filter((r) => r.active);
        expect(activeRings.length, `${tc.id} ordinary crit spawns 1 ring`).toBe(1);
        const ring = activeRings[0]!;
        expect(ring.color).toBe(0xffe14d);
        expect(ring.color).not.toBe(0xff6b2b);
        expect(ring.color).not.toBe(0xdcb93a);
        expect(ring.startRadius).toBe(tc.startRadius);
        expect(ring.endRadius).toBe(tc.endRadius);
        expect(ring.lifeMs).toBe(tc.lifeMs);
        expect(ring.alpha).toBeCloseTo(tc.alpha, 6);
        expect(ring.bright).toBe(true);
        endRadii[tc.tier] = ring.endRadius;
      }

      expect(endRadii.light).toBeLessThan(endRadii.medium);
      expect(endRadii.medium).toBeLessThan(endRadii.heavy);

      // Redline crit keeps 0xff6b2b color and applies recoilTier endRadius bonus (+0 / +2 / +4)
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.overheated = false;
      const redlineExpect: ReadonlyArray<readonly [TurretId, number]> = [
        ['ashrain', 26],
        ['ashlance', 28],
        ['ridgebreaker', 30],
      ];
      for (let i = 0; i < redlineExpect.length; i += 1) {
        const [id, expectedEndR] = redlineExpect[i]!;
        for (const r of s.impactRings) r.active = false;
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[id]);
        s.consumeSimEvents([makeHitEvent({ tick: 60 + i, isCrit: true })]);
        const ring = s.impactRings.find((r) => r.active)!;
        expect(ring.color).toBe(0xff6b2b);
        expect(ring.endRadius).toBe(expectedEndR);
      }
      // Redline non-crit stays 19 regardless of recoilTier
      for (const r of s.impactRings) r.active = false;
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.consumeSimEvents([makeHitEvent({ tick: 70, isCrit: false })]);
      const nonCritRedline = s.impactRings.find((r) => r.active)!;
      expect(nonCritRedline.color).toBe(0xff6b2b);
      expect(nonCritRedline.endRadius).toBe(19);

      // Law 3 Boss counter crit keeps 0xdcb93a color (never emits 0xffe14d) and applies recoilTier endRadius bonus (+0/+2/+4)
      s.sim.tide = 20;
      s.sim.turret.heat = 60;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      const bossLaw3 = makeLivingAsher(404, {
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        isBoss: true,
        formIndex: 3,
        radius: 36,
        y: 280,
        entranceComplete: true,
      });
      s.sim.ashers = [bossLaw3];
      s.ensureAsherByIdIndex();
      const law3Expect: ReadonlyArray<readonly [TurretId, number]> = [
        ['ashrain', 30],
        ['ashlance', 32],
        ['ridgebreaker', 34],
      ];
      for (let i = 0; i < law3Expect.length; i += 1) {
        const [id, expectedEndR] = law3Expect[i]!;
        for (const r of s.impactRings) r.active = false;
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[id]);
        s.consumeSimEvents([makeHitEvent({ tick: 80 + i, targetId: 404, x: 270, y: 280, isCrit: true })]);
        const ring = s.impactRings.find((r) => r.active)!;
        expect(ring.color).toBe(0xdcb93a);
        expect(ring.endRadius).toBe(expectedEndR);
        expect(s.impactRings.some((r) => r.active && r.color === 0xffe14d)).toBe(false);
      }
      // Law 3 non-crit stays 23 regardless of recoilTier
      for (const r of s.impactRings) r.active = false;
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.consumeSimEvents([makeHitEvent({ tick: 85, targetId: 404, x: 270, y: 280, isCrit: false })]);
      const nonCritLaw3 = s.impactRings.find((r) => r.active)!;
      expect(nonCritLaw3.color).toBe(0xdcb93a);
      expect(nonCritLaw3.endRadius).toBe(23);

      s.events.emit('shutdown');
    });

    it('caps same-tick ordinary crit rings at <= 3 on 10-crit burst and reuses pool slots with zero GC', () => {
      const { s } = createSceneHarness();
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.mawbore);
      const ashers: Asher[] = [];
      const events: HitEvent[] = [];
      for (let i = 0; i < 10; i += 1) {
        const id = 300 + i;
        ashers.push(makeLivingAsher(id, { x: 180 + i * 18, y: 400 }));
        events.push(makeHitEvent({ tick: 90, targetId: id, x: 180 + i * 18, y: 400, isCrit: true }));
      }
      s.sim.ashers = ashers;
      s.ensureAsherByIdIndex();

      const slotRefsBefore = s.impactRings.slice();
      expect(slotRefsBefore.length).toBe(24);

      s.consumeSimEvents(events);

      const activeCritRings = s.impactRings.filter((r) => r.active && r.color === 0xffe14d);
      expect(activeCritRings.length).toBeLessThanOrEqual(3);
      expect(activeCritRings.length).toBe(3);
      expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);
      expect(s.impactRings.some((r) => r.active && r.color === 0xdcb93a)).toBe(false);

      // Strict zero-GC pool reference invariance
      expect(s.impactRings.length).toBe(slotRefsBefore.length);
      for (let i = 0; i < slotRefsBefore.length; i += 1) {
        expect(s.impactRings[i]).toBe(slotRefsBefore[i]);
      }

      // P2-2: 5 preceding non-crit hits MUST NOT starve a 6th ordinary crit hit from emitting its 0xffe14d ring
      for (const r of s.impactRings) r.active = false;
      const mixedEvents: HitEvent[] = [];
      for (let i = 0; i < 5; i += 1) {
        mixedEvents.push(
          makeHitEvent({ tick: 95, targetId: 300 + i, x: 180 + i * 18, y: 400, isCrit: false }),
        );
      }
      mixedEvents.push(makeHitEvent({ tick: 95, targetId: 305, x: 270, y: 400, isCrit: true }));
      s.consumeSimEvents(mixedEvents);
      const unstarvedCritRings = s.impactRings.filter((r) => r.active && r.color === 0xffe14d);
      expect(unstarvedCritRings.length, '6th hit ordinary crit after 5 non-crits still spawns 0xffe14d ring').toBe(1);

      s.events.emit('shutdown');
    });

    it('enforces 340ms WCAG 2.3.1 bright strobe gate (ΔL < 0.09 when throttled) and 8-tier Flash WCAG >= 3.05:1 monotonic contrast with 0 strokePath', () => {
      const { s } = createSceneHarness();
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };

      // 1. First crit at cooldown 0 -> bright = true, arms 340ms gate
      s.consumeSimEvents([makeHitEvent({ tick: 100, isCrit: true })]);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      const ring1 = s.impactRings.find((r) => r.active && r.color === 0xffe14d)!;
      expect(ring1).toBeDefined();
      expect(ring1.bright).toBe(true);

      // 2. Second crit after 160ms (< 340ms) -> throttled bright = false, renders calm 0xd4a56a @ 0.36 with ΔL < 0.09
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.updateVisualEffects(160, 160, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);

      s.consumeSimEvents([makeHitEvent({ tick: 110, isCrit: true })]);
      for (const p of s.particles) p.active = false;
      const ring2 = s.impactRings.find((r) => r.active && r.color === 0xffe14d)!;
      expect(ring2).toBeDefined();
      expect(ring2.bright).toBe(false);
      ring2.elapsedMs = 0;

      s.fxGfx.clear();
      s.fxGfx.strokePathCalls = 0;
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      const calmTris = s.fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      expect(calmTris.length).toBeGreaterThanOrEqual(14);
      expect(s.fxGfx.triangles.some((t) => t.color === 0xfde047)).toBe(false);
      expect(calmTris[0]!.alpha).toBeCloseTo(0.15, 4);
      for (const surf of SURFACES_5) {
        const dl = directDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        expect(dl, `throttled crit ring ΔL=${dl.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(
          0.09,
        );
      }

      // 3. Third crit after advancing >= 340ms total (another 200ms -> 360ms elapsed) -> bright = true recovers
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.updateVisualEffects(200, 200, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      s.consumeSimEvents([makeHitEvent({ tick: 125, isCrit: true })]);
      for (const p of s.particles) p.active = false;
      const ring3 = s.impactRings.find((r) => r.active && r.color === 0xffe14d)!;
      expect(ring3).toBeDefined();
      expect(ring3.bright).toBe(true);
      ring3.elapsedMs = 0;

      // 4. 8-tier Flash monotonicity & WCAG 1.4.11 >= 3.05:1 contrast across all 5 asphalt tones
      for (const surf of SURFACES_5) {
        const bgRgb = unpackHex(surf.hex);
        let prevLumFloat = -1;
        let prevLum8 = -1;

        for (const tier of FLASH_TIERS_8) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.fxGfx.clear();
          s.fxGfx.strokePathCalls = 0;
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls).toBe(0);

          const ringTris = s.fxGfx.triangles.filter(
            (t) => t.color !== 0x0d1015 && t.alpha >= 0.65,
          );
          expect(
            ringTris.length,
            `0xffe14d crit ring renders monotonic ochre->gold ring at Flash ${tier.label}`,
          ).toBeGreaterThanOrEqual(14);
          if (!tier.flashEnabled || tier.flashIntensity <= 0) {
            expect(ringTris[0]!.color).toBe(0xd4a56a);
          } else if (tier.flashIntensity >= 1) {
            expect(ringTris[0]!.color).toBe(0xfde047);
          }

          const sampleTri = ringTris[0]!;
          const crFloat = contrastRatioRgb(blendFloat(sampleTri.color, sampleTri.alpha, surf.hex), bgRgb);
          const cr8 = contrastRatioRgb(blend8Bit(sampleTri.color, sampleTri.alpha, surf.hex), bgRgb);
          expect(crFloat, `CR float at ${tier.label} over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
          expect(cr8, `CR 8-bit at ${tier.label} over ${surf.label}`).toBeGreaterThanOrEqual(3.05);

          const lumFloat = rgbLum(blendFloat(sampleTri.color, sampleTri.alpha, surf.hex));
          const lum8 = rgbLum(blend8Bit(sampleTri.color, sampleTri.alpha, surf.hex));
          expect(
            lumFloat,
            `float luminance monotonic at ${tier.label} over ${surf.label}`,
          ).toBeGreaterThanOrEqual(prevLumFloat - 1e-6);
          expect(
            lum8,
            `8-bit luminance monotonic at ${tier.label} over ${surf.label}`,
          ).toBeGreaterThanOrEqual(prevLum8 - 1e-6);
          prevLumFloat = lumFloat;
          prevLum8 = lum8;
        }
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Crit camera shake & crit sparks scaled by recoilTier + shakeEnabled=false
  // -------------------------------------------------------------------------
  describe('recoilTier-scaled crit shake and hit sparks', () => {
    it('scales ordinary crit shake light(1.45) < medium(2.2) < heavy(2.85) < kill(3.0) and emits strict {0,0} when shakeEnabled=false', () => {
      const { s } = createSceneHarness();

      const shakeCases: ReadonlyArray<{
        readonly id: TurretId;
        readonly expectedMag: number;
        readonly expectedDurationMs: number;
      }> = [
        { id: 'ashrain', expectedMag: 1.45, expectedDurationMs: 100 },
        { id: 'ashlance', expectedMag: 2.2, expectedDurationMs: 125 },
        { id: 'ridgebreaker', expectedMag: 2.85, expectedDurationMs: 140 },
      ];

      const sampledMags: number[] = [];

      for (let i = 0; i < shakeCases.length; i += 1) {
        const sc = shakeCases[i]!;
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[sc.id]);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 };
        s.cameraShake.reset();
        s.cameras.main.scrollX = 0;
        s.cameras.main.scrollY = 0;

        s.consumeSimEvents([makeHitEvent({ tick: 200 + i, isCrit: true, angle: -Math.PI / 2 })]);

        expect(s.tickPendingShakeMag, `${sc.id} crit shake mag`).toBeCloseTo(sc.expectedMag, 5);
        expect(s.tickPendingShakeDurationMs, `${sc.id} crit shake duration`).toBe(
          sc.expectedDurationMs,
        );

        s.applyCameraShake(16.67, false);
        const scrollMag = Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY);
        expect(scrollMag).toBeCloseTo(sc.expectedMag, 2);
        expect(scrollMag).toBeLessThan(SHAKE_IMPULSE_PRESETS.kill.magnitude);
        sampledMags.push(scrollMag);
      }

      expect(sampledMags[0]!).toBeLessThan(sampledMags[1]!);
      expect(sampledMags[1]!).toBeLessThan(sampledMags[2]!);
      expect(sampledMags[2]!).toBeLessThan(SHAKE_IMPULSE_PRESETS.kill.magnitude);

      // Accessibility shakeEnabled=false MUST output strict {0, 0}
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 1 };
      s.cameraShake.reset();
      s.cameras.main.scrollX = 0;
      s.cameras.main.scrollY = 0;

      s.consumeSimEvents([makeHitEvent({ tick: 250, isCrit: true, angle: -Math.PI / 2 })]);
      s.applyCameraShake(16.67, false);
      expect(s.cameras.main.scrollX).toBe(0);
      expect(s.cameras.main.scrollY).toBe(0);

      // Accessibility shakeIntensity=0.5 scales heavy crit shake proportionally, and sustained crits obey <= 6.5px cap
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 0.5 };
      s.cameraShake.reset();
      s.consumeSimEvents([makeHitEvent({ tick: 251, isCrit: true, angle: -Math.PI / 2 })]);
      s.applyCameraShake(16.67, false);
      expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeCloseTo(2.85 * 0.5, 2);

      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 1 };
      s.cameraShake.reset();
      let maxObservedPx = 0;
      for (let f = 0; f < 45; f += 1) {
        s.consumeSimEvents([makeHitEvent({ tick: 260 + f, isCrit: true, angle: -Math.PI / 2 })]);
        s.applyCameraShake(16.67, false);
        maxObservedPx = Math.max(
          maxObservedPx,
          Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY),
        );
      }
      expect(maxObservedPx).toBeLessThanOrEqual(MAX_SHAKE_PX + 1e-6);

      s.events.emit('shutdown');
    });

    it('scales ordinary crit hit sparks by recoilTier (light 10/3.8, medium 11/4.2, heavy 12/4.8) with zero GC', () => {
      const { s } = createSceneHarness();
      const particleRefsBefore = s.particles.slice();

      const sparkCases: ReadonlyArray<{
        readonly id: TurretId;
        readonly expectedCount: number;
        readonly expectedSize: number;
      }> = [
        { id: 'ashrain', expectedCount: 10, expectedSize: 3.8 },
        { id: 'ashlance', expectedCount: 11, expectedSize: 4.2 },
        { id: 'ridgebreaker', expectedCount: 12, expectedSize: 4.8 },
      ];

      for (let i = 0; i < sparkCases.length; i += 1) {
        const sc = sparkCases[i]!;
        if (i > 0) {
          s.updateVisualEffects(350, 350, 0);
        }
        for (const p of s.particles) p.active = false;
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[sc.id]);
        s.consumeSimEvents([makeHitEvent({ tick: 300 + i, isCrit: true })]);

        const activeSparks = s.particles.filter((p) => p.active && p.kind === 'spark');
        expect(activeSparks.length, `${sc.id} crit spark count`).toBe(sc.expectedCount);
        for (const sp of activeSparks) {
          expect(sp.size, `${sc.id} crit spark size`).toBeCloseTo(sc.expectedSize, 5);
        }
      }

      // Strict zero-GC particle pool invariance
      expect(s.particles.length).toBe(particleRefsBefore.length);
      for (let i = 0; i < particleRefsBefore.length; i += 1) {
        expect(s.particles[i]).toBe(particleRefsBefore[i]);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Audit R4 P1-1, P1-2 & P1-4 Regressions
  // -------------------------------------------------------------------------
  describe('Audit R4 P1 regressions (boss milestone hitstop, bright-burst cooldown & intensity guards)', () => {
    it('[Audit R4 P1-1] escalates Boss milestone hitstop (boss_phase_change & charge_interrupt) over same-tick fodder kill and 3-hit mortar_detonate', () => {
      const { s } = createSceneHarness();
      // Use ashrain (killMs=42 < 48) so fodder kill would swallow a rank-2 crit override
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ashrain);

      // Case A: fodder kill followed by same-tick boss_phase_change -> MUST escalate non-additively to 48ms
      s.hitstopController.reset();
      s.consumeSimEvents([
        makeKillEvent({ tick: 400, targetId: 501, isBoss: false }),
        {
          type: 'boss_phase_change',
          tick: 400,
          targetId: 900,
          kind: 'tidebringer-ironspine',
          name: '铁脊潮主',
          fromForm: 1,
          toForm: 2,
          phaseName: '炽裂',
          shieldGranted: 0,
        },
      ]);
      expect(s.hitstopController.remainingMs, 'fodder kill + boss_phase_change escalates to 48ms').toBeCloseTo(
        48,
        5,
      );

      // Case B: 3-hit mortar_detonate followed by same-tick charge_interrupt -> MUST escalate to 48ms
      s.hitstopController.reset();
      s.consumeSimEvents([
        {
          type: 'mortar_detonate',
          tick: 401,
          x: 270,
          y: 340,
          radius: 75,
          hitCount: 3,
          damage: 45,
          burnDurationTicks: 120,
        },
        {
          type: 'boss_ability',
          tick: 401,
          targetId: 900,
          kind: 'tidebringer-ironspine',
          abilityKind: 'charge_interrupt',
          phase: 'trigger',
          x: 270,
          y: 280,
          value: 90,
        },
      ]);
      expect(
        s.hitstopController.remainingMs,
        '3-hit mortar_detonate + charge_interrupt escalates to 48ms',
      ).toBeCloseTo(48, 5);

      // Case C: boss_kill (rank 4) still strictly outranks boss_milestone
      s.consumeSimEvents([
        makeKillEvent({ tick: 401, targetId: 900, isBoss: true, reward: 200 }),
      ]);
      expect(s.hitstopController.remainingMs, 'boss_kill still escalates over boss_milestone').toBeGreaterThan(
        48,
      );

      s.events.emit('shutdown');
    });

    it('[Audit R4 P1-2] re-arms 340ms cooldown and clears stale burst state after wall-clock drain on unchanged sim.tick (impact ring & arc chain)', () => {
      const { s } = createSceneHarness();

      // Part A: acquireHitImpactRingBright
      s.hitImpactRingBrightCooldownMs = 0;
      s.hitImpactRingBrightBurstTick = -1;
      s.hitImpactRingBrightBurstState = false;
      expect(s.acquireHitImpactRingBright(100)).toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);

      // Wall-clock pause/hitstop drains cooldown to 0 while sim.tick stays 100
      s.updateVisualEffects(350, 0, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      // Reuse on tick 100 MUST re-arm 340ms cooldown so tick 101 (16ms later) is suppressed!
      expect(s.acquireHitImpactRingBright(100)).toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      s.updateVisualEffects(16, 16, 0);
      expect(s.acquireHitImpactRingBright(101)).toBe(false);

      // Stale BurstState=false on tick 101 must ALSO recover to true after 350ms wall-clock drain
      s.updateVisualEffects(350, 0, 0);
      expect(s.acquireHitImpactRingBright(101)).toBe(true);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);

      // Part B: resolveArcChainBright
      s.arcChainBrightCooldownMs = 0;
      s.arcChainBrightBurstTick = -1;
      s.arcChainBrightBurstState = false;
      expect(s.resolveArcChainBright(200)).toBe(true);
      expect(s.arcChainBrightCooldownMs).toBe(340);

      s.updateVisualEffects(350, 350, 0);
      expect(s.arcChainBrightCooldownMs).toBe(0);

      expect(s.resolveArcChainBright(200)).toBe(true);
      expect(s.arcChainBrightCooldownMs).toBe(340);
      s.updateVisualEffects(16, 16, 0);
      expect(s.resolveArcChainBright(201)).toBe(false);

      s.updateVisualEffects(350, 350, 0);
      expect(s.arcChainBrightCooldownMs).toBe(0);
      expect(s.resolveArcChainBright(201)).toBe(true);
      expect(s.arcChainBrightCooldownMs).toBe(340);

      s.events.emit('shutdown');
    });

    it('[Audit R4 P1-4] fails closed on NaN/±Infinity and clamps >1 shakeIntensity & flashIntensity without poisoning camera scroll or render alpha', () => {
      const { s } = createSceneHarness();

      // Part A: applyCameraShake with NaN / ±Infinity -> strict {0, 0}; >1 -> clamped to 1.0x
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);
      for (const badShake of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -2]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: badShake };
        s.cameraShake.reset();
        s.consumeSimEvents([makeHitEvent({ tick: 500, isCrit: true, angle: -Math.PI / 2 })]);
        s.applyCameraShake(16.67, false);
        expect(Number.isFinite(s.cameras.main.scrollX), `shake=${String(badShake)} finite X`).toBe(true);
        expect(Number.isFinite(s.cameras.main.scrollY), `shake=${String(badShake)} finite Y`).toBe(true);
        expect(s.cameras.main.scrollX, `shake=${String(badShake)} scrollX===0`).toBe(0);
        expect(s.cameras.main.scrollY, `shake=${String(badShake)} scrollY===0`).toBe(0);
      }

      // shakeIntensity = 5 must clamp to 1.0x (never amplify 5x beyond MAX_SHAKE_PX!)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 5 };
      s.cameraShake.reset();
      s.consumeSimEvents([makeHitEvent({ tick: 501, isCrit: true, angle: -Math.PI / 2 })]);
      s.applyCameraShake(16.67, false);
      expect(Math.hypot(s.cameras.main.scrollX, s.cameras.main.scrollY)).toBeCloseTo(2.85, 2);

      // Part B: renderWorld + renderHud + muzzleFlash + overheatMisfireTwitchMs + throttleRedline with +Infinity / NaN / 5
      s.breachFlashMs = 150;
      s.breachFlashTotalMs = 200;
      s.overheatMisfireTwitchMs = 50;
      s.muzzleFlash.x = 270;
      s.muzzleFlash.y = 800;
      s.muzzleFlash.angle = -Math.PI / 2;
      s.muzzleFlash.remainingMs = 45;
      s.muzzleFlash.totalMs = 55;
      s.muzzleFlash.inRedline = true;
      s.muzzleFlash.bright = true;
      s.sim.turret.overheated = true;
      if (s.blastBands[0]) {
        s.blastBands[0].active = true;
        s.blastBands[0].leftX = 50;
        s.blastBands[0].rightX = 490;
        s.blastBands[0].startY = 800;
        s.blastBands[0].endY = 300;
        s.blastBands[0].elapsedMs = 80;
        s.blastBands[0].lifeMs = 300;
      }
      for (const badVal of [Number.POSITIVE_INFINITY, Number.NaN, 5]) {
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: badVal,
          flashEnabled: true,
          flashIntensity: badVal,
        };
        s.worldGfx.nanCount = 0;
        s.worldGfx.maxFillAlpha = 0;
        s.fxGfx.nanCount = 0;
        s.fxGfx.maxFillAlpha = 0;
        s.hudGfx.nanCount = 0;
        s.hudGfx.maxFillAlpha = 0;
        s.renderWorld(1);
        s.renderHud();
        expect(s.worldGfx.nanCount, `val=${String(badVal)} worldGfx nanCount`).toBe(0);
        expect(s.fxGfx.nanCount, `val=${String(badVal)} fxGfx nanCount`).toBe(0);
        expect(s.hudGfx.nanCount, `val=${String(badVal)} hudGfx nanCount`).toBe(0);
        expect(s.worldGfx.maxFillAlpha, `val=${String(badVal)} worldGfx alpha <= 1`).toBeLessThanOrEqual(
          1 + 1e-6,
        );
        expect(s.fxGfx.maxFillAlpha, `val=${String(badVal)} fxGfx alpha <= 1`).toBeLessThanOrEqual(
          1 + 1e-6,
        );
        expect(s.hudGfx.maxFillAlpha, `val=${String(badVal)} hudGfx alpha <= 1`).toBeLessThanOrEqual(
          1 + 1e-6,
        );
      }

      // Non-finite intensity in sampleThrottleRedlineState fails closed to 0 (no fail-open flash/jitter)
      s.sim.turret.overheated = false;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.96;
      s.sim.turret.inRedlineZone = true;
      for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY]) {
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: badVal,
          flashEnabled: true,
          flashIntensity: badVal,
        };
        const rl = s.sampleThrottleRedlineState();
        expect(rl.redlineGlowAlpha, `throttleRedline flash=${String(badVal)}`).toBe(0);
        expect(rl.turretJitterX, `throttleRedline shakeX=${String(badVal)}`).toBe(0);
        expect(rl.turretJitterY, `throttleRedline shakeY=${String(badVal)}`).toBe(0);
      }

      s.events.emit('shutdown');
    });

    it('[Audit R4 R3] renderHud / bannerPlate / debutBanner / horizonHorde / bossPresentation / onboarding fail closed on +Infinity and NaN flashIntensity (matching Flash-OFF)', () => {
      const { s } = createSceneHarness();

      // Prepare live state activating ventBarrierHp HUD overlay, banner subtitle, debut banner, horizon horde & boss presentation
      s.sim.cardMods.ventBarrierHp = 18;
      s.sim.cardMods.ventBarrierMax = 30;
      s.showBanner('铁脊重械 · 形态二：高压碾进', 2000, '护甲强化 · 优先集火');
      s.ashlingDebutBanner.onSpeciesEngaged(3, 'ember-spitter', false);
      s.sim.tide = 5;
      s.sim.tideState.tideTick = 60;
      s.sim.tideState.pendingSpawns = [
        {
          spawnAtTick: 120,
          laneX: 270,
          spec: {
            id: 'tidebringer-ironspine',
            name: '铁脊重械',
            archetype: 'warden',
            isBoss: true,
            tidebringerId: 'tidebringer-ironspine',
            radius: 28.5,
            maxHp: 1000,
            maxShield: 0,
            speed: 24,
            armor: 12,
            contactDamage: 25,
            reward: 100,
          },
        },
      ];

      // 1. Capture exact Flash-OFF baseline for HUD + world horizon
      s.accessibility = {
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: false,
        flashIntensity: 0,
      };
      s.renderWorld(1);
      s.renderHud();
      const offHudStyles = s.hudGfx.fillStyles.map((x: { color: number; alpha: number }) => ({
        color: x.color,
        alpha: x.alpha,
      }));
      const offWorldStyles = s.worldGfx.fillStyles.map((x: { color: number; alpha: number }) => ({
        color: x.color,
        alpha: x.alpha,
      }));

      // 2. Compare +Infinity and NaN flashIntensity with flashEnabled=true against Flash-OFF baseline
      for (const badFlash of [Number.POSITIVE_INFINITY, Number.NaN, Number.NEGATIVE_INFINITY]) {
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: badFlash,
          flashEnabled: true,
          flashIntensity: badFlash,
        };
        s.renderWorld(1);
        s.renderHud();
        expect(s.hudGfx.nanCount, `hud nan bad=${String(badFlash)}`).toBe(0);
        expect(s.worldGfx.nanCount, `world nan bad=${String(badFlash)}`).toBe(0);
        expect(
          s.hudGfx.fillStyles,
          `renderHud fillStyles (ventBarrierHp/debut/onboarding) match Flash-OFF bad=${String(badFlash)}`,
        ).toEqual(offHudStyles);
        expect(
          s.worldGfx.fillStyles,
          `renderWorld fillStyles (horizonHorde) match Flash-OFF bad=${String(badFlash)}`,
        ).toEqual(offWorldStyles);
      }

      // 3. Verify active banner plate subtitle directly when debut banner is dismissed
      s.ashlingDebutBanner.reset();
      s.showBanner('铁脊重械 · 形态二：高压碾进', 2000, '护甲强化 · 优先集火');
      s.accessibility = {
        shakeEnabled: false,
        shakeIntensity: 0,
        flashEnabled: false,
        flashIntensity: 0,
      };
      s.renderHud();
      const offBannerSub = s.bossPhaseSubLabel?.style.color;
      expect(offBannerSub).toBe('#e5c87b');
      for (const badFlash of [Number.POSITIVE_INFINITY, Number.NaN]) {
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: 0,
          flashEnabled: true,
          flashIntensity: badFlash,
        };
        s.renderHud();
        expect(
          s.bossPhaseSubLabel?.style.color,
          `active banner plate subtitle fails closed bad=${String(badFlash)}`,
        ).toBe(offBannerSub);
      }

      // 4. Verify live scene update() -> bossPresentation.update fails closed on +Infinity / NaN
      for (const badFlash of [Number.POSITIVE_INFINITY, Number.NaN]) {
        s.accessibility = {
          shakeEnabled: true,
          shakeIntensity: badFlash,
          flashEnabled: true,
          flashIntensity: badFlash,
        };
        s.update(1000, 16.67);
        expect(
          s.bossPresentation.getState().warning.edgeIsSteady,
          `scene update() keeps boss warning steady bad=${String(badFlash)}`,
        ).toBe(true);
      }

      s.events.emit('shutdown');
    });
  });
});
