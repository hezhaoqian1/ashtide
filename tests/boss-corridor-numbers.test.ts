import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const BOSS_WARNING_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const OPEN_ROAD_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 782,
  orientation: 'vertical',
};

const CORRIDOR_MIN_X = 175;
const CORRIDOR_MAX_X = 365;
const CORRIDOR_MAX_Y = 620;

function isClearOfCorridor(
  item: DamageNumberItem,
  minX = CORRIDOR_MIN_X,
  maxX = CORRIDOR_MAX_X,
  maxY = CORRIDOR_MAX_Y,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  if (item.y - halfH >= maxY - 1e-4) {
    return true;
  }
  return item.x + halfW <= minX + 1e-4 || item.x - halfW >= maxX - 1e-4;
}

function assertRoadContained(item: DamageNumberItem, bounds: RenderRoadBounds, label: string): void {
  const halfW = item.boxWidth * 0.5;
  expect(Number.isFinite(item.x), `${label}: x must be finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y must be finite`).toBe(true);
  expect(
    item.x - halfW,
    `${label}: left edge ${(item.x - halfW).toFixed(2)} must stay >= ${bounds.left}`,
  ).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(
    item.x + halfW,
    `${label}: right edge ${(item.x + halfW).toFixed(2)} must stay <= ${bounds.right}`,
  ).toBeLessThanOrEqual(bounds.right + 1e-4);
}

