import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_74_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 74,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_118_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 118,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_140_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 140,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const BOSS_SILHOUETTE_BOTTOM_RATIO = 0.85;
const ENTITY_CORE_RATIO = 0.72;
const NON_BOSS_HULL_RIM_PAD_PX = 2;
const NON_BOSS_MIN_BAR_HALF_W_PX = 22;

function computeProtectedNonBossHalfX(
  entityRadius: number,
  topClearPx: number,
  botClearPx: number,
  barHalfWidthPx = 0,
): number {
  const hullR = entityRadius + NON_BOSS_HULL_RIM_PAD_PX;
  if (topClearPx <= 0 && botClearPx <= 0 && barHalfWidthPx <= 0) {
    return hullR;
  }
  const barHalfW = Math.ceil(entityRadius * 1.125 + 1.5);
  let protectedHalfX = Math.max(barHalfW, NON_BOSS_MIN_BAR_HALF_W_PX);
  if (barHalfWidthPx > protectedHalfX) {
    protectedHalfX = barHalfWidthPx;
  }
  return Math.max(hullR, protectedHalfX);
}

function overlapsNonBossBodyAndBars(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
  topClearPx: number,
  botClearPx: number,
  barHalfWidthPx = 0,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const protectedHalfX = computeProtectedNonBossHalfX(
    entityRadius,
    topClearPx,
    botClearPx,
    barHalfWidthPx,
  );
  const topPad = Math.max(NON_BOSS_HULL_RIM_PAD_PX, topClearPx);
  const botPad = Math.max(NON_BOSS_HULL_RIM_PAD_PX, botClearPx);
  return (
    Math.abs(item.x - entityX) < halfW + protectedHalfX - 1e-4 &&
    item.y + halfH > entityY - entityRadius - topPad + 1e-4 &&
    item.y - halfH < entityY + entityRadius + botPad - 1e-4
  );
}

function overlapsBossCrown(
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
    item.y - halfH < bossY + bossRadius * ENTITY_CORE_RATIO - 1e-4
  );
}

function overlapsBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
  halfWidth = bossRadius * BOSS_CROWN_WIDTH_RATIO,
  topExtent = bossRadius,
  bottomExtent = bossRadius * BOSS_SILHOUETTE_BOTTOM_RATIO,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + halfWidth - 1e-4 &&
    item.y + halfH > bossY - topExtent + 1e-4 &&
    item.y - halfH < bossY + bottomExtent - 1e-4
  );
}

function overlapsCorridor(
  item: DamageNumberItem,
  minX: number,
  maxX: number,
  maxY: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.y - halfH < maxY - 1e-4 &&
    item.x + halfW > minX + 1e-4 &&
    item.x - halfW < maxX - 1e-4
  );
}

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
  expect(Number.isFinite(item.x), `${label}: x must be finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y must be finite`).toBe(true);
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(
    item.x - halfW,
    `${label}: left edge (${(item.x - halfW).toFixed(2)}) >= ${bounds.left}`,
  ).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(
    item.x + halfW,
    `${label}: right edge (${(item.x + halfW).toFixed(2)}) <= ${bounds.right}`,
  ).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(
    item.y - halfH,
    `${label}: top edge (${(item.y - halfH).toFixed(2)}) >= ${bounds.top}`,
  ).toBeGreaterThanOrEqual(bounds.top - 1e-4);
  expect(
    item.y + halfH,
    `${label}: bottom edge (${(item.y + halfH).toFixed(2)}) <= ${bounds.bottom}`,
  ).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

interface PoolSlotInternals {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  sepOffsetX: number;
  sepOffsetY: number;
}

