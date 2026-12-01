import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/index.ts';
import { CameraShakeController } from '../src/game/cameraShake.ts';
import {
  drawTurretBarrelProfile,
  resolveBurnZoneVisualTone,
  resolveTurretThermalPalette,
  type GraphicsLike,
} from '../src/render/turretVisuals.ts';
import {
  turretDefToCreateSimOptions,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Exact sRGB WCAG 1.4.11 & Geometry Helpers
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

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
  const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
  return !(hasNeg && hasPos);
}

// ---------------------------------------------------------------------------
// Minimal Mock Phaser Scene & Recording Graphics
// ---------------------------------------------------------------------------

interface StrokeRectRecord {
  x: number;
  y: number;
  w: number;
  h: number;
  width: number;
  color: number;
  alpha: number;
}

interface FillRectRecord {
  x: number;
  y: number;
  w: number;
  h: number;
  color: number;
  alpha: number;
}

class R21MockGraphics implements GraphicsLike {
  public triangles: RecordedTri[] = [];
  public fillRects: FillRectRecord[] = [];
  public strokeRects: StrokeRectRecord[] = [];
  public strokePathCount = 0;
  public fillPathCount = 0;
  public lastFillColor = 0;
  public lastFillAlpha = 1;
  public lastLineWidth = 1;
  public lastLineColor = 0;
  public lastLineAlpha = 1;
  public fillTriangle: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => R21MockGraphics;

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
      this.fillTriangle = undefined as unknown as R21MockGraphics['fillTriangle'];
    }
  }

  public clear(): this {
    this.triangles = [];
    this.fillRects = [];
    this.strokeRects = [];
    this.strokePathCount = 0;
    this.fillPathCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.lastFillColor = color;
    this.lastFillAlpha = alpha;
    return this;
  }

  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lastLineWidth = width;
    this.lastLineColor = color;
    this.lastLineAlpha = alpha;
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.lastFillColor, alpha: this.lastFillAlpha });
    return this;
  }

  public strokeRect(x: number, y: number, w: number, h: number): this {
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

interface R21SceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: R21MockGraphics;
  fxGfx: R21MockGraphics;
  hudGfx: R21MockGraphics;
  pointerDownLeft: boolean;
  tickPendingShakeMag: number;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  cameraShake: CameraShakeController;
  damageAggregator: {
    enqueue: (hit: { isRedline?: boolean; revealDelayMs?: number }) => void;
  };
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawTurret: (g: R21MockGraphics, fx: R21MockGraphics, angle: number, recoil: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function makeDummyAsher(id: number, x: number, y: number, hp = 1000): Asher {
  return {
    id,
    kind: 'ash-dragger',
    name: '灰行者',
    archetype: 'crawler',
    x,
    y,
    vx: 0,
    vy: 0,
    speed: 0,
    radius: 15,
    hp,
    maxHp: hp,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    kbResist: 1,
    contactDamage: 5,
    reward: 1,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
  };
}

function createSceneWithMocks(enableFastTriangle = true): { scene: AshtideScene; s: R21SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R21SceneAccess;
  s.worldGfx = new R21MockGraphics(enableFastTriangle);
  s.fxGfx = new R21MockGraphics(enableFastTriangle);
  s.hudGfx = new R21MockGraphics(enableFastTriangle);
  return { scene, s };
}

describe('R21 Independent 5-Category In-Run Combat Quality Audit Regressions', () => {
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

  it('[R21-1 P1] delayed_mortar detonation shake scales by hitCount strictly < 5.0px and obeys saturation refractory cooldown', () => {
    const { s } = createSceneWithMocks(true);

    // 1. Empty miss -> subtle thud (<= 1.2px)
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 10, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 0 },
    ]);
    expect(s.tickPendingShakeMag).toBeLessThanOrEqual(1.2);

    // 2. Small hit (1-2 targets) -> moderate punch (<= 3.6px)
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 11, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 2 },
    ]);
    expect(s.tickPendingShakeMag).toBeGreaterThanOrEqual(2.4);
    expect(s.tickPendingShakeMag).toBeLessThanOrEqual(3.6);

    // 3. Large multi-hit (>= 3 targets) -> punchy YET strictly < 5.0px (below boss_phase_change 5.0px & inside saturation refractory gate!)
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 12, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 6 },
    ]);
    const bigHitMag = s.tickPendingShakeMag;
    expect(bigHitMag).toBeGreaterThan(3.5);
    expect(bigHitMag).toBeLessThan(5.0);

    // 4. Verify CameraShakeController saturation refractory cooldown ACTUALLY gates rapid back-to-back mortar blasts
    const shaker = new CameraShakeController();
    // Saturate budget above 55% of 12.0 (>= 6.6)
    expect(shaker.addImpulse(bigHitMag, Math.PI / 2, 165)).toBeGreaterThan(0);
    shaker.sample(16);
    expect(shaker.addImpulse(bigHitMag, Math.PI / 2, 165)).toBeGreaterThan(0);
    shaker.sample(16);
    // Triggers 175ms saturation refractory cooldown because bigHitMag < 5.0 and traumaBudgetUsed >= 6.6
    expect(shaker.addImpulse(bigHitMag, Math.PI / 2, 165)).toBeGreaterThan(0);
    shaker.sample(50); // Only 50ms later (< 175ms refractory cooldown)
    expect(shaker.addImpulse(bigHitMag, Math.PI / 2, 165)).toBe(0);

    s.events.emit('shutdown');
  });

  it('[R21-2 P1] escalating_lance and returning_blade emit ZERO per-shot firing camera shake while heavy cannons keep bounded kick', () => {
    const { s } = createSceneWithMocks(true);

    const zeroShakeDeliveries: readonly TurretDelivery[] = [
      'rapid_stream',
      'escalating_lance',
      'returning_blade',
    ];
    const heavyKickDeliveries: readonly TurretDelivery[] = [
      'pierce_slug',
      'breach_scatter',
      'delayed_mortar',
    ];

    for (const delivery of zeroShakeDeliveries) {
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: 20,
          weaponId: 'ashrain',
          angle: -Math.PI / 2,
          muzzleX: 270,
          muzzleY: 820,
          heatRatio: 0.3,
          delivery,
        },
      ]);
      expect(s.tickPendingShakeMag, `${delivery} should have 0 firing camera shake`).toBe(0);
    }

    for (const delivery of heavyKickDeliveries) {
      s.consumeSimEvents([
        {
          type: 'fire',
          tick: 21,
          weaponId: 'ridgebreaker',
          angle: -Math.PI / 2,
          muzzleX: 270,
          muzzleY: 820,
          heatRatio: 0.3,
          delivery,
        },
      ]);
      expect(s.tickPendingShakeMag, `${delivery} should retain bounded heavy firing kick`).toBeGreaterThanOrEqual(1.0);
      expect(s.tickPendingShakeMag, `${delivery} firing kick stays <= 1.9px`).toBeLessThanOrEqual(1.9);
    }

    s.events.emit('shutdown');
  });

  it('[R21-3 P1] mortar bright spark 0xfef08a honors Flash-OFF remap, 50% ultra-white alpha cap, and strict 0% <= 25% <= 50% <= 100% monotonicity', () => {
    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;
    // Spawn mortar detonation while Flash is ON (creates 0xfef08a sparks in particle pool)
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.consumeSimEvents([
      { type: 'mortar_detonate', tick: 30, x: 270, y: 400, radius: 70, damage: 45, burnDurationTicks: 156, hitCount: 1 },
    ]);

    const measureSparkLuminances = (flashEnabled: boolean, flashIntensity: number) => {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled, flashIntensity };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      // Sparks are drawn as 2px thick line quads (2 triangles each) on fxGfx near (270, 400)
      const nearSparks = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return (
          Math.hypot(cx - 270, cy - 400) < 40 &&
          t.color !== 0xfdba74 &&
          t.color !== 0xff6b2b &&
          t.color !== 0xd4a56a
        );
      });
      expect(nearSparks.length).toBeGreaterThan(0);
      const rawPaleYellow = nearSparks.filter((t) => t.color === 0xfef08a);
      const peakLum = Math.max(...nearSparks.map((t) => hexRelLum(blendOverBg(t.color, t.alpha, ASPHALT_HEX))));
      const maxPaleAlpha = rawPaleYellow.length > 0 ? Math.max(...rawPaleYellow.map((t) => t.alpha)) : 0;
      return { rawPaleYellowCount: rawPaleYellow.length, peakLum, maxPaleAlpha };
    };

    const off = measureSparkLuminances(false, 0);
    const q25 = measureSparkLuminances(true, 0.25);
    const half = measureSparkLuminances(true, 0.5);
    const full = measureSparkLuminances(true, 1.0);

    // 1. Mid-flight Flash-OFF toggle MUST remap 0xfef08a -> muted amber (zero raw 0xfef08a leak!)
    expect(off.rawPaleYellowCount).toBe(0);
    expect(off.peakLum).toBeLessThanOrEqual(0.29);

    // 2. 50% Flash MUST obey ultra-white spark cap (alpha <= 0.65 -> blended lum <= 0.45, NOT 0.825 / 0.5964)
    expect(half.rawPaleYellowCount).toBeGreaterThan(0);
    expect(half.maxPaleAlpha).toBeLessThanOrEqual(0.65);

    // 3. Strict monotonicity across all 4 accessibility tiers
    expect(off.peakLum).toBeLessThanOrEqual(q25.peakLum + 1e-6);
    expect(q25.peakLum).toBeLessThanOrEqual(half.peakLum + 1e-6);
    expect(half.peakLum).toBeLessThanOrEqual(full.peakLum + 1e-6);

    s.events.emit('shutdown');
  });

  it('[R21-4 P1] returning_blade preserves molten-gold Redline damage attribution across hover slices and phase-transition ticks', () => {
    const runBladeScenario = (
      mode: 'hover_mid' | 'hover_to_return' | 'outbound_to_hover' | 'non_redline_hover',
    ): boolean[] => {
      const { scene, s } = createSceneWithMocks(true);
      s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel).turretSpec;
      s.sim.tideState.pendingSpawns.length = 0;
      s.sim.ashers.length = 0;
      s.sim.projectiles.length = 0;
      // Cool turret out of Redline so attribution MUST come from the projectile itself
      s.sim.turret.heat = 10;
      s.sim.turret.inRedlineZone = false;
      s.pointerDownLeft = false;

      if (mode === 'hover_mid' || mode === 'hover_to_return' || mode === 'non_redline_hover') {
        // Place two ashers 35px away from hover center (inside hoverRadius 26 + asher.radius 15 = 41px, WAY outside 4px!)
        s.sim.ashers.push(
          makeDummyAsher(8101, 270 + 35, 420, 2000),
          makeDummyAsher(8102, 270 - 35, 420, 2000),
        );
        s.sim.projectiles.push({
          id: 9701,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 420,
          prevX: 270,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 9,
          damage: 60,
          baseDamage: 60,
          isCrit: false,
          inRedline: mode !== 'non_redline_hover',
          pierceLeft: 4,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 20,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 420,
          blastRadius: 26,
          bladePhase: 'hover',
          hoverTicksLeft: mode === 'hover_to_return' ? 1 : 6,
          bladeMaxPierce: 4,
          returnDamageMult: 1.34,
          knockback: 11,
        });
        if (mode === 'non_redline_hover') {
          // Add an unrelated Redline bullet far away to verify no false hijack
          s.sim.projectiles.push({
            id: 9702,
            weaponId: 'ashrain',
            delivery: 'rapid_stream',
            x: 100,
            y: 200,
            prevX: 100,
            prevY: 215,
            vx: 0,
            vy: -900,
            radius: 4,
            damage: 15,
            baseDamage: 15,
            isCrit: false,
            inRedline: true,
            pierceLeft: 0,
            piercedCount: 0,
            bouncesLeft: 0,
            bouncedCount: 0,
            hitIds: [],
            lifeTicks: 5,
          });
        }
      } else {
        // outbound_to_hover transition tick: blade moves from (270, 434) to apex (270, 420) hitting target on the way, then engine clears hitIds=[]
        s.sim.ashers.push(makeDummyAsher(8103, 270, 426, 2000));
        s.sim.projectiles.push({
          id: 9703,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 270,
          y: 432,
          prevX: 270,
          prevY: 446,
          vx: 0,
          vy: -880,
          radius: 9,
          damage: 60,
          baseDamage: 60,
          isCrit: false,
          inRedline: true,
          pierceLeft: 4,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 19,
          originX: 270,
          originY: 820,
          targetX: 270,
          targetY: 420,
          maxRange: 400,
          blastRadius: 26,
          bladePhase: 'outbound',
          hoverTicksLeft: 27,
          bladeMaxPierce: 4,
          returnDamageMult: 1.34,
          knockback: 11,
        });
      }

      const enqueuedRedline: boolean[] = [];
      const origEnqueue = s.damageAggregator.enqueue.bind(s.damageAggregator);
      vi.spyOn(s.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedRedline.push(Boolean(hit.isRedline));
        return origEnqueue(hit);
      });

      scene.update(16, 16.67);
      s.events.emit('shutdown');
      return enqueuedRedline;
    };

    const hoverMid = runBladeScenario('hover_mid');
    expect(hoverMid.length).toBe(2);
    expect(hoverMid.every((v) => v === true)).toBe(true);

    const hoverToReturn = runBladeScenario('hover_to_return');
    expect(hoverToReturn.length).toBe(2);
    expect(hoverToReturn.every((v) => v === true)).toBe(true);

    const outboundToHover = runBladeScenario('outbound_to_hover');
    expect(outboundToHover.length).toBe(1);
    expect(outboundToHover[0]).toBe(true);

    const nonRedlineHover = runBladeScenario('non_redline_hover');
    expect(nonRedlineHover.length).toBe(2);
    expect(nonRedlineHover.every((v) => v === false)).toBe(true);

    // Adversarial anti-hijack subcases (R2): stale hovering blades & idle transitions must NEVER hijack unrelated hits
    const runHijackSubcase = (
      subcase: 'stale_ricochet' | 'stale_overheat_blast' | 'stale_vs_new_blade' | 'idle_hover_to_return',
    ): boolean[] => {
      const { scene, s } = createSceneWithMocks(true);
      s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID.tidereel).turretSpec;
      s.sim.tideState.pendingSpawns.length = 0;
      s.sim.ashers.length = 0;
      s.sim.projectiles.length = 0;
      s.sim.turret.heat = 10;
      s.sim.turret.inRedlineZone = false;
      s.pointerDownLeft = false;

      // Target at (305, 420) — 35px from Redline blade at (270, 420)
      s.sim.ashers.push(makeDummyAsher(8201, 305, 420, 2000));
      // Stale Redline blade already sliced target 8201 on an earlier hover tick (8201 already in hitIds!)
      s.sim.projectiles.push({
        id: 9801,
        weaponId: 'tidereel',
        delivery: 'returning_blade',
        x: 270,
        y: 420,
        prevX: 270,
        prevY: 420,
        vx: 0,
        vy: 0,
        radius: 9,
        damage: 60,
        baseDamage: 60,
        isCrit: false,
        inRedline: true,
        pierceLeft: 3,
        piercedCount: 1,
        bouncesLeft: 0,
        bouncedCount: 0,
        hitIds: [8201],
        lifeTicks: 25,
        originX: 270,
        originY: 820,
        targetX: 270,
        targetY: 420,
        blastRadius: 26,
        bladePhase: 'hover',
        hoverTicksLeft: subcase === 'idle_hover_to_return' ? 1 : 10,
        bladeMaxPierce: 4,
        returnDamageMult: 1.34,
        knockback: 11,
      });

      if (subcase === 'stale_ricochet' || subcase === 'idle_hover_to_return') {
        // Consumed non-Redline ricochet child (pierceLeft = 0) impacting target 8201 this tick
        s.sim.projectiles.push({
          id: 9802,
          weaponId: 'tidereel',
          delivery: 'rapid_stream',
          x: 305,
          y: 428,
          prevX: 305,
          prevY: 440,
          vx: 0,
          vy: -900,
          radius: 4,
          damage: 20,
          baseDamage: 20,
          isCrit: false,
          inRedline: false,
          pierceLeft: 0,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 1,
          hitIds: [],
          lifeTicks: 2,
        });
      } else if (subcase === 'stale_vs_new_blade') {
        // Second NON-Redline hovering blade 40px away (further than stale Redline blade's 35px!) newly slicing 8201
        s.sim.projectiles.push({
          id: 9803,
          weaponId: 'tidereel',
          delivery: 'returning_blade',
          x: 345,
          y: 420,
          prevX: 345,
          prevY: 420,
          vx: 0,
          vy: 0,
          radius: 9,
          damage: 50,
          baseDamage: 50,
          isCrit: false,
          inRedline: false,
          pierceLeft: 4,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          hitIds: [],
          lifeTicks: 20,
          originX: 270,
          originY: 820,
          targetX: 345,
          targetY: 420,
          blastRadius: 26,
          bladePhase: 'hover',
          hoverTicksLeft: 10,
          bladeMaxPierce: 4,
          returnDamageMult: 1.34,
          knockback: 11,
        });
      } else if (subcase === 'stale_overheat_blast') {
        // Trigger an overheat_blast on target 8201 while stale Redline blade hovers 35px away
        s.sim.ashers[0]!.y = 740;
        s.sim.projectiles[0]!.y = 740;
        s.sim.projectiles[0]!.prevY = 740;
        s.sim.projectiles[0]!.targetY = 740;
        s.sim.turret.heat = 99.5;
        s.sim.turret.fireCooldown = 0;
        s.sim.cardMods.overheatBlastRadius = 220;
        s.sim.cardMods.overheatBlastDamage = 35;
        s.pointerDownLeft = true;
      }

      const enqueuedRedline: boolean[] = [];
      const origEnqueue = s.damageAggregator.enqueue.bind(s.damageAggregator);
      vi.spyOn(s.damageAggregator, 'enqueue').mockImplementation((hit) => {
        enqueuedRedline.push(Boolean(hit.isRedline));
        return origEnqueue(hit);
      });

      scene.update(16, 16.67);
      s.events.emit('shutdown');
      return enqueuedRedline;
    };

    const staleRicochet = runHijackSubcase('stale_ricochet');
    expect(staleRicochet.length).toBe(1);
    expect(staleRicochet[0]).toBe(false);

    const staleBlast = runHijackSubcase('stale_overheat_blast');
    expect(staleBlast.length).toBeGreaterThanOrEqual(1);
    expect(staleBlast.every((v) => v === false)).toBe(true);

    const staleVsNewBlade = runHijackSubcase('stale_vs_new_blade');
    expect(staleVsNewBlade.length).toBe(1);
    expect(staleVsNewBlade[0]).toBe(false);

    const idleHoverToReturn = runHijackSubcase('idle_hover_to_return');
    expect(idleHoverToReturn.length).toBe(1);
    expect(idleHoverToReturn[0]).toBe(false);
  });

  it('[R21-5 P1] eliminates 60Hz per-frame heap allocations in drawTurretBarrelProfile & drawBurnZone while keeping public resolvers pure', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');

    // 1. No inline array allocation inside escalating_lance barrel renderer
    expect(src).not.toMatch(/const\s+ringAxials\s*=\s*\[/);
    expect(src).not.toMatch(/const\s+ringHalfWs\s*=\s*\[/);

    // 2. drawTurretBarrelProfile & drawBurnZone must use internal zero-allocation scratch fillers
    const barrelBody = src.slice(src.indexOf('export function drawTurretBarrelProfile('));
    const barrelEnd = barrelBody.indexOf('export function drawDeliveryProjectile(');
    const barrelSlice = barrelBody.slice(0, barrelEnd);
    expect(barrelSlice).not.toContain('resolveTurretThermalPalette(');

    const burnSlice = src.slice(src.indexOf('export function drawBurnZone('));
    expect(burnSlice).not.toContain('resolveBurnZoneVisualTone(');

    // 3. Public helpers remain pure & non-aliasing across sequential calls
    const pA = resolveTurretThermalPalette(0.15, false, true, 1);
    const pB = resolveTurretThermalPalette(0.8, true, true, 1);
    expect(pA).not.toBe(pB);
    expect(pA.color).not.toBe(pB.color);

    const bA = resolveBurnZoneVisualTone(100, 156, false, 0, 0);
    const bB = resolveBurnZoneVisualTone(10, 156, true, 1, 300);
    expect(bA).not.toBe(bB);
    expect(bA.fade).not.toBe(bB.fade);
  });

  it('[R21-6 P1] executes zero WebGL strokePath/strokeRect calls on in-run combat turret gauges, breach strip, and overheat/breach frames', () => {
    const { s } = createSceneWithMocks(true);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;
    s.sim.turret.throttleTier = 2;
    s.sim.turret.throttleLabel = '急射';
    s.sim.turret.heat = 82;
    s.sim.turret.inRedlineZone = true;
    s.sim.turret.overheated = true;
    s.breachFlashMs = 200;
    s.breachFlashTotalMs = 260;
    s.breachFlashPeakScale = 1;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    s.worldGfx.clear();
    s.fxGfx.clear();
    s.hudGfx.clear();
    s.renderWorld(1);
    s.renderHud();

    expect(s.worldGfx.strokePathCount).toBe(0);
    expect(s.worldGfx.strokeRects.length).toBe(0);
    expect(s.fxGfx.strokePathCount).toBe(0);
    expect(s.hudGfx.strokePathCount).toBe(0);
    expect(s.hudGfx.strokeRects.length).toBe(0);
    // Still actually drew triangles & rects for turret gauges + breach + overheat borders
    expect(s.worldGfx.triangles.length).toBeGreaterThan(80);
    expect(s.hudGfx.fillRects.length).toBeGreaterThan(10);

    s.events.emit('shutdown');
  });

  it('[R21-7 P1] seats all 6 turret barrel thermal indicators in dark 0x11151d recessed vents with WCAG >= 3.0:1 over actual underlying metal', () => {
    const targetDeliveries: readonly TurretDelivery[] = TURRET_DELIVERIES;
    const states: readonly [number, boolean, boolean, number, string][] = [
      [0.15, false, false, 0, 'cool-off'],
      [0.15, false, true, 1, 'cool-on'],
      [0.55, false, false, 0, 'warm-off'],
      [0.8, true, false, 0, 'redline-off'],
      [0.8, true, true, 1, 'redline-on'],
      [0.95, false, false, 0, 'critical-off'],
    ];

    for (const delivery of targetDeliveries) {
      for (const [heat, inRedline, flashVisible, flashIntensity, label] of states) {
        const g = new R21MockGraphics(true);
        const cx = 270;
        const cy = 820;
        drawTurretBarrelProfile(g, cx, cy, -Math.PI / 2, 0, delivery, heat, inRedline, flashVisible, flashIntensity);
        const palette = resolveTurretThermalPalette(heat, inRedline, flashVisible, flashIntensity);

        let checkedIndicators = 0;
        for (let i = 0; i < g.triangles.length; i += 1) {
          const tri = g.triangles[i]!;
          const isAccent = tri.color === palette.accentColor && Math.abs(tri.alpha - palette.accentAlpha) < 1e-4;
          const isPrimary = tri.color === palette.color && Math.abs(tri.alpha - palette.alpha) < 1e-4;
          if (!isAccent && !isPrimary) {
            continue;
          }
          // Find the topmost prior opaque background triangle covering this thermal triangle's centroid
          const px = (tri.x0 + tri.x1 + tri.x2) / 3;
          const py = (tri.y0 + tri.y1 + tri.y2) / 3;
          let underlyingBg = ASPHALT_HEX;
          let coveredByChassis = false;
          for (let j = i - 1; j >= 0; j -= 1) {
            const bg = g.triangles[j]!;
            if (bg.alpha >= 0.99 && pointInTri(px, py, bg)) {
              underlyingBg = bg.color;
              coveredByChassis = true;
              break;
            }
          }
          if (!coveredByChassis) {
            // Protruding over open asphalt (e.g. lance tip or sawblade teeth): still check >= 3.0:1 vs asphalt
            const crAir = contrastRatioHex(tri.color, tri.alpha, ASPHALT_HEX);
            expect(crAir, `${delivery} ${label} open-air thermal tri #${i}`).toBeGreaterThanOrEqual(3.0);
            continue;
          }
          checkedIndicators += 1;
          const cr = contrastRatioHex(tri.color, tri.alpha, underlyingBg);
          expect(
            cr,
            `${delivery} ${label} thermal tri #${i} (0x${tri.color.toString(16)}@${tri.alpha.toFixed(2)}) over 0x${underlyingBg.toString(16)}`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        expect(checkedIndicators, `${delivery} ${label} checked thermal indicators`).toBeGreaterThan(0);
      }
    }
  });

  it('[R21-8 P2] keeps all 5 non-rapid_stream turret barrels in incandescent critical overheat visuals throughout lockout even at 40% heat', () => {
    // 1. Direct thermal palette API honors overheated = true even at heatRatio = 0.40
    const critNormal = resolveTurretThermalPalette(0.95, false, true, 1.0, false);
    const coolNormal = resolveTurretThermalPalette(0.4, false, true, 1.0, false);
    const jammedAt40 = resolveTurretThermalPalette(0.4, false, true, 1.0, true);
    const jammedOffAt40 = resolveTurretThermalPalette(0.4, false, false, 0, true);
    const critOff = resolveTurretThermalPalette(0.95, false, false, 0, false);

    expect(jammedAt40.color).toBe(critNormal.color);
    expect(jammedAt40.color).not.toBe(coolNormal.color);
    expect(jammedOffAt40.color).toBe(critOff.color);

    // 2. Scene drawTurret passes turret.overheated to all 5 non-rapid_stream turrets
    const bespokeIds = ['ridgebreaker', 'mawbore', 'ashlance', 'cinderlob', 'tidereel'] as const;
    for (const id of bespokeIds) {
      const { s } = createSceneWithMocks(true);
      s.sim.phase = 'combat';
      s.sim.turret.spec = turretDefToCreateSimOptions(TURRET_BY_ID[id]).turretSpec;
      s.sim.turret.overheated = true;
      s.sim.turret.heat = 40; // cooling during lockout — must NOT revert to cyan-blue 0x67b8e8 / 0x8dd4f8!
      s.sim.turret.inRedlineZone = false;
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);

      const coolBlueTris = s.worldGfx.triangles.filter(
        (t) => t.color === 0x67b8e8 || t.color === coolNormal.color,
      );
      const critRedTris = s.worldGfx.triangles.filter((t) => t.color === critNormal.color);
      expect(coolBlueTris.length, `${id} locked out at 40% heat must not render cool cyan-blue`).toBe(0);
      expect(critRedTris.length, `${id} locked out at 40% heat must render critical crimson glow`).toBeGreaterThan(0);

      s.events.emit('shutdown');
    }

    // Sanity: TURRET_DELIVERIES stays intact
    expect(TURRET_DELIVERIES.length).toBe(6);
  });
});
