import type { FieldTuningDef, UpgradeCardDef } from '../data/types.ts';
import {
  AIM_Y_MIN_OFFSET,
  ARMOR_MITIGATION_SCALE,
  DEFAULT_AIM_ANGLE,
  DEFAULT_MAX_HP,
  DEFAULT_MAX_TIDES,
  DEFAULT_TURRET_SPEC,
  DEFAULT_WORLD_BOUNDS,
  FIXED_DT,
  FIXED_DT_MS,
  INTERMISSION_COOL_MULTIPLIER,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  PROJECTILE_DESPAWN_MARGIN,
  RICOCHET_SEARCH_SCALE,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
} from './constants.ts';
import { initRngState, nextFloat, nextRange } from './rng.ts';
import {
  beginTide,
  computeHardness,
  computeHitFlashMs,
  getDefaultTideConfig,
  sanitizeFinite,
  stepTideSpawner,
  updateTideProgress,
} from './tide.ts';
import {
  applyFieldTuning,
  applyUpgradeCard,
  createDefaultCardModifiers,
  registerFieldTunings,
  registerUpgradeCards,
} from './upgrades.ts';
import type {
  Asher,
  CreateSimOptions,
  Projectile,
  SimEvent,
  SimInput,
  SimState,
  TideDraftKind,
  TideProvider,
  TurretSpec,
} from './types.ts';

const FIRE_COOLDOWN_EPS = 1e-9;
const MAX_SHOTS_PER_TICK = 4;
const ASHER_SEPARATION_RATIO = 0.98;
const MAX_SEPARATION_X_STEP = 2.6;
const MAX_SEPARATION_Y_STEP = 1.2;
const KNOCKBACK_OVERLAP_RATIO = 0.96;
const KNOCKBACK_EDGE_EPS = 0.01;

// Deterministic fixed-cell uniform spatial grid (zero per-tick allocation via flat typed arrays)
const GRID_CELL_SIZE = 64;
const GRID_INV_CELL_SIZE = 1 / GRID_CELL_SIZE;
const GRID_ORIGIN_X = -64;
const GRID_ORIGIN_Y = -128;
const GRID_COLS = 11;
const GRID_ROWS = 18;
const GRID_CELL_COUNT = GRID_COLS * GRID_ROWS;

const gridHead = new Int32Array(GRID_CELL_COUNT);
let gridNext = new Int32Array(512);
let neighborScratch = new Int32Array(512);
let preMoveYScratch = new Float64Array(512);
let movingPreYScratch = new Float64Array(512);
const movingScratch: Asher[] = [];
const sweptCandidatesScratch: SweptHitCandidate[] = [];
const sweptHitScratch = { tHit: 0, hitX: 0, hitY: 0 };

function ensureGridCapacity(size: number): void {
  if (size <= gridNext.length) {
    return;
  }
  let cap = gridNext.length;
  while (cap < size) {
    cap *= 2;
  }
  gridNext = new Int32Array(cap);
  neighborScratch = new Int32Array(cap);
  preMoveYScratch = new Float64Array(cap);
  movingPreYScratch = new Float64Array(cap);
}

function gridCellX(x: number): number {
  const c = Math.floor((x - GRID_ORIGIN_X) * GRID_INV_CELL_SIZE);
  if (!(c > 0)) {
    return 0;
  }
  return c >= GRID_COLS ? GRID_COLS - 1 : c;
}

function gridCellY(y: number): number {
  const c = Math.floor((y - GRID_ORIGIN_Y) * GRID_INV_CELL_SIZE);
  if (!(c > 0)) {
    return 0;
  }
  return c >= GRID_ROWS ? GRID_ROWS - 1 : c;
}

function hasHitId(hitIds: readonly number[], id: number): boolean {
  for (let i = 0; i < hitIds.length; i += 1) {
    if (hitIds[i] === id) {
      return true;
    }
  }
  return false;
}

const tideProviderRegistry = new WeakMap<SimState, TideProvider>();

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function clampRoadX(
  x: number,
  radius: number,
  roadLeft: number,
  roadRight: number,
): number {
  const minX = roadLeft + radius;
  const maxX = roadRight - radius;
  if (minX > maxX) {
    return (roadLeft + roadRight) * 0.5;
  }
  return clamp(x, minX, maxX);
}

function updateTurretAim(state: SimState, input: SimInput): void {
  if (!Number.isFinite(input.aimX) || !Number.isFinite(input.aimY)) {
    return;
  }
  const turret = state.turret;
  const clampedAimY = Math.min(input.aimY, turret.y - AIM_Y_MIN_OFFSET);
  const dx = input.aimX - turret.x;
  const dy = clampedAimY - turret.y;
  const angle = Math.atan2(dy, dx);
  turret.aimAngle = clamp(angle, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
}

interface SweptHitCandidate {
  readonly asher: Asher;
  readonly tHit: number;
  readonly distSqFromStart: number;
  readonly hitX: number;
  readonly hitY: number;
}

function testSweptSegmentCircleInto(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  combinedRadius: number,
  out: { tHit: number; hitX: number; hitY: number },
): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const fx = ax - cx;
  const fy = ay - cy;
  const rSq = combinedRadius * combinedRadius;

  const segLenSq = dx * dx + dy * dy;
  let tClosest = 0;
  if (segLenSq > 0) {
    tClosest = clamp(-((fx * dx + fy * dy) / segLenSq), 0, 1);
  }
  const closestX = ax + tClosest * dx;
  const closestY = ay + tClosest * dy;
  const distSq = (closestX - cx) * (closestX - cx) + (closestY - cy) * (closestY - cy);

  if (!(distSq <= rSq)) {
    return false;
  }

  const c = fx * fx + fy * fy - rSq;
  let tHit = 0;
  if (c > 0 && segLenSq > 0) {
    const b = 2 * (fx * dx + fy * dy);
    const disc = Math.max(0, b * b - 4 * segLenSq * c);
    tHit = clamp((-b - Math.sqrt(disc)) / (2 * segLenSq), 0, 1);
  }

  out.tHit = tHit;
  out.hitX = ax + tHit * dx;
  out.hitY = ay + tHit * dy;
  return true;
}

function applyKillHeatVent(state: SimState, events: SimEvent[]): void {
  const killRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
  const cutSec = sanitizeFinite(state.cardMods.killOverheatCutSec, 0, 0, 1_000);
  if (killRefund <= 0 && cutSec <= 0) {
    return;
  }

  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  turret.heat = Math.max(0, currentHeat - killRefund);

  if (turret.overheated) {
    let extraLockTicks = Math.max(
      0,
      Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
    );
    if (cutSec > 0) {
      const cutTicks = cutSec * TICK_RATE;
      if (extraLockTicks > 0) {
        const consumedTicks = Math.min(extraLockTicks, cutTicks);
        extraLockTicks = Math.max(0, Math.round(extraLockTicks - consumedTicks));
        const remSec = Math.max(0, (cutTicks - consumedTicks) / TICK_RATE);
        if (remSec > 0) {
          const overheatCoolRate = sanitizeFinite(
            turret.spec.overheatCoolRate,
            DEFAULT_TURRET_SPEC.overheatCoolRate,
            0,
            1_000_000,
          );
          turret.heat = Math.max(0, turret.heat - overheatCoolRate * remSec);
        }
      } else {
        const overheatCoolRate = sanitizeFinite(
          turret.spec.overheatCoolRate,
          DEFAULT_TURRET_SPEC.overheatCoolRate,
          0,
          1_000_000,
        );
        turret.heat = Math.max(0, turret.heat - overheatCoolRate * cutSec);
      }
    }
    turret.overheatExtraLockTicks = extraLockTicks;

    const unlockThreshold =
      maxHeat *
      sanitizeFinite(
        turret.spec.overheatUnlockRatio,
        DEFAULT_TURRET_SPEC.overheatUnlockRatio,
        0,
        1,
      );
    if (turret.overheatExtraLockTicks <= 0 && turret.heat <= unlockThreshold) {
      turret.overheatExtraLockTicks = 0;
      turret.overheated = false;
      events.push({
        type: 'overheat',
        tick: state.tick,
        entered: false,
      });
    }
  }
}

