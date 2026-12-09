import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { CameraShakeController } from '../src/game/cameraShake.ts';
import {
  DamageNumberPool,
  DEFAULT_ACCESSIBILITY,
  drawDeliveryProjectile,
  drawTurretAimPreview,
  resolveThrottleRedlineState,
  type AccessibilitySettings,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretAimPreviewInput,
} from '../src/render/index.ts';
import { turretDefToCreateSimOptions, type SimEvent, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Exact sRGB WCAG 1.4.11 & Geometry Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = 0x25282f;
const VENT_DARK_HEX = 0x11151d;
const TURRET_DARK_HEX = 0x1c212b;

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

interface RecordedTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: number;
  alpha: number;
}

interface RecordedRect {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
  const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
  return !(hasNeg && hasPos);
}

class R22MockGraphics implements GraphicsLike {
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public fillTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => R22MockGraphics;

  public constructor(enableFastTriangle = true) {
    if (enableFastTriangle) {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.triangles.push({
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
          color: this.lastFillColor,
          alpha: this.lastFillAlpha,
        });
        return this;
      };
    } else {
      this.fillTriangle = undefined as unknown as R22MockGraphics['fillTriangle'];
    }
  }

  public clear(): this {
    this.triangles = [];
    this.fillRects = [];
    this.strokePathCount = 0;
    this.fillPathCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    return this;
  }

  public lineStyle(): this { return this; }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this { this.fillPathCount += 1; return this; }
  public strokePath(): this { this.strokePathCount += 1; return this; }
  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public setScale(): this { return this; }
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

