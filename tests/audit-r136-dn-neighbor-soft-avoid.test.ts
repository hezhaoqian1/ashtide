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

describe('[R136-1 · P1] Eliminate 4 premature bodyArea > 0 short-circuits before Pass 1 ring search', () => {
  it('R136-1.1 tryPickEntityDodgePocket falls through to Pass 1 ring search when all dodge pockets have bodyArea > 0 and a local bodyArea === 0 lane exists within <= 125px', () => {
    // Measure exact shoulder & belowFeet positions for top-zone enemy (270, 94, r=14)
    const probePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261361,
    );
    probePool.setBounds(TOP_CEILING_BOUNDS);
    probePool.spawn({
      targetId: 'top-r136',
      x: 270,
      y: 94,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 94,
      entityRadius: 14,
    });
    const prefShoulder = { ...probePool.getActiveView()[0]! };
    const halfH = prefShoulder.boxHeight * 0.5;
    const oppShoulderX = 270 - (prefShoulder.x - 270);
    const belowFeetY = 94 + 14 + halfH + 4;

    // Cover both shoulders AND belowFeet with neighbor bodies so every tryPickEntityDodgePocket
    // candidate has bodyArea > 0, while leaving open asphalt nearby at ~(+2*stepX, y) or below!
    const neighbors: [number, number, number][] = [
      [prefShoulder.x, prefShoulder.y, 14], // covers preferred shoulder
      [oppShoulderX, prefShoulder.y, 14], // covers opposite shoulder
      [270, belowFeetY, 14], // covers belowFeet
    ];
    const allBodies: [number, number, number][] = [[270, 94, 14], ...neighbors];
    const { flat, ids } = packBodies(allBodies, ['top-r136', 'n-sh-r', 'n-sh-l', 'n-below']);

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261361,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setNonBossBodyAvoidance(flat, allBodies.length, ids);
    pool.spawn({
      targetId: 'top-r136',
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
    // Own entity body (270, 94, r=14+2) must NEVER be overlapped
    expect(softBodyOverlapArea(item, [[270, 94, 14]])).toBe(0);
    // Must escape all 3 neighbor bodies via Pass 1 instead of short-circuiting inside tryPickEntityDodgePocket!
    expect(
      softBodyOverlapArea(item, neighbors),
      `tryPickEntityDodgePocket must fall through to Pass 1 to find bodyArea === 0 lane (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);
    expect(Math.hypot(item.x - 270, item.y - 94)).toBeLessThanOrEqual(130);
  });

  it('R136-1.2 both initial-spot fast paths (packedCount === 0 and packedCount > 0) fall through to Pass 1 ring search when tryFindSoftBodyClearPocket still has bodyArea > 0', () => {
    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261362,
    );
    probe.setBounds(ROAD_BOUNDS);
    probe.spawn({
      targetId: 'init-probe',
      x: 270,
      y: 260,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const p0 = { ...probe.getActiveView()[0]! };
    const halfW = p0.boxWidth * 0.5;
    const halfH = p0.boxHeight * 0.5;
    const stepX = halfW + 24;
    const wideStepX = Math.min(116, Math.max(stepX + 26, halfW * 2 + 24));
    const stepYUp = Math.max(26, halfH + 14);
    const stepYDown = Math.max(22, halfH + 10);

    // Block initial (270, 260) AND every single one of the 18 tryFindSoftBodyClearPocket probes:
    // - Horizontal band around y=260±20 covering x in [270 - wideStepX .. 270 + wideStepX]
    // - Upper probes at y = 260 - stepYUp and 260 - stepYUp - 22
    // - Lower probes at (270, 260 + stepYDown) and (270, 260 + stepYDown + 22)
    // Leave clean bodyArea === 0 lanes at y = 260 + 3*ringStepY (~344..360, dist <= 105px!)
    const blockers: [number, number, number][] = [
      [270, 260, 14], // initial
      [270 + stepX, 260, 20], // probes 0, 2, 6
      [270 - stepX, 260, 20], // probes 1, 3, 7
      [270 + wideStepX, 260, 20], // probes 8, 10, 12
      [270 - wideStepX, 260, 20], // probes 9, 11, 13
      [270, 260 - stepYUp - 10, 24], // probes 4, 14
      [270 + stepX, 260 - stepYUp - 16, 18], // probe 15
      [270 - stepX, 260 - stepYUp - 16, 18], // probe 16
      [270, 260 + stepYDown + 10, 18], // probes 5, 17
    ];
    const { flat, ids } = packBodies(
      blockers,
      blockers.map((_, i) => `blk-${i}`),
    );

    for (const packedMode of [false, true] as const) {
      const pool = new DamageNumberPool(
        { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261362,
      );
      pool.setBounds(ROAD_BOUNDS);
      if (packedMode) {
        // Spawn unrelated far popup so packedCount === 1 (hits second initial-spot fast path)
        pool.spawn({
          targetId: 'far-sib',
          x: 110,
          y: 720,
          damage: 11,
          isCrit: false,
          armorMitigated: false,
        });
      }
      pool.setNonBossBodyAvoidance(flat, blockers.length, ids);
      pool.spawn({
        targetId: 'init-target',
        x: 270,
        y: 260,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
      });

      const item = pool.getActiveView().find((it) => it.damage === 42)!;
      expect(item).toBeDefined();
      expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
      expect(
        softBodyOverlapArea(item, blockers),
        `packedMode=${String(packedMode)} must fall through to Pass 1 to land with bodyArea === 0 (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
      ).toBe(0);
      expect(Math.hypot(item.x - 270, item.y - 260)).toBeLessThanOrEqual(125.01);
    }
  });

  it('R136-1.3 useTargetCascade falls through to Pass 1 ring search when all 8 cascade probes have bodyArea > 0 and a local bodyArea === 0 lane exists', () => {
    const probePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261363,
    );
    probePool.setBounds(ROAD_BOUNDS);
    probePool.spawn({
      targetId: 'cas-r136',
      x: 230,
      y: 360,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    probePool.spawn({
      targetId: 'cas-r136',
      x: 230,
      y: 360,
      damage: 43,
      isCrit: false,
      armorMitigated: false,
    });
    const probeSecond = { ...probePool.getActiveView().find((it) => it.damage === 43)! };
    const initX = probeSecond.x;
    const initY = probeSecond.y;
    const fanStepX = Math.max(15, Math.ceil(probeSecond.boxWidth * 0.55));
    const fanStepY = Math.max(14, Math.ceil(probeSecond.boxHeight * 0.55));

    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261363,
    );
    pool.setBounds(ROAD_BOUNDS);
    pool.spawn({
      targetId: 'cas-r136',
      x: 230,
      y: 360,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    // Compact armored blocker at (initX - 18, initY) blocks initial cascade spot while leaving
    // sibling-free cascade probes (e.g. ci=4, ci=5, ci=7) reachable inside useTargetCascade!
    pool.spawn({
      targetId: 'cas-init-blocker',
      x: initX - 18,
      y: initY,
      damage: 9,
      isCrit: false,
      armorMitigated: true,
    });

    // Cover ALL 8 cascade probes (ci = 0..7, all have offY <= 0) with neighbor bodies,
    // leaving open asphalt below (+Y) at Pass 1 rings 1..3!
    const casBlockers: [number, number, number][] = [
      [initX + 15, initY - fanStepY, 22], // ci=0, 3
      [initX + fanStepX, initY, 22], // ci=1, 2
      [initX + fanStepX * 1.5, initY - fanStepY, 22], // ci=4
      [initX + fanStepX * 2, initY, 22], // ci=5
      [initX - fanStepX, initY - fanStepY * 0.5, 22], // ci=6
      [initX, initY - fanStepY * 1.8, 22], // ci=7
    ];
    // Verify every single ci=0..7 probe truly has bodyArea > 0
    for (const [ox, oy] of [
      [15, -fanStepY],
      [fanStepX, -fanStepY * 0.5],
      [fanStepX, 0],
      [0, -fanStepY],
      [fanStepX * 1.5, -fanStepY],
      [fanStepX * 2, 0],
      [-fanStepX, -fanStepY * 0.5],
      [0, -fanStepY * 1.8],
    ] as const) {
      expect(
        softBodyOverlapAreaAt(initX + ox, initY + oy, probeSecond.boxWidth, probeSecond.boxHeight, casBlockers),
      ).toBeGreaterThan(0);
    }
    const { flat, ids } = packBodies(
      casBlockers,
      casBlockers.map((_, i) => `cas-b-${i}`),
    );
    pool.setNonBossBodyAvoidance(flat, casBlockers.length, ids);
    pool.spawn({
      targetId: 'cas-r136',
      x: 230,
      y: 360,
      damage: 43,
      isCrit: false,
      armorMitigated: false,
    });

    const second = pool.getActiveView().find((it) => it.damage === 43)!;
    expect(second).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      softBodyOverlapArea(second, casBlockers),
      `useTargetCascade must fall through to Pass 1 to land with bodyArea === 0 (landed at ${second.x.toFixed(1)}, ${second.y.toFixed(1)})`,
    ).toBe(0);
    expect(Math.hypot(second.x - initX, second.y - initY)).toBeLessThanOrEqual(125.01);
  });

  it('R136-1.4 Pass 1 expands soft-avoid search to ring 3 within <= 125px and stays 100% bit-identical when nonBossSoftAvoidCount === 0', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261364,
    );
    pool.setBounds(ROAD_BOUNDS);
    // Block initial (270, 320) with an untargeted popup so next untargeted spawn enters Pass 1 directly
    pool.spawn({ x: 270, y: 320, damage: 22, isCrit: false, armorMitigated: false });
    const blk = { ...pool.getActiveView()[0]! };
    const stepX = Math.max(38, Math.ceil(blk.boxWidth * 0.72 + 6));
    const stepY = Math.max(28, Math.ceil(blk.boxHeight * 0.76 + 4));

    // Cover ALL of Ring 1 and Ring 2 around (270, 320) with neighbor bodies, leaving Ring 3
    // directly above (270, 320 - 3*stepY) and directly below (270, 320 + 3*stepY) completely clear!
    // Check 3*stepY <= 125 so Ring 3 cardinal vertical pockets lie strictly inside 125px!
    expect(3 * stepY).toBeLessThanOrEqual(125);
    const ring12Cover: [number, number, number][] = [
      [270 - stepX * 2, 320 - stepY, 34],
      [270, 320 - stepY, 34],
      [270 + stepX * 2, 320 - stepY, 34],
      [270 - stepX * 2, 320 + stepY, 34],
      [270, 320 + stepY, 34],
      [270 + stepX * 2, 320 + stepY, 34],
    ];
    // Confirm Ring 3 vertical pocket (270, 320 - 3*stepY) truly has 0 bodyArea
    expect(
      softBodyOverlapAreaAt(270, 320 - 3 * stepY, blk.boxWidth, blk.boxHeight, ring12Cover),
    ).toBe(0);

    const { flat, ids } = packBodies(
      ring12Cover,
      ring12Cover.map((_, i) => `r12-${i}`),
    );
    pool.setNonBossBodyAvoidance(flat, ring12Cover.length, ids);
    pool.spawn({ x: 270, y: 320, damage: 23, isCrit: false, armorMitigated: false });

    const ring3Item = pool.getActiveView().find((it) => it.damage === 23)!;
    expect(ring3Item).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      softBodyOverlapArea(ring3Item, ring12Cover),
      `Pass 1 ring 3 within <= 125px must find bodyArea === 0 lane (landed at ${ring3Item.x.toFixed(1)}, ${ring3Item.y.toFixed(1)})`,
    ).toBe(0);
    expect(Math.hypot(ring3Item.x - 270, ring3Item.y - 320)).toBeLessThanOrEqual(125.01);

    // Zero soft-avoid parity: nonBossSoftAvoidCount === 0 stays 100% bit-identical
    const ctrlA = new DamageNumberPool({ jitterX: 4, jitterY: 3 }, 20261365);
    const ctrlB = new DamageNumberPool({ jitterX: 4, jitterY: 3 }, 20261365);
    ctrlA.setBounds(ROAD_BOUNDS);
    ctrlB.setBounds(ROAD_BOUNDS);
    ctrlB.setNonBossBodyAvoidance(null, 0, null);
    for (let i = 0; i < 12; i += 1) {
      const p = {
        targetId: `parity-${i % 3}`,
        x: 190 + (i % 4) * 55,
        y: 160 + Math.floor(i / 4) * 60,
        damage: 25 + i * 7,
        isCrit: i % 4 === 0,
        armorMitigated: i % 5 === 0,
        entityX: 190 + (i % 4) * 55,
        entityY: 160 + Math.floor(i / 4) * 60,
        entityRadius: 14,
      };
      ctrlA.spawn(p);
      ctrlB.spawn(p);
    }
    ctrlA.update(16.67);
    ctrlB.update(16.67);
    const viewA = ctrlA.getActiveView();
    const viewB = ctrlB.getActiveView();
    expect(viewA.length).toBe(viewB.length);
    for (let i = 0; i < viewA.length; i += 1) {
      expect(viewB[i]!.x).toBe(viewA[i]!.x);
      expect(viewB[i]!.y).toBe(viewA[i]!.y);
    }
  });
});

