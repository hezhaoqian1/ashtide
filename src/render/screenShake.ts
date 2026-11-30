import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeDtMs,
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

  constructor(config?: Partial<ScreenShakeConfig>) {
    this.config = normalizeFeelConfig({ screenShake: config }, DEFAULT_FEEL_CONFIG).screenShake;
  }

  setConfig(config: Partial<ScreenShakeConfig>): void {
    this.config = normalizeFeelConfig(
      { screenShake: config },
      { ...DEFAULT_FEEL_CONFIG, screenShake: this.config },
    ).screenShake;
  }

  addTrauma(amount: number, dirX?: number, dirY?: number, heavy?: boolean): void {
    if (!Number.isFinite(amount) || amount <= 0) {
      return;
    }
    const wasZero = this.currentTrauma === 0;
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
      this.phase += 1.17;
    }
  }

  update(dtMs: number): void {
    const dt = sanitizeDtMs(dtMs);
    if (dt === 0) {
      return;
    }
    const dtSec = dt / 1000;
    const decay = this.config.decayPerSec * dtSec;
    this.phase += dtSec * 38;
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
  }

  sample(
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    out?: MutableShakeSample,
  ): ShakeSample {
    const intensity = clamp01(accessibility.shakeIntensity);
    if (!accessibility.shakeEnabled || intensity <= 0 || this.currentTrauma <= 0) {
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
    const axisX = biasLen > 1e-6 ? this.biasX / biasLen : 0;
    const axisY = biasLen > 1e-6 ? this.biasY / biasLen : 1;
    const osc = Math.cos(this.phase * 1.65);
    const offsetX = axisX * osc * maxAmpPx;
    const offsetY = axisY * osc * maxAmpPx;
    const rotNoise = clamp(Math.sin(this.phase * 1.91), -1, 1);
    // Reserve camera roll exclusively for heavy impacts (zero routine non-heavy roll)
    const rotationRad = rotNoise * this.config.maxRotationRad * heavyPower * intensity;
    const cleanX = offsetX === 0 ? 0 : offsetX;
    const cleanY = offsetY === 0 ? 0 : offsetY;
    const cleanRot = rotationRad === 0 ? 0 : rotationRad;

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
    return this.currentTrauma;
  }

  get isHeavyActive(): boolean {
    return this.heavyTrauma > 0;
  }

  reset(): void {
    this.currentTrauma = 0;
    this.heavyTrauma = 0;
    this.biasX = 0;
    this.biasY = 0;
    this.phase = 0.73;
  }
}
