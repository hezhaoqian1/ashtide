import { describe, expect, it } from 'vitest';
import {
  BARREL_GLOW_MAX_ALPHA,
  BARREL_GLOW_PULSE_HZ,
  BARREL_GLOW_START_RATIO,
  DANGER_URGENT_PULSE_HZ,
  DEFAULT_REDLINE_DAMAGE_BONUS,
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  HEAT_TREND_DEADBAND_PER_SEC,
  HEAT_TREND_IDLE_HEAT_RATIO,
  HORDE_ELITE_HARDNESS,
  HORDE_ELITE_RADIUS_PX,
  HORDE_HITSTOP_DENSE_THRESHOLD,
  HORDE_MULTIKILL_THRESHOLD,
  OVERDRIVE_SHIMMER_HZ,
  OVERHEAT_BARREL_RETRACT_PX,
  REDLINE_ENTER_FLASH_MS,
  REDLINE_PULSE_HZ,
  THROTTLE_SWITCH_FLASH_MS,
  THROTTLE_TIER_LABELS,
  TURRET_DANGER_MAX_JITTER_PX,
  TURRET_DARK_BG_HEX,
  createThrottleRedlineScratch,
  hitTestThrottleControl,
  readOptionalTurretThrottle,
  resolveHordeHitHitstopKind,
  resolveHordeKillHitstopKind,
  resolveThrottleRedlineState,
  type HeatTrendKind,
  type HeatTrendSymbol,
  type HordeHitHitstopInput,
  type HordeKillHitstopInput,
  type MutableOptionalSimThrottleFields,
  type ThrottleRedlineInput,
  type ThrottleRedlineRenderState,
} from '../src/render/throttleRedline';

const HEAT_TROUGH_BG_HEX = 0x1f242d;
const HUD_BAR_BG_HEX = 0x13161d;
const BOTTOM_HUD_BG_HEX = 0x0d1015;
const TURRET_BUNKER_BG_HEX = 0x181c23;
const TURRET_LED_BEZEL_BG_HEX = 0x0f172a;
const DARK_TURRET_BG_HEX = 0x1c212b;
const RECESSED_VENT_BG_HEX = 0x11151d;

function parseCssHex(cssHex: string): number {
  const match = /^#([0-9a-fA-F]{6})$/.exec(cssHex.trim());
  if (!match || !match[1]) {
    throw new Error(`Invalid CSS hex color: ${cssHex}`);
  }
  return Number.parseInt(match[1], 16);
}

