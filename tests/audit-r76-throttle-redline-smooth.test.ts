import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  REDLINE_ENTER_FLASH_MS,
  THROTTLE_SWITCH_FLASH_MS,
  TURRET_DARK_BG_HEX,
  createThrottleRedlineScratch,
  resolveThrottleRedlineState,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline';

const FLASH_TIERS = [0, 0.01, 0.1, 0.25, 0.5, 0.75, 0.99, 1.0] as const;

interface SurfaceSpec {
  readonly label: string;
  readonly hex: number;
}

const AUDIT_SURFACES: readonly SurfaceSpec[] = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#11151d', hex: 0x11151d },
  { label: '#25282f', hex: 0x25282f },
  { label: '#bc8025', hex: 0xbc8025 },
  { label: '#FFFDF7', hex: 0xfffdf7 },
];

const DARK_AUDIT_SURFACES: readonly SurfaceSpec[] = [
  { label: '#0d1015', hex: 0x0d1015 },
  { label: '#11151d', hex: 0x11151d },
  { label: '#25282f', hex: 0x25282f },
  { label: '#1c212b', hex: TURRET_DARK_BG_HEX },
];

const HEAT_TROUGH_BG_HEX = 0x1f242d;
const HUD_BAR_BG_HEX = 0x13161d;
const TURRET_LED_BEZEL_BG_HEX = 0x0f172a;
const RECESSED_VENT_BG_HEX = 0x11151d;

function srgbToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbLuminance(r: number, g: number, b: number): number {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function hexLuminance(hex: number): number {
  return rgbLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

function blendedFloatLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(fr * a + br * (1 - a), fg * a + bg * (1 - a), fb * a + bb * (1 - a));
}

function blended8BitLuminance(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >>> 16) & 0xff;
  const fg = (fgHex >>> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >>> 16) & 0xff;
  const bg = (bgHex >>> 8) & 0xff;
  const bb = bgHex & 0xff;
  return rgbLuminance(
    Math.round(fr * a + br * (1 - a)),
    Math.round(fg * a + bg * (1 - a)),
    Math.round(fb * a + bb * (1 - a)),
  );
}

function contrastRatio(lumA: number, lumB: number): number {
  return (Math.max(lumA, lumB) + 0.05) / (Math.min(lumA, lumB) + 0.05);
}

function makeInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.8,
    overheated: false,
    visualTimeMs: 143,
    throttleTier: 3,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    ...overrides,
  };
}

function a11yFor(intensity: number): { readonly flashEnabled: boolean; readonly flashIntensity: number } {
  return { flashEnabled: intensity > 0, flashIntensity: intensity };
}

