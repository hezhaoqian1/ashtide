import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  DenseDamageAggregator,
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

const TOP_134_BOUNDS: RenderRoadBounds = {
  left: 50,
  right: 490,
  top: 134,
  bottom: 820,
  orientation: 'vertical',
};

const BOSS_CROWN_WIDTH_RATIO = 0.9;
const BOSS_SILHOUETTE_BOTTOM_RATIO = 0.85;
const ENTITY_CORE_RATIO = 0.72;

function overlapsBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const bossHalfX = bossRadius * BOSS_CROWN_WIDTH_RATIO;
  const bossTopY = bossY - bossRadius;
  const bossBottomY = bossY + bossRadius * BOSS_SILHOUETTE_BOTTOM_RATIO;
  return (
    Math.abs(item.x - bossX) < halfW + bossHalfX - 1e-4 &&
    item.y + halfH > bossTopY + 1e-4 &&
    item.y - halfH < bossBottomY - 1e-4
  );
}

function strictlyOverlapsBossSilhouette(
  item: DamageNumberItem,
  bossX: number,
  bossY: number,
  bossRadius: number,
): boolean {
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  const bossHalfX = bossRadius * BOSS_CROWN_WIDTH_RATIO;
  const bossTopY = bossY - bossRadius;
  const bossBottomY = bossY + bossRadius * BOSS_SILHOUETTE_BOTTOM_RATIO;
  return (
    Math.abs(item.x - bossX) < halfW + bossHalfX &&
    item.y + halfH > bossTopY &&
    item.y - halfH < bossBottomY
  );
}

