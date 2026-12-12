import { describe, expect, it } from 'vitest';
import {
  CameraShakeController,
  MAX_CONTINUOUS_ACTIVE_MS,
  MAX_SHAKE_PX,
  SHAKE_IMPULSE_PRESETS,
  SHAKE_REFRACTORY_MS,
  type MutableShakeOffset,
  type ShakeImpulseKind,
} from '../src/game/cameraShake.ts';

const MAX_CONTINUOUS_MS = MAX_CONTINUOUS_ACTIVE_MS;
const MIN_REFRACTORY_MS = SHAKE_REFRACTORY_MS;
const ZERO_EPS = 1e-6;

interface ContinuousShakeMetrics {
  readonly maxUninterruptedActiveMs: number;
  readonly minPostCutoffRefractoryMs: number;
  readonly cutoffCount: number;
  readonly peakMagPx: number;
  readonly totalActiveFrames: number;
}

function measureStream(
  frameDts: readonly number[],
  totalDurationMs: number,
  onFrame: (ctrl: CameraShakeController, elapsedMs: number, frameIndex: number) => void,
): ContinuousShakeMetrics {
  const ctrl = new CameraShakeController();
  const scratch: MutableShakeOffset = { x: 0, y: 0 };

  let elapsedMs = 0;
  let frameIndex = 0;
  let curActiveMs = 0;
  let maxUninterruptedActiveMs = 0;
  let curCalmMs = 0;
  let peakMagPx = 0;
  let totalActiveFrames = 0;

  let prevBurstHitCutoff = false;
  let cutoffCount = 0;
  let minPostCutoffRefractoryMs = Number.POSITIVE_INFINITY;

  while (elapsedMs < totalDurationMs - ZERO_EPS) {
    const dtMs = frameDts[frameIndex % frameDts.length]!;
    onFrame(ctrl, elapsedMs, frameIndex);

    const off = ctrl.sample(dtMs, false, scratch);
    expect(off).toBe(scratch);
    const mag = Math.hypot(off.x, off.y);
    if (mag > peakMagPx) {
      peakMagPx = mag;
    }

    const inRefractory = ctrl.getRefractoryRemainingMs() > 0;
    if (inRefractory) {
      expect(off).toEqual({ x: 0, y: 0 });
      expect(ctrl.getActivePulseCount()).toBe(0);
    }

    const isActive = mag > 0 || ctrl.getActivePulseCount() > 0;
    if (isActive) {
      if (prevBurstHitCutoff && curCalmMs > 0) {
        cutoffCount += 1;
        if (curCalmMs < minPostCutoffRefractoryMs) {
          minPostCutoffRefractoryMs = curCalmMs;
        }
        prevBurstHitCutoff = false;
      }
      curCalmMs = 0;
      curActiveMs += dtMs;
      totalActiveFrames += 1;
      if (curActiveMs > maxUninterruptedActiveMs) {
        maxUninterruptedActiveMs = curActiveMs;
      }
    } else {
      if (inRefractory) {
        prevBurstHitCutoff = true;
      }
      curActiveMs = 0;
      curCalmMs += dtMs;
    }

    elapsedMs += dtMs;
    frameIndex += 1;
  }

  return {
    maxUninterruptedActiveMs,
    minPostCutoffRefractoryMs,
    cutoffCount,
    peakMagPx,
    totalActiveFrames,
  };
}