describe('[R76-F4 Part 1 · P1] throttleRedline 0%->1% smooth interpolation & steady-alpha continuity', () => {
  it('smoothly interpolates redlineBracketColor from 0xd99226 to 0xfbbf24 without 0%->1% +0.2054 jump', () => {
    const input = makeInput({ heatRatio: 0.8, visualTimeMs: 143 });
    const sOff = resolveThrottleRedlineState(input, { flashEnabled: false, flashIntensity: 1 });
    const sZero = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 0 });
    const s01 = resolveThrottleRedlineState(input, a11yFor(0.01));
    const s50 = resolveThrottleRedlineState(input, a11yFor(0.5));
    const s100 = resolveThrottleRedlineState(input, a11yFor(1.0));

    expect(sOff.redlineBracketColor).toBe(0xd99226);
    expect(sZero.redlineBracketColor).toBe(0xd99226);
    expect(s100.redlineBracketColor).toBe(0xfbbf24);

    // 0%->1% over #0d1015 @ 0.96 must be < 0.01 (old binary jump was +0.2053 / +0.2054)
    const d01Float = Math.abs(
      blendedFloatLuminance(s01.redlineBracketColor, s01.redlineBracketAlpha, 0x0d1015) -
        blendedFloatLuminance(sZero.redlineBracketColor, sZero.redlineBracketAlpha, 0x0d1015),
    );
    const d018Bit = Math.abs(
      blended8BitLuminance(s01.redlineBracketColor, s01.redlineBracketAlpha, 0x0d1015) -
        blended8BitLuminance(sZero.redlineBracketColor, sZero.redlineBracketAlpha, 0x0d1015),
    );
    expect(d01Float, `redlineBracketColor 0%->1% float |ΔL| over #0d1015`).toBeLessThan(0.01);
    expect(d018Bit, `redlineBracketColor 0%->1% 8-bit |ΔL| over #0d1015`).toBeLessThan(0.01);
    expect(s50.redlineBracketColor).not.toBe(0xd99226);
    expect(s50.redlineBracketColor).not.toBe(0xfbbf24);

    // Strict float & 8-bit monotonicity across all 8 tiers over all 5 audit surfaces + WCAG >= 3.0:1
    for (const surf of AUDIT_SURFACES) {
      let prevFloat = -1;
      let prev8Bit = -1;
      for (const tier of FLASH_TIERS) {
        const st = resolveThrottleRedlineState(input, a11yFor(tier));
        const lf = blendedFloatLuminance(st.redlineBracketColor, st.redlineBracketAlpha, surf.hex);
        const l8 = blended8BitLuminance(st.redlineBracketColor, st.redlineBracketAlpha, surf.hex);
        if (prevFloat >= 0) {
          expect(lf, `redlineBracket float monotonic on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
            prevFloat - 1e-12,
          );
          expect(l8, `redlineBracket 8-bit monotonic on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
            prev8Bit - 1e-12,
          );
        }
        prevFloat = lf;
        prev8Bit = l8;
      }
      const stepFloat = Math.abs(
        blendedFloatLuminance(s01.redlineBracketColor, s01.redlineBracketAlpha, surf.hex) -
          blendedFloatLuminance(sZero.redlineBracketColor, sZero.redlineBracketAlpha, surf.hex),
      );
      const step8Bit = Math.abs(
        blended8BitLuminance(s01.redlineBracketColor, s01.redlineBracketAlpha, surf.hex) -
          blended8BitLuminance(sZero.redlineBracketColor, sZero.redlineBracketAlpha, surf.hex),
      );
      expect(stepFloat, `redlineBracket 0%->1% float on ${surf.label}`).toBeLessThan(0.01);
      expect(step8Bit, `redlineBracket 0%->1% 8-bit on ${surf.label}`).toBeLessThan(0.01);
    }

    for (const tier of FLASH_TIERS) {
      const st = resolveThrottleRedlineState(input, a11yFor(tier));
      expect(
        contrastRatio(hexLuminance(st.redlineBracketColor), hexLuminance(HEAT_TROUGH_BG_HEX)),
      ).toBeGreaterThanOrEqual(3.0);
      expect(
        contrastRatio(hexLuminance(st.redlineBracketColor), hexLuminance(HUD_BAR_BG_HEX)),
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('smoothly interpolates turretLedColor across redline, danger/critical, and overheated without binary jumps', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly input: ThrottleRedlineInput;
      readonly steadyHex: number;
      readonly flashHex: number;
    }> = [
      {
        label: 'redline',
        input: makeInput({ heatRatio: 0.8 }),
        steadyHex: 0xfbbf24,
        flashHex: 0xfde047,
      },
      {
        label: 'danger',
        input: makeInput({ heatRatio: 0.95 }),
        steadyHex: 0xe66a2e,
        flashHex: 0xfb923c,
      },
      {
        label: 'overheated',
        input: makeInput({ heatRatio: 0.95, overheated: true }),
        steadyHex: 0xe05d52,
        flashHex: 0xf87171,
      },
    ];

    for (const tc of cases) {
      const sOff = resolveThrottleRedlineState(tc.input, { flashEnabled: false, flashIntensity: 1 });
      const sZero = resolveThrottleRedlineState(tc.input, { flashEnabled: true, flashIntensity: 0 });
      const s01 = resolveThrottleRedlineState(tc.input, a11yFor(0.01));
      const s50 = resolveThrottleRedlineState(tc.input, a11yFor(0.5));
      const s100 = resolveThrottleRedlineState(tc.input, a11yFor(1.0));

      expect(sOff.turretLedColor, `${tc.label} flashEnabled=false`).toBe(tc.steadyHex);
      expect(sZero.turretLedColor, `${tc.label} flashIntensity=0`).toBe(tc.steadyHex);
      expect(s100.turretLedColor, `${tc.label} flashIntensity=1`).toBe(tc.flashHex);

      // 0%->1% raw jump must be < 0.01 (old binary jumps: +0.1675, +0.1406, +0.0867)
      const rawStep01 = Math.abs(hexLuminance(s01.turretLedColor) - hexLuminance(sZero.turretLedColor));
      expect(rawStep01, `${tc.label} turretLedColor 0%->1% |ΔL|`).toBeLessThan(0.01);
      expect(s50.turretLedColor, `${tc.label} 50% intermediate`).not.toBe(tc.steadyHex);
      expect(s50.turretLedColor, `${tc.label} 50% not snapped to 100%`).not.toBe(tc.flashHex);

      // Strict monotonicity across all 8 tiers over all 5 surfaces + WCAG >= 3.0:1 over bezel & turret
      for (const surf of AUDIT_SURFACES) {
        let prevFloat = -1;
        let prev8Bit = -1;
        for (const tier of FLASH_TIERS) {
          const st = resolveThrottleRedlineState(tc.input, a11yFor(tier));
          const lf = blendedFloatLuminance(st.turretLedColor, 1, surf.hex);
          const l8 = blended8BitLuminance(st.turretLedColor, 1, surf.hex);
          if (prevFloat >= 0) {
            expect(lf, `${tc.label} LED float on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
              prevFloat - 1e-12,
            );
            expect(l8, `${tc.label} LED 8-bit on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
              prev8Bit - 1e-12,
            );
          }
          prevFloat = lf;
          prev8Bit = l8;
        }
      }

      for (const tier of FLASH_TIERS) {
        const st = resolveThrottleRedlineState(tc.input, a11yFor(tier));
        expect(
          contrastRatio(hexLuminance(st.turretLedColor), hexLuminance(TURRET_LED_BEZEL_BG_HEX)),
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          contrastRatio(hexLuminance(st.turretLedColor), hexLuminance(TURRET_DARK_BG_HEX)),
        ).toBeGreaterThanOrEqual(3.0);
      }
    }
  });

  it('smoothly interpolates dangerBorderColor across danger and overheated without 0%->1% +0.0885 jump', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly input: ThrottleRedlineInput;
      readonly steadyHex: number;
      readonly flashHex: number;
      readonly steadyAlpha: number;
    }> = [
      {
        label: 'danger',
        input: makeInput({ heatRatio: 0.95, visualTimeMs: 428.57 }),
        steadyHex: 0xe66a2e,
        flashHex: 0xfb923c,
        steadyAlpha: 0.8,
      },
      {
        label: 'overheated',
        input: makeInput({ heatRatio: 0.95, overheated: true, visualTimeMs: 428.57 }),
        steadyHex: 0xe05d52,
        flashHex: 0xf87171,
        steadyAlpha: 0.84,
      },
    ];

    for (const tc of cases) {
      for (const visualTimeMs of [142.86, 428.57]) {
        const inp = { ...tc.input, visualTimeMs };
        const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
        const sZero = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 0 });
        const s01 = resolveThrottleRedlineState(inp, a11yFor(0.01));
        const s50 = resolveThrottleRedlineState(inp, a11yFor(0.5));
        const s100 = resolveThrottleRedlineState(inp, a11yFor(1.0));

        expect(sOff.dangerBorderColor).toBe(tc.steadyHex);
        expect(sZero.dangerBorderColor).toBe(tc.steadyHex);
        expect(s100.dangerBorderColor).toBe(tc.flashHex);

        // 0%->1% over all 5 audit surfaces < 0.01 (old binary jump over #11151d @ 0.80 was +0.0885 / +0.0892)
        for (const surf of AUDIT_SURFACES) {
          const dFloat = Math.abs(
            blendedFloatLuminance(s01.dangerBorderColor, s01.dangerBorderAlpha, surf.hex) -
              blendedFloatLuminance(sZero.dangerBorderColor, sZero.dangerBorderAlpha, surf.hex),
          );
          const d8Bit = Math.abs(
            blended8BitLuminance(s01.dangerBorderColor, s01.dangerBorderAlpha, surf.hex) -
              blended8BitLuminance(sZero.dangerBorderColor, sZero.dangerBorderAlpha, surf.hex),
          );
          expect(dFloat, `${tc.label} dangerBorder 0%->1% float on ${surf.label}`).toBeLessThan(0.01);
          expect(d8Bit, `${tc.label} dangerBorder 0%->1% 8-bit on ${surf.label}`).toBeLessThan(0.01);
        }
        expect(s50.dangerBorderColor).not.toBe(tc.steadyHex);
        expect(s50.dangerBorderColor).not.toBe(tc.flashHex);

        // Fixed-alpha color progression itself is strictly monotonic across all 8 tiers on all 5 surfaces
        for (const surf of AUDIT_SURFACES) {
          let prevColFloat = -1;
          let prevCol8Bit = -1;
          for (const tier of FLASH_TIERS) {
            const st = resolveThrottleRedlineState(inp, a11yFor(tier));
            const lf = blendedFloatLuminance(st.dangerBorderColor, tc.steadyAlpha, surf.hex);
            const l8 = blended8BitLuminance(st.dangerBorderColor, tc.steadyAlpha, surf.hex);
            if (prevColFloat >= 0) {
              expect(lf, `${tc.label} dangerBorderColor float on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prevColFloat - 1e-12,
              );
              expect(l8, `${tc.label} dangerBorderColor 8-bit on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prevCol8Bit - 1e-12,
              );
            }
            prevColFloat = lf;
            prevCol8Bit = l8;
          }
        }

        // Live (dangerBorderColor, dangerBorderAlpha) strictly monotonic over all dark surfaces + WCAG >= 3.0:1
        for (const surf of DARK_AUDIT_SURFACES) {
          let prevFloat = -1;
          let prev8Bit = -1;
          for (const tier of FLASH_TIERS) {
            const st = resolveThrottleRedlineState(inp, a11yFor(tier));
            const lf = blendedFloatLuminance(st.dangerBorderColor, st.dangerBorderAlpha, surf.hex);
            const l8 = blended8BitLuminance(st.dangerBorderColor, st.dangerBorderAlpha, surf.hex);
            if (prevFloat >= 0) {
              expect(lf, `${tc.label} live dangerBorder float on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prevFloat - 1e-12,
              );
              expect(l8, `${tc.label} live dangerBorder 8-bit on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prev8Bit - 1e-12,
              );
            }
            if (surf.hex === RECESSED_VENT_BG_HEX || surf.hex === TURRET_DARK_BG_HEX) {
              expect(contrastRatio(l8, hexLuminance(surf.hex))).toBeGreaterThanOrEqual(3.0);
            }
            prevFloat = lf;
            prev8Bit = l8;
          }
        }
      }
    }
  });

  it('smoothly interpolates barrelGlowColor across warm, redline, danger, and overheated with monotonic luminance & WCAG >= 3.0:1', () => {
    const zones: ReadonlyArray<{
      readonly label: string;
      readonly input: ThrottleRedlineInput;
      readonly steadyHex: number;
      readonly flashHex: number;
    }> = [
      {
        label: 'warm',
        input: makeInput({ heatRatio: 0.55 }),
        steadyHex: 0xd99226,
        flashHex: 0xf59e2f,
      },
      {
        label: 'redline',
        input: makeInput({ heatRatio: 0.8 }),
        steadyHex: 0xfc7c48,
        flashHex: 0xff7c48,
      },
      {
        label: 'danger',
        input: makeInput({ heatRatio: 0.95 }),
        steadyHex: 0xf58c3c,
        flashHex: 0xfb923c,
      },
      {
        label: 'overheated',
        input: makeInput({ heatRatio: 0.95, overheated: true }),
        steadyHex: 0xf27a7a,
        flashHex: 0xff8484,
      },
    ];

    for (const z of zones) {
      for (const visualTimeMs of [142.86, 428.57]) {
        const inp = { ...z.input, visualTimeMs };
        const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
        const sZero = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 0 });
        const s01 = resolveThrottleRedlineState(inp, a11yFor(0.01));
        const s50 = resolveThrottleRedlineState(inp, a11yFor(0.5));
        const s100 = resolveThrottleRedlineState(inp, a11yFor(1.0));

        expect(sOff.barrelGlowColor, `${z.label} steady`).toBe(z.steadyHex);
        expect(sZero.barrelGlowColor, `${z.label} zero`).toBe(z.steadyHex);
        expect(s100.barrelGlowColor, `${z.label} full`).toBe(z.flashHex);

        // 0%->1% |ΔL| < 0.01 across all 5 audit surfaces
        for (const surf of AUDIT_SURFACES) {
          const dFloat = Math.abs(
            blendedFloatLuminance(s01.barrelGlowColor, s01.barrelGlowAlpha, surf.hex) -
              blendedFloatLuminance(sZero.barrelGlowColor, sZero.barrelGlowAlpha, surf.hex),
          );
          const d8Bit = Math.abs(
            blended8BitLuminance(s01.barrelGlowColor, s01.barrelGlowAlpha, surf.hex) -
              blended8BitLuminance(sZero.barrelGlowColor, sZero.barrelGlowAlpha, surf.hex),
          );
          expect(dFloat, `${z.label} barrelGlow 0%->1% float on ${surf.label}`).toBeLessThan(0.01);
          expect(d8Bit, `${z.label} barrelGlow 0%->1% 8-bit on ${surf.label}`).toBeLessThan(0.01);
        }
        expect(s50.barrelGlowColor, `${z.label} 50% interpolated`).not.toBe(z.steadyHex);
        expect(s50.barrelGlowColor, `${z.label} 50% not snapped`).not.toBe(z.flashHex);

        // Strict float & 8-bit monotonicity across all 8 tiers on all dark surfaces + WCAG >= 3.0:1
        for (const surf of DARK_AUDIT_SURFACES) {
          let prevFloat = -1;
          let prev8Bit = -1;
          for (const tier of FLASH_TIERS) {
            const st = resolveThrottleRedlineState(inp, a11yFor(tier));
            const lf = blendedFloatLuminance(st.barrelGlowColor, st.barrelGlowAlpha, surf.hex);
            const l8 = blended8BitLuminance(st.barrelGlowColor, st.barrelGlowAlpha, surf.hex);
            if (prevFloat >= 0) {
              expect(lf, `${z.label} barrelGlow float on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prevFloat - 1e-12,
              );
              expect(l8, `${z.label} barrelGlow 8-bit on ${surf.label} @${tier}`).toBeGreaterThanOrEqual(
                prev8Bit - 1e-12,
              );
            }
            if (surf.hex === RECESSED_VENT_BG_HEX || surf.hex === TURRET_DARK_BG_HEX) {
              expect(contrastRatio(l8, hexLuminance(surf.hex))).toBeGreaterThanOrEqual(3.0);
            }
            prevFloat = lf;
            prev8Bit = l8;
          }
        }
      }
    }
  });

  it('eliminates 0%->1% steady alpha cliffs and 0%>100% inversions with constant steady baselines + monotonic flash increments', () => {
    const input = makeInput({
      heatRatio: 0.8,
      visualTimeMs: 142.86,
      switchFlashElapsedMs: 30,
      redlineEnterElapsedMs: 40,
    });

    const sOff = resolveThrottleRedlineState(input, { flashEnabled: false, flashIntensity: 1 });
    const sZero = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 0 });
    const s01 = resolveThrottleRedlineState(input, a11yFor(0.01));
    const s50 = resolveThrottleRedlineState(input, a11yFor(0.5));
    const s100 = resolveThrottleRedlineState(input, a11yFor(1.0));

    // Exact 0% steady endpoints preserved and held as steady baselines across 0%..100% (zero 0%->1% cliff & zero 0%>100% inversion)
    expect(sOff.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(sZero.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(s01.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(s50.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(s100.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);

    expect(sOff.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
    expect(sZero.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
    expect(s01.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
    expect(s50.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);
    expect(s100.switchSteadyRimAlpha).toBeCloseTo(0.85, 6);

    expect(sOff.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
    expect(sZero.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
    expect(s01.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
    expect(s50.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);
    expect(s100.redlineEnterSteadyRingAlpha).toBeCloseTo(0.78, 6);

    // Strict monotonic flash increments & combined Porter-Duff effective coverage 1 - (1 - steady)*(1 - flash) across all 8 tiers
    const combined = (aSteady: number, aFlash: number): number => 1 - (1 - aSteady) * (1 - aFlash);
    let prevRedlineGlow = -1;
    let prevSwitchFlash = -1;
    let prevEnterFlash = -1;
    let prevRedlineTotal = -1;
    let prevSwitchTotal = -1;
    let prevEnterTotal = -1;
    for (const tier of FLASH_TIERS) {
      const st = resolveThrottleRedlineState(input, a11yFor(tier));
      const redlineTotal = combined(st.redlineSteadyBorderAlpha, st.redlineGlowAlpha);
      const switchTotal = combined(st.switchSteadyRimAlpha, st.switchFlashAlpha);
      const enterTotal = combined(st.redlineEnterSteadyRingAlpha, st.redlineEnterFlashAlpha);

      expect(st.redlineGlowAlpha).toBeGreaterThanOrEqual(prevRedlineGlow - 1e-12);
      expect(st.switchFlashAlpha).toBeGreaterThanOrEqual(prevSwitchFlash - 1e-12);
      expect(st.redlineEnterFlashAlpha).toBeGreaterThanOrEqual(prevEnterFlash - 1e-12);
      expect(redlineTotal).toBeGreaterThanOrEqual(prevRedlineTotal - 1e-12);
      expect(switchTotal).toBeGreaterThanOrEqual(prevSwitchTotal - 1e-12);
      expect(enterTotal).toBeGreaterThanOrEqual(prevEnterTotal - 1e-12);

      prevRedlineGlow = st.redlineGlowAlpha;
      prevSwitchFlash = st.switchFlashAlpha;
      prevEnterFlash = st.redlineEnterFlashAlpha;
      prevRedlineTotal = redlineTotal;
      prevSwitchTotal = switchTotal;
      prevEnterTotal = enterTotal;
    }

    // 100% combined effective coverage strictly exceeds 0% steady baseline (zero 0% > 100% inversion)
    expect(combined(s100.redlineSteadyBorderAlpha, s100.redlineGlowAlpha)).toBeGreaterThan(
      combined(sZero.redlineSteadyBorderAlpha, sZero.redlineGlowAlpha),
    );
    expect(combined(s100.switchSteadyRimAlpha, s100.switchFlashAlpha)).toBeGreaterThan(
      combined(sZero.switchSteadyRimAlpha, sZero.switchFlashAlpha),
    );
    expect(combined(s100.redlineEnterSteadyRingAlpha, s100.redlineEnterFlashAlpha)).toBeGreaterThan(
      combined(sZero.redlineEnterSteadyRingAlpha, sZero.redlineEnterFlashAlpha),
    );

    // Outside active windows, steady alphas stay strictly 0 across all tiers
    const inactiveInput = makeInput({
      heatRatio: 0.3,
      switchFlashElapsedMs: THROTTLE_SWITCH_FLASH_MS,
      redlineEnterElapsedMs: REDLINE_ENTER_FLASH_MS,
    });
    for (const tier of FLASH_TIERS) {
      const st = resolveThrottleRedlineState(inactiveInput, a11yFor(tier));
      expect(st.redlineSteadyBorderAlpha).toBe(0);
      expect(st.switchSteadyRimAlpha).toBe(0);
      expect(st.redlineEnterSteadyRingAlpha).toBe(0);
    }
  });

  it('keeps 0%->1% max |ΔL| < 0.015 across every flash-sensitive channel & 5 surfaces, preserves shakeEnabled=false, and stays zero-GC', () => {
    const scratch0 = createThrottleRedlineScratch();
    const scratch1 = createThrottleRedlineScratch();

    const probeInputs: ReadonlyArray<{
      readonly label: string;
      readonly input: ThrottleRedlineInput;
    }> = [
      {
        label: 'warm',
        input: makeInput({
          heatRatio: 0.55,
          visualTimeMs: 142.86,
          switchFlashElapsedMs: 0,
        }),
      },
      {
        label: 'redline',
        input: makeInput({
          heatRatio: 0.8,
          visualTimeMs: 142.86,
          switchFlashElapsedMs: 0,
          redlineEnterElapsedMs: 0,
        }),
      },
      {
        label: 'danger',
        input: makeInput({
          heatRatio: 0.96,
          visualTimeMs: 98.04,
          switchFlashElapsedMs: 0,
        }),
      },
      {
        label: 'overheated',
        input: makeInput({
          heatRatio: 1.0,
          overheated: true,
          visualTimeMs: 142.86,
        }),
      },
    ];

    for (const probe of probeInputs) {
      const sOff = resolveThrottleRedlineState(
        probe.input,
        { flashEnabled: false, flashIntensity: 1 },
      );
      const s0 = resolveThrottleRedlineState(
        probe.input,
        { flashEnabled: true, flashIntensity: 0 },
        scratch0,
      );
      const s1 = resolveThrottleRedlineState(probe.input, a11yFor(0.01), scratch1);

      // Zero-GC scratch identity & exact equivalence between flashEnabled=false and flashIntensity=0
      expect(s0).toBe(scratch0);
      expect(s1).toBe(scratch1);
      expect(s0).toEqual(sOff);

      const channels: ReadonlyArray<{
        readonly name: string;
        readonly c0: number;
        readonly a0: number;
        readonly c1: number;
        readonly a1: number;
      }> = [
        {
          name: 'redlineBracket',
          c0: s0.redlineBracketColor,
          a0: s0.redlineBracketAlpha,
          c1: s1.redlineBracketColor,
          a1: s1.redlineBracketAlpha,
        },
        {
          name: 'redlineGlow',
          c0: s0.redlineBracketColor,
          a0: s0.redlineGlowAlpha,
          c1: s1.redlineBracketColor,
          a1: s1.redlineGlowAlpha,
        },
        {
          name: 'redlineSteadyBorder',
          c0: s0.redlineBracketColor,
          a0: s0.redlineSteadyBorderAlpha,
          c1: s1.redlineBracketColor,
          a1: s1.redlineSteadyBorderAlpha,
        },
        {
          name: 'overdriveShimmer',
          c0: s0.turretTierColor,
          a0: s0.overdriveShimmerAlpha,
          c1: s1.turretTierColor,
          a1: s1.overdriveShimmerAlpha,
        },
        {
          name: 'switchFlash',
          c0: s0.turretTierColor,
          a0: s0.switchFlashAlpha,
          c1: s1.turretTierColor,
          a1: s1.switchFlashAlpha,
        },
        {
          name: 'switchSteadyRim',
          c0: s0.turretTierColor,
          a0: s0.switchSteadyRimAlpha,
          c1: s1.turretTierColor,
          a1: s1.switchSteadyRimAlpha,
        },
        {
          name: 'redlineEnterFlash',
          c0: 0xfde047,
          a0: s0.redlineEnterFlashAlpha,
          c1: 0xfde047,
          a1: s1.redlineEnterFlashAlpha,
        },
        {
          name: 'redlineEnterSteadyRing',
          c0: 0xd99226,
          a0: s0.redlineEnterSteadyRingAlpha,
          c1: 0xd99226,
          a1: s1.redlineEnterSteadyRingAlpha,
        },
        {
          name: 'barrelHotAura',
          c0: s0.barrelGlowColor,
          a0: s0.barrelHotAuraAlpha,
          c1: s1.barrelGlowColor,
          a1: s1.barrelHotAuraAlpha,
        },
        {
          name: 'barrelGlow',
          c0: s0.barrelGlowColor,
          a0: s0.barrelGlowAlpha,
          c1: s1.barrelGlowColor,
          a1: s1.barrelGlowAlpha,
        },
        {
          name: 'dangerUrgentPulse',
          c0: 0xf87171,
          a0: s0.dangerUrgentPulseAlpha,
          c1: 0xf87171,
          a1: s1.dangerUrgentPulseAlpha,
        },
        {
          name: 'dangerBorder',
          c0: s0.dangerBorderColor,
          a0: s0.dangerBorderAlpha,
          c1: s1.dangerBorderColor,
          a1: s1.dangerBorderAlpha,
        },
        {
          name: 'turretLed',
          c0: s0.turretLedColor,
          a0: 1,
          c1: s1.turretLedColor,
          a1: 1,
        },
      ];

      for (const ch of channels) {
        for (const surf of AUDIT_SURFACES) {
          const dFloat = Math.abs(
            blendedFloatLuminance(ch.c1, ch.a1, surf.hex) -
              blendedFloatLuminance(ch.c0, ch.a0, surf.hex),
          );
          const d8Bit = Math.abs(
            blended8BitLuminance(ch.c1, ch.a1, surf.hex) -
              blended8BitLuminance(ch.c0, ch.a0, surf.hex),
          );
          expect(
            dFloat,
            `${probe.label}.${ch.name} 0%->1% float |ΔL| over ${surf.label}`,
          ).toBeLessThan(0.015);
          expect(
            d8Bit,
            `${probe.label}.${ch.name} 0%->1% 8-bit |ΔL| over ${surf.label}`,
          ).toBeLessThan(0.015);
        }
      }
    }

    // shakeEnabled = false (and reduced-motion shakeIntensity = 0) stays 100% invariant across all flash tiers
    for (const tier of FLASH_TIERS) {
      const noShake = resolveThrottleRedlineState(
        makeInput({ heatRatio: 0.98, visualTimeMs: 317, shakeEnabled: false, shakeIntensity: 1 }),
        a11yFor(tier),
      );
      const zeroShake = resolveThrottleRedlineState(
        makeInput({ heatRatio: 0.98, visualTimeMs: 317, shakeEnabled: true, shakeIntensity: 0 }),
        a11yFor(tier),
      );
      expect(noShake.turretJitterX).toBe(0);
      expect(noShake.turretJitterY).toBe(0);
      expect(zeroShake.turretJitterX).toBe(0);
      expect(zeroShake.turretJitterY).toBe(0);
    }

    // Out-of-bounds flashIntensity clamping matches exact steady/flash endpoints
    const neg = resolveThrottleRedlineState(
      makeInput({ heatRatio: 0.8 }),
      { flashEnabled: true, flashIntensity: -0.5 },
    );
    const over = resolveThrottleRedlineState(
      makeInput({ heatRatio: 0.8 }),
      { flashEnabled: true, flashIntensity: 1.5 },
    );
    const nan = resolveThrottleRedlineState(
      makeInput({ heatRatio: 0.8 }),
      { flashEnabled: true, flashIntensity: Number.NaN },
    );
    expect(neg.redlineBracketColor).toBe(0xd99226);
    expect(neg.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(neg.redlineGlowAlpha).toBe(0);
    expect(over.redlineBracketColor).toBe(0xfbbf24);
    expect(over.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(over.redlineGlowAlpha).toBeGreaterThan(0);
    expect(nan.redlineBracketColor).toBe(0xfbbf24);
    expect(nan.redlineSteadyBorderAlpha).toBeCloseTo(0.88, 6);
    expect(nan.redlineGlowAlpha).toBeCloseTo(over.redlineGlowAlpha, 6);
  });
});
