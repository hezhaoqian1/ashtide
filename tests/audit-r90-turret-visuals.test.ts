import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TURRET_DELIVERIES } from '../src/data/types.ts';
import {
  TURRET_BARREL_STEEL_TRIM_FLASH_HEX,
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  resolveBurnZoneVisualTone,
  resolveTurretThermalPalette,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ReturningBladePhase,
} from '../src/render/turretVisuals.ts';

type RgbTuple = readonly [number, number, number];

const CHASSIS_DARK_HEX = 0x11151d;
const OBSIDIAN_CONTOUR_HEX = 0x0c0f14;
const DARK_CASING_HEX = 0x0d1015;
const BURN_CHAR_OUTER_HEX = 0x141316;
const HAZARD_SCORCH_HEX = 0xbc8025;
const BRIGHT_FLASH_HEX = 0xfffdf7;
const ASPHALT_HEX = 0x25282f;

const HEAT_REGIMES = [
  { label: 'cool', heatRatio: 0.15, inRedline: false, overheated: false },
  { label: 'warm', heatRatio: 0.55, inRedline: false, overheated: false },
  { label: 'redline', heatRatio: 0.8, inRedline: true, overheated: false },
  { label: 'critical', heatRatio: 0.95, inRedline: false, overheated: true },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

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
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
}

