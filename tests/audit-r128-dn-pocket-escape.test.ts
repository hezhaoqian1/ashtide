import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';
import { ROAD_LEFT, ROAD_RIGHT } from '../src/sim/index.ts';

// Bounds whose normal-popup flightRect.minY equals 90 (top=66 + SAFE_MARGIN_Y=24)
const CEILING_90_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const HULL_RIM_PAD_PX = 2;

function softBodyOverlapArea(
  item: DamageNumberItem,
  bodies: readonly [number, number, number][],
): number {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  let area = 0;
  for (let i = 0; i < bodies.length; i += 1) {
    const [bx, by, rawR] = bodies[i]!;
    const br = rawR + HULL_RIM_PAD_PX;
    const reqX = halfW + br;
    const reqY = halfH + br;
    const absDx = Math.abs(item.x - bx);
    const absDy = Math.abs(item.y - by);
    if (absDx < reqX && absDy < reqY) {
      area += (reqX - absDx) * (reqY - absDy);
    }
  }
  return area;
}

function overlapsSoftBody(
  item: DamageNumberItem,
  bx: number,
  by: number,
  rawR: number,
): boolean {
  const br = rawR + HULL_RIM_PAD_PX;
  return (
    Math.abs(item.x - bx) < item.boxWidth * 0.5 + br - 1e-4 &&
    Math.abs(item.y - by) < item.boxHeight * 0.5 + br - 1e-4
  );
}