describe('Boss Entrance Corridor Damage-Number Flank Routing (DamageNumberPool)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('routes center-lane spawns (x=270, y=320..440) onto left/right flanks with 0 overlaps and strict [50, 490] containment', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      20261130,
      BOSS_WARNING_BOUNDS,
    );
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);

    for (let i = 0; i < 10; i += 1) {
      pool.spawn({
        x: 270,
        y: 320 + i * 13,
        damage: 34 + i * 3,
        isCrit: false,
        armorMitigated: i % 3 === 0,
        targetId: i < 4 ? 'boss-front' : undefined,
        revealDelayMs: 0,
      });
    }

    const initial = pool.getActive();
    expect(initial).toHaveLength(10);
    expect(countDamageNumberOverlaps(initial)).toBe(0);
    for (const item of initial) {
      assertRoadContained(item, BOSS_WARNING_BOUNDS, `initial id=${item.id}`);
      expect(
        isClearOfCorridor(item),
        `initial id=${item.id} (${item.x.toFixed(1)}, ${item.y.toFixed(1)}, w=${item.boxWidth.toFixed(1)}) must clear [${CORRIDOR_MIN_X}, ${CORRIDOR_MAX_X}]`,
      ).toBe(true);
    }

    // Track across 15 frames of rising + drift + collision passes: must stay on flanks with 0 overlaps
    for (let f = 0; f < 15; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(view).toHaveLength(10);
      expect(countDamageNumberOverlaps(view), `frame ${f} must have 0 overlaps`).toBe(0);
      for (const item of view) {
        assertRoadContained(item, BOSS_WARNING_BOUNDS, `frame ${f} id=${item.id}`);
        expect(
          isClearOfCorridor(item),
          `frame ${f} id=${item.id} (${item.x.toFixed(1)}, ${item.y.toFixed(1)}, w=${item.boxWidth.toFixed(1)}) drifted into corridor`,
        ).toBe(true);
      }
    }

    // Nearer-flank preference: left-of-center routes left, right-of-center routes right
    const dirPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      42,
      BOSS_WARNING_BOUNDS,
    );
    dirPool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    const leftSide = dirPool.spawn({
      x: 215,
      y: 380,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    const rightSide = dirPool.spawn({
      x: 325,
      y: 380,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    expect(leftSide.x + leftSide.boxWidth * 0.5).toBeLessThanOrEqual(CORRIDOR_MIN_X + 1e-4);
    expect(rightSide.x - rightSide.boxWidth * 0.5).toBeGreaterThanOrEqual(CORRIDOR_MAX_X - 1e-4);

    // Asymmetric corridor where only the right flank can fit a popup: falls back cleanly to right flank
    const asymPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      77,
      BOSS_WARNING_BOUNDS,
    );
    asymPool.setCorridorExclusion(75, 265, CORRIDOR_MAX_Y);
    const forcedRight = asymPool.spawn({
      x: 110,
      y: 380,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
    });
    assertRoadContained(forcedRight, BOSS_WARNING_BOUNDS, 'asymmetric right flank');
    expect(forcedRight.x - forcedRight.boxWidth * 0.5).toBeGreaterThanOrEqual(265 - 1e-4);
  });

  it('relocates existing popups floating at (270, 340) out of [175, 365] on next update() with 0 overlaps', () => {
    // Case A: single active popup (must NOT be skipped by activeLen < 2 early return)
    const singlePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      101,
      OPEN_ROAD_BOUNDS,
    );
    const spawned = singlePool.spawn({
      x: 270,
      y: 340,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(spawned.x).toBe(270);

    singlePool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    singlePool.update(16.67);
    const afterSingle = singlePool.getActive();
    expect(afterSingle).toHaveLength(1);
    assertRoadContained(afterSingle[0]!, OPEN_ROAD_BOUNDS, 'single relocated');
    expect(
      isClearOfCorridor(afterSingle[0]!),
      `single popup at (${afterSingle[0]!.x.toFixed(1)}, ${afterSingle[0]!.y.toFixed(1)}) must vacate corridor`,
    ).toBe(true);

    // Case B: cluster of 8 existing popups inside center corridor before activation
    const clusterPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      202,
      BOSS_WARNING_BOUNDS,
    );
    for (let i = 0; i < 8; i += 1) {
      clusterPool.spawn({
        x: 270,
        y: 340 + (i % 4) * 32,
        damage: 38 + i * 5,
        isCrit: false,
        armorMitigated: false,
        targetId: `mob-${i % 2}`,
      });
    }
    const beforeCluster = clusterPool.getActive();
    expect(beforeCluster.some((item) => !isClearOfCorridor(item))).toBe(true);

    clusterPool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    for (let f = 0; f < 15; f += 1) {
      clusterPool.update(16.67);
      const view = clusterPool.getActiveView();
      expect(view).toHaveLength(8);
      expect(countDamageNumberOverlaps(view), `relocated cluster frame ${f} overlaps`).toBe(0);
      for (const item of view) {
        assertRoadContained(item, BOSS_WARNING_BOUNDS, `relocated frame ${f} id=${item.id}`);
        expect(
          isClearOfCorridor(item),
          `relocated frame ${f} id=${item.id} (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must clear corridor`,
        ).toBe(true);
      }
    }
  });

  it('does NOT unnecessarily shift popups below corridorMaxY (y=680 > 620) out of center', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      303,
      BOSS_WARNING_BOUNDS,
    );
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);

    const low = pool.spawn({
      x: 270,
      y: 680,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
    });
    expect(low.x).toBeCloseTo(270, 3);
    expect(low.y).toBeCloseTo(680, 3);

    for (let f = 0; f < 30; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(view).toHaveLength(1);
      expect(
        Math.abs(view[0]!.x - 270),
        `frame ${f}: popup spawned at y=680 should stay centered (got x=${view[0]!.x.toFixed(1)})`,
      ).toBeLessThanOrEqual(1e-3);
      assertRoadContained(view[0]!, BOSS_WARNING_BOUNDS, `low popup frame ${f}`);
      expect(isClearOfCorridor(view[0]!), `low popup frame ${f} must not intrude above maxY=620`).toBe(
        true,
      );
    }
  });

  it('degrades gracefully for ultra-wide crit plates (1803×46, boxWidth=203) without OOB, crashes, or overlaps, and keeps 0 overlaps under flank saturation', () => {
    // 1. 7 ultra-wide aggregated crit plates under Boss Warning bounds + active corridor
    const critPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      0x5a17c3d1,
      BOSS_WARNING_BOUNDS,
    );
    critPool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);

    for (let i = 0; i < 7; i += 1) {
      const item = critPool.spawn({
        x: 270,
        y: 340 + i * 24,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
        revealDelayMs: 0,
      });
      expect(item.text).toBe('1803×46');
      expect(item.boxWidth).toBeGreaterThan(180);
    }

    for (let f = 0; f < 8; f += 1) {
      critPool.update(16.67);
      const view = critPool.getActiveView();
      expect(view).toHaveLength(7);
      expect(countDamageNumberOverlaps(view), `wide crit frame ${f} must have 0 overlaps`).toBe(0);
      for (const item of view) {
        assertRoadContained(item, BOSS_WARNING_BOUNDS, `wide crit frame ${f} id=${item.id}`);
      }
    }

    // 2. Mixed ultra-wide crit plates + normal popups
    const mixedPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      404,
      BOSS_WARNING_BOUNDS,
    );
    mixedPool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    for (let i = 0; i < 2; i += 1) {
      mixedPool.spawn({
        x: 270,
        y: 380 + i * 95,
        damage: 1803,
        isCrit: true,
        armorMitigated: false,
        badgeSuffix: '×46',
      });
    }
    for (let i = 0; i < 6; i += 1) {
      mixedPool.spawn({
        x: 270,
        y: 330 + i * 28,
        damage: 36 + i * 4,
        isCrit: false,
        armorMitigated: false,
      });
    }
    for (let f = 0; f < 10; f += 1) {
      mixedPool.update(16.67);
      const view = mixedPool.getActiveView();
      expect(view).toHaveLength(8);
      expect(countDamageNumberOverlaps(view), `mixed frame ${f} must have 0 overlaps`).toBe(0);
      for (const item of view) {
        assertRoadContained(item, BOSS_WARNING_BOUNDS, `mixed frame ${f} id=${item.id}`);
        if (item.tier !== 'crit') {
          expect(isClearOfCorridor(item), `mixed normal id=${item.id} frame ${f} clears corridor`).toBe(
            true,
          );
        }
      }
    }

    // 3. Flank saturation fallback: 22 normal popups inside Boss Warning bounds relax corridor before ever overlapping
    const satPool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false },
      505,
      BOSS_WARNING_BOUNDS,
    );
    satPool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    for (let i = 0; i < 22; i += 1) {
      satPool.spawn({
        x: 270,
        y: 330 + (i % 6) * 40,
        damage: 40 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }
    for (let f = 0; f < 6; f += 1) {
      satPool.update(16.67);
      const view = satPool.getActiveView();
      expect(view).toHaveLength(22);
      expect(countDamageNumberOverlaps(view), `saturated flanks frame ${f} must still have 0 overlaps`).toBe(
        0,
      );
      for (const item of view) {
        assertRoadContained(item, BOSS_WARNING_BOUNDS, `saturated frame ${f} id=${item.id}`);
      }
    }
  });

  it('supports dirty-checked 60Hz calls, clearCorridorExclusion(), clear() preservation, NaN/inverted bounds resilience, and zero per-frame heap allocations', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, handoffEnabled: false },
      606,
      BOSS_WARNING_BOUNDS,
    );
    for (let i = 0; i < 6; i += 1) {
      pool.spawn({
        x: 270,
        y: 340 + i * 38,
        damage: 45 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }

    // 1. Dirty-check: repeated identical 60Hz calls perform ZERO collision re-resolves
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    const firstView = pool.getActiveView();
    expect(firstView).toHaveLength(6);

    const resolveSpy = vi.spyOn(
      pool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );
    for (let i = 0; i < 60; i += 1) {
      pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      const view = pool.getActiveView();
      expect(view).toBe(firstView);
    }
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    // 2. clear() clears slots while preserving corridor exclusion (matching roadBounds convention)
    pool.clear();
    expect(pool.bounds).toEqual(BOSS_WARNING_BOUNDS);
    const afterClearSpawn = pool.spawn({
      x: 270,
      y: 360,
      damage: 50,
      isCrit: false,
      armorMitigated: false,
    });
    expect(isClearOfCorridor(afterClearSpawn)).toBe(true);

    // 3. clearCorridorExclusion() disables exclusion cleanly and is dirty-checked
    pool.clearCorridorExclusion();
    pool.getActiveView();
    resolveSpy.mockClear();
    for (let i = 0; i < 10; i += 1) {
      pool.clearCorridorExclusion();
      pool.getActiveView();
    }
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    const centerAfterClear = pool.spawn({
      x: 270,
      y: 420,
      damage: 50,
      isCrit: false,
      armorMitigated: false,
    });
    expect(centerAfterClear.x).toBeCloseTo(270, 3);

    // 4. NaN / inverted / non-finite bounds cleanly deactivate without throwing or producing NaN
    const badInputs: ReadonlyArray<readonly [number, number, number?]> = [
      [Number.NaN, 365, 620],
      [175, Number.NaN, 620],
      [365, 175, 620],
      [270, 270, 620],
      [Number.NEGATIVE_INFINITY, 365, 620],
      [175, Number.POSITIVE_INFINITY, 620],
    ];
    for (const [minX, maxX, maxY] of badInputs) {
      pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      pool.setCorridorExclusion(minX, maxX, maxY);
      pool.clear();
      const item = pool.spawn({
        x: 270,
        y: 360,
        damage: 44,
        isCrit: false,
        armorMitigated: false,
      });
      expect(Number.isFinite(item.x)).toBe(true);
      expect(Number.isFinite(item.y)).toBe(true);
      expect(item.x).toBeCloseTo(270, 3);
    }

    // Undefined or NaN maxY defaults cleanly to full vertical corridor (+Infinity) and stays dirty-checked
    pool.clear();
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, Number.NaN);
    const fullVert = pool.spawn({
      x: 270,
      y: 720,
      damage: 44,
      isCrit: false,
      armorMitigated: false,
    });
    expect(isClearOfCorridor(fullVert, CORRIDOR_MIN_X, CORRIDOR_MAX_X, Number.POSITIVE_INFINITY)).toBe(
      true,
    );
    pool.getActiveView();
    resolveSpy.mockClear();
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X);
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, Number.NaN);
    pool.getActiveView();
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    // 5. Zero per-frame heap allocations across 30 steady-state corridor frames
    pool.clear();
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    for (let i = 0; i < 8; i += 1) {
      pool.spawn({
        x: 270,
        y: 330 + i * 26,
        damage: 40 + i,
        isCrit: false,
        armorMitigated: false,
        targetId: `t-${i % 3}`,
      });
    }
    // Warm up activeViewPool references once
    const warmView = pool.getActiveView();
    const warmItemRefs = warmView.map((item) => item);
    expect(warmItemRefs).toHaveLength(8);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let f = 0; f < 30; f += 1) {
      pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(view).toBe(warmView);
      for (let i = 0; i < view.length; i += 1) {
        expect(view[i]).toBe(warmItemRefs[i]);
      }
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);

    // 6. Target motion pulling an active popup into corridor via syncTargetPositions gets re-evicted cleanly
    pool.clear();
    pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    pool.spawn({
      x: 130,
      y: 380,
      damage: 46,
      isCrit: false,
      armorMitigated: false,
      targetId: 'walker-1',
      entityX: 130,
      entityY: 410,
      entityRadius: 16,
    });
    pool.syncTargetPositions((id) => (id === 'walker-1' ? { x: 310, y: 410 } : null));
    const afterSync = pool.getActiveView();
    expect(afterSync).toHaveLength(1);
    assertRoadContained(afterSync[0]!, BOSS_WARNING_BOUNDS, 'post-sync target');
    expect(isClearOfCorridor(afterSync[0]!)).toBe(true);
  });

  it('[R22-6 + Corridor] caps single-frame overlapsOtherRevealed <= 1200 when 64 normals are compressed into top: 160..215 with corridor [175, 365]', () => {
    const runCompressed64 = (activateCorridorBeforeSpawn: boolean): { readonly frame0: number; readonly nextFramesMax: number } => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false },
        20261129,
        { left: 50, right: 490, top: 80, bottom: 800, orientation: 'vertical' },
      );
      if (activateCorridorBeforeSpawn) {
        pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      }

      for (let i = 0; i < 64; i += 1) {
        pool.spawn({
          damage: 42 + (i % 50),
          x: 90 + (i % 8) * 50,
          y: 120 + Math.floor(i / 8) * 80,
          isCrit: false,
          armorMitigated: false,
        });
      }

      if (!activateCorridorBeforeSpawn) {
        pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      }
      pool.setBounds({ left: 50, right: 490, top: 160, bottom: 215, orientation: 'vertical' });

      const overlapsSpy = vi.spyOn(
        pool as unknown as { overlapsOtherRevealed: (...args: unknown[]) => boolean },
        'overlapsOtherRevealed',
      );
      pool.update(16.67);
      pool.getActiveView();
      const frame0 = overlapsSpy.mock.calls.length;

      let nextFramesMax = 0;
      for (let f = 0; f < 5; f += 1) {
        overlapsSpy.mockClear();
        pool.update(16.67);
        pool.getActiveView();
        if (overlapsSpy.mock.calls.length > nextFramesMax) {
          nextFramesMax = overlapsSpy.mock.calls.length;
        }
      }
      return { frame0, nextFramesMax };
    };

    const preActive = runCompressed64(true);
    expect(
      preActive.frame0,
      `corridor pre-active compressed-64 overlapsOtherRevealed (${preActive.frame0}) must stay <= 1200`,
    ).toBeLessThanOrEqual(1200);
    expect(preActive.nextFramesMax).toBeLessThanOrEqual(1200);

    const midActivate = runCompressed64(false);
    expect(
      midActivate.frame0,
      `corridor mid-activate compressed-64 overlapsOtherRevealed (${midActivate.frame0}) must stay <= 1200`,
    ).toBeLessThanOrEqual(1200);
    expect(midActivate.nextFramesMax).toBeLessThanOrEqual(1200);
  });

  it('[R24-6a + Corridor] preserves cross-frame relocation backoff (<= 100 tryRelocateOverlappingSlot calls across 30 frames) for both 16 normals and 16 wide crits (×5) jammed in top: 200..260 with corridor [175, 365]', () => {
    const runJammed30Frames = (
      mode: 'normals' | 'wide-crits',
      warmBeforeSpy: boolean,
    ): { readonly relocCalls: number; readonly corridorEvictCalls: number } => {
      const pool = new DamageNumberPool(
        { maxActive: 32, handoffEnabled: false },
        999,
        { left: 50, right: 490, top: 200, bottom: 260, orientation: 'vertical' },
      );
      pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);

      for (let i = 0; i < 16; i += 1) {
        pool.spawn({
          x: 110 + (i % 4) * 60,
          y: 225,
          damage: mode === 'wide-crits' ? 1803 : 42 + i,
          isCrit: mode === 'wide-crits',
          armorMitigated: false,
          badgeSuffix: mode === 'wide-crits' ? '×5' : undefined,
        });
      }

      if (warmBeforeSpy) {
        pool.getActiveView();
      }

      const relocSpy = vi.spyOn(
        pool as unknown as { tryRelocateOverlappingSlot: (...args: unknown[]) => boolean },
        'tryRelocateOverlappingSlot',
      );
      const evictSpy = vi.spyOn(
        pool as unknown as { tryRelocateSlotOutOfCorridor: (...args: unknown[]) => boolean },
        'tryRelocateSlotOutOfCorridor',
      );

      for (let f = 0; f < 30; f += 1) {
        pool.update(16.67);
        pool.getActiveView();
      }

      return {
        relocCalls: relocSpy.mock.calls.length,
        corridorEvictCalls: evictSpy.mock.calls.length,
      };
    };

    const normalsWarm = runJammed30Frames('normals', true);
    expect(
      normalsWarm.relocCalls,
      `16 normals jammed (warm) tryRelocateOverlappingSlot=${normalsWarm.relocCalls} must stay <= 100`,
    ).toBeLessThanOrEqual(100);

    const normalsCold = runJammed30Frames('normals', false);
    expect(
      normalsCold.relocCalls,
      `16 normals jammed (cold) tryRelocateOverlappingSlot=${normalsCold.relocCalls} must stay <= 100`,
    ).toBeLessThanOrEqual(100);

    const critsWarm = runJammed30Frames('wide-crits', true);
    expect(
      critsWarm.relocCalls,
      `16 wide crits ×5 jammed (warm) tryRelocateOverlappingSlot=${critsWarm.relocCalls} must stay <= 100`,
    ).toBeLessThanOrEqual(100);
    expect(
      critsWarm.corridorEvictCalls,
      'wide crits that cannot fit on flanks must bypass corridor eviction completely',
    ).toBe(0);

    const critsCold = runJammed30Frames('wide-crits', false);
    expect(
      critsCold.relocCalls,
      `16 wide crits ×5 jammed (cold) tryRelocateOverlappingSlot=${critsCold.relocCalls} must stay <= 100`,
    ).toBeLessThanOrEqual(100);
    expect(critsCold.corridorEvictCalls).toBe(0);
  });

  it('[R22-6 + Corridor Jump] keeps max single-frame displacement <= 145px with 0 overlaps under saturated flanks (22 & 45 normals) and flank squeeze', () => {
    const measureSteadyStateMaxJump = (count: number, seed: number): { readonly maxJump: number; readonly maxOverlaps: number } => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false },
        seed,
        BOSS_WARNING_BOUNDS,
      );
      pool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
      for (let i = 0; i < count; i += 1) {
        pool.spawn({
          x: 270,
          y: 330 + (i % 8) * 36,
          damage: 36 + (i % 45),
          isCrit: false,
          armorMitigated: false,
        });
      }

      let prevPos = new Map(pool.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
      let maxJump = 0;
      let maxOverlaps = countDamageNumberOverlaps(pool.getActiveView());

      for (let f = 0; f < 20; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(view).toHaveLength(count);
        const ov = countDamageNumberOverlaps(view);
        if (ov > maxOverlaps) {
          maxOverlaps = ov;
        }
        const nextPos = new Map<number, { x: number; y: number }>();
        for (const item of view) {
          assertRoadContained(item, BOSS_WARNING_BOUNDS, `sat-${count} frame ${f} id=${item.id}`);
          const prev = prevPos.get(item.id);
          if (prev) {
            const d = Math.hypot(item.x - prev.x, item.y - prev.y);
            if (d > maxJump) {
              maxJump = d;
            }
          }
          nextPos.set(item.id, { x: item.x, y: item.y });
        }
        prevPos = nextPos;
      }

      return { maxJump, maxOverlaps };
    };

    const sat22 = measureSteadyStateMaxJump(22, 505);
    expect(sat22.maxOverlaps, '22 saturated normals must keep 0 overlaps').toBe(0);
    expect(
      sat22.maxJump,
      `22 saturated normals maxJump=${sat22.maxJump.toFixed(2)}px must stay <= 145px`,
    ).toBeLessThanOrEqual(145);

    const sat45 = measureSteadyStateMaxJump(45, 707);
    expect(sat45.maxOverlaps, '45 saturated normals must keep 0 overlaps').toBe(0);
    expect(
      sat45.maxJump,
      `45 saturated normals maxJump=${sat45.maxJump.toFixed(2)}px must stay <= 145px`,
    ).toBeLessThanOrEqual(145);

    // Flank squeeze: pack left flank densely while leaving right flank open, then tighten bounds
    // vertically so left-flank popups collide — must NEVER teleport 250-285px across corridor!
    const squeezePool = new DamageNumberPool(
      { maxActive: 32, handoffEnabled: false },
      808,
      { left: 50, right: 490, top: 294, bottom: 560, orientation: 'vertical' },
    );
    squeezePool.setCorridorExclusion(CORRIDOR_MIN_X, CORRIDOR_MAX_X, CORRIDOR_MAX_Y);
    for (let i = 0; i < 12; i += 1) {
      squeezePool.spawn({
        x: 115 + (i % 2) * 32,
        y: 330 + Math.floor(i / 2) * 34,
        damage: 44 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }
    let squeezePrev = new Map(squeezePool.getActiveView().map((item) => [item.id, { x: item.x, y: item.y }]));
    squeezePool.setBounds({ left: 50, right: 490, top: 340, bottom: 520, orientation: 'vertical' });

    let squeezeMaxJump = 0;
    for (let f = 0; f < 10; f += 1) {
      squeezePool.update(16.67);
      const view = squeezePool.getActiveView();
      expect(view).toHaveLength(12);
      expect(countDamageNumberOverlaps(view), `flank squeeze frame ${f} must have 0 overlaps`).toBe(0);
      const nextPos = new Map<number, { x: number; y: number }>();
      for (const item of view) {
        assertRoadContained(item, { left: 50, right: 490, top: 340, bottom: 520 }, `squeeze frame ${f} id=${item.id}`);
        const prev = squeezePrev.get(item.id);
        if (prev) {
          const d = Math.hypot(item.x - prev.x, item.y - prev.y);
          if (d > squeezeMaxJump) {
            squeezeMaxJump = d;
          }
        }
        nextPos.set(item.id, { x: item.x, y: item.y });
      }
      squeezePrev = nextPos;
    }
    expect(
      squeezeMaxJump,
      `flank squeeze maxJump=${squeezeMaxJump.toFixed(2)}px must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });
});
