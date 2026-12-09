/**
 * Pure zero-GC VFX particle budget, multi-hit spark taper, priority slot eviction,
 * and congestion spark-slimming helpers aligned with `docs/ART.md` §5.2 (`80` hard cap).
 *
 * Zero Phaser / DOM dependencies; deterministic and allocation-free on hot paths.
 */

export const COMBAT_PARTICLE_SOFT_CAP = 48;
export const COMBAT_PARTICLE_HARD_CAP = 80;
export const MAX_HIT_SPARKS_PER_TICK = 16;
export const MAX_HIT_SPARK_BURSTS_PER_TICK = 4;
export const CONGESTED_SPARK_START_COUNT = 28;
export const CONGESTED_SPARK_FULL_COUNT = 64;

export type CombatParticlePriority = 1 | 2 | 3;

export interface ParticleSlotLike {
  readonly active: boolean;
  readonly kind: 'spark' | 'shard' | 'steam';
  readonly priority?: CombatParticlePriority;
  readonly elapsedMs: number;
  readonly lifeMs: number;
}

export interface CongestedSparkStyle {
  lengthScale: number;
  widthPx: number;
}

const NORMAL_CONGESTED_SHARD_TARGET = 4;
const HIGH_CONGESTED_SHARD_TARGET = 6;
const CONGESTED_SPARK_MIN_LENGTH_SCALE = 0.62;
const CONGESTED_SPARK_BASE_WIDTH_PX = 2;
const CONGESTED_SPARK_MIN_WIDTH_PX = 1.5;

function sanitizeActiveCount(value: number): number {
  if (Number.isNaN(value)) {
    return COMBAT_PARTICLE_HARD_CAP;
  }
  return value < 0 ? 0 : value;
}

