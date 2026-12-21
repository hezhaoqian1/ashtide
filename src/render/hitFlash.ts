import {
  DEFAULT_ACCESSIBILITY,
  DEFAULT_FEEL_CONFIG,
  MAX_SAFE_VISUAL_TIME_MS,
  clamp01,
  normalizeFeelConfig,
  resolveHitFlashDurationMs,
  sanitizeCooldownDtMs,
} from './config';
import type { AccessibilitySettings, HitFlashConfig } from './config';

export interface HitFlashState {
  readonly active: boolean;
  readonly alpha: number;
  readonly nonFlashCueAlpha: number;
  readonly progress: number;
  readonly durationMs: number;
  readonly isHardHit: boolean;
  readonly suppressedStrobe: boolean;
}

export interface MutableHitFlashState {
  active: boolean;
  alpha: number;
  nonFlashCueAlpha: number;
  progress: number;
  durationMs: number;
  isHardHit: boolean;
  suppressedStrobe?: boolean;
}

interface HitFlashEntry {
  elapsedMs: number;
  durationMs: number;
  isHardHit: boolean;
  peakScale: number;
  suppressedStrobe: boolean;
}

// WCAG 2.1 SC 2.3.1: strictly cap full-bright white flashes & high-contrast non-flash cues on a single target
// AND across staggered horde-wide distinct targets to <= 2.94 Hz (>= 340ms spacing) in BOTH Flash-ON and
// Flash-OFF, while preserving same-frame AoE concurrency (<= 8 targets triggered on the same tick).
// Paired peakScale (0.09 -> <= 0.0846) and suppressed non-flash cue cap (0.11 <= 0.16) guarantee ΔL < 0.09 even
// when white fill and cue overlap on the same pixel over #333845/#4e5460 + 2x Bulwark aura.
const RAPID_HIT_WINDOW_MS = 340;
const RAPID_HIT_PEAK_SCALE = 0.09;
const SUPPRESSED_NON_FLASH_CUE_ALPHA_CAP = 0.11;
const SCENE_WHITE_DRAW_CUTOFF = 0.01;
const MAX_CONCURRENT_BRIGHT_FLASHES = 8;
const MAX_ENTRY_POOL_SIZE = 256;
const MAX_HIT_FLASH_DURATION_MS = 60_000;
const BURST_TIME_EPS_MS = 1e-6;

function isCorruptedOrExpiredEntry(entry: HitFlashEntry): boolean {
  return (
    !Number.isFinite(entry.elapsedMs) ||
    entry.elapsedMs < 0 ||
    !Number.isFinite(entry.durationMs) ||
    entry.durationMs <= 0 ||
    entry.durationMs > MAX_HIT_FLASH_DURATION_MS ||
    entry.elapsedMs >= entry.durationMs
  );
}

function isCorruptedClockMs(clockMs: number): boolean {
  return !Number.isFinite(clockMs) || clockMs < 0 || clockMs > MAX_SAFE_VISUAL_TIME_MS;
}

function isCorruptedBurstTimestamp(ts: number, clockMs: number): boolean {
  return ts !== Number.NEGATIVE_INFINITY && (!Number.isFinite(ts) || ts > clockMs);
}

const INACTIVE_FLASH_STATE: HitFlashState = {
  active: false,
  alpha: 0,
  nonFlashCueAlpha: 0,
  progress: 1,
  durationMs: 0,
  isHardHit: false,
  suppressedStrobe: false,
};

export class HitFlashController {
  private config: HitFlashConfig;
  private readonly entries = new Map<string, HitFlashEntry>();
  private readonly entryPool: HitFlashEntry[] = [];
  private readonly lastTriggerMs = new Map<string, number>();
  private readonly lastBrightFlashMs = new Map<string, number>();
  // Separate same-frame AoE bright concurrency (<= 8 distinct targets sharing lastGlobalBrightBurstMs)
  // from staggered temporal bright onset rate (>= RAPID_HIT_WINDOW_MS = 340ms => <= 2.94 Hz).
  private lastGlobalBrightBurstMs = Number.NEGATIVE_INFINITY;
  private lastOwnBrightBurstMs = Number.NEGATIVE_INFINITY;
  private externalBurstLockedAtMs = Number.NEGATIVE_INFINITY;
  private _brightBurstGeneration = 0;
  private _globalBrightBurstGeneration = 0;
  private currentBurstBrightCount = 0;
  private brightActiveCount = 0;
  private activeUpdateDt = 0;
  private clockMs = 0;
  private pendingRebaseShiftMs = 0;
  private pruneMaxValidClockMs = 0;
  private liveCountScratch = 0;

