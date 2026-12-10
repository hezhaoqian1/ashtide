import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
} from '../src/game/onboardingFlow.ts';
import {
  ONBOARDING_ROAD_GUIDE_Y,
  ONBOARDING_TOUCH_COLORS,
  drawOnboardingCue,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  REDLINE_ENTER_FLASH_MS,
  REDLINE_PULSE_HZ,
  THROTTLE_SWITCH_FLASH_MS,
  createThrottleRedlineScratch,
  resolveThrottleRedlineState,
  type GraphicsLike,
  type ThrottleRedlineInput,
} from '../src/render/index.ts';
import { ROAD_LEFT, ROAD_RIGHT, TURRET_X, WORLD_HEIGHT, WORLD_WIDTH } from '../src/sim/constants.ts';

type RgbTuple = readonly [number, number, number];

const DARK_BACKING_HEX = 0x0d1015;
const MIN_WCAG_UI_CR = 3.05;

function unpackHex(hex: number): RgbTuple {
  return [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff];
}

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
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

function porterDuffCoverage(aSteady: number, aFlash: number): number {
  const s = Math.max(0, Math.min(1, aSteady));
  const f = Math.max(0, Math.min(1, aFlash));
  return 1 - (1 - s) * (1 - f);
}

function makeRedlineInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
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

