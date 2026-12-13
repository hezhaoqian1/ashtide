import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getFastWebGLGraphicsBatchStats,
  installFastWebGLGraphicsBatch,
} from '../src/render/fastGraphicsBatch.ts';
import {
  ASH_WARDER_AURA_MAX_FILL_ALPHA,
  ASH_WARDER_FLASH_TEAL_HEX,
  BULWARK_AURA_MAX_FILL_ALPHA,
  TELEGRAPH_AREA_BOSS_FLASH_HEX,
  TELEGRAPH_AREA_BOSS_STEADY_HEX,
  TELEGRAPH_AREA_CRITICAL_FLASH_HEX,
  TELEGRAPH_AREA_CRITICAL_STEADY_HEX,
  TELEGRAPH_AREA_STANDARD_FLASH_HEX,
  TELEGRAPH_AREA_STANDARD_STEADY_HEX,
  TELEGRAPH_BACKING_HEX,
  TELEGRAPH_DEFAULT_CLIP_BOUNDS,
  TELEGRAPH_DROP_BOSS_FLASH_HEX,
  TELEGRAPH_DROP_BOSS_STEADY_HEX,
  TELEGRAPH_DROP_CRITICAL_FLASH_HEX,
  TELEGRAPH_DROP_CRITICAL_STEADY_HEX,
  TELEGRAPH_DROP_STANDARD_FLASH_HEX,
  TELEGRAPH_DROP_STANDARD_STEADY_HEX,
  TELEGRAPH_LANE_BOSS_FLASH_HEX,
  TELEGRAPH_LANE_BOSS_STEADY_HEX,
  TELEGRAPH_LANE_CRITICAL_FLASH_HEX,
  TELEGRAPH_LANE_CRITICAL_STEADY_HEX,
  TELEGRAPH_LANE_STANDARD_FLASH_HEX,
  TELEGRAPH_LANE_STANDARD_STEADY_HEX,
  TELEGRAPH_PALETTES,
  TELEGRAPH_PULSE_HZ,
  createTelegraphToneScratch,
  drawTelegraphCue,
  drawTelegraphCueBatch,
  fillTelegraphTone,
  type TelegraphClipBounds,
  type TelegraphCueSpec,
  type TelegraphGraphicsLike,
  type TelegraphKind,
  type TelegraphUrgency,
} from '../src/render/index.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 sRGB float & 8-bit exact compositing helpers
// ---------------------------------------------------------------------------

type RgbTuple = readonly [number, number, number];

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

