import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASHLING_DEBUT_BACKDROP_HEX,
  ASHLING_DEBUT_CLEAR_Y,
  ASHLING_DEBUT_FADE_IN_MS,
  ASHLING_DEBUT_HOLD_MS,
  ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
  ASHLING_DEBUT_OVERLAP_HOLD_MS,
  ASHLING_DEBUT_PLATE_BASE_Y,
  ASHLING_DEBUT_PLATE_HEIGHT,
  ASHLING_DEBUT_PLATE_MARGIN_X,
  ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
  ASHLING_VISUALS_ASPHALT_HEX,
  AshlingDebutBannerController,
  drawAshlingDebutBannerPlate,
  hasLivingAsherOverlappingDebutBanner,
  type AccessibilitySettings,
  type AshlingDebutGraphicsLike,
} from '../src/render/index.ts';
import { ASHLING_DEBUT_BY_TIDE } from '../src/data/ashlingsExpansion.ts';
import { FIXED_DT_MS, WORLD_WIDTH, type Asher, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 2.1 sRGB Relative Luminance & Contrast Helpers
// ---------------------------------------------------------------------------

const ASPHALT_HEX = ASHLING_VISUALS_ASPHALT_HEX;
const PEAK_HIT_FLASH_HEX = 0xfffdf7;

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

function parseCssHex(css: unknown): number {
  if (typeof css !== 'string' || !css.startsWith('#')) {
    return 0;
  }
  return Number.parseInt(css.slice(1), 16) >>> 0;
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy & Headless Phaser Scene Harness
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingDebutGraphics implements AshlingDebutGraphicsLike {
  public rects: RecordedRect[] = [];
  public strokePathCount = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  public clear(): this {
    this.rects = [];
    this.strokePathCount = 0;
    return this;
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({ x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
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
  public fillPath(): this {
    return this;
  }
  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }
  public strokeRect(): this {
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
  public generateTexture(): this {
    return this;
  }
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
    public alpha = 1;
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
    public setColor(c: string): this {
      this.style.color = c;
      return this;
    }
    public setAlpha(a: number): this {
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
        y: 400,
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
          NUMPAD_ONE: 97,
          NUMPAD_TWO: 98,
          NUMPAD_THREE: 99,
          NUMPAD_FOUR: 100,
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

interface StubTextProbe {
  text: string;
  visible: boolean;
  alpha: number;
  x: number;
  y: number;
  style: Record<string, unknown>;
}

interface SceneProbe {
  sim: SimState;
  accessibility: AccessibilitySettings;
  worldGfx: RecordingDebutGraphics;
  fxGfx: RecordingDebutGraphics;
  hudGfx: RecordingDebutGraphics;
  pointerDownRight: boolean;
  bannerTimerMs: number;
  ashlingDebutBanner: AshlingDebutBannerController;
  ashlingDebutTitleLabel: StubTextProbe;
  ashlingDebutCueLabel: StubTextProbe;
  debutBannerBackdropDuck: number;
  debutBannerOverlapHoldMs: number;
  events: { emit(event: string): void };
}

function makeTestAsher(id: number, x: number, y: number, radius = 14, hp = 80): Asher {
  return {
    id,
    kind: 'slag-aegis',
    name: '熔渣护盾',
    archetype: 'armored',
    x,
    y,
    vx: 0,
    vy: 0,
    radius,
    hp,
    maxHp: hp,
    armor: 0.25,
    shieldHp: 0,
    maxShieldHp: 0,
    speed: 0,
    damage: 10,
    scoreValue: 10,
    ashValue: 5,
    attackRange: 10,
    attackCooldownTicks: 60,
    attackTimerTicks: 0,
    slowTimerTicks: 0,
    slowFactor: 1,
    burnTimerTicks: 0,
    burnDps: 0,
    vulnerabilityMult: 1,
    vulnerabilityTicks: 0,
    markTicks: 0,
    shredStacks: 0,
    isBoss: false,
    bossPhase: 0,
    formIndex: 0,
  } as unknown as Asher;
}

function findDebutBackdropRect(g: RecordingDebutGraphics): RecordedRect | undefined {
  return g.rects.find(
    (r) =>
      r.color === ASHLING_DEBUT_BACKDROP_HEX &&
      r.w >= 400 &&
      r.h === ASHLING_DEBUT_PLATE_HEIGHT &&
      r.y >= 64 &&
      r.y <= 82,
  );
}

function findDebutAccentRects(g: RecordingDebutGraphics, backdrop: RecordedRect): RecordedRect[] {
  return g.rects.filter(
    (r) =>
      r.color !== ASHLING_DEBUT_BACKDROP_HEX &&
      r.x >= backdrop.x - 1 &&
      r.x + r.w <= backdrop.x + backdrop.w + 1 &&
      r.y >= backdrop.y - 1 &&
      r.y + r.h <= backdrop.y + backdrop.h + 1,
  );
}

const originalWindow = (globalThis as Record<string, unknown>).window;

function installWindow(search: string): void {
  (globalThis as Record<string, unknown>).window = {
    devicePixelRatio: 1,
    location: { search },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

describe('#63O-11 Debut Alert Banner Enemy-Proximity Smoked-Glass Ducking', () => {
  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it('1. drawAshlingDebutBannerPlate preserves bit-identical defaults, clamps backdropAlphaScale to [0.32, 1.0], fails closed on invalid inputs, and keeps accent borders >= 3.0:1 monotonic with 0 strokePath', () => {
    // Existing layout geometry constants remain strictly unchanged
    expect(ASHLING_DEBUT_PLATE_BASE_Y).toBe(74);
    expect(ASHLING_DEBUT_PLATE_HEIGHT).toBe(46);
    expect(ASHLING_DEBUT_CLEAR_Y).toBe(124);

    // Exported smoked-glass constants match contract
    expect(ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE).toBe(0.38);
    expect(ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE).toBe(0.48);
    expect(ASHLING_DEBUT_OVERLAP_HOLD_MS).toBe(350);

    const ctrl = new AshlingDebutBannerController();
    expect(ctrl.onTideEntered(6, false, false)).toBe(true);
    ctrl.update(ASHLING_DEBUT_FADE_IN_MS);
    const view = ctrl.getViewState();
    expect(view.active).toBe(true);
    expect(view.alpha).toBeCloseTo(1, 6);

    // Default bit-identical parity: omitted arg vs false vs { reducedMotion: false } vs { backdropAlphaScale: undefined }
    const gBaseline = new RecordingDebutGraphics();
    drawAshlingDebutBannerPlate(gBaseline, view, WORLD_WIDTH, true, 0.5);
    expect(gBaseline.strokePathCount).toBe(0);
    expect(gBaseline.rects.length).toBeGreaterThanOrEqual(5);
    expect(gBaseline.rects[0]!.color).toBe(ASHLING_DEBUT_BACKDROP_HEX);
    expect(gBaseline.rects[0]!.alpha).toBe(0.9 * view.alpha);

    for (const opt of [false, { reducedMotion: false }, { backdropAlphaScale: undefined }] as const) {
      const gCmp = new RecordingDebutGraphics();
      drawAshlingDebutBannerPlate(gCmp, view, WORLD_WIDTH, true, 0.5, opt);
      expect(gCmp.rects).toEqual(gBaseline.rects);
      expect(gCmp.strokePathCount).toBe(0);
    }

    // Valid scales: 0.38 -> 0.342, 0.48 -> 0.432; accent rects remain bit-identical to baseline
    const gOverlap = new RecordingDebutGraphics();
    drawAshlingDebutBannerPlate(gOverlap, view, WORLD_WIDTH, true, 0.5, {
      reducedMotion: false,
      backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
    });
    expect(gOverlap.strokePathCount).toBe(0);
    expect(gOverlap.rects[0]!.alpha).toBeCloseTo(0.9 * 0.38, 8);
    expect(gOverlap.rects.slice(1)).toEqual(gBaseline.rects.slice(1));

    const gRmOverlap = new RecordingDebutGraphics();
    drawAshlingDebutBannerPlate(gRmOverlap, view, WORLD_WIDTH, false, 0, {
      reducedMotion: true,
      backdropAlphaScale: ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
    });
    expect(gRmOverlap.strokePathCount).toBe(0);
    expect(gRmOverlap.rects[0]!.alpha).toBeCloseTo(0.9 * 0.48, 8);

    // Lower clamp [0.32] & upper clamp [1.0]
    for (const lowScale of [0, 0.1, 0.31]) {
      const gLow = new RecordingDebutGraphics();
      drawAshlingDebutBannerPlate(gLow, view, WORLD_WIDTH, false, 0, {
        backdropAlphaScale: lowScale,
      });
      expect(gLow.rects[0]!.alpha).toBeCloseTo(0.9 * 0.32, 8);
    }
    const gHigh = new RecordingDebutGraphics();
    drawAshlingDebutBannerPlate(gHigh, view, WORLD_WIDTH, false, 0, {
      backdropAlphaScale: 2.5,
    });
    expect(gHigh.rects[0]!.alpha).toBeCloseTo(0.9, 8);

    // Fail-closed to 1.0 on NaN, negative, and Infinity
    for (const invalidScale of [
      Number.NaN,
      -0.01,
      -0.5,
      -10,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const gBad = new RecordingDebutGraphics();
      drawAshlingDebutBannerPlate(gBad, view, WORLD_WIDTH, true, 0.5, {
        backdropAlphaScale: invalidScale,
      });
      expect(gBad.rects).toEqual(gBaseline.rects);
    }

    // Accent bars/borders stay WCAG >= 3.0:1 over asphalt & strictly monotonic across 0/25/50/100%
    // for every expansion debut species even while smoked-glass ducked at 0.38
    for (const tideStr of Object.keys(ASHLING_DEBUT_BY_TIDE)) {
      const tide = Number(tideStr);
      const speciesCtrl = new AshlingDebutBannerController();
      expect(speciesCtrl.onTideEntered(tide, false, false)).toBe(true);
      speciesCtrl.update(ASHLING_DEBUT_FADE_IN_MS);
      const sView = speciesCtrl.getViewState();
      const lums: number[] = [];
      for (const [fOn, fInt] of [
        [false, 0],
        [true, 0.25],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const g = new RecordingDebutGraphics();
        drawAshlingDebutBannerPlate(g, sView, WORLD_WIDTH, fOn, fInt, {
          reducedMotion: false,
          backdropAlphaScale: ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
        });
        expect(g.strokePathCount).toBe(0);
        expect(g.rects.length).toBeGreaterThanOrEqual(5);
        expect(g.rects[0]!.alpha).toBeCloseTo(0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE, 8);
        const accentRects = g.rects.filter((r) => r.color !== ASHLING_DEBUT_BACKDROP_HEX);
        expect(accentRects.length).toBeGreaterThanOrEqual(4);
        for (const rect of accentRects) {
          expect(contrastRatioHex(rect.color, rect.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        }
        lums.push(
          Math.max(...accentRects.map((r) => hexRelLum(blendOverBg(r.color, r.alpha, ASPHALT_HEX)))),
        );
      }
      for (let i = 1; i < lums.length; i += 1) {
        expect(lums[i]!).toBeGreaterThanOrEqual(lums[i - 1]! - 1e-6);
      }
    }
  });

  it('2. hasLivingAsherOverlappingDebutBanner verifies exact circle-vs-rect geometry and rejects dead or non-finite inputs', () => {
    const boxX = ASHLING_DEBUT_PLATE_MARGIN_X; // 56
    const boxY = ASHLING_DEBUT_PLATE_BASE_Y; // 74
    const boxW = WORLD_WIDTH - ASHLING_DEBUT_PLATE_MARGIN_X * 2; // 428 (x = 56..484)
    const boxH = ASHLING_DEBUT_PLATE_HEIGHT; // 46 (y = 74..120)

    // Strictly inside
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 97, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);

    // Straddling top edge (y=64, r=14 => bottom=78 > 74) vs clear above (y=59, r=14 => bottom=73 < 74)
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 64, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 59, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);

    // Straddling bottom edge (y=130, r=14 => top=116 < 120) & touching (y=134) vs clear below (y=135, y=145)
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 130, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 134, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 135, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 145, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);

    // Straddling left edge (x=46, r=14 => right=60 > 56) vs clear left (x=41, r=14 => right=55 < 56)
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 46, y: 97, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 41, y: 97, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);

    // Straddling right edge (x=494, r=14 => left=480 < 484) vs clear right (x=499, r=14 => left=485 > 484)
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 494, y: 97, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 499, y: 97, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);

    // Exact circular corner check around (56, 74): (-12, -12) dist^2=288 > 196 (false), (-8, -8) dist^2=128 <= 196 (true)
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 44, y: 62, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(false);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 48, y: 66, radius: 14 }], boxX, boxY, boxW, boxH),
    ).toBe(true);

    // Dead enemies (hp <= 0) & non-finite / non-positive geometry are ignored
    expect(
      hasLivingAsherOverlappingDebutBanner(
        [
          { hp: 0, x: 270, y: 97, radius: 14 },
          { hp: -12, x: 270, y: 97, radius: 14 },
          { hp: Number.NaN, x: 270, y: 97, radius: 14 },
          { hp: 50, x: Number.NaN, y: 97, radius: 14 },
          { hp: 50, x: 270, y: Number.NaN, radius: 14 },
          { hp: 50, x: Number.POSITIVE_INFINITY, y: 97, radius: 14 },
          { hp: 50, x: 270, y: 97, radius: 0 },
          { hp: 50, x: 270, y: 97, radius: -14 },
          { hp: 50, x: 270, y: 97, radius: Number.NaN },
        ],
        boxX,
        boxY,
        boxW,
        boxH,
      ),
    ).toBe(false);

    // Invalid box bounds fail closed
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 97, radius: 14 }], boxX, boxY, 0, boxH),
    ).toBe(false);
    expect(
      hasLivingAsherOverlappingDebutBanner([{ hp: 50, x: 270, y: 97, radius: 14 }], Number.NaN, boxY, boxW, boxH),
    ).toBe(false);

    // Mixed list with dead + invalid + outside + 1 living overlap returns true
    expect(
      hasLivingAsherOverlappingDebutBanner(
        [
          { hp: 0, x: 270, y: 97, radius: 14 },
          { hp: 50, x: Number.NaN, y: 97, radius: 14 },
          { hp: 50, x: 270, y: 220, radius: 14 },
          { hp: 10, x: 300, y: 118, radius: 14 },
        ],
        boxX,
        boxY,
        boxW,
        boxH,
      ),
    ).toBe(true);
  });

  it('3. AshtideScene keeps 0.90 backdrop when lane is clear, smoothly ducks to 0.342 on overlap while preserving WCAG AAA text & >= 3.0:1 borders, holds 350ms against 100ms knockback bounce, and latches steady 0.48 under reducedMotion', () => {
    installWindow('?tide=6&seed=777');
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe;
    s.worldGfx = new RecordingDebutGraphics();
    s.fxGfx = new RecordingDebutGraphics();
    s.hudGfx = new RecordingDebutGraphics();
    s.pointerDownRight = true; // hold cooling so auto-fire does not snipe test units
    s.bannerTimerMs = 0;

    // Verify upgraded label styles clear WCAG AAA (> 12:1 against #090b10 stroke) even at 0.92 alpha over #FFFDF7
    expect(s.ashlingDebutTitleLabel.style.stroke).toBe('#090b10');
    expect(Number(s.ashlingDebutTitleLabel.style.strokeThickness)).toBeGreaterThanOrEqual(3);
    expect(s.ashlingDebutCueLabel.style.color).toBe('#e2e8f0');
    expect(s.ashlingDebutCueLabel.style.stroke).toBe('#090b10');
    expect(Number(s.ashlingDebutCueLabel.style.strokeThickness)).toBeGreaterThanOrEqual(3);

    const titleHex = parseCssHex(s.ashlingDebutTitleLabel.style.color);
    const cueHex = parseCssHex(s.ashlingDebutCueLabel.style.color);
    const strokeHex = parseCssHex(s.ashlingDebutCueLabel.style.stroke);
    // Direct WCAG AAA (> 12:1) against #090b10 stroke
    expect(contrastRatioHex(titleHex, 1, strokeHex)).toBeGreaterThan(12);
    expect(contrastRatioHex(cueHex, 1, strokeHex)).toBeGreaterThan(12);
    // Real GPU alpha-composited text (0.92) & stroke (0.92) over smoked glass on peak #FFFDF7 hit-flash enemy
    const smokedOverFlash = blendOverBg(
      ASHLING_DEBUT_BACKDROP_HEX,
      0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE,
      PEAK_HIT_FLASH_HEX,
    );
    const compStroke = blendOverBg(strokeHex, 0.92, smokedOverFlash);
    const compTitle = blendOverBg(titleHex, 0.92, smokedOverFlash);
    const compCue = blendOverBg(cueHex, 0.92, smokedOverFlash);
    expect(contrastRatioHex(compTitle, 1, compStroke)).toBeGreaterThan(12);
    expect(contrastRatioHex(compCue, 1, compStroke)).toBeGreaterThan(12);

    // Clear initial spawn state and trigger Tide 6 debut banner deterministically
    let activeProbe = makeTestAsher(90001, 270, 220, 14, 120);
    s.sim.ashers.length = 0;
    s.sim.ashers.push(activeProbe);
    expect(s.ashlingDebutBanner.onTideEntered(6, false, false)).toBe(true);

    let clockMs = 1000;
    const stepFrame = (dtMs = FIXED_DT_MS): RecordedRect => {
      // Keep simulation roster isolated to the deterministic probe unit so background tide spawns
      // do not march into y=[74..120] during controlled clear-lane/recovery checks.
      s.sim.ashers.length = 0;
      s.sim.ashers.push(activeProbe);
      clockMs += dtMs;
      scene.update(clockMs, dtMs);
      const rect = findDebutBackdropRect(s.hudGfx);
      expect(rect, 'debut backdrop rect must be drawn').toBeDefined();
      return rect!;
    };

    // Scenario A: Clear upper lane (y > 145) across fade-in + hold => backdrop stays at full 0.90 (scale === 1)
    for (let i = 0; i < 14; i += 1) {
      activeProbe.y = 220;
      stepFrame(FIXED_DT_MS);
    }
    const clearBackdrop = stepFrame(FIXED_DT_MS);
    expect(s.ashlingDebutBanner.getViewState().alpha).toBeCloseTo(1, 5);
    expect(clearBackdrop.alpha).toBeCloseTo(0.9, 6);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(0, 6);
    expect(s.hudGfx.strokePathCount).toBe(0);
    expect(s.ashlingDebutTitleLabel.visible).toBe(true);
    expect(s.ashlingDebutCueLabel.visible).toBe(true);
    expect(s.ashlingDebutTitleLabel.alpha).toBeCloseTo(1, 6);
    expect(s.ashlingDebutCueLabel.alpha).toBeCloseTo(1, 6);

    // Scenario B: Enemy knocked back into y = 74..120 => smoothly ducks toward 0.342 (0.90 * 0.38)
    let prevBackdropAlpha = clearBackdrop.alpha;
    let prevAsphaltLum = hexRelLum(
      blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, prevBackdropAlpha, ASPHALT_HEX),
    );
    let maxEnterStepDeltaL = 0;
    for (let i = 0; i < 10; i += 1) {
      activeProbe.x = 270;
      activeProbe.y = 96;
      const rect = stepFrame(FIXED_DT_MS);
      expect(rect.alpha).toBeLessThanOrEqual(prevBackdropAlpha + 1e-6);
      const lum = hexRelLum(blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, rect.alpha, ASPHALT_HEX));
      maxEnterStepDeltaL = Math.max(maxEnterStepDeltaL, Math.abs(lum - prevAsphaltLum));
      prevAsphaltLum = lum;
      prevBackdropAlpha = rect.alpha;
    }
    expect(maxEnterStepDeltaL).toBeLessThan(0.02);
    expect(prevBackdropAlpha).toBeCloseTo(0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE, 5);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(1, 5);

    // Borders remain >= 3.0:1 WCAG over asphalt and labels stay >= 0.90 alpha while ducked
    const duckedBackdrop = findDebutBackdropRect(s.hudGfx)!;
    const duckedAccents = findDebutAccentRects(s.hudGfx, duckedBackdrop);
    expect(duckedAccents.length).toBeGreaterThanOrEqual(4);
    for (const accent of duckedAccents) {
      expect(contrastRatioHex(accent.color, accent.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    }
    expect(s.ashlingDebutTitleLabel.alpha).toBeGreaterThanOrEqual(0.9);
    expect(s.ashlingDebutCueLabel.alpha).toBeGreaterThanOrEqual(0.9);
    expect(s.ashlingDebutTitleLabel.alpha).toBeCloseTo(0.92, 4);
    expect(s.ashlingDebutCueLabel.alpha).toBeCloseTo(0.92, 4);

    // Scenario C: Rapid knockback bounce across y = 120 every 100ms => 350ms hold hysteresis keeps
    // smoked glass steady with ZERO >3 Hz pumping (|ΔL/step| < 0.03)
    const bounceAlphas: number[] = [];
    let maxBounceDeltaL = 0;
    let prevBounceLum = hexRelLum(
      blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, duckedBackdrop.alpha, ASPHALT_HEX),
    );
    for (let step = 0; step < 60; step += 1) {
      const phaseMs = step * FIXED_DT_MS;
      const inOverlapHalf = Math.floor(phaseMs / 100) % 2 === 0;
      activeProbe.x = 270;
      activeProbe.y = inOverlapHalf ? 108 : 155;
      const rect = stepFrame(FIXED_DT_MS);
      bounceAlphas.push(rect.alpha);
      const lum = hexRelLum(blendOverBg(ASHLING_DEBUT_BACKDROP_HEX, rect.alpha, ASPHALT_HEX));
      maxBounceDeltaL = Math.max(maxBounceDeltaL, Math.abs(lum - prevBounceLum));
      prevBounceLum = lum;
    }
    expect(maxBounceDeltaL).toBeLessThan(0.03);
    for (const a of bounceAlphas) {
      expect(a).toBeCloseTo(0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE, 5);
    }

    // Clear lane well past hold (350ms) + exit (220ms) => smoothly recovers back toward 0.90
    let recoveredAlpha = bounceAlphas[bounceAlphas.length - 1]!;
    for (let step = 0; step < 42; step += 1) {
      activeProbe.y = 240;
      const rect = stepFrame(FIXED_DT_MS);
      recoveredAlpha = rect.alpha;
    }
    expect(recoveredAlpha).toBeCloseTo(0.9, 4);
    expect(s.debutBannerBackdropDuck).toBeCloseTo(0, 4);

    // Scenario D: reducedMotion = true => steady 0.48 glass without ramp, bounce, or oscillation
    s.ashlingDebutBanner.reset();
    s.accessibility = { ...s.accessibility, reducedMotion: true };
    activeProbe = makeTestAsher(90002, 270, 220, 14, 120);
    s.sim.ashers.length = 0;
    s.sim.ashers.push(activeProbe);
    expect(s.ashlingDebutBanner.onTideEntered(6, false, true)).toBe(true);
    s.ashlingDebutBanner.update(ASHLING_DEBUT_FADE_IN_MS, true);

    // Clear lane under reducedMotion => 0.90
    const rmClearRect = stepFrame(FIXED_DT_MS);
    expect(rmClearRect.alpha).toBeCloseTo(0.9, 6);

    // Enemy enters plate under reducedMotion => immediate steady 0.48 (no animated ramp)
    activeProbe.y = 96;
    const rmDuckedFirst = stepFrame(FIXED_DT_MS);
    expect(rmDuckedFirst.alpha).toBeCloseTo(
      0.9 * ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
      6,
    );

    // Rapid bounce + subsequent lane clearing under reducedMotion => rock-steady 0.48 with 0 transitions
    for (let step = 0; step < 50; step += 1) {
      activeProbe.y = step < 20 ? (step % 3 === 0 ? 102 : 165) : 260;
      const rect = stepFrame(FIXED_DT_MS);
      expect(rect.alpha).toBeCloseTo(
        0.9 * ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE,
        6,
      );
    }

    // Banner expiry resets duck & hold cleanly so a fresh run starts at full 0.90 when clear
    s.ashlingDebutBanner.update(ASHLING_DEBUT_HOLD_MS + 1000, true);
    clockMs += FIXED_DT_MS;
    scene.update(clockMs, FIXED_DT_MS);
    expect(s.ashlingDebutBanner.getViewState().active).toBe(false);
    expect(s.debutBannerBackdropDuck).toBe(0);
    expect(s.debutBannerOverlapHoldMs).toBe(0);

    s.events.emit('shutdown');
  });

  it('4. Pure-render idempotency and live ?tide=6 gameplay emergence automatically duck smoked glass when trailing enemies cross y=[74..120]', () => {
    installWindow('?tide=6&seed=777');
    const scene = new AshtideScene();
    scene.create();
    const s = scene as unknown as SceneProbe & { renderHud(): void };
    s.worldGfx = new RecordingDebutGraphics();
    s.fxGfx = new RecordingDebutGraphics();
    s.hudGfx = new RecordingDebutGraphics();
    s.pointerDownRight = true;

    let sawActiveBanner = false;
    let sawOverlapDucked = false;
    let minDuckedBackdropAlpha = 1;
    let duckedChecks = 0;

    for (let tick = 1; tick <= 600; tick += 1) {
      scene.update(tick * 17, FIXED_DT_MS);
      const view = s.ashlingDebutBanner.getViewState();
      if (!view.active || view.alpha < 0.99) {
        continue;
      }
      sawActiveBanner = true;
      const backdrop = findDebutBackdropRect(s.hudGfx);
      expect(backdrop).toBeDefined();
      expect(s.hudGfx.strokePathCount).toBe(0);

      // Pure-render idempotency: repeated renderHud() calls without update() must NOT mutate duck state
      const duckBefore = s.debutBannerBackdropDuck;
      const holdBefore = s.debutBannerOverlapHoldMs;
      const alphaBefore = backdrop!.alpha;
      s.renderHud();
      s.renderHud();
      const backdropAfter = findDebutBackdropRect(s.hudGfx);
      expect(backdropAfter).toBeDefined();
      expect(backdropAfter!.alpha).toBe(alphaBefore);
      expect(s.debutBannerBackdropDuck).toBe(duckBefore);
      expect(s.debutBannerOverlapHoldMs).toBe(holdBefore);

      if (backdrop!.alpha < 0.6) {
        sawOverlapDucked = true;
        minDuckedBackdropAlpha = Math.min(minDuckedBackdropAlpha, backdrop!.alpha);
        duckedChecks += 1;
        expect(s.ashlingDebutTitleLabel.alpha).toBeGreaterThanOrEqual(0.9);
        expect(s.ashlingDebutCueLabel.alpha).toBeGreaterThanOrEqual(0.9);
        const accents = findDebutAccentRects(s.hudGfx, backdrop!);
        expect(accents.length).toBeGreaterThanOrEqual(4);
        for (const accent of accents) {
          expect(contrastRatioHex(accent.color, accent.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
        }
      }
    }

    expect(sawActiveBanner).toBe(true);
    expect(sawOverlapDucked).toBe(true);
    expect(duckedChecks).toBeGreaterThan(5);
    expect(minDuckedBackdropAlpha).toBeCloseTo(0.9 * ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE, 2);

    s.events.emit('shutdown');
  });
});
