import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  FeedbackPipeline,
  MAX_CONTINUOUS_SHAKE_MS,
  PALETTE,
  SHAKE_REFRACTORY_MS,
  ScreenShakeController,
  type MutableFeedbackStepResult,
  type OverPenTrailSegment,
  type RenderFireEvent,
  type RenderKillEvent,
  type RenderSimEvent,
  type WeaponKind,
} from '../src/render/index';

const FRAME_MS = 1000 / 60;
const ACTIVE_OFFSET_EPSILON = 1e-4;

interface SustainedShakeMetrics {
  readonly maxUninterruptedActiveMs: number;
  readonly maxCalmGapBetweenBurstsMs: number;
  readonly calmGapCountAtLeast150Ms: number;
  readonly peakOffsetPx: number;
  readonly activeFrameCount: number;
  readonly burstCount: number;
}

function measureSustainedPipelineKills(
  periodMs: number,
  totalDurationMs: number,
  hitstopEnabled: boolean,
): SustainedShakeMetrics {
  const pipeline = new FeedbackPipeline({
    seed: 20261201,
    feelConfig: {
      hitstop: { enabled: hitstopEnabled },
    },
  });
  const stepScratch: MutableFeedbackStepResult = {
    frozen: false,
    effectiveDtMs: 0,
    shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
  };

  let elapsedMs = 0;
  let nextKillMs = 0;
  let killSeq = 0;

  let curActiveMs = 0;
  let maxUninterruptedActiveMs = 0;
  let curCalmMs = 0;
  let maxCalmGapBetweenBurstsMs = 0;
  let calmGapCountAtLeast150Ms = 0;
  let peakOffsetPx = 0;
  let activeFrameCount = 0;
  let sawAnyBurst = false;
  let inBurst = false;
  let burstCount = 0;

  while (elapsedMs < totalDurationMs - 1e-6) {
    if (elapsedMs >= nextKillMs - 1e-6) {
      killSeq += 1;
      const killEvent: RenderKillEvent = {
        type: 'kill',
        targetId: `k-${killSeq}`,
        kind: 'crawler',
        x: 270,
        y: 360,
        radius: 17,
        angle: -Math.PI / 2,
        overkillDamage: 8,
        isBoss: false,
        isSplit: false,
      };
      pipeline.ingest([killEvent]);
      nextKillMs += periodMs;
    }

    const step = pipeline.stepInto(FRAME_MS, stepScratch);
    const mag = Math.hypot(step.shakeOffset.offsetX, step.shakeOffset.offsetY);
    if (mag > peakOffsetPx) {
      peakOffsetPx = mag;
    }

    const isActive = !step.frozen && (pipeline.screenShake.trauma > 0 || mag > ACTIVE_OFFSET_EPSILON);
    if (isActive) {
      if (!inBurst) {
        if (sawAnyBurst && curCalmMs > 0) {
          if (curCalmMs > maxCalmGapBetweenBurstsMs) {
            maxCalmGapBetweenBurstsMs = curCalmMs;
          }
          if (curCalmMs >= 150) {
            calmGapCountAtLeast150Ms += 1;
          }
        }
        inBurst = true;
        sawAnyBurst = true;
        burstCount += 1;
      }
      curCalmMs = 0;
      curActiveMs += FRAME_MS;
      activeFrameCount += 1;
      if (curActiveMs > maxUninterruptedActiveMs) {
        maxUninterruptedActiveMs = curActiveMs;
      }
    } else {
      inBurst = false;
      curActiveMs = 0;
      if (sawAnyBurst) {
        curCalmMs += FRAME_MS;
      }
    }

    elapsedMs += FRAME_MS;
  }

  return {
    maxUninterruptedActiveMs,
    maxCalmGapBetweenBurstsMs,
    calmGapCountAtLeast150Ms,
    peakOffsetPx,
    activeFrameCount,
    burstCount,
  };
}

