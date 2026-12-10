import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  HordeSpecialFxController,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  drawTurretAimPreview,
  type AccessibilitySettings,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import {
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  FIXED_DT_MS,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  createSimState,
  makeAsherSpecFromDef,
  type Asher,
  type SimAshlingDef,
  type SimEvent,
  type SimState,
  type TideConfig,
  type TurretSpec,
} from '../src/sim/index.ts';
import { SHAKE_IMPULSE_PRESETS } from '../src/game/cameraShake.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & Luminance Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = 0x25282f;

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function hexRelLum(hex: number): number {
  const r = (hex >>> 16) & 0xff;
  const g = (hex >>> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// ---------------------------------------------------------------------------
// Recording WebGL-Fast Graphics Spy (fillTriangle enabled -> enforces 0 strokePath)
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingWebGLGraphics implements GraphicsLike {
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public strokeCircleCount = 0;
  public fillPathCount = 0;
  private drawSeq = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.triangles = [];
    this.fillRects = [];
    this.strokePathCount = 0;
    this.strokeRectCount = 0;
    this.strokeCircleCount = 0;
    this.fillPathCount = 0;
    this.drawSeq = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.drawSeq += 1;
    this.fillRects.push({
      order: this.drawSeq,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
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
    this.drawSeq += 1;
    this.triangles.push({
      order: this.drawSeq,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }

  public strokeRect(): this {
    this.strokeRectCount += 1;
    return this;
  }

  public strokeCircle(): this {
    this.strokeCircleCount += 1;
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCount += 1;
    return this;
  }

  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }

  public setDepth(): this {
    return this;
  }

  public setScrollFactor(): this {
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

// ---------------------------------------------------------------------------
// Strictly-Typed Mock Phaser Scene Base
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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
    public height = 16;
    public x: number;
    public y: number;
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
    public setAlpha(): this { return this; }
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
    public fillTriangle(): this { return this; }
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
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: () => {},
      off: () => {},
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey();
            this.keysByCode.set(code, k);
          }
          return k;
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
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69, H: 72,
          ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

// ---------------------------------------------------------------------------
// Canonical 6->12 Ashling Definitions (matching ecc1b0d sim contract)
// ---------------------------------------------------------------------------

const SLAG_AEGIS_DEF: SimAshlingDef = {
  id: 'slag-aegis',
  name: '炉盾前卫',
  archetype: 'armored',
  hp: 34,
  shield: 190,
  shieldDamageReduction: 0.72,
  speed: 44,
  contactDamage: 11,
  attackRange: 0,
  attackCooldownSec: 1.5,
  armorHardness: 0.95,
  knockbackResist: 0.45,
  threatWeight: 2.3,
};

const SCORCH_HEXER_DEF: SimAshlingDef = {
  id: 'scorch-hexer',
  name: '炙喉热蚀',
  archetype: 'spitter',
  hp: 42,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 58,
  contactDamage: 3,
  attackRange: 540,
  attackCooldownSec: 2.65,
  turretHeatOnHit: 9,
  armorHardness: 0.18,
  knockbackResist: 0.15,
  threatWeight: 1.75,
};

const ASH_WARDER_DEF: SimAshlingDef = {
  id: 'ash-warder',
  name: '灰幕护卫',
  archetype: 'armored',
  hp: 72,
  shield: 48,
  shieldDamageReduction: 0.38,
  speed: 38,
  contactDamage: 6,
  attackRange: 0,
  attackCooldownSec: 1.6,
  bulwarkAura: { radius: 135, damageReduction: 0.32 },
  armorHardness: 0.62,
  knockbackResist: 0.4,
  threatWeight: 2.2,
};

const FLARE_SKITTER_DEF: SimAshlingDef = {
  id: 'flare-skitter',
  name: '燃爆疾虫',
  archetype: 'sprinter',
  hp: 26,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 112,
  contactDamage: 14,
  attackRange: 0,
  attackCooldownSec: 0.6,
  turretHeatOnHit: 10,
  selfDestructOnAttack: true,
  armorHardness: 0.12,
  knockbackResist: 0.1,
  threatWeight: 1.55,
};

const CINDER_BROOD_DEF: SimAshlingDef = {
  id: 'cinder-brood',
  name: '灰巢重母',
  archetype: 'splitter',
  hp: 76,
  shield: 55,
  shieldDamageReduction: 0.42,
  speed: 36,
  contactDamage: 12,
  attackRange: 0,
  attackCooldownSec: 1.5,
  splitIntoId: 'cinder-dart',
  splitCount: 2,
  armorHardness: 0.72,
  knockbackResist: 0.5,
  threatWeight: 2.6,
};

const KILN_RAM_DEF: SimAshlingDef = {
  id: 'kiln-ram',
  name: '焦炉撞角',
  archetype: 'crawler',
  hp: 260,
  shield: 0,
  shieldDamageReduction: 0,
  speed: 26,
  contactDamage: 24,
  attackRange: 0,
  attackCooldownSec: 2.1,
  enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
  armorHardness: 0.8,
  knockbackResist: 0.92,
  threatWeight: 3.1,
};

interface SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: RecordingWebGLGraphics;
  fxGfx: RecordingWebGLGraphics;
  hudGfx: RecordingWebGLGraphics;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  visualTimeMs: number;
  hordeSpecialFx: HordeSpecialFxController;
  preStepAsherPool: Array<{
    radius: number;
    splitIntoId: string | undefined;
    splitCount: number;
    selfDestructOnAttack: boolean;
    turretHeatOnHit: number;
    enraged: boolean;
  }>;
  preStepAsherById: Map<number, object>;
  bulwarkEmitterPool: Array<{ id: number; radius: number }>;
  activeBulwarkEmitterCount: number;
  particles: Array<{ active: boolean; kind: string; color: number; alpha: number; x: number; y: number }>;
  tickPendingShakeMag: number;
  soundEngine: {
    playSplitterRupture: () => boolean;
    playSpitterAcidSpit: () => boolean;
    playHeatHexBolt: () => boolean;
    playVolatileDetonate: () => boolean;
    playAsherEnrage: () => boolean;
  };
  cameraShake: {
    addImpulse: (magnitude: number, angle: number, durationMs?: number) => void;
  };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  capturePreStepAsherSnapshots: () => void;
  cycleFlashAccessibility: () => void;
  enterUpgradePhase: () => void;
  startNewRun: (seed: number) => void;
  renderWorld: (alpha: number) => void;
  drawAsher: (
    g: RecordingWebGLGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: 'elite' | 'standard' | 'swarm_lod',
  ) => void;
  drawHordeSpecialFx: (fx: RecordingWebGLGraphics, flashVisible: boolean) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function makePrecisionTurret(overrides: Partial<TurretSpec> = {}): TurretSpec {
  return {
    ...DEFAULT_TURRET_SPEC,
    spreadRad: 0,
    critChance: 0,
    projectileSpeed: 6000,
    fireRate: 12,
    heatPerShot: 0,
    maxHeat: 100,
    coolRate: 0,
    ...overrides,
  };
}

function makeSoloTide(groups: TideConfig['groups']): (t: number) => TideConfig {
  return (tide) => ({
    tide,
    name: `Presentation Tide ${tide}`,
    isBossTide: false,
    intermissionTicks: 0,
    groups,
  });
}

function createMockScene(): { scene: AshtideScene; s: SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneAccess;
  s.worldGfx = new RecordingWebGLGraphics();
  s.fxGfx = new RecordingWebGLGraphics();
  s.hudGfx = new RecordingWebGLGraphics();
  return { scene, s };
}

function makeAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-dragger',
    name: '痂灰蠕者',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 30,
    radius: 15,
    hp: 60,
    maxHp: 60,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 30,
    contactDamage: 5,
    reward: 8,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('6->12 Ashling In-Run Combat Presentation & Rapid-Stream Edge Clamping', () => {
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

  it('1. Generalized Splitter Rupture: cinder-brood triggers 2-way split (skips middle filament), fissure-husk triggers 3-way, custom splitIntoId works via pre-step snapshot', () => {
    const { scene, s } = createMockScene();
    const ruptureAudioSpy = vi.spyOn(s.soundEngine, 'playSplitterRupture');

    // Run real sim through AshtideScene.update() killing a cinder-brood (splitCount=2)
    const broodSpec = makeAsherSpecFromDef(CINDER_BROOD_DEF);
    s.sim = createSimState(8101, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 500 }),
      tideProvider: makeSoloTide([
        { spec: broodSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });

    // Tick 1 spawns cinder-brood; position in engage zone and fire
    scene.update(16, FIXED_DT_MS);
    const brood = s.sim.ashers.find((a) => a.kind === 'cinder-brood')!;
    expect(brood).toBeDefined();
    brood.y = 320;
    s.aimX = brood.x;
    s.aimY = brood.y;
    s.pointerDownLeft = true;

    let killedBrood = false;
    for (let step = 0; step < 12; step += 1) {
      scene.update(100 + step * 17, FIXED_DT_MS);
      if (s.hordeSpecialFx.getActiveSplitsView().length > 0) {
        killedBrood = true;
        break;
      }
    }
    expect(killedBrood).toBe(true);
    expect(ruptureAudioSpy).toHaveBeenCalledTimes(1);
    const twoWay = s.hordeSpecialFx.getActiveSplitsView()[0]!;
    expect(twoWay.splitCount).toBe(2);

    // Render 2-way vs 3-way dark-backed rupture bursts via drawHordeSpecialFx -> 2-way omits middle f1 filament (2 backing + 2 fg = 4 fewer triangles)
    s.fxGfx.clear();
    s.drawHordeSpecialFx(s.fxGfx, true);
    expect(s.fxGfx.strokePathCount).toBe(0);
    const twoWayTriCount = s.fxGfx.triangles.length;
    const twoWayBackTriCount = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015).length;
    const twoWayFgTriCount = twoWayTriCount - twoWayBackTriCount;
    expect(twoWayTriCount).toBeGreaterThan(10);

    // Trigger 3-way fissure-husk rupture and verify exact +4 triangles (+2 backing +2 fg) from the 3rd dark-backed filament
    s.hordeSpecialFx.reset();
    s.sim.ashers = [
      makeAsher(901, 270, 320, {
        kind: 'fissure-husk',
        archetype: 'splitter',
        splitIntoId: 'ash-mite',
        splitCount: 3,
      }),
    ];
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 30,
        targetId: 901,
        kind: 'fissure-husk',
        x: 270,
        y: 320,
        radius: 16,
        angle: -Math.PI / 2,
        overkillDamage: 10,
        isCrit: false,
        isBoss: false,
        isSplit: true,
        reward: 12,
      },
    ]);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(3);
    s.fxGfx.clear();
    s.drawHordeSpecialFx(s.fxGfx, true);
    expect(s.fxGfx.strokePathCount).toBe(0);
    const threeWayBackTriCount = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015).length;
    const threeWayFgTriCount = s.fxGfx.triangles.length - threeWayBackTriCount;
    expect(threeWayBackTriCount).toBe(twoWayBackTriCount + 2);
    expect(threeWayFgTriCount).toBe(twoWayFgTriCount + 2);
    expect(s.fxGfx.triangles.length).toBe(twoWayTriCount + 4);

    // Custom species name with splitIntoId & splitCount=2 works strictly via pre-step snapshot
    s.hordeSpecialFx.reset();
    ruptureAudioSpy.mockClear();
    s.sim.ashers = [
      makeAsher(902, 240, 340, {
        kind: 'custom-pod-carrier',
        archetype: 'crawler',
        splitIntoId: 'ash-mite',
        splitCount: 2,
      }),
    ];
    s.capturePreStepAsherSnapshots();
    s.consumeSimEvents([
      {
        type: 'kill',
        tick: 31,
        targetId: 902,
        kind: 'custom-pod-carrier',
        x: 240,
        y: 340,
        radius: 15,
        angle: -Math.PI / 2,
        overkillDamage: 4,
        isCrit: false,
        isBoss: false,
        isSplit: true,
        reward: 10,
      },
    ]);
    expect(s.hordeSpecialFx.getActiveSplitsView().length).toBe(1);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.splitCount).toBe(2);
    expect(ruptureAudioSpy).toHaveBeenCalledTimes(1);

    s.events.emit('shutdown');
  });

  it('2. Heat-Hex Bolt (scorch-hexer) vs Acid Spit (ember-spitter): variant routing, playHeatHexBolt audio, monotonic orange droplets, and thermal hull cue', () => {
    const { scene, s } = createMockScene();
    const heatAudioSpy = vi.spyOn(s.soundEngine, 'playHeatHexBolt');
    const acidAudioSpy = vi.spyOn(s.soundEngine, 'playSpitterAcidSpit');

    const scorchSpec = makeAsherSpecFromDef(SCORCH_HEXER_DEF);
    s.sim = createSimState(8102, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        { spec: scorchSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });

    scene.update(16, FIXED_DT_MS);
    const hexer = s.sim.ashers[0]!;
    hexer.y = s.sim.world.defenseLineY - (hexer.stopRange ?? 0);
    hexer.rangedCooldownTicks = 1;
    s.pointerDownLeft = false;

    // Trigger ranged heat-hex bolt through real sim step inside scene.update
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    scene.update(33, FIXED_DT_MS);

    expect(heatAudioSpy).toHaveBeenCalledTimes(1);
    expect(acidAudioSpy).not.toHaveBeenCalled();
    const spits = s.hordeSpecialFx.getActiveSpitsView();
    expect(spits.length).toBe(1);
    expect(spits[0]!.variant).toBe('heat');
    expect(spits[0]!.boltColor).toBe(HEAT_SPIT_FLASH_BOLT_COLOR);

    // Droplets spawned in orange-amber 0xfb923c under Flash-ON; strictly monotonic across 0% <= 25% <= 50% <= 100%
    const heatDroplets = s.particles.filter((p) => p.active && p.kind === 'spark' && p.color === 0xfb923c);
    expect(heatDroplets.length).toBe(4);

    const measureDropletLum = (flashEnabled: boolean, flashIntensity: number): number => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.hordeSpecialFx.syncAccessibility(s.accessibility);
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCount).toBe(0);
      const nearHexer = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - hexer.x, cy - (hexer.y + 8)) < 25 && t.color !== 0x0d1015;
      });
      expect(nearHexer.length).toBeGreaterThan(0);
      return Math.max(...nearHexer.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))));
    };

    const l0 = measureDropletLum(false, 0);
    const l25 = measureDropletLum(true, 0.25);
    const l50 = measureDropletLum(true, 0.5);
    const l100 = measureDropletLum(true, 1.0);
    expect(l0).toBeLessThanOrEqual(l25 + 1e-6);
    expect(l25).toBeLessThanOrEqual(l50 + 1e-6);
    expect(l50).toBeLessThanOrEqual(l100 + 1e-6);

    // Flash-OFF spawn emits canonical 0xfb923c launch droplets that remap live to muted amber 0xd98632 (WCAG 3.16:1 over #25282f) & non-flash heat bolt color
    for (const p of s.particles) p.active = false;
    s.hordeSpecialFx.reset();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    hexer.rangedCooldownTicks = 1;
    scene.update(60, FIXED_DT_MS);
    expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.boltColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
    expect(s.particles.filter((p) => p.active && p.color === 0xfb923c).length).toBe(4);
    s.fxGfx.clear();
    s.renderWorld(1);
    expect(s.fxGfx.triangles.filter((t) => t.color === 0xd98632).length).toBeGreaterThanOrEqual(8);

    // Acid ember-spitter still routes to variant='acid' & playSpitterAcidSpit()
    s.hordeSpecialFx.reset();
    heatAudioSpy.mockClear();
    acidAudioSpy.mockClear();
    const acidSpitter = makeAsher(955, 220, 260, {
      kind: 'ember-spitter',
      archetype: 'spitter',
    });
    s.sim.ashers = [acidSpitter];
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 40,
        targetId: acidSpitter.id,
        damage: 4,
        remainingHp: 480,
        sourceX: acidSpitter.x,
        sourceY: acidSpitter.y,
      },
    ]);
    expect(acidAudioSpy).toHaveBeenCalledTimes(1);
    expect(heatAudioSpy).not.toHaveBeenCalled();
    expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.variant).toBe('acid');

    s.events.emit('shutdown');
  });

  it('3. Volatile Self-Destruct (flare-skitter): triggers detonation FX + playVolatileDetonate without stacking shakes, renders dual rings + ember shards + pulsing dorsal core', () => {
    const { scene, s } = createMockScene();
    const detonateAudioSpy = vi.spyOn(s.soundEngine, 'playVolatileDetonate');
    const shakeSpy = vi.spyOn(s.cameraShake, 'addImpulse');

    const skitterSpec = makeAsherSpecFromDef(FLARE_SKITTER_DEF);
    const bystanderSpec = makeAsherSpecFromDef(SLAG_AEGIS_DEF);
    s.sim = createSimState(8103, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 500,
      turretSpec: makePrecisionTurret({ maxHeat: 100, coolRate: 0 }),
      tideProvider: makeSoloTide([
        { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
        { spec: bystanderSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X + 90] },
      ]),
    });

    scene.update(16, FIXED_DT_MS);
    const skitter = s.sim.ashers.find((a) => a.kind === 'flare-skitter')!;
    const bystander = s.sim.ashers.find((a) => a.kind === 'slag-aegis')!;
    bystander.y = 220;
    expect(skitter.selfDestructOnAttack).toBe(true);
    expect(skitter.turretHeatOnHit).toBe(10);

    // Verify full-detail volatile dorsal core (WCAG >= 3.0:1, steady Flash-OFF, monotonic 0/25/50/100%, 0 strokePath)
    skitter.y = 400;
    const sampleCoreLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fOn, flashIntensity: fInt };
      s.visualTimeMs = 138; // near peak of 1.8 Hz pulse
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, skitter, skitter.x, skitter.y, 1, 'standard');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const coreTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - skitter.x, cy - (skitter.y - skitter.radius * 0.08)) < 10 && t.color !== 0x1b1412 && t.color !== 0x1b1f27 && t.color !== 0x2c313c && t.color !== 0xf59e0b;
      });
      expect(coreTris.length).toBeGreaterThan(0);
      for (const tri of coreTris) {
        expect(contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      sampleCoreLums.push(
        Math.max(...coreTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < sampleCoreLums.length; i += 1) {
      expect(sampleCoreLums[i]!).toBeGreaterThanOrEqual(sampleCoreLums[i - 1]! - 1e-6);
    }

    // Now move flare-skitter 0.5px from defense line -> breaches & self-destructs on next update()
    skitter.y = DEFENSE_LINE_Y - 0.5;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.pointerDownLeft = false;
    shakeSpy.mockClear();
    scene.update(50, FIXED_DT_MS);

    expect(detonateAudioSpy).toHaveBeenCalledTimes(1);
    const dets = s.hordeSpecialFx.getActiveVolatileDetonationsView();
    expect(dets.length).toBe(1);
    expect(dets[0]!.hasHeatSpike).toBe(true);
    expect(dets[0]!.ringColor).toBe(VOLATILE_DETONATE_FLASH_RING_COLOR);

    // Camera shake bounded strictly to single turret_hit preset (zero double-stacking)
    expect(shakeSpy).toHaveBeenCalledTimes(1);
    expect(shakeSpy.mock.calls[0]![0]).toBeLessThanOrEqual(SHAKE_IMPULSE_PRESETS.turret_hit.magnitude + 1e-6);

    // Render detonation burst across 0/25/50/100%: zero strokePath, WCAG >= 3.0:1, monotonic luminance
    const burstLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fOn, flashIntensity: fInt };
      s.hordeSpecialFx.syncAccessibility(s.accessibility);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, fOn && fInt > 0);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(20);
      const primaryTris = s.fxGfx.triangles.filter((t) => t.alpha >= 0.55 && t.color !== 0x0d1015);
      const coreGlowTris = s.fxGfx.triangles.filter((t) => t.alpha < 0.55 && t.color !== 0x0d1015);
      expect(primaryTris.length).toBeGreaterThanOrEqual(24);
      if (!fOn) {
        expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.ringColor).toBe(
          VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
        );
        expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.coreAlpha).toBe(0);
        expect(coreGlowTris.length).toBe(0);
      } else {
        expect(coreGlowTris.length).toBeGreaterThan(0);
        for (const ct of coreGlowTris) {
          expect(ct.alpha).toBeLessThanOrEqual(0.55 + 1e-6);
        }
      }
      for (const t of primaryTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      burstLums.push(
        Math.max(...primaryTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < burstLums.length; i += 1) {
      expect(burstLums[i]!).toBeGreaterThanOrEqual(burstLums[i - 1]! - 1e-6);
    }

    s.events.emit('shutdown');
  });

  it('4. Enrage Ignition (kiln-ram): fires once on <=50% HP transition with playAsherEnrage, renders ignition vents + trailing wake chevrons + furnace vents', () => {
    const { scene, s } = createMockScene();
    const enrageAudioSpy = vi.spyOn(s.soundEngine, 'playAsherEnrage');

    const ramSpec = makeAsherSpecFromDef(KILN_RAM_DEF);
    s.sim = createSimState(8104, {
      totalTides: 1,
      enableUpgrades: false,
      turretSpec: makePrecisionTurret({ damage: 60 }),
      tideProvider: makeSoloTide([
        { spec: ramSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });

    scene.update(16, FIXED_DT_MS);
    const ram = s.sim.ashers[0]!;
    ram.y = 320;
    s.aimX = ram.x;
    s.aimY = ram.y;
    s.pointerDownLeft = true;

    // Damage kiln-ram down to <= 50% HP (260 -> 200 -> 140 -> 80) across real update() ticks
    let ticks = 0;
    while (!ram.enraged && ticks < 40) {
      s.sim.turret.fireCooldown = 0;
      scene.update(100 + ticks * 17, FIXED_DT_MS);
      ticks += 1;
    }
    expect(ram.enraged).toBe(true);
    expect(enrageAudioSpy).toHaveBeenCalledTimes(1);
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView().length).toBe(1);
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(
      ENRAGE_IGNITION_FLASH_RING_COLOR,
    );

    // Additional hit while already enraged must NOT re-trigger enrage ignition or audio
    s.hordeSpecialFx.reset();
    s.sim.turret.fireCooldown = 0;
    for (let k = 0; k < 4; k += 1) {
      scene.update(900 + k * 17, FIXED_DT_MS);
    }
    expect(enrageAudioSpy).toHaveBeenCalledTimes(1);
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView().length).toBe(0);

    // Render EnrageIgnitionPulse across 0/25/50/100%: zero strokePath, WCAG >= 3.0:1, monotonic
    s.hordeSpecialFx.triggerEnrageIgnition(ram.x, ram.y, ram.radius, DEFAULT_ACCESSIBILITY);
    const enrageFxLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fOn, flashIntensity: fInt };
      s.hordeSpecialFx.syncAccessibility(s.accessibility);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, fOn && fInt > 0);
      expect(s.fxGfx.strokePathCount).toBe(0);
      expect(s.fxGfx.triangles.length).toBeGreaterThan(20);
      const darkBackingTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      const primaryTris = s.fxGfx.triangles.filter((t) => t.alpha >= 0.55 && t.color !== 0x0d1015);
      const coreGlowTris = s.fxGfx.triangles.filter((t) => t.alpha < 0.55 && t.color !== 0x0d1015);
      expect(darkBackingTris.length).toBeGreaterThanOrEqual(40);
      expect(primaryTris.length).toBeGreaterThanOrEqual(24);
      if (!fOn) {
        expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!.ringColor).toBe(
          ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
        );
        expect(coreGlowTris.length).toBe(0);
      } else {
        expect(coreGlowTris.length).toBeGreaterThan(0);
        for (const ct of coreGlowTris) {
          expect(ct.alpha).toBeLessThanOrEqual(0.55 + 1e-6);
        }
      }
      for (const t of primaryTris) {
        expect(contrastRatioHex(t.color, t.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      enrageFxLums.push(
        Math.max(...primaryTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < enrageFxLums.length; i += 1) {
      expect(enrageFxLums[i]!).toBeGreaterThanOrEqual(enrageFxLums[i - 1]! - 1e-6);
    }

    // Full-detail enraged kiln-ram hull renders twin trailing wake chevrons (above cy - r) & furnace vents
    const wakeLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fOn, flashIntensity: fInt };
      s.visualTimeMs = 143;
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, ram, 270, 360, 1, 'standard');
      expect(s.worldGfx.strokePathCount).toBe(0);
      const wakeTris = s.worldGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 < 360 - ram.radius * 1.05);
      expect(wakeTris.length).toBeGreaterThanOrEqual(8); // 2 chevrons * 2 arms * 2 tris
      for (const wt of wakeTris) {
        expect(contrastRatioHex(wt.color, wt.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }
      wakeLums.push(
        Math.max(...wakeTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))),
      );
    }
    for (let i = 1; i < wakeLums.length; i += 1) {
      expect(wakeLums[i]!).toBeGreaterThanOrEqual(wakeLums[i - 1]! - 1e-6);
    }

    s.events.emit('shutdown');
  });

  it('5. Bulwark Aura (ash-warder): ground ring under ashers, ff69087 TOP_ENGAGE_Y sim guard, member rim sheen (no self-sheen/no out-of-range/no Boss), WCAG & monotonicity', () => {
    const { s } = createMockScene();
    const warderSpec = makeAsherSpecFromDef(ASH_WARDER_DEF);
    const auraR = warderSpec.bulwarkAura!.radius; // ~101.25px

    const warder = makeAsher(501, 270, 360, {
      kind: 'ash-warder',
      archetype: 'armored',
      radius: 17,
      shield: 48,
      maxShield: 48,
      bulwarkAura: warderSpec.bulwarkAura,
    });
    const allyIn = makeAsher(502, 270 + auraR * 0.6, 360, { kind: 'ash-dragger', radius: 15 });
    const allyOut = makeAsher(503, 270 + auraR + 30, 360, { kind: 'ash-dragger', radius: 15 });

    // A. Offscreen guard (y + radius <= TOP_ENGAGE_Y): ZERO aura ring and ZERO member sheen!
    warder.y = TOP_ENGAGE_Y - warder.radius;
    allyIn.y = warder.y + 10;
    s.sim.ashers = [warder, allyIn];
    s.worldGfx.clear();
    s.renderWorld(1);
    expect(s.activeBulwarkEmitterCount).toBe(0);
    expect(s.worldGfx.strokePathCount).toBe(0);

    // B. Engaged on road (y + radius > TOP_ENGAGE_Y): ground ring rendered UNDER ashers + member sheen ONLY on allyIn
    warder.y = 360;
    allyIn.y = 360;
    allyOut.y = 360;
    s.sim.ashers = [warder, allyIn, allyOut];

    const ringLums: number[] = [];
    const sheenLums: number[] = [];
    for (const [fOn, fInt] of [
      [false, 0],
      [true, 0.25],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: fOn, flashIntensity: fInt };
      s.visualTimeMs = 185; // peak of 1.35 Hz pulse
      s.worldGfx.clear();
      s.renderWorld(1);
      expect(s.activeBulwarkEmitterCount).toBe(1);
      expect(s.worldGfx.strokePathCount).toBe(0);

      // Soft aura disc alpha must stay strictly <= 0.14
      const softDiscTris = s.worldGfx.triangles.filter((t) => t.alpha > 0.01 && t.alpha <= 0.141);
      expect(softDiscTris.length).toBeGreaterThanOrEqual(20);
      const maxSoftDiscOrder = Math.max(...softDiscTris.map((t) => t.order));

      // Ground ring triangles sit at radial distance ~auraR around warder (270, 360), drawn AFTER the soft aura disc
      // (excluding pre-pass aim sightline dashes crossing x=270) and BEFORE asher hull triangles
      const ringTris = s.worldGfx.triangles.filter((t) => {
        if (t.order <= maxSoftDiscOrder) return false;
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(Math.hypot(cx - 270, cy - 360) - auraR) < 4 && t.alpha >= 0.6;
      });
      expect(ringTris.length).toBeGreaterThanOrEqual(24);
      for (const rt of ringTris) {
        expect(contrastRatioHex(rt.color, rt.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }

      // Member sheen top arc/chevron sits above allyIn (cy - r - 4..9), NOT on allyOut and NOT on solo warder
      const allyInSheenTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - allyIn.x) < 18 && cy < allyIn.y - allyIn.radius - 1 && cy > allyIn.y - allyIn.radius - 12 && t.alpha >= 0.6;
      });
      expect(allyInSheenTris.length).toBeGreaterThanOrEqual(8);
      for (const st of allyInSheenTris) {
        expect(contrastRatioHex(st.color, st.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
      }

      // Verify ground ring order < allyIn sheen order (ground ring is drawn UNDER ashers)
      const maxRingOrder = Math.max(...ringTris.map((t) => t.order));
      const minSheenOrder = Math.min(...allyInSheenTris.map((t) => t.order));
      expect(maxRingOrder).toBeLessThan(minSheenOrder);

      // Out-of-range allyOut has ZERO cyan top rim sheen
      const allyOutSheenTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - allyOut.x) < 18 && cy < allyOut.y - allyOut.radius - 1 && cy > allyOut.y - allyOut.radius - 12 && t.alpha >= 0.6 && (t.color === 0x60bcd8 || t.color === 0x7dd3fc || (t.color & 0xff) > 200);
      });
      expect(allyOutSheenTris.length).toBe(0);

      // Solo warder emitter itself must NOT receive the 12+ triangle ally rim sheen arc (only its own small emitter crest)
      const warderSelfSheenTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - warder.x) < 18 && cy < warder.y - warder.radius - 1 && cy > allyIn.y - allyIn.radius - 12 && cy > warder.y - warder.radius - 12 && t.alpha >= 0.6 && (t.color === 0x60bcd8 || t.color === 0x7dd3fc || (t.color & 0xff) > 200);
      });
      expect(warderSelfSheenTris.length).toBeLessThan(allyInSheenTris.length);

      ringLums.push(Math.max(...ringTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))));
      sheenLums.push(Math.max(...allyInSheenTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX)))));
    }

    // Verify Bosses inside bulwarkAura radius do NOT trigger isProtectedByBulwarkEmitter
    const bossInsideAura = makeAsher(909, 290, 360, {
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      radius: 38,
    });
    expect(
      (s as unknown as { isProtectedByBulwarkEmitter: (a: Asher) => boolean }).isProtectedByBulwarkEmitter(
        bossInsideAura,
      ),
    ).toBe(false);
    expect(
      (s as unknown as { isProtectedByBulwarkEmitter: (a: Asher) => boolean }).isProtectedByBulwarkEmitter(
        warder,
      ),
    ).toBe(false);
    expect(
      (s as unknown as { isProtectedByBulwarkEmitter: (a: Asher) => boolean }).isProtectedByBulwarkEmitter(
        allyIn,
      ),
    ).toBe(true);

    for (let i = 1; i < ringLums.length; i += 1) {
      expect(ringLums[i]!).toBeGreaterThanOrEqual(ringLums[i - 1]! - 1e-6);
      expect(sheenLums[i]!).toBeGreaterThanOrEqual(sheenLums[i - 1]! - 1e-6);
    }

    s.events.emit('shutdown');
  });

  it('6. Slag-Aegis front tower-shield slab & swarm_lod 6->12 capability flag routing (zero strokePath, WCAG >= 3.0:1)', () => {
    const { s } = createMockScene();
    const aegisSpec = makeAsherSpecFromDef(SLAG_AEGIS_DEF);
    const aegis = makeAsher(601, 270, 360, {
      kind: 'slag-aegis',
      archetype: 'armored',
      radius: aegisSpec.radius,
      hp: aegisSpec.maxHp,
      maxHp: aegisSpec.maxHp,
      shield: aegisSpec.maxShield,
      maxShield: aegisSpec.maxShield,
    });

    // Full-detail slag-aegis draws curved dark-steel (0x1e293b) + bright cyan outer rim (0x67e8f9) front slab
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, aegis, 270, 360, 1, 'elite');
    expect(s.worldGfx.strokePathCount).toBe(0);
    const darkSlabTris = s.worldGfx.triangles.filter((t) => t.color === 0x1e293b && (t.y0 + t.y1 + t.y2) / 3 > 360 + aegis.radius * 0.5);
    const cyanEdgeTris = s.worldGfx.triangles.filter((t) => t.color === 0x67e8f9 && (t.y0 + t.y1 + t.y2) / 3 > 360 + aegis.radius * 0.5);
    expect(darkSlabTris.length).toBeGreaterThanOrEqual(12);
    expect(cyanEdgeTris.length).toBeGreaterThanOrEqual(12);
    expect(contrastRatioHex(0x67e8f9, 0.95, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatioHex(0x67e8f9, 0.95, 0x1e293b)).toBeGreaterThanOrEqual(3.0);

    // When shield breaks (shield === 0), front tower-shield slab is no longer rendered
    aegis.shield = 0;
    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, aegis, 270, 360, 1, 'elite');
    expect(s.worldGfx.triangles.filter((t) => t.color === 0x67e8f9).length).toBe(0);

    // swarm_lod routes all capability flags cleanly with zero strokePath
    const lodCases: ReadonlyArray<{ readonly asher: Asher; readonly expectedEye: number }> = [
      { asher: makeAsher(701, 200, 200, { kind: 'kiln-ram', archetype: 'crawler', enraged: true }), expectedEye: 0xfde047 },
      { asher: makeAsher(702, 220, 200, { kind: 'custom-warder', archetype: 'armored', bulwarkAura: { radius: 90, damageReduction: 0.3 } }), expectedEye: 0x67e8f9 },
      { asher: makeAsher(703, 240, 200, { kind: 'custom-skitter', archetype: 'sprinter', selfDestructOnAttack: true }), expectedEye: 0xfdba74 },
      { asher: makeAsher(704, 260, 200, { kind: 'custom-hexer', archetype: 'spitter', turretHeatOnHit: 9 }), expectedEye: 0xfb923c },
      { asher: makeAsher(705, 280, 200, { kind: 'slag-aegis', archetype: 'armored', shield: 150, maxShield: 190 }), expectedEye: 0xfde68a },
    ];
    for (const c of lodCases) {
      s.worldGfx.clear();
      s.drawAsher(s.worldGfx, c.asher, c.asher.x, c.asher.y, 120, 'swarm_lod');
      expect(s.worldGfx.strokePathCount).toBe(0);
      expect(s.worldGfx.fillRects.some((r) => r.color === c.expectedEye)).toBe(true);
    }

    s.events.emit('shutdown');
  });

  it('7. [B] instant syncAccessibility, all 4 lifecycle resets, and zero-GC steady-state snapshot/emitter pooling', () => {
    const { scene, s } = createMockScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    // Populate all 4 hordeSpecialFx pools while Flash is ON
    s.hordeSpecialFx.triggerSpitterAttack(200, 180, 270, 820, s.accessibility, 'heat');
    s.hordeSpecialFx.triggerSplitterRupture(240, 320, 16, s.accessibility, 2);
    s.hordeSpecialFx.triggerVolatileDetonation(280, 380, 16, s.accessibility, 10);
    s.hordeSpecialFx.triggerEnrageIgnition(310, 410, 18, s.accessibility);

    // Cycle [B]: 100% -> 50% -> OFF without advancing elapsed time
    s.cycleFlashAccessibility();
    expect(s.accessibility.flashIntensity).toBe(0.5);
    s.cycleFlashAccessibility();
    expect(s.accessibility.flashEnabled).toBe(false);
    expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.coreAlpha).toBe(0);
    expect(s.hordeSpecialFx.getActiveSplitsView()[0]!.coreAlpha).toBe(0);
    expect(s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!.coreAlpha).toBe(0);
    expect(s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!.coreAlpha).toBe(0);

    // Zero-GC steady-state identity reuse for preStepAsherPool & bulwarkEmitterPool
    s.sim.ashers = [
      makeAsher(801, 270, 320, { kind: 'ash-warder', bulwarkAura: { radius: 100, damageReduction: 0.32 } }),
      makeAsher(802, 290, 340, { kind: 'kiln-ram', enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 }, enraged: false }),
    ];
    s.capturePreStepAsherSnapshots();
    s.renderWorld(1);
    const snapRef0 = s.preStepAsherPool[0];
    const snapRef1 = s.preStepAsherPool[1];
    const emRef0 = s.bulwarkEmitterPool[0];
    const snapPoolLen = s.preStepAsherPool.length;
    const emPoolLen = s.bulwarkEmitterPool.length;

    for (let f = 0; f < 10; f += 1) {
      s.capturePreStepAsherSnapshots();
      s.renderWorld(1);
    }
    expect(s.preStepAsherPool.length).toBe(snapPoolLen);
    expect(s.bulwarkEmitterPool.length).toBe(emPoolLen);
    expect(s.preStepAsherPool[0]).toBe(snapRef0);
    expect(s.preStepAsherPool[1]).toBe(snapRef1);
    expect(s.bulwarkEmitterPool[0]).toBe(emRef0);

    // Lifecycle resets: victory/defeat, enterUpgradePhase, startNewRun, handleSceneCleanup all clear preStepAsherById & activeBulwarkEmitterCount
    expect(s.preStepAsherById.size).toBe(2);
    expect(s.activeBulwarkEmitterCount).toBe(1);
    s.enterUpgradePhase();
    expect(s.preStepAsherById.size).toBe(0);
    expect(s.activeBulwarkEmitterCount).toBe(0);

    // Victory/defeat transition inside update() clears preStepAsherById & activeBulwarkEmitterCount
    const skitterSpec = makeAsherSpecFromDef(FLARE_SKITTER_DEF);
    s.sim = createSimState(8106, {
      totalTides: 1,
      enableUpgrades: false,
      maxHp: 10,
      turretSpec: makePrecisionTurret(),
      tideProvider: makeSoloTide([
        { spec: skitterSpec, count: 1, spawnIntervalTicks: 1, startDelayTicks: 0, laneX: [TURRET_X] },
      ]),
    });
    scene.update(16, FIXED_DT_MS);
    const solo = s.sim.ashers[0]!;
    solo.y = DEFENSE_LINE_Y - 0.5;
    s.pointerDownLeft = false;
    scene.update(40, FIXED_DT_MS);
    expect(s.sim.phase).toBe('defeat');
    expect(s.preStepAsherById.size).toBe(0);
    expect(s.activeBulwarkEmitterCount).toBe(0);

    s.sim.ashers = [makeAsher(804, 270, 320, { bulwarkAura: { radius: 90, damageReduction: 0.3 } })];
    s.capturePreStepAsherSnapshots();
    s.renderWorld(1);
    expect(s.preStepAsherById.size).toBeGreaterThan(0);
    s.startNewRun(8105);
    expect(s.preStepAsherById.size).toBe(0);
    expect(s.activeBulwarkEmitterCount).toBe(0);

    s.sim.ashers = [makeAsher(803, 270, 320, { bulwarkAura: { radius: 90, damageReduction: 0.3 } })];
    s.capturePreStepAsherSnapshots();
    s.renderWorld(1);
    expect(s.preStepAsherById.size).toBe(1);
    expect(s.activeBulwarkEmitterCount).toBe(1);
    s.events.emit('shutdown');
    expect(s.preStepAsherById.size).toBe(0);
    expect(s.activeBulwarkEmitterCount).toBe(0);
  });

  it('8. rapid_stream aim preview clamps left/right dynamic bloom brackets inside road guardrails without disturbing center clearance', () => {
    const baseInput = (overrides: Partial<TurretAimPreviewInput>): TurretAimPreviewInput => ({
      delivery: 'rapid_stream',
      turretX: TURRET_X,
      turretY: DEFENSE_LINE_Y,
      aimX: TURRET_X,
      aimY: 380,
      aimAngle: -Math.PI / 2,
      roadLeft: ROAD_LEFT,
      roadRight: ROAD_RIGHT,
      topEngageY: TOP_ENGAGE_Y,
      defenseLineY: DEFENSE_LINE_Y,
      heatRatio: 1.0,
      heatSpreadRad: 0.09,
      range: 900,
      optimalRangeMax: 270,
      blastRadius: 70,
      inRedline: false,
      overheated: false,
      flashVisible: true,
      flashIntensity: 1.0,
      timeMs: 250,
      ...overrides,
    });

    // Across left/right road edges, corners, lower-edge steep angles, heat levels 0 / 0.5 / 1.0, and normal/overheated:
    // 1. Every drawn bracket vertex stays strictly inside [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y - 6];
    // 2. No clipped wall-side bracket intrudes into the generic r=10px reticle (minClear >= 13.4px) or r=18px overheat ring (minClear >= 21.4px);
    // 3. At least the in-road opposite bracket renders cleanly (6 triangles) and center aim renders both brackets (12 triangles).
    for (const aimY of [TOP_ENGAGE_Y, 380, 700]) {
      for (const edgeX of [ROAD_LEFT, ROAD_LEFT + 6, ROAD_LEFT + 10, TURRET_X, ROAD_RIGHT - 10, ROAD_RIGHT - 6, ROAD_RIGHT]) {
        for (const heatRatio of [0, 0.5, 1.0]) {
          for (const overheated of [false, true]) {
            const g = new RecordingWebGLGraphics();
            const aimAngle = Math.atan2(aimY - DEFENSE_LINE_Y, edgeX - TURRET_X);
            drawTurretAimPreview(g, baseInput({ aimX: edgeX, aimY, aimAngle, heatRatio, overheated }));
            expect(g.strokePathCount).toBe(0);
            if (edgeX === TURRET_X && aimY === 380) {
              expect(g.triangles.length).toBe(12);
            } else {
              expect(g.triangles.length).toBeGreaterThanOrEqual(6);
            }

            const minClearR = overheated ? 21.3 : 13.3;
            for (const t of g.triangles) {
              for (const x of [t.x0, t.x1, t.x2]) {
                expect(x, `x=${x} out of road at aim=(${edgeX},${aimY}) heat=${heatRatio} oh=${overheated}`).toBeGreaterThanOrEqual(ROAD_LEFT);
                expect(x, `x=${x} out of road at aim=(${edgeX},${aimY}) heat=${heatRatio} oh=${overheated}`).toBeLessThanOrEqual(ROAD_RIGHT);
              }
              for (const y of [t.y0, t.y1, t.y2]) {
                expect(y, `y=${y} out of road at aim=(${edgeX},${aimY}) heat=${heatRatio} oh=${overheated}`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y);
                expect(y, `y=${y} out of road at aim=(${edgeX},${aimY}) heat=${heatRatio} oh=${overheated}`).toBeLessThanOrEqual(DEFENSE_LINE_Y - 6);
              }
              const cx = (t.x0 + t.x1 + t.x2) / 3;
              const cy = (t.y0 + t.y1 + t.y2) / 3;
              const dist = Math.hypot(cx - edgeX, cy - aimY);
              expect(
                dist,
                `bracket centroid dist=${dist.toFixed(2)} < ${minClearR} at aim=(${edgeX},${aimY}) heat=${heatRatio} oh=${overheated}`,
              ).toBeGreaterThanOrEqual(minClearR);
            }
          }
        }
      }
    }
  });

  it('9. Naming & code hygiene gate across touched presentation files', () => {
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    const previewSrc = readFileSync(resolve(process.cwd(), 'src/render/turretAimPreview.ts'), 'utf8');
    const hordeFxSrc = readFileSync(resolve(process.cwd(), 'src/render/hordeSpecialFx.ts'), 'utf8');

    for (const [name, src] of [
      ['src/game/AshtideScene.ts', sceneSrc],
      ['src/render/turretAimPreview.ts', previewSrc],
      ['src/render/hordeSpecialFx.ts', hordeFxSrc],
    ] as const) {
      expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g), `${name} forbidden naming`).toBeNull();
      expect(src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g), `${name} forbidden pragmas/rng`).toBeNull();
      expect(src.match(/:\s*any\b|\bas\s+any\b/g), `${name} forbidden any`).toBeNull();
    }
  });
});
