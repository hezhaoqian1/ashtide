import {
  BOSS_ENGAGE_Y,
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
// Dedicated Top Boss HP Bar occupies y = 66..108; match campaign getBossEngageY()
// (max(BOSS_ENGAGE_Y, 108 + radius) = 152 for r = 44) so Stress wardens never spawn behind the HUD.
const BOSS_HUD_BOTTOM_Y = 108;

// Module-level preallocated spatial grid & flat unit buffers (zero-GC, rebuilt per call).
// Accelerates placement & Boss-neighbor clearance queries while staying 100% bit-identical
// to full-scan Math.hypot() evaluation.
const STRESS_GRID_CELL_SIZE = 36;
const STRESS_GRID_INV_CELL = 1 / STRESS_GRID_CELL_SIZE;
const STRESS_GRID_COLS = 14; // covers 504px (>= 440px highway width)
const STRESS_GRID_ROWS = 22; // covers 792px (>= 702px engageable highway height)
const STRESS_GRID_CELLS = STRESS_GRID_COLS * STRESS_GRID_ROWS;
const DIST_PRUNE_EPS = 1.000001;
const GRID_RANGE_PAD_PX = 1e-3;
const INV_CREATE_BOSS_WEIGHT = 1 / 0.62;
const INV_REPLENISH_BOSS_WEIGHT = 1 / 0.65;
const INV_BOSS_PAIR_WEIGHT = 1 / 0.45;

const SILENT_EVENTS_SCRATCH: SimEvent[] = [];

const gridHead = new Int32Array(STRESS_GRID_CELLS);
let bufCap = 256;
let unitX = new Float64Array(bufCap);
let unitY = new Float64Array(bufCap);
let unitR = new Float64Array(bufCap);
let unitCell = new Int32Array(bufCap);
let unitNext = new Int32Array(bufCap);
let unitPrev = new Int32Array(bufCap);
let bossSlots = new Int32Array(bufCap);

let gridOriginX = 0;
let gridOriginY = 0;
let bossCount = 0;
let maxNonBossRadius = 0;

function ensureStressBufCapacity(needed: number, copyLen: number): void {
  if (needed <= bufCap) {
    return;
  }
  let nextCap = bufCap;
  while (nextCap < needed) {
    nextCap *= 2;
  }
  const nextX = new Float64Array(nextCap);
  const nextY = new Float64Array(nextCap);
  const nextR = new Float64Array(nextCap);
  const nextCell = new Int32Array(nextCap);
  const nextNext = new Int32Array(nextCap);
  const nextPrev = new Int32Array(nextCap);
  const nextBossSlots = new Int32Array(nextCap);
  if (copyLen > 0) {
    nextX.set(unitX.subarray(0, copyLen));
    nextY.set(unitY.subarray(0, copyLen));
    nextR.set(unitR.subarray(0, copyLen));
    nextCell.set(unitCell.subarray(0, copyLen));
    nextNext.set(unitNext.subarray(0, copyLen));
    nextPrev.set(unitPrev.subarray(0, copyLen));
  }
  if (bossCount > 0) {
    nextBossSlots.set(bossSlots.subarray(0, bossCount));
  }
  bufCap = nextCap;
  unitX = nextX;
  unitY = nextY;
  unitR = nextR;
  unitCell = nextCell;
  unitNext = nextNext;
  unitPrev = nextPrev;
  bossSlots = nextBossSlots;
}

function resetStressSpatialGrid(originX: number, originY: number): void {
  gridOriginX = Number.isFinite(originX) ? originX : ROAD_LEFT;
  gridOriginY = Number.isFinite(originY) ? originY : TOP_ENGAGE_Y;
  gridHead.fill(-1);
  bossCount = 0;
  maxNonBossRadius = 0;
}

function computeStressGridCell(x: number, y: number): number {
  let gx = Math.floor((x - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(gx >= 0)) gx = 0;
  else if (gx >= STRESS_GRID_COLS) gx = STRESS_GRID_COLS - 1;
  let gy = Math.floor((y - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(gy >= 0)) gy = 0;
  else if (gy >= STRESS_GRID_ROWS) gy = STRESS_GRID_ROWS - 1;
  return gy * STRESS_GRID_COLS + gx;
}

function insertIntoNonBossCell(idx: number, cell: number): void {
  const head = gridHead[cell]!;
  unitCell[idx] = cell;
  unitPrev[idx] = -1;
  unitNext[idx] = head;
  if (head >= 0) {
    unitPrev[head] = idx;
  }
  gridHead[cell] = idx;
}

function insertAsherIntoGrid(
  idx: number,
  x: number,
  y: number,
  radius: number,
  isBoss: boolean,
): void {
  ensureStressBufCapacity(idx + 1, idx);
  unitX[idx] = x;
  unitY[idx] = y;
  unitR[idx] = radius;
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    unitCell[idx] = -1;
    unitPrev[idx] = -1;
    unitNext[idx] = -1;
    return;
  }
  if (isBoss) {
    unitCell[idx] = -1;
    unitPrev[idx] = -1;
    unitNext[idx] = -1;
    bossSlots[bossCount] = idx;
    bossCount += 1;
  } else {
    if (radius > maxNonBossRadius) {
      maxNonBossRadius = radius;
    }
    insertIntoNonBossCell(idx, computeStressGridCell(x, y));
  }
}

function moveNonBossUnitInGrid(idx: number, newX: number, newY: number): void {
  unitX[idx] = newX;
  unitY[idx] = newY;
  const oldCell = unitCell[idx]!;
  if (!Number.isFinite(newX) || !Number.isFinite(newY)) {
    if (oldCell >= 0) {
      const prev = unitPrev[idx]!;
      const next = unitNext[idx]!;
      if (prev >= 0) {
        unitNext[prev] = next;
      } else {
        gridHead[oldCell] = next;
      }
      if (next >= 0) {
        unitPrev[next] = prev;
      }
    }
    unitCell[idx] = -1;
    unitPrev[idx] = -1;
    unitNext[idx] = -1;
    return;
  }
  const newCell = computeStressGridCell(newX, newY);
  if (newCell === oldCell) {
    return;
  }
  if (oldCell >= 0) {
    const prev = unitPrev[idx]!;
    const next = unitNext[idx]!;
    if (prev >= 0) {
      unitNext[prev] = next;
    } else {
      gridHead[oldCell] = next;
    }
    if (next >= 0) {
      unitPrev[next] = prev;
    }
  }
  insertIntoNonBossCell(idx, newCell);
}

function evalCreatePlacementScore(
  cx: number,
  cy: number,
  specRadius: number,
  specIsBoss: boolean,
  bestScore: number,
  stopThreshold: number,
): number {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
    return stopThreshold;
  }
  let minEff = stopThreshold;

  // 1. Evaluate all Bosses first (tiny list, tightest clearance penalty -> immediate bound/reject)
  for (let bi = 0; bi < bossCount; bi += 1) {
    const k = bossSlots[bi]!;
    const sumR = specRadius + unitR[k]!;
    if (!(sumR > 0)) continue;
    const dx = cx - unitX[k]!;
    const dy = cy - unitY[k]!;
    if (specIsBoss) {
      const ratioBound = minEff > 0.4725 ? minEff * INV_BOSS_PAIR_WEIGHT : 1.05;
      const maxDist = ratioBound * sumR * DIST_PRUNE_EPS;
      if (dx > maxDist || dx < -maxDist || dy > maxDist || dy < -maxDist) continue;
      if (dx * dx + dy * dy > maxDist * maxDist) continue;
      const ratio = Math.hypot(dx, dy) / sumR;
      const eff = ratio < 1.05 ? ratio - 2 : ratio * 0.45;
      if (eff < minEff) {
        minEff = eff;
        if (minEff <= bestScore) return minEff;
      }
    } else {
      const maxDist = minEff * INV_CREATE_BOSS_WEIGHT * sumR * DIST_PRUNE_EPS;
      if (dx > maxDist || dx < -maxDist || dy > maxDist || dy < -maxDist) continue;
      if (dx * dx + dy * dy > maxDist * maxDist) continue;
      const eff = (Math.hypot(dx, dy) / sumR) * 0.62;
      if (eff < minEff) {
        minEff = eff;
        if (minEff <= bestScore) return minEff;
      }
    }
  }

  // Non-boss clearance is always >= 0; if Boss-Boss overlap already forced minEff <= 0, no non-boss can lower it.
  if (minEff <= 0) {
    return minEff;
  }
  const maxPossibleSumR = specRadius + maxNonBossRadius;
  if (!(maxPossibleSumR > 0)) {
    return minEff;
  }

  const invWeight = specIsBoss ? INV_CREATE_BOSS_WEIGHT : 1;

  // 2. Check the candidate's own cell first for immediate rejection or tighter minEff bound
  let centerGX = Math.floor((cx - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(centerGX >= 0)) centerGX = 0;
  else if (centerGX >= STRESS_GRID_COLS) centerGX = STRESS_GRID_COLS - 1;
  let centerGY = Math.floor((cy - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(centerGY >= 0)) centerGY = 0;
  else if (centerGY >= STRESS_GRID_ROWS) centerGY = STRESS_GRID_ROWS - 1;
  const centerCell = centerGY * STRESS_GRID_COLS + centerGX;

  for (let k = gridHead[centerCell]!; k >= 0; k = unitNext[k]!) {
    const sumR = specRadius + unitR[k]!;
    if (!(sumR > 0)) continue;
    const maxDist = minEff * invWeight * sumR * DIST_PRUNE_EPS;
    const dx = cx - unitX[k]!;
    if (dx > maxDist || dx < -maxDist) continue;
    const dy = cy - unitY[k]!;
    if (dy > maxDist || dy < -maxDist) continue;
    if (dx * dx + dy * dy > maxDist * maxDist) continue;
    const ratio = Math.hypot(dx, dy) / sumR;
    const eff = specIsBoss ? ratio * 0.62 : ratio;
    if (eff < minEff) {
      minEff = eff;
      if (minEff <= bestScore) return minEff;
    }
  }

  if (minEff <= 0) {
    return minEff;
  }

  // 3. Scan only grid cells intersecting the shrunken [cx +/- range, cy +/- range] AABB
  const range = minEff * invWeight * maxPossibleSumR * DIST_PRUNE_EPS + GRID_RANGE_PAD_PX;
  let cellMinX = Math.floor((cx - range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMinX >= 0)) cellMinX = 0;
  else if (cellMinX >= STRESS_GRID_COLS) cellMinX = STRESS_GRID_COLS - 1;
  let cellMaxX = Math.floor((cx + range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMaxX >= 0)) cellMaxX = 0;
  else if (cellMaxX >= STRESS_GRID_COLS) cellMaxX = STRESS_GRID_COLS - 1;
  let cellMinY = Math.floor((cy - range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMinY >= 0)) cellMinY = 0;
  else if (cellMinY >= STRESS_GRID_ROWS) cellMinY = STRESS_GRID_ROWS - 1;
  let cellMaxY = Math.floor((cy + range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMaxY >= 0)) cellMaxY = 0;
  else if (cellMaxY >= STRESS_GRID_ROWS) cellMaxY = STRESS_GRID_ROWS - 1;

  for (let gy = cellMinY; gy <= cellMaxY; gy += 1) {
    const rowOffset = gy * STRESS_GRID_COLS;
    for (let gx = cellMinX; gx <= cellMaxX; gx += 1) {
      const cell = rowOffset + gx;
      if (cell === centerCell) continue;
      for (let k = gridHead[cell]!; k >= 0; k = unitNext[k]!) {
        const sumR = specRadius + unitR[k]!;
        if (!(sumR > 0)) continue;
        const maxDist = minEff * invWeight * sumR * DIST_PRUNE_EPS;
        const dx = cx - unitX[k]!;
        if (dx > maxDist || dx < -maxDist) continue;
        const dy = cy - unitY[k]!;
        if (dy > maxDist || dy < -maxDist) continue;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;
        const ratio = Math.hypot(dx, dy) / sumR;
        const eff = specIsBoss ? ratio * 0.62 : ratio;
        if (eff < minEff) {
          minEff = eff;
          if (minEff <= bestScore) return minEff;
        }
      }
    }
  }

  return minEff;
}

function evalReplenishCandidateClearance(
  cx: number,
  cy: number,
  specRadius: number,
  specIsBoss: boolean,
  bestClearance: number,
  stopThreshold: number,
): number {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
    return stopThreshold;
  }
  let minRatio = stopThreshold;

  // 1. Evaluate all live Bosses first (preserving exact bossPad AABB semantics)
  for (let bi = 0; bi < bossCount; bi += 1) {
    const k = bossSlots[bi]!;
    const sumR = specRadius + unitR[k]!;
    if (!(sumR > 0)) continue;
    const dx = cx - unitX[k]!;
    const bossPad = specIsBoss ? 1.8 : 1.55;
    const padLimit = sumR * bossPad;
    if (dx > padLimit || dx < -padLimit) continue;
    const dy = cy - unitY[k]!;
    if (dy > padLimit || dy < -padLimit) continue;
    if (specIsBoss) {
      const ratioBound = minRatio > 0.4725 ? minRatio * INV_BOSS_PAIR_WEIGHT : 1.05;
      const maxDist = ratioBound * sumR * DIST_PRUNE_EPS;
      if (dx * dx + dy * dy > maxDist * maxDist) continue;
      const rawRatio = Math.hypot(dx, dy) / sumR;
      const ratio = rawRatio < 1.05 ? rawRatio - 2 : rawRatio * 0.45;
      if (ratio < minRatio) {
        minRatio = ratio;
        if (minRatio <= bestClearance) return minRatio;
      }
    } else {
      const maxDist = minRatio * INV_REPLENISH_BOSS_WEIGHT * sumR * DIST_PRUNE_EPS;
      if (dx > maxDist || dx < -maxDist || dy > maxDist || dy < -maxDist) continue;
      if (dx * dx + dy * dy > maxDist * maxDist) continue;
      const ratio = (Math.hypot(dx, dy) / sumR) * 0.65;
      if (ratio < minRatio) {
        minRatio = ratio;
        if (minRatio <= bestClearance) return minRatio;
      }
    }
  }

  if (minRatio <= 0) {
    return minRatio;
  }
  const maxPossibleSumR = specRadius + maxNonBossRadius;
  if (!(maxPossibleSumR > 0)) {
    return minRatio;
  }

  const invWeight = specIsBoss ? INV_REPLENISH_BOSS_WEIGHT : 1;
  const nonBossPad = specIsBoss ? 1.55 : 1.1;

  // 2. Check the candidate's own cell first for fast reject / bound tightening
  let centerGX = Math.floor((cx - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(centerGX >= 0)) centerGX = 0;
  else if (centerGX >= STRESS_GRID_COLS) centerGX = STRESS_GRID_COLS - 1;
  let centerGY = Math.floor((cy - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(centerGY >= 0)) centerGY = 0;
  else if (centerGY >= STRESS_GRID_ROWS) centerGY = STRESS_GRID_ROWS - 1;
  const centerCell = centerGY * STRESS_GRID_COLS + centerGX;

  for (let k = gridHead[centerCell]!; k >= 0; k = unitNext[k]!) {
    const sumR = specRadius + unitR[k]!;
    if (!(sumR > 0)) continue;
    const padLimit = sumR * nonBossPad;
    const tightLimit = minRatio * invWeight * sumR * DIST_PRUNE_EPS;
    const maxAxis = tightLimit < padLimit ? tightLimit : padLimit;
    const dx = cx - unitX[k]!;
    if (dx > maxAxis || dx < -maxAxis) continue;
    const dy = cy - unitY[k]!;
    if (dy > maxAxis || dy < -maxAxis) continue;
    if (dx * dx + dy * dy > tightLimit * tightLimit) continue;
    const rawRatio = Math.hypot(dx, dy) / sumR;
    const ratio = specIsBoss ? rawRatio * 0.65 : rawRatio;
    if (ratio < minRatio) {
      minRatio = ratio;
      if (minRatio <= bestClearance) return minRatio;
    }
  }

  if (minRatio <= 0) {
    return minRatio;
  }

  // 3. Scan only grid cells intersecting the shrunken search range
  const rawRange = minRatio * invWeight * maxPossibleSumR * DIST_PRUNE_EPS;
  const padRange = nonBossPad * maxPossibleSumR;
  const range = (rawRange < padRange ? rawRange : padRange) + GRID_RANGE_PAD_PX;
  let cellMinX = Math.floor((cx - range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMinX >= 0)) cellMinX = 0;
  else if (cellMinX >= STRESS_GRID_COLS) cellMinX = STRESS_GRID_COLS - 1;
  let cellMaxX = Math.floor((cx + range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMaxX >= 0)) cellMaxX = 0;
  else if (cellMaxX >= STRESS_GRID_COLS) cellMaxX = STRESS_GRID_COLS - 1;
  let cellMinY = Math.floor((cy - range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMinY >= 0)) cellMinY = 0;
  else if (cellMinY >= STRESS_GRID_ROWS) cellMinY = STRESS_GRID_ROWS - 1;
  let cellMaxY = Math.floor((cy + range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMaxY >= 0)) cellMaxY = 0;
  else if (cellMaxY >= STRESS_GRID_ROWS) cellMaxY = STRESS_GRID_ROWS - 1;

  for (let gy = cellMinY; gy <= cellMaxY; gy += 1) {
    const rowOffset = gy * STRESS_GRID_COLS;
    for (let gx = cellMinX; gx <= cellMaxX; gx += 1) {
      const cell = rowOffset + gx;
      if (cell === centerCell) continue;
      for (let k = gridHead[cell]!; k >= 0; k = unitNext[k]!) {
        const sumR = specRadius + unitR[k]!;
        if (!(sumR > 0)) continue;
        const padLimit = sumR * nonBossPad;
        const tightLimit = minRatio * invWeight * sumR * DIST_PRUNE_EPS;
        const maxAxis = tightLimit < padLimit ? tightLimit : padLimit;
        const dx = cx - unitX[k]!;
        if (dx > maxAxis || dx < -maxAxis) continue;
        const dy = cy - unitY[k]!;
        if (dy > maxAxis || dy < -maxAxis) continue;
        if (dx * dx + dy * dy > tightLimit * tightLimit) continue;
        const rawRatio = Math.hypot(dx, dy) / sumR;
        const ratio = specIsBoss ? rawRatio * 0.65 : rawRatio;
        if (ratio < minRatio) {
          minRatio = ratio;
          if (minRatio <= bestClearance) return minRatio;
        }
      }
    }
  }

  return minRatio;
}

function evalMoverRelocationClearance(
  cx: number,
  cy: number,
  uRadius: number,
  skipIdx: number,
  bestClear: number,
  stopThreshold: number,
): number {
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
    return stopThreshold;
  }
  let minEff = stopThreshold;

  // 1. Check all live Bosses first (typically 1-2 units; 0.62 penalty factor -> fast reject)
  for (let bi = 0; bi < bossCount; bi += 1) {
    const k = bossSlots[bi]!;
    if (k === skipIdx) continue;
    const oSumR = uRadius + unitR[k]!;
    if (!(oSumR > 0)) continue;
    const maxDist = minEff * INV_CREATE_BOSS_WEIGHT * oSumR * DIST_PRUNE_EPS;
    const dx = cx - unitX[k]!;
    if (dx > maxDist || dx < -maxDist) continue;
    const dy = cy - unitY[k]!;
    if (dy > maxDist || dy < -maxDist) continue;
    if (dx * dx + dy * dy > maxDist * maxDist) continue;
    const eff = (Math.hypot(dx, dy) / oSumR) * 0.62;
    if (eff < minEff) {
      minEff = eff;
      if (minEff <= bestClear) return minEff;
    }
  }

  if (minEff <= 0) {
    return minEff;
  }
  const maxPossibleSumR = uRadius + maxNonBossRadius;
  if (!(maxPossibleSumR > 0)) {
    return minEff;
  }

  // 2. Check the candidate's own cell first for immediate rejection or tighter minEff bound
  let centerGX = Math.floor((cx - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(centerGX >= 0)) centerGX = 0;
  else if (centerGX >= STRESS_GRID_COLS) centerGX = STRESS_GRID_COLS - 1;
  let centerGY = Math.floor((cy - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(centerGY >= 0)) centerGY = 0;
  else if (centerGY >= STRESS_GRID_ROWS) centerGY = STRESS_GRID_ROWS - 1;
  const centerCell = centerGY * STRESS_GRID_COLS + centerGX;

  for (let k = gridHead[centerCell]!; k >= 0; k = unitNext[k]!) {
    if (k === skipIdx) continue;
    const oSumR = uRadius + unitR[k]!;
    if (!(oSumR > 0)) continue;
    const maxDist = minEff * oSumR * DIST_PRUNE_EPS;
    const dx = cx - unitX[k]!;
    if (dx > maxDist || dx < -maxDist) continue;
    const dy = cy - unitY[k]!;
    if (dy > maxDist || dy < -maxDist) continue;
    if (dx * dx + dy * dy > maxDist * maxDist) continue;
    const eff = Math.hypot(dx, dy) / oSumR;
    if (eff < minEff) {
      minEff = eff;
      if (minEff <= bestClear) return minEff;
    }
  }

  if (minEff <= 0) {
    return minEff;
  }

  // 3. Scan only grid cells intersecting [cx +/- range, cy +/- range]
  const range = minEff * maxPossibleSumR * DIST_PRUNE_EPS + GRID_RANGE_PAD_PX;
  let cellMinX = Math.floor((cx - range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMinX >= 0)) cellMinX = 0;
  else if (cellMinX >= STRESS_GRID_COLS) cellMinX = STRESS_GRID_COLS - 1;
  let cellMaxX = Math.floor((cx + range - gridOriginX) * STRESS_GRID_INV_CELL);
  if (!(cellMaxX >= 0)) cellMaxX = 0;
  else if (cellMaxX >= STRESS_GRID_COLS) cellMaxX = STRESS_GRID_COLS - 1;
  let cellMinY = Math.floor((cy - range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMinY >= 0)) cellMinY = 0;
  else if (cellMinY >= STRESS_GRID_ROWS) cellMinY = STRESS_GRID_ROWS - 1;
  let cellMaxY = Math.floor((cy + range - gridOriginY) * STRESS_GRID_INV_CELL);
  if (!(cellMaxY >= 0)) cellMaxY = 0;
  else if (cellMaxY >= STRESS_GRID_ROWS) cellMaxY = STRESS_GRID_ROWS - 1;

  for (let gy = cellMinY; gy <= cellMaxY; gy += 1) {
    const rowOffset = gy * STRESS_GRID_COLS;
    for (let gx = cellMinX; gx <= cellMaxX; gx += 1) {
      const cell = rowOffset + gx;
      if (cell === centerCell) continue;
      for (let k = gridHead[cell]!; k >= 0; k = unitNext[k]!) {
        if (k === skipIdx) continue;
        const oSumR = uRadius + unitR[k]!;
        if (!(oSumR > 0)) continue;
        const maxDist = minEff * oSumR * DIST_PRUNE_EPS;
        const dx = cx - unitX[k]!;
        if (dx > maxDist || dx < -maxDist) continue;
        const dy = cy - unitY[k]!;
        if (dy > maxDist || dy < -maxDist) continue;
        if (dx * dx + dy * dy > maxDist * maxDist) continue;
        const eff = Math.hypot(dx, dy) / oSumR;
        if (eff < minEff) {
          minEff = eff;
          if (minEff <= bestClear) return minEff;
        }
      }
    }
  }

  return minEff;
}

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
  SILENT_EVENTS_SCRATCH.length = 0;
  try {
    const placed = state.ashers;
    resetStressSpatialGrid(state.world.roadLeft, TOP_ENGAGE_Y);
    ensureStressBufCapacity(placed.length + safeCount, 0);
    for (let k = 0; k < placed.length; k += 1) {
      const existing = placed[k]!;
      if (existing.hp > 0) {
        insertAsherIntoGrid(k, existing.x, existing.y, existing.radius, existing.isBoss);
      } else {
        unitCell[k] = -1;
        unitPrev[k] = -1;
        unitNext[k] = -1;
      }
    }

    for (let i = 0; i < safeCount; i += 1) {
      const spec = pickStressAsherSpec(i, liveWardens);
      const specIsBoss = Boolean(spec.isBoss);
      if (specIsBoss) {
        liveWardens += 1;
      }
      const row = Math.floor(i / cols);
      const col = i % cols;
      const staggerX = (row % 2) * (colSpan * 0.35);
      const maxJitterX = spec.radius > 14 ? 3 : 6;
      const jitterX = nextRange(state, -maxJitterX, maxJitterX);
      const jitterY = nextRange(state, -4, 4);
      const bossWallMargin = specIsBoss ? 52 : 0;
      const minX = state.world.roadLeft + spec.radius + bossWallMargin;
      const maxX = state.world.roadRight - spec.radius - bossWallMargin;
      const rawX = roadInnerLeft + col * colSpan + staggerX + jitterX;
      let laneX = rawX < minX ? minX : rawX > maxX ? maxX : rawX;
      const safeSpecRadius = Number.isFinite(spec.radius) && spec.radius > 0 ? spec.radius : 0;
      const unitMinY = specIsBoss
        ? Math.min(maxY, Math.max(minY, Math.max(BOSS_ENGAGE_Y, BOSS_HUD_BOTTOM_Y + safeSpecRadius)))
        : minY;
      const rawY = minY + row * rowSpan + jitterY;
      let laneY = rawY < unitMinY ? unitMinY : rawY > maxY ? maxY : rawY;

      // Ensure initial grid slots respect strict clearance against already-placed units
      // (especially around colossal r=44 Boss wardens where rowSpan=34 < 0.55*(44+20)=35.2).
      if (placed.length > 0) {
        const initialScore = evalCreatePlacementScore(
          laneX,
          laneY,
          spec.radius,
          specIsBoss,
          Number.NEGATIVE_INFINITY,
          0.8,
        );
        if (initialScore < 0.8) {
          const spanX = Math.max(0, maxX - minX);
          const spanY = Math.max(1, maxY - minY);
          const baseFracX = (laneX - minX) / Math.max(1, spanX);
          const baseFracY = (laneY - minY) / spanY;
          let bestX = laneX;
          let bestY = laneY;
          let bestScore = initialScore;
          const maxTries = 128;
          for (let c = 1; c <= maxTries; c += 1) {
            const fx = (baseFracX + c * 0.61803398875) % 1;
            const fy = (baseFracY + c * 0.38196601125) % 1;
            const cx = minX + fx * spanX;
            const cy = minY + fy * spanY;
            if (cy < unitMinY) {
              continue;
            }
            const sc = evalCreatePlacementScore(
              cx,
              cy,
              spec.radius,
              specIsBoss,
              bestScore,
              0.92,
            );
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
      }

      const asher = spawnAsherFromSpec(state, spec, laneX, SILENT_EVENTS_SCRATCH, laneY);
      const asherIdx = placed.length - 1;
      if (asher.hp > 0) {
        insertAsherIntoGrid(asherIdx, asher.x, asher.y, asher.radius, asher.isBoss);
      } else {
        ensureStressBufCapacity(asherIdx + 1, asherIdx);
        unitCell[asherIdx] = -1;
        unitPrev[asherIdx] = -1;
        unitNext[asherIdx] = -1;
      }
      if (asher.isBoss) {
        asher.entranceComplete = true;
        asher.vy = asher.speed;
        // Relocate any earlier-placed non-boss neighbor within 1.12 * sumR of the colossal Boss
        // into a verified open pocket against ALL placed units (never pushing onto another mover).
        const bossSpanX = Math.max(0, state.world.roadRight - state.world.roadLeft);
        const bossSpanY = Math.max(1, maxY - minY);
        for (let j = 0; j < placed.length; j += 1) {
          const u = placed[j]!;
          if (u === asher || u.isBoss || u.hp <= 0) {
            continue;
          }
          const sumR = asher.radius + u.radius;
          const clearDist = sumR * 1.12;
          const bdx = u.x - asher.x;
          if (bdx >= clearDist || bdx <= -clearDist) {
            continue;
          }
          const bdy = u.y - asher.y;
          if (bdy >= clearDist || bdy <= -clearDist) {
            continue;
          }
          if (Math.hypot(bdx, bdy) < clearDist) {
            const uMinX = state.world.roadLeft + u.radius;
            const uMaxX = state.world.roadRight - u.radius;
            const uSpanX = Math.max(1, uMaxX - uMinX);
            const uBaseFracX = (u.x - uMinX) / uSpanX;
            const uBaseFracY = (u.y - minY) / bossSpanY;
            const uMoveSpanX = Math.max(0, bossSpanX - u.radius * 2);
            let bestX = u.x;
            let bestY = u.y;
            let bestClear = -1;
            for (let c = 1; c <= 40; c += 1) {
              const fx = (uBaseFracX + c * 0.61803398875 + j * 0.13) % 1;
              const fy = (uBaseFracY + c * 0.38196601125 + j * 0.07) % 1;
              const cx = uMinX + fx * uMoveSpanX;
              const cy = minY + fy * bossSpanY;
              const minEff = evalMoverRelocationClearance(
                cx,
                cy,
                u.radius,
                j,
                bestClear,
                0.85,
              );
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
            moveNonBossUnitInGrid(j, bestX, bestY);
          }
        }
      }
    }
  } finally {
    SILENT_EVENTS_SCRATCH.length = 0;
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
  SILENT_EVENTS_SCRATCH.length = 0;
  try {
    const spawnTopY = TOP_ENGAGE_Y + 18;
    const maxBandSpanY = 64;
    const maxFieldY = Math.max(spawnTopY + maxBandSpanY, state.world.defenseLineY - 140);
    const fullFieldSpanY = Math.max(1, maxFieldY - spawnTopY);

    const liveAshers = state.ashers;
    resetStressSpatialGrid(state.world.roadLeft, TOP_ENGAGE_Y);
    ensureStressBufCapacity(liveAshers.length + deficit, 0);
    for (let k = 0; k < liveAshers.length; k += 1) {
      const existing = liveAshers[k]!;
      if (existing.hp > 0) {
        insertAsherIntoGrid(k, existing.x, existing.y, existing.radius, existing.isBoss);
      } else {
        unitCell[k] = -1;
        unitPrev[k] = -1;
        unitNext[k] = -1;
      }
    }

    for (let i = 0; i < deficit; i += 1) {
      const slotIndex = state.nextEntityId + i;
      const spec = pickStressAsherSpec(slotIndex, liveWardens);
      const specIsBoss = Boolean(spec.isBoss);
      if (specIsBoss) {
        liveWardens += 1;
      }
      // For immovable r=44 Boss wardens, enforce >= 52px flank clearance from both road walls
      // so armored movers (d=40px) can never get pinned between a wall and a weight=0 Boss,
      // and clamp top spawn Y to >= max(BOSS_ENGAGE_Y, 108 + radius) so wardens clear the Top Boss HP Bar.
      const bossWallMargin = specIsBoss ? 52 : 0;
      const minX = state.world.roadLeft + spec.radius + bossWallMargin;
      const maxX = Math.max(minX, state.world.roadRight - spec.radius - bossWallMargin);
      const spanX = Math.max(0, maxX - minX);
      const safeSpecRadius = Number.isFinite(spec.radius) && spec.radius > 0 ? spec.radius : 0;
      const unitSpawnTopY = specIsBoss
        ? Math.max(spawnTopY, Math.max(BOSS_ENGAGE_Y, BOSS_HUD_BOTTOM_Y + safeSpecRadius))
        : spawnTopY;
      const baseX = nextRange(state, minX, maxX);
      const baseY = unitSpawnTopY + nextRange(state, 0, maxBandSpanY);
      const bossMaxY = specIsBoss
        ? Math.min(maxFieldY, unitSpawnTopY + 200)
        : maxFieldY;
      const effectiveFieldSpanY = Math.max(1, bossMaxY - unitSpawnTopY);

      // Evaluate deterministic clearance candidates derived from (baseX, baseY):
      // prefer the top entry band first, then widen into open highway lanes across [unitSpawnTopY, bossMaxY]
      // so 200-unit stress replenishment never overpacks the top strip past geometric packing density.
      let bestX = baseX;
      let bestY = baseY;
      let bestClearance = -1;
      const primaryCandidates = 16;
      const fieldCols = 8;
      const fieldRows = 5;
      const totalCandidates = primaryCandidates + fieldCols * fieldRows;
      const seedFracX = (baseX - minX) / Math.max(1, spanX);
      const seedFracY = (baseY - unitSpawnTopY) / maxBandSpanY;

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
          cy = unitSpawnTopY + fracY * (maxBandSpanY + 32);
        } else {
          const fi = c - primaryCandidates;
          const col = fi % fieldCols;
          const row = Math.floor(fi / fieldCols);
          const fracX = ((col + 0.5) / fieldCols + seedFracX * 0.125) % 1;
          const fracY = ((row + 0.5) / fieldRows + seedFracY * 0.1) % 1;
          cx = minX + fracX * spanX;
          cy = unitSpawnTopY + fracY * effectiveFieldSpanY;
        }

        const minRatio = evalReplenishCandidateClearance(
          cx,
          cy,
          spec.radius,
          specIsBoss,
          bestClearance,
          0.95,
        );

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
          const cy = unitSpawnTopY + fracY * effectiveFieldSpanY;

          const minRatio = evalReplenishCandidateClearance(
            cx,
            cy,
            spec.radius,
            specIsBoss,
            bestClearance,
            0.85,
          );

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

      const asher = spawnAsherFromSpec(state, spec, bestX, SILENT_EVENTS_SCRATCH, bestY);
      const asherIdx = liveAshers.length - 1;
      if (asher.hp > 0) {
        insertAsherIntoGrid(asherIdx, asher.x, asher.y, asher.radius, asher.isBoss);
      } else {
        ensureStressBufCapacity(asherIdx + 1, asherIdx);
        unitCell[asherIdx] = -1;
        unitPrev[asherIdx] = -1;
        unitNext[asherIdx] = -1;
      }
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
          const clearDist = sumR * 1.12;
          const bdx = u.x - asher.x;
          if (bdx >= clearDist || bdx <= -clearDist) {
            continue;
          }
          const bdy = u.y - asher.y;
          if (bdy >= clearDist || bdy <= -clearDist) {
            continue;
          }
          if (Math.hypot(bdx, bdy) < clearDist) {
            const uMinX = state.world.roadLeft + u.radius;
            const uMaxX = state.world.roadRight - u.radius;
            const uSpanX = Math.max(1, uMaxX - uMinX);
            const uBaseFracX = (u.x - uMinX) / uSpanX;
            const uBaseFracY = (u.y - spawnTopY) / fullFieldSpanY;
            const uMoveSpanX = Math.max(0, roadSpanX - u.radius * 2);
            let uBestX = u.x;
            let uBestY = u.y;
            let uBestClear = -1;
            for (let c = 1; c <= 128; c += 1) {
              const fx = ((uBaseFracX + c * 0.7548776662466927 + j * 0.13) % 1 + 1) % 1;
              const fy = ((uBaseFracY + c * 0.5698402909980532 + j * 0.07) % 1 + 1) % 1;
              const ucx = uMinX + fx * uMoveSpanX;
              const ucy = spawnTopY + fy * fullFieldSpanY;
              const minEff = evalMoverRelocationClearance(
                ucx,
                ucy,
                u.radius,
                j,
                uBestClear,
                0.85,
              );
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
            moveNonBossUnitInGrid(j, uBestX, uBestY);
          }
        }
      }
    }
  } finally {
    SILENT_EVENTS_SCRATCH.length = 0;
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
