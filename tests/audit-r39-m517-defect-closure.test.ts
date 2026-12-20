import { describe, expect, it } from 'vitest';
import {
  createBulwarkAuraToneScratch,
  drawDeliveryProjectile,
  fillBulwarkAuraVisualTone,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretClipBounds,
} from '../src/render/index.ts';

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

class AuditSpyWebGL implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  private seq = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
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
  closePath(): this {
    return this;
  }
  fillPath(): this {
    return this;
  }
  strokePath(): this {
    return this;
  }
}

function unpackRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function packRgb(r: number, g: number, b: number): number {
  return ((Math.round(r) & 0xff) << 16) | ((Math.round(g) & 0xff) << 8) | (Math.round(b) & 0xff);
}

function relLumFloat(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function compositeHexOver(fgHex: number, fgAlpha: number, bgHex: number): number {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  return packRgb(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function compositeMetrics(
  fgHex: number,
  fgAlpha: number,
  bgHex: number,
): { lumFloat: number; lum8: number; crFloat: number; cr8: number } {
  const [fr, fg, fb] = unpackRgb(fgHex);
  const [br, bg, bb] = unpackRgb(bgHex);
  const a = Math.max(0, Math.min(1, fgAlpha));
  const rf = fr * a + br * (1 - a);
  const gf = fg * a + bg * (1 - a);
  const bf = fb * a + bb * (1 - a);
  const bgL = relLumFloat(br, bg, bb);
  const lumFloat = relLumFloat(rf, gf, bf);
  const lum8 = relLumFloat(Math.round(rf), Math.round(gf), Math.round(bf));
  return {
    lumFloat,
    lum8,
    crFloat: (Math.max(lumFloat, bgL) + 0.05) / (Math.min(lumFloat, bgL) + 0.05),
    cr8: (Math.max(lum8, bgL) + 0.05) / (Math.min(lum8, bgL) + 0.05),
  };
}

function pointInTri(px: number, py: number, t: RecordedTri): boolean {
  const d1 = (px - t.x1) * (t.y0 - t.y1) - (t.x0 - t.x1) * (py - t.y1);
  const d2 = (px - t.x2) * (t.y1 - t.y2) - (t.x1 - t.x2) * (py - t.y2);
  const d3 = (px - t.x0) * (t.y2 - t.y0) - (t.x2 - t.x0) * (py - t.y0);
  const hasNeg = d1 < -1e-6 || d2 < -1e-6 || d3 < -1e-6;
  const hasPos = d1 > 1e-6 || d2 > 1e-6 || d3 > 1e-6;
  return !(hasNeg && hasPos);
}

/** Signed inward perpendicular distance of point (px, py) to the nearest edge of a triangle (>= 0 inside). */
function minInwardEdgeDistance(px: number, py: number, tri: RecordedTri): number {
  const pts: ReadonlyArray<readonly [number, number]> = [
    [tri.x0, tri.y0],
    [tri.x1, tri.y1],
    [tri.x2, tri.y2],
  ];
  const area2 =
    (tri.x1 - tri.x0) * (tri.y2 - tri.y0) - (tri.y1 - tri.y0) * (tri.x2 - tri.x0);
  const orient = area2 >= 0 ? 1 : -1;
  let minDist = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[(i + 1) % 3]!;
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.hypot(ex, ey);
    if (len <= 1e-9) continue;
    // Left-hand inward normal for CCW triangle (flipped if CW)
    const nx = (-ey / len) * orient;
    const ny = (ex / len) * orient;
    const d = (px - ax) * nx + (py - ay) * ny;
    if (d < minDist) {
      minDist = d;
    }
  }
  return minDist;
}

const DARK_BACKING_HEX = 0x0d1015;
const CHASSIS_DARK_HEX = 0x11151d;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

describe('[Audit R39] M5-17A 3-Defect Closure (2x P1 + 1x P2)', () => {
  it('1. [R39 #1 P1] caps all redline outer translucent glows strictly < 0.99 (<= 0.98) across pierce_slug, breach_scatter, and escalating_lance so audit-r22 opaque-chassis underlay invariants hold at Flash 100%', () => {
    const redlineCases: ReadonlyArray<{
      readonly label: string;
      readonly proj: DeliveryProjectileSnapshot;
      readonly pickOuterGlow: (fg: readonly RecordedTri[]) => RecordedTri;
    }> = [
      {
        label: 'pierce_slug',
        proj: { x: 270, y: 400, vx: 0, vy: -940, radius: 6, delivery: 'pierce_slug', inRedline: true },
        pickOuterGlow: (fg) => fg[0]!,
      },
      {
        label: 'breach_scatter',
        proj: { x: 270, y: 400, vx: 0, vy: -860, radius: 5, delivery: 'breach_scatter', inRedline: true },
        pickOuterGlow: (fg) => fg[0]!,
      },
      ...[0, 1, 2, 3, 4, 5].map((piercedCount) => ({
        label: `escalating_lance:p${piercedCount}`,
        proj: {
          x: 270,
          y: 400,
          vx: 0,
          vy: -920,
          radius: 5,
          delivery: 'escalating_lance' as const,
          piercedCount,
          inRedline: true,
        },
        pickOuterGlow: (fg: readonly RecordedTri[]) => fg[0]!,
      })),
    ];

    for (const tc of redlineCases) {
      const spy = new AuditSpyWebGL();
      drawDeliveryProjectile(spy, tc.proj, true, 1.0, 250);
      const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      const outer = tc.pickOuterGlow(fg);
      expect(
        outer.alpha,
        `${tc.label} Flash 100% outer translucent glow alpha (${outer.alpha}) must stay strictly < 0.99 (<= 0.98)`,
      ).toBeLessThanOrEqual(0.98);

      // Replicate exact audit-r22.test.ts:793 opaque-underlay CR >= 3.0 check (strictly NOT skipping 0xb6c0ce dart alloy!)
      const structuralSkip = new Set([0x11151d, 0x181c24, 0x5d6775, 0x7e8896, 0x9aa4b2, 0xd9cbb5]);
      for (let i = 0; i < spy.triangles.length; i += 1) {
        const tri = spy.triangles[i]!;
        if (tri.color === DARK_BACKING_HEX || structuralSkip.has(tri.color)) continue;
        if (tri.alpha >= 0.99 && relLumFloat(...unpackRgb(tri.color)) < 0.25) continue;
        const cx = (tri.x0 + tri.x1 + tri.x2) / 3;
        const cy = (tri.y0 + tri.y1 + tri.y2) / 3;
        let underlyingBg: number | null = null;
        for (let j = i - 1; j >= 0; j -= 1) {
          const bg = spy.triangles[j]!;
          if (bg.alpha >= 0.99 && pointInTri(cx, cy, bg)) {
            underlyingBg = bg.color;
            break;
          }
        }
        if (underlyingBg !== null) {
          const m = compositeMetrics(tri.color, tri.alpha, underlyingBg);
          expect(
            m.crFloat,
            `${tc.label} tri #${i} (0x${tri.color.toString(16)}@${tri.alpha.toFixed(2)}) over opaque 0x${underlyingBg.toString(16)} CR >= 3.0`,
          ).toBeGreaterThanOrEqual(3.0);
        }
      }
    }
  });

  it('2. [R39 #2 P1] keeps pierce_slug redline spineW=3.6 strictly inside tapered nosecone (0 lateral poke-out) with >= 1.0px noseBk normal clearance and <= 4.6px recessed dark channel across r=2..12 & muzzleTailClampDist', () => {
    for (const radius of [2, 4, 5, 6, 8, 12] as const) {
      const spy = new AuditSpyWebGL();
      const proj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: -940,
        radius,
        delivery: 'pierce_slug',
        inRedline: true,
        isCrit: false,
      };
      drawDeliveryProjectile(spy, proj, true, 1.0, 250);

      // Pass-1 dark backing: [0]=wakeBk, [1]=noseBk, [2..3]=spineBk, [4..5]=dartCasingBk
      const pass1 = spy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
      const noseBk = pass1[1]!;
      const fg = spy.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
      // Pass-2: [0]=wake, [1..2]=dartAlloy, [3..4]=darkChannel(4.6px), [5]=nosecone, [6..7]=spine
      const darkChannel = fg.slice(3, 5);
      const nosecone = fg[5]!;
      const spine = fg.slice(6, 8);

      const channelW =
        Math.max(...darkChannel.flatMap((t) => [t.x0, t.x1, t.x2])) -
        Math.min(...darkChannel.flatMap((t) => [t.x0, t.x1, t.x2]));
      const spineMinX = Math.min(...spine.flatMap((t) => [t.x0, t.x1, t.x2]));
      const spineMaxX = Math.max(...spine.flatMap((t) => [t.x0, t.x1, t.x2]));
      const spineFrontY = Math.min(...spine.flatMap((t) => [t.y0, t.y1, t.y2]));
      const spineW = spineMaxX - spineMinX;

      expect(spineW, `r=${radius} redline spineW=3.6`).toBeCloseTo(3.6, 5);
      expect(channelW - spineW, `r=${radius} spine stays strictly inside 4.6px dark channel`).toBeGreaterThanOrEqual(
        0.95,
      );

      // Both forward corners of the redline tungsten spine MUST stay strictly inside the tapered nosecone (0 blunt shoulder)
      // AND have >= 1.0px inward normal clearance to noseBk!
      for (const [cornerLabel, cx, cy] of [
        ['front-left', spineMinX, spineFrontY],
        ['front-right', spineMaxX, spineFrontY],
      ] as const) {
        const noseMargin = minInwardEdgeDistance(cx, cy, nosecone);
        expect(
          noseMargin,
          `r=${radius} ${cornerLabel} (${cx.toFixed(2)},${cy.toFixed(2)}) inside nosecone (margin=${noseMargin.toFixed(3)}px >= 0)`,
        ).toBeGreaterThanOrEqual(-1e-4);

        const bkMargin = minInwardEdgeDistance(cx, cy, noseBk);
        expect(
          bkMargin,
          `r=${radius} ${cornerLabel} noseBk inward normal clearance (${bkMargin.toFixed(3)}px) >= 1.0px`,
        ).toBeGreaterThanOrEqual(1.0);
      }

      // muzzleTailClampDist sweep at r=6 preserves 0 axial overhang & exact spine containment
      if (radius === 6) {
        for (const clampDist of [4, 12, 24, 40, 64] as const) {
          const cSpy = new AuditSpyWebGL();
          drawDeliveryProjectile(cSpy, { ...proj, muzzleTailClampDist: clampDist }, true, 1.0, 250);
          const cBk = cSpy.triangles.filter((t) => t.color === DARK_BACKING_HEX);
          const bodyRear = Math.max(16, radius * 2.4) * 0.55;
          const allowedRear = Math.max(bodyRear + 1.2, clampDist);
          const maxY = Math.max(...cBk.flatMap((t) => [t.y0, t.y1, t.y2]));
          expect(
            maxY - 440,
            `r=6 redline clamp=${clampDist} Pass-1 rear (${(maxY - 440).toFixed(3)}) <= ${allowedRear}`,
          ).toBeLessThanOrEqual(allowedRear + 1e-4);
        }
      }
    }
  });

  it('3. [R39 #3 P2] verifies 2x Bulwark aura + #464b56 contrast across escalating_lance p=0..5, delayed_mortar 0.70 boundary & 0.56*shellR collar containment, returning_blade redline hover/stationary 0 wake, and cold baseline locks', () => {
    // 3a. 2x Bulwark aura (exact 1.35Hz peak 185.19ms & trough 555.56ms) + #464b56 contrast & 101-step monotonicity
    // across escalating_lance p=0..5 AND all 4 other specialized redline deliveries (checking BOTH bare AND 2x-stacked monotonicity)
    const auraScratch = createBulwarkAuraToneScratch();
    for (const piercedCount of [0, 1, 2, 3, 4, 5] as const) {
      for (const baseSurf of [0x333845, 0x464b56] as const) {
        for (const timeMs of [0, 185.19, 555.56] as const) {
          let prevBareF = -1;
          let prevBare8 = -1;
          let prev2xF = -1;
          let prev2x8 = -1;
          for (let step = 0; step <= 100; step += 1) {
            const flashOn = step > 0;
            const flashVal = step / 100;
            fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, timeMs);
            const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
            const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
            const spy = new AuditSpyWebGL();
            drawDeliveryProjectile(
              spy,
              {
                x: 270,
                y: 440,
                vx: 0,
                vy: -920,
                radius: 5,
                delivery: 'escalating_lance',
                piercedCount,
                inRedline: true,
              },
              flashOn,
              flashVal,
              125,
              undefined,
              undefined,
              true,
              'foreground',
            );
            const sheath = spy.triangles[0]!;
            const mBare = compositeMetrics(sheath.color, sheath.alpha, baseSurf);
            const m2x = compositeMetrics(sheath.color, sheath.alpha, over2x);
            expect(
              m2x.crFloat,
              `lance p=${piercedCount} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x(0x${over2x.toString(16)}) CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            expect(
              m2x.cr8,
              `lance p=${piercedCount} @${step}% t=${timeMs} vs 0x${baseSurf.toString(16)}+2x 8-bit CR >= 3.05`,
            ).toBeGreaterThanOrEqual(3.05);
            if (prevBareF >= 0) {
              expect(mBare.lumFloat).toBeGreaterThanOrEqual(prevBareF - 1e-12);
              expect(mBare.lum8).toBeGreaterThanOrEqual(prevBare8 - 1e-12);
              expect(m2x.lumFloat, `lance p=${piercedCount} 2x float mono @${step}%`).toBeGreaterThanOrEqual(
                prev2xF - 1e-12,
              );
              expect(m2x.lum8, `lance p=${piercedCount} 2x 8-bit mono @${step}%`).toBeGreaterThanOrEqual(
                prev2x8 - 1e-12,
              );
            }
            prevBareF = mBare.lumFloat;
            prevBare8 = mBare.lum8;
            prev2xF = m2x.lumFloat;
            prev2x8 = m2x.lum8;
          }
        }
      }
    }

    // Also verify all 4 other specialized redline deliveries at exact Bulwark peak (185.19ms) over #333845+2x & #464b56+2x
    const otherDeliveries: ReadonlyArray<{
      readonly label: string;
      readonly proj: DeliveryProjectileSnapshot;
      readonly pickTri: (fg: readonly RecordedTri[]) => RecordedTri;
    }> = [
      {
        label: 'pierce_slug:wake',
        proj: { x: 270, y: 440, vx: 0, vy: -940, radius: 6, delivery: 'pierce_slug', inRedline: true },
        pickTri: (fg) => fg[0]!,
      },
      {
        label: 'breach_scatter:fan',
        proj: { x: 270, y: 440, vx: 0, vy: -860, radius: 5, delivery: 'breach_scatter', inRedline: true },
        pickTri: (fg) => fg[0]!,
      },
      {
        label: 'delayed_mortar:reticle',
        proj: {
          x: 270,
          y: 440,
          vx: 0,
          vy: -420,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 260,
          blastRadius: 68,
          fuseProgress: 0.94,
          inRedline: true,
        },
        pickTri: (fg) => fg[0]!,
      },
      {
        label: 'returning_blade:return_rim',
        proj: { x: 270, y: 440, vx: 0, vy: 880, radius: 9, delivery: 'returning_blade', bladePhase: 'return', inRedline: true },
        pickTri: (fg) => fg[2]!,
      },
    ];
    for (const d of otherDeliveries) {
      for (const baseSurf of [0x333845, 0x464b56] as const) {
        let prev2xF = -1;
        let prev2x8 = -1;
        for (let step = 0; step <= 100; step += 1) {
          const flashOn = step > 0;
          const flashVal = step / 100;
          fillBulwarkAuraVisualTone(auraScratch, flashOn, flashVal, 185.19);
          const over1x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, baseSurf);
          const over2x = compositeHexOver(auraScratch.fillColor, auraScratch.fillAlpha, over1x);
          const spy = new AuditSpyWebGL();
          drawDeliveryProjectile(spy, d.proj, flashOn, flashVal, 125, undefined, undefined, true, 'foreground');
          const tri = d.pickTri(spy.triangles);
          const m2x = compositeMetrics(tri.color, tri.alpha, over2x);
          expect(m2x.crFloat, `${d.label} @${step}% vs 0x${baseSurf.toString(16)}+2x peak CR >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
          expect(m2x.cr8, `${d.label} @${step}% vs 0x${baseSurf.toString(16)}+2x peak 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(
            3.05,
          );
          if (prev2xF >= 0) {
            expect(m2x.lumFloat).toBeGreaterThanOrEqual(prev2xF - 1e-12);
            expect(m2x.lum8).toBeGreaterThanOrEqual(prev2x8 - 1e-12);
          }
          prev2xF = m2x.lumFloat;
          prev2x8 = m2x.lum8;
        }
      }
    }

    // 3b. delayed_mortar progress=0.70 boundary (outer === inner color) vs progress=0.75..0.95 (inner > outer),
    // reducedMotion=false pulse peak/trough 101-step monotonicity, and 0.56*shellR warhead strictly inside 0.66*shellR dark collar
    {
      const at70 = new AuditSpyWebGL();
      const at90 = new AuditSpyWebGL();
      const mortarBase: DeliveryProjectileSnapshot = {
        x: 270,
        y: 340,
        vx: 0,
        vy: -420,
        radius: 7,
        delivery: 'delayed_mortar',
        targetX: 270,
        targetY: 260,
        blastRadius: 68,
        fuseProgress: 0.7,
        inRedline: true,
      };
      drawDeliveryProjectile(at70, mortarBase, true, 1.0, 250, CLIP_BOUNDS, HIGHWAY_CLIP, true, 'foreground');
      drawDeliveryProjectile(
        at90,
        { ...mortarBase, fuseProgress: 0.9 },
        true,
        1.0,
        250,
        CLIP_BOUNDS,
        HIGHWAY_CLIP,
        true,
        'foreground',
      );
      expect(at70.triangles[28]!.color, 'mortar redline progress=0.70 inner equals outer reticle color').toBe(
        at70.triangles[0]!.color,
      );
      expect(at90.triangles[28]!.color, 'mortar redline progress=0.90 inner shifts hotter than outer').not.toBe(
        at90.triangles[0]!.color,
      );

      // reducedMotion=false exact 1.45Hz pulse peak (172.41ms) & trough (517.24ms) 101-step monotonicity on redline terminal inner ring
      for (const timeMs of [0, 172.41, 517.24] as const) {
        let prevF = -1;
        let prev8 = -1;
        for (let step = 0; step <= 100; step += 1) {
          const spy = new AuditSpyWebGL();
          drawDeliveryProjectile(
            spy,
            { ...mortarBase, fuseProgress: 0.94 },
            step > 0,
            step / 100,
            timeMs,
            CLIP_BOUNDS,
            HIGHWAY_CLIP,
            false,
            'foreground',
          );
          const m = compositeMetrics(spy.triangles[28]!.color, spy.triangles[28]!.alpha, 0x333845);
          if (prevF >= 0) {
            expect(m.lumFloat).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(m.lum8).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8;
        }
      }

      // 0.56*shellR warhead strictly contained inside 0.66*shellR dark collar (0x11151d)
      const collarTris = at70.triangles.filter((t) => t.color === CHASSIS_DARK_HEX);
      const warheadTris = at70.triangles.slice(-6);
      const collarMinX = Math.min(...collarTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      const collarMaxX = Math.max(...collarTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      const collarMinY = Math.min(...collarTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      const collarMaxY = Math.max(...collarTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      const whMinX = Math.min(...warheadTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      const whMaxX = Math.max(...warheadTris.flatMap((t) => [t.x0, t.x1, t.x2]));
      const whMinY = Math.min(...warheadTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      const whMaxY = Math.max(...warheadTris.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(whMinX).toBeGreaterThan(collarMinX + 0.5);
      expect(whMaxX).toBeLessThan(collarMaxX - 0.5);
      expect(whMinY).toBeGreaterThan(collarMinY + 0.5);
      expect(whMaxY).toBeLessThan(collarMaxY - 0.5);
    }

    // 3c. returning_blade redline hover / stationary (0,0) / sub-1e-4 emits 0 spurious return wake
    {
      const baseBlade: DeliveryProjectileSnapshot = {
        x: 270,
        y: 440,
        vx: 0,
        vy: 0,
        radius: 9,
        delivery: 'returning_blade',
        bladePhase: 'hover',
        inRedline: true,
      };
      const hoverSpy = new AuditSpyWebGL();
      const statRetSpy = new AuditSpyWebGL();
      const subEpsRetSpy = new AuditSpyWebGL();
      const moveRetSpy = new AuditSpyWebGL();
      drawDeliveryProjectile(hoverSpy, baseBlade, true, 1.0, 250);
      drawDeliveryProjectile(statRetSpy, { ...baseBlade, bladePhase: 'return', vx: 0, vy: 0 }, true, 1.0, 250);
      drawDeliveryProjectile(subEpsRetSpy, { ...baseBlade, bladePhase: 'return', vx: 1e-5, vy: 1e-5 }, true, 1.0, 250);
      drawDeliveryProjectile(moveRetSpy, { ...baseBlade, bladePhase: 'return', vx: 0, vy: 880 }, true, 1.0, 250);
      expect(statRetSpy.triangles.length, 'redline return@(0,0) matches hover count (0 wake)').toBe(
        hoverSpy.triangles.length,
      );
      expect(subEpsRetSpy.triangles.length, 'redline return@(1e-5,1e-5) matches hover count (0 wake)').toBe(
        hoverSpy.triangles.length,
      );
      expect(moveRetSpy.triangles.length, 'redline moving return adds exact +3 wake tris').toBe(
        hoverSpy.triangles.length + 3,
      );
    }

    // 3d. Explicit cold (inRedline=false) baseline locks across all 5 specialized deliveries
    {
      const slugCold = new AuditSpyWebGL();
      drawDeliveryProjectile(
        slugCold,
        { x: 270, y: 440, vx: 0, vy: -940, radius: 6, delivery: 'pierce_slug', inRedline: false },
        true,
        1.0,
        250,
        undefined,
        undefined,
        false,
        'foreground',
      );
      expect(slugCold.triangles[0]!.color).toBe(0xfdce52);
      expect(slugCold.triangles[0]!.alpha).toBeCloseTo(0.94, 5);
      // Cold pierce_slug spine tip remains at 0.75 * bodyLen = 12.0 (y = 440 - 12 = 428)
      expect(Math.min(...slugCold.triangles.slice(-2).flatMap((t) => [t.y0, t.y1, t.y2]))).toBeCloseTo(428, 4);

      const scatterCold = new AuditSpyWebGL();
      drawDeliveryProjectile(
        scatterCold,
        { x: 270, y: 440, vx: 0, vy: -860, radius: 5, delivery: 'breach_scatter', inRedline: false },
        true,
        1.0,
        250,
        undefined,
        undefined,
        false,
        'foreground',
      );
      expect(scatterCold.triangles[0]!.color).toBe(0xfccf4d);
      expect(scatterCold.triangles[0]!.alpha).toBeCloseTo(0.94, 5);

      const lanceCold = new AuditSpyWebGL();
      drawDeliveryProjectile(
        lanceCold,
        { x: 270, y: 440, vx: 0, vy: -920, radius: 5, delivery: 'escalating_lance', piercedCount: 0, inRedline: false },
        true,
        1.0,
        250,
        undefined,
        undefined,
        false,
        'foreground',
      );
      expect(lanceCold.triangles[0]!.color).toBe(0x9be5ff);
      expect(lanceCold.triangles[0]!.alpha).toBeCloseTo(0.95, 5);

      const mortarCold = new AuditSpyWebGL();
      drawDeliveryProjectile(
        mortarCold,
        {
          x: 270,
          y: 440,
          vx: 0,
          vy: -420,
          radius: 7,
          delivery: 'delayed_mortar',
          targetX: 270,
          targetY: 260,
          blastRadius: 68,
          fuseProgress: 0.45,
          inRedline: false,
        },
        true,
        1.0,
        250,
        undefined,
        undefined,
        true,
        'foreground',
      );
      expect(mortarCold.triangles[0]!.color).toBe(0xfde047);

      const bladeCold = new AuditSpyWebGL();
      drawDeliveryProjectile(
        bladeCold,
        { x: 270, y: 440, vx: 0, vy: 880, radius: 9, delivery: 'returning_blade', bladePhase: 'return', inRedline: false },
        true,
        1.0,
        250,
        undefined,
        undefined,
        false,
        'foreground',
      );
      expect(bladeCold.triangles[2]!.color).toBe(0xfef08a);
      expect(bladeCold.triangles[2]!.alpha).toBeCloseTo(0.98, 5);
    }
  });
});
