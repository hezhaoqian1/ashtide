import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const DAMAGE_NUMBERS_SRC_PATH = resolve(process.cwd(), 'src/render/damageNumbers.ts');

const TOP_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

interface SlotInternals {
  active: boolean;
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  sepOffsetX: number;
  sepOffsetY: number;
  boxWidth: number;
  boxHeight: number;
  driftVx: number;
  risePx: number;
  ageMs: number;
  lifetimeMs: number;
  revealDelayMs: number;
  rendered: boolean;
  targetId: string | null;
  hasEntityAnchor: boolean;
  lastTargetX: number;
  lastTargetY: number;
  entityRadius: number;
}

interface PoolInternals {
  slots: SlotInternals[];
  collisionsDirty: boolean;
  snapshotDirty: boolean;
  nonBossFlippedBarCount: number;
  nonBossFlippedBarMaxY: number;
  nonBossFlippedBarRects: Float64Array;
  nonBossFlippedBarBackoffFrames: Uint8Array;
  nonBossFlippedBarBackoffAnchor: Float64Array;
  nonBossFlippedBarBackoffAnchorCount: number;
  hasFrameSyncOrigin: Uint8Array;
  frameSyncOriginX: Float64Array;
  frameSyncOriginY: Float64Array;
  activeIndicesScratch: number[];
  colHasRect: Uint8Array;
  colMinX: Float64Array;
  colMaxX: Float64Array;
  colMinY: Float64Array;
  colMaxY: Float64Array;
  colStartX: Float64Array;
  colStartY: Float64Array;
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

function slotOverlapsRect(
  slot: Pick<SlotInternals, 'x' | 'y' | 'boxWidth' | 'boxHeight'>,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): boolean {
  const halfW = slot.boxWidth * 0.5;
  const halfH = slot.boxHeight * 0.5;
  return (
    slot.x + halfW > minX + 1e-4 &&
    slot.x - halfW < maxX - 1e-4 &&
    slot.y + halfH > minY + 1e-4 &&
    slot.y - halfH < maxY - 1e-4
  );
}

function itemOverlapsRect(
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

function findSlotIndexById(internals: PoolInternals, id: number): number {
  return internals.slots.findIndex((s) => s.active && s.id === id);
}

function extractMethodBody(source: string, signaturePrefix: string): string {
  const start = source.indexOf(signaturePrefix);
  expect(start, `method ${signaturePrefix} must exist`).toBeGreaterThan(-1);
  const openParen = source.indexOf('(', start);
  let parenDepth = 0;
  let afterParams = -1;
  for (let i = openParen; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) {
        afterParams = i + 1;
        break;
      }
    }
  }
  const openBrace = source.indexOf('{', afterParams);
  let depth = 0;
  for (let i = openBrace; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBrace, i + 1);
      }
    }
  }
  throw new Error(`Unclosed method body for ${signaturePrefix}`);
}

