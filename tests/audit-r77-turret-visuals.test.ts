import { describe, expect, it } from 'vitest';
import {
  drawBurnZone,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  resolveTurretThermalPalette,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type ReturningBladePhase,
  type TurretClipBounds,
} from '../src/render/turretVisuals.ts';

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const CHASSIS_STEEL_HEX = 0x7e8896;
const CHASSIS_BRIGHT_HEX = 0x9aa4b2;
const CHASSIS_TRIM_HEX = 0xd9cbb5;
const HAZARD_STRIPE_HEX = 0xbc8025;
const BRIGHT_FLASH_HEX = 0xfffdf7;
const MIN_WCAG_CR = 3.05;
const MIN_NORMAL_CLEARANCE_PX = 1.0;
const EXACT_PAD_CLEARANCE_PX = 1.19;

const FLASH_TIERS_8 = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '99%', flashVisible: true, flashIntensity: 0.99 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

const HEAT_REGIMES = [
  { label: 'cool', heatRatio: 0.15, inRedline: false, overheated: false },
  { label: 'warm', heatRatio: 0.55, inRedline: false, overheated: false },
  { label: 'redline', heatRatio: 0.8, inRedline: true, overheated: false },
  { label: 'critical', heatRatio: 0.95, inRedline: false, overheated: true },
] as const;

// Mirrors BURN_ORBIT_SPARK_TABLE in src/render/turretVisuals.ts for endpoint verification
const ORBIT_SPARK_SPECS = [
  { hz: 1.18, baseSize: 2.2 },
  { hz: 1.36, baseSize: 1.9 },
  { hz: 1.52, baseSize: 2.1 },
  { hz: 1.66, baseSize: 1.8 },
  { hz: 1.78, baseSize: 2.0 },
] as const;

const BURN_ZONE_EXPECTED_TRI_COUNT = 200;
const BURN_ZONE_FLECK_COUNT = 6;
const BURN_ZONE_ORBIT_SPARK_COUNT = 5;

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

class AuditGraphicsSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private order = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(_lineWidth: number, _color: number, _alpha = 1): this {
    return this;
  }

  fillRect(_x: number, _y: number, _width: number, _height: number): this {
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
      order: this.order,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    this.order += 1;
    return this;
  }

  beginPath(): this {
    return this;
  }

  moveTo(_x: number, _y: number): this {
    return this;
  }

  lineTo(_x: number, _y: number): this {
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  assertAllFinite(label: string): void {
    for (const tri of this.triangles) {
      for (const v of [tri.color, tri.alpha, tri.x0, tri.y0, tri.x1, tri.y1, tri.x2, tri.y2]) {
        expect(Number.isFinite(v), `${label}: non-finite coordinate/style ${v}`).toBe(true);
      }
    }
  }
}

/** Signed clearance of point (px, py) strictly inside convex polygon vertices; positive means inside every edge by >= returned px. */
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

/** Minimum inward perpendicular edge distance from all 3 vertices of `fg` to the edges of `backing`. */
function minTriangleNormalClearance(backing: RecordedTri, fg: RecordedTri): number {
  const bkVerts: readonly (readonly [number, number])[] = [
    [backing.x0, backing.y0],
    [backing.x1, backing.y1],
    [backing.x2, backing.y2],
  ];
  return Math.min(
    minInwardPolygonDistance(bkVerts, fg.x0, fg.y0),
    minInwardPolygonDistance(bkVerts, fg.x1, fg.y1),
    minInwardPolygonDistance(bkVerts, fg.x2, fg.y2),
  );
}

/** Finds the backing triangle that encloses `fg` with maximum normal clearance. */
function findBestBackingTriangle(
  backings: readonly RecordedTri[],
  fg: RecordedTri,
): { readonly backing: RecordedTri; readonly clearance: number } | null {
  let best: RecordedTri | null = null;
  let bestClearance = Number.NEGATIVE_INFINITY;
  for (const bk of backings) {
    const c = minTriangleNormalClearance(bk, fg);
    if (c > bestClearance) {
      bestClearance = c;
      best = bk;
    }
  }
  if (best === null) {
    return null;
  }
  return { backing: best, clearance: bestClearance };
}

