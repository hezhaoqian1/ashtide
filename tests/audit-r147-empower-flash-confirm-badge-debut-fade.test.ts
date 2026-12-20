import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
} from '../src/render/config.ts';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
  ASHLING_DEBUT_TEXT_DUCK_ATTENUATION,
  type AshlingDebutBannerController,
  type AshlingDebutBannerViewState,
} from '../src/render/ashlingDebut.ts';
import {
  FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX,
  FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX,
  FIELD_REPAIR_EMPOWER_DARK_BACK_HEX,
  FIELD_REPAIR_EMPOWER_PULSE_HZ,
  TURRET_VISUALS_ASPHALT_HEX,
  drawFieldRepairEmpowerCue,
  drawTurretFieldRepairEmpowerCue,
  type FieldRepairEmpowerCardModsLike,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';
import {
  ONBOARDING_BANNER_RECT,
  ONBOARDING_TOUCH_COLORS,
  drawOnboardingCue,
  getOnboardingBannerRect,
  getOnboardingStepBadgeRect,
} from '../src/game/onboardingTouchRenderer.ts';
import type { OnboardingViewState } from '../src/game/onboardingFlow.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  TURRET_X,
  TURRET_Y,
  type SimState,
} from '../src/sim/index.ts';

interface RecordedRect {
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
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
    public width = 132;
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
    public setPadding(): this { return this; }
    public setFixedSize(): this { return this; }
    public setStroke(): this { return this; }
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

  class SpyGraphics {
    public color = 0;
    public alpha = 1;
    public nanCount = 0;
    public negZeroCount = 0;
    public strokePathCalls = 0;
    public rects: RecordedRect[] = [];
    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.rects.length = 0;
      this.nanCount = 0;
      this.negZeroCount = 0;
      this.strokePathCalls = 0;
      return this;
    }
    private checkNums(...nums: number[]): void {
      for (let i = 0; i < nums.length; i += 1) {
        const v = nums[i]!;
        if (!Number.isFinite(v)) {
          this.nanCount += 1;
        }
        if (Object.is(v, -0)) {
          this.negZeroCount += 1;
        }
      }
    }
    public fillStyle(color: number, alpha = 1): this {
      this.checkNums(color, alpha);
      this.color = color;
      this.alpha = alpha;
      return this;
    }
    public lineStyle(width: number, color: number, alpha = 1): this {
      this.checkNums(width, color, alpha);
      return this;
    }
    public fillRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h, this.alpha);
      this.rects.push({ color: this.color, alpha: this.alpha, x, y, w, h });
      return this;
    }
    public strokeRect(x: number, y: number, w: number, h: number): this {
      this.checkNums(x, y, w, h);
      return this;
    }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public fillTriangle(): this { return this; }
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
    public fillPath(): this { return this; }
    public generateTexture(): this { return this; }
    public destroy(): void {}
  }

  class MockSceneBase {
    public readonly events = new Emitter();
    public readonly keysByCode = new Map<number, StubKey>();
    public readonly canvasListeners = new Map<string, Set<Listener>>();
    public readonly time = { now: 1000 };
    public readonly game = {
      canvas: {
        addEventListener: (type: string, fn: Listener) => {
          let set = this.canvasListeners.get(type);
          if (!set) {
            set = new Set();
            this.canvasListeners.set(type, set);
          }
          set.add(fn);
        },
        removeEventListener: (type: string, fn: Listener) => {
          this.canvasListeners.get(type)?.delete(fn);
        },
      },
    };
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
      graphics: () => new SpyGraphics(),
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

import { AshtideScene } from '../src/game/AshtideScene.ts';

interface SpyGfxInst extends GraphicsLike {
  nanCount: number;
  negZeroCount: number;
  strokePathCalls: number;
  rects: RecordedRect[];
  clear(): SpyGfxInst;
}

interface TextProbe {
  text: string;
  alpha: number;
  visible: boolean;
  width: number;
  style: Record<string, unknown>;
}

interface SceneProbe {
  events: { emit(ev: string): void };
  sim: SimState;
  accessibility: AccessibilitySettings;
  prefersReducedMotion: boolean;
  armoryOpen: boolean;
  bannerTimerMs: number;
  visualTimeMs: number;
  debutBannerBackdropDuck: number;
  worldGfx: SpyGfxInst;
  fxGfx: SpyGfxInst;
  hudGfx: SpyGfxInst;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingDebutTitleLabel: TextProbe;
  ashlingDebutCueLabel: TextProbe;
  onboardingStepTagLabel: TextProbe;
  onboardingConfirmLabel: TextProbe;
  onboardingFlow: {
    isDisabled(): boolean;
    getViewState(input: unknown, out?: OnboardingViewState): OnboardingViewState;
  };
  drawTurret(
    g: SpyGfxInst,
    fx: SpyGfxInst,
    renderAngle: number,
    renderRecoil: number,
    expansionThrottledInv?: number,
    hasPriorWorldFxOverlay?: boolean,
    deferOverheatRecoveryFx?: boolean,
  ): boolean;
  renderOnboardingHud(g: SpyGfxInst, hudFastPath?: boolean): void;
  drawAshlingDebutBanner(g: SpyGfxInst): void;
}

const WORLD_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: ROAD_LEFT,
  maxX: ROAD_RIGHT,
  minY: 66,
  maxY: 906,
});

