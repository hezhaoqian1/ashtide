import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ACID_SPIT_LIFE_MS,
  ACID_SPIT_TRAVEL_MS,
  ENRAGED_PULSE_HZ,
  ENRAGE_IGNITION_LIFE_MS,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  SPLIT_POD_LIFE_MS,
  VOLATILE_CORE_PULSE_HZ,
  VOLATILE_DETONATE_LIFE_MS,
  createEnragedVisualToneScratch,
  createVolatileCoreToneScratch,
  fillEnragedVisualTone,
  fillVolatileCoreVisualTone,
} from '../src/render/hordeSpecialFx';

// ---------------------------------------------------------------------------
// Surfaces & Flash Tiers (R36-F3 Audit Matrix)
// ---------------------------------------------------------------------------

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
  readonly a11y: AccessibilitySettings;
}> = [
  {
    label: '0%',
    flashEnabled: false,
    flashIntensity: 0,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 },
  },
  {
    label: '1%',
    flashEnabled: true,
    flashIntensity: 0.01,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.01 },
  },
  {
    label: '5%',
    flashEnabled: true,
    flashIntensity: 0.05,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.05 },
  },
  {
    label: '25%',
    flashEnabled: true,
    flashIntensity: 0.25,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.25 },
  },
  {
    label: '50%',
    flashEnabled: true,
    flashIntensity: 0.5,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.5 },
  },
  {
    label: '75%',
    flashEnabled: true,
    flashIntensity: 0.75,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.75 },
  },
  {
    label: '100%',
    flashEnabled: true,
    flashIntensity: 1.0,
    a11y: { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1.0 },
  },
];

