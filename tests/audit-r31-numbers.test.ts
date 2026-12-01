import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  DenseDamageAggregator,
  FeedbackPipeline,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
  type RenderSimEvent,
} from '../src/render/index.ts';

const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');
const FEEDBACK_PIPELINE_SRC_PATH = resolve(process.cwd(), 'src/render/feedbackPipeline.ts');

const BOSS_WARN_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const BOSS_WARN_TALL_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 820,
  orientation: 'vertical',
};

const CORR_MIN_X = 212;
const CORR_MAX_X = 328;
const CORR_MAX_Y = 584;

function overlapsCorridor(
  item: DamageNumberItem,
  minX = CORR_MIN_X,
  maxX = CORR_MAX_X,
  maxY = CORR_MAX_Y,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  if (item.y - halfH >= maxY - 1e-4) {
    return false;
  }
  return item.x + halfW > minX + 1e-4 && item.x - halfW < maxX - 1e-4;
}

describe('R31-B DamageNumbers & FeedbackPipeline Quantitative Audit Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R31-D1a · P1] bounds mid-lifetime wide aggregated plate corridor eviction <= 145px across 120 frames while preserving immediate corridor-activation eviction (Case B)', () => {
    // 1. Direct deterministic mid-lifetime expiry trigger:
    //    Below-corridor [584..782] is saturated by 4 initial wide crit plates (boxWidth ~ 203 > 162px flank).
    //    At t=350ms, 3 new wide crit plates spawn -> Fallback Pass 2 places wide plates inside corridor (y < 450).
    //    At t=720ms (new plates ageMs ~ 370ms >= 100ms), initial below-corridor plates expire ->
    //    mid-lifetime wide plates MUST NOT teleport 200-363px down into the newly-opened below-corridor band!
    const directPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261201,
      BOSS_WARN_BOUNDS,
    );
    directPool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);

    for (let i = 0; i < 4; i += 1) {
      directPool.spawn({
        x: i % 2 === 0 ? 160 : 380,
        y: 625 + Math.floor(i / 2) * 85,
        damage: 1803 + i * 17,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
    }

    const prevDirect = new Map<number, { x: number; y: number }>();
    for (const item of directPool.getActiveView()) {
      prevDirect.set(item.id, { x: item.x, y: item.y });
    }

    let maxDirectJump = 0;
    let directTeleportsOver145 = 0;
    let sawCorridorWideAtSpawn = false;

    for (let f = 0; f < 80; f += 1) {
      if (f === 21) {
        // 21 * 16.667ms = 350ms: below-corridor still occupied; spawn 3 more wide plates near top corridor
        for (let k = 0; k < 3; k += 1) {
          const spawned = directPool.spawn({
            x: 270,
            y: 340 + k * 25,
            damage: 2400 + k * 55,
            isCrit: true,
            armorMitigated: false,
            badgeSuffix: '×64',
          });
          if (spawned.boxWidth > 125 && overlapsCorridor(spawned)) {
            sawCorridorWideAtSpawn = true;
          }
          prevDirect.set(spawned.id, { x: spawned.x, y: spawned.y });
        }
      }

      directPool.update(16.667);
      const view = directPool.getActiveView();
      for (const item of view) {
        const prev = prevDirect.get(item.id);
        if (prev !== undefined) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxDirectJump) {
            maxDirectJump = jump;
          }
          if (jump > 145) {
            directTeleportsOver145 += 1;
          }
        }
        prevDirect.set(item.id, { x: item.x, y: item.y });
      }
    }

    expect(sawCorridorWideAtSpawn, 'precondition: below-corridor saturation must place a wide plate inside corridor').toBe(true);
    expect(
      directTeleportsOver145,
      `direct mid-lifetime wide plate expiry produced ${directTeleportsOver145} teleports > 145px (max=${maxDirectJump.toFixed(1)}px)`,
    ).toBe(0);
    expect(
      maxDirectJump,
      `direct mid-lifetime max single-frame jump (${maxDirectJump.toFixed(1)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);

    // 2. Realistic 120-frame DenseDamageAggregator -> DamageNumberPool BossWarn burst with active corridor:
    const aggregator = new DenseDamageAggregator({
      backpressureThreshold: 10,
      backpressureWindowMs: 210,
    });
    const burstPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true },
      20261202,
      BOSS_WARN_BOUNDS,
    );
    burstPool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);

    let prevBurst = new Map<number, { x: number; y: number; inCorridor: boolean }>();
    let burstCorridorTeleportsOver145 = 0;
    let burstStdTeleportsOver145 = 0;
    let burstVerticalTeleportsOver145 = 0;
    let burstMaxCorridorJump = 0;
    let burstMaxStdJump = 0;
    let widePlateSeen = false;

    for (let frame = 0; frame < 120; frame += 1) {
      for (let h = 0; h < 28; h += 1) {
        const idx = frame * 28 + h;
        const isCrit = h % 3 === 0;
        const x = 100 + ((idx * 67 + h * 31) % 340);
        const y = 310 + ((idx * 89 + h * 37) % 390);
        aggregator.enqueue({
          x,
          y,
          damage: isCrit ? 140 + (h % 5) * 29 : 30 + (h % 6) * 7,
          isCrit,
          armorMitigated: !isCrit && h % 5 === 0,
          revealDelayMs: isCrit ? 32 : 18,
          bounds: BOSS_WARN_BOUNDS,
        });
      }
      const totalPopups = burstPool.getActiveCount() + burstPool.getPendingCount();
      const batch = aggregator.flush(16.667, totalPopups);
      if (batch.length > 0) {
        burstPool.spawnBatch(batch, true);
      }
      burstPool.update(16.667);
      const view = burstPool.getActiveView();
      const nextBurst = new Map<number, { x: number; y: number; inCorridor: boolean }>();
      for (const item of view) {
        if (item.boxWidth > 125) {
          widePlateSeen = true;
        }
        const prev = prevBurst.get(item.id);
        if (prev !== undefined) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          const absDy = Math.abs(item.y - prev.y);
          if (prev.inCorridor) {
            if (jump > burstMaxCorridorJump) {
              burstMaxCorridorJump = jump;
            }
            if (jump > 145) {
              burstCorridorTeleportsOver145 += 1;
            }
          }
          if (item.boxWidth <= 125) {
            if (jump > burstMaxStdJump) {
              burstMaxStdJump = jump;
            }
            if (jump > 145) {
              burstStdTeleportsOver145 += 1;
            }
          }
          if (absDy > 145) {
            burstVerticalTeleportsOver145 += 1;
          }
        }
        nextBurst.set(item.id, { x: item.x, y: item.y, inCorridor: overlapsCorridor(item) });
      }
      prevBurst = nextBurst;
    }

    expect(widePlateSeen, 'precondition: dense BossWarn burst must emit wide aggregated plates').toBe(true);
    expect(
      burstCorridorTeleportsOver145,
      `120-frame BossWarn burst had ${burstCorridorTeleportsOver145} mid-lifetime corridor-eviction teleports > 145px (max=${burstMaxCorridorJump.toFixed(1)}px)`,
    ).toBe(0);
    expect(
      burstStdTeleportsOver145,
      `120-frame BossWarn burst had ${burstStdTeleportsOver145} standard popup teleports > 145px (max=${burstMaxStdJump.toFixed(1)}px)`,
    ).toBe(0);
    expect(
      burstVerticalTeleportsOver145,
      `120-frame BossWarn burst had ${burstVerticalTeleportsOver145} vertical teleports > 145px`,
    ).toBe(0);

    // 3. Preserve audit-r29-perf Case B: wide plate already mid-flight when Boss corridor activates
    //    must STILL evict cleanly below corridorMaxY=584 on the immediate activation frame!
    const caseBPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261131,
      { left: 50, right: 490, top: 118, bottom: 820, orientation: 'vertical' },
    );
    const midFlight = caseBPool.spawn({
      x: 270,
      y: 420,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    expect(midFlight.y).toBeLessThan(CORR_MAX_Y);
    caseBPool.setCorridorExclusion(202, 338, CORR_MAX_Y);
    for (let f = 0; f < 10; f += 1) {
      caseBPool.update(16.67);
      const view = caseBPool.getActiveView();
      expect(view).toHaveLength(1);
      expect(view[0]!.y - view[0]!.boxHeight * 0.5).toBeGreaterThanOrEqual(CORR_MAX_Y - 1e-4);
    }
  });

  it('[R31-D1b · P1] relocates standard and armored popups out of active Boss Warning corridor into empty below-corridor zone when flanks are full', () => {
    const runBelowFallbackCase = (label: string, armorMitigated: boolean): void => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261203,
        BOSS_WARN_TALL_BOUNDS,
      );

      // Occupy BOTH flanks [50..212] and [328..490] densely from y=330..542 (2 columns x 5 rows per flank = 20 blockers),
      // while leaving below-corridor y=584..820 100% empty!
      const leftCols = [92, 166];
      const rightCols = [374, 448];
      for (let row = 0; row < 5; row += 1) {
        const y = 330 + row * 53; // 330, 383, 436, 489, 542
        for (const x of leftCols) {
          pool.spawn({ x, y, damage: 45 + row, isCrit: false, armorMitigated: false });
        }
        for (const x of rightCols) {
          pool.spawn({ x, y, damage: 55 + row, isCrit: false, armorMitigated: false });
        }
      }

      // Place target popup inside corridor at (258, 474), ~132px above floorY=606 (<= 140px MAX_CORRIDOR_EVICT_DIST)
      const trapped = pool.spawn({
        x: 258,
        y: 474,
        damage: armorMitigated ? 18 : 64,
        isCrit: false,
        armorMitigated,
      });
      expect(overlapsCorridor(trapped), `${label}: precondition popup starts inside corridor`).toBe(true);

      // Activate Boss Warning corridor [212..328], maxY=584 -> flanks are full, below-corridor is empty!
      pool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);

      let prevPos = { x: trapped.x, y: trapped.y };
      let trappedFrames = 0;
      let maxJump = 0;

      for (let f = 0; f < 12; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `${label} frame ${f} must have 0 overlaps`).toBe(0);
        const cur = view.find((it) => it.id === trapped.id);
        expect(cur, `${label} frame ${f} target popup still active`).toBeDefined();
        const jump = Math.hypot(cur!.x - prevPos.x, cur!.y - prevPos.y);
        if (jump > maxJump) {
          maxJump = jump;
        }
        if (overlapsCorridor(cur!)) {
          trappedFrames += 1;
        }
        prevPos = { x: cur!.x, y: cur!.y };
      }

      expect(
        trappedFrames,
        `${label}: popup at (258, 474) must relocate below corridorMaxY=${CORR_MAX_Y} instead of lingering trapped for ${trappedFrames}/12 frames`,
      ).toBe(0);
      expect(
        prevPos.y,
        `${label}: popup should end up below corridorMaxY=${CORR_MAX_Y} (got y=${prevPos.y.toFixed(1)})`,
      ).toBeGreaterThanOrEqual(CORR_MAX_Y);
      expect(
        maxJump,
        `${label}: below-corridor relocation jump (${maxJump.toFixed(1)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    };

    runBelowFallbackCase('normal popup', false);
    runBelowFallbackCase('armored popup', true);
  });

  it('[R31-D1c · P1] eliminates multi-frame overlap thrashing and corridor-wall ping-pong in dense 28-popup BossWarn bursts', () => {
    const runDense28Burst = (
      label: string,
      setup: (pool: DamageNumberPool) => void,
    ): void => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20261205,
        BOSS_WARN_BOUNDS,
      );
      pool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);
      setup(pool);

      let prevPos = new Map<number, { x: number; y: number }>();
      const prevInCorr = new Map<number, boolean>();
      const transitionsById = new Map<number, number>();
      for (const item of pool.getActiveView()) {
        prevPos.set(item.id, { x: item.x, y: item.y });
        prevInCorr.set(item.id, overlapsCorridor(item));
        transitionsById.set(item.id, 0);
      }

      const overlapHistory: number[] = [];
      const corrCounts: number[] = [];
      let maxConsecutiveOverlaps = 0;
      let currentConsecutive = 0;
      let maxStdJump = 0;
      let pingPongJumpsOver120 = 0;

      for (let f = 0; f < 30; f += 1) {
        pool.update(16.667);
        const view = pool.getActiveView();
        const ov = countDamageNumberOverlaps(view);
        overlapHistory.push(ov);
        let inCorrNow = 0;
        for (const it of view) {
          if (overlapsCorridor(it)) inCorrNow += 1;
        }
        corrCounts.push(inCorrNow);
        if (ov > 0) {
          currentConsecutive += 1;
          if (currentConsecutive > maxConsecutiveOverlaps) {
            maxConsecutiveOverlaps = currentConsecutive;
          }
        } else {
          currentConsecutive = 0;
        }

        const nextPos = new Map<number, { x: number; y: number }>();
        for (const item of view) {
          const inCorr = overlapsCorridor(item);
          const wasInCorr = prevInCorr.get(item.id);
          if (wasInCorr !== undefined && wasInCorr !== inCorr) {
            transitionsById.set(item.id, (transitionsById.get(item.id) ?? 0) + 1);
          }
          prevInCorr.set(item.id, inCorr);

          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
            if (item.boxWidth <= 125 && jump > maxStdJump) {
              maxStdJump = jump;
            }
            if (f >= 2 && jump > 120 && (transitionsById.get(item.id) ?? 0) >= 2) {
              pingPongJumpsOver120 += 1;
            }
          }
          nextPos.set(item.id, { x: item.x, y: item.y });
        }
        prevPos = nextPos;
      }

      let pingPongPopups = 0;
      for (const count of transitionsById.values()) {
        if (count >= 2) {
          pingPongPopups += 1;
        }
      }
      const maxOverlapsAfterSettle = Math.max(...overlapHistory.slice(2));

      expect(
        maxConsecutiveOverlaps,
        `${label}: consecutive overlap frames (${maxConsecutiveOverlaps}, history=[${overlapHistory.join(',')}], inCorr=[${corrCounts.join(',')}]) must converge rapidly (<= 2)`,
      ).toBeLessThanOrEqual(2);
      expect(
        maxOverlapsAfterSettle,
        `${label}: overlaps after frame 2 must settle to 0 (history=[${overlapHistory.join(',')}])`,
      ).toBe(0);
      expect(
        pingPongPopups,
        `${label}: ${pingPongPopups} popups ping-ponged across corridor wall (>= 2 crossings, history=[${overlapHistory.join(',')}])`,
      ).toBe(0);
      expect(
        pingPongJumpsOver120,
        `${label}: ${pingPongJumpsOver120} corridor ping-pong jumps > 120px`,
      ).toBe(0);
      expect(
        maxStdJump,
        `${label}: standard popup max jump (${maxStdJump.toFixed(1)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    };

    // Scenario A: 28 popups (2 crits `240` + 26 agg std `165×4`, boxWidth ~ 109-112px ->
    // 1 col/flank = max 20 on flanks, while full 440px road easily fits 3 columns = 30+ slots!)
    // converging via handoff under BossWarn top=294, corridor [212..328, maxY=584].
    runDense28Burst('28-popup aggregated BossWarn handoff burst converging into saturated flanks', (pool) => {
      pool.setConfig({ jitterX: 0, jitterY: 0, handoffEnabled: true });
      const batch: DamageNumberSpawnParams[] = [];
      for (let i = 0; i < 28; i += 1) {
        const isCrit = i < 2;
        const isArmored = !isCrit && i % 4 === 0;
        batch.push({
          x: 110 + (i % 4) * 105,
          y: 325 + Math.floor(i / 4) * 58,
          damage: isCrit ? 240 + i * 23 : isArmored ? 110 + i * 3 : 165 + i * 5,
          isCrit,
          armorMitigated: isArmored,
          badgeSuffix: isCrit ? undefined : '×4',
          targetId: `agg-${i}`,
          entityX: 110 + (i % 4) * 105,
          entityY: 365 + Math.floor(i / 4) * 58,
          entityRadius: 16,
          revealDelayMs: 16,
        });
      }
      pool.spawnBatch(batch, true);
      pool.syncTargetPositions((id) => {
        const idx = Number(id.slice(4));
        return {
          x: 140 + (idx % 4) * 85,
          y: 345 + Math.floor(idx / 4) * 44,
        };
      });
    });

    // Scenario B: 28 popups (3 crits `240` + 25 agg std `180×4`) spawned directly at center lane
    // under BossWarn top=294, corridor [212..328, maxY=584].
    runDense28Burst('28-popup aggregated BossWarn center burst (3 crits + 25 agg std)', (pool) => {
      pool.setConfig({ jitterX: 0, jitterY: 0, handoffEnabled: false });
      for (let i = 0; i < 28; i += 1) {
        const isCrit = i < 3;
        const isArmored = !isCrit && i % 5 === 0;
        pool.spawn({
          x: 270,
          y: 330 + (i % 7) * 38,
          damage: isCrit ? 240 + i * 31 : isArmored ? 120 + i * 3 : 180 + i * 7,
          isCrit,
          armorMitigated: isArmored,
          badgeSuffix: isCrit ? undefined : '×4',
        });
      }
    });
  });

  it('[R31-D3 · P2] eliminates Map.keys() iterator GC in targetComboMap LRU eviction and Set iterator GC in FeedbackPipeline kill batches', () => {
    // 1. Source guards: zero .keys().next() in damageNumbers.ts and zero `for (... of killedInBatch)` in feedbackPipeline.ts
    const dnSrc = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    const fpSrc = readFileSync(FEEDBACK_PIPELINE_SRC_PATH, 'utf8');
    expect(dnSrc.includes('targetComboMap.keys()'), 'damageNumbers.ts must not allocate MapIterator via targetComboMap.keys()').toBe(false);
    expect(
      /for\s*\([^)]*\bof\s+killedInBatch\b/.test(fpSrc),
      'feedbackPipeline.ts must iterate preallocated killedIdsArrayScratch by index rather than allocating a SetIterator',
    ).toBe(false);

    // 2. Runtime zero-GC check: 200 distinct targets hit within 520ms in DamageNumberPool
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261206,
      BOSS_WARN_BOUNDS,
    );
    const internal = pool as unknown as {
      targetComboMap: Map<string, { count: number; lastSpawnTimeMs: number; dirX: 1 | -1 }>;
    };

    const mapKeysSpy = vi.spyOn(Map.prototype, 'keys');
    const mapIterSpy = vi.spyOn(Map.prototype, Symbol.iterator);
    const mapEntriesSpy = vi.spyOn(Map.prototype, 'entries');
    const mapValuesSpy = vi.spyOn(Map.prototype, 'values');

    const initial128Refs = new Set<object>();
    for (let f = 0; f < 20; f += 1) {
      for (let k = 0; k < 10; k += 1) {
        const idx = f * 10 + k;
        const targetId = `r31-target-${idx}`;
        pool.spawn({
          x: 100 + (idx % 8) * 45,
          y: 350 + (idx % 5) * 60,
          damage: 35 + (idx % 12),
          isCrit: false,
          armorMitigated: false,
          targetId,
        });
        expect(internal.targetComboMap.size).toBeLessThanOrEqual(128);
        if (idx < 128) {
          const ref = internal.targetComboMap.get(targetId);
          expect(ref).toBeDefined();
          initial128Refs.add(ref!);
        } else {
          // Targets 128..199 must recycle pooled TargetComboEntry objects evicted from 0..71!
          const reused = internal.targetComboMap.get(targetId);
          expect(reused).toBeDefined();
          expect(
            initial128Refs.has(reused!),
            `${targetId} must reuse a pooled TargetComboEntry object`,
          ).toBe(true);
        }
      }
      // 20 * 16.67ms = 333ms < 520ms COMBO_WINDOW_MS -> forces LRU eviction on targets 128..199!
      pool.update(16.67);
    }

    expect(mapKeysSpy, '200-target LRU eviction must make 0 Map.prototype.keys() calls').toHaveBeenCalledTimes(0);
    expect(mapIterSpy, '200-target LRU eviction must make 0 Map[Symbol.iterator] calls').toHaveBeenCalledTimes(0);
    expect(mapEntriesSpy, '200-target LRU eviction must make 0 Map.prototype.entries() calls').toHaveBeenCalledTimes(0);
    expect(mapValuesSpy, '200-target LRU eviction must make 0 Map.prototype.values() calls').toHaveBeenCalledTimes(0);
    expect(internal.targetComboMap.size).toBeLessThanOrEqual(128);

    // Recent target still retains accurate combo chaining (comboIndex = 1 on second hit)
    const followUp = pool.spawn({
      x: 200,
      y: 420,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r31-target-199',
    });
    expect(followUp.comboIndex).toBe(1);

    // 3. Runtime zero-GC check: FeedbackPipeline 60 kill batches with 0 Set iterator allocations
    const pipeline = new FeedbackPipeline({
      roadBounds: BOSS_WARN_BOUNDS,
      seed: 20261207,
    });

    const setIterSpy = vi.spyOn(Set.prototype, Symbol.iterator);
    const setValuesSpy = vi.spyOn(Set.prototype, 'values');
    const setKeysSpy = vi.spyOn(Set.prototype, 'keys');
    const setEntriesSpy = vi.spyOn(Set.prototype, 'entries');

    const stepScratch = {
      frozen: false,
      effectiveDtMs: 0,
      shakeOffset: { offsetX: 0, offsetY: 0, rotationRad: 0 },
    };

    for (let batchIdx = 0; batchIdx < 60; batchIdx += 1) {
      const deadA = `dead-a-${batchIdx}`;
      const deadB = `dead-b-${batchIdx}`;
      const survivor = `alive-${batchIdx}`;
      const events: RenderSimEvent[] = [
        {
          type: 'hit',
          targetId: deadA,
          x: 200,
          y: 420,
          damage: 60,
          shieldDamage: 0,
          hpDamage: 60,
          isCrit: false,
          armorMitigated: false,
          hardness: 0.2,
          angle: -Math.PI / 2,
          piercedCount: 0,
        },
        {
          type: 'hit',
          targetId: survivor,
          x: 320,
          y: 440,
          damage: 38,
          shieldDamage: 0,
          hpDamage: 38,
          isCrit: false,
          armorMitigated: false,
          hardness: 0.2,
          angle: -Math.PI / 2,
          piercedCount: 0,
        },
        {
          type: 'kill',
          targetId: deadA,
          kind: 'crawler',
          x: 200,
          y: 420,
          radius: 16,
          angle: -Math.PI / 2,
          overkillDamage: 0,
          isSplit: false,
          isBoss: false,
        },
        // Duplicate kill for same targetId in one batch must stay deduplicated & clean
        {
          type: 'kill',
          targetId: deadA,
          kind: 'crawler',
          x: 200,
          y: 420,
          radius: 16,
          angle: -Math.PI / 2,
          overkillDamage: 0,
          isSplit: false,
          isBoss: false,
        },
        {
          type: 'kill',
          targetId: deadB,
          kind: 'armored',
          x: 260,
          y: 400,
          radius: 22,
          angle: -Math.PI / 2,
          overkillDamage: 12,
          isSplit: false,
          isBoss: batchIdx % 15 === 0,
        },
      ];

      pipeline.ingest(events);

      // Identical kill feedback behavior: killed targets have hitFlash cleared, survivor retains active hitFlash
      expect(pipeline.hitFlash.getFlashState(deadA, DEFAULT_ACCESSIBILITY).active).toBe(false);
      expect(pipeline.hitFlash.getFlashState(deadB, DEFAULT_ACCESSIBILITY).active).toBe(false);
      expect(pipeline.hitFlash.getFlashState(survivor, DEFAULT_ACCESSIBILITY).active).toBe(true);

      pipeline.stepInto(16.67, stepScratch);
    }

    expect(setIterSpy, '60 kill batches must make 0 Set[Symbol.iterator] calls').toHaveBeenCalledTimes(0);
    expect(setValuesSpy, '60 kill batches must make 0 Set.prototype.values() calls').toHaveBeenCalledTimes(0);
    expect(setKeysSpy, '60 kill batches must make 0 Set.prototype.keys() calls').toHaveBeenCalledTimes(0);
    expect(setEntriesSpy, '60 kill batches must make 0 Set.prototype.entries() calls').toHaveBeenCalledTimes(0);
  });

  it('[Core R31-D1 · P2] eliminates 0.5px 30Hz vertical jitter on stacked below-corridor popups by aligning applyCorridorBoundsToRect floorY with update()', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261208,
      BOSS_WARN_BOUNDS,
    );
    pool.setCorridorExclusion(202, 338, CORR_MAX_Y);

    // Spawn two stacked wide crits below corridorMaxY=584 (wide1 pins at floorY=623.0, wide2 rises from below into wide1)
    const wide1 = pool.spawn({
      x: 270,
      y: 340,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
    });
    const wide2 = pool.spawn({
      x: 270,
      y: 706,
      damage: 9999,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×128',
    });

    const ySeries1: number[] = [];
    let signFlips1 = 0;
    let prevY1 = wide1.y;
    let prevDir1 = 0;

    for (let f = 0; f < 30; f += 1) {
      pool.update(16.667);
      const view = pool.getActiveView();
      expect(view).toHaveLength(2);
      expect(countDamageNumberOverlaps(view), `frame ${f} must have 0 overlaps`).toBe(0);
      const cur1 = view.find((it) => it.id === wide1.id)!;
      const cur2 = view.find((it) => it.id === wide2.id)!;
      expect(cur1.y - cur1.boxHeight * 0.5).toBeGreaterThanOrEqual(CORR_MAX_Y - 1e-4);
      expect(cur2.y - cur2.boxHeight * 0.5).toBeGreaterThanOrEqual(CORR_MAX_Y - 1e-4);
      const dy = cur1.y - prevY1;
      const dir = Math.abs(dy) > 1e-4 ? (dy > 0 ? 1 : -1) : 0;
      if (dir !== 0 && prevDir1 !== 0 && dir !== prevDir1) {
        signFlips1 += 1;
      }
      if (dir !== 0) {
        prevDir1 = dir;
      }
      prevY1 = cur1.y;
      ySeries1.push(Number(cur1.y.toFixed(3)));
    }

    expect(
      signFlips1,
      `stacked below-corridor wide crit must not jitter ±0.5px vertically (signFlips=${signFlips1}, y=[${ySeries1.slice(0, 12).join(',')}])`,
    ).toBe(0);
  });

  it('[Core R31-D2 & R31-D3b · P2] converges 64-popup dense corridor seeds to 0 overlaps with maxFailsAfterMoveInSweep=2 and eliminates getActiveView() array resize churn', () => {
    // 1. Source invariants for maxFailsAfterMoveInSweep=2 and index-write getActiveView()
    const dnSrc = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    expect(dnSrc.includes('const maxFailsAfterMoveInSweep = 2;')).toBe(true);
    const viewStart = dnSrc.indexOf('getActiveView(): readonly DamageNumberItem[]');
    expect(viewStart).toBeGreaterThan(-1);
    const viewBody = dnSrc.slice(viewStart, dnSrc.indexOf('getPendingCritSlashesView(', viewStart));
    expect(viewBody.includes('out.length = 0;'), 'getActiveView must avoid resetting out.length = 0 every frame').toBe(false);
    expect(viewBody.includes('out.push('), 'getActiveView must write by index instead of out.push()').toBe(false);
    expect(viewBody.includes('out[outLen] = item;')).toBe(true);

    // 2. Runtime: 60 steady-state frames make 0 Array.prototype.push calls on activeViewScratch and truncate cleanly on shrink
    const viewPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261209,
      BOSS_WARN_TALL_BOUNDS,
    );
    for (let i = 0; i < 16; i += 1) {
      viewPool.spawn({
        x: 90 + (i % 4) * 110,
        y: 340 + Math.floor(i / 4) * 90,
        damage: 40 + i,
        isCrit: false,
        armorMitigated: i % 4 === 0,
      });
    }
    const warmView = viewPool.getActiveView();
    expect(warmView).toHaveLength(16);

    const pushSpy = vi.spyOn(warmView as DamageNumberItem[], 'push');
    for (let f = 0; f < 20; f += 1) {
      viewPool.update(16.667);
      const view = viewPool.getActiveView();
      expect(view).toBe(warmView);
      expect(view).toHaveLength(16);
    }
    expect(pushSpy, 'steady-state getActiveView() must make 0 push() calls on activeViewScratch').toHaveBeenCalledTimes(0);

    // Armored popups expire at 540ms (4 popups) -> activeViewScratch truncates cleanly from 16 -> 12 -> 0
    for (let f = 0; f < 16; f += 1) {
      viewPool.update(16.667);
    }
    expect(viewPool.getActiveView()).toHaveLength(12);
    viewPool.clear();
    expect(viewPool.getActiveView()).toHaveLength(0);
    expect(pushSpy).toHaveBeenCalledTimes(0);

    // 3. Multi-seed 64-popup dense corridor convergence check (0 overlaps on every single frame)
    for (const seed of [20261130, 20261201, 20261209]) {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        seed,
        { left: 50, right: 490, top: 118, bottom: 820, orientation: 'vertical' },
      );
      const batch: DamageNumberSpawnParams[] = [];
      for (let i = 0; i < 64; i += 1) {
        const isCrit = i < 4;
        const isArmored = !isCrit && i % 4 === 0;
        const x = 90 + (i % 8) * 50;
        const y = 160 + Math.floor(i / 8) * 76;
        batch.push({
          x,
          y,
          damage: isCrit ? 240 + i * 19 : isArmored ? 14 + (i % 9) : 42 + (i % 45),
          isCrit,
          armorMitigated: isArmored,
          badgeSuffix: isCrit ? '×2' : undefined,
          targetId: `s${seed}-${i}`,
          entityX: x,
          entityY: y + 36,
          entityRadius: 16,
          revealDelayMs: 16,
        });
      }
      pool.spawnBatch(batch, true);
      pool.syncTargetPositions((id) => {
        const i = Number(id.slice(id.indexOf('-') + 1));
        return {
          x: (i & 1) === 0 ? 88 : 452,
          y: 170 + ((i >> 1) % 16) * 34,
        };
      });
      pool.setCorridorExclusion(120, 420, 620);

      for (let f = 0; f < 15; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(view).toHaveLength(64);
        expect(
          countDamageNumberOverlaps(view),
          `seed=${seed} frame=${f} dense 64-popup corridor must have 0 overlaps`,
        ).toBe(0);
      }
    }
  });

  it('[R31-D1a · R1 Review P1/P2] never leaves corridorJustActivated stale across empty/pending transitions or re-arms it on active corridor bounds updates', () => {
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;

    const pending4: DamageNumberSpawnParams[] = [];
    for (let i = 0; i < 4; i += 1) {
      pending4.push({
        x: 270,
        y: 620 + i * 42,
        damage: 1800 + i,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×48',
        revealDelayMs: 32,
      });
    }
    const w5Params: DamageNumberSpawnParams = {
      x: 270,
      y: 340,
      damage: 2500,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×64',
      revealDelayMs: 0,
    };

    // Mechanism 1 (P1 — isolates resolveActiveCollisions() activeLen===0 clear via pending-only transition):
    // When only a pending slot (revealDelayMs > 0) exists at corridor activation, hasActiveSlot() stays true
    // so update() does not expire/clear the flag; ONLY resolveActiveCollisions() clearing corridorJustActivated
    // BEFORE its activeLen===0 early return prevents a subsequent deferred spawnBatch() wide plate from
    // inheriting allowUnboundedWide and teleporting down to y ~ 624.5 (>= corrMaxY).
    const pendingTransPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261210,
      BOSS_WARN_TALL_BOUNDS,
    );
    pendingTransPool.spawn({
      x: 110,
      y: 340,
      damage: 18,
      isCrit: false,
      armorMitigated: true,
      revealDelayMs: 64,
    });
    pendingTransPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    expect(pendingTransPool.getActiveView()).toHaveLength(0);

    // Deferred batch matching AshtideScene.ts:7090 (skipSnapshot=true): 4 pending below-corridor wide plates
    // + 1 immediately revealed wide plate inside the active corridor.
    pendingTransPool.spawnBatch([...pending4, w5Params], true);
    pendingTransPool.update(16.67);
    const afterPendingView = pendingTransPool.getActiveView();
    expect(afterPendingView).toHaveLength(1);
    expect(
      afterPendingView[0]!.y,
      `pending-only transition must clear corridorJustActivated in resolveActiveCollisions() so W5 stays high in corridor (got y=${afterPendingView[0]!.y.toFixed(1)})`,
    ).toBeLessThan(corrMaxY - 100);

    // Mechanism 2 (P1 — isolates update() expiry clear without intervening getActiveView() or flushCollisions()):
    // Expiring the last active slot in update() followed directly by deferred spawnBatch([...pending4, w5Params], true)
    // skips resolveActiveCollisions() until after w5Params is already active and revealed; ONLY update()'s
    // `if (!this.hasActiveSlot()) this.corridorJustActivated = false` prevents the 210px+ teleport to y ~ 624.5.
    const headlessPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261211,
      BOSS_WARN_TALL_BOUNDS,
    );
    headlessPool.spawn({
      x: 110,
      y: 340,
      damage: 18,
      isCrit: false,
      armorMitigated: true,
      revealDelayMs: 0,
    });
    headlessPool.update(530);
    headlessPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    headlessPool.update(20); // expires last slot; NO getActiveView() or spawn() flush!
    headlessPool.spawnBatch([...pending4, w5Params], true);
    headlessPool.update(16.67);
    const afterHeadless = headlessPool.getActiveView();
    expect(afterHeadless).toHaveLength(1);
    expect(
      afterHeadless[0]!.y,
      `headless update() expiry must clear corridorJustActivated before deferred spawnBatch (got y=${afterHeadless[0]!.y.toFixed(1)})`,
    ).toBeLessThan(corrMaxY - 100);

    // Issue 2 (P2): Updating geometry on an ALREADY-active corridor must NOT re-arm
    // corridorJustActivated = true and teleport a mid-lifetime wide plate > 140px.
    const updateGeomPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261212,
      BOSS_WARN_BOUNDS,
    );
    updateGeomPool.setCorridorExclusion(CORR_MIN_X, CORR_MAX_X, CORR_MAX_Y);
    for (let i = 0; i < 4; i += 1) {
      updateGeomPool.spawn({
        x: i % 2 === 0 ? 160 : 380,
        y: 625 + Math.floor(i / 2) * 85,
        damage: 1803 + i * 17,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
    }
    updateGeomPool.getActiveView();
    // Advance 350ms so initial 4 plates remain active; spawn 3 new wide plates inside corridor (y < 450)
    updateGeomPool.update(350);
    const midWideIds: number[] = [];
    for (let k = 0; k < 3; k += 1) {
      const s = updateGeomPool.spawn({
        x: 270,
        y: 340 + k * 25,
        damage: 2400 + k * 55,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×64',
      });
      midWideIds.push(s.id);
    }
    const midViewBefore = updateGeomPool.getActiveView();
    const highCorridorWide = midViewBefore.find(
      (it) => midWideIds.includes(it.id) && it.y < CORR_MAX_Y - 140,
    );
    expect(
      highCorridorWide,
      'precondition: at least one mid-lifetime wide plate sits high inside corridor (>140px above corrMaxY)',
    ).toBeDefined();

    // Advance 360ms so initial 4 plates reach age 710ms (< crit lifetime 720ms) and remain alive,
    // then shift the ALREADY-active corridor by 1px right before f=0 expires all 4 below-corridor plates.
    updateGeomPool.update(360);
    const preShiftView = updateGeomPool.getActiveView();
    expect(preShiftView, 'precondition: all 7 plates alive right before expiry frame').toHaveLength(7);
    let prevMidY = preShiftView.find((it) => it.id === highCorridorWide!.id)!.y;
    expect(prevMidY, 'precondition: highCorridorWide still >140px above corrMaxY before shift').toBeLessThan(
      CORR_MAX_Y - 140,
    );
    updateGeomPool.setCorridorExclusion(CORR_MIN_X + 1, CORR_MAX_X + 1, CORR_MAX_Y);
    let maxGeomDy = 0;
    let observedFrames = 0;
    for (let f = 0; f < 15; f += 1) {
      updateGeomPool.update(16.67);
      const cur = updateGeomPool.getActiveView().find((it) => it.id === highCorridorWide!.id);
      if (cur) {
        observedFrames += 1;
        maxGeomDy = Math.max(maxGeomDy, Math.abs(cur.y - prevMidY));
        prevMidY = cur.y;
      }
    }
    expect(observedFrames).toBeGreaterThan(0);
    expect(
      maxGeomDy,
      `updating geometry of an already-active corridor must NOT re-arm unbounded wide-plate teleport (got ${maxGeomDy.toFixed(1)}px)`,
    ).toBeLessThanOrEqual(145);
  });
});
