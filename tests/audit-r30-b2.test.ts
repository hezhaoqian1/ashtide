import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretId } from '../src/data/types.ts';
import {
  turretDefToCreateSimOptions,
  type SimEvent,
  type SimState,
  type TurretDelivery,
} from '../src/sim/index.ts';
import {
  DEFENSE_LINE_Y,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  WORLD_WIDTH,
} from '../src/sim/constants.ts';
import {
  DEFAULT_ACCESSIBILITY,
  HORDE_FX_ASPHALT_HEX,
  type AccessibilitySettings,
  type ClimaxVictoryOutroController,
  type GraphicsLike,
} from '../src/render/index.ts';
import type {
  MutableTouchAimFingerSnapshot,
  TouchInputTracker,
} from '../src/game/touchControls.ts';

const SURFACE_ASPHALT_HEX = HORDE_FX_ASPHALT_HEX; // 0x25282f
const SURFACE_BUNKER_HEX = 0x2f343e;
const SURFACE_LANE_DASH_HEX = 0x333845;
const SURFACE_CENTER_STRIPE_HEX = 0x685434;
const SIGHT_BACKING_HEX = 0x0d1015;
const SIGHT_BACKING_ALPHA = 0.85;

const RAY_DELIVERIES: readonly TurretDelivery[] = [
  'rapid_stream',
  'pierce_slug',
  'breach_scatter',
  'escalating_lance',
];
const POINT_TARGETED_DELIVERIES: readonly TurretDelivery[] = [
  'delayed_mortar',
  'returning_blade',
];

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgbLum(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

function blendRgb(
  fgHex: number,
  alpha: number,
  bgR: number,
  bgG: number,
  bgB: number,
): readonly [number, number, number] {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    ((fgHex >>> 16) & 0xff) * a + bgR * (1 - a),
    ((fgHex >>> 8) & 0xff) * a + bgG * (1 - a),
    (fgHex & 0xff) * a + bgB * (1 - a),
  ];
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const [r, g, b] = blendRgb(
    fgHex,
    alpha,
    (bgHex >>> 16) & 0xff,
    (bgHex >>> 8) & 0xff,
    bgHex & 0xff,
  );
  return rgbLum(r, g, b);
}

function blendedLuminance8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const [r, g, b] = blendRgb(
    fgHex,
    alpha,
    (bgHex >>> 16) & 0xff,
    (bgHex >>> 8) & 0xff,
    bgHex & 0xff,
  );
  return rgbLum(Math.round(r), Math.round(g), Math.round(b));
}

function contrastFromLums(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedContrast(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance(fgHex, alpha, bgHex);
  const lBg = blendedLuminance(bgHex, 1, bgHex);
  return contrastFromLums(lFg, lBg);
}

function blendedContrast8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance8Bit(fgHex, alpha, bgHex);
  const lBg = blendedLuminance8Bit(bgHex, 1, bgHex);
  return contrastFromLums(lFg, lBg);
}

function backedCompositeMetrics(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  surfaceHex: number,
): {
  readonly crVsBack: number;
  readonly lumFloat: number;
  readonly lum8Bit: number;
} {
  const [br, bg, bb] = blendRgb(
    backHex,
    backAlpha,
    (surfaceHex >>> 16) & 0xff,
    (surfaceHex >>> 8) & 0xff,
    surfaceHex & 0xff,
  );
  const [fr, fg, fb] = blendRgb(fgHex, fgAlpha, br, bg, bb);
  const lBack = rgbLum(br, bg, bb);
  const lFg = rgbLum(fr, fg, fb);
  const lFg8 = rgbLum(Math.round(fr), Math.round(fg), Math.round(fb));
  return {
    crVsBack: contrastFromLums(lFg, lBack),
    lumFloat: lFg,
    lum8Bit: lFg8,
  };
}

function lerpColorHex(c1: number, c2: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(((c1 >>> 16) & 0xff) + (((c2 >>> 16) & 0xff) - ((c1 >>> 16) & 0xff)) * k);
  const g = Math.round(((c1 >>> 8) & 0xff) + (((c2 >>> 8) & 0xff) - ((c1 >>> 8) & 0xff)) * k);
  const b = Math.round((c1 & 0xff) + ((c2 & 0xff) - (c1 & 0xff)) * k);
  return (r << 16) | (g << 8) | b;
}

function perpDistToRay(
  px: number,
  py: number,
  ox: number,
  oy: number,
  angle: number,
): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  return Math.abs((px - ox) * dy - (py - oy) * dx);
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

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class R30B2MockGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public triangles: RecordedTri[] = [];
  public fillRects: RecordedRect[] = [];
  public strokePathCalls = 0;

  public clear(): this {
    this.triangles.length = 0;
    this.fillRects.length = 0;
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
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
    return this;
  }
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

interface ParticleSlotAccess {
  active: boolean;
  kind: 'spark' | 'shard' | 'steam';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  rotation: number;
}

interface ImpactRingSlotAccess {
  active: boolean;
}

interface R30B2SceneAccess {
  sim: SimState;
  worldGfx: R30B2MockGraphics;
  fxGfx: R30B2MockGraphics;
  reticleGfx: R30B2MockGraphics;
  hudGfx: R30B2MockGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  currentRenderAlpha: number;
  pointerDownLeft: boolean;
  bossLawBadgeVisible: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress(progress: { completed: boolean }): boolean };
  bossPresentation: {
    getState: () => {
      bar: { visible: boolean; alpha: number };
    };
  };
  climaxVictoryOutro: ClimaxVictoryOutroController;
  touchTracker: TouchInputTracker;
  touchFingerScratch: MutableTouchAimFingerSnapshot;
  aimPreviewScratch: {
    aimX: number;
    aimY: number;
    clipTopY?: number;
  };
  overheatReticleLabel: {
    x: number;
    y: number;
    visible: boolean;
  };
  muzzleFlash: { remainingMs: number };
  particles: ParticleSlotAccess[];
  impactRings: ImpactRingSlotAccess[];
  renderInterp: { snap: (sim: SimState) => void };
  consumeSimEvents: (events: readonly SimEvent[]) => void;
  renderWorld: (renderAlpha?: number) => void;
  renderHud: () => void;
  events: { emit: (event: string) => void };
}

function createSceneHarness(): {
  readonly scene: AshtideScene;
  readonly s: R30B2SceneAccess;
  readonly worldGfx: R30B2MockGraphics;
  readonly fxGfx: R30B2MockGraphics;
  readonly reticleGfx: R30B2MockGraphics;
  readonly hudGfx: R30B2MockGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as R30B2SceneAccess;
  const worldGfx = new R30B2MockGraphics();
  const fxGfx = new R30B2MockGraphics();
  const reticleGfx = new R30B2MockGraphics();
  const hudGfx = new R30B2MockGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = fxGfx;
  s.reticleGfx = reticleGfx;
  s.hudGfx = hudGfx;
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.projectiles = [];
  s.sim.burnZones = [];
  s.muzzleFlash.remainingMs = 0;
  for (const p of s.particles) {
    p.active = false;
  }
  for (const r of s.impactRings) {
    r.active = false;
  }
  return { scene, s, worldGfx, fxGfx, reticleGfx, hudGfx };
}

