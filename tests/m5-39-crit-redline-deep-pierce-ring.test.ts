import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';

type TurretId = keyof typeof TURRET_BY_ID;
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
  type HitEvent,
  type Projectile,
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

const { MockSceneBase, StrictWebGLSpy } = vi.hoisted(() => {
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

  class WebGLGraphicsSpy {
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
      graphics: () => new WebGLGraphicsSpy(),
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

  return { MockSceneBase: BaseScene, StrictWebGLSpy: WebGLGraphicsSpy };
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

type SpyGfxInstance = InstanceType<typeof StrictWebGLSpy>;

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
  spawnSeq: number;
  renderColorHint?: number;
  clipToProjectileBounds?: boolean;
}

interface ParticleSlot {
  active: boolean;
}

interface SceneAccess {
  sim: SimState;
  worldGfx: SpyGfxInstance;
  fxGfx: SpyGfxInstance;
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
  preStepProjectileCount: number;
  preStepProjIndexDirty: boolean;
  preStepProjectiles: Array<Record<string, unknown>>;
  hadRedlineProjectileInFlight: boolean;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  capturePreStepAsherSnapshots: () => void;
  syncRedlineProjectiles: (
    redlineBoostNow: boolean,
    emitBladeAudio?: boolean,
    law3HotNow?: boolean,
  ) => void;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha: number) => void;
  ensureAsherByIdIndex: () => void;
  acquireHitImpactRingBright: (tick: number) => boolean;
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

interface RecoilTierSpec {
  readonly tier: 'light' | 'medium' | 'heavy';
  readonly turretId: TurretId;
  readonly critRadiusBonus: number;
  readonly critBaseStartR: number;
  readonly critBaseEndR: number;
  readonly critBaseLifeMs: number;
  readonly critBaseAlpha: number;
}

const RECOIL_TIER_SPECS: readonly RecoilTierSpec[] = [
  {
    tier: 'light',
    turretId: 'ashrain',
    critRadiusBonus: 0,
    critBaseStartR: 4,
    critBaseEndR: 18,
    critBaseLifeMs: 125,
    critBaseAlpha: 0.68,
  },
  {
    tier: 'medium',
    turretId: 'ashlance',
    critRadiusBonus: 2,
    critBaseStartR: 5,
    critBaseEndR: 22,
    critBaseLifeMs: 140,
    critBaseAlpha: 0.74,
  },
  {
    tier: 'heavy',
    turretId: 'ridgebreaker',
    critRadiusBonus: 4,
    critBaseStartR: 6,
    critBaseEndR: 27,
    critBaseLifeMs: 155,
    critBaseAlpha: 0.8,
  },
] as const;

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

type HitEventInput = Partial<HitEvent> & { readonly isDot?: boolean };

function makeHitEvent(overrides: HitEventInput = {}): HitEvent {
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
  } as HitEvent;
}

function clearRingsAndCooldowns(s: SceneAccess): void {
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
}

function createSceneHarness(turretId: TurretId = 'ashlance'): {
  scene: AshtideScene;
  s: SceneAccess;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.phase = 'combat';
  s.sim.tide = 10;
  s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[turretId]);
  s.sim.turret.heat = 10;
  s.sim.turret.inRedlineZone = false;
  s.sim.turret.overheated = false;
  s.sim.projectiles.length = 0;
  s.preStepProjectileCount = 0;
  s.hadRedlineProjectileInFlight = false;
  s.sim.ashers = [makeLivingAsher(101)];
  s.ensureAsherByIdIndex();
  clearRingsAndCooldowns(s);
  return { scene, s };
}

function fillImpactRingPoolRoutine(s: SceneAccess, bright = true): void {
  for (let i = 0; i < s.impactRings.length; i += 1) {
    const r = s.impactRings[i]!;
    r.active = true;
    r.x = 120 + (i % 6) * 40;
    r.y = 300 + Math.floor(i / 6) * 40;
    r.startRadius = 4;
    r.endRadius = 18;
    r.color = 0xf8fafc;
    r.alpha = 0.62;
    r.bright = bright;
    r.highPriority = false;
    r.elapsedMs = i * 2;
    r.lifeMs = 500;
    r.spawnSeq = i + 1;
    r.renderColorHint = 0;
    r.clipToProjectileBounds = false;
  }
}

