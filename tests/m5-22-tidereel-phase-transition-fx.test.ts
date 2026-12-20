import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  createBulwarkAuraToneScratch,
  DEFAULT_ACCESSIBILITY,
  fillBulwarkAuraVisualTone,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  ROAD_LEFT,
  ROAD_RIGHT,
  stepSim,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  turretDefToSimSpec,
  type BladePhase,
  type Projectile,
  type SimEvent,
  type SimPhase,
  type SimState,
} from '../src/sim/index.ts';
import { hashSimState } from '../src/sim/hash.ts';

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
    public triangles: RecordedTriangle[] = [];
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
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkFinite(color, alpha);
      this.curFillColor = color;
      this.curFillAlpha = alpha;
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
    public setVisible(): this {
      return this;
    }
    public setAlpha(): this {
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
  highPriority: boolean;
  elapsedMs: number;
  lifeMs: number;
  renderColorHint?: number;
  clipToProjectileBounds?: boolean;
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
  kind: string;
  priority: number;
  clipToHighway: boolean;
  bright: boolean;
}

interface SceneAccess {
  sim: SimState;
  worldGfx: RecGfxInstance;
  fxGfx: RecGfxInstance;
  accessibility: {
    flashEnabled: boolean;
    flashIntensity: number;
    shakeEnabled: boolean;
    shakeIntensity: number;
    reducedMotion?: boolean;
  };
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  bladePhaseByProjId: Map<number, BladePhase>;
  redlineProjectileIds: Set<number>;
  seenProjectileIds: Set<number>;
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  externalSceneBrightLockMs: number;
  sceneBrightBurstTick: number;
  muzzleFlashBrightCooldownMs: number;
  accumulatorMs: number;
  pointerDownLeft: boolean;
  pointerDownRight: boolean;
  aimX: number;
  aimY: number;
  soundEngine: {
    playBladeHoverOrReturn: (phase?: 'hover' | 'return') => boolean;
    playBladeCatch: (inRedline?: boolean) => boolean;
  };
  events: { emit: (ev: string, ...args: unknown[]) => void };
  startNewRun: (seed?: number) => void;
  update: (time: number, delta: number) => void;
  syncRedlineProjectiles: (
    redlineBoostNow: boolean,
    emitBladeAudio?: boolean,
    law3HotNow?: boolean,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
}

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & WCAG 2.3.1 Color & Luminance Helpers
// ---------------------------------------------------------------------------

const SURFACES_5 = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function packRgb(rgb: RgbTuple): number {
  return (
    ((Math.round(rgb[0]) & 0xff) << 16) |
    ((Math.round(rgb[1]) & 0xff) << 8) |
    (Math.round(rgb[2]) & 0xff)
  );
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

function blendRgbOverRgb(fgHex: number, alpha: number, bgRgb: RgbTuple): RgbTuple {
  const fg = unpackHex(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bgRgb[0] * (1 - a),
    fg[1] * a + bgRgb[1] * (1 - a),
    fg[2] * a + bgRgb[2] * (1 - a),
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

function stacked2xDeltaLum(fgHex: number, alpha: number, bgHex: number): number {
  const bg = unpackHex(bgHex);
  const pass1 = blendRgbOverRgb(fgHex, alpha, bg);
  const pass2 = blendRgbOverRgb(fgHex, alpha, pass1);
  return Math.abs(rgbLum(pass2) - rgbLum(bg));
}

// ---------------------------------------------------------------------------
// Fixture Helpers
// ---------------------------------------------------------------------------

function makeReturningBlade(overrides: Partial<Projectile> = {}): Projectile {
  return {
    id: 4001,
    weaponId: 'tidereel',
    delivery: 'returning_blade',
    x: 270,
    y: 420,
    prevX: 270,
    prevY: 440,
    vx: 0,
    vy: -1160,
    radius: 14.3,
    damage: 38.6,
    baseDamage: 38.6,
    isCrit: false,
    inRedline: false,
    pierceLeft: 4,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 10,
    targetX: 270,
    targetY: 420,
    blastRadius: 26,
    bladePhase: 'outbound',
    bladeMaxPierce: 4,
    hoverTicksLeft: 27,
    returnDamageMult: 1.4,
    ...overrides,
  };
}

function clearRingsSparksAndCooldowns(s: SceneAccess): void {
  for (const r of s.impactRings) {
    r.active = false;
  }
  for (const p of s.particles) {
    p.active = false;
  }
  s.hitImpactRingBrightCooldownMs = 0;
  s.hitImpactRingBrightBurstTick = -1;
  s.hitImpactRingBrightBurstState = false;
  s.sparkBrightCooldownMs = 0;
  s.sparkBrightBurstTick = -1;
  s.sparkBrightBurstState = false;
  s.externalSceneBrightLockMs = 0;
  s.sceneBrightBurstTick = -1;
  s.muzzleFlashBrightCooldownMs = 0;
}

function saturateP3Particles(s: SceneAccess): void {
  // First poison with steam/expired state so restoring real Particle fields is proven non-vacuous
  for (const p of s.particles) {
    p.active = true;
    p.kind = 'steam';
    p.elapsedMs = 999;
    p.lifeMs = 500;
    p.priority = 1;
  }
  for (const p of s.particles) {
    p.active = true;
    p.kind = 'spark';
    p.priority = 3;
    p.elapsedMs = 0;
    p.lifeMs = 500;
  }
}

function activeApexRings(s: SceneAccess): ImpactRingSlot[] {
  return s.impactRings.filter(
    (r) => r.active && r.startRadius === 6 && r.endRadius === 22 && r.lifeMs === 135,
  );
}

function activeCatchRings(s: SceneAccess): ImpactRingSlot[] {
  return s.impactRings.filter(
    (r) => r.active && r.startRadius === 7 && r.endRadius === 26 && r.lifeMs === 155,
  );
}

function activeSparks(s: SceneAccess): ParticleSlot[] {
  return s.particles.filter((p) => p.active && p.kind === 'spark');
}

function createSceneHarness(seed = 5220): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.startNewRun(seed);
  s.sim.phase = 'combat';
  s.armoryOpen = false;
  s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.tidereel);
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.turret.fireCooldown = 0;
  s.sim.ashers = [];
  if (s.sim.tideState.pendingSpawns.length > 0) {
    s.sim.tideState.pendingSpawns = [
      { ...s.sim.tideState.pendingSpawns[0]!, spawnAtTick: 999_999 },
    ];
  }
  s.sim.projectiles = [];
  s.bladePhaseByProjId.clear();
  s.redlineProjectileIds.clear();
  s.seenProjectileIds.clear();
  s.accumulatorMs = 0;
  s.pointerDownLeft = false;
  s.pointerDownRight = false;
  s.aimX = TURRET_X;
  s.aimY = 380;
  s.prefersReducedMotion = false;
  s.accessibility = {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled: true,
    flashIntensity: 1,
    shakeEnabled: false,
    shakeIntensity: 0,
    reducedMotion: false,
  };
  clearRingsSparksAndCooldowns(s);
  return { scene, s };
}

describe('M5-22: Tidereel Returning-Blade Apex Saw-Lock Snap Visual Burst (outbound -> hover)', () => {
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
  // 1. Trigger guards: outbound -> hover (cold + redline), hover -> return 0 FX,
  //    prevPhase === undefined, emitBladeAudio === false, armoryOpen, non-combat
  // -------------------------------------------------------------------------
  describe('1. Trigger semantics, cold/redline colors & strict isolation guards', () => {
    it('emits exact apex snap-lock ring + 3 tangential sparks on outbound -> hover (cold 0xfbbf24 & redline 0xfde047) and 0 ring/sparks on hover -> return while preserving audio', () => {
      const { s } = createSceneHarness();
      const audioSpy = vi.spyOn(s.soundEngine, 'playBladeHoverOrReturn');

      // Case A: Cold blade outbound -> hover -> return
      const coldBlade = makeReturningBlade({ id: 5001, x: 262, y: 410, inRedline: false, bladePhase: 'outbound' });
      s.sim.tick = 42;
      s.sim.projectiles = [coldBlade];

      // Initial birth (prevPhase === undefined): 0 rings, 0 sparks, 0 audio
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
      expect(audioSpy).not.toHaveBeenCalled();

      // Transition outbound -> hover: exact apex ring + 3 sparks + hover audio
      coldBlade.bladePhase = 'hover';
      coldBlade.vx = 0;
      coldBlade.vy = 0;
      s.sim.tick = 55;
      s.syncRedlineProjectiles(false, true, false);

      expect(audioSpy).toHaveBeenCalledTimes(1);
      expect(audioSpy).toHaveBeenLastCalledWith('hover');

      const coldRings = s.impactRings.filter((r) => r.active);
      expect(coldRings.length).toBe(1);
      const coldRing = coldRings[0]!;
      expect(coldRing.x).toBe(262);
      expect(coldRing.y).toBe(410);
      expect(coldRing.startRadius).toBe(6);
      expect(coldRing.endRadius).toBe(22);
      expect(coldRing.lifeMs).toBe(135);
      expect(coldRing.alpha).toBeCloseTo(0.78, 6);
      expect(coldRing.color).toBe(0xfbbf24);
      expect(coldRing.bright).toBe(true);
      expect(coldRing.highPriority).toBe(false);
      expect(coldRing.clipToProjectileBounds).toBe(false);
      expect(coldRing.renderColorHint ?? 0).toBe(0);

      const coldSparks = activeSparks(s);
      expect(coldSparks.length).toBe(3);
      for (const sp of coldSparks) {
        expect(sp.x).toBe(262);
        expect(sp.y).toBe(410);
        expect(sp.color).toBe(0xfbbf24);
        expect(sp.priority).toBe(2);
        expect(sp.bright).toBe(true);
        expect(sp.clipToHighway).toBe(true);
        expect(Number.isFinite(sp.vx) && Number.isFinite(sp.vy)).toBe(true);
        expect(Math.hypot(sp.vx, sp.vy)).toBeGreaterThanOrEqual(72 - 1e-6);
        expect(Math.hypot(sp.vx, sp.vy)).toBeLessThanOrEqual(130 + 1e-6);
        expect(sp.size).toBeGreaterThanOrEqual(2.4);
        expect(sp.size).toBeLessThanOrEqual(3.3);
        expect(sp.lifeMs).toBeGreaterThanOrEqual(105);
        expect(sp.lifeMs).toBeLessThanOrEqual(150);
      }

      // Repeated hover tick (no phase change): 0 extra FX, 0 extra audio
      clearRingsSparksAndCooldowns(s);
      s.sim.tick = 56;
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
      expect(audioSpy).toHaveBeenCalledTimes(1);

      // Transition hover -> return: preserves return audio, emits 0 ring/sparks and 0 340ms cooldown lock (protects M5-16A catch!)
      clearRingsSparksAndCooldowns(s);
      const ringBrightSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
      const sparkBrightSpy = vi.spyOn(s, 'acquireSparkBright');
      coldBlade.bladePhase = 'return';
      s.sim.tick = 82;
      s.syncRedlineProjectiles(false, true, false);

      expect(audioSpy).toHaveBeenCalledTimes(2);
      expect(audioSpy).toHaveBeenLastCalledWith('return');
      expect(s.impactRings.filter((r) => r.active).length, 'hover -> return emits 0 rings').toBe(0);
      expect(activeSparks(s).length, 'hover -> return emits 0 sparks').toBe(0);
      expect(s.hitImpactRingBrightCooldownMs, 'hover -> return does NOT lock 340ms ring cooldown').toBe(0);
      expect(s.sparkBrightCooldownMs, 'hover -> return does NOT lock 340ms spark cooldown').toBe(0);
      expect(ringBrightSpy).not.toHaveBeenCalled();
      expect(sparkBrightSpy).not.toHaveBeenCalled();
      ringBrightSpy.mockRestore();
      sparkBrightSpy.mockRestore();

      // [Audit R42 P2] Synthetic/corrupted return -> hover reversal MUST NOT emit apex ring/sparks or arm 340ms lock
      clearRingsSparksAndCooldowns(s);
      coldBlade.bladePhase = 'hover';
      s.sim.tick = 83;
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length, 'return -> hover emits 0 rings').toBe(0);
      expect(activeSparks(s).length, 'return -> hover emits 0 sparks').toBe(0);
      expect(s.hitImpactRingBrightCooldownMs, 'return -> hover does NOT lock 340ms ring cooldown').toBe(0);
      expect(s.sparkBrightCooldownMs, 'return -> hover does NOT lock 340ms spark cooldown').toBe(0);

      // Case B: Redline blade (explicit inRedline: true) outbound -> hover -> 0xfde047
      clearRingsSparksAndCooldowns(s);
      const redlineBlade = makeReturningBlade({ id: 5002, x: 280, y: 390, inRedline: true, bladePhase: 'outbound' });
      s.sim.projectiles = [redlineBlade];
      s.sim.tick = 90;
      s.syncRedlineProjectiles(true, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);

      redlineBlade.bladePhase = 'hover';
      s.sim.tick = 104;
      s.syncRedlineProjectiles(false, true, false);
      const redRings = s.impactRings.filter((r) => r.active);
      expect(redRings.length).toBe(1);
      expect(redRings[0]!.color).toBe(0xfde047);
      expect(redRings[0]!.bright).toBe(true);
      expect(redRings[0]!.startRadius).toBe(6);
      expect(redRings[0]!.endRadius).toBe(22);
      expect(redRings[0]!.lifeMs).toBe(135);
      expect(redRings[0]!.alpha).toBeCloseTo(0.78, 6);
      const redSparks = activeSparks(s);
      expect(redSparks.length).toBe(3);
      expect(redSparks.every((sp) => sp.color === 0xfde047 && sp.bright)).toBe(true);

      // Case C: Legacy/undefined inRedline resolved via redlineProjectileIds fallback
      clearRingsSparksAndCooldowns(s);
      const fallbackBlade = makeReturningBlade({ id: 5003, x: 290, y: 370, inRedline: undefined, bladePhase: 'outbound' });
      s.sim.projectiles = [fallbackBlade];
      s.sim.tick = 110;
      s.syncRedlineProjectiles(true, true, false);
      expect(s.redlineProjectileIds.has(5003)).toBe(true);
      fallbackBlade.bladePhase = 'hover';
      s.sim.tick = 124;
      s.syncRedlineProjectiles(false, true, false);
      const fbRings = s.impactRings.filter((r) => r.active);
      expect(fbRings.length).toBe(1);
      expect(fbRings[0]!.color).toBe(0xfde047);

      s.events.emit('shutdown');
    });

    it('emits 0 FX on emitBladeAudio=false (renderWorld), armoryOpen=true, non-combat phases, and non-blade deliveries', () => {
      const { s } = createSceneHarness();

      // 1. emitBladeAudio = false (default renderWorld call)
      const b1 = makeReturningBlade({ id: 5101, bladePhase: 'outbound' });
      s.sim.projectiles = [b1];
      s.syncRedlineProjectiles(false, false, false);
      b1.bladePhase = 'hover';
      s.syncRedlineProjectiles(false, false, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      // 2. armoryOpen = true
      clearRingsSparksAndCooldowns(s);
      s.armoryOpen = true;
      const b2 = makeReturningBlade({ id: 5102, bladePhase: 'outbound' });
      s.sim.projectiles = [b2];
      s.syncRedlineProjectiles(false, true, false);
      b2.bladePhase = 'hover';
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);
      s.armoryOpen = false;

      // 3. Non-combat phases
      const nonCombatPhases: readonly SimPhase[] = [
        'intermission',
        'upgrade',
        'victory',
        'defeat',
        'boss_intro',
      ];
      for (let i = 0; i < nonCombatPhases.length; i += 1) {
        clearRingsSparksAndCooldowns(s);
        s.sim.phase = nonCombatPhases[i]!;
        const bp = makeReturningBlade({ id: 5110 + i, bladePhase: 'outbound' });
        s.sim.projectiles = [bp];
        s.syncRedlineProjectiles(false, true, false);
        bp.bladePhase = 'hover';
        s.syncRedlineProjectiles(false, true, false);
        expect(s.impactRings.filter((r) => r.active).length, `phase=${nonCombatPhases[i]}`).toBe(0);
        expect(activeSparks(s).length, `phase=${nonCombatPhases[i]}`).toBe(0);
        expect(s.hitImpactRingBrightCooldownMs, `phase=${nonCombatPhases[i]}`).toBe(0);
      }
      s.sim.phase = 'combat';

      // 4. Non-returning_blade delivery with bladePhase set defensively -> 0 FX
      clearRingsSparksAndCooldowns(s);
      const nonBlade = makeReturningBlade({ id: 5120, delivery: 'pierce_slug', bladePhase: 'outbound' });
      s.sim.projectiles = [nonBlade];
      s.syncRedlineProjectiles(false, true, false);
      nonBlade.bladePhase = 'hover';
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);

      // 5. Initial birth directly in 'hover' (prevPhase === undefined) -> 0 FX
      clearRingsSparksAndCooldowns(s);
      const bornHover = makeReturningBlade({ id: 5121, bladePhase: 'hover' });
      s.sim.projectiles = [bornHover];
      s.syncRedlineProjectiles(false, true, false);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(activeSparks(s).length).toBe(0);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 2. Per-tick cap (<= 2) & zero-GC pool reuse + static hygiene
  // -------------------------------------------------------------------------
  describe('2. Per-tick cap (<= 2), zero-GC pool reuse & static hygiene', () => {
    it('caps same-tick apex hover transitions at <= 2 rings and <= 6 sparks while keeping pool slot references identical', () => {
      const { s } = createSceneHarness();
      const ringRefsBefore = s.impactRings.slice();
      const particleRefsBefore = s.particles.slice();
      expect(ringRefsBefore.length).toBe(24);

      const blades = [0, 1, 2, 3, 4].map((i) =>
        makeReturningBlade({
          id: 5200 + i,
          x: 150 + i * 60,
          y: 380,
          inRedline: i % 2 === 1,
          bladePhase: 'outbound',
        }),
      );
      s.sim.tick = 100;
      s.sim.projectiles = blades;
      s.syncRedlineProjectiles(false, true, false);

      for (const b of blades) {
        b.bladePhase = 'hover';
      }
      s.sim.tick = 115;
      s.syncRedlineProjectiles(false, true, false);

      const rings = activeApexRings(s);
      expect(rings.length, 'strict per-tick cap <= 2 apex rings').toBe(2);
      expect(rings[0]!.color).toBe(0xfbbf24);
      expect(rings[1]!.color).toBe(0xfde047);
      expect(activeSparks(s).length, 'strict per-tick cap <= 6 sparks (3 per emitted ring)').toBe(6);

      // All 5 blades still have phase tracked in bladePhaseByProjId
      for (const b of blades) {
        expect(s.bladePhaseByProjId.get(b.id)).toBe('hover');
      }

      // Zero-GC pool reference invariance
      expect(s.impactRings.length).toBe(ringRefsBefore.length);
      for (let i = 0; i < ringRefsBefore.length; i += 1) {
        expect(s.impactRings[i]).toBe(ringRefsBefore[i]);
      }
      expect(s.particles.length).toBe(particleRefsBefore.length);
      for (let i = 0; i < particleRefsBefore.length; i += 1) {
        expect(s.particles[i]).toBe(particleRefsBefore[i]);
      }

      s.events.emit('shutdown');
    });

    it('syncRedlineProjectiles has zero heap allocations and AshtideScene.ts contains zero forbidden words', () => {
      const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
      const methodStart = sceneSrc.indexOf('private syncRedlineProjectiles(');
      expect(methodStart).toBeGreaterThan(-1);
      const braceStart = sceneSrc.indexOf('{', methodStart);
      let depth = 0;
      let braceEnd = -1;
      for (let i = braceStart; i < sceneSrc.length; i += 1) {
        if (sceneSrc[i] === '{') depth += 1;
        else if (sceneSrc[i] === '}') {
          depth -= 1;
          if (depth === 0) {
            braceEnd = i;
            break;
          }
        }
      }
      expect(braceEnd).toBeGreaterThan(braceStart);
      const body = sceneSrc.slice(braceStart, braceEnd + 1);
      expect(body.match(/\bnew\s+[A-Z]/g) ?? []).toEqual([]);
      expect(body.match(/=>/g) ?? []).toEqual([]);

      const forbiddenStandaloneOrZombie = /(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i;
      const forbiddenCamelWave =
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/;
      expect(forbiddenStandaloneOrZombie.test(sceneSrc)).toBe(false);
      expect(forbiddenCamelWave.test(sceneSrc)).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // 3. WCAG 2.3.1 340ms anti-strobe throttling & cooldown recovery
  // -------------------------------------------------------------------------
  describe('3. WCAG 2.3.1 340ms anti-strobe throttling & cooldown recovery', () => {
    it('arms 340ms cooldown unconditionally even under Flash-OFF, throttles rapid 2nd transition (< 340ms) to calm |ΔL| < 0.09 (1x & 2x), and recovers after 340ms', () => {
      const { s } = createSceneHarness();

      // 1. Even under Flash-OFF, 1st outbound -> hover unconditionally calls acquireHitImpactRingBright(Math.trunc(tick))
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const b1 = makeReturningBlade({ id: 5301, x: 270, y: 400, inRedline: false, bladePhase: 'outbound' });
      s.sim.projectiles = [b1];
      s.sim.tick = 100;
      s.syncRedlineProjectiles(false, true, false);

      const acquireSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
      b1.bladePhase = 'hover';
      s.sim.tick = 112.7 as unknown as number;
      s.syncRedlineProjectiles(false, true, false);
      expect(acquireSpy).toHaveBeenCalledTimes(1);
      expect(acquireSpy).toHaveBeenCalledWith(112);
      acquireSpy.mockRestore();
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      expect(activeApexRings(s)[0]!.bright).toBe(true);

      // 2. Advance 160ms (< 340ms) with Flash-ON -> 2nd blade outbound -> hover emits throttled calm ring (bright=false)
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.updateVisualEffects(160, 160, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);

      const b2 = makeReturningBlade({ id: 5302, x: 270, y: 400, inRedline: true, bladePhase: 'outbound' });
      s.sim.projectiles = [b2];
      s.sim.tick = 121;
      s.syncRedlineProjectiles(true, true, false);
      b2.bladePhase = 'hover';
      s.sim.tick = 122;
      s.syncRedlineProjectiles(true, true, false);

      for (const p of s.particles) p.active = false;
      const throttled = activeApexRings(s);
      expect(throttled.length).toBe(1);
      expect(throttled[0]!.bright).toBe(false);
      throttled[0]!.elapsedMs = 0;

      // Render throttled ring and prove calm 0xd4a56a @ 0.15 with |ΔL| < 0.09 (1x & 2x) across all 5 surfaces
      s.sim.projectiles = [];
      s.fxGfx.clear();
      s.fxGfx.strokePathCalls = 0;
      s.fxGfx.nanCount = 0;
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(
        s.fxGfx.triangles.some((t) => t.color === 0xfde047 || t.color === 0xfbbf24),
        'throttled apex ring emits 0 bright yellow/amber triangles',
      ).toBe(false);

      const calmTris = s.fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      expect(calmTris.length).toBeGreaterThanOrEqual(28);
      expect(calmTris[0]!.alpha).toBeCloseTo(0.15, 4);
      for (const surf of SURFACES_5) {
        const dl1 = directDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        const dl2 = stacked2xDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        expect(dl1, `throttled 1x ΔL=${dl1.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
        expect(dl2, `throttled 2x ΔL=${dl2.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
      }

      // 3. Advance another 200ms (total 360ms >= 340ms) -> cooldown recovers cleanly
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.updateVisualEffects(200, 200, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      const b3 = makeReturningBlade({ id: 5303, x: 270, y: 400, inRedline: false, bladePhase: 'outbound' });
      s.sim.projectiles = [b3];
      s.sim.tick = 135;
      s.syncRedlineProjectiles(false, true, false);
      b3.bladePhase = 'hover';
      s.sim.tick = 136;
      s.syncRedlineProjectiles(false, true, false);
      const recovered = activeApexRings(s);
      expect(recovered.length).toBe(1);
      expect(recovered[0]!.bright).toBe(true);
      expect(recovered[0]!.color).toBe(0xfbbf24);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Coordinate magnitude guard (empty & saturated P3 pool) + 0 cap burn
  // -------------------------------------------------------------------------
  describe('4. Coordinate safety guard (|x| <= 1e6, |y| <= 1e6), saturated P3 pool & 0 cap burn', () => {
    it('rejects NaN, +-Infinity, +-2e6, +-1e308, and 1e6+1 with 0 rings, 0 sparks, 0 340ms cooldown locks, and 0 per-tick cap burn (empty & saturated P3 pool)', () => {
      const { s } = createSceneHarness();

      const invalidCoords: ReadonlyArray<readonly [string, number, number]> = [
        ['NaN x', Number.NaN, 400],
        ['NaN y', 270, Number.NaN],
        ['+Infinity x', Number.POSITIVE_INFINITY, 400],
        ['-Infinity y', 270, Number.NEGATIVE_INFINITY],
        ['+2e6 x', 2e6, 400],
        ['-2e6 x', -2e6, 400],
        ['+2e6 y', 270, 2e6],
        ['-2e6 y', 270, -2e6],
        ['+1e308 x', 1e308, 400],
        ['-1e308 y', 270, -1e308],
        ['1e6+1 boundary', 1e6 + 1, 400],
      ];

      // 4A. Empty particle pool: 0 rings, 0 sparks, 0 cooldown lock, 0 acquire calls, 0 NaNs
      for (let i = 0; i < invalidCoords.length; i += 1) {
        const [label, bx, by] = invalidCoords[i]!;
        clearRingsSparksAndCooldowns(s);
        const blade = makeReturningBlade({ id: 5400 + i, x: 270, y: 400, bladePhase: 'outbound' });
        s.sim.projectiles = [blade];
        s.sim.tick = 200 + i * 2;
        s.syncRedlineProjectiles(false, true, false);

        const ringBrightSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
        const sparkBrightSpy = vi.spyOn(s, 'acquireSparkBright');
        blade.x = bx;
        blade.y = by;
        blade.bladePhase = 'hover';
        s.sim.tick = 201 + i * 2;
        s.syncRedlineProjectiles(false, true, false);

        expect(s.impactRings.filter((r) => r.active).length, `${label}: 0 ghost rings`).toBe(0);
        expect(activeSparks(s).length, `${label}: 0 ghost sparks`).toBe(0);
        expect(s.hitImpactRingBrightCooldownMs, `${label}: 0 ring cooldown lock`).toBe(0);
        expect(s.sparkBrightCooldownMs, `${label}: 0 spark cooldown lock`).toBe(0);
        expect(ringBrightSpy, `${label}: acquireHitImpactRingBright not called`).not.toHaveBeenCalled();
        expect(sparkBrightSpy, `${label}: acquireSparkBright not called`).not.toHaveBeenCalled();
        ringBrightSpy.mockRestore();
        sparkBrightSpy.mockRestore();

        s.sim.projectiles = [];
        s.fxGfx.clear();
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${label}: 0 NaN draw calls`).toBe(0);
      }

      // 4B. Zero per-tick cap burn: 2 invalid blades + 2 valid blades in the SAME tick -> BOTH valid blades emit!
      clearRingsSparksAndCooldowns(s);
      const bBad1 = makeReturningBlade({ id: 5450, x: 270, y: 400, bladePhase: 'outbound' });
      const bBad2 = makeReturningBlade({ id: 5451, x: 270, y: 400, bladePhase: 'outbound' });
      const bGood1 = makeReturningBlade({ id: 5452, x: 220, y: 380, inRedline: false, bladePhase: 'outbound' });
      const bGood2 = makeReturningBlade({ id: 5453, x: 320, y: 380, inRedline: true, bladePhase: 'outbound' });
      s.sim.projectiles = [bBad1, bBad2, bGood1, bGood2];
      s.sim.tick = 260;
      s.syncRedlineProjectiles(false, true, false);

      bBad1.x = Number.NaN;
      bBad1.bladePhase = 'hover';
      bBad2.y = 2e6;
      bBad2.bladePhase = 'hover';
      bGood1.bladePhase = 'hover';
      bGood2.bladePhase = 'hover';
      s.sim.tick = 261;
      s.syncRedlineProjectiles(false, true, false);

      const goodRings = activeApexRings(s);
      expect(goodRings.length, 'invalid coords must NOT burn per-tick cap').toBe(2);
      expect(goodRings[0]!.x).toBe(220);
      expect(goodRings[1]!.x).toBe(320);
      expect(activeSparks(s).length).toBe(6);

      // 4C. Saturated P3 particle pool: invalid coords -> 0 locks; subsequent valid coord -> 0 acquireSparkBright calls (slot pre-check) yet ring locks 340ms!
      clearRingsSparksAndCooldowns(s);
      saturateP3Particles(s);
      const p3Bad1 = makeReturningBlade({ id: 5460, x: 270, y: 400, bladePhase: 'outbound' });
      const p3Bad2 = makeReturningBlade({ id: 5461, x: 270, y: 400, bladePhase: 'outbound' });
      const p3Good = makeReturningBlade({ id: 5462, x: 270, y: 400, inRedline: false, bladePhase: 'outbound' });
      s.sim.projectiles = [p3Bad1, p3Bad2, p3Good];
      s.sim.tick = 270;
      s.syncRedlineProjectiles(false, true, false);

      const p3SparkSpy = vi.spyOn(s, 'acquireSparkBright');
      p3Bad1.x = -1e308;
      p3Bad1.bladePhase = 'hover';
      p3Bad2.y = Number.POSITIVE_INFINITY;
      p3Bad2.bladePhase = 'hover';
      s.sim.tick = 271;
      s.syncRedlineProjectiles(false, true, false);

      expect(s.impactRings.filter((r) => r.active).length, 'saturated P3 invalid coords: 0 ghost rings').toBe(0);
      expect(s.hitImpactRingBrightCooldownMs, 'saturated P3 invalid coords: 0 ring cooldown lock').toBe(0);
      expect(s.sparkBrightCooldownMs, 'saturated P3 invalid coords: 0 spark cooldown lock').toBe(0);
      expect(p3SparkSpy).not.toHaveBeenCalled();

      // Now valid blade transitions under the SAME saturated P3 pool:
      p3Good.bladePhase = 'hover';
      s.sim.tick = 272;
      s.syncRedlineProjectiles(false, true, false);
      expect(p3SparkSpy, 'slot pre-check prevents calling acquireSparkBright when P3 particle pool is full').not.toHaveBeenCalled();
      expect(s.hitImpactRingBrightCooldownMs, 'non-vacuous proof: valid apex ring independently locks 340ms under saturated P3 pool').toBe(340);
      const p3ValidRings = activeApexRings(s);
      expect(p3ValidRings.length).toBe(1);
      expect(p3ValidRings[0]!.bright).toBe(true);
      p3SparkSpy.mockRestore();

      // 4D. Exact finite boundary |x| === 1e6, |y| === 1e6 is permitted
      clearRingsSparksAndCooldowns(s);
      const bBoundary = makeReturningBlade({ id: 5470, x: 270, y: 400, bladePhase: 'outbound' });
      s.sim.projectiles = [bBoundary];
      s.sim.tick = 280;
      s.syncRedlineProjectiles(false, true, false);
      bBoundary.x = 1e6;
      bBoundary.y = -1e6;
      bBoundary.bladePhase = 'hover';
      s.sim.tick = 281;
      s.syncRedlineProjectiles(false, true, false);
      expect(activeApexRings(s).length).toBe(1);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Visual & WCAG 1.4.11 rigor (2-Pass, 101-step monotonicity, 2x Bulwark,
  //    reducedMotion, 4-edge + defense-line y=820 + below-defense-line <= 906)
  // -------------------------------------------------------------------------
  describe('5. Visual & WCAG 1.4.11 rigor (2-Pass, 101-step Flash monotonicity, 2x Bulwark peak/trough, reducedMotion, 4-edge & defense-line clip)', () => {
    it('passes strict 2-Pass order, 0 strokePath, 101-step Flash monotonicity (0 float/8-bit inversions, 0%->1% < 0.02 ΔL) & WCAG >= 3.05:1 over 5 surfaces + 1x/2x Bulwark peak/trough for BOTH cold (0xfbbf24) and redline (0xfde047)', () => {
      const { s } = createSceneHarness();
      const variants = [
        { label: 'cold-hover(0xfbbf24)', inRedline: false, expectedFullColor: 0xfbbf24 },
        { label: 'redline-hover(0xfde047)', inRedline: true, expectedFullColor: 0xfde047 },
      ] as const;

      const aura = createBulwarkAuraToneScratch();

      for (const v of variants) {
        clearRingsSparksAndCooldowns(s);
        const blade = makeReturningBlade({
          id: v.inRedline ? 5502 : 5501,
          x: 270,
          y: 400,
          inRedline: v.inRedline,
          bladePhase: 'outbound',
        });
        s.sim.projectiles = [blade];
        s.sim.tick = 300;
        s.syncRedlineProjectiles(v.inRedline, true, false);
        blade.bladePhase = 'hover';
        s.sim.tick = 310;
        s.syncRedlineProjectiles(v.inRedline, true, false);

        // Remove projectiles & sparks to isolate exact apex ring geometry & 2-Pass order
        s.sim.projectiles = [];
        for (const p of s.particles) p.active = false;
        const ring = activeApexRings(s)[0]!;
        expect(ring, `${v.label}: apex ring present`).toBeDefined();
        ring.elapsedMs = 0;

        const samples: Array<{ readonly color: number; readonly alpha: number }> = [];
        for (let pct = 0; pct <= 100; pct += 1) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
            reducedMotion: false,
          };
          s.worldGfx.clear();
          s.worldGfx.strokePathCalls = 0;
          s.worldGfx.nanCount = 0;
          s.fxGfx.clear();
          s.fxGfx.strokePathCalls = 0;
          s.fxGfx.nanCount = 0;
          s.renderWorld(1);

          expect(s.fxGfx.strokePathCalls, `${v.label}@${pct}% 0 strokePath`).toBe(0);
          expect(s.worldGfx.nanCount, `${v.label}@${pct}% worldGfx 0 NaN`).toBe(0);
          expect(s.fxGfx.nanCount, `${v.label}@${pct}% fxGfx 0 NaN`).toBe(0);

          const darkOnWorld = s.worldGfx.triangles.filter((tri) => {
            if (tri.color !== 0x0d1015) return false;
            const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
            const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
            return Math.hypot(cx - 270, cy - 400) <= 30;
          });
          let seenFg = false;
          let darkAfterFg = 0;
          let darkOnFx = 0;
          let fgSample: RecordedTriangle | undefined;
          for (const tri of s.fxGfx.triangles) {
            if (tri.color === 0x0d1015) {
              darkOnFx += 1;
              if (seenFg) darkAfterFg += 1;
            } else if (tri.alpha >= 0.65) {
              seenFg = true;
              if (!fgSample) fgSample = tri;
            }
          }
          expect(darkAfterFg, `${v.label}@${pct}% Pass-1 0x0d1015 strictly before Pass-2`).toBe(0);
          expect(darkOnWorld.length + darkOnFx, `${v.label}@${pct}% emits 14-seg dark contour`).toBeGreaterThanOrEqual(28);
          expect(fgSample, `${v.label}@${pct}% renders Pass-2 foreground`).toBeDefined();
          if (pct === 0) expect(fgSample!.color).toBe(0xd4a56a);
          if (pct === 100) expect(fgSample!.color).toBe(v.expectedFullColor);
          samples.push({ color: fgSample!.color, alpha: fgSample!.alpha });
        }

        // Elevated same-layer fxGfx Pass-1 -> Pass-2 proof (with prior fxGfx projectile overlay)
        s.sim.projectiles = [
          makeReturningBlade({ id: 9777, delivery: 'rapid_stream', x: 120, y: 200, bladePhase: undefined }),
        ];
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
        s.fxGfx.clear();
        s.renderWorld(1);
        const elevTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - 400) <= 30;
        });
        let elevSeenFg = false;
        let elevDarkAfterFg = 0;
        let elevDarkCount = 0;
        for (const tri of elevTris) {
          if (tri.color === 0x0d1015) {
            elevDarkCount += 1;
            if (elevSeenFg) elevDarkAfterFg += 1;
          } else if (tri.color === v.expectedFullColor) {
            elevSeenFg = true;
          }
        }
        expect(elevDarkCount, `${v.label}: elevated fxGfx emits dark contour`).toBeGreaterThanOrEqual(28);
        expect(elevDarkAfterFg, `${v.label}: elevated fxGfx Pass-1 strictly before Pass-2`).toBe(0);
        s.sim.projectiles = [];

        // 101-step strict monotonicity & WCAG >= 3.05:1 over all 5 asphalt surfaces
        for (const surf of SURFACES_5) {
          const bgRgb = unpackHex(surf.hex);
          let prevLumF = -1;
          let prevLum8 = -1;
          let lum0 = 0;
          let lum1 = 0;
          for (let pct = 0; pct <= 100; pct += 1) {
            const st = samples[pct]!;
            const rgbF = blendFloat(st.color, st.alpha, surf.hex);
            const rgb8 = blend8Bit(st.color, st.alpha, surf.hex);
            expect(contrastRatioRgb(rgbF, bgRgb), `${v.label} float CR @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
            expect(contrastRatioRgb(rgb8, bgRgb), `${v.label} 8-bit CR @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
            const lf = rgbLum(rgbF);
            const l8 = rgbLum(rgb8);
            expect(lf, `${v.label} float monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(prevLumF - 1e-6);
            expect(l8, `${v.label} 8-bit monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(prevLum8 - 1e-6);
            if (pct === 0) lum0 = lf;
            if (pct === 1) lum1 = lf;
            prevLumF = lf;
            prevLum8 = l8;
          }
          expect(lum1 - lum0, `${v.label} 0%->1% smooth < 0.02 ΔL over ${surf.label}`).toBeLessThan(0.02);
        }

        // 1x & 2x Bulwark aura at BOTH peak (185.19ms) and trough (555.56ms) over #333845
        for (const [auraLabel, auraMs] of [
          ['peak-185.19ms', 185.19],
          ['trough-555.56ms', 555.56],
        ] as const) {
          for (const auraCount of [1, 2] as const) {
            let prevLumF = -1;
            let prevLum8 = -1;
            for (let pct = 0; pct <= 100; pct += 1) {
              const st = samples[pct]!;
              fillBulwarkAuraVisualTone(aura, pct > 0, pct / 100, auraMs);
              let bg = 0x333845;
              for (let layer = 0; layer < auraCount; layer += 1) {
                bg = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, bg));
              }
              const rgbF = blendFloat(st.color, st.alpha, bg);
              const rgb8 = blend8Bit(st.color, st.alpha, bg);
              expect(
                contrastRatioRgb(rgbF, unpackHex(bg)),
                `${v.label} float CR over #333845 + ${auraCount}x Bulwark ${auraLabel} @${pct}% >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              expect(
                contrastRatioRgb(rgb8, unpackHex(bg)),
                `${v.label} 8-bit CR over #333845 + ${auraCount}x Bulwark ${auraLabel} @${pct}% >= 3.05`,
              ).toBeGreaterThanOrEqual(3.05);
              const lf = rgbLum(rgbF);
              const l8 = rgbLum(rgb8);
              expect(lf, `${v.label} float monotonic over ${auraCount}x Bulwark ${auraLabel} @${pct}%`).toBeGreaterThanOrEqual(prevLumF - 1e-6);
              expect(l8, `${v.label} 8-bit monotonic over ${auraCount}x Bulwark ${auraLabel} @${pct}%`).toBeGreaterThanOrEqual(prevLum8 - 1e-6);
              prevLumF = lf;
              prevLum8 = l8;
            }
          }
        }
      }

      s.events.emit('shutdown');
    });

    it('emits 0 sparks under reducedMotion=true (and OS prefersReducedMotion=true) while rendering steady calm apex ring (0xd4a56a @ 0.78)', () => {
      for (const mode of ['in-game', 'os'] as const) {
        const { s } = createSceneHarness();
        if (mode === 'in-game') {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: true };
          s.prefersReducedMotion = false;
        } else {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
          s.prefersReducedMotion = true;
        }

        const sparkBrightSpy = vi.spyOn(s, 'acquireSparkBright');
        const blade = makeReturningBlade({ id: 5550, x: 270, y: 400, inRedline: true, bladePhase: 'outbound' });
        s.sim.projectiles = [blade];
        s.sim.tick = 330;
        s.syncRedlineProjectiles(true, true, false);
        blade.bladePhase = 'hover';
        s.sim.tick = 340;
        s.syncRedlineProjectiles(true, true, false);

        expect(activeSparks(s).length, `${mode} reducedMotion emits 0 sparks`).toBe(0);
        expect(sparkBrightSpy, `${mode} reducedMotion never calls acquireSparkBright`).not.toHaveBeenCalled();
        sparkBrightSpy.mockRestore();

        const rings = activeApexRings(s);
        expect(rings.length, `${mode} reducedMotion still spawns apex ring`).toBe(1);
        rings[0]!.elapsedMs = 0;

        s.sim.projectiles = [];
        s.fxGfx.clear();
        s.renderWorld(1);
        const rmFg = s.fxGfx.triangles.find((t) => t.color !== 0x0d1015 && t.alpha >= 0.65)!;
        expect(rmFg, `${mode} reducedMotion renders steady ring foreground`).toBeDefined();
        expect(rmFg.color, `${mode} reducedMotion forces steady 0xd4a56a`).toBe(0xd4a56a);
        expect(rmFg.alpha, `${mode} reducedMotion forces steady alpha 0.78`).toBeCloseTo(0.78, 5);

        s.events.emit('shutdown');
      }
    });

    it('strictly clips apex ring and sparks on all 4 highway edges (incl. defense line y=820) and bounds below-defense-line <= 906', () => {
      const { s } = createSceneHarness();
      const edgeCases: ReadonlyArray<{
        readonly label: string;
        readonly x: number;
        readonly y: number;
        readonly maxY: number;
      }> = [
        { label: 'left-rail', x: ROAD_LEFT + 3, y: 400, maxY: DEFENSE_LINE_Y },
        { label: 'right-rail', x: ROAD_RIGHT - 3, y: 400, maxY: DEFENSE_LINE_Y },
        { label: 'top-engage', x: 270, y: TOP_ENGAGE_Y + 3, maxY: DEFENSE_LINE_Y },
        { label: 'near-defense-line', x: 270, y: DEFENSE_LINE_Y - 6, maxY: DEFENSE_LINE_Y },
        { label: 'below-defense-line', x: 270, y: DEFENSE_LINE_Y + 8, maxY: 906 },
      ];

      for (let idx = 0; idx < edgeCases.length; idx += 1) {
        const ec = edgeCases[idx]!;
        clearRingsSparksAndCooldowns(s);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1, reducedMotion: false };
        const blade = makeReturningBlade({ id: 5600 + idx, x: ec.x, y: ec.y, inRedline: false, bladePhase: 'outbound' });
        s.sim.projectiles = [blade];
        s.sim.tick = 400 + idx * 2;
        s.syncRedlineProjectiles(false, true, false);
        blade.bladePhase = 'hover';
        s.sim.tick = 401 + idx * 2;
        s.syncRedlineProjectiles(false, true, false);
        s.sim.projectiles = [];

        const ring = activeApexRings(s)[0]!;
        expect(ring, `${ec.label}: apex ring spawned`).toBeDefined();
        expect(ring.clipToProjectileBounds).toBe(false);
        ring.elapsedMs = 60; // mid-expansion radius ~17px > edge clearance

        const sparks = activeSparks(s);
        expect(sparks.length, `${ec.label}: 3 sparks spawned`).toBe(3);
        expect(sparks.every((sp) => sp.clipToHighway === (ec.y < DEFENSE_LINE_Y))).toBe(true);

        // Baseline worldGfx triangle count before enabling ring + sparks
        ring.active = false;
        for (const sp of sparks) sp.active = false;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        const baseWorldCount = s.worldGfx.triangles.length;

        ring.active = true;
        for (const sp of sparks) sp.active = true;
        s.worldGfx.clear();
        s.worldGfx.nanCount = 0;
        s.fxGfx.clear();
        s.fxGfx.strokePathCalls = 0;
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);

        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);

        const pass1Tris = s.worldGfx.triangles.slice(baseWorldCount).filter((t) => t.color === 0x0d1015);
        const pass2Tris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015 || t.color === 0xfbbf24);
        const allClipped = [...pass1Tris, ...pass2Tris];
        expect(pass1Tris.length, `${ec.label}: Pass-1 dark backing emitted`).toBeGreaterThan(0);
        expect(pass2Tris.some((t) => t.color === 0xfbbf24), `${ec.label}: Pass-2 0xfbbf24 visible`).toBe(true);

        for (const t of allClipped) {
          for (const vx of [t.x0, t.x1, t.x2]) {
            expect(vx, `${ec.label} x >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 0.01);
            expect(vx, `${ec.label} x <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 0.01);
          }
          for (const vy of [t.y0, t.y1, t.y2]) {
            expect(vy, `${ec.label} y >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 0.01);
            expect(vy, `${ec.label} y <= ${ec.maxY}`).toBeLessThanOrEqual(ec.maxY + 0.01);
          }
        }
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 6. Real stepSim + updateVisualEffects(1000/60) + renderWorld(1) E2E
  // -------------------------------------------------------------------------
  describe('6. Real stepSim + updateVisualEffects + renderWorld E2E (long throw bright apex + bright catch, short throw M5-16A compatibility, sim hash parity)', () => {
    it.each([
      { label: 'cold long throw (aimY=380, dist=480)', inRedline: false, expectedColor: 0xfbbf24 },
      { label: 'redline long throw (aimY=380, dist=480)', inRedline: true, expectedColor: 0xfde047 },
    ])(
      '$label: muzzle lock expires naturally before apex -> bright=true apex ring + rendered fg triangles on fxGfx, 0 return ring, and bright=true M5-16A catch',
      ({ inRedline, expectedColor }) => {
        const { s } = createSceneHarness(inRedline ? 5621 : 5620);
        const targetX = TURRET_X;
        const targetY = 380; // dist = 860 - 380 = 480px (> 400px -> ~375ms flight > 340ms muzzle lock)
        s.aimX = targetX;
        s.aimY = targetY;
        s.sim.turret.aimAngle = -Math.PI / 2;
        if (inRedline) {
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.8;
          s.sim.turret.inRedlineZone = true;
        }

        const audioSpy = vi.spyOn(s.soundEngine, 'playBladeHoverOrReturn');
        let simTimeMs = 1000;
        s.pointerDownLeft = true;
        s.update(simTimeMs, FIXED_DT_MS);
        simTimeMs += FIXED_DT_MS;
        s.pointerDownLeft = false;

        expect(s.sim.projectiles.length).toBe(1);
        const bladeId = s.sim.projectiles[0]!.id;
        expect(s.sim.projectiles[0]!.bladePhase).toBe('outbound');

        let sawBrightApexRing = false;
        let sawApexRenderedTriangles = false;
        let sawApexSparks = false;
        let returnTransitionRings = -1;
        let returnTransitionSparks = -1;
        let sawBrightCatchRing = false;
        let prevPhase: BladePhase | undefined = 'outbound';

        for (let step = 0; step < 200; step += 1) {
          const hadBladeBefore = s.sim.projectiles.some((p) => p.id === bladeId);
          for (const r of s.impactRings) r.active = false;
          for (const p of s.particles) p.active = false;

          s.update(simTimeMs, FIXED_DT_MS);
          simTimeMs += FIXED_DT_MS;

          const liveBlade = s.sim.projectiles.find((p) => p.id === bladeId);
          if (liveBlade !== undefined) {
            if (prevPhase === 'outbound' && liveBlade.bladePhase === 'hover') {
              const apex = activeApexRings(s);
              expect(apex.length, 'outbound -> hover emits 1 apex ring').toBe(1);
              expect(apex[0]!.bright, 'long throw apex ring is naturally bright=true').toBe(true);
              expect(apex[0]!.color).toBe(expectedColor);
              sawBrightApexRing = true;

              const sp = activeSparks(s);
              expect(sp.length, 'outbound -> hover emits 3 sparks').toBe(3);
              expect(sp.every((p) => p.color === expectedColor && p.bright)).toBe(true);
              sawApexSparks = true;

              // Verify renderWorld(1) paints real foreground triangles on fxGfx at apex position
              const ax = apex[0]!.x;
              const ay = apex[0]!.y;
              s.fxGfx.clear();
              s.fxGfx.strokePathCalls = 0;
              s.fxGfx.nanCount = 0;
              s.renderWorld(1);
              expect(s.fxGfx.strokePathCalls).toBe(0);
              expect(s.fxGfx.nanCount).toBe(0);
              const apexFgTris = s.fxGfx.triangles.filter((t) => {
                if (t.color !== expectedColor) return false;
                const cx = (t.x0 + t.x1 + t.x2) / 3;
                const cy = (t.y0 + t.y1 + t.y2) / 3;
                return Math.hypot(cx - ax, cy - ay) <= 32;
              });
              expect(apexFgTris.length, 'renderWorld(1) paints actual foreground triangles for apex ring on fxGfx').toBeGreaterThanOrEqual(28);
              sawApexRenderedTriangles = true;
            } else if (prevPhase === 'hover' && liveBlade.bladePhase === 'return') {
              returnTransitionRings = s.impactRings.filter((r) => r.active).length;
              returnTransitionSparks = activeSparks(s).length;
            }
            prevPhase = liveBlade.bladePhase;
          } else if (hadBladeBefore) {
            const catches = activeCatchRings(s);
            expect(catches.length, 'blade catch emits 1 M5-16A catch ring').toBe(1);
            expect(catches[0]!.bright, 'M5-16A catch ring stays bright=true').toBe(true);
            sawBrightCatchRing = true;
            break;
          }
        }

        expect(sawBrightApexRing).toBe(true);
        expect(sawApexSparks).toBe(true);
        expect(sawApexRenderedTriangles).toBe(true);
        expect(returnTransitionRings, 'hover -> return emits 0 rings (preserves 340ms bright token)').toBe(0);
        expect(returnTransitionSparks, 'hover -> return emits 0 sparks (preserves 340ms bright token)').toBe(0);
        expect(sawBrightCatchRing).toBe(true);
        expect(audioSpy.mock.calls.map((c) => c[0])).toEqual(['hover', 'return']);

        s.events.emit('shutdown');
      },
    );

    it('short throw (aimDist=280): throttles outbound -> hover inside muzzle lock while keeping M5-16A fork-catch bright=true, and preserves 100% sim hash parity', () => {
      const seed = 5622;
      const { s } = createSceneHarness(seed);
      const pureSim = structuredClone(s.sim);
      const aimX = TURRET_X;
      const aimY = TURRET_Y - 280;
      s.aimX = aimX;
      s.aimY = aimY;
      s.sim.turret.aimAngle = -Math.PI / 2;

      let simTimeMs = 1000;
      let sawThrottledApex = false;
      let sawBrightCatch = false;
      let prevPhase: BladePhase | undefined;
      let bladeId = -1;

      for (let i = 0; i < 140; i += 1) {
        const holdFire = i === 0;
        const hadBladeBefore = bladeId >= 0 && s.sim.projectiles.some((p) => p.id === bladeId);
        for (const r of s.impactRings) r.active = false;
        for (const p of s.particles) p.active = false;

        s.pointerDownLeft = holdFire;
        s.update(simTimeMs, FIXED_DT_MS);
        simTimeMs += FIXED_DT_MS;
        stepSim(pureSim, { aimX, aimY, holdFire, throttleDelta: 0 });
        expect(hashSimState(s.sim)).toBe(hashSimState(pureSim));

        if (i === 0) {
          expect(s.sim.projectiles.length).toBe(1);
          bladeId = s.sim.projectiles[0]!.id;
          prevPhase = s.sim.projectiles[0]!.bladePhase;
          continue;
        }
        const liveBlade = s.sim.projectiles.find((p) => p.id === bladeId);
        if (liveBlade !== undefined) {
          if (prevPhase === 'outbound' && liveBlade.bladePhase === 'hover') {
            const apex = activeApexRings(s);
            expect(apex.length).toBe(1);
            expect(apex[0]!.bright, 'short throw outbound -> hover is throttled inside 340ms muzzle lock').toBe(false);
            sawThrottledApex = true;
          } else if (prevPhase === 'hover' && liveBlade.bladePhase === 'return') {
            expect(s.impactRings.filter((r) => r.active).length).toBe(0);
          }
          prevPhase = liveBlade.bladePhase;
        } else if (hadBladeBefore) {
          const catches = activeCatchRings(s);
          expect(catches.length).toBe(1);
          expect(catches[0]!.bright, 'short throw M5-16A catch MUST remain bright=true').toBe(true);
          sawBrightCatch = true;
          break;
        }
      }

      expect(sawThrottledApex).toBe(true);
      expect(sawBrightCatch).toBe(true);
      s.events.emit('shutdown');
    });
  });
});
