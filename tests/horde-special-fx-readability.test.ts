import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  BULWARK_AURA_PULSE_HZ,
  DEFAULT_ACCESSIBILITY,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_FLASH_SPARK_COLOR,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type AccessibilitySettings,
  type BulwarkAuraTone,
  type GraphicsLike,
  type HordeSpecialFxController,
} from '../src/render/index.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  type SimState,
} from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Contrast Helpers (Road Surfaces + 0x/1x/2x Aura)
// ---------------------------------------------------------------------------

const BACKING_HEX = 0x0d1015;
const SURFACE_ASPHALT = 0x25282f;
const SURFACE_CENTERLINE = 0x685434;
const SURFACE_HAZARD_STRIPE = 0xbc8025;
const SURFACE_BULWARK_2X = 0x416674;

const HOSTILE_FX_SURFACES = [
  { label: '#25282f-asphalt', hex: SURFACE_ASPHALT },
  { label: '#685434-centerline', hex: SURFACE_CENTERLINE },
  { label: '#bc8025-hazard', hex: SURFACE_HAZARD_STRIPE },
  { label: '#416674-2x-bulwark', hex: SURFACE_BULWARK_2X },
] as const;

const DARK_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const STROBE_SURFACES = [
  { label: '#25282f', hex: 0x25282f },
  { label: '#333845', hex: 0x333845 },
  { label: '#685434', hex: 0x685434 },
  { label: '#bc8025', hex: 0xbc8025 },
  { label: '#416674', hex: 0x416674 },
] as const;

const SEVEN_FLASH_TIERS = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
] as const;

const AURA_FLASH_TIERS = [
  { label: 'OFF(0%)', flashEnabled: false, flashIntensity: 0 },
  { label: 'ON(1%)', flashEnabled: true, flashIntensity: 0.01 },
  { label: 'ON(50%)', flashEnabled: true, flashIntensity: 0.5 },
  { label: 'ON(100%)', flashEnabled: true, flashIntensity: 1.0 },
] as const;

const AURA_LAYERS = [
  { label: 'bare', count: 0 as const },
  { label: '1x-aura', count: 1 as const },
  { label: '2x-aura', count: 2 as const },
] as const;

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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function computeBackedMetrics(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  surfaceHex: number,
): {
  readonly backVsBgFloat: number;
  readonly backVsBg8Bit: number;
  readonly fgVsBackFloat: number;
  readonly fgVsBack8Bit: number;
  readonly fgLumFloat: number;
  readonly fgLum8Bit: number;
} {
  const bg = unpackHex(surfaceHex);
  const bkF = blendFloat(unpackHex(backHex), backAlpha, bg);
  const bk8 = blend8Bit(unpackHex(backHex), backAlpha, bg);
  const fgF = blendFloat(unpackHex(fgHex), fgAlpha, bkF);
  const fg8 = blend8Bit(unpackHex(fgHex), fgAlpha, bk8);
  const lBg = rgbLum(bg);
  const lBkF = rgbLum(bkF);
  const lBk8 = rgbLum(bk8);
  const lFgF = rgbLum(fgF);
  const lFg8 = rgbLum(fg8);
  return {
    backVsBgFloat: contrastRatio(lBkF, lBg),
    backVsBg8Bit: contrastRatio(lBk8, lBg),
    fgVsBackFloat: contrastRatio(lFgF, lBkF),
    fgVsBack8Bit: contrastRatio(lFg8, lBk8),
    fgLumFloat: lFgF,
    fgLum8Bit: lFg8,
  };
}

function buildAuraPhases(): ReadonlyArray<{
  readonly label: string;
  readonly tones: readonly BulwarkAuraTone[];
}> {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const troughMs = periodMs * 0.75;
  const peakMs = periodMs * 0.25;
  return [
    {
      label: 'aura-trough',
      tones: AURA_FLASH_TIERS.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          troughMs,
        ),
      ),
    },
    {
      label: 'aura-peak',
      tones: AURA_FLASH_TIERS.map((t) =>
        fillBulwarkAuraVisualTone(
          createBulwarkAuraToneScratch(),
          t.flashEnabled,
          t.flashIntensity,
          peakMs,
        ),
      ),
    },
  ];
}

function computeCrOverAuraMatrix(
  fgHex: number,
  fgAlpha: number,
  backHex: number,
  backAlpha: number,
  auraPhases: ReadonlyArray<{ readonly label: string; readonly tones: readonly BulwarkAuraTone[] }>,
): { readonly minFloat: number; readonly min8Bit: number } {
  const fgRgb = unpackHex(fgHex);
  const bkRgb = unpackHex(backHex);
  let minFloat = Number.POSITIVE_INFINITY;
  let min8Bit = Number.POSITIVE_INFINITY;

  for (const phase of auraPhases) {
    for (const surf of DARK_SURFACES) {
      for (const layer of AURA_LAYERS) {
        for (let i = 0; i < AURA_FLASH_TIERS.length; i += 1) {
          const aura = phase.tones[i]!;
          const fillRgb = unpackHex(aura.fillColor);
          let bgF = unpackHex(surf.hex);
          let bg8 = unpackHex(surf.hex);
          for (let l = 0; l < layer.count; l += 1) {
            bgF = blendFloat(fillRgb, aura.fillAlpha, bgF);
            bg8 = blend8Bit(fillRgb, aura.fillAlpha, bg8);
          }
          const bkF = blendFloat(bkRgb, backAlpha, bgF);
          const bk8 = blend8Bit(bkRgb, backAlpha, bg8);
          const outF = blendFloat(fgRgb, fgAlpha, bkF);
          const out8 = blend8Bit(fgRgb, fgAlpha, bk8);
          const crF = contrastRatio(rgbLum(outF), rgbLum(bkF));
          const cr8 = contrastRatio(rgbLum(out8), rgbLum(bk8));
          if (crF < minFloat) minFloat = crF;
          if (cr8 < min8Bit) min8Bit = cr8;
        }
      }
    }
  }
  return { minFloat, min8Bit };
}

function lerpHexRef(c1: number, c2: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const r1 = (c1 >> 16) & 0xff;
  const g1 = (c1 >> 8) & 0xff;
  const b1 = c1 & 0xff;
  const r2 = (c2 >> 16) & 0xff;
  const g2 = (c2 >> 8) & 0xff;
  const b2 = c2 & 0xff;
  return (
    (Math.round(r1 + (r2 - r1) * k) << 16) |
    (Math.round(g1 + (g2 - g1) * k) << 8) |
    Math.round(b1 + (b2 - b1) * k)
  );
}

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D Graphics Spy + Headless Phaser Harness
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

interface RecordedStroke {
  readonly order: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface RecordedFill {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly points: readonly (readonly [number, number])[];
}

interface ReconstructedSegment {
  readonly firstOrder: number;
  readonly lastOrder: number;
  readonly midX: number;
  readonly midY: number;
  readonly length: number;
  readonly width: number;
  readonly color: number;
  readonly alpha: number;
}

function reconstructSegmentsFromTriangles(tris: readonly RecordedTri[]): ReconstructedSegment[] {
  const out: ReconstructedSegment[] = [];
  for (let i = 0; i + 1 < tris.length; i += 2) {
    const t0 = tris[i]!;
    const t1 = tris[i + 1]!;
    if (t0.color !== t1.color || Math.abs(t0.alpha - t1.alpha) > 1e-6) {
      i -= 1;
      continue;
    }
    const width = Math.hypot(t0.x2 - t0.x1, t0.y2 - t0.y1);
    const length = Math.hypot(t0.x1 - t0.x0, t0.y1 - t0.y0);
    const midX = (t0.x0 + t0.x2) * 0.5;
    const midY = (t0.y0 + t0.y2) * 0.5;
    out.push({
      firstOrder: t0.order,
      lastOrder: t1.order,
      midX,
      midY,
      length,
      width,
      color: t0.color,
      alpha: t0.alpha,
    });
  }
  return out;
}

function findMatchingBackingSegment(
  segments: readonly ReconstructedSegment[],
  fg: ReconstructedSegment,
  expectedBackColor: number,
  expectedWidthDelta: number,
): ReconstructedSegment | null {
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i]!;
    if (
      s.color === expectedBackColor &&
      s.lastOrder < fg.firstOrder &&
      Math.hypot(s.midX - fg.midX, s.midY - fg.midY) < 0.25 &&
      Math.abs(s.length - fg.length) < 0.25 &&
      Math.abs(s.width - (fg.width + expectedWidthDelta)) < 0.15
    ) {
      return s;
    }
  }
  return null;
}

function measureRingRadialWidth(tris: readonly RecordedTri[], cx: number, cy: number): number {
  let minR = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    for (const [vx, vy] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const d = Math.hypot(vx - cx, vy - cy);
      if (d < minR) minR = d;
      if (d > maxR) maxR = d;
    }
  }
  return maxR - minR;
}

function measureDiskMaxRadius(tris: readonly RecordedTri[], cx: number, cy: number): number {
  let maxR = 0;
  for (const t of tris) {
    for (const [vx, vy] of [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ] as const) {
      const d = Math.hypot(vx - cx, vy - cy);
      if (d > maxR) maxR = d;
    }
  }
  return maxR;
}

