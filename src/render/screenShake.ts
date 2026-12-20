import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeCooldownDtMs,
} from './config';
import type { AccessibilitySettings, ScreenShakeConfig } from './config';

export interface ShakeSample {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly rotationRad: number;
}

export interface MutableShakeSample {
  offsetX: number;
  offsetY: number;
  rotationRad: number;
}

export const MAX_CONTINUOUS_SHAKE_MS = 420;
export const SHAKE_REFRACTORY_MS = 180;
const CALM_RESET_MS = 150;
// Exact joint period for both cos(phase * 1.65) (165 full cycles) and sin(phase * 1.91) (191 full cycles)
const SHAKE_PHASE_PERIOD = Math.PI * 200;
const MAX_SAFE_PHASE = 1e6;
const MAX_PHASE_DT_SEC = 60;

const ZERO_SHAKE: ShakeSample = {
  offsetX: 0,
  offsetY: 0,
  rotationRad: 0,
};

export class ScreenShakeController {
  private config: ScreenShakeConfig;
  private currentTrauma = 0;
  private heavyTrauma = 0;
  private biasX = 0;
  private biasY = 0;
  private phase = 0.73;
  private continuousActiveMs = 0;
  private calmStreakMs = 0;
  private refractoryCooldownMs = 0;

  constructor(config?: Partial<ScreenShakeConfig>) {
    this.config = normalizeFeelConfig({ screenShake: config }, DEFAULT_FEEL_CONFIG).screenShake;
  }

  setConfig(config: Partial<ScreenShakeConfig>): void {
    this.config = normalizeFeelConfig(
      { screenShake: config },
      { ...DEFAULT_FEEL_CONFIG, screenShake: this.config },
    ).screenShake;
    if (this.config.normalMaxOffsetPx <= 0 && this.config.heavyMaxOffsetPx <= 0) {
      this.currentTrauma = 0;
      this.heavyTrauma = 0;
      this.biasX = 0;
      this.biasY = 0;
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.refractoryCooldownMs = 0;
    }
  }

  private sanitizeState(): boolean {
    if (!Number.isFinite(this.currentTrauma) || this.currentTrauma <= 0) {
      this.currentTrauma = 0;
    } else if (this.currentTrauma > 1) {
      this.currentTrauma = 1;
    }

    if (!Number.isFinite(this.heavyTrauma) || this.heavyTrauma <= 0) {
      this.heavyTrauma = 0;
    } else if (this.heavyTrauma > this.currentTrauma) {
      this.heavyTrauma = this.currentTrauma;
    }

    if (!Number.isFinite(this.biasX) || Math.abs(this.biasX) > 1e6 || this.biasX === 0) {
      this.biasX = 0;
    }
    if (!Number.isFinite(this.biasY) || Math.abs(this.biasY) > 1e6 || this.biasY === 0) {
      this.biasY = 0;
    }

    if (!Number.isFinite(this.phase) || this.phase < 0 || this.phase > MAX_SAFE_PHASE) {
      this.phase = 0;
    } else if (this.phase >= SHAKE_PHASE_PERIOD) {
      this.phase %= SHAKE_PHASE_PERIOD;
    }
    if (this.phase === 0) {
      this.phase = 0;
    }

    if (
      !Number.isFinite(this.calmStreakMs) ||
      this.calmStreakMs <= 0 ||
      this.calmStreakMs > CALM_RESET_MS
    ) {
      this.calmStreakMs = 0;
    }

    let refractoryHealedFailClosed = false;
    const badContinuousActive =
      !Number.isFinite(this.continuousActiveMs) || this.continuousActiveMs < 0;
    if (!Number.isFinite(this.refractoryCooldownMs) || this.refractoryCooldownMs < 0) {
      this.currentTrauma = 0;
      this.heavyTrauma = 0;
      this.biasX = 0;
      this.biasY = 0;
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.refractoryCooldownMs = SHAKE_REFRACTORY_MS;
      refractoryHealedFailClosed = true;
    } else if (this.refractoryCooldownMs > SHAKE_REFRACTORY_MS) {
      this.currentTrauma = 0;
      this.heavyTrauma = 0;
      this.biasX = 0;
      this.biasY = 0;
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.refractoryCooldownMs = SHAKE_REFRACTORY_MS;
    } else if (this.refractoryCooldownMs === 0) {
      this.refractoryCooldownMs = 0;
    }

    if (badContinuousActive) {
      this.currentTrauma = 0;
      this.heavyTrauma = 0;
      this.biasX = 0;
      this.biasY = 0;
      this.continuousActiveMs = 0;
      this.calmStreakMs = 0;
      this.refractoryCooldownMs = SHAKE_REFRACTORY_MS;
      refractoryHealedFailClosed = true;
    } else if (this.continuousActiveMs > MAX_CONTINUOUS_SHAKE_MS) {
      this.continuousActiveMs = MAX_CONTINUOUS_SHAKE_MS;
    } else if (this.continuousActiveMs === 0) {
      this.continuousActiveMs = 0;
    }

    return refractoryHealedFailClosed;
  }

