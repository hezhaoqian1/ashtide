import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const TOP_82_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 82,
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

const TOP_134_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 134,
  bottom: 820,
  orientation: 'vertical',
};

const ENTITY_CORE_RATIO = 0.72;

function overlapsEntityCore(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const coreR = entityRadius * ENTITY_CORE_RATIO;
  return (
    Math.abs(item.x - entityX) < halfW + coreR - 1e-4 &&
    Math.abs(item.y - entityY) < halfH + coreR - 1e-4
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
  if (item.y - halfH >= maxY - 1e-4) {
    return false;
  }
  return item.x + halfW > minX + 1e-4 && item.x - halfW < maxX - 1e-4;
}

function assertInsideBounds(item: DamageNumberItem, bounds: RenderRoadBounds, label: string): void {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(
    item.x - halfW,
    `${label}: left edge (${(item.x - halfW).toFixed(2)}) must stay >= bounds.left (${bounds.left})`,
  ).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(
    item.x + halfW,
    `${label}: right edge (${(item.x + halfW).toFixed(2)}) must stay <= bounds.right (${bounds.right})`,
  ).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(
    item.y - halfH,
    `${label}: top edge (${(item.y - halfH).toFixed(2)}) must stay >= bounds.top (${bounds.top})`,
  ).toBeGreaterThanOrEqual(bounds.top - 1e-4);
  expect(
    item.y + halfH,
    `${label}: bottom edge (${(item.y + halfH).toFixed(2)}) must stay <= bounds.bottom (${bounds.bottom})`,
  ).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

describe('R32-B Top-Edge Entity Face-Avoidance for Damage Numbers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R32-B1] exact tide3-hit repro (entity 411,115 r=16, bounds.top=82, dmg=17): dodges cleanly clear of enemy head across all seeds, occupied shoulder, and mid-flight setBounds tightening', () => {
    // 1. Un-targeted hits across 64 deterministic seeds must NEVER jitter back onto the spitter's face
    for (let seed = 1; seed <= 64; seed += 1) {
      const pool = new DamageNumberPool({ handoffEnabled: false }, seed * 1009, TOP_82_BOUNDS);
      const item = pool.spawn({
        x: 411,
        y: 115,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        entityX: 411,
        entityY: 115,
        entityRadius: 16,
      });
      assertInsideBounds(item, TOP_82_BOUNDS, `seed=${seed} spitter`);
      expect(
        overlapsEntityCore(item, 411, 115, 16),
        `seed=${seed}: popup (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(1)}x${item.boxHeight.toFixed(1)} must not overlap spitter core at (411, 115, r=16)`,
      ).toBe(false);
    }

    // 2. Compact popup (boxWidth ~ 36, boxHeight ~ 24) also dodges cleanly without jittering onto head
    for (let seed = 1; seed <= 32; seed += 1) {
      const compactPool = new DamageNumberPool(
        {
          handoffEnabled: false,
          normal: { fontSizePx: 18, popScaleStart: 1, popDurationMs: 0 },
        },
        seed * 733,
        TOP_82_BOUNDS,
      );
      const item = compactPool.spawn({
        x: 411,
        y: 115,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        entityX: 411,
        entityY: 115,
        entityRadius: 16,
      });
      assertInsideBounds(item, TOP_82_BOUNDS, `compact seed=${seed}`);
      expect(
        overlapsEntityCore(item, 411, 115, 16),
        `compact seed=${seed}: popup (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not cover spitter head`,
      ).toBe(false);
    }

    // 3. Exact 20261201-1454-tide3-hit.png scenario:
    //    Preferred left shoulder (~359, 109) is ALREADY occupied by an adjacent hit's '17' popup
    //    while right shoulder is wall-blocked -> must dodge to below-feet pocket (0 overlaps, 0 face overlap)
    const occPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261201,
      TOP_82_BOUNDS,
    );
    const leftBlocker = occPool.spawn({
      x: 359,
      y: 155,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'adjacent-mob',
      entityX: 359,
      entityY: 155,
      entityRadius: 16,
    });
    expect(leftBlocker.x).toBeCloseTo(359, 1);
    expect(leftBlocker.y).toBeCloseTo(109, 1);
    const spitterHit = occPool.spawn({
      x: 411,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'ember-spitter-1',
      entityX: 411,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(spitterHit, TOP_82_BOUNDS, 'occupied-shoulder spitter spawn');
    expect(countDamageNumberOverlaps(occPool.getActiveView())).toBe(0);
    expect(
      overlapsEntityCore(spitterHit, 411, 115, 16),
      `occupied-shoulder spitter popup (${spitterHit.x.toFixed(1)}, ${spitterHit.y.toFixed(1)}) must dodge to below-feet instead of landing on head`,
    ).toBe(false);

    // Rising update() frames must NEVER drag the dodged popup back across the spitter's face
    for (let f = 0; f < 35; f += 1) {
      occPool.update(16.67);
      const view = occPool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === spitterHit.id);
      if (live) {
        assertInsideBounds(live, TOP_82_BOUNDS, `occupied-shoulder frame=${f}`);
        expect(
          overlapsEntityCore(live, 411, 115, 16),
          `occupied-shoulder frame=${f}: rising popup (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must stay clear of spitter head`,
        ).toBe(false);
      }
    }

    // 4. Mid-flight bounds.top tightening (66 -> 88 -> 118, Tide 3 debut/banner scenario):
    //    popup originally spawned above spitter at (411, 90) must slide to open shoulder instead of dropping onto (411, 112)
    const tightenPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261202,
      { left: 50, right: 490, top: 66, bottom: 820, orientation: 'vertical' },
    );
    const overhead = tightenPool.spawn({
      x: 411,
      y: 132,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'ember-spitter-tighten',
      entityX: 411,
      entityY: 132,
      entityRadius: 16,
    });
    expect(overlapsEntityCore(overhead, 411, 132, 16)).toBe(false);

    tightenPool.setBounds({ left: 50, right: 490, top: 88, bottom: 820, orientation: 'vertical' });
    const afterTighten = tightenPool.getActiveView().find((it) => it.id === overhead.id);
    expect(afterTighten).toBeDefined();
    assertInsideBounds(
      afterTighten!,
      { left: 50, right: 490, top: 88, bottom: 820, orientation: 'vertical' },
      'post-setBounds top=88',
    );
    expect(
      overlapsEntityCore(afterTighten!, 411, 132, 16),
      `post-setBounds top=88 popup (${afterTighten!.x.toFixed(1)}, ${afterTighten!.y.toFixed(1)}) must not clamp onto spitter face at (411, 132)`,
    ).toBe(false);

    // 5. Pixel-for-pixel live 20261201-1454-tide3-hit.png repro (bounds.top = 66 = TOP_ENGAGE_Y - 8):
    //    First '17' occupies (~355, 100) from adjacent hit; second '17' hits ember-spitter at (418, 102, r=16).
    //    Previously Pass 1 stepped right back onto (411, 90..94), covering the spitter's face!
    const liveTop66Bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const livePool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261211,
      liveTop66Bounds,
    );
    const livePrev = livePool.spawn({
      x: 355,
      y: 146,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'prev-mob',
      entityX: 355,
      entityY: 146,
      entityRadius: 16,
    });
    expect(livePrev.x).toBeCloseTo(355, 1);
    expect(livePrev.y).toBeCloseTo(100, 1);
    const liveSpitter = livePool.spawn({
      x: 418,
      y: 102,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'live-spitter',
      entityX: 418,
      entityY: 102,
      entityRadius: 16,
    });
    assertInsideBounds(liveSpitter, liveTop66Bounds, 'live tide3-hit spitter');
    expect(countDamageNumberOverlaps(livePool.getActiveView())).toBe(0);
    expect(
      overlapsEntityCore(liveSpitter, 418, 102, 16),
      `live tide3-hit spitter popup (${liveSpitter.x.toFixed(1)}, ${liveSpitter.y.toFixed(1)}) must not cover face at (418, 102)`,
    ).toBe(false);
  });

  it('[R32-B2] lowered bounds.top=118 and top=134 (Boss HUD / debut banner): center enemy dodges cleanly across occupied single shoulder, occupied dual shoulders -> below-feet, and jitter seeds', () => {
    // 1. Center enemy (270, 122, r=16) under top=118 with preferred right shoulder occupied -> opposite left shoulder
    const singleOccPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261203,
      TOP_118_BOUNDS,
    );
    const rightShoulderBlocker = singleOccPool.spawn({
      x: 322,
      y: 188,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      targetId: 'right-blocker',
      entityX: 322,
      entityY: 188,
      entityRadius: 16,
    });
    expect(rightShoulderBlocker.x).toBeCloseTo(322, 1);
    expect(rightShoulderBlocker.y).toBeCloseTo(142, 1);
    const centerDodge = singleOccPool.spawn({
      x: 270,
      y: 122,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'center-spitter-1',
      entityX: 270,
      entityY: 122,
      entityRadius: 16,
    });
    assertInsideBounds(centerDodge, TOP_118_BOUNDS, 'center top=118 single-occ');
    expect(countDamageNumberOverlaps(singleOccPool.getActiveView())).toBe(0);
    expect(
      overlapsEntityCore(centerDodge, 270, 122, 16),
      `center top=118 popup (${centerDodge.x.toFixed(1)}, ${centerDodge.y.toFixed(1)}) must dodge to open opposite shoulder`,
    ).toBe(false);
    expect(centerDodge.x).toBeLessThan(270 - 16);

    // 2. Center enemy (270, 122, r=16) under top=118 with BOTH shoulders occupied -> below-feet pocket
    const dualOccPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261204,
      TOP_118_BOUNDS,
    );
    const dualBlockerR = dualOccPool.spawn({
      x: 322,
      y: 188,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
      targetId: 'dual-r',
      entityX: 322,
      entityY: 188,
      entityRadius: 16,
    });
    const dualBlockerL = dualOccPool.spawn({
      x: 218,
      y: 188,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      targetId: 'dual-l',
      entityX: 218,
      entityY: 188,
      entityRadius: 16,
    });
    expect(dualBlockerR.y).toBeCloseTo(142, 1);
    expect(dualBlockerL.y).toBeCloseTo(142, 1);
    const belowFeet = dualOccPool.spawn({
      x: 270,
      y: 122,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'center-spitter-2',
      entityX: 270,
      entityY: 122,
      entityRadius: 16,
    });
    assertInsideBounds(belowFeet, TOP_118_BOUNDS, 'center top=118 dual-occ');
    expect(countDamageNumberOverlaps(dualOccPool.getActiveView())).toBe(0);
    expect(
      overlapsEntityCore(belowFeet, 270, 122, 16),
      `dual-occ center popup (${belowFeet.x.toFixed(1)}, ${belowFeet.y.toFixed(1)}) must dodge below feet`,
    ).toBe(false);
    expect(belowFeet.y).toBeGreaterThan(122 + 16);

    // Below-feet popup must NEVER rise back up across the enemy's face during update()
    for (let f = 0; f < 38; f += 1) {
      dualOccPool.update(16.67);
      const view = dualOccPool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === belowFeet.id);
      if (live) {
        assertInsideBounds(live, TOP_118_BOUNDS, `below-feet frame=${f}`);
        expect(
          overlapsEntityCore(live, 270, 122, 16),
          `below-feet frame=${f}: popup (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must not rise through enemy face`,
        ).toBe(false);
      }
    }

    // 3. Lowered bounds.top=134 (Boss Law Badge): center enemy at (270, 148, r=16) across 48 seeds
    for (let seed = 1; seed <= 48; seed += 1) {
      const pool134 = new DamageNumberPool({ handoffEnabled: false }, seed * 919, TOP_134_BOUNDS);
      const hit134 = pool134.spawn({
        x: 270,
        y: 148,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 148,
        entityRadius: 16,
      });
      assertInsideBounds(hit134, TOP_134_BOUNDS, `top=134 seed=${seed}`);
      expect(
        overlapsEntityCore(hit134, 270, 148, 16),
        `top=134 seed=${seed}: popup (${hit134.x.toFixed(1)}, ${hit134.y.toFixed(1)}) must clear enemy head`,
      ).toBe(false);
    }
  });

  it('[R32-B3] near-left-wall enemy (entity 76,115 r=16, bounds.left=50, bounds.top=82): dodges RIGHT away from wall, never clips bounds.left, and uses below-feet when right shoulder is occupied', () => {
    // 1. Across 64 seeds (no targetId / default jitter), must dodge RIGHT cleanly and never overlap face or clip left wall
    for (let seed = 1; seed <= 64; seed += 1) {
      const pool = new DamageNumberPool({ handoffEnabled: false }, seed * 613, TOP_82_BOUNDS);
      const item = pool.spawn({
        x: 76,
        y: 115,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        entityX: 76,
        entityY: 115,
        entityRadius: 16,
      });
      assertInsideBounds(item, TOP_82_BOUNDS, `left-wall seed=${seed}`);
      expect(item.x).toBeGreaterThan(76 + 16);
      expect(
        overlapsEntityCore(item, 76, 115, 16),
        `left-wall seed=${seed}: popup (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must dodge RIGHT clear of enemy core`,
      ).toBe(false);
    }

    // 2. Right shoulder occupied while left shoulder is blocked by left wall -> below-feet pocket
    const occPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261205,
      TOP_82_BOUNDS,
    );
    const leftWallBlocker = occPool.spawn({
      x: 128,
      y: 155,
      damage: 21,
      isCrit: false,
      armorMitigated: false,
      targetId: 'left-wall-neighbor',
      entityX: 128,
      entityY: 155,
      entityRadius: 16,
    });
    expect(leftWallBlocker.x).toBeCloseTo(128, 1);
    expect(leftWallBlocker.y).toBeCloseTo(109, 1);
    const wallHit = occPool.spawn({
      x: 76,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'left-wall-spitter',
      entityX: 76,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(wallHit, TOP_82_BOUNDS, 'left-wall occupied spawn');
    expect(countDamageNumberOverlaps(occPool.getActiveView())).toBe(0);
    expect(
      overlapsEntityCore(wallHit, 76, 115, 16),
      `left-wall occupied popup (${wallHit.x.toFixed(1)}, ${wallHit.y.toFixed(1)}) must clear enemy core via below-feet`,
    ).toBe(false);

    for (let f = 0; f < 30; f += 1) {
      occPool.update(16.67);
      const view = occPool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === wallHit.id);
      if (live) {
        assertInsideBounds(live, TOP_82_BOUNDS, `left-wall occupied frame=${f}`);
        expect(overlapsEntityCore(live, 76, 115, 16)).toBe(false);
      }
    }
  });

  it('[R32-B4] active Boss corridor right next to top-edge enemy: dodges AWAY from corridor with 0 corridor breaches and 0 face overlap (left flank, right flank, wall+corridor pinch, and 2-hit combo)', () => {
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;

    // 1. Enemy just RIGHT of corridor at (355, 115, r=16): left shoulder enters corridor -> MUST pick RIGHT shoulder
    const rightFlankPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261206,
      TOP_82_BOUNDS,
    );
    rightFlankPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const rightFlankHit = rightFlankPool.spawn({
      x: 355,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-right-spitter',
      entityX: 355,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(rightFlankHit, TOP_82_BOUNDS, 'corridor right-flank');
    expect(overlapsCorridor(rightFlankHit, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(
      overlapsEntityCore(rightFlankHit, 355, 115, 16),
      `corridor right-flank popup (${rightFlankHit.x.toFixed(1)}, ${rightFlankHit.y.toFixed(1)}) must dodge RIGHT instead of bouncing onto face at (355, 115)`,
    ).toBe(false);
    expect(rightFlankHit.x).toBeGreaterThan(355 + 16);

    // 2. Enemy just LEFT of corridor at (185, 115, r=16): right shoulder enters corridor -> MUST pick LEFT shoulder
    const leftFlankPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261207,
      TOP_82_BOUNDS,
    );
    leftFlankPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const leftFlankHit = leftFlankPool.spawn({
      x: 185,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-left-spitter',
      entityX: 185,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(leftFlankHit, TOP_82_BOUNDS, 'corridor left-flank');
    expect(overlapsCorridor(leftFlankHit, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(
      overlapsEntityCore(leftFlankHit, 185, 115, 16),
      `corridor left-flank popup (${leftFlankHit.x.toFixed(1)}, ${leftFlankHit.y.toFixed(1)}) must dodge LEFT instead of bouncing onto face at (185, 115)`,
    ).toBe(false);
    expect(leftFlankHit.x).toBeLessThan(185 - 16);

    // 3. Enemy pinned between shifted corridor [260, 385] and right wall at (411, 115, r=16):
    //    left shoulder blocked by corridor, right shoulder blocked by wall -> below-feet pocket
    const pinchPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261208,
      TOP_82_BOUNDS,
    );
    pinchPool.setCorridorExclusion(260, 385, corrMaxY);
    const pinchHit = pinchPool.spawn({
      x: 411,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-pinch-spitter',
      entityX: 411,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(pinchHit, TOP_82_BOUNDS, 'corridor pinch');
    expect(overlapsCorridor(pinchHit, 260, 385, corrMaxY)).toBe(false);
    expect(
      overlapsEntityCore(pinchHit, 411, 115, 16),
      `corridor pinch popup (${pinchHit.x.toFixed(1)}, ${pinchHit.y.toFixed(1)}) must use below-feet pocket clear of face and corridor`,
    ).toBe(false);

    for (let f = 0; f < 30; f += 1) {
      pinchPool.update(16.67);
      const live = pinchPool.getActiveView().find((it) => it.id === pinchHit.id);
      if (live) {
        assertInsideBounds(live, TOP_82_BOUNDS, `corridor pinch frame=${f}`);
        expect(overlapsCorridor(live, 260, 385, corrMaxY)).toBe(false);
        expect(overlapsEntityCore(live, 411, 115, 16)).toBe(false);
      }
    }

    // 4. Multi-hit combo on top-edge enemy pinned between left wall and corridor [212, 328] at (140, 115):
    //    Hit 1 takes left shoulder (~88), Hit 2 must NOT reverse back onto enemy face (140, 115)
    const comboPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261209,
      TOP_82_BOUNDS,
    );
    comboPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    const comboHit1 = comboPool.spawn({
      x: 140,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-combo-spitter',
      entityX: 140,
      entityY: 115,
      entityRadius: 16,
    });
    comboPool.update(80);
    const comboHit2 = comboPool.spawn({
      x: 140,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-combo-spitter',
      entityX: 140,
      entityY: 115,
      entityRadius: 16,
    });
    const activeCombo = comboPool.getActiveView();
    expect(activeCombo).toHaveLength(2);
    expect(countDamageNumberOverlaps(activeCombo)).toBe(0);
    for (const item of activeCombo) {
      assertInsideBounds(item, TOP_82_BOUNDS, `combo id=${item.id}`);
      expect(overlapsCorridor(item, corrMinX, corrMaxX, corrMaxY)).toBe(false);
      expect(
        overlapsEntityCore(item, 140, 115, 16),
        `combo id=${item.id} (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must stay clear of enemy face (hit1=${comboHit1.id}, hit2=${comboHit2.id})`,
      ).toBe(false);
    }
  });

  it('[R32-B5 · Zero-GC] top-edge face-avoidance spawnBatch, setBounds, update, and getActiveView perform zero hot-path array allocations', () => {
    const pool = new DamageNumberPool({ handoffEnabled: false }, 20261210, TOP_82_BOUNDS);
    pool.setCorridorExclusion(212, 328, 584);

    // Warm up internal view pool
    const warmBatch: DamageNumberSpawnParams[] = [
      { x: 411, y: 115, damage: 17, isCrit: false, armorMitigated: false, targetId: 'w1', entityX: 411, entityY: 115, entityRadius: 16 },
      { x: 355, y: 115, damage: 17, isCrit: false, armorMitigated: false, targetId: 'w2', entityX: 355, entityY: 115, entityRadius: 16 },
      { x: 76, y: 115, damage: 17, isCrit: false, armorMitigated: false, targetId: 'w3', entityX: 76, entityY: 115, entityRadius: 16 },
      { x: 185, y: 115, damage: 17, isCrit: false, armorMitigated: false, targetId: 'w4', entityX: 185, entityY: 115, entityRadius: 16 },
    ];
    pool.spawnBatch(warmBatch);
    const warmView = pool.getActiveView();
    const warmRefs = warmView.map((item) => item);
    expect(warmRefs).toHaveLength(4);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const hotBatch: DamageNumberSpawnParams[] = [
      { x: 411, y: 115, damage: 17, isCrit: false, armorMitigated: false, entityX: 411, entityY: 115, entityRadius: 16 },
    ];
    for (let f = 0; f < 24; f += 1) {
      if (f === 6) {
        pool.setBounds(TOP_118_BOUNDS);
      } else if (f === 12) {
        pool.setBounds(TOP_82_BOUNDS);
      }
      if (f % 8 === 0) {
        pool.spawnBatch(hotBatch);
      }
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(view).toBe(warmView);
      expect(countDamageNumberOverlaps(view)).toBe(0);
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
  });

  it('[R32-B6] mid-flight setBounds() below-feet dodge compensates startY for elapsed risePx (no +31.5..+42px downward teleport and 0 overlaps)', () => {
    const top66Bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261221,
      top66Bounds,
    );

    // 1. Target popup spawns cleanly above enemy at (411, 175, r=16) -> (411, 129)
    const target = pool.spawn({
      x: 411,
      y: 175,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'midflight-spitter',
      entityX: 411,
      entityY: 175,
      entityRadius: 16,
    });
    expect(target.x).toBeCloseTo(411, 1);
    expect(target.y).toBeCloseTo(129, 1);

    // 2. Left-shoulder blocker: rises to (340, ~168.9) at ageMs=200, blocking left shoulders (~359, ~365)
    //    while staying horizontally clear of x=411; right shoulder is wall-blocked (right=490)
    pool.spawn({
      x: 340,
      y: 248,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'left-shoulder-blocker',
      entityX: 340,
      entityY: 248,
      entityRadius: 16,
    });

    // 3. Lower revealed popup: rises to (411, ~260.9) at ageMs=200 (clear of below-feet y=215,
    //    but directly in the landing zone of an uncompensated +31.5px downward teleport!)
    pool.spawn({
      x: 411,
      y: 340,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'lower-revealed-popup',
      entityX: 411,
      entityY: 340,
      entityRadius: 16,
    });

    // Advance mid-flight (ageMs = 200ms, easedRise ~ 0.752)
    pool.update(200);
    expect(countDamageNumberOverlaps(pool.getActiveView())).toBe(0);

    // Tighten top bounds so target must dodge into the below-feet pocket (dodgedBelowEntity = true)
    pool.setBounds(TOP_134_BOUNDS);
    const afterSetBoundsView = pool.getActiveView();
    const afterSetBounds = afterSetBoundsView.find((it) => it.id === target.id);
    expect(afterSetBounds).toBeDefined();
    assertInsideBounds(afterSetBounds!, TOP_134_BOUNDS, 'midflight post-setBounds');
    expect(overlapsEntityCore(afterSetBounds!, 411, 175, 16)).toBe(false);
    expect(afterSetBounds!.y).toBeGreaterThan(175 + 16);
    expect(countDamageNumberOverlaps(afterSetBoundsView)).toBe(0);

    const yAfterSetBounds = afterSetBounds!.y;

    // Next frame must move continuously without a +31.5..+42px downward teleport or overlap
    pool.update(16.67);
    const nextView = pool.getActiveView();
    const afterNextFrame = nextView.find((it) => it.id === target.id);
    expect(afterNextFrame).toBeDefined();
    expect(
      Math.abs(afterNextFrame!.y - yAfterSetBounds),
      `mid-flight below-feet dodge must not teleport on next frame: yAfterSetBounds=${yAfterSetBounds.toFixed(2)}, yNext=${afterNextFrame!.y.toFixed(2)}`,
    ).toBeLessThanOrEqual(4);
    expect(countDamageNumberOverlaps(nextView)).toBe(0);
    expect(overlapsEntityCore(afterNextFrame!, 411, 175, 16)).toBe(false);
    assertInsideBounds(afterNextFrame!, TOP_134_BOUNDS, 'midflight next-frame');

    // Remaining frames stay smooth, overlap-free, and clear of enemy face
    let prevY = afterNextFrame!.y;
    for (let f = 0; f < 24; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === target.id);
      if (live) {
        expect(Math.abs(live.y - prevY)).toBeLessThanOrEqual(4);
        assertInsideBounds(live, TOP_134_BOUNDS, `midflight frame=${f}`);
        expect(overlapsEntityCore(live, 411, 175, 16)).toBe(false);
        prevY = live.y;
      }
    }
  });

  it('[R32-B7a] setBounds() lateral shoulder dodge onto Boss corridor flank aligns driftVx away from corridor', () => {
    const top66Bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;

    const flankPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261222,
      top66Bounds,
    );
    const flankHit = flankPool.spawn({
      x: 185,
      y: 160,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-flank-drift-target',
      entityX: 185,
      entityY: 160,
      entityRadius: 16,
    });
    expect(flankHit.x).toBeCloseTo(185, 1);
    expect(flankHit.y).toBeCloseTo(114, 1);

    flankPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    flankPool.setBounds(TOP_134_BOUNDS);
    const flankAfterBounds = flankPool.getActiveView().find((it) => it.id === flankHit.id);
    expect(flankAfterBounds).toBeDefined();
    expect(overlapsCorridor(flankAfterBounds!, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(overlapsEntityCore(flankAfterBounds!, 185, 160, 16)).toBe(false);
    expect(flankAfterBounds!.x).toBeLessThan(185 - 16);

    const flankXAfterBounds = flankAfterBounds!.x;
    flankPool.update(200);
    const flankAfterDrift = flankPool.getActiveView().find((it) => it.id === flankHit.id);
    expect(flankAfterDrift).toBeDefined();
    expect(overlapsCorridor(flankAfterDrift!, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(
      flankAfterDrift!.x,
      `popup dodged onto left corridor flank (${flankXAfterBounds.toFixed(2)}) must drift LEFT away from corridor, got ${flankAfterDrift!.x.toFixed(2)}`,
    ).toBeLessThan(flankXAfterBounds - 0.5);
  });

  it('[R32-B7b] setBounds() pi=4 corridor-flank projection preserves normal risePx and aligns driftVx away from corridor', () => {
    const top66Bounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 66,
      bottom: 820,
      orientation: 'vertical',
    };
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;

    const projPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261223,
      top66Bounds,
    );
    const projHit = projPool.spawn({
      x: 260,
      y: 160,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'corr-pi4-proj-target',
      entityX: 260,
      entityY: 160,
      entityRadius: 16,
    });
    expect(projHit.x).toBeCloseTo(260, 1);
    expect(projHit.y).toBeCloseTo(114, 1);

    projPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
    projPool.setBounds(TOP_134_BOUNDS);
    const projAfterBounds = projPool.getActiveView().find((it) => it.id === projHit.id);
    expect(projAfterBounds).toBeDefined();
    assertInsideBounds(projAfterBounds!, TOP_134_BOUNDS, 'pi=4 corridor flank projection');
    expect(overlapsCorridor(projAfterBounds!, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(overlapsEntityCore(projAfterBounds!, 260, 160, 16)).toBe(false);
    // Projected onto left corridor flank well clear of entityX=260, at belowY=200
    expect(projAfterBounds!.x).toBeLessThan(corrMinX - projAfterBounds!.boxWidth * 0.5);
    expect(projAfterBounds!.y).toBeCloseTo(200, 1);

    const projXAfterBounds = projAfterBounds!.x;
    const projYAfterBounds = projAfterBounds!.y;
    projPool.update(300);
    const projAfterUpdate = projPool.getActiveView().find((it) => it.id === projHit.id);
    expect(projAfterUpdate).toBeDefined();
    expect(overlapsCorridor(projAfterUpdate!, corrMinX, corrMaxX, corrMaxY)).toBe(false);
    expect(overlapsEntityCore(projAfterUpdate!, 260, 160, 16)).toBe(false);
    expect(
      projYAfterBounds - projAfterUpdate!.y,
      `pi=4 popup projected horizontally onto flank must retain normal risePx (not crushed to 2px): y0=${projYAfterBounds.toFixed(2)}, y1=${projAfterUpdate!.y.toFixed(2)}`,
    ).toBeGreaterThan(30);
    expect(
      projAfterUpdate!.x,
      `pi=4 popup projected onto left flank (${projXAfterBounds.toFixed(2)}) must drift LEFT away from corridor, got ${projAfterUpdate!.x.toFixed(2)}`,
    ).toBeLessThan(projXAfterBounds - 0.5);
  });

  it('[R32-B8a] isPlacedDirectlyBelowEntity rise-reach bound: wide crit placed at belowCorridorY (~509px below entity) retains full risePx', () => {
    const critPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261224,
      TOP_82_BOUNDS,
    );
    critPool.setCorridorExclusion(212, 328, 584);
    const wideCrit = critPool.spawn({
      x: 270,
      y: 115,
      damage: 9999,
      isCrit: true,
      armorMitigated: false,
      badgeSuffix: ' ×8',
      targetId: 'wide-crit-far-below',
      entityX: 270,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(wideCrit, TOP_82_BOUNDS, 'wide crit belowCorridorY');
    expect(overlapsCorridor(wideCrit, 212, 328, 584)).toBe(false);
    expect(overlapsEntityCore(wideCrit, 270, 115, 16)).toBe(false);
    expect(wideCrit.y).toBeGreaterThan(584 + wideCrit.boxHeight * 0.5);

    // Clear corridor so below-corridor floor doesn't clamp upward motion; risePx must still be ~44px (not 2px)
    critPool.clearCorridorExclusion();
    critPool.update(360);
    const critAfter = critPool.getActiveView().find((it) => it.id === wideCrit.id);
    expect(critAfter).toBeDefined();
    expect(
      wideCrit.y - critAfter!.y,
      `wide crit placed ~509px below entity must retain normal risePx (not crushed to 2px): y0=${wideCrit.y.toFixed(2)}, y1=${critAfter!.y.toFixed(2)}`,
    ).toBeGreaterThan(30);
  });

  it('[R32-B8b] isPlacedDirectlyBelowEntity rise-reach bound: normal popup placed far below top-edge entity via resolvePosition retains full risePx', () => {
    const normalPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261225,
      TOP_82_BOUNDS,
    );
    // Saturate top two rows (y=110 around entity, y=155 across full road) and flanks at y=200
    // so the nearest open pocket is directly below x=270 around y=200 (200 - 44 = 156 >= 115 + 20 + 11.52)
    const blockerPositions: readonly [number, number][] = [
      [90, 110],
      [150, 110],
      [210, 110],
      [330, 110],
      [390, 110],
      [450, 110],
      [90, 155],
      [150, 155],
      [210, 155],
      [270, 155],
      [330, 155],
      [390, 155],
      [450, 155],
      [90, 210],
      [150, 210],
      [210, 210],
      [340, 210],
      [400, 210],
      [454, 210],
    ];
    for (let i = 0; i < blockerPositions.length; i += 1) {
      const [bx, by] = blockerPositions[i]!;
      normalPool.spawn({
        x: bx,
        y: by + 46,
        damage: 17,
        isCrit: false,
        armorMitigated: false,
        targetId: `row-blocker-${i}`,
        entityX: bx,
        entityY: by + 46,
        entityRadius: 16,
      });
    }
    const farBelowNormal = normalPool.spawn({
      x: 270,
      y: 115,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'far-below-normal',
      entityX: 270,
      entityY: 115,
      entityRadius: 16,
    });
    assertInsideBounds(farBelowNormal, TOP_82_BOUNDS, 'far-below normal spawn');
    expect(overlapsEntityCore(farBelowNormal, 270, 115, 16)).toBe(false);
    expect(Math.abs(farBelowNormal.x - 270)).toBeLessThan(farBelowNormal.boxWidth * 0.5 + 16 * ENTITY_CORE_RATIO);
    expect(farBelowNormal.y - 44).toBeGreaterThanOrEqual(115 + farBelowNormal.boxHeight * 0.5 + 16 * ENTITY_CORE_RATIO);

    normalPool.update(300);
    const farBelowAfter = normalPool.getActiveView().find((it) => it.id === farBelowNormal.id);
    expect(farBelowAfter).toBeDefined();
    expect(
      farBelowNormal.y - farBelowAfter!.y,
      `far-below normal popup (y0=${farBelowNormal.y.toFixed(2)}) outside rise reach of entity (y=115) must retain full risePx, got y1=${farBelowAfter!.y.toFixed(2)}`,
    ).toBeGreaterThan(30);
  });
});
