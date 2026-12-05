import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  MAX_BUCKETS,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const TOP_62_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 62,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_134_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 134,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const BOSS_SILHOUETTE_BOTTOM_RATIO = 0.85;
const ENTITY_CORE_RATIO = 0.72;
const NON_BOSS_HULL_RIM_PAD_PX = 2;

function overlapsBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + bossRadius * BOSS_CROWN_WIDTH_RATIO - 1e-4 &&
    item.y + halfH > bossY - bossRadius + 1e-4 &&
    item.y - halfH < bossY + bossRadius * BOSS_SILHOUETTE_BOTTOM_RATIO - 1e-4
  );
}

function overlapsCorridorZone(
  item: DamageNumberItem,
  minX: number,
  maxX: number,
  maxY: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return item.x + halfW > minX + 1e-4 && item.x - halfW < maxX - 1e-4 && item.y - halfH < maxY - 1e-4;
}

function bossCrownOverlapDepth(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
): number {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const penX = halfW + bossRadius * BOSS_CROWN_WIDTH_RATIO - Math.abs(item.x - bossX);
  if (penX <= 1e-4) {
    return 0;
  }
  const bossTop = bossY - bossRadius;
  const bossBot = bossY + bossRadius * ENTITY_CORE_RATIO;
  const penTop = item.y + halfH - bossTop;
  const penBot = bossBot - (item.y - halfH);
  const penY = Math.min(penTop, penBot);
  if (penY <= 1e-4) {
    return 0;
  }
  return Math.min(penX, penY);
}

function strictlyOverlapsBossCrown(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + bossRadius * BOSS_CROWN_WIDTH_RATIO &&
    item.y + halfH > bossY - bossRadius &&
    item.y - halfH < bossY + bossRadius * ENTITY_CORE_RATIO
  );
}

function overlapsNonBossFullHull(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const hullR = entityRadius + NON_BOSS_HULL_RIM_PAD_PX;
  return (
    Math.abs(item.x - entityX) < halfW + hullR - 1e-4 &&
    Math.abs(item.y - entityY) < halfH + hullR - 1e-4
  );
}

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
  expect(Number.isFinite(item.x), `${label}: x must be finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y must be finite`).toBe(true);
  expect(Number.isFinite(item.alpha), `${label}: alpha must be finite`).toBe(true);
  expect(Number.isFinite(item.scale), `${label}: scale must be finite`).toBe(true);
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(
    item.x - halfW,
    `${label}: left edge (${(item.x - halfW).toFixed(2)}) must stay >= ${bounds.left}`,
  ).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(
    item.x + halfW,
    `${label}: right edge (${(item.x + halfW).toFixed(2)}) must stay <= ${bounds.right}`,
  ).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(
    item.y - halfH,
    `${label}: top edge (${(item.y - halfH).toFixed(2)}) must stay >= ${bounds.top}`,
  ).toBeGreaterThanOrEqual(bounds.top - 1e-4);
  expect(
    item.y + halfH,
    `${label}: bottom edge (${(item.y + halfH).toFixed(2)}) must stay <= ${bounds.bottom}`,
  ).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

interface HitSpec {
  readonly damage: number;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly badgeSuffix?: string;
}

const BOSS_COMBO_SPECS: readonly HitSpec[] = [
  { damage: 48, isCrit: false, armorMitigated: false },
  { damage: 26, isCrit: false, armorMitigated: true },
  { damage: 128, isCrit: true, armorMitigated: false },
  { damage: 74, isCrit: false, armorMitigated: false, badgeSuffix: '×2' },
  { damage: 34, isCrit: false, armorMitigated: true, badgeSuffix: '×2' },
  { damage: 164, isCrit: true, armorMitigated: false, badgeSuffix: '×3' },
];