  private readonly rebaseLastTrigger = (triggerTime: number, targetId: string): void => {
    this.lastTriggerMs.set(targetId, triggerTime - this.pendingRebaseShiftMs);
  };

  private readonly rebaseLastBright = (brightTime: number, targetId: string): void => {
    this.lastBrightFlashMs.set(targetId, brightTime - this.pendingRebaseShiftMs);
  };

  private expireEntry(entry: HitFlashEntry, targetId: string): void {
    if (entry.peakScale > 0.5 && this.brightActiveCount > 0) {
      this.brightActiveCount -= 1;
    }
    this.entries.delete(targetId);
    this.releaseEntry(entry);
  }

  private readonly advanceEntry = (entry: HitFlashEntry, targetId: string): void => {
    if (isCorruptedOrExpiredEntry(entry)) {
      this.expireEntry(entry, targetId);
      return;
    }
    if (this.activeUpdateDt > 0) {
      entry.elapsedMs += this.activeUpdateDt;
      if (!Number.isFinite(entry.elapsedMs) || entry.elapsedMs >= entry.durationMs) {
        this.expireEntry(entry, targetId);
      }
    }
  };

  private readonly pruneLastTrigger = (triggerTime: number, targetId: string): void => {
    if (!Number.isFinite(triggerTime) || triggerTime > this.pruneMaxValidClockMs) {
      this.lastTriggerMs.delete(targetId);
      return;
    }
    if (this.clockMs - triggerTime >= RAPID_HIT_WINDOW_MS && !this.entries.has(targetId)) {
      this.lastTriggerMs.delete(targetId);
    }
  };

  private readonly pruneLastBright = (brightTime: number, targetId: string): void => {
    if (!Number.isFinite(brightTime) || brightTime > this.pruneMaxValidClockMs) {
      this.lastBrightFlashMs.set(targetId, this.clockMs);
      return;
    }
    if (this.clockMs - brightTime >= RAPID_HIT_WINDOW_MS && !this.entries.has(targetId)) {
      this.lastBrightFlashMs.delete(targetId);
    }
  };

  private readonly recountBrightActive = (entry: HitFlashEntry): void => {
    if (entry.peakScale > 0.5) {
      this.brightActiveCount += 1;
    }
  };

  private readonly countLiveEntry = (entry: HitFlashEntry): void => {
    if (!isCorruptedOrExpiredEntry(entry)) {
      this.liveCountScratch += 1;
    }
  };

  private readonly recycleEntry = (entry: HitFlashEntry): void => {
    this.releaseEntry(entry);
  };

  private failClosedResetClockAndBursts(): void {
    this.clockMs = 0;
    this.pruneMaxValidClockMs = 0;
    this.lastTriggerMs.clear();
    this.lastBrightFlashMs.clear();
    this.lastGlobalBrightBurstMs = 0;
    this.lastOwnBrightBurstMs = 0;
    this.externalBurstLockedAtMs = 0;
    this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
  }

  private sanitizeClockAndBursts(): boolean {
    if (isCorruptedClockMs(this.clockMs)) {
      this.failClosedResetClockAndBursts();
      if (!Number.isFinite(this.brightActiveCount) || this.brightActiveCount < 0) {
        this.brightActiveCount = 0;
        if (this.entries.size > 0) {
          this.entries.forEach(this.recountBrightActive);
        }
      }
      return true;
    }
    if (this.clockMs === 0) {
      this.clockMs = 0;
    }
    let healed = false;
    const globalCorrupted = isCorruptedBurstTimestamp(this.lastGlobalBrightBurstMs, this.clockMs);
    const ownCorrupted = isCorruptedBurstTimestamp(this.lastOwnBrightBurstMs, this.clockMs);
    const extLockCorrupted = isCorruptedBurstTimestamp(this.externalBurstLockedAtMs, this.clockMs);
    if (globalCorrupted || ownCorrupted || extLockCorrupted) {
      this.lastTriggerMs.clear();
      this.lastGlobalBrightBurstMs = this.clockMs;
      this.externalBurstLockedAtMs = this.clockMs;
      this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
      if (ownCorrupted) {
        this.lastOwnBrightBurstMs = this.clockMs;
      }
      healed = true;
    }
    if (!Number.isFinite(this.currentBurstBrightCount) || this.currentBurstBrightCount < 0) {
      this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
      healed = true;
    }
    if (!Number.isFinite(this.brightActiveCount) || this.brightActiveCount < 0) {
      this.brightActiveCount = 0;
      if (this.entries.size > 0) {
        this.entries.forEach(this.recountBrightActive);
      }
      healed = true;
    }
    return healed;
  }

