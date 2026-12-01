import {
  BOSS_MIN_COLOSSAL_RADIUS,
  DEFAULT_ASHER_SPEC,
  DEFAULT_TURRET_SPEC,
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
} from './constants.ts';
import { createSimState } from './engine.ts';
import { nextRange } from './rng.ts';
import {
  ARMORED_ASHER_SPEC,
  SPRINTER_ASHER_SPEC,
  spawnAsherFromSpec,
} from './tide.ts';
import type { AsherSpec, SimEvent, SimInput, SimState, TideConfig } from './types.ts';
import { applyUpgradeCard } from './upgrades.ts';

export const DEFAULT_STRESS_ASHER_COUNT = 200;
const MAX_STRESS_WARDENS = 2;

const STRESS_CRAWLER_SPEC: AsherSpec = {
  ...DEFAULT_ASHER_SPEC,
  maxHp: 240,
  speed: 52,
  radius: 17,
};

const STRESS_SPRINTER_SPEC: AsherSpec = {
  ...SPRINTER_ASHER_SPEC,
  maxHp: 130,
  speed: 82,
  radius: 14,
};

const STRESS_ARMORED_SPEC: AsherSpec = {
  ...ARMORED_ASHER_SPEC,
  maxHp: 220,
  maxShield: 90,
  armor: 28,
  speed: 40,
  radius: 20,
};

const STRESS_WARDEN_SPEC: AsherSpec = {
  id: 'warden',
  name: '重甲执潮者',
  archetype: 'warden',
  maxHp: 900,
  maxShield: 240,
  shieldDamageReduction: 0,
  armor: 30,
  hardness: 0.72,
  speed: 28,
  radius: BOSS_MIN_COLOSSAL_RADIUS,
  contactDamage: 28,
  reward: 75,
  isBoss: true,
  formIndex: 1,
  kbResist: 0.7,
  stopRange: 0,
  escortAuraRadius: 0,
  escortDamageReduction: 0,
  shieldTetherReduction: 0,
  shieldTetherMaxLinks: 0,
};

function createEndlessStressTide(tide: number): TideConfig {
  return {
    tide,
    name: `压测第 ${tide} 潮`,
    isBossTide: false,
    intermissionTicks: 0,
    groups: [
      {
        spec: STRESS_CRAWLER_SPEC,
        count: 1,
        spawnIntervalTicks: 1_000_000,
        startDelayTicks: 1_000_000,
        laneX: [270],
      },
    ],
  };
}

function countLiveWardens(state: SimState): number {
  let count = 0;
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i];
    if (a && a.hp > 0 && (a.isBoss || a.archetype === 'warden')) {
      count += 1;
    }
  }
  return count;
}

function pickStressAsherSpec(slotIndex: number, liveWardens: number): AsherSpec {
  if (liveWardens < MAX_STRESS_WARDENS && slotIndex % 95 === 47) {
    return STRESS_WARDEN_SPEC;
  }
  const bucket = slotIndex % 20;
  if (bucket < 9) {
    return STRESS_CRAWLER_SPEC;
  }
  if (bucket < 15) {
    return STRESS_SPRINTER_SPEC;
  }
  return STRESS_ARMORED_SPEC;
}

