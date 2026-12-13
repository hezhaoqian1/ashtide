import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RecoilTier } from '../src/data/types';
import type { AshlingVisualGraphicsLike } from '../src/render/ashlingVisuals';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import type { GraphicsLike } from '../src/render/turretVisuals';
import {
  OVERHEAT_RECOVERY_BACKING_HEX,
  OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS,
  OVERHEAT_RECOVERY_CORE_FLASH_HEX,
  OVERHEAT_RECOVERY_CORE_STEADY_HEX,
  OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
  OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
  OVERHEAT_RECOVERY_DURATION_MS,
  OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE,
  OverheatRecoveryFxController,
  resolveOverheatRecoveryFlash,
  resolveOverheatRecoveryReducedMotion,
  type MutableOverheatRecoverySnapshot,
  type OverheatRecoveryClipBounds,
  type OverheatRecoveryGraphicsLike,
  type OverheatRecoveryTriggerInput,
} from '../src/render/overheatRecoveryFx';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 & 2.1 SC 2.3.1 Luminance / Contrast Helpers (Float + 8-Bit)
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

const DARK_SURFACES = [
  { label: '#0f172a', hex: 0x0f172a },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1e2027', hex: 0x1e2027 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
] as const;

const CHASSIS_AND_ASPHALT_SURFACES = [
  { label: '#2f343e', hex: 0x2f343e },
  { label: '#333845', hex: 0x333845 },
  { label: '#25282f', hex: 0x25282f },
  { label: '#181c23', hex: 0x181c23 },
] as const;