const mountedScenes: SceneProbe[] = [];

function mountScene(): { scene: AshtideScene; s: SceneProbe } {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
  s.prefersReducedMotion = false;
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  mountedScenes.push(s);
  return { scene, s };
}

afterEach(() => {
  while (mountedScenes.length > 0) {
    mountedScenes.pop()!.events.emit('shutdown');
  }
  vi.restoreAllMocks();
});

function createDirectSpyGfx(): SpyGfxInst {
  const rects: RecordedRect[] = [];
  let color = 0;
  let alpha = 1;
  const checkNums = (...nums: number[]): void => {
    for (let i = 0; i < nums.length; i += 1) {
      const v = nums[i]!;
      if (!Number.isFinite(v)) gfx.nanCount += 1;
      if (Object.is(v, -0)) gfx.negZeroCount += 1;
    }
  };
  const gfx: SpyGfxInst = {
    nanCount: 0,
    negZeroCount: 0,
    strokePathCalls: 0,
    rects,
    clear() {
      rects.length = 0;
      gfx.nanCount = 0;
      gfx.negZeroCount = 0;
      gfx.strokePathCalls = 0;
      return gfx;
    },
    fillStyle(c: number, a = 1) {
      checkNums(c, a);
      color = c;
      alpha = a;
      return gfx;
    },
    lineStyle(w: number, c: number, a = 1) {
      checkNums(w, c, a);
      return gfx;
    },
    fillRect(x: number, y: number, w: number, h: number) {
      checkNums(x, y, w, h, alpha);
      rects.push({ color, alpha, x, y, w, h });
      return gfx;
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      checkNums(x0, y0, x1, y1, x2, y2, alpha);
      return gfx;
    },
    beginPath() { return gfx; },
    moveTo() { return gfx; },
    lineTo() { return gfx; },
    strokePath() {
      gfx.strokePathCalls += 1;
      return gfx;
    },
  };
  return gfx;
}

type Rgb = readonly [number, number, number];