class RecordingGraphics implements GraphicsLike {
  public fillColor = 0xffffff;
  public fillAlpha = 1;
  public lineWidth = 1;
  public lineColor = 0xffffff;
  public lineAlpha = 1;
  public opSeq = 0;
  public triangles: RecordedTri[] = [];
  public strokes: RecordedStroke[] = [];
  public fills: RecordedFill[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public fillStyleCalls = 0;
  public nonFiniteStyleCalls = 0;
  public depth = 0;
  private curPoints: Array<readonly [number, number]> = [];

  public clear(): this {
    this.opSeq = 0;
    this.triangles.length = 0;
    this.strokes.length = 0;
    this.fills.length = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.fillStyleCalls = 0;
    this.nonFiniteStyleCalls = 0;
    this.curPoints = [];
    return this;
  }
  public setDepth(d: number): this {
    this.depth = d;
    return this;
  }
  public setScrollFactor(): this {
    return this;
  }
  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    if (!Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteStyleCalls += 1;
    }
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  public lineStyle(width: number, color: number, alpha = 1): this {
    if (!Number.isFinite(width) || !Number.isFinite(color) || !Number.isFinite(alpha)) {
      this.nonFiniteStyleCalls += 1;
    }
    this.lineWidth = width;
    this.lineColor = color;
    this.lineAlpha = alpha;
    return this;
  }
  public fillRect(): this {
    return this;
  }
  public strokeRect(): this {
    return this;
  }
  public fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.opSeq++,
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
  public beginPath(): this {
    this.curPoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.curPoints.push([x, y]);
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.fillPathCalls += 1;
    this.fills.push({
      order: this.opSeq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    this.strokes.push({
      order: this.opSeq++,
      width: this.lineWidth,
      color: this.lineColor,
      alpha: this.lineAlpha,
      points: this.curPoints.slice(),
    });
    return this;
  }
  public generateTexture(): this {
    return this;
  }
  public destroy(): void {}
}

function createCanvas2DFallbackGraphics(): RecordingGraphics {
  const g = new RecordingGraphics();
  (g as unknown as { fillTriangle: undefined }).fillTriangle = undefined;
  return g;
}

function assertAllWebGLInsideClip(g: RecordingGraphics, label: string): void {
  expect(g.strokePathCalls, `${label}: WebGL 0 strokePath`).toBe(0);
  for (const t of g.triangles) {
    for (const vx of [t.x0, t.x1, t.x2]) {
      expect(Number.isFinite(vx), `${label}: finite vx`).toBe(true);
      expect(vx, `${label}: vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(vx, `${label}: vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
    }
    for (const vy of [t.y0, t.y1, t.y2]) {
      expect(Number.isFinite(vy), `${label}: finite vy`).toBe(true);
      expect(vy, `${label}: vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(vy, `${label}: vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }
  }
}

function assertAllCanvas2DInsideClip(g: RecordingGraphics, label: string): void {
  expect(g.triangles.length, `${label}: Canvas2D emits 0 fillTriangle`).toBe(0);
  for (const f of g.fills) {
    for (const [vx, vy] of f.points) {
      expect(Number.isFinite(vx), `${label}: fill finite vx`).toBe(true);
      expect(Number.isFinite(vy), `${label}: fill finite vy`).toBe(true);
      expect(vx, `${label}: fill vx=${vx} >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-4);
      expect(vx, `${label}: fill vx=${vx} <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-4);
      expect(vy, `${label}: fill vy=${vy} >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-4);
      expect(vy, `${label}: fill vy=${vy} <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-4);
    }
  }
  for (const st of g.strokes) {
    const halfW = st.width * 0.5;
    for (const [vx, vy] of st.points) {
      expect(Number.isFinite(vx), `${label}: stroke finite vx`).toBe(true);
      expect(Number.isFinite(vy), `${label}: stroke finite vy`).toBe(true);
      expect(vx - halfW, `${label}: stroke left >= ROAD_LEFT`).toBeGreaterThanOrEqual(ROAD_LEFT - 1e-3);
      expect(vx + halfW, `${label}: stroke right <= ROAD_RIGHT`).toBeLessThanOrEqual(ROAD_RIGHT + 1e-3);
      expect(vy - halfW, `${label}: stroke top >= TOP_ENGAGE_Y`).toBeGreaterThanOrEqual(TOP_ENGAGE_Y - 1e-3);
      expect(vy + halfW, `${label}: stroke bottom <= DEFENSE_LINE_Y`).toBeLessThanOrEqual(DEFENSE_LINE_Y + 1e-3);
    }
  }
}

function assertZeroDraws(g: RecordingGraphics, label: string): void {
  expect(g.triangles.length, `${label}: 0 triangles`).toBe(0);
  expect(g.fills.length, `${label}: 0 fills`).toBe(0);
  expect(g.strokes.length, `${label}: 0 strokes`).toBe(0);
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
    public fillStyleCalls = 0;
  public nonFiniteStyleCalls = 0;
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

interface HostileFxSceneAccess {
  sim: SimState;
  accessibility: AccessibilitySettings;
  hordeSpecialFx: HordeSpecialFxController;
  events: { emit(event: string): void };
  drawHordeSpecialFx(fx: GraphicsLike, flashVisible: boolean): void;
}

function createSceneHarness(): {
  readonly scene: AshtideScene;
  readonly s: HostileFxSceneAccess;
} {
  const scene = new AshtideScene();
  scene.create();
  const s = scene as unknown as HostileFxSceneAccess;
  s.sim.phase = 'combat';
  return { scene, s };
}

describe('P1-3 Part 2: Non-Boss Hostile FX & Telegraph Dark-Backed Readability Unification (drawHordeSpecialFx)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      devicePixelRatio: 1,
      location: { search: '?tide=3&seed=5203' },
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
  });

  it('[Ch1-Acid] backs ember-spitter acid muzzle ring (4.4px), trail (5.2px), and traveling orb head (5.8px) with 0x0d1015 before foreground, clearing >= 4.0:1 (float & 8-bit) over #25282f/#685434/#bc8025/#416674 + aura matrix & strict 7-tier monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    try {
      const prevMuzzleLum = new Map<string, { f: number; b8: number }>();
      const prevHeadLum = new Map<string, { f: number; b8: number }>();

      for (const tier of SEVEN_FLASH_TIERS) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        const flashVisible = tier.flashEnabled && tier.flashIntensity > 0;
        const expectedAcidColor = flashVisible ? ACID_SPIT_FLASH_BOLT_COLOR : ACID_SPIT_NON_FLASH_BOLT_COLOR;
        s.accessibility = a11y;

        // 1. Muzzle onset (t = 0ms)
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 360, 270, 760, a11y, 'acid');
        const gMuzzle = new RecordingGraphics();
        s.drawHordeSpecialFx(gMuzzle, flashVisible);
        assertAllWebGLInsideClip(gMuzzle, `acid muzzle ${tier.label}`);

        const muzzleBk = gMuzzle.triangles.filter((t) => {
          const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 360);
          return t.color === BACKING_HEX && d > 7 && d < 20;
        });
        const muzzleFg = gMuzzle.triangles.filter((t) => {
          const d = Math.hypot((t.x0 + t.x1 + t.x2) / 3 - 270, (t.y0 + t.y1 + t.y2) / 3 - 360);
          return t.color === expectedAcidColor && d > 7 && d < 20;
        });
        expect(muzzleBk.length, `acid muzzle dark backing tris @ ${tier.label}`).toBe(20);
        expect(muzzleFg.length, `acid muzzle fg tris @ ${tier.label}`).toBe(20);
        expect(measureRingRadialWidth(muzzleBk, 270, 360)).toBeCloseTo(4.4, 2);
        expect(measureRingRadialWidth(muzzleFg, 270, 360)).toBeCloseTo(2.2, 2);
        expect(
          Math.max(...muzzleBk.map((t) => t.order)),
          `acid muzzle backing precedes fg @ ${tier.label}`,
        ).toBeLessThan(Math.min(...muzzleFg.map((t) => t.order)));

        const mBk = muzzleBk[0]!;
        const mFg = muzzleFg[0]!;
        for (const surf of HOSTILE_FX_SURFACES) {
          const m = computeBackedMetrics(mFg.color, mFg.alpha, mBk.color, mBk.alpha, surf.hex);
          expect(m.fgVsBackFloat, `acid muzzle ${tier.label} ${surf.label} float CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          expect(m.fgVsBack8Bit, `acid muzzle ${tier.label} ${surf.label} 8-bit CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          if (surf.hex === SURFACE_HAZARD_STRIPE) {
            expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.2);
            expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.2);
          }
          const prev = prevMuzzleLum.get(surf.label);
          if (prev !== undefined) {
            expect(m.fgLumFloat, `acid muzzle float mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.f - 1e-9);
            expect(m.fgLum8Bit, `acid muzzle 8-bit mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
          }
          prevMuzzleLum.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
        }
        const muzzleAura = computeCrOverAuraMatrix(mFg.color, mFg.alpha, mBk.color, mBk.alpha, auraPhases);
        expect(muzzleAura.minFloat).toBeGreaterThanOrEqual(4.0);
        expect(muzzleAura.min8Bit).toBeGreaterThanOrEqual(4.0);

        // 2. Mid-flight traveling orb head & trail (t = 90ms)
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 360, 270, 760, a11y, 'acid');
        s.hordeSpecialFx.update(90, a11y);
        const bolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        const gFlight = new RecordingGraphics();
        s.drawHordeSpecialFx(gFlight, flashVisible);
        assertAllWebGLInsideClip(gFlight, `acid mid-flight ${tier.label}`);

        const headBk = gFlight.triangles.filter(
          (t) =>
            t.color === BACKING_HEX &&
            Math.hypot((t.x0 + t.x1 + t.x2) / 3 - bolt.headX, (t.y0 + t.y1 + t.y2) / 3 - bolt.headY) < 8,
        );
        const headFg = gFlight.triangles.filter(
          (t) =>
            t.color === expectedAcidColor &&
            Math.hypot((t.x0 + t.x1 + t.x2) / 3 - bolt.headX, (t.y0 + t.y1 + t.y2) / 3 - bolt.headY) < 8,
        );
        expect(headBk.length, `acid head dark backing disk tris @ ${tier.label}`).toBe(6);
        expect(headFg.length, `acid head fg disk tris @ ${tier.label}`).toBe(6);
        expect(measureDiskMaxRadius(headBk, bolt.headX, bolt.headY)).toBeCloseTo(5.8, 2);
        expect(measureDiskMaxRadius(headFg, bolt.headX, bolt.headY)).toBeCloseTo(4.4, 2);
        expect(
          Math.max(...headBk.map((t) => t.order)),
          `acid head backing precedes fg @ ${tier.label}`,
        ).toBeLessThan(Math.min(...headFg.map((t) => t.order)));

        // Trail backing (5.2px) strictly precedes trail foreground (3.0px)
        const flightSegs = reconstructSegmentsFromTriangles(gFlight.triangles);
        const trailFgSeg = flightSegs.find(
          (seg) => seg.color === expectedAcidColor && Math.abs(seg.width - 3.0) < 0.15,
        );
        expect(trailFgSeg, `acid trail fg segment @ ${tier.label}`).toBeDefined();
        const trailBkSeg = findMatchingBackingSegment(flightSegs, trailFgSeg!, BACKING_HEX, 2.2);
        expect(trailBkSeg, `acid trail 5.2px backing segment @ ${tier.label}`).not.toBeNull();
        expect(trailBkSeg!.alpha).toBeCloseTo(headBk[0]!.alpha, 5);

        const hBk = headBk[0]!;
        const hFg = headFg[0]!;
        for (const surf of HOSTILE_FX_SURFACES) {
          const m = computeBackedMetrics(hFg.color, hFg.alpha, hBk.color, hBk.alpha, surf.hex);
          expect(m.fgVsBackFloat, `acid head/trail ${tier.label} ${surf.label} float CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          expect(m.fgVsBack8Bit, `acid head/trail ${tier.label} ${surf.label} 8-bit CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          if (surf.hex === SURFACE_HAZARD_STRIPE) {
            expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
            expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
          }
          const prev = prevHeadLum.get(surf.label);
          if (prev !== undefined) {
            expect(m.fgLumFloat, `acid head/trail float mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.f - 1e-9);
            expect(m.fgLum8Bit, `acid head/trail 8-bit mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
          }
          prevHeadLum.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
        }
        const headAura = computeCrOverAuraMatrix(hFg.color, hFg.alpha, hBk.color, hBk.alpha, auraPhases);
        expect(headAura.minFloat).toBeGreaterThanOrEqual(4.0);
        expect(headAura.min8Bit).toBeGreaterThanOrEqual(4.0);
      }

      // A-1 & C-1: Throttled (!bright) rapid repeats across ALL 4 channels MUST have ZERO pixel self-overlap
      // and stay strictly WCAG SC 2.3.1 calm (pixel-composited |ΔL| < 0.09) across #25282f/#333845/#685434/#bc8025/#416674!
      const fullA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.accessibility = fullA11y;
      const pointStrictlyInTri = (px: number, py: number, t: RecordedTri): boolean => {
        const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
        const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
        const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
        const eps = 1e-6;
        return (d1 > eps && d2 > eps && d3 > eps) || (d1 < -eps && d2 < -eps && d3 < -eps);
      };
      const assertThrottledChannelCalm = (label: string, triggerTwice: () => void, updateMs: number, filterXMin: number): void => {
        s.hordeSpecialFx.reset();
        triggerTwice();
        if (updateMs > 0) {
          s.hordeSpecialFx.update(updateMs, fullA11y);
        }
        const gThrot = new RecordingGraphics();
        s.drawHordeSpecialFx(gThrot, true);
        const throtTris = gThrot.triangles.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > filterXMin);
        const throtFgTris = throtTris.filter((t) => t.color !== BACKING_HEX);
        const throtBkTris = throtTris.filter((t) => t.color === BACKING_HEX);
        expect(throtFgTris.length, `${label}: throttled slot emits foreground geometry`).toBeGreaterThan(0);
        expect(throtBkTris.length, `${label}: throttled slot omits dark backing`).toBe(0);
        for (const fgTri of throtFgTris) {
          expect(fgTri.alpha, `${label}: throttled fg alpha <= 0.25`).toBeLessThanOrEqual(0.25);
        }

        // Raster-grid pixel-level compositing scan over entire bounding box of throttled burst:
        // verifies ZERO overlapping translucent layers AND every pixel stays |ΔL| < 0.09 over all 5 surfaces!
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const t of throtTris) {
          minX = Math.min(minX, t.x0, t.x1, t.x2);
          maxX = Math.max(maxX, t.x0, t.x1, t.x2);
          minY = Math.min(minY, t.y0, t.y1, t.y2);
          maxY = Math.max(maxY, t.y0, t.y1, t.y2);
        }
        let maxPixelOverlap = 0;
        let coveredPixels = 0;
        let worstDeltaLum = 0;
        let worstDesc = '';
        const stride = 0.75;
        for (let py = minY + 0.25; py <= maxY; py += stride) {
          for (let px = minX + 0.25; px <= maxX; px += stride) {
            const hits: RecordedTri[] = [];
            for (const t of throtTris) {
              if (pointStrictlyInTri(px, py, t)) {
                hits.push(t);
              }
            }
            if (hits.length === 0) continue;
            coveredPixels += 1;
            if (hits.length > maxPixelOverlap) {
              maxPixelOverlap = hits.length;
            }
            for (const surf of STROBE_SURFACES) {
              let rgb = unpackHex(surf.hex);
              const lBg = rgbLum(rgb);
              for (const h of hits) {
                rgb = blendFloat(unpackHex(h.color), h.alpha, rgb);
              }
              const dL = Math.abs(rgbLum(rgb) - lBg);
              if (dL > worstDeltaLum) {
                worstDeltaLum = dL;
                worstDesc = `${surf.label} @ (${px.toFixed(1)},${py.toFixed(1)}) layers=${hits.length}`;
              }
            }
          }
        }
        expect(coveredPixels, `${label}: throttled burst covers visible pixels`).toBeGreaterThan(2);
        expect(
          maxPixelOverlap,
          `${label}: C-1 throttled burst must have ZERO self-overlapping pixels (got ${maxPixelOverlap} layers)`,
        ).toBe(1);
        expect(
          worstDeltaLum,
          `${label}: C-1 pixel-composited ΔL=${worstDeltaLum.toFixed(4)} (${worstDesc}) must stay < 0.09`,
        ).toBeLessThan(0.09);
      };
      assertThrottledChannelCalm('throttled-acid-early', () => {
        s.hordeSpecialFx.triggerSpitterAttack(120, 260, 120, 500, fullA11y, 'acid');
        s.hordeSpecialFx.triggerSpitterAttack(380, 260, 380, 500, fullA11y, 'acid');
      }, 16, 340);
      assertThrottledChannelCalm('throttled-acid-flight', () => {
        s.hordeSpecialFx.triggerSpitterAttack(120, 260, 120, 500, fullA11y, 'acid');
        s.hordeSpecialFx.triggerSpitterAttack(380, 260, 380, 500, fullA11y, 'acid');
      }, 90, 340);
      assertThrottledChannelCalm('throttled-heat-flight', () => {
        s.hordeSpecialFx.triggerSpitterAttack(120, 260, 120, 500, fullA11y, 'heat');
        s.hordeSpecialFx.triggerSpitterAttack(380, 260, 380, 500, fullA11y, 'heat');
      }, 90, 340);
      assertThrottledChannelCalm('throttled-heat-impact', () => {
        s.hordeSpecialFx.triggerSpitterAttack(120, 260, 120, 500, fullA11y, 'heat');
        s.hordeSpecialFx.triggerSpitterAttack(380, 260, 380, 500, fullA11y, 'heat');
      }, 175, 340);
      assertThrottledChannelCalm('throttled-splitter-t0', () => {
        s.hordeSpecialFx.triggerSplitterRupture(120, 360, 16, fullA11y, 3);
        s.hordeSpecialFx.triggerSplitterRupture(380, 360, 16, fullA11y, 3);
      }, 0, 320);
      assertThrottledChannelCalm('throttled-splitter-t100', () => {
        s.hordeSpecialFx.triggerSplitterRupture(120, 360, 16, fullA11y, 3);
        s.hordeSpecialFx.triggerSplitterRupture(380, 360, 16, fullA11y, 3);
      }, 100, 320);
      assertThrottledChannelCalm('throttled-volatile-t0', () => {
        s.hordeSpecialFx.triggerVolatileDetonation(120, 360, 16, fullA11y, 12);
        s.hordeSpecialFx.triggerVolatileDetonation(380, 360, 16, fullA11y, 12);
      }, 0, 320);
      assertThrottledChannelCalm('throttled-volatile-t100', () => {
        s.hordeSpecialFx.triggerVolatileDetonation(120, 360, 16, fullA11y, 12);
        s.hordeSpecialFx.triggerVolatileDetonation(380, 360, 16, fullA11y, 12);
      }, 100, 320);
      assertThrottledChannelCalm('throttled-enrage-t0', () => {
        s.hordeSpecialFx.triggerEnrageIgnition(120, 360, 18, fullA11y);
        s.hordeSpecialFx.triggerEnrageIgnition(380, 360, 18, fullA11y);
      }, 0, 320);
      assertThrottledChannelCalm('throttled-enrage-t100', () => {
        s.hordeSpecialFx.triggerEnrageIgnition(120, 360, 18, fullA11y);
        s.hordeSpecialFx.triggerEnrageIgnition(380, 360, 18, fullA11y);
      }, 100, 320);

      // A-3 (Painter's-Order): Early-flight spit bolt (dt=16ms) MUST paint ALL dark backing (muzzle + trail + head)
      // strictly BEFORE ANY foreground (muzzle + trail + head) so trail/head backing never notches the muzzle ring!
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 360, 270, 760, fullA11y, 'acid');
      s.hordeSpecialFx.update(16, fullA11y);
      const gEarly = new RecordingGraphics();
      s.drawHordeSpecialFx(gEarly, true);
      const earlyDark = gEarly.triangles.filter((t) => t.color === BACKING_HEX);
      const earlyFg = gEarly.triangles.filter((t) => t.color !== BACKING_HEX);
      expect(earlyDark.length).toBeGreaterThan(0);
      expect(earlyFg.length).toBeGreaterThan(0);
      expect(
        Math.max(...earlyDark.map((t) => t.order)),
        'A-3: ALL early-flight dark backing (muzzle+trail+head) must precede ALL foreground (no muzzle notching)',
      ).toBeLessThan(Math.min(...earlyFg.map((t) => t.order)));

