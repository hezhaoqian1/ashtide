import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  drawDeliveryProjectile,
  type DeliveryProjectilePassMode,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const MORTAR_CASING_HEX = 0x687382;
const CHASSIS_TRIM_HEX = 0xd9cbb5;

const MORTAR_RETICLE_STEADY_HEX = 0xf5a646;
const MORTAR_RETICLE_FLASH_HEX = 0xfde047;
const MORTAR_TERMINAL_STEADY_HEX = 0xffcf5c;
const MORTAR_TERMINAL_FLASH_HEX = 0xfff099;

const ASPHALT_DARK_HEX = 0x25282f;
const ASPHALT_LIGHT_HEX = 0x333845;
const GROUND_CUE_BACKING_ALPHA = 0.85;
const GROUND_CUE_BACKING_PAD_PX = 2.0;

const HIGHWAY_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 820,
};

const LAUNCH_CLIP: TurretClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 864,
};

interface RecordedTri {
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

interface RecordedStyleCall {
  readonly drawOrder: number;
  readonly color: number;
  readonly alpha: number;
}

class WebGLGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly styleCalls: RecordedStyleCall[] = [];
  readonly forbiddenCalls: string[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.styleCalls.push({ drawOrder: this.seq, color, alpha });
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  strokePath(): this {
    this.forbiddenCalls.push('strokePath');
    return this;
  }
  arc(): this {
    this.forbiddenCalls.push('arc');
    return this;
  }
  fillCircle(): this {
    this.forbiddenCalls.push('fillCircle');
    return this;
  }
  strokeCircle(): this {
    this.forbiddenCalls.push('strokeCircle');
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.forbiddenCalls, `${label}: zero forbidden calls`).toEqual([]);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite vertex/style`).toBe(true);
      }
    }
    const totalDraws = this.triangles.length;
    for (let i = 0; i < this.styleCalls.length; i += 1) {
      const curr = this.styleCalls[i]!;
      const nextOrder = i + 1 < this.styleCalls.length ? this.styleCalls[i + 1]!.drawOrder : totalDraws;
      expect(nextOrder, `${label}: zero orphan fillStyle#${i}`).toBeGreaterThan(curr.drawOrder);
    }
  }
}

interface RecordedPoly {
  readonly color: number;
  readonly alpha: number;
  readonly verts: readonly (readonly [number, number])[];
}

class Canvas2DGraphicsSpy {
  readonly polys: RecordedPoly[] = [];
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private currentVerts: Array<readonly [number, number]> = [];
  private seq = 0;