function parseHexColor(color: number | string): Rgb {
  const hex =
    typeof color === 'number'
      ? color >>> 0
      : Number.parseInt(color.replace(/^#/, ''), 16) >>> 0;
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendOver(fg: Rgb, alpha: number, bg: Rgb): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminance(rgb: Rgb): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatio(a: Rgb, b: Rgb): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function expectedFadeCurve(alpha: number): number {
  const c = Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 0;
  return c <= 0 ? 0 : c >= 1 ? 1 : Math.min(1, Math.max(c, Math.sqrt(c) * 1.12));
}

// ---------------------------------------------------------------------------
// R147-1 [P1] · Axis 2: #14 Armed State 2 Flash-OFF & Peak Monotonicity
// ---------------------------------------------------------------------------

describe('[R147-1 · P1] #14 Armed State 2 Tactical Pod Flash-OFF Freeze & Monotonic Scaling', () => {
  const peakTimeMs = 1000 / (4 * FIELD_REPAIR_EMPOWER_PULSE_HZ); // sin = +1 (~166.667ms)
  const troughTimeMs = (3 * 1000) / (4 * FIELD_REPAIR_EMPOWER_PULSE_HZ); // sin = -1 (500ms)
  const sampleTimesMs = [0, 40, 83.333, peakTimeMs, 250, 333.333, 416.667, troughTimeMs, 666.667, 833.333] as const;

  it('freezes State 2 at strictly 0 Hz under flashIntensity=0 and non-finite inputs, matches reducedMotion bit-identically, preserves default=1 parity, and scales peaks monotonically across 0%..100%', () => {
    const gReduced = createDirectSpyGfx();
    const reducedCode = drawFieldRepairEmpowerCue(
      gReduced,
      TURRET_X,
      TURRET_Y,
      2.0,
      0,
      true,
      0,
      0,
      4,
      peakTimeMs,
      true,
      WORLD_CLIP_BOUNDS,
      1,
    );
    expect(reducedCode).toBe(2);
    expect(gReduced.nanCount).toBe(0);
    expect(gReduced.strokePathCalls).toBe(0);

    // 1. Flash-OFF (flashIntensity = 0): strictly 0 Hz across full 1.5 Hz cycle & bit-identical to reducedMotion
    for (const tMs of sampleTimesMs) {
      const gOff = createDirectSpyGfx();
      const code = drawFieldRepairEmpowerCue(
        gOff,
        TURRET_X,
        TURRET_Y,
        2.0,
        0,
        true,
        0,
        0,
        4,
        tMs,
        false,
        WORLD_CLIP_BOUNDS,
        0,
      );
      expect(code).toBe(2);
      expect(gOff.nanCount).toBe(0);
      expect(gOff.strokePathCalls).toBe(0);
      expect(gOff.rects, `t=${tMs}: flashIntensity=0 must be bit-identical to reducedMotion=true`).toEqual(
        gReduced.rects,
      );
      const cyanRects = gOff.rects.filter((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX);
      const goldRects = gOff.rects.filter((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX);
      expect(cyanRects.length).toBeGreaterThan(0);
      expect(goldRects.length).toBeGreaterThan(0);
      for (const r of cyanRects) {
        expect(r.alpha, `t=${tMs}: cyan static 0.92`).toBeCloseTo(0.92, 6);
      }
      for (const r of goldRects) {
        expect(r.alpha, `t=${tMs}: gold static 0.93`).toBeCloseTo(0.93, 6);
      }
    }

    // 2. Fail-closed sanitization: NaN, ±Infinity, negatives, and -0 all collapse strictly to 0 Hz static
    for (const badFi of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.5, -100, -0]) {
      const gBad = createDirectSpyGfx();
      const code = drawFieldRepairEmpowerCue(
        gBad,
        TURRET_X,
        TURRET_Y,
        2.0,
        0,
        true,
        0,
        0,
        4,
        peakTimeMs,
        false,
        WORLD_CLIP_BOUNDS,
        badFi,
      );
      expect(code).toBe(2);
      expect(gBad.nanCount).toBe(0);
      expect(gBad.negZeroCount).toBe(0);
      expect(gBad.rects, `bad flashIntensity=${String(badFi)} must fail closed to 0 Hz static`).toEqual(
        gReduced.rects,
      );
    }

    // 3. Omitted 13th arg (legacy 12-arg callers) and >1 clamp match flashIntensity=1 bit-identically
    for (const tMs of [0, peakTimeMs, troughTimeMs] as const) {
      const gOmitted = createDirectSpyGfx();
      drawFieldRepairEmpowerCue(
        gOmitted, TURRET_X, TURRET_Y, 2.0, 0, true, 0, 0, 4, tMs, false, WORLD_CLIP_BOUNDS,
      );
      const gOne = createDirectSpyGfx();
      drawFieldRepairEmpowerCue(
        gOne, TURRET_X, TURRET_Y, 2.0, 0, true, 0, 0, 4, tMs, false, WORLD_CLIP_BOUNDS, 1,
      );
      const gOver = createDirectSpyGfx();
      drawFieldRepairEmpowerCue(
        gOver, TURRET_X, TURRET_Y, 2.0, 0, true, 0, 0, 4, tMs, false, WORLD_CLIP_BOUNDS, 2.5,
      );
      expect(gOmitted.rects).toEqual(gOne.rects);
      expect(gOver.rects).toEqual(gOne.rects);
    }

    // 4. Strict peak monotonicity across 0%, 25%, 50%, 75%, 100% + WCAG 1.4.11 >= 3.0:1 over backing
    const intensities = [0, 0.25, 0.5, 0.75, 1.0] as const;
    const asphaltRgb = parseHexColor(TURRET_VISUALS_ASPHALT_HEX);
    const slateRgb = parseHexColor(0x475569);
    const backRgb = parseHexColor(FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
    const cyanRgb = parseHexColor(FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX);
    const goldRgb = parseHexColor(FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX);

    let prevCyanAlpha = -1;
    let prevGoldAlpha = -1;
    let prevCyanLum = -1;
    let prevGoldLum = -1;

    for (const fi of intensities) {
      const gPeak = createDirectSpyGfx();
      const code = drawFieldRepairEmpowerCue(
        gPeak, TURRET_X, TURRET_Y, 2.0, 0, true, 0, 0, 4, peakTimeMs, false, WORLD_CLIP_BOUNDS, fi,
      );
      expect(code).toBe(2);
      const backRect = gPeak.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_DARK_BACK_HEX);
      const cyanRect = gPeak.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX);
      const goldRect = gPeak.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX);
      expect(backRect).toBeDefined();
      expect(cyanRect).toBeDefined();
      expect(goldRect).toBeDefined();

      expect(cyanRect!.alpha, `fi=${fi}: peak cyan alpha`).toBeCloseTo(0.92 + 0.08 * fi, 6);
      expect(goldRect!.alpha, `fi=${fi}: peak gold alpha`).toBeCloseTo(0.93 + 0.07 * fi, 6);
      expect(cyanRect!.alpha).toBeGreaterThan(prevCyanAlpha);
      expect(goldRect!.alpha).toBeGreaterThan(prevGoldAlpha);

      for (const bg of [asphaltRgb, slateRgb] as const) {
        const compBack = blendOver(backRgb, backRect!.alpha, bg);
        const compCyan = blendOver(cyanRgb, cyanRect!.alpha, compBack);
        const compGold = blendOver(goldRgb, goldRect!.alpha, compBack);
        expect(contrastRatio(compCyan, compBack)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio(compGold, compBack)).toBeGreaterThanOrEqual(3.0);
      }

      const compAsphaltBack = blendOver(backRgb, backRect!.alpha, asphaltRgb);
      const cyanLum = relativeLuminance(blendOver(cyanRgb, cyanRect!.alpha, compAsphaltBack));
      const goldLum = relativeLuminance(blendOver(goldRgb, goldRect!.alpha, compAsphaltBack));
      expect(cyanLum).toBeGreaterThan(prevCyanLum);
      expect(goldLum).toBeGreaterThan(prevGoldLum);

      prevCyanAlpha = cyanRect!.alpha;
      prevGoldAlpha = goldRect!.alpha;
      prevCyanLum = cyanLum;
      prevGoldLum = goldLum;
    }

    // 5. Adapter drawTurretFieldRepairEmpowerCue forwards flashIntensity cleanly
    const armedMods: FieldRepairEmpowerCardModsLike = {
      fieldRepairPostHoldEmpowerSec: 2.0,
      fieldRepairCurrentHoldRepairedHp: 0,
      fieldRepairRepairedDuringCurrentHold: true,
      fieldRepairPostHoldEmpowerTicksLeft: 0,
      fieldRepairPostHoldVolleysLeft: 0,
      fieldRepairPostHoldMaxVolleys: 4,
    };
    const gAdapterOff = createDirectSpyGfx();
    expect(
      drawTurretFieldRepairEmpowerCue(gAdapterOff, TURRET_X, TURRET_Y, armedMods, peakTimeMs, false, WORLD_CLIP_BOUNDS, 0),
    ).toBe(2);
    expect(gAdapterOff.rects).toEqual(gReduced.rects);

    const gAdapterHalf = createDirectSpyGfx();
    expect(
      drawTurretFieldRepairEmpowerCue(gAdapterHalf, TURRET_X, TURRET_Y, armedMods, peakTimeMs, false, WORLD_CLIP_BOUNDS, 0.5),
    ).toBe(2);
    expect(
      gAdapterHalf.rects.find((r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX)!.alpha,
    ).toBeCloseTo(0.96, 6);
  });

  it('AshtideScene.drawTurret passes turretFi into drawTurretFieldRepairEmpowerCue so Flash-OFF stops State 2 breathing at 0 Hz', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';
    s.sim.turret.overheated = false;
    const mods = s.sim.cardMods as unknown as Record<string, unknown>;
    mods.fieldRepairPostHoldEmpowerSec = 2.0;
    mods.fieldRepairCurrentHoldRepairedHp = 0;
    mods.fieldRepairRepairedDuringCurrentHold = true;
    mods.fieldRepairPostHoldEmpowerTicksLeft = 0;
    mods.fieldRepairPostHoldVolleysLeft = 0;
    mods.fieldRepairPostHoldMaxVolleys = 4;

    const sampleEmpowerPod = (
      flashEnabled: boolean,
      flashIntensity: number,
      reducedMotion: boolean,
      timeMs: number,
    ): { cyanAlpha: number; goldAlpha: number } => {
      s.accessibility = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled,
        flashIntensity,
        reducedMotion,
      };
      s.prefersReducedMotion = false;
      s.visualTimeMs = timeMs;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.nanCount).toBe(0);
      expect(s.worldGfx.strokePathCalls).toBe(0);

      // Isolate lower-shoulder #14 tactical pod rects (y >= turret.y + 16)
      const podMinY = s.sim.turret.y + 15.5;
      const cyan = s.worldGfx.rects.find(
        (r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_CYAN_HEX && r.y >= podMinY,
      );
      const gold = s.worldGfx.rects.find(
        (r) => r.color === FIELD_REPAIR_EMPOWER_ARMED_GOLD_HEX && r.y >= podMinY,
      );
      expect(cyan, 'armed pod cyan rect must render').toBeDefined();
      expect(gold, 'armed pod gold rect must render').toBeDefined();
      return { cyanAlpha: cyan!.alpha, goldAlpha: gold!.alpha };
    };

    // Flash-OFF (flashEnabled = false, even when flashIntensity = 1): strictly 0 Hz static across peak & trough
    const offPeak = sampleEmpowerPod(false, 1, false, peakTimeMs);
    const offTrough = sampleEmpowerPod(false, 1, false, troughTimeMs);
    expect(offPeak.cyanAlpha).toBeCloseTo(0.92, 6);
    expect(offTrough.cyanAlpha).toBeCloseTo(0.92, 6);
    expect(offPeak.goldAlpha).toBeCloseTo(0.93, 6);
    expect(offTrough.goldAlpha).toBeCloseTo(0.93, 6);

    // Flash-ON with intensity = 0: strictly 0 Hz static
    const zeroPeak = sampleEmpowerPod(true, 0, false, peakTimeMs);
    const zeroTrough = sampleEmpowerPod(true, 0, false, troughTimeMs);
    expect(zeroPeak.cyanAlpha).toBeCloseTo(0.92, 6);
    expect(zeroTrough.cyanAlpha).toBeCloseTo(0.92, 6);

    // Flash-ON 50% vs 100%: strictly monotonic peaks & full swing at 100%
    const halfPeak = sampleEmpowerPod(true, 0.5, false, peakTimeMs);
    const fullPeak = sampleEmpowerPod(true, 1.0, false, peakTimeMs);
    const fullTrough = sampleEmpowerPod(true, 1.0, false, troughTimeMs);
    expect(halfPeak.cyanAlpha).toBeCloseTo(0.96, 6);
    expect(halfPeak.goldAlpha).toBeCloseTo(0.965, 6);
    expect(fullPeak.cyanAlpha).toBeCloseTo(1.0, 6);
    expect(fullPeak.goldAlpha).toBeCloseTo(1.0, 6);
    expect(fullTrough.cyanAlpha).toBeCloseTo(0.84, 6);
    expect(fullTrough.goldAlpha).toBeCloseTo(0.86, 6);
    expect(offPeak.cyanAlpha).toBeLessThan(halfPeak.cyanAlpha);
    expect(halfPeak.cyanAlpha).toBeLessThan(fullPeak.cyanAlpha);

    // reducedMotion = true overrides Flash-ON 100% -> strictly 0 Hz static
    const rmPeak = sampleEmpowerPod(true, 1.0, true, peakTimeMs);
    const rmTrough = sampleEmpowerPod(true, 1.0, true, troughTimeMs);
    expect(rmPeak.cyanAlpha).toBeCloseTo(0.92, 6);
    expect(rmTrough.cyanAlpha).toBeCloseTo(0.92, 6);
    expect(rmPeak.goldAlpha).toBeCloseTo(0.93, 6);
    expect(rmTrough.goldAlpha).toBeCloseTo(0.93, 6);
  });
});

// ---------------------------------------------------------------------------
// R147-2 [P2] · Axis 5: Onboarding Confirm Left "完成" Green Badge Contrast
// ---------------------------------------------------------------------------

describe('[R147-2 · P2] Onboarding Confirm Bar Left "完成" Green Badge Fade-Out WCAG 1.4.3 & 1.4.11 Contrast', () => {
  const makeConfirmView = (confirmAlpha: number): OnboardingViewState => ({
    active: false,
    step: 'done',
    stepTag: '完成',
    promptText: '',
    confirmText: '✓ 上手完成',
    confirmAlpha,
    bannerVisible: false,
    cueTarget: 'none',
    aimGuideOffset: 0,
    pulseAlpha: 0,
  });

  it('applies soft-fade badgeOpacity curve solely to left pill fill while keeping outer bannerPlate at 0.95*ca, steady=0.96, and >= 4.5:1 / >= 3.0:1 at ca=0.58', () => {
    const c = ONBOARDING_TOUCH_COLORS;
    const sampleAlphas = [0.25, 0.476, 0.5, 0.58, 0.8, 1.0] as const;
    const backgrounds: ReadonlyArray<readonly [string, Rgb]> = [
      ['asphalt-dark', parseHexColor(0x1b1e23)],
      ['asphalt-mid', parseHexColor(TURRET_VISUALS_ASPHALT_HEX)],
      ['slate', parseHexColor(0x475569)],
    ];

    for (const [bossBarActive, bossLawBadgeActive] of [
      [false, false],
      [true, false],
      [true, true],
    ] as const) {
      const banner = getOnboardingBannerRect(bossBarActive, bossLawBadgeActive);
      const badge = getOnboardingStepBadgeRect(bossBarActive, bossLawBadgeActive);
      let prevBadgeAlpha = -1;

      for (const ca of sampleAlphas) {
        const g = createDirectSpyGfx();
        drawOnboardingCue(g, {
          view: makeConfirmView(ca),
          bossBarActive,
          bossLawBadgeActive,
          flashEnabled: false,
          flashIntensity: 0,
        });
        expect(g.nanCount).toBe(0);
        expect(g.negZeroCount).toBe(0);
        expect(g.strokePathCalls).toBe(0);

        const bannerPlate = g.rects.find(
          (r) => r.color === c.bannerFill && r.x === banner.x && r.y === banner.y && r.w === banner.w && r.h === banner.h,
        );
        const badgePill = g.rects.find(
          (r) => r.color === c.confirmBadgeFill && r.x === badge.x && r.y === badge.y && r.w === badge.w && r.h === badge.h,
        );
        expect(bannerPlate, `ca=${ca}: outer banner plate`).toBeDefined();
        expect(badgePill, `ca=${ca}: left confirm badge pill`).toBeDefined();

        // Outer plate MUST stay raw 0.95 * ca (zero regression vs audit-r145)
        expect(bannerPlate!.alpha, `ca=${ca}: banner plate stays 0.95*ca`).toBeCloseTo(0.95 * ca, 6);

        // Badge pill uses soft-fade curve matching #126 label alpha
        const expectedBadgeOpacity = expectedFadeCurve(ca);
        expect(badgePill!.alpha, `ca=${ca}: badge pill alpha`).toBeCloseTo(0.96 * expectedBadgeOpacity, 6);
        expect(badgePill!.alpha, `ca=${ca}: monotonic badge alpha`).toBeGreaterThanOrEqual(prevBadgeAlpha);
        prevBadgeAlpha = badgePill!.alpha;

        if (ca === 1.0) {
          expect(badgePill!.alpha).toBeCloseTo(0.96, 8);
        }

        if (ca === 0.58) {
          const textAlpha = expectedFadeCurve(ca);
          for (const [bgName, bgRgb] of backgrounds) {
            const compBanner = blendOver(parseHexColor(c.bannerFill), bannerPlate!.alpha, bgRgb);
            const compBadge = blendOver(parseHexColor(c.confirmBadgeFill), badgePill!.alpha, compBanner);
            // WCAG 1.4.11 non-text UI contrast: green badge vs banner plate >= 3.0:1
            const badgeUiCr = contrastRatio(compBadge, compBanner);
            expect(badgeUiCr, `ca=0.58 ${bgName}: badge UI WCAG >= 3.0:1`).toBeGreaterThanOrEqual(3.0);

            // WCAG 1.4.3 text contrast: "#0b0e14" ("完成") over composited green badge >= 4.5:1
            const compText = blendOver(parseHexColor(c.confirmBadgeText), textAlpha, compBadge);
            const textCr = contrastRatio(compText, compBadge);
            expect(textCr, `ca=0.58 ${bgName}: "完成" text WCAG >= 4.5:1`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }

    // Active step banner (bannerVisible = true) strictly preserves 0.96 step badge alpha
    const gStep = createDirectSpyGfx();
    drawOnboardingCue(gStep, {
      view: {
        active: true,
        step: 'aim',
        stepTag: '1/3',
        promptText: '拖动瞄准并开火',
        confirmText: '',
        confirmAlpha: 0,
        bannerVisible: true,
        cueTarget: 'road_aim',
        aimGuideOffset: 0,
        pulseAlpha: 0.5,
      },
      bossBarActive: false,
      flashEnabled: false,
      flashIntensity: 0,
    });
    const stepBadge = getOnboardingStepBadgeRect(false, false);
    const stepBadgeRect = gStep.rects.find(
      (r) =>
        r.color === c.stepBadgeFill &&
        r.x === stepBadge.x &&
        r.y === stepBadge.y &&
        r.w === stepBadge.w &&
        r.h === stepBadge.h,
    );
    expect(stepBadgeRect).toBeDefined();
    expect(stepBadgeRect!.alpha).toBeCloseTo(0.96, 8);
  });

  it('AshtideScene.renderOnboardingHud keeps "完成" label + green badge pill >= 4.5:1 during confirm fade-out at ca=0.58', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';

    let mockedConfirmAlpha = 0.58;
    vi.spyOn(s.onboardingFlow, 'isDisabled').mockReturnValue(false);
    vi.spyOn(s.onboardingFlow, 'getViewState').mockImplementation((_in, out) => {
      const target = out ?? makeConfirmView(mockedConfirmAlpha);
      Object.assign(target, makeConfirmView(mockedConfirmAlpha));
      return target;
    });

    const badge = getOnboardingStepBadgeRect(false, false);
    const c = ONBOARDING_TOUCH_COLORS;

    for (const ca of [0.58, 1.0] as const) {
      mockedConfirmAlpha = ca;
      s.hudGfx.clear();
      s.renderOnboardingHud(s.hudGfx, true);

      const bannerPlate = s.hudGfx.rects.find(
        (r) =>
          r.color === c.bannerFill &&
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.w === ONBOARDING_BANNER_RECT.w &&
          r.h === ONBOARDING_BANNER_RECT.h,
      );
      const badgePill = s.hudGfx.rects.find(
        (r) =>
          r.color === c.confirmBadgeFill &&
          r.x === badge.x &&
          r.y === badge.y &&
          r.w === badge.w &&
          r.h === badge.h,
      );
      expect(bannerPlate).toBeDefined();
      expect(badgePill).toBeDefined();
      expect(s.onboardingStepTagLabel.visible).toBe(true);
      expect(s.onboardingStepTagLabel.text).toBe('完成');
      expect(bannerPlate!.alpha).toBeCloseTo(0.95 * ca, 6);
      expect(badgePill!.alpha).toBeCloseTo(0.96 * expectedFadeCurve(ca), 6);
      expect(s.onboardingStepTagLabel.alpha).toBeCloseTo(expectedFadeCurve(ca), 6);

      const textFg = parseHexColor(String(s.onboardingStepTagLabel.style.color ?? '#0b0e14'));
      for (const bgHex of [0x1b1e23, TURRET_VISUALS_ASPHALT_HEX, 0x475569] as const) {
        const compBanner = blendOver(parseHexColor(c.bannerFill), bannerPlate!.alpha, parseHexColor(bgHex));
        const compBadge = blendOver(parseHexColor(c.confirmBadgeFill), badgePill!.alpha, compBanner);
        const compText = blendOver(textFg, s.onboardingStepTagLabel.alpha, compBadge);
        expect(contrastRatio(compText, compBadge), `ca=${ca} bg=0x${bgHex.toString(16)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// R147-3 [P2] · Axis 5: New Ashling Debut Banner Fade-In/Out WCAG 1.4.3 Floor
// ---------------------------------------------------------------------------

describe('[R147-3 · P2] Ashling Debut Banner Combat Fade-In/Out WCAG 1.4.3 Contrast Floor', () => {
  it('applies resolveFadeLabelAlpha * (1 - 0.08 * duck) to title & cue labels, preserves va=1.0 parity (1.0 / 0.92), and guarantees >= 4.5:1 at va=0.50..0.58 under duck=0 & duck=1', () => {
    const { s } = mountScene();
    s.sim.phase = 'combat';

    expect(s.ashlingDebutBanner.onTideEntered(6, false, false)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS);
    const baseView: AshlingDebutBannerViewState = { ...s.ashlingDebutBanner.getViewState() };
    let activeView: AshlingDebutBannerViewState = { ...baseView };
    vi.spyOn(s.ashlingDebutBanner, 'getViewState').mockImplementation(() => activeView);

    // va <= 0.01 hides both labels cleanly
    for (const hiddenVa of [0, 0.01]) {
      activeView = { ...baseView, alpha: hiddenVa };
      s.debutBannerBackdropDuck = 0;
      s.hudGfx.clear();
      s.drawAshlingDebutBanner(s.hudGfx);
      expect(s.ashlingDebutTitleLabel.visible, `va=${hiddenVa}: title hidden`).toBe(false);
      expect(s.ashlingDebutCueLabel.visible, `va=${hiddenVa}: cue hidden`).toBe(false);
    }

    const sampleAlphas = [0.02, 0.25, 0.5, 0.58, 0.8, 1.0] as const;
    const backgrounds: ReadonlyArray<readonly [string, Rgb]> = [
      ['asphalt-dark', parseHexColor(0x1b1e23)],
      ['asphalt-mid', parseHexColor(TURRET_VISUALS_ASPHALT_HEX)],
      ['slate', parseHexColor(0x475569)],
    ];
    const titleFg = parseHexColor(String(s.ashlingDebutTitleLabel.style.color ?? '#f8fafc'));
    const cueFg = parseHexColor(String(s.ashlingDebutCueLabel.style.color ?? '#e2e8f0'));
    const backdropRgb = parseHexColor(ASHLING_DEBUT_BACKDROP_HEX);

    for (const [duck, reducedMotion] of [
      [0, false],
      [1, false],
      [1, true],
    ] as const) {
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0, reducedMotion };
      s.debutBannerBackdropDuck = duck;
      let prevLabelAlpha = -1;

      for (const va of sampleAlphas) {
        activeView = { ...baseView, alpha: va, slideOffsetY: 0 };
        s.hudGfx.clear();
        s.drawAshlingDebutBanner(s.hudGfx);

        expect(s.hudGfx.nanCount).toBe(0);
        expect(s.hudGfx.strokePathCalls).toBe(0);
        expect(s.ashlingDebutTitleLabel.visible).toBe(true);
        expect(s.ashlingDebutCueLabel.visible).toBe(true);

        const expectedAlpha =
          expectedFadeCurve(va) * (1 - ASHLING_DEBUT_TEXT_DUCK_ATTENUATION * duck);
        expect(
          s.ashlingDebutTitleLabel.alpha,
          `duck=${duck} rm=${reducedMotion} va=${va}: title alpha`,
        ).toBeCloseTo(expectedAlpha, 6);
        expect(
          s.ashlingDebutCueLabel.alpha,
          `duck=${duck} rm=${reducedMotion} va=${va}: cue alpha`,
        ).toBeCloseTo(expectedAlpha, 6);
        expect(s.ashlingDebutTitleLabel.alpha).toBeGreaterThanOrEqual(prevLabelAlpha);
        prevLabelAlpha = s.ashlingDebutTitleLabel.alpha;

        // Exact va=1.0 steady-state parity with existing lock tests (duck=0 -> 1.0, duck=1 -> 0.92)
        if (va === 1.0) {
          expect(s.ashlingDebutTitleLabel.alpha).toBeCloseTo(duck === 0 ? 1.0 : 0.92, 6);
          expect(s.ashlingDebutCueLabel.alpha).toBeCloseTo(duck === 0 ? 1.0 : 0.92, 6);
        }

        // Backdrop plate strictly keeps its original alpha formula
        const outerBackdrop = s.hudGfx.rects.find(
          (r) =>
            r.color === ASHLING_DEBUT_BACKDROP_HEX &&
            r.h === ASHLING_DEBUT_PLATE_HEIGHT &&
            r.w >= 400,
        );
        expect(outerBackdrop, `duck=${duck} va=${va}: outer backdrop`).toBeDefined();
        const expectedBackdropScale =
          duck === 0
            ? 1
            : reducedMotion
              ? ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE
              : ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE;
        expect(outerBackdrop!.alpha).toBeCloseTo(0.9 * va * expectedBackdropScale, 6);

        // WCAG 1.4.3 >= 4.5:1 across all road surfaces at va = 0.50 & va = 0.58 (including duck = 1)
        if (va === 0.5 || va === 0.58) {
          const localizedStrips = s.hudGfx.rects.filter(
            (r) => r.color === ASHLING_DEBUT_BACKDROP_HEX && r.h < ASHLING_DEBUT_PLATE_HEIGHT,
          );
          const stripAlpha = duck > 0 && localizedStrips.length > 0 ? localizedStrips[0]!.alpha : 0;
          const combinedBackdropAlpha = 1 - (1 - outerBackdrop!.alpha) * (1 - stripAlpha);

          for (const [bgName, bgRgb] of backgrounds) {
            const compBg = blendOver(backdropRgb, combinedBackdropAlpha, bgRgb);
            const compTitle = blendOver(titleFg, s.ashlingDebutTitleLabel.alpha, compBg);
            const compCue = blendOver(cueFg, s.ashlingDebutCueLabel.alpha, compBg);
            const titleCr = contrastRatio(compTitle, compBg);
            const cueCr = contrastRatio(compCue, compBg);
            expect(
              titleCr,
              `duck=${duck} rm=${reducedMotion} va=${va} ${bgName}: title WCAG >= 4.5:1`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              cueCr,
              `duck=${duck} rm=${reducedMotion} va=${va} ${bgName}: cue WCAG >= 4.5:1`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});
