import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  HordeSpecialFxController,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  resolveSwarmLodStyle,
  type AccessibilitySettings,
} from '../src/render/index';
import type { Asher, SimEvent, SimState } from '../src/sim/types';

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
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
            ONE: 49,
            TWO: 50,
            THREE: 51,
            FOUR: 52,
            NUMPAD_ONE: 97,
            NUMPAD_TWO: 98,
            NUMPAD_THREE: 99,
            NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene';

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >> 16) & 0xff) * a + ((bgHex >> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >> 8) & 0xff) * a + ((bgHex >> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function contrastRatioHex(fgHex: number, alpha: number, bgHex: number): number {
  const blended = alpha < 1 ? blendOverBg(fgHex, alpha, bgHex) : fgHex;
  const l1 = hexRelLum(blended);
  const l2 = hexRelLum(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function estimateGlyphWidthPx(text: string, fontSizePx: number): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    width += code > 0x7f ? fontSizePx : fontSizePx * 0.56;
  }
  return Math.ceil(width);
}

class R12MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public lastFillColor = 0;
  public lastFillAlpha = 1;

  constructor(enableFastTriangle = false) {
    if (enableFastTriangle) {
      (this as unknown as { fillTriangle: () => R12MockGraphics }).fillTriangle = () => this;
    }
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    this.fillCalls.push({ color, alpha });
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(): this {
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
    return this;
  }
  public strokePath(): this {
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
  public scale(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class R12MockText {
  public text: string;
  public x: number;
  public y: number;
  public visible = true;
  public alpha = 1;
  public style: { color: string; fontSize: string; strokeThickness: number; resolution: number };
  public context = { measureText: (s: string) => ({ width: s.length * 8 }) };

  constructor(x: number, y: number, text: string, style?: { fontSize?: string; strokeThickness?: number; color?: string }) {
    this.x = x;
    this.y = y;
    this.text = text;
    this.style = {
      color: style?.color ?? '#ffffff',
      fontSize: style?.fontSize ?? '14px',
      strokeThickness: style?.strokeThickness ?? 0,
      resolution: 2,
    };
  }

  public get width(): number {
    const px = Number.parseFloat(this.style.fontSize) || 14;
    return estimateGlyphWidthPx(this.text, px);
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
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setText(t: string): this {
    this.text = t;
    return this;
  }
  public setPosition(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  public setAlpha(a: number): this {
    this.alpha = a;
    return this;
  }
  public setColor(c: string): this {
    this.style.color = c;
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setResolution(r: number): this {
    this.style.resolution = r;
    return this;
  }
  public setFontSize(size: string | number): this {
    this.style.fontSize = typeof size === 'number' ? `${size}px` : size;
    return this;
  }
  public setStroke(_c: string, thickness: number): this {
    this.style.strokeThickness = thickness;
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public destroy(): void {}
}

class R12MockImage {
  public visible = true;
  public setOrigin(): this {
    return this;
  }
  public setDepth(): this {
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public setVisible(v: boolean): this {
    this.visible = v;
    return this;
  }
  public setPosition(): this {
    return this;
  }
  public setScale(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setAlpha(): this {
    return this;
  }
  public setTexture(): this {
    return this;
  }
  public destroy(): void {}
}

function attachSceneMocks(scene: AshtideScene, fastWorldGfx = true): {
  worldGfx: R12MockGraphics;
  fxGfx: R12MockGraphics;
  hudGfx: R12MockGraphics;
} {
  const textures = new Map<string, unknown>();
  const ctxMock = {
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    closePath() {},
    fill() {},
    stroke() {},
    fillText() {},
    setLineDash() {},
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'center',
    textBaseline: 'middle',
  };

  Object.assign(scene as unknown as Record<string, unknown>, {
    add: {
      graphics: () => new R12MockGraphics(fastWorldGfx),
      text: (x: number, y: number, text: string, style?: { fontSize?: string; strokeThickness?: number; color?: string }) =>
        new R12MockText(x, y, text, style),
      image: () => new R12MockImage(),
    },
    make: {
      graphics: () => new R12MockGraphics(false),
    },
    textures: {
      exists: (key: string) => textures.has(key),
      createCanvas: (key: string) => {
        const obj = { getContext: () => ctxMock, refresh() {} };
        textures.set(key, obj);
        return obj;
      },
      remove: (key: string) => {
        textures.delete(key);
      },
    },
    cameras: {
      main: {
        scrollX: 0,
        scrollY: 0,
        setBackgroundColor() {},
        setOrigin() {
          return this;
        },
        setZoom() {
          return this;
        },
        setScroll(x: number, y: number) {
          this.scrollX = x;
          this.scrollY = y;
        },
      },
    },
    scale: {
      width: 540,
      height: 960,
      parentSize: { width: 1280, height: 720 },
      resize() {},
      setZoom() {},
      getParentBounds() {},
      on() {},
      off() {},
    },
    input: {
      activePointer: { x: 270, y: 360 },
      mouse: { disableContextMenu() {} },
      on() {},
      off() {},
      keyboard: {
        addKey: () => ({ isDown: false, on() {}, off() {} }),
        on() {},
        off() {},
        resetKeys() {},
      },
    },
    events: { on() {}, once() {}, off() {} },
    game: {
      canvas: {
        style: { width: '', height: '' },
        width: 540,
        height: 960,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 540, height: 960 }),
        addEventListener() {},
        removeEventListener() {},
      },
    },
  });

  scene.create();
  const s = scene as unknown as {
    worldGfx: R12MockGraphics;
    fxGfx: R12MockGraphics;
    hudGfx: R12MockGraphics;
  };
  return {
    worldGfx: s.worldGfx,
    fxGfx: s.fxGfx,
    hudGfx: s.hudGfx,
  };
}

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  alpha: number;
  color: number;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
}

interface R12SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R12MockGraphics;
  fxGfx: R12MockGraphics;
  hudGfx: R12MockGraphics;
  aimX: number;
  aimY: number;
  bossBarBoundsApplied: boolean;
  bannerTimerMs: number;
  bannerLabel: R12MockText;
  overheatReticleLabel: R12MockText;
  impactRings: ImpactRingSlot[];
  particles: ParticleSlot[];
  hordeSpecialFx: HordeSpecialFxController;
  damageNumberPool: DamageNumberPool;
  cameraShake: {
    getActivePulseCount(): number;
    getTraumaBudgetUsed(): number;
    sample(dtMs: number, suspended?: boolean): { x: number; y: number };
    reset(): void;
  };
  cameras: { main: { scrollX: number; scrollY: number } };
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  showBanner(message: string, durationMs: number): void;
  syncDamageNumberTopBound(bossBarVisible: boolean): void;
  syncAsherByIdIndex(): void;
  renderWorld(alpha?: number): void;
  renderHud(): void;
  drawAsher(g: unknown, asher: Asher, rx?: number, ry?: number, activeCount?: number, lod?: string): void;
  drawBannerPlate(g: unknown): void;
}

function makeSpitter(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 401,
    kind: 'ember-spitter',
    archetype: 'spitter',
    name: '余烬吐酸者',
    x: 240,
    y: 325,
    vx: 0,
    vy: 0,
    speed: 44,
    radius: 17,
    hp: 95,
    maxHp: 95,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.25,
    contactDamage: 4,
    reward: 24,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeAshMite(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 501,
    kind: 'ash-mite',
    archetype: 'sprinter',
    name: '灰螨',
    x: 270,
    y: 340,
    vx: 0,
    vy: 85,
    speed: 105,
    radius: 10,
    hp: 20,
    maxHp: 20,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.1,
    contactDamage: 3,
    reward: 6,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeCrawler(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 601,
    kind: 'ash-dragger',
    archetype: 'crawler',
    name: '灰行者',
    x: 270,
    y: 360,
    vx: 0,
    vy: 42,
    speed: 42,
    radius: 17,
    hp: 10,
    maxHp: 60,
    armor: 0,
    shield: 0,
    maxShield: 0,
    hardness: 0.2,
    contactDamage: 8,
    reward: 10,
    isBoss: false,
    entranceComplete: true,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

function stubBrowserGlobals(): void {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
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
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 2,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false }),
      setTimeout,
      clearTimeout,
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
    },
  });
}

describe('R12 Strict Quality Audit Regressions', () => {
  beforeEach(() => {
    stubBrowserGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('R12-1: living ember-spitter turret_hit uses hordeSpecialFx as single impact-ring authority (no premature t=0 splash, no double ring, no 0%>50% inversion)', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R12SceneAccess;

    const spitter = makeSpitter({ id: 401, x: 240, y: 325 });
    s.sim.phase = 'combat';
    s.sim.ashers = [spitter];
    s.syncAsherByIdIndex();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 };

    const ev: SimEvent = {
      type: 'turret_hit',
      tick: 120,
      targetId: spitter.id,
      damage: 4,
      remainingHp: s.sim.hp - 4,
      sourceX: spitter.x,
      sourceY: spitter.y,
    };
    s.consumeSimEvents([ev]);

    // No premature legacy impactRing at t=0; HordeSpecialFx owns the arrival splash
    const activeLegacyRings = s.impactRings.filter((r) => r.active);
    expect(activeLegacyRings.length).toBe(0);

    // Acid launch sparks originate at spitter muzzle (y ≈ 325), not prematurely at defense line (y = 820)
    const activeParticles = s.particles.filter((p) => p.active);
    for (const p of activeParticles) {
      expect(Math.abs(p.y - spitter.y)).toBeLessThanOrEqual(24);
    }

    // Active bolt exists with impactAlpha === 0 before arrival, then spawns 1 monotonic splash at arrival
    const spits = s.hordeSpecialFx.getActiveSpitsView();
    expect(spits.length).toBe(1);
    expect(spits[0]!.impactAlpha).toBe(0);

    s.hordeSpecialFx.update(180, { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
    const alpha0 = s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha;
    const col0 = s.hordeSpecialFx.getActiveSpitsView()[0]!.boltColor;
    const lum0 = hexRelLum(blendOverBg(col0, alpha0, 0x16181d));
    const cr0 = contrastRatioHex(col0, alpha0, 0x16181d);

    s.hordeSpecialFx.update(0, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 });
    const alpha50 = s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha;
    const col50 = s.hordeSpecialFx.getActiveSpitsView()[0]!.boltColor;
    const lum50 = hexRelLum(blendOverBg(col50, alpha50, 0x16181d));
    const cr50 = contrastRatioHex(col50, alpha50, 0x16181d);

    s.hordeSpecialFx.update(0, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 });
    const alpha100 = s.hordeSpecialFx.getActiveSpitsView()[0]!.impactAlpha;
    const col100 = s.hordeSpecialFx.getActiveSpitsView()[0]!.boltColor;
    const lum100 = hexRelLum(blendOverBg(col100, alpha100, 0x16181d));
    const cr100 = contrastRatioHex(col100, alpha100, 0x16181d);

    expect(alpha0).toBeGreaterThan(0.3);
    expect(cr0).toBeGreaterThanOrEqual(3.0);
    expect(cr50).toBeGreaterThanOrEqual(3.0);
    expect(cr100).toBeGreaterThanOrEqual(3.0);
    expect(lum0).toBeLessThanOrEqual(lum50 + 1e-6);
    expect(lum50).toBeLessThanOrEqual(lum100 + 1e-6);
  });

  it('R12-2: living ember-spitter chip shot uses light shake (<=2.4px) instead of 5.8px breach slam, and multi-tick catch-up frames coalesce to 1 shake impulse', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R12SceneAccess;

    // Part A: living ranged spitter vs physical melee breach
    const spitter = makeSpitter({ id: 402, x: 260, y: 325 });
    s.sim.phase = 'combat';
    s.sim.ashers = [spitter];
    s.syncAsherByIdIndex();
    s.cameraShake.reset();

    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 120,
        targetId: spitter.id,
        damage: 4,
        remainingHp: s.sim.hp - 4,
        sourceX: spitter.x,
        sourceY: spitter.y,
      },
    ]);
    const rangedOffset = s.cameraShake.sample(1, false);
    const rangedMag = Math.hypot(rangedOffset.x, rangedOffset.y);
    expect(s.cameraShake.getTraumaBudgetUsed()).toBeLessThanOrEqual(2.4);
    expect(rangedMag).toBeLessThanOrEqual(2.4);

    // Physical breach (livingAttacker === null) still retains full wall-breach weight (~5.8px)
    s.sim.ashers = [];
    s.syncAsherByIdIndex();
    s.cameraShake.reset();
    s.consumeSimEvents([
      {
        type: 'turret_hit',
        tick: 121,
        targetId: 9999,
        damage: 14,
        remainingHp: s.sim.hp - 18,
        sourceX: 270,
        sourceY: s.sim.world.defenseLineY,
      },
    ]);
    expect(s.cameraShake.getTraumaBudgetUsed()).toBeGreaterThanOrEqual(5.5);

    // Part B: multi-tick catch-up frame (50ms -> 3 fixed sim ticks) in a dense horde (>=16 ashers,
    // where routine kills skip hitstop) with a normal kill on each tick must coalesce into a single
    // shake impulse instead of stacking 3 in-phase pulses to 6.5px.
    const scene2 = new AshtideScene();
    attachSceneMocks(scene2, true);
    const s2 = scene2 as unknown as R12SceneAccess;
    s2.sim.phase = 'combat';
    s2.sim.ashers = Array.from({ length: 20 }, (_, i) =>
      makeCrawler({ id: 701 + i, x: 120 + (i % 5) * 70, y: 240 + Math.floor(i / 5) * 32 }),
    );
    s2.syncAsherByIdIndex();
    s2.cameraShake.reset();

    // Stub stepSim indirectly by forcing 3 sequential kills inside one 50ms scene.update frame
    // via placing 3 low-HP crawlers directly in front of turret fire or testing frame-coalesce hook.
    // Here we intercept consumeSimEvents to inject 1 kill event per fixed tick during a 50ms frame.
    const origConsume = s2.consumeSimEvents.bind(s2);
    let tickIdx = 0;
    vi.spyOn(s2 as unknown as { consumeSimEvents: (e: readonly SimEvent[]) => boolean }, 'consumeSimEvents').mockImplementation(
      () => {
        tickIdx += 1;
        const killEv: SimEvent = {
          type: 'kill',
          tick: 200 + tickIdx,
          targetId: 700 + tickIdx,
          kind: 'ash-dragger',
          x: 240 + tickIdx * 18,
          y: 360,
          radius: 17,
          angle: -Math.PI / 2,
          overkillDamage: 5,
          isCrit: false,
          isBoss: false,
          isSplit: false,
          reward: 10,
        };
        return origConsume([killEv]);
      },
    );

    // Frame 1 (10ms) seeds fractional accumulator (0 ticks); Frame 2 (50ms) runs 3 fixed ticks
    scene2.update(1000, 10);
    scene2.update(1050, 50);
    expect(tickIdx).toBeGreaterThanOrEqual(3);
    expect(s2.cameraShake.getActivePulseCount()).toBe(1);
    const frameMag = Math.hypot(s2.cameras.main.scrollX, s2.cameras.main.scrollY);
    expect(frameMag).toBeLessThanOrEqual(3.2);
    expect(s2.cameraShake.getTraumaBudgetUsed()).toBeLessThanOrEqual(3.2);
  });

  it('R12-3: banner plate fits wide Boss phase text, clears Boss HP bar (y=108), and pushes overheatReticleLabel & damage numbers below the plate', () => {
    const scene = new AshtideScene();
    const { hudGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R12SceneAccess;

    s.sim.phase = 'combat';
    s.syncDamageNumberTopBound(true);
    const widePhaseTitle = '铁脊执潮者 · 形态二：裂脊召潮';
    s.showBanner(widePhaseTitle, 2200);

    hudGfx.clear();
    s.drawBannerPlate(hudGfx);

    // Find the dark armored background rect (0x0c0e13)
    const plateRect = hudGfx.fillRects.find((r) => r.color === 0x0c0e13);
    expect(plateRect).toBeDefined();
    expect(plateRect!.h).toBeGreaterThanOrEqual(32);
    expect(plateRect!.w).toBeGreaterThanOrEqual(s.bannerLabel.width + 20);
    // Boss HP bar occupies y = 66..108 -> plate top must clear y=108 cleanly
    expect(plateRect!.y).toBeGreaterThanOrEqual(112);

    const plateBottom = plateRect!.y + plateRect!.h;

    // Overheat reticle label while aiming at top road (y=75) must stay cleanly below banner plate
    s.sim.turret.overheated = true;
    s.sim.turret.heat = 100;
    s.sim.turret.overheatExtraLockTicks = 60;
    s.aimX = 270;
    s.aimY = 75;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(plateBottom + 10);

    // Upper damage number spawned near y=135 must also be clamped below the banner plate
    s.damageNumberPool.spawn({
      damage: 85,
      x: 270,
      y: 135,
      entityRadius: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: '901',
    });
    const activeNums = s.damageNumberPool.getActiveView();
    expect(activeNums.length).toBe(1);
    const topEdge = activeNums[0]!.y - activeNums[0]!.boxHeight * 0.5;
    expect(topEdge).toBeGreaterThanOrEqual(plateBottom);
  });

  it('R12-4: all 6 swarm_lod archetypes meet WCAG 1.4.11 (>= 3.0:1) eye contrast against their actual underlying hullFill AND >= 4.5:1 against asphalt', () => {
    const cases: Array<{ archetype: string; kind: string; hullFill: number }> = [
      { archetype: 'crawler', kind: 'ash-dragger', hullFill: 0x4e5460 },
      { archetype: 'armored', kind: 'slag-carapace', hullFill: 0x475569 },
      { archetype: 'sprinter', kind: 'cinder-dart', hullFill: 0x2c313c },
      { archetype: 'sprinter', kind: 'ash-mite', hullFill: 0x2c313c },
      { archetype: 'spitter', kind: 'ember-spitter', hullFill: 0x45594c },
      { archetype: 'splitter', kind: 'fissure-husk', hullFill: 0x574c66 },
    ];

    for (const c of cases) {
      const style = resolveSwarmLodStyle(c.archetype, c.kind);
      const crVsHull = contrastRatioHex(style.eyeColor, 1, c.hullFill);
      const crVsAsphalt = contrastRatioHex(style.eyeColor, 1, 0x25282f);
      expect(crVsHull, `${c.kind} eye vs hullFill`).toBeGreaterThanOrEqual(3.0);
      expect(crVsAsphalt, `${c.kind} eye vs asphalt`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('R12-5: full-detail ash-mite renders its dedicated insectoid core (0x292524 + 0xfde047 eyes) rather than falling into cinder-dart sprinter branch', () => {
    const scene = new AshtideScene();
    const { worldGfx } = attachSceneMocks(scene, true);
    const s = scene as unknown as R12SceneAccess;

    const mite = makeAshMite();
    worldGfx.clear();
    s.drawAsher(worldGfx, mite, mite.x, mite.y, 12, 'standard');

    const colors = worldGfx.fillCalls.map((c) => c.color);
    expect(colors).toContain(0x292524);
    expect(colors).toContain(0xfde047);
    // Must not render cinder-dart's orange exhaust thruster (0xf97316)
    expect(colors).not.toContain(0xf97316);
  });

  it('R12-6: toggling flashEnabled=false during hitstop freeze (effDtMs=0) immediately downgrades active hordeSpecialFx colors & alphas', () => {
    const scene = new AshtideScene();
    attachSceneMocks(scene, true);
    const s = scene as unknown as R12SceneAccess;

    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    s.hordeSpecialFx.triggerSpitterAttack(240, 325, 240, 820, s.accessibility);
    s.hordeSpecialFx.triggerSplitterRupture(280, 420, 20, s.accessibility);

    // Toggle [B] Flash Off during a hitstop freeze frame (effDtMs === 0)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.updateVisualEffects(16, 0, 16);

    const spits = s.hordeSpecialFx.getActiveSpitsView();
    const splits = s.hordeSpecialFx.getActiveSplitsView();
    expect(spits.length).toBe(1);
    expect(splits.length).toBe(1);
    expect(spits[0]!.boltColor).toBe(ACID_SPIT_NON_FLASH_BOLT_COLOR);
    expect(spits[0]!.coreAlpha).toBe(0);
    expect(splits[0]!.ringColor).toBe(SPLIT_POD_NON_FLASH_RING_COLOR);
    expect(splits[0]!.coreAlpha).toBe(0);
  });
});