describe('M5-39: Crit & Redline Deep-Pierce Impact Ring Escalation + Boss highPriority Preservation', () => {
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
  // 1. 100% Bit-Exact Baseline & Fail-Closed Guards
  // -------------------------------------------------------------------------
  describe('100% bit-exact baseline & fail-closed guards (piercedCount < 2, invalid types, isDot, secondary laws)', () => {
    it('preserves exact baseline (startR, endR, lifeMs, alpha, highPriority=false) on non-boss Redline & Crit rings for all sub-threshold/malformed piercedCount values across all 3 recoil tiers', () => {
      const { s } = createSceneHarness();

      // Confirm actual turret recoil tiers match expected specs
      for (const spec of RECOIL_TIER_SPECS) {
        expect(TURRET_BY_ID[spec.turretId].feel.recoilTier).toBe(spec.tier);
      }

      const failClosedInputs: ReadonlyArray<{ readonly label: string; readonly value: unknown }> = [
        { label: 'undefined', value: undefined },
        { label: '0', value: 0 },
        { label: '-0', value: -0 },
        { label: '1', value: 1 },
        { label: '1.9999', value: 1.9999 },
        { label: '-5', value: -5 },
        { label: 'NaN', value: Number.NaN },
        { label: '+Infinity', value: Number.POSITIVE_INFINITY },
        { label: '-Infinity', value: Number.NEGATIVE_INFINITY },
        { label: 'string "4"', value: '4' },
      ];

      let tick = 100;
      for (const spec of RECOIL_TIER_SPECS) {
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[spec.turretId]);

        for (const fc of failClosedInputs) {
          // A. Non-boss Crit (0xffe14d)
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({
              tick: tick++,
              isCrit: true,
              piercedCount: fc.value as number,
            }),
          ]);
          let active = s.impactRings.filter((r) => r.active);
          expect(active.length, `Crit ${spec.tier} (${fc.label}): 1 ring`).toBe(1);
          expect(active[0]!.color).toBe(0xffe14d);
          expect(active[0]!.startRadius).toBe(spec.critBaseStartR);
          expect(active[0]!.endRadius).toBe(spec.critBaseEndR);
          expect(active[0]!.lifeMs).toBe(spec.critBaseLifeMs);
          expect(active[0]!.alpha).toBe(spec.critBaseAlpha);
          expect(active[0]!.highPriority).toBe(false);

          // B. Non-boss Redline non-crit (0xff6b2b)
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({
              tick: tick++,
              isCrit: false,
              piercedCount: fc.value as number,
            }),
          ]);
          active = s.impactRings.filter((r) => r.active);
          expect(active.length, `Redline non-crit ${spec.tier} (${fc.label}): 1 ring`).toBe(1);
          expect(active[0]!.color).toBe(0xff6b2b);
          expect(active[0]!.startRadius).toBe(4);
          expect(active[0]!.endRadius).toBe(19);
          expect(active[0]!.lifeMs).toBe(150);
          expect(active[0]!.alpha).toBe(0.72);
          expect(active[0]!.highPriority).toBe(false);

          // C. Non-boss Redline crit (0xff6b2b + isCrit)
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({
              tick: tick++,
              isCrit: true,
              piercedCount: fc.value as number,
            }),
          ]);
          active = s.impactRings.filter((r) => r.active);
          expect(active.length, `Redline crit ${spec.tier} (${fc.label}): 1 ring`).toBe(1);
          expect(active[0]!.color).toBe(0xff6b2b);
          expect(active[0]!.startRadius).toBe(4);
          expect(active[0]!.endRadius).toBe(26 + spec.critRadiusBonus);
          expect(active[0]!.lifeMs).toBe(150);
          expect(active[0]!.alpha).toBe(0.72);
          expect(active[0]!.highPriority).toBe(false);
        }
      }

      s.events.emit('shutdown');
    });

    it('fails closed to deepPierceTier=0 (exact baseline) when isDot===true or isSecondaryLawExcluded even with piercedCount=5', () => {
      const { s } = createSceneHarness('ashlance'); // medium recoil: crit baseline (5, 22, 140, 0.74)

      // 1. isDot === true on Crit (piercedCount=5) -> exact baseline (5, 22, 140, 0.74)
      clearRingsAndCooldowns(s);
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([makeHitEvent({ tick: 201, isCrit: true, isDot: true, piercedCount: 5 })]);
      let active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xffe14d);
      expect(active[0]!.startRadius).toBe(5);
      expect(active[0]!.endRadius).toBe(22);
      expect(active[0]!.lifeMs).toBe(140);
      expect(active[0]!.alpha).toBe(0.74);

      // 2. isDot === true on Redline (piercedCount=5) -> exact baseline (4, 19, 150, 0.72)
      clearRingsAndCooldowns(s);
      s.sim.turret.inRedlineZone = true;
      s.consumeSimEvents([
        makeHitEvent({ tick: 202, isCrit: false, isDot: true, piercedCount: 5 }),
      ]);
      active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xff6b2b);
      expect(active[0]!.startRadius).toBe(4);
      expect(active[0]!.endRadius).toBe(19);
      expect(active[0]!.lifeMs).toBe(150);
      expect(active[0]!.alpha).toBe(0.72);
      s.sim.turret.inRedlineZone = false;

      // 3. isCounterSalvo === true (isSecondaryLawExcluded) on Crit (piercedCount=5) -> exact baseline
      clearRingsAndCooldowns(s);
      s.sim.turret.inRedlineZone = true; // also verifies secondary law disables Redline and keeps baseline Crit
      s.consumeSimEvents([
        makeHitEvent({ tick: 203, isCrit: true, isCounterSalvo: true, piercedCount: 5 }),
      ]);
      active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xffe14d);
      expect(active[0]!.startRadius).toBe(5);
      expect(active[0]!.endRadius).toBe(22);
      expect(active[0]!.lifeMs).toBe(140);
      expect(active[0]!.alpha).toBe(0.74);

      // 4. Secondary arc_chain (secondaryFlag === 1) on Crit (piercedCount=5) -> exact baseline
      clearRingsAndCooldowns(s);
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([
        makeHitEvent({ tick: 204, targetId: 101, x: 270, y: 420, isCrit: true, piercedCount: 5 }),
        {
          type: 'arc_chain',
          tick: 204,
          fromX: 220,
          fromY: 420,
          toX: 270,
          toY: 420,
          damage: 30,
          targetId: 101,
          viaPylon: false,
        } as SimEvent,
      ]);
      const critArcRings = s.impactRings.filter((r) => r.active && r.color === 0xffe14d);
      expect(critArcRings.length).toBe(1);
      expect(critArcRings[0]!.startRadius).toBe(5);
      expect(critArcRings[0]!.endRadius).toBe(22);
      expect(critArcRings[0]!.lifeMs).toBe(140);
      expect(critArcRings[0]!.alpha).toBe(0.74);

      // 5. Overheat blast hit (isOverheatBlastHit -> isSecondaryLawExcluded) on Crit (piercedCount=5) -> exact baseline
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([
        makeHitEvent({ tick: 205, targetId: 101, x: 270, y: 420, isCrit: true, piercedCount: 5 }),
        {
          type: 'overheat_blast',
          tick: 205,
          x: 270,
          y: 420,
          radius: 180,
          damage: 80,
          hitCount: 1,
        } as SimEvent,
      ]);
      const critOverheatRings = s.impactRings.filter((r) => r.active && r.color === 0xffe14d);
      expect(critOverheatRings.length).toBe(1);
      expect(critOverheatRings[0]!.startRadius).toBe(5);
      expect(critOverheatRings[0]!.endRadius).toBe(22);
      expect(critOverheatRings[0]!.lifeMs).toBe(140);
      expect(critOverheatRings[0]!.alpha).toBe(0.74);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 2. Monotonic Deep-Pierce Scaling across All 3 Recoil Tiers & All 6 Turrets
  // -------------------------------------------------------------------------
  describe('monotonic deep-pierce scaling (piercedCount = 2..5, 10, MAX_VALUE) across all 3 recoil tiers & all 6 turrets', () => {
    it('scales Crit (0xffe14d), Redline non-crit (0xff6b2b), and Redline crit (0xff6b2b) with exact geometry, fractional truncation, and tier-4 plateau', () => {
      const { s } = createSceneHarness();

      const pierceSamples: ReadonlyArray<{
        readonly piercedCount: number;
        readonly expectedTier: number;
      }> = [
        { piercedCount: 0, expectedTier: 0 },
        { piercedCount: 2, expectedTier: 1 },
        { piercedCount: 2.9, expectedTier: 1 },
        { piercedCount: 3, expectedTier: 2 },
        { piercedCount: 3.99, expectedTier: 2 },
        { piercedCount: 4, expectedTier: 3 },
        { piercedCount: 5, expectedTier: 4 },
        { piercedCount: 10, expectedTier: 4 },
        { piercedCount: Number.MAX_VALUE, expectedTier: 4 },
      ];

      let tick = 300;
      for (const spec of RECOIL_TIER_SPECS) {
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[spec.turretId]);

        let prevCritEndR = -1;
        let prevRedlineEndR = -1;
        let prevRedlineCritEndR = -1;

        for (const sample of pierceSamples) {
          const tier = sample.expectedTier;

          // --- Crit (0xffe14d) ---
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({ tick: tick++, isCrit: true, piercedCount: sample.piercedCount }),
          ]);
          const critActive = s.impactRings.filter((r) => r.active);
          expect(critActive.length, `Crit ${spec.tier} p=${sample.piercedCount}: 0 extra rings`).toBe(
            1,
          );
          const critRing = critActive[0]!;
          expect(critRing.color).toBe(0xffe14d);
          expect(critRing.startRadius).toBeCloseTo(spec.critBaseStartR + tier * 0.5, 9);
          expect(critRing.endRadius).toBeCloseTo(spec.critBaseEndR + tier * 2.5, 9);
          expect(critRing.lifeMs).toBe(spec.critBaseLifeMs + tier * 10);
          expect(critRing.alpha).toBeCloseTo(
            Math.min(0.86, spec.critBaseAlpha + tier * 0.02),
            9,
          );
          expect(critRing.highPriority).toBe(false);
          expect(critRing.renderColorHint ?? 0).toBe(0);
          expect(critRing.clipToProjectileBounds).toBe(false);
          expect(critRing.endRadius).toBeGreaterThanOrEqual(prevCritEndR);
          prevCritEndR = critRing.endRadius;

          // --- Redline non-crit (0xff6b2b) ---
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({ tick: tick++, isCrit: false, piercedCount: sample.piercedCount }),
          ]);
          const redActive = s.impactRings.filter((r) => r.active);
          expect(
            redActive.length,
            `Redline non-crit ${spec.tier} p=${sample.piercedCount}: 0 extra rings`,
          ).toBe(1);
          const redRing = redActive[0]!;
          expect(redRing.color).toBe(0xff6b2b);
          expect(redRing.startRadius).toBeCloseTo(4 + tier * 0.5, 9);
          expect(redRing.endRadius).toBeCloseTo(19 + tier * 2.5, 9);
          expect(redRing.lifeMs).toBe(150 + tier * 10);
          expect(redRing.alpha).toBeCloseTo(Math.min(0.84, 0.72 + tier * 0.03), 9);
          expect(redRing.highPriority).toBe(false);
          expect(redRing.endRadius).toBeGreaterThanOrEqual(prevRedlineEndR);
          prevRedlineEndR = redRing.endRadius;

          // --- Redline crit (0xff6b2b + isCrit) ---
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = true;
          s.sim.turret.overheated = false;
          s.consumeSimEvents([
            makeHitEvent({ tick: tick++, isCrit: true, piercedCount: sample.piercedCount }),
          ]);
          const redCritActive = s.impactRings.filter((r) => r.active);
          expect(
            redCritActive.length,
            `Redline crit ${spec.tier} p=${sample.piercedCount}: 0 extra rings`,
          ).toBe(1);
          const redCritRing = redCritActive[0]!;
          expect(redCritRing.color).toBe(0xff6b2b);
          expect(redCritRing.startRadius).toBeCloseTo(4 + tier * 0.5, 9);
          expect(redCritRing.endRadius).toBeCloseTo(
            26 + spec.critRadiusBonus + tier * 2.5,
            9,
          );
          expect(redCritRing.lifeMs).toBe(150 + tier * 10);
          expect(redCritRing.alpha).toBeCloseTo(Math.min(0.84, 0.72 + tier * 0.03), 9);
          expect(redCritRing.highPriority).toBe(false);
          expect(redCritRing.endRadius).toBeGreaterThanOrEqual(prevRedlineCritEndR);
          prevRedlineCritEndR = redCritRing.endRadius;
        }

        // Verify strict 5 === 10 === Number.MAX_VALUE plateau explicitly
        const captureCritTuple = (p: number) => {
          clearRingsAndCooldowns(s);
          s.sim.turret.inRedlineZone = false;
          s.consumeSimEvents([makeHitEvent({ tick: tick++, isCrit: true, piercedCount: p })]);
          const r = s.impactRings.find((slot) => slot.active)!;
          return [r.startRadius, r.endRadius, r.lifeMs, r.alpha] as const;
        };
        const t5 = captureCritTuple(5);
        expect(captureCritTuple(10)).toEqual(t5);
        expect(captureCritTuple(Number.MAX_VALUE)).toEqual(t5);
        expect(captureCritTuple(2.9)).toEqual(captureCritTuple(2));
      }

      // Verify remaining 3 turrets (tidereel, mawbore, cinderlob) also escalate strictly by recoil tier
      const otherTurrets: ReadonlyArray<{
        readonly id: TurretId;
        readonly expectedEndRAtTier4: number;
      }> = [
        { id: 'tidereel', expectedEndRAtTier4: 22 + 10 }, // medium
        { id: 'mawbore', expectedEndRAtTier4: 27 + 10 }, // heavy
        { id: 'cinderlob', expectedEndRAtTier4: 22 + 10 }, // medium
      ];
      for (const ot of otherTurrets) {
        clearRingsAndCooldowns(s);
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID[ot.id]);
        s.sim.turret.inRedlineZone = false;
        s.consumeSimEvents([makeHitEvent({ tick: tick++, isCrit: true, piercedCount: 5 })]);
        const ring = s.impactRings.find((r) => r.active)!;
        expect(ring.color, `${ot.id} Crit ring`).toBe(0xffe14d);
        expect(ring.endRadius, `${ot.id} tier-4 endRadius`).toBeCloseTo(ot.expectedEndRAtTier4, 9);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 3. Boss highPriority Preservation Under Pool Saturation & Same-Tick Kill
  // -------------------------------------------------------------------------
  describe('Boss highPriority preservation under pool saturation (alive Boss, same-tick killing Boss, preStep snapshot)', () => {
    it('spawns Boss Crit (0xffe14d) and Boss Redline (0xff6b2b) with highPriority=true under full 24-slot pool and protects them from eviction by subsequent non-boss trash rings', () => {
      const { s } = createSceneHarness('ridgebreaker');
      const slotRefsBefore = s.impactRings.slice();
      expect(slotRefsBefore.length).toBe(24);

      const boss = makeLivingAsher(404, {
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        radius: 36,
        x: 270,
        y: 300,
      });
      const trash = makeLivingAsher(101, { x: 200, y: 460, isBoss: false });

      // A. Alive Boss Crit (piercedCount=4) under full 24-slot routine saturation
      s.sim.ashers = [boss, trash];
      s.ensureAsherByIdIndex();
      clearRingsAndCooldowns(s);
      fillImpactRingPoolRoutine(s, true);
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([
        makeHitEvent({ tick: 400, targetId: 404, x: 270, y: 300, isCrit: true, piercedCount: 4 }),
      ]);
      const bossCritRing = s.impactRings.find(
        (r) => r.active && r.color === 0xffe14d && r.x === 270 && r.y === 300,
      );
      expect(bossCritRing, 'alive Boss Crit ring spawned by evicting a routine slot').toBeDefined();
      expect(bossCritRing!.highPriority).toBe(true);
      expect(bossCritRing!.endRadius).toBeCloseTo(27 + 3 * 2.5, 9);

      // B. Alive Boss Redline (piercedCount=4, non-Law3 tide=10) under full 24-slot routine saturation
      s.sim.turret.inRedlineZone = true;
      s.consumeSimEvents([
        makeHitEvent({ tick: 401, targetId: 404, x: 275, y: 305, isCrit: false, piercedCount: 4 }),
      ]);
      const bossRedlineRing = s.impactRings.find(
        (r) => r.active && r.color === 0xff6b2b && r.x === 275 && r.y === 305,
      );
      expect(bossRedlineRing, 'alive Boss Redline ring spawned by evicting a routine slot').toBeDefined();
      expect(bossRedlineRing!.highPriority).toBe(true);
      expect(bossRedlineRing!.endRadius).toBeCloseTo(19 + 3 * 2.5, 9);

      // Flood 30 non-boss trash rings (non-boss Crit + Redline) across ticks -> Boss Crit & Redline MUST survive!
      for (let k = 0; k < 30; k += 1) {
        s.hitImpactRingBrightCooldownMs = 0;
        s.sim.turret.inRedlineZone = k % 2 === 0;
        s.consumeSimEvents([
          makeHitEvent({
            tick: 410 + k,
            targetId: 101,
            x: 150 + (k % 5) * 20,
            y: 460,
            isCrit: k % 2 === 1,
            piercedCount: 0,
          }),
        ]);
      }
      expect(
        s.impactRings.includes(bossCritRing!) &&
          bossCritRing!.active &&
          bossCritRing!.color === 0xffe14d &&
          bossCritRing!.highPriority === true,
        'Boss Crit ring MUST NEVER be evicted by 30 non-boss trash rings',
      ).toBe(true);
      expect(
        s.impactRings.includes(bossRedlineRing!) &&
          bossRedlineRing!.active &&
          bossRedlineRing!.color === 0xff6b2b &&
          bossRedlineRing!.highPriority === true,
        'Boss Redline ring MUST NEVER be evicted by 30 non-boss trash rings',
      ).toBe(true);

      // C. Same-tick KILLED Boss Crit (Boss already removed from sim.ashers; kill event in same batch)
      clearRingsAndCooldowns(s);
      fillImpactRingPoolRoutine(s, true);
      s.sim.ashers = [trash];
      s.ensureAsherByIdIndex();
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([
        makeHitEvent({ tick: 460, targetId: 505, x: 270, y: 290, isCrit: true, piercedCount: 3 }),
        {
          type: 'kill',
          tick: 460,
          targetId: 505,
          x: 270,
          y: 290,
          radius: 36,
          kind: 'tidebringer-ashencrown',
          isBoss: true,
          overkillDamage: 20,
          angle: -Math.PI / 2,
          isCrit: true,
        } as SimEvent,
      ]);
      const killedBossCritRing = s.impactRings.find(
        (r) => r.active && r.color === 0xffe14d && r.x === 270 && r.y === 290,
      );
      expect(killedBossCritRing, 'same-tick killed Boss Crit ring spawns').toBeDefined();
      expect(killedBossCritRing!.highPriority, 'same-tick killed Boss Crit keeps highPriority=true').toBe(
        true,
      );
      expect(killedBossCritRing!.endRadius).toBeCloseTo(27 + 2 * 2.5, 9);

      // D. Same-tick KILLED Boss Redline (Boss already removed from sim.ashers; kill event in same batch)
      clearRingsAndCooldowns(s);
      fillImpactRingPoolRoutine(s, true);
      s.sim.ashers = [trash];
      s.ensureAsherByIdIndex();
      s.sim.turret.inRedlineZone = true;
      s.consumeSimEvents([
        makeHitEvent({ tick: 470, targetId: 506, x: 268, y: 288, isCrit: true, piercedCount: 5 }),
        {
          type: 'kill',
          tick: 470,
          targetId: 506,
          x: 268,
          y: 288,
          radius: 36,
          kind: 'tidebringer-ashencrown',
          isBoss: true,
          overkillDamage: 35,
          angle: -Math.PI / 2,
          isCrit: true,
        } as SimEvent,
      ]);
      const killedBossRedlineRing = s.impactRings.find(
        (r) => r.active && r.color === 0xff6b2b && r.x === 268 && r.y === 288,
      );
      expect(killedBossRedlineRing, 'same-tick killed Boss Redline ring spawns').toBeDefined();
      expect(
        killedBossRedlineRing!.highPriority,
        'same-tick killed Boss Redline keeps highPriority=true',
      ).toBe(true);
      expect(killedBossRedlineRing!.endRadius).toBeCloseTo(30 + 4 * 2.5, 9);

      // E. Boss removed from sim.ashers without kill event in batch, preserved via preStepAsherById snapshot
      clearRingsAndCooldowns(s);
      fillImpactRingPoolRoutine(s, true);
      s.sim.ashers = [makeLivingAsher(607, { isBoss: true, x: 260, y: 270, radius: 36 }), trash];
      s.ensureAsherByIdIndex();
      s.capturePreStepAsherSnapshots();
      s.sim.ashers = [trash];
      s.ensureAsherByIdIndex();
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([
        makeHitEvent({ tick: 480, targetId: 607, x: 260, y: 270, isCrit: true, piercedCount: 2 }),
      ]);
      const snapBossCritRing = s.impactRings.find(
        (r) => r.active && r.color === 0xffe14d && r.x === 260 && r.y === 270,
      );
      expect(snapBossCritRing, 'preStepAsherById fallback spawns Boss Crit ring').toBeDefined();
      expect(snapBossCritRing!.highPriority).toBe(true);

      // F. Throttled (!bright) 2-slot saturation: Boss Crit & Boss Redline evict routine throttled slots
      //    and subsequent non-boss throttled trash rings CANNOT evict the 2 Boss throttled rings!
      clearRingsAndCooldowns(s);
      s.sim.ashers = [boss, trash];
      s.ensureAsherByIdIndex();
      s.hitImpactRingBrightCooldownMs = 200; // force throttled (!bright)
      s.sim.turret.inRedlineZone = false;
      // Spawn 2 routine throttled rings first
      s.consumeSimEvents([
        makeHitEvent({ tick: 490, targetId: 101, x: 180, y: 450, isCrit: true }),
      ]);
      s.consumeSimEvents([
        makeHitEvent({ tick: 491, targetId: 101, x: 200, y: 450, isCrit: true }),
      ]);
      expect(s.impactRings.filter((r) => r.active && !r.bright && !r.highPriority).length).toBe(2);

      // Now Boss Crit + Boss Redline (throttled) evict both routine throttled slots
      s.consumeSimEvents([
        makeHitEvent({ tick: 492, targetId: 404, x: 270, y: 300, isCrit: true, piercedCount: 4 }),
      ]);
      s.sim.turret.inRedlineZone = true;
      s.consumeSimEvents([
        makeHitEvent({ tick: 493, targetId: 404, x: 274, y: 304, isCrit: false, piercedCount: 4 }),
      ]);
      const bossThrottled = s.impactRings.filter((r) => r.active && !r.bright && r.highPriority);
      expect(bossThrottled.length).toBe(2);

      // Subsequent non-boss throttled trash rings MUST be dropped and NOT evict either Boss ring
      s.consumeSimEvents([
        makeHitEvent({ tick: 494, targetId: 101, x: 210, y: 450, isCrit: false }),
      ]);
      s.sim.turret.inRedlineZone = false;
      s.consumeSimEvents([
        makeHitEvent({ tick: 495, targetId: 101, x: 220, y: 450, isCrit: true }),
      ]);
      const bossThrottledAfter = s.impactRings.filter(
        (r) => r.active && !r.bright && r.highPriority,
      );
      expect(bossThrottledAfter.length).toBe(2);
      expect(bossThrottledAfter.some((r) => r.color === 0xffe14d)).toBe(true);
      expect(bossThrottledAfter.some((r) => r.color === 0xff6b2b)).toBe(true);

      // Zero-GC pool reference invariance
      expect(s.impactRings.length).toBe(slotRefsBefore.length);
      for (let i = 0; i < slotRefsBefore.length; i += 1) {
        expect(s.impactRings[i]).toBe(slotRefsBefore[i]);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 4. WCAG 2.3.1 340ms Strobe Gate, 101-Step Flash Monotonicity & WCAG 1.4.11
  // -------------------------------------------------------------------------
  describe('WCAG 2.3.1 340ms strobe gate, 101-step Flash monotonicity & WCAG 1.4.11 >= 3.05:1 (float & 8-bit) on escalated tier-4 rings', () => {
    it('enforces 340ms strobe gate, throttled |ΔL| < 0.09, 2-Pass backing order, 0 strokePath, 101-step monotonicity, WCAG >= 3.05:1 (5 asphalt + 2x Bulwark), and defense-line clipping', () => {
      const { s } = createSceneHarness('ridgebreaker');
      const aura = createBulwarkAuraToneScratch();
      const packRgb = (rgb: RgbTuple) =>
        ((Math.round(rgb[0]) & 0xff) << 16) |
        ((Math.round(rgb[1]) & 0xff) << 8) |
        (Math.round(rgb[2]) & 0xff);

      const tier4Cases: ReadonlyArray<{
        readonly label: string;
        readonly isRedline: boolean;
        readonly isCrit: boolean;
        readonly storedColor: number;
        readonly rendered100Color: number;
        readonly expectedEndR: number;
      }> = [
        {
          label: 'tier4-Redline(0xff6b2b)',
          isRedline: true,
          isCrit: true,
          storedColor: 0xff6b2b,
          rendered100Color: 0xfdba74,
          expectedEndR: 40,
        },
        {
          label: 'tier4-Crit(0xffe14d)',
          isRedline: false,
          isCrit: true,
          storedColor: 0xffe14d,
          rendered100Color: 0xfde047,
          expectedEndR: 37,
        },
      ];

      for (let ci = 0; ci < tier4Cases.length; ci += 1) {
        const tc = tier4Cases[ci]!;

        // 1. Unconditional 340ms bright gate invocation even when flashEnabled=false
        clearRingsAndCooldowns(s);
        s.sim.turret.inRedlineZone = tc.isRedline;
        s.sim.turret.overheated = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
        const acquireSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
        s.consumeSimEvents([
          makeHitEvent({ tick: 600 + ci * 20, isCrit: tc.isCrit, piercedCount: 5 }),
        ]);
        expect(acquireSpy).toHaveBeenCalledTimes(1);
        acquireSpy.mockRestore();
        expect(s.hitImpactRingBrightCooldownMs).toBe(340);
        const firstRing = s.impactRings.find((r) => r.active && r.color === tc.storedColor)!;
        expect(firstRing).toBeDefined();
        expect(firstRing.bright).toBe(true);
        expect(firstRing.endRadius).toBeCloseTo(tc.expectedEndR, 9);

        // 2. Throttled hit after 160ms (< 340ms) -> bright=false, calm 0xd4a56a @ 0.15, |ΔL| < 0.09 (1x & 2x)
        for (const r of s.impactRings) r.active = false;
        for (const p of s.particles) p.active = false;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.updateVisualEffects(160, 160, 0);
        expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);

        s.consumeSimEvents([
          makeHitEvent({ tick: 605 + ci * 20, isCrit: tc.isCrit, piercedCount: 5 }),
        ]);
        for (const p of s.particles) p.active = false;
        const throttledRing = s.impactRings.find((r) => r.active && r.color === tc.storedColor)!;
        expect(throttledRing).toBeDefined();
        expect(throttledRing.bright).toBe(false);
        throttledRing.elapsedMs = 0;

        s.fxGfx.clear();
        s.fxGfx.strokePathCalls = 0;
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.nanCount).toBe(0);
        const calmTris = s.fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
        expect(calmTris.length).toBeGreaterThanOrEqual(14);
        expect(s.fxGfx.triangles.some((t) => t.color === tc.rendered100Color)).toBe(false);
        expect(calmTris[0]!.alpha).toBeCloseTo(0.15, 4);
        for (const surf of SURFACES_5) {
          expect(directDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex)).toBeLessThan(
            0.09,
          );
          expect(stacked2xDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex)).toBeLessThan(
            0.09,
          );
        }

        // 3. After another 200ms (total 360ms >= 340ms) -> bright=true recovers
        for (const r of s.impactRings) r.active = false;
        for (const p of s.particles) p.active = false;
        s.updateVisualEffects(200, 200, 0);
        expect(s.hitImpactRingBrightCooldownMs).toBe(0);

        s.consumeSimEvents([
          makeHitEvent({ tick: 610 + ci * 20, isCrit: tc.isCrit, piercedCount: 5 }),
        ]);
        for (const p of s.particles) p.active = false;
        const brightRing = s.impactRings.find((r) => r.active && r.color === tc.storedColor)!;
        expect(brightRing).toBeDefined();
        expect(brightRing.bright).toBe(true);
        brightRing.elapsedMs = 0;

        // 4. 101-step Flash (0%..100%) via AshtideScene.renderWorld(1):
        //    Pass-1 dark backing strictly before Pass-2 fg, 0 strokePath, 0 NaN, monotonic float & 8-bit, WCAG >= 3.05:1
        const sampledSteps: Array<{ readonly color: number; readonly alpha: number }> = [];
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
          expect(s.worldGfx.strokePathCalls, `${tc.label}@${pct}% worldGfx 0 strokePath`).toBe(0);
          expect(s.worldGfx.nanCount, `${tc.label}@${pct}% worldGfx 0 NaN`).toBe(0);
          expect(s.fxGfx.strokePathCalls, `${tc.label}@${pct}% fxGfx 0 strokePath`).toBe(0);
          expect(s.fxGfx.nanCount, `${tc.label}@${pct}% fxGfx 0 NaN`).toBe(0);

          // Composite GPU draw order: worldGfx (depth 10) strictly precedes fxGfx (depth 20).
          // Pass-1 dark backing (0x0d1015) lives at end of worldGfx or on fxGfx before Pass-2 foreground on fxGfx.
          let seenFg = false;
          let darkCount = 0;
          let darkAfterBright = 0;
          let fgSample: RecordedTriangle | undefined;
          let fgCount = 0;
          const orderedLayers = [s.worldGfx.triangles, s.fxGfx.triangles] as const;
          for (let li = 0; li < orderedLayers.length; li += 1) {
            const layerTris = orderedLayers[li]!;
            for (const tri of layerTris) {
              const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
              const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
              // Isolate impact-ring triangles centered at (270, 420) from distant road/turret overlays
              if (Math.abs(cx - 270) > 64 || Math.abs(cy - 420) > 64) {
                continue;
              }
              if (tri.color === 0x0d1015) {
                darkCount += 1;
                if (seenFg) {
                  darkAfterBright += 1;
                }
              } else if (li === 1 && tri.alpha >= 0.65) {
                seenFg = true;
                fgCount += 1;
                if (fgSample === undefined) {
                  fgSample = tri;
                }
              }
            }
          }
          expect(darkCount, `${tc.label}@${pct}% Pass-1 dark backing emitted`).toBeGreaterThanOrEqual(
            28,
          );
          expect(darkAfterBright, `${tc.label}@${pct}% Pass-1 backing strictly before Pass-2 fg`).toBe(
            0,
          );
          expect(fgCount, `${tc.label}@${pct}% renders full 14-seg ring`).toBeGreaterThanOrEqual(
            28,
          );
          expect(fgSample).toBeDefined();
          if (pct === 0) {
            expect(fgSample!.color).toBe(0xd4a56a);
          } else if (pct === 100) {
            expect(fgSample!.color).toBe(tc.rendered100Color);
          }
          sampledSteps.push({ color: fgSample!.color, alpha: fgSample!.alpha });
        }

        for (const surf of SURFACES_5) {
          const bgRgb = unpackHex(surf.hex);
          let prevLumF = -1;
          let prevLum8 = -1;
          let lum0 = 0;
          let lum1 = 0;
          for (let pct = 0; pct <= 100; pct += 1) {
            const st = sampledSteps[pct]!;
            const rgbF = blendFloat(st.color, st.alpha, surf.hex);
            const rgb8 = blend8Bit(st.color, st.alpha, surf.hex);
            expect(
              contrastRatioRgb(rgbF, bgRgb),
              `${tc.label} float CR @${pct}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              contrastRatioRgb(rgb8, bgRgb),
              `${tc.label} 8-bit CR @${pct}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(3.05);
            const lumF = rgbLum(rgbF);
            const lum8 = rgbLum(rgb8);
            expect(
              lumF,
              `${tc.label} float lum monotonic @${pct}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevLumF - 1e-6);
            expect(
              lum8,
              `${tc.label} 8-bit lum monotonic @${pct}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevLum8 - 1e-6);
            if (pct === 0) lum0 = lumF;
            if (pct === 1) lum1 = lumF;
            prevLumF = lumF;
            prevLum8 = lum8;
          }
          expect(lum1 - lum0, `${tc.label} smooth 0%->1% step over ${surf.label}`).toBeLessThan(
            0.02,
          );
        }

        // 2x peak Bulwark aura WCAG >= 3.05:1 at Flash 0% and 100%
        for (const pct of [0, 100] as const) {
          const st = sampledSteps[pct]!;
          fillBulwarkAuraVisualTone(aura, pct > 0, pct / 100, 185.19);
          const bg1 = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, 0x333845));
          const bg2 = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, bg1));
          const cr = contrastRatioRgb(blendFloat(st.color, st.alpha, bg2), unpackHex(bg2));
          expect(
            cr,
            `${tc.label}@${pct}% CR over #333845 + 2x peak Bulwark >= 3.05`,
          ).toBeGreaterThanOrEqual(3.05);
        }

        // 5. Defense-line clipping + highway edges on expanded tier-4 radius (endR = 37..40px)
        const { s: sClip } = createSceneHarness('ridgebreaker');
        sClip.sim.turret.inRedlineZone = tc.isRedline;
        sClip.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        sClip.consumeSimEvents([
          makeHitEvent({
            tick: 615 + ci * 20,
            x: 270,
            y: DEFENSE_LINE_Y - 6,
            isCrit: tc.isCrit,
            piercedCount: 5,
          }),
        ]);
        for (const p of sClip.particles) p.active = false;
        sClip.sim.turret.inRedlineZone = false;
        const nearLineRing = sClip.impactRings.find((r) => r.active && r.color === tc.storedColor)!;
        expect(nearLineRing).toBeDefined();
        nearLineRing.elapsedMs = nearLineRing.lifeMs * 0.5;
        sClip.fxGfx.clear();
        sClip.renderWorld(1);
        const lineTris = sClip.fxGfx.triangles.filter(
          (t) => t.color === tc.rendered100Color || t.color === 0x0d1015,
        );
        expect(lineTris.length).toBeGreaterThan(0);
        for (const tri of lineTris) {
          for (const vx of [tri.x0, tri.x1, tri.x2]) {
            expect(vx).toBeGreaterThanOrEqual(ROAD_LEFT - 0.01);
            expect(vx).toBeLessThanOrEqual(ROAD_RIGHT + 0.01);
          }
          for (const vy of [tri.y0, tri.y1, tri.y2]) {
            expect(vy).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 0.01);
            expect(vy).toBeLessThanOrEqual(DEFENSE_LINE_Y + 0.01);
          }
        }
        sClip.events.emit('shutdown');
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Budget Isolation & Real stepSim + AshtideScene E2E
  // -------------------------------------------------------------------------
  describe('budget isolation & real stepSim + AshtideScene E2E', () => {
    it('keeps hitImpactRingsThisTick (<=5), critImpactRingsThisTick (<=3), and M5-18 pierceImpactRingsThisTick (<=3) budgets strictly independent', () => {
      const { s } = createSceneHarness('ashlance');
      const ashers: Asher[] = [];
      for (let i = 0; i < 15; i += 1) {
        ashers.push(makeLivingAsher(700 + i, { x: 140 + (i % 8) * 35, y: 380 + Math.floor(i / 8) * 40 }));
      }
      s.sim.ashers = ashers;
      s.ensureAsherByIdIndex();
      clearRingsAndCooldowns(s);

      // Construct 6 redline projectiles, 4 non-redline crit projectiles, and 4 non-redline non-crit deep-pierce projectiles in same tick
      const projs: Projectile[] = [];
      for (let i = 0; i < 6; i += 1) {
        const a = ashers[i]!;
        projs.push({
          id: 900 + i,
          x: a.x,
          y: a.y,
          prevX: a.x,
          prevY: a.y + 30,
          vx: 0,
          vy: -600,
          radius: 6,
          damage: 50,
          pierceLeft: 1,
          piercedCount: 5,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [a.id],
          lifeTicks: 3,
          maxLifeTicks: 120,
          delivery: 'escalating_lance',
          inRedline: true,
          inLaw3Hot: false,
        } as unknown as Projectile);
      }
      for (let i = 6; i < 14; i += 1) {
        const a = ashers[i]!;
        projs.push({
          id: 900 + i,
          x: a.x,
          y: a.y,
          prevX: a.x,
          prevY: a.y + 30,
          vx: 0,
          vy: -600,
          radius: 6,
          damage: 50,
          pierceLeft: 1,
          piercedCount: 5,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [a.id],
          lifeTicks: 3,
          maxLifeTicks: 120,
          delivery: 'escalating_lance',
          inRedline: false,
          inLaw3Hot: false,
        } as unknown as Projectile);
      }
      s.sim.projectiles = projs;

      const batch: HitEvent[] = [];
      // 6 Redline tier-4 hits -> capped at 5 (hitImpactRingsThisTick < 5)
      for (let i = 0; i < 6; i += 1) {
        const a = ashers[i]!;
        batch.push(
          makeHitEvent({ tick: 700, targetId: a.id, x: a.x, y: a.y, isCrit: false, piercedCount: 5 }),
        );
      }
      // 4 non-redline Crit tier-4 hits -> capped at 3 (critImpactRingsThisTick < 3)
      for (let i = 6; i < 10; i += 1) {
        const a = ashers[i]!;
        batch.push(
          makeHitEvent({ tick: 700, targetId: a.id, x: a.x, y: a.y, isCrit: true, piercedCount: 5 }),
        );
      }
      // 4 non-redline non-crit M5-18 hits -> capped at 3 (pierceImpactRingsThisTick < 3)
      for (let i = 10; i < 14; i += 1) {
        const a = ashers[i]!;
        batch.push(
          makeHitEvent({ tick: 700, targetId: a.id, x: a.x, y: a.y, isCrit: false, piercedCount: 5 }),
        );
      }

      s.consumeSimEvents(batch);

      const redlineRings = s.impactRings.filter((r) => r.active && r.color === 0xff6b2b);
      const critRings = s.impactRings.filter((r) => r.active && r.color === 0xffe14d);
      const m518Rings = s.impactRings.filter(
        (r) => r.active && (r.color === 0xfde047 || r.color === 0x7dd3fc),
      );
      expect(redlineRings.length, 'hitImpactRingsThisTick cap stays strictly 5').toBe(5);
      expect(critRings.length, 'critImpactRingsThisTick cap stays strictly 3').toBe(3);
      expect(m518Rings.length, 'M5-18 pierceImpactRingsThisTick cap stays strictly 3').toBe(3);
      expect(redlineRings.every((r) => r.endRadius === 29)).toBe(true);
      expect(critRings.every((r) => r.endRadius === 32)).toBe(true);
      expect(s.impactRings.filter((r) => r.active).length).toBe(11);

      s.events.emit('shutdown');
    });

    it('emits escalated endR/lifeMs rings on live stepSim deep-pierce hits (ashlance & ridgebreaker in Redline and Crit) with zero visual bleed onto coexisting unpierced hits', () => {
      const makeColumnAsher = (id: number, x: number, y: number): Asher =>
        ({
          id,
          kind: 'ash-runner',
          archetype: 'fast',
          x,
          y,
          vx: 0,
          vy: 0,
          radius: 16,
          hp: 9000,
          maxHp: 9000,
          shield: 0,
          maxShield: 0,
          armor: 0,
          speed: 0,
          contactDamage: 1,
          threatWeight: 1,
          isBoss: false,
          hitFlashMs: 0,
          burnTicks: 0,
          burnDps: 0,
          slowTicks: 0,
          slowFactor: 1,
        }) as unknown as Asher;

      const runLiveE2E = (turretId: 'ashlance' | 'ridgebreaker', mode: 'redline' | 'crit') => {
        const { s } = createSceneHarness(turretId);
        clearRingsAndCooldowns(s);
        const baseSpec = turretDefToSimSpec(TURRET_BY_ID[turretId]);
        s.sim.turret.spec = {
          ...baseSpec,
          critChance: mode === 'crit' ? 1.0 : 0,
        };
        s.sim.turret.heat = mode === 'redline' ? baseSpec.maxHeat * 0.78 : 0;
        s.sim.turret.inRedlineZone = mode === 'redline';
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.aimAngle = -Math.PI / 2;

        // 4 lined-up targets along TURRET_X -> live projectile produces piercedCount = 0, 1, 2, 3
        const columnYs = [520, 440, 360, 280];
        s.sim.ashers = columnYs.map((y, idx) => makeColumnAsher(900 + idx, TURRET_X, y));
        s.ensureAsherByIdIndex();

        const expectedColor = mode === 'redline' ? 0xff6b2b : 0xffe14d;
        const observedByPierce = new Map<
          number,
          { readonly startRadius: number; readonly endRadius: number; readonly lifeMs: number; readonly alpha: number }
        >();
        let verifiedCoexistingNonBleed = false;

        for (let step = 0; step < 35; step += 1) {
          s.updateVisualEffects(1000 / 60, 1000 / 60, 0);
          if (mode === 'redline') {
            s.sim.turret.heat = baseSpec.maxHeat * 0.78;
            s.sim.turret.inRedlineZone = true;
          } else {
            s.sim.turret.heat = 0;
            s.sim.turret.inRedlineZone = false;
          }
          const inRedlineBefore = s.sim.turret.inRedlineZone;
          s.capturePreStepAsherSnapshots();
          const rawEvents = stepSim(s.sim, { aimX: TURRET_X, aimY: 100, holdFire: step === 0 });
          s.syncRedlineProjectiles(inRedlineBefore, false, false);

          const liveHits = rawEvents.filter(
            (e): e is HitEvent => e.type === 'hit',
          );
          if (liveHits.length === 0) {
            s.consumeSimEvents(rawEvents);
            continue;
          }

          // Clear stale rings before consuming this hit tick so we can inspect exact rings emitted this tick
          for (const r of s.impactRings) r.active = false;

          // On the tick where a deep-pierce hit (piercedCount >= 2) arrives, also append a coexisting
          // unpierced (piercedCount = 0) hit at a separate x to prove zero visual bleed within the same tick!
          const hasDeepHit = liveHits.some((h) => h.piercedCount >= 2);
          let eventsToConsume: readonly SimEvent[] = rawEvents;
          const coexistingX = TURRET_X + 110;
          const coexistingY = 390;
          if (hasDeepHit && !verifiedCoexistingNonBleed) {
            const flankAsher = makeColumnAsher(999, coexistingX, coexistingY);
            s.sim.ashers.push(flankAsher);
            s.ensureAsherByIdIndex();
            const flankProj = {
              id: 77777,
              x: coexistingX,
              y: coexistingY,
              prevX: coexistingX,
              prevY: coexistingY + 25,
              vx: 0,
              vy: -600,
              radius: 6,
              damage: 40,
              pierceLeft: 2,
              piercedCount: 0,
              bouncesLeft: 0,
              bouncedCount: 0,
              hitIds: [999],
              lifeTicks: 3,
              maxLifeTicks: 120,
              delivery: baseSpec.delivery,
              inRedline: mode === 'redline',
              inLaw3Hot: false,
            } as unknown as Projectile;
            s.sim.projectiles.push(flankProj);
            eventsToConsume = [
              ...rawEvents,
              makeHitEvent({
                tick: liveHits[0]!.tick,
                targetId: 999,
                x: coexistingX,
                y: coexistingY,
                isCrit: mode === 'crit',
                piercedCount: 0,
              }),
            ];
          }

          s.consumeSimEvents(eventsToConsume);

          for (const h of liveHits) {
            const matched = s.impactRings.find(
              (r) =>
                r.active &&
                r.color === expectedColor &&
                Math.abs(r.x - h.x) < 1e-3 &&
                Math.abs(r.y - h.y) < 1e-3,
            );
            if (matched !== undefined) {
              observedByPierce.set(h.piercedCount, {
                startRadius: matched.startRadius,
                endRadius: matched.endRadius,
                lifeMs: matched.lifeMs,
                alpha: matched.alpha,
              });
            }
          }

          if (hasDeepHit && !verifiedCoexistingNonBleed) {
            const coexistingRing = s.impactRings.find(
              (r) =>
                r.active &&
                r.color === expectedColor &&
                Math.abs(r.x - coexistingX) < 1e-3 &&
                Math.abs(r.y - coexistingY) < 1e-3,
            );
            expect(coexistingRing, `${turretId}/${mode} coexisting unpierced ring emitted`).toBeDefined();
            const expectedBaseEndR =
              mode === 'redline' ? 19 : turretId === 'ridgebreaker' ? 27 : 22;
            const expectedBaseLife =
              mode === 'redline' ? 150 : turretId === 'ridgebreaker' ? 155 : 140;
            expect(
              coexistingRing!.endRadius,
              `${turretId}/${mode} unpierced coexisting hit gets zero visual bleed`,
            ).toBe(expectedBaseEndR);
            expect(coexistingRing!.lifeMs).toBe(expectedBaseLife);
            verifiedCoexistingNonBleed = true;
            // Remove synthetic flank projectile & asher so subsequent sim steps stay pure
            s.sim.projectiles = s.sim.projectiles.filter((p) => p.id !== 77777);
            s.sim.ashers = s.sim.ashers.filter((a) => a.id !== 999);
            s.ensureAsherByIdIndex();
          }
        }

        s.events.emit('shutdown');
        return { observedByPierce, verifiedCoexistingNonBleed };
      };

      // 1. ashlance (medium) in Redline (non-crit)
      const lanceRed = runLiveE2E('ashlance', 'redline');
      expect(lanceRed.verifiedCoexistingNonBleed).toBe(true);
      expect(lanceRed.observedByPierce.get(0)).toEqual({
        startRadius: 4,
        endRadius: 19,
        lifeMs: 150,
        alpha: 0.72,
      });
      expect(lanceRed.observedByPierce.get(1)).toEqual({
        startRadius: 4,
        endRadius: 19,
        lifeMs: 150,
        alpha: 0.72,
      });
      expect(lanceRed.observedByPierce.get(2)).toEqual({
        startRadius: 4.5,
        endRadius: 21.5,
        lifeMs: 160,
        alpha: 0.75,
      });
      expect(lanceRed.observedByPierce.get(3)).toEqual({
        startRadius: 5,
        endRadius: 24,
        lifeMs: 170,
        alpha: 0.78,
      });

      // 2. ashlance (medium) in Crit (non-redline)
      const lanceCrit = runLiveE2E('ashlance', 'crit');
      expect(lanceCrit.verifiedCoexistingNonBleed).toBe(true);
      expect(lanceCrit.observedByPierce.get(0)).toEqual({
        startRadius: 5,
        endRadius: 22,
        lifeMs: 140,
        alpha: 0.74,
      });
      expect(lanceCrit.observedByPierce.get(2)).toEqual({
        startRadius: 5.5,
        endRadius: 24.5,
        lifeMs: 150,
        alpha: 0.76,
      });
      expect(lanceCrit.observedByPierce.get(3)).toEqual({
        startRadius: 6,
        endRadius: 27,
        lifeMs: 160,
        alpha: 0.78,
      });

      // 3. ridgebreaker (heavy) in Redline (non-crit)
      const ridgeRed = runLiveE2E('ridgebreaker', 'redline');
      expect(ridgeRed.verifiedCoexistingNonBleed).toBe(true);
      expect(ridgeRed.observedByPierce.get(0)!.endRadius).toBe(19);
      expect(ridgeRed.observedByPierce.get(2)!.endRadius).toBe(21.5);
      expect(ridgeRed.observedByPierce.get(3)!.endRadius).toBe(24);

      // 4. ridgebreaker (heavy) in Crit (non-redline)
      const ridgeCrit = runLiveE2E('ridgebreaker', 'crit');
      expect(ridgeCrit.verifiedCoexistingNonBleed).toBe(true);
      const rc0 = ridgeCrit.observedByPierce.get(0)!;
      expect(rc0.startRadius).toBe(6);
      expect(rc0.endRadius).toBe(27);
      expect(rc0.lifeMs).toBe(155);
      expect(rc0.alpha).toBeCloseTo(0.8, 9);
      const rc2 = ridgeCrit.observedByPierce.get(2)!;
      expect(rc2.startRadius).toBe(6.5);
      expect(rc2.endRadius).toBe(29.5);
      expect(rc2.lifeMs).toBe(165);
      expect(rc2.alpha).toBeCloseTo(0.82, 9);
      const rc3 = ridgeCrit.observedByPierce.get(3)!;
      expect(rc3.startRadius).toBe(7);
      expect(rc3.endRadius).toBe(32);
      expect(rc3.lifeMs).toBe(175);
      expect(rc3.alpha).toBeCloseTo(0.84, 9);
    });
  });
});