function contrastRatio(l1: number, l2: number): number {
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

const ALL_KINDS: readonly TelegraphKind[] = ['area_blast', 'lane_charge', 'ranged_drop'];
const ALL_URGENCIES: readonly TelegraphUrgency[] = ['standard', 'critical', 'boss'];

const BARE_SURFACES = [
  { label: '#0d1015', rgb: unpackHex(0x0d1015) },
  { label: '#25282f', rgb: unpackHex(0x25282f) },
  { label: '#333845', rgb: unpackHex(0x333845) },
  { label: '#685434', rgb: unpackHex(0x685434) },
] as const;

const BULWARK_FLASH_CYAN_HEX = 0x67e8f9;

function stack2xAura(auraHex: number, auraAlpha: number, baseHex: number): RgbTuple {
  const auraRgb = unpackHex(auraHex);
  const once = blendFloat(auraRgb, auraAlpha, unpackHex(baseHex));
  return blendFloat(auraRgb, auraAlpha, once);
}

const ALL_BACKED_SURFACES = [
  ...BARE_SURFACES,
  { label: '#bc8025 (hazard stripe)', rgb: unpackHex(0xbc8025) },
  {
    label: '2x Ash Warder aura over #333845',
    rgb: stack2xAura(ASH_WARDER_FLASH_TEAL_HEX, ASH_WARDER_AURA_MAX_FILL_ALPHA, 0x333845),
  },
  {
    label: '2x Bulwark cyan aura over #333845',
    rgb: stack2xAura(BULWARK_FLASH_CYAN_HEX, BULWARK_AURA_MAX_FILL_ALPHA, 0x333845),
  },
  {
    label: '2x Ash Warder aura over #bc8025',
    rgb: stack2xAura(ASH_WARDER_FLASH_TEAL_HEX, ASH_WARDER_AURA_MAX_FILL_ALPHA, 0xbc8025),
  },
  {
    label: '2x Bulwark cyan aura over #bc8025',
    rgb: stack2xAura(BULWARK_FLASH_CYAN_HEX, BULWARK_AURA_MAX_FILL_ALPHA, 0xbc8025),
  },
] as const;

const FLASH_TIERS = [
  { label: '0%', flashVisible: false, flashIntensity: 0 },
  { label: '1%', flashVisible: true, flashIntensity: 0.01 },
  { label: '5%', flashVisible: true, flashIntensity: 0.05 },
  { label: '10%', flashVisible: true, flashIntensity: 0.1 },
  { label: '25%', flashVisible: true, flashIntensity: 0.25 },
  { label: '50%', flashVisible: true, flashIntensity: 0.5 },
  { label: '75%', flashVisible: true, flashIntensity: 0.75 },
  { label: '100%', flashVisible: true, flashIntensity: 1.0 },
] as const;

// ---------------------------------------------------------------------------
// Recording WebGL & Canvas2D Graphics Mocks
// ---------------------------------------------------------------------------

interface RecordedTri {
  readonly order: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedPoly {
  readonly order: number;
  readonly points: readonly (readonly [number, number])[];
  readonly color: number;
  readonly alpha: number;
}

class WebGLRecordingGraphics implements TelegraphGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  orderSeq = 0;
  triangles: RecordedTri[] = [];
  fillStyleCalls = 0;
  fillRectCalls = 0;
  strokePathCalls = 0;
  fillPathCalls = 0;

  clear(): this {
    this.triangles.length = 0;
    this.fillStyleCalls = 0;
    this.fillRectCalls = 0;
    this.strokePathCalls = 0;
    this.fillPathCalls = 0;
    this.orderSeq = 0;
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  lineStyle(): this {
    return this;
  }

  fillRect(): this {
    this.fillRectCalls += 1;
    return this;
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.orderSeq++,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
      color: this.fillColor,
      alpha: this.fillAlpha,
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

class Canvas2DRecordingGraphics implements TelegraphGraphicsLike {
  fillColor = 0xffffff;
  fillAlpha = 1;
  orderSeq = 0;
  polygons: RecordedPoly[] = [];
  fillStyleCalls = 0;
  strokePathCalls = 0;
  private currentPts: Array<readonly [number, number]> = [];
  recordPoints = true;

  clear(): this {
    this.polygons.length = 0;
    this.currentPts.length = 0;
    this.fillStyleCalls = 0;
    this.strokePathCalls = 0;
    this.orderSeq = 0;
    return this;
  }

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    this.fillStyleCalls += 1;
    return this;
  }

  beginPath(): this {
    if (this.recordPoints) {
      this.currentPts = [];
    }
    return this;
  }

  moveTo(x: number, y: number): this {
    if (this.recordPoints) {
      this.currentPts.push([x, y]);
    }
    return this;
  }

  lineTo(x: number, y: number): this {
    if (this.recordPoints) {
      this.currentPts.push([x, y]);
    }
    return this;
  }

  closePath(): this {
    return this;
  }

  fillPath(): this {
    if (this.recordPoints) {
      this.polygons.push({
        order: this.orderSeq++,
        points: this.currentPts,
        color: this.fillColor,
        alpha: this.fillAlpha,
      });
    } else {
      this.orderSeq += 1;
    }
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    return this;
  }
}

function assertAllWebGLTrianglesInBounds(
  tris: readonly RecordedTri[],
  bounds: TelegraphClipBounds,
  label: string,
): void {
  for (const t of tris) {
    for (const x of [t.x0, t.x1, t.x2]) {
      expect(Number.isFinite(x), `${label}: non-finite x=${x}`).toBe(true);
      expect(x, `${label}: x=${x} < minX=${bounds.minX}`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(x, `${label}: x=${x} > maxX=${bounds.maxX}`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
    }
    for (const y of [t.y0, t.y1, t.y2]) {
      expect(Number.isFinite(y), `${label}: non-finite y=${y}`).toBe(true);
      expect(y, `${label}: y=${y} < minY=${bounds.minY}`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(y, `${label}: y=${y} > maxY=${bounds.maxY}`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
  }
}

function assertAllCanvas2DPolysInBounds(
  polys: readonly RecordedPoly[],
  bounds: TelegraphClipBounds,
  label: string,
): void {
  for (const p of polys) {
    expect(p.points.length, `${label}: degenerate poly`).toBeGreaterThanOrEqual(3);
    for (const [x, y] of p.points) {
      expect(Number.isFinite(x), `${label}: non-finite x=${x}`).toBe(true);
      expect(Number.isFinite(y), `${label}: non-finite y=${y}`).toBe(true);
      expect(x, `${label}: x=${x} < minX=${bounds.minX}`).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(x, `${label}: x=${x} > maxX=${bounds.maxX}`).toBeLessThanOrEqual(bounds.maxX + 1e-6);
      expect(y, `${label}: y=${y} < minY=${bounds.minY}`).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(y, `${label}: y=${y} > maxY=${bounds.maxY}`).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
  }
}

function computeFgRadialStats(tris: readonly RecordedTri[], cx: number, cy: number): {
  meanR: number;
  minR: number;
  maxR: number;
  meanY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  fgTriCount: number;
} {
  let sumR = 0;
  let sumY = 0;
  let count = 0;
  let minR = Number.POSITIVE_INFINITY;
  let maxR = 0;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let fgTriCount = 0;

  for (const t of tris) {
    if (t.color === TELEGRAPH_BACKING_HEX) {
      continue;
    }
    fgTriCount += 1;
    const pts: readonly (readonly [number, number])[] = [
      [t.x0, t.y0],
      [t.x1, t.y1],
      [t.x2, t.y2],
    ];
    for (const [x, y] of pts) {
      const r = Math.hypot(x - cx, y - cy);
      sumR += r;
      sumY += y;
      count += 1;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return {
    meanR: count > 0 ? sumR / count : 0,
    minR,
    maxR,
    meanY: count > 0 ? sumY / count : 0,
    minX,
    maxX,
    minY,
    maxY,
    fgTriCount,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 1. Module Purity & Zero Phaser / DOM Dependency Guard
// ---------------------------------------------------------------------------

describe('Telegraph Visuals Architecture & Purity', () => {
  it('contains zero Phaser or DOM imports in src/render/telegraphVisuals.ts', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/render/telegraphVisuals.ts'), 'utf8');
    expect(src).not.toMatch(/\bfrom\s+['"]phaser['"]/i);
    expect(src).not.toMatch(/\bimport\s+.*phaser/i);
    expect(src).not.toMatch(/\bwindow\./);
    expect(src).not.toMatch(/\bdocument\./);
    expect(src).not.toMatch(/\bHTMLCanvasElement\b/);
  });

  it('exports all 9 WCAG palette pairs across all 3 kinds and 3 urgencies', () => {
    expect(TELEGRAPH_PALETTES.area_blast.standard.steadyHex).toBe(TELEGRAPH_AREA_STANDARD_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.area_blast.standard.flashHex).toBe(TELEGRAPH_AREA_STANDARD_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.area_blast.critical.steadyHex).toBe(TELEGRAPH_AREA_CRITICAL_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.area_blast.critical.flashHex).toBe(TELEGRAPH_AREA_CRITICAL_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.area_blast.boss.steadyHex).toBe(TELEGRAPH_AREA_BOSS_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.area_blast.boss.flashHex).toBe(TELEGRAPH_AREA_BOSS_FLASH_HEX);

    expect(TELEGRAPH_PALETTES.lane_charge.standard.steadyHex).toBe(TELEGRAPH_LANE_STANDARD_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.lane_charge.standard.flashHex).toBe(TELEGRAPH_LANE_STANDARD_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.lane_charge.critical.steadyHex).toBe(TELEGRAPH_LANE_CRITICAL_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.lane_charge.critical.flashHex).toBe(TELEGRAPH_LANE_CRITICAL_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.lane_charge.boss.steadyHex).toBe(TELEGRAPH_LANE_BOSS_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.lane_charge.boss.flashHex).toBe(TELEGRAPH_LANE_BOSS_FLASH_HEX);

    expect(TELEGRAPH_PALETTES.ranged_drop.standard.steadyHex).toBe(TELEGRAPH_DROP_STANDARD_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.ranged_drop.standard.flashHex).toBe(TELEGRAPH_DROP_STANDARD_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.ranged_drop.critical.steadyHex).toBe(TELEGRAPH_DROP_CRITICAL_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.ranged_drop.critical.flashHex).toBe(TELEGRAPH_DROP_CRITICAL_FLASH_HEX);
    expect(TELEGRAPH_PALETTES.ranged_drop.boss.steadyHex).toBe(TELEGRAPH_DROP_BOSS_STEADY_HEX);
    expect(TELEGRAPH_PALETTES.ranged_drop.boss.flashHex).toBe(TELEGRAPH_DROP_BOSS_FLASH_HEX);
  });
});

// ---------------------------------------------------------------------------
// 2. WCAG 1.4.11 Contrast & Channel-Wise Flash Monotonicity
// ---------------------------------------------------------------------------

describe('WCAG 1.4.11 Contrast & Channel-Wise Monotonicity across All 3 Kinds & Urgencies', () => {
  it('clears >= 3.10:1 float & 8-bit CR over all road, hazard stripe & 2x Bulwark/Warder aura surfaces and preserves strict RGB & luminance monotonicity', () => {
    const toneScratch = createTelegraphToneScratch();
    const periodMs = 1000 / TELEGRAPH_PULSE_HZ;
    const sampleTimes = [0, periodMs * 0.25, periodMs * 0.75];
    const progresses = [0, 0.25, 0.5, 0.95];

    // 1. Direct palette pair channel-wise monotonicity (steady <= flash AND standard <= critical <= boss)
    for (const kind of ALL_KINDS) {
      let prevSteady: RgbTuple = [-1, -1, -1];
      let prevFlash: RgbTuple = [-1, -1, -1];
      for (const urgency of ALL_URGENCIES) {
        const pair = TELEGRAPH_PALETTES[kind][urgency];
        const sRgb = unpackHex(pair.steadyHex);
        const fRgb = unpackHex(pair.flashHex);
        for (let ch = 0; ch < 3; ch += 1) {
          expect(fRgb[ch]!, `${kind}/${urgency} ch=${ch} flash >= steady`).toBeGreaterThanOrEqual(
            sRgb[ch]!,
          );
          expect(sRgb[ch]!, `${kind}/${urgency} ch=${ch} steady urgency mono`).toBeGreaterThanOrEqual(
            prevSteady[ch]!,
          );
          expect(fRgb[ch]!, `${kind}/${urgency} ch=${ch} flash urgency mono`).toBeGreaterThanOrEqual(
            prevFlash[ch]!,
          );
        }
        prevSteady = sRgb;
        prevFlash = fRgb;
      }
    }

    // 2. Full composited float & 8-bit WCAG 1.4.11 + Flash ramp monotonicity verification
    let minBareFloatCr = Number.POSITIVE_INFINITY;
    let minBare8BitCr = Number.POSITIVE_INFINITY;
    let minBackedFloatCr = Number.POSITIVE_INFINITY;
    let minBacked8BitCr = Number.POSITIVE_INFINITY;

    for (const kind of ALL_KINDS) {
      for (const urgency of ALL_URGENCIES) {
        for (const progress of progresses) {
          for (const tMs of sampleTimes) {
            for (const surf of ALL_BACKED_SURFACES) {
              let prevLumF = -1;
              let prevLum8 = -1;
              let prevRgb: RgbTuple = [-1, -1, -1];

              for (const tier of FLASH_TIERS) {
                const tone = fillTelegraphTone(
                  toneScratch,
                  kind,
                  urgency,
                  progress,
                  tier.flashVisible,
                  tier.flashIntensity,
                  tMs,
                  false,
                  1,
                );
                expect(tone).toBe(toneScratch);
                expect(tone.backingColor).toBe(TELEGRAPH_BACKING_HEX);

                const fgRgb = unpackHex(tone.fgColor);
                expect(fgRgb[0]).toBeGreaterThanOrEqual(prevRgb[0]);
                expect(fgRgb[1]).toBeGreaterThanOrEqual(prevRgb[1]);
                expect(fgRgb[2]).toBeGreaterThanOrEqual(prevRgb[2]);
                prevRgb = fgRgb;

                const bkRgb = unpackHex(tone.backingColor);
                const bg8: RgbTuple = [
                  Math.round(surf.rgb[0]),
                  Math.round(surf.rgb[1]),
                  Math.round(surf.rgb[2]),
                ];
                const effBgF = blendFloat(bkRgb, tone.backingAlpha, surf.rgb);
                const effBg8 = blend8Bit(bkRgb, tone.backingAlpha, bg8);
                const outF = blendFloat(fgRgb, tone.fgAlpha, effBgF);
                const out8 = blend8Bit(fgRgb, tone.fgAlpha, effBg8);
                const lumOutF = rgbLum(outF);
                const lumOut8 = rgbLum(out8);
                const crF = contrastRatio(lumOutF, rgbLum(effBgF));
                const cr8 = contrastRatio(lumOut8, rgbLum(effBg8));

                if (crF < minBackedFloatCr) minBackedFloatCr = crF;
                if (cr8 < minBacked8BitCr) minBacked8BitCr = cr8;

                expect(
                  crF,
                  `backed float CR ${kind}/${urgency} p=${progress} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);
                expect(
                  cr8,
                  `backed 8-bit CR ${kind}/${urgency} p=${progress} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);

                if (prevLumF >= 0) {
                  expect(lumOutF).toBeGreaterThanOrEqual(prevLumF - 1e-12);
                  expect(lumOut8).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
                }
                prevLumF = lumOutF;
                prevLum8 = lumOut8;
              }
            }

            // Bare CR over primary road surfaces (#0d1015, #25282f, #333845, #685434)
            for (const surf of BARE_SURFACES) {
              for (const tier of FLASH_TIERS) {
                const tone = fillTelegraphTone(
                  toneScratch,
                  kind,
                  urgency,
                  progress,
                  tier.flashVisible,
                  tier.flashIntensity,
                  tMs,
                  false,
                  1,
                );
                const fgRgb = unpackHex(tone.fgColor);
                const rawF = blendFloat(fgRgb, tone.fgAlpha, surf.rgb);
                const raw8 = blend8Bit(fgRgb, tone.fgAlpha, surf.rgb);
                const bareCrF = contrastRatio(rgbLum(rawF), rgbLum(surf.rgb));
                const bareCr8 = contrastRatio(rgbLum(raw8), rgbLum(surf.rgb));
                if (bareCrF < minBareFloatCr) minBareFloatCr = bareCrF;
                if (bareCr8 < minBare8BitCr) minBare8BitCr = bareCr8;
                expect(
                  bareCrF,
                  `bare float CR ${kind}/${urgency} p=${progress} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);
                expect(
                  bareCr8,
                  `bare 8-bit CR ${kind}/${urgency} p=${progress} ${tier.label} over ${surf.label}`,
                ).toBeGreaterThanOrEqual(3.1);
              }
            }
          }
        }
      }
    }

    expect(minBareFloatCr).toBeGreaterThanOrEqual(3.1);
    expect(minBare8BitCr).toBeGreaterThanOrEqual(3.1);
    expect(minBackedFloatCr).toBeGreaterThanOrEqual(6.0);
    expect(minBacked8BitCr).toBeGreaterThanOrEqual(6.0);
  });

  it('preserves rendered WCAG contrast >= 3.10:1 and Flash monotonicity directly on emitted WebGL triangles', () => {
    const periodMs = 1000 / TELEGRAPH_PULSE_HZ;
    const peakTimeMs = periodMs * 0.25;
    const specs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 270, y: 420, radius: 48, progress: 0.4, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 200, width: 56, length: 240, progress: 0.4, urgency: 'critical' },
      { kind: 'ranged_drop', x: 270, y: 560, radius: 28, progress: 0.4, urgency: 'boss' },
    ];

    for (const spec of specs) {
      let prevLum = -1;
      for (const fi of [0, 0.25, 0.5, 1.0]) {
        const wg = new WebGLRecordingGraphics();
        const drawn = drawTelegraphCue(wg, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: fi > 0,
          flashIntensity: fi,
          timeMs: peakTimeMs,
        });
        expect(drawn).toBe(true);
        const bkTri = wg.triangles.find((t) => t.color === TELEGRAPH_BACKING_HEX)!;
        const fgTri = wg.triangles.find((t) => t.color !== TELEGRAPH_BACKING_HEX)!;
        expect(bkTri).toBeDefined();
        expect(fgTri).toBeDefined();

        const effBg = blendFloat(unpackHex(bkTri.color), bkTri.alpha, unpackHex(0xbc8025));
        const out = blendFloat(unpackHex(fgTri.color), fgTri.alpha, effBg);
        const lum = rgbLum(out);
        expect(contrastRatio(lum, rgbLum(effBg))).toBeGreaterThanOrEqual(3.1);
        expect(lum).toBeGreaterThanOrEqual(prevLum - 1e-12);
        prevLum = lum;
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 3. WCAG 2.1 SC 2.3.1 Pulse Rate & Flash-OFF / Reduced-Motion Time-Invariance
// ---------------------------------------------------------------------------

describe('WCAG 2.1 SC 2.3.1 Pulse Rate & Time-Invariance', () => {
  it('enforces pulse frequency strictly below 2.0 Hz', () => {
    expect(TELEGRAPH_PULSE_HZ).toBeGreaterThan(0);
    expect(TELEGRAPH_PULSE_HZ).toBeLessThan(2.0);
  });

  it('is 100% bit-identical time-invariant when flashVisible === false, reducedMotion === true, or flashIntensity === 0', () => {
    const specs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 240, y: 400, radius: 50, progress: 0.45, urgency: 'critical' },
      { kind: 'lane_charge', x: 270, y: 180, width: 60, length: 260, progress: 0.45, urgency: 'boss' },
      {
        kind: 'ranged_drop',
        x: 310,
        y: 520,
        radius: 30,
        progress: 0.45,
        incomingAngleRad: -Math.PI * 0.35,
        urgency: 'standard',
      },
    ];
    const sampleTimes = [0, 111, 250, 333, 667, 5000];

    for (const spec of specs) {
      const baseWg = new WebGLRecordingGraphics();
      const baseC2d = new Canvas2DRecordingGraphics();
      drawTelegraphCue(baseWg, spec, {
        clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        flashVisible: false,
        flashIntensity: 1,
        timeMs: 0,
        reducedMotion: false,
      });
      drawTelegraphCue(baseC2d, spec, {
        clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
        flashVisible: false,
        flashIntensity: 1,
        timeMs: 0,
        reducedMotion: false,
      });

      expect(baseWg.triangles.length).toBeGreaterThan(0);
      expect(baseC2d.polygons.length).toBeGreaterThan(0);

      for (const tMs of sampleTimes) {
        // Case A: flashVisible === false
        const wgFlashOff = new WebGLRecordingGraphics();
        drawTelegraphCue(wgFlashOff, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: false,
          flashIntensity: 1,
          timeMs: tMs,
        });
        expect(wgFlashOff.triangles).toEqual(baseWg.triangles);

        const c2dFlashOff = new Canvas2DRecordingGraphics();
        drawTelegraphCue(c2dFlashOff, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: false,
          flashIntensity: 1,
          timeMs: tMs,
        });
        expect(c2dFlashOff.polygons).toEqual(baseC2d.polygons);

        // Case B: reducedMotion === true (even when flashVisible === true & flashIntensity === 1)
        const wgReduced = new WebGLRecordingGraphics();
        drawTelegraphCue(wgReduced, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: tMs,
          reducedMotion: true,
        });
        expect(wgReduced.triangles).toEqual(baseWg.triangles);

        const c2dReduced = new Canvas2DRecordingGraphics();
        drawTelegraphCue(c2dReduced, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: tMs,
          reducedMotion: true,
        });
        expect(c2dReduced.polygons).toEqual(baseC2d.polygons);

        // Case C: flashIntensity === 0 (even when flashVisible === true)
        const wgZero = new WebGLRecordingGraphics();
        drawTelegraphCue(wgZero, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 0,
          timeMs: tMs,
        });
        expect(wgZero.triangles).toEqual(baseWg.triangles);
      }
    }
  });

  it('modulates cleanly between pulse trough and peak when flashVisible === true && !reducedMotion', () => {
    const scratch = createTelegraphToneScratch();
    const periodMs = 1000 / TELEGRAPH_PULSE_HZ;
    const peak = { ...fillTelegraphTone(scratch, 'area_blast', 'standard', 0.5, true, 1, periodMs * 0.25, false) };
    const trough = { ...fillTelegraphTone(scratch, 'area_blast', 'standard', 0.5, true, 1, periodMs * 0.75, false) };
    expect(peak.pulsePhase).toBeCloseTo(1, 5);
    expect(trough.pulsePhase).toBeCloseTo(0, 5);
    expect(peak.effectiveFlash).toBeGreaterThan(trough.effectiveFlash);
    expect(peak.fgAlpha).toBeGreaterThan(trough.fgAlpha);
  });
});

// ---------------------------------------------------------------------------
// 4. Strict Plan-A 2-Pass Ordering, 0 strokePath Calls & WebGL/Canvas2D Parity
// ---------------------------------------------------------------------------

describe('Plan-A 2-Pass Ordering, Zero WebGL strokePath, & Backend Parity', () => {
  it('emits ALL #0d1015 backing strictly BEFORE ANY foreground with 0 strokePath calls on WebGL & Canvas2D for all 3 kinds', () => {
    const specs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 270, y: 400, radius: 52, progress: 0.35, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 200, width: 64, length: 240, progress: 0.5, urgency: 'critical' },
      { kind: 'ranged_drop', x: 270, y: 580, radius: 30, progress: 0.65, urgency: 'boss' },
    ];

    for (const spec of specs) {
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();

      expect(
        drawTelegraphCue(wg, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 0.75,
          timeMs: 166,
        }),
      ).toBe(true);

      expect(
        drawTelegraphCue(c2d, spec, {
          clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
          flashVisible: true,
          flashIntensity: 0.75,
          timeMs: 166,
        }),
      ).toBe(true);

      // Strictly 0 strokePath calls on both WebGL and Canvas2D; 0 fillPath calls on WebGL
      expect(wg.strokePathCalls).toBe(0);
      expect(wg.fillPathCalls).toBe(0);
      expect(c2d.strokePathCalls).toBe(0);

      // Style batching: at most 2 fillStyle calls per cue (1 backing + 1 foreground)
      expect(wg.fillStyleCalls).toBe(2);
      expect(c2d.fillStyleCalls).toBe(2);

      // WebGL Plan-A 2-Pass strict ordering
      const wgBacking = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX);
      const wgFg = wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX);
      expect(wgBacking.length).toBeGreaterThan(0);
      expect(wgFg.length).toBeGreaterThan(0);
      const wgMaxBackingOrder = Math.max(...wgBacking.map((t) => t.order));
      const wgMinFgOrder = Math.min(...wgFg.map((t) => t.order));
      expect(wgMaxBackingOrder).toBeLessThan(wgMinFgOrder);

      // Canvas2D Plan-A 2-Pass strict ordering
      const c2dBacking = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX);
      const c2dFg = c2d.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX);
      expect(c2dBacking.length).toBeGreaterThan(0);
      expect(c2dFg.length).toBeGreaterThan(0);
      const c2dMaxBackingOrder = Math.max(...c2dBacking.map((p) => p.order));
      const c2dMinFgOrder = Math.min(...c2dFg.map((p) => p.order));
      expect(c2dMaxBackingOrder).toBeLessThan(c2dMinFgOrder);
    }
  });

  it('enforces global Plan-A 2-Pass ordering across overlapping multi-kind batches via drawTelegraphCueBatch', () => {
    const batch: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 250, y: 400, radius: 56, progress: 0.4, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 240, width: 64, length: 300, progress: 0.55, urgency: 'critical' },
      { kind: 'ranged_drop', x: 290, y: 420, radius: 32, progress: 0.7, urgency: 'boss' },
    ];

    const wg = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();

    const wgCount = drawTelegraphCueBatch(
      wg,
      batch,
      batch.length,
      TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      true,
      1,
      200,
      false,
    );
    const c2dCount = drawTelegraphCueBatch(
      c2d,
      batch,
      batch.length,
      TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      true,
      1,
      200,
      false,
    );

    expect(wgCount).toBe(3);
    expect(c2dCount).toBe(3);
    expect(wg.strokePathCalls).toBe(0);
    expect(c2d.strokePathCalls).toBe(0);

    const wgMaxBacking = Math.max(
      ...wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).map((t) => t.order),
    );
    const wgMinFg = Math.min(
      ...wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX).map((t) => t.order),
    );
    expect(wgMaxBacking).toBeLessThan(wgMinFg);

    const c2dMaxBacking = Math.max(
      ...c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX).map((p) => p.order),
    );
    const c2dMinFg = Math.min(
      ...c2d.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX).map((p) => p.order),
    );
    expect(c2dMaxBacking).toBeLessThan(c2dMinFg);

    // Individual passMode='backing' and passMode='foreground' isolation
    const wgOnlyBk = new WebGLRecordingGraphics();
    const wgOnlyFg = new WebGLRecordingGraphics();
    drawTelegraphCue(wgOnlyBk, batch[0]!, {
      clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
      passMode: 'backing',
    });
    drawTelegraphCue(wgOnlyFg, batch[0]!, {
      clipBounds: TELEGRAPH_DEFAULT_CLIP_BOUNDS,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
      passMode: 'foreground',
    });
    expect(wgOnlyBk.triangles.length).toBeGreaterThan(0);
    expect(wgOnlyBk.triangles.every((t) => t.color === TELEGRAPH_BACKING_HEX)).toBe(true);
    expect(wgOnlyFg.triangles.length).toBeGreaterThan(0);
    expect(wgOnlyFg.triangles.every((t) => t.color !== TELEGRAPH_BACKING_HEX)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. Strict Highway Clipping Containment (Interior, Edge, Corner, Oversized, Off-Road)
// ---------------------------------------------------------------------------

describe('Strict Highway Clipping Containment & Zero NaN', () => {
  it('clips every emitted WebGL triangle and Canvas2D polygon strictly inside clipBounds for partial-edge, corner, and oversized telegraphs', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const edgeCases: readonly TelegraphCueSpec[] = [
      // Left curb straddle
      { kind: 'area_blast', x: bounds.minX - 10, y: 360, radius: 54, progress: 0.4, urgency: 'boss' },
      // Right curb straddle
      { kind: 'area_blast', x: bounds.maxX + 12, y: 420, radius: 54, progress: 0.6 },
      // Top-left corner straddle
      { kind: 'area_blast', x: bounds.minX, y: bounds.minY, radius: 60, progress: 0.25 },
      // Bottom-right corner straddle
      { kind: 'area_blast', x: bounds.maxX, y: bounds.maxY, radius: 60, progress: 0.8 },
      // Oversized blast exceeding all 4 clip edges simultaneously
      { kind: 'area_blast', x: 270, y: 450, radius: 650, progress: 0.5 },
      // Lane charge clipping left curb and bottom defense line
      { kind: 'lane_charge', x: bounds.minX + 6, y: bounds.maxY - 120, width: 64, length: 240, progress: 0.7 },
      // Lane charge clipping top horizon and right curb
      { kind: 'lane_charge', x: bounds.maxX - 4, y: bounds.minY - 60, width: 52, length: 220, progress: 0.3 },
      // Ranged drop straddling top edge with upward incoming indicator
      { kind: 'ranged_drop', x: 270, y: bounds.minY + 4, radius: 34, progress: 0.5, incomingAngleRad: -Math.PI / 2 },
      // Ranged drop straddling right curb with rightward incoming indicator
      { kind: 'ranged_drop', x: bounds.maxX - 2, y: 500, radius: 34, progress: 0.5, incomingAngleRad: 0 },
      // Ranged drop straddling bottom edge with downward incoming indicator
      { kind: 'ranged_drop', x: 180, y: bounds.maxY - 2, radius: 34, progress: 0.85, incomingAngleRad: Math.PI / 2 },
    ];

    for (let i = 0; i < edgeCases.length; i += 1) {
      const spec = edgeCases[i]!;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();

      const wgDrawn = drawTelegraphCue(wg, spec, {
        clipBounds: bounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      const c2dDrawn = drawTelegraphCue(c2d, spec, {
        clipBounds: bounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });

      expect(wgDrawn, `edgeCase[${i}] WebGL should emit`).toBe(true);
      expect(c2dDrawn, `edgeCase[${i}] Canvas2D should emit`).toBe(true);
      expect(wg.triangles.length).toBeGreaterThan(0);
      expect(c2d.polygons.length).toBeGreaterThan(0);
      assertAllWebGLTrianglesInBounds(wg.triangles, bounds, `edgeCase[${i}] WebGL`);
      assertAllCanvas2DPolysInBounds(c2d.polygons, bounds, `edgeCase[${i}] Canvas2D`);
    }
  });

  it('emits 0 draw calls and 0 fillStyle calls for completely off-highway telegraphs', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const offRoadSpecs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: bounds.minX - 200, y: 400, radius: 40, progress: 0.5 },
      { kind: 'area_blast', x: bounds.maxX + 200, y: 400, radius: 40, progress: 0.5 },
      { kind: 'lane_charge', x: bounds.maxX + 120, y: 200, width: 50, length: 200, progress: 0.5 },
      { kind: 'lane_charge', x: 270, y: bounds.maxY + 80, width: 50, length: 200, progress: 0.5 },
      { kind: 'ranged_drop', x: 270, y: bounds.minY - 120, radius: 24, progress: 0.5 },
    ];

    for (const spec of offRoadSpecs) {
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      expect(
        drawTelegraphCue(wg, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 100,
        }),
      ).toBe(false);
      expect(
        drawTelegraphCue(c2d, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 100,
        }),
      ).toBe(false);
      expect(wg.triangles.length).toBe(0);
      expect(wg.fillStyleCalls).toBe(0);
      expect(c2d.polygons.length).toBe(0);
      expect(c2d.fillStyleCalls).toBe(0);
    }
  });

  it('[P2] pre-culls grazing off-highway cues (0.5..1.2px outside clipBounds) with 0 orphan backing, 0 fillStyle, and drawnCount === 0 across all 3 kinds', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS; // minX=50, maxX=490, minY=74, maxY=826
    const grazingSpecs: readonly TelegraphCueSpec[] = [
      // Exact audit repro: lane_charge left rail fg edge at 521.5 - 30 - 1.2 = 490.3 (>= 490), backing would reach 489.1
      { kind: 'lane_charge', x: 521.5, y: 200, width: 60, length: 200, progress: 0.5 },
      // Left-curb grazing lane_charge: right rail fg edge at 18.5 + 30 + 1.2 = 49.7 (<= 50), backing would reach 50.9
      { kind: 'lane_charge', x: 18.5, y: 200, width: 60, length: 200, progress: 0.5 },
      // Exact audit repro: area_blast outer tick at 534.5 - 44 = 490.5 (>= 490), backing would reach 489.3
      { kind: 'area_blast', x: 534.5, y: 400, radius: 40, progress: 0.5 },
      // Corner-grazing area_blast: AABB overlaps top-right corner, circle distance > fgExtent, backing would reach corner
      { kind: 'area_blast', x: 490 + 31.4, y: 74 - 31.4, radius: 40, progress: 0.5 },
      // Right-curb grazing ranged_drop: octagon flat fg edge at 517.5 - (28*cos(pi/8)+1.1) = 490.53 (>= 490), backing would reach 489.33
      { kind: 'ranged_drop', x: 517.5, y: 400, radius: 28, progress: 0.5, incomingAngleRad: -Math.PI / 2 },
      // Corner-grazing ranged_drop: AABB overlaps top-right corner, 45-deg chamfer L1 dist 39.0 > 38.14 (fg), backing would reach 39.84
      { kind: 'ranged_drop', x: 490 + 19.5, y: 74 - 19.5, radius: 28, progress: 0.5, incomingAngleRad: -Math.PI / 2 },
      // Top-edge grazing ranged_drop with downward incoming indicator tip at 74 - 0.5 = 73.5 (<= 74), backing endPad would reach 74.7
      {
        kind: 'ranged_drop',
        x: 270,
        y: bounds.minY - (28 + 28 * 0.46) - 0.5,
        radius: 28,
        progress: 0.5,
        incomingAngleRad: Math.PI / 2,
      },
    ];

    for (let i = 0; i < grazingSpecs.length; i += 1) {
      const spec = grazingSpecs[i]!;
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();

      expect(
        drawTelegraphCue(wg, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
        }),
        `grazing[${i}] ${spec.kind} WebGL`,
      ).toBe(false);
      expect(
        drawTelegraphCue(c2d, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 166,
        }),
        `grazing[${i}] ${spec.kind} Canvas2D`,
      ).toBe(false);

      expect(wg.triangles.length, `grazing[${i}] ${spec.kind} WebGL 0 orphan tris`).toBe(0);
      expect(wg.fillStyleCalls, `grazing[${i}] ${spec.kind} WebGL 0 fillStyle`).toBe(0);
      expect(c2d.polygons.length, `grazing[${i}] ${spec.kind} Canvas2D 0 orphan polys`).toBe(0);
      expect(c2d.fillStyleCalls, `grazing[${i}] ${spec.kind} Canvas2D 0 fillStyle`).toBe(0);
    }

    // Batch check: all grazing cues together must emit 0 primitives, 0 fillStyle calls, and return drawnCount === 0
    const wgBatch = new WebGLRecordingGraphics();
    const c2dBatch = new Canvas2DRecordingGraphics();
    expect(
      drawTelegraphCueBatch(wgBatch, grazingSpecs, grazingSpecs.length, bounds, true, 1, 166, false),
    ).toBe(0);
    expect(
      drawTelegraphCueBatch(c2dBatch, grazingSpecs, grazingSpecs.length, bounds, true, 1, 166, false),
    ).toBe(0);
    expect(wgBatch.triangles.length).toBe(0);
    expect(wgBatch.fillStyleCalls).toBe(0);
    expect(c2dBatch.polygons.length).toBe(0);
    expect(c2dBatch.fillStyleCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 6. Fail-Closed Boundary Hardening
// ---------------------------------------------------------------------------

describe('Fail-Closed Boundary Hardening (Zero Draw Calls, Zero NaN, Zero Throws)', () => {
  it('emits 0 draw calls, 0 fillStyle calls, and 0 throws for all malformed, NaN, Infinity, out-of-range, and inverted inputs', () => {
    const validBounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const badCalls: Array<{
      readonly label: string;
      readonly spec: TelegraphCueSpec;
      readonly clipBounds?: TelegraphClipBounds;
      readonly flashIntensity?: number;
      readonly timeMs?: number;
      readonly passMode?: 'both' | 'backing' | 'foreground';
    }> = [
      // NaN / Infinity positions
      { label: 'x=NaN', spec: { kind: 'area_blast', x: Number.NaN, y: 400, radius: 40, progress: 0.5 } },
      { label: 'x=+Inf', spec: { kind: 'area_blast', x: Number.POSITIVE_INFINITY, y: 400, radius: 40, progress: 0.5 } },
      { label: 'y=-Inf', spec: { kind: 'ranged_drop', x: 270, y: Number.NEGATIVE_INFINITY, radius: 30, progress: 0.5 } },

      // Out-of-range / non-finite progress
      { label: 'progress=-0.1', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: -0.1 } },
      { label: 'progress=-1e-9', spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, length: 200, progress: -1e-9 } },
      { label: 'progress=1.0', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 1.0 } },
      { label: 'progress=1.5', spec: { kind: 'ranged_drop', x: 270, y: 400, radius: 30, progress: 1.5 } },
      { label: 'progress=NaN', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: Number.NaN } },
      { label: 'progress=+Inf', spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, length: 200, progress: Number.POSITIVE_INFINITY } },

      // Invalid radius / width / length / endY
      { label: 'area radius=0', spec: { kind: 'area_blast', x: 270, y: 400, radius: 0, progress: 0.5 } },
      { label: 'area radius=-20', spec: { kind: 'area_blast', x: 270, y: 400, radius: -20, progress: 0.5 } },
      { label: 'area radius=NaN', spec: { kind: 'area_blast', x: 270, y: 400, radius: Number.NaN, progress: 0.5 } },
      { label: 'area radius=+Inf', spec: { kind: 'area_blast', x: 270, y: 400, radius: Number.POSITIVE_INFINITY, progress: 0.5 } },
      { label: 'area radius missing', spec: { kind: 'area_blast', x: 270, y: 400, progress: 0.5 } },
      { label: 'drop radius<=0', spec: { kind: 'ranged_drop', x: 270, y: 400, radius: 0, progress: 0.5 } },
      { label: 'drop incomingAngle=NaN', spec: { kind: 'ranged_drop', x: 270, y: 400, radius: 30, progress: 0.5, incomingAngleRad: Number.NaN } },
      { label: 'drop incomingAngle=+Inf', spec: { kind: 'ranged_drop', x: 270, y: 400, radius: 30, progress: 0.5, incomingAngleRad: Number.POSITIVE_INFINITY } },
      { label: 'lane width=0', spec: { kind: 'lane_charge', x: 270, y: 200, width: 0, length: 200, progress: 0.5 } },
      { label: 'lane width=-10', spec: { kind: 'lane_charge', x: 270, y: 200, width: -10, length: 200, progress: 0.5 } },
      { label: 'lane width=NaN', spec: { kind: 'lane_charge', x: 270, y: 200, width: Number.NaN, length: 200, progress: 0.5 } },
      { label: 'lane length=0', spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, length: 0, progress: 0.5 } },
      { label: 'lane length=-50', spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, length: -50, progress: 0.5 } },
      { label: 'lane endY<=y', spec: { kind: 'lane_charge', x: 270, y: 400, width: 50, endY: 400, progress: 0.5 } },
      { label: 'lane endY<y', spec: { kind: 'lane_charge', x: 270, y: 400, width: 50, endY: 300, progress: 0.5 } },
      { label: 'lane endY-y overflow (+Inf)', spec: { kind: 'lane_charge', x: 270, y: -1e308, width: 60, endY: 1e308, progress: 0.5 } },
      { label: 'lane missing length&endY', spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, progress: 0.5 } },

      // Invalid alpha
      { label: 'alpha=0', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5, alpha: 0 } },
      { label: 'alpha=-0.5', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5, alpha: -0.5 } },
      { label: 'alpha=NaN', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5, alpha: Number.NaN } },
      { label: 'alpha=+Inf', spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5, alpha: Number.POSITIVE_INFINITY } },

      // Inverted / degenerate / non-finite clipBounds
      {
        label: 'clip minX > maxX',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        clipBounds: { minX: 490, maxX: 50, minY: 74, maxY: 826 },
      },
      {
        label: 'clip minX === maxX',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        clipBounds: { minX: 270, maxX: 270, minY: 74, maxY: 826 },
      },
      {
        label: 'clip minY >= maxY',
        spec: { kind: 'lane_charge', x: 270, y: 200, width: 50, length: 200, progress: 0.5 },
        clipBounds: { minX: 50, maxX: 490, minY: 826, maxY: 74 },
      },
      {
        label: 'clip NaN',
        spec: { kind: 'ranged_drop', x: 270, y: 400, radius: 30, progress: 0.5 },
        clipBounds: { minX: Number.NaN, maxX: 490, minY: 74, maxY: 826 },
      },
      {
        label: 'clip +Inf',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        clipBounds: { minX: 50, maxX: Number.POSITIVE_INFINITY, minY: 74, maxY: 826 },
      },

      // Non-finite options
      {
        label: 'timeMs=NaN',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        timeMs: Number.NaN,
      },
      {
        label: 'flashIntensity=+Inf',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        flashIntensity: Number.POSITIVE_INFINITY,
      },

      // Invalid runtime kind / passMode
      {
        label: 'unknown kind',
        spec: { kind: 'unknown_kind' as TelegraphKind, x: 270, y: 400, radius: 40, progress: 0.5 },
      },
      {
        label: 'unknown passMode',
        spec: { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        passMode: 'invalid' as 'both',
      },
    ];

    for (const tc of badCalls) {
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      const opts = {
        clipBounds: tc.clipBounds ?? validBounds,
        flashVisible: true,
        flashIntensity: tc.flashIntensity ?? 1,
        timeMs: tc.timeMs ?? 120,
        passMode: tc.passMode,
      };
      expect(() => {
        const wRes = drawTelegraphCue(wg, tc.spec, opts);
        const cRes = drawTelegraphCue(c2d, tc.spec, opts);
        expect(wRes, `${tc.label} WebGL return`).toBe(false);
        expect(cRes, `${tc.label} Canvas2D return`).toBe(false);
      }, `${tc.label} should not throw`).not.toThrow();

      expect(wg.triangles.length, `${tc.label} WebGL tris`).toBe(0);
      expect(wg.fillStyleCalls, `${tc.label} WebGL fillStyle`).toBe(0);
      expect(wg.strokePathCalls, `${tc.label} WebGL strokePath`).toBe(0);
      expect(c2d.polygons.length, `${tc.label} Canvas2D polys`).toBe(0);
      expect(c2d.fillStyleCalls, `${tc.label} Canvas2D fillStyle`).toBe(0);
      expect(c2d.strokePathCalls, `${tc.label} Canvas2D strokePath`).toBe(0);
    }

    // Incapable graphics stub (no fillTriangle, no fillPath) fails closed with 0 throws
    const incapable = { fillStyle: vi.fn() } as unknown as TelegraphGraphicsLike;
    expect(
      drawTelegraphCue(
        incapable,
        { kind: 'area_blast', x: 270, y: 400, radius: 40, progress: 0.5 },
        { clipBounds: validBounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
      ),
    ).toBe(false);
    expect((incapable.fillStyle as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);

    // fillTelegraphTone itself also fails closed with finite zero alpha for invalid progress/alpha
    const scratch = createTelegraphToneScratch();
    for (const badP of [-0.1, 1.0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const t = fillTelegraphTone(scratch, 'area_blast', 'standard', badP, true, 1, 100);
      expect(t.fgAlpha).toBe(0);
      expect(t.backingAlpha).toBe(0);
      expect(Number.isFinite(t.fgColor)).toBe(true);
    }
    for (const badA of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      const t = fillTelegraphTone(scratch, 'ranged_drop', 'boss', 0.5, true, 1, 100, false, badA);
      expect(t.fgAlpha).toBe(0);
      expect(t.backingAlpha).toBe(0);
    }
  });

  it('handles extreme finite coordinates, tiny positive radii/corridors, mixed-validity batches, and external fillStyle interleaving without NaN or style corruption', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;

    // 1. Extreme finite values (overflow guard) and tiny valid dimensions emit 0 NaN vertices and 0 throws
    const extremeSpecs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 1e308, y: 400, radius: 1e308, progress: 0.5 },
      { kind: 'lane_charge', x: 270, y: 1e308, width: 60, length: 1e308, progress: 0.5 },
      { kind: 'ranged_drop', x: 270, y: 400, radius: 1e308, progress: 0.5 },
      { kind: 'area_blast', x: 270, y: 400, radius: 0.8, progress: 0.5 },
      { kind: 'ranged_drop', x: 270, y: 400, radius: 0.8, progress: 0.95 },
      { kind: 'lane_charge', x: 270, y: 300, width: 4, length: 18, progress: 0.5 },
    ];
    for (const spec of extremeSpecs) {
      const wg = new WebGLRecordingGraphics();
      const c2d = new Canvas2DRecordingGraphics();
      expect(() => {
        drawTelegraphCue(wg, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 120,
        });
        drawTelegraphCue(c2d, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 120,
        });
      }).not.toThrow();
      assertAllWebGLTrianglesInBounds(wg.triangles, bounds, `extreme ${spec.kind}`);
      assertAllCanvas2DPolysInBounds(c2d.polygons, bounds, `extreme ${spec.kind}`);
    }

    // 2. Mixed valid + invalid cues in drawTelegraphCueBatch: skips invalid cues cleanly, preserves global Plan-A 2-Pass order
    const mixedBatch: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: Number.NaN, y: 400, radius: 40, progress: 0.5 },
      { kind: 'area_blast', x: 200, y: 400, radius: 44, progress: 0.4, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 200, width: -5, length: 200, progress: 0.5 },
      { kind: 'ranged_drop', x: 340, y: 500, radius: 28, progress: 0.6, urgency: 'boss' },
      { kind: 'ranged_drop', x: 270, y: 400, radius: 28, progress: 1.0 },
    ];
    const wgBatch = new WebGLRecordingGraphics();
    const drawn = drawTelegraphCueBatch(wgBatch, mixedBatch, mixedBatch.length, bounds, false, 0, 0, false);
    expect(drawn).toBe(2);
    const maxBk = Math.max(
      ...wgBatch.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX).map((t) => t.order),
    );
    const minFg = Math.min(
      ...wgBatch.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX).map((t) => t.order),
    );
    expect(maxBk).toBeLessThan(minFg);

    // 3. Interleaved external fillStyle call between two standalone drawTelegraphCue calls never corrupts the second cue
    const wgInterleaved = new WebGLRecordingGraphics();
    const spec: TelegraphCueSpec = {
      kind: 'area_blast',
      x: 270,
      y: 400,
      radius: 40,
      progress: 0.5,
      urgency: 'standard',
    };
    drawTelegraphCue(wgInterleaved, spec, {
      clipBounds: bounds,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
    });
    const firstCueCount = wgInterleaved.triangles.length;
    // External renderer mutates Graphics fillStyle to an unrelated color
    wgInterleaved.fillStyle(0x123456, 0.25);
    drawTelegraphCue(wgInterleaved, spec, {
      clipBounds: bounds,
      flashVisible: false,
      flashIntensity: 0,
      timeMs: 0,
    });
    const secondCueTris = wgInterleaved.triangles.slice(firstCueCount);
    expect(secondCueTris.length).toBe(firstCueCount);
    expect(secondCueTris.some((t) => t.color === 0x123456)).toBe(false);
    expect(secondCueTris[0]!.color).toBe(TELEGRAPH_BACKING_HEX);
    expect(secondCueTris[secondCueTris.length - 1]!.color).toBe(TELEGRAPH_AREA_STANDARD_STEADY_HEX);
  });

  it('[P2] maintains strict 2-Pass backing/foreground length-cutoff parity for sub-pixel lane_charge (width=6, length=8e-5) with 0 unbacked foreground', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const microSpec: TelegraphCueSpec = {
      kind: 'lane_charge',
      x: 270,
      y: 300,
      width: 6,
      length: 8e-5,
      progress: 0.5,
    };

    const wg = new WebGLRecordingGraphics();
    const c2d = new Canvas2DRecordingGraphics();
    const wgRes = drawTelegraphCue(wg, microSpec, {
      clipBounds: bounds,
      flashVisible: true,
      flashIntensity: 1,
      timeMs: 166,
    });
    const c2dRes = drawTelegraphCue(c2d, microSpec, {
      clipBounds: bounds,
      flashVisible: true,
      flashIntensity: 1,
      timeMs: 166,
    });

    const wgBacking = wg.triangles.filter((t) => t.color === TELEGRAPH_BACKING_HEX);
    const wgFg = wg.triangles.filter((t) => t.color !== TELEGRAPH_BACKING_HEX);
    const c2dBacking = c2d.polygons.filter((p) => p.color === TELEGRAPH_BACKING_HEX);
    const c2dFg = c2d.polygons.filter((p) => p.color !== TELEGRAPH_BACKING_HEX);

    expect(wgRes).toBe(false);
    expect(c2dRes).toBe(false);
    expect(wgFg.length).toBe(0);
    expect(wgBacking.length).toBe(0);
    expect(c2dFg.length).toBe(0);
    expect(c2dBacking.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 7. Distinct Geometry Signatures & Monotonic Countdown Contraction/Advancement
// ---------------------------------------------------------------------------

describe('Distinct 3-Kind Geometry Signatures & Monotonic Countdown Progression', () => {
  it('renders unmistakably distinct geometry signatures for area_blast, lane_charge, and ranged_drop', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const wgArea = new WebGLRecordingGraphics();
    const wgLane = new WebGLRecordingGraphics();
    const wgDrop = new WebGLRecordingGraphics();

    drawTelegraphCue(
      wgArea,
      { kind: 'area_blast', x: 270, y: 400, radius: 48, progress: 0.4 },
      { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
    );
    drawTelegraphCue(
      wgLane,
      { kind: 'lane_charge', x: 270, y: 280, width: 56, length: 240, progress: 0.4 },
      { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
    );
    drawTelegraphCue(
      wgDrop,
      { kind: 'ranged_drop', x: 270, y: 400, radius: 48, progress: 0.4, incomingAngleRad: -Math.PI / 2 },
      { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
    );

    const areaStats = computeFgRadialStats(wgArea.triangles, 270, 400);
    const laneStats = computeFgRadialStats(wgLane.triangles, 270, 400);
    const dropStats = computeFgRadialStats(wgDrop.triangles, 270, 400);

    // Distinct foreground colors across the 3 kinds
    const areaColor = wgArea.triangles.find((t) => t.color !== TELEGRAPH_BACKING_HEX)!.color;
    const laneColor = wgLane.triangles.find((t) => t.color !== TELEGRAPH_BACKING_HEX)!.color;
    const dropColor = wgDrop.triangles.find((t) => t.color !== TELEGRAPH_BACKING_HEX)!.color;
    expect(new Set([areaColor, laneColor, dropColor]).size).toBe(3);

    // area_blast: 16 outer + 8 radial ticks + 12 inner = 36 quads -> 72 foreground triangles, circularly symmetric
    expect(areaStats.fgTriCount).toBe(72);
    const areaW = areaStats.maxX - areaStats.minX;
    const areaH = areaStats.maxY - areaStats.minY;
    expect(Math.abs(areaW - areaH)).toBeLessThan(1.5);
    expect(Math.abs((areaStats.minX + areaStats.maxX) * 0.5 - 270)).toBeLessThan(0.5);
    expect(Math.abs((areaStats.minY + areaStats.maxY) * 0.5 - 400)).toBeLessThan(0.5);

    // lane_charge: elongated vertical corridor (height >> width) framed by parallel rails at 270 +/- 28
    const laneW = laneStats.maxX - laneStats.minX;
    const laneH = laneStats.maxY - laneStats.minY;
    expect(laneH).toBeGreaterThan(laneW * 3);
    expect(laneW).toBeCloseTo(56 + 2.4, 0);
    // Supports endY identically to length
    const wgLaneEndY = new WebGLRecordingGraphics();
    drawTelegraphCue(
      wgLaneEndY,
      { kind: 'lane_charge', x: 270, y: 280, width: 56, endY: 520, progress: 0.4 },
      { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
    );
    expect(wgLaneEndY.triangles).toEqual(wgLane.triangles);

    // ranged_drop: 8 outer octagon + 4 inner diamond + 1 bullseye diamond + 3 incoming shaft/barbs = 16 quads -> 32 fg tris
    // Asymmetric directional protrusion along incomingAngleRad (-Math.PI/2 => -Y above center)
    expect(dropStats.fgTriCount).toBe(32);
    expect(dropStats.fgTriCount).not.toBe(areaStats.fgTriCount);
    expect(400 - dropStats.minY).toBeGreaterThan(dropStats.maxY - 400 + 8);

    // Rotating incomingAngleRad to 0 (+X) rotates the directional protrusion onto +X
    const wgDropEast = new WebGLRecordingGraphics();
    drawTelegraphCue(
      wgDropEast,
      { kind: 'ranged_drop', x: 270, y: 400, radius: 48, progress: 0.4, incomingAngleRad: 0 },
      { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0 },
    );
    const dropEastStats = computeFgRadialStats(wgDropEast.triangles, 270, 400);
    expect(dropEastStats.maxX - 270).toBeGreaterThan(270 - dropEastStats.minX + 8);
  });

  it('contracts area_blast & ranged_drop countdown rings and advances lane_charge chevrons monotonically across progress = 0.1 -> 0.5 -> 0.9', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const steps = [0.1, 0.5, 0.9] as const;

    // 1. area_blast concentric countdown contraction (tested under reducedMotion=true & flashVisible=false to confirm gameplay countdown stays readable!)
    const areaMeanRs: number[] = [];
    const areaMinRs: number[] = [];
    const areaMaxRs: number[] = [];
    for (const p of steps) {
      const wg = new WebGLRecordingGraphics();
      drawTelegraphCue(
        wg,
        { kind: 'area_blast', x: 270, y: 420, radius: 52, progress: p },
        { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0, reducedMotion: true },
      );
      const st = computeFgRadialStats(wg.triangles, 270, 420);
      areaMeanRs.push(st.meanR);
      areaMinRs.push(st.minR);
      areaMaxRs.push(st.maxR);
    }
    expect(areaMeanRs[0]!).toBeGreaterThan(areaMeanRs[1]!);
    expect(areaMeanRs[1]!).toBeGreaterThan(areaMeanRs[2]!);
    expect(areaMinRs[0]!).toBeGreaterThan(areaMinRs[1]!);
    expect(areaMinRs[1]!).toBeGreaterThan(areaMinRs[2]!);
    // Outer detonation perimeter remains anchored to the true blast radius
    expect(areaMaxRs[0]!).toBeCloseTo(areaMaxRs[2]!, 2);

    // 2. ranged_drop contracting inner arrival diamond
    const dropMeanRs: number[] = [];
    const dropMaxRs: number[] = [];
    for (const p of steps) {
      const wg = new WebGLRecordingGraphics();
      drawTelegraphCue(
        wg,
        { kind: 'ranged_drop', x: 270, y: 460, radius: 34, progress: p },
        { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0, reducedMotion: true },
      );
      const st = computeFgRadialStats(wg.triangles, 270, 460);
      dropMeanRs.push(st.meanR);
      dropMaxRs.push(st.maxR);
    }
    expect(dropMeanRs[0]!).toBeGreaterThan(dropMeanRs[1]!);
    expect(dropMeanRs[1]!).toBeGreaterThan(dropMeanRs[2]!);
    expect(dropMaxRs[0]!).toBeCloseTo(dropMaxRs[2]!, 2);

    // 3. lane_charge advancing downward chevrons marching toward defense line (+Y)
    const laneMeanYs: number[] = [];
    for (const p of steps) {
      const wg = new WebGLRecordingGraphics();
      drawTelegraphCue(
        wg,
        { kind: 'lane_charge', x: 270, y: 180, width: 58, length: 260, progress: p },
        { clipBounds: bounds, flashVisible: false, flashIntensity: 0, timeMs: 0, reducedMotion: true },
      );
      const st = computeFgRadialStats(wg.triangles, 270, 310);
      laneMeanYs.push(st.meanY);
    }
    expect(laneMeanYs[0]!).toBeLessThan(laneMeanYs[1]!);
    expect(laneMeanYs[1]!).toBeLessThan(laneMeanYs[2]!);
  });
});

// ---------------------------------------------------------------------------
// 8. Zero-GC Per-Frame Allocation Contract
// ---------------------------------------------------------------------------

describe('Zero-GC Per-Frame Hot Path Contract', () => {
  it('executes 60 frames across all 3 kinds & batch API with strictly 0 Array.prototype.{filter,map,slice,sort,concat} allocations', () => {
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const concatSpy = vi.spyOn(Array.prototype, 'concat');

    const wg = new WebGLRecordingGraphics();
    // Avoid recording push allocations inside mock itself during zero-GC test
    wg.fillTriangle = function () {
      return this;
    };
    const c2d = new Canvas2DRecordingGraphics();
    c2d.recordPoints = false;

    const batch: TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 160, y: 360, radius: 48, progress: 0.35, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 180, width: 60, length: 240, progress: 0.55, urgency: 'critical' },
      { kind: 'ranged_drop', x: 390, y: 540, radius: 30, progress: 0.75, urgency: 'boss' },
    ];
    const toneScratch = createTelegraphToneScratch();

    for (let frame = 0; frame < 60; frame += 1) {
      const tMs = frame * 16.67;
      const tone = fillTelegraphTone(
        toneScratch,
        'area_blast',
        'critical',
        (frame % 50) / 50,
        true,
        0.8,
        tMs,
      );
      expect(tone).toBe(toneScratch);
      drawTelegraphCueBatch(wg, batch, batch.length, TELEGRAPH_DEFAULT_CLIP_BOUNDS, true, 1, tMs, false);
      drawTelegraphCueBatch(c2d, batch, batch.length, TELEGRAPH_DEFAULT_CLIP_BOUNDS, false, 0, tMs, true);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
    expect(concatSpy).toHaveBeenCalledTimes(0);
  });
});

// ---------------------------------------------------------------------------
// 9. FastWebGLGraphicsBatch Integration Contract (Zero SEG_LEGACY)
// ---------------------------------------------------------------------------

describe('installFastWebGLGraphicsBatch Pure SEG_FAST Contract', () => {
  function createPatchableFastBatchGraphics(): TelegraphGraphicsLike & {
    commandBuffer: Array<number | boolean>;
    clear: () => unknown;
    renderWebGL: () => void;
    fillRect: (x: number, y: number, w: number, h: number) => unknown;
    fillTriangle: (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => unknown;
  } {
    const g = {
      commandBuffer: [] as Array<number | boolean>,
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      scrollFactorX: 1,
      scrollFactorY: 1,
      alpha: 1,
      hasPostPipeline: false,
      defaultFillColor: 0xffffff,
      defaultFillAlpha: 1,
      defaultStrokeWidth: 1,
      defaultStrokeColor: 0xffffff,
      defaultStrokeAlpha: 1,
      _lineWidth: 1,
      clear() {
        this.commandBuffer.length = 0;
        return this;
      },
      fillStyle(color: number, alpha = 1) {
        this.defaultFillColor = color;
        this.defaultFillAlpha = alpha;
        this.commandBuffer.push(7, color, alpha);
        return this;
      },
      lineStyle(width: number, color: number, alpha = 1) {
        this._lineWidth = width;
        this.defaultStrokeWidth = width;
        this.defaultStrokeColor = color;
        this.defaultStrokeAlpha = alpha;
        this.commandBuffer.push(6, width, color, alpha);
        return this;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        this.commandBuffer.push(3, x, y, w, h);
        return this;
      },
      fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
        this.commandBuffer.push(10, x0, y0, x1, y1, x2, y2);
        return this;
      },
      beginPath() {
        this.commandBuffer.push(1);
        return this;
      },
      moveTo(x: number, y: number) {
        this.commandBuffer.push(5, x, y);
        return this;
      },
      lineTo(x: number, y: number) {
        this.commandBuffer.push(4, x, y);
        return this;
      },
      closePath() {
        this.commandBuffer.push(2);
        return this;
      },
      fillPath() {
        this.commandBuffer.push(8);
        return this;
      },
      strokePath() {
        this.commandBuffer.push(9);
        return this;
      },
      renderWebGL() {},
      preDestroy() {},
    };
    expect(installFastWebGLGraphicsBatch(g)).toBe(true);
    return g;
  }

  it('keeps all 3 telegraph kinds and drawTelegraphCueBatch 100% in SEG_FAST (hasLegacySeg === false, legacyCmdCount === 0)', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const specs: readonly TelegraphCueSpec[] = [
      { kind: 'area_blast', x: 220, y: 380, radius: 52, progress: 0.4, urgency: 'standard' },
      { kind: 'lane_charge', x: 270, y: 180, width: 60, length: 260, progress: 0.55, urgency: 'critical' },
      { kind: 'ranged_drop', x: 340, y: 540, radius: 30, progress: 0.7, urgency: 'boss' },
    ];

    for (const spec of specs) {
      const fastGfx = createPatchableFastBatchGraphics();
      fastGfx.clear();
      const emitted = drawTelegraphCue(fastGfx, spec, {
        clipBounds: bounds,
        flashVisible: true,
        flashIntensity: 1,
        timeMs: 166,
      });
      expect(emitted).toBe(true);

      const stats = getFastWebGLGraphicsBatchStats(fastGfx);
      expect(stats).not.toBeNull();
      expect(stats!.hasFastSeg, `${spec.kind}: uses SEG_FAST`).toBe(true);
      expect(stats!.hasLegacySeg, `${spec.kind}: hasLegacySeg === false`).toBe(false);
      expect(stats!.legacyCmdCount, `${spec.kind}: 0 legacy commands`).toBe(0);
      expect(stats!.triCount, `${spec.kind}: emits fast triangles`).toBeGreaterThan(0);
    }

    // Batch path through installFastWebGLGraphicsBatch
    const fastBatchGfx = createPatchableFastBatchGraphics();
    fastBatchGfx.clear();
    const drawnCount = drawTelegraphCueBatch(
      fastBatchGfx,
      specs,
      specs.length,
      bounds,
      true,
      1,
      166,
      false,
    );
    expect(drawnCount).toBe(3);

    const batchStats = getFastWebGLGraphicsBatchStats(fastBatchGfx);
    expect(batchStats).not.toBeNull();
    expect(batchStats!.hasFastSeg).toBe(true);
    expect(batchStats!.hasLegacySeg).toBe(false);
    expect(batchStats!.legacyCmdCount).toBe(0);
    expect(batchStats!.triCount).toBeGreaterThan(0);
  });

  it('[R5 Part B #1 (P1)] emits 0 orphan #0d1015 backing & returns false/drawnCount=0 on corner & tilted-arrowhead grazing cues across all 3 kinds', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    const cornerGrazingSpecs: readonly TelegraphCueSpec[] = [
      // area_blast corner grazing near 0 deg where no diagonal tick exists (dist 52.24 > outerRingR 51.22, < cornerR 52.51)
      { kind: 'area_blast', x: -1, y: 828, radius: 50, progress: 0.5, urgency: 'standard' },
      // lane_charge corner grazing where union AABB overlaps clipBounds while neither vertical rail nor horizontal end-cap fg overlaps
      { kind: 'lane_charge', x: 29.5, y: 826.5, width: 40, length: 100, progress: 0.5, urgency: 'standard' },
      // ranged_drop tilted incoming arrowhead grazing where axis-aligned AABB of shaft/barb overlaps clipBounds while oriented quad clips out
      { kind: 'ranged_drop', x: 478.1869, y: 52.8259, radius: 20, progress: 0.5, urgency: 'standard', incomingAngleRad: 1.0 },
    ];

    for (const spec of cornerGrazingSpecs) {
      for (const mode of ['webgl', 'canvas2d'] as const) {
        const g = mode === 'webgl' ? new WebGLRecordingGraphics() : new Canvas2DRecordingGraphics();
        const emitted = drawTelegraphCue(g, spec, {
          clipBounds: bounds,
          flashVisible: true,
          flashIntensity: 1,
          timeMs: 0,
        });
        expect(emitted, `R5-B#1 ${spec.kind} (${mode}): drawTelegraphCue must return false`).toBe(false);
        expect(g.fillStyleCalls, `R5-B#1 ${spec.kind} (${mode}): 0 orphan fillStyle`).toBe(0);
        if (g instanceof WebGLRecordingGraphics) {
          expect(g.triangles.length, `R5-B#1 ${spec.kind} (webgl): 0 orphan dark backing tris`).toBe(0);
        } else {
          expect(g.polygons.length, `R5-B#1 ${spec.kind} (canvas2d): 0 orphan dark backing polys`).toBe(0);
        }

        const gBatch = mode === 'webgl' ? new WebGLRecordingGraphics() : new Canvas2DRecordingGraphics();
        const drawnCount = drawTelegraphCueBatch(gBatch, [spec], 1, bounds, true, 1, 0, false);
        expect(drawnCount, `R5-B#1 ${spec.kind} (${mode}): batch drawnCount === 0`).toBe(0);
        expect(gBatch.fillStyleCalls, `R5-B#1 ${spec.kind} (${mode}): batch 0 orphan fillStyle`).toBe(0);
        if (gBatch instanceof WebGLRecordingGraphics) {
          expect(gBatch.triangles.length, `R5-B#1 ${spec.kind} (webgl): batch 0 orphan tris`).toBe(0);
        } else {
          expect(gBatch.polygons.length, `R5-B#1 ${spec.kind} (canvas2d): batch 0 orphan polys`).toBe(0);
        }
      }
    }
  });

  it('[R5 Part B #3 (P2)] does not overflow dx*dx + dy*dy >= cornerR*cornerR and false-cull visible large-radius area_blast cues (r >= 1e155)', () => {
    const bounds = TELEGRAPH_DEFAULT_CLIP_BOUNDS;
    // dx = 1e156, dy = 0.5 (>0) => dx*dx overflows to Infinity >= Infinity in naive squaring,
    // while East cardinal tick (y in [825.45, 827.55], x in [-0.12e156, +0.1e156]) genuinely intersects clipBounds.
    const hugeVisibleSpec: TelegraphCueSpec = {
      kind: 'area_blast',
      x: -1e156,
      y: 826.5,
      radius: 1.1e156,
      progress: 0.5,
      urgency: 'standard',
    };
    const g = new WebGLRecordingGraphics();
    const emitted = drawTelegraphCue(g, hugeVisibleSpec, {
      clipBounds: bounds,
      flashVisible: true,
      flashIntensity: 1,
      timeMs: 0,
    });
    expect(emitted, 'R5-B#3: huge finite area_blast intersecting highway must NOT be false-culled by squaring overflow').toBe(true);
    expect(g.triangles.length).toBeGreaterThan(0);
    for (const tri of g.triangles) {
      expect(Number.isFinite(tri.x0) && Number.isFinite(tri.y0)).toBe(true);
      expect(tri.x0).toBeGreaterThanOrEqual(bounds.minX - 1e-6);
      expect(tri.x0).toBeLessThanOrEqual(bounds.maxX + 1e-6);
      expect(tri.y0).toBeGreaterThanOrEqual(bounds.minY - 1e-6);
      expect(tri.y0).toBeLessThanOrEqual(bounds.maxY + 1e-6);
    }
  });
});