interface DamageApplication {
  readonly rawDamage: number;
  readonly armorShred: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly angle: number;
  readonly isCrit: boolean;
  readonly piercedCount: number;
}

function applyDamageToAsher(
  state: SimState,
  asher: Asher,
  params: DamageApplication,
  events: SimEvent[],
): void {
  const hardnessAtHit = computeHardness(asher.armor, asher.shield);
  const flashMs = computeHitFlashMs(hardnessAtHit);

  const rawDamage = sanitizeFinite(params.rawDamage, 0, 0);
  const armorShred = clamp(sanitizeFinite(params.armorShred, 0, 0, 1), 0, 1);
  const effectiveArmor = sanitizeFinite(asher.armor, 0, 0) * (1 - armorShred);
  const armorMultiplier =
    ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effectiveArmor);
  const mitigatedDamage =
    rawDamage > 0 ? Math.min(rawDamage, Math.max(1, rawDamage * armorMultiplier)) : 0;
  const armorMitigated = Math.max(0, rawDamage - mitigatedDamage);

  let shieldDamage = 0;
  let hpDamage = 0;
  if (asher.shield > 0) {
    shieldDamage = Math.min(asher.shield, mitigatedDamage);
    asher.shield = Math.max(0, asher.shield - shieldDamage);
    hpDamage = mitigatedDamage - shieldDamage;
  } else {
    hpDamage = mitigatedDamage;
  }

  const hpBefore = asher.hp;
  asher.hp = Math.max(0, asher.hp - hpDamage);
  asher.hardness = computeHardness(asher.armor, asher.shield);
  asher.hitFlashMs = flashMs;

  events.push({
    type: 'hit',
    tick: state.tick,
    targetId: asher.id,
    x: params.hitX,
    y: params.hitY,
    damage: mitigatedDamage,
    isCrit: params.isCrit,
    shieldDamage,
    hpDamage,
    armorMitigated,
    hardness: hardnessAtHit,
    piercedCount: params.piercedCount,
    angle: params.angle,
    flashMs,
  });

  if (asher.hp <= 0) {
    const overkillDamage = Math.max(0, hpDamage - hpBefore);
    const rewardMultiplier = sanitizeFinite(state.rewardMultiplier, 1, 0, 1_000);
    const earnedReward = Math.round(asher.reward * rewardMultiplier);
    state.kills += 1;
    state.tideState.killedInTide += 1;
    state.scrap += earnedReward;
    state.score += earnedReward * 10;

    events.push({
      type: 'kill',
      tick: state.tick,
      targetId: asher.id,
      kind: asher.kind,
      x: asher.x,
      y: asher.y,
      radius: asher.radius,
      angle: params.angle,
      overkillDamage,
      isCrit: params.isCrit,
      isBoss: asher.isBoss,
      isSplit: asher.archetype === 'splitter',
      reward: earnedReward,
    });

    applyKillHeatVent(state, events);
  }
}

function hasOverlapWithAshers(
  x: number,
  y: number,
  radius: number,
  others: readonly Asher[],
): boolean {
  for (let i = 0; i < others.length; i += 1) {
    const other = others[i]!;
    const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
    const dx = x - other.x;
    const dy = y - other.y;
    if (dx * dx + dy * dy < minDist * minDist - 1e-6) {
      return true;
    }
  }
  return false;
}

function minClearanceToAshers(
  x: number,
  y: number,
  radius: number,
  others: readonly Asher[],
): number {
  let minMargin = Number.POSITIVE_INFINITY;
  for (let i = 0; i < others.length; i += 1) {
    const other = others[i]!;
    const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
    const margin = Math.hypot(x - other.x, y - other.y) - minDist;
    if (margin < minMargin) {
      minMargin = margin;
    }
  }
  return minMargin;
}

function findBestLateralX(
  baseX: number,
  candY: number,
  radius: number,
  asherId: number,
  settled: readonly Asher[],
  world: SimState['world'],
): number | null {
  const minX = world.roadLeft + radius;
  const maxX = world.roadRight - radius;
  if (minX > maxX) {
    const midX = (world.roadLeft + world.roadRight) * 0.5;
    return hasOverlapWithAshers(midX, candY, radius, settled) ? null : midX;
  }
  const clampedBaseX = clamp(baseX, minX, maxX);
  if (!hasOverlapWithAshers(clampedBaseX, candY, radius, settled)) {
    return clampedBaseX;
  }

  const candidates: number[] = [minX, maxX];
  for (let i = 0; i < settled.length; i += 1) {
    const other = settled[i]!;
    const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
    const dy = candY - other.y;
    if (Math.abs(dy) >= minDist) {
      continue;
    }
    const span =
      Math.sqrt(Math.max(0, minDist * minDist - dy * dy)) + KNOCKBACK_EDGE_EPS;
    const leftX = other.x - span;
    const rightX = other.x + span;
    if (leftX >= minX && leftX <= maxX) {
      candidates.push(leftX);
    }
    if (rightX >= minX && rightX <= maxX) {
      candidates.push(rightX);
    }
  }

  const midX = (world.roadLeft + world.roadRight) / 2;
  const preferredDir =
    clampedBaseX < midX - 1e-3
      ? 1
      : clampedBaseX > midX + 1e-3
        ? -1
        : asherId % 2 === 0
          ? 1
          : -1;

  let bestX: number | null = null;
  let bestOffset = Number.POSITIVE_INFINITY;
  let bestPref = -1;

  for (let i = 0; i < candidates.length; i += 1) {
    const candX = candidates[i]!;
    if (hasOverlapWithAshers(candX, candY, radius, settled)) {
      continue;
    }
    const offset = Math.abs(candX - clampedBaseX);
    const pref = (candX - clampedBaseX) * preferredDir > 0 ? 1 : 0;
    if (
      offset < bestOffset - 1e-6 ||
      (Math.abs(offset - bestOffset) <= 1e-6 &&
        (pref > bestPref || (pref === bestPref && (bestX === null || candX < bestX))))
    ) {
      bestOffset = offset;
      bestPref = pref;
      bestX = candX;
    }
  }

  return bestX;
}

