import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import { ROAD_LEFT, ROAD_RIGHT, TOP_ENGAGE_Y } from '../src/sim/index.ts';

const ROAD_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: TOP_ENGAGE_Y,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_CEILING_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const HULL_RIM_PAD_PX = 2;
const BOSS_CROWN_CLAMP_PAD_PX = 0.5;
const OVERLAP_GAP_X = 6;
const OVERLAP_GAP_Y = 4;

function softBodyOverlapAreaAt(
  cx: number,
  cy: number,
  boxWidth: number,
  boxHeight: number,
  bodies: readonly [number, number, number][],
): number {
  const halfW = boxWidth * 0.5;
  const halfH = boxHeight * 0.5;
  let area = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    const [bx, by, rawR] = bodies[i]!;
    const br = rawR + HULL_RIM_PAD_PX;
    const reqX = halfW + br;
    const reqY = halfH + br;
    const absDx = Math.abs(cx - bx);
    const absDy = Math.abs(cy - by);
    if (absDx < reqX && absDy < reqY) {
      area += (reqX - absDx) * (reqY - absDy);
    }
  }
  return area;
}

function softBodyOverlapArea(
  item: DamageNumberItem,
  bodies: readonly [number, number, number][],
): number {
  return softBodyOverlapAreaAt(item.x, item.y, item.boxWidth, item.boxHeight, bodies);
}

function overlapsRect(
  item: DamageNumberItem,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.x + halfW > minX + 1e-4 &&
    item.x - halfW < maxX - 1e-4 &&
    item.y + halfH > minY + 1e-4 &&
    item.y - halfH < maxY - 1e-4
  );
}

function overlapsBossSilhouetteStrictAt(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  const halfW = boxWidth * 0.5;
  const halfH = boxHeight * 0.5;
  return (
    Math.abs(x - bossX) < halfW + halfWidth &&
    y + halfH > bossY - topExtent &&
    y - halfH < bossY + bottomExtent
  );
}

function overlapsBossSilhouetteStrict(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  return overlapsBossSilhouetteStrictAt(
    item.x,
    item.y,
    item.boxWidth,
    item.boxHeight,
    bossX,
    bossY,
    halfWidth,
    topExtent,
    bottomExtent,
  );
}

function overlapsPaddedBossSilhouetteAt(
  x: number,
  y: number,
  boxWidth: number,
  boxHeight: number,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  const halfW = boxWidth * 0.5;
  const halfH = boxHeight * 0.5;
  return (
    Math.abs(x - bossX) < halfW + halfWidth + BOSS_CROWN_CLAMP_PAD_PX &&
    y + halfH > bossY - topExtent - BOSS_CROWN_CLAMP_PAD_PX &&
    y - halfH < bossY + bottomExtent + BOSS_CROWN_CLAMP_PAD_PX
  );
}

function overlapsPaddedBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  return overlapsPaddedBossSilhouetteAt(
    item.x,
    item.y,
    item.boxWidth,
    item.boxHeight,
    bossX,
    bossY,
    halfWidth,
    topExtent,
    bottomExtent,
  );
}

function packBodies(
  bodies: readonly [number, number, number][],
  ids: readonly (string | null)[],
): { readonly flat: number[]; readonly ids: (string | null)[] } {
  const flat: number[] = [];
  for (let i = 0; i < bodies.length; i += 1) {
    const [bx, by, br] = bodies[i]!;
    flat.push(bx, by, br);
  }
  return { flat, ids: [...ids] };
}

