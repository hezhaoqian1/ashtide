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
  preStepProjectileCount: number;
  preStepProjIndexDirty: boolean;
  preStepProjectiles: Array<Record<string, unknown>>;
  hadRedlineProjectileInFlight: boolean;
  soundEngine: { playShieldBlockClang: () => void };
  events: { emit: (ev: string, ...args: unknown[]) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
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

function createSceneHarness(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.sim.phase = 'combat';
  s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ashlance);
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

describe('M5-18: Deep-Pierce Impact Ring Visual Feedback (ev.piercedCount >= 2)', () => {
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
  // 1. Trigger threshold, color tiering, bounded geometry scaling, Boss priority
  // -------------------------------------------------------------------------
  describe('trigger threshold, color escalation (0x7dd3fc -> 0xfde047) and bounded geometry scaling', () => {
    it('emits 0 rings for piercedCount < 2 and exact escalating rings for piercedCount = 2..6 and huge values', () => {
      const { s } = createSceneHarness();

      for (const below of [0, 1, 1.9]) {
        clearRingsAndCooldowns(s);
        s.consumeSimEvents([makeHitEvent({ tick: 10, piercedCount: below })]);
        expect(
          s.impactRings.filter((r) => r.active).length,
          `piercedCount=${below} must spawn 0 impact rings`,
        ).toBe(0);
      }

      const cases: ReadonlyArray<{
        readonly piercedCount: number;
        readonly expectedColor: number;
        readonly startRadius: number;
        readonly endRadius: number;
        readonly lifeMs: number;
        readonly alpha: number;
      }> = [
        { piercedCount: 2, expectedColor: 0x7dd3fc, startRadius: 4.5, endRadius: 20, lifeMs: 130, alpha: 0.72 },
        { piercedCount: 2.9, expectedColor: 0x7dd3fc, startRadius: 4.5, endRadius: 20, lifeMs: 130, alpha: 0.72 },
        { piercedCount: 3, expectedColor: 0x7dd3fc, startRadius: 5.0, endRadius: 22.5, lifeMs: 140, alpha: 0.75 },
        { piercedCount: 4, expectedColor: 0xfde047, startRadius: 5.5, endRadius: 25, lifeMs: 150, alpha: 0.78 },
        { piercedCount: 5, expectedColor: 0xfde047, startRadius: 6.0, endRadius: 27.5, lifeMs: 160, alpha: 0.81 },
        { piercedCount: 6, expectedColor: 0xfde047, startRadius: 6.5, endRadius: 30, lifeMs: 170, alpha: 0.84 },
        { piercedCount: 99, expectedColor: 0xfde047, startRadius: 6.5, endRadius: 30, lifeMs: 170, alpha: 0.84 },
        { piercedCount: 1e9, expectedColor: 0xfde047, startRadius: 6.5, endRadius: 30, lifeMs: 170, alpha: 0.84 },
        { piercedCount: 1e308, expectedColor: 0xfde047, startRadius: 6.5, endRadius: 30, lifeMs: 170, alpha: 0.84 },
        { piercedCount: Number.MAX_VALUE, expectedColor: 0xfde047, startRadius: 6.5, endRadius: 30, lifeMs: 170, alpha: 0.84 },
      ];

      for (let i = 0; i < cases.length; i += 1) {
        const c = cases[i]!;
        clearRingsAndCooldowns(s);
        // Alternate ashlance and ridgebreaker to verify identical pierce-tier escalation
        s.sim.turret.spec = turretDefToSimSpec(
          i % 2 === 0 ? TURRET_BY_ID.ashlance : TURRET_BY_ID.ridgebreaker,
        );
        s.consumeSimEvents([
          makeHitEvent({ tick: 20 + i, x: 265, y: 410, piercedCount: c.piercedCount }),
        ]);

        const active = s.impactRings.filter((r) => r.active);
        expect(active.length, `piercedCount=${c.piercedCount} spawns 1 ring`).toBe(1);
        const ring = active[0]!;
        expect(ring.x).toBe(265);
        expect(ring.y).toBe(410);
        expect(ring.color).toBe(c.expectedColor);
        expect(ring.startRadius).toBeCloseTo(c.startRadius, 6);
        expect(ring.endRadius).toBeCloseTo(c.endRadius, 6);
        expect(ring.lifeMs).toBe(c.lifeMs);
        expect(ring.alpha).toBeCloseTo(c.alpha, 6);
        expect(ring.bright).toBe(true);
        expect(ring.renderColorHint ?? 0).toBe(0);
        expect(ring.highPriority).toBe(false);
        expect(ring.clipToProjectileBounds).toBe(false);
      }

      // Boss target (non-Law3, non-redline, non-crit) promotes highPriority = true
      clearRingsAndCooldowns(s);
      s.sim.tide = 10;
      s.sim.turret.heat = 10;
      const boss = makeLivingAsher(404, {
        kind: 'tidebringer-ashencrown',
        isBoss: true,
        radius: 36,
        x: 270,
        y: 300,
      });
      s.sim.ashers = [boss];
      s.ensureAsherByIdIndex();
      s.consumeSimEvents([
        makeHitEvent({ tick: 40, targetId: 404, x: 270, y: 300, piercedCount: 4 }),
      ]);
      const bossActive = s.impactRings.filter((r) => r.active);
      expect(bossActive.length).toBe(1);
      expect(bossActive[0]!.color).toBe(0xfde047);
      expect(bossActive[0]!.highPriority).toBe(true);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 2. Mutual exclusion & secondary / DoT / shield-block exclusions
  // -------------------------------------------------------------------------
  describe('strict mutual exclusion (zero double rings & zero false triggers)', () => {
    it('never stacks a second ring on crit, redline, Law3 boss counter, or shield-pierce-blocked hits', () => {
      const { s } = createSceneHarness();
      s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ridgebreaker);

      // 1. Ordinary crit + piercedCount=4 -> ONLY original 0xffe14d crit ring
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([makeHitEvent({ tick: 100, isCrit: true, piercedCount: 4 })]);
      let active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xffe14d);

      // 2. Redline + piercedCount=4 -> ONLY original 0xff6b2b redline ring
      clearRingsAndCooldowns(s);
      s.sim.turret.inRedlineZone = true;
      s.sim.turret.overheated = false;
      s.consumeSimEvents([makeHitEvent({ tick: 105, isCrit: false, piercedCount: 4 })]);
      active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xff6b2b);
      s.sim.turret.inRedlineZone = false;

      // 3. Law3 Boss counter + piercedCount=4 -> ONLY original 0xdcb93a Law3 ring
      clearRingsAndCooldowns(s);
      s.sim.tide = 20;
      s.sim.turret.heat = 60;
      s.sim.turret.inRedlineZone = false;
      s.sim.turret.overheated = false;
      const law3Boss = makeLivingAsher(404, {
        kind: 'tidebringer-ashencrown',
        tidebringerId: 'tidebringer-ashencrown',
        isBoss: true,
        formIndex: 3,
        radius: 36,
        x: 270,
        y: 280,
        entranceComplete: true,
      });
      s.sim.ashers = [law3Boss];
      s.ensureAsherByIdIndex();
      s.consumeSimEvents([
        makeHitEvent({ tick: 110, targetId: 404, x: 270, y: 280, isCrit: false, piercedCount: 4 }),
      ]);
      active = s.impactRings.filter((r) => r.active);
      expect(active.length).toBe(1);
      expect(active[0]!.color).toBe(0xdcb93a);

      // 4. Shield-pierce-blocked hit + piercedCount=4 -> ONLY shield-block ring (never 0xfde047 deep-pierce ring)
      clearRingsAndCooldowns(s);
      s.sim.tide = 5;
      s.sim.turret.heat = 10;
      const aegis = makeLivingAsher(505, {
        kind: 'slag-aegis',
        x: 270,
        y: 420,
        shield: 120,
        maxShield: 120,
        shieldBlocksPierce: true,
      });
      s.sim.ashers = [aegis];
      s.ensureAsherByIdIndex();
      // Pre-step piercing projectile heading straight into slag-aegis, then consumed on shield block
      s.preStepProjectiles[0] = {
        id: 901,
        x: 270,
        y: 430,
        vx: 0,
        vy: -600,
        inRedline: false,
        inLaw3Hot: false,
        hitsRemaining: 3,
        matchRadius: 24,
        preHitIdsRef: [1, 2, 3, 4],
        preHitIdsLen: 4,
        canBePierceBlocked: true,
        pierceLeft: 2,
        prePiercedCount: 4,
        minNextPiercedCount: 4,
        hadWallBounce: false,
        preBladePhase: undefined,
        preHoverTicksLeft: 0,
        preReturnWillComplete: false,
        preStepIndex: 0,
        isMortar: false,
        isTerminalEligible: true,
        simPierceLeftTracked: 2,
        terminalRefundsUsed: 0,
        bladeReturnResetApplied: false,
      };
      s.preStepProjectileCount = 1;
      s.preStepProjIndexDirty = true;
      s.sim.projectiles = [];
      const shieldClangSpy = vi.spyOn(s.soundEngine, 'playShieldBlockClang');
      s.consumeSimEvents([
        makeHitEvent({
          tick: 115,
          targetId: 505,
          x: 270,
          y: 420,
          damage: 45,
          hpDamage: 0,
          shieldDamage: 45,
          piercedCount: 4,
          angle: -Math.PI / 2,
        }),
      ]);
      // Confirm our test fixture genuinely took the isPierceBlockedHit path
      expect(shieldClangSpy).toHaveBeenCalledTimes(1);
      active = s.impactRings.filter((r) => r.active);
      expect(active.length, 'shield-pierce-blocked hit emits only 1 shield-block ring').toBe(1);
      expect(active[0]!.color).not.toBe(0xfde047);
      s.preStepProjectileCount = 0;

      s.events.emit('shutdown');
    });

    it('skips isCounterSalvo, overheat_blast, secondaryFlag===1 (overkill_blast/arc_chain), and isDot===true hits', () => {
      const { s } = createSceneHarness();

      // 1. isCounterSalvo
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([makeHitEvent({ tick: 120, isCounterSalvo: true, piercedCount: 4 })]);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);

      // 2. isDot === true
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([makeHitEvent({ tick: 121, isDot: true, piercedCount: 4 })]);
      expect(s.impactRings.filter((r) => r.active).length).toBe(0);

      // 3. Overheat blast hit (hit preceding overheat_blast in same tick)
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([
        makeHitEvent({ tick: 122, targetId: 101, x: 270, y: 420, piercedCount: 4 }),
        {
          type: 'overheat_blast',
          tick: 122,
          x: 270,
          y: 420,
          radius: 180,
          damage: 80,
          hitCount: 1,
        } as SimEvent,
      ]);
      expect(
        s.impactRings.some((r) => r.active && (r.color === 0xfde047 || r.color === 0x7dd3fc)),
        'overheat_blast hit must not spawn deep-pierce ring',
      ).toBe(false);

      // 4. Secondary hit (secondaryFlag === 1 via arc_chain)
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([
        makeHitEvent({ tick: 123, targetId: 101, x: 270, y: 420, piercedCount: 4 }),
        {
          type: 'arc_chain',
          tick: 123,
          fromX: 220,
          fromY: 420,
          toX: 270,
          toY: 420,
          damage: 30,
          targetId: 101,
          viaPylon: false,
        } as SimEvent,
      ]);
      expect(
        s.impactRings.some((r) => r.active && (r.color === 0xfde047 || r.color === 0x7dd3fc)),
        'secondary arc_chain hit must not spawn deep-pierce ring',
      ).toBe(false);

      // 5. Secondary hit (secondaryFlag === 1 via overkill_blast)
      clearRingsAndCooldowns(s);
      s.consumeSimEvents([
        makeHitEvent({ tick: 124, targetId: 101, x: 270, y: 420, piercedCount: 4 }),
        {
          type: 'overkill_blast',
          tick: 124,
          x: 270,
          y: 420,
          radiusPx: 100,
          damage: 60,
          hitCount: 1,
        } as SimEvent,
      ]);
      expect(
        s.impactRings.some((r) => r.active && (r.color === 0xfde047 || r.color === 0x7dd3fc)),
        'secondary overkill_blast hit must not spawn deep-pierce ring',
      ).toBe(false);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 3. Malicious / non-finite input hardening
  // -------------------------------------------------------------------------
  describe('non-finite coordinate and piercedCount hardening', () => {
    it('safely emits zero rings for NaN/Infinity coordinates or invalid piercedCount without burning cap or cooldown', () => {
      const { s } = createSceneHarness();

      const badCoordCases: ReadonlyArray<readonly [number, number]> = [
        [Number.NaN, 420],
        [270, Number.NaN],
        [Number.POSITIVE_INFINITY, 420],
        [270, Number.NEGATIVE_INFINITY],
        [Number.NaN, Number.POSITIVE_INFINITY],
      ];
      for (const [bx, by] of badCoordCases) {
        clearRingsAndCooldowns(s);
        const acquireSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
        s.consumeSimEvents([makeHitEvent({ tick: 130, x: bx, y: by, piercedCount: 4 })]);
        expect(s.impactRings.filter((r) => r.active).length).toBe(0);
        expect(acquireSpy).not.toHaveBeenCalled();
        acquireSpy.mockRestore();
        s.fxGfx.clear();
        s.fxGfx.nanCount = 0;
        s.renderWorld(1);
        expect(s.fxGfx.nanCount).toBe(0);
      }

      const badPierceCases = [
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        -5,
        -0.5,
        0,
        1,
        1.9,
      ];
      for (const bp of badPierceCases) {
        clearRingsAndCooldowns(s);
        s.consumeSimEvents([makeHitEvent({ tick: 135, x: 270, y: 420, piercedCount: bp })]);
        expect(s.impactRings.filter((r) => r.active).length, `piercedCount=${bp}`).toBe(0);
      }

      // Bad-coordinate events MUST NOT consume pierceImpactRingsThisTick cap:
      // 3 invalid-coord hits followed by 3 valid pierced hits in the SAME tick still emit all 3 valid rings!
      clearRingsAndCooldowns(s);
      s.sim.ashers = [
        makeLivingAsher(201, { x: 200, y: 380 }),
        makeLivingAsher(202, { x: 240, y: 380 }),
        makeLivingAsher(203, { x: 280, y: 380 }),
      ];
      s.ensureAsherByIdIndex();
      s.consumeSimEvents([
        makeHitEvent({ tick: 140, targetId: 201, x: Number.NaN, y: 380, piercedCount: 4 }),
        makeHitEvent({ tick: 140, targetId: 202, x: 240, y: Number.POSITIVE_INFINITY, piercedCount: 4 }),
        makeHitEvent({ tick: 140, targetId: 203, x: Number.NEGATIVE_INFINITY, y: 380, piercedCount: 4 }),
        makeHitEvent({ tick: 140, targetId: 201, x: 200, y: 380, piercedCount: 2 }),
        makeHitEvent({ tick: 140, targetId: 202, x: 240, y: 380, piercedCount: 3 }),
        makeHitEvent({ tick: 140, targetId: 203, x: 280, y: 380, piercedCount: 4 }),
      ]);
      const validRings = s.impactRings.filter((r) => r.active);
      expect(validRings.length).toBe(3);
      expect(validRings.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y))).toBe(true);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 4. Independent per-tick cap (<= 3), zero cross-starvation & zero-GC pool
  // -------------------------------------------------------------------------
  describe('independent per-tick cap (<= 3), zero starvation, and zero-GC pool reuse', () => {
    it('caps same-tick deep-pierce rings at 3, shares bright token, reuses pool slots with zero GC, and never starves/gets starved by crit or redline rings', () => {
      const { s } = createSceneHarness();
      const ashers: Asher[] = [];
      const pierceBurst: HitEvent[] = [];
      for (let i = 0; i < 8; i += 1) {
        const id = 300 + i;
        ashers.push(makeLivingAsher(id, { x: 160 + i * 25, y: 400 }));
        pierceBurst.push(
          makeHitEvent({ tick: 150, targetId: id, x: 160 + i * 25, y: 400, piercedCount: 2 + i }),
        );
      }
      s.sim.ashers = ashers;
      s.ensureAsherByIdIndex();

      const slotRefsBefore = s.impactRings.slice();
      expect(slotRefsBefore.length).toBe(24);

      s.consumeSimEvents(pierceBurst);

      const activePierce = s.impactRings.filter(
        (r) => r.active && (r.color === 0x7dd3fc || r.color === 0xfde047),
      );
      expect(activePierce.length).toBe(3);
      // Same-tick bright token shared by all 3 rings
      expect(activePierce.every((r) => r.bright === true)).toBe(true);
      // First 3 hits had piercedCount = 2 (0x7dd3fc), 3 (0x7dd3fc), 4 (0xfde047)
      expect(activePierce.map((r) => r.color)).toEqual([0x7dd3fc, 0x7dd3fc, 0xfde047]);
      expect(activePierce.map((r) => r.endRadius)).toEqual([20, 22.5, 25]);

      // Zero-GC pool reference invariance
      expect(s.impactRings.length).toBe(slotRefsBefore.length);
      for (let i = 0; i < slotRefsBefore.length; i += 1) {
        expect(s.impactRings[i]).toBe(slotRefsBefore[i]);
      }

      // 5 preceding non-crit deep-pierce hits MUST NOT starve a 6th ordinary crit hit (m1-2-crit-feel contract)
      clearRingsAndCooldowns(s);
      const pierceThenCrit: HitEvent[] = [];
      for (let i = 0; i < 5; i += 1) {
        pierceThenCrit.push(
          makeHitEvent({ tick: 160, targetId: 300 + i, x: 160 + i * 25, y: 400, piercedCount: 3 }),
        );
      }
      pierceThenCrit.push(
        makeHitEvent({ tick: 160, targetId: 305, x: 285, y: 400, isCrit: true, piercedCount: 0 }),
      );
      s.consumeSimEvents(pierceThenCrit);
      expect(s.impactRings.filter((r) => r.active && r.color === 0x7dd3fc).length).toBe(3);
      expect(
        s.impactRings.filter((r) => r.active && r.color === 0xffe14d).length,
        '6th hit ordinary crit after 5 deep-pierce hits must still spawn 0xffe14d ring',
      ).toBe(1);

      // 3 preceding ordinary crit hits MUST NOT starve a subsequent deep-pierce hit
      clearRingsAndCooldowns(s);
      const critThenPierce: HitEvent[] = [];
      for (let i = 0; i < 3; i += 1) {
        critThenPierce.push(
          makeHitEvent({ tick: 165, targetId: 300 + i, x: 160 + i * 25, y: 400, isCrit: true }),
        );
      }
      critThenPierce.push(
        makeHitEvent({ tick: 165, targetId: 303, x: 235, y: 400, isCrit: false, piercedCount: 4 }),
      );
      s.consumeSimEvents(critThenPierce);
      expect(s.impactRings.filter((r) => r.active && r.color === 0xffe14d).length).toBe(3);
      expect(
        s.impactRings.filter((r) => r.active && r.color === 0xfde047).length,
        'deep-pierce hit after 3 ordinary crit rings must still spawn 0xfde047 ring',
      ).toBe(1);

      // 5 preceding redline hits (exhausting hitImpactRingsThisTick = 5) MUST NOT starve a subsequent non-redline deep-pierce hit
      clearRingsAndCooldowns(s);
      const redlineProjs: Projectile[] = [];
      for (let i = 0; i < 5; i += 1) {
        redlineProjs.push({
          id: 800 + i,
          x: 160 + i * 25,
          y: 400,
          prevX: 160 + i * 25,
          prevY: 430,
          vx: 0,
          vy: -600,
          radius: 5,
          damage: 30,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [300 + i],
          lifeTicks: 3,
          maxLifeTicks: 120,
          delivery: 'rapid_stream',
          inRedline: true,
          inLaw3Hot: false,
        } as unknown as Projectile);
      }
      const coolPierceProj = {
        id: 810,
        x: 285,
        y: 400,
        prevX: 285,
        prevY: 430,
        vx: 0,
        vy: -600,
        radius: 6,
        damage: 50,
        pierceLeft: 2,
        piercedCount: 4,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [305],
        lifeTicks: 3,
        maxLifeTicks: 120,
        delivery: 'escalating_lance',
        inRedline: false,
        inLaw3Hot: false,
      } as unknown as Projectile;
      s.sim.projectiles = [...redlineProjs, coolPierceProj];
      const redlineThenPierce: HitEvent[] = [];
      for (let i = 0; i < 5; i += 1) {
        redlineThenPierce.push(
          makeHitEvent({ tick: 170, targetId: 300 + i, x: 160 + i * 25, y: 400, piercedCount: 0 }),
        );
      }
      redlineThenPierce.push(
        makeHitEvent({ tick: 170, targetId: 305, x: 285, y: 400, piercedCount: 4 }),
      );
      s.consumeSimEvents(redlineThenPierce);
      expect(s.impactRings.filter((r) => r.active && r.color === 0xff6b2b).length).toBe(5);
      expect(
        s.impactRings.filter((r) => r.active && r.color === 0xfde047).length,
        'deep-pierce hit after 5 redline rings must still spawn 0xfde047 ring',
      ).toBe(1);

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 5. Anti-strobe WCAG 2.3.1 (340ms), 101-step Flash monotonicity & WCAG 1.4.11,
  //    Pass-1/Pass-2 ordering, zero strokePath, defense-line clipping
  // -------------------------------------------------------------------------
  describe('WCAG 2.3.1 340ms strobe gate, 101-step Flash WCAG >= 3.05:1 monotonicity & defense-line clipping', () => {
    it('unconditionally invokes 340ms bright gate (even when flashEnabled=false), keeps throttled |ΔL| < 0.09 (1x & 2x), and recovers after 340ms', () => {
      const { s } = createSceneHarness();

      // 1. Even with flashEnabled=false, first deep-pierce hit unconditionally acquires & arms 340ms cooldown
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      const acquireSpy = vi.spyOn(s, 'acquireHitImpactRingBright');
      s.consumeSimEvents([makeHitEvent({ tick: 200, piercedCount: 2 })]);
      expect(acquireSpy).toHaveBeenCalledTimes(1);
      expect(acquireSpy).toHaveBeenCalledWith(200);
      acquireSpy.mockRestore();
      expect(s.hitImpactRingBrightCooldownMs).toBe(340);
      const offRing = s.impactRings.find((r) => r.active && r.color === 0x7dd3fc)!;
      expect(offRing).toBeDefined();
      expect(offRing.bright).toBe(true);

      // 2. Second hit after 160ms (< 340ms) with flashEnabled=true -> throttled bright=false, calm 0xd4a56a @ 0.15, |ΔL| < 0.09
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.updateVisualEffects(160, 160, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBeGreaterThan(0);

      s.consumeSimEvents([makeHitEvent({ tick: 210, piercedCount: 4 })]);
      for (const p of s.particles) p.active = false;
      const throttledRing = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
      expect(throttledRing).toBeDefined();
      expect(throttledRing.bright).toBe(false);
      throttledRing.elapsedMs = 0;

      s.fxGfx.clear();
      s.fxGfx.strokePathCalls = 0;
      s.fxGfx.nanCount = 0;
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.nanCount).toBe(0);
      // Throttled ring skips Pass-1 dark backing and emits calm 0xd4a56a @ 0.15 only
      const calmTris = s.fxGfx.triangles.filter((t) => t.color === 0xd4a56a);
      expect(calmTris.length).toBeGreaterThanOrEqual(14);
      expect(s.fxGfx.triangles.some((t) => t.color === 0xfde047 || t.color === 0x7dd3fc)).toBe(
        false,
      );
      expect(calmTris[0]!.alpha).toBeCloseTo(0.15, 4);
      for (const surf of SURFACES_5) {
        const dl1 = directDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        const dl2 = stacked2xDeltaLum(calmTris[0]!.color, calmTris[0]!.alpha, surf.hex);
        expect(dl1, `throttled 1x ΔL=${dl1.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(
          0.09,
        );
        expect(dl2, `throttled 2x ΔL=${dl2.toFixed(4)} < 0.09 over ${surf.label}`).toBeLessThan(
          0.09,
        );
      }

      // 3. After another 200ms (total 360ms >= 340ms) -> bright=true recovers
      for (const r of s.impactRings) r.active = false;
      for (const p of s.particles) p.active = false;
      s.updateVisualEffects(200, 200, 0);
      expect(s.hitImpactRingBrightCooldownMs).toBe(0);

      s.consumeSimEvents([makeHitEvent({ tick: 225, piercedCount: 4 })]);
      const recoveredRing = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
      expect(recoveredRing).toBeDefined();
      expect(recoveredRing.bright).toBe(true);

      s.events.emit('shutdown');
    });

    it('renders 0x7dd3fc (p=2) and 0xfde047 (p=4) with zero 0%->1% cliff, 101-step strict monotonicity, WCAG >= 3.05:1, Pass-1 before Pass-2, 0 strokePath, and defense-line clipping', () => {
      const { s } = createSceneHarness();

      const colorCases: ReadonlyArray<{
        readonly label: string;
        readonly piercedCount: number;
        readonly expectedFullColor: number;
      }> = [
        { label: 'cyan-pierce(p=2)', piercedCount: 2, expectedFullColor: 0x7dd3fc },
        { label: 'gold-pierce(p=4)', piercedCount: 4, expectedFullColor: 0xfde047 },
      ];

      for (const cc of colorCases) {
        clearRingsAndCooldowns(s);
        s.consumeSimEvents([
          makeHitEvent({ tick: 240 + cc.piercedCount, x: 270, y: 420, piercedCount: cc.piercedCount }),
        ]);
        for (const p of s.particles) p.active = false;
        const ring = s.impactRings.find((r) => r.active && r.color === cc.expectedFullColor)!;
        expect(ring, `${cc.label} ring exists`).toBeDefined();
        ring.elapsedMs = 0;

        // Collect rendered foreground color & alpha across all 101 Flash steps (0%..100%)
        const sampledSteps: Array<{ readonly color: number; readonly alpha: number }> = [];
        for (let pct = 0; pct <= 100; pct += 1) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: pct > 0,
            flashIntensity: pct / 100,
          };
          s.fxGfx.clear();
          s.fxGfx.strokePathCalls = 0;
          s.fxGfx.nanCount = 0;
          s.renderWorld(1);
          expect(s.fxGfx.strokePathCalls, `${cc.label}@${pct}% 0 strokePath`).toBe(0);
          expect(s.fxGfx.nanCount, `${cc.label}@${pct}% 0 NaN`).toBe(0);

          // Verify Pass-1 dark contour (0x0d1015) strictly precedes Pass-2 foreground triangles
          let seenForeground = false;
          let darkAfterBright = 0;
          let fgSample: RecordedTriangle | undefined;
          let fgCount = 0;
          for (const tri of s.fxGfx.triangles) {
            if (tri.color === 0x0d1015) {
              if (seenForeground) {
                darkAfterBright += 1;
              }
            } else if (tri.alpha >= 0.65) {
              seenForeground = true;
              fgCount += 1;
              if (fgSample === undefined) {
                fgSample = tri;
              }
            }
          }
          expect(darkAfterBright, `${cc.label}@${pct}% darkAfterBright === 0`).toBe(0);
          expect(fgCount, `${cc.label}@${pct}% renders full ring`).toBeGreaterThanOrEqual(14);
          expect(fgSample).toBeDefined();
          if (pct === 0) {
            expect(fgSample!.color).toBe(0xd4a56a);
          } else if (pct === 100) {
            expect(fgSample!.color).toBe(cc.expectedFullColor);
          }
          sampledSteps.push({ color: fgSample!.color, alpha: fgSample!.alpha });
        }

        // Verify 101-step strict monotonicity, zero 0%->1% cliff, and WCAG >= 3.05:1 over all 5 asphalt tones
        for (const surf of SURFACES_5) {
          const bgRgb = unpackHex(surf.hex);
          let prevLumFloat = -1;
          let prevLum8 = -1;
          let lum0Float = 0;
          let lum1Float = 0;
          for (let pct = 0; pct <= 100; pct += 1) {
            const st = sampledSteps[pct]!;
            const rgbF = blendFloat(st.color, st.alpha, surf.hex);
            const rgb8 = blend8Bit(st.color, st.alpha, surf.hex);
            const crFloat = contrastRatioRgb(rgbF, bgRgb);
            const cr8 = contrastRatioRgb(rgb8, bgRgb);
            expect(crFloat, `${cc.label} CR float @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
              3.05,
            );
            expect(cr8, `${cc.label} CR 8-bit @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
              3.05,
            );
            const lumF = rgbLum(rgbF);
            const lum8 = rgbLum(rgb8);
            expect(lumF, `${cc.label} float lum monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
              prevLumFloat - 1e-6,
            );
            expect(lum8, `${cc.label} 8-bit lum monotonic @${pct}% over ${surf.label}`).toBeGreaterThanOrEqual(
              prevLum8 - 1e-6,
            );
            if (pct === 0) lum0Float = lumF;
            if (pct === 1) lum1Float = lumF;
            prevLumFloat = lumF;
            prevLum8 = lum8;
          }
          // Zero 0%->1% cliff (smooth step < 0.02 ΔL)
          expect(
            lum1Float - lum0Float,
            `${cc.label} smooth 0%->1% step over ${surf.label}`,
          ).toBeLessThan(0.02);
        }
      }

      // Defense-line clipping: ring spawned at y = DEFENSE_LINE_Y - 6 stays clipped to <= DEFENSE_LINE_Y
      clearRingsAndCooldowns(s);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
      s.consumeSimEvents([
        makeHitEvent({ tick: 260, x: 270, y: DEFENSE_LINE_Y - 6, piercedCount: 6 }),
      ]);
      for (const p of s.particles) p.active = false;
      const nearLineRing = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
      expect(nearLineRing).toBeDefined();
      expect(nearLineRing.clipToProjectileBounds).toBe(false);
      nearLineRing.elapsedMs = nearLineRing.lifeMs * 0.5; // radius ~ 24px > 6px clearance

      s.fxGfx.clear();
      s.renderWorld(1);
      const lineRingTris = s.fxGfx.triangles.filter((t) => t.color === 0xfde047 || t.color === 0x0d1015);
      expect(lineRingTris.length).toBeGreaterThan(0);
      for (const tri of lineRingTris) {
        expect(tri.y0).toBeLessThanOrEqual(DEFENSE_LINE_Y + 0.01);
        expect(tri.y1).toBeLessThanOrEqual(DEFENSE_LINE_Y + 0.01);
        expect(tri.y2).toBeLessThanOrEqual(DEFENSE_LINE_Y + 0.01);
      }

      s.events.emit('shutdown');
    });
  });

  // -------------------------------------------------------------------------
  // 7. [Audit R39-R2 #1 P1 & #3 P2] Out-of-range finite coords (|x/y|>1e6), non-vacuous
  //    340ms cooldown lock, real stepSim end-to-end column pierce, 2x Bulwark WCAG, 4-edge clip
  // -------------------------------------------------------------------------
  describe('[Audit R39-R2] magnitude guard (<= 1e6), non-vacuous cooldown, stepSim e2e, 2x Bulwark & 4-edge clip', () => {
    it('rejects |ev.x| > 1e6 and |ev.y| > 1e6 (incl. +-2e6 & 1e308) with 0 ghost rings, 0 per-tick budget burn, and 0 340ms cooldown lock', () => {
      const { s } = createSceneHarness();
      const saturateP3Particles = () => {
        // Poison with steam & expired elapsedMs first to verify real Particle fields (kind='spark', elapsedMs=0) are restored
        for (const p of s.particles) {
          p.active = true;
          (p as unknown as { kind: string }).kind = 'steam';
          (p as unknown as { priority: number }).priority = 1;
          (p as unknown as { elapsedMs: number }).elapsedMs = 999;
          (p as unknown as { lifeMs: number }).lifeMs = 500;
        }
        for (const p of s.particles) {
          p.active = true;
          (p as unknown as { kind: string }).kind = 'spark';
          (p as unknown as { priority: number }).priority = 3;
          (p as unknown as { elapsedMs: number }).elapsedMs = 0;
          (p as unknown as { lifeMs: number }).lifeMs = 500;
        }
      };
      clearRingsAndCooldowns(s);
      saturateP3Particles();

      // Baseline proof: non-pierced hit with full P3 particle pool leaves hitImpactRingBrightCooldownMs === 0 (emitHitSparks skipped acquireSparkBright)
      s.consumeSimEvents([makeHitEvent({ tick: 400, x: 270, y: 420, piercedCount: 0, flashMs: 0 })]);
      expect(s.hitImpactRingBrightCooldownMs, 'emitHitSparks skipped cleanly with full P3 pool').toBe(0);

      // [R39-R2 #1 P1] Out-of-range finite coords MUST NOT spawn ghost rings, burn per-tick cap, or lock hitImpactRingBrightCooldownMs
      clearRingsAndCooldowns(s);
      saturateP3Particles();
      const outOfRangeEvents: SimEvent[] = [
        makeHitEvent({ tick: 401, targetId: 1, x: 2e6, y: 420, piercedCount: 4, flashMs: 0 }),
        makeHitEvent({ tick: 401, targetId: 2, x: -2e6, y: 420, piercedCount: 4, flashMs: 0 }),
        makeHitEvent({ tick: 401, targetId: 3, x: 270, y: 1e308, piercedCount: 5, flashMs: 0 }),
        makeHitEvent({ tick: 401, targetId: 4, x: 270, y: -1e308, piercedCount: 5, flashMs: 0 }),
      ];
      s.consumeSimEvents(outOfRangeEvents);
      expect(s.impactRings.filter((r) => r.active).length, '0 ghost rings for |x/y|>1e6').toBe(0);
      expect(s.hitImpactRingBrightCooldownMs, '0 340ms ring cooldown lock for |x/y|>1e6').toBe(0);

      // Same tick: 3 out-of-range events followed by 3 valid in-bounds events MUST emit all 3 valid bright rings (0 budget starvation)
      clearRingsAndCooldowns(s);
      saturateP3Particles();
      s.consumeSimEvents([
        makeHitEvent({ tick: 402, targetId: 10, x: 2e6, y: 420, piercedCount: 4, flashMs: 0 }),
        makeHitEvent({ tick: 402, targetId: 11, x: -2e6, y: 420, piercedCount: 4, flashMs: 0 }),
        makeHitEvent({ tick: 402, targetId: 12, x: 270, y: 2e6, piercedCount: 4, flashMs: 0 }),
        makeHitEvent({ tick: 402, targetId: 13, x: 240, y: 420, piercedCount: 2, flashMs: 0 }),
        makeHitEvent({ tick: 402, targetId: 14, x: 270, y: 420, piercedCount: 3, flashMs: 0 }),
        makeHitEvent({ tick: 402, targetId: 15, x: 300, y: 420, piercedCount: 4, flashMs: 0 }),
      ]);
      const validRings = s.impactRings.filter((r) => r.active);
      expect(validRings.length, '3 valid pierced hits emit all 3 rings after 3 out-of-range hits').toBe(3);
      expect(validRings.every((r) => Math.abs(r.x) <= 1e6 && Math.abs(r.y) <= 1e6 && r.bright)).toBe(true);
      // Non-vacuous cooldown proof: particle pool was full so emitHitSparks exited before acquireSparkBright — M5-18 itself locked 340ms!
      expect(s.hitImpactRingBrightCooldownMs, 'M5-18 independently locks 340ms cooldown when sparks skipped').toBe(340);

      s.events.emit('shutdown');
    });

    it('triggers real bright cyan (p=2..3) & bright gold (p>=4) pierce rings rendered onto fxGfx end-to-end via real stepSim + updateVisualEffects ashlance column penetration', () => {
      const makeColumnAsher = (id: number, y: number) =>
        ({
          id,
          kind: 'ash-runner',
          archetype: 'fast',
          x: TURRET_X,
          y,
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
          isBoss: false,
          hitFlashMs: 0,
          burnTicks: 0,
          burnDps: 0,
          slowTicks: 0,
          slowFactor: 1,
        }) as unknown as Asher;

      const runColumn = (ys: readonly number[]) => {
        const { s } = createSceneHarness();
        clearRingsAndCooldowns(s);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.sim.turret.spec = turretDefToSimSpec(TURRET_BY_ID.ashlance);
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.sim.turret.overheated = false;
        s.sim.turret.fireCooldown = 0;
        s.sim.turret.aimAngle = -Math.PI / 2;
        s.sim.ashers.length = 0;
        for (let i = 0; i < ys.length; i += 1) {
          s.sim.ashers.push(makeColumnAsher(900 + i, ys[i]!));
        }

        const brightSlotColors = new Set<number>();
        const renderedFgColors = new Set<number>();
        let sawThrottledRing = false;
        for (let step = 0; step < 45; step += 1) {
          s.updateVisualEffects(1000 / 60, 1000 / 60, 0);
          const evs = stepSim(s.sim, { aimX: TURRET_X, aimY: 100, holdFire: step === 0 });
          const deterministicEvs = evs.map((ev) =>
            ev.type === 'hit' ? { ...ev, isCrit: false } : ev,
          );
          s.consumeSimEvents(deterministicEvs);
          let hasNewPierceRing = false;
          for (const r of s.impactRings) {
            if (!r.active || (r.color !== 0x7dd3fc && r.color !== 0xfde047)) continue;
            if (r.bright) {
              brightSlotColors.add(r.color);
              hasNewPierceRing = true;
            } else {
              sawThrottledRing = true;
            }
          }
          if (hasNewPierceRing) {
            s.fxGfx.clear();
            s.renderWorld(1);
            for (const tri of s.fxGfx.triangles) {
              if (tri.color === 0x7dd3fc || tri.color === 0xfde047) {
                renderedFgColors.add(tri.color);
              }
            }
          }
        }
        s.events.emit('shutdown');
        return { brightSlotColors, renderedFgColors, sawThrottledRing };
      };

      // Column A: y=320, 270, 220, 170, 120 -> ashlance (1600 px/s) crosses p=2 at y=220 after >= 340ms muzzle lock expires naturally -> bright cyan 0x7dd3fc!
      const colCyan = runColumn([320, 270, 220, 170, 120]);
      expect(colCyan.brightSlotColors.has(0x7dd3fc), 'real stepSim+updateVisualEffects emits bright=true cyan (p=2) ring').toBe(true);
      expect(colCyan.renderedFgColors.has(0x7dd3fc), 'renderWorld(1) paints actual cyan 0x7dd3fc triangles onto fxGfx').toBe(true);

      // Column B: y=500, 460, 420, 380, 220 -> p=2,3 hit inside 340ms muzzle lock (throttled), p=4 arrives after 340ms naturally -> bright gold 0xfde047!
      const colGold = runColumn([500, 460, 420, 380, 220]);
      expect(colGold.sawThrottledRing, 'early p=2/3 hits inside 340ms muzzle lock stay throttled').toBe(true);
      expect(colGold.brightSlotColors.has(0xfde047), 'real stepSim+updateVisualEffects emits bright=true gold (p=4) ring').toBe(true);
      expect(colGold.renderedFgColors.has(0xfde047), 'renderWorld(1) paints actual gold 0xfde047 triangles onto fxGfx').toBe(true);
    });

    it('clears WCAG >= 3.05:1 over 2x peak Bulwark aura and clips cleanly on all 4 highway edges plus below-defense-line WORLD_PROJECTILE_CLIP_BOUNDS', () => {
      const { s } = createSceneHarness();
      const aura = createBulwarkAuraToneScratch();
      const packRgb = (rgb: readonly [number, number, number]) =>
        ((Math.round(rgb[0]) & 0xff) << 16) | ((Math.round(rgb[1]) & 0xff) << 8) | (Math.round(rgb[2]) & 0xff);

      // 2x peak (185.19ms) Bulwark aura over #333845 at Flash 0% and 100% for both cyan (p=2) and gold (p=4)
      for (const [piercedCount, expectedFull] of [
        [2, 0x7dd3fc],
        [4, 0xfde047],
      ] as const) {
        for (const [flashOn, flashVal] of [
          [false, 0],
          [true, 1],
        ] as const) {
          clearRingsAndCooldowns(s);
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: flashOn, flashIntensity: flashVal };
          s.consumeSimEvents([makeHitEvent({ tick: 500, x: 270, y: 400, piercedCount })]);
          for (const p of s.particles) p.active = false;
          s.fxGfx.clear();
          s.renderWorld(1);
          const fgTri = s.fxGfx.triangles.find((t) => t.color !== 0x0d1015 && t.alpha >= 0.65)!;
          expect(fgTri).toBeDefined();
          if (flashOn) expect(fgTri.color).toBe(expectedFull);
          fillBulwarkAuraVisualTone(aura, flashOn, flashVal, 185.19);
          const bg1 = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, 0x333845));
          const bg2 = packRgb(blendFloat(aura.fillColor, aura.fillAlpha, bg1));
          const cr = contrastRatioRgb(blendFloat(fgTri.color, fgTri.alpha, bg2), unpackHex(bg2));
          expect(cr, `p=${piercedCount} flash=${flashVal} CR over #333845+2x peak Bulwark >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
        }
      }

      // 4-edge highway clip (left ROAD_LEFT=50, right ROAD_RIGHT=490, top TOP_ENGAGE_Y=74) + below-defense-line y>=820 (<=906)
      const edgeCases: ReadonlyArray<{
        readonly label: string;
        readonly x: number;
        readonly y: number;
        readonly maxY: number;
      }> = [
        { label: 'left-rail', x: ROAD_LEFT + 3, y: 400, maxY: DEFENSE_LINE_Y },
        { label: 'right-rail', x: ROAD_RIGHT - 3, y: 400, maxY: DEFENSE_LINE_Y },
        { label: 'top-engage', x: 270, y: TOP_ENGAGE_Y + 3, maxY: DEFENSE_LINE_Y },
        { label: 'below-defense-line', x: 270, y: DEFENSE_LINE_Y + 8, maxY: 906 },
      ];
      for (const ec of edgeCases) {
        clearRingsAndCooldowns(s);
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
        s.consumeSimEvents([makeHitEvent({ tick: 520, x: ec.x, y: ec.y, piercedCount: 4 })]);
        for (const p of s.particles) p.active = false;
        const ring = s.impactRings.find((r) => r.active && r.color === 0xfde047)!;
        expect(ring, `${ec.label}: ring spawned`).toBeDefined();
        ring.elapsedMs = ring.lifeMs * 0.5;
        s.fxGfx.clear();
        s.renderWorld(1);
        const tris = s.fxGfx.triangles.filter((t) => t.color === 0xfde047 || t.color === 0x0d1015);
        expect(tris.length, `${ec.label}: emits clipped ring tris`).toBeGreaterThan(0);
        for (const t of tris) {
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
      // Also confirm below-defense-line ring actually extends past DEFENSE_LINE_Y (switching to WORLD_PROJECTILE_CLIP_BOUNDS)
      const belowMaxY = Math.max(...s.fxGfx.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(belowMaxY, 'below-defense-line ring renders below DEFENSE_LINE_Y within <=906').toBeGreaterThan(
        DEFENSE_LINE_Y + 5,
      );

      s.events.emit('shutdown');
    });
  });
});