function triMaxDistFrom(tri: RecordedTri, cx: number, cy: number): number {
  return Math.max(
    Math.hypot(tri.x0 - cx, tri.y0 - cy),
    Math.hypot(tri.x1 - cx, tri.y1 - cy),
    Math.hypot(tri.x2 - cx, tri.y2 - cy),
  );
}

function triCentroid(tri: RecordedTri): readonly [number, number] {
  return [(tri.x0 + tri.x1 + tri.x2) / 3, (tri.y0 + tri.y1 + tri.y2) / 3];
}

function assertClipBounds(
  tris: readonly RecordedTri[],
  clip: TurretClipBounds,
  label: string,
): void {
  for (const tri of tris) {
    for (const x of [tri.x0, tri.x1, tri.x2]) {
      expect(x, `${label}: x=${x} >= minX=${clip.minX}`).toBeGreaterThanOrEqual(clip.minX - 1e-6);
      expect(x, `${label}: x=${x} <= maxX=${clip.maxX}`).toBeLessThanOrEqual(clip.maxX + 1e-6);
    }
    for (const y of [tri.y0, tri.y1, tri.y2]) {
      expect(y, `${label}: y=${y} >= minY=${clip.minY}`).toBeGreaterThanOrEqual(clip.minY - 1e-6);
      expect(y, `${label}: y=${y} <= maxY=${clip.maxY}`).toBeLessThanOrEqual(clip.maxY + 1e-6);
    }
  }
}

