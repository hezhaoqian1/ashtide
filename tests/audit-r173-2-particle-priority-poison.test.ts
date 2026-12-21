import { describe, expect, it } from 'vitest';
import { ParticleBudgetPool } from '../src/render/particleBudget.ts';

interface MutableParticleSlot {
  active: boolean;
  id: number;
  priority: number;
  x: number;
  y: number;
  ageMs: number;
  lifetimeMs: number;
}

interface ParticlePoolInternals {
  readonly slots: MutableParticleSlot[];
  activeCount: number;
  snapshotDirty: boolean;
}

const NON_FINITE_PRIORITIES: readonly number[] = [
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
];

const HEALTHY_FINITE_PRIORITIES: readonly number[] = [-3, -1, 0, -0, 1, 2, 4];

describe('R173-2 [P2]: ParticleBudgetPool uniformly rejects non-finite slot.priority across update, getActive, getActiveView, setConfig, and acquireSlot', () => {
  it('update(0) and update(16) immediately deactivate and zero active slots with NaN / +Infinity / -Infinity priority while preserving healthy siblings', () => {
    for (const badPriority of NON_FINITE_PRIORITIES) {
      for (const dtMs of [0, 16]) {
        const pool = new ParticleBudgetPool(
          { maxParticles: 4, muzzleSparksCount: 0, killShardsCount: 0 },
          17302,
        );
        pool.emitKillBurst(100, 200, 16, 0); // slot 0: priority 4
        pool.emitOverPenTrail(220, 240, 260, 200, 1); // slot 1: priority 3
        expect(pool.stats().activeCount).toBe(2);

        const intern = pool as unknown as ParticlePoolInternals;
        const poisonedSlot = intern.slots[0]!;
        const healthySlot = intern.slots[1]!;
        const prevHealthyAge = healthySlot.ageMs;
        poisonedSlot.priority = badPriority;

        pool.update(dtMs);

        expect(
          poisonedSlot.active,
          `badPriority=${badPriority} dtMs=${dtMs} must deactivate poisoned slot`,
        ).toBe(false);
        expect(
          poisonedSlot.ageMs,
          `badPriority=${badPriority} dtMs=${dtMs} must zero poisoned slot ageMs`,
        ).toBe(0);
        expect(
          poisonedSlot.priority,
          `badPriority=${badPriority} dtMs=${dtMs} must zero poisoned slot priority`,
        ).toBe(0);
        expect(
          pool.stats().activeCount,
          `badPriority=${badPriority} dtMs=${dtMs} activeCount drops cleanly to 1`,
        ).toBe(1);

        expect(healthySlot.active).toBe(true);
        expect(healthySlot.ageMs).toBe(prevHealthyAge + dtMs);

        const snap = pool.getActive();
        expect(snap.length).toBe(1);
        expect(snap[0]!.x).toBe(220);
        expect(pool.getActiveView().length).toBe(1);
      }

      // All active slots poisoned -> update(0) and update(16) drop activeCount cleanly to 0
      for (const dtMs of [0, 16]) {
        const allBadPool = new ParticleBudgetPool(
          { maxParticles: 3, muzzleSparksCount: 0 },
          17303,
        );
        allBadPool.emitMuzzleFlash(110, 300, 0, false);
        allBadPool.emitMuzzleFlash(120, 300, 0, false);
        const intern = allBadPool as unknown as ParticlePoolInternals;
        intern.slots[0]!.priority = badPriority;
        intern.slots[1]!.priority = badPriority;

        allBadPool.update(dtMs);

        expect(allBadPool.stats().activeCount).toBe(0);
        expect(intern.slots[0]!.active).toBe(false);
        expect(intern.slots[0]!.ageMs).toBe(0);
        expect(intern.slots[0]!.priority).toBe(0);
        expect(intern.slots[1]!.active).toBe(false);
        expect(intern.slots[1]!.ageMs).toBe(0);
        expect(intern.slots[1]!.priority).toBe(0);
        expect(allBadPool.getActive().length).toBe(0);
        expect(allBadPool.getActiveView().length).toBe(0);
      }
    }
  });

  it('getActive() (cold and warm cached snapshot) and getActiveView() immediately omit non-finite priority slots even before update()', () => {
    for (const badPriority of NON_FINITE_PRIORITIES) {
      // 1. Cold snapshot path (snapshotDirty = true): never read before poison
      const coldPool = new ParticleBudgetPool(
        { maxParticles: 4, muzzleSparksCount: 0 },
        17304,
      );
      coldPool.emitMuzzleFlash(101, 300, 0, false);
      coldPool.emitMuzzleFlash(202, 300, 0, false);
      const coldIntern = coldPool as unknown as ParticlePoolInternals;
      expect(coldIntern.snapshotDirty).toBe(true);
      coldIntern.slots[0]!.priority = badPriority;

      const coldSnap = coldPool.getActive();
      expect(coldSnap.length, `cold getActive badPriority=${badPriority}`).toBe(1);
      expect(coldSnap[0]!.x).toBe(202);
      expect(Number.isFinite(coldSnap[0]!.priority)).toBe(true);

      const coldView = coldPool.getActiveView();
      expect(coldView.length, `cold getActiveView badPriority=${badPriority}`).toBe(1);
      expect(coldView[0]!.x).toBe(202);

      // 2. Warm cached snapshot path (snapshotDirty = false): cache primed before poison
      const warmPool = new ParticleBudgetPool(
        { maxParticles: 4, muzzleSparksCount: 0 },
        17305,
      );
      warmPool.emitMuzzleFlash(111, 300, 0, false);
      warmPool.emitMuzzleFlash(222, 300, 0, false);

      const warm1 = warmPool.getActive();
      const warm2 = warmPool.getActive();
      expect(warm1.length).toBe(2);
      expect(warm2, `healthy warm cache identity badPriority=${badPriority}`).toBe(warm1);

      const warmIntern = warmPool as unknown as ParticlePoolInternals;
      expect(warmIntern.snapshotDirty).toBe(false);
      warmIntern.slots[0]!.priority = badPriority;

      const invalidatedSnap = warmPool.getActive();
      expect(invalidatedSnap.length, `warm->poison getActive badPriority=${badPriority}`).toBe(1);
      expect(invalidatedSnap[0]!.x).toBe(222);

      const viewBeforeUpdate = warmPool.getActiveView();
      expect(viewBeforeUpdate.length, `warm->poison getActiveView badPriority=${badPriority}`).toBe(
        1,
      );
      expect(viewBeforeUpdate[0]!.x).toBe(222);

      // Repeated read while still unhealed must continue omitting the poisoned slot
      expect(warmPool.getActive().length).toBe(1);

      // After update(0) heals the slot, healthy cached reference identity is restored
      warmPool.update(0);
      expect(warmPool.stats().activeCount).toBe(1);
      const healed1 = warmPool.getActive();
      const healed2 = warmPool.getActive();
      expect(healed1.length).toBe(1);
      expect(healed1[0]!.x).toBe(222);
      expect(healed2, `healed warm cache identity badPriority=${badPriority}`).toBe(healed1);

      // 3. Single poisoned slot only -> both getters return empty before update()
      const soloPool = new ParticleBudgetPool(
        { maxParticles: 2, muzzleSparksCount: 0 },
        17306,
      );
      soloPool.emitMuzzleFlash(303, 300, 0, false);
      expect(soloPool.getActive().length).toBe(1); // prime cache
      (soloPool as unknown as ParticlePoolInternals).slots[0]!.priority = badPriority;
      expect(soloPool.getActive().length, `solo warm badPriority=${badPriority}`).toBe(0);
      expect(soloPool.getActiveView().length, `solo view badPriority=${badPriority}`).toBe(0);
    }
  });

  it('setConfig() and acquireSlot() stay 100% consistent across NaN / +Infinity / -Infinity priority', () => {
    for (const badPriority of NON_FINITE_PRIORITIES) {
      // setConfig shrink drops poisoned slot without counting eviction
      const shrinkPool = new ParticleBudgetPool(
        { maxParticles: 4, muzzleSparksCount: 0, killShardsCount: 0 },
        17307,
      );
      shrinkPool.emitKillBurst(100, 300, 16, 0); // slot 0
      shrinkPool.emitMuzzleFlash(150, 300, 0, false); // slot 1
      shrinkPool.emitOverPenTrail(200, 300, 220, 260, 1); // slot 2
      (shrinkPool as unknown as ParticlePoolInternals).slots[0]!.priority = badPriority;

      shrinkPool.setConfig({ maxParticles: 2 });
      expect(shrinkPool.stats().activeCount, `setConfig shrink badPriority=${badPriority}`).toBe(2);
      expect(shrinkPool.stats().evictedCount).toBe(0);
      expect(
        shrinkPool
          .getActive()
          .map((item) => item.x)
          .sort((a, b) => a - b),
      ).toEqual([150, 200]);

      // setConfig grow also strips poisoned slot cleanly
      const growPool = new ParticleBudgetPool(
        { maxParticles: 2, muzzleSparksCount: 0 },
        17308,
      );
      growPool.emitMuzzleFlash(110, 300, 0, false);
      growPool.emitMuzzleFlash(210, 300, 0, false);
      (growPool as unknown as ParticlePoolInternals).slots[0]!.priority = badPriority;

      growPool.setConfig({ maxParticles: 4 });
      expect(growPool.stats().activeCount, `setConfig grow badPriority=${badPriority}`).toBe(1);
      expect(growPool.stats().evictedCount).toBe(0);
      expect(growPool.getActive().map((item) => item.x)).toEqual([210]);

      // acquireSlot reclaims poisoned slot before evicting healthy slots
      const acquirePool = new ParticleBudgetPool(
        { maxParticles: 3, muzzleSparksCount: 0, killShardsCount: 0 },
        17309,
      );
      acquirePool.emitKillBurst(100, 300, 16, 0); // slot 0
      acquirePool.emitMuzzleFlash(160, 300, 0, false); // slot 1 (priority 1)
      acquirePool.emitMuzzleFlash(170, 300, 0, false); // slot 2 (priority 1)
      const acqIntern = acquirePool as unknown as ParticlePoolInternals;
      acqIntern.slots[0]!.priority = badPriority;

      acquirePool.emitMuzzleFlash(333, 300, 0, false);
      expect(acqIntern.slots[0]!.x, `acquireSlot reclaimed slot 0 badPriority=${badPriority}`).toBe(
        333,
      );
      expect(acqIntern.slots[0]!.priority).toBe(1);
      expect(acqIntern.slots[1]!.x).toBe(160);
      expect(acqIntern.slots[2]!.x).toBe(170);
      expect(acquirePool.stats().evictedCount).toBe(0);
      expect(acquirePool.stats().activeCount).toBe(3);
    }
  });

  it('preserves healthy finite priorities (including 0, -0, negative finite, and positive) with zero 60Hz view/cache allocations', () => {
    const pool = new ParticleBudgetPool(
      { maxParticles: HEALTHY_FINITE_PRIORITIES.length, muzzleSparksCount: 0 },
      17310,
    );
    const intern = pool as unknown as ParticlePoolInternals;

    for (let i = 0; i < HEALTHY_FINITE_PRIORITIES.length; i += 1) {
      pool.emitOverPenTrail(100 + i * 20, 300, 120 + i * 20, 260, 1);
      intern.slots[i]!.priority = HEALTHY_FINITE_PRIORITIES[i]!;
    }

    // update(0) and update(16) preserve every finite priority slot
    pool.update(0);
    expect(pool.stats().activeCount).toBe(HEALTHY_FINITE_PRIORITIES.length);

    pool.update(16);
    expect(pool.stats().activeCount).toBe(HEALTHY_FINITE_PRIORITIES.length);

    // Warm getActive() returns exact cached array reference with all finite priorities intact
    const snap1 = pool.getActive();
    const snap2 = pool.getActive();
    expect(snap1.length).toBe(HEALTHY_FINITE_PRIORITIES.length);
    expect(snap2).toBe(snap1);
    expect(snap1.map((item) => item.priority)).toEqual([...HEALTHY_FINITE_PRIORITIES]);

    // Zero-GC getActiveView(): repeated calls reuse exact scratch array and item object references
    const view1 = pool.getActiveView();
    const view1Refs = view1.slice();
    const view2 = pool.getActiveView();
    expect(view2).toBe(view1);
    expect(view2.length).toBe(HEALTHY_FINITE_PRIORITIES.length);
    for (let i = 0; i < view1Refs.length; i += 1) {
      expect(view2[i]).toBe(view1Refs[i]);
      expect(view2[i]!.priority).toBe(HEALTHY_FINITE_PRIORITIES[i]);
    }

    // acquireSlot() treats negative/zero finite priority as healthy (evicts lowest finite priority with evictedCount=1)
    pool.emitMuzzleFlash(500, 300, 0, false); // incoming priority 1 >= lowest (-3)
    expect(pool.stats().evictedCount).toBe(1);
    expect(pool.stats().activeCount).toBe(HEALTHY_FINITE_PRIORITIES.length);
    expect(intern.slots[0]!.x).toBe(500); // evicted priority -3 slot (index 0), not a bogus poison reclaim

    // setConfig() shrinks deterministically by descending finite priority (retains top 3: 4, 2, 1)
    pool.setConfig({ maxParticles: 3 });
    expect(pool.stats().activeCount).toBe(3);
    const keptPriorities = pool.getActive().map((item) => item.priority);
    expect(keptPriorities).toEqual([4, 2, 1]);
  });
});