function srgbChannelToLinear(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  const r = (hex >> 16) & 0xff;
  const g = (hex >> 8) & 0xff;
  const b = hex & 0xff;
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

function wcagContrastRatio(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const fr = (fgHex >> 16) & 0xff;
  const fg = (fgHex >> 8) & 0xff;
  const fb = fgHex & 0xff;
  const br = (bgHex >> 16) & 0xff;
  const bg = (bgHex >> 8) & 0xff;
  const bb = bgHex & 0xff;
  const r = Math.round(fr * a + br * (1 - a));
  const g = Math.round(fg * a + bg * (1 - a));
  const b = Math.round(fb * a + bb * (1 - a));
  return (r << 16) | (g << 8) | b;
}

function makeRedlineInput(overrides: Partial<ThrottleRedlineInput> = {}): ThrottleRedlineInput {
  return {
    heatRatio: 0.25,
    overheated: false,
    visualTimeMs: 1000,
    ...overrides,
  };
}

function makeKillHitstopInput(
  overrides: Partial<HordeKillHitstopInput> = {},
): HordeKillHitstopInput {
  return {
    activeAsherCount: 8,
    isBoss: false,
    isCrit: false,
    radius: 17,
    kind: 'crawler',
    sameTickKillCount: 1,
    ...overrides,
  };
}

function makeHitHitstopInput(overrides: Partial<HordeHitHitstopInput> = {}): HordeHitHitstopInput {
  return {
    activeAsherCount: 8,
    isCrit: false,
    armorMitigated: false,
    hardness: 0.1,
    ...overrides,
  };
}

describe('throttleRedline: 4-tier throttle, 70%-90% redline presentation, and dense-horde hitstop gating', () => {
  describe('1. Heat zones, boundary clamping, NaN safety, and zero-GC scratch reuse', () => {
    it('classifies cool, warm, redline [0.70..0.90], critical (>0.90), and overheated zones accurately', () => {
      const a11y = { flashEnabled: true, flashIntensity: 1 };

      const coolZero = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0 }), a11y);
      expect(coolZero.zone).toBe('cool');
      expect(coolZero.inRedlineZone).toBe(false);
      expect(coolZero.inCriticalZone).toBe(false);
      expect(coolZero.barFillColor).toBe(0x38bdf8);

      const coolEdge = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.449 }), a11y);
      expect(coolEdge.zone).toBe('cool');

      const warmStart = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.45 }), a11y);
      expect(warmStart.zone).toBe('warm');
      expect(warmStart.inRedlineZone).toBe(false);
      expect(warmStart.inCriticalZone).toBe(false);
      expect(warmStart.barFillColor).toBe(0xf2a649);

      const warmEnd = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.699 }), a11y);
      expect(warmEnd.zone).toBe('warm');

      const redlineMin = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: DEFAULT_REDLINE_MIN_RATIO, throttleTier: 2 }),
        a11y,
      );
      expect(redlineMin.zone).toBe('redline');
      expect(redlineMin.inRedlineZone).toBe(true);
      expect(redlineMin.inCriticalZone).toBe(false);
      expect(redlineMin.redlineBadgeText).toBe('红线 +28%');

      const redlineMax = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: DEFAULT_REDLINE_MAX_RATIO, throttleTier: 2 }),
        a11y,
      );
      expect(redlineMax.zone).toBe('redline');
      expect(redlineMax.inRedlineZone).toBe(true);
      expect(redlineMax.inCriticalZone).toBe(false);

      const criticalStart = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.901, throttleTier: 3 }),
        a11y,
      );
      expect(criticalStart.zone).toBe('critical');
      expect(criticalStart.inRedlineZone).toBe(false);
      expect(criticalStart.inCriticalZone).toBe(true);
      expect(criticalStart.barFillColor).toBe(0xf87171);
      expect(criticalStart.redlineBadgeText).toBe('临界');

      const overheated = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.8,
          overheated: true,
          throttleTier: 3,
          inRedlineZone: true,
        }),
        a11y,
      );
      expect(overheated.zone).toBe('overheated');
      expect(overheated.inRedlineZone).toBe(false);
      expect(overheated.inCriticalZone).toBe(false);
      expect(overheated.barFillColor).toBe(0xef4444);
      expect(overheated.redlineBadgeText).toBe('');
      expect(overheated.redlineGlowAlpha).toBe(0);
      expect(overheated.overdriveShimmerAlpha).toBe(0);
    });

    it('resolves all 4 throttle tiers, defaults safely without sim throttle, and honors explicit label/bonus', () => {
      const a11y = { flashEnabled: true, flashIntensity: 1 };

      const noSim = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.8 }), a11y);
      expect(noSim.hasSimThrottle).toBe(false);
      expect(noSim.tier).toBe(1);
      expect(noSim.tierLabel).toBe(THROTTLE_TIER_LABELS[1]);
      expect(noSim.turretTierColor).toBe(0xe2e8f0);
      expect(noSim.inRedlineZone).toBe(true);
      expect(noSim.redlineBadgeText).toBe('');
      expect(noSim.overdriveShimmerAlpha).toBe(0);

      const expectedTierColors = [0x7dd3fc, 0xe2e8f0, 0xfbbf24, 0xf97316] as const;
      for (let tier = 0; tier <= 3; tier += 1) {
        const state = resolveThrottleRedlineState(
          makeRedlineInput({ throttleTier: tier, heatRatio: 0.5 }),
          a11y,
        );
        expect(state.hasSimThrottle).toBe(true);
        expect(state.tier).toBe(tier);
        expect(state.tierLabel).toBe(THROTTLE_TIER_LABELS[tier]);
        expect(state.turretTierColor).toBe(expectedTierColors[tier]);
        if (tier === 3) {
          expect(state.overdriveShimmerAlpha).toBeGreaterThan(0);
          expect(state.overdriveShimmerAlpha).toBeLessThanOrEqual(0.3);
        } else {
          expect(state.overdriveShimmerAlpha).toBe(0);
        }
      }

      // Clamping out-of-range tiers and custom label / custom damage bonus
      const clampedLow = resolveThrottleRedlineState(
        makeRedlineInput({ throttleTier: -5, throttleLabel: '  节能  ' }),
        a11y,
      );
      expect(clampedLow.tier).toBe(0);
      expect(clampedLow.tierLabel).toBe('节能');

      const clampedHigh = resolveThrottleRedlineState(
        makeRedlineInput({
          throttleTier: 99,
          heatRatio: 0.82,
          redlineDamageBonus: 0.35,
        }),
        a11y,
      );
      expect(clampedHigh.tier).toBe(3);
      expect(clampedHigh.redlineBadgeText).toBe('红线 +35%');

      // Explicit inRedlineZone override when not overheated
      const explicitRedline = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.68, throttleTier: 2, inRedlineZone: true }),
        a11y,
      );
      expect(explicitRedline.inRedlineZone).toBe(true);
      expect(explicitRedline.zone).toBe('redline');
      expect(explicitRedline.redlineBadgeText).toBe('红线 +28%');

      const explicitExcluded = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.8, throttleTier: 2, inRedlineZone: false }),
        a11y,
      );
      expect(explicitExcluded.inRedlineZone).toBe(false);
      expect(explicitExcluded.zone).toBe('warm');
      expect(explicitExcluded.redlineBadgeText).toBe('');
    });

    it('clamps NaN, non-finite, and out-of-bounds values cleanly without propagating NaN', () => {
      const state = resolveThrottleRedlineState(
        {
          heatRatio: Number.NaN,
          overheated: false,
          visualTimeMs: Number.NaN,
          throttleTier: Number.NaN,
          redlineMinRatio: Number.NaN,
          redlineMaxRatio: Number.POSITIVE_INFINITY,
          redlineDamageBonus: Number.NaN,
          switchFlashElapsedMs: Number.NaN,
        },
        { flashEnabled: true, flashIntensity: Number.NaN },
      );

      expect(state.hasSimThrottle).toBe(false);
      expect(state.tier).toBe(1);
      expect(state.heatRatio).toBe(0);
      expect(state.redlineMinRatio).toBe(DEFAULT_REDLINE_MIN_RATIO);
      expect(state.redlineMaxRatio).toBe(DEFAULT_REDLINE_MAX_RATIO);
      expect(state.redlineDamageBonus).toBe(DEFAULT_REDLINE_DAMAGE_BONUS);
      expect(state.zone).toBe('cool');
      expect(Number.isFinite(state.redlineGlowAlpha)).toBe(true);
      expect(Number.isFinite(state.overdriveShimmerAlpha)).toBe(true);
      expect(Number.isFinite(state.switchFlashAlpha)).toBe(true);
      expect(state.switchFlashAlpha).toBe(0);
      expect(state.switchSteadyRimAlpha).toBe(0);

      // Inverted min/max normalizes so min <= max
      const inverted = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 1.5, redlineMinRatio: 0.92, redlineMaxRatio: 0.72 }),
        { flashEnabled: true, flashIntensity: 2.5 },
      );
      expect(inverted.heatRatio).toBe(1);
      expect(inverted.redlineMinRatio).toBe(0.72);
      expect(inverted.redlineMaxRatio).toBe(0.92);
      expect(inverted.zone).toBe('critical');
    });

    it('reuses createThrottleRedlineScratch() in-place (zero-GC) and overwrites all stale fields', () => {
      const scratch = createThrottleRedlineScratch();

      const hot = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.82,
          throttleTier: 3,
          visualTimeMs: 450,
          switchFlashElapsedMs: 30,
        }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(hot).toBe(scratch);
      expect(hot.hasSimThrottle).toBe(true);
      expect(hot.inRedlineZone).toBe(true);
      expect(hot.redlineGlowAlpha).toBeGreaterThan(0);
      expect(hot.overdriveShimmerAlpha).toBeGreaterThan(0);
      expect(hot.switchFlashAlpha).toBeGreaterThan(0);
      expect(hot.redlineBadgeText).toBe('红线 +28%');

      const cool = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.1,
          visualTimeMs: 900,
        }),
        { flashEnabled: false, flashIntensity: 1 },
        scratch,
      );
      expect(cool).toBe(scratch);
      expect(cool.hasSimThrottle).toBe(false);
      expect(cool.tier).toBe(1);
      expect(cool.zone).toBe('cool');
      expect(cool.inRedlineZone).toBe(false);
      expect(cool.redlineGlowAlpha).toBe(0);
      expect(cool.redlineSteadyBorderAlpha).toBe(0);
      expect(cool.overdriveShimmerAlpha).toBe(0);
      expect(cool.switchFlashAlpha).toBe(0);
      expect(cool.switchSteadyRimAlpha).toBe(0);
      expect(cool.redlineBadgeText).toBe('');
    });
  });

  describe('2. WCAG 2.1 SC 2.3.1 pulse safety, WCAG 1.4.11 / AA contrast, and flash accessibility', () => {
    it('keeps REDLINE_PULSE_HZ and OVERDRIVE_SHIMMER_HZ strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1)', () => {
      expect(REDLINE_PULSE_HZ).toBeGreaterThan(0);
      expect(REDLINE_PULSE_HZ).toBeLessThan(2.0);
      expect(OVERDRIVE_SHIMMER_HZ).toBeGreaterThan(0);
      expect(OVERDRIVE_SHIMMER_HZ).toBeLessThan(2.0);

      const scratch = createThrottleRedlineScratch();
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;
      const redlineSamples: number[] = [];
      const shimmerSamples: number[] = [];

      for (let s = 0; s <= sampleCount; s += 1) {
        const res = resolveThrottleRedlineState(
          makeRedlineInput({
            heatRatio: 0.8,
            throttleTier: 3,
            visualTimeMs: s * stepMs,
          }),
          { flashEnabled: true, flashIntensity: 1 },
          scratch,
        );
        expect(res.redlineGlowAlpha).toBeGreaterThanOrEqual(0);
        expect(res.redlineGlowAlpha).toBeLessThanOrEqual(0.52);
        expect(res.overdriveShimmerAlpha).toBeGreaterThanOrEqual(0);
        expect(res.overdriveShimmerAlpha).toBeLessThanOrEqual(0.3);
        redlineSamples.push(res.redlineGlowAlpha);
        shimmerSamples.push(res.overdriveShimmerAlpha);
      }

      const countLocalPeaks = (samples: readonly number[]): number => {
        let peaks = 0;
        for (let i = 1; i < samples.length - 1; i += 1) {
          const prev = samples[i - 1] ?? 0;
          const curr = samples[i] ?? 0;
          const next = samples[i + 1] ?? 0;
          if (curr > prev && curr >= next) {
            peaks += 1;
          }
        }
        return peaks;
      };

      const redlineHz = countLocalPeaks(redlineSamples) / durationSec;
      const shimmerHz = countLocalPeaks(shimmerSamples) / durationSec;

      expect(redlineHz).toBeGreaterThan(1.0);
      expect(redlineHz).toBeLessThan(2.0);
      expect(shimmerHz).toBeGreaterThan(0.8);
      expect(shimmerHz).toBeLessThan(2.0);
    });

    it('meets WCAG 1.4.11 (>= 3.0:1) for bar fills & brackets and WCAG AA (>= 4.5:1) for badge CSS', () => {
      const scenarios: ReadonlyArray<{
        readonly input: ThrottleRedlineInput;
        readonly flashEnabled: boolean;
      }> = [
        { input: makeRedlineInput({ heatRatio: 0.2, throttleTier: 0 }), flashEnabled: true },
        { input: makeRedlineInput({ heatRatio: 0.55, throttleTier: 1 }), flashEnabled: true },
        { input: makeRedlineInput({ heatRatio: 0.8, throttleTier: 2 }), flashEnabled: true },
        { input: makeRedlineInput({ heatRatio: 0.8, throttleTier: 2 }), flashEnabled: false },
        { input: makeRedlineInput({ heatRatio: 0.95, throttleTier: 3 }), flashEnabled: true },
        {
          input: makeRedlineInput({ heatRatio: 0.9, overheated: true, throttleTier: 3 }),
          flashEnabled: true,
        },
      ];

      for (const scenario of scenarios) {
        const state = resolveThrottleRedlineState(scenario.input, {
          flashEnabled: scenario.flashEnabled,
          flashIntensity: 1,
        });

        // WCAG 1.4.11 non-text contrast >= 3.0:1 vs #1f242d trough and #13161d HUD bar
        expect(wcagContrastRatio(state.barFillColor, HEAT_TROUGH_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
        expect(wcagContrastRatio(state.barFillColor, HUD_BAR_BG_HEX)).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(state.redlineBracketColor, HEAT_TROUGH_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(state.redlineBracketColor, HUD_BAR_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);

        // WCAG AA text contrast >= 4.5:1 vs #13161d HUD bar
        const badgeHex = parseCssHex(state.redlineBadgeColorCss);
        expect(wcagContrastRatio(badgeHex, HUD_BAR_BG_HEX)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('replaces pulsing glow and switch flash with steady high-contrast cues when flashEnabled is false', () => {
      const scratch = createThrottleRedlineScratch();
      const observedSteadyBorders: number[] = [];

      for (let t = 0; t <= 1200; t += 60) {
        const state = resolveThrottleRedlineState(
          makeRedlineInput({
            heatRatio: 0.8,
            throttleTier: 3,
            visualTimeMs: t,
            switchFlashElapsedMs: 45,
          }),
          { flashEnabled: false, flashIntensity: 1 },
          scratch,
        );

        expect(state.redlineGlowAlpha).toBe(0);
        expect(state.redlineSteadyBorderAlpha).toBe(0.88);
        expect(state.redlineBracketColor).toBe(0xd99226);
        expect(state.overdriveShimmerAlpha).toBe(0);
        expect(state.switchFlashAlpha).toBe(0);
        expect(state.switchSteadyRimAlpha).toBe(0.85);
        observedSteadyBorders.push(state.redlineSteadyBorderAlpha);
      }

      expect(Math.max(...observedSteadyBorders) - Math.min(...observedSteadyBorders)).toBe(0);

      // Outside the switch window, steady rim turns off cleanly
      const expired = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.8,
          throttleTier: 3,
          switchFlashElapsedMs: THROTTLE_SWITCH_FLASH_MS,
        }),
        { flashEnabled: false, flashIntensity: 1 },
      );
      expect(expired.switchSteadyRimAlpha).toBe(0);
      expect(expired.switchFlashAlpha).toBe(0);
    });

    it('scales glow, overdrive shimmer, and switch flash linearly with flashIntensity = 0.5', () => {
      const input = makeRedlineInput({
        heatRatio: 0.82,
        throttleTier: 3,
        visualTimeMs: 320,
        switchFlashElapsedMs: 60,
      });

      const full = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 1 });
      const half = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 0.5 });
      const zero = resolveThrottleRedlineState(input, { flashEnabled: true, flashIntensity: 0 });

      expect(full.redlineGlowAlpha).toBeGreaterThan(0);
      expect(half.redlineGlowAlpha).toBeCloseTo(full.redlineGlowAlpha * 0.5, 6);
      expect(zero.redlineGlowAlpha).toBe(0);

      expect(full.overdriveShimmerAlpha).toBeGreaterThan(0);
      expect(half.overdriveShimmerAlpha).toBeCloseTo(full.overdriveShimmerAlpha * 0.5, 6);
      expect(zero.overdriveShimmerAlpha).toBe(0);

      expect(full.switchFlashAlpha).toBeGreaterThan(0);
      expect(full.switchFlashAlpha).toBeLessThanOrEqual(0.65);
      expect(half.switchFlashAlpha).toBeCloseTo(full.switchFlashAlpha * 0.5, 6);
      expect(zero.switchFlashAlpha).toBe(0);

      // Linear switch flash decay from 0ms -> 90ms -> 180ms
      const start = resolveThrottleRedlineState(
        makeRedlineInput({ switchFlashElapsedMs: 0 }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      const mid = resolveThrottleRedlineState(
        makeRedlineInput({ switchFlashElapsedMs: THROTTLE_SWITCH_FLASH_MS / 2 }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      const end = resolveThrottleRedlineState(
        makeRedlineInput({ switchFlashElapsedMs: THROTTLE_SWITCH_FLASH_MS }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      expect(start.switchFlashAlpha).toBeCloseTo(0.65, 6);
      expect(mid.switchFlashAlpha).toBeCloseTo(0.325, 6);
      expect(end.switchFlashAlpha).toBe(0);
      // [R84-F7] Steady baseline rim stays active across 0%..100% while switchFlashAlpha layers on top monotonically
      expect(start.switchSteadyRimAlpha).toBe(0.85);
      expect(mid.switchSteadyRimAlpha).toBe(0.85);
      expect(end.switchSteadyRimAlpha).toBe(0);
      const cov0 = 1 - (1 - zero.switchSteadyRimAlpha) * (1 - zero.switchFlashAlpha);
      const cov50 = 1 - (1 - half.switchSteadyRimAlpha) * (1 - half.switchFlashAlpha);
      const cov100 = 1 - (1 - full.switchSteadyRimAlpha) * (1 - full.switchFlashAlpha);
      expect(cov0).toBeLessThanOrEqual(cov50);
      expect(cov50).toBeLessThanOrEqual(cov100);
      expect(cov100).toBeGreaterThan(cov0);
    });
  });

  describe('3. Non-occluding bottom-bar throttle controls layout & hit-testing', () => {
    it('places down/badge/up cleanly between heat bar (x<=238) and AUDIO_PILL (x>=382) below y=906', () => {
      const { down, badge, up } = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
      const heatBarEndX = 238;
      const audioPillStartX = 382;
      const bottomHudStartY = 906;

      for (const rect of [down, badge, up]) {
        expect(rect.x).toBeGreaterThan(heatBarEndX);
        expect(rect.x + rect.w).toBeLessThan(audioPillStartX);
        expect(rect.y).toBeGreaterThanOrEqual(bottomHudStartY);
        expect(rect.w).toBeGreaterThan(0);
        expect(rect.h).toBeGreaterThan(0);
      }

      // Strictly ordered with non-overlapping horizontal gaps
      expect(down.x + down.w).toBeLessThan(badge.x);
      expect(badge.x + badge.w).toBeLessThan(up.x);
    });

    it('hit-tests down/up inclusive corners and edges while rejecting badge, outside, and NaN points', () => {
      const { down, badge, up } = DEFAULT_THROTTLE_CONTROLS_LAYOUT;

      // Inclusive corners of down
      expect(hitTestThrottleControl(down.x, down.y)).toBe('down');
      expect(hitTestThrottleControl(down.x + down.w, down.y)).toBe('down');
      expect(hitTestThrottleControl(down.x, down.y + down.h)).toBe('down');
      expect(hitTestThrottleControl(down.x + down.w, down.y + down.h)).toBe('down');

      // Inclusive corners of up
      expect(hitTestThrottleControl(up.x, up.y)).toBe('up');
      expect(hitTestThrottleControl(up.x + up.w, up.y)).toBe('up');
      expect(hitTestThrottleControl(up.x, up.y + up.h)).toBe('up');
      expect(hitTestThrottleControl(up.x + up.w, up.y + up.h)).toBe('up');

      // Just outside edges and inside non-interactive badge / neighboring HUD elements
      expect(hitTestThrottleControl(down.x - 0.5, down.y + 10)).toBeNull();
      expect(hitTestThrottleControl(down.x + down.w + 0.5, down.y + 10)).toBeNull();
      expect(hitTestThrottleControl(badge.x + badge.w * 0.5, badge.y + badge.h * 0.5)).toBeNull();
      expect(hitTestThrottleControl(up.x - 0.5, up.y + 10)).toBeNull();
      expect(hitTestThrottleControl(up.x + up.w + 0.5, up.y + 10)).toBeNull();
      expect(hitTestThrottleControl(up.x + 10, up.y - 0.5)).toBeNull();
      expect(hitTestThrottleControl(up.x + 10, up.y + up.h + 0.5)).toBeNull();
      expect(hitTestThrottleControl(200, 930)).toBeNull();
      expect(hitTestThrottleControl(390, 930)).toBeNull();
      expect(hitTestThrottleControl(270, 500)).toBeNull();

      // NaN / Infinity safety
      expect(hitTestThrottleControl(Number.NaN, 930)).toBeNull();
      expect(hitTestThrottleControl(260, Number.NaN)).toBeNull();
      expect(hitTestThrottleControl(Number.POSITIVE_INFINITY, 930)).toBeNull();
      expect(hitTestThrottleControl(260, Number.NEGATIVE_INFINITY)).toBeNull();
    });
  });

  describe('4. Forward-compatible sim duck-typed reader (readOptionalTurretThrottle)', () => {
    it('returns null for current sim turret snapshots without throttleTier and for invalid inputs', () => {
      const legacySimTurret = {
        x: 270,
        y: 860,
        aimAngle: -Math.PI / 2,
        heat: 42,
        maxHeat: 100,
        overheated: false,
      };

      expect(readOptionalTurretThrottle(legacySimTurret)).toBeNull();
      expect(readOptionalTurretThrottle(null)).toBeNull();
      expect(readOptionalTurretThrottle(undefined)).toBeNull();
      expect(readOptionalTurretThrottle(123)).toBeNull();
      expect(readOptionalTurretThrottle('turret')).toBeNull();
      expect(readOptionalTurretThrottle([])).toBeNull();
      expect(readOptionalTurretThrottle({ throttleTier: Number.NaN })).toBeNull();
      expect(readOptionalTurretThrottle({ throttleTier: Number.POSITIVE_INFINITY })).toBeNull();
      expect(readOptionalTurretThrottle({ throttleTier: '2' })).toBeNull();
    });

    it('extracts and clamps optional throttle fields cleanly and supports zero-GC out reuse', () => {
      const extracted = readOptionalTurretThrottle({
        x: 270,
        y: 860,
        throttleTier: 2,
        throttleLabel: '急射',
        inRedlineZone: true,
        redlineMinRatio: 0.7,
        redlineMaxRatio: 0.9,
        redlineDamageBonus: 0.28,
      });

      expect(extracted).toEqual({
        throttleTier: 2,
        throttleLabel: '急射',
        inRedlineZone: true,
        redlineMinRatio: 0.7,
        redlineMaxRatio: 0.9,
        redlineDamageBonus: 0.28,
      });

      const clamped = readOptionalTurretThrottle({
        throttleTier: 7,
        throttleLabel: '   ',
        inRedlineZone: 'yes',
        redlineMinRatio: -0.3,
        redlineMaxRatio: 1.4,
        redlineDamageBonus: -0.5,
      });
      expect(clamped).toEqual({
        throttleTier: 3,
        redlineMinRatio: 0,
        redlineMaxRatio: 1,
        redlineDamageBonus: 0,
      });

      // Reuse out scratch and confirm absent optional fields are cleared
      const out: MutableOptionalSimThrottleFields = {};
      const first = readOptionalTurretThrottle(
        {
          throttleTier: 3,
          throttleLabel: '超频',
          inRedlineZone: true,
          redlineMinRatio: 0.72,
          redlineMaxRatio: 0.88,
          redlineDamageBonus: 0.3,
        },
        out,
      );
      expect(first).toBe(out);
      expect(first?.throttleLabel).toBe('超频');

      const second = readOptionalTurretThrottle({ throttleTier: 0 }, out);
      expect(second).toBe(out);
      expect(second?.throttleTier).toBe(0);
      expect(second?.throttleLabel).toBeUndefined();
      expect(second?.inRedlineZone).toBeUndefined();
      expect(second?.redlineMinRatio).toBeUndefined();
      expect(second?.redlineMaxRatio).toBeUndefined();
      expect(second?.redlineDamageBonus).toBeUndefined();
    });
  });

  describe('5. Dense-horde hitstop gating (resolveHordeKillHitstopKind & resolveHordeHitHitstopKind)', () => {
    it('preserves 100% sparse hitstop feel below activeAsherCount < 16', () => {
      expect(HORDE_HITSTOP_DENSE_THRESHOLD).toBe(16);

      for (const count of [0, 1, 10, HORDE_HITSTOP_DENSE_THRESHOLD - 1]) {
        expect(
          resolveHordeKillHitstopKind(makeKillHitstopInput({ activeAsherCount: count })),
        ).toBe('kill');
        expect(
          resolveHordeKillHitstopKind(
            makeKillHitstopInput({ activeAsherCount: count, isBoss: true }),
          ),
        ).toBe('boss_kill');

        expect(resolveHordeHitHitstopKind(makeHitHitstopInput({ activeAsherCount: count }))).toBe(
          'normal',
        );
        expect(
          resolveHordeHitHitstopKind(
            makeHitHitstopInput({ activeAsherCount: count, armorMitigated: true }),
          ),
        ).toBe('armored');
        expect(
          resolveHordeHitHitstopKind(makeHitHitstopInput({ activeAsherCount: count, isCrit: true })),
        ).toBe('crit');
      }
    });

    it('gates routine grunt kills in dense hordes (>=16) while preserving boss, crit, multi-kill, and elite kills', () => {
      // Routine grunts suppressed at activeAsherCount >= 16
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: HORDE_HITSTOP_DENSE_THRESHOLD,
            kind: 'crawler',
            radius: HORDE_ELITE_RADIUS_PX - 1,
            sameTickKillCount: HORDE_MULTIKILL_THRESHOLD - 1,
          }),
        ),
      ).toBeNull();

      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: 80,
            kind: 'sprinter',
            radius: 15,
            sameTickKillCount: 1,
          }),
        ),
      ).toBeNull();

      // Boss always gets 'boss_kill'
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: 120,
            isBoss: true,
            isCrit: false,
            radius: 12,
            kind: 'crawler',
            sameTickKillCount: 1,
          }),
        ),
      ).toBe('boss_kill');

      // Crit kill in dense horde -> 'kill'
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({ activeAsherCount: 64, isCrit: true }),
        ),
      ).toBe('kill');

      // Multi-kill (>= 3) in dense horde -> 'kill'
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: 64,
            sameTickKillCount: HORDE_MULTIKILL_THRESHOLD,
          }),
        ),
      ).toBe('kill');

      // Large elite radius (>= 21px) in dense horde -> 'kill'
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: 64,
            radius: HORDE_ELITE_RADIUS_PX,
          }),
        ),
      ).toBe('kill');

      // Elite & Tidebringer kinds in dense horde -> 'kill'
      for (const eliteKind of [
        'slag-carapace',
        'armored',
        'warden',
        'tidebringer-maw',
        'tidebringer-colossus',
      ]) {
        expect(
          resolveHordeKillHitstopKind(
            makeKillHitstopInput({
              activeAsherCount: 64,
              kind: eliteKind,
              radius: 16,
              sameTickKillCount: 1,
            }),
          ),
        ).toBe('kill');
      }
    });

    it('gates routine grunt hits in dense hordes (>=16) while preserving crit, armor-mitigated, and elite-hardness hits', () => {
      // Routine soft hits suppressed in dense horde
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: HORDE_HITSTOP_DENSE_THRESHOLD,
            hardness: HORDE_ELITE_HARDNESS - 0.01,
          }),
        ),
      ).toBeNull();

      // High-hardness elite hits trigger 'armored'
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: 50,
            hardness: HORDE_ELITE_HARDNESS,
          }),
        ),
      ).toBe('armored');

      // Armor-mitigated hits always trigger 'armored'
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: 100,
            armorMitigated: true,
            hardness: 0.1,
          }),
        ),
      ).toBe('armored');

      // Crits always trigger 'crit' (takes precedence over armorMitigated)
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: 100,
            isCrit: true,
            armorMitigated: true,
            hardness: 0.8,
          }),
        ),
      ).toBe('crit');

      // NaN safety
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: Number.NaN,
            radius: Number.NaN,
            sameTickKillCount: Number.NaN,
          }),
        ),
      ).toBe('kill');
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: 30,
            hardness: Number.NaN,
          }),
        ),
      ).toBeNull();

      // [Audit P2-1] Real elites (radius=20 armored ash_armored, fissure-husk, ember-spitter) keep kill hitstop in dense hordes
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({ activeAsherCount: 50, radius: 20, kind: 'ash_armored', isCrit: false }),
        ),
      ).toBe('kill');
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({ activeAsherCount: 50, radius: 15, kind: 'fissure-husk', isCrit: false }),
        ),
      ).toBe('kill');
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({ activeAsherCount: 50, radius: 14, kind: 'ember-spitter', isCrit: false }),
        ),
      ).toBe('kill');
    });
  });

  describe('6. Peripheral barrel thermal glow, imminent-overheat danger zone, and dark-turret accessibility', () => {
    it('keeps barrelGlowAlpha === 0 below 45% heat and ramps smoothly across 55% -> 78% -> 94% -> overheated capped <= 0.68', () => {
      expect(BARREL_GLOW_START_RATIO).toBe(0.45);
      expect(BARREL_GLOW_MAX_ALPHA).toBe(0.68);
      expect(TURRET_DARK_BG_HEX).toBe(DARK_TURRET_BG_HEX);

      const a11yFull = { flashEnabled: true, flashIntensity: 1 };
      const a11ySteady = { flashEnabled: false, flashIntensity: 1 };

      // Strictly 0 below 45% heat (both flash and steady)
      for (const lowHeat of [0, 0.2, 0.44, 0.449]) {
        const sFlash: ThrottleRedlineRenderState = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: lowHeat, visualTimeMs: 250 }),
          a11yFull,
        );
        const sSteady = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: lowHeat, visualTimeMs: 250 }),
          a11ySteady,
        );
        expect(sFlash.barrelGlowAlpha).toBe(0);
        expect(sSteady.barrelGlowAlpha).toBe(0);
        expect(sFlash.inDangerZone).toBe(false);
        expect(sFlash.dangerBorderAlpha).toBe(0);
        expect(sSteady.dangerBorderAlpha).toBe(0);
      }

      // Smooth progression across 55% -> 78% -> 94% -> overheated at multiple pulse phases
      for (const tMs of [0, 140, 285, 430, 570]) {
        const s55 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.55, visualTimeMs: tMs }),
          a11yFull,
        );
        const s78 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.78, visualTimeMs: tMs }),
          a11yFull,
        );
        const s94 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.94, visualTimeMs: tMs }),
          a11yFull,
        );
        const sOver = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 1.0, overheated: true, visualTimeMs: tMs }),
          a11yFull,
        );

        expect(s55.barrelGlowColor).toBe(0xf59e2f);
        expect(s78.barrelGlowColor).toBe(0xff7c48);
        expect(s94.barrelGlowColor).toBe(0xfb923c);
        expect(sOver.barrelGlowColor).toBe(0xff8484);

        expect(s55.inDangerZone).toBe(false);
        expect(s78.inDangerZone).toBe(false);
        expect(s94.inDangerZone).toBe(true);
        expect(sOver.inDangerZone).toBe(false);

        expect(s55.barrelGlowAlpha).toBeGreaterThan(0);
        expect(s78.barrelGlowAlpha).toBeGreaterThan(s55.barrelGlowAlpha);
        expect(s94.barrelGlowAlpha).toBeGreaterThan(s78.barrelGlowAlpha);
        expect(sOver.barrelGlowAlpha).toBeGreaterThan(s94.barrelGlowAlpha);
        expect(sOver.barrelGlowAlpha).toBeLessThanOrEqual(BARREL_GLOW_MAX_ALPHA);

        // Steady non-flash progression also strictly monotonic
        const st55 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.55, visualTimeMs: tMs }),
          a11ySteady,
        );
        const st78 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.78, visualTimeMs: tMs }),
          a11ySteady,
        );
        const st94 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.94, visualTimeMs: tMs }),
          a11ySteady,
        );
        const stOver = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 1.0, overheated: true, visualTimeMs: tMs }),
          a11ySteady,
        );

        expect(st55.barrelGlowAlpha).toBeGreaterThan(0);
        expect(st78.barrelGlowAlpha).toBeGreaterThan(st55.barrelGlowAlpha);
        expect(st94.barrelGlowAlpha).toBeGreaterThan(st78.barrelGlowAlpha);
        expect(stOver.barrelGlowAlpha).toBeGreaterThan(st94.barrelGlowAlpha);
        expect(stOver.barrelGlowAlpha).toBeLessThanOrEqual(BARREL_GLOW_MAX_ALPHA);
      }

      // Fine-grained 1% heat sweep from 45% -> 100% is strictly monotonic
      let prevAlpha = 0;
      for (let pct = 45; pct <= 100; pct += 1) {
        const res = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: pct / 100, visualTimeMs: 143 }),
          a11yFull,
        );
        expect(res.barrelGlowAlpha).toBeGreaterThanOrEqual(prevAlpha);
        expect(res.barrelGlowAlpha).toBeLessThanOrEqual(BARREL_GLOW_MAX_ALPHA);
        prevAlpha = res.barrelGlowAlpha;
      }

      // [R160-4 Option A] Exact inDangerZone boundary at redlineMaxRatio (strict > 0.90, unified with sim/critical/flash/audio)
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.899 }), a11yFull).inDangerZone,
      ).toBe(false);
      const atBoundary = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: DEFAULT_REDLINE_MAX_RATIO }),
        a11yFull,
      );
      expect(atBoundary.inDangerZone).toBe(false);
      expect(atBoundary.dangerBorderAlpha).toBe(0);
      const pastBoundary = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: DEFAULT_REDLINE_MAX_RATIO + 0.001 }),
        a11yFull,
      );
      expect(pastBoundary.inDangerZone).toBe(true);
      expect(pastBoundary.dangerBorderAlpha).toBeGreaterThan(0);
      expect(pastBoundary.barrelGlowColor).toBe(0xfb923c);
    });

    it('enforces strict luminance monotonicity lum(0%) <= lum(50%) <= lum(100%) and WCAG >= 3.0:1 over #1c212b', () => {
      const a11yOff = { flashEnabled: false, flashIntensity: 0 };
      const a11yZeroIntensity = { flashEnabled: true, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      const heatCases: ReadonlyArray<{ readonly heatRatio: number; readonly overheated: boolean }> = [
        { heatRatio: 0.55, overheated: false },
        { heatRatio: 0.78, overheated: false },
        { heatRatio: 0.9, overheated: false },
        { heatRatio: 0.94, overheated: false },
        { heatRatio: 1.0, overheated: false },
        { heatRatio: 0.9, overheated: true },
        { heatRatio: 1.0, overheated: true },
      ];

      for (const hc of heatCases) {
        for (let tMs = 0; tMs <= 800; tMs += 40) {
          const inp = makeRedlineInput({
            heatRatio: hc.heatRatio,
            overheated: hc.overheated,
            visualTimeMs: tMs,
          });
          const sOff = resolveThrottleRedlineState(inp, a11yOff);
          const sZero = resolveThrottleRedlineState(inp, a11yZeroIntensity);
          const s50 = resolveThrottleRedlineState(inp, a11y50);
          const s100 = resolveThrottleRedlineState(inp, a11y100);

          // flashEnabled: false and flashIntensity: 0 share identical safe steady cues
          expect(sOff.barrelGlowColor).toBe(sZero.barrelGlowColor);
          expect(sOff.barrelGlowAlpha).toBe(sZero.barrelGlowAlpha);
          expect(sOff.dangerBorderColor).toBe(sZero.dangerBorderColor);
          expect(sOff.dangerBorderAlpha).toBe(sZero.dangerBorderAlpha);

          // Muted non-flash colors differ from full flash colors
          expect(sOff.barrelGlowColor).not.toBe(s100.barrelGlowColor);

          // Strict luminance monotonicity for barrelGlow blended over #1c212b
          const glowLum0 = relativeLuminance(
            blendOverBg(sOff.barrelGlowColor, sOff.barrelGlowAlpha, DARK_TURRET_BG_HEX),
          );
          const glowLum50 = relativeLuminance(
            blendOverBg(s50.barrelGlowColor, s50.barrelGlowAlpha, DARK_TURRET_BG_HEX),
          );
          const glowLum100 = relativeLuminance(
            blendOverBg(s100.barrelGlowColor, s100.barrelGlowAlpha, DARK_TURRET_BG_HEX),
          );
          expect(glowLum50).toBeGreaterThanOrEqual(glowLum0);
          expect(glowLum100).toBeGreaterThanOrEqual(glowLum50);
          expect(s50.barrelGlowAlpha).toBeGreaterThanOrEqual(sOff.barrelGlowAlpha);
          expect(s100.barrelGlowAlpha).toBeGreaterThanOrEqual(s50.barrelGlowAlpha);

          // Raw barrel glow & danger border colors always satisfy WCAG >= 3.0:1 vs #1c212b
          expect(wcagContrastRatio(sOff.barrelGlowColor, DARK_TURRET_BG_HEX)).toBeGreaterThanOrEqual(
            3.0,
          );
          expect(
            wcagContrastRatio(s100.barrelGlowColor, DARK_TURRET_BG_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            wcagContrastRatio(sOff.dangerBorderColor, DARK_TURRET_BG_HEX),
          ).toBeGreaterThanOrEqual(3.0);
          expect(
            wcagContrastRatio(s100.dangerBorderColor, DARK_TURRET_BG_HEX),
          ).toBeGreaterThanOrEqual(3.0);

          // Strict luminance monotonicity & blended WCAG >= 3.0:1 for active dangerBorder even at 0% flash
          const borderLum0 = relativeLuminance(
            blendOverBg(sOff.dangerBorderColor, sOff.dangerBorderAlpha, DARK_TURRET_BG_HEX),
          );
          const borderLum50 = relativeLuminance(
            blendOverBg(s50.dangerBorderColor, s50.dangerBorderAlpha, DARK_TURRET_BG_HEX),
          );
          const borderLum100 = relativeLuminance(
            blendOverBg(s100.dangerBorderColor, s100.dangerBorderAlpha, DARK_TURRET_BG_HEX),
          );
          expect(borderLum50).toBeGreaterThanOrEqual(borderLum0);
          expect(borderLum100).toBeGreaterThanOrEqual(borderLum50);
          expect(s50.dangerBorderAlpha).toBeGreaterThanOrEqual(sOff.dangerBorderAlpha);
          expect(s100.dangerBorderAlpha).toBeGreaterThanOrEqual(s50.dangerBorderAlpha);

          if (hc.overheated || hc.heatRatio > DEFAULT_REDLINE_MAX_RATIO) {
            expect(sOff.dangerBorderAlpha).toBeGreaterThan(0);
            expect(
              wcagContrastRatio(
                blendOverBg(sOff.dangerBorderColor, sOff.dangerBorderAlpha, DARK_TURRET_BG_HEX),
                DARK_TURRET_BG_HEX,
              ),
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(
                blendOverBg(s50.dangerBorderColor, s50.dangerBorderAlpha, DARK_TURRET_BG_HEX),
                DARK_TURRET_BG_HEX,
              ),
            ).toBeGreaterThanOrEqual(3.0);
            expect(
              wcagContrastRatio(
                blendOverBg(s100.dangerBorderColor, s100.dangerBorderAlpha, DARK_TURRET_BG_HEX),
                DARK_TURRET_BG_HEX,
              ),
            ).toBeGreaterThanOrEqual(3.0);
          } else {
            expect(sOff.dangerBorderAlpha).toBe(0);
            expect(s100.dangerBorderAlpha).toBe(0);
          }
        }
      }
    });

    it('keeps barrel glow & danger border pulse strictly < 2 Hz (WCAG 2.1 SC 2.3.1) and steady when flashEnabled is false', () => {
      expect(BARREL_GLOW_PULSE_HZ).toBeGreaterThan(0);
      expect(BARREL_GLOW_PULSE_HZ).toBeLessThan(2.0);

      const scratch = createThrottleRedlineScratch();
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;

      const countLocalPeaks = (samples: readonly number[]): number => {
        let peaks = 0;
        for (let i = 1; i < samples.length - 1; i += 1) {
          const prev = samples[i - 1] ?? 0;
          const curr = samples[i] ?? 0;
          const next = samples[i + 1] ?? 0;
          if (curr > prev && curr >= next) {
            peaks += 1;
          }
        }
        return peaks;
      };

      const redlineGlowSamples: number[] = [];
      const dangerGlowSamples: number[] = [];
      const dangerBorderSamples: number[] = [];
      const steadyGlowSamples: number[] = [];
      const steadyBorderSamples: number[] = [];

      for (let s = 0; s <= sampleCount; s += 1) {
        const tMs = s * stepMs;
        const rl = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.78, visualTimeMs: tMs }),
          { flashEnabled: true, flashIntensity: 1 },
          scratch,
        );
        redlineGlowSamples.push(rl.barrelGlowAlpha);

        const dg = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.94, visualTimeMs: tMs }),
          { flashEnabled: true, flashIntensity: 1 },
          scratch,
        );
        dangerGlowSamples.push(dg.barrelGlowAlpha);
        dangerBorderSamples.push(dg.dangerBorderAlpha);

        const st = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.94, visualTimeMs: tMs }),
          { flashEnabled: false, flashIntensity: 1 },
          scratch,
        );
        steadyGlowSamples.push(st.barrelGlowAlpha);
        steadyBorderSamples.push(st.dangerBorderAlpha);
      }

      const redlineHz = countLocalPeaks(redlineGlowSamples) / durationSec;
      const dangerGlowHz = countLocalPeaks(dangerGlowSamples) / durationSec;
      const dangerBorderHz = countLocalPeaks(dangerBorderSamples) / durationSec;

      expect(redlineHz).toBeGreaterThan(1.0);
      expect(redlineHz).toBeLessThan(2.0);
      expect(dangerGlowHz).toBeGreaterThan(1.0);
      expect(dangerGlowHz).toBeLessThan(2.0);
      expect(dangerBorderHz).toBeGreaterThan(1.0);
      expect(dangerBorderHz).toBeLessThan(2.0);

      // Completely steady (zero variance) when flashEnabled is false
      expect(Math.max(...steadyGlowSamples) - Math.min(...steadyGlowSamples)).toBe(0);
      expect(Math.max(...steadyBorderSamples) - Math.min(...steadyBorderSamples)).toBe(0);
    });

    it('reuses scratch struct in-place (zero-GC) and clears danger/glow fields cleanly on cooldown', () => {
      const scratch = createThrottleRedlineScratch();

      const danger = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.95, visualTimeMs: 300 }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(danger).toBe(scratch);
      expect(danger.inDangerZone).toBe(true);
      expect(danger.barrelGlowColor).toBe(0xfb923c);
      expect(danger.barrelGlowAlpha).toBeGreaterThan(0.55);
      expect(danger.dangerBorderAlpha).toBeGreaterThan(0.8);

      const cool = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.2, visualTimeMs: 600 }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(cool).toBe(scratch);
      expect(cool.inDangerZone).toBe(false);
      expect(cool.barrelGlowAlpha).toBe(0);
      expect(cool.dangerBorderAlpha).toBe(0);
      expect(cool.barrelGlowColor).toBe(0xf59e2f);
    });
  });

  describe('7. Heat trend indicator, turret cap thermal LED, and turret-adjacent compact tier pill tag', () => {
    it('classifies heatTrend across deadband (-1.5..+1.5), rising, cooling, overheated, NaN, and cold-idle suppression', () => {
      expect(HEAT_TREND_DEADBAND_PER_SEC).toBe(1.5);
      expect(HEAT_TREND_IDLE_HEAT_RATIO).toBe(0.01);

      const a11y = { flashEnabled: true, flashIntensity: 1 };

      // Deadband edges & interior -> 'steady'
      for (const delta of [-1.5, -0.5, 0, 0.5, 1.5]) {
        const warmSteady = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.5, heatDeltaPerSec: delta }),
          a11y,
        );
        const trend: HeatTrendKind = warmSteady.heatTrend;
        const symbol: HeatTrendSymbol = warmSteady.heatTrendSymbol;
        expect(trend).toBe('steady');
        expect(symbol).toBe('◆');
        expect(warmSteady.heatTrendColor).toBe(0xcbd5e1);
        expect(warmSteady.heatTrendColorCss).toBe('#cbd5e1');
      }

      // Steady in redline uses distinct gold highlight
      const redlineSteady = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.8, heatDeltaPerSec: 0 }),
        a11y,
      );
      expect(redlineSteady.heatTrend).toBe('steady');
      expect(redlineSteady.heatTrendSymbol).toBe('◆');
      expect(redlineSteady.heatTrendColor).toBe(0xfde047);
      expect(redlineSteady.heatTrendColorCss).toBe('#fde047');

      // Rising just past +1.5 deadband in cool/warm/redline -> warm orange
      const risingCool = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0, heatDeltaPerSec: 1.51 }),
        a11y,
      );
      expect(risingCool.heatTrend).toBe('rising');
      expect(risingCool.heatTrendSymbol).toBe('▲');
      expect(risingCool.heatTrendColor).toBe(0xfb923c);
      expect(risingCool.heatTrendColorCss).toBe('#fb923c');

      const risingRedline = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.82, heatDeltaPerSec: 6 }),
        a11y,
      );
      expect(risingRedline.heatTrend).toBe('rising');
      expect(risingRedline.heatTrendSymbol).toBe('▲');
      expect(risingRedline.heatTrendColor).toBe(0xfb923c);
      expect(risingRedline.heatTrendColorCss).toBe('#fb923c');

      // [R160-4 Option A] Exact 0.90 stays redline orange; strictly > 90% enters danger/critical red
      const risingRedlineTop = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.9, heatDeltaPerSec: 2.0 }),
        a11y,
      );
      expect(risingRedlineTop.heatTrend).toBe('rising');
      expect(risingRedlineTop.heatTrendSymbol).toBe('▲');
      expect(risingRedlineTop.heatTrendColor).toBe(0xfb923c);
      expect(risingRedlineTop.heatTrendColorCss).toBe('#fb923c');

      const risingDangerEdge = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.901, heatDeltaPerSec: 2.0 }),
        a11y,
      );
      expect(risingDangerEdge.heatTrend).toBe('rising');
      expect(risingDangerEdge.heatTrendSymbol).toBe('▲');
      expect(risingDangerEdge.heatTrendColor).toBe(0xf87171);
      expect(risingDangerEdge.heatTrendColorCss).toBe('#f87171');

      const risingCritical = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.95, heatDeltaPerSec: 8 }),
        a11y,
      );
      expect(risingCritical.heatTrend).toBe('rising');
      expect(risingCritical.heatTrendSymbol).toBe('▲');
      expect(risingCritical.heatTrendColor).toBe(0xf87171);
      expect(risingCritical.heatTrendColorCss).toBe('#f87171');

      // Cooling just past -1.5 deadband -> crisp cyan
      const cooling = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.6, heatDeltaPerSec: -1.51 }),
        a11y,
      );
      expect(cooling.heatTrend).toBe('cooling');
      expect(cooling.heatTrendSymbol).toBe('▼');
      expect(cooling.heatTrendColor).toBe(0x7dd3fc);
      expect(cooling.heatTrendColorCss).toBe('#7dd3fc');

      // Overheated ALWAYS forces 'cooling' even when heatDeltaPerSec is positive or omitted
      for (const delta of [undefined, 0, 12, -20]) {
        const overheated = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.85, overheated: true, heatDeltaPerSec: delta }),
          a11y,
        );
        expect(overheated.heatTrend).toBe('cooling');
        expect(overheated.heatTrendSymbol).toBe('▼');
        expect(overheated.heatTrendColor).toBe(0x7dd3fc);
        expect(overheated.heatTrendColorCss).toBe('#7dd3fc');
      }

      // Cold-idle suppression: heatTrendSymbol === '' when !overheated && heatRatio <= 0.01 && steady
      for (const ratio of [0, 0.005, 0.01]) {
        const coldIdle = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: ratio, heatDeltaPerSec: 0 }),
          a11y,
        );
        expect(coldIdle.heatTrend).toBe('steady');
        expect(coldIdle.heatTrendSymbol).toBe('');
      }

      // Just above 0.01 steady shows '◆'; cold gun actively cooling or overheated still shows '▼'
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.011, heatDeltaPerSec: 0 }), a11y)
          .heatTrendSymbol,
      ).toBe('◆');
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0, heatDeltaPerSec: -4 }), a11y)
          .heatTrendSymbol,
      ).toBe('▼');
      expect(
        resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0, overheated: true, heatDeltaPerSec: 0 }),
          a11y,
        ).heatTrendSymbol,
      ).toBe('▼');

      // Omitted / NaN / non-finite heatDeltaPerSec defaults cleanly to 0 ('steady')
      for (const badDelta of [
        undefined,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        const safe = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.4, heatDeltaPerSec: badDelta }),
          a11y,
        );
        expect(safe.heatTrend).toBe('steady');
        expect(safe.heatTrendSymbol).toBe('◆');
      }
    });

    it('meets WCAG 1.4.3 (>= 4.5:1) for all heatTrendColorCss and turretTagColorCss over #0d1015 and #181c23', () => {
      const a11y = { flashEnabled: true, flashIntensity: 1 };
      const scenarios: ReadonlyArray<ThrottleRedlineInput> = [
        makeRedlineInput({ heatRatio: 0.0, heatDeltaPerSec: 0 }),
        makeRedlineInput({ heatRatio: 0.3, heatDeltaPerSec: 0, throttleTier: 0 }),
        makeRedlineInput({ heatRatio: 0.55, heatDeltaPerSec: 5, throttleTier: 1 }),
        makeRedlineInput({ heatRatio: 0.8, heatDeltaPerSec: 0, throttleTier: 2 }),
        makeRedlineInput({ heatRatio: 0.8, heatDeltaPerSec: 4, throttleTier: 2 }),
        makeRedlineInput({ heatRatio: 0.94, heatDeltaPerSec: 4, throttleTier: 3 }),
        makeRedlineInput({ heatRatio: 0.65, heatDeltaPerSec: -8, throttleTier: 0 }),
        makeRedlineInput({ heatRatio: 0.9, overheated: true, heatDeltaPerSec: 0, throttleTier: 3 }),
      ];

      for (const input of scenarios) {
        const state = resolveThrottleRedlineState(input, a11y);

        const trendHex = parseCssHex(state.heatTrendColorCss);
        expect(trendHex).toBe(state.heatTrendColor);
        expect(wcagContrastRatio(trendHex, BOTTOM_HUD_BG_HEX)).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(trendHex, TURRET_BUNKER_BG_HEX)).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(trendHex, HUD_BAR_BG_HEX)).toBeGreaterThanOrEqual(4.5);

        const tagHex = parseCssHex(state.turretTagColorCss);
        expect(wcagContrastRatio(tagHex, BOTTOM_HUD_BG_HEX)).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(tagHex, TURRET_BUNKER_BG_HEX)).toBeGreaterThanOrEqual(4.5);
        expect(wcagContrastRatio(tagHex, HUD_BAR_BG_HEX)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('progresses turretLedColor across cool/warm/redline/danger/overheated with lum(0%) <= lum(50%) <= lum(100%)', () => {
      const a11yOff = { flashEnabled: false, flashIntensity: 0 };
      const a11yZeroIntensity = { flashEnabled: true, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      const cases: ReadonlyArray<{
        readonly label: string;
        readonly input: ThrottleRedlineInput;
        readonly expectedFlash: number;
        readonly expectedSteady: number;
      }> = [
        {
          label: 'cool (0%)',
          input: makeRedlineInput({ heatRatio: 0 }),
          expectedFlash: 0x38bdf8,
          expectedSteady: 0x38bdf8,
        },
        {
          label: 'cool (44.9%)',
          input: makeRedlineInput({ heatRatio: 0.449 }),
          expectedFlash: 0x38bdf8,
          expectedSteady: 0x38bdf8,
        },
        {
          label: 'warm (45%)',
          input: makeRedlineInput({ heatRatio: 0.45 }),
          expectedFlash: 0xf59e0b,
          expectedSteady: 0xf59e0b,
        },
        {
          label: 'warm (69.9%)',
          input: makeRedlineInput({ heatRatio: 0.699 }),
          expectedFlash: 0xf59e0b,
          expectedSteady: 0xf59e0b,
        },
        {
          label: 'redline (70%)',
          input: makeRedlineInput({ heatRatio: 0.7 }),
          expectedFlash: 0xfde047,
          expectedSteady: 0xfbbf24,
        },
        {
          label: 'redline (89.9%)',
          input: makeRedlineInput({ heatRatio: 0.899 }),
          expectedFlash: 0xfde047,
          expectedSteady: 0xfbbf24,
        },
        {
          label: 'redline top (90.0%)',
          input: makeRedlineInput({ heatRatio: 0.9 }),
          expectedFlash: 0xfde047,
          expectedSteady: 0xfbbf24,
        },
        {
          label: 'danger (90.1%)',
          input: makeRedlineInput({ heatRatio: 0.901 }),
          expectedFlash: 0xfb923c,
          expectedSteady: 0xe66a2e,
        },
        {
          label: 'danger (96%)',
          input: makeRedlineInput({ heatRatio: 0.96 }),
          expectedFlash: 0xfb923c,
          expectedSteady: 0xe66a2e,
        },
        {
          label: 'overheated',
          input: makeRedlineInput({ heatRatio: 0.95, overheated: true }),
          expectedFlash: 0xf87171,
          expectedSteady: 0xe05d52,
        },
      ];

      for (const tc of cases) {
        const sOff = resolveThrottleRedlineState(tc.input, a11yOff);
        const sZero = resolveThrottleRedlineState(tc.input, a11yZeroIntensity);
        const s50 = resolveThrottleRedlineState(tc.input, a11y50);
        const s100 = resolveThrottleRedlineState(tc.input, a11y100);

        expect(sOff.turretLedColor).toBe(tc.expectedSteady);
        expect(sZero.turretLedColor).toBe(tc.expectedSteady);
        // [R76-F4] Smooth 0%->100% color interpolation replaces the old 0%->1% binary snap to expectedFlash
        const expectedMid50 =
          ((Math.round((((tc.expectedSteady >>> 16) & 0xff) + ((tc.expectedFlash >>> 16) & 0xff)) * 0.5) &
            0xff) <<
            16) |
          ((Math.round((((tc.expectedSteady >>> 8) & 0xff) + ((tc.expectedFlash >>> 8) & 0xff)) * 0.5) &
            0xff) <<
            8) |
          (Math.round(((tc.expectedSteady & 0xff) + (tc.expectedFlash & 0xff)) * 0.5) & 0xff);
        expect(s50.turretLedColor).toBe(expectedMid50);
        expect(s100.turretLedColor).toBe(tc.expectedFlash);

        // Strict luminance monotonicity lum(0%) <= lum(50%) <= lum(100%)
        const lum0 = relativeLuminance(sOff.turretLedColor);
        const lum50 = relativeLuminance(s50.turretLedColor);
        const lum100 = relativeLuminance(s100.turretLedColor);
        expect(lum50).toBeGreaterThanOrEqual(lum0);
        expect(lum100).toBeGreaterThanOrEqual(lum50);

        // WCAG 1.4.11 non-text contrast >= 3.0:1 over dark LED bezel #0f172a and turret #1c212b
        expect(
          wcagContrastRatio(sOff.turretLedColor, TURRET_LED_BEZEL_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(s50.turretLedColor, TURRET_LED_BEZEL_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);
        expect(
          wcagContrastRatio(s100.turretLedColor, TURRET_LED_BEZEL_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(sOff.turretLedColor, DARK_TURRET_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
        expect(wcagContrastRatio(s50.turretLedColor, DARK_TURRET_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
        expect(wcagContrastRatio(s100.turretLedColor, DARK_TURRET_BG_HEX)).toBeGreaterThanOrEqual(
          3.0,
        );
      }
    });

    it('produces empty turretTagText without sim throttle and zero-allocation cached tier+symbol strings with sim throttle', () => {
      const a11y = { flashEnabled: true, flashIntensity: 1 };

      // Without sim throttle -> always empty '' regardless of heat/trend/overheat
      for (const inp of [
        makeRedlineInput({ heatRatio: 0, heatDeltaPerSec: 0 }),
        makeRedlineInput({ heatRatio: 0.78, heatDeltaPerSec: 6 }),
        makeRedlineInput({ heatRatio: 0.9, overheated: true, heatDeltaPerSec: -10 }),
      ]) {
        const noSim = resolveThrottleRedlineState(inp, a11y);
        expect(noSim.hasSimThrottle).toBe(false);
        expect(noSim.turretTagText).toBe('');
        expect(noSim.turretTagColorCss).toBe('#e2e8f0');
      }

      const expectedColors = ['#7dd3fc', '#e2e8f0', '#fde047', '#fb923c'] as const;
      const trendCases: ReadonlyArray<{
        readonly suffix: string;
        readonly heatRatio: number;
        readonly heatDeltaPerSec: number;
        readonly overheated?: boolean;
      }> = [
        { suffix: '', heatRatio: 0, heatDeltaPerSec: 0 },
        { suffix: ' ▲', heatRatio: 0.55, heatDeltaPerSec: 5 },
        { suffix: ' ◆', heatRatio: 0.78, heatDeltaPerSec: 0 },
        { suffix: ' ▼', heatRatio: 0.55, heatDeltaPerSec: -5 },
        { suffix: ' ▼', heatRatio: 0.85, heatDeltaPerSec: 3, overheated: true },
      ];

      for (let tier = 0; tier <= 3; tier += 1) {
        const label = THROTTLE_TIER_LABELS[tier]!;
        for (const tc of trendCases) {
          const input = makeRedlineInput({
            throttleTier: tier,
            heatRatio: tc.heatRatio,
            heatDeltaPerSec: tc.heatDeltaPerSec,
            overheated: tc.overheated ?? false,
          });
          const first = resolveThrottleRedlineState(input, a11y);
          const second = resolveThrottleRedlineState(input, a11y);

          expect(first.turretTagText).toBe(`${label}${tc.suffix}`);
          expect(Object.is(first.turretTagText, second.turretTagText)).toBe(true);
          expect(first.turretTagColorCss).toBe(expectedColors[tier]);
        }
      }
    });

    it('overwrites all heatTrend, turretLedColor, and turretTag fields in-place when reusing createThrottleRedlineScratch()', () => {
      const scratch = createThrottleRedlineScratch();
      expect(scratch.heatTrend).toBe('steady');
      expect(scratch.heatTrendSymbol).toBe('');
      expect(scratch.heatTrendColor).toBe(0xcbd5e1);
      expect(scratch.heatTrendColorCss).toBe('#cbd5e1');
      expect(scratch.turretLedColor).toBe(0x38bdf8);
      expect(scratch.turretTagText).toBe('');
      expect(scratch.turretTagColorCss).toBe('#e2e8f0');

      // Transition 1: Hot tier-3 danger rising
      const hotDanger = resolveThrottleRedlineState(
        makeRedlineInput({
          throttleTier: 3,
          heatRatio: 0.94,
          heatDeltaPerSec: 8,
        }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(hotDanger).toBe(scratch);
      expect(hotDanger.heatTrend).toBe('rising');
      expect(hotDanger.heatTrendSymbol).toBe('▲');
      expect(hotDanger.heatTrendColor).toBe(0xf87171);
      expect(hotDanger.heatTrendColorCss).toBe('#f87171');
      expect(hotDanger.turretLedColor).toBe(0xfb923c);
      expect(hotDanger.turretTagText).toBe('超频 ▲');
      expect(hotDanger.turretTagColorCss).toBe('#fb923c');

      // Transition 2: Overheated steady non-flash tier-0
      const overheatedSteady = resolveThrottleRedlineState(
        makeRedlineInput({
          throttleTier: 0,
          heatRatio: 0.88,
          overheated: true,
          heatDeltaPerSec: 10,
        }),
        { flashEnabled: false, flashIntensity: 1 },
        scratch,
      );
      expect(overheatedSteady).toBe(scratch);
      expect(overheatedSteady.heatTrend).toBe('cooling');
      expect(overheatedSteady.heatTrendSymbol).toBe('▼');
      expect(overheatedSteady.heatTrendColor).toBe(0x7dd3fc);
      expect(overheatedSteady.heatTrendColorCss).toBe('#7dd3fc');
      expect(overheatedSteady.turretLedColor).toBe(0xe05d52);
      expect(overheatedSteady.turretTagText).toBe('省热 ▼');
      expect(overheatedSteady.turretTagColorCss).toBe('#7dd3fc');

      // Transition 3: Cold idle without sim throttle -> resets all fields cleanly
      const coldIdle = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0,
          overheated: false,
        }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(coldIdle).toBe(scratch);
      expect(coldIdle.heatTrend).toBe('steady');
      expect(coldIdle.heatTrendSymbol).toBe('');
      expect(coldIdle.heatTrendColor).toBe(0xcbd5e1);
      expect(coldIdle.heatTrendColorCss).toBe('#cbd5e1');
      expect(coldIdle.turretLedColor).toBe(0x38bdf8);
      expect(coldIdle.turretTagText).toBe('');
      expect(coldIdle.turretTagColorCss).toBe('#e2e8f0');
    });
  });

  describe('8. Thermal state player-feedback cues (redline entry flash, fiery red-orange glow & aura, danger urgency & jitter, overheat retract)', () => {
    it('resolves redline entry flash ease-out decay, steady non-flash lock-in ring, and easeOutQuad ring scale over 0..280ms', () => {
      expect(REDLINE_ENTER_FLASH_MS).toBe(280);

      const a11yOff = { flashEnabled: false, flashIntensity: 1 };
      const a11yZero = { flashEnabled: true, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      // Inactive values (undefined, negative, at/past 280ms, NaN, Infinity) -> strictly 0
      for (const elapsed of [
        undefined,
        -10,
        -0.01,
        REDLINE_ENTER_FLASH_MS,
        REDLINE_ENTER_FLASH_MS + 100,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ]) {
        const sOn = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.78, redlineEnterElapsedMs: elapsed }),
          a11y100,
        );
        const sOff = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.78, redlineEnterElapsedMs: elapsed }),
          a11yOff,
        );
        expect(sOn.redlineEnterFlashAlpha).toBe(0);
        expect(sOn.redlineEnterSteadyRingAlpha).toBe(0);
        expect(sOn.redlineEnterRingScale).toBe(0);
        expect(sOff.redlineEnterFlashAlpha).toBe(0);
        expect(sOff.redlineEnterSteadyRingAlpha).toBe(0);
        expect(sOff.redlineEnterRingScale).toBe(0);
      }

      // Active window 0..280ms: smooth ease-out decay peaking at 0.85 * flashIntensity & strict 0% <= 50% <= 100%
      const start100 = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 0 }),
        a11y100,
      );
      const start50 = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 0 }),
        a11y50,
      );
      const startOff = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 0 }),
        a11yOff,
      );
      const startZero = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 0 }),
        a11yZero,
      );

      expect(start100.redlineEnterFlashAlpha).toBeCloseTo(0.85, 6);
      expect(start50.redlineEnterFlashAlpha).toBeCloseTo(0.425, 6);
      expect(startOff.redlineEnterFlashAlpha).toBe(0);
      expect(startZero.redlineEnterFlashAlpha).toBe(0);

      // [R84-F7] Steady baseline ring stays active across 0%..100% while redlineEnterFlashAlpha layers on top monotonically
      expect(start100.redlineEnterSteadyRingAlpha).toBe(0.78);
      expect(start50.redlineEnterSteadyRingAlpha).toBe(0.78);
      expect(startOff.redlineEnterSteadyRingAlpha).toBe(0.78);
      expect(startZero.redlineEnterSteadyRingAlpha).toBe(0.78);
      const enterCov0 =
        1 - (1 - startZero.redlineEnterSteadyRingAlpha) * (1 - startZero.redlineEnterFlashAlpha);
      const enterCov50 =
        1 - (1 - start50.redlineEnterSteadyRingAlpha) * (1 - start50.redlineEnterFlashAlpha);
      const enterCov100 =
        1 - (1 - start100.redlineEnterSteadyRingAlpha) * (1 - start100.redlineEnterFlashAlpha);
      expect(enterCov0).toBeLessThanOrEqual(enterCov50);
      expect(enterCov50).toBeLessThanOrEqual(enterCov100);
      expect(enterCov100).toBeGreaterThan(enterCov0);

      expect(start100.redlineEnterRingScale).toBeCloseTo(1.0, 6);
      expect(startOff.redlineEnterRingScale).toBeCloseTo(1.0, 6);

      // Midpoint at 140ms (progress = 0.5): easeOutQuad = 0.75 -> scale = 1.0 + 0.85 * 0.75 = 1.6375
      const mid100 = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 140 }),
        a11y100,
      );
      const mid50 = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 140 }),
        a11y50,
      );
      const midOff = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.75, redlineEnterElapsedMs: 140 }),
        a11yOff,
      );
      expect(mid100.redlineEnterRingScale).toBeCloseTo(1.6375, 6);
      expect(midOff.redlineEnterRingScale).toBeCloseTo(1.6375, 6);
      expect(mid100.redlineEnterFlashAlpha).toBeCloseTo(0.85 * 0.25, 6);
      expect(mid50.redlineEnterFlashAlpha).toBeCloseTo(0.85 * 0.25 * 0.5, 6);
      expect(midOff.redlineEnterSteadyRingAlpha).toBe(0.78);

      // Smooth monotonic decay for flash alpha and monotonic expansion for ring scale across 0..279ms
      let prevFlash = 1;
      let prevScale = 0.99;
      for (let elapsed = 0; elapsed < REDLINE_ENTER_FLASH_MS; elapsed += 14) {
        const s0 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.8, redlineEnterElapsedMs: elapsed }),
          a11yOff,
        );
        const s50 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.8, redlineEnterElapsedMs: elapsed }),
          a11y50,
        );
        const s100 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.8, redlineEnterElapsedMs: elapsed }),
          a11y100,
        );
        expect(s100.redlineEnterFlashAlpha).toBeLessThanOrEqual(prevFlash);
        expect(s100.redlineEnterRingScale).toBeGreaterThanOrEqual(prevScale);
        expect(s100.redlineEnterRingScale).toBeLessThanOrEqual(1.85);
        expect(s50.redlineEnterFlashAlpha).toBeGreaterThanOrEqual(s0.redlineEnterFlashAlpha);
        expect(s100.redlineEnterFlashAlpha).toBeGreaterThanOrEqual(s50.redlineEnterFlashAlpha);
        prevFlash = s100.redlineEnterFlashAlpha;
        prevScale = s100.redlineEnterRingScale;
      }

      const nearEnd = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.8, redlineEnterElapsedMs: REDLINE_ENTER_FLASH_MS - 0.1 }),
        a11y100,
      );
      expect(nearEnd.redlineEnterRingScale).toBeCloseTo(1.85, 2);
      expect(nearEnd.redlineEnterFlashAlpha).toBeGreaterThanOrEqual(0);
      expect(nearEnd.redlineEnterFlashAlpha).toBeLessThan(0.01);
    });

    it('uses fiery red-orange redline barrel glow passing blended WCAG >= 3.0:1 over BOTH #1c212b and #11151d with strict lum(0%) <= lum(50%) <= lum(100%)', () => {
      const a11yOff = { flashEnabled: false, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      // Redline barrel glow must be unmistakably fiery red-orange (high red, lower green than yellow 0xfbbf24)
      const rlOn = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.8 }), a11y100);
      const rlOff = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.8 }), a11yOff);
      expect(rlOn.barrelGlowColor).toBe(0xff7c48);
      expect(rlOff.barrelGlowColor).toBe(0xfc7c48);
      expect((rlOn.barrelGlowColor >> 16) & 0xff).toBeGreaterThanOrEqual(0xf0);
      expect((rlOn.barrelGlowColor >> 8) & 0xff).toBeLessThan(0x90);
      expect(rlOn.barrelGlowColor).not.toBe(0xfbbf24);

      const thermalCases: ReadonlyArray<{ readonly heatRatio: number; readonly overheated: boolean }> = [
        { heatRatio: 0.7, overheated: false },
        { heatRatio: 0.78, overheated: false },
        { heatRatio: 0.89, overheated: false },
        { heatRatio: 0.9, overheated: false },
        { heatRatio: 0.95, overheated: false },
        { heatRatio: 1.0, overheated: false },
        { heatRatio: 0.85, overheated: true },
        { heatRatio: 1.0, overheated: true },
      ];

      for (const tc of thermalCases) {
        for (let tMs = 0; tMs <= 800; tMs += 40) {
          const inp = makeRedlineInput({
            heatRatio: tc.heatRatio,
            overheated: tc.overheated,
            visualTimeMs: tMs,
          });
          const s0 = resolveThrottleRedlineState(inp, a11yOff);
          const s50 = resolveThrottleRedlineState(inp, a11y50);
          const s100 = resolveThrottleRedlineState(inp, a11y100);

          for (const bgHex of [DARK_TURRET_BG_HEX, RECESSED_VENT_BG_HEX]) {
            const blend0 = blendOverBg(s0.barrelGlowColor, s0.barrelGlowAlpha, bgHex);
            const blend50 = blendOverBg(s50.barrelGlowColor, s50.barrelGlowAlpha, bgHex);
            const blend100 = blendOverBg(s100.barrelGlowColor, s100.barrelGlowAlpha, bgHex);

            expect(wcagContrastRatio(blend0, bgHex)).toBeGreaterThanOrEqual(3.0);
            expect(wcagContrastRatio(blend50, bgHex)).toBeGreaterThanOrEqual(3.0);
            expect(wcagContrastRatio(blend100, bgHex)).toBeGreaterThanOrEqual(3.0);

            const lum0 = relativeLuminance(blend0);
            const lum50 = relativeLuminance(blend50);
            const lum100 = relativeLuminance(blend100);
            expect(lum50).toBeGreaterThanOrEqual(lum0);
            expect(lum100).toBeGreaterThanOrEqual(lum50);
          }
        }
      }
    });

    it('resolves projectileRedlineBoost and barrelHotAuraAlpha accurately across cool, warm, redline, danger, and overheat', () => {
      const a11yOff = { flashEnabled: false, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      // Below redline -> projectileRedlineBoost false, barrelHotAuraAlpha 0
      for (const heat of [0, 0.35, 0.45, 0.69]) {
        const s = resolveThrottleRedlineState(makeRedlineInput({ heatRatio: heat }), a11y100);
        expect(s.projectileRedlineBoost).toBe(false);
        expect(s.barrelHotAuraAlpha).toBe(0);
      }

      // Redline zone (0.70..0.90) -> projectileRedlineBoost true
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.7 }), a11y100)
          .projectileRedlineBoost,
      ).toBe(true);
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.82 }), a11y100)
          .projectileRedlineBoost,
      ).toBe(true);
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.9 }), a11y100)
          .projectileRedlineBoost,
      ).toBe(true);

      // Explicit override and critical/overheated suppression
      expect(
        resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.65, inRedlineZone: true }),
          a11y100,
        ).projectileRedlineBoost,
      ).toBe(true);
      expect(
        resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.8, inRedlineZone: false }),
          a11y100,
        ).projectileRedlineBoost,
      ).toBe(false);
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.95 }), a11y100)
          .projectileRedlineBoost,
      ).toBe(false);
      expect(
        resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.82, overheated: true, inRedlineZone: true }),
          a11y100,
        ).projectileRedlineBoost,
      ).toBe(false);

      // Redline barrelHotAuraAlpha: steady 0.22 when Flash-OFF, 0.24..0.38 at 100%, monotonic 0% <= 50% <= 100%
      let rlMin = 1;
      let rlMax = 0;
      for (let t = 0; t <= 1000; t += 10) {
        const inp = makeRedlineInput({ heatRatio: 0.8, visualTimeMs: t });
        const s0 = resolveThrottleRedlineState(inp, a11yOff);
        const s50 = resolveThrottleRedlineState(inp, a11y50);
        const s100 = resolveThrottleRedlineState(inp, a11y100);
        expect(s0.barrelHotAuraAlpha).toBeCloseTo(0.22, 6);
        expect(s50.barrelHotAuraAlpha).toBeGreaterThanOrEqual(s0.barrelHotAuraAlpha);
        expect(s100.barrelHotAuraAlpha).toBeGreaterThanOrEqual(s50.barrelHotAuraAlpha);
        expect(s100.barrelHotAuraAlpha).toBeGreaterThanOrEqual(0.24 - 1e-6);
        expect(s100.barrelHotAuraAlpha).toBeLessThanOrEqual(0.38 + 1e-6);
        rlMin = Math.min(rlMin, s100.barrelHotAuraAlpha);
        rlMax = Math.max(rlMax, s100.barrelHotAuraAlpha);
      }
      expect(rlMin).toBeLessThan(0.25);
      expect(rlMax).toBeGreaterThan(0.37);

      // Danger barrelHotAuraAlpha: steady 0.28 when Flash-OFF, 0.34..0.52 at 100%, monotonic 0% <= 50% <= 100%
      let dgMin = 1;
      let dgMax = 0;
      for (let t = 0; t <= 1000; t += 10) {
        const inp = makeRedlineInput({ heatRatio: 0.95, visualTimeMs: t });
        const s0 = resolveThrottleRedlineState(inp, a11yOff);
        const s50 = resolveThrottleRedlineState(inp, a11y50);
        const s100 = resolveThrottleRedlineState(inp, a11y100);
        expect(s0.barrelHotAuraAlpha).toBeCloseTo(0.28, 6);
        expect(s50.barrelHotAuraAlpha).toBeGreaterThanOrEqual(s0.barrelHotAuraAlpha);
        expect(s100.barrelHotAuraAlpha).toBeGreaterThanOrEqual(s50.barrelHotAuraAlpha);
        expect(s100.barrelHotAuraAlpha).toBeGreaterThanOrEqual(0.34 - 1e-6);
        expect(s100.barrelHotAuraAlpha).toBeLessThanOrEqual(0.52 + 1e-6);
        dgMin = Math.min(dgMin, s100.barrelHotAuraAlpha);
        dgMax = Math.max(dgMax, s100.barrelHotAuraAlpha);
      }
      expect(dgMin).toBeLessThan(0.35);
      expect(dgMax).toBeGreaterThan(0.51);

      // Overheat barrelHotAuraAlpha: steady 0.20 dim ember regardless of flash setting or time
      for (const a11y of [a11yOff, a11y50, a11y100]) {
        const ov = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.95, overheated: true, visualTimeMs: 320 }),
          a11y,
        );
        expect(ov.barrelHotAuraAlpha).toBeCloseTo(0.2, 6);
      }
    });

    it('drives dangerUrgency and dangerUrgentPulseAlpha at DANGER_URGENT_PULSE_HZ = 2.55 Hz (< 3.0 Hz WCAG) with strictly monotonic 0% <= 50% <= 100% alpha & WCAG >= 3.0:1', () => {
      expect(DANGER_URGENT_PULSE_HZ).toBe(2.55);
      expect(DANGER_URGENT_PULSE_HZ).toBeGreaterThan(REDLINE_PULSE_HZ);
      expect(DANGER_URGENT_PULSE_HZ).toBeLessThan(3.0);

      const a11yOff = { flashEnabled: false, flashIntensity: 1 };
      const a11yZero = { flashEnabled: true, flashIntensity: 0 };
      const a11y50 = { flashEnabled: true, flashIntensity: 0.5 };
      const a11y100 = { flashEnabled: true, flashIntensity: 1.0 };

      // Inactive outside danger zone or while overheated
      for (const inp of [
        makeRedlineInput({ heatRatio: 0.5 }),
        makeRedlineInput({ heatRatio: 0.899 }),
        makeRedlineInput({ heatRatio: 1.0, overheated: true }),
      ]) {
        const sOn = resolveThrottleRedlineState(inp, a11y100);
        const sOff = resolveThrottleRedlineState(inp, a11yOff);
        expect(sOn.dangerUrgency).toBe(0);
        expect(sOn.dangerUrgentPulseAlpha).toBe(0);
        expect(sOff.dangerUrgency).toBe(0);
        expect(sOff.dangerUrgentPulseAlpha).toBe(0);
      }

      // Linear dangerUrgency ramp across 90%..100%
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.9 }), a11y100).dangerUrgency,
      ).toBeCloseTo(0, 6);
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.95 }), a11y100).dangerUrgency,
      ).toBeCloseTo(0.5, 6);
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 1.0 }), a11y100).dangerUrgency,
      ).toBeCloseTo(1.0, 6);

      // Degenerate redlineMaxRatio === 1.0 stays finite
      const degen = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 1.0, redlineMinRatio: 0.8, redlineMaxRatio: 1.0 }),
        a11y100,
      );
      expect(Number.isFinite(degen.dangerUrgency)).toBe(true);
      expect(degen.dangerUrgency).toBe(0);

      // Measure actual urgent pulse frequency over 4s (strictly < 3.0 Hz and > 2.0 Hz) and monotonic [0.74, 0.95]
      const scratch = createThrottleRedlineScratch();
      const durationSec = 4;
      const stepMs = 10;
      const sampleCount = (durationSec * 1000) / stepMs;
      const fullSamples: number[] = [];
      const steadySamples: number[] = [];

      for (let i = 0; i <= sampleCount; i += 1) {
        const tMs = i * stepMs;
        const inp = makeRedlineInput({ heatRatio: 0.96, visualTimeMs: tMs });
        const s100 = resolveThrottleRedlineState(inp, a11y100, scratch);
        const alpha100 = s100.dangerUrgentPulseAlpha;
        expect(alpha100).toBeGreaterThanOrEqual(0.8 - 1e-6);
        expect(alpha100).toBeLessThanOrEqual(0.95 + 1e-6);
        fullSamples.push(alpha100);

        const s50 = resolveThrottleRedlineState(inp, a11y50, scratch);
        const alpha50 = s50.dangerUrgentPulseAlpha;
        expect(alpha50).toBeGreaterThanOrEqual(0.77 - 1e-6);
        expect(alpha50).toBeLessThanOrEqual(alpha100 + 1e-6);

        const sOff = resolveThrottleRedlineState(inp, a11yOff, scratch);
        const alphaOff = sOff.dangerUrgentPulseAlpha;
        expect(alphaOff).toBe(0.74);
        expect(alphaOff).toBeLessThanOrEqual(alpha50 + 1e-6);
        steadySamples.push(alphaOff);

        const sZero = resolveThrottleRedlineState(inp, a11yZero, scratch);
        expect(sZero.dangerUrgentPulseAlpha).toBe(0.74);
      }

      let peaks = 0;
      for (let i = 1; i < fullSamples.length - 1; i += 1) {
        const prev = fullSamples[i - 1] ?? 0;
        const curr = fullSamples[i] ?? 0;
        const next = fullSamples[i + 1] ?? 0;
        if (curr > prev && curr >= next) {
          peaks += 1;
        }
      }
      const measuredHz = peaks / durationSec;
      expect(measuredHz).toBeGreaterThan(2.0);
      expect(measuredHz).toBeLessThan(3.0);
      expect(Math.min(...fullSamples)).toBeLessThan(0.81);
      expect(Math.max(...fullSamples)).toBeGreaterThan(0.94);
      expect(Math.max(...steadySamples) - Math.min(...steadySamples)).toBe(0);
    });

    it('produces deterministic bounded local turret jitter (<= 2.5px) in danger zone and respects shakeEnabled/shakeIntensity', () => {
      expect(TURRET_DANGER_MAX_JITTER_PX).toBe(2.5);
      const a11y = { flashEnabled: true, flashIntensity: 1 };

      // Strictly 0 outside danger zone, while overheated, or with shake disabled / zero / negative
      const suppressedCases: ReadonlyArray<ThrottleRedlineInput> = [
        makeRedlineInput({ heatRatio: 0.2, visualTimeMs: 320 }),
        makeRedlineInput({ heatRatio: 0.85, visualTimeMs: 320 }),
        makeRedlineInput({ heatRatio: 1.0, overheated: true, visualTimeMs: 320 }),
        makeRedlineInput({ heatRatio: 0.96, visualTimeMs: 320, shakeEnabled: false }),
        makeRedlineInput({ heatRatio: 0.96, visualTimeMs: 320, shakeEnabled: true, shakeIntensity: 0 }),
        makeRedlineInput({ heatRatio: 0.96, visualTimeMs: 320, shakeIntensity: -0.5 }),
      ];
      for (const inp of suppressedCases) {
        const s = resolveThrottleRedlineState(inp, a11y);
        expect(s.turretJitterX).toBe(0);
        expect(s.turretJitterY).toBe(0);
      }

      // Deterministic for identical visualTimeMs
      const inpDet = makeRedlineInput({ heatRatio: 0.97, visualTimeMs: 413 });
      const d1 = resolveThrottleRedlineState(inpDet, a11y);
      const d2 = resolveThrottleRedlineState(inpDet, a11y);
      expect(d1.turretJitterX).toBe(d2.turretJitterX);
      expect(d1.turretJitterY).toBe(d2.turretJitterY);

      // Strictly bounded <= 2.5px (per-axis and Euclidean), 0 at exact 0.90 redline, grows with urgency past 0.90, and scales linearly with shakeIntensity
      let maxMagAt901 = 0;
      let maxMagAt100 = 0;
      const xs = new Set<number>();
      for (let t = 0; t <= 500; t += 7) {
        const s90 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.9, visualTimeMs: t }),
          a11y,
        );
        expect(s90.turretJitterX).toBe(0);
        expect(s90.turretJitterY).toBe(0);
        const s901 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 0.901, visualTimeMs: t }),
          a11y,
        );
        const s100 = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 1.0, visualTimeMs: t }),
          a11y,
        );
        const sHalf = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 1.0, visualTimeMs: t, shakeIntensity: 0.5 }),
          a11y,
        );
        const sOverAmp = resolveThrottleRedlineState(
          makeRedlineInput({ heatRatio: 1.0, visualTimeMs: t, shakeIntensity: 4.0 }),
          a11y,
        );

        expect(Math.abs(s100.turretJitterX)).toBeLessThanOrEqual(TURRET_DANGER_MAX_JITTER_PX + 1e-9);
        expect(Math.abs(s100.turretJitterY)).toBeLessThanOrEqual(TURRET_DANGER_MAX_JITTER_PX + 1e-9);
        expect(Math.hypot(s100.turretJitterX, s100.turretJitterY)).toBeLessThanOrEqual(
          TURRET_DANGER_MAX_JITTER_PX + 1e-9,
        );
        expect(Math.hypot(sOverAmp.turretJitterX, sOverAmp.turretJitterY)).toBeLessThanOrEqual(
          TURRET_DANGER_MAX_JITTER_PX + 1e-9,
        );

        expect(sHalf.turretJitterX).toBeCloseTo(s100.turretJitterX * 0.5, 6);
        expect(sHalf.turretJitterY).toBeCloseTo(s100.turretJitterY * 0.5, 6);

        maxMagAt901 = Math.max(maxMagAt901, Math.hypot(s901.turretJitterX, s901.turretJitterY));
        maxMagAt100 = Math.max(maxMagAt100, Math.hypot(s100.turretJitterX, s100.turretJitterY));
        xs.add(Math.round(s100.turretJitterX * 1000));
      }

      expect(xs.size).toBeGreaterThan(20);
      expect(maxMagAt901).toBeGreaterThan(0.8);
      expect(maxMagAt901).toBeLessThanOrEqual(1.12 + 1e-6);
      expect(maxMagAt100).toBeGreaterThan(maxMagAt901);
      expect(maxMagAt100).toBeLessThanOrEqual(TURRET_DANGER_MAX_JITTER_PX + 1e-6);
    });

    it('outputs overheatBarrelRetractPx = 4.5 when overheated (0 otherwise), reuses scratch in-place, and guards NaN inputs', () => {
      expect(OVERHEAT_BARREL_RETRACT_PX).toBe(4.5);

      const scratch = createThrottleRedlineScratch();
      expect(scratch.redlineEnterFlashAlpha).toBe(0);
      expect(scratch.redlineEnterSteadyRingAlpha).toBe(0);
      expect(scratch.redlineEnterRingScale).toBe(0);
      expect(scratch.projectileRedlineBoost).toBe(false);
      expect(scratch.barrelHotAuraAlpha).toBe(0);
      expect(scratch.dangerUrgency).toBe(0);
      expect(scratch.dangerUrgentPulseAlpha).toBe(0);
      expect(scratch.turretJitterX).toBe(0);
      expect(scratch.turretJitterY).toBe(0);
      expect(scratch.overheatBarrelRetractPx).toBe(0);

      // Step 1: Active redline entry (0.90) vs danger zone shaking (0.91)
      const step1 = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.9,
          visualTimeMs: 120,
          redlineEnterElapsedMs: 40,
          shakeEnabled: true,
          shakeIntensity: 1,
        }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(step1).toBe(scratch);
      expect(step1.redlineEnterFlashAlpha).toBeGreaterThan(0);
      expect(step1.redlineEnterRingScale).toBeGreaterThan(1.0);
      expect(step1.projectileRedlineBoost).toBe(true);
      expect(step1.barrelHotAuraAlpha).toBeGreaterThan(0.2);
      expect(step1.dangerUrgentPulseAlpha).toBe(0);
      expect(Math.hypot(step1.turretJitterX, step1.turretJitterY)).toBe(0);
      expect(step1.overheatBarrelRetractPx).toBe(0);

      const step1Danger = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.91,
          visualTimeMs: 120,
          redlineEnterElapsedMs: 40,
          shakeEnabled: true,
          shakeIntensity: 1,
        }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(step1Danger).toBe(scratch);
      expect(step1Danger.projectileRedlineBoost).toBe(false);
      expect(step1Danger.barrelHotAuraAlpha).toBeGreaterThan(0.3);
      expect(step1Danger.dangerUrgentPulseAlpha).toBeGreaterThan(0);
      expect(Math.hypot(step1Danger.turretJitterX, step1Danger.turretJitterY)).toBeGreaterThan(0);
      expect(step1Danger.overheatBarrelRetractPx).toBe(0);

      // Step 2: Overheated dead-gun lock
      const step2 = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 1.0,
          overheated: true,
          visualTimeMs: 240,
        }),
        { flashEnabled: false, flashIntensity: 0 },
        scratch,
      );
      expect(step2).toBe(scratch);
      expect(step2.overheatBarrelRetractPx).toBe(4.5);
      expect(step2.projectileRedlineBoost).toBe(false);
      expect(step2.barrelHotAuraAlpha).toBeCloseTo(0.2, 6);
      expect(step2.dangerUrgency).toBe(0);
      expect(step2.dangerUrgentPulseAlpha).toBe(0);
      expect(step2.turretJitterX).toBe(0);
      expect(step2.turretJitterY).toBe(0);
      expect(step2.redlineEnterFlashAlpha).toBe(0);
      expect(step2.redlineEnterSteadyRingAlpha).toBe(0);
      expect(step2.redlineEnterRingScale).toBe(0);

      // Step 3: Cooled down -> all fields cleanly cleared in-place
      const step3 = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.15, overheated: false, visualTimeMs: 600 }),
        { flashEnabled: true, flashIntensity: 1 },
        scratch,
      );
      expect(step3).toBe(scratch);
      expect(step3.overheatBarrelRetractPx).toBe(0);
      expect(step3.projectileRedlineBoost).toBe(false);
      expect(step3.barrelHotAuraAlpha).toBe(0);
      expect(step3.dangerUrgency).toBe(0);
      expect(step3.dangerUrgentPulseAlpha).toBe(0);
      expect(step3.turretJitterX).toBe(0);
      expect(step3.turretJitterY).toBe(0);

      // NaN / non-finite safety across all new inputs & outputs
      const nanSafe = resolveThrottleRedlineState(
        {
          heatRatio: 0.96,
          overheated: false,
          visualTimeMs: Number.NaN,
          redlineEnterElapsedMs: Number.NaN,
          shakeEnabled: true,
          shakeIntensity: Number.NaN,
        },
        { flashEnabled: true, flashIntensity: Number.NaN },
        scratch,
      );
      expect(nanSafe).toBe(scratch);
      expect(Number.isFinite(nanSafe.redlineEnterFlashAlpha)).toBe(true);
      expect(Number.isFinite(nanSafe.redlineEnterSteadyRingAlpha)).toBe(true);
      expect(Number.isFinite(nanSafe.redlineEnterRingScale)).toBe(true);
      expect(Number.isFinite(nanSafe.barrelHotAuraAlpha)).toBe(true);
      expect(Number.isFinite(nanSafe.dangerUrgency)).toBe(true);
      expect(Number.isFinite(nanSafe.dangerUrgentPulseAlpha)).toBe(true);
      expect(Number.isFinite(nanSafe.turretJitterX)).toBe(true);
      expect(Number.isFinite(nanSafe.turretJitterY)).toBe(true);
      expect(Number.isFinite(nanSafe.overheatBarrelRetractPx)).toBe(true);
      expect(Math.hypot(nanSafe.turretJitterX, nanSafe.turretJitterY)).toBeLessThanOrEqual(
        TURRET_DANGER_MAX_JITTER_PX + 1e-9,
      );
    });

    it('[R16-AUD-4] bounds huge redlineDamageBonus against Infinity badge formatting and treats +Infinity activeAsherCount as dense', () => {
      // 1. Huge finite redlineDamageBonus (1e308) must clamp cleanly and never format "+Infinity%"
      const extremeBonus = resolveThrottleRedlineState(
        makeRedlineInput({
          heatRatio: 0.8,
          throttleTier: 2,
          redlineDamageBonus: 1e308,
        }),
        { flashEnabled: true, flashIntensity: 1 },
      );
      expect(extremeBonus.redlineDamageBonus).toBeLessThanOrEqual(100);
      expect(extremeBonus.redlineDamageBonus).toBe(100);
      expect(extremeBonus.redlineBadgeText).toBe('红线 +10000%');
      expect(extremeBonus.redlineBadgeText).not.toContain('Infinity');
      expect(extremeBonus.redlineBadgeText).not.toContain('NaN');

      const extractedExtreme = readOptionalTurretThrottle({
        throttleTier: 2,
        redlineDamageBonus: 1e308,
      });
      expect(extractedExtreme?.redlineDamageBonus).toBeLessThanOrEqual(100);

      // 2. +Infinity activeAsherCount must map to dense (>= HORDE_HITSTOP_DENSE_THRESHOLD), suppressing routine hitstop
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: Number.POSITIVE_INFINITY,
            isBoss: false,
            isCrit: false,
            kind: 'crawler',
            radius: 15,
            sameTickKillCount: 1,
          }),
        ),
      ).toBeNull();

      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: Number.POSITIVE_INFINITY,
            isCrit: false,
            armorMitigated: false,
            hardness: 0.1,
          }),
        ),
      ).toBeNull();

      // Priority exceptions still trigger even at +Infinity activeAsherCount
      expect(
        resolveHordeKillHitstopKind(
          makeKillHitstopInput({
            activeAsherCount: Number.POSITIVE_INFINITY,
            isBoss: true,
          }),
        ),
      ).toBe('boss_kill');
      expect(
        resolveHordeHitHitstopKind(
          makeHitHitstopInput({
            activeAsherCount: Number.POSITIVE_INFINITY,
            isCrit: true,
          }),
        ),
      ).toBe('crit');
    });
  });
});