export function createStressSimState(
  seed: number,
  targetAsherCount = DEFAULT_STRESS_ASHER_COUNT,
): SimState {
  const safeCount = Math.max(1, Math.min(500, Math.trunc(Number.isFinite(targetAsherCount) ? targetAsherCount : DEFAULT_STRESS_ASHER_COUNT)));

  const state = createSimState(seed, {
    totalTides: 99,
    maxHp: 1_000_000,
    enableUpgrades: false,
    tideProvider: createEndlessStressTide,
    turretSpec: {
      ...DEFAULT_TURRET_SPEC,
      fireRate: 24,
      damage: 54,
      critChance: 0.28,
      critMultiplier: 2.0,
      projectileSpeed: 600,
      projectileRadius: 5,
      spreadRad: 0.34,
      projectileCount: 2,
      pierce: 4,
      maxHeat: 100,
      heatPerShot: 0,
      coolRate: 60,
    },
  });

  // Apply real rule-changing ballistic upgrades (trifurcate -> 6 projectiles/volley, ricochet -> bouncing bolts)
  applyUpgradeCard(state, 'ballistics-trifurcate-prism');
  applyUpgradeCard(state, 'ballistics-ricochet-edge');
  state.cardMods.ricochetBounces = 2;

  // Populate initial mixed horde evenly across the visible engageable highway
  const minY = TOP_ENGAGE_Y + 24;
  const maxY = DEFENSE_LINE_Y - 76;
  const cols = 10;
  const rows = Math.max(1, Math.ceil(safeCount / cols));
  const roadInnerLeft = ROAD_LEFT + 22;
  const roadInnerRight = ROAD_RIGHT - 22;
  // Reserve stagger headroom inside [roadInnerLeft, roadInnerRight] so odd-row col=cols-1 never clamps onto col=cols-2
  const colSpan = (roadInnerRight - roadInnerLeft) / Math.max(1, cols - 1 + 0.35);
  const rowSpan = (maxY - minY) / Math.max(1, rows - 1);

  let liveWardens = 0;
  const initSpawnEvents: SimEvent[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const spec = pickStressAsherSpec(i, liveWardens);
    if (spec.isBoss) {
      liveWardens += 1;
    }
    const row = Math.floor(i / cols);
    const col = i % cols;
    const staggerX = (row % 2) * (colSpan * 0.35);
    const maxJitterX = spec.radius > 14 ? 3 : 6;
    const jitterX = nextRange(state, -maxJitterX, maxJitterX);
    const jitterY = nextRange(state, -4, 4);
    const bossWallMargin = spec.isBoss ? 52 : 0;
    const minX = state.world.roadLeft + spec.radius + bossWallMargin;
    const maxX = state.world.roadRight - spec.radius - bossWallMargin;
    const rawX = roadInnerLeft + col * colSpan + staggerX + jitterX;
    let laneX = rawX < minX ? minX : rawX > maxX ? maxX : rawX;
    const rawY = minY + row * rowSpan + jitterY;
    let laneY = rawY < minY ? minY : rawY > maxY ? maxY : rawY;

    // Ensure initial grid slots respect strict clearance against already-placed units
    // (especially around colossal r=44 Boss wardens where rowSpan=34 < 0.55*(44+20)=35.2).
    const placed = state.ashers;
    const scorePlacement = (cx: number, cy: number): number => {
      let minEff = Number.POSITIVE_INFINITY;
      for (let j = 0; j < placed.length; j += 1) {
        const u = placed[j]!;
        const sumR = spec.radius + u.radius;
        if (sumR <= 0) continue;
        const ratio = Math.hypot(cx - u.x, cy - u.y) / sumR;
        const eff =
          spec.isBoss && u.isBoss
            ? ratio < 1.05
              ? ratio - 2
              : ratio * 0.45
            : u.isBoss || spec.isBoss
              ? ratio * 0.62
              : ratio;
        if (eff < minEff) {
          minEff = eff;
        }
      }
      return minEff;
    };

    if (placed.length > 0 && scorePlacement(laneX, laneY) < 0.8) {
      const spanX = Math.max(0, maxX - minX);
      const spanY = Math.max(1, maxY - minY);
      let bestX = laneX;
      let bestY = laneY;
      let bestScore = scorePlacement(laneX, laneY);
      const maxTries = 128;
      for (let c = 1; c <= maxTries; c += 1) {
        const fx = ((laneX - minX) / Math.max(1, spanX) + c * 0.61803398875) % 1;
        const fy = ((laneY - minY) / spanY + c * 0.38196601125) % 1;
        const cx = minX + fx * spanX;
        const cy = minY + fy * spanY;
        const sc = scorePlacement(cx, cy);
        if (sc > bestScore) {
          bestScore = sc;
          bestX = cx;
          bestY = cy;
          if (bestScore >= 0.92) {
            break;
          }
        }
      }
      laneX = bestX;
      laneY = bestY;
    }

    const asher = spawnAsherFromSpec(state, spec, laneX, initSpawnEvents, laneY);
    if (asher.isBoss) {
      asher.entranceComplete = true;
      asher.vy = asher.speed;
      // Relocate any earlier-placed non-boss neighbor within 1.12 * sumR of the colossal Boss
      // into a verified open pocket against ALL placed units (never pushing onto another mover).
      const bossSpanX = Math.max(0, state.world.roadRight - state.world.roadLeft);
      const bossSpanY = Math.max(1, maxY - minY);
      for (let j = 0; j < placed.length; j += 1) {
        const u = placed[j]!;
        if (u === asher || u.isBoss) {
          continue;
        }
        const sumR = asher.radius + u.radius;
        if (Math.hypot(u.x - asher.x, u.y - asher.y) < sumR * 1.12) {
          const uMinX = state.world.roadLeft + u.radius;
          const uMaxX = state.world.roadRight - u.radius;
          const uSpanX = Math.max(1, uMaxX - uMinX);
          let bestX = u.x;
          let bestY = u.y;
          let bestClear = -1;
          for (let c = 1; c <= 40; c += 1) {
            const fx = (((u.x - uMinX) / uSpanX) + c * 0.61803398875 + j * 0.13) % 1;
            const fy = (((u.y - minY) / bossSpanY) + c * 0.38196601125 + j * 0.07) % 1;
            const cx = uMinX + fx * Math.max(0, bossSpanX - u.radius * 2);
            const cy = minY + fy * bossSpanY;
            let minEff = Number.POSITIVE_INFINITY;
            for (let k = 0; k < placed.length; k += 1) {
              const other = placed[k]!;
              if (other === u) continue;
              const oSumR = u.radius + other.radius;
              if (oSumR <= 0) continue;
              const r = Math.hypot(cx - other.x, cy - other.y) / oSumR;
              const eff = other.isBoss ? r * 0.62 : r;
              if (eff < minEff) {
                minEff = eff;
                if (minEff <= bestClear) break;
              }
            }
            if (minEff > bestClear) {
              bestClear = minEff;
              bestX = cx;
              bestY = cy;
              if (bestClear >= 0.85) {
                break;
              }
            }
          }
          u.x = bestX;
          u.y = bestY;
        }
      }
    }
  }

  state.tideState.totalToSpawn = safeCount;
  state.tideState.spawnedCount = safeCount;
  return state;
}

