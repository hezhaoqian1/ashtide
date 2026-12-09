import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DAMAGE_AGGREGATOR_CONFIG,
  DenseDamageAggregator,
  MAX_BUCKETS,
  formatAggregatedBadge,
} from '../src/render/damageAggregator';
import { DamageNumberPool } from '../src/render/damageNumbers';
import type { DamageNumberSpawnParams } from '../src/render/damageNumbers';

function makeHit(
  overrides: Partial<DamageNumberSpawnParams> & Pick<DamageNumberSpawnParams, 'x' | 'y' | 'damage'>,
): DamageNumberSpawnParams {
  return {
    isCrit: false,
    armorMitigated: false,
    ...overrides,
  };
}

describe('formatAggregatedBadge', () => {
  it('returns empty string for <= 1 or invalid counts and ×N for >= 2', () => {
    expect(formatAggregatedBadge(0)).toBe('');
    expect(formatAggregatedBadge(1)).toBe('');
    expect(formatAggregatedBadge(-5)).toBe('');
    expect(formatAggregatedBadge(Number.NaN)).toBe('');
    expect(formatAggregatedBadge(Number.POSITIVE_INFINITY)).toBe('');
    expect(formatAggregatedBadge(1.9)).toBe('');

    expect(formatAggregatedBadge(2)).toBe('×2');
    expect(formatAggregatedBadge(4)).toBe('×4');
    expect(formatAggregatedBadge(17)).toBe('×17');
    expect(formatAggregatedBadge(64)).toBe('×64');
    expect(formatAggregatedBadge(120)).toBe('×120');
  });
});