describe('R77 + R78 Turret Visuals Audit Closure: [R77-F5a], [R77-F5b], [R78-F2], [R78-F1]', () => {
  it('1. [R77-F5a · P1] backs returning_blade barrel teeth with +1.2px normal-offset 0x0d1015 triangles in strict 2-Pass order, CR >= 3.05:1 (float & 8-bit) across all heat regimes & 8 flash tiers, and 0 strokePath', () => {
    const cx = 270;
    const cy = 840;
    const darkRgb = unpackHex(DARK_BACKING_HEX);
    const darkLum = rgbLum(darkRgb);

    // Backing itself clears >= 3.05:1 over bright steel prongs, disc rim, and fork trim
    for (const [bgLabel, bgHex] of [
      ['steel 0x7e8896', CHASSIS_STEEL_HEX],
      ['bright 0x9aa4b2', CHASSIS_BRIGHT_HEX],
      ['trim 0xd9cbb5', CHASSIS_TRIM_HEX],
    ] as const) {
      const cr = contrastRatio(darkLum, rgbLum(unpackHex(bgHex)));
      expect(cr, `0x0d1015 tooth backing vs ${bgLabel} CR >= 3.05`).toBeGreaterThanOrEqual(
        MIN_WCAG_CR,
      );
    }

    for (const angle of [-Math.PI * 0.5, -0.95, 0.35] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const recoil = 0;
      const discAxial = 4 - recoil + 21.5;
      const discX = cx + cos * discAxial;
      const discY = cy + sin * discAxial;

      for (const regime of HEAT_REGIMES) {
        let prevLumF = -1;
        let prevLum8 = -1;

        for (const tier of FLASH_TIERS_8) {
          const g = new AuditGraphicsSpy();
          drawTurretBarrelProfile(
            g,
            cx,
            cy,
            angle,
            recoil,
            'returning_blade',
            regime.heatRatio,
            regime.inRedline,
            tier.flashVisible,
            tier.flashIntensity,
            regime.overheated,
          );
          expect(g.strokePathCalls).toBe(0);
          expect(g.forbiddenCalls).toEqual([]);
          g.assertAllFinite(`returning_blade barrel ${regime.label}@${tier.label}`);

          const thermal = resolveTurretThermalPalette(
            regime.heatRatio,
            regime.inRedline,
            tier.flashVisible,
            tier.flashIntensity,
            regime.overheated,
          );

          // The 4 protruding sawblade teeth sit on the loaded disc (outer tip radius = discR + 2.9 = 10.3)
          const fgTeeth = g.triangles.filter((t) => {
            if (t.color !== thermal.color || Math.abs(t.alpha - thermal.alpha) > 1e-6) {
              return false;
            }
            const maxR = triMaxDistFrom(t, discX, discY);
            const [tx, ty] = triCentroid(t);
            const centR = Math.hypot(tx - discX, ty - discY);
            return maxR >= 9.8 && maxR <= 10.8 && centR >= 7.0 && centR <= 9.5;
          });
          expect(
            fgTeeth.length,
            `returning_blade barrel ${regime.label}@${tier.label} angle=${angle.toFixed(2)}: 4 fg teeth`,
          ).toBe(4);

          // The 4 0x0d1015 dark backing triangles around the disc teeth
          const toothBackings = g.triangles.filter(
            (t) =>
              t.color === DARK_BACKING_HEX &&
              t.alpha === 1 &&
              triMaxDistFrom(t, discX, discY) >= 11.0,
          );
          expect(
            toothBackings.length,
            `returning_blade barrel ${regime.label}@${tier.label} angle=${angle.toFixed(2)}: 4 dark tooth backings`,
          ).toBe(4);

          // Strict 2-Pass: ALL 4 tooth dark backings precede ALL 4 foreground teeth
          const maxBkOrder = Math.max(...toothBackings.map((t) => t.order));
          const minFgOrder = Math.min(...fgTeeth.map((t) => t.order));
          expect(
            maxBkOrder,
            `returning_blade barrel ${regime.label}@${tier.label}: strict 2-Pass backing (${maxBkOrder}) < fg (${minFgOrder})`,
          ).toBeLessThan(minFgOrder);

          // Every foreground tooth vertex clears >= 1.19px inward from its matched dark backing edges
          for (let ti = 0; ti < fgTeeth.length; ti += 1) {
            const match = findBestBackingTriangle(toothBackings, fgTeeth[ti]!);
            expect(match, `tooth[${ti}] matched backing`).not.toBeNull();
            expect(
              match!.clearance,
              `returning_blade barrel tooth[${ti}] normal clearance=${match!.clearance.toFixed(4)}px >= ${EXACT_PAD_CLEARANCE_PX}px`,
            ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
          }

          // WCAG 1.4.11 >= 3.05:1 (float & 8-bit) of tooth foreground over 0x0d1015@1.0 backing
          const fgRgb = unpackHex(fgTeeth[0]!.color);
          const fgAlpha = fgTeeth[0]!.alpha;
          const outF = blendFloat(fgRgb, fgAlpha, darkRgb);
          const out8 = blend8Bit(fgRgb, fgAlpha, darkRgb);
          const lumF = rgbLum(outF);
          const lum8 = rgbLum(out8);
          expect(
            contrastRatio(lumF, darkLum),
            `returning_blade barrel ${regime.label}@${tier.label} float CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            contrastRatio(lum8, darkLum),
            `returning_blade barrel ${regime.label}@${tier.label} 8-bit CR >= 3.05`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          // Strict flash monotonicity across all 8 tiers (0/1/5/25/50/75/99/100%)
          if (prevLumF >= 0) {
            expect(lumF, `barrel teeth ${regime.label} float monotonic at ${tier.label}`).toBeGreaterThanOrEqual(
              prevLumF - 1e-12,
            );
            expect(lum8, `barrel teeth ${regime.label} 8-bit monotonic at ${tier.label}`).toBeGreaterThanOrEqual(
              prevLum8 - 1e-12,
            );
          }
          prevLumF = lumF;
          prevLum8 = lum8;
        }
      }
    }
  });

  it('2. [R77-F5b · P1] maintains >= 1.0px (exact 1.2px) outward edge-normal backing clearance on all 4 sharp projectile tips (returning_blade, pierce_slug, breach_scatter, escalating_lance) in strict 2-Pass with 0 strokePath & clip compliance', () => {
    const headings: readonly (readonly [string, number, number])[] = [
      ['vertical', 0, -900],
      ['oblique', 360, -480],
    ];

    // 2A. returning_blade projectile: all 4 rotating sawblade teeth across outbound/hover/return
    for (const bladePhase of ['outbound', 'hover', 'return'] as readonly ReturningBladePhase[]) {
      for (const radius of [6, 10] as const) {
        for (const timeMs of [0, 125, 370] as const) {
          const g = new AuditGraphicsSpy();
          const proj: DeliveryProjectileSnapshot = {
            x: 270,
            y: 440,
            vx: 0,
            vy: -420,
            radius,
            delivery: 'returning_blade',
            bladePhase,
          };
          drawDeliveryProjectile(g, proj, false, 0, timeMs);
          expect(g.strokePathCalls).toBe(0);
          expect(g.forbiddenCalls).toEqual([]);
          g.assertAllFinite(`returning_blade(${bladePhase}, r=${radius}, t=${timeMs})`);

          const pass1Bks = g.triangles.filter(
            (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
          );
          const isHot = bladePhase === 'hover' || bladePhase === 'return';
          const expectedRimColor = isHot ? 0xf5a646 : 0x82bedc;
          const bladeR = Math.max(9.5, radius * (isHot ? 1.24 : 1.05));
          const toothOuterR = bladeR + (isHot ? 5.2 : 3.8);

          // Foreground teeth are the 4 single triangles whose outermost vertex hits toothOuterR
          const fgTeeth = g.triangles.filter(
            (t) =>
              t.color === expectedRimColor &&
              Math.abs(triMaxDistFrom(t, proj.x, proj.y) - toothOuterR) < 0.15,
          );
          expect(fgTeeth.length, `returning_blade(${bladePhase}, r=${radius}): 4 fg teeth`).toBe(4);

          // Pass 1 tooth backings are the last 4 triangles of Pass 1 (after 16*2=32 outer-ring backing tris)
          const toothBks = pass1Bks.slice(-4);
          expect(toothBks.length).toBe(4);
          expect(Math.max(...pass1Bks.map((t) => t.order))).toBeLessThan(
            Math.min(...fgTeeth.map((t) => t.order)),
          );

          for (let ti = 0; ti < fgTeeth.length; ti += 1) {
            const match = findBestBackingTriangle(toothBks, fgTeeth[ti]!);
            expect(match).not.toBeNull();
            expect(
              match!.clearance,
              `returning_blade(${bladePhase}, r=${radius}, t=${timeMs}) tooth[${ti}] clearance=${match!.clearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
            ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
          }
        }
      }
    }

    // 2B. pierce_slug projectile: BOTH sharp molten wake AND sharp armor-piercing nosecone
    for (const [hLabel, vx, vy] of headings) {
      for (const spec of [
        { label: 'base-r4', radius: 4, inRedline: false, isCrit: false },
        { label: 'base-r6', radius: 6, inRedline: false, isCrit: false },
        { label: 'redline-crit-r4', radius: 4, inRedline: true, isCrit: true },
        { label: 'redline-crit-r6', radius: 6, inRedline: true, isCrit: true },
      ] as const) {
        const g = new AuditGraphicsSpy();
        const proj: DeliveryProjectileSnapshot = {
          x: 270,
          y: 440,
          vx,
          vy,
          radius: spec.radius,
          delivery: 'pierce_slug',
          inRedline: spec.inRedline,
          isCrit: spec.isCrit,
        };
        drawDeliveryProjectile(g, proj, false, 0, 250);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);
        g.assertAllFinite(`pierce_slug(${hLabel}, ${spec.label})`);

        const pass1Bks = g.triangles.filter(
          (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
        );
        // Pass 1 emits [wakeBk, noseBk, spineQuad0, spineQuad1]
        expect(pass1Bks.length).toBe(4);
        const wakeBk = pass1Bks[0]!;
        const noseBk = pass1Bks[1]!;

        // Foreground wake is the first triangle after Pass 1 (color 0xf5a646)
        const fgWake = g.triangles.find((t) => t.color === 0xf5a646)!;
        expect(fgWake).toBeDefined();
        // Foreground nosecone is the single 0xf7d88a triangle preceding the 2-triangle spine quad
        const coreTris = g.triangles.filter((t) => t.color === 0xf7d88a);
        expect(coreTris.length).toBe(3); // 1 nosecone + 2 spine quad triangles
        const fgNose = coreTris[0]!;

        // Strict 2-Pass order
        const maxPass1Order = Math.max(...pass1Bks.map((t) => t.order));
        expect(maxPass1Order).toBeLessThan(fgWake.order);
        expect(maxPass1Order).toBeLessThan(fgNose.order);

        const wakeClearance = minTriangleNormalClearance(wakeBk, fgWake);
        const noseClearance = minTriangleNormalClearance(noseBk, fgNose);
        expect(
          wakeClearance,
          `pierce_slug(${hLabel}, ${spec.label}) wake clearance=${wakeClearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
        ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
        expect(
          noseClearance,
          `pierce_slug(${hLabel}, ${spec.label}) nosecone clearance=${noseClearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
        ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
      }
    }

    // 2C. breach_scatter projectile: fan wake + primary diamond + 2 trailing splinters
    for (const [hLabel, vx, vy] of headings) {
      for (const radius of [4, 5, 8] as const) {
        const g = new AuditGraphicsSpy();
        const proj: DeliveryProjectileSnapshot = {
          x: 270,
          y: 440,
          vx,
          vy,
          radius,
          delivery: 'breach_scatter',
        };
        drawDeliveryProjectile(g, proj, false, 0, 250);
        expect(g.strokePathCalls).toBe(0);
        expect(g.forbiddenCalls).toEqual([]);
        g.assertAllFinite(`breach_scatter(${hLabel}, r=${radius})`);

        const pass1Bks = g.triangles.filter(
          (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
        );
        const fgTris = g.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        // Pass 1: 1 fan + 2 diamond + 2 splinters = 5 tris; Pass 2: 1 fan + 2 diamond + 2 splinters = 5 tris
        expect(pass1Bks.length).toBe(5);
        expect(fgTris.length).toBe(5);
        expect(Math.max(...pass1Bks.map((t) => t.order))).toBeLessThan(
          Math.min(...fgTris.map((t) => t.order)),
        );

        // Fan triangle (idx 0), splinter 1 (idx 3), splinter 2 (idx 4)
        for (const [partName, idx] of [
          ['fan', 0],
          ['splinter1', 3],
          ['splinter2', 4],
        ] as const) {
          const clearance = minTriangleNormalClearance(pass1Bks[idx]!, fgTris[idx]!);
          expect(
            clearance,
            `breach_scatter(${hLabel}, r=${radius}) ${partName} clearance=${clearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
          ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
        }

        // Primary diamond quad (idx 1 & 2 share diagonal v0->v2): reconstruct 4 outer vertices
        const bkD0 = pass1Bks[1]!;
        const bkD1 = pass1Bks[2]!;
        const fgD0 = fgTris[1]!;
        const fgD1 = fgTris[2]!;
        const bkDiamondVerts: readonly (readonly [number, number])[] = [
          [bkD0.x0, bkD0.y0],
          [bkD0.x1, bkD0.y1],
          [bkD0.x2, bkD0.y2],
          [bkD1.x2, bkD1.y2],
        ];
        const fgDiamondVerts: readonly (readonly [number, number])[] = [
          [fgD0.x0, fgD0.y0],
          [fgD0.x1, fgD0.y1],
          [fgD0.x2, fgD0.y2],
          [fgD1.x2, fgD1.y2],
        ];
        let minDiamondClearance = Number.POSITIVE_INFINITY;
        for (const [dx, dy] of fgDiamondVerts) {
          minDiamondClearance = Math.min(
            minDiamondClearance,
            minInwardPolygonDistance(bkDiamondVerts, dx, dy),
          );
        }
        expect(
          minDiamondClearance,
          `breach_scatter(${hLabel}, r=${radius}) primary diamond clearance=${minDiamondClearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
        ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
      }
    }

    // 2D. escalating_lance projectile: sharp needle spearhead across piercedCount=0/2/5 & redline
    for (const [hLabel, vx, vy] of headings) {
      for (const piercedCount of [0, 2, 5] as const) {
        for (const inRedline of [false, true] as const) {
          const g = new AuditGraphicsSpy();
          const proj: DeliveryProjectileSnapshot = {
            x: 270,
            y: 440,
            vx,
            vy,
            radius: 5,
            delivery: 'escalating_lance',
            piercedCount,
            inRedline,
          };
          drawDeliveryProjectile(g, proj, false, 0, 250);
          expect(g.strokePathCalls).toBe(0);
          expect(g.forbiddenCalls).toEqual([]);
          g.assertAllFinite(`escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline})`);

          const pass1Bks = g.triangles.filter(
            (t) => t.color === DARK_BACKING_HEX && Math.abs(t.alpha - 0.85) < 1e-4,
          );
          const fgTris = g.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
          // Pass 1 emits [sheath0, sheath1, spearheadBk, ...chevrons]; Pass 2 emits [sheath0, sheath1, spearheadFg, spine0, spine1, ...chevrons]
          expect(Math.max(...pass1Bks.map((t) => t.order))).toBeLessThan(
            Math.min(...fgTris.map((t) => t.order)),
          );
          const spearBk = pass1Bks[2]!;
          const spearFg = fgTris[2]!;
          const clearance = minTriangleNormalClearance(spearBk, spearFg);
          expect(
            clearance,
            `escalating_lance(${hLabel}, p=${piercedCount}, red=${inRedline}) spearhead clearance=${clearance.toFixed(4)}px >= ${MIN_NORMAL_CLEARANCE_PX}px`,
          ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);
        }
      }
    }

    // 2E. Clip bounds compliance & degenerate/extreme radius safety across all 4 deliveries
    const clip: TurretClipBounds = { minX: 252, maxX: 288, minY: 424, maxY: 462 };
    for (const delivery of [
      'returning_blade',
      'pierce_slug',
      'breach_scatter',
      'escalating_lance',
    ] as const) {
      const gClip = new AuditGraphicsSpy();
      drawDeliveryProjectile(
        gClip,
        {
          x: 270,
          y: 440,
          vx: 0,
          vy: -800,
          radius: 8,
          delivery,
          bladePhase: 'return',
          piercedCount: 4,
          inRedline: true,
        },
        true,
        1,
        250,
        clip,
      );
      expect(gClip.strokePathCalls).toBe(0);
      gClip.assertAllFinite(`${delivery} clipped`);
      assertClipBounds(gClip.triangles, clip, `${delivery} clipped`);

      // Non-finite (NaN / Infinity), non-positive, and huge finite radii must emit only finite coordinates
      for (const edgeRadius of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5, 1e4] as const) {
        const gSafe = new AuditGraphicsSpy();
        drawDeliveryProjectile(
          gSafe,
          { x: 270, y: 440, vx: 0, vy: -800, radius: edgeRadius, delivery },
          false,
          0,
          250,
        );
        gSafe.assertAllFinite(`${delivery} radius=${edgeRadius}`);
      }
    }
  });

  it('3. [R78-F2 · P1] backs escalating_lance barrel spear tip with +1.2px normal-offset 0x0d1015 triangle in strict 2-Pass order, CR >= 3.05:1 (float & 8-bit) across all heat regimes & 8 flash tiers, and 0 strokePath', () => {
    const cx = 270;
    const cy = 860;
    const darkRgb = unpackHex(DARK_BACKING_HEX);
    const darkLum = rgbLum(darkRgb);

    // Backing itself clears >= 3.05:1 against hazard stripe #bc8025 & bright flash #FFFDF7
    expect(contrastRatio(darkLum, rgbLum(unpackHex(HAZARD_STRIPE_HEX)))).toBeGreaterThanOrEqual(
      MIN_WCAG_CR,
    );
    expect(contrastRatio(darkLum, rgbLum(unpackHex(BRIGHT_FLASH_HEX)))).toBeGreaterThanOrEqual(
      MIN_WCAG_CR,
    );

    for (const angle of [-Math.PI * 0.5, -0.75] as const) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      for (const recoil of [0, 6] as const) {
        const s = 5 - recoil;
        const tipEnd = s + 48.5;
        const expectedTipX = cx + cos * tipEnd;
        const expectedTipY = cy + sin * tipEnd;

        for (const regime of HEAT_REGIMES) {
          let prevLumF = -1;
          let prevLum8 = -1;

          for (const tier of FLASH_TIERS_8) {
            const g = new AuditGraphicsSpy();
            drawTurretBarrelProfile(
              g,
              cx,
              cy,
              angle,
              recoil,
              'escalating_lance',
              regime.heatRatio,
              regime.inRedline,
              tier.flashVisible,
              tier.flashIntensity,
              regime.overheated,
            );
            expect(g.strokePathCalls).toBe(0);
            expect(g.forbiddenCalls).toEqual([]);
            g.assertAllFinite(`escalating_lance barrel ${regime.label}@${tier.label}`);

            const thermal = resolveTurretThermalPalette(
              regime.heatRatio,
              regime.inRedline,
              tier.flashVisible,
              tier.flashIntensity,
              regime.overheated,
            );

            // Foreground spearhead triangle has vertex matching (expectedTipX, expectedTipY)
            const fgSpearIdx = g.triangles.findIndex(
              (t) =>
                t.color === thermal.color &&
                Math.abs(t.alpha - thermal.alpha) < 1e-6 &&
                Math.hypot(t.x1 - expectedTipX, t.y1 - expectedTipY) < 1e-3,
            );
            expect(
              fgSpearIdx,
              `escalating_lance barrel ${regime.label}@${tier.label}: foreground spearhead found`,
            ).toBeGreaterThan(0);

            const fgSpear = g.triangles[fgSpearIdx]!;
            const bkSpear = g.triangles[fgSpearIdx - 1]!;
            expect(
              bkSpear.color,
              `escalating_lance barrel ${regime.label}@${tier.label}: triangle immediately before spearhead must be 0x0d1015`,
            ).toBe(DARK_BACKING_HEX);
            expect(bkSpear.alpha).toBe(1);
            expect(bkSpear.order).toBeLessThan(fgSpear.order);

            // Existing 0x11151d base collar remains intact before spearhead backing
            const hasCollarBefore = g.triangles
              .slice(0, fgSpearIdx - 1)
              .some((t) => t.color === CHASSIS_DARK_HEX);
            expect(hasCollarBefore).toBe(true);

            // Exact +1.2px outward normal clearance on all 3 edges (eliminating 6.3px overhang)
            const clearance = minTriangleNormalClearance(bkSpear, fgSpear);
            expect(
              clearance,
              `escalating_lance barrel ${regime.label}@${tier.label} spearhead normal clearance=${clearance.toFixed(4)}px >= ${EXACT_PAD_CLEARANCE_PX}px`,
            ).toBeGreaterThanOrEqual(EXACT_PAD_CLEARANCE_PX);

            // WCAG >= 3.05:1 (float & 8-bit) over 0x0d1015@1.0 backing + strict 8-tier monotonicity
            const fgRgb = unpackHex(fgSpear.color);
            const lumF = rgbLum(blendFloat(fgRgb, fgSpear.alpha, darkRgb));
            const lum8 = rgbLum(blend8Bit(fgRgb, fgSpear.alpha, darkRgb));
            expect(
              contrastRatio(lumF, darkLum),
              `escalating_lance barrel ${regime.label}@${tier.label} float CR >= 3.05`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
            expect(
              contrastRatio(lum8, darkLum),
              `escalating_lance barrel ${regime.label}@${tier.label} 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

            if (prevLumF >= 0) {
              expect(lumF).toBeGreaterThanOrEqual(prevLumF - 1e-12);
              expect(lum8).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
            }
            prevLumF = lumF;
            prevLum8 = lum8;
          }
        }
      }
    }
  });

  it('4. [R78-F1 · P2] scales drawBurnZone orbital sparkSize flicker linearly by effFlash so 0%->1% delta <= 1% of full amplitude, preserves exact 0%/100% endpoints, stays monotonic, and keeps 200 triangles', () => {
    const zone: BurnZoneSnapshot = {
      x: 270,
      y: 360,
      radius: 72,
      remainingTicks: 120,
      maxTicks: 156,
    };
    const seedBase = zone.x * 0.013 + zone.y * 0.007;
    const maxOrbitSparkSize = zone.radius * 0.24;

    const extractOrbitSparkSizes = (
      flashVisible: boolean,
      flashIntensity: number,
      timeMs: number,
    ): readonly number[] => {
      const g = new AuditGraphicsSpy();
      drawBurnZone(g, zone, flashVisible, flashIntensity, timeMs);
      expect(g.strokePathCalls).toBe(0);
      expect(g.forbiddenCalls).toEqual([]);
      expect(g.triangles.length).toBe(BURN_ZONE_EXPECTED_TRI_COUNT);
      g.assertAllFinite(`burnZone t=${timeMs}`);

      // Step 5 emits 5 diamond quads (10 triangles) immediately before Step 6's 6 rising ember flecks
      const sparkStart = g.triangles.length - BURN_ZONE_FLECK_COUNT - BURN_ZONE_ORBIT_SPARK_COUNT * 2;
      const sizes: number[] = [];
      for (let k = 0; k < BURN_ZONE_ORBIT_SPARK_COUNT; k += 1) {
        const t0 = g.triangles[sparkStart + k * 2]!;
        const t1 = g.triangles[sparkStart + k * 2 + 1]!;
        const minY = Math.min(t0.y0, t0.y1, t0.y2, t1.y0, t1.y1, t1.y2);
        const maxY = Math.max(t0.y0, t0.y1, t0.y2, t1.y0, t1.y1, t1.y2);
        sizes.push((maxY - minY) * 0.5);
      }
      return sizes;
    };

    // Build exact peak (sin=+1 -> flicker01=1) and trough (sin=-1 -> flicker01=0) timestamps for every spark
    const timestamps: number[] = [0, 250, 777];
    for (let k = 0; k < ORBIT_SPARK_SPECS.length; k += 1) {
      const hz = ORBIT_SPARK_SPECS[k]!.hz;
      const phase0 = seedBase * 3.7 + k * 1.9;
      const targetPeak = Math.PI * 0.5;
      const peakSec = (((targetPeak - phase0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      timestamps.push((peakSec / (Math.PI * 2 * hz)) * 1000);
      const targetTrough = Math.PI * 1.5;
      const troughSec = (((targetTrough - phase0) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      timestamps.push((troughSec / (Math.PI * 2 * hz)) * 1000);
    }

    for (const timeMs of timestamps) {
      const timeSec = timeMs * 0.001;
      const tierSizes = FLASH_TIERS_8.map((tier) =>
        extractOrbitSparkSizes(tier.flashVisible, tier.flashIntensity, timeMs),
      );

      for (let k = 0; k < ORBIT_SPARK_SPECS.length; k += 1) {
        const spec = ORBIT_SPARK_SPECS[k]!;
        const expectedFlicker01 =
          0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * spec.hz + seedBase * 3.7 + k * 1.9);
        const expected0 = Math.min(spec.baseSize * 0.85, maxOrbitSparkSize);
        const expected100 = Math.min(
          spec.baseSize * (0.85 + 0.25 * expectedFlicker01),
          maxOrbitSparkSize,
        );
        const fullAmpPx = spec.baseSize * 0.25;

        const size0 = tierSizes[0]![k]!;
        const size1 = tierSizes[1]![k]!;
        const size100 = tierSizes[tierSizes.length - 1]![k]!;

        // Exact 0% and 100% endpoint preservation
        expect(size0, `spark[${k}] @0% t=${timeMs.toFixed(1)}`).toBeCloseTo(expected0, 6);
        expect(size100, `spark[${k}] @100% t=${timeMs.toFixed(1)}`).toBeCloseTo(expected100, 6);

        // Smooth 0% -> 1% transition: strictly <= 1% of full flicker amplitude
        const step01 = Math.abs(size1 - size0);
        expect(
          step01,
          `spark[${k}] 0%->1% delta=${step01.toFixed(6)}px must be <= 1% of full amp (${(0.01 * fullAmpPx).toFixed(6)}px)`,
        ).toBeLessThanOrEqual(0.01 * fullAmpPx + 1e-9);

        // Strict monotonicity across all 8 flash tiers
        for (let ti = 1; ti < FLASH_TIERS_8.length; ti += 1) {
          expect(
            tierSizes[ti]![k]!,
            `spark[${k}] monotonic ${FLASH_TIERS_8[ti - 1]!.label}->${FLASH_TIERS_8[ti]!.label}`,
          ).toBeGreaterThanOrEqual(tierSizes[ti - 1]![k]! - 1e-9);
        }
      }
    }
  });
});