class R90GraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly styleCalls: RecordedStyleCall[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private triSeq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.styleCalls.push({ order: this.triSeq, color, alpha });
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(): this {
    this.forbiddenCalls.push('fillRect');
    return this;
  }

  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): this {
    this.triangles.push({
      order: this.triSeq++,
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
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  assertClean(label: string): void {
    expect(this.strokePathCalls, `${label}: zero strokePath`).toBe(0);
    expect(this.forbiddenCalls, `${label}: zero forbidden calls`).toEqual([]);
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: finite triangle data`).toBe(true);
      }
    }
  }
}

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

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-7 || d2 < -1e-7 || d3 < -1e-7;
  const hasPos = d1 > 1e-7 || d2 > 1e-7 || d3 > 1e-7;
  return !(hasNeg && hasPos);
}

function minInwardPolygonDistance(
  verts: readonly (readonly [number, number])[],
  px: number,
  py: number,
): number {
  let area2 = 0;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    area2 += ax * by - ay * bx;
  }
  const sign = area2 >= 0 ? 1 : -1;
  let minDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < verts.length; i += 1) {
    const [ax, ay] = verts[i]!;
    const [bx, by] = verts[(i + 1) % verts.length]!;
    const len = Math.hypot(bx - ax, by - ay);
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    const dist = (sign * cross) / len;
    if (dist < minDist) {
      minDist = dist;
    }
  }
  return minDist;
}

function quadVertices(t0: RecordedTri, t1: RecordedTri): readonly (readonly [number, number])[] {
  return [
    [t0.x0, t0.y0],
    [t0.x1, t0.y1],
    [t0.x2, t0.y2],
    [t1.x2, t1.y2],
  ];
}

function triLocalBounds(
  tri: RecordedTri,
  cx: number,
  cy: number,
  cos: number,
  sin: number,
  perpX: number,
  perpY: number,
): { readonly minAx: number; readonly maxAx: number; readonly minLat: number; readonly maxLat: number } {
  const pts: readonly (readonly [number, number])[] = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  let minAx = Number.POSITIVE_INFINITY;
  let maxAx = Number.NEGATIVE_INFINITY;
  let minLat = Number.POSITIVE_INFINITY;
  let maxLat = Number.NEGATIVE_INFINITY;
  for (const [x, y] of pts) {
    const dx = x - cx;
    const dy = y - cy;
    const ax = dx * cos + dy * sin;
    const lat = dx * perpX + dy * perpY;
    if (ax < minAx) minAx = ax;
    if (ax > maxAx) maxAx = ax;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { minAx, maxAx, minLat, maxLat };
}

function extractBladeToothTipAngles(
  tris: readonly RecordedTri[],
  px: number,
  py: number,
  toothOuterR: number,
): number[] {
  const angles: number[] = [];
  for (const tri of tris) {
    if (tri.color === DARK_CASING_HEX) {
      continue;
    }
    const r0 = Math.hypot(tri.x0 - px, tri.y0 - py);
    const r1 = Math.hypot(tri.x1 - px, tri.y1 - py);
    const r2 = Math.hypot(tri.x2 - px, tri.y2 - py);
    const maxR = Math.max(r0, r1, r2);
    if (Math.abs(maxR - toothOuterR) > 0.15) {
      continue;
    }
    const tipX = r1 >= r0 && r1 >= r2 ? tri.x1 : r0 >= r2 ? tri.x0 : tri.x2;
    const tipY = r1 >= r0 && r1 >= r2 ? tri.y1 : r0 >= r2 ? tri.y0 : tri.y2;
    angles.push(Math.atan2(tipY - py, tipX - px));
  }
  return angles;
}

function normalizePositiveAngleDelta(delta: number): number {
  let d = delta % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d;
}

describe('R90 Turret Visuals Audit Closure: [R90-F10], [R90-F3], [R90-F9(turret)]', () => {
  // -------------------------------------------------------------------------
  // 1. [R90-F10 Part A · P1] rapid_stream glowing louvers 0% occlusion
  // -------------------------------------------------------------------------
  it('1A. [R90-F10 Part A · P1] renders rapid_stream twin barrels behind ventilated shroud so all 3 glowing louvers & forward tracer rail have 0% occlusion across angles, recoils, heat regimes & flash tiers', () => {
    const cx = 270;
    const cy = 840;
    const louverSpans: readonly (readonly [string, number, number])[] = [
      ['louver#1', 4.5, 7.2],
      ['louver#2', 9.2, 11.9],
      ['louver#3', 13.9, 16.6],
    ];

    for (const angle of [-Math.PI * 0.5, -0.85, 0.3] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 3.5] as const) {
        const s = 6 - recoil;

        for (const regime of HEAT_REGIMES) {
          for (const tier of FLASH_TIERS) {
            const g = new R90GraphicsSpy();
            drawTurretBarrelProfile(
              g,
              cx,
              cy,
              angle,
              recoil,
              'rapid_stream',
              regime.heatRatio,
              regime.inRedline,
              tier.flashVisible,
              tier.flashIntensity,
              regime.overheated,
            );
            const ctx = `rapid_stream(angle=${angle.toFixed(2)}, recoil=${recoil}, ${regime.label}@${tier.label})`;
            g.assertClean(ctx);

            const thermal = resolveTurretThermalPalette(
              regime.heatRatio,
              regime.inRedline,
              tier.flashVisible,
              tier.flashIntensity,
              regime.overheated,
            );

            // Identify each glowing louver's 2 triangles and verify 0% occlusion across a 7x7 interior grid
            for (const [lName, axStartOff, axEndOff] of louverSpans) {
              const ax0 = s + axStartOff;
              const ax1 = s + axEndOff;
              const louverTris = g.triangles.filter((t) => {
                if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) {
                  return false;
                }
                const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
                return (
                  Math.abs(b.minAx - ax0) < 0.05 &&
                  Math.abs(b.maxAx - ax1) < 0.05 &&
                  Math.abs(b.maxLat - 3.6) < 0.05
                );
              });
              expect(louverTris.length, `${ctx} ${lName}: 2 triangles`).toBe(2);
              const louverMaxOrder = Math.max(...louverTris.map((t) => t.order));
              const louverMinOrder = Math.min(...louverTris.map((t) => t.order));

              let occludedSamples = 0;
              const totalSamples = 49;
              for (let ai = 0; ai < 7; ai += 1) {
                const ax = ax0 + ((ai + 0.5) / 7) * (ax1 - ax0);
                for (let li = 0; li < 7; li += 1) {
                  const lat = -3.6 + ((li + 0.5) / 7) * 7.2;
                  const wx = cx + cos * ax + perpX * lat;
                  const wy = cy + sin * ax + perpY * lat;
                  const coveredLater = g.triangles.some(
                    (t) => t.order > louverMaxOrder && pointInTri(wx, wy, t),
                  );
                  if (coveredLater) {
                    occludedSamples += 1;
                  }
                }
              }
              expect(
                occludedSamples,
                `${ctx} ${lName}: 0/${totalSamples} sample points occluded by later geometry (was 34.9%-81.9% sliced by barrel outline)`,
              ).toBe(0);

              // Topmost prior opaque surface under louver center is recessed dark vent cavity 0x11151d
              const midAx = (ax0 + ax1) * 0.5;
              const mx = cx + cos * midAx;
              const my = cy + sin * midAx;
              let priorOpaqueColor = ASPHALT_HEX;
              for (let j = louverMinOrder - 1; j >= 0; j -= 1) {
                const bg = g.triangles[j]!;
                if (bg.alpha >= 0.99 && pointInTri(mx, my, bg)) {
                  priorOpaqueColor = bg.color;
                  break;
                }
              }
              expect(priorOpaqueColor, `${ctx} ${lName}: seated on 0x11151d vent cavity`).toBe(
                CHASSIS_DARK_HEX,
              );
            }

            // Forward central thermal tracer rail [s+18..s+30.5] also has 0% occlusion & sits on 0x11151d groove
            const tracerTris = g.triangles.filter((t) => {
              if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) {
                return false;
              }
              const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
              return Math.abs(b.minAx - (s + 18)) < 0.05 && Math.abs(b.maxAx - (s + 30.5)) < 0.05;
            });
            expect(tracerTris.length, `${ctx} tracer rail: 2 triangles`).toBe(2);
            const tracerMaxOrder = Math.max(...tracerTris.map((t) => t.order));
            for (const ax of [s + 19, s + 24, s + 29.5] as const) {
              const wx = cx + cos * ax;
              const wy = cy + sin * ax;
              expect(
                g.triangles.some((t) => t.order > tracerMaxOrder && pointInTri(wx, wy, t)),
                `${ctx} tracer rail @ axial=${ax}: 0% occlusion`,
              ).toBe(false);
            }
          }
        }
      }
    }
  });

  // -------------------------------------------------------------------------
  // 2. [R90-F10 Part B · P1] returning_blade bevel prongs strict 2-Pass dark backing
  // -------------------------------------------------------------------------
  it('1B. [R90-F10 Part B · P1] backs returning_blade bevel prongs with strict 2-Pass 0x0c0f14 obsidian contour trapezoids (>= 1.0px clearance, CR >= 4.5:1 over #bc8025 & #FFFDF7, zero occlusion of guide strips & teeth)', () => {
    const cx = 270;
    const cy = 840;

    // Verify WCAG 1.4.11 contrast ratios (float & 8-bit): backing vs bright ground & prong vs backing >= 4.5:1
    const outlineLum = rgbLum(unpackHex(OBSIDIAN_CONTOUR_HEX));
    const trimLum = rgbLum(unpackHex(TURRET_BARREL_STEEL_TRIM_FLASH_HEX));
    const scorchLum = rgbLum(unpackHex(HAZARD_SCORCH_HEX));
    const flashLum = rgbLum(unpackHex(BRIGHT_FLASH_HEX));
    expect(contrastRatio(trimLum, outlineLum), 'prong steel trim vs 0x0c0f14 backing CR >= 4.5').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(scorchLum, outlineLum), '0x0c0f14 backing vs #bc8025 scorch CR >= 4.5').toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(flashLum, outlineLum), '0x0c0f14 backing vs #FFFDF7 flash CR >= 4.5').toBeGreaterThanOrEqual(4.5);

    for (const angle of [-Math.PI * 0.5, -0.9, 0.4] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const perpX = -sin;
      const perpY = cos;

      for (const recoil of [0, 6.5] as const) {
        const s = 4 - recoil;
        const g = new R90GraphicsSpy();
        drawTurretBarrelProfile(g, cx, cy, angle, recoil, 'returning_blade', 0.55, false, true, 1.0, false);
        const ctx = `returning_blade(angle=${angle.toFixed(2)}, recoil=${recoil})`;
        g.assertClean(ctx);

        // Foreground bevel prongs: 2 quads (4 triangles) of machined steel trim at axial [s+29.5..s+35], lat ~ ±9.2
        const fgProngs = g.triangles.filter((t) => {
          if (t.color !== TURRET_BARREL_STEEL_TRIM_FLASH_HEX || Math.abs(t.alpha - 1) > 1e-6) {
            return false;
          }
          const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
          return Math.abs(b.minAx - (s + 29.5)) < 0.05 && Math.abs(b.maxAx - (s + 35)) < 0.05;
        });
        expect(fgProngs.length, `${ctx}: 4 foreground prong triangles (left + right)`).toBe(4);

        // Backing prong outlines: 2 quads (4 triangles) of 0x0c0f14 obsidian contour reaching axial >= s + 36.0
        const bkProngs = g.triangles.filter((t) => {
          if (t.color !== OBSIDIAN_CONTOUR_HEX || Math.abs(t.alpha - 1) > 1e-6) {
            return false;
          }
          const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
          return b.minAx >= s + 27.5 && b.minAx <= s + 29.0 && b.maxAx >= s + 36.0;
        });
        expect(bkProngs.length, `${ctx}: 4 dark 0x0c0f14 prong backing triangles`).toBe(4);

        // Strict 2-Pass order: BOTH backing prongs precede BOTH foreground prongs
        const maxBkOrder = Math.max(...bkProngs.map((t) => t.order));
        const minFgOrder = Math.min(...fgProngs.map((t) => t.order));
        expect(
          maxBkOrder,
          `${ctx}: strict 2-Pass prong backings (${maxBkOrder}) < foreground prongs (${minFgOrder})`,
        ).toBeLessThan(minFgOrder);

        // Verify >= 1.0px inward normal clearance on all 4 corners of both left & right foreground prongs
        for (const sideIdx of [0, 1] as const) {
          const bkVerts = quadVertices(bkProngs[sideIdx * 2]!, bkProngs[sideIdx * 2 + 1]!);
          const fgVerts = quadVertices(fgProngs[sideIdx * 2]!, fgProngs[sideIdx * 2 + 1]!);
          let minClearance = Number.POSITIVE_INFINITY;
          for (const [vx, vy] of fgVerts) {
            const dist = minInwardPolygonDistance(bkVerts, vx, vy);
            if (dist < minClearance) {
              minClearance = dist;
            }
          }
          expect(
            minClearance,
            `${ctx} prong[${sideIdx}] normal clearance=${minClearance.toFixed(4)}px >= 1.0px`,
          ).toBeGreaterThanOrEqual(1.0);
        }

        // Inner glowing rail guide strips (axial [s+12.5..s+29.5] @ lat ±7.2) stay strictly AFTER prongs (0% occluded)
        const thermal = resolveTurretThermalPalette(0.55, false, true, 1.0, false);
        const guideTris = g.triangles.filter((t) => {
          if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) {
            return false;
          }
          const b = triLocalBounds(t, cx, cy, cos, sin, perpX, perpY);
          return Math.abs(b.minAx - (s + 12.5)) < 0.05 && Math.abs(b.maxAx - (s + 29.5)) < 0.05;
        });
        expect(guideTris.length, `${ctx}: 4 inner rail guide strip tris`).toBe(4);
        expect(Math.max(...fgProngs.map((t) => t.order))).toBeLessThan(
          Math.min(...guideTris.map((t) => t.order)),
        );

        // Preserve exact 4 tooth dark backings (0x0d1015) on loaded sawblade disc
        const toothBks = g.triangles.filter(
          (t) => t.color === DARK_CASING_HEX && Math.abs(t.alpha - 1) < 1e-6,
        );
        expect(toothBks.length, `${ctx}: 4 loaded sawblade tooth 0x0d1015 backings intact`).toBe(4);
      }
    }
  });

  // -------------------------------------------------------------------------
  // 3. [R90-F3 · P2] returning_blade < 3.0 Hz tooth-pass rate & reducedMotion gating
  // -------------------------------------------------------------------------
  it('2A. [R90-F3 · P2] caps returning_blade 4-fold tooth-pass frequency strictly < 3.0 Hz (outbound < hot < 3.0 Hz) while keeping distinct faster hot spin', () => {
    const px = 270;
    const py = 440;
    const dtMs = 50;
    const phaseHz = new Map<ReturningBladePhase, number>();

    for (const bladePhase of ['outbound', 'hover', 'return'] as readonly ReturningBladePhase[]) {
      const isHot = bladePhase === 'hover' || bladePhase === 'return';
      const radius = 8;
      const bladeR = Math.max(9.5, radius * (isHot ? 1.24 : 1.05));
      const toothOuterR = bladeR + (isHot ? 5.2 : 3.8);
      const proj: DeliveryProjectileSnapshot = {
        x: px,
        y: py,
        vx: 0,
        vy: -420,
        radius,
        delivery: 'returning_blade',
        bladePhase,
      };

      const g0 = new R90GraphicsSpy();
      const g1 = new R90GraphicsSpy();
      drawDeliveryProjectile(g0, proj, true, 1.0, 0);
      drawDeliveryProjectile(g1, proj, true, 1.0, dtMs);
      g0.assertClean(`blade(${bladePhase}) t=0`);
      g1.assertClean(`blade(${bladePhase}) t=${dtMs}`);

      const angles0 = extractBladeToothTipAngles(g0.triangles, px, py, toothOuterR);
      const angles1 = extractBladeToothTipAngles(g1.triangles, px, py, toothOuterR);
      expect(angles0.length, `blade(${bladePhase}): 4 tooth tips at t=0`).toBe(4);
      expect(angles1.length, `blade(${bladePhase}): 4 tooth tips at t=${dtMs}`).toBe(4);

      const dTheta = normalizePositiveAngleDelta(angles1[0]! - angles0[0]!);
      // Confirm consistent rotation across all 4 teeth
      for (let i = 1; i < 4; i += 1) {
        expect(normalizePositiveAngleDelta(angles1[i]! - angles0[i]!)).toBeCloseTo(dTheta, 6);
      }

      const angularVelRadPerSec = dTheta / (dtMs * 0.001);
      const toothPassHz = (4 * angularVelRadPerSec) / (Math.PI * 2);
      phaseHz.set(bladePhase, toothPassHz);

      expect(
        toothPassHz,
        `returning_blade(${bladePhase}) tooth-pass frequency=${toothPassHz.toFixed(3)} Hz must be > 1.0 Hz and strictly < 3.0 Hz (WCAG 2.1 SC 2.3.1)`,
      ).toBeLessThan(3.0);
      expect(toothPassHz).toBeGreaterThan(1.0);
    }

    expect(phaseHz.get('hover')!).toBeGreaterThan(phaseHz.get('outbound')! * 1.25);
    expect(phaseHz.get('return')!).toBeGreaterThan(phaseHz.get('outbound')! * 1.25);
  });

  it('2B. [R90-F3 · P2] honors reducedMotion=true on drawDeliveryProjectile() and drawBurnZone() for bit-identical time-invariant output while preserving WCAG contrast & flash monotonicity', () => {
    const timestamps = [0, 75, 250, 888, 3456] as const;

    // 1. drawDeliveryProjectile(..., reducedMotion = true) across all 6 deliveries & all blade phases
    for (const delivery of TURRET_DELIVERIES) {
      const bladePhases: readonly ReturningBladePhase[] =
        delivery === 'returning_blade' ? ['outbound', 'hover', 'return'] : ['outbound'];

      for (const bladePhase of bladePhases) {
        const proj: DeliveryProjectileSnapshot = {
          x: 270,
          y: 440,
          vx: 0,
          vy: -420,
          radius: 8,
          delivery,
          bladePhase,
          targetX: 270,
          targetY: 260,
          blastRadius: 68,
          fuseProgress: 0.45,
          piercedCount: 2,
          inRedline: true,
        };

        const refSpy = new R90GraphicsSpy();
        drawDeliveryProjectile(refSpy, proj, true, 1.0, timestamps[0], undefined, undefined, true);
        refSpy.assertClean(`reducedMotion proj ${delivery}/${bladePhase} ref`);
        expect(refSpy.triangles.length).toBeGreaterThan(0);

        for (let ti = 1; ti < timestamps.length; ti += 1) {
          const cmpSpy = new R90GraphicsSpy();
          drawDeliveryProjectile(
            cmpSpy,
            proj,
            true,
            1.0,
            timestamps[ti]!,
            undefined,
            undefined,
            true,
          );
          cmpSpy.assertClean(`reducedMotion proj ${delivery}/${bladePhase} t=${timestamps[ti]}`);
          expect(
            cmpSpy.triangles,
            `${delivery}/${bladePhase} reducedMotion=true must be bit-identical at t=${timestamps[ti]} vs t=0`,
          ).toEqual(refSpy.triangles);
          expect(cmpSpy.styleCalls).toEqual(refSpy.styleCalls);
        }
      }
    }

    // 2. drawBurnZone(..., reducedMotion = true) & resolveBurnZoneVisualTone(..., true)
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };

    for (const tier of FLASH_TIERS) {
      const refZone = new R90GraphicsSpy();
      drawBurnZone(refZone, zone, tier.flashVisible, tier.flashIntensity, timestamps[0], undefined, true);
      refZone.assertClean(`reducedMotion burnZone@${tier.label} ref`);
      expect(refZone.triangles.length).toBe(200);

      const refTone = resolveBurnZoneVisualTone(
        zone.remainingTicks,
        zone.maxTicks,
        tier.flashVisible,
        tier.flashIntensity,
        timestamps[0],
        true,
      );

      for (let ti = 1; ti < timestamps.length; ti += 1) {
        const tMs = timestamps[ti]!;
        const cmpZone = new R90GraphicsSpy();
        drawBurnZone(cmpZone, zone, tier.flashVisible, tier.flashIntensity, tMs, undefined, true);
        cmpZone.assertClean(`reducedMotion burnZone@${tier.label} t=${tMs}`);
        expect(
          cmpZone.triangles,
          `drawBurnZone reducedMotion=true @${tier.label} must be bit-identical at t=${tMs} vs t=0`,
        ).toEqual(refZone.triangles);
        expect(cmpZone.styleCalls).toEqual(refZone.styleCalls);

        const cmpTone = resolveBurnZoneVisualTone(
          zone.remainingTicks,
          zone.maxTicks,
          tier.flashVisible,
          tier.flashIntensity,
          tMs,
          true,
        );
        expect(cmpTone).toEqual(refTone);
      }

      // WCAG 1.4.11 >= 3.05:1 over #25282f asphalt even under reducedMotion=true
      const bgRgb = unpackHex(ASPHALT_HEX);
      const bgLum = rgbLum(bgRgb);
      const rimCrF = contrastRatio(rgbLum(blendFloat(unpackHex(refTone.rimColor), refTone.rimAlpha, bgRgb)), bgLum);
      const rimCr8 = contrastRatio(rgbLum(blend8Bit(unpackHex(refTone.rimColor), refTone.rimAlpha, bgRgb)), bgLum);
      expect(rimCrF, `reducedMotion burnZone rim@${tier.label} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
      expect(rimCr8, `reducedMotion burnZone rim@${tier.label} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
    }

    // Confirm reducedMotion=false still animates burnZone across timestamps
    const gAnim0 = new R90GraphicsSpy();
    const gAnim1 = new R90GraphicsSpy();
    drawBurnZone(gAnim0, zone, true, 1.0, 0, undefined, false);
    drawBurnZone(gAnim1, zone, true, 1.0, 420, undefined, false);
    expect(gAnim1.triangles).not.toEqual(gAnim0.triangles);
  });

  // -------------------------------------------------------------------------
  // 4. [R90-F9(turret) · P2] Strict 2-Pass burn-zone veins, fillStyle batching & trig reuse
  // -------------------------------------------------------------------------
  it('3A. [R90-F9(turret) · P2] renders drawBurnZone 4 slag fracture veins in strict 2-Pass (all dark recesses before all bright ember cores) with batched fillStyle calls & exact 200 triangles', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 70,
      remainingTicks: 100,
      maxTicks: 156,
    };

    for (const tier of FLASH_TIERS) {
      const g = new R90GraphicsSpy();
      drawBurnZone(g, zone, tier.flashVisible, tier.flashIntensity, 420);
      g.assertClean(`drawBurnZone veins @${tier.label}`);
      expect(g.triangles.length).toBe(200);

      // Layout of drawBurnZone's 200 triangles:
      // Step 1: outer char disk (14 tris) + inner char disk (10 tris) = 24 tris [0..23]
      // Step 2: inner molten ring (16 quads = 32 tris) [24..55]
      // Step 3: 4 kinked 2-segment veins = 16 dark recess tris + 16 bright core/tip tris = 32 tris [56..87]
      const veinSlice = g.triangles.slice(56, 88);
      expect(veinSlice.length).toBe(32);

      const darkRecessTris = veinSlice.filter((t) => t.color === BURN_CHAR_OUTER_HEX);
      const brightVeinTris = veinSlice.filter((t) => t.color !== BURN_CHAR_OUTER_HEX);
      expect(darkRecessTris.length, `burnZone@${tier.label}: 16 dark fracture recess tris`).toBe(16);
      expect(brightVeinTris.length, `burnZone@${tier.label}: 16 bright molten vein core/tip tris`).toBe(16);

      const maxDarkRecessOrder = Math.max(...darkRecessTris.map((t) => t.order));
      const minBrightVeinOrder = Math.min(...brightVeinTris.map((t) => t.order));
      expect(
        maxDarkRecessOrder,
        `burnZone@${tier.label}: strict 2-Pass veins — all dark recesses (${maxDarkRecessOrder}) < all bright ember cores (${minBrightVeinOrder})`,
      ).toBeLessThan(minBrightVeinOrder);

      // Batched fillStyle count: Step 3 uses 3 fillStyle switches instead of 16 -> total drawBurnZone styleCalls <= 25 (was 36)
      expect(
        g.styleCalls.length,
        `burnZone@${tier.label}: batched fillStyle calls (${g.styleCalls.length}) <= 25`,
      ).toBeLessThanOrEqual(25);
    }
  });

  it('3B. [R90-F9(turret) · P2] eliminates redundant fillStyle state switch before pierce_slug tungsten spine', () => {
    for (const tier of FLASH_TIERS) {
      const g = new R90GraphicsSpy();
      drawDeliveryProjectile(
        g,
        {
          x: 270,
          y: 440,
          vx: 0,
          vy: -900,
          radius: 6,
          delivery: 'pierce_slug',
          inRedline: true,
          isCrit: true,
        },
        tier.flashVisible,
        tier.flashIntensity,
        250,
      );
      g.assertClean(`pierce_slug@${tier.label}`);

      // Zero consecutive redundant fillStyle(color, alpha) state switches
      for (let i = 1; i < g.styleCalls.length; i += 1) {
        const prev = g.styleCalls[i - 1]!;
        const curr = g.styleCalls[i]!;
        const isDuplicate = prev.color === curr.color && Math.abs(prev.alpha - curr.alpha) < 1e-9;
        expect(
          isDuplicate,
          `pierce_slug@${tier.label}: redundant consecutive fillStyle(0x${curr.color.toString(16)}, ${curr.alpha}) at call #${i}`,
        ).toBe(false);
      }

      // Nosecone (1 tri) + blazing tungsten spine (2 tris) remain intact at the tail of draw order
      const lastThree = g.triangles.slice(-3);
      expect(lastThree.length).toBe(3);
      expect(lastThree[1]!.color).toBe(lastThree[0]!.color);
      expect(lastThree[2]!.color).toBe(lastThree[0]!.color);
      expect(lastThree[1]!.alpha).toBeCloseTo(lastThree[0]!.alpha, 9);
      expect(lastThree[2]!.alpha).toBeCloseTo(lastThree[0]!.alpha, 9);
    }
  });

  it('3C. [R90-F9(turret) · P2] caches returning_blade 4 sawblade tooth vertices in preallocated scratch so Pass 2 performs zero redundant trig calls (<= 24 cos+sin per blade), plus zero-GC & hygiene checks', () => {
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    try {
      for (const bladePhase of ['outbound', 'hover', 'return'] as readonly ReturningBladePhase[]) {
        cosSpy.mockClear();
        sinSpy.mockClear();

        const g = new R90GraphicsSpy();
        drawDeliveryProjectile(
          g,
          {
            x: 270,
            y: 440,
            vx: 0,
            vy: -420,
            radius: 9,
            delivery: 'returning_blade',
            bladePhase,
          },
          true,
          1.0,
          310,
        );
        g.assertClean(`returning_blade trig budget (${bladePhase})`);

        const totalTrig = cosSpy.mock.calls.length + sinSpy.mock.calls.length;
        expect(
          totalTrig,
          `returning_blade(${bladePhase}): cached Pass-1 teeth use <= 24 cos+sin calls (was 48)`,
        ).toBeLessThanOrEqual(24);
      }
    } finally {
      cosSpy.mockRestore();
      sinSpy.mockRestore();
    }

    // Source hygiene & zero-GC verification on src/render/turretVisuals.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/turretVisuals.ts'), 'utf8');
    expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g), 'zero banned terms').toBeNull();
    expect(
      src.match(/@ts-ignore|@ts-expect-error|eslint-disable|console\.log|Math\.random/g),
      'zero forbidden pragmas/logging/RNG',
    ).toBeNull();
    expect(src.match(/:\s*any\b|\bas\s+any\b/g), 'zero any casts').toBeNull();
    expect(src.match(/\.\s*(strokePath|arc|fillCircle|strokeCircle|fillPath)\s*\(/g), 'zero forbidden WebGL calls').toBeNull();
    const hotPath = src.slice(src.indexOf('export function drawDeliveryProjectile('));
    expect(hotPath).not.toMatch(/new\s+[A-Z]/);
    expect(hotPath).not.toMatch(/=>/);
  });
});
