import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
  countDamageNumberOverlaps,
  type DamageNumberItem,
  type DamageNumberSpawnParams,
  type RenderRoadBounds,
} from '../src/render/index.ts';

const TOP_66_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
  orientation: 'vertical',
};

const TOP_114_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 114,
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

const BOSS_WARN_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 294,
  bottom: 782,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const ENTITY_CORE_RATIO = 0.72;
const BOSS_CROWN_CLAMP_PAD_PX = 0.5;

function grazesBossForehead(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  return (
    Math.abs(item.x - entityX) < halfW + entityRadius * BOSS_CROWN_WIDTH_RATIO - 1e-4 &&
    item.y + halfH > entityY - entityRadius + 1e-4 &&
    item.y - halfH < entityY + entityRadius * ENTITY_CORE_RATIO - 1e-4
  );
}

/** Exact IEEE-754 mirror of DamageNumberPool.overlapsEntityBody (zero epsilon forgiveness). */
function strictlyOverlapsBossBody(
  item: DamageNumberItem,
  entityX: number,
  entityY: number,
  entityRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const coreR = entityRadius * ENTITY_CORE_RATIO;
  return (
    Math.abs(item.x - entityX) < halfW + entityRadius * BOSS_CROWN_WIDTH_RATIO &&
    item.y + halfH > entityY - entityRadius &&
    item.y - halfH < entityY + coreR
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

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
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

interface BossPopupSample {
  readonly label: string;
  readonly damage: number;
  readonly badgeSuffix?: string;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
}

const SMALL_MID_SAMPLES: readonly BossPopupSample[] = [
  { label: 'normal-40', damage: 40, isCrit: false, armorMitigated: false },
  { label: 'armored-40', damage: 40, isCrit: false, armorMitigated: true },
  { label: 'normal-31x2', damage: 31, badgeSuffix: '×2', isCrit: false, armorMitigated: false },
  { label: 'armored-31x2', damage: 31, badgeSuffix: '×2', isCrit: false, armorMitigated: true },
  { label: 'normal-109x3', damage: 109, badgeSuffix: '×3', isCrit: false, armorMitigated: false },
  { label: 'armored-109x3', damage: 109, badgeSuffix: '×3', isCrit: false, armorMitigated: true },
  { label: 'crit-109x3', damage: 109, badgeSuffix: '×3', isCrit: true, armorMitigated: false },
];

describe('R37-A Boss Forehead Small/Mid Popup Dodge Audit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R37-A1 · Path A] top-edge & mid-road Boss (T5/T10/T15/T20, r=36..44) single spawns across 30 seeds achieve 0% forehead grazes while mid-road overhead room stays cleanly above crown', () => {
    const bossProfiles = [
      { name: 'T5-Ironspine', ex: 270, ey: 190, r: 36 },
      { name: 'T10-Veilcaster', ex: 270, ey: 205, r: 40 },
      { name: 'T15-Breachwall', ex: 270, ey: 215, r: 42 },
      { name: 'T20-Ashencrown', ex: 270, ey: 210, r: 44 },
      { name: 'T10-RightLane', ex: 345, ey: 198, r: 40 },
      { name: 'T20-LeftLane', ex: 195, ey: 202, r: 44 },
    ] as const;

    let totalChecked = 0;
    let totalGrazes = 0;
    let firstFailureDetail = '';

    for (const bounds of [TOP_114_BOUNDS, TOP_134_BOUNDS]) {
      for (const boss of bossProfiles) {
        for (const sample of SMALL_MID_SAMPLES) {
          for (let seed = 0; seed < 30; seed += 1) {
            const pool = new DamageNumberPool(
              { handoffEnabled: false },
              20263700 + seed * 31 + boss.r * 7,
              bounds,
            );
            const item = pool.spawn({
              x: boss.ex,
              y: boss.ey,
              damage: sample.damage,
              isCrit: sample.isCrit,
              armorMitigated: sample.armorMitigated,
              badgeSuffix: sample.badgeSuffix,
              targetId: seed % 2 === 0 ? boss.name : undefined,
              entityX: boss.ex,
              entityY: boss.ey,
              entityRadius: boss.r,
            });
            assertInsideBounds(
              item,
              bounds,
              `R37-A1 ${boss.name} top=${bounds.top} ${sample.label} seed=${seed}`,
            );
            totalChecked += 1;
            if (grazesBossForehead(item, boss.ex, boss.ey, boss.r)) {
              totalGrazes += 1;
              if (!firstFailureDetail) {
                firstFailureDetail = `${boss.name} top=${bounds.top} ${sample.label} seed=${seed}: pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(1)}x${item.boxHeight.toFixed(1)} crownY=${boss.ey - boss.r}`;
              }
            }
          }
        }
      }
    }

    expect(
      totalGrazes,
      `R37-A1 top-edge single spawns grazed Boss forehead ${totalGrazes}/${totalChecked} times (${((totalGrazes / totalChecked) * 100).toFixed(2)}%). First: ${firstFailureDetail}`,
    ).toBe(0);

    // Mid-road Boss (270, 310, r=42) under TOP_66_BOUNDS: overhead room exists cleanly above crown,
    // so normal, armored, AND crit popups stay cleanly overhead (no needless shoulder jump) with 0 crown grazes!
    let midRoadGrazes = 0;
    let midRoadSideJumps = 0;
    let midRoadDetail = '';
    for (const sample of SMALL_MID_SAMPLES) {
      for (let seed = 0; seed < 30; seed += 1) {
        const pool = new DamageNumberPool(
          { handoffEnabled: false },
          20263799 + seed * 17,
          TOP_66_BOUNDS,
        );
        const item = pool.spawn({
          x: 270,
          y: 310,
          damage: sample.damage,
          isCrit: sample.isCrit,
          armorMitigated: sample.armorMitigated,
          badgeSuffix: sample.badgeSuffix,
          targetId: seed % 2 === 0 ? 'mid-boss' : undefined,
          entityX: 270,
          entityY: 310,
          entityRadius: 42,
        });
        assertInsideBounds(item, TOP_66_BOUNDS, `R37-A1 mid-road ${sample.label} seed=${seed}`);
        if (grazesBossForehead(item, 270, 310, 42)) {
          midRoadGrazes += 1;
          if (!midRoadDetail) {
            midRoadDetail = `mid-road ${sample.label} seed=${seed}: pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) halfH=${(item.boxHeight * 0.5).toFixed(1)} crownY=268`;
          }
        }
        if (Math.abs(item.x - 270) > 25 || item.y >= 310 - 42) {
          midRoadSideJumps += 1;
          if (!midRoadDetail) {
            midRoadDetail = `mid-road side-jump ${sample.label} seed=${seed}: pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)})`;
          }
        }
      }
    }
    expect(
      midRoadGrazes,
      `R37-A1 mid-road Boss had ${midRoadGrazes} forehead grazes. First: ${midRoadDetail}`,
    ).toBe(0);
    expect(
      midRoadSideJumps,
      `R37-A1 mid-road Boss needlessly jumped sideways ${midRoadSideJumps} times when overhead room existed. First: ${midRoadDetail}`,
    ).toBe(0);
  });

  it('[R37-A2 · Path B] rapid multi-hit bursts (16 sequential shots x 30 seeds, normal/armored/aggregated 40, 31×2, 109×3) on top-edge & mid-road Boss produce 0% forehead grazes and 0 overlaps', () => {
    const scenarios = [
      { name: 'T5-top114', ex: 270, ey: 195, r: 38, bounds: TOP_114_BOUNDS },
      { name: 'T10-top134', ex: 270, ey: 205, r: 40, bounds: TOP_134_BOUNDS },
      { name: 'T15-top114', ex: 270, ey: 215, r: 42, bounds: TOP_114_BOUNDS },
      { name: 'T20-top134', ex: 270, ey: 210, r: 44, bounds: TOP_134_BOUNDS },
      { name: 'T20-midroad', ex: 270, ey: 295, r: 42, bounds: TOP_114_BOUNDS },
    ] as const;

    let totalObserved = 0;
    let totalGrazes = 0;
    let firstFailure = '';

    for (const sc of scenarios) {
      for (const handoffEnabled of [false, true]) {
        for (let seed = 0; seed < 30; seed += 1) {
          const pool = new DamageNumberPool(
            { handoffEnabled },
            20263800 + seed * 53 + sc.r + (handoffEnabled ? 997 : 0),
            sc.bounds,
          );
          const agg = new DenseDamageAggregator();

          for (let shot = 0; shot < 16; shot += 1) {
            const sample = SMALL_MID_SAMPLES[shot % SMALL_MID_SAMPLES.length]!;
            const revealDelayMs = handoffEnabled ? (sample.isCrit ? 32 : 18) : 0;
            if (shot % 4 === 2) {
              // Simulate aggregated 3-hit Boss burst (109×3 / 31×2) via DenseDamageAggregator
              const count = sample.badgeSuffix === '×3' ? 3 : 2;
              const hits: DamageNumberSpawnParams[] = [];
              for (let h = 0; h < count; h += 1) {
                hits.push({
                  x: sc.ex + (h - 1) * 4,
                  y: sc.ey - sc.r * 0.25 + h * 2,
                  damage: Math.max(10, Math.round(sample.damage / count)),
                  isCrit: sample.isCrit,
                  armorMitigated: sample.armorMitigated,
                  targetId: `boss-${sc.name}`,
                  entityX: sc.ex,
                  entityY: sc.ey,
                  entityRadius: sc.r,
                  revealDelayMs,
                });
              }
              const batch = agg.aggregateBatch(hits, pool.getActiveCount());
              pool.spawnBatch(batch, handoffEnabled);
            } else {
              pool.spawn({
                x: sc.ex,
                y: sc.ey,
                damage: sample.damage,
                isCrit: sample.isCrit,
                armorMitigated: sample.armorMitigated,
                badgeSuffix: sample.badgeSuffix,
                targetId: shot % 5 === 0 ? undefined : `boss-${sc.name}`,
                entityX: sc.ex,
                entityY: sc.ey,
                entityRadius: sc.r,
                revealDelayMs,
              });
            }

            // Advance 2 frames (33.34ms) between bursts to trigger pending reveal + rise + collision separation
            pool.update(16.67);
            pool.update(16.67);
            const view = pool.getActiveView();
            expect(
              countDamageNumberOverlaps(view),
              `R37-A2 ${sc.name} handoff=${handoffEnabled} seed=${seed} shot=${shot} overlaps`,
            ).toBe(0);

            for (const item of view) {
              assertInsideBounds(
                item,
                sc.bounds,
                `R37-A2 ${sc.name} handoff=${handoffEnabled} seed=${seed} shot=${shot}`,
              );
              totalObserved += 1;
              if (grazesBossForehead(item, sc.ex, sc.ey, sc.r)) {
                totalGrazes += 1;
                if (!firstFailure) {
                  firstFailure = `${sc.name} handoff=${handoffEnabled} seed=${seed} shot=${shot} text="${item.text}" tier=${item.tier} pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(1)}x${item.boxHeight.toFixed(1)} boss=(${sc.ex},${sc.ey},r=${sc.r})`;
                }
              }
            }
          }
        }
      }
    }

    expect(
      totalGrazes,
      `R37-A2 rapid multi-hit Boss bursts grazed forehead ${totalGrazes}/${totalObserved} times (${((totalGrazes / Math.max(1, totalObserved)) * 100).toFixed(2)}%). First: ${firstFailure}`,
    ).toBe(0);
  });

  it('[R37-A3 · Path C] setBounds(66 -> 114 -> 134) mid-flight transition on Boss (ey=210..360, r=38..42) clears forehead across horizontal offsets & bursts with <= 4px Y continuity', () => {
    // 1. Offset Boss crown graze under top=66 -> 114 -> 134:
    //    Popup starts overhead at horizontal offset dx inside [halfW + 0.72*r, halfW + 0.90*r),
    //    where legacy grazesBossCrown (0.72*r) missed it!
    const offsetPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263850,
      TOP_66_BOUNDS,
    );
    // Hit 1 at center overhead (270, 143) on Boss (270, 215, r=42)
    const p1 = offsetPool.spawn({
      x: 270,
      y: 215,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-r37-c',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    // Hit 2 climbs diagonally to (285, 98), Hit 3 side-steps to ~(342, 94) where |342-270|=72,
    // wait: for armored/normal combo popups, let's also spawn an armored 40 at offset x=328 (|dx|=58,
    // halfW=25.4, 25.4+0.72*42=55.64 < 58 < 25.4+0.90*42=63.2!)
    const p2 = offsetPool.spawn({
      x: 270,
      y: 215,
      damage: 31,
      badgeSuffix: '×2',
      isCrit: false,
      armorMitigated: true,
      targetId: 'boss-r37-c',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    const p3 = offsetPool.spawn({
      x: 270,
      y: 215,
      damage: 109,
      badgeSuffix: '×3',
      isCrit: false,
      armorMitigated: false,
      targetId: 'boss-r37-c',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    expect(p1.y).toBeLessThan(215 - 42);
    expect(p2.y).toBeLessThan(215 - 42);
    expect(p3.y).toBeLessThan(215 - 42);

    // Mid-flight step before top HUD lowers
    offsetPool.update(120);
    offsetPool.setBounds(TOP_114_BOUNDS);
    let view = offsetPool.getActiveView();
    expect(countDamageNumberOverlaps(view)).toBe(0);
    for (const item of view) {
      assertInsideBounds(item, TOP_114_BOUNDS, `R37-A3 top114 id=${item.id}`);
      expect(
        grazesBossForehead(item, 270, 215, 42),
        `R37-A3 top114 id=${item.id} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not graze Boss forehead`,
      ).toBe(false);
    }

    offsetPool.update(50);
    offsetPool.setBounds(TOP_134_BOUNDS);
    view = offsetPool.getActiveView();
    expect(countDamageNumberOverlaps(view)).toBe(0);
    const prevYById = new Map<number, number>();
    for (const item of view) {
      assertInsideBounds(item, TOP_134_BOUNDS, `R37-A3 top134 id=${item.id}`);
      expect(
        grazesBossForehead(item, 270, 215, 42),
        `R37-A3 top134 id=${item.id} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not graze Boss forehead`,
      ).toBe(false);
      prevYById.set(item.id, item.y);
    }

    for (let f = 0; f < 18; f += 1) {
      offsetPool.update(16.67);
      view = offsetPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R37-A3 frame=${f} overlaps`).toBe(0);
      for (const item of view) {
        assertInsideBounds(item, TOP_134_BOUNDS, `R37-A3 frame=${f} id=${item.id}`);
        expect(
          grazesBossForehead(item, 270, 215, 42),
          `R37-A3 frame=${f} id=${item.id} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must stay clear of Boss forehead`,
        ).toBe(false);
        const prevY = prevYById.get(item.id);
        if (prevY !== undefined) {
          expect(
            Math.abs(item.y - prevY),
            `R37-A3 frame=${f} id=${item.id}: next-frame Y jump must stay <= 4px (prev=${prevY.toFixed(2)}, cur=${item.y.toFixed(2)})`,
          ).toBeLessThanOrEqual(4);
        }
        prevYById.set(item.id, item.y);
      }
    }

    // 2. Offset temple graze on setBounds(66 -> 134):
    //    Blockers nudge incoming T5 Boss '31×2' (halfW=46.18, stepX=73) sideways to (343, 135),
    //    cleanly above Boss (270, 201, r=36, crownY=165) with |dx|=73 in
    //    (halfW+0.72r=72.10, halfW+0.90r=78.58). When setBounds(TOP_134_BOUNDS) lifts minY to 158,
    //    legacy grazesBossCrown (0.72r) missed it and shoved it 13px deep into Boss right temple!
    const templeSbPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263851,
      TOP_66_BOUNDS,
    );
    templeSbPool.spawn({
      x: 264,
      y: 181,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 264,
      entityY: 181,
      entityRadius: 16,
    });
    templeSbPool.spawn({
      x: 270,
      y: 136,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 136,
      entityRadius: 16,
    });
    templeSbPool.spawn({
      x: 197,
      y: 181,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 197,
      entityY: 181,
      entityRadius: 16,
    });
    templeSbPool.spawn({
      x: 197,
      y: 136,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 197,
      entityY: 136,
      entityRadius: 16,
    });
    templeSbPool.spawn({
      x: 343,
      y: 136,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 343,
      entityY: 136,
      entityRadius: 16,
    });
    const templePopup = templeSbPool.spawn({
      x: 270,
      y: 201,
      damage: 31,
      badgeSuffix: '×2',
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 201,
      entityRadius: 36,
    });
    expect(templePopup.x).toBeCloseTo(343, 1);
    expect(templePopup.y).toBeCloseTo(135, 1);
    expect(grazesBossForehead(templePopup, 270, 201, 36)).toBe(false);

    templeSbPool.setBounds(TOP_134_BOUNDS);
    const templeView = templeSbPool.getActiveView();
    expect(countDamageNumberOverlaps(templeView)).toBe(0);
    const liveTemple = templeView.find((it) => it.id === templePopup.id)!;
    assertInsideBounds(liveTemple, TOP_134_BOUNDS, 'R37-A3 temple setBounds');
    expect(
      grazesBossForehead(liveTemple, 270, 201, 36),
      `R37-A3 temple setBounds: "${liveTemple.text}" (${liveTemple.x.toFixed(1)}, ${liveTemple.y.toFixed(1)}) grazed Boss temple/crown (270, 201, r=36, crownY=165)`,
    ).toBe(false);

    // 3. Multi-popup Boss burst + setBounds(66 -> 134):
    //    4 popups spawn cleanly overhead on Boss (270, 200, r=42) under TOP_66_BOUNDS, then top=134
    //    pushes the stack down -> ALL 4 must stay clear of Boss forehead with 0 overlaps.
    const burstSbPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263852,
      TOP_66_BOUNDS,
    );
    for (let i = 0; i < 4; i += 1) {
      const sample = SMALL_MID_SAMPLES[i]!;
      burstSbPool.spawn({
        x: 270,
        y: 200,
        damage: sample.damage,
        badgeSuffix: sample.badgeSuffix,
        isCrit: sample.isCrit,
        armorMitigated: sample.armorMitigated,
        targetId: `boss-burst-sb-${i}`,
        entityX: 270,
        entityY: 200,
        entityRadius: 42,
      });
    }
    burstSbPool.update(60);
    burstSbPool.setBounds(TOP_134_BOUNDS);
    const burstSbView = burstSbPool.getActiveView();
    expect(burstSbView).toHaveLength(4);
    expect(countDamageNumberOverlaps(burstSbView)).toBe(0);
    for (const item of burstSbView) {
      assertInsideBounds(item, TOP_134_BOUNDS, `R37-A3 4-burst setBounds id=${item.id}`);
      expect(
        grazesBossForehead(item, 270, 200, 42),
        `R37-A3 4-burst setBounds id=${item.id} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) grazed Boss forehead (270, 200, r=42)`,
      ).toBe(false);
    }

    // 3. Mid-road Boss (ey=280..360, r=38..42) rapid fire + setBounds(66 -> 114 -> 134)
    for (const bossSpec of [
      { ey: 280, r: 38 },
      { ey: 320, r: 40 },
      { ey: 360, r: 42 },
    ]) {
      const midPool = new DamageNumberPool(
        { handoffEnabled: false },
        20263860 + bossSpec.ey,
        TOP_66_BOUNDS,
      );
      for (let i = 0; i < 8; i += 1) {
        const s = SMALL_MID_SAMPLES[i % SMALL_MID_SAMPLES.length]!;
        midPool.spawn({
          x: 270,
          y: bossSpec.ey,
          damage: s.damage,
          badgeSuffix: s.badgeSuffix,
          isCrit: s.isCrit,
          armorMitigated: s.armorMitigated,
          targetId: 'mid-boss-sb',
          entityX: 270,
          entityY: bossSpec.ey,
          entityRadius: bossSpec.r,
        });
        midPool.update(33.34);
      }
      for (const nextBounds of [TOP_114_BOUNDS, TOP_134_BOUNDS]) {
        midPool.setBounds(nextBounds);
        const sbView = midPool.getActiveView();
        expect(countDamageNumberOverlaps(sbView)).toBe(0);
        const prevMap = new Map<number, number>();
        for (const item of sbView) {
          assertInsideBounds(item, nextBounds, `R37-A3 mid ey=${bossSpec.ey} top=${nextBounds.top}`);
          expect(
            grazesBossForehead(item, 270, bossSpec.ey, bossSpec.r),
            `R37-A3 mid ey=${bossSpec.ey} top=${nextBounds.top} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) grazed forehead`,
          ).toBe(false);
          prevMap.set(item.id, item.y);
        }
        for (let f = 0; f < 10; f += 1) {
          midPool.update(16.67);
          const fView = midPool.getActiveView();
          expect(countDamageNumberOverlaps(fView)).toBe(0);
          for (const item of fView) {
            assertInsideBounds(item, nextBounds, `R37-A3 mid ey=${bossSpec.ey} f=${f}`);
            expect(
              grazesBossForehead(item, 270, bossSpec.ey, bossSpec.r),
              `R37-A3 mid ey=${bossSpec.ey} top=${nextBounds.top} f=${f} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) grazed forehead`,
            ).toBe(false);
            const py = prevMap.get(item.id);
            if (py !== undefined) {
              expect(
                Math.abs(item.y - py),
                `R37-A3 mid ey=${bossSpec.ey} top=${nextBounds.top} f=${f} id=${item.id} Y jump > 4px`,
              ).toBeLessThanOrEqual(4);
            }
            prevMap.set(item.id, item.y);
          }
        }
      }
    }
  });

  it('[R37-A4 · Path D] live separation & relocation under ceiling pile-up + Boss corridor never shoves small/mid popups downward onto Boss forehead', () => {
    // 1. Live collision & ceiling pile-up repro (Path D):
    //    Under TOP_114_BOUNDS (minY=138), top normal '40' sits at (270, 138) and rising Boss armored
    //    '40' (halfH=11.2, boss at 270, 246, r=42, crownY=204) spawns cleanly overhead at (270, 174).
    //    When setBounds(TOP_134_BOUNDS) runs, top normal shifts 138->158 and pushes liveBossItem down
    //    to y=194 (194+11.2=205.2 > 204 = crownY!), AND live update() collisions must never shove
    //    a rising Boss popup downward into its Boss crown!
    const livePushPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263906,
      TOP_114_BOUNDS,
    );
    livePushPool.spawn({
      x: 270,
      y: 184,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 184,
      entityRadius: 16,
    });
    const liveBossItem = livePushPool.spawn({
      x: 270,
      y: 246,
      damage: 40,
      isCrit: false,
      armorMitigated: true,
      targetId: 'boss-live-push',
      entityX: 270,
      entityY: 246,
      entityRadius: 42,
    });
    expect(liveBossItem.y).toBeCloseTo(174, 1);
    expect(grazesBossForehead(liveBossItem, 270, 246, 42)).toBe(false);

    livePushPool.setBounds(TOP_134_BOUNDS);
    const livePushView = livePushPool.getActiveView();
    expect(countDamageNumberOverlaps(livePushView)).toBe(0);
    const livePushAfter = livePushView.find((it) => it.id === liveBossItem.id)!;
    assertInsideBounds(livePushAfter, TOP_134_BOUNDS, 'R37-A4 livePush post-setBounds');
    expect(
      grazesBossForehead(livePushAfter, 270, 246, 42),
      `R37-A4 livePush: "${livePushAfter.text}" (${livePushAfter.x.toFixed(1)}, ${livePushAfter.y.toFixed(1)}) was pushed onto Boss crown (270, 246, r=42, crownY=204)`,
    ).toBe(false);

    // 2. Pure update() live pairwise-separation & relocation downward-push repro (Path D):
    //    An escort enemy marching down the road carries a pending popup down into the gap between an
    //    upper popup at y=138 and a Boss-anchored armored '40' (halfH=11.2) sitting cleanly overhead
    //    on Boss (270, 246, r=42, crownY=204). When the escort popup reveals, legacy separatePairY /
    //    tryRelocateOverlappingSlot cascades downward and shoves sepBoss deep onto the Boss forehead!
    const sepPool = new DamageNumberPool(
      { handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20263907,
      TOP_66_BOUNDS,
    );
    // Upper pin popup at (270, 138)
    sepPool.spawn({
      x: 270,
      y: 184,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 184,
      entityRadius: 16,
      revealDelayMs: 0,
    });
    // Escort pending popup spawns cleanly above upper pin at (270, 92)
    sepPool.spawn({
      x: 270,
      y: 138,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      targetId: 'marching-escort',
      entityX: 270,
      entityY: 138,
      entityRadius: 16,
      revealDelayMs: 12,
    });
    // Boss armored '40' spawns cleanly overhead at (270, 174), 18.8px clear of crownY=204 (174+11.2=185.2)
    const sepBoss = sepPool.spawn({
      x: 270,
      y: 246,
      damage: 40,
      isCrit: false,
      armorMitigated: true,
      targetId: 'boss-sep-d',
      entityX: 270,
      entityY: 246,
      entityRadius: 42,
      revealDelayMs: 0,
    });
    expect(sepBoss.y).toBeCloseTo(174, 1);
    expect(grazesBossForehead(sepBoss, 270, 246, 42)).toBe(false);

    // Marching escort advances +68px down road while pending -> drops to y=160 between upper pin & sepBoss!
    sepPool.syncTargetPositions((id) =>
      id === 'marching-escort' ? { x: 270, y: 206 } : id === 'boss-sep-d' ? { x: 270, y: 246 } : null,
    );

    const prevPos = new Map<number, { x: number; y: number }>();
    for (const item of sepPool.getActiveView()) {
      prevPos.set(item.id, { x: item.x, y: item.y });
    }
    for (let f = 0; f < 30; f += 1) {
      sepPool.update(16.67);
      const view = sepPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R37-A4 sep frame=${f} overlaps`).toBe(0);
      const live = view.find((it) => it.id === sepBoss.id);
      if (live) {
        assertInsideBounds(live, TOP_66_BOUNDS, `R37-A4 sep frame=${f}`);
        expect(
          grazesBossForehead(live, 270, 246, 42),
          `R37-A4 sep frame=${f}: live separation pushed "${live.text}" (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) onto Boss forehead (270, 246, r=42, crownY=204)`,
        ).toBe(false);
        const prev = prevPos.get(live.id);
        if (prev) {
          expect(Math.hypot(live.x - prev.x, live.y - prev.y)).toBeLessThanOrEqual(145);
        }
        prevPos.set(live.id, { x: live.x, y: live.y });
      }
    }

    // 2. Boss corridor + rapid small/mid hits on Boss (270, 205, r=42) under TOP_134_BOUNDS:
    //    Must maintain 0 forehead grazes, 0 corridor breaches, and 0 overlaps across 24 frames!
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;
    const corrPool = new DamageNumberPool(
      { handoffEnabled: true },
      20263902,
      TOP_134_BOUNDS,
    );
    corrPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);

    for (let f = 0; f < 24; f += 1) {
      if (f % 3 === 0) {
        const s = SMALL_MID_SAMPLES[(f / 3) % SMALL_MID_SAMPLES.length]!;
        corrPool.spawn({
          x: 270,
          y: 205,
          damage: s.damage,
          badgeSuffix: s.badgeSuffix,
          isCrit: s.isCrit,
          armorMitigated: s.armorMitigated,
          targetId: 'boss-corr-r37',
          entityX: 270,
          entityY: 205,
          entityRadius: 42,
          revealDelayMs: s.isCrit ? 32 : 18,
        });
      }
      corrPool.update(16.67);
      const view = corrPool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R37-A4 corridor frame=${f} overlaps`).toBe(0);
      for (const item of view) {
        assertInsideBounds(item, TOP_134_BOUNDS, `R37-A4 corridor frame=${f}`);
        expect(
          overlapsCorridor(item, corrMinX, corrMaxX, corrMaxY),
          `R37-A4 corridor frame=${f} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) breached corridor`,
        ).toBe(false);
        expect(
          grazesBossForehead(item, 270, 205, 42),
          `R37-A4 corridor frame=${f} "${item.text}" (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) grazed Boss forehead`,
        ).toBe(false);
      }
    }
  });

  it('[R37-A5 · Zero-GC] Boss forehead dodge hot paths perform 0 Array.prototype.{filter,map,slice,sort} allocations and preserve getActiveView() reference identity', () => {
    const pool = new DamageNumberPool({ handoffEnabled: true }, 20263950, TOP_66_BOUNDS);
    const agg = new DenseDamageAggregator();
    pool.setCorridorExclusion(212, 328, 584);

    // Warm up internal pools
    for (let i = 0; i < 6; i += 1) {
      const s = SMALL_MID_SAMPLES[i % SMALL_MID_SAMPLES.length]!;
      pool.spawn({
        x: 270,
        y: 205,
        damage: s.damage,
        badgeSuffix: s.badgeSuffix,
        isCrit: s.isCrit,
        armorMitigated: s.armorMitigated,
        targetId: 'boss-gc',
        entityX: 270,
        entityY: 205,
        entityRadius: 42,
        revealDelayMs: i % 2 === 0 ? 0 : 20,
      });
    }
    pool.update(30);
    const warmView = pool.getActiveView();
    expect(warmView.length).toBeGreaterThanOrEqual(4);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    const hotHits: DamageNumberSpawnParams[] = [
      { x: 266, y: 196, damage: 36, isCrit: false, armorMitigated: false, targetId: 'boss-gc', entityX: 270, entityY: 205, entityRadius: 42 },
      { x: 270, y: 198, damage: 37, isCrit: false, armorMitigated: false, targetId: 'boss-gc', entityX: 270, entityY: 205, entityRadius: 42 },
      { x: 274, y: 200, damage: 36, isCrit: false, armorMitigated: false, targetId: 'boss-gc', entityX: 270, entityY: 205, entityRadius: 42 },
    ];

    for (let f = 0; f < 30; f += 1) {
      if (f === 8) {
        pool.setBounds(TOP_114_BOUNDS);
      } else if (f === 16) {
        pool.setBounds(TOP_134_BOUNDS);
      } else if (f === 24) {
        pool.setBounds(TOP_66_BOUNDS);
      }
      if (f % 4 === 0) {
        const flushed = agg.aggregateBatch(hotHits, pool.getActiveCount());
        pool.spawnBatch(flushed, true);
      }
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(view).toBe(warmView);
      expect(countDamageNumberOverlaps(view)).toBe(0);
      for (const item of view) {
        expect(grazesBossForehead(item, 270, 205, 42)).toBe(false);
      }
    }

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
  });

  it('[R37-R2-1 · 1-ULP Boundary Hold] multi-frame update() holds Boss-boundary popups at ex + bossHalfX and bossBotY without 1-ULP bypass or snap/jitter', () => {
    // 1. Horizontal 1-ULP hold: armored-40 (halfW=25.4) on Boss (270, 200, r=42) next to corridor
    //    [360.9, 460]. bossHalfX = 25.4 + 42*0.9 = 63.2; ex + bossHalfX = 333.2, where IEEE-754
    //    (333.2 - 270) === 63.19999999999999 < 63.2! Corridor projection pins the right-shoulder
    //    popup at x=333.5 with negative driftVx (drifting left away from corridor toward Boss).
    //    Once held at 333.2, next frame's !overlapsEntityBody(prevX) must NOT fail by 1 ULP.
    const hPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263711,
      TOP_134_BOUNDS,
    );
    hPool.setCorridorExclusion(360.9, 460, 600);
    // Block left flank (upper=158, mid=186, lower=214) & below-feet (258) of Boss (270, 200, r=42)
    // with non-overlapping armored-40 blockers (spacing 28 > reqY=26.4) so armored-40 lands in the
    // right pocket between Boss (333.2) and corridor [360.9, 460] (leftFlankEdge = 333.5).
    for (const blockerEy of [204, 232, 260]) {
      hPool.spawn({
        x: 192,
        y: blockerEy,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: 192,
        entityY: blockerEy,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }
    hPool.spawn({
      x: 270,
      y: 304,
      damage: 40,
      isCrit: false,
      armorMitigated: true,
      entityX: 270,
      entityY: 304,
      entityRadius: 16,
      revealDelayMs: 0,
    });
    const hTarget = hPool.spawn({
      x: 270,
      y: 200,
      damage: 40,
      isCrit: false,
      armorMitigated: true,
      targetId: 'boss-1ulp-horiz',
      entityX: 270,
      entityY: 200,
      entityRadius: 42,
      revealDelayMs: 0,
    });
    const bossHalfX = hTarget.boxWidth * 0.5 + 42 * BOSS_CROWN_WIDTH_RATIO;
    const expectedWallX = 270 + bossHalfX;
    expect(hTarget.x).toBeGreaterThanOrEqual(expectedWallX - 1e-4);
    expect(hTarget.x).toBeLessThanOrEqual(expectedWallX + 1.0);
    expect(grazesBossForehead(hTarget, 270, 200, 42)).toBe(false);

    let prevX = hTarget.x;
    let hGrazes = 0;
    let maxHorizStep = 0;
    let hFirstFail = '';
    for (let f = 0; f < 30; f += 1) {
      hPool.update(16.67);
      const live = hPool.getActiveView().find((it) => it.id === hTarget.id);
      if (!live) {
        break;
      }
      assertInsideBounds(live, TOP_134_BOUNDS, `R37-R2-1 horiz frame=${f}`);
      const stepX = Math.abs(live.x - prevX);
      if (stepX > maxHorizStep) {
        maxHorizStep = stepX;
      }
      if (grazesBossForehead(live, 270, 200, 42) || live.x < expectedWallX - 1e-4) {
        hGrazes += 1;
        if (!hFirstFail) {
          hFirstFail = `frame=${f} x=${live.x.toFixed(6)} (wall=${expectedWallX.toFixed(6)}) y=${live.y.toFixed(2)}`;
        }
      }
      prevX = live.x;
    }

    // 2. Vertical 1-ULP hold: crit-109×3 (halfH=38.5) on Boss (270, 192, r=36) placed at/near
    //    bossBotY = 192 + 36*0.72 + 38.5 = 256.41999999999996, where (256.41999999999996 - 38.5)
    //    === 217.91999999999996 < 217.92 = ey + er*0.72! Upward risePx must be held at bossBotY
    //    across all 30 frames without bypassing the hold via 1-ULP !overlapsEntityBody(prevY).
    const vBounds: RenderRoadBounds = {
      left: 165,
      right: 375,
      top: 134,
      bottom: 299,
      orientation: 'vertical',
    };
    const vPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20263712,
      vBounds,
    );
    const vTarget = vPool.spawn({
      x: 270,
      y: 192,
      damage: 109,
      badgeSuffix: '×3',
      isCrit: true,
      armorMitigated: false,
      targetId: 'boss-1ulp-vert',
      entityX: 270,
      entityY: 192,
      entityRadius: 36,
      revealDelayMs: 0,
    });
    const bossBotY = 192 + 36 * ENTITY_CORE_RATIO + vTarget.boxHeight * 0.5;
    expect(vTarget.y).toBeGreaterThanOrEqual(bossBotY - 1e-4);
    expect(grazesBossForehead(vTarget, 270, 192, 36)).toBe(false);

    let vViolations = 0;
    let vFirstFail = '';
    for (let f = 0; f < 30; f += 1) {
      vPool.update(16.67);
      const live = vPool.getActiveView().find((it) => it.id === vTarget.id);
      if (!live) {
        break;
      }
      assertInsideBounds(live, vBounds, `R37-R2-1 vert frame=${f}`);
      if (live.y < bossBotY - 1e-4 || grazesBossForehead(live, 270, 192, 36)) {
        vViolations += 1;
        if (!vFirstFail) {
          vFirstFail = `frame=${f} y=${live.y.toFixed(6)} < bossBotY=${bossBotY.toFixed(6)} (penetration=${(bossBotY - live.y).toFixed(4)}px)`;
        }
      }
    }
    expect(
      hGrazes,
      `R37-R2-1 horizontal 1-ULP hold penetrated Boss forehead on ${hGrazes}/30 frames. First: ${hFirstFail} (vertical violations=${vViolations}, firstVert=${vFirstFail})`,
    ).toBe(0);
    expect(
      maxHorizStep,
      `R37-R2-1 horizontal 1-ULP hold snapped/jittered horizontally (maxStep=${maxHorizStep.toFixed(3)}px)`,
    ).toBeLessThanOrEqual(1.0);
    expect(
      vViolations,
      `R37-R2-1 vertical 1-ULP hold rose into Boss body on ${vViolations}/30 frames. First: ${vFirstFail}`,
    ).toBe(0);
  });

  it('[R37-R2-2 · Flank Wall Retention] applyBossCrownBoundsToRect retains right-flank Boss wall at ex + bossHalfX = 333.2 across consecutive passes and frames', () => {
    // armored-40 (halfW=25.4, driftVx=0) on Boss (270, 200, r=42) under TOP_134_BOUNDS starts on
    // right lower shoulder (347.4, 213.7). On Frame 0, right-flank blocker-1 (armored-31×2,
    // halfW=37.8, reqX=69.2) reveals at x=388 -> needX=29.6 <= needY*1.15, pinning bossSlot onto
    // exact ex + bossHalfX = 333.2, where (333.2 - 270) = 63.19999999999999 < 63.2. On Frame 1,
    // blocker-2 reveals at x=376 and presses leftward: applyBossCrownBoundsToRect must retain
    // minX = 333.2 (NOT drop the wall via 1-ULP absDx < bossHalfX) across Frames 0..15!
    const pool = new DamageNumberPool(
      { handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20263721,
      TOP_134_BOUNDS,
    );
    // Block left flank (y=158, 186, 214) & upper/mid right shoulder (y=158, 186) so armored-40
    // takes right lowerShoulder (347.4, 213.7), cleanly inside Boss vertical band (146.8..241.44).
    for (const blockerEy of [204, 232, 260]) {
      pool.spawn({
        x: 192,
        y: blockerEy,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: 192,
        entityY: blockerEy,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }
    for (const blockerEy of [204, 232]) {
      pool.spawn({
        x: 347,
        y: blockerEy,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: 347,
        entityY: blockerEy,
        entityRadius: 16,
        revealDelayMs: 0,
      });
    }
    const bossSlot = pool.spawn({
      x: 270,
      y: 200,
      damage: 40,
      isCrit: false,
      armorMitigated: true,
      entityX: 270,
      entityY: 200,
      entityRadius: 42,
      revealDelayMs: 0,
    });
    const bossHalfX = bossSlot.boxWidth * 0.5 + 42 * BOSS_CROWN_WIDTH_RATIO;
    const flankWallX = 270 + bossHalfX;
    expect(bossSlot.x).toBeGreaterThanOrEqual(flankWallX - 1e-4);

    // Frame 0 blocker: armored-31×2 (halfW=37.8, reqX=69.2) synced to x=388 at bossSlot's Frame-0 y
    // pushes bossSlot left by 14.2px right onto exact flankWallX = 333.2.
    pool.spawn({
      x: 420,
      y: 350,
      damage: 31,
      badgeSuffix: '×2',
      isCrit: false,
      armorMitigated: true,
      targetId: 'right-press-f0',
      revealDelayMs: 12,
    });
    // Frame 1 blocker: armored-31×2 reveals on Frame 1 at x=376 (dx=42.8 from 333.2 -> needX=27.4)
    // to test whether applyBossCrownBoundsToRect retains minX = 333.2 on consecutive frames!
    pool.spawn({
      x: 420,
      y: 410,
      damage: 31,
      badgeSuffix: '×2',
      isCrit: false,
      armorMitigated: true,
      targetId: 'right-press-f1',
      revealDelayMs: 28,
    });
    pool.syncTargetPositions((id) => {
      if (id === 'right-press-f0') return { x: 388, y: bossSlot.y - 3 };
      if (id === 'right-press-f1') return { x: 376, y: bossSlot.y - 6 };
      return null;
    });

    for (let f = 0; f <= 15; f += 1) {
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R37-R2-2 frame=${f} overlaps`).toBe(0);
      const live = view.find((it) => it.id === bossSlot.id);
      expect(live, `R37-R2-2 frame=${f} bossSlot must stay active`).toBeDefined();
      if (live) {
        assertInsideBounds(live, TOP_134_BOUNDS, `R37-R2-2 frame=${f}`);
        const paddedFlankWallX = flankWallX + BOSS_CROWN_CLAMP_PAD_PX;
        if (f === 0) {
          // Confirm Frame 0 actually pinned bossSlot onto the padded Boss flank wall ex + bossHalfX + 0.5 = 333.7
          expect(Math.abs(live.x - paddedFlankWallX)).toBeLessThanOrEqual(0.01);
        }
        expect(
          live.x,
          `R37-R2-2 frame=${f}: armored-40 x=${live.x.toFixed(4)} breached padded Boss flank wall ${paddedFlankWallX.toFixed(4)}`,
        ).toBeGreaterThanOrEqual(paddedFlankWallX - 1e-4);
        expect(
          strictlyOverlapsBossBody(live, 270, 200, 42),
          `R37-R2-2 frame=${f}: armored-40 (${live.x.toFixed(4)}, ${live.y.toFixed(2)}) failed strict !overlapsEntityBody`,
        ).toBe(false);
        expect(
          grazesBossForehead(live, 270, 200, 42),
          `R37-R2-2 frame=${f}: armored-40 (${live.x.toFixed(2)}, ${live.y.toFixed(2)}) shoved into Boss forehead`,
        ).toBe(false);
      }
    }
  });

  it('[R37-R2-3 · Saturation Convergence] dense 36-popup Boss burst under BOSS_WARN (top=294) + corridor [212, 328, 584] maintains 0 overlaps across 30 frames (seed 1035 + 5 extra seeds)', () => {
    const seeds = [1035, 1036, 1037, 1038, 1039, 1040];
    let worstOverlaps = 0;
    let firstFailure = '';

    for (const seed of seeds) {
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false },
        seed,
        BOSS_WARN_BOUNDS,
      );
      pool.setCorridorExclusion(212, 328, 584);

      for (let i = 0; i < 36; i += 1) {
        const s = i % 10 === 0 ? SMALL_MID_SAMPLES[6]! : SMALL_MID_SAMPLES[2 + (i % 4)]!;
        pool.spawn({
          x: 270,
          y: 340,
          damage: s.damage,
          badgeSuffix: s.badgeSuffix,
          isCrit: s.isCrit,
          armorMitigated: s.armorMitigated,
          targetId: i % 2 === 0 ? 'boss-sat' : undefined,
          entityX: 270,
          entityY: 340,
          entityRadius: 42,
          revealDelayMs: 0,
        });
      }

      for (let f = 0; f < 30; f += 1) {
        pool.update(16.67);
        const view = pool.getActiveView();
        const overlaps = countDamageNumberOverlaps(view);
        if (overlaps > worstOverlaps) {
          worstOverlaps = overlaps;
        }
        if (overlaps > 0 && !firstFailure) {
          firstFailure = `seed=${seed} frame=${f}: ${overlaps} overlaps (active=${view.length})`;
        }
      }
    }

    expect(
      worstOverlaps,
      `R37-R2-3 dense 36-popup Boss+corridor saturation produced up to ${worstOverlaps} overlaps. First: ${firstFailure}`,
    ).toBe(0);
  });
});