function resolveKnockbackPlacement(
  asher: Asher,
  targetY: number,
  originalY: number,
  settled: readonly Asher[],
  world: SimState['world'],
): { readonly x: number; readonly y: number } {
  if (!hasOverlapWithAshers(asher.x, targetY, asher.radius, settled)) {
    return { x: asher.x, y: targetY };
  }

  const minX = world.roadLeft + asher.radius;
  const maxX = world.roadRight - asher.radius;
  const minY = Math.min(targetY, TOP_ENGAGE_Y + asher.radius);
  const maxY = Math.max(
    minY,
    Math.min(originalY, world.defenseLineY - asher.radius),
  );
  const startY = clamp(targetY, minY, maxY);

  const lateralAtTarget = findBestLateralX(
    asher.x,
    startY,
    asher.radius,
    asher.id,
    settled,
    world,
  );
  if (lateralAtTarget !== null) {
    return { x: lateralAtTarget, y: startY };
  }

  const stepY = 2;
  for (let candY = startY + stepY; candY < maxY - 1e-6; candY += stepY) {
    const candX = findBestLateralX(
      asher.x,
      candY,
      asher.radius,
      asher.id,
      settled,
      world,
    );
    if (candX !== null) {
      return { x: candX, y: candY };
    }
  }

  if (maxY > startY + 1e-6) {
    const candXAtMax = findBestLateralX(
      asher.x,
      maxY,
      asher.radius,
      asher.id,
      settled,
      world,
    );
    if (candXAtMax !== null) {
      return { x: candXAtMax, y: maxY };
    }
  }

  const clampedBaseX = clampRoadX(
    asher.x,
    asher.radius,
    world.roadLeft,
    world.roadRight,
  );
  const sampleYs: number[] = [startY];
  const sampleStepY = Math.max(4, Math.min(10, asher.radius * 0.5));
  for (let cy = startY + sampleStepY; cy < maxY - 1e-6; cy += sampleStepY) {
    sampleYs.push(cy);
  }
  if (maxY > startY + 1e-6) {
    sampleYs.push(maxY);
  }

  const sampleXs: number[] = [];
  if (minX > maxX) {
    sampleXs.push((world.roadLeft + world.roadRight) * 0.5);
  } else {
    sampleXs.push(minX);
    const sampleStepX = Math.max(6, Math.min(12, asher.radius * 0.5));
    for (let cx = minX + sampleStepX; cx < maxX - 1e-6; cx += sampleStepX) {
      sampleXs.push(cx);
    }
    if (maxX > minX + 1e-6) {
      sampleXs.push(maxX);
    }
  }

  let bestX = clampedBaseX;
  let bestY = startY;
  let bestClearance = Number.NEGATIVE_INFINITY;
  let bestOffset = Number.POSITIVE_INFINITY;

  for (let yi = 0; yi < sampleYs.length; yi += 1) {
    const cy = sampleYs[yi]!;
    for (let xi = 0; xi < sampleXs.length; xi += 1) {
      const cx = sampleXs[xi]!;
      const clearance = minClearanceToAshers(cx, cy, asher.radius, settled);
      const offset = Math.abs(cx - clampedBaseX);
      if (
        clearance > bestClearance + 1e-6 ||
        (Math.abs(clearance - bestClearance) <= 1e-6 &&
          (cy < bestY - 1e-6 ||
            (Math.abs(cy - bestY) <= 1e-6 &&
              (offset < bestOffset - 1e-6 ||
                (Math.abs(offset - bestOffset) <= 1e-6 && cx < bestX)))))
      ) {
        bestClearance = clearance;
        bestOffset = offset;
        bestX = cx;
        bestY = cy;
      }
    }
  }

  return { x: bestX, y: bestY };
}

