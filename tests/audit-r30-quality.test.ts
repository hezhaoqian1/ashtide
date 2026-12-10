import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CameraShakeController,
  MAX_SHAKE_PX,
  SHAKE_IMPULSE_PRESETS,
} from '../src/game/cameraShake.ts';
import type { BladePhase, SimState } from '../src/sim/index.ts';
import { TOP_ENGAGE_Y } from '../src/sim/constants.ts';
import {
  ACID_SPIT_LIFE_MS,
  DEFAULT_ACCESSIBILITY,
  ENRAGE_IGNITION_LIFE_MS,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  SPLIT_POD_LIFE_MS,
  VOLATILE_DETONATE_LIFE_MS,
  type AccessibilitySettings,
  type AshlingDebutBannerController,
  type DamageNumberPool,
  type GraphicsLike,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const SURFACE_ASPHALT_HEX = HORDE_FX_ASPHALT_HEX; // 0x25282f
const SURFACE_BUNKER_HEX = 0x2f343e;
const SURFACE_LANE_DASH_HEX = 0x333845;

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function blendedLuminance8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function blendedContrast(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance(fgHex, alpha, bgHex);
  const lBg = blendedLuminance(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function blendedContrast8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance8Bit(fgHex, alpha, bgHex);
  const lBg = blendedLuminance8Bit(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function makeA11y(flashEnabled: boolean, flashIntensity: number): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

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

class R30MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public triangles: RecordedTri[] = [];
  public lineStyleCalls = 0;
  public strokePathCalls = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.lineStyleCalls = 0;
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
  public lineStyle(): this {
    this.lineStyleCalls += 1;
    return this;
  }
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

interface R30LabelAccess {
  x: number;
  y: number;
  visible: boolean;
  setVisible(v: boolean): unknown;
  setPosition(x: number, y: number): unknown;
}

interface R30HpTrailEntry {
  ratio: number;
  holdMs: number;
}

interface R30SceneAccess {
  sim: SimState;
  worldGfx: R30MockGraphics;
  fxGfx: R30MockGraphics;
  hudGfx: R30MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  bannerTimerMs: number;
  bannerLabel: R30LabelAccess;
  sweepCalloutTimerMs: number;
  sweepCalloutLabel: R30LabelAccess;
  overheatReticleLabel: R30LabelAccess;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossWarningPlateBottomY: number;
  stressTargetCount: number;
  ashlingDebutBanner: AshlingDebutBannerController;
  damageNumberPool: DamageNumberPool;
  seenProjectileIds: Set<number>;
  redlineProjectileIds: Set<number>;
  bladePhaseByProjId: Map<number, BladePhase>;
  hpTrailMap: Map<number, R30HpTrailEntry>;
  hpTrailPool: R30HpTrailEntry[];
  idStringCache: Map<number, string>;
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
  getBannerPlateBottomY(): number;
  getAshlingDebutPlateBottomY(): number;
  syncDamageNumberTopBound(
    bossBarVisible: boolean,
    bossWarningPlateBottomY?: number,
    bossLawBadgeVisible?: boolean,
  ): void;
  syncRedlineProjectiles(redlineBoostNow: boolean, emitBladeAudio?: boolean): void;
  updateVisualEffects(rawDtMs: number, effDtMs: number, frozenDtMs: number): void;
  renderWorld(alpha: number): void;
  drawTurret(g: R30MockGraphics, fx: R30MockGraphics, angle: number, recoil: number): void;
}

function createHarness() {
  const scene = new AshtideScene();
  const s = scene as unknown as R30SceneAccess;
  const worldGfx = new R30MockGraphics();
  const fxGfx = new R30MockGraphics();
  const hudGfx = new R30MockGraphics();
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

describe('R30-A 5-Category Quality Audit Regressions (D1..D5)', () => {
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

  it('[R30-D1 · Cat 1 · 震屏过度] CameraShakeController holds duty <= 65% and maxCalmRun >= 6f across all 9 sustained streams while preserving single-pulse feel and heavy escalation', () => {
    const dtMs = 16.67;
    const totalFrames = 300;

    const streams: ReadonlyArray<{
      readonly label: string;
      readonly triggerFrame: (ctrl: CameraShakeController, f: number) => void;
    }> = [
      {
        label: 'crit@2f',
        triggerFrame: (ctrl, f) => {
          if (f % 2 === 0) ctrl.trigger('crit', Math.PI / 2);
        },
      },
      {
        label: 'crit@12f',
        triggerFrame: (ctrl, f) => {
          if (f % 12 === 0) ctrl.trigger('crit', Math.PI / 2);
        },
      },
      {
        label: 'kill@13f',
        triggerFrame: (ctrl, f) => {
          if (f % 13 === 0) ctrl.trigger('kill', Math.PI / 2);
        },
      },
      {
        label: 'crit_kill@7f',
        triggerFrame: (ctrl, f) => {
          if (f % 7 === 0) ctrl.trigger('crit_kill', Math.PI / 2);
        },
      },
      {
        label: 'crit_kill@14f',
        triggerFrame: (ctrl, f) => {
          if (f % 14 === 0) ctrl.trigger('crit_kill', Math.PI / 2);
        },
      },
      {
        label: 'spitter 2.5px/115ms@2f',
        triggerFrame: (ctrl, f) => {
          if (f % 2 === 0) ctrl.addImpulse(2.5, Math.PI / 2, 115);
        },
      },
      {
        label: 'spitter 2.5px/115ms@12f',
        triggerFrame: (ctrl, f) => {
          if (f % 12 === 0) ctrl.addImpulse(2.5, Math.PI / 2, 115);
        },
      },
      {
        label: 'mortar 4.2px/155ms@7f',
        triggerFrame: (ctrl, f) => {
          if (f % 7 === 0) ctrl.addImpulse(4.2, Math.PI / 2, 155);
        },
      },
      {
        label: 'mixed heavy_fire (3.2px/140ms@28f) + crit_kill@14f',
        triggerFrame: (ctrl, f) => {
          if (f % 28 === 0) ctrl.addImpulse(3.2, Math.PI / 2, 140);
          if (f % 14 === 0) ctrl.trigger('crit_kill', Math.PI / 2);
        },
      },
    ];

    for (const stream of streams) {
      const ctrl = new CameraShakeController();
      let activeFrames = 0;
      let curCalmRun = 0;
      let maxCalmRun = 0;
      let maxMag = 0;

      for (let f = 0; f < totalFrames; f += 1) {
        stream.triggerFrame(ctrl, f);
        const off = ctrl.sample(dtMs, false);
        const mag = Math.hypot(off.x, off.y);
        if (mag > maxMag) {
          maxMag = mag;
        }
        const isActive = ctrl.getActivePulseCount() > 0 || mag > 0.01;
        if (isActive) {
          activeFrames += 1;
          curCalmRun = 0;
        } else {
          curCalmRun += 1;
          if (curCalmRun > maxCalmRun) {
            maxCalmRun = curCalmRun;
          }
        }
      }

      const duty = activeFrames / totalFrames;
      expect(maxMag, `${stream.label}: maxMag <= MAX_SHAKE_PX`).toBeLessThanOrEqual(
        MAX_SHAKE_PX + 1e-6,
      );
      expect(
        duty,
        `${stream.label}: duty=${(duty * 100).toFixed(1)}% (${activeFrames}/${totalFrames}, maxCalmRun=${maxCalmRun}f) must be <= 65%`,
      ).toBeLessThanOrEqual(0.65);
      expect(
        maxCalmRun,
        `${stream.label}: maxCalmRun=${maxCalmRun}f (duty=${(duty * 100).toFixed(1)}%) must be >= 6 frames (>=100ms calm)`,
      ).toBeGreaterThanOrEqual(6);
    }

    // Preserve single-pulse feel for crit / kill / crit_kill
    for (const kind of ['crit', 'kill', 'crit_kill'] as const) {
      const single = new CameraShakeController();
      const applied = single.trigger(kind, Math.PI / 2);
      expect(applied).toBeCloseTo(SHAKE_IMPULSE_PRESETS[kind].magnitude, 5);
      const first = single.sample(dtMs, false);
      expect(Math.hypot(first.x, first.y)).toBeCloseTo(SHAKE_IMPULSE_PRESETS[kind].magnitude, 3);
      for (let f = 0; f < 20; f += 1) {
        single.sample(dtMs, false);
      }
      expect(single.getActivePulseCount()).toBe(0);
    }

    // Preserve heavy climax escalation (boss_phase_change 5.0 -> overheat_blast 6.5)
    const esc = new CameraShakeController();
    expect(esc.trigger('boss_phase_change', Math.PI / 2)).toBeGreaterThan(0);
    esc.sample(32, false);
    expect(esc.trigger('boss_phase_change', Math.PI / 2)).toBe(0);
    expect(esc.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    esc.sample(32, false);
    expect(esc.trigger('overheat_blast', Math.PI / 2)).toBe(0);
  });

  it('[R30-D2 · Cat 2 · 闪白单调性] Redline muzzleFlash outer star is strictly luminance-monotonic across 0% <= 1% <= 5% <= 50% <= 100% for t ∈ [1.0, 0.6, 0.4, 0.25] over dark surfaces and clears WCAG >= 3.0:1 at Flash-OFF onset', () => {
    const { s, worldGfx, fxGfx } = createHarness();
    const levels: ReadonlyArray<{
      readonly label: string;
      readonly flashEnabled: boolean;
      readonly flashIntensity: number;
    }> = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
      { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ];
    const tValues = [1.0, 0.6, 0.4, 0.25] as const;
    const surfaces = [SURFACE_BUNKER_HEX, SURFACE_ASPHALT_HEX, SURFACE_LANE_DASH_HEX] as const;

    for (const t of tValues) {
      const samples = levels.map((lvl) => {
        s.accessibility = makeA11y(lvl.flashEnabled, lvl.flashIntensity);
        s.muzzleFlash = {
          remainingMs: 55 * t,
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
          lvl.flashEnabled && lvl.flashIntensity > 0
            ? (((Math.round(0xe8 + (0xff - 0xe8) * lvl.flashIntensity) << 16) |
                (Math.round(0x7a + (0x8c - 0x7a) * lvl.flashIntensity) << 8) |
                Math.round(0x38 + (0x3a - 0x38) * lvl.flashIntensity)) >>>
              0)
            : 0xe87a38;
        const tri = fxGfx.triangles.find((tr) => tr.color === expectedColor);
        expect(tri, `redline muzzle outer star @ t=${t} ${lvl.label}`).toBeDefined();
        return { label: lvl.label, color: tri!.color, alpha: tri!.alpha };
      });

      // Exact 0.96 peak preserved at t=1.0, flashIntensity=1.0
      if (t === 1.0) {
        expect(samples[samples.length - 1]!.alpha).toBeCloseTo(0.96, 6);
        const crOffBunker = blendedContrast(samples[0]!.color, samples[0]!.alpha, SURFACE_BUNKER_HEX);
        expect(
          crOffBunker,
          `Flash-OFF redline onset CR=${crOffBunker.toFixed(3)} >= 3.0 over #2f343e`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      for (const bg of surfaces) {
        const lums = samples.map((sample) => blendedLuminance(sample.color, sample.alpha, bg));
        const lums8 = samples.map((sample) => blendedLuminance8Bit(sample.color, sample.alpha, bg));
        for (let i = 1; i < lums.length; i += 1) {
          expect(
            lums[i]!,
            `t=${t} bg=#${bg.toString(16)}: L(${samples[i]!.label})=${lums[i]!.toFixed(5)} must be >= L(${samples[i - 1]!.label})=${lums[i - 1]!.toFixed(5)}`,
          ).toBeGreaterThanOrEqual(lums[i - 1]!);
          expect(
            lums8[i]!,
            `t=${t} bg=#${bg.toString(16)} (8-bit): L(${samples[i]!.label})=${lums8[i]!.toFixed(5)} must be >= L(${samples[i - 1]!.label})=${lums8[i - 1]!.toFixed(5)}`,
          ).toBeGreaterThanOrEqual(lums8[i - 1]!);
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R30-D3b · Cat 3 · 数字/标注遮挡] Keeps overheatReticleLabel strictly below Ashling debut banner plate (y=74..124 -> labelY >= debutBottom + 12)', () => {
    const { s } = createHarness();
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.sweepCalloutTimerMs = 0;
    s.sweepCalloutLabel.setVisible(false);
    s.bossBarBoundsApplied = false;
    s.bossLawBadgeVisible = false;
    s.bossWarningPlateBottomY = 0;
    s.sim.turret.overheated = true;
    s.sim.turret.heat = s.sim.turret.spec.maxHeat;
    s.aimX = 270;
    s.aimY = 60;

    // Steady hold state of Ashling debut banner (Tide 6 Slag Aegis, compact R1.5 h=46 -> y=74..120)
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s.ashlingDebutBanner.update(160);
    const debutBottomHold = s.getAshlingDebutPlateBottomY();
    expect(debutBottomHold).toBeGreaterThanOrEqual(120);

    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} must clear Ashling debut plate bottom (${debutBottomHold} + 12 = ${debutBottomHold + 12})`,
    ).toBeGreaterThanOrEqual(debutBottomHold + 12);

    // Fade-in state (R86-F7b: plateY=68..114 -> debutBottom=Math.max(120, 114)=120 -> labelY >= 132)
    s.ashlingDebutBanner.reset();
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    const debutBottomFadeIn = s.getAshlingDebutPlateBottomY();
    expect(debutBottomFadeIn).toBe(120);

    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} must clear fade-in Ashling debut plate (${debutBottomFadeIn} + 12 = ${debutBottomFadeIn + 12})`,
    ).toBeGreaterThanOrEqual(debutBottomFadeIn + 12);

    // Explicit direct debut clearance guard even when routine banner plate bottom is decoupled (0)
    const bannerSpy = vi.spyOn(s, 'getBannerPlateBottomY').mockReturnValue(0);
    s.ashlingDebutBanner.reset();
    expect(s.ashlingDebutBanner.onTideEntered(6, false)).toBe(true);
    s.ashlingDebutBanner.update(160);
    const debutBottomDirect = s.getAshlingDebutPlateBottomY();
    expect(debutBottomDirect).toBeGreaterThanOrEqual(120);
    s.renderWorld(1);
    expect(s.overheatReticleLabel.visible).toBe(true);
    expect(
      s.overheatReticleLabel.y,
      `overheatReticleLabel.y=${s.overheatReticleLabel.y} must directly clear getAshlingDebutPlateBottomY (${debutBottomDirect} + 12 = ${debutBottomDirect + 12})`,
    ).toBeGreaterThanOrEqual(debutBottomDirect + 12);
    bannerSpy.mockRestore();

    s.events.emit('shutdown');
  });

  it('[R30-D4-scene · Cat 4 · 掉帧 / 60Hz GC & WebGL] Eliminates WebGL drawTurret worldGfx lineStyle, reuses damageBoundsScratch identity, and prunes Sets/Maps via stable pre-bound forEach callbacks', () => {
    const { s, worldGfx, fxGfx } = createHarness();

    // 1. WebGL drawTurret (fillTriangle present) invokes lineStyle 0 times on worldGfx
    const turretStates: ReadonlyArray<{
      readonly label: string;
      readonly heatRatio: number;
      readonly inRedline: boolean;
      readonly overheated: boolean;
    }> = [
      { label: 'normal', heatRatio: 0.3, inRedline: false, overheated: false },
      { label: 'redline', heatRatio: 0.82, inRedline: true, overheated: false },
      { label: 'danger', heatRatio: 0.94, inRedline: true, overheated: false },
      { label: 'overheated', heatRatio: 1.0, inRedline: false, overheated: true },
    ];
    for (const st of turretStates) {
      s.sim.turret.overheated = st.overheated;
      s.sim.turret.heat = s.sim.turret.spec.maxHeat * st.heatRatio;
      s.sim.turret.inRedlineZone = st.inRedline;
      worldGfx.clear();
      fxGfx.clear();
      s.drawTurret(worldGfx, fxGfx, -Math.PI / 2, 0.25);
      expect(
        worldGfx.lineStyleCalls,
        `WebGL drawTurret (${st.label}) must make 0 lineStyle() calls on worldGfx`,
      ).toBe(0);
      expect(
        worldGfx.strokePathCalls,
        `WebGL drawTurret (${st.label}) must make 0 strokePath() calls on worldGfx`,
      ).toBe(0);
    }

    // 2. syncDamageNumberTopBound passes the exact same damageBoundsScratch object identity while updating top
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.ashlingDebutBanner.dismiss();
    const receivedRefs: Array<RenderRoadBounds | null> = [];
    const receivedTops: number[] = [];
    const origSetBounds = s.damageNumberPool.setBounds.bind(s.damageNumberPool);
    const setBoundsSpy = vi
      .spyOn(s.damageNumberPool, 'setBounds')
      .mockImplementation((bounds: RenderRoadBounds | null) => {
        receivedRefs.push(bounds);
        receivedTops.push(bounds ? bounds.top : -1);
        origSetBounds(bounds);
      });

    s.syncDamageNumberTopBound(true, 0, false);
    s.syncDamageNumberTopBound(true, 0, true);
    s.syncDamageNumberTopBound(false, 284, false);
    s.syncDamageNumberTopBound(false, 0, false);
    s.stressTargetCount = 1;
    s.syncDamageNumberTopBound(false, 0, false);
    s.stressTargetCount = 0;

    expect(setBoundsSpy).toHaveBeenCalledTimes(5);
    // With R28-A3/R29-D3 (9fbc500) active combat onboarding clears Boss bar (148+6=154) and Law Badge (166+6=172).
    expect(receivedTops).toEqual([154, 172, 294, 110, TOP_ENGAGE_Y - 8]);
    expect(receivedRefs[0]).not.toBeNull();
    for (let i = 1; i < receivedRefs.length; i += 1) {
      expect(
        receivedRefs[i],
        `syncDamageNumberTopBound call #${i} must reuse identical damageBoundsScratch reference`,
      ).toBe(receivedRefs[0]);
    }
    setBoundsSpy.mockRestore();

    // 3. seenProjectileIds / bladePhaseByProjId pruning deletes stale IDs & preserves live IDs via stable bound forEach
    const seenForEachSpy = vi.spyOn(s.seenProjectileIds, 'forEach');
    const bladeForEachSpy = vi.spyOn(s.bladePhaseByProjId, 'forEach');

    const seedAndPruneProjectiles = (): void => {
      s.seenProjectileIds.clear();
      s.redlineProjectileIds.clear();
      s.bladePhaseByProjId.clear();
      for (let staleId = 1000; staleId < 1025; staleId += 1) {
        s.seenProjectileIds.add(staleId);
        s.redlineProjectileIds.add(staleId);
        s.bladePhaseByProjId.set(staleId, 'outbound');
      }
      s.bladePhaseByProjId.set(2099, 'return'); // orphan bladePhase entry not in seenProjectileIds
      s.seenProjectileIds.add(101);
      s.redlineProjectileIds.add(101);
      s.bladePhaseByProjId.set(102, 'hover');

      s.sim.projectiles = [
        {
          id: 101,
          x: 270,
          y: 600,
          vx: 0,
          vy: -400,
          radius: 5,
          damage: 20,
          isCrit: false,
          inRedline: true,
          piercedCount: 0,
          bouncedCount: 0,
          delivery: 'rapid_stream',
        },
        {
          id: 102,
          x: 280,
          y: 520,
          vx: 0,
          vy: -200,
          radius: 8,
          damage: 30,
          isCrit: false,
          inRedline: false,
          piercedCount: 0,
          bouncedCount: 0,
          delivery: 'returning_blade',
          bladePhase: 'hover',
        },
      ] as unknown as SimState['projectiles'];

      s.syncRedlineProjectiles(false, false);

      expect(s.seenProjectileIds.has(101)).toBe(true);
      expect(s.seenProjectileIds.has(102)).toBe(true);
      expect(s.seenProjectileIds.size).toBe(2);
      expect(s.redlineProjectileIds.has(101)).toBe(true);
      expect(s.redlineProjectileIds.size).toBe(1);
      expect(s.bladePhaseByProjId.get(102)).toBe('hover');
      expect(s.bladePhaseByProjId.has(2099)).toBe(false);
      expect(s.bladePhaseByProjId.size).toBe(1);
    };

    seedAndPruneProjectiles();
    seedAndPruneProjectiles();

    expect(seenForEachSpy).toHaveBeenCalledTimes(2);
    expect(bladeForEachSpy).toHaveBeenCalledTimes(2);
    expect(seenForEachSpy.mock.calls[0]![0]).toBe(seenForEachSpy.mock.calls[1]![0]);
    expect(bladeForEachSpy.mock.calls[0]![0]).toBe(bladeForEachSpy.mock.calls[1]![0]);
    seenForEachSpy.mockRestore();
    bladeForEachSpy.mockRestore();

    // 4. hpTrailMap / idStringCache pruning deletes stale IDs & preserves live IDs via stable bound forEach
    const trailForEachSpy = vi.spyOn(s.hpTrailMap, 'forEach');
    const idCacheForEachSpy = vi.spyOn(s.idStringCache, 'forEach');

    const seedAndPruneAsherMaps = (): void => {
      s.hpTrailMap.clear();
      s.idStringCache.clear();
      s.hpTrailPool.length = 0;

      s.hpTrailMap.set(501, { ratio: 0.9, holdMs: 0 });
      s.hpTrailMap.set(9001, { ratio: 0.5, holdMs: 0 });
      s.hpTrailMap.set(9002, { ratio: 0.2, holdMs: 0 });

      s.idStringCache.set(501, '501');
      s.idStringCache.set(9001, '9001');
      s.idStringCache.set(9002, '9002');

      s.sim.ashers = [
        {
          id: 501,
          kind: 'ash-dragger',
          archetype: 'crawler',
          x: 270,
          y: 420,
          radius: 16,
          hp: 80,
          maxHp: 100,
          shield: 0,
          maxShield: 0,
          isBoss: false,
        },
      ] as unknown as SimState['ashers'];

      s.updateVisualEffects(16.67, 16.67, 0);

      expect(s.hpTrailMap.has(501)).toBe(true);
      expect(s.hpTrailMap.has(9001)).toBe(false);
      expect(s.hpTrailMap.has(9002)).toBe(false);
      expect(s.hpTrailMap.size).toBe(1);
      expect(s.hpTrailPool.length).toBeGreaterThanOrEqual(2);

      expect(s.idStringCache.get(501)).toBe('501');
      expect(s.idStringCache.has(9001)).toBe(false);
      expect(s.idStringCache.has(9002)).toBe(false);
      expect(s.idStringCache.size).toBe(1);
    };

    seedAndPruneAsherMaps();
    seedAndPruneAsherMaps();

    expect(trailForEachSpy).toHaveBeenCalledTimes(2);
    expect(idCacheForEachSpy).toHaveBeenCalledTimes(2);
    expect(trailForEachSpy.mock.calls[0]![0]).toBe(trailForEachSpy.mock.calls[1]![0]);
    expect(idCacheForEachSpy.mock.calls[0]![0]).toBe(idCacheForEachSpy.mock.calls[1]![0]);
    trailForEachSpy.mockRestore();
    idCacheForEachSpy.mockRestore();

    // 5. Source guard: zero iterator allocations (.keys() / for-of) in the 4 prune paths
    const sceneSrc = readFileSync(resolve(process.cwd(), 'src/game/AshtideScene.ts'), 'utf8');
    expect(sceneSrc).not.toMatch(/for\s*\(\s*const\s+\w+\s+of\s+this\.seenProjectileIds\s*\)/);
    expect(sceneSrc).not.toMatch(/for\s*\(\s*const\s+\w+\s+of\s+this\.bladePhaseByProjId\.keys\(\)\s*\)/);
    expect(sceneSrc).not.toMatch(/for\s*\(\s*const\s+\w+\s+of\s+this\.hpTrailMap\.keys\(\)\s*\)/);
    expect(sceneSrc).not.toMatch(/for\s*\(\s*const\s+\w+\s+of\s+this\.idStringCache\.keys\(\)\s*\)/);

    s.events.emit('shutdown');
  });

  it('[R30-D5 · Cat 5 · 颜色对比不足] HordeSpecialFxController clears Flash-OFF Frame-1 & impact WCAG >= 3.0:1 and holds strict 0% <= 1% <= 5% <= 25% <= 50% <= 100% monotonicity across full lifetimes for all 4 pools', () => {
    const offA11y = makeA11y(false, 0);
    const frame1Ms = 16.67;

    // Part A: Flash-OFF Frame-1 (t=16.67ms) & impact (t=175ms) WCAG >= 3.0:1 checks
    // 1. enrage.ring over #25282f at t=0 and Frame-1
    {
      const ctrl = new HordeSpecialFxController();
      ctrl.triggerEnrageIgnition(270, 360, 18, offA11y);
      const e0 = ctrl.getActiveEnrageIgnitionsView()[0]!;
      expect(
        blendedContrast(e0.ringColor, e0.alpha, SURFACE_ASPHALT_HEX),
        'enrage.ring t=0 Flash-OFF CR >= 3.0 over #25282f',
      ).toBeGreaterThanOrEqual(3.0);
      ctrl.update(frame1Ms, offA11y);
      const e1 = ctrl.getActiveEnrageIgnitionsView()[0]!;
      const crEnrageF1 = blendedContrast(e1.ringColor, e1.alpha, SURFACE_ASPHALT_HEX);
      const crEnrageF1_8 = blendedContrast8Bit(e1.ringColor, e1.alpha, SURFACE_ASPHALT_HEX);
      expect(
        crEnrageF1,
        `enrage.ring Frame-1 (t=16.67ms) Flash-OFF CR=${crEnrageF1.toFixed(3)} must be >= 3.0 over #25282f`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(crEnrageF1_8).toBeGreaterThanOrEqual(3.0);
    }

    // 2. heat.muzzle over #25282f at t=0 and Frame-1
    {
      const ctrl = new HordeSpecialFxController();
      ctrl.triggerSpitterAttack(270, 320, 270, 820, offA11y, 'heat');
      const h0 = ctrl.getActiveSpitsView()[0]!;
      expect(
        blendedContrast(h0.boltColor, h0.muzzleAlpha, SURFACE_ASPHALT_HEX),
        'heat.muzzle t=0 Flash-OFF CR >= 3.0 over #25282f',
      ).toBeGreaterThanOrEqual(3.0);
      ctrl.update(frame1Ms, offA11y);
      const h1 = ctrl.getActiveSpitsView()[0]!;
      const crHeatMuzzleF1 = blendedContrast(h1.boltColor, h1.muzzleAlpha, SURFACE_ASPHALT_HEX);
      const crHeatMuzzleF1_8 = blendedContrast8Bit(h1.boltColor, h1.muzzleAlpha, SURFACE_ASPHALT_HEX);
      expect(
        crHeatMuzzleF1,
        `heat.muzzle Frame-1 (t=16.67ms) Flash-OFF CR=${crHeatMuzzleF1.toFixed(3)} must be >= 3.0 over #25282f`,
      ).toBeGreaterThanOrEqual(3.0);
      expect(crHeatMuzzleF1_8).toBeGreaterThanOrEqual(3.0);
    }

    // 3. volatile.ring over BOTH #25282f and #2f343e at t=0 and Frame-1
    {
      const ctrl = new HordeSpecialFxController();
      ctrl.triggerVolatileDetonation(270, 380, 16, offA11y, 12);
      const v0 = ctrl.getActiveVolatileDetonationsView()[0]!;
      for (const bg of [SURFACE_ASPHALT_HEX, SURFACE_BUNKER_HEX] as const) {
        const crV0 = blendedContrast(v0.ringColor, v0.alpha, bg);
        expect(
          crV0,
          `volatile.ring t=0 Flash-OFF CR=${crV0.toFixed(3)} must be >= 3.0 over #${bg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrast8Bit(v0.ringColor, v0.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      }
      ctrl.update(frame1Ms, offA11y);
      const v1 = ctrl.getActiveVolatileDetonationsView()[0]!;
      for (const bg of [SURFACE_ASPHALT_HEX, SURFACE_BUNKER_HEX] as const) {
        const crV1 = blendedContrast(v1.ringColor, v1.alpha, bg);
        expect(
          crV1,
          `volatile.ring Frame-1 (t=16.67ms) Flash-OFF CR=${crV1.toFixed(3)} must be >= 3.0 over #${bg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrast8Bit(v1.ringColor, v1.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      }
    }

    // 4. heat.impact at t=175ms over BOTH #25282f and #2f343e
    {
      const ctrl = new HordeSpecialFxController();
      ctrl.triggerSpitterAttack(270, 320, 270, 820, offA11y, 'heat');
      ctrl.update(175, offA11y);
      const hi = ctrl.getActiveSpitsView()[0]!;
      expect(hi.impactAlpha).toBeGreaterThan(0.5);
      for (const bg of [SURFACE_ASPHALT_HEX, SURFACE_BUNKER_HEX] as const) {
        const crHI = blendedContrast(hi.boltColor, hi.impactAlpha, bg);
        expect(
          crHI,
          `heat.impact t=175ms Flash-OFF CR=${crHI.toFixed(3)} must be >= 3.0 over #${bg.toString(16)}`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrast8Bit(hi.boltColor, hi.impactAlpha, bg)).toBeGreaterThanOrEqual(3.0);
      }
    }

    // Part B: Strict luminance monotonicity 0% <= 1% <= 5% <= 25% <= 50% <= 100% across FULL lifetimes for all 4 pools
    const levels = [
      { label: '0%', a11y: makeA11y(false, 0) },
      { label: '1%', a11y: makeA11y(true, 0.01) },
      { label: '5%', a11y: makeA11y(true, 0.05) },
      { label: '25%', a11y: makeA11y(true, 0.25) },
      { label: '50%', a11y: makeA11y(true, 0.5) },
      { label: '100%', a11y: makeA11y(true, 1.0) },
    ] as const;
    const surfaces = [SURFACE_ASPHALT_HEX, SURFACE_BUNKER_HEX] as const;

    const assertMonotonic = (
      tag: string,
      entries: ReadonlyArray<{ readonly label: string; readonly color: number; readonly alpha: number }>,
    ): void => {
      for (const bg of surfaces) {
        const lums = entries.map((e) => blendedLuminance(e.color, e.alpha, bg));
        for (let i = 1; i < lums.length; i += 1) {
          expect(
            lums[i]!,
            `${tag} bg=#${bg.toString(16)}: L(${entries[i]!.label})=${lums[i]!.toFixed(5)} >= L(${entries[i - 1]!.label})=${lums[i - 1]!.toFixed(5)}`,
          ).toBeGreaterThanOrEqual(lums[i - 1]!);
        }
      }
    };

    // Acid & Heat Spits full 400ms lifetime
    for (const variant of ['acid', 'heat'] as const) {
      const ctrls = levels.map(() => new HordeSpecialFxController());
      ctrls.forEach((c, idx) =>
        c.triggerSpitterAttack(220, 260, 270, 820, levels[idx]!.a11y, variant),
      );
      for (let t = 0; t < ACID_SPIT_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((c, idx) => c.update(10, levels[idx]!.a11y));
        }
        const bolts = ctrls.map((c) => c.getActiveSpitsView()[0]!);
        assertMonotonic(
          `${variant}.trail@${t}ms`,
          bolts.map((b, idx) => ({ label: levels[idx]!.label, color: b.boltColor, alpha: b.trailAlpha })),
        );
        assertMonotonic(
          `${variant}.muzzle@${t}ms`,
          bolts.map((b, idx) => ({ label: levels[idx]!.label, color: b.boltColor, alpha: b.muzzleAlpha })),
        );
        assertMonotonic(
          `${variant}.impact@${t}ms`,
          bolts.map((b, idx) => ({ label: levels[idx]!.label, color: b.boltColor, alpha: b.impactAlpha })),
        );
      }
    }

    // Split Pod Rupture full 280ms lifetime
    {
      const ctrls = levels.map(() => new HordeSpecialFxController());
      ctrls.forEach((c, idx) => c.triggerSplitterRupture(240, 320, 16, levels[idx]!.a11y, 3));
      for (let t = 0; t < SPLIT_POD_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((c, idx) => c.update(10, levels[idx]!.a11y));
        }
        const bursts = ctrls.map((c) => c.getActiveSplitsView()[0]!);
        assertMonotonic(
          `split.ring@${t}ms`,
          bursts.map((b, idx) => ({ label: levels[idx]!.label, color: b.ringColor, alpha: b.alpha })),
        );
        assertMonotonic(
          `split.filament@${t}ms`,
          bursts.map((b, idx) => ({ label: levels[idx]!.label, color: b.filamentColor, alpha: b.alpha })),
        );
      }
    }

    // Volatile Detonation full 320ms lifetime
    {
      const ctrls = levels.map(() => new HordeSpecialFxController());
      ctrls.forEach((c, idx) => c.triggerVolatileDetonation(270, 380, 16, levels[idx]!.a11y, 12));
      for (let t = 0; t < VOLATILE_DETONATE_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((c, idx) => c.update(10, levels[idx]!.a11y));
        }
        const bursts = ctrls.map((c) => c.getActiveVolatileDetonationsView()[0]!);
        assertMonotonic(
          `volatile.ring@${t}ms`,
          bursts.map((b, idx) => ({ label: levels[idx]!.label, color: b.ringColor, alpha: b.alpha })),
        );
        assertMonotonic(
          `volatile.heatRing@${t}ms`,
          bursts.map((b, idx) => ({ label: levels[idx]!.label, color: b.heatRingColor, alpha: b.heatAlpha })),
        );
      }
    }

    // Enrage Ignition full 340ms lifetime
    {
      const ctrls = levels.map(() => new HordeSpecialFxController());
      ctrls.forEach((c, idx) => c.triggerEnrageIgnition(270, 360, 18, levels[idx]!.a11y));
      for (let t = 0; t < ENRAGE_IGNITION_LIFE_MS; t += 10) {
        if (t > 0) {
          ctrls.forEach((c, idx) => c.update(10, levels[idx]!.a11y));
        }
        const pulses = ctrls.map((c) => c.getActiveEnrageIgnitionsView()[0]!);
        assertMonotonic(
          `enrage.ring@${t}ms`,
          pulses.map((p, idx) => ({ label: levels[idx]!.label, color: p.ringColor, alpha: p.alpha })),
        );
        assertMonotonic(
          `enrage.spark@${t}ms`,
          pulses.map((p, idx) => ({ label: levels[idx]!.label, color: p.sparkColor, alpha: p.alpha })),
        );
      }
    }
  });
});
