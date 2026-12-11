import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';

type ExtendedSpawnParams = DamageNumberSpawnParams & {
  readonly entityBarHalfWidthPx?: number | undefined;
};

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_110_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 110,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const ENTITY_CORE_RATIO = 0.72;
const NON_BOSS_HULL_RIM_PAD_PX = 2;
const NON_BOSS_MIN_BAR_HALF_W_PX = 22;

function computeExpectedNonBossHalfX(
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
  const protectedHalfX = computeExpectedNonBossHalfX(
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
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - bossX) < halfW + bossRadius * BOSS_CROWN_WIDTH_RATIO - 1e-4 &&
    item.y + halfH > bossY - bossRadius + 1e-4 &&
    item.y - halfH < bossY + bossRadius * 0.85 - 1e-4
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

describe('R59-D3 / R58-F2 Corridor Eviction Non-Boss Bar Clearance & Single-Frame Jump Regressions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1. [R59-D3 · P2] tryRelocateSlotOutOfCorridor sideways eviction of non-Boss (r=14, topClear=24, botClear=24) clears own body + top/bottom bars across 18 consecutive frames (left & right flanks)', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly corridorMinX: number;
      readonly corridorMaxX: number;
      readonly spawnX: number;
      readonly entityX: number;
    }> = [
      {
        label: 'left-flank-eviction',
        corridorMinX: 192,
        corridorMaxX: 348,
        spawnX: 226,
        entityX: 162,
      },
      {
        label: 'right-flank-eviction',
        corridorMinX: 192,
        corridorMaxX: 348,
        spawnX: 314,
        entityX: 378,
      },
    ];

    for (const tc of cases) {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265901,
        TOP_66_BOUNDS,
      );

      // Spawn non-Boss popup before Boss corridor activates; then entity steps onto flank edge
      // so sideways eviction onto primEdge would land squarely on its own body / overhead-below bars.
      const spawned = pool.spawn({
        x: tc.spawnX,
        y: 416,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: `escort-${tc.label}`,
        entityX: tc.spawnX,
        entityY: 416,
        entityRadius: 14,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
      });

      // Age past 120ms follow window so popup floats inside future corridor, then align entity
      // on the flank edge at the popup's exact vertical band (entityY = before.y + 18 -> overhead bar
      // spans [before.y - 20 .. before.y + 56]) so sideways eviction to primEdge hits own body/bar head-on!
      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === spawned.id)!;
      const targetEntityY = Math.round(before.y + 18);
      pool.syncTargetPositions((id) =>
        id === `escort-${tc.label}`
          ? {
              x: tc.entityX,
              y: targetEntityY,
              entityTopClearancePx: 24,
              entityBottomClearancePx: 24,
            }
          : null,
      );
      expect(
        overlapsCorridor(before, tc.corridorMinX, tc.corridorMaxX, 584),
        `${tc.label} precondition: popup (${before.x.toFixed(1)},${before.y.toFixed(1)}) must start inside corridor`,
      ).toBe(true);

      const filterSpy = vi.spyOn(Array.prototype, 'filter');
      const mapSpy = vi.spyOn(Array.prototype, 'map');
      const sliceSpy = vi.spyOn(Array.prototype, 'slice');
      const concatSpy = vi.spyOn(Array.prototype, 'concat');

      pool.setCorridorExclusion(tc.corridorMinX, tc.corridorMaxX, 584);

      let prevX = before.x;
      let prevY = before.y;
      let maxJump = 0;

      for (let f = 0; f < 18; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `${tc.label} frame ${f} 0 overlaps`).toBe(0);
        const cur = view.find((it) => it.id === spawned.id)!;
        expect(cur, `${tc.label} frame ${f} slot active`).toBeDefined();
        assertInsideBounds(cur, TOP_66_BOUNDS, `${tc.label} frame ${f}`);
        expect(
          overlapsCorridor(cur, tc.corridorMinX, tc.corridorMaxX, 584),
          `${tc.label} frame ${f}: (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must stay outside corridor`,
        ).toBe(false);
        expect(
          overlapsNonBossBodyAndBars(cur, tc.entityX, targetEntityY, 14, 24, 24),
          `${tc.label} frame ${f}: evicted digit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}, w=${cur.boxWidth.toFixed(1)}, h=${cur.boxHeight.toFixed(1)}) must NOT land on own body/bars at (${tc.entityX},${targetEntityY})`,
        ).toBe(false);
        const jump = Math.hypot(cur.x - prevX, cur.y - prevY);
        if (jump > maxJump) {
          maxJump = jump;
        }
        prevX = cur.x;
        prevY = cur.y;
      }

      expect(
        maxJump,
        `${tc.label}: single-frame eviction jump (${maxJump.toFixed(1)}px) must stay <= 145px`,
      ).toBeLessThanOrEqual(145);
      expect(filterSpy).not.toHaveBeenCalled();
      expect(mapSpy).not.toHaveBeenCalled();
      expect(sliceSpy).not.toHaveBeenCalled();
      expect(concatSpy).not.toHaveBeenCalled();
    }
  });

  it('2. [R59-D3 · P2] tryRelocateSlotBelowCorridor downward eviction & below-corridor graze hold for non-Boss (r=14, topClear=24, botClear=24) clear own body + bars across 18 frames', () => {
    // Part A: Wide crit popup (cannot fit on 70px flanks when corridor=[120,420]) forced into
    // tryRelocateSlotBelowCorridor right onto its own non-Boss entity below corridorMaxY=440.
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265902,
        TOP_66_BOUNDS,
      );
      const entityX = 270;
      const entityY = 482;
      const spawned = pool.spawn({
        x: entityX,
        y: entityY,
        damage: 186,
        isCrit: true,
        armorMitigated: false,
        targetId: 'below-mob-a',
        entityX,
        entityY,
        entityRadius: 14,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
      });

      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === spawned.id)!;
      expect(
        overlapsCorridor(before, 120, 420, 440),
        `PartA precondition: crit (${before.x.toFixed(1)},${before.y.toFixed(1)}) starts inside [120,420]x[..440]`,
      ).toBe(true);

      pool.setCorridorExclusion(120, 420, 440);

      let prevX = before.x;
      let prevY = before.y;
      let maxJump = 0;

      for (let f = 0; f < 18; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `PartA frame ${f} 0 overlaps`).toBe(0);
        const cur = view.find((it) => it.id === spawned.id)!;
        assertInsideBounds(cur, TOP_66_BOUNDS, `PartA frame ${f}`);
        expect(
          overlapsCorridor(cur, 120, 420, 440),
          `PartA frame ${f}: crit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must clear corridor`,
        ).toBe(false);
        expect(
          overlapsNonBossBodyAndBars(cur, entityX, entityY, 14, 24, 24),
          `PartA frame ${f}: below-evicted crit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must NOT land on own body/bars at (${entityX},${entityY})`,
        ).toBe(false);
        const jump = Math.hypot(cur.x - prevX, cur.y - prevY);
        if (jump > maxJump) {
          maxJump = jump;
        }
        prevX = cur.x;
        prevY = cur.y;
      }

      expect(maxJump, `PartA max jump (${maxJump.toFixed(1)}px) <= 145px`).toBeLessThanOrEqual(145);
    }

    // Part B: Section-1 below-corridor graze hold (origY >= corridorMaxY - 2) when holding down to
    // floorY = corridorMaxY + halfH + 0.5 would push a normal non-Boss digit onto its own overhead bar.
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265903,
        TOP_66_BOUNDS,
      );
      const entityX = 270;
      const entityY = 500;
      const spawned = pool.spawn({
        x: entityX,
        y: entityY,
        damage: 44,
        isCrit: false,
        armorMitigated: false,
        targetId: 'below-graze-mob',
        entityX,
        entityY,
        entityRadius: 14,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
      });

      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === spawned.id)!;
      // Place corridorMaxY just 4px above popup center so origY >= corridorMaxY - 2 and top edge grazes corridorMaxY.
      // Holding down to floorY = corridorMaxY + halfH + 0.5 lands directly inside entity top bar [462..538].
      const corridorMaxY = before.y - 4;
      expect(
        overlapsCorridor(before, 212, 328, corridorMaxY),
        'PartB precondition: top edge grazes corridorMaxY',
      ).toBe(true);
      expect(
        before.y >= corridorMaxY - 2,
        'PartB precondition: center is below corridorMaxY - 2 (triggers Section-1 graze hold)',
      ).toBe(true);

      pool.setCorridorExclusion(212, 328, corridorMaxY);

      for (let f = 0; f < 16; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `PartB frame ${f} 0 overlaps`).toBe(0);
        const cur = view.find((it) => it.id === spawned.id)!;
        assertInsideBounds(cur, TOP_66_BOUNDS, `PartB frame ${f}`);
        expect(
          overlapsCorridor(cur, 212, 328, corridorMaxY),
          `PartB frame ${f}: (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must stay clear of corridor`,
        ).toBe(false);
        expect(
          overlapsNonBossBodyAndBars(cur, entityX, entityY, 14, 24, 24),
          `PartB frame ${f}: graze-held digit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must NOT overlap own overhead bar at (${entityX},${entityY})`,
        ).toBe(false);
      }
    }
  });

  it('3. [R58-F2 · P1] slag-aegis wide 1.22x shield bar (entityBarHalfWidthPx = 29) is protected at initial shoulder dodge, corridor eviction, update(), and through DenseDamageAggregator with bit-identical default when omitted', () => {
    // Part A: Initial top-edge shoulder dodge for slag-aegis (r=18, topClear=24, botClear=24, barHalfW=29)
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265904,
        TOP_66_BOUNDS,
      );
      const ex = 270;
      const ey = 96;
      const params: ExtendedSpawnParams = {
        x: ex,
        y: ey,
        damage: 58,
        isCrit: false,
        armorMitigated: true,
        targetId: 'slag-aegis-top',
        entityX: ex,
        entityY: ey,
        entityRadius: 18,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
        entityBarHalfWidthPx: 29,
      };
      const spawned = pool.spawn(params);
      assertInsideBounds(spawned, TOP_66_BOUNDS, 'PartA initial');
      expect(
        overlapsNonBossBodyAndBars(spawned, ex, ey, 18, 24, 24, 29),
        `PartA initial: slag-aegis shoulder digit (${spawned.x.toFixed(1)},${spawned.y.toFixed(1)}, halfW=${(spawned.boxWidth * 0.5).toFixed(1)}) must clear 29px wide shield bar at (${ex},${ey})`,
      ).toBe(false);

      for (let f = 0; f < 16; f += 1) {
        pool.update(16.67);
        const cur = pool.getActiveView().find((it) => it.id === spawned.id)!;
        assertInsideBounds(cur, TOP_66_BOUNDS, `PartA frame ${f}`);
        expect(
          overlapsNonBossBodyAndBars(cur, ex, ey, 18, 24, 24, 29),
          `PartA frame ${f}: slag-aegis digit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}) must stay clear of 29px shield bar`,
        ).toBe(false);
      }
    }

    // Part B: Corridor sideways eviction specifically testing the 22px -> 29px wide shield bar delta!
    // Corridor [215, 345], popup halfW ~ 26.5 -> primEdge = 215 - 26.5 - 2 = 186.5 (left edge = 160).
    // Entity at x=136: gap = 160 - 136 = 24px (> default 22px, < slag-aegis 29px!).
    {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265905,
        TOP_66_BOUNDS,
      );
      const ex = 136;
      const params: ExtendedSpawnParams = {
        x: 220,
        y: 416,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'slag-aegis-corr',
        entityX: 220,
        entityY: 416,
        entityRadius: 18,
        entityTopClearancePx: 24,
        entityBottomClearancePx: 24,
        entityBarHalfWidthPx: 29,
      };
      const spawned = pool.spawn(params);
      pool.update(130);
      const before = pool.getActiveView().find((it) => it.id === spawned.id)!;
      const ey = Math.round(before.y + 18);
      pool.syncTargetPositions((id) =>
        id === 'slag-aegis-corr'
          ? {
              x: ex,
              y: ey,
              entityTopClearancePx: 24,
              entityBottomClearancePx: 24,
              entityBarHalfWidthPx: 29,
            }
          : null,
      );
      expect(overlapsCorridor(before, 215, 345, 584)).toBe(true);

      pool.setCorridorExclusion(215, 345, 584);
      for (let f = 0; f < 16; f += 1) {
        pool.update(16.67);
        const cur = pool.getActiveView().find((it) => it.id === spawned.id)!;
        assertInsideBounds(cur, TOP_66_BOUNDS, `PartB frame ${f}`);
        expect(overlapsCorridor(cur, 215, 345, 584)).toBe(false);
        expect(
          overlapsNonBossBodyAndBars(cur, ex, ey, 18, 24, 24, 29),
          `PartB frame ${f}: corridor-evicted digit (${cur.x.toFixed(1)},${cur.y.toFixed(1)}, halfW=${(cur.boxWidth * 0.5).toFixed(1)}) must clear 29px slag-aegis shield bar at (${ex},${ey})`,
        ).toBe(false);
      }
    }

    // Part C: DenseDamageAggregator propagates & max-merges entityBarHalfWidthPx zero-GC (Boss strips it)
    {
      const agg = new DenseDamageAggregator();
      const sparseOut = agg.aggregateBatch(
        [
          {
            x: 200,
            y: 300,
            damage: 40,
            isCrit: false,
            armorMitigated: true,
            targetId: 'aegis-1',
            entityX: 200,
            entityY: 300,
            entityRadius: 18,
            entityTopClearancePx: 24,
            entityBottomClearancePx: 24,
            entityBarHalfWidthPx: 29,
          } as ExtendedSpawnParams,
        ],
        0,
      );
      expect(sparseOut).toHaveLength(1);
      expect((sparseOut[0] as ExtendedSpawnParams).entityBarHalfWidthPx).toBe(29);

      const clusterHits: ExtendedSpawnParams[] = [
        {
          x: 200,
          y: 300,
          damage: 30,
          isCrit: false,
          armorMitigated: true,
          targetId: 'aegis-1',
          entityX: 200,
          entityY: 300,
          entityRadius: 18,
          entityTopClearancePx: 20,
          entityBarHalfWidthPx: 24,
        },
        {
          x: 212,
          y: 305,
          damage: 35,
          isCrit: false,
          armorMitigated: true,
          targetId: 'aegis-2',
          entityX: 212,
          entityY: 305,
          entityRadius: 18,
          entityTopClearancePx: 24,
          entityBarHalfWidthPx: 29,
        },
        {
          x: 206,
          y: 302,
          damage: 32,
          isCrit: false,
          armorMitigated: true,
          targetId: 'aegis-3',
          entityX: 206,
          entityY: 302,
          entityRadius: 16,
          entityTopClearancePx: 18,
        },
        {
          x: 208,
          y: 304,
          damage: 28,
          isCrit: false,
          armorMitigated: true,
          targetId: 'aegis-4',
          entityX: 208,
          entityY: 304,
          entityRadius: 18,
          entityTopClearancePx: 22,
          entityBarHalfWidthPx: 27,
        },
      ];
      const merged = agg.aggregateBatch(clusterHits, 12);
      expect(merged).toHaveLength(1);
      expect((merged[0] as ExtendedSpawnParams).entityBarHalfWidthPx).toBe(29);

      // Boss hit (r=44 >= 30) strips entityBarHalfWidthPx to undefined
      const bossOut = agg.aggregateBatch(
        [
          {
            x: 270,
            y: 300,
            damage: 120,
            isCrit: true,
            armorMitigated: false,
            targetId: 'boss-1',
            entityX: 270,
            entityY: 300,
            entityRadius: 44,
            entityTopClearancePx: 24,
            entityBarHalfWidthPx: 29,
          } as ExtendedSpawnParams,
        ],
        0,
      );
      expect(bossOut).toHaveLength(1);
      expect((bossOut[0] as ExtendedSpawnParams).entityBarHalfWidthPx).toBeUndefined();
    }

    // Part D: Backward compatibility — omitting or passing 0/NaN/-5 entityBarHalfWidthPx is 100% bit-identical
    {
      const runTrace = (barHalfW: number | undefined): readonly { x: number; y: number }[] => {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20265906,
          TOP_66_BOUNDS,
        );
        const p: ExtendedSpawnParams = {
          x: 270,
          y: 96,
          damage: 48,
          isCrit: false,
          armorMitigated: false,
          targetId: 'compat-mob',
          entityX: 270,
          entityY: 96,
          entityRadius: 14,
          entityTopClearancePx: 22,
          entityBottomClearancePx: 22,
          ...(barHalfW !== undefined ? { entityBarHalfWidthPx: barHalfW } : {}),
        };
        pool.spawn(p);
        const trace: { x: number; y: number }[] = [];
        for (let f = 0; f < 10; f += 1) {
          pool.update(16.67);
          const item = pool.getActiveView()[0]!;
          trace.push({ x: item.x, y: item.y });
        }
        return trace;
      };

      const baseline = runTrace(undefined);
      expect(runTrace(0)).toEqual(baseline);
      expect(runTrace(-5)).toEqual(baseline);
      expect(runTrace(Number.NaN)).toEqual(baseline);
    }
  });

  it('4. [R59-D3 Control] Boss (r >= 30) corridor eviction remains 100% bit-identical and clear of Boss crown & corridor', () => {
    const runBossTrace = (withBarFields: boolean): readonly { x: number; y: number }[] => {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20265907,
        TOP_66_BOUNDS,
      );
      const bossX = 210;
      const bossY = 360;
      const bossR = 46;
      const p: ExtendedSpawnParams = {
        x: 240,
        y: 350,
        damage: 148,
        isCrit: false,
        armorMitigated: false,
        targetId: 'boss-ctrl',
        entityX: bossX,
        entityY: bossY,
        entityRadius: bossR,
        ...(withBarFields
          ? {
              entityTopClearancePx: 30,
              entityBottomClearancePx: 30,
              entityBarHalfWidthPx: 40,
            }
          : {}),
      };
      const spawned = pool.spawn(p);
      pool.update(130);
      pool.setCorridorExclusion(212, 328, 584);

      const trace: { x: number; y: number }[] = [];
      for (let f = 0; f < 15; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view)).toBe(0);
        const cur = view.find((it) => it.id === spawned.id)!;
        assertInsideBounds(cur, TOP_66_BOUNDS, `Boss frame ${f}`);
        expect(overlapsCorridor(cur, 212, 328, 584)).toBe(false);
        expect(overlapsBossCrown(cur, bossX, bossY, bossR)).toBe(false);
        trace.push({ x: cur.x, y: cur.y });
      }
      return trace;
    };

    const traceWithout = runBossTrace(false);
    const traceWith = runBossTrace(true);
    expect(traceWith).toEqual(traceWithout);
  });

  it('5a. [R48 T15 lunge_surge Single-Frame Jump <= 145px] compound setBossSilhouetteExclusion + syncTargetPositions (holdSlotOutsideOwnBody) honors frameSyncOrigin <= 145px', () => {
    const bandBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 294,
      bottom: 406,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20265908,
      bandBounds,
    );
    const bossR = 48;
    pool.setBossSilhouetteExclusion(360, 350, bossR);

    const escortId = 't15-cinder-dart';
    const escortPopup = pool.spawn({
      x: 112,
      y: 350,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: escortId,
      entityX: 112,
      entityY: 350,
      entityRadius: 14,
      entityTopClearancePx: 24,
      entityBottomClearancePx: 24,
    });

    pool.update(130);
    // Start popup near left road wall (x ~ 115), escort at x = 60 (to popup's left, wasRight = true)
    const internals = pool as unknown as {
      slots: Array<{
        active: boolean;
        id: number;
        x: number;
        y: number;
        startX: number;
        startY: number;
        lastTargetX: number;
        lastTargetY: number;
      }>;
    };
    const slot = internals.slots.find((s) => s.active && s.id === escortPopup.id)!;
    slot.x = 115;
    slot.y = 350;
    slot.startX = 115;
    slot.startY = 350 + 38;
    slot.lastTargetX = 60;
    slot.lastTargetY = 350;
    pool.update(16.67);

    const before = pool.getActiveView().find((it) => it.id === escortPopup.id)!;
    const beforeX = before.x;
    const beforeY = before.y;
    const halfW = before.boxWidth * 0.5;
    // Boss arrives at x = 148: left edge (148 - 43.2 - halfW = 78.6 < rMinX = 86) & top/bottom are blocked,
    // so holdSlotOutsideBossSilhouette pushes popup RIGHT by ~103px to ~218 and records frameSyncOrigin = (beforeX, beforeY).
    const bossNextX = 148;
    const bossRightLandingX = bossNextX + bossR * BOSS_CROWN_WIDTH_RATIO + halfW + 0.5;

    // Single frame (exact AshtideScene.ts lines 5405-5406 order):
    // 1. setBossSilhouetteExclusion pushes popup right ~103px to bossRightLandingX (~218).
    // 2. syncTargetPositions moves escort right to bossRightLandingX + 20 (~238):
    //    wasRight is TRUE against prevTargetX=60, so holdSlotOutsideOwnBody pushes popup ANOTHER ~68px right!
    //    Without frameSyncOrigin propagation in holdSlotOutsideOwnBody, total single-frame jump is ~172px (> 145px)!
    pool.setBossSilhouetteExclusion(bossNextX, beforeY, bossR);
    pool.syncTargetPositions((id) =>
      id === escortId
        ? {
            x: Math.round(bossRightLandingX + 20),
            y: Math.round(beforeY),
            entityTopClearancePx: 24,
            entityBottomClearancePx: 24,
          }
        : null,
    );
    pool.update(16.67);
    const after = pool.getActiveView().find((it) => it.id === escortPopup.id)!;
    const jump5a = Math.hypot(after.x - beforeX, after.y - beforeY);
    assertInsideBounds(after, bandBounds, '5a compound silhouette+ownBody');
    expect(
      overlapsBossSilhouette(after, bossNextX, beforeY, bossR),
      `5a: popup (${after.x.toFixed(1)},${after.y.toFixed(1)}) must stay clear of Boss silhouette`,
    ).toBe(false);
    expect(
      jump5a,
      `5a: compound setBossSilhouetteExclusion + syncTargetPositions single-frame jump (${jump5a.toFixed(2)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });

  it('5b. [R48 T15 lunge_surge Single-Frame Jump <= 145px] Boss-anchored holdSlotOutsideBossCrown sudden Boss jump/pushback escapes <= 145px with 0 Boss crown overlap', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20265909,
      TOP_66_BOUNDS,
    );
    const bossId = 't15-breachfang';
    const bossR = 52;
    const bossPopup = pool.spawn({
      x: 270,
      y: 350,
      damage: 128,
      isCrit: true,
      armorMitigated: false,
      targetId: bossId,
      entityX: 270,
      entityY: 160,
      entityRadius: bossR,
    });

    pool.update(130);
    const internals = pool as unknown as {
      slots: Array<{
        active: boolean;
        id: number;
        x: number;
        y: number;
        startX: number;
        startY: number;
        lastTargetX: number;
        lastTargetY: number;
      }>;
    };
    const slot = internals.slots.find((s) => s.active && s.id === bossPopup.id)!;
    slot.x = 270;
    slot.y = 330;
    slot.startX = 270;
    slot.startY = 330 + 38;
    slot.lastTargetX = 270;
    slot.lastTargetY = 160;
    pool.update(16.67);

    const before = pool.getActiveView().find((it) => it.id === bossPopup.id)!;
    const beforeX = before.x;
    const beforeY = before.y;
    const halfH = before.boxHeight * 0.5;
    expect(beforeY).toBeGreaterThan(160 + bossR * ENTITY_CORE_RATIO + halfH);

    // Boss surges/teleports so popup sits just inside Boss's new top crown (nearest clear = ~6px up, stale bottom = > 160px down)
    const nextBossY = beforeY + bossR + halfH - 6;
    pool.syncTargetPositions((id) => (id === bossId ? { x: 270, y: nextBossY } : null));
    pool.update(16.67);

    const after = pool.getActiveView().find((it) => it.id === bossPopup.id)!;
    const jump5b = Math.hypot(after.x - beforeX, after.y - beforeY);
    assertInsideBounds(after, TOP_66_BOUNDS, '5b Boss crown lunge/teleport');
    expect(
      overlapsBossCrown(after, 270, nextBossY, bossR),
      `5b: Boss popup (${after.x.toFixed(1)},${after.y.toFixed(1)}) must clear Boss crown at (270,${nextBossY.toFixed(1)})`,
    ).toBe(false);
    expect(
      jump5b,
      `5b: Boss crown sudden jump single-frame displacement (${jump5b.toFixed(2)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });

  it('5c. [R48 T15 lunge_surge Single-Frame Jump <= 145px] wide T15 crit plate (boxWidth > 125px) stays <= 145px during crowded pairwise separation with 0 overlaps', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20265910,
      TOP_110_BOUNDS,
    );
    const wideCrit = pool.spawn({
      x: 210,
      y: 360,
      damage: 1240,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×3',
    });
    expect(wideCrit.boxWidth, 'Precondition: T15 crit plate has boxWidth > 125px').toBeGreaterThan(125);

    // Spawn two sibling wide crits left of wideCrit, plus vertical blockers above/below so horizontal
    // chain pressure tests separatePairX's frame-displacement cap on wide T15 crit plates.
    const leftCrit = pool.spawn({
      x: 140,
      y: 250,
      damage: 1180,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×2',
      targetId: 't15-mover-a',
    });
    const midCrit = pool.spawn({
      x: 150,
      y: 470,
      damage: 1160,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: '×2',
      targetId: 't15-mover-b',
    });
    pool.update(16.67);

    const beforeView = pool.getActiveView();
    const beforeCrit = beforeView.find((it) => it.id === wideCrit.id)!;
    const beforeX = beforeCrit.x;
    const beforeY = beforeCrit.y;

    // Move leftCrit & midCrit onto wideCrit's row via syncTargetPositions so pairwise separation
    // faces a 3-wide horizontal stack on the same row.
    pool.syncTargetPositions((id) => {
      if (id === 't15-mover-a') return { x: 140, y: beforeY + 120 };
      if (id === 't15-mover-b') return { x: 155, y: beforeY - 120 };
      return null;
    });
    expect(leftCrit.id).not.toBe(midCrit.id);
    pool.update(16.67);

    const view = pool.getActiveView();
    expect(countDamageNumberOverlaps(view), '5c: 0 overlaps after wide T15 crit separation').toBe(0);
    const afterCrit = view.find((it) => it.id === wideCrit.id)!;
    const jump5c = Math.hypot(afterCrit.x - beforeX, afterCrit.y - beforeY);
    assertInsideBounds(afterCrit, TOP_110_BOUNDS, '5c wide T15 crit');
    expect(
      jump5c,
      `5c: wide T15 crit plate single-frame displacement (${jump5c.toFixed(2)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });

  it('5d. [R48 T15 lunge_surge Single-Frame Jump <= 145px] moderate setBounds lift (top: 110 -> 174) + same-frame Boss/neighbor collision preserves frameSyncOrigin <= 145px', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20265911,
      TOP_110_BOUNDS,
    );
    // Boss-anchored popup sitting near top:110 above Boss (r=46 at y=240).
    // When T15 banner raises top 110 -> 174 (+64px), setBounds lifts & dodges the popup onto the
    // Boss shoulder (~95px from start), and same-frame neighbor collisions must NOT add another ~90px!
    const bossPopup = pool.spawn({
      x: 270,
      y: 170,
      damage: 84,
      isCrit: false,
      armorMitigated: false,
      targetId: 't15-boss-bounds',
      entityX: 270,
      entityY: 230,
      entityRadius: 46,
    });
    // Pack neighbors into the Boss shoulder lane to trigger same-frame collision settling after setBounds
    pool.spawn({ x: 356, y: 215, damage: 46, isCrit: false, armorMitigated: false });
    pool.spawn({ x: 408, y: 215, damage: 48, isCrit: false, armorMitigated: false });
    pool.spawn({ x: 184, y: 215, damage: 42, isCrit: false, armorMitigated: false });

    pool.update(130);
    const beforeView = pool.getActiveView();
    expect(countDamageNumberOverlaps(beforeView)).toBe(0);
    const prevMap = new Map(beforeView.map((it) => [it.id, { x: it.x, y: it.y }]));

    const bannerBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 174,
      bottom: 820,
      orientation: 'vertical',
    };
    pool.setBounds(bannerBounds);
    pool.update(16.67);

    const afterView = pool.getActiveView();
    expect(countDamageNumberOverlaps(afterView), '5d: 0 overlaps after moderate setBounds').toBe(0);
    let maxJump5d = 0;
    let detail5d = '';
    for (const it of afterView) {
      assertInsideBounds(it, bannerBounds, `5d id=${it.id}`);
      const prev = prevMap.get(it.id);
      if (prev !== undefined) {
        const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
        if (jump > maxJump5d) {
          maxJump5d = jump;
          detail5d = `id=${it.id} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(2)}px`;
        }
      }
    }
    expect(afterView.find((it) => it.id === bossPopup.id)).toBeDefined();
    expect(
      maxJump5d,
      `5d: moderate setBounds + resolveActiveCollisions jump must stay <= 145px (got ${detail5d})`,
    ).toBeLessThanOrEqual(145);
  });
});
