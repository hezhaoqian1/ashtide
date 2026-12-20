import { describe, expect, it, vi } from 'vitest';
import {
  drawDeliveryProjectile,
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

class SpyWebGL implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  strokePathCalls = 0;
  fillPathCalls = 0;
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
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

class SpyCanvas2D implements Omit<GraphicsLike, 'fillTriangle'> {
  readonly polys: Array<{ color: number; alpha: number; verts: Array<readonly [number, number]> }> = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private verts: Array<readonly [number, number]> = [];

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
  beginPath(): this {
    this.verts = [];
    return this;
  }
  moveTo(x: number, y: number): this {
    this.verts.push([x, y]);
    return this;
  }
  lineTo(x: number, y: number): this {
    this.verts.push([x, y]);
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.polys.push({ color: this.fillColor, alpha: this.fillAlpha, verts: this.verts.slice() });
    this.verts = [];
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

function unpackRgb(hex: number): readonly [number, number, number] {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function relLumFloat(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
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
  const r8 = Math.round(rf);
  const g8 = Math.round(gf);
  const b8 = Math.round(bf);
  const bgL = relLumFloat(br, bg, bb);
  const lumFloat = relLumFloat(rf, gf, bf);
  const lum8 = relLumFloat(r8, g8, b8);
  const crFloat = (Math.max(lumFloat, bgL) + 0.05) / (Math.min(lumFloat, bgL) + 0.05);
  const cr8 = (Math.max(lum8, bgL) + 0.05) / (Math.min(lum8, bgL) + 0.05);
  return { lumFloat, lum8, crFloat, cr8 };
}

function triSig(t: RecordedTri): string {
  return `${t.color}|${t.alpha.toFixed(5)}|${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
}

const DARK_BACKING_HEX = 0x0d1015;
const CLIP_BOUNDS: TurretClipBounds = { minX: 50, maxX: 490, minY: 40, maxY: 906 };
const HIGHWAY_CLIP: TurretClipBounds = { minX: 50, maxX: 490, minY: 74, maxY: 820 };

const BASE_SAMPLES: ReadonlyArray<{ readonly label: string; readonly proj: DeliveryProjectileSnapshot }> = [
  {
    label: 'pierce_slug',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -940,
      radius: 6,
      delivery: 'pierce_slug',
      weaponId: 'ridgebreaker',
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'breach_scatter',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -860,
      radius: 5,
      delivery: 'breach_scatter',
      weaponId: 'mawbore',
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'escalating_lance:p0',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -920,
      radius: 5,
      delivery: 'escalating_lance',
      weaponId: 'ashlance',
      piercedCount: 0,
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'escalating_lance:p5',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -920,
      radius: 5,
      delivery: 'escalating_lance',
      weaponId: 'ashlance',
      piercedCount: 5,
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'delayed_mortar:mid',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -420,
      radius: 7,
      delivery: 'delayed_mortar',
      weaponId: 'cinderlob',
      targetX: 270,
      targetY: 260,
      blastRadius: 68,
      fuseProgress: 0.45,
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'delayed_mortar:terminal',
    proj: {
      x: 270,
      y: 280,
      vx: 0,
      vy: -420,
      radius: 7,
      delivery: 'delayed_mortar',
      weaponId: 'cinderlob',
      targetX: 270,
      targetY: 260,
      blastRadius: 68,
      fuseProgress: 0.94,
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'returning_blade:outbound',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: -880,
      radius: 9,
      delivery: 'returning_blade',
      weaponId: 'tidereel',
      bladePhase: 'outbound',
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'returning_blade:hover',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: 0,
      radius: 9,
      delivery: 'returning_blade',
      weaponId: 'tidereel',
      bladePhase: 'hover',
      inRedline: false,
      isCrit: false,
    },
  },
  {
    label: 'returning_blade:return',
    proj: {
      x: 270,
      y: 440,
      vx: 0,
      vy: 880,
      radius: 9,
      delivery: 'returning_blade',
      weaponId: 'tidereel',
      bladePhase: 'return',
      inRedline: false,
      isCrit: false,
    },
  },
];

describe('[M5-17A] Unified 6/6 Turret Redline Overdrive Projectile Readability', () => {
  it('1. gives every specialized delivery an unmistakable Redline overdrive lift at BOTH Flash-OFF (0%) and Flash-ON (100%) with 0 extra triangles & 0 extra trig calls', () => {
    for (const [flashLabel, flashVisible, flashIntensity] of [
      ['Flash-OFF', false, 0],
      ['Flash-ON', true, 1],
    ] as const) {
      // 1a. pierce_slug: wider + hotter molten wake & heat-tempered titanium-gold dart body
      {
        const cold = new SpyWebGL();
        const red = new SpyWebGL();
        const base = BASE_SAMPLES[0]!.proj;
        drawDeliveryProjectile(cold, base, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(red, { ...base, inRedline: true }, flashVisible, flashIntensity, 250);
        expect(red.triangles.length, `pierce_slug 0 extra tris (${flashLabel})`).toBe(cold.triangles.length);

        const coldFg = cold.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const redFg = red.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const coldWake = coldFg[0]!;
        const redWake = redFg[0]!;
        const coldWakeWidth = Math.max(coldWake.x0, coldWake.x1, coldWake.x2) - Math.min(coldWake.x0, coldWake.x1, coldWake.x2);
        const redWakeWidth = Math.max(redWake.x0, redWake.x1, redWake.x2) - Math.min(redWake.x0, redWake.x1, redWake.x2);
        expect(redWakeWidth, `pierce_slug redline wake wider (${flashLabel})`).toBeGreaterThan(coldWakeWidth + 0.8);
        if (!flashVisible) {
          // audit-r77 contract: Flash-OFF wake keeps exact 0xf5a646 while widening & lifting alpha
          expect(redWake.color).toBe(0xf5a646);
          expect(redWake.alpha).toBeGreaterThan(coldWake.alpha + 0.05);
        } else {
          expect(redWake.color).not.toBe(coldWake.color);
        }
        expect(
          compositeMetrics(redWake.color, redWake.alpha, 0x333845).lumFloat,
          `pierce_slug redline wake strictly brighter (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(coldWake.color, coldWake.alpha, 0x333845).lumFloat + 0.025);

        // audit-r86-b contract: preserves 0xb6c0ce dart alloy body while redline thickens internal tungsten spine (3.0 -> 3.6px inside 4.6px dark channel)
        expect(redFg[1]!.color).toBe(0xb6c0ce);
        const coldSpineTris = coldFg.slice(-2);
        const redSpineTris = redFg.slice(-2);
        const coldSpineW =
          Math.max(...coldSpineTris.flatMap((t) => [t.x0, t.x1, t.x2])) -
          Math.min(...coldSpineTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        const redSpineW =
          Math.max(...redSpineTris.flatMap((t) => [t.x0, t.x1, t.x2])) -
          Math.min(...redSpineTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(redSpineW, `pierce_slug redline tungsten spine wider (${flashLabel})`).toBeGreaterThan(coldSpineW + 0.5);
      }

      // 1b. breach_scatter: forged tungsten-cyan diamond preserved 100%, ember fan + splinters boosted in redline
      {
        const cold = new SpyWebGL();
        const red = new SpyWebGL();
        const base = BASE_SAMPLES[1]!.proj;
        drawDeliveryProjectile(cold, base, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(red, { ...base, inRedline: true }, flashVisible, flashIntensity, 250);
        expect(red.triangles.length, `breach_scatter 0 extra tris (${flashLabel})`).toBe(cold.triangles.length);

        const coldFg = cold.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const redFg = red.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const coldFan = coldFg[0]!;
        const redFan = redFg[0]!;
        if (!flashVisible) {
          // m5-13b contract: Flash-OFF fan keeps exact SCATTER_GLOW_STEADY 0xf2ab44 while alpha lifts
          expect(redFan.color).toBe(0xf2ab44);
          expect(redFan.alpha).toBeGreaterThan(coldFan.alpha + 0.05);
        } else {
          expect(redFan.color).not.toBe(coldFan.color);
        }
        expect(
          compositeMetrics(redFan.color, redFan.alpha, 0x333845).lumFloat,
          `breach_scatter redline ember fan brighter (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(coldFan.color, coldFan.alpha, 0x333845).lumFloat + 0.025);

        // Cyan diamond (fg[1..2]) stays 100% identical to preserve tick-0 muzzle separation
        expect(triSig(redFg[1]!)).toBe(triSig(coldFg[1]!));
        expect(triSig(redFg[2]!)).toBe(triSig(coldFg[2]!));
      }

      // 1c. escalating_lance: pre-charged thermal overdrive across pierced=0..5
      for (const piercedCount of [0, 2, 5] as const) {
        const cold = new SpyWebGL();
        const red = new SpyWebGL();
        const base = { ...BASE_SAMPLES[2]!.proj, piercedCount };
        drawDeliveryProjectile(cold, base, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(red, { ...base, inRedline: true }, flashVisible, flashIntensity, 250);
        expect(red.triangles.length, `escalating_lance p=${piercedCount} 0 extra tris (${flashLabel})`).toBe(
          cold.triangles.length,
        );

        const coldSheath = cold.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const redSheath = red.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        expect(redSheath.color, `escalating_lance p=${piercedCount} redline sheath hue shifts (${flashLabel})`).not.toBe(
          coldSheath.color,
        );
        expect(
          compositeMetrics(redSheath.color, redSheath.alpha, 0x333845).lumFloat,
          `escalating_lance p=${piercedCount} redline sheath brighter (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(coldSheath.color, coldSheath.alpha, 0x333845).lumFloat + 0.02);
      }

      // 1d. delayed_mortar: redline reticle + forge-bronze heated shell + superheated warhead + terminal inner > outer
      for (const idx of [4, 5] as const) {
        const cold = new SpyWebGL();
        const red = new SpyWebGL();
        const base = BASE_SAMPLES[idx]!.proj;
        drawDeliveryProjectile(cold, base, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(red, { ...base, inRedline: true }, flashVisible, flashIntensity, 250);
        expect(red.triangles.length, `${BASE_SAMPLES[idx]!.label} 0 extra tris (${flashLabel})`).toBe(
          cold.triangles.length,
        );

        const coldFg = cold.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const redFg = red.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        // Outer reticle ring is fg[0]
        expect(
          compositeMetrics(redFg[0]!.color, redFg[0]!.alpha, 0x333845).lumFloat,
          `${BASE_SAMPLES[idx]!.label} redline reticle brighter (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(coldFg[0]!.color, coldFg[0]!.alpha, 0x333845).lumFloat + 0.03);

        // Warhead cap is the very last foreground triangle
        const coldWarhead = coldFg[coldFg.length - 1]!;
        const redWarhead = redFg[redFg.length - 1]!;
        expect(
          compositeMetrics(redWarhead.color, redWarhead.alpha, 0x11151d).lumFloat,
          `${BASE_SAMPLES[idx]!.label} redline warhead brighter (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(coldWarhead.color, coldWarhead.alpha, 0x11151d).lumFloat + 0.04);

        // audit-r95 contract: preserves 0x687382 bomb body casing while redline warhead cap enlarges inside the 0.66*shellR dark collar
        expect(redFg.some((t) => t.color === 0x687382)).toBe(true);
        const coldWarheadTris = coldFg.slice(-6);
        const redWarheadTris = redFg.slice(-6);
        const coldWarheadSpanX =
          Math.max(...coldWarheadTris.flatMap((t) => [t.x0, t.x1, t.x2])) -
          Math.min(...coldWarheadTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        const redWarheadSpanX =
          Math.max(...redWarheadTris.flatMap((t) => [t.x0, t.x1, t.x2])) -
          Math.min(...redWarheadTris.flatMap((t) => [t.x0, t.x1, t.x2]));
        expect(redWarheadSpanX, `${BASE_SAMPLES[idx]!.label} redline warhead cap wider (${flashLabel})`).toBeGreaterThan(
          coldWarheadSpanX + 0.6,
        );
      }

      // Verify terminal inner reticle STILL strictly outshines outer redline reticle & zero pure-white blowout
      {
        const redTerm = new SpyWebGL();
        drawDeliveryProjectile(
          redTerm,
          { ...BASE_SAMPLES[5]!.proj, inRedline: true },
          flashVisible,
          flashIntensity,
          250,
          CLIP_BOUNDS,
          HIGHWAY_CLIP,
        );
        const fg = redTerm.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const outerTri = fg[0]!;
        // Inner countdown ring starts right after outer ring (20 tris) + 4 ticks (8 tris) = index 28
        const innerTri = fg[28]!;
        expect(
          compositeMetrics(innerTri.color, innerTri.alpha, 0x333845).lumFloat,
          `delayed_mortar redline terminal inner > outer (${flashLabel})`,
        ).toBeGreaterThan(compositeMetrics(outerTri.color, outerTri.alpha, 0x333845).lumFloat + 0.04);
        expect(innerTri.color).not.toBe(0xffffff);
      }

      // 1e. returning_blade: outbound/hover/return redline lift + hot > outbound invariant + +22% longer redline return wake
      {
        const outCold = new SpyWebGL();
        const outRed = new SpyWebGL();
        const retCold = new SpyWebGL();
        const retRed = new SpyWebGL();
        const outBase = BASE_SAMPLES[6]!.proj;
        const retBase = BASE_SAMPLES[8]!.proj;

        drawDeliveryProjectile(outCold, outBase, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(outRed, { ...outBase, inRedline: true }, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(retCold, retBase, flashVisible, flashIntensity, 250);
        drawDeliveryProjectile(retRed, { ...retBase, inRedline: true }, flashVisible, flashIntensity, 250);

        expect(outRed.triangles.length).toBe(outCold.triangles.length);
        expect(retRed.triangles.length).toBe(retCold.triangles.length);

        const outColdRim = outCold.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const outRedRim = outRed.triangles.filter((t) => t.color !== DARK_BACKING_HEX)[0]!;
        const retColdFg = retCold.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const retRedFg = retRed.triangles.filter((t) => t.color !== DARK_BACKING_HEX);
        const retColdRim = retColdFg[2]!; // after wakeOuter (0) & wakeCore (1)
        const retRedRim = retRedFg[2]!;

        const outColdLum = compositeMetrics(outColdRim.color, outColdRim.alpha, 0x333845).lumFloat;
        const outRedLum = compositeMetrics(outRedRim.color, outRedRim.alpha, 0x333845).lumFloat;
        const retColdLum = compositeMetrics(retColdRim.color, retColdRim.alpha, 0x333845).lumFloat;
        const retRedLum = compositeMetrics(retRedRim.color, retRedRim.alpha, 0x333845).lumFloat;

        expect(outRedLum, `returning_blade outbound redline > cold (${flashLabel})`).toBeGreaterThan(outColdLum + 0.04);
        expect(retRedLum, `returning_blade return redline > cold (${flashLabel})`).toBeGreaterThan(retColdLum + 0.04);
        expect(retRedLum, `returning_blade redline return > outbound (${flashLabel})`).toBeGreaterThan(outRedLum + 0.05);

        // Redline moving return wake extends strictly farther behind the blade (>= +4px) & wakeCore stays strictly before outerRing
        const coldWakeMinY = Math.min(retColdFg[0]!.y0, retColdFg[0]!.y1, retColdFg[0]!.y2);
        const redWakeMinY = Math.min(retRedFg[0]!.y0, retRedFg[0]!.y1, retRedFg[0]!.y2);
        expect(redWakeMinY, `returning_blade redline return wake longer (${flashLabel})`).toBeLessThan(coldWakeMinY - 4);
        expect(retRedFg[1]!.order, 'wakeCore remains strictly before outerRing & teeth').toBeLessThan(retRedRim.order);
      }
    }

    // Verify 0 extra trig calls across returning_blade redline return (<= 24 Math.cos + Math.sin)
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    drawDeliveryProjectile(new SpyWebGL(), { ...BASE_SAMPLES[8]!.proj, inRedline: true }, true, 1, 250);
    expect(cosSpy.mock.calls.length + sinSpy.mock.calls.length).toBeLessThanOrEqual(24);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
  });

  it('2. preserves exact 2-Pass (backing + foreground === both), scatter glow+core split, WebGL/Canvas2D parity, reducedMotion invariance, and clip safety on ALL redline deliveries', () => {
    for (const sample of BASE_SAMPLES) {
      const proj: DeliveryProjectileSnapshot = { ...sample.proj, inRedline: true };
      const retClip = proj.delivery === 'delayed_mortar' ? HIGHWAY_CLIP : undefined;

      const gBoth = new SpyWebGL();
      const gBack = new SpyWebGL();
      const gFg = new SpyWebGL();
      drawDeliveryProjectile(gBoth, proj, true, 1, 320, CLIP_BOUNDS, retClip, false, 'both');
      drawDeliveryProjectile(gBack, proj, true, 1, 320, CLIP_BOUNDS, retClip, false, 'backing');
      drawDeliveryProjectile(gFg, proj, true, 1, 320, CLIP_BOUNDS, retClip, false, 'foreground');

      expect(gBoth.strokePathCalls + gBack.strokePathCalls + gFg.strokePathCalls).toBe(0);
      expect(gBack.triangles.length + gFg.triangles.length, `${sample.label}: 2-Pass tri count`).toBe(
        gBoth.triangles.length,
      );
      if (proj.delivery === 'delayed_mortar') {
        // delayed_mortar emits [reticleBacking, reticleFg, shellBacking, shellFg] in 'both' mode so the airborne shell paints above its own ground reticle
        expect(
          [...gBack.triangles, ...gFg.triangles].map(triSig).sort(),
          `${sample.label}: 2-Pass exact multiset parity`,
        ).toEqual(gBoth.triangles.map(triSig).sort());
      } else {
        expect([...gBack.triangles, ...gFg.triangles].map(triSig), `${sample.label}: 2-Pass exact parity`).toEqual(
          gBoth.triangles.map(triSig),
        );
      }
      expect(gFg.triangles.some((t) => t.color === DARK_BACKING_HEX), `${sample.label}: zero dark backing in fg`).toBe(
        false,
      );

      // Canvas2D emits finite clipped polygons with zero strokePath
      const c2d = new SpyCanvas2D();
      drawDeliveryProjectile(c2d as unknown as GraphicsLike, proj, true, 1, 320, CLIP_BOUNDS, retClip, false, 'both');
      expect(c2d.strokePathCalls).toBe(0);
      expect(c2d.polys.length, `${sample.label}: Canvas2D emits polys`).toBeGreaterThan(0);
      for (const poly of c2d.polys) {
        for (const [vx, vy] of poly.verts) {
          expect(Number.isFinite(vx) && Number.isFinite(vy)).toBe(true);
          expect(vx).toBeGreaterThanOrEqual(CLIP_BOUNDS.minX - 0.1);
          expect(vx).toBeLessThanOrEqual(CLIP_BOUNDS.maxX + 0.1);
          expect(vy).toBeGreaterThanOrEqual(CLIP_BOUNDS.minY - 0.1);
          expect(vy).toBeLessThanOrEqual(CLIP_BOUNDS.maxY + 0.1);
        }
      }

      // reducedMotion=true produces identical output across timestamps
      const rm0 = new SpyWebGL();
      const rm1 = new SpyWebGL();
      drawDeliveryProjectile(rm0, proj, true, 1, 0, CLIP_BOUNDS, retClip, true, 'both');
      drawDeliveryProjectile(rm1, proj, true, 1, 9876, CLIP_BOUNDS, retClip, true, 'both');
      expect(rm1.triangles.map(triSig), `${sample.label}: reducedMotion timestamp-invariant`).toEqual(
        rm0.triangles.map(triSig),
      );
    }

    // breach_scatter redline 2-subpass foreground ('glow' + 'core' === 'foreground')
    const scatterProj: DeliveryProjectileSnapshot = { ...BASE_SAMPLES[1]!.proj, inRedline: true };
    const fgAll = new SpyWebGL();
    const fgGlow = new SpyWebGL();
    const fgCore = new SpyWebGL();
    drawDeliveryProjectile(fgAll, scatterProj, true, 1, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'all');
    drawDeliveryProjectile(fgGlow, scatterProj, true, 1, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'glow');
    drawDeliveryProjectile(fgCore, scatterProj, true, 1, 250, CLIP_BOUNDS, undefined, false, 'foreground', 'core');
    expect(fgGlow.triangles.length + fgCore.triangles.length).toBe(fgAll.triangles.length);
  });

  it('3. enforces 101-step Flash monotonicity (0 float & 0 8-bit inversions), WCAG 1.4.11 >= 3.05:1 over dark surfaces, and hostile edge-case safety across all redline deliveries', () => {
    const surfaces = [0x0d1015, 0x181c23, 0x25282f, 0x333845] as const;

    // 101-step monotonicity for key redline foreground emissives across every specialized delivery
    const probes: ReadonlyArray<{
      readonly label: string;
      readonly proj: DeliveryProjectileSnapshot;
      readonly pickTri: (fg: readonly RecordedTri[]) => RecordedTri;
    }> = [
      { label: 'pierce_slug:wake', proj: { ...BASE_SAMPLES[0]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'breach_scatter:fan', proj: { ...BASE_SAMPLES[1]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'escalating_lance:p0', proj: { ...BASE_SAMPLES[2]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'escalating_lance:p5', proj: { ...BASE_SAMPLES[3]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'delayed_mortar:reticle', proj: { ...BASE_SAMPLES[4]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'delayed_mortar:terminal', proj: { ...BASE_SAMPLES[5]!.proj, inRedline: true }, pickTri: (fg) => fg[28]! },
      { label: 'delayed_mortar:warhead', proj: { ...BASE_SAMPLES[4]!.proj, inRedline: true }, pickTri: (fg) => fg[fg.length - 1]! },
      { label: 'returning_blade:outbound', proj: { ...BASE_SAMPLES[6]!.proj, inRedline: true }, pickTri: (fg) => fg[0]! },
      { label: 'returning_blade:return_rim', proj: { ...BASE_SAMPLES[8]!.proj, inRedline: true }, pickTri: (fg) => fg[2]! },
      { label: 'returning_blade:return_core', proj: { ...BASE_SAMPLES[8]!.proj, inRedline: true }, pickTri: (fg) => fg[1]! },
    ];

    for (const probe of probes) {
      for (const bg of surfaces) {
        let prevF = -1;
        let prev8 = -1;
        for (let step = 0; step <= 100; step += 1) {
          const spy = new SpyWebGL();
          drawDeliveryProjectile(spy, probe.proj, step > 0, step / 100, 125, undefined, undefined, true, 'foreground');
          const tri = probe.pickTri(spy.triangles);
          const m = compositeMetrics(tri.color, tri.alpha, bg);
          expect(m.crFloat, `${probe.label} @${step}% over 0x${bg.toString(16)} float CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
          expect(m.cr8, `${probe.label} @${step}% over 0x${bg.toString(16)} 8-bit CR >= 3.05`).toBeGreaterThanOrEqual(3.05);
          if (prevF >= 0) {
            expect(m.lumFloat, `${probe.label} float mono @${step}% over 0x${bg.toString(16)}`).toBeGreaterThanOrEqual(prevF - 1e-12);
            expect(m.lum8, `${probe.label} 8-bit mono @${step}% over 0x${bg.toString(16)}`).toBeGreaterThanOrEqual(prev8 - 1e-12);
          }
          prevF = m.lumFloat;
          prev8 = m.lum8;
        }
      }
    }

    // Hostile numeric edge cases: r=2 / 14.3 / 2048, tiny velocity, NaN, ±Infinity, 1.5e308
    for (const sample of BASE_SAMPLES) {
      for (const overrides of [
        { radius: 2 },
        { radius: 14.3 },
        { radius: 2048 },
        { vx: 1e-5, vy: 1e-5 },
        { vx: Number.NaN, vy: Number.POSITIVE_INFINITY },
        { vx: 1.5e308, vy: -1.5e308 },
      ] as const) {
        const spy = new SpyWebGL();
        drawDeliveryProjectile(
          spy,
          { ...sample.proj, ...overrides, inRedline: true },
          true,
          1,
          250,
          CLIP_BOUNDS,
          sample.proj.delivery === 'delayed_mortar' ? HIGHWAY_CLIP : undefined,
        );
        for (const t of spy.triangles) {
          expect(
            Number.isFinite(t.x0) &&
              Number.isFinite(t.y0) &&
              Number.isFinite(t.x1) &&
              Number.isFinite(t.y1) &&
              Number.isFinite(t.x2) &&
              Number.isFinite(t.y2),
            `${sample.label} finite tris on hostile override`,
          ).toBe(true);
        }
      }
    }
  });
});