function calibrateNegativeJitterX(
  anchorX: number,
  anchorY: number,
  desiredDeltaX: number,
  bounds: RenderRoadBounds,
): { readonly seed: number; readonly jitterX: number } {
  for (let seed = 20261410; seed < 20261480; seed += 1) {
    const probe = new DamageNumberPool(
      { jitterX: 2, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      seed,
    );
    probe.setBounds(bounds);
    probe.spawn({
      x: anchorX,
      y: anchorY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const dx = probe.getActiveView()[0]!.x - anchorX;
    if (dx < -0.25) {
      const jitterX = (2 * Math.abs(desiredDeltaX)) / Math.abs(dx);
      return { seed, jitterX };
    }
  }
  throw new Error('Failed to find deterministic negative-jitter seed');
}

describe('[R141-1 · P1] Boss 0.5px Padding Closure (Seeded-SoftFb Contamination, Flipped-Bar Snap-Back & RingBase Projection)', () => {
  it('R141-1.1 Path A: contaminated seededSoftFb (350.3888, 90) inside 0.5px Boss pad from pre-Boss tryPickEntityDodgePocket is purged before tryPickBossSilhouetteDodgePocket and Pass 1', () => {
    const bossX = 270;
    const bossY = 128;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };
    const escortX = 300.2;
    const escortY = 96;
    const escortR = 14;

    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261411,
    );
    probe.setBounds(TOP_CEILING_BOUNDS);
    probe.spawn({
      targetId: 'path-a-probe',
      x: 200,
      y: 420,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const sample = { ...probe.getActiveView()[0]! };
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;

    // Pre-Boss top-edge tryPickEntityDodgePocket produces shoulder x = 300.2 + 14 + halfW + 10 = 350.3888
    // at py = 91.1 and upperShoulderY = 90.0: strictly outside Boss (350.1888) yet inside 0.5px pad (350.6888)!
    const contaminatedX = escortX + escortR + halfW + 10; // 350.3888
    const contaminatedY = 90;
    const rightOutX = bossX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX; // 350.6888
    const leftOutX = bossX - bossHalfW - halfW - BOSS_CROWN_CLAMP_PAD_PX; // 189.3112
    const belowBossY = bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX; // 198.5
    const stepX = Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2);

    expect(contaminatedX).toBeCloseTo(350.3888, 4);
    expect(rightOutX).toBeCloseTo(350.6888, 4);
    expect(
      overlapsBossSilhouetteStrictAt(
        contaminatedX,
        contaminatedY,
        sample.boxWidth,
        sample.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(
        contaminatedX,
        contaminatedY,
        sample.boxWidth,
        sample.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(true);

    // Light-graze neighbor at y=104 (< 105 so no overhead bar bias):
    // overlaps contaminated (350.3888, 90) by 0.1px horizontally (~2.2 px²),
    // overlaps (350.3888, 91.1) by ~2.31 px²,
    // overlaps Boss-clear (350.6888, 91.1) by 0.4px (~9.24 px²)!
    // Without purging contaminated seededSoftFb, (350.3888, 90) swallows (350.6888, 91.1) inside
    // considerSeededSoftFallback and is committed by Pass 1 inside the 0.5px Boss pad!
    const grazeX = contaminatedX + halfW - 0.1 + (14 + HULL_RIM_PAD_PX);
    const grazeY = 104;
    // Surround all other Boss-dodge pockets and Pass 1 rings 1..3 heavily WITHOUT touching
    // (350.3888, 90) or (350.6888, 91.1) so the only small-graze candidate outside the pad is (350.6888, 91.1)!
    const crowd: [number, number, number][] = [
      [grazeX, grazeY, 14], // light graze on (350.3888, 90) & (350.6888, 91.1), heavy on rightOutX + stepX
      [rightOutX + 18, 91.1 + stepY + 14, 24], // covers c=2 & lower-right rings without touching y=91.1 (bottom=111.1)
      [rightOutX + 18, 91.1 + stepY * 2 + 10, 28], // covers c=4 & lower-right rings
      [rightOutX + stepX + 20, 91.1 + 35, 36], // saturates right flank rings without touching rightOutX
      [leftOutX - 18, 91.1, 30], // covers leftOutX upper
      [leftOutX - 18, 91.1 + stepY, 30], // covers leftOutX mid
      [leftOutX - 18, 91.1 + stepY * 2, 30], // covers leftOutX lower
      [leftOutX - 75, 130, 50], // saturates far-left Pass 1 rings
      [250, belowBossY + 26, 46], // covers below Boss center/left
      [340, belowBossY + 26, 46], // covers below Boss right
      [185, belowBossY + 26, 46], // covers below Boss far-left
    ];

    // Preconditions: contaminated (350.3888, 90) strictly beats (350.3888, 91.1) and Boss-clear (350.6888, 91.1)
    const areaContam90 = softBodyOverlapAreaAt(
      contaminatedX,
      contaminatedY,
      sample.boxWidth,
      sample.boxHeight,
      crowd,
    );
    const areaContam91 = softBodyOverlapAreaAt(
      contaminatedX,
      91.1,
      sample.boxWidth,
      sample.boxHeight,
      crowd,
    );
    const areaClear91 = softBodyOverlapAreaAt(
      rightOutX,
      91.1,
      sample.boxWidth,
      sample.boxHeight,
      crowd,
    );
    expect(areaContam90).toBeGreaterThan(1e-4);
    expect(areaContam90).toBeLessThan(areaContam91);
    expect(areaContam91).toBeLessThan(areaClear91);
    expect(areaClear91).toBeLessThan(20);

    const allBodies: [number, number, number][] = [[escortX, escortY, escortR], ...crowd];
    const packed = packBodies(allBodies, [
      'esc-r141-a',
      ...crowd.map((_, i) => `crowd-a-${i}`),
    ]);

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261411,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    pool.setNonBossBodyAvoidance(packed.flat, allBodies.length, packed.ids);
    pool.spawn({
      targetId: 'esc-r141-a',
      x: escortX,
      y: escortY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: escortX,
      entityY: escortY,
      entityRadius: escortR,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      softBodyOverlapArea(item, [[escortX, escortY, escortR]]),
      'must remain clear of own escort body',
    ).toBe(0);
    expect(
      overlapsBossSilhouetteStrict(item, bossX, bossY, bossHalfW, bossTop, bossBot),
      'must remain strictly clear of Boss silhouette',
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(item, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Path A must purge contaminated seededSoftFb (${contaminatedX.toFixed(4)}, ${contaminatedY}) and land outside 0.5px Boss pad (got ${item.x.toFixed(4)}, ${item.y.toFixed(4)})`,
    ).toBe(false);
    expect(
      item.x,
      'must land at or beyond Boss padded right edge (350.6888), not contaminated 350.3888',
    ).toBeGreaterThanOrEqual(rightOutX - 1e-4);

    // Subcase A2: L6569 top-edge tryPickEntityDodgePocket guard under bossSilhouetteDodgeDeferred === true
    // when all entity-dodge pockets overlap neighbors (reaching considerSeededSoftFallback inside L6569):
    // avoidPaddedBossSilhouette === true must block (350.3888, 135.1) from seeding seededSoftFb too!
    const bossY2 = 146;
    const escortY2 = 140;
    const shoulderY2 = escortY2 - escortR * 0.35; // 135.1
    const belowBossY2 = bossY2 + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX; // 216.5
    const grazeX2 = contaminatedX + halfW - 0.1 + (14 + HULL_RIM_PAD_PX);
    const crowd2: [number, number, number][] = [
      [grazeX2, shoulderY2, 14], // light graze on (350.3888, 135.1) (~4px²) & (350.6888, 142) (~16px²)
      [rightOutX + 18, 96, 28], // covers c=0 (350.6888, 96) & upper-right rings
      [rightOutX + 18, 188, 28], // covers c=4 & lower-right rings
      [rightOutX + stepX + 20, 140, 36], // saturates right flank
      [leftOutX - 18, 96, 30],
      [leftOutX - 18, 142, 30],
      [leftOutX - 18, 188, 30],
      [leftOutX - 75, 142, 50],
      [250, belowBossY2 + 24, 46],
      [340, belowBossY2 + 24, 46],
      [185, belowBossY2 + 24, 46],
    ];
    const bodies2: [number, number, number][] = [[escortX, escortY2, escortR], ...crowd2];
    const packed2 = packBodies(bodies2, [
      'esc-r141-l6569',
      ...crowd2.map((_, i) => `crowd-l6569-${i}`),
    ]);
    const pool2 = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261411,
    );
    pool2.setBounds(TOP_CEILING_BOUNDS);
    pool2.setBossSilhouetteExclusion(bossX, bossY2, 56, bossExt);
    pool2.setNonBossBodyAvoidance(packed2.flat, bodies2.length, packed2.ids);
    pool2.spawn({
      targetId: 'esc-r141-l6569',
      x: escortX,
      y: escortY2,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: escortX,
      entityY: escortY2,
      entityRadius: escortR,
    });
    const item2 = pool2.getActiveView()[0]!;
    expect(item2).toBeDefined();
    expect(softBodyOverlapArea(item2, [[escortX, escortY2, escortR]])).toBe(0);
    expect(
      overlapsPaddedBossSilhouette(item2, bossX, bossY2, bossHalfW, bossTop, bossBot),
      `L6569 tryPickEntityDodgePocket considerSeededSoftFallback must respect avoidPaddedBossSilhouette (got ${item2.x.toFixed(4)}, ${item2.y.toFixed(4)})`,
    ).toBe(false);
  });

  it('R141-1.2 Path B: flipped-bar snap-back (L6193) and flipped-bar dodge (L3733) NEVER pull a padded-clear jittered spawn (188.8730) back into 0.5px Boss pad anchor (189.6112)', () => {
    const bossX = 270;
    const bossY = 128;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };

    const anchorX = 189.6112;
    const targetInitialX = 188.873;
    const desiredDeltaX = targetInitialX - anchorX; // -0.7382

    // Subcase B1: Mid-Boss Y (y = 128) — bar overlaps initialX = 188.8730 (left edge 162.6842 < 163.0)
    // while missing anchorX = 189.6112 (left edge 163.4224 > 163.0).
    // Tests BOTH L6193 snap-back AND L3733 tryPickNonBossFlippedBarDodgePocket c=1 (anchorX, belowY=155)!
    const cal1 = calibrateNegativeJitterX(anchorX, 128, desiredDeltaX, TOP_CEILING_BOUNDS);
    const verify1 = new DamageNumberPool(
      { jitterX: cal1.jitterX, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      cal1.seed,
    );
    verify1.setBounds(TOP_CEILING_BOUNDS);
    verify1.spawn({ x: anchorX, y: 128, damage: 55, isCrit: false, armorMitigated: false });
    const rawJittered1 = verify1.getActiveView()[0]!;
    expect(rawJittered1.x).toBeCloseTo(targetInitialX, 4);
    expect(
      overlapsBossSilhouetteStrictAt(
        anchorX,
        128,
        rawJittered1.boxWidth,
        rawJittered1.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(
        anchorX,
        128,
        rawJittered1.boxWidth,
        rawJittered1.boxHeight,
        bossX,
        bossY,
        bossHalfW,
        bossTop,
        bossBot,
      ),
    ).toBe(true);
    expect(
      overlapsPaddedBossSilhouette(rawJittered1, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);

    const barMid: [number, number, number, number] = [110, 163.0, 123, 133];
    expect(overlapsRect(rawJittered1, barMid[0], barMid[1], barMid[2], barMid[3])).toBe(true);
    expect(
      overlapsRect({ ...rawJittered1, x: anchorX }, barMid[0], barMid[1], barMid[2], barMid[3]),
    ).toBe(false);

    const poolB1 = new DamageNumberPool(
      { jitterX: cal1.jitterX, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      cal1.seed,
    );
    poolB1.setBounds(TOP_CEILING_BOUNDS);
    poolB1.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    poolB1.setNonBossFlippedBarExclusions(barMid, 1);
    poolB1.spawn({ x: anchorX, y: 128, damage: 55, isCrit: false, armorMitigated: false });

    const itemB1 = poolB1.getActiveView()[0]!;
    expect(itemB1).toBeDefined();
    expect(countDamageNumberOverlaps(poolB1.getActiveView())).toBe(0);
    expect(
      Math.abs(itemB1.x - anchorX),
      `Path B1 must NOT snap back to anchorX=${anchorX} inside 0.5px Boss pad (got ${itemB1.x.toFixed(4)}, ${itemB1.y.toFixed(4)})`,
    ).toBeGreaterThan(0.05);
    expect(
      overlapsPaddedBossSilhouette(itemB1, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Path B1 must clear 0.5px Boss pad (got ${itemB1.x.toFixed(4)}, ${itemB1.y.toFixed(4)})`,
    ).toBe(false);
    expect(
      overlapsRect(itemB1, barMid[0], barMid[1], barMid[2], barMid[3]),
      'Path B1 must not overlap flipped bar',
    ).toBe(false);

    // Subcase B2: Lower-Boss edge (y = 176) where bar belowY = 203 > bossBottomY + halfH + 0.5 (198.5),
    // strictly isolating L6193 snap-back (even independent of L3733) AND verifying nonBossSoftAvoidCount > 0 too!
    const barLow: [number, number, number, number] = [110, 163.0, 171, 181];
    const cal2 = calibrateNegativeJitterX(anchorX, 176, desiredDeltaX, TOP_CEILING_BOUNDS);
    const poolB2 = new DamageNumberPool(
      { jitterX: cal2.jitterX, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      cal2.seed,
    );
    poolB2.setBounds(TOP_CEILING_BOUNDS);
    poolB2.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    poolB2.setNonBossFlippedBarExclusions(barLow, 1);
    poolB2.setNonBossBodyAvoidance([420, 420, 12], 1, ['far-n']);
    poolB2.spawn({ x: anchorX, y: 176, damage: 55, isCrit: false, armorMitigated: false });

    const itemB2 = poolB2.getActiveView()[0]!;
    expect(itemB2).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(itemB2, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Path B2 must not snap back to (${anchorX}, 176) inside 0.5px Boss pad (got ${itemB2.x.toFixed(4)}, ${itemB2.y.toFixed(4)})`,
    ).toBe(false);
    expect(
      overlapsRect(itemB2, barLow[0], barLow[1], barLow[2], barLow[3]),
      'Path B2 must not overlap flipped bar',
    ).toBe(false);
    expect(
      Math.hypot(itemB2.x - anchorX, itemB2.y - 176),
      'Path B2 must move away from un-jittered pad-violating anchor (189.6112, 176)',
    ).toBeGreaterThan(1);
  });

  it('R141-1.3 Companion L6633: under bossSilhouetteDodgeDeferred, ringBaseX rejects tight projBossX inside 0.5px Boss pad instead of shifting Pass 1 off anchorX', () => {
    // Narrow road where padded flanks (189.3112 / 350.6888) sit outside [safeMinX=189.6, safeMaxX=350.4],
    // while strict tight flanks (189.8112 / 350.1888) fit inside [safeMinX, safeMaxX]!
    // projectOutsideBossSilhouetteX returns tightLeft = 189.8112 (inside 0.5px Boss pad!).
    const narrowBounds: RenderRoadBounds = {
      left: 153.6,
      right: 386.4,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };

    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261413,
    );
    probe.setBounds(narrowBounds);
    probe.spawn({ x: 250, y: 420, damage: 55, isCrit: false, armorMitigated: false });
    const sample = { ...probe.getActiveView()[0]! };
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;

    const safeMinX = narrowBounds.left + Math.max(36, halfW + 4); // 189.6
    const safeMaxX = narrowBounds.right - Math.max(36, halfW + 4); // 350.4
    const tightLeft = bossX - bossHalfW - halfW; // 189.8112
    const leftEdge = tightLeft - BOSS_CROWN_CLAMP_PAD_PX; // 189.3112
    const tightRight = bossX + bossHalfW + halfW; // 350.1888
    const rightEdge = tightRight + BOSS_CROWN_CLAMP_PAD_PX; // 350.6888
    expect(leftEdge).toBeLessThan(safeMinX);
    expect(safeMinX).toBeLessThanOrEqual(tightLeft);
    expect(tightRight).toBeLessThanOrEqual(safeMaxX);
    expect(safeMaxX).toBeLessThan(rightEdge);

    // Spawn at anchor (250, 260): bossPrefSide = -1 -> projBossX = tightLeft = 189.8112.
    // stepX = floor((350.4 - 189.6) * 0.25) = 40, stepY = 35.
    // At ty = 260 - 3 * 35 = 155 (above Boss aboveY = 183.5, dist = 105 <= 125):
    // Flanking bodies at (205, 155, r=12) and (295, 155, r=12) leave x = 250 STRICTLY CLEAR (bodyArea === 0),
    // while EVERY tightLeft-shifted Pass 1 column (189.8112, 229.8112, 269.8112, 309.8112) overlaps them!
    const aboveY = bossY - bossTop - halfH - BOSS_CROWN_CLAMP_PAD_PX; // 183.5
    const belowY = bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX; // 330.5
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2); // 46
    const bodies: [number, number, number][] = [
      [205, 155, 12], // blocks tightLeft columns 189.8 & 229.8 at y=155, clears x=250!
      [295, 155, 12], // blocks tightLeft columns 269.8 & 309.8 at y=155, clears x=250!
      [250, aboveY + 12, 14], // covers Boss-dodge c=7 (250, 183.5) without touching (250, 155)!
      [250 + 60, aboveY + 12, 14], // covers c=8
      [250 - 60, aboveY + 12, 14], // covers c=9
      [250, aboveY - stepY - 22, 14], // covers c=20 (250, 137.5 -> bottom 157.5? wait keep clear of y=155!)
      [250, belowY, 24], // covers c=16
      [250 + 60, belowY, 24], // covers c=17
      [250 - 60, belowY, 24], // covers c=18
      [250, belowY + stepY, 32], // covers c=21 & lower Pass 1 rings (y=365)
      [205, 365, 24], // covers lower-left Pass 1 ring-3
      [295, 365, 24], // covers lower-right Pass 1 ring-3
    ];
    // Adjust c=20 blocker so it overlaps (250, aboveY - stepY = 137.5) WITHOUT touching (250, 155)!
    // (250, 155) top edge is 135.0; (250, 137.5) top edge is 117.5.
    // Put r=14 body (hull rim 16) at y = 118: bottom rim = 134.0 < 135.0 (clears (250, 155)!),
    // while overlapping (250, 137.5) by 134.0 - 117.5 = 16.5px!
    bodies[5] = [250, 118, 14];

    // Preconditions:
    // 1) (250, 155) has bodyArea === 0
    expect(softBodyOverlapAreaAt(250, 155, sample.boxWidth, sample.boxHeight, bodies)).toBe(0);
    // 2) Every tightLeft-shifted Pass 1 column at y=155 has bodyArea > 0
    for (const badColX of [tightLeft, tightLeft + 40, tightLeft + 80, tightLeft + 120]) {
      expect(
        softBodyOverlapAreaAt(badColX, 155, sample.boxWidth, sample.boxHeight, bodies),
        `tightLeft-shifted column x=${badColX.toFixed(2)} at y=155 must overlap flank bodies`,
      ).toBeGreaterThan(0);
    }
    // 3) Every in-bounds Boss-dodge above/below pocket has bodyArea > 0
    for (const [bx, by] of [
      [250, aboveY],
      [250 + Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2), aboveY],
      [250 - Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2), aboveY],
      [250, aboveY - stepY],
      [250, belowY],
      [250 + Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2), belowY],
      [250 - Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2), belowY],
      [250, belowY + stepY],
    ] as const) {
      if (bx >= safeMinX && bx <= safeMaxX) {
        expect(
          softBodyOverlapAreaAt(bx, by, sample.boxWidth, sample.boxHeight, bodies),
          `Boss-dodge pocket (${bx.toFixed(1)}, ${by.toFixed(1)}) must be blocked`,
        ).toBeGreaterThan(0);
      }
    }

    const packed = packBodies(
      bodies,
      bodies.map((_, i) => `l6633-n-${i}`),
    );
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261413,
    );
    pool.setBounds(narrowBounds);
    // Pin an active popup at (tightLeft, 260) so Boss-dodge c=22 (tightLeft, 260) is packed-blocked
    // and cannot commit or seed inside the 0.5px pad, forcing Boss-dodge to defer!
    pool.spawn({ x: tightLeft, y: 260, damage: 9, isCrit: false, armorMitigated: true });
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    pool.setNonBossBodyAvoidance(packed.flat, bodies.length, packed.ids);
    pool.spawn({
      targetId: 'l6633-target',
      x: 250,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView().find((it) => it.damage === 55)!;
    expect(item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      overlapsPaddedBossSilhouette(item, bossX, bossY, bossHalfW, bossTop, bossBot),
      `L6633 must keep placement clear of 0.5px Boss pad (got ${item.x.toFixed(2)}, ${item.y.toFixed(2)})`,
    ).toBe(false);
    expect(
      softBodyOverlapArea(item, bodies),
      `L6633 must reject pad-violating tightLeft ringBaseX so Pass 1 finds clear (250, 155) with bodyArea === 0 (got ${item.x.toFixed(2)}, ${item.y.toFixed(2)})`,
    ).toBe(0);
    expect(item.x).toBeCloseTo(250, 2);
    expect(item.y).toBeCloseTo(155, 2);
  });

  it('R141-1.4 nonBossSoftAvoidCount === 0 preserves R139-1.6 bit-for-bit golden coordinates across never-set, explicit-null, and clear resets', () => {
    const bar: [number, number, number, number] = [240, 300, 118, 128];
    const GOLDEN_SNAP0 = [
      { id: 1, x: 270, y: 150, w: 52.3776, h: 40 },
      { id: 2, x: 329.65177044570447, y: 146.33006547350436, w: 48.711168, h: 37 },
      { id: 3, x: 336.28880000000004, y: 260, w: 52.3776, h: 40 },
      { id: 4, x: 400.89815745015744, y: 173.03954680148513, w: 81, h: 77 },
      { id: 5, x: 230.08876507394015, y: 203.6687635780871, w: 50.8, h: 22.400000000000002 },
      { id: 6, x: 319.77894449715615, y: 90, w: 52.3776, h: 40 },
    ];
    const GOLDEN_SNAP2 = [
      { id: 1, x: 270.2229638559326, y: 150, w: 52.3776, h: 40 },
      { id: 2, x: 330.0976981575697, y: 139.43713058094653, w: 48.711168, h: 37 },
      { id: 3, x: 336.51176385593266, y: 251.98495942725833, w: 52.3776, h: 40 },
      { id: 4, x: 401.34592428913675, y: 165.43856651016955, w: 81, h: 77 },
      { id: 5, x: 229.87004726625852, y: 196.9182139582838, w: 50.8, h: 22.400000000000002 },
      { id: 6, x: 320.00190835308877, y: 90, w: 52.3776, h: 40 },
    ];

    for (const mode of ['never-set', 'explicit-null', 'nonempty-then-clear'] as const) {
      const pool = new DamageNumberPool({ jitterX: 8, jitterY: 6 }, 20261398);
      pool.setBounds(TOP_CEILING_BOUNDS);
      pool.setNonBossFlippedBarExclusions(bar, 1);
      pool.setBossSilhouetteExclusion(270, 260, 44);
      if (mode === 'nonempty-then-clear') {
        const seeded = packBodies([[270, 150, 16], [336, 260, 16]], ['tmp-a', 'tmp-b']);
        pool.setNonBossBodyAvoidance(seeded.flat, 2, seeded.ids);
        pool.setNonBossBodyAvoidance(null, 0, null);
      } else if (mode === 'explicit-null') {
        pool.setNonBossBodyAvoidance(null, 0, null);
      }
      const spawns = [
        { targetId: 'fb-1', x: 270, y: 124, damage: 42, isCrit: false, armorMitigated: false },
        { targetId: 'fb-1', x: 270, y: 124, damage: 44, isCrit: false, armorMitigated: false },
        { targetId: 'bs-1', x: 295, y: 260, damage: 55, isCrit: false, armorMitigated: false },
        { targetId: 'bs-1', x: 295, y: 260, damage: 61, isCrit: true, armorMitigated: false },
        {
          targetId: 'esc-1',
          x: 230,
          y: 268,
          damage: 33,
          isCrit: false,
          armorMitigated: true,
          entityX: 230,
          entityY: 268,
          entityRadius: 14,
        },
        {
          targetId: 'top-1',
          x: 270,
          y: 94,
          damage: 29,
          isCrit: false,
          armorMitigated: false,
          entityX: 270,
          entityY: 94,
          entityRadius: 14,
        },
      ];
      for (const s of spawns) {
        pool.spawn(s);
      }
      const snap0 = pool.getActiveView().map((it) => ({
        id: it.id,
        x: it.x,
        y: it.y,
        w: it.boxWidth,
        h: it.boxHeight,
      }));
      pool.update(16.67);
      pool.update(16.67);
      const snap2 = pool.getActiveView().map((it) => ({
        id: it.id,
        x: it.x,
        y: it.y,
        w: it.boxWidth,
        h: it.boxHeight,
      }));
      expect(snap0, `${mode}: snap0 bit-exact`).toEqual(GOLDEN_SNAP0);
      expect(snap2, `${mode}: snap2 bit-exact`).toEqual(GOLDEN_SNAP2);
    }
  });

  it('R141-1.5 60Hz zero-GC & performance safety: 600 spawns + 360 frames under active Boss silhouette, flipped bar & soft-avoid bodies stay finite, overlap-free & bounded', () => {
    const bossX = 270;
    const bossY = 128;
    const bossExt = { halfWidth: 54, topExtent: 56, bottomExtent: 50 };
    const flippedBuf = new Float64Array([110, 163.0, 123, 133, 382, 430, 120, 130]);
    const bodyBuf = new Float64Array(12 * 3);
    const bodyIds: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      bodyBuf[i * 3] = 110 + (i % 6) * 62;
      bodyBuf[i * 3 + 1] = 104 + Math.floor(i / 6) * 86;
      bodyBuf[i * 3 + 2] = 14;
      bodyIds.push(`perf-b-${i}`);
    }

    const pool = new DamageNumberPool({ jitterX: 4, jitterY: 2 }, 20261415);
    pool.setBounds(ROAD_BOUNDS);
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    pool.setNonBossFlippedBarExclusions(flippedBuf, 2);
    pool.setNonBossBodyAvoidance(bodyBuf, 12, bodyIds);

    const t0 = performance.now();
    for (let frame = 0; frame < 360; frame += 1) {
      if (frame < 300) {
        for (let k = 0; k < 2; k += 1) {
          const isPathB = ((frame + k) & 1) === 0;
          const spawned = pool.spawn({
            targetId: isPathB ? undefined : `esc-${(frame + k) % 4}`,
            x: isPathB ? 189.6112 : 300.2,
            y: isPathB ? 128 : 96,
            damage: 45 + ((frame * 7 + k * 13) % 50),
            isCrit: false,
            armorMitigated: false,
            entityX: isPathB ? undefined : 300.2,
            entityY: isPathB ? undefined : 96,
            entityRadius: isPathB ? undefined : 14,
          });
          if (spawned !== null) {
            expect(
              overlapsPaddedBossSilhouette(spawned, bossX, bossY, 54, 56, 50),
              `R141-1.5 spawn frame=${frame} k=${k} must NEVER commit inside 0.5px Boss pad (got ${spawned.x.toFixed(4)}, ${spawned.y.toFixed(4)})`,
            ).toBe(false);
          }
        }
      }
      pool.update(16.6667);
      const active = pool.getActiveView();
      for (let i = 0; i < active.length; i += 1) {
        const it = active[i]!;
        expect(Number.isFinite(it.x)).toBe(true);
        expect(Number.isFinite(it.y)).toBe(true);
      }
    }
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs, `600-spawn + 360-frame stress must finish well under 1500ms (took ${elapsedMs.toFixed(1)}ms)`).toBeLessThan(1500);
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
  });

  it('R141-1.6 [P1-1] flipped-bar dodge fallthrough (bossSilhouetteDodgeDeferred === false) NEVER commits inside 0.5px Boss pad via ringBaseX / Pass 1', () => {
    // Path B exact geometry (anchorX=189.6112 inside 0.5px pad, initialX=188.8730 outside pad hitting flipped bar).
    // All 3 in-bounds non-Boss candidates in tryPickNonBossFlippedBarDodgePocket are:
    //   c=0/6 (188.8730, 155), c=12 (188.8730, 201), c=13 (188.8730, 101).
    // Soft-avoid bodies cover c=0/6, c=12, and [145, 101, 16] (right rim 163.0) grazes c=13 (left edge 162.684)
    // so flipped-bar dodge defers (return false) while bossSilhouetteDodgeDeferred === false,
    // YET [145, 101, 16] strictly clears Pass 1 candidate (189.5005, 93) (left edge 163.312 > 163.0)!
    // Without R2's unconditional overlapsPaddedBossSilhouette guard, ringBaseX = 189.5005 & Pass 1
    // immediately commit (189.5005, 93.0000) INSIDE the 0.5px Boss pad!
    const bossX = 270;
    const bossY = 128;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };
    const anchorX = 189.6112;
    const desiredDeltaX = 188.8730 - anchorX;
    const bar: [number, number, number, number] = [110, 163.0, 123, 133];
    const cal = calibrateNegativeJitterX(anchorX, 128, desiredDeltaX, TOP_CEILING_BOUNDS);

    const softBodies: [number, number, number][] = [
      [188.873, 155, 16], // blocks c=0/6
      [188.873, 201, 16], // blocks c=12
      [145.0, 101, 16], // right rim 163.0 grazes c=13 (162.684) yet clears Pass 1 (189.5005, 93) (163.312)!
    ];
    const packed = packBodies(softBodies, ['p1-1-a', 'p1-1-b', 'p1-1-c']);

    const poolP1 = new DamageNumberPool(
      { jitterX: cal.jitterX, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      cal.seed,
    );
    poolP1.setBounds(TOP_CEILING_BOUNDS);
    poolP1.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    poolP1.setNonBossFlippedBarExclusions(bar, 1);
    poolP1.setNonBossBodyAvoidance(packed.flat, softBodies.length, packed.ids);

    const landedP1 = poolP1.spawn({
      x: anchorX,
      y: 128,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    })!;
    expect(landedP1).toBeDefined();
    expect(countDamageNumberOverlaps(poolP1.getActiveView())).toBe(0);
    expect(
      overlapsPaddedBossSilhouette(landedP1, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Pass 1 after flipped-bar dodge deferral (bossSilhouetteDodgeDeferred=false) must NOT commit inside 0.5px Boss pad (got ${landedP1.x.toFixed(4)}, ${landedP1.y.toFixed(4)})`,
    ).toBe(false);
    expect(overlapsRect(landedP1, bar[0], bar[1], bar[2], bar[3])).toBe(false);
  });

  it('R141-1.7 [P1-2] tryFindSoftBodyClearPocket (L2626) NEVER commits or seeds inside 0.5px Boss pad', () => {
    // Exact repro: Boss (270, 128, halfW=54, top=56, bot=50) -> strictLeft=189.8112, paddedLeft=189.3112.
    // initialX = 139.4112 (outside Boss pad) overlaps neighbor [139.4112, 128, 14] & left neighbor [89.2224, 128, 14];
    // right-side 18-point probe lands at (189.6000, 128.0000) which is strict-clear yet INSIDE 0.5px Boss pad!
    const bossX = 270;
    const bossY = 128;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };
    const neighbors: [number, number, number][] = [
      [139.4112, 128, 14],
      [89.2224, 128, 14],
    ];
    const packed = packBodies(neighbors, ['p1-2-a', 'p1-2-b']);

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261417,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    pool.setNonBossBodyAvoidance(packed.flat, neighbors.length, packed.ids);

    const item = pool.spawn({
      x: 139.4112,
      y: 128,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    })!;
    expect(item).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(item, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryFindSoftBodyClearPocket must NOT commit inside 0.5px Boss pad (got ${item.x.toFixed(4)}, ${item.y.toFixed(4)})`,
    ).toBe(false);
    expect(softBodyOverlapArea(item, neighbors)).toBe(0);
  });

  it('R141-1.8 [P1-3] tryPickBossSilhouetteDodgePocket c=22 narrow-road tightLeft NEVER commits or contaminates seededSoftFb inside 0.5px Boss pad', () => {
    // Same narrowBounds & Boss as R141-1.3 (padded flanks out-of-bounds, tightLeft=189.8112 inside 0.5px Boss pad),
    // WITHOUT any artificial placeholder popup pinned at (tightLeft, 260)!
    // Subcase A: bodyArea === 0 for both tightLeft & aboveY -> c=22 must NOT beat padded-clear aboveY (250, 183.5)!
    const narrowBounds: RenderRoadBounds = {
      left: 153.6,
      right: 386.4,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };

    const poolClear = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261418,
    );
    poolClear.setBounds(narrowBounds);
    poolClear.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    const itemClear = poolClear.spawn({
      x: 250,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    })!;
    expect(itemClear).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(itemClear, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Narrow-road Boss-dodge c=22 must NEVER beat padded-clear aboveY/belowY (got ${itemClear.x.toFixed(4)}, ${itemClear.y.toFixed(4)})`,
    ).toBe(false);

    // Subcase B: tightLeft grazes a light body while EVERY padded-clear Boss-dodge candidate
    // (c=7..9 aboveY, c=20 aboveY-stepY, c=16..18 belowY, c=21 belowY+stepY) and Pass 1 rings
    // hit heavier bodies -> on HEAD, c=22 seeds (189.8112, 260) into seededSoftFb and Pass 1
    // immediately commits (189.8112, 260) INSIDE the 0.5px Boss pad!
    const bodiesHeavy: [number, number, number][] = [
      [189.8112 - 26.1888 - 14, 260, 16], // light graze on tightLeft (189.8112, 260)
      [250, 183.5, 22], // c=7 aboveY
      [189.62, 183.5, 22], // c=9 aboveY - stepX
      [310.38, 183.5, 22], // c=8 aboveY + stepX
      [250, 137.5, 22], // c=20 aboveY - stepY
      [250, 330.5, 22], // c=16 belowY
      [189.62, 330.5, 22], // c=18 belowY - stepX
      [310.38, 330.5, 22], // c=17 belowY + stepX
      [250, 376.5, 22], // c=21 belowY + stepY
      [189.62, 145, 22], // Pass 1 upper-left neighbors
      [310.38, 145, 22], // Pass 1 upper-right neighbors
      [189.62, 375, 22], // Pass 1 lower-left neighbors
      [310.38, 375, 22], // Pass 1 lower-right neighbors
    ];
    const packedHeavy = packBodies(
      bodiesHeavy,
      bodiesHeavy.map((_, i) => `p1-3-b-${i}`),
    );
    const poolSeed = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261418,
    );
    poolSeed.setBounds(narrowBounds);
    poolSeed.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    poolSeed.setNonBossBodyAvoidance(packedHeavy.flat, bodiesHeavy.length, packedHeavy.ids);

    const itemSeed = poolSeed.spawn({
      x: 250,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    })!;
    expect(itemSeed).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(itemSeed, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Narrow-road c=22 must NEVER seed tightLeft (189.8112, 260) into seededSoftFb (got ${itemSeed.x.toFixed(4)}, ${itemSeed.y.toFixed(4)})`,
    ).toBe(false);
  });

  it('R141-1.9 [R2-P1-1] overlapsPaddedBossSilhouette IEEE-754 1-ULP tolerance prevents primary-flank mis-rejection across moving Boss positions', () => {
    // Exact integer repro where IEEE-754 left-associative rounding makes (bx + bossHalfX + halfW + 0.5) - bx
    // 1 ULP (-1.42e-14) smaller than (halfW + bossHalfX + 0.5):
    // Boss (200, 260, r=44 -> bossHalfX=39.6), dmg=55 (halfW=26.1888), spawn (220, 260):
    // Without 1e-9 tolerance, L5471 rejects c=0..4,10,19,22 and jumps 74.1px down to (220, 317.9)!
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261419,
    );
    pool.setBounds(ROAD_BOUNDS);
    pool.setBossSilhouetteExclusion(200, 260, 44);
    const item = pool.spawn({
      x: 220,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    })!;
    expect(item).toBeDefined();
    const expectedRightOutX = 200 + 44 * 0.9 + item.boxWidth * 0.5 + BOSS_CROWN_CLAMP_PAD_PX;
    expect(
      Math.abs(item.x - expectedRightOutX),
      `bx=200 primary flank must land at rightOutX=${expectedRightOutX.toFixed(4)}, NOT jump 74px below Boss (got ${item.x.toFixed(4)}, ${item.y.toFixed(4)})`,
    ).toBeLessThan(1e-6);
    expect(item.y).toBeCloseTo(260, 6);

    // 200-position moving Boss sweep across [160..339.1] (where rightOutX strictly fits inside ROAD_BOUNDS
    // for both normal 55 and crit 290): EVERY position must stay on primary flank y=260 with 0 1-ULP jumps!
    for (let i = 0; i < 200; i += 1) {
      const bx = 160 + i * 0.9;
      const pSweep = new DamageNumberPool(
        { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261419 + i,
      );
      pSweep.setBounds(ROAD_BOUNDS);
      pSweep.setBossSilhouetteExclusion(bx, 260, 44);
      const it = pSweep.spawn({
        x: bx + 20,
        y: 260,
        damage: i % 2 === 0 ? 55 : 290,
        isCrit: i % 2 !== 0,
        armorMitigated: false,
      })!;
      expect(it).toBeDefined();
      expect(
        it.y,
        `moving Boss bx=${bx} must stay on primary flank y=260 without 1-ULP jump below Boss (got ${it.x.toFixed(4)}, ${it.y.toFixed(4)})`,
      ).toBeCloseTo(260, 6);
      const minClear = 44 * 0.9 + it.boxWidth * 0.5 + BOSS_CROWN_CLAMP_PAD_PX - 1e-9;
      expect(Math.abs(it.x - bx)).toBeGreaterThanOrEqual(minClear);
    }
  });

  it('R141-1.10 [R2-P1-2] combo-chain tryPickEntityDodgePocket (L6004, chainedFrom !== null) enforces 0.5px Boss pad', () => {
    // Exact repro: Boss (270, 200, halfW=54, top=56, bot=50),
    // Hit 1 targetId='esc-chain' lands at (285.2, 272),
    // Hit 2 chains to escort (300.2, 228, r=14) overlapping entity body -> enters L6004 tryPickEntityDodgePocket!
    // Without passing avoidBossSilhouette at L6004, right shoulder (348.5556, 223.1) commits INSIDE 0.5px Boss pad!
    const bossX = 270;
    const bossY = 200;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261420,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    pool.spawn({
      targetId: 'esc-chain',
      x: 285.2,
      y: 272,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const hit2 = pool.spawn({
      targetId: 'esc-chain',
      x: 300.2,
      y: 228,
      damage: 44,
      isCrit: false,
      armorMitigated: false,
      entityX: 300.2,
      entityY: 228,
      entityRadius: 14,
    })!;
    expect(hit2).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      overlapsPaddedBossSilhouette(hit2, bossX, bossY, bossHalfW, bossTop, bossBot),
      `L6004 chainedFrom tryPickEntityDodgePocket must NEVER commit inside 0.5px Boss pad (got ${hit2.x.toFixed(4)}, ${hit2.y.toFixed(4)})`,
    ).toBe(false);
  });
});