function measureSustainedControllerTrauma(
  periodMs: number,
  totalDurationMs: number,
  traumaPerTrigger = DEFAULT_FEEL_CONFIG.screenShake.killTrauma,
): SustainedShakeMetrics {
  const shake = new ScreenShakeController();
  const sampleScratch = { offsetX: 0, offsetY: 0, rotationRad: 0 };

  let elapsedMs = 0;
  let nextTriggerMs = 0;

  let curActiveMs = 0;
  let maxUninterruptedActiveMs = 0;
  let curCalmMs = 0;
  let maxCalmGapBetweenBurstsMs = 0;
  let calmGapCountAtLeast150Ms = 0;
  let peakOffsetPx = 0;
  let activeFrameCount = 0;
  let sawAnyBurst = false;
  let inBurst = false;
  let burstCount = 0;

  while (elapsedMs < totalDurationMs - 1e-6) {
    if (elapsedMs >= nextTriggerMs - 1e-6) {
      shake.addTrauma(traumaPerTrigger, 0, 1, false);
      nextTriggerMs += periodMs;
    }

    shake.update(FRAME_MS);
    const sample = shake.sample(DEFAULT_ACCESSIBILITY, sampleScratch);
    const mag = Math.hypot(sample.offsetX, sample.offsetY);
    if (mag > peakOffsetPx) {
      peakOffsetPx = mag;
    }

    const isActive = shake.trauma > 0 || mag > ACTIVE_OFFSET_EPSILON;
    if (isActive) {
      if (!inBurst) {
        if (sawAnyBurst && curCalmMs > 0) {
          if (curCalmMs > maxCalmGapBetweenBurstsMs) {
            maxCalmGapBetweenBurstsMs = curCalmMs;
          }
          if (curCalmMs >= 150) {
            calmGapCountAtLeast150Ms += 1;
          }
        }
        inBurst = true;
        sawAnyBurst = true;
        burstCount += 1;
      }
      curCalmMs = 0;
      curActiveMs += FRAME_MS;
      activeFrameCount += 1;
      if (curActiveMs > maxUninterruptedActiveMs) {
        maxUninterruptedActiveMs = curActiveMs;
      }
    } else {
      inBurst = false;
      curActiveMs = 0;
      if (sawAnyBurst) {
        curCalmMs += FRAME_MS;
      }
    }

    elapsedMs += FRAME_MS;
  }

  return {
    maxUninterruptedActiveMs,
    maxCalmGapBetweenBurstsMs,
    calmGapCountAtLeast150Ms,
    peakOffsetPx,
    activeFrameCount,
    burstCount,
  };
}

