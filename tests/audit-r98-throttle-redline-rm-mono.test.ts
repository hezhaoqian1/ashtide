import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  REDLINE_PULSE_HZ,
  createThrottleRedlineScratch,
  resolveThrottleRedlineState,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline.ts';

type RgbTuple = readonly [number, number, number];

const DARK_AUDIT_SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#181c23', hex: 0x181c23 },
  { label: '#1f242d', hex: 0x1f242d },
];

const ALL_BRACKET_SURFACES: ReadonlyArray<{ readonly label: string; readonly hex: number }> = [
  ...DARK_AUDIT_SURFACES,
  { label: '#fbbf24', hex: 0xfbbf24 },
];

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(rgb: RgbTuple): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function hexLuminance(hex: number): number {
  return rgbLuminance(unpackHex(hex));
}

function blendFloatRgb(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
  ];
}

function blend8BitRgb(fg: RgbTuple, alpha: number, bg: RgbTuple): RgbTuple {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    Math.round(fg[0] * a + bg[0] * (1 - a)),
    Math.round(fg[1] * a + bg[1] * (1 - a)),
    Math.round(fg[2] * a + bg[2] * (1 - a)),
  ];
}

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function makeInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.8,
    overheated: false,
    visualTimeMs: 142.86,
    throttleTier: 3,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    shakeEnabled: true,
    shakeIntensity: 1,
    ...overrides,
  };
}