describe('R38-C CameraShakeController 420ms hard continuous cutoff & 180ms refractory invariant', () => {
  it('enforces <= 420ms max uninterrupted active shake and >= 180ms zero-output refractory across 60Hz, 30Hz, 20Hz, and VSync jitter', () => {
    const cadences: ReadonlyArray<{ readonly label: string; readonly dts: readonly number[] }> = [
      { label: '60Hz (16.67ms)', dts: [1000 / 60] },
      { label: '30Hz (33.33ms)', dts: [1000 / 30] },
      { label: '20Hz (50ms)', dts: [50] },
      { label: 'VSync jitter (25-45ms)', dts: [25, 33, 45, 28, 41, 36, 44, 29] },
    ];

    const streams: ReadonlyArray<{
      readonly label: string;
      readonly onFrame: (ctrl: CameraShakeController, elapsedMs: number, frameIndex: number) => void;
    }> = [
      {
        label: 'T20 boss_spawn + kills + escalating heavy chain',
        onFrame: (ctrl, elapsedMs, frameIndex) => {
          const cycleMs = elapsedMs % 600;
          if (cycleMs < 60) {
            ctrl.trigger('boss_spawn', Math.PI / 2);
          } else if (cycleMs >= 160 && cycleMs < 230) {
            ctrl.trigger('turret_hit', Math.PI / 2);
          } else if (cycleMs >= 230 && cycleMs < 300) {
            ctrl.trigger('overheat_blast', Math.PI / 2);
          } else if (frameIndex % 2 === 0) {
            ctrl.trigger('kill', Math.PI / 2);
          }
        },
      },
      {
        label: 'rapid mixed light + heavy + boss_phase_change + overheat_blast',
        onFrame: (ctrl, _elapsedMs, frameIndex) => {
          const mod = frameIndex % 5;
          if (mod === 0) {
            ctrl.trigger('kill', Math.PI / 2);
          } else if (mod === 1) {
            ctrl.trigger('boss_spawn', Math.PI / 2);
          } else if (mod === 2) {
            ctrl.trigger('boss_phase_change', Math.PI / 2);
          } else if (mod === 3) {
            ctrl.trigger('turret_hit', Math.PI / 2);
          } else {
            ctrl.trigger('overheat_blast', Math.PI / 2);
          }
        },
      },
      {
        label: 'continuous low-trauma light stream + escalation at ~250ms',
        onFrame: (ctrl, elapsedMs) => {
          const phase = elapsedMs % 650;
          if (phase >= 240 && phase < 290) {
            ctrl.trigger('overheat_blast', Math.PI / 2);
          } else {
            ctrl.addImpulse(1.4, Math.PI / 2, 180);
          }
        },
      },
    ];

    expect(MAX_CONTINUOUS_ACTIVE_MS).toBe(420);
    expect(SHAKE_REFRACTORY_MS).toBe(180);

    for (const cadence of cadences) {
      let cadenceCutoffs = 0;
      for (const stream of streams) {
        const metrics = measureStream(cadence.dts, 3600, stream.onFrame);
        cadenceCutoffs += metrics.cutoffCount;
        expect(metrics.totalActiveFrames, `${cadence.label} / ${stream.label}: must emit shake`).toBeGreaterThan(0);
        expect(
          metrics.peakMagPx,
          `${cadence.label} / ${stream.label}: peakMagPx <= MAX_SHAKE_PX`,
        ).toBeLessThanOrEqual(MAX_SHAKE_PX + ZERO_EPS);
        expect(
          metrics.maxUninterruptedActiveMs,
          `${cadence.label} / ${stream.label}: maxUninterruptedActiveMs=${metrics.maxUninterruptedActiveMs.toFixed(2)}ms must never exceed ${MAX_CONTINUOUS_MS}ms`,
        ).toBeLessThanOrEqual(MAX_CONTINUOUS_MS + ZERO_EPS);
        if (metrics.cutoffCount > 0) {
          expect(
            metrics.minPostCutoffRefractoryMs,
            `${cadence.label} / ${stream.label}: post-cutoff calm=${metrics.minPostCutoffRefractoryMs.toFixed(2)}ms must be >= ${MIN_REFRACTORY_MS}ms`,
          ).toBeGreaterThanOrEqual(MIN_REFRACTORY_MS - ZERO_EPS);
        }
      }
      expect(cadenceCutoffs, `${cadence.label}: at least one stream must exercise hard cutoff + refractory`).toBeGreaterThan(0);
    }
  });

  it('hard-cuts escalating overheat_blast scheduled at 250ms strictly at <= 420ms and rejects all impulses during 180ms refractory', () => {
    const ctrl = new CameraShakeController();
    const dtMs = 20;

    // Build 250ms of continuous active shake (< 260ms escalation threshold) with light + boss_spawn
    expect(ctrl.addImpulse(1.5, Math.PI / 2, 160)).toBeGreaterThan(0);
    let activeMs = 0;
    for (let i = 0; i < 7; i += 1) {
      const off = ctrl.sample(dtMs, false);
      expect(Math.hypot(off.x, off.y) > 0 || ctrl.getActivePulseCount() > 0).toBe(true);
      activeMs += dtMs;
    }
    // 140ms active so far; chain another light impulse to reach 240ms active
    expect(ctrl.addImpulse(1.5, Math.PI / 2, 160)).toBeGreaterThan(0);
    for (let i = 0; i < 5; i += 1) {
      const off = ctrl.sample(dtMs, false);
      expect(Math.hypot(off.x, off.y) > 0 || ctrl.getActivePulseCount() > 0).toBe(true);
      activeMs += dtMs;
    }
    expect(activeMs).toBe(240);

    // Trigger escalating heavy overheat_blast (215ms duration -> 240 + 215 = 455ms without cutoff!)
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);

    let cutoffReached = false;
    for (let step = 0; step < 20; step += 1) {
      const off = ctrl.sample(dtMs, false);
      const mag = Math.hypot(off.x, off.y);
      if (mag > 0 || ctrl.getActivePulseCount() > 0) {
        activeMs += dtMs;
      } else {
        cutoffReached = true;
        expect(off).toEqual({ x: 0, y: 0 });
        expect(ctrl.getActivePulseCount()).toBe(0);
        break;
      }
    }

    expect(cutoffReached, 'escalating overheat_blast must cut off cleanly').toBe(true);
    expect(
      activeMs,
      `escalating overheat_blast uninterrupted activeMs=${activeMs}ms must be <= ${MAX_CONTINUOUS_MS}ms`,
    ).toBeLessThanOrEqual(MAX_CONTINUOUS_MS);

    // During the entire 180ms refractory rest window (9 x 20ms frames after exact 420ms cutoff),
    // EVERY impulse including heavy/escalating overheat_blast MUST return 0 and sample() MUST return {0,0}
    const rejectKinds: readonly ShakeImpulseKind[] = [
      'crit',
      'kill',
      'boss_spawn',
      'boss_phase_change',
      'turret_hit',
      'overheat_blast',
    ];
    for (let f = 0; f < 9; f += 1) {
      for (const kind of rejectKinds) {
        expect(
          ctrl.trigger(kind, Math.PI / 2),
          `refractory frame ${f} (${f * dtMs}ms < 180ms) must reject ${kind}`,
        ).toBe(0);
      }
      const off = ctrl.sample(dtMs, false);
      expect(off).toEqual({ x: 0, y: 0 });
      expect(ctrl.getActivePulseCount()).toBe(0);
    }

    // After exact 180ms refractory expires, new impulse is accepted immediately
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    const resumed = ctrl.sample(16, false);
    expect(Math.hypot(resumed.x, resumed.y)).toBeGreaterThan(0.5);
  });

  it('accounts for exact large single-step dtMs overshoot across the 420ms cutoff without under- or over-counting refractory', () => {
    // Helper: advance controller to exact 380ms continuous active with an active pulse having 140ms left
    const prepareAt380Ms = (): CameraShakeController => {
      const ctrl = new CameraShakeController();
      expect(ctrl.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
      for (let i = 0; i < 9; i += 1) {
        ctrl.sample(20, false);
      }
      // 180ms active; schedule 200ms pulse (180 + 200 = 380 <= 420)
      expect(ctrl.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
      for (let i = 0; i < 3; i += 1) {
        ctrl.sample(20, false);
      }
      // 240ms active; schedule escalating overheat_blast so pulse extends to 420ms+
      expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
      for (let i = 0; i < 7; i += 1) {
        ctrl.sample(20, false);
      }
      // Now at 380ms continuous active with active pulse still alive
      expect(ctrl.getActivePulseCount()).toBeGreaterThan(0);
      return ctrl;
    };

    // Case A: Partial overshoot — dt=120ms from 380ms crosses 420ms at +40ms -> 80ms post-cap -> exact 100ms refractory left
    const partial = prepareAt380Ms();
    expect(partial.sample(120, false)).toEqual({ x: 0, y: 0 });
    expect(partial.getActivePulseCount()).toBe(0);
    expect(partial.trigger('overheat_blast', Math.PI / 2)).toBe(0);

    // Advance 95ms (still 5ms refractory remaining -> must still reject)
    expect(partial.sample(95, false)).toEqual({ x: 0, y: 0 });
    expect(partial.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    expect(partial.trigger('crit', Math.PI / 2)).toBe(0);

    // Advance final 5ms -> refractory reaches exact 0 -> accepts immediately
    expect(partial.sample(5, false)).toEqual({ x: 0, y: 0 });
    expect(partial.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);

    // Case B: Full overshoot — dt=300ms from 380ms -> 260ms post-cap >= 180ms -> refractory=0, zero output on crossing frame
    const full = prepareAt380Ms();
    expect(full.sample(300, false)).toEqual({ x: 0, y: 0 });
    expect(full.getActivePulseCount()).toBe(0);
    expect(full.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);

    // Case C: Huge dt=500ms where active pulse expires mid-step past 420ms (300ms + 180ms remaining -> 480ms >= 420, 380ms post-cap)
    const huge = new CameraShakeController();
    expect(huge.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    for (let i = 0; i < 9; i += 1) {
      huge.sample(20, false);
    }
    expect(huge.addImpulse(1.5, Math.PI / 2, 220)).toBeGreaterThan(0);
    for (let i = 0; i < 6; i += 1) {
      huge.sample(20, false);
    }
    // 300ms active, second pulse has 120ms left (220 - 100 = 120) -> 300 + 120 = 420ms
    expect(huge.getActivePulseCount()).toBeGreaterThan(0);
    expect(huge.sample(500, false)).toEqual({ x: 0, y: 0 });
    expect(huge.getActivePulseCount()).toBe(0);
    // 380ms elapsed post-cap (> 180ms) so ready immediately
    expect(huge.trigger('kill', Math.PI / 2)).toBeGreaterThan(0);

    // Case D: Pulse expires mid-step past 420ms with PARTIAL post-cap elapsed (dt=200ms from 300ms -> 80ms post-cap -> 100ms refractory left)
    const midExpirePartial = new CameraShakeController();
    expect(midExpirePartial.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    for (let i = 0; i < 9; i += 1) {
      midExpirePartial.sample(20, false);
    }
    expect(midExpirePartial.addImpulse(1.5, Math.PI / 2, 220)).toBeGreaterThan(0);
    for (let i = 0; i < 6; i += 1) {
      midExpirePartial.sample(20, false);
    }
    expect(midExpirePartial.sample(200, false)).toEqual({ x: 0, y: 0 });
    expect(midExpirePartial.getActivePulseCount()).toBe(0);
    // 80ms post-cap -> 100ms refractory remaining
    expect(midExpirePartial.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    expect(midExpirePartial.sample(95, false)).toEqual({ x: 0, y: 0 });
    expect(midExpirePartial.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    expect(midExpirePartial.sample(5, false)).toEqual({ x: 0, y: 0 });
    expect(midExpirePartial.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
  });

  it('pauses refractory cooldown during suspended=true hitstop freeze (preserving R25-1) while outputting strict zero', () => {
    const ctrl = new CameraShakeController();

    // Drive cleanly to the exact 420ms cutoff (180ms refractory armed)
    expect(ctrl.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    for (let i = 0; i < 9; i += 1) {
      ctrl.sample(20, false);
    }
    expect(ctrl.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    for (let i = 0; i < 3; i += 1) {
      ctrl.sample(20, false);
    }
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    for (let i = 0; i < 9; i += 1) {
      ctrl.sample(20, false);
    }
    // 180 + 60 + 180 = 420ms -> exact cutoff!
    expect(ctrl.getActivePulseCount()).toBe(0);
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);

    // 250ms of suspended hitstop MUST emit strict {0, 0} and MUST NOT eat the 180ms refractory window!
    for (let i = 0; i < 5; i += 1) {
      expect(ctrl.sample(50, true)).toEqual({ x: 0, y: 0 });
      expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    }

    // Unsuspended: after 170ms (< 180ms), refractory MUST STILL be armed!
    expect(ctrl.sample(170, false)).toEqual({ x: 0, y: 0 });
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    expect(ctrl.trigger('crit', Math.PI / 2)).toBe(0);

    // Final 10ms completes the 180ms unsuspended refractory window
    expect(ctrl.sample(10, false)).toEqual({ x: 0, y: 0 });
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
  });

  it('does not reset continuous active tracking on sub-150ms gaps or zero-crossings, while >= 150ms calm cleanly restores full responsiveness', () => {
    // 1. Sub-150ms (130ms) calm gaps between 100ms pulses MUST accumulate to trigger cutoff & refractory
    const staccato = new CameraShakeController();
    let hitRefractory = false;
    for (let cycle = 0; cycle < 6; cycle += 1) {
      const applied = staccato.addImpulse(1.5, Math.PI / 2, 100);
      if (applied === 0) {
        hitRefractory = true;
        break;
      }
      // Run pulse across 6 x 20ms = 120ms (first frame sampledOnce, then 5 x 20 = 100ms expires on 6th)
      for (let f = 0; f < 6; f += 1) {
        staccato.sample(20, false);
      }
      // 130ms calm (< 150ms CALM_RESET_MS) must NOT reset continuousActiveMs
      staccato.sample(130, false);
    }
    expect(hitRefractory, 'staccato 100ms pulses separated by 130ms (<150ms) gaps must trip cutoff/refractory').toBe(
      true,
    );

    // 1b. Brief zero-crossing frame (cos(58 * 0.027) ≈ 0) while pulse is active must NOT reset continuousActiveMs
    const zeroCross = new CameraShakeController();
    expect(zeroCross.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    zeroCross.sample(16, false);
    // 27ms lands near cos(58 * 0.027) ≈ 0 (zero crossing while pulse is still active)
    zeroCross.sample(27, false);
    for (let i = 0; i < 6; i += 1) {
      zeroCross.sample(25, false);
    }
    // Now ~193ms active; add second 200ms pulse and escalate at ~243ms -> must still cut off <= 420ms
    expect(zeroCross.addImpulse(1.5, Math.PI / 2, 200)).toBeGreaterThan(0);
    zeroCross.sample(25, false);
    zeroCross.sample(25, false);
    expect(zeroCross.trigger('overheat_blast', Math.PI / 2)).toBeGreaterThan(0);
    let zcActiveMs = 16 + 27 + 6 * 25 + 50; // 243ms
    let zcCutOff = false;
    for (let i = 0; i < 20; i += 1) {
      const off = zeroCross.sample(20, false);
      if (Math.hypot(off.x, off.y) > 0 || zeroCross.getActivePulseCount() > 0) {
        zcActiveMs += 20;
      } else {
        zcCutOff = true;
        break;
      }
    }
    expect(zcCutOff).toBe(true);
    expect(zcActiveMs).toBeLessThanOrEqual(MAX_CONTINUOUS_MS);

    // 2. Real >= 150ms (160ms) calm rest between pulses cleanly resets continuousActiveMs every cycle
    const paced = new CameraShakeController();
    for (let cycle = 0; cycle < 8; cycle += 1) {
      expect(
        paced.addImpulse(1.5, Math.PI / 2, 100),
        `paced cycle ${cycle} after 160ms calm rest must stay responsive`,
      ).toBeGreaterThan(0);
      for (let f = 0; f < 6; f += 1) {
        paced.sample(20, false);
      }
      expect(paced.getActivePulseCount()).toBe(0);
      // 160ms calm (>= 150ms CALM_RESET_MS) cleanly resets continuous tracking
      paced.sample(160, false);
    }

    // 3. Clean recovery after refractory + budget refill restores 100% crisp full-amplitude single pulses
    const kinds: readonly ShakeImpulseKind[] = [
      'crit',
      'kill',
      'boss_spawn',
      'turret_hit',
      'overheat_blast',
    ];
    for (const kind of kinds) {
      const ctrl = new CameraShakeController();
      // Drive to cutoff
      ctrl.addImpulse(1.5, Math.PI / 2, 200);
      for (let i = 0; i < 9; i += 1) ctrl.sample(20, false);
      ctrl.addImpulse(1.5, Math.PI / 2, 200);
      for (let i = 0; i < 3; i += 1) ctrl.sample(20, false);
      ctrl.trigger('overheat_blast', Math.PI / 2);
      for (let i = 0; i < 9; i += 1) ctrl.sample(20, false);
      expect(ctrl.trigger(kind, Math.PI / 2)).toBe(0);

      // Rest through refractory + full trauma budget refill
      ctrl.sample(1100, false);
      expect(ctrl.getTraumaBudgetUsed()).toBe(0);

      const applied = ctrl.trigger(kind, Math.PI / 2);
      expect(applied, `${kind} full amplitude after calm recovery`).toBeCloseTo(
        SHAKE_IMPULSE_PRESETS[kind].magnitude,
        5,
      );
      const first = ctrl.sample(16.67, false);
      expect(Math.hypot(first.x, first.y)).toBeCloseTo(SHAKE_IMPULSE_PRESETS[kind].magnitude, 3);
    }
  });

  it('maintains zero-GC scratch reuse across active, cutoff, refractory, suspended, and calm frames and clears cleanly on reset()', () => {
    const ctrl = new CameraShakeController();
    const scratch: MutableShakeOffset = { x: 42, y: -42 };

    // Calm frame with scratch & without scratch
    const zeroRefA = ctrl.sample(16, false);
    const zeroRefB = ctrl.sample(16, false);
    expect(zeroRefA).toBe(zeroRefB);
    expect(ctrl.sample(16, false, scratch)).toBe(scratch);
    expect(scratch).toEqual({ x: 0, y: 0 });

    // Drive through active -> cutoff -> refractory -> suspended with scratch identity preserved every frame
    ctrl.addImpulse(1.5, Math.PI / 2, 200);
    for (let i = 0; i < 9; i += 1) {
      expect(ctrl.sample(20, false, scratch)).toBe(scratch);
    }
    ctrl.addImpulse(1.5, Math.PI / 2, 200);
    for (let i = 0; i < 3; i += 1) {
      expect(ctrl.sample(20, false, scratch)).toBe(scratch);
    }
    ctrl.trigger('overheat_blast', Math.PI / 2);
    for (let i = 0; i < 9; i += 1) {
      expect(ctrl.sample(20, false, scratch)).toBe(scratch);
    }
    // Cutoff frame zeroed scratch in place
    expect(scratch).toEqual({ x: 0, y: 0 });
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);

    // Refractory & suspended frames reuse scratch and frozen zero ref
    scratch.x = 7;
    scratch.y = -7;
    expect(ctrl.sample(20, false, scratch)).toBe(scratch);
    expect(scratch).toEqual({ x: 0, y: 0 });
    expect(ctrl.sample(20, false)).toBe(zeroRefA);

    scratch.x = 9;
    scratch.y = -9;
    expect(ctrl.sample(20, true, scratch)).toBe(scratch);
    expect(scratch).toEqual({ x: 0, y: 0 });
    expect(ctrl.sample(20, true)).toBe(zeroRefA);

    // reset() immediately clears cutoff & refractory timers and restores full punch
    ctrl.reset();
    expect(ctrl.getActivePulseCount()).toBe(0);
    expect(ctrl.getTraumaBudgetUsed()).toBe(0);
    expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeCloseTo(
      SHAKE_IMPULSE_PRESETS.overheat_blast.magnitude,
      5,
    );
    const postReset = ctrl.sample(16.67, false, scratch);
    expect(postReset).toBe(scratch);
    expect(Math.hypot(postReset.x, postReset.y)).toBeCloseTo(MAX_SHAKE_PX, 3);
  });

  it('[R21-AUD-4] CameraShakeController.trigger fails closed (returns 0, no throw) on unknown or Object.prototype impulse kinds', () => {
    const ctrl = new CameraShakeController();
    for (const badKind of ['bogus', 'toString', 'constructor', '__proto__']) {
      expect(() => ctrl.trigger(badKind as unknown as ShakeImpulseKind)).not.toThrow();
      expect(ctrl.trigger(badKind as unknown as ShakeImpulseKind)).toBe(0);
    }
    expect(ctrl.getActivePulseCount()).toBe(0);
    expect(ctrl.sample(16, false)).toEqual({ x: 0, y: 0 });
  });
});