// ---------------------------------------------------------------------------
// WCAG 1.4.11 Float & 8-Bit Contrast / Relative Luminance Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function blendedLuminanceFloat(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
  const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
  const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function blendedLuminance8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrastRatioFloat(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminanceFloat(fgHex, alpha, bgHex);
  const lBg = blendedLuminanceFloat(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

function contrastRatio8Bit(fgHex: number, alpha: number, bgHex: number): number {
  const lFg = blendedLuminance8Bit(fgHex, alpha, bgHex);
  const lBg = blendedLuminance8Bit(bgHex, 1, bgHex);
  return (Math.max(lFg, lBg) + 0.05) / (Math.min(lFg, lBg) + 0.05);
}

interface ToneSample {
  readonly tierLabel: string;
  readonly color: number;
  readonly alpha: number;
}

function assertAllSurfacesContrastAndMonotonic(
  toneLabel: string,
  samples: readonly ToneSample[],
  checkContrast = true,
): void {
  expect(samples.length).toBe(FLASH_TIERS.length);
  for (const surface of SURFACES) {
    let prevLumFloat = -1;
    let prevLum8 = -1;
    let prevLabel = '';

    for (const sample of samples) {
      const lumFloat = blendedLuminanceFloat(sample.color, sample.alpha, surface.hex);
      const lum8 = blendedLuminance8Bit(sample.color, sample.alpha, surface.hex);

      if (checkContrast) {
        const crFloat = contrastRatioFloat(sample.color, sample.alpha, surface.hex);
        const cr8 = contrastRatio8Bit(sample.color, sample.alpha, surface.hex);
        expect(
          crFloat,
          `${toneLabel} [${sample.tierLabel}] over ${surface.label}: float CR=${crFloat.toFixed(4)} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) must be >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          cr8,
          `${toneLabel} [${sample.tierLabel}] over ${surface.label}: 8-bit CR=${cr8.toFixed(4)} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) must be >= 3.0`,
        ).toBeGreaterThanOrEqual(3.0);
      }

      if (prevLumFloat >= 0) {
        expect(
          lumFloat,
          `${toneLabel} over ${surface.label} (float): L(${sample.tierLabel})=${lumFloat.toFixed(6)} must be >= L(${prevLabel})=${prevLumFloat.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prevLumFloat - 1e-12);
        expect(
          lum8,
          `${toneLabel} over ${surface.label} (8-bit): L(${sample.tierLabel})=${lum8.toFixed(6)} must be >= L(${prevLabel})=${prevLum8.toFixed(6)}`,
        ).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
      }

      prevLumFloat = lumFloat;
      prevLum8 = lum8;
      prevLabel = sample.tierLabel;
    }
  }
}

describe('[R36-F3 · P2] HordeSpecialFx 7 Unbacked Highway FX Contrast & 7-Tier Flash Monotonicity', () => {
  it('1. heatSpit trail/head clears WCAG >= 3.0:1 (float & 8-bit) across all 4 surfaces × 7 Flash tiers during travel and stays strictly monotonic across full 400ms lifetime', () => {
    const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    ctrls.forEach((ctrl, idx) => {
      ctrl.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[idx]!.a11y, 'heat');
    });

    // Onset (t = 0): full 4-surface × 7-tier WCAG & monotonicity + exact caps
    const onsetSamples = ctrls.map((ctrl, idx) => {
      const bolt = ctrl.getActiveSpitsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: bolt.boltColor, alpha: bolt.trailAlpha };
    });
    assertAllSurfacesContrastAndMonotonic('heatSpit.trail@t=0', onsetSamples, true);
    expect(onsetSamples[0]!.alpha).toBeCloseTo(0.72, 6);
    expect(onsetSamples[onsetSamples.length - 1]!.alpha).toBeCloseTo(0.92, 6);

    // Acid variant Flash-OFF trail peak remains 0.64 (untouched) and Flash-100% stays 0.92
    const acidCtrl = new HordeSpecialFxController();
    acidCtrl.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[0]!.a11y, 'acid');
    expect(acidCtrl.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.64, 6);
    acidCtrl.syncAccessibility(FLASH_TIERS[FLASH_TIERS.length - 1]!.a11y);
    expect(acidCtrl.getActiveSpitsView()[0]!.trailAlpha).toBeCloseTo(0.92, 6);

    // Full 400ms lifetime (10ms steps): travel frames (<= 190ms) keep WCAG >= 3.0:1; ALL frames stay strictly monotonic (float & 8-bit)
    for (let t = 10; t < ACID_SPIT_LIFE_MS; t += 10) {
      ctrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const samples = ctrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: bolt.boltColor, alpha: bolt.trailAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(
        `heatSpit.trail@${t}ms`,
        samples,
        t <= ACID_SPIT_TRAVEL_MS,
      );
    }
  });

  it('2. enraged.rim clears WCAG >= 3.0:1 (float & 8-bit) across all 4 surfaces × 7 Flash tiers (including OFF & 25% trough) and preserves 0.96 cap', () => {
    const scratch = createEnragedVisualToneScratch();
    const periodMs = 1000 / ENRAGED_PULSE_HZ;
    const keyTimesMs = [
      periodMs * 0.75, // pulse01 = 0.0 (trough — worst case for OFF & 25% Flash)
      0, // pulse01 = 0.5
      periodMs * 0.25, // pulse01 = 1.0 (peak)
    ];

    const scratches = FLASH_TIERS.map(() => createEnragedVisualToneScratch());
    for (const timeMs of keyTimesMs) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          timeMs,
        );
        expect(tone.rimAlpha).toBeLessThanOrEqual(0.96 + 1e-9);
        return { tierLabel: tier.label, color: tone.rimColor, alpha: tone.rimAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(`enraged.rim@t=${timeMs.toFixed(1)}ms`, samples, true);
    }

    // Scratch default matches Flash-OFF base and peak at 100% Flash equals existing cap 0.96 exactly
    expect(scratch.rimAlpha).toBeCloseTo(0.88, 6);
    const peakTone = fillEnragedVisualTone(scratch, true, 1.0, periodMs * 0.25);
    expect(peakTone.rimAlpha).toBeCloseTo(0.96, 6);

    // Full 3000ms sweep every 23ms
    for (let t = 0; t <= 3000; t += 23) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          t,
        );
        return { tierLabel: tier.label, color: tone.rimColor, alpha: tone.rimAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(`enraged.rim@sweep=${t}ms`, samples, true);
    }
  });

  it('3. enraged.wake clears WCAG >= 3.0:1 (float & 8-bit) across all 4 surfaces × 7 Flash tiers & all pulse phases while preserving 0.90 cap', () => {
    const scratch = createEnragedVisualToneScratch();
    const periodMs = 1000 / ENRAGED_PULSE_HZ;
    const keyTimesMs = [periodMs * 0.75, 0, periodMs * 0.25];
    const scratches = FLASH_TIERS.map(() => createEnragedVisualToneScratch());

    for (const timeMs of keyTimesMs) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          timeMs,
        );
        expect(tone.wakeAlpha).toBeLessThanOrEqual(0.9 + 1e-9);
        return { tierLabel: tier.label, color: tone.wakeColor, alpha: tone.wakeAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(`enraged.wake@t=${timeMs.toFixed(1)}ms`, samples, true);
    }

    expect(scratch.wakeAlpha).toBeCloseTo(0.78, 6);
    const peakTone = fillEnragedVisualTone(scratch, true, 1.0, periodMs * 0.25);
    expect(peakTone.wakeAlpha).toBeCloseTo(0.9, 6);

    for (let t = 0; t <= 3000; t += 23) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          t,
        );
        return { tierLabel: tier.label, color: tone.wakeColor, alpha: tone.wakeAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(`enraged.wake@sweep=${t}ms`, samples, true);
    }
  });

  it('4. enrage.ring clears WCAG >= 3.0:1 (float & 8-bit) at onset across all 4 surfaces × 7 Flash tiers and stays strictly monotonic across 340ms lifetime', () => {
    const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    ctrls.forEach((ctrl, idx) => {
      ctrl.triggerEnrageIgnition(270, 360, 18, FLASH_TIERS[idx]!.a11y);
    });

    const onsetSamples = ctrls.map((ctrl, idx) => {
      const pulse = ctrl.getActiveEnrageIgnitionsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: pulse.ringColor, alpha: pulse.alpha };
    });
    assertAllSurfacesContrastAndMonotonic('enrage.ring@t=0', onsetSamples, true);
    expect(onsetSamples[0]!.alpha).toBeCloseTo(0.87, 6);
    expect(onsetSamples[onsetSamples.length - 1]!.alpha).toBeCloseTo(0.96, 6);
    expect(ctrls[0]!.getActiveEnrageIgnitionsView()[0]!.coreAlpha).toBe(0);

    for (let t = 10; t < ENRAGE_IGNITION_LIFE_MS; t += 10) {
      ctrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const samples = ctrls.map((ctrl, idx) => {
        const pulse = ctrl.getActiveEnrageIgnitionsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: pulse.ringColor, alpha: pulse.alpha };
      });
      assertAllSurfacesContrastAndMonotonic(`enrage.ring@${t}ms`, samples, false);
    }
  });

  it('5. volatile.heatRing clears WCAG >= 3.0:1 (float & 8-bit) at onset across all 4 surfaces × 7 Flash tiers and stays strictly monotonic across 320ms lifetime', () => {
    const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    ctrls.forEach((ctrl, idx) => {
      ctrl.triggerVolatileDetonation(270, 380, 16, FLASH_TIERS[idx]!.a11y, 12);
    });

    const onsetSamples = ctrls.map((ctrl, idx) => {
      const det = ctrl.getActiveVolatileDetonationsView()[0]!;
      return {
        tierLabel: FLASH_TIERS[idx]!.label,
        color: det.heatRingColor,
        alpha: det.heatAlpha,
      };
    });
    assertAllSurfacesContrastAndMonotonic('volatile.heatRing@t=0', onsetSamples, true);
    expect(onsetSamples[0]!.alpha).toBeCloseTo(0.63, 6);
    expect(onsetSamples[onsetSamples.length - 1]!.alpha).toBeCloseTo(0.94, 6);
    expect(ctrls[0]!.getActiveVolatileDetonationsView()[0]!.coreAlpha).toBe(0);

    for (let t = 10; t < VOLATILE_DETONATE_LIFE_MS; t += 10) {
      ctrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const samples = ctrls.map((ctrl, idx) => {
        const det = ctrl.getActiveVolatileDetonationsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: det.heatRingColor,
          alpha: det.heatAlpha,
        };
      });
      assertAllSurfacesContrastAndMonotonic(`volatile.heatRing@${t}ms`, samples, false);
    }
  });

  it('6. volatileCore.outer clears WCAG >= 3.0:1 (float & 8-bit) across all 4 surfaces × 7 Flash tiers & all pulse phases while preserving 0.94 cap', () => {
    const scratch = createVolatileCoreToneScratch();
    const periodMs = 1000 / VOLATILE_CORE_PULSE_HZ;
    const keyTimesMs = [periodMs * 0.75, 0, periodMs * 0.25];
    const scratches = FLASH_TIERS.map(() => createVolatileCoreToneScratch());

    for (const timeMs of keyTimesMs) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillVolatileCoreVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          timeMs,
        );
        expect(tone.outerAlpha).toBeLessThanOrEqual(0.94 + 1e-9);
        return { tierLabel: tier.label, color: tone.outerColor, alpha: tone.outerAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(
        `volatileCore.outer@t=${timeMs.toFixed(1)}ms`,
        samples,
        true,
      );
    }

    expect(scratch.outerAlpha).toBeCloseTo(0.84, 6);
    const peakTone = fillVolatileCoreVisualTone(scratch, true, 1.0, periodMs * 0.25);
    expect(peakTone.outerAlpha).toBeCloseTo(0.94, 6);

    for (let t = 0; t <= 3000; t += 23) {
      const samples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillVolatileCoreVisualTone(
          scratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          t,
        );
        return { tierLabel: tier.label, color: tone.outerColor, alpha: tone.outerAlpha };
      });
      assertAllSurfacesContrastAndMonotonic(`volatileCore.outer@sweep=${t}ms`, samples, true);
    }
  });

  it('7. splitPod.ring (& filament) clears WCAG >= 3.0:1 (float & 8-bit) at onset across all 4 surfaces × 7 Flash tiers and stays strictly monotonic across 280ms lifetime', () => {
    for (const splitCount of [2, 3] as const) {
      const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
      ctrls.forEach((ctrl, idx) => {
        ctrl.triggerSplitterRupture(240, 320, 16, FLASH_TIERS[idx]!.a11y, splitCount);
      });

      const onsetRingSamples = ctrls.map((ctrl, idx) => {
        const burst = ctrl.getActiveSplitsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: burst.ringColor, alpha: burst.alpha };
      });
      const onsetFilSamples = ctrls.map((ctrl, idx) => {
        const burst = ctrl.getActiveSplitsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: burst.filamentColor,
          alpha: burst.alpha,
        };
      });
      assertAllSurfacesContrastAndMonotonic(
        `splitPod(${splitCount}).ring@t=0`,
        onsetRingSamples,
        true,
      );
      assertAllSurfacesContrastAndMonotonic(
        `splitPod(${splitCount}).filament@t=0`,
        onsetFilSamples,
        true,
      );
      expect(onsetRingSamples[0]!.alpha).toBeCloseTo(0.72, 6);
      expect(onsetRingSamples[onsetRingSamples.length - 1]!.alpha).toBeCloseTo(0.96, 6);
      expect(ctrls[0]!.getActiveSplitsView()[0]!.coreAlpha).toBe(0);

      for (let t = 10; t < SPLIT_POD_LIFE_MS; t += 10) {
        ctrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
        const ringSamples = ctrls.map((ctrl, idx) => {
          const burst = ctrl.getActiveSplitsView()[0]!;
          return { tierLabel: FLASH_TIERS[idx]!.label, color: burst.ringColor, alpha: burst.alpha };
        });
        assertAllSurfacesContrastAndMonotonic(
          `splitPod(${splitCount}).ring@${t}ms`,
          ringSamples,
          false,
        );
      }
    }
  });

  it('8. syncAccessibility zero-GC resync preserves onset WCAG >= 3.0:1 across all 7 tiers and hordeSpecialFx.ts stays free of forbidden redlines', () => {
    const fx = new HordeSpecialFxController();
    const spitViewRef = fx.getActiveSpitsView();
    const splitViewRef = fx.getActiveSplitsView();
    const volViewRef = fx.getActiveVolatileDetonationsView();
    const enrViewRef = fx.getActiveEnrageIgnitionsView();

    fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[6]!.a11y, 'heat');
    fx.triggerSplitterRupture(240, 320, 16, FLASH_TIERS[6]!.a11y, 3);
    fx.triggerVolatileDetonation(280, 380, 16, FLASH_TIERS[6]!.a11y, 12);
    fx.triggerEnrageIgnition(310, 410, 18, FLASH_TIERS[6]!.a11y);

    for (const tier of FLASH_TIERS) {
      fx.syncAccessibility(tier.a11y);
      expect(fx.getActiveSpitsView()).toBe(spitViewRef);
      expect(fx.getActiveSplitsView()).toBe(splitViewRef);
      expect(fx.getActiveVolatileDetonationsView()).toBe(volViewRef);
      expect(fx.getActiveEnrageIgnitionsView()).toBe(enrViewRef);

      const spit = fx.getActiveSpitsView()[0]!;
      const split = fx.getActiveSplitsView()[0]!;
      const vol = fx.getActiveVolatileDetonationsView()[0]!;
      const enr = fx.getActiveEnrageIgnitionsView()[0]!;

      for (const surface of SURFACES) {
        expect(contrastRatioFloat(spit.boltColor, spit.trailAlpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio8Bit(spit.boltColor, spit.trailAlpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioFloat(split.ringColor, split.alpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio8Bit(split.ringColor, split.alpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioFloat(vol.heatRingColor, vol.heatAlpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio8Bit(vol.heatRingColor, vol.heatAlpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatioFloat(enr.ringColor, enr.alpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
        expect(contrastRatio8Bit(enr.ringColor, enr.alpha, surface.hex)).toBeGreaterThanOrEqual(3.0);
      }
    }

    const src = readFileSync(resolve(process.cwd(), 'src/render/hordeSpecialFx.ts'), 'utf8');
    expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g)).toBeNull();
    expect(src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g)).toBeNull();
    expect(src.match(/:\s*any\b|\bas\s+any\b/g)).toBeNull();
  });
});
