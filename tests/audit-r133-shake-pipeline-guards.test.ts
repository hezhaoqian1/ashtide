import { describe, expect, it } from 'vitest';
import {
  CameraShakeController,
  MAX_CONTINUOUS_ACTIVE_MS,
  MAX_SHAKE_PX,
  MAX_TRAUMA_PER_SEC,
  SHAKE_REFRACTORY_MS as CAM_SHAKE_REFRACTORY_MS,
  type MutableShakeOffset,
} from '../src/game/cameraShake.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import type { RenderFireEvent, RenderHitEvent, RenderTurretHitEvent } from '../src/render/contracts.ts';
import { FeedbackPipeline, type MutableFeedbackStepResult } from '../src/render/feedbackPipeline.ts';
import {
  MAX_CONTINUOUS_SHAKE_MS,
  SHAKE_REFRACTORY_MS,
  ScreenShakeController,
  type MutableShakeSample,
} from '../src/render/screenShake.ts';

// ---------------------------------------------------------------------------
// Typed Internal Probes (strictly typed)
// ---------------------------------------------------------------------------

interface MutableScreenShakeInternals {
  currentTrauma: number;
  heavyTrauma: number;
  biasX: number;
  biasY: number;
  phase: number;
  continuousActiveMs: number;
  calmStreakMs: number;
  refractoryCooldownMs: number;
}

interface MutablePulseSlot {
  active: boolean;
  sampledOnce: boolean;
  amplitude: number;
  axisX: number;
  axisY: number;
  elapsedMs: number;
  durationMs: number;
}

interface MutableCameraShakeInternals {
  readonly pulses: MutablePulseSlot[];
  traumaBudgetUsed: number;
  saturationCooldownMs: number;
  heavyCooldownMs: number;
  lastHeavyMag: number;
  continuousActiveMs: number;
  calmStreakMs: number;
  continuousRefractoryMs: number;
  orthoSign: number;
}

interface MutablePipelineInternals {
  currentRecoilOffset: number;
  muzzleFlashCooldownMs: number;
  normalTraumaBudgetUsed: number;
  heavyTraumaBudgetUsed: number;
}

function asScreenShake(ctrl: ScreenShakeController): MutableScreenShakeInternals {
  return ctrl as unknown as MutableScreenShakeInternals;
}

function asCameraShake(ctrl: CameraShakeController): MutableCameraShakeInternals {
  return ctrl as unknown as MutableCameraShakeInternals;
}

function asPipeline(pipe: FeedbackPipeline): MutablePipelineInternals {
  return pipe as unknown as MutablePipelineInternals;
}

const NONFINITE_OR_NEG: readonly number[] = [
  Number.NaN,
  -100,
  Number.NEGATIVE_INFINITY,
  Number.POSITIVE_INFINITY,
];

const CAM_MAX_SATURATION_COOLDOWN_MS = 385;
const CAM_MAX_HEAVY_COOLDOWN_MS = 385;
const PIPELINE_MUZZLE_COOLDOWN_MS = 340;
const PIPELINE_MAX_NORMAL_BUDGET = 1.45;
const PIPELINE_MAX_HEAVY_BUDGET = 1.2;

const FIRE_EVENT: RenderFireEvent = {
  type: 'fire',
  weaponId: 'autocannon',
  x: 270,
  y: 820,
  angle: -Math.PI / 2,
};

const CRIT_HIT_EVENT: RenderHitEvent = {
  type: 'hit',
  targetId: 't-crit',
  x: 270,
  y: 360,
  damage: 96,
  isCrit: true,
  shieldDamage: 0,
  hpDamage: 96,
  armorMitigated: false,
  hardness: 0.2,
  piercedCount: 0,
  angle: -Math.PI / 2,
};

const TURRET_HIT_EVENT: RenderTurretHitEvent = {
  type: 'turret_hit',
  x: 270,
  y: 860,
  damage: 14,
  angle: Math.PI / 2,
  hpRemaining: 86,
};

// ===========================================================================
// R133-4A [P1]: ScreenShakeController Fail-Closed Self-Heal
// ===========================================================================

