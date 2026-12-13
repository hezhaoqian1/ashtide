import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_DELIVERIES, type TurretDelivery } from '../src/data/types.ts';
import {
  DEFAULT_ACCESSIBILITY,
  createTurretMuzzleFlashScratch,
  drawTurretMuzzleFlash,
  type AccessibilitySettings,
  type MuzzleFlashGraphicsLike,
  type TurretMuzzleFlashOptions,
} from '../src/render/index.ts';
import { TURRET_X, type SimState } from '../src/sim/index.ts';

// ---------------------------------------------------------------------------
// Phaser mock for live AshtideScene.drawTurret integration tests
// ---------------------------------------------------------------------------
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

  interface TriRecord {
    readonly order: number;
    readonly color: number;
    readonly alpha: number;
    readonly x0: number;
    readonly y0: number;
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  }

  class RecordedGraphics {
    public currentColor = 0;
    public currentAlpha = 1;
    public seq = 0;
    public triangles: TriRecord[] = [];
    public fillCalls: Array<{ color: number; alpha: number }> = [];
    public strokePathCalls = 0;
    public fillPathCalls = 0;

    public setDepth(): this { return this; }
    public setScrollFactor(): this { return this; }
    public clear(): this {
      this.seq = 0;
      this.triangles = [];
      this.fillCalls = [];
      this.strokePathCalls = 0;
      this.fillPathCalls = 0;
      return this;
    }
    public fillStyle(color: number, alpha = 1): this {
      this.currentColor = color;
      this.currentAlpha = alpha;
      this.fillCalls.push({ color, alpha });
      return this;
    }
    public lineStyle(): this { return this; }
    public fillRect(): this { this.seq += 1; return this; }
    public strokeRect(): this { return this; }
    public fillRoundedRect(): this { return this; }
    public strokeRoundedRect(): this { return this; }
    public fillCircle(): this { return this; }
    public strokeCircle(): this { return this; }
    public strokeTriangle(): this { return this; }
    public lineBetween(): this { return this; }
    public arc(): this { return this; }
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
        color: this.currentColor,
        alpha: this.currentAlpha,
        x0,
        y0,
        x1,
        y1,
        x2,
        y2,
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
      graphics: () => new RecordedGraphics(),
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
        resetKeys: () => {
          for (const k of this.keysByCode.values()) {
            k.isDown = false;
          }
        },
      },
    };
  }

  return { MockSceneBase, RecordedGraphics };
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

// ---------------------------------------------------------------------------
// WCAG & sRGB luminance helpers
// ---------------------------------------------------------------------------
function srgbToLinear(c255: number): number {
  const c = Math.max(0, Math.min(255, c255)) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function rgbLum(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function compositeRgbFloat(fgHex: number, alpha: number, bgHex: number): [number, number, number] {
  const [fr, fg, fb] = hexToRgb(fgHex);
  const [br, bg, bb] = hexToRgb(bgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    br + (fr - br) * a,
    bg + (fg - bg) * a,
    bb + (fb - bb) * a,
  ];
}

function compositeMetrics(fgHex: number, alpha: number, bgHex: number): {
  lumFloat: number;
  lum8Bit: number;
  crFloat: number;
  cr8Bit: number;
  deltaLum: number;
} {
  const [br, bg, bb] = hexToRgb(bgHex);
  const bgLum = rgbLum(br, bg, bb);
  const [r, g, b] = compositeRgbFloat(fgHex, alpha, bgHex);
  const lumFloat = rgbLum(r, g, b);
  const lum8Bit = rgbLum(Math.round(r), Math.round(g), Math.round(b));
  const crFloat = (Math.max(lumFloat, bgLum) + 0.05) / (Math.min(lumFloat, bgLum) + 0.05);
  const cr8Bit = (Math.max(lum8Bit, bgLum) + 0.05) / (Math.min(lum8Bit, bgLum) + 0.05);
  return {
    lumFloat,
    lum8Bit,
    crFloat,
    cr8Bit,
    deltaLum: Math.abs(lumFloat - bgLum),
  };
}

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D graphics mocks
// ---------------------------------------------------------------------------
interface TriRecord {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class WebGLRecordingGfx implements MuzzleFlashGraphicsLike {
  public currentColor = 0;
  public currentAlpha = 1;
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public triangles: TriRecord[] = [];
  public strokePathCalls = 0;
  public fillPathCalls = 0;

  public fillStyle(color: number, alpha = 1): this {
    this.currentColor = color;
    this.currentAlpha = alpha;
    this.fillCalls.push({ color, alpha });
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
      color: this.currentColor,
      alpha: this.currentAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }
  public beginPath(): this { return this; }
  public moveTo(): this { return this; }
  public lineTo(): this { return this; }
  public closePath(): this { return this; }
  public fillPath(): this {
    this.fillPathCalls += 1;
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

interface PolyRecord {
  readonly color: number;
  readonly alpha: number;
  readonly points: ReadonlyArray<{ x: number; y: number }>;
}

class Canvas2DRecordingGfx implements MuzzleFlashGraphicsLike {
  public currentColor = 0;
  public currentAlpha = 1;
  public fillCalls: Array<{ color: number; alpha: number }> = [];
  public polys: PolyRecord[] = [];
  public strokePathCalls = 0;
  private activePoints: Array<{ x: number; y: number }> = [];

  public fillStyle(color: number, alpha = 1): this {
    this.currentColor = color;
    this.currentAlpha = alpha;
    this.fillCalls.push({ color, alpha });
    return this;
  }
  public beginPath(): this {
    this.activePoints = [];
    return this;
  }
  public moveTo(x: number, y: number): this {
    this.activePoints.push({ x, y });
    return this;
  }
  public lineTo(x: number, y: number): this {
    this.activePoints.push({ x, y });
    return this;
  }
  public closePath(): this {
    return this;
  }
  public fillPath(): this {
    this.polys.push({
      color: this.currentColor,
      alpha: this.currentAlpha,
      points: this.activePoints.slice(),
    });
    return this;
  }
  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

// ---------------------------------------------------------------------------
// Geometric fingerprint & strict point-in-triangle pixel coverage analyzer
// ---------------------------------------------------------------------------
interface LocalMetrics {
  readonly minAxial: number;
  readonly maxAxial: number;
  readonly axialSpan: number;
  readonly minLat: number;
  readonly maxLat: number;
  readonly lateralSpan: number;
  readonly aspectRatio: number;
  readonly areaWeightedCentroidLat: number;
  readonly areaWeightedCentroidAxial: number;
  readonly totalArea: number;
  readonly axialAtMaxAbsLat: number;
}

function measureLocalGeometry(
  tris: readonly TriRecord[],
  mx: number,
  my: number,
  angle: number,
): LocalMetrics {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;

  let minAxial = Infinity;
  let maxAxial = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let maxAbsLat = -1;
  let axialAtMaxAbsLat = 0;
  let totalArea = 0;
  let sumLatArea = 0;
  let sumAxialArea = 0;

  for (const t of tris) {
    const pts: Array<[number, number]> = [
      [t.x0 - mx, t.y0 - my],
      [t.x1 - mx, t.y1 - my],
      [t.x2 - mx, t.y2 - my],
    ];
    const local = pts.map(([dx, dy]) => [
      dx * cos + dy * sin,
      dx * perpX + dy * perpY,
    ] as const);

    for (const [a, l] of local) {
      if (a < minAxial) minAxial = a;
      if (a > maxAxial) maxAxial = a;
      if (l < minLat) minLat = l;
      if (l > maxLat) maxLat = l;
      if (Math.abs(l) > maxAbsLat) {
        maxAbsLat = Math.abs(l);
        axialAtMaxAbsLat = a;
      }
    }

    const [a0, l0] = local[0]!;
    const [a1, l1] = local[1]!;
    const [a2, l2] = local[2]!;
    const area = Math.abs((a1 - a0) * (l2 - l0) - (a2 - a0) * (l1 - l0)) * 0.5;
    totalArea += area;
    sumAxialArea += area * ((a0 + a1 + a2) / 3);
    sumLatArea += area * ((l0 + l1 + l2) / 3);
  }

  const axialSpan = maxAxial - minAxial;
  const lateralSpan = maxLat - minLat;
  return {
    minAxial,
    maxAxial,
    axialSpan,
    minLat,
    maxLat,
    lateralSpan,
    aspectRatio: lateralSpan > 0 ? axialSpan / lateralSpan : 0,
    areaWeightedCentroidLat: totalArea > 0 ? sumLatArea / totalArea : 0,
    areaWeightedCentroidAxial: totalArea > 0 ? sumAxialArea / totalArea : 0,
    totalArea,
    axialAtMaxAbsLat,
  };
}

function measureCanvas2DBounds(
  polys: readonly PolyRecord[],
  mx: number,
  my: number,
  angle: number,
): { minAxial: number; maxAxial: number; minLat: number; maxLat: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  let minAxial = Infinity;
  let maxAxial = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const poly of polys) {
    for (const p of poly.points) {
      const dx = p.x - mx;
      const dy = p.y - my;
      const a = dx * cos + dy * sin;
      const l = dx * perpX + dy * perpY;
      if (a < minAxial) minAxial = a;
      if (a > maxAxial) maxAxial = a;
      if (l < minLat) minLat = l;
      if (l > maxLat) maxLat = l;
    }
  }
  return { minAxial, maxAxial, minLat, maxLat };
}

/**
 * Strictly tests whether point (px, py) lies strictly inside the triangle interior
 * (using an epsilon margin inward from edges so exact shared mesh boundaries don't double-count).
 */
function pointStrictlyInTriangle(
  px: number,
  py: number,
  t: TriRecord,
): boolean {
  const e0 = (t.x1 - t.x0) * (py - t.y0) - (t.y1 - t.y0) * (px - t.x0);
  const e1 = (t.x2 - t.x1) * (py - t.y1) - (t.y2 - t.y1) * (px - t.x1);
  const e2 = (t.x0 - t.x2) * (py - t.y2) - (t.y0 - t.y2) * (px - t.x2);
  const area2 = Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.y1 - t.y0) * (t.x2 - t.x0));
  if (area2 < 1e-6) return false;
  const eps = 1e-4 * Math.sqrt(area2);
  return (e0 > eps && e1 > eps && e2 > eps) || (e0 < -eps && e1 < -eps && e2 < -eps);
}

function pointInOrOnTriangle(
  px: number,
  py: number,
  t: TriRecord,
): boolean {
  const e0 = (t.x1 - t.x0) * (py - t.y0) - (t.y1 - t.y0) * (px - t.x0);
  const e1 = (t.x2 - t.x1) * (py - t.y1) - (t.y2 - t.y1) * (px - t.x1);
  const e2 = (t.x0 - t.x2) * (py - t.y2) - (t.y0 - t.y2) * (px - t.x2);
  const area2 = Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.y1 - t.y0) * (t.x2 - t.x0));
  if (area2 < 1e-6) return false;
  const eps = 1e-4 * Math.sqrt(area2);
  return (e0 >= -eps && e1 >= -eps && e2 >= -eps) || (e0 <= eps && e1 <= eps && e2 <= eps);
}

function pointCoveredByAnyTriangle(px: number, py: number, tris: readonly TriRecord[]): boolean {
  for (const t of tris) {
    if (pointInOrOnTriangle(px, py, t)) {
      return true;
    }
  }
  return false;
}

const FLASH_TIERS_7 = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

const DARK_SURFACES = [
  { name: 'deep-shadow', hex: 0x0d1015 },
  { name: 'chassis-dark', hex: 0x11151d },
  { name: 'bunker-rim', hex: 0x181c23 },
  { name: 'asphalt', hex: 0x25282f },
  { name: 'bunker-deck', hex: 0x2f343e },
  { name: 'lane-dash', hex: 0x333845 },
] as const;

function makeOpts(overrides: Partial<TurretMuzzleFlashOptions> = {}): TurretMuzzleFlashOptions {
  return {
    x: 270,
    y: 780,
    angle: -Math.PI / 2,
    progress: 1.0,
    scale: 1.0,
    delivery: 'rapid_stream',
    inRedline: false,
    flashVisible: true,
    flashIntensity: 1.0,
    bright: true,
    ...overrides,
  };
}

function pointStrictlyInPoly(
  px: number,
  py: number,
  pts: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): boolean {
  if (pts.length < 3) return false;
  // Reject points on edges (within 1e-4) to avoid double-counting shared vertices, then standard ray-cast
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const ax = pts[j]!.x;
    const ay = pts[j]!.y;
    const bx = pts[i]!.x;
    const by = pts[i]!.y;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq > 0) {
      const proj = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
      if (Math.hypot(px - (ax + proj * dx), py - (ay + proj * dy)) < 1e-4) {
        return false;
      }
    }
  }
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

