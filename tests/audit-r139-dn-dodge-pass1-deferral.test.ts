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
const NON_BOSS_BAR_CLEAR_GAP_Y = 2;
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

function overlapsBossSilhouetteStrict(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  halfWidth: number,
  topExtent: number,
  bottomExtent: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + halfWidth &&
    item.y + halfH > bossY - topExtent &&
    item.y - halfH < bossY + bottomExtent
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
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + halfWidth + BOSS_CROWN_CLAMP_PAD_PX &&
    item.y + halfH > bossY - topExtent - BOSS_CROWN_CLAMP_PAD_PX &&
    item.y - halfH < bossY + bottomExtent + BOSS_CROWN_CLAMP_PAD_PX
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

describe('[R139-1 · P1] Flipped-Bar & Boss-Silhouette Soft-Avoid Pass-1 Deferral', () => {
  it('R139-1.1 flipped-bar 9-neighbor repro: tryPickNonBossFlippedBarDodgePocket defers to Pass 1 instead of committing bodyArea > 0 when all 14 pockets overlap neighbors and a Pass 1 bodyArea === 0 lane exists', () => {
    // Measure exact popup box size for normal damage=42 with risePx=0
    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261391,
    );
    probe.setBounds(TOP_CEILING_BOUNDS);
    probe.spawn({
      targetId: 'fb-probe',
      x: 270,
      y: 180,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const sample = { ...probe.getActiveView()[0]! };
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;

    // Flipped bar centered on spawn (270, 124)
    const bar: [number, number, number, number] = [240, 300, 118, 128];
    const pad = NON_BOSS_BAR_CLEAR_GAP_Y;
    const leftOutX = bar[0] - halfW - pad;
    const rightOutX = bar[1] + halfW + pad;
    const belowY = bar[3] + halfH + pad;
    const aboveY = bar[2] - halfH - pad;
    const stepX = Math.max(36, Math.ceil(halfW * 2 + OVERLAP_GAP_X + 2));
    const stepY = Math.max(26, Math.ceil(halfH * 2 + OVERLAP_GAP_Y + 2));

    // Cover ALL 14 candidates of tryPickNonBossFlippedBarDodgePocket with 9 neighbor bodies
    // while leaving Pass 1 ring 2..3 lanes strictly clear (e.g. (270, 124 + 3*ringStepY) ~ 211, dist <= 115px)!
    const neighbors: [number, number, number][] = [
      [270, belowY, 14], // c=0, 1, 6, 7
      [rightOutX, 124, 14], // c=2, 3
      [leftOutX, 124, 14], // c=4, 5
      [rightOutX, belowY, 14], // c=8
      [leftOutX, belowY, 14], // c=9
      [rightOutX + stepX, 124, 14], // c=10
      [leftOutX - stepX, 124, 14], // c=11
      [270, belowY + stepY, 14], // c=12
      [270, aboveY, 14], // c=13
    ];
    expect(neighbors.length).toBe(9);

    // Precondition: every single one of the 14 flipped-bar dodge candidates has bodyArea > 0
    const all14Candidates: readonly [number, number][] = [
      [270, belowY],
      [270, belowY],
      [rightOutX, 124],
      [rightOutX, 124],
      [leftOutX, 124],
      [leftOutX, 124],
      [270, belowY],
      [270, belowY],
      [rightOutX, belowY],
      [leftOutX, belowY],
      [rightOutX + stepX, 124],
      [leftOutX - stepX, 124],
      [270, belowY + stepY],
      [270, aboveY],
    ];
    for (let c = 0; c < all14Candidates.length; c += 1) {
      const [cx, cy] = all14Candidates[c]!;
      expect(
        softBodyOverlapAreaAt(cx, cy, sample.boxWidth, sample.boxHeight, neighbors),
        `precondition: flipped-bar dodge candidate c=${c} (${cx.toFixed(1)}, ${cy.toFixed(1)}) must overlap neighbors`,
      ).toBeGreaterThan(0);
    }

    const { flat, ids } = packBodies(
      neighbors,
      neighbors.map((_, i) => `fb-n-${i}`),
    );
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261391,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setNonBossFlippedBarExclusions(bar, 1);
    pool.setNonBossBodyAvoidance(flat, neighbors.length, ids);
    pool.spawn({
      targetId: 'fb-target',
      x: 270,
      y: 124,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(overlapsRect(item, bar[0], bar[1], bar[2], bar[3])).toBe(false);
    expect(
      softBodyOverlapArea(item, neighbors),
      `tryPickNonBossFlippedBarDodgePocket must defer to Pass 1 to land with bodyArea === 0 (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);
    expect(Math.hypot(item.x - 270, item.y - 124)).toBeLessThanOrEqual(125.01);
  });

  it('R139-1.2 Boss-silhouette escort repro: tryPickBossSilhouetteDodgePocket defers to Pass 1 instead of committing bodyArea > 0 when all 23 pockets overlap escort neighbors and a Pass 1 bodyArea === 0 lane exists', () => {
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTopExt = 56;
    const bossBotExt = 50;

    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261392,
    );
    probe.setBounds(ROAD_BOUNDS);
    probe.spawn({
      targetId: 'bs-probe',
      x: 200,
      y: 420,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const sample = { ...probe.getActiveView()[0]! };
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;
    const leftOutX = bossX - bossHalfW - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const rightOutX = bossX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const aboveY = bossY - bossTopExt - halfH - BOSS_CROWN_CLAMP_PAD_PX;
    const belowY = bossY + bossBotExt + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    const stepX = Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2);

    // Orig (295, 260) -> prefSide = +1 (rightOutX)
    const origX = 295;
    const origY = 260;

    // Cover ALL 23 Boss-silhouette dodge pockets with flanking escort bodies (r=12) while leaving
    // Pass 1 ring-1 pocket (rightOutX + ringStepX, origY + ringStepY) strictly clear (bodyArea === 0, dist <= 125px)!
    const escorts: [number, number, number][] = [
      [rightOutX, origY, 12], // c=0, 22
      [rightOutX, origY - stepY, 12], // c=1
      [rightOutX, origY + stepY, 12], // c=2
      [rightOutX, origY - stepY * 2, 12], // c=3
      [rightOutX, origY + stepY * 2, 12], // c=4
      [rightOutX + stepX, origY, 12], // c=5
      [rightOutX + stepX, origY - stepY, 12], // c=6
      [origX, aboveY, 12], // c=7
      [origX + stepX, aboveY, 12], // c=8, 10
      [origX - stepX, aboveY, 12], // c=9
      [leftOutX, origY, 12], // c=11
      [leftOutX, origY - stepY, 12], // c=12
      [leftOutX, origY + stepY, 12], // c=13
      [leftOutX, origY - stepY * 2, 12], // c=14
      [leftOutX, origY + stepY * 2, 12], // c=15
      [origX, belowY, 12], // c=16
      [origX + stepX, belowY, 12], // c=17, 19
      [origX - stepX, belowY, 12], // c=18
    ];

    // Precondition: every reachable Boss-silhouette dodge candidate c=0..19 & 22 has bodyArea > 0
    const all21Reachable: readonly [number, number][] = [
      [rightOutX, origY],
      [rightOutX, origY - stepY],
      [rightOutX, origY + stepY],
      [rightOutX, origY - stepY * 2],
      [rightOutX, origY + stepY * 2],
      [rightOutX + stepX, origY],
      [rightOutX + stepX, origY - stepY],
      [origX, aboveY],
      [origX + stepX, aboveY],
      [origX - stepX, aboveY],
      [rightOutX, aboveY],
      [leftOutX, origY],
      [leftOutX, origY - stepY],
      [leftOutX, origY + stepY],
      [leftOutX, origY - stepY * 2],
      [leftOutX, origY + stepY * 2],
      [origX, belowY],
      [origX + stepX, belowY],
      [origX - stepX, belowY],
      [rightOutX, belowY],
      [rightOutX, origY],
    ];
    for (let c = 0; c < all21Reachable.length; c += 1) {
      const [px, py] = all21Reachable[c]!;
      expect(
        softBodyOverlapAreaAt(px, py, sample.boxWidth, sample.boxHeight, escorts),
        `precondition: Boss dodge candidate c=${c} (${px.toFixed(1)}, ${py.toFixed(1)}) must overlap escorts`,
      ).toBeGreaterThan(0);
    }

    const { flat, ids } = packBodies(
      escorts,
      escorts.map((_, i) => `esc-${i}`),
    );
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261392,
    );
    pool.setBounds(ROAD_BOUNDS);
    pool.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    pool.setNonBossBodyAvoidance(flat, escorts.length, ids);
    pool.spawn({
      targetId: 'escort-hit-r139',
      x: origX,
      y: origY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      overlapsBossSilhouetteStrict(item, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
      'must remain strictly clear of Boss silhouette',
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(item, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
      'must remain clear of padded Boss silhouette',
    ).toBe(false);
    expect(
      softBodyOverlapArea(item, escorts),
      `tryPickBossSilhouetteDodgePocket must defer to Pass 1 to land with bodyArea === 0 (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);
    expect(Math.hypot(item.x - origX, item.y - origY)).toBeLessThanOrEqual(125.01);
  });

  it('R139-1.3 padded-only Boss silhouette deferral protection: when initialX/Y overlaps ONLY the 0.5px Boss pad (not strict) and dodge defers, initial-spot fast path MUST NOT commit inside the padded Boss silhouette', () => {
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTopExt = 56;
    const bossBotExt = 50;

    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261393,
    );
    probe.setBounds(ROAD_BOUNDS);
    probe.spawn({
      targetId: 'pad-probe',
      x: 200,
      y: 420,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const sample = { ...probe.getActiveView()[0]! };
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;

    // Place initialX strictly OUTSIDE strict silhouette (bossX + bossHalfW + halfW) by +0.2px,
    // yet INSIDE padded silhouette (bossX + bossHalfW + halfW + 0.5px)!
    const paddedOnlyX = bossX + bossHalfW + halfW + 0.2;
    const paddedOnlyY = bossY;
    const strictEdgeX = bossX + bossHalfW + halfW;
    const paddedEdgeX = strictEdgeX + BOSS_CROWN_CLAMP_PAD_PX;
    expect(paddedOnlyX).toBeGreaterThan(strictEdgeX);
    expect(paddedOnlyX).toBeLessThan(paddedEdgeX);

    const leftOutX = bossX - bossHalfW - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const rightOutX = paddedEdgeX;
    const aboveY = bossY - bossTopExt - halfH - BOSS_CROWN_CLAMP_PAD_PX;
    const belowY = bossY + bossBotExt + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    const stepX = Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2);

    // Subcase A (open Pass 1 lane): Place a neighbor slightly to the right so it overlaps
    // rightOutX (paddedEdgeX = strictEdgeX + 0.5) AND all other 22 Boss-dodge pockets,
    // while NOT overlapping paddedOnlyX itself (initialX/Y has bodyArea === 0!)!
    // Right rim of box at paddedOnlyX is paddedOnlyX + halfW.
    // Right rim of box at rightOutX is rightOutX + halfW = paddedOnlyX + halfW + 0.3.
    // Put a neighbor whose left hull rim (bx - (r + 2)) is at paddedOnlyX + halfW + 0.1!
    // Then: at paddedOnlyX -> overlap = 0; at rightOutX -> overlap width = 0.2px -> bodyArea > 1e-4!
    const razorNeighborX = paddedOnlyX + halfW + 0.1 + (14 + HULL_RIM_PAD_PX);
    expect(
      softBodyOverlapAreaAt(paddedOnlyX, paddedOnlyY, sample.boxWidth, sample.boxHeight, [
        [razorNeighborX, paddedOnlyY, 14],
      ]),
    ).toBe(0);
    expect(
      softBodyOverlapAreaAt(rightOutX, paddedOnlyY, sample.boxWidth, sample.boxHeight, [
        [razorNeighborX, paddedOnlyY, 14],
      ]),
    ).toBeGreaterThan(1e-4);

    // Cover all other Boss-dodge pockets so tryPickBossSilhouetteDodgePocket MUST defer,
    // while leaving Pass 1 ring-1 pocket (rightOutX + ringStepX, paddedOnlyY + ringStepY) strictly open!
    const openSubcaseBodies: [number, number, number][] = [
      [razorNeighborX, paddedOnlyY, 14], // covers c=0, 22 (rightOutX, origY) WITHOUT touching paddedOnlyX!
      [rightOutX, paddedOnlyY - stepY, 12], // c=1
      [rightOutX, paddedOnlyY + stepY, 12], // c=2
      [rightOutX, paddedOnlyY - stepY * 2, 12], // c=3
      [rightOutX, paddedOnlyY + stepY * 2, 12], // c=4
      [rightOutX + stepX, paddedOnlyY, 12], // c=5
      [rightOutX + stepX, paddedOnlyY - stepY, 12], // c=6
      [paddedOnlyX, aboveY, 12], // c=7, 10
      [paddedOnlyX + stepX, aboveY, 12], // c=8
      [paddedOnlyX - stepX, aboveY, 12], // c=9
      [leftOutX, paddedOnlyY, 12], // c=11
      [leftOutX, paddedOnlyY - stepY, 12], // c=12
      [leftOutX, paddedOnlyY + stepY, 12], // c=13
      [leftOutX, paddedOnlyY - stepY * 2, 12], // c=14
      [leftOutX, paddedOnlyY + stepY * 2, 12], // c=15
      [paddedOnlyX, belowY, 12], // c=16, 19
      [paddedOnlyX + stepX, belowY, 12], // c=17
      [paddedOnlyX - stepX, belowY, 12], // c=18
    ];
    // Precondition: initial (paddedOnlyX, paddedOnlyY) truly has bodyArea === 0!
    expect(
      softBodyOverlapAreaAt(paddedOnlyX, paddedOnlyY, sample.boxWidth, sample.boxHeight, openSubcaseBodies),
    ).toBe(0);

    const openPacked = packBodies(
      openSubcaseBodies,
      openSubcaseBodies.map((_, i) => `pad-open-${i}`),
    );
    const openPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261393,
    );
    openPool.setBounds(ROAD_BOUNDS);
    openPool.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    openPool.setNonBossBodyAvoidance(openPacked.flat, openSubcaseBodies.length, openPacked.ids);
    openPool.spawn({
      targetId: 'pad-open-target',
      x: paddedOnlyX,
      y: paddedOnlyY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const openItem = openPool.getActiveView()[0]!;
    expect(openItem).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(openItem, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
      `open subcase must NOT commit inside 0.5px Boss pad (landed at ${openItem.x.toFixed(2)}, ${openItem.y.toFixed(2)}, paddedEdgeX=${paddedEdgeX.toFixed(2)})`,
    ).toBe(false);
    expect(
      softBodyOverlapArea(openItem, openSubcaseBodies),
      `open subcase must also land with bodyArea === 0 via Pass 1 (landed at ${openItem.x.toFixed(2)}, ${openItem.y.toFixed(2)})`,
    ).toBe(0);

    // Subcase B (saturated Pass 1): every Boss-dodge pocket AND Pass 1 pocket has bodyArea > 0,
    // while (paddedOnlyX, paddedOnlyY) itself STILL has bodyArea === 0!
    // Without the caller guard, :6234 would commit (paddedOnlyX, paddedOnlyY) inside the 0.5px Boss pad!
    const satRightX = paddedOnlyX + halfW + 1 + (70 + HULL_RIM_PAD_PX);
    const satAboveY = paddedOnlyY - halfH - 1 - (70 + HULL_RIM_PAD_PX);
    const satBelowY = paddedOnlyY + halfH + 1 + (70 + HULL_RIM_PAD_PX);
    const satBodies: [number, number, number][] = [
      [razorNeighborX, paddedOnlyY, 14], // touches rightOutX by 0.2px, misses paddedOnlyX!
      [satRightX, paddedOnlyY - 40, 70], // saturates right-upper rings without touching paddedOnlyX
      [satRightX, paddedOnlyY + 40, 70], // saturates right-lower rings without touching paddedOnlyX
      [bossX + 25, satAboveY, 70], // saturates above Boss + upper-right rings without touching paddedOnlyX
      [bossX + 25, satBelowY, 70], // saturates below Boss + lower-right rings without touching paddedOnlyX
      [leftOutX - 35, paddedOnlyY, 95], // saturates left of Boss
    ];
    // Verify paddedOnlyX still has bodyArea === 0 while rightOutX has tiny > 0 bodyArea
    expect(
      softBodyOverlapAreaAt(paddedOnlyX, paddedOnlyY, sample.boxWidth, sample.boxHeight, satBodies),
    ).toBe(0);
    expect(
      softBodyOverlapAreaAt(rightOutX, paddedOnlyY, sample.boxWidth, sample.boxHeight, satBodies),
    ).toBeGreaterThan(1e-4);

    const satPacked = packBodies(
      satBodies,
      satBodies.map((_, i) => `pad-sat-${i}`),
    );
    const satPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261394,
    );
    satPool.setBounds(ROAD_BOUNDS);
    satPool.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    satPool.setNonBossBodyAvoidance(satPacked.flat, satBodies.length, satPacked.ids);
    satPool.spawn({
      targetId: 'pad-sat-target',
      x: paddedOnlyX,
      y: paddedOnlyY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const satItem = satPool.getActiveView()[0]!;
    expect(satItem).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(satItem, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
      `saturated subcase must NOT commit inside 0.5px Boss pad (landed at ${satItem.x.toFixed(2)}, ${satItem.y.toFixed(2)}, paddedEdgeX=${paddedEdgeX.toFixed(2)})`,
    ).toBe(false);
  });

  it('R139-1.4 micro-jitter score refresh inside tryPickBossSilhouetteDodgePocket: both >0->0 immediate commit AND reduced-bodyArea seeded fallback use refreshed score', () => {
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTopExt = 56;
    const bossBotExt = 50;

    // First find a deterministic seed with jitterX=10, jitterY=0 (untargeted so useTargetCascade=false
    // and jitterScaleX=10) whose microJx === +1.5px on the 1st spawn
    let posSeed = 0;
    let baseItem: DamageNumberItem | null = null;
    for (let s = 20261400; s < 20261460; s += 1) {
      const p0 = new DamageNumberPool(
        { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        s,
      );
      p0.setBounds(ROAD_BOUNDS);
      p0.setBossSilhouetteExclusion(bossX, bossY, 56, {
        halfWidth: bossHalfW,
        topExtent: bossTopExt,
        bottomExtent: bossBotExt,
      });
      p0.spawn({ x: 295, y: 260, damage: 55, isCrit: false, armorMitigated: false });
      const it0 = p0.getActiveView()[0]!;

      const pJ = new DamageNumberPool(
        { jitterX: 10, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        s,
      );
      pJ.setBounds(ROAD_BOUNDS);
      pJ.setBossSilhouetteExclusion(bossX, bossY, 56, {
        halfWidth: bossHalfW,
        topExtent: bossTopExt,
        bottomExtent: bossBotExt,
      });
      pJ.spawn({ x: 295, y: 260, damage: 55, isCrit: false, armorMitigated: false });
      const itJ = pJ.getActiveView()[0]!;
      if (itJ.x - it0.x >= 1.4 && Math.abs(itJ.y - it0.y) < 1e-4) {
        posSeed = s;
        baseItem = { ...it0 };
        break;
      }
    }
    expect(posSeed, 'must find a deterministic seed with microJx >= +1.4px').toBeGreaterThan(0);
    const sample = baseItem!;
    const halfW = sample.boxWidth * 0.5;
    const halfH = sample.boxHeight * 0.5;
    const rightOutX = sample.x; // = bossX + bossHalfW + halfW + 0.5
    const leftOutX = bossX - bossHalfW - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const aboveY = bossY - bossTopExt - halfH - BOSS_CROWN_CLAMP_PAD_PX;
    const belowY = bossY + bossBotExt + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    const stepX = Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2);

    // Direction A (>0 -> 0): Place a neighbor on the LEFT side of rightOutX so un-jittered rightOutX
    // overlaps by ~0.5px (bodyArea > 1e-4), while micro-jittered (rightOutX + microJx, microJx >= +1.4px)
    // shifts RIGHT and clears the neighbor completely (bodyArea === 0)!
    const grazeBodyX = rightOutX - halfW + 0.5 - (14 + HULL_RIM_PAD_PX);
    expect(
      softBodyOverlapAreaAt(rightOutX, 260, sample.boxWidth, sample.boxHeight, [[grazeBodyX, 260, 14]]),
    ).toBeGreaterThan(1);
    expect(
      softBodyOverlapAreaAt(rightOutX + 1.4, 260, sample.boxWidth, sample.boxHeight, [[grazeBodyX, 260, 14]]),
    ).toBe(0);

    // Cover all other 22 Boss-dodge pockets heavily so c=0 (rightOutX, 260) is the best un-jittered pocket
    // (small graze ~0.5 * boxHeight), and micro-jitter moves it to bodyArea === 0!
    // Without micro-jitter score refresh, stale bestBodyArea > 1e-4 would falsely defer it to Pass 1!
    const dirABodies: [number, number, number][] = [
      [grazeBodyX, 260, 14], // grazes c=0 by 0.5px, cleared by +1.4px microJx!
      [rightOutX, 260 - stepY, 16], // c=1
      [rightOutX, 260 + stepY, 16], // c=2
      [rightOutX, 260 - stepY * 2, 16], // c=3
      [rightOutX, 260 + stepY * 2, 16], // c=4
      [rightOutX + stepX, 260, 16], // c=5
      [rightOutX + stepX, 260 - stepY, 16], // c=6
      [295, aboveY, 16], // c=7
      [295 + stepX, aboveY, 16], // c=8, 10
      [295 - stepX, aboveY, 16], // c=9
      [leftOutX, 260, 16], // c=11
      [leftOutX, 260 - stepY, 16], // c=12
      [leftOutX, 260 + stepY, 16], // c=13
      [leftOutX, 260 - stepY * 2, 16], // c=14
      [leftOutX, 260 + stepY * 2, 16], // c=15
      [295, belowY, 16], // c=16
      [295 + stepX, belowY, 16], // c=17, 19
      [295 - stepX, belowY, 16], // c=18
    ];
    const dirAPacked = packBodies(
      dirABodies,
      dirABodies.map((_, i) => `mj-a-${i}`),
    );
    const poolA = new DamageNumberPool(
      { jitterX: 10, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      posSeed,
    );
    poolA.setBounds(ROAD_BOUNDS);
    poolA.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    poolA.setNonBossBodyAvoidance(dirAPacked.flat, dirABodies.length, dirAPacked.ids);
    poolA.spawn({
      x: 295,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const itemA = poolA.getActiveView()[0]!;
    expect(itemA).toBeDefined();
    expect(softBodyOverlapArea(itemA, dirABodies)).toBe(0);
    // Must commit the micro-jittered rightOutX + microJx pocket directly (near rightOutX + 1.5, y = 260),
    // NOT defer to a far Pass 1 ring (which would be >= 25px away from rightOutX, 260)!
    expect(
      Math.hypot(itemA.x - rightOutX, itemA.y - 260),
      `refreshed micro-jitter bodyArea === 0 pocket must commit immediately near (${rightOutX.toFixed(1)}, 260), got (${itemA.x.toFixed(1)}, ${itemA.y.toFixed(1)})`,
    ).toBeLessThanOrEqual(2.0);

    // Direction B (reduced >0 -> smaller >0 seeded score):
    // Un-jittered c=0 overlaps grazeBodyB by 2.0px (~64 px²), micro-jitter (+1.5px) reduces it to
    // 0.5px (~16 px²). All Pass 1 pockets within 125px overlap neighbors by >= 36 px² (between 16 and 64!).
    // With refreshed score (~16 px²), Pass 1 keeps the seeded micro-jittered pocket (~16 px²);
    // with stale score (~64 px²), Pass 1 would mistakenly replace it with a worse ~36 px² ring pocket!
    const grazeBodyBX = rightOutX - halfW + 2.0 - (14 + HULL_RIM_PAD_PX);
    const unjitteredAreaB = softBodyOverlapAreaAt(
      rightOutX,
      260,
      sample.boxWidth,
      sample.boxHeight,
      [[grazeBodyBX, 260, 14]],
    );
    const jitteredAreaB = softBodyOverlapAreaAt(
      rightOutX + 1.5,
      260,
      sample.boxWidth,
      sample.boxHeight,
      [[grazeBodyBX, 260, 14]],
    );
    expect(unjitteredAreaB).toBeGreaterThan(jitteredAreaB * 2);
    expect(jitteredAreaB).toBeGreaterThan(1);

    // Saturate all Boss-dodge pockets (c=1..22) and Pass 1 search zone WITHOUT touching c=0 (rightOutX, 260)
    // or (rightOutX+1.5, 260), leaving Pass 1 ring-2 pocket (rightOutX + ringStepX, 260 + 2*ringStepY) with
    // intermediate overlap (~40 px²: strictly worse than ~18 px² jittered, strictly better than ~72 px² unjittered!).
    const ringStepX = Math.max(38, Math.ceil(sample.boxWidth * 0.72 + OVERLAP_GAP_X));
    const ringStepY = Math.max(28, Math.ceil(sample.boxHeight * 0.76 + OVERLAP_GAP_Y));
    const midX = rightOutX + ringStepX;
    const midY = 260 + 2 * ringStepY;
    // Place a small r=6 body whose left edge overlaps (midX, midY) by 1.5px -> ~42 px²
    // and stays strictly disjoint from c=0 (rightOutX, 260) and all surrounding saturators!
    const midOverlapBodyX = midX + halfW - 1.5 + (6 + HULL_RIM_PAD_PX);
    const clearRightX = rightOutX + 1.5 + halfW + 2;
    const clearAboveY = 260 - halfH - 2;
    const midTopClearY = midY - halfH - 2;
    const dirBBodies: [number, number, number][] = [
      [grazeBodyBX, 260, 14], // c=0: 2.0px unjittered (~72 px²) -> 0.5px jittered (~18 px²)!
      [midOverlapBodyX, midY, 6], // Pass 1 (gx=+1, gy=+2): ~40 px² (between 18 and 72!)
      [rightOutX, 260 + stepY, 12], // covers c=2 without touching (midX, midY) or c=0
      [rightOutX - 4, 260 + stepY * 2, 14], // covers c=4 without touching (midX, midY)
      [rightOutX + 15, clearAboveY - 62, 60], // covers c=1, c=3, c=6 and upper-right rings
      [clearRightX + 32, midTopClearY - 32, 30], // covers c=5 and right rings above midY
      [midX + halfW + 64, midY + 45, 60], // covers far lower-right rings without touching (midX, midY)
      [rightOutX + 20, midY + halfH + 64, 60], // covers below midY without touching (midX, midY)
      [bossX, aboveY - 25, 70], // covers above Boss
      [bossX, belowY + 25, 70], // covers below Boss
      [leftOutX - 35, 260, 95], // covers left of Boss
    ];
    // Precondition: only grazeBodyBX touches c=0 and c=0+1.5, and (midX, midY) sits strictly between jittered & unjittered!
    expect(
      softBodyOverlapAreaAt(rightOutX, 260, sample.boxWidth, sample.boxHeight, dirBBodies),
    ).toBeCloseTo(unjitteredAreaB, 2);
    expect(
      softBodyOverlapAreaAt(rightOutX + 1.5, 260, sample.boxWidth, sample.boxHeight, dirBBodies),
    ).toBeCloseTo(jitteredAreaB, 2);
    const ring1AreaB = softBodyOverlapAreaAt(
      midX,
      midY,
      sample.boxWidth,
      sample.boxHeight,
      dirBBodies,
    );
    expect(ring1AreaB).toBeGreaterThan(jitteredAreaB + 10);
    expect(ring1AreaB).toBeLessThan(unjitteredAreaB - 10);
    expect(Math.hypot(midX - 295, midY - 260)).toBeLessThanOrEqual(125);
    const dirBPacked = packBodies(
      dirBBodies,
      dirBBodies.map((_, i) => `mj-b-${i}`),
    );
    const poolB = new DamageNumberPool(
      { jitterX: 10, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      posSeed,
    );
    poolB.setBounds(ROAD_BOUNDS);
    poolB.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    poolB.setNonBossBodyAvoidance(dirBPacked.flat, dirBBodies.length, dirBPacked.ids);
    poolB.spawn({
      x: 295,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const itemB = poolB.getActiveView()[0]!;
    expect(itemB).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(itemB, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
    ).toBe(false);
    // Refreshed seeded fallback keeps the ~0.5px micro-jittered pocket rather than jumping to the worse 1.2px ring pocket!
    expect(
      softBodyOverlapArea(itemB, dirBBodies),
      `Direction B must preserve refreshed micro-jittered overlap (~${jitteredAreaB.toFixed(1)} px²) instead of stale unjittered (~${unjitteredAreaB.toFixed(1)} px²)`,
    ).toBeLessThanOrEqual(jitteredAreaB + 1.0);
  });

  it('R139-1.5 saturated fallback & useTargetCascade fallthrough never violate flipped-bar or Boss-silhouette clearance', () => {
    // 1.5A: Saturated flipped-bar road -> Pass 1 returns seeded flipped-bar-clear pocket, never hits bar!
    const bar: [number, number, number, number] = [240, 300, 118, 128];
    const satFbPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261395,
    );
    satFbPool.setBounds(TOP_CEILING_BOUNDS);
    satFbPool.setNonBossFlippedBarExclusions(bar, 1);
    satFbPool.setNonBossBodyAvoidance([270, 160, 220], 1, ['huge-fb-cover']);
    satFbPool.spawn({
      targetId: 'sat-fb',
      x: 270,
      y: 124,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const satFbItem = satFbPool.getActiveView()[0]!;
    expect(satFbItem).toBeDefined();
    expect(overlapsRect(satFbItem, bar[0], bar[1], bar[2], bar[3])).toBe(false);

    // 1.5B: Saturated Boss-silhouette road -> Pass 1 returns seeded Boss-clear pocket, never hits Boss!
    const bossX = 270;
    const bossY = 260;
    const bossHalfW = 54;
    const bossTopExt = 56;
    const bossBotExt = 50;
    const satBossPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261396,
    );
    satBossPool.setBounds(ROAD_BOUNDS);
    satBossPool.setBossSilhouetteExclusion(bossX, bossY, 56, {
      halfWidth: bossHalfW,
      topExtent: bossTopExt,
      bottomExtent: bossBotExt,
    });
    satBossPool.setNonBossBodyAvoidance([270, 260, 260], 1, ['huge-boss-cover']);
    satBossPool.spawn({
      targetId: 'sat-boss',
      x: 295,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const satBossItem = satBossPool.getActiveView()[0]!;
    expect(satBossItem).toBeDefined();
    expect(
      overlapsBossSilhouetteStrict(satBossItem, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(satBossItem, bossX, bossY, bossHalfW, bossTopExt, bossBotExt),
    ).toBe(false);

    // 1.5C: useTargetCascade fallthrough on flipped bar — hit #2 chains into a flipped bar,
    // all 14 flipped-bar pockets overlap neighbors, cascade + Pass 1 never overlap flipped bar and find bodyArea === 0!
    const casProbe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261397,
    );
    casProbe.setBounds(TOP_CEILING_BOUNDS);
    casProbe.spawn({ targetId: 'cas-fb', x: 255, y: 170, damage: 42, isCrit: false, armorMitigated: false });
    casProbe.spawn({ targetId: 'cas-fb', x: 255, y: 170, damage: 43, isCrit: false, armorMitigated: false });
    const hit2 = { ...casProbe.getActiveView().find((it) => it.damage === 43)! };
    const halfW = hit2.boxWidth * 0.5;
    const halfH = hit2.boxHeight * 0.5;
    const casBar: [number, number, number, number] = [
      hit2.x - 30,
      hit2.x + 30,
      hit2.y - 5,
      hit2.y + 5,
    ];
    const pad = NON_BOSS_BAR_CLEAR_GAP_Y;
    const leftOutX = casBar[0] - halfW - pad;
    const rightOutX = casBar[1] + halfW + pad;
    const belowY = casBar[3] + halfH + pad;
    const aboveY = casBar[2] - halfH - pad;
    const stepX = Math.max(36, Math.ceil(halfW * 2 + OVERLAP_GAP_X + 2));
    const stepY = Math.max(26, Math.ceil(halfH * 2 + OVERLAP_GAP_Y + 2));

    const casNeighbors: [number, number, number][] = [
      [hit2.x, belowY, 14],
      [rightOutX, hit2.y, 14],
      [leftOutX, hit2.y, 14],
      [rightOutX, belowY, 14],
      [leftOutX, belowY, 14],
      [rightOutX + stepX, hit2.y, 14],
      [leftOutX - stepX, hit2.y, 14],
      [hit2.x, belowY + stepY, 14],
      [hit2.x, aboveY, 14],
    ];
    const casPacked = packBodies(
      casNeighbors,
      casNeighbors.map((_, i) => `cas-fb-n-${i}`),
    );
    const casPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261397,
    );
    casPool.setBounds(TOP_CEILING_BOUNDS);
    casPool.spawn({ targetId: 'cas-fb', x: 255, y: 170, damage: 42, isCrit: false, armorMitigated: false });
    casPool.setNonBossFlippedBarExclusions(casBar, 1);
    casPool.setNonBossBodyAvoidance(casPacked.flat, casNeighbors.length, casPacked.ids);
    casPool.spawn({ targetId: 'cas-fb', x: 255, y: 170, damage: 43, isCrit: false, armorMitigated: false });

    const casHit2 = casPool.getActiveView().find((it) => it.damage === 43)!;
    expect(casHit2).toBeDefined();
    expect(countDamageNumberOverlaps(casPool.getActiveView())).toBe(0);
    expect(overlapsRect(casHit2, casBar[0], casBar[1], casBar[2], casBar[3])).toBe(false);
    expect(
      softBodyOverlapArea(casHit2, casNeighbors),
      `cascade + flipped-bar deferral must find bodyArea === 0 clear of bar (landed at ${casHit2.x.toFixed(1)}, ${casHit2.y.toFixed(1)})`,
    ).toBe(0);
  });

  it('R139-1.6 nonBossSoftAvoidCount === 0 matches pre-patch golden coordinates bit-for-bit across never-set, explicit-null, and non-empty->clear resets', () => {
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
    const runBatch = (mode: 'never-set' | 'explicit-null' | 'nonempty-then-clear') => {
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
      const active0 = pool.getActiveView();
      expect(countDamageNumberOverlaps(active0), `${mode}: 0 sibling overlaps`).toBe(0);
      for (const it of active0) {
        expect(
          overlapsRect(it, bar[0], bar[1], bar[2], bar[3]),
          `${mode}: id=${it.id} clears flipped bar`,
        ).toBe(false);
        expect(
          overlapsBossSilhouetteStrict(it, 270, 260, 44 * 0.9, 44, 44),
          `${mode}: id=${it.id} clears strict Boss silhouette`,
        ).toBe(false);
      }
      const snap0 = active0.map((it) => ({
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
      return { snap0, snap2 };
    };

    for (const mode of ['never-set', 'explicit-null', 'nonempty-then-clear'] as const) {
      const res = runBatch(mode);
      expect(res.snap0, `${mode}: snap0 matches pre-patch golden baseline`).toEqual(GOLDEN_SNAP0);
      expect(res.snap2, `${mode}: snap2 matches pre-patch golden baseline`).toEqual(GOLDEN_SNAP2);
    }
  });

  it('R139-1.7 inverted-gate repro when hasSeededSoftFb === true: flipped-bar dodge beating a worse seeded fallback while still having bodyArea > 0 MUST still defer to Pass 1', () => {
    // Top-edge enemy at (270, 94, r=14): overhead clips safeRect.minY -> runs tryPickEntityDodgePocket first!
    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261399,
    );
    probe.setBounds(TOP_CEILING_BOUNDS);
    probe.spawn({
      targetId: 'top-seed-fb',
      x: 270,
      y: 94,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 94,
      entityRadius: 14,
    });
    const prefShoulder = { ...probe.getActiveView()[0]! };
    const halfW = prefShoulder.boxWidth * 0.5;
    const halfH = prefShoulder.boxHeight * 0.5;
    const oppShoulderX = 270 - (prefShoulder.x - 270);
    const belowFeetY = 94 + 14 + halfH + 4;

    // After tryPickEntityDodgePocket defers, resolvePosition shifts plannedX to preferredX = 270 + (14 + halfW + 8),
    // plannedY = clamp(94 - 14*0.35, minY, maxY) = 89.1 (which is ~prefShoulder.x, prefShoulder.y).
    // Place a flipped bar covering preferred shoulder so tryPickNonBossFlippedBarDodgePocket executes
    // with hasSeededSoftFb === true!
    const barMinX = prefShoulder.x - 24;
    const barMaxX = prefShoulder.x + 24;
    const barMinY = prefShoulder.y - 5;
    const barMaxY = prefShoulder.y + 5;
    const bar: [number, number, number, number] = [barMinX, barMaxX, barMinY, barMaxY];
    const pad = NON_BOSS_BAR_CLEAR_GAP_Y;
    const leftOutX = barMinX - halfW - pad;
    const rightOutX = barMaxX + halfW + pad;
    const belowY = barMaxY + halfH + pad;
    const stepX = Math.max(36, Math.ceil(halfW * 2 + OVERLAP_GAP_X + 2));
    const stepY = Math.max(26, Math.ceil(halfH * 2 + OVERLAP_GAP_Y + 2));

    // Heavy bodies dead-center on entity-dodge shoulders & below-feet (~1400 px² seeded!),
    // plus a light graze body on flipped-bar dodge's rightOutX (~80 px² < seeded, yet > 0!),
    // plus cover remaining flipped-bar pockets, while leaving open asphalt in Pass 1 rings 1..3!
    const rightGrazeX = rightOutX + halfW - 2.5 + (14 + HULL_RIM_PAD_PX);
    const neighbors: [number, number, number][] = [
      [prefShoulder.x, prefShoulder.y, 18], // heavy cover on preferred shoulder
      [oppShoulderX, prefShoulder.y, 18], // heavy cover on opposite shoulder
      [270, belowFeetY, 18], // heavy cover on below-feet & bar left-below
      [prefShoulder.x, belowY, 13], // bar c=0, 1, 6, 7
      [rightGrazeX, prefShoulder.y, 14], // bar c=2, 3: light ~2.5px graze (strictly better than heavy seeded!)
      [leftOutX, prefShoulder.y, 13], // bar c=4, 5
      [rightOutX, belowY, 13], // bar c=8
      [leftOutX, belowY, 13], // bar c=9
      [rightOutX + stepX, prefShoulder.y, 13], // bar c=10
      [leftOutX - stepX, prefShoulder.y, 13], // bar c=11
      [prefShoulder.x, belowY + stepY, 13], // bar c=12
    ];
    const allBodies: [number, number, number][] = [[270, 94, 14], ...neighbors];
    const { flat, ids } = packBodies(allBodies, [
      'top-seed-fb',
      ...neighbors.map((_, i) => `inv-n-${i}`),
    ]);

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261399,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setNonBossFlippedBarExclusions(bar, 1);
    pool.setNonBossBodyAvoidance(flat, allBodies.length, ids);
    pool.spawn({
      targetId: 'top-seed-fb',
      x: 270,
      y: 94,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 94,
      entityRadius: 14,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(softBodyOverlapArea(item, [[270, 94, 14]])).toBe(0);
    expect(overlapsRect(item, barMinX, barMaxX, barMinY, barMaxY)).toBe(false);
    expect(
      softBodyOverlapArea(item, neighbors),
      `flipped-bar dodge beating a worse seeded fallback while still having bodyArea > 0 must defer to Pass 1 (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);
  });

  it('R139-1.8 padded Boss-silhouette guard holds across BOTH top-edge tryPickEntityDodgePocket AND Pass 1b fine lattice when bossSilhouetteDodgeDeferred === true', () => {
    // Subcase A: Top-edge `!triedEntityDodge` fallback entering `tryPickEntityDodgePocket`
    // Boss at (270, 146) halfW=54, top=56, bot=50 -> strict right edge 350.1888, padded 350.6888.
    // Escort at (300.2, 140, r=14): overhead baseAnchorY=96 >= safeRect.minY(90) so triedEntityDodge===false,
    // initialY - 44 = 52 < 90 triggers top-edge tryPickEntityDodgePocket whose right shoulder at 350.3888
    // sits INSIDE the 0.5px Boss pad (350.1888 < 350.3888 < 350.6888) and MUST be rejected!
    const bossX = 270;
    const bossY = 146;
    const bossHalfW = 54;
    const bossTop = 56;
    const bossBot = 50;
    const bossExt = { halfWidth: bossHalfW, topExtent: bossTop, bottomExtent: bossBot };
    const escortX = 300.2;
    const escortY = 140;
    const escortR = 14;

    // Cover EVERY in-bounds Boss-dodge candidate (c=0..22, including c=5 = [rightOutX + stepX, 96])
    // so Boss-dodge MUST defer (`bossSilhouetteDodgeDeferred = true`), while placing `razorX` so it
    // grazes c=2 (`rightOutX`, 142) by 0.2px (area > 1e-4) yet strictly misses tryPickEntityDodgePocket's
    // right-shoulder candidate `(shoulderX, shoulderY) = (350.3888, 135.1)` by 0.1px (area === 0).
    // Without Fix #2 (`avoidPaddedBossSilhouette`), tryPickEntityDodgePocket commits `(350.3888, 135.1)`
    // inside the 0.5px Boss pad and FAILS this test.
    const halfW = 26.1888;
    const halfH = 20;
    const stepX = Math.max(36, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(26, halfH * 2 + OVERLAP_GAP_Y + 2);
    const rightOutX = bossX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX; // 350.6888
    const leftOutX = bossX - bossHalfW - halfW - BOSS_CROWN_CLAMP_PAD_PX; // 189.3112
    const aboveBossY = bossY - bossTop - halfH - BOSS_CROWN_CLAMP_PAD_PX; // 69.5 (< minY=90)
    const belowBossY = bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX; // 216.5
    const shoulderX = escortX + escortR + halfW + 10; // 350.3888
    const shoulderY = Math.max(90, escortY - escortR * 0.35); // 135.1
    const razorX = shoulderX + halfW + 0.1 + (16 + HULL_RIM_PAD_PX); // 394.6776
    const dodgeBlockers: [number, number, number][] = [
      [rightOutX + 4, 96, 16],
      [razorX, 142, 16],
      [rightOutX + 4, 188, 16],
      [rightOutX + stepX, 96, 16],
      [leftOutX - 4, 96, 16],
      [leftOutX - 4, 142, 16],
      [leftOutX - 4, 188, 16],
      [270, belowBossY + 4, 16],
      [300, belowBossY + 4, 16],
      [360, belowBossY + 4, 16],
      [240, belowBossY + 4, 16],
    ];
    const bodiesA: [number, number, number][] = [[escortX, escortY, escortR], ...dodgeBlockers];
    const packedA = packBodies(bodiesA, [
      'esc-pad',
      ...dodgeBlockers.map((_, i) => `blk-a-${i}`),
    ]);

    const poolA = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261401,
    );
    poolA.setBounds(TOP_CEILING_BOUNDS);
    poolA.setBossSilhouetteExclusion(bossX, bossY, 56, bossExt);
    poolA.setNonBossBodyAvoidance(packedA.flat, bodiesA.length, packedA.ids);
    poolA.spawn({
      targetId: 'esc-pad',
      x: escortX,
      y: escortY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: escortX,
      entityY: escortY,
      entityRadius: escortR,
    });

    const itemA = poolA.getActiveView()[0]!;
    expect(itemA).toBeDefined();
    expect(itemA.boxWidth).toBeCloseTo(halfW * 2, 4);
    expect(itemA.boxHeight).toBeCloseTo(halfH * 2, 4);

    // Preconditions: (1) every in-bounds Boss-dodge candidate (c=0..22, incl. c=5) is blocked (> 1e-4),
    // guaranteeing Boss-dodge defers (`bossSilhouetteDodgeDeferred = true`);
    const minX = TOP_CEILING_BOUNDS.left + halfW + 4;
    const maxX = TOP_CEILING_BOUNDS.right - halfW - 4;
    const minY = TOP_CEILING_BOUNDS.top + halfH + 4;
    const maxY = TOP_CEILING_BOUNDS.bottom - halfH - 4;
    const bossCandidates: readonly [number, number, number][] = [
      [0, rightOutX, 96],
      [1, rightOutX, 96 - stepY],
      [2, rightOutX, 96 + stepY],
      [3, rightOutX, 96 - stepY * 2],
      [4, rightOutX, 96 + stepY * 2],
      [5, rightOutX + stepX, 96],
      [6, rightOutX + stepX, 96 - stepY],
      [7, escortX, aboveBossY],
      [8, escortX + stepX, aboveBossY],
      [9, escortX - stepX, aboveBossY],
      [10, rightOutX, aboveBossY],
      [11, leftOutX, 96],
      [12, leftOutX, 96 - stepY],
      [13, leftOutX, 96 + stepY],
      [14, leftOutX, 96 - stepY * 2],
      [15, leftOutX, 96 + stepY * 2],
      [16, escortX, belowBossY],
      [17, escortX + stepX, belowBossY],
      [18, escortX - stepX, belowBossY],
      [19, rightOutX, belowBossY],
      [22, rightOutX, 96],
    ];
    let inBoundsCount = 0;
    for (const [ci, cx, cy] of bossCandidates) {
      if (cx < minX || cx > maxX || cy < minY || cy > maxY) {
        continue;
      }
      inBoundsCount += 1;
      expect(
        softBodyOverlapAreaAt(cx, cy, itemA.boxWidth, itemA.boxHeight, dodgeBlockers),
        `Boss-dodge candidate c=${ci} at (${cx.toFixed(2)}, ${cy.toFixed(2)}) must be blocked (> 1e-4)`,
      ).toBeGreaterThan(1e-4);
    }
    expect(inBoundsCount).toBeGreaterThanOrEqual(10);

    // (2) tryPickEntityDodgePocket right-shoulder candidate (350.3888, 135.1) has ZERO blocker overlap
    // and sits strictly clear of Boss yet INSIDE the 0.5px Boss pad — so without Fix #2 it commits here.
    expect(
      softBodyOverlapAreaAt(shoulderX, shoulderY, itemA.boxWidth, itemA.boxHeight, dodgeBlockers),
    ).toBe(0);
    const shoulderProbe = {
      ...itemA,
      x: shoulderX,
      y: shoulderY,
    };
    expect(overlapsBossSilhouetteStrict(shoulderProbe, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
    expect(overlapsPaddedBossSilhouette(shoulderProbe, bossX, bossY, bossHalfW, bossTop, bossBot)).toBe(true);

    expect(
      overlapsPaddedBossSilhouette(itemA, bossX, bossY, bossHalfW, bossTop, bossBot),
      `top-edge tryPickEntityDodgePocket must NEVER commit inside 0.5px Boss pad (landed at ${itemA.x.toFixed(4)}, ${itemA.y.toFixed(4)})`,
    ).toBe(false);

    // Subcase B: Pass 1b fine lattice under `bossSilhouetteDodgeDeferred === true`
    // Use narrow vertical road [70..470] x [120..304] with 5 armored blockers along y=222 so coarse Pass 1
    // finds 0 valid pockets and Pass 1b MUST scan row ty = safeRect.minY (166.0).
    // Place Boss at (270, 240) with halfWidth=44, topExtent=35.3, bottomExtent=40:
    //   - Spawn (270, 222) is inside Boss silhouette -> runs tryPickBossSilhouetteDodgePocket
    //   - Narrow bounds + 5 blockers reject all 23 Boss-dodge pockets -> bossSilhouetteDodgeDeferred = true
    //   - For crit damage=9999 (halfH=38.5), Pass 1b row ty=166.0 at x=270 has bottom edge 166+38.5 = 204.5,
    //     which is STRICT-clear of bossTop=204.7 (0.2px gap) yet INSIDE the 0.5px Boss pad (204.7 - 0.5 = 204.2)!
    //   - Pass 1b MUST reject x=270 (inside 0.5px pad) and slide horizontally clear of Boss!
    const narrowBounds: RenderRoadBounds = {
      left: 70,
      right: 470,
      top: 120,
      bottom: 304,
      orientation: 'vertical',
    };
    const fineBossX = 270;
    const fineBossY = 240;
    const fineBossHalfW = 44;
    const fineBossTop = 35.3;
    const fineBossBot = 40;
    const poolB = new DamageNumberPool(
      {
        jitterX: 0,
        jitterY: 0,
        crit: { risePx: 0, lifetimeMs: 900 },
        armored: { risePx: 0, lifetimeMs: 900 },
        normal: { risePx: 0, lifetimeMs: 900 },
      },
      20261402,
    );
    poolB.setBounds(narrowBounds);
    for (const bx of [138, 204, 270, 336, 402]) {
      poolB.spawn({ x: bx, y: 222, damage: 9, isCrit: false, armorMitigated: true });
    }
    for (const b of poolB.getActiveView()) {
      expect(b.y, 'all 5 blockers stay pinned on y=222 to seal bottom row').toBe(222);
    }
    poolB.setBossSilhouetteExclusion(fineBossX, fineBossY, 44, {
      halfWidth: fineBossHalfW,
      topExtent: fineBossTop,
      bottomExtent: fineBossBot,
    });
    const dummyBody = packBodies([[80, 290, 10]], ['far-soft']);
    poolB.setNonBossBodyAvoidance(dummyBody.flat, 1, dummyBody.ids);

    poolB.spawn({
      targetId: 'pass1b-boss-pad',
      x: 270,
      y: 222,
      damage: 9999,
      isCrit: true,
      armorMitigated: false,
    });
    const itemB = poolB.getActiveView().find((it) => it.damage === 9999)!;
    expect(itemB).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(
        itemB,
        fineBossX,
        fineBossY,
        fineBossHalfW,
        fineBossTop,
        fineBossBot,
      ),
      `Pass 1b fine lattice under bossSilhouetteDodgeDeferred must clear 0.5px Boss pad (landed at ${itemB.x.toFixed(4)}, ${itemB.y.toFixed(4)})`,
    ).toBe(false);
    expect(countDamageNumberOverlaps(poolB.getActiveView())).toBe(0);
  });
});
