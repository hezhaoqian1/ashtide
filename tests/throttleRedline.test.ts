import { describe, expect, it } from 'vitest';
import {
  BARREL_GLOW_MAX_ALPHA,
  BARREL_GLOW_PULSE_HZ,
  BARREL_GLOW_START_RATIO,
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
  REDLINE_PULSE_HZ,
  THROTTLE_SWITCH_FLASH_MS,
  THROTTLE_TIER_LABELS,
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
      expect(start.switchSteadyRimAlpha).toBe(0);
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

        expect(s55.barrelGlowColor).toBe(0xf59e0b);
        expect(s78.barrelGlowColor).toBe(0xfbbf24);
        expect(s94.barrelGlowColor).toBe(0xfb923c);
        expect(sOver.barrelGlowColor).toBe(0xf87171);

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

      // Exact inDangerZone boundary at redlineMaxRatio (inclusive >= 0.90)
      expect(
        resolveThrottleRedlineState(makeRedlineInput({ heatRatio: 0.899 }), a11yFull).inDangerZone,
      ).toBe(false);
      const atBoundary = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: DEFAULT_REDLINE_MAX_RATIO }),
        a11yFull,
      );
      expect(atBoundary.inDangerZone).toBe(true);
      expect(atBoundary.dangerBorderAlpha).toBeGreaterThan(0);
      expect(atBoundary.barrelGlowColor).toBe(0xfb923c);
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

          if (hc.overheated || hc.heatRatio >= DEFAULT_REDLINE_MAX_RATIO) {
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
      expect(cool.barrelGlowColor).toBe(0xf59e0b);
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

      // Rising in danger (>= 90%) or critical -> danger red
      const risingDangerEdge = resolveThrottleRedlineState(
        makeRedlineInput({ heatRatio: 0.9, heatDeltaPerSec: 2.0 }),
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
          label: 'danger (90%)',
          input: makeRedlineInput({ heatRatio: 0.9 }),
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
        expect(s50.turretLedColor).toBe(tc.expectedFlash);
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
          wcagContrastRatio(s100.turretLedColor, TURRET_LED_BEZEL_BG_HEX),
        ).toBeGreaterThanOrEqual(3.0);
        expect(wcagContrastRatio(sOff.turretLedColor, DARK_TURRET_BG_HEX)).toBeGreaterThanOrEqual(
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
});