describe('R63 DamageNumbers Single-Frame Jump Cap Audit ([R52-BUG-1] & [R63-D2])', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. [R52-BUG-1 · P1] T15 bossSilhouetteJustActivated with active ageMs > 0 non-Boss popup at (186.5, 143.5) enforces <= 136px single-frame cap (<= 145px) and glides cleanly clear across 2 frames with 0 overlaps', () => {
    // Part A: Exact T15 real-device geometry where ceiling + blocked flanks leave only belowY ~ 318.8
    // (~175.3px away). bypassDispCap=true teleported the visible popup ~175.3px in 1 frame!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266301,
        TOP_118_BOUNDS,
      );

      const targetPopup = pool.spawn({
        x: 186.5,
        y: 187.5,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
      });

      // Block both flanks around the incoming Boss (x ~ 186, y ~ 222) so the nearest completely
      // Boss-free pocket is below the Boss jaw at y ~ 318.8 (~175px away from y = 143.5).
      const blockerCoords: ReadonlyArray<readonly [number, number]> = [
        [98, 144],
        [98, 188],
        [98, 232],
        [98, 276],
        [272, 144],
        [272, 188],
        [272, 232],
        [272, 276],
        [330, 144],
        [330, 188],
        [330, 232],
        [330, 276],
      ];
      for (const [bx, by] of blockerCoords) {
        pool.spawn({
          x: bx,
          y: by + 44,
          damage: 38,
          isCrit: false,
          armorMitigated: false,
        });
      }

      pool.update(130);
      const internals = pool as unknown as { slots: PoolSlotInternals[] };
      const targetSlot = internals.slots.find((s) => s.active && s.id === targetPopup.id)!;
      targetSlot.x = 186.5;
      targetSlot.y = 143.5;
      targetSlot.startX = 186.5;
      targetSlot.startY = 143.5 + 38;
      targetSlot.sepOffsetX = 0;
      targetSlot.sepOffsetY = 0;

      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeTarget = beforeView.find((it) => it.id === targetPopup.id)!;
      expect(beforeTarget.ageMs, 'Precondition: popup is already visible (ageMs > 0)').toBeGreaterThan(0);
      const prevMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y }]));

      // Activate Boss silhouette for the first time (wasActive: false -> true -> bossSilhouetteJustActivated=true)
      // Hull top = 222 - 64 = 158 (overlaps 143.5 + 18 = 161.5), bottom = 222 + 78 = 300 -> belowY ~ 318.5!
      const bossX = 186;
      const bossY = 222;
      const bossR = 54;
      const bossExtents = { halfWidth: 58, topExtent: 64, bottomExtent: 78 } as const;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, bossExtents);

      // Frame 1 (activation frame): MUST stay <= 136px (never teleport ~175px in 1 frame!) with 0 overlaps
      const frame1View = pool.getActiveView();
      expect(countDamageNumberOverlaps(frame1View), 'R52-BUG-1 frame 1 overlaps').toBe(0);
      let frame1MaxJump = 0;
      let frame1Detail = '';
      for (const it of frame1View) {
        assertInsideBounds(it, TOP_118_BOUNDS, `R52-BUG-1 frame 1 id=${it.id}`);
        const prev = prevMap.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > frame1MaxJump) {
            frame1MaxJump = jump;
            frame1Detail = `id=${it.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
          }
        }
      }
      expect(
        frame1MaxJump,
        `R52-BUG-1 frame 1 activation jump must stay <= 136px (got ${frame1Detail})`,
      ).toBeLessThanOrEqual(136);

      // Frame 2: smooth glide completes escape out of Boss silhouette with <= 145px jump & 0 Boss overlap
      const frame1Map = new Map(frame1View.map((it) => [it.id, { x: it.x, y: it.y }]));
      pool.update(16.67);
      const frame2View = pool.getActiveView();
      expect(countDamageNumberOverlaps(frame2View), 'R52-BUG-1 frame 2 overlaps').toBe(0);
      let frame2MaxJump = 0;
      let frame2Detail = '';
      for (const it of frame2View) {
        assertInsideBounds(it, TOP_118_BOUNDS, `R52-BUG-1 frame 2 id=${it.id}`);
        const prev = frame1Map.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > frame2MaxJump) {
            frame2MaxJump = jump;
            frame2Detail = `id=${it.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
          }
        }
      }
      expect(
        frame2MaxJump,
        `R52-BUG-1 frame 2 completion jump must stay <= 145px (got ${frame2Detail})`,
      ).toBeLessThanOrEqual(145);

      const settledTarget = frame2View.find((it) => it.id === targetPopup.id)!;
      expect(settledTarget).toBeDefined();
      expect(
        overlapsBossSilhouette(
          settledTarget,
          bossX,
          bossY,
          bossR,
          bossExtents.halfWidth,
          bossExtents.topExtent,
          bossExtents.bottomExtent,
        ),
        `R52-BUG-1 frame 2: popup (${settledTarget.x.toFixed(1)},${settledTarget.y.toFixed(1)}) must finish clearing Boss silhouette across 2 frames`,
      ).toBe(false);
    }

    // Part B: When a lateral flank IS reachable within <= 136px on activation, escape immediately on frame 1
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266302,
        TOP_118_BOUNDS,
      );
      const popup = pool.spawn({
        x: 186.5,
        y: 187.5,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
      });
      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === popup.id)!;

      const bossX = 186;
      const bossY = 222;
      const bossR = 54;
      const bossExtents = { halfWidth: 58, topExtent: 64, bottomExtent: 78 } as const;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR, bossExtents);

      const afterView = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterView)).toBe(0);
      const after = afterView.find((it) => it.id === popup.id)!;
      assertInsideBounds(after, TOP_118_BOUNDS, 'R52-BUG-1 Part B lateral flank');
      const jump = Math.hypot(after.x - before.x, after.y - before.y);
      expect(jump, `R52-BUG-1 Part B jump (${jump.toFixed(2)}px) <= 136px`).toBeLessThanOrEqual(136);
      expect(
        overlapsBossSilhouette(
          after,
          bossX,
          bossY,
          bossR,
          bossExtents.halfWidth,
          bossExtents.topExtent,
          bossExtents.bottomExtent,
        ),
        'R52-BUG-1 Part B: reachable flank must achieve 0 Boss silhouette overlap on frame 1',
      ).toBe(false);
    }
  });

  it('2a. [R63-D2 · P1] setBounds({ top: 74 -> 140 }) moving an active slot 100..136px preserves frameSyncOrigin so same-frame syncTargetPositions() never stacks jumps > 145px', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20266303,
      TOP_74_BOUNDS,
    );
    const mobId = 'r63-d2-sync-mob';
    const entityY = 192;
    const entityR = 18;
    const popup = pool.spawn({
      x: 270,
      y: entityY,
      damage: 64,
      isCrit: false,
      armorMitigated: false,
      targetId: mobId,
      entityX: 270,
      entityY,
      entityRadius: entityR,
      entityTopClearancePx: 24,
      entityBottomClearancePx: 24,
      entityBarHalfWidthPx: 29,
    });

    pool.update(200);
    const beforeView = pool.getActiveView();
    const before = beforeView.find((it) => it.id === popup.id)!;
    expect(before.ageMs).toBeGreaterThan(0);

    // Step 1: setBounds({ top: 74 -> 140 }) shifts & dodges active slot onto right shoulder (~108px: >100, <=136)
    pool.setBounds(TOP_140_BOUNDS);
    const internals = pool as unknown as {
      slots: PoolSlotInternals[];
      hasFrameSyncOrigin: Uint8Array;
    };
    const slotIdx = internals.slots.findIndex((s) => s.active && s.id === popup.id);
    const midSlot = internals.slots[slotIdx]!;
    const setBoundsDisp = Math.hypot(midSlot.x - before.x, midSlot.y - before.y);
    expect(
      setBoundsDisp,
      `Precondition 2A: setBounds must move slot into the 100..136px band (got ${setBoundsDisp.toFixed(2)}px)`,
    ).toBeGreaterThan(100);
    expect(setBoundsDisp).toBeLessThanOrEqual(136.5);
    expect(
      internals.hasFrameSyncOrigin[slotIdx],
      'R63-D2 Part 2A: setBounds() moving 100..136px must preserve hasFrameSyncOrigin = 1',
    ).toBe(1);

    // Step 2: Same-frame syncTargetPositions() moves target onto the dodged shoulder -> without
    // frameSyncOrigin preserved across 100..136px, holdSlotOutsideOwnBody stacks another ~75px (>160px total)!
    const dodgeDir = midSlot.x >= before.x ? 1 : -1;
    const shiftedX = Math.round(midSlot.x + dodgeDir * 24);
    pool.syncTargetPositions((id) =>
      id === mobId
        ? {
            x: shiftedX,
            y: entityY,
            entityTopClearancePx: 24,
            entityBottomClearancePx: 24,
            entityBarHalfWidthPx: 29,
          }
        : null,
    );
    pool.update(16.67);

    const afterView = pool.getActiveView();
    expect(countDamageNumberOverlaps(afterView), 'R63-D2 Part 2A 0 overlaps').toBe(0);
    const after = afterView.find((it) => it.id === popup.id)!;
    assertInsideBounds(after, TOP_140_BOUNDS, 'R63-D2 Part 2A');
    const totalJump = Math.hypot(after.x - before.x, after.y - before.y);
    expect(
      totalJump,
      `R63-D2 Part 2A: compound setBounds + syncTargetPositions single-frame jump (${totalJump.toFixed(2)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
    expect(
      overlapsNonBossBodyAndBars(after, shiftedX, entityY, entityR, 24, 24, 29),
      `R63-D2 Part 2A: popup (${after.x.toFixed(1)},${after.y.toFixed(1)}) must clear entity body & bars`,
    ).toBe(false);
  });

  it('2b. [R63-D2 · P1] setBounds({ top: 74 -> 140 }) moving an active slot 100..136px preserves frameSyncOrigin so same-frame setCorridorExclusion() never stacks jumps > 145px', () => {
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266304,
        TOP_74_BOUNDS,
      );
      const mobId = 'r63-d2-mob';
      const entityY = 185;
      const entityR = 18;
      const popup = pool.spawn({
        x: 270,
        y: entityY,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: mobId,
        entityX: 270,
        entityY,
        entityRadius: entityR,
      });
      // Block shoulders after Pass 1 so Pass 2 dodges popup below feet (~121px from pre-setBounds Y)
      pool.spawn({
        x: 335,
        y: 260,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-blk-r',
        entityX: 335,
        entityY: 260,
        entityRadius: 18,
      });
      pool.spawn({
        x: 205,
        y: 260,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-blk-l',
        entityX: 205,
        entityY: 260,
        entityRadius: 18,
      });

      pool.update(200);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y }]));
      const beforeTarget = beforeView.find((it) => it.id === popup.id)!;

      // Same-frame setBounds({ top: 74 -> 140 }) + setCorridorExclusion(192, 348, 584)
      pool.setBounds(TOP_140_BOUNDS);
      const internals = pool as unknown as { slots: PoolSlotInternals[] };
      const midSlot = internals.slots.find((s) => s.active && s.id === popup.id)!;
      const setBoundsDisp = Math.hypot(midSlot.x - beforeTarget.x, midSlot.y - beforeTarget.y);
      expect(
        setBoundsDisp,
        `Precondition 2B: setBounds below-feet dodge must sit in 100..136px band (got ${setBoundsDisp.toFixed(2)}px)`,
      ).toBeGreaterThan(100);
      expect(setBoundsDisp).toBeLessThanOrEqual(136.5);

      pool.setCorridorExclusion(192, 348, 584);
      pool.update(16.67);

      const afterView = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterView), 'R63-D2 Part B 0 overlaps').toBe(0);
      let maxJump = 0;
      let worstDetail = '';
      for (const it of afterView) {
        assertInsideBounds(it, TOP_140_BOUNDS, `R63-D2 Part B id=${it.id}`);
        const prev = beforeMap.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > maxJump) {
            maxJump = jump;
            worstDetail = `id=${it.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
          }
        }
      }
      expect(
        maxJump,
        `R63-D2 Part B: compound setBounds + setCorridorExclusion single-frame jump must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);

      const afterTarget = afterView.find((it) => it.id === popup.id)!;
      expect(
        overlapsCorridor(afterTarget, 192, 348, 584),
        `R63-D2 Part B: popup (${afterTarget.x.toFixed(1)},${afterTarget.y.toFixed(1)}) must clear corridor`,
      ).toBe(false);
      expect(
        overlapsNonBossBodyAndBars(afterTarget, 270, entityY, entityR, 0, 0),
        `R63-D2 Part B: popup (${afterTarget.x.toFixed(1)},${afterTarget.y.toFixed(1)}) must clear own hull`,
      ).toBe(false);
    }
  });

  it('3. [R63-D2 · P1] setBounds() Pass 2 fallbackDistSq enforces <= 136px single-frame cap (<= 145px) for already-visible ageMs > 0 popups with 0 overlaps & 0 bar/Boss collisions', () => {
    // Part A: Non-Boss with overhead/bottom bars (topClear=24, botClear=24, barHalfW=29) where
    // natural shoulder row is occupied and belowY lies ~166px away from pre-setBounds Y!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266305,
        TOP_74_BOUNDS,
      );
      const ex = 270;
      const ey = 200;
      const er = 18;
      const popup = pool.spawn({
        x: ex,
        y: ey,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-fallback-mob',
        entityX: ex,
        entityY: ey,
        entityRadius: er,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
        entityBarHalfWidthPx: 29,
      });

      // Place stationary blockers at post-Pass-1 natural shoulderY (~193.7) on both flanks
      // so Pass 2 row 0 cannot take shoulderY, forcing fallbackDistSq (> 136px) on old code!
      pool.spawn({ x: 332, y: 235, damage: 24, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 208, y: 235, damage: 24, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 392, y: 235, damage: 24, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 148, y: 235, damage: 24, isCrit: false, armorMitigated: false });

      pool.update(200);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y }]));

      pool.setBounds(TOP_140_BOUNDS);
      const immediateView = pool.getActiveView();
      expect(countDamageNumberOverlaps(immediateView), 'R63-D2 Part 3A immediate overlaps').toBe(0);
      const immediateTarget = immediateView.find((it) => it.id === popup.id)!;
      const beforeTarget = beforeMap.get(popup.id)!;
      const immediateJump = Math.hypot(
        immediateTarget.x - beforeTarget.x,
        immediateTarget.y - beforeTarget.y,
      );
      assertInsideBounds(immediateTarget, TOP_140_BOUNDS, 'R63-D2 Part 3A immediate');
      expect(
        immediateJump,
        `R63-D2 Part 3A: single setBounds() Pass 2 jump (${immediateJump.toFixed(2)}px) must stay <= 136px`,
      ).toBeLessThanOrEqual(136);
      expect(
        overlapsNonBossBodyAndBars(immediateTarget, ex, ey, er, 24, 24, 29),
        `R63-D2 Part 3A: popup (${immediateTarget.x.toFixed(1)},${immediateTarget.y.toFixed(1)}) must clear entity body & wide bars`,
      ).toBe(false);

      pool.update(16.67);
      const settledView = pool.getActiveView();
      expect(countDamageNumberOverlaps(settledView), 'R63-D2 Part 3A settled overlaps').toBe(0);
      const settledTarget = settledView.find((it) => it.id === popup.id)!;
      const totalJump = Math.hypot(
        settledTarget.x - beforeTarget.x,
        settledTarget.y - beforeTarget.y,
      );
      expect(
        totalJump,
        `R63-D2 Part 3A: setBounds() + update() single-frame jump (${totalJump.toFixed(2)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    }

    // Part B: Boss crit popup where shoulderY candidate lies ~140-144px from pre-setBounds Y and
    // upperShoulderY is occupied by blockers -> Pass 2 fallbackDistSq must project into <= 136px
    // while keeping 0 Boss crown overlap and 0 popup overlaps!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266306,
        TOP_74_BOUNDS,
      );
      const bossX = 270;
      const bossY = 256;
      const bossR = 46;
      const critPopup = pool.spawn({
        x: bossX,
        y: bossY,
        damage: 128,
        isCrit: true,
        armorMitigated: false,
        targetId: 'r63-fallback-boss',
        entityX: bossX,
        entityY: bossY,
        entityRadius: bossR,
      });

      // Occupy upperShoulderY (~minY = 188) on both Boss flanks while leaving y >= 216 open
      pool.spawn({ x: 368, y: 140, damage: 22, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 172, y: 140, damage: 22, isCrit: false, armorMitigated: false });

      pool.update(200);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeCrit = beforeView.find((it) => it.id === critPopup.id)!;

      pool.setBounds(TOP_140_BOUNDS);
      const afterImmediate = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterImmediate), 'R63-D2 Part 3B immediate overlaps').toBe(0);
      const critImmediate = afterImmediate.find((it) => it.id === critPopup.id)!;
      assertInsideBounds(critImmediate, TOP_140_BOUNDS, 'R63-D2 Part 3B immediate');
      const jumpImmediate = Math.hypot(
        critImmediate.x - beforeCrit.x,
        critImmediate.y - beforeCrit.y,
      );
      expect(
        jumpImmediate,
        `R63-D2 Part 3B: Boss crit setBounds() Pass 2 jump (${jumpImmediate.toFixed(2)}px) must stay <= 136px`,
      ).toBeLessThanOrEqual(136);
      expect(
        overlapsBossCrown(critImmediate, bossX, bossY, bossR),
        `R63-D2 Part 3B: Boss crit (${critImmediate.x.toFixed(1)},${critImmediate.y.toFixed(1)}) must clear Boss crown`,
      ).toBe(false);

      pool.update(16.67);
      const afterTick = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterTick), 'R63-D2 Part 3B post-tick overlaps').toBe(0);
      const critTick = afterTick.find((it) => it.id === critPopup.id)!;
      const jumpTick = Math.hypot(critTick.x - beforeCrit.x, critTick.y - beforeCrit.y);
      expect(
        jumpTick,
        `R63-D2 Part 3B: Boss crit setBounds() + update() jump (${jumpTick.toFixed(2)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    }

    // Part C: Extreme boxed-in Boss crit where all Boss-free flanks within 136px are occupied by
    // neighbors -> Pass 2 bounded step STILL enforces <= 136px (<= 145px after update) & 0 overlaps!
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266310,
        TOP_74_BOUNDS,
      );
      const bossX = 270;
      const bossY = 232;
      const bossR = 46;
      const critPopup = pool.spawn({
        x: bossX,
        y: bossY,
        damage: 128,
        isCrit: true,
        armorMitigated: false,
        targetId: 'r63-fallback-boss-boxed',
        entityX: bossX,
        entityY: bossY,
        entityRadius: bossR,
      });

      pool.spawn({ x: 368, y: 170, damage: 22, isCrit: false, armorMitigated: false });
      pool.spawn({ x: 172, y: 170, damage: 22, isCrit: false, armorMitigated: false });

      pool.update(200);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeCrit = beforeView.find((it) => it.id === critPopup.id)!;

      pool.setBounds(TOP_140_BOUNDS);
      const afterImmediate = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterImmediate), 'R63-D2 Part 3C immediate overlaps').toBe(0);
      const critImmediate = afterImmediate.find((it) => it.id === critPopup.id)!;
      assertInsideBounds(critImmediate, TOP_140_BOUNDS, 'R63-D2 Part 3C immediate');
      const jumpImmediate = Math.hypot(
        critImmediate.x - beforeCrit.x,
        critImmediate.y - beforeCrit.y,
      );
      expect(
        jumpImmediate,
        `R63-D2 Part 3C: boxed-in Boss crit setBounds() jump (${jumpImmediate.toFixed(2)}px) must stay <= 136px`,
      ).toBeLessThanOrEqual(136);

      pool.update(16.67);
      const afterTick = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterTick), 'R63-D2 Part 3C post-tick overlaps').toBe(0);
      const critTick = afterTick.find((it) => it.id === critPopup.id)!;
      const jumpTick = Math.hypot(critTick.x - beforeCrit.x, critTick.y - beforeCrit.y);
      expect(
        jumpTick,
        `R63-D2 Part 3C: boxed-in Boss crit setBounds() + update() jump (${jumpTick.toFixed(2)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
    }
  });

  it('4. [Preservation & Zero-GC] preserves R40-E7b stationary 12-frame backoff, R57-F1 moving-Boss cumulative anchor, R41-C R3-b huge-lift zero frozen slots, and 0 hot-path Array allocations', () => {
    // 4a. R40-E7b stationary/micro-drift 12-frame backoff + R57-F1 moving-Boss cumulative >4px anchor
    {
      const compactBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 220,
        bottom: 560,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266307,
        compactBounds,
      );
      const bossX = 270;
      let bossY = 380;
      const bossR = 44;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

      for (let i = 0; i < 58; i += 1) {
        const col = i % 8;
        const row = Math.floor(i / 8);
        pool.spawn({
          x: 82 + col * 54,
          y: 256 + row * 40,
          damage: 35 + (i % 9) * 4,
          isCrit: i % 11 === 0,
          armorMitigated: i % 7 === 0,
        });
      }
      pool.update(16.67);
      const warmupView = pool.getActiveView();
      const overlappingIds = warmupView
        .filter((it) => overlapsBossSilhouette(it, bossX, bossY, bossR))
        .map((it) => it.id);
      expect(overlappingIds.length).toBeGreaterThanOrEqual(3);

      const internals = pool as unknown as {
        bossSilhouetteBackoffFrames: Uint8Array;
        slots: PoolSlotInternals[];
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
      // Stationary / micro-jitter (<= 4px) preserves 12-frame backoff
      pool.setBossSilhouetteExclusion(bossX, bossY + 1.5, bossR);
      pool.update(16.67);
      pool.getActiveView();
      pool.setBossSilhouetteExclusion(bossX, bossY - 1.5, bossR);
      pool.update(16.67);
      pool.getActiveView();
      expect(evictSpy).toHaveBeenCalledTimes(0);
      expect(getMaxBackoff()).toBe(startBackoff - 2);

      // Cumulative smooth locomotion (3 x 1.5px = 4.5px > 4px) resets backoff via cumulative anchor
      bossY = 380;
      pool.setBossSilhouetteExclusion(bossX, bossY + 1.5, bossR);
      pool.setBossSilhouetteExclusion(bossX, bossY + 3.0, bossR);
      expect(getMaxBackoff()).toBeGreaterThan(0);
      pool.setBossSilhouetteExclusion(bossX, bossY + 4.5, bossR);
      expect(getMaxBackoff()).toBe(0);
    }

    // 4b. R41-C R3-b huge-lift (top: 66 -> 294) clears hasFrameSyncOrigin with 0 frozen slots & 0 overlaps
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266308,
        TOP_66_BOUNDS,
      );
      pool.spawn({
        x: 240,
        y: 152,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r3b-a',
        entityX: 240,
        entityY: 152,
        entityRadius: 14,
      });
      pool.spawn({
        x: 240,
        y: 198,
        damage: 46,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r3b-b',
        entityX: 240,
        entityY: 198,
        entityRadius: 14,
      });
      pool.update(16.67);
      pool.syncTargetPositions((id) => {
        if (id === 'r63-r3b-a') return { x: 240, y: 210 };
        if (id === 'r63-r3b-b') return { x: 240, y: 175 };
        return null;
      });
      const hugeLiftBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 294,
        bottom: 820,
        orientation: 'vertical',
      };
      pool.setBounds(hugeLiftBounds);
      const afterLift = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterLift), 'R41-C R3-b huge lift 0 overlaps').toBe(0);
      for (const it of afterLift) {
        assertInsideBounds(it, hugeLiftBounds, `R41-C R3-b id=${it.id}`);
      }
    }

    // 4c. Zero hot-path Array allocations & view identity reuse across setBounds + bossSilhouette + sync + update
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266309,
        TOP_74_BOUNDS,
      );
      for (let i = 0; i < 12; i += 1) {
        pool.spawn({
          x: 100 + (i % 6) * 60,
          y: 220 + Math.floor(i / 6) * 55,
          damage: 30 + i,
          isCrit: i % 5 === 0,
          armorMitigated: i % 4 === 0,
        });
      }
      const baseViewRef = pool.getActiveView();
      pool.clear();

      const p1 = pool.spawn({
        x: 270,
        y: 195,
        damage: 54,
        isCrit: false,
        armorMitigated: false,
        targetId: 'gc-mob',
        entityX: 270,
        entityY: 195,
        entityRadius: 18,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
        entityBarHalfWidthPx: 29,
      });
      pool.spawn({ x: 186.5, y: 187.5, damage: 42, isCrit: false, armorMitigated: false });
      pool.update(130);
      expect(pool.getActiveView()).toBe(baseViewRef);

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const sortSpy = vi.spyOn(Array.prototype, 'sort');
      const concatSpy = vi.spyOn(Array.prototype, 'concat');

      pool.setBounds(TOP_140_BOUNDS);
      pool.setBossSilhouetteExclusion(186, 222, 54, { halfWidth: 58, topExtent: 64, bottomExtent: 78 });
      pool.syncTargetPositions((id) => (id === 'gc-mob' ? { x: 290, y: 195 } : null));
      pool.update(16.67);
      const view1 = pool.getActiveView();
      expect(view1).toBe(baseViewRef);
      expect(view1.some((it) => it.id === p1.id)).toBe(true);

      pool.update(16.67);
      expect(pool.getActiveView()).toBe(baseViewRef);

      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(sortSpy).not.toHaveBeenCalled();
      expect(concatSpy).not.toHaveBeenCalled();
    }
  });

  it('5. [R63-R2 · P1] Revealed pair lifted 125..136px by setBounds() + crossing syncTargetPositions() (both orderings) breaks deadlocked frameSyncOrigin anchor to guarantee 0 residual overlaps', () => {
    // Case A1: setBounds -> syncTargetPositions -> update
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266311,
        TOP_66_BOUNDS,
      );
      const pA = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-cross-a1',
      });
      const pB = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-cross-b1',
      });

      // Reveal both popups (ageMs > 0, revealDelayMs === 0, inside ENTITY_FOLLOW_MS=120)
      pool.update(33);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeA = beforeView.find((it) => it.id === pA.id)!;
      const beforeB = beforeView.find((it) => it.id === pB.id)!;
      expect(beforeA.ageMs).toBeGreaterThan(0);
      expect(beforeB.ageMs).toBeGreaterThan(0);

      // Pin both onto the exact flight ceiling at tight horizontal spacing d0 = reqX (OVERLAP_GAP_X = 6)
      const leftSlotId = beforeA.x <= beforeB.x ? pA.id : pB.id;
      const rightSlotId = leftSlotId === pA.id ? pB.id : pA.id;
      const leftTargetId = leftSlotId === pA.id ? 'r63-r2-cross-a1' : 'r63-r2-cross-b1';
      const rightTargetId = leftSlotId === pA.id ? 'r63-r2-cross-b1' : 'r63-r2-cross-a1';
      const reqX = Math.max(36, (beforeA.boxWidth + beforeB.boxWidth) * 0.5 + 6);
      const halfCross = reqX * 0.5 + 3;
      const padY = Math.max(24, beforeA.boxHeight * 0.5 + 4);
      const startY = TOP_66_BOUNDS.top + padY;
      // Choose vertical lift so hypot(halfCross, topLift) ~ 135.7 <= 136 (inside 125..136px band!)
      const topLift = Math.floor(Math.sqrt(135.7 * 135.7 - halfCross * halfCross));
      expect(topLift).toBeGreaterThanOrEqual(120);
      expect(topLift).toBeLessThanOrEqual(136);
      const liftedBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: TOP_66_BOUNDS.top + topLift,
        bottom: 820,
        orientation: 'vertical',
      };

      const internals = pool as unknown as {
        slots: (PoolSlotInternals & { driftVx: number })[];
        hasFrameSyncOrigin: Uint8Array;
      };
      const slotL = internals.slots.find((s) => s.active && s.id === leftSlotId)!;
      const slotR = internals.slots.find((s) => s.active && s.id === rightSlotId)!;
      slotL.x = 240;
      slotL.y = startY;
      slotL.startX = 240;
      slotL.startY = startY;
      slotL.sepOffsetX = 0;
      slotL.sepOffsetY = 0;
      slotL.driftVx = 0;
      slotR.x = 240 + reqX;
      slotR.y = startY;
      slotR.startX = 240 + reqX;
      slotR.startY = startY;
      slotR.sepOffsetX = 0;
      slotR.sepOffsetY = 0;
      slotR.driftVx = 0;
      expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);

      // Step 1: setBounds lifts both popups exactly topLift (preserving frameSyncOrigin = 1)
      pool.setBounds(liftedBounds);
      // Step 2: crossing syncTargetPositions moves leftSlot RIGHT and rightSlot LEFT past each other
      const targetShift = halfCross / 0.55;
      pool.syncTargetPositions((id) => {
        if (id === leftTargetId) return { x: 240 + targetShift, y: 88 };
        if (id === rightTargetId) return { x: 240 - targetShift, y: 88 };
        return null;
      });
      pool.update(16.67);

      const afterView = pool.getActiveView();
      expect(
        countDamageNumberOverlaps(afterView),
        'Case A1 (setBounds -> syncTargetPositions -> update): must resolve deadlocked frameSyncOrigin with 0 overlaps',
      ).toBe(0);
      for (const it of afterView) {
        assertInsideBounds(it, liftedBounds, `Case A1 id=${it.id}`);
      }
    }
  });

  it('5b. [R63-R2 · P1] Revealed pair crossing via syncTargetPositions() BEFORE setBounds() 125..136px lift breaks deadlocked frameSyncOrigin anchor to guarantee 0 residual overlaps (and respects <= 145px when physically resolvable)', () => {
    // Case A2: syncTargetPositions -> setBounds -> update
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266312,
        TOP_66_BOUNDS,
      );
      const pA = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-cross-a2',
      });
      const pB = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-cross-b2',
      });

      pool.update(33);
      const beforeView = pool.getActiveView();
      expect(countDamageNumberOverlaps(beforeView)).toBe(0);
      const beforeA = beforeView.find((it) => it.id === pA.id)!;
      const beforeB = beforeView.find((it) => it.id === pB.id)!;

      const leftSlotId = beforeA.x <= beforeB.x ? pA.id : pB.id;
      const rightSlotId = leftSlotId === pA.id ? pB.id : pA.id;
      const leftTargetId = leftSlotId === pA.id ? 'r63-r2-cross-a2' : 'r63-r2-cross-b2';
      const rightTargetId = leftSlotId === pA.id ? 'r63-r2-cross-b2' : 'r63-r2-cross-a2';
      const reqX = Math.max(36, (beforeA.boxWidth + beforeB.boxWidth) * 0.5 + 6);
      const halfCross = reqX * 0.5 + 3;
      const padY = Math.max(24, beforeA.boxHeight * 0.5 + 4);
      const startY = TOP_66_BOUNDS.top + padY;
      const topLift = Math.floor(Math.sqrt(135.7 * 135.7 - halfCross * halfCross));
      const liftedBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: TOP_66_BOUNDS.top + topLift,
        bottom: 820,
        orientation: 'vertical',
      };

      const internals = pool as unknown as {
        slots: (PoolSlotInternals & { driftVx: number })[];
      };
      const slotL = internals.slots.find((s) => s.active && s.id === leftSlotId)!;
      const slotR = internals.slots.find((s) => s.active && s.id === rightSlotId)!;
      slotL.x = 240;
      slotL.y = startY;
      slotL.startX = 240;
      slotL.startY = startY;
      slotL.sepOffsetX = 0;
      slotL.sepOffsetY = 0;
      slotL.driftVx = 0;
      slotR.x = 240 + reqX;
      slotR.y = startY;
      slotR.startX = 240 + reqX;
      slotR.startY = startY;
      slotR.sepOffsetX = 0;
      slotR.sepOffsetY = 0;
      slotR.driftVx = 0;
      expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);

      // Step 1: crossing syncTargetPositions runs FIRST, crossing leftSlot past rightSlot
      const targetShift = halfCross / 0.55;
      pool.syncTargetPositions((id) => {
        if (id === leftTargetId) return { x: 240 + targetShift, y: 88 };
        if (id === rightTargetId) return { x: 240 - targetShift, y: 88 };
        return null;
      });
      // Step 2: setBounds lifts both exactly topLift (total disp ~135.7px <= 136px -> preserves frameSyncOrigin!)
      pool.setBounds(liftedBounds);
      pool.update(16.67);

      const afterView = pool.getActiveView();
      expect(
        countDamageNumberOverlaps(afterView),
        'Case A2 (syncTargetPositions -> setBounds -> update): must resolve deadlocked frameSyncOrigin with 0 overlaps',
      ).toBe(0);
      for (const it of afterView) {
        assertInsideBounds(it, liftedBounds, `Case A2 id=${it.id}`);
      }
    }

    // Case A3: Non-deadlocked lift + crossing where <= 145px escape DOES exist still respects <= 145px jump cap
    {
      const mildLiftBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 174,
        bottom: 820,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266313,
        TOP_66_BOUNDS,
      );
      const pA = pool.spawn({
        x: 240,
        y: 88,
        damage: 240,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-mild-a',
      });
      const pB = pool.spawn({
        x: 312,
        y: 88,
        damage: 240,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-mild-b',
      });

      pool.update(33);
      const beforeView = pool.getActiveView();
      const beforeMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y }]));

      pool.setBounds(mildLiftBounds);
      pool.syncTargetPositions((id) => {
        if (id === 'r63-r2-mild-a') return { x: 270, y: 88 };
        if (id === 'r63-r2-mild-b') return { x: 282, y: 88 };
        return null;
      });
      pool.update(16.67);

      const afterView = pool.getActiveView();
      expect(countDamageNumberOverlaps(afterView), 'Case A3 mild lift 0 overlaps').toBe(0);
      for (const it of afterView) {
        assertInsideBounds(it, mildLiftBounds, `Case A3 id=${it.id}`);
        const prev = beforeMap.get(it.id)!;
        const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
        expect(
          jump,
          `Case A3: physically resolvable lift+sync jump (${jump.toFixed(2)}px) must stay <= 145px`,
        ).toBeLessThanOrEqual(145);
      }
      expect(afterView.some((it) => it.id === pA.id)).toBe(true);
      expect(afterView.some((it) => it.id === pB.id)).toBe(true);
    }
  });

  it('6. [R63-R2 · P1] Newborn (ageMs === 0) and unrevealed (revealDelayMs > 0) overlapping pairs lifted ~134px by setBounds() do not preserve frameSyncOrigin and render with 0 overlaps upon reveal', () => {
    // Case B1: Pending unrevealed overlapping pair (handoffEnabled=true, revealDelayMs > 0) + 135px setBounds lift -> 0 overlaps on reveal
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20266314,
        TOP_66_BOUNDS,
      );
      const p1 = pool.spawn({
        x: 240,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        revealDelayMs: 40,
        targetId: 'r63-b1-a',
      });
      const p2 = pool.spawn({
        x: 320,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        revealDelayMs: 40,
        targetId: 'r63-b1-b',
      });
      // Precondition: both are pending/unrevealed
      expect(pool.getActiveView().length).toBe(0);

      // During handoff freeze, targets converge so both pending slots overlap at the exact same point
      const internals = pool as unknown as {
        slots: PoolSlotInternals[];
        hasFrameSyncOrigin: Uint8Array;
      };
      const slot1 = internals.slots.find((s) => s.active && s.id === p1.id)!;
      const slot2 = internals.slots.find((s) => s.active && s.id === p2.id)!;
      const convergeDx = (slot2.x - slot1.x) * 0.5;
      const convergeDy = (slot2.y - slot1.y) * 0.5;
      pool.syncTargetPositions((id) => {
        if (id === 'r63-b1-a') return { x: 240 + convergeDx, y: 88 + convergeDy };
        if (id === 'r63-b1-b') return { x: 320 - convergeDx, y: 88 - convergeDy };
        return null;
      });
      expect(Math.abs(slot1.x - slot2.x)).toBeLessThan(1e-4);
      expect(Math.abs(slot1.y - slot2.y)).toBeLessThan(1e-4);
      const padY = Math.max(24, p1.boxHeight * 0.5 + 4);
      // Lift by exactly 135px from their pending Y (<= 136px -> R1 code stamped hasFrameSyncOrigin = 1!)
      const lift135Bounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: Math.round(slot1.y - padY + 135),
        bottom: 820,
        orientation: 'vertical',
      };

      pool.setBounds(lift135Bounds);
      const originFlagsAfterSetBounds = [p1.id, p2.id].map((id) => {
        const idx = internals.slots.findIndex((s) => s.active && s.id === id);
        return internals.hasFrameSyncOrigin[idx];
      });

      pool.update(50);
      const revealedView = pool.getActiveView();
      expect(revealedView.length).toBe(2);
      expect(
        countDamageNumberOverlaps(revealedView),
        'Case B1: unrevealed pair lifted 135px must separate cleanly with 0 overlaps immediately upon reveal',
      ).toBe(0);
      expect(
        originFlagsAfterSetBounds,
        'Case B1: unrevealed pending slots must NOT preserve hasFrameSyncOrigin across setBounds',
      ).toEqual([0, 0]);
      for (const it of revealedView) {
        assertInsideBounds(it, lift135Bounds, `Case B1 id=${it.id}`);
      }
    }

    // Case B2: Newborn (ageMs === 0, revealDelayMs === 0) pair + 135px setBounds lift + horizontal clamp into overlap
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266315,
        TOP_66_BOUNDS,
      );
      const p1 = pool.spawn({
        x: 96,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
      });
      const p2 = pool.spawn({
        x: 180,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
      });

      const padY = Math.max(24, p1.boxHeight * 0.5 + 4);
      const narrowLiftBounds: RenderRoadBounds = {
        left: 112,
        right: 490,
        top: Math.round(p1.y - padY + 134),
        bottom: 820,
        orientation: 'vertical',
      };

      // Before any update(), ageMs === 0 for both slots
      pool.setBounds(narrowLiftBounds);
      const internals = pool as unknown as {
        slots: PoolSlotInternals[];
        hasFrameSyncOrigin: Uint8Array;
      };
      const originFlagsAfterSetBounds = [p1.id, p2.id].map((id) => {
        const idx = internals.slots.findIndex((s) => s.active && s.id === id);
        return internals.hasFrameSyncOrigin[idx];
      });

      const immediateView = pool.getActiveView();
      expect(immediateView.length).toBe(2);
      expect(
        countDamageNumberOverlaps(immediateView),
        'Case B2: newborn pair lifted 134px + clamped must render with 0 overlaps',
      ).toBe(0);
      expect(
        originFlagsAfterSetBounds,
        'Case B2: newborn ageMs===0 slots must NOT preserve hasFrameSyncOrigin across setBounds',
      ).toEqual([0, 0]);
      for (const it of immediateView) {
        assertInsideBounds(it, narrowLiftBounds, `Case B2 id=${it.id}`);
      }
    }
  });

  it('7. [R63-R2 · P1] Corridor-active (useCorridor) deadlocked frameSyncOrigin fallback resolves with 0 overlaps AND avoids pushing popups into the Boss warning corridor when flanks have room', () => {
    const corridorMinX = 270;
    const corridorMaxX = 410;
    const corridorMaxY = 600;

    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20266316,
      TOP_66_BOUNDS,
    );
    pool.setCorridorExclusion(corridorMinX, corridorMaxX, corridorMaxY);

    // Place two revealed popups on the left flank (clearly outside [270, 410])
    const pA = pool.spawn({
      x: 100,
      y: 88,
      damage: 9999,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r63-r2-corr-a',
    });
    const pB = pool.spawn({
      x: 100,
      y: 88,
      damage: 9999,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r63-r2-corr-b',
    });

    pool.update(33);
    const beforeView = pool.getActiveView();
    expect(countDamageNumberOverlaps(beforeView)).toBe(0);
    const beforeA = beforeView.find((it) => it.id === pA.id)!;
    const beforeB = beforeView.find((it) => it.id === pB.id)!;
    expect(overlapsCorridor(beforeA, corridorMinX, corridorMaxX, corridorMaxY)).toBe(false);
    expect(overlapsCorridor(beforeB, corridorMinX, corridorMaxX, corridorMaxY)).toBe(false);

    const leftSlotId = beforeA.x <= beforeB.x ? pA.id : pB.id;
    const rightSlotId = leftSlotId === pA.id ? pB.id : pA.id;
    const leftTargetId = leftSlotId === pA.id ? 'r63-r2-corr-a' : 'r63-r2-corr-b';
    const rightTargetId = leftSlotId === pA.id ? 'r63-r2-corr-b' : 'r63-r2-corr-a';
    const reqX = Math.max(36, (beforeA.boxWidth + beforeB.boxWidth) * 0.5 + 6);
    const halfCross = reqX * 0.5 + 3;
    const padY = Math.max(24, beforeA.boxHeight * 0.5 + 4);
    const startY = TOP_66_BOUNDS.top + padY;
    const topLift = Math.floor(Math.sqrt(135.7 * 135.7 - halfCross * halfCross));
    const liftedBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: TOP_66_BOUNDS.top + topLift,
      bottom: 820,
      orientation: 'vertical',
    };

    const internals = pool as unknown as {
      slots: (PoolSlotInternals & { driftVx: number })[];
    };
    const slotL = internals.slots.find((s) => s.active && s.id === leftSlotId)!;
    const slotR = internals.slots.find((s) => s.active && s.id === rightSlotId)!;
    const baseLeftX = 110;
    slotL.x = baseLeftX;
    slotL.y = startY;
    slotL.startX = baseLeftX;
    slotL.startY = startY;
    slotL.sepOffsetX = 0;
    slotL.sepOffsetY = 0;
    slotL.driftVx = 0;
    slotR.x = baseLeftX + reqX;
    slotR.y = startY;
    slotR.startX = baseLeftX + reqX;
    slotR.startY = startY;
    slotR.sepOffsetX = 0;
    slotR.sepOffsetY = 0;
    slotR.driftVx = 0;
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);

    // Cross them on the left flank AND lift exactly topLift so frameSyncOrigin deadlocks separation
    const targetShift = halfCross / 0.55;
    pool.syncTargetPositions((id) => {
      if (id === leftTargetId) return { x: 100 + targetShift, y: 88 };
      if (id === rightTargetId) return { x: 100 - targetShift, y: 88 };
      return null;
    });
    pool.setBounds(liftedBounds);
    pool.update(16.67);

    const afterView = pool.getActiveView();
    expect(
      countDamageNumberOverlaps(afterView),
      'Case C (useCorridor): deadlocked frameSyncOrigin fallback must resolve with 0 overlaps',
    ).toBe(0);
    for (const it of afterView) {
      assertInsideBounds(it, liftedBounds, `Case C id=${it.id}`);
      expect(
        overlapsCorridor(it, corridorMinX, corridorMaxX, corridorMaxY),
        `Case C: popup (${it.x.toFixed(1)},${it.y.toFixed(1)}) must remain outside Boss warning corridor when left flank has vertical room`,
      ).toBe(false);
    }

    // Case C2: Tight corridor edge — slotR sits 2px left of corridorMinX so a naive corridor-relaxed
    // fallback would push slotR into the Boss warning corridor. Must still finish with 0 overlaps AND 0 corridor breaches!
    {
      const tightCorrMinX = 250;
      const tightCorrMaxX = 390;
      const pool2 = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20266317,
        TOP_66_BOUNDS,
      );
      pool2.setCorridorExclusion(tightCorrMinX, tightCorrMaxX, corridorMaxY);
      const qA = pool2.spawn({
        x: 100,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-corr2-a',
      });
      const qB = pool2.spawn({
        x: 100,
        y: 88,
        damage: 9999,
        isCrit: false,
        armorMitigated: false,
        targetId: 'r63-r2-corr2-b',
      });
      pool2.update(33);
      const bView2 = pool2.getActiveView();
      const bA2 = bView2.find((it) => it.id === qA.id)!;
      const bB2 = bView2.find((it) => it.id === qB.id)!;
      const lId2 = bA2.x <= bB2.x ? qA.id : qB.id;
      const rId2 = lId2 === qA.id ? qB.id : qA.id;
      const lT2 = lId2 === qA.id ? 'r63-r2-corr2-a' : 'r63-r2-corr2-b';
      const rT2 = lId2 === qA.id ? 'r63-r2-corr2-b' : 'r63-r2-corr2-a';
      const reqX2 = Math.max(36, (bA2.boxWidth + bB2.boxWidth) * 0.5 + 6);
      const halfCross2 = reqX2 * 0.5 + 3;
      const padY2 = Math.max(24, bA2.boxHeight * 0.5 + 4);
      const startY2 = TOP_66_BOUNDS.top + padY2;
      const topLift2 = Math.floor(Math.sqrt(135.7 * 135.7 - halfCross2 * halfCross2));
      const liftedBounds2: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: TOP_66_BOUNDS.top + topLift2,
        bottom: 820,
        orientation: 'vertical',
      };
      const int2 = pool2 as unknown as {
        slots: (PoolSlotInternals & { driftVx: number })[];
      };
      const sL2 = int2.slots.find((s) => s.active && s.id === lId2)!;
      const sR2 = int2.slots.find((s) => s.active && s.id === rId2)!;
      const rightEdgeX = tightCorrMinX - bB2.boxWidth * 0.5 - 2;
      const leftEdgeX = rightEdgeX - reqX2;
      sL2.x = leftEdgeX;
      sL2.y = startY2;
      sL2.startX = leftEdgeX;
      sL2.startY = startY2;
      sL2.sepOffsetX = 0;
      sL2.sepOffsetY = 0;
      sL2.driftVx = 0;
      sR2.x = rightEdgeX;
      sR2.y = startY2;
      sR2.startX = rightEdgeX;
      sR2.startY = startY2;
      sR2.sepOffsetX = 0;
      sR2.sepOffsetY = 0;
      sR2.driftVx = 0;
      expect(countDamageNumberOverlaps(pool2.getActiveView())).toBe(0);

      const tShift2 = halfCross2 / 0.55;
      pool2.syncTargetPositions((id) => {
        if (id === lT2) return { x: 100 + tShift2, y: 88 };
        if (id === rT2) return { x: 100 - tShift2, y: 88 };
        return null;
      });
      pool2.setBounds(liftedBounds2);
      pool2.update(16.67);

      const afterView2 = pool2.getActiveView();
      expect(
        countDamageNumberOverlaps(afterView2),
        'Case C2 (tight corridor edge): deadlocked frameSyncOrigin fallback must resolve with 0 overlaps',
      ).toBe(0);
      for (const it of afterView2) {
        assertInsideBounds(it, liftedBounds2, `Case C2 id=${it.id}`);
        expect(
          overlapsCorridor(it, tightCorrMinX, tightCorrMaxX, corridorMaxY),
          `Case C2: popup (${it.x.toFixed(1)},${it.y.toFixed(1)}) must not breach tight corridor edge [${tightCorrMinX}, ${tightCorrMaxX}]`,
        ).toBe(false);
      }
    }
  });
});