interface R22SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R22MockGraphics;
  fxGfx: R22MockGraphics;
  reticleGfx: R22MockGraphics;
  hudGfx: R22MockGraphics;
  aimX: number;
  aimY: number;
  pointerDownLeft: boolean;
  tickPendingShakeMag: number;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  updateVisualEffects: (rawDtMs: number, effDtMs: number, activeCount: number) => void;
  renderWorld: (alpha: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createSceneWithMocks(enableFastTriangle = true): { scene: AshtideScene; s: R22SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R22SceneAccess;
  s.worldGfx = new R22MockGraphics(enableFastTriangle);
  s.fxGfx = new R22MockGraphics(enableFastTriangle);
  s.reticleGfx = new R22MockGraphics(enableFastTriangle);
  s.hudGfx = new R22MockGraphics(enableFastTriangle);
  return { scene, s };
}

describe('R22 Independent Adversarial 5-Category Quality Audit Regressions', () => {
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

  it('[R22-1 P1] eliminates empty-road mortar_detonate shake, enforces >=450ms refractory cooldown on heavy fire kicks, and stops inflating 85ms kicks to 120ms', () => {
    // 1. CameraShakeController honors 85ms pulse duration without silently inflating to 120ms
    const shaker = new CameraShakeController();
    shaker.addImpulse(1.2, Math.PI / 2, 85);
    shaker.sample(10); // sample once so pulse is active
    const after95 = shaker.sample(85); // total elapsed = 95ms > 85ms (but < 120ms old floor!)
    expect(Math.hypot(after95.x, after95.y)).toBe(0);

    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';

    // 2. Empty-road mortar detonation (hitCount === 0) emits ZERO camera shake
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 10, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 0 },
    ]);
    expect(s.tickPendingShakeMag).toBe(0);

    // 3. Rapid heavy-cannon fire (breach_scatter at 200ms cadence) fires bounded kick on shot 1,
    //    then refractory cooldown blocks continuous wobble on shots 2 & 3 within < 450ms
    s.consumeSimEvents([
      { type: 'fire', tick: 20, weaponId: 'mawbore', angle: -Math.PI / 2, muzzleX: 270, muzzleY: 820, heatRatio: 0.2, delivery: 'breach_scatter' },
    ]);
    expect(s.tickPendingShakeMag).toBeGreaterThanOrEqual(1.0);
    expect(s.tickPendingShakeMag).toBeLessThanOrEqual(1.3);

    s.updateVisualEffects(180, 180, 0);
    s.consumeSimEvents([
      { type: 'fire', tick: 31, weaponId: 'mawbore', angle: -Math.PI / 2, muzzleX: 270, muzzleY: 820, heatRatio: 0.3, delivery: 'breach_scatter' },
    ]);
    expect(s.tickPendingShakeMag).toBe(0);

    s.updateVisualEffects(180, 180, 0); // 360ms total < 450ms
    s.consumeSimEvents([
      { type: 'fire', tick: 42, weaponId: 'mawbore', angle: -Math.PI / 2, muzzleX: 270, muzzleY: 820, heatRatio: 0.4, delivery: 'breach_scatter' },
    ]);
    expect(s.tickPendingShakeMag).toBe(0);

    // After refractory >= 450ms clears, bounded kick re-arms cleanly
    s.updateVisualEffects(120, 120, 0); // 480ms >= 450ms
    s.consumeSimEvents([
      { type: 'fire', tick: 50, weaponId: 'mawbore', angle: -Math.PI / 2, muzzleX: 270, muzzleY: 820, heatRatio: 0.4, delivery: 'breach_scatter' },
    ]);
    expect(s.tickPendingShakeMag).toBeGreaterThanOrEqual(1.0);
    expect(s.tickPendingShakeMag).toBeLessThanOrEqual(1.3);

    s.events.emit('shutdown');
  });

  it('[R22-2 P1] rapid_stream projectiles scale core luminance monotonically across 0% < 25% < 50% < 100% flash instead of binary 0xffffff@0.98', () => {
    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;
    s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec;
    s.sim.projectiles = [
      {
        id: 7001,
        weaponId: 'ashrain',
        delivery: 'rapid_stream',
        x: 270,
        y: 420,
        prevX: 270,
        prevY: 435,
        vx: 0,
        vy: -900,
        radius: 4.5,
        damage: 17,
        baseDamage: 17,
        isCrit: false,
        inRedline: false,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [],
        lifeTicks: 5,
      },
    ];

    const measureCorePeakLum = (flashEnabled: boolean, flashIntensity: number): number => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      // Projectile triangles drawn on fxGfx near (270, 420)
      const projTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - 270) < 12 && Math.abs(cy - 420) < 30;
      });
      expect(projTris.length).toBeGreaterThanOrEqual(2);
      return Math.max(...projTris.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))));
    };

    const l0 = measureCorePeakLum(false, 0);
    const l25 = measureCorePeakLum(true, 0.25);
    const l50 = measureCorePeakLum(true, 0.5);
    const l100 = measureCorePeakLum(true, 1.0);

    // Flash-OFF must NOT be blazing near-white (<= 0.55 vs old 0.772) while staying >= 3.0:1 vs asphalt
    expect(l0).toBeLessThanOrEqual(0.55);
    expect((l0 + 0.05) / (hexRelLum(ASPHALT_HEX) + 0.05)).toBeGreaterThanOrEqual(3.0);
    // Strict attenuation at 25% & 50% (NOT flat L(25%) === L(50%) === L(100%) === 0.962!)
    expect(l0).toBeLessThan(l25 - 0.02);
    expect(l25).toBeLessThan(l50 - 0.02);
    expect(l50).toBeLessThan(l100 - 0.05);

    s.events.emit('shutdown');
  });

  it('[R22-3 P1] Overheat Barrel Thermal Glow is strictly luminance-monotonic across 0% <= 10% <= 25% <= 50% <= 100% at pulse trough over both 0x11151d and 0x1c212b', () => {
    const intensities = [0, 0.1, 0.25, 0.5, 1.0] as const;
    // Sample multiple timestamps including the exact 1.75Hz pulse trough (~428.57ms)
    for (const timeMs of [0, 285.7, 428.57, 571.4]) {
      for (const bgHex of [VENT_DARK_HEX, TURRET_DARK_HEX]) {
        const lums: number[] = [];
        for (const f of intensities) {
          const st = resolveThrottleRedlineState(
            {
              throttleTier: 3,
              throttleLabel: '超频',
              heatRatio: 1.0,
              inRedlineZone: false,
              redlineMinRatio: 0.7,
              redlineMaxRatio: 0.9,
              redlineDamageBonus: 0.45,
              overheated: true,
              visualTimeMs: timeMs,
            },
            { flashEnabled: f > 0, flashIntensity: f },
          );
          expect(contrastRatioHex(st.barrelGlowColor, st.barrelGlowAlpha, bgHex)).toBeGreaterThanOrEqual(3.0);
          lums.push(hexRelLum(blendOverBg(st.barrelGlowColor, st.barrelGlowAlpha, bgHex)));
        }
        for (let i = 1; i < lums.length; i += 1) {
          expect(
            lums[i]!,
            `bg=0x${bgHex.toString(16)} t=${timeMs} f=${intensities[i]} must not invert below f=${intensities[i - 1]}`,
          ).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
        }
      }
    }
  });

  it('[R22-4 P2] LMB-active aim sightline, crosshair reticle, and overheat lock cross respect [B] Flash-OFF & flashIntensity monotonically with WCAG >= 3.0:1', () => {
    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;
    s.aimX = 270;
    s.aimY = 400;
    s.pointerDownLeft = true;

    // 1. LMB-active sightline: Flash-OFF must NOT blaze neon 0xfde047, and must increase monotonically 0% < 50% < 100%
    const measureSightLum = (flashEnabled: boolean, flashIntensity: number) => {
      s.sim.turret.overheated = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      // Sightline dashes are drawn on worldGfx along x=270 between y=450 and y=750
      const sightTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cx - 270) < 3 && cy > 460 && cy < 740 && t.color !== 0x0d1015;
      });
      expect(sightTris.length).toBeGreaterThan(0);
      const tri = sightTris[0]!;
      return {
        color: tri.color,
        cr: contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX),
        lum: hexRelLum(blendOverBg(tri.color, tri.alpha, ASPHALT_HEX)),
      };
    };

    const s0 = measureSightLum(false, 0);
    const s50 = measureSightLum(true, 0.5);
    const s100 = measureSightLum(true, 1.0);
    expect(s0.color).not.toBe(0xfde047);
    expect(s0.cr).toBeGreaterThanOrEqual(3.0);
    expect(s0.lum).toBeLessThan(s50.lum);
    expect(s50.lum).toBeLessThan(s100.lum);

    // 2. Overheat lock cross (reticle center at 270, 400): respects [B] Flash-OFF & scales monotonically
    const measureLockCrossLum = (flashEnabled: boolean, flashIntensity: number) => {
      s.sim.turret.overheated = true;
      s.sim.turret.heat = 100;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.reticleGfx.clear();
      s.renderWorld(1);
      const crossTris = s.reticleGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 270, cy - 400) < 6 && t.color !== 0x090b10;
      });
      expect(crossTris.length).toBeGreaterThan(0);
      const tri = crossTris[0]!;
      return {
        color: tri.color,
        cr: contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX),
        lum: hexRelLum(blendOverBg(tri.color, tri.alpha, ASPHALT_HEX)),
      };
    };

    const c0 = measureLockCrossLum(false, 0);
    const c50 = measureLockCrossLum(true, 0.5);
    const c100 = measureLockCrossLum(true, 1.0);
    expect(c0.color).not.toBe(0xff5252);
    expect(c0.cr).toBeGreaterThanOrEqual(3.0);
    expect(c0.lum).toBeLessThan(c50.lum);
    expect(c50.lum).toBeLessThan(c100.lum);

    s.events.emit('shutdown');
  });

  it('[R22-5 P1] drawTurretAimPreview clears the generic r=10px crosshair ring and r=18px overheat cooldown ring without cursor collisions', () => {
    const baseInput = (
      delivery: TurretAimPreviewInput['delivery'],
      overheated: boolean,
    ): TurretAimPreviewInput => ({
      delivery,
      turretX: 270,
      turretY: 820,
      aimX: 270,
      aimY: 420,
      aimAngle: -Math.PI / 2,
      roadLeft: 50,
      roadRight: 490,
      topEngageY: 74,
      defenseLineY: 820,
      heatRatio: overheated ? 1 : 0.1,
      heatSpreadRad: 0.05,
      range: 900,
      optimalRangeMax: 270,
      blastRadius: 70,
      inRedline: false,
      overheated,
      flashVisible: true,
      flashIntensity: 1,
      timeMs: 250,
    });

    // Helper: count preview triangle centroids landing inside the opaque reticle ring zone (radius < minClearR around cursor)
    const countBuriedVerts = (g: R22MockGraphics, minClearR: number): number => {
      let buried = 0;
      for (const t of g.triangles) {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const dist = Math.hypot(cx - 270, cy - 420);
        if (dist < minClearR) {
          buried += 1;
        }
      }
      return buried;
    };

    // 1. rapid_stream (cool) & pierce_slug brackets must stay strictly outside the r=11.8px dark reticle ring
    const gRapid = new R22MockGraphics(true);
    drawTurretAimPreview(gRapid, baseInput('rapid_stream', false));
    expect(countBuriedVerts(gRapid, 13.5)).toBe(0);

    const gSlug = new R22MockGraphics(true);
    drawTurretAimPreview(gSlug, baseInput('pierce_slug', false));
    expect(countBuriedVerts(gSlug, 13.5)).toBe(0);

    const gLance = new R22MockGraphics(true);
    drawTurretAimPreview(gLance, baseInput('escalating_lance', false));
    expect(countBuriedVerts(gLance, 13.5)).toBe(0);

    // 2. delayed_mortar must NOT draw redundant +-3.5..11px center crosshair arms colliding behind generic arms
    const gMortar = new R22MockGraphics(true);
    drawTurretAimPreview(gMortar, baseInput('delayed_mortar', false));
    const mortarArmsBuried = gMortar.triangles.filter((t) => {
      const cx = (t.x0 + t.x1 + t.x2) / 3;
      const cy = (t.y0 + t.y1 + t.y2) / 3;
      const d = Math.hypot(cx - 270, cy - 420);
      return d > 4 && d < 14;
    });
    expect(mortarArmsBuried.length).toBe(0);

    // 3. While overheated, all 5 cursor-anchored turret cues clear r=20.5px overheat ring
    for (const del of ['rapid_stream', 'pierce_slug', 'breach_scatter', 'returning_blade', 'escalating_lance'] as const) {
      const gOh = new R22MockGraphics(true);
      drawTurretAimPreview(gOh, baseInput(del, true));
      // Check cursor-local triangles (within 40px) do not get buried inside the opaque 15.5..20.5px overheat ring band
      const buriedInOverheatRing = gOh.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        const d = Math.hypot(cx - 270, cy - 420);
        return d >= 14.5 && d <= 20.8;
      });
      expect(buriedInOverheatRing.length, `${del} overheated cursor cues buried under r=18px ring`).toBe(0);
    }
  });

  it('[R22-6 P1+P2] DamageNumberPool post-pass relocation bounds worst-case overlap checks (no O(N^3) blowup) and never teleports popups > 145px in one frame', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64 },
      20261129,
      { left: 50, right: 490, top: 80, bottom: 800 },
    );

    // Spawn 64 wide crit popups across the full road, then compress bounds (simulating Boss bar + banner)
    // into a tight 50px strip where NO relocation can fit cleanly -> triggers worst-case post-pass saturation!
    for (let i = 0; i < 64; i += 1) {
      pool.spawn({
        damage: 999,
        x: 90 + (i % 8) * 50,
        y: 120 + Math.floor(i / 8) * 80,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×12',
      });
    }

    const overlapsSpy = vi.spyOn(
      pool as unknown as { overlapsOtherRevealed: (...args: unknown[]) => boolean },
      'overlapsOtherRevealed',
    );
    pool.setBounds({ left: 50, right: 490, top: 160, bottom: 215 });
    pool.update(16.67);
    pool.getActiveView();

    // Old unbounded O(N^3) post-pass called overlapsOtherRevealed 461,760 times in a single frame!
    // With per-frame relocation budget + failedRelocMask + ring<=3 + skip-OOB, calls stay strictly <= 1,200/frame!
    expect(overlapsSpy.mock.calls.length).toBeLessThanOrEqual(1200);

    // 2. Teleport check: place a dense horizontal cluster on left lane with open space far on right lane
    //    Relocation must stay within local neighborhood (<= 145px), NOT jump 250-368px across highway in 1 frame!
    const pool2 = new DamageNumberPool(
      { maxActive: 32 },
      20261129,
      { left: 50, right: 490, top: 140, bottom: 260 },
    );
    // Pack left half [60..240] x [150..250] completely solid with wide crit cards, leaving x > 380 open
    for (let i = 0; i < 16; i += 1) {
      pool2.spawn({
        damage: 999,
        x: 95 + (i % 4) * 35,
        y: 165 + Math.floor(i / 4) * 24,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×15',
      });
    }
    const beforePos = new Map(pool2.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
    // Compress top bound by 35px so pairwise passes leave a stuck pair needing relocation
    pool2.setBounds({ left: 50, right: 490, top: 175, bottom: 255 });
    pool2.update(16.67);
    let maxJump = 0;
    for (const item of pool2.getActiveView()) {
      const prev = beforePos.get(item.id);
      if (prev) {
        const d = Math.hypot(item.x - prev.x, item.y - prev.y);
        if (d > maxJump) maxJump = d;
      }
    }
    expect(maxJump).toBeLessThanOrEqual(145);
  });

  it('[R22-7 P2] overheat blastBands leading thermal front emits ZERO WebGL strokePath calls on fillTriangle fast path', () => {
    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;

    for (const flashEnabled of [true, false]) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity: flashEnabled ? 1 : 0 };
      s.consumeSimEvents([
        { type: 'overheat_blast', tick: 60, x: 270, y: 820, radius: 200, hitCount: 0 },
      ]);
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.fxGfx.strokePathCount, `blastBand flash=${flashEnabled} should emit 0 strokePath`).toBe(0);
      expect(s.fxGfx.fillRects.length).toBeGreaterThan(0);
    }

    s.events.emit('shutdown');
  });

  it('[R22-8 P1+P2] in-flight returning_blade phase ring, delayed_mortar warhead cap, and pierce_slug core spine sit over dark 0x11151d recessed vents with WCAG >= 3.0:1', () => {
    const cases: readonly { readonly label: string; readonly proj: DeliveryProjectileSnapshot }[] = [
      {
        label: 'returning_blade outbound',
        proj: { x: 270, y: 400, vx: 0, vy: -880, radius: 9, isCrit: false, inRedline: false, piercedCount: 0, delivery: 'returning_blade', bladePhase: 'outbound' },
      },
      {
        label: 'returning_blade hover',
        proj: { x: 270, y: 400, vx: 0, vy: 0, radius: 9, isCrit: false, inRedline: false, piercedCount: 0, delivery: 'returning_blade', bladePhase: 'hover' },
      },
      {
        label: 'returning_blade return',
        proj: { x: 270, y: 400, vx: 0, vy: 880, radius: 9, isCrit: false, inRedline: true, piercedCount: 0, delivery: 'returning_blade', bladePhase: 'return' },
      },
      {
        label: 'delayed_mortar mid-arc',
        proj: { x: 270, y: 400, vx: 0, vy: -600, radius: 7, isCrit: false, inRedline: false, piercedCount: 0, delivery: 'delayed_mortar', targetX: 270, targetY: 240, blastRadius: 70, fuseProgress: 0.5 },
      },
      {
        label: 'pierce_slug dart',
        proj: { x: 270, y: 400, vx: 0, vy: -1000, radius: 6, isCrit: false, inRedline: false, piercedCount: 0, delivery: 'pierce_slug' },
      },
    ];

    for (const c of cases) {
      for (const [flashVisible, flashIntensity, fLabel] of [
        [false, 0, '0%'],
        [true, 0.5, '50%'],
        [true, 1.0, '100%'],
      ] as const) {
        const g = new R22MockGraphics(true);
        drawDeliveryProjectile(g, c.proj, flashVisible, flashIntensity, 250);

        // Verify every bright emissive triangle painted OVER opaque metallic chassis (0x5d6775 / 0x7e8896 / 0x9aa4b2 / 0xb2926c)
        // is seated on dark recessed 0x11151d so blended WCAG >= 3.0:1 against its actual underlying surface!
        let checkedChassisBacked = 0;
        for (let i = 0; i < g.triangles.length; i += 1) {
          const tri = g.triangles[i]!;
          const px = (tri.x0 + tri.x1 + tri.x2) / 3;
          const py = (tri.y0 + tri.y1 + tri.y2) / 3;
          // Focus on the projectile body region around (270, 400), ignoring ground reticle at (270, 240)
          if (Math.hypot(px - 270, py - 400) > 26) {
            continue;
          }
          // Skip opaque dark chassis / structural fills themselves (L < 0.15)
          if (tri.alpha >= 0.99 && hexRelLum(tri.color) < 0.25) {
            continue;
          }
          if (tri.color === 0x11151d || tri.color === 0x181c24 || tri.color === 0x5d6775 || tri.color === 0x7e8896 || tri.color === 0x9aa4b2 || tri.color === 0xd9cbb5) {
            continue;
          }
          // Find topmost opaque chassis triangle under this emissive centroid
          let underlyingBg: number | null = null;
          for (let j = i - 1; j >= 0; j -= 1) {
            const bg = g.triangles[j]!;
            if (bg.alpha >= 0.99 && pointInTri(px, py, bg)) {
              underlyingBg = bg.color;
              break;
            }
          }
          if (underlyingBg === null) {
            continue;
          }
          checkedChassisBacked += 1;
          const cr = contrastRatioHex(tri.color, tri.alpha, underlyingBg);
          expect(
            cr,
            `${c.label} ${fLabel} tri #${i} (0x${tri.color.toString(16)}@${tri.alpha.toFixed(2)}) over 0x${underlyingBg.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        expect(checkedChassisBacked, `${c.label} ${fLabel} should inspect chassis-backed emissives`).toBeGreaterThan(0);
      }
    }
  });
});
