import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const BOSS_WARNING_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const WIDE_TEST_ROAD_BOUNDS: RenderRoadBounds = {
  left: 20,
  right: 520,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const ENTITY_CORE_RATIO = 0.72;
const NON_BOSS_HULL_RIM_PAD_PX = 2;
const NON_BOSS_MIN_BAR_HALF_W_PX = 22;

interface PoolSlotDebug {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  driftVx: number;
  risePx: number;
  ageMs: number;
  lifetimeMs: number;
  rendered: boolean;
  boxWidth: number;
  boxHeight: number;
  revealDelayMs: number;
}

interface PoolInstrumentation {
  slots: PoolSlotDebug[];
  activeIndicesScratch: number[];
  colStartX: Float64Array;
  colStartY: Float64Array;
  colHasRect: Uint8Array;
  colMinX: Float64Array;
  colMaxX: Float64Array;
  colMinY: Float64Array;
  colMaxY: Float64Array;
  hasFrameSyncOrigin: Uint8Array;
  largeFrameSyncOrigin: Uint8Array;
  collisionsDirty: boolean;
  snapshotDirty: boolean;
  tryPlaceUnrenderedWideInFlightRect: (
    activeLen: number,
    uOrderIdx: number,
    minX: number,
    minY: number,
    avoidCorridor: boolean,
  ) => boolean;
  overlapsOtherRevealed: (
    activeLen: number,
    selfOrderIdx: number,
    cx: number,
    cy: number,
    selfBoxW: number,
    selfBoxH: number,
    minX: number,
    minY: number,
    ignoreOrderIdx?: number,
  ) => boolean;
  resolveResidualUnrenderedWideOverlaps: (
    activeLen: number,
    minX: number,
    minY: number,
    preferOutsideCorridor: boolean,
  ) => void;
}

function getInternals(pool: DamageNumberPool): PoolInstrumentation {
  return pool as unknown as PoolInstrumentation;
}

function pinSlot(
  internals: PoolInstrumentation,
  id: number,
  x: number,
  y: number,
  options?: {
    readonly rendered?: boolean;
    readonly ageMs?: number;
    readonly compensateRise?: boolean;
  },
): PoolSlotDebug {
  const slot = internals.slots.find((s) => s.active && s.id === id);
  if (!slot) {
    throw new Error(`Missing active slot id=${id}`);
  }
  if (options?.ageMs !== undefined) {
    slot.ageMs = options.ageMs;
  }
  const progress = Math.max(0, Math.min(1, slot.ageMs / Math.max(1, slot.lifetimeMs)));
  const easedRise = 1 - Math.pow(1 - progress, 4);
  const riseOffset = options?.compensateRise ? slot.risePx * easedRise : 0;

  slot.x = x;
  slot.y = y;
  slot.startX = x;
  slot.startY = y + riseOffset;
  slot.originX = x;
  slot.originY = y;
  slot.sepOffsetX = 0;
  slot.sepOffsetY = 0;
  slot.driftVx = 0;
  if (options?.rendered !== undefined) {
    slot.rendered = options.rendered;
  }
  return slot;
}

function seedCollisionScratch(internals: PoolInstrumentation, bounds: RenderRoadBounds): number {
  internals.activeIndicesScratch.length = 0;
  for (let i = 0; i < internals.slots.length; i += 1) {
    const s = internals.slots[i]!;
    if (s.active && s.revealDelayMs <= 0) {
      const k = internals.activeIndicesScratch.length;
      internals.activeIndicesScratch.push(i);
      internals.colStartX[k] = s.x;
      internals.colStartY[k] = s.y;
      internals.colHasRect[k] = 1;
      internals.colMinX[k] = bounds.left + s.boxWidth * 0.5;
      internals.colMaxX[k] = bounds.right - s.boxWidth * 0.5;
      internals.colMinY[k] = bounds.top + s.boxHeight * 0.5;
      internals.colMaxY[k] = bounds.bottom - s.boxHeight * 0.5;
    }
  }
  return internals.activeIndicesScratch.length;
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

function overlapsCorridorBox(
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

function overlapsBossSilhouetteBox(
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
    Math.abs(item.x - bossX) < halfW + halfWidth - 1e-4 &&
    item.y + halfH > bossY - topExtent + 1e-4 &&
    item.y - halfH < bossY + bottomExtent - 1e-4
  );
}

function overlapsBossCrownBox(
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

function overlapsNonBossEntityBox(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
  topClearPx: number,
  botClearPx: number,
  barHalfWidthPx: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const hullR = entityRadius + NON_BOSS_HULL_RIM_PAD_PX;
  const barHalfW = Math.ceil(entityRadius * 1.125 + 1.5);
  const protectedHalfX = Math.max(hullR, NON_BOSS_MIN_BAR_HALF_W_PX, barHalfW, barHalfWidthPx);
  const topPad = Math.max(NON_BOSS_HULL_RIM_PAD_PX, topClearPx);
  const botPad = Math.max(NON_BOSS_HULL_RIM_PAD_PX, botClearPx);
  return (
    Math.abs(item.x - entityX) < halfW + protectedHalfX - 1e-4 &&
    item.y + halfH > entityY - entityRadius - topPad + 1e-4 &&
    item.y - halfH < entityY + entityRadius + botPad - 1e-4
  );
}

describe('[R89-F1 / R96-1 · P0] DamageNumberPool residual wide-plate overlap solver bounded hot path', () => {
  it('caps Pass 1 & Pass 2 tryPlaceUnrenderedWideInFlightRect calls (<= 16), bounds overlapsOtherRevealed checks, and finishes < 5ms under saturated Pass-2 swap deadlock (N=32)', () => {
    const tallRoad: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 100,
      bottom: 920,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268901,
      tallRoad,
    );
    pool.setCorridorExclusion(212, 328, 584);

    // 20 grid cells (2 cols x 10 rows of 203x77 wide crits) completely saturate the 440x820 road.
    // Put EXACTLY 2 rendered wide plates in each of 6 alternating cells (rows 1, 3, 5 -> 12 rendered),
    // EXACTLY 1 clean unrendered wide plate in each of the remaining 14 cells (rows 0, 2, 4, 6..9 ->
    // within 82px <= 136px of rendered pairs so Pass 2 enters mover+partner+tryPlace on EVERY pair!),
    // plus 6 extra overlapping unrendered wide plates in rows 7..9 -> N=32 total!
    const gridCoords: Array<readonly [number, number]> = [];
    for (let row = 0; row < 10; row += 1) {
      const y = 140 + row * 82;
      gridCoords.push([155.5, y], [384.5, y]);
    }
    const pairCells = [2, 3, 6, 7, 10, 11] as const;
    const cleanUCells = [0, 1, 4, 5, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19] as const;
    const extraOverlapUCells = [14, 15, 16, 17, 18, 19] as const;

    const renderedIds: number[] = [];
    for (const cell of pairCells) {
      const [gx, gy] = gridCoords[cell]!;
      for (let dup = 0; dup < 2; dup += 1) {
        renderedIds.push(
          pool.spawn({
            x: gx,
            y: gy,
            damage: 1803,
            isCrit: true,
            armorMitigated: false,
            badgeSuffix: '×46',
            revealDelayMs: 0,
          }).id,
        );
      }
    }
    pool.getActiveView();

    const unrenderedIds: number[] = [];
    const unrenderedCells: number[] = [...cleanUCells, ...extraOverlapUCells];
    for (const cell of unrenderedCells) {
      const [gx, gy] = gridCoords[cell]!;
      unrenderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }

    const internals = getInternals(pool);
    for (let i = 0; i < renderedIds.length; i += 1) {
      const [px, py] = gridCoords[pairCells[Math.floor(i / 2)]!]!;
      pinSlot(internals, renderedIds[i]!, px, py, { rendered: true });
    }
    for (let i = 0; i < unrenderedIds.length; i += 1) {
      const [px, py] = gridCoords[unrenderedCells[i]!]!;
      pinSlot(internals, unrenderedIds[i]!, px, py, { rendered: false });
    }
    const activeLen = seedCollisionScratch(internals, tallRoad);

    let tryPlaceCalls = 0;
    let overlapChecks = 0;
    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);
    const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      tryPlaceCalls += 1;
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };
    internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
      overlapChecks += 1;
      return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
    };

    const t0 = performance.now();
    internals.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, true);
    const elapsedMs = performance.now() - t0;

    expect(tryPlaceCalls, 'Precondition: must invoke tryPlaceUnrenderedWideInFlightRect').toBeGreaterThan(0);
    expect(
      tryPlaceCalls,
      `R89-F1/R96-1 Pass-1+Pass-2 saturated N=32 calls (${tryPlaceCalls}) must be <= 16 (overlapChecks=${overlapChecks}, elapsed=${elapsedMs.toFixed(2)}ms)`,
    ).toBeLessThanOrEqual(16);
    expect(
      overlapChecks,
      `R89-F1/R96-1 Pass-1+Pass-2 saturated N=32 overlapsOtherRevealed checks (${overlapChecks}) must stay <= 3000 (elapsed=${elapsedMs.toFixed(2)}ms)`,
    ).toBeLessThanOrEqual(3000);
    expect(
      elapsedMs,
      `R89-F1/R96-1 Pass-1+Pass-2 saturated N=32 elapsed (${elapsedMs.toFixed(2)}ms) must stay < 5ms`,
    ).toBeLessThan(5);
  });

  it('bounds full getActiveView() worst-case saturated 64-plate wide cluster (32 rendered + 32 unrendered) to <= 16 placement calls, 0 spurious corridor probes, and < 10ms', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268902,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    const gridCoords: ReadonlyArray<readonly [number, number]> = [
      [155.5, 336],
      [384.5, 336],
      [155.5, 418],
      [384.5, 418],
      [155.5, 500],
      [384.5, 500],
      [155.5, 582],
      [384.5, 582],
      [155.5, 664],
      [384.5, 664],
      [155.5, 742],
      [384.5, 742],
    ];

    const renderedIds: number[] = [];
    for (let i = 0; i < 32; i += 1) {
      const [gx, gy] = gridCoords[i % 8]!;
      renderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }
    pool.getActiveView();

    const unrenderedIds: number[] = [];
    for (let i = 0; i < 32; i += 1) {
      const [gx, gy] = i < 4 ? gridCoords[8 + i]! : gridCoords[i % 8]!;
      unrenderedIds.push(
        pool.spawn({
          x: gx,
          y: gy,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }

    const internals = getInternals(pool);
    for (let i = 0; i < renderedIds.length; i += 1) {
      const [px, py] = gridCoords[i % 8]!;
      pinSlot(internals, renderedIds[i]!, px, py, { rendered: true });
    }
    for (let i = 0; i < unrenderedIds.length; i += 1) {
      const [px, py] = i < 4 ? gridCoords[8 + i]! : gridCoords[i % 8]!;
      pinSlot(internals, unrenderedIds[i]!, px, py, { rendered: false });
    }
    internals.collisionsDirty = true;
    internals.snapshotDirty = true;

    let tryPlaceCalls = 0;
    let corridorTrueCalls = 0;
    let residualOverlapChecks = 0;
    let residualElapsedMs = 0;
    let inResidual = false;

    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);
    const origOverlaps = internals.overlapsOtherRevealed.bind(pool);
    const origResidual = internals.resolveResidualUnrenderedWideOverlaps.bind(pool);

    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      tryPlaceCalls += 1;
      if (avoidCorridor) {
        corridorTrueCalls += 1;
      }
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };
    internals.overlapsOtherRevealed = (aLen, sIdx, cx, cy, w, h, minX, minY, ig) => {
      if (inResidual) {
        residualOverlapChecks += 1;
      }
      return origOverlaps(aLen, sIdx, cx, cy, w, h, minX, minY, ig);
    };
    internals.resolveResidualUnrenderedWideOverlaps = (aLen, minX, minY, pref) => {
      inResidual = true;
      const rt0 = performance.now();
      try {
        origResidual(aLen, minX, minY, pref);
      } finally {
        residualElapsedMs += performance.now() - rt0;
        inResidual = false;
      }
    };

    pool.getActiveView();

    expect(
      corridorTrueCalls,
      'Must never probe avoidCorridor=true when corridorActive is false',
    ).toBe(0);
    expect(
      tryPlaceCalls,
      `R89-F1/R96-1 N=64 saturated calls (${tryPlaceCalls}) must be <= 16 (residualOverlapChecks=${residualOverlapChecks}, residualElapsed=${residualElapsedMs.toFixed(2)}ms)`,
    ).toBeLessThanOrEqual(16);
    expect(tryPlaceCalls, 'Precondition: N=64 scenario must enter residual wide solver').toBeGreaterThan(0);
    expect(
      residualOverlapChecks,
      `R89-F1/R96-1 N=64 residual overlapsOtherRevealed checks (${residualOverlapChecks}) must stay <= 4000`,
    ).toBeLessThanOrEqual(4000);
    expect(
      residualElapsedMs,
      `R89-F1/R96-1 N=64 residual solver elapsed (${residualElapsedMs.toFixed(2)}ms) must stay < 5ms`,
    ).toBeLessThan(5);
  });

  it('never probes avoidCorridor=true in resolveResidualUnrenderedWideOverlaps when corridorActive is false even if preferOutsideCorridor=true', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268903,
      BOSS_WARNING_ROAD_BOUNDS,
    );
    const a = pool.spawn({ x: 155.5, y: 336, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    pool.getActiveView();
    const u = pool.spawn({ x: 155.5, y: 336, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });

    const internals = getInternals(pool);
    pinSlot(internals, a.id, 155.5, 336, { rendered: true });
    pinSlot(internals, u.id, 155.5, 336, { rendered: false });
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);

    let corridorTrueCalls = 0;
    const origTryPlace = internals.tryPlaceUnrenderedWideInFlightRect.bind(pool);
    internals.tryPlaceUnrenderedWideInFlightRect = (aLen, uIdx, minX, minY, avoidCorridor) => {
      if (avoidCorridor) {
        corridorTrueCalls += 1;
      }
      return origTryPlace(aLen, uIdx, minX, minY, avoidCorridor);
    };

    internals.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, true);
    expect(
      corridorTrueCalls,
      'Must NOT probe avoidCorridor=true when this.corridorActive is false',
    ).toBe(0);
  });
});