describe('R133-4A [P1]: ScreenShakeController fail-closed state hardening', () => {
  it('1A. clamps/heals currentTrauma & heavyTrauma on NaN/-100/±Infinity/10/1e9/-0 across getters, sample(), update(), and addTrauma()', () => {
    const out: MutableShakeSample = { offsetX: 99, offsetY: 99, rotationRad: 99 };

    // Non-finite or negative trauma -> 0 (zero NaN camera scroll leak)
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new ScreenShakeController();
      const intern = asScreenShake(ctrl);
      intern.currentTrauma = bad;
      intern.heavyTrauma = bad;

      expect(ctrl.trauma, `getter trauma bad=${bad}`).toBe(0);
      expect(Object.is(ctrl.trauma, 0), `getter trauma +0 bad=${bad}`).toBe(true);
      expect(ctrl.isHeavyActive, `getter isHeavyActive bad=${bad}`).toBe(false);

      const s = ctrl.sample(DEFAULT_ACCESSIBILITY, out);
      expect(s).toEqual({ offsetX: 0, offsetY: 0, rotationRad: 0 });
      expect(Object.is(intern.currentTrauma, 0), `sample healed currentTrauma bad=${bad}`).toBe(true);
      expect(Object.is(intern.heavyTrauma, 0), `sample healed heavyTrauma bad=${bad}`).toBe(true);

      // Re-corrupt and verify addTrauma() heals before adding instead of swallowing/NaN
      intern.currentTrauma = bad;
      intern.heavyTrauma = bad;
      ctrl.addTrauma(0.5, 0, 1, false);
      expect(ctrl.trauma, `addTrauma after bad=${bad}`).toBeCloseTo(0.5, 5);
      expect(ctrl.isHeavyActive, `addTrauma light after bad=${bad}`).toBe(false);

      // Re-corrupt and verify update(16) heals cleanly
      intern.currentTrauma = bad;
      intern.heavyTrauma = bad;
      ctrl.update(16);
      expect(Object.is(ctrl.trauma, 0), `update healed bad=${bad}`).toBe(true);
    }

    // Over-1 trauma (10, 1e9) -> clamped to 1 (prevents 500px 100x amplitude bypass!)
    for (const huge of [10, 1e9] as const) {
      const ctrl = new ScreenShakeController();
      const intern = asScreenShake(ctrl);
      intern.currentTrauma = huge;
      intern.heavyTrauma = huge;

      expect(ctrl.trauma, `getter trauma huge=${huge}`).toBe(1);
      const s = ctrl.sample(DEFAULT_ACCESSIBILITY, out);
      expect(Number.isFinite(s.offsetX)).toBe(true);
      expect(Number.isFinite(s.offsetY)).toBe(true);
      expect(Number.isFinite(s.rotationRad)).toBe(true);
      expect(
        Math.hypot(s.offsetX, s.offsetY),
        `sample offset huge=${huge} must stay <= 6.5px (not 500px)`,
      ).toBeLessThanOrEqual(6.5 + 1e-6);
      expect(intern.currentTrauma, `sample clamped currentTrauma huge=${huge}`).toBe(1);
      expect(intern.heavyTrauma, `sample clamped heavyTrauma huge=${huge}`).toBe(1);

      // Re-corrupt before update(16) so decay runs from 1, not 10
      intern.currentTrauma = huge;
      intern.heavyTrauma = huge;
      ctrl.update(16);
      expect(ctrl.trauma, `update(16) decayed from clamped 1 for huge=${huge}`).toBeLessThan(1);
    }

    // heavyTrauma > currentTrauma clamped to currentTrauma (including currentTrauma=0)
    const heavyMismatch = new ScreenShakeController();
    asScreenShake(heavyMismatch).currentTrauma = 0;
    asScreenShake(heavyMismatch).heavyTrauma = 10;
    expect(heavyMismatch.isHeavyActive).toBe(false);
    expect(heavyMismatch.sample(DEFAULT_ACCESSIBILITY, out)).toEqual({
      offsetX: 0,
      offsetY: 0,
      rotationRad: 0,
    });
    expect(asScreenShake(heavyMismatch).heavyTrauma).toBe(0);

    // -0 normalizes cleanly to +0
    const negZero = new ScreenShakeController();
    asScreenShake(negZero).currentTrauma = -0;
    asScreenShake(negZero).heavyTrauma = -0;
    negZero.update(0);
    expect(Object.is(asScreenShake(negZero).currentTrauma, 0)).toBe(true);
    expect(Object.is(asScreenShake(negZero).heavyTrauma, 0)).toBe(true);
  });

  it('1B. heals corrupted phase/biasX/biasY (NaN, ±Infinity, 1e9, -100) so sample() never emits NaN or ULP-frozen oscillation', () => {
    const out: MutableShakeSample = { offsetX: 0, offsetY: 0, rotationRad: 0 };

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e9, -100] as const) {
      const ctrl = new ScreenShakeController();
      ctrl.addTrauma(0.8, 1, 0, true);
      const intern = asScreenShake(ctrl);
      intern.phase = bad;
      intern.biasX = bad;
      intern.biasY = bad;

      const s = ctrl.sample(DEFAULT_ACCESSIBILITY, out);
      expect(Number.isFinite(s.offsetX), `phase/bias=${bad} offsetX finite`).toBe(true);
      expect(Number.isFinite(s.offsetY), `phase/bias=${bad} offsetY finite`).toBe(true);
      expect(Number.isFinite(s.rotationRad), `phase/bias=${bad} rotationRad finite`).toBe(true);
      expect(Math.hypot(s.offsetX, s.offsetY), `phase/bias=${bad} bounded`).toBeLessThanOrEqual(
        6.5 + 1e-6,
      );
      expect(intern.phase, `phase=${bad} bounded in [0, 1e6]`).toBeGreaterThanOrEqual(0);
      expect(intern.phase, `phase=${bad} bounded in [0, 1e6]`).toBeLessThanOrEqual(1e6);
      expect(Number.isFinite(intern.biasX), `biasX=${bad} finite`).toBe(true);
      expect(Number.isFinite(intern.biasY), `biasY=${bad} finite`).toBe(true);

      // Follow-up addTrauma with valid direction cleanly rebuilds bias
      ctrl.addTrauma(0.5, 1, 0, false);
      expect(Number.isFinite(intern.biasX)).toBe(true);
      expect(Number.isFinite(intern.biasY)).toBe(true);
    }
  });

  it('1C. fails closed on corrupted continuousActiveMs (NaN/-100/±Infinity -> clear trauma + 180ms refractory; 1e9 -> clamp 420ms -> refractory on update) and recovers cleanly', () => {
    const out: MutableShakeSample = { offsetX: 0, offsetY: 0, rotationRad: 0 };

    // Non-finite or negative continuousActiveMs -> fail-closed clear trauma + arm 180ms refractory (no dt subtract on heal frame!)
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new ScreenShakeController();
      ctrl.addTrauma(0.8, 0, 1, true);
      const intern = asScreenShake(ctrl);
      intern.continuousActiveMs = bad;

      // Getters fail closed before mutating calls
      expect(ctrl.trauma, `pre-call trauma bad=${bad}`).toBe(0);
      expect(ctrl.activeDurationMs, `pre-call activeDurationMs bad=${bad}`).toBe(0);
      expect(ctrl.refractoryRemainingMs, `pre-call refractory bad=${bad}`).toBe(SHAKE_REFRACTORY_MS);

      // addTrauma() heals fail-closed and blocks new trauma
      ctrl.addTrauma(0.9, 0, 1, true);
      expect(ctrl.trauma, `addTrauma blocked bad=${bad}`).toBe(0);
      expect(ctrl.refractoryRemainingMs, `addTrauma armed refractory bad=${bad}`).toBe(
        SHAKE_REFRACTORY_MS,
      );

      // update(180) on freshly-corrupted continuousActiveMs MUST NOT subtract dt on heal frame
      const ctrlUpd = new ScreenShakeController();
      ctrlUpd.addTrauma(0.8, 0, 1, false);
      asScreenShake(ctrlUpd).continuousActiveMs = bad;
      ctrlUpd.update(SHAKE_REFRACTORY_MS);
      expect(ctrlUpd.trauma, `update(180) clears trauma bad=${bad}`).toBe(0);
      expect(ctrlUpd.activeDurationMs, `update(180) resets activeDurationMs bad=${bad}`).toBe(0);
      expect(
        ctrlUpd.refractoryRemainingMs,
        `update(180) holds full 180ms refractory on heal frame bad=${bad}`,
      ).toBe(SHAKE_REFRACTORY_MS);
      expect(ctrlUpd.sample(DEFAULT_ACCESSIBILITY, out)).toEqual({
        offsetX: 0,
        offsetY: 0,
        rotationRad: 0,
      });

      // Next update(180) drains cleanly to +0 and restores normal shake
      ctrlUpd.update(SHAKE_REFRACTORY_MS);
      expect(Object.is(ctrlUpd.refractoryRemainingMs, 0), `drained after 180ms bad=${bad}`).toBe(
        true,
      );
      ctrlUpd.addTrauma(0.6, 0, 1, false);
      expect(ctrlUpd.trauma, `recovered shake bad=${bad}`).toBeCloseTo(0.6, 5);
    }

    // Finite > MAX_CONTINUOUS_SHAKE_MS (1e9, 500) -> clamps to 420ms so update(16) triggers refractory instead of skipping it!
    for (const over of [500, 1e9] as const) {
      const ctrl = new ScreenShakeController();
      ctrl.addTrauma(0.9, 0, 1, false);
      asScreenShake(ctrl).continuousActiveMs = over;

      expect(ctrl.activeDurationMs, `getter clamped to 420 over=${over}`).toBe(
        MAX_CONTINUOUS_SHAKE_MS,
      );
      ctrl.update(16);
      expect(ctrl.trauma, `update(16) cleared trauma over=${over}`).toBe(0);
      expect(ctrl.activeDurationMs, `update(16) reset activeDurationMs over=${over}`).toBe(0);
      expect(
        ctrl.refractoryRemainingMs,
        `update(16) entered refractory (180-16=164ms, NOT skipped to 0!) over=${over}`,
      ).toBeCloseTo(SHAKE_REFRACTORY_MS - 16, 4);

      ctrl.update(SHAKE_REFRACTORY_MS);
      expect(ctrl.refractoryRemainingMs, `recovered after refractory over=${over}`).toBe(0);
      ctrl.addTrauma(0.5, 0, 1, false);
      expect(ctrl.trauma).toBeCloseTo(0.5, 5);
    }
  });

  it('1D. heals corrupted refractoryCooldownMs (NaN/-100/±Infinity no-subtract heal; 1e9 clamp-before-subtract recovery; -0 -> +0)', () => {
    const out: MutableShakeSample = { offsetX: 0, offsetY: 0, rotationRad: 0 };

    // Non-finite or negative -> fail-closed 180ms WITHOUT subtracting dt on heal frame
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new ScreenShakeController();
      ctrl.addTrauma(0.8, 0, 1, false);
      asScreenShake(ctrl).refractoryCooldownMs = bad;

      expect(ctrl.refractoryRemainingMs, `getter bad=${bad}`).toBe(SHAKE_REFRACTORY_MS);
      expect(ctrl.sample(DEFAULT_ACCESSIBILITY, out), `sample zeroed bad=${bad}`).toEqual({
        offsetX: 0,
        offsetY: 0,
        rotationRad: 0,
      });

      const ctrlUpd = new ScreenShakeController();
      asScreenShake(ctrlUpd).refractoryCooldownMs = bad;
      ctrlUpd.update(SHAKE_REFRACTORY_MS);
      expect(
        ctrlUpd.refractoryRemainingMs,
        `update(180) no-subtract heal bad=${bad}`,
      ).toBe(SHAKE_REFRACTORY_MS);
      ctrlUpd.addTrauma(0.7, 0, 1, false);
      expect(ctrlUpd.trauma, `addTrauma blocked while healed bad=${bad}`).toBe(0);

      ctrlUpd.update(SHAKE_REFRACTORY_MS);
      expect(Object.is(ctrlUpd.refractoryRemainingMs, 0), `drained bad=${bad}`).toBe(true);
      ctrlUpd.addTrauma(0.7, 0, 1, false);
      expect(ctrlUpd.trauma, `recovered bad=${bad}`).toBeCloseTo(0.7, 5);
    }

    // Finite > 180 (1e9) -> clamps to 180 BEFORE subtracting dt so it recovers cleanly in 180ms (zero deadlock!)
    const ctrlOver0 = new ScreenShakeController();
    asScreenShake(ctrlOver0).refractoryCooldownMs = 1e9;
    ctrlOver0.update(0);
    expect(ctrlOver0.refractoryRemainingMs).toBe(SHAKE_REFRACTORY_MS);
    ctrlOver0.addTrauma(0.8, 0, 1, false);
    expect(ctrlOver0.trauma).toBe(0);

    const ctrlOver180 = new ScreenShakeController();
    asScreenShake(ctrlOver180).refractoryCooldownMs = 1e9;
    ctrlOver180.update(SHAKE_REFRACTORY_MS);
    expect(Object.is(ctrlOver180.refractoryRemainingMs, 0)).toBe(true);
    ctrlOver180.addTrauma(0.8, 0, 1, false);
    expect(ctrlOver180.trauma).toBeCloseTo(0.8, 5);

    // -0 normalizes cleanly to +0 and remains open
    const ctrlNegZ = new ScreenShakeController();
    asScreenShake(ctrlNegZ).refractoryCooldownMs = -0;
    ctrlNegZ.update(0);
    expect(Object.is(asScreenShake(ctrlNegZ).refractoryCooldownMs, 0)).toBe(true);
    ctrlNegZ.addTrauma(0.5, 0, 1, false);
    expect(ctrlNegZ.trauma).toBeCloseTo(0.5, 5);
  });
});