interface RecordedRect {
  readonly order: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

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

class OnboardingAuditRecorder implements GraphicsLike {
  readonly rects: RecordedRect[] = [];
  readonly tris: RecordedTri[] = [];
  strokePathCalls = 0;
  forbiddenCalls = 0;
  private fillColor = 0;
  private fillAlpha = 1;
  private order = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  fillRect(x: number, y: number, w: number, h: number): this {
    this.rects.push({
      order: this.order++,
      x,
      y,
      w,
      h,
      color: this.fillColor,
      alpha: this.fillAlpha,
    });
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
    this.tris.push({
      order: this.order++,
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
    this.forbiddenCalls += 1;
    return this;
  }

  moveTo(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  lineTo(): this {
    this.forbiddenCalls += 1;
    return this;
  }

  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls += 1;
    return this;
  }
}

describe('[R84-F7 · P1] throttleRedline steady baseline + flash increment strict 0%..100% monotonicity', () => {
  const HUD_DARK_SURFACES = [
    { label: '#0d1015', hex: 0x0d1015 },
    { label: '#13161d', hex: 0x13161d },
    { label: '#141820', hex: 0x141820 },
    { label: '#181c23', hex: 0x181c23 },
    { label: '#1f242d', hex: 0x1f242d },
    { label: '#25282f', hex: 0x25282f },
  ] as const;

  it('keeps throttle switch effective coverage & composited luminance strictly monotonic across 0%..100% for the entire 180ms window', () => {
    const scratch = createThrottleRedlineScratch();
    const elapsedSamples = [0, 30, 45, 90, 150, THROTTLE_SWITCH_FLASH_MS - 0.5] as const;

    for (const tier of [0, 1, 2, 3] as const) {
      for (const elapsedMs of elapsedSamples) {
        const inp = makeRedlineInput({
          heatRatio: 0.35,
          throttleTier: tier,
          switchFlashElapsedMs: elapsedMs,
        });
        const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
        const s0 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 0 });
        expect(sOff).toEqual(s0);

        let prevTotal = -1;
        const prevFloatLum = HUD_DARK_SURFACES.map(() => -1);

        for (let step = 0; step <= 100; step += 1) {
          const st = resolveThrottleRedlineState(
            inp,
            { flashEnabled: step > 0, flashIntensity: step / 100 },
            scratch,
          );
          expect(st).toBe(scratch);

          const aTotal = porterDuffCoverage(st.switchSteadyRimAlpha, st.switchFlashAlpha);
          expect(aTotal, `switch tier=${tier} t=${elapsedMs} @${step}% anti-glare cap`).toBeLessThanOrEqual(0.95);

          if (prevTotal >= 0) {
            expect(
              aTotal,
              `switch tier=${tier} t=${elapsedMs} coverage monotonic ${step - 1}%->${step}%`,
            ).toBeGreaterThanOrEqual(prevTotal - 1e-12);
          }
          if (step === 1) {
            expect(
              Math.abs(aTotal - prevTotal),
              `switch tier=${tier} t=${elapsedMs} 0%->1% smooth`,
            ).toBeLessThan(0.01);
          }
          prevTotal = aTotal;

          const tierRgb = unpackHex(st.turretTierColor);
          for (let sIdx = 0; sIdx < HUD_DARK_SURFACES.length; sIdx += 1) {
            const surf = HUD_DARK_SURFACES[sIdx]!;
            const bgRgb = unpackHex(surf.hex);
            const compF = blendFloat(
              tierRgb,
              st.switchFlashAlpha,
              blendFloat(tierRgb, st.switchSteadyRimAlpha, bgRgb),
            );
            const lF = rgbLum(compF);
            if (step === 0) {
              const cr0 = contrastRatio(lF, rgbLum(bgRgb));
              expect(
                cr0,
                `switch 0% tier=${tier} t=${elapsedMs} WCAG over ${surf.label}`,
              ).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);
            }
            if (prevFloatLum[sIdx]! >= 0) {
              expect(
                lF,
                `switch tier=${tier} t=${elapsedMs} float lum monotonic ${step - 1}%->${step}% over ${surf.label}`,
              ).toBeGreaterThanOrEqual(prevFloatLum[sIdx]! - 1e-12);
            }
            prevFloatLum[sIdx] = lF;
          }
        }

        const a0 = porterDuffCoverage(s0.switchSteadyRimAlpha, s0.switchFlashAlpha);
        const s100 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 1 });
        const a100 = porterDuffCoverage(s100.switchSteadyRimAlpha, s100.switchFlashAlpha);
        expect(a100, `switch tier=${tier} t=${elapsedMs} 100% > 0%`).toBeGreaterThan(a0);
      }
    }
  });

  it('keeps redline-entry ring effective coverage & composited luminance strictly monotonic across 0%..100% for the entire 280ms window', () => {
    const scratch = createThrottleRedlineScratch();
    const elapsedSamples = [0, 14, 40, 140, 240, 265, REDLINE_ENTER_FLASH_MS - 0.5] as const;
    const enterSurfaces = [
      ...HUD_DARK_SURFACES,
      { label: '#2f343e', hex: 0x2f343e },
    ] as const;
    const steadyRgb = unpackHex(0xd99226);
    const flashRgb = unpackHex(0xfde047);

    for (const elapsedMs of elapsedSamples) {
      const inp = makeRedlineInput({
        heatRatio: 0.78,
        redlineEnterElapsedMs: elapsedMs,
      });
      const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
      const s0 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 0 });
      expect(sOff).toEqual(s0);
      // Preserves AshtideScene tail steady ring visibility (e.g. elapsed=265ms)
      expect(s0.redlineEnterSteadyRingAlpha).toBeGreaterThan(0.01);

      let prevTotal = -1;
      const prevFloatLum = enterSurfaces.map(() => -1);
      const prev8BitLum = enterSurfaces.map(() => -1);

      for (let step = 0; step <= 100; step += 1) {
        const st = resolveThrottleRedlineState(
          inp,
          { flashEnabled: step > 0, flashIntensity: step / 100 },
          scratch,
        );
        const aTotal = porterDuffCoverage(
          st.redlineEnterSteadyRingAlpha,
          st.redlineEnterFlashAlpha,
        );
        expect(aTotal, `redlineEnter t=${elapsedMs} @${step}% anti-glare cap`).toBeLessThanOrEqual(0.97);

        if (prevTotal >= 0) {
          expect(
            aTotal,
            `redlineEnter t=${elapsedMs} coverage monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevTotal - 1e-12);
        }
        if (step === 1) {
          expect(Math.abs(aTotal - prevTotal), `redlineEnter t=${elapsedMs} 0%->1% smooth`).toBeLessThan(0.01);
        }
        prevTotal = aTotal;

        for (let sIdx = 0; sIdx < enterSurfaces.length; sIdx += 1) {
          const surf = enterSurfaces[sIdx]!;
          const bgRgb = unpackHex(surf.hex);
          const compF = blendFloat(
            flashRgb,
            st.redlineEnterFlashAlpha,
            blendFloat(steadyRgb, st.redlineEnterSteadyRingAlpha, bgRgb),
          );
          const comp8 = blend8Bit(
            flashRgb,
            st.redlineEnterFlashAlpha,
            blend8Bit(steadyRgb, st.redlineEnterSteadyRingAlpha, bgRgb),
          );
          const lF = rgbLum(compF);
          const l8 = rgbLum(comp8);

          if (step === 0) {
            expect(
              contrastRatio(lF, rgbLum(bgRgb)),
              `redlineEnter 0% t=${elapsedMs} float WCAG over ${surf.label}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);
            expect(
              contrastRatio(l8, rgbLum(bgRgb)),
              `redlineEnter 0% t=${elapsedMs} 8-bit WCAG over ${surf.label}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);
          }
          if (prevFloatLum[sIdx]! >= 0) {
            expect(
              lF,
              `redlineEnter t=${elapsedMs} float lum monotonic ${step - 1}%->${step}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevFloatLum[sIdx]! - 1e-12);
            expect(
              l8,
              `redlineEnter t=${elapsedMs} 8-bit lum monotonic ${step - 1}%->${step}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prev8BitLum[sIdx]! - 1e-12);
          }
          prevFloatLum[sIdx] = lF;
          prev8BitLum[sIdx] = l8;
        }
      }

      const a0 = porterDuffCoverage(s0.redlineEnterSteadyRingAlpha, s0.redlineEnterFlashAlpha);
      const s100 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 1 });
      const a100 = porterDuffCoverage(
        s100.redlineEnterSteadyRingAlpha,
        s100.redlineEnterFlashAlpha,
      );
      expect(a100, `redlineEnter t=${elapsedMs} 100% > 0%`).toBeGreaterThan(a0);
    }
  });

  it('keeps ongoing redline steady border + pulsing glow effective coverage & composited luminance strictly monotonic across 0%..100% at every pulse phase', () => {
    const scratch = createThrottleRedlineScratch();
    const periodMs = 1000 / REDLINE_PULSE_HZ;
    const pulsePhases = [
      { label: 'trough (pulse=0)', visualTimeMs: periodMs * 0.75 },
      { label: 'mid (pulse=0.5)', visualTimeMs: 0 },
      { label: 'peak (pulse=1)', visualTimeMs: periodMs * 0.25 },
    ] as const;
    const redlineSurfaces = [
      ...HUD_DARK_SURFACES,
      { label: '#2f343e', hex: 0x2f343e },
    ] as const;

    for (const phase of pulsePhases) {
      const inp = makeRedlineInput({
        heatRatio: 0.8,
        visualTimeMs: phase.visualTimeMs,
      });
      const sOff = resolveThrottleRedlineState(inp, { flashEnabled: false, flashIntensity: 1 });
      const s0 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 0 });
      expect(sOff).toEqual(s0);
      expect(s0.redlineGlowAlpha).toBe(0);

      let prevTotal = -1;
      const prevFloatLum = redlineSurfaces.map(() => -1);

      for (let step = 0; step <= 100; step += 1) {
        const st = resolveThrottleRedlineState(
          inp,
          { flashEnabled: step > 0, flashIntensity: step / 100 },
          scratch,
        );
        const aTotal = porterDuffCoverage(st.redlineSteadyBorderAlpha, st.redlineGlowAlpha);
        expect(st.redlineGlowAlpha).toBeLessThanOrEqual(0.52);
        expect(aTotal, `redline ${phase.label} @${step}% anti-glare cap`).toBeLessThanOrEqual(0.95);

        if (prevTotal >= 0) {
          expect(
            aTotal,
            `redline ${phase.label} coverage monotonic ${step - 1}%->${step}%`,
          ).toBeGreaterThanOrEqual(prevTotal - 1e-12);
        }
        if (step === 1) {
          expect(
            Math.abs(aTotal - prevTotal),
            `redline ${phase.label} 0%->1% smooth`,
          ).toBeLessThan(0.01);
        }
        prevTotal = aTotal;

        const fgRgb = unpackHex(st.redlineBracketColor);
        for (let sIdx = 0; sIdx < redlineSurfaces.length; sIdx += 1) {
          const surf = redlineSurfaces[sIdx]!;
          const bgRgb = unpackHex(surf.hex);
          const compF = blendFloat(
            fgRgb,
            st.redlineGlowAlpha,
            blendFloat(fgRgb, st.redlineSteadyBorderAlpha, bgRgb),
          );
          const lF = rgbLum(compF);
          if (step === 0) {
            expect(
              contrastRatio(lF, rgbLum(bgRgb)),
              `redline 0% ${phase.label} WCAG over ${surf.label}`,
            ).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);
          }
          if (prevFloatLum[sIdx]! >= 0) {
            expect(
              lF,
              `redline ${phase.label} float lum monotonic ${step - 1}%->${step}% over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevFloatLum[sIdx]! - 1e-12);
          }
          prevFloatLum[sIdx] = lF;
        }
      }

      const a0 = porterDuffCoverage(s0.redlineSteadyBorderAlpha, s0.redlineGlowAlpha);
      const s100 = resolveThrottleRedlineState(inp, { flashEnabled: true, flashIntensity: 1 });
      const a100 = porterDuffCoverage(s100.redlineSteadyBorderAlpha, s100.redlineGlowAlpha);
      expect(a100, `redline ${phase.label} 100% > 0%`).toBeGreaterThan(a0);
    }
  });
});