describe('R36-C Shake & Pipeline Audit Regressions ([R38-1 · P1] & [R38-5b · P2])', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R38-1 · P1] caps 1 kill / 100ms (10 kills/s) over 2500ms to <= 500ms continuous active shake with >= 150ms calm gap', () => {
    const controllerMetrics = measureSustainedControllerTrauma(100, 2500);
    expect(controllerMetrics.activeFrameCount).toBeGreaterThan(0);
    expect(controllerMetrics.peakOffsetPx).toBeGreaterThan(0.1);
    expect(controllerMetrics.peakOffsetPx).toBeLessThanOrEqual(
      DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx + 1e-6,
    );
    expect(
      controllerMetrics.maxUninterruptedActiveMs,
      `ScreenShakeController 1 kill/100ms uninterrupted active=${controllerMetrics.maxUninterruptedActiveMs.toFixed(1)}ms must be <= 500ms`,
    ).toBeLessThanOrEqual(500);
    expect(
      controllerMetrics.maxCalmGapBetweenBurstsMs,
      `ScreenShakeController 1 kill/100ms maxCalmGap=${controllerMetrics.maxCalmGapBetweenBurstsMs.toFixed(1)}ms must be >= 150ms`,
    ).toBeGreaterThanOrEqual(150);
    expect(controllerMetrics.calmGapCountAtLeast150Ms).toBeGreaterThanOrEqual(2);

    for (const hitstopEnabled of [true, false]) {
      const pipeMetrics = measureSustainedPipelineKills(100, 2500, hitstopEnabled);
      expect(pipeMetrics.activeFrameCount).toBeGreaterThan(0);
      expect(pipeMetrics.peakOffsetPx).toBeGreaterThan(0.1);
      expect(pipeMetrics.peakOffsetPx).toBeLessThanOrEqual(
        DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx + 1e-6,
      );
      expect(
        pipeMetrics.maxUninterruptedActiveMs,
        `FeedbackPipeline(hitstop=${String(hitstopEnabled)}) 1 kill/100ms active=${pipeMetrics.maxUninterruptedActiveMs.toFixed(1)}ms must be <= 500ms`,
      ).toBeLessThanOrEqual(500);
      expect(
        pipeMetrics.maxCalmGapBetweenBurstsMs,
        `FeedbackPipeline(hitstop=${String(hitstopEnabled)}) 1 kill/100ms maxCalmGap=${pipeMetrics.maxCalmGapBetweenBurstsMs.toFixed(1)}ms must be >= 150ms`,
      ).toBeGreaterThanOrEqual(150);
      expect(pipeMetrics.calmGapCountAtLeast150Ms).toBeGreaterThanOrEqual(1);
    }
  });

  it('[R38-1 · P1] caps 1 kill / 50ms (20 kills/s) over 3000ms to <= 500ms continuous active shake, bounded peak, and >= 150ms calm refractory gap', () => {
    const controllerMetrics = measureSustainedControllerTrauma(50, 3000);
    expect(controllerMetrics.activeFrameCount).toBeGreaterThan(0);
    expect(controllerMetrics.peakOffsetPx).toBeGreaterThan(0.1);
    expect(controllerMetrics.peakOffsetPx).toBeLessThanOrEqual(
      DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx + 1e-6,
    );
    expect(
      controllerMetrics.maxUninterruptedActiveMs,
      `ScreenShakeController 1 kill/50ms uninterrupted active=${controllerMetrics.maxUninterruptedActiveMs.toFixed(1)}ms must be <= 500ms`,
    ).toBeLessThanOrEqual(500);
    expect(
      controllerMetrics.maxCalmGapBetweenBurstsMs,
      `ScreenShakeController 1 kill/50ms maxCalmGap=${controllerMetrics.maxCalmGapBetweenBurstsMs.toFixed(1)}ms must be >= 150ms`,
    ).toBeGreaterThanOrEqual(150);
    expect(controllerMetrics.calmGapCountAtLeast150Ms).toBeGreaterThanOrEqual(3);

    for (const hitstopEnabled of [true, false]) {
      const pipeMetrics = measureSustainedPipelineKills(50, 3000, hitstopEnabled);
      expect(pipeMetrics.activeFrameCount).toBeGreaterThan(0);
      expect(pipeMetrics.peakOffsetPx).toBeGreaterThan(0.1);
      expect(pipeMetrics.peakOffsetPx).toBeLessThanOrEqual(
        DEFAULT_FEEL_CONFIG.screenShake.normalMaxOffsetPx + 1e-6,
      );
      expect(
        pipeMetrics.maxUninterruptedActiveMs,
        `FeedbackPipeline(hitstop=${String(hitstopEnabled)}) 1 kill/50ms active=${pipeMetrics.maxUninterruptedActiveMs.toFixed(1)}ms must be <= 500ms`,
      ).toBeLessThanOrEqual(500);
      expect(
        pipeMetrics.maxCalmGapBetweenBurstsMs,
        `FeedbackPipeline(hitstop=${String(hitstopEnabled)}) 1 kill/50ms maxCalmGap=${pipeMetrics.maxCalmGapBetweenBurstsMs.toFixed(1)}ms must be >= 150ms`,
      ).toBeGreaterThanOrEqual(150);
      expect(pipeMetrics.calmGapCountAtLeast150Ms).toBeGreaterThanOrEqual(2);
    }
  });

  it('[R38-1 · P1] ScreenShakeController direct continuous addTrauma() enforces refractory window, reset() clears refractory state, and short bursts remain intact', () => {
    expect(MAX_CONTINUOUS_SHAKE_MS).toBeGreaterThan(0);
    expect(MAX_CONTINUOUS_SHAKE_MS).toBeLessThanOrEqual(500);
    expect(SHAKE_REFRACTORY_MS).toBeGreaterThanOrEqual(150);

    const shake = new ScreenShakeController();

    // 1. Short single impulse & 2-hit burst within < 420ms remain intact
    shake.addTrauma(0.5, 0, 1, false);
    shake.update(50);
    expect(shake.trauma).toBeGreaterThan(0.2);
    expect(shake.activeDurationMs).toBeCloseTo(50, 5);
    expect(shake.refractoryRemainingMs).toBe(0);
    shake.addTrauma(0.35, 0, 1, false);
    shake.update(50);
    expect(shake.trauma).toBeGreaterThan(0.3);
    expect(shake.activeDurationMs).toBeCloseTo(100, 5);
    const shortSample = shake.sample(DEFAULT_ACCESSIBILITY);
    expect(Math.hypot(shortSample.offsetX, shortSample.offsetY)).toBeGreaterThan(0.1);

    // 2. Continuous per-frame addTrauma() loop must terminate active window <= 500ms and enter refractory
    shake.reset();
    expect(shake.activeDurationMs).toBe(0);
    expect(shake.refractoryRemainingMs).toBe(0);
    let activeMsBeforeRefractory = 0;
    let enteredRefractory = false;
    for (let f = 0; f < 60; f += 1) {
      shake.addTrauma(0.5, 0, 1, false);
      shake.update(FRAME_MS);
      if (shake.trauma > 0) {
        activeMsBeforeRefractory += FRAME_MS;
      } else {
        enteredRefractory = true;
        break;
      }
    }
    expect(enteredRefractory, 'continuous addTrauma loop must trigger refractory within 60 frames').toBe(true);
    expect(activeMsBeforeRefractory).toBeLessThanOrEqual(500);
    expect(shake.activeDurationMs).toBe(0);
    expect(shake.refractoryRemainingMs).toBeGreaterThanOrEqual(150);
    expect(shake.sample(DEFAULT_ACCESSIBILITY)).toEqual({
      offsetX: 0,
      offsetY: 0,
      rotationRad: 0,
    });

    // While inside refractory window, new addTrauma() calls must be ignored
    shake.addTrauma(0.95, 1, 0, true);
    expect(shake.trauma).toBe(0);
    expect(shake.isHeavyActive).toBe(false);

    // 3. reset() immediately clears both continuousActiveMs and refractoryCooldownMs
    shake.reset();
    expect(shake.activeDurationMs).toBe(0);
    expect(shake.refractoryRemainingMs).toBe(0);
    shake.addTrauma(0.6, 0, 1, false);
    expect(shake.trauma).toBeCloseTo(0.6, 5);
    const afterReset = shake.sample(DEFAULT_ACCESSIBILITY);
    expect(Math.hypot(afterReset.offsetX, afterReset.offsetY)).toBeGreaterThan(0.1);

    // 4. sample() with accessibility shake-off is strictly pure / side-effect-free
    shake.update(100);
    const activeBeforeSample = shake.activeDurationMs;
    const traumaBeforeSample = shake.trauma;
    expect(activeBeforeSample).toBeGreaterThan(0);
    expect(traumaBeforeSample).toBeGreaterThan(0);
    const offA11y = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: false, shakeIntensity: 1 };
    const zeroIntensityA11y = { ...DEFAULT_ACCESSIBILITY, shakeEnabled: true, shakeIntensity: 0 };
    const scratch = { offsetX: 9, offsetY: -9, rotationRad: 0.5 };
    expect(shake.sample(offA11y)).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.sample(offA11y, scratch)).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.sample(zeroIntensityA11y)).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.activeDurationMs).toBe(activeBeforeSample);
    expect(shake.trauma).toBe(traumaBeforeSample);
    expect(shake.refractoryRemainingMs).toBe(0);

    // Pure sample(offA11y) also must NOT clear an active refractory window
    for (let f = 0; f < 40 && shake.refractoryRemainingMs === 0; f += 1) {
      shake.addTrauma(0.6, 0, 1, false);
      shake.update(FRAME_MS);
    }
    const refractoryBeforeSample = shake.refractoryRemainingMs;
    expect(refractoryBeforeSample).toBeGreaterThan(0);
    expect(shake.sample(offA11y)).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
    expect(shake.refractoryRemainingMs).toBe(refractoryBeforeSample);
    expect(shake.trauma).toBe(0);
  });

  it('[R38-1 · P1] FeedbackPipeline.setAccessibility({ shakeEnabled: false }) resets shake atomically mid-shake and re-enabling starts cleanly', () => {
    const pipeline = new FeedbackPipeline({
      seed: 20261204,
      feelConfig: { hitstop: { enabled: false } },
    });
    const stepScratch: MutableFeedbackStepResult = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    };
    const makeKill = (id: string): RenderKillEvent => ({
      type: 'kill',
      targetId: id,
      kind: 'crawler',
      x: 270,
      y: 360,
      radius: 17,
      angle: -Math.PI / 2,
      overkillDamage: 8,
      isBoss: false,
      isSplit: false,
    });

    // Mid-shake disable resets trauma, activeDurationMs, and refractory atomically
    pipeline.ingest([makeKill('a11y-active')]);
    const activeStep = pipeline.stepInto(50, stepScratch);
    expect(pipeline.screenShake.trauma).toBeGreaterThan(0);
    expect(pipeline.screenShake.activeDurationMs).toBeGreaterThan(0);
    expect(Math.hypot(activeStep.shakeOffset.offsetX, activeStep.shakeOffset.offsetY)).toBeGreaterThan(0);

    pipeline.setAccessibility({ shakeEnabled: false });
    expect(pipeline.screenShake.trauma).toBe(0);
    expect(pipeline.screenShake.activeDurationMs).toBe(0);
    expect(pipeline.screenShake.refractoryRemainingMs).toBe(0);
    const disabledStep = pipeline.stepInto(FRAME_MS, stepScratch);
    expect(disabledStep.shakeOffset).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });

    // Re-enabling starts cleanly with zero residual state and accepts new shake immediately
    pipeline.setAccessibility({ shakeEnabled: true, shakeIntensity: 1 });
    expect(pipeline.screenShake.trauma).toBe(0);
    expect(pipeline.screenShake.activeDurationMs).toBe(0);
    expect(pipeline.screenShake.refractoryRemainingMs).toBe(0);
    pipeline.ingest([makeKill('a11y-resumed')]);
    expect(pipeline.screenShake.trauma).toBeGreaterThan(0);
    const resumedStep = pipeline.stepInto(FRAME_MS, stepScratch);
    expect(Math.hypot(resumedStep.shakeOffset.offsetX, resumedStep.shakeOffset.offsetY)).toBeGreaterThan(0);

    // Disabling mid-refractory also resets refractory so re-enabling starts cleanly
    for (let f = 0; f < 40 && pipeline.screenShake.refractoryRemainingMs === 0; f += 1) {
      pipeline.screenShake.addTrauma(0.6, 0, 1, false);
      pipeline.stepInto(FRAME_MS, stepScratch);
    }
    expect(pipeline.screenShake.refractoryRemainingMs).toBeGreaterThan(0);
    pipeline.setAccessibility({ shakeEnabled: false });
    expect(pipeline.screenShake.refractoryRemainingMs).toBe(0);
    pipeline.setAccessibility({ shakeEnabled: true });
    pipeline.ingest([makeKill('a11y-after-refractory')]);
    expect(pipeline.screenShake.trauma).toBeGreaterThan(0);
  });

  it('[R38-1 · P2] ScreenShakeController handles large dtMs overshoot, slow/zero decay tab-resume, invalid inputs, and staccato calm gaps', () => {
    // 1. Large dtMs hitch overshoot: continuousActiveMs=400, trauma=1.0, update(250) -> postCapElapsedMs=230 > 180 => refractory=0
    const hitchShake = new ScreenShakeController();
    for (let i = 0; i < 4; i += 1) {
      hitchShake.addTrauma(1.0, 0, 1, false);
      hitchShake.update(100);
    }
    hitchShake.addTrauma(1.0, 0, 1, false);
    expect(hitchShake.activeDurationMs).toBeCloseTo(400, 5);
    expect(hitchShake.trauma).toBeCloseTo(1.0, 5);
    expect(hitchShake.refractoryRemainingMs).toBe(0);

    hitchShake.update(250);
    expect(hitchShake.trauma).toBe(0);
    expect(hitchShake.activeDurationMs).toBe(0);
    expect(hitchShake.refractoryRemainingMs).toBe(0);

    // Partial overshoot deducts exact post-cap elapsed time from refractory, then large update clears refractory cleanly
    hitchShake.reset();
    for (let i = 0; i < 4; i += 1) {
      hitchShake.addTrauma(1.0, 0, 1, false);
      hitchShake.update(100);
    }
    hitchShake.addTrauma(1.0, 0, 1, false);
    hitchShake.update(120); // cap at +20ms -> postCapElapsedMs=100 -> refractory=80
    expect(hitchShake.trauma).toBe(0);
    expect(hitchShake.activeDurationMs).toBe(0);
    expect(hitchShake.refractoryRemainingMs).toBeCloseTo(SHAKE_REFRACTORY_MS - 100, 5);
    hitchShake.update(200);
    expect(hitchShake.refractoryRemainingMs).toBe(0);
    expect(hitchShake.trauma).toBe(0);
    hitchShake.addTrauma(0.5, 0, 1, false);
    expect(hitchShake.trauma).toBeCloseTo(0.5, 5);

    // 2. Slow/zero decayPerSec (0.5 and 0), trauma=1.0, tab resume update(1000) -> postCapElapsedMs=580 > 180 => refractory=0, trauma=0
    for (const decayPerSec of [0.5, 0]) {
      const slowShake = new ScreenShakeController({ decayPerSec });
      slowShake.addTrauma(1.0, 0, 1, false);
      slowShake.update(1000);
      expect(slowShake.trauma).toBe(0);
      expect(slowShake.activeDurationMs).toBe(0);
      expect(slowShake.refractoryRemainingMs).toBe(0);
      slowShake.addTrauma(0.4, 0, 1, false);
      expect(slowShake.trauma).toBeCloseTo(0.4, 5);
    }

    // 3. Invalid dtMs (<=0 / NaN / Infinity) and amount (<=0 / NaN / Infinity) are safe no-ops
    const guardShake = new ScreenShakeController();
    for (const badAmount of [0, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      guardShake.addTrauma(badAmount, 0, 1, false);
      expect(guardShake.trauma).toBe(0);
      expect(guardShake.activeDurationMs).toBe(0);
      expect(guardShake.refractoryRemainingMs).toBe(0);
    }
    guardShake.addTrauma(0.6, 0, 1, false);
    guardShake.update(50);
    const snapTrauma = guardShake.trauma;
    const snapActive = guardShake.activeDurationMs;
    const snapRefractory = guardShake.refractoryRemainingMs;
    for (const badDt of [0, -16, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      guardShake.update(badDt);
      expect(guardShake.trauma).toBe(snapTrauma);
      expect(guardShake.activeDurationMs).toBe(snapActive);
      expect(guardShake.refractoryRemainingMs).toBe(snapRefractory);
    }
    for (const badAmount of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      guardShake.addTrauma(badAmount, Number.NaN, Number.POSITIVE_INFINITY, true);
      expect(guardShake.trauma).toBe(snapTrauma);
      expect(guardShake.activeDurationMs).toBe(snapActive);
    }
    const guardSample = guardShake.sample(DEFAULT_ACCESSIBILITY);
    expect(Number.isFinite(guardSample.offsetX)).toBe(true);
    expect(Number.isFinite(guardSample.offsetY)).toBe(true);
    expect(Number.isFinite(guardSample.rotationRad)).toBe(true);

    // 4. Staccato calm gaps: 140ms (< 150ms CALM_RESET_MS) accumulates to refractory; 160ms (>= 150ms) resets activeDurationMs
    const staccatoShake = new ScreenShakeController();
    for (let burst = 0; burst < 4; burst += 1) {
      staccatoShake.addTrauma(0.38, 0, 1, false);
      staccatoShake.update(100); // decays 0.38 in 100ms at default decayPerSec=3.8
      expect(staccatoShake.trauma).toBe(0);
      expect(staccatoShake.refractoryRemainingMs).toBe(0);
      staccatoShake.update(140); // < 150ms calm gap does NOT reset continuousActiveMs
      expect(staccatoShake.activeDurationMs).toBeCloseTo((burst + 1) * 100, 3);
    }
    // 5th burst pushes accumulated active time past 420ms -> enters refractory
    staccatoShake.addTrauma(0.38, 0, 1, false);
    staccatoShake.update(50);
    expect(staccatoShake.trauma).toBe(0);
    expect(staccatoShake.activeDurationMs).toBe(0);
    expect(staccatoShake.refractoryRemainingMs).toBeCloseTo(SHAKE_REFRACTORY_MS - 30, 3);

    // 160ms (>= 150ms) calm gaps reset activeDurationMs every cycle and never trip refractory
    staccatoShake.reset();
    for (let burst = 0; burst < 6; burst += 1) {
      staccatoShake.addTrauma(0.38, 0, 1, false);
      staccatoShake.update(100);
      expect(staccatoShake.activeDurationMs).toBeCloseTo(100, 3);
      expect(staccatoShake.refractoryRemainingMs).toBe(0);
      staccatoShake.update(160);
      expect(staccatoShake.activeDurationMs).toBe(0);
      expect(staccatoShake.refractoryRemainingMs).toBe(0);
    }
  });

  it('[R38-1 · P1] FeedbackPipeline.ingest handles modern sim enemy kinds without throwing TypeError on PALETTE.enemies lookup', () => {
    const pipeline = new FeedbackPipeline({ seed: 20261202 });
    const modernSimKinds = [
      'cinder-crawler',
      'ash-bulwark',
      'ember-spitter',
      'kiln-ram',
      'slag-aegis',
      'scorch-hexer',
    ] as const;

    for (let i = 0; i < modernSimKinds.length; i += 1) {
      const rawKind = modernSimKinds[i]!;
      pipeline.particles.clear();
      const killEvent: RenderKillEvent = {
        type: 'kill',
        targetId: `modern-${i}`,
        kind: rawKind as unknown as RenderKillEvent['kind'],
        x: 240 + i * 10,
        y: 340,
        radius: 18,
        angle: -Math.PI / 2,
        overkillDamage: 12,
        isBoss: false,
        isSplit: false,
      };
      expect(() => pipeline.ingest([killEvent])).not.toThrow();

      const shards = pipeline.particles.getActiveView().filter((p) => p.kind === 'shell_shard');
      expect(shards.length).toBeGreaterThan(0);
      expect(shards[0]!.color).toBe(PALETTE.enemies.crawler.shell);
    }

    // Modern boss kind also falls back safely to boss shell palette without throwing
    pipeline.particles.clear();
    const bossKill: RenderKillEvent = {
      type: 'kill',
      targetId: 'modern-boss',
      kind: 'tidebringer-ironspine' as unknown as RenderKillEvent['kind'],
      x: 270,
      y: 260,
      radius: 36,
      angle: -Math.PI / 2,
      overkillDamage: 40,
      isBoss: true,
      isSplit: false,
    };
    expect(() => pipeline.ingest([bossKill])).not.toThrow();
    const bossShards = pipeline.particles.getActiveView().filter((p) => p.kind === 'shell_shard');
    expect(bossShards.length).toBeGreaterThan(0);
    expect(bossShards[0]!.color).toBe(PALETTE.enemies.boss.shell);

    // Known EnemyArchetype keys retain their exact palette colors
    pipeline.particles.clear();
    pipeline.ingest([
      {
        type: 'kill',
        targetId: 'known-armored',
        kind: 'armored',
        x: 270,
        y: 320,
        radius: 22,
        angle: -Math.PI / 2,
        overkillDamage: 0,
        isBoss: false,
        isSplit: false,
      },
    ]);
    const armoredShards = pipeline.particles.getActiveView().filter((p) => p.kind === 'shell_shard');
    expect(armoredShards.length).toBeGreaterThan(0);
    expect(armoredShards[0]!.color).toBe(PALETTE.enemies.armored.shell);
  });

  it('[R38-5b · P2] FeedbackPipeline.overPenTrails preserves array identity and makes zero filter/map/slice/getActive allocations across 120 frames', () => {
    const pipeline = new FeedbackPipeline({
      seed: 20261203,
      feelConfig: { hitstop: { enabled: false } },
    });
    const stepScratch: MutableFeedbackStepResult = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    };

    const makePierceHit = (seq: number): RenderSimEvent => ({
      type: 'hit',
      targetId: `pierce-${seq}`,
      x: 260 + (seq % 5) * 12,
      y: 360 - (seq % 4) * 16,
      damage: 54,
      isCrit: false,
      shieldDamage: 0,
      hpDamage: 54,
      armorMitigated: false,
      hardness: 0.2,
      piercedCount: 2,
      angle: -Math.PI / 2,
    });

    // Warm up one trail and verify exact field compatibility + same-frame reference stability
    pipeline.ingest([makePierceHit(0)]);
    const refA = pipeline.overPenTrails;
    const refB = pipeline.overPenTrails;
    expect(refA).toBe(refB);
    expect(refA.length).toBe(1);
    const firstSeg = refA[0]!;
    expect(firstSeg.x2).toBe(260);
    expect(firstSeg.y2).toBe(360);
    expect(firstSeg.width).toBeGreaterThan(0);
    expect(firstSeg.alpha).toBeCloseTo(1, 5);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const getActiveSpy = vi.spyOn(pipeline.particles, 'getActive');
    const trailPushSpy = vi.spyOn(refA as OverPenTrailSegment[], 'push');

    const observedSegmentRefs = new Set<OverPenTrailSegment>();
    observedSegmentRefs.add(firstSeg);
    let maxObservedTrails = 1;

    for (let frame = 1; frame <= 120; frame += 1) {
      if (frame % 3 === 0) {
        pipeline.ingest([makePierceHit(frame)]);
      }
      pipeline.stepInto(FRAME_MS, stepScratch);

      const read1 = pipeline.overPenTrails;
      const read2 = pipeline.overPenTrails;
      expect(read1).toBe(refA);
      expect(read2).toBe(refA);
      if (read1.length > maxObservedTrails) {
        maxObservedTrails = read1.length;
      }
      for (let i = 0; i < read1.length; i += 1) {
        const seg = read1[i]!;
        expect(Number.isFinite(seg.x1)).toBe(true);
        expect(Number.isFinite(seg.y1)).toBe(true);
        expect(Number.isFinite(seg.x2)).toBe(true);
        expect(Number.isFinite(seg.y2)).toBe(true);
        expect(seg.width).toBeGreaterThan(0);
        expect(seg.alpha).toBeGreaterThan(0);
        observedSegmentRefs.add(seg);
      }
    }

    expect(maxObservedTrails).toBeGreaterThanOrEqual(2);
    expect(
      observedSegmentRefs.size,
      `pooled trail segments (${observedSegmentRefs.size}) must stay bounded to peak concurrent trails (${maxObservedTrails}) rather than allocating per frame`,
    ).toBeLessThanOrEqual(maxObservedTrails);
    expect(filterSpy, 'overPenTrails must make 0 Array.prototype.filter calls').toHaveBeenCalledTimes(0);
    expect(mapSpy, 'overPenTrails must make 0 Array.prototype.map calls').toHaveBeenCalledTimes(0);
    expect(sliceSpy, 'overPenTrails must make 0 Array.prototype.slice calls').toHaveBeenCalledTimes(0);
    expect(getActiveSpy, 'overPenTrails must not call particles.getActive()').toHaveBeenCalledTimes(0);
    expect(trailPushSpy, 'overPenTrails must write by index with 0 push() calls on scratch array').toHaveBeenCalledTimes(0);

    // reset() clears active trails while keeping array identity intact
    pipeline.reset();
    expect(pipeline.overPenTrails).toBe(refA);
    expect(pipeline.overPenTrails.length).toBe(0);
  });

  it('[R38-5b · P2] FeedbackPipeline.overPenTrails stays fresh across direct particles mutations, grows cleanly beyond 16 pooled trails, and fire fallback handles unknown weaponId', () => {
    const pipeline = new FeedbackPipeline({
      seed: 20261205,
      feelConfig: {
        hitstop: { enabled: false },
        screenShake: { fireTrauma: 0.2 },
      },
    });
    const stepScratch: MutableFeedbackStepResult = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    };

    // 1. Direct particles.emitOverPenTrail() and particles.clear() reflect IMMEDIATELY without stale cache
    const ref = pipeline.overPenTrails;
    expect(ref.length).toBe(0);

    pipeline.particles.emitOverPenTrail(100, 320, 180, 240, 2);
    const afterDirectEmit = pipeline.overPenTrails;
    expect(afterDirectEmit).toBe(ref);
    expect(afterDirectEmit.length).toBe(1);
    expect(afterDirectEmit[0]!.x1).toBe(100);
    expect(afterDirectEmit[0]!.y1).toBe(320);
    expect(afterDirectEmit[0]!.x2).toBe(180);
    expect(afterDirectEmit[0]!.y2).toBe(240);
    expect(afterDirectEmit[0]!.width).toBeGreaterThan(0);
    expect(afterDirectEmit[0]!.alpha).toBeCloseTo(1, 5);

    pipeline.particles.clear();
    const afterDirectClear = pipeline.overPenTrails;
    expect(afterDirectClear).toBe(ref);
    expect(afterDirectClear.length).toBe(0);

    // 2. Emit 24 concurrent over-penetration trails (> initial 16 pool) with zero filter/map/slice/getActive/push
    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const getActiveSpy = vi.spyOn(pipeline.particles, 'getActive');
    const trailPushSpy = vi.spyOn(ref as OverPenTrailSegment[], 'push');

    for (let i = 0; i < 24; i += 1) {
      pipeline.particles.emitOverPenTrail(80 + i * 5, 360, 120 + i * 5, 260, (i % 3) + 1);
    }
    const grown1 = pipeline.overPenTrails;
    expect(grown1).toBe(ref);
    expect(grown1.length).toBe(24);
    const firstPassRefs = new Set<OverPenTrailSegment>();
    for (let i = 0; i < grown1.length; i += 1) {
      const seg = grown1[i]!;
      expect(seg.x1).toBe(80 + i * 5);
      expect(seg.x2).toBe(120 + i * 5);
      expect(seg.width).toBeGreaterThan(0);
      expect(seg.alpha).toBeCloseTo(1, 5);
      firstPassRefs.add(seg);
    }
    expect(firstPassRefs.size).toBe(24);

    // Second read reuses all 24 pooled segment objects with zero new segment allocations
    const grown2 = pipeline.overPenTrails;
    expect(grown2).toBe(ref);
    expect(grown2.length).toBe(24);
    for (let i = 0; i < grown2.length; i += 1) {
      expect(firstPassRefs.has(grown2[i]!)).toBe(true);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(getActiveSpy).toHaveBeenCalledTimes(0);
    expect(trailPushSpy).toHaveBeenCalledTimes(0);

    // Expire all 24 trails via stepInto -> shrinks cleanly to 0 while keeping array identity
    pipeline.stepInto(200, stepScratch);
    const afterExpire = pipeline.overPenTrails;
    expect(afterExpire).toBe(ref);
    expect(afterExpire.length).toBe(0);

    // 3. fire event with unknown weaponId safely falls back without NaN/TypeError
    const unknownFire: RenderFireEvent = {
      type: 'fire',
      weaponId: 'plasma_rail_v2' as unknown as WeaponKind,
      x: 270,
      y: 420,
      angle: -Math.PI / 2,
    };
    expect(() => pipeline.ingest([unknownFire])).not.toThrow();
    expect(Number.isFinite(pipeline.recoilOffset)).toBe(true);
    expect(pipeline.recoilOffset).toBe(3); // autocannon fallback recoil
    expect(Number.isFinite(pipeline.screenShake.trauma)).toBe(true);
    expect(pipeline.screenShake.trauma).toBeGreaterThan(0);

    const unknownFireNaNRecoil: RenderFireEvent = {
      type: 'fire',
      weaponId: 'unknown_experimental' as unknown as WeaponKind,
      x: 270,
      y: 420,
      angle: -Math.PI / 2,
      recoil: Number.NaN,
    };
    pipeline.reset();
    expect(() => pipeline.ingest([unknownFireNaNRecoil])).not.toThrow();
    expect(Number.isFinite(pipeline.recoilOffset)).toBe(true);
    expect(pipeline.recoilOffset).toBe(3);
    const fireStep = pipeline.stepInto(FRAME_MS, stepScratch);
    expect(Number.isFinite(fireStep.shakeOffset.offsetX)).toBe(true);
    expect(Number.isFinite(fireStep.shakeOffset.offsetY)).toBe(true);
    expect(Number.isFinite(fireStep.shakeOffset.rotationRad)).toBe(true);
  });
});
