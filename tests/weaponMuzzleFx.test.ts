import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TURRET_DELIVERIES, type RecoilTier, type TurretDelivery } from '../src/data/types';
import type { AshlingVisualGraphicsLike } from '../src/render/ashlingVisuals';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import type { GraphicsLike } from '../src/render/turretVisuals';
import {
  WEAPON_MUZZLE_BACKING_HEX,
  WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
  WEAPON_MUZZLE_EMBER_NORMAL_HEX,
  WEAPON_MUZZLE_EMBER_REDLINE_HEX,
  WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
  WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX,
  WEAPON_MUZZLE_THROTTLED_MAX_ALPHA,
  drawWeaponMuzzleFlash,
  resolveWeaponMuzzleFlashIntensity,
  type WeaponMuzzleClipBounds,
  type WeaponMuzzleDrawInput,
  type WeaponMuzzleGraphicsLike,
} from '../src/render/weaponMuzzleFx';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.1 SC 2.3.1 Luminance / Contrast Helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const DARK_SURFACES = [
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const HIGHWAY_BOUNDS: WeaponMuzzleClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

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

function blendFloat(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  const fg = unpackHex(fgHex);
  const bg = unpackHex(bgHex);
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  const fg = unpackHex(fgHex);
  const bg = unpackHex(bgHex);
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedContrastFloat(fgHex: number, alpha: number, bgHex: number): number {
  return contrastRatio(rgbLum(blendFloat(fgHex, alpha, bgHex)), rgbLum(unpackHex(bgHex)));
}

function blendedContrast8Bit(fgHex: number, alpha: number, bgHex: number): number {
  return contrastRatio(rgbLum(blend8Bit(fgHex, alpha, bgHex)), rgbLum(unpackHex(bgHex)));
}

function directDeltaLum(fgHex: number, alpha: number, bgHex: number): number {
  const bgL = rgbLum(unpackHex(bgHex));
  const fgL = rgbLum(blendFloat(fgHex, alpha, bgHex));
  return Math.abs(fgL - bgL);
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL Triangle-Batch vs 2D Path-Fill)
// ---------------------------------------------------------------------------

interface RecordedVertex {
  readonly x: number;
  readonly y: number;
}

interface RecordedShape {
  readonly kind: 'tri' | 'poly';
  readonly color: number;
  readonly alpha: number;
  readonly vertices: readonly RecordedVertex[];
}

class RecordingMuzzleGraphics implements WeaponMuzzleGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public strokePathCalls = 0;
  public fillPathCalls = 0;
  public nonFiniteCalls = 0;
  public fillTriangle?: (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ) => this;

  private curColor = 0xffffff;
  private curAlpha = 1;
  private curPath: RecordedVertex[] = [];

  constructor(mode: 'webgl' | 'path2d') {
    if (mode === 'webgl') {
      this.fillTriangle = (x0, y0, x1, y1, x2, y2) => {
        this.checkFinite(x0, y0, x1, y1, x2, y2);
        this.shapes.push({
          kind: 'tri',
          color: this.curColor,
          alpha: this.curAlpha,
          vertices: [
            { x: x0, y: y0 },
            { x: x1, y: y1 },
            { x: x2, y: y2 },
          ],
        });
        return this;
      };
    }
  }

  private checkFinite(...vals: number[]): void {
    for (let i = 0; i < vals.length; i += 1) {
      if (!Number.isFinite(vals[i])) {
        this.nonFiniteCalls += 1;
      }
    }
  }

  public fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
    this.checkFinite(color, alpha);
    this.curColor = color;
    this.curAlpha = alpha;
    return this;
  }

  public beginPath(): this {
    this.curPath = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.checkFinite(x, y);
    this.curPath.push({ x, y });
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.fillPathCalls += 1;
    this.shapes.push({
      kind: 'poly',
      color: this.curColor,
      alpha: this.curAlpha,
      vertices: this.curPath.slice(),
    });
    return this;
  }

  public strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

// ---------------------------------------------------------------------------
// Geometry Analysis Helpers (Area, Local Frame Projection, SAT Overlap)
// ---------------------------------------------------------------------------

function makeAccessibility(
  flashEnabled: boolean,
  flashIntensity: number,
): AccessibilitySettings {
  return {
    ...DEFAULT_ACCESSIBILITY,
    flashEnabled,
    flashIntensity,
  };
}

function makeInput(overrides: Partial<WeaponMuzzleDrawInput> = {}): WeaponMuzzleDrawInput {
  return {
    x: 270,
    y: 440,
    angle: -Math.PI * 0.5,
    t: 1.0,
    delivery: 'pierce_slug',
    recoilTier: 'medium',
    inRedline: false,
    bright: true,
    shotSeq: 0,
    ...overrides,
  };
}

function polygonArea(vertices: readonly RecordedVertex[]): number {
  let sum = 0;
  const n = vertices.length;
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % n]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function totalArea(shapes: readonly RecordedShape[]): number {
  let sum = 0;
  for (let i = 0; i < shapes.length; i += 1) {
    sum += polygonArea(shapes[i]!.vertices);
  }
  return sum;
}

function polygonsStrictlyOverlap(
  a: readonly RecordedVertex[],
  b: readonly RecordedVertex[],
): boolean {
  const polys = [a, b];
  for (let pIdx = 0; pIdx < polys.length; pIdx += 1) {
    const poly = polys[pIdx]!;
    for (let i = 0; i < poly.length; i += 1) {
      const p1 = poly[i]!;
      const p2 = poly[(i + 1) % poly.length]!;
      const nx = -(p2.y - p1.y);
      const ny = p2.x - p1.x;
      let minA = Number.POSITIVE_INFINITY;
      let maxA = Number.NEGATIVE_INFINITY;
      let minB = Number.POSITIVE_INFINITY;
      let maxB = Number.NEGATIVE_INFINITY;
      for (let k = 0; k < a.length; k += 1) {
        const d = a[k]!.x * nx + a[k]!.y * ny;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (let k = 0; k < b.length; k += 1) {
        const d = b[k]!.x * nx + b[k]!.y * ny;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      if (maxA <= minB + 1e-5 || maxB <= minA + 1e-5) {
        return false;
      }
    }
  }
  return true;
}

interface LocalFootprint {
  readonly minF: number;
  readonly maxF: number;
  readonly minL: number;
  readonly maxL: number;
  readonly length: number;
  readonly width: number;
  readonly aspectRatio: number;
  readonly centroidF: number;
  readonly centroidL: number;
  readonly totalArea: number;
}

function measureLocalFootprint(
  shapes: readonly RecordedShape[],
  originX: number,
  originY: number,
  angle: number,
): LocalFootprint {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  let minF = Number.POSITIVE_INFINITY;
  let maxF = Number.NEGATIVE_INFINITY;
  let minL = Number.POSITIVE_INFINITY;
  let maxL = Number.NEGATIVE_INFINITY;
  let weightedF = 0;
  let weightedL = 0;
  let areaSum = 0;

  for (let i = 0; i < shapes.length; i += 1) {
    const verts = shapes[i]!.vertices;
    const area = polygonArea(verts);
    let cx = 0;
    let cy = 0;
    for (let v = 0; v < verts.length; v += 1) {
      const pt = verts[v]!;
      const dx = pt.x - originX;
      const dy = pt.y - originY;
      const f = dx * cos + dy * sin;
      const l = dx * perpX + dy * perpY;
      if (f < minF) minF = f;
      if (f > maxF) maxF = f;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
      cx += f;
      cy += l;
    }
    cx /= verts.length;
    cy /= verts.length;
    weightedF += cx * area;
    weightedL += cy * area;
    areaSum += area;
  }

  const length = maxF - minF;
  const width = maxL - minL;
  return {
    minF,
    maxF,
    minL,
    maxL,
    length,
    width,
    aspectRatio: width > 1e-6 ? length / width : 0,
    centroidF: areaSum > 1e-6 ? weightedF / areaSum : 0,
    centroidL: areaSum > 1e-6 ? weightedL / areaSum : 0,
    totalArea: areaSum,
  };
}

function assertVerticesInsideClip(
  shapes: readonly RecordedShape[],
  bounds: WeaponMuzzleClipBounds,
  label: string,
): void {
  expect(shapes.length, `${label}: expected drawn shapes`).toBeGreaterThan(0);
  for (let i = 0; i < shapes.length; i += 1) {
    const shape = shapes[i]!;
    expect(shape.vertices.length, `${label} shape[${i}] vertex count`).toBeGreaterThanOrEqual(3);
    for (let v = 0; v < shape.vertices.length; v += 1) {
      const pt = shape.vertices[v]!;
      expect(Number.isFinite(pt.x), `${label} shape[${i}].v[${v}].x finite`).toBe(true);
      expect(Number.isFinite(pt.y), `${label} shape[${i}].v[${v}].y finite`).toBe(true);
      expect(pt.x, `${label} shape[${i}].v[${v}].x >= minX`).toBeGreaterThanOrEqual(bounds.minX);
      expect(pt.x, `${label} shape[${i}].v[${v}].x <= maxX`).toBeLessThanOrEqual(bounds.maxX);
      expect(pt.y, `${label} shape[${i}].v[${v}].y >= minY`).toBeGreaterThanOrEqual(bounds.minY);
      expect(pt.y, `${label} shape[${i}].v[${v}].y <= maxY`).toBeLessThanOrEqual(bounds.maxY);
    }
  }
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('weaponMuzzleFx', () => {
  describe('1. 6-weapon differentiated geometry, shotSeq alternation, recoilTier & Redline scaling', () => {
    it('renders 6 unmistakable delivery silhouettes with zero internal layer self-overlap', () => {
      const footprints = new Map<TurretDelivery, LocalFootprint>();
      const outerPolysByDelivery = new Map<TurretDelivery, readonly RecordedShape[]>();
      const corePolysByDelivery = new Map<TurretDelivery, readonly RecordedShape[]>();

      for (const delivery of TURRET_DELIVERIES) {
        const g = new RecordingMuzzleGraphics('path2d');
        const input = makeInput({
          delivery,
          recoilTier: 'light',
          inRedline: false,
          bright: true,
          t: 1.0,
          shotSeq: 0,
        });
        drawWeaponMuzzleFlash(g, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        expect(g.strokePathCalls).toBe(0);
        expect(g.nonFiniteCalls).toBe(0);

        const outerShapes = g.shapes.filter((s) => s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX);
        const coreShapes = g.shapes.filter((s) => s.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX);
        expect(outerShapes.length, `${delivery}: outer polygons`).toBeGreaterThanOrEqual(2);
        expect(coreShapes.length, `${delivery}: core polygons`).toBeGreaterThanOrEqual(1);

        // Zero self-overlap inside outer layer & inside core layer
        for (let i = 0; i < outerShapes.length; i += 1) {
          for (let j = i + 1; j < outerShapes.length; j += 1) {
            expect(
              polygonsStrictlyOverlap(outerShapes[i]!.vertices, outerShapes[j]!.vertices),
              `${delivery}: outer poly ${i} & ${j} must not overlap`,
            ).toBe(false);
          }
        }
        for (let i = 0; i < coreShapes.length; i += 1) {
          for (let j = i + 1; j < coreShapes.length; j += 1) {
            expect(
              polygonsStrictlyOverlap(coreShapes[i]!.vertices, coreShapes[j]!.vertices),
              `${delivery}: core poly ${i} & ${j} must not overlap`,
            ).toBe(false);
          }
        }

        footprints.set(delivery, measureLocalFootprint(outerShapes, input.x, input.y, input.angle));
        outerPolysByDelivery.set(delivery, outerShapes);
        corePolysByDelivery.set(delivery, coreShapes);
      }

      const pierce = footprints.get('pierce_slug')!;
      const rapid = footprints.get('rapid_stream')!;
      const mortar = footprints.get('delayed_mortar')!;
      const scatter = footprints.get('breach_scatter')!;
      const lance = footprints.get('escalating_lance')!;
      const blade = footprints.get('returning_blade')!;

      // escalating_lance: longest forward spear (1.55x) & highest length/width aspect ratio of all 6
      for (const delivery of TURRET_DELIVERIES) {
        if (delivery === 'escalating_lance') continue;
        const other = footprints.get(delivery)!;
        expect(lance.maxF, `lance.maxF > ${delivery}.maxF`).toBeGreaterThan(other.maxF);
        expect(
          lance.aspectRatio,
          `lance.aspectRatio (${lance.aspectRatio.toFixed(2)}) > ${delivery}.aspectRatio (${other.aspectRatio.toFixed(2)})`,
        ).toBeGreaterThan(other.aspectRatio);
      }
      expect(lance.maxF).toBeCloseTo(26 * 1.55, 3);
      expect(lance.minF).toBeLessThan(-5); // rear magnetic rail accelerator fins extend behind muzzle

      // pierce_slug: 1.38x forward rail spear + symmetric wide swept-back muzzle brake exhaust wings
      expect(pierce.maxF).toBeCloseTo(26 * 1.38, 3);
      expect(pierce.minF).toBeLessThan(-4);
      expect(Math.abs(pierce.minL + pierce.maxL)).toBeLessThan(1e-6); // left/right symmetric
      expect(pierce.width).toBeGreaterThan(30); // twin brake exhaust wings spread wide
      expect(outerPolysByDelivery.get('pierce_slug')!).toHaveLength(3); // main spear + 2 brake wings

      // delayed_mortar: widest lateral spread (+/-60 deg propellant blast ears) & stubbiest aspect ratio
      for (const delivery of TURRET_DELIVERIES) {
        if (delivery === 'delayed_mortar') continue;
        const other = footprints.get(delivery)!;
        expect(mortar.width, `mortar.width > ${delivery}.width`).toBeGreaterThan(other.width);
        expect(
          mortar.aspectRatio,
          `mortar.aspectRatio < ${delivery}.aspectRatio`,
        ).toBeLessThan(other.aspectRatio);
      }
      expect(outerPolysByDelivery.get('delayed_mortar')!).toHaveLength(4); // cup base + crown + 2 blast ears

      // breach_scatter: triple-prong 19 deg fan crown (3 outer prongs + 3 inner fan cores, wide forward spread)
      expect(outerPolysByDelivery.get('breach_scatter')!).toHaveLength(3);
      expect(corePolysByDelivery.get('breach_scatter')!).toHaveLength(3);
      expect(Math.abs(scatter.minL + scatter.maxL)).toBeLessThan(1e-6); // symmetric fan
      expect(scatter.width).toBeGreaterThan(18);
      // Verify flanking tips sit forward (f > 20) and spread laterally at +/-14 deg
      const scatterTips = outerPolysByDelivery.get('breach_scatter')!.map((poly) =>
        measureLocalFootprint([poly], 270, 440, -Math.PI * 0.5),
      );
      expect(scatterTips.every((m) => m.maxF > 22)).toBe(true);
      expect(scatterTips[1]!.maxL).toBeGreaterThan(9);
      expect(scatterTips[2]!.minL).toBeLessThan(-9);

      // rapid_stream: smallest / most compact anti-clutter footprint of all 6
      for (const delivery of TURRET_DELIVERIES) {
        if (delivery === 'rapid_stream') continue;
        const other = footprints.get(delivery)!;
        expect(rapid.totalArea, `rapid.totalArea < ${delivery}.totalArea`).toBeLessThan(
          other.totalArea,
        );
        expect(rapid.length, `rapid.length < ${delivery}.length`).toBeLessThan(other.length);
      }

      // returning_blade: distinctly asymmetric tangential crescent + lateral spin-cut tail fin
      expect(Math.abs(blade.centroidL)).toBeGreaterThan(2.5);
      expect(Math.abs(blade.maxL + blade.minL)).toBeGreaterThan(8);
    });

    it('alternates rapid_stream (+/-3.5px rotary tongue) and returning_blade spin chirality cleanly on shotSeq & 1', () => {
      // rapid_stream rotary barrel alternation
      const rapidEven = new RecordingMuzzleGraphics('path2d');
      const rapidOdd = new RecordingMuzzleGraphics('path2d');
      const rapidTwo = new RecordingMuzzleGraphics('path2d');
      drawWeaponMuzzleFlash(
        rapidEven,
        makeInput({ delivery: 'rapid_stream', recoilTier: 'light', shotSeq: 0 }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      drawWeaponMuzzleFlash(
        rapidOdd,
        makeInput({ delivery: 'rapid_stream', recoilTier: 'light', shotSeq: 1 }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      drawWeaponMuzzleFlash(
        rapidTwo,
        makeInput({ delivery: 'rapid_stream', recoilTier: 'light', shotSeq: 2 }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );

      expect(rapidTwo.shapes).toEqual(rapidEven.shapes);

      const evenOuter = rapidEven.shapes.filter(
        (s) => s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
      );
      const oddOuter = rapidOdd.shapes.filter(
        (s) => s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
      );
      expect(evenOuter).toHaveLength(2);
      expect(oddOuter).toHaveLength(2);

      // Secondary rotary spark tongue sits at exact +3.5px (even) and -3.5px (odd)
      const evenSecondary = measureLocalFootprint([evenOuter[1]!], 270, 440, -Math.PI * 0.5);
      const oddSecondary = measureLocalFootprint([oddOuter[1]!], 270, 440, -Math.PI * 0.5);
      expect(evenSecondary.centroidL).toBeCloseTo(3.5, 4);
      expect(oddSecondary.centroidL).toBeCloseTo(-3.5, 4);

      // returning_blade left/right spin chirality mirror
      const bladeEven = new RecordingMuzzleGraphics('path2d');
      const bladeOdd = new RecordingMuzzleGraphics('path2d');
      drawWeaponMuzzleFlash(
        bladeEven,
        makeInput({ delivery: 'returning_blade', recoilTier: 'medium', shotSeq: 4 }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      drawWeaponMuzzleFlash(
        bladeOdd,
        makeInput({ delivery: 'returning_blade', recoilTier: 'medium', shotSeq: 5 }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      const fpEven = measureLocalFootprint(bladeEven.shapes, 270, 440, -Math.PI * 0.5);
      const fpOdd = measureLocalFootprint(bladeOdd.shapes, 270, 440, -Math.PI * 0.5);
      expect(fpEven.centroidL).toBeGreaterThan(2.5);
      expect(fpOdd.centroidL).toBeCloseTo(-fpEven.centroidL, 5);
      expect(fpOdd.minL).toBeCloseTo(-fpEven.maxL, 5);
      expect(fpOdd.maxL).toBeCloseTo(-fpEven.minL, 5);
    });

    it('scales muzzle geometry monotonically by recoilTier (1.0 / 1.08 / 1.24) and Redline (1.32x)', () => {
      const tiers: readonly RecoilTier[] = ['light', 'medium', 'heavy'];
      const areas = tiers.map((recoilTier) => {
        const g = new RecordingMuzzleGraphics('path2d');
        drawWeaponMuzzleFlash(
          g,
          makeInput({ delivery: 'pierce_slug', recoilTier, inRedline: false }),
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        );
        return totalArea(g.shapes.filter((s) => s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX));
      });

      // Area scales as scale^2
      expect(areas[1]! / areas[0]!).toBeCloseTo(1.08 * 1.08, 4);
      expect(areas[2]! / areas[0]!).toBeCloseTo(1.24 * 1.24, 4);

      const gRedline = new RecordingMuzzleGraphics('path2d');
      drawWeaponMuzzleFlash(
        gRedline,
        makeInput({ delivery: 'pierce_slug', recoilTier: 'light', inRedline: true }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      const redlineArea = totalArea(
        gRedline.shapes.filter((s) => s.color === WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX),
      );
      expect(redlineArea / areas[0]!).toBeCloseTo(1.32 * 1.32, 4);
    });

    it('preserves restrained steady silhouettes for all 6 deliveries under Flash-OFF without pure-white/gold core', () => {
      const flashOff = makeAccessibility(false, 0);
      const offAspects: number[] = [];

      for (const delivery of TURRET_DELIVERIES) {
        const gOn = new RecordingMuzzleGraphics('path2d');
        const gOff = new RecordingMuzzleGraphics('path2d');
        const input = makeInput({ delivery, recoilTier: 'light', inRedline: false, bright: true });
        drawWeaponMuzzleFlash(gOn, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        drawWeaponMuzzleFlash(gOff, input, HIGHWAY_BOUNDS, flashOff);

        const offBack = gOff.shapes.filter((s) => s.color === WEAPON_MUZZLE_BACKING_HEX);
        const offOuter = gOff.shapes.filter((s) => s.color !== WEAPON_MUZZLE_BACKING_HEX);
        expect(offOuter.length).toBeGreaterThan(0);
        expect(offBack.length).toBe(offOuter.length);
        expect(offBack[0]!.alpha).toBeCloseTo(0.88, 6);
        expect(offOuter.every((s) => s.color === WEAPON_MUZZLE_EMBER_NORMAL_HEX)).toBe(true);
        expect(
          gOff.shapes.some(
            (s) =>
              s.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX ||
              s.color === WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
          ),
        ).toBe(false);

        const onOuter = gOn.shapes.filter((s) => s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX);
        expect(offOuter.length).toBe(onOuter.length);
        // Flash-OFF steady silhouette is more restrained than Flash-ON outer
        expect(totalArea(offOuter)).toBeLessThan(totalArea(onOuter));

        // Zero internal overlap in Flash-OFF steady outer shapes
        for (let i = 0; i < offOuter.length; i += 1) {
          for (let j = i + 1; j < offOuter.length; j += 1) {
            expect(
              polygonsStrictlyOverlap(offOuter[i]!.vertices, offOuter[j]!.vertices),
            ).toBe(false);
          }
        }

        offAspects.push(measureLocalFootprint(offOuter, input.x, input.y, input.angle).aspectRatio);
      }

      // All 6 Flash-OFF silhouettes remain geometrically distinct
      const uniqueRounded = new Set(offAspects.map((a) => Math.round(a * 20)));
      expect(uniqueRounded.size).toBe(6);
    });
  });

  describe('2. WebGL & 2D path backend parity, zero strokePath, & exact Sutherland-Hodgman clipping', () => {
    it('emits identical colors, alphas, fillStyle count, and clipped areas with zero strokePath across all 6 deliveries and modes', () => {
      const angles = [-Math.PI * 0.5, 0, Math.PI * 0.25, -Math.PI * 0.75] as const;
      const modes = [
        { label: 'bright-on', bright: true, a11y: DEFAULT_ACCESSIBILITY },
        { label: 'bright-off', bright: true, a11y: makeAccessibility(false, 0) },
        { label: 'throttled', bright: false, a11y: DEFAULT_ACCESSIBILITY },
      ] as const;

      for (const delivery of TURRET_DELIVERIES) {
        for (const mode of modes) {
          for (const angle of angles) {
            const wg = new RecordingMuzzleGraphics('webgl');
            const p2d = new RecordingMuzzleGraphics('path2d');
            const input = makeInput({
              delivery,
              angle,
              bright: mode.bright,
              inRedline: angle > 0,
              t: 0.75,
              shotSeq: 3,
            });
            drawWeaponMuzzleFlash(wg, input, HIGHWAY_BOUNDS, mode.a11y);
            drawWeaponMuzzleFlash(p2d, input, HIGHWAY_BOUNDS, mode.a11y);

            expect(wg.strokePathCalls).toBe(0);
            expect(p2d.strokePathCalls).toBe(0);
            expect(wg.nonFiniteCalls).toBe(0);
            expect(p2d.nonFiniteCalls).toBe(0);
            expect(wg.fillPathCalls).toBe(0);
            expect(p2d.fillPathCalls).toBe(p2d.shapes.length);
            expect(wg.fillStyleCalls).toBe(p2d.fillStyleCalls);
            expect(wg.shapes.length).toBeGreaterThan(0);
            expect(p2d.shapes.length).toBeGreaterThan(0);

            assertVerticesInsideClip(wg.shapes, HIGHWAY_BOUNDS, `wg ${delivery} ${mode.label}`);
            assertVerticesInsideClip(p2d.shapes, HIGHWAY_BOUNDS, `p2d ${delivery} ${mode.label}`);

            // Exact color/alpha set & total polygon area parity
            const wgColors = new Set(wg.shapes.map((s) => `${s.color}:${s.alpha.toFixed(6)}`));
            const p2dColors = new Set(p2d.shapes.map((s) => `${s.color}:${s.alpha.toFixed(6)}`));
            expect(wgColors).toEqual(p2dColors);
            expect(totalArea(wg.shapes)).toBeCloseTo(totalArea(p2d.shapes), 5);
          }
        }
      }
    });

    it('strictly clips boundary-straddling flashes identically on WebGL and 2D path, and supports clipBounds === undefined', () => {
      const edgeCases = [
        { x: HIGHWAY_BOUNDS.minX + 2, y: 400, angle: Math.PI },
        { x: HIGHWAY_BOUNDS.maxX - 2, y: 400, angle: 0 },
        { x: 270, y: HIGHWAY_BOUNDS.minY + 2, angle: -Math.PI * 0.5 },
        { x: 270, y: HIGHWAY_BOUNDS.maxY - 2, angle: Math.PI * 0.5 },
        { x: HIGHWAY_BOUNDS.minX + 3, y: HIGHWAY_BOUNDS.minY + 3, angle: -Math.PI * 0.75 },
      ] as const;

      for (const delivery of TURRET_DELIVERIES) {
        for (const edge of edgeCases) {
          const wg = new RecordingMuzzleGraphics('webgl');
          const p2d = new RecordingMuzzleGraphics('path2d');
          const input = makeInput({
            delivery,
            x: edge.x,
            y: edge.y,
            angle: edge.angle,
            recoilTier: 'heavy',
            inRedline: true,
          });
          drawWeaponMuzzleFlash(wg, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
          drawWeaponMuzzleFlash(p2d, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

          expect(wg.strokePathCalls).toBe(0);
          expect(p2d.strokePathCalls).toBe(0);
          expect(wg.fillStyleCalls).toBe(p2d.fillStyleCalls);
          expect(totalArea(wg.shapes)).toBeCloseTo(totalArea(p2d.shapes), 5);
          if (wg.shapes.length > 0) {
            assertVerticesInsideClip(wg.shapes, HIGHWAY_BOUNDS, `edge wg ${delivery}`);
            assertVerticesInsideClip(p2d.shapes, HIGHWAY_BOUNDS, `edge p2d ${delivery}`);
          }
        }
      }

      // Near-edge clip-to-empty: conservative AABB overlaps HIGHWAY_BOUNDS, yet all geometry clips out => 0 fillStyleCalls!
      for (const delivery of TURRET_DELIVERIES) {
        const wg = new RecordingMuzzleGraphics('webgl');
        const p2d = new RecordingMuzzleGraphics('path2d');
        const nearOutInput = makeInput({
          delivery,
          x: HIGHWAY_BOUNDS.minX - 28,
          y: 400,
          angle: Math.PI, // fires strictly left away from HIGHWAY_BOUNDS.minX
          recoilTier: 'heavy',
          inRedline: true,
        });
        drawWeaponMuzzleFlash(wg, nearOutInput, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        drawWeaponMuzzleFlash(p2d, nearOutInput, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        expect(wg.shapes, `${delivery} near-edge wg empty`).toHaveLength(0);
        expect(wg.fillStyleCalls, `${delivery} near-edge wg 0 fillStyle`).toBe(0);
        expect(p2d.shapes, `${delivery} near-edge p2d empty`).toHaveLength(0);
        expect(p2d.fillStyleCalls, `${delivery} near-edge p2d 0 fillStyle`).toBe(0);
      }

      // Partial-layer clip: escalating_lance tip + backing enter clipBounds while shorter core stays outside => exact 2 fillStyle calls (no orphaned core fillStyle)
      const wgTipOnly = new RecordingMuzzleGraphics('webgl');
      const p2dTipOnly = new RecordingMuzzleGraphics('path2d');
      const tipOnlyInput = makeInput({
        delivery: 'escalating_lance',
        x: HIGHWAY_BOUNDS.minX - 30, // outer reaches +40.3 (enters minX by 10.3px), core reaches +24.96 (stays strictly outside minX)
        y: 400,
        angle: 0,
        recoilTier: 'light',
        inRedline: false,
        bright: true,
        t: 1.0,
      });
      drawWeaponMuzzleFlash(wgTipOnly, tipOnlyInput, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      drawWeaponMuzzleFlash(p2dTipOnly, tipOnlyInput, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgTipOnly.shapes.length).toBeGreaterThan(0);
      expect(wgTipOnly.fillStyleCalls).toBe(2);
      expect(p2dTipOnly.fillStyleCalls).toBe(2);
      expect(
        wgTipOnly.shapes.every(
          (s) =>
            s.color === WEAPON_MUZZLE_BACKING_HEX ||
            s.color === WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
        ),
      ).toBe(true);
      assertVerticesInsideClip(wgTipOnly.shapes, HIGHWAY_BOUNDS, 'tip-only wg');
      assertVerticesInsideClip(p2dTipOnly.shapes, HIGHWAY_BOUNDS, 'tip-only p2d');

      // clipBounds === undefined renders unclipped (compatible with AshtideScene drawTurret)
      const wgUnclipped = new RecordingMuzzleGraphics('webgl');
      const p2dUnclipped = new RecordingMuzzleGraphics('path2d');
      const unclippedInput = makeInput({
        delivery: 'escalating_lance',
        x: 270,
        y: 860, // below HIGHWAY_BOUNDS.maxY = 820
        angle: -Math.PI * 0.5,
      });
      drawWeaponMuzzleFlash(wgUnclipped, unclippedInput, undefined, DEFAULT_ACCESSIBILITY);
      drawWeaponMuzzleFlash(p2dUnclipped, unclippedInput, undefined, DEFAULT_ACCESSIBILITY);
      expect(wgUnclipped.shapes.length).toBeGreaterThan(0);
      expect(p2dUnclipped.shapes.length).toBeGreaterThan(0);
      expect(wgUnclipped.strokePathCalls).toBe(0);
      expect(p2dUnclipped.strokePathCalls).toBe(0);
      expect(totalArea(wgUnclipped.shapes)).toBeCloseTo(totalArea(p2dUnclipped.shapes), 5);
    });
  });

  describe('3. WCAG 1.4.11 contrast, strict float & 8-bit Flash monotonicity, & WCAG 2.1 SC 2.3.1 throttled cap', () => {
    it('exports exact canonical color & throttled alpha constants', () => {
      expect(WEAPON_MUZZLE_BACKING_HEX).toBe(0x0d1015);
      expect(WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX).toBe(0xf59e0b);
      expect(WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX).toBe(0xff8c3a);
      expect(WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX).toBe(0xffffff);
      expect(WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX).toBe(0xfde047);
      expect(WEAPON_MUZZLE_EMBER_NORMAL_HEX).toBe(0xd99226);
      expect(WEAPON_MUZZLE_EMBER_REDLINE_HEX).toBe(0xe87a38);
      expect(WEAPON_MUZZLE_THROTTLED_MAX_ALPHA).toBe(0.14);
    });

    it('clears WCAG 1.4.11 >= 3.19:1 vs #333845 at Flash-OFF onset and maintains strict 0%..100% luminance monotonicity (float + 8-bit) with exact 0.96 peak', () => {
      const tiers = [
        { label: '0%', flashEnabled: false, flashIntensity: 0 },
        { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
        { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
        { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
        { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
        { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
        { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
      ] as const;
      const tValues = [1.0, 0.6, 0.4, 0.25] as const;

      for (const delivery of TURRET_DELIVERIES) {
        for (const inRedline of [false, true]) {
          for (const t of tValues) {
            const outerSamples = tiers.map((tier) => {
              const g = new RecordingMuzzleGraphics('webgl');
              drawWeaponMuzzleFlash(
                g,
                makeInput({ delivery, inRedline, bright: true, t }),
                HIGHWAY_BOUNDS,
                makeAccessibility(tier.flashEnabled, tier.flashIntensity),
              );
              const outerTri = g.shapes.find(
                (s) =>
                  s.color !== WEAPON_MUZZLE_BACKING_HEX &&
                  s.color !== WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX &&
                  s.color !== WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
              );
              expect(
                outerTri,
                `${delivery} redline=${inRedline} t=${t} ${tier.label} outer`,
              ).toBeDefined();
              if (!tier.flashEnabled || tier.flashIntensity <= 0) {
                expect(outerTri!.color).toBe(
                  inRedline ? WEAPON_MUZZLE_EMBER_REDLINE_HEX : WEAPON_MUZZLE_EMBER_NORMAL_HEX,
                );
              } else if (tier.flashIntensity >= 1) {
                expect(outerTri!.color).toBe(
                  inRedline
                    ? WEAPON_MUZZLE_OUTER_REDLINE_FLASH_HEX
                    : WEAPON_MUZZLE_OUTER_NORMAL_FLASH_HEX,
                );
              }

              if (tier.flashEnabled && tier.flashIntensity > 0) {
                const expectedCore = inRedline
                  ? WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX
                  : WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX;
                const coreTri = g.shapes.find((s) => s.color === expectedCore);
                expect(
                  coreTri,
                  `${delivery} redline=${inRedline} t=${t} ${tier.label} core`,
                ).toBeDefined();
                expect(coreTri!.alpha).toBeCloseTo(0.96 * tier.flashIntensity * t, 6);
              } else {
                expect(
                  g.shapes.some(
                    (s) =>
                      s.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX ||
                      s.color === WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
                  ),
                ).toBe(false);
              }

              return { label: tier.label, color: outerTri!.color, alpha: outerTri!.alpha };
            });

            if (t === 1.0) {
              // Exact 0.96 peak preserved at t=1.0, flashIntensity=1.0
              expect(outerSamples[outerSamples.length - 1]!.alpha).toBeCloseTo(0.96, 6);
              // Flash-OFF onset >= 3.19:1 vs #333845 (float & 8-bit)
              const off = outerSamples[0]!;
              expect(off.alpha).toBeCloseTo(inRedline ? 0.82 : 0.76, 6);
              for (const surf of DARK_SURFACES) {
                const crF = blendedContrastFloat(off.color, off.alpha, surf.hex);
                const cr8 = blendedContrast8Bit(off.color, off.alpha, surf.hex);
                expect(
                  crF,
                  `Flash-OFF ${delivery} redline=${inRedline} vs ${surf.label} float CR=${crF.toFixed(4)} >= 3.19`,
                ).toBeGreaterThanOrEqual(3.19);
                expect(
                  cr8,
                  `Flash-OFF ${delivery} redline=${inRedline} vs ${surf.label} 8-bit CR=${cr8.toFixed(4)} >= 3.19`,
                ).toBeGreaterThanOrEqual(3.19);
              }
            }

            // Strict float & 8-bit luminance monotonicity across 0% <= 1% <= 5% <= 25% <= 50% <= 75% <= 100%
            for (const surf of DARK_SURFACES) {
              let prevF = -1;
              let prev8 = -1;
              for (const sample of outerSamples) {
                const lumF = rgbLum(blendFloat(sample.color, sample.alpha, surf.hex));
                const lum8 = rgbLum(blend8Bit(sample.color, sample.alpha, surf.hex));
                if (prevF >= 0) {
                  expect(
                    lumF,
                    `float monotonic ${delivery} redline=${inRedline} t=${t} ${surf.label} @ ${sample.label}`,
                  ).toBeGreaterThanOrEqual(prevF - 1e-12);
                  expect(
                    lum8,
                    `8-bit monotonic ${delivery} redline=${inRedline} t=${t} ${surf.label} @ ${sample.label}`,
                  ).toBeGreaterThanOrEqual(prev8 - 1e-12);
                }
                prevF = lumF;
                prev8 = lum8;
              }
            }
          }
        }
      }
    });

    it('caps throttled (!bright) repeats at <= 0.35 alpha, DeltaL < 0.085, and strictly single non-overlapping polygon across all 6 deliveries', () => {
      for (const delivery of TURRET_DELIVERIES) {
        for (const inRedline of [false, true]) {
          for (const flashEnabled of [true, false]) {
            const gPath = new RecordingMuzzleGraphics('path2d');
            const gWebGL = new RecordingMuzzleGraphics('webgl');
            const a11y = makeAccessibility(flashEnabled, flashEnabled ? 1.0 : 0);
            const input = makeInput({
              delivery,
              inRedline,
              bright: false,
              t: 1.0,
              recoilTier: 'heavy',
              shotSeq: 1,
            });
            drawWeaponMuzzleFlash(gPath, input, HIGHWAY_BOUNDS, a11y);
            drawWeaponMuzzleFlash(gWebGL, input, HIGHWAY_BOUNDS, a11y);

            const expectedColor = inRedline
              ? WEAPON_MUZZLE_EMBER_REDLINE_HEX
              : WEAPON_MUZZLE_EMBER_NORMAL_HEX;

            // Strictly single unbacked convex 10-gon => mathematically 0 self-overlap (exact 8 tris on WebGL, 1 poly on Path2D)
            expect(gPath.shapes, `${delivery} throttled single path poly`).toHaveLength(1);
            expect(gWebGL.shapes, `${delivery} throttled 10-gon = 8 tris`).toHaveLength(8);
            expect(gPath.fillStyleCalls).toBe(1);
            expect(gWebGL.fillStyleCalls).toBe(1);

            for (const s of [...gPath.shapes, ...gWebGL.shapes]) {
              expect(s.color).toBe(expectedColor);
              expect(s.alpha).toBeCloseTo(WEAPON_MUZZLE_THROTTLED_MAX_ALPHA, 6);
              expect(s.alpha).toBeLessThanOrEqual(0.14 + 1e-9);
              for (const surf of DARK_SURFACES) {
                const dL = directDeltaLum(s.color, s.alpha, surf.hex);
                expect(
                  dL,
                  `throttled ${delivery} redline=${inRedline} flash=${flashEnabled} vs ${surf.label}: dL=${dL.toFixed(5)} < 0.085`,
                ).toBeLessThan(0.085);
              }
            }
          }
        }
      }
    });
  });

  describe('4. Full boundary fail-closed hardening & gentle 2.5 -> 1.0 clamp', () => {
    const BAD_NUMBERS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
      -1e308,
      Number.MAX_VALUE,
      -Number.MAX_VALUE,
      1e6 + 1,
      -(1e6 + 1),
      999_998,
      -999_998,
    ] as const;

    it('resolves accessibility flash safely (null/undefined/extreme -> 0, gentle 2.5 -> 1.0 clamp)', () => {
      expect(resolveWeaponMuzzleFlashIntensity(null)).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(undefined)).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(false, 1.0))).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 0))).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, -0.5))).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, Number.NaN))).toBe(0);
      expect(
        resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, Number.POSITIVE_INFINITY)),
      ).toBe(0);
      expect(
        resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, Number.NEGATIVE_INFINITY)),
      ).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 1e6 + 1))).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 1e308))).toBe(0);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, Number.MAX_VALUE))).toBe(0);

      // Gentle positive clamp
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 2.5))).toBe(1);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 1e6))).toBe(1);
      expect(resolveWeaponMuzzleFlashIntensity(makeAccessibility(true, 0.5))).toBe(0.5);

      for (const mode of ['webgl', 'path2d'] as const) {
        const refOn = new RecordingMuzzleGraphics(mode);
        const clampedOn = new RecordingMuzzleGraphics(mode);
        const refOff = new RecordingMuzzleGraphics(mode);
        const nullA11y = new RecordingMuzzleGraphics(mode);
        const undefA11y = new RecordingMuzzleGraphics(mode);
        const badFlashA11y = new RecordingMuzzleGraphics(mode);

        const input = makeInput({ delivery: 'breach_scatter', inRedline: true });
        drawWeaponMuzzleFlash(refOn, input, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
        drawWeaponMuzzleFlash(clampedOn, input, HIGHWAY_BOUNDS, makeAccessibility(true, 2.5));
        drawWeaponMuzzleFlash(refOff, input, HIGHWAY_BOUNDS, makeAccessibility(false, 0));
        drawWeaponMuzzleFlash(nullA11y, input, HIGHWAY_BOUNDS, null);
        drawWeaponMuzzleFlash(undefA11y, input, HIGHWAY_BOUNDS, undefined);
        drawWeaponMuzzleFlash(
          badFlashA11y,
          input,
          HIGHWAY_BOUNDS,
          makeAccessibility(true, Number.MAX_VALUE),
        );

        expect(clampedOn.shapes).toEqual(refOn.shapes);
        expect(nullA11y.shapes).toEqual(refOff.shapes);
        expect(undefA11y.shapes).toEqual(refOff.shapes);
        expect(badFlashA11y.shapes).toEqual(refOff.shapes);
      }
    });

    it('fails closed silently with 0 fillStyle calls on null/undefined/non-finite/extreme inputs & clipBounds', () => {
      // Null / undefined graphics or input never throws
      expect(() =>
        drawWeaponMuzzleFlash(null as never, makeInput(), HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY),
      ).not.toThrow();
      expect(() =>
        drawWeaponMuzzleFlash(
          undefined as never,
          makeInput(),
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        ),
      ).not.toThrow();

      for (const mode of ['webgl', 'path2d'] as const) {
        const gNullInput = new RecordingMuzzleGraphics(mode);
        drawWeaponMuzzleFlash(gNullInput, null as never, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        drawWeaponMuzzleFlash(
          gNullInput,
          undefined as never,
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        );
        expect(gNullInput.shapes).toHaveLength(0);
        expect(gNullInput.fillStyleCalls).toBe(0);
      }

      // Incomplete 2D graphics surface without fillTriangle AND without fillPath fails closed before fillStyle
      let brokenFillStyles = 0;
      const brokenGfx: WeaponMuzzleGraphicsLike = {
        fillStyle() {
          brokenFillStyles += 1;
        },
        beginPath() {},
        moveTo() {},
        lineTo() {},
      };
      drawWeaponMuzzleFlash(brokenGfx, makeInput(), HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(brokenFillStyles).toBe(0);

      // Bad numeric x, y, angle, t
      for (const bad of BAD_NUMBERS) {
        for (const field of ['x', 'y', 'angle', 't'] as const) {
          const wg = new RecordingMuzzleGraphics('webgl');
          const p2d = new RecordingMuzzleGraphics('path2d');
          const input = makeInput({ [field]: bad });
          drawWeaponMuzzleFlash(wg, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
          drawWeaponMuzzleFlash(p2d, input, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
          expect(wg.shapes, `${field}=${String(bad)} wg`).toHaveLength(0);
          expect(wg.fillStyleCalls, `${field}=${String(bad)} wg fillStyle`).toBe(0);
          expect(p2d.shapes, `${field}=${String(bad)} p2d`).toHaveLength(0);
          expect(p2d.fillStyleCalls, `${field}=${String(bad)} p2d fillStyle`).toBe(0);
        }
      }

      // Non-positive t (0, -0, -0.5) fails closed; subnormal underflow never emits alpha===0; gentle t=2.5 clamps to t=1.0
      for (const nonPosT of [0, -0, -0.25]) {
        const wg = new RecordingMuzzleGraphics('webgl');
        drawWeaponMuzzleFlash(wg, makeInput({ t: nonPosT }), HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        expect(wg.shapes).toHaveLength(0);
        expect(wg.fillStyleCalls).toBe(0);
      }
      const wgSubnormal = new RecordingMuzzleGraphics('webgl');
      drawWeaponMuzzleFlash(
        wgSubnormal,
        makeInput({ t: Number.MIN_VALUE, bright: false }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      expect(wgSubnormal.shapes).toHaveLength(0);
      expect(wgSubnormal.fillStyleCalls).toBe(0);
      const refT1 = new RecordingMuzzleGraphics('webgl');
      const clampedT = new RecordingMuzzleGraphics('webgl');
      drawWeaponMuzzleFlash(refT1, makeInput({ t: 1.0 }), HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      drawWeaponMuzzleFlash(clampedT, makeInput({ t: 2.5 }), HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(clampedT.shapes).toEqual(refT1.shapes);

      // Invalid runtime delivery fails closed
      const gBadDelivery = new RecordingMuzzleGraphics('webgl');
      drawWeaponMuzzleFlash(
        gBadDelivery,
        makeInput({ delivery: 'unknown_gun' as unknown as TurretDelivery }),
        HIGHWAY_BOUNDS,
        DEFAULT_ACCESSIBILITY,
      );
      expect(gBadDelivery.shapes).toHaveLength(0);
      expect(gBadDelivery.fillStyleCalls).toBe(0);

      // Hostile shotSeq degrades deterministically to even parity with zero non-finite calls
      for (const badSeq of [Number.NaN, Number.POSITIVE_INFINITY, -Number.POSITIVE_INFINITY, 1e308]) {
        const g = new RecordingMuzzleGraphics('webgl');
        drawWeaponMuzzleFlash(
          g,
          makeInput({ delivery: 'rapid_stream', shotSeq: badSeq }),
          HIGHWAY_BOUNDS,
          DEFAULT_ACCESSIBILITY,
        );
        expect(g.nonFiniteCalls).toBe(0);
        expect(g.shapes.length).toBeGreaterThan(0);
      }

      // clipBounds === null and malformed clipBounds fail closed with 0 fillStyleCalls
      const badBoundsList: Array<WeaponMuzzleClipBounds | null> = [
        null,
        { minX: 490, maxX: 50, minY: 74, maxY: 820 },
        { minX: 50, maxX: 50, minY: 74, maxY: 820 },
        { minX: 50, maxX: 490, minY: 820, maxY: 74 },
        { minX: 50, maxX: 490, minY: 74, maxY: 74 },
        { minX: Number.NaN, maxX: 490, minY: 74, maxY: 820 },
        { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 820 },
        { minX: -1e308, maxX: 490, minY: 74, maxY: 820 },
        { minX: 50, maxX: Number.MAX_VALUE, minY: 74, maxY: 820 },
        { minX: 50, maxX: 1e6 + 5, minY: 74, maxY: 820 },
      ];
      for (const badBounds of badBoundsList) {
        const wg = new RecordingMuzzleGraphics('webgl');
        const p2d = new RecordingMuzzleGraphics('path2d');
        drawWeaponMuzzleFlash(wg, makeInput(), badBounds, DEFAULT_ACCESSIBILITY);
        drawWeaponMuzzleFlash(p2d, makeInput(), badBounds, DEFAULT_ACCESSIBILITY);
        expect(wg.shapes).toHaveLength(0);
        expect(wg.fillStyleCalls).toBe(0);
        expect(p2d.shapes).toHaveLength(0);
        expect(p2d.fillStyleCalls).toBe(0);
      }

      // High-coordinate boundary parity: x=999_998 fails closed; valid x=999_000 renders identically on WebGL & 2D path
      const nearCapBounds: WeaponMuzzleClipBounds = {
        minX: 998_900,
        maxX: 1_000_000,
        minY: 0,
        maxY: 800,
      };
      const wgRejected = new RecordingMuzzleGraphics('webgl');
      const p2dRejected = new RecordingMuzzleGraphics('path2d');
      drawWeaponMuzzleFlash(
        wgRejected,
        makeInput({ x: 999_998, y: 420 }),
        nearCapBounds,
        DEFAULT_ACCESSIBILITY,
      );
      drawWeaponMuzzleFlash(
        p2dRejected,
        makeInput({ x: 999_998, y: 420 }),
        nearCapBounds,
        DEFAULT_ACCESSIBILITY,
      );
      expect(wgRejected.shapes).toHaveLength(0);
      expect(wgRejected.fillStyleCalls).toBe(0);
      expect(p2dRejected.shapes).toHaveLength(0);
      expect(p2dRejected.fillStyleCalls).toBe(0);

      const wgAtCap = new RecordingMuzzleGraphics('webgl');
      const p2dAtCap = new RecordingMuzzleGraphics('path2d');
      drawWeaponMuzzleFlash(
        wgAtCap,
        makeInput({ delivery: 'delayed_mortar', x: 999_000, y: 420 }),
        nearCapBounds,
        DEFAULT_ACCESSIBILITY,
      );
      drawWeaponMuzzleFlash(
        p2dAtCap,
        makeInput({ delivery: 'delayed_mortar', x: 999_000, y: 420 }),
        nearCapBounds,
        DEFAULT_ACCESSIBILITY,
      );
      expect(wgAtCap.shapes.length).toBeGreaterThan(0);
      expect(p2dAtCap.shapes.length).toBeGreaterThan(0);
      expect(wgAtCap.nonFiniteCalls).toBe(0);
      expect(p2dAtCap.nonFiniteCalls).toBe(0);
      assertVerticesInsideClip(wgAtCap.shapes, nearCapBounds, 'wg at 999_000');
      assertVerticesInsideClip(p2dAtCap.shapes, nearCapBounds, 'p2d at 999_000');
      expect(totalArea(wgAtCap.shapes)).toBeCloseTo(totalArea(p2dAtCap.shapes), 4);
    });

    it('[Merge Audit P2 #4] keeps Pass-3 core scaled by modeScale strictly inside Pass-2 outer plume envelope across all 6 deliveries at low flashIntensity (0.25)', () => {
      const lowFlash: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        flashEnabled: true,
        flashIntensity: 0.25,
      };
      const clip = { minX: 50, maxX: 490, minY: 74, maxY: 906 };
      for (const delivery of TURRET_DELIVERIES) {
        const g = new RecordingMuzzleGraphics('webgl');
        drawWeaponMuzzleFlash(
          g,
          makeInput({ delivery, x: 270, y: 780, angle: -Math.PI / 2, inRedline: false }),
          clip,
          lowFlash,
        );
        const outerShapes = g.shapes.filter(
          (sh) =>
            sh.color !== WEAPON_MUZZLE_BACKING_HEX &&
            sh.color !== WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX &&
            sh.color !== WEAPON_MUZZLE_CORE_REDLINE_FLASH_HEX,
        );
        const coreShapes = g.shapes.filter(
          (sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
        );
        expect(outerShapes.length, `${delivery} outer shapes emitted`).toBeGreaterThan(0);
        expect(coreShapes.length, `${delivery} core shapes emitted`).toBeGreaterThan(0);

        let outerMinX = Number.POSITIVE_INFINITY;
        let outerMaxX = Number.NEGATIVE_INFINITY;
        let outerMinY = Number.POSITIVE_INFINITY;
        let outerMaxY = Number.NEGATIVE_INFINITY;
        for (const sh of outerShapes) {
          for (const v of sh.vertices) {
            if (v.x < outerMinX) outerMinX = v.x;
            if (v.x > outerMaxX) outerMaxX = v.x;
            if (v.y < outerMinY) outerMinY = v.y;
            if (v.y > outerMaxY) outerMaxY = v.y;
          }
        }
        for (const sh of coreShapes) {
          for (const v of sh.vertices) {
            expect(v.x, `${delivery} core vx=${v.x} >= outerMinX=${outerMinX}`).toBeGreaterThanOrEqual(
              outerMinX - 1e-4,
            );
            expect(v.x, `${delivery} core vx=${v.x} <= outerMaxX=${outerMaxX}`).toBeLessThanOrEqual(
              outerMaxX + 1e-4,
            );
            expect(v.y, `${delivery} core vy=${v.y} >= outerMinY=${outerMinY}`).toBeGreaterThanOrEqual(
              outerMinY - 1e-4,
            );
            expect(v.y, `${delivery} core vy=${v.y} <= outerMaxY=${outerMaxY}`).toBeLessThanOrEqual(
              outerMaxY + 1e-4,
            );
          }
        }
        // Also assert Pass-3 core scales down strictly monotonically with modeScale (flashT=0.25 < flashT=1.0)
        const gFull = new RecordingMuzzleGraphics('webgl');
        drawWeaponMuzzleFlash(
          gFull,
          makeInput({ delivery, x: 270, y: 780, angle: -Math.PI / 2, inRedline: false }),
          clip,
          { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 },
        );
        const fullCoreShapes = gFull.shapes.filter(
          (sh) => sh.color === WEAPON_MUZZLE_CORE_NORMAL_FLASH_HEX,
        );
        expect(
          totalArea(coreShapes),
          `${delivery} Pass-3 core area at flashT=0.25 (modeScale=0.88) must scale smaller than flashT=1.0 (modeScale=1.0)`,
        ).toBeLessThan(totalArea(fullCoreShapes) * 0.9);
      }
    });
  });

  describe('5. Static isolation & repository redline verification', () => {
    it('contains zero engine/DOM/nondeterministic APIs, zero strokePath, zero forbidden terms, and uses Float64Array(16) scratch buffers', () => {
      const source = readFileSync(
        resolve(process.cwd(), 'src/render/weaponMuzzleFx.ts'),
        'utf8',
      );
      expect(source).not.toMatch(/\bphaser\b/i);
      expect(source).not.toMatch(/\bwindow\b/);
      expect(source).not.toMatch(/\bdocument\b/);
      expect(source).not.toMatch(/canvas/i);
      expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
      expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
      expect(source).not.toMatch(/\bstrokePath\b/);
      expect(source).not.toMatch(/\bnew\s+(?:Map|Set)\b/);
      expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
      expect(source).not.toMatch(
        /\b[wW]aves?(?!Shaper)[A-Z0-9_]|[a-z](?<!Periodic)Waves?(?!Shaper)(?![a-z])/,
      );
      expect(source).toMatch(/new\s+Float64Array\s*\(\s*16\s*\)/);
    });

    it('keeps WeaponMuzzleGraphicsLike structurally compatible with AshlingVisualGraphicsLike and GraphicsLike', () => {
      const accept = (g: WeaponMuzzleGraphicsLike): WeaponMuzzleGraphicsLike => g;
      const stubAshling = new RecordingMuzzleGraphics('webgl') as unknown as AshlingVisualGraphicsLike;
      const stubTurret = new RecordingMuzzleGraphics('webgl') as unknown as GraphicsLike;
      expect(accept(stubAshling)).toBe(stubAshling);
      expect(accept(stubTurret)).toBe(stubTurret);
    });
  });
});