describe('R74-F1: Non-Boss Flipped Bar 4px Backoff Hysteresis & Dirty-Check Skip', () => {
  it('preserves backoff and skips collisionsDirty on sub-4px bar drift while keeping exact stored geometry, then resets past 4px or count change', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      74001,
      TOP_BOUNDS,
    );
    const internals = pool as unknown as PoolInternals;

    // Spawn a target popup at (187, 90) surrounded by a dense grid blocking all pockets within 136px
    const trapped = pool.spawn({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
      entityX: 187,
      entityY: 134,
      entityRadius: 14,
    });
    for (let row = 0; row < 4; row += 1) {
      const by = 90 + row * 48;
      for (let col = 0; col < 5; col += 1) {
        const bx = 92 + col * 62;
        if (row === 0 && Math.abs(bx - 187) < 55) continue;
        pool.spawn({
          x: bx,
          y: by + 44,
          damage: 30 + row * 5 + col,
          isCrit: false,
          armorMitigated: false,
          entityX: bx,
          entityY: by + 44,
          entityRadius: 14,
        });
      }
    }
    pool.getActiveView();

    // Activate huge flipped bar covering the trapped cluster -> eviction fails and stamps backoff = 12
    pool.setNonBossFlippedBarExclusions(new Float64Array([86, 360, 89.5, 240]), 1);
    expect(internals.collisionsDirty).toBe(true);
    pool.getActiveView();
    expect(internals.collisionsDirty).toBe(false);

    const trappedIdx = findSlotIndexById(internals, trapped.id);
    expect(trappedIdx).toBeGreaterThanOrEqual(0);
    // Stamp all currently overlapping slots into backoff to simulate steady-state saturated frame
    const backedOffIndices: number[] = [];
    for (let i = 0; i < internals.slots.length; i += 1) {
      const s = internals.slots[i]!;
      if (s.active && slotOverlapsRect(s, 86, 360, 89.5, 240)) {
        if (internals.nonBossFlippedBarBackoffFrames[i]! === 0) {
          internals.nonBossFlippedBarBackoffFrames[i] = 12;
        }
        backedOffIndices.push(i);
      }
    }
    expect(backedOffIndices.length).toBeGreaterThan(0);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(12);

    // 1. Sub-4px drift (+1.0px > 1e-3): stored geometry MUST update, backoff MUST remain 12, collisionsDirty MUST stay false
    pool.setNonBossFlippedBarExclusions(new Float64Array([87, 361, 90.5, 241]), 1);
    expect(internals.nonBossFlippedBarRects[0]).toBeCloseTo(87, 6);
    expect(internals.nonBossFlippedBarRects[1]).toBeCloseTo(361, 6);
    expect(internals.nonBossFlippedBarRects[2]).toBeCloseTo(90.5, 6);
    expect(internals.nonBossFlippedBarRects[3]).toBeCloseTo(241, 6);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(12);
    expect(internals.collisionsDirty).toBe(false);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(1);

    // 2. Oscillation and exact 4.0px boundary relative to anchor [86, 360, 89.5, 240]: still no reset, no dirty
    pool.setNonBossFlippedBarExclusions(new Float64Array([84, 358, 87.5, 238]), 1);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(12);
    expect(internals.collisionsDirty).toBe(false);

    pool.setNonBossFlippedBarExclusions(new Float64Array([90, 364, 93.5, 244]), 1);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(12);
    expect(internals.collisionsDirty).toBe(false);

    // 3. Cumulative drift past 4.0px (+4.5px vs anchor): resets backoff, refreshes anchor, marks collisionsDirty
    pool.setNonBossFlippedBarExclusions(new Float64Array([90.5, 364.5, 94.0, 244.5]), 1);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(0);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(90.5, 6);
    expect(internals.nonBossFlippedBarBackoffAnchor[2]).toBeCloseTo(94.0, 6);
    expect(internals.collisionsDirty).toBe(true);

    // 4. Re-stamp backoff, then shift +1.5px from the NEW anchor -> stays backed off & clean
    pool.getActiveView();
    expect(internals.collisionsDirty).toBe(false);
    for (const idx of backedOffIndices) {
      internals.nonBossFlippedBarBackoffFrames[idx] = 10;
    }
    pool.setNonBossFlippedBarExclusions(new Float64Array([92.0, 366.0, 95.5, 246.0]), 1);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(10);
    expect(internals.collisionsDirty).toBe(false);

    // 5. A separate un-backed-off slot overlapping the bar on sub-4px drift still sets collisionsDirty
    //    without clearing the backed-off slot's timer
    const freshIdx = backedOffIndices.find((idx) => idx !== trappedIdx)!;
    expect(freshIdx).toBeDefined();
    internals.nonBossFlippedBarBackoffFrames[freshIdx] = 0;
    pool.setNonBossFlippedBarExclusions(new Float64Array([92.5, 366.5, 96.0, 246.5]), 1);
    expect(internals.collisionsDirty).toBe(true);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(10);

    // 6. Count change (1 -> 2) resets backoff and updates anchorCount
    pool.getActiveView();
    internals.nonBossFlippedBarBackoffFrames[trappedIdx] = 9;
    pool.setNonBossFlippedBarExclusions(
      new Float64Array([92.5, 366.5, 96.0, 246.5, 400, 440, 89.5, 98.5]),
      2,
    );
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(0);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(2);

    // 7. Clearing to 0 resets anchorCount and backoff; clear() also resets anchorCount
    internals.nonBossFlippedBarBackoffFrames[trappedIdx] = 7;
    pool.setNonBossFlippedBarExclusions(null, 0);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(0);
    expect(internals.nonBossFlippedBarBackoffFrames[trappedIdx]).toBe(0);

    pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(1);
    pool.clear();
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(0);
  });

  it('refreshes nonBossFlippedBarBackoffAnchor when setBounds() resets backoff timers', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      74002,
      TOP_BOUNDS,
    );
    const internals = pool as unknown as PoolInternals;

    const item = pool.spawn({
      x: 187,
      y: 134,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
    });
    pool.getActiveView();

    pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);
    // Shift bar +3.0px (still within 4px of initial anchor 167)
    pool.setNonBossFlippedBarExclusions(new Float64Array([170, 210, 92.5, 101.5]), 1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(167, 6);

    // Move top bound down so the active popup shifts (movedAny === true -> resets backoffs & syncs anchor)
    const idx = findSlotIndexById(internals, item.id);
    internals.slots[idx]!.y = 90;
    internals.nonBossFlippedBarBackoffFrames[idx] = 8;
    pool.setBounds({ left: 50, right: 490, top: 82, bottom: 820, orientation: 'vertical' });

    expect(internals.nonBossFlippedBarBackoffFrames[idx]).toBe(0);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(170, 6);
    expect(internals.nonBossFlippedBarBackoffAnchor[2]).toBeCloseTo(92.5, 6);

    // Also verify setConfig({ maxActive }) expand and shrink reset backoff frames and sync the anchor
    pool.setNonBossFlippedBarExclusions(new Float64Array([172, 212, 94.5, 103.5]), 1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(170, 6);
    internals.nonBossFlippedBarBackoffFrames[idx] = 6;
    pool.setConfig({ maxActive: 96 });
    expect(internals.nonBossFlippedBarBackoffFrames.length).toBe(96);
    expect(internals.nonBossFlippedBarBackoffFrames[0]).toBe(0);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(172, 6);
    expect(internals.nonBossFlippedBarBackoffAnchor[2]).toBeCloseTo(94.5, 6);

    pool.setNonBossFlippedBarExclusions(new Float64Array([174, 214, 96.5, 105.5]), 1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(172, 6);
    internals.nonBossFlippedBarBackoffFrames[0] = 5;
    pool.setConfig({ maxActive: 32 });
    expect(internals.nonBossFlippedBarBackoffFrames.length).toBe(32);
    expect(internals.nonBossFlippedBarBackoffFrames[0]).toBe(0);
    expect(internals.nonBossFlippedBarBackoffAnchorCount).toBe(1);
    expect(internals.nonBossFlippedBarBackoffAnchor[0]).toBeCloseTo(174, 6);
    expect(internals.nonBossFlippedBarBackoffAnchor[2]).toBeCloseTo(96.5, 6);
  });
});

