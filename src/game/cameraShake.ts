import { sanitizeCooldownDtMs } from '../render/config';

export const MAX_SHAKE_PX = 6.5;
export const MAX_TRAUMA_PER_SEC = 12.0;
export const MAX_CONTINUOUS_ACTIVE_MS = 420;
export const SHAKE_REFRACTORY_MS = 180;

const MIN_PULSE_DURATION_MS = 80;
const MAX_PULSE_DURATION_MS = 220;
const ORTHO_BIAS_RATIO = 0.12;
const DAMPING_RATE_PER_SEC = 16;
const ANGULAR_FREQ_RAD_PER_SEC = 58;
const MAX_ACTIVE_PULSES = 6;
const MIN_EFFECTIVE_AMPLITUDE = 0.05;
const ZERO_SNAP_EPSILON = 0.01;
const DEFAULT_VERTICAL_ANGLE = Math.PI / 2;
const LIGHT_SATURATION_THRESHOLD = MAX_TRAUMA_PER_SEC * 0.45;
const HEAVY_IMPULSE_THRESHOLD_PX = 5.0;
const LIGHT_SATURATION_COOLDOWN_MS = 225;
const HEAVY_REFRACTORY_COOLDOWN_MS = 285;
const HEAVY_ESCALATION_DELTA_PX = 0.5;
const POST_BUDGET_SATURATION_MIN_ACTIVE_MS = 80;
const MAX_CONTINUOUS_LIGHT_ACTIVE_MS = 380;
const MAX_CONTINUOUS_ESCALATION_ACTIVE_MS = 260;
const CALM_RESET_MS = 150;
const MAX_SATURATION_COOLDOWN_MS = MAX_PULSE_DURATION_MS + 165;
const MAX_HEAVY_COOLDOWN_MS = MAX_PULSE_DURATION_MS + 165;
const HEAL_BUDGET = 1;
const HEAL_SATURATION = 2;
const HEAL_HEAVY = 4;
const HEAL_REFRACTORY = 8;

export type ShakeImpulseKind =
  | 'crit'
  | 'kill'
  | 'crit_kill'
  | 'overheat'
  | 'boss_spawn'
  | 'boss_phase_change'
  | 'boss_ability'
  | 'turret_hit'
  | 'overheat_blast';

export interface ShakeImpulsePreset {
  readonly magnitude: number;
  readonly durationMs: number;
}

export interface ShakeOffset {
  readonly x: number;
  readonly y: number;
}

export interface MutableShakeOffset {
  x: number;
  y: number;
}

const ZERO_SHAKE_OFFSET: ShakeOffset = Object.freeze({ x: 0, y: 0 });

export const SHAKE_IMPULSE_PRESETS: Readonly<Record<ShakeImpulseKind, ShakeImpulsePreset>> = {
  crit: { magnitude: 2.2, durationMs: 125 },
  kill: { magnitude: 3.0, durationMs: 145 },
  crit_kill: { magnitude: 4.2, durationMs: 165 },
  overheat: { magnitude: 2.0, durationMs: 130 },
  boss_spawn: { magnitude: 4.5, durationMs: 195 },
  boss_phase_change: { magnitude: 5.0, durationMs: 200 },
  boss_ability: { magnitude: 3.2, durationMs: 145 },
  turret_hit: { magnitude: 5.8, durationMs: 205 },
  overheat_blast: { magnitude: 6.5, durationMs: 215 },
};

interface DampedPulseSlot {
  active: boolean;
  sampledOnce: boolean;
  amplitude: number;
  axisX: number;
  axisY: number;
  elapsedMs: number;
  durationMs: number;
}

function isValidPulseSlot(slot: DampedPulseSlot): boolean {
  if (
    !Number.isFinite(slot.amplitude) ||
    slot.amplitude <= 0 ||
    slot.amplitude > MAX_SHAKE_PX ||
    !Number.isFinite(slot.axisX) ||
    !Number.isFinite(slot.axisY) ||
    Math.abs(slot.axisX) > 2 ||
    Math.abs(slot.axisY) > 2 ||
    !Number.isFinite(slot.elapsedMs) ||
    slot.elapsedMs < 0 ||
    !Number.isFinite(slot.durationMs) ||
    slot.durationMs <= 0 ||
    slot.durationMs > MAX_PULSE_DURATION_MS ||
    slot.elapsedMs >= slot.durationMs
  ) {
    return false;
  }
  return Math.hypot(slot.axisX, slot.axisY) > 1e-6;
}

