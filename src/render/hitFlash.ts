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

export interface MutableHitFlashState {
  active: boolean;
  alpha: number;
  nonFlashCueAlpha: number;
  progress: number;
  durationMs: number;
  isHardHit: boolean;
}

interface HitFlashEntry {
  elapsedMs: number;
  durationMs: number;
  isHardHit: boolean;
  peakScale: number;
  suppressedStrobe: boolean;
}

// WCAG 2.1 SC 2.3.1: strictly cap full-bright white flashes on a single target to <= 3 Hz (>= 340ms spacing)
// and cap concurrent horde-wide full-white flashes so 20-enemy AoE bursts never strobe the whole screen.
const RAPID_HIT_WINDOW_MS = 340;
const RAPID_HIT_PEAK_SCALE = 0.14;
const MAX_CONCURRENT_BRIGHT_FLASHES = 8;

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
  private readonly lastBrightFlashMs = new Map<string, number>();
  // Fixed 8-slot circular timestamp window capping horde-wide bright flash starts to <= 8 per 340ms
  private readonly globalBrightTimes = new Float64Array(MAX_CONCURRENT_BRIGHT_FLASHES).fill(-1e9);
  private globalBrightCursor = 0;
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
    const prevBright = this.lastBrightFlashMs.get(targetId);
    const isRapidRepeat =
      !isSameFrame &&
      prevBright !== undefined &&
      this.clockMs - prevBright < RAPID_HIT_WINDOW_MS;
    let hordeBrightSaturated = false;
    if (!isSameFrame && !isRapidRepeat) {
      if (this.entries.size >= MAX_CONCURRENT_BRIGHT_FLASHES) {
        let brightCount = 0;
        for (const activeEntry of this.entries.values()) {
          if (activeEntry !== existing && activeEntry.peakScale > 0.5) {
            brightCount += 1;
            if (brightCount >= MAX_CONCURRENT_BRIGHT_FLASHES) {
              hordeBrightSaturated = true;
              break;
            }
          }
        }
      }
      if (!hordeBrightSaturated) {
        let recentGlobalBright = 0;
        for (let i = 0; i < MAX_CONCURRENT_BRIGHT_FLASHES; i += 1) {
          if (this.clockMs - this.globalBrightTimes[i]! < RAPID_HIT_WINDOW_MS) {
            recentGlobalBright += 1;
          }
        }
        if (recentGlobalBright >= MAX_CONCURRENT_BRIGHT_FLASHES) {
          hordeBrightSaturated = true;
        }
      }
    }
    const suppressBright = isRapidRepeat || hordeBrightSaturated;
    const peakScale = isSameFrame
      ? existing.peakScale
      : suppressBright
        ? RAPID_HIT_PEAK_SCALE
        : 1;
    const suppressedStrobe = isSameFrame ? existing.suppressedStrobe : suppressBright;
    this.lastTriggerMs.set(targetId, this.clockMs);
    if (!isSameFrame && !suppressBright) {
      this.lastBrightFlashMs.set(targetId, this.clockMs);
      this.globalBrightTimes[this.globalBrightCursor] = this.clockMs;
      this.globalBrightCursor = (this.globalBrightCursor + 1) % MAX_CONCURRENT_BRIGHT_FLASHES;
    }
    if (existing !== undefined) {
      existing.elapsedMs = 0;
      existing.durationMs = durationMs;
      existing.isHardHit = isHardHit;
      existing.peakScale = peakScale;
      existing.suppressedStrobe = suppressedStrobe;
    } else {
      this.entries.set(targetId, {
        elapsedMs: 0,
        durationMs,
        isHardHit,
        peakScale,
        suppressedStrobe,
      });
    }
    return durationMs;
  }

  clearTarget(targetId: string): void {
    this.entries.delete(targetId);
    this.lastTriggerMs.delete(targetId);
    this.lastBrightFlashMs.delete(targetId);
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
    if (this.lastBrightFlashMs.size > 0) {
      for (const [targetId, brightTime] of this.lastBrightFlashMs) {
        if (this.clockMs - brightTime >= RAPID_HIT_WINDOW_MS && !this.entries.has(targetId)) {
          this.lastBrightFlashMs.delete(targetId);
        }
      }
    }
  }

  getFlashState(
    targetId: string,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    out?: MutableHitFlashState,
  ): HitFlashState {
    const entry = this.entries.get(targetId);
    if (!entry) {
      if (out !== undefined) {
        out.active = false;
        out.alpha = 0;
        out.nonFlashCueAlpha = 0;
        out.progress = 1;
        out.durationMs = 0;
        out.isHardHit = false;
        return out;
      }
      return INACTIVE_FLASH_STATE;
    }

    const progress = clamp01(entry.elapsedMs / entry.durationMs);
    const falloff = Math.pow(1 - progress, 1.35);
    const intensity = clamp01(accessibility.flashIntensity);
    const flashAllowed = accessibility.flashEnabled && intensity > 0;
    const alpha = flashAllowed
      ? this.config.maxAlpha * entry.peakScale * intensity * falloff
      : 0;
    const nonFlashCueAlpha = !flashAllowed
      ? this.config.nonFlashCueAlpha * (1 - progress)
      : entry.suppressedStrobe
        ? this.config.nonFlashCueAlpha * 0.78 * (1 - progress)
        : 0;

    if (out !== undefined) {
      out.active = true;
      out.alpha = alpha <= 0 ? 0 : alpha;
      out.nonFlashCueAlpha = nonFlashCueAlpha <= 0 ? 0 : nonFlashCueAlpha;
      out.progress = progress;
      out.durationMs = entry.durationMs;
      out.isHardHit = entry.isHardHit;
      return out;
    }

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
    this.lastBrightFlashMs.clear();
    this.globalBrightTimes.fill(-1e9);
    this.globalBrightCursor = 0;
    this.clockMs = 0;
  }

  get activeCount(): number {
    return this.entries.size;
  }
}
