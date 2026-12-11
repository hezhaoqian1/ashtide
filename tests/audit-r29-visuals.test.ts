import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimState } from '../src/sim/index.ts';
import { DEFENSE_LINE_Y, ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  type AccessibilitySettings,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

class R29MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public triangles: RecordedTri[] = [];
  public strokePathCalls = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.strokePathCalls = 0;
    return this;
  }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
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
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { return this; }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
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
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 60;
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
    public setOrigin(): this { return this; }
    public setDepth(d: number): this { this.depth = d; return this; }
    public setScrollFactor(): this { return this; }
    public setVisible(v: boolean): this { this.visible = v; return this; }
    public setPosition(x: number, y: number): this { this.x = x; this.y = y; return this; }
    public setText(t: string): this { this.text = t; return this; }
    public setColor(): this { return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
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
    public readonly scale = {
      width: 540,
      height: 960,
      on: () => {},
      off: () => {},
    };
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
    public readonly textures = {
      exists: () => false,
      addCanvas: () => null,
      remove: () => {},
    };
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

interface R29LabelAccess {
  x: number;
  y: number;
  visible: boolean;
  setVisible(v: boolean): unknown;
  setPosition(x: number, y: number): unknown;
}

interface R29SceneAccess {
  sim: SimState;
  worldGfx: R29MockGraphics;
  fxGfx: R29MockGraphics;
  hudGfx: R29MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: R29LabelAccess;
  sweepCalloutTimerMs: number;
  sweepCalloutLabel: R29LabelAccess;
  overheatReticleLabel: R29LabelAccess;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  muzzleFlash: {
    remainingMs: number;
    totalMs: number;
    x: number;
    y: number;
    angle: number;
    inRedline: boolean;
    bright: boolean;
  };
  particles: Array<{ active: boolean }>;
  impactRings: Array<{ active: boolean }>;
  events: { emit: (ev: string, ...args: unknown[]) => void };
  renderWorld(alpha: number): void;
  drawTurret(g: R29MockGraphics, fx: R29MockGraphics, angle: number, recoil: number): void;
}

function createHarness() {
  const scene = new AshtideScene();
  const s = scene as unknown as R29SceneAccess;
  const worldGfx = new R29MockGraphics();
  const fxGfx = new R29MockGraphics();
  const hudGfx = new R29MockGraphics();
  scene.create();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.muzzleFlash.remainingMs = 0;
  for (const p of s.particles) p.active = false;
  for (const r of s.impactRings) r.active = false;
  return { scene, s, worldGfx, fxGfx, hudGfx };
}

function srgbToLin(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function blendedLum(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 255) * a + ((bgHex >>> 16) & 255) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 255) * a + ((bgHex >>> 8) & 255) * (1 - a));
  const b = Math.round((fgHex & 255) * a + (bgHex & 255) * (1 - a));
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
}

function contrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  const l1 = blendedLum(fgHex, alpha, bgHex);
  const l2 = blendedLum(bgHex, 1, bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('R29 Visual Polish — Mortar Launch Clip (R29-1), Overheat Label Clearance (R29-3), Per-Turret Aura & Lance Draw-Order (R29-4), Redline Ember WCAG (R29-6)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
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

  it('[R29-1 · P1] Renders delayed_mortar airborne shell cleanly on muzzle launch (y=826..855) while strictly highway-clipping its ground blast reticle to [ROAD_LEFT, ROAD_RIGHT] x [TOP_ENGAGE_Y, DEFENSE_LINE_Y]', () => {
    const highwayClip: TurretClipBounds = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: DEFENSE_LINE_Y,
    };
    const projClip: TurretClipBounds = {
      minX: ROAD_LEFT,
      maxX: ROAD_RIGHT,
      minY: TOP_ENGAGE_Y,
      maxY: 906,
    };

    // 1. Direct drawDeliveryProjectile unit test with split reticleClipBounds (highway) vs clipBounds (projectile)
    const g = new R29MockGraphics();
    const shallowMortar: DeliveryProjectileSnapshot = {
      x: 302,
      y: 850, // shallow muzzle launch below DEFENSE_LINE_Y=820
      vx: 360,
      vy: -110,
      radius: 7,
      delivery: 'delayed_mortar',
      isCrit: false,
      inRedline: false,
      targetX: ROAD_RIGHT - 10, // 480: blastRadius=70 extends to x=550 and y=855
      targetY: 785,
      blastRadius: 70,
      mortarProgress: 0.04,
      fuseRemainingTicks: 29,
      fuseTicks: 30,
    };
    drawDeliveryProjectile(g, shallowMortar, true, 1.0, 200, projClip, highwayClip);
    expect(g.strokePathCalls).toBe(0);

    // Airborne shell around (302, 850) must be visibly rendered below y=820
    const shellTris = g.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.abs(cx - 302) < 28 && cy > DEFENSE_LINE_Y + 5 && cy <= 906;
    });
    expect(shellTris.length, 'shallow-launch mortar shell renders visibly at y=850').toBeGreaterThanOrEqual(20);

    // Ground reticle around x=480, y=785 must NEVER exceed ROAD_RIGHT (490) or DEFENSE_LINE_Y (820)
    const reticleTris = g.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      return cx > 390;
    });
    expect(reticleTris.length, 'ground mortar blast reticle rendered inside road').toBeGreaterThan(10);
    for (const tri of reticleTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `reticle vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `reticle vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }

    // 2. Scene integration: AshtideScene.renderWorld passes split bounds for delayed_mortar
    const { s, fxGfx } = createHarness();
    s.sim.projectiles = [
      {
        id: 9291,
        x: 302,
        y: 850,
        vx: 360,
        vy: -110,
        radius: 7,
        damage: 45,
        isCrit: false,
        inRedline: false,
        piercedCount: 0,
        bouncedCount: 0,
        delivery: 'delayed_mortar',
        targetX: ROAD_RIGHT - 10,
        targetY: 785,
        blastRadius: 70,
        mortarProgress: 0.04,
        fuseRemainingTicks: 29,
        fuseTicks: 30,
      },
    ] as unknown as SimState['projectiles'];

    fxGfx.clear();
    s.renderWorld(1);
    const sceneShellTris = fxGfx.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      return Math.abs(cx - 302) < 28 && cy > DEFENSE_LINE_Y + 5 && cy <= 906;
    });
    expect(sceneShellTris.length, 'AshtideScene renders launching mortar shell at y=850').toBeGreaterThanOrEqual(20);

    const sceneReticleTris = fxGfx.triangles.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > 390);
    expect(sceneReticleTris.length).toBeGreaterThan(10);
    for (const tri of sceneReticleTris) {
      for (const vx of [tri.x0, tri.x1, tri.x2]) {
        expect(vx, `scene reticle vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-6);
      }
      for (const vy of [tri.y0, tri.y1, tri.y2]) {
        expect(vy, `scene reticle vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-6);
      }
    }

    s.events.emit('shutdown');
  });

  it('[R29-3 · P1] Keeps overheatReticleLabel strictly below Ashencrown Live Law Badge (y=109..129 -> labelY >= 142) and Tide 1-2 Onboarding Capsule (y=74..104 -> labelY >= 116)', () => {
    const { s } = createHarness();
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;

    // A. Ashencrown Live Law Badge visible (y=109..129) + sweep callout at y=158 triggering upward dodge:
    // Label must NOT flip upward into y=134 (overlapping Law Badge 109..129); must stay >= 142.
    s.bossBarBoundsApplied = true;
    s.bossLawBadgeVisible = true;
    s.sweepCalloutTimerMs = 600;
    s.sweepCalloutLabel.setVisible(true);
    s.sweepCalloutLabel.setPosition(270, 158);
    s.aimX = 270;
    s.aimY = 120;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} clears Ashencrown Law Badge (y=109..129)`,
    ).toBeGreaterThanOrEqual(142);

    // B. Tide 1-2 Onboarding Capsule visible (y=74..104) while aiming high (aimY=50):
    // Label must stay >= 116 (top edge >= 107 > 104, zero overlap with [1/3]/[2/3] banner).
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    s.sweepCalloutTimerMs = 0;
    s.sweepCalloutLabel.setVisible(false);
    s.aimX = 270;
    s.aimY = 50;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} clears Tide 1-2 onboarding banner (y=74..104)`,
    ).toBeGreaterThanOrEqual(116);

    s.events.emit('shutdown');
  });

  it('[R29-4 · P1] Sizes barrelHotAura snugly per turret delivery (no 11.2px slab on escalating_lance) and draws escalating_lance spine BEFORE capacitor rings & razor spearhead on dark collar', () => {
    // Part A: Scene drawTurret barrelHotAura sheath sizing on escalating_lance vs rapid_stream
    const { s, worldGfx, fxGfx } = createHarness();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.sim.turret.overheated = false;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.85;
    s.sim.turret.inRedlineZone = true;

    const tx = s.sim.turret.x;
    const ty = s.sim.turret.y;

    // 1. escalating_lance hot aura hugs slender needle shaft (halfW <= 6.0, reaches >= 44px along 53.5px spear)
    s.sim.turret.spec = { ...s.sim.turret.spec, delivery: 'escalating_lance' };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const lanceAuraTris = worldGfx.triangles.filter((t) => t.color === 0xff4d1f);
    expect(lanceAuraTris.length, 'escalating_lance emits redline barrelHotAura').toBe(2);
    let lanceAuraHalfW = 0;
    let lanceAuraMaxDist = 0;
    for (const t of lanceAuraTris) {
      for (const [px, py] of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
        lanceAuraHalfW = Math.max(lanceAuraHalfW, Math.abs(px - tx));
        lanceAuraMaxDist = Math.max(lanceAuraMaxDist, ty - py);
      }
    }
    expect(lanceAuraHalfW, `escalating_lance aura halfW=${lanceAuraHalfW.toFixed(2)} hugs needle (<= 6.0)`).toBeLessThanOrEqual(6.0);
    expect(lanceAuraMaxDist, `escalating_lance aura extends along needle (>= 44px)`).toBeGreaterThanOrEqual(44);

    // 2. rapid_stream keeps canonical halfW=11.2 bit-identical
    s.sim.turret.spec = { ...s.sim.turret.spec, delivery: 'rapid_stream' };
    worldGfx.clear();
    fxGfx.clear();
    s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
    const rapidAuraTris = worldGfx.triangles.filter((t) => t.color === 0xff4d1f);
    expect(rapidAuraTris.length).toBe(2);
    let rapidAuraHalfW = 0;
    for (const t of rapidAuraTris) {
      for (const px of [t.x0, t.x1, t.x2]) {
        rapidAuraHalfW = Math.max(rapidAuraHalfW, Math.abs(px - tx));
      }
    }
    expect(rapidAuraHalfW).toBeCloseTo(11.2, 1);

    // Part B: drawTurretBarrelProfile('escalating_lance') back-to-front draw order
    const bg = new R29MockGraphics();
    const cx = 270;
    const cy = 860;
    drawTurretBarrelProfile(bg, cx, cy, -Math.PI / 2, 0, 'escalating_lance', 0.85, true, true, 1.0, false);
    expect(bg.strokePathCalls).toBe(0);

    // Find dark central spine (0x11151d quad spanning length > 20px along barrel)
    let lastSpineIdx = -1;
    let spineMaxDist = 0;
    for (let i = 0; i < bg.triangles.length; i += 1) {
      const t = bg.triangles[i]!;
      const minD = Math.min(cy - t.y0, cy - t.y1, cy - t.y2);
      const maxD = Math.max(cy - t.y0, cy - t.y1, cy - t.y2);
      if (t.color === 0x11151d && maxD - minD > 20) {
        lastSpineIdx = i;
        spineMaxDist = Math.max(spineMaxDist, maxD);
      }
    }
    expect(lastSpineIdx, 'central dark spine quad found').toBeGreaterThanOrEqual(0);
    // Spine must terminate at spearhead collar (<= s + 41.5 = 46.5), NOT slice to s + 43.3 = 48.3
    expect(spineMaxDist, `central spine maxDist=${spineMaxDist.toFixed(2)} stops before spearhead tip`).toBeLessThanOrEqual(46.6);

    // Capacitor ring glowing bands (around axial dist 21..42, lateral halfW >= 2.2) MUST be drawn AFTER central spine
    const capRingGlowIndices: number[] = [];
    let spearheadIdx = -1;
    let spearCollarIdx = -1;
    for (let i = 0; i < bg.triangles.length; i += 1) {
      const t = bg.triangles[i]!;
      const minD = Math.min(cy - t.y0, cy - t.y1, cy - t.y2);
      const maxD = Math.max(cy - t.y0, cy - t.y1, cy - t.y2);
      const maxLat = Math.max(Math.abs(t.x0 - cx), Math.abs(t.x1 - cx), Math.abs(t.x2 - cx));
      if (maxD >= 53) {
        spearheadIdx = i;
      } else if (t.color === 0x11151d && minD >= 45 && maxD <= 48 && maxLat >= 2.8) {
        spearCollarIdx = i;
      } else if (t.color !== 0x11151d && t.color !== 0x0b0e14 && t.color !== 0x202632 && maxD - minD < 4 && minD >= 20 && maxD <= 42 && maxLat >= 2.2) {
        capRingGlowIndices.push(i);
      }
    }
    expect(capRingGlowIndices.length, '3 capacitor rings (6 glow tris) found').toBeGreaterThanOrEqual(6);
    for (const idx of capRingGlowIndices) {
      expect(idx, `capacitor ring tri #${idx} drawn AFTER central spine #${lastSpineIdx}`).toBeGreaterThan(lastSpineIdx);
    }
    expect(spearCollarIdx, 'dark 0x11151d spearhead base collar found').toBeGreaterThan(lastSpineIdx);
    expect(spearheadIdx, 'razor spearhead drawn AFTER dark collar & spine').toBeGreaterThan(spearCollarIdx);

    s.events.emit('shutdown');
  });

  it('[R29-6 · P2] Redline Flash-OFF muzzle ember plume clears WCAG 1.4.11 >= 3.0:1 over #2f343e turret bunker and stays strictly monotonic 0% < 1% < 50% < 100%', () => {
    const { s, worldGfx, fxGfx } = createHarness();
    const sampleRedlineMuzzle = (flashEnabled: boolean, flashIntensity: number) => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.muzzleFlash = {
        remainingMs: 55,
        totalMs: 55,
        x: s.sim.turret.x,
        y: s.sim.turret.y - 34,
        angle: -Math.PI / 2,
        inRedline: true,
        bright: true,
      };
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0);
      const expectedColor =
        flashEnabled && flashIntensity > 0
          ? (((Math.round(0xe8 + (0xff - 0xe8) * flashIntensity) << 16) |
              (Math.round(0x7a + (0x8c - 0x7a) * flashIntensity) << 8) |
              Math.round(0x38 + (0x3a - 0x38) * flashIntensity)) >>>
            0)
          : 0xe87a38;
      const tri = fxGfx.triangles.find((t) => t.color === expectedColor);
      expect(tri, `redline muzzle flash @ flash=${flashEnabled ? flashIntensity : 0}`).toBeDefined();
      return tri!;
    };

    const offTri = sampleRedlineMuzzle(false, 0);
    const lowTri = sampleRedlineMuzzle(true, 0.01);
    const midTri = sampleRedlineMuzzle(true, 0.5);
    const maxTri = sampleRedlineMuzzle(true, 1.0);

    for (const bg of [0x2f343e, 0x25282f, 0x1c212b, 0x181c23, 0x11151d]) {
      const crOff = contrastRatio(offTri.color, offTri.alpha, bg);
      expect(crOff, `Redline Flash-OFF ember CR=${crOff.toFixed(3)} >= 3.0 over #${bg.toString(16)}`).toBeGreaterThanOrEqual(3.0);

      const l0 = blendedLum(offTri.color, offTri.alpha, bg);
      const l1 = blendedLum(lowTri.color, lowTri.alpha, bg);
      const l50 = blendedLum(midTri.color, midTri.alpha, bg);
      const l100 = blendedLum(maxTri.color, maxTri.alpha, bg);
      expect(l0, `bg=#${bg.toString(16)}: L(0%) <= L(1%)`).toBeLessThanOrEqual(l1);
      expect(l1, `bg=#${bg.toString(16)}: L(1%) < L(50%)`).toBeLessThan(l50);
      expect(l50, `bg=#${bg.toString(16)}: L(50%) < L(100%)`).toBeLessThan(l100);
    }

    s.events.emit('shutdown');
  });
});