describe('[R98-P1-1 · P1] throttleRedline monotonic redlineBracketColor & reducedMotion effFlash gate', () => {
  it('eliminates 75%->76% luminance inversion and keeps 0%..100% raw/float/8-bit strictly monotonic across #0d1015/#181c23/#1f242d/#fbbf24 with WCAG >= 3.0:1', () => {
    const scratch = createThrottleRedlineScratch();
    const input = makeInput({ heatRatio: 0.8, visualTimeMs: 142.86 });

    const sOff = resolveThrottleRedlineState(input, {
      flashEnabled: false,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(sOff.redlineBracketColor).toBe(0xd99226);

    const colors: number[] = [];
    const alphas: number[] = [];
    for (let pct = 0; pct <= 100; pct += 1) {
      const st = resolveThrottleRedlineState(
        input,
        { flashEnabled: pct > 0, flashIntensity: pct / 100, reducedMotion: false },
        scratch,
      );
      expect(st).toBe(scratch);
      colors.push(st.redlineBracketColor);
      alphas.push(st.redlineBracketAlpha);
    }

    // Exact endpoint contract locked by audit-r76
    expect(colors[0]).toBe(0xd99226);
    expect(colors[100]).toBe(0xfbbf24);
    expect(colors[50]).not.toBe(0xd99226);
    expect(colors[50]).not.toBe(0xfbbf24);

    // Direct regression lock on the historical 75% (0xf3b425) -> 76% (0xf3b424) blue-drop inversion
    const rawLum75 = hexLuminance(colors[75]!);
    const rawLum76 = hexLuminance(colors[76]!);
    expect(
      rawLum76,
      `75% (0x${colors[75]!.toString(16)}) -> 76% (0x${colors[76]!.toString(16)}) raw luminance must not invert`,
    ).toBeGreaterThanOrEqual(rawLum75 - 1e-12);

    // Full 101-step raw luminance: 0 inversions & smooth 0%->1% (< 0.01)
    let rawInversions = 0;
    let prevRaw = -1;
    for (let pct = 0; pct <= 100; pct += 1) {
      const curRaw = hexLuminance(colors[pct]!);
      if (pct > 0 && curRaw < prevRaw - 1e-12) {
        rawInversions += 1;
      }
      prevRaw = curRaw;
    }
    expect(rawInversions, 'raw 101-step luminance inversions').toBe(0);
    expect(Math.abs(hexLuminance(colors[1]!) - hexLuminance(colors[0]!))).toBeLessThan(0.01);

    // Full 101-step blended float & 8-bit luminance across all 4 surfaces (0 inversions)
    for (const surf of ALL_BRACKET_SURFACES) {
      const bgRgb = unpackHex(surf.hex);
      const bgLum = rgbLuminance(bgRgb);
      let floatInversions = 0;
      let bit8Inversions = 0;
      let prevF = -1;
      let prev8 = -1;

      for (let pct = 0; pct <= 100; pct += 1) {
        const fgRgb = unpackHex(colors[pct]!);
        const alpha = alphas[pct]!;
        const lumF = rgbLuminance(blendFloatRgb(fgRgb, alpha, bgRgb));
        const lum8 = rgbLuminance(blend8BitRgb(fgRgb, alpha, bgRgb));

        if (pct === 1) {
          expect(
            Math.abs(lumF - prevF),
            `${surf.label} 0%->1% float |dL| < 0.01`,
          ).toBeLessThan(0.01);
          expect(
            Math.abs(lum8 - prev8),
            `${surf.label} 0%->1% 8-bit |dL| < 0.01`,
          ).toBeLessThan(0.01);
        }
        if (pct > 0) {
          if (lumF < prevF - 1e-12) {
            floatInversions += 1;
          }
          if (lum8 < prev8 - 1e-12) {
            bit8Inversions += 1;
          }
        }
        if (surf.hex !== 0xfbbf24) {
          expect(
            contrastRatio(hexLuminance(colors[pct]!), bgLum),
            `${surf.label} @${pct}% raw WCAG >= 3.0:1`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(lumF, bgLum),
            `${surf.label} @${pct}% float WCAG >= 3.0:1`,
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            contrastRatio(lum8, bgLum),
            `${surf.label} @${pct}% 8-bit WCAG >= 3.0:1`,
          ).toBeGreaterThanOrEqual(3.0);
        }
        prevF = lumF;
        prev8 = lum8;
      }

      expect(floatInversions, `${surf.label}: 0 float inversions across 0%..100%`).toBe(0);
      expect(bit8Inversions, `${surf.label}: 0 8-bit inversions across 0%..100%`).toBe(0);
    }

    // Double-layer redlineSteadyBorder + redlineGlow float luminance monotonicity across pulse trough/mid/peak over dark HUD surfaces
    const periodMs = 1000 / REDLINE_PULSE_HZ;
    for (const phaseMs of [periodMs * 0.75, 0, periodMs * 0.25]) {
      const phaseInput = makeInput({ heatRatio: 0.8, visualTimeMs: phaseMs });
      for (const surf of DARK_AUDIT_SURFACES) {
        const bgRgb = unpackHex(surf.hex);
        let prevF = -1;
        for (let pct = 0; pct <= 100; pct += 1) {
          const st = resolveThrottleRedlineState(
            phaseInput,
            { flashEnabled: pct > 0, flashIntensity: pct / 100, reducedMotion: false },
            scratch,
          );
          const fgRgb = unpackHex(st.redlineBracketColor);
          const compF = blendFloatRgb(
            fgRgb,
            st.redlineGlowAlpha,
            blendFloatRgb(fgRgb, st.redlineSteadyBorderAlpha, bgRgb),
          );
          const lF = rgbLuminance(compF);
          if (pct > 0) {
            expect(
              lF,
              `composite float monotonic ${pct - 1}%->${pct}% @t=${phaseMs.toFixed(1)} over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevF - 1e-12);
          }
          prevF = lF;
        }
      }
    }
  });

  it('gates effFlash when reducedMotion=true (bracket=0xd99226, glow=0, shimmer=0, steady parity across all zones, zero 60Hz GC)', () => {
    const scratch = createThrottleRedlineScratch();

    // 1. Redline + overdrive + transient switch/enter cues under reducedMotion=true & flash=100%
    const redlineHotInput = makeInput({
      heatRatio: 0.8,
      throttleTier: 3,
      visualTimeMs: 142.86,
      switchFlashElapsedMs: 30,
      redlineEnterElapsedMs: 40,
    });

    // Sanity check: non-reducedMotion at flash=100% still activates full flash cues
    const normalFull = resolveThrottleRedlineState(redlineHotInput, {
      flashEnabled: true,
      flashIntensity: 1.0,
      reducedMotion: false,
    });
    expect(normalFull.redlineBracketColor).toBe(0xfbbf24);
    expect(normalFull.redlineGlowAlpha).toBeGreaterThan(0);
    expect(normalFull.overdriveShimmerAlpha).toBeGreaterThan(0);
    expect(normalFull.switchFlashAlpha).toBeGreaterThan(0);
    expect(normalFull.redlineEnterFlashAlpha).toBeGreaterThan(0);

    // reducedMotion=true across all flash intensities holds calm steady state
    for (const intensity of [0, 0.25, 0.5, 0.75, 1.0]) {
      const rm = resolveThrottleRedlineState(
        redlineHotInput,
        { flashEnabled: true, flashIntensity: intensity, reducedMotion: true },
        scratch,
      );
      expect(rm).toBe(scratch);
      expect(rm.redlineBracketColor).toBe(0xd99226);
      expect(rm.redlineGlowAlpha).toBe(0);
      expect(rm.overdriveShimmerAlpha).toBe(0);
      expect(rm.switchFlashAlpha).toBe(0);
      expect(rm.redlineEnterFlashAlpha).toBe(0);
      // Steady high-contrast fallback cues stay intact
      expect(rm.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
      expect(rm.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
      expect(rm.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
      expect(rm.barrelGlowColor).toBe(0xfc7c48);
      expect(rm.turretLedColor).toBe(0xfbbf24);
    }

    // 2. Exact steady parity across all 5 thermal zones when reducedMotion=true (flash=100% === flash=OFF+RM)
    const zoneInputs: ReadonlyArray<{ readonly label: string; readonly input: ThrottleRedlineInput }> = [
      { label: 'cool', input: makeInput({ heatRatio: 0.2, throttleTier: 0 }) },
      { label: 'warm', input: makeInput({ heatRatio: 0.55, throttleTier: 1, switchFlashElapsedMs: 25 }) },
      { label: 'redline+overdrive', input: redlineHotInput },
      { label: 'danger', input: makeInput({ heatRatio: 0.96, throttleTier: 3, switchFlashElapsedMs: 20 }) },
      { label: 'overheated', input: makeInput({ heatRatio: 1.0, overheated: true, throttleTier: 3 }) },
    ];

    for (const z of zoneInputs) {
      const expectedSteady = resolveThrottleRedlineState(z.input, {
        flashEnabled: false,
        flashIntensity: 0,
        reducedMotion: true,
      });
      const rmFull = resolveThrottleRedlineState(
        z.input,
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
        scratch,
      );
      expect(rmFull, `${z.label}: reducedMotion+flash=100% matches steady RM baseline`).toEqual(
        expectedSteady,
      );
      expect(rmFull.turretJitterX, `${z.label}: zero jitter X`).toBe(0);
      expect(rmFull.turretJitterY, `${z.label}: zero jitter Y`).toBe(0);
    }

    // 3. 120-frame 60Hz loop under reducedMotion=true: zero-GC scratch reuse & bit-identical time-invariance
    const baseline = {
      ...resolveThrottleRedlineState(
        makeInput({ heatRatio: 0.8, throttleTier: 3, visualTimeMs: 0 }),
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
        scratch,
      ),
    };
    const frameInput = {
      heatRatio: 0.8,
      overheated: false,
      visualTimeMs: 0,
      throttleTier: 3,
      redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
      redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
      shakeEnabled: true,
      shakeIntensity: 1,
    };
    const rmA11y = { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true } as const;
    for (let frame = 0; frame < 120; frame += 1) {
      frameInput.visualTimeMs = frame * (1000 / 60);
      const st = resolveThrottleRedlineState(frameInput, rmA11y, scratch);
      expect(Object.is(st, scratch)).toBe(true);
      expect(st.redlineBracketColor).toBe(0xd99226);
      expect(st.redlineGlowAlpha).toBe(0);
      expect(st.overdriveShimmerAlpha).toBe(0);
      expect(st).toEqual(baseline);
    }
  });
});