function triggerOverheatBlast(state: SimState, events: SimEvent[]): void {
  const cm = state.cardMods;
  const extraLockSec = sanitizeFinite(cm.overheatExtraLockSec, 0, 0, 1_000);
  state.turret.overheatExtraLockTicks = Math.round(extraLockSec * TICK_RATE);

  const baseBlastDamage = sanitizeFinite(cm.overheatBlastDamage, 0, 0, 1_000_000);
  if (baseBlastDamage <= 0) {
    return;
  }

  const worldRadius =
    sanitizeFinite(cm.overheatBlastRadius, 0, 0, 10_000) * ROAD_TO_WORLD_SCALE;
  const worldKnockback =
    sanitizeFinite(cm.overheatBlastKnockback, 0, 0, 10_000) * ROAD_TO_WORLD_SCALE;
  const armorShred = clamp(
    sanitizeFinite(cm.overheatBlastArmorShred, 0, 0, 1) +
      sanitizeFinite(cm.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(cm.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
  const rawBlastDamage = baseBlastDamage * activeDamageMult;
  const blastOriginX = state.turret.x;
  const blastOriginY = state.world.defenseLineY;

  const targets: Asher[] = [];
  for (let i = 0; i < state.ashers.length; i += 1) {
    const a = state.ashers[i]!;
    if (
      a.hp > 0 &&
      a.y + a.radius > TOP_ENGAGE_Y &&
      blastOriginY - a.y <= worldRadius + a.radius
    ) {
      targets.push(a);
    }
  }
  targets.sort((a, b) => a.id - b.id);

  const hitSet = new Set<number>();
  const knockbackCandidates: Array<{ readonly asher: Asher; readonly originalY: number }> = [];
  let hitCount = 0;
  for (let i = 0; i < targets.length; i += 1) {
    const asher = targets[i]!;
    if (asher.hp <= 0) {
      continue;
    }
    const dx = asher.x - blastOriginX;
    const dy = asher.y - blastOriginY;
    const blastAngle =
      dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;

    applyDamageToAsher(
      state,
      asher,
      {
        rawDamage: rawBlastDamage,
        armorShred,
        hitX: asher.x,
        hitY: asher.y,
        angle: blastAngle,
        isCrit: false,
        piercedCount: 0,
      },
      events,
    );
    hitCount += 1;

    if (asher.hp > 0 && worldKnockback > 0) {
      hitSet.add(asher.id);
      knockbackCandidates.push({ asher, originalY: asher.y });
    }
  }

  state.ashers = state.ashers.filter((asher) => asher.hp > 0);

  if (worldKnockback > 0 && knockbackCandidates.length > 0) {
    const settled: Asher[] = [];
    for (let i = 0; i < state.ashers.length; i += 1) {
      const a = state.ashers[i]!;
      if (!hitSet.has(a.id)) {
        settled.push(a);
      }
    }

    const defenseLineY = state.world.defenseLineY;
    knockbackCandidates.sort((a, b) => {
      const maxYA = Math.min(a.originalY, defenseLineY - a.asher.radius);
      const maxYB = Math.min(b.originalY, defenseLineY - b.asher.radius);
      if (maxYA !== maxYB) {
        return maxYA - maxYB;
      }
      if (a.originalY !== b.originalY) {
        return a.originalY - b.originalY;
      }
      return a.asher.id - b.asher.id;
    });

    for (let i = 0; i < knockbackCandidates.length; i += 1) {
      const entry = knockbackCandidates[i]!;
      const asher = entry.asher;
      const targetY = Math.min(
        entry.originalY,
        Math.max(TOP_ENGAGE_Y + asher.radius, entry.originalY - worldKnockback),
      );
      const placed = resolveKnockbackPlacement(
        asher,
        targetY,
        entry.originalY,
        settled,
        state.world,
      );
      asher.x = placed.x;
      asher.y = placed.y;
      settled.push(asher);
    }
  }

  events.push({
    type: 'overheat_blast',
    tick: state.tick,
    x: blastOriginX,
    y: blastOriginY,
    radius: worldRadius,
    hitCount,
  });
}

function fireTurretVolley(state: SimState, events: SimEvent[]): void {
  const turret = state.turret;
  const spec = turret.spec;
  const cm = state.cardMods;
  const dirX = Math.cos(turret.aimAngle);
  const dirY = Math.sin(turret.aimAngle);
  const muzzleX = turret.x + dirX * TURRET_MUZZLE_LENGTH;
  const muzzleY = turret.y + dirY * TURRET_MUZZLE_LENGTH;

  const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
  const tuningDamageMult = 1 + sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100);
  const ricochetBounces = Math.max(
    0,
    Math.trunc(sanitizeFinite(cm.ricochetBounces, 0, 0, 100)),
  );
  const ricochetDirectMult = sanitizeFinite(cm.ricochetDirectDamageMult, 1, 0, 100);

  const count = Math.max(1, Math.trunc(spec.projectileCount));
  for (let i = 0; i < count; i += 1) {
    let shotAngle = turret.aimAngle;
    if (count === 1) {
      if (spec.spreadRad > 0) {
        shotAngle += nextRange(state, -spec.spreadRad, spec.spreadRad);
      }
    } else {
      const fanOffset = -spec.spreadRad + (2 * spec.spreadRad * i) / (count - 1);
      const jitter =
        spec.spreadRad > 0
          ? nextRange(state, -spec.spreadRad * 0.12, spec.spreadRad * 0.12)
          : 0;
      shotAngle += fanOffset + jitter;
    }

    const isCrit = nextFloat(state) < spec.critChance;
    const rawBaseDamage =
      (isCrit ? spec.damage * spec.critMultiplier : spec.damage) * tuningDamageMult;
    const baseDamage = rawBaseDamage * activeDamageMult;
    const damage = ricochetBounces > 0 ? baseDamage * ricochetDirectMult : baseDamage;

    const projId = state.nextEntityId;
    state.nextEntityId += 1;

    const projectile: Projectile = {
      id: projId,
      weaponId: spec.id,
      x: muzzleX,
      y: muzzleY,
      prevX: turret.x,
      prevY: turret.y,
      vx: Math.cos(shotAngle) * spec.projectileSpeed,
      vy: Math.sin(shotAngle) * spec.projectileSpeed,
      radius: spec.projectileRadius,
      damage,
      baseDamage,
      isCrit,
      pierceLeft: Math.max(0, Math.trunc(spec.pierce)),
      piercedCount: 0,
      bouncesLeft: ricochetBounces,
      bouncedCount: 0,
      hitIds: [],
      lifeTicks: 0,
    };

    state.projectiles.push(projectile);
  }

  const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const baseHeatPerShot = sanitizeFinite(
    spec.heatPerShot,
    DEFAULT_TURRET_SPEC.heatPerShot,
    0,
    1_000_000,
  );
  const baseHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const baseFireRate = sanitizeFinite(spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000);

  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
  const missingTenPct =
    safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
  const fireRateMult =
    tuningFireRateMult *
    (1 + missingTenPct * sanitizeFinite(cm.missingHpFireRatePer10Pct, 0, 0, 100));
  const heatPerShotMult =
    1 + missingTenPct * sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100);
  const effectiveFireRate = sanitizeFinite(
    baseFireRate * fireRateMult,
    baseFireRate,
    0.01,
    1_000,
  );
  const effectiveHeatPerShot = sanitizeFinite(
    baseHeatPerShot * heatPerShotMult,
    baseHeatPerShot,
    0,
    1_000_000,
  );

  turret.heat = maxHeat > 0 ? Math.min(maxHeat, baseHeat + effectiveHeatPerShot) : 0;
  turret.shotsFired += 1;
  turret.recoil = 1;
  turret.fireCooldown += 1 / effectiveFireRate;

  const heatRatio = maxHeat > 0 ? clamp(turret.heat / maxHeat, 0, 1) : 0;
  events.push({
    type: 'fire',
    tick: state.tick,
    weaponId: spec.id,
    muzzleX,
    muzzleY,
    angle: turret.aimAngle,
    heatRatio,
  });

  if (maxHeat > 0 && turret.heat >= maxHeat) {
    turret.heat = maxHeat;
    turret.overheated = true;
    events.push({
      type: 'overheat',
      tick: state.tick,
      entered: true,
    });
    triggerOverheatBlast(state, events);
  }
}

function stepTurret(state: SimState, input: SimInput, events: SimEvent[]): void {
  const turret = state.turret;
  const spec = turret.spec;
  const wantsFire = state.phase === 'combat' && input.holdFire !== false;

  if (turret.fireCooldown > 0) {
    turret.fireCooldown -= FIXED_DT;
  }
  if (!wantsFire || turret.overheated) {
    if (turret.fireCooldown < 0) {
      turret.fireCooldown = 0;
    }
  }

  let firedThisTick = false;
  if (wantsFire && !turret.overheated) {
    let shots = 0;
    while (
      turret.fireCooldown <= FIRE_COOLDOWN_EPS &&
      !turret.overheated &&
      shots < MAX_SHOTS_PER_TICK
    ) {
      fireTurretVolley(state, events);
      firedThisTick = true;
      shots += 1;
    }
  }

  if (!firedThisTick && (turret.overheated || !wantsFire)) {
    const coolMult =
      state.phase === 'intermission' ? INTERMISSION_COOL_MULTIPLIER : 1;
    const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
    const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
    if (turret.overheated) {
      const extraLockTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
      );
      if (extraLockTicks > 0) {
        turret.overheatExtraLockTicks = extraLockTicks - 1;
      } else {
        turret.overheatExtraLockTicks = 0;
        const overheatCoolRate = sanitizeFinite(
          spec.overheatCoolRate,
          DEFAULT_TURRET_SPEC.overheatCoolRate,
          0,
          1_000_000,
        );
        turret.heat = Math.max(0, currentHeat - overheatCoolRate * coolMult * FIXED_DT);
        const unlockThreshold =
          maxHeat *
          sanitizeFinite(
            spec.overheatUnlockRatio,
            DEFAULT_TURRET_SPEC.overheatUnlockRatio,
            0,
            1,
          );
        if (turret.heat <= unlockThreshold) {
          turret.overheated = false;
          events.push({
            type: 'overheat',
            tick: state.tick,
            entered: false,
          });
        }
      }
    } else if (currentHeat > 0) {
      const coolRate = sanitizeFinite(spec.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000);
      const tuningCoolMult = 1 + sanitizeFinite(state.cardMods.tuningCoolRateBonus, 0, 0, 100);
      turret.heat = Math.max(0, currentHeat - coolRate * tuningCoolMult * coolMult * FIXED_DT);
    }
  }
}

