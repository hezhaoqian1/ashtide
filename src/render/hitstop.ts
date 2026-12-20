import {
  DEFAULT_FEEL_CONFIG,
  clamp,
  normalizeFeelConfig,
  resolveSafeIntensity01,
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
const BOSS_KILL_OVERRIDE_MAX_MS = 200;
const MAX_HITSTOP_DURATION_MS = 1000;
const MAX_HITSTOP_FROZEN_MS_PER_SEC = 10_000;
const MAX_COOLDOWN_SINCE_FREEZE_END_MS = 60_000;
const HEAL_COOLDOWN = 1;
const HEAL_BUDGET = 2;

export class HitstopController {
  private config: HitstopConfig;
  private freezeRemainingMs = 0;
  private activeFreezeElapsedMs = 0;
  private activeFreezeBaseMaxMs = 0;
  private activePriority = 0;
  private cooldownSinceFreezeEndMs = MAX_COOLDOWN_SINCE_FREEZE_END_MS;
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
    const scale = resolveSafeIntensity01(true, this.config.scale);
    if (!Number.isFinite(raw) || raw <= 0 || scale <= 0) {
      return 0;
    }
    return Math.min(raw, MAX_HITSTOP_FROZEN_MS_PER_SEC) * scale;
  }

  private getBudgetCapacityMs(): number {
    const rate = this.getBudgetRatePerSecMs();
    if (rate === Number.POSITIVE_INFINITY) {
      return Number.POSITIVE_INFINITY;
    }
    if (rate <= 0) {
      return 0;
    }
    const scale = resolveSafeIntensity01(true, this.config.scale);
    const maxMs =
      Number.isFinite(this.config.maxMs) && this.config.maxMs > 0
        ? Math.min(this.config.maxMs, MAX_HITSTOP_DURATION_MS)
        : 0;
    return Math.max(rate, maxMs * scale);
  }

  private getMaxFreezeMs(): number {
    const scale = resolveSafeIntensity01(this.config.enabled, this.config.scale);
    if (scale <= 0) {
      return 0;
    }
    const minMs = Number.isFinite(this.config.minMs)
      ? clamp(this.config.minMs, 0, MAX_HITSTOP_DURATION_MS)
      : 0;
    const maxMs = Math.max(
      minMs,
      Number.isFinite(this.config.maxMs)
        ? clamp(this.config.maxMs, 0, MAX_HITSTOP_DURATION_MS)
        : minMs,
    );
    if (this.activePriority === 4) {
      const bossKillMs = Number.isFinite(this.config.bossKillMs)
        ? clamp(this.config.bossKillMs, 0, MAX_HITSTOP_DURATION_MS)
        : maxMs;
      const bossOverrideCeil = Math.max(maxMs, bossKillMs, BOSS_KILL_OVERRIDE_MAX_MS);
      const validBaseMax =
        Number.isFinite(this.activeFreezeBaseMaxMs) && this.activeFreezeBaseMaxMs > 0
          ? Math.min(bossOverrideCeil, this.activeFreezeBaseMaxMs)
          : 0;
      return Math.max(maxMs, bossKillMs, validBaseMax) * scale;
    }
    return maxMs * scale;
  }

  private readSafeFreezeRemainingMs(): number {
    const maxFreezeMs = this.getMaxFreezeMs();
    if (
      maxFreezeMs <= 0 ||
      !Number.isFinite(this.freezeRemainingMs) ||
      this.freezeRemainingMs <= 0
    ) {
      return 0;
    }
    return this.freezeRemainingMs > maxFreezeMs ? maxFreezeMs : this.freezeRemainingMs;
  }

  private sanitizeState(): number {
    let healMask = 0;

    const maxFreezeMs = this.getMaxFreezeMs();
    if (
      maxFreezeMs <= 0 ||
      !Number.isFinite(this.freezeRemainingMs) ||
      this.freezeRemainingMs <= 0
    ) {
      this.freezeRemainingMs = 0;
      this.activeFreezeElapsedMs = 0;
      this.activeFreezeBaseMaxMs = 0;
      this.activePriority = 0;
    } else {
      if (this.freezeRemainingMs > maxFreezeMs) {
        this.freezeRemainingMs = maxFreezeMs;
      }
      if (
        this.activePriority !== 1 &&
        this.activePriority !== 2 &&
        this.activePriority !== 3 &&
        this.activePriority !== 3.5 &&
        this.activePriority !== 4
      ) {
        this.activePriority = 3.5;
      }
      const minMs = Number.isFinite(this.config.minMs)
        ? clamp(this.config.minMs, 0, MAX_HITSTOP_DURATION_MS)
        : 0;
      const maxMs = Math.max(
        minMs,
        Number.isFinite(this.config.maxMs)
          ? clamp(this.config.maxMs, 0, MAX_HITSTOP_DURATION_MS)
          : minMs,
      );
      const bossKillMs = Number.isFinite(this.config.bossKillMs)
        ? clamp(this.config.bossKillMs, 0, MAX_HITSTOP_DURATION_MS)
        : maxMs;
      const baseCapMs =
        this.activePriority === 4 ? Math.max(maxMs, bossKillMs, BOSS_KILL_OVERRIDE_MAX_MS) : maxMs;
      if (!Number.isFinite(this.activeFreezeBaseMaxMs) || this.activeFreezeBaseMaxMs <= 0) {
        this.activeFreezeBaseMaxMs = 0;
      } else if (this.activeFreezeBaseMaxMs > baseCapMs) {
        this.activeFreezeBaseMaxMs = baseCapMs;
      }
      if (!Number.isFinite(this.activeFreezeElapsedMs) || this.activeFreezeElapsedMs < 0) {
        this.activeFreezeElapsedMs = maxFreezeMs;
      } else if (this.activeFreezeElapsedMs > maxFreezeMs) {
        this.activeFreezeElapsedMs = maxFreezeMs;
      } else if (this.activeFreezeElapsedMs === 0) {
        this.activeFreezeElapsedMs = 0;
      }
    }

    if (!Number.isFinite(this.cooldownSinceFreezeEndMs) || this.cooldownSinceFreezeEndMs < 0) {
      this.cooldownSinceFreezeEndMs = 0;
      healMask |= HEAL_COOLDOWN;
    } else if (this.cooldownSinceFreezeEndMs > MAX_COOLDOWN_SINCE_FREEZE_END_MS) {
      this.cooldownSinceFreezeEndMs = MAX_COOLDOWN_SINCE_FREEZE_END_MS;
    } else if (this.cooldownSinceFreezeEndMs === 0) {
      this.cooldownSinceFreezeEndMs = 0;
    }

    const capacity = this.getBudgetCapacityMs();
    if (capacity === Number.POSITIVE_INFINITY) {
      if (this.budgetRemainingMs !== Number.POSITIVE_INFINITY) {
        if (!Number.isFinite(this.budgetRemainingMs) || this.budgetRemainingMs < 0) {
          this.budgetRemainingMs = 0;
          healMask |= HEAL_BUDGET;
        } else if (this.budgetRemainingMs === 0) {
          this.budgetRemainingMs = 0;
        }
      }
    } else if (!Number.isFinite(this.budgetRemainingMs) || this.budgetRemainingMs < 0) {
      this.budgetRemainingMs = 0;
      healMask |= HEAL_BUDGET;
    } else if (this.budgetRemainingMs > capacity) {
      this.budgetRemainingMs = capacity;
    } else if (this.budgetRemainingMs === 0) {
      this.budgetRemainingMs = 0;
    }

    return healMask;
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
    const next = this.budgetRemainingMs + (liveDtMs * ratePerSec) / 1000;
    this.budgetRemainingMs = Number.isFinite(next) ? Math.min(capacity, Math.max(0, next)) : 0;
  }

  setConfig(config: Partial<HitstopConfig>): void {
    const healMask = this.sanitizeState();
    const prevCapacity = this.getBudgetCapacityMs();
    const safePatch: Partial<HitstopConfig> | undefined =
      config != null && typeof config === 'object' ? config : undefined;
    this.config = normalizeFeelConfig(
      safePatch ? { hitstop: safePatch } : undefined,
      { ...DEFAULT_FEEL_CONFIG, hitstop: this.config },
    ).hitstop;
    const capacity = this.getBudgetCapacityMs();
    if (capacity === Number.POSITIVE_INFINITY) {
      if ((healMask & HEAL_BUDGET) === 0) {
        this.budgetRemainingMs = Number.POSITIVE_INFINITY;
      }
    } else if (
      prevCapacity === Number.POSITIVE_INFINITY &&
      this.budgetRemainingMs === Number.POSITIVE_INFINITY
    ) {
      this.budgetRemainingMs = capacity;
    } else {
      this.budgetRemainingMs = Math.min(this.budgetRemainingMs, capacity);
    }
    const scale = resolveSafeIntensity01(this.config.enabled, this.config.scale);
    if (scale <= 0) {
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
      if (this.activeFreezeBaseMaxMs > activeMaxMs) {
        this.activeFreezeBaseMaxMs = activeMaxMs;
      }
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
              ? Math.min(BOSS_KILL_OVERRIDE_MAX_MS, Math.max(0, durationOverrideMs))
              : 0,
          )
        : maxMs;
    return clamp(rawMs, minMs, bossCapMs);
  }

  trigger(kind: HitstopKind, durationOverrideMs?: number): boolean {
    this.sanitizeState();
    const scale = resolveSafeIntensity01(this.config.enabled, this.config.scale);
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

    const rawRequiredCooldownMs =
      rank >= 2 ? this.config.priorityCooldownMs : this.config.normalCooldownMs;
    const requiredCooldownMs = Number.isFinite(rawRequiredCooldownMs)
      ? clamp(rawRequiredCooldownMs, 0, MAX_COOLDOWN_SINCE_FREEZE_END_MS)
      : MAX_COOLDOWN_SINCE_FREEZE_END_MS;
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
    const healMask = this.sanitizeState();
    const dt = sanitizeCooldownDtMs(dtMs);

    if (this.freezeRemainingMs <= 0) {
      if ((healMask & HEAL_COOLDOWN) === 0 && dt > 0) {
        this.cooldownSinceFreezeEndMs = Math.min(
          MAX_COOLDOWN_SINCE_FREEZE_END_MS,
          this.cooldownSinceFreezeEndMs + dt,
        );
      }
      if ((healMask & HEAL_BUDGET) === 0) {
        this.refillBudget(dt);
      }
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
      const maxFreezeMs = this.getMaxFreezeMs();
      this.freezeRemainingMs -= dt;
      this.activeFreezeElapsedMs = Math.min(maxFreezeMs, this.activeFreezeElapsedMs + dt);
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

    const effectiveDtMs = Math.max(0, dt - this.freezeRemainingMs);
    this.freezeRemainingMs = 0;
    this.activeFreezeElapsedMs = 0;
    this.activeFreezeBaseMaxMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs =
      (healMask & HEAL_COOLDOWN) === 0
        ? Math.min(MAX_COOLDOWN_SINCE_FREEZE_END_MS, effectiveDtMs)
        : 0;
    if ((healMask & HEAL_BUDGET) === 0) {
      this.refillBudget(effectiveDtMs);
    }
    out.frozen = false;
    out.freezeRemainingMs = 0;
    out.effectiveDtMs = effectiveDtMs;
    return out;
  }

  get isFrozen(): boolean {
    return this.readSafeFreezeRemainingMs() > 0;
  }

  get remainingMs(): number {
    return this.readSafeFreezeRemainingMs();
  }

  reset(): void {
    this.freezeRemainingMs = 0;
    this.activeFreezeElapsedMs = 0;
    this.activeFreezeBaseMaxMs = 0;
    this.activePriority = 0;
    this.cooldownSinceFreezeEndMs = MAX_COOLDOWN_SINCE_FREEZE_END_MS;
    this.budgetRemainingMs = this.getBudgetCapacityMs();
  }
}