describe('[R84-F8 · P2] resolveThrottleRedlineState optional reducedMotion accessibility support', () => {
  it('freezes danger turret jitter to (0, 0) and freezes all redline/danger/overdrive/overheat pulses with zero oscillation & zero GC when reducedMotion === true', () => {
    const scratch = createThrottleRedlineScratch();
    const timestamps = [0, 33, 71, 142.86, 210, 285.71, 377, 428.57, 613, 888, 1234] as const;

    // 1. Sanity check: omitting reducedMotion (and reducedMotion: false) still produces jitter & pulsation
    let maxNormalJitter = 0;
    const normalDangerPulses: number[] = [];
    const normalRedlineGlows: number[] = [];
    for (const t of timestamps) {
      const sOmitted = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.96, visualTimeMs: t, shakeEnabled: true, shakeIntensity: 1 }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      const sFalse = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.96, visualTimeMs: t, shakeEnabled: true, shakeIntensity: 1 }),
        { flashEnabled: true, flashIntensity: 1, reducedMotion: false },
      );
      expect(sOmitted).toEqual(sFalse);
      maxNormalJitter = Math.max(maxNormalJitter, Math.hypot(sOmitted.turretJitterX, sOmitted.turretJitterY));
      normalDangerPulses.push(sOmitted.dangerUrgentPulseAlpha);

      const sRedline = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.8, throttleTier: 3, visualTimeMs: t }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      normalRedlineGlows.push(sRedline.redlineGlowAlpha);
    }
    expect(maxNormalJitter).toBeGreaterThan(0.5);
    expect(Math.max(...normalDangerPulses) - Math.min(...normalDangerPulses)).toBeGreaterThan(0.05);
    expect(Math.max(...normalRedlineGlows) - Math.min(...normalRedlineGlows)).toBeGreaterThan(0.1);

    // 2. Under reducedMotion: true, every zone freezes temporal oscillation bit-for-bit and zeroes turret jitter
    const zones: ReadonlyArray<{
      readonly label: string;
      readonly overrides: Partial<ThrottleRedlineInput>;
    }> = [
      { label: 'redline+overdrive', overrides: { heatRatio: 0.8, throttleTier: 3, overheated: false } },
      { label: 'danger', overrides: { heatRatio: 0.96, throttleTier: 3, overheated: false, shakeEnabled: true, shakeIntensity: 1 } },
      { label: 'overheated', overrides: { heatRatio: 1.0, throttleTier: 3, overheated: true } },
    ];

    for (const z of zones) {
      const baseline = {
        ...resolveThrottleRedlineState(
          makeRedlineInput({ ...z.overrides, visualTimeMs: timestamps[0]! }),
          { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
          scratch,
        ),
      };

      for (const t of timestamps) {
        const st = resolveThrottleRedlineState(
          makeRedlineInput({ ...z.overrides, visualTimeMs: t }),
          { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
          scratch,
        );
        expect(st).toBe(scratch);
        expect(st.turretJitterX, `${z.label} t=${t} turretJitterX`).toBe(0);
        expect(st.turretJitterY, `${z.label} t=${t} turretJitterY`).toBe(0);
        // Zero sine pulsation across every pulsing alpha channel
        expect(st, `${z.label} t=${t} time-invariant under reducedMotion`).toEqual(baseline);
      }

      // Flash monotonicity 0% <= 50% <= 100% remains strictly preserved under reducedMotion: true
      const rm0 = resolveThrottleRedlineState(
        makeRedlineInput({ ...z.overrides, visualTimeMs: 285.71 }),
        { flashEnabled: true, flashIntensity: 0, reducedMotion: true },
      );
      const rm50 = resolveThrottleRedlineState(
        makeRedlineInput({ ...z.overrides, visualTimeMs: 285.71 }),
        { flashEnabled: true, flashIntensity: 0.5, reducedMotion: true },
      );
      const rm100 = resolveThrottleRedlineState(
        makeRedlineInput({ ...z.overrides, visualTimeMs: 285.71 }),
        { flashEnabled: true, flashIntensity: 1.0, reducedMotion: true },
      );
      expect(rm0.redlineGlowAlpha).toBeLessThanOrEqual(rm50.redlineGlowAlpha);
      expect(rm50.redlineGlowAlpha).toBeLessThanOrEqual(rm100.redlineGlowAlpha);
      expect(rm0.dangerUrgentPulseAlpha).toBeLessThanOrEqual(rm50.dangerUrgentPulseAlpha);
      expect(rm50.dangerUrgentPulseAlpha).toBeLessThanOrEqual(rm100.dangerUrgentPulseAlpha);
      expect(rm0.barrelHotAuraAlpha).toBeLessThanOrEqual(rm50.barrelHotAuraAlpha);
      expect(rm50.barrelHotAuraAlpha).toBeLessThanOrEqual(rm100.barrelHotAuraAlpha);
      expect(rm0.barrelGlowAlpha).toBeLessThanOrEqual(rm50.barrelGlowAlpha);
      expect(rm50.barrelGlowAlpha).toBeLessThanOrEqual(rm100.barrelGlowAlpha);
      expect(rm0.dangerBorderAlpha).toBeLessThanOrEqual(rm50.dangerBorderAlpha);
      expect(rm50.dangerBorderAlpha).toBeLessThanOrEqual(rm100.dangerBorderAlpha);
    }
  });
});

