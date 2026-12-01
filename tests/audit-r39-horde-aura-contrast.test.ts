import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, type AccessibilitySettings } from '../src/render/config';
import {
  ACID_SPIT_FLASH_BOLT_COLOR,
  ACID_SPIT_LIFE_MS,
  ACID_SPIT_NON_FLASH_BOLT_COLOR,
  ACID_SPIT_TRAVEL_MS,
  BULWARK_AURA_PULSE_HZ,
  ENRAGED_PULSE_HZ,
  ENRAGE_IGNITION_FLASH_RING_COLOR,
  ENRAGE_IGNITION_LIFE_MS,
  ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
  HEAT_SPIT_FLASH_BOLT_COLOR,
  HEAT_SPIT_NON_FLASH_BOLT_COLOR,
  HORDE_FX_ASPHALT_HEX,
  HordeSpecialFxController,
  SPLIT_POD_FLASH_FILAMENT_COLOR,
  SPLIT_POD_FLASH_RING_COLOR,
  SPLIT_POD_LIFE_MS,
  SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
  SPLIT_POD_NON_FLASH_RING_COLOR,
  VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_FLASH_RING_COLOR,
  VOLATILE_DETONATE_LIFE_MS,
  VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
  VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
  createBulwarkAuraToneScratch,
  createEnragedVisualToneScratch,
  fillBulwarkAuraVisualTone,
  fillEnragedVisualTone,
  type BulwarkAuraTone,
} from '../src/render/hordeSpecialFx';

// ---------------------------------------------------------------------------
// [R39-1 · P1] Unbacked Highway FX Over Bulwark Aura Fill Contrast Matrix
// ---------------------------------------------------------------------------

const MIN_WCAG_CR = 3.05;
const SPIT_IMPACT_ONSET_MS = ACID_SPIT_TRAVEL_MS * 0.9; // 171ms exact trigger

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

