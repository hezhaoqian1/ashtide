import {
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeCooldownDtMs,
} from './config';
import type { HitstopConfig } from './config';

export type HitstopKind = 'normal' | 'armored' | 'crit' | 'kill' | 'boss_milestone' | 'boss_kill';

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
    case 'boss_milestone':
      return 3.5;
    case 'boss_kill':
      return 4;
    default:
      return 0;
  }
}

const DEFAULT_MAX_FROZEN_MS_PER_SEC = 135;
const NORMAL_PRIORITY_RESERVE_MS = 38;

export class HitstopController {
  private config: HitstopConfig;
  private freezeRemainingMs = 0;
  private activeFreezeElapsedMs = 0;
  private activeFreezeBaseMaxMs = 0;
  private activePriority = 0;
  private cooldownSinceFreezeEndMs = Number.POSITIVE_INFINITY;
  private budgetRemainingMs = DEFAULT_MAX_FROZEN_MS_PER_SEC;

  constructor(config?: Partial<HitstopConfig>) {
    const safePatch = config != null && typeof config === 'object' ? config : undefined;
    this.config = normalizeFeelConfig(
      safePatch ? { hitstop: safePatch } : undefined,
      DEFAULT_FEEL_CONFIG,
    ).hitstop;
    this.budgetRemainingMs = this.getBudgetCapacityMs();
  }

  private getBudgetRatePerSecMs(): number {
    const raw = this.config.maxFrozenMsPerSec ?? DEFAULT_MAX_FROZEN_MS_PER_SEC;
    if (raw === Number.POSITIVE_INFINITY) {
      return Number.POSITIVE_INFINITY;
    }
    const scale = clamp01(this.config.scale);
    if (!Number.isFinite(raw) || raw <= 0 || scale <= 0) {
      return 0;
    }
    return raw * scale;
  }

  private getBudgetCapacityMs(): number {
    const rate = this.getBudgetRatePerSecMs();
    if (rate === Number.POSITIVE_INFINITY) {
      return Number.POSITIVE_INFINITY;
    }
    if (rate <= 0) {
      return 0;
    }
    const scale = clamp01(this.config.scale);
    return Math.max(rate, this.config.maxMs * scale);
  }

  private refillBudget(liveDtMs: number): void {
    if (liveDtMs <= 0) {
      return;
    }
    const capacity = this.getBudgetCapacityMs();
    if (capacity === Number.POSITIVE_INFINITY) {
      this.budgetRemainingMs = Number.POSITIVE_INFINITY;
      return;
    }
    const ratePerSec = this.getBudgetRatePerSecMs();
    this.budgetRemainingMs = Math.min(capacity, this.budgetRemainingMs + (liveDtMs * ratePerSec) / 1000);
  }

  setConfig(config: Partial<HitstopConfig>): void {
    const safePatch: Partial<HitstopConfig> | undefined =
      config != null && typeof config === 'object' ? config : undefined;
    this.config = normalizeFeelConfig(
      safePatch ? { hitstop: safePatch } : undefined,
      { ...DEFAULT_FEEL_CONFIG, hitstop: this.config },
    ).hitstop;
    const capacity = this.getBudgetCapacityMs();
    this.budgetRemainingMs =
      capacity === Number.POSITIVE_INFINITY
        ? Number.POSITIVE_INFINITY
        : Math.min(this.budgetRemainingMs, capacity);
    const scale = clamp01(this.config.scale);
    if (!this.config.enabled || scale <= 0) {
      this.freezeRemainingMs = 0;
      this.activeFreezeElapsedMs = 0;
      this.activeFreezeBaseMaxMs = 0;
      this.activePriority = 0;
      return;
    }
    if (this.freezeRemainingMs > 0) {
      const bossKillMs = Number.isFinite(this.config.bossKillMs)
        ? this.config.bossKillMs
        : this.config.maxMs;
      const activeMaxMs =
        this.activePriority === 4 &&
        safePatch?.maxMs === undefined &&
        safePatch?.bossKillMs === undefined
          ? Math.max(this.config.maxMs, bossKillMs, this.activeFreezeBaseMaxMs)
          : this.activePriority === 4 && safePatch?.maxMs === undefined
            ? Math.max(this.config.maxMs, bossKillMs)
            : this.config.maxMs;
      const maxAllowedTotalMs = activeMaxMs * scale;
      const maxRemainingMs = Math.max(0, maxAllowedTotalMs - this.activeFreezeElapsedMs);
      if (maxRemainingMs < this.freezeRemainingMs) {
        this.freezeRemainingMs = maxRemainingMs;
        if (this.freezeRemainingMs <= 1e-9) {
          this.freezeRemainingMs = 0;
          this.activeFreezeElapsedMs = 0;
          this.activeFreezeBaseMaxMs = 0;
          this.activePriority = 0;
          this.cooldownSinceFreezeEndMs = 0;
        }
      }
    }
  }

