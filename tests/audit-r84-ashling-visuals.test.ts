import { describe, expect, it } from 'vitest';
import {
  ASH_WARDER_FLASH_MACRO_STEPS,
  ASH_WARDER_FLASH_TEAL_HEX,
  ASH_WARDER_STEADY_TEAL_HEX,
  AshlingAuraCollapsePool,
  AshlingShieldShatterPool,
  SHIELD_SHATTER_RING_LIFE_MS,
  drawAshWarderBulwarkField,
  drawAshWarderDetailOverlay,
  drawScorchHexerDetailOverlay,
  type AshlingShieldShatterVariant,
  type AshlingVisualGraphicsLike,
} from '../src/render/ashlingVisuals';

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

interface RecordedRect {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface FillStyleCall {
  readonly color: number;
  readonly alpha: number;
}

class OrderRecordingWebGLGraphics implements AshlingVisualGraphicsLike {
  public color = 0;
  public alpha = 1;
  public seq = 0;
  public strokePathCount = 0;
  public readonly fillStyles: FillStyleCall[] = [];
  public readonly triangles: RecordedTri[] = [];
  public readonly rects: RecordedRect[] = [];

  public fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  public lineStyle(): this {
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
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      x,
      y,
      w,
      h,
    });
    return this;
  }

  public beginPath(): this {
    return this;
  }

  public moveTo(): this {
    return this;
  }

  public lineTo(): this {
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    return this;
  }

  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }

  public clear(): void {
    this.color = 0;
    this.alpha = 1;
    this.seq = 0;
    this.strokePathCount = 0;
    this.fillStyles.length = 0;
    this.triangles.length = 0;
    this.rects.length = 0;
  }
}

interface RecordedPoly {
  readonly order: number;
  readonly color: number;
  readonly alpha: number;
  readonly pts: ReadonlyArray<readonly [number, number]>;
}

class OrderRecordingCanvas2DGraphics implements AshlingVisualGraphicsLike {
  public color = 0;
  public alpha = 1;
  public seq = 0;
  public strokePathCount = 0;
  public readonly fillStyles: FillStyleCall[] = [];
  public readonly polys: RecordedPoly[] = [];
  public readonly rects: RecordedRect[] = [];
  private curPts: Array<readonly [number, number]> = [];

  public fillStyle(color: number, alpha = 1): this {
    this.color = color;
    this.alpha = alpha;
    this.fillStyles.push({ color, alpha });
    return this;
  }

  public lineStyle(): this {
    return this;
  }

  public fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      x,
      y,
      w,
      h,
    });
    return this;
  }

  public beginPath(): this {
    this.curPts = [];
    return this;
  }

  public moveTo(x: number, y: number): this {
    this.curPts.push([x, y]);
    return this;
  }

  public lineTo(x: number, y: number): this {
    this.curPts.push([x, y]);
    return this;
  }

  public closePath(): this {
    return this;
  }

  public fillPath(): this {
    this.polys.push({
      order: this.seq++,
      color: this.color,
      alpha: this.alpha,
      pts: this.curPts.slice(),
    });
    this.curPts = [];
    return this;
  }

  public strokePath(): this {
    this.strokePathCount += 1;
    return this;
  }

  public clear(): void {
    this.color = 0;
    this.alpha = 1;
    this.seq = 0;
    this.strokePathCount = 0;
    this.fillStyles.length = 0;
    this.polys.length = 0;
    this.rects.length = 0;
    this.curPts = [];
  }
}

type Rgb = readonly [number, number, number];