function resolveSlotProgress(slot: ParticleSlotLike): number {
  if (Number.isNaN(slot.elapsedMs) || slot.elapsedMs === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  if (slot.lifeMs === Number.POSITIVE_INFINITY) {
    return 0;
  }
  if (!Number.isFinite(slot.lifeMs) || slot.lifeMs <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  const elapsed = Number.isFinite(slot.elapsedMs) ? Math.max(0, slot.elapsedMs) : 0;
  return elapsed / slot.lifeMs;
}

/**
 * Resolves how many hit sparks a single `hit` event may emit in the current sim tick.
 * - Preserves full single-hit punch when sparse (`burstIndexInTick <= 0 && active < 48`).
 * - Applies same-tick multi-hit decay and soft->hard congestion taper (`48..80`).
 * - At/above `COMBAT_PARTICLE_HARD_CAP`: drops regular hits (`0`) and caps high-priority hits to `<= 2`.
 */
export function resolveMultiHitSparkCount(
  baseCount: number,
  burstIndexInTick: number,
  activeCombatParticles: number,
  remainingTickSparkBudget: number,
  isHighPriority: boolean,
): number {
  if (
    !Number.isFinite(baseCount) ||
    baseCount <= 0 ||
    Number.isNaN(remainingTickSparkBudget) ||
    remainingTickSparkBudget <= 0
  ) {
    return 0;
  }
  const base = Math.floor(baseCount);
  const budget = Number.isFinite(remainingTickSparkBudget)
    ? Math.floor(remainingTickSparkBudget)
    : base;
  if (base <= 0 || budget <= 0) {
    return 0;
  }

  const active = sanitizeActiveCount(activeCombatParticles);
  const burstIdx = Number.isFinite(burstIndexInTick)
    ? Math.floor(burstIndexInTick)
    : Number.isNaN(burstIndexInTick) || burstIndexInTick === Number.POSITIVE_INFINITY
      ? MAX_HIT_SPARK_BURSTS_PER_TICK
      : 0;

  if (burstIdx <= 0 && active < COMBAT_PARTICLE_SOFT_CAP) {
    return Math.min(base, budget);
  }

  const burstFactor =
    burstIdx <= 0
      ? 1
      : burstIdx === 1
        ? 0.55
        : burstIdx === 2
          ? 0.35
          : burstIdx === 3
            ? 0.25
            : isHighPriority
              ? 0.2
              : 0;
  if (burstFactor <= 0) {
    return 0;
  }

  if (active >= COMBAT_PARTICLE_HARD_CAP) {
    if (!isHighPriority) {
      return 0;
    }
    const hardScaled = Math.max(1, Math.round(base * burstFactor * 0.25));
    return Math.min(2, base, budget, hardScaled);
  }

  const congestionFactor =
    active <= COMBAT_PARTICLE_SOFT_CAP
      ? 1
      : 1 -
        ((active - COMBAT_PARTICLE_SOFT_CAP) /
          (COMBAT_PARTICLE_HARD_CAP - COMBAT_PARTICLE_SOFT_CAP)) *
          0.75;
  const scaled = Math.max(1, Math.round(base * burstFactor * congestionFactor));
  return Math.min(budget, base, scaled);
}

/**
 * Resolves kill-shatter / ash-collapse shard count under congestion.
 * Preserves full `Math.floor(baseCount)` when `activeCombatParticles < 48`, then
 * linearly converges toward `4` (normal) or `6` (crit/boss) by `activeCombatParticles >= 80`.
 */
export function resolveKillShardCount(
  baseCount: number,
  activeCombatParticles: number,
  isBossOrCrit: boolean,
): number {
  if (!Number.isFinite(baseCount) || baseCount <= 0) {
    return 0;
  }
  const base = Math.floor(baseCount);
  if (base <= 0) {
    return 0;
  }
  const active = sanitizeActiveCount(activeCombatParticles);
  if (active < COMBAT_PARTICLE_SOFT_CAP) {
    return base;
  }
  const rawTarget = isBossOrCrit ? HIGH_CONGESTED_SHARD_TARGET : NORMAL_CONGESTED_SHARD_TARGET;
  const minTarget = Math.min(base, rawTarget);
  const t = Math.min(
    1,
    (active - COMBAT_PARTICLE_SOFT_CAP) /
      (COMBAT_PARTICLE_HARD_CAP - COMBAT_PARTICLE_SOFT_CAP),
  );
  const scaled = Math.round(base + (minTarget - base) * t);
  return Math.max(minTarget, Math.min(base, scaled));
}

/**
 * Selects a pooled particle slot index enforcing the `combatHardCap` (default `80`) for
 * ALL non-steam combat particles (`priority 1 | 2 | 3`) while exempting `steam` puffs.
 *
 * - `isSteam === true`: bypasses `combatHardCap` and takes an idle slot first; if physically
 *   full, evicts the oldest lowest-priority slot with `slotPriority <= incomingPriority`
 *   (or returns `-1` if all slots have strictly higher priority).
 * - `isSteam === false`: strictly obeys `activeCombatParticles <= combatHardCap`:
 *   - Below `combatHardCap`: acquires an idle slot; if physically full (e.g., filled with
 *     steam/higher-priority slots), evicts the oldest lowest-priority active non-steam slot
 *     with `slotPriority <= incomingPriority`.
 *   - At/above `combatHardCap`: never activates an idle slot; recycles the oldest lowest-priority
 *     active non-steam slot with `slotPriority <= incomingPriority` (so priority-3 Boss/barrier
 *     cues evict priority-1/2 clutter first and stay strictly `<= 80`).
 *
 * Returns `-1` when the pool is empty or when no eligible eviction candidate has
 * `slotPriority <= incomingPriority`.
 */
export function selectCombatParticleSlot(
  slots: readonly ParticleSlotLike[],
  cursor: number,
  incomingPriority: CombatParticlePriority,
  isSteam: boolean,
  activeCombatParticles: number,
  combatHardCap = COMBAT_PARTICLE_HARD_CAP,
): number {
  const len = slots.length;
  if (len === 0) {
    return -1;
  }
  if (!Number.isFinite(incomingPriority) || incomingPriority < 1) {
    return -1;
  }
  const start = Number.isFinite(cursor) ? ((Math.trunc(cursor) % len) + len) % len : 0;

  // Steam puffs are excluded from activeCombatParticles and bypass combatHardCap into idle slots.
  if (isSteam) {
    for (let step = 0; step < len; step += 1) {
      const idx = (start + step) % len;
      const slot = slots[idx];
      if (slot !== undefined && !slot.active) {
        return idx;
      }
    }
    let victimIdx = -1;
    let lowestPriority = 4;
    let highestProgress = Number.NEGATIVE_INFINITY;
    for (let step = 0; step < len; step += 1) {
      const idx = (start + step) % len;
      const slot = slots[idx];
      if (slot === undefined || !slot.active) {
        continue;
      }
      const rawPriority = slot.priority ?? (slot.kind === 'steam' ? 3 : 1);
      const slotPriority = Number.isFinite(rawPriority) ? rawPriority : 1;
      if (!(slotPriority <= incomingPriority)) {
        continue;
      }
      const progress = resolveSlotProgress(slot);
      if (
        victimIdx === -1 ||
        slotPriority < lowestPriority ||
        (slotPriority === lowestPriority && progress > highestProgress)
      ) {
        victimIdx = idx;
        lowestPriority = slotPriority;
        highestProgress = progress;
      }
    }
    return victimIdx;
  }

  const hardCap = Number.isFinite(combatHardCap)
    ? Math.max(0, Math.floor(combatHardCap))
    : combatHardCap === Number.NEGATIVE_INFINITY
      ? 0
      : combatHardCap === Number.POSITIVE_INFINITY
        ? len
        : COMBAT_PARTICLE_HARD_CAP;
  if (hardCap <= 0) {
    return -1;
  }
  const activeCombat = Number.isNaN(activeCombatParticles)
    ? hardCap
    : Number.isFinite(activeCombatParticles)
      ? Math.max(0, Math.floor(activeCombatParticles))
      : activeCombatParticles === Number.POSITIVE_INFINITY
        ? hardCap
        : 0;

  if (activeCombat < hardCap) {
    // Probes cursor + first 8 slots naturally, continuing full-pool scan on the same zero-GC pass.
    for (let step = 0; step < len; step += 1) {
      const idx = (start + step) % len;
      const slot = slots[idx];
      if (slot !== undefined && !slot.active) {
        return idx;
      }
    }
  }

  // Either at/above combatHardCap or physically full: never activate an idle slot and never evict steam;
  // recycle the oldest lowest-priority active non-steam slot with slotPriority <= incomingPriority.
  let victimIdx = -1;
  let lowestPriority = 4;
  let highestProgress = Number.NEGATIVE_INFINITY;
  for (let step = 0; step < len; step += 1) {
    const idx = (start + step) % len;
    const slot = slots[idx];
    if (slot === undefined || !slot.active || slot.kind === 'steam') {
      continue;
    }
    const rawPriority = slot.priority ?? 1;
    const slotPriority = Number.isFinite(rawPriority) ? rawPriority : 1;
    if (!(slotPriority <= incomingPriority)) {
      continue;
    }
    const progress = resolveSlotProgress(slot);
    if (
      victimIdx === -1 ||
      slotPriority < lowestPriority ||
      (slotPriority === lowestPriority && progress > highestProgress)
    ) {
      victimIdx = idx;
      lowestPriority = slotPriority;
      highestProgress = progress;
    }
  }
  return victimIdx;
}

/**
 * Computes zero-GC spark length/width slimming when many sparks are active simultaneously.
 * Strictly preserves spark color and alpha so WCAG 1.4.11 contrast and Flash monotonicity remain unchanged.
 */
export function fillCongestedSparkStyle(
  activeSparkCount: number,
  out: CongestedSparkStyle,
): CongestedSparkStyle {
  if (!Number.isFinite(activeSparkCount)) {
    if (activeSparkCount === Number.POSITIVE_INFINITY) {
      out.lengthScale = CONGESTED_SPARK_MIN_LENGTH_SCALE;
      out.widthPx = CONGESTED_SPARK_MIN_WIDTH_PX;
      return out;
    }
    out.lengthScale = 1;
    out.widthPx = CONGESTED_SPARK_BASE_WIDTH_PX;
    return out;
  }
  if (activeSparkCount <= CONGESTED_SPARK_START_COUNT) {
    out.lengthScale = 1;
    out.widthPx = CONGESTED_SPARK_BASE_WIDTH_PX;
    return out;
  }
  if (activeSparkCount >= CONGESTED_SPARK_FULL_COUNT) {
    out.lengthScale = CONGESTED_SPARK_MIN_LENGTH_SCALE;
    out.widthPx = CONGESTED_SPARK_MIN_WIDTH_PX;
    return out;
  }
  const t =
    (activeSparkCount - CONGESTED_SPARK_START_COUNT) /
    (CONGESTED_SPARK_FULL_COUNT - CONGESTED_SPARK_START_COUNT);
  out.lengthScale = 1 + (CONGESTED_SPARK_MIN_LENGTH_SCALE - 1) * t;
  out.widthPx =
    CONGESTED_SPARK_BASE_WIDTH_PX +
    (CONGESTED_SPARK_MIN_WIDTH_PX - CONGESTED_SPARK_BASE_WIDTH_PX) * t;
  return out;
}
