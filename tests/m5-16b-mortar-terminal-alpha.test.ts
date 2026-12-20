import { describe, expect, it } from 'vitest';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class SpyGfx implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this { return this; }
  fillRect(): this { return this; }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ color: this.fillColor, alpha: this.fillAlpha, x0, y0, x1, y1, x2, y2 });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  closePath(): this { return this; }
  fillPath(): this { return this; }
  strokePath(): this { return this; }
}

function makeMortar(fuseProgress: number): DeliveryProjectileSnapshot {
  return {
    x: 270,
    y: 520,
    vx: 0,
    vy: -420,
    radius: 8,
    delivery: 'delayed_mortar',
    weaponId: 'cinderlob',
    targetX: 270,
    targetY: 360,
    blastRadius: 56,
    fuseProgress,
    isCrit: false,
    inRedline: false,
  };
}

function getInnerAndOuterRingAlpha(
  fuseProgress: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): { outerAlpha: number; innerAlpha: number; innerColor: number; triCount: number } {
  const g = new SpyGfx();
  drawDeliveryProjectile(g, makeMortar(fuseProgress), flashVisible, flashIntensity, timeMs, undefined, undefined, reducedMotion, 'foreground');
  // Unclipped delayed_mortar foreground layout:
  // outer ring (20 tris, UNIT_CIRCLE_20 stride 2) + 4 ticks (8 tris) = 28 tris -> inner ring spans indices 28..59 (32 tris, UNIT_CIRCLE_16 stride 1)
  expect(g.triangles.length).toBeGreaterThanOrEqual(80);
  const outer = g.triangles[0]!;
  const inner = g.triangles[28]!;
  return {
    outerAlpha: outer.alpha,
    innerAlpha: inner.alpha,
    innerColor: inner.color,
    triCount: g.triangles.length,
  };
}

function unpackRgb(hex: number): readonly [number, number, number] {
  return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
}

function relLum(rgb: readonly [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

function blendFloat(fg: readonly [number, number, number], a: number, bg: readonly [number, number, number]): readonly [number, number, number] {
  return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a)];
}

function blend8(fg: readonly [number, number, number], a: number, bg: readonly [number, number, number]): readonly [number, number, number] {
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

describe('[M5-16B] cinderlob terminal countdown innerReticleAlpha luminance punch (RED -> GREEN)', () => {
  it('1. stays 100% bit-identical for progress <= 0.70 and smoothly lifts innerReticleAlpha (+0.08*terminalT, <=0.98) so terminal inner ring outshines outer ring across all Flash tiers', () => {
    // Pre-terminal [0.00..0.70] keeps exact baseline innerReticleAlpha (0.82 at flash=0%, 0.88 at flash=100% trough)
    const troughTimeMs = 517.241379; // sin(2*pi*1.45*t) ~= -1 => pulse01 = 0
    for (const p of [0, 0.25, 0.5, 0.7] as const) {
      const f0 = getInnerAndOuterRingAlpha(p, false, 0, troughTimeMs);
      expect(f0.innerAlpha, `p=${p} flash=0% baseline alpha`).toBeCloseTo(0.82, 6);
      const f100 = getInnerAndOuterRingAlpha(p, true, 1, troughTimeMs);
      expect(f100.innerAlpha, `p=${p} flash=100% trough baseline alpha`).toBeCloseTo(0.88, 6);
    }

    // Terminal lock-on (p=1.0): inner ring alpha strictly exceeds outer ring alpha at BOTH flash=0% AND flash=100% (trough & peak)
    const f0End = getInnerAndOuterRingAlpha(1.0, false, 0, troughTimeMs);
    expect(f0End.innerAlpha, 'p=1.0 flash=0% inner alpha = 0.90').toBeCloseTo(0.9, 6);
    expect(f0End.innerAlpha, 'p=1.0 flash=0% inner alpha > outer alpha (0.86)').toBeGreaterThan(f0End.outerAlpha + 0.03);

    const f100TroughEnd = getInnerAndOuterRingAlpha(1.0, true, 1, troughTimeMs);
    expect(f100TroughEnd.innerAlpha, 'p=1.0 flash=100% trough inner alpha = 0.96').toBeCloseTo(0.96, 6);
    expect(f100TroughEnd.innerAlpha).toBeGreaterThan(f100TroughEnd.outerAlpha + 0.05);

    const peakTimeMs = 172.413793; // sin(2*pi*1.45*t) ~= +1 => pulse01 = 1
    const f100PeakEnd = getInnerAndOuterRingAlpha(1.0, true, 1, peakTimeMs);
    expect(f100PeakEnd.innerAlpha, 'p=1.0 flash=100% peak inner alpha = 0.98').toBeCloseTo(0.98, 6);
    expect(f100PeakEnd.innerAlpha).toBeGreaterThan(f100PeakEnd.outerAlpha + 0.015);
  });

  it('2. guarantees 0 float & 0 8-bit luminance inversions across all 101 Flash steps x terminal progress [0.70..1.00] on dark & light asphalt + 0x0d1015 backing, with 0 extra triangles', () => {
    const surfaces = [
      unpackRgb(0x0d1015),
      unpackRgb(0x1e222b),
      unpackRgb(0x333845),
    ] as const;
    const baseTriCount = getInnerAndOuterRingAlpha(0.5, true, 1, 200).triCount;

    for (const reducedMotion of [true, false] as const) {
      const sampleTimeMs = reducedMotion ? 517.241379 : 172.413793; // trough vs peak pulse01
      for (const p of [0.7, 0.75, 0.85, 0.95, 1.0] as const) {
        for (const bg of surfaces) {
          let prevF = -1;
          let prev8 = -1;
          for (let fi = 0; fi <= 100; fi += 1) {
            const r = getInnerAndOuterRingAlpha(p, fi > 0, fi / 100, sampleTimeMs, reducedMotion);
            expect(r.triCount).toBe(baseTriCount);
            const rgb = unpackRgb(r.innerColor);
            const lf = relLum(blendFloat(rgb, r.innerAlpha, bg));
            const l8 = relLum(blend8(rgb, r.innerAlpha, bg));
            expect(lf, `rm=${reducedMotion} p=${p} fi=${fi}% float mono`).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(l8, `rm=${reducedMotion} p=${p} fi=${fi}% 8-bit mono`).toBeGreaterThanOrEqual(prev8 - 1e-12);
            prevF = lf;
            prev8 = l8;
          }
        }
      }
    }
  });
});