  constructor(config?: Partial<HitFlashConfig>) {
    this.config = normalizeFeelConfig({ hitFlash: config }, DEFAULT_FEEL_CONFIG).hitFlash;
  }

  private releaseEntry(entry: HitFlashEntry): void {
    if (this.entryPool.length < MAX_ENTRY_POOL_SIZE) {
      this.entryPool.push(entry);
    }
  }

  setConfig(config: Partial<HitFlashConfig>): void {
    this.config = normalizeFeelConfig(
      { hitFlash: config },
      { ...DEFAULT_FEEL_CONFIG, hitFlash: this.config },
    ).hitFlash;
  }

  trigger(targetId: string, hardness: number, armorMitigated = false): number {
    this.sanitizeClockAndBursts();
    if (!targetId) {
      return 0;
    }
    const safeHardness = Number.isFinite(hardness) ? clamp01(hardness) : 0;
    const safeArmorMitigated = armorMitigated === true;
    const newDurationMs = resolveHitFlashDurationMs(safeHardness, safeArmorMitigated, this.config);
    const existing = this.entries.get(targetId);
    const existingRemainingMs =
      existing !== undefined && !isCorruptedOrExpiredEntry(existing)
        ? Math.max(0, existing.durationMs - existing.elapsedMs)
        : 0;
    const durationMs = Math.max(existingRemainingMs, newDurationMs);
    const isHardHit =
      existing && existingRemainingMs > newDurationMs
        ? existing.isHardHit
        : safeArmorMitigated || safeHardness >= 0.6;
    const prevTrigger = this.lastTriggerMs.get(targetId);
    const isSameFrame =
      existing !== undefined &&
      prevTrigger !== undefined &&
      Number.isFinite(prevTrigger) &&
      prevTrigger === this.clockMs;
    const prevBright = this.lastBrightFlashMs.get(targetId);
    const prevBrightCorrupted =
      prevBright !== undefined && (!Number.isFinite(prevBright) || prevBright > this.clockMs);
    if (prevBrightCorrupted) {
      this.lastBrightFlashMs.set(targetId, this.clockMs);
    }
    const isRapidRepeat =
      !isSameFrame &&
      prevBright !== undefined &&
      (prevBrightCorrupted || this.clockMs - prevBright < RAPID_HIT_WINDOW_MS);
    let hordeBrightSaturated = false;
    let opensNewGlobalBurst = false;
    if (!isSameFrame && !isRapidRepeat) {
      const otherBrightCount =
        existing !== undefined && existing.peakScale > 0.5
          ? this.brightActiveCount - 1
          : this.brightActiveCount;
      if (otherBrightCount >= MAX_CONCURRENT_BRIGHT_FLASHES) {
        hordeBrightSaturated = true;
      } else if (this.clockMs === this.lastGlobalBrightBurstMs) {
        if (
          this.currentBurstBrightCount >= MAX_CONCURRENT_BRIGHT_FLASHES ||
          this.externalBurstLockedAtMs === this.clockMs
        ) {
          hordeBrightSaturated = true;
        }
      } else if (
        this.clockMs > this.lastGlobalBrightBurstMs &&
        this.clockMs - this.lastGlobalBrightBurstMs < RAPID_HIT_WINDOW_MS
      ) {
        hordeBrightSaturated = true;
      } else if (
        this.lastGlobalBrightBurstMs === Number.NEGATIVE_INFINITY ||
        (Number.isFinite(this.lastGlobalBrightBurstMs) &&
          this.clockMs - this.lastGlobalBrightBurstMs >= RAPID_HIT_WINDOW_MS)
      ) {
        opensNewGlobalBurst = true;
      } else {
        hordeBrightSaturated = true;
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
      if (opensNewGlobalBurst) {
        this.lastGlobalBrightBurstMs = this.clockMs;
        this._globalBrightBurstGeneration = (this._globalBrightBurstGeneration + 1) >>> 0;
        this.currentBurstBrightCount = 1;
      } else {
        this.currentBurstBrightCount += 1;
      }
      if (this.lastOwnBrightBurstMs !== this.clockMs) {
        this.lastOwnBrightBurstMs = this.clockMs;
        this._brightBurstGeneration = (this._brightBurstGeneration + 1) >>> 0;
      }
    }
    if (existing !== undefined) {
      const wasBright = existing.peakScale > 0.5;
      const nowBright = peakScale > 0.5;
      if (wasBright !== nowBright) {
        this.brightActiveCount += nowBright ? 1 : -1;
      }
      existing.elapsedMs = 0;
      existing.durationMs = durationMs;
      existing.isHardHit = isHardHit;
      existing.peakScale = peakScale;
      existing.suppressedStrobe = suppressedStrobe;
    } else {
      const pooled = this.entryPool.pop();
      if (pooled !== undefined) {
        pooled.elapsedMs = 0;
        pooled.durationMs = durationMs;
        pooled.isHardHit = isHardHit;
        pooled.peakScale = peakScale;
        pooled.suppressedStrobe = suppressedStrobe;
        this.entries.set(targetId, pooled);
      } else {
        this.entries.set(targetId, {
          elapsedMs: 0,
          durationMs,
          isHardHit,
          peakScale,
          suppressedStrobe,
        });
      }
      if (peakScale > 0.5) {
        this.brightActiveCount += 1;
      }
    }
    return durationMs;
  }

  clearTarget(targetId: string): void {
    const existing = this.entries.get(targetId);
    if (existing !== undefined) {
      if (existing.peakScale > 0.5 && this.brightActiveCount > 0) {
        this.brightActiveCount -= 1;
      }
      this.entries.delete(targetId);
      this.releaseEntry(existing);
    }
    this.lastTriggerMs.delete(targetId);
    this.lastBrightFlashMs.delete(targetId);
  }

  update(dtMs: number): void {
    const healedCorruption = this.sanitizeClockAndBursts();
    const dt = Math.min(sanitizeCooldownDtMs(dtMs), 60_000);
    if (dt === 0) {
      if (this.entries.size > 0) {
        this.activeUpdateDt = 0;
        this.entries.forEach(this.advanceEntry);
      }
      return;
    }
    this.pruneMaxValidClockMs = this.clockMs;
    if (!healedCorruption) {
      if (
        !Number.isFinite(this.clockMs + dt) ||
        this.clockMs + dt > MAX_SAFE_VISUAL_TIME_MS
      ) {
        this.failClosedResetClockAndBursts();
      } else {
        this.clockMs += dt;
      }
    }
    this.activeUpdateDt = dt;
    if (this.entries.size > 0) {
      this.entries.forEach(this.advanceEntry);
    }
    if (this.lastTriggerMs.size > 0) {
      this.lastTriggerMs.forEach(this.pruneLastTrigger);
    }
    if (this.lastBrightFlashMs.size > 0) {
      this.lastBrightFlashMs.forEach(this.pruneLastBright);
    }
    if (this.clockMs >= 1e9) {
      const shift = this.clockMs;
      this.pendingRebaseShiftMs = shift;
      this.clockMs = 0;
      if (this.lastTriggerMs.size > 0) {
        this.lastTriggerMs.forEach(this.rebaseLastTrigger);
      }
      if (this.lastBrightFlashMs.size > 0) {
        this.lastBrightFlashMs.forEach(this.rebaseLastBright);
      }
      if (Number.isFinite(this.lastGlobalBrightBurstMs)) {
        const shifted = this.lastGlobalBrightBurstMs - shift;
        this.lastGlobalBrightBurstMs = shifted < -1e9 ? Number.NEGATIVE_INFINITY : shifted;
      }
      if (Number.isFinite(this.lastOwnBrightBurstMs)) {
        const shifted = this.lastOwnBrightBurstMs - shift;
        this.lastOwnBrightBurstMs = shifted < -1e9 ? Number.NEGATIVE_INFINITY : shifted;
      }
      if (Number.isFinite(this.externalBurstLockedAtMs)) {
        const shifted = this.externalBurstLockedAtMs - shift;
        this.externalBurstLockedAtMs = shifted < -1e9 ? Number.NEGATIVE_INFINITY : shifted;
      }
    }
  }

  getFlashState(
    targetId: string,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    out?: MutableHitFlashState,
  ): HitFlashState {
    const entry = this.entries.get(targetId);
    if (!entry || isCorruptedOrExpiredEntry(entry)) {
      if (out !== undefined) {
        out.active = false;
        out.alpha = 0;
        out.nonFlashCueAlpha = 0;
        out.progress = 1;
        out.durationMs = 0;
        out.isHardHit = false;
        out.suppressedStrobe = false;
        return out as HitFlashState;
      }
      return INACTIVE_FLASH_STATE;
    }

    const progress = clamp01(entry.elapsedMs / entry.durationMs);
    const falloff = Math.pow(1 - progress, 1.35);
    const validAcc =
      accessibility !== null && accessibility !== undefined && typeof accessibility === 'object';
    const rawIntensity = validAcc ? accessibility.flashIntensity : 0;
    const intensity =
      validAcc && rawIntensity === undefined
        ? DEFAULT_ACCESSIBILITY.flashIntensity
        : Number.isFinite(rawIntensity) && rawIntensity > 0 && rawIntensity <= 1e6
          ? clamp01(rawIntensity)
          : 0;
    const flashAllowed =
      validAcc &&
      accessibility.flashEnabled === true &&
      accessibility.reducedMotion !== true &&
      intensity > 0;
    const peakWhiteAlpha = flashAllowed
      ? this.config.maxAlpha * entry.peakScale * intensity
      : 0;
    const alpha = peakWhiteAlpha * falloff;
    const cueBase = this.config.nonFlashCueAlpha * (1 - progress);
    let nonFlashCueAlpha: number;
    if (entry.suppressedStrobe) {
      const suppressedBase = Math.min(
        this.config.nonFlashCueAlpha,
        SUPPRESSED_NON_FLASH_CUE_ALPHA_CAP,
      );
      nonFlashCueAlpha = suppressedBase * (1 - progress);
    } else if (!flashAllowed || peakWhiteAlpha <= SCENE_WHITE_DRAW_CUTOFF) {
      // Preserve full 0% baseline whenever white flash is disabled, suppressed by reducedMotion,
      // or culled (<= 0.01) so 0% -> 1% never dips and reducedMotion keeps steady hit cues.
      nonFlashCueAlpha = cueBase;
    } else {
      nonFlashCueAlpha = cueBase * clamp01(1 - intensity);
    }

    if (out !== undefined) {
      out.active = true;
      out.alpha = alpha <= 0 ? 0 : alpha;
      out.nonFlashCueAlpha = nonFlashCueAlpha <= 0 ? 0 : nonFlashCueAlpha;
      out.progress = progress;
      out.durationMs = entry.durationMs;
      out.isHardHit = entry.isHardHit;
      out.suppressedStrobe = entry.suppressedStrobe;
      return out as HitFlashState;
    }

    return {
      active: true,
      alpha: alpha <= 0 ? 0 : alpha,
      nonFlashCueAlpha: nonFlashCueAlpha <= 0 ? 0 : nonFlashCueAlpha,
      progress,
      durationMs: entry.durationMs,
      isHardHit: entry.isHardHit,
      suppressedStrobe: entry.suppressedStrobe,
    };
  }

  reset(preserveCooldown = false): void {
    const shouldPreserveCooldown = preserveCooldown === true;
    if (shouldPreserveCooldown) {
      this.sanitizeClockAndBursts();
    }
    const savedGlobalRem = shouldPreserveCooldown ? this.globalBrightCooldownRemainingMs : 0;
    const savedOwnRem = shouldPreserveCooldown ? this.ownBrightCooldownRemainingMs : 0;
    if (this.entries.size > 0) {
      this.entries.forEach(this.recycleEntry);
      this.entries.clear();
    }
    this.brightActiveCount = 0;
    this.lastTriggerMs.clear();
    this.lastBrightFlashMs.clear();
    this.lastGlobalBrightBurstMs = Number.NEGATIVE_INFINITY;
    this.lastOwnBrightBurstMs = Number.NEGATIVE_INFINITY;
    this.externalBurstLockedAtMs = Number.NEGATIVE_INFINITY;
    this._brightBurstGeneration = 0;
    this._globalBrightBurstGeneration = 0;
    this.currentBurstBrightCount = 0;
    this.clockMs = 0;
    this.pruneMaxValidClockMs = 0;
    if (savedGlobalRem > 0) {
      const burstMs = -(RAPID_HIT_WINDOW_MS - savedGlobalRem);
      this.lastGlobalBrightBurstMs = burstMs;
      this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
      // [R50-C3-2] Lock external co-burst unconditionally across preserved cooldown so same-tick
      // reset(true) after an own bright burst never exposes isBrightBurstActiveThisTick === true.
      this.externalBurstLockedAtMs = burstMs;
    }
    if (savedOwnRem > 0) {
      this.lastOwnBrightBurstMs = -(RAPID_HIT_WINDOW_MS - savedOwnRem);
    }
  }

  get brightBurstGeneration(): number {
    return this._brightBurstGeneration;
  }

  get globalBrightBurstGeneration(): number {
    return this._globalBrightBurstGeneration;
  }

  get globalBrightCooldownRemainingMs(): number {
    if (
      isCorruptedClockMs(this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastGlobalBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastOwnBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.externalBurstLockedAtMs, this.clockMs)
    ) {
      return RAPID_HIT_WINDOW_MS;
    }
    if (this.lastGlobalBrightBurstMs === Number.NEGATIVE_INFINITY) {
      return 0;
    }
    const elapsed = this.clockMs - this.lastGlobalBrightBurstMs;
    if (!Number.isFinite(elapsed)) {
      return RAPID_HIT_WINDOW_MS;
    }
    if (elapsed >= RAPID_HIT_WINDOW_MS) {
      return 0;
    }
    return elapsed <= 0 ? RAPID_HIT_WINDOW_MS : RAPID_HIT_WINDOW_MS - elapsed;
  }

  get ownBrightCooldownRemainingMs(): number {
    if (
      isCorruptedClockMs(this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastOwnBrightBurstMs, this.clockMs)
    ) {
      return RAPID_HIT_WINDOW_MS;
    }
    if (this.lastOwnBrightBurstMs === Number.NEGATIVE_INFINITY) {
      return 0;
    }
    const elapsed = this.clockMs - this.lastOwnBrightBurstMs;
    if (!Number.isFinite(elapsed)) {
      return RAPID_HIT_WINDOW_MS;
    }
    if (elapsed >= RAPID_HIT_WINDOW_MS) {
      return 0;
    }
    return elapsed <= 0 ? RAPID_HIT_WINDOW_MS : RAPID_HIT_WINDOW_MS - elapsed;
  }

  get isBrightBurstActiveThisTick(): boolean {
    if (
      isCorruptedClockMs(this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastGlobalBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastOwnBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.externalBurstLockedAtMs, this.clockMs)
    ) {
      return false;
    }
    return (
      this.clockMs === this.lastGlobalBrightBurstMs &&
      this.externalBurstLockedAtMs !== this.clockMs
    );
  }

  get isGlobalBurstLocked(): boolean {
    if (
      isCorruptedClockMs(this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastGlobalBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.lastOwnBrightBurstMs, this.clockMs) ||
      isCorruptedBurstTimestamp(this.externalBurstLockedAtMs, this.clockMs)
    ) {
      return true;
    }
    return (
      Number.isFinite(this.lastGlobalBrightBurstMs) &&
      this.externalBurstLockedAtMs === this.lastGlobalBrightBurstMs
    );
  }

  notifyExternalBrightBurst(
    cooldownMs = RAPID_HIT_WINDOW_MS,
    allowSameTickCoBurst = false,
  ): void {
    this.sanitizeClockAndBursts();
    const remaining = Number.isFinite(cooldownMs)
      ? Math.max(0, Math.min(RAPID_HIT_WINDOW_MS, cooldownMs))
      : 0;
    if (remaining <= 0) {
      return;
    }
    const allowCoBurst = allowSameTickCoBurst === true;
    const burstMs = this.clockMs - (RAPID_HIT_WINDOW_MS - remaining);
    if (burstMs > this.lastGlobalBrightBurstMs + BURST_TIME_EPS_MS) {
      this.lastGlobalBrightBurstMs = burstMs;
      this._globalBrightBurstGeneration = (this._globalBrightBurstGeneration + 1) >>> 0;
      if (allowCoBurst) {
        this.currentBurstBrightCount = 0;
      } else {
        this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
        this.externalBurstLockedAtMs = burstMs;
      }
    } else if (
      !allowCoBurst &&
      Math.abs(burstMs - this.lastGlobalBrightBurstMs) <= BURST_TIME_EPS_MS
    ) {
      this.currentBurstBrightCount = MAX_CONCURRENT_BRIGHT_FLASHES;
      this.externalBurstLockedAtMs = this.lastGlobalBrightBurstMs;
    }
  }

  get activeCount(): number {
    if (this.entries.size === 0) {
      return 0;
    }
    this.liveCountScratch = 0;
    this.entries.forEach(this.countLiveEntry);
    return this.liveCountScratch;
  }
}