  addTrauma(amount: number, dirX?: number, dirY?: number, heavy?: boolean): void {
    this.sanitizeState();
    if (this.refractoryCooldownMs > 0 || !Number.isFinite(amount) || amount <= 0) {
      return;
    }
    if (this.config.normalMaxOffsetPx <= 0 && this.config.heavyMaxOffsetPx <= 0) {
      return;
    }
    const wasZero = this.currentTrauma === 0;
    this.calmStreakMs = 0;
    this.currentTrauma = clamp01(this.currentTrauma + amount);
    if (heavy === true || (heavy === undefined && amount >= this.config.heavyTraumaThreshold)) {
      this.heavyTrauma = Math.min(this.currentTrauma, clamp01(this.heavyTrauma + amount));
    }

    if (
      dirX !== undefined &&
      dirY !== undefined &&
      Number.isFinite(dirX) &&
      Number.isFinite(dirY)
    ) {
      const len = Math.hypot(dirX, dirY);
      if (len > 1e-6) {
        const nx = dirX / len;
        const ny = dirY / len;
        const bx = this.biasX * 0.4 + nx * 0.6;
        const by = this.biasY * 0.4 + ny * 0.6;
        const bLen = Math.hypot(bx, by);
        if (bLen > 1e-6) {
          this.biasX = bx / bLen;
          this.biasY = by / bLen;
        }
      }
    }

    // Only randomize phase on wake from rest; during active trauma keep continuous 8.3-17.5Hz motion
    if (wasZero) {
      const nextPhase = this.phase + 1.17;
      this.phase = nextPhase >= SHAKE_PHASE_PERIOD ? nextPhase % SHAKE_PHASE_PERIOD : nextPhase;
    }
  }

  update(dtMs: number): void {
    const refractoryHealed = this.sanitizeState();
    const dt = Math.min(sanitizeCooldownDtMs(dtMs), 60_000);
    if (dt === 0) {
      return;
    }
    if (!refractoryHealed && this.refractoryCooldownMs > 0) {
      this.refractoryCooldownMs = Math.max(0, this.refractoryCooldownMs - dt);
    }

    const prevTrauma = this.currentTrauma;
    const dtSec = dt / 1000;
    const decay = this.config.decayPerSec * dtSec;
    const phaseDtSec = dtSec > MAX_PHASE_DT_SEC ? MAX_PHASE_DT_SEC : dtSec;
    const nextPhase = this.phase + phaseDtSec * 38;
    this.phase = Number.isFinite(nextPhase)
      ? nextPhase >= SHAKE_PHASE_PERIOD
        ? nextPhase % SHAKE_PHASE_PERIOD
        : nextPhase
      : 0;
    this.currentTrauma = Math.max(0, this.currentTrauma - decay);
    this.heavyTrauma = Math.max(0, Math.min(this.currentTrauma, this.heavyTrauma - decay));
    if (this.heavyTrauma <= 1e-6) {
      this.heavyTrauma = 0;
    }
    if (this.currentTrauma <= 1e-6) {
      this.currentTrauma = 0;
      this.heavyTrauma = 0;
      this.biasX = 0;
      this.biasY = 0;
    }

    if (prevTrauma > 0) {
      const activeStepMs =
        this.currentTrauma > 0
          ? dt
          : this.config.decayPerSec > 0
            ? Math.min(dt, (prevTrauma / this.config.decayPerSec) * 1000)
            : dt;
      const calmStepMs = dt - activeStepMs;
      this.continuousActiveMs += activeStepMs;
      if (this.continuousActiveMs >= MAX_CONTINUOUS_SHAKE_MS) {
        const postCapElapsedMs = calmStepMs + (this.continuousActiveMs - MAX_CONTINUOUS_SHAKE_MS);
        this.currentTrauma = 0;
        this.heavyTrauma = 0;
        this.biasX = 0;
        this.biasY = 0;
        this.continuousActiveMs = 0;
        this.calmStreakMs = 0;
        this.refractoryCooldownMs = Math.max(0, SHAKE_REFRACTORY_MS - postCapElapsedMs);
        return;
      }
      if (calmStepMs > 0) {
        this.calmStreakMs = Math.min(CALM_RESET_MS, this.calmStreakMs + calmStepMs);
        if (this.calmStreakMs >= CALM_RESET_MS) {
          this.continuousActiveMs = 0;
        }
      } else {
        this.calmStreakMs = 0;
      }
    } else {
      this.calmStreakMs = Math.min(CALM_RESET_MS, this.calmStreakMs + dt);
      if (this.calmStreakMs >= CALM_RESET_MS) {
        this.continuousActiveMs = 0;
      }
    }
  }