  // Deliberately omit fillTriangle so hasFastFillTriangle(this) === false (pure Canvas2D fallback)
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }

  beginPath(): this {
    this.currentVerts = [];
    return this;
  }

  moveTo(x: number, y: number): this {
    this.currentVerts.push([x, y]);
    return this;
  }

  lineTo(x: number, y: number): this {
    this.currentVerts.push([x, y]);
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    const verts = [...this.currentVerts];
    this.polys.push({ color: this.fillColor, alpha: this.fillAlpha, verts });
    if (verts.length >= 3) {
      const [x0, y0] = verts[0]!;
      for (let i = 1; i + 1 < verts.length; i += 1) {
        const [x1, y1] = verts[i]!;
        const [x2, y2] = verts[i + 1]!;
        this.triangles.push({
          order: this.seq++,
          color: this.fillColor,
          alpha: this.fillAlpha,
          x0,
          y0,
          x1,
          y1,
          x2,
          y2,
        });
      }
    }
    this.currentVerts = [];
    return this;
  }

  strokePath(): this {
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.forbiddenCalls, `${label}: zero forbidden Canvas2D calls`).toEqual([]);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite Canvas2D vertex/style`).toBe(true);
      }
    }
  }
}

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = unpackHex(a);
  const [r2, g2, b2] = unpackHex(b);
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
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

function hexLum(hex: number): number {
  return rgbLum(unpackHex(hex));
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

function expectedTerminalT(progress: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return clamped > 0.7 ? Math.max(0, Math.min(1, (clamped - 0.7) / 0.3)) : 0;
}

function expectedTerminalColor(progress: number, effFlash: number): number {
  const reticleColor = lerpHex(MORTAR_RETICLE_STEADY_HEX, MORTAR_RETICLE_FLASH_HEX, effFlash);
  const t = expectedTerminalT(progress);
  if (t <= 0) {
    return reticleColor;
  }
  const peakColor = lerpHex(MORTAR_TERMINAL_STEADY_HEX, MORTAR_TERMINAL_FLASH_HEX, effFlash);
  return lerpHex(reticleColor, peakColor, t);
}

function makeMortar(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  return {
    x: 270,
    y: 520,
    vx: 0,
    vy: -320,
    radius: 7,
    delivery: 'delayed_mortar',
    targetX: 270,
    targetY: 240,
    blastRadius: 68,
    fuseProgress: 0.5,
    ...overrides,
  };
}

interface ExtractedMortarParts {
  readonly outerBackingTris: readonly RecordedTri[];
  readonly innerBackingTris: readonly RecordedTri[];
  readonly tickBackingTris: readonly RecordedTri[];
  readonly outerFgTris: readonly RecordedTri[];
  readonly tickFgTris: readonly RecordedTri[];
  readonly innerFgTris: readonly RecordedTri[];
  readonly warheadCapTris: readonly RecordedTri[];
  readonly totalTris: number;
}

/**
 * Extracts exact unclipped delayed_mortar parts from a `'both'` recording.
 * Layout in drawDeliveryProjectile:
 *   0..19   (20 tris): outer blast ring backing (UNIT_CIRCLE_20 stride 2)
 *   20..51  (32 tris): inner countdown ring backing (UNIT_CIRCLE_16 stride 1)
 *   52..59  ( 8 tris): 4 cardinal bracket tick backings
 *   60..79  (20 tris): outer blast ring foreground
 *   80..87  ( 8 tris): 4 cardinal bracket tick foregrounds
 *   88..119 (32 tris): inner countdown ring foreground
 *   120..136(17 tris): shell drop-shadow (6) + casing (10) + fin backing (1)
 *   137..153(17 tris): shell fin (1) + body (10) + nose collar (6)
 *   154..159( 6 tris): glowing warhead cap (UNIT_CIRCLE_8)
 */
function extractUnclippedMortarParts(tris: readonly RecordedTri[]): ExtractedMortarParts {
  expect(tris.length, 'unclipped delayed_mortar exact triangle budget (0 extra triangles)').toBe(160);
  const outerBackingTris = tris.slice(0, 20);
  const innerBackingTris = tris.slice(20, 52);
  const tickBackingTris = tris.slice(52, 60);
  const outerFgTris = tris.slice(60, 80);
  const tickFgTris = tris.slice(80, 88);
  const innerFgTris = tris.slice(88, 120);
  const warheadCapTris = tris.slice(154, 160);

  // Sanity-check structural markers so slice extraction can never drift silently
  expect(tris[137]!.color).toBe(CHASSIS_TRIM_HEX);
  expect(tris[138]!.color).toBe(MORTAR_CASING_HEX);
  expect(tris[148]!.color).toBe(CHASSIS_DARK_HEX);

  return {
    outerBackingTris,
    innerBackingTris,
    tickBackingTris,
    outerFgTris,
    tickFgTris,
    innerFgTris,
    warheadCapTris,
    totalTris: tris.length,
  };
}

function measureRingBand(
  tris: readonly RecordedTri[],
  cx: number,
  cy: number,
): { readonly innerR: number; readonly outerR: number; readonly width: number } {
  let minR = Number.POSITIVE_INFINITY;
  let maxR = Number.NEGATIVE_INFINITY;
  for (const t of tris) {
    const r0 = Math.hypot(t.x0 - cx, t.y0 - cy);
    const r1 = Math.hypot(t.x1 - cx, t.y1 - cy);
    const r2 = Math.hypot(t.x2 - cx, t.y2 - cy);
    minR = Math.min(minR, r0, r1, r2);
    maxR = Math.max(maxR, r0, r1, r2);
  }
  return { innerR: minR, outerR: maxR, width: maxR - minR };
}

function stripOrder(tri: RecordedTri): Omit<RecordedTri, 'order'> {
  return {
    color: tri.color,
    alpha: tri.alpha,
    x0: tri.x0,
    y0: tri.y0,
    x1: tri.x1,
    y1: tri.y1,
    x2: tri.x2,
    y2: tri.y2,
  };
}

describe('[M5-15] cinderlob (delayed_mortar) terminal detonation countdown escalation & scratch hoist', () => {
  it('1. preserves 100% bit-identical pre-terminal geometry/color for progress <= 0.70 and smoothly escalates inner countdown ring & warhead cap for progress in (0.70, 1.0]', () => {
    const preTerminalProgresses = [0, 1 / 30, 0.35, 0.5, 0.65, 0.7] as const;
    const flashTiers = [
      { label: '0%', visible: false, intensity: 0 },
      { label: '50%', visible: true, intensity: 0.5 },
      { label: '100%', visible: true, intensity: 1.0 },
    ] as const;

    for (const tier of flashTiers) {
      const expectedPreColor = lerpHex(
        MORTAR_RETICLE_STEADY_HEX,
        MORTAR_RETICLE_FLASH_HEX,
        tier.visible ? tier.intensity : 0,
      );

      // 1A. progress <= 0.70: exact 2.0px inner ring, exact 4.0px backing, exact static reticleColor
      for (const p of preTerminalProgresses) {
        const g = new WebGLGraphicsSpy();
        const proj = makeMortar({ fuseProgress: p });
        drawDeliveryProjectile(g, proj, tier.visible, tier.intensity, 320);
        g.assertClean(`pre-terminal p=${p} flash=${tier.label}`);

        const parts = extractUnclippedMortarParts(g.triangles);
        const fgBand = measureRingBand(parts.innerFgTris, proj.targetX!, proj.targetY!);
        const bkBand = measureRingBand(parts.innerBackingTris, proj.targetX!, proj.targetY!);
        const outerFgBand = measureRingBand(parts.outerFgTris, proj.targetX!, proj.targetY!);
        const outerBkBand = measureRingBand(parts.outerBackingTris, proj.targetX!, proj.targetY!);

        expect(fgBand.width, `p=${p} inner fg width`).toBeCloseTo(2.0, 4);
        expect(bkBand.width, `p=${p} inner bk width`).toBeCloseTo(4.0, 4);
        expect(fgBand.innerR - bkBand.innerR, `p=${p} inner contour pad`).toBeCloseTo(1.0, 4);
        expect(bkBand.outerR - fgBand.outerR, `p=${p} outer contour pad`).toBeCloseTo(1.0, 4);
        expect(outerFgBand.width, `p=${p} outer ring width`).toBeCloseTo(2.8, 4);
        expect(outerBkBand.width, `p=${p} outer bk width`).toBeCloseTo(4.8, 4);

        for (const tri of parts.innerFgTris) {
          expect(tri.color, `p=${p} inner fg color unchanged`).toBe(expectedPreColor);
        }
        for (const tri of parts.warheadCapTris) {
          expect(tri.color, `p=${p} warhead cap color unchanged`).toBe(expectedPreColor);
        }
        for (const tri of parts.outerFgTris) {
          expect(tri.color, `p=${p} outer ring color unchanged`).toBe(expectedPreColor);
        }
      }

      // 1B. Terminal window (0.70, 1.0]: smooth C0 widening 2.0 -> 3.0px, matching 4.0 -> 5.0px backing,
      // incandescent gold-white lock-on ramp for BOTH inner countdown ring and warhead cap
      const g50 = new WebGLGraphicsSpy();
      drawDeliveryProjectile(g50, makeMortar({ fuseProgress: 0.5 }), tier.visible, tier.intensity, 320);
      const parts50 = extractUnclippedMortarParts(g50.triangles);
      const lum50 = hexLum(parts50.innerFgTris[0]!.color);

      const terminalProgresses = [0.7001, 0.75, 0.8, 0.85, 0.9, 0.95, 0.99, 1.0] as const;
      let prevWidth = 2.0;
      let prevLum = lum50;

      for (const p of terminalProgresses) {
        const g = new WebGLGraphicsSpy();
        const proj = makeMortar({ fuseProgress: p });
        drawDeliveryProjectile(g, proj, tier.visible, tier.intensity, 320);
        g.assertClean(`terminal p=${p} flash=${tier.label}`);

        const parts = extractUnclippedMortarParts(g.triangles);
        const t = expectedTerminalT(p);
        const expectedW = 2.0 + t;
        const expectedBkW = expectedW + GROUND_CUE_BACKING_PAD_PX;
        const expectedColor = expectedTerminalColor(p, tier.visible ? tier.intensity : 0);

        const fgBand = measureRingBand(parts.innerFgTris, proj.targetX!, proj.targetY!);
        const bkBand = measureRingBand(parts.innerBackingTris, proj.targetX!, proj.targetY!);
        const outerFgBand = measureRingBand(parts.outerFgTris, proj.targetX!, proj.targetY!);
        const outerBkBand = measureRingBand(parts.outerBackingTris, proj.targetX!, proj.targetY!);

        // Smooth C0 widening + exact +2.0px dark backing (+1.0px on inner & outer radii)
        expect(fgBand.width, `p=${p} inner fg width`).toBeCloseTo(expectedW, 4);
        expect(bkBand.width, `p=${p} inner bk width`).toBeCloseTo(expectedBkW, 4);
        expect(fgBand.innerR - bkBand.innerR, `p=${p} inner dark border`).toBeCloseTo(1.0, 4);
        expect(bkBand.outerR - fgBand.outerR, `p=${p} outer dark border`).toBeCloseTo(1.0, 4);
        expect(fgBand.width).toBeGreaterThanOrEqual(prevWidth - 1e-4);

        // Outer blast ring stays untouched (2.8px fg / 4.8px bk / reticleColor)
        expect(outerFgBand.width).toBeCloseTo(2.8, 4);
        expect(outerBkBand.width).toBeCloseTo(4.8, 4);
        for (const tri of parts.outerFgTris) {
          expect(tri.color).toBe(expectedPreColor);
        }
        for (const tri of parts.tickFgTris) {
          expect(tri.color).toBe(expectedPreColor);
        }

        // Inner countdown ring & warhead cap match expected incandescent terminalColor
        for (const tri of parts.innerFgTris) {
          expect(tri.color, `p=${p} flash=${tier.label} inner ring terminal color`).toBe(expectedColor);
        }
        for (const tri of parts.warheadCapTris) {
          expect(tri.color, `p=${p} flash=${tier.label} warhead cap terminal color`).toBe(expectedColor);
        }

        const currLum = hexLum(expectedColor);
        expect(currLum).toBeGreaterThanOrEqual(prevLum - 1e-12);
        prevWidth = fgBand.width;
        prevLum = currLum;
      }

      // Explicit RED-sensitive verification at p=0.95 and p=1.0 vs p=0.50
      const g95 = new WebGLGraphicsSpy();
      const proj95 = makeMortar({ fuseProgress: 0.95 });
      drawDeliveryProjectile(g95, proj95, tier.visible, tier.intensity, 320);
      const parts95 = extractUnclippedMortarParts(g95.triangles);
      const band95 = measureRingBand(parts95.innerFgTris, proj95.targetX!, proj95.targetY!);
      const bkBand95 = measureRingBand(parts95.innerBackingTris, proj95.targetX!, proj95.targetY!);
      expect(band95.width, `p=0.95 inner width > 2.5px`).toBeGreaterThan(2.5);
      expect(bkBand95.width, `p=0.95 backing width > 4.5px`).toBeGreaterThan(4.5);
      expect(parts95.innerFgTris[0]!.color, `p=0.95 inner color distinct from p=0.50`).not.toBe(
        parts50.innerFgTris[0]!.color,
      );
      expect(parts95.warheadCapTris[0]!.color, `p=0.95 warhead color distinct from p=0.50`).not.toBe(
        parts50.warheadCapTris[0]!.color,
      );
      expect(hexLum(parts95.innerFgTris[0]!.color)).toBeGreaterThan(lum50);

      // Peak endpoint p=1.0 hits exact 3.0px inner ring, 5.0px backing, and exact MORTAR_TERMINAL_* hex
      const g100 = new WebGLGraphicsSpy();
      const proj100 = makeMortar({ fuseProgress: 1.0 });
      drawDeliveryProjectile(g100, proj100, tier.visible, tier.intensity, 320);
      const parts100 = extractUnclippedMortarParts(g100.triangles);
      expect(measureRingBand(parts100.innerFgTris, proj100.targetX!, proj100.targetY!).width).toBeCloseTo(3.0, 4);
      expect(measureRingBand(parts100.innerBackingTris, proj100.targetX!, proj100.targetY!).width).toBeCloseTo(5.0, 4);
      const peakExpected = lerpHex(
        MORTAR_TERMINAL_STEADY_HEX,
        MORTAR_TERMINAL_FLASH_HEX,
        tier.visible ? tier.intensity : 0,
      );
      expect(parts100.innerFgTris[0]!.color).toBe(peakExpected);
      expect(parts100.warheadCapTris[0]!.color).toBe(peakExpected);
    }

    // C0 continuity right across the 0.70 boundary (0.70 -> 0.7001 has < 0.001px jump & <= 1 channel step)
    const g70 = new WebGLGraphicsSpy();
    const g70Eps = new WebGLGraphicsSpy();
    drawDeliveryProjectile(g70, makeMortar({ fuseProgress: 0.7 }), false, 0, 320);
    drawDeliveryProjectile(g70Eps, makeMortar({ fuseProgress: 0.7001 }), false, 0, 320);
    const p70 = extractUnclippedMortarParts(g70.triangles);
    const p70Eps = extractUnclippedMortarParts(g70Eps.triangles);
    const w70 = measureRingBand(p70.innerFgTris, 270, 240).width;
    const w70Eps = measureRingBand(p70Eps.innerFgTris, 270, 240).width;
    expect(Math.abs(w70Eps - w70)).toBeLessThan(1e-3);
    const [r0, g0, b0] = unpackHex(p70.innerFgTris[0]!.color);
    const [r1, g1, b1] = unpackHex(p70Eps.innerFgTris[0]!.color);
    expect(Math.abs(r1 - r0)).toBeLessThanOrEqual(1);
    expect(Math.abs(g1 - g0)).toBeLessThanOrEqual(1);
    expect(Math.abs(b1 - b0)).toBeLessThanOrEqual(1);
  });

  it('2. guarantees 0 float & 0 8-bit luminance inversions across ALL 101 Flash steps x terminalT sweep AND progress [0..1] over dark/light asphalt & 0x0d1015 backing, with WCAG CR >= 4.5:1', () => {
    const darkAsphaltRgb = unpackHex(ASPHALT_DARK_HEX);
    const lightAsphaltRgb = unpackHex(ASPHALT_LIGHT_HEX);
    const darkBackingRgb = unpackHex(DARK_BACKING_HEX);
    const collarRgb = unpackHex(CHASSIS_DARK_HEX);
    const backedDarkAsphaltRgb = blendFloat(darkBackingRgb, GROUND_CUE_BACKING_ALPHA, darkAsphaltRgb);
    const backedLightAsphaltRgb = blendFloat(darkBackingRgb, GROUND_CUE_BACKING_ALPHA, lightAsphaltRgb);

    const surfaces: readonly { readonly name: string; readonly bg: RgbTuple; readonly isActualBacking: boolean }[] = [
      { name: '#25282f', bg: darkAsphaltRgb, isActualBacking: true },
      { name: '#333845', bg: lightAsphaltRgb, isActualBacking: false },
      { name: '#0d1015', bg: darkBackingRgb, isActualBacking: true },
      { name: '#0d1015@0.85/#25282f', bg: backedDarkAsphaltRgb, isActualBacking: true },
      { name: '#0d1015@0.85/#333845', bg: backedLightAsphaltRgb, isActualBacking: true },
      { name: '#11151d', bg: collarRgb, isActualBacking: true },
    ];

    // Sample at worst-case pulse trough (sin = -1 -> pulse01 = 0) so inner ring alpha is minimal
    const troughTimeMs = (0.75 / 1.45) * 1000;

    // 2A. 101-step Flash sweep (0..100%) across terminalT levels (progress 0.50, 0.70, 0.75, 0.85, 0.95, 1.00)
    const sweepProgresses = [0.5, 0.7, 0.75, 0.85, 0.95, 1.0] as const;
    for (const progress of sweepProgresses) {
      const samples: Array<{
        readonly fi: number;
        readonly innerColor: number;
        readonly innerAlpha: number;
        readonly capColor: number;
        readonly capAlpha: number;
      }> = [];

      for (let fi = 0; fi <= 100; fi += 1) {
        const g = new WebGLGraphicsSpy();
        drawDeliveryProjectile(
          g,
          makeMortar({ fuseProgress: progress }),
          fi > 0,
          fi / 100,
          troughTimeMs,
        );
        const parts = extractUnclippedMortarParts(g.triangles);
        const inner = parts.innerFgTris[0]!;
        const cap = parts.warheadCapTris[0]!;
        expect(inner.color).toBe(cap.color);
        samples.push({
          fi,
          innerColor: inner.color,
          innerAlpha: inner.alpha,
          capColor: cap.color,
          capAlpha: cap.alpha,
        });
      }

      // Channel-wise non-decreasing RGB across all 101 Flash steps
      for (let i = 1; i < samples.length; i += 1) {
        const [pr, pg, pb] = unpackHex(samples[i - 1]!.innerColor);
        const [cr, cg, cb] = unpackHex(samples[i]!.innerColor);
        expect(cr, `p=${progress} flash ${i - 1}->${i} dR >= 0`).toBeGreaterThanOrEqual(pr);
        expect(cg, `p=${progress} flash ${i - 1}->${i} dG >= 0`).toBeGreaterThanOrEqual(pg);
        expect(cb, `p=${progress} flash ${i - 1}->${i} dB >= 0`).toBeGreaterThanOrEqual(pb);
        expect(samples[i]!.innerAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.innerAlpha - 1e-12);
        expect(samples[i]!.capAlpha).toBeGreaterThanOrEqual(samples[i - 1]!.capAlpha - 1e-12);
      }

      // 0 float & 0 8-bit luminance inversions + WCAG CR >= 4.5:1 over asphalt & dark backing
      for (const surf of surfaces) {
        const bgLum = rgbLum(surf.bg);
        let prevInnerF = -1;
        let prevInner8 = -1;
        let prevCapF = -1;
        let prevCap8 = -1;

        for (const s of samples) {
          const rgb = unpackHex(s.innerColor);
          const innerF = rgbLum(blendFloat(rgb, s.innerAlpha, surf.bg));
          const inner8 = rgbLum(blend8Bit(rgb, s.innerAlpha, surf.bg));
          const capF = rgbLum(blendFloat(rgb, s.capAlpha, surf.bg));
          const cap8 = rgbLum(blend8Bit(rgb, s.capAlpha, surf.bg));

          expect(innerF, `p=${progress} ${surf.name} flash=${s.fi}% inner float mono`).toBeGreaterThanOrEqual(
            prevInnerF - 1e-12,
          );
          expect(inner8, `p=${progress} ${surf.name} flash=${s.fi}% inner 8-bit mono`).toBeGreaterThanOrEqual(
            prevInner8 - 1e-12,
          );
          expect(capF, `p=${progress} ${surf.name} flash=${s.fi}% cap float mono`).toBeGreaterThanOrEqual(
            prevCapF - 1e-12,
          );
          expect(cap8, `p=${progress} ${surf.name} flash=${s.fi}% cap 8-bit mono`).toBeGreaterThanOrEqual(
            prevCap8 - 1e-12,
          );

          prevInnerF = innerF;
          prevInner8 = inner8;
          prevCapF = capF;
          prevCap8 = cap8;

          // Solid terminal color CR >= 4.5:1 on every surface (incl. bare #333845)
          expect(
            contrastRatio(rgbLum(rgb), bgLum),
            `p=${progress} ${surf.name} flash=${s.fi}% solid CR >= 4.5`,
          ).toBeGreaterThanOrEqual(4.5);

          // Warhead cap composited CR >= 4.5:1 on every surface (incl. bare #333845)
          expect(
            contrastRatio(capF, bgLum),
            `p=${progress} ${surf.name} flash=${s.fi}% warhead cap CR >= 4.5`,
          ).toBeGreaterThanOrEqual(4.5);

          // Inner countdown ring composited CR >= 4.5:1 on its backing surfaces & dark asphalt,
          // and >= 4.5:1 even bare over light #333845 once in terminal lock-on (p >= 0.75)
          if (surf.isActualBacking || progress >= 0.75) {
            expect(
              contrastRatio(innerF, bgLum),
              `p=${progress} ${surf.name} flash=${s.fi}% inner ring CR >= 4.5`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }

    // 2B. Progress sweep [0.00 .. 1.00] in 0.01 increments across Flash tiers: 0 float & 0 8-bit inversions
    for (const flashPct of [0, 1, 25, 50, 75, 99, 100] as const) {
      const flashVisible = flashPct > 0;
      const flashIntensity = flashPct / 100;
      const prevF = surfaces.map(() => -1);
      const prev8 = surfaces.map(() => -1);
      let prevRgb: RgbTuple = [0, 0, 0];

      for (let pi = 0; pi <= 100; pi += 1) {
        const p = pi / 100;
        const g = new WebGLGraphicsSpy();
        drawDeliveryProjectile(g, makeMortar({ fuseProgress: p }), flashVisible, flashIntensity, troughTimeMs);
        const parts = extractUnclippedMortarParts(g.triangles);
        const inner = parts.innerFgTris[0]!;
        const rgb = unpackHex(inner.color);

        if (pi > 0) {
          expect(rgb[0], `flash=${flashPct}% p=${p} dR >= 0`).toBeGreaterThanOrEqual(prevRgb[0]);
          expect(rgb[1], `flash=${flashPct}% p=${p} dG >= 0`).toBeGreaterThanOrEqual(prevRgb[1]);
          expect(rgb[2], `flash=${flashPct}% p=${p} dB >= 0`).toBeGreaterThanOrEqual(prevRgb[2]);
        }
        prevRgb = rgb;

        for (let si = 0; si < surfaces.length; si += 1) {
          const surf = surfaces[si]!;
          const lf = rgbLum(blendFloat(rgb, inner.alpha, surf.bg));
          const l8 = rgbLum(blend8Bit(rgb, inner.alpha, surf.bg));
          expect(lf, `flash=${flashPct}% p=${p} ${surf.name} float progress mono`).toBeGreaterThanOrEqual(
            prevF[si]! - 1e-12,
          );
          expect(l8, `flash=${flashPct}% p=${p} ${surf.name} 8-bit progress mono`).toBeGreaterThanOrEqual(
            prev8[si]! - 1e-12,
          );
          prevF[si] = lf;
          prev8[si] = l8;
        }
      }
    }
  });

  it('3. achieves 100% WebGL + Canvas2D parity and exact 2-Pass (backing + foreground === both) equivalence across pre-terminal & terminal phases', () => {
    const progresses = [0.5, 0.7, 0.85, 0.95, 1.0] as const;
    const passModes: readonly DeliveryProjectilePassMode[] = ['both', 'backing', 'foreground'];

    for (const p of progresses) {
      for (const [flashVisible, flashIntensity] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        const proj = makeMortar({ fuseProgress: p });

        // WebGL vs Canvas2D bit-exact parity across all 3 passModes
        for (const mode of passModes) {
          const wgl = new WebGLGraphicsSpy();
          const c2d = new Canvas2DGraphicsSpy();
          drawDeliveryProjectile(wgl, proj, flashVisible, flashIntensity, 410, undefined, undefined, false, mode);
          drawDeliveryProjectile(
            c2d as unknown as GraphicsLike,
            proj,
            flashVisible,
            flashIntensity,
            410,
            undefined,
            undefined,
            false,
            mode,
          );
          wgl.assertClean(`WebGL p=${p} flash=${flashIntensity} mode=${mode}`);
          c2d.assertClean(`Canvas2D p=${p} flash=${flashIntensity} mode=${mode}`);

          expect(c2d.triangles.length, `Canvas2D vs WebGL tri count p=${p} mode=${mode}`).toBe(
            wgl.triangles.length,
          );
          expect(c2d.triangles.map(stripOrder)).toEqual(wgl.triangles.map(stripOrder));
        }

        // 2-Pass split purity & exact multiset equivalence against 'both'
        const gBoth = new WebGLGraphicsSpy();
        const gBk = new WebGLGraphicsSpy();
        const gFg = new WebGLGraphicsSpy();
        drawDeliveryProjectile(gBoth, proj, flashVisible, flashIntensity, 410, undefined, undefined, false, 'both');
        drawDeliveryProjectile(gBk, proj, flashVisible, flashIntensity, 410, undefined, undefined, false, 'backing');
        drawDeliveryProjectile(gFg, proj, flashVisible, flashIntensity, 410, undefined, undefined, false, 'foreground');

        expect(gBk.triangles.length).toBe(77);
        expect(gFg.triangles.length).toBe(83);
        expect(gBoth.triangles.length).toBe(160);

        for (const tri of gBk.triangles) {
          expect(tri.color === DARK_BACKING_HEX || tri.color === CHASSIS_DARK_HEX).toBe(true);
        }
        for (const tri of gFg.triangles) {
          expect(tri.color).not.toBe(DARK_BACKING_HEX);
        }

        const keyOf = (t: RecordedTri) =>
          `${t.color}|${t.alpha.toFixed(6)}|${t.x0.toFixed(4)},${t.y0.toFixed(4)}|${t.x1.toFixed(4)},${t.y1.toFixed(4)}|${t.x2.toFixed(4)},${t.y2.toFixed(4)}`;
        const combined = [...gBk.triangles, ...gFg.triangles].map(keyOf).sort();
        const bothKeys = gBoth.triangles.map(keyOf).sort();
        expect(combined).toEqual(bothKeys);
      }
    }
  });

  it('4. honors reducedMotion, clipBounds/reticleClipBounds, extreme/NaN/Infinity progress & min blastRadius edge cases, and verifies hoisted zero-GC hot path', () => {
    // 4A. reducedMotion=true freezes pulse bit-identically across arbitrary timestamps during terminal lock-on
    for (const p of [0.85, 0.95, 1.0] as const) {
      const ref = new WebGLGraphicsSpy();
      drawDeliveryProjectile(ref, makeMortar({ fuseProgress: p }), true, 1.0, 0, undefined, undefined, true);
      ref.assertClean(`reducedMotion ref p=${p}`);
      for (const timeMs of [87, 345, 790, 2150]) {
        const cmp = new WebGLGraphicsSpy();
        drawDeliveryProjectile(cmp, makeMortar({ fuseProgress: p }), true, 1.0, timeMs, undefined, undefined, true);
        cmp.assertClean(`reducedMotion p=${p} t=${timeMs}`);
        expect(cmp.triangles.map(stripOrder)).toEqual(ref.triangles.map(stripOrder));
      }
    }

    // 4B. clipBounds & reticleClipBounds constrain widened terminal reticle (3.0px fg / 5.0px bk) strictly inside highway
    const edgeTerminalMortar = makeMortar({
      x: 270,
      y: 838,
      targetX: 52,
      targetY: 76,
      blastRadius: 70,
      fuseProgress: 1.0,
    });
    const gRetBk = new WebGLGraphicsSpy();
    const gRetFg = new WebGLGraphicsSpy();
    const gC2dClip = new Canvas2DGraphicsSpy();
    drawDeliveryProjectile(gRetBk, edgeTerminalMortar, true, 1.0, 250, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'backing');
    drawDeliveryProjectile(gRetFg, edgeTerminalMortar, true, 1.0, 250, LAUNCH_CLIP, HIGHWAY_CLIP, false, 'foreground');
    drawDeliveryProjectile(
      gC2dClip as unknown as GraphicsLike,
      edgeTerminalMortar,
      true,
      1.0,
      250,
      LAUNCH_CLIP,
      HIGHWAY_CLIP,
      false,
      'both',
    );
    gRetBk.assertClean('clipped terminal backing');
    gRetFg.assertClean('clipped terminal foreground');
    gC2dClip.assertClean('clipped terminal Canvas2D');

    for (const spy of [gRetBk, gRetFg]) {
      for (const tri of spy.triangles) {
        const isReticle = Math.max(tri.y0, tri.y1, tri.y2) < 400;
        const clip = isReticle ? HIGHWAY_CLIP : LAUNCH_CLIP;
        for (const x of [tri.x0, tri.x1, tri.x2]) {
          expect(x).toBeGreaterThanOrEqual(clip.minX - 1e-6);
          expect(x).toBeLessThanOrEqual(clip.maxX + 1e-6);
        }
        for (const y of [tri.y0, tri.y1, tri.y2]) {
          expect(y).toBeGreaterThanOrEqual(clip.minY - 1e-6);
          expect(y).toBeLessThanOrEqual(clip.maxY + 1e-6);
        }
      }
    }

    // Invalid reticleClipBounds cleanly skips reticle while keeping terminal warhead cap color on airborne shell
    const gInvRet = new WebGLGraphicsSpy();
    drawDeliveryProjectile(
      gInvRet,
      makeMortar({ fuseProgress: 1.0 }),
      false,
      0,
      250,
      LAUNCH_CLIP,
      { minX: 100, maxX: 50, minY: 0, maxY: 100 },
    );
    gInvRet.assertClean('invalid reticleClipBounds terminal mortar');
    expect(gInvRet.triangles.length).toBe(40); // 17 shell backing + 23 shell foreground, 0 reticle
    expect(gInvRet.triangles[gInvRet.triangles.length - 1]!.color).toBe(MORTAR_TERMINAL_STEADY_HEX);

    // 4C. Edge cases: NaN, ±Infinity, < 0, > 1, alternate fuse fields, and minimum blastRadius=12 (countdownR=4.0)
    const edgeCases: readonly {
      readonly label: string;
      readonly overrides: Partial<DeliveryProjectileSnapshot>;
      readonly expectedW: number;
      readonly expectedColor: number;
    }[] = [
      {
        label: 'fuseProgress=NaN -> fallback 0.5',
        overrides: { fuseProgress: Number.NaN },
        expectedW: 2.0,
        expectedColor: MORTAR_RETICLE_STEADY_HEX,
      },
      {
        label: 'fuseProgress=-Infinity -> clamped 0',
        overrides: { fuseProgress: Number.NEGATIVE_INFINITY },
        expectedW: 2.0,
        expectedColor: MORTAR_RETICLE_STEADY_HEX,
      },
      {
        label: 'fuseProgress=+Infinity -> fallback 0.5 (non-finite)',
        overrides: { fuseProgress: Number.POSITIVE_INFINITY },
        expectedW: 2.0,
        expectedColor: MORTAR_RETICLE_STEADY_HEX,
      },
      {
        label: 'fuseProgress=-0.5 -> clamped 0',
        overrides: { fuseProgress: -0.5 },
        expectedW: 2.0,
        expectedColor: MORTAR_RETICLE_STEADY_HEX,
      },
      {
        label: 'fuseProgress=1.5 -> clamped 1.0',
        overrides: { fuseProgress: 1.5 },
        expectedW: 3.0,
        expectedColor: MORTAR_TERMINAL_STEADY_HEX,
      },
      {
        label: 'mortarProgress=0.85 alias',
        overrides: { fuseProgress: undefined, mortarProgress: 0.85 },
        expectedW: 2.5,
        expectedColor: expectedTerminalColor(0.85, 0),
      },
      {
        label: 'fuseRemainingTicks=1/30 alias (p=29/30)',
        overrides: { fuseProgress: undefined, fuseTicks: 30, fuseRemainingTicks: 1 },
        expectedW: 2.0 + expectedTerminalT(29 / 30),
        expectedColor: expectedTerminalColor(29 / 30, 0),
      },
      {
        label: 'min blastRadius=12 at progress=1.0 (countdownR=4.0 -> innerR>0)',
        overrides: { fuseProgress: 1.0, blastRadius: 12 },
        expectedW: 3.0,
        expectedColor: MORTAR_TERMINAL_STEADY_HEX,
      },
    ];

    for (const ec of edgeCases) {
      const g = new WebGLGraphicsSpy();
      const proj = makeMortar(ec.overrides);
      drawDeliveryProjectile(g, proj, false, 0, 250);
      g.assertClean(ec.label);
      const parts = extractUnclippedMortarParts(g.triangles);
      const fgBand = measureRingBand(parts.innerFgTris, proj.targetX!, proj.targetY!);
      const bkBand = measureRingBand(parts.innerBackingTris, proj.targetX!, proj.targetY!);
      expect(fgBand.innerR, `${ec.label}: fg innerR > 0`).toBeGreaterThan(0);
      expect(bkBand.innerR, `${ec.label}: bk innerR > 0`).toBeGreaterThan(0);
      expect(fgBand.width, `${ec.label}: fg width`).toBeCloseTo(ec.expectedW, 4);
      expect(bkBand.width, `${ec.label}: bk width`).toBeCloseTo(ec.expectedW + GROUND_CUE_BACKING_PAD_PX, 4);
      expect(parts.innerFgTris[0]!.color, `${ec.label}: inner color`).toBe(ec.expectedColor);
      expect(parts.warheadCapTris[0]!.color, `${ec.label}: cap color`).toBe(ec.expectedColor);
    }

    // 4D. Zero-GC & scratch hoist audit on src/render/turretVisuals.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    const hotPathStart = src.indexOf('export function drawDeliveryProjectile(');
    expect(hotPathStart).toBeGreaterThan(-1);
    const hotPath = src.slice(hotPathStart);
    expect(hotPath).not.toMatch(/new\s+[A-Z]/);
    expect(hotPath).not.toMatch(/=>/);
    expect(hotPath).not.toMatch(/\.\s*(strokePath|strokeRect|strokeCircle|fillCircle|arc|fillPath)\s*\(/);
  });
});
