import { describe, expect, it } from 'vitest';
import {
  computePercentiles,
  evaluateMultiRunSpread,
  roundMetric,
  validateFrameWorkStats,
} from '../tools/playtest/stats.ts';

describe('[R17-AUD-1] playtest stats overflow and rounding invariants', () => {
  it('roundMetric clamps decimals to [0, 12] with finite fallback and never overflows finite values', () => {
    expect(roundMetric(1e308, 3)).toBe(1e308);
    expect(roundMetric(-1e308, 3)).toBe(-1e308);
    expect(Number.isFinite(roundMetric(1e308, 12))).toBe(true);
    expect(roundMetric(1.23456, 400)).toBeCloseTo(1.23456, 10);
    expect(Number.isFinite(roundMetric(1.23456, 400))).toBe(true);
    expect(roundMetric(1.23456, Number.NaN)).toBe(1.235);
    expect(roundMetric(1.23456, Number.POSITIVE_INFINITY)).toBe(1.235);
    expect(roundMetric(1.23456, -5)).toBe(1);
    expect(roundMetric(1.23456, 2.9)).toBe(1.23);
    expect(roundMetric(-0, 3)).toBe(0);
    expect(Object.is(roundMetric(-0, 3), 0)).toBe(true);
  });

  it('evaluateMultiRunSpread flags overflowed spread ratio as Infinity + highVarianceWarning instead of silently 0/false', () => {
    const extreme = evaluateMultiRunSpread([1e-200, 1e-200, 1e200]);
    expect(extreme.count).toBe(3);
    expect(extreme.spreadRatio).toBe(Number.POSITIVE_INFINITY);
    expect(extreme.highVarianceWarning).toBe(true);

    const signedWide = evaluateMultiRunSpread([-1e308, 1e308, 1e308]);
    expect(signedWide.count).toBe(3);
    expect(signedWide.highVarianceWarning).toBe(true);
    expect(signedWide.spreadRatio).toBeCloseTo(2, 4);
  });

  it('computePercentiles uses overflow-free Welford mean and convex pickPercentile for 1e308 samples', () => {
    const identicalHuge = computePercentiles([1e308, 1e308]);
    expect(identicalHuge.count).toBe(2);
    expect(identicalHuge.min).toBe(1e308);
    expect(identicalHuge.avg).toBe(1e308);
    expect(identicalHuge.p50).toBe(1e308);
    expect(identicalHuge.p95).toBe(1e308);
    expect(identicalHuge.p99).toBe(1e308);
    expect(identicalHuge.max).toBe(1e308);

    const balancedHuge = computePercentiles([-1e308, 1e308]);
    expect(balancedHuge.min).toBe(-1e308);
    expect(balancedHuge.avg).toBe(0);
    expect(balancedHuge.p50).toBe(0);
    expect(balancedHuge.max).toBe(1e308);

    const skewedHuge = computePercentiles([-1e308, 1e308, 1e308]);
    expect(Number.isFinite(skewedHuge.avg)).toBe(true);
    expect(skewedHuge.avg).toBeGreaterThan(3e307);
    expect(skewedHuge.avg).toBeLessThan(3.5e307);
    expect(skewedHuge.p50).toBe(1e308);

    // [RedTeam P1] Identical finite samples must preserve exact lerp(x, x, w) === x and monotonicity (min <= p50 <= p95 <= p99 <= max)
    const constantRoundingPlateau = computePercentiles(new Array<number>(13).fill(5.0005));
    expect(constantRoundingPlateau.p99).toBeGreaterThanOrEqual(constantRoundingPlateau.p95);
    expect(constantRoundingPlateau.p95).toBeGreaterThanOrEqual(constantRoundingPlateau.p50);
    expect(validateFrameWorkStats(constantRoundingPlateau, 'constant-5.0005')).toEqual([]);

    const constantMaxValue = computePercentiles(new Array<number>(7).fill(Number.MAX_VALUE));
    expect(constantMaxValue.p95).toBe(Number.MAX_VALUE);
    expect(constantMaxValue.p99).toBe(Number.MAX_VALUE);
    expect(validateFrameWorkStats(constantMaxValue, 'constant-max-value')).toEqual([]);
  });
});
