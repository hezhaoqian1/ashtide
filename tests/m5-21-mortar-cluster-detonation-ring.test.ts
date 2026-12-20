import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  createBulwarkAuraToneScratch,
  DEFAULT_ACCESSIBILITY,
  fillBulwarkAuraVisualTone,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  stepSim,
  TOP_ENGAGE_Y,
  TURRET_X,
  turretDefToSimSpec,
  type Asher,
  type MortarDetonateEvent,
  type SimEvent,
  type SimState,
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
  kind?: string;
  priority?: number;
  elapsedMs?: number;
  lifeMs?: number;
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
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  hitImpactRingBrightCooldownMs: number;
  hitImpactRingBrightBurstTick: number;
  hitImpactRingBrightBurstState: boolean;
  sparkBrightCooldownMs: number;
  sparkBrightBurstTick: number;
  sparkBrightBurstState: boolean;
  externalSceneBrightLockMs: number;
  muzzleFlashBrightCooldownMs: number;
  preStepProjectileCount: number;
  hadRedlineProjectileInFlight: boolean;
  aimX: number;
  aimY: number;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  ensureAsherByIdIndex: () => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
  acquireSparkBright: (tick: number) => boolean;
  considerCustomShake: (magnitudePx: number, angleRad: number, durationMs: number) => void;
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

function ringRadiusAt(ring: ImpactRingSlot, elapsedMs: number): number {
  const t = Math.max(0, Math.min(1, elapsedMs / Math.max(1, ring.lifeMs)));
  const easeOut = 1 - (1 - t) * (1 - t);
  return ring.startRadius + (ring.endRadius - ring.startRadius) * easeOut;
}

// ---------------------------------------------------------------------------
// Fixture Helpers
// ---------------------------------------------------------------------------

