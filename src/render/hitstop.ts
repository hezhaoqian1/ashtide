import {
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeDtMs,
} from './config';
import type { HitstopConfig } from './config';

export type HitstopKind = 'normal' | 'armored' | 'crit' | 'kill' | 'boss_kill';

export interface HitstopStepResult {
  readonly frozen: boolean;
  readonly freezeRemainingMs: number;
  readonly effectiveDtMs: number;
}

function priorityFor(kind: HitstopKind): number {
  switch (kind) {
    case 'armored':
    case 'normal':
      return 1;
    case 'crit':
      return 2;
    case 'kill':
      return 3;
    case 'boss_kill':
      return 4;
  }
}

export class HitstopController {
  private config: HitstopConfig;
  private freezeRemainingMs = 0;
  private activeFreezeElapsedMs = 0;
  private activePriority = 0;
  private cooldownSinceFreezeEndMs = Number.POSITIVE_INFINITY;

  constructor(config?: Partial<HitstopConfig>) {
    this.config = normalizeFeelConfig({ hitstop: config }, DEFAULT_FEEL_CONFIG).hitstop;
  }

  setConfig(config: Partial<HitstopConfig>): void {
    this.config = normalizeFeelConfig(
      { hitstop: config },
      { ...DEFAULT_FEEL_CONFIG, hitstop: this.config },
    ).hitstop;
    const scale = clamp01(this.config.scale);
    if (!this.config.enabled || scale <= 0) {
      this.freezeRemainingMs = 0;
      this.activeFreezeElapsedMs = 0;
      this.activePriority = 0;
      return;
    }
    if (this.freezeRemainingMs > 0) {
      const maxAllowedTotalMs = this.config.maxMs * scale;
      const maxRemainingMs = Math.max(0, maxAllowedTotalMs - this.activeFreezeElapsedMs);
      if (maxRemainingMs < this.freezeRemainingMs) {
        this.freezeRemainingMs = maxRemainingMs;
        if (this.freezeRemainingMs <= 1e-9) {
          this.freezeRemainingMs = 0;
          this.activeFreezeElapsedMs = 0;
          this.activePriority = 0;
          this.cooldownSinceFreezeEndMs = 0;
        }
      }
    }
  }

  private resolveDurationMs(kind: HitstopKind): number {
    if (!this.config.enabled) {
      return 0;
    }
    const scale = clamp01(this.config.scale);
    if (scale <= 0) {
      return 0;
    }
    let rawMs: number;
    switch (kind) {
      case 'normal':
        rawMs = this.config.normalMs;
        break;
      case 'armored':
        rawMs = this.config.armoredMs;
        break;
      case 'crit':
        rawMs = this.config.critMs;
        break;
      case 'kill':
        rawMs = this.config.killMs;
        break;
      case 'boss_kill':
        rawMs = this.config.bossKillMs;
        break;
    }
    const minMs = Math.max(0, Number.isFinite(this.config.minMs) ? this.config.minMs : 0);
    const maxMs = Math.max(minMs, Number.isFinite(this.config.maxMs) ? this.config.maxMs : minMs);
    return clamp(rawMs, minMs, maxMs) * scale;
  }

  trigger(kind: HitstopKind): boolean {
    const durationMs = this.resolveDurationMs(kind);
    if (durationMs <= 0) {
      return false;
    }

    const rank = priorityFor(kind);

    if (this.freezeRemainingMs > 0) {
      // Same-frame or in-freeze higher-priority escalation: never stack additively past durationMs
      const maxRemaining = Math.max(0, durationMs - this.activeFreezeElapsedMs);
      if (rank > this.activePriority && maxRemaining > this.freezeRemainingMs) {
        this.freezeRemainingMs = maxRemaining;
        this.activePriority = rank;
        return true;
      }
      return false;
    }

    const requiredCooldownMs =
      rank >= 2 ? this.config.priorityCooldownMs : this.config.normalCooldownMs;
    if (this.cooldownSinceFreezeEndMs < requiredCooldownMs) {
      return false;
    }

    this.freezeRemainingMs = durationMs;
    this.activeFreezeElapsedMs = 0;
    this.activePriority = rank;
    this.cooldownSinceFreezeEndMs = 0;
    return true;
  }

  advance(dtMs: number): HitstopStepResult {
    const dt = sanitizeDtMs(dtMs);

    if (this.freezeRemainingMs <= 0) {
      this.cooldownSinceFreezeEndMs += dt;
      return {
        frozen: false,
        freezeRemainingMs: 0,
        effectiveDtMs: dt,
      };
    }

    if (dt === 0) {
      return {
        frozen: true,
        freezeRemainingMs: this.freezeRemainingMs,
        effectiveDtMs: 0,
      };
    }

    if (dt <= this.freezeRemainingMs) {
      this.freezeRemainingMs -= dt;
      this.activeFreezeElapsedMs += dt;
      if (this.freezeRemainingMs <= 1e-9) {
        this.freezeRemainingMs = 0;
        this.activeFreezeElapsedMs = 0;
        this.activePriority = 0;
        this.cooldownSinceFreezeEndMs = 0;
      }
      return {
        frozen: true,
        freezeRemainingMs: this.freezeRemainingMs,
        effectiveDtMs: 0,
      };
    }

    const effectiveDtMs = dt - this.freezeRemainingMs;
    this.freezeRemainingMs = 0;
    this.activeFreezeElapsedMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs = effectiveDtMs;
    return {
      frozen: false,
      freezeRemainingMs: 0,
      effectiveDtMs,
    };
  }

  get isFrozen(): boolean {
    return this.freezeRemainingMs > 0;
  }

  get remainingMs(): number {
    return this.freezeRemainingMs;
  }

  reset(): void {
    this.freezeRemainingMs = 0;
    this.activeFreezeElapsedMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs = Number.POSITIVE_INFINITY;
  }
}
