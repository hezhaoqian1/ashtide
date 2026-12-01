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

const TOP_140_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 140,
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

function buildBossBurstHits(
  entityX: number,
  entityY: number,
  entityRadius: number,
  opts?: {
    readonly isCrit?: boolean;
    readonly armorMitigated?: boolean;
    readonly totalDamage?: number;
    readonly count?: number;
    readonly targetId?: string;
  },
): DamageNumberSpawnParams[] {
  const count = opts?.count ?? 6;
  const totalDamage = opts?.totalDamage ?? 178;
  const isCrit = opts?.isCrit ?? false;
  const armorMitigated = opts?.armorMitigated ?? false;
  const targetId = opts?.targetId ?? 'tidebringer-riftwall';
  const baseDmg = Math.floor(totalDamage / count);
  const rem = totalDamage - baseDmg * count;
  const hits: DamageNumberSpawnParams[] = [];
  for (let i = 0; i < count; i += 1) {
    hits.push({
      x: entityX + (i % 2 === 0 ? -4 : 4),
      y: entityY - entityRadius * 0.35 + (i % 3) * 3,
      damage: baseDmg + (i < rem ? 1 : 0),
      isCrit,
      armorMitigated,
      targetId,
      entityX,
      entityY,
      entityRadius,
    });
  }
  return hits;
}

