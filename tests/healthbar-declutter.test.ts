import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  DEFAULT_ACCESSIBILITY,
  DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD,
  shouldDrawEntityHealthBar,
  type AccessibilitySettings,
  type EntityLodTier,
  type GraphicsLike,
} from '../src/render/index.ts';
import { SWARM_LOD_HP_BAR_MIN_Y } from '../src/render/hordeVisuals.ts';
import {
  ROAD_LEFT,
  ROAD_RIGHT,
  type Asher,
  type SimState,
} from '../src/sim/index.ts';

const ASPHALT_HEX = 0x25282f;
const LANE_HEX = 0x333845;
const BULWARK_AURA_OFF_HEX = 0x2ea89a;
const BULWARK_AURA_OFF_ALPHA = 0.06;

type RgbTuple = readonly [number, number, number];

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

function hexToRgb(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function blendOverRgb(fgHex: number, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  const [fr, fg, fb] = hexToRgb(fgHex);
  const [br, bgc, bb] = bg;
  return [
    fr * a + br * (1 - a),
    fg * a + bgc * (1 - a),
    fb * a + bb * (1 - a),
  ];
}

function blendOverRgbQuant8(fgHex: number, alpha: number, bg: RgbTuple): RgbTuple {
  const [r, g, b] = blendOverRgb(fgHex, alpha, bg);
  return [Math.round(r), Math.round(g), Math.round(b)];
}

function blendOverHex(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  return blendOverRgb(fgHex, alpha, hexToRgb(bgHex));
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const [r, g, b] = blendOverHex(fgHex, alpha, bgHex);
  return rgbLum(r, g, b);
}

function contrastRatioRgb(fg: RgbTuple, bg: RgbTuple): number {
  const lFg = rgbLum(fg[0], fg[1], fg[2]);
  const lBg = rgbLum(bg[0], bg[1], bg[2]);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function blendedContrastRatio(fgHex: number, alpha: number, bgHex: number): number {
  const bg = hexToRgb(bgHex);
  return contrastRatioRgb(blendOverRgb(fgHex, alpha, bg), bg);
}

function expectRimWcagOverBulwarkAuras(color: number, alpha: number, label: string): void {
  const laneFloat = hexToRgb(LANE_HEX);
  const aura1xFloat = blendOverRgb(BULWARK_AURA_OFF_HEX, BULWARK_AURA_OFF_ALPHA, laneFloat);
  const aura2xFloat = blendOverRgb(BULWARK_AURA_OFF_HEX, BULWARK_AURA_OFF_ALPHA, aura1xFloat);

  const aura1xQuant8 = blendOverRgbQuant8(BULWARK_AURA_OFF_HEX, BULWARK_AURA_OFF_ALPHA, laneFloat);
  const aura2xQuant8 = blendOverRgbQuant8(BULWARK_AURA_OFF_HEX, BULWARK_AURA_OFF_ALPHA, aura1xQuant8);

  expect(
    contrastRatioRgb(blendOverRgb(color, alpha, aura1xFloat), aura1xFloat),
    `${label} float WCAG >= 3.0:1 over 1x Flash-OFF Bulwark aura on #333845`,
  ).toBeGreaterThanOrEqual(3.0);
  expect(
    contrastRatioRgb(blendOverRgb(color, alpha, aura2xFloat), aura2xFloat),
    `${label} float WCAG >= 3.0:1 over 2x Flash-OFF Bulwark aura on #333845`,
  ).toBeGreaterThanOrEqual(3.0);
  expect(
    contrastRatioRgb(blendOverRgbQuant8(color, alpha, aura1xQuant8), aura1xQuant8),
    `${label} 8-bit quantized WCAG >= 3.0:1 over 1x Flash-OFF Bulwark aura on #333845`,
  ).toBeGreaterThanOrEqual(3.0);
  expect(
    contrastRatioRgb(blendOverRgbQuant8(color, alpha, aura2xQuant8), aura2xQuant8),
    `${label} 8-bit quantized WCAG >= 3.0:1 over 2x Flash-OFF Bulwark aura on #333845`,
  ).toBeGreaterThanOrEqual(3.0);
}

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedStrokeRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

class RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public fillRects: RecordedRect[] = [];
  public strokeRects: RecordedStrokeRect[] = [];
  public strokePathCalls = 0;

  public clear(): this {
    this.opSeq = 0;
    this.fillRects.length = 0;
    this.strokeRects.length = 0;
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
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(x: number, y: number, w: number, h: number): this {
    this.fillRects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
  public strokeRect(x: number, y: number, w: number, h: number): this {
    this.strokeRects.push({
      order: this.opSeq++,
      x,
      y,
      w,
      h,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
    });
    return this;
  }
  public fillTriangle(): this {
    this.opSeq += 1;
    return this;
  }
  public arc(): this { return this; }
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

function makeCanvas2DGraphics(): RecordingGraphics {
  const g = new RecordingGraphics();
  (g as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  return g;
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
    public width = 64;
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
    public setColor(c: string): this { this.style.color = c; return this; }
    public setAlpha(a = 1): this { this.alpha = a; return this; }
    public setScale(): this { return this; }
    public setRotation(): this { return this; }
    public setResolution(): this { return this; }
    public setStyle(s: Record<string, unknown>): this { this.style = { ...this.style, ...s }; return this; }
    public setWordWrapWidth(): this { return this; }
    public setLineSpacing(): this { return this; }
    public setFontSize(): this { return this; }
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
      text: (x: number, y: number, text: string) => new StubText(x, y, text),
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

import { AshtideScene, computeAsherBarLayout } from '../src/game/AshtideScene.ts';

interface SceneProbe {
  sim: SimState;
  worldGfx: RecordingGraphics;
  fxGfx: RecordingGraphics;
  hudGfx: RecordingGraphics;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => void };
  muzzleFlash: { remainingMs: number };
  renderInterp: { snap: (sim: SimState) => void };
  bossPresentation: { reset: () => void };
  renderWorld: (alpha?: number) => void;
  drawAsher: (
    g: RecordingGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
  ) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

function createHarness(): {
  readonly scene: AshtideScene;
  readonly s: SceneProbe;
  readonly worldGfx: RecordingGraphics;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as SceneProbe;
  const worldGfx = new RecordingGraphics();
  s.worldGfx = worldGfx;
  s.fxGfx = new RecordingGraphics();
  s.hudGfx = new RecordingGraphics();
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.armoryOpen = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.renderInterp.snap(s.sim);
  return { scene, s, worldGfx };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 1001,
    kind: 'armored',
    name: '重甲灰潮',
    archetype: 'armored',
    x: 270,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 18,
    hp: 140,
    maxHp: 140,
    armor: 18,
    hardness: 1,
    shield: 60,
    maxShield: 60,
    speed: 32,
    contactDamage: 12,
    reward: 10,
    isBoss: false,
    formIndex: 0,
    hitFlashMs: 0,
    ...overrides,
  };
}

describe('Pain Point #2 — Dense-horde healthbar declutter & compact bar profile', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '' },
      localStorage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => { storage.set(k, v); },
        removeItem: (k: string) => { storage.delete(k); },
      },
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

  it('draws 0 non-Boss HP/shield bars for 50 untouched armored + 150 untouched grunts (?stress=200 mix), and immediately draws compact bars upon 1 shield hit', () => {
    expect(DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD).toBe(24);
    const { s, worldGfx } = createHarness();

    const ashers: Asher[] = [];
    // 50 untouched full-HP / full-shield armored units
    for (let i = 0; i < 50; i += 1) {
      ashers.push(
        makeAsher({
          id: 2000 + i,
          kind: i % 3 === 0 ? 'slag-aegis' : i % 3 === 1 ? 'ash-warder' : 'armored',
          archetype: 'armored',
          x: 90 + (i % 10) * 38,
          y: 180 + Math.floor(i / 10) * 90,
          radius: i % 3 === 0 ? 20 : 18,
          hp: i % 3 === 0 ? 24 : 140,
          maxHp: i % 3 === 0 ? 24 : 140,
          shield: i % 3 === 0 ? 120 : 60,
          maxShield: i % 3 === 0 ? 120 : 60,
        }),
      );
    }
    // 150 untouched grunts (crawlers + sprinters)
    for (let i = 0; i < 150; i += 1) {
      ashers.push(
        makeAsher({
          id: 3000 + i,
          kind: i % 2 === 0 ? 'crawler' : 'sprinter',
          archetype: i % 2 === 0 ? 'crawler' : 'sprinter',
          x: 80 + (i % 15) * 26,
          y: 160 + Math.floor(i / 15) * 55,
          radius: 13,
          hp: 60,
          maxHp: 60,
          armor: 0,
          shield: 0,
          maxShield: 0,
        }),
      );
    }
    expect(ashers.length).toBe(200);

    s.sim.ashers = ashers;
    s.renderInterp.snap(s.sim);
    worldGfx.clear();
    s.renderWorld(1);

    // Zero non-Boss HP/shield bar troughs or fills across all 200 untouched units
    const barTroughsBefore = worldGfx.fillRects.filter(
      (r) =>
        r.color === 0x0c0e13 ||
        r.color === 0x0c1f2e ||
        r.color === 0x0c2422 ||
        (r.color === 0x06080c && r.h === 4),
    );
    const hpFillsBefore = worldGfx.fillRects.filter(
      (r) =>
        (r.color === 0xf43f5e || r.color === 0xf97316 || r.color === 0xfacc15) &&
        (r.h === 4 || r.h === 6 || r.h === 8),
    );
    const shieldFillsBefore = worldGfx.fillRects.filter(
      (r) =>
        (r.color === 0x38bdf8 || r.color === 0x2dd4bf) &&
        (r.h === 3 || r.h === 4),
    );
    expect(barTroughsBefore.length, '0 HP/shield bar troughs for 200 untouched units').toBe(0);
    expect(hpFillsBefore.length, '0 HP bar fills for 200 untouched units').toBe(0);
    expect(shieldFillsBefore.length, '0 shield bar fills for 200 untouched units').toBe(0);
    expect(worldGfx.strokePathCalls, '0 strokePath calls on WebGL fast path').toBe(0);

    // Now chip 10 shield off 1 generic armored unit (index 2: armored, r=18, maxShield=60, hp=maxHp=140)
    const target = ashers[2]!;
    expect(target.kind).toBe('armored');
    target.shield = target.maxShield - 10;

    worldGfx.clear();
    s.renderWorld(1);
    expect(worldGfx.strokePathCalls, '0 strokePath calls after damaging 1 armored unit').toBe(0);

    const expectedBarW = Math.max(28, Math.round(target.radius * 1.8)); // round(18*1.8) = 32
    const hpTroughs = worldGfx.fillRects.filter((r) => r.color === 0x0c0e13);
    const hpRims = worldGfx.fillRects.filter(
      (r) => r.color === 0x94a3b8 && Math.abs(r.w - (expectedBarW + 2)) < 0.01 && Math.abs(r.h - 6) < 0.01,
    );
    const hpFills = worldGfx.fillRects.filter(
      (r) => r.color === 0xf43f5e && Math.abs(r.h - 4) < 0.01,
    );
    const shTroughs = worldGfx.fillRects.filter((r) => r.color === 0x0c1f2e);
    const shFills = worldGfx.fillRects.filter(
      (r) => r.color === 0x38bdf8 && Math.abs(r.h - 3) < 0.01,
    );

    expect(hpTroughs.length).toBe(1);
    expect(hpRims.length).toBe(1);
    expect(hpFills.length).toBe(1);
    expect(shTroughs.length).toBe(1);
    expect(shFills.length).toBe(1);

    const hpTrough = hpTroughs[0]!;
    const hpRim = hpRims[0]!;
    const shTrough = shTroughs[0]!;
    const shFill = shFills[0]!;

    // Compact dimensions: barW=32, barH=4, shH=3, 1px rims, shGap=2 (0.0px rim overlap)
    expect(hpTrough.w).toBe(expectedBarW);
    expect(hpTrough.h).toBe(4);
    expect(hpRim.x).toBeCloseTo(hpTrough.x - 1, 5);
    expect(hpRim.y).toBeCloseTo(hpTrough.y - 1, 5);
    expect(hpRim.w).toBeCloseTo(expectedBarW + 2, 5);
    expect(hpRim.h).toBeCloseTo(6, 5);
    expect(hpRim.alpha).toBeCloseTo(0.85, 5);

    expect(shTrough.w).toBe(expectedBarW);
    expect(shTrough.h).toBe(3);
    expect(shFill.w).toBeCloseTo(expectedBarW * (50 / 60), 4);
    expect(hpTrough.y - (shTrough.y + shTrough.h)).toBeCloseTo(2, 5);

    const shRim = worldGfx.fillRects.find(
      (r) =>
        Math.abs(r.x - (shTrough.x - 1)) < 0.01 &&
        Math.abs(r.y - (shTrough.y - 1)) < 0.01 &&
        Math.abs(r.w - (expectedBarW + 2)) < 0.01 &&
        Math.abs(r.h - 5) < 0.01,
    );
    expect(shRim, '1px shield rim drawn around compact shield bar').toBeDefined();
    expect(
      shRim!.y + shRim!.h,
      'overhead compact shield rim and HP rim have 0.0px overlap',
    ).toBeLessThanOrEqual(hpRim.y + 1e-5);

    // All bar rects strictly inside [ROAD_LEFT, ROAD_RIGHT]
    for (const rect of [hpRim, hpTrough, shRim!, shTrough, shFill]) {
      expect(rect.x).toBeGreaterThanOrEqual(ROAD_LEFT);
      expect(rect.x + rect.w).toBeLessThanOrEqual(ROAD_RIGHT);
    }

    // WCAG 1.4.11 >= 3.0:1 vs asphalt #25282f, lane #333845, and 1x/2x Flash-OFF #9 ash-warder Bulwark aura
    expect(blendedContrastRatio(hpRim.color, hpRim.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrastRatio(hpRim.color, hpRim.alpha, LANE_HEX)).toBeGreaterThanOrEqual(3.0);
    expectRimWcagOverBulwarkAuras(hpRim.color, hpRim.alpha, 'full-detail compact hpRim');
    expect(blendedContrastRatio(shRim!.color, shRim!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrastRatio(shRim!.color, shRim!.alpha, LANE_HEX)).toBeGreaterThanOrEqual(3.0);

    s.events.emit('shutdown');
  });

  it('preserves Flash-OFF -> Flash-ON shield rim monotonicity, glass-core slag-aegis ratios, kiln-ram enrage notch, flipped-below placement, and edge clamping in compact dense profile', () => {
    const { s, worldGfx } = createHarness();
    const tiers = [
      { flashEnabled: false, flashIntensity: 0 },
      { flashEnabled: true, flashIntensity: 0.05 },
      { flashEnabled: true, flashIntensity: 0.25 },
      { flashEnabled: true, flashIntensity: 0.5 },
      { flashEnabled: true, flashIntensity: 0.75 },
      { flashEnabled: true, flashIntensity: 1.0 },
    ] as const;

    // 1. Monotonicity for both ash-warder (0x38a89d@0.88 -> 0x2dd4bf@1.0) and slag-aegis (0x5ea3cc@0.85 -> 0x7dd3fc@1.0)
    for (const variant of [
      {
        kind: 'ash-warder' as const,
        r: 18,
        hp: 140,
        maxHp: 140,
        shield: 50,
        maxShield: 60,
        troughColor: 0x0c2422,
        offColor: ASH_WARDER_STEADY_TEAL_HEX,
        offAlpha: 0.88,
        onColor: ASH_WARDER_FLASH_TEAL_HEX,
        onAlpha: 1.0,
        expectedShW: Math.max(28, Math.round(18 * 1.8)),
        expectedHpW: Math.max(28, Math.round(18 * 1.8)),
      },
      {
        kind: 'slag-aegis' as const,
        r: 20,
        hp: 24,
        maxHp: 24,
        shield: 110,
        maxShield: 120,
        troughColor: 0x0c1f2e,
        offColor: 0x5ea3cc,
        offAlpha: 0.85,
        onColor: 0x7dd3fc,
        onAlpha: 1.0,
        expectedShW: Math.round(Math.max(28, Math.round(20 * 1.8)) * 1.22),
        expectedHpW: Math.round(Math.max(28, Math.round(20 * 1.8)) * 0.6),
      },
    ]) {
      const unit = makeAsher({
        id: variant.kind === 'ash-warder' ? 4001 : 4002,
        kind: variant.kind,
        archetype: 'armored',
        x: 270,
        y: 360,
        radius: variant.r,
        hp: variant.hp,
        maxHp: variant.maxHp,
        shield: variant.shield,
        maxShield: variant.maxShield,
      });

      let prevLumAsphalt = -1;
      let prevLumLane = -1;
      for (const tier of tiers) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, ...tier };
        worldGfx.clear();
        s.drawAsher(worldGfx, unit, 270, 360, 80, 'elite');
        expect(worldGfx.strokePathCalls).toBe(0);

        const hpTrough = worldGfx.fillRects.find((r) => r.color === 0x0c0e13);
        const shTrough = worldGfx.fillRects.find((r) => r.color === variant.troughColor);
        expect(hpTrough).toBeDefined();
        expect(shTrough).toBeDefined();
        expect(hpTrough!.w).toBe(variant.expectedHpW);
        expect(hpTrough!.h).toBe(4);
        expect(shTrough!.w).toBe(variant.expectedShW);
        expect(shTrough!.h).toBe(3);

        const hpRim = worldGfx.fillRects.find(
          (r) =>
            r.color === 0x94a3b8 &&
            Math.abs(r.x - (hpTrough!.x - 1)) < 0.01 &&
            Math.abs(r.y - (hpTrough!.y - 1)) < 0.01 &&
            Math.abs(r.w - (variant.expectedHpW + 2)) < 0.01 &&
            Math.abs(r.h - 6) < 0.01,
        );
        expect(hpRim).toBeDefined();
        expect(hpRim!.alpha).toBeCloseTo(0.85, 5);

        const shRim = worldGfx.fillRects.find(
          (r) =>
            Math.abs(r.x - (shTrough!.x - 1)) < 0.01 &&
            Math.abs(r.y - (shTrough!.y - 1)) < 0.01 &&
            Math.abs(r.w - (variant.expectedShW + 2)) < 0.01 &&
            Math.abs(r.h - 5) < 0.01,
        );
        expect(shRim).toBeDefined();
        expect(
          shRim!.y + shRim!.h,
          `overhead compact shield rim and HP rim have 0.0px overlap (${variant.kind})`,
        ).toBeLessThanOrEqual(hpRim!.y + 1e-5);
        if (variant.kind === 'ash-warder') {
          expect(
            hpRim!.y + hpRim!.h,
            'overhead compact HP bar clears ash-warder Bulwark crown by >= 0.25px',
          ).toBeLessThanOrEqual(360 - variant.r - 7.10 - 0.25);
        }
        if (!tier.flashEnabled) {
          expect(shRim!.color).toBe(variant.offColor);
          expect(shRim!.alpha).toBeCloseTo(variant.offAlpha, 5);
        } else if (tier.flashIntensity === 1) {
          expect(shRim!.color).toBe(variant.onColor);
          expect(shRim!.alpha).toBeCloseTo(variant.onAlpha, 5);
        }

        expect(blendedContrastRatio(shRim!.color, shRim!.alpha, ASPHALT_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(blendedContrastRatio(shRim!.color, shRim!.alpha, LANE_HEX)).toBeGreaterThanOrEqual(3.0);

        const lumAsphalt = blendedLuminance(shRim!.color, shRim!.alpha, ASPHALT_HEX);
        const lumLane = blendedLuminance(shRim!.color, shRim!.alpha, LANE_HEX);
        if (prevLumAsphalt >= 0) {
          expect(lumAsphalt).toBeGreaterThan(prevLumAsphalt);
          expect(lumLane).toBeGreaterThan(prevLumLane);
        }
        prevLumAsphalt = lumAsphalt;
        prevLumLane = lumLane;
      }

      // 2. Flipped-below placement at top entry (y = 80) preserves Bulwark/slag-aegis clearance & compact shGap = 2 (0.0px rim overlap)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const expectedLayout = computeAsherBarLayout(
        80,
        variant.r,
        false,
        true,
        undefined,
        variant.kind === 'slag-aegis' ? 13 : 12,
      );
      expect(expectedLayout.flippedBelow).toBe(true);
      worldGfx.clear();
      s.drawAsher(worldGfx, { ...unit, y: 80 }, 270, 80, 80, 'elite');
      const flippedHp = worldGfx.fillRects.find((r) => r.color === 0x0c0e13)!;
      const flippedSh = worldGfx.fillRects.find((r) => r.color === variant.troughColor)!;
      const flippedHpRim = worldGfx.fillRects.find(
        (r) =>
          r.color === 0x94a3b8 &&
          Math.abs(r.x - (flippedHp.x - 1)) < 0.01 &&
          Math.abs(r.y - (flippedHp.y - 1)) < 0.01 &&
          Math.abs(r.w - (variant.expectedHpW + 2)) < 0.01 &&
          Math.abs(r.h - 6) < 0.01,
      );
      const flippedShRim = worldGfx.fillRects.find(
        (r) =>
          Math.abs(r.x - (flippedSh.x - 1)) < 0.01 &&
          Math.abs(r.y - (flippedSh.y - 1)) < 0.01 &&
          Math.abs(r.w - (variant.expectedShW + 2)) < 0.01 &&
          Math.abs(r.h - 5) < 0.01,
      );
      expect(flippedHpRim).toBeDefined();
      expect(flippedShRim).toBeDefined();
      expect(flippedSh.y).toBeCloseTo(expectedLayout.shY!, 5);
      expect(flippedHp.y).toBeCloseTo(expectedLayout.shY! + 3 + 2, 5);
      expect(
        flippedShRim!.y + flippedShRim!.h,
        `flipped-below compact shield rim and HP rim have 0.0px overlap (${variant.kind})`,
      ).toBeLessThanOrEqual(flippedHpRim!.y + 1e-5);

      // 3. Road edge clamping inside [ROAD_LEFT, ROAD_RIGHT]
      for (const edgeX of [ROAD_LEFT + 1, ROAD_RIGHT - 1]) {
        worldGfx.clear();
        s.drawAsher(worldGfx, { ...unit, x: edgeX }, edgeX, 360, 80, 'elite');
        const edgeSh = worldGfx.fillRects.find((r) => r.color === variant.troughColor)!;
        const edgeRim = worldGfx.fillRects.find(
          (r) => Math.abs(r.x - (edgeSh.x - 1)) < 0.01 && Math.abs(r.w - (edgeSh.w + 2)) < 0.01,
        )!;
        expect(edgeRim.x).toBeGreaterThanOrEqual(ROAD_LEFT);
        expect(edgeRim.x + edgeRim.w).toBeLessThanOrEqual(ROAD_RIGHT);
      }
    }

    // 4. kiln-ram enraged full-HP draws compact HP bar + 50% enrage threshold notch at activeCount = 80
    const kilnRam = makeAsher({
      id: 4003,
      kind: 'kiln-ram',
      archetype: 'crawler',
      x: 270,
      y: 360,
      radius: 17,
      hp: 120,
      maxHp: 120,
      armor: 14,
      shield: 0,
      maxShield: 0,
      enrage: { hpThresholdRatio: 0.5, speedMultiplier: 1.8 },
      enraged: true,
    });
    worldGfx.clear();
    s.drawAsher(worldGfx, kilnRam, 270, 360, 80, 'elite');
    const ramBarW = Math.max(28, Math.round(17 * 1.8)); // 31
    const ramTrough = worldGfx.fillRects.find((r) => r.color === 0x0c0e13);
    expect(ramTrough).toBeDefined();
    expect(ramTrough!.w).toBe(ramBarW);
    expect(ramTrough!.h).toBe(4);
    const enrageNotch = worldGfx.fillRects.find(
      (r) =>
        r.color === 0x06080c &&
        Math.abs(r.w - 1.5) < 0.01 &&
        Math.abs(r.h - 4) < 0.01 &&
        Math.abs(r.x - (ramTrough!.x + ramBarW * 0.5 - 0.75)) < 0.01,
    );
    expect(enrageNotch, '50% enrage threshold notch preserved on compact kiln-ram bar').toBeDefined();

    // 5. broken-shield full-HP slag-aegis (shield=0, maxShield=120, hp=24, maxHp=24) at activeCount = 80:
    //    renders compact glass-core HP bar (hpW = 22, barH = 4) with 0 shield bar
    const brokenSlagAegis = makeAsher({
      id: 4004,
      kind: 'slag-aegis',
      archetype: 'armored',
      x: 270,
      y: 360,
      radius: 20,
      hp: 24,
      maxHp: 24,
      shield: 0,
      maxShield: 120,
    });
    expect(shouldDrawEntityHealthBar(brokenSlagAegis, 'elite', 80)).toBe(true);
    worldGfx.clear();
    s.drawAsher(worldGfx, brokenSlagAegis, 270, 360, 80, 'elite');
    expect(worldGfx.strokePathCalls).toBe(0);
    const brokenHpTrough = worldGfx.fillRects.find((r) => r.color === 0x0c0e13);
    const brokenHpRim = worldGfx.fillRects.find(
      (r) => r.color === 0x94a3b8 && Math.abs(r.w - 24) < 0.01 && Math.abs(r.h - 6) < 0.01,
    );
    const brokenHpFill = worldGfx.fillRects.find(
      (r) => r.color === 0xf43f5e && Math.abs(r.h - 4) < 0.01,
    );
    const brokenShTroughs = worldGfx.fillRects.filter((r) => r.color === 0x0c1f2e);
    const brokenShFills = worldGfx.fillRects.filter(
      (r) => r.color === 0x38bdf8 && (r.h === 3 || r.h === 4),
    );
    expect(brokenHpTrough).toBeDefined();
    expect(brokenHpTrough!.w).toBe(22);
    expect(brokenHpTrough!.h).toBe(4);
    expect(brokenHpRim).toBeDefined();
    expect(brokenHpRim!.alpha).toBeCloseTo(0.85, 5);
    expect(brokenHpFill).toBeDefined();
    expect(brokenHpFill!.w).toBeCloseTo(22, 5);
    expect(brokenShTroughs.length).toBe(0);
    expect(brokenShFills.length).toBe(0);

    s.events.emit('shutdown');
  });

  it('keeps sparse (< 24) and Boss bars 100% pixel-identical, and compacts swarm_lod bars only on WebGL >= 24', () => {
    const { s, worldGfx } = createHarness();
    s.bossPresentation.reset();

    // 1. Sparse armored unit (activeCount = 23 < 24): legacy full-size profile
    const armored = makeAsher({
      id: 5001,
      kind: 'armored',
      archetype: 'armored',
      x: 270,
      y: 360,
      radius: 18,
      hp: 140,
      maxHp: 140,
      shield: 60,
      maxShield: 60,
    });
    const sparseLayout = computeAsherBarLayout(360, 18, false, true);
    worldGfx.clear();
    s.drawAsher(worldGfx, armored, 270, 360, 23, 'elite');
    const sparseBarW = Math.max(36, 18 * 2.25); // 40.5
    const sparseHp = worldGfx.fillRects.find((r) => r.color === 0x0c0e13)!;
    const sparseHpRim = worldGfx.fillRects.find(
      (r) => r.color === 0x94a3b8 && Math.abs(r.w - (sparseBarW + 3)) < 0.01 && Math.abs(r.h - 9) < 0.01,
    )!;
    const sparseSh = worldGfx.fillRects.find((r) => r.color === 0x0c1f2e)!;
    expect(sparseHp.w).toBeCloseTo(sparseBarW, 5);
    expect(sparseHp.h).toBe(6);
    expect(sparseHp.y).toBeCloseTo(sparseLayout.barY, 5);
    expect(sparseHpRim.alpha).toBeCloseTo(0.85, 5);
    expect(sparseSh.h).toBe(4);
    expect(sparseSh.y).toBeCloseTo(sparseLayout.shY!, 5);

    // 2. Boss unit at activeCount = 200 (with top boss bar hidden): legacy Boss profile (barH = 8, 1.5px rim)
    const boss = makeAsher({
      id: 5002,
      kind: 'tidebringer-ironspine',
      archetype: 'warden',
      isBoss: true,
      x: 270,
      y: 360,
      radius: 24,
      hp: 1000,
      maxHp: 1000,
      shield: 200,
      maxShield: 200,
    });
    worldGfx.clear();
    s.drawAsher(worldGfx, boss, 270, 360, 200, 'elite');
    const bossHp = worldGfx.fillRects.find((r) => r.color === 0x0c0e13)!;
    const bossSh = worldGfx.fillRects.find((r) => r.color === 0x0c1f2e)!;
    expect(bossHp.h).toBe(8);
    expect(bossSh.h).toBe(4);
    const bossHpRim = worldGfx.fillRects.find(
      (r) => r.color === 0x94a3b8 && Math.abs(r.h - 11) < 0.01 && Math.abs(r.w - (bossHp.w + 3)) < 0.01,
    );
    expect(bossHpRim, 'Boss keeps 1.5px rim @ 0.85 even at activeCount=200').toBeDefined();
    expect(bossHpRim!.alpha).toBeCloseTo(0.85, 5);

    // 3. swarm_lod damaged grunt: WebGL >= 24 uses compact barW = max(24, round(r*1.75)) + 1px rim @ 0.85;
    //    WebGL < 24 and Canvas2D remain unchanged
    const smallCrawler = makeAsher({
      id: 5003,
      kind: 'crawler',
      archetype: 'crawler',
      x: 270,
      y: 260,
      radius: 12,
      hp: 30,
      maxHp: 60,
      armor: 0,
      shield: 0,
      maxShield: 0,
    });

    // WebGL >= 24 (r = 12 -> hard floor barW = 24, 50% HP fill = 12px)
    worldGfx.clear();
    s.drawAsher(worldGfx, smallCrawler, 270, 260, 80, 'swarm_lod');
    expect(worldGfx.strokePathCalls).toBe(0);
    const lodDenseTrough = worldGfx.fillRects.find((r) => r.color === 0x06080c && r.h === 4)!;
    const lodDenseRim = worldGfx.fillRects.find(
      (r) => r.color === 0x94a3b8 && Math.abs(r.w - 26) < 0.01 && Math.abs(r.h - 6) < 0.01,
    )!;
    const lodDenseFill = worldGfx.fillRects.find((r) => r.color === 0xf97316 && r.h === 4)!;
    expect(lodDenseTrough.w).toBe(24);
    expect(lodDenseRim.alpha).toBeCloseTo(0.85, 5);
    expect(lodDenseFill.w).toBeCloseTo(12, 5);
    expectRimWcagOverBulwarkAuras(lodDenseRim.color, lodDenseRim.alpha, 'swarm_lod compact hpRim');

    // WebGL < 24 (r = 12 -> legacy barW = 28, 1.5px rim @ 0.85)
    worldGfx.clear();
    s.drawAsher(worldGfx, smallCrawler, 270, 260, 23, 'swarm_lod');
    const lodSparseTrough = worldGfx.fillRects.find((r) => r.color === 0x06080c && r.h === 4)!;
    const lodSparseRim = worldGfx.fillRects.find(
      (r) => r.color === 0x94a3b8 && Math.abs(r.w - 31) < 0.01 && Math.abs(r.h - 7) < 0.01,
    )!;
    expect(lodSparseTrough.w).toBe(28);
    expect(lodSparseRim.alpha).toBeCloseTo(0.85, 5);

    // Canvas2D (!hasFastTri) >= 24: legacy barW = 28, strokeRect 0x94a3b8 @ 0.85 inset by 0.5*lineWidth
    const c2d = makeCanvas2DGraphics();
    s.drawAsher(c2d, smallCrawler, 270, 260, 80, 'swarm_lod');
    const c2dRim = c2d.strokeRects.find((r) => r.color === 0x94a3b8)!;
    expect(c2dRim).toBeDefined();
    expect(c2dRim.w).toBe(29); // inset by 0.5*1px each side so outer ink = barW(28)+2 = 30
    expect(c2dRim.w + c2dRim.width).toBeCloseTo(30, 5);
    expect(c2dRim.alpha).toBeCloseTo(0.85, 5);

    // 4. Non-finite activeCount (+Infinity, -Infinity, NaN) fail-safe to sparse bar profile
    //    identically to shouldDrawEntityHealthBar
    for (const nonFiniteCount of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN]) {
      expect(shouldDrawEntityHealthBar(armored, 'elite', nonFiniteCount)).toBe(true);
      worldGfx.clear();
      s.drawAsher(worldGfx, armored, 270, 360, nonFiniteCount, 'elite');
      const nfHp = worldGfx.fillRects.find((r) => r.color === 0x0c0e13)!;
      const nfHpRim = worldGfx.fillRects.find(
        (r) => r.color === 0x94a3b8 && Math.abs(r.w - (sparseBarW + 3)) < 0.01 && Math.abs(r.h - 9) < 0.01,
      );
      const nfSh = worldGfx.fillRects.find((r) => r.color === 0x0c1f2e)!;
      expect(nfHp.w).toBeCloseTo(sparseBarW, 5);
      expect(nfHp.h).toBe(6);
      expect(nfHp.y).toBeCloseTo(sparseLayout.barY, 5);
      expect(
        nfHpRim,
        `full-detail sparse rim expected for activeCount=${String(nonFiniteCount)}`,
      ).toBeDefined();
      expect(nfHpRim!.alpha).toBeCloseTo(0.85, 5);
      expect(nfSh.h).toBe(4);
      expect(nfSh.y).toBeCloseTo(sparseLayout.shY!, 5);

      expect(shouldDrawEntityHealthBar(smallCrawler, 'swarm_lod', nonFiniteCount)).toBe(true);
      worldGfx.clear();
      s.drawAsher(worldGfx, smallCrawler, 270, 260, nonFiniteCount, 'swarm_lod');
      const nfLodTrough = worldGfx.fillRects.find((r) => r.color === 0x06080c && r.h === 4)!;
      const nfLodRim = worldGfx.fillRects.find(
        (r) => r.color === 0x94a3b8 && Math.abs(r.w - 31) < 0.01 && Math.abs(r.h - 7) < 0.01,
      );
      expect(nfLodTrough.w).toBe(28);
      expect(
        nfLodRim,
        `swarm_lod sparse rim expected for activeCount=${String(nonFiniteCount)}`,
      ).toBeDefined();
      expect(nfLodRim!.alpha).toBeCloseTo(0.85, 5);
    }

    s.events.emit('shutdown');
  });

  it('[Spot-Check #1] Canvas2D full-detail (compact dense & sparse) and swarm_lod strokeRect inset matches WebGL outer ink with 0.0px shield overlap and 0.0px ROAD_LEFT/ROAD_RIGHT bleed', () => {
    const { s, worldGfx } = createHarness();
    s.bossPresentation.reset();

    const shieldedVariants = [
      makeAsher({
        id: 6001,
        kind: 'armored',
        archetype: 'armored',
        radius: 18,
        hp: 120,
        maxHp: 140,
        shield: 40,
        maxShield: 60,
      }),
      makeAsher({
        id: 6002,
        kind: 'slag-aegis',
        archetype: 'armored',
        radius: 20,
        hp: 24,
        maxHp: 24,
        shield: 90,
        maxShield: 120,
      }),
      makeAsher({
        id: 6003,
        kind: 'ash-warder',
        archetype: 'armored',
        radius: 18,
        hp: 140,
        maxHp: 140,
        shield: 45,
        maxShield: 60,
      }),
    ];

    for (const activeCount of [80, 10]) {
      const isCompact = activeCount >= DENSE_ELITE_HP_BAR_DECLUTTER_THRESHOLD;
      const expectedRimPad = isCompact ? 1 : 1.5;

      for (const unit of shieldedVariants) {
        const shTroughColor = unit.kind === 'ash-warder' ? 0x0c2422 : 0x0c1f2e;
        for (const placement of [
          { label: 'overhead-center', x: 270, y: 360, expectedFlipped: false },
          { label: 'overhead-ROAD_LEFT', x: ROAD_LEFT + 1, y: 360, expectedFlipped: false },
          { label: 'overhead-ROAD_RIGHT', x: ROAD_RIGHT - 1, y: 360, expectedFlipped: false },
          { label: 'flippedBelow-ROAD_LEFT', x: ROAD_LEFT + 1, y: 80, expectedFlipped: true },
          { label: 'flippedBelow-ROAD_RIGHT', x: ROAD_RIGHT - 1, y: 80, expectedFlipped: true },
        ]) {
          const sampleUnit = { ...unit, x: placement.x, y: placement.y };
          const layout = computeAsherBarLayout(
            placement.y,
            unit.radius,
            false,
            true,
            undefined,
            unit.kind === 'slag-aegis' ? 13 : unit.kind === 'ash-warder' ? 12 : 8,
          );
          expect(layout.flippedBelow, `${unit.kind} ${placement.label}`).toBe(placement.expectedFlipped);

          // Reference WebGL outer rim
          worldGfx.clear();
          s.drawAsher(worldGfx, sampleUnit, placement.x, placement.y, activeCount, 'elite');
          const webglHpTrough = worldGfx.fillRects.find((r) => r.color === 0x0c0e13)!;
          const webglHpRim = worldGfx.fillRects.find(
            (r) =>
              r.color === 0x94a3b8 &&
              Math.abs(r.x - (webglHpTrough.x - expectedRimPad)) < 0.01 &&
              Math.abs(r.y - (webglHpTrough.y - expectedRimPad)) < 0.01,
          )!;
          expect(webglHpRim, `WebGL rim ${unit.kind} count=${activeCount} ${placement.label}`).toBeDefined();

          // Canvas2D (!fillTriangle) strokeRect outer ink
          const c2d = makeCanvas2DGraphics();
          s.drawAsher(c2d, sampleUnit, placement.x, placement.y, activeCount, 'elite');
          const c2dHpStroke = c2d.strokeRects.find((r) => r.color === 0x94a3b8)!;
          const c2dShTrough = c2d.fillRects.find((r) => r.color === shTroughColor)!;
          const c2dShRim = c2d.fillRects.find(
            (r) =>
              Math.abs(r.x - (c2dShTrough.x - expectedRimPad)) < 0.01 &&
              Math.abs(r.y - (c2dShTrough.y - 1)) < 0.01 &&
              Math.abs(r.w - (c2dShTrough.w + expectedRimPad * 2)) < 0.01 &&
              Math.abs(r.h - (c2dShTrough.h + 2)) < 0.01,
          )!;
          expect(c2dHpStroke, `C2D strokeRect ${unit.kind} count=${activeCount} ${placement.label}`).toBeDefined();
          expect(c2dShRim, `C2D shRim ${unit.kind} count=${activeCount} ${placement.label}`).toBeDefined();
          expect(c2dHpStroke.width).toBeCloseTo(expectedRimPad, 5);

          const outerLeft = c2dHpStroke.x - c2dHpStroke.width * 0.5;
          const outerTop = c2dHpStroke.y - c2dHpStroke.width * 0.5;
          const outerRight = c2dHpStroke.x + c2dHpStroke.w + c2dHpStroke.width * 0.5;
          const outerBottom = c2dHpStroke.y + c2dHpStroke.h + c2dHpStroke.width * 0.5;

          // 1. Matches WebGL outer rim to 0.0px
          expect(outerLeft, `${unit.kind} count=${activeCount} ${placement.label} outerLeft`).toBeCloseTo(webglHpRim.x, 5);
          expect(outerTop, `${unit.kind} count=${activeCount} ${placement.label} outerTop`).toBeCloseTo(webglHpRim.y, 5);
          expect(outerRight, `${unit.kind} count=${activeCount} ${placement.label} outerRight`).toBeCloseTo(webglHpRim.x + webglHpRim.w, 5);
          expect(outerBottom, `${unit.kind} count=${activeCount} ${placement.label} outerBottom`).toBeCloseTo(webglHpRim.y + webglHpRim.h, 5);

          // 2. Zero overlap into shield rim (both overhead & flippedBelow)
          expect(
            outerTop,
            `${unit.kind} count=${activeCount} ${placement.label}: HP strokeRect outer top >= shRim bottom`,
          ).toBeGreaterThanOrEqual(c2dShRim.y + c2dShRim.h - 1e-5);

          // 3. Strictly inside [ROAD_LEFT, ROAD_RIGHT]
          expect(
            outerLeft,
            `${unit.kind} count=${activeCount} ${placement.label}: HP strokeRect outer left >= ROAD_LEFT`,
          ).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-5);
          expect(
            outerRight,
            `${unit.kind} count=${activeCount} ${placement.label}: HP strokeRect outer right <= ROAD_RIGHT`,
          ).toBeLessThanOrEqual(ROAD_RIGHT + 1e-5);
        }
      }
    }

    // 4. swarm_lod Canvas2D near ROAD_LEFT and ROAD_RIGHT: strokeRect outer ink matches dark trough fillRect [barX - 1, barX + barW + 1] x [barY - 1, barY + barH + 1]
    const lodCrawler = makeAsher({
      id: 6004,
      kind: 'crawler',
      archetype: 'crawler',
      radius: 12,
      hp: 30,
      maxHp: 60,
      armor: 0,
      shield: 0,
      maxShield: 0,
    });
    for (const edgeX of [ROAD_LEFT + 1, 270, ROAD_RIGHT - 1]) {
      const c2d = makeCanvas2DGraphics();
      s.drawAsher(c2d, { ...lodCrawler, x: edgeX, y: 260 }, edgeX, 260, 80, 'swarm_lod');
      const backing = c2d.fillRects.find((r) => r.color === 0x06080c && r.h === 6)!;
      const stroke = c2d.strokeRects.find((r) => r.color === 0x94a3b8)!;
      expect(backing).toBeDefined();
      expect(stroke).toBeDefined();
      const outerLeft = stroke.x - stroke.width * 0.5;
      const outerTop = stroke.y - stroke.width * 0.5;
      const outerRight = stroke.x + stroke.w + stroke.width * 0.5;
      const outerBottom = stroke.y + stroke.h + stroke.width * 0.5;
      expect(outerLeft, `swarm_lod C2D x=${edgeX} outerLeft matches backing`).toBeCloseTo(backing.x, 5);
      expect(outerTop, `swarm_lod C2D x=${edgeX} outerTop matches backing`).toBeCloseTo(backing.y, 5);
      expect(outerRight, `swarm_lod C2D x=${edgeX} outerRight matches backing`).toBeCloseTo(backing.x + backing.w, 5);
      expect(outerBottom, `swarm_lod C2D x=${edgeX} outerBottom matches backing`).toBeCloseTo(backing.y + backing.h, 5);
      expect(outerLeft).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-5);
      expect(outerRight).toBeLessThanOrEqual(ROAD_RIGHT + 1e-5);
    }

    s.events.emit('shutdown');
  });

  it('[Spot-Check #2] shouldDrawEntityHealthBar gates swarm_lod shieldDamaged with SWARM_LOD_HP_BAR_MIN_Y', () => {
    expect(SWARM_LOD_HP_BAR_MIN_Y).toBe(150);

    // Broken-shield full-HP swarm_lod fodder (shield=0 < maxShield=30, hp===maxHp)
    const highY = makeAsher({
      id: 6101,
      kind: 'crawler',
      archetype: 'crawler',
      y: 120,
      hp: 60,
      maxHp: 60,
      armor: 0,
      shield: 0,
      maxShield: 30,
    });
    expect(
      shouldDrawEntityHealthBar(highY, 'swarm_lod', 80),
      'swarm_lod shieldDamaged at y=120 < SWARM_LOD_HP_BAR_MIN_Y must be suppressed',
    ).toBe(false);
    expect(
      shouldDrawEntityHealthBar({ ...highY, y: SWARM_LOD_HP_BAR_MIN_Y - 1 }, 'swarm_lod', 80),
      'swarm_lod shieldDamaged at y=149 < SWARM_LOD_HP_BAR_MIN_Y must be suppressed',
    ).toBe(false);
    expect(
      shouldDrawEntityHealthBar({ ...highY, y: SWARM_LOD_HP_BAR_MIN_Y }, 'swarm_lod', 80),
      'swarm_lod shieldDamaged at y=150 === SWARM_LOD_HP_BAR_MIN_Y must draw',
    ).toBe(true);
    expect(
      shouldDrawEntityHealthBar({ ...highY, y: 160 }, 'swarm_lod', 80),
      'swarm_lod shieldDamaged at y=160 >= SWARM_LOD_HP_BAR_MIN_Y must draw',
    ).toBe(true);
  });
});
