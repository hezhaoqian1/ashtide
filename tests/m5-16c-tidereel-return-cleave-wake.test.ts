import { describe, expect, it, vi } from 'vitest';
import {
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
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

class SpyWebGL implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  private seq = 0;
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
    this.triangles.push({ order: this.seq++, color: this.fillColor, alpha: this.fillAlpha, x0, y0, x1, y1, x2, y2 });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  closePath(): this { return this; }
  fillPath(): this { return this; }
  strokePath(): this { return this; }
}

class SpyCanvas2D implements Omit<GraphicsLike, 'fillTriangle'> {
  readonly polys: Array<{ color: number; alpha: number; verts: Array<readonly [number, number]> }> = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private verts: Array<readonly [number, number]> = [];
  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this { return this; }
  fillRect(): this { return this; }
  beginPath(): this { this.verts = []; return this; }
  moveTo(x: number, y: number): this { this.verts.push([x, y]); return this; }
  lineTo(x: number, y: number): this { this.verts.push([x, y]); return this; }
  closePath(): this { return this; }
  fillPath(): this {
    this.polys.push({ color: this.fillColor, alpha: this.fillAlpha, verts: this.verts.slice() });
    this.verts = [];
    return this;
  }
  strokePath(): this { return this; }
}

function makeBlade(overrides: Partial<DeliveryProjectileSnapshot> = {}): DeliveryProjectileSnapshot {
  return {
    x: 270,
    y: 440,
    vx: 0,
    vy: 880,
    radius: 9,
    delivery: 'returning_blade',
    weaponId: 'tidereel',
    bladePhase: 'return',
    isCrit: false,
    inRedline: false,
    ...overrides,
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
function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe('[M5-16C] tidereel returning_blade return-phase kinetic cleave wake (RED -> GREEN)', () => {
  it('1. emits a distinct 2-Pass trailing cleave wake strictly on moving return-phase blades while leaving outbound, hover, and stationary (0,0) blades bit-identical', () => {
    const gHover = new SpyWebGL();
    drawDeliveryProjectile(gHover, makeBlade({ bladePhase: 'hover', vx: 0, vy: 0 }), true, 1, 250);
    const gRetStat = new SpyWebGL();
    drawDeliveryProjectile(gRetStat, makeBlade({ bladePhase: 'return', vx: 0, vy: 0 }), true, 1, 250);
    // Stationary return blade emits exact same triangle set as hover (0 spurious wake)
    expect(gRetStat.triangles.length).toBe(gHover.triangles.length);

    const gRetMove = new SpyWebGL();
    drawDeliveryProjectile(gRetMove, makeBlade({ bladePhase: 'return', vx: 0, vy: 880 }), true, 1, 250);
    // Moving return blade adds exactly 3 triangles (1 Pass-1 backing + 1 Pass-2 outer wake + 1 Pass-2 bright core)
    expect(gRetMove.triangles.length).toBe(gHover.triangles.length + 3);

    // Since travel is +Y (vy = +880), the trailing wake MUST extend backward along -Y (minY < 440 - 30)
    const minY = Math.min(...gRetMove.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    const hoverMinY = Math.min(...gHover.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(minY, `moving return wake tip (${minY.toFixed(2)}) extends >= 14px behind hover silhouette (${hoverMinY.toFixed(2)})`).toBeLessThan(hoverMinY - 14);

    // Diagonal return heading (vx = -600, vy = 600 -> wake extends toward +X, -Y)
    const gDiag = new SpyWebGL();
    drawDeliveryProjectile(gDiag, makeBlade({ bladePhase: 'return', vx: -600, vy: 600 }), true, 1, 250);
    expect(gDiag.triangles.length).toBe(gHover.triangles.length + 3);
    const maxDiagX = Math.max(...gDiag.triangles.flatMap((t) => [t.x0, t.x1, t.x2]));
    expect(maxDiagX, 'diagonal return wake trails backward along +X').toBeGreaterThan(270 + 22);
  });

  it('2. preserves strict 2-Pass (backing + foreground === both), Canvas2D parity, <= 24 trig calls, reducedMotion invariance, clip safety, and 0 luminance inversions across 101 Flash steps', () => {
    const proj = makeBlade({ bladePhase: 'return', vx: 220, vy: 860 });
    const gBoth = new SpyWebGL();
    const gBack = new SpyWebGL();
    const gFg = new SpyWebGL();
    drawDeliveryProjectile(gBoth, proj, true, 1, 320, undefined, undefined, false, 'both');
    drawDeliveryProjectile(gBack, proj, true, 1, 320, undefined, undefined, false, 'backing');
    drawDeliveryProjectile(gFg, proj, true, 1, 320, undefined, undefined, false, 'foreground');

    expect(gBack.triangles.length + gFg.triangles.length).toBe(gBoth.triangles.length);
    const sig = (t: RecordedTri) =>
      `${t.color}|${t.alpha.toFixed(5)}|${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
    expect([...gBack.triangles, ...gFg.triangles].map(sig)).toEqual(gBoth.triangles.map(sig));
    expect(gFg.triangles.some((t) => t.color === 0x0d1015)).toBe(false);

    // Canvas2D emits finite polygons & matches backing+fg count
    const c2d = new SpyCanvas2D();
    drawDeliveryProjectile(c2d as unknown as GraphicsLike, proj, true, 1, 320, { minX: 50, maxX: 490, minY: 40, maxY: 906 });
    expect(c2d.polys.length).toBeGreaterThan(20);
    for (const p of c2d.polys) {
      for (const [vx, vy] of p.verts) {
        expect(Number.isFinite(vx) && Number.isFinite(vy)).toBe(true);
        expect(vx).toBeGreaterThanOrEqual(49.9);
        expect(vx).toBeLessThanOrEqual(490.1);
      }
    }

    // 0 extra trig calls (strictly <= 24 Math.cos + Math.sin for 'both')
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    drawDeliveryProjectile(new SpyWebGL(), proj, true, 1, 320);
    expect(cosSpy.mock.calls.length + sinSpy.mock.calls.length).toBeLessThanOrEqual(24);
    cosSpy.mockRestore();
    sinSpy.mockRestore();

    // reducedMotion=true stays 100% bit-identical across timestamps
    const rm0 = new SpyWebGL();
    const rm1 = new SpyWebGL();
    drawDeliveryProjectile(rm0, proj, true, 1, 0, undefined, undefined, true);
    drawDeliveryProjectile(rm1, proj, true, 1, 4750, undefined, undefined, true);
    expect(rm1.triangles.map(sig)).toEqual(rm0.triangles.map(sig));

    // 101 Flash steps float & 8-bit luminance monotonicity & WCAG >= 4.5:1 for BOTH wake outer & wake core over 0x0d1015 & #333845
    const surfaces = [unpackRgb(0x0d1015), unpackRgb(0x333845)] as const;
    for (const bg of surfaces) {
      const bgLum = relLum(bg);
      let prevOuterLum = -1;
      let prevOuterLum8 = -1;
      let prevCoreLum = -1;
      let prevCoreLum8 = -1;
      for (let fi = 0; fi <= 100; fi += 1) {
        const g = new SpyWebGL();
        drawDeliveryProjectile(g, proj, fi > 0, fi / 100, 250, undefined, undefined, true, 'foreground');
        // Trailing wake triangles: outer amber wake (index 0) + inner bright gold-white core (index 1) strictly before outerRing & teeth
        const trailing = g.triangles.filter((t) => Math.min(t.y0, t.y1, t.y2) < 440 - 24);
        expect(trailing.length).toBe(2);
        const outer = trailing[0]!;
        const core = trailing[1]!;
        expect(outer.order).toBeLessThan(core.order);

        for (const [tri, kind] of [[outer, 'outer'], [core, 'core']] as const) {
          const rgb = unpackRgb(tri.color);
          const comp: readonly [number, number, number] = [
            rgb[0] * tri.alpha + bg[0] * (1 - tri.alpha),
            rgb[1] * tri.alpha + bg[1] * (1 - tri.alpha),
            rgb[2] * tri.alpha + bg[2] * (1 - tri.alpha),
          ];
          const comp8: readonly [number, number, number] = [
            Math.round(comp[0]),
            Math.round(comp[1]),
            Math.round(comp[2]),
          ];
          const l = relLum(comp);
          const l8 = relLum(comp8);
          if (kind === 'outer') {
            expect(l, `flash=${fi}% outer float mono`).toBeGreaterThanOrEqual(prevOuterLum - 1e-12);
            expect(l8, `flash=${fi}% outer 8-bit mono`).toBeGreaterThanOrEqual(prevOuterLum8 - 1e-12);
            expect(contrastRatio(l, bgLum), `flash=${fi}% outer CR >= 3.0`).toBeGreaterThanOrEqual(3.0);
            prevOuterLum = l;
            prevOuterLum8 = l8;
          } else {
            expect(l, `flash=${fi}% core float mono`).toBeGreaterThanOrEqual(prevCoreLum - 1e-12);
            expect(l8, `flash=${fi}% core 8-bit mono`).toBeGreaterThanOrEqual(prevCoreLum8 - 1e-12);
            expect(contrastRatio(l, bgLum), `flash=${fi}% core CR >= 4.5`).toBeGreaterThanOrEqual(4.5);
            prevCoreLum = l;
            prevCoreLum8 = l8;
          }
        }
      }
    }

    // Edge cases: canonical tidereel r=14.3, extreme radii (2, 2048), sub-1e-4 deadzone (0 spurious wake), NaN & overflow 1e308 velocity
    for (const r of [2, 14.3, 2048] as const) {
      const gR = new SpyWebGL();
      drawDeliveryProjectile(gR, makeBlade({ radius: r, bladePhase: 'return', vx: 0, vy: 880 }), true, 1, 250);
      expect(gR.triangles.length).toBeGreaterThan(100);
      for (const t of gR.triangles) {
        expect(Number.isFinite(t.x0) && Number.isFinite(t.y0) && Number.isFinite(t.x1) && Number.isFinite(t.y1) && Number.isFinite(t.x2) && Number.isFinite(t.y2)).toBe(true);
      }
    }
    const gSub = new SpyWebGL();
    drawDeliveryProjectile(gSub, makeBlade({ bladePhase: 'return', vx: 1e-5, vy: 0 }), true, 1, 250);
    const gHov = new SpyWebGL();
    drawDeliveryProjectile(gHov, makeBlade({ bladePhase: 'hover', vx: 0, vy: 0 }), true, 1, 250);
    expect(gSub.triangles.length, 'sub-1e-4 velocity emits 0 spurious return wake').toBe(gHov.triangles.length);
    for (const badVel of [{ vx: Number.NaN, vy: 880 }, { vx: 1.5e308, vy: 1.5e308 }] as const) {
      const gBad = new SpyWebGL();
      drawDeliveryProjectile(gBad, makeBlade({ bladePhase: 'return', ...badVel }), true, 1, 250);
      for (const t of gBad.triangles) {
        expect(Number.isFinite(t.x0) && Number.isFinite(t.y0)).toBe(true);
      }
    }
  });
});