describe('R74-F2: holdSlotOutsideNonBossFlippedBars Union, Multi-Axis, Advancing Push & Companion Paths', () => {
  it('F2a: computes scalar union across multiple staggered flipped bars instead of aborting on the first bar', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      74010,
      TOP_BOUNDS,
    );
    const internals = pool as unknown as PoolInternals;

    // Two staggered overlapping bars: Bar 0 ends at y=97, Bar 1 ends at y=103
    const bars = new Float64Array([
      150, 195, 88, 97,
      178, 224, 93, 103,
    ]);
    pool.setNonBossFlippedBarExclusions(bars, 2);

    const spawned = pool.spawn({
      x: 186,
      y: 220,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
    });
    const idx = findSlotIndexById(internals, spawned.id);
    const slot = internals.slots[idx]!;
    const halfH = slot.boxHeight * 0.5;

    // Place popup just clear below Bar 1 (top = 104 > 103) so a single upward rise step crosses BOTH Bar 1 and Bar 0 (top < 97)
    const startY = 104 + halfH;
    slot.x = 186;
    slot.startX = 186;
    slot.y = startY;
    slot.startY = startY;
    slot.sepOffsetX = 0;
    slot.sepOffsetY = 0;
    slot.driftVx = 0;
    slot.risePx = 44;
    slot.ageMs = 0;
    pool.getActiveView();

    // Update 100ms (without calling getActiveView yet) so holdSlotOutsideNonBossFlippedBars alone must hold it clear
    pool.update(100);

    expect(
      slotOverlapsRect(slot, 150, 195, 88, 97),
      `slot (${slot.x.toFixed(1)}, ${slot.y.toFixed(1)}) must clear Bar 0 right after update()`,
    ).toBe(false);
    expect(
      slotOverlapsRect(slot, 178, 224, 93, 103),
      `slot (${slot.x.toFixed(1)}, ${slot.y.toFixed(1)}) must clear Bar 1 right after update()`,
    ).toBe(false);
    expect(slot.y - halfH).toBeGreaterThanOrEqual(103 + 0.5 - 1e-4);
    expect(Math.abs(slot.y - startY)).toBeLessThanOrEqual(2.5);
  });

  it('F2b: sorts candidate axes by previous-frame clearance, falls back when primary axis is blocked, falls back to (prevX, prevY) on staircase bars, and preserves C0 driftVx continuity', () => {
    // Subcase 1: Prefer largest-margin axis (left margin=8px > below margin=0.5px)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74011,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([190, 230, 89.5, 98.5]), 1);

      const item = pool.spawn({ x: 300, y: 300, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;

      // prevRight = 182 (left margin = 8px), prevTop = 99.0 (below margin = 0.5px)
      const prevX = 182 - halfW;
      const prevY = 99.0 + halfH;
      slot.x = prevX;
      slot.startX = prevX;
      slot.y = prevY;
      slot.startY = prevY;
      slot.sepOffsetX = 0;
      slot.sepOffsetY = 0;
      slot.risePx = 12;
      slot.driftVx = 120; // pushes rightward past x=190 while rising slightly above 98.5
      slot.ageMs = 0;
      pool.getActiveView();

      pool.update(120);
      expect(slotOverlapsRect(slot, 190, 230, 89.5, 98.5)).toBe(false);
      // Should pick LEFT (margin 8px > below margin 0.5px), letting vertical rise proceed instead of pinning below
      expect(slot.x + halfW).toBeLessThanOrEqual(190 - 0.5 + 1e-4);
      expect(slot.y).toBeLessThan(prevY - 1);
      // driftVx must flip negative (away from bar) with exact C0 continuity on the next frame
      expect(slot.driftVx).toBe(-120);
      const heldX = slot.x;
      pool.update(16.67);
      expect(Math.abs(slot.x - heldX)).toBeLessThan(3.0);
      expect(slot.x).toBeLessThanOrEqual(heldX + 1e-4);
    }

    // Subcase 2: Primary axis (left) blocked by another revealed popup -> falls back to secondary axis (below)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74012,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([190, 230, 89.5, 98.5]), 1);

      const mover = pool.spawn({ x: 300, y: 300, damage: 22, isCrit: false, armorMitigated: false });
      const blocker = pool.spawn({ x: 120, y: 300, damage: 19, isCrit: false, armorMitigated: false });
      const mIdx = findSlotIndexById(internals, mover.id);
      const bIdx = findSlotIndexById(internals, blocker.id);
      const slot = internals.slots[mIdx]!;
      const bSlot = internals.slots[bIdx]!;
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;

      const prevX = 182 - halfW; // left margin 8px
      const prevY = 99.5 + halfH; // below margin 1px
      slot.x = prevX;
      slot.startX = prevX;
      slot.y = prevY;
      slot.startY = prevY;
      slot.sepOffsetX = 0;
      slot.sepOffsetY = 0;
      slot.risePx = 18;
      slot.driftVx = 120;
      slot.ageMs = 0;

      // Put blocker above-left so holding at (leftClearX, roseY) overlaps blocker, while holding at (driftedX, belowClearY) is clear
      bSlot.x = 188 - halfW;
      bSlot.startX = bSlot.x;
      bSlot.y = prevY - slot.boxHeight - 10;
      bSlot.startY = bSlot.y;
      bSlot.sepOffsetX = 0;
      bSlot.sepOffsetY = 0;
      bSlot.risePx = 0;
      bSlot.driftVx = 0;
      bSlot.ageMs = 0;
      pool.getActiveView();

      pool.update(120);
      expect(slotOverlapsRect(slot, 190, 230, 89.5, 98.5)).toBe(false);
      // Secondary axis (below) succeeded right after update()
      expect(slot.y - halfH).toBeGreaterThanOrEqual(98.5 + 0.5 - 1e-4);
      expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);
    }

    // Subcase 3: Staircase L-shaped bars where (prevX, prevY) is clear of both bars yet inside their union -> holds at (prevX, prevY)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74013,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(
        new Float64Array([
          140, 180, 89, 98,
          179, 219, 98, 109,
        ]),
        2,
      );

      const item = pool.spawn({ x: 300, y: 300, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;

      // Clear below Bar 0 (top = 102 > 98) and clear left of Bar 1 (right = 177 < 179),
      // yet inside union [140, 219, 89, 109] on all 4 axes!
      const prevX = 177 - halfW;
      const prevY = 102 + halfH;
      slot.x = prevX;
      slot.startX = prevX;
      slot.y = prevY;
      slot.startY = prevY;
      slot.sepOffsetX = 0;
      slot.sepOffsetY = 0;
      slot.risePx = 22;
      slot.driftVx = 90;
      slot.ageMs = 0;
      pool.getActiveView();

      pool.update(120);
      expect(slotOverlapsRect(slot, 140, 180, 89, 98)).toBe(false);
      expect(slotOverlapsRect(slot, 179, 219, 98, 109)).toBe(false);
      expect(slot.x).toBeCloseTo(prevX, 4);
      expect(slot.y).toBeCloseTo(prevY, 4);
    }
  });

  it('F2c: smoothly nudges clear rendered/active popups (including hitstop rendered && ageMs===0) when flipped bars advance, capping multi-call displacement at 136px and preserving C0 driftVx', () => {
    // Subcase 1: Rendered active popup (ageMs > 0) smoothly pushed down by +3px immediately on setNonBossFlippedBarExclusions
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74020,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);

      const item = pool.spawn({ x: 187, y: 260, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfH = slot.boxHeight * 0.5;
      pool.update(100);
      const beforeY = 99.0 + halfH;
      slot.x = 187;
      slot.y = beforeY;
      slot.sepOffsetY = beforeY - (slot.startY - slot.risePx * (1 - Math.pow(1 - slot.ageMs / slot.lifetimeMs, 4)));
      slot.driftVx = 0;
      pool.getActiveView();

      // Advance bar downward by +3.0px (within 4px anchor hysteresis, encroaching 2.5px into popup)
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 92.5, 101.5]), 1);

      // Immediately clear right after setNonBossFlippedBarExclusions (before getActiveView)
      expect(slotOverlapsRect(slot, 167, 207, 92.5, 101.5)).toBe(false);
      expect(slot.y).toBeCloseTo(101.5 + halfH + 0.5, 4);
      expect(internals.hasFrameSyncOrigin[idx]).toBe(1);
      expect(internals.frameSyncOriginY[idx]).toBeCloseTo(beforeY, 4);
      // Public snapshot cache must reflect the smooth nudge immediately via snapshotDirty
      const activeSnapshot = pool.getActive();
      expect(activeSnapshot.length).toBe(1);
      expect(activeSnapshot[0]!.y).toBeCloseTo(101.5 + halfH + 0.5, 4);
      expect(itemOverlapsRect(activeSnapshot[0]!, 167, 207, 92.5, 101.5)).toBe(false);

      // Subsequent update stays smooth without snapping back into the bar
      const pushedY = slot.y;
      pool.update(16.67);
      expect(slotOverlapsRect(slot, 167, 207, 92.5, 101.5)).toBe(false);
      expect(Math.abs(slot.y - pushedY)).toBeLessThanOrEqual(2.0);
    }

    // Subcase 2: Hitstop parity (rendered === true && ageMs === 0)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74021,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);

      const item = pool.spawn({ x: 187, y: 260, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfH = slot.boxHeight * 0.5;
      slot.x = 187;
      slot.startX = 187;
      slot.y = 99.0 + halfH;
      slot.startY = slot.y;
      slot.sepOffsetX = 0;
      slot.sepOffsetY = 0;
      slot.ageMs = 0;
      pool.getActiveView(); // marks rendered = true while ageMs === 0
      expect(slot.rendered).toBe(true);
      expect(slot.ageMs).toBe(0);

      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 92.0, 101.0]), 1);
      expect(slotOverlapsRect(slot, 167, 207, 92.0, 101.0)).toBe(false);
      expect(slot.y).toBeCloseTo(101.0 + halfH + 0.5, 4);
      expect(slot.ageMs).toBe(0);

      // When hitstop resumes, no snap back
      const pushedY = slot.y;
      pool.update(16.67);
      expect(slotOverlapsRect(slot, 167, 207, 92.0, 101.0)).toBe(false);
      expect(Math.abs(slot.y - pushedY)).toBeLessThanOrEqual(2.0);
    }

    // Subcase 3: Cumulative multi-call intra-frame push strictly capped at MAX_STD_FRAME_DISP (136px)
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74022,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);

      const item = pool.spawn({ x: 187, y: 260, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfH = slot.boxHeight * 0.5;
      const originY = 99.0 + halfH;
      slot.x = 187;
      slot.startX = 187;
      slot.y = originY;
      slot.startY = originY;
      pool.getActiveView();

      // Advance +18px per step x 9 = +162px within the same frame without flushing getActiveView()
      for (let step = 1; step <= 9; step += 1) {
        const shift = step * 18;
        pool.setNonBossFlippedBarExclusions(
          new Float64Array([167, 207, 89.5 + shift, 98.5 + shift]),
          1,
        );
        expect(Math.abs(slot.y - originY)).toBeLessThanOrEqual(136 + 1e-4);
      }
      // At least 6 steps (+108px) should have pushed smoothly, stopping before 136px
      expect(slot.y - originY).toBeGreaterThanOrEqual(100);
      expect(slot.y - originY).toBeLessThanOrEqual(136 + 1e-4);
    }

    // Subcase 4: Does NOT push onto a directly touching neighbor popup
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74023,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);

      const topItem = pool.spawn({ x: 187, y: 260, damage: 22, isCrit: false, armorMitigated: false });
      const botItem = pool.spawn({ x: 187, y: 340, damage: 24, isCrit: false, armorMitigated: false });
      const tIdx = findSlotIndexById(internals, topItem.id);
      const bIdx = findSlotIndexById(internals, botItem.id);
      const tSlot = internals.slots[tIdx]!;
      const bSlot = internals.slots[bIdx]!;
      const halfH = tSlot.boxHeight * 0.5;
      tSlot.x = 187;
      tSlot.y = 99.0 + halfH;
      bSlot.x = 187;
      // Place directly at minimum vertical separation gap (boxHeight + 4)
      bSlot.y = tSlot.y + tSlot.boxHeight + 4.1;
      pool.getActiveView();

      const beforeTopY = tSlot.y;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 92.5, 101.5]), 1);
      // Must NOT push straight down into botItem; either held untouched for eviction or moved clear
      expect(Math.abs(tSlot.y - bSlot.y) >= tSlot.boxHeight + 4 - 1e-4 || Math.abs(tSlot.x - bSlot.x) >= tSlot.boxWidth + 6 - 1e-4).toBe(true);
      expect(tSlot.y).toBeCloseTo(beforeTopY, 4);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
    }

    // Subcase 5: Lateral advancing bar flips driftVx with exact C0 continuity
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74024,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([210, 250, 89.5, 98.5]), 1);

      const item = pool.spawn({ x: 160, y: 260, damage: 22, isCrit: false, armorMitigated: false });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfW = slot.boxWidth * 0.5;
      pool.update(300);
      const progress = slot.ageMs / slot.lifetimeMs;
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
      slot.driftVx = 20;
      const beforeX = 209 - halfW; // 1px clear on left flank
      slot.x = beforeX;
      slot.y = 94;
      slot.sepOffsetX = beforeX - (slot.startX + slot.driftVx * factor);
      slot.sepOffsetY = 94 - (slot.startY - slot.risePx * easedRise);
      pool.getActiveView();

      // Advance bar leftward by -3px into slot
      pool.setNonBossFlippedBarExclusions(new Float64Array([207, 247, 89.5, 98.5]), 1);
      expect(slotOverlapsRect(slot, 207, 247, 89.5, 98.5)).toBe(false);
      expect(slot.x).toBeCloseTo(207 - halfW - 0.5, 4);
      expect(slot.driftVx).toBe(-20);

      const pushedX = slot.x;
      pool.update(16.67);
      expect(Math.abs(slot.x - pushedX)).toBeLessThan(1.0);
      expect(slotOverlapsRect(slot, 207, 247, 89.5, 98.5)).toBe(false);
    }
  });

  it('F2d-1: setBounds() Pass 2 rejects shoulder candidates overlapping a non-Boss flipped bar', () => {
    // Subcase 1: setBounds() Pass 2 must reject shoulder candidates overlapping a flipped bar
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74030,
        { left: 50, right: 490, top: 40, bottom: 820, orientation: 'vertical' },
      );
      const internals = pool as unknown as PoolInternals;

      // Enemy slightly left of road midline (mid=270) -> prefSide = +1 (right shoulder at ex + er + halfW + 10)
      const ex = 220;
      const ey = 128;
      const er = 14;
      const item = pool.spawn({
        x: ex,
        y: ey,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'bounds-mob',
        entityX: ex,
        entityY: ey,
        entityRadius: er,
      });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;
      pool.getActiveView();

      // Place a flipped bar directly over the preferred right shoulder candidate
      const rightShoulderX = ex + er + halfW + 10;
      const barMinX = rightShoulderX - 18;
      const barMaxX = rightShoulderX + 18;
      const barMinY = ey - 14;
      const barMaxY = ey + 2;
      pool.setNonBossFlippedBarExclusions(new Float64Array([barMinX, barMaxX, barMinY, barMaxY]), 1);

      // Shrink top bound down so the popup is pushed downward into its own entity body at ey=128, triggering Pass 2
      pool.setBounds({ left: 50, right: 490, top: 100 - halfH + 2, bottom: 820, orientation: 'vertical' });

      // Right after setBounds() (BEFORE getActiveView() eviction!), Pass 2 must NOT have placed slot onto the flipped bar
      expect(
        slotOverlapsRect(slot, barMinX, barMaxX, barMinY, barMaxY),
        `setBounds Pass 2 placed slot at (${slot.x.toFixed(1)}, ${slot.y.toFixed(1)}) onto flipped bar [${barMinX.toFixed(1)},${barMaxX.toFixed(1)},${barMinY},${barMaxY}]`,
      ).toBe(false);
    }
  });

  it('F2d-2: tryRelocateOverlappingSlot() rejects candidates overlapping a non-Boss flipped bar', () => {
    {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        74031,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;

      const first = pool.spawn({ x: 240, y: 120, damage: 22, isCrit: false, armorMitigated: false });
      const second = pool.spawn({ x: 340, y: 120, damage: 25, isCrit: false, armorMitigated: false });
      const i0 = findSlotIndexById(internals, first.id);
      const i1 = findSlotIndexById(internals, second.id);
      const s0 = internals.slots[i0]!;
      const s1 = internals.slots[i1]!;

      // Force identical overlap coordinates at (240, 110) and place a flipped bar squarely over candidate 0 (blocker.y + bReqY)
      s0.x = 240;
      s0.y = 110;
      s1.x = 240;
      s1.y = 110;
      const bReqY = Math.max(0, (s0.boxHeight + s1.boxHeight) * 0.5 + 4) + 0.5;
      const cand0Y = s1.y + bReqY;
      // Cover both below (cand 0) and above (cand 1) with flipped bars so relocation must choose a lateral pocket
      pool.setNonBossFlippedBarExclusions(
        new Float64Array([
          220, 260, cand0Y - 6, cand0Y + 6,
          220, 260, 80, 96,
        ]),
        2,
      );

      internals.activeIndicesScratch.length = 0;
      internals.activeIndicesScratch.push(i0, i1);
      for (let k = 0; k < 2; k += 1) {
        const s = internals.slots[internals.activeIndicesScratch[k]!]!;
        internals.colHasRect[k] = 1;
        internals.colMinX[k] = TOP_BOUNDS.left + s.boxWidth * 0.5;
        internals.colMaxX[k] = TOP_BOUNDS.right - s.boxWidth * 0.5;
        internals.colMinY[k] = TOP_BOUNDS.top + s.boxHeight * 0.5;
        internals.colMaxY[k] = TOP_BOUNDS.bottom - s.boxHeight * 0.5;
        internals.colStartX[k] = s.x;
        internals.colStartY[k] = s.y;
      }

      const relocated = internals.tryRelocateOverlappingSlot(2, 0, 1, 0, 0, false, false, false, false);
      expect(relocated).toBe(true);
      expect(
        slotOverlapsRect(s0, 220, 260, cand0Y - 6, cand0Y + 6),
        `tryRelocateOverlappingSlot landed at (${s0.x.toFixed(1)}, ${s0.y.toFixed(1)}) on flipped bar`,
      ).toBe(false);
      expect(slotOverlapsRect(s0, 220, 260, 80, 96)).toBe(false);
    }
  });

  it('F2d-3: syncTargetPositions() holds following popups (including hitstop rendered && ageMs===0) outside flipped bars', () => {
    for (const isHitstop of [false, true] as const) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        isHitstop ? 74033 : 74032,
        TOP_BOUNDS,
      );
      const internals = pool as unknown as PoolInternals;
      pool.setNonBossFlippedBarExclusions(new Float64Array([167, 207, 89.5, 98.5]), 1);

      const item = pool.spawn({
        x: 187,
        y: 165,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        targetId: 'follow-mob',
        entityX: 187,
        entityY: 165,
        entityRadius: 14,
      });
      const idx = findSlotIndexById(internals, item.id);
      const slot = internals.slots[idx]!;
      const halfH = slot.boxHeight * 0.5;
      if (!isHitstop) {
        pool.update(16.67);
      }
      // Position clear below bar (top = 101 > 98.5) with target well below so follow upward drags straight into bar
      const beforeY = 101 + halfH;
      slot.x = 187;
      slot.y = beforeY;
      slot.lastTargetX = 187;
      slot.lastTargetY = 190;
      const progress = slot.ageMs / slot.lifetimeMs;
      const easedRise = 1 - Math.pow(1 - progress, 4);
      slot.sepOffsetY = beforeY - (slot.startY - slot.risePx * easedRise);
      slot.driftVx = 0;
      pool.getActiveView();
      expect(slot.rendered).toBe(true);
      if (isHitstop) {
        expect(slot.ageMs).toBe(0);
      }

      // Move target upward -30px -> followDy = -16.5px would drag popup top from 101 to 84.5 straight across [89.5, 98.5]
      pool.syncTargetPositions((id) => (id === 'follow-mob' ? { x: 187, y: 160 } : null));

      // Must be held clear IMMEDIATELY after syncTargetPositions() (before getActiveView())
      expect(
        slotOverlapsRect(slot, 167, 207, 89.5, 98.5),
        `syncTargetPositions (hitstop=${isHitstop}) dragged slot to (${slot.x.toFixed(1)}, ${slot.y.toFixed(1)}) into flipped bar`,
      ).toBe(false);
      expect(slot.y - halfH).toBeGreaterThanOrEqual(98.5 + 0.5 - 1e-4);
      expect(Math.abs(slot.y - beforeY)).toBeLessThanOrEqual(136);

      const view = pool.getActiveView();
      expect(itemOverlapsRect(view[0]!, 167, 207, 89.5, 98.5)).toBe(false);
    }
  });

  it('keeps all R74 non-Boss flipped-bar hot helpers strictly zero-GC', () => {
    const src = readFileSync(DAMAGE_NUMBERS_SRC_PATH, 'utf8');
    expect(
      /const\s+NON_BOSS_FLIPPED_BAR_MOVE_RESET_PX\s*=\s*4\s*;/.test(src),
      'NON_BOSS_FLIPPED_BAR_MOVE_RESET_PX = 4 constant must exist',
    ).toBe(true);
    for (const sig of [
      'setNonBossFlippedBarExclusions(',
      'private overlapsBarRects(',
      'private overlapsNonBossFlippedBar(',
      'private overlapsOtherRevealedSlot(',
      'private isFlippedBarHoldCandidateValid(',
      'private alignDriftAwayFromFlippedBarBox(',
      'private holdSlotOutsideNonBossFlippedBars(',
      'private syncNonBossFlippedBarBackoffAnchor(',
    ]) {
      const body = extractMethodBody(src, sig);
      expect(body, `${sig} must not allocate arrays/typed arrays/maps/sets`).not.toMatch(
        /\bnew\s+(Array|Float64Array|Float32Array|Int32Array|Uint8Array|Set|Map)\b/,
      );
      expect(body, `${sig} must not call .sort(`).not.toMatch(/\.sort\s*\(/);
      expect(body, `${sig} must not return fresh object literals`).not.toMatch(/return\s*\{/);
    }
  });
});