// ===========================================================================
// R133-4B [P1]: CameraShakeController Fail-Closed Self-Heal
// ===========================================================================

describe('R133-4B [P1]: CameraShakeController fail-closed state hardening', () => {
  it('2A. fails closed on corrupted traumaBudgetUsed (NaN/-100/±Infinity no-refill heal; 1e9 clamp-before-refill; -0 -> +0)', () => {
    const out: MutableShakeOffset = { x: 0, y: 0 };

    // Non-finite or negative budget (including -100 negative-budget 60.6px explosion!) -> MAX_TRAUMA_PER_SEC
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).traumaBudgetUsed = bad;

      expect(ctrl.getTraumaBudgetUsed(), `getter bad=${bad}`).toBe(MAX_TRAUMA_PER_SEC);
      expect(ctrl.trigger('overheat_blast', Math.PI / 2), `trigger blocked bad=${bad}`).toBe(0);
      expect(ctrl.getActivePulseCount(), `0 pulses bad=${bad}`).toBe(0);
      expect(ctrl.sample(16, false, out), `zero offset bad=${bad}`).toEqual({ x: 0, y: 0 });

      // sample(500) on freshly-corrupted budget MUST heal to 12.0 WITHOUT refilling on heal frame
      const ctrlSample = new CameraShakeController();
      asCameraShake(ctrlSample).traumaBudgetUsed = bad;
      ctrlSample.sample(500, false, out);
      expect(
        ctrlSample.getTraumaBudgetUsed(),
        `sample(500) holds full 12.0 budget on heal frame bad=${bad}`,
      ).toBe(MAX_TRAUMA_PER_SEC);
      expect(ctrlSample.trigger('kill', Math.PI / 2), `blocked after heal frame bad=${bad}`).toBe(0);

      // Next 1000ms refills cleanly to +0 and restores full impulse
      ctrlSample.sample(1000, false, out);
      expect(Object.is(ctrlSample.getTraumaBudgetUsed(), 0), `refilled bad=${bad}`).toBe(true);
      expect(ctrlSample.trigger('kill', Math.PI / 2), `recovered bad=${bad}`).toBeCloseTo(3.0, 5);
    }

    // Finite > 12.0 (1e9) -> clamps to 12.0 BEFORE refilling so it recovers cleanly in 1000ms
    const ctrlOver = new CameraShakeController();
    asCameraShake(ctrlOver).traumaBudgetUsed = 1e9;
    expect(ctrlOver.trigger('overheat_blast', Math.PI / 2)).toBe(0);
    ctrlOver.sample(0, false, out);
    expect(ctrlOver.getTraumaBudgetUsed()).toBe(MAX_TRAUMA_PER_SEC);

    const ctrlOverRecover = new CameraShakeController();
    asCameraShake(ctrlOverRecover).traumaBudgetUsed = 1e9;
    ctrlOverRecover.sample(1000, false, out);
    expect(Object.is(ctrlOverRecover.getTraumaBudgetUsed(), 0)).toBe(true);
    expect(ctrlOverRecover.trigger('kill', Math.PI / 2)).toBeCloseTo(3.0, 5);

    // -0 normalizes to +0 and allows impulse
    const ctrlNegZ = new CameraShakeController();
    asCameraShake(ctrlNegZ).traumaBudgetUsed = -0;
    ctrlNegZ.sample(0, false, out);
    expect(Object.is(asCameraShake(ctrlNegZ).traumaBudgetUsed, 0)).toBe(true);
    expect(ctrlNegZ.trigger('kill', Math.PI / 2)).toBeCloseTo(3.0, 5);
  });

  it('2B. resets corrupted orthoSign (NaN, ±Infinity, 0, 99, -2) to 1 before axis projection', () => {
    const out: MutableShakeOffset = { x: 0, y: 0 };

    for (const badSign of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -0, 99, -2] as const) {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).orthoSign = badSign;

      const applied = ctrl.addImpulse(3.0, 0, 145);
      expect(applied, `orthoSign=${badSign} applied`).toBeCloseTo(3.0, 5);
      // Used +1 then flipped to -1
      expect(asCameraShake(ctrl).orthoSign, `orthoSign=${badSign} flipped to -1`).toBe(-1);

      const s = ctrl.sample(16, false, out);
      expect(Number.isFinite(s.x), `orthoSign=${badSign} x finite`).toBe(true);
      expect(Number.isFinite(s.y), `orthoSign=${badSign} y finite`).toBe(true);
      expect(Math.hypot(s.x, s.y), `orthoSign=${badSign} bounded`).toBeLessThanOrEqual(
        MAX_SHAKE_PX + 1e-6,
      );
      // Primary axis is +X, orthogonal deflection stays <= 15% of primary
      expect(Math.abs(s.y), `orthoSign=${badSign} stays linear`).toBeLessThanOrEqual(
        Math.abs(s.x) * 0.2 + 1e-6,
      );
    }
  });

  it('2C. fails closed on corrupted continuousActiveMs, continuousRefractoryMs, saturationCooldownMs, heavyCooldownMs, and lastHeavyMag, with timed recovery', () => {
    const out: MutableShakeOffset = { x: 0, y: 0 };

    // 1. continuousActiveMs non-finite / negative -> clear pulses + 180ms refractory (no-subtract on heal frame)
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new CameraShakeController();
      ctrl.trigger('overheat_blast', Math.PI / 2);
      asCameraShake(ctrl).continuousActiveMs = bad;

      expect(ctrl.getActivePulseCount(), `getter pulses bad=${bad}`).toBe(0);
      expect(ctrl.getContinuousActiveMs(), `getter continuousActiveMs bad=${bad}`).toBe(0);
      expect(ctrl.getRefractoryRemainingMs(), `getter refractory bad=${bad}`).toBe(
        CAM_SHAKE_REFRACTORY_MS,
      );

      ctrl.sample(CAM_SHAKE_REFRACTORY_MS, false, out);
      expect(out, `sample zero bad=${bad}`).toEqual({ x: 0, y: 0 });
      expect(ctrl.getActivePulseCount(), `sample cleared pulses bad=${bad}`).toBe(0);
      expect(
        ctrl.getRefractoryRemainingMs(),
        `sample(180) holds 180ms on heal frame bad=${bad}`,
      ).toBe(CAM_SHAKE_REFRACTORY_MS);
      expect(ctrl.trigger('overheat_blast', Math.PI / 2), `blocked bad=${bad}`).toBe(0);

      ctrl.sample(CAM_SHAKE_REFRACTORY_MS, false, out);
      expect(Object.is(ctrl.getRefractoryRemainingMs(), 0), `drained bad=${bad}`).toBe(true);
      ctrl.sample(1000, false, out);
      expect(ctrl.trigger('overheat_blast', Math.PI / 2), `recovered bad=${bad}`).toBeCloseTo(
        MAX_SHAKE_PX,
        5,
      );
    }

    // continuousActiveMs finite > 420 (1e9) -> clamps to 420 so sample(16) enters 164ms refractory (NOT 0!)
    {
      const ctrl = new CameraShakeController();
      ctrl.trigger('kill', Math.PI / 2);
      asCameraShake(ctrl).continuousActiveMs = 1e9;
      expect(ctrl.getContinuousActiveMs()).toBe(MAX_CONTINUOUS_ACTIVE_MS);
      const res = ctrl.sample(16, false, out);
      expect(res).toEqual({ x: 0, y: 0 });
      expect(ctrl.getActivePulseCount()).toBe(0);
      expect(ctrl.getRefractoryRemainingMs()).toBeCloseTo(CAM_SHAKE_REFRACTORY_MS - 16, 4);
    }

    // 2. continuousRefractoryMs: non-finite/neg no-subtract heal; 1e9 clamp-before-subtract recovery
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new CameraShakeController();
      ctrl.trigger('kill', Math.PI / 2);
      asCameraShake(ctrl).continuousRefractoryMs = bad;

      expect(ctrl.getRefractoryRemainingMs(), `refractory getter bad=${bad}`).toBe(
        CAM_SHAKE_REFRACTORY_MS,
      );
      expect(ctrl.sample(CAM_SHAKE_REFRACTORY_MS, false, out)).toEqual({ x: 0, y: 0 });
      expect(ctrl.getRefractoryRemainingMs(), `refractory no-subtract bad=${bad}`).toBe(
        CAM_SHAKE_REFRACTORY_MS,
      );
      ctrl.sample(CAM_SHAKE_REFRACTORY_MS, false, out);
      expect(Object.is(ctrl.getRefractoryRemainingMs(), 0)).toBe(true);
    }
    {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).continuousRefractoryMs = 1e9;
      ctrl.sample(0, false, out);
      expect(ctrl.getRefractoryRemainingMs()).toBe(CAM_SHAKE_REFRACTORY_MS);

      const ctrlDrain = new CameraShakeController();
      asCameraShake(ctrlDrain).continuousRefractoryMs = 1e9;
      ctrlDrain.sample(CAM_SHAKE_REFRACTORY_MS, false, out);
      expect(Object.is(ctrlDrain.getRefractoryRemainingMs(), 0)).toBe(true);
      expect(ctrlDrain.trigger('kill', Math.PI / 2)).toBeCloseTo(3.0, 5);
    }

    // 3. saturationCooldownMs: non-finite/neg no-subtract heal; 1e9 clamp-before-subtract recovery
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).saturationCooldownMs = bad;
      expect(ctrl.trigger('crit', Math.PI / 2), `light blocked bad=${bad}`).toBe(0);
      expect(asCameraShake(ctrl).saturationCooldownMs, `healed to 385 bad=${bad}`).toBe(
        CAM_MAX_SATURATION_COOLDOWN_MS,
      );

      const ctrlSample = new CameraShakeController();
      asCameraShake(ctrlSample).saturationCooldownMs = bad;
      ctrlSample.sample(200, false, out);
      expect(
        asCameraShake(ctrlSample).saturationCooldownMs,
        `sat no-subtract heal bad=${bad}`,
      ).toBe(CAM_MAX_SATURATION_COOLDOWN_MS);
      ctrlSample.sample(CAM_MAX_SATURATION_COOLDOWN_MS, false, out);
      expect(Object.is(asCameraShake(ctrlSample).saturationCooldownMs, 0)).toBe(true);
      expect(ctrlSample.trigger('crit', Math.PI / 2)).toBeCloseTo(2.2, 5);
    }
    {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).saturationCooldownMs = 1e9;
      ctrl.sample(CAM_MAX_SATURATION_COOLDOWN_MS, false, out);
      expect(Object.is(asCameraShake(ctrl).saturationCooldownMs, 0)).toBe(true);
      expect(ctrl.trigger('crit', Math.PI / 2)).toBeCloseTo(2.2, 5);
    }

    // 4. heavyCooldownMs & lastHeavyMag: non-finite/neg blocks even overheat_blast (6.5) with no-subtract heal; 1e9 recovers in 385ms
    for (const bad of NONFINITE_OR_NEG) {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).heavyCooldownMs = bad;
      expect(
        ctrl.trigger('overheat_blast', Math.PI / 2),
        `heavy blocked (no lastHeavyMag=0 escalation bypass) bad=${bad}`,
      ).toBe(0);
      expect(asCameraShake(ctrl).heavyCooldownMs).toBe(CAM_MAX_HEAVY_COOLDOWN_MS);

      const ctrlSample = new CameraShakeController();
      asCameraShake(ctrlSample).heavyCooldownMs = bad;
      ctrlSample.sample(200, false, out);
      expect(asCameraShake(ctrlSample).heavyCooldownMs, `heavy no-subtract heal bad=${bad}`).toBe(
        CAM_MAX_HEAVY_COOLDOWN_MS,
      );
      expect(ctrlSample.trigger('overheat_blast', Math.PI / 2)).toBe(0);

      ctrlSample.sample(CAM_MAX_HEAVY_COOLDOWN_MS, false, out);
      expect(Object.is(asCameraShake(ctrlSample).heavyCooldownMs, 0)).toBe(true);
      expect(Object.is(asCameraShake(ctrlSample).lastHeavyMag, 0)).toBe(true);
      expect(ctrlSample.trigger('overheat_blast', Math.PI / 2)).toBeCloseTo(MAX_SHAKE_PX, 5);
    }
    {
      const ctrl = new CameraShakeController();
      asCameraShake(ctrl).heavyCooldownMs = 1e9;
      expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBe(0);
      ctrl.sample(CAM_MAX_HEAVY_COOLDOWN_MS, false, out);
      expect(Object.is(asCameraShake(ctrl).heavyCooldownMs, 0)).toBe(true);
      expect(ctrl.trigger('overheat_blast', Math.PI / 2)).toBeCloseTo(MAX_SHAKE_PX, 5);
    }

    // Corrupted lastHeavyMag (-100 / NaN) during active heavyCooldownMs must NOT bypass heavyCooldownMs
    for (const badMag of [Number.NaN, -100, Number.NEGATIVE_INFINITY] as const) {
      const ctrl = new CameraShakeController();
      ctrl.trigger('turret_hit', Math.PI / 2);
      asCameraShake(ctrl).lastHeavyMag = badMag;
      expect(ctrl.trigger('turret_hit', Math.PI / 2), `lastHeavyMag=${badMag} blocked`).toBe(0);
    }
  });

  it('2D. deactivates corrupted active pulse slots (NaN/<=0/>6.5 amplitude, non-finite/zero axis, bad elapsedMs/durationMs) with zero NaN output', () => {
    const out: MutableShakeOffset = { x: 99, y: 99 };
    const cases: ReadonlyArray<{ readonly label: string; readonly corrupt: (slot: MutablePulseSlot) => void }> = [
      { label: 'amplitude=NaN', corrupt: (s) => { s.amplitude = Number.NaN; } },
      { label: 'amplitude=-5', corrupt: (s) => { s.amplitude = -5; } },
      { label: 'amplitude=0', corrupt: (s) => { s.amplitude = 0; } },
      { label: 'amplitude=+Inf', corrupt: (s) => { s.amplitude = Number.POSITIVE_INFINITY; } },
      { label: 'amplitude=500', corrupt: (s) => { s.amplitude = 500; } },
      { label: 'axisX=NaN', corrupt: (s) => { s.axisX = Number.NaN; } },
      { label: 'axisY=+Inf', corrupt: (s) => { s.axisY = Number.POSITIVE_INFINITY; } },
      { label: 'axis=(0,0)', corrupt: (s) => { s.axisX = 0; s.axisY = 0; } },
      { label: 'axis=(1e308,1e308)', corrupt: (s) => { s.axisX = 1e308; s.axisY = 1e308; } },
      { label: 'elapsedMs=NaN', corrupt: (s) => { s.elapsedMs = Number.NaN; } },
      { label: 'elapsedMs=-10', corrupt: (s) => { s.elapsedMs = -10; } },
      { label: 'elapsedMs=+Inf', corrupt: (s) => { s.elapsedMs = Number.POSITIVE_INFINITY; } },
      { label: 'durationMs=NaN', corrupt: (s) => { s.durationMs = Number.NaN; } },
      { label: 'durationMs=0', corrupt: (s) => { s.durationMs = 0; } },
      { label: 'durationMs=-50', corrupt: (s) => { s.durationMs = -50; } },
      { label: 'durationMs=+Inf', corrupt: (s) => { s.durationMs = Number.POSITIVE_INFINITY; } },
      { label: 'durationMs=1e9', corrupt: (s) => { s.durationMs = 1e9; } },
    ];

    for (const tc of cases) {
      const ctrl = new CameraShakeController();
      expect(ctrl.trigger('kill', Math.PI / 2)).toBeGreaterThan(0);
      const slot = asCameraShake(ctrl).pulses[0]!;
      expect(slot.active).toBe(true);
      tc.corrupt(slot);

      expect(ctrl.getActivePulseCount(), `${tc.label}: getter excludes corrupted slot`).toBe(0);
      const res = ctrl.sample(16, false, out);
      expect(res, `${tc.label}: sample returns zero offset`).toEqual({ x: 0, y: 0 });
      expect(slot.active, `${tc.label}: slot deactivated`).toBe(false);
    }
  });
});