describe('P2-6 Six-Turret Bespoke Muzzle Flash Silhouette Grammar', () => {
  const MX = 270;
  const MY = 780;
  const UP = -Math.PI / 2;

  it('emits 6 unmistakable geometric muzzle flash silhouettes in BOTH bright Flash-ON and steady Flash-OFF modes', () => {
    for (const mode of ['bright', 'flashOff'] as const) {
      const flashVisible = mode === 'bright';
      const flashIntensity = mode === 'bright' ? 1.0 : 0;
      const metricsByDelivery = new Map<TurretDelivery, LocalMetrics>();
      const trisByDelivery = new Map<TurretDelivery, TriRecord[]>();

      for (const delivery of TURRET_DELIVERIES) {
        const gfx = new WebGLRecordingGfx();
        drawTurretMuzzleFlash(
          gfx,
          makeOpts({
            x: MX,
            y: MY,
            angle: UP,
            delivery,
            flashVisible,
            flashIntensity,
            bright: true,
          }),
        );
        expect(gfx.strokePathCalls, `${delivery} (${mode}) WebGL 0 strokePath`).toBe(0);
        expect(gfx.fillPathCalls, `${delivery} (${mode}) WebGL 0 fillPath`).toBe(0);
        expect(gfx.triangles.length, `${delivery} (${mode}) emits triangles`).toBeGreaterThanOrEqual(2);
        // Isolate outer silhouette triangles (first color emitted) for shape fingerprint
        const outerColor = gfx.fillCalls[0]!.color;
        const outerTris = gfx.triangles.filter((t) => t.color === outerColor);
        expect(outerTris.length).toBeGreaterThanOrEqual(2);
        trisByDelivery.set(delivery, outerTris);
        metricsByDelivery.set(delivery, measureLocalGeometry(outerTris, MX, MY, UP));
      }

      const rapid = metricsByDelivery.get('rapid_stream')!;
      const slug = metricsByDelivery.get('pierce_slug')!;
      const scatter = metricsByDelivery.get('breach_scatter')!;
      const lance = metricsByDelivery.get('escalating_lance')!;
      const mortar = metricsByDelivery.get('delayed_mortar')!;
      const blade = metricsByDelivery.get('returning_blade')!;

      // 1. rapid_stream (ashrain): tightest, cleanest lateral sightline footprint
      expect(rapid.lateralSpan, `${mode}: rapid_stream tightest lateral`).toBeLessThan(scatter.lateralSpan * 0.65);
      expect(rapid.lateralSpan, `${mode}: rapid_stream << pierce_slug lateral`).toBeLessThan(slug.lateralSpan * 0.45);
      expect(Math.abs(rapid.areaWeightedCentroidLat), `${mode}: rapid_stream symmetric`).toBeLessThan(0.05);

      // 2. escalating_lance (ashlance): elongated 2.0x+ narrow axial spear > rapid_stream axial & > pierce_slug lateral width
      expect(lance.maxAxial, `${mode}: lance axial > 2.0x rapid_stream`).toBeGreaterThan(rapid.maxAxial * 2.0);
      expect(lance.axialSpan, `${mode}: lance axialSpan > pierce_slug lateralSpan`).toBeGreaterThan(slug.lateralSpan);
      expect(lance.aspectRatio, `${mode}: lance highest aspectRatio`).toBeGreaterThan(2.8);
      expect(lance.aspectRatio).toBeGreaterThan(rapid.aspectRatio * 1.4);
      // Verify twin parallel rail-discharge side needles exist symmetrically outside the central spear
      const lanceOuter = trisByDelivery.get('escalating_lance')!;
      expect(lanceOuter.length, `${mode}: lance emits central spear + twin side needles (>=6 tris)`).toBeGreaterThanOrEqual(6);

      // 3. pierce_slug (ridgebreaker): heavy twin-baffle perpendicular side-port blast widest laterally near muzzle
      expect(slug.lateralSpan, `${mode}: pierce_slug widest lateral baffle span`).toBeGreaterThan(rapid.lateralSpan * 2.5);
      expect(slug.lateralSpan, `${mode}: pierce_slug wider than breach_scatter`).toBeGreaterThan(scatter.lateralSpan * 1.2);
      expect(slug.axialAtMaxAbsLat, `${mode}: pierce_slug side-port extremes sit near muzzle (perpendicular baffles)`).toBeLessThan(8);
      expect(Math.abs(slug.areaWeightedCentroidLat), `${mode}: pierce_slug symmetric`).toBeLessThan(0.05);

      // 4. breach_scatter (mawbore): wide 3-petal radial scatter bloom (-22° / 0° / +22°) reaching forward
      expect(scatter.lateralSpan, `${mode}: scatter wide lateral bloom > 2.0x rapid`).toBeGreaterThan(rapid.lateralSpan * 2.0);
      expect(scatter.axialAtMaxAbsLat, `${mode}: scatter lateral extremes extend forward (cone spread, unlike slug baffles)`).toBeGreaterThan(slug.axialAtMaxAbsLat + 10);
      expect(Math.abs(scatter.areaWeightedCentroidLat), `${mode}: scatter symmetric`).toBeLessThan(0.05);
      // Confirm 3 forward petal tips (left, center, right) all covered
      const scatterScale = mode === 'bright' ? 1.0 : 0.72;
      const scatterOuter = trisByDelivery.get('breach_scatter')!;
      expect(pointCoveredByAnyTriangle(MX, MY - 14 * scatterScale, scatterOuter), `${mode}: scatter center petal covered`).toBe(true);
      expect(pointCoveredByAnyTriangle(MX + 9 * scatterScale, MY - 14 * scatterScale, scatterOuter), `${mode}: scatter +22° right petal covered`).toBe(true);
      expect(pointCoveredByAnyTriangle(MX - 9 * scatterScale, MY - 14 * scatterScale, scatterOuter), `${mode}: scatter -22° left petal covered`).toBe(true);

      // 5. delayed_mortar (cinderlob): thick cupped mortar blast crown + detached outer propellant halo ring
      expect(mortar.lateralSpan, `${mode}: mortar wide cupped crown > 2.2x rapid`).toBeGreaterThan(rapid.lateralSpan * 2.2);
      expect(mortar.aspectRatio, `${mode}: mortar low wide crown aspect ratio < 0.75`).toBeLessThan(0.75);
      expect(Math.abs(mortar.areaWeightedCentroidLat), `${mode}: mortar symmetric`).toBeLessThan(0.05);
      // Hollow bore center & radial gap between cupped crescent and outer propellant halo ring
      const mortarOuter = trisByDelivery.get('delayed_mortar')!;
      const mortarScale = mode === 'bright' ? 1.0 : 0.72;
      expect(pointCoveredByAnyTriangle(MX, MY - 4.5 * mortarScale, mortarOuter), `${mode}: mortar cup interior hollow`).toBe(false);
      expect(pointCoveredByAnyTriangle(MX, MY - 15.0 * mortarScale, mortarOuter), `${mode}: mortar inner crescent covered`).toBe(true);
      expect(pointCoveredByAnyTriangle(MX, MY - 19.4 * mortarScale, mortarOuter), `${mode}: mortar radial gap between crescent & halo`).toBe(false);
      expect(pointCoveredByAnyTriangle(MX, MY - 22.0 * mortarScale, mortarOuter), `${mode}: mortar outer propellant halo covered`).toBe(true);

      // 6. returning_blade (tidereel): swept asymmetric rotary launch crescent (ONLY asymmetric delivery!)
      expect(Math.abs(blade.areaWeightedCentroidLat), `${mode}: returning_blade strongly asymmetric centroid`).toBeGreaterThan(2.5);
      expect(Math.abs(blade.maxLat) / Math.max(1e-3, Math.abs(blade.minLat)), `${mode}: returning_blade leading arc dominates trailing arc`).toBeGreaterThan(1.65);

      // All 6 deliveries have pairwise distinct geometric fingerprints (bounding box + centroid signature)
      const fingerprints = TURRET_DELIVERIES.map((d) => {
        const m = metricsByDelivery.get(d)!;
        return {
          d,
          vec: [m.maxAxial, m.lateralSpan, m.aspectRatio * 10, m.areaWeightedCentroidLat * 3, m.axialAtMaxAbsLat],
        };
      });
      for (let i = 0; i < fingerprints.length; i += 1) {
        for (let j = i + 1; j < fingerprints.length; j += 1) {
          const a = fingerprints[i]!;
          const b = fingerprints[j]!;
          const dist = Math.hypot(
            a.vec[0]! - b.vec[0]!,
            a.vec[1]! - b.vec[1]!,
            a.vec[2]! - b.vec[2]!,
            a.vec[3]! - b.vec[3]!,
            a.vec[4]! - b.vec[4]!,
          );
          expect(dist, `${mode}: ${a.d} vs ${b.d} silhouette separation`).toBeGreaterThan(8.0);
        }
      }
    }
  });

  it('enforces exact color/alpha parity, WCAG 1.4.11 >= 3.19:1 vs #333845, strict 7-tier monotonicity, and Flash-OFF time invariance across all 6 deliveries', () => {
    for (const delivery of TURRET_DELIVERIES) {
      for (const inRedline of [false, true]) {
        const tierSamples: Array<{ label: string; color: number; alpha: number }> = [];

        for (const tier of FLASH_TIERS_7) {
          const gfx = new WebGLRecordingGfx();
          drawTurretMuzzleFlash(
            gfx,
            makeOpts({
              delivery,
              inRedline,
              flashVisible: tier.flashVisible,
              flashIntensity: tier.flashIntensity,
              bright: true,
              progress: 1.0,
            }),
          );

          const expectedOuterColor = tier.flashVisible
            ? inRedline ? 0xff6b2b : 0xf59e0b
            : inRedline ? 0xe87a38 : 0xd99226;
          const expectedOuterAlpha = tier.flashVisible
            ? inRedline ? 0.88 + 0.08 * tier.flashIntensity : 0.72 + 0.24 * tier.flashIntensity
            : inRedline ? 0.82 : 0.76;

          expect(gfx.fillCalls[0]?.color, `${delivery} redline=${inRedline} ${tier.label} first fill color`).toBe(expectedOuterColor);
          expect(gfx.fillCalls[0]?.alpha, `${delivery} redline=${inRedline} ${tier.label} first fill alpha`).toBeCloseTo(expectedOuterAlpha, 6);

          if (tier.flashVisible) {
            const expectedCoreColor = inRedline ? 0xfde047 : 0xffffff;
            const expectedCoreAlpha = 0.52 + 0.44 * tier.flashIntensity;
            const coreCall = gfx.fillCalls.find((c) => c.color === expectedCoreColor);
            expect(coreCall, `${delivery} redline=${inRedline} ${tier.label} core fill present`).toBeDefined();
            expect(coreCall!.alpha).toBeCloseTo(expectedCoreAlpha, 6);
          } else {
            // Flash-OFF must never emit white/yellow core fills
            expect(gfx.fillCalls.every((c) => c.color === expectedOuterColor)).toBe(true);
          }

          tierSamples.push({
            label: tier.label,
            color: gfx.fillCalls[0]!.color,
            alpha: gfx.fillCalls[0]!.alpha,
          });
        }

        // Unthrottled Flash-OFF WCAG 1.4.11 >= 3.19:1 vs #333845 and >= 3.37:1 vs #2f343e (both float AND 8-bit!)
        const offSample = tierSamples[0]!;
        const cr333845 = compositeMetrics(offSample.color, offSample.alpha, 0x333845);
        const cr2f343e = compositeMetrics(offSample.color, offSample.alpha, 0x2f343e);
        expect(cr333845.crFloat, `${delivery} redline=${inRedline} Flash-OFF float CR vs #333845 >= 3.19`).toBeGreaterThanOrEqual(3.19);
        expect(cr333845.cr8Bit, `${delivery} redline=${inRedline} Flash-OFF 8-bit CR vs #333845 >= 3.19`).toBeGreaterThanOrEqual(3.19);
        expect(cr2f343e.crFloat, `${delivery} redline=${inRedline} Flash-OFF float CR vs #2f343e >= 3.37`).toBeGreaterThanOrEqual(3.37);
        expect(cr2f343e.cr8Bit, `${delivery} redline=${inRedline} Flash-OFF 8-bit CR vs #2f343e >= 3.37`).toBeGreaterThanOrEqual(3.37);

        // Strict 7-tier luminance monotonicity (float & 8-bit quantized) across all dark surfaces
        for (const surf of DARK_SURFACES) {
          let prevFloat = -1;
          let prev8 = -1;
          for (const sample of tierSamples) {
            const m = compositeMetrics(sample.color, sample.alpha, surf.hex);
            if (prevFloat >= 0) {
              expect(m.lumFloat, `${delivery} redline=${inRedline} ${sample.label} vs ${surf.name} float lum`).toBeGreaterThanOrEqual(prevFloat - 1e-9);
              expect(m.lum8Bit, `${delivery} redline=${inRedline} ${sample.label} vs ${surf.name} 8-bit lum`).toBeGreaterThanOrEqual(prev8 - 1e-9);
            }
            prevFloat = m.lumFloat;
            prev8 = m.lum8Bit;
          }
        }

        // Flash-OFF time invariance (identical inputs produce byte-identical geometry/alpha across repeated calls)
        const gA = new WebGLRecordingGfx();
        const gB = new WebGLRecordingGfx();
        const offOpts = makeOpts({ delivery, inRedline, flashVisible: false, flashIntensity: 0, progress: 0.65, bright: true });
        drawTurretMuzzleFlash(gA, offOpts);
        drawTurretMuzzleFlash(gB, offOpts);
        expect(gA.triangles).toEqual(gB.triangles);
      }
    }
  });

  it('guarantees ZERO self-overlapping triangles/polygons and pixel-level ΔL < 0.085 in throttled (!bright) mode for ALL 6 deliveries across WebGL, Canvas2D, and progress ∈ [0.1, 0.5, 1.0]', () => {

    for (const delivery of TURRET_DELIVERIES) {
      for (const progress of [0.1, 0.5, 1.0]) {
        for (const inRedline of [false, true]) {
          for (const flashVisible of [false, true]) {
            const opts = makeOpts({
              x: MX,
              y: MY,
              angle: UP,
              delivery,
              inRedline,
              flashVisible,
              flashIntensity: flashVisible ? 1.0 : 0,
              bright: false,
              progress,
              scale: inRedline ? 1.32 * 1.24 : 1.24,
            });
            const gfx = new WebGLRecordingGfx();
            const c2d = new Canvas2DRecordingGfx();
            drawTurretMuzzleFlash(gfx, opts);
            drawTurretMuzzleFlash(c2d, opts);

            const expectedColor = inRedline ? 0xe87a38 : 0xd99226;
            const expectedAlpha = 0.35 * progress;
            expect(gfx.fillCalls).toHaveLength(1);
            expect(gfx.fillCalls[0]!.color).toBe(expectedColor);
            expect(gfx.fillCalls[0]!.alpha).toBeCloseTo(expectedAlpha, 6);
            expect(gfx.triangles.length).toBeGreaterThanOrEqual(2);

            expect(c2d.fillCalls).toHaveLength(1);
            expect(c2d.fillCalls[0]!.color).toBe(expectedColor);
            expect(c2d.fillCalls[0]!.alpha).toBeCloseTo(expectedAlpha, 6);
            expect(c2d.polys.length).toBeGreaterThanOrEqual(1);

            // Raster-grid pixel-coverage audit across entire triangle bounding box (WebGL & Canvas2D!)
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const t of gfx.triangles) {
              minX = Math.min(minX, t.x0, t.x1, t.x2);
              maxX = Math.max(maxX, t.x0, t.x1, t.x2);
              minY = Math.min(minY, t.y0, t.y1, t.y2);
              maxY = Math.max(maxY, t.y0, t.y1, t.y2);
            }

            let maxWebglOverlap = 0;
            let maxC2dOverlap = 0;
            let coveredPixels = 0;
            let c2dCoveredPixels = 0;
            const stride = progress >= 1 ? 0.75 : 1.25;
            for (let py = minY + 0.25; py <= maxY; py += stride) {
              for (let px = minX + 0.25; px <= maxX; px += stride) {
                let wHits = 0;
                for (const t of gfx.triangles) {
                  if (pointStrictlyInTriangle(px, py, t)) {
                    wHits += 1;
                  }
                }
                if (wHits > 0) coveredPixels += 1;
                if (wHits > maxWebglOverlap) maxWebglOverlap = wHits;

                let cHits = 0;
                for (const poly of c2d.polys) {
                  if (pointStrictlyInPoly(px, py, poly.points)) {
                    cHits += 1;
                  }
                }
                if (cHits > 0) c2dCoveredPixels += 1;
                if (cHits > maxC2dOverlap) maxC2dOverlap = cHits;
              }
            }

            expect(coveredPixels, `${delivery} p=${progress} redline=${inRedline} throttled has visible area`).toBeGreaterThan(2);
            expect(c2dCoveredPixels, `${delivery} p=${progress} redline=${inRedline} Canvas2D throttled has visible area`).toBeGreaterThan(2);
            expect(
              maxWebglOverlap,
              `WebGL ${delivery} p=${progress} redline=${inRedline} flash=${flashVisible}: ZERO self-overlap in !bright mode`,
            ).toBe(1);
            expect(
              maxC2dOverlap,
              `Canvas2D ${delivery} p=${progress} redline=${inRedline} flash=${flashVisible}: ZERO polygon self-overlap in !bright mode`,
            ).toBe(1);

            if (progress === 1.0) {
              // Composited ΔL < 0.085 at EVERY pixel (1 layer @ 0.35 alpha) over all dark & highway surfaces
              const allSurfaces = [
                ...DARK_SURFACES,
                { name: '#685434-centerline', hex: 0x685434 },
                { name: '#bc8025-hazard', hex: 0xbc8025 },
                { name: '#416674-2x-bulwark', hex: 0x416674 },
              ];
              for (const surf of allSurfaces) {
                const m = compositeMetrics(expectedColor, 0.35, surf.hex);
                expect(
                  m.deltaLum,
                  `${delivery} redline=${inRedline} vs ${surf.name} ΔL=${m.deltaLum.toFixed(4)} < 0.085`,
                ).toBeLessThan(0.085);
              }
            }
          }
        }
      }
    }
  });

  it('maintains WebGL vs Canvas2D fallback parity (0 strokePath, matching colors/alphas & bounding boxes) across all 6 deliveries', () => {
    for (const delivery of TURRET_DELIVERIES) {
      for (const flashVisible of [true, false]) {
        const opts = makeOpts({
          x: MX,
          y: MY,
          angle: -Math.PI * 0.35, // rotated non-cardinal angle
          delivery,
          flashVisible,
          flashIntensity: flashVisible ? 0.75 : 0,
          progress: 0.8,
          scale: 1.15,
          inRedline: delivery === 'pierce_slug' || delivery === 'returning_blade',
        });

        const webgl = new WebGLRecordingGfx();
        const c2d = new Canvas2DRecordingGfx();
        drawTurretMuzzleFlash(webgl, opts);
        drawTurretMuzzleFlash(c2d, opts);

        expect(webgl.strokePathCalls).toBe(0);
        expect(c2d.strokePathCalls).toBe(0);
        expect(webgl.fillCalls).toEqual(c2d.fillCalls);
        expect(c2d.polys.length).toBeGreaterThan(0);

        // Compare outer silhouette local bounding boxes between WebGL and Canvas2D
        const outerColor = webgl.fillCalls[0]!.color;
        const wMetrics = measureLocalGeometry(
          webgl.triangles.filter((t) => t.color === outerColor),
          opts.x,
          opts.y,
          opts.angle,
        );
        const cBounds = measureCanvas2DBounds(
          c2d.polys.filter((p) => p.color === outerColor),
          opts.x,
          opts.y,
          opts.angle,
        );

        expect(cBounds.minAxial).toBeCloseTo(wMetrics.minAxial, 3);
        expect(cBounds.maxAxial).toBeCloseTo(wMetrics.maxAxial, 3);
        expect(cBounds.minLat).toBeCloseTo(wMetrics.minLat, 3);
        expect(cBounds.maxLat).toBeCloseTo(wMetrics.maxLat, 3);

        // Zero NaN vertices anywhere on either backend
        for (const t of webgl.triangles) {
          expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
          expect(Number.isFinite(t.x1) && Number.isFinite(t.y1)).toBe(true);
          expect(Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
        }
        for (const poly of c2d.polys) {
          for (const pt of poly.points) {
            expect(Number.isFinite(pt.x) && Number.isFinite(pt.y)).toBe(true);
          }
        }
      }
    }
  });

  it('guards cleanly against non-finite inputs, progress <= 0, and scale <= 0 (0 draws, 0 NaN)', () => {
    const invalidCases: ReadonlyArray<Partial<TurretMuzzleFlashOptions>> = [
      { x: NaN },
      { x: Infinity },
      { y: -Infinity },
      { angle: NaN },
      { progress: NaN },
      { progress: 0 },
      { progress: -0.2 },
      { scale: NaN },
      { scale: 0 },
      { scale: -1.5 },
      { flashIntensity: NaN },
      { flashIntensity: Infinity },
    ];

    for (const bad of invalidCases) {
      const webgl = new WebGLRecordingGfx();
      const c2d = new Canvas2DRecordingGfx();
      drawTurretMuzzleFlash(webgl, makeOpts(bad));
      drawTurretMuzzleFlash(c2d, makeOpts(bad));
      expect(webgl.fillCalls).toHaveLength(0);
      expect(webgl.triangles).toHaveLength(0);
      expect(c2d.fillCalls).toHaveLength(0);
      expect(c2d.polys).toHaveLength(0);
    }

    // Scratch helper initializes finite defaults cleanly
    const scratch = createTurretMuzzleFlashScratch();
    expect(Number.isFinite(scratch.x)).toBe(true);
    expect(Number.isFinite(scratch.y)).toBe(true);
    expect(Number.isFinite(scratch.angle)).toBe(true);
    expect(scratch.delivery).toBe('rapid_stream');

    // R1 P1-1: Non-finite flashIntensity MUST NOT suppress Flash-OFF (flashVisible=false) or throttled (!bright) steady ember silhouettes!
    for (const steadyCase of [
      { label: 'Flash-OFF + NaN', flashVisible: false, bright: true, flashIntensity: Number.NaN },
      { label: 'Throttled + Infinity', flashVisible: true, bright: false, flashIntensity: Number.POSITIVE_INFINITY },
    ]) {
      const wgSteady = new WebGLRecordingGfx();
      const c2dSteady = new Canvas2DRecordingGfx();
      drawTurretMuzzleFlash(wgSteady, makeOpts(steadyCase));
      drawTurretMuzzleFlash(c2dSteady, makeOpts(steadyCase));
      expect(wgSteady.triangles.length, `R1 P1-1 WebGL ${steadyCase.label} renders ember silhouette`).toBeGreaterThanOrEqual(2);
      expect(c2dSteady.polys.length, `R1 P1-1 Canvas2D ${steadyCase.label} renders ember silhouette`).toBeGreaterThanOrEqual(1);
      expect(wgSteady.fillCalls[0]!.color).toBe(0xd99226);
    }

    // R1 P1-3: Unknown delivery falls back safely to rapid_stream, and progress > 1 clamps identically to progress = 1
    const wgUnknown = new WebGLRecordingGfx();
    const wgRapid = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgUnknown, makeOpts({ delivery: 'unknown_future_delivery' as TurretDelivery }));
    drawTurretMuzzleFlash(wgRapid, makeOpts({ delivery: 'rapid_stream' }));
    expect(wgUnknown.triangles).toEqual(wgRapid.triangles);

    const wgOver1 = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgOver1, makeOpts({ delivery: 'rapid_stream', progress: 2.5 }));
    expect(wgOver1.triangles).toEqual(wgRapid.triangles);

    // R1 P2-4: Optional clipBounds strictly clips WebGL & Canvas2D muzzle vertices inside bounds (even at extreme off-center origins!)
    const projClip = { minX: 50, maxX: 490, minY: 74, maxY: 906 };
    const extremeClipCases = [
      { label: 'bottom HUD edge pierce_slug', x: 270, y: 880, angle: -0.16, delivery: 'pierce_slug' as TurretDelivery },
      { label: 'right wall escalating_lance', x: 470, y: 860, angle: -0.16, delivery: 'escalating_lance' as TurretDelivery },
      { label: 'left wall delayed_mortar', x: 58, y: 860, angle: -Math.PI + 0.16, delivery: 'delayed_mortar' as TurretDelivery },
      { label: 'bottom-right returning_blade', x: 478, y: 890, angle: -0.2, delivery: 'returning_blade' as TurretDelivery },
    ];
    for (const c of extremeClipCases) {
      const wgClip = new WebGLRecordingGfx();
      const c2dClip = new Canvas2DRecordingGfx();
      const clipOpts = makeOpts({
        x: c.x,
        y: c.y,
        angle: c.angle,
        delivery: c.delivery,
        inRedline: true,
        scale: 1.32 * 1.24,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        clipBounds: projClip,
      });
      drawTurretMuzzleFlash(wgClip, clipOpts);
      drawTurretMuzzleFlash(c2dClip, clipOpts);
      expect(wgClip.triangles.length, `R1 P2-4 WebGL ${c.label} non-empty clipped`).toBeGreaterThan(0);
      expect(c2dClip.polys.length, `R1 P2-4 Canvas2D ${c.label} non-empty clipped`).toBeGreaterThan(0);
      for (const t of wgClip.triangles) {
        for (const vx of [t.x0, t.x1, t.x2]) {
          expect(vx, `R1 P2-4 WebGL ${c.label} x>=minX`).toBeGreaterThanOrEqual(projClip.minX - 1e-4);
          expect(vx, `R1 P2-4 WebGL ${c.label} x<=maxX`).toBeLessThanOrEqual(projClip.maxX + 1e-4);
        }
        for (const vy of [t.y0, t.y1, t.y2]) {
          expect(vy, `R1 P2-4 WebGL ${c.label} y>=minY`).toBeGreaterThanOrEqual(projClip.minY - 1e-4);
          expect(vy, `R1 P2-4 WebGL ${c.label} y<=maxY`).toBeLessThanOrEqual(projClip.maxY + 1e-4);
        }
      }
      for (const poly of c2dClip.polys) {
        for (const pt of poly.points) {
          expect(pt.x, `R1 P2-4 C2D ${c.label} x>=minX`).toBeGreaterThanOrEqual(projClip.minX - 1e-4);
          expect(pt.x, `R1 P2-4 C2D ${c.label} x<=maxX`).toBeLessThanOrEqual(projClip.maxX + 1e-4);
          expect(pt.y, `R1 P2-4 C2D ${c.label} y>=minY`).toBeGreaterThanOrEqual(projClip.minY - 1e-4);
          expect(pt.y, `R1 P2-4 C2D ${c.label} y<=maxY`).toBeLessThanOrEqual(projClip.maxY + 1e-4);
        }
      }
    }

    // [Audit P3] Off-clipBounds muzzle flash emits 0 orphan fillStyle calls & 0 geometry (WebGL & Canvas2D)
    const offWg = new WebGLRecordingGfx();
    const offC2d = new Canvas2DRecordingGfx();
    const offOpts = makeOpts({
      x: -400,
      y: -400,
      angle: -Math.PI / 2,
      delivery: 'rapid_stream',
      inRedline: true,
      scale: 1,
      flashVisible: true,
      flashIntensity: 1,
      bright: true,
      clipBounds: projClip,
    });
    drawTurretMuzzleFlash(offWg, offOpts);
    drawTurretMuzzleFlash(offC2d, offOpts);
    expect(offWg.fillCalls, 'P3: completely off-clip WebGL muzzle emits 0 orphan fillStyle calls').toHaveLength(0);
    expect(offWg.triangles).toHaveLength(0);
    expect(offC2d.fillCalls, 'P3: completely off-clip Canvas2D muzzle emits 0 orphan fillStyle calls').toHaveLength(0);
    expect(offC2d.polys).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Live AshtideScene.drawTurret() Plan-A 2-Pass 6-Turret Bespoke Muzzle Flash
// ---------------------------------------------------------------------------
import { AshtideScene } from '../src/game/AshtideScene.ts';

interface LiveMuzzleSceneProbe {
  events: { emit(ev: string): void };
  create(): void;
  startNewRun(seed?: number): void;
  getMetaStore(): {
    resetForTesting(state: Record<string, unknown>): void;
  };
  sim: SimState;
  accessibility: AccessibilitySettings;
  armoryOpen: boolean;
  prefersReducedMotion: boolean;
  breachFlashMs: number;
  aegisDischargeFlashMs: number;
  muzzleFlash: {
    x: number;
    y: number;
    angle: number;
    remainingMs: number;
    totalMs: number;
    inRedline: boolean;
    bright: boolean;
  };
  worldGfx: {
    clear(): void;
    strokePathCalls: number;
    triangles: Array<{
      order: number;
      color: number;
      alpha: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }>;
  };
  fxGfx: {
    clear(): void;
    strokePathCalls: number;
    fillPathCalls: number;
    triangles: Array<{
      order: number;
      color: number;
      alpha: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }>;
    fillCalls: Array<{ color: number; alpha: number }>;
  };
  drawTurret(
    g: unknown,
    fx: unknown,
    aimAngle: number,
    recoilOffset: number,
    renderAlpha?: number,
    allowLocalJitter?: boolean,
  ): void;
}

describe('P2-6 Live AshtideScene.drawTurret() Plan-A 2-Pass 6-Turret Bespoke Muzzle Flash Integration', () => {
  const scenes: LiveMuzzleSceneProbe[] = [];
  afterEach(() => {
    while (scenes.length > 0) {
      const sc = scenes.pop()!;
      try {
        sc.events.emit('shutdown');
      } catch {
        // ignore cleanup noise
      }
    }
  });

  function mountScene(): LiveMuzzleSceneProbe {
    const s = new AshtideScene() as unknown as LiveMuzzleSceneProbe;
    s.getMetaStore().resetForTesting({
      ash: 20,
      totalAshEarned: 20,
      onboarding: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    s.create();
    s.startNewRun(26001);
    s.sim.phase = 'combat';
    s.sim.ashers.length = 0;
    s.sim.projectiles.length = 0;
    s.sim.turret.heat = 0;
    s.sim.turret.overheated = false;
    s.sim.turret.inRedlineZone = false;
    s.armoryOpen = false;
    s.prefersReducedMotion = false;
    s.breachFlashMs = 0;
    s.aegisDischargeFlashMs = 0;
    scenes.push(s);
    return s;
  }

  it('renders 6 distinct bespoke turret muzzle silhouettes in live drawTurret() with strict Plan-A 2-Pass backing<fg, >=6 core tris, 0 WebGL strokePath, and unbacked <=0.14 throttled cap', () => {
    const s = mountScene();
    s.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 };

    const signatures = new Map<
      TurretDelivery,
      {
        backCount: number;
        outerCount: number;
        coreCount: number;
        spanX: number;
        spanY: number;
        asymmetry: number;
      }
    >();

    for (const delivery of TURRET_DELIVERIES) {
      (s.sim.turret.spec as { delivery: TurretDelivery }).delivery = delivery;
      s.muzzleFlash = {
        x: TURRET_X,
        y: s.sim.turret.y - 34,
        angle: -Math.PI / 2,
        remainingMs: 52,
        totalMs: 52,
        inRedline: false,
        bright: true,
      };
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);

      expect(s.worldGfx.strokePathCalls, `${delivery} WebGL worldGfx 0 strokePath`).toBe(0);
      expect(s.fxGfx.strokePathCalls, `${delivery} WebGL fxGfx 0 strokePath`).toBe(0);
      expect(s.fxGfx.fillPathCalls, `${delivery} WebGL fxGfx 0 fillPath`).toBe(0);

      const backTris = s.fxGfx.triangles.filter((t) => t.color === 0x0d1015);
      const outerTris = s.fxGfx.triangles.filter((t) => t.color === 0xf59e0b);
      const coreTris = s.fxGfx.triangles.filter((t) => t.color === 0xffffff);

      expect(backTris.length, `${delivery} emits Pass-1 dark backing tris`).toBeGreaterThanOrEqual(2);
      expect(outerTris.length, `${delivery} emits Pass-2 outer tris`).toBeGreaterThanOrEqual(2);
      expect(coreTris.length, `${delivery} emits >= 6 bright core tris for audit-r101`).toBeGreaterThanOrEqual(6);
      expect(
        Math.max(...backTris.map((t) => t.order)),
        `${delivery} ALL Pass-1 dark backings precede ALL Pass-2 outer tris`,
      ).toBeLessThan(Math.min(...outerTris.map((t) => t.order)));
      expect(
        Math.max(...outerTris.map((t) => t.order)),
        `${delivery} ALL outer tris precede ALL bright core tris`,
      ).toBeLessThan(Math.min(...coreTris.map((t) => t.order)));

      // Exact audit-r83 color/alpha contract at Flash=100%
      expect(backTris[0]!.alpha).toBeCloseTo(0.9, 5);
      expect(outerTris[0]!.alpha).toBeCloseTo(0.96, 5);
      expect(coreTris[0]!.alpha).toBeCloseTo(0.96, 5);

      const xs = outerTris.flatMap((t) => [t.x0, t.x1, t.x2]);
      const ys = outerTris.flatMap((t) => [t.y0, t.y1, t.y2]);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const leftReach = TURRET_X - minX;
      const rightReach = maxX - TURRET_X;
      signatures.set(delivery, {
        backCount: backTris.length,
        outerCount: outerTris.length,
        coreCount: coreTris.length,
        spanX: maxX - minX,
        spanY: maxY - minY,
        asymmetry: Math.abs(rightReach - leftReach),
      });

      // Cadence-throttled (!bright) mode: 0 dark backing, 0 white core, outer alpha strictly <= 0.14
      s.muzzleFlash.bright = false;
      s.worldGfx.clear();
      s.fxGfx.clear();
      s.drawTurret(s.worldGfx, s.fxGfx, -Math.PI / 2, 0, 1, false);
      expect(s.fxGfx.triangles.filter((t) => t.color === 0x0d1015), `${delivery} !bright has 0 dark backing`).toHaveLength(0);
      expect(s.fxGfx.triangles.filter((t) => t.color === 0xffffff), `${delivery} !bright has 0 white core`).toHaveLength(0);
      const throttledOuter = s.fxGfx.triangles.filter((t) => t.color === 0xd99226);
      expect(throttledOuter.length, `${delivery} !bright renders bespoke outer silhouette`).toBeGreaterThanOrEqual(2);
      expect(throttledOuter[0]!.alpha).toBeCloseTo(0.14, 5);
    }

    // Geometric uniqueness proof across all 6 canonical turret deliveries in live AshtideScene:
    const rapid = signatures.get('rapid_stream')!;
    const pierce = signatures.get('pierce_slug')!;
    const scatter = signatures.get('breach_scatter')!;
    const lance = signatures.get('escalating_lance')!;
    const mortar = signatures.get('delayed_mortar')!;
    const blade = signatures.get('returning_blade')!;

    expect(lance.spanY, 'escalating_lance railgun spear is > 1.8x taller than rapid_stream').toBeGreaterThan(rapid.spanY * 1.8);
    expect(pierce.spanX, 'pierce_slug twin-baffle side ports are > 2.2x wider than rapid_stream').toBeGreaterThan(rapid.spanX * 2.2);
    expect(scatter.outerCount, 'breach_scatter 3-petal bloom emits 6 outer tris vs rapid_stream 2').toBe(6);
    expect(mortar.outerCount, 'delayed_mortar cupped crown + outer halo emits multi-segment arc strips').toBeGreaterThanOrEqual(16);
    expect(blade.asymmetry, 'returning_blade rotary launch crescent is distinctly asymmetric').toBeGreaterThan(2.5);
    expect(rapid.outerCount, 'rapid_stream stays compact 2-tri needle diamond').toBe(2);
  });

  it('[R1 Audit P1-1, P1-2, P1-3, P2-5, P2-6] enforces 100% Pass-1 dark backing enclosure of bright cores, fail-closed/clamped overrides, small-scale bit-identity, and unclipped small-scale !bright AABB', () => {
    // Point-in-triangle union helper for exact Pass-1 backing coverage of foreground & core vertices
    const pointInTri = (
      px: number,
      py: number,
      t: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number },
    ): boolean => {
      const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
      const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
      const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
      const hasNeg = d1 < -1e-4 || d2 < -1e-4 || d3 < -1e-4;
      const hasPos = d1 > 1e-4 || d2 > 1e-4 || d3 > 1e-4;
      return !(hasNeg && hasPos);
    };

    // P1-1: Across ALL 6 deliveries × scales [1.0, 1.64] × flashIntensity [0.01, 0.5, 1.0],
    // EVERY bright core vertex AND centroid MUST lie strictly inside the Pass-1 dark backing union!
    for (const delivery of TURRET_DELIVERIES) {
      for (const scale of [1.0, 1.64]) {
        for (const fi of [0.01, 0.5, 1.0]) {
          const wgBack = new WebGLRecordingGfx();
          const wgFg = new WebGLRecordingGfx();
          const base = makeOpts({
            delivery,
            x: 270,
            y: 800,
            angle: -Math.PI / 2,
            progress: 1,
            scale,
            inRedline: scale > 1.2,
            flashVisible: true,
            flashIntensity: fi,
            bright: true,
            smoothMorph: true,
          });
          drawTurretMuzzleFlash(wgBack, {
            ...base,
            passMode: 'backing',
            backingPadPx: 2,
            backingColor: 0x0d1015,
            backingAlpha: 0.9,
          });
          drawTurretMuzzleFlash(wgFg, {
            ...base,
            passMode: 'foreground',
            coreAlphaOverride: 0.96 * fi,
          });
          const coreHex = scale > 1.2 ? 0xfde047 : 0xffffff;
          const coreTris = wgFg.triangles.filter((t) => t.color === coreHex);
          expect(coreTris.length, `${delivery} s=${scale} fi=${fi} emits core`).toBeGreaterThanOrEqual(6);
          for (const ct of coreTris) {
            const pts: Array<[number, number]> = [
              [ct.x0, ct.y0],
              [ct.x1, ct.y1],
              [ct.x2, ct.y2],
              [(ct.x0 + ct.x1 + ct.x2) / 3, (ct.y0 + ct.y1 + ct.y2) / 3],
            ];
            for (const [px, py] of pts) {
              const covered = wgBack.triangles.some((bt) => pointInTri(px, py, bt));
              expect(
                covered,
                `P1-1: ${delivery} s=${scale} fi=${fi} core pt (${px.toFixed(2)},${py.toFixed(2)}) must be covered by Pass-1 backing`,
              ).toBe(true);
            }
          }
        }
      }
    }

    // P1-2: Non-finite / zero overrides fail CLOSED (never fall back to bright default), and finite > 1 clamps to 1.0
    const wgNanCore = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgNanCore, {
      ...makeOpts({ delivery: 'rapid_stream', flashVisible: true, flashIntensity: 1, bright: true }),
      passMode: 'foreground',
      coreAlphaOverride: Number.NaN,
    });
    expect(wgNanCore.triangles.filter((t) => t.color === 0xffffff), 'P1-2: coreAlphaOverride=NaN fails closed').toHaveLength(0);

    const wgNanBack = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgNanBack, {
      ...makeOpts({ delivery: 'rapid_stream', flashVisible: true, flashIntensity: 1, bright: true }),
      passMode: 'backing',
      backingAlpha: Number.NaN,
    });
    expect(wgNanBack.triangles, 'P1-2: backingAlpha=NaN fails closed').toHaveLength(0);

    const wgZeroOuterOnly = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgZeroOuterOnly, {
      ...makeOpts({ delivery: 'rapid_stream', flashVisible: true, flashIntensity: 1, bright: true }),
      passMode: 'foreground',
      outerAlphaOverride: 0,
    });
    expect(wgZeroOuterOnly.triangles, 'P1-2: outerAlphaOverride=0 without outerColorOverride fails closed').toHaveLength(0);

    // [R3 Audit Part B #4 (P2)]: passMode:'backing' on breach_scatter & delayed_mortar MUST NOT emit orphan core backing disk when coreAlphaOverride is 0 or NaN
    for (const delivery of ['breach_scatter', 'delayed_mortar'] as const) {
      const wgBackNormal = new WebGLRecordingGfx();
      const wgBackZeroCore = new WebGLRecordingGfx();
      const wgBackNanCore = new WebGLRecordingGfx();
      const base = makeOpts({
        delivery,
        x: 270,
        y: 800,
        angle: -Math.PI / 2,
        progress: 1,
        scale: 1,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        smoothMorph: true,
      });
      drawTurretMuzzleFlash(wgBackNormal, {
        ...base,
        passMode: 'backing',
        backingPadPx: 2,
        backingColor: 0x0d1015,
        backingAlpha: 0.9,
      });
      drawTurretMuzzleFlash(wgBackZeroCore, {
        ...base,
        passMode: 'backing',
        backingPadPx: 2,
        backingColor: 0x0d1015,
        backingAlpha: 0.9,
        coreAlphaOverride: 0,
      });
      drawTurretMuzzleFlash(wgBackNanCore, {
        ...base,
        passMode: 'backing',
        backingPadPx: 2,
        backingColor: 0x0d1015,
        backingAlpha: 0.9,
        coreAlphaOverride: Number.NaN,
      });
      expect(
        wgBackZeroCore.triangles.length,
        `R3-B#4 ${delivery}: coreAlphaOverride=0 omits 8-tri core backing disk`,
      ).toBe(wgBackNormal.triangles.length - 8);
      expect(
        wgBackNanCore.triangles.length,
        `R3-B#4 ${delivery}: coreAlphaOverride=NaN fails closed and omits 8-tri core backing disk`,
      ).toBe(wgBackNormal.triangles.length - 8);
    }

    // [R3 Audit Part B #5.1 (P3)]: Pass-1 dark-backing enclosure ALSO holds for outerTris across all 6 deliveries at low progress (0.1) & Flash-OFF
    for (const delivery of TURRET_DELIVERIES) {
      for (const flashVisible of [false, true]) {
        const wgBack = new WebGLRecordingGfx();
        const wgFg = new WebGLRecordingGfx();
        const base = makeOpts({
          delivery,
          x: 270,
          y: 800,
          angle: -Math.PI / 2,
          progress: 0.1,
          scale: 1.0,
          inRedline: false,
          flashVisible,
          flashIntensity: flashVisible ? 1 : 0,
          bright: true,
          smoothMorph: true,
        });
        drawTurretMuzzleFlash(wgBack, {
          ...base,
          passMode: 'backing',
          backingPadPx: 2,
          backingColor: 0x0d1015,
          backingAlpha: 0.9,
        });
        drawTurretMuzzleFlash(wgFg, {
          ...base,
          passMode: 'foreground',
        });
        expect(wgFg.triangles.length, `R3-B#5.1 ${delivery} flash=${flashVisible} emits fg tris`).toBeGreaterThan(0);
        for (const ft of wgFg.triangles) {
          const cx = (ft.x0 + ft.x1 + ft.x2) / 3;
          const cy = (ft.y0 + ft.y1 + ft.y2) / 3;
          const covered = wgBack.triangles.some((bt) => pointInTri(cx, cy, bt));
          expect(
            covered,
            `R3-B#5.1 ${delivery} flash=${flashVisible} progress=0.1 fg centroid (${cx.toFixed(2)},${cy.toFixed(2)}) must be enclosed by Pass-1 backing`,
          ).toBe(true);
        }
      }
    }

    const wgOver1 = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgOver1, {
      ...makeOpts({ delivery: 'rapid_stream', flashVisible: true, flashIntensity: 1, bright: true }),
      passMode: 'foreground',
      outerAlphaOverride: 2.5,
      coreAlphaOverride: 1.8,
    });
    for (const c of wgOver1.fillCalls) {
      expect(c.alpha, 'P1-2: override alpha > 1 clamped to <= 1').toBeLessThanOrEqual(1);
    }

    // P1-3: Small-scale pierce_slug (scale=0.05, progress=0.1) preserves un-inverted side-port quads & arc backing never exceeds fg rIn
    const wgTinyPierce = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgTinyPierce, makeOpts({ delivery: 'pierce_slug', scale: 0.05, progress: 0.1, flashVisible: false, flashIntensity: 0 }));
    for (const t of wgTinyPierce.triangles) {
      const area2 = Math.abs((t.x1 - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (t.y1 - t.y0));
      expect(Number.isFinite(area2), 'P1-3 tiny pierce_slug finite area').toBe(true);
    }
    // Check that side-port inner lateral x is strictly closer to mx=270 than outer lateral x (not inverted > portEndLat!)
    const sidePortTris = wgTinyPierce.triangles.slice(2);
    expect(sidePortTris.length).toBe(4);
    const maxLat = Math.max(...sidePortTris.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]));
    expect(maxLat, 'P1-3: tiny pierce_slug side-port stays <= portEndLat (no 0.5px inversion)').toBeLessThan(0.35);

    const wgTinyMortarBack = new WebGLRecordingGfx();
    const wgTinyMortarFg = new WebGLRecordingGfx();
    const tinyMortarBase = makeOpts({ delivery: 'delayed_mortar', scale: 0.2, progress: 0.05, flashVisible: false, flashIntensity: 0 });
    drawTurretMuzzleFlash(wgTinyMortarBack, { ...tinyMortarBase, passMode: 'backing', backingPadPx: 2 });
    drawTurretMuzzleFlash(wgTinyMortarFg, { ...tinyMortarBase, passMode: 'foreground' });
    for (const ft of wgTinyMortarFg.triangles) {
      for (const [px, py] of [[ft.x0, ft.y0], [ft.x1, ft.y1], [ft.x2, ft.y2]] as const) {
        expect(
          wgTinyMortarBack.triangles.some((bt) => pointInTri(px, py, bt)),
          `P1-3: tiny delayed_mortar fg vertex (${px.toFixed(3)},${py.toFixed(3)}) covered by backing`,
        ).toBe(true);
      }
    }

    // P2-5: Small-scale !bright rapid_stream with smoothMorph & clipBounds covering mx,my-5 is NOT falsely culled by unscaled +5px offset
    const wgSmallClip = new WebGLRecordingGfx();
    drawTurretMuzzleFlash(wgSmallClip, {
      ...makeOpts({
        delivery: 'rapid_stream',
        x: 270,
        y: 800,
        angle: -Math.PI / 2,
        scale: 0.2,
        progress: 0.01,
        bright: false,
        flashVisible: false,
        flashIntensity: 0,
        clipBounds: { minX: 250, maxX: 290, minY: 790, maxY: 796.5 },
      }),
      smoothMorph: true,
      passMode: 'foreground',
      outerColorOverride: 0xd99226,
      outerAlphaOverride: 0.14,
    });
    expect(wgSmallClip.triangles.length, 'P2-5: small-scale !bright rapid_stream inside clipBounds is not falsely culled').toBeGreaterThan(0);

    // P2-6: explicit backingPadPx: 0 preserves 0 pad (matches foreground bbox) & scratch initializes all optional keys monomorphically
    const wgPad0 = new WebGLRecordingGfx();
    const wgFgRef = new WebGLRecordingGfx();
    const pad0Base = makeOpts({ delivery: 'rapid_stream', progress: 1, scale: 1, flashVisible: false, flashIntensity: 0 });
    drawTurretMuzzleFlash(wgPad0, { ...pad0Base, passMode: 'backing', backingPadPx: 0 });
    drawTurretMuzzleFlash(wgFgRef, { ...pad0Base, passMode: 'foreground' });
    expect(
      wgPad0.triangles.map((t) => [t.x0, t.y0, t.x1, t.y1, t.x2, t.y2]),
      'P2-6: backingPadPx: 0 matches foreground coordinates exactly (not coerced to 2)',
    ).toEqual(wgFgRef.triangles.map((t) => [t.x0, t.y0, t.x1, t.y1, t.x2, t.y2]));

    const scratch = createTurretMuzzleFlashScratch();
    for (const key of [
      'passMode',
      'backingPadPx',
      'backingColor',
      'backingAlpha',
      'outerColorOverride',
      'outerAlphaOverride',
      'coreAlphaOverride',
      'smoothMorph',
    ]) {
      expect(Object.prototype.hasOwnProperty.call(scratch, key), `P2-6 scratch has monomorphic key ${key}`).toBe(true);
    }

    // [Deep Audit #2 (P2)]: Tight clipBounds off-clip MUST emit 0 orphan fillStyle calls (WebGL + Canvas2D),
    // and grazing clipBounds where foreground clips 100% out MUST emit 0 orphan #0d1015 backing triangles (all 6 deliveries)
    const tightClip = { minX: 50, maxX: 490, minY: 74, maxY: 820 };
    for (const delivery of TURRET_DELIVERIES) {
      // Case A: clearly outside clipBounds (y=845 aiming +Y downward so rear extent is still > 820) — within loose maxReach (~76px)
      const offBase = makeOpts({
        delivery,
        x: 270,
        y: 845,
        angle: Math.PI / 2,
        progress: 1,
        scale: 1,
        inRedline: false,
        flashVisible: true,
        flashIntensity: 1,
        bright: true,
        clipBounds: tightClip,
      });
      const wgOffFg = new WebGLRecordingGfx();
      const wgOffBack = new WebGLRecordingGfx();
      const c2dOffFg = new Canvas2DRecordingGfx();
      drawTurretMuzzleFlash(wgOffFg, { ...offBase, passMode: 'foreground' });
      drawTurretMuzzleFlash(wgOffBack, { ...offBase, passMode: 'backing', backingPadPx: 2 });
      drawTurretMuzzleFlash(c2dOffFg, { ...offBase, passMode: 'foreground' });
      expect(wgOffFg.triangles.length, `Deep-Audit P2 ${delivery} off-clip WebGL fg tris=0`).toBe(0);
      expect(wgOffFg.fillCalls.length, `Deep-Audit P2 ${delivery} off-clip WebGL fg 0 orphan fillStyle`).toBe(0);
      expect(wgOffBack.triangles.length, `Deep-Audit P2 ${delivery} off-clip WebGL backing tris=0`).toBe(0);
      expect(wgOffBack.fillCalls.length, `Deep-Audit P2 ${delivery} off-clip WebGL backing 0 orphan fillStyle`).toBe(0);
      expect(c2dOffFg.polys.length, `Deep-Audit P2 ${delivery} off-clip Canvas2D fg polys=0`).toBe(0);
      expect(c2dOffFg.fillCalls.length, `Deep-Audit P2 ${delivery} off-clip Canvas2D fg 0 orphan fillStyle`).toBe(0);
    }

    // Case B: exact grazing-clip repro (rapid_stream y=824 aiming +Y -> fg minY=820.8 > 820, padded backing minY=818.8 < 820)
    // plus grazing sweep across all 6 deliveries where foreground emits 0 tris -> backing MUST emit 0 tris & 0 fillStyle
    for (const delivery of TURRET_DELIVERIES) {
      let foundGrazingSpot = false;
      for (let y = 820.5; y <= 832; y += 0.5) {
        const gBase = makeOpts({
          delivery,
          x: 270,
          y,
          angle: Math.PI / 2,
          progress: 1,
          scale: 1,
          inRedline: false,
          flashVisible: true,
          flashIntensity: 1,
          bright: true,
          clipBounds: tightClip,
        });
        const wgFg = new WebGLRecordingGfx();
        drawTurretMuzzleFlash(wgFg, { ...gBase, passMode: 'foreground' });
        if (wgFg.triangles.length === 0) {
          foundGrazingSpot = true;
          const wgBack = new WebGLRecordingGfx();
          const c2dBack = new Canvas2DRecordingGfx();
          drawTurretMuzzleFlash(wgBack, { ...gBase, passMode: 'backing', backingPadPx: 2 });
          drawTurretMuzzleFlash(c2dBack, { ...gBase, passMode: 'backing', backingPadPx: 2 });
          expect(
            wgBack.triangles.length,
            `Deep-Audit P2 ${delivery} grazing y=${y}: fg=0 tris => WebGL backing MUST emit 0 orphan tris`,
          ).toBe(0);
          expect(
            wgBack.fillCalls.length,
            `Deep-Audit P2 ${delivery} grazing y=${y}: fg=0 tris => WebGL backing MUST emit 0 orphan fillStyle`,
          ).toBe(0);
          expect(
            c2dBack.polys.length,
            `Deep-Audit P2 ${delivery} grazing y=${y}: fg=0 tris => Canvas2D backing MUST emit 0 orphan polys`,
          ).toBe(0);
          expect(
            c2dBack.fillCalls.length,
            `Deep-Audit P2 ${delivery} grazing y=${y}: fg=0 tris => Canvas2D backing MUST emit 0 orphan fillStyle`,
          ).toBe(0);
          break;
        }
      }
      expect(foundGrazingSpot, `Deep-Audit P2 ${delivery}: located grazing clip boundary`).toBe(true);
    }
  });
});