      // Canvas2D fallback: mid-road draw order for acid muzzle + head
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 360, 270, 760, fullA11y, 'acid');
      s.hordeSpecialFx.update(90, fullA11y);
      const c2d = createCanvas2DFallbackGraphics();
      s.drawHordeSpecialFx(c2d, true);
      assertAllCanvas2DInsideClip(c2d, 'Canvas2D mid-road acid bolt');
      const bkMuzzleStroke = c2d.strokes.find((st) => st.color === BACKING_HEX && Math.abs(st.width - 4.4) < 0.05);
      const fgMuzzleStroke = c2d.strokes.find((st) => st.color === ACID_SPIT_FLASH_BOLT_COLOR && Math.abs(st.width - 2.2) < 0.05);
      expect(bkMuzzleStroke).toBeDefined();
      expect(fgMuzzleStroke).toBeDefined();
      expect(bkMuzzleStroke!.order).toBeLessThan(fgMuzzleStroke!.order);
      const bkHeadFill = c2d.fills.find((f) => f.color === BACKING_HEX && f.points.length === 8);
      const fgHeadFill = c2d.fills.find((f) => f.color === ACID_SPIT_FLASH_BOLT_COLOR && f.points.length === 8);
      expect(bkHeadFill).toBeDefined();
      expect(fgHeadFill).toBeDefined();
      expect(bkHeadFill!.order).toBeLessThan(fgHeadFill!.order);
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Ch1-Heat] backs all 4 scorch-hexer impact diamond segments with 4.0px 0x0d1015 strictly BEFORE all 4 foreground segments & outer foreground ring, lifting #bc8025 CR from ~1.65:1 to >= 4.0:1 with strict 7-tier float/8-bit monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    try {
      const prevDiamondLum = new Map<string, { f: number; b8: number }>();

      for (const tier of SEVEN_FLASH_TIERS) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        const flashVisible = tier.flashEnabled && tier.flashIntensity > 0;
        const expectedRingColor = flashVisible ? HEAT_SPIT_FLASH_BOLT_COLOR : HEAT_SPIT_NON_FLASH_BOLT_COLOR;
        const expectedDiamondColor = flashVisible
          ? lerpHexRef(0xeab34c, 0xfef08a, tier.flashIntensity)
          : 0xeab34c;
        s.accessibility = a11y;

        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, a11y, 'heat');
        s.hordeSpecialFx.update(175, a11y);
        const g = new RecordingGraphics();
        s.drawHordeSpecialFx(g, flashVisible);
        assertAllWebGLInsideClip(g, `heat impact diamond ${tier.label}`);

        const allSegs = reconstructSegmentsFromTriangles(g.triangles);
        const diamondFgSegs = allSegs.filter(
          (seg) =>
            seg.color === expectedDiamondColor &&
            Math.abs(seg.width - 2.0) < 0.15 &&
            Math.hypot(seg.midX - 270, seg.midY - 760) < 20,
        );
        expect(diamondFgSegs.length, `heat impact 4 diamond fg segments @ ${tier.label}`).toBe(4);

        const diamondBkSegs = diamondFgSegs.map((fg) =>
          findMatchingBackingSegment(allSegs, fg, BACKING_HEX, 2.0),
        );
        for (const bk of diamondBkSegs) {
          expect(bk, `heat impact 4.0px 0x0d1015 diamond backing @ ${tier.label}`).not.toBeNull();
          expect(bk!.width).toBeCloseTo(4.0, 2);
        }

        // ALL 4 diamond backing segments MUST paint strictly BEFORE ALL 4 foreground diamond segments (zero corner self-occlusion)
        const maxDiamondBkOrder = Math.max(...diamondBkSegs.map((b) => b!.lastOrder));
        const minDiamondFgOrder = Math.min(...diamondFgSegs.map((f) => f.firstOrder));
        expect(
          maxDiamondBkOrder,
          `all 4 heat diamond backing segs precede all 4 fg segs @ ${tier.label}`,
        ).toBeLessThan(minDiamondFgOrder);

        // Diamond backing also precedes foreground impact ring (zero ring overdraw at min impactRadius=8)
        const impactBolt = s.hordeSpecialFx.getActiveSpitsView()[0]!;
        const impactFgRingTris = g.triangles.slice(-32, -8);
        expect(impactFgRingTris.length).toBe(24);
        for (const tri of impactFgRingTris) {
          expect(tri.color).toBe(expectedRingColor);
          const d = Math.hypot((tri.x0 + tri.x1 + tri.x2) / 3 - 270, (tri.y0 + tri.y1 + tri.y2) / 3 - 760);
          expect(Math.abs(d - impactBolt.impactRadius)).toBeLessThan(3.5);
        }
        expect(maxDiamondBkOrder).toBeLessThan(Math.min(...impactFgRingTris.map((t) => t.order)));

        const fgSample = diamondFgSegs[0]!;
        const bkSample = diamondBkSegs[0]!;
        for (const surf of HOSTILE_FX_SURFACES) {
          const m = computeBackedMetrics(fgSample.color, fgSample.alpha, bkSample.color, bkSample.alpha, surf.hex);
          expect(m.fgVsBackFloat, `heat diamond ${tier.label} ${surf.label} float CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          expect(m.fgVsBack8Bit, `heat diamond ${tier.label} ${surf.label} 8-bit CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
          if (surf.hex === SURFACE_HAZARD_STRIPE) {
            expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
            expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
          }
          const prev = prevDiamondLum.get(surf.label);
          if (prev !== undefined) {
            expect(m.fgLumFloat, `heat diamond float mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.f - 1e-9);
            expect(m.fgLum8Bit, `heat diamond 8-bit mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
          }
          prevDiamondLum.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
        }
        const auraRes = computeCrOverAuraMatrix(fgSample.color, fgSample.alpha, bkSample.color, bkSample.alpha, auraPhases);
        expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
        expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
      }

      // Canvas2D fallback: all 4 diamond backing quads precede all 4 foreground diamond quads, clipped at defense line
      const offA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      s.accessibility = offA11y;
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 415, 270, 760, offA11y, 'heat');
      s.hordeSpecialFx.update(175, offA11y);
      const c2d = createCanvas2DFallbackGraphics();
      s.drawHordeSpecialFx(c2d, false);
      assertAllCanvas2DInsideClip(c2d, 'Canvas2D heat impact diamond');
      const c2dDiamondFg = c2d.fills.filter((f) => f.color === 0xeab34c);
      expect(c2dDiamondFg.length, 'Canvas2D emits 4 diamond fg quads').toBe(4);
      const c2dDiamondBk = c2d.fills.filter(
        (f) =>
          f.color === BACKING_HEX &&
          f.points.every((pt) => Math.hypot(pt[0] - 270, pt[1] - 760) < 20),
      );
      expect(c2dDiamondBk.length, 'Canvas2D emits >= 4 diamond backing quads near impact').toBeGreaterThanOrEqual(4);
      expect(Math.max(...c2dDiamondBk.map((f) => f.order))).toBeLessThan(
        Math.min(...c2dDiamondFg.map((f) => f.order)),
      );
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Ch2-Splitter] backs both 2-way (cinder-brood) & 3-way (fissure-husk) rupture rings (4.6px) & biological filaments (4.4px) with 0x0d1015@clamp(a*1.32,0,0.95) strictly before foreground, CR >= 4.0:1 & strict 7-tier monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    try {
      for (const splitCount of [2, 3] as const) {
        const prevRingLum = new Map<string, { f: number; b8: number }>();

        for (const tier of SEVEN_FLASH_TIERS) {
          const a11y: AccessibilitySettings = {
            ...DEFAULT_ACCESSIBILITY,
            flashEnabled: tier.flashEnabled,
            flashIntensity: tier.flashIntensity,
          };
          const flashVisible = tier.flashEnabled && tier.flashIntensity > 0;
          const expectedRingColor = flashVisible ? SPLIT_POD_FLASH_RING_COLOR : SPLIT_POD_NON_FLASH_RING_COLOR;
          const expectedFilColor = flashVisible ? SPLIT_POD_FLASH_FILAMENT_COLOR : SPLIT_POD_NON_FLASH_FILAMENT_COLOR;
          s.accessibility = a11y;

          s.hordeSpecialFx.reset();
          s.hordeSpecialFx.triggerSplitterRupture(270, 420, 16, a11y, splitCount);
          const burst = s.hordeSpecialFx.getActiveSplitsView()[0]!;
          const expectedBackAlpha = Math.min(0.95, Math.max(0, burst.alpha * 1.32));

          const g = new RecordingGraphics();
          s.drawHordeSpecialFx(g, flashVisible);
          assertAllWebGLInsideClip(g, `splitter ${splitCount}-way ${tier.label}`);

          // Ring: 14 segs -> 28 backing tris (4.6px) strictly before 28 foreground tris (2.6px)
          const ringBkTris = g.triangles.slice(0, 28);
          expect(ringBkTris.every((t) => t.color === BACKING_HEX)).toBe(true);
          expect(ringBkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);
          expect(measureRingRadialWidth(ringBkTris, 270, 420)).toBeCloseTo(4.6, 2);

          // Filaments: splitCount x 2 backing tris (4.4px) immediately after ring backing
          const filBkTris = g.triangles.slice(28, 28 + splitCount * 2);
          expect(filBkTris.length).toBe(splitCount * 2);
          expect(filBkTris.every((t) => t.color === BACKING_HEX)).toBe(true);
          expect(filBkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);

          const fgRingStart = 28 + splitCount * 2;
          const ringFgTris = g.triangles.slice(fgRingStart, fgRingStart + 28);
          expect(ringFgTris.length).toBe(28);
          expect(ringFgTris.every((t) => t.color === expectedRingColor)).toBe(true);
          expect(measureRingRadialWidth(ringFgTris, 270, 420)).toBeCloseTo(2.6, 2);

          const filFgTris = g.triangles.slice(fgRingStart + 28, fgRingStart + 28 + splitCount * 2);
          expect(filFgTris.length).toBe(splitCount * 2);
          expect(filFgTris.every((t) => t.color === expectedFilColor)).toBe(true);

          // Verify filament segment geometry matching (+2.0px delta: 4.4px backing vs 2.4px fg)
          const filBkSegs = reconstructSegmentsFromTriangles(filBkTris);
          const filFgSegs = reconstructSegmentsFromTriangles(filFgTris);
          expect(filBkSegs.length).toBe(splitCount);
          expect(filFgSegs.length).toBe(splitCount);
          for (const fgSeg of filFgSegs) {
            expect(fgSeg.width).toBeCloseTo(2.4, 2);
            const matched = findMatchingBackingSegment(filBkSegs, fgSeg, BACKING_HEX, 2.0);
            expect(matched, `splitter ${splitCount}-way filament 4.4px backing`).not.toBeNull();
          }

          // ALL dark backing (ring + filaments) strictly precedes ALL foreground (ring + filaments)
          const maxBkOrder = Math.max(...ringBkTris.map((t) => t.order), ...filBkTris.map((t) => t.order));
          const minFgOrder = Math.min(...ringFgTris.map((t) => t.order), ...filFgTris.map((t) => t.order));
          expect(maxBkOrder).toBeLessThan(minFgOrder);

          for (const surf of HOSTILE_FX_SURFACES) {
            const m = computeBackedMetrics(
              burst.ringColor,
              burst.alpha,
              BACKING_HEX,
              expectedBackAlpha,
              surf.hex,
            );
            expect(m.fgVsBackFloat, `splitter ${splitCount}-way ${tier.label} ${surf.label} float CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
            expect(m.fgVsBack8Bit, `splitter ${splitCount}-way ${tier.label} ${surf.label} 8-bit CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
            if (surf.hex === SURFACE_HAZARD_STRIPE) {
              expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
              expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
            }
            const prev = prevRingLum.get(surf.label);
            if (prev !== undefined) {
              expect(m.fgLumFloat, `splitter ${splitCount}-way float mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.f - 1e-9);
              expect(m.fgLum8Bit, `splitter ${splitCount}-way 8-bit mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
            }
            prevRingLum.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
          }
          const auraRes = computeCrOverAuraMatrix(burst.ringColor, burst.alpha, BACKING_HEX, expectedBackAlpha, auraPhases);
          expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
          expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
        }

        // Canvas2D fallback parity for 2-way & 3-way splitter
        const onA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
        s.accessibility = onA11y;
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerSplitterRupture(270, 420, 16, onA11y, splitCount);
        const c2d = createCanvas2DFallbackGraphics();
        s.drawHordeSpecialFx(c2d, true);
        assertAllCanvas2DInsideClip(c2d, `Canvas2D splitter ${splitCount}-way`);
        const bkRingStroke = c2d.strokes.find((st) => st.color === BACKING_HEX && Math.abs(st.width - 4.6) < 0.05);
        const fgRingStroke = c2d.strokes.find((st) => st.color === SPLIT_POD_FLASH_RING_COLOR && Math.abs(st.width - 2.6) < 0.05);
        expect(bkRingStroke).toBeDefined();
        expect(fgRingStroke).toBeDefined();
        const bkFilFills = c2d.fills.filter((f) => f.color === BACKING_HEX);
        const fgFilFills = c2d.fills.filter((f) => f.color === SPLIT_POD_FLASH_FILAMENT_COLOR && f.points.length === 4);
        expect(bkFilFills.length).toBe(splitCount);
        expect(fgFilFills.length).toBe(splitCount);
        expect(Math.max(bkRingStroke!.order, ...bkFilFills.map((f) => f.order))).toBeLessThan(
          Math.min(fgRingStroke!.order, ...fgFilFills.map((f) => f.order)),
        );
      }
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Ch4-Enrage] backs kiln-ram enrage ignition ring (4.6px) & all 4 furnace vents (4.4px) with 0x0d1015@clamp(a*1.32,0,0.95) strictly before foreground, CR >= 4.0:1 for both coral ring & gold vents & strict 7-tier monotonicity', () => {
    const auraPhases = buildAuraPhases();
    const { s } = createSceneHarness();

    try {
      const prevRingLum = new Map<string, { f: number; b8: number }>();
      const prevVentLum = new Map<string, { f: number; b8: number }>();

      for (const tier of SEVEN_FLASH_TIERS) {
        const a11y: AccessibilitySettings = {
          ...DEFAULT_ACCESSIBILITY,
          flashEnabled: tier.flashEnabled,
          flashIntensity: tier.flashIntensity,
        };
        const flashVisible = tier.flashEnabled && tier.flashIntensity > 0;
        const expectedRingColor = flashVisible ? ENRAGE_IGNITION_FLASH_RING_COLOR : ENRAGE_IGNITION_NON_FLASH_RING_COLOR;
        const expectedSparkColor = flashVisible ? ENRAGE_IGNITION_FLASH_SPARK_COLOR : ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR;
        s.accessibility = a11y;

        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerEnrageIgnition(270, 420, 18, a11y);
        const pulse = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0]!;
        const expectedBackAlpha = Math.min(0.95, Math.max(0, pulse.alpha * 1.32));

        const g = new RecordingGraphics();
        s.drawHordeSpecialFx(g, flashVisible);
        assertAllWebGLInsideClip(g, `enrage ignition ${tier.label}`);

        // Ring: 16 segs -> 32 backing tris (4.6px) + 4 backing vents (8 tris, 4.4px) strictly before fg ring (32 tris, 2.6px) + 4 fg vents (8 tris, 2.4px)
        const ringBkTris = g.triangles.slice(0, 32);
        const ventBkTris = g.triangles.slice(32, 40);
        const ringFgTris = g.triangles.slice(40, 72);
        const ventFgTris = g.triangles.slice(72, 80);

        expect(ringBkTris.every((t) => t.color === BACKING_HEX)).toBe(true);
        expect(ventBkTris.every((t) => t.color === BACKING_HEX)).toBe(true);
        expect(ringFgTris.every((t) => t.color === expectedRingColor)).toBe(true);
        expect(ventFgTris.every((t) => t.color === expectedSparkColor)).toBe(true);
        expect(ringBkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);
        expect(ventBkTris[0]!.alpha).toBeCloseTo(expectedBackAlpha, 5);
        expect(measureRingRadialWidth(ringBkTris, 270, 420)).toBeCloseTo(4.6, 2);
        expect(measureRingRadialWidth(ringFgTris, 270, 420)).toBeCloseTo(2.6, 2);

        const ventBkSegs = reconstructSegmentsFromTriangles(ventBkTris);
        const ventFgSegs = reconstructSegmentsFromTriangles(ventFgTris);
        expect(ventBkSegs.length).toBe(4);
        expect(ventFgSegs.length).toBe(4);
        for (const fgSeg of ventFgSegs) {
          expect(fgSeg.width).toBeCloseTo(2.4, 2);
          const matched = findMatchingBackingSegment(ventBkSegs, fgSeg, BACKING_HEX, 2.0);
          expect(matched, `enrage furnace vent 4.4px backing @ ${tier.label}`).not.toBeNull();
        }

        const maxBkOrder = Math.max(...ringBkTris.map((t) => t.order), ...ventBkTris.map((t) => t.order));
        const minFgOrder = Math.min(...ringFgTris.map((t) => t.order), ...ventFgTris.map((t) => t.order));
        expect(maxBkOrder).toBeLessThan(minFgOrder);

        // Verify WCAG >= 4.0:1 (float & 8-bit) + 7-tier monotonicity for BOTH coral ring and gold furnace vents
        for (const [kind, fgHex, prevMap] of [
          ['ring', pulse.ringColor, prevRingLum],
          ['vents', pulse.sparkColor, prevVentLum],
        ] as const) {
          for (const surf of HOSTILE_FX_SURFACES) {
            const m = computeBackedMetrics(fgHex, pulse.alpha, BACKING_HEX, expectedBackAlpha, surf.hex);
            expect(m.fgVsBackFloat, `enrage ${kind} ${tier.label} ${surf.label} float CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
            expect(m.fgVsBack8Bit, `enrage ${kind} ${tier.label} ${surf.label} 8-bit CR >= 4.0`).toBeGreaterThanOrEqual(4.0);
            if (surf.hex === SURFACE_HAZARD_STRIPE) {
              expect(m.backVsBgFloat).toBeGreaterThanOrEqual(4.5);
              expect(m.backVsBg8Bit).toBeGreaterThanOrEqual(4.5);
            }
            const prev = prevMap.get(surf.label);
            if (prev !== undefined) {
              expect(m.fgLumFloat, `enrage ${kind} float mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.f - 1e-9);
              expect(m.fgLum8Bit, `enrage ${kind} 8-bit mono ${surf.label} @ ${tier.label}`).toBeGreaterThanOrEqual(prev.b8 - 1e-9);
            }
            prevMap.set(surf.label, { f: m.fgLumFloat, b8: m.fgLum8Bit });
          }
          const auraRes = computeCrOverAuraMatrix(fgHex, pulse.alpha, BACKING_HEX, expectedBackAlpha, auraPhases);
          expect(auraRes.minFloat).toBeGreaterThanOrEqual(4.0);
          expect(auraRes.min8Bit).toBeGreaterThanOrEqual(4.0);
        }
      }

      // Canvas2D fallback parity for Kiln-Ram enrage ignition
      const onA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
      s.accessibility = onA11y;
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerEnrageIgnition(270, 420, 18, onA11y);
      const c2d = createCanvas2DFallbackGraphics();
      s.drawHordeSpecialFx(c2d, true);
      assertAllCanvas2DInsideClip(c2d, 'Canvas2D kiln-ram enrage');
      const bkRingStroke = c2d.strokes.find((st) => st.color === BACKING_HEX && Math.abs(st.width - 4.6) < 0.05);
      const fgRingStroke = c2d.strokes.find((st) => st.color === ENRAGE_IGNITION_FLASH_RING_COLOR && Math.abs(st.width - 2.6) < 0.05);
      expect(bkRingStroke).toBeDefined();
      expect(fgRingStroke).toBeDefined();
      const bkVentFills = c2d.fills.filter((f) => f.color === BACKING_HEX);
      const fgVentFills = c2d.fills.filter((f) => f.color === ENRAGE_IGNITION_FLASH_SPARK_COLOR && f.points.length === 4);
      expect(bkVentFills.length).toBe(4);
      expect(fgVentFills.length).toBe(4);
      expect(Math.max(bkRingStroke!.order, ...bkVentFills.map((f) => f.order))).toBeLessThan(
        Math.min(fgRingStroke!.order, ...fgVentFills.map((f) => f.order)),
      );
    } finally {
      s.events.emit('shutdown');
    }
  });

  it('[Clip & Non-Finite Guards] clips all 4 hostile FX channels strictly inside WORLD_HIGHWAY_CLIP_BOUNDS on WebGL (0 strokePath) & Canvas2D, emits 0 draws off-highway, and tolerates corrupted non-finite slot values cleanly', () => {
    const { s } = createSceneHarness();
    const fullA11y: AccessibilitySettings = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };
    s.accessibility = fullA11y;

    try {
      // 1. Straddling all 4 highway walls & defense line across all 4 channels (acid, heat, 2-way split, 3-way split, volatile, enrage)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(ROAD_LEFT + 2, TOP_ENGAGE_Y + 2, ROAD_LEFT + 4, DEFENSE_LINE_Y, fullA11y, 'acid');
      s.hordeSpecialFx.triggerSpitterAttack(ROAD_RIGHT - 2, TOP_ENGAGE_Y + 2, ROAD_RIGHT - 4, DEFENSE_LINE_Y, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSplitterRupture(ROAD_LEFT + 3, DEFENSE_LINE_Y - 3, 16, fullA11y, 2);
      s.hordeSpecialFx.triggerSplitterRupture(ROAD_RIGHT - 3, TOP_ENGAGE_Y + 3, 16, fullA11y, 3);
      s.hordeSpecialFx.triggerVolatileDetonation(ROAD_LEFT + 4, DEFENSE_LINE_Y - 1, 16, fullA11y, 12);
      s.hordeSpecialFx.triggerEnrageIgnition(ROAD_RIGHT - 4, DEFENSE_LINE_Y - 2, 18, fullA11y);

      for (const dtMs of [0, 90, 85]) {
        if (dtMs > 0) {
          s.hordeSpecialFx.update(dtMs, fullA11y);
        }
        const wg = new RecordingGraphics();
        s.drawHordeSpecialFx(wg, true);
        expect(wg.triangles.length, `WebGL straddling edges dt=${dtMs} emits triangles`).toBeGreaterThan(0);
        assertAllWebGLInsideClip(wg, `WebGL straddling edges dt=${dtMs}`);

        const c2d = createCanvas2DFallbackGraphics();
        s.drawHordeSpecialFx(c2d, true);
        expect(c2d.fills.length + c2d.strokes.length, `Canvas2D straddling edges dt=${dtMs} emits geometry`).toBeGreaterThan(0);
        assertAllCanvas2DInsideClip(c2d, `Canvas2D straddling edges dt=${dtMs}`);
      }

      // 2. Off-highway coordinates across ALL 4 channels -> strictly 0 draws on BOTH WebGL & Canvas2D
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(-150, 300, -120, 460, fullA11y, 'acid');
      s.hordeSpecialFx.triggerSpitterAttack(ROAD_RIGHT + 150, 300, ROAD_RIGHT + 120, 460, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSplitterRupture(-140, 400, 16, fullA11y, 2);
      s.hordeSpecialFx.triggerSplitterRupture(ROAD_RIGHT + 140, 400, 16, fullA11y, 3);
      s.hordeSpecialFx.triggerVolatileDetonation(270, DEFENSE_LINE_Y + 140, 16, fullA11y, 12);
      s.hordeSpecialFx.triggerEnrageIgnition(270, TOP_ENGAGE_Y - 140, 18, fullA11y);
      s.hordeSpecialFx.update(175, fullA11y);

      const wgOff = new RecordingGraphics();
      s.drawHordeSpecialFx(wgOff, true);
      assertZeroDraws(wgOff, 'WebGL all 4 channels off-highway');

      const c2dOff = createCanvas2DFallbackGraphics();
      s.drawHordeSpecialFx(c2dOff, true);
      assertZeroDraws(c2dOff, 'Canvas2D all 4 channels off-highway');

      // 3a. Corrupted non-finite / negative top-level alpha across all 4 pools -> no crash, 0 draws
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, 600, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSplitterRupture(270, 400, 16, fullA11y, 3);
      s.hordeSpecialFx.triggerVolatileDetonation(270, 420, 16, fullA11y, 12);
      s.hordeSpecialFx.triggerEnrageIgnition(270, 440, 18, fullA11y);

      const badSpitA = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as Record<string, number>;
      badSpitA.muzzleAlpha = Number.POSITIVE_INFINITY;
      badSpitA.trailAlpha = Number.NaN;
      badSpitA.impactAlpha = -0.5;
      const badSplitA = s.hordeSpecialFx.getActiveSplitsView()[0] as unknown as Record<string, number>;
      badSplitA.alpha = Number.POSITIVE_INFINITY;
      const badDetA = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0] as unknown as Record<string, number>;
      badDetA.alpha = Number.NaN;
      const badEnrageA = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0] as unknown as Record<string, number>;
      badEnrageA.alpha = Number.NEGATIVE_INFINITY;

      const wgBadAlpha = new RecordingGraphics();
      expect(() => s.drawHordeSpecialFx(wgBadAlpha, true)).not.toThrow();
      assertZeroDraws(wgBadAlpha, 'WebGL corrupted non-finite alpha slots');
      expect(wgBadAlpha.nonFiniteStyleCalls).toBe(0);

      const c2dBadAlpha = createCanvas2DFallbackGraphics();
      expect(() => s.drawHordeSpecialFx(c2dBadAlpha, true)).not.toThrow();
      assertZeroDraws(c2dBadAlpha, 'Canvas2D corrupted non-finite alpha slots');
      expect(c2dBadAlpha.nonFiniteStyleCalls).toBe(0);

      // 3b (R1 P1-2 / P2-3): FINITE top-level alpha (0.8) with corrupted/negative inner coordinates, radii, sparkDist & coreAlpha
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, 600, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSplitterRupture(270, 400, 16, fullA11y, 3);
      s.hordeSpecialFx.triggerVolatileDetonation(270, 420, 16, fullA11y, 12);
      s.hordeSpecialFx.triggerEnrageIgnition(270, 440, 18, fullA11y);

      const badSpitB = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as Record<string, number>;
      badSpitB.muzzleAlpha = 0.8;
      badSpitB.trailAlpha = 0.8;
      badSpitB.impactAlpha = 0.8;
      badSpitB.sourceX = Number.NaN;
      badSpitB.headX = Number.POSITIVE_INFINITY;
      badSpitB.targetY = Number.NaN;
      badSpitB.impactRadius = -8;

      const badSplitB = s.hordeSpecialFx.getActiveSplitsView()[0] as unknown as Record<string, number>;
      badSplitB.alpha = 0.8;
      badSplitB.coreAlpha = 0.6;
      badSplitB.ringRadius = -12;
      badSplitB.radius = -6;
      badSplitB.f0x = Number.NaN;
      badSplitB.f1x = Number.NaN;
      badSplitB.f2x = Number.NaN;

      const badDetB = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0] as unknown as Record<string, number>;
      badDetB.alpha = 0.8;
      badDetB.heatAlpha = 0.8;
      badDetB.coreAlpha = 0.6;
      badDetB.ringRadius = -20;
      badDetB.heatRingRadius = -10;
      badDetB.radius = -12;

      const badEnrageB = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0] as unknown as Record<string, number>;
      badEnrageB.alpha = 0.8;
      badEnrageB.coreAlpha = 0.6;
      badEnrageB.ringRadius = -10;
      badEnrageB.radius = -10;
      badEnrageB.sparkDist = -5;

      const wgBadInner = new RecordingGraphics();
      expect(() => s.drawHordeSpecialFx(wgBadInner, true)).not.toThrow();
      assertZeroDraws(wgBadInner, 'R1 P1-2: WebGL finite-alpha corrupted/negative radii & coords');
      expect(wgBadInner.nonFiniteStyleCalls).toBe(0);

      const c2dBadInner = createCanvas2DFallbackGraphics();
      expect(() => s.drawHordeSpecialFx(c2dBadInner, true)).not.toThrow();
      assertZeroDraws(c2dBadInner, 'R1 P1-2: Canvas2D finite-alpha corrupted/negative radii & coords');
      expect(c2dBadInner.nonFiniteStyleCalls).toBe(0);

      // 3c (A-3 Non-Finite Color Guard): valid finite geometry/alpha with NaN colors MUST emit 0 non-finite styles or NaN triangles
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 300, 270, 600, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSplitterRupture(270, 400, 16, fullA11y, 3);
      s.hordeSpecialFx.triggerVolatileDetonation(270, 420, 16, fullA11y, 12);
      s.hordeSpecialFx.triggerEnrageIgnition(270, 440, 18, fullA11y);
      s.hordeSpecialFx.update(90, fullA11y);
      const badColSpit = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as Record<string, number>;
      badColSpit.boltColor = Number.NaN;
      badColSpit.coreColor = Number.NaN;
      const badColSplit = s.hordeSpecialFx.getActiveSplitsView()[0] as unknown as Record<string, number>;
      badColSplit.ringColor = Number.NaN;
      badColSplit.filamentColor = Number.NaN;
      const badColVol = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0] as unknown as Record<string, number>;
      badColVol.ringColor = Number.NaN;
      badColVol.heatRingColor = Number.NaN;
      const badColEnr = s.hordeSpecialFx.getActiveEnrageIgnitionsView()[0] as unknown as Record<string, number>;
      badColEnr.ringColor = Number.NaN;
      badColEnr.sparkColor = Number.NaN;
      const wgBadCol = new RecordingGraphics();
      expect(() => s.drawHordeSpecialFx(wgBadCol, true)).not.toThrow();
      expect(wgBadCol.nonFiniteStyleCalls, 'A-3: WebGL NaN slot colors must emit 0 non-finite styles').toBe(0);
      expect(wgBadCol.triangles.filter((t) => !Number.isFinite(t.color)).length).toBe(0);
      assertZeroDraws(wgBadCol, 'F5: WebGL NaN slot colors must emit 0 orphan black backings or floating diamonds');
      const c2dBadCol = createCanvas2DFallbackGraphics();
      expect(() => s.drawHordeSpecialFx(c2dBadCol, true)).not.toThrow();
      expect(c2dBadCol.nonFiniteStyleCalls, 'A-3: Canvas2D NaN slot colors must emit 0 non-finite styles').toBe(0);
      assertZeroDraws(c2dBadCol, 'F5: Canvas2D NaN slot colors must emit 0 orphan black backings or floating diamonds');

      // 4 (R1 P1-1): Channel 3 Volatile Detonation MUST paint ALL 0x0d1015 dark backing (outer ring + heat ring + 6 shards)
      // strictly BEFORE ANY foreground ring or shard at both t=0ms and t=160ms (zero ring notching or radial overwrite)
      for (const dtMs of [0, 160]) {
        s.hordeSpecialFx.reset();
        s.hordeSpecialFx.triggerVolatileDetonation(270, 420, 16, fullA11y, 12);
        if (dtMs > 0) {
          s.hordeSpecialFx.update(dtMs, fullA11y);
        }
        const wgVol = new RecordingGraphics();
        s.drawHordeSpecialFx(wgVol, true);
        expect(wgVol.strokePathCalls).toBe(0);
        const darkTris = wgVol.triangles.filter((t) => t.color === BACKING_HEX);
        const fgTris = wgVol.triangles.filter((t) => t.color !== BACKING_HEX);
        expect(darkTris.length, `R1 P1-1 volatile t=${dtMs}ms emits dark backing tris`).toBeGreaterThan(0);
        expect(fgTris.length, `R1 P1-1 volatile t=${dtMs}ms emits foreground tris`).toBeGreaterThan(0);
        const maxDarkOrder = Math.max(...darkTris.map((t) => t.order));
        const minFgOrder = Math.min(...fgTris.map((t) => t.order));
        expect(
          maxDarkOrder,
          `R1 P1-1 volatile t=${dtMs}ms: ALL dark backing (last=${maxDarkOrder}) must precede ALL foreground (first=${minFgOrder})`,
        ).toBeLessThan(minFgOrder);
      }

      // 5 (R1 P1-2 Repro B): Valid minimum radius=4 volatile detonation at t=0ms (ringRadius=1.8) keeps shards radially outward inside shardOuter
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerVolatileDetonation(270, 420, 4, fullA11y, 12);
      const minDet = s.hordeSpecialFx.getActiveVolatileDetonationsView()[0]!;
      expect(minDet.ringRadius).toBeCloseTo(1.8, 3);
      const wgMinVol = new RecordingGraphics();
      s.drawHordeSpecialFx(wgMinVol, false);
      const minVolDarkTris = wgMinVol.triangles.filter((t) => t.color === BACKING_HEX);
      // Outer ring backing has outerR = 1.8 + 2.4 = 4.2; valid outward shards (shardInner <= shardOuter*0.5 = 1.008, shardOuter = 2.016)
      // have max distance <= hypot(2.016, 1.9) = 2.77 <= 4.3 (whereas inverted shardInner=3.0 > shardOuter=2.016 reached radial dist > 3.55 along shard dir!)
      const maxRadialExtent = Math.max(
        ...minVolDarkTris.flatMap((t) => [
          Math.hypot(t.x0 - 270, t.y0 - 420),
          Math.hypot(t.x1 - 270, t.y1 - 420),
          Math.hypot(t.x2 - 270, t.y2 - 420),
        ]),
      );
      expect(maxRadialExtent).toBeLessThanOrEqual(minDet.ringRadius + 2.4 + 0.2);
      // Specifically check foreground shard segments (last 12 foreground tris): vertices must stay inside shardOuter + fgHalfW
      const minVolFgTris = wgMinVol.triangles.filter((t) => t.color !== BACKING_HEX);
      const fgRingTriCount = 16 * 2 + 12 * 2; // outer ring (16 segs) + heat ring (12 segs)
      const fgShardTris = minVolFgTris.slice(fgRingTriCount);
      expect(fgShardTris.length, 'min-radius volatile emits 6 foreground shards (12 tris)').toBe(12);
      const expectedMaxFgShardDist = Math.hypot(minDet.ringRadius * 1.12, 1.0) + 0.05;
      for (const st of fgShardTris) {
        for (const [vx, vy] of [
          [st.x0, st.y0],
          [st.x1, st.y1],
          [st.x2, st.y2],
        ] as const) {
          expect(
            Math.hypot(vx - 270, vy - 420),
            'R1 P1-2: min-radius volatile foreground shard must not invert outside shardOuter',
          ).toBeLessThanOrEqual(expectedMaxFgShardDist);
        }
      }

      // 6 (Audit #5 P2): !bright Canvas2D 4-gon miter clearance + highway clip, large-radius volatile 16-gon apothem, and partial-color orphan dark tail
      // 6a: Large-radius (r=35) throttled !bright volatile detonation at dt=45ms must have ZERO overlapping pixels (outer 16-gon sagitta vs inner 12-gon vertex!)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerVolatileDetonation(120, 420, 35, fullA11y, 12);
      s.hordeSpecialFx.triggerVolatileDetonation(360, 420, 35, fullA11y, 12);
      s.hordeSpecialFx.update(45, fullA11y);
      const wgBigVol = new RecordingGraphics();
      s.drawHordeSpecialFx(wgBigVol, true);
      const bigVolTris = wgBigVol.triangles.filter((t) => (t.x0 + t.x1 + t.x2) / 3 > 240);
      expect(bigVolTris.length, 'Audit #5: r=35 throttled volatile emits foreground ring tris').toBeGreaterThan(0);
      let maxBigVolOverlap = 0;
      const pointInTri = (px: number, py: number, t: RecordedTri): boolean => {
        const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
        const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
        const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
        const eps = 1e-6;
        return (d1 > eps && d2 > eps && d3 > eps) || (d1 < -eps && d2 < -eps && d3 < -eps);
      };
      for (let py = 420 - 44; py <= 420 + 44; py += 0.75) {
        for (let px = 360 - 44; px <= 360 + 44; px += 0.75) {
          let hits = 0;
          for (const t of bigVolTris) {
            if (pointInTri(px, py, t)) hits += 1;
          }
          if (hits > maxBigVolOverlap) maxBigVolOverlap = hits;
        }
      }
      // Also probe finely along 12-gon vertex ray θ=30° (sits near 16-gon 22.5°..45° chord midpoint where sagitta is deepest!)
      const bigDet = s.hordeSpecialFx.getActiveVolatileDetonationsView()[1]!;
      const cos30 = Math.cos(Math.PI / 6);
      const sin30 = Math.sin(Math.PI / 6);
      for (let rad = bigDet.heatRingRadius - 1.5; rad <= bigDet.ringRadius + 1.5; rad += 0.02) {
        const px = 360 + cos30 * rad;
        const py = 420 + sin30 * rad;
        let hits = 0;
        for (const t of bigVolTris) {
          if (pointInTri(px, py, t)) hits += 1;
        }
        if (hits > maxBigVolOverlap) maxBigVolOverlap = hits;
      }
      expect(
        maxBigVolOverlap,
        `Audit #5: r=35 throttled volatile at dt=45ms must have ZERO 16-gon sagitta / 12-gon overlap (got ${maxBigVolOverlap})`,
      ).toBe(1);

      // 6b: Canvas2D throttled !bright heat diamond at small impactRadius=5.5 clears outer 12-gon miter sum (2.76px -> calmDiamondR <= 2.5)
      // AND 4-gon Canvas2D ring placed so miter corner pokes past ROAD_LEFT uses clipped quad path (strokePathCalls === 0)
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(120, 260, 120, 500, fullA11y, 'heat');
      s.hordeSpecialFx.triggerSpitterAttack(ROAD_LEFT + 6.6, 260, ROAD_LEFT + 6.6, 500, fullA11y, 'heat');
      s.hordeSpecialFx.update(175, fullA11y);
      const throtHeatBolt = s.hordeSpecialFx.getActiveSpitsView()[1] as unknown as Record<string, number | boolean>;
      expect(throtHeatBolt.bright).toBe(false);
      throtHeatBolt.impactRadius = 5.5;
      throtHeatBolt.impactAlpha = 0.25;
      throtHeatBolt.trailAlpha = 0;
      throtHeatBolt.muzzleAlpha = 0;
      const wgSmallHeat = new RecordingGraphics();
      s.drawHordeSpecialFx(wgSmallHeat, true);
      const smallDiamondTris = wgSmallHeat.triangles.filter(
        (t) => Math.abs((t.x0 + t.x1 + t.x2) / 3 - (ROAD_LEFT + 6.6)) < 10 && t.color === 0xeab34c,
      );
      for (const dt of smallDiamondTris) {
        for (const [vx, vy] of [[dt.x0, dt.y0], [dt.x1, dt.y1], [dt.x2, dt.y2]] as const) {
          const dist = Math.hypot(vx - (ROAD_LEFT + 6.6), vy - 500);
          // Calm diamond outer radius + 1.0 must stay <= (5.5 - 3.0) + 1.0 = 3.5 so Canvas2D 4-gon miter (calmR + 1.414 <= 3.914) stays strictly inside 12-gon inner miter (5.5 - 1.346 = 4.154)!
          expect(dist, 'Audit #5: small impactRadius=5.5 !bright heat diamond clears Canvas2D 2.76px miter sum').toBeLessThanOrEqual(3.55);
        }
      }
      // Position ONLY slot 1 near ROAD_LEFT so outer 12-gon (r=10, width=2.6, halfW=1.3) has:
      // r + halfW = 11.30 < 11.32 < 11.3458 = r + halfW / cos(π/12) -> MUST take clipped Canvas2D fillPath path!
      const firstHeatBolt = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as Record<string, number | boolean>;
      firstHeatBolt.impactAlpha = 0;
      firstHeatBolt.trailAlpha = 0;
      firstHeatBolt.muzzleAlpha = 0;
      throtHeatBolt.targetX = ROAD_LEFT + 11.32;
      throtHeatBolt.impactRadius = 10.0;
      const c2dMiter = createCanvas2DFallbackGraphics();
      s.drawHordeSpecialFx(c2dMiter, true);
      expect(
        c2dMiter.strokePathCalls,
        'Audit #5: Canvas2D 12-gon ring whose miter (11.346px) exceeds ROAD_LEFT (11.32px) clips cleanly (only interior 4-gon uses strokePath -> 1, never 2)',
      ).toBe(1);
      expect(
        c2dMiter.fillPathCalls,
        'Audit #5: miter-protruding Canvas2D ring switches to clipped fillPath quads',
      ).toBeGreaterThanOrEqual(12);

      // 6c: Partial color corruption (bright=true, boltColor=NaN, coreColor=finite): dark backing must NOT paint orphan rear 35% tail!
      s.hordeSpecialFx.reset();
      s.hordeSpecialFx.triggerSpitterAttack(270, 260, 270, 500, fullA11y, 'acid');
      s.hordeSpecialFx.update(90, fullA11y);
      const partialBolt = s.hordeSpecialFx.getActiveSpitsView()[0] as unknown as Record<string, number | boolean>;
      const expectedCoreStartY =
        (partialBolt.tailY as number) + ((partialBolt.headY as number) - (partialBolt.tailY as number)) * 0.35;
      partialBolt.boltColor = Number.NaN;
      const wgPartial = new RecordingGraphics();
      s.drawHordeSpecialFx(wgPartial, true);
      const partialDarkTris = wgPartial.triangles.filter((t) => t.color === BACKING_HEX);
      const partialCoreTris = wgPartial.triangles.filter((t) => t.color !== BACKING_HEX);
      expect(partialCoreTris.length, 'Audit #5: partial-color bolt still renders valid core trail').toBeGreaterThan(0);
      expect(partialDarkTris.length, 'Audit #5: partial-color bolt still backs valid core trail').toBeGreaterThan(0);
      const minDarkY = Math.min(...partialDarkTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        minDarkY,
        `Audit #5: partial-color bolt dark backing minY=${minDarkY.toFixed(1)} must start near core trail (${expectedCoreStartY.toFixed(1)}), not orphan tailY=${(partialBolt.tailY as number).toFixed(1)}`,
      ).toBeGreaterThanOrEqual(expectedCoreStartY - 4);
    } finally {
      s.events.emit('shutdown');
    }
  });
});
