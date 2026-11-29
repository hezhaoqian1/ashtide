import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  clamp01,
  normalizeFeelConfig,
  resolveHitFlashDurationMs,
  sanitizeDtMs,
} from './config';
import type { AccessibilitySettings, HitFlashConfig } from './config';

export interface HitFlashState {
  readonly active: boolean;
  readonly alpha: number;
  readonly nonFlashCueAlpha: number;
  readonly progress: number;
  readonly durationMs: number;
  readonly isHardHit: boolean;
}

interface HitFlashEntry {
  elapsedMs: number;
  durationMs: number;
  isHardHit: boolean;
  peakScale: number;
}

const RAPID_HIT_WINDOW_MS = 140;
const RAPID_HIT_PEAK_SCALE = 0.65;

const INACTIVE_FLASH_STATE: HitFlashState = {
  active: false,
  alpha: 0,
  nonFlashCueAlpha: 0,
  progress: 1,
  durationMs: 0,
  isHardHit: false,
};

export class HitFlashController {
  private config: HitFlashConfig;
  private readonly entries = new Map<string, HitFlashEntry>();
  private readonly lastTriggerMs = new Map<string, number>();
  private clockMs = 0;

  constructor(config?: Partial<HitFlashConfig>) {
    this.config = normalizeFeelConfig({ hitFlash: config }, DEFAULT_FEEL_CONFIG).hitFlash;
  }

  setConfig(config: Partial<HitFlashConfig>): void {
    this.config = normalizeFeelConfig(
      { hitFlash: config },
      { ...DEFAULT_FEEL_CONFIG, hitFlash: this.config },
    ).hitFlash;
  }

  trigger(targetId: string, hardness: number, armorMitigated = false): number {
    if (!targetId) {
      return 0;
    }
    const newDurationMs = resolveHitFlashDurationMs(hardness, armorMitigated, this.config);
    const existing = this.entries.get(targetId);
    const existingRemainingMs = existing
      ? Math.max(0, existing.durationMs - existing.elapsedMs)
      : 0;
    const durationMs = Math.max(existingRemainingMs, newDurationMs);
    const isHardHit =
      existing && existingRemainingMs > newDurationMs
        ? existing.isHardHit
        : armorMitigated || clamp01(hardness) >= 0.6;
    const prevTrigger = this.lastTriggerMs.get(targetId);
    const isSameFrame = existing !== undefined && prevTrigger === this.clockMs;
    const isRapidRepeat =
      !isSameFrame &&
      prevTrigger !== undefined &&
      this.clockMs - prevTrigger < RAPID_HIT_WINDOW_MS;
    const peakScale = isSameFrame
      ? existing.peakScale
      : isRapidRepeat
        ? RAPID_HIT_PEAK_SCALE
        : 1;
    this.lastTriggerMs.set(targetId, this.clockMs);
    this.entries.set(targetId, {
      elapsedMs: 0,
      durationMs,
      isHardHit,
      peakScale,
    });
    return durationMs;
  }

  clearTarget(targetId: string): void {
    this.entries.delete(targetId);
    this.lastTriggerMs.delete(targetId);
  }

  update(dtMs: number): void {
    const dt = sanitizeDtMs(dtMs);
    if (dt === 0) {
      return;
    }
    this.clockMs += dt;
    for (const [targetId, entry] of this.entries) {
      entry.elapsedMs += dt;
      if (entry.elapsedMs >= entry.durationMs) {
        this.entries.delete(targetId);
      }
    }
    if (this.lastTriggerMs.size > 0) {
      for (const [targetId, triggerTime] of this.lastTriggerMs) {
        if (this.clockMs - triggerTime >= RAPID_HIT_WINDOW_MS && !this.entries.has(targetId)) {
          this.lastTriggerMs.delete(targetId);
        }
      }
    }
  }

  getFlashState(
    targetId: string,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): HitFlashState {
    const entry = this.entries.get(targetId);
    if (!entry) {
      return INACTIVE_FLASH_STATE;
    }

    const progress = clamp01(entry.elapsedMs / entry.durationMs);
    const falloff = Math.pow(1 - progress, 1.35);
    const intensity = clamp01(accessibility.flashIntensity);
    const flashAllowed = accessibility.flashEnabled && intensity > 0;
    const alpha = flashAllowed
      ? this.config.maxAlpha * entry.peakScale * intensity * falloff
      : 0;
    const nonFlashCueAlpha = flashAllowed ? 0 : this.config.nonFlashCueAlpha * (1 - progress);

    return {
      active: true,
      alpha: alpha <= 0 ? 0 : alpha,
      nonFlashCueAlpha: nonFlashCueAlpha <= 0 ? 0 : nonFlashCueAlpha,
      progress,
      durationMs: entry.durationMs,
      isHardHit: entry.isHardHit,
    };
  }

  reset(): void {
    this.entries.clear();
    this.lastTriggerMs.clear();
    this.clockMs = 0;
  }

  get activeCount(): number {
    return this.entries.size;
  }
}