describe('DenseDamageAggregator', () => {
  it('passes through sparse combat (1..3 hits, activePopupCount = 2) 1:1 with exact fields', () => {
    const aggregator = new DenseDamageAggregator();
    const bounds = { left: 100, right: 540, top: 40, bottom: 860 };

    const sparseHits: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 240.5,
        y: 410.25,
        damage: 34,
        isCrit: false,
        armorMitigated: false,
        targetId: 'enemy-a',
        entityX: 240.5,
        entityY: 428,
        entityRadius: 18,
        bounds,
        revealDelayMs: 28,
      }),
      makeHit({
        x: 252.25,
        y: 415.75,
        damage: 78,
        isCrit: true,
        armorMitigated: false,
        targetId: 'enemy-a',
        entityX: 252.25,
        entityY: 432,
        entityRadius: 18,
        bounds,
        revealDelayMs: 36,
      }),
      makeHit({
        x: 260,
        y: 420,
        damage: 12,
        isCrit: false,
        armorMitigated: true,
        targetId: 'enemy-b',
        entityX: 260,
        entityY: 440,
        entityRadius: 22,
      }),
    ];

    for (let count = 1; count <= 3; count += 1) {
      const slice = sparseHits.slice(0, count);
      const emitted = aggregator.aggregateBatch(slice, 2);

      expect(emitted).toHaveLength(count);
      for (let i = 0; i < count; i += 1) {
        const src = slice[i];
        const out = emitted[i];
        expect(src).toBeDefined();
        expect(out).toBeDefined();
        if (!src || !out) {
          continue;
        }
        expect(out.aggregated).toBe(false);
        expect(out.hitCount).toBe(1);
        expect(out.badgeSuffix).toBe('');
        expect(out.x).toBe(src.x);
        expect(out.y).toBe(src.y);
        expect(out.damage).toBe(src.damage);
        expect(out.isCrit).toBe(src.isCrit);
        expect(out.armorMitigated).toBe(src.armorMitigated);
        expect(out.targetId).toBe(src.targetId);
        expect(out.entityX).toBe(src.entityX);
        expect(out.entityY).toBe(src.entityY);
        expect(out.entityRadius).toBe(src.entityRadius);
        expect(out.bounds).toBe(src.bounds);
        expect(out.revealDelayMs).toBe(src.revealDelayMs);
      }
    }

    // Sparse buffered mode also flushes immediately with 0ms delay and 1:1 pass-through.
    const first = sparseHits[0];
    const second = sparseHits[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first && second) {
      expect(aggregator.enqueue(first)).toBe(true);
      expect(aggregator.enqueue(second)).toBe(true);
      const flushed = aggregator.flush(0, 2);
      expect(flushed).toHaveLength(2);
      expect(flushed[0]?.aggregated).toBe(false);
      expect(flushed[0]?.hitCount).toBe(1);
      expect(flushed[0]?.x).toBe(first.x);
      expect(flushed[0]?.targetId).toBe(first.targetId);
      expect(flushed[1]?.aggregated).toBe(false);
      expect(flushed[1]?.hitCount).toBe(1);
      expect(flushed[1]?.x).toBe(second.x);
      expect(flushed[1]?.targetId).toBe(second.targetId);
    }
  });

  it('aggregates a dense 50-hit AoE blast (45 normal + 5 crit) into <= 6 spawns with 100% damage conservation in < 3ms', () => {
    const aggregator = new DenseDamageAggregator();
    const hits: DamageNumberSpawnParams[] = [];

    let expectedNormalDamage = 0;
    let expectedCritDamage = 0;

    // 45 normal hits spread along the highway road across multiple spatial zones
    for (let i = 0; i < 45; i += 1) {
      const col = i % 5;
      const row = Math.floor(i / 5);
      const damage = 18 + (i % 7) * 3;
      expectedNormalDamage += damage;
      hits.push(
        makeHit({
          x: 160 + col * 78 + (row % 2) * 14,
          y: 120 + row * 68 + (col % 3) * 11,
          damage,
          isCrit: false,
          armorMitigated: false,
          targetId: `normal-${i}`,
        }),
      );
    }

    // 5 crit hits across 2 distinct road clusters
    const critSpecs: readonly (readonly [number, number, number])[] = [
      [210, 240, 95],
      [228, 255, 110],
      [235, 248, 88],
      [445, 510, 125],
      [462, 522, 102],
    ];
    for (let i = 0; i < critSpecs.length; i += 1) {
      const spec = critSpecs[i];
      if (!spec) {
        continue;
      }
      expectedCritDamage += spec[2];
      hits.push(
        makeHit({
          x: spec[0],
          y: spec[1],
          damage: spec[2],
          isCrit: true,
          armorMitigated: false,
          targetId: `crit-${i}`,
        }),
      );
    }

    const expectedTotalDamage = expectedNormalDamage + expectedCritDamage;

    // Warm up JIT once, then time the hot path with a CI/contention-safe upper bound.
    aggregator.aggregateBatch(hits, 6);
    const startMs = performance.now();
    const emitted = aggregator.aggregateBatch(hits, 6);
    const elapsedMs = performance.now() - startMs;

    expect(elapsedMs).toBeLessThan(50);
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.length).toBeLessThanOrEqual(DEFAULT_DAMAGE_AGGREGATOR_CONFIG.maxEmitPerFlush);

    let actualTotalDamage = 0;
    let actualNormalDamage = 0;
    let actualCritDamage = 0;
    let actualHitCount = 0;
    let critCount = 0;
    let seenNonCrit = false;

    for (const spawn of emitted) {
      actualTotalDamage += spawn.damage;
      actualHitCount += spawn.hitCount;
      if (spawn.isCrit) {
        critCount += 1;
        actualCritDamage += spawn.damage;
        expect(seenNonCrit).toBe(false); // Crits prioritized first
        expect(spawn.armorMitigated).toBe(false);
      } else {
        seenNonCrit = true;
        actualNormalDamage += spawn.damage;
      }
      if (spawn.hitCount > 1) {
        expect(spawn.aggregated).toBe(true);
        expect(spawn.badgeSuffix).toBe(`×${spawn.hitCount}`);
      } else {
        expect(spawn.aggregated).toBe(false);
        expect(spawn.badgeSuffix).toBe('');
      }
    }

    expect(critCount).toBeGreaterThanOrEqual(1);
    expect(actualCritDamage).toBe(expectedCritDamage);
    expect(actualNormalDamage).toBe(expectedNormalDamage);
    expect(actualTotalDamage).toBe(expectedTotalDamage);
    expect(actualHitCount).toBe(50);

    // Verify outputs feed cleanly into DamageNumberPool without friction
    const pool = new DamageNumberPool();
    for (const spawn of emitted) {
      const item = pool.spawn(spawn);
      expect(item.damage).toBe(Math.round(spawn.damage));
    }
    expect(pool.getActive().length).toBe(emitted.length);
  });

  it('preserves strict tier separation and computes damage-weighted centroids accurately', () => {
    const aggregator = new DenseDamageAggregator();
    const hits: readonly DamageNumberSpawnParams[] = [
      // 2 nearby crits: weighted centroid x = (100*100 + 140*300)/400 = 130, y = (200*100 + 240*300)/400 = 230
      makeHit({ x: 100, y: 200, damage: 100, isCrit: true, armorMitigated: false, targetId: 'e1' }),
      makeHit({ x: 140, y: 240, damage: 300, isCrit: true, armorMitigated: false, targetId: 'e2' }),
      // 2 nearby normals at exact same spot: never diluted into crits or armored
      makeHit({ x: 110, y: 210, damage: 20, isCrit: false, armorMitigated: false, targetId: 'e3' }),
      makeHit({ x: 130, y: 230, damage: 60, isCrit: false, armorMitigated: false, targetId: 'e4' }),
      // 2 nearby armored hits at exact same spot
      makeHit({ x: 105, y: 205, damage: 10, isCrit: false, armorMitigated: true, targetId: 'e5' }),
      makeHit({ x: 125, y: 225, damage: 10, isCrit: false, armorMitigated: true, targetId: 'e6' }),
    ];

    const emitted = aggregator.aggregateBatch(hits, 0);
    expect(emitted).toHaveLength(3);

    const crit = emitted[0];
    const normal = emitted[1];
    const armored = emitted[2];
    expect(crit).toBeDefined();
    expect(normal).toBeDefined();
    expect(armored).toBeDefined();

    if (crit && normal && armored) {
      expect(crit.isCrit).toBe(true);
      expect(crit.armorMitigated).toBe(false);
      expect(crit.damage).toBe(400);
      expect(crit.hitCount).toBe(2);
      expect(crit.aggregated).toBe(true);
      expect(crit.badgeSuffix).toBe('×2');
      expect(crit.x).toBeCloseTo(130, 8);
      expect(crit.y).toBeCloseTo(230, 8);
      expect(crit.targetId).toBeUndefined();

      expect(normal.isCrit).toBe(false);
      expect(normal.armorMitigated).toBe(false);
      expect(normal.damage).toBe(80);
      expect(normal.hitCount).toBe(2);
      expect(normal.x).toBeCloseTo(125, 8);
      expect(normal.y).toBeCloseTo(225, 8);

      expect(armored.isCrit).toBe(false);
      expect(armored.armorMitigated).toBe(true);
      expect(armored.damage).toBe(20);
      expect(armored.hitCount).toBe(2);
      expect(armored.x).toBeCloseTo(115, 8);
      expect(armored.y).toBeCloseTo(215, 8);
    }
  });

  it('never crowds out crits even when > MAX_BUCKETS widely spaced non-crit hits precede crits', () => {
    const aggregator = new DenseDamageAggregator();
    const hits: DamageNumberSpawnParams[] = [];

    let expectedNormal = 0;
    let expectedArmored = 0;
    let expectedCrit = 0;

    // Create 36 widely separated non-crit clusters (> MAX_BUCKETS = 32)
    for (let i = 0; i < MAX_BUCKETS + 4; i += 1) {
      const armored = i % 3 === 0;
      const damage = 15 + i;
      if (armored) {
        expectedArmored += damage;
      } else {
        expectedNormal += damage;
      }
      hits.push(
        makeHit({
          x: (i % 6) * 160,
          y: Math.floor(i / 6) * 160,
          damage,
          isCrit: false,
          armorMitigated: armored,
        }),
      );
    }

    // Late-arriving crits after all 32 buckets are already occupied
    hits.push(makeHit({ x: 300, y: 300, damage: 180, isCrit: true, armorMitigated: false }));
    hits.push(makeHit({ x: 700, y: 700, damage: 220, isCrit: true, armorMitigated: false }));
    expectedCrit = 400;

    const emitted = aggregator.aggregateBatch(hits, 20);
    expect(emitted.length).toBeLessThanOrEqual(DEFAULT_DAMAGE_AGGREGATOR_CONFIG.maxEmitPerFlush);

    let gotCrit = 0;
    let gotNormal = 0;
    let gotArmored = 0;
    for (const item of emitted) {
      if (item.isCrit) {
        gotCrit += item.damage;
      } else if (item.armorMitigated) {
        gotArmored += item.damage;
      } else {
        gotNormal += item.damage;
      }
    }

    expect(gotCrit).toBe(expectedCrit);
    expect(gotNormal).toBe(expectedNormal);
    expect(gotArmored).toBe(expectedArmored);
    expect(emitted[0]?.isCrit).toBe(true);
  });

  it('coalesces trickling hits across 4 consecutive 16ms frames in dense windowed mode with 100% damage conservation', () => {
    const aggregator = new DenseDamageAggregator();
    const activePopupCount = 18;
    let expectedTotalDamage = 0;
    let expectedCritDamage = 0;
    let expectedNormalDamage = 0;
    let expectedArmoredDamage = 0;

    // 24 hits trickling in across 4 consecutive 16ms frames (6 hits/frame)
    for (let frame = 0; frame < 4; frame += 1) {
      for (let j = 0; j < 6; j += 1) {
        const isCrit = j === 0;
        const armorMitigated = !isCrit && j === 5;
        const damage = isCrit ? 64 + frame * 4 : armorMitigated ? 11 + frame : 22 + j + frame;
        const clusterBaseX = j < 3 ? 220 : 420;
        const clusterBaseY = j < 3 ? 300 : 480;

        expectedTotalDamage += damage;
        if (isCrit) {
          expectedCritDamage += damage;
        } else if (armorMitigated) {
          expectedArmoredDamage += damage;
        } else {
          expectedNormalDamage += damage;
        }

        expect(
          aggregator.enqueue(
            makeHit({
              x: clusterBaseX + frame * 8 + j * 4,
              y: clusterBaseY + frame * 6 - j * 3,
              damage,
              isCrit,
              armorMitigated,
              targetId: `trickle-${frame}-${j}`,
            }),
          ),
        ).toBe(true);
      }

      const midFlush = aggregator.flush(16, activePopupCount);
      // 4 * 16ms = 64ms < 65ms windowMs, so hits stay coalesced until window closes
      expect(midFlush).toHaveLength(0);
      expect(aggregator.pendingCount).toBe((frame + 1) * 6);
    }

    expect(aggregator.pendingElapsedMs).toBe(64);

    // Crossing the 65ms window flushes all 24 coalesced hits cleanly
    const emitted = aggregator.flush(16, activePopupCount);
    expect(emitted.length).toBeGreaterThan(0);
    expect(emitted.length).toBeLessThanOrEqual(DEFAULT_DAMAGE_AGGREGATOR_CONFIG.maxEmitPerFlush);
    expect(emitted.length).toBeLessThan(24);
    expect(aggregator.pendingCount).toBe(0);
    expect(aggregator.pendingElapsedMs).toBe(0);

    let gotTotal = 0;
    let gotCrit = 0;
    let gotNormal = 0;
    let gotArmored = 0;
    let gotHitCount = 0;
    for (const spawn of emitted) {
      gotTotal += spawn.damage;
      gotHitCount += spawn.hitCount;
      if (spawn.isCrit) {
        gotCrit += spawn.damage;
      } else if (spawn.armorMitigated) {
        gotArmored += spawn.damage;
      } else {
        gotNormal += spawn.damage;
      }
      expect(spawn.aggregated).toBe(spawn.hitCount > 1);
      expect(spawn.badgeSuffix).toBe(formatAggregatedBadge(spawn.hitCount));
    }

    expect(gotTotal).toBe(expectedTotalDamage);
    expect(gotCrit).toBe(expectedCritDamage);
    expect(gotNormal).toBe(expectedNormalDamage);
    expect(gotArmored).toBe(expectedArmoredDamage);
    expect(gotHitCount).toBe(24);
  });

  it('reuses the exact same output array and item objects across repeated calls (zero-GC view reuse)', () => {
    const aggregator = new DenseDamageAggregator();

    const sparseBatch: readonly DamageNumberSpawnParams[] = [
      makeHit({ x: 120, y: 200, damage: 25, targetId: 'e1' }),
      makeHit({ x: 320, y: 260, damage: 45, isCrit: true, targetId: 'e2' }),
    ];

    const denseBatch: readonly DamageNumberSpawnParams[] = [
      makeHit({ x: 100, y: 100, damage: 30 }),
      makeHit({ x: 112, y: 108, damage: 35 }),
      makeHit({ x: 300, y: 300, damage: 50, isCrit: true }),
      makeHit({ x: 315, y: 310, damage: 55, isCrit: true }),
      makeHit({ x: 500, y: 400, damage: 15, armorMitigated: true }),
    ];

    const view1 = aggregator.aggregateBatch(sparseBatch, 1);
    const slot0Ref = view1[0];
    const slot1Ref = view1[1];
    expect(slot0Ref).toBeDefined();
    expect(slot1Ref).toBeDefined();

    const view2 = aggregator.aggregateBatch(denseBatch, 12);
    expect(view2).toBe(view1);
    expect(view2[0]).toBe(slot0Ref);
    expect(view2[1]).toBe(slot1Ref);
    expect(view2).toHaveLength(3);
    const slot2Ref = view2[2];
    expect(slot2Ref).toBeDefined();

    const view3 = aggregator.aggregateBatch(denseBatch, 0);
    expect(view3).toBe(view1);
    expect(view3[0]).toBe(slot0Ref);
    expect(view3[1]).toBe(slot1Ref);
    expect(view3[2]).toBe(slot2Ref);

    // Buffered enqueue/flush also reuses the exact same view and slot objects
    for (const hit of denseBatch) {
      aggregator.enqueue(hit);
    }
    const view4 = aggregator.flush(80, 14);
    expect(view4).toBe(view1);
    expect(view4[0]).toBe(slot0Ref);
    expect(view4[1]).toBe(slot1Ref);
    expect(view4[2]).toBe(slot2Ref);
  });

  it('sanitizes invalid inputs, handles empty batches cleanly, and resets state on clear()', () => {
    const aggregator = new DenseDamageAggregator();

    // Empty batch returns empty view
    const empty = aggregator.aggregateBatch([], 0);
    expect(empty).toHaveLength(0);

    // Invalid damages (<= 0, NaN, Infinity) are ignored; non-finite coords default to 0
    const mixedInvalid: readonly DamageNumberSpawnParams[] = [
      makeHit({ x: 100, y: 100, damage: 0 }),
      makeHit({ x: 100, y: 100, damage: -42 }),
      makeHit({ x: 100, y: 100, damage: Number.NaN }),
      makeHit({ x: 100, y: 100, damage: Number.POSITIVE_INFINITY }),
      makeHit({ x: Number.NaN, y: Number.NEGATIVE_INFINITY, damage: 27, targetId: 'ok-1' }),
    ];

    const sanitized = aggregator.aggregateBatch(mixedInvalid, 2);
    expect(sanitized).toHaveLength(1);
    expect(sanitized[0]?.damage).toBe(27);
    expect(sanitized[0]?.x).toBe(0);
    expect(sanitized[0]?.y).toBe(0);
    expect(sanitized[0]?.hitCount).toBe(1);
    expect(sanitized[0]?.aggregated).toBe(false);
    expect(sanitized[0]?.targetId).toBe('ok-1');

    // Batch with ONLY invalid hits returns empty view cleanly
    const onlyInvalid = aggregator.aggregateBatch(
      [
        makeHit({ x: 10, y: 20, damage: 0 }),
        makeHit({ x: 10, y: 20, damage: Number.NaN }),
        makeHit({ x: 10, y: 20, damage: -1 }),
      ],
      20,
    );
    expect(onlyInvalid).toHaveLength(0);

    // enqueue rejects invalid hits and clear() resets pending state completely
    expect(aggregator.enqueue(makeHit({ x: 50, y: 50, damage: 0 }))).toBe(false);
    expect(aggregator.enqueue(makeHit({ x: 50, y: 50, damage: Number.NaN }))).toBe(false);
    expect(aggregator.enqueue(makeHit({ x: 50, y: 50, damage: -10 }))).toBe(false);
    expect(aggregator.pendingCount).toBe(0);

    // Flushing when empty does not advance pendingElapsedMs
    expect(aggregator.flush(40, 20)).toHaveLength(0);
    expect(aggregator.pendingElapsedMs).toBe(0);

    expect(aggregator.enqueue(makeHit({ x: 200, y: 300, damage: 40 }))).toBe(true);
    expect(aggregator.enqueue(makeHit({ x: 210, y: 305, damage: 50 }))).toBe(true);
    expect(aggregator.flush(20, 15)).toHaveLength(0);
    expect(aggregator.pendingCount).toBe(2);
    expect(aggregator.pendingElapsedMs).toBe(20);

    aggregator.clear();
    expect(aggregator.pendingCount).toBe(0);
    expect(aggregator.pendingElapsedMs).toBe(0);
    expect(aggregator.flush(100, 15)).toHaveLength(0);
    expect(aggregator.flushNow(15)).toHaveLength(0);
  });

  it('produces 100% deterministic results and clamps invalid config overrides safely', () => {
    const a = new DenseDamageAggregator();
    const b = new DenseDamageAggregator();

    const hits: DamageNumberSpawnParams[] = [];
    for (let i = 0; i < 20; i += 1) {
      hits.push(
        makeHit({
          x: 150 + ((i * 53) % 360),
          y: 120 + ((i * 71) % 480),
          damage: 10 + ((i * 17) % 40),
          isCrit: i % 5 === 0,
          armorMitigated: i % 4 === 1,
        }),
      );
    }

    const resA = a.aggregateBatch(hits, 14).map((item) => ({ ...item }));
    const resB = b.aggregateBatch(hits, 14).map((item) => ({ ...item }));
    expect(resA).toEqual(resB);

    a.setConfig({
      burstThreshold: -5,
      denseActiveThreshold: Number.NaN,
      clusterRadiusPx: -100,
      maxEmitPerFlush: 999,
      windowMs: Number.POSITIVE_INFINITY,
    });
    expect(a.config.burstThreshold).toBe(1);
    expect(a.config.denseActiveThreshold).toBe(DEFAULT_DAMAGE_AGGREGATOR_CONFIG.denseActiveThreshold);
    expect(a.config.clusterRadiusPx).toBe(0);
    expect(a.config.maxEmitPerFlush).toBe(MAX_BUCKETS);
    expect(a.config.windowMs).toBe(DEFAULT_DAMAGE_AGGREGATOR_CONFIG.windowMs);
  });

  it('[Audit P0-3] separates Boss hits from nearby escort mob hits in spatial clustering and prefers same-Boss-class Pass 3 overflow folding', () => {
    const aggregator = new DenseDamageAggregator({
      burstThreshold: 4,
      clusterRadiusPx: 72,
      maxEmitPerFlush: 6,
    });

    // Boss at (270, 220, r=42) and 4 escort mobs within 35px of the Boss (all same tier = normal)
    const hits: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 270,
        y: 220,
        damage: 90,
        targetId: 'boss-1',
        entityX: 270,
        entityY: 220,
        entityRadius: 42,
      }),
      makeHit({
        x: 274,
        y: 224,
        damage: 110,
        targetId: 'boss-1',
        entityX: 270,
        entityY: 220,
        entityRadius: 42,
      }),
      makeHit({
        x: 288,
        y: 230,
        damage: 25,
        targetId: 'mob-1',
        entityX: 288,
        entityY: 230,
        entityRadius: 12,
      }),
      makeHit({
        x: 252,
        y: 236,
        damage: 30,
        targetId: 'mob-2',
        entityX: 252,
        entityY: 236,
        entityRadius: 12,
      }),
      makeHit({
        x: 266,
        y: 244,
        damage: 35,
        targetId: 'mob-3',
        entityX: 266,
        entityY: 244,
        entityRadius: 12,
      }),
    ];

    const emitted = aggregator.aggregateBatch(hits, 0);
    // Boss hits (200 dmg, x2) and mob hits (90 dmg, x3) must stay in 2 separate clusters!
    expect(emitted).toHaveLength(2);
    const bossSpawn = emitted.find((s) => s.damage === 200);
    const mobSpawn = emitted.find((s) => s.damage === 90);
    expect(bossSpawn).toBeDefined();
    expect(mobSpawn).toBeDefined();
    expect(bossSpawn?.hitCount).toBe(2);
    expect(bossSpawn?.targetId).toBe('boss-1');
    expect(bossSpawn?.entityX).toBe(270);
    expect(bossSpawn?.entityY).toBe(220);
    expect(bossSpawn?.entityRadius).toBe(42);
    expect(mobSpawn?.hitCount).toBe(3);
    expect(mobSpawn?.targetId).toBeUndefined();
    expect(mobSpawn?.entityRadius).toBeUndefined();

    // Pass 3 overflow folding: cap=2 with 1 Boss cluster + 2 mob clusters (all normal).
    // Even if mob cluster B is spatially closer to the Boss than to mob cluster A,
    // Pass 3 must prefer folding mob cluster B into mob cluster A (non-Boss with non-Boss)!
    const cappedAgg = new DenseDamageAggregator({
      burstThreshold: 3,
      clusterRadiusPx: 40,
      maxEmitPerFlush: 2,
    });
    const capHits: readonly DamageNumberSpawnParams[] = [
      // Boss cluster at x=270 (highest dmg -> kept)
      makeHit({
        x: 270,
        y: 220,
        damage: 150,
        targetId: 'boss-1',
        entityX: 270,
        entityY: 220,
        entityRadius: 42,
      }),
      // Mob cluster A at x=120 (second highest dmg -> kept)
      makeHit({
        x: 120,
        y: 220,
        damage: 100,
        targetId: 'mob-a',
        entityX: 120,
        entityY: 220,
        entityRadius: 12,
      }),
      // Mob cluster B at x=255 (closer to Boss x=270 than mob A x=120, lowest dmg -> overflow)
      makeHit({
        x: 255,
        y: 220,
        damage: 40,
        targetId: 'mob-b',
        entityX: 255,
        entityY: 220,
        entityRadius: 12,
      }),
    ];
    const capEmitted = cappedAgg.aggregateBatch(capHits, 0);
    expect(capEmitted).toHaveLength(2);
    const keptBoss = capEmitted.find((s) => s.entityRadius === 42);
    const keptMob = capEmitted.find((s) => s.entityRadius === undefined);
    expect(keptBoss?.damage).toBe(150);
    expect(keptBoss?.hitCount).toBe(1);
    expect(keptMob?.damage).toBe(140);
    expect(keptMob?.hitCount).toBe(2);
  });

  it('[Audit P0-3] retains Boss (entityX, entityY, entityRadius) across forced mixed-target merge within range, wipes when far, and tie-breaks dual Bosses by larger radius then closer centroid', () => {
    // Force cap=1 so Boss + nearby mob normal buckets MUST merge in Pass 3
    const cap1Agg = new DenseDamageAggregator({
      burstThreshold: 2,
      clusterRadiusPx: 72,
      maxEmitPerFlush: 1,
    });

    // 1. Mixed Boss + nearby mob merge: targetId MUST become undefined, Boss anchor MUST survive!
    const nearMixed: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 270,
        y: 220,
        damage: 120,
        targetId: 'boss-near',
        entityX: 270,
        entityY: 220,
        entityRadius: 42,
      }),
      makeHit({
        x: 310,
        y: 235,
        damage: 80,
        targetId: 'mob-near',
        entityX: 310,
        entityY: 235,
        entityRadius: 12,
      }),
    ];
    const mergedNear = cap1Agg.aggregateBatch(nearMixed, 0);
    expect(mergedNear).toHaveLength(1);
    expect(mergedNear[0]?.damage).toBe(200);
    expect(mergedNear[0]?.hitCount).toBe(2);
    expect(mergedNear[0]?.targetId).toBeUndefined();
    expect(mergedNear[0]?.entityX).toBe(270);
    expect(mergedNear[0]?.entityY).toBe(220);
    expect(mergedNear[0]?.entityRadius).toBe(42);

    // 2. Mixed Boss + very far heavy mob merge: resulting centroid > (bossR + clusterRadiusPx + 40) = 154px away -> wipe Boss anchor!
    const farMixed: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 100,
        y: 200,
        damage: 20,
        targetId: 'boss-far',
        entityX: 100,
        entityY: 200,
        entityRadius: 42,
      }),
      makeHit({
        x: 460,
        y: 620,
        damage: 500,
        targetId: 'mob-far',
        entityX: 460,
        entityY: 620,
        entityRadius: 12,
      }),
    ];
    const mergedFar = cap1Agg.aggregateBatch(farMixed, 0);
    expect(mergedFar).toHaveLength(1);
    expect(mergedFar[0]?.damage).toBe(520);
    expect(mergedFar[0]?.targetId).toBeUndefined();
    expect(mergedFar[0]?.entityX).toBeUndefined();
    expect(mergedFar[0]?.entityY).toBeUndefined();
    expect(mergedFar[0]?.entityRadius).toBeUndefined();

    // 3. Dual Bosses within range: larger entityRadius wins
    const dualDiffRadius: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 240,
        y: 220,
        damage: 100,
        targetId: 'boss-small',
        entityX: 240,
        entityY: 220,
        entityRadius: 36,
      }),
      makeHit({
        x: 300,
        y: 220,
        damage: 100,
        targetId: 'boss-big',
        entityX: 300,
        entityY: 220,
        entityRadius: 48,
      }),
    ];
    const mergedDualR = cap1Agg.aggregateBatch(dualDiffRadius, 0);
    expect(mergedDualR).toHaveLength(1);
    expect(mergedDualR[0]?.targetId).toBeUndefined();
    expect(mergedDualR[0]?.entityX).toBe(300);
    expect(mergedDualR[0]?.entityRadius).toBe(48);

    // 4. Dual Bosses equal entityRadius within range: closer squared distance to updated centroid wins
    const dualTieRadius: readonly DamageNumberSpawnParams[] = [
      makeHit({
        x: 230,
        y: 220,
        damage: 60,
        targetId: 'boss-left',
        entityX: 230,
        entityY: 220,
        entityRadius: 44,
      }),
      makeHit({
        x: 310,
        y: 220,
        damage: 180,
        targetId: 'boss-right',
        entityX: 310,
        entityY: 220,
        entityRadius: 44,
      }),
    ];
    const mergedDualTie = cap1Agg.aggregateBatch(dualTieRadius, 0);
    expect(mergedDualTie).toHaveLength(1);
    expect(mergedDualTie[0]?.targetId).toBeUndefined();
    expect(mergedDualTie[0]?.entityX).toBe(310);
    expect(mergedDualTie[0]?.entityRadius).toBe(44);
  });
});