  private resolveBaseDurationMs(kind: HitstopKind, durationOverrideMs?: number): number {
    if (!this.config.enabled) {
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
        rawMs =
          durationOverrideMs !== undefined && Number.isFinite(durationOverrideMs) && durationOverrideMs > 0
            ? durationOverrideMs
            : this.config.critMs;
        break;
      case 'kill':
        rawMs = this.config.killMs;
        break;
      case 'boss_milestone':
        rawMs =
          durationOverrideMs !== undefined && Number.isFinite(durationOverrideMs) && durationOverrideMs > 0
            ? durationOverrideMs
            : Math.max(this.config.critMs, this.config.killMs);
        break;
      case 'boss_kill':
        rawMs =
          durationOverrideMs !== undefined && Number.isFinite(durationOverrideMs) && durationOverrideMs > 0
            ? durationOverrideMs
            : this.config.bossKillMs;
        break;
      default:
        return 0;
    }
    const minMs = Math.max(0, Number.isFinite(this.config.minMs) ? this.config.minMs : 0);
    const maxMs = Math.max(minMs, Number.isFinite(this.config.maxMs) ? this.config.maxMs : minMs);
    const bossCapMs =
      kind === 'boss_kill'
        ? Math.max(
            maxMs,
            Number.isFinite(this.config.bossKillMs) ? this.config.bossKillMs : maxMs,
            durationOverrideMs !== undefined && Number.isFinite(durationOverrideMs)
              ? Math.min(200, Math.max(0, durationOverrideMs))
              : 0,
          )
        : maxMs;
    return clamp(rawMs, minMs, bossCapMs);
  }

  trigger(kind: HitstopKind, durationOverrideMs?: number): boolean {
    const scale = clamp01(this.config.scale);
    if (scale <= 0) {
      return false;
    }
    const rank = priorityFor(kind);
    if (rank <= 0) {
      return false;
    }
    const baseMs = this.resolveBaseDurationMs(kind, durationOverrideMs);
    const durationMs = baseMs * scale;
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return false;
    }

    if (this.freezeRemainingMs > 0) {
      // Same-frame or in-freeze higher-priority escalation (or same-priority explicit positive override):
      // never stack additively past durationMs
      const hasValidOverride =
        durationOverrideMs !== undefined &&
        Number.isFinite(durationOverrideMs) &&
        durationOverrideMs > 0;
      const maxRemaining = Math.max(0, durationMs - this.activeFreezeElapsedMs);
      if (
        (rank > this.activePriority || (rank === this.activePriority && hasValidOverride)) &&
        maxRemaining > this.freezeRemainingMs
      ) {
        const deltaMs = maxRemaining - this.freezeRemainingMs;
        if (rank < 4 && this.budgetRemainingMs < deltaMs) {
          return false;
        }
        this.freezeRemainingMs = maxRemaining;
        this.activeFreezeBaseMaxMs = baseMs;
        this.activePriority = rank;
        if (this.budgetRemainingMs !== Number.POSITIVE_INFINITY) {
          this.budgetRemainingMs = Math.max(0, this.budgetRemainingMs - deltaMs);
        }
        return true;
      }
      return false;
    }

    const requiredCooldownMs =
      rank >= 2 ? this.config.priorityCooldownMs : this.config.normalCooldownMs;
    if (rank < 4 && this.cooldownSinceFreezeEndMs < requiredCooldownMs) {
      return false;
    }

    if (this.budgetRemainingMs !== Number.POSITIVE_INFINITY && rank < 4) {
      const capacity = this.getBudgetCapacityMs();
      const reserveMs =
        rank === 1
          ? Math.min(NORMAL_PRIORITY_RESERVE_MS * scale, Math.max(0, capacity - durationMs))
          : 0;
      if (this.budgetRemainingMs < durationMs + reserveMs) {
        return false;
      }
    }

    this.freezeRemainingMs = durationMs;
    this.activeFreezeElapsedMs = 0;
    this.activeFreezeBaseMaxMs = baseMs;
    this.activePriority = rank;
    this.cooldownSinceFreezeEndMs = 0;
    if (this.budgetRemainingMs !== Number.POSITIVE_INFINITY) {
      this.budgetRemainingMs = Math.max(0, this.budgetRemainingMs - durationMs);
    }
    return true;
  }

  advance(dtMs: number): HitstopStepResult {
    return this.advanceInto(dtMs, {
      frozen: false,
      freezeRemainingMs: 0,
      effectiveDtMs: 0,
    });
  }

  /**
   * Zero-GC variant of `advance(dtMs)` that writes step outputs into a caller-owned scratch record.
   */
  advanceInto(
    dtMs: number,
    out: { frozen: boolean; freezeRemainingMs: number; effectiveDtMs: number },
  ): HitstopStepResult {
    const dt = sanitizeCooldownDtMs(dtMs);

    if (this.freezeRemainingMs <= 0) {
      this.cooldownSinceFreezeEndMs += dt;
      this.refillBudget(dt);
      out.frozen = false;
      out.freezeRemainingMs = 0;
      out.effectiveDtMs = dt;
      return out;
    }

    if (dt === 0) {
      out.frozen = true;
      out.freezeRemainingMs = this.freezeRemainingMs;
      out.effectiveDtMs = 0;
      return out;
    }

    if (dt <= this.freezeRemainingMs) {
      this.freezeRemainingMs -= dt;
      this.activeFreezeElapsedMs += dt;
      if (this.freezeRemainingMs <= 1e-9) {
        this.freezeRemainingMs = 0;
        this.activeFreezeElapsedMs = 0;
        this.activeFreezeBaseMaxMs = 0;
        this.activePriority = 0;
        this.cooldownSinceFreezeEndMs = 0;
      }
      out.frozen = true;
      out.freezeRemainingMs = this.freezeRemainingMs;
      out.effectiveDtMs = 0;
      return out;
    }

    const effectiveDtMs = dt - this.freezeRemainingMs;
    this.freezeRemainingMs = 0;
    this.activeFreezeElapsedMs = 0;
    this.activeFreezeBaseMaxMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs = effectiveDtMs;
    this.refillBudget(effectiveDtMs);
    out.frozen = false;
    out.freezeRemainingMs = 0;
    out.effectiveDtMs = effectiveDtMs;
    return out;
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
    this.activeFreezeBaseMaxMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs = Number.POSITIVE_INFINITY;
    this.budgetRemainingMs = this.getBudgetCapacityMs();
  }
}