  sample(
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    out?: MutableShakeSample,
  ): ShakeSample {
    this.sanitizeState();
    const validAcc = accessibility !== null && accessibility !== undefined && typeof accessibility === 'object';
    const rawIntensity = validAcc ? accessibility.shakeIntensity : 0;
    const intensity =
      Number.isFinite(rawIntensity) && rawIntensity > 0 && rawIntensity <= 1e6
        ? clamp01(rawIntensity)
        : 0;
    if (
      !validAcc ||
      accessibility.shakeEnabled !== true ||
      accessibility.reducedMotion === true ||
      intensity <= 0 ||
      this.refractoryCooldownMs > 0 ||
      this.currentTrauma <= 0
    ) {
      if (out !== undefined) {
        out.offsetX = 0;
        out.offsetY = 0;
        out.rotationRad = 0;
        return out;
      }
      return ZERO_SHAKE;
    }

    const normalPower = this.currentTrauma * this.currentTrauma;
    const heavyPower = this.heavyTrauma * this.heavyTrauma;
    const extraHeavyPx = Math.max(0, this.config.heavyMaxOffsetPx - this.config.normalMaxOffsetPx);
    const maxAmpPx =
      (this.config.normalMaxOffsetPx * normalPower + extraHeavyPx * heavyPower) * intensity;

    // Linear directional damped oscillation along the recoil/impact axis (zero circular Lissajous swirl)
    const biasLen = Math.hypot(this.biasX, this.biasY);
    const axisX = biasLen > 1e-6 && Number.isFinite(biasLen) ? this.biasX / biasLen : 0;
    const axisY = biasLen > 1e-6 && Number.isFinite(biasLen) ? this.biasY / biasLen : 1;
    const osc = Math.cos(this.phase * 1.65);
    const offsetX = axisX * osc * maxAmpPx;
    const offsetY = axisY * osc * maxAmpPx;
    const rotNoise = clamp(Math.sin(this.phase * 1.91), -1, 1);
    // Reserve camera roll exclusively for heavy impacts (zero routine non-heavy roll)
    const rotationRad = rotNoise * this.config.maxRotationRad * heavyPower * intensity;
    const cleanX = Number.isFinite(offsetX) && offsetX !== 0 ? offsetX : 0;
    const cleanY = Number.isFinite(offsetY) && offsetY !== 0 ? offsetY : 0;
    const cleanRot = Number.isFinite(rotationRad) && rotationRad !== 0 ? rotationRad : 0;

    if (out !== undefined) {
      out.offsetX = cleanX;
      out.offsetY = cleanY;
      out.rotationRad = cleanRot;
      return out;
    }

    return {
      offsetX: cleanX,
      offsetY: cleanY,
      rotationRad: cleanRot,
    };
  }

  get trauma(): number {
    if (
      !Number.isFinite(this.refractoryCooldownMs) ||
      this.refractoryCooldownMs !== 0 ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs < 0 ||
      !Number.isFinite(this.currentTrauma) ||
      this.currentTrauma <= 0
    ) {
      return 0;
    }
    return this.currentTrauma > 1 ? 1 : this.currentTrauma;
  }

  get isHeavyActive(): boolean {
    if (this.trauma <= 0) {
      return false;
    }
    return Number.isFinite(this.heavyTrauma) && this.heavyTrauma > 0;
  }

  get activeDurationMs(): number {
    if (
      !Number.isFinite(this.refractoryCooldownMs) ||
      this.refractoryCooldownMs < 0 ||
      this.refractoryCooldownMs > SHAKE_REFRACTORY_MS ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs <= 0
    ) {
      return 0;
    }
    return this.continuousActiveMs > MAX_CONTINUOUS_SHAKE_MS
      ? MAX_CONTINUOUS_SHAKE_MS
      : this.continuousActiveMs;
  }

  get refractoryRemainingMs(): number {
    if (
      !Number.isFinite(this.refractoryCooldownMs) ||
      this.refractoryCooldownMs < 0 ||
      this.refractoryCooldownMs > SHAKE_REFRACTORY_MS ||
      !Number.isFinite(this.continuousActiveMs) ||
      this.continuousActiveMs < 0
    ) {
      return SHAKE_REFRACTORY_MS;
    }
    return this.refractoryCooldownMs === 0 ? 0 : this.refractoryCooldownMs;
  }

  reset(): void {
    this.currentTrauma = 0;
    this.heavyTrauma = 0;
    this.biasX = 0;
    this.biasY = 0;
    this.phase = 0.73;
    this.continuousActiveMs = 0;
    this.calmStreakMs = 0;
    this.refractoryCooldownMs = 0;
  }
}