function computeRicochetDirection(
  originX: number,
  originY: number,
  target: Asher,
  projVx: number,
  projVy: number,
  speed: number,
  defenseLineY: number,
): { readonly nx: number; readonly ny: number } {
  const rx = target.x - originX;
  const ry = target.y - originY;
  const tvx = target.vx;
  const tvy = target.vy;

  let aimDx = rx;
  let aimDy = ry;

  if ((tvx !== 0 || tvy !== 0) && speed > 1e-6) {
    const a = tvx * tvx + tvy * tvy - speed * speed;
    const b = 2 * (rx * tvx + ry * tvy);
    const c = rx * rx + ry * ry;
    let tIntercept: number | null = null;

    if (Math.abs(a) > 1e-6) {
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sqrtDisc = Math.sqrt(disc);
        const t1 = (-b - sqrtDisc) / (2 * a);
        const t2 = (-b + sqrtDisc) / (2 * a);
        if (t1 > 0 && t2 > 0) {
          tIntercept = Math.min(t1, t2);
        } else if (t1 > 0) {
          tIntercept = t1;
        } else if (t2 > 0) {
          tIntercept = t2;
        }
      }
    } else if (b < -1e-6) {
      const tLinear = -c / b;
      if (tLinear > 0) {
        tIntercept = tLinear;
      }
    }

    if (tIntercept !== null && Number.isFinite(tIntercept)) {
      let tEffective = tIntercept;
      if (tvy > 0 && target.y + tvy * tEffective > defenseLineY) {
        tEffective = Math.max(0, (defenseLineY - target.y) / tvy);
      }
      const predX = target.x + tvx * tEffective;
      const predY = Math.min(defenseLineY, target.y + tvy * tEffective);
      aimDx = predX - originX;
      aimDy = predY - originY;
    }
  }

  const aimDist = Math.hypot(aimDx, aimDy);
  if (aimDist > 1e-6) {
    return { nx: aimDx / aimDist, ny: aimDy / aimDist };
  }
  const directDist = Math.hypot(rx, ry);
  if (directDist > 1e-6) {
    return { nx: rx / directDist, ny: ry / directDist };
  }
  if (speed > 1e-6) {
    return { nx: projVx / speed, ny: projVy / speed };
  }
  return { nx: 0, ny: -1 };
}

function stepProjectilesAndDamage(state: SimState, events: SimEvent[]): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  if (projLen === 0) {
    return;
  }

  const ashers = state.ashers;
  const asherLen = ashers.length;
  const minX = -PROJECTILE_DESPAWN_MARGIN;
  const maxX = state.world.width + PROJECTILE_DESPAWN_MARGIN;
  const minY = -8;
  const maxY = state.world.height + PROJECTILE_DESPAWN_MARGIN;
  const activeArmorShred = clamp(
    sanitizeFinite(state.cardMods.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(state.cardMods.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const ricochetWorldRadius =
    sanitizeFinite(state.cardMods.ricochetSearchRadius, 0, 0, 10_000) *
    RICOCHET_SEARCH_SCALE;
  const ricochetMaxDistSq = ricochetWorldRadius * ricochetWorldRadius;
  const ricochetBouncedMult = sanitizeFinite(
    state.cardMods.ricochetBouncedDamageMult,
    1,
    0,
    100,
  );

  // Build deterministic spatial grid over engageable ashers once per tick
  let engageableCount = 0;
  let maxAsherRadius = 0;
  if (asherLen > 0) {
    ensureGridCapacity(asherLen);
    gridHead.fill(-1);
    for (let j = asherLen - 1; j >= 0; j -= 1) {
      const asher = ashers[j]!;
      if (asher.hp <= 0 || asher.y + asher.radius <= TOP_ENGAGE_Y) {
        continue;
      }
      if (asher.radius > maxAsherRadius) {
        maxAsherRadius = asher.radius;
      }
      const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
      gridNext[j] = gridHead[cell]!;
      gridHead[cell] = j;
      engageableCount += 1;
    }
  }

  const candidates = sweptCandidatesScratch;
  let survivingWrite = 0;
  let anyAsherKilled = false;

  for (let i = 0; i < projLen; i += 1) {
    const proj = projectiles[i]!;
    if (proj.lifeTicks > 0) {
      proj.prevX = proj.x;
      proj.prevY = proj.y;
    }
    proj.x += proj.vx * FIXED_DT;
    proj.y += proj.vy * FIXED_DT;
    proj.lifeTicks += 1;

    candidates.length = 0;
    if (engageableCount > 0) {
      const pad = proj.radius + maxAsherRadius;
      const segMinX = proj.prevX < proj.x ? proj.prevX : proj.x;
      const segMaxX = proj.prevX > proj.x ? proj.prevX : proj.x;
      const segMinY = proj.prevY < proj.y ? proj.prevY : proj.y;
      const segMaxY = proj.prevY > proj.y ? proj.prevY : proj.y;
      const cMinX = gridCellX(segMinX - pad);
      const cMaxX = gridCellX(segMaxX + pad);
      const cMinY = gridCellY(segMinY - pad);
      const cMaxY = gridCellY(segMaxY + pad);

      for (let cy = cMinY; cy <= cMaxY; cy += 1) {
        const rowOffset = cy * GRID_COLS;
        for (let cx = cMinX; cx <= cMaxX; cx += 1) {
          let idx = gridHead[rowOffset + cx]!;
          while (idx !== -1) {
            const asher = ashers[idx]!;
            if (asher.hp > 0 && !hasHitId(proj.hitIds, asher.id)) {
              if (
                testSweptSegmentCircleInto(
                  proj.prevX,
                  proj.prevY,
                  proj.x,
                  proj.y,
                  asher.x,
                  asher.y,
                  proj.radius + asher.radius,
                  sweptHitScratch,
                )
              ) {
                const startDx = asher.x - proj.prevX;
                const startDy = asher.y - proj.prevY;
                candidates.push({
                  asher,
                  tHit: sweptHitScratch.tHit,
                  distSqFromStart: startDx * startDx + startDy * startDy,
                  hitX: sweptHitScratch.hitX,
                  hitY: sweptHitScratch.hitY,
                });
              }
            }
            idx = gridNext[idx]!;
          }
        }
      }
    }

    if (candidates.length > 1) {
      candidates.sort((a, b) =>
        a.tHit !== b.tHit
          ? a.tHit - b.tHit
          : a.distSqFromStart !== b.distSqFromStart
            ? a.distSqFromStart - b.distSqFromStart
            : a.asher.id - b.asher.id,
      );
    }

    let consumed = false;
    if (candidates.length > 0) {
      const shotAngle = Math.atan2(proj.vy, proj.vx);

      for (let k = 0; k < candidates.length; k += 1) {
        const candidate = candidates[k]!;
        const asher = candidate.asher;
        if (asher.hp <= 0) {
          continue;
        }

        proj.hitIds.push(asher.id);

        applyDamageToAsher(
          state,
          asher,
          {
            rawDamage: proj.damage,
            armorShred: activeArmorShred,
            hitX: candidate.hitX,
            hitY: candidate.hitY,
            angle: shotAngle,
            isCrit: proj.isCrit,
            piercedCount: proj.piercedCount,
          },
          events,
        );
        if (asher.hp <= 0) {
          anyAsherKilled = true;
        }

        if (proj.pierceLeft > 0) {
          proj.pierceLeft -= 1;
          proj.piercedCount += 1;
        } else if (proj.bouncesLeft > 0) {
          let nextTarget: Asher | null = null;
          let bestDistSq = Number.POSITIVE_INFINITY;
          if (ricochetWorldRadius >= 0) {
            const rMinX = gridCellX(candidate.hitX - ricochetWorldRadius);
            const rMaxX = gridCellX(candidate.hitX + ricochetWorldRadius);
            const rMinY = gridCellY(candidate.hitY - ricochetWorldRadius);
            const rMaxY = gridCellY(candidate.hitY + ricochetWorldRadius);
            for (let cy = rMinY; cy <= rMaxY; cy += 1) {
              const rowOffset = cy * GRID_COLS;
              for (let cx = rMinX; cx <= rMaxX; cx += 1) {
                let idx = gridHead[rowOffset + cx]!;
                while (idx !== -1) {
                  const other = ashers[idx]!;
                  if (other.hp > 0 && !hasHitId(proj.hitIds, other.id)) {
                    const dx = other.x - candidate.hitX;
                    const dy = other.y - candidate.hitY;
                    const distSq = dx * dx + dy * dy;
                    if (distSq <= ricochetMaxDistSq) {
                      if (
                        distSq < bestDistSq ||
                        (distSq === bestDistSq && nextTarget !== null && other.id < nextTarget.id)
                      ) {
                        bestDistSq = distSq;
                        nextTarget = other;
                      }
                    }
                  }
                  idx = gridNext[idx]!;
                }
              }
            }
          }

          if (nextTarget !== null) {
            const speed = Math.hypot(proj.vx, proj.vy);
            const { nx, ny } = computeRicochetDirection(
              candidate.hitX,
              candidate.hitY,
              nextTarget,
              proj.vx,
              proj.vy,
              speed,
              state.world.defenseLineY,
            );
            proj.prevX = candidate.hitX;
            proj.prevY = candidate.hitY;
            proj.x = candidate.hitX;
            proj.y = candidate.hitY;
            proj.vx = nx * speed;
            proj.vy = ny * speed;
            proj.bouncesLeft -= 1;
            proj.bouncedCount += 1;
            proj.damage =
              sanitizeFinite(proj.baseDamage, proj.damage, 0) * ricochetBouncedMult;
            consumed = false;
            break;
          }

          proj.x = candidate.hitX;
          proj.y = candidate.hitY;
          consumed = true;
          break;
        } else {
          proj.x = candidate.hitX;
          proj.y = candidate.hitY;
          consumed = true;
          break;
        }
      }
    }

    if (
      !consumed &&
      proj.x >= minX &&
      proj.x <= maxX &&
      proj.y >= minY &&
      proj.y <= maxY
    ) {
      projectiles[survivingWrite] = proj;
      survivingWrite += 1;
    }
  }

  candidates.length = 0;
  projectiles.length = survivingWrite;

  if (anyAsherKilled) {
    let asherWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[asherWrite] = a;
        asherWrite += 1;
      }
    }
    ashers.length = asherWrite;
  }
}