describe('[R136-2 · P1] Wire zero-GC nonBossSoftAvoidCount scoring/hold into 5 omitted secondary paths', () => {
  it('R136-2.1 tryPickNonBossFlippedBarDodgePocket prefers bodyArea === 0 over nearest pocket and falls back to lowest bodyArea when saturated', () => {
    // Flipped bar exclusion [240, 300, 118, 128] covers initial spawn (270, 124)
    const bar: [number, number, number, number] = [240, 300, 118, 128];
    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261366,
    );
    probe.setBounds(TOP_CEILING_BOUNDS);
    probe.setNonBossFlippedBarExclusions(bar, 1);
    probe.spawn({
      targetId: 'flip-dodge',
      x: 270,
      y: 124,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const nearestPocket = { ...probe.getActiveView()[0]! };
    expect(overlapsRect(nearestPocket, bar[0], bar[1], bar[2], bar[3])).toBe(false);

    // Place a neighbor body dead-center on that nearest flipped-bar dodge pocket
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261366,
    );
    pool.setBounds(TOP_CEILING_BOUNDS);
    pool.setNonBossFlippedBarExclusions(bar, 1);
    const blocker: [number, number, number] = [nearestPocket.x, nearestPocket.y, 18];
    pool.setNonBossBodyAvoidance([blocker[0], blocker[1], blocker[2]], 1, ['flip-blocker']);
    pool.spawn({
      targetId: 'flip-dodge',
      x: 270,
      y: 124,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(overlapsRect(item, bar[0], bar[1], bar[2], bar[3])).toBe(false);
    expect(
      softBodyOverlapArea(item, [blocker]),
      `tryPickNonBossFlippedBarDodgePocket must skip neighbor-covered nearest pocket and pick soft-clear pocket (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);

    // Saturated fallback: even if all pockets overlap bodies, still never discards all pockets or hits flipped bar
    const satPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261367,
    );
    satPool.setBounds(TOP_CEILING_BOUNDS);
    satPool.setNonBossFlippedBarExclusions(bar, 1);
    satPool.setNonBossBodyAvoidance([270, 140, 180], 1, ['huge-cover']);
    satPool.spawn({
      targetId: 'flip-sat',
      x: 270,
      y: 124,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const satItem = satPool.getActiveView()[0]!;
    expect(overlapsRect(satItem, bar[0], bar[1], bar[2], bar[3])).toBe(false);
  });

  it('R136-2.2 tryPickBossSilhouetteDodgePocket dodges flanking escort bodies while clearing Boss silhouette', () => {
    const probe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261368,
    );
    probe.setBounds(ROAD_BOUNDS);
    probe.setBossSilhouetteExclusion(270, 260, 56, {
      halfWidth: 54,
      topExtent: 56,
      bottomExtent: 50,
    });
    probe.spawn({
      targetId: 'escort-hit',
      x: 295,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const nearestFlank = { ...probe.getActiveView()[0]! };
    expect(overlapsRect(nearestFlank, 270 - 54, 270 + 54, 260 - 56, 260 + 50)).toBe(false);

    // Place a flanking escort body directly on the nearest Boss silhouette dodge pocket
    const escort: [number, number, number] = [nearestFlank.x, nearestFlank.y, 18];
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261368,
    );
    pool.setBounds(ROAD_BOUNDS);
    pool.setBossSilhouetteExclusion(270, 260, 56, {
      halfWidth: 54,
      topExtent: 56,
      bottomExtent: 50,
    });
    pool.setNonBossBodyAvoidance([escort[0], escort[1], escort[2]], 1, ['flank-escort']);
    pool.spawn({
      targetId: 'escort-hit',
      x: 295,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    expect(overlapsRect(item, 270 - 54, 270 + 54, 260 - 56, 260 + 50)).toBe(false);
    expect(
      softBodyOverlapArea(item, [escort]),
      `tryPickBossSilhouetteDodgePocket must steer clear of flanking escort body (landed at ${item.x.toFixed(1)}, ${item.y.toFixed(1)})`,
    ).toBe(0);
  });

  it('R136-2.3 Pass 1b fine lattice prefers bodyArea === 0 over nearest cell when coarse Pass 1 rings miss narrow open pockets', () => {
    // Narrow vertical band + wide crit plate (box=130x77, reqY=53.5 vs armored 9) where coarse Pass 1
    // strides around (270, 222) land at gy=-2 (176, |176-222|=46 < 53.5 -> blocked), gy=-3 (153 < 166 -> OOB),
    // gy=+1 (245, blocked), gy=+2 (268 > 258 -> OOB), so Pass 1 finds ZERO pockets and Pass 1b fine lattice
    // MUST scan ry === 0 (ty = safeRect.minY = 166.0, |166-222| = 56 >= 53.5) across all 11 X columns [140..400]!
    const narrowBounds: RenderRoadBounds = {
      left: 70,
      right: 470,
      top: 120,
      bottom: 304,
      orientation: 'vertical',
    };
    const setupPass1bPool = () => {
      const p = new DamageNumberPool(
        {
          jitterX: 0,
          jitterY: 0,
          crit: { risePx: 0, lifetimeMs: 900 },
          armored: { risePx: 0, lifetimeMs: 900 },
          normal: { risePx: 0, lifetimeMs: 900 },
        },
        20261369,
      );
      p.setBounds(narrowBounds);
      // 5 compact armored blockers symmetrically placed along y = 222 block all coarse Pass 1 rings
      // while leaving the full top Pass 1b fine-lattice row (ty = 166.0, x in [140..400]) open!
      for (const bx of [150, 210, 270, 330, 390]) {
        p.spawn({ x: bx, y: 222, damage: 9, isCrit: false, armorMitigated: true });
      }
      return p;
    };

    const probe = setupPass1bPool();
    probe.spawn({ x: 270, y: 222, damage: 9999, isCrit: true, armorMitigated: false });
    const nearestFine = { ...probe.getActiveView().find((it) => it.damage === 9999)! };
    expect(nearestFine).toBeDefined();
    expect(nearestFine.x).toBeCloseTo(270, 1);
    expect(nearestFine.y).toBeCloseTo(166, 1);
    expect(countDamageNumberOverlaps(probe.getActiveView())).toBe(0);

    // Put a neighbor body right on the nearest Pass 1b pocket (270, 166); Pass 1b must slide along
    // the open fine-lattice row (y = 166) to a soft-clear (bodyArea === 0) column!
    const bodyOnFine: [number, number, number] = [nearestFine.x, nearestFine.y, 18];
    const pool = setupPass1bPool();
    pool.setNonBossBodyAvoidance([bodyOnFine[0], bodyOnFine[1], bodyOnFine[2]], 1, ['fine-blocker']);
    pool.spawn({ x: 270, y: 222, damage: 9999, isCrit: true, armorMitigated: false });

    const fineItem = pool.getActiveView().find((it) => it.damage === 9999)!;
    expect(fineItem).toBeDefined();
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    expect(
      softBodyOverlapArea(fineItem, [bodyOnFine]),
      `Pass 1b fine lattice must prefer bodyArea === 0 over nearest covered cell (landed at ${fineItem.x.toFixed(1)}, ${fineItem.y.toFixed(1)})`,
    ).toBe(0);
  });

  it('R136-2.4 tryRelocateOverlappingSlot prefers soft-clear relocation pocket without sacrificing 0.00% sibling overlap', () => {
    // Box center crit c2 at (270, 244) on all 4 sides (c1 above pinned at minY, c3 below pinned at maxY,
    // left/right vertical columns pinned against minX/maxX), leaving open flanking pockets at the corners
    // within MAX_STD_FRAME_DISP (136px). A pending popup shifted dead-center onto c2 and revealed via
    // advancePendingReveals deadlocks pairwise separation and forces tryRelocateOverlappingSlot (relocAttemptsUsed > 0)!
    const relocBounds: RenderRoadBounds = {
      left: 110,
      right: 430,
      top: 86,
      bottom: 368,
      orientation: 'vertical',
    };
    const setupCollisionPool = () => {
      const p = new DamageNumberPool(
        {
          jitterX: 0,
          jitterY: 0,
          crit: { risePx: 0, lifetimeMs: 1200 },
          normal: { risePx: 0, lifetimeMs: 1200 },
        },
        20261370,
      );
      p.setBounds(relocBounds);
      // 3 stacked crit plates filling vertical span
      p.spawn({ targetId: 'crit-1', x: 270, y: 148, damage: 999, isCrit: true, armorMitigated: false });
      const c1 = { ...p.getActiveView()[0]! };
      p.spawn({
        targetId: 'crit-2',
        x: 270,
        y: c1.y + c1.boxHeight + 5,
        damage: 888,
        isCrit: true,
        armorMitigated: false,
      });
      const c2 = { ...p.getActiveView().find((it) => it.damage === 888)! };
      p.spawn({
        targetId: 'crit-3',
        x: 270,
        y: c2.y + c2.boxHeight + 5,
        damage: 777,
        isCrit: true,
        armorMitigated: false,
      });
      // Pin full left & right flank walls leaving ONLY the two top corners (y = 110, left/right)
      // open (both well within <= 136px of c1 at (270, 148))!
      for (const fy of [156, 198, 240, 282, 324]) {
        p.spawn({ targetId: `fl-${fy}`, x: 152, y: fy, damage: 55, isCrit: false, armorMitigated: false });
        p.spawn({ targetId: `fr-${fy}`, x: 388, y: fy, damage: 56, isCrit: false, armorMitigated: false });
      }
      expect(countDamageNumberOverlaps(p.getActiveView())).toBe(0);
      // Spawn mover-m pending at top-left corner (152, 110), then move dead-center onto c1 while pending
      p.spawn({
        targetId: 'mover-m',
        x: 152,
        y: 110,
        damage: 444,
        isCrit: false,
        armorMitigated: false,
        revealDelayMs: 20,
      });
      p.syncTargetPositions((id) => (id === 'mover-m' ? { x: c1.x, y: c1.y } : null));
      return { p, c1 };
    };

    // Probe where mover-m relocates when revealed dead-center on c1 without soft-avoid bodies
    const probeSetup = setupCollisionPool();
    probeSetup.p.advancePendingReveals(20);
    const probeView = probeSetup.p.getActiveView();
    const probeAfter = { ...probeView.find((it) => it.damage === 444)! };
    expect(countDamageNumberOverlaps(probeView)).toBe(0);
    expect(
      (probeSetup.p as unknown as { relocAttemptsUsed: number }).relocAttemptsUsed,
      'precondition: tryRelocateOverlappingSlot must actually execute',
    ).toBeGreaterThan(0);

    // Place a neighbor body directly on probeAfter's relocation pocket BEFORE reveal flush so
    // tryRelocateOverlappingSlot must steer away onto a soft-clear sibling-free corner pocket!
    const relocBlocker: [number, number, number] = [probeAfter.x, probeAfter.y, 18];
    const directSetup = setupCollisionPool();
    directSetup.p.setNonBossBodyAvoidance([relocBlocker[0], relocBlocker[1], relocBlocker[2]], 1, [
      'reloc-neighbor',
    ]);
    directSetup.p.advancePendingReveals(20);
    const directView = directSetup.p.getActiveView();
    expect(countDamageNumberOverlaps(directView)).toBe(0);
    expect(
      (directSetup.p as unknown as { relocAttemptsUsed: number }).relocAttemptsUsed,
    ).toBeGreaterThan(0);
    const relocated = directView.find((it) => it.damage === 444)!;
    expect(relocated).toBeDefined();
    expect(
      softBodyOverlapArea(relocated, [relocBlocker]),
      `tryRelocateOverlappingSlot must prefer soft-clear relocation pocket instead of landing on neighbor (landed at ${relocated.x.toFixed(1)}, ${relocated.y.toFixed(1)})`,
    ).toBe(0);

    // Saturated relocation: even when huge bodies cover every candidate, 0.00% sibling overlap is preserved!
    const satSetup = setupCollisionPool();
    satSetup.p.setNonBossBodyAvoidance([270, 244, 300], 1, ['reloc-sat']);
    satSetup.p.advancePendingReveals(20);
    expect(countDamageNumberOverlaps(satSetup.p.getActiveView())).toBe(0);
  });

  it('R136-2.5 syncTargetPositions invokes holdSlotSoftAvoidNaturalMotion, absorbs delta into sepOffsetX/Y, and preserves <= 39.5px cap & own-body clearance', () => {
    // 2.5A: Target moves toward a neighbor during follow window (ageMs < 120ms);
    // syncTargetPositions must hold the popup clear of the neighbor body and absorb delta into sepOffset!
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261371,
    );
    pool.setBounds(ROAD_BOUNDS);
    pool.spawn({
      targetId: 'follow-t',
      x: 240,
      y: 340,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 240,
      entityY: 340,
      entityRadius: 14,
    });
    const before = { ...pool.getActiveView()[0]! };
    const halfW = before.boxWidth * 0.5;
    // Place neighbor just 2px to the right of before's right edge (bodyArea === 0 at before!)
    const neighbor: [number, number, number] = [before.x + halfW + 14 + HULL_RIM_PAD_PX + 2, before.y, 14];
    expect(softBodyOverlapArea(before, [neighbor])).toBe(0);

    pool.setNonBossBodyAvoidance(
      [240, 340, 14, neighbor[0], neighbor[1], neighbor[2]],
      2,
      ['follow-t', 'right-neighbor'],
    );
    // Target shifts +20px right -> follow wants +11px right directly into right-neighbor!
    pool.syncTargetPositions((id) => (id === 'follow-t' ? { x: 260, y: 340 } : null));
    const afterSync = { ...pool.getActiveView()[0]! };
    expect(
      softBodyOverlapArea(afterSync, [neighbor]),
      `syncTargetPositions must hold popup clear of neighbor body instead of dragging into it (x=${afterSync.x.toFixed(1)}, before=${before.x.toFixed(1)})`,
    ).toBe(0);

    // Subsequent update(16.67) must NOT snap back into neighbor (delta was absorbed into sepOffsetX/Y!)
    pool.update(16.67);
    const afterUpdate = pool.getActiveView()[0]!;
    expect(
      softBodyOverlapArea(afterUpdate, [neighbor]),
      'absorbed sepOffset keeps popup clear on subsequent update() without snapback',
    ).toBe(0);

    // 2.5B: Combined two syncTargetPositions + update stays strictly <= 39.5px from pre-sync frame origin
    const capPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 30, lifetimeMs: 680 } },
      20261372,
    );
    capPool.setBounds(ROAD_BOUNDS);
    capPool.spawn({
      targetId: 'cap-t',
      x: 260,
      y: 340,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 260,
      entityY: 340,
      entityRadius: 16,
    });
    const capBefore = { ...capPool.getActiveView()[0]! };
    capPool.setNonBossBodyAvoidance([capBefore.x - 39.2 + halfW + 14, capBefore.y + 5, 18], 1, [
      'cap-neighbor',
    ]);
    capPool.syncTargetPositions((id) =>
      id === 'cap-t' ? { x: 260 - 39.2 / 0.55, y: 340 } : null,
    );
    capPool.update(33.3333);
    const capAfter = capPool.getActiveView()[0]!;
    expect(Math.hypot(capAfter.x - capBefore.x, capAfter.y - capBefore.y)).toBeLessThanOrEqual(
      39.5 + 1e-4,
    );

    // 2.5C: Hard own-body precedence — holdSlotSoftAvoidNaturalMotion NEVER pushes popup back onto own moving hull
    const ownPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261373,
    );
    ownPool.setBounds(ROAD_BOUNDS);
    ownPool.spawn({
      targetId: 'own-move',
      x: 260,
      y: 340,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 260,
      entityY: 340,
      entityRadius: 16,
    });
    const ownStart = { ...ownPool.getActiveView()[0]! };
    // Own entity moves directly upward to occupy ownStart.y while a neighbor sits above ownStart
    const nextOwnY = ownStart.y;
    ownPool.setNonBossBodyAvoidance(
      [260, nextOwnY, 16, 260, nextOwnY - 40, 14],
      2,
      ['own-move', 'above-neighbor'],
    );
    ownPool.syncTargetPositions((id) => (id === 'own-move' ? { x: 260, y: nextOwnY } : null));
    const ownAfter = ownPool.getActiveView()[0]!;
    expect(
      softBodyOverlapArea(ownAfter, [[260, nextOwnY, 16]]),
      'soft-avoid hold in syncTargetPositions must NEVER revert popup into own moving hull',
    ).toBe(0);
  });

  it('R136-1+2 dense marching horde with top flipped bars, Boss silhouette, and syncTargetPositions maintains 0.00% sibling & own-body overlap and low neighbor-body core overlap', () => {
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261374);
    pool.setBounds(TOP_CEILING_BOUNDS);
    interface Unit {
      readonly id: string;
      x: number;
      y: number;
      readonly r: number;
      readonly vy: number;
    }
    const units: Unit[] = [];
    for (let i = 0; i < 16; i += 1) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      units.push({
        id: `u-${i}`,
        x: 126 + col * 92 + (row % 2) * 18,
        y: 112 + row * 72 + (col % 2) * 10,
        r: 14,
        vy: 1.0 + (i % 3) * 0.2,
      });
    }
    const unitMap = new Map<string, Unit>(units.map((u) => [u.id, u]));
    const bodiesBuf = new Float64Array(36 * 3);
    const idsBuf: (string | null)[] = new Array<string | null>(36).fill(null);
    const flippedBuf = new Float64Array(16 * 4);

    let totalSamples = 0;
    let neighborCoreOverlaps = 0;
    let spawnSamples = 0;
    let spawnCoreOverlaps = 0;
    let flightSamples = 0;
    let flightCoreOverlaps = 0;
    let ownBodyOverlaps = 0;
    const sampleHits: string[] = [];

    for (let frame = 0; frame < 90; frame += 1) {
      let bodyCount = 0;
      let flippedCount = 0;
      for (let i = 0; i < units.length; i += 1) {
        const u = units[i]!;
        u.y += u.vy;
        if (u.y > 460) {
          u.y = 98;
        }
        bodiesBuf[bodyCount * 3] = u.x;
        bodiesBuf[bodyCount * 3 + 1] = u.y;
        bodiesBuf[bodyCount * 3 + 2] = u.r;
        idsBuf[bodyCount] = u.id;
        bodyCount += 1;
        if (u.y < 120 && flippedCount < 16) {
          flippedBuf[flippedCount * 4] = u.x - 22;
          flippedBuf[flippedCount * 4 + 1] = u.x + 22;
          flippedBuf[flippedCount * 4 + 2] = u.y + u.r + 4;
          flippedBuf[flippedCount * 4 + 3] = u.y + u.r + 12;
          flippedCount += 1;
        }
      }
      pool.setNonBossFlippedBarExclusions(flippedBuf, flippedCount);
      pool.setNonBossBodyAvoidance(bodiesBuf, bodyCount, idsBuf);
      pool.syncTargetPositions((id) => {
        const u = unitMap.get(id);
        return u ? { x: u.x, y: u.y } : null;
      });
      pool.update(16.67);

      if (frame % 2 === 0 && frame < 75) {
        const t = units[(frame / 2) % units.length]!;
        pool.spawn({
          targetId: t.id,
          x: t.x,
          y: t.y,
          damage: 24 + ((frame * 7) % 60),
          isCrit: frame % 20 === 10,
          armorMitigated: frame % 8 === 0,
          entityX: t.x,
          entityY: t.y,
          entityRadius: t.r,
        });
      }

      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `frame ${frame} keeps 0.00% sibling overlap`).toBe(0);
      for (const item of view) {
        expect(Number.isFinite(item.x) && Number.isFinite(item.y)).toBe(true);
        totalSamples += 1;
        let hitNeighbor = false;
        for (let i = 0; i < units.length; i += 1) {
          const u = units[i]!;
          const coreR = u.r * 0.72;
          const overlapsCore =
            Math.abs(item.x - u.x) < item.boxWidth * 0.5 + coreR - 1e-4 &&
            Math.abs(item.y - u.y) < item.boxHeight * 0.5 + coreR - 1e-4;
          if (!overlapsCore) {
            continue;
          }
          if (item.targetId === u.id) {
            ownBodyOverlaps += 1;
          } else {
            hitNeighbor = true;
          }
        }
        if (hitNeighbor) {
          neighborCoreOverlaps += 1;
        }
        if (item.ageMs === 0) {
          spawnSamples += 1;
          if (hitNeighbor) {
            spawnCoreOverlaps += 1;
            if (sampleHits.length < 6) {
              const t = unitMap.get(item.targetId ?? '');
              sampleHits.push(`f=${frame} d=${item.damage} t=${item.targetId}@(${t?.x.toFixed(0)},${t?.y.toFixed(0)}) item=(${item.x.toFixed(1)},${item.y.toFixed(1)})`);
            }
          }
        } else {
          flightSamples += 1;
          if (hitNeighbor) flightCoreOverlaps += 1;
        }
      }
    }

    expect(totalSamples).toBeGreaterThan(200);
    expect(ownBodyOverlaps, '0.00% own-body core overlap across dense tide').toBe(0);
    expect(
      neighborCoreOverlaps / totalSamples,
      `neighborBodyCoreOverlapRate=${((neighborCoreOverlaps / totalSamples) * 100).toFixed(2)}% (spawn=${spawnCoreOverlaps}/${spawnSamples}=${((spawnCoreOverlaps / Math.max(1, spawnSamples)) * 100).toFixed(1)}%, flight=${flightCoreOverlaps}/${flightSamples}=${((flightCoreOverlaps / Math.max(1, flightSamples)) * 100).toFixed(1)}%) hits=[${sampleHits.join('; ')}]`,
    ).toBeLessThan(0.1);
  });
});