describe('R33-B DamageNumbers 2-Pass setBounds & Top-Edge Boss Dodge Audit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R35-6a] setBounds(top=66 -> top=140) 2-pass: p1 over (270,155,r=18) dodges onto newly-opened shoulder after p2/p3 shift down (0 face overlap, 0 popup overlap)', () => {
    // 1. 4-popup runtime repro: p2 & p3 occupy p1's shoulders pre-shift and p4 occupies below-feet pre-shift.
    //    Single-pass setBounds rejected ALL 5 candidates against stale pre-shift coords and left p1 dead on
    //    the enemy face at (270, 164) even though p2/p3/p4 immediately shifted down to y=212..257!
    const fullPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261230,
      TOP_66_BOUNDS,
    );
    const p1Full = fullPool.spawn({
      x: 270,
      y: 155,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-top-mob',
      entityX: 270,
      entityY: 155,
      entityRadius: 18,
    });
    const p2Full = fullPool.spawn({
      x: 324,
      y: 203,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-right-below',
      entityX: 324,
      entityY: 203,
      entityRadius: 18,
    });
    const p3Full = fullPool.spawn({
      x: 216,
      y: 203,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-left-below',
      entityX: 216,
      entityY: 203,
      entityRadius: 18,
    });
    const p4Full = fullPool.spawn({
      x: 270,
      y: 248,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-center-below',
      entityX: 270,
      entityY: 248,
      entityRadius: 18,
    });
    expect(p1Full.y).toBeCloseTo(107, 1);
    expect(p2Full.y).toBeCloseTo(155, 1);
    expect(p3Full.y).toBeCloseTo(155, 1);
    expect(p4Full.y).toBeCloseTo(200, 1);

    fullPool.setBounds(TOP_140_BOUNDS);
    const fullView = fullPool.getActiveView();
    expect(countDamageNumberOverlaps(fullView)).toBe(0);
    const p1AfterFull = fullView.find((it) => it.id === p1Full.id);
    expect(p1AfterFull).toBeDefined();
    assertInsideBounds(p1AfterFull!, TOP_140_BOUNDS, 'R35-6a full repro p1');
    expect(
      overlapsEntityCore(p1AfterFull!, 270, 155, 18),
      `R35-6a full repro: p1 (${p1AfterFull!.x.toFixed(1)}, ${p1AfterFull!.y.toFixed(1)}) must dodge onto newly-opened shoulder instead of landing on enemy face (270, 155, r=18)`,
    ).toBe(false);
    // Must land on the newly-opened right shoulder (~324.2, 164), NOT fall back onto face or below-feet
    expect(p1AfterFull!.x).toBeGreaterThan(270 + 18 + p1AfterFull!.boxWidth * 0.5 - 1e-4);
    expect(p1AfterFull!.y).toBeCloseTo(164, 1);

    // 2. 3-popup repro (p1 + p2 + p3 only): single-pass falsely rejected BOTH shoulders and dropped p1 to
    //    below-feet (270, 197) with crushed 2px risePx even though both shoulders shifted down to y=212.
    const trioPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261231,
      TOP_66_BOUNDS,
    );
    const p1Trio = trioPool.spawn({
      x: 270,
      y: 155,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-trio-top',
      entityX: 270,
      entityY: 155,
      entityRadius: 18,
    });
    trioPool.spawn({
      x: 324,
      y: 203,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-trio-r',
      entityX: 324,
      entityY: 203,
      entityRadius: 18,
    });
    trioPool.spawn({
      x: 216,
      y: 203,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35-trio-l',
      entityX: 216,
      entityY: 203,
      entityRadius: 18,
    });

    trioPool.setBounds(TOP_140_BOUNDS);
    const trioView = trioPool.getActiveView();
    expect(countDamageNumberOverlaps(trioView)).toBe(0);
    const p1AfterTrio = trioView.find((it) => it.id === p1Trio.id);
    expect(p1AfterTrio).toBeDefined();
    assertInsideBounds(p1AfterTrio!, TOP_140_BOUNDS, 'R35-6a trio p1');
    expect(overlapsEntityCore(p1AfterTrio!, 270, 155, 18)).toBe(false);
    expect(
      p1AfterTrio!.x,
      `R35-6a trio: p1 (${p1AfterTrio!.x.toFixed(1)}, ${p1AfterTrio!.y.toFixed(1)}) must take newly-opened right shoulder instead of dropping below-feet`,
    ).toBeGreaterThan(270 + 18 + p1AfterTrio!.boxWidth * 0.5 - 1e-4);
    expect(p1AfterTrio!.y).toBeCloseTo(164, 1);
  });

  it('[R35-6b] unrevealed pending slot (revealDelayMs > 0) on preferred shoulder must NOT block a revealed slot from taking that shoulder during setBounds()', () => {
    const pool = new DamageNumberPool(
      { handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261232,
      TOP_66_BOUNDS,
    );

    // Revealed slot p1 above (270, 155, r=18) -> lands at (270, 107)
    const p1 = pool.spawn({
      x: 270,
      y: 155,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35b-revealed',
      entityX: 270,
      entityY: 155,
      entityRadius: 18,
      revealDelayMs: 0,
    });
    expect(p1.x).toBeCloseTo(270, 1);
    expect(p1.y).toBeCloseTo(107, 1);

    // Unrevealed pending slot sitting at (324, 108) -> Pass 1 shifts it to (324, 165), dead on p1's
    // preferred right shoulder (324.2, 164). Because it is invisible (revealDelayMs > 0), it MUST NOT
    // block revealed p1 from claiming its preferred right shoulder!
    pool.spawn({
      x: 324,
      y: 156,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35b-pending-shoulder',
      entityX: 324,
      entityY: 156,
      entityRadius: 18,
      revealDelayMs: 80,
    });
    expect(pool.getPendingCount()).toBe(1);

    pool.setBounds(TOP_140_BOUNDS);
    const revealedView = pool.getActiveView();
    expect(revealedView).toHaveLength(1);
    const p1After = revealedView[0]!;
    assertInsideBounds(p1After, TOP_140_BOUNDS, 'R35-6b revealed p1');
    expect(overlapsEntityCore(p1After, 270, 155, 18)).toBe(false);
    expect(
      p1After.x,
      `R35-6b: revealed p1 (${p1After.x.toFixed(1)}, ${p1After.y.toFixed(1)}) must claim preferred RIGHT shoulder (~324.2) unimpeded by invisible pending slot`,
    ).toBeGreaterThan(270 + 18 + p1After.boxWidth * 0.5 - 1e-4);

    // When the pending slot eventually reveals, collision resolution separates cleanly with 0 overlaps
    pool.update(90);
    const afterRevealView = pool.getActiveView();
    expect(afterRevealView).toHaveLength(2);
    expect(countDamageNumberOverlaps(afterRevealView)).toBe(0);
    for (const item of afterRevealView) {
      assertInsideBounds(item, TOP_140_BOUNDS, `R35-6b post-reveal id=${item.id}`);
    }

    // 2. Direct single-shoulder pending blocker (no entityAnchor so Pass 1 keeps it strictly on p1's
    //    preferred right shoulder ~329, 165): revealed p1 must STILL claim preferred RIGHT shoulder
    //    instead of getting deflected to the opposite left shoulder!
    const singlePendPool = new DamageNumberPool(
      { handoffEnabled: true, jitterX: 0, jitterY: 0 },
      20261235,
      TOP_66_BOUNDS,
    );
    singlePendPool.spawn({
      x: 270,
      y: 155,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35b2-revealed',
      entityX: 270,
      entityY: 155,
      entityRadius: 18,
      revealDelayMs: 0,
    });
    singlePendPool.spawn({
      x: 329,
      y: 108,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      revealDelayMs: 80,
    });
    singlePendPool.setBounds(TOP_140_BOUNDS);
    const singleView = singlePendPool.getActiveView();
    expect(singleView).toHaveLength(1);
    expect(overlapsEntityCore(singleView[0]!, 270, 155, 18)).toBe(false);
    expect(
      singleView[0]!.x,
      `R35-6b direct shoulder blocker: revealed p1 (${singleView[0]!.x.toFixed(1)}, ${singleView[0]!.y.toFixed(1)}) must claim preferred RIGHT shoulder instead of deflecting left`,
    ).toBeGreaterThan(270 + 18 + singleView[0]!.boxWidth * 0.5 - 1e-4);
  });

  it('[R35-6c] mid-flight ageMs=200ms 2-pass setBounds() maintains <= 4px next-frame Y continuity and 0 overlaps for both newly-opened shoulder and below-feet dodges', () => {
    // 1. Mid-flight 2-pass shoulder dodge: at ageMs=200ms p1 has risen to y≈90.9 above (270, 172, r=18)
    //    while p2/p3 sit on its shoulders at y≈151.9 and p4 sits below-feet at y≈196.9.
    //    Pass 1 shifts p1->164, p2/p3->212, p4->257, opening shoulderY=165.7 (212-165.7=46.3 >= 44)!
    const shoulderPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261233,
      TOP_66_BOUNDS,
    );
    const p1 = shoulderPool.spawn({
      x: 270,
      y: 172,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-top',
      entityX: 270,
      entityY: 172,
      entityRadius: 18,
    });
    shoulderPool.spawn({
      x: 324,
      y: 233,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-r',
      entityX: 324,
      entityY: 233,
      entityRadius: 18,
    });
    shoulderPool.spawn({
      x: 216,
      y: 233,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-l',
      entityX: 216,
      entityY: 233,
      entityRadius: 18,
    });
    shoulderPool.spawn({
      x: 270,
      y: 278,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-b',
      entityX: 270,
      entityY: 278,
      entityRadius: 18,
    });

    shoulderPool.update(200);
    expect(countDamageNumberOverlaps(shoulderPool.getActiveView())).toBe(0);

    shoulderPool.setBounds(TOP_140_BOUNDS);
    const postBoundsView = shoulderPool.getActiveView();
    expect(countDamageNumberOverlaps(postBoundsView)).toBe(0);
    const p1Post = postBoundsView.find((it) => it.id === p1.id);
    expect(p1Post).toBeDefined();
    assertInsideBounds(p1Post!, TOP_140_BOUNDS, 'R35-6c shoulder post-setBounds');
    expect(overlapsEntityCore(p1Post!, 270, 172, 18)).toBe(false);
    expect(p1Post!.x).toBeGreaterThan(270 + 18 + p1Post!.boxWidth * 0.5 - 1e-4);

    let prevY = p1Post!.y;
    for (let f = 0; f < 16; f += 1) {
      shoulderPool.update(16.67);
      const view = shoulderPool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === p1.id);
      if (live) {
        expect(
          Math.abs(live.y - prevY),
          `R35-6c shoulder frame=${f}: next-frame Y jump must stay <= 4px (prev=${prevY.toFixed(2)}, cur=${live.y.toFixed(2)})`,
        ).toBeLessThanOrEqual(4);
        assertInsideBounds(live, TOP_140_BOUNDS, `R35-6c shoulder frame=${f}`);
        expect(overlapsEntityCore(live, 270, 172, 18)).toBe(false);
        prevY = live.y;
      }
    }

    // 2. Mid-flight 2-pass below-feet dodge: both shoulders stay occupied AFTER Pass 1 (blockers at
    //    x=335 & x=205 shift to y=212, within reqY=44 of shoulderY=178.7), so pMid dodges below feet
    //    at ageMs=200ms with startY rise compensation -> <= 4px next-frame Y delta and 0 overlaps
    const belowPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261234,
      TOP_66_BOUNDS,
    );
    const pMid = belowPool.spawn({
      x: 270,
      y: 185,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-mid-center',
      entityX: 270,
      entityY: 185,
      entityRadius: 18,
    });
    // Shoulder blockers shift to y=212 in Pass 1 (212 - 178.7 = 33.3 < reqY=44) without triggering their own dodge
    belowPool.spawn({
      x: 335,
      y: 260,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-mid-r',
      entityX: 335,
      entityY: 260,
      entityRadius: 18,
    });
    belowPool.spawn({
      x: 205,
      y: 260,
      damage: 17,
      isCrit: false,
      armorMitigated: false,
      targetId: 'r35c-mid-l',
      entityX: 205,
      entityY: 260,
      entityRadius: 18,
    });

    belowPool.update(200);
    expect(countDamageNumberOverlaps(belowPool.getActiveView())).toBe(0);

    belowPool.setBounds(TOP_140_BOUNDS);
    const belowPostView = belowPool.getActiveView();
    expect(countDamageNumberOverlaps(belowPostView)).toBe(0);
    const pMidPost = belowPostView.find((it) => it.id === pMid.id);
    expect(pMidPost).toBeDefined();
    assertInsideBounds(pMidPost!, TOP_140_BOUNDS, 'R35-6c below post-setBounds');
    expect(overlapsEntityCore(pMidPost!, 270, 185, 18)).toBe(false);
    expect(pMidPost!.y).toBeGreaterThan(185 + 18);

    let prevBelowY = pMidPost!.y;
    for (let f = 0; f < 16; f += 1) {
      belowPool.update(16.67);
      const view = belowPool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === pMid.id);
      if (live) {
        expect(
          Math.abs(live.y - prevBelowY),
          `R35-6c below-feet frame=${f}: next-frame Y jump must stay <= 4px (prev=${prevBelowY.toFixed(2)}, cur=${live.y.toFixed(2)})`,
        ).toBeLessThanOrEqual(4);
        assertInsideBounds(live, TOP_140_BOUNDS, `R35-6c below frame=${f}`);
        expect(overlapsEntityCore(live, 270, 185, 18)).toBe(false);
        prevBelowY = live.y;
      }
    }
  });

  it('[R33-B-Boss] aggregated 178×6 multi-hit popup on top-edge large-radius Boss (270,200..215,r=42) dodges Boss forehead onto clear shoulder under bounds.top=114 & 134, with & without Boss corridor', () => {
    const agg = new DenseDamageAggregator();
    const corrMinX = 212;
    const corrMaxX = 328;
    const corrMaxY = 584;

    // 1. Verify DenseDamageAggregator preserves entityX/entityY/entityRadius on same-Boss 6-hit merge
    const bossNormalHits = buildBossBurstHits(270, 200, 42, { totalDamage: 178, count: 6 });
    const aggNormal = agg.aggregateBatch(bossNormalHits, 0);
    expect(aggNormal).toHaveLength(1);
    expect(aggNormal[0]!.damage).toBe(178);
    expect(aggNormal[0]!.badgeSuffix).toBe('×6');
    expect(aggNormal[0]!.entityX).toBe(270);
    expect(aggNormal[0]!.entityY).toBe(200);
    expect(aggNormal[0]!.entityRadius).toBe(42);

    // 2. Fresh aggregated 178×6 (normal, armored, crit) on Boss (270, 200, r=42) under top=114 & top=134 (no corridor)
    const tiers: readonly { readonly label: string; readonly isCrit: boolean; readonly armorMitigated: boolean }[] = [
      { label: 'normal', isCrit: false, armorMitigated: false },
      { label: 'armored', isCrit: false, armorMitigated: true },
      { label: 'crit', isCrit: true, armorMitigated: false },
    ];
    for (const bounds of [TOP_114_BOUNDS, TOP_134_BOUNDS]) {
      for (const tierSpec of tiers) {
        const pool = new DamageNumberPool({ handoffEnabled: false }, 20261240, bounds);
        const batch = agg.aggregateBatch(
          buildBossBurstHits(270, 200, 42, {
            totalDamage: 178,
            count: 6,
            isCrit: tierSpec.isCrit,
            armorMitigated: tierSpec.armorMitigated,
          }),
          0,
        );
        pool.spawnBatch(batch);
        const view = pool.getActiveView();
        expect(view).toHaveLength(1);
        const item = view[0]!;
        expect(item.text).toContain('178×6');
        assertInsideBounds(item, bounds, `boss top=${bounds.top} ${tierSpec.label}`);
        expect(
          overlapsEntityCore(item, 270, 200, 42),
          `boss top=${bounds.top} ${tierSpec.label}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must not land on Boss forehead`,
        ).toBe(false);
        if (bounds.top === 134 || tierSpec.isCrit) {
          expect(
            Math.abs(item.x - 270),
            `boss top=${bounds.top} ${tierSpec.label}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must dodge onto Boss shoulder`,
          ).toBeGreaterThanOrEqual(42 + item.boxWidth * 0.5 - 1e-4);
        }
      }
    }

    // 3. Boss centered at (270, 200, r=42) WITH active Boss corridor [212, 328, maxY=584] under top=134:
    //    Both normal 178×6 and crit 178×6 must clear Boss forehead AND corridor AND take the Boss's upper shoulder
    //    (not drop below feet just because natural shoulder inner edge 322 clipped corridor 328 by 6px!)
    for (const isCrit of [false, true]) {
      const corrPool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261241,
        TOP_134_BOUNDS,
      );
      corrPool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
      const batch = agg.aggregateBatch(
        buildBossBurstHits(270, 200, 42, { totalDamage: 178, count: 6, isCrit }),
        0,
      );
      corrPool.spawnBatch(batch);
      const view = corrPool.getActiveView();
      expect(view).toHaveLength(1);
      const item = view[0]!;
      assertInsideBounds(item, TOP_134_BOUNDS, `boss corridor isCrit=${isCrit}`);
      expect(overlapsCorridor(item, corrMinX, corrMaxX, corrMaxY)).toBe(false);
      expect(overlapsEntityCore(item, 270, 200, 42)).toBe(false);
      expect(
        item.y,
        `boss corridor isCrit=${isCrit}: popup (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) should sit beside Boss upper shoulder (y < 235), not dropped below feet`,
      ).toBeLessThan(235);
      expect(Math.abs(item.x - 270)).toBeGreaterThanOrEqual(42 + item.boxWidth * 0.5 - 1e-4);
    }
  });

  it('[R33-B-Boss-Overhead] aggregated 178×6 on Boss (270,215,r=42) under bounds.top=114 never steps downward onto Boss forehead when overhead is occupied, during 3-hit combo, on setBounds(114->134), or for ultra-wide crits', () => {
    const agg = new DenseDamageAggregator();

    // 4. Overhead-occupied Boss burst under bounds.top=114 at (270, 215, r=42):
    //    Even when baseAnchorY (143) >= minY (138) and existing popups occupy the overhead row
    //    (center 270,143 + flanking escorts at 390,143 & 150,143), an incoming aggregated 178×6 MUST NOT
    //    step downward onto the Boss forehead (y ≈ 178..180) when Boss shoulders are open!
    const occOverheadPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261242,
      TOP_114_BOUNDS,
    );
    // Existing popups occupying the overhead row above the Boss (y=143)
    occOverheadPool.spawn({
      x: 270,
      y: 215,
      damage: 30,
      isCrit: false,
      armorMitigated: false,
      targetId: 'escort-overhead-c',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    occOverheadPool.spawn({
      x: 390,
      y: 215,
      damage: 30,
      isCrit: false,
      armorMitigated: false,
      targetId: 'escort-overhead-r',
      entityX: 390,
      entityY: 215,
      entityRadius: 42,
    });
    occOverheadPool.spawn({
      x: 150,
      y: 215,
      damage: 30,
      isCrit: false,
      armorMitigated: false,
      targetId: 'escort-overhead-l',
      entityX: 150,
      entityY: 215,
      entityRadius: 42,
    });
    const occBatch = agg.aggregateBatch(
      buildBossBurstHits(270, 215, 42, { totalDamage: 178, count: 6, targetId: 'tidebringer-riftwall' }),
      3,
    );
    occOverheadPool.spawnBatch(occBatch);
    const occView = occOverheadPool.getActiveView();
    expect(occView).toHaveLength(4);
    expect(countDamageNumberOverlaps(occView)).toBe(0);
    const bossPopup = occView.find((it) => it.text === '178×6');
    expect(bossPopup).toBeDefined();
    assertInsideBounds(bossPopup!, TOP_114_BOUNDS, 'boss overhead-occupied 178×6');
    expect(
      overlapsEntityCore(bossPopup!, 270, 215, 42),
      `boss overhead-occupied 178×6 (${bossPopup!.x.toFixed(1)}, ${bossPopup!.y.toFixed(1)}) must not step down onto Boss forehead at (270, 215, r=42)`,
    ).toBe(false);

    // 5. Same-Boss 3-hit rapid combo under top=114 at (270, 215, r=42):
    //    Third aggregated 178×6 must not reverse into Boss forehead
    const comboBossPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261243,
      TOP_114_BOUNDS,
    );
    comboBossPool.spawn({
      x: 270,
      y: 215,
      damage: 30,
      isCrit: false,
      armorMitigated: false,
      targetId: 'tidebringer-riftwall',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    comboBossPool.spawn({
      x: 270,
      y: 215,
      damage: 178,
      isCrit: false,
      armorMitigated: false,
      badgeSuffix: '×6',
      targetId: 'tidebringer-riftwall',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    const comboHit3 = comboBossPool.spawn({
      x: 270,
      y: 215,
      damage: 178,
      isCrit: false,
      armorMitigated: false,
      badgeSuffix: '×6',
      targetId: 'tidebringer-riftwall',
      entityX: 270,
      entityY: 215,
      entityRadius: 42,
    });
    const comboView = comboBossPool.getActiveView();
    expect(comboView).toHaveLength(3);
    expect(countDamageNumberOverlaps(comboView)).toBe(0);
    const liveHit3 = comboView.find((it) => it.id === comboHit3.id)!;
    assertInsideBounds(liveHit3, TOP_114_BOUNDS, 'boss combo hit3');
    expect(
      overlapsEntityCore(liveHit3, 270, 215, 42),
      `boss combo hit3 (${liveHit3.x.toFixed(1)}, ${liveHit3.y.toFixed(1)}) must stay clear of Boss forehead`,
    ).toBe(false);

    // 6. setBounds(top=114 -> top=134) tightening while 178×6 is genuinely overhead on Boss (270, 215, r=42):
    //    Starts overhead at (270, 143) under top=114, then top=134 lifts to y=158 which exercises grazesBossCrown
    //    and dodges cleanly onto Boss shoulder (not below feet).
    const tightenBossPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261244,
      TOP_114_BOUNDS,
    );
    const tightenBatch = agg.aggregateBatch(
      buildBossBurstHits(270, 215, 42, { totalDamage: 178, count: 6 }),
      0,
    );
    tightenBossPool.spawnBatch(tightenBatch);
    const preTightenView = tightenBossPool.getActiveView();
    expect(preTightenView).toHaveLength(1);
    const pre = preTightenView[0]!;
    expect(
      Math.abs(pre.x - 270),
      `boss setBounds pre: (${pre.x.toFixed(1)}, ${pre.y.toFixed(1)}) must start overhead before setBounds`,
    ).toBeLessThan(2);
    expect(
      pre.y,
      `boss setBounds pre: (${pre.x.toFixed(1)}, ${pre.y.toFixed(1)}) must start overhead (y < 150) before setBounds`,
    ).toBeLessThan(150);

    tightenBossPool.setBounds(TOP_134_BOUNDS);
    const tightenView = tightenBossPool.getActiveView();
    expect(tightenView).toHaveLength(1);
    const post = tightenView[0]!;
    assertInsideBounds(post, TOP_134_BOUNDS, 'boss setBounds 114->134');
    expect(overlapsEntityCore(post, 270, 215, 42)).toBe(false);
    expect(
      Math.abs(post.x - 270),
      `boss setBounds post: (${post.x.toFixed(1)}, ${post.y.toFixed(1)}) must dodge onto Boss shoulder`,
    ).toBeGreaterThanOrEqual(42 * ENTITY_CORE_RATIO + post.boxWidth * 0.5 - 1e-4);
    expect(
      post.y,
      `boss setBounds post: (${post.x.toFixed(1)}, ${post.y.toFixed(1)}) must remain beside Boss shoulder (y < 235)`,
    ).toBeLessThan(235);

    // 7. Ultra-wide aggregated Boss crit (1780×6, r=42 and r=52) under top=134:
    //    Clears Boss core without falling onto Boss forehead or clipping walls;
    //    at r=42 it specifically proves wall-hug shoulder placement (y < 235), not belowFeetY.
    for (const bossR of [42, 52]) {
      const widePool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20261245 + bossR,
        TOP_134_BOUNDS,
      );
      const wideBatch = agg.aggregateBatch(
        buildBossBurstHits(270, 200, bossR, { totalDamage: 1780, count: 6, isCrit: true }),
        0,
      );
      widePool.spawnBatch(wideBatch);
      const wideView = widePool.getActiveView();
      expect(wideView).toHaveLength(1);
      assertInsideBounds(wideView[0]!, TOP_134_BOUNDS, `boss ultra-wide crit r=${bossR}`);
      expect(
        overlapsEntityCore(wideView[0]!, 270, 200, bossR),
        `boss ultra-wide crit r=${bossR}: (${wideView[0]!.x.toFixed(1)}, ${wideView[0]!.y.toFixed(1)}) must clear Boss core`,
      ).toBe(false);
      if (bossR === 42) {
        expect(
          wideView[0]!.y,
          `boss ultra-wide crit r=42: (${wideView[0]!.x.toFixed(1)}, ${wideView[0]!.y.toFixed(1)}) must use wall-hug shoulder (y < 235), not drop to belowFeetY`,
        ).toBeLessThan(235);
        expect(
          Math.abs(wideView[0]!.x - 270),
          `boss ultra-wide crit r=42: (${wideView[0]!.x.toFixed(1)}, ${wideView[0]!.y.toFixed(1)}) must clear Boss core horizontally on wall-hug shoulder`,
        ).toBeGreaterThanOrEqual(bossR * ENTITY_CORE_RATIO + wideView[0]!.boxWidth * 0.5 - 1e-4);
      }
    }
  });

  it('[R33-B-R2-F1a] spawn wall-hug shoulder (pi=6,7) never teleports to far road wall when natural tight shoulders fit inside safeRect', () => {
    // 1. Spawn test: Boss at (350, 200, r=42) under TOP_134_BOUNDS (left=50, right=490) with both
    //    natural shoulders occupied at (275, 185) & (425, 185) and belowFeetY open.
    const spawnPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261301,
      TOP_134_BOUNDS,
    );
    const leftOcc = spawnPool.spawn({
      x: 275,
      y: 233,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-spawn-left-occ',
      entityX: 275,
      entityY: 233,
      entityRadius: 18,
    });
    const rightOcc = spawnPool.spawn({
      x: 425,
      y: 233,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-spawn-right-occ',
      entityX: 425,
      entityY: 233,
      entityRadius: 18,
    });
    expect(leftOcc.x).toBeCloseTo(275, 1);
    expect(leftOcc.y).toBeCloseTo(185, 1);
    expect(rightOcc.x).toBeCloseTo(425, 1);
    expect(rightOcc.y).toBeCloseTo(185, 1);

    const bossHit = spawnPool.spawn({
      x: 350,
      y: 200,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-spawn-boss',
      entityX: 350,
      entityY: 200,
      entityRadius: 42,
    });
    const spawnView = spawnPool.getActiveView();
    expect(spawnView).toHaveLength(3);
    expect(countDamageNumberOverlaps(spawnView)).toBe(0);
    const liveBossHit = spawnView.find((it) => it.id === bossHit.id)!;
    assertInsideBounds(liveBossHit, TOP_134_BOUNDS, 'R33-B-R2-F1 spawn boss');
    expect(overlapsEntityCore(liveBossHit, 350, 200, 42)).toBe(false);
    expect(
      Math.abs(liveBossHit.x - 350),
      `R33-B-R2-F1 spawn: popup (${liveBossHit.x.toFixed(1)}, ${liveBossHit.y.toFixed(1)}) must NOT jump to far wall minX=86 when natural tight shoulders fit`,
    ).toBeLessThanOrEqual(145);
  });

  it('[R33-B-R2-F1b] mid-flight setBounds() wall-hug shoulder (case 6/7) never teleports ~270px to far road wall when natural tight shoulders fit', () => {
    // 2. Mid-flight setBounds() test: Boss popup starts overhead at (350, 143) on Boss (350, 215, r=42)
    //    under TOP_114_BOUNDS with neighbor popups at (275, 200) & (425, 200).
    //    setBounds(TOP_134_BOUNDS) must NOT teleport ~270px to far wall x=86!
    const sbPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20261302,
      TOP_114_BOUNDS,
    );
    const bossOverhead = sbPool.spawn({
      x: 350,
      y: 215,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-sb-boss',
      entityX: 350,
      entityY: 215,
      entityRadius: 42,
    });
    const sbLeftOcc = sbPool.spawn({
      x: 275,
      y: 248,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-sb-left-occ',
      entityX: 275,
      entityY: 248,
      entityRadius: 18,
    });
    const sbRightOcc = sbPool.spawn({
      x: 425,
      y: 248,
      damage: 48,
      isCrit: false,
      armorMitigated: false,
      targetId: 'f1-sb-right-occ',
      entityX: 425,
      entityY: 248,
      entityRadius: 18,
    });
    expect(bossOverhead.x).toBeCloseTo(350, 1);
    expect(bossOverhead.y).toBeCloseTo(143, 1);
    expect(sbLeftOcc.x).toBeCloseTo(275, 1);
    expect(sbLeftOcc.y).toBeCloseTo(200, 1);
    expect(sbRightOcc.x).toBeCloseTo(425, 1);
    expect(sbRightOcc.y).toBeCloseTo(200, 1);

    sbPool.setBounds(TOP_134_BOUNDS);
    const sbView = sbPool.getActiveView();
    expect(sbView).toHaveLength(3);
    expect(countDamageNumberOverlaps(sbView)).toBe(0);
    const after = sbView.find((it) => it.id === bossOverhead.id)!;
    assertInsideBounds(after, TOP_134_BOUNDS, 'R33-B-R2-F1 setBounds boss');
    expect(overlapsEntityCore(after, 350, 215, 42)).toBe(false);
    expect(
      Math.hypot(after.x - 350, after.y - 143),
      `R33-B-R2-F1 setBounds: popup moved from (350, 143) to (${after.x.toFixed(1)}, ${after.y.toFixed(1)}); must stay <= 145px (no far-wall teleport to x=86)`,
    ).toBeLessThanOrEqual(145);
  });

  it('[R33-B-R2-F2] upper shoulder row (row=1) stays locally bounded above mid-road Boss instead of teleporting ~400px upward to minY=90', () => {
    // Mid-road Boss (270, 500, r=42) under TOP_66_BOUNDS (minY=90) with both row=0 shoulders
    // occupied at (190, 485) & (350, 485). A chained combo popup whose diagonal climbs into the
    // Boss body enters tryPickEntityDodgePocket() and spills to row=1; it must stay local
    // (|y - 500| <= 130) instead of teleporting ~410px upward to minY=90!
    for (const spec of [
      { label: 'aggregated 178×6', damage: 178, badgeSuffix: '×6' as string | undefined, seed: 20261310 },
      { label: 'normal 48', damage: 48, badgeSuffix: undefined, seed: 20261311 },
    ]) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        spec.seed,
        TOP_66_BOUNDS,
      );
      const occL = pool.spawn({
        x: 190,
        y: 533,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: 'f2-occ-l',
        entityX: 190,
        entityY: 533,
        entityRadius: 18,
      });
      const occR = pool.spawn({
        x: 350,
        y: 533,
        damage: 48,
        isCrit: false,
        armorMitigated: false,
        targetId: 'f2-occ-r',
        entityX: 350,
        entityY: 533,
        entityRadius: 18,
      });
      expect(occL.x).toBeCloseTo(190, 1);
      expect(occL.y).toBeCloseTo(485, 1);
      expect(occR.x).toBeCloseTo(350, 1);
      expect(occR.y).toBeCloseTo(485, 1);

      // Anchor combo chain below Boss feet so hit 2 climbs straight into Boss body and enters tryPickEntityDodgePocket()
      pool.spawn({
        x: 270,
        y: 550,
        damage: 30,
        isCrit: false,
        armorMitigated: false,
        targetId: 'f2-mid-boss',
      });

      const popup = pool.spawn({
        x: 270,
        y: 500,
        damage: spec.damage,
        isCrit: false,
        armorMitigated: false,
        badgeSuffix: spec.badgeSuffix,
        targetId: 'f2-mid-boss',
        entityX: 270,
        entityY: 500,
        entityRadius: 42,
      });
      const view = pool.getActiveView();
      expect(view).toHaveLength(4);
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const live = view.find((it) => it.id === popup.id)!;
      assertInsideBounds(live, TOP_66_BOUNDS, `R33-B-R2-F2 ${spec.label}`);
      expect(overlapsEntityCore(live, 270, 500, 42)).toBe(false);
      expect(
        Math.abs(live.y - 500),
        `R33-B-R2-F2 ${spec.label}: popup (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must stay local to Boss y=500 (|y-500| <= 130), never teleporting to minY=90`,
      ).toBeLessThanOrEqual(130);
      expect(
        Math.abs(live.x - 270),
        `R33-B-R2-F2 ${spec.label}: popup (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must stay local horizontally (|x-270| <= 145)`,
      ).toBeLessThanOrEqual(145);
    }
  });

  it('[R33-B-R2-F3] mid-road untargeted crit with default jitterY=10 stays overhead across 30 seeds instead of jumping sideways to shoulder', () => {
    for (let s = 0; s < 30; s += 1) {
      const pool = new DamageNumberPool(
        { handoffEnabled: false },
        20261320 + s,
        TOP_66_BOUNDS,
      );
      const item = pool.spawn({
        x: 270,
        y: 400,
        damage: 96,
        isCrit: true,
        armorMitigated: false,
        targetId: undefined,
        entityX: 270,
        entityY: 400,
        entityRadius: 16,
      });
      assertInsideBounds(item, TOP_66_BOUNDS, `R33-B-R2-F3 seed=${s}`);
      expect(overlapsEntityCore(item, 270, 400, 16)).toBe(false);
      expect(
        item.y,
        `R33-B-R2-F3 seed=${s}: crit (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must stay overhead above enemy (y < 384)`,
      ).toBeLessThan(400 - 16);
      expect(
        Math.abs(item.x - 270),
        `R33-B-R2-F3 seed=${s}: crit (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) must stay overhead (|x - 270| <= 25) instead of jumping sideways to shoulder`,
      ).toBeLessThanOrEqual(25);
    }
  });

  it('[R33-B-ZeroGC] zero Array.prototype.{filter,map,slice,sort} calls and identical getActiveView() reference across repeated 2-pass setBounds() + spawnBatch() + update() frames', () => {
    const pool = new DamageNumberPool({ handoffEnabled: true }, 20261250, TOP_66_BOUNDS);
    const agg = new DenseDamageAggregator();
    pool.setCorridorExclusion(212, 328, 584);

    // Warm up internal scratch/view pools
    const warmBatch: DamageNumberSpawnParams[] = [
      { x: 270, y: 155, damage: 17, isCrit: false, armorMitigated: false, targetId: 'z1', entityX: 270, entityY: 155, entityRadius: 18, revealDelayMs: 0 },
      { x: 324, y: 203, damage: 17, isCrit: false, armorMitigated: false, targetId: 'z2', entityX: 324, entityY: 203, entityRadius: 18, revealDelayMs: 0 },
      { x: 216, y: 203, damage: 17, isCrit: false, armorMitigated: false, targetId: 'z3', entityX: 216, entityY: 203, entityRadius: 18, revealDelayMs: 0 },
      { x: 270, y: 248, damage: 17, isCrit: false, armorMitigated: false, targetId: 'z4', entityX: 270, entityY: 248, entityRadius: 18, revealDelayMs: 40 },
    ];
    pool.spawnBatch(warmBatch);
    const warmView = pool.getActiveView();
    expect(warmView.length).toBeGreaterThanOrEqual(3);

    const bossHotHits = buildBossBurstHits(270, 200, 42, { totalDamage: 178, count: 6 });
    const bossHotAgg = agg.aggregateBatch(bossHotHits, 3);
    pool.spawnBatch(bossHotAgg);
    pool.update(16.67);
    const stableView = pool.getActiveView();
    expect(stableView).toBe(warmView);

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let f = 0; f < 30; f += 1) {
      if (f % 10 === 2) {
        pool.setBounds(TOP_140_BOUNDS);
      } else if (f % 10 === 6) {
        pool.setBounds(TOP_66_BOUNDS);
      }
      if (f % 7 === 0) {
        const flushed = agg.aggregateBatch(bossHotHits, pool.getActiveCount());
        pool.spawnBatch(flushed);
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
});