const HIGHWAY_BOUNDS: OverheatRecoveryClipBounds = {
  minX: 50,
  maxX: 490,
  minY: 74,
  maxY: 940,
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

function blendRgbFloat(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blendFloat(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  return blendRgbFloat(unpackHex(fgHex), alpha, unpackHex(bgHex));
}

function blend8Bit(fgHex: number, alpha: number, bgHex: number): RgbTuple {
  const blended = blendFloat(fgHex, alpha, bgHex);
  return [Math.round(blended[0]), Math.round(blended[1]), Math.round(blended[2])];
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

function directDeltaLumFloat(fgHex: number, alpha: number, bgHex: number): number {
  return Math.abs(rgbLum(blendFloat(fgHex, alpha, bgHex)) - rgbLum(unpackHex(bgHex)));
}

function directDeltaLum8Bit(fgHex: number, alpha: number, bgHex: number): number {
  return Math.abs(rgbLum(blend8Bit(fgHex, alpha, bgHex)) - rgbLum(unpackHex(bgHex)));
}

// ---------------------------------------------------------------------------
// Recording Graphics Spy (WebGL fillTriangle vs Canvas2D beginPath..fillPath)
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

class RecordingRecoveryGraphics implements OverheatRecoveryGraphicsLike {
  public readonly shapes: RecordedShape[] = [];
  public fillStyleCalls = 0;
  public lineStyleCalls = 0;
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

  constructor(mode: 'webgl' | 'canvas2d') {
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

  public lineStyle(lineWidth: number, color: number, alpha = 1): this {
    this.lineStyleCalls += 1;
    this.checkFinite(lineWidth, color, alpha);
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
// Geometry & Assertion Helpers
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

function makeInput(
  overrides: Partial<OverheatRecoveryTriggerInput> = {},
): OverheatRecoveryTriggerInput {
  return {
    x: 270,
    y: 860,
    angle: -Math.PI * 0.5,
    barrelLength: 34,
    recoilTier: 'medium',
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

function isStrictlyConvex(vertices: readonly RecordedVertex[]): boolean {
  const n = vertices.length;
  if (n < 3) {
    return false;
  }
  let sign = 0;
  for (let i = 0; i < n; i += 1) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % n]!;
    const c = vertices[(i + 2) % n]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) <= 1e-6) {
      return false;
    }
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) {
      sign = s;
    } else if (sign !== s) {
      return false;
    }
  }
  return true;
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

function assertAllVerticesStrictlyInsideClip(
  shapes: readonly RecordedShape[],
  bounds: OverheatRecoveryClipBounds,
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
      // Exact boundary assertions with ZERO 1e-4 tolerance slack
      expect(pt.x, `${label} shape[${i}].v[${v}].x >= minX`).toBeGreaterThanOrEqual(bounds.minX);
      expect(pt.x, `${label} shape[${i}].v[${v}].x <= maxX`).toBeLessThanOrEqual(bounds.maxX);
      expect(pt.y, `${label} shape[${i}].v[${v}].y >= minY`).toBeGreaterThanOrEqual(bounds.minY);
      expect(pt.y, `${label} shape[${i}].v[${v}].y <= maxY`).toBeLessThanOrEqual(bounds.maxY);
    }
  }
}

function centroidLocal(
  shape: RecordedShape,
  cx: number,
  cy: number,
  angle: number,
): { readonly f: number; readonly l: number } {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const perpX = -sin;
  const perpY = cos;
  let sumF = 0;
  let sumL = 0;
  for (let i = 0; i < shape.vertices.length; i += 1) {
    const v = shape.vertices[i]!;
    const dx = v.x - cx;
    const dy = v.y - cy;
    sumF += dx * cos + dy * sin;
    sumL += dx * perpX + dy * perpY;
  }
  return {
    f: sumF / shape.vertices.length,
    l: sumL / shape.vertices.length,
  };
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('OverheatRecoveryFxController', () => {
  describe('1. Constants, 260ms lifecycle, zero-GC single-slot & getSnapshot(out?)', () => {
    it('exports exact canonical constants and runs deterministic 260ms lifecycle with monotonic decay', () => {
      expect(OVERHEAT_RECOVERY_DURATION_MS).toBe(260);
      expect(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS).toBe(340);
      expect(OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE).toBe(0.15);
      expect(OVERHEAT_RECOVERY_BACKING_HEX).toBe(0x0f172a);
      expect(OVERHEAT_RECOVERY_CYAN_STEADY_HEX).toBe(0x38bdf8);
      expect(OVERHEAT_RECOVERY_CYAN_FLASH_HEX).toBe(0x7dd3fc);
      expect(OVERHEAT_RECOVERY_CORE_STEADY_HEX).toBe(0x7dd3fc);
      expect(OVERHEAT_RECOVERY_CORE_FLASH_HEX).toBe(0xe0f2fe);

      const ctrl = new OverheatRecoveryFxController();
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(0);
      expect(ctrl.getSnapshot()).toBeNull();

      // Scratch snapshot returns null when inactive without throwing
      const scratch: MutableOverheatRecoverySnapshot = {
        x: -1,
        y: -1,
        angle: 0,
        barrelLength: 0,
        recoilTier: 'light',
        bright: false,
        elapsedMs: -1,
        durationMs: 0,
        progress: -1,
      };
      expect(ctrl.getSnapshot(scratch)).toBeNull();

      expect(ctrl.trigger(makeInput({ barrelLength: 40, recoilTier: 'heavy' }))).toBe(true);
      expect(ctrl.isActive()).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(340);

      // Zero-GC caller-supplied scratch snapshot populates in-place and returns exact ref
      const snapRef = ctrl.getSnapshot(scratch);
      expect(snapRef).toBe(scratch);
      expect(scratch).toEqual({
        x: 270,
        y: 860,
        angle: -Math.PI * 0.5,
        barrelLength: 40,
        recoilTier: 'heavy',
        bright: true,
        elapsedMs: 0,
        durationMs: 260,
        progress: 0,
      });

      const sampleCyanAlpha = (): number => {
        const g = new RecordingRecoveryGraphics('webgl');
        ctrl.render(g, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        const cyan = g.shapes.find((s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX);
        return cyan ? cyan.alpha : 0;
      };

      const a0 = sampleCyanAlpha();
      ctrl.update(65);
      expect(ctrl.getSnapshot()!.elapsedMs).toBe(65);
      expect(ctrl.getSnapshot()!.progress).toBeCloseTo(0.25, 8);
      const a1 = sampleCyanAlpha();

      ctrl.update(65);
      const a2 = sampleCyanAlpha();

      ctrl.update(65);
      const a3 = sampleCyanAlpha();

      ctrl.update(65); // total = 260ms -> expires cleanly
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getSnapshot()).toBeNull();
      expect(ctrl.getSnapshot(scratch)).toBeNull();
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);
      const a4 = sampleCyanAlpha();

      expect(a0).toBeGreaterThan(a1);
      expect(a1).toBeGreaterThan(a2);
      expect(a2).toBeGreaterThan(a3);
      expect(a3).toBeGreaterThan(0);
      expect(a4).toBe(0);

      ctrl.clear();
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(0);
    });

    it('reuses a single pre-allocated slot reference with zero steady-state allocations across churn', () => {
      const ctrl = new OverheatRecoveryFxController();
      const originalSlotRef = (ctrl as unknown as { slot: object }).slot;

      const noopWebGL: OverheatRecoveryGraphicsLike = {
        fillStyle: () => undefined,
        fillTriangle: () => undefined,
      };
      const noopCanvas2D: OverheatRecoveryGraphicsLike = {
        fillStyle: () => undefined,
        beginPath: () => undefined,
        moveTo: () => undefined,
        lineTo: () => undefined,
        closePath: () => undefined,
        fillPath: () => undefined,
      };

      const inputScratch: {
        x: number;
        y: number;
        angle: number;
        barrelLength: number;
        recoilTier: RecoilTier;
      } = {
        x: 270,
        y: 860,
        angle: -Math.PI * 0.5,
        barrelLength: 34,
        recoilTier: 'medium',
      };
      const snapScratch: MutableOverheatRecoverySnapshot = {
        x: 0,
        y: 0,
        angle: 0,
        barrelLength: 34,
        recoilTier: 'medium',
        bright: true,
        elapsedMs: 0,
        durationMs: 260,
        progress: 0,
      };
      const tiers: readonly RecoilTier[] = ['light', 'medium', 'heavy'];

      for (let i = 0; i < 500; i += 1) {
        inputScratch.x = 180 + (i % 180);
        inputScratch.y = 700 + (i % 160);
        inputScratch.angle = -Math.PI * 0.5 + ((i % 9) - 4) * 0.08;
        inputScratch.barrelLength = 24 + (i % 24);
        inputScratch.recoilTier = tiers[i % 3]!;
        if (i % 4 === 0) {
          ctrl.trigger(inputScratch);
        }
        ctrl.tickBrightCooldown(16);
        ctrl.update(16, false);
        const snap = ctrl.getSnapshot(snapScratch);
        if (snap !== null) {
          expect(snap).toBe(snapScratch);
        }
        ctrl.render(noopWebGL, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        ctrl.render(noopCanvas2D, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      }

      expect((ctrl as unknown as { slot: object }).slot).toBe(originalSlotRef);
    });
  });

  describe('2. Coordinated 3-layer pneumatic geometry, inward snap, outward vent/ring & zero internal overlap', () => {
    it('snaps barrel-lock collar chevrons inward while expanding lateral purge wedges & 16-segment chassis ring outward', () => {
      const ctrl = new OverheatRecoveryFxController();
      const input = makeInput({ x: 270, y: 820, angle: -Math.PI * 0.5, barrelLength: 34 });
      ctrl.trigger(input);

      const sampleMetrics = () => {
        const g = new RecordingRecoveryGraphics('canvas2d');
        ctrl.render(g, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        const cyanPolys = g.shapes.filter((s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX);
        // 16 ring segments + 4 collar chevron wings + 2 lateral purge wedges = 22 quads
        expect(cyanPolys).toHaveLength(22);

        const ringPolys = cyanPolys.slice(0, 16);
        const collarPolys = cyanPolys.slice(16, 20);
        const ventPolys = cyanPolys.slice(20, 22);

        // Mean radial distance of 16-segment ring from turret pivot
        let ringRadiusSum = 0;
        for (const seg of ringPolys) {
          const c = centroidLocal(seg, input.x, input.y, input.angle);
          ringRadiusSum += Math.hypot(c.f, c.l);
        }
        const meanRingRadius = ringRadiusSum / ringPolys.length;

        // Collar chevron inner apexes (vertex[0] of wings 0 and 2) on +perp and -perp
        const rightApex = centroidLocal(
          { ...collarPolys[0]!, vertices: [collarPolys[0]!.vertices[0]!] },
          input.x,
          input.y,
          input.angle,
        );
        const leftApex = centroidLocal(
          { ...collarPolys[2]!, vertices: [collarPolys[2]!.vertices[0]!] },
          input.x,
          input.y,
          input.angle,
        );
        expect(rightApex.l).toBeGreaterThan(0);
        expect(leftApex.l).toBeLessThan(0);
        expect(Math.abs(rightApex.l)).toBeCloseTo(Math.abs(leftApex.l), 5);

        // Lateral cold-vent purge wedges symmetric on +/-perp
        const rightVent = centroidLocal(ventPolys[0]!, input.x, input.y, input.angle);
        const leftVent = centroidLocal(ventPolys[1]!, input.x, input.y, input.angle);
        expect(rightVent.l).toBeGreaterThan(0);
        expect(leftVent.l).toBeLessThan(0);
        expect(Math.abs(rightVent.l)).toBeCloseTo(Math.abs(leftVent.l), 5);
        // Clear of muzzle tip (f = 34) and highway center
        expect(rightVent.f).toBeLessThan(10);

        return {
          meanRingRadius,
          collarApexAbsL: Math.abs(rightApex.l),
          ventCentroidAbsL: Math.abs(rightVent.l),
        };
      };

      const m0 = sampleMetrics();
      ctrl.update(45);
      const m1 = sampleMetrics();
      ctrl.update(55); // elapsed = 100ms
      const m2 = sampleMetrics();
      ctrl.update(60); // elapsed = 160ms
      const m3 = sampleMetrics();

      // Collar chevrons snap INWARD monotonically toward barrel flanks (|l| shrinks!)
      expect(m0.collarApexAbsL).toBeGreaterThan(m1.collarApexAbsL);
      expect(m1.collarApexAbsL).toBeGreaterThan(m2.collarApexAbsL);
      expect(m2.collarApexAbsL).toBeGreaterThan(7); // never crosses barrel centerline

      // Lateral purge wedges stream OUTWARD along +/-perp
      expect(m0.ventCentroidAbsL).toBeLessThan(m1.ventCentroidAbsL);
      expect(m1.ventCentroidAbsL).toBeLessThan(m2.ventCentroidAbsL);
      expect(m2.ventCentroidAbsL).toBeLessThan(m3.ventCentroidAbsL);

      // Chassis cool-ready ring expands OUTWARD around turret base without obstructing highway
      expect(m0.meanRingRadius).toBeLessThan(m1.meanRingRadius);
      expect(m1.meanRingRadius).toBeLessThan(m2.meanRingRadius);
      expect(m2.meanRingRadius).toBeLessThan(m3.meanRingRadius);
      expect(m3.meanRingRadius).toBeLessThan(30);
    });

    it('guarantees strict convexity and zero internal SAT self-overlap across all tiers, barrelLengths & frames', () => {
      const tiers: readonly RecoilTier[] = ['light', 'medium', 'heavy'];
      const barrelLengths = [20, 34, 48] as const;
      const elapsedSteps = [0, 35, 85, 150, 215] as const;
      const areasByTier: number[] = [];

      for (const recoilTier of tiers) {
        for (const barrelLength of barrelLengths) {
          const ctrl = new OverheatRecoveryFxController();
          ctrl.trigger(makeInput({ x: 270, y: 780, barrelLength, recoilTier }));

          let prevElapsed = 0;
          for (const targetMs of elapsedSteps) {
            if (targetMs > prevElapsed) {
              ctrl.update(targetMs - prevElapsed);
              prevElapsed = targetMs;
            }
            const g = new RecordingRecoveryGraphics('canvas2d');
            ctrl.render(g, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

            const cyanPolys = g.shapes.filter((s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX);
            const corePolys = g.shapes.filter((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX);
            expect(cyanPolys).toHaveLength(22);
            expect(corePolys).toHaveLength(6);

            if (barrelLength === 34 && targetMs === 0) {
              areasByTier.push(totalArea(cyanPolys));
            }

            // Every cyan polygon is strictly convex and strictly non-overlapping with every other cyan polygon
            for (let i = 0; i < cyanPolys.length; i += 1) {
              expect(
                isStrictlyConvex(cyanPolys[i]!.vertices),
                `cyan convex ${recoilTier} L=${barrelLength} t=${targetMs} #${i}`,
              ).toBe(true);
              for (let j = i + 1; j < cyanPolys.length; j += 1) {
                expect(
                  polygonsStrictlyOverlap(cyanPolys[i]!.vertices, cyanPolys[j]!.vertices),
                  `cyan non-overlap ${recoilTier} L=${barrelLength} t=${targetMs} #${i}/#${j}`,
                ).toBe(false);
              }
            }

            // Every core polygon is strictly convex and strictly non-overlapping with every other core polygon
            for (let i = 0; i < corePolys.length; i += 1) {
              expect(
                isStrictlyConvex(corePolys[i]!.vertices),
                `core convex ${recoilTier} L=${barrelLength} t=${targetMs} #${i}`,
              ).toBe(true);
              for (let j = i + 1; j < corePolys.length; j += 1) {
                expect(
                  polygonsStrictlyOverlap(corePolys[i]!.vertices, corePolys[j]!.vertices),
                  `core non-overlap ${recoilTier} L=${barrelLength} t=${targetMs} #${i}/#${j}`,
                ).toBe(false);
              }
            }
          }
        }
      }

      // Footprint scales cleanly light < medium < heavy
      expect(areasByTier[0]!).toBeLessThan(areasByTier[1]!);
      expect(areasByTier[1]!).toBeLessThan(areasByTier[2]!);

      // Larger barrelLength shifts barrel-lock collar chevrons forward along the barrel axis
      const shortCtrl = new OverheatRecoveryFxController();
      const longCtrl = new OverheatRecoveryFxController();
      shortCtrl.trigger(makeInput({ x: 270, y: 780, angle: -Math.PI * 0.5, barrelLength: 24 }));
      longCtrl.trigger(makeInput({ x: 270, y: 780, angle: -Math.PI * 0.5, barrelLength: 48 }));
      const gShort = new RecordingRecoveryGraphics('canvas2d');
      const gLong = new RecordingRecoveryGraphics('canvas2d');
      shortCtrl.render(gShort, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      longCtrl.render(gLong, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      const shortCollar = gShort.shapes.filter(
        (s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
      )[16]!;
      const longCollar = gLong.shapes.filter(
        (s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
      )[16]!;
      const shortF = centroidLocal(shortCollar, 270, 780, -Math.PI * 0.5).f;
      const longF = centroidLocal(longCollar, 270, 780, -Math.PI * 0.5).f;
      expect(longF).toBeGreaterThan(shortF + 8);
    });
  });

  describe('3. WCAG 2.1 SC 2.3.1 340ms cooldown, tickBrightCooldown & !bright DeltaL < 0.085', () => {
    it('enforces 340ms bright cooldown, caps !bright at <= 0.15x (<= 0.14 alpha) with DeltaL < 0.085 and zero white-hot highlight, and drains via tickBrightCooldown', () => {
      const ctrl = new OverheatRecoveryFxController();

      // 1st trigger acquires bright=true and arms 340ms cooldown (<= 2.94 Hz < 3.0 Hz)
      expect(ctrl.trigger(makeInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(340);

      const gBrightOn = new RecordingRecoveryGraphics('canvas2d');
      const gBrightOff = new RecordingRecoveryGraphics('canvas2d');
      ctrl.render(gBrightOn, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      ctrl.render(gBrightOff, HIGHWAY_BOUNDS, makeAccessibility(false, 0));
      const brightOnCyanAlpha = gBrightOn.shapes.find(
        (s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
      )!.alpha;
      const brightOffCyanAlpha = gBrightOff.shapes.find(
        (s) => s.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
      )!.alpha;

      // Advance 260ms -> active cue expires, 80ms bright cooldown still remaining
      ctrl.update(260);
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);

      // Re-trigger within 340ms refractory window -> bright=false (throttled)
      expect(ctrl.trigger(makeInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);

      for (const a11y of [DEFAULT_ACCESSIBILITY, makeAccessibility(false, 0)]) {
        const gThrotWebGL = new RecordingRecoveryGraphics('webgl');
        const gThrotC2D = new RecordingRecoveryGraphics('canvas2d');
        ctrl.render(gThrotWebGL, HIGHWAY_BOUNDS, a11y);
        ctrl.render(gThrotC2D, HIGHWAY_BOUNDS, a11y);

        // Pass 1 (dark backing) and Pass 3 (core highlight) strictly omitted on !bright (R44/R74) -> strictly 1 pass (unbacked steady cyan)
        expect(gThrotC2D.shapes).toHaveLength(22);
        expect(gThrotWebGL.shapes).toHaveLength(44);
        expect(gThrotC2D.fillStyleCalls).toBe(1);
        expect(gThrotWebGL.fillStyleCalls).toBe(1);

        // Zero dark backing, flash cyan, or white-hot core emitted in !bright
        expect(
          gThrotC2D.shapes.some(
            (s) =>
              s.color === OVERHEAT_RECOVERY_BACKING_HEX ||
              s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX ||
              s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX ||
              s.color === OVERHEAT_RECOVERY_CORE_STEADY_HEX,
          ),
        ).toBe(false);
        expect(
          gThrotWebGL.shapes.some((s) => s.color === OVERHEAT_RECOVERY_BACKING_HEX),
        ).toBe(false);

        const throtCyan = gThrotC2D.shapes.find(
          (s) => s.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
        )!;
        expect(throtCyan).toBeDefined();
        expect(throtCyan.alpha).toBeLessThanOrEqual(0.14);
        expect(throtCyan.alpha / brightOffCyanAlpha).toBeCloseTo(
          OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE,
          6,
        );
        expect(throtCyan.alpha / brightOnCyanAlpha).toBeLessThanOrEqual(
          OVERHEAT_RECOVERY_THROTTLED_ALPHA_SCALE,
        );

        // Every individual primitive AND composite stack with throttled impactRing (0xd4a56a @ 0.15) clears DeltaL < 0.085 (< 0.09)
        for (const surf of DARK_SURFACES) {
          for (const shape of gThrotC2D.shapes) {
            const dLF = directDeltaLumFloat(shape.color, shape.alpha, surf.hex);
            const dL8 = directDeltaLum8Bit(shape.color, shape.alpha, surf.hex);
            expect(
              dLF,
              `!bright float ΔL vs ${surf.label} color=0x${shape.color.toString(16)}`,
            ).toBeLessThan(0.085);
            expect(
              dL8,
              `!bright 8-bit ΔL vs ${surf.label} color=0x${shape.color.toString(16)}`,
            ).toBeLessThan(0.085);
          }

          // Composite pixel luminance delta (unbacked throttled cyan + throttled impactRing 0xd4a56a @ 0.15) also strictly < 0.085
          const bgRgb = unpackHex(surf.hex);
          const bgLum = rgbLum(bgRgb);
          const afterCyan = blendRgbFloat(
            unpackHex(throtCyan.color),
            throtCyan.alpha,
            bgRgb,
          );
          const afterStackedRing = blendRgbFloat(unpackHex(0xd4a56a), 0.15, afterCyan);
          expect(Math.abs(rgbLum(afterStackedRing) - bgLum)).toBeLessThan(0.085);
        }
      }

      // reset(true) clears active slot while preserving 340ms bright cooldown; non-boolean 'true' fails closed to false
      expect(ctrl.isActive()).toBe(true);
      expect(ctrl.hasActiveBrightCooldown()).toBe(true);
      ctrl.reset(true);
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.hasActiveBrightCooldown()).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);
      ctrl.notifyExternalBrightBurst(240);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(240);
      ctrl.notifyExternalBrightBurst(100); // monotonic: never lowers existing cooldown
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(240);
      ctrl.notifyExternalBrightBurst(Number.NaN);
      ctrl.notifyExternalBrightBurst(Number.POSITIVE_INFINITY);
      ctrl.notifyExternalBrightBurst(-50);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(240);
      ctrl.notifyExternalBrightBurst(9999); // clamped to 340ms max
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      ctrl.reset('true' as unknown as boolean);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(0);
      expect(ctrl.hasActiveBrightCooldown()).toBe(false);

      // Re-arm and restore 80ms remaining cooldown to verify update(dt, false) + tickBrightCooldown flow
      ctrl.notifyExternalBrightBurst(80);
      expect(ctrl.trigger(makeInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);

      // update(dt, false) advances active cue WITHOUT draining bright cooldown
      ctrl.update(260, false);
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(80);

      // tickBrightCooldown drains remaining cooldown even while controller is inactive
      ctrl.tickBrightCooldown(50);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(30);
      ctrl.tickBrightCooldown(30);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(0);

      // Next trigger regains bright=true and re-arms full 340ms cooldown
      expect(ctrl.trigger(makeInput())).toBe(true);
      expect(ctrl.getSnapshot()!.bright).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(340);
    });
  });

  describe('4. WCAG >= 4.5:1 contrast, strict 0%..100% float+8bit monotonicity & Flash-OFF steady safety', () => {
    it('enforces channel-wise steady <= flash, >= 4.5:1 vs #2f343e & #333845 at Flash-OFF onset, zero 0xe0f2fe at Flash-OFF, and strict 0%..100% monotonicity', () => {
      // Channel-wise steady <= flash invariant
      const cyanS = unpackHex(OVERHEAT_RECOVERY_CYAN_STEADY_HEX);
      const cyanF = unpackHex(OVERHEAT_RECOVERY_CYAN_FLASH_HEX);
      const coreS = unpackHex(OVERHEAT_RECOVERY_CORE_STEADY_HEX);
      const coreF = unpackHex(OVERHEAT_RECOVERY_CORE_FLASH_HEX);
      for (let ch = 0; ch < 3; ch += 1) {
        expect(cyanF[ch]!).toBeGreaterThanOrEqual(cyanS[ch]!);
        expect(coreF[ch]!).toBeGreaterThanOrEqual(coreS[ch]!);
      }

      const tiers = [
        { label: '0%', flashEnabled: false, flashIntensity: 0 },
        { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
        { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
        { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
        { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
        { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
        { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
      ] as const;

      const elapsedSamples = [0, 60, 120, 180] as const;

      for (const elapsedMs of elapsedSamples) {
        const ctrl = new OverheatRecoveryFxController();
        ctrl.trigger(makeInput());
        if (elapsedMs > 0) {
          ctrl.update(elapsedMs);
        }

        const cyanSamples: Array<{ label: string; color: number; alpha: number }> = [];
        const coreSamples: Array<{ label: string; color: number; alpha: number }> = [];

        let refVertices: readonly (readonly RecordedVertex[])[] | null = null;

        for (const tier of tiers) {
          const wg = new RecordingRecoveryGraphics('webgl');
          const c2d = new RecordingRecoveryGraphics('canvas2d');
          const a11y = makeAccessibility(tier.flashEnabled, tier.flashIntensity);
          ctrl.render(wg, HIGHWAY_BOUNDS, a11y);
          ctrl.render(c2d, HIGHWAY_BOUNDS, a11y);

          // Exact WebGL / Canvas2D pass parity
          expect(wg.fillStyleCalls).toBe(3);
          expect(c2d.fillStyleCalls).toBe(3);
          expect(c2d.shapes).toHaveLength(50);
          expect(wg.shapes).toHaveLength(100);

          // Flash-OFF..Flash-ON geometry is 100% steady (zero flash-induced geometric strobe)
          const c2dVerts = c2d.shapes.map((s) => s.vertices);
          if (refVertices === null) {
            refVertices = c2dVerts;
          } else {
            expect(c2dVerts).toEqual(refVertices);
          }

          // Pass 1 = shapes[0..21] backing, Pass 2 = shapes[22..43] cyan, Pass 3 = shapes[44..49] core
          const cyanShapeC2D = c2d.shapes[22]!;
          const coreShapeC2D = c2d.shapes[44]!;
          const cyanShapeWG = wg.shapes[44]!;
          const coreShapeWG = wg.shapes[88]!;

          expect(cyanShapeC2D.color).toBe(cyanShapeWG.color);
          expect(cyanShapeC2D.alpha).toBeCloseTo(cyanShapeWG.alpha, 8);
          expect(coreShapeC2D.color).toBe(coreShapeWG.color);
          expect(coreShapeC2D.alpha).toBeCloseTo(coreShapeWG.alpha, 8);

          if (!tier.flashEnabled) {
            expect(cyanShapeC2D.color).toBe(OVERHEAT_RECOVERY_CYAN_STEADY_HEX);
            expect(coreShapeC2D.color).toBe(OVERHEAT_RECOVERY_CORE_STEADY_HEX);
            // Flash-OFF strictly NEVER emits high-white core 0xe0f2fe
            expect(c2d.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(
              false,
            );
            expect(wg.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
          } else if (tier.flashIntensity === 1.0) {
            expect(cyanShapeC2D.color).toBe(OVERHEAT_RECOVERY_CYAN_FLASH_HEX);
            expect(coreShapeC2D.color).toBe(OVERHEAT_RECOVERY_CORE_FLASH_HEX);
          }

          cyanSamples.push({ label: tier.label, color: cyanShapeC2D.color, alpha: cyanShapeC2D.alpha });
          coreSamples.push({ label: tier.label, color: coreShapeC2D.color, alpha: coreShapeC2D.alpha });
        }

        // At onset (elapsedMs === 0), Flash-OFF steady cyan & core clear WCAG >= 4.5:1 (float & 8-bit)
        // against #2f343e turret chassis and #333845 asphalt line (and darker surfaces)
        if (elapsedMs === 0) {
          for (const surf of CHASSIS_AND_ASPHALT_SURFACES) {
            const cyanOff = cyanSamples[0]!;
            const coreOff = coreSamples[0]!;
            expect(
              blendedContrastFloat(cyanOff.color, cyanOff.alpha, surf.hex),
              `cyan Flash-OFF float CR vs ${surf.label}`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              blendedContrast8Bit(cyanOff.color, cyanOff.alpha, surf.hex),
              `cyan Flash-OFF 8-bit CR vs ${surf.label}`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              blendedContrastFloat(coreOff.color, coreOff.alpha, surf.hex),
              `core Flash-OFF float CR vs ${surf.label}`,
            ).toBeGreaterThanOrEqual(4.5);
            expect(
              blendedContrast8Bit(coreOff.color, coreOff.alpha, surf.hex),
              `core Flash-OFF 8-bit CR vs ${surf.label}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }

        // Strict float & 8-bit luminance monotonicity across 0%..100% AND 100% > 0%
        for (const [passName, samples] of [
          ['cyan', cyanSamples],
          ['core', coreSamples],
        ] as const) {
          for (const surf of DARK_SURFACES) {
            let prevF = -1;
            let prev8 = -1;
            for (const sample of samples) {
              const lumF = rgbLum(blendFloat(sample.color, sample.alpha, surf.hex));
              const lum8 = rgbLum(blend8Bit(sample.color, sample.alpha, surf.hex));
              if (prevF >= 0) {
                expect(
                  lumF,
                  `${passName} float mono t=${elapsedMs} ${surf.label} @ ${sample.label}`,
                ).toBeGreaterThanOrEqual(prevF - 1e-12);
                expect(
                  lum8,
                  `${passName} 8-bit mono t=${elapsedMs} ${surf.label} @ ${sample.label}`,
                ).toBeGreaterThanOrEqual(prev8 - 1e-12);
              }
              prevF = lumF;
              prev8 = lum8;
            }
            const firstF = rgbLum(blendFloat(samples[0]!.color, samples[0]!.alpha, surf.hex));
            const lastF = rgbLum(
              blendFloat(
                samples[samples.length - 1]!.color,
                samples[samples.length - 1]!.alpha,
                surf.hex,
              ),
            );
            expect(lastF).toBeGreaterThan(firstF);
          }
        }
      }
    });

    it('keeps Flash-OFF completely invariant to flashIntensity and applies gentle 2.5 -> 1.0 clamp', () => {
      const ctrl = new OverheatRecoveryFxController();
      ctrl.trigger(makeInput());

      for (const mode of ['webgl', 'canvas2d'] as const) {
        const off0 = new RecordingRecoveryGraphics(mode);
        const off1 = new RecordingRecoveryGraphics(mode);
        const offHigh = new RecordingRecoveryGraphics(mode);
        const on0 = new RecordingRecoveryGraphics(mode);
        const on1 = new RecordingRecoveryGraphics(mode);
        const on25 = new RecordingRecoveryGraphics(mode);
        const nullA11y = new RecordingRecoveryGraphics(mode);
        const undefA11y = new RecordingRecoveryGraphics(mode);

        ctrl.render(off0, HIGHWAY_BOUNDS, makeAccessibility(false, 0));
        ctrl.render(off1, HIGHWAY_BOUNDS, makeAccessibility(false, 1.0));
        ctrl.render(offHigh, HIGHWAY_BOUNDS, makeAccessibility(false, 2.5));
        ctrl.render(on0, HIGHWAY_BOUNDS, makeAccessibility(true, 0));
        ctrl.render(on1, HIGHWAY_BOUNDS, makeAccessibility(true, 1.0));
        ctrl.render(on25, HIGHWAY_BOUNDS, makeAccessibility(true, 2.5));
        ctrl.render(nullA11y, HIGHWAY_BOUNDS, null);
        ctrl.render(undefA11y, HIGHWAY_BOUNDS, undefined);

        expect(off1.shapes).toEqual(off0.shapes);
        expect(offHigh.shapes).toEqual(off0.shapes);
        expect(on0.shapes).toEqual(off0.shapes);
        expect(nullA11y.shapes).toEqual(off0.shapes);
        expect(undefA11y.shapes).toEqual(off0.shapes);
        expect(on25.shapes).toEqual(on1.shapes);
      }
    });

    it('freezes snapping and expansion to steady seated lock geometry with zero oscillation under reducedMotion === true', () => {
      expect(resolveOverheatRecoveryReducedMotion(null)).toBe(false);
      expect(resolveOverheatRecoveryReducedMotion(undefined)).toBe(false);
      expect(
        resolveOverheatRecoveryReducedMotion('true' as unknown as AccessibilitySettings),
      ).toBe(false);
      expect(
        resolveOverheatRecoveryReducedMotion({
          reducedMotion: 'true' as unknown as boolean,
        }),
      ).toBe(false);
      expect(resolveOverheatRecoveryReducedMotion({ reducedMotion: false })).toBe(false);
      expect(resolveOverheatRecoveryReducedMotion({ reducedMotion: true })).toBe(true);

      const rmA11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        reducedMotion: true,
      };
      const normalA11y: AccessibilitySettings = {
        ...DEFAULT_ACCESSIBILITY,
        reducedMotion: false,
      };

      const tiers: readonly RecoilTier[] = ['light', 'medium', 'heavy'];
      const elapsedSteps = [0, 45, 100, 160, 215] as const;

      for (const recoilTier of tiers) {
        const ctrl = new OverheatRecoveryFxController();
        ctrl.trigger(makeInput({ x: 270, y: 820, barrelLength: 34, recoilTier }));

        let refWebglVerts: readonly (readonly RecordedVertex[])[] | null = null;
        let refC2dVerts: readonly (readonly RecordedVertex[])[] | null = null;
        let prevAlpha = Number.POSITIVE_INFINITY;

        // At t=0, normal mode collar starts open (|l| ~ 23) whereas reducedMotion starts seated (|l| ~ 11.2)
        // R114-3: reducedMotion === true also suppresses flashEnabled=true to steady Flash-OFF colors (0 white-hot flash)
        const gNormal0 = new RecordingRecoveryGraphics('canvas2d');
        const gRm0 = new RecordingRecoveryGraphics('canvas2d');
        ctrl.render(gNormal0, HIGHWAY_BOUNDS, normalA11y);
        ctrl.render(gRm0, HIGHWAY_BOUNDS, rmA11y);
        const normalCollar0 = gNormal0.shapes.filter(
          (s) => s.color === OVERHEAT_RECOVERY_CYAN_FLASH_HEX,
        )[16]!;
        const rmCollar0 = gRm0.shapes.filter(
          (s) => s.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
        )[16]!;
        expect(gRm0.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
        const normalApexL0 = Math.abs(
          centroidLocal(
            { ...normalCollar0, vertices: [normalCollar0.vertices[0]!] },
            270,
            820,
            -Math.PI * 0.5,
          ).l,
        );
        const rmApexL0 = Math.abs(
          centroidLocal(
            { ...rmCollar0, vertices: [rmCollar0.vertices[0]!] },
            270,
            820,
            -Math.PI * 0.5,
          ).l,
        );
        expect(rmApexL0).toBeLessThan(normalApexL0 - 8);

        let prevElapsed = 0;
        for (const targetMs of elapsedSteps) {
          if (targetMs > prevElapsed) {
            ctrl.update(targetMs - prevElapsed);
            prevElapsed = targetMs;
          }
          const wg = new RecordingRecoveryGraphics('webgl');
          const c2d = new RecordingRecoveryGraphics('canvas2d');
          ctrl.render(wg, HIGHWAY_BOUNDS, rmA11y);
          ctrl.render(c2d, HIGHWAY_BOUNDS, rmA11y);

          const wgVerts = wg.shapes.map((s) => s.vertices);
          const c2dVerts = c2d.shapes.map((s) => s.vertices);
          if (refWebglVerts === null) {
            refWebglVerts = wgVerts;
            refC2dVerts = c2dVerts;
          } else {
            // 100% bit-for-bit stationary vertices across the entire cue (zero oscillation / motion)
            expect(wgVerts).toEqual(refWebglVerts);
            expect(c2dVerts).toEqual(refC2dVerts);
          }

          const cyanPolys = c2d.shapes.filter(
            (s) => s.color === OVERHEAT_RECOVERY_CYAN_STEADY_HEX,
          );
          expect(cyanPolys).toHaveLength(22);
          expect(c2d.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
          // Alpha still decays monotonically while geometry stays locked
          expect(cyanPolys[0]!.alpha).toBeLessThan(prevAlpha);
          prevAlpha = cyanPolys[0]!.alpha;

          // Strict convexity & zero SAT self-overlap preserved in seated reducedMotion geometry
          for (let i = 0; i < cyanPolys.length; i += 1) {
            expect(isStrictlyConvex(cyanPolys[i]!.vertices)).toBe(true);
            for (let j = i + 1; j < cyanPolys.length; j += 1) {
              expect(
                polygonsStrictlyOverlap(cyanPolys[i]!.vertices, cyanPolys[j]!.vertices),
              ).toBe(false);
            }
          }
        }
      }
    });
  });

  describe('5. WebGL/Canvas2D vertex isomorphism, zero strokePath, exact clipping & lazy fillStyle', () => {
    it('emits vertex-isomorphic polygons/triangles with 0 strokePath across angles and all 4 edges & corners (zero tolerance)', () => {
      const edgeAndCornerPositions = [
        { x: HIGHWAY_BOUNDS.minX + 2, y: 460, angle: -Math.PI * 0.5 },
        { x: HIGHWAY_BOUNDS.maxX - 2, y: 460, angle: -Math.PI * 0.5 },
        { x: 270, y: HIGHWAY_BOUNDS.minY + 2, angle: -Math.PI * 0.5 },
        { x: 270, y: HIGHWAY_BOUNDS.maxY - 2, angle: -Math.PI * 0.5 },
        { x: HIGHWAY_BOUNDS.minX + 1, y: HIGHWAY_BOUNDS.minY + 1, angle: Math.PI * 0.25 },
        { x: HIGHWAY_BOUNDS.maxX - 1, y: HIGHWAY_BOUNDS.minY + 1, angle: Math.PI * 0.75 },
        { x: HIGHWAY_BOUNDS.minX + 1, y: HIGHWAY_BOUNDS.maxY - 1, angle: -Math.PI * 0.25 },
        { x: HIGHWAY_BOUNDS.maxX - 1, y: HIGHWAY_BOUNDS.maxY - 1, angle: -Math.PI * 0.75 },
      ] as const;

      for (const pos of edgeAndCornerPositions) {
        const ctrl = new OverheatRecoveryFxController();
        ctrl.trigger(makeInput({ x: pos.x, y: pos.y, angle: pos.angle, recoilTier: 'heavy' }));
        ctrl.update(55);

        const wg = new RecordingRecoveryGraphics('webgl');
        const c2d = new RecordingRecoveryGraphics('canvas2d');
        ctrl.render(wg, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
        ctrl.render(c2d, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

        expect(wg.strokePathCalls).toBe(0);
        expect(c2d.strokePathCalls).toBe(0);
        expect(wg.lineStyleCalls).toBe(0);
        expect(c2d.lineStyleCalls).toBe(0);
        expect(wg.nonFiniteCalls).toBe(0);
        expect(c2d.nonFiniteCalls).toBe(0);
        expect(wg.fillPathCalls).toBe(0);
        expect(c2d.fillPathCalls).toBe(c2d.shapes.length);
        expect(wg.fillStyleCalls).toBe(c2d.fillStyleCalls);

        assertAllVerticesStrictlyInsideClip(wg.shapes, HIGHWAY_BOUNDS, `wg (${pos.x},${pos.y})`);
        assertAllVerticesStrictlyInsideClip(c2d.shapes, HIGHWAY_BOUNDS, `c2d (${pos.x},${pos.y})`);

        // Exact clipped area parity + exact color/alpha pass parity + bit-for-bit triangle-fan vertex isomorphism
        expect(totalArea(wg.shapes)).toBeCloseTo(totalArea(c2d.shapes), 5);
        const wgPalette = new Set(wg.shapes.map((s) => `${s.color}:${s.alpha.toFixed(6)}`));
        const c2dPalette = new Set(c2d.shapes.map((s) => `${s.color}:${s.alpha.toFixed(6)}`));
        expect(wgPalette).toEqual(c2dPalette);

        let triCursor = 0;
        for (const poly of c2d.shapes) {
          const v0 = poly.vertices[0]!;
          for (let k = 1; k < poly.vertices.length - 1; k += 1) {
            const tri = wg.shapes[triCursor]!;
            expect(tri).toBeDefined();
            expect(tri.color).toBe(poly.color);
            expect(tri.alpha).toBe(poly.alpha);
            expect(tri.vertices[0]).toEqual(v0);
            expect(tri.vertices[1]).toEqual(poly.vertices[k]);
            expect(tri.vertices[2]).toEqual(poly.vertices[k + 1]);
            triCursor += 1;
          }
        }
        expect(triCursor).toBe(wg.shapes.length);
      }
    });

    it('emits 0 shapes and 0 fillStyle calls when near-edge AABB overlaps clipBounds yet all geometry clips empty, and avoids orphaned core fillStyle on partial clip', () => {
      const ctrl = new OverheatRecoveryFxController();

      // Near-edge clip-to-empty: x = minX - 60 = -10, angle = PI -> conservative maxExtent (~87px) overlaps minX=50,
      // yet ring outer backing reaches x <= 14 < 50, collar points left (-X), and lateral wedges stay at x <= 10 < 50.
      expect(
        ctrl.trigger(makeInput({ x: HIGHWAY_BOUNDS.minX - 60, y: 460, angle: Math.PI })),
      ).toBe(true);
      const wgEmpty = new RecordingRecoveryGraphics('webgl');
      const c2dEmpty = new RecordingRecoveryGraphics('canvas2d');
      ctrl.render(wgEmpty, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      ctrl.render(c2dEmpty, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      expect(wgEmpty.shapes).toHaveLength(0);
      expect(wgEmpty.fillStyleCalls).toBe(0);
      expect(c2dEmpty.shapes).toHaveLength(0);
      expect(c2dEmpty.fillStyleCalls).toBe(0);

      // Partial-layer clip: angle = -PI/2 -> +perp is +X.
      // At onset (progress=0, medium): ventTailL = 24.6, ventLen = 20.0 ->
      // cyan ventTipL = 44.6 (x = cx + 43.87), backing tip = 46.2 (x = cx + 45.45),
      // core spine tip = 24.6 + 15.2 = 39.8 (x = cx + 39.15).
      // Place cx = minX - 41.5 = 8.5 -> backing enters minX by ~3.95px, cyan enters by ~2.37px,
      // while core stays strictly left of minX (max x <= 47.65 < 50) => strictly 2 fillStyle calls (0 orphaned core fillStyle)!
      ctrl.clear();
      expect(
        ctrl.trigger(
          makeInput({
            x: HIGHWAY_BOUNDS.minX - 41.5,
            y: 460,
            angle: -Math.PI * 0.5,
            barrelLength: 34,
            recoilTier: 'medium',
          }),
        ),
      ).toBe(true);
      const wgPartial = new RecordingRecoveryGraphics('webgl');
      const c2dPartial = new RecordingRecoveryGraphics('canvas2d');
      ctrl.render(wgPartial, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);
      ctrl.render(c2dPartial, HIGHWAY_BOUNDS, DEFAULT_ACCESSIBILITY);

      expect(wgPartial.shapes.length).toBeGreaterThan(0);
      expect(c2dPartial.shapes.length).toBeGreaterThan(0);
      expect(wgPartial.fillStyleCalls).toBe(2);
      expect(c2dPartial.fillStyleCalls).toBe(2);
      expect(wgPartial.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(false);
      expect(c2dPartial.shapes.some((s) => s.color === OVERHEAT_RECOVERY_CORE_FLASH_HEX)).toBe(
        false,
      );
      assertAllVerticesStrictlyInsideClip(wgPartial.shapes, HIGHWAY_BOUNDS, 'partial wg');
      assertAllVerticesStrictlyInsideClip(c2dPartial.shapes, HIGHWAY_BOUNDS, 'partial c2d');
      expect(totalArea(wgPartial.shapes)).toBeCloseTo(totalArea(c2dPartial.shapes), 5);
    });

    it('preserves high-coordinate (x = 999_000) exact clip parity between WebGL and Canvas2D and rejects x > 999_000', () => {
      const ctrl = new OverheatRecoveryFxController();
      expect(ctrl.trigger(makeInput({ x: 999_998, y: 420 }))).toBe(false);
      expect(ctrl.trigger(makeInput({ x: 999_001, y: 420 }))).toBe(false);
      expect(ctrl.trigger(makeInput({ x: 420, y: -999_001 }))).toBe(false);
      expect(ctrl.isActive()).toBe(false);

      const highBounds: OverheatRecoveryClipBounds = {
        minX: 998_900,
        maxX: 999_002,
        minY: 0,
        maxY: 800,
      };
      expect(ctrl.trigger(makeInput({ x: 999_000, y: 420, recoilTier: 'heavy' }))).toBe(true);

      const wg = new RecordingRecoveryGraphics('webgl');
      const c2d = new RecordingRecoveryGraphics('canvas2d');
      ctrl.render(wg, highBounds, DEFAULT_ACCESSIBILITY);
      ctrl.render(c2d, highBounds, DEFAULT_ACCESSIBILITY);

      expect(wg.shapes.length).toBeGreaterThan(0);
      expect(c2d.shapes.length).toBeGreaterThan(0);
      expect(wg.fillStyleCalls).toBe(c2d.fillStyleCalls);
      expect(wg.nonFiniteCalls).toBe(0);
      expect(c2d.nonFiniteCalls).toBe(0);
      assertAllVerticesStrictlyInsideClip(wg.shapes, highBounds, 'wg high-coord');
      assertAllVerticesStrictlyInsideClip(c2d.shapes, highBounds, 'c2d high-coord');
      expect(totalArea(wg.shapes)).toBeCloseTo(totalArea(c2d.shapes), 4);
    });
  });

  describe('6. Exhaustive fail-closed boundary hardening (malformed inputs, partial Graphics, "false", 1e308, null)', () => {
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
    ] as const;

    it('fails closed in resolveOverheatRecoveryFlash on null/undefined/primitive/"false"/extreme and clamps 2.5 -> 1.0', () => {
      expect(resolveOverheatRecoveryFlash(null)).toBe(0);
      expect(resolveOverheatRecoveryFlash(undefined)).toBe(0);
      expect(resolveOverheatRecoveryFlash('bad' as unknown as AccessibilitySettings)).toBe(0);
      expect(resolveOverheatRecoveryFlash(123 as unknown as AccessibilitySettings)).toBe(0);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(false, 1.0))).toBe(0);
      expect(
        resolveOverheatRecoveryFlash({
          flashEnabled: 'false' as unknown as boolean,
          flashIntensity: 1.0,
        }),
      ).toBe(0);
      expect(
        resolveOverheatRecoveryFlash({
          flashEnabled: 'true' as unknown as boolean,
          flashIntensity: 1.0,
        }),
      ).toBe(0);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, 0))).toBe(0);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, -0.5))).toBe(0);
      for (const bad of BAD_NUMBERS) {
        expect(resolveOverheatRecoveryFlash(makeAccessibility(true, bad))).toBe(0);
      }

      // Gentle positive clamp
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, 0.5))).toBe(0.5);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, 1.0))).toBe(1);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, 2.5))).toBe(1);
      expect(resolveOverheatRecoveryFlash(makeAccessibility(true, 1e6))).toBe(1);
    });

    it('fails closed across trigger, tickBrightCooldown, update, and render on all hostile inputs & partial Graphics', () => {
      const ctrl = new OverheatRecoveryFxController();

      // Malformed trigger inputs
      expect(ctrl.trigger(null)).toBe(false);
      expect(ctrl.trigger(undefined)).toBe(false);
      expect(ctrl.trigger('bad' as unknown as OverheatRecoveryTriggerInput)).toBe(false);

      for (const bad of BAD_NUMBERS) {
        expect(ctrl.trigger(makeInput({ x: bad })), `x=${String(bad)}`).toBe(false);
        expect(ctrl.trigger(makeInput({ y: bad })), `y=${String(bad)}`).toBe(false);
        expect(ctrl.trigger(makeInput({ angle: bad })), `angle=${String(bad)}`).toBe(false);
        expect(ctrl.trigger(makeInput({ barrelLength: bad })), `barrel=${String(bad)}`).toBe(false);
      }
      expect(ctrl.trigger(makeInput({ barrelLength: 0 }))).toBe(false);
      expect(ctrl.trigger(makeInput({ barrelLength: -12 }))).toBe(false);
      expect(ctrl.trigger(makeInput({ recoilTier: 'ultra' as unknown as RecoilTier }))).toBe(false);
      expect(ctrl.isActive()).toBe(false);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(0);

      // Boundary angle |angle| === 1e6 is accepted cleanly
      expect(ctrl.trigger(makeInput({ angle: 1e6 }))).toBe(true);
      expect(ctrl.trigger(makeInput({ angle: -1e6 }))).toBe(true);
      ctrl.clear();

      // Hostile dtMs never bypass 340ms cooldown and never clear/corrupt active cue
      expect(ctrl.trigger(makeInput())).toBe(true);
      for (const badDt of [...BAD_NUMBERS, 0, -0, -16]) {
        ctrl.tickBrightCooldown(badDt);
        ctrl.update(badDt);
      }
      // Non-boolean truthy advanceCooldown ('false') must NOT drain bright cooldown
      ctrl.update(10, 'false' as unknown as boolean);
      expect(ctrl.isActive()).toBe(true);
      expect(ctrl.getBrightCooldownRemainingMs()).toBe(OVERHEAT_RECOVERY_BRIGHT_COOLDOWN_MS);
      expect(ctrl.getSnapshot()!.elapsedMs).toBe(10);

      // Malformed/partial Graphics objects fail closed without throwing and with 0 fillStyle calls
      expect(() =>
        ctrl.render(null as unknown as OverheatRecoveryGraphicsLike, HIGHWAY_BOUNDS),
      ).not.toThrow();
      expect(() =>
        ctrl.render(undefined as unknown as OverheatRecoveryGraphicsLike, HIGHWAY_BOUNDS),
      ).not.toThrow();
      expect(() =>
        ctrl.render('bad' as unknown as OverheatRecoveryGraphicsLike, HIGHWAY_BOUNDS),
      ).not.toThrow();

      const partialGraphicsCases: Array<Record<string, unknown>> = [
        {},
        { beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fillPath() {} }, // missing fillStyle
        { fillStyle() {}, moveTo() {}, lineTo() {}, closePath() {}, fillPath() {} }, // missing beginPath
        { fillStyle() {}, beginPath() {}, lineTo() {}, closePath() {}, fillPath() {} }, // missing moveTo
        { fillStyle() {}, beginPath() {}, moveTo() {}, closePath() {}, fillPath() {} }, // missing lineTo
        { fillStyle() {}, beginPath() {}, moveTo() {}, lineTo() {}, fillPath() {} }, // missing closePath
        { fillStyle() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {} }, // missing fillPath
      ];

      for (const partial of partialGraphicsCases) {
        let fillStyleCalled = 0;
        const wrapped =
          typeof partial['fillStyle'] === 'function'
            ? {
                ...partial,
                fillStyle() {
                  fillStyleCalled += 1;
                },
              }
            : partial;
        expect(() =>
          ctrl.render(
            wrapped as unknown as OverheatRecoveryGraphicsLike,
            HIGHWAY_BOUNDS,
            DEFAULT_ACCESSIBILITY,
          ),
        ).not.toThrow();
        expect(fillStyleCalled).toBe(0);
      }

      // Malformed/null/undefined/extreme clipBounds fail closed with 0 shapes and 0 fillStyle calls
      const badBoundsList: Array<unknown> = [
        null,
        undefined,
        'bad',
        42,
        { minX: 490, maxX: 50, minY: 74, maxY: 940 },
        { minX: 50, maxX: 50, minY: 74, maxY: 940 },
        { minX: 50, maxX: 490, minY: 940, maxY: 74 },
        { minX: 50, maxX: 490, minY: 74, maxY: 74 },
        { minX: Number.NaN, maxX: 490, minY: 74, maxY: 940 },
        { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 940 },
        { minX: -1e308, maxX: 490, minY: 74, maxY: 940 },
        { minX: 50, maxX: Number.MAX_VALUE, minY: 74, maxY: 940 },
        { minX: 50, maxX: 1e6 + 5, minY: 74, maxY: 940 },
      ];
      for (const badBounds of badBoundsList) {
        const wg = new RecordingRecoveryGraphics('webgl');
        const c2d = new RecordingRecoveryGraphics('canvas2d');
        expect(() =>
          ctrl.render(wg, badBounds as OverheatRecoveryClipBounds, DEFAULT_ACCESSIBILITY),
        ).not.toThrow();
        expect(() =>
          ctrl.render(c2d, badBounds as OverheatRecoveryClipBounds, DEFAULT_ACCESSIBILITY),
        ).not.toThrow();
        expect(wg.shapes).toHaveLength(0);
        expect(wg.fillStyleCalls).toBe(0);
        expect(c2d.shapes).toHaveLength(0);
        expect(c2d.fillStyleCalls).toBe(0);
      }
    });
  });

  describe('7. Static isolation, structural compatibility & repository redline verification', () => {
    it('contains zero engine/DOM/nondeterministic APIs, zero strokePath, zero forbidden terms, and uses Float64Array(16) & sanitizeCooldownDtMs', () => {
      const source = readFileSync(
        resolve(process.cwd(), 'src/render/overheatRecoveryFx.ts'),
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
      expect(source).toMatch(/\bsanitizeCooldownDtMs\b/);
      expect(source).toMatch(/\bresolveSafeIntensity01\b/);
    });

    it('keeps OverheatRecoveryGraphicsLike structurally compatible with GraphicsLike and AshlingVisualGraphicsLike', () => {
      const accept = (g: OverheatRecoveryGraphicsLike): OverheatRecoveryGraphicsLike => g;
      const stubTurret = new RecordingRecoveryGraphics('webgl') as unknown as GraphicsLike;
      const stubAshling = new RecordingRecoveryGraphics(
        'webgl',
      ) as unknown as AshlingVisualGraphicsLike;
      expect(accept(stubTurret)).toBe(stubTurret);
      expect(accept(stubAshling)).toBe(stubAshling);
    });
  });
});