function makeMortarDetonate(overrides: Partial<MortarDetonateEvent> = {}): MortarDetonateEvent {
  return {
    type: 'mortar_detonate',
    tick: 50,
    x: 270,
    y: 400,
    radius: 67,
    damage: 90,
    burnDurationTicks: 105,
    hitCount: 0,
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
  s.muzzleFlashBrightCooldownMs = 0;
}

function saturateP3Particles(s: SceneAccess): void {
  // First poison slots with steam/expired state to prove real Particle fields (kind='spark', elapsedMs=0) are restored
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

function createSceneHarness(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.phase = 'combat';
  s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
  s.sim.turret.heat = 0;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.turret.fireCooldown = 0;
  s.sim.projectiles.length = 0;
  s.sim.ashers.length = 0;
  s.sim.burnZones.length = 0;
  s.preStepProjectileCount = 0;
  s.hadRedlineProjectileInFlight = false;
  s.aimX = 270;
  s.aimY = 760;
  s.ensureAsherByIdIndex();
  clearRingsSparksAndCooldowns(s);
  return { scene, s };
}

describe('M5-21: Cinderlob Mortar Large-Cluster Detonation Inner Gold Ring & Finite Coordinate Guard', () => {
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
  // 1. Sub-threshold hitCount (< 3 or non-finite): 100% bit-identical single outer ring
  // -------------------------------------------------------------------------
  describe('sub-threshold hitCount (< 3 / NaN / negative / Infinity) bit-identical single ring', () => {
    it('emits only the original 0xff6b2b outer ring (0 0xfde047 inner rings) for hitCount = 0, 1, 2, 2.9, NaN, -3, -Infinity, +Infinity', () => {
      const { s } = createSceneHarness();
      const nonClusterCounts = [
        0,
        1,
        2,
        2.9,
        Number.NaN,
        -3,
        Number.NEGATIVE_INFINITY,
        Number.POSITIVE_INFINITY,
      ];

      for (let i = 0; i < nonClusterCounts.length; i += 1) {
        const hc = nonClusterCounts[i]!;
        clearRingsSparksAndCooldowns(s);
        s.consumeSimEvents([
          makeMortarDetonate({
            tick: 10 + i,
            x: 264,
            y: 392,
            radius: 68,
            hitCount: hc,
          }),
        ]);
        const active = s.impactRings.filter((r) => r.active);
        expect(active.length, `hitCount=${hc} must emit exactly 1 outer ring`).toBe(1);
        const outer = active[0]!;
        expect(outer.x).toBe(264);
        expect(outer.y).toBe(392);
        expect(outer.color).toBe(0xff6b2b);
        expect(outer.startRadius).toBeCloseTo(Math.max(12, 68 * 0.22), 6);
        expect(outer.endRadius).toBeCloseTo(68, 6);
        expect(outer.lifeMs).toBe(280);
        expect(outer.alpha).toBeCloseTo(0.88, 6);
        expect(outer.bright).toBe(true);
        expect(
          s.impactRings.some((r) => r.active && r.color === 0xfde047),
          `hitCount=${hc} must emit 0 inner gold rings`,
        ).toBe(false);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 2. Large-cluster hitCount >= 3 (bright === true): dual concentric rings & zero-GC pool
  // -------------------------------------------------------------------------
  describe('large-cluster detonation (hitCount >= 3 & bright === true) dual concentric rings', () => {
    it('emits outer 0xff6b2b + inner 0xfde047 ring with exact bounded radii, strictly smaller inner radius over full life, and zero-GC pool reuse', () => {
      const { s } = createSceneHarness();
      const slotRefsBefore = s.impactRings.slice();
      expect(slotRefsBefore.length).toBe(24);

      const clusterCases: ReadonlyArray<{
        readonly label: string;
        readonly hitCount: number;
        readonly radius: number;
        readonly expectedBlastR: number;
      }> = [
        { label: 'hitCount=3 default cinderlob r=67', hitCount: 3, radius: 67, expectedBlastR: 67 },
        { label: 'hitCount=5 standard r=70', hitCount: 5, radius: 70, expectedBlastR: 70 },
        { label: 'hitCount=99 expanded r=105', hitCount: 99, radius: 105, expectedBlastR: 105 },
        { label: 'hitCount=1e308 small r=12 -> min blastR=24', hitCount: 1e308, radius: 12, expectedBlastR: 24 },
        { label: 'hitCount=MAX_VALUE NaN radius -> fallback blastR=70', hitCount: Number.MAX_VALUE, radius: Number.NaN, expectedBlastR: 70 },
      ];

      for (let i = 0; i < clusterCases.length; i += 1) {
        const cc = clusterCases[i]!;
        clearRingsSparksAndCooldowns(s);
        s.consumeSimEvents([
          makeMortarDetonate({
            tick: 30 + i,
            x: 272,
            y: 384,
            radius: cc.radius,
            hitCount: cc.hitCount,
          }),
        ]);

        const active = s.impactRings.filter((r) => r.active);
        expect(active.length, `${cc.label}: emits exactly 2 rings`).toBe(2);

        const outer = active.find((r) => r.color === 0xff6b2b)!;
        const inner = active.find((r) => r.color === 0xfde047)!;
        expect(outer, `${cc.label}: outer 0xff6b2b ring present`).toBeDefined();
        expect(inner, `${cc.label}: inner 0xfde047 ring present`).toBeDefined();

        const blastR = cc.expectedBlastR;
        expect(outer.x).toBe(272);
        expect(outer.y).toBe(384);
        expect(outer.startRadius).toBeCloseTo(Math.max(12, blastR * 0.22), 6);
        expect(outer.endRadius).toBeCloseTo(blastR, 6);
        expect(outer.lifeMs).toBe(280);
        expect(outer.alpha).toBeCloseTo(0.88, 6);
        expect(outer.bright).toBe(true);

        expect(inner.x).toBe(272);
        expect(inner.y).toBe(384);
        expect(inner.startRadius).toBeCloseTo(Math.max(8, blastR * 0.14), 6);
        expect(inner.endRadius).toBeCloseTo(Math.max(18, blastR * 0.62), 6);
        expect(inner.lifeMs).toBe(200);
        expect(inner.alpha).toBeCloseTo(0.84, 6);
        expect(inner.bright).toBe(true);
        expect(inner.highPriority).toBe(false);
        expect(inner.clipToProjectileBounds).toBe(false);
        expect(inner.renderColorHint ?? 0).toBe(0);

        // Inner radius remains strictly smaller than outer radius at start, end, and across [0..199ms]
        expect(inner.startRadius).toBeLessThan(outer.startRadius);
        expect(inner.endRadius).toBeLessThan(outer.endRadius);
        for (const tMs of [0, 40, 100, 150, 199]) {
          expect(
            ringRadiusAt(inner, tMs),
            `${cc.label} @ ${tMs}ms: innerR < outerR`,
          ).toBeLessThan(ringRadiusAt(outer, tMs));
        }
      }

      // Zero-GC pool reference invariance
      expect(s.impactRings.length).toBe(slotRefsBefore.length);
      for (let i = 0; i < slotRefsBefore.length; i += 1) {
        expect(s.impactRings[i]).toBe(slotRefsBefore[i]);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 3. 340ms Anti-Strobe Throttling (mortarRingBright === false) & Cooldown Recovery
  // -------------------------------------------------------------------------
  describe('WCAG 2.3.1 340ms anti-strobe throttling & cooldown recovery', () => {
    it('suppresses inner gold ring during 340ms throttle even when hitCount=6, keeps calm outer ring |ΔL| < 0.09 (1x & 2x), and restores dual rings after 340ms', () => {
      const { s } = createSceneHarness();

      // 1. Even with Flash-OFF, first large-cluster detonation unconditionally arms 340ms cooldown & spawns both bright=true rings
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const acquireSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
      s.consumeSimEvents([makeMortarDetonate({ tick: 100, hitCount: 4 })]);
      expect(acquireSpy).toHaveBeenCalledTimes(1);
      expect(acquireSpy).toHaveBeenCalledWith(100);
      acquireSpy.mockRestore();
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      const firstActive = s.impactRings.filter((r) => r.active);
      expect(firstActive.length).toBe(2);
      expect(firstActive.every((r) => r.bright === true)).toBe(true);

      // 2. Advance 160ms (< 340ms) with Flash-ON -> throttled mortar_detonate(hitCount=6) emits ONLY 1 calm bright=false outer ring, 0 inner rings
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.updateVisualEffects(160, 160, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);

      s.consumeSimEvents([makeMortarDetonate({ tick: 110, x: 270, y: 400, radius: 70, hitCount: 6 })]);
      for (const p of s.particles) p.active = false;

      const throttledActive = s.impactRings.filter((r) => r.active);
      expect(throttledActive.length, 'throttled hitCount=6 must emit strictly 1 ring').toBe(1);
      expect(throttledActive[0]!.color).toBe(0xff6b2b);
      expect(throttledActive[0]!.bright).toBe(false);
      expect(s.impactRings.some((r) => r.active && r.color === 0xfde047)).toBe(false);

      // Render throttled single ring and prove |ΔL| < 0.09 (1x & 2x stacked) across all 5 asphalt surfaces
      throttledActive[0]!.elapsedMs = 0;
      s.fxGfx.clear();
      s.fxGfx.strokePathCalls = 0;
      s.fxGfx.nanCount = 0;
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      expect(
        s.fxGfx.triangles.some(
          (t) => t.color === 0xfde047 || t.color === 0xfdba74 || t.color === 0xff6b2b,
        ),
        'throttled ring emits zero bright gold/orange triangles',
      ).toBe(false);

      const calmTris = s.fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      expect(calmTris.length).toBeGreaterThanOrEqual(14);
      expect(calmTris[0]!.alpha).toBeCloseTo(0.15, 4);
      for (const surf of SURFACES_5) {
        const dl1 = directDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        const dl2 = stacked2xDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        expect(dl1, `throttled 1x ΔL=${dl1.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
        expect(dl2, `throttled 2x ΔL=${dl2.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(0.09);
      }

      // 3. Advance another 200ms (total 360ms >= 340ms) -> cooldown recovers and hitCount=5 re-emits dual bright rings
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.updateVisualEffects(200, 200, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      s.consumeSimEvents([makeMortarDetonate({ tick: 125, x: 270, y: 400, radius: 67, hitCount: 5 })]);
      const recoveredActive = s.impactRings.filter((r) => r.active);
      expect(recoveredActive.length, 'after 340ms recovery, cluster detonation restores dual rings').toBe(2);
      expect(recoveredActive.some((r) => r.color === 0xff6b2b && r.bright)).toBe(true);
      expect(recoveredActive.some((r) => r.color === 0xfde047 && r.bright)).toBe(true);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Out-of-range & non-finite coordinate guard (0 ghost rings, 0 sparks, 0 cooldown lock)
  // -------------------------------------------------------------------------
  describe('finite & bounded coordinate guard (|x| <= 1e6, |y| <= 1e6)', () => {
    it('rejects NaN, +-Infinity, +-2e6, and +-1e308 with 0 ghost rings, 0 sparks, 0 340ms cooldown lock (empty & full-P3 pool), while keeping safe camera shake for hitCount > 0', () => {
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
        ['+1e6+1 boundary', 1e6 + 1, 400],
      ];

      // 4A. Empty particle pool: proves BOTH ring and spark paths skip cleanly (0 rings, 0 sparks, 0 cooldown lock)
      for (let i = 0; i < invalidCoords.length; i += 1) {
        const [label, bx, by] = invalidCoords[i]!;
        clearRingsSparksAndCooldowns(s);
        const ringBrightSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
        const sparkBrightSpy = vi.spyOn(s, 'acquireSparkBright');
        const shakeSpy = vi.spyOn(s, 'considerCustomShake');

        s.consumeSimEvents([
          makeMortarDetonate({ tick: 200 + i, x: bx, y: by, radius: 67, hitCount: 4 }),
        ]);

        expect(s.impactRings.filter((r) => r.active).length, `${label}: 0 ghost rings`).toBe(0);
        expect(s.particles.filter((p) => p.active).length, `${label}: 0 ghost sparks`).toBe(0);
        expect(s.hitImpactRingBrightCooldownMs, `${label}: 0 ring cooldown lock`).toBe(0);
        expect(s.sparkBrightCooldownMs, `${label}: 0 spark cooldown lock`).toBe(0);
        expect(ringBrightSpy, `${label}: acquireHitImpactRingBright not called`).not.toHaveBeenCalled();
        expect(sparkBrightSpy, `${label}: acquireSparkBright not called`).not.toHaveBeenCalled();
        // Safe camera shake still triggers when hitCount > 0 with finite bounded magnitude
        expect(shakeSpy, `${label}: safe camera shake preserved for hitCount=4`).toHaveBeenCalledTimes(1);
        const [magPx, angleRad, durMs] = shakeSpy.mock.calls[0]!;
        expect(Number.isFinite(magPx) && magPx > 0 && magPx < 5.0).toBe(true);
        expect(Number.isFinite(angleRad)).toBe(true);
        expect(Number.isFinite(durMs) && durMs > 0).toBe(true);

        ringBrightSpy.mockRestore();
        sparkBrightSpy.mockRestore();
        shakeSpy.mockRestore();

        // Render check: zero NaNs emitted
        s.fxGfx.clear();
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.nanCount, `${label}: 0 NaN draw calls`).toBe(0);
      }

      // Invalid coord with hitCount=0 preserves empty-road zero shake as well
      clearRingsSparksAndCooldowns(s);
      const zeroHitShakeSpy = vi.spyOn(s, 'considerCustomShake');
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 250, x: Number.NaN, y: 400, radius: 67, hitCount: 0 }),
      ]);
      expect(zeroHitShakeSpy).not.toHaveBeenCalled();
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);
      expect(s.particles.filter((p) => p.active).length).toBe(0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);
      zeroHitShakeSpy.mockRestore();

      // 4B. Full P3 particle pool baseline (non-vacuous proof that ring guard independently protects 340ms cooldown)
      clearRingsSparksAndCooldowns(s);
      saturateP3Particles(s);
      const p3SparkSpy = vi.spyOn(s, 'acquireSparkBright');
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 260, x: 2e6, y: 400, radius: 67, hitCount: 5 }),
        makeMortarDetonate({ tick: 260, x: -1e308, y: 400, radius: 67, hitCount: 5 }),
        makeMortarDetonate({ tick: 260, x: Number.NaN, y: Number.POSITIVE_INFINITY, radius: 67, hitCount: 5 }),
      ]);
      expect(s.impactRings.filter((r) => r.active).length, 'full P3 pool invalid coords: 0 ghost rings').toBe(0);
      expect(s.hitImpactRingBrightCooldownMs, 'full P3 pool invalid coords: 0 ring cooldown lock').toBe(0);
      expect(s.sparkBrightCooldownMs, 'full P3 pool invalid coords: 0 spark cooldown lock').toBe(0);
      expect(p3SparkSpy).not.toHaveBeenCalled();

      // Follow immediately with a valid cluster detonation under the SAME full P3 particle pool:
      // sparks are skipped (pool full), yet the mortar ring path itself MUST independently lock 340ms & emit dual bright rings!
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 261, x: 270, y: 400, radius: 67, hitCount: 4 }),
      ]);
      expect(p3SparkSpy, 'sparks cleanly skipped under full P3 pool').not.toHaveBeenCalled();
      expect(
        s.hitImpactRingBrightCooldownMs,
        'non-vacuous proof: valid mortar ring path independently locks 340ms cooldown under full P3 pool',
      ).toBe(340);
      const p3ValidRings = s.impactRings.filter((r) => r.active);
      expect(p3ValidRings.length).toBe(2);
      expect(p3ValidRings.some((r) => r.color === 0xff6b2b && r.bright)).toBe(true);
      expect(p3ValidRings.some((r) => r.color === 0xfde047 && r.bright)).toBe(true);
      p3SparkSpy.mockRestore();

      // 4C. Exact finite boundary |x| === 1e6 is permitted by `<= 1e6` guard
      clearRingsSparksAndCooldowns(s);
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 265, x: 1e6, y: -1e6, radius: 67, hitCount: 3 }),
      ]);
      expect(s.impactRings.filter((r) => r.active).length).toBe(2);
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 5. 101-step Flash Monotonicity, 0%->1% Step, WCAG 1.4.11 (>= 3.05:1 incl. 2x Bulwark),
  //    Pass-1 Before Pass-2, 4-Edge & Defense-Line Clipping, Hue Layering
  // -------------------------------------------------------------------------
  describe('101-step Flash monotonicity, WCAG >= 3.05:1 (incl. 2x peak Bulwark), 2-Pass order & 4-edge/defense-line clip', () => {
    it('passes 101-step Flash monotonicity (0 float/8-bit inversions), 0%->1% < 0.02 ΔL, WCAG >= 3.05:1 across 5 surfaces & 2x peak Bulwark, Pass-1 before Pass-2, and clear outer/inner hue layering', () => {
      const { s } = createSceneHarness();

      // 5A. Isolate inner 0xfde047 ring from a hitCount=4 detonation and sweep all 101 Flash steps (0%..100%)
      clearRingsSparksAndCooldowns(s);
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 300, x: 270, y: 400, radius: 67, hitCount: 4 }),
      ]);
      for (const p of s.particles) p.active = false;
      const outerRing = s.impactRings.find((r) => r.active && r.color === 0xff6b2b)!;
      const innerRing = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
      expect(outerRing).toBeDefined();
      expect(innerRing).toBeDefined();
      outerRing.elapsedMs = 0;
      innerRing.elapsedMs = 0;

      // Verify combined dual-ring render first: Pass-1 0x0d1015 strictly before Pass-2 across all 101 steps,
      // 0 strokePath, 0 NaN, and clear hue separation (0xfdba74 outer vs 0xfde047 inner) at Flash 100%.
      // Note: When fxGfx has no prior overlay, Pass-1 0x0d1015 renders on worldGfx (depth 10 < fxGfx depth 20);
      // when elevated (e.g. a prior fxGfx overlay), Pass-1 renders directly on fxGfx strictly before Pass-2.
      for (let pct = 0; pct <= 100; pct += 1) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
        };
        s.worldGfx.clear();
        s.worldGfx.strokePathCalls = 0;
        s.worldGfx.nanCount = 0;
        s.fxGfx.clear();
        s.fxGfx.strokePathCalls = 0;
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls, `dual@${pct}% 0 strokePath`).toBe(0);
        expect(s.worldGfx.nanCount, `dual@${pct}% worldGfx 0 NaN`).toBe(0);
        expect(s.fxGfx.nanCount, `dual@${pct}% fxGfx 0 NaN`).toBe(0);

        const ringDarkOnWorld = s.worldGfx.triangles.filter((tri) => {
          if (tri.color !== 0x0d1015) return false;
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          return Math.hypot(cx - 270, cy - 400) <= 35;
        });
        let seenForeground = false;
        let darkAfterBright = 0;
        let darkOnFx = 0;
        let fgCount = 0;
        for (const tri of s.fxGfx.triangles) {
          if (tri.color === 0x0d1015) {
            darkOnFx += 1;
            if (seenForeground) {
              darkAfterBright += 1;
            }
          } else if (tri.alpha >= 0.65) {
            seenForeground = true;
            fgCount += 1;
          }
        }
        expect(darkAfterBright, `dual@${pct}% Pass-1 0x0d1015 strictly before Pass-2`).toBe(0);
        // 2 concentric rings * 14 segments * 2 tris = 56 tris for Pass-1 dark backing & Pass-2 foreground
        expect(
          ringDarkOnWorld.length + darkOnFx,
          `dual@${pct}% emits Pass-1 0x0d1015 dark contour for both rings`,
        ).toBeGreaterThanOrEqual(56);
        expect(fgCount, `dual@${pct}% emits Pass-2 foreground for both rings`).toBeGreaterThanOrEqual(56);

        if (pct === 100) {
          const outerTris = s.fxGfx.triangles.filter((t) => t.color === 0xfdba74);
          const innerTris = s.fxGfx.triangles.filter((t) => t.color === 0xfde047);
          expect(outerTris.length, 'Flash 100% renders outer 0xfdba74 ring').toBeGreaterThanOrEqual(28);
          expect(innerTris.length, 'Flash 100% renders inner 0xfde047 ring').toBeGreaterThanOrEqual(28);
          const meanDist = (tris: readonly RecordedTriangle[]) =>
            tris.reduce(
              (acc, t) => acc + Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 400),
              0,
            ) / tris.length;
          expect(
            meanDist(innerTris),
            'Flash 100% inner 0xfde047 mean radius strictly inside outer 0xfdba74',
          ).toBeLessThan(meanDist(outerTris));
        }
      }

      // Also verify elevated same-layer (fxGfx-only) Pass-1 -> Pass-2 ordering when a prior fxGfx overlay exists
      // (a single active projectile elevates ringBackGfx onto fxGfx so both Pass-1 0x0d1015 and Pass-2 render on fxGfx)
      s.sim.projectiles = [
        {
          id: 777,
          x: 120,
          y: 200,
          prevX: 120,
          prevY: 220,
          vx: 0,
          vy: -400,
          radius: 4,
          damage: 20,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 2,
          maxLifeTicks: 120,
          delivery: 'rapid_stream',
          inRedline: false,
          inLaw3Hot: false,
        } as unknown as SimState['projectiles'][number],
      ];
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.fxGfx.clear();
      s.renderWorld(1);
      const elevatedRingTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 400) <= 35;
      });
      let elevSeenFg = false;
      let elevDarkAfterFg = 0;
      let elevDarkCount = 0;
      for (const tri of elevatedRingTris) {
        if (tri.color === 0x0d1015) {
          elevDarkCount += 1;
          if (elevSeenFg) elevDarkAfterFg += 1;
        } else if (tri.color === 0xfdba74 || tri.color === 0xfde047) {
          elevSeenFg = true;
        }
      }
      expect(elevDarkCount, 'elevated fxGfx Pass-1 emits dark backings for both rings').toBeGreaterThanOrEqual(56);
      expect(elevDarkAfterFg, 'elevated fxGfx Pass-1 0x0d1015 strictly precedes all Pass-2 dual rings').toBe(0);
      s.sim.projectiles = [];

      // Deactivate outer ring to sample exact inner 0xfde047 ring foreground across 0%..100%
      outerRing.active = false;
      const innerSamples: Array<{ readonly color: number; readonly alpha: number }> = [];
      for (let pct = 0; pct <= 100; pct += 1) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: pct > 0,
          flashIntensity: pct / 100,
        };
        s.fxGfx.clear();
        s.renderWorld(1);
        const fgSample = s.fxGfx.triangles.find((t) => t.color !== 0x0d1015 && t.alpha >= 0.65)!;
        expect(fgSample, `inner@${pct}% renders foreground`).toBeDefined();
        if (pct === 0) expect(fgSample.color).toBe(0xd4a56a);
        if (pct === 100) expect(fgSample.color).toBe(0xfde047);
        innerSamples.push({ color: fgSample.color, alpha: fgSample.alpha });
      }

      // 101-step strict monotonicity (0 float / 0 8-bit inversions), 0%->1% < 0.02 ΔL, WCAG >= 3.05:1 over all 5 asphalt tones
      for (const surf of SURFACES_5) {
        const bgRgb = unpackHex(surf.hex);
        let prevLumFloat = -1;
        let prevLum8 = -1;
        let lum0 = 0;
        let lum1 = 0;
        for (let pct = 0; pct <= 100; pct += 1) {
          const st = innerSamples[pct]!;
          const rgbF = blendFloat(st.color, st.alpha, surf.hex);
          const rgb8 = blend8Bit(st.color, st.alpha, surf.hex);
          const crF = contrastRatioRgb(rgbF, bgRgb);
          const cr8 = contrastRatioRgb(rgb8, bgRgb);
          expect(crF, `inner CR float @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(3.05);
          expect(cr8, `inner CR 8-bit @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(3.05);

          const lumF = rgbLum(rgbF);
          const lum8 = rgbLum(rgb8);
          expect(lumF, `inner float lum monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
            prevLumFloat - 1e-6,
          );
          expect(lum8, `inner 8-bit lum monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
            prevLum8 - 1e-6,
          );
          if (pct === 0) lum0 = lumF;
          if (pct === 1) lum1 = lumF;
          prevLumFloat = lumF;
          prevLum8 = lum8;
        }
        expect(lum1 - lum0, `inner 0%->1% smooth step < 0.02 ΔL over ${surf.label}`).toBeLessThan(
          0.02,
        );
      }

      // 5B. WCAG 1.4.11 >= 3.05:1 & 101-step Flash monotonicity over 1x & 2x Bulwark aura at BOTH peak (185.19ms) and trough (555.56ms) over #333845
      const aura = createBulwarkAuraToneScratch();
      for (const [auraLabel, auraMs] of [
        ['peak-185.19ms', 185.19],
        ['trough-555.56ms', 555.56],
      ] as const) {
        for (const auraCount of [1, 2] as const) {
          let prevLumF = -1;
          let prevLum8 = -1;
          for (let pct = 0; pct <= 100; pct += 1) {
            const flashOn = pct > 0;
            const flashVal = pct / 100;
            const st = innerSamples[pct]!;
            fillBulwarkAuraVisualTone(aura, flashOn, flashVal, auraMs);
            let bg = 0x333845;
            for (let layer = 0; layer < auraCount; layer += 1) {
              bg = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, bg));
            }
            const rgbF = blendFloat(st.color, st.alpha, bg);
            const rgb8 = blend8Bit(st.color, st.alpha, bg);
            const crFloat = contrastRatioRgb(rgbF, unpackHex(bg));
            const cr8 = contrastRatioRgb(rgb8, unpackHex(bg));
            expect(
              crFloat,
              `inner 0xfde047 float CR over #333845 + ${auraCount}x Bulwark ${auraLabel} @${pct}% >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              cr8,
              `inner 0xfde047 8-bit CR over #333845 + ${auraCount}x Bulwark ${auraLabel} @${pct}% >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            const lumF = rgbLum(rgbF);
            const lum8 = rgbLum(rgb8);
            expect(
              lumF,
              `inner float lum monotonic over ${auraCount}x Bulwark ${auraLabel} @${pct}%`,
            ).toBeGreaterThanOrEqual(prevLumF - 1e-6);
            expect(
              lum8,
              `inner 8-bit lum monotonic over ${auraCount}x Bulwark ${auraLabel} @${pct}%`,
            ).toBeGreaterThanOrEqual(prevLum8 - 1e-6);
            prevLumF = lumF;
            prevLum8 = lum8;
          }
        }
      }

      // 5C. reducedMotion=true forces combatTransientFi=0 -> steady 0xd4a56a @ 0.78 even with flashEnabled=true/1.0
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 1.0,
        reducedMotion: true,
      };
      s.fxGfx.clear();
      s.renderWorld(1);
      const rmFg = s.fxGfx.triangles.find((t) => t.color !== 0x0d1015 && t.alpha >= 0.65)!;
      expect(rmFg, 'reducedMotion=true renders steady inner ring foreground').toBeDefined();
      expect(rmFg.color, 'reducedMotion=true inner ring uses steady 0xd4a56a').toBe(0xd4a56a);
      expect(rmFg.alpha, 'reducedMotion=true inner ring uses steady alpha 0.78').toBeCloseTo(0.78, 5);

      s.events.emit('shutdown');
    });

    it('[Audit R41 M5-21-1/2] clamps extreme ev.radius <= 2048 (0 orphaned inner ring / 0 ghost slot leak) and never self-evicts primary outer ring when 23/24 highPriority slots are occupied', () => {
      const { s } = createSceneHarness();

      // M5-21-1A: off-road x=-6730 with ev.radius=50000 MUST clamp blastR <= 2048 so inner ring cannot draw orphaned arc in highway while outer drops
      clearRingsSparksAndCooldowns(s);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 601, x: -6730, y: 400, radius: 50000, hitCount: 4 }),
      ]);
      const clampedRings = s.impactRings.filter((r) => r.active);
      expect(clampedRings.length, 'clamped cluster spawns both paired rings').toBe(2);
      const clampedOuter = clampedRings.find((r) => r.color === 0xff6b2b)!;
      const clampedInner = clampedRings.find((r) => r.color === 0xfde047)!;
      expect(clampedOuter.endRadius, 'outer endRadius clamped <= 2048').toBeLessThanOrEqual(2048);
      expect(clampedInner.endRadius, 'inner endRadius clamped <= 2048 * 0.62').toBeLessThanOrEqual(
        2048 * 0.62 + 1e-6,
      );
      expect(clampedInner.endRadius).toBeLessThan(clampedOuter.endRadius);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(
        s.fxGfx.triangles.filter((t) => t.color === 0xfde047).length,
        'off-road x=-6730 clamped blast emits 0 orphaned 0xfde047 triangles inside highway',
      ).toBe(0);

      // M5-21-1B: extreme finite radii (15000, 1e7, 1e308) on-highway render BOTH outer & inner cleanly with endRadius <= 2048
      for (const bigRadius of [15000, 1e7, 1e308] as const) {
        clearRingsSparksAndCooldowns(s);
        s.consumeSimEvents([
          makeMortarDetonate({ tick: 602, x: 270, y: 400, radius: bigRadius, hitCount: 5 }),
        ]);
        const outer = s.impactRings.find((r) => r.active && r.color === 0xff6b2b)!;
        const inner = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
        expect(outer.endRadius, `radius=${bigRadius}: outer endRadius <= 2048`).toBeLessThanOrEqual(2048);
        expect(inner.endRadius, `radius=${bigRadius}: inner endRadius <= 2048`).toBeLessThanOrEqual(2048);
        expect(inner.startRadius).toBeLessThan(outer.startRadius);
        expect(inner.endRadius).toBeLessThan(outer.endRadius);
      }

      // M5-21-2: 23/24 highPriority slots occupied (only 1 free slot) -> primary 0xff6b2b MUST NOT be self-evicted by secondary 0xfde047
      clearRingsSparksAndCooldowns(s);
      expect(s.impactRings.length).toBe(24);
      for (let i = 0; i < 23; i += 1) {
        const slot = s.impactRings[i]!;
        slot.active = true;
        slot.highPriority = true;
        slot.bright = true;
        slot.color = 0x7dd3fc;
        slot.elapsedMs = 10;
        slot.lifeMs = 200;
        slot.startRadius = 6;
        slot.endRadius = 24;
      }
      s.impactRings[23]!.active = false;
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 603, x: 270, y: 400, radius: 70, hitCount: 4 }),
      ]);
      const outerAt23 = s.impactRings.filter((r) => r.active && r.color === 0xff6b2b);
      const innerAt23 = s.impactRings.filter((r) => r.active && r.color === 0xfde047);
      expect(outerAt23.length, '23/24 highPriority full: primary outer 0xff6b2b preserved').toBe(1);
      expect(innerAt23.length, '23/24 highPriority full: secondary inner 0xfde047 skipped to avoid self-eviction').toBe(0);

      // Contrast: 22/24 highPriority slots occupied (2 slots available) -> BOTH primary & inner coexist
      clearRingsSparksAndCooldowns(s);
      for (let i = 0; i < 22; i += 1) {
        const slot = s.impactRings[i]!;
        slot.active = true;
        slot.highPriority = true;
        slot.bright = true;
        slot.color = 0x7dd3fc;
        slot.elapsedMs = 10;
        slot.lifeMs = 200;
        slot.startRadius = 6;
        slot.endRadius = 24;
      }
      s.impactRings[22]!.active = false;
      s.impactRings[23]!.active = false;
      s.consumeSimEvents([
        makeMortarDetonate({ tick: 604, x: 270, y: 400, radius: 70, hitCount: 4 }),
      ]);
      expect(s.impactRings.filter((r) => r.active && r.color === 0xff6b2b).length).toBe(1);
      expect(s.impactRings.filter((r) => r.active && r.color === 0xfde047).length).toBe(1);

      s.events.emit('shutdown');
    });

    it('strictly clips dual cluster rings on all 4 highway edges (incl. defense line y=820) and bounds below-defense-line blasts <= 906', () => {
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

      for (const ec of edgeCases) {
        clearRingsSparksAndCooldowns(s);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.consumeSimEvents([
          makeMortarDetonate({ tick: 350, x: ec.x, y: ec.y, radius: 67, hitCount: 4 }),
        ]);
        for (const p of s.particles) p.active = false;

        const outer = s.impactRings.find((r) => r.active && r.color === 0xff6b2b)!;
        const inner = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
        expect(outer, `${ec.label}: outer ring spawned`).toBeDefined();
        expect(inner, `${ec.label}: inner ring spawned`).toBeDefined();
        expect(inner.clipToProjectileBounds).toBe(false);

        // Mid-expansion where radii exceed edge clearances (outer ~52px, inner ~33px)
        outer.elapsedMs = 110;
        inner.elapsedMs = 100;

        // Baseline worldGfx triangle count before enabling rings, or render with rings disabled first to isolate Pass-1 0x0d1015
        outer.active = false;
        inner.active = false;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        const baseWorldCount = s.worldGfx.triangles.length;

        outer.active = true;
        inner.active = true;
        s.worldGfx.clear();
        s.worldGfx.nanCount = 0;
        s.fxGfx.clear();
        s.fxGfx.strokePathCalls = 0;
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.worldGfx.nanCount).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);

        const pass1RingTris = s.worldGfx.triangles
          .slice(baseWorldCount)
          .filter((t) => t.color === 0x0d1015);
        const pass2RingTris = s.fxGfx.triangles.filter(
          (t) => t.color === 0x0d1015 || t.color === 0xfdba74 || t.color === 0xfde047,
        );
        const ringTris = [...pass1RingTris, ...pass2RingTris];
        expect(pass1RingTris.length, `${ec.label}: Pass-1 0x0d1015 backing tris emitted`).toBeGreaterThan(0);
        expect(ringTris.length, `${ec.label}: emits clipped ring triangles`).toBeGreaterThan(0);
        expect(
          pass2RingTris.some((t) => t.color === 0xfdba74),
          `${ec.label}: outer 0xfdba74 ring visible after clip`,
        ).toBe(true);
        expect(
          pass2RingTris.some((t) => t.color === 0xfde047),
          `${ec.label}: inner 0xfde047 ring visible after clip`,
        ).toBe(true);

        for (const t of ringTris) {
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
  // 6. Real stepSim end-to-end: cinderlob hitting 4-asher cluster emits dual rings
  //    (while hitting <= 2 ashers emits single outer ring only)
  // -------------------------------------------------------------------------
  describe('real stepSim end-to-end cinderlob cluster detonation', () => {
    function makeStationaryAsher(id: number, x: number, y: number): Asher {
      return {
        id,
        kind: 'ash-runner',
        archetype: 'fast',
        x,
        y,
        prevX: x,
        prevY: y,
        vx: 0,
        vy: 0,
        radius: 16,
        hp: 5000,
        maxHp: 5000,
        shield: 0,
        maxShield: 0,
        armor: 0,
        speed: 0,
        contactDamage: 1,
        threatWeight: 1,
        reward: 5,
        isBoss: false,
        hardness: 0.2,
        hitFlashTicks: 0,
        hitFlashMs: 0,
        spawnTick: 1,
        knockbackVelY: 0,
        burnTicks: 0,
        burnDps: 0,
        slowTicks: 0,
        slowFactor: 1,
      } as unknown as Asher;
    }

    it('emits dual concentric rings (0xff6b2b + 0xfde047) when real stepSim cinderlob shell detonates on a 4-asher cluster', () => {
      const { s } = createSceneHarness();
      clearRingsSparksAndCooldowns(s);
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.aimAngle = -Math.PI / 2;

      const targetX = TURRET_X;
      const targetY = 380;
      s.sim.ashers = [
        makeStationaryAsher(901, targetX - 18, targetY - 12),
        makeStationaryAsher(902, targetX + 18, targetY - 12),
        makeStationaryAsher(903, targetX - 18, targetY + 12),
        makeStationaryAsher(904, targetX + 18, targetY + 12),
      ];
      s.ensureAsherByIdIndex();

      let detEv: MortarDetonateEvent | undefined;
      for (let step = 0; step < 60; step += 1) {
        // Advance real 60Hz visual timers so launch muzzleFlash 340ms lock clears during the 500ms fuse flight
        s.updateVisualEffects(1000 / 60, 1000 / 60, 0);
        const evs = stepSim(s.sim, { aimX: targetX, aimY: targetY, holdFire: step === 0 });
        s.consumeSimEvents(evs);
        const found = evs.find(
          (e): e is MortarDetonateEvent => e.type === 'mortar_detonate',
        );
        if (found) {
          detEv = found;
          break;
        }
      }

      expect(detEv, 'real stepSim cinderlob emitted mortar_detonate').toBeDefined();
      expect(detEv!.hitCount, 'cinderlob blast hit all 4 clustered ashers').toBe(4);

      const blastR = Math.max(24, detEv!.radius);
      const outer = s.impactRings.find(
        (r) => r.active && r.color === 0xff6b2b && r.lifeMs === 280,
      );
      const inner = s.impactRings.find(
        (r) => r.active && r.color === 0xfde047 && r.lifeMs === 200,
      );
      expect(outer, 'stepSim 4-asher cluster spawned outer 0xff6b2b ring').toBeDefined();
      expect(inner, 'stepSim 4-asher cluster spawned inner 0xfde047 ring').toBeDefined();
      expect(outer!.bright).toBe(true);
      expect(inner!.bright).toBe(true);
      expect(inner!.startRadius).toBeCloseTo(Math.max(8, blastR * 0.14), 6);
      expect(inner!.endRadius).toBeCloseTo(Math.max(18, blastR * 0.62), 6);
      expect(inner!.alpha).toBeCloseTo(0.84, 6);
      expect(inner!.endRadius).toBeLessThan(outer!.endRadius);

      s.events.emit('shutdown');
    });

    it('emits only single outer 0xff6b2b ring (0 0xfde047 inner rings) when real stepSim cinderlob hits <= 2 ashers', () => {
      const { s } = createSceneHarness();
      clearRingsSparksAndCooldowns(s);
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.cinderlob);
      s.sim.turret.heat = 0;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      s.sim.turret.fireCooldown = 0;
      s.sim.turret.aimAngle = -Math.PI / 2;

      const targetX = TURRET_X;
      const targetY = 380;
      s.sim.ashers = [
        makeStationaryAsher(911, targetX - 16, targetY),
        makeStationaryAsher(912, targetX + 16, targetY),
      ];
      s.ensureAsherByIdIndex();

      let detEv: MortarDetonateEvent | undefined;
      for (let step = 0; step < 60; step += 1) {
        s.updateVisualEffects(1000 / 60, 1000 / 60, 0);
        const evs = stepSim(s.sim, { aimX: targetX, aimY: targetY, holdFire: step === 0 });
        s.consumeSimEvents(evs);
        const found = evs.find(
          (e): e is MortarDetonateEvent => e.type === 'mortar_detonate',
        );
        if (found) {
          detEv = found;
          break;
        }
      }

      expect(detEv, 'real stepSim cinderlob emitted mortar_detonate').toBeDefined();
      expect(detEv!.hitCount, 'cinderlob blast hit 2 ashers').toBe(2);

      const outer = s.impactRings.find(
        (r) => r.active && r.color === 0xff6b2b && r.lifeMs === 280,
      );
      const inner = s.impactRings.find(
        (r) => r.active && r.color === 0xfde047 && r.lifeMs === 200,
      );
      expect(outer, 'stepSim 2-asher hit spawned outer 0xff6b2b ring').toBeDefined();
      expect(inner, 'stepSim 2-asher hit must NOT spawn inner 0xfde047 ring').toBeUndefined();

      s.events.emit('shutdown');
    });
  });
});