const COMPOSITE_LAYERS: ReadonlyArray<{
  readonly label: string;
  readonly auraFillCount: 0 | 1 | 2;
}> = [
  { label: 'bare (bg0)', auraFillCount: 0 },
  { label: '1x aura fill (bg1)', auraFillCount: 1 },
  { label: '2x aura fill (bg2)', auraFillCount: 2 },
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

function hexLuminance(hex: number): number {
  return rgbLuminance(unpackHex(hex));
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

function resolveCompositeBgFloat(
  baseHex: number,
  auraTone: BulwarkAuraTone,
  auraFillCount: 0 | 1 | 2,
): RgbTuple {
  let bg = unpackHex(baseHex);
  const fillRgb = unpackHex(auraTone.fillColor);
  for (let i = 0; i < auraFillCount; i += 1) {
    bg = blendRgbFloat(fillRgb, auraTone.fillAlpha, bg);
  }
  return bg;
}

function resolveCompositeBg8Bit(
  baseHex: number,
  auraTone: BulwarkAuraTone,
  auraFillCount: 0 | 1 | 2,
): RgbTuple {
  let bg = unpackHex(baseHex);
  const fillRgb = unpackHex(auraTone.fillColor);
  for (let i = 0; i < auraFillCount; i += 1) {
    bg = blendRgb8Bit(fillRgb, auraTone.fillAlpha, bg);
  }
  return bg;
}

interface TierSample {
  readonly tierLabel: string;
  readonly color: number;
  readonly alpha: number;
}

function buildAuraTonesByTier(auraTimeMs: number): BulwarkAuraTone[] {
  return FLASH_TIERS.map((tier) =>
    fillBulwarkAuraVisualTone(
      createBulwarkAuraToneScratch(),
      tier.flashEnabled,
      tier.flashIntensity,
      auraTimeMs,
    ),
  );
}

function assertToneMatrixOverAura(
  toneLabel: string,
  samples: readonly TierSample[],
  auraTones: readonly BulwarkAuraTone[],
  auraPhaseLabel: string,
  checkContrast = true,
  minCr = MIN_WCAG_CR,
): void {
  expect(samples.length).toBe(FLASH_TIERS.length);
  expect(auraTones.length).toBe(FLASH_TIERS.length);

  for (const surface of SURFACES) {
    for (const layer of COMPOSITE_LAYERS) {
      let prevLumF = -1;
      let prevLum8 = -1;
      let prevTier = '';

      for (let i = 0; i < FLASH_TIERS.length; i += 1) {
        const sample = samples[i]!;
        const aura = auraTones[i]!;
        const fgRgb = unpackHex(sample.color);

        const bgF = resolveCompositeBgFloat(surface.hex, aura, layer.auraFillCount);
        const bg8 = resolveCompositeBg8Bit(surface.hex, aura, layer.auraFillCount);
        const outF = blendRgbFloat(fgRgb, sample.alpha, bgF);
        const out8 = blendRgb8Bit(fgRgb, sample.alpha, bg8);

        const lumFgF = rgbLuminance(outF);
        const lumBgF = rgbLuminance(bgF);
        const lumFg8 = rgbLuminance(out8);
        const lumBg8 = rgbLuminance(bg8);

        if (checkContrast) {
          const crF = contrastRatioFromLuminance(lumFgF, lumBgF);
          const cr8 = contrastRatioFromLuminance(lumFg8, lumBg8);
          expect(
            crF,
            `${toneLabel} [${sample.tierLabel}] over ${surface.label} + ${layer.label} (${auraPhaseLabel}): float CR=${crF.toFixed(4)} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) must be >= ${minCr}`,
          ).toBeGreaterThanOrEqual(minCr);
          expect(
            cr8,
            `${toneLabel} [${sample.tierLabel}] over ${surface.label} + ${layer.label} (${auraPhaseLabel}): 8-bit CR=${cr8.toFixed(4)} (0x${sample.color.toString(16)} @ ${sample.alpha.toFixed(4)}) must be >= ${minCr}`,
          ).toBeGreaterThanOrEqual(minCr);
        }

        if (prevLumF >= 0) {
          expect(
            lumFgF,
            `${toneLabel} over ${surface.label} + ${layer.label} (${auraPhaseLabel}, float): L(${sample.tierLabel})=${lumFgF.toFixed(6)} must be >= L(${prevTier})=${prevLumF.toFixed(6)}`,
          ).toBeGreaterThanOrEqual(prevLumF - 1e-12);
          expect(
            lumFg8,
            `${toneLabel} over ${surface.label} + ${layer.label} (${auraPhaseLabel}, 8-bit): L(${sample.tierLabel})=${lumFg8.toFixed(6)} must be >= L(${prevTier})=${prevLum8.toFixed(6)}`,
          ).toBeGreaterThanOrEqual(prevLum8 - 1e-12);
        }

        prevLumF = lumFgF;
        prevLum8 = lumFg8;
        prevTier = sample.tierLabel;
      }
    }
  }
}

describe('[R39-1 · P1] All Unbacked Highway FX Over Bulwark Aura Fills (bare / 1x / 2x) Contrast & 7-Tier Monotonicity', () => {
  const auraPeriodMs = 1000 / BULWARK_AURA_PULSE_HZ;
  const auraTroughMs = auraPeriodMs * 0.75; // pulse01 = 0
  const auraPeakMs = auraPeriodMs * 0.25; // pulse01 = 1

  const auraPhases: ReadonlyArray<{
    readonly label: string;
    readonly tones: readonly BulwarkAuraTone[];
  }> = [
    { label: 'aura-trough(p=0)', tones: buildAuraTonesByTier(auraTroughMs) },
    { label: 'aura-peak(p=1)', tones: buildAuraTonesByTier(auraPeakMs) },
  ];

  it('1. acidSpit.{trail, muzzle, impact} and heatSpit.{trail, muzzle, impact} clear CR >= 3.05:1 (float & 8-bit) and 7-tier monotonicity over 4 surfaces × {bg0, bg1, bg2} × {aura trough, peak}', () => {
    for (const variant of ['acid', 'heat'] as const) {
      const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
      ctrls.forEach((ctrl, idx) => {
        ctrl.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[idx]!.a11y, variant);
      });

      const trailSamples: TierSample[] = ctrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: bolt.boltColor,
          alpha: bolt.trailAlpha,
        };
      });
      const muzzleSamples: TierSample[] = ctrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: bolt.boltColor,
          alpha: bolt.muzzleAlpha,
        };
      });

      for (const phase of auraPhases) {
        assertToneMatrixOverAura(`${variant}Spit.trail@t=0`, trailSamples, phase.tones, phase.label, true);
        assertToneMatrixOverAura(`${variant}Spit.muzzle@t=0`, muzzleSamples, phase.tones, phase.label, true);
      }

      // Advance to exact impact onset (171ms) and verify impact + still-traveling trail
      ctrls.forEach((ctrl, idx) => ctrl.update(SPIT_IMPACT_ONSET_MS, FLASH_TIERS[idx]!.a11y));
      const impactOnsetSamples: TierSample[] = ctrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: bolt.boltColor,
          alpha: bolt.impactAlpha,
        };
      });
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(
          `${variant}Spit.impact@171ms`,
          impactOnsetSamples,
          phase.tones,
          phase.label,
          true,
        );
      }

      // Also verify first 60Hz frame after impact trigger (t = 175ms) clears >= 3.05:1
      ctrls.forEach((ctrl, idx) => ctrl.update(4, FLASH_TIERS[idx]!.a11y));
      const impact175Samples: TierSample[] = ctrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return {
          tierLabel: FLASH_TIERS[idx]!.label,
          color: bolt.boltColor,
          alpha: bolt.impactAlpha,
        };
      });
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(
          `${variant}Spit.impact@175ms`,
          impact175Samples,
          phase.tones,
          phase.label,
          true,
        );
      }
    }

    // Full 400ms lifetime monotonicity check for heatSpit over bg0/bg1/bg2
    const heatCtrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    heatCtrls.forEach((ctrl, idx) => {
      ctrl.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[idx]!.a11y, 'heat');
    });
    for (let t = 10; t < ACID_SPIT_LIFE_MS; t += 10) {
      heatCtrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const trailSamples = heatCtrls.map((ctrl, idx) => {
        const bolt = ctrl.getActiveSpitsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: bolt.boltColor, alpha: bolt.trailAlpha };
      });
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(
          `heatSpit.trail@${t}ms`,
          trailSamples,
          phase.tones,
          phase.label,
          t <= ACID_SPIT_TRAVEL_MS,
        );
      }
    }
  });

  it('2. splitPod.{ring, filament} (2-way & 3-way) clear CR >= 3.05:1 at onset and 7-tier monotonicity across full 280ms lifetime over 4 surfaces × {bg0, bg1, bg2}', () => {
    for (const splitCount of [2, 3] as const) {
      const ctrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
      ctrls.forEach((ctrl, idx) => {
        ctrl.triggerSplitterRupture(240, 320, 16, FLASH_TIERS[idx]!.a11y, splitCount);
      });

      const ringOnset = ctrls.map((ctrl, idx) => {
        const b = ctrl.getActiveSplitsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: b.ringColor, alpha: b.alpha };
      });
      const filOnset = ctrls.map((ctrl, idx) => {
        const b = ctrl.getActiveSplitsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: b.filamentColor, alpha: b.alpha };
      });

      for (const phase of auraPhases) {
        assertToneMatrixOverAura(`splitPod(${splitCount}).ring@t=0`, ringOnset, phase.tones, phase.label, true);
        assertToneMatrixOverAura(
          `splitPod(${splitCount}).filament@t=0`,
          filOnset,
          phase.tones,
          phase.label,
          true,
        );
      }

      for (let t = 10; t < SPLIT_POD_LIFE_MS; t += 10) {
        ctrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
        const ringSamples = ctrls.map((ctrl, idx) => {
          const b = ctrl.getActiveSplitsView()[0]!;
          return { tierLabel: FLASH_TIERS[idx]!.label, color: b.ringColor, alpha: b.alpha };
        });
        const filSamples = ctrls.map((ctrl, idx) => {
          const b = ctrl.getActiveSplitsView()[0]!;
          return { tierLabel: FLASH_TIERS[idx]!.label, color: b.filamentColor, alpha: b.alpha };
        });
        for (const phase of auraPhases) {
          assertToneMatrixOverAura(
            `splitPod(${splitCount}).ring@${t}ms`,
            ringSamples,
            phase.tones,
            phase.label,
            false,
          );
          assertToneMatrixOverAura(
            `splitPod(${splitCount}).filament@${t}ms`,
            filSamples,
            phase.tones,
            phase.label,
            false,
          );
        }
      }
    }
  });

  it('3. volatileDet.{ring, heatRing} and enrageIgn.{ring, spark} clear CR >= 3.05:1 at onset and 7-tier monotonicity across full lifetimes over 4 surfaces × {bg0, bg1, bg2}', () => {
    const volCtrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    volCtrls.forEach((ctrl, idx) => {
      ctrl.triggerVolatileDetonation(270, 380, 16, FLASH_TIERS[idx]!.a11y, 12);
    });

    const volRingOnset = volCtrls.map((ctrl, idx) => {
      const d = ctrl.getActiveVolatileDetonationsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: d.ringColor, alpha: d.alpha };
    });
    const volHeatOnset = volCtrls.map((ctrl, idx) => {
      const d = ctrl.getActiveVolatileDetonationsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: d.heatRingColor, alpha: d.heatAlpha };
    });

    for (const phase of auraPhases) {
      assertToneMatrixOverAura('volatileDet.ring@t=0', volRingOnset, phase.tones, phase.label, true);
      assertToneMatrixOverAura('volatileDet.heatRing@t=0', volHeatOnset, phase.tones, phase.label, true);
    }

    for (let t = 10; t < VOLATILE_DETONATE_LIFE_MS; t += 10) {
      volCtrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const ringSamples = volCtrls.map((ctrl, idx) => {
        const d = ctrl.getActiveVolatileDetonationsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: d.ringColor, alpha: d.alpha };
      });
      const heatSamples = volCtrls.map((ctrl, idx) => {
        const d = ctrl.getActiveVolatileDetonationsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: d.heatRingColor, alpha: d.heatAlpha };
      });
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(`volatileDet.ring@${t}ms`, ringSamples, phase.tones, phase.label, false);
        assertToneMatrixOverAura(`volatileDet.heatRing@${t}ms`, heatSamples, phase.tones, phase.label, false);
      }
    }

    const enrCtrls = FLASH_TIERS.map(() => new HordeSpecialFxController());
    enrCtrls.forEach((ctrl, idx) => {
      ctrl.triggerEnrageIgnition(270, 360, 18, FLASH_TIERS[idx]!.a11y);
    });

    const enrRingOnset = enrCtrls.map((ctrl, idx) => {
      const p = ctrl.getActiveEnrageIgnitionsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: p.ringColor, alpha: p.alpha };
    });
    const enrSparkOnset = enrCtrls.map((ctrl, idx) => {
      const p = ctrl.getActiveEnrageIgnitionsView()[0]!;
      return { tierLabel: FLASH_TIERS[idx]!.label, color: p.sparkColor, alpha: p.alpha };
    });

    for (const phase of auraPhases) {
      assertToneMatrixOverAura('enrageIgn.ring@t=0', enrRingOnset, phase.tones, phase.label, true);
      assertToneMatrixOverAura('enrageIgn.spark@t=0', enrSparkOnset, phase.tones, phase.label, true);
    }

    for (let t = 10; t < ENRAGE_IGNITION_LIFE_MS; t += 10) {
      enrCtrls.forEach((ctrl, idx) => ctrl.update(10, FLASH_TIERS[idx]!.a11y));
      const ringSamples = enrCtrls.map((ctrl, idx) => {
        const p = ctrl.getActiveEnrageIgnitionsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: p.ringColor, alpha: p.alpha };
      });
      const sparkSamples = enrCtrls.map((ctrl, idx) => {
        const p = ctrl.getActiveEnrageIgnitionsView()[0]!;
        return { tierLabel: FLASH_TIERS[idx]!.label, color: p.sparkColor, alpha: p.alpha };
      });
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(`enrageIgn.ring@${t}ms`, ringSamples, phase.tones, phase.label, false);
        assertToneMatrixOverAura(`enrageIgn.spark@${t}ms`, sparkSamples, phase.tones, phase.label, false);
      }
    }
  });

  it('4. enraged.wake (including cross-phase 1.75Hz vs 1.35Hz trough-over-peak & 3000ms sweep) and bulwark.{rim, memberRim} clear CR >= 3.05:1 and 7-tier monotonicity over 4 surfaces × {bg0, bg1, bg2}', () => {
    const enrPeriodMs = 1000 / ENRAGED_PULSE_HZ;
    const enrKeyTimes = [
      { label: 'wake-trough(p=0)', ms: enrPeriodMs * 0.75 },
      { label: 'wake-mid(p=0.5)', ms: 0 },
      { label: 'wake-peak(p=1)', ms: enrPeriodMs * 0.25 },
    ];

    const enrScratches = FLASH_TIERS.map(() => createEnragedVisualToneScratch());
    for (const keyTime of enrKeyTimes) {
      const wakeSamples: TierSample[] = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          enrScratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          keyTime.ms,
        );
        return { tierLabel: tier.label, color: tone.wakeColor, alpha: tone.wakeAlpha };
      });

      // Verify against BOTH aura trough and aura peak (independent frequencies 1.75Hz vs 1.35Hz!)
      for (const phase of auraPhases) {
        assertToneMatrixOverAura(
          `enraged.wake@${keyTime.label}`,
          wakeSamples,
          phase.tones,
          phase.label,
          true,
        );
      }
    }

    // Real-time 3000ms simultaneous sweep (same timeMs drives both 1.75Hz wake and 1.35Hz bulwark aura)
    const auraScratches = FLASH_TIERS.map(() => createBulwarkAuraToneScratch());
    for (let t = 0; t <= 3000; t += 29) {
      const auraTones = FLASH_TIERS.map((tier, idx) =>
        fillBulwarkAuraVisualTone(auraScratches[idx]!, tier.flashEnabled, tier.flashIntensity, t),
      );
      const wakeSamples = FLASH_TIERS.map((tier, idx) => {
        const tone = fillEnragedVisualTone(
          enrScratches[idx]!,
          tier.flashEnabled,
          tier.flashIntensity,
          t,
        );
        return { tierLabel: tier.label, color: tone.wakeColor, alpha: tone.wakeAlpha };
      });
      const bulwarkRimSamples = auraTones.map((tone, idx) => ({
        tierLabel: FLASH_TIERS[idx]!.label,
        color: tone.rimColor,
        alpha: tone.rimAlpha,
      }));
      const bulwarkMemberRimSamples = auraTones.map((tone, idx) => ({
        tierLabel: FLASH_TIERS[idx]!.label,
        color: tone.memberRimColor,
        alpha: tone.memberRimAlpha,
      }));

      assertToneMatrixOverAura(`enraged.wake@t=${t}ms`, wakeSamples, auraTones, `live@${t}ms`, true);
      assertToneMatrixOverAura(`bulwark.rim@t=${t}ms`, bulwarkRimSamples, auraTones, `live@${t}ms`, true);
      assertToneMatrixOverAura(
        `bulwark.memberRim@t=${t}ms`,
        bulwarkMemberRimSamples,
        auraTones,
        `live@${t}ms`,
        true,
      );
    }
  });

  it('5. preserves calm Flash-0% < Flash-100% hierarchy (zero glare spikes), zero-GC scratch/view reuse, and hygiene redlines', () => {
    // Every non-flash palette swatch remains strictly calmer than its Flash-ON counterpart
    expect(hexLuminance(ACID_SPIT_NON_FLASH_BOLT_COLOR)).toBeLessThan(
      hexLuminance(ACID_SPIT_FLASH_BOLT_COLOR),
    );
    expect(hexLuminance(HEAT_SPIT_NON_FLASH_BOLT_COLOR)).toBeLessThan(
      hexLuminance(HEAT_SPIT_FLASH_BOLT_COLOR),
    );
    expect(hexLuminance(SPLIT_POD_NON_FLASH_RING_COLOR)).toBeLessThan(
      hexLuminance(SPLIT_POD_FLASH_RING_COLOR),
    );
    expect(hexLuminance(SPLIT_POD_NON_FLASH_FILAMENT_COLOR)).toBeLessThan(
      hexLuminance(SPLIT_POD_FLASH_FILAMENT_COLOR),
    );
    expect(hexLuminance(VOLATILE_DETONATE_NON_FLASH_RING_COLOR)).toBeLessThan(
      hexLuminance(VOLATILE_DETONATE_FLASH_RING_COLOR),
    );
    expect(hexLuminance(VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR)).toBeLessThan(
      hexLuminance(VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR),
    );
    expect(hexLuminance(ENRAGE_IGNITION_NON_FLASH_RING_COLOR)).toBeLessThan(
      hexLuminance(ENRAGE_IGNITION_FLASH_RING_COLOR),
    );

    // Zero glare spikes: no lifted Flash-100% highway swatch exceeds canonical yellow-gold 0xfde047 (L ≈ 0.7465)
    const maxAllowedFlashLum = hexLuminance(0xfde047) + 1e-6;
    for (const hex of [
      HEAT_SPIT_FLASH_BOLT_COLOR,
      SPLIT_POD_FLASH_RING_COLOR,
      SPLIT_POD_FLASH_FILAMENT_COLOR,
      VOLATILE_DETONATE_FLASH_RING_COLOR,
      ENRAGE_IGNITION_FLASH_RING_COLOR,
    ]) {
      expect(hexLuminance(hex)).toBeLessThanOrEqual(maxAllowedFlashLum);
    }

    // Zero-GC scratch reuse across all Flash tiers & NaN/Infinity safety
    const bScratch = createBulwarkAuraToneScratch();
    const eScratch = createEnragedVisualToneScratch();
    const eInitial = { ...eScratch };
    const eOff = { ...fillEnragedVisualTone(eScratch, false, 0, auraTroughMs) };
    expect(eOff).toEqual(eInitial);
    for (const tier of FLASH_TIERS) {
      expect(
        fillBulwarkAuraVisualTone(bScratch, tier.flashEnabled, tier.flashIntensity, auraPeakMs),
      ).toBe(bScratch);
      expect(
        fillEnragedVisualTone(eScratch, tier.flashEnabled, tier.flashIntensity, auraPeakMs),
      ).toBe(eScratch);
    }
    const ePeak = fillEnragedVisualTone(eScratch, true, 1.0, (1000 / ENRAGED_PULSE_HZ) * 0.25);
    expect(hexLuminance(eOff.wakeColor)).toBeLessThan(hexLuminance(ePeak.wakeColor));
    expect(hexLuminance(ePeak.wakeColor)).toBeLessThanOrEqual(maxAllowedFlashLum);
    expect(ePeak.wakeAlpha).toBeCloseTo(0.9, 6);

    // Zero-GC view identity reuse across syncAccessibility
    const fx = new HordeSpecialFxController();
    const spitRef = fx.getActiveSpitsView();
    const splitRef = fx.getActiveSplitsView();
    const volRef = fx.getActiveVolatileDetonationsView();
    const enrRef = fx.getActiveEnrageIgnitionsView();
    fx.triggerSpitterAttack(200, 180, 270, 820, FLASH_TIERS[6]!.a11y, 'heat');
    fx.triggerSplitterRupture(240, 320, 16, FLASH_TIERS[6]!.a11y, 3);
    fx.triggerVolatileDetonation(280, 380, 16, FLASH_TIERS[6]!.a11y, 12);
    fx.triggerEnrageIgnition(310, 410, 18, FLASH_TIERS[6]!.a11y);
    for (const tier of FLASH_TIERS) {
      fx.syncAccessibility(tier.a11y);
      expect(fx.getActiveSpitsView()).toBe(spitRef);
      expect(fx.getActiveSplitsView()).toBe(splitRef);
      expect(fx.getActiveVolatileDetonationsView()).toBe(volRef);
      expect(fx.getActiveEnrageIgnitionsView()).toBe(enrRef);
    }

    // Hygiene redlines in src/render/hordeSpecialFx.ts
    const src = readFileSync(resolve(process.cwd(), 'src/render/hordeSpecialFx.ts'), 'utf8');
    expect(src.match(/\b[Ww]ave\b|zombie|僵尸|丧尸/g)).toBeNull();
    expect(src.match(/@ts-ignore|eslint-disable|console\.log|Math\.random/g)).toBeNull();
    expect(src.match(/:\s*any\b|\bas\s+any\b/g)).toBeNull();
  });
});