describe('R42-D5(B) Boss Forehead 1-ULP Outward Pad, 4 Corner Quadrants & Top-Side Hold Audit', () => {
  it('[R42-D5(B)-1 · 500-Coord IEEE-754 Sweep] applyBossCrownBoundsToRect (right/left/top) and update() holds (bottom/flank) achieve 500/500 (0/500 violations) strict !overlapsEntityBody across arbitrary floating-point Boss coordinates', () => {
    const sampleCount = 500;
    let rightFlankStrictFails = 0;
    let leftFlankStrictFails = 0;
    let topBandStrictFails = 0;
    let updateBottomStrictFails = 0;
    let updateFlankStrictFails = 0;
    let firstRightFail = '';
    let firstLeftFail = '';
    let firstTopFail = '';
    let firstBotFail = '';
    let firstUpdFlankFail = '';

    for (let i = 0; i < sampleCount; i += 1) {
      const ex = 120 + i * 0.6137;
      const ey = 140 + i * 0.3719;
      const er = 42;

      // 1. Right-flank applyBossCrownBoundsToRect clamp
      {
        const bounds: RenderRoadBounds = {
          left: ex - 220,
          right: ex + 260,
          top: ey - 60,
          bottom: ey + 260,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20264201 + i,
          bounds,
        );
        const bossSlot = pool.spawn({
          x: ex,
          y: ey,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: ex,
          entityY: ey,
          entityRadius: er,
          revealDelayMs: 0,
        });
        pool.spawn({
          x: ex + 160,
          y: ey + 120,
          damage: 31,
          badgeSuffix: '×2',
          isCrit: false,
          armorMitigated: true,
          targetId: 'press-r',
          revealDelayMs: 10,
        });
        pool.syncTargetPositions((id) =>
          id === 'press-r' ? { x: bossSlot.x + 40, y: bossSlot.y - 3 } : null,
        );
        pool.update(16.67);
        const view = pool.getActiveView();
        const live = view.find((it) => it.id === bossSlot.id)!;
        expect(live).toBeDefined();
        assertInsideBounds(live, bounds, `R42-1 right i=${i}`);
        expect(countDamageNumberOverlaps(view)).toBe(0);
        if (strictlyOverlapsBossBody(live, ex, ey, er) || grazesBossForehead(live, ex, ey, er)) {
          rightFlankStrictFails += 1;
          if (!firstRightFail) {
            firstRightFail = `i=${i} ex=${ex} ey=${ey} x=${live.x} y=${live.y} absDx=${Math.abs(live.x - ex)} bossHalfX=${live.boxWidth * 0.5 + er * BOSS_CROWN_WIDTH_RATIO}`;
          }
        }
      }

      // 2. Left-flank applyBossCrownBoundsToRect clamp
      {
        const bounds: RenderRoadBounds = {
          left: ex - 260,
          right: ex + 220,
          top: ey - 60,
          bottom: ey + 260,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20264202 + i,
          bounds,
        );
        const bossSlot = pool.spawn({
          x: ex,
          y: ey,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: ex,
          entityY: ey,
          entityRadius: er,
          revealDelayMs: 0,
        });
        pool.spawn({
          x: ex - 160,
          y: ey + 120,
          damage: 31,
          badgeSuffix: '×2',
          isCrit: false,
          armorMitigated: true,
          targetId: 'press-l',
          revealDelayMs: 10,
        });
        pool.syncTargetPositions((id) =>
          id === 'press-l' ? { x: bossSlot.x - 40, y: bossSlot.y - 3 } : null,
        );
        pool.update(16.67);
        const view = pool.getActiveView();
        const live = view.find((it) => it.id === bossSlot.id)!;
        expect(live).toBeDefined();
        assertInsideBounds(live, bounds, `R42-1 left i=${i}`);
        expect(countDamageNumberOverlaps(view)).toBe(0);
        if (strictlyOverlapsBossBody(live, ex, ey, er) || grazesBossForehead(live, ex, ey, er)) {
          leftFlankStrictFails += 1;
          if (!firstLeftFail) {
            firstLeftFail = `i=${i} ex=${ex} ey=${ey} x=${live.x} y=${live.y} absDx=${Math.abs(live.x - ex)} bossHalfX=${live.boxWidth * 0.5 + er * BOSS_CROWN_WIDTH_RATIO}`;
          }
        }
      }

      // 3. Top-band applyBossCrownBoundsToRect clamp
      {
        const bounds: RenderRoadBounds = {
          left: ex - 240,
          right: ex + 240,
          top: ey - 104.5,
          bottom: ey + 260,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { handoffEnabled: true, jitterX: 0, jitterY: 0 },
          20264203 + i,
          bounds,
        );
        const bossSlot = pool.spawn({
          x: ex,
          y: ey,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: ex,
          entityY: ey,
          entityRadius: er,
          revealDelayMs: 0,
        });
        pool.spawn({
          x: ex + 120,
          y: ey + 120,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          targetId: 'press-top',
          revealDelayMs: 0.5,
        });
        pool.syncTargetPositions((id) =>
          id === 'press-top' ? { x: ex, y: ey - 80.5 } : null,
        );
        pool.update(1);
        const view = pool.getActiveView();
        const live = view.find((it) => it.id === bossSlot.id)!;
        expect(live).toBeDefined();
        assertInsideBounds(live, bounds, `R42-1 top i=${i}`);
        expect(countDamageNumberOverlaps(view)).toBe(0);
        const topWallY = ey - er - live.boxHeight * 0.5;
        if (
          strictlyOverlapsBossBody(live, ex, ey, er) ||
          grazesBossForehead(live, ex, ey, er) ||
          live.y > topWallY - BOSS_CROWN_CLAMP_PAD_PX + 1e-4
        ) {
          topBandStrictFails += 1;
          if (!firstTopFail) {
            firstTopFail = `i=${i} ex=${ex} ey=${ey} y=${live.y} paddedTopY=${topWallY - BOSS_CROWN_CLAMP_PAD_PX} crownY=${ey - er}`;
          }
        }
      }

      // 4. Bottom-side update() hold (below-feet crit rising upward into bossBotY)
      {
        const vEr = 36;
        const critHalfH = 38.5;
        const bossBotY = ey + vEr * ENTITY_CORE_RATIO + critHalfH;
        const bounds: RenderRoadBounds = {
          left: ex - 105,
          right: ex + 105,
          top: ey - 65,
          bottom: bossBotY + 42.5 + 1.0,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20264204 + i,
          bounds,
        );
        const vTarget = pool.spawn({
          x: ex,
          y: ey,
          damage: 109,
          badgeSuffix: '×3',
          isCrit: true,
          armorMitigated: false,
          targetId: 'boss-bot-sweep',
          entityX: ex,
          entityY: ey,
          entityRadius: vEr,
          revealDelayMs: 0,
        });
        let failedBot = false;
        for (let f = 0; f < 8; f += 1) {
          pool.update(16.67);
          const live = pool.getActiveView().find((it) => it.id === vTarget.id)!;
          assertInsideBounds(live, bounds, `R42-1 bot i=${i} f=${f}`);
          if (strictlyOverlapsBossBody(live, ex, ey, vEr) || grazesBossForehead(live, ex, ey, vEr)) {
            failedBot = true;
            if (!firstBotFail) {
              firstBotFail = `i=${i} f=${f} ex=${ex} ey=${ey} y=${live.y} y-halfH=${live.y - live.boxHeight * 0.5} coreBot=${ey + vEr * ENTITY_CORE_RATIO}`;
            }
            break;
          }
        }
        if (failedBot) {
          updateBottomStrictFails += 1;
        }
      }

      // 5. Horizontal-flank update() hold (right-flank armored-40 drifting left against ex + bossHalfX)
      {
        const bounds: RenderRoadBounds = {
          left: ex - 220,
          right: ex + 220,
          top: ey - 66,
          bottom: ey + 300,
          orientation: 'vertical',
        };
        const pool = new DamageNumberPool(
          { handoffEnabled: false, jitterX: 0, jitterY: 0 },
          20264205 + i,
          bounds,
        );
        pool.setCorridorExclusion(ex + 90.9, ex + 190, ey + 280);
        for (const dyOff of [4, 32, 60]) {
          pool.spawn({
            x: ex - 78,
            y: ey + dyOff,
            damage: 40,
            isCrit: false,
            armorMitigated: true,
            entityX: ex - 78,
            entityY: ey + dyOff,
            entityRadius: 16,
            revealDelayMs: 0,
          });
        }
        pool.spawn({
          x: ex,
          y: ey + 104,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: ex,
          entityY: ey + 104,
          entityRadius: 16,
          revealDelayMs: 0,
        });
        const hTarget = pool.spawn({
          x: ex,
          y: ey,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          targetId: 'boss-flank-sweep',
          entityX: ex,
          entityY: ey,
          entityRadius: er,
          revealDelayMs: 0,
        });
        let failedFlank = false;
        for (let f = 0; f < 10; f += 1) {
          pool.update(16.67);
          const live = pool.getActiveView().find((it) => it.id === hTarget.id)!;
          assertInsideBounds(live, bounds, `R42-1 updFlank i=${i} f=${f}`);
          if (strictlyOverlapsBossBody(live, ex, ey, er) || grazesBossForehead(live, ex, ey, er)) {
            failedFlank = true;
            if (!firstUpdFlankFail) {
              firstUpdFlankFail = `i=${i} f=${f} ex=${ex} ey=${ey} x=${live.x} absDx=${Math.abs(live.x - ex)} bossHalfX=${live.boxWidth * 0.5 + er * BOSS_CROWN_WIDTH_RATIO}`;
            }
            break;
          }
        }
        if (failedFlank) {
          updateFlankStrictFails += 1;
        }
      }
    }

    const totalSweepFails =
      rightFlankStrictFails +
      leftFlankStrictFails +
      topBandStrictFails +
      updateBottomStrictFails +
      updateFlankStrictFails;
    expect(
      totalSweepFails,
      `R42-D5(B)-1 500-coord IEEE-754 sweep failed strict !overlapsEntityBody: rightFlank=${rightFlankStrictFails}/500 (${firstRightFail}), leftFlank=${leftFlankStrictFails}/500 (${firstLeftFail}), topBand=${topBandStrictFails}/500 (${firstTopFail}), updateBottom=${updateBottomStrictFails}/500 (${firstBotFail}), updateFlank=${updateFlankStrictFails}/500 (${firstUpdFlankFail})`,
    ).toBe(0);
  });

  it('[R42-D5(B)-2 · 4 Diagonal Corner Quadrants] pairwise separation pushing a Boss corner-quadrant popup diagonally inward never shoves it into the Boss forehead box across all 4 corners', () => {
    const ex = 270.37;
    const ey = 300.13;
    const er = 42;
    const halfH = 11.2;
    const bossTopY = ey - er - halfH;
    const bossBotY = ey + er * ENTITY_CORE_RATIO + halfH;

    // For each of the 4 diagonal corner quadrants, pin an outer-wall press blocker (armored-31×2,
    // halfW=37.8, padX=41.8) at dx=42px outside bossSlot (ex ± 77.4) so 100% of needX=28.2px pushes
    // bossSlot horizontally across ex ± bossHalfX unless applyBossCrownBoundsToRect constrains corners.
    const cornerCases = [
      {
        name: 'top-right',
        side: 1 as const,
        isTop: true,
        bounds: {
          left: ex - 220,
          right: ex + 161.2,
          top: bossTopY - 24,
          bottom: 760,
          orientation: 'vertical' as const,
        },
        shoulderBlockY: ey - er * 0.35,
        oppCornerY: bossTopY,
      },
      {
        name: 'top-left',
        side: -1 as const,
        isTop: true,
        bounds: {
          left: ex - 161.2,
          right: ex + 220,
          top: bossTopY - 24,
          bottom: 760,
          orientation: 'vertical' as const,
        },
        shoulderBlockY: ey - er * 0.35,
        oppCornerY: bossTopY,
      },
      {
        name: 'bottom-right',
        side: 1 as const,
        isTop: false,
        bounds: {
          left: ex - 220,
          right: ex + 161.2,
          top: bossBotY - 28.4 + 0.4 - 24,
          bottom: 760,
          orientation: 'vertical' as const,
        },
        shoulderBlockY: bossBotY - 28.4 + 0.4,
        oppCornerY: bossBotY + 0.4,
      },
      {
        name: 'bottom-left',
        side: -1 as const,
        isTop: false,
        bounds: {
          left: ex - 161.2,
          right: ex + 220,
          top: bossBotY - 28.4 + 0.4 - 24,
          bottom: 760,
          orientation: 'vertical' as const,
        },
        shoulderBlockY: bossBotY - 28.4 + 0.4,
        oppCornerY: bossBotY + 0.4,
      },
    ] as const;

    const cornerFailures: string[] = [];

    for (const c of cornerCases) {
      const pool = new DamageNumberPool(
        { handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20264220 + (c.side > 0 ? 1 : 2) + (c.isTop ? 0 : 10),
        c.bounds,
      );

      // Occupy natural shoulderY on both sides + opposite-side corner so bossSlot lands cleanly
      // in the targeted diagonal corner quadrant at (ex + side * 77.4, cornerY).
      for (const bx of [ex - 77.4, ex + 77.4]) {
        pool.spawn({
          x: bx,
          y: c.shoulderBlockY + 46,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: bx,
          entityY: c.shoulderBlockY + 46,
          entityRadius: 16,
          revealDelayMs: 0,
        });
      }
      pool.spawn({
        x: ex - c.side * 77.4,
        y: c.oppCornerY + 46,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: ex - c.side * 77.4,
        entityY: c.oppCornerY + 46,
        entityRadius: 16,
        revealDelayMs: 0,
      });

      const bossSlot = pool.spawn({
        x: ex,
        y: ey,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: ex,
        entityY: ey,
        entityRadius: er,
        revealDelayMs: 0,
      });
      const bossHalfX = bossSlot.boxWidth * 0.5 + er * BOSS_CROWN_WIDTH_RATIO;

      if (c.side > 0) {
        expect(bossSlot.x, `${c.name}: initial x must be in right quadrant`).toBeGreaterThanOrEqual(
          ex + bossHalfX,
        );
      } else {
        expect(bossSlot.x, `${c.name}: initial x must be in left quadrant`).toBeLessThanOrEqual(
          ex - bossHalfX,
        );
      }
      if (c.isTop) {
        expect(bossSlot.y, `${c.name}: initial y must be in top quadrant`).toBeLessThanOrEqual(
          bossTopY + 1e-4,
        );
      } else {
        expect(bossSlot.y, `${c.name}: initial y must be in bottom quadrant`).toBeGreaterThanOrEqual(
          bossBotY - 1e-4,
        );
      }

      // Pinned outer-wall press blocker (dx=42px -> needX=28.2 <= needY*1.15) pushes bossSlot
      // horizontally straight into the Boss corner unless corner bounds hold X outside bossHalfX + pad!
      pool.spawn({
        x: ex + c.side * 100,
        y: 620,
        damage: 31,
        badgeSuffix: '×2',
        isCrit: false,
        armorMitigated: true,
        targetId: `corner-press-${c.name}`,
        revealDelayMs: 0.5,
      });
      pool.syncTargetPositions((id) =>
        id === `corner-press-${c.name}`
          ? { x: bossSlot.x + c.side * 42, y: bossSlot.y }
          : null,
      );

      for (let f = 0; f < 12; f += 1) {
        pool.update(f === 0 ? 1 : 16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R42-2 ${c.name} f=${f} overlaps`).toBe(0);
        const live = view.find((it) => it.id === bossSlot.id);
        expect(live, `R42-2 ${c.name} f=${f} bossSlot active`).toBeDefined();
        if (live) {
          assertInsideBounds(live, c.bounds, `R42-2 ${c.name} f=${f}`);
          if (strictlyOverlapsBossBody(live, ex, ey, er) || grazesBossForehead(live, ex, ey, er)) {
            cornerFailures.push(
              `${c.name} f=${f}: overlap pos=(${live.x.toFixed(3)}, ${live.y.toFixed(3)}) |dx|=${Math.abs(live.x - ex).toFixed(3)} bossHalfX=${bossHalfX.toFixed(3)}`,
            );
            break;
          }
          if (f === 0 && Math.abs(live.x - ex) < bossHalfX + BOSS_CROWN_CLAMP_PAD_PX - 1e-4) {
            cornerFailures.push(
              `${c.name} f=0: breached X wall |dx|=${Math.abs(live.x - ex).toFixed(3)} < ${(bossHalfX + BOSS_CROWN_CLAMP_PAD_PX).toFixed(3)}`,
            );
            break;
          }
        }
      }
    }

    // Part 2: Simultaneous 2-blocker diagonal squeeze on all 4 corners (starting strictly >= pad
    // outside on BOTH X and Y, squeezed from BOTH outer X and outer Y toward Boss center at once).
    for (const c of cornerCases) {
      const diagBounds: RenderRoadBounds = {
        left: 40,
        right: 500,
        top: c.isTop ? bossTopY - 64 : bossBotY - 28.4 + 4 - 24,
        bottom: 760,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20264250 + (c.side > 0 ? 1 : 2) + (c.isTop ? 0 : 10),
        diagBounds,
      );
      const sBlockY = c.isTop ? ey - er * 0.35 : bossBotY - 28.4 + 4;
      const oppY = c.isTop ? Math.max(diagBounds.top + 24, sBlockY - 61.2) : bossBotY + 4;
      for (const bx of [ex - 77.4, ex + 77.4]) {
        pool.spawn({
          x: bx,
          y: sBlockY + 46,
          damage: 40,
          isCrit: false,
          armorMitigated: true,
          entityX: bx,
          entityY: sBlockY + 46,
          entityRadius: 16,
          revealDelayMs: 0,
        });
      }
      pool.spawn({
        x: ex - c.side * 77.4,
        y: oppY + 46,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: ex - c.side * 77.4,
        entityY: oppY + 46,
        entityRadius: 16,
        revealDelayMs: 0,
      });

      const bossSlot = pool.spawn({
        x: ex,
        y: ey,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        entityX: ex,
        entityY: ey,
        entityRadius: er,
        revealDelayMs: 0,
      });

      // Reveal BOTH a horizontal outer presser AND a vertical outer presser simultaneously
      pool.spawn({
        x: ex + c.side * 120,
        y: 620,
        damage: 31,
        badgeSuffix: '×2',
        isCrit: false,
        armorMitigated: true,
        targetId: `diag-x-${c.name}`,
        revealDelayMs: 0.5,
      });
      pool.spawn({
        x: ex + c.side * 120,
        y: 670,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        targetId: `diag-y-${c.name}`,
        revealDelayMs: 0.5,
      });
      pool.syncTargetPositions((id) => {
        if (id === `diag-x-${c.name}`) {
          return { x: bossSlot.x + c.side * 42, y: bossSlot.y };
        }
        if (id === `diag-y-${c.name}`) {
          return { x: bossSlot.x, y: bossSlot.y + (c.isTop ? -12 : 12) };
        }
        return null;
      });

      for (let f = 0; f < 12; f += 1) {
        pool.update(f === 0 ? 1 : 16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R42-2 diag ${c.name} f=${f} overlaps`).toBe(0);
        const live = view.find((it) => it.id === bossSlot.id);
        expect(live, `R42-2 diag ${c.name} f=${f} bossSlot active`).toBeDefined();
        if (live) {
          assertInsideBounds(live, diagBounds, `R42-2 diag ${c.name} f=${f}`);
          if (strictlyOverlapsBossBody(live, ex, ey, er) || grazesBossForehead(live, ex, ey, er)) {
            cornerFailures.push(
              `diag-${c.name} f=${f}: overlap pos=(${live.x.toFixed(3)}, ${live.y.toFixed(3)})`,
            );
            break;
          }
        }
      }
    }

    expect(
      cornerFailures,
      `R42-D5(B)-2 4-corner quadrant pushes failed (${cornerFailures.length}/4): ${cornerFailures.join('; ')}`,
    ).toEqual([]);
  });

  it('[R42-D5(B)-3 · Overhead Top-Side Hold & Zero Jitter] update() and syncTargetPositions() hold overhead Boss slots cleanly above bossTopY - pad under downward sepOffsetY rebound and upward Boss targetEntityY shifts', () => {
    const ex = 270.37;
    const er = 42;
    const failures: string[] = [];

    // 1. Direct update() downward rawY rebound on an overhead slot (prevY <= bossTopY + 1e-4):
    //    bossSlot spawns overhead on Boss (ex, 240.13, r=42) under top=126 (minY=150) at y=168.13.
    //    An upper blocker at minY=150 pushes bossSlot down to y~177.4 (sepOffsetY > 0). After
    //    setBounds(top=144 -> minY=168), shifting Boss upward by -12px via syncTargetPositions
    //    clamps startY at minY=168 while y moves to ~170.8 (still strictly <= newBossTopY=174.93).
    //    On the next update(16.67), rawY = startY - rise + sepOffsetY rebounds DOWNWARD to ~177 > 174.93!
    {
      let bossY = 240.13;
      const initBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 126,
        bottom: 820,
        orientation: 'vertical',
      };
      const pool = new DamageNumberPool(
        { handoffEnabled: true, jitterX: 0, jitterY: 0 },
        20264231,
        initBounds,
      );
      const bossSlot = pool.spawn({
        x: ex,
        y: bossY,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        targetId: 'boss-top-rebound',
        entityX: ex,
        entityY: bossY,
        entityRadius: er,
        revealDelayMs: 0,
      });
      const halfH = bossSlot.boxHeight * 0.5;
      expect(bossSlot.y).toBeCloseTo(168.13, 1);

      // Reveal upper pin at minY=150 to push bossSlot down into positive sepOffsetY while staying overhead
      pool.spawn({
        x: ex + 120,
        y: 420,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        targetId: 'upper-pin-rebound',
        revealDelayMs: 1,
      });
      pool.syncTargetPositions((id) => {
        if (id === 'upper-pin-rebound') return { x: ex, y: 150 };
        if (id === 'boss-top-rebound') return { x: ex, y: bossY };
        return null;
      });
      pool.update(2);
      const afterPush = pool.getActiveView().find((it) => it.id === bossSlot.id)!;
      expect(afterPush).toBeDefined();
      expect(afterPush.y).toBeGreaterThan(174);
      expect(afterPush.y).toBeLessThanOrEqual(bossY - er - halfH + 1e-4);

      // Move upper-pin below minY=168 and sideways before raising ceiling so setBounds topLift === 0
      pool.syncTargetPositions((id) =>
        id === 'upper-pin-rebound' ? { x: ex + 160, y: 260 } : null,
      );

      // Raise ceiling to minY=168 (below bossSlot.y=177.4, right at startY=168.13)
      const tighterBounds: RenderRoadBounds = {
        left: 50,
        right: 490,
        top: 144,
        bottom: 820,
        orientation: 'vertical',
      };
      pool.setBounds(tighterBounds);

      // Shift Boss upward by -16px: startY clamps at minY=168 (+8.67px) while y moves -8.8px to ~168.6
      // (strictly <= newBossTopY - pad = 170.43). The next update() computes rawY ~ 173.8 > 170.93!
      bossY -= 16;
      pool.syncTargetPositions((id) =>
        id === 'boss-top-rebound' ? { x: ex, y: bossY } : null,
      );
      const newBossTopY = bossY - er - halfH;

      let prevY = pool.getActiveView().find((it) => it.id === bossSlot.id)!.y;
      expect(prevY).toBeLessThanOrEqual(newBossTopY - BOSS_CROWN_CLAMP_PAD_PX + 1e-4);
      for (let f = 0; f < 18; f += 1) {
        pool.update(16.67);
        const live = pool.getActiveView().find((it) => it.id === bossSlot.id);
        if (!live) {
          break;
        }
        assertInsideBounds(live, tighterBounds, `R42-3 rebound f=${f}`);
        if (
          strictlyOverlapsBossBody(live, ex, bossY, er) ||
          live.y > newBossTopY - BOSS_CROWN_CLAMP_PAD_PX + 1e-4
        ) {
          failures.push(
            `rebound f=${f}: y=${live.y.toFixed(3)} > paddedTopY=${(newBossTopY - BOSS_CROWN_CLAMP_PAD_PX).toFixed(3)} (bossTopY=${newBossTopY.toFixed(3)}, strictOverlap=${strictlyOverlapsBossBody(live, ex, bossY, er)})`,
          );
          break;
        }
        if (f > 0 && live.y - prevY > 0.05) {
          failures.push(
            `rebound f=${f}: downward jitter prevY=${prevY.toFixed(3)} -> curY=${live.y.toFixed(3)}`,
          );
          break;
        }
        prevY = live.y;
      }
    }

    // 2. Continuous upward Boss targetEntityY shifts (-18px/frame x 5 frames) overtaking overhead slot
    {
      let bossY = 280.13;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264232,
        TOP_66_BOUNDS,
      );
      const bossSlot = pool.spawn({
        x: ex,
        y: bossY,
        damage: 40,
        isCrit: false,
        armorMitigated: true,
        targetId: 'boss-upward-march',
        entityX: ex,
        entityY: bossY,
        entityRadius: er,
        revealDelayMs: 0,
      });
      const halfH = bossSlot.boxHeight * 0.5;
      for (let f = 0; f < 15; f += 1) {
        if (f < 5) {
          bossY -= 18;
          pool.syncTargetPositions((id) =>
            id === 'boss-upward-march' ? { x: ex, y: bossY } : null,
          );
        }
        pool.update(16.67);
        const live = pool.getActiveView().find((it) => it.id === bossSlot.id);
        if (!live) {
          break;
        }
        assertInsideBounds(live, TOP_66_BOUNDS, `R42-3 upward f=${f}`);
        const curBossTopY = bossY - er - halfH;
        if (
          strictlyOverlapsBossBody(live, ex, bossY, er) ||
          live.y > curBossTopY - BOSS_CROWN_CLAMP_PAD_PX + 1e-4
        ) {
          failures.push(
            `upward f=${f}: y=${live.y.toFixed(3)} > paddedTopY=${(curBossTopY - BOSS_CROWN_CLAMP_PAD_PX).toFixed(3)} (curBossTopY=${curBossTopY.toFixed(3)}, strictOverlap=${strictlyOverlapsBossBody(live, ex, bossY, er)})`,
          );
          break;
        }
      }
    }

    expect(
      failures,
      `R42-D5(B)-3 top-side hold failed (${failures.length} failure(s)): ${failures.join('; ')}`,
    ).toEqual([]);
  });
});