function clampValue(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

/**
 * Anti-motion-sickness directional damped impulse camera shake controller.
 *
 * Design invariants:
 * - Zero Phaser / DOM dependencies for deterministic unit testing.
 * - Directional damped cosine recoil (`exp(-decay * t) * cos(omega * t)`) with a small
 *   in-phase orthogonal micro-offset — strictly linear per pulse, zero circular Lissajous spin.
 * - Hard displacement cap (`MAX_SHAKE_PX = 6.5`), 1-second leaky-bucket trauma budget, and a
 *   hard continuous-shake ceiling (`MAX_CONTINUOUS_ACTIVE_MS = 420ms`) with a guaranteed
 *   `SHAKE_REFRACTORY_MS = 180ms` zero-output rest window so prolonged motion cannot occur.
 * - Strict `{ x: 0, y: 0 }` output whenever `suspended === true` (hitstop / upgrade / end overlays).
 */
export class CameraShakeController {
  private readonly pulses: DampedPulseSlot[] = [];
  private traumaBudgetUsed = 0;
  private saturationCooldownMs = 0;
  private heavyCooldownMs = 0;
  private lastHeavyMag = 0;
  private continuousActiveMs = 0;
  private calmStreakMs = 0;
  private continuousRefractoryMs = 0;
  private orthoSign = 1;

  public constructor() {
    for (let i = 0; i < MAX_ACTIVE_PULSES; i += 1) {
      this.pulses.push({
        active: false,
        sampledOnce: false,
        amplitude: 0,
        axisX: 0,
        axisY: 1,
        elapsedMs: 0,
        durationMs: MIN_PULSE_DURATION_MS,
      });
    }
  }

  public trigger(kind: ShakeImpulseKind, dirAngleRad = DEFAULT_VERTICAL_ANGLE): number {
    if (
      typeof kind !== 'string' ||
      !Object.prototype.hasOwnProperty.call(SHAKE_IMPULSE_PRESETS, kind)
    ) {
      return 0;
    }
    const preset = SHAKE_IMPULSE_PRESETS[kind];
    return this.addImpulse(preset.magnitude, dirAngleRad, preset.durationMs);
  }

  public addImpulse(
    rawMagnitude: number,
    dirAngleRad = DEFAULT_VERTICAL_ANGLE,
    durationMs = 150,
  ): number {
    this.sanitizeState();
    if (!Number.isFinite(rawMagnitude) || rawMagnitude <= 0) {
      return 0;
    }
    if (this.continuousRefractoryMs > 0) {
      return 0;
    }

    const cappedMag = Math.min(rawMagnitude, MAX_SHAKE_PX);
    const isHeavy = cappedMag >= HEAVY_IMPULSE_THRESHOLD_PX;
    const safeDuration = Number.isFinite(durationMs)
      ? clampValue(durationMs, MIN_PULSE_DURATION_MS, MAX_PULSE_DURATION_MS)
      : 150;
    // Enforce active refractory cooldowns unconditionally while armed — even after traumaBudgetUsed
    // begins decaying — so continuous rapid streams genuinely settle to zero instead of bypassing.
    if (!isHeavy && this.saturationCooldownMs > 0) {
      return 0;
    }
    if (
      isHeavy &&
      this.heavyCooldownMs > 0 &&
      cappedMag <= this.lastHeavyMag + HEAVY_ESCALATION_DELTA_PX
    ) {
      return 0;
    }
    // Global continuous-shake ceiling: prevent mixed heavy + light streams from tag-teaming past
    // MAX_CONTINUOUS_ACTIVE_MS, while allowing genuine climax escalations below the escalation cap
    // clamped cleanly to the remaining continuous budget.
    let effectiveDuration = safeDuration;
    if (
      this.continuousActiveMs > 0 &&
      this.continuousActiveMs + safeDuration > MAX_CONTINUOUS_ACTIVE_MS
    ) {
      const isEscalatingHeavy =
        isHeavy &&
        cappedMag > this.lastHeavyMag + HEAVY_ESCALATION_DELTA_PX &&
        this.continuousActiveMs < MAX_CONTINUOUS_ESCALATION_ACTIVE_MS;
      if (!isEscalatingHeavy) {
        this.saturationCooldownMs = Math.max(this.saturationCooldownMs, LIGHT_SATURATION_COOLDOWN_MS);
        return 0;
      }
      effectiveDuration = Math.max(
        MIN_PULSE_DURATION_MS,
        Math.min(safeDuration, MAX_CONTINUOUS_ACTIVE_MS - this.continuousActiveMs),
      );
    }
    const remainingBudget = Math.max(0, MAX_TRAUMA_PER_SEC - this.traumaBudgetUsed);
    const budgetFactor = remainingBudget / MAX_TRAUMA_PER_SEC;
    const applied = Math.min(cappedMag * budgetFactor, remainingBudget);

    if (applied < MIN_EFFECTIVE_AMPLITUDE) {
      return 0;
    }

    this.calmStreakMs = 0;

    const nextBudget = Math.min(MAX_TRAUMA_PER_SEC, this.traumaBudgetUsed + applied);
    const isSaturatedLight =
      !isHeavy &&
      (this.traumaBudgetUsed >= LIGHT_SATURATION_THRESHOLD ||
        (nextBudget >= LIGHT_SATURATION_THRESHOLD &&
          this.continuousActiveMs >= POST_BUDGET_SATURATION_MIN_ACTIVE_MS) ||
        this.continuousActiveMs >= MAX_CONTINUOUS_LIGHT_ACTIVE_MS);

    const safeAngle = Number.isFinite(dirAngleRad) ? dirAngleRad : DEFAULT_VERTICAL_ANGLE;

    if (isSaturatedLight) {
      this.saturationCooldownMs = Math.max(LIGHT_SATURATION_COOLDOWN_MS, effectiveDuration + 105);
    }
    if (isHeavy) {
      const burstRestMs = Math.min(165, 80 + Math.round(this.continuousActiveMs * 0.45));
      this.heavyCooldownMs = Math.max(HEAVY_REFRACTORY_COOLDOWN_MS, effectiveDuration + burstRestMs);
      this.saturationCooldownMs = Math.max(
        this.saturationCooldownMs,
        effectiveDuration + burstRestMs,
      );
      this.lastHeavyMag = cappedMag;
    }

    this.traumaBudgetUsed = nextBudget;

    const cos = Math.cos(safeAngle);
    const sin = Math.sin(safeAngle);
    const sign = this.orthoSign;
    this.orthoSign = -this.orthoSign;

    // Combine primary impact axis with tiny in-phase orthogonal bias and normalize
    const rawX = cos - sin * ORTHO_BIAS_RATIO * sign;
    const rawY = sin + cos * ORTHO_BIAS_RATIO * sign;
    const norm = Math.hypot(rawX, rawY) || 1;

    const slot = this.acquireSlot();
    slot.active = true;
    slot.sampledOnce = false;
    slot.amplitude = applied;
    slot.axisX = rawX / norm;
    slot.axisY = rawY / norm;
    slot.elapsedMs = 0;
    slot.durationMs = effectiveDuration;

    return applied;
  }

  public sample(dtMs: number, suspended = false, out?: MutableShakeOffset): ShakeOffset {
    const healMask = this.sanitizeState();
    const safeDt = sanitizeCooldownDtMs(dtMs);

    // Trauma budget continues refilling during hitstop freeze (Audit Defect #5.3a),
    // while refractory cooldowns pause alongside frozen pulses so hitstop cannot eat calm rest windows (R25-1).
    if ((healMask & HEAL_BUDGET) === 0 && this.traumaBudgetUsed > 0 && safeDt > 0) {
      this.traumaBudgetUsed = Math.max(
        0,
        this.traumaBudgetUsed - (MAX_TRAUMA_PER_SEC * safeDt) / 1000,
      );
    }

    if (suspended) {
      if (safeDt > 0) {
        let anyActive = false;
        for (let i = 0; i < this.pulses.length; i += 1) {
          const pulse = this.pulses[i]!;
          if (!pulse.active) {
            continue;
          }
          if (pulse.sampledOnce) {
            pulse.elapsedMs += safeDt;
            if (pulse.elapsedMs >= pulse.durationMs) {
              pulse.active = false;
              continue;
            }
          }
          anyActive = true;
        }
        if (!anyActive && this.continuousRefractoryMs <= 0) {
          this.calmStreakMs = Math.min(CALM_RESET_MS, this.calmStreakMs + safeDt);
          if (this.calmStreakMs >= CALM_RESET_MS) {
            this.continuousActiveMs = 0;
          }
        }
      }
      return this.writeZeroOffset(out);
    }

    if ((healMask & HEAL_SATURATION) === 0 && this.saturationCooldownMs > 0 && safeDt > 0) {
      this.saturationCooldownMs = Math.max(0, this.saturationCooldownMs - safeDt);
    }
    if ((healMask & HEAL_HEAVY) === 0 && this.heavyCooldownMs > 0 && safeDt > 0) {
      this.heavyCooldownMs = Math.max(0, this.heavyCooldownMs - safeDt);
      if (this.heavyCooldownMs === 0) {
        this.lastHeavyMag = 0;
      }
    }
    if (this.continuousRefractoryMs > 0) {
      if ((healMask & HEAL_REFRACTORY) === 0 && safeDt > 0) {
        this.continuousRefractoryMs = Math.max(0, this.continuousRefractoryMs - safeDt);
      }
      return this.writeZeroOffset(out);
    }

    let domAxisX = 0;
    let domAxisY = 1;
    let maxWeight = -1;
    let totalScalar = 0;
    let hadActivePulse = false;
    let activeStepMs = 0;

    // First pass: age active pulses and identify the single dominant linear recoil axis
    // so overlapping phase-shifted impulses never combine into 2D elliptical Lissajous swirl.
    for (let i = 0; i < this.pulses.length; i += 1) {
      const pulse = this.pulses[i]!;
      if (!pulse.active) {
        continue;
      }
      hadActivePulse = true;

      if (!pulse.sampledOnce) {
        if (safeDt >= pulse.durationMs) {
          if (pulse.durationMs > activeStepMs) {
            activeStepMs = pulse.durationMs;
          }
          pulse.active = false;
          continue;
        }
        if (safeDt > activeStepMs) {
          activeStepMs = safeDt;
        }
        pulse.sampledOnce = true;
      } else {
        const remainingMs = Math.max(0, pulse.durationMs - pulse.elapsedMs);
        pulse.elapsedMs += safeDt;
        if (pulse.elapsedMs >= pulse.durationMs) {
          const spentMs = Math.min(safeDt, remainingMs);
          if (spentMs > activeStepMs) {
            activeStepMs = spentMs;
          }
          pulse.active = false;
          continue;
        }
        if (safeDt > activeStepMs) {
          activeStepMs = safeDt;
        }
      }

      const progress = pulse.elapsedMs / pulse.durationMs;
      const tSec = pulse.elapsedMs / 1000;
      const tailFade = progress > 0.75 ? (1 - progress) / 0.25 : 1;
      const envelope = Math.exp(-DAMPING_RATE_PER_SEC * tSec) * tailFade;
      const weight = pulse.amplitude * envelope;
      if (weight > maxWeight) {
        maxWeight = weight;
        domAxisX = pulse.axisX;
        domAxisY = pulse.axisY;
      }
    }

    // Hard continuous-shake cutoff & calm recovery (synced with ScreenShakeController 420ms/180ms/150ms):
    // guarantees uninterrupted active shake never exceeds MAX_CONTINUOUS_ACTIVE_MS under any frame rate
    // or escalation chain, with exact post-cap overshoot accounting into SHAKE_REFRACTORY_MS.
    if (safeDt > 0) {
      if (hadActivePulse) {
        const clampedActiveMs = Math.min(safeDt, activeStepMs);
        const calmStepMs = safeDt - clampedActiveMs;
        this.continuousActiveMs += clampedActiveMs;
        if (this.continuousActiveMs >= MAX_CONTINUOUS_ACTIVE_MS) {
          const postCapElapsedMs =
            calmStepMs + (this.continuousActiveMs - MAX_CONTINUOUS_ACTIVE_MS);
          this.clearActivePulses();
          this.continuousActiveMs = 0;
          this.calmStreakMs = 0;
          this.saturationCooldownMs = 0;
          this.heavyCooldownMs = 0;
          this.lastHeavyMag = 0;
          this.continuousRefractoryMs = Math.max(0, SHAKE_REFRACTORY_MS - postCapElapsedMs);
          return this.writeZeroOffset(out);
        }
        if (calmStepMs > 0) {
          this.calmStreakMs = Math.min(CALM_RESET_MS, calmStepMs);
          if (this.calmStreakMs >= CALM_RESET_MS) {
            this.continuousActiveMs = 0;
          }
        } else {
          this.calmStreakMs = 0;
        }
      } else {
        this.calmStreakMs = Math.min(CALM_RESET_MS, this.calmStreakMs + safeDt);
        if (this.calmStreakMs >= CALM_RESET_MS) {
          this.continuousActiveMs = 0;
        }
      }
    }

    // Second pass: project all active pulses onto the single dominant linear axis
    if (maxWeight > 0) {
      for (let i = 0; i < this.pulses.length; i += 1) {
        const pulse = this.pulses[i]!;
        if (!pulse.active) {
          continue;
        }
        const progress = pulse.elapsedMs / pulse.durationMs;
        const tSec = pulse.elapsedMs / 1000;
        const tailFade = progress > 0.75 ? (1 - progress) / 0.25 : 1;
        const envelope = Math.exp(-DAMPING_RATE_PER_SEC * tSec) * tailFade;
        const displacement =
          pulse.amplitude * envelope * Math.cos(ANGULAR_FREQ_RAD_PER_SEC * tSec);
        const alignment = pulse.axisX * domAxisX + pulse.axisY * domAxisY;
        const proj = Math.abs(alignment) < 0.25 ? (alignment >= 0 ? 0.25 : -0.25) : alignment;
        totalScalar += displacement * proj;
      }
    }

    const sumX = domAxisX * totalScalar;
    const sumY = domAxisY * totalScalar;

    const mag = Math.hypot(sumX, sumY);
    if (!Number.isFinite(mag) || mag < ZERO_SNAP_EPSILON) {
      return this.writeZeroOffset(out);
    }
    let rx = sumX;
    let ry = sumY;
    if (mag > MAX_SHAKE_PX) {
      const scale = MAX_SHAKE_PX / mag;
      rx = sumX * scale;
      ry = sumY * scale;
    }
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) {
      return this.writeZeroOffset(out);
    }
    const cleanX = rx === 0 ? 0 : rx;
    const cleanY = ry === 0 ? 0 : ry;
    if (out !== undefined) {
      out.x = cleanX;
      out.y = cleanY;
      return out;
    }
    return { x: cleanX, y: cleanY };
  }

  public reset(): void {
    this.traumaBudgetUsed = 0;
    this.saturationCooldownMs = 0;
    this.heavyCooldownMs = 0;
    this.lastHeavyMag = 0;
    this.continuousActiveMs = 0;
    this.calmStreakMs = 0;
    this.continuousRefractoryMs = 0;
    this.orthoSign = 1;
    this.clearActivePulses();
  }

  public getActivePulseCount(): number {
    if (
      !Number.isFinite(this.continuousRefractoryMs) ||
      this.continuousRefractoryMs !== 0 ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs < 0
    ) {
      return 0;
    }
    let count = 0;
    for (let i = 0; i < this.pulses.length; i += 1) {
      const slot = this.pulses[i]!;
      if (slot.active && isValidPulseSlot(slot)) {
        count += 1;
      }
    }
    return count;
  }

  public getTraumaBudgetUsed(): number {
    if (
      !Number.isFinite(this.traumaBudgetUsed) ||
      this.traumaBudgetUsed < 0 ||
      this.traumaBudgetUsed > MAX_TRAUMA_PER_SEC
    ) {
      return MAX_TRAUMA_PER_SEC;
    }
    return this.traumaBudgetUsed === 0 ? 0 : this.traumaBudgetUsed;
  }

  public getContinuousActiveMs(): number {
    if (
      !Number.isFinite(this.continuousRefractoryMs) ||
      this.continuousRefractoryMs < 0 ||
      this.continuousRefractoryMs > SHAKE_REFRACTORY_MS ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs <= 0
    ) {
      return 0;
    }
    return this.continuousActiveMs > MAX_CONTINUOUS_ACTIVE_MS
      ? MAX_CONTINUOUS_ACTIVE_MS
      : this.continuousActiveMs;
  }

  public getRefractoryRemainingMs(): number {
    if (
      !Number.isFinite(this.continuousRefractoryMs) ||
      this.continuousRefractoryMs < 0 ||
      this.continuousRefractoryMs > SHAKE_REFRACTORY_MS ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs < 0
    ) {
      return SHAKE_REFRACTORY_MS;
    }
    return this.continuousRefractoryMs === 0 ? 0 : this.continuousRefractoryMs;
  }

  private sanitizeState(): number {
    let healMask = 0;

    if (!Number.isFinite(this.traumaBudgetUsed) || this.traumaBudgetUsed < 0) {
      this.traumaBudgetUsed = MAX_TRAUMA_PER_SEC;
      healMask |= HEAL_BUDGET;
    } else if (this.traumaBudgetUsed > MAX_TRAUMA_PER_SEC) {
      this.traumaBudgetUsed = MAX_TRAUMA_PER_SEC;
    } else if (this.traumaBudgetUsed === 0) {
      this.traumaBudgetUsed = 0;
    }

    if (this.orthoSign !== 1 && this.orthoSign !== -1) {
      this.orthoSign = 1;
    }

    if (!Number.isFinite(this.saturationCooldownMs) || this.saturationCooldownMs < 0) {
      this.saturationCooldownMs = MAX_SATURATION_COOLDOWN_MS;
      healMask |= HEAL_SATURATION;
    } else if (this.saturationCooldownMs > MAX_SATURATION_COOLDOWN_MS) {
      this.saturationCooldownMs = MAX_SATURATION_COOLDOWN_MS;
    } else if (this.saturationCooldownMs === 0) {
      this.saturationCooldownMs = 0;
    }

    if (!Number.isFinite(this.heavyCooldownMs) || this.heavyCooldownMs < 0) {
      this.heavyCooldownMs = MAX_HEAVY_COOLDOWN_MS;
      this.lastHeavyMag = MAX_SHAKE_PX;
      healMask |= HEAL_HEAVY;
    } else if (this.heavyCooldownMs > MAX_HEAVY_COOLDOWN_MS) {
      this.heavyCooldownMs = MAX_HEAVY_COOLDOWN_MS;
      this.lastHeavyMag = MAX_SHAKE_PX;
    } else if (this.heavyCooldownMs === 0) {
      this.heavyCooldownMs = 0;
    }

    if (
      !Number.isFinite(this.lastHeavyMag) ||
      this.lastHeavyMag < 0 ||
      this.lastHeavyMag > MAX_SHAKE_PX
    ) {
      this.lastHeavyMag = this.heavyCooldownMs > 0 ? MAX_SHAKE_PX : 0;
    } else if (this.lastHeavyMag === 0) {
      this.lastHeavyMag = 0;
    }

    if (
      !Number.isFinite(this.calmStreakMs) ||
      this.calmStreakMs <= 0 ||
      this.calmStreakMs > CALM_RESET_MS
    ) {
      this.calmStreakMs = 0;
    }

    const badContinuousActive =
      !Number.isFinite(this.continuousActiveMs) || this.continuousActiveMs < 0;
    if (!Number.isFinite(this.continuousRefractoryMs) || this.continuousRefractoryMs < 0) {
      this.clearActivePulses();
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.continuousRefractoryMs = SHAKE_REFRACTORY_MS;
      healMask |= HEAL_REFRACTORY;
    } else if (this.continuousRefractoryMs > SHAKE_REFRACTORY_MS) {
      this.clearActivePulses();
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.continuousRefractoryMs = SHAKE_REFRACTORY_MS;
    } else if (this.continuousRefractoryMs === 0) {
      this.continuousRefractoryMs = 0;
    }

    if (badContinuousActive) {
      this.clearActivePulses();
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.continuousRefractoryMs = SHAKE_REFRACTORY_MS;
      healMask |= HEAL_REFRACTORY;
    } else if (this.continuousActiveMs > MAX_CONTINUOUS_ACTIVE_MS) {
      this.continuousActiveMs = MAX_CONTINUOUS_ACTIVE_MS;
    } else if (this.continuousActiveMs === 0) {
      this.continuousActiveMs = 0;
    }

    for (let i = 0; i < this.pulses.length; i += 1) {
      const slot = this.pulses[i]!;
      if (!slot.active) {
        continue;
      }
      if (!isValidPulseSlot(slot)) {
        slot.active = false;
        slot.sampledOnce = false;
      } else if (slot.elapsedMs === 0) {
        slot.elapsedMs = 0;
      }
    }

    return healMask;
  }

  private writeZeroOffset(out?: MutableShakeOffset): ShakeOffset {
    if (out !== undefined) {
      out.x = 0;
      out.y = 0;
      return out;
    }
    return ZERO_SHAKE_OFFSET;
  }

  private clearActivePulses(): void {
    for (let i = 0; i < this.pulses.length; i += 1) {
      const pulse = this.pulses[i]!;
      pulse.active = false;
      pulse.sampledOnce = false;
    }
  }

  private acquireSlot(): DampedPulseSlot {
    let oldest = this.pulses[0]!;
    for (let i = 0; i < this.pulses.length; i += 1) {
      const slot = this.pulses[i]!;
      if (!slot.active) {
        return slot;
      }
      if (slot.elapsedMs > oldest.elapsedMs) {
        oldest = slot;
      }
    }
    return oldest;
  }
}