function assertInsideBounds(item: DamageNumberItem, bounds: RenderRoadBounds): void {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(item.x - halfW).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(item.x + halfW).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(item.y - halfH).toBeGreaterThanOrEqual(bounds.top - 1e-4);
  expect(item.y + halfH).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

describe('[R128 · Pocket Escape] DamageNumberPool in-flight soft-avoid probe coverage', () => {
  it('1.1 escapes a 3-way top-ceiling pocket rightward when primaryHorizontal=true and primaryDy<0 (t2_hit id=36 repro)', () => {
    // Subcase A: Upper flipped bar blocks upward move while left & bottom siblings pin -X and +Y,
    // and two overlapping draggers create primaryDx > 0 AND primaryDy < 0 (primaryHorizontal === true).
    // Old 4-probe loop tried primary (up-right -> blocked), (0, -step) (up -> blocked),
    // (-side, 0) (left -> blocked), (0, +step) (down -> blocked), NEVER trying pure (+side, 0)!
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261281,
    );
    pool.setBounds(CEILING_90_BOUNDS);

    // Spawn target popup P in open center first to measure exact box geometry
    pool.spawn({
      targetId: 'target-36',
      x: 240,
      y: 120,
      damage: 36,
      isCrit: false,
      armorMitigated: false,
    });
    const pInit = pool.getActiveView()[0]!;
    const reqX = Math.max(36, pInit.boxWidth + 6);
    const reqY = Math.max(26, pInit.boxHeight + 4);
    const halfW = pInit.boxWidth * 0.5;
    const halfH = pInit.boxHeight * 0.5;

    // Place left sibling L flush on left (blocking -X) and bottom sibling B flush below (blocking +Y)
    pool.spawn({
      targetId: 'sib-left',
      x: pInit.x - reqX - 0.5,
      y: pInit.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'sib-bottom',
      x: pInit.x,
      y: pInit.y + reqY + 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    // Place non-Boss flipped bar right above P (blocking any candY < pInit.y - 0.4)
    pool.setNonBossFlippedBarExclusions(
      [pInit.x - 40, pInit.x + 40, pInit.y - halfH - 20, pInit.y - halfH - 0.4],
      1,
    );

    const beforeView = pool.getActiveView();
    expect(countDamageNumberOverlaps(beforeView)).toBe(0);
    const pBefore = { ...beforeView.find((it) => it.damage === 36)! };

    // Two overlapping bodies:
    // - Body 1 below-left (dy < 0, penY < penX * 0.85) -> pushY < 0
    // - Body 2 on left (dy = 0) -> pushX > 0
    // Combined primary vector has primaryDx > 0 AND primaryDy < 0!
    const b1: [number, number, number] = [pBefore.x - 6, pBefore.y + halfH + 10, 14];
    const b2: [number, number, number] = [pBefore.x - halfW - 10, pBefore.y, 14];
    pool.setNonBossBodyAvoidance([b1[0], b1[1], b1[2], b2[0], b2[1], b2[2]], 2, [
      'dragger-below',
      'dragger-left',
    ]);
    const initialArea = softBodyOverlapArea(pBefore, [b1, b2]);
    expect(initialArea).toBeGreaterThan(100);

    let prev = pBefore;
    let prevArea = initialArea;
    for (let f = 1; f <= 16; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `frame ${f} must keep 0 popup overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 36)!;
      expect(cur).toBeDefined();
      assertInsideBounds(cur, CEILING_90_BOUNDS);
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `frame ${f} step stays smooth`).toBeLessThanOrEqual(3.5);
      // Never enters the upper flipped bar
      expect(cur.y - halfH).toBeGreaterThanOrEqual(pBefore.y - halfH - 0.4 - 1e-4);
      const curArea = softBodyOverlapArea(cur, [b1, b2]);
      expect(curArea, `frame ${f} overlap area monotonically non-increasing`).toBeLessThanOrEqual(
        prevArea + 1e-4,
      );
      prev = { ...cur };
      prevArea = curArea;
    }

    expect(prev.x - pBefore.x, 'popup must escape rightward into open asphalt').toBeGreaterThan(30);
    expect(prevArea, 'popup must clear both overlapping draggers').toBe(0);
  });

  it('1.2 escapes top-ceiling y=90 3-way pocket at full lateral speed without stalling on ceiling-clamped primary or rising bottom sibling', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 28, lifetimeMs: 900 } },
      20261282,
    );
    // Start with extra top headroom so P spawns directly at y=90, then lock flightRect.minY = 90
    pool.setBounds({
      left: ROAD_LEFT,
      right: ROAD_RIGHT,
      top: 38,
      bottom: 820,
      orientation: 'vertical',
    });

    // Spawn bottom sibling B FIRST (slotIdx=0) so B rises BEFORE target popup P (slotIdx=1) inside update()!
    // Spawn target popup P pinned at top ceiling y=90 (top=66 + SAFE_MARGIN_Y=24).
    pool.spawn({
      targetId: 'sib-bottom-rising',
      x: 240,
      y: 127,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'target-ceiling-36',
      x: 240,
      y: 90,
      damage: 36,
      isCrit: false,
      armorMitigated: false,
    });
    const probeView = pool.getActiveView();
    const pProbe = probeView.find((it) => it.damage === 36)!;
    const reqX = Math.max(36, pProbe.boxWidth + 6);
    const halfW = pProbe.boxWidth * 0.5;
    const halfH = pProbe.boxHeight * 0.5;

    // Left sibling L pins -X at the ceiling
    pool.spawn({
      targetId: 'sib-left-ceiling',
      x: pProbe.x - reqX - 0.25,
      y: 90,
      damage: 15,
      isCrit: false,
      armorMitigated: false,
    });
    pool.setBounds(CEILING_90_BOUNDS);

    // Advance 2 frames so P is firmly pinned at flightRect.minY = 90 and B presses up from below
    pool.update(16.67);
    pool.update(16.67);
    const startView = pool.getActiveView();
    expect(countDamageNumberOverlaps(startView)).toBe(0);
    const pStart = { ...startView.find((it) => it.damage === 36)! };
    expect(pStart.y).toBeCloseTo(90, 2);

    // Entering dragger below-left gives large -pushY (~10), slight left dragger gives tiny +pushX (~0.8)
    // so primary vector is mostly upward (ceiling-clamped to ~0.2px X if attempt 0 breaks prematurely!).
    const dBelow: [number, number, number] = [pStart.x - 6, pStart.y + halfH + 6, 14];
    const dLeft: [number, number, number] = [pStart.x - halfW - 15.2, pStart.y, 14];
    pool.setNonBossBodyAvoidance([dBelow[0], dBelow[1], dBelow[2], dLeft[0], dLeft[1], dLeft[2]], 2, [
      'dragger-enter-1',
      'dragger-enter-2',
    ]);
    expect(overlapsSoftBody(pStart, dBelow[0], dBelow[1], dBelow[2])).toBe(true);

    let prev = pStart;
    for (let f = 1; f <= 15; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `frame ${f} has 0 popup overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 36)!;
      expect(cur).toBeDefined();
      assertInsideBounds(cur, CEILING_90_BOUNDS);
      expect(cur.y).toBeGreaterThanOrEqual(90 - 1e-4);
      prev = { ...cur };
    }

    // Must escape at full lateral speed (> 32px in 15 frames) and clear both draggers completely
    expect(prev.x - pStart.x, 'ceiling-pinned popup escapes rightward at full speed').toBeGreaterThan(32);
    expect(overlapsSoftBody(prev, dBelow[0], dBelow[1], dBelow[2])).toBe(false);
    expect(overlapsSoftBody(prev, dLeft[0], dLeft[1], dLeft[2])).toBe(false);
  });

  it('2. escapes diagonally around corner sibling blockers when all 4 cardinal directions are blocked', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261283,
    );
    pool.setBounds(CEILING_90_BOUNDS);

    pool.spawn({
      targetId: 'center-diag',
      x: 260,
      y: 260,
      damage: 44,
      isCrit: false,
      armorMitigated: false,
    });
    const p0 = { ...pool.getActiveView()[0]! };
    const reqX = Math.max(36, p0.boxWidth + 6);
    const reqY = Math.max(26, p0.boxHeight + 4);

    // Block all 4 cardinal moves while leaving the bottom-right (+X, +Y) diagonal open:
    // - Left sibling at (p0.x - reqX - 0.5, p0.y): blocks -X
    // - Upper-right sibling at (p0.x + reqX + 0.5, p0.y - reqY + 1.2):
    //     at curY: |dy| = reqY - 1.2 < reqY, so pure +X hits it!
    //     at curY + diagStep (~+2.1): |dy| = reqY + 0.9 >= reqY -> DIAGONAL (+diag, +diag) CLEARS IT!
    // - Upper sibling at (p0.x, p0.y - reqY - 0.5): blocks -Y
    // - Lower-left sibling at (p0.x - reqX + 1.2, p0.y + reqY + 0.5):
    //     at curX: |dx| = reqX - 1.2 < reqX, so pure +Y hits it!
    //     at curX + diagStep (~+2.1): |dx| = reqX + 0.9 >= reqX -> DIAGONAL (+diag, +diag) CLEARS IT!
    pool.spawn({
      targetId: 'block-left',
      x: p0.x - reqX - 0.5,
      y: p0.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'block-up',
      x: p0.x,
      y: p0.y - reqY - 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'block-right-corner',
      x: p0.x + reqX + 0.5,
      y: p0.y - reqY + 1.2,
      damage: 13,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'block-down-corner',
      x: p0.x - reqX + 1.2,
      y: p0.y + reqY + 0.5,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });

    const startView = pool.getActiveView();
    expect(countDamageNumberOverlaps(startView)).toBe(0);
    const pStart = { ...startView.find((it) => it.damage === 44)! };
    expect(pStart.x).toBeCloseTo(p0.x, 2);
    expect(pStart.y).toBeCloseTo(p0.y, 2);

    // Overlapping neighbor on top-left so (+X, +Y) reduces overlap area
    const threat: [number, number, number] = [pStart.x - 14, pStart.y - 12, 14];
    pool.setNonBossBodyAvoidance([threat[0], threat[1], threat[2]], 1, ['corner-threat']);
    expect(overlapsSoftBody(pStart, threat[0], threat[1], threat[2])).toBe(true);

    let prev = pStart;
    for (let f = 1; f <= 16; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `frame ${f} zero popup overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 44)!;
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx).toBeLessThanOrEqual(3.5);
      prev = { ...cur };
    }

    expect(prev.x - pStart.x, 'popup escaped diagonally in +X').toBeGreaterThan(10);
    expect(prev.y - pStart.y, 'popup broke out of corner pocket diagonally in +Y').toBeGreaterThan(1.5);
    expect(overlapsSoftBody(prev, threat[0], threat[1], threat[2])).toBe(false);

    // Subcase 2B: Top-right diagonal escape (+diag, -diag) when all 4 cardinal moves are blocked
    const poolUp = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261289,
    );
    poolUp.setBounds(CEILING_90_BOUNDS);
    poolUp.spawn({
      targetId: 'center-diag-up',
      x: 260,
      y: 260,
      damage: 45,
      isCrit: false,
      armorMitigated: false,
    });
    const u0 = { ...poolUp.getActiveView()[0]! };
    const uReqX = Math.max(36, u0.boxWidth + 6);
    const uReqY = Math.max(26, u0.boxHeight + 4);
    poolUp.spawn({
      targetId: 'up-block-left',
      x: u0.x - uReqX - 0.5,
      y: u0.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    poolUp.spawn({
      targetId: 'up-block-down',
      x: u0.x,
      y: u0.y + uReqY + 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    // Lower-right corner sibling blocks pure +X; moving (+diag, -diag) clears it vertically
    poolUp.spawn({
      targetId: 'up-block-right-corner',
      x: u0.x + uReqX + 0.5,
      y: u0.y + uReqY - 1.2,
      damage: 13,
      isCrit: false,
      armorMitigated: false,
    });
    // Upper-left corner sibling blocks pure -Y; moving (+diag, -diag) clears it horizontally
    poolUp.spawn({
      targetId: 'up-block-up-corner',
      x: u0.x - uReqX + 1.2,
      y: u0.y - uReqY - 0.5,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });
    const uStartView = poolUp.getActiveView();
    expect(countDamageNumberOverlaps(uStartView)).toBe(0);
    const uStart = { ...uStartView.find((it) => it.damage === 45)! };
    const threatBelowLeft: [number, number, number] = [uStart.x - 14, uStart.y + 12, 14];
    poolUp.setNonBossBodyAvoidance(
      [threatBelowLeft[0], threatBelowLeft[1], threatBelowLeft[2]],
      1,
      ['corner-threat-below'],
    );
    let uPrev = uStart;
    for (let f = 1; f <= 16; f += 1) {
      poolUp.update(16.67);
      const view = poolUp.getActiveView();
      expect(countDamageNumberOverlaps(view), `up-diag frame ${f} zero overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 45)!;
      expect(Math.hypot(cur.x - uPrev.x, cur.y - uPrev.y)).toBeLessThanOrEqual(3.5);
      uPrev = { ...cur };
    }
    expect(uPrev.x - uStart.x, 'popup broke out of corner pocket diagonally in +X').toBeGreaterThan(1.5);
    expect(uStart.y - uPrev.y, 'popup escaped diagonally/upward in -Y').toBeGreaterThan(10);
    expect(overlapsSoftBody(uPrev, threatBelowLeft[0], threatBelowLeft[1], threatBelowLeft[2])).toBe(
      false,
    );
  });

  it('3. uses half-step fallback to slide smoothly into a tight sibling gap narrower than maxStepPx', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261284,
    );
    pool.setBounds(CEILING_90_BOUNDS);

    pool.spawn({
      targetId: 'tight-target',
      x: 260,
      y: 260,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const p0 = { ...pool.getActiveView()[0]! };
    const reqX = Math.max(36, p0.boxWidth + 6);
    const reqY = Math.max(26, p0.boxHeight + 4);
    const halfW = p0.boxWidth * 0.5;

    // Surround P on top, bottom, left tightly, and place right sibling R leaving ONLY a 1.7px gap
    // (smaller than full maxStepPx and smaller than primaryStep = penX + 0.5 = 2.0px!).
    pool.spawn({
      targetId: 'tight-left',
      x: p0.x - reqX - 0.1,
      y: p0.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'tight-up',
      x: p0.x,
      y: p0.y - reqY - 0.1,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'tight-down',
      x: p0.x,
      y: p0.y + reqY + 0.1,
      damage: 13,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'tight-right',
      x: p0.x + reqX + 1.7,
      y: p0.y,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });

    const startView = pool.getActiveView();
    expect(countDamageNumberOverlaps(startView)).toBe(0);
    const pStart = { ...startView.find((it) => it.damage === 55)! };

    // Neighbor grazes P's left edge by penX = 1.5px -> primaryStep = 2.0px > 1.7px gap,
    // full step = 3.0px > 1.7px gap -> ALL full steps clip tight-right!
    // Half-step (+1.5px or +1.0px) fits cleanly inside the 1.7px gap and clears the overlap!
    const rawR = 14;
    const bx = pStart.x - (halfW + rawR + HULL_RIM_PAD_PX - 1.5);
    const by = pStart.y;
    pool.setNonBossBodyAvoidance([bx, by, rawR], 1, ['graze-left']);
    expect(overlapsSoftBody(pStart, bx, by, rawR)).toBe(true);

    pool.update(16.67);
    pool.update(16.67);
    const afterView = pool.getActiveView();
    expect(countDamageNumberOverlaps(afterView)).toBe(0);
    const pAfter = afterView.find((it) => it.damage === 55)!;
    const rightAfter = afterView.find((it) => it.damage === 14)!;

    expect(pAfter.x - pStart.x, 'half-step slides smoothly into 1.7px gap').toBeGreaterThanOrEqual(1.45);
    expect(rightAfter.x - pAfter.x, 'stays clear of right sibling').toBeGreaterThanOrEqual(reqX - 1e-4);
    expect(overlapsSoftBody(pAfter, bx, by, rawR), 'grazing overlap fully cleared via half-step').toBe(false);
  });

  it('4. clears road-wall spitter telegraph and fast cinder-dart neighbor collisions smoothly (spitter_telegraph id=102 repro)', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261285,
    );
    pool.setBounds(CEILING_90_BOUNDS);

    // Popup pinned against the left road wall (flightRect.minX)
    pool.spawn({
      targetId: 'wall-102',
      x: 80,
      y: 240,
      damage: 102,
      isCrit: false,
      armorMitigated: false,
    });
    const p0 = { ...pool.getActiveView()[0]! };
    const wallMinX = ROAD_LEFT + Math.max(36, p0.boxWidth * 0.5 + 4);
    expect(p0.x).toBeCloseTo(wallMinX, 2);

    // Place siblings directly above and below wall-102 so vertical moves along the left wall are blocked,
    // forcing pure lateral escape off the left road wall clear of telegraph + fast cinder-dart!
    const reqY = Math.max(26, p0.boxHeight + 4);
    pool.spawn({
      targetId: 'wall-sib-above',
      x: p0.x,
      y: p0.y - reqY - 0.4,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'wall-sib-below',
      x: p0.x,
      y: p0.y + reqY + 0.4,
      damage: 18,
      isCrit: false,
      armorMitigated: false,
    });
    const pStart = { ...pool.getActiveView().find((it) => it.damage === 102)! };

    // Spitter telegraph danger circle (targetId=null, r=26) overlapping from left wall flank (pushX > 0),
    // plus a fast cinder-dart marching downward at ~3.8px/frame from slightly below-left (pushY < 0)!
    const teleX = pStart.x - 4;
    const teleY = pStart.y - 6;
    const teleR = 26;
    const dartX = pStart.x - 6;
    let dartY = pStart.y + 14;
    const dartR = 12;

    let prev = pStart;
    let clearedTelegraphFrame = -1;
    for (let f = 1; f <= 26; f += 1) {
      dartY += 3.8;
      pool.setNonBossBodyAvoidance([teleX, teleY, teleR, dartX, dartY, dartR], 2, [null, 'cinder-dart-1']);
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const cur = view.find((it) => it.damage === 102)!;
      assertInsideBounds(cur, CEILING_90_BOUNDS);
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `frame ${f} smooth wall escape step`).toBeLessThanOrEqual(3.5);
      if (f === 4) {
        expect(
          cur.x - pStart.x,
          'wall popup must escape immediately during frames 1..4 while telegraph + fast dart both overlap',
        ).toBeGreaterThan(10);
      }
      if (clearedTelegraphFrame < 0 && !overlapsSoftBody(cur, teleX, teleY, teleR)) {
        clearedTelegraphFrame = f;
      }
      prev = { ...cur };
    }

    expect(clearedTelegraphFrame, 'wall-pinned popup escapes spitter telegraph smoothly').toBeGreaterThan(0);
    expect(prev.x - pStart.x, 'escaped cleanly rightward off the left wall').toBeGreaterThan(55);
    expect(overlapsSoftBody(prev, teleX, teleY, teleR)).toBe(false);
    expect(overlapsSoftBody(prev, dartX, dartY, dartR)).toBe(false);
  });

  it('5. preserves Boss silhouette, Boss corridor, own body, flipped-bar, targetId/sentinel, Lyapunov & coarse-dt cap invariants', () => {
    // 5A: Completely boxed in by Boss silhouette (right), Boss corridor (top), flipped bar (bottom),
    // and left sibling + own body (left) -> soft-avoid MUST add 0.00px perturbation and NEVER violate any exclusion!
    const boxCtrl = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261286,
    );
    const boxPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261286,
    );
    let bossLeftEdge = 0;
    let corridorMaxY = 0;
    let flippedBarMinY = 0;
    for (const p of [boxCtrl, boxPool] as const) {
      p.setBounds(CEILING_90_BOUNDS);
      p.spawn({
        targetId: 'boxed-target',
        x: 200,
        y: 270,
        damage: 28,
        isCrit: false,
        armorMitigated: false,
      });
      const pInit = { ...p.getActiveView()[0]! };
      const halfW = pInit.boxWidth * 0.5;
      const halfH = pInit.boxHeight * 0.5;
      const reqX = Math.max(36, pInit.boxWidth + 6);
      // Boss silhouette right edge flush at +0.2px to the right of P (explicit halfWidth: 60)
      bossLeftEdge = pInit.x + halfW + 0.2;
      p.setBossSilhouetteExclusion(bossLeftEdge + 60, pInit.y, 60, {
        halfWidth: 60,
        topExtent: 60,
        bottomExtent: 60,
      });
      // Boss corridor flush at -0.2px above P
      corridorMaxY = pInit.y - halfH - 0.2;
      p.setCorridorExclusion(pInit.x - 40, pInit.x + 40, corridorMaxY);
      // Non-Boss flipped bar flush at +0.2px below P
      flippedBarMinY = pInit.y + halfH + 0.2;
      p.setNonBossFlippedBarExclusions(
        [pInit.x - 40, pInit.x + 40, flippedBarMinY, flippedBarMinY + 14],
        1,
      );
      // Left sibling flush at -0.1px on the left of P
      p.spawn({
        targetId: 'boxed-left-sib',
        x: pInit.x - reqX - 0.1,
        y: pInit.y,
        damage: 19,
        isCrit: false,
        armorMitigated: false,
      });
      p.getActiveView();
    }
    const pBoxBefore = { ...boxPool.getActiveView().find((it) => it.damage === 28)! };
    boxPool.setNonBossBodyAvoidance([pBoxBefore.x - 2, pBoxBefore.y, 18], 1, ['boxed-neighbor']);
    for (let f = 0; f < 6; f += 1) {
      boxCtrl.update(16.67);
      boxPool.update(16.67);
    }
    const pCtrlAfter = boxCtrl.getActiveView().find((it) => it.damage === 28)!;
    const pBoxAfter = boxPool.getActiveView().find((it) => it.damage === 28)!;
    expect(pBoxAfter.x).toBeCloseTo(pCtrlAfter.x, 4);
    expect(pBoxAfter.y).toBeCloseTo(pCtrlAfter.y, 4);
    expect(pBoxAfter.x + pBoxAfter.boxWidth * 0.5).toBeLessThanOrEqual(bossLeftEdge + 1e-4);
    expect(pBoxAfter.y - pBoxAfter.boxHeight * 0.5).toBeGreaterThanOrEqual(corridorMaxY - 1e-4);
    expect(pBoxAfter.y + pBoxAfter.boxHeight * 0.5).toBeLessThanOrEqual(flippedBarMinY + 1e-4);
    expect(countDamageNumberOverlaps(boxPool.getActiveView())).toBe(0);

    // 5B: Coarse-dt lag spike (dt=250ms) stays strictly bounded by MAX_STEP_PER_CALL_PX (<= 6.0px vs control)
    const lagCtrl = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261287,
    );
    const lagPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261287,
    );
    for (const p of [lagCtrl, lagPool] as const) {
      p.setBounds(CEILING_90_BOUNDS);
      p.spawn({
        targetId: 'lag-target',
        x: 260,
        y: 300,
        damage: 33,
        isCrit: false,
        armorMitigated: false,
      });
      p.getActiveView();
    }
    const pLagBefore = { ...lagPool.getActiveView()[0]! };
    lagPool.setNonBossBodyAvoidance([pLagBefore.x - 6, pLagBefore.y, 18], 1, ['-1']);
    lagCtrl.update(250);
    lagPool.update(250);
    const pLagCtrlAfter = lagCtrl.getActiveView()[0]!;
    const pLagAfter = lagPool.getActiveView()[0]!;
    const lagNudgePx = Math.hypot(pLagAfter.x - pLagCtrlAfter.x, pLagAfter.y - pLagCtrlAfter.y);
    expect(lagNudgePx, 'sentinel "-1" moves popup under coarse dt').toBeGreaterThan(2);
    expect(lagNudgePx, 'coarse-dt nudge displacement strictly capped at <= 6.0px').toBeLessThanOrEqual(6.01);

    // 5C: Own targetId is NEVER nudged even in a tight pocket
    const ownCtrl = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261288,
    );
    const ownTest = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261288,
    );
    for (const p of [ownCtrl, ownTest] as const) {
      p.setBounds(CEILING_90_BOUNDS);
      p.spawn({
        targetId: 'self-77',
        x: 260,
        y: 90,
        damage: 27,
        isCrit: false,
        armorMitigated: false,
      });
      p.getActiveView();
    }
    ownTest.setNonBossBodyAvoidance([254, 90, 20], 1, ['self-77']);
    for (let f = 0; f < 10; f += 1) {
      ownCtrl.update(16.67);
      ownTest.update(16.67);
    }
    expect(ownTest.getActiveView()[0]!.x).toBeCloseTo(ownCtrl.getActiveView()[0]!.x, 6);
    expect(ownTest.getActiveView()[0]!.y).toBeCloseTo(ownCtrl.getActiveView()[0]!.y, 6);
  });
});