export function replenishStressAshers(
  state: SimState,
  targetAsherCount = DEFAULT_STRESS_ASHER_COUNT,
): number {
  const safeCount = Math.max(1, Math.min(500, Math.trunc(Number.isFinite(targetAsherCount) ? targetAsherCount : DEFAULT_STRESS_ASHER_COUNT)));

  if (state.hp < state.maxHp) {
    state.hp = state.maxHp;
  }
  if (state.phase !== 'combat') {
    state.phase = 'combat';
  }

  const deficit = safeCount - state.ashers.length;
  if (deficit <= 0) {
    return 0;
  }

  let liveWardens = countLiveWardens(state);
  const silentEvents: SimEvent[] = [];
  const spawnTopY = TOP_ENGAGE_Y + 18;
  const maxBandSpanY = 64;
  const maxFieldY = Math.max(spawnTopY + maxBandSpanY, state.world.defenseLineY - 140);
  const fullFieldSpanY = Math.max(1, maxFieldY - spawnTopY);

  for (let i = 0; i < deficit; i += 1) {
    const slotIndex = state.nextEntityId + i;
    const spec = pickStressAsherSpec(slotIndex, liveWardens);
    if (spec.isBoss) {
      liveWardens += 1;
    }
    // For immovable r=44 Boss wardens, enforce >= 52px flank clearance from both road walls
    // so armored movers (d=40px) can never get pinned between a wall and a weight=0 Boss.
    const bossWallMargin = spec.isBoss ? 52 : 0;
    const minX = state.world.roadLeft + spec.radius + bossWallMargin;
    const maxX = Math.max(minX, state.world.roadRight - spec.radius - bossWallMargin);
    const spanX = Math.max(0, maxX - minX);
    const baseX = nextRange(state, minX, maxX);
    const baseY = spawnTopY + nextRange(state, 0, maxBandSpanY);
    const bossMaxY = spec.isBoss
      ? Math.min(maxFieldY, spawnTopY + 200)
      : maxFieldY;
    const effectiveFieldSpanY = Math.max(1, bossMaxY - spawnTopY);

    // Evaluate deterministic clearance candidates derived from (baseX, baseY):
    // prefer the top entry band first, then widen into open highway lanes across [spawnTopY, bossMaxY]
    // so 200-unit stress replenishment never overpacks the top strip past geometric packing density.
    let bestX = baseX;
    let bestY = baseY;
    let bestClearance = -1;
    const liveAshers = state.ashers;
    const primaryCandidates = 16;
    const fieldCols = 8;
    const fieldRows = 5;
    const totalCandidates = primaryCandidates + fieldCols * fieldRows;
    const seedFracX = (baseX - minX) / Math.max(1, spanX);
    const seedFracY = (baseY - spawnTopY) / maxBandSpanY;

    for (let c = 0; c < totalCandidates; c += 1) {
      let cx: number;
      let cy: number;
      if (c === 0) {
        cx = baseX;
        cy = baseY;
      } else if (c < primaryCandidates) {
        const fracX = (seedFracX + c * 0.61803398875) % 1;
        const fracY = (seedFracY + c * 0.38196601125) % 1;
        cx = minX + fracX * spanX;
        cy = spawnTopY + fracY * (maxBandSpanY + 32);
      } else {
        const fi = c - primaryCandidates;
        const col = fi % fieldCols;
        const row = Math.floor(fi / fieldCols);
        const fracX = ((col + 0.5) / fieldCols + seedFracX * 0.125) % 1;
        const fracY = ((row + 0.5) / fieldRows + seedFracY * 0.1) % 1;
        cx = minX + fracX * spanX;
        cy = spawnTopY + fracY * effectiveFieldSpanY;
      }

      let minRatio = Number.POSITIVE_INFINITY;
      for (let j = 0; j < liveAshers.length; j += 1) {
        const u = liveAshers[j]!;
        if (u.hp <= 0) {
          continue;
        }
        const sumR = spec.radius + u.radius;
        if (sumR <= 0) {
          continue;
        }
        const dx = cx - u.x;
        const bossPad =
          spec.isBoss && u.isBoss ? 1.8 : u.isBoss || spec.isBoss ? 1.55 : 1.1;
        if (dx > sumR * bossPad || dx < -sumR * bossPad) {
          continue;
        }
        const dy = cy - u.y;
        if (dy > sumR * bossPad || dy < -sumR * bossPad) {
          continue;
        }
        const rawRatio = Math.hypot(dx, dy) / sumR;
        // Penalize tight proximity to immovable Boss wardens (weight=0), and strictly reject Boss-on-Boss overlap
        const ratio =
          spec.isBoss && u.isBoss
            ? rawRatio < 1.05
              ? rawRatio - 2
              : rawRatio * 0.45
            : u.isBoss || spec.isBoss
              ? rawRatio * 0.65
              : rawRatio;
        if (ratio < minRatio) {
          minRatio = ratio;
          if (minRatio <= bestClearance) {
            break;
          }
        }
      }

      if (minRatio > bestClearance) {
        bestClearance = minRatio;
        bestX = cx;
        bestY = cy;
        if (bestClearance >= 0.95) {
          break;
        }
      }
      if (c === primaryCandidates - 1 && bestClearance >= 0.85) {
        break;
      }
    }

    if (bestClearance < 0.72) {
      for (let c = 1; c <= 128; c += 1) {
        const fracX = (((seedFracX + c * 0.7548776662466927 + i * 0.13) % 1) + 1) % 1;
        const fracY = (((seedFracY + c * 0.5698402909980532 + i * 0.07) % 1) + 1) % 1;
        const cx = minX + fracX * spanX;
        const cy = spawnTopY + fracY * effectiveFieldSpanY;

        let minRatio = Number.POSITIVE_INFINITY;
        for (let j = 0; j < liveAshers.length; j += 1) {
          const u = liveAshers[j]!;
          if (u.hp <= 0) {
            continue;
          }
          const sumR = spec.radius + u.radius;
          if (sumR <= 0) {
            continue;
          }
          const dx = cx - u.x;
          const bossPad =
            spec.isBoss && u.isBoss ? 1.8 : u.isBoss || spec.isBoss ? 1.55 : 1.1;
          if (dx > sumR * bossPad || dx < -sumR * bossPad) {
            continue;
          }
          const dy = cy - u.y;
          if (dy > sumR * bossPad || dy < -sumR * bossPad) {
            continue;
          }
          const rawRatio = Math.hypot(dx, dy) / sumR;
          const ratio =
            spec.isBoss && u.isBoss
              ? rawRatio < 1.05
                ? rawRatio - 2
                : rawRatio * 0.45
              : u.isBoss || spec.isBoss
                ? rawRatio * 0.65
                : rawRatio;
          if (ratio < minRatio) {
            minRatio = ratio;
            if (minRatio <= bestClearance) {
              break;
            }
          }
        }

        if (minRatio > bestClearance) {
          bestClearance = minRatio;
          bestX = cx;
          bestY = cy;
          if (bestClearance >= 0.85) {
            break;
          }
        }
      }
    }

    const asher = spawnAsherFromSpec(state, spec, bestX, silentEvents, bestY);
    if (asher.isBoss) {
      asher.entranceComplete = true;
      asher.vy = asher.speed;
      // Clear any tightly adjacent non-boss movers around the newly replenished Boss
      // into verified open pockets so weight=0 Boss replenishment never induces 3-way crushing.
      const roadSpanX = Math.max(0, state.world.roadRight - state.world.roadLeft);
      for (let j = 0; j < liveAshers.length; j += 1) {
        const u = liveAshers[j]!;
        if (u === asher || u.isBoss || u.hp <= 0) {
          continue;
        }
        const sumR = asher.radius + u.radius;
        if (Math.hypot(u.x - asher.x, u.y - asher.y) < sumR * 1.12) {
          const uMinX = state.world.roadLeft + u.radius;
          const uMaxX = state.world.roadRight - u.radius;
          const uSpanX = Math.max(1, uMaxX - uMinX);
          let uBestX = u.x;
          let uBestY = u.y;
          let uBestClear = -1;
          for (let c = 1; c <= 128; c += 1) {
            const fx = ((((u.x - uMinX) / uSpanX) + c * 0.7548776662466927 + j * 0.13) % 1 + 1) % 1;
            const fy = ((((u.y - spawnTopY) / fullFieldSpanY) + c * 0.5698402909980532 + j * 0.07) % 1 + 1) % 1;
            const ucx = uMinX + fx * Math.max(0, roadSpanX - u.radius * 2);
            const ucy = spawnTopY + fy * fullFieldSpanY;
            let minEff = Number.POSITIVE_INFINITY;
            for (let k = 0; k < liveAshers.length; k += 1) {
              const other = liveAshers[k]!;
              if (other === u || other.hp <= 0) continue;
              const oSumR = u.radius + other.radius;
              if (oSumR <= 0) continue;
              const r = Math.hypot(ucx - other.x, ucy - other.y) / oSumR;
              const eff = other.isBoss ? r * 0.62 : r;
              if (eff < minEff) {
                minEff = eff;
                if (minEff <= uBestClear) break;
              }
            }
            if (minEff > uBestClear) {
              uBestClear = minEff;
              uBestX = ucx;
              uBestY = ucy;
              if (uBestClear >= 0.85) {
                break;
              }
            }
          }
          u.x = uBestX;
          u.y = uBestY;
        }
      }
    }
  }

  return deficit;
}

export function stressAimForTick(tick: number): SimInput {
  const roadMid = (ROAD_LEFT + ROAD_RIGHT) * 0.5;
  const sweepSpan = (ROAD_RIGHT - ROAD_LEFT) * 0.44;
  return {
    aimX: roadMid + Math.sin(tick * 0.045) * sweepSpan,
    aimY: 260 + Math.cos(tick * 0.023) * 140,
    holdFire: true,
  };
}