describe('[R84-F9 · P2] onboardingTouchRenderer Step 1 road_aim horizontal track +2px dark backing (0x0d1015 @ 0.84)', () => {
  const ROAD_MARKING_SURFACES = [
    { label: '#4e5460 bright lane marking', hex: 0x4e5460 },
    { label: '#6c6658 sunlit road marking', hex: 0x6c6658 },
    { label: '#bc8025 defense hazard stripe', hex: 0xbc8025 },
    { label: '#25282f asphalt', hex: 0x25282f },
  ] as const;

  it('paints 3 concentric +2px 0x0d1015 @ 0.84 dark backing rects strictly before aimTrack foreground, lifting #4e5460 CR from 2.71:1 to >= 4.15:1 (>> 3.05:1) across all 4 surfaces with zero strokePath', () => {
    // 0. Sanity-check unbacked audit baseline: 0xcbd5e1 @ 0.55 directly over #4e5460 fails WCAG (< 3.0:1, ~2.71:1)
    const unbackedOver4e = blendFloat(
      unpackHex(ONBOARDING_TOUCH_COLORS.aimTrack),
      0.55,
      unpackHex(0x4e5460),
    );
    const unbackedCR = contrastRatio(rgbLum(unbackedOver4e), rgbLum(unpackHex(0x4e5460)));
    expect(unbackedCR).toBeGreaterThan(2.65);
    expect(unbackedCR).toBeLessThan(2.8);

    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const trackLeft = TURRET_X - 80;
    const trackW = 160;
    const cy = ONBOARDING_ROAD_GUIDE_Y;

    const flashCases = [
      { label: 'flash-OFF', flashEnabled: false, flashIntensity: 1 },
      { label: '0%', flashEnabled: true, flashIntensity: 0 },
      { label: '25%', flashEnabled: true, flashIntensity: 0.25 },
      { label: '50%', flashEnabled: true, flashIntensity: 0.5 },
      { label: '75%', flashEnabled: true, flashIntensity: 0.75 },
      { label: '100%', flashEnabled: true, flashIntensity: 1 },
    ] as const;

    const prevLumBySurface = ROAD_MARKING_SURFACES.map(() => -1);

    for (const fc of flashCases) {
      const view = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 250,
        flashEnabled: fc.flashEnabled,
        flashIntensity: fc.flashIntensity,
      });
      const rec = new OnboardingAuditRecorder();
      drawOnboardingCue(rec, {
        view,
        bossBarActive: false,
        flashEnabled: fc.flashEnabled,
        flashIntensity: fc.flashIntensity,
        deferBanner: true,
        showRoadHint: false,
      });

      expect(rec.strokePathCalls, `${fc.label}: zero strokePath`).toBe(0);
      expect(rec.forbiddenCalls, `${fc.label}: zero forbidden calls`).toBe(0);

      // Viewport & finite-number safety
      for (const r of rec.rects) {
        expect(Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h)).toBe(true);
        expect(r.x).toBeGreaterThanOrEqual(ROAD_LEFT);
        expect(r.x + r.w).toBeLessThanOrEqual(ROAD_RIGHT);
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(WORLD_WIDTH);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.y + r.h).toBeLessThanOrEqual(WORLD_HEIGHT);
      }

      const backingRects = rec.rects.filter((r) => r.color === DARK_BACKING_HEX);
      const trackFgRects = rec.rects.filter((r) => r.color === ONBOARDING_TOUCH_COLORS.aimTrack);
      const chevronPipRects = rec.rects.filter(
        (r) => r.color !== DARK_BACKING_HEX && r.color !== ONBOARDING_TOUCH_COLORS.aimTrack,
      );
      const backingTris = rec.tris.filter((t) => t.color === DARK_BACKING_HEX);
      const fgTris = rec.tris.filter((t) => t.color !== DARK_BACKING_HEX);

      // Exact 4 dark backing rects (3 rail/end-caps + 1 center pip) + 3 aimTrack foreground rects + 1 center pip + 4 tris (2 dark backing + 2 fg chevrons)
      expect(backingRects, `${fc.label}: 4 dark backing rects for rail, 2 end caps & center pip`).toHaveLength(4);
      expect(trackFgRects, `${fc.label}: 3 aimTrack fg rects`).toHaveLength(3);
      expect(chevronPipRects, `${fc.label}: 1 center pip rect`).toHaveLength(1);
      expect(backingTris, `${fc.label}: 2 dark backing chevron tris`).toHaveLength(2);
      expect(fgTris, `${fc.label}: 2 fg chevron tris`).toHaveLength(2);

      // Exact 2-pass painter's order: ALL Pass-0 dark backing rects & tris strictly BEFORE ALL foreground rects & chevrons
      const maxBackOrder = Math.max(
        ...backingRects.map((r) => r.order),
        ...backingTris.map((t) => t.order),
      );
      const minFgOrder = Math.min(
        ...trackFgRects.map((r) => r.order),
        ...chevronPipRects.map((r) => r.order),
        ...fgTris.map((t) => t.order),
      );
      expect(maxBackOrder, `${fc.label}: backing before fg`).toBeLessThan(minFgOrder);

      // Exact +2px (+1px per side) concentric geometry & 0x0d1015 @ 0.84 alpha
      const expectedPairs = [
        {
          bk: { x: trackLeft - 1, y: cy - 2, w: trackW + 2, h: 4 },
          fg: { x: trackLeft, y: cy - 1, w: trackW, h: 2 },
        },
        {
          bk: { x: trackLeft - 1, y: cy - 5, w: 4, h: 10 },
          fg: { x: trackLeft, y: cy - 4, w: 2, h: 8 },
        },
        {
          bk: { x: trackLeft + trackW - 3, y: cy - 5, w: 4, h: 10 },
          fg: { x: trackLeft + trackW - 2, y: cy - 4, w: 2, h: 8 },
        },
      ] as const;

      for (let i = 0; i < 3; i += 1) {
        const bk = backingRects[i]!;
        const fg = trackFgRects[i]!;
        expect(bk.alpha).toBeCloseTo(0.84, 6);
        expect(bk.x).toBe(expectedPairs[i]!.bk.x);
        expect(bk.y).toBe(expectedPairs[i]!.bk.y);
        expect(bk.w).toBe(expectedPairs[i]!.bk.w);
        expect(bk.h).toBe(expectedPairs[i]!.bk.h);
        expect(fg.x).toBe(expectedPairs[i]!.fg.x);
        expect(fg.y).toBe(expectedPairs[i]!.fg.y);
        expect(fg.w).toBe(expectedPairs[i]!.fg.w);
        expect(fg.h).toBe(expectedPairs[i]!.fg.h);
      }

      // Composite WCAG contrast (float & 8-bit) over all 4 road surfaces + strict Flash monotonicity
      const backRgb = unpackHex(DARK_BACKING_HEX);
      const trackRgb = unpackHex(ONBOARDING_TOUCH_COLORS.aimTrack);
      const backAlpha = backingRects[0]!.alpha;
      const trackAlpha = trackFgRects[0]!.alpha;

      for (let sIdx = 0; sIdx < ROAD_MARKING_SURFACES.length; sIdx += 1) {
        const surf = ROAD_MARKING_SURFACES[sIdx]!;
        const bgRgb = unpackHex(surf.hex);

        const bkCompF = blendFloat(backRgb, backAlpha, bgRgb);
        const bkComp8 = blend8Bit(backRgb, backAlpha, bgRgb);
        const fgCompF = blendFloat(trackRgb, trackAlpha, bkCompF);
        const fgComp8 = blend8Bit(trackRgb, trackAlpha, bkComp8);

        const crF = contrastRatio(rgbLum(fgCompF), rgbLum(bkCompF));
        const cr8 = contrastRatio(rgbLum(fgComp8), rgbLum(bkComp8));

        expect(crF, `${fc.label} float CR over ${surf.label}`).toBeGreaterThanOrEqual(4.15);
        expect(cr8, `${fc.label} 8-bit CR over ${surf.label}`).toBeGreaterThanOrEqual(4.15);
        expect(crF, `${fc.label} float CR >> 3.05 over ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);
        expect(cr8, `${fc.label} 8-bit CR >> 3.05 over ${surf.label}`).toBeGreaterThanOrEqual(MIN_WCAG_UI_CR);

        if (fc.flashEnabled) {
          const lumF = rgbLum(fgCompF);
          if (prevLumBySurface[sIdx]! >= 0) {
            expect(
              lumF,
              `aimTrack backed float lum monotonic @${fc.label} over ${surf.label}`,
            ).toBeGreaterThanOrEqual(prevLumBySurface[sIdx]! - 1e-12);
          }
          prevLumBySurface[sIdx] = lumF;
        }
      }
    }
  });
});