describe('[R89-F4a · P1] Exclusion enforcement in tryPlaceUnrenderedWideInFlightRect & Pass 2', () => {
  it('Pass 1 tryPlaceUnrenderedWideInFlightRect avoids active Boss silhouette and picks clear pocket outside silhouette', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268911,
      BOSS_WARNING_ROAD_BOUNDS,
    );
    const bossX = 384.5;
    const bossY = 450;
    const bossR = 48;
    const bossExt = { halfWidth: 54, topExtent: 54, bottomExtent: 54 } as const;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR, bossExt);

    const blockers: ReadonlyArray<readonly [number, number]> = [
      [155.5, 336],
      [384.5, 336],
      [155.5, 418],
      [155.5, 500],
      [384.5, 582],
      [155.5, 582],
      [384.5, 664],
      [384.5, 742],
    ];
    const blockerIds: number[] = [];
    for (const [bx, by] of blockers) {
      blockerIds.push(
        pool.spawn({
          x: bx,
          y: by,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }
    pool.getActiveView();

    const probe = pool.spawn({
      x: 384.5,
      y: 336,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      revealDelayMs: 0,
    });

    const internals = getInternals(pool);
    for (let i = 0; i < blockerIds.length; i += 1) {
      const [bx, by] = blockers[i]!;
      pinSlot(internals, blockerIds[i]!, bx, by, { rendered: true });
    }
    const probeSlot = pinSlot(internals, probe.id, 384.5, 336, { rendered: false });
    probeSlot.originX = 384.5;
    probeSlot.originY = 450;
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
    const uOrderIdx = internals.activeIndicesScratch.findIndex(
      (slotIdx) => internals.slots[slotIdx]!.id === probe.id,
    );
    const placedOk = internals.tryPlaceUnrenderedWideInFlightRect(activeLen, uOrderIdx, 36, 26, false);
    expect(placedOk, 'A clear non-silhouette pocket exists at bottom-left (155.5, 664/742)').toBe(true);
    expect(
      overlapsBossSilhouetteBox(
        { ...probe, x: probeSlot.x, y: probeSlot.y },
        bossX,
        bossY,
        bossExt.halfWidth,
        bossExt.topExtent,
        bossExt.bottomExtent,
      ),
      `Unrendered wide crit (${probeSlot.x.toFixed(1)}, ${probeSlot.y.toFixed(1)}) must NOT be placed onto active Boss silhouette`,
    ).toBe(false);
  });

  it('Pass 1 tryPlaceUnrenderedWideInFlightRect respects own Boss crown exclusion', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268912,
      BOSS_WARNING_ROAD_BOUNDS,
    );
    const bossX = 384.5;
    const bossY = 450;
    const bossR = 48;
    const blockers: ReadonlyArray<readonly [number, number]> = [
      [155.5, 336],
      [384.5, 336],
      [155.5, 418],
      [155.5, 500],
      [384.5, 582],
      [155.5, 582],
      [384.5, 664],
      [384.5, 742],
    ];
    const blockerIds: number[] = [];
    for (const [bx, by] of blockers) {
      blockerIds.push(
        pool.spawn({
          x: bx,
          y: by,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }
    pool.getActiveView();

    const bossCrit = pool.spawn({
      x: 384.5,
      y: 336,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      targetId: 'boss-crown-target',
      entityX: bossX,
      entityY: bossY,
      entityRadius: bossR,
      revealDelayMs: 0,
    });

    const internals = getInternals(pool);
    for (let i = 0; i < blockerIds.length; i += 1) {
      const [bx, by] = blockers[i]!;
      pinSlot(internals, blockerIds[i]!, bx, by, { rendered: true });
    }
    const critSlot = pinSlot(internals, bossCrit.id, 384.5, 336, { rendered: false });
    critSlot.originX = bossX;
    critSlot.originY = bossY;
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
    const uOrderIdx = internals.activeIndicesScratch.findIndex(
      (slotIdx) => internals.slots[slotIdx]!.id === bossCrit.id,
    );
    const placedOk = internals.tryPlaceUnrenderedWideInFlightRect(activeLen, uOrderIdx, 36, 26, false);
    expect(placedOk, 'A clear non-crown pocket exists at bottom-left').toBe(true);
    expect(
      overlapsBossCrownBox({ ...bossCrit, x: critSlot.x, y: critSlot.y }, bossX, bossY, bossR),
      `Boss-anchored unrendered wide crit (${critSlot.x.toFixed(1)}, ${critSlot.y.toFixed(1)}) must NOT land on Boss crown`,
    ).toBe(false);
  });

  it('Pass 1 tryPlaceUnrenderedWideInFlightRect respects non-Boss entity body/bars and flipped bar exclusions', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268913,
      BOSS_WARNING_ROAD_BOUNDS,
    );
    const entityX = 384.5;
    const entityY = 450;
    const entityR = 18;
    const topClear = 24;
    const botClear = 24;
    const barHalfW = 29;
    const barMinX = 110;
    const barMaxX = 210;
    const barMinY = 640;
    const barMaxY = 680;
    pool.setNonBossFlippedBarExclusions([barMinX, barMaxX, barMinY, barMaxY], 1);

    const blockers: ReadonlyArray<readonly [number, number]> = [
      [155.5, 336],
      [384.5, 336],
      [155.5, 418],
      [155.5, 500],
      [384.5, 582],
      [155.5, 582],
      [384.5, 664],
      [384.5, 742],
    ];
    const blockerIds: number[] = [];
    for (const [bx, by] of blockers) {
      blockerIds.push(
        pool.spawn({
          x: bx,
          y: by,
          damage: 1803,
          isCrit: true,
          armorMitigated: false,
          badgeSuffix: '×46',
          revealDelayMs: 0,
        }).id,
      );
    }
    pool.getActiveView();

    const mobCrit = pool.spawn({
      x: 384.5,
      y: 336,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      targetId: 'nonboss-entity-target',
      entityX,
      entityY,
      entityRadius: entityR,
      entityTopClearancePx: topClear,
      entityBottomClearancePx: botClear,
      entityBarHalfWidthPx: barHalfW,
      revealDelayMs: 0,
    });

    const internals = getInternals(pool);
    for (let i = 0; i < blockerIds.length; i += 1) {
      const [bx, by] = blockers[i]!;
      pinSlot(internals, blockerIds[i]!, bx, by, { rendered: true });
    }
    const critSlot = pinSlot(internals, mobCrit.id, 384.5, 336, { rendered: false });
    critSlot.originX = entityX;
    critSlot.originY = entityY;
    const activeLen = seedCollisionScratch(internals, BOSS_WARNING_ROAD_BOUNDS);
    const uOrderIdx = internals.activeIndicesScratch.findIndex(
      (slotIdx) => internals.slots[slotIdx]!.id === mobCrit.id,
    );
    const placedOk = internals.tryPlaceUnrenderedWideInFlightRect(activeLen, uOrderIdx, 36, 26, false);
    expect(placedOk, 'A clear non-excluded pocket exists at (155.5, 742)').toBe(true);
    const placedItem = { ...mobCrit, x: critSlot.x, y: critSlot.y };
    expect(
      overlapsNonBossEntityBox(placedItem, entityX, entityY, entityR, topClear, botClear, barHalfW),
      `tryPlaceUnrenderedWideInFlightRect must NOT place onto own entity body/bar (got ${critSlot.x.toFixed(1)}, ${critSlot.y.toFixed(1)})`,
    ).toBe(false);
    expect(
      overlapsRect(placedItem, barMinX, barMaxX, barMinY, barMaxY),
      `tryPlaceUnrenderedWideInFlightRect must NOT place onto flipped bar (got ${critSlot.x.toFixed(1)}, ${critSlot.y.toFixed(1)})`,
    ).toBe(false);
  });

  it('Pass 2 refuses to move rendered mover or partner into an active corridor', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268914,
      WIDE_TEST_ROAD_BOUNDS,
    );
    pool.setCorridorExclusion(235, 315, 560);

    const dA = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dB = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dU = pool.spawn({ x: 200, y: 532, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    pool.getActiveView();

    const di = getInternals(pool);
    pinSlot(di, dA.id, 125.5, 450, { rendered: true });
    pinSlot(di, dB.id, 125.5, 450, { rendered: true });
    pinSlot(di, dU.id, 200, 532, { rendered: false });
    const activeLen = seedCollisionScratch(di, WIDE_TEST_ROAD_BOUNDS);

    di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, true);

    const afterA = di.slots.find((s) => s.active && s.id === dA.id)!;
    const afterB = di.slots.find((s) => s.active && s.id === dB.id)!;
    expect(
      overlapsCorridorBox({ ...dA, x: afterA.x, y: afterA.y }, 235, 315, 560),
      `Pass 2 must NOT move rendered mover (${afterA.x.toFixed(1)}, ${afterA.y.toFixed(1)}) into corridor`,
    ).toBe(false);
    expect(
      overlapsCorridorBox({ ...dB, x: afterB.x, y: afterB.y }, 235, 315, 560),
      `Pass 2 must NOT move rendered partner (${afterB.x.toFixed(1)}, ${afterB.y.toFixed(1)}) into corridor`,
    ).toBe(false);
  });

  it('Pass 2 refuses to move rendered mover or partner onto an active Boss silhouette', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268915,
      WIDE_TEST_ROAD_BOUNDS,
    );
    const bossX = 290;
    const bossY = 532;
    const bossR = 42;
    const bossExt = { halfWidth: 54, topExtent: 42, bottomExtent: 54 } as const;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR, bossExt);

    const dA = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dB = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dU = pool.spawn({
      x: 200,
      y: 532,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      targetId: 'boss-anchor',
      entityX: bossX,
      entityY: bossY,
      entityRadius: bossR,
    });
    pool.getActiveView();

    const di = getInternals(pool);
    pinSlot(di, dA.id, 125.5, 450, { rendered: true });
    pinSlot(di, dB.id, 125.5, 450, { rendered: true });
    pinSlot(di, dU.id, 200, 532, { rendered: false });
    expect(
      overlapsBossSilhouetteBox(
        { ...dA, x: 125.5, y: 450 },
        bossX,
        bossY,
        bossExt.halfWidth,
        bossExt.topExtent,
        bossExt.bottomExtent,
      ),
      'Precondition: dA/dB start clear of Boss silhouette',
    ).toBe(false);
    const activeLen = seedCollisionScratch(di, WIDE_TEST_ROAD_BOUNDS);

    di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    const afterA = di.slots.find((s) => s.active && s.id === dA.id)!;
    const afterB = di.slots.find((s) => s.active && s.id === dB.id)!;
    expect(
      overlapsBossSilhouetteBox(
        { ...dA, x: afterA.x, y: afterA.y },
        bossX,
        bossY,
        bossExt.halfWidth,
        bossExt.topExtent,
        bossExt.bottomExtent,
      ),
      `Pass 2 must NOT move rendered mover (${afterA.x.toFixed(1)}, ${afterA.y.toFixed(1)}) onto Boss silhouette`,
    ).toBe(false);
    expect(
      overlapsBossSilhouetteBox(
        { ...dB, x: afterB.x, y: afterB.y },
        bossX,
        bossY,
        bossExt.halfWidth,
        bossExt.topExtent,
        bossExt.bottomExtent,
      ),
      `Pass 2 must NOT move rendered partner (${afterB.x.toFixed(1)}, ${afterB.y.toFixed(1)}) onto Boss silhouette`,
    ).toBe(false);
  });

  it('Pass 2 refuses to move rendered mover or partner onto its own entity body/bars', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268916,
      WIDE_TEST_ROAD_BOUNDS,
    );
    const entityX = 200;
    const entityY = 532;
    const entityR = 18;
    const topClear = 24;
    const botClear = 24;
    const barHalfW = 29;

    const dA = pool.spawn({
      x: 125.5,
      y: 450,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      targetId: 'pass2-mob-a',
      entityX,
      entityY,
      entityRadius: entityR,
      entityTopClearancePx: topClear,
      entityBottomClearancePx: botClear,
      entityBarHalfWidthPx: barHalfW,
    });
    const dB = pool.spawn({
      x: 125.5,
      y: 450,
      damage: 1803,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×46',
      targetId: 'pass2-mob-b',
      entityX,
      entityY,
      entityRadius: entityR,
      entityTopClearancePx: topClear,
      entityBottomClearancePx: botClear,
      entityBarHalfWidthPx: barHalfW,
    });
    const dU = pool.spawn({ x: 200, y: 532, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    pool.getActiveView();

    const di = getInternals(pool);
    pinSlot(di, dA.id, 125.5, 450, { rendered: true });
    pinSlot(di, dB.id, 125.5, 450, { rendered: true });
    pinSlot(di, dU.id, 200, 532, { rendered: false });
    const activeLen = seedCollisionScratch(di, WIDE_TEST_ROAD_BOUNDS);

    di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    const afterA = di.slots.find((s) => s.active && s.id === dA.id)!;
    const afterB = di.slots.find((s) => s.active && s.id === dB.id)!;
    expect(
      overlapsNonBossEntityBox(
        { ...dA, x: afterA.x, y: afterA.y },
        entityX,
        entityY,
        entityR,
        topClear,
        botClear,
        barHalfW,
      ),
      `Pass 2 must NOT move rendered mover (${afterA.x.toFixed(1)}, ${afterA.y.toFixed(1)}) onto its own entity body`,
    ).toBe(false);
    expect(
      overlapsNonBossEntityBox(
        { ...dB, x: afterB.x, y: afterB.y },
        entityX,
        entityY,
        entityR,
        topClear,
        botClear,
        barHalfW,
      ),
      `Pass 2 must NOT move rendered partner (${afterB.x.toFixed(1)}, ${afterB.y.toFixed(1)}) onto its own entity body`,
    ).toBe(false);
  });

  it('Pass 2 refuses to move rendered mover or partner onto an active non-Boss flipped bar', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268917,
      WIDE_TEST_ROAD_BOUNDS,
    );
    const barMinX = 160;
    const barMaxX = 280;
    const barMinY = 510;
    const barMaxY = 550;
    pool.setNonBossFlippedBarExclusions([barMinX, barMaxX, barMinY, barMaxY], 1);

    const dA = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dB = pool.spawn({ x: 125.5, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const dU = pool.spawn({ x: 200, y: 532, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    pool.getActiveView();

    const di = getInternals(pool);
    pinSlot(di, dA.id, 125.5, 450, { rendered: true });
    pinSlot(di, dB.id, 125.5, 450, { rendered: true });
    pinSlot(di, dU.id, 200, 532, { rendered: false });
    const activeLen = seedCollisionScratch(di, WIDE_TEST_ROAD_BOUNDS);

    di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    const afterA = di.slots.find((s) => s.active && s.id === dA.id)!;
    const afterB = di.slots.find((s) => s.active && s.id === dB.id)!;
    expect(
      overlapsRect({ ...dA, x: afterA.x, y: afterA.y }, barMinX, barMaxX, barMinY, barMaxY),
      `Pass 2 must NOT move rendered mover (${afterA.x.toFixed(1)}, ${afterA.y.toFixed(1)}) onto flipped bar`,
    ).toBe(false);
    expect(
      overlapsRect({ ...dB, x: afterB.x, y: afterB.y }, barMinX, barMaxX, barMinY, barMaxY),
      `Pass 2 must NOT move rendered partner (${afterB.x.toFixed(1)}, ${afterB.y.toFixed(1)}) onto flipped bar`,
    ).toBe(false);
  });

  it('Pass 2 moves partner to pMinX (partnerMoved=true, pc=2) and resolves overlap when no exclusion covers pMinX (control)', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20268918,
      BOSS_WARNING_ROAD_BOUNDS,
    );
    const mover = pool.spawn({ x: 285, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    const partner = pool.spawn({ x: 170, y: 450, damage: 75, isCrit: false, armorMitigated: false });
    const blocker = pool.spawn({ x: 145, y: 450, damage: 75, isCrit: false, armorMitigated: false });
    const dU = pool.spawn({ x: 370, y: 535, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
    pool.getActiveView();

    const di = getInternals(pool);
    pinSlot(di, mover.id, 285, 450, { rendered: true });
    pinSlot(di, partner.id, 170, 450, { rendered: true });
    pinSlot(di, blocker.id, 145, 450, { rendered: true });
    pinSlot(di, dU.id, 370, 535, { rendered: false });
    const activeLen = seedCollisionScratch(di, BOSS_WARNING_ROAD_BOUNDS);
    const pMinX = BOSS_WARNING_ROAD_BOUNDS.left + partner.boxWidth * 0.5;
    const pMaxX = BOSS_WARNING_ROAD_BOUNDS.right - partner.boxWidth * 0.5;
    expect(Math.abs(pMinX - 170), 'Precondition: pMinX must be within <= 136px of partner').toBeLessThanOrEqual(136);
    expect(Math.abs(pMaxX - 170), 'Precondition: pMaxX must be > 136px from partner').toBeGreaterThan(136);

    di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, false);

    const afterMover = di.slots.find((s) => s.active && s.id === mover.id)!;
    const afterPartner = di.slots.find((s) => s.active && s.id === partner.id)!;
    expect(afterMover.x, 'Control: mover must legally take vacated dU spot').toBeCloseTo(370, 4);
    expect(afterMover.y, 'Control: mover must legally take vacated dU spot').toBeCloseTo(535, 4);
    expect(
      afterPartner.x,
      'Control: blocker fails pc=0 so partner must relocate via pc=2 to pMinX (partnerMoved=true)',
    ).toBeCloseTo(pMinX, 4);
    expect(afterPartner.y).toBeCloseTo(450, 4);
  });

  it.each([
    'corridor',
    'boss-silhouette',
    'own-boss-crown',
    'own-entity-body',
    'flipped-bar',
  ] as const)(
    'Pass 2 exercises partnerMoved=true (pc=1..5), refuses to move partner into %s exclusion, and rolls back BOTH mover and partner',
    (exclusionKind) => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20268919,
        BOSS_WARNING_ROAD_BOUNDS,
      );

      const exclCenterX = 75;
      const exclCenterY = 450;
      const bossSilR = 30;
      const bossSilExt = { halfWidth: 30, topExtent: 30, bottomExtent: 30 } as const;
      const bossCrownR = 48;
      const entityR = 16;
      const topClear = 20;
      const botClear = 20;
      const barHalfW = 24;
      const corridorBounds = { minX: 50, maxX: 110, maxY: 490 } as const;
      const flippedBar = { minX: 50, maxX: 105, minY: 435, maxY: 465 } as const;

      if (exclusionKind === 'corridor') {
        pool.setCorridorExclusion(corridorBounds.minX, corridorBounds.maxX, corridorBounds.maxY);
      } else if (exclusionKind === 'boss-silhouette') {
        pool.setBossSilhouetteExclusion(exclCenterX, exclCenterY, bossSilR, bossSilExt);
      } else if (exclusionKind === 'flipped-bar') {
        pool.setNonBossFlippedBarExclusions(
          [flippedBar.minX, flippedBar.maxX, flippedBar.minY, flippedBar.maxY],
          1,
        );
      }

      const mover = pool.spawn({ x: 285, y: 450, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
      const partner = pool.spawn({
        x: 170,
        y: 450,
        damage: 75,
        isCrit: false,
        armorMitigated: false,
        ...(exclusionKind === 'own-boss-crown'
          ? {
              targetId: 'pass2-partner-boss-crown',
              entityX: exclCenterX,
              entityY: exclCenterY,
              entityRadius: bossCrownR,
            }
          : exclusionKind === 'own-entity-body'
            ? {
                targetId: 'pass2-partner-own-entity',
                entityX: exclCenterX,
                entityY: exclCenterY,
                entityRadius: entityR,
                entityTopClearancePx: topClear,
                entityBottomClearancePx: botClear,
                entityBarHalfWidthPx: barHalfW,
              }
            : {}),
      });
      const blocker = pool.spawn({ x: 145, y: 450, damage: 75, isCrit: false, armorMitigated: false });
      const dU = pool.spawn({ x: 370, y: 535, damage: 1803, isCrit: true, armorMitigated: false, badgeSuffix: '×46' });
      pool.getActiveView();

      const di = getInternals(pool);
      pinSlot(di, mover.id, 285, 450, { rendered: true });
      pinSlot(di, partner.id, 170, 450, { rendered: true });
      pinSlot(di, blocker.id, 145, 450, { rendered: true });
      pinSlot(di, dU.id, 370, 535, { rendered: false });
      const activeLen = seedCollisionScratch(di, BOSS_WARNING_ROAD_BOUNDS);

      const pMinX = BOSS_WARNING_ROAD_BOUNDS.left + partner.boxWidth * 0.5;
      const pMaxX = BOSS_WARNING_ROAD_BOUNDS.right - partner.boxWidth * 0.5;
      expect(Math.abs(pMinX - 170), 'Precondition: pMinX within <= 136px').toBeLessThanOrEqual(136);
      expect(Math.abs(pMaxX - 170), 'Precondition: pMaxX outside > 136px').toBeGreaterThan(136);

      const violatesExclusion = (item: DamageNumberItem): boolean => {
        switch (exclusionKind) {
          case 'corridor':
            return overlapsCorridorBox(item, corridorBounds.minX, corridorBounds.maxX, corridorBounds.maxY);
          case 'boss-silhouette':
            return overlapsBossSilhouetteBox(
              item,
              exclCenterX,
              exclCenterY,
              bossSilExt.halfWidth,
              bossSilExt.topExtent,
              bossSilExt.bottomExtent,
            );
          case 'own-boss-crown':
            return overlapsBossCrownBox(item, exclCenterX, exclCenterY, bossCrownR);
          case 'own-entity-body':
            return overlapsNonBossEntityBox(item, exclCenterX, exclCenterY, entityR, topClear, botClear, barHalfW);
          case 'flipped-bar':
            return overlapsRect(item, flippedBar.minX, flippedBar.maxX, flippedBar.minY, flippedBar.maxY);
        }
      };

      expect(
        violatesExclusion({ ...mover, x: 370, y: 535 }),
        `Precondition (${exclusionKind}): dU spot (370, 535) must be clear so mover legally reaches partner pc=1..5`,
      ).toBe(false);
      expect(
        violatesExclusion({ ...partner, x: 170, y: 450 }),
        `Precondition (${exclusionKind}): partner start (170, 450) must be clear`,
      ).toBe(false);
      expect(
        violatesExclusion({ ...partner, x: pMinX, y: 450 }),
        `Precondition (${exclusionKind}): partner pc=2 candidate (${pMinX.toFixed(1)}, 450) must lie inside exclusion`,
      ).toBe(true);

      di.resolveResidualUnrenderedWideOverlaps(activeLen, 36, 26, exclusionKind === 'corridor');

      const afterMover = di.slots.find((s) => s.active && s.id === mover.id)!;
      const afterPartner = di.slots.find((s) => s.active && s.id === partner.id)!;
      const afterU = di.slots.find((s) => s.active && s.id === dU.id)!;

      expect(
        violatesExclusion({ ...partner, x: afterPartner.x, y: afterPartner.y }),
        `Pass 2 (${exclusionKind}) must NOT move partner (${afterPartner.x.toFixed(1)}, ${afterPartner.y.toFixed(1)}) into exclusion`,
      ).toBe(false);
      expect(
        afterPartner.x,
        `Pass 2 (${exclusionKind}) must roll back partner.x to origPx=170`,
      ).toBeCloseTo(170, 4);
      expect(
        afterPartner.y,
        `Pass 2 (${exclusionKind}) must roll back partner.y to origPy=450`,
      ).toBeCloseTo(450, 4);
      expect(afterPartner.sepOffsetX).toBeCloseTo(0, 4);
      expect(afterPartner.sepOffsetY).toBeCloseTo(0, 4);
      expect(
        afterMover.x,
        `Pass 2 (${exclusionKind}) must roll back mover.x to origMx=285`,
      ).toBeCloseTo(285, 4);
      expect(
        afterMover.y,
        `Pass 2 (${exclusionKind}) must roll back mover.y to origMy=450`,
      ).toBeCloseTo(450, 4);
      expect(afterMover.sepOffsetX).toBeCloseTo(0, 4);
      expect(afterMover.sepOffsetY).toBeCloseTo(0, 4);
      expect(
        afterU.x,
        `Pass 2 (${exclusionKind}) must leave dU.x unmoved at 370`,
      ).toBeCloseTo(370, 4);
      expect(
        afterU.y,
        `Pass 2 (${exclusionKind}) must leave dU.y unmoved at 535`,
      ).toBeCloseTo(535, 4);
    },
  );
});

describe('[R89-F4b · P1] Pre-rise frame origin tracking keeps true single-frame displacement <= 145px across 16.667ms, 33.333ms, and 50ms', () => {
  it.each([16.667, 33.333, 50])(
    'keeps Stage 2b wide-wall upward diagonal escape strictly <= 145px true single-frame jump at dtMs=%s',
    (dtMs) => {
      // Compute the exact crit risePx * easedRise(dtMs / 720) so after update(dtMs), blkTopL lands
      // right against crit rMinY (top + 60.5) and blkBotL/blkBotR land right against rMaxY
      // (bottom - 42.5), locking vertical pairwise separation and forcing Stage 2b wide-wall
      // diagonal escape (MAX_WIDE_WALL_DIAG_DISP = 141px) into the ONLY open pocket at top-right
      // (384.5, y_post - 81.5) — in the SAME upward direction as -risePx!
      // Without pre-rise frameSyncOrigin, post-rise colStartY allows 140.54px upward diagonal on
      // top of -7.60px (33.333ms) / -11.01px (50ms) rise -> ~145.45px / ~147.55px (> 145px)!
      const easedRise = 1 - Math.pow(1 - dtMs / 720, 4);
      const expectedRisePx = 44 * easedRise;
      const tightBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 368.5 - expectedRisePx - 60.5 - 0.5,
        bottom: 531.5 - expectedRisePx + 42.5 + 0.5,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20268921,
        tightBounds,
      );

      // Pair a 227x77 blocker (18030×46) with a 203x77 crit (1803×46, higher id) at midline (270, 450):
      // max same-row X gap is 384.5 - 167.5 = 217px < reqX(221px), so same-row horizontal split is
      // physically impossible while top/bottom walls lock vertical pairwise separation.
      // Stage 2b (MAX_WIDE_WALL_DIAG_DISP = 141px) then fires into top-right (384.5, y_post - 81.5)!
      const midBlocker = pool.spawn({
        x: 270,
        y: 450,
        damage: 18030,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
      const midTarget = pool.spawn({
        x: 270,
        y: 450,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
      const blkTopL = pool.spawn({
        x: 168.5,
        y: 368.5,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
      const blkBotL = pool.spawn({
        x: 155.5,
        y: 531.5,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
      const blkBotR = pool.spawn({
        x: 384.5,
        y: 531.5,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });

      pool.getActiveView();

      const internals = getInternals(pool);
      pinSlot(internals, midBlocker.id, 270, 450, { rendered: true, ageMs: 0 });
      pinSlot(internals, midTarget.id, 270, 450, { rendered: true, ageMs: 0 });
      pinSlot(internals, blkTopL.id, 168.5, 368.5, { rendered: true, ageMs: 0 });
      pinSlot(internals, blkBotL.id, 155.5, 531.5, { rendered: true, ageMs: 0 });
      pinSlot(internals, blkBotR.id, 384.5, 531.5, { rendered: true, ageMs: 0 });

      const beforeMap = new Map(
        internals.slots
          .filter((s) => s.active)
          .map((s) => [s.id, { x: s.x, y: s.y }]),
      );

      pool.update(dtMs);

      for (let i = 0; i < internals.slots.length; i += 1) {
        if (internals.slots[i]!.active) {
          expect(
            internals.largeFrameSyncOrigin[i],
            `dtMs=${dtMs}: moderate rise must not trigger largeFrameSyncOrigin`,
          ).toBe(0);
        }
      }

      const view = pool.getActiveView();
      let maxJump = 0;
      let worstDetail = '';
      for (const item of view) {
        const prev = beforeMap.get(item.id);
        if (prev !== undefined) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxJump) {
            maxJump = jump;
            worstDetail = `id=${item.id} (${prev.x.toFixed(2)},${prev.y.toFixed(2)})->(${item.x.toFixed(2)},${item.y.toFixed(2)}) jump=${jump.toFixed(2)}px`;
          }
        }
      }
      expect(
        maxJump,
        `R89-F4b dtMs=${dtMs}: true single-frame displacement must stay <= 145px (got ${worstDetail})`,
      ).toBeLessThanOrEqual(145);
    },
  );
});

describe('[R26-3] Zero-overlap & <=145px preservation for Test A and Test B', () => {
  it('preserves [R26-3] Test A (6 wide 1803×46 crits + 6 mob-anchored normals + frames 2 & 5 wide bursts) with 0 overlaps and <=145px jumps', () => {
    const poolA = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      20261181,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    const targets = new Map<string, { x: number; y: number }>();
    for (let i = 0; i < 6; i += 1) {
      poolA.spawn({
        x: 270,
        y: 340 + i * 35,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const id = `mob-${i}`;
      const tx = 160 + (i % 2) * 215;
      const ty = 370 + Math.floor(i / 2) * 85;
      targets.set(id, { x: tx, y: ty });
      poolA.spawn({
        x: tx,
        y: ty - 30,
        damage: 75,
        isCrit: false,
        armorMitigated: false,
        targetId: id,
        entityX: tx,
        entityY: ty,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }

    let prevPos = new Map(poolA.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
    let maxStdJump = 0;
    let maxWideJump = 0;
    let maxOverlaps = countDamageNumberOverlaps(poolA.getActiveView());

    for (let f = 0; f < 6; f += 1) {
      for (const pos of targets.values()) {
        pos.y += 4;
      }
      poolA.syncTargetPositions((id) => targets.get(id) ?? null);
      if (f === 2 || f === 5) {
        poolA.spawnBatch(
          [
            {
              x: f === 2 ? 165 : 375,
              y: f === 2 ? 360 : 440,
              damage: 1803,
              isCrit: true,
              armorMitigated: false,
              badgeSuffix: '×46',
              revealDelayMs: 0,
            },
          ],
          true,
        );
      }
      poolA.update(16.667);
      const view = poolA.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlaps) maxOverlaps = ov;

      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        const prev = prevPos.get(item.id);
        if (prev !== undefined) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (item.boxWidth <= 125) {
            if (jump > maxStdJump) maxStdJump = jump;
          } else if (jump > maxWideJump) {
            maxWideJump = jump;
          }
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPos = nextPos;
    }

    expect(maxOverlaps, `Test A overlaps (${maxOverlaps}) must be 0`).toBe(0);
    expect(maxStdJump, `Test A std jump (${maxStdJump.toFixed(2)}px) <= 145px`).toBeLessThanOrEqual(145);
    expect(maxWideJump, `Test A wide jump (${maxWideJump.toFixed(2)}px) <= 145px`).toBeLessThanOrEqual(145);
  });

  it('preserves [R26-3] Test B (120 dense frames @ 25 hits/f, 25% crit, handoffEnabled=true) with 0 overlaps and <=145px standard-popup jump', () => {
    const aggregator = new DenseDamageAggregator({
      backpressureThreshold: 10,
      backpressureWindowMs: 210,
    });
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: true },
      20261130,
      BOSS_WARNING_ROAD_BOUNDS,
    );

    let prevPos = new Map<number, { x: number; y: number }>();
    let maxStdJump = 0;
    let maxOverlaps = 0;

    for (let frame = 0; frame < 120; frame += 1) {
      for (let h = 0; h < 25; h += 1) {
        const idx = frame * 25 + h;
        const isCrit = h % 4 === 0;
        const x = 110 + ((idx * 73 + h * 29) % 321);
        const y = 310 + ((idx * 97 + h * 41) % 391);
        const damage = isCrit ? 96 + (h % 5) * 19 : 26 + (h % 6) * 5;
        aggregator.enqueue({
          x,
          y,
          damage,
          isCrit,
          armorMitigated: false,
          revealDelayMs: isCrit ? 36 : 24,
          bounds: BOSS_WARNING_ROAD_BOUNDS,
        });
      }
      const total = pool.getActiveCount() + pool.getPendingCount();
      const batch = aggregator.flush(16.667, total);
      if (batch.length > 0) {
        pool.spawnBatch(batch, true);
      }
      pool.update(16.667);
      const view = pool.getActiveView();
      const ov = countDamageNumberOverlaps(view);
      if (ov > maxOverlaps) maxOverlaps = ov;

      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        const prev = prevPos.get(item.id);
        if (prev !== undefined && item.boxWidth <= 125) {
          const jump = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (jump > maxStdJump) maxStdJump = jump;
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      prevPos = nextPos;
    }

    expect(maxOverlaps, `Test B overlaps (${maxOverlaps}) must be 0`).toBe(0);
    expect(maxStdJump, `Test B std jump (${maxStdJump.toFixed(2)}px) <= 145px`).toBeLessThanOrEqual(145);
  });
});
