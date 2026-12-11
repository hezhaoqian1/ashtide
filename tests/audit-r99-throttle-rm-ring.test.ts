import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REDLINE_MAX_RATIO,
  DEFAULT_REDLINE_MIN_RATIO,
  REDLINE_ENTER_FLASH_MS,
  createThrottleRedlineScratch,
  resolveThrottleRedlineState,
  type ThrottleRedlineInput,
} from '../src/render/throttleRedline.ts';

const EXPECTED_RING_START_SCALE = 1.0;
const EXPECTED_STEADY_RING_ALPHA = 0.78;

function makeEnterInput(redlineEnterElapsedMs: number): ThrottleRedlineInput {
  return {
    heatRatio: 0.78,
    overheated: false,
    visualTimeMs: 140,
    throttleTier: 2,
    redlineMinRatio: DEFAULT_REDLINE_MIN_RATIO,
    redlineMaxRatio: DEFAULT_REDLINE_MAX_RATIO,
    redlineEnterElapsedMs,
    shakeEnabled: true,
    shakeIntensity: 1,
  };
}

describe('[R99-P1-1 · P1] throttleRedline freezes redlineEnterRingScale under reducedMotion=true', () => {
  it('holds redlineEnterRingScale strictly constant at REDLINE_ENTER_RING_START_SCALE (1.0) across [0, REDLINE_ENTER_FLASH_MS) when reducedMotion=true while keeping steady ring cue and 0 flash', () => {
    const scratch = createThrottleRedlineScratch();
    const samplesMs = [0, 16, 56, 140, 210, REDLINE_ENTER_FLASH_MS - 1];

    for (const flashEnabled of [false, true]) {
      for (const flashIntensity of [0, 0.5, 1]) {
        for (const elapsedMs of samplesMs) {
          const st = resolveThrottleRedlineState(
            makeEnterInput(elapsedMs),
            { flashEnabled, flashIntensity, reducedMotion: true },
            scratch,
          );
          expect(st).toBe(scratch);
          expect(
            st.redlineEnterRingScale,
            `RM=true flashEnabled=${flashEnabled} fi=${flashIntensity} t=${elapsedMs}ms: zero radial expansion`,
          ).toBe(EXPECTED_RING_START_SCALE);
          expect(st.redlineEnterFlashAlpha).toBe(0);
          expect(st.redlineEnterSteadyRingAlpha).toBe(EXPECTED_STEADY_RING_ALPHA);
        }
      }
    }

    // Expired or negative elapsedMs still clears cleanly under reducedMotion=true
    for (const outMs of [-1, REDLINE_ENTER_FLASH_MS, REDLINE_ENTER_FLASH_MS + 50, Number.NaN]) {
      const st = resolveThrottleRedlineState(
        makeEnterInput(outMs),
        { flashEnabled: true, flashIntensity: 1, reducedMotion: true },
        scratch,
      );
      expect(st.redlineEnterRingScale, `outMs=${String(outMs)}`).toBe(0);
      expect(st.redlineEnterSteadyRingAlpha, `outMs=${String(outMs)}`).toBe(0);
      expect(st.redlineEnterFlashAlpha, `outMs=${String(outMs)}`).toBe(0);
    }
  });

  it('negative control: reducedMotion=false still expands redlineEnterRingScale smoothly from 1.0 to 1.85', () => {
    const start = resolveThrottleRedlineState(makeEnterInput(0), {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    const mid = resolveThrottleRedlineState(makeEnterInput(REDLINE_ENTER_FLASH_MS * 0.5), {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    const nearEnd = resolveThrottleRedlineState(makeEnterInput(REDLINE_ENTER_FLASH_MS - 1), {
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
    });
    expect(start.redlineEnterRingScale).toBeCloseTo(1.0, 6);
    expect(mid.redlineEnterRingScale).toBeCloseTo(1.6375, 6);
    expect(nearEnd.redlineEnterRingScale).toBeCloseTo(1.85, 2);
  });
});
