import { describe, expect, it } from 'vitest';
import {
  COMBAT_PARTICLE_HARD_CAP,
  COMBAT_PARTICLE_SOFT_CAP,
  CONGESTED_SPARK_FULL_COUNT,
  CONGESTED_SPARK_START_COUNT,
  MAX_HIT_SPARKS_PER_TICK,
  MAX_HIT_SPARK_BURSTS_PER_TICK,
  fillCongestedSparkStyle,
  resolveKillShardCount,
  resolveMultiHitSparkCount,
  selectCombatParticleSlot,
  type CombatParticlePriority,
  type CongestedSparkStyle,
  type ParticleSlotLike,
} from '../src/render/index.ts';

describe('vfxBudget pure logic (ART.md §5.2 80 hard cap & congestion taper)', () => {
  it('exports exact budget constants aligned with ART.md §5.2', () => {
    expect(COMBAT_PARTICLE_SOFT_CAP).toBe(48);
    expect(COMBAT_PARTICLE_HARD_CAP).toBe(80);
    expect(MAX_HIT_SPARKS_PER_TICK).toBe(16);
    expect(MAX_HIT_SPARK_BURSTS_PER_TICK).toBe(4);
    expect(CONGESTED_SPARK_START_COUNT).toBe(28);
    expect(CONGESTED_SPARK_FULL_COUNT).toBe(64);
  });

  it('resolveMultiHitSparkCount preserves sparse single hits, tapers same-tick multi-hits, and enforces hard-cap rules', () => {
    // Non-finite / non-positive guards
    expect(resolveMultiHitSparkCount(0, 0, 0, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(-5, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(Number.NaN, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(Number.POSITIVE_INFINITY, 0, 0, 16, true)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, 0, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NaN, true)).toBe(0);

    // Sparse single hit: preserves full single-hit spark count up to remaining budget
    expect(resolveMultiHitSparkCount(6, 0, 0, 16, false)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 0, 47, 16, true)).toBe(10);
    expect(resolveMultiHitSparkCount(16, 0, 12, 16, true)).toBe(16);
    expect(resolveMultiHitSparkCount(16, 0, 12, 10, true)).toBe(10);

    // Same-tick multi-target decay (normal hits drop to 0 at burstIndex >= 4)
    expect(resolveMultiHitSparkCount(6, 1, 10, 16, false)).toBe(3);
    expect(resolveMultiHitSparkCount(6, 2, 10, 16, false)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 3, 10, 16, false)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 4, 10, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 9, 10, 16, false)).toBe(0);

    // High-priority burstIndex >= 4 uses 0.2x factor
    expect(resolveMultiHitSparkCount(10, 4, 10, 16, true)).toBe(2);

    // Soft -> hard congestion linear taper (monotonically non-increasing)
    const soft = resolveMultiHitSparkCount(10, 0, 48, 16, false);
    const mid = resolveMultiHitSparkCount(10, 0, 64, 16, false);
    const nearHard = resolveMultiHitSparkCount(10, 0, 79, 16, false);
    expect(soft).toBe(10);
    expect(mid).toBeLessThan(soft);
    expect(nearHard).toBeLessThanOrEqual(mid);
    expect(nearHard).toBeGreaterThanOrEqual(1);

    // At/above hard cap (80): normal returns 0, high-priority returns <= min(2, budget, base)
    expect(resolveMultiHitSparkCount(6, 0, 80, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, 95, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, 80, 16, true)).toBe(2);
    expect(resolveMultiHitSparkCount(10, 0, 80, 1, true)).toBe(1);
    expect(resolveMultiHitSparkCount(1, 0, 80, 16, true)).toBe(1);
  });

  it('resolveKillShardCount preserves sparse kills and smoothly tapers to 4 (normal) / 6 (crit/boss) at hard cap', () => {
    expect(resolveKillShardCount(0, 0, false)).toBe(0);
    expect(resolveKillShardCount(-3, 0, true)).toBe(0);
    expect(resolveKillShardCount(Number.NaN, 20, true)).toBe(0);

    // Sparse (< 48): exact floor(baseCount)
    expect(resolveKillShardCount(13, 0, false)).toBe(13);
    expect(resolveKillShardCount(13, 47, false)).toBe(13);
    expect(resolveKillShardCount(18, 47, true)).toBe(18);

    // Congested (48..80+): linear convergence to 4 / 6
    const midNormal = resolveKillShardCount(13, 64, false);
    expect(midNormal).toBeGreaterThan(4);
    expect(midNormal).toBeLessThan(13);
    expect(resolveKillShardCount(13, 80, false)).toBe(4);
    expect(resolveKillShardCount(13, 120, false)).toBe(4);

    const midCrit = resolveKillShardCount(18, 64, true);
    expect(midCrit).toBeGreaterThan(6);
    expect(midCrit).toBeLessThan(18);
    expect(resolveKillShardCount(18, 80, true)).toBe(6);

    // Never inflates a small requested count above baseCount
    expect(resolveKillShardCount(3, 80, false)).toBe(3);
    expect(resolveKillShardCount(4, 80, true)).toBe(4);
  });

  it('selectCombatParticleSlot enforces 80 hard cap, priority eviction, and steam/priority-3 exemption', () => {
    expect(selectCombatParticleSlot([], 0, 1, false, 0)).toBe(-1);

    // 1. Pool of 100 slots with 80 active priority-1 combat particles and 20 idle slots
    const slots: Array<{
      active: boolean;
      kind: 'spark' | 'shard' | 'steam';
      priority: CombatParticlePriority;
      elapsedMs: number;
      lifeMs: number;
    }> = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: 1,
      elapsedMs: i < 80 ? i * 2 : 0,
      lifeMs: 200,
    }));

    // At hard cap (80): normal/high combat particle MUST NOT take an idle slot (80..99)
    // Must recycle oldest active slot (index 79 has highest progress 158/200)
    const recycledP1 = selectCombatParticleSlot(slots, 80, 1, false, 80, 80);
    expect(recycledP1).toBe(79);

    // Priority-2 evicts lowest-priority (1) oldest slot even if a priority-2 slot is older
    slots[10]!.priority = 2;
    slots[10]!.elapsedMs = 199;
    const recycledP2 = selectCombatParticleSlot(slots, 0, 2, false, 80, 80);
    expect(recycledP2).toBe(79);

    // Steam bypasses combatHardCap and acquires the idle slot at cursor (80);
    // Non-steam priority-3 enforces the 80 combat hard cap by evicting the oldest lowest-priority combat slot (79)
    expect(selectCombatParticleSlot(slots, 80, 3, true, 80, 80)).toBe(80);
    expect(selectCombatParticleSlot(slots, 80, 3, false, 80, 80)).toBe(79);

    // At 80 active priority-3 combat slots + 20 idle slots: non-steam priority-3 evicts oldest priority-3 (index 79), never exceeding 80
    const allP3Combat: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: 3,
      elapsedMs: i < 80 ? i * 2 : 0,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(allP3Combat, 80, 3, false, 80, 80)).toBe(79);

    // When all 80 active combat slots are strictly higher priority (priority 2 or 3), priority 1 returns -1
    const highOnly: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 80,
      kind: 'spark',
      priority: i < 40 ? 2 : 3,
      elapsedMs: 100,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(highOnly, 0, 1, false, 80, 80)).toBe(-1);
    // Priority 2 can recycle priority 2 (0..39) but never priority 3 (40..79)
    const p2Idx = selectCombatParticleSlot(highOnly, 50, 2, false, 80, 80);
    expect(p2Idx).toBeGreaterThanOrEqual(0);
    expect(p2Idx).toBeLessThan(40);
    // Priority 3 evicts priority 2 (0..39) before touching priority 3 (40..79)
    const p3OverP2Idx = selectCombatParticleSlot(highOnly, 50, 3, false, 80, 80);
    expect(p3OverP2Idx).toBeGreaterThanOrEqual(0);
    expect(p3OverP2Idx).toBeLessThan(40);

    // Physically full small pool (4 slots: 2 steam + 2 p3) while activeCombat < hardCap
    const fullProtected: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 3, elapsedMs: 180, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: 100, lifeMs: 200 },
      { active: true, kind: 'shard', priority: 3, elapsedMs: 50, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(fullProtected, -3, 1, false, 2, 80)).toBe(-1);
    // Steam with strictly lower priority (1) on a full priority-3 pool must return -1 (honors JSDoc priority protection)
    expect(selectCombatParticleSlot(fullProtected, 0, 1, true, 2, 80)).toBe(-1);
    // Priority-3 non-steam on physically full pool evicts oldest non-steam slot (index 1, progress 190/200) and skips steam
    expect(selectCombatParticleSlot(fullProtected, 0, 3, false, 2, 80)).toBe(1);

    // Non-steam caller skips synthetic low-priority steam slot consistently even when activeCombat < hardCap
    const fullWithLowSteam: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 2, elapsedMs: 100, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(fullWithLowSteam, 0, 1, false, 1, 80)).toBe(-1);
    expect(selectCombatParticleSlot(fullWithLowSteam, 0, 2, false, 1, 80)).toBe(1);
  });

  it('fillCongestedSparkStyle smoothly slims sparks from 28 -> 64 zero-GC', () => {
    const scratch: CongestedSparkStyle = { lengthScale: 0, widthPx: 0 };

    const low = fillCongestedSparkStyle(0, scratch);
    expect(low).toBe(scratch);
    expect(low.lengthScale).toBe(1);
    expect(low.widthPx).toBe(2);

    fillCongestedSparkStyle(28, scratch);
    expect(scratch.lengthScale).toBe(1);
    expect(scratch.widthPx).toBe(2);

    fillCongestedSparkStyle(46, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.81, 6);
    expect(scratch.widthPx).toBeCloseTo(1.75, 6);

    fillCongestedSparkStyle(64, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);

    fillCongestedSparkStyle(120, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);

    // Non-finite safety
    fillCongestedSparkStyle(Number.NaN, scratch);
    expect(scratch.lengthScale).toBe(1);
    expect(scratch.widthPx).toBe(2);
    fillCongestedSparkStyle(Number.POSITIVE_INFINITY, scratch);
    expect(scratch.lengthScale).toBeCloseTo(0.62, 6);
    expect(scratch.widthPx).toBeCloseTo(1.5, 6);
  });

  it('hardens selectCombatParticleSlot and resolveMultiHitSparkCount against NaN, ±Infinity, and zero/negative caps/lifetimes (P1-1, P1-2, P1-3, P2-2)', () => {
    // P2-2: resolveMultiHitSparkCount allows +Infinity remainingTickSparkBudget (treats as base) while rejecting NaN / -Infinity
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.POSITIVE_INFINITY, false)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 1, 10, Number.POSITIVE_INFINITY, true)).toBe(6);
    expect(resolveMultiHitSparkCount(10, 0, 80, Number.POSITIVE_INFINITY, true)).toBe(2);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NEGATIVE_INFINITY, false)).toBe(0);
    expect(resolveMultiHitSparkCount(6, 0, 0, Number.NaN, false)).toBe(0);

    // P1-1: combatHardCap <= 0 and -Infinity MUST return -1 for combat particles (never evict active slots!)
    const activePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 100, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(activePool, 0, 1, false, 1, 0)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 1, 0)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, -5)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, 0.5)).toBe(-1);
    expect(selectCombatParticleSlot(activePool, 0, 3, false, 0, Number.NEGATIVE_INFINITY)).toBe(-1);
    // Steam bypasses combatHardCap <= 0 / -Infinity and still acquires idle slot 1
    expect(selectCombatParticleSlot(activePool, 0, 3, true, 1, 0)).toBe(1);
    expect(selectCombatParticleSlot(activePool, 0, 3, true, 1, Number.NEGATIVE_INFINITY)).toBe(1);

    // P1-1: combatHardCap = +Infinity allows acquiring idle slots beyond default 80 up to len
    const largePool: ParticleSlotLike[] = Array.from({ length: 100 }, (_, i) => ({
      active: i < 85,
      kind: 'spark',
      priority: 1,
      elapsedMs: i,
      lifeMs: 200,
    }));
    expect(selectCombatParticleSlot(largePool, 0, 1, false, 85, Number.POSITIVE_INFINITY)).toBe(85);
    // combatHardCap = NaN falls back to default 80 (evicts oldest active slot 84 instead of taking idle slot 85)
    expect(selectCombatParticleSlot(largePool, 0, 1, false, 85, Number.NaN)).toBe(84);

    // P1-2: invalid incomingPriority (NaN, 0, -1, ±Infinity) MUST return -1 and NEVER evict priority-3 slots
    const p3Pool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 3, elapsedMs: 180, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: 180, lifeMs: 200 },
    ];
    for (const badPrio of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        selectCombatParticleSlot(p3Pool, 0, badPrio as CombatParticlePriority, false, 80, 80),
      ).toBe(-1);
      expect(
        selectCombatParticleSlot(p3Pool, 0, badPrio as CombatParticlePriority, true, 80, 80),
      ).toBe(-1);
    }

    // P1-2: corrupted NaN / ±Infinity slot.priority is sanitized to lowest priority 1 (never poisons eviction scan)
    const poisonedCombatPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: Number.NaN as CombatParticlePriority, elapsedMs: 10, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 2, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 199, lifeMs: 200 },
    ];
    // Priority-1 caller evicts corrupted NaN-priority slot (sanitized to 1) and NEVER touches priority-2/3
    expect(selectCombatParticleSlot(poisonedCombatPool, 0, 1, false, 3, 3)).toBe(0);
    // Priority-3 caller still evicts corrupted slot (sanitized to 1) ahead of priority-2/3
    expect(selectCombatParticleSlot(poisonedCombatPool, 0, 3, false, 3, 3)).toBe(0);
    // Steam-full eviction loop also sanitizes NaN slot.priority to 1 without poisoning scan
    const poisonedSteamPool: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: Number.NaN as CombatParticlePriority, elapsedMs: 10, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 3, elapsedMs: 199, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(poisonedSteamPool, 0, 1, true, 2, 80)).toBe(0);
    expect(selectCombatParticleSlot(poisonedSteamPool, 0, 2, true, 2, 80)).toBe(0);

    // P1-3: resolveSlotProgress lifetime edge cases
    // 1. lifeMs <= 0 or NaN or -Infinity -> evicted FIRST (+Infinity progress) ahead of nearly-expired finite slots
    const zeroLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 0 },
    ];
    expect(selectCombatParticleSlot(zeroLifePool, 0, 1, false, 2, 2)).toBe(1);

    const negLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: -50 },
    ];
    expect(selectCombatParticleSlot(negLifePool, 0, 1, false, 2, 2)).toBe(1);

    const nanLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: Number.NaN },
    ];
    expect(selectCombatParticleSlot(nanLifePool, 0, 1, false, 2, 2)).toBe(1);

    // 2. lifeMs = +Infinity with finite elapsedMs -> progress 0 (newest, never evicted before finite expiring slots)
    const infLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 500, lifeMs: Number.POSITIVE_INFINITY },
      { active: true, kind: 'spark', priority: 1, elapsedMs: 10, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(infLifePool, 0, 1, false, 2, 2)).toBe(1);

    // 3. elapsedMs = +Infinity -> progress +Infinity (evicted FIRST even if lifeMs is +Infinity)
    const infElapsedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 199, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.POSITIVE_INFINITY, lifeMs: Number.POSITIVE_INFINITY },
    ];
    expect(selectCombatParticleSlot(infElapsedPool, 0, 1, false, 2, 2)).toBe(1);

    // 4. cursor = NaN / ±Infinity falls back safely to 0
    const cursorPool: ParticleSlotLike[] = [
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(cursorPool, Number.NaN, 1, false, 0, 80)).toBe(0);
    expect(selectCombatParticleSlot(cursorPool, Number.POSITIVE_INFINITY, 1, false, 0, 80)).toBe(0);
    expect(selectCombatParticleSlot(cursorPool, Number.NEGATIVE_INFINITY, 1, false, 0, 80)).toBe(0);

    // P2-2: activeCombatParticles = NaN (or +Infinity) is treated conservatively as hardCap (never activates idle slots past hardCap)
    const mixedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 120, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(mixedPool, 1, 1, false, Number.NaN, 80)).toBe(0);
    expect(selectCombatParticleSlot(mixedPool, 1, 1, false, Number.POSITIVE_INFINITY, 80)).toBe(0);
    // And when all active slots are higher priority and activeCombatParticles is NaN, returns -1 instead of taking idle slot!
    const protectedWithIdle: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 3, elapsedMs: 120, lifeMs: 200 },
      { active: false, kind: 'spark', priority: 1, elapsedMs: 0, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(protectedWithIdle, 1, 1, false, Number.NaN, 80)).toBe(-1);
  });

  it('evicts elapsedMs = NaN slots first ahead of healthy slots in selectCombatParticleSlot (P1-3)', () => {
    const nanElapsedCombatPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NaN, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(nanElapsedCombatPool, 0, 1, false, 2, 2)).toBe(1);

    // Even when lifeMs is +Infinity, elapsedMs = NaN is corrupted and must be evicted first
    const nanElapsedInfLifePool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NaN, lifeMs: Number.POSITIVE_INFINITY },
    ];
    expect(selectCombatParticleSlot(nanElapsedInfLifePool, 0, 1, false, 2, 2)).toBe(1);

    // Steam full-pool eviction path must also evict elapsedMs = NaN slots first
    const nanElapsedSteamPool: ParticleSlotLike[] = [
      { active: true, kind: 'steam', priority: 3, elapsedMs: 190, lifeMs: 200 },
      { active: true, kind: 'steam', priority: 3, elapsedMs: Number.NaN, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(nanElapsedSteamPool, 0, 3, true, 0, 80)).toBe(1);

    // Contrast: -Infinity elapsedMs remains progress 0 (newest), so healthy older slot 0 is evicted
    const negInfElapsedPool: ParticleSlotLike[] = [
      { active: true, kind: 'spark', priority: 1, elapsedMs: 100, lifeMs: 200 },
      { active: true, kind: 'spark', priority: 1, elapsedMs: Number.NEGATIVE_INFINITY, lifeMs: 200 },
    ];
    expect(selectCombatParticleSlot(negInfElapsedPool, 0, 1, false, 2, 2)).toBe(0);
  });

  it('applies conservative fail-safe taper when activeCombatParticles or burstIndexInTick is NaN (P2-1)', () => {
    // activeCombatParticles = NaN -> conservatively treated as COMBAT_PARTICLE_HARD_CAP (80)
    expect(resolveMultiHitSparkCount(6, 0, Number.NaN, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, 0, Number.NaN, 16, true)).toBe(2);
    expect(resolveKillShardCount(13, Number.NaN, false)).toBe(4);
    expect(resolveKillShardCount(18, Number.NaN, true)).toBe(6);
    expect(resolveKillShardCount(3, Number.NaN, false)).toBe(3);

    // burstIndexInTick = NaN -> conservatively treated as MAX_HIT_SPARK_BURSTS_PER_TICK (4)
    expect(resolveMultiHitSparkCount(6, Number.NaN, 10, 16, false)).toBe(0);
    expect(resolveMultiHitSparkCount(10, Number.NaN, 10, 16, true)).toBe(2);
    expect(resolveMultiHitSparkCount(10, Number.NaN, 80, 16, true)).toBe(1);

    // Negative infinity stays 0 (non-congested / first burst)
    expect(resolveMultiHitSparkCount(6, Number.NEGATIVE_INFINITY, 10, 16, false)).toBe(6);
    expect(resolveMultiHitSparkCount(6, 0, Number.NEGATIVE_INFINITY, 16, false)).toBe(6);
    expect(resolveKillShardCount(13, Number.NEGATIVE_INFINITY, false)).toBe(13);
  });
});
