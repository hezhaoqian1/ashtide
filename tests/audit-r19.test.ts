import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSimState } from '../src/sim/engine';
import { DEFAULT_TURRET_SPEC } from '../src/sim/constants';
import type { Asher, Projectile, SimEvent, SimState } from '../src/sim/types';
import {
  DEFAULT_ACCESSIBILITY,
  ScreenShakeController,
  type AccessibilitySettings,
} from '../src/render/index';
import { CameraShakeController } from '../src/game/cameraShake';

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
            Q: 81,
            E: 69,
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

interface RecordedTri {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: number;
  alpha: number;
}

class R19MockGraphics {
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public fillRects: Array<{ x: number; y: number; w: number; h: number; color: number; alpha: number }> = [];
  public strokeRects: Array<{ x: number; y: number; w: number; h: number; width: number; color: number; alpha: number }> = [];
  public lineCalls: Array<{ width: number; color: number; alpha: number }> = [];
  public triangles: RecordedTri[] = [];
  public fillPathCount = 0;
  public strokePathCount = 0;
  public strokeRectCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;

  public constructor() {
    (
      this as unknown as {
        fillTriangle: (
          x1: number,
          y1: number,
          x2: number,
          y2: number,
          x3: number,
          y3: number,
        ) => R19MockGraphics;
      }
    ).fillTriangle = (x1, y1, x2, y2, x3, y3) => {
      this.triangles.push({
        x1,
        y1,
        x2,
        y2,
        x3,
        y3,
        color: this.lastFillColor,
        alpha: this.lastFillAlpha,
      });
      return this;
    };
  }