function separateMovingAshers(state: SimState, preMoveYs: Float64Array): void {
  const roadLeft = state.world.roadLeft;
  const roadRight = state.world.roadRight;
  const ashers = state.ashers;
  const asherLen = ashers.length;
  if (asherLen < 2) {
    if (asherLen === 1) {
      const sole = ashers[0]!;
      if (sole.hp > 0 && sole.vy > 0) {
        sole.x = clampRoadX(sole.x, sole.radius, roadLeft, roadRight);
      }
    }
    return;
  }

  ensureGridCapacity(asherLen);
  movingScratch.length = 0;
  let isSortedById = true;
  let prevId = -Infinity;

  for (let i = 0; i < asherLen; i += 1) {
    const asher = ashers[i]!;
    if (asher.hp > 0 && asher.vy > 0) {
      asher.x = clampRoadX(asher.x, asher.radius, roadLeft, roadRight);
      const mIdx = movingScratch.length;
      movingScratch.push(asher);
      movingPreYScratch[mIdx] = preMoveYs[i]!;
      if (asher.id < prevId) {
        isSortedById = false;
      }
      prevId = asher.id;
    }
  }

  const movingLen = movingScratch.length;
  if (movingLen < 2) {
    movingScratch.length = 0;
    return;
  }

  // Keep movingScratch and movingPreYScratch aligned in ascending asher.id order
  if (!isSortedById) {
    for (let i = 1; i < movingLen; i += 1) {
      const keyAsher = movingScratch[i]!;
      const keyPreY = movingPreYScratch[i]!;
      let k = i - 1;
      while (k >= 0 && movingScratch[k]!.id > keyAsher.id) {
        movingScratch[k + 1] = movingScratch[k]!;
        movingPreYScratch[k + 1] = movingPreYScratch[k]!;
        k -= 1;
      }
      movingScratch[k + 1] = keyAsher;
      movingPreYScratch[k + 1] = keyPreY;
    }
  }

  // Insert into deterministic uniform spatial grid (reverse insert preserves ascending index order per cell)
  gridHead.fill(-1);
  let maxRadius = 0;
  for (let i = movingLen - 1; i >= 0; i -= 1) {
    const a = movingScratch[i]!;
    if (a.radius > maxRadius) {
      maxRadius = a.radius;
    }
    const cell = gridCellY(a.y) * GRID_COLS + gridCellX(a.x);
    gridNext[i] = gridHead[cell]!;
    gridHead[cell] = i;
  }

  const midX = (roadLeft + roadRight) / 2;
  const defenseLineY = state.world.defenseLineY;

  for (let i = 0; i < movingLen; i += 1) {
    const a = movingScratch[i]!;
    const preYA = movingPreYScratch[i]!;
    const searchDist = (a.radius + maxRadius) * ASHER_SEPARATION_RATIO + MAX_SEPARATION_X_STEP + 2;
    const cMinX = gridCellX(a.x - searchDist);
    const cMaxX = gridCellX(a.x + searchDist);
    const cMinY = gridCellY(a.y - searchDist);
    const cMaxY = gridCellY(a.y + searchDist);

    let nCount = 0;
    const ax0 = a.x;
    const ay0 = a.y;
    const aRadius = a.radius;
    const marginX = MAX_SEPARATION_X_STEP * 2 + 1;
    const marginY = MAX_SEPARATION_Y_STEP * 2 + 1;
    for (let cy = cMinY; cy <= cMaxY; cy += 1) {
      const rowOffset = cy * GRID_COLS;
      for (let cx = cMinX; cx <= cMaxX; cx += 1) {
        let idx = gridHead[rowOffset + cx]!;
        while (idx !== -1) {
          if (idx > i) {
            const cand = movingScratch[idx]!;
            const pairDist = (aRadius + cand.radius) * ASHER_SEPARATION_RATIO;
            const dx0 = ax0 - cand.x;
            const limX = pairDist + marginX;
            if (dx0 < limX && dx0 > -limX) {
              const dy0 = ay0 - cand.y;
              const limY = pairDist + marginY;
              if (dy0 < limY && dy0 > -limY) {
                neighborScratch[nCount] = idx;
                nCount += 1;
              }
            }
          }
          idx = gridNext[idx]!;
        }
      }
    }

    // Insertion-sort tiny neighbor index list to guarantee exact ascending (a.id, b.id) pair order
    for (let ni = 1; ni < nCount; ni += 1) {
      const key = neighborScratch[ni]!;
      let k = ni - 1;
      while (k >= 0 && neighborScratch[k]! > key) {
        neighborScratch[k + 1] = neighborScratch[k]!;
        k -= 1;
      }
      neighborScratch[k + 1] = key;
    }

    for (let ni = 0; ni < nCount; ni += 1) {
      const j = neighborScratch[ni]!;
      const b = movingScratch[j]!;
      const sumR = a.radius + b.radius;
      if (sumR <= 0) {
        continue;
      }
      const minDist = sumR * ASHER_SEPARATION_RATIO;
      const dx = a.x - b.x;
      const dy = a.y - b.y;
      const distSq = dx * dx + dy * dy;
      if (distSq >= minDist * minDist) {
        continue;
      }

      const weightA = b.radius / sumR;
      const weightB = a.radius / sumR;

      let dirX: number;
      if (Math.abs(dx) > 1e-3) {
        dirX = dx > 0 ? 1 : -1;
      } else {
        const avgX = (a.x + b.x) * 0.5;
        const wideSideDir =
          avgX < midX - 1e-3
            ? 1
            : avgX > midX + 1e-3
              ? -1
              : (a.id + b.id) % 2 === 0
                ? 1
                : -1;
        const aIsLighterOrFaster =
          a.radius !== b.radius
            ? a.radius < b.radius
            : a.vy !== b.vy
              ? a.vy > b.vy
              : a.y !== b.y
                ? a.y < b.y
                : true;
        dirX = aIsLighterOrFaster ? wideSideDir : -wideSideDir;
      }

      const targetAbsDx = Math.sqrt(Math.max(0, minDist * minDist - dy * dy));
      const neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
      const pushX = Math.min(MAX_SEPARATION_X_STEP, neededDx);

      if (pushX > 0) {
        const nextAX = a.x + dirX * pushX * weightA;
        const nextBX = b.x - dirX * pushX * weightB;
        const clampedAX = clampRoadX(nextAX, a.radius, roadLeft, roadRight);
        const clampedBX = clampRoadX(nextBX, b.radius, roadLeft, roadRight);
        const blockedA = nextAX - clampedAX;
        const blockedB = nextBX - clampedBX;
        a.x = clampRoadX(clampedAX - blockedB, a.radius, roadLeft, roadRight);
        b.x = clampRoadX(clampedBX - blockedA, b.radius, roadLeft, roadRight);
      }

      // Smooth Y-yield whenever horizontal separation couldn't clear overlap (no 0.45 dead zone),
      // while clamping each moving asher to y >= preMoveY so separation NEVER drives units backward.
      if (a.y > 0 && b.y > 0) {
        const dxAfter = a.x - b.x;
        const dyAfter = a.y - b.y;
        const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
        if (distAfterSq < minDist * minDist) {
          const distAfter = Math.sqrt(distAfterSq);
          const overlapAfter = minDist - distAfter;
          const pushY = Math.min(MAX_SEPARATION_Y_STEP, overlapAfter * 0.4);
          const dirY =
            Math.abs(dyAfter) > 1e-3
              ? dyAfter > 0
                ? 1
                : -1
              : a.vy !== b.vy
                ? a.vy > b.vy
                  ? 1
                  : -1
                : 1;

          const origAY = a.y;
          const origBY = b.y;
          const preYB = movingPreYScratch[j]!;
          const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
          const bWasEngageable = origBY + b.radius > TOP_ENGAGE_Y;

          const engageMinAY = aWasEngageable
            ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
            : Math.min(origAY, 0.01);
          const engageMinBY = bWasEngageable
            ? Math.min(origBY, Math.max(0.01, TOP_ENGAGE_Y - b.radius + 0.5))
            : Math.min(origBY, 0.01);
          const minAY = Math.max(preYA, engageMinAY);
          const minBY = Math.max(preYB, engageMinBY);
          const maxAY = Math.max(origAY, defenseLineY - 0.5);
          const maxBY = Math.max(origBY, defenseLineY - 0.5);

          a.y = clamp(origAY + dirY * pushY * weightA, minAY, maxAY);
          b.y = clamp(origBY - dirY * pushY * weightB, minBY, maxBY);
        }
      }
    }
  }

  movingScratch.length = 0;
}