describe('R74-REV-1: Saturation Fallback Relaxes respectFlippedBars When !respectAnyEntity or !respectBoss', () => {
  function runTightGridScenario(opts: {
    seed: number;
    cols: number;
    rows: number;
    emptyCol: number;
    emptyRow: number;
    dupCol: number;
    dupRow: number;
    withNonBossAnchors: boolean;
    withFlippedBar: boolean;
    corridorCols?: readonly [number, number];
  }): { view: readonly DamageNumberItem[]; overlaps: number; pocketX: number; pocketY: number } {
    const probePool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      opts.seed,
      TOP_BOUNDS,
    );
    const probe = probePool.spawn({
      x: 200,
      y: 200,
      damage: 22,
      isCrit: false,
      armorMitigated: false,
    });
    const bw = probe.boxWidth;
    const bh = probe.boxHeight;
    const stepX = bw + 6 + 0.6;
    const stepY = bh + 4 + 0.6;
    const padX = Math.max(36, bw * 0.5 + 4);
    const padY = Math.max(24, bh * 0.5 + 4);
    const firstX = 50 + padX + 0.5;
    const firstY = 66 + padY + 0.5;
    const bounds: RenderRoadBounds = {
      left: 50,
      right: firstX + (opts.cols - 1) * stepX + padX + 0.5,
      top: 66,
      bottom: firstY + (opts.rows - 1) * stepY + padY + 0.5,
      orientation: 'vertical',
    };

    const totalSlots = opts.cols * opts.rows;
    const pool = new DamageNumberPool(
      { maxActive: Math.max(64, totalSlots + 4), handoffEnabled: false, jitterX: 0, jitterY: 0 },
      opts.seed + 1,
      bounds,
    );
    const internals = pool as unknown as PoolInternals;

    const coords: Array<{ x: number; y: number }> = [];
    for (let r = 0; r < opts.rows; r += 1) {
      for (let c = 0; c < opts.cols; c += 1) {
        if (r === opts.emptyRow && c === opts.emptyCol) continue;
        coords.push({ x: firstX + c * stepX, y: firstY + r * stepY });
      }
    }
    const dupX = firstX + opts.dupCol * stepX;
    const dupY = firstY + opts.dupRow * stepY;
    coords.push({ x: dupX, y: dupY });

    const spawnedIds: number[] = [];
    for (let i = 0; i < coords.length; i += 1) {
      const pt = coords[i]!;
      const item = pool.spawn({
        x: pt.x,
        y: pt.y,
        damage: 22,
        isCrit: false,
        armorMitigated: false,
        ...(opts.withNonBossAnchors
          ? {
              targetId: `mob-${i}`,
              entityX: pt.x,
              entityY: bounds.bottom + 80,
              entityRadius: 12,
            }
          : {}),
      });
      spawnedIds.push(item.id);
    }

    // Lock every slot squarely onto the tight grid so pairwise separation is geometrically jammed
    // and only post-pass relocation into the single empty pocket can clear the duplicate pair.
    for (let i = 0; i < spawnedIds.length; i += 1) {
      const idx = findSlotIndexById(internals, spawnedIds[i]!);
      const s = internals.slots[idx]!;
      const pt = coords[i]!;
      s.x = pt.x;
      s.startX = pt.x;
      s.y = pt.y;
      s.startY = pt.y;
      s.sepOffsetX = 0;
      s.sepOffsetY = 0;
      s.risePx = 0;
      s.driftVx = 0;
    }

    if (opts.corridorCols) {
      const [cStart, cEnd] = opts.corridorCols;
      const corrMinX = firstX + cStart * stepX - bw * 0.5 - 2;
      const corrMaxX = firstX + cEnd * stepX + bw * 0.5 + 2;
      pool.setCorridorExclusion(corrMinX, corrMaxX, bounds.bottom);
    }

    const pocketX = firstX + opts.emptyCol * stepX;
    const pocketY = firstY + opts.emptyRow * stepY;
    if (opts.withFlippedBar) {
      pool.setNonBossFlippedBarExclusions(
        new Float64Array([
          pocketX - bw * 0.5 - 4,
          pocketX + bw * 0.5 + 4,
          pocketY - bh * 0.5 - 4,
          pocketY + bh * 0.5 + 4,
        ]),
        1,
      );
    }
    internals.collisionsDirty = true;
    internals.snapshotDirty = true;

    const view = pool.getActiveView();
    expect(view.length).toBe(totalSlots);
    return { view, overlaps: countDamageNumberOverlaps(view), pocketX, pocketY };
  }

  it('relaxes flipped-bar avoidance in !useCorridor && !respectAnyEntity (unanchored popups)', () => {
    const base = {
      seed: 74100,
      cols: 6,
      rows: 3,
      emptyCol: 5,
      emptyRow: 2,
      dupCol: 4,
      dupRow: 0,
      withNonBossAnchors: false,
    };
    expect(runTightGridScenario({ ...base, withFlippedBar: false }).overlaps).toBe(0);
    expect(runTightGridScenario({ ...base, withFlippedBar: true }).overlaps).toBe(0);
  });

  it('relaxes flipped-bar avoidance in !useCorridor && !respectAnyEntity (activeLen > 32 non-Boss burst)', () => {
    // activeLen = 36 (> 32) non-Boss anchored burst -> respectOwnBodyNow = false, respectAnyEntity = false
    const base = {
      seed: 74110,
      cols: 12,
      rows: 3,
      emptyCol: 11,
      emptyRow: 2,
      dupCol: 10,
      dupRow: 0,
      withNonBossAnchors: true,
    };
    expect(runTightGridScenario({ ...base, withFlippedBar: false }).overlaps).toBe(0);
    expect(runTightGridScenario({ ...base, withFlippedBar: true }).overlaps).toBe(0);
  });

  it('relaxes flipped-bar avoidance in useCorridor && !respectBoss (warning corridor without Boss anchor or silhouette)', () => {
    // Active Boss warning corridor in center columns [2, 3] with non-Boss anchored popups
    // (corridorRespectOwnBody = true, respectBoss = false). Both flanks and the corridor are packed;
    // the sole reachable pocket at (col 7, row 2) is covered by a non-Boss flipped bar.
    const base = {
      seed: 74120,
      cols: 8,
      rows: 3,
      emptyCol: 7,
      emptyRow: 2,
      dupCol: 6,
      dupRow: 0,
      withNonBossAnchors: true,
      corridorCols: [2, 3] as const,
    };
    expect(runTightGridScenario({ ...base, withFlippedBar: false }).overlaps).toBe(0);
    expect(runTightGridScenario({ ...base, withFlippedBar: true }).overlaps).toBe(0);
  });
});