// ===========================================================================
// R133-6 [P2]: FeedbackPipeline Fail-Closed Self-Heal
// ===========================================================================

describe('R133-6 [P2]: FeedbackPipeline muzzle cooldown, trauma budgets, and recoilOffset hardening', () => {
  const makeScratch = (): MutableFeedbackStepResult => ({
    frozen: false,
    effectiveDtMs: 0,
    shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
  });

  const countMuzzleFlashes = (pipe: FeedbackPipeline): number =>
    pipe.particles.getActiveView().filter((p) => p.kind === 'muzzle_flash').length;

  it('3A. fails closed on corrupted muzzleFlashCooldownMs (NaN/-100/±Infinity no-subtract heal; 1e9 clamp-before-subtract recovery; -0 -> +0)', () => {
    // Non-finite or negative -> fail-closed 340ms (blocks muzzle flash; NO dt subtraction on heal frame!)
    for (const bad of NONFINITE_OR_NEG) {
      const pipeIngest = new FeedbackPipeline({ seed: 13361 });
      asPipeline(pipeIngest).muzzleFlashCooldownMs = bad;
      pipeIngest.ingest([FIRE_EVENT]);
      expect(
        countMuzzleFlashes(pipeIngest),
        `ingest([fire]) bad=${bad} MUST NOT emit muzzle flash`,
      ).toBe(0);
      expect(asPipeline(pipeIngest).muzzleFlashCooldownMs, `ingest healed to 340 bad=${bad}`).toBe(
        PIPELINE_MUZZLE_COOLDOWN_MS,
      );

      // stepInto(340) heals to 340 WITHOUT subtracting 340 on heal frame
      const pipeStep = new FeedbackPipeline({ seed: 13362 });
      asPipeline(pipeStep).muzzleFlashCooldownMs = bad;
      pipeStep.stepInto(PIPELINE_MUZZLE_COOLDOWN_MS, makeScratch());
      expect(
        asPipeline(pipeStep).muzzleFlashCooldownMs,
        `stepInto(340) holds 340 on heal frame bad=${bad}`,
      ).toBe(PIPELINE_MUZZLE_COOLDOWN_MS);
      pipeStep.ingest([FIRE_EVENT]);
      expect(countMuzzleFlashes(pipeStep), `still gated after heal frame bad=${bad}`).toBe(0);

      // Next stepInto(340) drains cleanly to +0 and restores muzzle flash
      pipeStep.stepInto(PIPELINE_MUZZLE_COOLDOWN_MS, makeScratch());
      expect(Object.is(asPipeline(pipeStep).muzzleFlashCooldownMs, 0), `drained bad=${bad}`).toBe(
        true,
      );
      pipeStep.ingest([FIRE_EVENT]);
      expect(countMuzzleFlashes(pipeStep), `recovered muzzle flash bad=${bad}`).toBe(1);
    }

    // Finite > 340 (1e9) -> clamps to 340 BEFORE subtracting dt (recovers in 340ms, zero deadlock!)
    const pipeOver0 = new FeedbackPipeline({ seed: 13363 });
    asPipeline(pipeOver0).muzzleFlashCooldownMs = 1e9;
    pipeOver0.stepInto(0, makeScratch());
    expect(asPipeline(pipeOver0).muzzleFlashCooldownMs).toBe(PIPELINE_MUZZLE_COOLDOWN_MS);
    pipeOver0.ingest([FIRE_EVENT]);
    expect(countMuzzleFlashes(pipeOver0)).toBe(0);

    const pipeOverDrain = new FeedbackPipeline({ seed: 13364 });
    asPipeline(pipeOverDrain).muzzleFlashCooldownMs = 1e9;
    pipeOverDrain.stepInto(PIPELINE_MUZZLE_COOLDOWN_MS, makeScratch());
    expect(Object.is(asPipeline(pipeOverDrain).muzzleFlashCooldownMs, 0)).toBe(true);
    pipeOverDrain.ingest([FIRE_EVENT]);
    expect(countMuzzleFlashes(pipeOverDrain)).toBe(1);

    // -0 normalizes cleanly to +0 and allows muzzle flash
    const pipeNegZ = new FeedbackPipeline({ seed: 13365 });
    asPipeline(pipeNegZ).muzzleFlashCooldownMs = -0;
    pipeNegZ.stepInto(0, makeScratch());
    expect(Object.is(asPipeline(pipeNegZ).muzzleFlashCooldownMs, 0)).toBe(true);
    pipeNegZ.ingest([FIRE_EVENT]);
    expect(countMuzzleFlashes(pipeNegZ)).toBe(1);
  });

  it('3B. fails closed on corrupted normalTraumaBudgetUsed & heavyTraumaBudgetUsed (NaN/-100/±Infinity no-refill heal; 1e9 clamp-before-refill; -0 -> +0)', () => {
    // 1. normalTraumaBudgetUsed
    for (const bad of NONFINITE_OR_NEG) {
      const pipe = new FeedbackPipeline({ seed: 13366, feelConfig: { hitstop: { enabled: false } } });
      asPipeline(pipe).normalTraumaBudgetUsed = bad;
      pipe.ingest([CRIT_HIT_EVENT]);
      expect(pipe.screenShake.trauma, `normal budget bad=${bad} blocks trauma`).toBe(0);
      expect(asPipeline(pipe).normalTraumaBudgetUsed, `normal budget healed bad=${bad}`).toBe(
        PIPELINE_MAX_NORMAL_BUDGET,
      );

      // stepInto(1000) heals WITHOUT refilling on heal frame
      const pipeStep = new FeedbackPipeline({
        seed: 13367,
        feelConfig: { hitstop: { enabled: false } },
      });
      asPipeline(pipeStep).normalTraumaBudgetUsed = bad;
      pipeStep.stepInto(1000, makeScratch());
      expect(
        asPipeline(pipeStep).normalTraumaBudgetUsed,
        `normal budget no-refill on heal frame bad=${bad}`,
      ).toBe(PIPELINE_MAX_NORMAL_BUDGET);

      // Next 1000ms refills cleanly to +0 and restores crit trauma
      pipeStep.stepInto(1000, makeScratch());
      expect(Object.is(asPipeline(pipeStep).normalTraumaBudgetUsed, 0)).toBe(true);
      pipeStep.ingest([CRIT_HIT_EVENT]);
      expect(pipeStep.screenShake.trauma, `normal trauma recovered bad=${bad}`).toBeGreaterThan(0.2);
    }

    // normalTraumaBudgetUsed = 1e9 -> clamps to 1.45 BEFORE refilling (recovers in 1000ms)
    {
      const pipe = new FeedbackPipeline({ seed: 13368, feelConfig: { hitstop: { enabled: false } } });
      asPipeline(pipe).normalTraumaBudgetUsed = 1e9;
      pipe.stepInto(0, makeScratch());
      expect(asPipeline(pipe).normalTraumaBudgetUsed).toBe(PIPELINE_MAX_NORMAL_BUDGET);

      const pipeDrain = new FeedbackPipeline({
        seed: 13369,
        feelConfig: { hitstop: { enabled: false } },
      });
      asPipeline(pipeDrain).normalTraumaBudgetUsed = 1e9;
      pipeDrain.stepInto(1000, makeScratch());
      expect(Object.is(asPipeline(pipeDrain).normalTraumaBudgetUsed, 0)).toBe(true);
      pipeDrain.ingest([CRIT_HIT_EVENT]);
      expect(pipeDrain.screenShake.trauma).toBeGreaterThan(0.2);
    }

    // 2. heavyTraumaBudgetUsed
    for (const bad of NONFINITE_OR_NEG) {
      const pipe = new FeedbackPipeline({ seed: 13370, feelConfig: { hitstop: { enabled: false } } });
      asPipeline(pipe).heavyTraumaBudgetUsed = bad;
      pipe.ingest([TURRET_HIT_EVENT]);
      expect(pipe.screenShake.trauma, `heavy budget bad=${bad} blocks trauma`).toBe(0);
      expect(asPipeline(pipe).heavyTraumaBudgetUsed, `heavy budget healed bad=${bad}`).toBe(
        PIPELINE_MAX_HEAVY_BUDGET,
      );

      // stepInto(1000) heals WITHOUT refilling on heal frame
      const pipeStep = new FeedbackPipeline({
        seed: 13371,
        feelConfig: { hitstop: { enabled: false } },
      });
      asPipeline(pipeStep).heavyTraumaBudgetUsed = bad;
      pipeStep.stepInto(1000, makeScratch());
      expect(
        asPipeline(pipeStep).heavyTraumaBudgetUsed,
        `heavy budget no-refill on heal frame bad=${bad}`,
      ).toBe(PIPELINE_MAX_HEAVY_BUDGET);

      // Next 1000ms refills cleanly to +0 and restores heavy trauma
      pipeStep.stepInto(1000, makeScratch());
      expect(Object.is(asPipeline(pipeStep).heavyTraumaBudgetUsed, 0)).toBe(true);
      pipeStep.ingest([TURRET_HIT_EVENT]);
      expect(pipeStep.screenShake.trauma, `heavy trauma recovered bad=${bad}`).toBeGreaterThan(0.4);
      expect(pipeStep.screenShake.isHeavyActive).toBe(true);
    }

    // heavyTraumaBudgetUsed = 1e9 -> clamps to 1.2 BEFORE refilling (recovers in 1000ms)
    {
      const pipe = new FeedbackPipeline({ seed: 13372, feelConfig: { hitstop: { enabled: false } } });
      asPipeline(pipe).heavyTraumaBudgetUsed = 1e9;
      pipe.stepInto(1000, makeScratch());
      expect(Object.is(asPipeline(pipe).heavyTraumaBudgetUsed, 0)).toBe(true);
      pipe.ingest([TURRET_HIT_EVENT]);
      expect(pipe.screenShake.trauma).toBeGreaterThan(0.4);
      expect(pipe.screenShake.isHeavyActive).toBe(true);
    }

    // -0 budgets normalize cleanly to +0 and remain responsive
    const pipeNegZ = new FeedbackPipeline({
      seed: 13373,
      feelConfig: { hitstop: { enabled: false } },
    });
    asPipeline(pipeNegZ).normalTraumaBudgetUsed = -0;
    asPipeline(pipeNegZ).heavyTraumaBudgetUsed = -0;
    pipeNegZ.stepInto(0, makeScratch());
    expect(Object.is(asPipeline(pipeNegZ).normalTraumaBudgetUsed, 0)).toBe(true);
    expect(Object.is(asPipeline(pipeNegZ).heavyTraumaBudgetUsed, 0)).toBe(true);
    pipeNegZ.ingest([CRIT_HIT_EVENT, TURRET_HIT_EVENT]);
    expect(pipeNegZ.screenShake.trauma).toBeGreaterThan(0.5);
  });

  it('3C. heals corrupted currentRecoilOffset (NaN, -100, ±Infinity, 50, 1e9, -0) in getter, stepInto(), and ingest()', () => {
    for (const bad of [...NONFINITE_OR_NEG, 50, 1e9, -0] as const) {
      const pipe = new FeedbackPipeline({ seed: 13374, feelConfig: { hitstop: { enabled: false } } });
      asPipeline(pipe).currentRecoilOffset = bad;

      // Getter never leaks NaN, negative, >10, or -0
      expect(Object.is(pipe.recoilOffset, 0), `getter recoilOffset bad=${bad}`).toBe(true);

      // stepInto(16) heals currentRecoilOffset to +0 (never permanently NaN!)
      pipe.stepInto(16, makeScratch());
      expect(Object.is(asPipeline(pipe).currentRecoilOffset, 0), `stepInto healed bad=${bad}`).toBe(
        true,
      );
      expect(Object.is(pipe.recoilOffset, 0), `getter after stepInto bad=${bad}`).toBe(true);

      // Re-corrupt and verify ingest([fire]) heals cleanly and applies exact 3px autocannon recoil
      asPipeline(pipe).currentRecoilOffset = bad;
      pipe.ingest([FIRE_EVENT]);
      expect(pipe.recoilOffset, `ingest([fire]) after bad=${bad}`).toBe(3);
    }
  });
});