function stepAshersAndBreaches(state: SimState, events: SimEvent[]): void {
  if (state.phase !== 'combat') {
    return;
  }

  const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
  const ashers = state.ashers;
  const asherLen = ashers.length;
  ensureGridCapacity(asherLen);
  let writeIdx = 0;

  for (let i = 0; i < asherLen; i += 1) {
    const asher = ashers[i]!;
    const preY = asher.y;
    asher.x += asher.vx * FIXED_DT;
    asher.y += asher.vy * FIXED_DT;

    if (asher.y >= state.world.defenseLineY) {
      const breachDamage =
        breachMult === 1
          ? asher.contactDamage
          : Math.round(asher.contactDamage * breachMult);
      state.hp = Math.max(0, state.hp - breachDamage);
      state.tideState.breachedInTide += 1;
      events.push({
        type: 'turret_hit',
        tick: state.tick,
        targetId: asher.id,
        damage: breachDamage,
        remainingHp: state.hp,
        sourceX: asher.x,
        sourceY: asher.y,
      });
    } else {
      ashers[writeIdx] = asher;
      preMoveYScratch[writeIdx] = preY;
      writeIdx += 1;
    }
  }

  ashers.length = writeIdx;
  separateMovingAshers(state, preMoveYScratch);
  updateTideProgress(state);

  if (state.hp <= 0) {
    state.hp = 0;
    state.phase = 'defeat';
    state.summary = {
      outcome: 'defeat',
      finalTide: state.tide,
      kills: state.kills,
      score: state.score,
      scrap: state.scrap,
      elapsedMs: state.elapsedMs,
    };
    events.push({
      type: 'run_end',
      tick: state.tick,
      outcome: 'defeat',
      finalTide: state.tide,
      kills: state.kills,
      score: state.score,
    });
  }
}

