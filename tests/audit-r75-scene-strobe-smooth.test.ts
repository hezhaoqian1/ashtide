import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config.ts';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  type HordeSpecialFxController,
} from '../src/render/hordeSpecialFx.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  TURRET_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type SimState,
} from '../src/sim/index.ts';

interface RecordedTri {
  readonly order: number;
  readonly styleSeq: number;
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface RecordedStrokeRect {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
      if (!set) return;
      for (const fn of [...set]) {
        fn(...args);
      }
    }
  }

  class StubKey extends Emitter {
    public isDown = false;
    public readonly code: number;
    public constructor(code: number) {
      super();
      this.code = code;
    }
  }

  class StubText {
    public text: string;
    public visible = true;
    public depth = 0;
    public width = 76;
    public height = 16;
    public x: number;
    public y: number;
    public alpha = 1;
    public scale = 1;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(s = 1): this { this.scale = s; return this; }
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
    public setRotation(): this { return this; }
    public setTexture(): this { return this; }
    public setDisplaySize(): this { return this; }
    public destroy(): void {}
  }

  class RecordingGraphics {
    public curFillColor = 0;
    public curFillAlpha = 1;
    public styleSeq = 0;
    public curLineWidth = 1;
    public curLineColor = 0;
    public curLineAlpha = 1;
    public seq = 0;
    public strokePathCalls = 0;
    public strokeRectCalls = 0;
    public fillPathCalls = 0;
    public triangles: RecordedTri[] = [];
    public rects: RecordedRect[] = [];
    public strokeRects: RecordedStrokeRect[] = [];

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.styleSeq = 0;
      this.strokePathCalls = 0;
      this.strokeRectCalls = 0;
      this.fillPathCalls = 0;
      this.triangles.length = 0;
      this.rects.length = 0;
      this.strokeRects.length = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.styleSeq += 1;
      this.curFillColor = color;
      this.curFillAlpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.curLineWidth = width;
      this.curLineColor = color;
      this.curLineAlpha = alpha;
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.rects.push({
        order: this.seq++,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.strokeRectCalls += 1;
      this.strokeRects.push({
        order: this.seq++,
        width: this.curLineWidth,
        color: this.curLineColor,
        alpha: this.curLineAlpha,
        x,
        y,
        w,
        h,
      });
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): this {
      this.triangles.push({
        order: this.seq++,
        styleSeq: this.styleSeq,
        color: this.curFillColor,
        alpha: this.curFillAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
      });
      return this;
    }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
    public beginPath(): this { return this; }
    public moveTo(): this { return this; }
    public lineTo(): this { return this; }
    public closePath(): this { return this; }
    public strokePath(): this {
      this.strokePathCalls += 1;
      return this;
    }
    public fillPath(): this {
      this.fillPathCalls += 1;
      return this;
    }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    };
    public readonly scale = {
      width: WORLD_WIDTH,
      height: WORLD_HEIGHT,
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
      graphics: () => new RecordingGraphics(),
      text: (x: number, y: number, text: string, style?: Record<string, unknown>) =>
        new StubText(x, y, text, style),
      image: () => new StubImage(),
    };
    private readonly inputEmitter = new Emitter();
    public readonly input = {
      activePointer: { x: 270, y: 400, leftButtonDown: () => false, rightButtonDown: () => false },
      mouse: { disableContextMenu: () => {} },
      on: (ev: string, fn: Listener) => {
        this.inputEmitter.on(ev, fn);
        return this.input;
      },
      off: (ev: string, fn: Listener) => {
        this.inputEmitter.off(ev, fn);
        return this.input;
      },
      emit: (ev: string, ...args: unknown[]) => {
        this.inputEmitter.emit(ev, ...args);
      },
      keyboard: {
        addKey: (code: number) => {
          let k = this.keysByCode.get(code);
          if (!k) {
            k = new StubKey(code);
            this.keysByCode.set(code, k);
          }
          return k;
        },
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, RecordingGraphics };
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
          NUMPAD_FIVE: 101, NUMPAD_SIX: 102,
          R: 82, M: 77, V: 86, B: 66, SPACE: 32, Q: 81, E: 69,
          W: 87, S: 83, UP: 38, DOWN: 40, H: 72, ESC: 27, ENTER: 13,
        },
      },
    },
    Scale: { Events: { RESIZE: 'resize' } },
    Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
  },
}));

import { AshtideScene, resolveMonotonicAlphaT } from '../src/game/AshtideScene.ts';

type RecordingGfx = InstanceType<typeof RecordingGraphics>;

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
}

interface MuzzleFlashState {
  x: number;
  y: number;
  angle: number;
  remainingMs: number;
  totalMs: number;
  inRedline: boolean;
  bright: boolean;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  worldGfx: RecordingGfx;
  fxGfx: RecordingGfx;
  hudGfx: RecordingGfx;
  hordeSpecialFx: HordeSpecialFxController;
  muzzleFlash: MuzzleFlashState;
  breachFlashMs: number;
  breachFlashTotalMs: number;
  breachFlashPeakScale: number;
  blastBands: BlastBandSlot[];
  create: () => void;
  startNewRun: (seed?: number) => void;
  resetTransientWorldFxPools: () => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  drawTurret: (
    g: unknown,
    fx: unknown,
    aimAngle: number,
    recoil: number,
  ) => void;
  drawHordeSpecialFx: (fx: unknown, flashVisible: boolean) => void;
  events: { emit: (event: string) => void };
}

type Rgb = readonly [number, number, number];

