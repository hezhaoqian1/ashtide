import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARMOR_DEFLECT_BACKING_HEX,
  ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
  ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
  ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
  ARMOR_DEFLECT_REDLINE_FLASH_HEX,
  ARMOR_DEFLECT_STEEL_FLASH_HEX,
  ARMOR_DEFLECT_STEEL_STEADY_HEX,
  ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE,
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type ArmorDeflectFxPool,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  hashSimState,
  type Asher,
  type HitEvent,
  type Projectile,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Recording Canvas2D (no fillTriangle) & WebGL Graphics Spies
// ---------------------------------------------------------------------------

interface RecordedPoly {
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

class RecordingCanvas2DGraphics {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public fillPolys: RecordedPoly[] = [];
  public fillRectCalls = 0;
  public strokePathCalls = 0;
  public nonFiniteArgs = 0;
  private curPoints: Array<readonly [number, number]> = [];

  protected checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i]!)) {
        this.nonFiniteArgs += 1;
      }
    }
  }

  public clear(): this {
    this.fillPolys.length = 0;
    this.fillRectCalls = 0;
    this.strokePathCalls = 0;
    this.nonFiniteArgs = 0;
    this.curPoints = [];
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.checkFinite(color, alpha);
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.checkFinite(width, color, alpha);
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    this.fillRectCalls += 1;
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.checkFinite(x, y, w, h);
    return this;
  }
  public beginPath(): this {
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPolys.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class RecordingWebGLGraphics extends RecordingCanvas2DGraphics {
  public fillTris: RecordedTri[] = [];

  public override clear(): this {
    super.clear();
    this.fillTris.length = 0;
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
    this.fillTris.push({
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: [
        [x0, y0],
        [x1, y1],
        [x2, y2],
      ],
    });
    return this;
  }
}

const ARMOR_DEFLECT_COLORS = new Set<number>([
  ARMOR_DEFLECT_BACKING_HEX,
  ARMOR_DEFLECT_STEEL_STEADY_HEX,
  ARMOR_DEFLECT_STEEL_FLASH_HEX,
  ARMOR_DEFLECT_REDLINE_FLASH_HEX,
  ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX,
  ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
]);

// ---------------------------------------------------------------------------
// Headless Phaser Scene Mock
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
    public width = 64;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public style: Record<string, unknown>;
    public constructor(x: number, y: number, text: string, style: Record<string, unknown> = {}) {
      this.x = x;
      this.y = y;
      this.text = text;
      this.style = { ...style };
    }
    public setOrigin(): this {
      return this;
    }
    public setDepth(d: number): this {
      this.depth = d;
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(v: boolean): this {
      this.visible = v;
      return this;
    }
    public setPosition(x: number, y: number): this {
      this.x = x;
      this.y = y;
      return this;
    }
    public setText(t: string): this {
      this.text = t;
      return this;
    }
    public setColor(): this {
      return this;
    }
    public setAlpha(a = 1): this {
      this.alpha = a;
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setRotation(): this {
      return this;
    }
    public setResolution(): this {
      return this;
    }
    public setStyle(s: Record<string, unknown>): this {
      this.style = { ...this.style, ...s };
      return this;
    }
    public setWordWrapWidth(): this {
      return this;
    }
    public setLineSpacing(): this {
      return this;
    }
    public setFontSize(): this {
      return this;
    }
    public setStroke(): this {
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
    public setScrollFactor(): this {
      return this;
    }
    public setVisible(): this {
      return this;
    }
    public setPosition(): this {
      return this;
    }
    public setAlpha(): this {
      return this;
    }
    public setScale(): this {
      return this;
    }
    public setTexture(): this {
      return this;
    }
    public setDisplaySize(): this {
      return this;
    }
    public destroy(): void {}
  }

  class StubGraphics {
    public setDepth(): this {
      return this;
    }
    public setScrollFactor(): this {
      return this;
    }
    public clear(): this {
      return this;
    }
    public fillStyle(): this {
      return this;
    }
    public lineStyle(): this {
      return this;
    }
    public fillRect(): this {
      return this;
    }
    public strokeRect(): this {
      return this;
    }
    public fillTriangle(): this {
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
    public strokePath(): this {
      return this;
    }
    public fillPath(): this {
      return this;
    }
    public generateTexture(): this {
      return this;
    }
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
      activePointer: {
        x: 270,
        y: 420,
        leftButtonDown: () => false,
        rightButtonDown: () => false,
      },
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
          ONE: 49,
          TWO: 50,
          THREE: 51,
          FOUR: 52,
          FIVE: 53,
          SIX: 54,
          R: 82,
          M: 77,
          V: 86,
          B: 66,
          SPACE: 32,
          Q: 81,
          E: 69,
          H: 72,
          ESC: 27,
          ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface ArmorDeflectSceneAccess {
  sim: SimState;
  worldGfx: unknown;
  fxGfx: unknown;
  hudGfx: unknown;
  accessibility: AccessibilitySettings | null;
  armoryOpen: boolean;
  climaxVictoryTriggeredThisRun: boolean;
  openArmory: () => void;
  enterBossIntroPhase: () => void;
  resetClimaxVictoryOutroState: () => void;
  cycleFlashAccessibility: () => void;
  cycleShakeAccessibility: () => void;
  armorDeflectFxPool: ArmorDeflectFxPool;
  armorDeflectInputScratch: Record<string, unknown>;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossPresentation: {
    getState: () => { bar: { visible: boolean; alpha: number } };
  };
  particles: Array<{ active: boolean; kind: string; color: number }>;
  impactRings: Array<{ active: boolean; color: number; startRadius: number; endRadius: number }>;
  soundEngine: {
    playShieldBlockClang: () => boolean;
    playHit: (opts: unknown) => boolean;
  };
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  renderInterp: { snap: (sim: SimState) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, frozenDtMs: number) => void;
  renderWorld: (alpha?: number) => void;
  update: (time: number, delta: number) => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed: number, preserveSuppressedPointers?: boolean) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(turretQuery = ''): {
  readonly s: ArmorDeflectSceneAccess;
  readonly wglFx: RecordingWebGLGraphics;
  readonly c2dFx: RecordingCanvas2DGraphics;
} {
  if (turretQuery.length > 0) {
    (window as unknown as { location: { search: string } }).location.search = turretQuery;
  }
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as ArmorDeflectSceneAccess;
  const wglFx = new RecordingWebGLGraphics();
  const c2dFx = new RecordingCanvas2DGraphics();
  s.worldGfx = new RecordingWebGLGraphics();
  s.fxGfx = wglFx;
  s.hudGfx = new RecordingWebGLGraphics();
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.aimX = 270;
  s.aimY = 420;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  s.bossBarBoundsApplied = false;
  s.bossLawBadgeVisible = false;
  s.renderInterp.snap(s.sim);
  return { s, wglFx, c2dFx };
}

function makeArmoredAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'slag-carapace',
    name: '炉壳重卫',
    archetype: 'warden',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 24,
    radius: 21,
    hp: 260,
    maxHp: 260,
    shield: 0,
    maxShield: 0,
    armor: 26,
    hardness: 0.85,
    speed: 24,
    contactDamage: 16,
    reward: 16,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeSlagAegis(id: number, x: number, y: number, shield: number, hp = 140): Asher {
  return {
    id,
    kind: 'slag-aegis',
    name: '炉盾前卫',
    archetype: 'warden',
    isBoss: false,
    formIndex: 0,
    x,
    y,
    vx: 0,
    vy: 26,
    radius: 21,
    hp,
    maxHp: hp,
    shield,
    maxShield: Math.max(shield, 80),
    armor: 22,
    hardness: 0.9,
    speed: 26,
    contactDamage: 14,
    reward: 14,
    hitFlashMs: 0,
    shieldBlocksPierce: true,
    shieldDamageReduction: 0.25,
  };
}

function makeLinearProjectile(
  id: number,
  x: number,
  y: number,
  vy: number,
  pierceLeft: number,
  damage = 38,
): Projectile {
  return {
    id,
    weaponId: 'ridgebreaker',
    delivery: 'pierce_slug',
    x,
    y,
    prevX: x,
    prevY: y,
    vx: 0,
    vy,
    radius: 7,
    damage,
    baseDamage: damage,
    isCrit: false,
    inRedline: false,
    pierceLeft,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 40,
    maxLifeTicks: 40,
    hitIds: [],
    armorShredRatio: 0,
    armorPierceRatio: 0,
    shieldDamageMult: 1,
    impactKnockbackPx: 0,
    slowRatio: 0,
    slowDurationTicks: 0,
  } as unknown as Projectile;
}

function makeHitEvent(overrides: Partial<HitEvent> = {}): HitEvent {
  return {
    type: 'hit',
    tick: 10,
    targetId: 5001,
    x: 270,
    y: 420,
    damage: 18,
    isCrit: false,
    shieldDamage: 0,
    hpDamage: 18,
    armorMitigated: 12,
    hardness: 0.85,
    piercedCount: 0,
    angle: -Math.PI * 0.5,
    flashMs: 60,
    ...overrides,
  };
}

function clearTransientParticles(s: ArmorDeflectSceneAccess): void {
  for (let i = 0; i < s.particles.length; i += 1) {
    s.particles[i]!.active = false;
  }
  for (let i = 0; i < s.impactRings.length; i += 1) {
    s.impactRings[i]!.active = false;
  }
  (s as unknown as { reticleHitConfirmMs: number }).reticleHitConfirmMs = 0;
}

describe('[M5-1] Armor Deflect Ricochet & Glance Scene Integration', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
        removeItem: (k: string) => {
          storage.delete(k);
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('1. triggers armorDeflectFxPool on armored hit (ev.armorMitigated > 0) and draws metallic glance/ricochet geometry on both WebGL & Canvas2D with 0 strokePath and 0 nonFiniteArgs', () => {
    const { s, wglFx, c2dFx } = createHarness();
    const armored = makeArmoredAsher(5001, 270, 420);
    s.sim.ashers = [armored];
    s.renderInterp.snap(s.sim);

    const scratchRefBefore = s.armorDeflectInputScratch;
    const internalSlots = (s.armorDeflectFxPool as unknown as { slots: object[] }).slots;
    const slotRefsBefore = internalSlots.slice();

    // Baseline combat render without active armor deflect cues
    s.fxGfx = wglFx;
    wglFx.clear();
    s.renderWorld(1);
    const baseWglStrokes = wglFx.strokePathCalls;
    const baseWglDeflectTris = wglFx.fillTris.filter((t) => ARMOR_DEFLECT_COLORS.has(t.color)).length;

    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    const baseC2dStrokes = c2dFx.strokePathCalls;
    const baseC2dDeflectPolys = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color)).length;

    expect(baseWglDeflectTris).toBe(0);
    expect(baseC2dDeflectPolys).toBe(0);

    // Fire real armored hit through consumeSimEvents
    const hitEv = makeHitEvent({
      targetId: armored.id,
      x: 270,
      y: 420,
      damage: 18,
      armorMitigated: 12,
      hardness: 0.85,
      isCrit: false,
      angle: -Math.PI * 0.5,
    });
    s.consumeSimEvents([hitEv]);

    expect(s.armorDeflectFxPool.isActive()).toBe(true);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(1);
    const snap = s.armorDeflectFxPool.getActiveSnapshots()[0]!;
    expect(snap.x).toBe(270);
    expect(snap.y).toBe(420);
    expect(snap.impactAngle).toBeCloseTo(-Math.PI * 0.5, 6);
    expect(snap.hardness).toBeCloseTo(0.85, 6);
    expect(snap.armorMitigatedRatio).toBeCloseTo(12 / 30, 6);
    expect(snap.isCrit).toBe(false);
    expect(snap.isRedline).toBe(false);
    expect(snap.needleCount).toBe(3);

    // Existing hit sparks still fire cleanly alongside armorDeflectFxPool
    expect(s.particles.some((p) => p.active && p.kind === 'spark')).toBe(true);

    // Clear sparks/rings so we isolate exact armor-deflect geometry on both backends
    clearTransientParticles(s);

    // Combat render on WebGL
    s.fxGfx = wglFx;
    wglFx.clear();
    s.renderWorld(1);
    const wglDeflectTris = wglFx.fillTris.filter((t) => ARMOR_DEFLECT_COLORS.has(t.color));
    expect(wglFx.strokePathCalls - baseWglStrokes, 'WebGL combat delta strokePath === 0').toBe(0);
    expect(wglFx.nonFiniteArgs).toBe(0);
    // 3-needle non-crit cue: 5 backing quads + 5 steel quads = 10 quads = 20 WebGL triangles
    expect(wglDeflectTris).toHaveLength(20);
    expect(wglDeflectTris.some((t) => t.color === ARMOR_DEFLECT_BACKING_HEX)).toBe(true);
    expect(wglDeflectTris.some((t) => t.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(true);

    // Combat render on Canvas2D
    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    const c2dDeflectPolys = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
    expect(c2dFx.strokePathCalls - baseC2dStrokes, 'Canvas2D combat delta strokePath === 0').toBe(0);
    expect(c2dFx.nonFiniteArgs).toBe(0);
    expect(c2dDeflectPolys).toHaveLength(10);
    expect(c2dDeflectPolys.some((p) => p.color === ARMOR_DEFLECT_BACKING_HEX)).toBe(true);
    expect(c2dDeflectPolys.some((p) => p.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(true);

    // Overlay-active render (no reticle) asserts total fxGfx.strokePathCalls === 0 on both paths
    s.sim.phase = 'upgrade';
    s.fxGfx = wglFx;
    wglFx.clear();
    s.renderWorld(1);
    expect(wglFx.strokePathCalls, 'WebGL total fxGfx strokePathCalls === 0').toBe(0);
    expect(wglFx.nonFiniteArgs).toBe(0);

    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    expect(c2dFx.strokePathCalls, 'Canvas2D total fxGfx strokePathCalls === 0').toBe(0);
    expect(c2dFx.nonFiniteArgs).toBe(0);

    // Redline armored hit propagates isRedline and draws heated titanium-steel flash color
    s.sim.phase = 'combat';
    s.armorDeflectFxPool.clear();
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = false;
    s.consumeSimEvents([makeHitEvent({ targetId: armored.id, armorMitigated: 10, damage: 15 })]);
    expect(s.armorDeflectFxPool.getActiveSnapshots()[0]!.isRedline).toBe(true);
    clearTransientParticles(s);
    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    expect(c2dFx.fillPolys.some((p) => p.color === ARMOR_DEFLECT_REDLINE_FLASH_HEX)).toBe(true);

    // Zero-GC verification: scratch object and all pre-allocated slot references remain identical
    expect(s.armorDeflectInputScratch).toBe(scratchRefBefore);
    for (let i = 0; i < internalSlots.length; i += 1) {
      expect(internalSlots[i]).toBe(slotRefsBefore[i]);
    }

    s.events.emit('shutdown');
  });

  it('2. does NOT falsely trigger armorDeflectFxPool on soft hits (armorMitigated === 0), slag-aegis pierce-blocked hits, or corrupted armorMitigated', () => {
    // 2A. Soft hit (ev.armorMitigated === 0) & non-finite armorMitigated
    const { s } = createHarness();
    const soft = makeArmoredAsher(5101, 270, 420, {
      kind: 'ash-crawler',
      armor: 0,
      hardness: 0.1,
    });
    s.sim.ashers = [soft];
    s.renderInterp.snap(s.sim);

    s.consumeSimEvents([
      makeHitEvent({
        targetId: soft.id,
        damage: 25,
        hpDamage: 25,
        armorMitigated: 0,
        hardness: 0.1,
      }),
    ]);
    expect(s.armorDeflectFxPool.isActive(), 'soft hit must not trigger armorDeflectFxPool').toBe(false);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(0);
    expect(s.particles.some((p) => p.active && p.kind === 'spark')).toBe(true);

    // Corrupted non-finite armorMitigated fails closed
    s.consumeSimEvents([
      makeHitEvent({ targetId: soft.id, armorMitigated: Number.NaN }),
      makeHitEvent({ targetId: soft.id, armorMitigated: Number.POSITIVE_INFINITY }),
      makeHitEvent({ targetId: soft.id, armorMitigated: -5 }),
    ]);
    expect(s.armorDeflectFxPool.isActive(), 'invalid armorMitigated must not trigger').toBe(false);

    // Per-tick spark burst budget (sparkBurstsThisTick < 7) caps triggers at 7 in one tick
    const burstEvents: HitEvent[] = [];
    for (let k = 0; k < 12; k += 1) {
      burstEvents.push(makeHitEvent({ targetId: soft.id, x: 140 + k * 20, armorMitigated: 9 }));
    }
    s.consumeSimEvents(burstEvents);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(7);
    s.events.emit('shutdown');

    // 2B. Real slag-aegis pierce-blocked hit (both shield-held and shield-breaking overflow with armorMitigated > 0)
    for (const initialShield of [80, 15] as const) {
      const { s: sAegis } = createHarness('?turret=ridgebreaker');
      const aegis = makeSlagAegis(5201, 270, 420, initialShield, 140);
      const behind = makeSlagAegis(5202, 270, 345, 0, 100);
      sAegis.sim.ashers = [aegis, behind];
      sAegis.sim.projectiles = [makeLinearProjectile(6201, 270, 444, -1400, 1, 48)];
      sAegis.renderInterp.snap(sAegis.sim);

      const clangSpy = vi.spyOn(sAegis.soundEngine, 'playShieldBlockClang');
      sAegis.update(100, 17);

      expect(behind.hp, `pierce was blocked by slag-aegis (shield=${initialShield})`).toBe(100);
      expect(clangSpy, `playShieldBlockClang fired (shield=${initialShield})`).toHaveBeenCalledTimes(1);
      expect(
        sAegis.armorDeflectFxPool.isActive(),
        `isPierceBlockedHit must NOT trigger armorDeflectFxPool (shield=${initialShield})`,
      ).toBe(false);
      expect(sAegis.armorDeflectFxPool.getActiveCount()).toBe(0);
      sAegis.events.emit('shutdown');
    }
  });

  it('3. strictly clips wall-edge cues (ROAD_LEFT+2 / ROAD_RIGHT-2) and respects top HUD clearance (Boss HP Bar 114 / Law Badge 134) on both WebGL & Canvas2D', () => {
    const { s, wglFx, c2dFx } = createHarness();
    s.sim.phase = 'upgrade'; // isolates fxGfx cleanly for 0 total strokePath checks

    const assertDeflectBounds = (
      gfx: RecordingWebGLGraphics | RecordingCanvas2DGraphics,
      mode: 'webgl' | 'canvas2d',
      minX: number,
      maxX: number,
      minY: number,
      maxY: number,
      label: string,
    ): void => {
      const shapes =
        mode === 'webgl'
          ? (gfx as RecordingWebGLGraphics).fillTris.filter((t) => ARMOR_DEFLECT_COLORS.has(t.color))
          : gfx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
      expect(shapes.length, `${label} (${mode}): emitted shapes > 0`).toBeGreaterThan(0);
      expect(gfx.strokePathCalls, `${label} (${mode}): strokePath === 0`).toBe(0);
      expect(gfx.nonFiniteArgs, `${label} (${mode}): nonFiniteArgs === 0`).toBe(0);
      for (const shape of shapes) {
        for (const [vx, vy] of shape.points) {
          expect(vx, `${label} (${mode}): vx >= ${minX}`).toBeGreaterThanOrEqual(minX);
          expect(vx, `${label} (${mode}): vx <= ${maxX}`).toBeLessThanOrEqual(maxX);
          expect(vy, `${label} (${mode}): vy >= ${minY}`).toBeGreaterThanOrEqual(minY);
          expect(vy, `${label} (${mode}): vy <= ${maxY}`).toBeLessThanOrEqual(maxY);
        }
      }
    };

    // 3A. Wall edges (ROAD_LEFT + 2, ROAD_RIGHT - 2) + top/bottom highway edges
    s.armorDeflectFxPool.clear();
    const edgeHits: HitEvent[] = [
      makeHitEvent({ x: ROAD_LEFT + 2, y: 420, isCrit: true, hardness: 0.95, armorMitigated: 18 }),
      makeHitEvent({ x: ROAD_RIGHT - 2, y: 420, isCrit: true, hardness: 0.95, armorMitigated: 18 }),
      makeHitEvent({ x: 270, y: TOP_ENGAGE_Y + 2, isCrit: true, hardness: 0.95, armorMitigated: 18 }),
      makeHitEvent({ x: 270, y: DEFENSE_LINE_Y - 2, isCrit: true, hardness: 0.95, armorMitigated: 18 }),
    ];
    s.consumeSimEvents(edgeHits);
    clearTransientParticles(s);
    // Advance mid-flight so grazing needles reach past walls before clipping
    s.updateVisualEffects(40, 40, 0);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(4);

    s.fxGfx = wglFx;
    wglFx.clear();
    s.renderWorld(1);
    assertDeflectBounds(wglFx, 'webgl', ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, 'highway edges');

    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    assertDeflectBounds(c2dFx, 'canvas2d', ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y, DEFENSE_LINE_Y, 'highway edges');

    // 3B. Top HUD clearance: Boss HP Bar (114) and Boss HP Bar + Law Badge (134)
    for (const [barApplied, lawVisible, expectedMinY, label] of [
      [true, false, 114, 'Boss HP Bar 114'],
      [true, true, 134, 'Boss HP Bar + Law Badge 134'],
      [false, true, 131, 'Law Badge solo 131'],
    ] as const) {
      s.armorDeflectFxPool.clear();
      s.consumeSimEvents([
        makeHitEvent({
          x: 270,
          y: expectedMinY + 4,
          isCrit: true,
          hardness: 0.95,
          armorMitigated: 20,
          angle: -Math.PI * 0.5,
        }),
      ]);
      clearTransientParticles(s);
      s.updateVisualEffects(35, 35, 0);
      s.bossBarBoundsApplied = barApplied;
      s.bossLawBadgeVisible = lawVisible;

      s.fxGfx = wglFx;
      wglFx.clear();
      s.renderWorld(1);
      assertDeflectBounds(wglFx, 'webgl', ROAD_LEFT, ROAD_RIGHT, expectedMinY, DEFENSE_LINE_Y, label);

      s.fxGfx = c2dFx;
      c2dFx.clear();
      s.renderWorld(1);
      assertDeflectBounds(c2dFx, 'canvas2d', ROAD_LEFT, ROAD_RIGHT, expectedMinY, DEFENSE_LINE_Y, label);
    }

    // 3C. Live bossPresentation bar active even before bossBarBoundsApplied is toggled
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    const bossBar = s.bossPresentation.getState().bar;
    bossBar.visible = true;
    bossBar.alpha = 1;
    s.armorDeflectFxPool.clear();
    s.consumeSimEvents([
      makeHitEvent({ x: 270, y: 118, isCrit: true, hardness: 0.95, armorMitigated: 20 }),
    ]);
    clearTransientParticles(s);
    s.updateVisualEffects(35, 35, 0);
    s.fxGfx = c2dFx;
    c2dFx.clear();
    s.renderWorld(1);
    assertDeflectBounds(c2dFx, 'canvas2d', ROAD_LEFT, ROAD_RIGHT, 114, DEFENSE_LINE_Y, 'live bossPresentation bar 114');

    s.events.emit('shutdown');
  });

  it('4. enforces Flash-OFF steady invariance, crit armor-piercing gold core color differentiation, and 340ms wall-clock bright cooldown across hitstop freeze', () => {
    const { s, c2dFx } = createHarness();
    s.sim.phase = 'upgrade';
    s.fxGfx = c2dFx;

    // 4A. Crit vs non-crit color differentiation + Flash-OFF steady invariance
    s.consumeSimEvents([
      makeHitEvent({ x: 270, y: 420, isCrit: false, hardness: 0.85, armorMitigated: 14 }),
    ]);
    clearTransientParticles(s);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    c2dFx.clear();
    s.renderWorld(1);
    const nonCritOn = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
    expect(nonCritOn.some((p) => p.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(true);
    expect(nonCritOn.some((p) => p.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);
    expect(nonCritOn.some((p) => p.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX)).toBe(false);

    // Crit hit adds armor-piercing gold core needle
    s.armorDeflectFxPool.clear();
    s.consumeSimEvents([
      makeHitEvent({ x: 270, y: 420, isCrit: true, hardness: 0.9, armorMitigated: 16 }),
    ]);
    clearTransientParticles(s);

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    c2dFx.clear();
    s.renderWorld(1);
    const critOn = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
    expect(critOn.some((p) => p.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(true);
    expect(critOn.filter((p) => p.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toHaveLength(1);

    // Flash-OFF steady state: steady steel + steady gold core, exact same geometry vertices, identical across invalid flashIntensity
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    c2dFx.clear();
    s.renderWorld(1);
    const critOffRef = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
    expect(critOffRef.some((p) => p.color === ARMOR_DEFLECT_STEEL_STEADY_HEX)).toBe(true);
    expect(critOffRef.filter((p) => p.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX)).toHaveLength(1);
    expect(critOffRef.some((p) => p.color === ARMOR_DEFLECT_STEEL_FLASH_HEX)).toBe(false);
    expect(critOffRef.some((p) => p.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX)).toBe(false);
    expect(
      critOffRef.map((p) => p.points),
      'Flash-OFF vs Flash-ON geometry is bit-identical (zero geometric strobe)',
    ).toEqual(critOn.map((p) => p.points));

    for (const acc of [
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 1 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.NaN },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.POSITIVE_INFINITY },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: -1 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1e6 + 1 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1e308 },
      { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: Number.MAX_VALUE },
      null as unknown as AccessibilitySettings,
    ]) {
      s.accessibility = acc;
      c2dFx.clear();
      expect(() => s.renderWorld(1)).not.toThrow();
      const rendered = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
      expect(rendered).toEqual(critOffRef);
      expect(c2dFx.nonFiniteArgs).toBe(0);
    }

    // Gentle clamp preservation on scene path: flashIntensity = 2.5 -> 1.0 (matches critOn)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 2.5 };
    c2dFx.clear();
    s.renderWorld(1);
    const critClamped25 = c2dFx.fillPolys.filter((p) => ARMOR_DEFLECT_COLORS.has(p.color));
    expect(critClamped25).toEqual(critOn);

    // [M5-1-P2] Extreme / corrupted armorMitigated (> 1e6) must fail closed and NOT trigger deflect FX
    s.armorDeflectFxPool.clear();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents([
      makeHitEvent({ x: 240, y: 420, damage: 10, armorMitigated: 1e308, isCrit: true }),
      makeHitEvent({ x: 260, y: 420, damage: Number.MAX_VALUE, armorMitigated: Number.MAX_VALUE, isCrit: true }),
    ]);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(0);

    // 4B. 340ms wall-clock bright cooldown drains via tickBrightCooldown even during hitstop freeze (effDtMs === 0)
    s.armorDeflectFxPool.clear();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.consumeSimEvents([
      makeHitEvent({ x: 240, y: 420, isCrit: true, hardness: 0.9, armorMitigated: 16 }),
    ]);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);
    expect(s.armorDeflectFxPool.getActiveSnapshots()[0]!.bright).toBe(true);

    clearTransientParticles(s);
    c2dFx.clear();
    s.renderWorld(1);
    const brightCritAlpha = c2dFx.fillPolys.find(
      (p) => p.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
    )!.alpha;

    // Hitstop freeze for 180ms: rawDtMs=180, effDtMs=0 => cooldown drains to 160ms, active slot stays frozen at elapsed=0
    s.updateVisualEffects(180, 0, 180);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(160);
    expect(s.armorDeflectFxPool.getActiveSnapshots()[0]!.elapsedMs).toBe(0);

    // Repeat armored hit during cooldown MUST be bright=false (throttled <= 0.36x steady)
    s.consumeSimEvents([
      makeHitEvent({ x: 300, y: 420, isCrit: true, hardness: 0.9, armorMitigated: 16 }),
    ]);
    const snapsDuringCd = s.armorDeflectFxPool.getActiveSnapshots();
    expect(snapsDuringCd).toHaveLength(2);
    expect(snapsDuringCd[1]!.bright).toBe(false);

    clearTransientParticles(s);
    c2dFx.clear();
    s.renderWorld(1);
    // R114-2: bright slot emits crit gold core; throttled (!bright) slot emits single unbacked steel streak (<= 0.10) & 0 crit core
    const throttledSteelPoly = c2dFx.fillPolys.find(
      (p) =>
        p.color === ARMOR_DEFLECT_STEEL_STEADY_HEX &&
        p.alpha <= ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE + 1e-9,
    );
    expect(throttledSteelPoly).toBeDefined();
    expect(brightCritAlpha).toBeGreaterThan(0);
    expect(
      c2dFx.fillPolys.some(
        (p) =>
          p.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX &&
          p.alpha <= ARMOR_DEFLECT_THROTTLED_ALPHA_SCALE + 1e-9,
      ),
    ).toBe(false);

    // Drain remaining 160ms during hitstop freeze (effDtMs=0): cooldown hits 0, slots remain frozen
    s.updateVisualEffects(160, 0, 160);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(0);
    expect(s.armorDeflectFxPool.getActiveSnapshots()[0]!.elapsedMs).toBe(0);

    // Next armored hit after 340ms regains bright=true and re-arms full 340ms cooldown
    s.consumeSimEvents([
      makeHitEvent({ x: 270, y: 360, isCrit: true, hardness: 0.9, armorMitigated: 16 }),
    ]);
    const snapsAfterCd = s.armorDeflectFxPool.getActiveSnapshots();
    expect(snapsAfterCd).toHaveLength(3);
    expect(snapsAfterCd[2]!.bright).toBe(true);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS);

    // Normal time update (effDtMs > 0) advances and expires all active slots cleanly
    s.updateVisualEffects(200, 200, 0);
    expect(s.armorDeflectFxPool.isActive()).toBe(false);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(0);

    s.events.emit('shutdown');
  });

  it('5. keeps hashSimState(sim) bit-identical across full renderWorld(1) and clears armorDeflectFxPool on all stage reset/restart/end/shutdown transitions', () => {
    const { s, wglFx, c2dFx } = createHarness();
    const armoredA = makeArmoredAsher(5501, 220, 380);
    const armoredB = makeArmoredAsher(5502, 320, 440);
    s.sim.phase = 'combat';
    s.sim.ashers = [armoredA, armoredB];
    s.renderInterp.snap(s.sim);

    s.consumeSimEvents([
      makeHitEvent({ targetId: armoredA.id, x: 220, y: 380, isCrit: false, armorMitigated: 10 }),
      makeHitEvent({ targetId: armoredB.id, x: 320, y: 440, isCrit: true, armorMitigated: 15 }),
    ]);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(2);

    const hashBefore = hashSimState(s.sim);
    for (const gfx of [wglFx, c2dFx] as const) {
      for (const flashEnabled of [true, false] as const) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled,
          flashIntensity: flashEnabled ? 1 : 0,
        };
        s.fxGfx = gfx;
        gfx.clear();
        s.renderWorld(1);
        expect(
          hashSimState(s.sim),
          `renderWorld(1) must be 100% read-only on SimState (flash=${flashEnabled})`,
        ).toBe(hashBefore);
        expect(gfx.nonFiniteArgs).toBe(0);
      }
    }

    const seedActiveCue = (): void => {
      s.consumeSimEvents([
        makeHitEvent({ targetId: armoredA.id, x: 220, y: 380, isCrit: true, armorMitigated: 14 }),
      ]);
      expect(s.armorDeflectFxPool.isActive()).toBe(true);
      expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
        ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
      );
    };

    // Reset hook 1: enterUpgradePhase() clears active cues while preserving 340ms WCAG cooldown
    seedActiveCue();
    s.enterUpgradePhase();
    expect(s.armorDeflectFxPool.isActive(), 'enterUpgradePhase clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    // Reset hook 2: freezeEndPhaseVisuals('victory') & ('defeat') preserve 340ms WCAG cooldown
    seedActiveCue();
    s.freezeEndPhaseVisuals('victory');
    expect(s.armorDeflectFxPool.isActive(), 'freezeEndPhaseVisuals(victory) clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    seedActiveCue();
    s.freezeEndPhaseVisuals('defeat');
    expect(s.armorDeflectFxPool.isActive(), 'freezeEndPhaseVisuals(defeat) clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    // Reset hook 3: consumeSimEvents run_end preserves 340ms WCAG cooldown
    seedActiveCue();
    s.consumeSimEvents([
      {
        type: 'run_end',
        tick: 100,
        outcome: 'defeat',
        finalTide: 1,
        kills: 0,
        score: 0,
      },
    ]);
    expect(s.armorDeflectFxPool.isActive(), 'run_end event clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    // Reset hook 4: startNewRun() preserves 340ms WCAG cooldown across rapid restarts
    seedActiveCue();
    s.startNewRun(0x51a1);
    expect(s.armorDeflectFxPool.isActive(), 'startNewRun clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    // Reset hook 5: openArmory() & enterBossIntroPhase() clear cues & preserve 340ms WCAG cooldown
    seedActiveCue();
    s.openArmory();
    expect(s.armorDeflectFxPool.isActive(), 'openArmory clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );
    s.armoryOpen = false;

    seedActiveCue();
    s.enterBossIntroPhase();
    expect(s.armorDeflectFxPool.isActive(), 'enterBossIntroPhase clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(
      ARMOR_DEFLECT_BRIGHT_COOLDOWN_MS,
    );

    // Render gate: armoryOpen suppresses armorDeflectFxPool even if a cue is active
    seedActiveCue();
    s.armoryOpen = true;
    const fxGfx = s.fxGfx as RecordingCanvas2DGraphics;
    fxGfx.clear();
    s.renderWorld(1);
    const steelDrawsWhileArmoryOpen = fxGfx.fillPolys.filter(
      (p) =>
        p.color === ARMOR_DEFLECT_STEEL_STEADY_HEX ||
        p.color === ARMOR_DEFLECT_STEEL_FLASH_HEX ||
        p.color === ARMOR_DEFLECT_CRIT_CORE_STEADY_HEX ||
        p.color === ARMOR_DEFLECT_CRIT_CORE_FLASH_HEX,
    );
    expect(steelDrawsWhileArmoryOpen.length).toBe(0);
    s.armoryOpen = false;

    // Reset hook 6: shutdown lifecycle event performs full reset including cooldown
    seedActiveCue();
    s.events.emit('shutdown');
    expect(s.armorDeflectFxPool.isActive(), 'shutdown clears pool').toBe(false);
    expect(s.armorDeflectFxPool.getBrightCooldownRemainingMs()).toBe(0);
  });

  it('7. [Audit R2 P1 #6] tolerates null/malformed scene accessibility in resetClimaxVictoryOutroState, updateVisualEffects, and run_end without throwing', () => {
    const { s } = createHarness();
    s.sim.phase = 'combat';
    s.accessibility = null;
    expect(() => s.resetClimaxVictoryOutroState()).not.toThrow();
    expect(() => s.updateVisualEffects(16, 16, 100)).not.toThrow();
    expect(() =>
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 200,
          outcome: 'victory',
          finalTide: 20,
          kills: 100,
          score: 50000,
        },
      ]),
    ).not.toThrow();
    s.climaxVictoryTriggeredThisRun = true;
    expect(() =>
      s.consumeSimEvents([
        {
          type: 'run_end',
          tick: 201,
          outcome: 'victory',
          finalTide: 20,
          kills: 100,
          score: 50000,
        },
      ]),
    ).not.toThrow();

    // Audit R2 P1 #2: null accessibility must not crash cycling controls or Armory update() backdrop
    s.accessibility = null;
    s.armoryOpen = true;
    expect(() => s.update(100, 16)).not.toThrow();
    s.armoryOpen = false;
    s.accessibility = null;
    expect(() => s.cycleFlashAccessibility()).not.toThrow();
    s.accessibility = null;
    expect(() => s.cycleShakeAccessibility()).not.toThrow();
    s.events.emit('shutdown');
  });

  it('6. [Audit R15-3] triggers ArmorDeflectFxPool even when 8 unarmored hits precede armored hits in the same tick, while capping armored triggers independently at 7 per tick', () => {
    const { s } = createHarness();
    s.sim.phase = 'combat';

    const events: HitEvent[] = [];
    for (let i = 0; i < 8; i += 1) {
      events.push(
        makeHitEvent({
          targetId: 7100 + i,
          x: 140 + i * 20,
          y: 360,
          damage: 25,
          armorMitigated: 0,
          hardness: 0.1,
        }),
      );
    }
    // 3 armored elite hits AFTER sparkBurstsThisTick has already saturated 7!
    for (let j = 0; j < 3; j += 1) {
      events.push(
        makeHitEvent({
          targetId: 7990 + j,
          x: 240 + j * 30,
          y: 340,
          damage: 14,
          armorMitigated: 18,
          hardness: 0.9,
          isCrit: j === 0,
        }),
      );
    }

    s.consumeSimEvents(events);
    expect(
      s.armorDeflectFxPool.getActiveCount(),
      'R15-3: 3 armored hits after 8 unarmored hits in same tick must NOT be starved by sparkBurstsThisTick < 7',
    ).toBe(3);

    // 8 unarmored + 10 armored hits in one tick still cap armored cues independently at 7
    s.armorDeflectFxPool.clear();
    const floodEvents: HitEvent[] = [];
    for (let i = 0; i < 8; i += 1) {
      floodEvents.push(makeHitEvent({ targetId: 8100 + i, x: 140 + i * 20, armorMitigated: 0 }));
    }
    for (let j = 0; j < 10; j += 1) {
      floodEvents.push(makeHitEvent({ targetId: 8200 + j, x: 140 + j * 24, armorMitigated: 15 }));
    }
    s.consumeSimEvents(floodEvents);
    expect(s.armorDeflectFxPool.getActiveCount()).toBe(7);

    s.events.emit('shutdown');
  });
});