function sanitizeTurretSpec(raw: TurretSpec): TurretSpec {
  return {
    id: raw.id,
    name: raw.name,
    fireRate: sanitizeFinite(raw.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000),
    damage: sanitizeFinite(raw.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000_000),
    critChance: sanitizeFinite(raw.critChance, DEFAULT_TURRET_SPEC.critChance, 0, 1),
    critMultiplier: sanitizeFinite(
      raw.critMultiplier,
      DEFAULT_TURRET_SPEC.critMultiplier,
      1,
      100,
    ),
    projectileSpeed: sanitizeFinite(
      raw.projectileSpeed,
      DEFAULT_TURRET_SPEC.projectileSpeed,
      1,
      100_000,
    ),
    projectileRadius: sanitizeFinite(
      raw.projectileRadius,
      DEFAULT_TURRET_SPEC.projectileRadius,
      0.5,
      200,
    ),
    spreadRad: sanitizeFinite(raw.spreadRad, DEFAULT_TURRET_SPEC.spreadRad, 0, Math.PI / 2),
    projectileCount: Math.trunc(
      sanitizeFinite(raw.projectileCount, DEFAULT_TURRET_SPEC.projectileCount, 1, 64),
    ),
    pierce: Math.trunc(sanitizeFinite(raw.pierce, DEFAULT_TURRET_SPEC.pierce, 0, 1_000)),
    maxHeat: sanitizeFinite(raw.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000),
    heatPerShot: sanitizeFinite(raw.heatPerShot, DEFAULT_TURRET_SPEC.heatPerShot, 0, 1_000_000),
    coolRate: sanitizeFinite(raw.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000),
    overheatCoolRate: sanitizeFinite(
      raw.overheatCoolRate,
      DEFAULT_TURRET_SPEC.overheatCoolRate,
      0,
      1_000_000,
    ),
    overheatUnlockRatio: sanitizeFinite(
      raw.overheatUnlockRatio,
      DEFAULT_TURRET_SPEC.overheatUnlockRatio,
      0,
      1,
    ),
  };
}

export function createSimState(
  seed: number,
  options: CreateSimOptions = {},
): SimState {
  const normalizedSeed = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  const maxHp = sanitizeFinite(options.maxHp ?? DEFAULT_MAX_HP, DEFAULT_MAX_HP, 1, 1_000_000_000);
  const totalTides = Math.trunc(
    sanitizeFinite(options.totalTides ?? DEFAULT_MAX_TIDES, DEFAULT_MAX_TIDES, 1, 1_000),
  );
  const turretSpec = options.turretSpec
    ? sanitizeTurretSpec(options.turretSpec)
    : { ...DEFAULT_TURRET_SPEC };
  const tideProvider = options.tideProvider ?? getDefaultTideConfig;

  const state: SimState = {
    seed: normalizedSeed,
    rngState: initRngState(normalizedSeed),
    tick: 0,
    elapsedMs: 0,
    phase: 'combat',
    world: { ...DEFAULT_WORLD_BOUNDS },
    hp: maxHp,
    maxHp,
    tide: 1,
    totalTides,
    tideProgress: 0,
    tideState: {
      tide: 1,
      name: '第 1 潮',
      isBossTide: false,
      totalToSpawn: 0,
      spawnedCount: 0,
      killedInTide: 0,
      breachedInTide: 0,
      intermissionTicksLeft: 0,
      intermissionDurationTicks: 0,
      pendingUpgradeAfterClear: false,
      tideTick: 0,
      pendingSpawns: [],
    },
    scrap: 0,
    score: 0,
    kills: 0,
    turret: {
      x: TURRET_X,
      y: TURRET_Y,
      aimAngle: DEFAULT_AIM_ANGLE,
      spec: turretSpec,
      fireCooldown: 0,
      heat: 0,
      overheated: false,
      overheatExtraLockTicks: 0,
      recoil: 0,
      shotsFired: 0,
    },
    ashers: [],
    projectiles: [],
    enableUpgrades: options.enableUpgrades ?? true,
    appliedUpgrades: [],
    killHeatRefund: 0,
    clearHealAmount: 0,
    rewardMultiplier: 1,
    cardMods: createDefaultCardModifiers(),
    upgradeChoices: [],
    activeDraftKind: null,
    summary: null,
    nextEntityId: 1,
    lastEvents: [],
  };

  tideProviderRegistry.set(state, tideProvider);
  if (options.upgradeCards !== undefined) {
    registerUpgradeCards(state, options.upgradeCards);
  }
  if (options.fieldTunings !== undefined) {
    registerFieldTunings(state, options.fieldTunings);
  }

  const initEvents: SimEvent[] = [];
  beginTide(state, 1, initEvents, tideProvider);
  state.lastEvents = initEvents;

  return state;
}

export function stepSim(
  state: SimState,
  input: SimInput,
  tideProviderOverride?: TideProvider,
  cardPoolOverride?: readonly UpgradeCardDef[],
  tuningPoolOverride?: readonly FieldTuningDef[],
): readonly SimEvent[] {
  if (state.phase === 'upgrade') {
    const rawIndex = input.selectedCardIndex;
    if (
      typeof rawIndex !== 'number' ||
      !Number.isInteger(rawIndex) ||
      rawIndex < 0 ||
      rawIndex >= state.upgradeChoices.length
    ) {
      state.lastEvents = [];
      return state.lastEvents;
    }

    const choiceIndex = rawIndex === 0 ? 0 : rawIndex;
    const chosen = state.upgradeChoices[choiceIndex]!;
    const chosenKind: TideDraftKind = chosen.kind ?? state.activeDraftKind ?? 'rule_card';
    const applied =
      chosenKind === 'field_tuning'
        ? applyFieldTuning(state, chosen.id, tuningPoolOverride)
        : applyUpgradeCard(state, chosen.id, cardPoolOverride);
    if (!applied) {
      state.lastEvents = [];
      return state.lastEvents;
    }

    state.tick += 1;
    state.elapsedMs = Math.round((state.tick * 1000) / TICK_RATE);

    const events: SimEvent[] = [];
    const clearedTide = state.tide;

    const wasOverheated = state.turret.overheated;
    state.upgradeChoices = [];
    state.activeDraftKind = null;
    state.projectiles = [];
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.fireCooldown = 0;
    state.turret.recoil = 0;

    if (wasOverheated) {
      events.push({
        type: 'overheat',
        tick: state.tick,
        entered: false,
      });
    }

    events.push({
      type: 'upgrade_picked',
      tick: state.tick,
      tide: clearedTide,
      draftKind: chosenKind,
      cardId: chosen.id,
      cardName: chosen.name,
      choiceIndex,
    });

    const provider =
      tideProviderOverride ??
      tideProviderRegistry.get(state) ??
      getDefaultTideConfig;
    beginTide(state, clearedTide + 1, events, provider);

    state.lastEvents = events;
    return events;
  }

  if (
    state.phase === 'victory' ||
    state.phase === 'defeat' ||
    state.phase === 'boss_intro'
  ) {
    state.lastEvents = [];
    return state.lastEvents;
  }

  state.tick += 1;
  state.elapsedMs = Math.round((state.tick * 1000) / TICK_RATE);

  const events: SimEvent[] = [];

  state.turret.recoil = Math.max(0, state.turret.recoil - FIXED_DT * 9);
  for (let i = 0; i < state.ashers.length; i += 1) {
    const asher = state.ashers[i]!;
    if (asher.hitFlashMs > 0) {
      asher.hitFlashMs = Math.max(0, asher.hitFlashMs - FIXED_DT_MS);
    }
  }

  updateTurretAim(state, input);
  stepTurret(state, input, events);
  stepProjectilesAndDamage(state, events);
  stepAshersAndBreaches(state, events);

  if (state.phase === 'combat' || state.phase === 'intermission') {
    const provider =
      tideProviderOverride ??
      tideProviderRegistry.get(state) ??
      getDefaultTideConfig;
    stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
  }

  state.lastEvents = events;
  return events;
}