function grazesBossForehead(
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

function assertInsideBounds(
  item: DamageNumberItem,
  bounds: RenderRoadBounds,
  label: string,
): void {
  expect(Number.isFinite(item.x), `${label}: x must be finite`).toBe(true);
  expect(Number.isFinite(item.y), `${label}: y must be finite`).toBe(true);
  expect(Number.isFinite(item.alpha), `${label}: alpha must be finite`).toBe(true);
  expect(Number.isFinite(item.scale), `${label}: scale must be finite`).toBe(true);
  const halfW = item.boxWidth * 0.5;
  const halfH = item.boxHeight * 0.5;
  expect(
    item.x - halfW,
    `${label}: left edge (${(item.x - halfW).toFixed(2)}) must stay >= ${bounds.left}`,
  ).toBeGreaterThanOrEqual(bounds.left - 1e-4);
  expect(
    item.x + halfW,
    `${label}: right edge (${(item.x + halfW).toFixed(2)}) must stay <= ${bounds.right}`,
  ).toBeLessThanOrEqual(bounds.right + 1e-4);
  expect(
    item.y - halfH,
    `${label}: top edge (${(item.y - halfH).toFixed(2)}) must stay >= ${bounds.top}`,
  ).toBeGreaterThanOrEqual(bounds.top - 1e-4);
  expect(
    item.y + halfH,
    `${label}: bottom edge (${(item.y + halfH).toFixed(2)}) must stay <= ${bounds.bottom}`,
  ).toBeLessThanOrEqual(bounds.bottom + 1e-4);
}

interface TierSample {
  readonly label: string;
  readonly damage: number;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly badgeSuffix?: string;
}

const TIER_SAMPLES: readonly TierSample[] = [
  { label: 'normal-42', damage: 42, isCrit: false, armorMitigated: false },
  { label: 'armored-28', damage: 28, isCrit: false, armorMitigated: true },
  { label: 'crit-118', damage: 118, isCrit: true, armorMitigated: false },
  { label: 'normal-64x2', damage: 64, isCrit: false, armorMitigated: false, badgeSuffix: '×2' },
];

describe('R40-E Boss-Flank Escort Damage-Number Silhouette Dodge Audit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('[R40-E1 · Flank Positions & 650ms Flight] left/right/upper/lower flank escorts around Boss (r=36, 44 across left/center/right highway) achieve 0 silhouette grazes, 0 overlaps, and outward drift across full 650ms flight', () => {
    const bossConfigs = [
      { label: 'center-r36', bx: 270, by: 270, br: 36 },
      { label: 'center-r44', bx: 270, by: 280, br: 44 },
      { label: 'left-r36', bx: 185, by: 265, br: 36 },
      { label: 'left-r44', bx: 190, by: 275, br: 44 },
      { label: 'right-r36', bx: 355, by: 265, br: 36 },
      { label: 'right-r44', bx: 350, by: 275, br: 44 },
    ] as const;

    const flankSpecs = [
      { name: 'left-flank', dxRatio: -1.15, dyOff: 18, expectedSide: -1 as const },
      { name: 'right-flank', dxRatio: 1.15, dyOff: 18, expectedSide: 1 as const },
      { name: 'upper-left-flank', dxRatio: -0.95, dyOff: -6, expectedSide: -1 as const },
      { name: 'upper-right-flank', dxRatio: 0.95, dyOff: -6, expectedSide: 1 as const },
      { name: 'lower-left-flank', dxRatio: -0.95, dyOff: 58, expectedSide: -1 as const },
      { name: 'lower-right-flank', dxRatio: 0.95, dyOff: 58, expectedSide: 1 as const },
    ] as const;

    let totalSamplesChecked = 0;
    let totalSilhouetteGrazes = 0;
    let totalStrictOverlaps = 0;
    let totalInwardDrifts = 0;
    let firstFailure = '';

    for (const bounds of [TOP_66_BOUNDS, TOP_134_BOUNDS]) {
      for (const boss of bossConfigs) {
        for (const flank of flankSpecs) {
          for (const sample of TIER_SAMPLES) {
            const pool = new DamageNumberPool(
              { handoffEnabled: false },
              20264001 + boss.bx * 7 + boss.br * 13 + sample.damage,
              bounds,
            );
            pool.setBossSilhouetteExclusion(boss.bx, boss.by, boss.br);

            const ex = boss.bx + flank.dxRatio * boss.br;
            const ey = boss.by + flank.dyOff;
            const spawned = pool.spawn({
              x: ex,
              y: ey,
              damage: sample.damage,
              isCrit: sample.isCrit,
              armorMitigated: sample.armorMitigated,
              badgeSuffix: sample.badgeSuffix,
              targetId: `escort-${boss.label}-${flank.name}`,
              entityX: ex,
              entityY: ey,
              entityRadius: 14,
            });

            assertInsideBounds(
              spawned,
              bounds,
              `R40-E1 spawn ${boss.label} ${flank.name} ${sample.label}`,
            );
            totalSamplesChecked += 1;

            if (overlapsBossSilhouette(spawned, boss.bx, boss.by, boss.br)) {
              totalSilhouetteGrazes += 1;
              if (!firstFailure) {
                firstFailure = `spawn graze ${boss.label} ${flank.name} ${sample.label} top=${bounds.top}: pos=(${spawned.x.toFixed(2)}, ${spawned.y.toFixed(2)}) box=${spawned.boxWidth.toFixed(1)}x${spawned.boxHeight.toFixed(1)} boss=(${boss.bx},${boss.by},r=${boss.br})`;
              }
            }
            if (strictlyOverlapsBossSilhouette(spawned, boss.bx, boss.by, boss.br)) {
              totalStrictOverlaps += 1;
              if (!firstFailure) {
                firstFailure = `spawn strict ${boss.label} ${flank.name} ${sample.label} top=${bounds.top}: pos=(${spawned.x.toFixed(2)}, ${spawned.y.toFixed(2)})`;
              }
            }

            const spawnX = spawned.x;
            let lastLiveX = spawnX;
            let prevX = spawnX;
            // Full 650ms flight (39 frames x 16.67ms = 650.13ms)
            for (let f = 0; f < 39; f += 1) {
              pool.update(16.67);
              const view = pool.getActiveView();
              expect(
                countDamageNumberOverlaps(view),
                `R40-E1 ${boss.label} ${flank.name} ${sample.label} f=${f} overlaps`,
              ).toBe(0);
              const live = view.find((it) => it.id === spawned.id);
              if (!live) {
                break;
              }
              assertInsideBounds(
                live,
                bounds,
                `R40-E1 flight ${boss.label} ${flank.name} ${sample.label} f=${f}`,
              );
              totalSamplesChecked += 1;
              if (overlapsBossSilhouette(live, boss.bx, boss.by, boss.br)) {
                totalSilhouetteGrazes += 1;
                if (!firstFailure) {
                  firstFailure = `flight graze f=${f} ${boss.label} ${flank.name} ${sample.label}: pos=(${live.x.toFixed(2)}, ${live.y.toFixed(2)}) boss=(${boss.bx},${boss.by},r=${boss.br})`;
                }
              }
              if (strictlyOverlapsBossSilhouette(live, boss.bx, boss.by, boss.br)) {
                totalStrictOverlaps += 1;
                if (!firstFailure) {
                  firstFailure = `flight strict f=${f} ${boss.label} ${flank.name} ${sample.label}: pos=(${live.x.toFixed(2)}, ${live.y.toFixed(2)})`;
                }
              }
              // Outward drift check on open flanks: never drift inward toward Boss center!
              const landedSide = spawnX < boss.bx ? -1 : 1;
              if (landedSide === -1 && live.x > prevX + 1e-3) {
                totalInwardDrifts += 1;
                if (!firstFailure) {
                  firstFailure = `inward drift left f=${f} ${boss.label} ${flank.name} ${sample.label}: prevX=${prevX.toFixed(2)} -> x=${live.x.toFixed(2)} (bossX=${boss.bx})`;
                }
              } else if (landedSide === 1 && live.x < prevX - 1e-3) {
                totalInwardDrifts += 1;
                if (!firstFailure) {
                  firstFailure = `inward drift right f=${f} ${boss.label} ${flank.name} ${sample.label}: prevX=${prevX.toFixed(2)} -> x=${live.x.toFixed(2)} (bossX=${boss.bx})`;
                }
              }
              prevX = live.x;
              lastLiveX = live.x;
            }

            // On center Boss (both flanks wide open), escort must drift strictly outward from Boss center
            if (boss.bx === 270 && Math.abs(spawnX - boss.bx) > 1) {
              const outwardDelta =
                flank.expectedSide === -1 ? spawnX - lastLiveX : lastLiveX - spawnX;
              if (outwardDelta <= 0.1) {
                totalInwardDrifts += 1;
                if (!firstFailure) {
                  firstFailure = `no outward drift center ${boss.label} ${flank.name} ${sample.label}: spawnX=${spawnX.toFixed(2)} -> lastX=${lastLiveX.toFixed(2)} (expectedSide=${flank.expectedSide})`;
                }
              }
            }
          }
        }
      }
    }

    expect(
      totalSilhouetteGrazes,
      `R40-E1 flank escorts grazed Boss silhouette ${totalSilhouetteGrazes}/${totalSamplesChecked} times. First: ${firstFailure}`,
    ).toBe(0);
    expect(
      totalStrictOverlaps,
      `R40-E1 flank escorts strictly overlapped Boss silhouette ${totalStrictOverlaps}/${totalSamplesChecked} times. First: ${firstFailure}`,
    ).toBe(0);
    expect(
      totalInwardDrifts,
      `R40-E1 flank escorts drifted inward toward Boss ${totalInwardDrifts} times. First: ${firstFailure}`,
    ).toBe(0);
  });

  it('[R40-E2 · High-Density Stress] Boss + 8 flanking escorts rapid-fire (normal/armored/crit) + moving Boss & escorts achieve 0 Boss silhouette grazes, 0 Boss forehead grazes, 0 overlaps, and 0 NaN/OOB', () => {
    const escortOffsets = [
      { id: 'esc-L1', dx: -48, dy: 0, r: 14 },
      { id: 'esc-R1', dx: 48, dy: 0, r: 14 },
      { id: 'esc-UL', dx: -42, dy: -26, r: 13 },
      { id: 'esc-UR', dx: 42, dy: -26, r: 13 },
      { id: 'esc-LL', dx: -46, dy: 42, r: 15 },
      { id: 'esc-LR', dx: 46, dy: 42, r: 15 },
      { id: 'esc-L2', dx: -68, dy: 16, r: 12 },
      { id: 'esc-R2', dx: 68, dy: 16, r: 12 },
    ] as const;

    let totalEscortChecks = 0;
    let totalEscortGrazes = 0;
    let totalBossChecks = 0;
    let totalBossGrazes = 0;
    let firstEscortFailure = '';
    let firstBossFailure = '';

    for (const bossRadius of [36, 44] as const) {
      for (const handoffEnabled of [false, true] as const) {
        const pool = new DamageNumberPool(
          { maxActive: 64, handoffEnabled },
          20264020 + bossRadius * 11 + (handoffEnabled ? 97 : 0),
          TOP_134_BOUNDS,
        );

        let bossX = 270;
        let bossY = 250;
        const escortPos = new Map<string, { x: number; y: number }>();
        for (const e of escortOffsets) {
          escortPos.set(e.id, { x: bossX + e.dx, y: bossY + e.dy });
        }

        pool.setBossSilhouetteExclusion(bossX, bossY, bossRadius);

        for (let frame = 0; frame < 60; frame += 1) {
          // Realistic Boss downward march (~72 px/s) + escort flock weaving around Boss flanks
          bossX = 270;
          bossY = 240 + frame * 1.2;
          for (let ei = 0; ei < escortOffsets.length; ei += 1) {
            const e = escortOffsets[ei]!;
            const wobbleX = Math.cos(frame * 0.16 + ei) * 8;
            const wobbleY = Math.sin(frame * 0.14 + ei) * 6;
            escortPos.set(e.id, { x: bossX + e.dx + wobbleX, y: bossY + e.dy + wobbleY });
          }

          pool.setBossSilhouetteExclusion(bossX, bossY, bossRadius);
          pool.syncTargetPositions((targetId) => {
            if (targetId === 'boss-stress') {
              return { x: bossX, y: bossY };
            }
            return escortPos.get(targetId) ?? null;
          });

          // Rapid-fire hits on Boss AND 2 flanking escorts every 4 frames (cycling all 8 escorts & all 3 tiers)
          if (frame % 4 === 0) {
            const burstIdx = frame / 4;
            const bossSample = TIER_SAMPLES[burstIdx % TIER_SAMPLES.length]!;
            pool.spawn({
              x: bossX,
              y: bossY,
              damage: bossSample.damage,
              isCrit: bossSample.isCrit,
              armorMitigated: bossSample.armorMitigated,
              badgeSuffix: bossSample.badgeSuffix,
              targetId: 'boss-stress',
              entityX: bossX,
              entityY: bossY,
              entityRadius: bossRadius,
              revealDelayMs: handoffEnabled ? (bossSample.isCrit ? 32 : 18) : 0,
            });

            for (let k = 0; k < 2; k += 1) {
              const esc = escortOffsets[(burstIdx * 2 + k) % escortOffsets.length]!;
              const pos = escortPos.get(esc.id)!;
              const escSample = TIER_SAMPLES[(burstIdx + k + 1) % TIER_SAMPLES.length]!;
              pool.spawn({
                x: pos.x,
                y: pos.y,
                damage: escSample.damage,
                isCrit: escSample.isCrit,
                armorMitigated: escSample.armorMitigated,
                badgeSuffix: escSample.badgeSuffix,
                targetId: esc.id,
                entityX: pos.x,
                entityY: pos.y,
                entityRadius: esc.r,
                revealDelayMs: handoffEnabled ? (escSample.isCrit ? 32 : 18) : 0,
              });
            }
          }

          pool.update(16.67);
          const view = pool.getActiveView();
          expect(
            countDamageNumberOverlaps(view),
            `R40-E2 r=${bossRadius} handoff=${handoffEnabled} frame=${frame} active=${view.length} overlaps`,
          ).toBe(0);

          for (const item of view) {
            assertInsideBounds(
              item,
              TOP_134_BOUNDS,
              `R40-E2 r=${bossRadius} handoff=${handoffEnabled} frame=${frame} id=${item.id}`,
            );
            if (item.targetId === 'boss-stress') {
              totalBossChecks += 1;
              if (grazesBossForehead(item, bossX, bossY, bossRadius)) {
                totalBossGrazes += 1;
                if (!firstBossFailure) {
                  firstBossFailure = `Boss forehead graze r=${bossRadius} handoff=${handoffEnabled} frame=${frame} id=${item.id} age=${item.ageMs.toFixed(0)} "${item.text}" pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(0)}x${item.boxHeight.toFixed(0)} boss=(${bossX.toFixed(1)}, ${bossY.toFixed(1)})`;
                }
              }
            } else {
              totalEscortChecks += 1;
              if (overlapsBossSilhouette(item, bossX, bossY, bossRadius)) {
                totalEscortGrazes += 1;
                if (!firstEscortFailure) {
                  firstEscortFailure = `Escort silhouette graze r=${bossRadius} handoff=${handoffEnabled} frame=${frame} active=${view.length} id=${item.id} age=${item.ageMs.toFixed(0)} target=${item.targetId} "${item.text}" pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) box=${item.boxWidth.toFixed(1)}x${item.boxHeight.toFixed(1)} boss=(${bossX.toFixed(1)}, ${bossY.toFixed(1)}, r=${bossRadius})`;
                }
              }
            }
          }
        }
      }
    }

    // Full-pipeline DenseDamageAggregator + spawnBatch extreme barrage (Boss + all 8 flanking escorts hit every 2 frames)
    {
      const agg = new DenseDamageAggregator();
      const pool = new DamageNumberPool({ maxActive: 64, handoffEnabled: true }, 20264029, TOP_134_BOUNDS);
      const bossRadius = 44;
      let bossX = 270;
      let bossY = 250;
      const escortPos = new Map<string, { x: number; y: number }>();
      for (const e of escortOffsets) {
        escortPos.set(e.id, { x: bossX + e.dx, y: bossY + e.dy });
      }
      pool.setBossSilhouetteExclusion(bossX, bossY, bossRadius);

      for (let frame = 0; frame < 60; frame += 1) {
        bossX = 270;
        bossY = 250 + frame * 1.1;
        for (let ei = 0; ei < escortOffsets.length; ei += 1) {
          const e = escortOffsets[ei]!;
          escortPos.set(e.id, {
            x: bossX + e.dx + Math.cos(frame * 0.18 + ei) * 8,
            y: bossY + e.dy + Math.sin(frame * 0.16 + ei) * 6,
          });
        }
        pool.setBossSilhouetteExclusion(bossX, bossY, bossRadius);
        pool.syncTargetPositions((id) =>
          id === 'boss-agg' ? { x: bossX, y: bossY } : (escortPos.get(id) ?? null),
        );

        if (frame % 2 === 0) {
          const bSample = TIER_SAMPLES[(frame >> 1) % TIER_SAMPLES.length]!;
          agg.enqueue({
            x: bossX,
            y: bossY,
            damage: bSample.damage,
            isCrit: bSample.isCrit,
            armorMitigated: bSample.armorMitigated,
            targetId: 'boss-agg',
            entityX: bossX,
            entityY: bossY,
            entityRadius: bossRadius,
            revealDelayMs: bSample.isCrit ? 32 : 18,
          });
          for (let ei = 0; ei < escortOffsets.length; ei += 1) {
            const esc = escortOffsets[ei]!;
            const pos = escortPos.get(esc.id)!;
            const s = TIER_SAMPLES[(frame + ei) % TIER_SAMPLES.length]!;
            agg.enqueue({
              x: pos.x,
              y: pos.y,
              damage: s.damage,
              isCrit: s.isCrit,
              armorMitigated: s.armorMitigated,
              targetId: esc.id,
              entityX: pos.x,
              entityY: pos.y,
              entityRadius: esc.r,
              revealDelayMs: s.isCrit ? 32 : 18,
            });
          }
        }
        const batch = agg.flush(16.67, pool.getActiveCount() + pool.getPendingCount());
        if (batch.length > 0) {
          pool.spawnBatch(batch, true);
        }

        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R40-E2 agg frame=${frame} overlaps`).toBe(0);
        for (const item of view) {
          assertInsideBounds(item, TOP_134_BOUNDS, `R40-E2 agg frame=${frame} id=${item.id}`);
          if (item.targetId === 'boss-agg') {
            totalBossChecks += 1;
            if (grazesBossForehead(item, bossX, bossY, bossRadius)) {
              totalBossGrazes += 1;
              if (!firstBossFailure) {
                firstBossFailure = `agg Boss graze frame=${frame} id=${item.id} "${item.text}" pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)})`;
              }
            }
          } else {
            totalEscortChecks += 1;
            if (overlapsBossSilhouette(item, bossX, bossY, bossRadius)) {
              totalEscortGrazes += 1;
              if (!firstEscortFailure) {
                firstEscortFailure = `agg Escort graze frame=${frame} id=${item.id} "${item.text}" pos=(${item.x.toFixed(1)}, ${item.y.toFixed(1)}) boss=(${bossX.toFixed(1)}, ${bossY.toFixed(1)})`;
              }
            }
          }
        }
      }
    }

    expect(totalEscortChecks).toBeGreaterThan(200);
    expect(totalBossChecks).toBeGreaterThan(100);
    expect(
      totalEscortGrazes,
      `R40-E2 high-density escort grazes: ${totalEscortGrazes}/${totalEscortChecks}. First: ${firstEscortFailure}`,
    ).toBe(0);
    expect(
      totalBossGrazes,
      `R40-E2 high-density Boss forehead grazes: ${totalBossGrazes}/${totalBossChecks}. First: ${firstBossFailure}`,
    ).toBe(0);
  });

  it('[R40-E3 · Guardrail Squeeze & Live Boss Deflection] Boss hugging left/right guardrail squeezes escort cleanly to open flank or above/below crown, and moving Boss smoothly deflects nearby escort slots without jitter', () => {
    // 3a. Guardrail-squeezed escorts on BOTH left and right walls under TOP_66 and TOP_134
    const wallCases = [
      { label: 'left-wall-top66', bounds: TOP_66_BOUNDS, bx: 96, by: 250, br: 44, ex: 64, ey: 262 },
      { label: 'left-wall-top134', bounds: TOP_134_BOUNDS, bx: 96, by: 204, br: 44, ex: 64, ey: 222 },
      { label: 'right-wall-top66', bounds: TOP_66_BOUNDS, bx: 444, by: 250, br: 44, ex: 476, ey: 262 },
      { label: 'right-wall-top134', bounds: TOP_134_BOUNDS, bx: 444, by: 204, br: 44, ex: 476, ey: 222 },
    ] as const;

    for (const wc of wallCases) {
      for (const sample of TIER_SAMPLES) {
        const pool = new DamageNumberPool(
          { handoffEnabled: false },
          20264030 + wc.bx + sample.damage,
          wc.bounds,
        );
        pool.setBossSilhouetteExclusion(wc.bx, wc.by, wc.br);
        const item = pool.spawn({
          x: wc.ex,
          y: wc.ey,
          damage: sample.damage,
          isCrit: sample.isCrit,
          armorMitigated: sample.armorMitigated,
          badgeSuffix: sample.badgeSuffix,
          targetId: `wall-escort-${wc.label}`,
          entityX: wc.ex,
          entityY: wc.ey,
          entityRadius: 14,
        });
        assertInsideBounds(item, wc.bounds, `R40-E3a spawn ${wc.label} ${sample.label}`);
        expect(
          overlapsBossSilhouette(item, wc.bx, wc.by, wc.br),
          `R40-E3a spawn ${wc.label} ${sample.label}: (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) overlapped guardrail-hugging Boss`,
        ).toBe(false);

        for (let f = 0; f < 39; f += 1) {
          pool.update(16.67);
          const view = pool.getActiveView();
          expect(countDamageNumberOverlaps(view)).toBe(0);
          const live = view.find((it) => it.id === item.id);
          if (!live) {
            break;
          }
          assertInsideBounds(live, wc.bounds, `R40-E3a flight ${wc.label} ${sample.label} f=${f}`);
          expect(
            overlapsBossSilhouette(live, wc.bx, wc.by, wc.br),
            `R40-E3a flight ${wc.label} ${sample.label} f=${f}: (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) overlapped Boss`,
          ).toBe(false);
        }
      }
    }

    // 3b. Dynamic Boss marching downward/sideways into already-flying escort slots + escort walking into Boss
    {
      let bossX = 270;
      let bossY = 230;
      const bossR = 42;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264035,
        TOP_66_BOUNDS,
      );
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

      // Spawn escorts cleanly on left flank, right flank, and directly below Boss feet
      let leftEscortX = 195;
      const belowEscort = pool.spawn({
        x: 270,
        y: 332,
        damage: 45,
        isCrit: false,
        armorMitigated: false,
        targetId: 'esc-below',
        entityX: 270,
        entityY: 332,
        entityRadius: 14,
      });
      const leftEscort = pool.spawn({
        x: leftEscortX,
        y: 265,
        damage: 45,
        isCrit: false,
        armorMitigated: false,
        targetId: 'esc-walk-in',
        entityX: leftEscortX,
        entityY: 265,
        entityRadius: 14,
      });
      expect(overlapsBossSilhouette(belowEscort, bossX, bossY, bossR)).toBe(false);
      expect(overlapsBossSilhouette(leftEscort, bossX, bossY, bossR)).toBe(false);

      // Boss marches downward (+4px/frame) AND sways laterally into flanking escort popups while
      // left escort walks rightward (+5px/frame) straight toward Boss!
      for (let f = 0; f < 18; f += 1) {
        bossX = 270 + Math.sin(f * 0.32) * 32;
        bossY += 4;
        leftEscortX += 5;
        pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
        pool.syncTargetPositions((id) =>
          id === 'esc-walk-in' ? { x: leftEscortX, y: 265 } : null,
        );
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R40-E3b f=${f} overlaps`).toBe(0);
        for (const item of view) {
          assertInsideBounds(item, TOP_66_BOUNDS, `R40-E3b f=${f} id=${item.id}`);
          expect(
            overlapsBossSilhouette(item, bossX, bossY, bossR),
            `R40-E3b f=${f} id=${item.id} (${item.x.toFixed(1)}, ${item.y.toFixed(1)}) breached moving Boss (${bossX.toFixed(1)}, ${bossY.toFixed(1)}, r=${bossR})`,
          ).toBe(false);
        }
      }
    }

    // 3c. Mid-flight activation on a SINGLE existing escort slot (must not be skipped by activeLen < 2)
    {
      const singlePool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264036,
        TOP_66_BOUNDS,
      );
      const item = singlePool.spawn({
        x: 270,
        y: 264,
        damage: 50,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 264,
        entityRadius: 14,
      });
      expect(item.x).toBe(270);
      expect(item.y).toBe(220);

      singlePool.setBossSilhouetteExclusion(270, 220, 42);
      const afterView = singlePool.getActiveView();
      expect(afterView).toHaveLength(1);
      assertInsideBounds(afterView[0]!, TOP_66_BOUNDS, 'R40-E3c single evicted');
      expect(
        overlapsBossSilhouette(afterView[0]!, 270, 220, 42),
        `R40-E3c single slot (${afterView[0]!.x.toFixed(1)}, ${afterView[0]!.y.toFixed(1)}) must vacate newly activated Boss silhouette`,
      ).toBe(false);
    }

    // 3d. setBounds(TOP_66 -> TOP_134) ceiling drop pushing overhead escort slot toward Boss silhouette
    {
      const sbPool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264037,
        TOP_66_BOUNDS,
      );
      sbPool.setBossSilhouetteExclusion(270, 210, 42);
      // Escort above Boss crown spawns cleanly at y = 136 (136 + 18 = 154 < 168 = bossTopY)
      const overheadEsc = sbPool.spawn({
        x: 270,
        y: 180,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        targetId: 'esc-overhead-sb',
        entityX: 270,
        entityY: 180,
        entityRadius: 14,
      });
      expect(overlapsBossSilhouette(overheadEsc, 270, 210, 42)).toBe(false);

      // Dropping top ceiling to 134 forces minY = 158 (158 + 18 = 176 > 168 = bossTopY): must dodge cleanly to flank!
      sbPool.setBounds(TOP_134_BOUNDS);
      const view = sbPool.getActiveView();
      expect(view).toHaveLength(1);
      assertInsideBounds(view[0]!, TOP_134_BOUNDS, 'R40-E3d setBounds');
      expect(
        overlapsBossSilhouette(view[0]!, 270, 210, 42),
        `R40-E3d setBounds (${view[0]!.x.toFixed(1)}, ${view[0]!.y.toFixed(1)}) must dodge Boss silhouette`,
      ).toBe(false);
    }
  });

  it('[R40-E4 · API Contracts, Invalid Inputs, clear(), Boss Untouched, Determinism & Zero-GC] satisfies every zero-GC, reset, compatibility, and determinism invariant', () => {
    // 4a. NaN / Infinity / zero / negative radius clears exclusion
    const invalidPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264040,
      TOP_66_BOUNDS,
    );
    const invalidArgs: ReadonlyArray<readonly [number, number, number]> = [
      [Number.NaN, 220, 42],
      [270, Number.NaN, 42],
      [270, 220, Number.NaN],
      [Number.POSITIVE_INFINITY, 220, 42],
      [270, 220, 0],
      [270, 220, -18],
    ];
    for (const [bx, by, br] of invalidArgs) {
      invalidPool.clear();
      invalidPool.setBossSilhouetteExclusion(270, 220, 42);
      invalidPool.setBossSilhouetteExclusion(bx, by, br);
      const unblocked = invalidPool.spawn({
        x: 270,
        y: 264,
        damage: 40,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 264,
        entityRadius: 14,
      });
      expect(unblocked.x, `invalid (${bx},${by},${br}) must clear exclusion`).toBeCloseTo(270, 4);
      expect(unblocked.y, `invalid (${bx},${by},${br}) must clear exclusion`).toBeCloseTo(220, 4);
    }

    // 4b. clear() resets bossSilhouetteActive so stale Boss never deflects after reset
    const clearPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264041,
      TOP_66_BOUNDS,
    );
    clearPool.setBossSilhouetteExclusion(270, 220, 42);
    const deflected = clearPool.spawn({
      x: 270,
      y: 264,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 264,
      entityRadius: 14,
    });
    expect(overlapsBossSilhouette(deflected, 270, 220, 42)).toBe(false);

    clearPool.clear();
    const afterClear = clearPool.spawn({
      x: 270,
      y: 264,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 264,
      entityRadius: 14,
    });
    expect(afterClear.x).toBeCloseTo(270, 4);
    expect(afterClear.y).toBeCloseTo(220, 4);

    // 4c. clearBossSilhouetteExclusion() + 60Hz dirty-check (0 redundant collision re-resolves)
    const dirtyPool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264042,
      TOP_66_BOUNDS,
    );
    dirtyPool.setBossSilhouetteExclusion(270, 220, 42);
    dirtyPool.spawn({
      x: 220,
      y: 245,
      damage: 40,
      isCrit: false,
      armorMitigated: false,
      entityX: 220,
      entityY: 245,
      entityRadius: 14,
    });
    const firstView = dirtyPool.getActiveView();
    const resolveSpy = vi.spyOn(
      dirtyPool as unknown as { resolveActiveCollisions: () => void },
      'resolveActiveCollisions',
    );
    for (let i = 0; i < 60; i += 1) {
      dirtyPool.setBossSilhouetteExclusion(270, 220, 42);
      expect(dirtyPool.getActiveView()).toBe(firstView);
    }
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    dirtyPool.clearBossSilhouetteExclusion();
    dirtyPool.getActiveView();
    resolveSpy.mockClear();
    for (let i = 0; i < 20; i += 1) {
      dirtyPool.clearBossSilhouetteExclusion();
      dirtyPool.getActiveView();
    }
    expect(resolveSpy).toHaveBeenCalledTimes(0);

    // 4d. Boss's own hits (entityRadius >= 30) stay 100% bit-identical whether exclusion is active or not!
    for (const bossR of [36, 44] as const) {
      const baseline = new DamageNumberPool({ handoffEnabled: false }, 20264043 + bossR, TOP_134_BOUNDS);
      const withExcl = new DamageNumberPool({ handoffEnabled: false }, 20264043 + bossR, TOP_134_BOUNDS);
      withExcl.setBossSilhouetteExclusion(270, 210, bossR);

      for (let shot = 0; shot < 10; shot += 1) {
        const s = TIER_SAMPLES[shot % TIER_SAMPLES.length]!;
        const params = {
          x: 270,
          y: 210,
          damage: s.damage,
          isCrit: s.isCrit,
          armorMitigated: s.armorMitigated,
          badgeSuffix: s.badgeSuffix,
          targetId: 'boss-own',
          entityX: 270,
          entityY: 210,
          entityRadius: bossR,
        };
        const a = baseline.spawn(params);
        const b = withExcl.spawn(params);
        expect(b).toEqual(a);
        expect(grazesBossForehead(b, 270, 210, bossR)).toBe(false);
        baseline.update(33.34);
        withExcl.update(33.34);
        expect(withExcl.getActive()).toEqual(baseline.getActive());
      }
    }

    // 4e. Bit-identical determinism across two independent runs with Boss silhouette active
    const runDeterministicTrace = (): string => {
      const p = new DamageNumberPool({ handoffEnabled: true }, 20264045, TOP_134_BOUNDS);
      const lines: string[] = [];
      for (let f = 0; f < 24; f += 1) {
        const bx = 270 + Math.sin(f * 0.2) * 28;
        const by = 240 + f * 2;
        p.setBossSilhouetteExclusion(bx, by, 42);
        if (f % 3 === 0) {
          const s = TIER_SAMPLES[(f / 3) % TIER_SAMPLES.length]!;
          p.spawn({
            x: bx - 44,
            y: by + 16,
            damage: s.damage,
            isCrit: s.isCrit,
            armorMitigated: s.armorMitigated,
            badgeSuffix: s.badgeSuffix,
            targetId: 'det-esc-L',
            entityX: bx - 44,
            entityY: by + 16,
            entityRadius: 14,
            revealDelayMs: 18,
          });
          p.spawn({
            x: bx + 44,
            y: by + 16,
            damage: s.damage,
            isCrit: s.isCrit,
            armorMitigated: s.armorMitigated,
            badgeSuffix: s.badgeSuffix,
            targetId: 'det-esc-R',
            entityX: bx + 44,
            entityY: by + 16,
            entityRadius: 14,
            revealDelayMs: 18,
          });
        }
        p.update(16.67);
        const view = p.getActiveView();
        for (const it of view) {
          lines.push(`${f}:${it.id}:${it.x.toFixed(6)},${it.y.toFixed(6)},${it.alpha.toFixed(6)}`);
        }
      }
      return lines.join('|');
    };
    const traceA = runDeterministicTrace();
    const traceB = runDeterministicTrace();
    expect(traceA.length).toBeGreaterThan(100);
    expect(traceB).toBe(traceA);

    // 4f. Zero-GC hot-path audit: 0 Array.prototype.{filter,map,slice,sort} calls & view identity preserved
    const gcPool = new DamageNumberPool({ handoffEnabled: false }, 20264046, TOP_66_BOUNDS);
    // Warm up activeViewPool capacity before spying
    for (let i = 0; i < 12; i += 1) {
      gcPool.spawn({
        x: 150 + i * 24,
        y: 340,
        damage: 30 + i,
        isCrit: false,
        armorMitigated: false,
      });
    }
    const baseViewRef = gcPool.getActiveView();
    gcPool.clear();

    const filterSpy = vi.spyOn(Array.prototype, 'filter');
    const mapSpy = vi.spyOn(Array.prototype, 'map');
    const sliceSpy = vi.spyOn(Array.prototype, 'slice');
    const sortSpy = vi.spyOn(Array.prototype, 'sort');

    for (let f = 0; f < 60; f += 1) {
      const bx = 270 + Math.sin(f * 0.15) * 20;
      const by = 250 + f * 1.5;
      gcPool.setBossSilhouetteExclusion(bx, by, 42);
      if (f % 4 === 0) {
        gcPool.spawn({
          x: bx - 44,
          y: by + 14,
          damage: 42,
          isCrit: false,
          armorMitigated: false,
          targetId: 'gc-esc-L',
          entityX: bx - 44,
          entityY: by + 14,
          entityRadius: 14,
        });
        gcPool.spawn({
          x: bx + 44,
          y: by + 14,
          damage: 118,
          isCrit: true,
          armorMitigated: false,
          targetId: 'gc-esc-R',
          entityX: bx + 44,
          entityY: by + 14,
          entityRadius: 14,
        });
      }
      gcPool.syncTargetPositions((id) =>
        id === 'gc-esc-L'
          ? { x: bx - 44, y: by + 14 }
          : id === 'gc-esc-R'
            ? { x: bx + 44, y: by + 14 }
            : null,
      );
      gcPool.update(16.67);
      const view = gcPool.getActiveView();
      expect(view).toBe(baseViewRef);
    }
    gcPool.clearBossSilhouetteExclusion();

    expect(filterSpy).toHaveBeenCalledTimes(0);
    expect(mapSpy).toHaveBeenCalledTimes(0);
    expect(sliceSpy).toHaveBeenCalledTimes(0);
    expect(sortSpy).toHaveBeenCalledTimes(0);
  });

  it('[R40-E5a · Simultaneous Corridor + Boss Silhouette Step 1] guards tryRelocateSlotOutOfCorridor Step 1 so non-Boss popups above a Boss below corridorMaxY fall through to flank instead of dropping into Boss silhouette', () => {
    const overlapsCorridorRect = (
      item: DamageNumberItem,
      minX: number,
      maxX: number,
      maxY: number,
    ): boolean => {
      const halfW = item.boxWidth * 0.5;
      const halfH = item.boxHeight * 0.5;
      return (
        item.y - halfH < maxY - 1e-4 &&
        item.x + halfW > minX + 1e-4 &&
        item.x - halfW < maxX - 1e-4
      );
    };

    const corrMinX = 202;
    const corrMaxX = 338;
    const corrMaxY = 260;
    const bossX = 270;
    const bossY = 322; // bossTopY = 280
    const bossR = 42;
    const pool = new DamageNumberPool(
      { handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264051,
      TOP_66_BOUNDS,
    );
    // Spawn popup before corridor activates so its center sits at (270, 259):
    // y=259 >= corrMaxY - 2 (258), y - halfH < 260 (overlaps corridor), y + halfH ~= 277 < 280 (clear of Boss!)
    const item = pool.spawn({
      x: 270,
      y: 303,
      damage: 42,
      isCrit: false,
      armorMitigated: false,
      entityX: 270,
      entityY: 303,
      entityRadius: 14,
    });
    expect(item.y).toBeGreaterThanOrEqual(corrMaxY - 2);
    expect(overlapsBossSilhouette(item, bossX, bossY, bossR)).toBe(false);

    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
    pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);

    const view = pool.getActiveView();
    expect(view).toHaveLength(1);
    const relocated = view[0]!;
    assertInsideBounds(relocated, TOP_66_BOUNDS, 'R40-E5a Step 1');
    expect(
      overlapsCorridorRect(relocated, corrMinX, corrMaxX, corrMaxY),
      `R40-E5a Step 1: (${relocated.x.toFixed(1)}, ${relocated.y.toFixed(1)}) must vacate corridor`,
    ).toBe(false);
    expect(
      overlapsBossSilhouette(relocated, bossX, bossY, bossR),
      `R40-E5a Step 1: (${relocated.x.toFixed(1)}, ${relocated.y.toFixed(1)}) must NOT be pushed down into Boss silhouette`,
    ).toBe(false);
  });

  it('[R40-E5b · Simultaneous Corridor + Boss Silhouette update() belowFloorY & Boss-Inside-Corridor] guards update() belowFloorY hold against Boss silhouette and keeps 0 overlaps across 36 frames with Boss inside corridor', () => {
    const overlapsCorridorRect = (
      item: DamageNumberItem,
      minX: number,
      maxX: number,
      maxY: number,
    ): boolean => {
      const halfW = item.boxWidth * 0.5;
      const halfH = item.boxHeight * 0.5;
      return (
        item.y - halfH < maxY - 1e-4 &&
        item.x + halfW > minX + 1e-4 &&
        item.x - halfW < maxX - 1e-4
      );
    };

    // 5b. Boss right below corridorMaxY -> update() belowFloorY hold MUST NOT shove a rising
    //     already-below-corridor non-Boss popup down into Boss silhouette!
    {
      const corrMinX = 202;
      const corrMaxX = 338;
      const pool = new DamageNumberPool(
        { handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264052,
        TOP_66_BOUNDS,
      );
      // Spawn popup directly at y = corrMaxY + halfH (just below corridor top edge)
      const spawned = pool.spawn({
        x: 270,
        y: 322,
        damage: 42,
        isCrit: false,
        armorMitigated: false,
        entityX: 270,
        entityY: 322,
        entityRadius: 14,
      });
      const halfH = spawned.boxHeight * 0.5;
      // Configure corridorMaxY right at spawned's top edge so prevY - halfH === corrMaxY,
      // and Boss crown top just 0.15px below spawned's bottom edge so belowFloorY = corrMaxY + halfH + 0.5
      // would push bottom edge 0.35px INTO Boss silhouette!
      const exactCorrMaxY = spawned.y - halfH;
      const bossR = 42;
      const bossX = 270;
      const bossY = spawned.y + halfH + 0.15 + bossR;
      expect(overlapsBossSilhouette(spawned, bossX, bossY, bossR)).toBe(false);

      pool.setCorridorExclusion(corrMinX, corrMaxX, exactCorrMaxY);
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      pool.getActiveView();

      const bossEvictSpy = vi.spyOn(
        pool as unknown as { tryRelocateSlotOutOfBossSilhouette: (...args: unknown[]) => boolean },
        'tryRelocateSlotOutOfBossSilhouette',
      );
      pool.update(16.67);
      const afterView = pool.getActiveView();
      expect(afterView).toHaveLength(1);
      const live = afterView[0]!;
      assertInsideBounds(live, TOP_66_BOUNDS, 'R40-E5b update belowFloorY');
      expect(
        bossEvictSpy,
        'R40-E5b: update() belowFloorY hold must NOT push slot into Boss silhouette (triggering Boss eviction)',
      ).toHaveBeenCalledTimes(0);
      expect(
        overlapsCorridorRect(live, corrMinX, corrMaxX, exactCorrMaxY),
        `R40-E5b: (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must remain outside corridor`,
      ).toBe(false);
      expect(
        overlapsBossSilhouette(live, bossX, bossY, bossR),
        `R40-E5b: (${live.x.toFixed(1)}, ${live.y.toFixed(1)}) must remain outside Boss silhouette`,
      ).toBe(false);
    }

    // 5c. Boss actively marching inside active corridor alongside flanking escorts across 36 frames
    {
      const corrMinX = 202;
      const corrMaxX = 338;
      const corrMaxY = 520;
      const bossR = 42;
      let bossY = 210;
      const pool = new DamageNumberPool(
        { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
        20264053,
        TOP_134_BOUNDS,
      );
      pool.setCorridorExclusion(corrMinX, corrMaxX, corrMaxY);
      pool.setBossSilhouetteExclusion(270, bossY, bossR);

      for (let f = 0; f < 36; f += 1) {
        bossY = 210 + f * 2.5;
        pool.setBossSilhouetteExclusion(270, bossY, bossR);
        if (f % 4 === 0) {
          const sample = TIER_SAMPLES[(f >> 2) % TIER_SAMPLES.length]!;
          pool.spawn({
            x: 222,
            y: bossY + 12,
            damage: sample.damage,
            isCrit: sample.isCrit,
            armorMitigated: sample.armorMitigated,
            targetId: 'e5c-left',
            entityX: 222,
            entityY: bossY + 12,
            entityRadius: 14,
          });
          pool.spawn({
            x: 318,
            y: bossY + 12,
            damage: sample.damage,
            isCrit: sample.isCrit,
            armorMitigated: sample.armorMitigated,
            targetId: 'e5c-right',
            entityX: 318,
            entityY: bossY + 12,
            entityRadius: 14,
          });
          pool.spawn({
            x: 270,
            y: corrMaxY + 34,
            damage: 38,
            isCrit: false,
            armorMitigated: false,
            targetId: 'e5c-below',
            entityX: 270,
            entityY: corrMaxY + 34,
            entityRadius: 14,
          });
        }
        pool.update(16.67);
        const view = pool.getActiveView();
        expect(countDamageNumberOverlaps(view), `R40-E5c f=${f} overlaps`).toBe(0);
        for (const it of view) {
          assertInsideBounds(it, TOP_134_BOUNDS, `R40-E5c f=${f} id=${it.id}`);
          expect(
            overlapsCorridorRect(it, corrMinX, corrMaxX, corrMaxY),
            `R40-E5c f=${f} id=${it.id} (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) overlapped corridor`,
          ).toBe(false);
          expect(
            overlapsBossSilhouette(it, 270, bossY, bossR),
            `R40-E5c f=${f} id=${it.id} (${it.x.toFixed(1)}, ${it.y.toFixed(1)}) overlapped Boss inside corridor`,
          ).toBe(false);
        }
      }
    }
  });

  it('[R40-E6a · 60Hz Moving Boss Zero-Waste Fast Path] moving Boss (y += 0.6 for 60 frames) with 32 non-overlapping popups incurs 0 redundant resolveActiveCollisions calls and 0 wasted fillSlotFlightRect calls', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264060,
      TOP_66_BOUNDS,
    );
    let bossY = 180;
    const bossX = 270;
    const bossR = 40;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // Place 32 non-overlapping popups across flanks and lower road (far from Boss path y=180..216)
    const cols = [95, 165, 375, 445];
    for (let row = 0; row < 8; row += 1) {
      const y = 340 + row * 56;
      for (const x of cols) {
        pool.spawn({
          x,
          y,
          damage: 30 + row,
          isCrit: false,
          armorMitigated: false,
        });
      }
    }
    const initialView = pool.getActiveView();
    expect(initialView).toHaveLength(32);
    expect(countDamageNumberOverlaps(initialView)).toBe(0);

    const internals = pool as unknown as {
      resolveActiveCollisions: () => void;
      fillSlotFlightRect: (...args: unknown[]) => unknown;
      relocBackoffFrames: Uint8Array;
    };
    for (let i = 0; i < 32; i += 1) {
      internals.relocBackoffFrames[i] = 5;
    }

    const resolveSpy = vi.spyOn(internals, 'resolveActiveCollisions');
    const rectSpy = vi.spyOn(internals, 'fillSlotFlightRect');

    for (let f = 0; f < 60; f += 1) {
      bossY += 0.6;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      expect(pool.getActiveView()).toBe(initialView);
    }

    expect(resolveSpy).toHaveBeenCalledTimes(0);
    expect(rectSpy).toHaveBeenCalledTimes(0);
    for (let i = 0; i < 32; i += 1) {
      expect(internals.relocBackoffFrames[i]).toBe(5);
    }
  });

  it('[R40-E6b · 60Hz Moving Boss Preserves relocBackoffFrames] moving Boss deflecting a nearby slot never wipes relocBackoffFrames on unrelated active popups', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264061,
      TOP_66_BOUNDS,
    );
    let bossY = 200;
    const bossX = 270;
    const bossR = 40; // bossBottomY = 200 + 34 = 234
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // 28 unrelated non-overlapping popups on flanks/lower road (slots 0..27)
    const cols = [95, 165, 375, 445];
    for (let row = 0; row < 7; row += 1) {
      const y = 390 + row * 56;
      for (const x of cols) {
        pool.spawn({
          x,
          y,
          damage: 40 + row,
          isCrit: false,
          armorMitigated: false,
        });
      }
    }
    // 1 nearby popup right below Boss feet so y += 0.6 displaces it via holdSlotOutsideBossSilhouette (slot 28)
    const feetPopup = pool.spawn({
      x: 270,
      y: 254,
      damage: 55,
      isCrit: false,
      armorMitigated: false,
    });
    expect(overlapsBossSilhouette(feetPopup, bossX, bossY, bossR)).toBe(false);
    pool.getActiveView();

    const internals = pool as unknown as {
      relocBackoffFrames: Uint8Array;
    };
    for (let i = 0; i < 28; i += 1) {
      internals.relocBackoffFrames[i] = 5;
    }

    for (let f = 0; f < 60; f += 1) {
      bossY += 0.6;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view)).toBe(0);
      const liveFeet = view.find((it) => it.id === feetPopup.id);
      expect(liveFeet).toBeDefined();
      expect(overlapsBossSilhouette(liveFeet!, bossX, bossY, bossR)).toBe(false);
    }

    // All 28 unrelated slots MUST keep their relocBackoffFrames intact (never fill(0)-wiped on moving-Boss frames!)
    let preservedCount = 0;
    for (let i = 0; i < 28; i += 1) {
      if (internals.relocBackoffFrames[i] === 5) {
        preservedCount += 1;
      }
    }
    expect(
      preservedCount,
      `moving Boss wiped relocBackoffFrames on ${28 - preservedCount}/28 unrelated slots`,
    ).toBe(28);
  });

  it('[R40-E7a · Saturated 48–64 Popup Boss Barrage Jump Cap] bounds mid-lifetime single-frame jumps <= 145px even when upper road is saturated and bottom road is empty', () => {
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264070,
      TOP_134_BOUNDS,
    );
    let bossX = 270;
    let bossY = 260;
    const bossR = 44;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // Pack 52 non-Boss popups tightly across upper/mid road y=165..465 (leaving y=640..800 wide open > 250px away!)
    for (let row = 0; row < 7; row += 1) {
      const y = 172 + row * 44;
      for (let col = 0; col < 8; col += 1) {
        if (row === 6 && col >= 4) {
          continue;
        }
        const x = 84 + col * 53;
        pool.spawn({
          x,
          y,
          damage: 32 + row * 3 + col,
          isCrit: (row + col) % 7 === 0,
          armorMitigated: (row + col) % 5 === 0,
        });
      }
    }
    // Step 1 frame so all 52 slots become mid-lifetime (ageMs > 0) and settle initial view
    pool.update(16.67);
    const prevPos = new Map<number, { x: number; y: number }>();
    for (const it of pool.getActiveView()) {
      prevPos.set(it.id, { x: it.x, y: it.y });
    }
    expect(prevPos.size).toBeGreaterThanOrEqual(48);

    let maxMidLifetimeJump = 0;
    let worstJumpInfo = '';
    for (let f = 0; f < 24; f += 1) {
      // Boss weaves & marches downward through the saturated upper/mid pack
      bossX = 270 + Math.sin(f * 0.45) * 38;
      bossY = 260 + f * 3.5;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      // Keep active density in 48..64 band
      if (f % 3 === 0) {
        for (let k = 0; k < 2; k += 1) {
          pool.spawn({
            x: bossX + (k === 0 ? -48 : 48),
            y: bossY + 12,
            damage: 48 + f + k,
            isCrit: false,
            armorMitigated: false,
          });
        }
      }
      pool.update(16.67);
      const view = pool.getActiveView();
      expect(countDamageNumberOverlaps(view), `R40-E7a f=${f} active=${view.length} overlaps`).toBe(0);
      for (const it of view) {
        assertInsideBounds(it, TOP_134_BOUNDS, `R40-E7a f=${f} id=${it.id}`);
        const prev = prevPos.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > maxMidLifetimeJump) {
            maxMidLifetimeJump = jump;
            worstJumpInfo = `f=${f} id=${it.id} age=${it.ageMs.toFixed(0)} box=${it.boxWidth.toFixed(0)}x${it.boxHeight.toFixed(0)} (${prev.x.toFixed(1)},${prev.y.toFixed(1)})->(${it.x.toFixed(1)},${it.y.toFixed(1)}) jump=${jump.toFixed(1)}px`;
          }
        }
        prevPos.set(it.id, { x: it.x, y: it.y });
      }
    }

    expect(
      maxMidLifetimeJump,
      `R40-E7a saturated barrage mid-lifetime single-frame jump must stay <= 145px (got ${worstJumpInfo})`,
    ).toBeLessThanOrEqual(145);
  });

  it('[R40-E7b · Saturated 48–64 Popup Boss Barrage Eviction Backoff] bossSilhouetteBackoffFrames + maxBossEvictFails cap throttle Boss-silhouette eviction and prevent frame-to-frame thrashing', () => {
    const compactBounds: RenderRoadBounds = {
      left: 50,
      right: 490,
      top: 220,
      bottom: 560,
      orientation: 'vertical',
    };
    const pool = new DamageNumberPool(
      { maxActive: 64, handoffEnabled: false, jitterX: 0, jitterY: 0 },
      20264071,
      compactBounds,
    );
    let bossY = 380;
    const bossX = 270;
    const bossR = 44;
    pool.setBossSilhouetteExclusion(bossX, bossY, bossR);

    // Fill compact road with 58 popups so flanks around Boss are physically saturated and saturation
    // fallback must place several non-Boss popups over the Boss silhouette to avoid popup overlaps!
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
    // Warmup frame settles saturation and stamps backoff on slots resting inside Boss silhouette
    pool.update(16.67);
    const warmupView = pool.getActiveView();
    expect(warmupView.length).toBeGreaterThanOrEqual(48);
    const prevPos = new Map<number, { x: number; y: number }>();
    let warmupOverlappingBoss = 0;
    for (const it of warmupView) {
      prevPos.set(it.id, { x: it.x, y: it.y });
      if (overlapsBossSilhouette(it, bossX, bossY, bossR)) {
        warmupOverlappingBoss += 1;
      }
    }
    expect(
      warmupOverlappingBoss,
      'R40-E7b precondition: saturated compact road must leave >= 3 non-Boss slots overlapping Boss silhouette',
    ).toBeGreaterThanOrEqual(3);

    const evictSpy = vi.spyOn(
      pool as unknown as { tryRelocateSlotOutOfBossSilhouette: (...args: unknown[]) => boolean },
      'tryRelocateSlotOutOfBossSilhouette',
    );

    let maxPerFrameEvictCalls = 0;
    let totalEvictCalls = 0;
    let maxJump = 0;
    const frames = 20;
    for (let f = 0; f < frames; f += 1) {
      bossY += 0.6;
      pool.setBossSilhouetteExclusion(bossX, bossY, bossR);
      evictSpy.mockClear();
      pool.update(16.67);
      const view = pool.getActiveView();
      const frameCalls = evictSpy.mock.calls.length;
      totalEvictCalls += frameCalls;
      if (frameCalls > maxPerFrameEvictCalls) {
        maxPerFrameEvictCalls = frameCalls;
      }
      for (const it of view) {
        assertInsideBounds(it, compactBounds, `R40-E7b f=${f} id=${it.id}`);
        const prev = prevPos.get(it.id);
        if (prev !== undefined) {
          const jump = Math.hypot(it.x - prev.x, it.y - prev.y);
          if (jump > maxJump) {
            maxJump = jump;
          }
        }
        prevPos.set(it.id, { x: it.x, y: it.y });
      }
    }

    // With 12-frame bossSilhouetteBackoffFrames + maxBossEvictFails=6:
    // - Each frame's failed eviction attempts are strictly capped (<= 6), never scanning all overlapping slots every frame!
    // - Across 20 frames (lifetime >= 520ms > 333ms so no expiry resets), total eviction calls stay throttled vs unthrottled thrashing!
    expect(
      maxPerFrameEvictCalls,
      `R40-E7b per-frame Boss eviction calls (${maxPerFrameEvictCalls}) must be bounded by backoff + fail cap`,
    ).toBeLessThanOrEqual(8);
    expect(
      totalEvictCalls,
      `R40-E7b total Boss eviction calls across ${frames} saturated frames (${totalEvictCalls}) must be throttled by 12-frame backoff (warmupOverlappingBoss=${warmupOverlappingBoss})`,
    ).toBeLessThanOrEqual(Math.max(18, warmupOverlappingBoss * 3));
    expect(
      maxJump,
      `R40-E7b saturated barrage max single-frame jump (${maxJump.toFixed(1)}px) must stay <= 145px`,
    ).toBeLessThanOrEqual(145);
  });
});
