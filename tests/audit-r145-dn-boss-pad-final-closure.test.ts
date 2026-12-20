import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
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

const BOSS_CROWN_CLAMP_PAD_PX = 0.5;
const PAD_ULP_EPS = 1e-9;
const SAFE_MARGIN_X = 36;
const SAFE_MARGIN_Y = 24;
const CORRIDOR_FLANK_PAD_PX = 2;
const NON_BOSS_BAR_CLEAR_GAP_Y = 2;
const SHOULDER_CLEAR_GAP_X = 10;
const NON_BOSS_HULL_RIM_PAD_PX = 2;
const OVERLAP_GAP_X = 6;
const OVERLAP_GAP_Y = 4;
const MAX_STD_FRAME_DISP = 136;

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
    Math.abs(x - bossX) < halfW + halfWidth + BOSS_CROWN_CLAMP_PAD_PX - PAD_ULP_EPS &&
    y + halfH > bossY - topExtent - BOSS_CROWN_CLAMP_PAD_PX + PAD_ULP_EPS &&
    y - halfH < bossY + bottomExtent + BOSS_CROWN_CLAMP_PAD_PX - PAD_ULP_EPS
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

function overlapsOwnNonBossBody(
  item: DamageNumberItem,
  ex: number,
  ey: number,
  er: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const effR = er + NON_BOSS_HULL_RIM_PAD_PX;
  return (
    Math.abs(item.x - ex) < halfW + effR - 1e-4 &&
    Math.abs(item.y - ey) < halfH + effR - 1e-4
  );
}

function probeBoxSize(
  damage: number,
  isCrit = false,
): { readonly boxWidth: number; readonly boxHeight: number } {
  const probe = new DamageNumberPool(
    {
      handoffEnabled: false,
      jitterX: 0,
      jitterY: 0,
      normal: { risePx: 0, lifetimeMs: 900 },
      crit: { risePx: 0, lifetimeMs: 900 },
    },
    20261450,
    ROAD_BOUNDS,
  );
  const item = probe.spawn({
    x: 270,
    y: 420,
    damage,
    isCrit,
    armorMitigated: false,
  });
  return { boxWidth: item.boxWidth, boxHeight: item.boxHeight };
}

function flightMinY(bounds: RenderRoadBounds, boxHeight: number, isCrit = false): number {
  const desiredPadY = Math.max(SAFE_MARGIN_Y, boxHeight * 0.5 + 4);
  const height = bounds.bottom - bounds.top;
  const extraTop = isCrit ? 18 : 0;
  const topPadY = Math.min(desiredPadY + extraTop, height * 0.25);
  return bounds.top + topPadY;
}

function flightMinX(bounds: RenderRoadBounds, boxWidth: number): number {
  const padX = Math.max(SAFE_MARGIN_X, boxWidth * 0.5 + 4);
  return bounds.left + padX;
}

function flightMaxX(bounds: RenderRoadBounds, boxWidth: number): number {
  const padX = Math.max(SAFE_MARGIN_X, boxWidth * 0.5 + 4);
  return bounds.right - padX;
}

interface InternalSlotRef {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly driftVx: number;
  readonly risePx: number;
}

interface InternalPoolDebug {
  readonly slots: ReadonlyArray<InternalSlotRef>;
}

