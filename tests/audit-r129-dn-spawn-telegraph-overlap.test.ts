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

const CEILING_90_BOUNDS: RenderRoadBounds = {
  left: ROAD_LEFT,
  right: ROAD_RIGHT,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const HULL_RIM_PAD_PX = 2;
const CRIT_TOP_TAB_CLEARANCE_PX = 18;

function overlapsPaddedBox(
  item: DamageNumberItem,
  cx: number,
  cy: number,
  rawRadius: number,
): boolean {
  const r = rawRadius + HULL_RIM_PAD_PX;
  return (
    Math.abs(item.x - cx) < item.boxWidth * 0.5 + r - 1e-4 &&
    Math.abs(item.y - cy) < item.boxHeight * 0.5 + r - 1e-4
  );
}

function overlapsOverheadHpBar(
  item: DamageNumberItem,
  bx: number,
  by: number,
  rawRadius: number,
): boolean {
  const barHalfW = Math.max(18, rawRadius * 1.125) + 1.5;
  const barTop = by - rawRadius - 15 - 1.5;
  const barBot = by - rawRadius - 15 + 6 + 1.5;
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    item.x + halfW > bx - barHalfW + 1e-4 &&
    item.x - halfW < bx + barHalfW - 1e-4 &&
    item.y + halfH > barTop + 1e-4 &&
    item.y - halfH < barBot - 1e-4
  );
}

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

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  extraTopClearancePx = 0,
): void {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(item.x - halfW).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(item.x + halfW).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(item.y - halfH).toBeGreaterThanOrEqual(bounds.top + extraTopClearancePx - 1e-4);
  expect(item.y + halfH).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

describe('[R147-5(A) · R129] DamageNumberPool spawn telegraph avoidance & mid-lane overlap reduction', () => {
  it('1. avoids active null-id and sentinel "-1" telegraph rings at own enemy coordinate immediately at spawn (while preserving own-target exclusion & saturated fallback)', () => {
    // 1A: Ember Spitter at (270, 300, r=14) with active telegraph ring (270, 300, teleR=34, id=null)
    // Natural spawn anchor is y = 300 - 14 - 30 = 256, box bottom ~272 > telegraph top 300 - 36 = 264 -> overlaps!
    const telePool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261291);
    telePool.setBounds(ROAD_BOUNDS);
    telePool.setNonBossBodyAvoidance([270, 300, 14, 270, 300, 34], 2, ['spitter-17', null]);
    telePool.spawn({
      targetId: 'spitter-17',
      x: 270,
      y: 300,
      damage: 24,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 300,
      entityRadius: 14,
    });
    const teleItem = telePool.getActiveView()[0]!;
    expect(teleItem).toBeDefined();
    assertInsideBounds(teleItem, ROAD_BOUNDS);
    expect(
      overlapsPaddedBox(teleItem, 270, 300, 34),
      'spawn on charging spitter must avoid null-id telegraph ring immediately at age=0',
    ).toBe(false);

    // 1B: Untargeted hit (targetId undefined) with sentinel '-1' telegraph at exact entity coordinate
    const sentinelPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261292);
    sentinelPool.setBounds(ROAD_BOUNDS);
    sentinelPool.setNonBossBodyAvoidance([270, 300, 14, 270, 300, 34], 2, ['hexer-9', '-1']);
    sentinelPool.spawn({
      x: 270,
      y: 300,
      damage: 29,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 300,
      entityRadius: 14,
    });
    const sentinelItem = sentinelPool.getActiveView()[0]!;
    expect(sentinelItem).toBeDefined();
    assertInsideBounds(sentinelItem, ROAD_BOUNDS);
    expect(
      overlapsPaddedBox(sentinelItem, 270, 300, 34),
      'untargeted spawn must avoid sentinel "-1" telegraph ring immediately at age=0',
    ).toBe(false);

    // 1C: Rapid multi-hit cascade on the same charging spitter also keeps subsequent hits clear of telegraph
    telePool.spawn({
      targetId: 'spitter-17',
      x: 270,
      y: 300,
      damage: 26,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 300,
      entityRadius: 14,
    });
    const cascadeView = telePool.getActiveView();
    expect(countDamageNumberOverlaps(cascadeView)).toBe(0);
    for (const item of cascadeView) {
      expect(
        overlapsPaddedBox(item, 270, 300, 34),
        `cascade item ${item.damage} stays clear of active telegraph ring at spawn`,
      ).toBe(false);
    }

    // 1D: Own-target exclusion remains bit-identical when no telegraph covers own hull
    const basePool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261293);
    const ownOnlyPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261293);
    basePool.setBounds(ROAD_BOUNDS);
    ownOnlyPool.setBounds(ROAD_BOUNDS);
    ownOnlyPool.setNonBossBodyAvoidance([270, 296, 14], 1, ['spitter-17']);
    for (const p of [basePool, ownOnlyPool] as const) {
      p.spawn({
        targetId: 'spitter-17',
        x: 270,
        y: 300,
        damage: 24,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 300,
        entityRadius: 14,
      });
    }
    const baseItem = basePool.getActiveView()[0]!;
    const ownItem = ownOnlyPool.getActiveView()[0]!;
    expect(ownItem.x).toBe(baseItem.x);
    expect(ownItem.y).toBe(baseItem.y);

    // 1E: Graceful fallback when ALL local candidates are covered by giant overlapping telegraphs
    const satPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261294);
    satPool.setBounds(ROAD_BOUNDS);
    satPool.setNonBossBodyAvoidance(
      [140, 260, 140, 270, 260, 140, 400, 260, 140, 270, 420, 140],
      4,
      [null, null, null, null],
    );
    for (let i = 0; i < 6; i += 1) {
      satPool.spawn({
        targetId: `sat-${i}`,
        x: 220 + (i % 3) * 50,
        y: 260 + Math.floor(i / 3) * 60,
        damage: 20 + i,
        isCrit: false,
        armorMitigated: false,
        entityX: 220 + (i % 3) * 50,
        entityY: 260 + Math.floor(i / 3) * 60,
        entityRadius: 14,
      });
    }
    const satView = satPool.getActiveView();
    expect(satView.length).toBe(6);
    expect(countDamageNumberOverlaps(satView)).toBe(0);
    for (const item of satView) {
      expect(Number.isFinite(item.x) && Number.isFinite(item.y)).toBe(true);
      assertInsideBounds(item, ROAD_BOUNDS);
    }
  });

  it('2. steers popups off mid-lane neighbor overhead HP bars at spawn and in-flight without stepping into neighbor bodies', () => {
    // 2A: Target A at (270, 324, r=14) spawns naturally at y = 324 - 14 - 30 = 280 (box y ~ [264, 296]).
    // Neighbor B at (270, 318, r=14) has body y in [302, 334] (clear of 296!),
    // but B's yellow/black overhead HP bar sits at y in [287.5, 296.5], x in [250.5, 289.5]!
    const spawnPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261295);
    spawnPool.setBounds(ROAD_BOUNDS);
    spawnPool.setNonBossBodyAvoidance([270, 324, 14, 270, 318, 14], 2, ['target-a', 'neighbor-b']);
    spawnPool.spawn({
      targetId: 'target-a',
      x: 270,
      y: 324,
      damage: 21,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 324,
      entityRadius: 14,
    });
    const spawned21 = spawnPool.getActiveView()[0]!;
    expect(spawned21).toBeDefined();
    assertInsideBounds(spawned21, ROAD_BOUNDS);
    expect(
      overlapsOverheadHpBar(spawned21, 270, 318, 14),
      'normal 21 must not spawn directly on neighbor mid-lane overhead HP bar',
    ).toBe(false);
    expect(
      overlapsPaddedBox(spawned21, 270, 318, 14),
      'normal 21 must also remain clear of neighbor body',
    ).toBe(false);

    // 2B: In-flight popup clear of neighbor body but sitting on neighbor overhead HP bar glides off smoothly
    const flightPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261296,
    );
    flightPool.setBounds(ROAD_BOUNDS);
    flightPool.spawn({
      targetId: 'hover-a',
      x: 270,
      y: 280,
      damage: 21,
      isCrit: false,
      armorMitigated: false,
    });
    let prev = { ...flightPool.getActiveView()[0]! };
    const neighborX = prev.x;
    const neighborY = prev.y + prev.boxHeight * 0.5 + 22;
    const neighborR = 14;
    // Confirm popup is clear of neighbor body yet directly overlaps neighbor overhead HP bar
    expect(overlapsPaddedBox(prev, neighborX, neighborY, neighborR)).toBe(false);
    expect(overlapsOverheadHpBar(prev, neighborX, neighborY, neighborR)).toBe(true);

    flightPool.setNonBossBodyAvoidance([neighborX, neighborY, neighborR], 1, ['neighbor-bar']);
    let clearedBarFrame = -1;
    for (let f = 1; f <= 16; f += 1) {
      flightPool.update(16.67);
      const cur = flightPool.getActiveView()[0]!;
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `frame ${f} HP-bar escape step stays smooth`).toBeLessThanOrEqual(3.5);
      expect(
        overlapsPaddedBox(cur, neighborX, neighborY, neighborR),
        `frame ${f} must never step downward into neighbor body while clearing HP bar`,
      ).toBe(false);
      if (clearedBarFrame < 0 && !overlapsOverheadHpBar(cur, neighborX, neighborY, neighborR)) {
        clearedBarFrame = f;
      }
      prev = { ...cur };
    }
    expect(clearedBarFrame, 'active popup glides clear of neighbor overhead HP bar').toBeGreaterThan(0);
    expect(overlapsOverheadHpBar(prev, neighborX, neighborY, neighborR)).toBe(false);
  });

  it('3. escapes quickly from a marching neighbor clipping from above (dy > 0) and slashes mid-lane horde overlap rates', () => {
    // 3A: Hovering popup clipped shallowly from ABOVE (dy > 0) by a downward-marching neighbor
    const abovePool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261297,
    );
    abovePool.setBounds(ROAD_BOUNDS);
    abovePool.spawn({
      targetId: 'hover-mid',
      x: 270,
      y: 300,
      damage: 25,
      isCrit: false,
      armorMitigated: false,
    });
    let prev = { ...abovePool.getActiveView()[0]! };
    const nx = prev.x + 2;
    let ny = prev.y - (prev.boxHeight * 0.5 + 14 + HULL_RIM_PAD_PX - 6);
    const nr = 14;
    abovePool.setNonBossBodyAvoidance([nx, ny, nr], 1, ['marcher-above']);
    expect(overlapsPaddedBox(prev, nx, ny, nr)).toBe(true);

    let clearedFrame = -1;
    for (let f = 1; f <= 10; f += 1) {
      ny += 1.2;
      abovePool.setNonBossBodyAvoidance([nx, ny, nr], 1, ['marcher-above']);
      abovePool.update(16.67);
      const cur = abovePool.getActiveView()[0]!;
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `frame ${f} smooth step`).toBeLessThanOrEqual(3.5);
      if (clearedFrame < 0 && !overlapsPaddedBox(cur, nx, ny, nr)) {
        clearedFrame = f;
      }
      prev = { ...cur };
    }
    expect(
      clearedFrame,
      'downward-marching enemy clipping top edge clears in <= 5 frames instead of crawling horizontally 12+ frames',
    ).toBeGreaterThan(0);
    expect(clearedFrame).toBeLessThanOrEqual(5);
  });

  it('3b. slashes mid-lane marching-formation body, persistent (>100ms), HP-bar, and telegraph overlap rates under 60Hz & 30Hz ticks', () => {
    // Mid-lane marching formation simulation (18 enemies advancing downward + 3 charging spitters)
    const runFormation = (dtMs: number, frames: number) => {
      const simPool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261298);
      simPool.setBounds(ROAD_BOUNDS);
      interface MockEnemy {
        readonly id: string;
        x: number;
        y: number;
        readonly r: number;
        readonly speedY: number;
        readonly hasTelegraph: boolean;
        readonly teleR: number;
      }
      const enemies: MockEnemy[] = [];
      for (let i = 0; i < 18; i += 1) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const isSpitter = i === 5 || i === 10 || i === 14;
        enemies.push({
          id: `e-${i}`,
          x: 130 + col * 86 + (row % 2 === 0 ? 0 : 26),
          y: 155 + row * 64 + (col % 2) * 14,
          r: isSpitter ? 15 : 14,
          speedY: isSpitter ? 0.7 : 1.25 + (i % 3) * 0.22,
          hasTelegraph: isSpitter,
          teleR: 30,
        });
      }

      const bodiesBuf = new Float64Array(36 * 3);
      const idsBuf: (string | null)[] = new Array<string | null>(36).fill(null);
      const syncAvoid = (): void => {
        let c = 0;
        for (let i = 0; i < enemies.length; i += 1) {
          const e = enemies[i]!;
          bodiesBuf[c * 3] = e.x;
          bodiesBuf[c * 3 + 1] = e.y;
          bodiesBuf[c * 3 + 2] = e.r;
          idsBuf[c] = e.id;
          c += 1;
        }
        for (let i = 0; i < enemies.length; i += 1) {
          const e = enemies[i]!;
          if (!e.hasTelegraph) continue;
          bodiesBuf[c * 3] = e.x;
          bodiesBuf[c * 3 + 1] = e.y;
          bodiesBuf[c * 3 + 2] = e.teleR;
          idsBuf[c] = null;
          c += 1;
        }
        simPool.setNonBossBodyAvoidance(bodiesBuf, c, idsBuf);
      };

      const stepScale = dtMs / 16.67;
      let totalSamples = 0;
      let bodyOverlapSamples = 0;
      let age100Samples = 0;
      let age100BodyOverlapSamples = 0;
      let telegraphOverlapSamples = 0;
      let hpBarOverlapSamples = 0;

      for (let frame = 0; frame < frames; frame += 1) {
        for (let i = 0; i < enemies.length; i += 1) {
          enemies[i]!.y += enemies[i]!.speedY * stepScale;
        }
        syncAvoid();
        simPool.update(dtMs);

        if (frame % 2 === 0 && frame < frames - 20) {
          const target = enemies[(frame / 2) % enemies.length]!;
          simPool.spawn({
            targetId: target.id,
            x: target.x,
            y: target.y,
            damage: 21 + ((frame / 2) % 9),
            isCrit: false,
            armorMitigated: false,
            entityX: target.x,
            entityY: target.y,
            entityRadius: target.r,
          });
        }

        const view = simPool.getActiveView();
        expect(countDamageNumberOverlaps(view), `sim dt=${dtMs} frame ${frame} keeps 0 popup overlaps`).toBe(0);
        for (const item of view) {
          assertInsideBounds(item, ROAD_BOUNDS);
          totalSamples += 1;
          let hitBody = false;
          let hitBar = false;
          let hitTele = false;
          for (let i = 0; i < enemies.length; i += 1) {
            const e = enemies[i]!;
            if (e.hasTelegraph && overlapsPaddedBox(item, e.x, e.y, e.teleR)) {
              hitTele = true;
            }
            if (item.targetId === e.id) continue;
            if (overlapsPaddedBox(item, e.x, e.y, e.r)) {
              hitBody = true;
            }
            if (e.y - e.r >= 105 && overlapsOverheadHpBar(item, e.x, e.y, e.r)) {
              hitBar = true;
            }
          }
          if (hitBody) bodyOverlapSamples += 1;
          if (hitBar) hpBarOverlapSamples += 1;
          if (hitTele) telegraphOverlapSamples += 1;
          if (item.ageMs > 100) {
            age100Samples += 1;
            if (hitBody) age100BodyOverlapSamples += 1;
          }
        }
      }

      expect(totalSamples).toBeGreaterThan(200);
      expect(age100Samples).toBeGreaterThan(100);
      return {
        bodyOverlapRate: bodyOverlapSamples / totalSamples,
        age100OverlapRate: age100BodyOverlapSamples / age100Samples,
        hpBarOverlapRate: hpBarOverlapSamples / totalSamples,
        teleOverlapRate: telegraphOverlapSamples / totalSamples,
      };
    };

    const fast60 = runFormation(16.67, 110);
    const vsync30 = runFormation(33.33, 60);
    const summary = `60Hz(body=${(fast60.bodyOverlapRate * 100).toFixed(1)}%, a100=${(fast60.age100OverlapRate * 100).toFixed(1)}%, bar=${(fast60.hpBarOverlapRate * 100).toFixed(1)}%, tele=${(fast60.teleOverlapRate * 100).toFixed(1)}%) | 30Hz(body=${(vsync30.bodyOverlapRate * 100).toFixed(1)}%, a100=${(vsync30.age100OverlapRate * 100).toFixed(1)}%, bar=${(vsync30.hpBarOverlapRate * 100).toFixed(1)}%, tele=${(vsync30.teleOverlapRate * 100).toFixed(1)}%)`;
    // Baseline (pre-fix) measured 19.4% 60Hz neighbor body overlap; post-fix stays <= 10%
    expect(fast60.bodyOverlapRate, `60Hz body ${summary}`).toBeLessThan(0.1);
    expect(fast60.age100OverlapRate, `60Hz a100 ${summary}`).toBeLessThan(0.08);
    expect(fast60.hpBarOverlapRate, `60Hz bar ${summary}`).toBeLessThan(0.26);
    expect(fast60.teleOverlapRate, `60Hz tele ${summary}`).toBeLessThan(0.08);

    expect(vsync30.bodyOverlapRate, `30Hz body ${summary}`).toBeLessThan(0.1);
    expect(vsync30.age100OverlapRate, `30Hz a100 ${summary}`).toBeLessThan(0.08);
    expect(vsync30.hpBarOverlapRate, `30Hz bar ${summary}`).toBeLessThan(0.24);
    expect(vsync30.teleOverlapRate, `30Hz tele ${summary}`).toBeLessThan(0.03);
  });

  it('4. escapes a top-ceiling pocket for isCrit: true while strictly preserving CRIT_TOP_TAB_CLEARANCE_PX = 18', () => {
    const pool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, crit: { risePx: 26, lifetimeMs: 950 } },
      20261299,
    );
    pool.setBounds({
      left: ROAD_LEFT,
      right: ROAD_RIGHT,
      top: 20,
      bottom: 820,
      orientation: 'vertical',
    });

    // Spawn crit popup near top so locking CEILING_90_BOUNDS pins it squarely on crit ceiling minY
    pool.spawn({
      targetId: 'crit-ceiling',
      x: 240,
      y: 120,
      damage: 88,
      isCrit: true,
      armorMitigated: false,
    });
    const probe = { ...pool.getActiveView()[0]! };
    const halfW = probe.boxWidth * 0.5;
    const halfH = probe.boxHeight * 0.5;
    const expectedCritMinY = CEILING_90_BOUNDS.top + halfH + 4 + CRIT_TOP_TAB_CLEARANCE_PX;

    pool.setBounds(CEILING_90_BOUNDS);
    pool.update(16.67);
    const pinned = { ...pool.getActiveView()[0]! };
    expect(pinned.y).toBeCloseTo(expectedCritMinY, 2);
    expect(pinned.y - halfH).toBeGreaterThanOrEqual(
      CEILING_90_BOUNDS.top + CRIT_TOP_TAB_CLEARANCE_PX - 1e-4,
    );

    // Pin -X with a left sibling and +Y with a bottom sibling
    const normReqX = Math.max(36, halfW + 24 + 6);
    const normReqY = Math.max(26, halfH + 18 + 4);
    pool.spawn({
      targetId: 'crit-sib-left',
      x: pinned.x - normReqX - 4,
      y: pinned.y,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });
    pool.spawn({
      targetId: 'crit-sib-bottom',
      x: pinned.x,
      y: pinned.y + normReqY + 4,
      damage: 15,
      isCrit: false,
      armorMitigated: false,
    });
    const startView = pool.getActiveView();
    expect(countDamageNumberOverlaps(startView)).toBe(0);
    const critStart = { ...startView.find((it) => it.tier === 'crit')! };

    // Overlapping draggers below-left & left push crit rightward along the crit ceiling
    const dBelow: [number, number, number] = [critStart.x - 8, critStart.y + halfH + 8, 14];
    const dLeft: [number, number, number] = [critStart.x - halfW - 10, critStart.y, 14];
    pool.setNonBossBodyAvoidance([dBelow[0], dBelow[1], dBelow[2], dLeft[0], dLeft[1], dLeft[2]], 2, [
      'crit-dragger-below',
      'crit-dragger-left',
    ]);
    let prev = critStart;
    let prevArea = softBodyOverlapArea(prev, [dBelow, dLeft]);
    expect(prevArea).toBeGreaterThan(100);

    for (let f = 1; f <= 20; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `crit ceiling frame ${f} zero overlaps`).toBe(0);
      const cur = view.find((it) => it.tier === 'crit')!;
      expect(cur).toBeDefined();
      assertInsideBounds(cur, CEILING_90_BOUNDS, CRIT_TOP_TAB_CLEARANCE_PX);
      expect(
        cur.y - cur.boxHeight * 0.5,
        `frame ${f} crit top tab clearance >= ${CRIT_TOP_TAB_CLEARANCE_PX}px`,
      ).toBeGreaterThanOrEqual(CEILING_90_BOUNDS.top + CRIT_TOP_TAB_CLEARANCE_PX - 1e-4);
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `frame ${f} crit ceiling step stays smooth`).toBeLessThanOrEqual(3.5);
      const curArea = softBodyOverlapArea(cur, [dBelow, dLeft]);
      expect(curArea, `frame ${f} crit body overlap area non-increasing`).toBeLessThanOrEqual(
        prevArea + 1e-4,
      );
      prev = { ...cur };
      prevArea = curArea;
    }

    expect(prev.x - critStart.x, 'crit escaped rightward along ceiling').toBeGreaterThan(36);
    expect(prevArea, 'crit cleared both ceiling draggers').toBe(0);
  });

  it('5. escapes negative-side (-X and -diag) pockets smoothly with explicit per-frame stepPx <= 3.5', () => {
    // 5A: Pure -X escape when flipped bar blocks -Y, right sibling blocks +X, bottom sibling blocks +Y
    const negXPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261300,
    );
    negXPool.setBounds(CEILING_90_BOUNDS);
    negXPool.spawn({
      targetId: 'neg-x-target',
      x: 300,
      y: 130,
      damage: 38,
      isCrit: false,
      armorMitigated: false,
    });
    const pInit = { ...negXPool.getActiveView()[0]! };
    const reqX = Math.max(36, pInit.boxWidth + 6);
    const reqY = Math.max(26, pInit.boxHeight + 4);
    const halfW = pInit.boxWidth * 0.5;
    const halfH = pInit.boxHeight * 0.5;

    negXPool.spawn({
      targetId: 'sib-right',
      x: pInit.x + reqX + 0.5,
      y: pInit.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    negXPool.spawn({
      targetId: 'sib-bottom-neg',
      x: pInit.x,
      y: pInit.y + reqY + 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    negXPool.setNonBossFlippedBarExclusions(
      [pInit.x - 40, pInit.x + 40, pInit.y - halfH - 20, pInit.y - halfH - 0.4],
      1,
    );
    const pBefore = { ...negXPool.getActiveView().find((it) => it.damage === 38)! };
    const bRightBelow: [number, number, number] = [pBefore.x + 6, pBefore.y + halfH + 10, 14];
    const bRight: [number, number, number] = [pBefore.x + halfW + 10, pBefore.y, 14];
    negXPool.setNonBossBodyAvoidance(
      [bRightBelow[0], bRightBelow[1], bRightBelow[2], bRight[0], bRight[1], bRight[2]],
      2,
      ['dragger-rb', 'dragger-r'],
    );
    let prev = pBefore;
    let prevArea = softBodyOverlapArea(prev, [bRightBelow, bRight]);
    expect(prevArea).toBeGreaterThan(100);

    for (let f = 1; f <= 16; f += 1) {
      negXPool.update(16.67);
      const view = negXPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `-X frame ${f} zero overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 38)!;
      assertInsideBounds(cur, CEILING_90_BOUNDS);
      const stepPx = Math.hypot(cur.x - prev.x, cur.y - prev.y);
      expect(stepPx, `-X frame ${f} stepPx <= 3.5`).toBeLessThanOrEqual(3.5);
      const curArea = softBodyOverlapArea(cur, [bRightBelow, bRight]);
      expect(curArea).toBeLessThanOrEqual(prevArea + 1e-4);
      prev = { ...cur };
      prevArea = curArea;
    }
    expect(prev.x - pBefore.x, 'popup escaped cleanly leftward (-X)').toBeLessThan(-30);
    expect(prevArea, 'popup cleared right-side draggers').toBe(0);

    // 5B: Negative-diagonal (-diag, +diag) escape when all 4 cardinal moves are blocked
    const negDiagDownPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261301,
    );
    negDiagDownPool.setBounds(CEILING_90_BOUNDS);
    negDiagDownPool.spawn({
      targetId: 'neg-diag-down',
      x: 280,
      y: 260,
      damage: 46,
      isCrit: false,
      armorMitigated: false,
    });
    const d0 = { ...negDiagDownPool.getActiveView()[0]! };
    const dReqX = Math.max(36, d0.boxWidth + 6);
    const dReqY = Math.max(26, d0.boxHeight + 4);
    negDiagDownPool.spawn({
      targetId: 'nd-right',
      x: d0.x + dReqX + 0.5,
      y: d0.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagDownPool.spawn({
      targetId: 'nd-up',
      x: d0.x,
      y: d0.y - dReqY - 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagDownPool.spawn({
      targetId: 'nd-left-corner',
      x: d0.x - dReqX - 0.5,
      y: d0.y - dReqY + 1.2,
      damage: 13,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagDownPool.spawn({
      targetId: 'nd-down-corner',
      x: d0.x + dReqX - 1.2,
      y: d0.y + dReqY + 0.5,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });
    const dStart = { ...negDiagDownPool.getActiveView().find((it) => it.damage === 46)! };
    const threatTopRight: [number, number, number] = [dStart.x + 14, dStart.y - 12, 14];
    negDiagDownPool.setNonBossBodyAvoidance(
      [threatTopRight[0], threatTopRight[1], threatTopRight[2]],
      1,
      ['neg-corner-threat-down'],
    );
    let dPrev = dStart;
    for (let f = 1; f <= 16; f += 1) {
      negDiagDownPool.update(16.67);
      const view = negDiagDownPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `(-diag,+diag) frame ${f} zero overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 46)!;
      const stepPx = Math.hypot(cur.x - dPrev.x, cur.y - dPrev.y);
      expect(stepPx, `(-diag,+diag) frame ${f} stepPx <= 3.5`).toBeLessThanOrEqual(3.5);
      dPrev = { ...cur };
    }
    expect(dPrev.x - dStart.x, 'escaped diagonally in -X').toBeLessThan(-10);
    expect(dPrev.y - dStart.y, 'broke out diagonally in +Y').toBeGreaterThan(1.5);
    expect(overlapsPaddedBox(dPrev, threatTopRight[0], threatTopRight[1], threatTopRight[2])).toBe(
      false,
    );

    // 5C: Negative-diagonal (-diag, -diag) escape when all 4 cardinal moves are blocked
    const negDiagUpPool = new DamageNumberPool(
      { jitterX: 0, jitterY: 0, normal: { risePx: 0, lifetimeMs: 900 } },
      20261302,
    );
    negDiagUpPool.setBounds(CEILING_90_BOUNDS);
    negDiagUpPool.spawn({
      targetId: 'neg-diag-up',
      x: 280,
      y: 260,
      damage: 47,
      isCrit: false,
      armorMitigated: false,
    });
    const u0 = { ...negDiagUpPool.getActiveView()[0]! };
    const uReqX = Math.max(36, u0.boxWidth + 6);
    const uReqY = Math.max(26, u0.boxHeight + 4);
    negDiagUpPool.spawn({
      targetId: 'nu-right',
      x: u0.x + uReqX + 0.5,
      y: u0.y,
      damage: 11,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagUpPool.spawn({
      targetId: 'nu-down',
      x: u0.x,
      y: u0.y + uReqY + 0.5,
      damage: 12,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagUpPool.spawn({
      targetId: 'nu-left-corner',
      x: u0.x - uReqX - 0.5,
      y: u0.y + uReqY - 1.2,
      damage: 13,
      isCrit: false,
      armorMitigated: false,
    });
    negDiagUpPool.spawn({
      targetId: 'nu-up-corner',
      x: u0.x + uReqX - 1.2,
      y: u0.y - uReqY - 0.5,
      damage: 14,
      isCrit: false,
      armorMitigated: false,
    });
    const uStart = { ...negDiagUpPool.getActiveView().find((it) => it.damage === 47)! };
    const threatBotRight: [number, number, number] = [uStart.x + 14, uStart.y + 12, 14];
    negDiagUpPool.setNonBossBodyAvoidance(
      [threatBotRight[0], threatBotRight[1], threatBotRight[2]],
      1,
      ['neg-corner-threat-up'],
    );
    let uPrev = uStart;
    for (let f = 1; f <= 16; f += 1) {
      negDiagUpPool.update(16.67);
      const view = negDiagUpPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `(-diag,-diag) frame ${f} zero overlaps`).toBe(0);
      const cur = view.find((it) => it.damage === 47)!;
      const stepPx = Math.hypot(cur.x - uPrev.x, cur.y - uPrev.y);
      expect(stepPx, `(-diag,-diag) frame ${f} stepPx <= 3.5`).toBeLessThanOrEqual(3.5);
      uPrev = { ...cur };
    }
    expect(uPrev.x - uStart.x, 'broke out diagonally in -X').toBeLessThan(-1.5);
    expect(uStart.y - uPrev.y, 'escaped diagonally/upward in -Y').toBeGreaterThan(10);
    expect(overlapsPaddedBox(uPrev, threatBotRight[0], threatBotRight[1], threatBotRight[2])).toBe(
      false,
    );
  });

  it('6. [R2] tryPickEntityDodgePocket blockedByFlippedBar checks soft-avoid and picks soft-clear flank or globally cleaner fallback', () => {
    // Case A: Top-zone enemy at (220, 102, r=14) with flipped HP bar below feet [196..244] x [118..126].
    // Both shoulder pockets graze neighbors (so belowFeet is evaluated and hits the flipped bar -> blockedByFlippedBar=true).
    // Putting a heavy null-id telegraph on the preferred belowBarY flank while keeping the opposite flank clear
    // must steer the popup onto the soft-clear opposite flank instead of returning the telegraph-covered pocket blindly.
    const probePool = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261306);
    probePool.setBounds(CEILING_90_BOUNDS);
    probePool.setNonBossFlippedBarExclusions([196, 244, 118, 126], 1);
    probePool.setNonBossBodyAvoidance(
      [
        220, 102, 14,
        268, 98, 18,
        172, 98, 18,
      ],
      3,
      ['top-own', 'sh-right', 'sh-left'],
    );
    probePool.spawn({
      targetId: 'top-own',
      x: 220,
      y: 102,
      damage: 31,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 102,
      entityRadius: 14,
    });
    const probeItem = probePool.getActiveView()[0]!;
    // Now drop an active null-id telegraph dead-center on whichever belowBarY pocket was chosen first.
    const telePref: [number, number, number] = [probeItem.x, probeItem.y, 24];

    const poolA = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261306);
    poolA.setBounds(CEILING_90_BOUNDS);
    poolA.setNonBossFlippedBarExclusions([196, 244, 118, 126], 1);
    poolA.setNonBossBodyAvoidance(
      [
        220, 102, 14,
        268, 98, 18,
        172, 98, 18,
        telePref[0], telePref[1], telePref[2],
      ],
      4,
      ['top-own', 'sh-right', 'sh-left', null],
    );
    poolA.spawn({
      targetId: 'top-own',
      x: 220,
      y: 102,
      damage: 31,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 102,
      entityRadius: 14,
    });
    const itemA = poolA.getActiveView()[0]!;
    expect(overlapsPaddedBox(itemA, telePref[0], telePref[1], telePref[2])).toBe(false);
    expect(countDamageNumberOverlaps(poolA.getActiveView())).toBe(0);

    // Case B: Both belowBarY flanks sit dead-center on huge telegraphs (r=28), while shoulder pockets only
    // have a mild outer graze — globally cleaner shoulder fallback must beat dead-center belowBarY telegraphs.
    const mirrorX = 220 - (probeItem.x - 220);
    const teleBelowA: [number, number, number] = [probeItem.x, probeItem.y, 28];
    const teleBelowB: [number, number, number] = [mirrorX, probeItem.y, 28];

    const poolB = new DamageNumberPool({ jitterX: 0, jitterY: 0 }, 20261307);
    poolB.setBounds(CEILING_90_BOUNDS);
    poolB.setNonBossFlippedBarExclusions([196, 244, 118, 126], 1);
    poolB.setNonBossBodyAvoidance(
      [
        220, 102, 14,
        286, 98, 10,
        154, 98, 10,
        teleBelowA[0], teleBelowA[1], teleBelowA[2],
        teleBelowB[0], teleBelowB[1], teleBelowB[2],
      ],
      5,
      ['top-own-b', 'graze-r', 'graze-l', null, null],
    );
    poolB.spawn({
      targetId: 'top-own-b',
      x: 220,
      y: 102,
      damage: 33,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 102,
      entityRadius: 14,
    });
    const itemB = poolB.getActiveView()[0]!;
    expect(overlapsPaddedBox(itemB, teleBelowA[0], teleBelowA[1], teleBelowA[2])).toBe(false);
    expect(overlapsPaddedBox(itemB, teleBelowB[0], teleBelowB[1], teleBelowB[2])).toBe(false);
  });
});