describe('R41-C / R45 DamageNumbers Boss Crown Past-120ms & Non-Boss Full-Hull Audit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R45-J6 · P0] advancing Boss (r=46, +4px/33ms, bx in {100,270,440}, by in {140,220,350}, 18-hit combo) keeps 0 Boss crown overlaps past 120ms through full 720ms lifetime, 0 popup overlaps, and <= 145px single-frame jump', () => {
    const bossRadius = 46;
    const bossXs = [100, 270, 440] as const;
    const bossYs = [140, 220, 350] as const;
    const boundsList = [TOP_66_BOUNDS, TOP_134_BOUNDS] as const;

    let totalPost120Samples = 0;
    let totalCrownOverlaps = 0;
    let post120CrownOverlaps = 0;
    let maxBurialPx = 0;
    let maxFrameJump = 0;
    let firstCrownFailure = '';
    let worstJumpDetail = '';

    for (const bounds of boundsList) {
      for (const handoffEnabled of [false, true] as const) {
        for (const startBx of bossXs) {
          for (const startBy of bossYs) {
            const pool = new DamageNumberPool(
              { maxActive: 64, handoffEnabled },
              20264500 + startBx * 7 + startBy * 13 + bounds.top + (handoffEnabled ? 97 : 0),
              bounds,
            );
            let bossY = startBy;
            const bossId = `boss-${startBx}-${startBy}`;
            const prevPos = new Map<number, { x: number; y: number }>();

            // 18 hits spaced every 33ms, then track 24 more steps (total 42 * 33ms = 1386ms)
            // so even the 18th hit lives past 120ms through its full 720ms lifetime.
            for (let step = 0; step < 42; step += 1) {
              if (step > 0) {
                bossY += 4;
                pool.syncTargetPositions((id) => (id === bossId ? { x: startBx, y: bossY } : null));
              }

              if (step < 18) {
                const spec = BOSS_COMBO_SPECS[step % BOSS_COMBO_SPECS.length]!;
                pool.spawn({
                  x: startBx,
                  y: bossY,
                  damage: spec.damage,
                  isCrit: spec.isCrit,
                  armorMitigated: spec.armorMitigated,
                  badgeSuffix: spec.badgeSuffix,
                  targetId: bossId,
                  entityX: startBx,
                  entityY: bossY,
                  entityRadius: bossRadius,
                  revealDelayMs: handoffEnabled ? (spec.isCrit ? 32 : 18) : 0,
                });
              }

              pool.update(33);
              const view = pool.getActiveView();
              expect(
                countDamageNumberOverlaps(view),
                `R45-J6 top=${bounds.top} handoff=${handoffEnabled} start=(${startBx},${startBy}) step=${step} overlaps`,
              ).toBe(0);

              for (const item of view) {
                assertInsideBounds(
                  item,
                  bounds,
                  `R45-J6 top=${bounds.top} handoff=${handoffEnabled} start=(${startBx},${startBy}) step=${step} id=${item.id}`,
                );
                const prev = prevPos.get(item.id);
                if (prev !== undefined) {
                  const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
                  if (jump > maxFrameJump) {
                    maxFrameJump = jump;
                    worstJumpDetail = `top=${bounds.top} handoff=${handoffEnabled} start=(${startBx},${startBy}) step=${step} id=${item.id} age=${item.ageMs.toFixed(0)}ms (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${item.x.toFixed(1)},${item.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
                  }
                }
                prevPos.set(item.id, { x: item.x, y: item.y });

                if (item.ageMs >= 120) {
                  totalPost120Samples += 1;
                }
                const burial = bossCrownOverlapDepth(item, startBx, bossY, bossRadius);
                const strictOverlap = strictlyOverlapsBossCrown(item, startBx, bossY, bossRadius);
                if (burial > 0 || strictOverlap) {
                  totalCrownOverlaps += 1;
                  if (item.ageMs >= 120) {
                    post120CrownOverlaps += 1;
                  }
                  if (burial > maxBurialPx) {
                    maxBurialPx = burial;
                  }
                  if (!firstCrownFailure) {
                    firstCrownFailure = `top=${bounds.top} handoff=${handoffEnabled} start=(${startBx},${startBy}) step=${step} id=${item.id} age=${item.ageMs.toFixed(0)}ms "${item.text}" pos=(${item.x.toFixed(1)},${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(0)}x${item.boxHeight.toFixed(0)} boss=(${startBx},${bossY},r=${bossRadius}) burial=${burial.toFixed(2)}px`;
                  }
                }
              }
            }
          }
        }
      }
    }

    expect(totalPost120Samples).toBeGreaterThan(1500);
    expect(
      post120CrownOverlaps,
      `R45-J6 post-120ms Boss crown overlaps: ${post120CrownOverlaps}/${totalPost120Samples} (total=${totalCrownOverlaps}, maxBurial=${maxBurialPx.toFixed(2)}px). First: ${firstCrownFailure}`,
    ).toBe(0);
    expect(
      totalCrownOverlaps,
      `R45-J6 total Boss crown overlaps: ${totalCrownOverlaps} (maxBurial=${maxBurialPx.toFixed(2)}px). First: ${firstCrownFailure}`,
    ).toBe(0);
    expect(
      maxFrameJump,
      `R45-J6 max single-frame jump must stay <= 145px (got ${worstJumpDetail})`,
    ).toBeLessThanOrEqual(145);

    // Also verify followRatio drag still stops past 120ms when Boss moves AWAY from a clear overhead popup
    const dragCheckPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264509,
      TOP_66_BOUNDS,
    );
    const overhead = dragCheckPool.spawn({
      x: 270,
      y: 350,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-drag-check',
      entityX: 270,
      entityY: 350,
      entityRadius: 46,
    });
    dragCheckPool.update(130); // past ENTITY_FOLLOW_MS (120ms)
    const beforeSync = dragCheckPool.getActiveView().find((it) => it.id === overhead.id)!;
    const beforeY = beforeSync.y;
    const beforeOriginY = beforeSync.originY;
    // Boss marches downward away from overhead popup -> popup must NOT get dragged down!
    dragCheckPool.syncTargetPositions((id) =>
      id === 'boss-drag-check' ? { x: 270, y: 390 } : null,
    );
    const afterSync = dragCheckPool.getActiveView().find((it) => it.id === overhead.id)!;
    expect(afterSync.y).toBeCloseTo(beforeY, 6);
    expect(afterSync.originY).toBeCloseTo(beforeOriginY, 6);
  });

  it('[R45-J7a · P1] near-top-edge Tide-3 ember-spitter (r=14, 170 px/s, bounds.top=62, dmg=18) & dense multi-spitter burst maintain 0 full-hull (1.0*r + 2) penetrations, 0 popup overlaps, and <= 145px jump', () => {
    const spitterR = 14;
    const speedPxPerFrame = 170 / 60; // ~2.8333 px per 16.67ms frame

    // 1. Single near-top-edge ember-spitter sweep (reproducing 04:54 Tide-3 screenshot '18' grazing spitter,
    //    including untargeted default-jitter spawns & ey=118..128 where old 0.72*r left outer 28% hull+rim unguarded!)
    const spitterXs = [76, 150, 270, 390, 464] as const;
    const spitterYs = [78, 86, 94, 102, 114, 118, 124, 128] as const;
    let singleHullBreaches = 0;
    let singleMaxJump = 0;
    let firstSingleBreach = '';

    for (const startX of spitterXs) {
      for (const startY of spitterYs) {
        for (let seedIdx = 0; seedIdx < 8; seedIdx += 1) {
          const pool = new DamageNumberPool(
            { handoffEnabled: false },
            20264510 + startX * 3 + startY * 11 + seedIdx * 29,
            TOP_62_BOUNDS,
          );
          let sy = startY;
          const spitterId = `spitter-${startX}-${startY}-${seedIdx}`;
          const isUntargeted = seedIdx % 2 === 1;
          const spawned = pool.spawn({
            x: startX,
            y: sy,
            damage: 18,
            isCrit: false,
            armorMitigated: false,
            targetId: isUntargeted ? undefined : spitterId,
            entityX: startX,
            entityY: sy,
            entityRadius: spitterR,
          });
          assertInsideBounds(spawned, TOP_62_BOUNDS, `R45-J7a spawn ${spitterId}`);
          if (overlapsNonBossFullHull(spawned, startX, sy, spitterR)) {
            singleHullBreaches += 1;
            if (!firstSingleBreach) {
              firstSingleBreach = `spawn ${spitterId}: pos=(${spawned.x.toFixed(1)},${spawned.y.toFixed(1)}) box=${spawned.boxWidth.toFixed(0)}x${spawned.boxHeight.toFixed(0)} spitter=(${startX},${sy},r=${spitterR})`;
            }
          }

          let prevX = spawned.x;
          let prevY = spawned.y;
          // Track across full 680ms+ lifetime (44 frames * 16.67ms = 733ms) as targeted spitter advances at 170 px/s
          for (let f = 0; f < 44; f += 1) {
            if (!isUntargeted) {
              sy += speedPxPerFrame;
              pool.syncTargetPositions((id) => (id === spitterId ? { x: startX, y: sy } : null));
            }
            pool.update(16.67);
            const view = pool.getActiveView();
            expect(countDamageNumberOverlaps(view)).toBe(0);
            const live = view.find((it) => it.id === spawned.id);
            if (!live) {
              break;
            }
            assertInsideBounds(live, TOP_62_BOUNDS, `R45-J7a flight ${spitterId} f=${f}`);
            const jump = Math.hypot(live.x - prevX, live.y - prevY);
            if (jump > singleMaxJump) {
              singleMaxJump = jump;
            }
            prevX = live.x;
            prevY = live.y;
            if (overlapsNonBossFullHull(live, startX, sy, spitterR)) {
              singleHullBreaches += 1;
              if (!firstSingleBreach) {
                firstSingleBreach = `flight f=${f} age=${live.ageMs.toFixed(0)}ms ${spitterId}: pos=(${live.x.toFixed(1)},${live.y.toFixed(1)}) spitter=(${startX},${sy.toFixed(1)},r=${spitterR})`;
              }
              break;
            }
          }
        }
      }
    }

    expect(
      singleHullBreaches,
      `R45-J7a single near-top-edge ember-spitter full-hull (1.0*r+2) breaches: ${singleHullBreaches}. First: ${firstSingleBreach}`,
    ).toBe(0);
    expect(singleMaxJump).toBeLessThanOrEqual(145);

    // 2. Direct below-feet advancing spitter test: both shoulders occupied -> popup dodges below feet,
    //    then spitter marches straight downward at 170 px/s past 120ms for 44 frames!
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264525,
        TOP_62_BOUNDS,
      );
      let sy = 96;
      // Occupy both left and right shoulders of (270, 96) so '18' must take below-feet pocket
      pool.spawn({
        x: 320,
        y: 130,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        targetId: 'shoulder-r',
        entityX: 320,
        entityY: 130,
        entityRadius: spitterR,
      });
      pool.spawn({
        x: 220,
        y: 130,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        targetId: 'shoulder-l',
        entityX: 220,
        entityY: 130,
        entityRadius: spitterR,
      });
      const belowSpitter = pool.spawn({
        x: 270,
        y: sy,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        targetId: 'advancing-spitter',
        entityX: 270,
        entityY: sy,
        entityRadius: spitterR,
      });
      expect(overlapsNonBossFullHull(belowSpitter, 270, sy, spitterR)).toBe(false);

      let prevX = belowSpitter.x;
      let prevY = belowSpitter.y;
      for (let f = 0; f < 44; f += 1) {
        sy += speedPxPerFrame;
        pool.syncTargetPositions((id) => (id === 'advancing-spitter' ? { x: 270, y: sy } : null));
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R45-J7a below-feet advancing f=${f} overlaps`).toBe(0);
        const live = view.find((it) => it.id === belowSpitter.id);
        if (!live) {
          break;
        }
        assertInsideBounds(live, TOP_62_BOUNDS, `R45-J7a below-feet f=${f}`);
        expect(
          Math.hypot(live.x - prevX, live.y - prevY),
          `R45-J7a below-feet jump f=${f}`,
        ).toBeLessThanOrEqual(145);
        prevX = live.x;
        prevY = live.y;
        expect(
          overlapsNonBossFullHull(live, 270, sy, spitterR),
          `R45-J7a below-feet f=${f} age=${live.ageMs.toFixed(0)}ms: popup (${live.x.toFixed(1)},${live.y.toFixed(1)}) penetrated advancing spitter (270,${sy.toFixed(1)},r=${spitterR})`,
        ).toBe(false);
      }
    }

    // 3. Dense 6-spitter near-top-edge burst under bounds.top=62 with pairwise separation + continuous 170 px/s march
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true },
        20264530,
        TOP_62_BOUNDS,
      );
      const spitters = [
        { id: 'sp-0', x: 120, y: 86, r: 14 },
        { id: 'sp-1', x: 185, y: 92, r: 14 },
        { id: 'sp-2', x: 255, y: 84, r: 14 },
        { id: 'sp-3', x: 320, y: 98, r: 14 },
        { id: 'sp-4', x: 385, y: 88, r: 14 },
        { id: 'sp-5', x: 445, y: 96, r: 14 },
      ];
      const spitterById = new Map(spitters.map((s) => [s.id, s]));
      const prevPos = new Map<number, { x: number; y: number }>();

      let burstHullBreaches = 0;
      let burstMaxJump = 0;
      let burstChecks = 0;
      let firstBurstBreach = '';

      for (let f = 0; f < 45; f += 1) {
        if (f > 0) {
          for (const s of spitters) {
            s.y += speedPxPerFrame;
          }
          pool.syncTargetPositions((id) => {
            const s = spitterById.get(id);
            return s ? { x: s.x, y: s.y } : null;
          });
        }

        if (f < 24 && f % 3 === 0) {
          const burstIdx = f / 3;
          for (let k = 0; k < 2; k += 1) {
            const s = spitters[(burstIdx * 2 + k) % spitters.length]!;
            const isCrit = (burstIdx + k) % 5 === 4;
            pool.spawn({
              x: s.x,
              y: s.y,
              damage: isCrit ? 76 : 18 + ((burstIdx + k) % 3) * 6,
              isCrit,
              armorMitigated: false,
              targetId: s.id,
              entityX: s.x,
              entityY: s.y,
              entityRadius: s.r,
              revealDelayMs: isCrit ? 28 : 16,
            });
          }
        }

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R45-J7a dense burst f=${f} overlaps`).toBe(0);
        for (const item of view) {
          assertInsideBounds(item, TOP_62_BOUNDS, `R45-J7a dense burst f=${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
            if (jump > burstMaxJump) {
              burstMaxJump = jump;
            }
          }
          prevPos.set(item.id, { x: item.x, y: item.y });

          if (item.targetId !== null) {
            const own = spitterById.get(item.targetId);
            if (own) {
              burstChecks += 1;
              if (overlapsNonBossFullHull(item, own.x, own.y, own.r)) {
                burstHullBreaches += 1;
                if (!firstBurstBreach) {
                  firstBurstBreach = `f=${f} id=${item.id} age=${item.ageMs.toFixed(0)}ms target=${own.id} pos=(${item.x.toFixed(1)},${item.y.toFixed(1)}) own=(${own.x},${own.y.toFixed(1)},r=${own.r})`;
                }
              }
            }
          }
        }
      }

      expect(burstChecks).toBeGreaterThan(200);
      expect(
        burstHullBreaches,
        `R45-J7a dense multi-spitter burst had ${burstHullBreaches}/${burstChecks} own-hull breaches. First: ${firstBurstBreach}`,
      ).toBe(0);
      expect(burstMaxJump).toBeLessThanOrEqual(145);
    }
  });

  it('[R45-J7b · P1] DenseDamageAggregator multi-target merge preserves finite cluster entityX/entityY & max entityRadius (< 30 for non-Boss), clears targetId, and spawned popup clears cluster hull', () => {
    const aggregator = new DenseDamageAggregator();

    // 1. aggregateBatch multi-target merge: e1(240, 100, r=14) + e2(248, 104, r=16)
    const batchHits: readonly DamageNumberSpawnParams[] = [
      {
        x: 240,
        y: 100,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        targetId: 'spitter-e1',
        entityX: 240,
        entityY: 100,
        entityRadius: 14,
      },
      {
        x: 248,
        y: 104,
        damage: 18,
        isCrit: false,
        armorMitigated: false,
        targetId: 'spitter-e2',
        entityX: 248,
        entityY: 104,
        entityRadius: 16,
      },
    ];

    const emittedBatch = aggregator.aggregateBatch(batchHits, 12);
    expect(emittedBatch).toHaveLength(1);
    const merged = emittedBatch[0]!;
    expect(merged.aggregated).toBe(true);
    expect(merged.hitCount).toBe(2);
    expect(merged.damage).toBe(36);
    expect(merged.targetId).toBeUndefined();
    expect(merged.entityX).toBeDefined();
    expect(merged.entityY).toBeDefined();
    expect(merged.entityRadius).toBeDefined();
    expect(Number.isFinite(merged.entityX)).toBe(true);
    expect(Number.isFinite(merged.entityY)).toBe(true);
    expect(merged.entityX!).toBeCloseTo(244, 5);
    expect(merged.entityY!).toBeCloseTo(102, 5);
    expect(merged.entityRadius!).toBeGreaterThanOrEqual(16);
    expect(merged.entityRadius!).toBeLessThan(30);

    // Feeding merged spawn into DamageNumberPool under bounds.top=62 cleanly clears cluster hull AND both spitters!
    for (let s = 0; s < 16; s += 1) {
      const pool = new DamageNumberPool({ handoffEnabled: false }, 20264540 + s, TOP_62_BOUNDS);
      const item = pool.spawn(merged);
      assertInsideBounds(item, TOP_62_BOUNDS, `R45-J7b merged spawn seed=${s}`);
      expect(
        overlapsNonBossFullHull(item, merged.entityX!, merged.entityY!, merged.entityRadius!),
        `R45-J7b seed=${s}: merged popup (${item.x.toFixed(1)},${item.y.toFixed(1)}) must clear cluster hull (${merged.entityX},${merged.entityY},r=${merged.entityRadius})`,
      ).toBe(false);
      expect(
        overlapsNonBossFullHull(item, 240, 100, 14),
        `R45-J7b seed=${s}: merged popup must clear e1(240,100,r=14)`,
      ).toBe(false);
      expect(
        overlapsNonBossFullHull(item, 248, 104, 16),
        `R45-J7b seed=${s}: merged popup must clear e2(248,104,r=16)`,
      ).toBe(false);
    }

    // 2. Windowed enqueue/flush multi-target merge preserves identical cluster anchor
    aggregator.clear();
    aggregator.enqueue(batchHits[0]!);
    aggregator.enqueue(batchHits[1]!);
    const flushed = aggregator.flush(80, 12);
    expect(flushed).toHaveLength(1);
    expect(flushed[0]!.targetId).toBeUndefined();
    expect(flushed[0]!.entityX).toBeCloseTo(244, 5);
    expect(flushed[0]!.entityY).toBeCloseTo(102, 5);
    expect(flushed[0]!.entityRadius).toBe(16);

    // 3. Overflow folding (mergeBucketInto path: > maxEmitPerFlush distinct clusters) preserves cluster anchors
    const overflowHits: DamageNumberSpawnParams[] = [];
    for (let i = 0; i < MAX_BUCKETS + 4; i += 1) {
      const ex = 100 + (i % 6) * 85;
      const ey = 100 + Math.floor(i / 6) * 90;
      overflowHits.push({
        x: ex,
        y: ey,
        damage: 20 + i,
        isCrit: false,
        armorMitigated: false,
        targetId: `ov-mob-${i}`,
        entityX: ex,
        entityY: ey,
        entityRadius: 14 + (i % 4),
      });
    }
    const overflowEmitted = aggregator.aggregateBatch(overflowHits, 14);
    expect(overflowEmitted.length).toBeGreaterThan(0);
    for (const spawn of overflowEmitted) {
      expect(spawn.entityX, 'overflow-folded bucket must preserve finite entityX').toBeDefined();
      expect(spawn.entityY, 'overflow-folded bucket must preserve finite entityY').toBeDefined();
      expect(spawn.entityRadius, 'overflow-folded bucket must preserve finite entityRadius').toBeDefined();
      expect(Number.isFinite(spawn.entityX)).toBe(true);
      expect(Number.isFinite(spawn.entityY)).toBe(true);
      expect(spawn.entityRadius!).toBeGreaterThanOrEqual(14);
      expect(spawn.entityRadius!).toBeLessThan(30);
    }

    // 4. [R48-J3c] Same-target Boss burst keeps targetId + full Boss radius (46), and Boss (r>=30) + adjacent
    //    escort (r<30) stay isolated into 2 separate spawns with targetId & entityRadius intact; meanwhile two
    //    adjacent non-Boss escorts still merge, clear targetId, and cap cluster entityRadius < 30 so
    //    setBossSilhouetteExclusion remains active.
    const sameBossBatch = aggregator.aggregateBatch(
      [
        {
          x: 270,
          y: 220,
          damage: 40,
          isCrit: false,
          armorMitigated: false,
          targetId: 'boss-same',
          entityX: 270,
          entityY: 220,
          entityRadius: 46,
        },
        {
          x: 274,
          y: 224,
          damage: 42,
          isCrit: false,
          armorMitigated: false,
          targetId: 'boss-same',
          entityX: 270,
          entityY: 224,
          entityRadius: 46,
        },
      ],
      12,
    );
    expect(sameBossBatch).toHaveLength(1);
    expect(sameBossBatch[0]!.targetId).toBe('boss-same');
    expect(sameBossBatch[0]!.entityRadius).toBe(46);

    const bossPlusEscortBatch = aggregator.aggregateBatch(
      [
        {
          x: 270,
          y: 220,
          damage: 40,
          isCrit: false,
          armorMitigated: false,
          targetId: 'boss-mix',
          entityX: 270,
          entityY: 220,
          entityRadius: 46,
        },
        {
          x: 245,
          y: 230,
          damage: 18,
          isCrit: false,
          armorMitigated: false,
          targetId: 'escort-mix',
          entityX: 245,
          entityY: 230,
          entityRadius: 14,
        },
      ],
      12,
    );
    expect(bossPlusEscortBatch).toHaveLength(2);
    expect(bossPlusEscortBatch[0]!.targetId).toBe('boss-mix');
    expect(bossPlusEscortBatch[0]!.entityRadius).toBe(46);
    expect(bossPlusEscortBatch[0]!.damage).toBe(40);
    expect(Number.isFinite(bossPlusEscortBatch[0]!.entityX)).toBe(true);
    expect(Number.isFinite(bossPlusEscortBatch[0]!.entityY)).toBe(true);
    expect(bossPlusEscortBatch[1]!.targetId).toBe('escort-mix');
    expect(bossPlusEscortBatch[1]!.entityRadius).toBe(14);
    expect(bossPlusEscortBatch[1]!.damage).toBe(18);
    expect(Number.isFinite(bossPlusEscortBatch[1]!.entityX)).toBe(true);
    expect(Number.isFinite(bossPlusEscortBatch[1]!.entityY)).toBe(true);

    const twoEscortMergeBatch = aggregator.aggregateBatch(
      [
        {
          x: 240,
          y: 226,
          damage: 18,
          isCrit: false,
          armorMitigated: false,
          targetId: 'escort-merge-a',
          entityX: 240,
          entityY: 226,
          entityRadius: 14,
        },
        {
          x: 252,
          y: 232,
          damage: 22,
          isCrit: false,
          armorMitigated: false,
          targetId: 'escort-merge-b',
          entityX: 252,
          entityY: 232,
          entityRadius: 29,
        },
      ],
      12,
    );
    expect(twoEscortMergeBatch).toHaveLength(1);
    expect(twoEscortMergeBatch[0]!.targetId).toBeUndefined();
    expect(twoEscortMergeBatch[0]!.damage).toBe(40);
    expect(twoEscortMergeBatch[0]!.hitCount).toBe(2);
    expect(Number.isFinite(twoEscortMergeBatch[0]!.entityX)).toBe(true);
    expect(Number.isFinite(twoEscortMergeBatch[0]!.entityY)).toBe(true);
    expect(twoEscortMergeBatch[0]!.entityRadius!).toBeGreaterThanOrEqual(14);
    expect(twoEscortMergeBatch[0]!.entityRadius!).toBeLessThan(30);
  });

  it('[R45-ZeroGC & Determinism] advancing Boss past 120ms + advancing ember-spitters + DenseDamageAggregator multi-target merges incur 0 hot-path Array allocations and produce bit-identical traces', () => {
    const runTrace = (spyArrays: boolean): string => {
      const pool = new DamageNumberPool({ maxActive: 64, handoffEnabled: true }, 20264599, TOP_62_BOUNDS);
      const agg = new DenseDamageAggregator();

      // Warm up pre-allocated view pools before spying
      for (let i = 0; i < 16; i += 1) {
        pool.spawn({
          x: 120 + (i % 6) * 56,
          y: 220 + Math.floor(i / 6) * 48,
          damage: 25 + i,
          isCrit: i % 5 === 0,
          armorMitigated: i % 4 === 1,
        });
      }
      const basePoolView = pool.getActiveView();
      pool.clear();

      const warmAggHits: DamageNumberSpawnParams[] = [
        { x: 240, y: 100, damage: 18, isCrit: false, armorMitigated: false, targetId: 'w1', entityX: 240, entityY: 100, entityRadius: 14 },
        { x: 248, y: 104, damage: 18, isCrit: false, armorMitigated: false, targetId: 'w2', entityX: 248, entityY: 104, entityRadius: 16 },
      ];
      const baseAggView = agg.aggregateBatch(warmAggHits, 12);
      agg.clear();

      const filterSpy = spyArrays ? vi.spyOn(Array.prototype, 'filter') : null;
      const mapSpy = spyArrays ? vi.spyOn(Array.prototype, 'map') : null;
      const sliceSpy = spyArrays ? vi.spyOn(Array.prototype, 'slice') : null;
      const sortSpy = spyArrays ? vi.spyOn(Array.prototype, 'sort') : null;

      let bossY = 180;
      let sp1Y = 92;
      let sp2Y = 98;
      const lines: string[] = [];

      for (let f = 0; f < 40; f += 1) {
        bossY += 2.2;
        sp1Y += 170 / 60;
        sp2Y += 170 / 60;

        pool.syncTargetPositions((id) => {
          if (id === 'det-boss') return { x: 270, y: bossY };
          if (id === 'det-sp1') return { x: 160, y: sp1Y };
          if (id === 'det-sp2') return { x: 380, y: sp2Y };
          return null;
        });

        if (f % 4 === 0 && f < 28) {
          const spec = BOSS_COMBO_SPECS[(f >> 2) % BOSS_COMBO_SPECS.length]!;
          pool.spawn({
            x: 270,
            y: bossY,
            damage: spec.damage,
            isCrit: spec.isCrit,
            armorMitigated: spec.armorMitigated,
            targetId: 'det-boss',
            entityX: 270,
            entityY: bossY,
            entityRadius: 46,
            revealDelayMs: spec.isCrit ? 28 : 16,
          });
          agg.enqueue({
            x: 160,
            y: sp1Y,
            damage: 18,
            isCrit: false,
            armorMitigated: false,
            targetId: 'det-sp1',
            entityX: 160,
            entityY: sp1Y,
            entityRadius: 14,
          });
          agg.enqueue({
            x: 168,
            y: sp1Y + 4,
            damage: 18,
            isCrit: false,
            armorMitigated: false,
            targetId: 'det-sp1b',
            entityX: 168,
            entityY: sp1Y + 4,
            entityRadius: 16,
          });
          pool.spawn({
            x: 380,
            y: sp2Y,
            damage: 18,
            isCrit: false,
            armorMitigated: false,
            targetId: 'det-sp2',
            entityX: 380,
            entityY: sp2Y,
            entityRadius: 14,
          });
        }

        const batch = agg.flush(16.67, pool.getActiveCount() + pool.getPendingCount() + 10);
        if (batch.length > 0) {
          expect(batch).toBe(baseAggView);
          pool.spawnBatch(batch, true);
        }

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(view).toBe(basePoolView);
        expect(countDamageNumberOverlaps(view)).toBe(0);

        for (let i = 0; i < view.length; i += 1) {
          const it = view[i]!;
          if (!spyArrays) {
            lines.push(`${f}:${it.id}:${it.x.toFixed(6)},${it.y.toFixed(6)},${it.alpha.toFixed(6)}`);
          }
        }
      }

      if (filterSpy && mapSpy && sliceSpy && sortSpy) {
        expect(filterSpy).toHaveBeenCalledTimes(0);
        expect(mapSpy).toHaveBeenCalledTimes(0);
        expect(sliceSpy).toHaveBeenCalledTimes(0);
        expect(sortSpy).toHaveBeenCalledTimes(0);
      }
      return lines.join('|');
    };

    runTrace(true);
    const traceA = runTrace(false);
    const traceB = runTrace(false);
    expect(traceA.length).toBeGreaterThan(200);
    expect(traceB).toBe(traceA);
  });

  it('[R41-C R2-a · P1/P2] 40-64 saturated non-Boss popups (with & without corridor) incur 0 update() escape ping-pong jumps and preserve perf/relocation budget parity', () => {
    const runSaturatedScenario = (
      label: string,
      count: number,
      withCorridor: boolean,
      roadBounds: RenderRoadBounds,
    ): void => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20264561 + count * 17 + (withCorridor ? 101 : 0),
        roadBounds,
      );

      const batch: DamageNumberSpawnParams[] = [];
      for (let i = 0; i < count; i += 1) {
        const isCrit = i < 4;
        const isArmored = !isCrit && i % 4 === 0;
        const col = i % 8;
        const row = Math.floor(i / 8);
        const x = 90 + col * 50;
        const y = roadBounds.top + 42 + row * 76;
        batch.push({
          x,
          y,
          damage: isCrit ? 240 + i * 19 : isArmored ? 14 + (i % 9) : 42 + (i % 45),
          isCrit,
          armorMitigated: isArmored,
          badgeSuffix: isCrit ? '×2' : undefined,
          targetId: `sat-mob-${i}`,
          entityX: x,
          entityY: y + 36,
          entityRadius: 16,
          revealDelayMs: 16,
        });
      }
      pool.spawnBatch(batch, true);
      if (withCorridor) {
        pool.syncTargetPositions((id) => {
          const i = Number(id.slice(8));
          const side = i & 1;
          const k = i >> 1;
          return {
            x: side === 0 ? 88 : 452,
            y: roadBounds.top + 52 + (k % 16) * 34,
          };
        });
        pool.setCorridorExclusion(120, 420, 620);
      } else {
        // Pack targets into a tight grid right under the saturated cluster so relaxation
        // necessarily places multiple popups over their own stationary target hulls.
        pool.syncTargetPositions((id) => {
          const i = Number(id.slice(8));
          const col = i % 8;
          const row = Math.floor(i / 8);
          return {
            x: 92 + col * 48,
            y: roadBounds.top + 64 + row * 56,
          };
        });
      }

      // Frame 0: reveal and settle initial saturation
      pool.update(16.67);
      const initialView = pool.getActiveView();
      expect(initialView.length, `${label} initial active count`).toBe(count);
      expect(countDamageNumberOverlaps(initialView), `${label} initial overlaps`).toBe(0);

      const sepSpy = vi.spyOn(
        pool as unknown as { runPairwiseSeparation: (...args: unknown[]) => void },
        'runPairwiseSeparation',
      );
      const relocSpy = vi.spyOn(
        pool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
        'tryRelocateOverlappingSlot',
      );
      const internal = pool as unknown as {
        slots: Array<{ active: boolean; id: number; x: number; y: number; revealDelayMs: number }>;
      };

      const prevPos = new Map<number, { x: number; y: number }>();
      const prevDelta = new Map<number, { dx: number; dy: number }>();
      const slotReversals = new Map<number, number>();
      for (const item of initialView) {
        prevPos.set(item.id, { x: item.x, y: item.y });
      }

      let updateEscapeJumps = 0;
      let pingPongOscillations = 0;
      let maxSepCallsPerFrame = 0;
      let failedRelocs = 0;
      let firstJumpDetail = '';
      let firstPingPongDetail = '';

      for (let f = 1; f <= 30; f += 1) {
        sepSpy.mockClear();
        const prevRelocLen = relocSpy.mock.results.length;

        // Snapshot exact positions right before stationary-target update(16.67)
        const preUpdatePos = new Map<number, { x: number; y: number }>();
        for (const s of internal.slots) {
          if (s.active && s.revealDelayMs <= 0) {
            preUpdatePos.set(s.id, { x: s.x, y: s.y });
          }
        }

        pool.update(16.67);

        // Immediately after update(16.67) (before collision resolution), normal rise+drift is <= 5px.
        // Any jump > 12px inside update() on stationary targets means the escape fallback fired in update()!
        for (const s of internal.slots) {
          if (!s.active || s.revealDelayMs > 0) {
            continue;
          }
          const before = preUpdatePos.get(s.id);
          if (before !== undefined) {
            const uJump = Math.hypot(s.x - before.x, s.y - before.y);
            if (uJump > 12) {
              updateEscapeJumps += 1;
              if (!firstJumpDetail) {
                firstJumpDetail = `${label} f=${f} id=${s.id}: (${before.x.toFixed(1)},${before.y.toFixed(1)})->(${s.x.toFixed(1)},${s.y.toFixed(1)}) updateJump=${uJump.toFixed(1)}px`;
              }
            }
          }
        }

        const view = pool.getActiveView();
        expect(view.length, `${label} f=${f} active count`).toBe(count);
        expect(countDamageNumberOverlaps(view), `${label} f=${f} overlaps`).toBe(0);

        const sepCalls = sepSpy.mock.calls.length;
        if (sepCalls > maxSepCallsPerFrame) {
          maxSepCallsPerFrame = sepCalls;
        }
        for (let r = prevRelocLen; r < relocSpy.mock.results.length; r += 1) {
          if (relocSpy.mock.results[r]?.value === false) {
            failedRelocs += 1;
          }
        }

        for (const item of view) {
          assertInsideBounds(item, roadBounds, `${label} f=${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const dx = item.x - prev.x;
            const dy = item.y - prev.y;
            expect(
              Math.hypot(dx, dy),
              `${label} f=${f} id=${item.id} single-frame jump <= 145px`,
            ).toBeLessThanOrEqual(145);
            const lastD = prevDelta.get(item.id);
            if (
              lastD !== undefined &&
              ((dx * lastD.dx < -100 && Math.abs(dx) > 12 && Math.abs(lastD.dx) > 12) ||
                (dy * lastD.dy < -100 && Math.abs(dy) > 12 && Math.abs(lastD.dy) > 12))
            ) {
              const revCount = (slotReversals.get(item.id) ?? 0) + 1;
              slotReversals.set(item.id, revCount);
              // Repeated back-and-forth reversals (>= 2) on the same slot indicate 30Hz ping-pong
              if (revCount >= 2) {
                pingPongOscillations += 1;
                if (!firstPingPongDetail) {
                  firstPingPongDetail = `${label} f=${f} id=${item.id} (rev#${revCount}): prevDelta=(${lastD.dx.toFixed(1)},${lastD.dy.toFixed(1)}) curDelta=(${dx.toFixed(1)},${dy.toFixed(1)})`;
                }
              }
            }
            prevDelta.set(item.id, { dx, dy });
          }
          prevPos.set(item.id, { x: item.x, y: item.y });
        }
      }

      expect(
        updateEscapeJumps,
        `${label}: update() fired ${updateEscapeJumps} escape jumps on stationary saturated popups. First: ${firstJumpDetail}`,
      ).toBe(0);
      expect(
        pingPongOscillations,
        `${label}: detected ${pingPongOscillations} repeated saturation ping-pong oscillations. First: ${firstPingPongDetail}`,
      ).toBe(0);
      expect(
        maxSepCallsPerFrame,
        `${label}: max runPairwiseSeparation calls/frame (${maxSepCallsPerFrame}) must stay <= 8`,
      ).toBeLessThanOrEqual(8);
      expect(
        failedRelocs,
        `${label}: failed relocations across 30 frames (${failedRelocs}) must stay <= 10`,
      ).toBeLessThanOrEqual(10);
    };

    const road118: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 118,
      bottom: 820,
      orientation: 'vertical',
    };

    runSaturatedScenario('N=64 with corridor', 64, true, road118);
    runSaturatedScenario('N=64 without corridor', 64, false, TOP_66_BOUNDS);
    runSaturatedScenario('N=48 without corridor', 48, false, TOP_66_BOUNDS);
    runSaturatedScenario('N=40 without corridor', 40, false, TOP_66_BOUNDS);
  });

  it('[R41-C R2-b · P1/P2] marching flank escorts (r=14, 170 px/s) with simultaneous Boss silhouette + corridor exclusion uphold Boss/corridor priority with 0 ping-pong, and corridor-saturated Boss popups keep corridor parity', () => {
    const speedPxPerFrame = 170 / 60;

    // Part 1: Marching flank escorts (r=14, 170 px/s) with simultaneous Boss silhouette + corridor exclusion
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true },
        20264571,
        TOP_66_BOUNDS,
      );
      const bossX = 270;
      let bossY = 230;
      const bossR = 44;
      const corrMinX = 165;
      const corrMaxX = 375;
      const corrMaxY = 560;
      pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

      const escorts = [
        { id: 'flank-l1', x: 118, y: 120, r: 14 },
        { id: 'flank-l2', x: 148, y: 205, r: 14 },
        { id: 'flank-r1', x: 422, y: 128, r: 14 },
        { id: 'flank-r2', x: 392, y: 215, r: 14 },
        { id: 'flank-bl', x: 215, y: 315, r: 14 },
        { id: 'flank-br', x: 325, y: 315, r: 14 },
      ];
      const escortById = new Map(escorts.map((e) => [e.id, e]));
      const prevPos = new Map<number, { x: number; y: number }>();
      const prevDelta = new Map<number, { dx: number; dy: number }>();

      let bossSilBreaches = 0;
      let corridorBreaches = 0;
      let pingPongs = 0;
      let maxJump = 0;
      let escortChecks = 0;
      let firstIssue = '';

      for (let f = 0; f < 46; f += 1) {
        if (f > 0) {
          bossY += 1.4;
          for (const e of escorts) {
            e.y += speedPxPerFrame;
          }
          pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
          pool.syncTargetPositions((id) => {
            if (id === 'boss-simultaneous') {
              return { x: bossX, y: bossY };
            }
            const esc = escortById.get(id);
            return esc ? { x: esc.x, y: esc.y } : null;
          });
        }

        if (f < 24 && f % 4 === 0) {
          const burstIdx = f >> 2;
          // Boss hit + 2 marching flank escort hits per burst
          pool.spawn({
            x: bossX,
            y: bossY,
            damage: burstIdx % 3 === 0 ? 132 : 52,
            isCrit: burstIdx % 3 === 0,
            armorMitigated: burstIdx % 3 === 1,
            targetId: 'boss-simultaneous',
            entityX: bossX,
            entityY: bossY,
            entityRadius: bossR,
            revealDelayMs: 18,
          });
          for (let k = 0; k < 2; k += 1) {
            const esc = escorts[(burstIdx * 2 + k) % escorts.length]!;
            pool.spawn({
              x: esc.x,
              y: esc.y,
              damage: 18 + ((burstIdx + k) % 3) * 8,
              isCrit: false,
              armorMitigated: k === 1 && burstIdx % 2 === 1,
              targetId: esc.id,
              entityX: esc.x,
              entityY: esc.y,
              entityRadius: esc.r,
              revealDelayMs: 16,
            });
          }
        }

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R2-b Part1 f=${f} overlaps`).toBe(0);

        for (const item of view) {
          assertInsideBounds(item, TOP_66_BOUNDS, `R2-b Part1 f=${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const dx = item.x - prev.x;
            const dy = item.y - prev.y;
            const jump = Math.hypot(dx, dy);
            if (jump > maxJump) {
              maxJump = jump;
            }
            const lastD = prevDelta.get(item.id);
            if (
              lastD !== undefined &&
              ((dx * lastD.dx < -100 && Math.abs(dx) > 14 && Math.abs(lastD.dx) > 14) ||
                (dy * lastD.dy < -100 && Math.abs(dy) > 14 && Math.abs(lastD.dy) > 14))
            ) {
              pingPongs += 1;
              if (!firstIssue) {
                firstIssue = `Part1 ping-pong f=${f} id=${item.id}: prev=(${lastD.dx.toFixed(1)},${lastD.dy.toFixed(1)}) cur=(${dx.toFixed(1)},${dy.toFixed(1)})`;
              }
            }
            prevDelta.set(item.id, { dx, dy });
          }
          prevPos.set(item.id, { x: item.x, y: item.y });

          if (overlapsCorridorZone(item, corrMinX, corrMaxX, corrMaxY)) {
            corridorBreaches += 1;
            if (!firstIssue) {
              firstIssue = `Part1 corridor breach f=${f} id=${item.id} target=${item.targetId} pos=(${item.x.toFixed(1)},${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(0)}x${item.boxHeight.toFixed(0)}`;
            }
          }
          if (item.targetId !== 'boss-simultaneous') {
            escortChecks += 1;
            if (overlapsBossSilhouette(item, bossX, bossY, bossR)) {
              bossSilBreaches += 1;
              if (!firstIssue) {
                firstIssue = `Part1 Boss silhouette breach f=${f} id=${item.id} target=${item.targetId} pos=(${item.x.toFixed(1)},${item.y.toFixed(1)}) boss=(${bossX},${bossY.toFixed(1)},r=${bossR})`;
              }
            }
          }
        }
      }

      expect(escortChecks).toBeGreaterThan(150);
      expect(
        bossSilBreaches,
        `R2-b Part1 Boss silhouette breaches: ${bossSilBreaches}. First: ${firstIssue}`,
      ).toBe(0);
      expect(
        corridorBreaches,
        `R2-b Part1 corridor breaches: ${corridorBreaches}. First: ${firstIssue}`,
      ).toBe(0);
      expect(
        pingPongs,
        `R2-b Part1 ping-pong oscillations: ${pingPongs}. First: ${firstIssue}`,
      ).toBe(0);
      expect(maxJump, `R2-b Part1 max frame jump <= 145px`).toBeLessThanOrEqual(145);
    }

    // Part 2: Corridor parity in holdSlotOutsideBossCrown() — a corridor-saturated Boss popup
    // (wasInCorridor === true) must NOT jump out of the corridor onto saturated flanks when
    // the Boss advances vertically while clamped against the top corridor ceiling.
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264579,
        TOP_66_BOUNDS,
      );
      const corrMinX = 145;
      const corrMaxX = 395;
      const corrMaxY = 820;
      const bossX = 178;
      let bossY = 180;
      const bossR = 46;

      // Spawn Boss popup overhead at ~(178, 112) inside [145, 395] BEFORE enabling corridor,
      // then saturate both 1-column flanks [50..145] and [395..490] top-to-bottom and enable corridor.
      const bossPopup = pool.spawn({
        x: bossX,
        y: bossY,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: 'boss-corr-parity',
        entityX: bossX,
        entityY: bossY,
        entityRadius: bossR,
      });

      // Fill both narrow 1-column flanks [50..145] and [395..490] completely top-to-bottom (19 rows each)
      for (let row = 0; row < 19; row += 1) {
        const fy = 90 + row * 39;
        pool.spawn({ x: 96, y: fy, damage: 22, isCrit: false, armorMitigated: false });
        pool.spawn({ x: 444, y: fy, damage: 24, isCrit: false, armorMitigated: false });
      }
      pool.getActiveView();

      // Advance past ENTITY_FOLLOW_MS (120ms) and activate corridor
      pool.update(130);
      pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
      pool.update(16.67);
      const settledBefore = pool.getActiveView().find((it) => it.id === bossPopup.id)!;
      expect(
        overlapsCorridorZone(settledBefore, corrMinX, corrMaxX, corrMaxY),
        'Precondition: saturated Boss popup must start inside corridor',
      ).toBe(true);
      expect(settledBefore.y, 'Precondition: Boss popup starts above Boss crown').toBeLessThan(bossY);

      // Boss at bx=178 marches upward into the top-clamped in-corridor popup:
      // paddedLeftX = 178 - 64.2 = 113.8 (OUTSIDE corridor, into saturated left flank!),
      // paddedRightX = 178 + 64.2 = 242.2 (INSIDE corridor, clear of flanks!).
      // With corridor parity, holdSlotOutsideBossCrown() must NOT jump it out into saturated flanks
      // (which would collide & ping-pong back into the corridor).
      let prevX = settledBefore.x;
      let prevY = settledBefore.y;
      let prevDx = 0;
      let prevDy = 0;
      let jumpedOutOfCorridor = false;
      let bossPingPongs = 0;

      for (let f = 0; f < 10; f += 1) {
        bossY -= 5;
        pool.syncTargetPositions((id) =>
          id === 'boss-corr-parity' ? { x: bossX, y: bossY } : null,
        );
        // Inspect immediate post-sync position via internal slot to catch holdSlotOutsideBossCrown
        // trying to escape OUT of the corridor before collision resolution pushes it back!
        const internal = pool as unknown as {
          slots: Array<{ active: boolean; id: number; x: number; y: number; boxWidth: number; boxHeight: number }>;
        };
        const rawSlot = internal.slots.find((s) => s.active && s.id === bossPopup.id);
        if (rawSlot) {
          const hw = rawSlot.boxWidth * 0.5;
          const hh = rawSlot.boxHeight * 0.5;
          const stillInCorr =
            rawSlot.x + hw > corrMinX + 1e-4 &&
            rawSlot.x - hw < corrMaxX - 1e-4 &&
            rawSlot.y - hh < corrMaxY - 1e-4;
          if (!stillInCorr) {
            jumpedOutOfCorridor = true;
          }
        }

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R2-b Part2 f=${f} overlaps`).toBe(0);
        const live = view.find((it) => it.id === bossPopup.id);
        if (!live) {
          break;
        }
        const dx = live.x - prevX;
        const dy = live.y - prevY;
        expect(Math.hypot(dx, dy), `R2-b Part2 f=${f} jump <= 145px`).toBeLessThanOrEqual(145);
        if (
          (dx * prevDx < -100 && Math.abs(dx) > 14 && Math.abs(prevDx) > 14) ||
          (dy * prevDy < -100 && Math.abs(dy) > 14 && Math.abs(prevDy) > 14)
        ) {
          bossPingPongs += 1;
        }
        prevDx = dx;
        prevDy = dy;
        prevX = live.x;
        prevY = live.y;
      }

      expect(
        jumpedOutOfCorridor,
        'R2-b Part2: corridor-saturated Boss popup (wasInCorridor) must not escape out of corridor into saturated flanks',
      ).toBe(false);
      expect(bossPingPongs, 'R2-b Part2: 0 Boss corridor ping-pong reversals').toBe(0);
    }
  });

  it('[R41-C R2-c · P1] wall/bottom-clamped escape fallback beside an adjacent neighbor keeps combined syncTargetPositions() + resolveActiveCollisions() single-frame jump strictly <= 145px', () => {
    // Case 1: Left-wall & top-clamped Boss (r=46) advancing into a corner-pinned popup A at
    // (87.2, 86.0) whose escape fallback jumps +118.6px down onto an adjacent pinned neighbor
    // column at (87, 210). Without frameSyncOrigin, resolveActiveCollisions() starts from y=204.6
    // and pushes A further down past y=232 -> combined single-frame jump > 145px on R1!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264581,
        TOP_62_BOUNDS,
      );
      let bossX = 86;
      let bossY = 185;
      const bossR = 46;

      const popupA = pool.spawn({
        x: bossX,
        y: bossY,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: 'boss-corner-clamp',
        entityX: bossX,
        entityY: bossY,
        entityRadius: bossR,
      });

      // Advance past ENTITY_FOLLOW_MS (120ms) and drift Boss diagonally right-upward so popup A
      // rests pinned at the top-left road corner (87, 86) over Boss's left crown rim.
      pool.update(130);
      for (let s = 0; s < 12; s += 1) {
        bossX += 5;
        bossY -= 2;
        pool.syncTargetPositions((id) =>
          id === 'boss-corner-clamp' ? { x: bossX, y: bossY } : null,
        );
        pool.update(16.67);
        pool.getActiveView();
      }

      // Place adjacent neighbors directly in popup A's downward escape landing zone (y ~ 204.6)
      // with a vertical stack preventing the neighbor from sliding upward.
      pool.spawn({ x: 87, y: 165, damage: 48, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 87, y: 210, damage: 48, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 146, y: 210, damage: 48, isCrit: false, armorMitigated: false });

      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const prevPos = new Map<number, { x: number; y: number }>();
      for (const item of beforeView) {
        prevPos.set(item.id, { x: item.x, y: item.y });
      }

      let maxJump = 0;
      let worstDetail = '';
      let escapeOccurred = false;

      for (let f = 0; f < 6; f += 1) {
        bossY -= 5;
        pool.syncTargetPositions((id) =>
          id === 'boss-corner-clamp' ? { x: bossX, y: bossY } : null,
        );
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R2-c Boss corner f=${f} overlaps`).toBe(0);

        for (const item of view) {
          assertInsideBounds(item, TOP_62_BOUNDS, `R2-c Boss corner f=${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
            if (item.id === popupA.id && jump > 80) {
              escapeOccurred = true;
            }
            if (jump > maxJump) {
              maxJump = jump;
              worstDetail = `Boss corner f=${f} id=${item.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${item.x.toFixed(1)},${item.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
            }
          }
          prevPos.set(item.id, { x: item.x, y: item.y });
        }
      }

      expect(escapeOccurred, 'Precondition: Boss corner escape fallback must trigger').toBe(true);
      expect(
        maxJump,
        `R2-c Boss corner combined single-frame jump must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);
    }

    // Case 2: Left-wall & bottom-clamped non-Boss (r=24) advancing downward into a below-feet crit
    // popup (boxWidth=119 <= 125) pinned at rect.maxY, escaping +86px right onto an older neighbor stack.
    {
      const narrowBottomBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 62,
        bottom: 240,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264589,
        narrowBottomBounds,
      );
      const mobX = 120;
      let mobY = 126;
      const mobR = 24;

      // Older adjacent neighbor stack placed right where popup A's horizontal escape lands (x ~ 206)
      pool.spawn({ x: 228, y: 202, damage: 48, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 228, y: 156, damage: 48, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 228, y: 110, damage: 48, isCrit: false, armorMitigated: false });

      // Near top=62 with crit top clearance (rect.minY=118), overhead above mobY=126 is blocked,
      // left wall blocks left shoulder, older neighbors occupy right shoulder -> popupA lands below-feet
      // clamped at bottom wall (rect.maxY = 202)!
      const popupA = pool.spawn({
        x: mobX,
        y: mobY,
        damage: 128,
        isCrit: true,
        armorMitigated: false,
        targetId: 'mob-corner-clamp',
        entityX: mobX,
        entityY: mobY,
        entityRadius: mobR,
      });

      pool.update(130);
      const settledA = pool.getActiveView().find((it) => it.id === popupA.id)!;
      expect(settledA.y, 'Precondition: popupA lands below-feet near bottom wall').toBeGreaterThan(
        mobY + mobR,
      );

      const prevPos = new Map<number, { x: number; y: number }>();
      for (const item of pool.getActiveView()) {
        prevPos.set(item.id, { x: item.x, y: item.y });
      }

      let maxJump = 0;
      let worstDetail = '';
      let escapeOccurred = false;

      for (let f = 0; f < 10; f += 1) {
        mobY += 5;
        pool.syncTargetPositions((id) =>
          id === 'mob-corner-clamp' ? { x: mobX, y: mobY } : null,
        );
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R2-c non-Boss corner f=${f} overlaps`).toBe(0);

        for (const item of view) {
          assertInsideBounds(item, narrowBottomBounds, `R2-c non-Boss corner f=${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev !== undefined) {
            const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
            if (item.id === popupA.id && jump > 60) {
              escapeOccurred = true;
            }
            if (jump > maxJump) {
              maxJump = jump;
              worstDetail = `non-Boss corner f=${f} id=${item.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${item.x.toFixed(1)},${item.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
            }
          }
          prevPos.set(item.id, { x: item.x, y: item.y });
        }
      }

      expect(escapeOccurred, 'Precondition: non-Boss corner escape fallback must trigger').toBe(true);
      expect(
        maxJump,
        `R2-c non-Boss corner combined single-frame jump must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);
    }
  });

  it('[R41-C R3-a · P2] corridor-saturated popup executing in-corridor syncTargetPositions() escape fallback + same-frame tryRelocateSlotOutOfCorridor() eviction stays strictly <= 145px combined jump', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264591,
      TOP_62_BOUNDS,
    );
    const corrMinX = 155;
    const corrMaxX = 385;
    const corrMaxY = 820;
    const bossX = 270;
    let bossY = 180;
    const bossR = 54;

    // Spawn Boss popup centered inside corridor [155, 385] before enabling corridor so both
    // flank edges (~118 and ~422) lie > 140px away from x=270 (corridor-saturated from center).
    const bossPopup = pool.spawn({
      x: bossX,
      y: bossY,
      damage: 148,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-r3a-compound',
      entityX: bossX,
      entityY: bossY,
      entityRadius: bossR,
    });

    pool.update(130);
    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    pool.update(16.67);

    const before = pool.getActiveView().find((it) => it.id === bossPopup.id)!;
    expect(
      overlapsCorridorZone(before, corrMinX, corrMaxX, corrMaxY),
      'Precondition: Boss popup starts corridor-saturated at road center',
    ).toBe(true);

    let prevX = before.x;
    let prevY = before.y;
    let maxJump = 0;
    let worstDetail = '';
    let escapedAndRelocated = false;

    for (let f = 0; f < 10; f += 1) {
      bossY -= 8;
      pool.syncTargetPositions((id) =>
        id === 'boss-r3a-compound' ? { x: bossX, y: bossY } : null,
      );
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R3-a f=${f} overlaps`).toBe(0);
      const live = view.find((it) => it.id === bossPopup.id);
      if (!live) {
        break;
      }
      assertInsideBounds(live, TOP_62_BOUNDS, `R3-a f=${f} id=${live.id}`);
      const jump = Math.hypot(live.x - prevX, live.y - prevY);
      if (jump > 60) {
        escapedAndRelocated = true;
      }
      if (jump > maxJump) {
        maxJump = jump;
        worstDetail = `R3-a f=${f} (${prevX.toFixed(1)},${prevY.toFixed(1)})->(${live.x.toFixed(1)},${live.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
      }
      prevX = live.x;
      prevY = live.y;
    }

    expect(escapedAndRelocated, 'Precondition: in-corridor escape fallback must trigger').toBe(true);
    expect(
      maxJump,
      `R3-a compound syncTargetPositions() + tryRelocateSlotOutOfCorridor() jump must stay <= 145px (got ${worstDetail})`,
    ).toBeLessThanOrEqual(145);
  });

  it('[R41-C R3-b · P2] syncTargetPositions() immediately before a large setBounds() lift (top: 66 -> 294) clears hasFrameSyncOrigin so subsequent resolveActiveCollisions() resolves overlaps cleanly with 0 frozen slots', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264593,
      TOP_66_BOUNDS,
    );

    const a = pool.spawn({
      x: 240,
      y: 152,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r3b-mob-a',
      entityX: 240,
      entityY: 152,
      entityRadius: 14,
    });
    const b = pool.spawn({
      x: 240,
      y: 198,
      damage: 46,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r3b-mob-b',
      entityX: 240,
      entityY: 198,
      entityRadius: 14,
    });

    pool.update(16.67);
    const initialView = pool.getActiveView();
    expect(countDamageNumberOverlaps(initialView)).toBe(0);
    const initA = initialView.find((it) => it.id === a.id)!;
    const initB = initialView.find((it) => it.id === b.id)!;
    expect(Math.abs(initA.x - initB.x), 'Precondition: both popups share column x').toBeLessThan(8);
    expect(initA.y).toBeLessThan(140);
    expect(initB.y).toBeLessThan(180);

    // Move targets vertically toward each other via syncTargetPositions() so both slots record
    // hasFrameSyncOrigin=1 at y ~ 115..160 (same column) and overlap vertically right BEFORE a
    // large top-bounds lift (top: 66 -> 294). Without clearing hasFrameSyncOrigin in setBounds(),
    // colStartY stays > 160px above the lifted y >= 312, freezing both slots on X and Y!
    pool.syncTargetPositions((id) => {
      if (id === 'r3b-mob-a') return { x: 240, y: 210 };
      if (id === 'r3b-mob-b') return { x: 240, y: 175 };
      return null;
    });

    const liftedBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 294,
      bottom: 820,
      orientation: 'vertical',
    };
    pool.setBounds(liftedBounds);

    const afterBoundsView = pool.getActiveView();
    expect(
      countDamageNumberOverlaps(afterBoundsView),
      'R3-b: immediate post-setBounds resolveActiveCollisions() must resolve overlaps (0 frozen slots)',
    ).toBe(0);
    for (const item of afterBoundsView) {
      assertInsideBounds(item, liftedBounds, `R3-b immediate id=${item.id}`);
    }

    pool.update(16.67);
    const afterTickView = pool.getActiveView();
    expect(
      countDamageNumberOverlaps(afterTickView),
      'R3-b: post-update view after large setBounds() lift must have 0 overlaps',
    ).toBe(0);
    for (const item of afterTickView) {
      assertInsideBounds(item, liftedBounds, `R3-b post-tick id=${item.id}`);
    }
  });

  it('[R46-J5 · P1] moving Boss encroaching on a flanking escort popup triggers tryRelocateSlotOutOfBossSilhouette() without landing on the escort own 1.0*r+2 hull, with 0 Boss silhouette and 0 popup overlaps', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264605,
      TOP_66_BOUNDS,
    );
    const escX = 185;
    const escY = 100;
    const escR = 18;
    const bossX = 265;
    let bossY = 185;
    const bossR = 46;

    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // Escort near top ceiling shoulder-dodges onto its RIGHT flank (x ~ 233, y ~ 98),
    // cleanly clear of escort's own hull and initially clear above Boss's crown (bossTopY = 121).
    const escortPopup = pool.spawn({
      x: escX,
      y: escY,
      damage: 28,
      isCrit: false,
      armorMitigated: false,
      targetId: 'escort-r46-j5',
      entityX: escX,
      entityY: escY,
      entityRadius: escR,
    });
    // Adjacent ambient popup on the far right flank to also verify 0 popup-popup overlap during eviction
    pool.spawn({
      x: 342,
      y: 100,
      damage: 34,
      isCrit: false,
      armorMitigated: false,
    });

    pool.update(130);
    const beforeView = pool.getActiveView();
    expect(countDamageNumberOverlaps(beforeView)).toBe(0);
    const beforeEsc = beforeView.find((it) => it.id === escortPopup.id)!;
    expect(
      overlapsNonBossFullHull(beforeEsc, escX, escY, escR),
      'Precondition: escort popup starts clear of escort own 1.0*r+2 hull',
    ).toBe(false);
    expect(
      overlapsBossSilhouette(beforeEsc, bossX, bossY, bossR),
      'Precondition: escort popup starts clear above Boss silhouette',
    ).toBe(false);
    expect(beforeEsc.x, 'Precondition: escort popup sits on escort right shoulder facing Boss').toBeGreaterThan(
      escX + escR,
    );

    // March Boss straight upward so bossTopY rises past rect.minY (top ceiling squeeze),
    // leaving holdSlotOutsideBossSilhouette() unable to hold overhead and triggering
    // tryRelocateSlotOutOfBossSilhouette(). Its closest left flank candidate (x ~ 197, y ~ 98)
    // sits directly on escort's own 1.0*r+2 hull and MUST be rejected in favor of a clear flank!
    let relocated = false;
    let prevX = beforeEsc.x;
    let prevY = beforeEsc.y;

    for (let f = 0; f < 10; f += 1) {
      bossY -= 6;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R46-J5 f=${f} popup-popup overlaps`).toBe(0);
      const live = view.find((it) => it.id === escortPopup.id)!;
      assertInsideBounds(live, TOP_66_BOUNDS, `R46-J5 f=${f} id=${live.id}`);
      if (Math.hypot(live.x - prevX, live.y - prevY) > 25) {
        relocated = true;
      }
      expect(
        overlapsBossSilhouette(live, bossX, bossY, bossR),
        `R46-J5 f=${f} Boss silhouette overlap at (${live.x.toFixed(1)},${live.y.toFixed(1)}) boss=(${bossX},${bossY})`,
      ).toBe(false);
      expect(
        overlapsNonBossFullHull(live, escX, escY, escR),
        `R46-J5 f=${f} escort own 1.0*r+2 hull overlap at (${live.x.toFixed(1)},${live.y.toFixed(1)}) escort=(${escX},${escY},r=${escR})`,
      ).toBe(false);
      prevX = live.x;
      prevY = live.y;
    }

    expect(
      relocated,
      'Precondition: Boss encroachment must trigger tryRelocateSlotOutOfBossSilhouette() eviction',
    ).toBe(true);
  });

  it('[R48-J3a · Moving Boss Backoff Reset] Boss moving > 4px immediately resets bossSilhouetteBackoffFrames to re-evade hull, while stationary/micro-drift (<= 4px) preserves 12-frame backoff', () => {
    const compactBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 220,
      bottom: 560,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264801,
      compactBounds,
    );
    const bossX = 270;
    let bossY = 380;
    const bossR = 44;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // Fill compact road with 58 popups so saturation forces >= 3 slots to rest inside Boss
    // silhouette and stamp bossSilhouetteBackoffFrames = 12 (matching R40-E7b saturation state).
    const blockerTargets = new Map<string, { x: number; y: number }>();
    for (let i = 0; i < 58; i += 1) {
      const col = i % 8;
      const row = Math.floor(i / 8);
      const x = 82 + col * 54;
      const y = 256 + row * 40;
      const tid = `backoff-mob-${i}`;
      blockerTargets.set(tid, { x, y });
      pool.spawn({
        x,
        y,
        damage: 35 + (i % 9) * 4,
        isCrit: i % 11 === 0,
        armorMitigated: i % 7 === 0,
        targetId: tid,
        entityX: x,
        entityY: y,
        entityRadius: 12,
      });
    }

    pool.update(16.67);
    const warmupView = pool.getActiveView();
    const overlappingIds: number[] = [];
    for (const it of warmupView) {
      if (overlapsBossSilhouette(it, bossX, bossY, bossR)) {
        overlappingIds.push(it.id);
      }
    }
    expect(
      overlappingIds.length,
      'Precondition: saturated warmup must leave >= 3 slots in Boss silhouette backoff',
    ).toBeGreaterThanOrEqual(3);

    const internals = pool as unknown as {
      bossSilhouetteBackoffFrames: Uint8Array;
      slots: Array<{ active: boolean; id: number }>;
    };
    const getMaxBackoffForOverlapping = (): number => {
      let maxB = 0;
      for (let i = 0; i < internals.slots.length; i += 1) {
        const s = internals.slots[i];
        if (s && s.active && overlappingIds.includes(s.id)) {
          const b = internals.bossSilhouetteBackoffFrames[i] ?? 0;
          if (b > maxB) {
            maxB = b;
          }
        }
      }
      return maxB;
    };
    expect(
      getMaxBackoffForOverlapping(),
      'Precondition: saturated Boss-overlapping slots must hold active 12-frame backoff (11 after warmup tick)',
    ).toBeGreaterThanOrEqual(11);
    const backoffBeforeMicro = getMaxBackoffForOverlapping();

    // 1. Stationary / micro-drift (<= 4px, e.g. +2px) MUST preserve backoff (no premature reset)
    const evictSpy = vi.spyOn(
      pool as unknown as { tryRelocateSlotOutOfBossSilhouette: (...args: unknown[]) => boolean },
      'tryRelocateSlotOutOfBossSilhouette',
    );
    bossY += 2;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
    expect(
      getMaxBackoffForOverlapping(),
      'R48-J3a: micro-drift <= 4px must preserve backoff without resetting to 0',
    ).toBe(backoffBeforeMicro);
    pool.update(16.67);
    pool.getActiveView();
    expect(
      evictSpy.mock.calls.length,
      'R48-J3a: backed-off slots must stay throttled when Boss moves <= 4px',
    ).toBe(0);
    expect(
      getMaxBackoffForOverlapping(),
      'R48-J3a: backoff decrements by 1 after 1 tick of <= 4px drift',
    ).toBe(backoffBeforeMicro - 1);

    // 2. Live Boss moving > 4px (+10px) MUST immediately reset bossSilhouetteBackoffFrames to 0
    //    and attempt immediate eviction instead of sleeping through 11 remaining frames!
    evictSpy.mockClear();
    bossY += 10;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
    expect(
      getMaxBackoffForOverlapping(),
      'R48-J3a: Boss move > 4px must immediately reset bossSilhouetteBackoffFrames to 0',
    ).toBe(0);
    pool.update(16.67);
    const afterMoveView = pool.getActiveView();
    expect(
      evictSpy.mock.calls.length,
      'R48-J3a: moving Boss (> 4px) must immediately invoke Boss-silhouette eviction',
    ).toBeGreaterThan(0);
    for (const it of afterMoveView) {
      assertInsideBounds(it, compactBounds, `R48-J3a compact afterMove id=${it.id}`);
    }

    // 3. Dedicated unblocked re-evasion proof: once a backed-off slot has open flank space and
    //    the Boss moves > 4px, it immediately escapes with 0 Boss silhouette overlap on that frame!
    const livePool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264802,
      TOP_66_BOUNDS,
    );
    const liveBossX = 270;
    let liveBossY = 260;
    const liveBossR = 44;
    const solo = livePool.spawn({
      x: liveBossX,
      y: liveBossY + 44,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: liveBossX,
      entityY: liveBossY + 44,
      entityRadius: 14,
    });
    livePool.update(130);
    // Activate Boss directly over solo, then simulate solo currently being inside 12-frame backoff
    livePool.setBossSilhouetteExclusion(liveBossX, liveBossY, liveBossR);
    const liveInternals = livePool as unknown as {
      bossSilhouetteBackoffFrames: Uint8Array;
      slots: Array<{ active: boolean; id: number; x: number; y: number; startX: number; startY: number }>;
    };
    const soloIdx = liveInternals.slots.findIndex((s) => s.active && s.id === solo.id);
    expect(soloIdx).toBeGreaterThanOrEqual(0);
    const soloSlot = liveInternals.slots[soloIdx]!;
    soloSlot.x = liveBossX;
    soloSlot.y = liveBossY;
    soloSlot.startX = liveBossX;
    soloSlot.startY = liveBossY;
    liveInternals.bossSilhouetteBackoffFrames[soloIdx] = 10;

    // Micro-move (2px <= 4px) keeps backoff active; large move (8px > 4px) clears backoff and immediately evicts!
    liveBossY += 2;
    livePool.setBossSilhouetteExclusion(liveBossX, liveBossY, liveBossR);
    expect(liveInternals.bossSilhouetteBackoffFrames[soloIdx]).toBe(10);

    liveBossY += 8;
    livePool.setBossSilhouetteExclusion(liveBossX, liveBossY, liveBossR);
    expect(liveInternals.bossSilhouetteBackoffFrames[soloIdx]).toBe(0);
    livePool.update(16.67);
    const escapedView = livePool.getActiveView();
    const escaped = escapedView.find((it) => it.id === solo.id)!;
    assertInsideBounds(escaped, TOP_66_BOUNDS, 'R48-J3a moving Boss escaped');
    expect(
      overlapsBossSilhouette(escaped, liveBossX, liveBossY, liveBossR),
      `R48-J3a: slot (${escaped.x.toFixed(1)},${escaped.y.toFixed(1)}) must immediately vacate moving Boss (${liveBossX},${liveBossY})`,
    ).toBe(false);
  });

  it('[R48-J3b · Wall-Clamped Boss Silhouette Escape] Boss squeezing a left/right/corner wall-clamped popup immediately shifts it vertically above crown / below jaw / opposite flank with 0 hull penetration and 0 OOB', () => {
    const bossR = 46;
    const realExtents = {
      halfWidth: bossR * 1.12,
      topExtent: bossR * 1.08,
      bottomExtent: bossR * 1.18,
    } as const;
    const overlapsRealHull = (
      x: number,
      y: number,
      boxWidth: number,
      boxHeight: number,
      bx: number,
      by: number,
    ): boolean => {
      const halfW = boxWidth * 0.5;
      const halfH = boxHeight * 0.5;
      return (
        Math.abs(x - bx) < halfW + realExtents.halfWidth - 1e-4 &&
        y + halfH > by - realExtents.topExtent + 1e-4 &&
        y - halfH < by + realExtents.bottomExtent - 1e-4
      );
    };

    // Test both left-wall & right-wall squeezes (including top-left corner forcing downward below-jaw escape!)
    const wallScenarios = [
      { label: 'left-wall-mid', bounds: TOP_66_BOUNDS, startBx: 215, stepBx: -10, by: 280, popupX: 104, isCrit: true },
      { label: 'right-wall-mid', bounds: TOP_66_BOUNDS, startBx: 325, stepBx: 10, by: 280, popupX: 436, isCrit: true },
      { label: 'left-top-corner', bounds: TOP_134_BOUNDS, startBx: 195, stepBx: -10, by: 198, popupX: 88, isCrit: false },
      { label: 'right-top-corner', bounds: TOP_134_BOUNDS, startBx: 345, stepBx: 10, by: 198, popupX: 452, isCrit: false },
    ] as const;

    for (const sc of wallScenarios) {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264810 + sc.startBx,
        sc.bounds,
      );
      let bx = sc.startBx;
      pool.setBossSilhouetteExclusion(bx, sc.by, bossR, realExtents);

      const spawned = pool.spawn({
        x: sc.popupX,
        y: sc.by + 44,
        damage: sc.isCrit ? 128 : 44,
        isCrit: sc.isCrit,
        armorMitigated: false,
      });
      pool.update(130);
      const initView = pool.getActiveView();
      const initItem = initView.find((it) => it.id === spawned.id)!;
      expect(
        overlapsRealHull(initItem.x, initItem.y, initItem.boxWidth, initItem.boxHeight, bx, sc.by),
        `Precondition ${sc.label}: popup starts clear between wall and Boss`,
      ).toBe(false);

      let prevX = initItem.x;
      let prevY = initItem.y;
      let maxJump = 0;

      for (let f = 0; f < 10; f += 1) {
        bx += sc.stepBx;
        pool.setBossSilhouetteExclusion(bx, sc.by, bossR, realExtents);

        // Inspect immediate post-setBossSilhouetteExclusion slot state (before resolveActiveCollisions)
        // to confirm holdSlotOutsideBossSilhouette itself executes wall-clamped vertical/flank escape!
        const internals = pool as unknown as {
          slots: Array<{ active: boolean; id: number; x: number; y: number; boxWidth: number; boxHeight: number }>;
        };
        const rawSlot = internals.slots.find((s) => s.active && s.id === spawned.id)!;
        expect(
          overlapsRealHull(rawSlot.x, rawSlot.y, rawSlot.boxWidth, rawSlot.boxHeight, bx, sc.by),
          `R48-J3b ${sc.label} f=${f}: immediate holdSlotOutsideBossSilhouette left slot (${rawSlot.x.toFixed(1)},${rawSlot.y.toFixed(1)}) pinned inside wall-hugging Boss (${bx},${sc.by})`,
        ).toBe(false);

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R48-J3b ${sc.label} f=${f} overlaps`).toBe(0);
        const live = view.find((it) => it.id === spawned.id)!;
        assertInsideBounds(live, sc.bounds, `R48-J3b ${sc.label} f=${f}`);
        expect(
          overlapsRealHull(live.x, live.y, live.boxWidth, live.boxHeight, bx, sc.by),
          `R48-J3b ${sc.label} f=${f}: settled popup (${live.x.toFixed(1)},${live.y.toFixed(1)}) penetrated wall-hugging Boss (${bx},${sc.by})`,
        ).toBe(false);
        const jump = Math.hypot(live.x - prevX, live.y - prevY);
        if (jump > maxJump) {
          maxJump = jump;
        }
        prevX = live.x;
        prevY = live.y;
      }

      expect(
        maxJump,
        `R48-J3b ${sc.label}: wall-clamped escape max single-frame jump (${maxJump.toFixed(1)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    }
  });

  it('[R48-J3a · Real Boss Hull Silhouette Extents (1.12r / 1.08r / 1.18r)] optional hull extents keep 0 overlap across armor wings, crown spikes, and lower jaw at spawn & live flight while preserving default fallback', () => {
    const bossR = 46;
    const extents = {
      halfWidth: bossR * 1.12,
      topExtent: bossR * 1.08,
      bottomExtent: bossR * 1.18,
    } as const;
    const overlapsExtended = (item: DamageNumberItem, bx: number, by: number): boolean => {
      const halfW = item.boxWidth * 0.5;
      const halfH = item.boxHeight * 0.5;
      return (
        Math.abs(item.x - bx) < halfW + extents.halfWidth - 1e-4 &&
        item.y + halfH > by - extents.topExtent + 1e-4 &&
        item.y - halfH < by + extents.bottomExtent - 1e-4
      );
    };

    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264820,
      TOP_66_BOUNDS,
    );
    let bossX = 270;
    let bossY = 260;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR, extents);

    // Probe escorts positioned specifically inside the delta bands between legacy (0.9 / 1.0 / 0.85)
    // and real Boss hull (1.12r wings, 1.08r crown spikes, 1.18r lower jaw)!
    const probes = [
      { id: 'wing-l', x: bossX - bossR * 1.02, y: bossY + 12 },
      { id: 'wing-r', x: bossX + bossR * 1.02, y: bossY + 12 },
      { id: 'crown-top', x: bossX, y: bossY - bossR * 1.04 + 28 },
      { id: 'jaw-bot', x: bossX, y: bossY + bossR * 1.02 + 28 },
    ] as const;

    for (const p of probes) {
      const spawned = pool.spawn({
        x: p.x,
        y: p.y,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: p.id,
        entityX: p.x,
        entityY: p.y,
        entityRadius: 14,
      });
      assertInsideBounds(spawned, TOP_66_BOUNDS, `R48-J3a hull spawn ${p.id}`);
      expect(
        overlapsExtended(spawned, bossX, bossY),
        `R48-J3a hull spawn ${p.id}: (${spawned.x.toFixed(1)},${spawned.y.toFixed(1)}) overlapped 1.12r/1.08r/1.18r real hull`,
      ).toBe(false);
    }

    // Track 24 frames of weaving & advancing Boss with continuous spawns
    const prevPos = new Map<number, { x: number; y: number }>();
    for (const it of pool.getActiveView()) {
      prevPos.set(it.id, { x: it.x, y: it.y });
    }
    for (let f = 0; f < 24; f += 1) {
      bossX = 270 + Math.sin(f * 0.35) * 30;
      bossY += 4.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, extents);
      if (f % 4 === 0) {
        pool.spawn({
          x: bossX + (f % 8 === 0 ? -bossR * 1.04 : bossR * 1.04),
          y: bossY + 16,
          damage: f % 8 === 0 ? 118 : 42,
          isCrit: f % 8 === 0,
          armorMitigated: false,
          entityX: bossX + (f % 8 === 0 ? -bossR * 1.04 : bossR * 1.04),
          entityY: bossY + 16,
          entityRadius: 14,
        });
      }
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R48-J3a hull flight f=${f} overlaps`).toBe(0);
      for (const it of view) {
        assertInsideBounds(it, TOP_66_BOUNDS, `R48-J3a hull flight f=${f} id=${it.id}`);
        expect(
          overlapsExtended(it, bossX, bossY),
          `R48-J3a hull flight f=${f} id=${it.id}: (${it.x.toFixed(1)},${it.y.toFixed(1)}) overlapped real hull (${bossX.toFixed(1)},${bossY.toFixed(1)})`,
        ).toBe(false);
        const prev = prevPos.get(it.id);
        if (prev !== undefined) {
          expect(
            Math.hypot(it.x - prev.x, it.y - prev.y),
            `R48-J3a hull flight f=${f} id=${it.id} jump <= 145px`,
          ).toBeLessThanOrEqual(145);
        }
        prevPos.set(it.id, { x: it.x, y: it.y });
      }
    }

    // Verify invalid extent fields safely fall back to default ratios (zero NaN/OOB)
    pool.clear();
    pool.setBossSilhouetteExclusion(270, 260, bossR, {
      halfWidth: Number.NaN,
      topExtent: -10,
      bottomExtent: 0,
    });
    const fallbackItem = pool.spawn({
      x: 270,
      y: 260,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
    });
    assertInsideBounds(fallbackItem, TOP_66_BOUNDS, 'R48-J3a invalid extents fallback');
    expect(overlapsBossSilhouette(fallbackItem, 270, 260, bossR)).toBe(false);
  });

  it('[R50-J3 · frameSyncOrigin Jump Cap on Boss Silhouette Repositioning] sudden Boss teleport and compound Boss-push + neighbor-collision both enforce single-frame jump <= 145px while escaping cleanly', () => {
    // Part A: Sudden Boss vertical teleport (+260px) directly onto a mid-lifetime crit popup
    // previously below the Boss (wasBot = true). Without jump-capped holdSlotOutsideBossSilhouette,
    // holding the stale bottom side flings the popup > 152px (> 145px) instead of escaping ~6px above crown!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265001,
        TOP_66_BOUNDS,
      );
      const bossR = 52;
      pool.setBossSilhouetteExclusion(270, 120, bossR);

      const critPopup = pool.spawn({
        x: 270,
        y: 355,
        damage: 128,
        isCrit: true,
        armorMitigated: false,
      });
      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === critPopup.id)!;
      const beforeX = before.x;
      const beforeY = before.y;
      const beforeHalfH = before.boxHeight * 0.5;
      expect(beforeY, 'Precondition: crit starts well below initial Boss at y=120').toBeGreaterThan(260);

      // Teleport Boss so crit sits just inside new Boss top crown (nearest edge ~6px up, stale bottom > 152px down!)
      const teleportBossY = beforeY + bossR + beforeHalfH - 5;
      pool.setBossSilhouetteExclusion(270, teleportBossY, bossR);
      pool.update(16.67);
      const after = pool.getActiveView().find((it) => it.id === critPopup.id)!;
      assertInsideBounds(after, TOP_66_BOUNDS, 'R50-J3 PartA teleport');
      expect(
        overlapsBossSilhouette(after, 270, teleportBossY, bossR),
        `R50-J3 PartA: crit (${after.x.toFixed(1)},${after.y.toFixed(1)}) must vacate teleported Boss (270,${teleportBossY.toFixed(1)})`,
      ).toBe(false);
      const jump = Math.hypot(after.x - beforeX, after.y - beforeY);
      expect(
        jump,
        `R50-J3 PartA: sudden Boss teleport single-frame jump (${jump.toFixed(1)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    }

    // Part B: Compound setBossSilhouetteExclusion push (+85px) landing on a dense neighbor column,
    // followed by same-frame update() + resolveActiveCollisions(). Verifies setBossSilhouetteExclusion
    // records frameSyncOrigin so resolveActiveCollisions() enforces the combined <= 145px jump cap!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265002,
        TOP_134_BOUNDS,
      );
      const bossR = 50;
      const hullExtents = {
        halfWidth: bossR * 1.12,
        topExtent: bossR * 1.08,
        bottomExtent: bossR * 1.18,
      } as const;
      const startBossY = 178;
      pool.setBossSilhouetteExclusion(270, startBossY, bossR, hullExtents);

      // Crit popup A sits cleanly right below Boss lower jaw (startBossY + 59 = 237 -> crit center ~ 282 after rise)
      const popupA = pool.spawn({
        x: 270,
        y: 312,
        damage: 128,
        isCrit: true,
        armorMitigated: false,
      });

      // Place a dense wall of neighbors directly in A's downward push landing zone (y = 355..475)
      for (const nx of [210, 270, 330]) {
        for (const ny of [380, 418, 456, 494]) {
          pool.spawn({
            x: nx,
            y: ny,
            damage: 52,
            isCrit: false,
            armorMitigated: false,
          });
        }
      }

      pool.update(130);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const prevPos = new Map<number, { x: number; y: number }>();
      for (const it of beforeView) {
        prevPos.set(it.id, { x: it.x, y: it.y });
      }
      const beforeA = beforeView.find((it) => it.id === popupA.id)!;
      const beforeAX = beforeA.x;
      const beforeAY = beforeA.y;
      expect(beforeAY, 'Precondition: popupA rests directly below Boss lower jaw').toBeGreaterThan(
        startBossY + hullExtents.bottomExtent,
      );

      // Surge Boss downward +85px (nextBossY = 263): top crown escape (263 - 54 - 38.5 = 170.5 < minY ~ 194.5)
      // is blocked by TOP_134_BOUNDS and horizontal flanks are > 105px away, so holdSlotOutsideBossSilhouette
      // pushes A ~+85px straight down onto the neighbor wall and records frameSyncOrigin!
      const nextBossY = startBossY + 85;
      pool.setBossSilhouetteExclusion(270, nextBossY, bossR, hullExtents);

      const internals = pool as unknown as {
        hasFrameSyncOrigin: Uint8Array;
        slots: Array<{ active: boolean; id: number }>;
      };
      const slotIdxA = internals.slots.findIndex((s) => s.active && s.id === popupA.id);
      expect(slotIdxA).toBeGreaterThanOrEqual(0);
      expect(
        internals.hasFrameSyncOrigin[slotIdxA],
        'R50-J3 PartB: setBossSilhouetteExclusion must record frameSyncOrigin when repositioning a slot',
      ).toBe(1);

      pool.update(16.67);
      const afterView = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterView), 'R50-J3 PartB 0 overlaps').toBe(0);

      let maxJump = 0;
      let worstDetail = '';
      for (const it of afterView) {
        assertInsideBounds(it, TOP_134_BOUNDS, `R50-J3 PartB id=${it.id}`);
        const prev = prevPos.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > maxJump) {
            maxJump = jump;
            worstDetail = `id=${it.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
          }
        }
      }
      const afterA = afterView.find((it) => it.id === popupA.id)!;
      expect(
        Math.hypot(afterA.x - beforeAX, afterA.y - beforeAY),
        'Precondition: Boss surge must actively displace popupA',
      ).toBeGreaterThan(20);
      expect(
        Math.abs(afterA.x - 270) < afterA.boxWidth * 0.5 + hullExtents.halfWidth - 1e-4 &&
          afterA.y + afterA.boxHeight * 0.5 > nextBossY - hullExtents.topExtent + 1e-4 &&
          afterA.y - afterA.boxHeight * 0.5 < nextBossY + hullExtents.bottomExtent - 1e-4,
        `R50-J3 PartB: popupA (${afterA.x.toFixed(1)},${afterA.y.toFixed(1)}) must stay clear of surged Boss hull`,
      ).toBe(false);
      expect(
        maxJump,
        `R50-J3 PartB: combined setBossSilhouetteExclusion + resolveActiveCollisions single-frame jump must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);
    }
  });

  it('[R55-F3 · P1] mid-road non-Boss overhead HP/Shield bar clearance (entityTopClearancePx = 17 & 23) keeps 0px bar overlap for normal/crit/armored at spawn, across update() frames, and in multi-hit bursts', () => {
    const TOP_74_BOUNDS: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 74,
      bottom: 820,
      orientation: 'vertical',
    };
    const ex = 270;
    const ey = 300;
    const er = 20;
    const barHalfW = Math.max(18, er * 1.125) + 1.5; // 24px (matches AshtideScene barW=45 + 3px rim)

    const measureBarOverlapY = (
      item: DamageNumberItem,
      entityX: number,
      barTopY: number,
      barBotY: number,
    ): number => {
      const halfW = item.boxWidth * 0.5;
      const halfH = item.boxHeight * 0.5;
      const ox = Math.min(item.x + halfW, entityX + barHalfW) - Math.max(item.x - halfW, entityX - barHalfW);
      if (ox <= 1e-4) {
        return 0;
      }
      const oy = Math.min(item.y + halfH, barBotY) - Math.max(item.y - halfH, barTopY);
      return oy > 1e-4 ? oy : 0;
    };

    const cases = [
      { label: 'unshielded-hp', topClearance: 17, barTopY: 263.5, barBotY: 272.5 },
      { label: 'shielded-hp+sh', topClearance: 23, barTopY: 257.5, barBotY: 272.5 },
    ] as const;

    const tiers = [
      { name: 'normal', damage: 42, isCrit: false, armorMitigated: false },
      { name: 'crit', damage: 128, isCrit: true, armorMitigated: false },
      { name: 'armored', damage: 18, isCrit: false, armorMitigated: true },
    ] as const;

    // 1. Single-hit deterministic (zero-jitter) & seeded-jitter checks across all 3 tiers and full lifetime
    for (const c of cases) {
      const bandTopY = ey - er - c.topClearance;
      const bandBotY = ey - er;
      for (const t of tiers) {
        for (const jitterMode of ['zero', 'default'] as const) {
          const seedCount = jitterMode === 'zero' ? 1 : 6;
          for (let s = 0; s < seedCount; s += 1) {
            const pool = new DamageNumberPool(
              jitterMode === 'zero'
                ? { handoffEnabled: false, jitterX: 0, jitterY: 0 }
                : { handoffEnabled: false },
              20265500 + c.topClearance * 31 + t.damage * 7 + s,
              TOP_74_BOUNDS,
            );
            const spawned = pool.spawn({
              x: ex,
              y: ey,
              damage: t.damage,
              isCrit: t.isCrit,
              armorMitigated: t.armorMitigated,
              targetId: `mob-${c.label}-${t.name}`,
              entityX: ex,
              entityY: ey,
              entityRadius: er,
              entityTopClearancePx: c.topClearance,
            });
            assertInsideBounds(
              spawned,
              TOP_74_BOUNDS,
              `R55-F3 overhead ${c.label} ${t.name} ${jitterMode} s=${s} spawn`,
            );
            const spawnBarOv = measureBarOverlapY(spawned, ex, c.barTopY, c.barBotY);
            const spawnBandOv = measureBarOverlapY(spawned, ex, bandTopY, bandBotY);
            expect(
              spawnBarOv,
              `R55-F3 overhead ${c.label} ${t.name} ${jitterMode} s=${s} spawn must have 0px overlap with bar [${c.barTopY},${c.barBotY}] (pos=${spawned.y.toFixed(1)}, halfH=${(spawned.boxHeight * 0.5).toFixed(1)}, bottom=${(spawned.y + spawned.boxHeight * 0.5).toFixed(1)})`,
            ).toBe(0);
            expect(
              spawnBandOv,
              `R55-F3 overhead ${c.label} ${t.name} ${jitterMode} s=${s} spawn must have 0px overlap with clearance band [${bandTopY},${bandBotY}]`,
            ).toBe(0);
            if (jitterMode === 'zero') {
              expect(
                bandTopY - (spawned.y + spawned.boxHeight * 0.5),
                `R55-F3 overhead ${c.label} ${t.name} zero-jitter gap above band top must be >= 2px`,
              ).toBeGreaterThanOrEqual(2 - 1e-4);
            }

            // Track across 45 update(16.67) frames (~750ms) while mob stays mid-road
            for (let f = 0; f < 45; f += 1) {
              pool.update(16.67);
              const view = pool.getActiveView();
              const live = view.find((it) => it.id === spawned.id);
              if (!live) {
                break;
              }
              assertInsideBounds(
                live,
                TOP_74_BOUNDS,
                `R55-F3 overhead ${c.label} ${t.name} ${jitterMode} s=${s} f=${f}`,
              );
              expect(
                measureBarOverlapY(live, ex, bandTopY, bandBotY),
                `R55-F3 overhead ${c.label} ${t.name} ${jitterMode} s=${s} f=${f} must have 0px overlap with clearance band [${bandTopY},${bandBotY}]`,
              ).toBe(0);
            }
          }
        }
      }
    }

    // 2. Multi-hit burst on shielded mid-road non-Boss (6 hits mixing normal/crit/armored + upward/downward sync)
    for (const c of cases) {
      const pool = new DamageNumberPool({ maxActive: 64, handoffEnabled: false }, 20265540 + c.topClearance, TOP_74_BOUNDS);
      let liveEy = ey;
      for (let step = 0; step < 45; step += 1) {
        if (step > 0) {
          liveEy += 1.5;
          pool.syncTargetPositions((id) => (id === 'mid-burst-mob' ? { x: ex, y: liveEy } : null));
        }
        if (step < 12 && step % 2 === 0) {
          const spec = tiers[(step / 2) % tiers.length]!;
          pool.spawn({
            x: ex,
            y: liveEy,
            damage: spec.damage,
            isCrit: spec.isCrit,
            armorMitigated: spec.armorMitigated,
            targetId: 'mid-burst-mob',
            entityX: ex,
            entityY: liveEy,
            entityRadius: er,
            entityTopClearancePx: c.topClearance,
          });
        }
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R55-F3 mid burst ${c.label} step=${step} popup overlaps`).toBe(0);
        const liveBandTop = liveEy - er - c.topClearance;
        const liveBandBot = liveEy - er;
        for (const it of view) {
          assertInsideBounds(it, TOP_74_BOUNDS, `R55-F3 mid burst ${c.label} step=${step} id=${it.id}`);
          expect(
            measureBarOverlapY(it, ex, liveBandTop, liveBandBot),
            `R55-F3 mid burst ${c.label} step=${step} id=${it.id} overlaps overhead bar [${liveBandTop.toFixed(1)},${liveBandBot.toFixed(1)}]`,
          ).toBe(0);
          expect(
            overlapsNonBossFullHull(it, ex, liveEy, er),
            `R55-F3 mid burst ${c.label} step=${step} id=${it.id} overlaps hull`,
          ).toBe(false);
        }
      }
    }
  });

  it('[R55-F3 · P1] top-edge non-Boss flipped-below HP/Shield bar clearance (entityBottomClearancePx = 16 & 27) keeps 0px bar overlap, 0 OOB, and 0 popup overlaps across below-feet dodges & multi-hit bursts', () => {
    const TOP_74_BOUNDS: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 74,
      bottom: 820,
      orientation: 'vertical',
    };
    const er = 18;
    const startEy = 92;
    const barHalfW = Math.max(18, er * 1.125) + 1.5; // 21.75px (matches AshtideScene barW=40.5 + 3px rim)

    const measureBelowBarOverlapY = (
      item: DamageNumberItem,
      entityX: number,
      barTopY: number,
      barBotY: number,
    ): number => {
      const halfW = item.boxWidth * 0.5;
      const halfH = item.boxHeight * 0.5;
      const ox = Math.min(item.x + halfW, entityX + barHalfW) - Math.max(item.x - halfW, entityX - barHalfW);
      if (ox <= 1e-4) {
        return 0;
      }
      const oy = Math.min(item.y + halfH, barBotY) - Math.max(item.y - halfH, barTopY);
      return oy > 1e-4 ? oy : 0;
    };

    const cases = [
      { label: 'unshielded-below', bottomClearance: 16, barTopY: 116.5, barBotY: 125.5 },
      { label: 'shielded-below', bottomClearance: 27, barTopY: 121.0, barBotY: 136.0 },
    ] as const;

    const tiers = [
      { name: 'normal', damage: 42, isCrit: false, armorMitigated: false },
      { name: 'crit', damage: 128, isCrit: true, armorMitigated: false },
      { name: 'armored', damage: 18, isCrit: false, armorMitigated: true },
    ] as const;

    // 1. Direct forced below-feet dodge (both shoulders occupied -> popup MUST land below feet)
    //    for normal, crit, and armored across both unshielded (16) and shielded (27) flipped bars,
    //    then advance the enemy downward at 170 px/s through full lifetime!
    const speedPxPerFrame = 170 / 60;
    for (const c of cases) {
      for (const t of tiers) {
        const pool = new DamageNumberPool(
          { handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20265560 + c.bottomClearance * 13 + t.damage,
          TOP_74_BOUNDS,
        );
        const ex = 270;
        let ey = startEy;
        // Occupy left & right shoulders at shoulder height without encroaching on center below-feet x=270,
        // forcing belowItem cleanly into rawBelowY!
        const shoulderOffset = t.isCrit ? 116 : 66;
        const blockerEntityY = t.isCrit ? 190 : 148;
        pool.spawn({
          x: ex + shoulderOffset,
          y: blockerEntityY,
          damage: 33,
          isCrit: t.isCrit,
          armorMitigated: t.armorMitigated,
          entityX: ex + shoulderOffset,
          entityY: blockerEntityY,
          entityRadius: 18,
        });
        pool.spawn({
          x: ex - shoulderOffset,
          y: blockerEntityY,
          damage: 34,
          isCrit: t.isCrit,
          armorMitigated: t.armorMitigated,
          entityX: ex - shoulderOffset,
          entityY: blockerEntityY,
          entityRadius: 18,
        });

        const belowItem = pool.spawn({
          x: ex,
          y: ey,
          damage: t.damage,
          isCrit: t.isCrit,
          armorMitigated: t.armorMitigated,
          targetId: `top-below-${c.label}-${t.name}`,
          entityX: ex,
          entityY: ey,
          entityRadius: er,
          entityBottomClearancePx: c.bottomClearance,
        });

        assertInsideBounds(belowItem, TOP_74_BOUNDS, `R55-F3 below-feet ${c.label} ${t.name} spawn`);
        expect(
          belowItem.y,
          `Precondition: ${c.label} ${t.name} must dodge below entity feet when shoulders are occupied`,
        ).toBeGreaterThan(ey + er);
        expect(
          measureBelowBarOverlapY(belowItem, ex, c.barTopY, c.barBotY),
          `R55-F3 below-feet ${c.label} ${t.name} spawn must have 0px overlap with flipped bar [${c.barTopY},${c.barBotY}] (pos=${belowItem.y.toFixed(1)}, top=${(belowItem.y - belowItem.boxHeight * 0.5).toFixed(1)})`,
        ).toBe(0);
        expect(
          measureBelowBarOverlapY(belowItem, ex, ey + er, ey + er + c.bottomClearance),
          `R55-F3 below-feet ${c.label} ${t.name} spawn must clear full bottom band [${ey + er},${ey + er + c.bottomClearance}]`,
        ).toBe(0);
        expect(
          countDamageNumberOverlaps(pool.getActiveView()),
          `R55-F3 below-feet ${c.label} ${t.name} spawn 0 popup overlaps`,
        ).toBe(0);

        let prevX = belowItem.x;
        let prevY = belowItem.y;
        for (let f = 0; f < 44; f += 1) {
          ey += speedPxPerFrame;
          pool.syncTargetPositions((id) =>
            id === `top-below-${c.label}-${t.name}` ? { x: ex, y: ey } : null,
          );
          pool.update(16.67);
          const view = pool.getActiveView();
          expect(
            countDamageNumberOverlaps(view),
            `R55-F3 below-feet ${c.label} ${t.name} f=${f} popup overlaps`,
          ).toBe(0);
          const live = view.find((it) => it.id === belowItem.id);
          if (!live) {
            break;
          }
          assertInsideBounds(live, TOP_74_BOUNDS, `R55-F3 below-feet ${c.label} ${t.name} f=${f}`);
          expect(
            Math.hypot(live.x - prevX, live.y - prevY),
            `R55-F3 below-feet ${c.label} ${t.name} f=${f} single-frame jump <= 145px`,
          ).toBeLessThanOrEqual(145);
          prevX = live.x;
          prevY = live.y;
          expect(
            measureBelowBarOverlapY(live, ex, ey + er, ey + er + c.bottomClearance),
            `R55-F3 below-feet ${c.label} ${t.name} f=${f} age=${live.ageMs.toFixed(0)}ms overlaps advancing flipped bar [${(ey + er).toFixed(1)},${(ey + er + c.bottomClearance).toFixed(1)}]`,
          ).toBe(0);
          expect(
            overlapsNonBossFullHull(live, ex, ey, er),
            `R55-F3 below-feet ${c.label} ${t.name} f=${f} overlaps hull`,
          ).toBe(false);
        }
      }
    }

    // 2. Multi-hit burst on top-edge non-Boss across left/center/right lanes (default jitter)
    for (const c of cases) {
      for (const laneX of [96, 270, 444] as const) {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: false },
          20265590 + c.bottomClearance * 7 + laneX,
          TOP_74_BOUNDS,
        );
        let ey = startEy;
        const mobId = `top-burst-${c.label}-${laneX}`;
        for (let f = 0; f < 44; f += 1) {
          if (f > 0) {
            ey += 1.2;
            pool.syncTargetPositions((id) => (id === mobId ? { x: laneX, y: ey } : null));
          }
          if (f < 16 && f % 2 === 0) {
            const spec = tiers[(f / 2) % tiers.length]!;
            pool.spawn({
              x: laneX,
              y: ey,
              damage: spec.damage,
              isCrit: spec.isCrit,
              armorMitigated: spec.armorMitigated,
              targetId: mobId,
              entityX: laneX,
              entityY: ey,
              entityRadius: er,
              entityBottomClearancePx: c.bottomClearance,
            });
          }
          pool.update(16.67);
          const view = pool.getActiveView();
          expect(
            countDamageNumberOverlaps(view),
            `R55-F3 top burst ${c.label} x=${laneX} f=${f} popup overlaps`,
          ).toBe(0);
          for (const it of view) {
            assertInsideBounds(it, TOP_74_BOUNDS, `R55-F3 top burst ${c.label} x=${laneX} f=${f} id=${it.id}`);
            expect(
              measureBelowBarOverlapY(it, laneX, ey + er, ey + er + c.bottomClearance),
              `R55-F3 top burst ${c.label} x=${laneX} f=${f} id=${it.id} overlaps flipped-below bar [${(ey + er).toFixed(1)},${(ey + er + c.bottomClearance).toFixed(1)}]`,
            ).toBe(0);
            expect(
              overlapsNonBossFullHull(it, laneX, ey, er),
              `R55-F3 top burst ${c.label} x=${laneX} f=${f} id=${it.id} overlaps hull`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('[R55-F3 · Compat, Sanitization, Slot Reset & Zero-GC] omitting or passing 0/NaN/-5 clearances is bit-identical, Boss ignores bar pads, slot reuse/eviction/clear resets cleanly, and hot path allocates 0 Arrays', () => {
    const TOP_74_BOUNDS: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 74,
      bottom: 820,
      orientation: 'vertical',
    };

    const runScenario = (
      topVal: number | undefined,
      botVal: number | undefined,
      radius = 20,
    ): string => {
      const pool = new DamageNumberPool({ maxActive: 32, handoffEnabled: false }, 20265601, TOP_74_BOUNDS);
      const out: string[] = [];
      const specs = [
        { x: 270, y: 300, damage: 42, isCrit: false, armorMitigated: false, targetId: 't-mid' },
        { x: 270, y: 300, damage: 128, isCrit: true, armorMitigated: false, targetId: 't-mid' },
        { x: 270, y: 92, damage: 18, isCrit: false, armorMitigated: true, targetId: 't-top' },
      ];
      for (const s of specs) {
        const it = pool.spawn({
          x: s.x,
          y: s.y,
          damage: s.damage,
          isCrit: s.isCrit,
          armorMitigated: s.armorMitigated,
          targetId: s.targetId,
          entityX: s.x,
          entityY: s.y,
          entityRadius: radius,
          ...(topVal !== undefined ? { entityTopClearancePx: topVal } : {}),
          ...(botVal !== undefined ? { entityBottomClearancePx: botVal } : {}),
        });
        out.push(`${it.id}:${it.x}:${it.y}:${it.boxWidth}:${it.boxHeight}`);
      }
      for (let f = 0; f < 10; f += 1) {
        pool.update(16.67);
        for (const it of pool.getActiveView()) {
          out.push(`f${f}:${it.id}:${it.x}:${it.y}`);
        }
      }
      return out.join('|');
    };

    // 1. Omitted vs 0 / NaN / -5 / -Infinity must be bit-identical
    const baseline = runScenario(undefined, undefined, 20);
    expect(runScenario(0, 0, 20)).toBe(baseline);
    expect(runScenario(Number.NaN, Number.NaN, 20)).toBe(baseline);
    expect(runScenario(-5, -12, 20)).toBe(baseline);
    expect(runScenario(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 20)).toBe(baseline);

    // 2. Large Boss (r >= 30) completely ignores non-Boss bar clearances (bit-identical)
    const bossBaseline = runScenario(undefined, undefined, 46);
    expect(runScenario(23, 27, 46)).toBe(bossBaseline);

    // 3. Overflow values clamp safely to 64 without OOB/NaN
    {
      const clampPool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20265610, TOP_74_BOUNDS);
      const clampedTop = clampPool.spawn({
        x: 270,
        y: 350,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 350,
        entityRadius: 20,
        entityTopClearancePx: 999,
      });
      const exact64Pool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20265610, TOP_74_BOUNDS);
      const exact64 = exact64Pool.spawn({
        x: 270,
        y: 350,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 350,
        entityRadius: 20,
        entityTopClearancePx: 64,
      });
      assertInsideBounds(clampedTop, TOP_74_BOUNDS, 'R55-F3 clamped 999');
      expect(clampedTop.x).toBe(exact64.x);
      expect(clampedTop.y).toBe(exact64.y);
    }

    // 4. Slot reuse, eviction, and clear() cleanly reset bar clearance fields to 0
    {
      const pool = new DamageNumberPool({ maxActive: 2, handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20265620, TOP_74_BOUNDS);
      pool.spawn({
        x: 270,
        y: 300,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'evict-a',
        entityX: 270,
        entityY: 300,
        entityRadius: 20,
        entityTopClearancePx: 23,
        entityBottomClearancePx: 27,
      });
      pool.spawn({
        x: 160,
        y: 300,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'evict-b',
        entityX: 160,
        entityY: 300,
        entityRadius: 20,
        entityTopClearancePx: 23,
        entityBottomClearancePx: 27,
      });
      // Evict oldest slot with a plain spawn (no clearance)
      pool.update(100);
      pool.spawn({
        x: 380,
        y: 300,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'plain-after-evict',
        entityX: 380,
        entityY: 300,
        entityRadius: 20,
      });
      const internals = pool as unknown as {
        slots: Array<{
          active: boolean;
          targetId: string | null;
          entityTopClearancePx: number;
          entityBottomClearancePx: number;
        }>;
      };
      const evictedSlot = internals.slots.find((s) => s.active && s.targetId === 'plain-after-evict')!;
      expect(evictedSlot).toBeDefined();
      expect(evictedSlot.entityTopClearancePx).toBe(0);
      expect(evictedSlot.entityBottomClearancePx).toBe(0);

      pool.clear();
      for (const s of internals.slots) {
        expect(s.entityTopClearancePx).toBe(0);
        expect(s.entityBottomClearancePx).toBe(0);
      }
    }

    // 4b. Dynamic syncTargetPositions clearance update (unshielded 17 -> shielded 23 on stationary mob)
    //     and mid-flight setBounds lift (top: 74 -> 134) both keep 0px overhead bar overlap
    {
      const pool = new DamageNumberPool({ handoffEnabled: false, jitterX: 0, jitterY: 0 }, 20265625, TOP_74_BOUNDS);
      const item = pool.spawn({
        x: 270,
        y: 300,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'dyn-mob',
        entityX: 270,
        entityY: 300,
        entityRadius: 20,
        entityTopClearancePx: 17,
      });
      // Initial bottom edge is 241 + 20 = 261 (clear of 17px band [263,280], inside 23px band [257,280])
      expect(item.y + item.boxHeight * 0.5).toBeLessThanOrEqual(263);
      pool.syncTargetPositions((id) =>
        id === 'dyn-mob' ? { x: 270, y: 300, entityTopClearancePx: 23 } : null,
      );
      const afterSync = pool.getActiveView().find((it) => it.id === item.id)!;
      expect(afterSync.y + afterSync.boxHeight * 0.5).toBeLessThanOrEqual(257 + 1e-4);

      // Mid-flight setBounds lift onto a near-top shielded mob (y=190, r=20, topClear=23 -> bar [147,170])
      pool.clear();
      const nearTop = pool.spawn({
        x: 270,
        y: 190,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'lift-mob',
        entityX: 270,
        entityY: 190,
        entityRadius: 20,
        entityTopClearancePx: 23,
      });
      expect(nearTop.y + nearTop.boxHeight * 0.5).toBeLessThanOrEqual(147);
      pool.setBounds(TOP_134_BOUNDS);
      const afterLift = pool.getActiveView().find((it) => it.id === nearTop.id)!;
      assertInsideBounds(afterLift, TOP_134_BOUNDS, 'R55-F3 setBounds lift');
      const halfW = afterLift.boxWidth * 0.5;
      const halfH = afterLift.boxHeight * 0.5;
      const barOverlapX =
        Math.min(afterLift.x + halfW, 270 + 24) - Math.max(afterLift.x - halfW, 270 - 24);
      const barOverlapY =
        Math.min(afterLift.y + halfH, 170) - Math.max(afterLift.y - halfH, 147);
      expect(barOverlapX > 1e-4 && barOverlapY > 1e-4).toBe(false);
    }

    // 5. Zero-GC check on hot path with bar clearances enabled
    {
      const pool = new DamageNumberPool({ maxActive: 32, handoffEnabled: false }, 20265630, TOP_74_BOUNDS);
      for (let i = 0; i < 8; i += 1) {
        pool.spawn({
          x: 140 + i * 35,
          y: 260,
          damage: 30 + i,
          isCrit: i % 3 === 0,
          armorMitigated: i % 3 === 1,
          entityX: 140 + i * 35,
          entityY: 260,
          entityRadius: 18,
          entityTopClearancePx: 23,
          entityBottomClearancePx: 27,
        });
      }
      pool.getActiveView();
      pool.clear();

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const concatSpy = vi.spyOn(Array.prototype, 'concat');

      let my = 92;
      for (let f = 0; f < 16; f += 1) {
        my += 2;
        pool.syncTargetPositions((id) => (id === 'gc-mob' ? { x: 270, y: my } : null));
        if (f % 3 === 0) {
          pool.spawnBatch([
            {
              x: 270,
              y: my,
              damage: 42,
              isCrit: f === 3,
              armorMitigated: f === 6,
              targetId: 'gc-mob',
              entityX: 270,
              entityY: my,
              entityRadius: 18,
              entityTopClearancePx: 23,
              entityBottomClearancePx: 27,
            },
          ]);
        }
        pool.update(16.67);
        pool.getActiveView();
      }

      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(concatSpy).not.toHaveBeenCalled();
    }
  });

  it('[R57-F1 / R58-D1 · P1 · 60Hz Smooth Moving Boss Cumulative Backoff Reset] 1.5px/frame smooth Boss locomotion resets bossSilhouetteBackoffFrames after >4px cumulative travel while ±2px anchor micro-jitter preserves 12-frame backoff with zero GC', () => {
    const compactBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 220,
      bottom: 560,
      orientation: 'vertical',
    };

    // 1. Stationary / micro-jitter (±2px oscillation around anchor) MUST preserve 12-frame backoff 100%
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265701,
        compactBounds,
      );
      const anchorX = 270;
      const anchorY = 380;
      const bossR = 44;
      pool.setBossSilhouetteExclusion(anchorX, anchorY, bossR);

      for (let i = 0; i < 58; i += 1) {
        const col = i % 8;
        const row = Math.floor(i / 8);
        const x = 82 + col * 54;
        const y = 256 + row * 40;
        pool.spawn({
          x,
          y,
          damage: 35 + (i % 9) * 4,
          isCrit: i % 11 === 0,
          armorMitigated: i % 7 === 0,
          targetId: `jitter-mob-${i}`,
          entityX: x,
          entityY: y,
          entityRadius: 12,
        });
      }

      pool.update(16.67);
      const warmupView = pool.getActiveView();
      const overlappingIds: number[] = [];
      for (const it of warmupView) {
        if (overlapsBossSilhouette(it, anchorX, anchorY, bossR)) {
          overlappingIds.push(it.id);
        }
      }
      expect(overlappingIds.length).toBeGreaterThanOrEqual(3);

      const internals = pool as unknown as {
        bossSilhouetteBackoffFrames: Uint8Array;
        slots: Array<{ active: boolean; id: number }>;
      };
      const getMaxBackoff = (): number => {
        let maxB = 0;
        for (let i = 0; i < internals.slots.length; i += 1) {
          const s = internals.slots[i];
          if (s && s.active && overlappingIds.includes(s.id)) {
            const b = internals.bossSilhouetteBackoffFrames[i] ?? 0;
            if (b > maxB) {
              maxB = b;
            }
          }
        }
        return maxB;
      };
      const startBackoff = getMaxBackoff();
      expect(startBackoff).toBeGreaterThanOrEqual(11);

      const evictSpy = vi.spyOn(
        pool as unknown as { tryRelocateSlotOutOfBossSilhouette: (...args: unknown[]) => boolean },
        'tryRelocateSlotOutOfBossSilhouette',
      );
      const jitterOffsets: ReadonlyArray<readonly [number, number]> = [
        [0, 2],
        [0, -2],
        [2, 0],
        [-2, 0],
        [1.5, 1.5],
        [-1.5, -1.5],
      ];
      let expectedBackoff = startBackoff;
      for (let f = 0; f < jitterOffsets.length; f += 1) {
        const [ox, oy] = jitterOffsets[f]!;
        pool.setBossSilhouetteExclusion(anchorX + ox, anchorY + oy, bossR);
        expect(
          getMaxBackoff(),
          `R57-F1 micro-jitter step ${f} (${ox},${oy}) must NOT reset backoff before update`,
        ).toBe(expectedBackoff);
        pool.update(16.67);
        pool.getActiveView();
        expectedBackoff -= 1;
        expect(
          getMaxBackoff(),
          `R57-F1 micro-jitter step ${f} must preserve smooth backoff countdown`,
        ).toBe(expectedBackoff);
      }
      expect(
        evictSpy.mock.calls.length,
        'R57-F1 ±2px micro-jitter around anchor must preserve full 12-frame backoff without premature eviction',
      ).toBe(0);
    }

    // 2. Smooth 60 FPS Boss locomotion at 1.5 px/frame (< 4px/frame Ironspine P3 lunge speed) across
    //    4 frames (6.0px cumulative) MUST reset bossSilhouetteBackoffFrames to 0 and immediately vacate hull!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265702,
        TOP_66_BOUNDS,
      );
      const bossX = 270;
      let bossY = 260;
      const bossR = 44;
      const solo = pool.spawn({
        x: bossX,
        y: bossY + 44,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        entityX: bossX,
        entityY: bossY + 44,
        entityRadius: 14,
      });
      pool.update(130);
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

      const internals = pool as unknown as {
        bossSilhouetteBackoffFrames: Uint8Array;
        slots: Array<{ active: boolean; id: number; x: number; y: number; startX: number; startY: number }>;
      };
      const soloIdx = internals.slots.findIndex((s) => s.active && s.id === solo.id);
      expect(soloIdx).toBeGreaterThanOrEqual(0);
      const soloSlot = internals.slots[soloIdx]!;
      soloSlot.x = bossX;
      soloSlot.y = bossY;
      soloSlot.startX = bossX;
      soloSlot.startY = bossY;
      internals.bossSilhouetteBackoffFrames[soloIdx] = 12;

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const concatSpy = vi.spyOn(Array.prototype, 'concat');

      // Frame 1: +1.5px (cumulative 1.5px <= 4px) -> still backed off
      bossY += 1.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      expect(internals.bossSilhouetteBackoffFrames[soloIdx]).toBe(12);

      // Frame 2: +1.5px (cumulative 3.0px <= 4px) -> still backed off
      bossY += 1.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      expect(internals.bossSilhouetteBackoffFrames[soloIdx]).toBe(12);

      // Frame 3: +1.5px (cumulative 4.5px > 4px) -> MUST reset backoff to 0 AND re-anchor!
      bossY += 1.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      expect(
        internals.bossSilhouetteBackoffFrames[soloIdx],
        'R57-F1: 3x 1.5px/frame (4.5px cumulative > 4px) MUST reset bossSilhouetteBackoffFrames to 0',
      ).toBe(0);

      // Frame 4: +1.5px (6.0px total, 1.5px from new anchor) -> slot immediately escapes moving Boss hull
      bossY += 1.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      pool.update(16.67);
      const view = pool.getActiveView();
      const escaped = view.find((it) => it.id === solo.id)!;
      assertInsideBounds(escaped, TOP_66_BOUNDS, 'R57-F1 smooth 1.5px/frame escaped');
      expect(
        overlapsBossSilhouette(escaped, bossX, bossY, bossR),
        `R57-F1: smooth 1.5px/frame Boss locomotion must let backed-off popup (${escaped.x.toFixed(1)},${escaped.y.toFixed(1)}) vacate Boss (${bossX},${bossY})`,
      ).toBe(false);

      // Cumulative extent expansion (+1.5px/frame on halfWidth across 3 frames = 4.5px > 4px) also resets backoff
      const baseHalfW = bossR * 0.9;
      internals.bossSilhouetteBackoffFrames[soloIdx] = 10;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, { halfWidth: baseHalfW + 1.5 });
      expect(internals.bossSilhouetteBackoffFrames[soloIdx]).toBe(10);
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, { halfWidth: baseHalfW + 3.0 });
      expect(internals.bossSilhouetteBackoffFrames[soloIdx]).toBe(10);
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, { halfWidth: baseHalfW + 4.5 });
      expect(
        internals.bossSilhouetteBackoffFrames[soloIdx],
        'R57-F1: cumulative >4px halfWidth extent growth must reset bossSilhouetteBackoffFrames to 0',
      ).toBe(0);

      // clearBossSilhouetteExclusion() and clear() cleanly reset backoff anchor so reactivation starts fresh
      pool.clearBossSilhouetteExclusion();
      pool.setBossSilhouetteExclusion(bossX, 400, bossR);
      internals.bossSilhouetteBackoffFrames[soloIdx] = 9;
      pool.setBossSilhouetteExclusion(bossX, 402, bossR);
      expect(internals.bossSilhouetteBackoffFrames[soloIdx]).toBe(9);

      pool.clear();
      pool.setBossSilhouetteExclusion(bossX, 500, bossR);
      const fresh = pool.spawn({
        x: bossX,
        y: 500,
        damage: 24,
        isCrit: false,
        armorMitigated: false,
      });
      const freshIdx = internals.slots.findIndex((s) => s.active && s.id === fresh.id);
      internals.bossSilhouetteBackoffFrames[freshIdx] = 8;
      pool.setBossSilhouetteExclusion(bossX, 502, bossR);
      expect(internals.bossSilhouetteBackoffFrames[freshIdx]).toBe(8);
      pool.setBossSilhouetteExclusion(bossX, 504.5, bossR);
      expect(internals.bossSilhouetteBackoffFrames[freshIdx]).toBe(0);

      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(concatSpy).not.toHaveBeenCalled();
    }
  });
});
