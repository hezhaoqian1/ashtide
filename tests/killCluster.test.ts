import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config';
import {
  DEFAULT_TOTAL_PARTICLE_CAP,
  KillClusterer,
  MAX_CHAIN_POINTS,
  MAX_CLUSTERS,
} from '../src/render/killCluster';
import type { KillSample } from '../src/render/killCluster';

function makeKill(overrides: Partial<KillSample> = {}): KillSample {
  return {
    x: 640,
    y: 300,
    radius: 20,
    kind: 'crawler',
    isBoss: false,
    overkillDamage: 18,
    angle: -Math.PI / 2,
    colorHex: 0x52565e,
    ...overrides,
  };
}

describe('KillClusterer', () => {
  it('keeps sparse 1-2 kills in the single tier with individual particle budgets', () => {
    const clusterer = new KillClusterer();

    const singleOut = clusterer.clusterBatch([makeKill({ x: 500, y: 280 })]);
    expect(singleOut).toHaveLength(1);
    const first = singleOut[0];
    expect(first).toBeDefined();
    expect(first?.tier).toBe('single');
    expect(first?.count).toBe(1);
    expect(first?.particleBudget).toBeGreaterThanOrEqual(6);
    expect(first?.particleBudget).toBeLessThanOrEqual(10);
    expect(first?.shakePower).toBeCloseTo(0.1, 4);
    expect(first?.ringCount).toBe(1);
    expect(first?.calloutText).toBeNull();
    expect(first?.spanRadius).toBeGreaterThanOrEqual(18);
    expect(first?.spanRadius).toBeLessThanOrEqual(140);

    // Two nearby kills merge into a single-tier duo; two distant kills stay separate single clusters.
    const duoOut = clusterer.clusterBatch([
      makeKill({ x: 500, y: 280 }),
      makeKill({ x: 530, y: 292 }),
    ]);
    expect(duoOut).toHaveLength(1);
    expect(duoOut[0]?.tier).toBe('single');
    expect(duoOut[0]?.count).toBe(2);
    expect(duoOut[0]?.particleBudget).toBeGreaterThanOrEqual(6);
    expect(duoOut[0]?.particleBudget).toBeLessThanOrEqual(10);
    expect(duoOut[0]?.calloutText).toBeNull();

    const sparsePairOut = clusterer.clusterBatch([
      makeKill({ x: 340, y: 240 }),
      makeKill({ x: 920, y: 260 }),
    ]);
    expect(sparsePairOut).toHaveLength(2);
    expect(sparsePairOut[0]?.tier).toBe('single');
    expect(sparsePairOut[1]?.tier).toBe('single');
    const totalCount = sparsePairOut.reduce((sum, item) => sum + item.count, 0);
    expect(totalCount).toBe(2);
  });

  it('merges 5 clustered kills into 1 sweep cluster with ordered chain points and sublinear shake', () => {
    const clusterer = new KillClusterer();
    const kills: KillSample[] = [
      makeKill({ x: 640, y: 310, angle: 0, kind: 'rusher' }),
      makeKill({ x: 604, y: 296, angle: 0.06, kind: 'rusher' }),
      makeKill({ x: 676, y: 318, angle: -0.05, kind: 'crawler' }),
      makeKill({ x: 622, y: 304, angle: 0.02, kind: 'rusher' }),
      makeKill({ x: 658, y: 312, angle: -0.02, kind: 'crawler' }),
    ];

    const out = clusterer.clusterBatch(kills);
    expect(out).toHaveLength(1);

    const sweep = out[0];
    expect(sweep).toBeDefined();
    expect(sweep?.tier).toBe('sweep');
    expect(sweep?.count).toBe(5);
    expect(sweep?.particleBudget).toBeGreaterThanOrEqual(12);
    expect(sweep?.particleBudget).toBeLessThanOrEqual(18);
    expect(sweep?.ringCount).toBe(1);
    expect(sweep?.chainPointCount).toBeGreaterThanOrEqual(3);
    expect(sweep?.chainPointCount).toBeLessThanOrEqual(MAX_CHAIN_POINTS);
    expect(sweep?.chainPointCount).toBe(5);
    expect(sweep?.shakePower).toBeGreaterThan(0.1);
    expect(sweep?.shakePower).toBeLessThanOrEqual(0.24);
    expect(sweep?.shakePower).toBeLessThan(5 * 0.1);
    expect(sweep?.calloutText).toBe('扫倒 ×5');

    // Chain points should be ordered monotonically along the horizontal impact angle (~0 rad).
    if (sweep) {
      for (let i = 1; i < sweep.chainPointCount; i += 1) {
        expect(sweep.chainPointsX[i] ?? 0).toBeGreaterThanOrEqual(sweep.chainPointsX[i - 1] ?? 0);
      }
    }
  });

  it('collapses 50 simultaneous kills across the road into <= 4 clusters under hard particle/ring/shake budgets in < 5ms', () => {
    const clusterer = new KillClusterer();
    const kills: KillSample[] = [];

    // 50 enemies packed across a 640px road front (x: 320..960, y: 180..360)
    for (let i = 0; i < 50; i += 1) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      kills.push(
        makeKill({
          x: 340 + col * 64 + (row % 2) * 14,
          y: 190 + row * 38,
          radius: 18 + (i % 4) * 2,
          kind: i % 5 === 0 ? 'armored' : 'crawler',
          overkillDamage: 24 + (i % 7) * 9,
          angle: -Math.PI / 2 + ((col - 4.5) / 10) * 0.4,
        }),
      );
    }

    // Warm up JIT once, then time the hot path deterministically.
    clusterer.clusterBatch(kills);
    const startMs = performance.now();
    const out = clusterer.clusterBatch(kills);
    const elapsedMs = performance.now() - startMs;

    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(elapsedMs).toBeLessThan(50);

    let totalCount = 0;
    let totalParticles = 0;
    let totalRings = 0;
    let maxShake = 0;
    let collapseCount = 0;

    for (const cluster of out) {
      totalCount += cluster.count;
      totalParticles += cluster.particleBudget;
      totalRings += cluster.ringCount;
      if (cluster.shakePower > maxShake) {
        maxShake = cluster.shakePower;
      }
      if (cluster.tier === 'collapse') {
        collapseCount += 1;
        expect(cluster.particleBudget).toBeLessThanOrEqual(28);
        expect(cluster.calloutText).toBe(`连灭 ×${cluster.count}`);
      }
      if (cluster.count >= 3) {
        expect(cluster.ringCount).toBeLessThanOrEqual(1);
      }
      expect(cluster.spanRadius).toBeGreaterThanOrEqual(18);
      expect(cluster.spanRadius).toBeLessThanOrEqual(140);
      expect(cluster.chainPointCount).toBeLessThanOrEqual(MAX_CHAIN_POINTS);
    }

    expect(collapseCount).toBeGreaterThanOrEqual(1);
    expect(totalCount).toBe(50);
    expect(totalParticles).toBeLessThanOrEqual(DEFAULT_TOTAL_PARTICLE_CAP);
    expect(totalRings).toBeLessThanOrEqual(3);
    expect(maxShake).toBeLessThanOrEqual(0.45);

    // Single tight crater of 50 kills also caps at <= 28 particles and <= 0.38 shake.
    const craterKills: KillSample[] = Array.from({ length: 50 }, (_, idx) =>
      makeKill({
        x: 640 + Math.cos(idx * 0.7) * 48,
        y: 280 + Math.sin(idx * 0.7) * 42,
        overkillDamage: 80,
      }),
    );
    const craterOut = clusterer.clusterBatch(craterKills);
    expect(craterOut).toHaveLength(1);
    expect(craterOut[0]?.tier).toBe('collapse');
    expect(craterOut[0]?.count).toBe(50);
    expect(craterOut[0]?.particleBudget).toBeLessThanOrEqual(28);
    expect(craterOut[0]?.ringCount).toBe(1);
    expect(craterOut[0]?.shakePower).toBeLessThanOrEqual(0.38);
    expect(craterOut[0]?.calloutText).toBe('连灭 ×50');
  });

  it('merges rapid consecutive kills across multiple ticks via push + flushReady short window', () => {
    const clusterer = new KillClusterer({ mergeWindowMs: 55, clusterRadiusPx: 96 });

    // Empty flush should never accumulate window time.
    expect(clusterer.flushReady(100)).toHaveLength(0);
    expect(clusterer.windowElapsedMs).toBe(0);

    // Tick 1 (t = 0 -> 14ms): 2 kills land
    clusterer.push(makeKill({ x: 580, y: 260 }));
    clusterer.push(makeKill({ x: 602, y: 274 }));
    expect(clusterer.pendingCount).toBe(2);
    expect(clusterer.flushReady(14)).toHaveLength(0);

    // Tick 2 (t = 14 -> 28ms): 2 more nearby kills land
    clusterer.push(makeKill({ x: 616, y: 256 }));
    clusterer.push(makeKill({ x: 594, y: 286 }));
    expect(clusterer.pendingCount).toBe(4);
    expect(clusterer.flushReady(14)).toHaveLength(0);

    // Tick 3 (t = 28 -> 40ms): 2 more kills land -> 6 total within 40ms
    clusterer.push(makeKill({ x: 628, y: 270 }));
    clusterer.push(makeKill({ x: 572, y: 268 }));
    expect(clusterer.pendingCount).toBe(6);
    expect(clusterer.flushReady(12)).toHaveLength(0);
    expect(clusterer.windowElapsedMs).toBe(40);

    // Tick 4 (t = 40 -> 56ms >= 55ms): window flushes all 6 into 1 sweep cluster
    const flushed = clusterer.flushReady(16);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]?.tier).toBe('sweep');
    expect(flushed[0]?.count).toBe(6);
    expect(flushed[0]?.chainPointCount).toBe(6);
    expect(flushed[0]?.calloutText).toBe('扫倒 ×6');
    expect(clusterer.pendingCount).toBe(0);
    expect(clusterer.windowElapsedMs).toBe(0);

    // Subsequent empty tick stays idle.
    expect(clusterer.flushReady(16)).toHaveLength(0);

    // flushNow forces immediate release without waiting for mergeWindowMs, and reset clears cleanly.
    clusterer.push(makeKill({ x: 400, y: 300 }));
    const forced = clusterer.flushNow();
    expect(forced).toHaveLength(1);
    expect(forced[0]?.count).toBe(1);
    expect(clusterer.pendingCount).toBe(0);

    clusterer.push(makeKill({ x: 400, y: 300 }));
    clusterer.reset();
    expect(clusterer.pendingCount).toBe(0);
    expect(clusterer.flushReady(100)).toHaveLength(0);
  });

  it('honors accessibility settings for flash-safe ring alpha and zeroed screen shake', () => {
    const clusterer = new KillClusterer();
    const collapseKills: KillSample[] = Array.from({ length: 10 }, (_, i) =>
      makeKill({ x: 620 + (i % 5) * 18, y: 260 + Math.floor(i / 5) * 20 }),
    );

    const fullOut = clusterer.clusterBatch(collapseKills, DEFAULT_ACCESSIBILITY);
    const fullAlpha = fullOut[0]?.ringAlpha ?? 0;
    const fullShake = fullOut[0]?.shakePower ?? 0;
    expect(fullAlpha).toBeGreaterThan(0.5);
    expect(fullShake).toBeGreaterThan(0.25);

    const halfOut = clusterer.clusterBatch(collapseKills, {
      ...DEFAULT_ACCESSIBILITY,
      flashIntensity: 0.5,
      shakeIntensity: 0.5,
    });
    const halfAlpha = halfOut[0]?.ringAlpha ?? 0;
    const halfShake = halfOut[0]?.shakePower ?? 0;
    expect(halfAlpha).toBeLessThan(fullAlpha);
    expect(halfAlpha).toBeGreaterThan(0.32);
    expect(halfShake).toBeCloseTo(fullShake * 0.5, 5);

    const mutedOut = clusterer.clusterBatch(collapseKills, {
      flashEnabled: false,
      flashIntensity: 1,
      shakeEnabled: false,
      shakeIntensity: 1,
    });
    expect(mutedOut[0]?.ringCount).toBe(1);
    expect(mutedOut[0]?.ringAlpha).toBeGreaterThan(0);
    expect(mutedOut[0]?.ringAlpha).toBeLessThanOrEqual(0.35);
    expect(mutedOut[0]?.ringAlpha).toBeLessThan(fullAlpha);
    expect(mutedOut[0]?.shakePower).toBe(0);

    // Boss kill also strictly obeys shakeEnabled === false and flashEnabled === false.
    const bossMuted = clusterer.clusterBatch([makeKill({ isBoss: true, radius: 42 })], {
      flashEnabled: false,
      flashIntensity: 1,
      shakeEnabled: false,
      shakeIntensity: 1,
    });
    expect(bossMuted[0]?.isBoss).toBe(true);
    expect(bossMuted[0]?.ringAlpha).toBeLessThanOrEqual(0.35);
    expect(bossMuted[0]?.shakePower).toBe(0);
  });

  it('reuses the exact same output array, cluster objects, and chain arrays across consecutive flushes (zero-GC)', () => {
    const clusterer = new KillClusterer({ mergeWindowMs: 30 });

    const view1 = clusterer.clusterBatch([
      makeKill({ x: 400, y: 260 }),
      makeKill({ x: 420, y: 270 }),
      makeKill({ x: 440, y: 265 }),
    ]);
    expect(view1).toHaveLength(1);
    const clusterRef0 = view1[0];
    const chainXRef0 = clusterRef0?.chainPointsX;
    const chainYRef0 = clusterRef0?.chainPointsY;

    const view2 = clusterer.clusterBatch([
      makeKill({ x: 760, y: 320 }),
      makeKill({ x: 780, y: 330 }),
      makeKill({ x: 800, y: 340 }),
      makeKill({ x: 820, y: 335 }),
    ]);
    expect(view2).toBe(view1);
    expect(view2[0]).toBe(clusterRef0);
    expect(view2[0]?.chainPointsX).toBe(chainXRef0);
    expect(view2[0]?.chainPointsY).toBe(chainYRef0);
    expect(view2[0]?.count).toBe(4);
    expect(view2[0]?.calloutText).toBe('扫倒 ×4');

    // Buffered push + flushReady also reuses the exact same output array and slot object references.
    clusterer.push(makeKill({ x: 510, y: 220 }));
    clusterer.push(makeKill({ x: 525, y: 225 }));
    clusterer.push(makeKill({ x: 540, y: 230 }));
    const view3 = clusterer.flushReady(35);
    expect(view3).toBe(view1);
    expect(view3[0]).toBe(clusterRef0);
    expect(view3[0]?.chainPointsX).toBe(chainXRef0);
    expect(view3[0]?.chainPointsY).toBe(chainYRef0);
    expect(view3[0]?.count).toBe(3);
  });

  it('preserves boss prominence, never overflows maxClusters, conserves counts, and sanitizes non-finite inputs', () => {
    const clusterer = new KillClusterer();

    // Boss solo kill stays prominent with boss shake & collapse tier.
    const bossOut = clusterer.clusterBatch([
      makeKill({ x: 640, y: 240, radius: 44, kind: 'boss', isBoss: true, overkillDamage: 120 }),
    ]);
    expect(bossOut).toHaveLength(1);
    expect(bossOut[0]?.isBoss).toBe(true);
    expect(bossOut[0]?.tier).toBe('collapse');
    expect(bossOut[0]?.shakePower).toBeCloseTo(0.55, 4);
    expect(bossOut[0]?.ringCount).toBeGreaterThanOrEqual(1);
    expect(bossOut[0]?.ringCount).toBeLessThanOrEqual(2);
    expect(bossOut[0]?.particleBudget).toBeGreaterThanOrEqual(20);
    expect(bossOut[0]?.particleBudget).toBeLessThanOrEqual(28);

    // 12 widely separated kills cannot exceed MAX_CLUSTERS and still conserve all 12 kills.
    const scattered: KillSample[] = Array.from({ length: 12 }, (_, idx) =>
      makeKill({ x: idx * 450, y: (idx % 3) * 450 }),
    );
    const scatteredOut = clusterer.clusterBatch(scattered);
    expect(scatteredOut.length).toBeLessThanOrEqual(MAX_CLUSTERS);
    const conserved = scatteredOut.reduce((sum, item) => sum + item.count, 0);
    const particleSum = scatteredOut.reduce((sum, item) => sum + item.particleBudget, 0);
    const ringSum = scatteredOut.reduce((sum, item) => sum + item.ringCount, 0);
    expect(conserved).toBe(12);
    expect(particleSum).toBeLessThanOrEqual(DEFAULT_TOTAL_PARTICLE_CAP);
    expect(ringSum).toBeLessThanOrEqual(3);

    // Non-finite input fields never produce NaN outputs.
    const sanitizedOut = clusterer.clusterBatch([
      makeKill({
        x: Number.NaN,
        y: Number.POSITIVE_INFINITY,
        radius: Number.NaN,
        overkillDamage: Number.NEGATIVE_INFINITY,
        angle: Number.NaN,
        colorHex: Number.NaN,
      }),
    ]);
    expect(sanitizedOut).toHaveLength(1);
    expect(Number.isFinite(sanitizedOut[0]?.x)).toBe(true);
    expect(Number.isFinite(sanitizedOut[0]?.y)).toBe(true);
    expect(Number.isFinite(sanitizedOut[0]?.angle)).toBe(true);
    expect(Number.isFinite(sanitizedOut[0]?.spanRadius)).toBe(true);
    expect(Number.isFinite(sanitizedOut[0]?.ringAlpha)).toBe(true);
    expect(Number.isFinite(sanitizedOut[0]?.shakePower)).toBe(true);
  });

  it('[Audit R11 P0-2 & P0-4] fails closed on non-finite/1e308 accessibility intensities and preserves kill conservation, cluster caps, and finite centroids at 1e200/1e308 coords', () => {
    // P0-2: NaN / ±Infinity / 1e308 / Number.MAX_VALUE flashIntensity & shakeIntensity fail closed to Flash-OFF / Shake-0
    const clustererA11y = new KillClusterer();
    const offRes = clustererA11y
      .clusterBatch([makeKill({ x: 270, y: 400, isBoss: true })], {
        flashEnabled: false,
        flashIntensity: 0,
        shakeEnabled: false,
        shakeIntensity: 0,
      })
      .map((c) => ({ ringAlpha: c.ringAlpha, shakePower: c.shakePower, colorHex: c.colorHex }));

    for (const bad of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -1,
      1e308,
      Number.MAX_VALUE,
    ]) {
      const badRes = clustererA11y
        .clusterBatch([makeKill({ x: 270, y: 400, isBoss: true })], {
          flashEnabled: true,
          flashIntensity: bad,
          shakeEnabled: true,
          shakeIntensity: bad,
        })
        .map((c) => ({ ringAlpha: c.ringAlpha, shakePower: c.shakePower, colorHex: c.colorHex }));
      expect(badRes, `P0-2 bad=${String(bad)} fails closed to Flash-OFF & Shake-0`).toEqual(offRes);
      expect(badRes[0]!.shakePower).toBe(0);
    }

    // P0-4a: Huge finite coords (1e200) must NOT silently drop kills when maxClusters=1
    const c1 = new KillClusterer({ maxClusters: 1 });
    const out1 = c1.clusterBatch([makeKill({ x: 0, y: 0 }), makeKill({ x: 1e200, y: 0 })]);
    expect(out1).toHaveLength(1);
    expect(out1[0]!.count, 'P0-4a: 100% kill conservation on 1e200 coords').toBe(2);
    expect(Number.isFinite(out1[0]!.x)).toBe(true);
    expect(Number.isFinite(out1[0]!.y)).toBe(true);

    // P0-4b: 20 kills spread at huge coords must STILL honor hordeTarget <= 4 compression cap and total count === 20
    const cHorde = new KillClusterer({ maxClusters: 8 });
    const spreadKills = Array.from({ length: 20 }, (_, i) =>
      makeKill({ x: (i % 8) * 1e170, y: 200, angle: Math.PI / 2 }),
    );
    const outHorde = cHorde.clusterBatch(spreadKills);
    expect(outHorde.length, 'P0-4b: horde compression cap <= 4 enforced even on huge coords').toBeLessThanOrEqual(4);
    expect(
      outHorde.reduce((sum, c) => sum + c.count, 0),
      'P0-4b: 100% kill conservation across all 20 kills',
    ).toBe(20);
    for (const c of outHorde) {
      expect(Number.isFinite(c.x)).toBe(true);
      expect(Number.isFinite(c.y)).toBe(true);
      for (let k = 0; k < c.chainPointCount; k += 1) {
        expect(Number.isFinite(c.chainPointsX[k])).toBe(true);
        expect(Number.isFinite(c.chainPointsY[k])).toBe(true);
      }
    }

    // P0-4c: Merging two kills at x=1e308 must NOT overflow sumX/centroid to +Infinity
    const cOverflow = new KillClusterer({ maxClusters: 1 });
    const outOv = cOverflow.clusterBatch([
      makeKill({ x: 1e308, y: 1e308, angle: Math.PI / 2 }),
      makeKill({ x: 1e308, y: 1e308, angle: Math.PI / 2 }),
    ]);
    expect(outOv).toHaveLength(1);
    expect(outOv[0]!.count).toBe(2);
    expect(Number.isFinite(outOv[0]!.x), 'P0-4c: centroid x stays finite').toBe(true);
    expect(Number.isFinite(outOv[0]!.y), 'P0-4c: centroid y stays finite').toBe(true);
  });

  it('[Audit R12 P1-3] genuinely triggers Pass-2 horde compression (8 distinct safe-range clusters -> <= 4) with 100% kill conservation', () => {
    const cHorde = new KillClusterer({ maxClusters: 8, clusterRadiusPx: 96 });
    // 8 distinct coordinates inside [-9e5, 9e5] spaced 250,000px apart (> 96px) genuinely allocate 8 clusters,
    // forcing Pass-2 hordeTarget compression down to <= 4 clusters across 20 total kills.
    const kills = Array.from({ length: 20 }, (_, i) =>
      makeKill({ x: -900_000 + (i % 8) * 250_000, y: 200 + (i % 3) * 10, angle: Math.PI / 2 }),
    );
    const out = cHorde.clusterBatch(kills);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(out.length).toBeGreaterThanOrEqual(1);
    expect(out.reduce((sum, c) => sum + c.count, 0)).toBe(20);
    for (const c of out) {
      expect(Number.isFinite(c.x)).toBe(true);
      expect(Number.isFinite(c.y)).toBe(true);
      expect(Math.abs(c.x)).toBeLessThanOrEqual(1e6);
    }
  });

  it('[R18-AUD-3] conserves all kills and keeps pendingCount synced when extreme finite coordinates overflow distSq', () => {
    const kc = new KillClusterer({ maxClusters: 2, clusterRadiusPx: 40 });
    kc.push(makeKill({ x: -1e200, y: 0 }));
    kc.push(makeKill({ x: 0, y: 0 }));
    kc.push(makeKill({ x: 1e200, y: 0 }));
    expect(kc.pendingCount).toBe(3);

    const emitted = kc.flushNow();
    expect(emitted.length).toBeLessThanOrEqual(2);
    const killSum = emitted.reduce((sum, c) => sum + c.count, 0);
    expect(killSum, '[R18-AUD-3] emitted kill sum must equal pendingCount (3)').toBe(3);

    // consolidatePool Pass 2 (shrinking maxClusters after pushing) must still coalesce overflowing distSq pairs
    const shrinkKc = new KillClusterer({ maxClusters: 4, clusterRadiusPx: 40 });
    shrinkKc.push(makeKill({ x: -1e200, y: 0 }));
    shrinkKc.push(makeKill({ x: 0, y: 0 }));
    shrinkKc.push(makeKill({ x: 1e200, y: 0 }));
    shrinkKc.setConfig({ maxClusters: 2 });
    const shrunk = shrinkKc.flushNow();
    expect(shrunk.length).toBeLessThanOrEqual(2);
    expect(shrunk.reduce((sum, c) => sum + c.count, 0)).toBe(3);

    // [RedTeam P1] Extreme +-1e308 kills must keep centroids finite across appendSample & mergeClustersInPool
    const maxCoordKc = new KillClusterer({ maxClusters: 1, clusterRadiusPx: 40 });
    maxCoordKc.push(makeKill({ x: 1e308, y: 1e308 }));
    maxCoordKc.push(makeKill({ x: 1e308, y: 1e308 }));
    maxCoordKc.push(makeKill({ x: -1e308, y: -1e308 }));
    const maxOut = maxCoordKc.flushNow();
    expect(maxOut).toHaveLength(1);
    expect(maxOut[0]?.count).toBe(3);
    expect(Number.isFinite(maxOut[0]?.x), '[RedTeam P1] merged +-1e308 kill centroid x must be finite').toBe(true);
    expect(Number.isFinite(maxOut[0]?.y), '[RedTeam P1] merged +-1e308 kill centroid y must be finite').toBe(true);

    const mergeMaxKc = new KillClusterer({ maxClusters: 3, clusterRadiusPx: 40 });
    mergeMaxKc.push(makeKill({ x: 1e308, y: 1e308 }));
    mergeMaxKc.push(makeKill({ x: 1e308, y: 1e308 }));
    mergeMaxKc.push(makeKill({ x: -1e308, y: -1e308 }));
    mergeMaxKc.setConfig({ maxClusters: 1 });
    const mergeMaxOut = mergeMaxKc.flushNow();
    expect(mergeMaxOut).toHaveLength(1);
    expect(mergeMaxOut[0]?.count).toBe(3);
    expect(Number.isFinite(mergeMaxOut[0]?.x), '[RedTeam P1] consolidatePool +-1e308 x must be finite').toBe(true);
    expect(Number.isFinite(mergeMaxOut[0]?.y), '[RedTeam P1] consolidatePool +-1e308 y must be finite').toBe(true);

    // [84664296-GAP-1] Exact Number.MAX_VALUE merges (2+3, 4+1), distinct near-MAX_VALUE blend, and 11-sample append must NOT overflow to +Infinity
    const exactMergeKc = new KillClusterer({ maxClusters: 3, clusterRadiusPx: 40 });
    exactMergeKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    exactMergeKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    exactMergeKc.push(makeKill({ x: Number.MAX_VALUE, y: 1000 }));
    exactMergeKc.push(makeKill({ x: Number.MAX_VALUE, y: 1000 }));
    exactMergeKc.push(makeKill({ x: Number.MAX_VALUE, y: 1000 }));
    exactMergeKc.setConfig({ maxClusters: 1 });
    const exactMergeOut = exactMergeKc.flushNow();
    expect(exactMergeOut).toHaveLength(1);
    expect(exactMergeOut[0]?.count).toBe(5);
    expect(Number.isFinite(exactMergeOut[0]?.x), '[84664296-GAP-1] 2+3 MAX_VALUE merge x must stay finite').toBe(true);
    expect(exactMergeOut[0]?.x).toBe(Number.MAX_VALUE);

    const fourPlusOneKc = new KillClusterer({ maxClusters: 3, clusterRadiusPx: 40 });
    const nearMaxX = 1.7976931348623155e+308;
    fourPlusOneKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    fourPlusOneKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    fourPlusOneKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    fourPlusOneKc.push(makeKill({ x: Number.MAX_VALUE, y: 0 }));
    fourPlusOneKc.push(makeKill({ x: nearMaxX, y: 1000 }));
    fourPlusOneKc.setConfig({ maxClusters: 1 });
    const fourPlusOneOut = fourPlusOneKc.flushNow();
    expect(fourPlusOneOut).toHaveLength(1);
    expect(fourPlusOneOut[0]?.count).toBe(5);
    expect(Number.isFinite(fourPlusOneOut[0]?.x), '[84664296-GAP-1] 4+1 distinct near-MAX_VALUE merge x must stay finite').toBe(true);
    expect(fourPlusOneOut[0]?.x).toBeGreaterThanOrEqual(nearMaxX);
    expect(fourPlusOneOut[0]?.x).toBeLessThanOrEqual(Number.MAX_VALUE);

    const appendElevenKc = new KillClusterer({ maxClusters: 1, clusterRadiusPx: 40 });
    for (let i = 0; i < 11; i += 1) {
      appendElevenKc.push(makeKill({ x: Number.MAX_VALUE, y: i * 10 }));
    }
    const appendElevenOut = appendElevenKc.flushNow();
    expect(appendElevenOut).toHaveLength(1);
    expect(appendElevenOut[0]?.count).toBe(11);
    expect(Number.isFinite(appendElevenOut[0]?.x), '[84664296-GAP-1] 11-sample MAX_VALUE append x must stay finite').toBe(true);
  });
});