describe('[R145-1 · P1] DamageNumberPool Final 9 Flight-Time Paths 0.5px Boss Pad Closure', () => {
  it('R145-1A-i (setBounds Pass-2 direct dodge L1335): rejects candidate inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261451,
      ROAD_BOUNDS,
    );
    const ex = 160;
    const ey = 260;
    const er = 14;
    const wideOffX = er + halfW + SHOULDER_CLEAR_GAP_X;
    const candX0 = ex + wideOffX;
    const bossHalfW = 50;
    const bossTop = 40;
    const bossBot = 40;
    const bossY = 260;
    const bossX = candX0 + halfW + bossHalfW + 0.25;

    expect(
      overlapsBossSilhouetteStrictAt(candX0, 260, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(candX0, 260, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    // Spawn anchored to non-Boss escort: baseAnchorY = ey - er - 30 = 216 (clear above escort!).
    const spawned = pool.spawn({
      targetId: 'escort-r145-1a',
      x: ex,
      y: ey,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: ex,
      entityY: ey,
      entityRadius: er,
    });
    expect(spawned.x).toBeCloseTo(ex, 2);
    expect(spawned.y).toBeCloseTo(ey - er - 30, 2);

    // Raise road top so minY = 260 (topLift = 44 > 0), pushing slot onto escort and firing Pass-2 (L1335)!
    pool.setBounds({
      left: ROAD_BOUNDS.left,
      right: ROAD_BOUNDS.right,
      top: 260 - padY,
      bottom: ROAD_BOUNDS.bottom,
      orientation: 'vertical',
    });

    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(overlapsOwnNonBossBody(live, ex, ey, er)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Pass-2 direct dodge (L1335) landed at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1A-ii (setBounds Pass-2 enforcePass2Cap X-projection L1432): rejects projected candidate inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261452,
      ROAD_BOUNDS,
    );
    const ex = 160;
    const er = 28; // < 30 non-Boss; nonBossHalfX = 30; tightOffX = 32 + halfW; tightHullEdgeOffX = 30 + halfW + 0.5
    const nonBossHalfX = er + NON_BOSS_HULL_RIM_PAD_PX;
    const tightOffX = er + halfW + 4;
    const tightHullEdgeOffX = nonBossHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const projXAx1 = ex + tightHullEdgeOffX;

    // Choose pass1Dist such that tightOffX^2 + pass1Dist^2 > 136^2 while tightHullEdgeOffX^2 + pass1Dist^2 <= 136^2!
    const maxDyForTightOff = Math.sqrt(MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP - tightOffX * tightOffX);
    const maxDyForTightHull = Math.sqrt(
      MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP - tightHullEdgeOffX * tightHullEdgeOffX,
    );
    const pass1Dist = (maxDyForTightOff + maxDyForTightHull) * 0.5;
    expect(tightOffX * tightOffX + pass1Dist * pass1Dist).toBeGreaterThan(MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP);
    expect(tightHullEdgeOffX * tightHullEdgeOffX + pass1Dist * pass1Dist).toBeLessThan(
      MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP,
    );

    const initEy = 230;
    const spawned = pool.spawn({
      targetId: 'escort-r145-1a-proj',
      x: ex,
      y: initEy,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: ex,
      entityY: initEy,
      entityRadius: er,
    });
    const startY = spawned.y;
    // Advance past ENTITY_FOLLOW_MS (120ms) and mark rendered so enforcePass2Cap = true and entity moves independently.
    pool.update(140);
    pool.getActiveView();

    const liftMinY = startY + pass1Dist;
    const nextEy = liftMinY + 18; // overlaps liftMinY (since bodyTopR = 30, halfH = 20), shoulderY = nextEy - 9.8 > liftMinY
    pool.syncTargetPositions((id) => (id === 'escort-r145-1a-proj' ? { x: ex, y: nextEy } : null));
    pool.getActiveView();

    const bossHalfW = 50;
    const bossTop = 50;
    const bossBot = 50;
    const bossY = liftMinY + 6;
    const bossX = projXAx1 + halfW + bossHalfW + 0.25;
    expect(
      overlapsBossSilhouetteStrictAt(projXAx1, liftMinY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(projXAx1, liftMinY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    pool.setBounds({
      left: ROAD_BOUNDS.left,
      right: ROAD_BOUNDS.right,
      top: liftMinY - padY,
      bottom: ROAD_BOUNDS.bottom,
      orientation: 'vertical',
    });

    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(overlapsOwnNonBossBody(live, ex, nextEy, er)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Pass-2 enforcePass2Cap projection (L1432) landed at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1A-iii (setBounds Pass-2 enforcePass2Cap bounded step L1537): rejects bounded step candidate inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261490,
      ROAD_BOUNDS,
    );
    const ex = 210;
    const bigEr = 28;
    const initEy = 240;
    const subj = pool.spawn({
      targetId: 'escort-r145-1a-step',
      x: ex,
      y: initEy,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: ex,
      entityY: initEy,
      entityRadius: bigEr,
    });
    const bigStartY = subj.y;
    pool.update(140);
    pool.getActiveView(); // mark rendered -> enforcePass2Cap = true!

    const bigLiftMinY = bigStartY + 115;
    const bigEy = bigLiftMinY + bigEr + 12; // bigLiftMinY + halfH (20) > bigEy - 30 -> overlaps own body!
    const bigBelowY = bigEy + bigEr + halfH + 4;
    const bigSy0 = bigStartY + (MAX_STD_FRAME_DISP - 2);
    const bossHalfW = 45;
    const smallBossTop = 5;
    const smallBossBot = 5;
    const smallBossY = bigSy0 + halfH + 0.25 + smallBossTop;

    expect(bigBelowY - bigStartY).toBeGreaterThan(MAX_STD_FRAME_DISP + 1);
    expect(
      overlapsPaddedBossSilhouetteAt(ex, bigBelowY, boxWidth, boxHeight, ex, smallBossY, bossHalfW, smallBossTop, smallBossBot),
    ).toBe(false);
    expect(
      overlapsBossSilhouetteStrictAt(ex, bigStartY + MAX_STD_FRAME_DISP, boxWidth, boxHeight, ex, smallBossY, bossHalfW, smallBossTop, smallBossBot),
    ).toBe(true);
    expect(
      overlapsBossSilhouetteStrictAt(ex, bigSy0, boxWidth, boxHeight, ex, smallBossY, bossHalfW, smallBossTop, smallBossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(ex, bigSy0, boxWidth, boxHeight, ex, smallBossY, bossHalfW, smallBossTop, smallBossBot),
    ).toBe(true);

    pool.syncTargetPositions((id) => (id === 'escort-r145-1a-step' ? { x: ex, y: bigEy } : null));
    pool.setBossSilhouetteExclusion(ex, smallBossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: smallBossTop,
      bottomExtent: smallBossBot,
    });
    // Use static flipped-bar flank barriers (never displaced by Pass-1!) to block ALL shoulder rows & ax=1/2
    // while leaving center corridor x=ex clear for row=1 (belowY) -> guaranteed entry into L1537 bounded step!
    pool.setNonBossFlippedBarExclusions(
      [
        ex - 120, ex - halfW - 6, bigLiftMinY - 30, bigEy + 25,
        ex + halfW + 6, ex + 120, bigLiftMinY - 30, bigEy + 25,
      ],
      2,
    );
    pool.getActiveView();

    pool.setBounds({
      left: ROAD_BOUNDS.left,
      right: ROAD_BOUNDS.right,
      top: bigLiftMinY - padY,
      bottom: ROAD_BOUNDS.bottom,
      orientation: 'vertical',
    });
    const view = pool.getActiveView();
    const live = view.find((v) => v.id === subj.id);
    expect(live).toBeDefined();
    expect(Math.abs(live!.x - ex)).toBeLessThanOrEqual(1.2);
    expect(live!.y).toBeLessThan(bigSy0 - 1);
    expect(
      overlapsPaddedBossSilhouette(live!, ex, smallBossY, bossHalfW, smallBossTop, smallBossBot),
      `Pass-2 bounded step (L1537) landed at (${live!.x.toFixed(4)}, ${live!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1A-iv (setBounds Pass-2 enforcePass2Cap Y-preserving X-projection L1482): rejects projX candidate inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padX = Math.max(SAFE_MARGIN_X, halfW + 4);
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261491,
      ROAD_BOUNDS,
    );
    const initX = 110;
    const initY = 260;
    const er = 28;
    const subj = pool.spawn({
      targetId: 'escort-r145-1a-projx',
      x: initX,
      y: initY,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: initX,
      entityY: initY,
      entityRadius: er,
    });
    pool.update(140);
    pool.getActiveView(); // mark rendered -> enforcePass2Cap = true!
    const preOrigX = pool.getActiveView().find((v) => v.id === subj.id)!.x;
    const preOrigY = pool.getActiveView().find((v) => v.id === subj.id)!.y;

    // Pass-1 right-shift by 90px (<= 136 -> enforcePass2Cap=true) pushes curX onto escort at (ex, ey) with ex = preOrigX + 82, ey = preOrigY + 28.
    // For non-Boss (maxPi = 8):
    // - ax=1 (ex+44.69, left=preOrigX+100.5) & pi=1 tightOffX (ex+47.19, left=preOrigX+103.0) are blocked by bar ending at preOrigX+105.0.
    // - pi=0 wideOffX (ex+54.19 = preOrigX+136.19 > 136 -> ax=0 skipped!, left=preOrigX+110.0) clears bar & Boss -> sole fallback!
    // - L1482 projX = preOrigX + sqrt(136^2 - 28^2) ~= preOrigX + 133.09 (left=preOrigX+106.9) clears bar, overlaps Boss right edge (preOrigX+108.5),
    //   and sits 0.25px inside Boss TOP pad -> strict=false, padded=true!
    const fbFdy = halfH + 6;
    const maxProjDx = Math.sqrt(MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP - fbFdy * fbFdy);
    const projX = preOrigX + maxProjDx;
    const projLeft = projX - halfW;
    const wideOffX = er + halfW + SHOULDER_CLEAR_GAP_X;
    // Choose ex parameter-independently so projLeft sits exactly halfway between pi=1 (ex+er+3) and pi=0 (ex+er+10)!
    const ex = projLeft - er - 6.5;
    // shoulderY = ey - er * 0.35 => choose ey so shoulderY === fallbackY === preOrigY + fbFdy!
    // With er=28 (coreR=20.16), ey - coreR = preOrigY + halfH + 6 + 9.8 - 20.16 < preOrigY + halfH -> overlaps 0.72r core!
    const fallbackY = preOrigY + fbFdy;
    const ey = fallbackY + er * 0.35;
    const fallbackX = ex + wideOffX; // = projX + 3.5 (> preOrigX + 136 -> ax=0 skipped!)
    const curX = ex + 4;

    // Place Boss BELOW fallbackY with top edge 0.25px below (projX, fallbackY)'s bottom edge, and right edge at projLeft + 1.5:
    const bossRightEdge = projLeft + 1.5;
    const bossHalfW = 40;
    const bossX = bossRightEdge - bossHalfW;
    const bossTop = 25;
    const bossBot = 25;
    const bossY = fallbackY + halfH + 0.25 + bossTop;

    expect(Math.hypot(fallbackX - preOrigX, fbFdy)).toBeGreaterThan(MAX_STD_FRAME_DISP + 1);
    expect(fallbackX - preOrigX).toBeGreaterThan(MAX_STD_FRAME_DISP + 0.1);
    expect(projX - ex).toBeGreaterThan(er + halfW + 0.5);
    expect(
      overlapsBossSilhouetteStrictAt(projX, fallbackY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(projX, fallbackY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);
    expect(
      overlapsPaddedBossSilhouetteAt(fallbackX, fallbackY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);

    pool.syncTargetPositions((id) => (id === 'escort-r145-1a-projx' ? { x: ex, y: ey } : null));
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    // Block above/below/left-shoulder/upperShoulderY & inner right shoulder (pi=1 & ax=1) while keeping (preOrigX, preOrigY),
    // projX (left=projLeft), fallbackX (left=projLeft+3.5), and L1537 bounded-step diagonal completely clear!
    pool.setNonBossFlippedBarExclusions(
      [
        ex + 10, ex + 160, preOrigY - 120, preOrigY + 4, // block upperShoulderY on right flank (clears preOrigX+halfW)
        ex - 10, ex + 160, fallbackY + halfH + 2, ey + 120, // block below escort
        preOrigX + halfW + 2, ex - er - 4, preOrigY - 40, ey + 40, // block left shoulder (ax=2) while clearing preOrigX!
        ex + 10, projLeft - 1.5, fallbackY - 10, fallbackY + 10, // block pi=1 (projLeft-3.5) & ax=1 (projLeft-6.0), clear of projX & fallbackX
      ],
      4,
    );
    pool.getActiveView();
    // Precondition: subj stayed at (preOrigX, preOrigY) prior to setBounds!
    const beforeBounds = pool.getActiveView().find((v) => v.id === subj.id)!;
    expect(beforeBounds.x).toBeCloseTo(preOrigX, 2);
    expect(beforeBounds.y).toBeCloseTo(preOrigY, 2);

    // Pass topLift = 1px so setBounds enters the if (topLift > 0) Pass-1/Pass-2 block!
    pool.setBounds({
      left: curX - padX,
      right: ROAD_BOUNDS.right,
      top: preOrigY + 1 - padY,
      bottom: ROAD_BOUNDS.bottom,
      orientation: 'vertical',
    });
    const view = pool.getActiveView();
    const live = view.find((v) => v.id === subj.id);
    expect(live).toBeDefined();
    expect(live!.y).toBeLessThan(fallbackY - 0.5);
    expect(
      overlapsPaddedBossSilhouette(live!, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Pass-2 Y-preserving X-projection (L1482) landed at (${live!.x.toFixed(4)}, ${live!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1B-i (alignDriftAwayFromNearbyNonBoss L2761): refuses to flip driftVx when mirrored slot.y enters the 0.5px Boss crown pad', () => {
    const risePx = 44;
    const lifetimeMs = 1000;
    const driftFactor = (lifetimeMs / 1000) * 0.45 * 0.85;

    const probePool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx, lifetimeMs } },
      20261453,
      ROAD_BOUNDS,
    );
    probePool.spawn({ targetId: 'combo-probe', x: 250, y: 620, damage: 55, isCrit: false, armorMitigated: false });
    const probeItem = probePool.spawn({
      targetId: 'combo-probe',
      x: 270,
      y: 340,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const probeSlot = (probePool as unknown as InternalPoolDebug).slots.find((s) => s.id === probeItem.id)!;
    const natDriftVx = probeSlot.driftVx;
    const driftSign = natDriftVx > 0 ? 1 : -1;
    const mW = probeItem.boxWidth;
    const mH = probeItem.boxHeight;
    const mHalfW = mW * 0.5;
    const mHalfH = mH * 0.5;
    const driftShift = Math.abs(natDriftVx * driftFactor);
    expect(driftShift).toBeGreaterThan(3);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx, lifetimeMs } },
      20261453,
      ROAD_BOUNDS,
    );
    const slotX = probeItem.x;
    const slotY = probeItem.y;
    const bossTopY = slotY + mHalfH + 0.25;
    const apexY = slotY - risePx * 0.7;
    const apexXAlt = slotX - natDriftVx * driftFactor;
    const bossHalfW = 50;
    const bossTop = 2;
    const bossBot = 2;
    const bossY = bossTopY + bossTop;
    const bossX =
      driftSign > 0
        ? slotX - mHalfW - bossHalfW - 1.5
        : slotX + mHalfW + bossHalfW + 1.5;

    expect(
      overlapsPaddedBossSilhouetteAt(slotX, slotY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsBossSilhouetteStrictAt(apexXAlt, slotY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(apexXAlt, slotY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    // softR = 24 (> NON_BOSS_MIN_BAR_HALF_W_PX = 22) so at 1.5px beyond mHalfW + softEffR BOTH body and HP bar
    // have 0 vertical path overlap at spawn while apexXCur (shifted by driftShift > 3px) hits the soft body!
    const softR = 24;
    const softEffR = softR + NON_BOSS_HULL_RIM_PAD_PX;
    const softBodyX = slotX + driftSign * (mHalfW + softEffR + 1.5);
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    pool.setNonBossBodyAvoidance([softBodyX, apexY, softR], 1, ['drift-flip-2761']);
    pool.spawn({ targetId: 'combo-probe', x: 250, y: 620, damage: 55, isCrit: false, armorMitigated: false });
    const liveItem = pool.spawn({
      targetId: 'combo-probe',
      x: 270,
      y: 340,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const liveSlot = (pool as unknown as InternalPoolDebug).slots.find((s) => s.id === liveItem.id)!;
    expect(liveItem.x).toBeCloseTo(slotX, 2);
    expect(liveItem.y).toBeCloseTo(slotY, 2);
    expect(
      Math.sign(liveSlot.driftVx),
      `L2761 flipped driftVx (${liveSlot.driftVx}) toward 0.5px Boss crown pad at apexXAlt=${apexXAlt.toFixed(2)}`,
    ).toBe(driftSign);
  });

  it('R145-1B-ii (alignDriftAwayFromNearbyNonBoss L2760): refuses to flip driftVx when mirrored apexY enters the 0.5px Boss bottom pad', () => {
    const risePx = 44;
    const lifetimeMs = 1000;
    const driftFactor = (lifetimeMs / 1000) * 0.45 * 0.85;

    const probePool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx, lifetimeMs } },
      20261453,
      ROAD_BOUNDS,
    );
    probePool.spawn({ targetId: 'combo-probe', x: 250, y: 620, damage: 55, isCrit: false, armorMitigated: false });
    const probeItem = probePool.spawn({
      targetId: 'combo-probe',
      x: 270,
      y: 340,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const probeSlot = (probePool as unknown as InternalPoolDebug).slots.find((s) => s.id === probeItem.id)!;
    const natDriftVx = probeSlot.driftVx;
    const driftSign = natDriftVx > 0 ? 1 : -1;
    const mW = probeItem.boxWidth;
    const mH = probeItem.boxHeight;
    const mHalfW = mW * 0.5;
    const mHalfH = mH * 0.5;

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx, lifetimeMs } },
      20261453,
      ROAD_BOUNDS,
    );
    const slotX = probeItem.x;
    const slotY = probeItem.y;
    const actualRisePx = probeSlot.risePx;
    const apexY = slotY - actualRisePx * 0.7;
    const apexXAlt = slotX - natDriftVx * driftFactor;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const bossBottomY = apexY - mHalfH - 0.25;
    const bossY = bossBottomY - bossBot;
    const bossX = slotX;

    expect(
      overlapsPaddedBossSilhouetteAt(slotX, slotY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(apexXAlt, slotY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsBossSilhouetteStrictAt(apexXAlt, apexY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(apexXAlt, apexY, mW, mH, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    const softR = 24;
    const softEffR = softR + NON_BOSS_HULL_RIM_PAD_PX;
    const softBodyX = slotX + driftSign * (mHalfW + softEffR + 1.5);
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    pool.setNonBossBodyAvoidance([softBodyX, apexY, softR], 1, ['drift-flip-2760']);
    pool.spawn({ targetId: 'combo-probe', x: 250, y: 620, damage: 55, isCrit: false, armorMitigated: false });
    const liveItem = pool.spawn({
      targetId: 'combo-probe',
      x: 270,
      y: 340,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    const liveSlot = (pool as unknown as InternalPoolDebug).slots.find((s) => s.id === liveItem.id)!;
    expect(liveItem.x).toBeCloseTo(slotX, 2);
    expect(liveItem.y).toBeCloseTo(slotY, 2);
    expect(
      Math.sign(liveSlot.driftVx),
      `L2760 flipped driftVx (${liveSlot.driftVx}) so apexY entered 0.5px Boss bottom pad`,
    ).toBe(driftSign);
  });

  it('R145-1C (tryRelocateSlotBelowCorridor L8515): rejects below-corridor floorY candidate inside the 0.5px Boss crown pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfH = boxHeight * 0.5;
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261455,
      ROAD_BOUNDS,
    );

    const corrMinX = ROAD_BOUNDS.left + 4;
    const corrMaxX = ROAD_BOUNDS.right - 4;
    const corrMaxY = 260;
    const floorY = corrMaxY + halfH + CORRIDOR_FLANK_PAD_PX;
    const bossX = 270;
    const bossHalfW = 24;
    const bossTop = 40;
    const bossBot = 40;
    const bossY = floorY + halfH + 0.25 + bossTop;

    expect(
      overlapsBossSilhouetteStrictAt(bossX, floorY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(bossX, floorY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    pool.spawn({ x: bossX, y: 230, damage: 55, isCrit: false, armorMitigated: false });

    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(overlapsRect(live, corrMinX, corrMaxX, ROAD_BOUNDS.top, corrMaxY)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryRelocateSlotBelowCorridor (L8515) placed popup at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1D-i (tryRelocateSlotOutOfCorridor Step 2 fast path primEdge L8735): rejects primEdge inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const corrMinX = 250;
    const corrMaxX = 310;
    const corrMaxY = 420;
    const primEdge = corrMinX - halfW - CORRIDOR_FLANK_PAD_PX;
    const bossHalfW = 45;
    const bossTop = 90;
    const bossBot = 90;
    const bossY = 300;
    const bossX = primEdge - halfW - bossHalfW - 0.25;

    expect(
      overlapsBossSilhouetteStrictAt(primEdge, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(primEdge, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261456,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    pool.spawn({ x: 265, y: bossY, damage: 55, isCrit: false, armorMitigated: false });

    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(overlapsRect(live, corrMinX, corrMaxX, ROAD_BOUNDS.top, corrMaxY)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `Corridor Step 2 fast path (L8735) placed popup at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1D-ii (tryRelocateSlotOutOfCorridor Step 2 flank loop L8911): rejects flank loop candidate inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const corrMinX = 250;
    const corrMaxX = 365; // corridorMidX = 307.5; altEdge = 393.2 (dist ~108px > yi=3 dist ~86px!)
    const corrMaxY = 420;
    const primEdge = corrMinX - halfW - CORRIDOR_FLANK_PAD_PX;
    const bossHalfW = 45;
    const bossY = 300;
    const bossX = primEdge - halfW - bossHalfW - 0.25;
    const stepY = Math.max(24, Math.ceil(Math.max(24, boxHeight + OVERLAP_GAP_Y) * 0.65));
    const loopBossY = bossY - 2 * stepY;
    const tallBossTop = 55;
    const tallBossBot = 30;
    expect(
      overlapsPaddedBossSilhouetteAt(primEdge, bossY, boxWidth, boxHeight, bossX, loopBossY, bossHalfW, tallBossTop, tallBossBot),
    ).toBe(false);
    expect(
      overlapsBossSilhouetteStrictAt(primEdge, loopBossY, boxWidth, boxHeight, bossX, loopBossY, bossHalfW, tallBossTop, tallBossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(primEdge, loopBossY, boxWidth, boxHeight, bossX, loopBossY, bossHalfW, tallBossTop, tallBossBot),
    ).toBe(true);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261458,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, loopBossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: tallBossTop,
      bottomExtent: tallBossBot,
    });
    const blocker = pool.spawn({ x: primEdge, y: bossY, damage: 77, isCrit: false, armorMitigated: false });
    pool.spawn({ x: primEdge, y: bossY + 46, damage: 78, isCrit: false, armorMitigated: false });
    pool.spawn({ x: primEdge, y: bossY + 92, damage: 79, isCrit: false, armorMitigated: false });
    // Subject at 285 is > 58.4px right of primEdge (clear of blocker!) and < corridorMidX (307.5) so primIsLeft=true!
    const subject = pool.spawn({ x: 285, y: bossY, damage: 55, isCrit: false, armorMitigated: false });
    expect(subject.x).toBeCloseTo(285, 2);
    expect(subject.y).toBeCloseTo(bossY, 2);

    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const view = pool.getActiveView();
    const liveSub = view.find((v) => v.id === subject.id);
    expect(liveSub).toBeDefined();
    expect(view.find((v) => v.id === blocker.id)).toBeDefined();
    expect(overlapsRect(liveSub!, corrMinX, corrMaxX, ROAD_BOUNDS.top, corrMaxY)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(liveSub!, bossX, loopBossY, bossHalfW, tallBossTop, tallBossBot),
      `Corridor Step 2 flank loop (L8911) placed popup at (${liveSub!.x.toFixed(4)}, ${liveSub!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1E-i (tryRelocateSlotOutOfBossSilhouette c=22 L9118): rejects tight flank projection inside the 0.5px Boss pad', () => {
    const { boxWidth } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const bossX = 270;
    const bossY = 360;
    const bossHalfW = 30;
    const bossTop = 75;
    const bossBot = 75;
    const padX = Math.max(SAFE_MARGIN_X, halfW + 4);
    const tightLeft = bossX - bossHalfW - halfW;
    const tightRight = bossX + bossHalfW + halfW;
    const narrowBounds: RenderRoadBounds = {
      left: tightLeft - 0.2 - padX,
      right: tightRight + 0.2 + padX,
      top: 80,
      bottom: 700,
      orientation: 'vertical',
    };
    expect(flightMinX(narrowBounds, boxWidth)).toBeCloseTo(tightLeft - 0.2, 6);
    expect(flightMaxX(narrowBounds, boxWidth)).toBeCloseTo(tightRight + 0.2, 6);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261459,
      narrowBounds,
    );
    pool.spawn({ x: bossX - 6, y: bossY, damage: 55, isCrit: false, armorMitigated: false });
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryRelocateSlotOutOfBossSilhouette c=22 (L9118) placed popup at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1E-ii (tryRelocateSlotOutOfBossSilhouette capped grid L9223): rejects capped grid cell inside the 0.5px Boss pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padX = Math.max(SAFE_MARGIN_X, halfW + 4);
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);
    const gridBounds: RenderRoadBounds = {
      left: 200 - padX,
      right: 344 + padX,
      top: 260 - padY,
      bottom: 340 + padY,
      orientation: 'vertical',
    };
    const bossHalfW = 40;
    const bossTop = 90;
    const bossBot = 90;
    const bossY = 300;
    const bossX = 271.75 - bossHalfW - halfW;
    const corrMinX = 272.1 + halfW;
    const corrMaxX = 344 - halfW - 1;
    expect(corrMaxX).toBeGreaterThan(corrMinX);
    expect(
      overlapsBossSilhouetteStrictAt(272, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(272, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    const corrPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261462,
      gridBounds,
    );
    const subjGrid = corrPool.spawn({ x: 224, y: 300, damage: 55, isCrit: false, armorMitigated: false });
    corrPool.setCorridorExclusion(corrMinX, corrMaxX, 345);
    corrPool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const view = corrPool.getActiveView();
    const liveGrid = view.find((v) => v.id === subjGrid.id);
    expect(liveGrid).toBeDefined();
    expect(
      overlapsPaddedBossSilhouette(liveGrid!, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryRelocateSlotOutOfBossSilhouette capped grid (L9223) placed popup at (${liveGrid!.x.toFixed(4)}, ${liveGrid!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1E-iii (tryRelocateSlotOutOfBossSilhouette uncapped grid L9304): rejects uncapped multi-frame glide target inside the 0.5px Boss pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padX = Math.max(SAFE_MARGIN_X, halfW + 4);
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);
    // spanX = 360 (x in [80..440]) -> cols = min(8, ceil(360/36)) = 8 -> step = 45px:
    // cols: 80, 125, 170, 215, 260, 305, 350, 395, 440.
    // Place subj at origX = 220 (inside Boss!):
    // - Closer LEFT col tx = 80 is -140px away (> 136 -> uncapped grid ONLY!) and 0.25px inside Boss left pad (strict=false, padded=true).
    // - Farther RIGHT col tx = 440 is +220px away (> 136 -> uncapped grid ONLY!) and completely clear!
    // - Corridor blocks intermediate cols [125..395] so ONLY tx=80 (pad-violating) vs tx=440 (clear) exist!
    // On f=0: unpatched L9304 picks closer tx=80 and glides LEFT (< 220); patched L9304 rejects tx=80 and glides RIGHT (> 220)!
    const wideGridBounds: RenderRoadBounds = {
      left: 80 - padX,
      right: 440 + padX,
      top: 260 - padY,
      bottom: 340 + padY,
      orientation: 'vertical',
    };
    const origX = 220;
    const bossY = 300;
    const bossTop = 90;
    const bossBot = 90;
    // Boss spans [80 + halfW + 0.25, 360]: covers origX=220 and cols 125..350, putting tx=80 0.25px inside Boss left pad.
    // Narrow corridor [385, 405] blocks c=22 (386.7), rightX (390.2), and col 395, while leaving BOTH:
    // - Frame 0 glide step sx = 220 + 132 = 352 (352 + 26.2 = 378.2 < 385 - 4 = 381) clear of corridor, AND
    // - Target col tx = 440 (440 - 26.2 = 413.8 > 405 + 4 = 409) clear of corridor!
    // Thus ONLY uncapped grid L9304 runs, pitting tx=80 (-140px, 0.25px in Boss pad) against tx=440 (+220px, clear)!
    const bossLeftEdge = 80 + halfW + 0.25;
    const bossRightEdge = 360;
    const bossX = (bossLeftEdge + bossRightEdge) * 0.5;
    const bossHalfW = (bossRightEdge - bossLeftEdge) * 0.5;
    const corrMinX = 385;
    const corrMaxX = 405;

    expect(origX - 80).toBeGreaterThan(MAX_STD_FRAME_DISP + 1);
    expect(440 - origX).toBeGreaterThan(origX - 80);
    expect(
      overlapsBossSilhouetteStrictAt(origX, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);
    expect(
      overlapsBossSilhouetteStrictAt(80, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(80, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);
    expect(
      overlapsPaddedBossSilhouetteAt(440, bossY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261463,
      wideGridBounds,
    );
    const subj = pool.spawn({ x: origX, y: bossY, damage: 55, isCrit: false, armorMitigated: false });
    pool.getActiveView();

    pool.setCorridorExclusion(corrMinX, corrMaxX, 345);
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });

    // Frame 0: must immediately glide RIGHT toward clear tx=440, NOT LEFT toward closer pad-violating tx=80!
    pool.update(16.6667);
    const liveF0 = pool.getActiveView().find((v) => v.id === subj.id);
    expect(liveF0).toBeDefined();
    expect(
      liveF0!.x,
      `L9304 uncapped grid glided LEFT (${liveF0!.x.toFixed(4)} < ${origX}) toward closer 0.25px Boss-pad cell tx=80`,
    ).toBeGreaterThan(origX + 10);

    for (let f = 1; f < 4; f += 1) {
      pool.update(16.6667);
      pool.getActiveView();
    }
    const view = pool.getActiveView();
    const live = view.find((v) => v.id === subj.id);
    expect(live).toBeDefined();
    expect(live!.x).toBeGreaterThan(bossRightEdge + halfW + 0.49);
    expect(
      overlapsPaddedBossSilhouette(live!, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryRelocateSlotOutOfBossSilhouette uncapped grid (L9304) glided popup to (${live!.x.toFixed(4)}, ${live!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1F-i (tryRelocateSlotOutOfNonBossFlippedBars discrete L9570): rejects belowY candidate inside the 0.5px Boss crown pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfH = boxHeight * 0.5;
    const bossX = 270;
    const bossY = 340;
    const bossHalfW = 60;
    const bossTop = 40;
    const bossBot = 40;
    const bossTopY = bossY - bossTop;
    const barMaxY = bossTopY - 0.25 - boxHeight - NON_BOSS_BAR_CLEAR_GAP_Y;
    const barMinY = barMaxY - 8;
    const barMinX = bossX - 40;
    const barMaxX = bossX + 40;
    const belowY = barMaxY + halfH + NON_BOSS_BAR_CLEAR_GAP_Y;

    expect(
      overlapsBossSilhouetteStrictAt(bossX, belowY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(bossX, belowY, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261464,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    pool.spawn({
      x: bossX,
      y: (barMinY + barMaxY) * 0.5,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    pool.setNonBossFlippedBarExclusions([barMinX, barMaxX, barMinY, barMaxY], 1);

    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const live = view[0]!;
    expect(overlapsRect(live, barMinX, barMaxX, barMinY, barMaxY)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live, bossX, bossY, bossHalfW, bossTop, bossBot),
      `tryRelocateSlotOutOfNonBossFlippedBars (L9570) placed popup at (${live.x.toFixed(4)}, ${live.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1F-ii (tryRelocateSlotOutOfNonBossFlippedBars grid L9651): rejects grid scan cell inside the 0.5px Boss silhouette pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padX = Math.max(SAFE_MARGIN_X, halfW + 4);
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);
    // rMinX = 200, rMaxX = 328 -> spanX = 128 -> cols = 4 -> grid cols: 200, 232, 264, 296, 328!
    // rMinY = 260, rMaxY = 388 -> spanY = 128 -> rows = 4 -> grid rows: 260, 292, 324, 356, 388!
    const gridBounds: RenderRoadBounds = {
      left: 200 - padX,
      right: 328 + padX,
      top: 260 - padY,
      bottom: 388 + padY,
      orientation: 'vertical',
    };
    const bossHalfW = 60;
    const bossBot = 90;
    const bossY = 350;
    const gridBossTop = 55; // bossY - gridBossTop = 295 > 270 + halfH (290) + 0.5 -> orig (220, 270) is clear of Boss!
    const bossX = 263.75 - bossHalfW - halfW;
    const corrMinX = 264.1 + halfW;
    const corrMaxX = 328 - halfW - 1;
    expect(corrMaxX).toBeGreaterThan(corrMinX);
    expect(270 + halfH).toBeLessThan(bossY - gridBossTop - BOSS_CROWN_CLAMP_PAD_PX);
    expect(
      overlapsBossSilhouetteStrictAt(264, 324, boxWidth, boxHeight, bossX, bossY, bossHalfW, gridBossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(264, 324, boxWidth, boxHeight, bossX, bossY, bossHalfW, gridBossTop, bossBot),
    ).toBe(true);

    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261465,
      gridBounds,
    );
    pool.setCorridorExclusion(corrMinX, corrMaxX, 410);
    const subj = pool.spawn({ x: 220, y: 270, damage: 55, isCrit: false, armorMitigated: false });
    pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: gridBossTop,
      bottomExtent: bossBot,
    });
    // Wide flipped bar [160, 370] x [250, 290] forces belowY = 290 + halfH + 2 = 312 (inside Boss at x=220, inside corridor at x=220+stepX),
    // entering grid scan where col tx=264 at y=324..388 is 0.25px inside Boss pad while col tx=328 is fully clear!
    pool.setNonBossFlippedBarExclusions([160, 370, 250, 290], 1);

    const view = pool.getActiveView();
    const live = view.find((v) => v.id === subj.id);
    expect(live).toBeDefined();
    expect(overlapsRect(live!, 160, 370, 250, 290)).toBe(false);
    expect(
      overlapsPaddedBossSilhouette(live!, bossX, bossY, bossHalfW, gridBossTop, bossBot),
      `tryRelocateSlotOutOfNonBossFlippedBars grid (L9651) placed popup at (${live!.x.toFixed(4)}, ${live!.y.toFixed(4)}) inside 0.5px Boss pad`,
    ).toBe(false);
  });

  it('R145-1G (holdSlotOutsideOwnBody L10410 & L10478): moving escort never pushes popup into the 0.5px Boss pad and escapes cleanly clear of both own body and Boss pad', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const bossY = 300;
    const bossHalfW = 55;
    const bossTop = 45;
    const bossBot = 45;
    const er = 14;
    const bodyHalfX = halfW + er + NON_BOSS_HULL_RIM_PAD_PX;

    const poolEsc = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261467,
      ROAD_BOUNDS,
    );
    // Spawn above escort at (270, bossY + er + 30) so baseAnchorY = bossY, then advance past ENTITY_FOLLOW_MS
    // and lock Boss + escort geometry to the popup's settled post-drift X coordinate!
    poolEsc.spawn({
      targetId: 'escort-escape-10478',
      x: 270,
      y: bossY + er + 30,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: bossY + er + 30,
      entityRadius: er,
    });
    poolEsc.update(140);
    const settled = poolEsc.getActiveView()[0]!;
    const escSpawnX = settled.x;
    const dynPaddedBossLeftX = escSpawnX + 0.35;
    const dynStrictBossLeftX = dynPaddedBossLeftX + BOSS_CROWN_CLAMP_PAD_PX;
    const dynBossX = dynStrictBossLeftX + bossHalfW + halfW;
    const escInitEx = escSpawnX - bodyHalfX - 0.05;

    poolEsc.setBossSilhouetteExclusion(dynBossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    // First move escort far left at bossY (completely clear horizontally so holdSlotOutsideOwnBody doesn't lift Y!),
    // then park at exact padded own-body edge (escInitEx - 0.5) so mid.x stays exact escSpawnX!
    poolEsc.syncTargetPositions((id) =>
      id === 'escort-escape-10478' ? { x: escInitEx - 20, y: bossY } : null,
    );
    poolEsc.syncTargetPositions((id) =>
      id === 'escort-escape-10478' ? { x: escInitEx - 0.5, y: bossY } : null,
    );
    const mid = poolEsc.getActiveView()[0]!;
    expect(mid.x).toBeCloseTo(escSpawnX, 4);
    expect(mid.y).toBeCloseTo(bossY, 4);

    // Escort advances +0.15px right -> strict own-body overlap!
    // Primary hold (L10410) & escape side=1 (L10478) both propose paddedRightX = dynStrictBossLeftX - 0.25 (0.25px inside Boss pad!).
    const escNextEx = escInitEx + 0.15;
    const escPaddedRightX = escNextEx + bodyHalfX + BOSS_CROWN_CLAMP_PAD_PX;
    expect(escPaddedRightX).toBeCloseTo(dynStrictBossLeftX - 0.25, 6);
    expect(
      overlapsBossSilhouetteStrictAt(escPaddedRightX, bossY, boxWidth, boxHeight, dynBossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(escPaddedRightX, bossY, boxWidth, boxHeight, dynBossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    poolEsc.syncTargetPositions((id) =>
      id === 'escort-escape-10478' ? { x: escNextEx, y: bossY } : null,
    );

    const viewEsc = poolEsc.getActiveView();
    expect(viewEsc).toHaveLength(1);
    const liveEsc = viewEsc[0]!;
    expect(overlapsPaddedBossSilhouette(liveEsc, dynBossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
    expect(overlapsOwnNonBossBody(liveEsc, escNextEx, bossY, er)).toBe(false);
    const escortPadClearX = Math.abs(liveEsc.x - escNextEx) >= bodyHalfX + BOSS_CROWN_CLAMP_PAD_PX - 1e-4;
    const escortPadClearY =
      Math.abs(liveEsc.y - bossY) >=
      boxHeight * 0.5 + er + NON_BOSS_HULL_RIM_PAD_PX + BOSS_CROWN_CLAMP_PAD_PX - 1e-4;
    expect(
      escortPadClearX || escortPadClearY,
      `holdSlotOutsideOwnBody (L10410/L10478) shoved into Boss pad and bounced back into escort pad at (${liveEsc.x.toFixed(4)}, ${liveEsc.y.toFixed(4)})`,
    ).toBe(true);

    let prevX = liveEsc.x;
    const escapedY = liveEsc.y;
    for (let f = 0; f < 6; f += 1) {
      poolEsc.update(16.6667);
      const cur = poolEsc.getActiveView()[0]!;
      expect(overlapsPaddedBossSilhouette(cur, dynBossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
      expect(overlapsOwnNonBossBody(cur, escNextEx, bossY, er)).toBe(false);
      expect(Math.abs(cur.y - escapedY)).toBeLessThan(1e-4);
      expect(Math.abs(cur.x - prevX)).toBeLessThan(0.25);
      prevX = cur.x;
    }
  });

  it('R145-1H-i (holdSlotOutsideBossSilhouette L10730-10749): left-wall and ceiling-clamped 0.5px Boss pad encroachments trigger escape', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const rMinX = flightMinX(ROAD_BOUNDS, boxWidth);
    const rMinY = flightMinY(ROAD_BOUNDS, boxHeight);

    // Left-wall clamped 0.3px pad encroachment
    {
      const bossHalfW = 55;
      const bossTop = 40;
      const bossBot = 40;
      const bossY = 300;
      const initBossX = rMinX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261468,
        ROAD_BOUNDS,
      );
      pool.setBossSilhouetteExclusion(initBossX, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const spawned = pool.spawn({ x: rMinX, y: bossY, damage: 55, isCrit: false, armorMitigated: false });
      expect(spawned.x).toBeCloseTo(rMinX, 6);
      pool.getActiveView();

      const nextBossX = initBossX - 0.3;
      expect(
        overlapsBossSilhouetteStrictAt(rMinX, bossY, boxWidth, boxHeight, nextBossX, bossY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsPaddedBossSilhouetteAt(rMinX, bossY, boxWidth, boxHeight, nextBossX, bossY, bossHalfW, bossTop, bossBot),
      ).toBe(true);

      pool.setBossSilhouetteExclusion(nextBossX, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const live = pool.getActiveView()[0]!;
      expect(
        overlapsPaddedBossSilhouette(live, nextBossX, bossY, bossHalfW, bossTop, bossBot),
        `Wall-clamped popup remained inside 0.5px Boss pad at (${live.x.toFixed(4)}, ${live.y.toFixed(4)})`,
      ).toBe(false);
      expect(live.x).toBeCloseTo(rMinX, 4);
    }

    // Ceiling-clamped 0.3px pad encroachment
    {
      const bossHalfW = 55;
      const bossTop = 40;
      const bossBot = 40;
      const bossX = 270;
      const initBossY = rMinY + bossTop + halfH + BOSS_CROWN_CLAMP_PAD_PX;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261469,
        ROAD_BOUNDS,
      );
      pool.setBossSilhouetteExclusion(bossX, initBossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const spawned = pool.spawn({ x: bossX, y: rMinY, damage: 55, isCrit: false, armorMitigated: false });
      expect(spawned.y).toBeCloseTo(rMinY, 6);
      pool.getActiveView();

      const nextBossY = initBossY - 0.3;
      pool.setBossSilhouetteExclusion(bossX, nextBossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const live = pool.getActiveView()[0]!;
      expect(
        overlapsPaddedBossSilhouette(live, bossX, nextBossY, bossHalfW, bossTop, bossBot),
        `Ceiling-clamped popup remained inside 0.5px Boss crown pad at (${live.x.toFixed(4)}, ${live.y.toFixed(4)})`,
      ).toBe(false);
    }
  });

  it('R145-1H-ii (holdSlotOutsideBossSilhouette escape filter L10791): rejects ceiling-clamped side=0 inside 0.5px Boss pad and picks clear side=1 below jaw', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const rMinX = flightMinX(ROAD_BOUNDS, boxWidth);
    const rMinY = flightMinY(ROAD_BOUNDS, boxHeight);

    const bossHalfW = 55;
    const bossTop = 25;
    const bossBot = 45;
    const bossY = rMinY + bossTop + halfH + 0.25;
    const initBossX = rMinX + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261470,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(initBossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const startY = bossY - bossTop + 4;
    const spawned = pool.spawn({ x: rMinX, y: startY, damage: 55, isCrit: false, armorMitigated: false });
    expect(spawned.x).toBeCloseTo(rMinX, 6);
    pool.getActiveView();

    const nextBossX = initBossX - 2;
    expect(
      overlapsBossSilhouetteStrictAt(rMinX, rMinY, boxWidth, boxHeight, nextBossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(false);
    expect(
      overlapsPaddedBossSilhouetteAt(rMinX, rMinY, boxWidth, boxHeight, nextBossX, bossY, bossHalfW, bossTop, bossBot),
    ).toBe(true);

    pool.setBossSilhouetteExclusion(nextBossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const live = pool.getActiveView()[0]!;
    expect(
      overlapsPaddedBossSilhouette(live, nextBossX, bossY, bossHalfW, bossTop, bossBot),
      `Escape candidate filter (L10791) accepted ceiling-clamped side=0 inside 0.5px Boss pad at (${live.x.toFixed(4)}, ${live.y.toFixed(4)})`,
    ).toBe(false);
    expect(live.y).toBeGreaterThanOrEqual(bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX - 1e-4);
  });

  it('R145-1H-steady (moving Boss 1-ULP steady state & zero horizontal flip): continuous Boss sweep across IEEE-754 1-ULP positions never triggers spurious flips or jitter', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const bossHalfW = 55;
    const bossTop = 40;
    const bossBot = 40;

    let ulpBossX = Number.NaN;
    for (let step = 0; step < 200; step += 1) {
      const candidateBx = 240 + step * 0.1;
      const paddedRight = candidateBx + (halfW + bossHalfW) + BOSS_CROWN_CLAMP_PAD_PX;
      const ulpDiff = paddedRight - candidateBx - (halfW + bossHalfW + BOSS_CROWN_CLAMP_PAD_PX);
      if (ulpDiff < 0 && Math.abs(ulpDiff) < 1e-12) {
        ulpBossX = candidateBx;
        break;
      }
    }
    expect(Number.isFinite(ulpBossX)).toBe(true);

    const paddedRightX = ulpBossX + (halfW + bossHalfW) + BOSS_CROWN_CLAMP_PAD_PX;
    let bossY = 300;
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 36, lifetimeMs: 900 } },
      20261471,
      ROAD_BOUNDS,
    );
    pool.setBossSilhouetteExclusion(ulpBossX, bossY, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const spawned = pool.spawn({
      x: paddedRightX,
      y: bossY + bossBot + halfH + BOSS_CROWN_CLAMP_PAD_PX + 0.4,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.x).toBe(paddedRightX);

    let prevY = spawned.y;
    for (let f = 0; f < 10; f += 1) {
      bossY -= 0.75;
      pool.setBossSilhouetteExclusion(ulpBossX, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      pool.update(16.6667);
      const live = pool.getActiveView()[0]!;
      expect(live.x).toBe(paddedRightX);
      expect(live.y).toBeLessThan(prevY);
      expect(overlapsPaddedBossSilhouette(live, ulpBossX, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
      prevY = live.y;
    }

    let sweepBx = 240;
    let sweepBy = 320;
    const sweepPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 2000 } },
      20261472,
      ROAD_BOUNDS,
    );
    sweepPool.setBossSilhouetteExclusion(sweepBx, sweepBy, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const initRightX = sweepBx + bossHalfW + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    sweepPool.spawn({ x: initRightX, y: sweepBy, damage: 55, isCrit: false, armorMitigated: false });
    let prevX = initRightX;
    for (let f = 0; f < 60; f += 1) {
      sweepBx += 0.35;
      sweepBy -= 0.25;
      sweepPool.setBossSilhouetteExclusion(sweepBx, sweepBy, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      sweepPool.update(16.6667);
      const live = sweepPool.getActiveView()[0]!;
      expect(live.x).toBeGreaterThan(sweepBx + bossHalfW + halfW);
      expect(Math.abs(live.x - prevX)).toBeLessThanOrEqual(1.0);
      expect(overlapsPaddedBossSilhouette(live, sweepBx, sweepBy, bossHalfW, bossTop, bossBot)).toBe(false);
      prevX = live.x;
    }

    // Preexisting-pad stability (overlapsPrevBoss parity): micro-jitter must NOT trigger spurious escape jump.
    const prePool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261473,
      ROAD_BOUNDS,
    );
    const rMinX = flightMinX(ROAD_BOUNDS, boxWidth);
    const preBossX = rMinX + bossHalfW + halfW + 0.25;
    prePool.spawn({ x: rMinX, y: 300, damage: 55, isCrit: false, armorMitigated: false });
    prePool.setBossSilhouetteExclusion(preBossX, 300, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const beforePre = prePool.getActiveView()[0]!;
    expect(beforePre.x).toBeCloseTo(rMinX, 4);
    expect(beforePre.y).toBeCloseTo(300, 4);

    prePool.setBossSilhouetteExclusion(preBossX, 300.05, bossHalfW, {
      halfWidth: bossHalfW,
      topExtent: bossTop,
      bottomExtent: bossBot,
    });
    const afterPre = prePool.getActiveView()[0]!;
    expect(afterPre.x).toBeCloseTo(rMinX, 4);
    expect(afterPre.y).toBeCloseTo(300, 4);
  });

  it('R145-1I-i (tryRelocateOverlappingSlot Stage 1 L10967): rejects cardinal candidate inside the 0.5px Boss crown pad', () => {
    interface InternalRelocSlot {
      id: number;
      x: number;
      y: number;
      boxWidth: number;
      boxHeight: number;
      sepOffsetX: number;
      sepOffsetY: number;
      rendered: boolean;
    }
    interface InternalRelocPool {
      readonly slots: ReadonlyArray<InternalRelocSlot>;
      readonly activeIndicesScratch: Int32Array;
      readonly colHasRect: Uint8Array;
      readonly colMinX: Float64Array;
      readonly colMaxX: Float64Array;
      readonly colMinY: Float64Array;
      readonly colMaxY: Float64Array;
      readonly colStartX: Float64Array;
      readonly colStartY: Float64Array;
      tryRelocateOverlappingSlot(
        activeLen: number,
        slotOrderIdx: number,
        blockerOrderIdx: number,
        minX: number,
        minY: number,
        respectCorridor?: boolean,
        respectBossCrown?: boolean,
        respectBossSilhouette?: boolean,
        respectOwnBody?: boolean,
        respectFlippedBars?: boolean,
      ): boolean;
    }

    const setupRelocState = (
      pool: DamageNumberPool,
      rMinX: number,
      rMaxX: number,
      rMinY: number,
      rMaxY: number,
      ids: readonly number[],
    ): { internal: InternalRelocPool; slots: InternalRelocSlot[] } => {
      const internal = pool as unknown as InternalRelocPool;
      const slots: InternalRelocSlot[] = [];
      for (let k = 0; k < ids.length; k += 1) {
        const idx = internal.slots.findIndex((s) => s.id === ids[k]);
        expect(idx).toBeGreaterThanOrEqual(0);
        const s = internal.slots[idx]!;
        internal.activeIndicesScratch[k] = idx;
        internal.colHasRect[k] = 1;
        internal.colMinX[k] = rMinX;
        internal.colMaxX[k] = rMaxX;
        internal.colMinY[k] = rMinY;
        internal.colMaxY[k] = rMaxY;
        internal.colStartX[k] = s.x;
        internal.colStartY[k] = s.y;
        slots.push(s);
      }
      return { internal, slots };
    };

    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfH = boxHeight * 0.5;
    const bReqX = Math.max(24, boxWidth + OVERLAP_GAP_X) + 0.5;
    const bReqY = Math.max(24, boxHeight + OVERLAP_GAP_Y) + 0.5;

    // Stage 1 (L10967): c=0 (blocker.y + bReqY) lands 0.25px inside the 0.5px Boss crown pad!
    {
      const bossX = 270;
      const bossY = 390;
      const bossHalfW = 55;
      const bossTop = 40;
      const bossBot = 40;
      const blockerY = bossY - bossTop - 0.25 - halfH - bReqY;
      const cand0Y = blockerY + bReqY;
      expect(
        overlapsBossSilhouetteStrictAt(bossX, cand0Y, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsPaddedBossSilhouetteAt(bossX, cand0Y, boxWidth, boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
      ).toBe(true);

      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261475,
        ROAD_BOUNDS,
      );
      pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const b0 = pool.spawn({ x: bossX, y: blockerY, damage: 77, isCrit: false, armorMitigated: false });
      const bTop = pool.spawn({ x: bossX, y: blockerY - bReqY, damage: 78, isCrit: false, armorMitigated: false });
      const bLeft = pool.spawn({ x: bossX - bReqX, y: blockerY, damage: 79, isCrit: false, armorMitigated: false });
      const bRight = pool.spawn({ x: bossX + bReqX, y: blockerY, damage: 80, isCrit: false, armorMitigated: false });
      const m = pool.spawn({ x: 120, y: 120, damage: 55, isCrit: false, armorMitigated: false });

      const { internal, slots } = setupRelocState(pool, 90, 450, 100, 760, [b0.id, bTop.id, bLeft.id, bRight.id, m.id]);
      // Place m directly overlapping b0 at (bossX, blockerY) so Stage 1 c=0 (cand0Y, dist=bReqY) is closest open candidate!
      const mSlot = slots[4]!;
      mSlot.x = bossX;
      mSlot.y = blockerY;
      internal.colStartX[4] = bossX;
      internal.colStartY[4] = blockerY;

      const moved = internal.tryRelocateOverlappingSlot(5, 4, 0, 24, 24, false, false, true, false, false);
      expect(moved).toBe(true);
      expect(
        overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
        `tryRelocateOverlappingSlot Stage 1 (L10967) placed slot at (${mSlot.x.toFixed(4)}, ${mSlot.y.toFixed(4)}) inside 0.5px Boss pad`,
      ).toBe(false);
    }
  });

  it('R145-1I-ii (tryRelocateOverlappingSlot Stage 2 L11095): rejects expanding ring grid candidate inside the 0.5px Boss pad', () => {
    interface InternalRelocSlot {
      id: number;
      x: number;
      y: number;
      boxWidth: number;
      boxHeight: number;
      rendered: boolean;
    }
    interface InternalRelocPool {
      readonly slots: ReadonlyArray<InternalRelocSlot>;
      readonly activeIndicesScratch: Int32Array;
      readonly colHasRect: Uint8Array;
      readonly colMinX: Float64Array;
      readonly colMaxX: Float64Array;
      readonly colMinY: Float64Array;
      readonly colMaxY: Float64Array;
      readonly colStartX: Float64Array;
      readonly colStartY: Float64Array;
      tryRelocateOverlappingSlot(
        activeLen: number,
        slotOrderIdx: number,
        blockerOrderIdx: number,
        minX: number,
        minY: number,
        respectCorridor?: boolean,
        respectBossCrown?: boolean,
        respectBossSilhouette?: boolean,
        respectOwnBody?: boolean,
        respectFlippedBars?: boolean,
      ): boolean;
    }
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const bReqX = Math.max(24, boxWidth + OVERLAP_GAP_X) + 0.5;
    // Stage 2 (L11095): Expanding ring grid scan hits ringRightX (0.25px inside 0.5px Boss left pad) when Stage 1 fails!
    {
      const origX = 200;
      const origY = 300;
      const rMinX = 50;
      const rMaxX = 390;
      const stepX = Math.max(
        16,
        Math.min(46, Math.ceil(boxWidth * 0.52), Math.max(24, Math.floor((rMaxX - rMinX) * 0.16))),
      );
      let clearRing = 1;
      while (clearRing <= 3 && clearRing * stepX < bReqX) {
        clearRing += 1;
      }
      expect(clearRing).toBeLessThanOrEqual(3);
      const ringRightX = origX + clearRing * stepX;
      const corrMinX = origX + halfW + 1;
      const tightCorrMaxX = ringRightX - halfW - 0.1;
      const bossHalfW = 45;
      const bossTop = 40;
      const bossBot = 40;
      const bossX = ringRightX + halfW + bossHalfW + 0.25;
      expect(ringRightX - halfW).toBeGreaterThan(tightCorrMaxX);
      expect(ringRightX - 0.25 - halfW).toBeLessThan(tightCorrMaxX);
      expect(
        overlapsBossSilhouetteStrictAt(ringRightX, origY, boxWidth, boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsPaddedBossSilhouetteAt(ringRightX, origY, boxWidth, boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(true);

      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261478,
        ROAD_BOUNDS,
      );
      pool.setCorridorExclusion(corrMinX, tightCorrMaxX, 400);
      pool.setBossSilhouetteExclusion(bossX, origY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const b0 = pool.spawn({ x: origX, y: origY, damage: 77, isCrit: false, armorMitigated: false });
      const bLeft = pool.spawn({ x: origX - bReqX, y: origY, damage: 78, isCrit: false, armorMitigated: false });
      const m = pool.spawn({ x: 120, y: 120, damage: 55, isCrit: false, armorMitigated: false });

      const internal = pool as unknown as InternalRelocPool;
      const ids = [b0.id, bLeft.id, m.id];
      const slots: InternalRelocSlot[] = [];
      for (let k = 0; k < ids.length; k += 1) {
        const idx = internal.slots.findIndex((s) => s.id === ids[k]);
        const s = internal.slots[idx]!;
        internal.activeIndicesScratch[k] = idx;
        internal.colHasRect[k] = 1;
        internal.colMinX[k] = rMinX;
        internal.colMaxX[k] = rMaxX;
        internal.colMinY[k] = origY;
        internal.colMaxY[k] = origY;
        internal.colStartX[k] = s.x;
        internal.colStartY[k] = s.y;
        slots.push(s);
      }
      const mSlot = slots[2]!;
      mSlot.x = origX;
      mSlot.y = origY;
      internal.colStartX[2] = origX;
      internal.colStartY[2] = origY;

      const moved = internal.tryRelocateOverlappingSlot(3, 2, 0, 24, 24, true, false, true, false, false);
      // Before fix: Stage 2 accepts ringRightX (0.25px inside Boss pad) -> moved=true and overlapsPaddedBossSilhouetteAt=true!
      // After fix: Stage 2 rejects ringRightX (no other open spot inside this 1D band) -> moved=false and slot never enters Boss pad!
      if (moved) {
        expect(
          overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
          `tryRelocateOverlappingSlot Stage 2 (L11095) placed slot at (${mSlot.x.toFixed(4)}, ${mSlot.y.toFixed(4)}) inside 0.5px Boss pad`,
        ).toBe(false);
      }
      expect(
        overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
    }
  });

  it('R145-1I-iii (tryRelocateOverlappingSlot Stage 2b L11203): rejects wide crit plate diagonal candidate inside the 0.5px Boss pad', () => {
    interface InternalRelocSlot {
      id: number;
      x: number;
      y: number;
      boxWidth: number;
      boxHeight: number;
      rendered: boolean;
    }
    interface InternalRelocPool {
      readonly slots: ReadonlyArray<InternalRelocSlot>;
      readonly activeIndicesScratch: Int32Array;
      readonly colHasRect: Uint8Array;
      readonly colMinX: Float64Array;
      readonly colMaxX: Float64Array;
      readonly colMinY: Float64Array;
      readonly colMaxY: Float64Array;
      readonly colStartX: Float64Array;
      readonly colStartY: Float64Array;
      tryRelocateOverlappingSlot(
        activeLen: number,
        slotOrderIdx: number,
        blockerOrderIdx: number,
        minX: number,
        minY: number,
        respectCorridor?: boolean,
        respectBossCrown?: boolean,
        respectBossSilhouette?: boolean,
        respectOwnBody?: boolean,
        respectFlippedBars?: boolean,
      ): boolean;
    }
    // Stage 2b (L11203): Ultra-wide crit plate diagonal wc=1 (origX + 52, origY + cReqY) lands 0.25px inside Boss pad!
    {
      const critSize = probeBoxSize(999999, true);
      expect(critSize.boxWidth).toBeGreaterThan(125);
      const cHalfW = critSize.boxWidth * 0.5;
      const cReqY = Math.max(24, critSize.boxHeight + OVERLAP_GAP_Y) + 0.5;
      const origX = 270;
      const origY = 300;
      const wcTargetX = origX + 52;
      const wcTargetY = origY + cReqY;
      const bossHalfW = 40;
      const bossTop = 40;
      const bossBot = 40;
      const bossX = wcTargetX + cHalfW + bossHalfW + 0.25;
      expect(
        overlapsBossSilhouetteStrictAt(wcTargetX, wcTargetY, critSize.boxWidth, critSize.boxHeight, bossX, wcTargetY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsPaddedBossSilhouetteAt(wcTargetX, wcTargetY, critSize.boxWidth, critSize.boxHeight, bossX, wcTargetY, bossHalfW, bossTop, bossBot),
      ).toBe(true);

      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, crit: { risePx: 0, lifetimeMs: 900 } },
        20261479,
        { left: 20, right: 540, top: 80, bottom: 700, orientation: 'vertical' },
      );
      pool.setBossSilhouetteExclusion(bossX, wcTargetY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const b0 = pool.spawn({ x: origX, y: origY, damage: 999999, isCrit: true, armorMitigated: false });
      const bBelowLeft = pool.spawn({ x: origX - 80, y: wcTargetY, damage: 55, isCrit: false, armorMitigated: false });
      const bAbove = pool.spawn({ x: origX + 35, y: origY - cReqY, damage: 55, isCrit: false, armorMitigated: false });
      const m = pool.spawn({ x: 160, y: 560, damage: 999999, isCrit: true, armorMitigated: false });

      const internal = pool as unknown as InternalRelocPool;
      const ids = [b0.id, bBelowLeft.id, bAbove.id, m.id];
      const slots: InternalRelocSlot[] = [];
      for (let k = 0; k < ids.length; k += 1) {
        const idx = internal.slots.findIndex((s) => s.id === ids[k]);
        const s = internal.slots[idx]!;
        internal.activeIndicesScratch[k] = idx;
        internal.colHasRect[k] = 1;
        internal.colMinX[k] = origX - 150;
        internal.colMaxX[k] = origX + 150;
        internal.colMinY[k] = origY - cReqY;
        internal.colMaxY[k] = wcTargetY;
        internal.colStartX[k] = s.x;
        internal.colStartY[k] = s.y;
        slots.push(s);
      }
      const bBelowSlot = slots[1]!;
      bBelowSlot.x = wcTargetX - 0.1 - (bBelowSlot.boxWidth * 0.5 + cHalfW + OVERLAP_GAP_X);
      const mSlot = slots[3]!;
      mSlot.rendered = true;
      mSlot.x = origX;
      mSlot.y = origY;
      internal.colStartX[3] = origX;
      internal.colStartY[3] = origY;

      const moved = internal.tryRelocateOverlappingSlot(4, 3, 0, 24, 24, false, false, true, false, false);
      expect(moved).toBe(true);
      expect(
        overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, wcTargetY, bossHalfW, bossTop, bossBot),
        `tryRelocateOverlappingSlot Stage 2b (L11203) placed wide crit at (${mSlot.x.toFixed(4)}, ${mSlot.y.toFixed(4)}) inside 0.5px Boss pad`,
      ).toBe(false);
    }
  });

  it('R145-1I-iv (tryRelocateOverlappingSlot Stage 3 L11310): rejects opposite corridor flank oppX inside the 0.5px Boss pad', () => {
    interface InternalRelocSlot {
      id: number;
      x: number;
      y: number;
      boxWidth: number;
      boxHeight: number;
      rendered: boolean;
    }
    interface InternalRelocPool {
      readonly slots: ReadonlyArray<InternalRelocSlot>;
      readonly activeIndicesScratch: Int32Array;
      readonly colHasRect: Uint8Array;
      readonly colMinX: Float64Array;
      readonly colMaxX: Float64Array;
      readonly colMinY: Float64Array;
      readonly colMaxY: Float64Array;
      readonly colStartX: Float64Array;
      readonly colStartY: Float64Array;
      tryRelocateOverlappingSlot(
        activeLen: number,
        slotOrderIdx: number,
        blockerOrderIdx: number,
        minX: number,
        minY: number,
        respectCorridor?: boolean,
        respectBossCrown?: boolean,
        respectBossSilhouette?: boolean,
        respectOwnBody?: boolean,
        respectFlippedBars?: boolean,
      ): boolean;
    }
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const bReqY = Math.max(24, boxHeight + OVERLAP_GAP_Y) + 0.5;
    // Stage 3 (L11310): Opposite corridor flank oppX = s3RightEdge lands 0.25px inside the 0.5px Boss pad!
    {
      const origY = 300;
      const corrMinX = 225;
      const leftEdge = corrMinX - halfW - CORRIDOR_FLANK_PAD_PX;
      const wideCorrMaxX = leftEdge + 135.9 - halfW - CORRIDOR_FLANK_PAD_PX;
      const s3RightEdge = wideCorrMaxX + halfW + CORRIDOR_FLANK_PAD_PX;
      expect(s3RightEdge - leftEdge).toBeCloseTo(135.9, 4);
      const bossHalfW = 25;
      const bossTop = 16;
      const bossBot = 16;
      const bossX = s3RightEdge - halfW - bossHalfW - 0.25;
      expect(
        overlapsPaddedBossSilhouetteAt(leftEdge, origY, boxWidth, boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsBossSilhouetteStrictAt(s3RightEdge, origY, boxWidth, boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(
        overlapsPaddedBossSilhouetteAt(s3RightEdge, origY, boxWidth, boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(true);

      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261480,
        { left: 20, right: 560, top: 80, bottom: 700, orientation: 'vertical' },
      );
      pool.setCorridorExclusion(corrMinX, wideCorrMaxX, 460);
      pool.setBossSilhouetteExclusion(bossX, origY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      const b0 = pool.spawn({ x: leftEdge, y: origY, damage: 71, isCrit: false, armorMitigated: false });
      const b1 = pool.spawn({ x: leftEdge, y: origY + bReqY, damage: 72, isCrit: false, armorMitigated: false });
      const b2 = pool.spawn({ x: leftEdge, y: origY - bReqY, damage: 73, isCrit: false, armorMitigated: false });
      const m = pool.spawn({ x: 420, y: 500, damage: 55, isCrit: false, armorMitigated: false });

      const internal = pool as unknown as InternalRelocPool;
      const ids = [b0.id, b1.id, b2.id, m.id];
      const slots: InternalRelocSlot[] = [];
      for (let k = 0; k < ids.length; k += 1) {
        const idx = internal.slots.findIndex((s) => s.id === ids[k]);
        const s = internal.slots[idx]!;
        internal.activeIndicesScratch[k] = idx;
        internal.colHasRect[k] = 1;
        internal.colMinX[k] = leftEdge;
        internal.colMaxX[k] = s3RightEdge + 40;
        internal.colMinY[k] = origY - bReqY;
        internal.colMaxY[k] = origY + bReqY;
        internal.colStartX[k] = s.x;
        internal.colStartY[k] = s.y;
        slots.push(s);
      }
      const mSlot = slots[3]!;
      mSlot.x = leftEdge;
      mSlot.y = origY;
      internal.colStartX[3] = leftEdge;
      internal.colStartY[3] = origY;

      const moved = internal.tryRelocateOverlappingSlot(4, 3, 0, 24, 24, true, false, true, false, false);
      if (moved) {
        expect(
          overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
          `tryRelocateOverlappingSlot Stage 3 (L11310) placed slot at (${mSlot.x.toFixed(4)}, ${mSlot.y.toFixed(4)}) inside 0.5px Boss pad`,
        ).toBe(false);
      }
      expect(
        overlapsPaddedBossSilhouetteAt(mSlot.x, mSlot.y, mSlot.boxWidth, mSlot.boxHeight, bossX, origY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
    }
  });

  it('R145-1J (graded fallback gate preservation): exercises L3374 allowPreexistingBossPad AND L4879/L5020/L5182 avoidPaddedBossSilhouette non-vacuously', () => {
    const { boxWidth, boxHeight } = probeBoxSize(55);
    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const padY = Math.max(SAFE_MARGIN_Y, halfH + 4);
    const minY = ROAD_BOUNDS.top + padY;

    // 1. L3374 (allowPreexistingBossPad = true): slot rises from preexisting Boss-pad top edge into flipped bar
    // directly above -> primary belowY rejected by allowPreexistingBossPad=false, rollback to (prevX, prevY) MUST hit L3374!
    {
      const bossX = 270;
      const bossY = 300;
      const bossHalfW = 55;
      const bossTop = 40;
      const bossBot = 40;
      const prePadTopY = bossY - bossTop - halfH - 0.25;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 28, lifetimeMs: 900 } },
        20261481,
        ROAD_BOUNDS,
      );
      const item = pool.spawn({ x: bossX, y: prePadTopY, damage: 55, isCrit: false, armorMitigated: false });
      pool.getActiveView();
      pool.setBossSilhouetteExclusion(bossX, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      // Bar sits 0.25px above prePadTopY's top edge so rising during update() hits it, while prePadTopY clears it!
      const barMaxY = prePadTopY - halfH - 0.25;
      const barMinY = barMaxY - 12;
      pool.setNonBossFlippedBarExclusions([bossX - 40, bossX + 40, barMinY, barMaxY], 1);
      pool.update(60);
      const live = pool.getActiveView().find((v) => v.id === item.id);
      expect(live).toBeDefined();
      // Held cleanly at prePadTopY via L3374 allowPreexistingBossPad=true rollback!
      expect(live!.y).toBeCloseTo(prePadTopY, 3);
      expect(
        overlapsBossSilhouetteStrictAt(live!.x, live!.y, live!.boxWidth, live!.boxHeight, bossX, bossY, bossHalfW, bossTop, bossBot),
      ).toBe(false);
      expect(overlapsRect(live!, bossX - 40, bossX + 40, barMinY, barMaxY)).toBe(false);
    }

    // 2. L4879 (tryPickEntityDodgePocket shoulder pocket avoidPaddedBossSilhouette=true):
    // Top-clamped escort forces shoulder pocket; preferred shoulder (ex+wideOffX) sits 0.25px inside Boss pad -> rejected!
    {
      const er = 18;
      const ex = 270;
      const ey = minY + 4;
      const wideOffX = er + halfW + SHOULDER_CLEAR_GAP_X;
      const bossHalfW = 45;
      const bossTop = 45;
      const bossBot = 45;
      // Put Boss on BOTH flanks? No: put Boss on preferred side (+wideOffX) so preferred shoulder is 0.25px inside Boss pad!
      // Test both +1 and -1 sides by placing Boss on +wideOffX and verifying popup clears Boss pad (flips to -wideOffX).
      const bossX = ex + wideOffX + halfW + bossHalfW + 0.25;
      const spawnPool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261482,
        ROAD_BOUNDS,
      );
      spawnPool.setBossSilhouetteExclusion(bossX, ey, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      // Block left shoulder so BOTH preferredSide=+1 and preferredSide=-1 must evaluate right shoulder (+wideOffX) at L4877!
      spawnPool.setNonBossFlippedBarExclusions([ex - 140, ex - halfW - 4, minY - 10, ey + 30], 1);
      const s = spawnPool.spawn({
        targetId: 'escort-l4879',
        x: ex,
        y: ey,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        entityX: ex,
        entityY: ey,
        entityRadius: er,
      });
      expect(overlapsPaddedBossSilhouette(s, bossX, ey, bossHalfW, bossTop, bossBot)).toBe(false);
    }

    // 3. L5020 (tryPickEntityDodgePocket belowFeetY pocket avoidPaddedBossSilhouette=true):
    // Top-clamped escort with both shoulders blocked by flipped bars forces belowFeetY; Boss placed 0.25px below belowFeetY!
    {
      const er = 18;
      const ex = 270;
      const ey = minY + 4;
      const belowFeetY = ey + er + halfH + 4;
      const bossHalfW = 50;
      const bossTop = 25;
      const bossBot = 25;
      const bossY = belowFeetY + halfH + bossTop + 0.25;
      const spawnPool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261483,
        ROAD_BOUNDS,
      );
      spawnPool.setBossSilhouetteExclusion(ex, bossY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      spawnPool.setNonBossFlippedBarExclusions(
        [
          ex - 140, ex - halfW - 4, minY - 10, ey + 30,
          ex + halfW + 4, ex + 140, minY - 10, ey + 30,
        ],
        2,
      );
      const s = spawnPool.spawn({
        targetId: 'escort-l5020',
        x: ex,
        y: ey,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        entityX: ex,
        entityY: ey,
        entityRadius: er,
      });
      expect(overlapsPaddedBossSilhouette(s, ex, bossY, bossHalfW, bossTop, bossBot)).toBe(false);
    }

    // 4. L5182 (tryPickEntityDodgePocket belowBarY fallback avoidPaddedBossSilhouette=true):
    // Top-clamped escort with shoulders & belowFeetY covered by flipped bar -> forces belowBarY; Boss placed 0.25px inside pad on +side!
    {
      const er = 18;
      const ex = 270;
      const ey = minY + 4;
      const wideOffX = er + halfW + SHOULDER_CLEAR_GAP_X;
      const barMaxY = ey + er + halfH + 10;
      const belowBarY = barMaxY + halfH + 4; // >= NON_BOSS_BAR_CLEAR_GAP_Y
      const bossHalfW = 45;
      const bossTop = 30;
      const bossBot = 30;
      const bossX = ex + wideOffX + halfW + bossHalfW + 0.25;
      const spawnPool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
        20261484,
        ROAD_BOUNDS,
      );
      spawnPool.setBossSilhouetteExclusion(bossX, belowBarY, bossHalfW, {
        halfWidth: bossHalfW,
        topExtent: bossTop,
        bottomExtent: bossBot,
      });
      spawnPool.setNonBossFlippedBarExclusions(
        [ex - 140, ex + 140, minY - 10, barMaxY],
        1,
      );
      const s = spawnPool.spawn({
        targetId: 'escort-l5182',
        x: ex,
        y: ey,
        damage: 55,
        isCrit: false,
        armorMitigated: false,
        entityX: ex,
        entityY: ey,
        entityRadius: er,
      });
      expect(overlapsPaddedBossSilhouette(s, bossX, belowBarY, bossHalfW, bossTop, bossBot)).toBe(false);
    }
  });
});