function unpackHex(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function relLum(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function blendFloat(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function pointInTriangle(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

function pointInRect(px: number, py: number, r: RecordedRect): boolean {
  return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
}

function samplePixelComposite(
  gfx: RecordingGfx,
  px: number,
  py: number,
  bgRgb: Rgb,
): { readonly lumFloat: number; readonly lum8Bit: number; readonly hitCount: number } {
  const hits: Array<{ readonly order: number; readonly color: number; readonly alpha: number }> = [];
  for (let i = 0; i < gfx.rects.length; i += 1) {
    const r = gfx.rects[i]!;
    if (pointInRect(px, py, r)) {
      hits.push({ order: r.order, color: r.color, alpha: r.alpha });
    }
  }
  const seenTriStyle = new Set<number>();
  for (let i = 0; i < gfx.triangles.length; i += 1) {
    const t = gfx.triangles[i]!;
    if (!seenTriStyle.has(t.styleSeq) && pointInTriangle(px, py, t)) {
      seenTriStyle.add(t.styleSeq);
      hits.push({ order: t.order, color: t.color, alpha: t.alpha });
    }
  }
  hits.sort((a, b) => a.order - b.order);

  // Deduplicate adjacent triangles from the same convex fan call (same color+alpha drawn in consecutive order)
  // while preserving distinct draw layers (different color or alpha or non-contiguous draw).
  let fRgb: Rgb = bgRgb;
  let qRgb: Rgb = [Math.round(bgRgb[0]), Math.round(bgRgb[1]), Math.round(bgRgb[2])];
  for (let i = 0; i < hits.length; i += 1) {
    const h = hits[i]!;
    const fg = unpackHex(h.color);
    fRgb = blendFloat(fg, h.alpha, fRgb);
    qRgb = blend8Bit(fg, h.alpha, qRgb);
  }
  return { lumFloat: relLum(fRgb), lum8Bit: relLum(qRgb), hitCount: hits.length };
}

function buildFourCoreSurfaces(): ReadonlyArray<{ readonly label: string; readonly rgb: Rgb }> {
  const slate = unpackHex(0x4e5460);
  const warder = unpackHex(0x67e8f9);
  const warderBg = blendFloat(warder, 0.14, blendFloat(warder, 0.14, slate));
  return [
    { label: '#25282f', rgb: unpackHex(0x25282f) },
    { label: '#4e5460', rgb: slate },
    { label: 'warderBg', rgb: warderBg },
    { label: '#bc8025', rgb: unpackHex(0xbc8025) },
    { label: '#FFFDF7', rgb: unpackHex(0xfffdf7) },
  ];
}

const FLASH_TIERS_9: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '10%', flashEnabled: true, flashIntensity: 0.1 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '99%', flashEnabled: true, flashIntensity: 0.99 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

const activeScenes: SceneProbe[] = [];

function createTestScene(seed = 75001): SceneProbe {
  const scene = new AshtideScene() as unknown as SceneProbe;
  scene.create();
  scene.startNewRun(seed);
  scene.sim.phase = 'combat';
  scene.sim.ashers.length = 0;
  scene.sim.turret.heat = 0;
  scene.sim.turret.overheated = false;
  scene.sim.turret.inRedlineZone = false;
  scene.armoryOpen = false;
  scene.muzzleFlash.remainingMs = 0;
  scene.breachFlashMs = 0;
  scene.resetTransientWorldFxPools();
  activeScenes.push(scene);
  return scene;
}

afterEach(() => {
  while (activeScenes.length > 0) {
    const s = activeScenes.pop()!;
    try {
      s.events.emit('shutdown');
    } catch {
      // ignore teardown noise
    }
  }
});

describe('R75 Scene Strobe & 0%->1% Smoothness Closure', () => {
  const coreSurfaces = buildFourCoreSurfaces();

  // -------------------------------------------------------------------------
  // 1. [R72-F1 Part 2 + R74-F3 Part 2 / AUD4-C2-01 · P0]
  // -------------------------------------------------------------------------
  describe('1. [R72-F1 / R74-F3 / AUD4-C2-01] drawHordeSpecialFx impactBright gating & steady non-flash colors on throttled pools', () => {
    it('keeps muted heat impacts (!impactBright), throttled !boltBright trails, and throttled !pulseBright enrage rings steady (no 0xfba83c flash lift) and strictly |ΔL| < 0.085 (float & 8-bit) across warderBg/#4e5460/#bc8025/#FFFDF7 single & cross-pool stacked with acid trail', () => {
      const s = createTestScene(75101);
      const IMPACT_START_MS = 171;
      const COOLDOWN_MS = 340;

      for (const variant of ['heat', 'acid'] as const) {
        for (const tier of [
          { label: '0%', flashEnabled: false, flashIntensity: 0 },
          { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
          { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
        ] as const) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          // Window-throttled 4th onset at t=682ms: bright=true, impactBright=false
          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSpitterAttack(220, 220, 220, 660, s.accessibility, variant);
          s.hordeSpecialFx.update(IMPACT_START_MS, s.accessibility); // t=171ms: onset #2
          s.hordeSpecialFx.update(COOLDOWN_MS, s.accessibility); // t=511ms: bolt #1 expired, onset #3
          s.hordeSpecialFx.triggerSpitterAttack(270, 220, 270, 660, s.accessibility, variant);
          s.hordeSpecialFx.update(IMPACT_START_MS, s.accessibility); // t=682ms: impactBright=false

          const bolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
          expect(bolt.bright).toBe(true);
          expect(bolt.impactBright).toBe(false);
          expect(bolt.impactAlpha).toBeGreaterThan(0.01);

          s.fxGfx.clear();
          s.drawHordeSpecialFx(s.fxGfx, tier.flashEnabled);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokeRectCalls).toBe(0);
          expect(s.fxGfx.fillPathCalls).toBe(0);

          const impactTris = s.fxGfx.triangles.filter((t) => {
            const cx = (t.x0 + t.x1 + t.x2) / 3;
            const cy = (t.y0 + t.y1 + t.y2) / 3;
            return cy > 666.6 && Math.hypot(cx - 270, cy - 660) <= 42;
          });
          expect(impactTris.length).toBeGreaterThanOrEqual(4);
          expect(impactTris.some((t) => t.color === 0x0d1015)).toBe(false);

          const ringColor = impactTris[0]!.color;
          const ringAlpha = impactTris[0]!.alpha;
          if (variant === 'heat') {
            expect(ringColor, `heat !impactBright @ ${tier.label} must stay steady non-flash (never 0xfba83c)`).not.toBe(0xfba83c);
            expect(ringColor).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
            expect(ringAlpha).toBeLessThanOrEqual(0.12 + 1e-6);
            // Zero 4-edge heat diamond (0xeab34c or coreColor 0xfef08a)
            expect(s.fxGfx.triangles.some((t) => t.color === 0xeab34c)).toBe(false);
          } else {
            // Steady non-flash acid color (0x9fd4a3) across all tiers (0%/1%/100%) in AshtideScene
            expect(
              ringColor,
              `acid !impactBright @ ${tier.label} must stay steady non-flash (0x9fd4a3)`,
            ).toBe(0x9fd4a3);
            expect(ringAlpha).toBeLessThanOrEqual(0.14 + 1e-6);
          }

          // Single muted impact ring strictly |ΔL| < 0.085 (float & 8-bit) across all core surfaces incl #FFFDF7
          const fgRgb = unpackHex(ringColor);
          for (const surf of coreSurfaces) {
            const baseL = relLum(surf.rgb);
            const dF = Math.abs(relLum(blendFloat(fgRgb, ringAlpha, surf.rgb)) - baseL);
            const base8: Rgb = [Math.round(surf.rgb[0]), Math.round(surf.rgb[1]), Math.round(surf.rgb[2])];
            const d8 = Math.abs(relLum(blend8Bit(fgRgb, ringAlpha, base8)) - relLum(base8));
            expect(dF, `${variant} !impactBright @ ${tier.label} float |ΔL| over ${surf.label}`).toBeLessThan(0.085);
            expect(d8, `${variant} !impactBright @ ${tier.label} 8-bit |ΔL| over ${surf.label}`).toBeLessThan(0.085);
          }
        }
      }

      // Cross-pool stacking: superseded heat !impactBright + throttled !bright acid trail share totalThrottledHordeFx=2
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(200, 220, 200, 660, s.accessibility, 'heat');
      s.hordeSpecialFx.update(50, s.accessibility);
      s.hordeSpecialFx.triggerSpitterAttack(340, 220, 340, 660, s.accessibility, 'acid');
      s.hordeSpecialFx.update(121, s.accessibility); // #1 heat at 171ms (bright=true, impactBright=false), #2 acid at 121ms (bright=false)

      const spits = s.hordeSpecialFx.getActiveSpitsView();
      expect(spits).toHaveLength(2);
      expect(spits[0]!.bright).toBe(true);
      expect(spits[0]!.impactBright).toBe(false);
      expect(spits[1]!.bright).toBe(false);

      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      const heatMutedRing = s.fxGfx.triangles.find(
        (t) => (t.x0 + t.x1 + t.x2) / 3 < 250 && (t.y0 + t.y1 + t.y2) / 3 > 666.6,
      )!;
      const acidMutedTrail = s.fxGfx.triangles.find((t) => (t.x0 + t.x1 + t.x2) / 3 > 310)!;
      expect(heatMutedRing).toBeDefined();
      expect(acidMutedTrail).toBeDefined();
      expect(heatMutedRing.color).toBe(HEAT_SPIT_NON_FLASH_BOLT_COLOR);
      expect(heatMutedRing.alpha).toBeCloseTo(0.05, 4);
      expect(acidMutedTrail.alpha).toBeCloseTo(0.07, 4);

      for (const surf of coreSurfaces) {
        const baseL = relLum(surf.rgb);
        const stackedF = blendFloat(
          unpackHex(acidMutedTrail.color),
          acidMutedTrail.alpha,
          blendFloat(unpackHex(heatMutedRing.color), heatMutedRing.alpha, surf.rgb),
        );
        const base8: Rgb = [Math.round(surf.rgb[0]), Math.round(surf.rgb[1]), Math.round(surf.rgb[2])];
        const stacked8 = blend8Bit(
          unpackHex(acidMutedTrail.color),
          acidMutedTrail.alpha,
          blend8Bit(unpackHex(heatMutedRing.color), heatMutedRing.alpha, base8),
        );
        expect(Math.abs(relLum(stackedF) - baseL), `stacked heat+acid float |ΔL| over ${surf.label}`).toBeLessThan(0.085);
        expect(Math.abs(relLum(stacked8) - relLum(base8)), `stacked heat+acid 8-bit |ΔL| over ${surf.label}`).toBeLessThan(0.085);
      }

      // Throttled !boltBright heat trail & !pulseBright enrage ring MUST keep steady non-flash colors (never 0xfba83c at 100%)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(200, 220, 200, 660, s.accessibility, 'heat'); // bright=true arms 340ms
      s.hordeSpecialFx.update(20, s.accessibility);
      s.hordeSpecialFx.triggerSpitterAttack(340, 220, 340, 660, s.accessibility, 'heat'); // bright=false!
      s.hordeSpecialFx.triggerEnrageIgnition(380, 420, 18, s.accessibility); // bright=false!
      s.hordeSpecialFx.update(20, s.accessibility);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      const throttledHeatTrailTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        return cx >= 330 && cx <= 350;
      });
      const throttledEnrageTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.hypot(cx - 380, cy - 420) <= 45;
      });
      expect(throttledHeatTrailTris.length).toBeGreaterThanOrEqual(2);
      expect(throttledEnrageTris.length).toBeGreaterThanOrEqual(16);
      expect(
        throttledHeatTrailTris.every((t) => t.color === 0xd99226),
        '!boltBright heat trail MUST stay steady 0xd99226 at Flash-ON 100% (never 0xfba83c)',
      ).toBe(true);
      expect(
        throttledEnrageTris.every((t) => t.color === 0xe5a432),
        '!pulseBright enrage ring MUST stay steady 0xe5a432 at Flash-ON 100% (never 0xfba83c)',
      ).toBe(true);

      // Normal bright impact (impactBright === true) keeps dark backing + 4-edge diamond + WCAG >= 3.05:1
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 220, 270, 660, s.accessibility, 'heat');
      s.hordeSpecialFx.update(IMPACT_START_MS, s.accessibility);
      expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.impactBright).toBe(true);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, false);
      const brightDark = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      const brightDiamond = s.fxGfx.triangles.filter((t) => t.color === 0xeab34c);
      const brightRing = s.fxGfx.triangles.find(
        (t) => t.color === 0xd99226 && (t.y0 + t.y1 + t.y2) / 3 > 666.6,
      )!;
      expect(brightDark.length).toBeGreaterThanOrEqual(32);
      expect(brightDiamond).toHaveLength(8);
      expect(brightRing).toBeDefined();
      for (const surf of coreSurfaces) {
        if (surf.label === '#FFFDF7') continue;
        const bk = blendFloat(unpackHex(0x0d1015), 0.95, surf.rgb);
        const fg = blendFloat(unpackHex(brightRing.color), brightRing.alpha, bk);
        expect(contrastRatio(relLum(fg), relLum(bk))).toBeGreaterThanOrEqual(3.05);
      }
    });

    it('keeps bright heat thermal diamond blended luminance monotonically non-decreasing across 0%->1%->5%->25%->50%->99%->100% (no double-lerp dip at 1%->5%)', () => {
      const s = createTestScene(75102);
      const asphalt = unpackHex(0x25282f);
      const diamondTiers: Array<{
        readonly label: string;
        readonly color: number;
        readonly alpha: number;
        readonly lumF: number;
        readonly lum8: number;
      }> = [];

      for (const tier of FLASH_TIERS_9) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, s.accessibility, 'heat');
        s.hordeSpecialFx.update(175, s.accessibility);
        expect(s.hordeSpecialFx.getActiveSpitsView()[0]!.impactBright).toBe(true);

        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, tier.flashEnabled);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.triangles.length).toBeGreaterThanOrEqual(32);

        const diamondTris = s.fxGfx.triangles.slice(-8);
        const dColor = diamondTris[0]!.color;
        const dAlpha = diamondTris[0]!.alpha;
        for (const tri of diamondTris) {
          expect(tri.color).toBe(dColor);
          expect(tri.alpha).toBeCloseTo(dAlpha, 6);
        }
        if (tier.flashIntensity === 0) {
          expect(dColor).toBe(0xeab34c);
        } else if (tier.flashIntensity === 1) {
          expect(dColor).toBe(0xfef08a);
        }

        const rgb = unpackHex(dColor);
        const lumF = relLum(blendFloat(rgb, dAlpha, asphalt));
        const lum8 = relLum(blend8Bit(rgb, dAlpha, asphalt));
        diamondTiers.push({ label: tier.label, color: dColor, alpha: dAlpha, lumF, lum8 });
      }

      // Explicit 1% <= 5% guard against double-lerp inversion with 6b243df smooth bolt.coreColor
      const d0 = diamondTiers[0]!;
      const d1 = diamondTiers[1]!;
      const d5 = diamondTiers[2]!;
      const d99 = diamondTiers[diamondTiers.length - 2]!;
      const d100 = diamondTiers[diamondTiers.length - 1]!;
      expect(d1.label).toBe('1%');
      expect(d5.label).toBe('5%');
      expect(d99.label).toBe('99%');
      expect(d100.label).toBe('100%');
      expect(d5.lumF, `heat diamond 1% (${d1.lumF.toFixed(5)}) <= 5% (${d5.lumF.toFixed(5)}) float`).toBeGreaterThanOrEqual(d1.lumF - 1e-12);
      expect(d5.lum8, `heat diamond 1% (${d1.lum8.toFixed(5)}) <= 5% (${d5.lum8.toFixed(5)}) 8-bit`).toBeGreaterThanOrEqual(d1.lum8 - 1e-12);
      expect(Math.abs(d1.lumF - d0.lumF)).toBeLessThan(0.03);
      expect(Math.abs(d100.lumF - d99.lumF)).toBeLessThan(0.03);

      for (let i = 1; i < diamondTiers.length; i += 1) {
        const prev = diamondTiers[i - 1]!;
        const curr = diamondTiers[i]!;
        expect(curr.alpha, `heat diamond alpha mono ${prev.label}->${curr.label}`).toBeGreaterThanOrEqual(prev.alpha - 1e-12);
        expect(curr.lumF, `heat diamond float lum mono ${prev.label}->${curr.label}`).toBeGreaterThanOrEqual(prev.lumF - 1e-12);
        expect(curr.lum8, `heat diamond 8-bit lum mono ${prev.label}->${curr.label}`).toBeGreaterThanOrEqual(prev.lum8 - 1e-12);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 2. [R74-F4 · P2] + [R75-F3 · P1] drawTurret muzzleFlash
  // -------------------------------------------------------------------------
  describe('2. [R74-F4 + R75-F3] drawTurret muzzleFlash throttled alpha 0.14 & bright 0%->1% smoothness', () => {
    it('caps throttled !muzzleFlash.bright at 0.14 so #4e5460 + acid trail |ΔL| < 0.085 and eliminates 0.35 over-darkening', () => {
      const s = createTestScene(75201);
      for (const inRedline of [false, true]) {
        for (const flashEnabled of [false, true]) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled,
            flashIntensity: flashEnabled ? 1.0 : 0,
          };
          s.muzzleFlash = {
            x: TURRET_X,
            y: TURRET_Y - 34,
            angle: -Math.PI / 2,
            remainingMs: 52,
            totalMs: 52,
            inRedline,
            bright: false,
          };
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.fillPathCalls).toBe(0);
          expect(s.fxGfx.triangles.some((t) => t.color === 0x0d1015)).toBe(false);

          const expectedCol = inRedline ? 0xe87a38 : 0xd99226;
          const emberTris = s.fxGfx.triangles.filter((t) => t.color === expectedCol);
          expect(emberTris.length).toBe(8);
          expect(emberTris[0]!.alpha).toBeCloseTo(0.14, 5);

          // Stacked with 1 acid trail (0x9fd4a3 / 0xa3e635 @ 0.14) over #4e5460 & #25282f & #bc8025 MUST stay |ΔL| < 0.085
          const acidCol = flashEnabled ? ACID_SPIT_FLASH_BOLT_COLOR : ACID_SPIT_NON_FLASH_BOLT_COLOR;
          for (const bgHex of [0x25282f, 0x4e5460, 0xbc8025] as const) {
            const bg = unpackHex(bgHex);
            const stackedF = blendFloat(
              unpackHex(expectedCol),
              emberTris[0]!.alpha,
              blendFloat(unpackHex(acidCol), 0.14, bg),
            );
            const stacked8 = blend8Bit(
              unpackHex(expectedCol),
              emberTris[0]!.alpha,
              blend8Bit(unpackHex(acidCol), 0.14, bg),
            );
            expect(
              Math.abs(relLum(stackedF) - relLum(bg)),
              `throttled muzzle(redline=${inRedline})+acid float |ΔL| over #${bgHex.toString(16)}`,
            ).toBeLessThan(0.085);
            expect(
              Math.abs(relLum(stacked8) - relLum(bg)),
              `throttled muzzle(redline=${inRedline})+acid 8-bit |ΔL| over #${bgHex.toString(16)}`,
            ).toBeLessThan(0.085);
          }
        }
      }
    });

    it('smoothly interpolates bright muzzleFlash backing, outer plume, geometry, and white/yellow core from 0% to 100% with 0%->1% |ΔL| < 0.03 across all surfaces & full monotonicity', () => {
      const s = createTestScene(75202);
      const mx = TURRET_X;
      const my = TURRET_Y - 34;

      for (const inRedline of [false, true]) {
        const coreColor = inRedline ? 0xfde047 : 0xffffff;
        const tierOutputs: Array<{
          readonly label: string;
          readonly fi: number;
          readonly backAlpha: number;
          readonly coreAlpha: number;
          readonly coreBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
          readonly outerBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
          readonly tipBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
        }> = [];

        for (const tier of FLASH_TIERS_9) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.muzzleFlash = {
            x: mx,
            y: my,
            angle: -Math.PI / 2,
            remainingMs: 52,
            totalMs: 52,
            inRedline,
            bright: true,
          };
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokeRectCalls).toBe(0);
          expect(s.fxGfx.fillPathCalls).toBe(0);

          const darkTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
          const coreTris = s.fxGfx.triangles.filter((t) => t.color === coreColor);
          expect(darkTris.length).toBeGreaterThanOrEqual(2);
          const backAlpha = darkTris[0]!.alpha;
          const coreAlpha = coreTris.length > 0 ? coreTris[0]!.alpha : 0;

          if (tier.flashIntensity === 0) {
            expect(backAlpha).toBeCloseTo(0.88, 5);
            expect(coreTris).toHaveLength(0);
          } else if (tier.flashIntensity === 0.01) {
            const expectedBackT = inRedline
              ? 0.01
              : resolveMonotonicAlphaT(0xd99226, 0xf59e0b, 0.01);
            expect(backAlpha).toBeCloseTo(0.88 + 0.02 * expectedBackT, 5);
            expect(coreAlpha).toBeLessThanOrEqual(0.02);
          } else if (tier.flashIntensity === 1.0) {
            expect(backAlpha).toBeCloseTo(0.9, 5);
            expect(coreAlpha).toBeCloseTo(0.96, 5);
          }

          // Sample 3 canonical points: core (mx, my-4), outer ember edge (mx, my-9), far star tip (mx, my-18)
          const coreBySurf = coreSurfaces.map((surf) => {
            const p = samplePixelComposite(s.fxGfx, mx, my - 4, surf.rgb);
            return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
          });
          const outerBySurf = coreSurfaces.map((surf) => {
            const p = samplePixelComposite(s.fxGfx, mx, my - 9, surf.rgb);
            return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
          });
          const tipBySurf = coreSurfaces.map((surf) => {
            const p = samplePixelComposite(s.fxGfx, mx, my - 18, surf.rgb);
            return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
          });

          tierOutputs.push({
            label: tier.label,
            fi: tier.flashEnabled ? tier.flashIntensity : 0,
            backAlpha,
            coreAlpha,
            coreBySurf,
            outerBySurf,
            tipBySurf,
          });
        }

        const t0 = tierOutputs[0]!;
        const t1 = tierOutputs[1]!;
        const t99 = tierOutputs[tierOutputs.length - 2]!;
        const t100 = tierOutputs[tierOutputs.length - 1]!;
        expect(t99.label).toBe('99%');
        expect(t100.label).toBe('100%');
        for (let si = 0; si < coreSurfaces.length; si += 1) {
          const sLabel = coreSurfaces[si]!.label;
          const dCoreF = Math.abs(t1.coreBySurf[si]!.f - t0.coreBySurf[si]!.f);
          const dCore8 = Math.abs(t1.coreBySurf[si]!.q - t0.coreBySurf[si]!.q);
          const dOuterF = Math.abs(t1.outerBySurf[si]!.f - t0.outerBySurf[si]!.f);
          const dTipF = Math.abs(t1.tipBySurf[si]!.f - t0.tipBySurf[si]!.f);
          expect(dCoreF, `muzzle(rl=${inRedline}) 0%->1% core float |ΔL| over ${sLabel}`).toBeLessThan(0.03);
          expect(dCore8, `muzzle(rl=${inRedline}) 0%->1% core 8-bit |ΔL| over ${sLabel}`).toBeLessThan(0.03);
          expect(dOuterF, `muzzle(rl=${inRedline}) 0%->1% outer float |ΔL| over ${sLabel}`).toBeLessThan(0.03);
          expect(dTipF, `muzzle(rl=${inRedline}) 0%->1% far-tip float |ΔL| over ${sLabel}`).toBeLessThan(0.03);
          // 99% -> 100% fillMuzzleMorphPlume top-tier continuity (float & 8-bit)
          expect(
            Math.abs(t100.coreBySurf[si]!.f - t99.coreBySurf[si]!.f),
            `muzzle(rl=${inRedline}) 99%->100% core float |ΔL| over ${sLabel}`,
          ).toBeLessThan(0.03);
          expect(
            Math.abs(t100.coreBySurf[si]!.q - t99.coreBySurf[si]!.q),
            `muzzle(rl=${inRedline}) 99%->100% core 8-bit |ΔL| over ${sLabel}`,
          ).toBeLessThan(0.03);
          expect(
            Math.abs(t100.outerBySurf[si]!.f - t99.outerBySurf[si]!.f),
            `muzzle(rl=${inRedline}) 99%->100% outer float |ΔL| over ${sLabel}`,
          ).toBeLessThan(0.03);
          expect(
            Math.abs(t100.tipBySurf[si]!.f - t99.tipBySurf[si]!.f),
            `muzzle(rl=${inRedline}) 99%->100% far-tip float |ΔL| over ${sLabel}`,
          ).toBeLessThan(0.03);
        }

        // Full-tier monotonicity on core pixel across combat surfaces (#25282f, #4e5460, warderBg, #bc8025)
        for (let si = 0; si < 4; si += 1) {
          const sLabel = coreSurfaces[si]!.label;
          for (let ti = 1; ti < tierOutputs.length; ti += 1) {
            expect(
              tierOutputs[ti]!.coreBySurf[si]!.f,
              `muzzle(rl=${inRedline}) core float mono ${tierOutputs[ti - 1]!.label}->${tierOutputs[ti]!.label} on ${sLabel}`,
            ).toBeGreaterThanOrEqual(tierOutputs[ti - 1]!.coreBySurf[si]!.f - 1e-12);
            expect(
              tierOutputs[ti]!.coreBySurf[si]!.q,
              `muzzle(rl=${inRedline}) core 8-bit mono ${tierOutputs[ti - 1]!.label}->${tierOutputs[ti]!.label} on ${sLabel}`,
            ).toBeGreaterThanOrEqual(tierOutputs[ti - 1]!.coreBySurf[si]!.q - 1e-12);
          }
        }
      }
    });
  });

  // -------------------------------------------------------------------------
  // 3. [R75-F1 · P1] breachFlashMs 4-edge HUD border
  // -------------------------------------------------------------------------
  describe('3. [R75-F1] breachFlashMs 4-edge HUD frame smooth 0%->1% width/alpha, disjoint inner rim, and light-hit <= 0.45 cap', () => {
    it('eliminates 0%->1% width/alpha jump and [4,6) double-paint overlap on WebGL & Canvas2D while enforcing <= 0.45 light-hit cap and full monotonicity', () => {
      const s = createTestScene(75301);
      const hudBg = unpackHex(0x181a1f);

      for (const peakScale of [0.42, 0.8, 1.0] as const) {
        const tierRows: Array<{
          readonly label: string;
          readonly outerW: number;
          readonly outerAlpha: number;
          readonly innerInset: number;
          readonly innerAlpha: number;
          readonly pxOuterF: number;
          readonly pxInnerF: number;
          readonly pxZone45F: number;
          readonly pxOuter8: number;
          readonly pxInner8: number;
        }> = [];

        for (const tier of FLASH_TIERS_9) {
          s.accessibility = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          s.breachFlashTotalMs = peakScale < 1 ? 190 : 260;
          s.breachFlashMs = s.breachFlashTotalMs;
          s.breachFlashPeakScale = peakScale;

          s.hudGfx.clear();
          s.renderHud();
          expect(s.hudGfx.strokePathCalls).toBe(0);
          expect(s.hudGfx.strokeRectCalls).toBe(0);
          expect(s.hudGfx.fillPathCalls).toBe(0);

          const outerTop = s.hudGfx.rects.find(
            (r) => r.color === 0xf87171 && r.x === 0 && r.y === 0 && r.w === WORLD_WIDTH,
          )!;
          const innerTop = s.hudGfx.rects.find(
            (r) => r.color === 0xfca5a5 && r.y > 0 && r.y < 10 && Math.abs(r.h - 2) < 1e-6,
          )!;
          expect(outerTop, `breach outer top @ pk=${peakScale} ${tier.label}`).toBeDefined();
          expect(innerTop, `breach inner top @ pk=${peakScale} ${tier.label}`).toBeDefined();

          // Strict disjointness: inner frame begins at exact outerW (ZERO double-paint overlap!)
          expect(innerTop.x).toBeCloseTo(outerTop.h, 6);
          expect(innerTop.y).toBeCloseTo(outerTop.h, 6);
          expect(innerTop.w).toBeCloseTo(WORLD_WIDTH - outerTop.h * 2, 6);

          const fi = tier.flashEnabled ? tier.flashIntensity : 0;
          expect(outerTop.h).toBeCloseTo(2.5 + 3.5 * fi, 6);

          // Light-hit peakScale < 1 MUST strictly honor <= 0.45 cap across ALL tiers (0%..100%)
          if (peakScale < 1) {
            expect(outerTop.alpha, `pk=${peakScale} ${tier.label} outerAlpha <= 0.45`).toBeLessThanOrEqual(0.45 + 1e-9);
          }

          // Exact endpoints
          if (fi === 0) {
            expect(outerTop.h).toBeCloseTo(2.5, 6);
            expect(outerTop.alpha).toBeCloseTo(
              peakScale >= 1 ? 0.64 : Math.min(0.45, 0.64 * peakScale),
              6,
            );
            expect(innerTop.alpha).toBeCloseTo(0.52 + 0.04 * peakScale, 6);
          } else if (fi === 1) {
            expect(outerTop.h).toBeCloseTo(6, 6);
            expect(outerTop.alpha).toBeCloseTo(peakScale >= 1 ? 0.92 : Math.min(0.45, 0.92 * peakScale), 6);
            expect(innerTop.alpha).toBeCloseTo(0.56 + 0.14 * peakScale, 6);
          }

          // Sample outer edge (x=270, y=1.0), inner edge (x=270, y=outerW+1.0), and former [4,6) overlap zone (x=270, y=5.0)
          const pOuter = samplePixelComposite(s.hudGfx, 270, 1.0, hudBg);
          const pInner = samplePixelComposite(s.hudGfx, 270, outerTop.h + 1.0, hudBg);
          const pZone45 = samplePixelComposite(s.hudGfx, 270, 5.0, hudBg);

          // Inner rim WCAG >= 3.05:1 vs #181a1f across all tiers & peakScales (float & 8-bit)
          const innerDirectF = blendFloat(unpackHex(0xfca5a5), innerTop.alpha, hudBg);
          const innerDirect8 = blend8Bit(unpackHex(0xfca5a5), innerTop.alpha, hudBg);
          expect(contrastRatio(relLum(innerDirectF), relLum(hudBg))).toBeGreaterThanOrEqual(3.05);
          expect(contrastRatio(relLum(innerDirect8), relLum(hudBg))).toBeGreaterThanOrEqual(3.05);
          if (peakScale >= 1) {
            const outerDirectF = blendFloat(unpackHex(0xf87171), outerTop.alpha, hudBg);
            const outerDirect8 = blend8Bit(unpackHex(0xf87171), outerTop.alpha, hudBg);
            expect(contrastRatio(relLum(outerDirectF), relLum(hudBg))).toBeGreaterThanOrEqual(3.05);
            expect(contrastRatio(relLum(outerDirect8), relLum(hudBg))).toBeGreaterThanOrEqual(3.05);
          }

          tierRows.push({
            label: tier.label,
            outerW: outerTop.h,
            outerAlpha: outerTop.alpha,
            innerInset: innerTop.y,
            innerAlpha: innerTop.alpha,
            pxOuterF: pOuter.lumFloat,
            pxInnerF: pInner.lumFloat,
            pxZone45F: pZone45.lumFloat,
            pxOuter8: pOuter.lum8Bit,
            pxInner8: pInner.lum8Bit,
          });
        }

        // 0% -> 1% smoothness (< 0.005 on outer & inner, zero [4,6) jump!)
        const r0 = tierRows[0]!;
        const r1 = tierRows[1]!;
        expect(Math.abs(r1.pxOuterF - r0.pxOuterF), `breach pk=${peakScale} 0%->1% outer |ΔL|`).toBeLessThan(0.005);
        expect(Math.abs(r1.pxInnerF - r0.pxInnerF), `breach pk=${peakScale} 0%->1% inner |ΔL|`).toBeLessThan(0.005);
        expect(Math.abs(r1.pxZone45F - r0.pxZone45F), `breach pk=${peakScale} 0%->1% [4,6) zone |ΔL|`).toBeLessThan(0.005);

        // Explicit 0% <= 50% <= 100% check (guards peakScale=0.80 against 0% > 50% > 100% inversion)
        const r50 = tierRows.find((r) => r.label === '50%')!;
        const rLast = tierRows[tierRows.length - 1]!;
        expect(r50).toBeDefined();
        expect(rLast.label).toBe('100%');
        expect(r50.outerAlpha).toBeGreaterThanOrEqual(r0.outerAlpha - 1e-12);
        expect(rLast.outerAlpha).toBeGreaterThanOrEqual(r50.outerAlpha - 1e-12);

        // Full monotonicity 0% <= 1% <= ... <= 99% <= 100%
        for (let i = 1; i < tierRows.length; i += 1) {
          expect(tierRows[i]!.outerAlpha).toBeGreaterThanOrEqual(tierRows[i - 1]!.outerAlpha - 1e-12);
          expect(tierRows[i]!.innerAlpha).toBeGreaterThanOrEqual(tierRows[i - 1]!.innerAlpha - 1e-12);
          expect(tierRows[i]!.pxOuterF).toBeGreaterThanOrEqual(tierRows[i - 1]!.pxOuterF - 1e-12);
          expect(tierRows[i]!.pxInnerF).toBeGreaterThanOrEqual(tierRows[i - 1]!.pxInnerF - 1e-12);
          expect(tierRows[i]!.pxOuter8).toBeGreaterThanOrEqual(tierRows[i - 1]!.pxOuter8 - 1e-12);
          expect(tierRows[i]!.pxInner8).toBeGreaterThanOrEqual(tierRows[i - 1]!.pxInner8 - 1e-12);
        }
      }

      // Canvas2D fallback parity: strokeRect outer & inner are strictly disjoint at 100% (outer [0,6), inner [6,8))
      const savedHud = s.hudGfx;
      const c2dHud = new RecordingGraphics();
      (c2dHud as unknown as { fillTriangle?: unknown }).fillTriangle = undefined;
      try {
        s.hudGfx = c2dHud;
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.breachFlashTotalMs = 260;
        s.breachFlashMs = 260;
        s.breachFlashPeakScale = 1.0;
        s.renderHud();
        const outerS = c2dHud.strokeRects.find((r) => r.color === 0xf87171)!;
        const innerS = c2dHud.strokeRects.find((r) => r.color === 0xfca5a5)!;
        expect(outerS).toBeDefined();
        expect(innerS).toBeDefined();
        const outerInnerEdge = outerS.x + outerS.width * 0.5;
        const innerOuterEdge = innerS.x - innerS.width * 0.5;
        expect(innerOuterEdge).toBeCloseTo(outerInnerEdge, 6);
      } finally {
        s.hudGfx = savedHud;
      }
    });
  });

  // -------------------------------------------------------------------------
  // 4. [R75-F4 · P1] blastBands 440px full-road-width thermal band
  // -------------------------------------------------------------------------
  describe('4. [R75-F4] blastBands 440px thermal wall smooth 0%->1% expansion & alpha scaling', () => {
    it('keeps 2.2px 0xfbbf24 @ 0.76 continuous core, smoothly expands dark backing 6.2->14px and fades extra layers by fi so 0%->1% |ΔL| < 0.03 with preserved 0%/100% endpoints & full monotonicity', () => {
      const s = createTestScene(75401);
      const bandW = ROAD_RIGHT - ROAD_LEFT;
      const elapsedMs = 80;
      const lifeMs = 340;
      const moveT = Math.min(1, elapsedMs / lifeMs / 0.65);
      const frontY = DEFENSE_LINE_Y + (TOP_ENGAGE_Y - DEFENSE_LINE_Y) * (1 - Math.pow(1 - moveT, 3));

      const tierSnapshots: Array<{
        readonly label: string;
        readonly fi: number;
        readonly backH: number;
        readonly centerBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
        readonly expandedBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
        readonly tickBySurf: ReadonlyArray<{ readonly label: string; readonly f: number; readonly q: number }>;
      }> = [];

      for (const tier of FLASH_TIERS_9) {
        s.accessibility = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        for (const b of s.blastBands) b.active = false;
        const band = s.blastBands[0]!;
        band.active = true;
        band.leftX = ROAD_LEFT;
        band.rightX = ROAD_RIGHT;
        band.startY = DEFENSE_LINE_Y;
        band.endY = TOP_ENGAGE_Y;
        band.elapsedMs = elapsedMs;
        band.lifeMs = lifeMs;
        band.bright = true;

        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokeRectCalls).toBe(0);
        expect(s.fxGfx.fillPathCalls).toBe(0);

        const fi = tier.flashEnabled ? tier.flashIntensity : 0;
        const wallBack = s.fxGfx.rects.find(
          (r) => r.color === 0x0d1015 && Math.abs(r.w - bandW) < 1e-3,
        )!;
        const coreBase = s.fxGfx.rects.find(
          (r) => r.color === 0xfbbf24 && Math.abs(r.w - bandW) < 1e-3 && Math.abs(r.h - 2.2) < 1e-3,
        )!;
        expect(wallBack, `blastBand wall dark backing @ ${tier.label}`).toBeDefined();
        expect(coreBase, `blastBand 2.2px 0xfbbf24 continuous core @ ${tier.label}`).toBeDefined();
        expect(wallBack.h).toBeCloseTo(6.2 + (14 - 6.2) * fi, 5);
        expect(coreBase.alpha).toBeCloseTo(0.76, 5);

        const whiteFront = s.fxGfx.rects.find(
          (r) => r.color === 0xfff7ed && Math.abs(r.w - bandW) < 1e-3,
        );
        if (fi === 0) {
          expect(whiteFront).toBeUndefined();
          expect(s.fxGfx.rects.some((r) => r.color === 0xff6b1a || r.color === 0xfef08a)).toBe(false);
        } else {
          expect(whiteFront, `blastBand 0xfff7ed overlay @ ${tier.label}`).toBeDefined();
          expect(whiteFront!.alpha).toBeCloseTo(0.92 * fi, 5);
        }

        // Isolate leading heat wall + edge tick rects (exclude behind-front curtain/wake for exact leading wall measurement)
        const wallGfx = new RecordingGraphics();
        for (const r of s.fxGfx.rects) {
          if (r.color === 0xff5a1f || r.color === 0xf97316) continue;
          wallGfx.rects.push(r);
        }

        const centerBySurf = coreSurfaces.map((surf) => {
          const p = samplePixelComposite(wallGfx, 270, frontY, surf.rgb);
          return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
        });
        const expandedBySurf = coreSurfaces.map((surf) => {
          const p = samplePixelComposite(wallGfx, 270, frontY + 2.0, surf.rgb);
          return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
        });
        const tickBySurf = coreSurfaces.map((surf) => {
          const p = samplePixelComposite(wallGfx, ROAD_LEFT + 1.5, frontY + 8.0, surf.rgb);
          return { label: surf.label, f: p.lumFloat, q: p.lum8Bit };
        });

        tierSnapshots.push({
          label: tier.label,
          fi,
          backH: wallBack.h,
          centerBySurf,
          expandedBySurf,
          tickBySurf,
        });
      }

      // 0% -> 1% & 99% -> 100% smoothness strictly < 0.03 on center band, expanded band, and edge ticks across ALL surfaces
      const b0 = tierSnapshots[0]!;
      const b1 = tierSnapshots[1]!;
      const b99 = tierSnapshots[tierSnapshots.length - 2]!;
      const b100 = tierSnapshots[tierSnapshots.length - 1]!;
      expect(b99.label).toBe('99%');
      expect(b100.label).toBe('100%');
      for (let si = 0; si < coreSurfaces.length; si += 1) {
        const sLabel = coreSurfaces[si]!.label;
        expect(
          Math.abs(b1.centerBySurf[si]!.f - b0.centerBySurf[si]!.f),
          `blastBands 0%->1% center float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b1.centerBySurf[si]!.q - b0.centerBySurf[si]!.q),
          `blastBands 0%->1% center 8-bit |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b1.expandedBySurf[si]!.f - b0.expandedBySurf[si]!.f),
          `blastBands 0%->1% expanded(+2px) float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b1.expandedBySurf[si]!.q - b0.expandedBySurf[si]!.q),
          `blastBands 0%->1% expanded(+2px) 8-bit |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b1.tickBySurf[si]!.f - b0.tickBySurf[si]!.f),
          `blastBands 0%->1% edge tick float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b100.centerBySurf[si]!.f - b99.centerBySurf[si]!.f),
          `blastBands 99%->100% center float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b100.centerBySurf[si]!.q - b99.centerBySurf[si]!.q),
          `blastBands 99%->100% center 8-bit |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b100.expandedBySurf[si]!.f - b99.expandedBySurf[si]!.f),
          `blastBands 99%->100% expanded(+2px) float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b100.expandedBySurf[si]!.q - b99.expandedBySurf[si]!.q),
          `blastBands 99%->100% expanded(+2px) 8-bit |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
        expect(
          Math.abs(b100.tickBySurf[si]!.f - b99.tickBySurf[si]!.f),
          `blastBands 99%->100% edge tick float |ΔL| over ${sLabel}`,
        ).toBeLessThan(0.03);
      }

      // Full-tier monotonicity on center band & edge ticks (float & 8-bit) across all 5 surfaces
      for (let si = 0; si < coreSurfaces.length; si += 1) {
        const sLabel = coreSurfaces[si]!.label;
        for (let ti = 1; ti < tierSnapshots.length; ti += 1) {
          expect(
            tierSnapshots[ti]!.centerBySurf[si]!.f,
            `blastBands center float mono ${tierSnapshots[ti - 1]!.label}->${tierSnapshots[ti]!.label} on ${sLabel}`,
          ).toBeGreaterThanOrEqual(tierSnapshots[ti - 1]!.centerBySurf[si]!.f - 1e-12);
          expect(
            tierSnapshots[ti]!.centerBySurf[si]!.q,
            `blastBands center 8-bit mono ${tierSnapshots[ti - 1]!.label}->${tierSnapshots[ti]!.label} on ${sLabel}`,
          ).toBeGreaterThanOrEqual(tierSnapshots[ti - 1]!.centerBySurf[si]!.q - 1e-12);
          expect(
            tierSnapshots[ti]!.tickBySurf[si]!.f,
            `blastBands tick float mono ${tierSnapshots[ti - 1]!.label}->${tierSnapshots[ti]!.label} on ${sLabel}`,
          ).toBeGreaterThanOrEqual(tierSnapshots[ti - 1]!.tickBySurf[si]!.f - 1e-12);
          expect(
            tierSnapshots[ti]!.tickBySurf[si]!.q,
            `blastBands tick 8-bit mono ${tierSnapshots[ti - 1]!.label}->${tierSnapshots[ti]!.label} on ${sLabel}`,
          ).toBeGreaterThanOrEqual(tierSnapshots[ti - 1]!.tickBySurf[si]!.q - 1e-12);
        }
      }
    });
  });
});