/** Extracts exact crosshair center from the 4 foreground reticle tick fillRects on reticleGfx. */
function extractReticleCenter(reticleGfx: R30B2MockGraphics): { readonly x: number; readonly y: number } {
  const horiz = reticleGfx.fillRects.filter(
    (r) => Math.abs(r.w - 9) < 0.05 && Math.abs(r.h - 1.6) < 0.05,
  );
  const vert = reticleGfx.fillRects.filter(
    (r) => Math.abs(r.w - 1.6) < 0.05 && Math.abs(r.h - 9) < 0.05,
  );
  expect(horiz.length).toBe(2);
  expect(vert.length).toBe(2);
  const minX = Math.min(horiz[0]!.x, horiz[1]!.x);
  const maxX = Math.max(horiz[0]!.x + horiz[0]!.w, horiz[1]!.x + horiz[1]!.w);
  const minY = Math.min(vert[0]!.y, vert[1]!.y);
  const maxY = Math.max(vert[0]!.y + vert[0]!.h, vert[1]!.y + vert[1]!.h);
  return { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
}

describe('R30-B2 Scene Readability & Ray-Reticle Fixes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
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

  it('[R28-A4 · P2] projects top-corner reticle and aimPreviewScratch along renderAimAngle for all 4 ray turrets (<= 1e-4 px ray error), preserves point-targeted raw aim, and keeps normal aiming bit-identical', () => {
    const { s, worldGfx, fxGfx, reticleGfx } = createSceneHarness();
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow.syncExternalProgress({ completed: true });
    const baseSpec = s.sim.turret.spec;
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;

    const corners: readonly { readonly label: string; readonly x: number; readonly y: number }[] = [
      { label: 'top-left', x: 70, y: 70 },
      { label: 'top-right', x: 470, y: 70 },
    ];
    const regimes: readonly {
      readonly label: string;
      readonly lawBadge: boolean;
      readonly overheated: boolean;
      readonly minY: number;
    }[] = [
      { label: 'bossBar-normal', lawBadge: false, overheated: false, minY: 126 },
      { label: 'bossBar-overheat', lawBadge: false, overheated: true, minY: 131 },
      { label: 'lawBadge-normal', lawBadge: true, overheated: false, minY: 146 },
      { label: 'lawBadge-overheat', lawBadge: true, overheated: true, minY: 151 },
    ];

    // 1. All 4 ray-turret deliveries x 2 top corners x 4 Boss/Law/Overheat clearance regimes
    for (const delivery of RAY_DELIVERIES) {
      for (const corner of corners) {
        for (const regime of regimes) {
          s.sim.turret.spec = { ...baseSpec, delivery };
          s.sim.turret.overheated = regime.overheated;
          s.sim.turret.heat = regime.overheated ? baseSpec.maxHeat : 0;
          s.bossLawBadgeVisible = regime.lawBadge;
          s.aimX = corner.x;
          s.aimY = corner.y;
          const aimAngle = Math.atan2(
            corner.y - s.sim.turret.y,
            corner.x - s.sim.turret.x,
          );
          s.sim.turret.aimAngle = aimAngle;
          s.renderInterp.snap(s.sim);

          worldGfx.clear();
          fxGfx.clear();
          reticleGfx.clear();
          s.renderWorld(1);

          const ctx = `${delivery} ${corner.label} ${regime.label}`;
          const aimDirX = Math.cos(aimAngle);
          const aimDirY = Math.sin(aimAngle);
          const expectedT = (regime.minY - s.sim.turret.y) / aimDirY;
          const expectedReticleX = Math.max(
            0,
            Math.min(WORLD_WIDTH, s.sim.turret.x + aimDirX * expectedT),
          );

          // Confirm top-corner projection genuinely moved X off raw corner.x (regression guard against no-op)
          expect(Math.abs(expectedReticleX - corner.x), `${ctx}: non-trivial ray projection`).toBeGreaterThan(10);

          // aimPreviewScratch aligns to projected ray intersection
          expect(s.aimPreviewScratch.aimY, `${ctx}: preview aimY`).toBeCloseTo(regime.minY, 5);
          expect(s.aimPreviewScratch.aimX, `${ctx}: preview aimX`).toBeCloseTo(expectedReticleX, 4);
          expect(
            perpDistToRay(
              s.aimPreviewScratch.aimX,
              s.aimPreviewScratch.aimY,
              s.sim.turret.x,
              s.sim.turret.y,
              aimAngle,
            ),
            `${ctx}: preview perp dist to firing ray`,
          ).toBeLessThanOrEqual(1e-4);

          // Rendered crosshair reticle on reticleGfx aligns to projected ray intersection
          const center = extractReticleCenter(reticleGfx);
          expect(center.y, `${ctx}: reticle Y`).toBeCloseTo(regime.minY, 3);
          expect(center.x, `${ctx}: reticle X`).toBeCloseTo(expectedReticleX, 3);
          expect(
            perpDistToRay(center.x, center.y, s.sim.turret.x, s.sim.turret.y, aimAngle),
            `${ctx}: crosshair perp dist to firing ray`,
          ).toBeLessThanOrEqual(1e-4);

          if (regime.overheated) {
            const expectedLabelX = Math.max(46, Math.min(WORLD_WIDTH - 46, expectedReticleX));
            expect(s.overheatReticleLabel.visible, `${ctx}: overheat label visible`).toBe(true);
            expect(s.overheatReticleLabel.x, `${ctx}: overheat label X tracks projected reticle`).toBeCloseTo(
              expectedLabelX,
              3,
            );
          }
        }
      }
    }

    // 2. Point-targeted deliveries keep raw aimPreviewScratch (0px aligned with stepSim) while clipTopY clips behind Boss bar
    for (const delivery of POINT_TARGETED_DELIVERIES) {
      s.sim.turret.spec = { ...baseSpec, delivery };
      s.sim.turret.overheated = false;
      s.sim.turret.heat = 0;
      s.bossLawBadgeVisible = true;
      s.aimX = 70;
      s.aimY = 70;
      s.sim.turret.aimAngle = Math.atan2(70 - s.sim.turret.y, 70 - s.sim.turret.x);
      s.renderInterp.snap(s.sim);

      worldGfx.clear();
      fxGfx.clear();
      reticleGfx.clear();
      s.renderWorld(1);

      expect(s.aimPreviewScratch.aimX, `${delivery}: raw aimX`).toBe(70);
      expect(s.aimPreviewScratch.aimY, `${delivery}: raw aimY`).toBe(70);
      expect(s.aimPreviewScratch.clipTopY, `${delivery}: clipTopY clears Law Badge`).toBeGreaterThanOrEqual(134);
      const center = extractReticleCenter(reticleGfx);
      expect(center.x, `${delivery}: crosshair X stays at raw aimX`).toBeCloseTo(70, 3);
      expect(center.y, `${delivery}: crosshair Y clears Law Badge`).toBeCloseTo(146, 3);
    }

    // 3. Normal non-Boss aiming & Boss aiming below clearance remain bit-identical
    s.sim.turret.spec = { ...baseSpec, delivery: 'rapid_stream' };
    s.sim.turret.overheated = false;
    s.bossLawBadgeVisible = false;

    // 3a. Boss bar active, aimY = 300 >= 126
    s.aimX = 70;
    s.aimY = 300;
    s.sim.turret.aimAngle = Math.atan2(300 - s.sim.turret.y, 70 - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);
    expect(s.aimPreviewScratch.aimX).toBe(70);
    expect(s.aimPreviewScratch.aimY).toBe(300);
    expect(extractReticleCenter(reticleGfx)).toEqual({ x: 70, y: 300 });

    // 3b. Boss bar hidden (bare highway), aimY = 85 (matching intentional topBarMinReticleY = 85 floor)
    bar.visible = false;
    bar.alpha = 0;
    s.aimX = 70;
    s.aimY = 85;
    s.sim.turret.aimAngle = Math.atan2(85 - s.sim.turret.y, 70 - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);
    expect(s.aimPreviewScratch.aimX).toBe(70);
    expect(s.aimPreviewScratch.aimY).toBe(85);
    expect(extractReticleCenter(reticleGfx)).toEqual({ x: 70, y: 85 });

    s.events.emit('shutdown');
  });

  it('[R30-F3 · P2] remaps Cinderlob mortar_detonate 0xff6b2b spark in Flash-OFF/ON with >= 3.0:1 WCAG CR and strict float + 8-bit luminance monotonicity across all 3 dark surfaces', () => {
    const { s, fxGfx } = createSceneHarness();

    // 1. Confirm mortar_detonate event genuinely spawns 0xff6b2b sparks in the particle pool
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.consumeSimEvents([
      {
        type: 'mortar_detonate',
        tick: 10,
        x: 270,
        y: 420,
        radius: 70,
        damage: 45,
        burnDurationTicks: 156,
        hitCount: 2,
      },
    ]);
    const spawnedEmberSparks = s.particles.filter(
      (p) => p.active && p.kind === 'spark' && p.color === 0xff6b2b,
    );
    expect(spawnedEmberSparks.length).toBeGreaterThanOrEqual(4);

    // 2. Isolate one canonical 0xff6b2b spark at (270, 420) for exact color/alpha inspection
    for (const r of s.impactRings) {
      r.active = false;
    }
    for (const p of s.particles) {
      p.active = false;
    }
    const spark = s.particles[0]!;
    spark.active = true;
    spark.kind = 'spark';
    spark.x = 270;
    spark.y = 420;
    spark.vx = 180;
    spark.vy = -120;
    spark.size = 4.5;
    spark.color = 0xff6b2b;
    spark.elapsedMs = 0;
    spark.lifeMs = 260;

    const surfaces = [
      { name: 'asphalt', hex: SURFACE_ASPHALT_HEX },
      { name: 'bunker', hex: SURFACE_BUNKER_HEX },
      { name: 'lane', hex: SURFACE_LANE_DASH_HEX },
    ] as const;
    const tiers = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
      { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    for (const pAlpha of [1.0, 0.5, 0.25]) {
      spark.alpha = pAlpha;
      const samples: Array<{ readonly label: string; readonly color: number; readonly alpha: number }> = [];

      for (const tier of tiers) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        fxGfx.clear();
        s.renderWorld(1);

        const sparkTris = fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return Math.hypot(cx - 270, cy - 420) < 25;
        });
        expect(sparkTris.length, `pAlpha=${pAlpha} ${tier.label}: spark triangles emitted`).toBe(2);
        const tri = sparkTris[0]!;

        const expectedColor = !tier.flashEnabled
          ? 0xd98632
          : lerpColorHex(0xd98632, 0xfdba74, tier.flashIntensity);
        const expectedAlpha = !tier.flashEnabled
          ? pAlpha * 0.93
          : pAlpha * (0.94 + 0.06 * tier.flashIntensity);

        expect(tri.color, `pAlpha=${pAlpha} ${tier.label}: remapped spark color (no raw 0xff6b2b)`).toBe(expectedColor);
        expect(tri.color).not.toBe(0xff6b2b);
        expect(tri.alpha, `pAlpha=${pAlpha} ${tier.label}: remapped spark alpha`).toBeCloseTo(expectedAlpha, 5);
        samples.push({ label: tier.label, color: tri.color, alpha: tri.alpha });
      }

      for (const surface of surfaces) {
        let prevFloatLum = -1;
        let prev8BitLum = -1;
        for (const sample of samples) {
          const fLum = blendedLuminance(sample.color, sample.alpha, surface.hex);
          const bLum = blendedLuminance8Bit(sample.color, sample.alpha, surface.hex);

          if (pAlpha === 1.0) {
            const fCr = blendedContrast(sample.color, sample.alpha, surface.hex);
            const bCr = blendedContrast8Bit(sample.color, sample.alpha, surface.hex);
            expect(
              fCr,
              `onset float CR over ${surface.name} at ${sample.label} (${fCr.toFixed(3)}) >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              bCr,
              `onset 8-bit CR over ${surface.name} at ${sample.label} (${bCr.toFixed(3)}) >= 3.0`,
            ).toBeGreaterThanOrEqual(3.0);
          }

          if (prevFloatLum >= 0) {
            expect(
              fLum,
              `pAlpha=${pAlpha} ${surface.name} float lum monotonic at ${sample.label}`,
            ).toBeGreaterThanOrEqual(prevFloatLum - 1e-9);
            expect(
              bLum,
              `pAlpha=${pAlpha} ${surface.name} 8-bit lum monotonic at ${sample.label}`,
            ).toBeGreaterThanOrEqual(prev8BitLum - 1e-9);
          }
          prevFloatLum = fLum;
          prev8BitLum = bLum;
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R30-F4 · P2] lifts aim sightline WCAG 1.4.11 contrast >= 3.0:1 over bunker/lane & >= 3.41:1 over center ochre stripe with 3.2px dark backing, zero strokePath, strict highway clip, and monotonic Flash', () => {
    const { s, worldGfx } = createSceneHarness();
    s.aimX = 270;
    s.aimY = 360;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    const darkSurfaces = [
      { name: 'asphalt', hex: SURFACE_ASPHALT_HEX },
      { name: 'bunker', hex: SURFACE_BUNKER_HEX },
      { name: 'lane', hex: SURFACE_LANE_DASH_HEX },
    ] as const;

    interface SightProbe {
      readonly fgColor: number;
      readonly fgAlpha: number;
      readonly backingCount: number;
      readonly fgCount: number;
      readonly backingWidthPx: number;
      readonly fgWidthPx: number;
    }

    const probeSightline = (config: {
      readonly overheated: boolean;
      readonly pointerDownLeft: boolean;
      readonly hasLiveAsher: boolean;
      readonly flashEnabled: boolean;
      readonly flashIntensity: number;
    }): SightProbe => {
      s.sim.turret.overheated = config.overheated;
      s.sim.turret.heat = config.overheated ? s.sim.turret.spec.maxHeat : 0;
      s.pointerDownLeft = config.pointerDownLeft;
      s.sim.ashers = config.hasLiveAsher
        ? [
            {
              id: 901,
              kind: 'crawler',
              name: 'crawler',
              archetype: 'crawler',
              x: 180,
              y: 300,
              vx: 0,
              vy: 40,
              radius: 18,
              hp: 100,
              maxHp: 100,
              shield: 0,
              maxShield: 0,
              armor: 0,
              hardness: 0,
              speed: 40,
              contactDamage: 10,
              reward: 5,
              isBoss: false,
              formIndex: 0,
              hitFlashMs: 0,
            },
          ]
        : [];
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: config.flashEnabled,
        flashIntensity: config.flashIntensity,
      };

      worldGfx.clear();
      s.renderWorld(1);
      expect(worldGfx.strokePathCalls, 'WebGL sightline must emit zero strokePath').toBe(0);

      // Isolate sightline band along x = 270 between y = 460 and y = 740
      const bandTris = worldGfx.triangles
        .map((tri, index) => ({ tri, index }))
        .filter(({ tri }) => {
          const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
          const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
          return Math.abs(cx - 270) < 3 && cy > 460 && cy < 740;
        });

      const backTris = bandTris.filter(
        ({ tri }) => tri.color === SIGHT_BACKING_HEX && Math.abs(tri.alpha - SIGHT_BACKING_ALPHA) < 1e-4,
      );
      const fgTris = bandTris.filter(({ tri }) => tri.color !== SIGHT_BACKING_HEX);

      expect(backTris.length, '3.2px dark backing triangles emitted under sightline dashes').toBeGreaterThanOrEqual(20);
      expect(fgTris.length, '1.5px foreground sightline triangles emitted').toBe(backTris.length);

      // Every foreground dash pair must be immediately preceded by its dark backing pair (painted under!)
      for (let i = 0; i < fgTris.length; i += 2) {
        expect(
          backTris[i]!.index,
          `backing dash ${i / 2} must be drawn before foreground dash`,
        ).toBeLessThan(fgTris[i]!.index);
      }

      const backSpanX = (tri: RecordedTri) =>
        Math.max(tri.x0, tri.x1, tri.x2) - Math.min(tri.x0, tri.x1, tri.x2);

      return {
        fgColor: fgTris[0]!.tri.color,
        fgAlpha: fgTris[0]!.tri.alpha,
        backingCount: backTris.length,
        fgCount: fgTris.length,
        backingWidthPx: backSpanX(backTris[0]!.tri),
        fgWidthPx: backSpanX(fgTris[0]!.tri),
      };
    };

    const states = [
      {
        label: 'overheated',
        cfg: { overheated: true, pointerDownLeft: false, hasLiveAsher: false, flashEnabled: false, flashIntensity: 0 },
        expectedColor: 0xf87171,
        expectedAlpha: 0.78,
      },
      {
        label: 'cooling',
        cfg: { overheated: false, pointerDownLeft: false, hasLiveAsher: false, flashEnabled: false, flashIntensity: 0 },
        expectedColor: 0x60a5fa,
        expectedAlpha: 0.72,
      },
      {
        label: 'holdFire-OFF',
        cfg: { overheated: false, pointerDownLeft: true, hasLiveAsher: false, flashEnabled: false, flashIntensity: 0 },
        expectedColor: 0xf0ba45,
        expectedAlpha: 0.58,
      },
      {
        label: 'holdFire-ON',
        cfg: { overheated: false, pointerDownLeft: true, hasLiveAsher: false, flashEnabled: true, flashIntensity: 1.0 },
        expectedColor: 0xfde047,
        expectedAlpha: 0.58,
      },
      {
        label: 'autoFire',
        cfg: { overheated: false, pointerDownLeft: false, hasLiveAsher: true, flashEnabled: false, flashIntensity: 0 },
        expectedColor: 0xe2e8f0,
        expectedAlpha: 0.48,
      },
    ] as const;

    for (const st of states) {
      const p = probeSightline(st.cfg);
      expect(p.fgColor, `${st.label}: color`).toBe(st.expectedColor);
      expect(p.fgAlpha, `${st.label}: alpha`).toBeCloseTo(st.expectedAlpha, 4);
      expect(p.backingWidthPx, `${st.label}: backing width 3.2px`).toBeCloseTo(3.2, 2);
      expect(p.fgWidthPx, `${st.label}: foreground width 1.5px`).toBeCloseTo(1.5, 2);

      // Direct foreground contrast >= 3.0:1 across all 3 dark road surfaces
      for (const surface of darkSurfaces) {
        const cr = blendedContrast(p.fgColor, p.fgAlpha, surface.hex);
        expect(
          cr,
          `${st.label} direct CR vs ${surface.name} (${cr.toFixed(3)}) >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      // Backed contrast >= 3.41:1 directly over the center ochre highway stripe (#685434)
      const stripe = backedCompositeMetrics(
        p.fgColor,
        p.fgAlpha,
        SIGHT_BACKING_HEX,
        SIGHT_BACKING_ALPHA,
        SURFACE_CENTER_STRIPE_HEX,
      );
      expect(
        stripe.crVsBack,
        `${st.label} backed CR over #685434 stripe (${stripe.crVsBack.toFixed(3)}) >= 3.41`,
      ).toBeGreaterThanOrEqual(3.41);
    }

    // Hold-fire Flash monotonicity: 0% <= 1% <= 50% <= 100% over all 3 dark surfaces & backed stripe
    const flashTiers = [
      { label: '0%', flashEnabled: false, flashIntensity: 0 },
      { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    const holdProbes = flashTiers.map((t) => ({
      label: t.label,
      probe: probeSightline({
        overheated: false,
        pointerDownLeft: true,
        hasLiveAsher: false,
        flashEnabled: t.flashEnabled,
        flashIntensity: t.flashIntensity,
      }),
    }));

    for (const surface of [...darkSurfaces, { name: 'stripe', hex: SURFACE_CENTER_STRIPE_HEX }]) {
      let prevF = -1;
      let prevB = -1;
      for (const entry of holdProbes) {
        const m = backedCompositeMetrics(
          entry.probe.fgColor,
          entry.probe.fgAlpha,
          SIGHT_BACKING_HEX,
          SIGHT_BACKING_ALPHA,
          surface.hex,
        );
        if (prevF >= 0) {
          expect(m.lumFloat, `${surface.name} float lum monotonic at ${entry.label}`).toBeGreaterThanOrEqual(
            prevF - 1e-9,
          );
          expect(m.lum8Bit, `${surface.name} 8-bit lum monotonic at ${entry.label}`).toBeGreaterThanOrEqual(
            prevB - 1e-9,
          );
        }
        prevF = m.lumFloat;
        prevB = m.lum8Bit;
      }
    }

    // Steep lateral aim clipping: 3.2px backing dashes must NOT leak past [roadLeft, roadRight]
    const { roadLeft, roadRight, defenseLineY } = s.sim.world;
    s.sim.ashers = [];
    s.sim.turret.overheated = false;
    s.pointerDownLeft = false;
    for (const aim of [
      { label: 'steep-left', x: roadLeft, y: 650 },
      { label: 'steep-right', x: roadRight, y: 650 },
    ]) {
      s.aimX = aim.x;
      s.aimY = aim.y;
      s.sim.turret.aimAngle = Math.atan2(aim.y - s.sim.turret.y, aim.x - s.sim.turret.x);
      s.renderInterp.snap(s.sim);
      worldGfx.clear();
      s.renderWorld(1);
      for (const tri of worldGfx.triangles) {
        const minY = Math.min(tri.y0, tri.y1, tri.y2);
        const maxY = Math.max(tri.y0, tri.y1, tri.y2);
        if (maxY < defenseLineY - 2 && minY > 0) {
          for (const vx of [tri.x0, tri.x1, tri.x2]) {
            expect(vx, `${aim.label} backing/fg vx >= roadLeft`).toBeGreaterThanOrEqual(roadLeft - 1e-3);
            expect(vx, `${aim.label} backing/fg vx <= roadRight`).toBeLessThanOrEqual(roadRight + 1e-3);
          }
        }
      }
    }

    s.events.emit('shutdown');
  });

  it('[R31-D · P2] retains full muzzle-to-wall aim sightline dashes on low-flank aims (490,844), (50,844) & (480,795) clipped strictly to [50,490] x [74,906]', () => {
    const { s, worldGfx } = createSceneHarness();
    const SIGHT_CLIP_MAX_Y = 906;
    const SIGHT_COOLING_HEX = 0x60a5fa;
    const SIGHT_COOLING_ALPHA = 0.72;

    s.sim.ashers = [];
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.pointerDownLeft = false;

    const extractSightlineTris = () => {
      const back = worldGfx.triangles
        .map((tri, index) => ({ tri, index }))
        .filter(
          ({ tri }) =>
            tri.color === SIGHT_BACKING_HEX &&
            Math.abs(tri.alpha - SIGHT_BACKING_ALPHA) < 1e-4,
        );
      const fg = worldGfx.triangles
        .map((tri, index) => ({ tri, index }))
        .filter(
          ({ tri }) =>
            tri.color === SIGHT_COOLING_HEX &&
            Math.abs(tri.alpha - SIGHT_COOLING_ALPHA) < 1e-4,
        );
      return { back, fg };
    };

    const assertWithinProjectileBounds = (
      tris: ReadonlyArray<{ readonly tri: RecordedTri }>,
      label: string,
    ) => {
      for (const { tri } of tris) {
        for (const vx of [tri.x0, tri.x1, tri.x2]) {
          expect(vx, `${label}: vertex X >= ${ROAD_LEFT}`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
          expect(vx, `${label}: vertex X <= ${ROAD_RIGHT}`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
        }
        for (const vy of [tri.y0, tri.y1, tri.y2]) {
          expect(vy, `${label}: vertex Y >= ${TOP_ENGAGE_Y}`).toBeGreaterThanOrEqual(
            TOP_ENGAGE_Y - 1e-3,
          );
          expect(vy, `${label}: vertex Y <= ${SIGHT_CLIP_MAX_Y}`).toBeLessThanOrEqual(
            SIGHT_CLIP_MAX_Y + 1e-3,
          );
        }
      }
    };

    // 1. Valid extreme low-flank aims (±9.2° clamped): entire sightline lives in y ∈ [824.6, 853.3] > DEFENSE_LINE_Y (820)
    for (const flank of [
      { label: 'low-flank-right (490,844)', x: ROAD_RIGHT, y: 844, wallX: ROAD_RIGHT - 1 },
      { label: 'low-flank-left (50,844)', x: ROAD_LEFT, y: 844, wallX: ROAD_LEFT + 1 },
    ] as const) {
      const rawAngle = Math.atan2(flank.y - s.sim.turret.y, flank.x - s.sim.turret.x);
      const aimAngle = Math.max(MIN_AIM_ANGLE, Math.min(MAX_AIM_ANGLE, rawAngle));
      const aimDirX = Math.cos(aimAngle);
      const aimDirY = Math.sin(aimAngle);
      const sightStartX = s.sim.turret.x + aimDirX * (TURRET_MUZZLE_LENGTH + 8);
      const sightStartY = s.sim.turret.y + aimDirY * (TURRET_MUZZLE_LENGTH + 8);
      const expectedSightLen = Math.min(460, (flank.wallX - sightStartX) / aimDirX);
      const expectedDashes = Math.ceil(expectedSightLen / 22);

      s.aimX = flank.x;
      s.aimY = flank.y;
      s.sim.turret.aimAngle = aimAngle;
      s.renderInterp.snap(s.sim);

      worldGfx.clear();
      s.renderWorld(1);
      expect(worldGfx.strokePathCalls, `${flank.label}: zero strokePath`).toBe(0);

      const { back, fg } = extractSightlineTris();
      expect(
        back.length,
        `${flank.label}: backing triangles emitted for all ${expectedDashes} muzzle-to-wall dashes`,
      ).toBeGreaterThanOrEqual(expectedDashes * 2);
      expect(
        fg.length,
        `${flank.label}: foreground triangles match backing count`,
      ).toBe(back.length);

      for (let i = 0; i < fg.length; i += 2) {
        expect(back[i]!.index, `${flank.label}: backing dash precedes fg dash`).toBeLessThan(
          fg[i]!.index,
        );
      }

      assertWithinProjectileBounds(back, `${flank.label} backing`);
      assertWithinProjectileBounds(fg, `${flank.label} fg`);

      // Verify full muzzle-to-wall continuity (starts near muzzle, reaches flank wall)
      const fgXs = fg.flatMap(({ tri }) => [tri.x0, tri.x1, tri.x2]);
      const fgYs = fg.flatMap(({ tri }) => [tri.y0, tri.y1, tri.y2]);
      const minDistToMuzzle = fg.reduce((best, { tri }) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.min(best, Math.hypot(cx - sightStartX, cy - sightStartY));
      }, Number.POSITIVE_INFINITY);
      expect(minDistToMuzzle, `${flank.label}: lead dash starts at turret muzzle`).toBeLessThan(10);
      if (aimDirX > 0) {
        expect(Math.max(...fgXs), `${flank.label}: sightline reaches right wall`).toBeGreaterThanOrEqual(
          ROAD_RIGHT - 12,
        );
      } else {
        expect(Math.min(...fgXs), `${flank.label}: sightline reaches left wall`).toBeLessThanOrEqual(
          ROAD_LEFT + 12,
        );
      }
      expect(Math.min(...fgYs), `${flank.label}: low-flank sightline spans below defenseLineY`).toBeGreaterThan(
        DEFENSE_LINE_Y,
      );
    }

    // 2. Mid-low flank (480, 795): crosses DEFENSE_LINE_Y (820) near midpoint (~50%); must keep lead muzzle dashes below y = 820
    {
      const rawAngle = Math.atan2(795 - s.sim.turret.y, 480 - s.sim.turret.x);
      const aimAngle = Math.max(MIN_AIM_ANGLE, Math.min(MAX_AIM_ANGLE, rawAngle));
      const aimDirX = Math.cos(aimAngle);
      const aimDirY = Math.sin(aimAngle);
      const sightStartX = s.sim.turret.x + aimDirX * (TURRET_MUZZLE_LENGTH + 8);
      const sightStartY = s.sim.turret.y + aimDirY * (TURRET_MUZZLE_LENGTH + 8);
      const expectedSightLen = Math.min(460, (ROAD_RIGHT - 1 - sightStartX) / aimDirX);
      const expectedDashes = Math.ceil(expectedSightLen / 22);

      s.aimX = 480;
      s.aimY = 795;
      s.sim.turret.aimAngle = aimAngle;
      s.renderInterp.snap(s.sim);

      worldGfx.clear();
      s.renderWorld(1);
      expect(worldGfx.strokePathCalls, '(480,795): zero strokePath').toBe(0);

      const { back, fg } = extractSightlineTris();
      expect(
        back.length,
        `(480,795): all ${expectedDashes} muzzle-to-wall backing dashes retained`,
      ).toBeGreaterThanOrEqual(expectedDashes * 2);
      expect(fg.length, '(480,795): fg triangles match backing count').toBe(back.length);

      assertWithinProjectileBounds(back, '(480,795) backing');
      assertWithinProjectileBounds(fg, '(480,795) fg');

      const backBelowDefense = back.filter(
        ({ tri }) => Math.min(tri.y0, tri.y1, tri.y2) > DEFENSE_LINE_Y,
      );
      const fgBelowDefense = fg.filter(
        ({ tri }) => Math.min(tri.y0, tri.y1, tri.y2) > DEFENSE_LINE_Y,
      );
      const fgAboveDefense = fg.filter(
        ({ tri }) => Math.max(tri.y0, tri.y1, tri.y2) < DEFENSE_LINE_Y,
      );
      expect(
        backBelowDefense.length,
        '(480,795): retains lead muzzle backing dashes below y=820',
      ).toBeGreaterThanOrEqual(8);
      expect(
        fgBelowDefense.length,
        '(480,795): retains lead muzzle foreground dashes below y=820',
      ).toBeGreaterThanOrEqual(8);
      expect(
        fgAboveDefense.length,
        '(480,795): retains highway foreground dashes above y=820',
      ).toBeGreaterThanOrEqual(6);

      const minDistToMuzzle = fg.reduce((best, { tri }) => {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        return Math.min(best, Math.hypot(cx - sightStartX, cy - sightStartY));
      }, Number.POSITIVE_INFINITY);
      expect(minDistToMuzzle, '(480,795): lead dash starts at turret muzzle below y=820').toBeLessThan(10);
    }

    s.events.emit('shutdown');
  });

  it('[R33-D2] ray-projects touchFingerScratch.aimX in renderHud to match renderWorld reticleX (<= 0.01px) under Boss Bar & Law Badge on ray turrets while preserving exact rawAimX on point-targeted turrets', () => {
    const { s, worldGfx, fxGfx, reticleGfx, hudGfx } = createSceneHarness();
    s.bannerTimerMs = 0;
    s.bannerLabel.setVisible(false);
    s.onboardingFlow.syncExternalProgress({ completed: true });
    const bar = s.bossPresentation.getState().bar;
    bar.visible = true;
    bar.alpha = 1;
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    const rayTurretIds: readonly TurretId[] = ['ashrain', 'ridgebreaker', 'mawbore', 'ashlance'];
    const pointTurretIds: readonly TurretId[] = ['cinderlob', 'tidereel'];

    const topDrags: readonly { readonly label: string; readonly fx: number; readonly fy: number }[] = [
      { label: 'top-left-clamped-finger', fx: 54, fy: 116 }, // rawAimY = 74 < 126
      { label: 'top-right-clamped-finger', fx: 486, fy: 116 }, // rawAimY = 74 < 126
      { label: 'top-left-tethered-drag', fx: 54, fy: 158 }, // rawAimY = 116 < 126, finger below 151
    ];

    const regimes: readonly {
      readonly label: string;
      readonly lawBadge: boolean;
      readonly overheated: boolean;
      readonly minY: number;
    }[] = [
      { label: 'bossBar-126', lawBadge: false, overheated: false, minY: 126 },
      { label: 'bossBar-overheat-131', lawBadge: false, overheated: true, minY: 131 },
      { label: 'lawBadge-146', lawBadge: true, overheated: false, minY: 146 },
      { label: 'lawBadge-overheat-151', lawBadge: true, overheated: true, minY: 151 },
    ];

    const initialScratchRef = s.touchFingerScratch;
    let pointerSeq = 100;

    // 1. All 4 canonical ray turrets: touchFingerScratch.aimX & tether ticks align within <= 0.01px of true reticleX
    for (const turretId of rayTurretIds) {
      const turretSpec = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]).turretSpec;
      for (const drag of topDrags) {
        for (const regime of regimes) {
          s.sim.turret.spec = { ...turretSpec };
          s.sim.turret.overheated = regime.overheated;
          s.sim.turret.heat = regime.overheated ? turretSpec.maxHeat : 0;
          s.bossLawBadgeVisible = regime.lawBadge;

          const pid = pointerSeq++;
          s.touchTracker.resetAllPointers();
          s.touchTracker.onPointerDown({
            pointerId: pid,
            x: drag.fx,
            y: drag.fy,
            wasTouch: true,
            role: 'aim',
            nowMs: pointerSeq * 10,
          });
          const rawAim = s.touchTracker.getLastAimPoint();
          s.aimX = rawAim.x;
          s.aimY = rawAim.y;
          const aimAngle = Math.atan2(rawAim.y - s.sim.turret.y, rawAim.x - s.sim.turret.x);
          s.sim.turret.aimAngle = aimAngle;
          s.renderInterp.snap(s.sim);
          s.currentRenderAlpha = 1;

          worldGfx.clear();
          fxGfx.clear();
          reticleGfx.clear();
          hudGfx.clear();
          s.renderWorld(1);
          s.renderHud();

          const ctx = `${turretId} ${drag.label} ${regime.label}`;
          expect(s.touchFingerScratch, `${ctx}: zero-alloc scratch identity`).toBe(initialScratchRef);

          const reticle = extractReticleCenter(reticleGfx);
          // Guard that the test case genuinely exercises non-trivial horizontal ray projection
          expect(Math.abs(reticle.x - rawAim.x), `${ctx}: non-trivial ray projection`).toBeGreaterThan(2);
          expect(reticle.y, `${ctx}: reticle Y at bossBarMinReticleY`).toBeCloseTo(regime.minY, 3);

          expect(
            Math.abs(s.touchFingerScratch.aimX - reticle.x),
            `${ctx}: touchFingerScratch.aimX (${s.touchFingerScratch.aimX.toFixed(3)}) matches reticleX (${reticle.x.toFixed(3)}) within <= 0.01px`,
          ).toBeLessThanOrEqual(0.01);
          expect(
            Math.abs(s.touchFingerScratch.aimY - reticle.y),
            `${ctx}: touchFingerScratch.aimY matches reticleY`,
          ).toBeLessThanOrEqual(0.01);

          // Verify rendered tether guide ticks on hudGfx interpolate from fingertip to projected reticle
          const clampedFy = Math.max(drag.fy, regime.minY);
          const tetherDist = Math.hypot(reticle.x - drag.fx, regime.minY - clampedFy);
          if (tetherDist >= 8) {
            const tickRects = hudGfx.fillRects.filter(
              (r) =>
                r.color === 0xbae6fd &&
                Math.abs(r.w - 2) < 1e-4 &&
                Math.abs(r.h - 4) < 1e-4,
            );
            expect(tickRects.length, `${ctx}: 3 tether guide ticks rendered`).toBe(3);
            for (let i = 0; i < 3; i += 1) {
              const t = (i + 1) * 0.25;
              const expectedTx = drag.fx + (reticle.x - drag.fx) * t;
              const expectedTy = clampedFy + (regime.minY - clampedFy) * t;
              const actualTx = tickRects[i]!.x + tickRects[i]!.w * 0.5;
              const actualTy = tickRects[i]!.y + tickRects[i]!.h * 0.5;
              expect(Math.abs(actualTx - expectedTx), `${ctx}: tick ${i + 1} X`).toBeLessThanOrEqual(0.01);
              expect(Math.abs(actualTy - expectedTy), `${ctx}: tick ${i + 1} Y`).toBeLessThanOrEqual(0.01);
            }
          }
        }
      }
    }

    // 2. Point-targeted turrets (cinderlob, tidereel) preserve exact rawAimX under Boss Bar & Law Badge
    for (const turretId of pointTurretIds) {
      const turretSpec = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]).turretSpec;
      for (const drag of topDrags) {
        for (const regime of regimes) {
          s.sim.turret.spec = { ...turretSpec };
          s.sim.turret.overheated = regime.overheated;
          s.sim.turret.heat = regime.overheated ? turretSpec.maxHeat : 0;
          s.bossLawBadgeVisible = regime.lawBadge;

          const pid = pointerSeq++;
          s.touchTracker.resetAllPointers();
          s.touchTracker.onPointerDown({
            pointerId: pid,
            x: drag.fx,
            y: drag.fy,
            wasTouch: true,
            role: 'aim',
            nowMs: pointerSeq * 10,
          });
          const rawAim = s.touchTracker.getLastAimPoint();
          s.aimX = rawAim.x;
          s.aimY = rawAim.y;
          s.sim.turret.aimAngle = Math.atan2(rawAim.y - s.sim.turret.y, rawAim.x - s.sim.turret.x);
          s.renderInterp.snap(s.sim);
          s.currentRenderAlpha = 1;

          worldGfx.clear();
          fxGfx.clear();
          reticleGfx.clear();
          hudGfx.clear();
          s.renderWorld(1);
          s.renderHud();

          const ctx = `${turretId} ${drag.label} ${regime.label}`;
          const reticle = extractReticleCenter(reticleGfx);
          expect(s.touchFingerScratch.aimX, `${ctx}: preserves exact rawAimX`).toBe(rawAim.x);
          expect(Math.abs(s.touchFingerScratch.aimX - reticle.x), `${ctx}: matches reticleX`).toBeLessThanOrEqual(0.01);
          expect(s.touchFingerScratch.aimY, `${ctx}: clamped aimY`).toBe(regime.minY);
        }
      }
    }

    // 3. Ray turret below Boss-Bar clearance (rawAimY >= bossBarMinReticleY) & with Boss Bar hidden stays untouched
    const ashrainSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec;
    s.sim.turret.spec = { ...ashrainSpec };
    s.sim.turret.overheated = false;
    s.bossLawBadgeVisible = false;

    // 3a. Boss bar visible, finger at (54, 342) -> rawAimY = 300 >= 126
    s.touchTracker.resetAllPointers();
    s.touchTracker.onPointerDown({
      pointerId: pointerSeq++,
      x: 54,
      y: 342,
      wasTouch: true,
      role: 'aim',
      nowMs: pointerSeq * 10,
    });
    const lowAim = s.touchTracker.getLastAimPoint();
    s.aimX = lowAim.x;
    s.aimY = lowAim.y;
    s.sim.turret.aimAngle = Math.atan2(lowAim.y - s.sim.turret.y, lowAim.x - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    hudGfx.clear();
    s.renderHud();
    expect(s.touchFingerScratch.aimX).toBe(lowAim.x);
    expect(s.touchFingerScratch.aimY).toBe(lowAim.y);

    // 3b. Boss bar hidden (bare highway), finger at (54, 128) -> rawAimY = 86 >= 85 (matching intentional topBarMinReticleY = 85 floor)
    bar.visible = false;
    bar.alpha = 0;
    s.touchTracker.resetAllPointers();
    s.touchTracker.onPointerDown({
      pointerId: pointerSeq++,
      x: 54,
      y: 128,
      wasTouch: true,
      role: 'aim',
      nowMs: pointerSeq * 10,
    });
    const hiddenBarAim = s.touchTracker.getLastAimPoint();
    s.aimX = hiddenBarAim.x;
    s.aimY = hiddenBarAim.y;
    s.sim.turret.aimAngle = Math.atan2(hiddenBarAim.y - s.sim.turret.y, hiddenBarAim.x - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    hudGfx.clear();
    s.renderHud();
    expect(hiddenBarAim.y).toBe(86);
    expect(s.touchFingerScratch.aimX).toBe(hiddenBarAim.x);
    expect(s.touchFingerScratch.aimY).toBe(hiddenBarAim.y);

    s.events.emit('shutdown');
  });

  it('[R24 Live Playtest Polish] hides combat aim sightline, reticle, and bankshot preview during victory phase (Acts 1-2 holdingClimaxOutro & Act 3) while preserving combat sightline', () => {
    const { s, worldGfx, fxGfx, reticleGfx } = createSceneHarness();
    const SIGHT_COOLING_HEX = 0x60a5fa;
    const SIGHT_OVERHEAT_HEX = 0xf87171;
    const BANKSHOT_HEX_OFF = 0x7bb9db;
    const BANKSHOT_HEX_ON = 0x90cbeb;

    const countSightlineTris = (gfx: R30B2MockGraphics): { readonly backing: number; readonly fg: number } => {
      let backing = 0;
      let fg = 0;
      for (const tri of gfx.triangles) {
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        if (cy < TOP_ENGAGE_Y || cy > DEFENSE_LINE_Y + 60) {
          continue;
        }
        if (tri.color === SIGHT_BACKING_HEX && Math.abs(tri.alpha - SIGHT_BACKING_ALPHA) < 1e-4) {
          backing += 1;
        } else if (
          Math.abs(cx - 270) < 3 &&
          cy > 420 &&
          cy < 780 &&
          (tri.color === SIGHT_COOLING_HEX || tri.color === SIGHT_OVERHEAT_HEX)
        ) {
          fg += 1;
        }
      }
      return { backing, fg };
    };

    const countBankshotTris = (gfx: R30B2MockGraphics): number =>
      gfx.triangles.filter(
        (tri) => tri.color === BANKSHOT_HEX_OFF || tri.color === BANKSHOT_HEX_ON,
      ).length;

    const countReticleRects = (gfx: R30B2MockGraphics): number =>
      gfx.fillRects.filter(
        (r) =>
          (Math.abs(r.w - 9) < 0.05 && Math.abs(r.h - 1.6) < 0.05) ||
          (Math.abs(r.w - 1.6) < 0.05 && Math.abs(r.h - 9) < 0.05),
      ).length;

    // 1. Baseline combat phase: straight-up blue cooling sightline & crosshair reticle render normally
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    s.sim.turret.heat = 0;
    s.pointerDownLeft = false;
    s.aimX = 270;
    s.aimY = 360;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    worldGfx.clear();
    fxGfx.clear();
    reticleGfx.clear();
    s.renderWorld(1);
    const combatSight = countSightlineTris(worldGfx);
    expect(combatSight.backing, 'combat phase emits dashed sightline backing').toBeGreaterThanOrEqual(20);
    expect(combatSight.fg, 'combat phase emits blue dashed sightline foreground').toBeGreaterThanOrEqual(20);
    expect(countReticleRects(reticleGfx), 'combat phase emits 4 crosshair reticle ticks').toBe(4);

    // 1b. Combat phase with #29 guardrail bankshot enabled on ridgebreaker emits bankshot reflection dashes
    const ridgeSpec = turretDefToCreateSimOptions(TURRET_BY_ID.ridgebreaker).turretSpec;
    s.sim.turret.spec = { ...ridgeSpec };
    s.sim.expansionMods = {
      ...(s.sim.expansionMods ?? {}),
      guardrailMaxWallBounces: 1,
      guardrailBankedRangeMult: 1.25,
    } as SimState['expansionMods'];
    s.aimX = ROAD_LEFT;
    s.aimY = 480;
    s.sim.turret.aimAngle = Math.atan2(480 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    fxGfx.clear();
    s.renderWorld(1);
    expect(countBankshotTris(worldGfx), 'combat phase with #29 renders guardrail bankshot preview').toBeGreaterThan(0);

    // 2. Victory phase across Climax Outro Act 1 (detonation), Act 2 (tide_recede), and Act 3 (settlement)
    s.sim.phase = 'victory';
    s.climaxVictoryOutro.start(true);

    const advanceOutroMs = (totalMs: number): void => {
      for (let rem = totalMs; rem > 0; rem -= 100) {
        s.climaxVictoryOutro.update(Math.min(100, rem), s.accessibility);
      }
    };

    const verifyVictoryClean = (label: string): void => {
      // Straight-up x=270 cooling & overheated checks (reproducing R24 Tide 20 screenshots 09/10/13/14)
      for (const overheated of [false, true]) {
        s.sim.turret.overheated = overheated;
        s.sim.turret.heat = overheated ? s.sim.turret.spec.maxHeat : 0;
        s.aimX = 270;
        s.aimY = 360;
        s.sim.turret.aimAngle = -Math.PI / 2;
        s.renderInterp.snap(s.sim);

        worldGfx.clear();
        fxGfx.clear();
        reticleGfx.clear();
        s.renderWorld(1);

        const vSight = countSightlineTris(worldGfx);
        const tag = `${label} (overheated=${overheated})`;
        expect(vSight.backing, `${tag}: 0 sightline backing dashes`).toBe(0);
        expect(vSight.fg, `${tag}: 0 sightline foreground dashes`).toBe(0);
        expect(countReticleRects(reticleGfx), `${tag}: 0 reticle ticks`).toBe(0);
        expect(s.overheatReticleLabel.visible, `${tag}: overheatReticleLabel hidden`).toBe(false);
      }

      // Angled wall aim with #29 guardrail bankshot enabled must also draw 0 sightline & 0 bankshot dashes
      s.sim.turret.overheated = false;
      s.aimX = ROAD_LEFT;
      s.aimY = 480;
      s.sim.turret.aimAngle = Math.atan2(480 - s.sim.turret.y, ROAD_LEFT - s.sim.turret.x);
      s.renderInterp.snap(s.sim);
      worldGfx.clear();
      fxGfx.clear();
      reticleGfx.clear();
      s.renderWorld(1);
      expect(countSightlineTris(worldGfx).backing, `${label} angled: 0 sightline backing`).toBe(0);
      expect(countBankshotTris(worldGfx), `${label} angled: 0 bankshot preview dashes`).toBe(0);
      expect(countReticleRects(reticleGfx), `${label} angled: 0 reticle ticks`).toBe(0);
    };

    // Act 1: detonation (holdingClimaxOutro === true)
    advanceOutroMs(500);
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('detonation');
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    verifyVictoryClean('Act 1 detonation (holdingClimaxOutro=true)');

    // Act 2: tide_recede (holdingClimaxOutro === true)
    advanceOutroMs(1700); // elapsed = 2200ms
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('tide_recede');
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(true);
    verifyVictoryClean('Act 2 tide_recede (holdingClimaxOutro=true)');

    // Act 3: settlement (holdingClimaxOutro === false)
    advanceOutroMs(1600); // elapsed = 3800ms
    expect(s.climaxVictoryOutro.getSnapshot().act).toBe('settlement');
    expect(s.climaxVictoryOutro.isHoldingSettlement()).toBe(false);
    verifyVictoryClean('Act 3 settlement (holdingClimaxOutro=false)');

    // 3. Fallback non-WebGL graphics surface (no fillTriangle) must also skip sightline strokePath during victory
    let fallbackStrokeCalls = 0;
    const fallbackGfx = {
      clear: () => fallbackGfx,
      setDepth: () => fallbackGfx,
      setScrollFactor: () => fallbackGfx,
      fillStyle: () => fallbackGfx,
      lineStyle: () => fallbackGfx,
      fillRect: () => fallbackGfx,
      strokeRect: () => fallbackGfx,
      beginPath: () => fallbackGfx,
      moveTo: () => fallbackGfx,
      lineTo: () => fallbackGfx,
      closePath: () => fallbackGfx,
      fillPath: () => fallbackGfx,
      strokePath: () => {
        fallbackStrokeCalls += 1;
        return fallbackGfx;
      },
      generateTexture: () => fallbackGfx,
      destroy: () => {},
    };
    s.sim.turret.spec = { ...turretDefToCreateSimOptions(TURRET_BY_ID.ashrain).turretSpec };
    s.worldGfx = fallbackGfx as unknown as R30B2MockGraphics;
    s.aimX = 270;
    s.aimY = 360;
    s.sim.turret.aimAngle = -Math.PI / 2;
    s.renderInterp.snap(s.sim);

    s.sim.phase = 'victory';
    fallbackStrokeCalls = 0;
    s.renderWorld(1);
    const victoryFallbackStrokes = fallbackStrokeCalls;

    s.sim.phase = 'combat';
    fallbackStrokeCalls = 0;
    s.renderWorld(1);
    const combatFallbackStrokes = fallbackStrokeCalls;
    expect(combatFallbackStrokes, 'combat fallback draws sightline strokePath').toBeGreaterThan(
      victoryFallbackStrokes,
    );

    s.events.emit('shutdown');
  });
});
