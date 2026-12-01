import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BULWARK_AURA_MAX_FILL_ALPHA,
  BULWARK_AURA_PULSE_HZ,
  HORDE_FX_ASPHALT_HEX,
  createBulwarkAuraToneScratch,
  fillBulwarkAuraVisualTone,
  type BulwarkAuraTone,
} from '../src/render/hordeSpecialFx';

// ---------------------------------------------------------------------------
// [R38-6 · P1] Bulwark Aura Composite Contrast & 7-Tier Monotonicity Matrix
// ---------------------------------------------------------------------------

const MIN_WCAG_CR = 3.05;
const SWARM_LOD_CHEVRON_MIN_ALPHA = 0.64;

const SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  { label: '#181c23 (void)', hex: 0x181c23 },
  { label: '#25282f (asphalt)', hex: HORDE_FX_ASPHALT_HEX },
  { label: '#2f343e (bunker)', hex: 0x2f343e },
  { label: '#333845 (lane-dash)', hex: 0x333845 },
];

const FLASH_TIERS: ReadonlyArray<{
  readonly label: string;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
}> = [
  { label: '0%', flashEnabled: false, flashIntensity: 0 },
  { label: '1%', flashEnabled: true, flashIntensity: 0.01 },
  { label: '5%', flashEnabled: true, flashIntensity: 0.05 },
  { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
  { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
  { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
  { label: '100%', flashEnabled: true, flashIntensity: 1.0 },
];

type RgbTuple = readonly [number, number, number];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: RgbTuple): number {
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

function blendRgb8Bit(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatioFromLuminance(l1: number, l2: number): number {
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface CompositeLayerSpec {
  readonly label: string;
  readonly auraFillCount: 0 | 1 | 2;
}

const COMPOSITE_LAYERS: ReadonlyArray<CompositeLayerSpec> = [
  { label: 'bare (bg0)', auraFillCount: 0 },
  { label: '1x aura fill (bg1)', auraFillCount: 1 },
  { label: '2x aura fill (bg2)', auraFillCount: 2 },
];

function resolveCompositeBgFloat(
  baseHex: number,
  tone: BulwarkAuraTone,
  auraFillCount: 0 | 1 | 2,
): RgbTuple {
  let bg = unpackHex(baseHex);
  const fillRgb = unpackHex(tone.fillColor);
  for (let i = 0; i < auraFillCount; i += 1) {
    bg = blendRgbFloat(fillRgb, tone.fillAlpha, bg);
  }
  return bg;
}

function resolveCompositeBg8Bit(
  baseHex: number,
  tone: BulwarkAuraTone,
  auraFillCount: 0 | 1 | 2,
): RgbTuple {
  let bg = unpackHex(baseHex);
  const fillRgb = unpackHex(tone.fillColor);
  for (let i = 0; i < auraFillCount; i += 1) {
    bg = blendRgb8Bit(fillRgb, tone.fillAlpha, bg);
  }
  return bg;
}

interface ToneExtractor {
  readonly name: string;
  readonly getColor: (tone: BulwarkAuraTone) => number;
  readonly getAlpha: (tone: BulwarkAuraTone) => number;
}

const BULWARK_TONE_CHANNELS: ReadonlyArray<ToneExtractor> = [
  {
    name: 'bulwark.rim',
    getColor: (tone) => tone.rimColor,
    getAlpha: (tone) => tone.rimAlpha,
  },
  {
    name: 'bulwark.memberRim',
    getColor: (tone) => tone.memberRimColor,
    getAlpha: (tone) => tone.memberRimAlpha,
  },
  {
    name: 'bulwark.swarmLodChevron',
    getColor: (tone) => tone.memberRimColor,
    getAlpha: (tone) => Math.max(SWARM_LOD_CHEVRON_MIN_ALPHA, tone.memberRimAlpha),
  },
];

function evaluatePhaseMatrix(
  phaseLabel: string,
  timeMs: number,
  scratches: readonly BulwarkAuraTone[],
): void {
  const tones = FLASH_TIERS.map((tier, idx) =>
    fillBulwarkAuraVisualTone(scratches[idx]!, tier.flashEnabled, tier.flashIntensity, timeMs),
  );

  for (const surface of SURFACES) {
    for (const layer of COMPOSITE_LAYERS) {
      // Verify aura fill itself stays monotonically non-decreasing in luminance across tiers
      let prevFillLumF = -1;
      let prevFillLum8 = -1;
      let prevFillTier = '';
      for (let i = 0; i < FLASH_TIERS.length; i += 1) {
        const tier = FLASH_TIERS[i]!;
        const tone = tones[i]!;
        const bgF = resolveCompositeBgFloat(surface.hex, tone, layer.auraFillCount);
        const bg8 = resolveCompositeBg8Bit(surface.hex, tone, layer.auraFillCount);
        const fillLumF = rgbLuminance(bgF);
        const fillLum8 = rgbLuminance(bg8);

        if (prevFillLumF >= 0) {
          expect(
            fillLumF,
            `bulwark.fill@${phaseLabel} ${layer.label} over ${surface.label} (float): L(${tier.label})=${fillLumF.toFixed(6)} must be >= L(${prevFillTier})=${prevFillLumF.toFixed(6)}`,
          ).toBeGreaterThanOrEqual(prevFillLumF - 1e-12);
          expect(
            fillLum8,
            `bulwark.fill@${phaseLabel} ${layer.label} over ${surface.label} (8-bit): L(${tier.label})=${fillLum8.toFixed(6)} must be >= L(${prevFillTier})=${prevFillLum8.toFixed(6)}`,
          ).toBeGreaterThanOrEqual(prevFillLum8 - 1e-12);
        }
        prevFillLumF = fillLumF;
        prevFillLum8 = fillLum8;
        prevFillTier = tier.label;
      }

      for (const channel of BULWARK_TONE_CHANNELS) {
        let prevLumF = -1;
        let prevLum8 = -1;
        let prevTier = '';

        for (let i = 0; i < FLASH_TIERS.length; i += 1) {
          const tier = FLASH_TIERS[i]!;
          const tone = tones[i]!;
          const color = channel.getColor(tone);
          const alpha = channel.getAlpha(tone);
          const fgRgb = unpackHex(color);

          const bgF = resolveCompositeBgFloat(surface.hex, tone, layer.auraFillCount);
          const bg8 = resolveCompositeBg8Bit(surface.hex, tone, layer.auraFillCount);

          const outF = blendRgbFloat(fgRgb, alpha, bgF);
          const out8 = blendRgb8Bit(fgRgb, alpha, bg8);

          const lumFgF = rgbLuminance(outF);
          const lumBgF = rgbLuminance(bgF);
          const lumFg8 = rgbLuminance(out8);
          const lumBg8 = rgbLuminance(bg8);

          const crF = contrastRatioFromLuminance(lumFgF, lumBgF);
          const cr8 = contrastRatioFromLuminance(lumFg8, lumBg8);

          expect(
            crF,
            `${channel.name}@${phaseLabel} [${tier.label}] over ${surface.label} + ${layer.label}: float CR=${crF.toFixed(4)} (0x${color.toString(16)} @ ${alpha.toFixed(4)}) must be >= ${MIN_WCAG_CR}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);
          expect(
            cr8,
            `${channel.name}@${phaseLabel} [${tier.label}] over ${surface.label} + ${layer.label}: 8-bit CR=${cr8.toFixed(4)} (0x${color.toString(16)} @ ${alpha.toFixed(4)}) must be >= ${MIN_WCAG_CR}`,
          ).toBeGreaterThanOrEqual(MIN_WCAG_CR);

          if (prevLumF >= 0) {
            expect(
              lumFgF,
              `${channel.name}@${phaseLabel} over ${surface.label} + ${layer.label} (float): L(${tier.label})=${lumFgF.toFixed(6)} must be >= L(${prevTier})=${prevLumF.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prevLumF - 1e-12);
            expect(
              lumFg8,
              `${channel.name}@${phaseLabel} over ${surface.label} + ${layer.label} (8-bit): L(${tier.label})=${lumFg8.toFixed(6)} must be >= L(${prevTier})=${prevLum8.toFixed(6)}`,
            ).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
          }

          prevLumF = lumFgF;
          prevLum8 = lumFg8;
          prevTier = tier.label;
        }
      }
    }
  }
}

describe('[R38-6 · P1] Bulwark Aura Composite Contrast (bare / 1x / 2x aura fill) & 7-Tier Flash Monotonicity', () => {
  const periodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const troughMs = periodMs * 0.75; // pulse01 = 0.0
  const midMs = 0; // pulse01 = 0.5
  const peakMs = periodMs * 0.25; // pulse01 = 1.0

  it('1. rim, memberRim, and swarm-LOD chevron clear CR >= 3.05:1 (float & 8-bit) and strict 7-tier monotonicity across all 4 surfaces × {bare, 1x, 2x aura fill} at trough (pulse=0), mid (pulse=0.5), and peak (pulse=1)', () => {
    const scratches = FLASH_TIERS.map(() => createBulwarkAuraToneScratch());

    evaluatePhaseMatrix('trough(p=0)', troughMs, scratches);
    evaluatePhaseMatrix('mid(p=0.5)', midMs, scratches);
    evaluatePhaseMatrix('peak(p=1)', peakMs, scratches);
  });

  it('2. holds CR >= 3.05:1 and strict 7-tier luminance monotonicity (float & 8-bit) across full 3000ms pulse sweep on all 4 surfaces × {bare, 1x, 2x aura fill}', () => {
    const scratches = FLASH_TIERS.map(() => createBulwarkAuraToneScratch());

    for (let t = 0; t <= 3000; t += 29) {
      evaluatePhaseMatrix(`sweep(${t}ms)`, t, scratches);
    }
  });

  it('3. preserves exact Flash-100% peak & trough caps (zero extra glare), calm Flash-0% baseline, zero-GC scratch reuse, and hygiene redlines', () => {
    const scratch = createBulwarkAuraToneScratch();
    const initialSnapshot = { ...scratch };

    // Flash-0% is non-oscillating and matches createBulwarkAuraToneScratch() defaults exactly
    const offTrough = { ...fillBulwarkAuraVisualTone(scratch, false, 0, troughMs) };
    expect(offTrough).toEqual(initialSnapshot);
    for (const t of [0, 17, troughMs, peakMs, 1234, 5555]) {
      const ref = fillBulwarkAuraVisualTone(scratch, false, 1.0, t);
      expect(ref).toBe(scratch);
      expect(ref).toEqual(offTrough);
      const refZeroIntensity = fillBulwarkAuraVisualTone(scratch, true, 0, t);
      expect(refZeroIntensity).toBe(scratch);
      expect(refZeroIntensity).toEqual(offTrough);
    }

    // Flash-0% fill remains canonical 0x38bdf8 @ 0.06
    expect(offTrough.fillColor).toBe(0x38bdf8);
    expect(offTrough.fillAlpha).toBeCloseTo(0.06, 6);

    // Flash-100% trough & peak colors/alphas remain EXACTLY unchanged (zero extra glare!)
    const trough100 = { ...fillBulwarkAuraVisualTone(scratch, true, 1.0, troughMs) };
    expect(trough100.rimColor).toBe(0x67e8f9);
    expect(trough100.rimAlpha).toBeCloseTo(0.8, 6);
    expect(trough100.fillColor).toBe(0x67e8f9);
    expect(trough100.fillAlpha).toBeCloseTo(0.1, 6);
    expect(trough100.memberRimColor).toBe(0x7dd3fc);
    expect(trough100.memberRimAlpha).toBeCloseTo(0.76, 6);

    const peak100 = { ...fillBulwarkAuraVisualTone(scratch, true, 1.0, peakMs) };
    expect(peak100.rimColor).toBe(0x67e8f9);
    expect(peak100.rimAlpha).toBeCloseTo(0.94, 6);
    expect(peak100.fillColor).toBe(0x67e8f9);
    expect(peak100.fillAlpha).toBeCloseTo(BULWARK_AURA_MAX_FILL_ALPHA, 6);
    expect(peak100.fillAlpha).toBeCloseTo(0.14, 6);
    expect(peak100.memberRimColor).toBe(0x7dd3fc);
    expect(peak100.memberRimAlpha).toBeCloseTo(0.88, 6);

    // Flash-0% remains strictly calmer than Flash-100% (no Flash-OFF blow-out)
    expect(offTrough.rimAlpha).toBeLessThan(trough100.rimAlpha);
    expect(offTrough.memberRimAlpha).toBeLessThan(trough100.memberRimAlpha);
    expect(rgbLuminance(unpackHex(offTrough.rimColor))).toBeLessThan(
      rgbLuminance(unpackHex(peak100.rimColor)),
    );
    expect(rgbLuminance(unpackHex(offTrough.memberRimColor))).toBeLessThan(
      rgbLuminance(unpackHex(peak100.memberRimColor)),
    );

    // Pulse rate stays strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1)
    expect(BULWARK_AURA_PULSE_HZ).toBeLessThan(2.0);

    // Zero-GC scratch identity reuse across all Flash tiers & NaN/Infinity inputs
    for (const tier of FLASH_TIERS) {
      expect(
        fillBulwarkAuraVisualTone(scratch, tier.flashEnabled, tier.flashIntensity, peakMs),
      ).toBe(scratch);
    }
    const nanSafe = fillBulwarkAuraVisualTone(
      scratch,
      true,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    );
    expect(nanSafe).toBe(scratch);
    expect(nanSafe).toEqual(offTrough);

    // Hygiene redlines in src/render/hordeSpecialFx.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/hordeSpecialFx.ts'), 'utf8');
    expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g)).toBeNull();
    expect(src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g)).toBeNull();
    expect(src.match(/:\s*any\b|\bas\s+any\b/g)).toBeNull();
  });
});