function hexToRgb(hex: number): Rgb {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbLinear(c: number): number {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function relLumRgb(rgb: Rgb): number {
  return 0.2126 * srgbLinear(rgb[0]) + 0.7152 * srgbLinear(rgb[1]) + 0.0722 * srgbLinear(rgb[2]);
}

function blendFloat(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const fg = hexToRgb(fgHex);
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8Bit(fgHex: number, alpha: number, bg: Rgb): Rgb {
  const f = blendFloat(fgHex, alpha, bg);
  return [Math.round(f[0]), Math.round(f[1]), Math.round(f[2])];
}

function contrastRatioRgb(a: Rgb, b: Rgb): number {
  const la = relLumRgb(a);
  const lb = relLumRgb(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function lerpHex(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
  const g = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
  const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function findConsecutiveDuplicateFillStyles(calls: readonly FillStyleCall[]): number[] {
  const dupes: number[] = [];
  for (let i = 1; i < calls.length; i += 1) {
    const prev = calls[i - 1]!;
    const cur = calls[i]!;
    if (prev.color === cur.color && Math.abs(prev.alpha - cur.alpha) <= 1e-9) {
      dupes.push(i);
    }
  }
  return dupes;
}

const ROAD_CLIP = {
  minX: 48,
  maxX: 492,
  minY: 74,
  maxY: 820,
} as const;

const SEVEN_AUDIT_SURFACES: ReadonlyArray<readonly [string, Rgb]> = [
  ['#181c23', hexToRgb(0x181c23)],
  ['#25282f', hexToRgb(0x25282f)],
  ['#333845', hexToRgb(0x333845)],
  ['#4e5460', hexToRgb(0x4e5460)],
  [
    '#4e5460+2xWarderON',
    blendFloat(0x2dd4bf, 0.14, blendFloat(0x2dd4bf, 0.14, hexToRgb(0x4e5460))),
  ],
  ['#bc8025', hexToRgb(0xbc8025)],
  ['#16222d', hexToRgb(0x16222d)],
];

const DARK_BACKED_HAZARD_78: Rgb = blendFloat(0x0d1015, 0.78, hexToRgb(0xbc8025));
const DARK_BACKED_HAZARD_86: Rgb = blendFloat(0x0d1015, 0.86, hexToRgb(0xbc8025));

interface SampledPrimitive {
  readonly color: number;
  readonly alpha: number;
}

function assert101StepMonotonic(
  label: string,
  sampleAtPct: (pct: number) => SampledPrimitive,
  options: {
    readonly steadyHex: number;
    readonly flashHex: number;
    readonly wcagSurfaces?: ReadonlyArray<readonly [string, Rgb]>;
    readonly checkQuarterExact?: boolean;
  },
): void {
  let prevRaw = -1;
  const prevFloat = SEVEN_AUDIT_SURFACES.map(() => -1);
  const prev8Bit = SEVEN_AUDIT_SURFACES.map(() => -1);
  let firstRaw = -1;
  let lastRaw = -1;

  for (let pct = 0; pct <= 100; pct += 1) {
    const sample = sampleAtPct(pct);
    const rawL = relLumRgb(hexToRgb(sample.color));

    if (pct === 0) {
      expect(sample.color, `${label} @0% steady hex`).toBe(options.steadyHex);
      firstRaw = rawL;
    }
    if (pct === 100) {
      expect(sample.color, `${label} @100% flash hex`).toBe(options.flashHex);
      lastRaw = rawL;
    }
    if (options.checkQuarterExact && (pct === 25 || pct === 50 || pct === 75)) {
      expect(sample.color, `${label} @${pct}% quarter-tier exact hex`).toBe(
        lerpHex(options.steadyHex, options.flashHex, pct / 100),
      );
    }

    if (pct > 0) {
      expect(
        rawL,
        `${label} raw luminance inversion at ${pct - 1}%->${pct}% (color=0x${sample.color.toString(16)})`,
      ).toBeGreaterThanOrEqual(prevRaw - 1e-12);
      if (pct === 1) {
        expect(Math.abs(rawL - prevRaw), `${label} raw |ΔL(0%->1%)| < 0.03`).toBeLessThan(0.03);
      }
    }
    prevRaw = rawL;

    for (let bi = 0; bi < SEVEN_AUDIT_SURFACES.length; bi += 1) {
      const [sName, bgRgb] = SEVEN_AUDIT_SURFACES[bi]!;
      const fRgb = blendFloat(sample.color, sample.alpha, bgRgb);
      const qRgb = blend8Bit(sample.color, sample.alpha, bgRgb);
      const lf = relLumRgb(fRgb);
      const l8 = relLumRgb(qRgb);

      if (pct > 0) {
        expect(
          lf,
          `${label} float luminance inversion over ${sName} at ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prevFloat[bi]! - 1e-12);
        expect(
          l8,
          `${label} 8-bit luminance inversion over ${sName} at ${pct - 1}%->${pct}%`,
        ).toBeGreaterThanOrEqual(prev8Bit[bi]! - 1e-12);
        if (pct === 1) {
          expect(
            Math.abs(lf - prevFloat[bi]!),
            `${label} composited |ΔL(0%->1%)| over ${sName} < 0.03`,
          ).toBeLessThan(0.03);
        }
      }
      prevFloat[bi] = lf;
      prev8Bit[bi] = l8;
    }

    if (options.wcagSurfaces !== undefined) {
      for (const [sName, bgRgb] of options.wcagSurfaces) {
        const bg8: Rgb = [Math.round(bgRgb[0]), Math.round(bgRgb[1]), Math.round(bgRgb[2])];
        const crF = contrastRatioRgb(blendFloat(sample.color, sample.alpha, bgRgb), bgRgb);
        const cr8 = contrastRatioRgb(blend8Bit(sample.color, sample.alpha, bg8), bg8);
        expect(crF, `${label} float WCAG CR over ${sName} @${pct}% >= 3.05`).toBeGreaterThanOrEqual(
          3.05,
        );
        expect(cr8, `${label} 8-bit WCAG CR over ${sName} @${pct}% >= 3.05`).toBeGreaterThanOrEqual(
          3.05,
        );
      }
    }
  }

  expect(lastRaw, `${label} strictly brighter at 100% vs 0%`).toBeGreaterThan(firstRaw);
}

describe('R84-F4 + R84-F5 (ashlingVisuals.ts dual P1 fixes)', () => {
  it('R84-F4a / R82-F1: closes 0x38a89d -> 0x2dd4bf (dR=-11) across bulwarkField ring/hex, detailOverlay wings, shieldShatter warder, and auraCollapse brightRing over 101 Flash percentiles x 7 surfaces (repro 31%->32% in RED)', () => {
    expect(ASH_WARDER_STEADY_TEAL_HEX).toBe(0x38a89d);
    expect(ASH_WARDER_FLASH_TEAL_HEX).toBe(0x2dd4bf);
    expect(ASH_WARDER_FLASH_MACRO_STEPS % 4).toBe(0);

    const g = new OrderRecordingWebGLGraphics();
    const warderSnap = { kind: 'ash-warder', shield: 48, maxShield: 48 };
    const brightBacked78Surfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#181c23', hexToRgb(0x181c23)],
      ['#25282f', hexToRgb(0x25282f)],
      ['#333845', hexToRgb(0x333845)],
      ['#16222d', hexToRgb(0x16222d)],
      ['0x0d1015@0.78 over #bc8025', DARK_BACKED_HAZARD_78],
    ];
    const brightBacked86Surfaces: ReadonlyArray<readonly [string, Rgb]> = [
      ['#181c23', hexToRgb(0x181c23)],
      ['#25282f', hexToRgb(0x25282f)],
      ['#333845', hexToRgb(0x333845)],
      ['#16222d', hexToRgb(0x16222d)],
      ['0x0d1015@0.86 over #bc8025', DARK_BACKED_HAZARD_86],
    ];

    // Explicit regression guard for the R84-F4 / R82-F1 31%->32% raw + float + 8-bit inversion on #25282f asphalt
    g.clear();
    drawAshWarderBulwarkField(g, 270, 360, 101.25, true, 0.31, 0, ROAD_CLIP);
    const ring31 = g.triangles[80]!;
    g.clear();
    drawAshWarderBulwarkField(g, 270, 360, 101.25, true, 0.32, 0, ROAD_CLIP);
    const ring32 = g.triangles[80]!;
    const asphaltRgb = hexToRgb(0x25282f);
    expect(
      relLumRgb(hexToRgb(ring32.color)),
      'R84-F4a 31%->32% raw luminance must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(hexToRgb(ring31.color)) - 1e-12);
    expect(
      relLumRgb(blendFloat(ring32.color, ring32.alpha, asphaltRgb)),
      'R84-F4a 31%->32% float luminance over #25282f must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(blendFloat(ring31.color, ring31.alpha, asphaltRgb)) - 1e-12);
    expect(
      relLumRgb(blend8Bit(ring32.color, ring32.alpha, asphaltRgb)),
      'R84-F4a 31%->32% 8-bit luminance over #25282f must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(blend8Bit(ring31.color, ring31.alpha, asphaltRgb)) - 1e-12);

    // 1. drawAshWarderBulwarkField: outer ring & inscribed hex lattice across trough/mid/peak pulse
    for (const visualTimeMs of [0, 185, 556] as const) {
      assert101StepMonotonic(
        `bulwarkField.outerRing(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawAshWarderBulwarkField(g, 270, 360, 101.25, pct > 0, pct / 100, visualTimeMs, ROAD_CLIP);
          expect(g.strokePathCount).toBe(0);
          const outerRingTri = g.triangles[80]!;
          return { color: outerRingTri.color, alpha: outerRingTri.alpha };
        },
        {
          steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
          flashHex: ASH_WARDER_FLASH_TEAL_HEX,
          wcagSurfaces: brightBacked78Surfaces,
          checkQuarterExact: true,
        },
      );

      assert101StepMonotonic(
        `bulwarkField.hexLattice(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawAshWarderBulwarkField(g, 270, 360, 101.25, pct > 0, pct / 100, visualTimeMs, ROAD_CLIP);
          const hexTri = g.triangles[112]!;
          return { color: hexTri.color, alpha: hexTri.alpha };
        },
        {
          steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
          flashHex: ASH_WARDER_FLASH_TEAL_HEX,
          wcagSurfaces: brightBacked78Surfaces,
          checkQuarterExact: true,
        },
      );
    }

    // 2. drawAshWarderDetailOverlay: wingTealColor (0x38a89d -> 0x2dd4bf)
    assert101StepMonotonic(
      'detailOverlay.wingTeal',
      (pct) => {
        g.clear();
        drawAshWarderDetailOverlay(g, warderSnap, 270, 360, 20, 0, pct > 0, pct / 100, 185, ROAD_CLIP);
        expect(g.strokePathCount).toBe(0);
        const wingTri = g.triangles[12]!;
        return { color: wingTri.color, alpha: wingTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        wcagSurfaces: [
          ['#181c23', hexToRgb(0x181c23)],
          ['#25282f', hexToRgb(0x25282f)],
          ['#333845', hexToRgb(0x333845)],
          ['#16222d', hexToRgb(0x16222d)],
        ],
        checkQuarterExact: true,
      },
    );

    // 3. AshlingShieldShatterPool.draw ('warder'): bright ring, bright shard bevel, & throttled ring/edge
    const shatterBrightPool = new AshlingShieldShatterPool();
    shatterBrightPool.triggerShieldShatter(270, 360, 20, 'warder');
    assert101StepMonotonic(
      'shieldShatter.warder.brightRing',
      (pct) => {
        g.clear();
        shatterBrightPool.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        expect(g.strokePathCount).toBe(0);
        const fgRingTri = g.triangles.find((t) => t.color !== 0x0d1015)!;
        return { color: fgRingTri.color, alpha: fgRingTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        wcagSurfaces: brightBacked86Surfaces,
        checkQuarterExact: true,
      },
    );

    assert101StepMonotonic(
      'shieldShatter.warder.brightShardEdge',
      (pct) => {
        g.clear();
        shatterBrightPool.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const edgeTri = g.triangles[g.triangles.length - 1]!;
        return { color: edgeTri.color, alpha: edgeTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        wcagSurfaces: brightBacked86Surfaces,
        checkQuarterExact: true,
      },
    );

    const shatterThrotPool = new AshlingShieldShatterPool();
    shatterThrotPool.notifyExternalBrightBurst(340);
    shatterThrotPool.triggerShieldShatter(270, 360, 20, 'warder');
    assert101StepMonotonic(
      'shieldShatter.warder.throttledRing',
      (pct) => {
        g.clear();
        shatterThrotPool.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const throtRingTri = g.triangles[0]!;
        return { color: throtRingTri.color, alpha: throtRingTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        checkQuarterExact: true,
      },
    );

    assert101StepMonotonic(
      'shieldShatter.warder.throttledShardEdge',
      (pct) => {
        g.clear();
        shatterThrotPool.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        const throtEdgeTri = g.triangles[g.triangles.length - 1]!;
        return { color: throtEdgeTri.color, alpha: throtEdgeTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        checkQuarterExact: true,
      },
    );

    // 4. AshlingAuraCollapsePool.draw: bright collapsing hex ring (0x38a89d -> 0x2dd4bf)
    const collapsePool = new AshlingAuraCollapsePool();
    collapsePool.triggerAuraCollapse(270, 360, 101.25);
    assert101StepMonotonic(
      'auraCollapse.brightRing',
      (pct) => {
        g.clear();
        collapsePool.draw(g, pct > 0, pct / 100, ROAD_CLIP);
        expect(g.strokePathCount).toBe(0);
        const fgRingTri = g.triangles.find((t) => t.color !== 0x0d1015)!;
        return { color: fgRingTri.color, alpha: fgRingTri.alpha };
      },
      {
        steadyHex: ASH_WARDER_STEADY_TEAL_HEX,
        flashHex: ASH_WARDER_FLASH_TEAL_HEX,
        wcagSurfaces: brightBacked86Surfaces,
        checkQuarterExact: true,
      },
    );
  });

  it('R84-F4b / R82-F1: closes 0x67ccc0 -> 0x5eead4 (dR=-9) visorOuterColor over 101 Flash percentiles x 7 surfaces (repro 5%->6% in RED)', () => {
    const g = new OrderRecordingWebGLGraphics();
    const warderSnap = { kind: 'ash-warder', shield: 48, maxShield: 48 };
    // Explicit regression guard for the R84-F4 / R82-F1 5%->6% raw + float + 8-bit inversion on #16222d sanctum plate
    g.clear();
    drawAshWarderDetailOverlay(g, warderSnap, 270, 360, 20, 0, true, 0.05, 185, ROAD_CLIP);
    const visor5 = g.rects[0]!;
    g.clear();
    drawAshWarderDetailOverlay(g, warderSnap, 270, 360, 20, 0, true, 0.06, 185, ROAD_CLIP);
    const visor6 = g.rects[0]!;
    const sanctumRgb = hexToRgb(0x16222d);
    expect(
      relLumRgb(hexToRgb(visor6.color)),
      'R84-F4b 5%->6% raw luminance must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(hexToRgb(visor5.color)) - 1e-12);
    expect(
      relLumRgb(blendFloat(visor6.color, visor6.alpha, sanctumRgb)),
      'R84-F4b 5%->6% float luminance over #16222d must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(blendFloat(visor5.color, visor5.alpha, sanctumRgb)) - 1e-12);
    expect(
      relLumRgb(blend8Bit(visor6.color, visor6.alpha, sanctumRgb)),
      'R84-F4b 5%->6% 8-bit luminance over #16222d must not invert',
    ).toBeGreaterThanOrEqual(relLumRgb(blend8Bit(visor5.color, visor5.alpha, sanctumRgb)) - 1e-12);

    assert101StepMonotonic(
      'detailOverlay.visorOuter',
      (pct) => {
        g.clear();
        drawAshWarderDetailOverlay(g, warderSnap, 270, 360, 20, 0, pct > 0, pct / 100, 185, ROAD_CLIP);
        expect(g.strokePathCount).toBe(0);
        const visorRect = g.rects[0]!;
        return { color: visorRect.color, alpha: visorRect.alpha };
      },
      {
        steadyHex: 0x67ccc0,
        flashHex: 0x5eead4,
        wcagSurfaces: [
          ['#181c23', hexToRgb(0x181c23)],
          ['#25282f', hexToRgb(0x25282f)],
          ['#333845', hexToRgb(0x333845)],
          ['#4e5460', hexToRgb(0x4e5460)],
          ['#16222d', hexToRgb(0x16222d)],
        ],
        checkQuarterExact: true,
      },
    );
  });

  it('R84-F4c / R82-F1: closes 0x2ea89a -> 0x2dd4bf (dR=-1) bulwarkField discColor over 101 Flash percentiles x 7 surfaces x 3 pulse phases', () => {
    const g = new OrderRecordingWebGLGraphics();
    for (const visualTimeMs of [0, 185, 556] as const) {
      assert101StepMonotonic(
        `bulwarkField.disc(t=${visualTimeMs})`,
        (pct) => {
          g.clear();
          drawAshWarderBulwarkField(g, 270, 360, 101.25, pct > 0, pct / 100, visualTimeMs, ROAD_CLIP);
          expect(g.strokePathCount).toBe(0);
          const discTri = g.triangles[44]!;
          return { color: discTri.color, alpha: discTri.alpha };
        },
        {
          steadyHex: 0x2ea89a,
          flashHex: ASH_WARDER_FLASH_TEAL_HEX,
          checkQuarterExact: true,
        },
      );
    }
  });

  it('R84-F5a: drawScorchHexerDetailOverlay emits charging-ring 0x0d1015@0.84 dark backdrop strictly before foreground prongs & dorsal sac (WebGL & Canvas2D, unchanged tri budget, 0 duplicate fillStyle)', () => {
    const hexerSnap = { kind: 'scorch-hexer', shield: 0, maxShield: 0 };
    const wgl = new OrderRecordingWebGLGraphics();
    const c2d = new OrderRecordingCanvas2DGraphics();

    // Idle baseline unchanged: 21 colored + 6 conduit backing = 27 tris
    drawScorchHexerDetailOverlay(wgl, hexerSnap, 270, 360, 14, 0, 0, true, 1, 200, ROAD_CLIP);
    expect(wgl.strokePathCount).toBe(0);
    expect(wgl.triangles).toHaveLength(27);
    expect(wgl.triangles.filter((t) => t.color !== 0x0d1015)).toHaveLength(21);
    expect(findConsecutiveDuplicateFillStyles(wgl.fillStyles)).toEqual([]);

    for (const charge of [0.02, 0.5, 0.85, 1.0] as const) {
      for (const [fOn, fInt] of [
        [false, 0],
        [true, 0.5],
        [true, 1.0],
      ] as const) {
        wgl.clear();
        drawScorchHexerDetailOverlay(
          wgl,
          hexerSnap,
          270,
          360,
          14,
          0,
          charge,
          fOn,
          fInt,
          200,
          ROAD_CLIP,
        );
        expect(wgl.strokePathCount).toBe(0);
        // Exact unchanged triangle budget: 3 backplate + 6 conduit back + 12 ring back + 6 prongs + 12 sac + 12 ring fg = 51 (33 colored <= 34)
        expect(wgl.triangles).toHaveLength(51);
        expect(wgl.triangles.filter((t) => t.color !== 0x0d1015)).toHaveLength(33);
        expect(findConsecutiveDuplicateFillStyles(wgl.fillStyles)).toEqual([]);

        const darkBackTris = wgl.triangles.filter((t) => t.color === 0x0d1015);
        expect(darkBackTris).toHaveLength(18);
        expect(darkBackTris.every((t) => Math.abs(t.alpha - 0.84) < 1e-6)).toBe(true);

        // Foreground prongs, dorsal sac, and charging convergence ring are ALL emitted strictly AFTER all 18 0x0d1015 dark backdrop tris
        const fgTris = wgl.triangles.filter((t) => t.color !== 0x3b231e && t.color !== 0x0d1015);
        expect(fgTris).toHaveLength(30);
        const maxDarkBackOrder = Math.max(...darkBackTris.map((t) => t.order));
        const minFgOrder = Math.min(...fgTris.map((t) => t.order));
        expect(
          maxDarkBackOrder,
          `charge=${charge} f=${fOn ? fInt : 0}: all 0x0d1015 dark backdrops must precede foreground conduits/sac/ring`,
        ).toBeLessThan(minFgOrder);

        // Foreground charging ring remains the final 12 triangles
        const fgRingTris = wgl.triangles.slice(-12);
        expect(fgRingTris.every((t) => t.color !== 0x0d1015 && t.color !== 0x3b231e)).toBe(true);

        // Canvas2D parity: zero strokePath, zero duplicate fillStyle, all dark backdrop polys strictly before foreground polys
        c2d.clear();
        drawScorchHexerDetailOverlay(
          c2d,
          hexerSnap,
          270,
          360,
          14,
          0,
          charge,
          fOn,
          fInt,
          200,
          ROAD_CLIP,
        );
        expect(c2d.strokePathCount).toBe(0);
        expect(findConsecutiveDuplicateFillStyles(c2d.fillStyles)).toEqual([]);
        const c2dDarkPolys = c2d.polys.filter((p) => p.color === 0x0d1015);
        const c2dFgPolys = c2d.polys.filter((p) => p.color !== 0x3b231e && p.color !== 0x0d1015);
        expect(c2dDarkPolys.length).toBeGreaterThanOrEqual(9); // 3 prongs + 6 ring quads
        expect(c2dFgPolys.length).toBeGreaterThanOrEqual(11);
        expect(Math.max(...c2dDarkPolys.map((p) => p.order))).toBeLessThan(
          Math.min(...c2dFgPolys.map((p) => p.order)),
        );

        // R2 P1 regression: unclipped Canvas2D (clipBounds === undefined) MUST still emit 0x0d1015@0.84 for the 6 charging-ring backing quads
        c2d.clear();
        drawScorchHexerDetailOverlay(
          c2d,
          hexerSnap,
          270,
          360,
          14,
          0,
          charge,
          fOn,
          fInt,
          200,
        );
        expect(findConsecutiveDuplicateFillStyles(c2d.fillStyles)).toEqual([]);
        const unclippedRingDarkPolys = c2d.polys.filter((p) => p.color === 0x0d1015);
        const unclippedFgPolys = c2d.polys.filter((p) => p.color !== 0x3b231e && p.color !== 0x0d1015);
        expect(unclippedRingDarkPolys, `unclipped Canvas2D charge=${charge} f=${fOn ? fInt : 0}: 6 dark ring backing polys`).toHaveLength(6);
        expect(unclippedRingDarkPolys.every((p) => Math.abs(p.alpha - 0.84) < 1e-6)).toBe(true);
        expect(Math.max(...unclippedRingDarkPolys.map((p) => p.order))).toBeLessThan(
          Math.min(...unclippedFgPolys.map((p) => p.order)),
        );
      }
    }
  });

  it('R84-F5b: AshlingShieldShatterPool.draw emits shard Pass-0 0x0d1015 dark backdrop strictly before shatter ring foreground (aligned with AshlingAuraCollapsePool, WebGL & Canvas2D, shardFade<=0.02 safe)', () => {
    const variants: readonly AshlingShieldShatterVariant[] = ['aegis', 'brood', 'warder'];
    const wgl = new OrderRecordingWebGLGraphics();
    const c2d = new OrderRecordingCanvas2DGraphics();

    for (const variant of variants) {
      for (const advanceMs of [0, 60, 120] as const) {
        const pool = new AshlingShieldShatterPool();
        pool.triggerShieldShatter(270, 360, 20, variant);
        if (advanceMs > 0) {
          pool.update(advanceMs);
        }

        for (const [fOn, fInt] of [
          [false, 0],
          [true, 1.0],
        ] as const) {
          wgl.clear();
          pool.draw(wgl, fOn, fInt, ROAD_CLIP);
          expect(wgl.strokePathCount).toBe(0);
          // Exact 96 tris: 32 ring back + 8 shard back + 32 ring fg + 8 dark plate + 8 mid plate + 8 bright bevel
          expect(wgl.triangles).toHaveLength(96);
          if (advanceMs === 0) {
            expect(findConsecutiveDuplicateFillStyles(wgl.fillStyles)).toEqual([]);
          }

          const darkBackTris = wgl.triangles.filter((t) => t.color === 0x0d1015);
          const fgTris = wgl.triangles.filter((t) => t.color !== 0x0d1015);
          expect(darkBackTris).toHaveLength(40); // 32 ring backing + 8 shard Pass-0 backing
          expect(fgTris).toHaveLength(56); // 32 ring fg + 24 shard Pass-1..3

          const maxDarkBackOrder = Math.max(...darkBackTris.map((t) => t.order));
          const minFgOrder = Math.min(...fgTris.map((t) => t.order));
          expect(
            maxDarkBackOrder,
            `${variant} t=${advanceMs}ms f=${fOn ? fInt : 0}: all 40 dark backdrop tris must strictly precede all 56 fg tris`,
          ).toBeLessThan(minFgOrder);
          // First non-dark triangle is index 40 (ring foreground)
          expect(wgl.triangles.findIndex((t) => t.color !== 0x0d1015)).toBe(40);

          // Canvas2D parity + Boss Top-HUD 110/131 clip safety
          c2d.clear();
          pool.draw(c2d, fOn, fInt, { minX: 48, maxX: 492, minY: 131, maxY: 820 });
          expect(c2d.strokePathCount).toBe(0);
          const c2dDark = c2d.polys.filter((p) => p.color === 0x0d1015);
          const c2dFg = c2d.polys.filter((p) => p.color !== 0x0d1015);
          expect(c2dDark).toHaveLength(20); // 16 ring quads + 4 shard quads
          expect(c2dFg).toHaveLength(28); // 16 ring quads + 12 shard quads
          expect(Math.max(...c2dDark.map((p) => p.order))).toBeLessThan(
            Math.min(...c2dFg.map((p) => p.order)),
          );
        }
      }

      // Ring expired (elapsedMs = SHIELD_SHATTER_RING_LIFE_MS) -> shards still render 32 tris / 4 fillStyle passes
      const shardOnlyPool = new AshlingShieldShatterPool();
      shardOnlyPool.triggerShieldShatter(270, 360, 20, variant);
      shardOnlyPool.update(SHIELD_SHATTER_RING_LIFE_MS);
      wgl.clear();
      shardOnlyPool.draw(wgl, true, 1, ROAD_CLIP);
      expect(wgl.strokePathCount).toBe(0);
      expect(wgl.triangles).toHaveLength(32);
      expect(wgl.fillStyles).toHaveLength(4);
      expect(wgl.triangles.slice(0, 8).every((t) => t.color === 0x0d1015)).toBe(true);

      // Edge case: shardFade <= 0.02 skips shard backdrop cleanly without breaking ring rendering
      const latePool = new AshlingShieldShatterPool();
      latePool.triggerShieldShatter(270, 360, 20, variant);
      latePool.update(296); // lifeT = 296/300 => shardFade = 0.00698 <= 0.02
      wgl.clear();
      latePool.draw(wgl, true, 1, ROAD_CLIP);
      expect(wgl.triangles).toHaveLength(0);
    }
  });
});
