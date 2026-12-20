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

function overlapsOverheadHpBar(
  item: DamageNumberItem,
  bx: number,
  by: number,
  rawRadius: number,
): boolean {
  const barHalfW = Math.max(22, Math.ceil(rawRadius * 1.125 + 1.5));
  const barTop = by - rawRadius - 17.5;
  const barBot = by - rawRadius - 6.5;
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.x + halfW > bx - barHalfW + 1e-4 &&
    item.x - halfW < bx + barHalfW - 1e-4 &&
    item.y + halfH > barTop + 1e-4 &&
    item.y - halfH < barBot - 1e-4
  );
}

describe('[R131-3 & R131-4] DamageNumberPool true-origin jump cap & lexicographic spawn bodyArea guard', () => {
  it('R131-3.1 caps combined same-frame syncTargetPositions + soft-avoid nudge displacement strictly <= 39.5px from true pre-sync frame origin', () => {
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261311);
    const bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 74,
      bottom: 820,
      orientation: 'vertical',
    };
    pool.setBounds(bounds);

    pool.spawn({
      targetId: 't1',
      x: 200,
      y: 340,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 200,
      entityY: 340,
      entityRadius: 16,
    });
    const before = { ...pool.getActiveView()[0]! };
    expect(before.x).toBeCloseTo(200, 4);
    expect(before.y).toBeCloseTo(294, 4);

    // Same frame: target shifts +67px -> follow moves slot +36.85px to (236.85, 294)
    pool.syncTargetPositions((id) => (id === 't1' ? { x: 267, y: 340 } : null));
    // Overlapping neighbor pushes rightward in the same direction as the sync shift
    pool.setNonBossBodyAvoidance([231.85, 294, 20], 1, ['neighbor-1']);
    pool.update(33.3333);

    const after = pool.getActiveView()[0]!;
    const totalJumpPx = Math.hypot(after.x - before.x, after.y - before.y);
    expect(
      totalJumpPx,
      `combined sync+rise+soft-avoid frame jump (${totalJumpPx.toFixed(2)}px) must not exceed 39.5px`,
    ).toBeLessThanOrEqual(39.5 + 1e-4);
  });

  it('R131-3.2 prevents holdSlotSoftAvoidNaturalMotion from increasing displacement past 39.5px and keeps natDist <= 12 normal/coarse-dt nudges intact', () => {
    // 2A: Pre-sync shift reaches -39.2px in X while natural driftVx > 0 pulls back toward originX
    // and risePx moves upward (-Y), so curOriginDist = 39.358px < 39.5px whereas hold candidate
    // mode 1 (prevX, curY) reaches hypot(-39.2, -5.46) = 39.579px > 39.5px.
    const holdPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 30, lifetimeMs: 680 } },
      20261312,
    );
    const bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 74,
      bottom: 820,
      orientation: 'vertical',
    };
    holdPool.setBounds(bounds);

    holdPool.spawn({
      targetId: 'hold-t1',
      x: 240,
      y: 340,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 240,
      entityY: 340,
      entityRadius: 16,
    });
    const before = { ...holdPool.getActiveView()[0]! };
    const halfW = before.boxWidth * 0.5;

    // Shift leftward so follow moves slot -39.2px to (before.x - 39.2, before.y)
    holdPool.syncTargetPositions((id) =>
      id === 'hold-t1' ? { x: 240 - 39.2 / 0.55, y: 340 } : null,
    );
    // Neighbor sits on the RIGHT edge & BELOW prevY (before.y + 5) so mode 1 (prevX, curY) has
    // strictly lower overlap area than cur, mode 0 (curX, prevY), and mode 2 (prevX, prevY),
    // making mode 1 the unique winning hold candidate if the origin-distance guard were removed!
    holdPool.setNonBossBodyAvoidance([before.x - 39.2 + halfW + 14, before.y + 5, 18], 1, [
      'right-blocker',
    ]);
    holdPool.update(33.3333);

    const after = holdPool.getActiveView()[0]!;
    const totalJumpPx = Math.hypot(after.x - before.x, after.y - before.y);
    expect(
      totalJumpPx,
      `holdSlotSoftAvoidNaturalMotion must never push total frame jump (${totalJumpPx.toFixed(2)}px) beyond 39.5px`,
    ).toBeLessThanOrEqual(39.5 + 1e-4);

    // 2B: When natDist <= 12 (normal 60Hz & coarse-dt lag spike without large sync), nudge stays intact
    const normalCtrl = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261313,
    );
    const normalTest = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261313,
    );
    for (const p of [normalCtrl, normalTest] as const) {
      p.setBounds(ROAD_BOUNDS);
      p.spawn({
        targetId: 'norm-1',
        x: 260,
        y: 300,
        damage: 33,
        isCrit: false,
        armorMitigated: false,
      });
      p.getActiveView();
    }
    const p0 = { ...normalTest.getActiveView()[0]! };
    normalTest.setNonBossBodyAvoidance([p0.x - 6, p0.y, 18], 1, ['n-side']);
    normalCtrl.update(16.6667);
    normalTest.update(16.6667);
    const step60 = Math.hypot(
      normalTest.getActiveView()[0]!.x - normalCtrl.getActiveView()[0]!.x,
      normalTest.getActiveView()[0]!.y - normalCtrl.getActiveView()[0]!.y,
    );
    expect(step60).toBeGreaterThan(2.8);
    expect(step60).toBeLessThanOrEqual(3.01);

    // Coarse-dt 250ms stays full <= 6.0px when natDist <= 12
    const lagCtrl = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261314,
    );
    const lagTest = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261314,
    );
    for (const p of [lagCtrl, lagTest] as const) {
      p.setBounds(ROAD_BOUNDS);
      p.spawn({
        targetId: 'lag-1',
        x: 260,
        y: 300,
        damage: 33,
        isCrit: false,
        armorMitigated: false,
      });
      p.getActiveView();
    }
    const l0 = { ...lagTest.getActiveView()[0]! };
    lagTest.setNonBossBodyAvoidance([l0.x - 6, l0.y, 18], 1, ['n-lag']);
    lagCtrl.update(250);
    lagTest.update(250);
    const stepCoarse = Math.hypot(
      lagTest.getActiveView()[0]!.x - lagCtrl.getActiveView()[0]!.x,
      lagTest.getActiveView()[0]!.y - lagCtrl.getActiveView()[0]!.y,
    );
    expect(stepCoarse).toBeGreaterThan(5.8);
    expect(stepCoarse).toBeLessThanOrEqual(6.01);
  });

  it('R131-4.1 never moves a bodyArea === 0 initial spawn onto a neighbor body to avoid an overhead HP bar (12-body mid-lane repro)', () => {
    const pool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261315);
    pool.setBounds(ROAD_BOUNDS);

    // 12 non-boss bodies:
    // - Enemy A (270, 306, r=22): initial (270, 260) has bodyArea === 0, barArea > 800
    // - Enemy B (398, 260, r=12): probe 0 at (340.18, 260) overlaps Enemy B body with t0 bodyArea = 80.08
    // - 10 surrounding bodies block probes 1..17 without touching initial (270, 260) at t=0 or t=0.6
    const bodies: [number, number, number][] = [
      [270, 306, 22], // Enemy A
      [398, 260, 12], // Enemy B
      [270, 186, 24],
      [355, 186, 24],
      [194, 260, 24],
      [140, 260, 24],
      [194, 195, 24],
      [362, 322, 24],
      [426, 260, 24],
      [194, 316, 24],
      [328, 186, 24],
      [140, 195, 24],
    ];
    const flat: number[] = [];
    const ids: string[] = [];
    for (let i = 0; i < bodies.length; i += 1) {
      const [bx, by, br] = bodies[i]!;
      flat.push(bx, by, br);
      ids.push(`crowd-${i}`);
    }
    pool.setNonBossBodyAvoidance(flat, bodies.length, ids);

    pool.spawn({
      targetId: 'midlane-1234',
      x: 270,
      y: 260,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });

    const item = pool.getActiveView()[0]!;
    expect(item).toBeDefined();
    // Verify initial (270, 260) truly had 0 bodyArea at both t=0 and t=0.6
    expect(softBodyOverlapAreaAt(270, 260, item.boxWidth, item.boxHeight, bodies)).toBe(0);
    expect(softBodyOverlapAreaAt(270, 260 - 44 * 0.6, item.boxWidth, item.boxHeight, bodies)).toBe(0);
    // Spawned position MUST preserve bodyArea === 0 (never step onto Enemy B with bodyArea 80.08!)
    const t0BodyArea = softBodyOverlapArea(item, bodies);
    const t06BodyArea = softBodyOverlapAreaAt(
      item.x,
      item.y - 44 * 0.6,
      item.boxWidth,
      item.boxHeight,
      bodies,
    );
    expect(
      t0BodyArea,
      `spawn at (${item.x.toFixed(2)}, ${item.y.toFixed(2)}) must keep t0 bodyArea === 0`,
    ).toBe(0);
    expect(t06BodyArea, 'spawn must keep t=0.6 bodyArea === 0').toBe(0);

    // 4.1B: Conversely, when initial spot overlaps a neighbor body (bodyArea > 0),
    // tryFindSoftBodyClearPocket MUST escape onto a bodyArea === 0 (bar-only) pocket
    // even when that pocket's 0.25*barArea score exceeds the initial bodyArea.
    const escBodyPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261320,
    );
    escBodyPool.setBounds(ROAD_BOUNDS);
    const escBodies: [number, number, number][] = [
      [270, 293, 12], // 1px vertical graze on initial (270, 260) -> initialBodyArea ~ 60
      [340.18, 306, 22], // bar-only under probe 0 (340.18, 260) -> bodyArea === 0, score ~ 201 > 60!
      [270, 186, 24],
      [355, 200, 24], // blocks probe 2 (340.18, 240) so probe 0 (340.18, 260) is the unique bodyArea === 0 bar-only pocket
      [194, 260, 24],
      [140, 260, 24],
      [194, 195, 24],
      [362, 326, 24],
      [426, 260, 24],
      [194, 316, 24],
      [328, 186, 24],
      [140, 195, 24],
    ];
    const escFlat: number[] = [];
    const escIds: (string | null)[] = [
      null, // null-id telegraph on initial so initial has barArea === 0, score === bodyArea ~ 60
      'bar-only-probe0',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
    for (let i = 0; i < escBodies.length; i += 1) {
      const [bx, by, br] = escBodies[i]!;
      escFlat.push(bx, by, br);
    }
    escBodyPool.setNonBossBodyAvoidance(escFlat, escBodies.length, escIds);
    escBodyPool.spawn({
      targetId: 'esc-body-1234',
      x: 270,
      y: 260,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });
    const escItem = escBodyPool.getActiveView()[0]!;
    expect(softBodyOverlapAreaAt(270, 260, escItem.boxWidth, escItem.boxHeight, escBodies)).toBeGreaterThan(0);
    expect(
      softBodyOverlapArea(escItem, escBodies),
      'tryFindSoftBodyClearPocket must escape bodyArea > 0 onto bodyArea === 0 (bar-only) pocket',
    ).toBe(0);
    expect(
      overlapsOverheadHpBar(escItem, 340.18, 306, 22),
      'must escape specifically via the bodyImproved bar-only probe 0 pocket (not a score === 0 hole)',
    ).toBe(true);
    expect(Math.abs(escItem.y - 260)).toBeLessThan(2);
  });

  it('R131-4.2 still escapes overhead HP bar when a bodyArea === 0 pocket exists and prefers bodyArea === 0 over bodyArea > 0 in useTargetCascade', () => {
    // 4.2A: tryFindSoftBodyClearPocket STILL escapes Enemy A's overhead HP bar when a clean bodyArea === 0 probe exists
    const cleanEscPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261316);
    cleanEscPool.setBounds(ROAD_BOUNDS);
    cleanEscPool.setNonBossBodyAvoidance([270, 306, 22], 1, ['enemy-a']);
    cleanEscPool.spawn({
      targetId: 'clean-esc',
      x: 270,
      y: 260,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });
    const cleanEscItem = cleanEscPool.getActiveView()[0]!;
    expect(softBodyOverlapArea(cleanEscItem, [[270, 306, 22]])).toBe(0);
    expect(overlapsOverheadHpBar(cleanEscItem, 270, 306, 22)).toBe(false);

    // 4.2B: useTargetCascade fallback prefers bodyArea === 0 (bar-only) over bodyArea > 0 with lower combined score
    // Probe exact 2nd-hit anchor & box dimensions for target 'cas-1' without soft-avoid
    const casProbe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261317,
    );
    casProbe.setBounds(ROAD_BOUNDS);
    casProbe.spawn({
      targetId: 'cas-1',
      x: 220,
      y: 360,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });
    casProbe.spawn({
      targetId: 'cas-1',
      x: 220,
      y: 360,
      damage: 1235,
      isCrit: false,
      armorMitigated: false,
    });
    const probeSecond = { ...casProbe.getActiveView().find((it) => it.damage === 1235)! };
    const halfH2 = probeSecond.boxHeight * 0.5;
    const initX = probeSecond.x;
    const initY = probeSecond.y;
    const fanStepX = Math.max(15, Math.ceil(probeSecond.boxWidth * 0.55));
    const fanStepY = Math.max(14, Math.ceil(probeSecond.boxHeight * 0.55));

    const cascadePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261317,
    );
    cascadePool.setBounds(ROAD_BOUNDS);
    cascadePool.spawn({
      targetId: 'cas-1',
      x: 220,
      y: 360,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });
    // Compact armored blocker at (initX - 18, initY) blocks initial spot while leaving
    // ci=4 (+1.5*fanStepX, -fanStepY), ci=5 (+2*fanStepX, 0), and ci=7 (0, -1.8*fanStepY) clear of popups.
    cascadePool.spawn({
      targetId: 'cas-blocker',
      x: initX - 18,
      y: initY,
      damage: 9,
      isCrit: false,
      armorMitigated: true,
    });
    const p7x = initX;
    const p7y = initY - fanStepY * 1.8;
    // Give ci=7 a bar-only enemy directly below it (bodyArea === 0, barArea > 700, score > 175).
    // Give ci=4/5 (and any other reachable cascade probes) a tiny-graze null-id telegraph
    // (bodyArea ~ 60 < 175, barArea = 0) placed strictly outside ci=7's bounding box!
    const casBodies: [number, number, number][] = [
      [p7x, p7y + halfH2 + 26, 22], // bar-only under ci=7!
      [initX + fanStepX * 2, initY + halfH2 + 15, 14], // 1px vertical graze on ci=5 (bodyArea ~ 58 < 175)
      [initX + fanStepX * 1.5, initY - fanStepY - halfH2 - 14, 16], // covers ci=4 without touching ci=5 or ci=7
    ];
    const casFlat: number[] = [];
    const casIds: (string | null)[] = ['cas-bar-only', null, null];
    for (let i = 0; i < casBodies.length; i += 1) {
      const [bx, by, br] = casBodies[i]!;
      casFlat.push(bx, by, br);
    }
    cascadePool.setNonBossBodyAvoidance(casFlat, casBodies.length, casIds);
    cascadePool.spawn({
      targetId: 'cas-1',
      x: 220,
      y: 360,
      damage: 1235,
      isCrit: false,
      armorMitigated: false,
    });
    const second = cascadePool.getActiveView().find((it) => it.damage === 1235)!;
    expect(second).toBeDefined();
    expect(countDamageNumberOverlaps(cascadePool.getActiveView())).toBe(0);
    expect(softBodyOverlapAreaAt(p7x, p7y, second.boxWidth, second.boxHeight, casBodies)).toBe(0);
    expect(
      softBodyOverlapArea(second, casBodies),
      'useTargetCascade fallback must choose bodyArea === 0 (bar-only) over bodyArea > 0',
    ).toBe(0);
  });

  it('R131-4.3 prefers bodyArea === 0 (bar-only) over bodyArea > 0 in tryPickEntityDodgePocket (shoulders & blockedByFlippedBar)', () => {
    // 4.3A: Shoulders — target at (270, 94, r=14) pins shoulderY === minY === 90 (single shoulder row).
    // Preferred shoulder has bar-only overlap (bodyArea === 0, score > 200),
    // opposite shoulder grazes a null-id telegraph by 1px vertically (bodyArea ~ 62 < 200, barArea = 0),
    // and belowFeet is covered by a heavy body.
    const dodgeProbe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261318,
    );
    dodgeProbe.setBounds(TOP_CEILING_BOUNDS);
    dodgeProbe.spawn({
      targetId: 'top-target',
      x: 270,
      y: 94,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 94,
      entityRadius: 14,
    });
    const prefShoulder = { ...dodgeProbe.getActiveView()[0]! };
    const shHalfH = prefShoulder.boxHeight * 0.5;
    const oppShoulderX = 270 - (prefShoulder.x - 270);
    const dodgeBodies: [number, number, number][] = [
      [270, 94, 14], // own target (skipped)
      [prefShoulder.x, prefShoulder.y + shHalfH + 26, 22], // bar-only under prefShoulder!
      [oppShoulderX, prefShoulder.y + shHalfH + 15, 14], // 1px vertical graze (bodyArea ~ 62 < 200)
      [270, 94 + 14 + shHalfH + 10, 26], // covers belowFeet
    ];
    const dodgePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261318,
    );
    dodgePool.setBounds(TOP_CEILING_BOUNDS);
    const dodgeFlat: number[] = [];
    const dodgeIds: (string | null)[] = ['top-target', 'bar-only-pref', null, 'below-feet-block'];
    for (let i = 0; i < dodgeBodies.length; i += 1) {
      const [bx, by, br] = dodgeBodies[i]!;
      dodgeFlat.push(bx, by, br);
    }
    dodgePool.setNonBossBodyAvoidance(dodgeFlat, dodgeBodies.length, dodgeIds);
    dodgePool.spawn({
      targetId: 'top-target',
      x: 270,
      y: 94,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 94,
      entityRadius: 14,
    });
    const dodgeItem = dodgePool.getActiveView()[0]!;
    expect(
      softBodyOverlapArea(dodgeItem, dodgeBodies.slice(1)),
      'tryPickEntityDodgePocket shoulders fallback must choose bodyArea === 0 (bar-only) over bodyArea > 0',
    ).toBe(0);

    // 4.3B: blockedByFlippedBar (belowBarY flanks) — shoulders hit heavy bodies, belowFeet hits flipped bar,
    // preferred belowBarY flank has bar-only overlap (bodyArea === 0, score > 175),
    // opposite belowBarY flank has 1px null-id telegraph graze (bodyArea ~ 62 < 175).
    const flipProbe = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261321,
    );
    flipProbe.setBounds(TOP_CEILING_BOUNDS);
    flipProbe.setNonBossFlippedBarExclusions([196, 244, 118, 126], 1);
    flipProbe.setNonBossBodyAvoidance(
      [220, 102, 14, 286, 98, 22, 154, 98, 22],
      3,
      ['flip-own', 'sh-r', 'sh-l'],
    );
    flipProbe.spawn({
      targetId: 'flip-own',
      x: 220,
      y: 102,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 102,
      entityRadius: 14,
    });
    const flipPref = { ...flipProbe.getActiveView()[0]! };
    const flipHalfH = flipPref.boxHeight * 0.5;
    const flipOppX = 220 - (flipPref.x - 220);

    const flipPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261321,
    );
    flipPool.setBounds(TOP_CEILING_BOUNDS);
    flipPool.setNonBossFlippedBarExclusions([196, 244, 118, 126], 1);
    const flipBodies: [number, number, number][] = [
      [220, 102, 14], // own target (skipped)
      [286, 98, 22], // heavy shoulder blocker right
      [154, 98, 22], // heavy shoulder blocker left
      [flipPref.x, flipPref.y + flipHalfH + 26, 22], // bar-only under preferred belowBarY flank!
      [flipOppX, flipPref.y + flipHalfH + 15, 14], // 1px vertical graze on opposite belowBarY flank (score ~ 62)
    ];
    const flipFlat: number[] = [];
    const flipIds: (string | null)[] = ['flip-own', null, null, 'flip-bar-only', null];
    for (let i = 0; i < flipBodies.length; i += 1) {
      const [bx, by, br] = flipBodies[i]!;
      flipFlat.push(bx, by, br);
    }
    flipPool.setNonBossBodyAvoidance(flipFlat, flipBodies.length, flipIds);
    flipPool.spawn({
      targetId: 'flip-own',
      x: 220,
      y: 102,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 102,
      entityRadius: 14,
    });
    const flipItem = flipPool.getActiveView()[0]!;
    expect(
      softBodyOverlapArea(flipItem, flipBodies.slice(1)),
      'tryPickEntityDodgePocket blockedByFlippedBar fallback must choose bodyArea === 0 (bar-only) over bodyArea > 0',
    ).toBe(0);
  });

  it('R131-4.4 prefers bodyArea === 0 (bar-only) over bodyArea > 0 in Ring Search fallback', () => {
    const ringPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261319,
    );
    ringPool.setBounds(ROAD_BOUNDS);
    // Block initial (270, 260) with an active untargeted popup so spawn enters Ring Search
    ringPool.spawn({
      x: 270,
      y: 260,
      damage: 1234,
      isCrit: false,
      armorMitigated: false,
    });
    const ringBlock = { ...ringPool.getActiveView()[0]! };
    const rHalfW = ringBlock.boxWidth * 0.5;
    const rHalfH = ringBlock.boxHeight * 0.5;
    const rStepX = Math.max(
      1,
      Math.min(
        Math.max(38, Math.ceil(ringBlock.boxWidth * 0.72 + 6)),
        Math.max(24, Math.floor((ROAD_BOUNDS.right - ROAD_BOUNDS.left - (rHalfW + 4) * 2) * 0.25)),
      ),
    );
    const rStepY = Math.max(
      1,
      Math.min(
        Math.max(28, Math.ceil(ringBlock.boxHeight * 0.76 + 4)),
        Math.max(20, Math.floor((ROAD_BOUNDS.bottom - ROAD_BOUNDS.top - (rHalfH + 4) * 2) * 0.25)),
      ),
    );
    // Ring 2 candidate (270, 260 - 2*rStepY = 190): clear of ringBlock, bar-only overlap (bodyArea === 0, score > 200).
    // Ring 2 candidate (270 + 2*rStepX = 416, 260): clear of ringBlock, 1px null-id telegraph graze (bodyArea ~ 62 < 200).
    // Every other Ring 2 candidate is heavily covered by bodies placed strictly outside (270, 190)'s box!
    const barOnlyRingY = 260 - rStepY * 2;
    const ringBodies: [number, number, number][] = [
      [270, barOnlyRingY + rHalfH + 26, 22], // bar-only under (270, 190) -> bodyArea === 0, barArea > 800
      [270 + rStepX * 2, 260 + rHalfH + 15, 14], // 1px vertical graze on (416, 260) -> bodyArea ~ 62 < 200
      [270 + rStepX + 20, barOnlyRingY, 16], // covers (343, 190), strictly right of (270, 190)
      [270 - rStepX - 20, barOnlyRingY, 16], // covers (197, 190), strictly left of (270, 190)
      [270, 260 + rStepY * 2, 40], // covers (270, 330)
      [270 + rStepX + 20, 260 + rStepY * 2, 40], // covers (343, 330)
      [270 - rStepX - 20, 260 + rStepY * 2, 40], // covers (197, 330)
      [270 - rStepX * 2, 260, 60], // covers left Ring 2 column (124, 190..330)
      [270 + rStepX * 2, barOnlyRingY + 10, 24], // covers (416, 190) & (416, 225)
      [270 + rStepX * 2, 260 + rStepY * 2 + 12, 34], // covers (416, 295) & (416, 330)
    ];
    const ringFlat: number[] = [];
    const ringIds: (string | null)[] = [
      'ring-bar-only',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
    ];
    for (let i = 0; i < ringBodies.length; i += 1) {
      const [bx, by, br] = ringBodies[i]!;
      ringFlat.push(bx, by, br);
    }
    ringPool.setNonBossBodyAvoidance(ringFlat, ringBodies.length, ringIds);
    ringPool.spawn({
      x: 270,
      y: 260,
      damage: 1235,
      isCrit: false,
      armorMitigated: false,
    });
    const ringItem = ringPool.getActiveView().find((it) => it.damage === 1235)!;
    expect(ringItem).toBeDefined();
    expect(countDamageNumberOverlaps(ringPool.getActiveView())).toBe(0);
    expect(
      softBodyOverlapAreaAt(270, barOnlyRingY, ringItem.boxWidth, ringItem.boxHeight, ringBodies),
    ).toBe(0);
    expect(
      softBodyOverlapArea(ringItem, ringBodies),
      'Ring Search fallback must pick bodyArea === 0 (bar-only) over bodyArea > 0',
    ).toBe(0);
  });
});
