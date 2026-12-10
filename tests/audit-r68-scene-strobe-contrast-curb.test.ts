import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  type AccessibilitySettings,
  type DamageNumberPool,
  type EntityLodTier,
  type GraphicsLike,
  type KillClusterOutput,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  type Asher,
  type SimEvent,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.3.1 Exact Float & 8-Bit Compositing Helpers
// ---------------------------------------------------------------------------

const BACKING_DARK_HEX = 0x0d1015;
const MAX_THROTTLED_DELTA_L = 0.09;
const MIN_WCAG_CR = 3.05;
const WARDER_AURA_PEAK_HEX = 0x67e8f9;
const WARDER_AURA_PEAK_ALPHA = 0.14;

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLum(rgb: RgbTuple): number {
  return (
    0.2126 * srgbToLinear(rgb[0]) +
    0.7152 * srgbToLinear(rgb[1]) +
    0.0722 * srgbToLinear(rgb[2])
  );
}

function contrastRatioRgb(a: RgbTuple, b: RgbTuple): number {
  const la = rgbLum(a);
  const lb = rgbLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function blendFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

interface BgSurface {
  readonly label: string;
  readonly lightBg: boolean;
  readonly f: RgbTuple;
  readonly b8: RgbTuple;
}

function buildFourContrastSurfaces(): readonly BgSurface[] {
  const slate = unpackHex(0x4e5460);
  const warder = unpackHex(WARDER_AURA_PEAK_HEX);
  const w2f = blendFloat(warder, WARDER_AURA_PEAK_ALPHA, blendFloat(warder, WARDER_AURA_PEAK_ALPHA, slate));
  const w28 = blend8Bit(warder, WARDER_AURA_PEAK_ALPHA, blend8Bit(warder, WARDER_AURA_PEAK_ALPHA, slate));
  return [
    { label: '#4e5460', lightBg: false, f: slate, b8: slate },
    { label: '#4e5460+2xWarderON', lightBg: true, f: w2f, b8: w28 },
    { label: '#bc8025', lightBg: true, f: unpackHex(0xbc8025), b8: unpackHex(0xbc8025) },
    { label: '#fffdf7', lightBg: true, f: unpackHex(0xfffdf7), b8: unpackHex(0xfffdf7) },
  ];
}

function buildStrobeSurfaces(): readonly BgSurface[] {
  const baseHexes = [
    0x181c23,
    0x1e2027,
    0x25282f,
    0x2f343e,
    0x333845,
    0x464b56,
    0x4e5460,
    0xbc8025,
  ] as const;
  const out: BgSurface[] = [];
  const warder = unpackHex(WARDER_AURA_PEAK_HEX);
  for (const hex of baseHexes) {
    const rgb = unpackHex(hex);
    out.push({ label: `#${hex.toString(16)}`, lightBg: hex === 0xbc8025, f: rgb, b8: rgb });
    const w2f = blendFloat(warder, WARDER_AURA_PEAK_ALPHA, blendFloat(warder, WARDER_AURA_PEAK_ALPHA, rgb));
    const w28 = blend8Bit(warder, WARDER_AURA_PEAK_ALPHA, blend8Bit(warder, WARDER_AURA_PEAK_ALPHA, rgb));
    out.push({ label: `#${hex.toString(16)}+2xWarderON`, lightBg: true, f: w2f, b8: w28 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Recording WebGL Graphics Spy & Exact Multi-Layer Raster Audit
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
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
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

function measureMaxRasterDeltaL(
  tris: readonly RecordedTri[],
  bgs: readonly BgSurface[],
  stepPx = 1.5,
): { readonly maxFloat: number; readonly max8Bit: number; readonly worstLabel: string } {
  if (tris.length === 0) {
    return { maxFloat: 0, max8Bit: 0, worstLabel: 'none' };
  }
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  const samplePts: Array<{ x: number; y: number }> = [];
  for (const t of tris) {
    samplePts.push({ x: (t.x0 + t.x1 + t.x2) / 3, y: (t.y0 + t.y1 + t.y2) / 3 });
  }
  for (let y = minY + 0.35; y <= maxY; y += stepPx) {
    for (let x = minX + 0.35; x <= maxX; x += stepPx) {
      samplePts.push({ x, y });
    }
  }
  const sigMap = new Map<string, readonly RecordedTri[]>();
  for (const pt of samplePts) {
    const hits: RecordedTri[] = [];
    for (const t of tris) {
      if (pointInTri(pt.x, pt.y, t)) {
        hits.push(t);
      }
    }
    if (hits.length === 0) continue;
    hits.sort((a, b) => a.order - b.order);
    let sig = '';
    for (const h of hits) {
      sig += `${h.color}:${h.alpha.toFixed(4)}|`;
    }
    if (!sigMap.has(sig)) {
      sigMap.set(sig, hits);
    }
  }
  let maxFloat = 0;
  let max8Bit = 0;
  let worstLabel = 'none';
  for (const bg of bgs) {
    const baseF = rgbLum(bg.f);
    const base8 = rgbLum(bg.b8);
    for (const hits of sigMap.values()) {
      let cf = bg.f;
      let c8 = bg.b8;
      for (const h of hits) {
        const fg = unpackHex(h.color);
        cf = blendFloat(fg, h.alpha, cf);
        c8 = blend8Bit(fg, h.alpha, c8);
      }
      const dF = Math.abs(rgbLum(cf) - baseF);
      const d8 = Math.abs(rgbLum(c8) - base8);
      if (dF > maxFloat) {
        maxFloat = dF;
        worstLabel = `${bg.label} layers=${hits.length}`;
      }
      if (d8 > max8Bit) {
        max8Bit = d8;
      }
    }
  }
  return { maxFloat, max8Bit, worstLabel };
}

class R68RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public opSeq = 0;
  public strokePathCalls = 0;
  public strokeRectCalls = 0;
  public fillPathCalls = 0;
  public readonly triangles: RecordedTri[] = [];
  public readonly fillRects: RecordedRect[] = [];

  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public clear(): this {
    this.opSeq = 0;
    this.strokePathCalls = 0;
    this.strokeRectCalls = 0;
    this.fillPathCalls = 0;
    this.triangles.length = 0;
    this.fillRects.length = 0;
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(): this { return this; }
  public fillRect(x: number, y: number, w: number, h: number): this {
    if (this.fillAlpha <= 0 || w <= 0 || h <= 0) return this;
    const order = this.opSeq++;
    this.fillRects.push({ order, x, y, w, h, color: this.fillColor, alpha: this.fillAlpha });
    this.fillTriangle(x, y, x + w, y, x + w, y + h);
    this.fillTriangle(x, y, x + w, y + h, x, y + h);
    return this;
  }
  public strokeRect(): this {
    this.strokeRectCalls += 1;
    return this;
  }
  public fillTriangle(
    x0: number, y0: number, x1: number, y1: number, x2: number, y2: number,
  ): this {
    if (this.fillAlpha <= 0) return this;
    this.triangles.push({
      order: this.opSeq++,
      x0, y0, x1, y1, x2, y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
    return this;
  }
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

interface RecordedCanvas2DStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

class R68Canvas2DFallbackGraphics {
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public readonly strokes: RecordedCanvas2DStroke[] = [];

  public setDepth(): this { return this; }
  public setScrollFactor(): this { return this; }
  public clear(): this {
    this.opSeq = 0;
    this.strokes.length = 0;
    return this;
  }
  public fillStyle(): this { return this; }
  public lineStyle(width: number, color: number, alpha = 1): this {
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(): this { return this; }
  public strokeRect(): this { return this; }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public strokePath(): this {
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
    });
    return this;
  }
  public fillPath(): this { return this; }
  public generateTexture(): this { return this; }
  public destroy(): void {}
}

function assertBackedContrastAndMonotonicity(
  label: string,
  offBackAlpha: number,
  offFgColor: number,
  offFgAlpha: number,
  onBackAlpha: number,
  onFgColor: number,
  onFgAlpha: number,
  surfaces: readonly BgSurface[],
): void {
  const bkRgb = unpackHex(BACKING_DARK_HEX);
  const offRgb = unpackHex(offFgColor);
  const onRgb = unpackHex(onFgColor);
  for (const bg of surfaces) {
    const bkOffF = blendFloat(bkRgb, offBackAlpha, bg.f);
    const bkOff8 = blend8Bit(bkRgb, offBackAlpha, bg.b8);
    const fgOffF = blendFloat(offRgb, offFgAlpha, bkOffF);
    const fgOff8 = blend8Bit(offRgb, offFgAlpha, bkOff8);

    const bkOnF = blendFloat(bkRgb, onBackAlpha, bg.f);
    const bkOn8 = blend8Bit(bkRgb, onBackAlpha, bg.b8);
    const fgOnF = blendFloat(onRgb, onFgAlpha, bkOnF);
    const fgOn8 = blend8Bit(onRgb, onFgAlpha, bkOn8);

    expect(
      contrastRatioRgb(fgOffF, bkOffF),
      `${label} OFF float CR(fg,bk) over ${bg.label} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      contrastRatioRgb(fgOff8, bkOff8),
      `${label} OFF 8-bit CR(fg,bk) over ${bg.label} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      contrastRatioRgb(fgOnF, bkOnF),
      `${label} ON float CR(fg,bk) over ${bg.label} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    expect(
      contrastRatioRgb(fgOn8, bkOn8),
      `${label} ON 8-bit CR(fg,bk) over ${bg.label} >= ${MIN_WCAG_CR}`,
    ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

    if (bg.lightBg) {
      expect(
        contrastRatioRgb(bkOffF, bg.f),
        `${label} OFF float CR(bk,bg) over ${bg.label} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      expect(
        contrastRatioRgb(bkOff8, bg.b8),
        `${label} OFF 8-bit CR(bk,bg) over ${bg.label} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      expect(
        contrastRatioRgb(bkOnF, bg.f),
        `${label} ON float CR(bk,bg) over ${bg.label} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
      expect(
        contrastRatioRgb(bkOn8, bg.b8),
        `${label} ON 8-bit CR(bk,bg) over ${bg.label} >= ${MIN_WCAG_CR}`,
      ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
    }

    expect(
      rgbLum(fgOnF),
      `${label} float Flash monotonicity over ${bg.label}`,
    ).toBeGreaterThanOrEqual(rgbLum(fgOffF) - 1e-9);
    expect(
      rgbLum(fgOn8),
      `${label} 8-bit Flash monotonicity over ${bg.label}`,
    ).toBeGreaterThanOrEqual(rgbLum(fgOff8) - 1e-9);
  }
}

// ---------------------------------------------------------------------------
// Headless Phaser Scene Harness
// ---------------------------------------------------------------------------

const { MockSceneBase } = vi.hoisted(() => {
  class Emitter {
    private readonly map = new Map<string, Array<(...args: unknown[]) => void>>();
    public on(ev: string, fn: (...args: unknown[]) => void): this {
      const list = this.map.get(ev) ?? [];
      list.push(fn);
      this.map.set(ev, list);
      return this;
    }
    public once(ev: string, fn: (...args: unknown[]) => void): this { return this.on(ev, fn); }
    public off(ev: string, fn?: (...args: unknown[]) => void): this {
      if (!fn) { this.map.delete(ev); return this; }
      const list = this.map.get(ev);
      if (list) this.map.set(ev, list.filter((f) => f !== fn));
      return this;
    }
    public emit(ev: string, ...args: unknown[]): boolean {
      const list = this.map.get(ev);
      if (!list) return false;
      for (const fn of [...list]) fn(...args);
      return true;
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
    public setColor(): this { return this; }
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
    public readonly time = { now: 1000 };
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

interface ImpactRingSlot {
  active: boolean;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  color: number;
  alpha: number;
  elapsedMs: number;
  lifeMs: number;
  bright: boolean;
}

interface BlastBandSlot {
  active: boolean;
  leftX: number;
  rightX: number;
  startY: number;
  endY: number;
  elapsedMs: number;
  lifeMs: number;
  bright?: boolean;
}

interface ChainSweepSlot {
  active: boolean;
  tier: 'sweep' | 'collapse';
  x: number;
  y: number;
  spanRadius: number;
  ringAlpha: number;
  bright: boolean;
  pointCount: number;
  xs: Float64Array;
  ys: Float64Array;
  elapsedMs: number;
  lifeMs: number;
}

interface AegisDeflectedBoltSlot {
  active: boolean;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  elapsedMs: number;
  durationMs: number;
  bright: boolean;
  impactBrightEvaluated?: boolean;
  impactBright?: boolean;
}

interface R68SceneAccess {
  sim: SimState;
  worldGfx: R68RecordingGraphics;
  fxGfx: R68RecordingGraphics;
  hudGfx: R68RecordingGraphics;
  accessibility: AccessibilitySettings;
  aimX: number;
  aimY: number;
  visualTimeMs: number;
  bossBarBoundsApplied: boolean;
  bossLawBadgeVisible: boolean;
  bossLawSweepMs: number;
  bossLawSweepBright: boolean;
  bossLawSweepBrightCooldownMs: number;
  overheatUnlockReticleMs: number;
  overheatUnlockBrightCooldownMs: number;
  hitImpactRingBrightCooldownMs: number;
  aegisDeflectedBoltBrightCooldownMs: number;
  aegisDeflectedBoltClockMs: number;
  aegisDeflectedBoltActiveCount: number;
  aegisDeflectedBolts: AegisDeflectedBoltSlot[];
  aegisDischargeFlashMs: number;
  aegisDischargeBrightCooldownMs: number;
  aegisDischargeFlashBright: boolean;
  breachFlashMs: number;
  redlineEnterFlashMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  bannerTimerMs: number;
  bannerLabel: { setVisible: (v: boolean) => void };
  onboardingHintMs: number;
  onboardingHintLabel: { setVisible: (v: boolean) => void };
  onboardingFlow: { syncExternalProgress: (p: { completed: boolean }) => boolean };
  particles: Array<{ active: boolean }>;
  impactRings: ImpactRingSlot[];
  blastBands: BlastBandSlot[];
  chainSweeps: ChainSweepSlot[];
  damageNumberPool: DamageNumberPool;
  hordeSpecialFx: {
    reset: () => void;
    update: (dtMs: number, a11y: AccessibilitySettings) => void;
    triggerSpitterAttack: (
      sx: number,
      sy: number,
      tx: number,
      ty: number,
      a11y: AccessibilitySettings,
      variant?: 'acid' | 'heat',
    ) => void;
    getActiveSpitsView: () =>
      ReadonlyArray<{
        bright: boolean;
        trailAlpha: number;
        muzzleAlpha: number;
        headX: number;
        headY: number;
      }>;
  };
  renderInterp: { snap: (sim: SimState) => void };
  lookupAsherPosition: (targetId: string) => {
    readonly x: number;
    readonly y: number;
    readonly entityTopClearancePx?: number | undefined;
    readonly entityBottomClearancePx?: number | undefined;
    readonly entityBarHalfWidthPx?: number | undefined;
  } | null;
  writeNonBossBarClearances: (
    asher: Asher | null,
    renderX: number,
    renderY: number,
    out: {
      entityTopClearancePx?: number | undefined;
      entityBottomClearancePx?: number | undefined;
      entityBarHalfWidthPx?: number | undefined;
    },
  ) => void;
  spawnAegisDeflectedBolt: (sx: number, sy: number, tx: number, ty: number) => boolean;
  updateAegisDeflectedBolts: (dtMs: number) => void;
  drawAegisDeflectedBolts: (fx: R68RecordingGraphics, flashVisible: boolean) => void;
  resetAegisDeflectedBolts: () => void;
  spawnImpactRing: (
    x: number, y: number, r0: number, r1: number, color: number, lifeMs: number, alpha?: number, bright?: boolean,
  ) => void;
  spawnBlastBand: (
    leftX: number, rightX: number, startY: number, endY: number, lifeMs: number, bright?: boolean,
  ) => void;
  spawnChainSweep: (cluster: KillClusterOutput) => void;
  drawHordeSpecialFx: (fx: R68RecordingGraphics, flashVisible: boolean) => void;
  drawTurret: (g: R68RecordingGraphics, fx: R68RecordingGraphics, angle: number, recoil: number) => void;
  drawTetherAnchorHalo: (
    g: R68RecordingGraphics, asher: Asher, drawX: number, drawY: number, flashVisible: boolean,
  ) => void;
  drawBossGroundLayer: (
    g: R68RecordingGraphics,
    asher: Asher,
    renderX: number,
    renderY: number,
    flashVisible: boolean,
    renderAlpha?: number,
    corridorLaneX?: number,
    partingIntensity?: number,
    escortCandidates?: readonly Asher[],
  ) => void;
  drawAsher: (
    g: R68RecordingGraphics,
    asher: Asher,
    renderX?: number,
    renderY?: number,
    activeCount?: number,
    lodTier?: EntityLodTier,
    skipGroundAura?: boolean,
  ) => void;
  updateVisualEffects: (
    rawDtMs: number, effDtMs: number, frozenDtMs: number, strobeCooldownDtMs?: number,
  ) => void;
  consumeSimEvents: (events: readonly SimEvent[]) => boolean;
  renderWorld: (alpha?: number) => void;
  resetTransientWorldFxPools: () => void;
  enterUpgradePhase: () => void;
  freezeEndPhaseVisuals: (endPhase: 'victory' | 'defeat') => void;
  startNewRun: (seed?: number) => void;
  events: { emit: (ev: string, ...args: unknown[]) => void };
}

const activeScenes: AshtideScene[] = [];

function mountHarness(): { readonly scene: AshtideScene; readonly s: R68SceneAccess } {
  const scene = new AshtideScene();
  scene.create();
  activeScenes.push(scene);
  const s = scene as unknown as R68SceneAccess;
  s.worldGfx = new R68RecordingGraphics();
  s.fxGfx = new R68RecordingGraphics();
  s.hudGfx = new R68RecordingGraphics();
  s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
  s.sim.phase = 'combat';
  s.sim.ashers = [];
  s.sim.projectiles = [];
  s.sim.deployables = [];
  s.sim.burnZones = [];
  s.sim.painShackles = [];
  s.sim.vacuumLanes = [];
  s.sim.tideState.pendingSpawns = [];
  s.sim.tick = 100;
  s.sim.turret.fireCooldown = 9999;
  s.sim.turret.heat = 0;
  s.sim.turret.overheated = false;
  s.sim.turret.inRedlineZone = false;
  s.bannerTimerMs = 0;
  s.bannerLabel.setVisible(false);
  s.onboardingHintMs = 0;
  s.onboardingHintLabel.setVisible(false);
  s.onboardingFlow.syncExternalProgress({ completed: true });
  s.muzzleFlash.remainingMs = 0;
  s.aimX = TURRET_X;
  s.aimY = 180;
  s.bossBarBoundsApplied = false;
  s.bossLawBadgeVisible = false;
  s.resetTransientWorldFxPools();
  s.resetAegisDeflectedBolts();
  s.renderInterp.snap(s.sim);
  return { scene, s };
}

function makeAsher(overrides: Partial<Asher> = {}): Asher {
  return {
    id: 6801,
    kind: 'ash-dragger',
    name: '拖行者',
    archetype: 'crawler',
    isBoss: false,
    x: 270,
    y: 360,
    vx: 0,
    vy: 0,
    radius: 12,
    hp: 40,
    maxHp: 80,
    shield: 0,
    maxShield: 0,
    armor: 0,
    hardness: 0.2,
    speed: 60,
    contactDamage: 10,
    reward: 8,
    formIndex: 0,
    hitFlashMs: 0,
    entranceComplete: true,
    ...overrides,
  };
}

describe('R68 Scene Strobe, Contrast Backing & Curb Bar Clearance Audit', () => {
  const fourSurfaces = buildFourContrastSurfaces();
  const strobeSurfaces = buildStrobeSurfaces();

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
    while (activeScenes.length > 0) {
      activeScenes.pop()!.events.emit('shutdown');
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // -------------------------------------------------------------------------
  // 1. [R68-NEW-F2a · P1] #14 Aegis Deflected Bolt 5.88 Hz Double-Flash & Hitstop Lockstep
  // -------------------------------------------------------------------------
  describe('[R68-NEW-F2a · P1] #14 Aegis Deflected Bolt Hitstop Lockstep & <= 3/sec Sliding Window', () => {
    it('freezes aegisDeflectedBoltBrightCooldownMs in lockstep with bolt timers during hitstop (preventing 2 simultaneous bright bolts at elapsedMs=0)', () => {
      const { s } = mountHarness();

      expect(s.spawnAegisDeflectedBolt(200, 380, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBoltBrightCooldownMs).toBe(340);
      const firstBright = s.aegisDeflectedBolts.filter((b) => b.active && b.bright);
      expect(firstBright.length).toBe(1);
      expect(firstBright[0]!.elapsedMs).toBe(0);

      // 360ms of hitstop freeze: effDtMs === 0 while rawDtMs & strobeCooldownDtMs === 360 -> controllerStrobeDtMs === 0
      s.updateVisualEffects(360, 0, 360, 360);
      expect(
        s.aegisDeflectedBoltBrightCooldownMs,
        'hitstop must freeze aegisDeflectedBoltBrightCooldownMs in lockstep with bolt timers',
      ).toBe(340);
      expect(firstBright[0]!.elapsedMs).toBe(0);

      // Spawning a second bolt while still frozen MUST be throttled (!bright), never creating 2 bright bolts at elapsedMs=0
      expect(s.spawnAegisDeflectedBolt(240, 380, 270, DEFENSE_LINE_Y)).toBe(true);
      const brightAtZero = s.aegisDeflectedBolts.filter((b) => b.active && b.bright);
      expect(brightAtZero.length, 'must never have 2 simultaneous bright bolts at elapsedMs=0 after hitstop').toBe(1);
    });

    it('enforces strict <= 3 bright onsets (launch + impact combined) in ANY 1000ms sliding window under sustained 170ms volley while keeping single-bolt bright impact & unbudgeted rings unbacked <= 0.14', () => {
      const { s } = mountHarness();

      // Part A: Single isolated bolt still produces BOTH bright launch (t=0) & bright dark-backed sky-cyan impact ring (t=175ms)
      expect(s.spawnAegisDeflectedBolt(220, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      s.updateVisualEffects(175, 175, 0, 175);
      s.fxGfx.clear();
      s.drawAegisDeflectedBolts(s.fxGfx, true);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      const singleImpactBright = s.fxGfx.triangles.filter((t) => t.color === 0x7dd3fc && t.alpha > 0.2);
      expect(singleImpactBright.length, 'single isolated bolt preserves bright sky-cyan impact ring').toBe(24);

      // Part B: Reset & drive 3000ms of sustained 170ms volley deflection
      s.resetTransientWorldFxPools();
      s.resetAegisDeflectedBolts();

      const brightOnsetTimesMs: number[] = [];
      const impactRecorded = new WeakSet<AegisDeflectedBoltSlot>();
      let suppressedImpactChecked = false;

      const stepMs = 17;
      for (let t = 0; t <= 3000; t += stepMs) {
        if (t > 0) {
          s.updateVisualEffects(stepMs, stepMs, 0, stepMs);
        }
        if (t % 170 === 0) {
          expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
          const spawned = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0);
          expect(spawned).toBeDefined();
          if (spawned!.bright) {
            brightOnsetTimesMs.push(t);
          }
          impactRecorded.delete(spawned!);
        }

        // Check each bright bolt crossing impactStartMs = 171ms
        s.fxGfx.clear();
        s.drawAegisDeflectedBolts(s.fxGfx, true);
        expect(s.fxGfx.strokePathCalls).toBe(0);

        for (const bolt of s.aegisDeflectedBolts) {
          if (!bolt.active || !bolt.bright || bolt.elapsedMs < 171) {
            continue;
          }
          if (impactRecorded.has(bolt)) {
            continue;
          }
          impactRecorded.add(bolt);
          // Inspect isolated rendering of this bolt's impact ring
          const isImpactBright = bolt.impactBright !== false;
          if (isImpactBright) {
            brightOnsetTimesMs.push(t);
          } else {
            suppressedImpactChecked = true;
            // Verify unbudgeted impact ring renders strictly unbacked <= 0.14 (isolate this bolt at post-travel t=220ms)
            const savedElapsed = bolt.elapsedMs;
            const otherStates = s.aegisDeflectedBolts.map((b) => b.active);
            for (const b of s.aegisDeflectedBolts) b.active = b === bolt;
            bolt.elapsedMs = 220;
            s.fxGfx.clear();
            s.drawAegisDeflectedBolts(s.fxGfx, true);
            const targetRingTris = s.fxGfx.triangles.filter((tri) => {
              const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
              return cy >= DEFENSE_LINE_Y - 40 && Math.abs((tri.x0 + tri.x1 + tri.x2) / 3 - 270) > 6;
            });
            expect(targetRingTris.length, 'suppressed unbudgeted impact ring emits calm muted ring').toBeGreaterThan(0);
            for (const tri of targetRingTris) {
              expect(tri.color, 'suppressed impact ring has ZERO 0x0d1015 dark backing').not.toBe(BACKING_DARK_HEX);
              expect(tri.color, 'suppressed impact ring has ZERO bright 0x7dd3fc').not.toBe(0x7dd3fc);
              expect(tri.alpha, 'suppressed impact ring alpha <= 0.14').toBeLessThanOrEqual(0.14 + 1e-6);
            }
            const raster = measureMaxRasterDeltaL(targetRingTris, strobeSurfaces, 1.5);
            expect(raster.maxFloat, `suppressed impact ring float ΔL < 0.09 (${raster.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
            expect(raster.max8Bit, `suppressed impact ring 8-bit ΔL < 0.09 (${raster.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
            bolt.elapsedMs = savedElapsed;
            for (let idx = 0; idx < s.aegisDeflectedBolts.length; idx += 1) {
              s.aegisDeflectedBolts[idx]!.active = otherStates[idx]!;
            }
          }
        }
      }

      // Sliding-window invariant: for EVERY onset timestamp t0, count in [t0, t0 + 1000] MUST be <= 3!
      expect(brightOnsetTimesMs.length, 'at least 3 bright onsets occurred across 3000ms').toBeGreaterThanOrEqual(3);
      for (const t0 of brightOnsetTimesMs) {
        const countIn1Sec = brightOnsetTimesMs.filter((ts) => ts >= t0 && ts <= t0 + 1000).length;
        expect(
          countIn1Sec,
          `WCAG 2.1 SC 2.3.1: bright onsets in [${t0}, ${t0 + 1000}] = ${countIn1Sec} must be <= 3 (all=${JSON.stringify(brightOnsetTimesMs)})`,
        ).toBeLessThanOrEqual(3);
      }
      expect(suppressedImpactChecked, 'unbudgeted impact ring suppression exercised under 170ms sustained volley').toBe(true);

      // [R68-P1-1] Live startNewRun preserves active onset window/cooldown to prevent mid-volley [R] strobe;
      // draining the 1000ms window (or direct resetTransientWorldFxPools) re-arms bright launch cleanly.
      s.startNewRun(68001);
      s.updateVisualEffects(1010, 1010, 0, 1010);
      expect(s.spawnAegisDeflectedBolt(220, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      expect(s.aegisDeflectedBolts.find((b) => b.active)?.bright).toBe(true);
    });

    it('blocks a 4th bright onset at exact closed 60-frame (1000ms) boundary under 60Hz (dt = 1000 / 60) float64 drift (Frame 4 -> Frame 15 -> Frame 25 -> Frame 64)', () => {
      const { s } = mountHarness();
      const dt60 = 1000 / 60;

      // Part A: Exact IEEE-754 float64 drift reproduction after 12 idle frames (200ms into combat):
      // Relative Frame 4 (abs 16, launch #1) -> Frame 15 (abs 27, impact #2) -> Frame 25 (abs 37, launch #3) -> Frame 64 (abs 76, exact 60 frames = 1000 + 2^-43 ms!)
      for (let warm = 1; warm <= 12; warm += 1) {
        s.updateVisualEffects(dt60, dt60, 0, dt60);
      }
      for (let f = 1; f <= 4; f += 1) {
        s.updateVisualEffects(dt60, dt60, 0, dt60);
      }
      const clockFrame4 = s.aegisDeflectedBoltClockMs;
      expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      const bolt1 = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0)!;
      expect(bolt1.bright, 'Frame 4 launch is bright onset #1').toBe(true);

      for (let f = 5; f <= 15; f += 1) {
        s.updateVisualEffects(dt60, dt60, 0, dt60);
      }
      expect(bolt1.impactBrightEvaluated, 'Frame 15 crosses impactStartMs=171').toBe(true);
      expect(bolt1.impactBright, 'Frame 15 impact is bright onset #2').toBe(true);

      for (let f = 16; f <= 25; f += 1) {
        s.updateVisualEffects(dt60, dt60, 0, dt60);
      }
      expect(s.aegisDeflectedBoltBrightCooldownMs, 'Frame 25 clears 340ms cooldown (21 frames = 350ms)').toBe(0);
      expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      const bolt2 = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0)!;
      expect(bolt2.bright, 'Frame 25 launch is bright onset #3').toBe(true);

      for (let f = 26; f <= 64; f += 1) {
        s.updateVisualEffects(dt60, dt60, 0, dt60);
      }
      const deltaAtFrame64 = s.aegisDeflectedBoltClockMs - clockFrame4;
      expect(
        deltaAtFrame64,
        'confirm genuine 60Hz float64 drift: Frame 64 - Frame 4 equals 1000 + 2^-43',
      ).toBe(1000 + Math.pow(2, -43));

      // Frame 64 is inside closed 60-frame [Frame 4, Frame 64] window -> MUST NOT allow a 4th bright flash!
      expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      const boltFrame64 = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0)!;
      expect(
        boltFrame64.bright,
        'Frame 64 (60 frames after Frame 4, dt=1000/60 float64 drift) must stay throttled so closed 1s window has <= 3 bright onsets',
      ).toBe(false);

      // Frame 65 (61 frames = 1016.67ms > 1000ms) cleanly re-arms bright launch
      s.updateVisualEffects(dt60, dt60, 0, dt60);
      expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
      const boltFrame65 = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0)!;
      expect(boltFrame65.bright, 'Frame 65 (> 60 frames after Frame 4) re-arms bright launch').toBe(true);

      // Part B: Sustained 240-frame (4-second) 60Hz stress sweep probing EVERY frame from Frame 4 onward
      s.resetTransientWorldFxPools();
      s.resetAegisDeflectedBolts();
      const onsetFrames: number[] = [];
      const countedImpacts = new WeakSet<AegisDeflectedBoltSlot>();

      for (let frame = 0; frame <= 240; frame += 1) {
        if (frame > 0) {
          s.updateVisualEffects(dt60, dt60, 0, dt60);
        }
        for (const bolt of s.aegisDeflectedBolts) {
          if (bolt.active && bolt.bright && bolt.impactBrightEvaluated && !countedImpacts.has(bolt)) {
            countedImpacts.add(bolt);
            if (bolt.impactBright) {
              onsetFrames.push(frame);
            }
          }
        }
        if (frame >= 4) {
          expect(s.spawnAegisDeflectedBolt(270, 400, 270, DEFENSE_LINE_Y)).toBe(true);
          const spawned = s.aegisDeflectedBolts.find((b) => b.active && b.elapsedMs === 0)!;
          countedImpacts.delete(spawned);
          if (spawned.bright) {
            onsetFrames.push(frame);
          }
        }
      }

      expect(onsetFrames.length).toBeGreaterThanOrEqual(9);
      for (const f0 of onsetFrames) {
        const countInClosed60Frames = onsetFrames.filter((f) => f >= f0 && f <= f0 + 60).length;
        expect(
          countInClosed60Frames,
          `WCAG 2.1 SC 2.3.1 (60Hz): closed [${f0}, ${f0 + 60}] frame window had ${countInClosed60Frames} bright onsets (must be <= 3, frames=${JSON.stringify(onsetFrames)})`,
        ).toBeLessThanOrEqual(3);
      }
    });
  });

  // -------------------------------------------------------------------------
  // 2. [R68-NEW-F2b · P1] boss_law_decree spawnImpactRing Guard & Hitstop Lockstep
  // -------------------------------------------------------------------------
  describe('[R68-NEW-F2b · P1] boss_law_decree ImpactRing Bright Guard & Cooldown Hitstop Lockstep', () => {
    it('passes bossLawSweepBright to BOTH spawnImpactRing calls on boss_law_decree so rapid decrees stay unbacked & |ΔL| < 0.09', () => {
      const { s } = mountHarness();

      // 1. First rule_override decree: bright === true -> BOTH rings bright === true
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 200,
          targetId: 9901,
          kind: 'tidebringer-ashencrown',
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: TURRET_X,
          y: 260,
          value: 1,
        },
      ]);
      expect(s.bossLawSweepBright).toBe(true);
      expect(s.bossLawSweepBrightCooldownMs).toBe(340);
      const firstRings = s.impactRings.filter((r) => r.active);
      expect(firstRings.length).toBe(2);
      expect(firstRings.every((r) => r.bright === true)).toBe(true);

      // 2. Rapid second decree 50ms later (< 340ms): bossLawSweepBright === false -> BOTH rings MUST be bright === false!
      s.updateVisualEffects(50, 50, 0, 50);
      for (const r of s.impactRings) r.active = false;
      s.consumeSimEvents([
        {
          type: 'boss_ability',
          tick: 203,
          targetId: 9901,
          kind: 'tidebringer-ashencrown',
          abilityKind: 'rule_override',
          phase: 'trigger',
          x: TURRET_X,
          y: 260,
          value: 2,
        },
      ]);
      expect(s.bossLawSweepBright).toBe(false);
      const throttledRings = s.impactRings.filter((r) => r.active);
      expect(throttledRings.length).toBe(2);
      expect(
        throttledRings.every((r) => r.bright === false),
        'throttled boss_law_decree must pass bossLawSweepBright=false to BOTH spawnImpactRing calls',
      ).toBe(true);

      // Render throttled rings: ZERO 0x0d1015 dark backing on worldGfx or fxGfx, calm ochre <= 0.15, raster |ΔL| < 0.09
      for (const p of s.particles) p.active = false;
      s.aimX = ROAD_RIGHT - 16;
      s.aimY = DEFENSE_LINE_Y - 20;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      expect(s.worldGfx.strokePathCalls).toBe(0);
      expect(s.fxGfx.strokePathCalls).toBe(0);
      const decreeWorldBacking = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && Math.hypot(cx - TURRET_X, cy - 260) <= 135;
      });
      expect(decreeWorldBacking.length, 'throttled boss_law_decree rings emit ZERO 0x0d1015 backing on worldGfx').toBe(0);
      const decreeAreaTris = s.fxGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return cx >= 120 && cx <= 420 && cy >= 150 && cy <= 380;
      });
      expect(decreeAreaTris.length).toBeGreaterThan(0);
      for (const tri of decreeAreaTris) {
        expect(tri.color, 'throttled boss_law_decree rings must skip 0x0d1015 dark backing').not.toBe(BACKING_DARK_HEX);
        expect(tri.color, 'throttled boss_law_decree rings render calm 0xd4a56a').toBe(0xd4a56a);
        expect(tri.alpha).toBeLessThanOrEqual(0.15 + 1e-6);
      }
      const raster = measureMaxRasterDeltaL(decreeAreaTris, strobeSurfaces, 1.5);
      expect(raster.maxFloat, `throttled decree rings float ΔL < 0.09 (${raster.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit, `throttled decree rings 8-bit ΔL < 0.09 (${raster.worstLabel})`).toBeLessThan(MAX_THROTTLED_DELTA_L);
    });

    it('freezes bossLawSweepBrightCooldownMs & overheatUnlockBrightCooldownMs during hitstop in lockstep with impactRings and gates overheat exit ring by overheatUnlockBrightCooldownMs', () => {
      const { s } = mountHarness();

      // Arm both cooldowns and spawn an impactRing at elapsedMs=0
      s.bossLawSweepBrightCooldownMs = 340;
      s.overheatUnlockBrightCooldownMs = 340;
      s.spawnImpactRing(TURRET_X, 320, 12, 64, 0x7dd3fc, 220, 0.8, true);
      const ring = s.impactRings.find((r) => r.active)!;
      expect(ring.elapsedMs).toBe(0);

      // 360ms hitstop freeze: effDtMs === 0, strobeCooldownDtMs === 360 -> controllerStrobeDtMs === 0
      s.updateVisualEffects(360, 0, 360, 360);
      expect(ring.elapsedMs, 'impactRing freezes during hitstop').toBe(0);
      expect(
        s.bossLawSweepBrightCooldownMs,
        'bossLawSweepBrightCooldownMs freezes in lockstep with impactRings during hitstop',
      ).toBe(340);
      expect(
        s.overheatUnlockBrightCooldownMs,
        'overheatUnlockBrightCooldownMs freezes in lockstep with impactRings during hitstop',
      ).toBe(340);

      // Overheat exit while overheatUnlockBrightCooldownMs > 0 (even if hitImpactRingBrightCooldownMs was drained to 0!)
      // MUST suppress BOTH overheatUnlockReticleMs AND the exit impactRing's bright flag!
      for (const r of s.impactRings) r.active = false;
      s.hitImpactRingBrightCooldownMs = 0;
      s.consumeSimEvents([{ type: 'overheat', tick: 250, entered: false }]);
      expect(s.overheatUnlockReticleMs).toBe(0);
      const exitRings = s.impactRings.filter((r) => r.active);
      expect(exitRings.length).toBe(1);
      expect(
        exitRings[0]!.bright,
        'overheat exit impactRing must respect overheatUnlockBrightCooldownMs even when hitImpactRingBrightCooldownMs=0',
      ).toBe(false);

      // After 340ms unfrozen time, both cooldowns drain to 0 and overheat exit re-arms bright=true
      for (const r of s.impactRings) r.active = false;
      s.updateVisualEffects(340, 340, 0, 340);
      expect(s.bossLawSweepBrightCooldownMs).toBe(0);
      expect(s.overheatUnlockBrightCooldownMs).toBe(0);
      s.consumeSimEvents([{ type: 'overheat', tick: 280, entered: false }]);
      expect(s.overheatUnlockReticleMs).toBe(180);
      expect(s.impactRings.find((r) => r.active)?.bright).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // 3. [R68-NEW-F3 · P1] writeNonBossBarClearances Road-Curb Asymmetric Bar Clamping
  // -------------------------------------------------------------------------
  describe('[R68-NEW-F3 · P1] writeNonBossBarClearances Road-Curb Asymmetric Bar Clamping', () => {
    it('mirrors drawAsher road-curb clamping for #7 slag-aegis (r=22 heavy shield at x=72 -> 43) and standard crawler (r=12 at x=62 -> 28) with 0px DamageNumberPool overlap', () => {
      const { s } = mountHarness();

      const slagAegis = makeAsher({
        id: 6811,
        kind: 'slag-aegis',
        name: '盾烬卫',
        archetype: 'armored',
        x: 72,
        y: 360,
        radius: 22,
        hp: 100,
        maxHp: 100,
        shield: 400,
        maxShield: 400, // maxShield >= maxHp * 3 -> isGlassCoreHeavyShield === true (shW = 60, shX clamped to 52 -> [49.5, 114.5])
      });

      const crawler = makeAsher({
        id: 6812,
        kind: 'ash-dragger',
        name: '拖行者',
        archetype: 'crawler',
        x: 62,
        y: 360,
        radius: 12,
        hp: 40,
        maxHp: 80,
        shield: 0,
        maxShield: 0, // hpW = 36, hpX clamped to 52 -> [50.5, 89.5]
      });

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly asher: Asher;
        readonly expectedHalfW: number;
      }> = [
        { label: '#7 slag-aegis left curb x=72', asher: slagAegis, expectedHalfW: 43 },
        { label: '#7 slag-aegis right curb x=468', asher: { ...slagAegis, id: 6813, x: 468 }, expectedHalfW: 43 },
        { label: 'crawler left curb x=62', asher: crawler, expectedHalfW: 28 },
        { label: 'crawler right curb x=478', asher: { ...crawler, id: 6814, x: 478 }, expectedHalfW: 28 },
      ];

      for (const tc of cases) {
        s.sim.ashers = [tc.asher];
        s.renderInterp.snap(s.sim);

        // lookupAsherPosition caller
        const lookedUp = s.lookupAsherPosition(String(tc.asher.id));
        expect(lookedUp).not.toBeNull();
        expect(lookedUp!.entityBarHalfWidthPx, `${tc.label}: lookupAsherPosition entityBarHalfWidthPx`).toBe(tc.expectedHalfW);

        // Direct 4-arg call
        const out: {
          entityTopClearancePx?: number;
          entityBottomClearancePx?: number;
          entityBarHalfWidthPx?: number;
        } = {};
        s.writeNonBossBarClearances(tc.asher, tc.asher.x, tc.asher.y, out);
        expect(out.entityBarHalfWidthPx, `${tc.label}: direct entityBarHalfWidthPx`).toBe(tc.expectedHalfW);

        // Measure actual rendered HP + shield bar bounding box from drawAsher
        const g = new R68RecordingGraphics();
        s.drawAsher(g, tc.asher, tc.asher.x, tc.asher.y, 1, undefined, true);
        const barRects = g.fillRects.filter((r) => r.y < tc.asher.y - tc.asher.radius + 1);
        expect(barRects.length, `${tc.label}: rendered overhead bar rects`).toBeGreaterThan(0);
        const barMinX = Math.min(...barRects.map((r) => r.x));
        const barMaxX = Math.max(...barRects.map((r) => r.x + r.w));
        const barMinY = Math.min(...barRects.map((r) => r.y));
        const barMaxY = Math.max(...barRects.map((r) => r.y + r.h));

        // Clearance box [x - barHalfW, x + barHalfW] MUST completely contain [barMinX, barMaxX]
        expect(tc.asher.x - out.entityBarHalfWidthPx!).toBeLessThanOrEqual(barMinX + 1e-6);
        expect(tc.asher.x + out.entityBarHalfWidthPx!).toBeGreaterThanOrEqual(barMaxX - 1e-6);

        // Verify real DamageNumberPool via hit event + syncTargetPositions produces 0px overlap with rendered bars!
        s.damageNumberPool.clear();
        s.damageNumberPool.setBounds({
          left: ROAD_LEFT + 8,
          right: ROAD_RIGHT - 8,
          top: TOP_ENGAGE_Y - 8,
          bottom: DEFENSE_LINE_Y - 12,
        });
        s.consumeSimEvents([
          {
            type: 'hit',
            tick: 300,
            targetId: tc.asher.id,
            x: tc.asher.x,
            y: tc.asher.y,
            damage: 88,
            hpDamage: 88,
            shieldDamage: 0,
            armorMitigated: 0,
            hardness: 0.2,
            flashMs: 50,
            isCrit: true,
            angle: -Math.PI / 2,
            piercedCount: 0,
          },
        ]);
        // Flush damageAggregator into DamageNumberPool and verify 0px overlap with rendered bars!
        s.updateVisualEffects(100, 100, 0, 100);
        s.damageNumberPool.syncTargetPositions(s.lookupAsherPosition);
        s.damageNumberPool.update(16);
        const activeNums = s.damageNumberPool.getActive();
        expect(activeNums.length).toBeGreaterThan(0);
        for (const item of activeNums) {
          const nMinX = item.x - item.boxWidth * 0.5;
          const nMaxX = item.x + item.boxWidth * 0.5;
          const nMinY = item.y - item.boxHeight * 0.5;
          const nMaxY = item.y + item.boxHeight * 0.5;
          const overlapsBar =
            nMaxX > barMinX && nMinX < barMaxX && nMaxY > barMinY && nMinY < barMaxY;
          expect(
            overlapsBar,
            `${tc.label}: popup (${nMinX.toFixed(1)}..${nMaxX.toFixed(1)}, ${nMinY.toFixed(1)}..${nMaxY.toFixed(1)}) must have 0px overlap with bar (${barMinX.toFixed(1)}..${barMaxX.toFixed(1)}, ${barMinY.toFixed(1)}..${barMaxY.toFixed(1)})`,
          ).toBe(false);
        }
      }

      // Enraged non-Boss keeps Math.max(barHalfW, r * 0.68 + 2) intact even at road center
      const enragedRam = makeAsher({
        id: 6815,
        kind: 'kiln-ram',
        x: TURRET_X,
        y: 360,
        radius: 18,
        hp: 90,
        maxHp: 220,
        enraged: true,
        enrage: { hpThresholdRatio: 0.5, speedMultiplier: 2.2 },
      });
      s.sim.ashers = [enragedRam];
      const enragedOut: { entityBarHalfWidthPx?: number } = {};
      s.writeNonBossBarClearances(enragedRam, enragedRam.x, enragedRam.y, enragedOut);
      expect(enragedOut.entityBarHalfWidthPx!).toBeGreaterThanOrEqual(Math.ceil(18 * 0.68 + 2));
    });
  });

  // -------------------------------------------------------------------------
  // 4. [R65-F5 + R67-F5 · P1] Bright-Only +2.0px 0x0d1015 Dark Contour Backings
  // -------------------------------------------------------------------------
  describe('[R65-F5 + R67-F5 · P1] Bright-Only +2.0px 0x0d1015 Dark Contour Backings & !bright Unbacked Invariant', () => {
    it('1. backs bright impactRings with +2.0px 0x0d1015 @ 0.88*(1-t) strictly BEFORE foreground while keeping !ring.bright strictly unbacked', () => {
      const { s } = mountHarness();

      // Bright ring: Flash-OFF (0%) & Flash-ON (100%)
      const results: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0xd4a56a },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0x7dd3fc },
      ]) {
        s.resetTransientWorldFxPools();
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.spawnImpactRing(200, 380, 12, 48, 0x7dd3fc, 220, 0.82, true);
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokeRectCalls).toBe(0);

        // Bright impactRing dark backing renders at end of worldGfx (depth 10, strictly ABOVE road/auras/ashers and strictly BELOW fxGfx depth 20 foreground)
        const worldRingBackTris = s.worldGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === BACKING_DARK_HEX && Math.hypot(cx - 200, cy - 380) <= 22;
        });
        const fxAreaTris = s.fxGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 >= 340 && (t.y0 + t.y1 + t.y2) / 3 <= 420);
        const backTris = worldRingBackTris;
        const fgTris = fxAreaTris.filter((t) => t.color === mode.expectFg);
        expect(backTris.length, `bright impactRing ${mode.key}: emits 0x0d1015 backing ring on worldGfx (depth 10 < fxGfx depth 20)`).toBe(28);
        expect(fgTris.length, `bright impactRing ${mode.key}: emits fg ring on fxGfx`).toBe(28);
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
        // Verify +2.0px outer span (backing outer radius > fg outer radius by >= 1.0px each side -> diameter +2.0px)
        const backSpanX = Math.max(...backTris.flatMap((t) => [t.x0, t.x1, t.x2])) - Math.min(...backTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        const fgSpanX = Math.max(...fgTris.flatMap((t) => [t.x0, t.x1, t.x2])) - Math.min(...fgTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(backSpanX - fgSpanX).toBeGreaterThanOrEqual(1.95);
        results[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgTris[0]!.color, fgAlpha: fgTris[0]!.alpha };
      }
      assertBackedContrastAndMonotonicity(
        'impactRing',
        results.off.backAlpha, results.off.fgColor, results.off.fgAlpha,
        results.on.backAlpha, results.on.fgColor, results.on.fgAlpha,
        fourSurfaces,
      );

      // !ring.bright MUST stay strictly unbacked on BOTH worldGfx & fxGfx (0 dark backing tris, |ΔL| < 0.09)
      s.resetTransientWorldFxPools();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.spawnImpactRing(200, 380, 12, 48, 0x7dd3fc, 220, 0.82, false);
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.renderWorld(1);
      const throttledWorldRingTris = s.worldGfx.triangles.filter((t) => {
        const cx = (t.x0 + t.x1 + t.x2) / 3;
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return t.color === BACKING_DARK_HEX && Math.hypot(cx - 200, cy - 380) <= 22;
      });
      const throttledTris = s.fxGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 >= 340 && (t.y0 + t.y1 + t.y2) / 3 <= 420);
      expect(throttledWorldRingTris.length, '!ring.bright must have ZERO dark backing on worldGfx').toBe(0);
      expect(throttledTris.some((t) => t.color === BACKING_DARK_HEX), '!ring.bright must have ZERO dark backing on fxGfx').toBe(false);
      const raster = measureMaxRasterDeltaL(throttledTris, strobeSurfaces, 1.5);
      expect(raster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);
    });

    it('2. backs bright chainSweeps with +2.0px 0x0d1015 @ 0.88*fade strictly BEFORE fracture arcs while keeping !sweep.bright strictly unbacked', () => {
      const { s } = mountHarness();

      const results: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0xb6c5d6 },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0xfbbf24 },
      ]) {
        s.resetTransientWorldFxPools();
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        const sw = s.chainSweeps[0]!;
        sw.active = true;
        sw.bright = true;
        sw.tier = 'sweep';
        sw.x = TURRET_X;
        sw.y = 380;
        sw.spanRadius = 46;
        sw.ringAlpha = 0.86;
        sw.pointCount = 3;
        sw.xs[0] = 220; sw.ys[0] = 380;
        sw.xs[1] = 270; sw.ys[1] = 370;
        sw.xs[2] = 320; sw.ys[2] = 382;
        sw.elapsedMs = 0;
        sw.lifeMs = 260;

        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const backTris = s.fxGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
        const fgTris = s.fxGfx.triangles.filter((t) => t.color === mode.expectFg);
        expect(backTris.length, `bright chainSweep ${mode.key}: emits 4 dark backing tris for 2 segments`).toBe(4);
        expect(fgTris.length, `bright chainSweep ${mode.key}: emits 4 fg tris for 2 segments`).toBe(4);
        expect(Math.max(...backTris.map((t) => t.order))).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
        results[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgTris[0]!.color, fgAlpha: fgTris[0]!.alpha };
      }
      assertBackedContrastAndMonotonicity(
        'chainSweep',
        results.off.backAlpha, results.off.fgColor, results.off.fgAlpha,
        results.on.backAlpha, results.on.fgColor, results.on.fgAlpha,
        fourSurfaces,
      );

      // !sweep.bright MUST stay strictly unbacked
      s.resetTransientWorldFxPools();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      const sw = s.chainSweeps[0]!;
      sw.active = true;
      sw.bright = false;
      sw.tier = 'collapse';
      sw.x = TURRET_X;
      sw.y = 380;
      sw.spanRadius = 48;
      sw.ringAlpha = 0.56;
      sw.pointCount = 3;
      sw.xs[0] = 220; sw.ys[0] = 380;
      sw.xs[1] = 270; sw.ys[1] = 370;
      sw.xs[2] = 320; sw.ys[2] = 382;
      sw.elapsedMs = 0;
      sw.lifeMs = 260;
      s.fxGfx.clear();
      s.renderWorld(1);
      const throttledTris = s.fxGfx.triangles.filter((t) => (t.y0 + t.y1 + t.y2) / 3 >= 300 && (t.y0 + t.y1 + t.y2) / 3 <= 460);
      expect(throttledTris.some((t) => t.color === BACKING_DARK_HEX), '!sweep.bright must have ZERO dark backing').toBe(false);
      const raster = measureMaxRasterDeltaL(throttledTris, strobeSurfaces, 1.5);
      expect(raster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);

      // Canvas2D fallback parity: bright=true emits Pass-1 +2.0px 0x0d1015 @ 0.88*fade strictly BEFORE foreground; !bright emits ZERO 0x0d1015 backing
      const savedFxGfx = s.fxGfx;
      const canvasFx = new R68Canvas2DFallbackGraphics();
      (s as unknown as { fxGfx: R68Canvas2DFallbackGraphics }).fxGfx = canvasFx;
      try {
        // Bright Canvas2D sweep (tier='sweep' -> outerWidth=2.2, backing width=4.2)
        s.resetTransientWorldFxPools();
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        const brightSw = s.chainSweeps[0]!;
        brightSw.active = true;
        brightSw.bright = true;
        brightSw.tier = 'sweep';
        brightSw.x = TURRET_X;
        brightSw.y = 380;
        brightSw.spanRadius = 46;
        brightSw.ringAlpha = 0.86;
        brightSw.pointCount = 3;
        brightSw.xs[0] = 220; brightSw.ys[0] = 380;
        brightSw.xs[1] = 270; brightSw.ys[1] = 370;
        brightSw.xs[2] = 320; brightSw.ys[2] = 382;
        brightSw.elapsedMs = 0;
        brightSw.lifeMs = 260;

        canvasFx.clear();
        s.renderWorld(1);
        const c2dBack = canvasFx.strokes.find((st) => st.color === BACKING_DARK_HEX && Math.abs(st.width - 4.2) < 1e-4);
        const c2dFg = canvasFx.strokes.find((st) => st.color === 0xfbbf24 && Math.abs(st.width - 2.2) < 1e-4);
        expect(c2dBack, 'Canvas2D bright chainSweep emits +2.0px 0x0d1015 backing stroke').toBeDefined();
        expect(c2dFg, 'Canvas2D bright chainSweep emits foreground stroke').toBeDefined();
        expect(c2dBack!.alpha).toBeCloseTo(0.88, 4);
        expect(c2dBack!.order, 'Canvas2D bright chainSweep dark backing strictly BEFORE foreground').toBeLessThan(c2dFg!.order);

        // Throttled !bright Canvas2D sweep MUST emit ZERO 0x0d1015 backing
        brightSw.bright = false;
        brightSw.tier = 'collapse';
        canvasFx.clear();
        s.renderWorld(1);
        expect(
          canvasFx.strokes.some((st) => st.color === BACKING_DARK_HEX && st.width >= 4.0),
          'Canvas2D !sweep.bright must emit ZERO 0x0d1015 backing stroke',
        ).toBe(false);
      } finally {
        s.fxGfx = savedFxGfx;
      }
    });

    it('3. backs bright blastBands leading wall & edge ticks with +2.0px 0x0d1015 @ 0.88*fade while keeping throttled !bright bands unbacked', () => {
      const { s } = mountHarness();

      const frontRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      const tickRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };

      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFront: 0xfbbf24, expectTick: 0xfbbf24 },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFront: 0xfff7ed, expectTick: 0xfef3c7 },
      ]) {
        s.resetTransientWorldFxPools();
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, true);
        const band = s.blastBands.find((b) => b.active)!;
        band.elapsedMs = 80;

        s.fxGfx.clear();
        s.renderWorld(1);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokeRectCalls).toBe(0);

        const wallBack = s.fxGfx.fillRects.find((r) => r.color === BACKING_DARK_HEX && r.w === ROAD_RIGHT - ROAD_LEFT);
        const tickBackLeft = s.fxGfx.fillRects.find((r) => r.color === BACKING_DARK_HEX && r.x === ROAD_LEFT && r.w < 20);
        const tickBackRight = s.fxGfx.fillRects.find((r) => r.color === BACKING_DARK_HEX && r.x + r.w === ROAD_RIGHT && r.w < 20);
        const frontFg = s.fxGfx.fillRects.find((r) => r.color === mode.expectFront && r.w === ROAD_RIGHT - ROAD_LEFT);
        const tickFgLeft = s.fxGfx.fillRects.find((r) => r.color === mode.expectTick && r.x === ROAD_LEFT && r.w <= 4.1);

        expect(wallBack, `blastBand ${mode.key}: leading wall dark backing`).toBeDefined();
        expect(tickBackLeft, `blastBand ${mode.key}: left edge tick dark backing`).toBeDefined();
        expect(tickBackRight, `blastBand ${mode.key}: right edge tick dark backing`).toBeDefined();
        expect(frontFg, `blastBand ${mode.key}: leading wall fg`).toBeDefined();
        expect(tickFgLeft, `blastBand ${mode.key}: left edge tick fg`).toBeDefined();

        expect(wallBack!.order).toBeLessThan(frontFg!.order);
        expect(tickBackLeft!.order).toBeLessThan(tickFgLeft!.order);
        expect(wallBack!.alpha).toBeCloseTo(0.88, 4);
        expect(tickBackLeft!.alpha).toBeCloseTo(0.88, 4);

        frontRes[mode.key] = { backAlpha: wallBack!.alpha, fgColor: frontFg!.color, fgAlpha: frontFg!.alpha };
        tickRes[mode.key] = { backAlpha: tickBackLeft!.alpha, fgColor: tickFgLeft!.color, fgAlpha: tickFgLeft!.alpha };
      }

      assertBackedContrastAndMonotonicity(
        'blastBand-front',
        frontRes.off.backAlpha, frontRes.off.fgColor, frontRes.off.fgAlpha,
        frontRes.on.backAlpha, frontRes.on.fgColor, frontRes.on.fgAlpha,
        fourSurfaces,
      );
      assertBackedContrastAndMonotonicity(
        'blastBand-tick',
        tickRes.off.backAlpha, tickRes.off.fgColor, tickRes.off.fgAlpha,
        tickRes.on.backAlpha, tickRes.on.fgColor, tickRes.on.fgAlpha,
        fourSurfaces,
      );

      // Throttled !bright blastBand MUST skip dark backing and keep |ΔL| < 0.09
      s.resetTransientWorldFxPools();
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, DEFENSE_LINE_Y, TOP_ENGAGE_Y, 340, false);
      const tBand = s.blastBands.find((b) => b.active)!;
      tBand.elapsedMs = 80;
      const tMove = Math.min(1, (80 / 340) / 0.65);
      const tFrontY = DEFENSE_LINE_Y + (TOP_ENGAGE_Y - DEFENSE_LINE_Y) * (1 - Math.pow(1 - tMove, 3));
      s.aimX = ROAD_RIGHT - 16;
      s.aimY = DEFENSE_LINE_Y - 12;
      s.fxGfx.clear();
      s.renderWorld(1);
      const bandRects = s.fxGfx.fillRects.filter((r) => Math.abs(r.y + r.h * 0.5 - tFrontY) <= 10);
      expect(bandRects.length, '!band.bright emits calm muted leading strip').toBe(1);
      expect(bandRects[0]!.color, '!band.bright has ZERO dark backing').not.toBe(BACKING_DARK_HEX);
      expect(bandRects[0]!.alpha, '!band.bright alpha <= 0.14').toBeLessThanOrEqual(0.14 + 1e-6);
      const bandTris = s.fxGfx.triangles.filter((t) => {
        const cy = (t.y0 + t.y1 + t.y2) / 3;
        return Math.abs(cy - tFrontY) <= 10 && Math.abs((t.x0 + t.x1 + t.x2) / 3 - TURRET_X) < 160;
      });
      expect(bandTris.length).toBeGreaterThan(0);
      expect(bandTris.some((t) => t.color === BACKING_DARK_HEX), '!band.bright must have ZERO dark backing').toBe(false);
      const raster = measureMaxRasterDeltaL(bandTris, strobeSurfaces, 4.0);
      expect(raster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);
    });

    it('4. backs drawHordeSpecialFx bright acid spit muzzle ring & head disk with +2.0px 0x0d1015 @ 0.88*fade while keeping !bolt.bright unbacked', () => {
      const { s } = mountHarness();

      const muzzleRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      const headRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };

      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0x9cd900 },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0xa3e635 },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(240, 260, 240, 620, s.accessibility, 'acid');
        s.hordeSpecialFx.update(20, s.accessibility); // muzzle active + in-flight head disk active

        s.fxGfx.clear();
        s.drawHordeSpecialFx(s.fxGfx, mode.flashEnabled);
        expect(s.fxGfx.strokePathCalls).toBe(0);

        // Muzzle ring around (240, 260) — ring tris have |dx| > 5
        const muzzleBackTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === BACKING_DARK_HEX && Math.abs(cx - 240) > 5 && Math.abs(cy - 260) < 25;
        });
        const muzzleFgTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === mode.expectFg && Math.abs(cx - 240) > 5 && Math.abs(cy - 260) < 25;
        });
        expect(muzzleBackTris.length, `acid muzzle ${mode.key}: dark backing ring present`).toBeGreaterThanOrEqual(10);
        expect(muzzleFgTris.length, `acid muzzle ${mode.key}: fg ring present`).toBeGreaterThanOrEqual(10);
        expect(Math.max(...muzzleBackTris.map((t) => t.order))).toBeLessThan(Math.min(...muzzleFgTris.map((t) => t.order)));

        // Head disk at exact live bolt head position
        const activeSpit = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        const headX = activeSpit.headX;
        const headY = activeSpit.headY;
        const headBackTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === BACKING_DARK_HEX && Math.hypot(cx - headX, cy - headY) < 7;
        });
        const headFgTris = s.fxGfx.triangles.filter((t) => {
          const cx = (t.x0 + t.x1 + t.x2) / 3;
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === mode.expectFg && Math.hypot(cx - headX, cy - headY) < 5;
        });
        expect(headBackTris.length, `acid head disk ${mode.key}: 6 fan dark backing tris`).toBeGreaterThanOrEqual(6);
        expect(headFgTris.length, `acid head disk ${mode.key}: 6 fan fg tris`).toBeGreaterThanOrEqual(6);
        expect(Math.max(...headBackTris.map((t) => t.order))).toBeLessThan(Math.min(...headFgTris.map((t) => t.order)));
        const headBackRadius = Math.max(...headBackTris.flatMap((t) => [Math.hypot(t.x0 - headX, t.y0 - headY), Math.hypot(t.x1 - headX, t.y1 - headY), Math.hypot(t.x2 - headX, t.y2 - headY)]));
        const headFgRadius = Math.max(...headFgTris.flatMap((t) => [Math.hypot(t.x0 - headX, t.y0 - headY), Math.hypot(t.x1 - headX, t.y1 - headY), Math.hypot(t.x2 - headX, t.y2 - headY)]));
        expect(headBackRadius - headFgRadius, `acid head disk ${mode.key}: +2.0px radius contour`).toBeGreaterThanOrEqual(1.95);

        muzzleRes[mode.key] = { backAlpha: muzzleBackTris[0]!.alpha, fgColor: muzzleFgTris[0]!.color, fgAlpha: muzzleFgTris[0]!.alpha };
        headRes[mode.key] = { backAlpha: headBackTris[0]!.alpha, fgColor: headFgTris[0]!.color, fgAlpha: headFgTris[0]!.alpha };
      }

      assertBackedContrastAndMonotonicity(
        'acid-muzzle',
        muzzleRes.off.backAlpha, muzzleRes.off.fgColor, muzzleRes.off.fgAlpha,
        muzzleRes.on.backAlpha, muzzleRes.on.fgColor, muzzleRes.on.fgAlpha,
        fourSurfaces,
      );
      assertBackedContrastAndMonotonicity(
        'acid-head',
        headRes.off.backAlpha, headRes.off.fgColor, headRes.off.fgAlpha,
        headRes.on.backAlpha, headRes.on.fgColor, headRes.on.fgAlpha,
        fourSurfaces,
      );

      // Throttled !bolt.bright acid spit MUST stay strictly unbacked
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(240, 260, 240, 620, s.accessibility, 'acid'); // bright=true arms 340ms cooldown
      s.hordeSpecialFx.update(20, s.accessibility);
      // Clear first bolt by letting only 2nd bolt live: trigger 2nd acid spit (bright=false) after moving 1st out of active via 400ms? No, just trigger at different X and filter!
      s.hordeSpecialFx.triggerSpitterAttack(360, 260, 360, 620, s.accessibility, 'acid'); // bright=false!
      s.hordeSpecialFx.update(20, s.accessibility);
      expect(s.hordeSpecialFx.getActiveSpitsView().some((b) => b.bright === false)).toBe(true);
      s.fxGfx.clear();
      s.drawHordeSpecialFx(s.fxGfx, true);
      const throttledAcidTris = s.fxGfx.triangles.filter((t) => (t.x0 + t.x1 + t.x2) / 3 >= 330);
      expect(throttledAcidTris.length).toBeGreaterThan(0);
      expect(throttledAcidTris.some((t) => t.color === BACKING_DARK_HEX), '!bolt.bright acid must skip dark backing').toBe(false);
      const raster = measureMaxRasterDeltaL(throttledAcidTris, strobeSurfaces, 1.5);
      expect(raster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(raster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);
    });

    it('5. backs drawTurret bright #49 aegisDischarge rings on fxGfx strictly after active muzzleFlash (keeping !bright unbacked) + defers overheat & danger urgent rings after barrelHotAura & drawTurretBarrelProfile (pierce_slug/escalating_lance) + redline-entry ring', () => {
      const { s } = mountHarness();
      const tx = s.sim.turret.x;
      const ty = s.sim.turret.y;
      const origSpec = s.sim.turret.spec;

      // 5A. #49 aegisDischarge bright === true: outer (20 seg), inner (16 seg), muzzle (12 seg) Pass-1 dark backings on fxGfx strictly BEFORE Pass-2 foreground rings
      const disOuter: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      const disInner: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      const disMuzzle: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };

      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, outerC: 0x38d9c4, innerC: 0xeab34c, muzzleC: 0x5ee0bd },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, outerC: 0x7efce8, innerC: 0xfde047, muzzleC: 0x99f6e4 },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.redlineEnterFlashMs = 9999;
        s.muzzleFlash.remainingMs = 0;
        s.aegisDischargeFlashMs = 220;
        s.aegisDischargeFlashBright = true;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);

        const backTris = s.worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
        const nonBackWorldTris = s.worldGfx.triangles.filter((t) => t.color !== BACKING_DARK_HEX);
        const outerFg = s.fxGfx.triangles.filter((t) => t.color === mode.outerC);
        const innerFg = s.fxGfx.triangles.filter((t) => t.color === mode.innerC);
        const muzzleFg = s.fxGfx.triangles.filter((t) => t.color === mode.muzzleC);

        // Idle turret (zero prior fxGfx overlays): 96 Pass-1 dark backing tris sit at very end of worldGfx (depth 10 < fxGfx 20)
        // strictly AFTER all turret/barrel/cap/LED geometry and strictly BEFORE the 3 foreground rings on fxGfx (zero intervening fxGfx tris)
        expect(backTris.length, `aegisDischarge bright idle ${mode.key}: 96 dark backing tris at end of worldGfx (outer+inner+muzzle)`).toBe(96);
        expect(
          Math.min(...backTris.map((t) => t.order)),
          `aegisDischarge bright idle ${mode.key}: dark backings strictly AFTER all turret/barrel/cap/LED primitives on worldGfx`,
        ).toBeGreaterThan(Math.max(...nonBackWorldTris.map((t) => t.order)));
        expect(s.fxGfx.triangles.length, `aegisDischarge bright idle ${mode.key}: exact 96 foreground tris on fxGfx (0 intervening prior fxGfx overlays)`).toBe(96);
        expect(outerFg.length).toBe(40);
        expect(innerFg.length).toBe(32);
        expect(muzzleFg.length).toBe(24);
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);

        disOuter[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: outerFg[0]!.color, fgAlpha: outerFg[0]!.alpha };
        disInner[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: innerFg[0]!.color, fgAlpha: innerFg[0]!.alpha };
        disMuzzle[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: muzzleFg[0]!.color, fgAlpha: muzzleFg[0]!.alpha };
      }

      assertBackedContrastAndMonotonicity('aegisDischarge-outer', disOuter.off.backAlpha, disOuter.off.fgColor, disOuter.off.fgAlpha, disOuter.on.backAlpha, disOuter.on.fgColor, disOuter.on.fgAlpha, fourSurfaces);
      assertBackedContrastAndMonotonicity('aegisDischarge-inner', disInner.off.backAlpha, disInner.off.fgColor, disInner.off.fgAlpha, disInner.on.backAlpha, disInner.on.fgColor, disInner.on.fgAlpha, fourSurfaces);
      assertBackedContrastAndMonotonicity('aegisDischarge-muzzle', disMuzzle.off.backAlpha, disMuzzle.off.fgColor, disMuzzle.off.fgAlpha, disMuzzle.on.backAlpha, disMuzzle.on.fgColor, disMuzzle.on.fgAlpha, fourSurfaces);

      // 5A-Layering: With active bright muzzleFlash (0xffffff/0xfde047 on fxGfx), #49 aegisDischarge muzzle ring dark backing MUST emit on fxGfx strictly AFTER muzzleFlash AND strictly BEFORE teal muzzle ring foreground!
      for (const inRedline of [false, true]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.redlineEnterFlashMs = 9999;
        s.muzzleFlash = {
          x: tx,
          y: ty - 34,
          angle: -Math.PI / 2,
          remainingMs: 52,
          totalMs: 52,
          inRedline,
          bright: true,
        };
        s.aegisDischargeFlashMs = 220;
        s.aegisDischargeFlashBright = true;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);

        expect(
          s.worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX).length,
          `aegisDischarge + active muzzleFlash (redline=${inRedline}): 0 dark backings buried on worldGfx`,
        ).toBe(0);
        const muzzleCoreColor = inRedline ? 0xfde047 : 0xffffff;
        const muzzleCoreTris = s.fxGfx.triangles.filter((t) => {
          const cy = (t.y0 + t.y1 + t.y2) / 3;
          return t.color === muzzleCoreColor && cy < ty - 25;
        });
        expect(muzzleCoreTris.length, `active muzzleFlash (redline=${inRedline}) emits bright core on fxGfx`).toBeGreaterThanOrEqual(6);
        const lastMuzzleFlashOrder = Math.max(...muzzleCoreTris.map((t) => t.order));

        const aegisBackOnFxAfterFlash = s.fxGfx.triangles.filter(
          (t) => t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && t.order > lastMuzzleFlashOrder,
        );
        expect(
          aegisBackOnFxAfterFlash.length,
          `aegisDischarge (redline=${inRedline}): all 96 Pass-1 dark backing tris emit on fxGfx strictly AFTER active muzzleFlash`,
        ).toBe(96);
        // Last 24 backing tris are the 12-seg muzzle ring backing centered at (tx, ty - 34)
        const aegisMuzzleBackTris = aegisBackOnFxAfterFlash.slice(72);
        expect(aegisMuzzleBackTris.length).toBe(24);
        const aegisMuzzleFgTris = s.fxGfx.triangles.filter((t) => t.color === 0x99f6e4);
        expect(aegisMuzzleFgTris.length).toBe(24);
        expect(
          Math.min(...aegisMuzzleBackTris.map((t) => t.order)),
          `aegisDischarge muzzle backing strictly AFTER active muzzleFlash (redline=${inRedline})`,
        ).toBeGreaterThan(lastMuzzleFlashOrder);
        expect(
          Math.max(...aegisMuzzleBackTris.map((t) => t.order)),
          `aegisDischarge muzzle backing strictly BEFORE teal muzzle ring fg (redline=${inRedline})`,
        ).toBeLessThan(Math.min(...aegisMuzzleFgTris.map((t) => t.order)));
      }
      s.muzzleFlash.remainingMs = 0;

      // 5A-WorldFxLayering ([R65-F5-R2]): In full renderWorld(1) with cool/idle turret (muzzleFlash=0, breachFlashMs=0, projectiles=[])
      // and an active downward Boss blastBand overlapping #49 aegisDischarge at DEFENSE_LINE_Y, Pass-1 dark backings MUST emit on fxGfx
      // strictly AFTER the last blastBand triangle and strictly BEFORE Pass-2 #49 foreground rings (0 buried on worldGfx).
      const blastBandColorSet = new Set([0xff5a1f, 0xf97316, 0xff6b1a, 0xfef08a, 0xfff7ed, 0xfef3c7, 0xfbbf24]);
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, outerC: 0x38d9c4, innerC: 0xeab34c, muzzleC: 0x5ee0bd },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, outerC: 0x7efce8, innerC: 0xfde047, muzzleC: 0x99f6e4 },
      ]) {
        s.resetTransientWorldFxPools();
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.sim.ashers = [];
        s.sim.projectiles = [];
        s.sim.painShackles = [];
        s.sim.turret.overheated = false;
        s.sim.turret.heat = 0;
        s.sim.turret.inRedlineZone = false;
        s.redlineEnterFlashMs = 9999;
        s.muzzleFlash.remainingMs = 0;
        s.breachFlashMs = 0;
        s.spawnBlastBand(ROAD_LEFT, ROAD_RIGHT, 260, DEFENSE_LINE_Y, 340, true);
        const downBand = s.blastBands.find((b) => b.active)!;
        downBand.elapsedMs = 187;
        s.aegisDischargeFlashMs = 220;
        s.aegisDischargeFlashBright = true;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.renderWorld(1);

        expect(s.worldGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        expect(s.fxGfx.strokeRectCalls).toBe(0);

        const worldAegisBackTris = s.worldGfx.triangles.filter(
          (t) => t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4,
        );
        expect(
          worldAegisBackTris.length,
          `renderWorld(1) blastBand + #49 aegisDischarge (${mode.key}): 0 #49 dark backing tris buried on worldGfx`,
        ).toBe(0);

        const blastBandFgTris = s.fxGfx.triangles.filter((t) => blastBandColorSet.has(t.color));
        expect(
          blastBandFgTris.length,
          `renderWorld(1) active downward blastBand (${mode.key}) emits foreground tris on fxGfx`,
        ).toBeGreaterThanOrEqual(6);
        const lastBlastBandOrder = Math.max(...blastBandFgTris.map((t) => t.order));

        const aegisBackAfterBand = s.fxGfx.triangles.filter(
          (t) => t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && t.order > lastBlastBandOrder,
        );
        expect(
          aegisBackAfterBand.length,
          `renderWorld(1) blastBand + #49 aegisDischarge (${mode.key}): all 96 Pass-1 dark backing tris emit on fxGfx strictly AFTER last blastBand tri`,
        ).toBe(96);

        const aegisFgColors = new Set([mode.outerC, mode.innerC, mode.muzzleC]);
        const aegisFgTris = s.fxGfx.triangles.filter((t) => aegisFgColors.has(t.color));
        expect(aegisFgTris.length, `renderWorld(1) #49 aegisDischarge (${mode.key}): exact 96 Pass-2 fg tris`).toBe(96);
        expect(
          Math.min(...aegisBackAfterBand.map((t) => t.order)),
          `renderWorld(1) #49 Pass-1 backings strictly AFTER last blastBand tri (${mode.key})`,
        ).toBeGreaterThan(lastBlastBandOrder);
        expect(
          Math.max(...aegisBackAfterBand.map((t) => t.order)),
          `renderWorld(1) #49 Pass-1 backings strictly BEFORE Pass-2 #49 foreground rings (${mode.key})`,
        ).toBeLessThan(Math.min(...aegisFgTris.map((t) => t.order)));
      }
      s.resetTransientWorldFxPools();

      // !aegisDischargeFlashBright MUST stay strictly unbacked on BOTH worldGfx & fxGfx (0 dark backing tris, |ΔL| < 0.09)
      s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.aegisDischargeFlashMs = 220;
      s.aegisDischargeFlashBright = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
      expect(s.worldGfx.triangles.some((t) => t.color === BACKING_DARK_HEX), '!aegisDischargeFlashBright must skip dark backing on worldGfx').toBe(false);
      expect(s.fxGfx.triangles.some((t) => t.color === BACKING_DARK_HEX), '!aegisDischargeFlashBright must skip dark backing on fxGfx').toBe(false);
      const throttledDisRaster = measureMaxRasterDeltaL(s.fxGfx.triangles, strobeSurfaces, 1.5);
      expect(throttledDisRaster.maxFloat).toBeLessThan(MAX_THROTTLED_DELTA_L);
      expect(throttledDisRaster.max8Bit).toBeLessThan(MAX_THROTTLED_DELTA_L);
      s.aegisDischargeFlashMs = 0;

      // 5B. Turret overheat ring (r=40..43): deferred backing at very end of worldGfx (depth 10) strictly AFTER barrelHotAura & drawTurretBarrelProfile (incl. pierce_slug & escalating_lance) and strictly BELOW fg on fxGfx (depth 20)
      const ohRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const delivery of ['rapid_stream', 'pierce_slug', 'escalating_lance'] as const) {
        s.sim.turret.spec = { ...origSpec, delivery };
        for (const mode of [
          { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0xf47070 },
          { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0xf87171 },
        ]) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
          s.sim.turret.overheated = true;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat;
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          const backTris = s.worldGfx.triangles.filter((t) => {
            const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - tx, (t.y0 + t.y1 + t.y2) / 3 - ty);
            return t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && r > 35;
          });
          const nonBackWorldTris = s.worldGfx.triangles.filter((t) => !backTris.includes(t));
          const fgTris = s.fxGfx.triangles.filter((t) => t.color === mode.expectFg);
          expect(backTris.length, `turret overheat ring (${delivery} ${mode.key}): 40 dark backing tris on worldGfx`).toBe(40);
          expect(fgTris.length, `turret overheat ring (${delivery} ${mode.key}): 40 fg tris on fxGfx`).toBe(40);
          expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
          expect(
            Math.min(...backTris.map((t) => t.order)),
            `overheat ring dark backing (${delivery} ${mode.key}) must be emitted strictly AFTER all worldGfx barrel/hot-aura/cap/LED primitives`,
          ).toBeGreaterThan(Math.max(...nonBackWorldTris.map((t) => t.order)));
          if (delivery === 'pierce_slug' || delivery === 'escalating_lance') {
            // Confirm barrel / hot-aura geometry genuinely reaches r >= 40px where overheat ring sits
            const maxBarrelReach = Math.max(
              ...nonBackWorldTris.flatMap((t) => [ty - t.y0, ty - t.y1, ty - t.y2]),
            );
            expect(maxBarrelReach, `${delivery} barrel/aura reaches into overheat ring zone (>= 40px)`).toBeGreaterThanOrEqual(40);
          }
          if (delivery === 'rapid_stream') {
            ohRes[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgTris[0]!.color, fgAlpha: fgTris[0]!.alpha };
          }
        }
      }
      assertBackedContrastAndMonotonicity('turret-overheat-ring', ohRes.off.backAlpha, ohRes.off.fgColor, ohRes.off.fgAlpha, ohRes.on.backAlpha, ohRes.on.fgColor, ohRes.on.fgAlpha, fourSurfaces);

      // 5C. Danger urgent outer ring (r=39.2..41.4, heat >= 92%): deferred backing at very end of worldGfx (depth 10) strictly AFTER barrelHotAura & drawTurretBarrelProfile (incl. pierce_slug & escalating_lance) and strictly BELOW fg on fxGfx (depth 20)
      const dangerRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const delivery of ['rapid_stream', 'pierce_slug', 'escalating_lance'] as const) {
        s.sim.turret.spec = { ...origSpec, delivery };
        for (const mode of [
          { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0xf47070 },
          { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0xf87171 },
        ]) {
          s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
          s.sim.turret.overheated = false;
          s.sim.turret.inRedlineZone = false;
          s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.95;
          s.redlineEnterFlashMs = 9999;
          s.worldGfx.clear();
          s.fxGfx.clear();
          s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
          expect(s.worldGfx.strokePathCalls).toBe(0);
          expect(s.fxGfx.strokePathCalls).toBe(0);
          // Filter outer urgent ring tris (distance from turret center > 35)
          const backTris = s.worldGfx.triangles.filter((t) => {
            const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - tx, (t.y0 + t.y1 + t.y2) / 3 - ty);
            return t.color === BACKING_DARK_HEX && Math.abs(t.alpha - 0.88) < 1e-4 && r > 35;
          });
          const nonBackWorldTris = s.worldGfx.triangles.filter((t) => !backTris.includes(t));
          const fgTris = s.fxGfx.triangles.filter((t) => {
            const r = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - tx, (t.y0 + t.y1 + t.y2) / 3 - ty);
            return t.color === mode.expectFg && r > 35;
          });
          expect(backTris.length, `danger urgent ring (${delivery} ${mode.key}): 36 dark backing tris on worldGfx`).toBe(36);
          expect(fgTris.length, `danger urgent ring (${delivery} ${mode.key}): 36 fg tris on fxGfx`).toBe(36);
          expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
          expect(
            Math.min(...backTris.map((t) => t.order)),
            `danger urgent ring dark backing (${delivery} ${mode.key}) must be emitted strictly AFTER all worldGfx barrel/hot-aura/cap/LED primitives`,
          ).toBeGreaterThan(Math.max(...nonBackWorldTris.map((t) => t.order)));
          if (delivery === 'pierce_slug' || delivery === 'escalating_lance') {
            const maxBarrelReach = Math.max(
              ...nonBackWorldTris.flatMap((t) => [ty - t.y0, ty - t.y1, ty - t.y2]),
            );
            expect(maxBarrelReach, `${delivery} barrel/aura reaches into danger urgent ring zone (>= 40px)`).toBeGreaterThanOrEqual(40);
          }
          if (delivery === 'rapid_stream') {
            dangerRes[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgTris[0]!.color, fgAlpha: fgTris[0]!.alpha };
          }
        }
      }
      s.sim.turret.spec = origSpec;
      assertBackedContrastAndMonotonicity('turret-danger-urgent-ring', dangerRes.off.backAlpha, dangerRes.off.fgColor, dangerRes.off.fgAlpha, dangerRes.on.backAlpha, dangerRes.on.fgColor, dangerRes.on.fgAlpha, fourSurfaces);

      // 5D. Redline-entry ignition ring (redlineEnterFlashMs = 20)
      const rlRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0xd99226 },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0xfde047 },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.sim.turret.overheated = false;
        s.sim.turret.inRedlineZone = true;
        s.sim.turret.heat = s.sim.turret.spec.maxHeat * 0.78;
        s.redlineEnterFlashMs = 20;
        s.worldGfx.clear();
        s.fxGfx.clear();
        s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0);
        expect(s.fxGfx.strokePathCalls).toBe(0);
        const backTris = s.fxGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
        const fgTris = s.fxGfx.triangles.filter((t) => t.color === mode.expectFg);
        expect(backTris.length, `redline-entry ring ${mode.key}: 36 dark backing tris`).toBe(36);
        expect(fgTris.length, `redline-entry ring ${mode.key}: 36 fg tris`).toBe(36);
        expect(Math.max(...backTris.map((t) => t.order))).toBeLessThan(Math.min(...fgTris.map((t) => t.order)));
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
        rlRes[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgTris[0]!.color, fgAlpha: fgTris[0]!.alpha };
      }
      assertBackedContrastAndMonotonicity('turret-redline-entry-ring', rlRes.off.backAlpha, rlRes.off.fgColor, rlRes.off.fgAlpha, rlRes.on.backAlpha, rlRes.on.fgColor, rlRes.on.fgAlpha, fourSurfaces);
    });

    it('6. [R67-F5] backs drawTetherAnchorHalo ring & Boss wing tether anchor emitter ring with +2.0px 0x0d1015 @ 0.88 (zero strokePath)', () => {
      const { s } = mountHarness();

      const boss = makeAsher({
        id: 6850,
        kind: 'tidebringer-veilcaster',
        tidebringerId: 'tidebringer-veilcaster',
        archetype: 'warden',
        isBoss: true,
        radius: 44,
        x: TURRET_X,
        y: 260,
        hp: 1500,
        maxHp: 2000,
        shieldTetherReduction: 0.5,
        activeTetherCount: 1,
        shieldTetherMaxLinks: 2,
        phaseTransitionTicks: 0,
        entranceComplete: true,
      });
      const escort = makeAsher({
        id: 6851,
        kind: 'fissure-husk',
        summonerBossId: boss.id,
        x: 180,
        y: 360,
        radius: 16,
        hp: 120,
        maxHp: 120,
      });
      s.sim.ashers = [boss, escort];
      s.renderInterp.snap(s.sim);

      // 6A. drawTetherAnchorHalo escort ring
      const haloRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0x5ea3cc },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0x7dd3fc },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.worldGfx.clear();
        s.drawTetherAnchorHalo(s.worldGfx, escort, escort.x, escort.y, mode.flashEnabled);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        const backTris = s.worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
        const fgRingTris = s.worldGfx.triangles.filter((t) => t.color === mode.expectFg).slice(0, 32);
        expect(backTris.length, `tetherAnchorHalo ${mode.key}: 32 dark backing tris`).toBe(32);
        expect(fgRingTris.length, `tetherAnchorHalo ${mode.key}: 32 fg ring tris`).toBe(32);
        expect(Math.max(...backTris.map((t) => t.order))).toBeLessThan(Math.min(...fgRingTris.map((t) => t.order)));
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
        haloRes[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgRingTris[0]!.color, fgAlpha: fgRingTris[0]!.alpha };
      }
      assertBackedContrastAndMonotonicity('tether-anchor-halo', haloRes.off.backAlpha, haloRes.off.fgColor, haloRes.off.fgAlpha, haloRes.on.backAlpha, haloRes.on.fgColor, haloRes.on.fgAlpha, fourSurfaces);

      // 6B. Wing emitter anchor ring on Boss in drawBossGroundLayer
      const emitterRes: Record<'off' | 'on', { backAlpha: number; fgColor: number; fgAlpha: number }> = {
        off: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
        on: { backAlpha: 0, fgColor: 0, fgAlpha: 0 },
      };
      for (const mode of [
        { key: 'off' as const, flashEnabled: false, flashIntensity: 0, expectFg: 0x5ea3cc },
        { key: 'on' as const, flashEnabled: true, flashIntensity: 1.0, expectFg: 0x7dd3fc },
      ]) {
        s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: mode.flashEnabled, flashIntensity: mode.flashIntensity };
        s.worldGfx.clear();
        s.drawBossGroundLayer(s.worldGfx, boss, boss.x, boss.y, mode.flashEnabled, 1, 0, 0, [boss, escort]);
        expect(s.worldGfx.strokePathCalls).toBe(0);
        // Wing emitter ring is at side = -1 (escort.x=180 < boss.x=270), startY = boss.y + visR * 0.08
        const backTris = s.worldGfx.triangles.filter((t) => t.color === BACKING_DARK_HEX);
        expect(backTris.length, `tether wing emitter ${mode.key}: 16 dark backing tris`).toBe(16);
        const fgAfterBack = s.worldGfx.triangles.filter(
          (t) => t.color === mode.expectFg && t.order > Math.max(...backTris.map((b) => b.order)),
        );
        expect(fgAfterBack.length, `tether wing emitter ${mode.key}: 16 fg ring tris strictly after dark backing`).toBe(16);
        expect(backTris[0]!.alpha).toBeCloseTo(0.88, 4);
        emitterRes[mode.key] = { backAlpha: backTris[0]!.alpha, fgColor: fgAfterBack[0]!.color, fgAlpha: fgAfterBack[0]!.alpha };
      }
      assertBackedContrastAndMonotonicity('tether-wing-emitter', emitterRes.off.backAlpha, emitterRes.off.fgColor, emitterRes.off.fgAlpha, emitterRes.on.backAlpha, emitterRes.on.fgColor, emitterRes.on.fgAlpha, fourSurfaces);
    });
  });
});