  public clear(): this {
    this.fillCalls = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.lineCalls = [];
    this.triangles = [];
    this.fillPathCount = 0;
    this.strokePathCount = 0;
    this.strokeRectCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    this.fillCalls.push({ color, alpha });
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    this.lineCalls.push({ width, color, alpha });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRectCount += 1;
    this.strokeRects.push({
      x,
      y,
      w,
      h,
      width: this.lastLineWidth,
      color: this.lastLineColor,
      alpha: this.lastLineAlpha,
    });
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
  public scale(): this {
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

class R19MockText {
  public x: number;
  public y: number;
  public text: string;
  public visible = true;
  public alpha = 1;
  public color: string;
  public style: { color: string };
  public width = 48;

  public constructor(x: number, y: number, text: string, style?: Record<string, unknown>) {
    this.x = x;
    this.y = y;
    this.text = text;
    this.color = typeof style?.color === 'string' ? style.color : '#ffffff';
    this.style = { color: this.color };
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
  public setAlpha(a: number): this {
    this.alpha = a;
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
  public setColor(c: string): this {
    this.color = c;
    this.style.color = c;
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
  public setResolution(): this {
    return this;
  }
  public setStyle(): this {
    return this;
  }
  public setRotation(): this {
    return this;
  }
  public setStroke(): this {
    return this;
  }
  public destroy(): void {}
}

interface R19SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  leftClickBuffered: boolean;
  overheatMisfireTwitchMs: number;
  overheatMisfireCooldownMs: number;
  hadRedlineProjectileInFlight: boolean;
  asherById: Map<number, Asher>;
  worldGfx: R19MockGraphics;
  fxGfx: R19MockGraphics;
  hudGfx: R19MockGraphics;
  overlayGfx: R19MockGraphics;
  muzzleFlash: { remainingMs: number; totalMs: number; isRedline: boolean; bright: boolean };
  onboardingHintLabel: R19MockText;
  onboardingHintMs: number;
  sweepCalloutLabel: R19MockText;
  sweepCalloutTimerMs: number;
  overheatReticleLabel: R19MockText;
  bossPresentation: {
    getState(): {
      warning: {
        warningActive: boolean;
        bannerAlpha: number;
        bannerSlideOffsetY: number;
      };
    };
  };
  damageNumberPool: {
    getActiveView(): ReadonlyArray<{ damage: number; color: string; tier: string; x: number; y: number }>;
  };
  particles: Array<{
    active: boolean;
    kind: string;
    x: number;
    y: number;
    vx: number;
    vy: number;
    size: number;
    color: number;
    elapsedMs: number;
    lifeMs: number;
  }>;
  impactRings: Array<{
    active: boolean;
    x: number;
    y: number;
    startRadius: number;
    endRadius: number;
    elapsedMs: number;
    lifeMs: number;
    color: number;
    alpha: number;
  }>;
  soundEngine: { playOverheatMisfireClick(): boolean };
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  consumeSimEvents(events: readonly SimEvent[]): boolean;
  renderWorld(alpha: number): void;
  renderHud(): void;
  renderOverlays(): void;
  drawTurret(g: R19MockGraphics, fx: R19MockGraphics, angle: number, recoil: number): void;
  drawAsher(g: R19MockGraphics, asher: Asher, cx: number, cy: number, activeCount: number, lod: string): void;
  dispatchKillClusters(
    clusters: ReadonlyArray<{
      tier: 'single' | 'sweep' | 'collapse';
      x: number;
      y: number;
      count: number;
      spanRadius: number;
      angle: number;
      particleBudget: number;
      ringCount: number;
      ringRadius: number;
      ringAlpha: number;
      ringColor: number;
      shakePower: number;
      isBoss: boolean;
      hasCrit: boolean;
      calloutText: string | null;
      chainPointCount: number;
      chainPointsX: readonly number[];
      chainPointsY: readonly number[];
    }>,
    flashVisible: boolean,
    suppressShake: boolean,
    coalesceIntoTick?: boolean,
  ): void;
  findAsherById(id: number): Asher | null;
}

function attachSceneMocks(scene: AshtideScene): R19SceneAccess {
  const sceneObj = scene as unknown as Record<string, unknown>;
  sceneObj.add = {
    graphics: () => new R19MockGraphics(),
    text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
      new R19MockText(x, y, text, style),
    image: () => ({
      setOrigin: () => ({ setDepth: () => ({ setScrollFactor: () => ({}) }) }),
      destroy: () => {},
    }),
  };
  sceneObj.textures = { exists: () => true, remove: () => {} };
  sceneObj.cameras = { main: { setScroll: () => {}, setBackgroundColor: () => {} } };
  sceneObj.scale = { on: () => {}, off: () => {}, width: 540, height: 960 };
  sceneObj.events = { on: () => {}, once: () => {}, off: () => {} };
  sceneObj.input = {
    mouse: { disableContextMenu: () => {} },
    on: () => {},
    off: () => {},
    keyboard: {
      addKey: () => ({ isDown: false, on: () => {}, off: () => {} }),
      on: () => {},
      off: () => {},
    },
  };
  scene.create();
  return scene as unknown as R19SceneAccess;
}

function srgbLin(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function hexRelLum(hex: number): number {
  return (
    0.2126 * srgbLin((hex >>> 16) & 0xff) +
    0.7152 * srgbLin((hex >>> 8) & 0xff) +
    0.0722 * srgbLin(hex & 0xff)
  );
}

function blendOverBg(fg: number, alpha: number, bg: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fg >>> 16) & 0xff) * a + ((bg >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fg >>> 8) & 0xff) * a + ((bg >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fg & 0xff) * a + (bg & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function contrastRatioHex(fg: number, alpha: number, bg: number): number {
  const l1 = hexRelLum(blendOverBg(fg, alpha, bg));
  const l2 = hexRelLum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function makeAsher(id: number, x: number, y: number, overrides: Partial<Asher> = {}): Asher {
  return {
    id,
    kind: 'ash-crawler',
    name: '灰行者',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 20,
    radius: 17,
    hp: 200,
    maxHp: 200,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 20,
    contactDamage: 10,
    reward: 6,
    isBoss: false,
    formIndex: 1,
    hitFlashMs: 0,
    ...overrides,
  };
}

function makeProjectile(
  id: number,
  x: number,
  y: number,
  overrides: Partial<Projectile> = {},
): Projectile {
  return {
    id,
    weaponId: DEFAULT_TURRET_SPEC.id,
    x,
    y,
    prevX: x,
    prevY: y + 12,
    vx: 0,
    vy: -960,
    radius: 4,
    damage: 24,
    baseDamage: 24,
    isCrit: false,
    inRedline: false,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    hitIds: [],
    lifeTicks: 60,
    ...overrides,
  };
}

describe('R19 Strict 5-Category Quality Audit Regressions', () => {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  beforeEach(() => {
    (globalThis as Record<string, unknown>).window = {
      location: { search: '' },
      addEventListener: () => {},
      removeEventListener: () => {},
      devicePixelRatio: 2,
    };
    (globalThis as Record<string, unknown>).document = {
      addEventListener: () => {},
      removeEventListener: () => {},
      hidden: false,
    };
  });
  afterEach(() => {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
    if (prevDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      (globalThis as Record<string, unknown>).document = prevDocument;
    }
  });

  it('R19-1 [Finding 1 Cat 3]: same-tick point-blank non-redline shot & overheat_blast AoE hits are NEVER falsely dyed Redline molten-gold while a Redline shot is in flight', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1901, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.4;
    s.sim.turret.inRedlineZone = false;
    s.sim.turret.overheated = false;
    s.sim.turret.fireCooldown = 0;
    s.aimX = 270;
    s.aimY = 795;

    // Older Redline shot alive far up-road at y=220; near-breach crawler right in front of muzzle at (270, 795)
    s.sim.projectiles = [makeProjectile(1, 270, 220, { inRedline: true, damage: 35 })];
    s.sim.ashers = [makeAsher(601, 270, 795, { hp: 200, maxHp: 200 })];
    for (const r of s.impactRings) r.active = false;

    scene.update(100, 16.67);
    scene.update(120, 20);
    scene.update(140, 20);
    scene.update(160, 20);

    const normalPopups = s.damageNumberPool.getActiveView().filter((d) => d.tier === 'normal');
    expect(normalPopups.length).toBeGreaterThanOrEqual(1);
    expect(normalPopups.every((d) => d.color !== '#ffd685')).toBe(true);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);

    // Part B: overheat_blast AoE hit while a Redline bullet is still in flight must NOT spawn 0xff6b2b Redline ring
    s.hadRedlineProjectileInFlight = true;
    for (const r of s.impactRings) r.active = false;
    s.consumeSimEvents([
      { type: 'overheat_blast', tick: 90, x: 270, y: 800, radius: 160, hitCount: 1 },
      {
        type: 'hit',
        tick: 90,
        targetId: 601,
        x: 270,
        y: 760,
        damage: 32,
        isCrit: false,
        shieldDamage: 0,
        hpDamage: 32,
        armorMitigated: 0,
        hardness: 0.2,
        piercedCount: 0,
        angle: -Math.PI / 2,
        flashMs: 40,
      },
    ]);
    expect(s.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(false);

    // Part C (Converse): near-breach (y=816, swept hitY > muzzleY -> fwd < -10) Redline point-blank shot MUST still dye #ffd685 & spawn 0xff6b2b ring
    // while an older non-Redline bullet is alive up-road
    const sc2 = new AshtideScene();
    const s2 = attachSceneMocks(sc2);
    s2.sim = createSimState(1909, {
      turretSpec: { ...DEFAULT_TURRET_SPEC, critChance: 0 },
    });
    s2.sim.phase = 'combat';
    s2.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.82;
    s2.sim.turret.inRedlineZone = true;
    s2.sim.turret.overheated = false;
    s2.sim.turret.fireCooldown = 0;
    s2.aimX = 270;
    s2.aimY = 816;
    s2.sim.projectiles = [makeProjectile(11, 270, 220, { inRedline: false, damage: 24 })];
    s2.sim.ashers = [makeAsher(609, 270, 816, { hp: 200, maxHp: 200, vy: 0, speed: 0 })];
    for (const r of s2.impactRings) r.active = false;

    sc2.update(100, 16.67);
    sc2.update(120, 20);
    sc2.update(140, 20);
    sc2.update(160, 20);

    const redlinePopups = s2.damageNumberPool.getActiveView().filter((d) => d.tier === 'normal');
    expect(redlinePopups.length).toBeGreaterThanOrEqual(1);
    expect(redlinePopups.some((d) => d.color === '#ffd685')).toBe(true);
    expect(s2.impactRings.some((r) => r.active && r.color === 0xff6b2b)).toBe(true);
  });

  it('R19-2 [Finding 2 Cat 1 震屏过度]: hands-free overheat causes 0 uncommanded misfire twitches, and CameraShakeController throttles continuous 20Hz kill shaking', () => {
    // Part A: Hands-free auto-fire mode with zero mouse input must NOT spam uncommanded barrel misfire twitches
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1902, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.sim.ashers = [makeAsher(701, 270, 300)];
    s.pointerDownLeft = false;
    s.leftClickBuffered = false;
    s.overheatMisfireCooldownMs = 0;
    s.overheatMisfireTwitchMs = 0;
    const clickSpy = vi.spyOn(s.soundEngine, 'playOverheatMisfireClick');

    s.updateVisualEffects(360, 360, 0);
    s.updateVisualEffects(360, 360, 0);
    expect(s.overheatMisfireTwitchMs).toBe(0);
    expect(clickSpy).toHaveBeenCalledTimes(0);

    // Part B: CameraShakeController under sustained 20Hz kills (every 50ms for 3s) must NOT oscillate 180/180 frames at >24 reversals/s
    const cam = new CameraShakeController();
    let prevSign = 0;
    let signFlips = 0;
    let nonZeroFrames = 0;
    for (let f = 0; f < 180; f += 1) {
      if (f % 3 === 0) {
        cam.trigger('kill', Math.PI / 2);
      }
      const off = cam.sample(16.6667, false);
      if (Math.hypot(off.x, off.y) > 0.05) {
        nonZeroFrames += 1;
      }
      const sign = off.y > 0.05 ? 1 : off.y < -0.05 ? -1 : 0;
      if (sign !== 0 && prevSign !== 0 && sign !== prevSign) {
        signFlips += 1;
      }
      if (sign !== 0) {
        prevSign = sign;
      }
    }
    expect(signFlips / 3).toBeLessThanOrEqual(24);
    expect(nonZeroFrames).toBeLessThan(180);
  });

  it('R19-3 [Finding 3 Cat 2 闪白刺眼]: single-kill impactRings, 0xfbbf24/0xa3e635 sparks (incl. 25% flash), Boss march-in ring, and lunge_surge telegraph honor Flash-OFF & 0%<=25%<=50%<=100%', () => {
    // 1. Single-kill impactRing (0xf8fafc, alpha=0.22): lum(0%) <= lum(50%) <= lum(100%)
    const ringLums: number[] = [];
    for (const [flashEnabled, flashIntensity] of [
      [false, 0],
      [true, 0.5],
      [true, 1.0],
    ] as const) {
      const sc = new AshtideScene();
      const s = attachSceneMocks(sc);
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      for (const r of s.impactRings) r.active = false;
      const slot = s.impactRings[0]!;
      slot.active = true;
      slot.x = 270;
      slot.y = 350;
      slot.startRadius = 6;
      slot.endRadius = 24;
      slot.lifeMs = 150;
      slot.elapsedMs = 0;
      slot.color = 0xf8fafc;
      slot.alpha = 0.22;
      s.fxGfx.clear();
      s.renderWorld(1);
      const tri = s.fxGfx.triangles.find((t) => t.color === 0xf8fafc || t.color === 0xd4a56a);
      expect(tri).toBeDefined();
      ringLums.push(hexRelLum(blendOverBg(tri!.color, tri!.alpha, 0x25282f)));
    }
    expect(ringLums[0]!).toBeLessThanOrEqual(ringLums[1]! + 1e-5);
    expect(ringLums[1]!).toBeLessThanOrEqual(ringLums[2]! + 1e-5);

    // 2. Sparks: Flash-OFF downgrades 0xfbbf24 & 0xa3e635; 25% Flash-ON stays >= 0% Flash-OFF for 0xfde047 & 0xfb923c
    const sparkSc = new AshtideScene();
    const ss = attachSceneMocks(sparkSc);
    for (const p of ss.particles) p.active = false;
    const p0 = ss.particles[0]!;
    const p1 = ss.particles[1]!;
    const p2 = ss.particles[2]!;
    const p3 = ss.particles[3]!;
    for (const [idx, color] of [
      [p0, 0xfbbf24],
      [p1, 0xa3e635],
      [p2, 0xfde047],
      [p3, 0xfb923c],
    ] as const) {
      idx.active = true;
      idx.kind = 'spark';
      idx.x = 270;
      idx.y = 350;
      idx.vx = 100;
      idx.vy = -100;
      idx.size = 4;
      idx.color = color;
      idx.elapsedMs = 0;
      idx.lifeMs = 200;
    }
    ss.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    ss.fxGfx.clear();
    ss.renderWorld(1);
    expect(ss.fxGfx.triangles.some((t) => t.color === 0xfbbf24 || t.color === 0xa3e635)).toBe(false);

    const sampleSparkLum = (color: number, a11y: AccessibilitySettings) => {
      const sc2 = new AshtideScene();
      const acc = attachSceneMocks(sc2);
      acc.accessibility = a11y;
      for (const p of acc.particles) p.active = false;
      const sp = acc.particles[0]!;
      sp.active = true;
      sp.kind = 'spark';
      sp.x = 270;
      sp.y = 350;
      sp.vx = 120;
      sp.vy = -120;
      sp.size = 4;
      sp.color = color;
      sp.elapsedMs = 0;
      sp.lifeMs = 200;
      acc.fxGfx.clear();
      acc.renderWorld(1);
      const tri = acc.fxGfx.triangles[0]!;
      return hexRelLum(blendOverBg(tri.color, tri.alpha, 0x25282f));
    };
    for (const c of [0xfde047, 0xfb923c, 0xfbbf24, 0xa3e635, 0xffffff]) {
      const l0 = sampleSparkLum(c, { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 });
      const l25 = sampleSparkLum(c, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 });
      const l100 = sampleSparkLum(c, { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 });
      expect(l0).toBeLessThanOrEqual(l25 + 1e-5);
      expect(l25).toBeLessThanOrEqual(l100 + 1e-5);
    }

    // 3. Boss march-in outer ring & lunge_surge telegraph must not leak 0xfbbf24 or ignore Flash-OFF
    const bossSc = new AshtideScene();
    const bs = attachSceneMocks(bossSc);
    bs.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    const boss = makeAsher(901, 270, 120, {
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      radius: 44,
      entranceComplete: false,
      telegraphKind: 'lunge_surge',
      telegraphTicksLeft: 20,
      telegraphTotalTicks: 45,
    });
    bs.worldGfx.clear();
    bs.drawAsher(bs.worldGfx, boss, 270, 120, 1, 'elite');
    expect(bs.worldGfx.lineCalls.some((l) => l.color === 0xfbbf24)).toBe(false);
    expect(bs.worldGfx.triangles.some((t) => t.color === 0xfbbf24)).toBe(false);
    // Lunge surge chevrons in Flash-OFF must use steady 0xe87a3e (WebGL fillThickLineFast triangles or Canvas lineCalls) rather than bright flash coral-red
    expect(
      bs.worldGfx.triangles.some((t) => t.color === 0xe87a3e) ||
        bs.worldGfx.lineCalls.some((l) => l.color === 0xe87a3e),
    ).toBe(true);
  });

  it('R19-4 [Finding 4 Cat 4 掉帧]: steady-state 60Hz worldGfx moves sightline/cap/redline bracket to WebGL triangles & batches throttle pips (<=4 strokePath) and hudGfx emits 0 strokePath & 0 strokeRect', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1904, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.8;
    s.sim.turret.inRedlineZone = true;
    s.sim.ashers = [makeAsher(801, 270, 300)];

    s.worldGfx.clear();
    s.hudGfx.clear();
    s.renderWorld(1);
    s.renderHud();

    expect(s.worldGfx.strokePathCount).toBeLessThanOrEqual(4);
    expect(s.hudGfx.strokePathCount).toBe(0);
    expect(s.hudGfx.strokeRectCount).toBe(0);
  });

  it('R19-5 [Finding 5 Cat 4 掉帧]: steady-population 200-entity ticks skip redundant asherById Map.clear/set, and ScreenShakeController.sample reuses scratch', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);
    s.sim = createSimState(1905, { turretSpec: DEFAULT_TURRET_SPEC });
    s.sim.phase = 'combat';
    const horde: Asher[] = [];
    for (let i = 0; i < 200; i += 1) {
      horde.push(makeAsher(1000 + i, 80 + (i % 10) * 40, 120 + Math.floor(i / 10) * 20));
    }
    s.sim.ashers = horde;
    s.sim.nextEntityId = 1200;

    // Prime index once
    expect(s.findAsherById(1050)?.id).toBe(1050);

    const clearSpy = vi.spyOn(s.asherById, 'clear');
    for (let t = 1; t <= 60; t += 1) {
      s.sim.tick += 1;
      expect(s.findAsherById(1050)?.id).toBe(1050);
    }
    expect(clearSpy).toHaveBeenCalledTimes(0);

    // ScreenShakeController.sample supports zero-GC caller scratch
    const shake = new ScreenShakeController();
    shake.addTrauma(0.5, 0, 1, false);
    const scratch = { offsetX: 0, offsetY: 0, rotationRad: 0 };
    const out1 = shake.sample(DEFAULT_ACCESSIBILITY, scratch);
    expect(out1).toBe(scratch);
  });

  it('R19-6 [Finding 6 Cat 5 颜色对比不足]: dorsal chevrons, cooldown muzzle ember, sightline, danger collar bezel, & upgrade card divider all meet WCAG 1.4.11 >= 3.0:1', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);

    // 1. Armored & Crawler dorsal chevrons >= 3.0:1 over carapace (#334155 / #333842)
    s.worldGfx.clear();
    s.drawAsher(
      s.worldGfx,
      makeAsher(601, 270, 300, { kind: 'slag-brute', archetype: 'armored', radius: 22, armor: 10 }),
      270,
      300,
      10,
      'standard',
    );
    expect(s.worldGfx.triangles.some((t) => t.color === 0x64748b)).toBe(false);
    const armoredChev = s.worldGfx.triangles.find((t) => t.color === 0x94a3b8);
    expect(armoredChev).toBeDefined();
    expect(contrastRatioHex(armoredChev!.color, armoredChev!.alpha, 0x334155)).toBeGreaterThanOrEqual(3.0);

    s.worldGfx.clear();
    s.drawAsher(s.worldGfx, makeAsher(602, 270, 300), 270, 300, 10, 'standard');
    expect(s.worldGfx.triangles.some((t) => t.color === 0x6b7280)).toBe(false);
    const crawlerChev = s.worldGfx.triangles.find((t) => t.color === 0x9ca3af);
    expect(crawlerChev).toBeDefined();
    expect(contrastRatioHex(crawlerChev!.color, crawlerChev!.alpha, 0x333842)).toBeGreaterThanOrEqual(3.0);

    // 2. Non-flash unthrottled muzzle ember plume >= 3.0:1 over #25282f asphalt AND bright muzzle flash monotonicity
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.muzzleFlash = { remainingMs: 55, totalMs: 55, isRedline: false, bright: true };
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    const emberFill = s.fxGfx.fillCalls.find((f) => f.color === 0xd99226 || f.color === 0x9a5b25);
    expect(emberFill).toBeDefined();
    expect(contrastRatioHex(emberFill!.color, emberFill!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);

    for (const isRedline of [false, true]) {
      const outerLums: number[] = [];
      for (const [flashEnabled, flashIntensity] of [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
        s.muzzleFlash = { remainingMs: 55, totalMs: 55, isRedline, bright: true };
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        const starFill = s.fxGfx.fillCalls.find((f) => f.color !== 0x0d1015)!;
        outerLums.push(hexRelLum(blendOverBg(starFill.color, starFill.alpha, 0x25282f)));
      }
      expect(outerLums[0]!).toBeLessThanOrEqual(outerLums[1]! + 1e-5);
      expect(outerLums[1]!).toBeLessThanOrEqual(outerLums[2]! + 1e-5);
      expect(outerLums[2]!).toBeLessThanOrEqual(outerLums[3]! + 1e-5);
    }

    // 2b. Danger collar (>=92% heat) draws dark 0x11151d backing bezel ring under steady danger collar
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    s.muzzleFlash.remainingMs = 0;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat * 0.94;
    s.sim.turret.overheated = false;
    s.fxGfx.clear();
    s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
    expect(s.fxGfx.triangles.some((t) => t.color === 0x11151d && t.alpha >= 0.9)).toBe(true);

    // 3. Sightline >= 3.0:1 over #25282f asphalt (both active auto-fire 0xe2e8f0 & standby 0x60a5fa)
    s.sim.turret.heat = 10;
    s.sim.turret.overheated = false;
    s.sim.ashers = [];
    s.worldGfx.clear();
    s.renderWorld(1);
    const standbySight = s.worldGfx.triangles.find((t) => t.color === 0x60a5fa);
    expect(standbySight).toBeDefined();
    expect(contrastRatioHex(standbySight!.color, standbySight!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);

    s.sim.ashers = [makeAsher(603, 270, 300)];
    s.worldGfx.clear();
    s.renderWorld(1);
    const sightTri = s.worldGfx.triangles.find((t) => t.color === 0xe2e8f0);
    expect(sightTri).toBeDefined();
    expect(contrastRatioHex(sightTri!.color, sightTri!.alpha, 0x25282f)).toBeGreaterThanOrEqual(3.0);

    // 4. Upgrade card idle (aim off-card -> 0x64748b vs #151820) & hovered (aim on card -> 0x8b95a3 vs #202632) dividers >= 3.0:1
    //    (After R47-D3 WebGL zero-strokePath refactor, horizontal divider emits triangle quads when fillTriangle is present.)
    s.sim.phase = 'upgrade';
    s.sim.upgradeChoices = [
      { id: 'c1', name: '测试卡', category: '生存', summary: '测试说明', kind: 'rule_card' },
    ];
    s.aimX = 0;
    s.aimY = 0;
    s.overlayGfx.clear();
    s.renderOverlays();
    const idleDivider =
      s.overlayGfx.lineCalls.find((l) => l.width === 1) ??
      s.overlayGfx.triangles.find(
        (t) =>
          t.color === 0x64748b &&
          Math.max(t.y1, t.y2, t.y3) - Math.min(t.y1, t.y2, t.y3) <= 1.5 &&
          Math.max(t.x1, t.x2, t.x3) - Math.min(t.x1, t.x2, t.x3) > 100,
      );
    expect(idleDivider).toBeDefined();
    expect(idleDivider!.color).toBe(0x64748b);
    expect(contrastRatioHex(idleDivider!.color, idleDivider!.alpha, 0x151820)).toBeGreaterThanOrEqual(3.0);

    s.aimX = 270;
    s.aimY = 300;
    s.overlayGfx.clear();
    s.renderOverlays();
    const hoveredDivider =
      s.overlayGfx.lineCalls.find((l) => l.width === 1) ??
      s.overlayGfx.triangles.find(
        (t) =>
          t.color === 0x8b95a3 &&
          Math.max(t.y1, t.y2, t.y3) - Math.min(t.y1, t.y2, t.y3) <= 1.5 &&
          Math.max(t.x1, t.x2, t.x3) - Math.min(t.x1, t.x2, t.x3) > 100,
      );
    expect(hoveredDivider).toBeDefined();
    expect(hoveredDivider!.color).toBe(0x8b95a3);
    expect(contrastRatioHex(hoveredDivider!.color, hoveredDivider!.alpha, 0x202632)).toBeGreaterThanOrEqual(3.0);
  });

  it('R19-7 [Finding 7 Cat 3]: sweepCalloutLabel clears Boss warning plate bottom (y>=295) & overheatReticleLabel dodges onboardingHintLabel & sweepCalloutLabel without re-entering Boss warning banner', () => {
    const scene = new AshtideScene();
    const s = attachSceneMocks(scene);

    // 1. Newly spawned sweep callout during Boss warning banner must keep top edge (y - 11) >= 284 (so y >= 295)
    const warn = s.bossPresentation.getState().warning;
    warn.warningActive = true;
    warn.bannerAlpha = 1;
    warn.bannerSlideOffsetY = 0;
    s.dispatchKillClusters(
      [
        {
          tier: 'sweep',
          x: 270,
          y: 220,
          count: 4,
          spanRadius: 40,
          angle: Math.PI / 2,
          particleBudget: 8,
          ringCount: 1,
          ringRadius: 40,
          ringAlpha: 0.48,
          ringColor: 0xfbbf24,
          shakePower: 0.45,
          isBoss: false,
          hasCrit: false,
          calloutText: '横扫 ×4',
          chainPointCount: 1,
          chainPointsX: [270],
          chainPointsY: [220],
        },
      ],
      true,
      false,
      false,
    );
    expect(s.sweepCalloutLabel.y - 11).toBeGreaterThanOrEqual(284);

    // 1b. Overheat reticle dodging sweepCalloutLabel at y=298 during active Boss warning must shift BELOW (y>=318), never back onto y=216..284
    s.sim.turret.overheated = true;
    s.sim.turret.heat = DEFAULT_TURRET_SPEC.maxHeat;
    s.aimX = 270;
    s.aimY = 270;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(s.overheatReticleLabel.y).toBeGreaterThanOrEqual(298 + 20);
    expect(Math.abs(s.overheatReticleLabel.y - s.sweepCalloutLabel.y)).toBeGreaterThanOrEqual(22);

    // 2. Overheat reticle label must dodge visible onboardingHintLabel at (270, 772)
    warn.warningActive = false;
    warn.bannerAlpha = 0;
    s.sweepCalloutTimerMs = 0;
    s.sweepCalloutLabel.setVisible(false);
    s.onboardingHintMs = 2000;
    s.onboardingHintLabel.setPosition(270, 772);
    s.onboardingHintLabel.setVisible(true);
    s.aimX = 270;
    s.aimY = 744;
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(Math.abs(s.overheatReticleLabel.y - s.onboardingHintLabel.y)).toBeGreaterThanOrEqual(22);
  });
});
