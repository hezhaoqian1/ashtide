import { UPGRADE_CARDS } from '../data/cards.ts';
import type {
  FieldTuningDef,
  RecoilTier,
  TurretDelivery,
  UpgradeCardDef,
} from '../data/types.ts';
import {
  AIM_Y_MIN_OFFSET,
  ARMOR_MITIGATION_SCALE,
  BOSS_CORRIDOR_HALF_WIDTH,
  BOSS_ENGAGE_Y,
  BOSS_ENTRANCE_SPEED_MULT,
  DEFAULT_AIM_ANGLE,
  DEFAULT_MAX_HP,
  DEFAULT_MAX_TIDES,
  DEFAULT_THROTTLE_TIER,
  DEFAULT_TURRET_SPEC,
  DEFAULT_WORLD_BOUNDS,
  FIXED_DT,
  FIXED_DT_MS,
  INTERMISSION_COOL_MULTIPLIER,
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  MIN_BOSS_ENTRANCE_SPEED,
  MIN_MOVING_ASHER_SPEED,
  PROJECTILE_DESPAWN_MARGIN,
  REDLINE_DAMAGE_BONUS,
  REDLINE_MAX_RATIO,
  REDLINE_MIN_RATIO,
  RICOCHET_SEARCH_SCALE,
  ROAD_TO_WORLD_SCALE,
  TICK_RATE,
  TOP_ENGAGE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
  clampThrottleTier,
  getThrottleTierSpec,
  isInRedlineZone,
} from './constants.ts';
import {
  SCORCH_HEXER_STOP_TOLERANCE_PX,
  clampRangedReentryCooldown,
  computeAshlingEffectiveHardness,
  isHeatRangedChargingBraced,
  shouldShieldBlockPierce,
} from './ashlings.ts';
import { initRngState, nextFloat, nextRange } from './rng.ts';
import {
  beginTide,
  computeHardness,
  computeHitFlashMs,
  fastForwardSimToTide,
  getDefaultTideConfig,
  getTideHpScale,
  isBossCorridorActive,
  isBossEntering,
  makeSummonedAsherSpec,
  registerTideProvider,
  resolveTideProvider,
  sanitizeFinite,
  spawnAsherFromSpec,
  stepTideSpawner,
  updateTideProgress,
} from './tide.ts';
import {
  computeShieldTetherReduction,
  getActiveTidebringerRuleOverride,
  getActiveTidebringerRuleOverrideFromAshers,
  maybeTriggerTidebringerChargeInterrupt,
  notifySummonedEscortKilled,
  resolveTidebringerPhaseGate,
  stepTidebringerAbilities,
  syncTidebringerPhase1Entrance,
  transitionTidebringerPhase,
  type TidebringerAbilityCallbacks,
  type TidebringerPhaseTransitionPending,
  type TidebringerSummonHelpers,
} from './tidebringer.ts';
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
  TurretState,
} from './types.ts';

export const MAX_BURN_ZONES = 16;

const FIRE_COOLDOWN_EPS = 1e-9;
const MAX_SHOTS_PER_TICK = 4;
const ASHER_SEPARATION_RATIO = 0.98;
const MAX_SEPARATION_X_STEP = 2.6;
const MAX_SEPARATION_Y_STEP = 1.2;
const MAX_TICK_LATERAL_STEP = 4.0;
const MAX_SEPARATION_FWD_MULT = 1.55;
const KNOCKBACK_OVERLAP_RATIO = 0.96;
const KNOCKBACK_EDGE_EPS = 0.01;
const CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO = 0.92;
const BOSS_PARTING_MAX_Y = 520;
const BOSS_PARTING_MAX_STEP_X = 2.2;
const MORTAR_DEFENSE_LINE_MARGIN = 12;
const BLADE_DEFENSE_LINE_MARGIN = 24;
const BLADE_MIN_APEX_DIST = TURRET_MUZZLE_LENGTH + 24;
const BLADE_MAX_FLANK_ARC = 24;

function isValidTurretDelivery(value: unknown): value is TurretDelivery {
  return (
    value === 'pierce_slug' ||
    value === 'rapid_stream' ||
    value === 'delayed_mortar' ||
    value === 'breach_scatter' ||
    value === 'escalating_lance' ||
    value === 'returning_blade'
  );
}

function isValidRecoilTier(value: unknown): value is RecoilTier {
  return value === 'light' || value === 'medium' || value === 'heavy';
}

function isAsherInvulnerable(asher: Asher): boolean {
  return (asher.phaseTransitionTicks ?? 0) > 0 || isBossEntering(asher);
}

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
let preMoveXScratch = new Float64Array(512);
let preMoveYScratch = new Float64Array(512);
let movingPreXScratch = new Float64Array(512);
let movingPreYScratch = new Float64Array(512);
let stationaryPreXScratch = new Float64Array(512);
let moverRadiusGroupScratch = new Int32Array(512);
let movingOrderScratch = new Int32Array(512);
let statBrakeExemptScratch = new Uint8Array(512);
let tookLocalGapClusterScratch = new Int32Array(512);
let tookLocalGapXScratch = new Float64Array(512);
const kbGridHead = new Int32Array(GRID_CELL_COUNT);
let kbGridNext = new Int32Array(512);
let kbRowXScratch = new Float64Array(512);
let kbRowYScratch = new Float64Array(512);
let kbRowMinDistSqScratch = new Float64Array(512);
let kbIntervalStartScratch = new Float64Array(512);
let kbIntervalEndScratch = new Float64Array(512);
const KB_BLOCKED_HALF_PX_LEN = 2048;
const kbBlockedRadiusHalfPx = new Float64Array(KB_BLOCKED_HALF_PX_LEN);
let statVisitedScratch = new Uint8Array(512);
let statClusterScratch = new Int32Array(512);
let statSortedByXScratch = new Int32Array(512);
let statPushDirScratch = new Int8Array(512);
let approachDirIntentScratch = new Int8Array(512);
let uniqueRadiiScratch = new Float64Array(64);
let groupClusterStartScratch = new Int32Array(64);
let groupClusterEndScratch = new Int32Array(64);
let clusterMemberOffsetScratch = new Int32Array(256);
let clusterMemberLenScratch = new Int32Array(256);
let clusterLeftScratch = new Float64Array(256);
let clusterRightScratch = new Float64Array(256);
let clusterTopYScratch = new Float64Array(256);
let clusterMaxYScratch = new Float64Array(256);
let clusterMinIdScratch = new Int32Array(256);
let clusterFlagsScratch = new Uint8Array(256);
let clusterGapOffsetScratch = new Int32Array(256);
let clusterGapCountScratch = new Int32Array(256);
let clusterMembersScratch = new Int32Array(1024);
let clusterGapXScratch = new Float64Array(1024);
let clusterGapClearanceScratch = new Float64Array(1024);
let pairAScratch = new Int32Array(2048);
let pairBScratch = new Int32Array(2048);
const bestGapScratch = { x: 0, clearance: 0 };
const movingScratch: Asher[] = [];
const stationaryScratch: Asher[] = [];
const removedSummonedEscortsScratch: Asher[] = [];
const sweptCandidatesScratch: MutableSweptHitCandidate[] = [];
let sweptCandidateCount = 0;
const sweptCandidatePool: MutableSweptHitCandidate[] = [];
let sweptCandidatePoolPeak = 0;
const blastTargetsScratch: Asher[] = [];
const blastHitIdsScratch: number[] = [];
const childExcludeIdsScratch: number[] = [];
const shrapnelTargetsScratch: readonly [Asher[], Asher[]] = [[], []];
const hoverTargetsScratch: Asher[] = [];
const burnZoneTargetsScratch: Asher[] = [];
const overheatBlastTargetsScratch: Asher[] = [];
const STATIONARY_CLUSTER_MAX_BAND_Y = 56;
let reservedRayIdScratch = new Int32Array(64);
let reservedRayAlongScratch = new Float64Array(64);
let reservedRayDistSqScratch = new Float64Array(64);
let reservedRayBlocksPierceScratch = new Uint8Array(64);
let sameTickOffspringIdsScratch = new Int32Array(64);
let sameTickOffspringCount = 0;

function recordSameTickOffspringId(id: number): void {
  if (sameTickOffspringCount >= sameTickOffspringIdsScratch.length) {
    const next = new Int32Array(sameTickOffspringIdsScratch.length * 2);
    next.set(sameTickOffspringIdsScratch);
    sameTickOffspringIdsScratch = next;
  }
  sameTickOffspringIdsScratch[sameTickOffspringCount] = id;
  sameTickOffspringCount += 1;
}

function isSameTickOffspringId(id: number): boolean {
  for (let i = 0; i < sameTickOffspringCount; i += 1) {
    if (sameTickOffspringIdsScratch[i] === id) {
      return true;
    }
  }
  return false;
}
const sweptHitScratch = { tHit: 0, hitX: 0, hitY: 0 };
const projHitOutcomeScratch = { rawDamage: 0, isCrit: false };
const projTickModsScratch = {
  snareDirectDamageMult: 1,
  healthyThreshold: 1,
  healthyMult: 1,
  snareActive: false,
  snareDurationTicks: 0,
  snareSlowSpeedMult: 1,
  longRangeActive: false,
  longRangeFarThreshold: 0,
  longRangeFarDamageMult: 1,
  longRangeFarCritBonus: 0,
  longRangeNearThreshold: 0,
  longRangeNearDamageMult: 1,
};
const projGridStateScratch = {
  engageableCount: 0,
  maxAsherRadius: 0,
  gridIndexedLen: 0,
  gridEventCursor: 0,
};
interface MutableSweptHitCandidate {
  asher: Asher;
  tHit: number;
  distSqFromStart: number;
  hitX: number;
  hitY: number;
}
interface ProjKnockbackEntry {
  asher: Asher;
  originalY: number;
  push: number;
  lateralShift: number;
  desiredX?: number;
}
interface MutableDamageApplication {
  rawDamage: number;
  armorShred: number;
  hitX: number;
  hitY: number;
  angle: number;
  isCrit: boolean;
  piercedCount: number;
  shrapnelDepth?: number;
  fromOverheatBlast?: boolean;
  isDot?: boolean;
  isCounterSalvo?: boolean;
}
function makeMutableDamageAppScratch(): MutableDamageApplication {
  return {
    rawDamage: 0,
    armorShred: 0,
    hitX: 0,
    hitY: 0,
    angle: 0,
    isCrit: false,
    piercedCount: 0,
    shrapnelDepth: undefined,
    fromOverheatBlast: undefined,
    isDot: undefined,
    isCounterSalvo: undefined,
  };
}
const damageAppScratch: readonly [
  MutableDamageApplication,
  MutableDamageApplication,
  MutableDamageApplication,
] = [
  makeMutableDamageAppScratch(),
  makeMutableDamageAppScratch(),
  makeMutableDamageAppScratch(),
];
const PROJ_KB_LINEAR_THRESHOLD = 8;
const projKnockbackMapScratch = new Map<number, ProjKnockbackEntry>();
let projKnockbackUsingMap = false;
const projKnockbackEntryPool: ProjKnockbackEntry[] = [];
let projKnockbackCount = 0;
const splitOccupiedScratch: Asher[] = [];
const splitCandidateRowsScratch: number[] = [];
let placementGridMaxRadius = 0;
let placementGridActive = false;
let placementBandRadius = -1;
const placementBandCacheScratch: KnockbackRowBandCache = {
  cMinY: -1,
  cMaxY: -1,
  count: 0,
};
const chargeClearOverlappedScratch: Asher[] = [];
const chargeClearSettledScratch: Asher[] = [];
const chargeClearRowsScratch: number[] = [];
const chargeClearBandCacheScratch: KnockbackRowBandCache = {
  cMinY: -1,
  cMaxY: -1,
  count: 0,
};
const critStatsScratch = { critChance: 0, critMultiplier: 1 };
const ricochetVelScratch: { vx: number; vy: number; target: Asher | null } = {
  vx: 0,
  vy: 0,
  target: null,
};
const ricochetDirScratch = { nx: 0, ny: -1 };
const pendingRicochetProjsScratch: Projectile[] = [];
const pendingRicochetTargetsScratch: Asher[] = [];
const pendingRicochetSpeedsScratch: number[] = [];
let pendingRicochetCount = 0;
const spawnedRicochetsScratch: Projectile[] = [];
let spawnedRicochetCount = 0;
const KB_HIT_LINEAR_THRESHOLD = 8;
const kbHitSetScratch = new Set<number>();
const kbSettledScratch: Asher[] = [];
const kbPlacedScratch = { x: 0, y: 0 };
const kbBandCacheScratch: KnockbackRowBandCache = { cMinY: -1, cMaxY: -1, count: 0 };
let kbPreXScratch = new Float64Array(512);
let kbPreYScratch = new Float64Array(512);
const displacedIndexByIdScratch = new Map<number, number>();
let kbSortDefenseLineY = 0;
let kbSortClampBehindWallEdge = false;
interface MutableKnockbackCandidate {
  asher: Asher;
  originalY: number;
  push: number;
}
const overheatBlastKbPool: MutableKnockbackCandidate[] = [];
const splitProjModsScratch = { damageMult: 1, blastRadiusMult: 1 };
const counterSalvoVisitedScratch: number[] = [];
const counterSalvoKbScratch: MutableKnockbackCandidate[] = [];
let counterSalvoKbCount = 0;
let deferKillVentInAsherStep = false;
let pendingKillVentRemainderScratch = 0;
let pendingHeatRefundRemainderScratch = 0;
const counterSalvoCtxScratch = {
  activeArmorShred: 0,
  ricochetBounces: 0,
  ricochetDirectMult: 1,
  snareDirectDamageMult: 1,
  snareSlowSpeedMult: 1,
  snareDurationTicks: 0,
  snareActive: false,
  healthyThreshold: 1,
  healthyMult: 1,
  longRangeFarThreshold: 0,
  longRangeFarDamageMult: 1,
  longRangeFarCritBonus: 0,
  longRangeNearThreshold: 0,
  longRangeNearDamageMult: 1,
  longRangeActive: false,
  counterKb: 0,
};

function resetCounterSalvoKbScratch(): void {
  for (let i = 0; i < counterSalvoKbCount; i += 1) {
    counterSalvoKbScratch[i]!.asher = null as unknown as Asher;
  }
  counterSalvoKbCount = 0;
}

function ensureReservedRayCapacity(needed: number): void {
  if (needed <= reservedRayIdScratch.length) {
    return;
  }
  let cap = reservedRayIdScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextId = new Int32Array(cap);
  const nextAlong = new Float64Array(cap);
  const nextDistSq = new Float64Array(cap);
  const nextBlocksPierce = new Uint8Array(cap);
  nextId.set(reservedRayIdScratch);
  nextAlong.set(reservedRayAlongScratch);
  nextDistSq.set(reservedRayDistSqScratch);
  nextBlocksPierce.set(reservedRayBlocksPierceScratch);
  reservedRayIdScratch = nextId;
  reservedRayAlongScratch = nextAlong;
  reservedRayDistSqScratch = nextDistSq;
  reservedRayBlocksPierceScratch = nextBlocksPierce;
}

function ensureKbPrePosCapacity(needed: number): void {
  if (needed <= kbPreXScratch.length) {
    return;
  }
  let cap = kbPreXScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  kbPreXScratch = new Float64Array(cap);
  kbPreYScratch = new Float64Array(cap);
}

function compareKnockbackCandidates(a: KnockbackCandidate, b: KnockbackCandidate): number {
  const capA = a.asher.isBoss
    ? kbSortDefenseLineY
    : kbSortClampBehindWallEdge
      ? kbSortDefenseLineY - a.asher.radius
      : kbSortDefenseLineY - 0.5;
  const capB = b.asher.isBoss
    ? kbSortDefenseLineY
    : kbSortClampBehindWallEdge
      ? kbSortDefenseLineY - b.asher.radius
      : kbSortDefenseLineY - 0.5;
  // Use live asher.y so mid-tick displacements (Boss charge_interrupt & [P0-1] clearance)
  // are respected symmetrically.
  const baseYA = a.asher.y;
  const baseYB = b.asher.y;
  const maxYA = Math.min(baseYA, capA);
  const maxYB = Math.min(baseYB, capB);
  if (maxYA !== maxYB) {
    return maxYA - maxYB;
  }
  if (baseYA !== baseYB) {
    return baseYA - baseYB;
  }
  return a.asher.id - b.asher.id;
}

function sortKnockbackCandidates(arr: KnockbackCandidate[], count: number): void {
  if (count <= 32) {
    for (let i = 1; i < count; i += 1) {
      const key = arr[i]!;
      let j = i - 1;
      while (j >= 0 && compareKnockbackCandidates(arr[j]!, key) > 0) {
        arr[j + 1] = arr[j]!;
        j -= 1;
      }
      arr[j + 1] = key;
    }
    return;
  }
  // In-place O(n log n) zero-GC heapsort for large batches (e.g., dense overheat_blast).
  for (let start = (count >> 1) - 1; start >= 0; start -= 1) {
    let root = start;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= count) {
        break;
      }
      if (child + 1 < count && compareKnockbackCandidates(arr[child]!, arr[child + 1]!) < 0) {
        child += 1;
      }
      if (compareKnockbackCandidates(arr[root]!, arr[child]!) < 0) {
        const tmp = arr[root]!;
        arr[root] = arr[child]!;
        arr[child] = tmp;
        root = child;
      } else {
        break;
      }
    }
  }
  for (let end = count - 1; end > 0; end -= 1) {
    const tmp = arr[0]!;
    arr[0] = arr[end]!;
    arr[end] = tmp;
    let root = 0;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= end) {
        break;
      }
      if (child + 1 < end && compareKnockbackCandidates(arr[child]!, arr[child + 1]!) < 0) {
        child += 1;
      }
      if (compareKnockbackCandidates(arr[root]!, arr[child]!) < 0) {
        const swap = arr[root]!;
        arr[root] = arr[child]!;
        arr[child] = swap;
        root = child;
      } else {
        break;
      }
    }
  }
}

function compareAshersById(a: Asher, b: Asher): number {
  return a.id - b.id;
}

function compareHoverTargetsFrontToBack(a: Asher, b: Asher): number {
  if (a.y !== b.y) {
    return b.y - a.y;
  }
  return a.id - b.id;
}

function compareSweptHitCandidates(a: SweptHitCandidate, b: SweptHitCandidate): number {
  return a.tHit !== b.tHit
    ? a.tHit - b.tHit
    : a.distSqFromStart !== b.distSqFromStart
      ? a.distSqFromStart - b.distSqFromStart
      : a.asher.id - b.asher.id;
}

function sortSweptCandidates(arr: MutableSweptHitCandidate[], start: number, end: number): void {
  const len = end - start;
  if (len <= 32) {
    for (let i = start + 1; i < end; i += 1) {
      const key = arr[i]!;
      let j = i - 1;
      while (j >= start && compareSweptHitCandidates(arr[j]!, key) > 0) {
        arr[j + 1] = arr[j]!;
        j -= 1;
      }
      arr[j + 1] = key;
    }
    return;
  }
  for (let s = (len >> 1) - 1; s >= 0; s -= 1) {
    let root = s;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= len) {
        break;
      }
      if (
        child + 1 < len &&
        compareSweptHitCandidates(arr[start + child]!, arr[start + child + 1]!) < 0
      ) {
        child += 1;
      }
      if (compareSweptHitCandidates(arr[start + root]!, arr[start + child]!) < 0) {
        const tmp = arr[start + root]!;
        arr[start + root] = arr[start + child]!;
        arr[start + child] = tmp;
        root = child;
      } else {
        break;
      }
    }
  }
  for (let e = len - 1; e > 0; e -= 1) {
    const tmp = arr[start]!;
    arr[start] = arr[start + e]!;
    arr[start + e] = tmp;
    let root = 0;
    while (true) {
      let child = (root << 1) + 1;
      if (child >= e) {
        break;
      }
      if (
        child + 1 < e &&
        compareSweptHitCandidates(arr[start + child]!, arr[start + child + 1]!) < 0
      ) {
        child += 1;
      }
      if (compareSweptHitCandidates(arr[start + root]!, arr[start + child]!) < 0) {
        const swap = arr[start + root]!;
        arr[start + root] = arr[start + child]!;
        arr[start + child] = swap;
        root = child;
      } else {
        break;
      }
    }
  }
}

function resetSweptCandidatesScratch(): void {
  for (let i = 0; i < sweptCandidatePoolPeak; i += 1) {
    sweptCandidatesScratch[i] = null as unknown as MutableSweptHitCandidate;
    sweptCandidatePool[i]!.asher = null as unknown as Asher;
  }
  sweptCandidateCount = 0;
  sweptCandidatePoolPeak = 0;
}

function resetProjKnockbackScratch(): void {
  if (projKnockbackCount === 0 && !projKnockbackUsingMap) {
    return;
  }
  for (let i = 0; i < projKnockbackCount; i += 1) {
    const entry = projKnockbackEntryPool[i]!;
    entry.asher = null as unknown as Asher;
    entry.desiredX = undefined;
  }
  projKnockbackCount = 0;
  if (projKnockbackUsingMap) {
    if (projKnockbackMapScratch.size > 0) {
      projKnockbackMapScratch.clear();
    }
    projKnockbackUsingMap = false;
  }
}

function ensureUniqueRadiiCapacity(needed: number): void {
  if (needed <= uniqueRadiiScratch.length) {
    return;
  }
  let cap = uniqueRadiiScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextRadii = new Float64Array(cap);
  nextRadii.set(uniqueRadiiScratch);
  uniqueRadiiScratch = nextRadii;
  const nextStart = new Int32Array(cap);
  nextStart.set(groupClusterStartScratch);
  groupClusterStartScratch = nextStart;
  const nextEnd = new Int32Array(cap);
  nextEnd.set(groupClusterEndScratch);
  groupClusterEndScratch = nextEnd;
}

function ensureClusterCapacity(needed: number): void {
  if (needed <= clusterLeftScratch.length) {
    return;
  }
  let cap = clusterLeftScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const growI32 = (src: Int32Array<ArrayBuffer>): Int32Array<ArrayBuffer> => {
    const dst = new Int32Array(cap);
    dst.set(src);
    return dst;
  };
  const growF64 = (src: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> => {
    const dst = new Float64Array(cap);
    dst.set(src);
    return dst;
  };
  const growU8 = (src: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> => {
    const dst = new Uint8Array(cap);
    dst.set(src);
    return dst;
  };
  clusterMemberOffsetScratch = growI32(clusterMemberOffsetScratch);
  clusterMemberLenScratch = growI32(clusterMemberLenScratch);
  clusterLeftScratch = growF64(clusterLeftScratch);
  clusterRightScratch = growF64(clusterRightScratch);
  clusterTopYScratch = growF64(clusterTopYScratch);
  clusterMaxYScratch = growF64(clusterMaxYScratch);
  clusterMinIdScratch = growI32(clusterMinIdScratch);
  clusterFlagsScratch = growU8(clusterFlagsScratch);
  clusterGapOffsetScratch = growI32(clusterGapOffsetScratch);
  clusterGapCountScratch = growI32(clusterGapCountScratch);
}

function ensureClusterMembersCapacity(needed: number): void {
  if (needed <= clusterMembersScratch.length) {
    return;
  }
  let cap = clusterMembersScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const dst = new Int32Array(cap);
  dst.set(clusterMembersScratch);
  clusterMembersScratch = dst;
}

function ensureClusterGapsCapacity(needed: number): void {
  if (needed <= clusterGapXScratch.length) {
    return;
  }
  let cap = clusterGapXScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const dstX = new Float64Array(cap);
  dstX.set(clusterGapXScratch);
  clusterGapXScratch = dstX;
  const dstC = new Float64Array(cap);
  dstC.set(clusterGapClearanceScratch);
  clusterGapClearanceScratch = dstC;
}

function ensurePairScratchCapacity(needed: number): void {
  if (needed <= pairAScratch.length) {
    return;
  }
  let cap = pairAScratch.length;
  while (cap < needed) {
    cap *= 2;
  }
  const nextA = new Int32Array(cap);
  nextA.set(pairAScratch);
  pairAScratch = nextA;
  const nextB = new Int32Array(cap);
  nextB.set(pairBScratch);
  pairBScratch = nextB;
}

function ensureGridCapacity(size: number): void {
  if (size <= gridNext.length) {
    return;
  }
  let cap = gridNext.length;
  while (cap < size) {
    cap *= 2;
  }
  const nextGrid = new Int32Array(cap);
  nextGrid.fill(-1);
  nextGrid.set(gridNext);
  gridNext = nextGrid;
  neighborScratch = new Int32Array(cap);
  const nextPreMoveX = new Float64Array(cap);
  nextPreMoveX.set(preMoveXScratch);
  preMoveXScratch = nextPreMoveX;
  const nextPreMoveY = new Float64Array(cap);
  nextPreMoveY.set(preMoveYScratch);
  preMoveYScratch = nextPreMoveY;
  movingPreXScratch = new Float64Array(cap);
  movingPreYScratch = new Float64Array(cap);
  stationaryPreXScratch = new Float64Array(cap);
  moverRadiusGroupScratch = new Int32Array(cap);
  movingOrderScratch = new Int32Array(cap);
  statBrakeExemptScratch = new Uint8Array(cap);
  tookLocalGapClusterScratch = new Int32Array(cap);
  tookLocalGapXScratch = new Float64Array(cap);
  const nextKbGrid = new Int32Array(cap);
  nextKbGrid.fill(-1);
  nextKbGrid.set(kbGridNext);
  kbGridNext = nextKbGrid;
  kbRowXScratch = new Float64Array(cap);
  kbRowYScratch = new Float64Array(cap);
  kbRowMinDistSqScratch = new Float64Array(cap);
  kbIntervalStartScratch = new Float64Array(cap);
  kbIntervalEndScratch = new Float64Array(cap);
  statVisitedScratch = new Uint8Array(cap);
  statClusterScratch = new Int32Array(cap);
  statSortedByXScratch = new Int32Array(cap);
  statPushDirScratch = new Int8Array(cap);
  approachDirIntentScratch = new Int8Array(cap);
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

const cardPoolRegistry = new WeakMap<SimState, readonly UpgradeCardDef[]>();

function computeSplitProjectileMods(
  state: SimState,
  cardPoolOverride?: readonly UpgradeCardDef[],
): { readonly damageMult: number; readonly blastRadiusMult: number } {
  splitProjModsScratch.damageMult = 1;
  splitProjModsScratch.blastRadiusMult = 1;
  if (state.appliedUpgrades.length === 0) {
    return splitProjModsScratch;
  }
  const primaryPool = cardPoolOverride ?? cardPoolRegistry.get(state) ?? UPGRADE_CARDS;
  let damageMult = 1;
  let blastRadiusMult = 1;
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    const cardId = state.appliedUpgrades[i]!;
    let card: UpgradeCardDef | undefined;
    for (let p = 0; p < primaryPool.length; p += 1) {
      if (primaryPool[p]!.id === cardId) {
        card = primaryPool[p]!;
        break;
      }
    }
    if (card === undefined && primaryPool !== UPGRADE_CARDS) {
      for (let p = 0; p < UPGRADE_CARDS.length; p += 1) {
        if (UPGRADE_CARDS[p]!.id === cardId) {
          card = UPGRADE_CARDS[p]!;
          break;
        }
      }
    }
    if (card === undefined) {
      continue;
    }
    for (let e = 0; e < card.ruleHook.effects.length; e += 1) {
      const eff = card.ruleHook.effects[e]!;
      if (eff.kind === 'split_projectile') {
        damageMult *= sanitizeFinite(eff.damageMultiplier, 1, 0, 100);
        blastRadiusMult *= sanitizeFinite(eff.blastRadiusMultiplier, 1, 0.05, 10);
      }
    }
  }
  splitProjModsScratch.damageMult = damageMult;
  splitProjModsScratch.blastRadiusMult = blastRadiusMult;
  return splitProjModsScratch;
}

export function getEffectiveTurretBlastRadius(
  state: SimState,
  cardPoolOverride?: readonly UpgradeCardDef[],
): number {
  const baseBlastRadius = sanitizeFinite(state.turret.spec.blastRadius ?? 0, 0, 0, 10_000);
  if (baseBlastRadius <= 0 || state.appliedUpgrades.length === 0) {
    return baseBlastRadius;
  }
  const primaryPool = cardPoolOverride ?? cardPoolRegistry.get(state) ?? UPGRADE_CARDS;
  let blastRadiusMult = 1;
  for (let i = 0; i < state.appliedUpgrades.length; i += 1) {
    const cardId = state.appliedUpgrades[i]!;
    let card: UpgradeCardDef | undefined;
    for (let p = 0; p < primaryPool.length; p += 1) {
      if (primaryPool[p]!.id === cardId) {
        card = primaryPool[p]!;
        break;
      }
    }
    if (card === undefined && primaryPool !== UPGRADE_CARDS) {
      for (let p = 0; p < UPGRADE_CARDS.length; p += 1) {
        if (UPGRADE_CARDS[p]!.id === cardId) {
          card = UPGRADE_CARDS[p]!;
          break;
        }
      }
    }
    if (card === undefined) {
      continue;
    }
    for (let e = 0; e < card.ruleHook.effects.length; e += 1) {
      const eff = card.ruleHook.effects[e]!;
      if (eff.kind === 'split_projectile') {
        blastRadiusMult *= sanitizeFinite(eff.blastRadiusMultiplier, 1, 0.05, 10);
      }
    }
  }
  return baseBlastRadius * blastRadiusMult;
}

function clampPointWithinRange(
  x: number,
  y: number,
  originX: number,
  originY: number,
  maxRange: number,
  roadLeft: number,
  roadRight: number,
  minY: number,
  maxY: number,
): { readonly x: number; readonly y: number } {
  let cx = clamp(x, roadLeft, roadRight);
  let cy = clamp(y, minY, maxY);
  if (maxRange > 0) {
    const dx = cx - originX;
    const dy = cy - originY;
    const dist = Math.hypot(dx, dy);
    if (dist > maxRange && dist > 1e-6) {
      const scale = maxRange / dist;
      cx = clamp(originX + dx * scale, roadLeft, roadRight);
      cy = clamp(originY + dy * scale, minY, maxY);
    }
  }
  return { x: cx, y: cy };
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function round2(value: number): number {
  const rounded = Number(value.toFixed(2));
  return rounded === 0 ? 0 : rounded;
}

function getAegisRechargeTicks(state: SimState): number {
  const sec = sanitizeFinite(state.cardMods.aegisRechargeSec, 0, 0, 1_000);
  return sec > 0 ? Math.max(1, Math.round(sec * TICK_RATE)) : 0;
}

function fillEffectiveCritStats(state: SimState): void {
  const spec = state.turret.spec;
  const cm = state.cardMods;
  const maxStacks = Math.max(
    0,
    Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)),
  );
  const stacks =
    maxStacks > 0
      ? Math.max(0, Math.trunc(sanitizeFinite(cm.offspringHarvestStacks, 0, 0, maxStacks)))
      : 0;
  const bonusChance = stacks * sanitizeFinite(cm.offspringCritChancePerKill, 0, 0, 1);
  const bonusMult = stacks * sanitizeFinite(cm.offspringCritMultPerKill, 0, 0, 100);
  critStatsScratch.critChance = clamp(
    sanitizeFinite(spec.critChance, DEFAULT_TURRET_SPEC.critChance, 0, 1) + bonusChance,
    0,
    1,
  );
  critStatsScratch.critMultiplier = Math.max(
    1,
    sanitizeFinite(spec.critMultiplier, DEFAULT_TURRET_SPEC.critMultiplier, 1, 100) +
      bonusMult,
  );
}

function isSimDefeated(state: SimState): boolean {
  return state.phase === 'defeat' || state.hp <= 0;
}

function triggerDefeat(state: SimState, events: SimEvent[]): void {
  state.hp = 0;
  if (state.phase === 'defeat') {
    return;
  }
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

function clampMoverX(
  x: number,
  radius: number,
  preX: number,
  roadLeft: number,
  roadRight: number,
): number {
  const roadMin = roadLeft + radius;
  const roadMax = roadRight - radius;
  if (roadMin > roadMax) {
    return (roadLeft + roadRight) * 0.5;
  }
  const minX = Math.max(roadMin, preX - MAX_TICK_LATERAL_STEP);
  const maxX = Math.min(roadMax, preX + MAX_TICK_LATERAL_STEP);
  if (minX > maxX) {
    return clamp(x, roadMin, roadMax);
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
  tHit: number;
  distSqFromStart: number;
  hitX: number;
  hitY: number;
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

function enterTurretOverheat(state: SimState, events: SimEvent[]): void {
  const turret = state.turret;
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const unlockRatio = sanitizeFinite(
    turret.spec.overheatUnlockRatio,
    DEFAULT_TURRET_SPEC.overheatUnlockRatio,
    0,
    1,
  );
  const overheatCoolRate = sanitizeFinite(
    turret.spec.overheatCoolRate,
    DEFAULT_TURRET_SPEC.overheatCoolRate,
    0,
    1_000_000,
  );
  const baseCoolSec =
    overheatCoolRate > 0 ? (maxHeat * Math.max(0, 1 - unlockRatio)) / overheatCoolRate : 0;
  const extraLockSec = sanitizeFinite(state.cardMods.overheatExtraLockSec, 0, 0, 1_000);
  const extraLockTicks = Math.round(extraLockSec * TICK_RATE);

  const cm = state.cardMods;
  turret.heat = maxHeat;
  turret.overheated = true;
  turret.overheatCycleInitialLockSec = baseCoolSec + extraLockTicks / TICK_RATE;
  turret.overheatCycleLockCutUsedSec = 0;
  cm.fieldRepairHoldTicks = 0;
  cm.ventBarrierArmed = false;
  cm.ventBarrierHp = 0;
  events.push({
    type: 'overheat',
    tick: state.tick,
    entered: true,
  });

  if (cm.hasManualVentBarrier && state.hp > 0) {
    const rawSelfDmg = sanitizeFinite(cm.ventBarrierOverheatSelfDamage, 0, 0, 1_000_000);
    if (rawSelfDmg > 0) {
      const incomingMult = sanitizeFinite(cm.incomingDamageMultiplier, 1, 0, 100);
      const selfDmg = round2(rawSelfDmg * incomingMult);
      if (selfDmg > 0) {
        state.hp = Math.max(0, round2(state.hp - selfDmg));
        state.tideState.breachedInTide += 1;
        const prevHullLoss = sanitizeFinite(
          state.tideState.hullLossInTide ?? 0,
          0,
          0,
          1_000_000_000,
        );
        state.tideState.hullLossInTide = round2(prevHullLoss + selfDmg);
        // Self-burn bypasses Aegis plate, but resets recharge timer if the plate is currently recharging
        if (!cm.aegisReady) {
          const aegisTicks = getAegisRechargeTicks(state);
          if (aegisTicks > 0) {
            cm.aegisCooldownTicks = aegisTicks;
          }
        }
        events.push({
          type: 'turret_hit',
          tick: state.tick,
          targetId: 0,
          damage: selfDmg,
          remainingHp: state.hp,
          sourceX: turret.x,
          sourceY: turret.y,
          isSelfBurn: true,
        });
        if (state.hp <= 0) {
          triggerDefeat(state, events);
          return;
        }
      }
    }
  }

  triggerOverheatBlast(state, events);
}

function applyKillHeatVent(
  state: SimState,
  events: SimEvent[],
  fromOverheatBlast = false,
): void {
  const rawKillRefund = sanitizeFinite(state.killHeatRefund, 0, 0, 1_000_000);
  const cutSec = sanitizeFinite(state.cardMods.killOverheatCutSec, 0, 0, 1_000);
  if (rawKillRefund <= 0 && cutSec <= 0) {
    return;
  }

  const turret = state.turret;
  // Block overheat_blast (and its corpse-shrapnel cascades) from shaving overheat lock or venting on overheat entry
  if (turret.overheated && fromOverheatBlast) {
    return;
  }

  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const maxPerSec = sanitizeFinite(state.cardMods.killHeatRefundMaxPerSec, 0, 0, 1_000_000);
  let budget = maxPerSec > 0 ? sanitizeFinite(state.cardMods.killHeatRefundBudget, 0, 0, maxPerSec) : 0;

  if (!turret.overheated) {
    const cappedRefund = maxPerSec > 0 ? Math.min(rawKillRefund, budget) : rawKillRefund;
    const vented = Math.min(currentHeat, cappedRefund);
    turret.heat = Math.max(0, currentHeat - vented);
    if (maxPerSec > 0 && vented > 0) {
      budget = Math.max(0, budget - vented);
      state.cardMods.killHeatRefundBudget = budget;
    }
    if (deferKillVentInAsherStep && !fromOverheatBlast && cappedRefund > vented) {
      pendingKillVentRemainderScratch += cappedRefund - vented;
    }
    syncTurretThrottleDerived(turret);
    return;
  }

  const unlockRatio = sanitizeFinite(
    turret.spec.overheatUnlockRatio,
    DEFAULT_TURRET_SPEC.overheatUnlockRatio,
    0,
    1,
  );
  const unlockThreshold = maxHeat * unlockRatio;
  const overheatCoolRate = sanitizeFinite(
    turret.spec.overheatCoolRate,
    DEFAULT_TURRET_SPEC.overheatCoolRate,
    0,
    1_000_000,
  );
  let extraLockTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(turret.overheatExtraLockTicks, 0, 0, 1_000_000)),
  );

  const maxLockCutRatio = sanitizeFinite(state.cardMods.killOverheatMaxLockCutRatio, 0, 0, 1);
  let usedCycleCutSec = 0;
  let remCycleCutSec = Number.POSITIVE_INFINITY;
  let hasCycleLockCap = false;
  if (maxLockCutRatio > 0) {
    const baseCoolSec =
      overheatCoolRate > 0 ? Math.max(0, maxHeat - unlockThreshold) / overheatCoolRate : 0;
    const rawInitial = turret.overheatCycleInitialLockSec;
    const computedInitial = Math.min(1_000_000_000, baseCoolSec + extraLockTicks / TICK_RATE);
    const initialLockSec =
      rawInitial !== undefined && Number.isFinite(rawInitial) && rawInitial > 0
        ? Math.min(1_000_000_000, rawInitial)
        : computedInitial;
    if (initialLockSec > 0) {
      hasCycleLockCap = true;
      // Latch computed initialLockSec once for externally/manually overheated turrets so it never shrinks on subsequent kills
      if (rawInitial === undefined || !Number.isFinite(rawInitial) || rawInitial <= 0) {
        turret.overheatCycleInitialLockSec = initialLockSec;
      }
      const cycleBudgetCapSec = initialLockSec * maxLockCutRatio;
      const rawUsed = turret.overheatCycleLockCutUsedSec;
      // Fail closed on corrupted non-finite/negative usedCycleCutSec (never reset Infinity back to 0)
      usedCycleCutSec =
        rawUsed === undefined
          ? 0
          : Number.isFinite(rawUsed) && rawUsed >= 0
            ? Math.min(1_000_000_000, rawUsed)
            : cycleBudgetCapSec;
      remCycleCutSec = Math.max(0, cycleBudgetCapSec - usedCycleCutSec);
      if (remCycleCutSec <= 1e-9) {
        return;
      }
    }
  }

  let cappedRefund = maxPerSec > 0 ? Math.min(rawKillRefund, budget) : rawKillRefund;
  if (hasCycleLockCap) {
    cappedRefund =
      overheatCoolRate > 0 ? Math.min(cappedRefund, remCycleCutSec * overheatCoolRate) : 0;
  }
  // While overheated, venting heat below unlockThreshold buys 0s of lock reduction;
  // reserve remaining leaky-bucket & overheat-cycle lock-cut budgets for extraLockTicks.
  const ventableHeatAboveUnlock = Math.max(0, currentHeat - unlockThreshold);
  const vented = Math.min(ventableHeatAboveUnlock, cappedRefund);
  turret.heat =
    vented >= ventableHeatAboveUnlock && ventableHeatAboveUnlock > 0
      ? Math.min(currentHeat, unlockThreshold)
      : Math.max(0, currentHeat - vented);
  if (maxPerSec > 0 && vented > 0) {
    budget = Math.max(0, budget - vented);
    state.cardMods.killHeatRefundBudget = budget;
  }
  if (hasCycleLockCap && vented > 0 && overheatCoolRate > 0) {
    const ventedSec = vented / overheatCoolRate;
    usedCycleCutSec += ventedSec;
    remCycleCutSec = Math.max(0, remCycleCutSec - ventedSec);
  }

  if (cutSec > 0 && remCycleCutSec > 1e-9) {
    const lockHeatRate = Math.max(1, overheatCoolRate);
    let effectiveCutSec =
      maxPerSec > 0 ? Math.min(cutSec, budget / lockHeatRate) : cutSec;
    if (hasCycleLockCap) {
      effectiveCutSec = Math.min(effectiveCutSec, remCycleCutSec);
    }
    if (effectiveCutSec > 0) {
      const cutTicks = effectiveCutSec * TICK_RATE;
      if (extraLockTicks > 0) {
        const consumedTicks = Math.min(extraLockTicks, cutTicks);
        const wouldExceedCycleCap =
          hasCycleLockCap && Math.round(consumedTicks) / TICK_RATE > remCycleCutSec + 1e-9;
        const nextExtraLockTicks =
          ((maxPerSec > 0 || hasCycleLockCap) && effectiveCutSec < cutSec) || wouldExceedCycleCap
            ? Math.max(0, extraLockTicks - Math.floor(consumedTicks + 1e-9))
            : Math.max(0, Math.round(extraLockTicks - consumedTicks));
        const shavedTicks = Math.max(0, extraLockTicks - nextExtraLockTicks);
        extraLockTicks = nextExtraLockTicks;
        if (shavedTicks > 0) {
          const shavedSec = shavedTicks / TICK_RATE;
          if (maxPerSec > 0) {
            budget = Math.max(0, budget - shavedSec * lockHeatRate);
            state.cardMods.killHeatRefundBudget = budget;
          }
          if (hasCycleLockCap) {
            usedCycleCutSec += shavedSec;
            remCycleCutSec = Math.max(0, remCycleCutSec - shavedSec);
          }
        }
        const remSec = Math.min(
          remCycleCutSec,
          Math.max(0, (cutTicks - consumedTicks) / TICK_RATE),
        );
        if (remSec > 0 && overheatCoolRate > 0) {
          const rawHeatCut = overheatCoolRate * remSec;
          const allowedHeatCut = maxPerSec > 0 ? Math.min(rawHeatCut, budget) : rawHeatCut;
          const remAboveUnlock = Math.max(0, turret.heat - unlockThreshold);
          const actualHeatCut = Math.min(remAboveUnlock, allowedHeatCut);
          turret.heat =
            actualHeatCut >= remAboveUnlock && remAboveUnlock > 0
              ? Math.min(turret.heat, unlockThreshold)
              : Math.max(0, turret.heat - actualHeatCut);
          if (maxPerSec > 0 && actualHeatCut > 0) {
            budget = Math.max(0, budget - actualHeatCut);
            state.cardMods.killHeatRefundBudget = budget;
          }
          if (hasCycleLockCap && actualHeatCut > 0) {
            const cutHeatSec = actualHeatCut / overheatCoolRate;
            usedCycleCutSec += cutHeatSec;
            remCycleCutSec = Math.max(0, remCycleCutSec - cutHeatSec);
          }
        }
      } else if (overheatCoolRate > 0) {
        const rawHeatCut = overheatCoolRate * effectiveCutSec;
        const allowedHeatCut = maxPerSec > 0 ? Math.min(rawHeatCut, budget) : rawHeatCut;
        const remAboveUnlock = Math.max(0, turret.heat - unlockThreshold);
        const actualHeatCut = Math.min(remAboveUnlock, allowedHeatCut);
        turret.heat =
          actualHeatCut >= remAboveUnlock && remAboveUnlock > 0
            ? Math.min(turret.heat, unlockThreshold)
            : Math.max(0, turret.heat - actualHeatCut);
        if (maxPerSec > 0 && actualHeatCut > 0) {
          budget = Math.max(0, budget - actualHeatCut);
          state.cardMods.killHeatRefundBudget = budget;
        }
        if (hasCycleLockCap && actualHeatCut > 0) {
          const cutHeatSec = actualHeatCut / overheatCoolRate;
          usedCycleCutSec += cutHeatSec;
          remCycleCutSec = Math.max(0, remCycleCutSec - cutHeatSec);
        }
      }
    }
  }
  turret.overheatExtraLockTicks = extraLockTicks;
  if (hasCycleLockCap) {
    turret.overheatCycleLockCutUsedSec = usedCycleCutSec;
  }

  if (turret.overheatExtraLockTicks <= 0 && turret.heat <= unlockThreshold + 1e-9) {
    turret.overheatExtraLockTicks = 0;
    turret.overheated = false;
    turret.overheatCycleInitialLockSec = 0;
    turret.overheatCycleLockCutUsedSec = 0;
    turret.fireCooldown = 0;
    turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
    events.push({
      type: 'overheat',
      tick: state.tick,
      entered: false,
    });
  }
  syncTurretThrottleDerived(turret);
}

interface DamageApplication {
  readonly rawDamage: number;
  readonly armorShred: number;
  readonly hitX: number;
  readonly hitY: number;
  readonly angle: number;
  readonly isCrit: boolean;
  readonly piercedCount: number;
  readonly shrapnelDepth?: number;
  readonly fromOverheatBlast?: boolean;
  readonly isDot?: boolean;
  readonly isCounterSalvo?: boolean;
}

const auraEmittersScratch: Asher[] = [];
const activeRuleBossesScratch: Asher[] = [];
let auraEmittersPrepared = false;

function isPotentialAuraEmitter(asher: Asher): boolean {
  if (asher.hp <= 0 || isBossEntering(asher) || asher.y + asher.radius <= TOP_ENGAGE_Y) {
    return false;
  }
  if (asher.bulwarkAura !== undefined) {
    return true;
  }
  if (asher.isBoss) {
    const auraRadius = sanitizeFinite(asher.escortAuraRadius ?? 0, 0, 0, 10_000);
    const escortDr = clamp(
      sanitizeFinite(asher.escortDamageReduction ?? 0, 0, 0, 0.75),
      0,
      0.75,
    );
    return auraRadius > 0 && escortDr > 0;
  }
  return false;
}

function collectActiveAuraEmitters(state: SimState): boolean {
  if (auraEmittersPrepared) {
    return false;
  }
  auraEmittersScratch.length = 0;
  activeRuleBossesScratch.length = 0;
  const ashers = state.ashers;
  for (let i = 0; i < ashers.length; i += 1) {
    const other = ashers[i]!;
    if (isPotentialAuraEmitter(other)) {
      auraEmittersScratch.push(other);
    }
    if (other.isBoss && other.hp > 0 && other.tidebringerId !== undefined) {
      activeRuleBossesScratch.push(other);
    }
  }
  auraEmittersPrepared = true;
  return true;
}

function releaseActiveAuraEmitters(acquired: boolean): void {
  if (acquired) {
    auraEmittersScratch.length = 0;
    activeRuleBossesScratch.length = 0;
    auraEmittersPrepared = false;
  }
}

function registerAuraEmitterIfActive(asher: Asher): void {
  if (!auraEmittersPrepared) {
    return;
  }
  if (asher.isBoss && asher.hp > 0 && asher.tidebringerId !== undefined) {
    let exists = false;
    for (let i = 0; i < activeRuleBossesScratch.length; i += 1) {
      if (activeRuleBossesScratch[i] === asher) {
        exists = true;
        break;
      }
    }
    if (!exists) {
      activeRuleBossesScratch.push(asher);
    }
  }
  if (!isPotentialAuraEmitter(asher)) {
    return;
  }
  for (let i = 0; i < auraEmittersScratch.length; i += 1) {
    if (auraEmittersScratch[i] === asher) {
      return;
    }
  }
  auraEmittersScratch.push(asher);
}

function computeEscortBulwarkReduction(state: SimState, target: Asher): number {
  if (target.isBoss) {
    return 0;
  }
  let bestDr = 0;
  // Non-stacking global escort mitigation from Ashencrown Phase 2 ruleOverride (swarm_tempo_surge)
  // Uses cached activeRuleBossesScratch (O(1)) whenever aura batching is active to prevent O(N^2) scans.
  const activeLaw = auraEmittersPrepared
    ? getActiveTidebringerRuleOverrideFromAshers(activeRuleBossesScratch)
    : getActiveTidebringerRuleOverride(state);
  if (activeLaw?.kind === 'swarm_tempo_surge') {
    const lawDr = clamp(sanitizeFinite(activeLaw.escortDamageReduction, 0, 0, 0.5), 0, 0.5);
    if (lawDr > bestDr) {
      bestDr = lawDr;
    }
  }
  const pool = auraEmittersPrepared ? auraEmittersScratch : state.ashers;
  const poolLen = pool.length;
  if (poolLen === 0) {
    return bestDr;
  }
  for (let i = 0; i < poolLen; i += 1) {
    const other = pool[i]!;
    if (
      other.id === target.id ||
      other.hp <= 0 ||
      isBossEntering(other) ||
      other.y + other.radius <= TOP_ENGAGE_Y
    ) {
      continue;
    }
    const dx = target.x - other.x;
    const dy = target.y - other.y;
    const distSq = dx * dx + dy * dy;

    if (other.isBoss && target.bulwarkAura === undefined) {
      const auraRadius = sanitizeFinite(other.escortAuraRadius ?? 0, 0, 0, 10_000);
      const escortDr = clamp(
        sanitizeFinite(other.escortDamageReduction ?? 0, 0, 0, 0.75),
        0,
        0.75,
      );
      if (auraRadius > 0 && escortDr > bestDr && distSq <= auraRadius * auraRadius) {
        bestDr = escortDr;
      }
    }

    if (other.bulwarkAura !== undefined) {
      const auraRadius = sanitizeFinite(other.bulwarkAura.radius, 0, 0, 10_000);
      const auraDr = clamp(
        sanitizeFinite(other.bulwarkAura.damageReduction, 0, 0, 0.75),
        0,
        0.75,
      );
      if (auraRadius > 0 && auraDr > bestDr && distSq <= auraRadius * auraRadius) {
        bestDr = auraDr;
      }
    }
  }
  return clamp(bestDr, 0, 0.75);
}

function maybeTriggerAsherEnrage(asher: Asher): void {
  if (asher.hp <= 0 || asher.enrage === undefined || asher.enraged === true) {
    return;
  }
  const thresholdRatio = clamp(
    sanitizeFinite(asher.enrage.hpThresholdRatio, 0, 0, 1),
    0,
    1,
  );
  if (
    asher.maxHp > 0 &&
    thresholdRatio > 0 &&
    asher.hp / asher.maxHp <= thresholdRatio + 1e-9
  ) {
    const mult = sanitizeFinite(asher.enrage.speedMultiplier, 1, 0.01, 20);
    asher.enraged = true;
    asher.speed = Math.max(MIN_MOVING_ASHER_SPEED, asher.speed * mult);
    if (asher.vy > 0) {
      asher.vy = Math.max(MIN_MOVING_ASHER_SPEED, asher.vy * mult);
    }
  }
}

function spawnSplitOffspring(
  state: SimState,
  parent: Asher,
  events: SimEvent[],
): number {
  const childId = parent.splitIntoId;
  const baseCount = Math.max(0, Math.trunc(sanitizeFinite(parent.splitCount ?? 0, 0, 0, 12)));
  const extraOffspring = Math.max(
    0,
    Math.trunc(sanitizeFinite(state.cardMods.splitterExtraOffspring, 0, 0, 12)),
  );
  const count = baseCount > 0 ? Math.min(24, baseCount + extraOffspring) : 0;
  if (!childId || count <= 0) {
    return 0;
  }

  const childSpec = makeSummonedAsherSpec(childId, getTideHpScale(state.tide));
  const minY = TOP_ENGAGE_Y + childSpec.radius + 4;
  const maxY = state.world.defenseLineY - childSpec.radius - 18;
  const baseY = clamp(parent.y, minY, maxY);

  splitOccupiedScratch.length = 0;
  splitCandidateRowsScratch.length = 0;

  try {
    for (let i = 0; i < state.ashers.length; i += 1) {
      const existing = state.ashers[i]!;
      if (existing.hp > 0 && existing.id !== parent.id) {
        splitOccupiedScratch.push(existing);
      }
    }

    beginPlacementGridBatch(splitOccupiedScratch, count);
    placementBandRadius = childSpec.radius;

    const spreadStep = childSpec.radius * 2.4;
    const localMaxOffset = Math.max(spreadStep * 2.5, 64);
    const minX = state.world.roadLeft + childSpec.radius;
    const maxX = state.world.roadRight - childSpec.radius;

    for (let i = 0; i < count; i += 1) {
      const offsetIndex = count > 1 ? i - (count - 1) * 0.5 : 0;
      const desiredX = clampRoadX(
        parent.x + offsetIndex * spreadStep,
        childSpec.radius,
        state.world.roadLeft,
        state.world.roadRight,
      );
      splitCandidateRowsScratch.length = 0;
      splitCandidateRowsScratch.push(
        clamp(baseY + (i % 2 === 0 ? -4 : 6), minY, maxY),
        clamp(baseY - childSpec.radius * 2.2, minY, maxY),
        clamp(baseY + childSpec.radius * 2.2, minY, maxY),
      );

      let spawnX = desiredX;
      let spawnY = splitCandidateRowsScratch[0]!;
      let placed = false;
      // Two-pass row search: prefer local clustering across all 3 rows before falling back road-wide.
      for (let pass = 0; pass < 2 && !placed; pass += 1) {
        const maxLateralOffset = pass === 0 ? localMaxOffset : Number.POSITIVE_INFINITY;
        for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
          const rowY = splitCandidateRowsScratch[rIdx]!;
          const clearX = findBestLateralXGrid(
            desiredX,
            rowY,
            childSpec.radius,
            parent.id + i + 1,
            splitOccupiedScratch,
            placementGridMaxRadius,
            state.world,
            placementBandCacheScratch,
            maxLateralOffset,
          );
          if (clearX !== null) {
            spawnX = clearX;
            spawnY = rowY;
            placed = true;
            break;
          }
        }
      }

      if (!placed) {
        let bestMargin = Number.NEGATIVE_INFINITY;
        for (let rIdx = 0; rIdx < splitCandidateRowsScratch.length; rIdx += 1) {
          const rowY = splitCandidateRowsScratch[rIdx]!;
          for (let step = 0; step <= 8; step += 1) {
            const cx = minX + ((maxX - minX) * step) / 8;
            const margin = minClearanceToGridBounded(
              cx,
              rowY,
              childSpec.radius,
              splitOccupiedScratch,
              placementGridMaxRadius,
              bestMargin,
            );
            if (margin > bestMargin) {
              bestMargin = margin;
              spawnX = cx;
              spawnY = rowY;
            }
          }
        }
      }

      const spawned = spawnAsherFromSpec(state, childSpec, spawnX, events, spawnY);
      spawned.isOffspring = true;
      recordSameTickOffspringId(spawned.id);
      const occupiedIdx = splitOccupiedScratch.length;
      splitOccupiedScratch.push(spawned);
      recordPlacedAsherInGrid(occupiedIdx, spawned);
      registerAuraEmitterIfActive(spawned);
    }
  } finally {
    endPlacementGridBatch();
    splitOccupiedScratch.length = 0;
    splitCandidateRowsScratch.length = 0;
  }

  state.tideState.totalToSpawn += count;
  state.tideState.spawnedCount += count;
  updateTideProgress(state);
  return count;
}

function computeEffectiveHardness(target: Asher): number {
  return computeAshlingEffectiveHardness(target, computeHardness);
}

function applyDamageToAsher(
  state: SimState,
  asher: Asher,
  params: DamageApplication,
  events: SimEvent[],
): void {
  if (isAsherInvulnerable(asher)) {
    return;
  }

  const hardnessAtHit = computeEffectiveHardness(asher);
  const flashMs = computeHitFlashMs(hardnessAtHit);

  const rawDamage = sanitizeFinite(params.rawDamage, 0, 0);
  const armorShred = clamp(sanitizeFinite(params.armorShred, 0, 0, 1), 0, 1);
  const escortDr = computeEscortBulwarkReduction(state, asher);
  const tetherDr = computeShieldTetherReduction(state, asher);
  let afterAuraDamage = escortDr > 0 ? rawDamage * (1 - escortDr) : rawDamage;
  if (tetherDr > 0) {
    afterAuraDamage *= 1 - tetherDr;
  }

  const effectiveArmor = sanitizeFinite(asher.armor, 0, 0) * (1 - armorShred);
  const armorMultiplier =
    ARMOR_MITIGATION_SCALE / (ARMOR_MITIGATION_SCALE + effectiveArmor);
  const afterArmorDamage =
    afterAuraDamage > 0
      ? params.isDot === true
        ? afterAuraDamage * armorMultiplier
        : Math.min(afterAuraDamage, Math.max(1, afterAuraDamage * armorMultiplier))
      : 0;

  const prevShield = asher.shield;
  let shieldDamage = 0;
  let hpDamage = 0;
  let shieldBroken = false;
  if (asher.shield > 0) {
    const rawShieldDr = clamp(
      sanitizeFinite(asher.shieldDamageReduction ?? 0, 0, 0, 0.95),
      0,
      0.95,
    );
    const effectiveShieldDr =
      rawShieldDr > 0 ? clamp(rawShieldDr * (1 - armorShred), 0, 0.95) : 0;
    const shieldIncoming =
      effectiveShieldDr > 0 ? afterArmorDamage * (1 - effectiveShieldDr) : afterArmorDamage;
    if (shieldIncoming < asher.shield) {
      shieldDamage = shieldIncoming;
      asher.shield = Math.max(0, asher.shield - shieldDamage);
      hpDamage = 0;
    } else {
      shieldDamage = asher.shield;
      const overflowFrac =
        shieldIncoming > 1e-9 ? Math.max(0, 1 - shieldDamage / shieldIncoming) : 0;
      asher.shield = 0;
      shieldBroken = true;
      hpDamage =
        effectiveShieldDr > 0
          ? afterArmorDamage * overflowFrac
          : afterArmorDamage - shieldDamage;
    }
  } else {
    hpDamage = afterArmorDamage;
  }

  const hpBefore = asher.hp;
  let nextHp = Math.max(0, hpBefore - hpDamage);
  let pendingTransition: TidebringerPhaseTransitionPending | null = null;
  if (asher.tidebringerId !== undefined) {
    pendingTransition = resolveTidebringerPhaseGate(asher, hpBefore, nextHp);
    if (pendingTransition !== null) {
      nextHp = pendingTransition.clampedHp;
    }
  }

  const appliedHpDamage = pendingTransition !== null ? Math.max(0, hpBefore - nextHp) : hpDamage;
  const totalDamage = shieldDamage + appliedHpDamage;
  const armorMitigated = Math.max(0, rawDamage - (shieldDamage + hpDamage));

  asher.hp = nextHp;
  if (asher.tidebringerId === undefined) {
    asher.hardness = computeEffectiveHardness(asher);
    maybeTriggerAsherEnrage(asher);
  }
  if (params.isDot !== true) {
    asher.hitFlashMs = flashMs;

    events.push({
      type: 'hit',
      tick: state.tick,
      targetId: asher.id,
      x: params.hitX,
      y: params.hitY,
      damage: totalDamage,
      isCrit: params.isCrit,
      shieldDamage,
      hpDamage: appliedHpDamage,
      armorMitigated,
      hardness: hardnessAtHit,
      piercedCount: params.piercedCount,
      angle: params.angle,
      flashMs,
      ...(params.isCounterSalvo === true ? { isCounterSalvo: true } : {}),
    });
  }

  if (shieldBroken) {
    const cm = state.cardMods;
    const healOnBreak = sanitizeFinite(cm.salvageHullHealOnBreak, 0, 0, 1_000_000);
    if (healOnBreak > 0 && state.hp > 0) {
      const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
      state.hp = Math.min(safeMaxHp, state.hp + healOnBreak);
    }
    const pulseRadiusRoad = sanitizeFinite(cm.salvagePulseRadius, 0, 0, 10_000);
    const stripRatio = clamp(
      sanitizeFinite(cm.salvageNearbyShieldStripRatio, 0, 0, 1),
      0,
      1,
    );
    if (pulseRadiusRoad > 0 && stripRatio > 0) {
      const pulseWorldR = pulseRadiusRoad * ROAD_TO_WORLD_SCALE;
      const pulseWorldRSq = pulseWorldR * pulseWorldR;
      const ashers = state.ashers;
      for (let m = 0; m < ashers.length; m += 1) {
        const other = ashers[m]!;
        if (
          other.id === asher.id ||
          other.hp <= 0 ||
          other.shield <= 0 ||
          isAsherInvulnerable(other) ||
          isSameTickOffspringId(other.id) ||
          other.y + other.radius <= TOP_ENGAGE_Y
        ) {
          continue;
        }
        const dx = other.x - asher.x;
        const dy = other.y - asher.y;
        if (dx * dx + dy * dy <= pulseWorldRSq) {
          other.shield = Math.max(0, other.shield * (1 - stripRatio));
          if (other.tidebringerId === undefined) {
            other.hardness = computeEffectiveHardness(other);
          }
        }
      }
    }
  }

  if (pendingTransition !== null) {
    transitionTidebringerPhase(
      state,
      asher,
      pendingTransition.def,
      pendingTransition.nextPhase,
      events,
      TIDEBRINGER_SUMMON_HELPERS,
    );
    return;
  }

  if (asher.hp > 0) {
    maybeTriggerTidebringerChargeInterrupt(
      state,
      asher,
      prevShield,
      totalDamage,
      events,
      resolveChargeInterruptPushbackClearance,
    );
  }

  if (asher.hp <= 0) {
    const overkillDamage = Math.max(0, appliedHpDamage - hpBefore);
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
      isSplit:
        asher.archetype === 'splitter' ||
        (asher.splitIntoId !== undefined && (asher.splitCount ?? 0) > 0),
      reward: earnedReward,
    });

    applyKillHeatVent(state, events, params.fromOverheatBlast === true);
    notifySummonedEscortKilled(state, asher, events);

    if (asher.isOffspring === true) {
      const cm = state.cardMods;
      const maxStacks = Math.max(
        0,
        Math.trunc(sanitizeFinite(cm.offspringMaxStacksPerTide, 0, 0, 1_000)),
      );
      if (
        maxStacks > 0 &&
        (cm.offspringCritChancePerKill > 0 || cm.offspringCritMultPerKill > 0)
      ) {
        const curStacks = Math.max(
          0,
          Math.trunc(sanitizeFinite(cm.offspringHarvestStacks, 0, 0, maxStacks)),
        );
        if (curStacks < maxStacks) {
          cm.offspringHarvestStacks = curStacks + 1;
        }
      }
    }

    const shrapnelDepth = Math.max(0, Math.trunc(params.shrapnelDepth ?? 0));
    const shrapnelRatio = sanitizeFinite(
      state.cardMods.corpseShrapnelMaxHpRatio,
      0,
      0,
      100,
    );
    const shrapnelRadius =
      sanitizeFinite(state.cardMods.corpseShrapnelRadius, 0, 0, 10_000) *
      ROAD_TO_WORLD_SCALE;
    if (shrapnelRatio > 0 && shrapnelRadius > 0 && shrapnelDepth < 2) {
      const shrapnelDamage = sanitizeFinite(asher.maxHp, 0, 0) * shrapnelRatio;
      if (shrapnelDamage > 0) {
        const shrapnelShred = clamp(
          sanitizeFinite(state.cardMods.corpseShrapnelArmorShred, 0, 0, 1),
          0,
          1,
        );
        const asherRadius = sanitizeFinite(asher.radius, 0, 0, 10_000);
        const fallbackAngle = params.angle;
        const fromOverheatBlast = params.fromOverheatBlast;
        const blastTargets = shrapnelTargetsScratch[shrapnelDepth]!;
        const shrapnelApp = damageAppScratch[shrapnelDepth + 1]!;
        blastTargets.length = 0;
        try {
          for (let m = 0; m < state.ashers.length; m += 1) {
            const other = state.ashers[m]!;
            const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
            if (
              other.id === asher.id ||
              other.hp <= 0 ||
              isAsherInvulnerable(other) ||
              isSameTickOffspringId(other.id) ||
              other.y + otherRadius <= TOP_ENGAGE_Y
            ) {
              continue;
            }
            const dx = other.x - asher.x;
            const dy = other.y - asher.y;
            const hitReach = shrapnelRadius + asherRadius + otherRadius;
            if (dx * dx + dy * dy <= hitReach * hitReach) {
              blastTargets.push(other);
            }
          }
          blastTargets.sort(compareAshersById);
          for (let m = 0; m < blastTargets.length; m += 1) {
            const other = blastTargets[m]!;
            const otherRadius = sanitizeFinite(other.radius, 0, 0, 10_000);
            if (
              other.hp <= 0 ||
              isAsherInvulnerable(other) ||
              isSameTickOffspringId(other.id) ||
              other.y + otherRadius <= TOP_ENGAGE_Y
            ) {
              continue;
            }
            const dx = other.x - asher.x;
            const dy = other.y - asher.y;
            const hitReach = shrapnelRadius + asherRadius + otherRadius;
            if (dx * dx + dy * dy > hitReach * hitReach + 1e-6) {
              continue;
            }
            const shrapnelAngle =
              dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : fallbackAngle;
            shrapnelApp.rawDamage = shrapnelDamage;
            shrapnelApp.armorShred = shrapnelShred;
            shrapnelApp.hitX = other.x;
            shrapnelApp.hitY = other.y;
            shrapnelApp.angle = shrapnelAngle;
            shrapnelApp.isCrit = false;
            shrapnelApp.piercedCount = 0;
            shrapnelApp.shrapnelDepth = shrapnelDepth + 1;
            shrapnelApp.fromOverheatBlast = fromOverheatBlast;
            shrapnelApp.isDot = undefined;
            shrapnelApp.isCounterSalvo = undefined;
            applyDamageToAsher(state, other, shrapnelApp, events);
          }
        } finally {
          blastTargets.length = 0;
        }
      }
    }

    if (asher.splitIntoId !== undefined && (asher.splitCount ?? 0) > 0) {
      spawnSplitOffspring(state, asher, events);
    }
  }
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

function beginPlacementGridBatch(occupied: readonly Asher[], extraCapacity: number): void {
  ensureGridCapacity(occupied.length + Math.max(0, extraCapacity));
  placementGridMaxRadius = buildKnockbackSpatialGrid(occupied);
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
  placementBandRadius = -1;
  placementGridActive = true;
}

function recordPlacedAsherInGrid(occupiedIndex: number, asher: Asher): void {
  if (!placementGridActive) {
    return;
  }
  ensureGridCapacity(occupiedIndex + 1);
  placementGridMaxRadius = insertKnockbackSpatialGrid(
    occupiedIndex,
    asher,
    placementGridMaxRadius,
  );
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
}

function endPlacementGridBatch(): void {
  placementGridActive = false;
  placementGridMaxRadius = 0;
  placementBandCacheScratch.cMinY = -1;
  placementBandCacheScratch.cMaxY = -1;
  placementBandCacheScratch.count = 0;
  placementBandRadius = -1;
}

function findBestLateralXForPlacement(
  baseX: number,
  candY: number,
  radius: number,
  asherId: number,
  settled: readonly Asher[],
  world: SimState['world'],
): number | null {
  if (!placementGridActive) {
    beginPlacementGridBatch(settled, 0);
    try {
      placementBandRadius = radius;
      return findBestLateralXGrid(
        baseX,
        candY,
        radius,
        asherId,
        settled,
        placementGridMaxRadius,
        world,
        placementBandCacheScratch,
      );
    } finally {
      endPlacementGridBatch();
    }
  }
  if (placementBandRadius !== radius) {
    placementBandCacheScratch.cMinY = -1;
    placementBandCacheScratch.cMaxY = -1;
    placementBandCacheScratch.count = 0;
    placementBandRadius = radius;
  }
  return findBestLateralXGrid(
    baseX,
    candY,
    radius,
    asherId,
    settled,
    placementGridMaxRadius,
    world,
    placementBandCacheScratch,
  );
}

function minClearanceForPlacement(
  x: number,
  y: number,
  radius: number,
  others: readonly Asher[],
  cutoff = Number.NEGATIVE_INFINITY,
): number {
  if (!placementGridActive) {
    return minClearanceToAshers(x, y, radius, others);
  }
  return minClearanceToGridBounded(
    x,
    y,
    radius,
    others,
    placementGridMaxRadius,
    cutoff,
  );
}

interface KnockbackRowBandCache {
  cMinY: number;
  cMaxY: number;
  count: number;
}

function buildKnockbackSpatialGrid(
  settled: readonly Asher[],
  settledCount = settled.length,
): number {
  kbGridHead.fill(-1);
  kbBlockedRadiusHalfPx.fill(Number.POSITIVE_INFINITY);
  let maxRadius = 0;
  for (let i = settledCount - 1; i >= 0; i -= 1) {
    const other = settled[i]!;
    if (other.radius > maxRadius) {
      maxRadius = other.radius;
    }
    const cell = gridCellY(other.y) * GRID_COLS + gridCellX(other.x);
    kbGridNext[i] = kbGridHead[cell]!;
    kbGridHead[cell] = i;
  }
  return maxRadius;
}

function insertKnockbackSpatialGrid(
  idx: number,
  asher: Asher,
  maxSettledRadius: number,
): number {
  const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
  kbGridNext[idx] = kbGridHead[cell]!;
  kbGridHead[cell] = idx;
  return asher.radius > maxSettledRadius ? asher.radius : maxSettledRadius;
}

function hasOverlapWithGrid(
  x: number,
  y: number,
  radius: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  settledCount = settled.length,
): boolean {
  if (settledCount === 0) {
    return false;
  }
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinX = gridCellX(x - searchR);
  const cMaxX = gridCellX(x + searchR);
  const cMinY = gridCellY(y - searchR);
  const cMaxY = gridCellY(y + searchR);
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        if (dx * dx + dy * dy < minDist * minDist - 1e-6) {
          return true;
        }
        idx = kbGridNext[idx]!;
      }
    }
  }
  return false;
}

function minClearanceToGridBounded(
  x: number,
  y: number,
  radius: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  cutoff: number,
  settledCount = settled.length,
): number {
  if (settledCount === 0) {
    return Number.POSITIVE_INFINITY;
  }
  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinX = gridCellX(x - searchR);
  const cMaxX = gridCellX(x + searchR);
  const cMinY = gridCellY(y - searchR);
  const cMaxY = gridCellY(y + searchR);
  let minMargin = Number.POSITIVE_INFINITY;

  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        const distSq = dx * dx + dy * dy;
        const thresh = minDist + cutoff;
        if (thresh > 0 && distSq < thresh * thresh) {
          return cutoff - 1;
        }
        const margin = Math.sqrt(distSq) - minDist;
        if (margin < minMargin) {
          minMargin = margin;
          if (minMargin < cutoff) {
            return minMargin;
          }
        }
        idx = kbGridNext[idx]!;
      }
    }
  }

  // Every overlapping unit (margin < 0) is strictly within searchR, so minMargin < 0 is exact global min.
  if (minMargin < 0) {
    return minMargin;
  }

  // Positive-clearance bounded outer ring: search [searchR, searchR + GRID_CELL_SIZE] in O(1)
  // without ever falling back to an O(N) full-array scan over settled.
  const expandedR = searchR + GRID_CELL_SIZE;
  const eMinX = gridCellX(x - expandedR);
  const eMaxX = gridCellX(x + expandedR);
  const eMinY = gridCellY(y - expandedR);
  const eMaxY = gridCellY(y + expandedR);

  for (let cy = eMinY; cy <= eMaxY; cy += 1) {
    const inInnerY = cy >= cMinY && cy <= cMaxY;
    const rowOffset = cy * GRID_COLS;
    for (let cx = eMinX; cx <= eMaxX; cx += 1) {
      if (inInnerY && cx >= cMinX && cx <= cMaxX) {
        continue;
      }
      let idx = kbGridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = settled[idx]!;
        const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
        const dx = x - other.x;
        const dy = y - other.y;
        const distSq = dx * dx + dy * dy;
        const thresh = minDist + cutoff;
        if (thresh > 0 && distSq < thresh * thresh) {
          return cutoff - 1;
        }
        const margin = Math.sqrt(distSq) - minDist;
        if (margin < minMargin) {
          minMargin = margin;
          if (minMargin < cutoff) {
            return minMargin;
          }
        }
        idx = kbGridNext[idx]!;
      }
    }
  }

  if (minMargin < Number.POSITIVE_INFINITY) {
    return minMargin;
  }
  return Number.isFinite(cutoff) ? Math.max(GRID_CELL_SIZE, cutoff) : GRID_CELL_SIZE;
}

function findBestLateralXGrid(
  baseX: number,
  candY: number,
  radius: number,
  asherId: number,
  settled: readonly Asher[],
  maxSettledRadius: number,
  world: SimState['world'],
  bandCache: KnockbackRowBandCache,
  maxLateralOffset = Number.POSITIVE_INFINITY,
  explicitMinX?: number,
  explicitMaxX?: number,
  settledCount = settled.length,
): number | null {
  const minX = world.roadLeft + radius;
  const maxX = world.roadRight - radius;
  if (minX > maxX) {
    const midX = (world.roadLeft + world.roadRight) * 0.5;
    return hasOverlapWithGrid(midX, candY, radius, settled, maxSettledRadius, settledCount)
      ? null
      : midX;
  }
  const halfY = candY * 2;
  const halfIdx =
    halfY >= 0 && halfY < KB_BLOCKED_HALF_PX_LEN && Math.trunc(halfY) === halfY ? halfY : -1;
  if (halfIdx >= 0 && radius >= kbBlockedRadiusHalfPx[halfIdx]!) {
    return null;
  }
  const clampedBaseX = clamp(baseX, minX, maxX);
  let searchMinX = Number.isFinite(maxLateralOffset)
    ? Math.max(minX, clampedBaseX - maxLateralOffset)
    : minX;
  let searchMaxX = Number.isFinite(maxLateralOffset)
    ? Math.min(maxX, clampedBaseX + maxLateralOffset)
    : maxX;
  if (explicitMinX !== undefined && Number.isFinite(explicitMinX)) {
    searchMinX = Math.max(searchMinX, explicitMinX);
  }
  if (explicitMaxX !== undefined && Number.isFinite(explicitMaxX)) {
    searchMaxX = Math.min(searchMaxX, explicitMaxX);
  }
  if (searchMinX > searchMaxX) {
    return null;
  }
  const safeBaseX = clamp(clampedBaseX, searchMinX, searchMaxX);
  if (!hasOverlapWithGrid(safeBaseX, candY, radius, settled, maxSettledRadius, settledCount)) {
    return safeBaseX;
  }

  const searchR = (radius + maxSettledRadius) * KNOCKBACK_OVERLAP_RATIO;
  const cMinY = gridCellY(candY - searchR);
  const cMaxY = gridCellY(candY + searchR);
  if (bandCache.cMinY !== cMinY || bandCache.cMaxY !== cMaxY) {
    let count = 0;
    for (let cy = cMinY; cy <= cMaxY; cy += 1) {
      const rowOffset = cy * GRID_COLS;
      for (let cx = 0; cx < GRID_COLS; cx += 1) {
        let idx = kbGridHead[rowOffset + cx]!;
        while (idx !== -1) {
          const other = settled[idx]!;
          const minDist = (radius + other.radius) * KNOCKBACK_OVERLAP_RATIO;
          kbRowXScratch[count] = other.x;
          kbRowYScratch[count] = other.y;
          kbRowMinDistSqScratch[count] = minDist * minDist;
          count += 1;
          idx = kbGridNext[idx]!;
        }
      }
    }
    bandCache.cMinY = cMinY;
    bandCache.cMaxY = cMaxY;
    bandCache.count = count;
  }

  let intervalCount = 0;
  const bandCount = bandCache.count;
  for (let i = 0; i < bandCount; i += 1) {
    const dy = candY - kbRowYScratch[i]!;
    const remSq = kbRowMinDistSqScratch[i]! - dy * dy;
    if (remSq <= 1e-6) {
      continue;
    }
    const span = Math.sqrt(remSq);
    const ox = kbRowXScratch[i]!;
    const left = ox - span;
    const right = ox + span;
    if (right < minX || left > maxX) {
      continue;
    }
    kbIntervalStartScratch[intervalCount] = left;
    kbIntervalEndScratch[intervalCount] = right;
    intervalCount += 1;
  }

  if (intervalCount === 0) {
    return clampedBaseX;
  }

  // Insertion-sort forbidden X-intervals canonically by ascending (start, end)
  for (let i = 1; i < intervalCount; i += 1) {
    const ks = kbIntervalStartScratch[i]!;
    const ke = kbIntervalEndScratch[i]!;
    let k = i - 1;
    while (
      k >= 0 &&
      (kbIntervalStartScratch[k]! > ks ||
        (kbIntervalStartScratch[k]! === ks && kbIntervalEndScratch[k]! > ke))
    ) {
      kbIntervalStartScratch[k + 1] = kbIntervalStartScratch[k]!;
      kbIntervalEndScratch[k + 1] = kbIntervalEndScratch[k]!;
      k -= 1;
    }
    kbIntervalStartScratch[k + 1] = ks;
    kbIntervalEndScratch[k + 1] = ke;
  }

  // Merge overlapping forbidden intervals in-place
  let mergedCount = 0;
  let curL = kbIntervalStartScratch[0]!;
  let curR = kbIntervalEndScratch[0]!;
  for (let i = 1; i < intervalCount; i += 1) {
    const s = kbIntervalStartScratch[i]!;
    const e = kbIntervalEndScratch[i]!;
    if (s <= curR) {
      if (e > curR) {
        curR = e;
      }
    } else {
      kbIntervalStartScratch[mergedCount] = curL;
      kbIntervalEndScratch[mergedCount] = curR;
      mergedCount += 1;
      curL = s;
      curR = e;
    }
  }
  kbIntervalStartScratch[mergedCount] = curL;
  kbIntervalEndScratch[mergedCount] = curR;
  mergedCount += 1;

  // Saturated row fast-reject: single merged forbidden span strictly covers [minX, maxX]
  // Monotonicity: settled only grows during knockback, so any future asher with r >= radius is also blocked at candY.
  if (
    mergedCount === 1 &&
    kbIntervalStartScratch[0]! < minX - 1e-4 &&
    kbIntervalEndScratch[0]! > maxX + 1e-4
  ) {
    if (halfIdx >= 0 && radius < kbBlockedRadiusHalfPx[halfIdx]!) {
      kbBlockedRadiusHalfPx[halfIdx] = radius;
    }
    return null;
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

  // Evaluate canonical gap endpoints without allocating closures
  for (let slot = 0; slot <= mergedCount; slot += 1) {
    let candA: number;
    let candB: number;
    if (slot === 0) {
      if (!(kbIntervalStartScratch[0]! > minX)) {
        continue;
      }
      candA = minX;
      candB = kbIntervalStartScratch[0]! - KNOCKBACK_EDGE_EPS;
    } else if (slot === mergedCount) {
      if (!(kbIntervalEndScratch[mergedCount - 1]! < maxX)) {
        continue;
      }
      candA = kbIntervalEndScratch[mergedCount - 1]! + KNOCKBACK_EDGE_EPS;
      candB = maxX;
    } else {
      candA = kbIntervalEndScratch[slot - 1]! + KNOCKBACK_EDGE_EPS;
      candB = kbIntervalStartScratch[slot]! - KNOCKBACK_EDGE_EPS;
    }

    // Intersect free gap [candA, candB] with bounded lateral span [searchMinX, searchMaxX]
    const winA = Math.max(candA, searchMinX);
    const winB = Math.min(candB, searchMaxX);
    if (winA > winB + 1e-6) {
      continue;
    }

    for (let which = 0; which < 2; which += 1) {
      const candX = which === 0 ? winA : winB;
      if (candX < searchMinX || candX > searchMaxX) {
        continue;
      }
      if (hasOverlapWithGrid(candX, candY, radius, settled, maxSettledRadius, settledCount)) {
        continue;
      }
      const offset = Math.abs(candX - clampedBaseX);
      if (offset > maxLateralOffset + 1e-6) {
        continue;
      }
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
  }

  return bestX;
}

const MAX_KNOCKBACK_LATERAL_SHIFT_PX = 64;

function resolveKnockbackPlacement(
  asher: Asher,
  targetY: number,
  originalY: number,
  settled: readonly Asher[],
  settledCount: number,
  maxSettledRadius: number,
  world: SimState['world'],
  desiredX?: number,
  clampBehindWallEdge = false,
): { readonly x: number; readonly y: number } {
  const minX = world.roadLeft + asher.radius;
  const maxX = world.roadRight - asher.radius;
  const originX = clampRoadX(asher.x, asher.radius, world.roadLeft, world.roadRight);
  const maxLatShift = Math.min(MAX_KNOCKBACK_LATERAL_SHIFT_PX, Math.max(40, asher.radius * 3.2));
  const boundedMinX = Math.max(minX, originX - maxLatShift);
  const boundedMaxX = Math.min(maxX, originX + maxLatShift);
  const rawBaseX = desiredX !== undefined && Number.isFinite(desiredX) ? desiredX : originX;
  const clampedBaseX =
    boundedMinX <= boundedMaxX
      ? clamp(rawBaseX, boundedMinX, boundedMaxX)
      : clampRoadX(rawBaseX, asher.radius, world.roadLeft, world.roadRight);
  const wallEdgeCapY = asher.isBoss
    ? world.defenseLineY
    : clampBehindWallEdge
      ? world.defenseLineY - asher.radius
      : world.defenseLineY - 0.5;
  const clampedTargetY = Math.min(targetY, wallEdgeCapY);
  if (
    !hasOverlapWithGrid(
      clampedBaseX,
      clampedTargetY,
      asher.radius,
      settled,
      maxSettledRadius,
      settledCount,
    )
  ) {
    kbPlacedScratch.x = clampedBaseX;
    kbPlacedScratch.y = clampedTargetY;
    return kbPlacedScratch;
  }

  const minY = Math.min(clampedTargetY, TOP_ENGAGE_Y + asher.radius);
  const maxY = Math.max(minY, Math.min(originalY, wallEdgeCapY));
  const startY = clamp(clampedTargetY, minY, maxY);
  kbBandCacheScratch.cMinY = -1;
  kbBandCacheScratch.cMaxY = -1;
  kbBandCacheScratch.count = 0;

  const lateralAtTarget = findBestLateralXGrid(
    clampedBaseX,
    startY,
    asher.radius,
    asher.id,
    settled,
    maxSettledRadius,
    world,
    kbBandCacheScratch,
    maxLatShift,
    boundedMinX,
    boundedMaxX,
    settledCount,
  );
  if (lateralAtTarget !== null) {
    kbPlacedScratch.x = lateralAtTarget;
    kbPlacedScratch.y = startY;
    return kbPlacedScratch;
  }

  const stepY = Math.max(4, Math.round(asher.radius * 0.3));
  // Snap row scan to a canonical integer grid after testing exact startY so ALL live moving
  // ashers (with arbitrary fractional y) share identical kbBlockedRadiusHalfPx saturation slots.
  const alignedStartY = Math.ceil((startY + 0.5) / stepY) * stepY;
  for (let candY = alignedStartY; candY < maxY - 1e-6; candY += stepY) {
    const candX = findBestLateralXGrid(
      clampedBaseX,
      candY,
      asher.radius,
      asher.id,
      settled,
      maxSettledRadius,
      world,
      kbBandCacheScratch,
      maxLatShift,
      boundedMinX,
      boundedMaxX,
      settledCount,
    );
    if (candX !== null) {
      kbPlacedScratch.x = candX;
      kbPlacedScratch.y = candY;
      return kbPlacedScratch;
    }
  }

  if (maxY > startY + 1e-6) {
    const candXAtMax = findBestLateralXGrid(
      clampedBaseX,
      maxY,
      asher.radius,
      asher.id,
      settled,
      maxSettledRadius,
      world,
      kbBandCacheScratch,
      maxLatShift,
      boundedMinX,
      boundedMaxX,
      settledCount,
    );
    if (candXAtMax !== null) {
      kbPlacedScratch.x = candXAtMax;
      kbPlacedScratch.y = maxY;
      return kbPlacedScratch;
    }
  }

  // Zero-allocation bounded best-clearance fallback inside [boundedMinX, boundedMaxX] x [startY, maxY]
  const ySpan = Math.max(0, maxY - startY);
  const ySteps = ySpan > 1e-6 ? Math.min(6, Math.max(2, Math.ceil(ySpan / 28))) : 1;
  const xSpan = Math.max(0, boundedMaxX - boundedMinX);
  const xSteps = xSpan > 1e-6 ? 5 : 1;

  let bestX = clampedBaseX;
  let bestY = maxY;
  let bestClearance = Number.NEGATIVE_INFINITY;
  let bestOffset = Number.POSITIVE_INFINITY;

  for (let yi = 0; yi < ySteps; yi += 1) {
    const cy =
      ySteps === 1
        ? startY
        : yi === 0
          ? maxY
          : yi === 1
            ? startY
            : startY + (ySpan * (yi - 1)) / (ySteps - 1);
    for (let xi = 0; xi < xSteps; xi += 1) {
      const cx =
        xSteps === 1
          ? clampedBaseX
          : xi === 0
            ? clampedBaseX
            : boundedMinX + (xSpan * (xi - 1)) / (xSteps - 2);
      const clearance = minClearanceToGridBounded(
        cx,
        cy,
        asher.radius,
        settled,
        maxSettledRadius,
        bestClearance - 1e-6,
        settledCount,
      );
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

  kbPlacedScratch.x = bestX;
  kbPlacedScratch.y = bestY;
  return kbPlacedScratch;
}

interface KnockbackCandidate {
  readonly asher: Asher;
  readonly originalY: number;
  readonly push: number;
  readonly desiredX?: number;
}

function applySafeKnockbackBatch(
  state: SimState,
  knockbackCandidates: KnockbackCandidate[],
  clampBehindWallEdge = false,
  candidateCount = knockbackCandidates.length,
): void {
  if (candidateCount === 0) {
    return;
  }

  let settledCount = 0;
  let usedHitSet = false;
  try {
    let validCount = 0;
    const defenseLineY = state.world.defenseLineY;
    for (let i = 0; i < candidateCount; i += 1) {
      const entry = knockbackCandidates[i]!;
      if (
        entry.asher.hp > 0 &&
        !isAsherInvulnerable(entry.asher) &&
        !isHeatRangedChargingBraced(entry.asher, defenseLineY) &&
        entry.push > 0
      ) {
        if (i !== validCount) {
          const tmp = knockbackCandidates[validCount]!;
          knockbackCandidates[validCount] = entry;
          knockbackCandidates[i] = tmp;
        }
        validCount += 1;
      }
    }
    if (validCount === 0) {
      return;
    }

    const ashers = state.ashers;
    const asherLen = ashers.length;
    ensureGridCapacity(asherLen);
    ensureKbPrePosCapacity(validCount);

    if (validCount === 1) {
      const soleHitId = knockbackCandidates[0]!.asher.id;
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp > 0 && a.id !== soleHitId) {
          kbSettledScratch[settledCount] = a;
          settledCount += 1;
        }
      }
    } else if (validCount <= KB_HIT_LINEAR_THRESHOLD) {
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp <= 0) {
          continue;
        }
        let isHit = false;
        const aId = a.id;
        for (let k = 0; k < validCount; k += 1) {
          if (knockbackCandidates[k]!.asher.id === aId) {
            isHit = true;
            break;
          }
        }
        if (!isHit) {
          kbSettledScratch[settledCount] = a;
          settledCount += 1;
        }
      }
    } else {
      usedHitSet = true;
      for (let k = 0; k < validCount; k += 1) {
        kbHitSetScratch.add(knockbackCandidates[k]!.asher.id);
      }
      for (let i = 0; i < asherLen; i += 1) {
        const a = ashers[i]!;
        if (a.hp > 0 && !kbHitSetScratch.has(a.id)) {
          kbSettledScratch[settledCount] = a;
          settledCount += 1;
        }
      }
    }
    let maxSettledRadius = buildKnockbackSpatialGrid(kbSettledScratch, settledCount);

    if (validCount > 1) {
      kbSortDefenseLineY = state.world.defenseLineY;
      kbSortClampBehindWallEdge = clampBehindWallEdge;
      sortKnockbackCandidates(knockbackCandidates, validCount);
    }

    let anyDisplaced = false;
    for (let i = 0; i < validCount; i += 1) {
      const entry = knockbackCandidates[i]!;
      const asher = entry.asher;
      const baseY = asher.y;
      kbPreXScratch[i] = asher.x;
      kbPreYScratch[i] = baseY;
      const minKnockbackY = asher.isBoss
        ? Math.max(BOSS_ENGAGE_Y, 108 + asher.radius)
        : TOP_ENGAGE_Y + asher.radius;
      const targetY = Math.min(baseY, Math.max(minKnockbackY, baseY - entry.push));
      const placed = resolveKnockbackPlacement(
        asher,
        targetY,
        baseY,
        kbSettledScratch,
        settledCount,
        maxSettledRadius,
        state.world,
        entry.desiredX,
        clampBehindWallEdge,
      );
      if (placed.x !== asher.x || placed.y !== baseY) {
        anyDisplaced = true;
      }
      asher.x = placed.x;
      asher.y = placed.y;
      kbSettledScratch[settledCount] = asher;
      maxSettledRadius = insertKnockbackSpatialGrid(settledCount, asher, maxSettledRadius);
      settledCount += 1;
    }

    if (anyDisplaced && state.projectiles.length > 0) {
      reaimRicochetsAfterKnockback(
        state,
        knockbackCandidates,
        kbPreXScratch,
        kbPreYScratch,
        validCount,
      );
    }
  } finally {
    if (usedHitSet && kbHitSetScratch.size > 0) {
      kbHitSetScratch.clear();
    }
    for (let i = 0; i < settledCount; i += 1) {
      kbSettledScratch[i] = null as unknown as Asher;
    }
    if (displacedIndexByIdScratch.size > 0) {
      displacedIndexByIdScratch.clear();
    }
  }
}

function reaimRicochetsAfterKnockback(
  state: SimState,
  knockbackCandidates: readonly KnockbackCandidate[],
  preXs: Float64Array,
  preYs: Float64Array,
  candidateCount = knockbackCandidates.length,
): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  let hasTrackingRicochet = false;
  for (let i = 0; i < projLen; i += 1) {
    const p = projectiles[i]!;
    if (p.bouncedCount > 0 && p.ricochetTargetId !== undefined) {
      hasTrackingRicochet = true;
      break;
    }
  }
  if (!hasTrackingRicochet || candidateCount === 0) {
    return;
  }

  const useMap = candidateCount > KB_HIT_LINEAR_THRESHOLD;
  try {
    if (useMap) {
      for (let i = 0; i < candidateCount; i += 1) {
        const asher = knockbackCandidates[i]!.asher;
        if (asher.hp > 0 && !isAsherInvulnerable(asher)) {
          displacedIndexByIdScratch.set(asher.id, i);
        }
      }
      if (displacedIndexByIdScratch.size === 0) {
        return;
      }
    }

    const defenseLineY = state.world.defenseLineY;
    for (let i = 0; i < projLen; i += 1) {
      const p = projectiles[i]!;
      if (p.bouncedCount <= 0 || p.ricochetTargetId === undefined) {
        continue;
      }
      const targetId = p.ricochetTargetId;
      let candIdx = -1;
      if (useMap) {
        const found = displacedIndexByIdScratch.get(targetId);
        if (found !== undefined) {
          candIdx = found;
        }
      } else {
        for (let k = 0; k < candidateCount; k += 1) {
          const asher = knockbackCandidates[k]!.asher;
          if (asher.id === targetId && asher.hp > 0 && !isAsherInvulnerable(asher)) {
            candIdx = k;
            break;
          }
        }
      }
      if (candIdx < 0) {
        continue;
      }
      const target = knockbackCandidates[candIdx]!.asher;
      if (hasHitId(p.hitIds, target.id)) {
        continue;
      }
      const speed = Math.hypot(p.vx, p.vy);
      if (!(speed > 1e-6)) {
        continue;
      }
      // R27-2: Check passed-target dot product against the target's PRE-knockback position so
      // upward knockback moving the target behind the velocity ray never aborts re-aim.
      const preX = preXs[candIdx]!;
      const preY = preYs[candIdx]!;
      if (p.lifeTicks > 0 && (preX - p.x) * p.vx + (preY - p.y) * p.vy <= 0) {
        continue;
      }
      const dir = computeRicochetDirection(
        p.x,
        p.y,
        target,
        p.vx,
        p.vy,
        speed,
        defenseLineY,
      );
      p.vx = dir.nx * speed;
      p.vy = dir.ny * speed;
    }
  } finally {
    if (useMap && displacedIndexByIdScratch.size > 0) {
      displacedIndexByIdScratch.clear();
    }
  }
}

function pushUniqueClearRow(rows: number[], rowY: number): void {
  for (let i = 0; i < rows.length; i += 1) {
    if (Math.abs(rows[i]! - rowY) <= 1e-6) {
      return;
    }
  }
  rows.push(rowY);
}

function resolveChargeInterruptPushbackClearance(state: SimState, boss: Asher): void {
  const ashers = state.ashers;
  const asherLen = ashers.length;
  if (asherLen < 2 || boss.hp <= 0) {
    return;
  }

  chargeClearOverlappedScratch.length = 0;
  chargeClearSettledScratch.length = 0;

  try {
    for (let i = 0; i < asherLen; i += 1) {
      const a = ashers[i]!;
      if (a.hp <= 0) {
        continue;
      }
      if (!a.isBoss && a.id !== boss.id) {
        const minClear = (boss.radius + a.radius) * CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO;
        const dx = a.x - boss.x;
        const dy = a.y - boss.y;
        if (dx * dx + dy * dy < minClear * minClear - 1e-6) {
          chargeClearOverlappedScratch.push(a);
          continue;
        }
      }
      chargeClearSettledScratch.push(a);
    }

    if (chargeClearOverlappedScratch.length === 0) {
      return;
    }

    if (chargeClearOverlappedScratch.length > 1) {
      chargeClearOverlappedScratch.sort(compareAshersById);
    }

    const world = state.world;
    const roadLeft = world.roadLeft;
    const roadRight = world.roadRight;
    const defenseLineY = world.defenseLineY;

    ensureGridCapacity(asherLen);
    let maxSettledRadius = buildKnockbackSpatialGrid(chargeClearSettledScratch);

    for (let i = 0; i < chargeClearOverlappedScratch.length; i += 1) {
      const other = chargeClearOverlappedScratch[i]!;
      const r = other.radius;
      const minX = roadLeft + r;
      const maxX = roadRight - r;
      const minY = TOP_ENGAGE_Y + r;
      const hasStopRange = (other.stopRange ?? 0) > 0;
      const isHeatRanged =
        hasStopRange &&
        !other.isBoss &&
        other.tidebringerId === undefined &&
        (other.turretHeatOnHit ?? 0) > 0 &&
        (other.rangedAttackIntervalTicks ?? 0) > 0;
      const stopY = hasStopRange ? defenseLineY - other.stopRange! : defenseLineY - r;
      const wallMaxY = Math.max(minY, defenseLineY - r);
      const maxY = isHeatRanged ? Math.max(minY, Math.min(wallMaxY, stopY)) : wallMaxY;
      const origX = other.x;
      const origY = other.y;
      const baseY = clamp(other.y, minY, maxY);
      const bossClearDist = (boss.radius + r) * CHARGE_INTERRUPT_CLEARANCE_TRIGGER_RATIO;
      const bossClearY = boss.radius + r + 4;
      const belowY = clamp(boss.y + bossClearY, minY, maxY);
      const aboveY = clamp(boss.y - bossClearY, minY, maxY);
      const preferBelow = (!isHeatRanged && hasStopRange) || other.y >= boss.y;

      chargeClearRowsScratch.length = 0;
      pushUniqueClearRow(chargeClearRowsScratch, baseY);
      if (preferBelow) {
        pushUniqueClearRow(chargeClearRowsScratch, belowY);
        pushUniqueClearRow(chargeClearRowsScratch, aboveY);
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y + bossClearY + 32, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y - bossClearY - 32, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y + bossClearY + 64, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y - bossClearY - 64, minY, maxY));
      } else {
        pushUniqueClearRow(chargeClearRowsScratch, aboveY);
        pushUniqueClearRow(chargeClearRowsScratch, belowY);
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y - bossClearY - 32, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y + bossClearY + 32, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y - bossClearY - 64, minY, maxY));
        pushUniqueClearRow(chargeClearRowsScratch, clamp(boss.y + bossClearY + 64, minY, maxY));
      }

      let placedX = clampRoadX(other.x, r, roadLeft, roadRight);
      let placedY = baseY;
      let placed = false;

      for (let rIdx = 0; rIdx < chargeClearRowsScratch.length; rIdx += 1) {
        const rowY = chargeClearRowsScratch[rIdx]!;
        chargeClearBandCacheScratch.cMinY = -1;
        chargeClearBandCacheScratch.cMaxY = -1;
        chargeClearBandCacheScratch.count = 0;
        const clearX = findBestLateralXGrid(
          other.x,
          rowY,
          r,
          other.id,
          chargeClearSettledScratch,
          maxSettledRadius,
          world,
          chargeClearBandCacheScratch,
        );
        if (clearX !== null) {
          placedX = clearX;
          placedY = rowY;
          placed = true;
          break;
        }
      }

      if (!placed) {
        let bestClearMargin = Number.NEGATIVE_INFINITY;
        let bestClearX = placedX;
        let bestClearY = placedY;
        let hasClearCandidate = false;
        let bestBossDist = Number.NEGATIVE_INFINITY;
        let bestAnyX = placedX;
        let bestAnyY = placedY;
        for (let rIdx = 0; rIdx < chargeClearRowsScratch.length; rIdx += 1) {
          const rowY = chargeClearRowsScratch[rIdx]!;
          for (let step = 0; step <= 12; step += 1) {
            const cx =
              minX <= maxX ? minX + ((maxX - minX) * step) / 12 : (roadLeft + roadRight) * 0.5;
            const bossDist = Math.hypot(cx - boss.x, rowY - boss.y);
            const isBossClear = bossDist >= bossClearDist;
            if (!isBossClear && hasClearCandidate) {
              continue;
            }
            if (isBossClear) {
              const margin = minClearanceToGridBounded(
                cx,
                rowY,
                r,
                chargeClearSettledScratch,
                maxSettledRadius,
                bestClearMargin,
              );
              if (margin > bestClearMargin) {
                bestClearMargin = margin;
                bestClearX = cx;
                bestClearY = rowY;
                hasClearCandidate = true;
              }
            } else if (bossDist > bestBossDist) {
              bestBossDist = bossDist;
              bestAnyX = cx;
              bestAnyY = rowY;
            }
          }
        }
        if (hasClearCandidate) {
          placedX = bestClearX;
          placedY = bestClearY;
        } else {
          placedX = bestAnyX;
          placedY = bestAnyY;
        }
      }

      other.x = placedX;
      other.y = placedY;
      if (
        isHeatRanged &&
        (placedY < stopY - 1e-6 ||
          Math.abs(placedX - origX) > 1e-3 ||
          Math.abs(placedY - origY) > 1e-3)
      ) {
        other.rangedCooldownTicks = clampRangedReentryCooldown(
          other.rangedCooldownTicks ?? other.rangedAttackIntervalTicks!,
          other.rangedAttackIntervalTicks!,
        );
      }
      const settledIdx = chargeClearSettledScratch.length;
      chargeClearSettledScratch.push(other);
      maxSettledRadius = insertKnockbackSpatialGrid(settledIdx, other, maxSettledRadius);
    }
  } finally {
    chargeClearOverlappedScratch.length = 0;
    chargeClearSettledScratch.length = 0;
    chargeClearRowsScratch.length = 0;
    chargeClearBandCacheScratch.cMinY = -1;
    chargeClearBandCacheScratch.cMaxY = -1;
    chargeClearBandCacheScratch.count = 0;
  }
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
  const snareKnockbackMult = sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100);
  const worldKnockback =
    sanitizeFinite(cm.overheatBlastKnockback, 0, 0, 10_000) *
    ROAD_TO_WORLD_SCALE *
    snareKnockbackMult;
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

  overheatBlastTargetsScratch.length = 0;
  let kbCount = 0;
  let hitCount = 0;
  try {
    const ashers = state.ashers;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        a.hp > 0 &&
        !isAsherInvulnerable(a) &&
        !isSameTickOffspringId(a.id) &&
        a.y + a.radius > TOP_ENGAGE_Y &&
        blastOriginY - a.y <= worldRadius + a.radius
      ) {
        overheatBlastTargetsScratch.push(a);
      }
    }
    if (overheatBlastTargetsScratch.length > 1) {
      overheatBlastTargetsScratch.sort(compareAshersById);
    }

    const acquiredAuras =
      overheatBlastTargetsScratch.length > 0 ? collectActiveAuraEmitters(state) : false;
    try {
      for (let i = 0; i < overheatBlastTargetsScratch.length; i += 1) {
        const asher = overheatBlastTargetsScratch[i]!;
        if (
          asher.hp <= 0 ||
          isAsherInvulnerable(asher) ||
          isSameTickOffspringId(asher.id) ||
          asher.y + asher.radius <= TOP_ENGAGE_Y ||
          blastOriginY - asher.y > worldRadius + asher.radius + 1e-6
        ) {
          continue;
        }
        const dx = asher.x - blastOriginX;
        const dy = asher.y - blastOriginY;
        const blastAngle =
          dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;

        const app = damageAppScratch[0]!;
        app.rawDamage = rawBlastDamage;
        app.armorShred = armorShred;
        app.hitX = asher.x;
        app.hitY = asher.y;
        app.angle = blastAngle;
        app.isCrit = false;
        app.piercedCount = 0;
        app.shrapnelDepth = undefined;
        app.fromOverheatBlast = true;
        app.isDot = undefined;
        app.isCounterSalvo = undefined;
        applyDamageToAsher(state, asher, app, events);
        hitCount += 1;

        if (
          asher.hp > 0 &&
          worldKnockback > 0 &&
          !isAsherInvulnerable(asher) &&
          !isHeatRangedChargingBraced(asher, blastOriginY)
        ) {
          const kbResist = clamp(sanitizeFinite(asher.kbResist ?? 0, 0, 0, 1), 0, 1);
          const effectivePush = worldKnockback * (1 - kbResist);
          if (effectivePush > 0) {
            let entry = overheatBlastKbPool[kbCount];
            if (entry === undefined) {
              entry = { asher, originalY: asher.y, push: effectivePush };
              overheatBlastKbPool.push(entry);
            } else {
              entry.asher = asher;
              entry.originalY = asher.y;
              entry.push = effectivePush;
            }
            kbCount += 1;
          }
        }
      }
    } finally {
      releaseActiveAuraEmitters(acquiredAuras);
    }

    let aliveWrite = 0;
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (a.hp > 0) {
        ashers[aliveWrite] = a;
        aliveWrite += 1;
      }
    }
    ashers.length = aliveWrite;

    if (worldKnockback > 0 && kbCount > 0) {
      applySafeKnockbackBatch(state, overheatBlastKbPool, true, kbCount);
    }
  } finally {
    overheatBlastTargetsScratch.length = 0;
    for (let i = 0; i < kbCount; i += 1) {
      overheatBlastKbPool[i]!.asher = null as unknown as Asher;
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

function syncTurretThrottleDerived(turret: TurretState): void {
  const tier = clampThrottleTier(turret.throttleTier);
  const tierSpec = getThrottleTierSpec(tier);
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  const minRatio = clamp(
    sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  const maxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, REDLINE_MAX_RATIO, 0, 1),
    minRatio,
    1,
  );
  const bonus = sanitizeFinite(turret.redlineDamageBonus, REDLINE_DAMAGE_BONUS, 0, 10);
  turret.throttleTier = tier;
  turret.throttleLabel = tierSpec.label;
  turret.redlineMinRatio = minRatio;
  turret.redlineMaxRatio = maxRatio;
  turret.redlineDamageBonus = bonus;
  turret.inRedlineZone = isInRedlineZone(
    turret.heat,
    maxHeat,
    turret.overheated,
    minRatio,
    maxRatio,
  );
}

function updateTurretThrottle(state: SimState, input: SimInput, events: SimEvent[]): void {
  const turret = state.turret;
  const prevTier = clampThrottleTier(turret.throttleTier);
  let nextTier = prevTier;

  if (input.throttleTier !== undefined && input.throttleTier !== null) {
    nextTier = clampThrottleTier(input.throttleTier);
  } else if (
    input.throttleDelta !== undefined &&
    Number.isFinite(input.throttleDelta) &&
    input.throttleDelta !== 0
  ) {
    const delta = Math.trunc(input.throttleDelta);
    if (delta !== 0) {
      nextTier = clampThrottleTier(prevTier + delta);
    }
  }

  turret.throttleTier = nextTier;
  if (nextTier !== prevTier) {
    events.push({
      type: 'throttle_change',
      tick: state.tick,
      tier: nextTier,
      prevTier,
    });

    if (!turret.overheated && turret.fireCooldown > 0) {
      const cdBeforeRescale = turret.fireCooldown;
      const prevSpec = getThrottleTierSpec(prevTier);
      const nextSpec = getThrottleTierSpec(nextTier);
      if (prevSpec.fireRateMult > 0 && nextSpec.fireRateMult > 0) {
        turret.fireCooldown = cdBeforeRescale * (prevSpec.fireRateMult / nextSpec.fireRateMult);
      }

      const paidTier = clampThrottleTier(turret.fireCooldownTier ?? prevTier);
      if (nextTier > paidTier) {
        const paidSpec = getThrottleTierSpec(paidTier);
        const heatDeltaMult = nextSpec.heatPerShotMult - paidSpec.heatPerShotMult;
        const spec = turret.spec;
        const cm = state.cardMods;
        const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
        if (heatDeltaMult > 0 && maxHeat > 0) {
          const baseHeatPerShot = sanitizeFinite(
            spec.heatPerShot,
            DEFAULT_TURRET_SPEC.heatPerShot,
            0,
            1_000_000,
          );
          const baseFireRate = sanitizeFinite(
            spec.fireRate,
            DEFAULT_TURRET_SPEC.fireRate,
            0.01,
            1_000,
          );
          const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
          const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
          const missingTenPct =
            safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
          const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
          const prevFireRateMult =
            prevSpec.fireRateMult *
            tuningFireRateMult *
            (1 + missingTenPct * sanitizeFinite(cm.missingHpFireRatePer10Pct, 0, 0, 100));
          const prevEffectiveFireRate = sanitizeFinite(
            baseFireRate * prevFireRateMult,
            baseFireRate,
            0.01,
            1_000,
          );
          const missingHpHeatMult =
            1 + missingTenPct * sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100);
          const upshiftLaw = getActiveTidebringerRuleOverride(state);
          const upshiftLawHeatMult =
            upshiftLaw?.kind === 'redline_brinkmanship'
              ? clamp(sanitizeFinite(upshiftLaw.heatPerShotMultiplier, 1, 1, 2.5), 1, 2.5)
              : 1;
          const remFrac = clamp(cdBeforeRescale * prevEffectiveFireRate, 0, 1);
          const heatUpgradeDelta = sanitizeFinite(
            heatDeltaMult * baseHeatPerShot * missingHpHeatMult * upshiftLawHeatMult * remFrac,
            0,
            0,
            1_000_000,
          );
          if (heatUpgradeDelta > 0) {
            const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
            turret.heat = Math.min(maxHeat, curHeat + heatUpgradeDelta);
            if (turret.heat >= maxHeat) {
              enterTurretOverheat(state, events);
            }
          }
        }
        turret.fireCooldownTier = nextTier;
      }
    } else {
      turret.fireCooldownTier = nextTier;
    }
  }
  syncTurretThrottleDerived(turret);
}

function fireTurretVolley(
  state: SimState,
  input: SimInput,
  events: SimEvent[],
  cardPoolOverride?: readonly UpgradeCardDef[],
): void {
  const turret = state.turret;
  const spec = turret.spec;
  const cm = state.cardMods;
  const tierSpec = getThrottleTierSpec(turret.throttleTier);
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

  const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const baseHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  const heatRatioBeforeShot = maxHeat > 0 ? clamp(baseHeat / maxHeat, 0, 1) : 0;
  const shotHeatPct = heatRatioBeforeShot * 100;
  const redlineMinRatio = clamp(
    sanitizeFinite(turret.redlineMinRatio, REDLINE_MIN_RATIO, 0, 1),
    0,
    1,
  );
  const redlineMaxRatio = clamp(
    sanitizeFinite(turret.redlineMaxRatio, REDLINE_MAX_RATIO, 0, 1),
    redlineMinRatio,
    1,
  );
  const redlineBonus = sanitizeFinite(turret.redlineDamageBonus, REDLINE_DAMAGE_BONUS, 0, 10);
  const inRedline = isInRedlineZone(
    baseHeat,
    maxHeat,
    turret.overheated,
    redlineMinRatio,
    redlineMaxRatio,
  );
  const redlineDamageMult = inRedline ? 1 + redlineBonus : 1;
  const activeLaw = getActiveTidebringerRuleOverride(state);
  const lawHotDamageMult =
    activeLaw?.kind === 'redline_brinkmanship' &&
    !turret.overheated &&
    maxHeat > 0 &&
    heatRatioBeforeShot >= clamp(sanitizeFinite(activeLaw.heatThresholdRatio, 0.5, 0, 1), 0, 1) - 1e-9
      ? 1 + clamp(sanitizeFinite(activeLaw.hotDamageBonusRatio, 0, 0, 1.5), 0, 1.5)
      : 1;
  const lawHeatPerShotMult =
    activeLaw?.kind === 'redline_brinkmanship'
      ? clamp(sanitizeFinite(activeLaw.heatPerShotMultiplier, 1, 1, 2.5), 1, 2.5)
      : 1;

  const coldThreshold = sanitizeFinite(cm.coldBoreColdThreshold, 0, 0, 100);
  const hotThreshold = sanitizeFinite(cm.coldBoreHotThreshold, 100, 0, 100);
  let coldBoreDamageMult = 1;
  let projArmorShredBonus = 0;
  if (coldThreshold > 0 && shotHeatPct < coldThreshold) {
    coldBoreDamageMult = sanitizeFinite(cm.coldBoreColdDamageMult, 1, 0, 100);
    projArmorShredBonus = clamp(
      sanitizeFinite(cm.coldBoreColdArmorShredBonus, 0, 0, 1),
      0,
      1,
    );
  } else if (hotThreshold < 100 && shotHeatPct > hotThreshold) {
    coldBoreDamageMult = sanitizeFinite(cm.coldBoreHotDamageMult, 1, 0, 100);
  }

  const baseSpreadRad = sanitizeFinite(
    spec.spreadRad,
    DEFAULT_TURRET_SPEC.spreadRad,
    0,
    Math.PI / 2,
  );
  const heatSpreadRad = sanitizeFinite(spec.heatSpreadRad ?? 0, 0, 0, Math.PI / 2);
  const effectiveSpreadRad = baseSpreadRad + heatSpreadRad * heatRatioBeforeShot;

  const splitMods = computeSplitProjectileMods(state, cardPoolOverride);
  const snareKnockbackMult = sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100);
  let polarityDamageMult = 1;
  let polarityKnockbackMult = 1;
  let projArmorShredMult = 1;
  if (cm.hasAlternatingPolarity) {
    const isOddShot = turret.shotsFired % 2 === 0;
    if (isOddShot) {
      polarityDamageMult = sanitizeFinite(cm.oddDamageMult, 1, 0, 100);
      polarityKnockbackMult = sanitizeFinite(cm.oddKnockbackMult, 1, 0, 100);
      projArmorShredBonus = clamp(
        projArmorShredBonus + sanitizeFinite(cm.oddArmorShredBonus, 0, 0, 1),
        0,
        1,
      );
    } else {
      polarityDamageMult = sanitizeFinite(cm.evenDamageMult, 1, 0, 100);
      polarityKnockbackMult = sanitizeFinite(cm.evenKnockbackMult, 1, 0, 100);
      projArmorShredMult = clamp(sanitizeFinite(cm.evenArmorShredMult, 1, 0, 1), 0, 1);
    }
  }
  const effectiveKnockback =
    sanitizeFinite(spec.knockback ?? 0, 0, 0, 10_000) *
    splitMods.damageMult *
    polarityKnockbackMult *
    snareKnockbackMult;
  const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);
  const specOptimalRange = sanitizeFinite(spec.optimalRangeMax ?? 0, 0, 0, 100_000);
  const specFarMult = sanitizeFinite(spec.farRangeDamageMult ?? 1, 1, 0, 10);
  const pierceDamageRamp = sanitizeFinite(spec.pierceDamageRamp ?? 0, 0, 0, 100);
  const pierceArmorShredRamp = clamp(
    sanitizeFinite(spec.pierceArmorShredRamp ?? 0, 0, 0, 1),
    0,
    1,
  );
  const effectiveBlastRadius =
    sanitizeFinite(spec.blastRadius ?? 0, 0, 0, 10_000) * splitMods.blastRadiusMult;
  const delivery = spec.delivery;

  fillEffectiveCritStats(state);
  const effectiveCritChance = critStatsScratch.critChance;
  const effectiveCritMult = critStatsScratch.critMultiplier;

  const count = Math.max(1, Math.trunc(spec.projectileCount));
  for (let i = 0; i < count; i += 1) {
    let spreadOffset = 0;
    if (count === 1) {
      if (effectiveSpreadRad > 0) {
        spreadOffset = nextRange(state, -effectiveSpreadRad, effectiveSpreadRad);
      }
    } else {
      const fanOffset = -effectiveSpreadRad + (2 * effectiveSpreadRad * i) / (count - 1);
      const jitter =
        effectiveSpreadRad > 0
          ? nextRange(state, -effectiveSpreadRad * 0.12, effectiveSpreadRad * 0.12)
          : 0;
      spreadOffset = fanOffset + jitter;
    }

    const isCrit = nextFloat(state) < effectiveCritChance;
    const rawBaseDamage =
      (isCrit ? spec.damage * effectiveCritMult : spec.damage) * tuningDamageMult;
    const baseDamage =
      rawBaseDamage *
      activeDamageMult *
      coldBoreDamageMult *
      redlineDamageMult *
      lawHotDamageMult *
      polarityDamageMult;
    const damage = ricochetBounces > 0 ? baseDamage * ricochetDirectMult : baseDamage;

    const projId = state.nextEntityId;
    state.nextEntityId += 1;

    if (delivery === 'delayed_mortar') {
      const maxMortarY = Math.max(
        TOP_ENGAGE_Y,
        state.world.defenseLineY - MORTAR_DEFENSE_LINE_MARGIN,
      );
      const fallbackDist = specRange > 0 ? Math.min(420, specRange * 0.55) : 420;
      const rawAimX = Number.isFinite(input.aimX)
        ? input.aimX
        : turret.x + dirX * fallbackDist;
      const rawAimY = Number.isFinite(input.aimY)
        ? input.aimY
        : turret.y + dirY * fallbackDist;
      const baseTarget = clampPointWithinRange(
        rawAimX,
        rawAimY,
        turret.x,
        turret.y,
        specRange,
        state.world.roadLeft,
        state.world.roadRight,
        TOP_ENGAGE_Y,
        maxMortarY,
      );
      let tx = baseTarget.x;
      let ty = baseTarget.y;
      if (spreadOffset !== 0) {
        const baseDx = baseTarget.x - turret.x;
        const baseDy = baseTarget.y - turret.y;
        const baseDist = Math.hypot(baseDx, baseDy);
        const targetDist = specRange > 0 ? clamp(baseDist, 10, specRange) : Math.max(10, baseDist);
        const centerAngle =
          baseDist > 1e-6 ? Math.atan2(baseDy, baseDx) : turret.aimAngle;
        const fanned = clampPointWithinRange(
          turret.x + Math.cos(centerAngle + spreadOffset) * targetDist,
          turret.y + Math.sin(centerAngle + spreadOffset) * targetDist,
          turret.x,
          turret.y,
          specRange,
          state.world.roadLeft,
          state.world.roadRight,
          TOP_ENGAGE_Y,
          maxMortarY,
        );
        tx = fanned.x;
        ty = fanned.y;
      }

      const fuseSec = sanitizeFinite(spec.fuseSec ?? 0.5, 0.5, 0.05, 30);
      const fuseTicks = Math.max(1, Math.round(fuseSec * TICK_RATE));
      const burnDurationSec = sanitizeFinite(spec.burnDurationSec ?? 0, 0, 0, 120);
      const burnDurationTicks =
        burnDurationSec > 0 ? Math.max(1, Math.round(burnDurationSec * TICK_RATE)) : 0;
      const baseBurnDps = sanitizeFinite(spec.burnDps ?? 0, 0, 0, 1_000_000);
      const effectiveBurnDps =
        baseBurnDps > 0
          ? baseBurnDps *
            splitMods.damageMult *
            tuningDamageMult *
            activeDamageMult *
            coldBoreDamageMult *
            redlineDamageMult *
            lawHotDamageMult
          : 0;
      const flightSec = fuseTicks * FIXED_DT;

      state.projectiles.push({
        id: projId,
        weaponId: spec.id,
        x: muzzleX,
        y: muzzleY,
        prevX: muzzleX,
        prevY: muzzleY,
        vx: (tx - muzzleX) / flightSec,
        vy: (ty - muzzleY) / flightSec,
        radius: spec.projectileRadius,
        damage,
        baseDamage,
        isCrit,
        inRedline,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: ricochetBounces,
        bouncedCount: 0,
        armorShredBonus: projArmorShredBonus,
        ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
        hitIds: [],
        lifeTicks: 0,
        delivery: 'delayed_mortar',
        originX: muzzleX,
        originY: muzzleY,
        targetX: tx,
        targetY: ty,
        fuseTicks,
        fuseRemainingTicks: fuseTicks,
        mortarProgress: 0,
        blastRadius: effectiveBlastRadius,
        knockback: effectiveKnockback,
        burnDps: effectiveBurnDps,
        burnDurationTicks,
      });
      continue;
    }

    if (delivery === 'returning_blade') {
      const maxBladeY = Math.max(
        TOP_ENGAGE_Y,
        state.world.defenseLineY - BLADE_DEFENSE_LINE_MARGIN,
      );
      const fallbackDist = specRange > 0 ? Math.min(500, specRange * 0.65) : 500;
      const rawAimX = Number.isFinite(input.aimX)
        ? input.aimX
        : turret.x + dirX * fallbackDist;
      const rawAimY = Number.isFinite(input.aimY)
        ? input.aimY
        : turret.y + dirY * fallbackDist;
      const baseApex = clampPointWithinRange(
        rawAimX,
        rawAimY,
        turret.x,
        turret.y,
        specRange,
        state.world.roadLeft,
        state.world.roadRight,
        TOP_ENGAGE_Y,
        maxBladeY,
      );
      let tx = baseApex.x;
      let ty = baseApex.y;
      if (spreadOffset !== 0) {
        const baseDx = baseApex.x - turret.x;
        const baseDy = baseApex.y - turret.y;
        const baseDist = Math.hypot(baseDx, baseDy);
        const apexDist =
          specRange > 0
            ? clamp(baseDist, BLADE_MIN_APEX_DIST, specRange)
            : Math.max(BLADE_MIN_APEX_DIST, baseDist);
        const centerAngle =
          baseDist > 1e-6 ? Math.atan2(baseDy, baseDx) : turret.aimAngle;
        const fanned = clampPointWithinRange(
          turret.x + Math.cos(centerAngle + spreadOffset) * apexDist,
          turret.y + Math.sin(centerAngle + spreadOffset) * apexDist,
          turret.x,
          turret.y,
          specRange,
          state.world.roadLeft,
          state.world.roadRight,
          TOP_ENGAGE_Y,
          maxBladeY,
        );
        tx = fanned.x;
        ty = fanned.y;
      }

      const bladeRadius =
        effectiveBlastRadius > 0
          ? Math.max(7.5, Math.min(18, effectiveBlastRadius * 0.55))
          : spec.projectileRadius;
      const hoverSec = sanitizeFinite(spec.fuseSec ?? 0.45, 0.45, 0.05, 10);
      const hoverTicks = Math.max(1, Math.round(hoverSec * TICK_RATE));
      const returnMult = sanitizeFinite(spec.returnDamageMult ?? 1.34, 1.34, 0.1, 10);
      const midX = (state.world.roadLeft + state.world.roadRight) * 0.5;
      const flankSign =
        Math.abs(tx - midX) > 10
          ? tx > midX
            ? -1
            : 1
          : (turret.shotsFired + i) % 2 === 0
            ? 1
            : -1;
      const launchDx = tx - muzzleX;
      const launchDy = ty - muzzleY;
      const launchDist = Math.hypot(launchDx, launchDy);
      const fallbackAngle = clamp(turret.aimAngle + spreadOffset, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
      const vx =
        launchDist > 1e-6
          ? (launchDx / launchDist) * spec.projectileSpeed
          : Math.cos(fallbackAngle) * spec.projectileSpeed;
      const vy =
        launchDist > 1e-6
          ? (launchDy / launchDist) * spec.projectileSpeed
          : Math.sin(fallbackAngle) * spec.projectileSpeed;
      const bladeMaxPierce = Math.max(0, Math.trunc(spec.pierce));

      state.projectiles.push({
        id: projId,
        weaponId: spec.id,
        x: muzzleX,
        y: muzzleY,
        prevX: turret.x,
        prevY: turret.y,
        vx,
        vy,
        radius: bladeRadius,
        damage,
        baseDamage,
        isCrit,
        inRedline,
        pierceLeft: bladeMaxPierce,
        piercedCount: 0,
        bouncesLeft: ricochetBounces,
        bouncedCount: 0,
        armorShredBonus: projArmorShredBonus,
        ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
        hitIds: [],
        lifeTicks: 0,
        delivery: 'returning_blade',
        originX: turret.x,
        originY: turret.y,
        targetX: tx,
        targetY: ty,
        blastRadius: effectiveBlastRadius,
        knockback: effectiveKnockback,
        bladePhase: 'outbound',
        hoverTicksLeft: hoverTicks,
        returnDamageMult: returnMult,
        returnFlankSign: flankSign,
        returnProgress: 0,
        returnTotalTicks: 0,
        bladeMaxPierce,
      });
      continue;
    }

    const shotAngle = clamp(turret.aimAngle + spreadOffset, MIN_AIM_ANGLE, MAX_AIM_ANGLE);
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
      inRedline,
      pierceLeft: Math.max(0, Math.trunc(spec.pierce)),
      piercedCount: 0,
      bouncesLeft: ricochetBounces,
      bouncedCount: 0,
      armorShredBonus: projArmorShredBonus,
      ...(projArmorShredMult !== 1 ? { armorShredMult: projArmorShredMult } : {}),
      hitIds: [],
      lifeTicks: 0,
      ...(delivery !== undefined ? { delivery } : {}),
      ...(specRange > 0
        ? {
            originX: turret.x,
            originY: turret.y,
            traveledDist: TURRET_MUZZLE_LENGTH,
            maxRange: specRange,
          }
        : {}),
      ...(specRange > 0 && specFarMult < 1 && specOptimalRange < specRange
        ? {
            optimalRangeMax: specOptimalRange,
            farRangeDamageMult: specFarMult,
          }
        : {}),
      ...(effectiveKnockback > 0 ? { knockback: effectiveKnockback } : {}),
      ...(pierceDamageRamp > 0 ? { pierceDamageRamp } : {}),
      ...(pierceArmorShredRamp > 0 ? { pierceArmorShredRamp } : {}),
    };

    state.projectiles.push(projectile);
  }

  const baseHeatPerShot = sanitizeFinite(
    spec.heatPerShot,
    DEFAULT_TURRET_SPEC.heatPerShot,
    0,
    1_000_000,
  );
  const baseFireRate = sanitizeFinite(spec.fireRate, DEFAULT_TURRET_SPEC.fireRate, 0.01, 1_000);

  const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 0, 1_000_000_000);
  const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
  const missingTenPct =
    safeMaxHp > 0 ? clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10) : 0;
  const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
  const fireRateMult =
    tierSpec.fireRateMult *
    tuningFireRateMult *
    (1 + missingTenPct * sanitizeFinite(cm.missingHpFireRatePer10Pct, 0, 0, 100));
  const heatPerShotMult =
    tierSpec.heatPerShotMult *
    lawHeatPerShotMult *
    (1 + missingTenPct * sanitizeFinite(cm.missingHpHeatPer10Pct, 0, 0, 100));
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
  state.tideState.hasFiredInTide = true;
  turret.recoil = 1;
  turret.fireCooldown += 1 / effectiveFireRate;
  turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);

  const heatRatio = maxHeat > 0 ? clamp(turret.heat / maxHeat, 0, 1) : 0;
  events.push({
    type: 'fire',
    tick: state.tick,
    weaponId: spec.id,
    muzzleX,
    muzzleY,
    angle: turret.aimAngle,
    heatRatio,
    inRedline,
    ...(delivery !== undefined ? { delivery } : {}),
  });

  if (maxHeat > 0 && turret.heat >= maxHeat) {
    enterTurretOverheat(state, events);
  } else if (cm.hasManualVentBarrier && maxHeat > 0 && !turret.overheated) {
    const postShotHeatPct = (turret.heat / maxHeat) * 100;
    const minPeak = sanitizeFinite(cm.ventBarrierMinPeakHeat, 100, 0, 100);
    if (postShotHeatPct >= minPeak - 1e-9) {
      cm.ventBarrierArmed = true;
    }
  }
  syncTurretThrottleDerived(turret);
}

function stepTurret(
  state: SimState,
  input: SimInput,
  events: SimEvent[],
  cardPoolOverride?: readonly UpgradeCardDef[],
): void {
  const turret = state.turret;
  const spec = turret.spec;
  const overheatedBeforeThrottle = turret.overheated;
  updateTurretThrottle(state, input, events);
  if (isSimDefeated(state)) {
    return;
  }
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
      !isSimDefeated(state) &&
      state.phase === 'combat' &&
      turret.fireCooldown <= FIRE_COOLDOWN_EPS &&
      !turret.overheated &&
      shots < MAX_SHOTS_PER_TICK
    ) {
      fireTurretVolley(state, input, events, cardPoolOverride);
      firedThisTick = true;
      shots += 1;
    }
  }
  if (isSimDefeated(state)) {
    return;
  }

  const coolMult =
    state.phase === 'intermission' ? INTERMISSION_COOL_MULTIPLIER : 1;
  const maxHeat = sanitizeFinite(spec.maxHeat, DEFAULT_TURRET_SPEC.maxHeat, 0, 1_000_000);
  const currentHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);

  if (turret.overheated) {
    if (!firedThisTick && overheatedBeforeThrottle) {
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
          turret.overheatCycleInitialLockSec = 0;
          turret.overheatCycleLockCutUsedSec = 0;
          turret.fireCooldown = 0;
          turret.fireCooldownTier = clampThrottleTier(turret.throttleTier);
          events.push({
            type: 'overheat',
            tick: state.tick,
            entered: false,
          });
        }
      }
    }
  } else if (currentHeat > 0) {
    // Net-Heat rule: passive cooling runs continuously every non-overheated tick, including while firing.
    // Ashencrown Phase 1 thermal_suppression slows passive cooling ONLY (never extends overheat lock recovery).
    const coolRate = sanitizeFinite(spec.coolRate, DEFAULT_TURRET_SPEC.coolRate, 0, 1_000_000);
    const tuningCoolMult = 1 + sanitizeFinite(state.cardMods.tuningCoolRateBonus, 0, 0, 100);
    const coolLaw = getActiveTidebringerRuleOverride(state);
    const lawCoolMult =
      coolLaw?.kind === 'thermal_suppression'
        ? clamp(sanitizeFinite(coolLaw.coolRateMultiplier, 1, 0.05, 1), 0.05, 1)
        : 1;
    turret.heat = Math.max(
      0,
      currentHeat - coolRate * tuningCoolMult * coolMult * lawCoolMult * FIXED_DT,
    );
  }

  syncTurretThrottleDerived(turret);

  const cm = state.cardMods;
  if (
    state.phase === 'combat' &&
    cm.hasManualVentBarrier &&
    cm.ventBarrierArmed &&
    !turret.overheated &&
    !overheatedBeforeThrottle &&
    !firedThisTick &&
    !wantsFire &&
    maxHeat > 0
  ) {
    const coolTarget = sanitizeFinite(cm.ventBarrierCoolTargetHeat, 0, 0, 100);
    const curHeatPct = (sanitizeFinite(turret.heat, 0, 0, 1_000_000) / maxHeat) * 100;
    if (curHeatPct <= coolTarget + 1e-9) {
      cm.ventBarrierArmed = false;
      const grant = sanitizeFinite(cm.ventBarrierGrant, 0, 0, 1_000_000);
      const maxBar = sanitizeFinite(cm.ventBarrierMax, 0, 0, 1_000_000);
      if (grant > 0 && maxBar > 0) {
        const curBar = sanitizeFinite(cm.ventBarrierHp, 0, 0, maxBar);
        cm.ventBarrierHp = Math.min(maxBar, round2(curBar + grant));
      }
    }
  }

  const maxKillRefundPerSec = sanitizeFinite(
    state.cardMods.killHeatRefundMaxPerSec,
    0,
    0,
    1_000_000,
  );
  if (maxKillRefundPerSec > 0) {
    const curBudget = sanitizeFinite(
      state.cardMods.killHeatRefundBudget,
      0,
      0,
      maxKillRefundPerSec,
    );
    state.cardMods.killHeatRefundBudget = Math.min(
      maxKillRefundPerSec,
      curBudget + maxKillRefundPerSec * FIXED_DT,
    );
  }

  const repairPerSec = sanitizeFinite(state.cardMods.fieldRepairPerSec, 0, 0, 1_000_000);
  if (repairPerSec > 0) {
    const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);
    const specOptimalRange = sanitizeFinite(spec.optimalRangeMax ?? 0, 0, 0, 100_000);
    const hasFiredInTide = state.tideState.hasFiredInTide === true;
    let hasEngageableAsher = false;
    for (let i = 0; i < state.ashers.length; i += 1) {
      const asher = state.ashers[i]!;
      if (
        asher.hp > 0 &&
        !isAsherInvulnerable(asher) &&
        asher.y + asher.radius > TOP_ENGAGE_Y
      ) {
        if (specRange > 0) {
          const dist = Math.hypot(asher.x - turret.x, asher.y - turret.y);
          if (dist > specRange + asher.radius + 1e-9) {
            continue;
          }
          if (
            !hasFiredInTide &&
            specOptimalRange > 0 &&
            dist > specOptimalRange + asher.radius + 1e-9
          ) {
            continue;
          }
        }
        hasEngageableAsher = true;
        break;
      }
    }
    if (
      state.phase !== 'combat' ||
      overheatedBeforeThrottle ||
      turret.overheated ||
      firedThisTick ||
      wantsFire ||
      !hasEngageableAsher
    ) {
      state.cardMods.fieldRepairHoldTicks = 0;
    } else {
      const holdDelaySec = sanitizeFinite(
        state.cardMods.fieldRepairHoldDelaySec,
        1,
        0,
        1_000,
      );
      const prevTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(state.cardMods.fieldRepairHoldTicks, 0, 0, 1_000_000_000)),
      );
      const nextTicks = prevTicks + 1;
      state.cardMods.fieldRepairHoldTicks = nextTicks;
      const prevSec = prevTicks * FIXED_DT;
      const nextSec = nextTicks * FIXED_DT;
      const repairDt = Math.min(FIXED_DT, nextSec - Math.max(prevSec, holdDelaySec));
      if (repairDt > 1e-9 && state.hp > 0 && state.hp < state.maxHp) {
        const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
        state.hp = Math.min(safeMaxHp, state.hp + repairPerSec * repairDt);
      }
    }
  }
}

function computeEffectiveSnareMult(
  asher: Pick<Asher, 'snareTicksLeft' | 'snareSpeedMult' | 'kbResist'>,
): number {
  const snareTicks = Math.max(
    0,
    Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
  );
  if (snareTicks <= 0) {
    return 1;
  }
  const rawSnareMult = clamp(
    sanitizeFinite(asher.snareSpeedMult ?? 1, 1, 0.01, 1),
    0.01,
    1,
  );
  const kbResist = clamp(sanitizeFinite(asher.kbResist ?? 0, 0, 0, 1), 0, 1);
  return 1 - (1 - rawSnareMult) * (1 - 0.5 * kbResist);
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
  const tvy = target.vy * computeEffectiveSnareMult(target);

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
    ricochetDirScratch.nx = aimDx / aimDist;
    ricochetDirScratch.ny = aimDy / aimDist;
    return ricochetDirScratch;
  }
  const directDist = Math.hypot(rx, ry);
  if (directDist > 1e-6) {
    ricochetDirScratch.nx = rx / directDist;
    ricochetDirScratch.ny = ry / directDist;
    return ricochetDirScratch;
  }
  if (speed > 1e-6) {
    ricochetDirScratch.nx = projVx / speed;
    ricochetDirScratch.ny = projVy / speed;
    return ricochetDirScratch;
  }
  ricochetDirScratch.nx = 0;
  ricochetDirScratch.ny = -1;
  return ricochetDirScratch;
}

function findRicochetTarget(
  ashers: readonly Asher[],
  sourceAsher: Asher,
  excludeIds: readonly number[],
  ricochetWorldRadius: number,
  ricochetMaxDistSq: number,
): Asher | null {
  if (ricochetWorldRadius < 0) {
    return null;
  }
  let nextTarget: Asher | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  const rMinX = gridCellX(sourceAsher.x - ricochetWorldRadius);
  const rMaxX = gridCellX(sourceAsher.x + ricochetWorldRadius);
  const rMinY = gridCellY(sourceAsher.y - ricochetWorldRadius);
  const rMaxY = gridCellY(sourceAsher.y + ricochetWorldRadius);
  for (let cy = rMinY; cy <= rMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = rMinX; cx <= rMaxX; cx += 1) {
      let idx = gridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = ashers[idx]!;
        if (
          other.hp > 0 &&
          !isAsherInvulnerable(other) &&
          !isSameTickOffspringId(other.id) &&
          !hasHitId(excludeIds, other.id)
        ) {
          const dx = other.x - sourceAsher.x;
          const dy = other.y - sourceAsher.y;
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
  return nextTarget;
}

function collectReservedPierceIds(
  state: SimState,
  proj: Projectile,
  candidate: SweptHitCandidate,
): number {
  const limit = proj.pierceLeft;
  if (limit <= 0) {
    return 0;
  }
  const speedSq = proj.vx * proj.vx + proj.vy * proj.vy;
  if (!(speedSq > 1e-9)) {
    return 0;
  }
  const speed = Math.sqrt(speedSq);
  let maxForwardDist = Number.POSITIVE_INFINITY;
  if (proj.bouncedCount === 0 && proj.maxRange !== undefined && proj.maxRange > 0) {
    const ox = proj.originX ?? state.turret.x;
    const oy = proj.originY ?? state.turret.y;
    const distAtHit = Math.hypot(candidate.hitX - ox, candidate.hitY - oy);
    maxForwardDist = Math.max(0, proj.maxRange - distAtHit);
    if (maxForwardDist <= 1e-6) {
      return 0;
    }
  }
  if (projGridStateScratch.engageableCount <= 0) {
    return 0;
  }
  const respectShieldBlockPierce = !(
    proj.delivery === 'returning_blade' && proj.bladePhase === 'return'
  );
  ensureReservedRayCapacity(limit + 1);
  let kept = 0;
  const ashers = state.ashers;
  const pad = proj.radius + projGridStateScratch.maxAsherRadius + 1;
  const invSpeed = 1 / speed;
  const dirX = proj.vx * invSpeed;
  const dirY = proj.vy * invSpeed;
  const gridMaxX = GRID_ORIGIN_X + GRID_COLS * GRID_CELL_SIZE;
  const gridMaxY = GRID_ORIGIN_Y + GRID_ROWS * GRID_CELL_SIZE;
  let exitDist = Number.POSITIVE_INFINITY;
  if (dirX > 1e-9) {
    const tx = (gridMaxX + pad - candidate.hitX) / dirX;
    if (tx > 0 && tx < exitDist) {
      exitDist = tx;
    }
  } else if (dirX < -1e-9) {
    const tx = (GRID_ORIGIN_X - pad - candidate.hitX) / dirX;
    if (tx > 0 && tx < exitDist) {
      exitDist = tx;
    }
  }
  if (dirY > 1e-9) {
    const ty = (gridMaxY + pad - candidate.hitY) / dirY;
    if (ty > 0 && ty < exitDist) {
      exitDist = ty;
    }
  } else if (dirY < -1e-9) {
    const ty = (GRID_ORIGIN_Y - pad - candidate.hitY) / dirY;
    if (ty > 0 && ty < exitDist) {
      exitDist = ty;
    }
  }
  const finiteExitDist = Number.isFinite(exitDist)
    ? exitDist
    : Number.isFinite(maxForwardDist)
      ? maxForwardDist
      : 0;
  const rayLen = Math.max(0, Math.min(maxForwardDist, finiteExitDist));
  const endX = candidate.hitX + dirX * rayLen;
  const endY = candidate.hitY + dirY * rayLen;
  const segMinX = candidate.hitX < endX ? candidate.hitX : endX;
  const segMaxX = candidate.hitX > endX ? candidate.hitX : endX;
  const segMinY = candidate.hitY < endY ? candidate.hitY : endY;
  const segMaxY = candidate.hitY > endY ? candidate.hitY : endY;
  const cMinX = gridCellX(segMinX - pad);
  const cMaxX = gridCellX(segMaxX + pad);
  const cMinY = gridCellY(segMinY - pad);
  const cMaxY = gridCellY(segMaxY + pad);

  const absDirY = dirY < 0 ? -dirY : dirY;
  const invDirY = absDirY > 1e-6 ? 1 / dirY : 0;
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    let rowCMinX = cMinX;
    let rowCMaxX = cMaxX;
    if (absDirY > 1e-6) {
      const rowY0 = GRID_ORIGIN_Y + cy * GRID_CELL_SIZE;
      const rowY1 = rowY0 + GRID_CELL_SIZE;
      let sLow: number;
      let sHigh: number;
      if (dirY > 0) {
        sLow = cy === 0 ? 0 : (rowY0 - pad - candidate.hitY) * invDirY;
        sHigh = cy === GRID_ROWS - 1 ? rayLen : (rowY1 + pad - candidate.hitY) * invDirY;
      } else {
        sLow = cy === GRID_ROWS - 1 ? 0 : (rowY1 + pad - candidate.hitY) * invDirY;
        sHigh = cy === 0 ? rayLen : (rowY0 - pad - candidate.hitY) * invDirY;
      }
      const s0 = sLow > 0 ? sLow : 0;
      const s1 = sHigh < rayLen ? sHigh : rayLen;
      if (s0 > s1) {
        continue;
      }
      const x0 = candidate.hitX + dirX * s0;
      const x1 = candidate.hitX + dirX * s1;
      const slabMinX = x0 < x1 ? x0 : x1;
      const slabMaxX = x0 > x1 ? x0 : x1;
      const tightenedMinX = gridCellX(slabMinX - pad);
      const tightenedMaxX = gridCellX(slabMaxX + pad);
      if (tightenedMinX > rowCMinX) {
        rowCMinX = tightenedMinX;
      }
      if (tightenedMaxX < rowCMaxX) {
        rowCMaxX = tightenedMaxX;
      }
      if (rowCMinX > rowCMaxX) {
        continue;
      }
    }
    const rowOffset = cy * GRID_COLS;
    for (let cx = rowCMinX; cx <= rowCMaxX; cx += 1) {
      let idx = gridHead[rowOffset + cx]!;
      while (idx !== -1) {
        const other = ashers[idx]!;
        idx = gridNext[idx]!;
        if (
          other.hp <= 0 ||
          isAsherInvulnerable(other) ||
          isSameTickOffspringId(other.id) ||
          other.y + other.radius <= TOP_ENGAGE_Y ||
          hasHitId(proj.hitIds, other.id)
        ) {
          continue;
        }
        const dx = other.x - candidate.hitX;
        const dy = other.y - candidate.hitY;
        const distSq = dx * dx + dy * dy;
        const combinedR = proj.radius + other.radius;
        const c = distSq - combinedR * combinedR;
        let tEntry: number;
        if (c <= 0) {
          tEntry = 0;
        } else {
          const projDot = dx * proj.vx + dy * proj.vy;
          if (projDot <= 0) {
            continue;
          }
          const quarterDisc = projDot * projDot - speedSq * c;
          if (quarterDisc < 0) {
            continue;
          }
          tEntry = Math.max(0, (projDot - Math.sqrt(quarterDisc)) / speedSq);
        }
        if (tEntry * speed > maxForwardDist + 1e-6) {
          continue;
        }
        const otherId = other.id;
        if (kept === limit) {
          const last = limit - 1;
          const lastAlong = reservedRayAlongScratch[last]!;
          if (
            tEntry > lastAlong ||
            (tEntry === lastAlong &&
              (distSq > reservedRayDistSqScratch[last]! ||
                (distSq === reservedRayDistSqScratch[last]! &&
                  otherId >= reservedRayIdScratch[last]!)))
          ) {
            continue;
          }
        }
        const blocksPierce =
          respectShieldBlockPierce && shouldShieldBlockPierce(other, other.shield) ? 1 : 0;
        let pos = kept < limit ? kept : limit - 1;
        while (pos > 0) {
          const prev = pos - 1;
          const prevAlong = reservedRayAlongScratch[prev]!;
          const better =
            tEntry !== prevAlong
              ? tEntry < prevAlong
              : distSq !== reservedRayDistSqScratch[prev]!
                ? distSq < reservedRayDistSqScratch[prev]!
                : otherId < reservedRayIdScratch[prev]!;
          if (!better) {
            break;
          }
          reservedRayIdScratch[pos] = reservedRayIdScratch[prev]!;
          reservedRayAlongScratch[pos] = prevAlong;
          reservedRayDistSqScratch[pos] = reservedRayDistSqScratch[prev]!;
          reservedRayBlocksPierceScratch[pos] = reservedRayBlocksPierceScratch[prev]!;
          pos = prev;
        }
        reservedRayIdScratch[pos] = otherId;
        reservedRayAlongScratch[pos] = tEntry;
        reservedRayDistSqScratch[pos] = distSq;
        reservedRayBlocksPierceScratch[pos] = blocksPierce;
        if (kept < limit) {
          kept += 1;
        }
      }
    }
  }
  if (respectShieldBlockPierce) {
    for (let i = 0; i < kept; i += 1) {
      if (reservedRayBlocksPierceScratch[i] === 1) {
        kept = i + 1;
        break;
      }
    }
  }
  return kept;
}

function buildChildExcludeIds(hitIds: readonly number[], reservedCount: number): number[] {
  const hitLen = hitIds.length;
  childExcludeIdsScratch.length = hitLen + reservedCount;
  for (let i = 0; i < hitLen; i += 1) {
    childExcludeIdsScratch[i] = hitIds[i]!;
  }
  for (let i = 0; i < reservedCount; i += 1) {
    childExcludeIdsScratch[hitLen + i] = reservedRayIdScratch[i]!;
  }
  return childExcludeIdsScratch;
}

function resolveRicochetVelocity(
  state: SimState,
  proj: Projectile,
  candidate: SweptHitCandidate,
  excludeIds: readonly number[],
  ricochetWorldRadius: number,
  ricochetMaxDistSq: number,
): { readonly vx: number; readonly vy: number; readonly target: Asher } | null {
  const nextTarget = findRicochetTarget(
    state.ashers,
    candidate.asher,
    excludeIds,
    ricochetWorldRadius,
    ricochetMaxDistSq,
  );
  if (nextTarget === null) {
    return null;
  }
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
  ricochetVelScratch.vx = nx * speed;
  ricochetVelScratch.vy = ny * speed;
  ricochetVelScratch.target = nextTarget;
  return ricochetVelScratch as { readonly vx: number; readonly vy: number; readonly target: Asher };
}

function stepBurnZones(state: SimState, events: SimEvent[]): void {
  const burnZones = state.burnZones;
  if (state.phase !== 'combat' || burnZones.length === 0) {
    return;
  }

  const activeArmorShred = clamp(
    sanitizeFinite(state.cardMods.baseArmorShred, 0, 0, 1) +
      sanitizeFinite(state.cardMods.activeTideArmorShredBonus, 0, 0, 1),
    0,
    1,
  );
  const healthyThreshold = clamp(
    sanitizeFinite(state.cardMods.corpseHealthyThreshold, 1, 0, 1),
    0,
    1,
  );
  const healthyMult = sanitizeFinite(
    state.cardMods.corpseHealthyDamageMult,
    1,
    0,
    100,
  );
  const snareDirectDamageMult = sanitizeFinite(
    state.cardMods.snareDirectDamageMult,
    1,
    0,
    100,
  );

  // Precompute union bounding box of active burn zones so distant ashers skip O(Z) checks cleanly
  let zMinX = Number.POSITIVE_INFINITY;
  let zMaxX = Number.NEGATIVE_INFINITY;
  let zMinY = Number.POSITIVE_INFINITY;
  let zMaxY = Number.NEGATIVE_INFINITY;
  let hasActiveZone = false;
  for (let z = 0; z < burnZones.length; z += 1) {
    const zone = burnZones[z]!;
    if (zone.remainingTicks <= 0 || zone.dps <= 0 || zone.radius <= 0) {
      continue;
    }
    hasActiveZone = true;
    if (zone.x - zone.radius < zMinX) zMinX = zone.x - zone.radius;
    if (zone.x + zone.radius > zMaxX) zMaxX = zone.x + zone.radius;
    if (zone.y - zone.radius < zMinY) zMinY = zone.y - zone.radius;
    if (zone.y + zone.radius > zMaxY) zMaxY = zone.y + zone.radius;
  }

  const ashers = state.ashers;
  burnZoneTargetsScratch.length = 0;
  if (hasActiveZone) {
    for (let i = 0; i < ashers.length; i += 1) {
      const a = ashers[i]!;
      if (
        a.hp > 0 &&
        !isAsherInvulnerable(a) &&
        a.y + a.radius > TOP_ENGAGE_Y &&
        a.x + a.radius >= zMinX &&
        a.x - a.radius <= zMaxX &&
        a.y + a.radius >= zMinY &&
        a.y - a.radius <= zMaxY
      ) {
        burnZoneTargetsScratch.push(a);
      }
    }
    if (burnZoneTargetsScratch.length > 1) {
      burnZoneTargetsScratch.sort(compareAshersById);
    }
  }

  let anyAsherKilled = false;
  const acquiredAuras =
    burnZoneTargetsScratch.length > 0 ? collectActiveAuraEmitters(state) : false;
  try {
    for (let i = 0; i < burnZoneTargetsScratch.length; i += 1) {
      const asher = burnZoneTargetsScratch[i]!;
      if (asher.hp <= 0 || isAsherInvulnerable(asher) || asher.y + asher.radius <= TOP_ENGAGE_Y) {
        continue;
      }

      let maxDps = 0;
      let bestShred = activeArmorShred;
      for (let z = 0; z < burnZones.length; z += 1) {
        const zone = burnZones[z]!;
        if (zone.remainingTicks <= 0 || zone.dps <= 0 || zone.radius <= 0) {
          continue;
        }
        const dx = asher.x - zone.x;
        const dy = asher.y - zone.y;
        const reach = zone.radius + asher.radius;
        if (
          dx >= -reach &&
          dx <= reach &&
          dy >= -reach &&
          dy <= reach &&
          dx * dx + dy * dy <= reach * reach
        ) {
          const zoneShred = clamp(
            sanitizeFinite(zone.armorShred ?? activeArmorShred, activeArmorShred, 0, 1),
            0,
            1,
          );
          if (zone.dps > maxDps || (zone.dps === maxDps && zoneShred > bestShred)) {
            maxDps = zone.dps;
            bestShred = zoneShred;
          }
        }
      }

      if (maxDps > 0) {
        let burnDamage = maxDps * FIXED_DT * snareDirectDamageMult;
        if (healthyMult !== 1 && asher.maxHp > 0 && asher.hp / asher.maxHp > healthyThreshold) {
          burnDamage *= healthyMult;
        }
        const app = damageAppScratch[0]!;
        app.rawDamage = burnDamage;
        app.armorShred = bestShred;
        app.hitX = asher.x;
        app.hitY = asher.y;
        app.angle = -Math.PI / 2;
        app.isCrit = false;
        app.piercedCount = 0;
        app.shrapnelDepth = undefined;
        app.fromOverheatBlast = undefined;
        app.isDot = true;
        app.isCounterSalvo = undefined;
        applyDamageToAsher(state, asher, app, events);
        if (asher.hp <= 0) {
          anyAsherKilled = true;
        }
      }
    }
  } finally {
    burnZoneTargetsScratch.length = 0;
    releaseActiveAuraEmitters(acquiredAuras);
  }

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

  let zoneWrite = 0;
  for (let z = 0; z < burnZones.length; z += 1) {
    const zone = burnZones[z]!;
    zone.remainingTicks = Math.max(0, Math.trunc(zone.remainingTicks) - 1);
    if (zone.remainingTicks > 0) {
      burnZones[zoneWrite] = zone;
      zoneWrite += 1;
    }
  }
  burnZones.length = zoneWrite;
}

function resolveProjectileImpact(
  state: SimState,
  asher: Asher,
  baseRawDamage: number,
  baseIsCrit: boolean,
  isDirectHit: boolean,
): void {
  let dmg = baseRawDamage;
  let crit = baseIsCrit;

  if (isDirectHit) {
    dmg *= projTickModsScratch.snareDirectDamageMult;
    if (
      projTickModsScratch.healthyMult !== 1 &&
      asher.maxHp > 0 &&
      asher.hp / asher.maxHp > projTickModsScratch.healthyThreshold
    ) {
      dmg *= projTickModsScratch.healthyMult;
    }
  }

  if (projTickModsScratch.snareActive) {
    asher.snareTicksLeft = Math.max(
      asher.snareTicksLeft ?? 0,
      projTickModsScratch.snareDurationTicks,
    );
    asher.snareSpeedMult = projTickModsScratch.snareSlowSpeedMult;
  }

  if (projTickModsScratch.longRangeActive) {
    const distRoad =
      Math.hypot(asher.x - state.turret.x, asher.y - state.turret.y) / ROAD_TO_WORLD_SCALE;
    if (distRoad > projTickModsScratch.longRangeFarThreshold) {
      dmg *= projTickModsScratch.longRangeFarDamageMult;
      if (!crit && projTickModsScratch.longRangeFarCritBonus > 0) {
        fillEffectiveCritStats(state);
        const baseCrit = critStatsScratch.critChance;
        const farCritCondChance =
          baseCrit >= 1
            ? 0
            : clamp(projTickModsScratch.longRangeFarCritBonus / (1 - baseCrit), 0, 1);
        if (farCritCondChance > 0 && nextFloat(state) < farCritCondChance) {
          crit = true;
          dmg *= critStatsScratch.critMultiplier;
        }
      }
    } else if (distRoad < projTickModsScratch.longRangeNearThreshold) {
      dmg *= projTickModsScratch.longRangeNearDamageMult;
    }
  }

  projHitOutcomeScratch.rawDamage = dmg;
  projHitOutcomeScratch.isCrit = crit;
}

function applyProjectileHitDamage(
  state: SimState,
  asher: Asher,
  armorShred: number,
  hitX: number,
  hitY: number,
  angle: number,
  piercedCount: number,
  events: SimEvent[],
): void {
  const app = damageAppScratch[0]!;
  app.rawDamage = projHitOutcomeScratch.rawDamage;
  app.armorShred = armorShred;
  app.hitX = hitX;
  app.hitY = hitY;
  app.angle = angle;
  app.isCrit = projHitOutcomeScratch.isCrit;
  app.piercedCount = piercedCount;
  app.shrapnelDepth = undefined;
  app.fromOverheatBlast = undefined;
  app.isDot = undefined;
  app.isCounterSalvo = undefined;
  applyDamageToAsher(state, asher, app, events);
}

function populateProjectileTickMods(state: SimState): void {
  const cm = state.cardMods;
  const snareSlowSpeedMult = clamp(sanitizeFinite(cm.snareSlowSpeedMult, 1, 0.01, 1), 0.01, 1);
  const snareDurationTicks = Math.max(
    0,
    Math.round(sanitizeFinite(cm.snareDurationSec, 0, 0, 1_000) * TICK_RATE),
  );
  const longRangeFarDamageMult = sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100);
  const longRangeFarCritBonus = clamp(sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1), 0, 1);
  const longRangeNearDamageMult = sanitizeFinite(cm.longRangeNearDamageMult, 1, 0, 100);

  projTickModsScratch.snareDirectDamageMult = sanitizeFinite(cm.snareDirectDamageMult, 1, 0, 100);
  projTickModsScratch.healthyThreshold = clamp(
    sanitizeFinite(cm.corpseHealthyThreshold, 1, 0, 1),
    0,
    1,
  );
  projTickModsScratch.healthyMult = sanitizeFinite(cm.corpseHealthyDamageMult, 1, 0, 100);
  projTickModsScratch.snareActive = snareDurationTicks > 0 && snareSlowSpeedMult < 1;
  projTickModsScratch.snareDurationTicks = snareDurationTicks;
  projTickModsScratch.snareSlowSpeedMult = snareSlowSpeedMult;
  projTickModsScratch.longRangeActive =
    longRangeFarDamageMult !== 1 || longRangeFarCritBonus > 0 || longRangeNearDamageMult !== 1;
  projTickModsScratch.longRangeFarThreshold = sanitizeFinite(
    cm.longRangeFarThreshold,
    0,
    0,
    10_000,
  );
  projTickModsScratch.longRangeFarDamageMult = longRangeFarDamageMult;
  projTickModsScratch.longRangeFarCritBonus = longRangeFarCritBonus;
  projTickModsScratch.longRangeNearThreshold = sanitizeFinite(
    cm.longRangeNearThreshold,
    0,
    0,
    10_000,
  );
  projTickModsScratch.longRangeNearDamageMult = longRangeNearDamageMult;
}

// Dedicated small helper so V8 Maglev always inlines gridCellX/gridCellY without HeapNumber boxing.
function buildProjectileSpatialGrid(ashers: readonly Asher[]): void {
  const len = ashers.length;
  let engageable = 0;
  let maxRadius = 0;
  if (len > 0) {
    ensureGridCapacity(len);
    gridHead.fill(-1);
    for (let j = len - 1; j >= 0; j -= 1) {
      const asher = ashers[j]!;
      if (
        asher.hp <= 0 ||
        isAsherInvulnerable(asher) ||
        isSameTickOffspringId(asher.id) ||
        asher.y + asher.radius <= TOP_ENGAGE_Y
      ) {
        continue;
      }
      if (asher.radius > maxRadius) {
        maxRadius = asher.radius;
      }
      const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
      gridNext[j] = gridHead[cell]!;
      gridHead[cell] = j;
      engageable += 1;
    }
  }
  projGridStateScratch.engageableCount = engageable;
  projGridStateScratch.maxAsherRadius = maxRadius;
  projGridStateScratch.gridIndexedLen = len;
}

function syncProjectileGridAdditions(
  ashers: readonly Asher[],
  events: readonly SimEvent[],
): boolean {
  // Re-bin in-place if a mid-tick charge_interrupt pushed a Boss across 64px spatial grid rows.
  let displacedExisting = false;
  let cursor = projGridStateScratch.gridEventCursor;
  const evLen = events.length;
  while (cursor < evLen) {
    const ev = events[cursor]!;
    cursor += 1;
    if (
      ev.type === 'boss_ability' &&
      ev.abilityKind === 'charge_interrupt' &&
      ev.phase === 'trigger'
    ) {
      displacedExisting = true;
    }
  }
  projGridStateScratch.gridEventCursor = cursor;
  if (displacedExisting) {
    buildProjectileSpatialGrid(ashers);
    return true;
  }
  const indexedLen = projGridStateScratch.gridIndexedLen;
  const len = ashers.length;
  if (len <= indexedLen) {
    return false;
  }
  ensureGridCapacity(len);
  let maxRadius = projGridStateScratch.maxAsherRadius;
  let engageable = projGridStateScratch.engageableCount;
  for (let j = indexedLen; j < len; j += 1) {
    const asher = ashers[j]!;
    if (
      asher.hp <= 0 ||
      isAsherInvulnerable(asher) ||
      isSameTickOffspringId(asher.id) ||
      asher.y + asher.radius <= TOP_ENGAGE_Y
    ) {
      continue;
    }
    if (asher.radius > maxRadius) {
      maxRadius = asher.radius;
    }
    const cell = gridCellY(asher.y) * GRID_COLS + gridCellX(asher.x);
    gridNext[j] = gridHead[cell]!;
    gridHead[cell] = j;
    engageable += 1;
  }
  projGridStateScratch.maxAsherRadius = maxRadius;
  projGridStateScratch.engageableCount = engageable;
  projGridStateScratch.gridIndexedLen = len;
  return false;
}

function queueProjectileKnockback(
  asher: Asher,
  rawKnockback: number,
  defenseLineY: number,
  lateralShift = 0,
): void {
  if (
    !(rawKnockback > 0) ||
    asher.hp <= 0 ||
    isAsherInvulnerable(asher) ||
    isHeatRangedChargingBraced(asher, defenseLineY)
  ) {
    return;
  }
  const kbResist = clamp(sanitizeFinite(asher.kbResist ?? 0, 0, 0, 1), 0, 1);
  const effectivePush = rawKnockback * (1 - kbResist);
  if (!(effectivePush > 0)) {
    return;
  }
  const effectiveLateral = lateralShift * (1 - kbResist);
  const asherId = asher.id;
  let existing: ProjKnockbackEntry | undefined;
  if (projKnockbackUsingMap) {
    existing = projKnockbackMapScratch.get(asherId);
  } else {
    for (let k = 0; k < projKnockbackCount; k += 1) {
      const cand = projKnockbackEntryPool[k]!;
      if (cand.asher.id === asherId) {
        existing = cand;
        break;
      }
    }
  }
  if (existing !== undefined) {
    existing.push += effectivePush;
    existing.lateralShift += effectiveLateral;
  } else {
    let entry = projKnockbackEntryPool[projKnockbackCount];
    if (entry === undefined) {
      entry = {
        asher,
        originalY: asher.y,
        push: effectivePush,
        lateralShift: effectiveLateral,
        desiredX: undefined,
      };
      projKnockbackEntryPool[projKnockbackCount] = entry;
    } else {
      entry.asher = asher;
      entry.originalY = asher.y;
      entry.push = effectivePush;
      entry.lateralShift = effectiveLateral;
      entry.desiredX = undefined;
    }
    projKnockbackCount += 1;
    if (projKnockbackUsingMap) {
      projKnockbackMapScratch.set(asherId, entry);
    } else if (projKnockbackCount > PROJ_KB_LINEAR_THRESHOLD) {
      projKnockbackUsingMap = true;
      for (let k = 0; k < projKnockbackCount; k += 1) {
        const pooled = projKnockbackEntryPool[k]!;
        projKnockbackMapScratch.set(pooled.asher.id, pooled);
      }
    }
  }
}

function hasQueuedProjKnockback(asherId: number): boolean {
  if (projKnockbackUsingMap) {
    return projKnockbackMapScratch.has(asherId);
  }
  for (let k = 0; k < projKnockbackCount; k += 1) {
    if (projKnockbackEntryPool[k]!.asher.id === asherId) {
      return true;
    }
  }
  return false;
}

function collectSweptProjectileCandidates(ashers: readonly Asher[], proj: Projectile): number {
  sweptCandidateCount = 0;
  if (projGridStateScratch.engageableCount <= 0) {
    return 0;
  }
  const candidates = sweptCandidatesScratch;
  let count = 0;
  const pad = proj.radius + projGridStateScratch.maxAsherRadius;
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
        if (
          asher.hp > 0 &&
          !isAsherInvulnerable(asher) &&
          !hasHitId(proj.hitIds, asher.id)
        ) {
          const combinedR = proj.radius + asher.radius;
          if (
            asher.x + combinedR >= segMinX &&
            asher.x - combinedR <= segMaxX &&
            asher.y + combinedR >= segMinY &&
            asher.y - combinedR <= segMaxY &&
            testSweptSegmentCircleInto(
              proj.prevX,
              proj.prevY,
              proj.x,
              proj.y,
              asher.x,
              asher.y,
              combinedR,
              sweptHitScratch,
            )
          ) {
            const startDx = asher.x - proj.prevX;
            const startDy = asher.y - proj.prevY;
            let slot = sweptCandidatePool[count];
            if (slot === undefined) {
              slot = {
                asher,
                tHit: sweptHitScratch.tHit,
                distSqFromStart: startDx * startDx + startDy * startDy,
                hitX: sweptHitScratch.hitX,
                hitY: sweptHitScratch.hitY,
              };
              sweptCandidatePool[count] = slot;
            } else {
              slot.asher = asher;
              slot.tHit = sweptHitScratch.tHit;
              slot.distSqFromStart = startDx * startDx + startDy * startDy;
              slot.hitX = sweptHitScratch.hitX;
              slot.hitY = sweptHitScratch.hitY;
            }
            candidates[count] = slot;
            count += 1;
            if (count > sweptCandidatePoolPeak) {
              sweptCandidatePoolPeak = count;
            }
          }
        }
        idx = gridNext[idx]!;
      }
    }
  }

  sweptCandidateCount = count;
  if (count > 1) {
    sortSweptCandidates(candidates, 0, count);
  }
  return count;
}

// Zero-allocation mid-sweep re-validation & deterministic re-sort when a prior hit triggers
// charge_interrupt pushback + [P0-1] clearance: compacts out targets now off the sweep segment
// and re-orders [startIndex .. end] by live (tHit, distSqFromStart, asher.id) so piercing never
// tunnels past a closer unit to hit a displaced target behind it.
function revalidateRemainingSweptCandidates(proj: Projectile, startIndex: number): number {
  const candidates = sweptCandidatesScratch;
  const end = sweptCandidateCount;
  let write = startIndex;
  for (let idx = startIndex; idx < end; idx += 1) {
    const cand = candidates[idx]!;
    const target = cand.asher;
    if (
      target.hp <= 0 ||
      isAsherInvulnerable(target) ||
      target.y + target.radius <= TOP_ENGAGE_Y ||
      !testSweptSegmentCircleInto(
        proj.prevX,
        proj.prevY,
        proj.x,
        proj.y,
        target.x,
        target.y,
        proj.radius + target.radius,
        sweptHitScratch,
      )
    ) {
      continue;
    }
    const startDx = target.x - proj.prevX;
    const startDy = target.y - proj.prevY;
    cand.tHit = sweptHitScratch.tHit;
    cand.distSqFromStart = startDx * startDx + startDy * startDy;
    cand.hitX = sweptHitScratch.hitX;
    cand.hitY = sweptHitScratch.hitY;
    candidates[write] = cand;
    write += 1;
  }
  sweptCandidateCount = write;
  if (write - startIndex > 1) {
    sortSweptCandidates(candidates, startIndex, write);
  }
  return write;
}

function stepProjectilesAndDamage(state: SimState, events: SimEvent[]): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  if (projLen === 0) {
    return;
  }

  const ashers = state.ashers;
  const asherLen = ashers.length;
  const acquiredAuras = asherLen > 0 ? collectActiveAuraEmitters(state) : false;
  try {
    return stepProjectilesAndDamageBody(state, events);
  } finally {
    ricochetVelScratch.target = null;
    for (let i = 0; i < pendingRicochetCount; i += 1) {
      pendingRicochetProjsScratch[i] = null as unknown as Projectile;
      pendingRicochetTargetsScratch[i] = null as unknown as Asher;
    }
    pendingRicochetCount = 0;
    for (let i = 0; i < spawnedRicochetCount; i += 1) {
      spawnedRicochetsScratch[i] = null as unknown as Projectile;
    }
    spawnedRicochetCount = 0;
    if (blastTargetsScratch.length > 0) {
      blastTargetsScratch.length = 0;
    }
    if (blastHitIdsScratch.length > 0) {
      blastHitIdsScratch.length = 0;
    }
    if (childExcludeIdsScratch.length > 0) {
      childExcludeIdsScratch.length = 0;
    }
    if (hoverTargetsScratch.length > 0) {
      hoverTargetsScratch.length = 0;
    }
    resetSweptCandidatesScratch();
    resetProjKnockbackScratch();
    projGridStateScratch.engageableCount = 0;
    projGridStateScratch.maxAsherRadius = 0;
    projGridStateScratch.gridIndexedLen = 0;
    projGridStateScratch.gridEventCursor = 0;
    projHitOutcomeScratch.rawDamage = 0;
    projHitOutcomeScratch.isCrit = false;
    releaseActiveAuraEmitters(acquiredAuras);
  }
}

function stepProjectilesAndDamageBody(state: SimState, events: SimEvent[]): void {
  const projectiles = state.projectiles;
  const projLen = projectiles.length;
  const ashers = state.ashers;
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
  populateProjectileTickMods(state);

  // Build deterministic spatial grid over engageable, non-transitioning ashers once per tick
  projGridStateScratch.gridEventCursor = events.length;
  buildProjectileSpatialGrid(ashers);

  const candidates = sweptCandidatesScratch;
  spawnedRicochetCount = 0;
  pendingRicochetCount = 0;
  let survivingWrite = 0;
  let anyAsherKilled = false;

  for (let i = 0; i < projLen; i += 1) {
    const proj = projectiles[i]!;

    // 1. Delayed mortar shell: flies over ashers without mid-flight collision, detonates on fuse expiry
    if (proj.delivery === 'delayed_mortar') {
      proj.prevX = proj.x;
      proj.prevY = proj.y;
      proj.lifeTicks += 1;

      const totalFuse = Math.max(1, Math.trunc(sanitizeFinite(proj.fuseTicks ?? 1, 1, 1, 3600)));
      const nextRem = Math.max(
        0,
        Math.trunc(sanitizeFinite(proj.fuseRemainingTicks ?? 1, 1, 0, 3600)) - 1,
      );
      proj.fuseRemainingTicks = nextRem;
      const progress = clamp((totalFuse - nextRem) / totalFuse, 0, 1);
      proj.mortarProgress = progress;

      const ox = proj.originX ?? state.turret.x;
      const oy = proj.originY ?? state.turret.y;
      const tx = proj.targetX ?? proj.x;
      const ty = proj.targetY ?? proj.y;
      proj.x = ox + (tx - ox) * progress;
      proj.y = oy + (ty - oy) * progress;

      if (nextRem > 0) {
        projectiles[survivingWrite] = proj;
        survivingWrite += 1;
        continue;
      }

      // Detonate mortar at (tx, ty)
      const blastR = sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000);
      const detDamage = sanitizeFinite(proj.damage, 0, 0, 1_000_000_000);
      const burnDurTicks = Math.max(
        0,
        Math.trunc(sanitizeFinite(proj.burnDurationTicks ?? 0, 0, 0, 100_000)),
      );
      const burnDps = sanitizeFinite(proj.burnDps ?? 0, 0, 0, 1_000_000);
      const projArmorShredMult = clamp(sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1), 0, 1);
      const detArmorShred = clamp(
        (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
          projArmorShredMult,
        0,
        1,
      );
      const detKnockback = sanitizeFinite(proj.knockback ?? 0, 0, 0, 10_000);

      blastTargetsScratch.length = 0;
      if (projGridStateScratch.engageableCount > 0) {
        const blastPad = blastR + projGridStateScratch.maxAsherRadius;
        const cMinX = gridCellX(tx - blastPad);
        const cMaxX = gridCellX(tx + blastPad);
        const cMinY = gridCellY(ty - blastPad);
        const cMaxY = gridCellY(ty + blastPad);
        for (let cy = cMinY; cy <= cMaxY; cy += 1) {
          const rowOffset = cy * GRID_COLS;
          for (let cx = cMinX; cx <= cMaxX; cx += 1) {
            let idx = gridHead[rowOffset + cx]!;
            while (idx !== -1) {
              const a = ashers[idx]!;
              if (a.hp > 0 && !isAsherInvulnerable(a) && a.y + a.radius > TOP_ENGAGE_Y) {
                const dx = a.x - tx;
                const dy = a.y - ty;
                const reach = blastR + a.radius;
                if (dx * dx + dy * dy <= reach * reach) {
                  blastTargetsScratch.push(a);
                }
              }
              idx = gridNext[idx]!;
            }
          }
        }
      }
      if (blastTargetsScratch.length > 1) {
        blastTargetsScratch.sort(compareAshersById);
      }

      let hitCount = 0;
      blastHitIdsScratch.length = 0;
      let epicenterTarget: Asher | null = null;
      let epicenterDistSq = Number.POSITIVE_INFINITY;

      for (let m = 0; m < blastTargetsScratch.length; m += 1) {
        const asher = blastTargetsScratch[m]!;
        if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
          continue;
        }
        const dx = asher.x - tx;
        const dy = asher.y - ty;
        const distSq = dx * dx + dy * dy;
        const reach = blastR + asher.radius;
        if (distSq > reach * reach + 1e-6) {
          continue;
        }
        const dist = Math.sqrt(distSq);
        if (
          distSq < epicenterDistSq ||
          (distSq === epicenterDistSq && epicenterTarget !== null && asher.id < epicenterTarget.id)
        ) {
          epicenterDistSq = distSq;
          epicenterTarget = asher;
        }

        resolveProjectileImpact(state, asher, detDamage, proj.isCrit, true);
        const blastAngle = distSq > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;

        applyProjectileHitDamage(
          state,
          asher,
          detArmorShred,
          asher.x,
          asher.y,
          blastAngle,
          0,
          events,
        );
        hitCount += 1;
        blastHitIdsScratch.push(asher.id);
        if (asher.hp <= 0) {
          anyAsherKilled = true;
        } else if (detKnockback > 0) {
          const lateralScatter = dist > 1e-6 ? (dx / dist) * (detKnockback * 0.45) : 0;
          queueProjectileKnockback(asher, detKnockback, state.world.defenseLineY, lateralScatter);
        }
        syncProjectileGridAdditions(ashers, events);
      }
      blastTargetsScratch.length = 0;

      if (proj.bouncesLeft > 0 && epicenterTarget !== null) {
        const nextTarget = findRicochetTarget(
          ashers,
          epicenterTarget,
          blastHitIdsScratch,
          ricochetWorldRadius,
          ricochetMaxDistSq,
        );
        if (nextTarget !== null) {
          const bounceSpeed = Math.max(
            100,
            sanitizeFinite(state.turret.spec.projectileSpeed, 640, 1, 100_000),
          );
          const { nx, ny } = computeRicochetDirection(
            epicenterTarget.x,
            epicenterTarget.y,
            nextTarget,
            proj.vx,
            proj.vy,
            bounceSpeed,
            state.world.defenseLineY,
          );
          const childId = state.nextEntityId;
          state.nextEntityId += 1;
          const childDamage =
            sanitizeFinite(proj.baseDamage, proj.damage, 0) * ricochetBouncedMult;
          const childProj: Projectile = {
            id: childId,
            weaponId: proj.weaponId,
            x: epicenterTarget.x,
            y: epicenterTarget.y,
            prevX: epicenterTarget.x,
            prevY: epicenterTarget.y,
            vx: nx * bounceSpeed,
            vy: ny * bounceSpeed,
            radius: proj.radius,
            damage: childDamage,
            baseDamage: proj.baseDamage,
            isCrit: proj.isCrit,
            ...(proj.inRedline ? { inRedline: true } : {}),
            pierceLeft: 0,
            piercedCount: 0,
            bouncesLeft: proj.bouncesLeft - 1,
            bouncedCount: proj.bouncedCount + 1,
            ricochetTargetId: nextTarget.id,
            armorShredBonus: proj.armorShredBonus ?? 0,
            ...(proj.armorShredMult !== undefined ? { armorShredMult: proj.armorShredMult } : {}),
            hitIds: [...blastHitIdsScratch],
            lifeTicks: 0,
            ...(detKnockback > 0 ? { knockback: detKnockback } : {}),
          };
          spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
          spawnedRicochetCount += 1;
          pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
          pendingRicochetTargetsScratch[pendingRicochetCount] = nextTarget;
          pendingRicochetSpeedsScratch[pendingRicochetCount] = bounceSpeed;
          pendingRicochetCount += 1;
        }
      }
      blastHitIdsScratch.length = 0;

      events.push({
        type: 'mortar_detonate',
        tick: state.tick,
        x: tx,
        y: ty,
        radius: blastR,
        damage: detDamage,
        burnDurationTicks: burnDurTicks,
        hitCount,
      });

      if (state.phase === 'combat' && burnDps > 0 && burnDurTicks > 0 && blastR > 0) {
        const zoneId = state.nextEntityId;
        state.nextEntityId += 1;
        while (state.burnZones.length >= MAX_BURN_ZONES) {
          state.burnZones.shift();
        }
        state.burnZones.push({
          id: zoneId,
          x: tx,
          y: ty,
          radius: blastR,
          dps: burnDps,
          armorShred: activeArmorShred,
          remainingTicks: burnDurTicks,
          maxTicks: burnDurTicks,
        });
      }

      continue;
    }

    // 2. Returning blade: outbound -> apex hover -> 1.34x flank-arc return back to turret
    if (proj.delivery === 'returning_blade') {
      const phase = proj.bladePhase ?? 'outbound';
      let consumed = false;

      if (phase === 'outbound') {
        if (proj.lifeTicks > 0) {
          proj.prevX = proj.x;
          proj.prevY = proj.y;
        }
        const tx = proj.targetX ?? proj.x;
        const ty = proj.targetY ?? proj.y;
        const toApexX = tx - proj.x;
        const toApexY = ty - proj.y;
        const distToApex = Math.hypot(toApexX, toApexY);
        const speed =
          Math.hypot(proj.vx, proj.vy) ||
          sanitizeFinite(state.turret.spec.projectileSpeed, 880, 1, 100_000);
        const stepDist = speed * FIXED_DT;
        let reachedApex = false;
        if (distToApex <= stepDist + 1e-6) {
          proj.x = tx;
          proj.y = ty;
          reachedApex = true;
        } else {
          proj.x += (toApexX / distToApex) * stepDist;
          proj.y += (toApexY / distToApex) * stepDist;
        }
        proj.lifeTicks += 1;

        if (proj.pierceLeft >= 0) {
          let candCount = collectSweptProjectileCandidates(ashers, proj);
          if (candCount > 0) {
            const shotAngle =
              proj.vx !== 0 || proj.vy !== 0 ? Math.atan2(proj.vy, proj.vx) : -Math.PI / 2;
            const projArmorShredMult = clamp(
              sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
              0,
              1,
            );
            const hitArmorShred = clamp(
              (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
                projArmorShredMult,
              0,
              1,
            );
            for (let k = 0; k < candCount; k += 1) {
              const candidate = candidates[k]!;
              const asher = candidate.asher;
              if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
                continue;
              }
              proj.hitIds.push(asher.id);
              resolveProjectileImpact(state, asher, proj.damage, proj.isCrit, true);
              const shieldBeforeHit = asher.shield;
              applyProjectileHitDamage(
                state,
                asher,
                hitArmorShred,
                candidate.hitX,
                candidate.hitY,
                shotAngle,
                proj.piercedCount,
                events,
              );
              if (asher.hp <= 0) {
                anyAsherKilled = true;
              } else if (proj.knockback !== undefined && proj.knockback > 0) {
                queueProjectileKnockback(asher, proj.knockback, state.world.defenseLineY);
              }
              if (syncProjectileGridAdditions(ashers, events)) {
                candCount = revalidateRemainingSweptCandidates(proj, k + 1);
              }

              if (shouldShieldBlockPierce(asher, shieldBeforeHit)) {
                proj.pierceLeft = 0;
              }

              if (proj.bouncesLeft > 0) {
                const reservedCount = collectReservedPierceIds(state, proj, candidate);
                const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
                const ricochetVel = resolveRicochetVelocity(
                  state,
                  proj,
                  candidate,
                  childExcludeIds,
                  ricochetWorldRadius,
                  ricochetMaxDistSq,
                );
                if (ricochetVel !== null) {
                  const childId = state.nextEntityId;
                  state.nextEntityId += 1;
                  const childDamage =
                    sanitizeFinite(proj.baseDamage, proj.damage, 0) * ricochetBouncedMult;
                  const childTarget = ricochetVel.target;
                  const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
                  const childProj: Projectile = {
                    id: childId,
                    weaponId: proj.weaponId,
                    x: candidate.hitX,
                    y: candidate.hitY,
                    prevX: candidate.hitX,
                    prevY: candidate.hitY,
                    vx: ricochetVel.vx,
                    vy: ricochetVel.vy,
                    radius: proj.radius,
                    damage: childDamage,
                    baseDamage: proj.baseDamage,
                    isCrit: proj.isCrit,
                    ...(proj.inRedline ? { inRedline: true } : {}),
                    pierceLeft: 0,
                    piercedCount: 0,
                    bouncesLeft: proj.bouncesLeft - 1,
                    bouncedCount: proj.bouncedCount + 1,
                    ricochetTargetId: childTarget.id,
                    armorShredBonus: proj.armorShredBonus ?? 0,
                    ...(proj.armorShredMult !== undefined
                      ? { armorShredMult: proj.armorShredMult }
                      : {}),
                    hitIds: childExcludeIds.slice(),
                    lifeTicks: 0,
                    ...(proj.knockback !== undefined && proj.knockback > 0
                      ? { knockback: proj.knockback }
                      : {}),
                  };
                  spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
                  spawnedRicochetCount += 1;
                  pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
                  pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
                  pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
                  pendingRicochetCount += 1;
                  proj.bouncesLeft = 0;
                }
              }

              if (proj.pierceLeft > 0) {
                proj.pierceLeft -= 1;
                proj.piercedCount += 1;
              } else {
                proj.pierceLeft = -1;
                break;
              }
            }
          }
        }

        if (reachedApex) {
          proj.bladePhase = 'hover';
          proj.vx = 0;
          proj.vy = 0;
        }
      } else if (phase === 'hover') {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        proj.lifeTicks += 1;

        if (proj.pierceLeft >= 0) {
          const hoverRadius = Math.max(
            proj.radius,
            sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000),
          );
          hoverTargetsScratch.length = 0;
          let hasShieldPierceBlocker = false;
          if (projGridStateScratch.engageableCount > 0) {
            const hoverPad = hoverRadius + projGridStateScratch.maxAsherRadius;
            const cMinX = gridCellX(proj.x - hoverPad);
            const cMaxX = gridCellX(proj.x + hoverPad);
            const cMinY = gridCellY(proj.y - hoverPad);
            const cMaxY = gridCellY(proj.y + hoverPad);
            for (let cy = cMinY; cy <= cMaxY; cy += 1) {
              const rowOffset = cy * GRID_COLS;
              for (let cx = cMinX; cx <= cMaxX; cx += 1) {
                let idx = gridHead[rowOffset + cx]!;
                while (idx !== -1) {
                  const a = ashers[idx]!;
                  if (
                    a.hp > 0 &&
                    !isAsherInvulnerable(a) &&
                    a.y + a.radius > TOP_ENGAGE_Y &&
                    !hasHitId(proj.hitIds, a.id)
                  ) {
                    const dx = a.x - proj.x;
                    const dy = a.y - proj.y;
                    const reach = hoverRadius + a.radius;
                    if (dx * dx + dy * dy <= reach * reach) {
                      hoverTargetsScratch.push(a);
                      if (!hasShieldPierceBlocker && shouldShieldBlockPierce(a, a.shield)) {
                        hasShieldPierceBlocker = true;
                      }
                    }
                  }
                  idx = gridNext[idx]!;
                }
              }
            }
          }
          if (hoverTargetsScratch.length > 1) {
            hoverTargetsScratch.sort(
              hasShieldPierceBlocker ? compareHoverTargetsFrontToBack : compareAshersById,
            );
          }

          const projArmorShredMult = clamp(
            sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
            0,
            1,
          );
          const hitArmorShred = clamp(
            (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
              projArmorShredMult,
            0,
            1,
          );
          for (let m = 0; m < hoverTargetsScratch.length; m += 1) {
            if (proj.pierceLeft < 0) {
              break;
            }
            const asher = hoverTargetsScratch[m]!;
            if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
              continue;
            }
            const dx = asher.x - proj.x;
            const dy = asher.y - proj.y;
            const hoverReach = hoverRadius + asher.radius;
            if (dx * dx + dy * dy > hoverReach * hoverReach + 1e-6) {
              continue;
            }
            proj.hitIds.push(asher.id);
            resolveProjectileImpact(state, asher, proj.damage, proj.isCrit, true);
            const sliceAngle = dx * dx + dy * dy > 1e-9 ? Math.atan2(dy, dx) : -Math.PI / 2;
            const shieldBeforeHit = asher.shield;
            applyProjectileHitDamage(
              state,
              asher,
              hitArmorShred,
              asher.x,
              asher.y,
              sliceAngle,
              proj.piercedCount,
              events,
            );
            proj.piercedCount += 1;
            if (asher.hp <= 0) {
              anyAsherKilled = true;
            } else if (proj.knockback !== undefined && proj.knockback > 0) {
              queueProjectileKnockback(asher, proj.knockback, state.world.defenseLineY);
            }
            syncProjectileGridAdditions(ashers, events);
            if (shouldShieldBlockPierce(asher, shieldBeforeHit)) {
              proj.pierceLeft = 0;
            }
            if (proj.pierceLeft > 0) {
              proj.pierceLeft -= 1;
            } else {
              proj.pierceLeft = -1;
              break;
            }
          }
          hoverTargetsScratch.length = 0;
        }

        const nextHover = Math.max(
          0,
          Math.trunc(sanitizeFinite(proj.hoverTicksLeft ?? 1, 1, 0, 3600)) - 1,
        );
        proj.hoverTicksLeft = nextHover;
        if (nextHover <= 0) {
          const retMult = sanitizeFinite(proj.returnDamageMult ?? 1.34, 1.34, 0.1, 10);
          proj.bladePhase = 'return';
          proj.hitIds = [];
          proj.damage *= retMult;
          proj.baseDamage *= retMult;
          proj.piercedCount = 0;
          proj.pierceLeft =
            proj.bladeMaxPierce ?? Math.max(0, Math.trunc(state.turret.spec.pierce));
          proj.returnStartX = proj.x;
          proj.returnStartY = proj.y;
          proj.returnProgress = 0;
          const retDist = Math.hypot(state.turret.x - proj.x, state.turret.y - proj.y);
          const bladeSpeed = Math.max(
            100,
            sanitizeFinite(state.turret.spec.projectileSpeed, 880, 1, 100_000),
          );
          proj.returnTotalTicks = Math.max(1, Math.round((retDist / bladeSpeed) * TICK_RATE));
        }
      } else {
        // phase === 'return'
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        proj.lifeTicks += 1;

        const totalTicks = Math.max(
          1,
          Math.trunc(sanitizeFinite(proj.returnTotalTicks ?? 1, 1, 1, 3600)),
        );
        const prevProgress = clamp(sanitizeFinite(proj.returnProgress ?? 0, 0, 0, 1), 0, 1);
        const nextProgress = clamp(prevProgress + 1 / totalTicks, 0, 1);
        proj.returnProgress = nextProgress;

        const sx = proj.returnStartX ?? proj.targetX ?? proj.x;
        const sy = proj.returnStartY ?? proj.targetY ?? proj.y;
        const ex = state.turret.x;
        const ey = state.turret.y;
        const chordX = ex - sx;
        const chordY = ey - sy;
        const chordLen = Math.hypot(chordX, chordY);
        const perpX = chordLen > 1e-6 ? -chordY / chordLen : 1;
        const perpY = chordLen > 1e-6 ? chordX / chordLen : 0;
        const flankSign = proj.returnFlankSign === -1 ? -1 : 1;
        const blastR = sanitizeFinite(proj.blastRadius ?? 0, 0, 0, 10_000);
        const peakArc = flankSign * Math.min(blastR * 0.85, BLADE_MAX_FLANK_ARC);
        const arcScale = 4 * nextProgress * (1 - nextProgress);
        const nextX = clamp(
          sx + chordX * nextProgress + perpX * peakArc * arcScale,
          state.world.roadLeft + proj.radius,
          state.world.roadRight - proj.radius,
        );
        const nextY = sy + chordY * nextProgress + perpY * peakArc * arcScale;
        proj.vx = (nextX - proj.prevX) / FIXED_DT;
        proj.vy = (nextY - proj.prevY) / FIXED_DT;
        proj.x = nextX;
        proj.y = nextY;

        if (proj.pierceLeft >= 0) {
          let candCount = collectSweptProjectileCandidates(ashers, proj);
          if (candCount > 0) {
            const shotAngle =
              proj.vx !== 0 || proj.vy !== 0 ? Math.atan2(proj.vy, proj.vx) : Math.PI / 2;
            const projArmorShredMult = clamp(
              sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
              0,
              1,
            );
            const hitArmorShred = clamp(
              (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1)) *
                projArmorShredMult,
              0,
              1,
            );
            for (let k = 0; k < candCount; k += 1) {
              const candidate = candidates[k]!;
              const asher = candidate.asher;
              if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
                continue;
              }
              proj.hitIds.push(asher.id);
              resolveProjectileImpact(state, asher, proj.damage, proj.isCrit, true);
              applyProjectileHitDamage(
                state,
                asher,
                hitArmorShred,
                candidate.hitX,
                candidate.hitY,
                shotAngle,
                proj.piercedCount,
                events,
              );
              if (asher.hp <= 0) {
                anyAsherKilled = true;
              } else if (proj.knockback !== undefined && proj.knockback > 0) {
                queueProjectileKnockback(asher, proj.knockback, state.world.defenseLineY);
              }
              if (syncProjectileGridAdditions(ashers, events)) {
                candCount = revalidateRemainingSweptCandidates(proj, k + 1);
              }

              if (proj.bouncesLeft > 0) {
                const reservedCount = collectReservedPierceIds(state, proj, candidate);
                const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
                const ricochetVel = resolveRicochetVelocity(
                  state,
                  proj,
                  candidate,
                  childExcludeIds,
                  ricochetWorldRadius,
                  ricochetMaxDistSq,
                );
                if (ricochetVel !== null) {
                  const childId = state.nextEntityId;
                  state.nextEntityId += 1;
                  const childDamage =
                    sanitizeFinite(proj.baseDamage, proj.damage, 0) * ricochetBouncedMult;
                  const childTarget = ricochetVel.target;
                  const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
                  const childProj: Projectile = {
                    id: childId,
                    weaponId: proj.weaponId,
                    x: candidate.hitX,
                    y: candidate.hitY,
                    prevX: candidate.hitX,
                    prevY: candidate.hitY,
                    vx: ricochetVel.vx,
                    vy: ricochetVel.vy,
                    radius: proj.radius,
                    damage: childDamage,
                    baseDamage: proj.baseDamage,
                    isCrit: proj.isCrit,
                    ...(proj.inRedline ? { inRedline: true } : {}),
                    pierceLeft: 0,
                    piercedCount: 0,
                    bouncesLeft: proj.bouncesLeft - 1,
                    bouncedCount: proj.bouncedCount + 1,
                    ricochetTargetId: childTarget.id,
                    armorShredBonus: proj.armorShredBonus ?? 0,
                    ...(proj.armorShredMult !== undefined
                      ? { armorShredMult: proj.armorShredMult }
                      : {}),
                    hitIds: childExcludeIds.slice(),
                    lifeTicks: 0,
                  };
                  spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
                  spawnedRicochetCount += 1;
                  pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
                  pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
                  pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
                  pendingRicochetCount += 1;
                  proj.bouncesLeft = 0;
                }
              }

              if (proj.pierceLeft > 0) {
                proj.pierceLeft -= 1;
                proj.piercedCount += 1;
              } else {
                proj.pierceLeft = -1;
                break;
              }
            }
          }
        }

        if (nextProgress >= 1 - 1e-9) {
          consumed = true;
        }
      }

      if (!consumed) {
        projectiles[survivingWrite] = proj;
        survivingWrite += 1;
      }
      continue;
    }

    // 3. Standard ballistic projectile (pierce_slug, rapid_stream, breach_scatter, escalating_lance, or legacy undefined)
    const stepX = proj.vx * FIXED_DT;
    const stepY = proj.vy * FIXED_DT;
    const maxRange =
      proj.bouncedCount === 0 && proj.maxRange !== undefined && proj.maxRange > 0
        ? sanitizeFinite(proj.maxRange, 0, 0, 100_000)
        : 0;
    let expiredByRange = false;
    let skipSweep = false;

    if (maxRange > 0) {
      const ox = proj.originX ?? state.turret.x;
      const oy = proj.originY ?? state.turret.y;
      if (proj.lifeTicks === 0) {
        const nextX = proj.x + stepX;
        const nextY = proj.y + stepY;
        const nextDist = Math.hypot(nextX - ox, nextY - oy);
        if (nextDist >= maxRange) {
          const segDx = nextX - proj.prevX;
          const segDy = nextY - proj.prevY;
          const segLen = Math.hypot(segDx, segDy);
          const frac = segLen > 1e-9 ? clamp(maxRange / segLen, 0, 1) : 0;
          proj.x = proj.prevX + segDx * frac;
          proj.y = proj.prevY + segDy * frac;
          proj.traveledDist = maxRange;
          expiredByRange = true;
        } else {
          proj.x = nextX;
          proj.y = nextY;
          proj.traveledDist = nextDist;
        }
      } else {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
        const prevDist = sanitizeFinite(
          proj.traveledDist ?? Math.hypot(proj.prevX - ox, proj.prevY - oy),
          0,
          0,
          100_000,
        );
        const stepDist = Math.hypot(stepX, stepY);
        const nextDist = prevDist + stepDist;
        if (prevDist >= maxRange) {
          expiredByRange = true;
          skipSweep = true;
        } else if (nextDist >= maxRange) {
          const frac = stepDist > 1e-9 ? clamp((maxRange - prevDist) / stepDist, 0, 1) : 0;
          proj.x = proj.prevX + stepX * frac;
          proj.y = proj.prevY + stepY * frac;
          proj.traveledDist = maxRange;
          expiredByRange = true;
        } else {
          proj.x = proj.prevX + stepX;
          proj.y = proj.prevY + stepY;
          proj.traveledDist = nextDist;
        }
      }
      proj.lifeTicks += 1;
    } else {
      if (proj.lifeTicks > 0) {
        proj.prevX = proj.x;
        proj.prevY = proj.y;
      }
      proj.x += stepX;
      proj.y += stepY;
      proj.lifeTicks += 1;
    }

    if (skipSweep) {
      continue;
    }

    let candCount = collectSweptProjectileCandidates(ashers, proj);

    let consumed = false;
    if (candCount > 0) {
      const shotAngle = Math.atan2(proj.vy, proj.vx);

      for (let k = 0; k < candCount; k += 1) {
        const candidate = candidates[k]!;
        const asher = candidate.asher;
        if (asher.hp <= 0 || isAsherInvulnerable(asher)) {
          continue;
        }

        proj.hitIds.push(asher.id);

        let hitRawDamage = proj.damage;
        let distMult = 1;
        if (
          proj.bouncedCount === 0 &&
          proj.farRangeDamageMult !== undefined &&
          proj.farRangeDamageMult < 1 &&
          proj.maxRange !== undefined &&
          proj.optimalRangeMax !== undefined &&
          proj.optimalRangeMax < proj.maxRange
        ) {
          const ox = proj.originX ?? state.turret.x;
          const oy = proj.originY ?? state.turret.y;
          const dist = Math.hypot(asher.x - ox, asher.y - oy);
          if (dist > proj.optimalRangeMax) {
            const span = proj.maxRange - proj.optimalRangeMax;
            const t = span > 0 ? clamp((dist - proj.optimalRangeMax) / span, 0, 1) : 1;
            distMult = 1 - t * (1 - proj.farRangeDamageMult);
            hitRawDamage *= distMult;
          }
        }

        const piercedSoFar = proj.piercedCount;
        if (
          piercedSoFar > 0 &&
          proj.pierceDamageRamp !== undefined &&
          proj.pierceDamageRamp > 0
        ) {
          hitRawDamage *= 1 + piercedSoFar * proj.pierceDamageRamp;
        }

        resolveProjectileImpact(state, asher, hitRawDamage, proj.isCrit, proj.bouncedCount === 0);

        const rampShred =
          piercedSoFar > 0 &&
          proj.pierceArmorShredRamp !== undefined &&
          proj.pierceArmorShredRamp > 0
            ? piercedSoFar * proj.pierceArmorShredRamp
            : 0;
        const projArmorShredMult = clamp(
          sanitizeFinite(proj.armorShredMult ?? 1, 1, 0, 1),
          0,
          1,
        );
        const hitArmorShred = clamp(
          (activeArmorShred + sanitizeFinite(proj.armorShredBonus ?? 0, 0, 0, 1) + rampShred) *
            projArmorShredMult,
          0,
          1,
        );

        const shieldBeforeHit = asher.shield;
        applyProjectileHitDamage(
          state,
          asher,
          hitArmorShred,
          candidate.hitX,
          candidate.hitY,
          shotAngle,
          piercedSoFar,
          events,
        );
        if (asher.hp <= 0) {
          anyAsherKilled = true;
        } else if (proj.knockback !== undefined && proj.knockback > 0) {
          queueProjectileKnockback(asher, proj.knockback, state.world.defenseLineY);
        }
        if (syncProjectileGridAdditions(ashers, events)) {
          candCount = revalidateRemainingSweptCandidates(proj, k + 1);
        }

        if (shouldShieldBlockPierce(asher, shieldBeforeHit)) {
          proj.pierceLeft = 0;
        }

        if (proj.pierceLeft > 0) {
          if (proj.bouncesLeft > 0) {
            const reservedCount = collectReservedPierceIds(state, proj, candidate);
            const childExcludeIds = buildChildExcludeIds(proj.hitIds, reservedCount);
            const ricochetVel = resolveRicochetVelocity(
              state,
              proj,
              candidate,
              childExcludeIds,
              ricochetWorldRadius,
              ricochetMaxDistSq,
            );
            if (ricochetVel !== null) {
              const childId = state.nextEntityId;
              state.nextEntityId += 1;
              const childBase = sanitizeFinite(proj.baseDamage, proj.damage, 0) * distMult;
              const childDamage = childBase * ricochetBouncedMult;
              const childTarget = ricochetVel.target;
              const childSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
              const childProj: Projectile = {
                id: childId,
                weaponId: proj.weaponId,
                ...(proj.delivery !== undefined ? { delivery: proj.delivery } : {}),
                x: candidate.hitX,
                y: candidate.hitY,
                prevX: candidate.hitX,
                prevY: candidate.hitY,
                vx: ricochetVel.vx,
                vy: ricochetVel.vy,
                radius: proj.radius,
                damage: childDamage,
                baseDamage: childBase,
                isCrit: proj.isCrit,
                ...(proj.inRedline ? { inRedline: true } : {}),
                pierceLeft: 0,
                piercedCount: 0,
                bouncesLeft: proj.bouncesLeft - 1,
                bouncedCount: proj.bouncedCount + 1,
                ricochetTargetId: childTarget.id,
                armorShredBonus: proj.armorShredBonus ?? 0,
                ...(proj.armorShredMult !== undefined
                  ? { armorShredMult: proj.armorShredMult }
                  : {}),
                hitIds: childExcludeIds.slice(),
                lifeTicks: 0,
                ...(proj.knockback !== undefined && proj.knockback > 0
                  ? { knockback: proj.knockback }
                  : {}),
              };
              spawnedRicochetsScratch[spawnedRicochetCount] = childProj;
              spawnedRicochetCount += 1;
              pendingRicochetProjsScratch[pendingRicochetCount] = childProj;
              pendingRicochetTargetsScratch[pendingRicochetCount] = childTarget;
              pendingRicochetSpeedsScratch[pendingRicochetCount] = childSpeed;
              pendingRicochetCount += 1;
              proj.bouncesLeft = 0;
            }
          }
          proj.pierceLeft -= 1;
          proj.piercedCount += 1;
        } else if (proj.bouncesLeft > 0) {
          const ricochetVel = resolveRicochetVelocity(
            state,
            proj,
            candidate,
            proj.hitIds,
            ricochetWorldRadius,
            ricochetMaxDistSq,
          );

          if (ricochetVel !== null) {
            const bounceTarget = ricochetVel.target;
            const bounceSpeed = Math.hypot(ricochetVel.vx, ricochetVel.vy);
            proj.prevX = candidate.hitX;
            proj.prevY = candidate.hitY;
            proj.x = candidate.hitX;
            proj.y = candidate.hitY;
            proj.vx = ricochetVel.vx;
            proj.vy = ricochetVel.vy;
            proj.bouncesLeft -= 1;
            proj.bouncedCount += 1;
            proj.piercedCount = 0;
            proj.ricochetTargetId = bounceTarget.id;
            proj.baseDamage = sanitizeFinite(proj.baseDamage, proj.damage, 0) * distMult;
            proj.damage = proj.baseDamage * ricochetBouncedMult;
            proj.maxRange = undefined;
            proj.optimalRangeMax = undefined;
            proj.farRangeDamageMult = undefined;
            pendingRicochetProjsScratch[pendingRicochetCount] = proj;
            pendingRicochetTargetsScratch[pendingRicochetCount] = bounceTarget;
            pendingRicochetSpeedsScratch[pendingRicochetCount] = bounceSpeed;
            pendingRicochetCount += 1;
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

    if (expiredByRange && !consumed && proj.bouncedCount === 0) {
      consumed = true;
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

  projectiles.length = survivingWrite;
  for (let s = 0; s < spawnedRicochetCount; s += 1) {
    const child = spawnedRicochetsScratch[s]!;
    if (
      child.x >= minX &&
      child.x <= maxX &&
      child.y >= minY &&
      child.y <= maxY
    ) {
      projectiles.push(child);
    }
  }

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

  if (projKnockbackCount > 0) {
    for (let k = 0; k < projKnockbackCount; k += 1) {
      const entry = projKnockbackEntryPool[k]!;
      entry.originalY = entry.asher.y;
      entry.desiredX =
        entry.lateralShift !== 0 ? entry.asher.x + entry.lateralShift : undefined;
    }
    applySafeKnockbackBatch(state, projKnockbackEntryPool, false, projKnockbackCount);

    if (pendingRicochetCount > 0) {
      const defenseLineY = state.world.defenseLineY;
      for (let r = 0; r < pendingRicochetCount; r += 1) {
        const rProj = pendingRicochetProjsScratch[r]!;
        const rTarget = pendingRicochetTargetsScratch[r]!;
        const rSpeed = pendingRicochetSpeedsScratch[r]!;
        if (
          rTarget.hp > 0 &&
          !isAsherInvulnerable(rTarget) &&
          rSpeed > 1e-6 &&
          rProj.x >= minX &&
          rProj.x <= maxX &&
          rProj.y >= minY &&
          rProj.y <= maxY &&
          hasQueuedProjKnockback(rTarget.id)
        ) {
          const dir = computeRicochetDirection(
            rProj.x,
            rProj.y,
            rTarget,
            rProj.vx,
            rProj.vy,
            rSpeed,
            defenseLineY,
          );
          rProj.vx = dir.nx * rSpeed;
          rProj.vy = dir.ny * rSpeed;
        }
      }
    }
  }
}

function canStationaryLateralSeparate(asher: Asher): boolean {
  return !asher.isBoss && asher.speed > 0 && (asher.stopRange ?? 0) > 0;
}

function separateStationaryRangedAshers(
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  midX: number,
): void {
  const stationaryLen = stationary.length;
  if (stationaryLen < 2) {
    return;
  }

  let hasSeparable = false;
  for (let i = 0; i < stationaryLen; i += 1) {
    if (canStationaryLateralSeparate(stationary[i]!)) {
      hasSeparable = true;
      break;
    }
  }
  if (!hasSeparable) {
    return;
  }

  for (let pass = 0; pass < 3; pass += 1) {
    let hadOverlap = false;
    for (let i = 0; i < stationaryLen; i += 1) {
      const a = stationary[i]!;
      const canA = canStationaryLateralSeparate(a);
      const preXA = stationaryPreXs[i]!;
      for (let j = i + 1; j < stationaryLen; j += 1) {
        const b = stationary[j]!;
        const canB = canStationaryLateralSeparate(b);
        if (!canA && !canB) {
          continue;
        }
        const sumR = a.radius + b.radius;
        if (sumR <= 0) {
          continue;
        }
        const dy = a.y - b.y;
        if (Math.abs(dy) >= sumR) {
          continue;
        }
        const dx = a.x - b.x;
        const distSq = dx * dx + dy * dy;
        if (distSq >= sumR * sumR - 1e-6) {
          continue;
        }
        hadOverlap = true;

        const targetAbsDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
        const weightA = canA && !canB ? 1 : !canA && canB ? 0 : b.radius / sumR;
        const weightB = canA && !canB ? 0 : !canA && canB ? 1 : a.radius / sumR;

        let dirX: number;
        let neededDx: number;
        if (weightA === 1 && weightB === 0) {
          const canPassLeft = b.x - targetAbsDx >= roadLeft + a.radius - 1e-3;
          const canPassRight = b.x + targetAbsDx <= roadRight - a.radius + 1e-3;
          if (!canPassLeft && canPassRight) {
            dirX = 1;
            neededDx = Math.max(0, targetAbsDx - dx);
          } else if (canPassLeft && !canPassRight) {
            dirX = -1;
            neededDx = Math.max(0, targetAbsDx + dx);
          } else {
            dirX =
              Math.abs(dx) > 1e-3
                ? dx > 0
                  ? 1
                  : -1
                : b.x < midX - 1e-3
                  ? 1
                  : b.x > midX + 1e-3
                    ? -1
                    : (a.id + b.id) % 2 === 0
                      ? 1
                      : -1;
            neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
          }
        } else if (weightA === 0 && weightB === 1) {
          const dxBA = -dx;
          const canPassLeft = a.x - targetAbsDx >= roadLeft + b.radius - 1e-3;
          const canPassRight = a.x + targetAbsDx <= roadRight - b.radius + 1e-3;
          let bDirX: number;
          if (!canPassLeft && canPassRight) {
            bDirX = 1;
            neededDx = Math.max(0, targetAbsDx - dxBA);
          } else if (canPassLeft && !canPassRight) {
            bDirX = -1;
            neededDx = Math.max(0, targetAbsDx + dxBA);
          } else {
            bDirX =
              Math.abs(dxBA) > 1e-3
                ? dxBA > 0
                  ? 1
                  : -1
                : a.x < midX - 1e-3
                  ? 1
                  : a.x > midX + 1e-3
                    ? -1
                    : (a.id + b.id) % 2 === 0
                      ? 1
                      : -1;
            neededDx = Math.max(0, targetAbsDx - Math.abs(dxBA));
          }
          dirX = -bDirX;
        } else {
          if (Math.abs(dx) > 1e-3) {
            dirX = dx > 0 ? 1 : -1;
          } else {
            const avgX = (a.x + b.x) * 0.5;
            dirX =
              avgX < midX - 1e-3
                ? 1
                : avgX > midX + 1e-3
                  ? -1
                  : (a.id + b.id) % 2 === 0
                    ? 1
                    : -1;
          }
          neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
        }

        const pushX = Math.min(MAX_SEPARATION_X_STEP * 1.5, neededDx);
        if (pushX > 0) {
          const preXB = stationaryPreXs[j]!;
          const nextAX = a.x + dirX * pushX * weightA;
          const nextBX = b.x - dirX * pushX * weightB;
          const clampedAX =
            weightA > 0 ? clampMoverX(nextAX, a.radius, preXA, roadLeft, roadRight) : a.x;
          const clampedBX =
            weightB > 0 ? clampMoverX(nextBX, b.radius, preXB, roadLeft, roadRight) : b.x;
          const blockedA = weightA > 0 ? nextAX - clampedAX : 0;
          const blockedB = weightB > 0 ? nextBX - clampedBX : 0;
          if (weightA > 0) {
            a.x = clampMoverX(clampedAX - blockedB, a.radius, preXA, roadLeft, roadRight);
          }
          if (weightB > 0) {
            b.x = clampMoverX(clampedBX - blockedA, b.radius, preXB, roadLeft, roadRight);
          }
        }
      }
    }
    if (!hadOverlap) {
      break;
    }
  }
}

function computeMaxForwardY(
  asher: Asher,
  preY: number,
  origY: number,
  defenseLineY: number,
): number {
  if (asher.isBoss) {
    return origY;
  }
  const baseStep = Math.max(asher.vy, asher.speed) * FIXED_DT;
  const stopCapY = (asher.stopRange ?? 0) > 0 ? defenseLineY - asher.stopRange! : defenseLineY - 0.5;
  const hardCeilY = Math.min(defenseLineY - 0.5, stopCapY);
  const fwdCap = Math.min(hardCeilY, preY + baseStep * MAX_SEPARATION_FWD_MULT);
  return Math.max(origY, fwdCap);
}

function partStationarySpittersForMovingBosses(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  stationaryPreXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  midX: number,
): boolean {
  let shiftedAny = false;
  for (let mIdx = 0; mIdx < moving.length; mIdx += 1) {
    const boss = moving[mIdx]!;
    if (!boss.isBoss || isBossEntering(boss)) {
      continue;
    }
    for (let sIdx = 0; sIdx < stationary.length; sIdx += 1) {
      const s = stationary[sIdx]!;
      if (s.isBoss || !((s.stopRange ?? 0) > 0) || !(s.speed > 0)) {
        continue;
      }
      const sumR = boss.radius + s.radius;
      if (sumR <= 0) {
        continue;
      }
      const minDist = sumR * ASHER_SEPARATION_RATIO;
      const dx = s.x - boss.x;
      const dy = s.y - boss.y;
      const directOverlap = dx * dx + dy * dy < minDist * minDist;
      const inApproachBand =
        boss.y >= s.y - minDist - 24 && boss.y <= s.y + minDist && Math.abs(dx) < minDist;
      if (!directOverlap && !inApproachBand) {
        continue;
      }
      const minRoadX = roadLeft + s.radius;
      const maxRoadX = roadRight - s.radius;
      const targetAbsDx = directOverlap
        ? Math.sqrt(Math.max(0, minDist * minDist - dy * dy))
        : minDist;
      const canPassLeft = boss.x - targetAbsDx >= minRoadX - 1e-3;
      const canPassRight = boss.x + targetAbsDx <= maxRoadX + 1e-3;
      let dirX: number;
      let neededDx: number;
      if (!canPassLeft && canPassRight) {
        dirX = 1;
        neededDx = Math.max(0, targetAbsDx - dx);
      } else if (canPassLeft && !canPassRight) {
        dirX = -1;
        neededDx = Math.max(0, targetAbsDx + dx);
      } else {
        dirX =
          Math.abs(dx) > 1e-3
            ? dx > 0
              ? 1
              : -1
            : boss.x < midX - 1e-3
              ? 1
              : boss.x > midX + 1e-3
                ? -1
                : (boss.id + s.id) % 2 === 0
                  ? 1
                  : -1;
        neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
      }
      const pushX = Math.min(MAX_TICK_LATERAL_STEP, neededDx);
      if (pushX > 1e-6) {
        s.x = clampMoverX(
          s.x + dirX * pushX,
          s.radius,
          stationaryPreXs[sIdx]!,
          roadLeft,
          roadRight,
        );
        shiftedAny = true;
      }
    }
  }
  return shiftedAny;
}

function selectBestClusterGapInto(
  aX: number,
  gapOffset: number,
  gapCount: number,
  out: { x: number; clearance: number },
): void {
  let bestGapX = clusterGapXScratch[gapOffset]!;
  let bestClearance = clusterGapClearanceScratch[gapOffset]!;
  let bestGapDist = Math.abs(bestGapX - aX);
  for (let g = 1; g < gapCount; g += 1) {
    const candX = clusterGapXScratch[gapOffset + g]!;
    const candClearance = clusterGapClearanceScratch[gapOffset + g]!;
    const candDist = Math.abs(candX - aX);
    const candPassable = candClearance >= -2;
    const bestPassable = bestClearance >= -2;
    if (!candPassable && bestPassable) {
      continue;
    }
    const similarClearance =
      !candPassable && !bestPassable && Math.abs(candClearance - bestClearance) <= 4;
    const prefer =
      (candPassable && !bestPassable) ||
      ((candPassable && bestPassable) || similarClearance
        ? candDist < bestGapDist - 1e-6 ||
          (Math.abs(candDist - bestGapDist) <= 1e-6 &&
            (candClearance > bestClearance + 1e-6 ||
              (Math.abs(candClearance - bestClearance) <= 1e-6 && candX < bestGapX)))
        : candClearance > bestClearance + 1e-6);
    if (prefer) {
      bestClearance = candClearance;
      bestGapX = candX;
      bestGapDist = candDist;
    }
  }
  out.x = bestGapX;
  out.clearance = bestClearance;
}

function precomputeStationaryClusters(
  movingLen: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  statMinY: number,
  statMaxY: number,
  statMaxR: number,
): void {
  let uniqueRadiiCount = 0;
  for (let i = 0; i < movingLen; i += 1) {
    const a = movingScratch[i]!;
    if (a.isBoss) {
      moverRadiusGroupScratch[i] = -1;
      continue;
    }
    const maxReach = (a.radius + statMaxR) * ASHER_SEPARATION_RATIO + 36;
    if (a.y + maxReach < statMinY || a.y - maxReach > statMaxY) {
      moverRadiusGroupScratch[i] = -1;
      continue;
    }
    const r = a.radius;
    let groupIdx = -1;
    for (let g = 0; g < uniqueRadiiCount; g += 1) {
      if (uniqueRadiiScratch[g] === r) {
        groupIdx = g;
        break;
      }
    }
    if (groupIdx < 0) {
      groupIdx = uniqueRadiiCount;
      uniqueRadiiCount += 1;
      ensureUniqueRadiiCapacity(uniqueRadiiCount);
      uniqueRadiiScratch[groupIdx] = r;
    }
    moverRadiusGroupScratch[i] = groupIdx;
  }

  if (uniqueRadiiCount === 0) {
    return;
  }

  // Sort stationary indices once by ascending x (tie-break ascending id)
  for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
    statSortedByXScratch[sIdx] = sIdx;
  }
  for (let i = 1; i < stationaryLen; i += 1) {
    const keyIdx = statSortedByXScratch[i]!;
    const keyU = stationaryScratch[keyIdx]!;
    let k = i - 1;
    while (k >= 0) {
      const prevIdx = statSortedByXScratch[k]!;
      const prevU = stationaryScratch[prevIdx]!;
      if (prevU.x > keyU.x || (prevU.x === keyU.x && prevU.id > keyU.id)) {
        statSortedByXScratch[k + 1] = prevIdx;
        k -= 1;
      } else {
        break;
      }
    }
    statSortedByXScratch[k + 1] = keyIdx;
  }

  let clusterCount = 0;
  let memberCursor = 0;
  let gapCursor = 0;

  for (let g = 0; g < uniqueRadiiCount; g += 1) {
    const r = uniqueRadiiScratch[g]!;
    const minRoadX = roadLeft + r;
    const maxRoadX = roadRight - r;
    groupClusterStartScratch[g] = clusterCount;

    for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
      statVisitedScratch[sIdx] = 0;
    }

    for (let orderIdx = 0; orderIdx < stationaryLen; orderIdx += 1) {
      const seedIdx = statSortedByXScratch[orderIdx]!;
      if (statVisitedScratch[seedIdx] !== 0) {
        continue;
      }
      const seed = stationaryScratch[seedIdx]!;
      if (r + seed.radius <= 0) {
        statVisitedScratch[seedIdx] = 1;
        continue;
      }

      statVisitedScratch[seedIdx] = 1;
      statClusterScratch[0] = seedIdx;
      let cLen = 1;
      let head = 0;
      let cMinY = seed.y;
      let cMaxY = seed.y;
      while (head < cLen) {
        const u = stationaryScratch[statClusterScratch[head]!]!;
        head += 1;
        const uMinDist = (r + u.radius) * ASHER_SEPARATION_RATIO;
        for (let vIdx = 0; vIdx < stationaryLen; vIdx += 1) {
          if (statVisitedScratch[vIdx] !== 0) {
            continue;
          }
          const v = stationaryScratch[vIdx]!;
          const vSumR = r + v.radius;
          if (vSumR <= 0) {
            statVisitedScratch[vIdx] = 1;
            continue;
          }
          const vMinDist = vSumR * ASHER_SEPARATION_RATIO;
          const ldy = u.y - v.y;
          const maxPairDy = Math.min(STATIONARY_CLUSTER_MAX_BAND_Y, Math.max(uMinDist, vMinDist));
          if (Math.abs(ldy) > maxPairDy) {
            continue;
          }
          const nextMinY = v.y < cMinY ? v.y : cMinY;
          const nextMaxY = v.y > cMaxY ? v.y : cMaxY;
          if (nextMaxY - nextMinY > STATIONARY_CLUSTER_MAX_BAND_Y) {
            continue;
          }
          const linkDist = uMinDist + vMinDist + 0.5;
          const ldx = u.x - v.x;
          if (ldx * ldx + ldy * ldy < linkDist * linkDist) {
            statVisitedScratch[vIdx] = 1;
            statClusterScratch[cLen] = vIdx;
            cLen += 1;
            cMinY = nextMinY;
            cMaxY = nextMaxY;
          }
        }
      }

      // Sort cluster members once by ascending x (tie-break ascending id)
      for (let ci = 1; ci < cLen; ci += 1) {
        const keyIdx = statClusterScratch[ci]!;
        const keyU = stationaryScratch[keyIdx]!;
        let k = ci - 1;
        while (k >= 0) {
          const prevIdx = statClusterScratch[k]!;
          const prevU = stationaryScratch[prevIdx]!;
          if (prevU.x > keyU.x || (prevU.x === keyU.x && prevU.id > keyU.id)) {
            statClusterScratch[k + 1] = prevIdx;
            k -= 1;
          } else {
            break;
          }
        }
        statClusterScratch[k + 1] = keyIdx;
      }

      let clusterLeft = Number.POSITIVE_INFINITY;
      let clusterRight = Number.NEGATIVE_INFINITY;
      let clusterTopY = Number.POSITIVE_INFINITY;
      let clusterMaxY = Number.NEGATIVE_INFINITY;
      let minClusterId = 0x7fffffff;

      ensureClusterMembersCapacity(memberCursor + cLen);
      for (let ci = 0; ci < cLen; ci += 1) {
        const sIdx = statClusterScratch[ci]!;
        clusterMembersScratch[memberCursor + ci] = sIdx;
        const u = stationaryScratch[sIdx]!;
        const uMinDist = (r + u.radius) * ASHER_SEPARATION_RATIO;
        const uLeft = u.x - uMinDist;
        const uRight = u.x + uMinDist;
        const uTop = u.y - uMinDist;
        if (uLeft < clusterLeft) clusterLeft = uLeft;
        if (uRight > clusterRight) clusterRight = uRight;
        if (uTop < clusterTopY) clusterTopY = uTop;
        if (u.y > clusterMaxY) clusterMaxY = u.y;
        if (u.id < minClusterId) minClusterId = u.id;
      }

      const canPassLeft = clusterLeft >= minRoadX - 1e-3;
      const canPassRight = clusterRight <= maxRoadX + 1e-3;

      ensureClusterCapacity(clusterCount + 1);
      clusterMemberOffsetScratch[clusterCount] = memberCursor;
      clusterMemberLenScratch[clusterCount] = cLen;
      clusterLeftScratch[clusterCount] = clusterLeft;
      clusterRightScratch[clusterCount] = clusterRight;
      clusterTopYScratch[clusterCount] = clusterTopY;
      clusterMaxYScratch[clusterCount] = clusterMaxY;
      clusterMinIdScratch[clusterCount] = minClusterId;
      clusterFlagsScratch[clusterCount] = (canPassLeft ? 1 : 0) | (canPassRight ? 2 : 0);

      if (cLen >= 2 && !canPassLeft && !canPassRight) {
        const gapCount = cLen + 1;
        ensureClusterGapsCapacity(gapCursor + gapCount);
        clusterGapOffsetScratch[clusterCount] = gapCursor;
        clusterGapCountScratch[clusterCount] = gapCount;

        const firstU = stationaryScratch[clusterMembersScratch[memberCursor]!]!;
        const firstMinDist = (r + firstU.radius) * ASHER_SEPARATION_RATIO;
        clusterGapXScratch[gapCursor] = minRoadX;
        clusterGapClearanceScratch[gapCursor] = firstU.x - firstMinDist - minRoadX;

        for (let ci = 0; ci < cLen - 1; ci += 1) {
          const leftU = stationaryScratch[clusterMembersScratch[memberCursor + ci]!]!;
          const rightU = stationaryScratch[clusterMembersScratch[memberCursor + ci + 1]!]!;
          const leftEdge = leftU.x + (r + leftU.radius) * ASHER_SEPARATION_RATIO;
          const rightEdge = rightU.x - (r + rightU.radius) * ASHER_SEPARATION_RATIO;
          clusterGapXScratch[gapCursor + 1 + ci] = clamp(
            (leftEdge + rightEdge) * 0.5,
            minRoadX,
            maxRoadX,
          );
          clusterGapClearanceScratch[gapCursor + 1 + ci] = (rightEdge - leftEdge) * 0.5;
        }

        const lastU = stationaryScratch[clusterMembersScratch[memberCursor + cLen - 1]!]!;
        const lastMinDist = (r + lastU.radius) * ASHER_SEPARATION_RATIO;
        clusterGapXScratch[gapCursor + cLen] = maxRoadX;
        clusterGapClearanceScratch[gapCursor + cLen] = maxRoadX - (lastU.x + lastMinDist);

        gapCursor += gapCount;
      } else {
        clusterGapOffsetScratch[clusterCount] = 0;
        clusterGapCountScratch[clusterCount] = 0;
      }

      memberCursor += cLen;
      clusterCount += 1;
    }

    groupClusterEndScratch[g] = clusterCount;
  }
}

function isEscapeSideClear(
  moverIdx: number,
  otherIdx: number,
  mover: Asher,
  escapeDir: number,
  stationaryLen: number,
  maxRadius: number,
  marginX: number,
  marginY: number,
): boolean {
  for (let si = 0; si < stationaryLen; si += 1) {
    const u = stationaryScratch[si]!;
    const uMinDist = (mover.radius + u.radius) * ASHER_SEPARATION_RATIO;
    if (
      Math.abs(mover.y - u.y) < uMinDist * 0.67 &&
      (u.x - mover.x) * escapeDir > -2 &&
      Math.abs(u.x - mover.x) < uMinDist + 4
    ) {
      return false;
    }
  }
  const searchX = (mover.radius + maxRadius) * ASHER_SEPARATION_RATIO + 4 + marginX;
  const searchY = (mover.radius + maxRadius) * ASHER_SEPARATION_RATIO * 0.62 + marginY;
  const cMinX = gridCellX(escapeDir > 0 ? mover.x - marginX : mover.x - searchX);
  const cMaxX = gridCellX(escapeDir > 0 ? mover.x + searchX : mover.x + marginX);
  const cMinY = gridCellY(mover.y - searchY);
  const cMaxY = gridCellY(mover.y + searchY);
  for (let cy = cMinY; cy <= cMaxY; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX; cx += 1) {
      let mi = gridHead[rowOffset + cx]!;
      while (mi !== -1) {
        if (mi !== moverIdx && mi !== otherIdx) {
          const other = movingScratch[mi]!;
          const mMinDist = (mover.radius + other.radius) * ASHER_SEPARATION_RATIO;
          if (
            Math.abs(other.y - mover.y) < mMinDist * 0.62 &&
            (other.x - mover.x) * escapeDir > 0 &&
            Math.abs(other.x - mover.x) < mMinDist + 4
          ) {
            return false;
          }
        }
        mi = gridNext[mi]!;
      }
    }
  }
  return true;
}

function resolveBypassDirX(aId: number, offset: number, midRef: number, minId: number, canL: boolean, canR: boolean, midX: number, eps: number): number {
  if (!canL && canR) return 1;
  if (canL && !canR) return -1;
  return offset > eps ? 1 : offset < -eps ? -1 : midRef < midX - 1e-3 ? 1 : midRef > midX + 1e-3 ? -1 : (aId + minId) % 2 === 0 ? 1 : -1;
}

function partPocketPinchedSpitters(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  preXs: Float64Array,
  roadLeft: number,
  roadRight: number,
  statMinY: number,
  statMaxY: number,
  statMaxR: number,
): void {
  const sLen = stationary.length;
  if (moving.length === 0 || sLen === 0) return;
  const maxStep = MAX_SEPARATION_X_STEP * 0.75;
  for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
    kbRowXScratch[sIdx] = stationary[sIdx]!.x;
  }

  // Phase 1: Upper-pocket parting (two-spitter sub-0.705 & wall-vs-spitter), capped per-tick before clampMoverX.
  let shiftedAny = false;
  for (let mIdx = 0; mIdx < moving.length; mIdx += 1) {
    const a = moving[mIdx]!;
    if (
      a.isBoss ||
      a.y + (a.radius + statMaxR) * ASHER_SEPARATION_RATIO * 0.72 <= statMinY ||
      a.y >= statMaxY
    ) {
      continue;
    }
    let hitL = -1;
    let hitR = -1;
    let hitLX = -Infinity;
    let hitRX = Infinity;
    let nearL = -1;
    let nearR = -1;
    let nearLX = -Infinity;
    let nearRX = Infinity;
    for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
      const u = stationary[sIdx]!;
      const dy = a.y - u.y;
      const uMin = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
      if (dy >= 0 || -dy >= uMin * 0.72) continue;
      const dx = a.x - u.x;
      const hit = -dy < uMin * 0.665 && dx * dx + dy * dy < uMin * uMin;
      if (u.x <= a.x) {
        if (u.x > nearLX) {
          nearLX = u.x;
          nearL = sIdx;
        }
        if (hit && u.x > hitLX) {
          hitLX = u.x;
          hitL = sIdx;
        }
      } else {
        if (u.x < nearRX) {
          nearRX = u.x;
          nearR = sIdx;
        }
        if (hit && u.x < hitRX) {
          hitRX = u.x;
          hitR = sIdx;
        }
      }
    }
    if (hitL < 0 && hitR < 0) continue;
    const leftIdx = hitL >= 0 ? hitL : nearL;
    const rightIdx = hitR >= 0 ? hitR : nearR;
    if (leftIdx < 0 || rightIdx < 0) {
      const wIdx = leftIdx < 0 ? hitR : hitL;
      const wU = wIdx >= 0 ? stationary[wIdx]! : null;
      if (wU === null || !canStationaryLateralSeparate(wU)) continue;
      const gap = leftIdx < 0 ? wU.x - (roadLeft + a.radius) : roadRight - a.radius - wU.x;
      const deficit = 0.725 * (a.radius + wU.radius) - gap;
      if (deficit > 1e-3) {
        const prevWX = wU.x;
        const baseWX = kbRowXScratch[wIdx]!;
        wU.x = clampMoverX(
          clamp(
            wU.x + (leftIdx < 0 ? 1 : -1) * Math.min(maxStep, deficit),
            baseWX - maxStep,
            baseWX + maxStep,
          ),
          wU.radius,
          preXs[wIdx]!,
          roadLeft,
          roadRight,
        );
        if (Math.abs(wU.x - prevWX) > 1e-6) shiftedAny = true;
      }
      continue;
    }
    const leftU = stationary[leftIdx]!;
    const rightU = stationary[rightIdx]!;
    const deficit = 0.705 * (a.radius * 2 + leftU.radius + rightU.radius) - (rightU.x - leftU.x);
    const canL = canStationaryLateralSeparate(leftU);
    const canR = canStationaryLateralSeparate(rightU);
    if (deficit <= 1e-3 || (!canL && !canR)) continue;
    const prevLX = leftU.x;
    const prevRX = rightU.x;
    const baseLX = kbRowXScratch[leftIdx]!;
    const baseRX = kbRowXScratch[rightIdx]!;
    if (canL) {
      leftU.x = clampMoverX(
        clamp(
          leftU.x -
            Math.min(
              maxStep,
              canR && roadRight - rightU.radius - rightU.x > 0.5 ? deficit * 0.5 : deficit,
            ),
          baseLX - maxStep,
          baseLX + maxStep,
        ),
        leftU.radius,
        preXs[leftIdx]!,
        roadLeft,
        roadRight,
      );
    }
    const remR = deficit - (prevLX - leftU.x);
    if (canR && remR > 1e-3) {
      rightU.x = clampMoverX(
        clamp(rightU.x + Math.min(maxStep, remR), baseRX - maxStep, baseRX + maxStep),
        rightU.radius,
        preXs[rightIdx]!,
        roadLeft,
        roadRight,
      );
    }
    if (Math.abs(leftU.x - prevLX) > 1e-6 || Math.abs(rightU.x - prevRX) > 1e-6) {
      shiftedAny = true;
    }
  }
  if (!shiftedAny) return;
  rollbackStationaryShiftsForEquatorMovers(
    moving,
    stationary,
    roadLeft,
    roadRight,
    statMinY,
    statMaxY,
    statMaxR,
    maxStep,
  );
}

// Strictly monotone rollback-only equator & shoulder-cascade guard
// (never pushes any spitter outside [min(preX, postX), max(preX, postX)]).
function rollbackStationaryShiftsForEquatorMovers(
  moving: readonly Asher[],
  stationary: readonly Asher[],
  roadLeft: number,
  roadRight: number,
  statMinY: number,
  statMaxY: number,
  statMaxR: number,
  maxStep: number,
): void {
  const sLen = stationary.length;
  const maxPasses = Math.min(sLen + 1, 16);
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let rolledAny = false;
    statVisitedScratch.fill(0, 0, sLen);
    for (let mIdx = 0; mIdx < moving.length; mIdx += 1) {
      const a = moving[mIdx]!;
      const bandY = 0.705 * (a.radius + statMaxR);
      if (a.y + bandY < statMinY || a.y - bandY > statMaxY) continue;
      let eqL = -1;
      let eqR = -1;
      let eqLX = -Infinity;
      let eqRX = Infinity;
      for (let sIdx = 0; sIdx < sLen; sIdx += 1) {
        const u = stationary[sIdx]!;
        const dy = a.y - u.y;
        const absDy = Math.abs(dy);
        const sumR = a.radius + u.radius;
        const safeR = 0.705 * sumR;
        if (absDy >= safeR) continue;
        const preX = kbRowXScratch[sIdx]!;
        const shift = u.x - preX;
        let needDx = -1;
        if (Math.abs(shift) > 1e-6 && (a.x - preX) * shift > 0) {
          const dx = a.x - u.x;
          const preDx = a.x - preX;
          const curDistSq = dx * dx + dy * dy;
          const preDistSq = preDx * preDx + dy * dy;
          if (curDistSq < safeR * safeR && (curDistSq < preDistSq || preDx * dx <= 0)) {
            needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
            const nextX =
              shift > 0
                ? Math.min(u.x, Math.max(preX, a.x - needDx))
                : Math.max(u.x, Math.min(preX, a.x + needDx));
            if (Math.abs(nextX - u.x) > 1e-6) {
              u.x = nextX;
              rolledAny = true;
            }
          }
        }
        const postDx = a.x - u.x;
        const absPostDx = Math.abs(postDx);
        if (absPostDx < safeR + maxStep) {
          if (needDx < 0) {
            needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
          }
          if (absPostDx < needDx + maxStep) {
            if (postDx > 0) {
              statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 1;
            } else if (postDx < 0) {
              statVisitedScratch[sIdx] = statVisitedScratch[sIdx]! | 2;
            }
          }
        }
        if (!a.isBoss && absDy < 0.65 * sumR) {
          if (u.x <= a.x && u.x > eqLX) {
            eqLX = u.x;
            eqL = sIdx;
          } else if (u.x > a.x && u.x < eqRX) {
            eqRX = u.x;
            eqR = sIdx;
          }
        }
      }
      if (a.isBoss) continue;
      if (eqL >= 0 && eqR >= 0) {
        const uL = stationary[eqL]!;
        const uR = stationary[eqR]!;
        const preL = kbRowXScratch[eqL]!;
        const preR = kbRowXScratch[eqR]!;
        const safeGap = 0.705 * (a.radius * 2 + uL.radius + uR.radius);
        const targetGap = Math.min(preR - preL, safeGap);
        const comp = targetGap - (uR.x - uL.x);
        if (comp > 1e-3) {
          const inL = Math.max(0, uL.x - preL);
          const inR = Math.max(0, preR - uR.x);
          const half = comp * 0.5;
          let rollL = Math.min(inL, half);
          const rollR = Math.min(inR, comp - rollL);
          if (rollL + rollR < comp) {
            rollL = Math.min(inL, comp - rollR);
          }
          if (rollL > 1e-6) {
            uL.x = Math.max(preL, uL.x - rollL);
            rolledAny = true;
          }
          if (rollR > 1e-6) {
            uR.x = Math.min(preR, uR.x + rollR);
            rolledAny = true;
          }
        }
        if (uR.x - uL.x < safeGap + maxStep) {
          statVisitedScratch[eqL] = statVisitedScratch[eqL]! | 1;
          statVisitedScratch[eqR] = statVisitedScratch[eqR]! | 2;
        }
      } else if (eqL < 0 && eqR >= 0) {
        const uR = stationary[eqR]!;
        const preR = kbRowXScratch[eqR]!;
        const minX = roadLeft + a.radius;
        const safeGap = 0.725 * (a.radius + uR.radius);
        const targetGap = Math.min(preR - minX, safeGap);
        const comp = targetGap - (uR.x - minX);
        if (comp > 1e-3) {
          const inR = Math.max(0, preR - uR.x);
          const rollR = Math.min(inR, comp);
          if (rollR > 1e-6) {
            uR.x = Math.min(preR, uR.x + rollR);
            rolledAny = true;
          }
        }
        if (uR.x - minX < safeGap + maxStep) {
          statVisitedScratch[eqR] = statVisitedScratch[eqR]! | 2;
        }
      } else if (eqR < 0 && eqL >= 0) {
        const uL = stationary[eqL]!;
        const preL = kbRowXScratch[eqL]!;
        const maxX = roadRight - a.radius;
        const safeGap = 0.725 * (a.radius + uL.radius);
        const targetGap = Math.min(maxX - preL, safeGap);
        const comp = targetGap - (maxX - uL.x);
        if (comp > 1e-3) {
          const inL = Math.max(0, uL.x - preL);
          const rollL = Math.min(inL, comp);
          if (rollL > 1e-6) {
            uL.x = Math.max(preL, uL.x - rollL);
            rolledAny = true;
          }
        }
        if (maxX - uL.x < safeGap + maxStep) {
          statVisitedScratch[eqL] = statVisitedScratch[eqL]! | 1;
        }
      }
    }

    // Propagate directional equator-block bits across touching/near-touching stationary chains.
    for (let propPass = 0; propPass < sLen; propPass += 1) {
      let propChanged = false;
      for (let vIdx = 0; vIdx < sLen; vIdx += 1) {
        const vMask = statVisitedScratch[vIdx]!;
        if (vMask === 0) continue;
        const v = stationary[vIdx]!;
        for (let wIdx = 0; wIdx < sLen; wIdx += 1) {
          if (wIdx === vIdx) continue;
          const w = stationary[wIdx]!;
          const sumR = v.radius + w.radius;
          if (sumR <= 0) continue;
          const dy = v.y - w.y;
          if (Math.abs(dy) >= sumR) continue;
          const wMask = statVisitedScratch[wIdx]!;
          const blockPlus = (vMask & 1) !== 0 && (wMask & 1) === 0 && w.x < v.x;
          const blockMinus = (vMask & 2) !== 0 && (wMask & 2) === 0 && w.x > v.x;
          if (!blockPlus && !blockMinus) continue;
          const absDx = Math.abs(v.x - w.x);
          if (absDx >= sumR + maxStep) continue;
          const needDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
          if (absDx < needDx + maxStep) {
            statVisitedScratch[wIdx] = wMask | (blockPlus ? 1 : 0) | (blockMinus ? 2 : 0);
            propChanged = true;
          }
        }
      }
      if (!propChanged) break;
    }

    // Monotonically roll back any shifted spitter encroaching on a neighbor blocked in the resulting
    // post-shift separation direction (including crossover across v.x) so separateStationaryRangedAshers
    // cannot shove the blocked chain into an equator mover.
    for (let uIdx = 0; uIdx < sLen; uIdx += 1) {
      const u = stationary[uIdx]!;
      const preX = kbRowXScratch[uIdx]!;
      const shift = u.x - preX;
      if (Math.abs(shift) <= 1e-6) continue;
      for (let vIdx = 0; vIdx < sLen; vIdx += 1) {
        if (vIdx === uIdx) continue;
        const vMask = statVisitedScratch[vIdx]!;
        if (vMask === 0) continue;
        const v = stationary[vIdx]!;
        const preDx = v.x - preX;
        if (preDx * shift < -1e-9) continue;
        const sumR = u.radius + v.radius;
        if (sumR <= 0) continue;
        const dy = u.y - v.y;
        if (Math.abs(dy) >= sumR) continue;
        const dx = v.x - u.x;
        const pushVBit = dx > 1e-6 ? 1 : dx < -1e-6 ? 2 : 3;
        if ((vMask & pushVBit) === 0) continue;
        const curDistSq = dx * dx + dy * dy;
        const preDistSq = preDx * preDx + dy * dy;
        if (curDistSq < sumR * sumR - 1e-6 && (curDistSq < preDistSq || preDx * dx <= 0)) {
          const needDx = Math.sqrt(Math.max(0, sumR * sumR - dy * dy));
          const nextX =
            shift > 0
              ? Math.min(u.x, Math.max(preX, v.x - needDx))
              : Math.max(u.x, Math.min(preX, v.x + needDx));
          if (Math.abs(nextX - u.x) > 1e-6) {
            u.x = nextX;
            rolledAny = true;
            if (Math.abs(u.x - preX) <= 1e-6) break;
          }
        }
      }
    }
    if (!rolledAny) break;
  }
}

function clampMoverXInStationaryCorridor(
  a: Asher,
  curX: number,
  candX: number,
  preX: number,
  stationaryLen: number,
  roadLeft: number,
  roadRight: number,
  statMinY: number,
  statMaxY: number,
  statMaxR: number,
): number {
  let targetX = clampMoverX(candX, a.radius, preX, roadLeft, roadRight);
  if (stationaryLen <= 0 || a.isBoss) {
    return targetX;
  }
  const bandY = (a.radius + statMaxR) * 0.675;
  if (a.y + bandY < statMinY || a.y - bandY > statMaxY) {
    return targetX;
  }
  const minRoadX = roadLeft + a.radius;
  const maxRoadX = roadRight - a.radius;
  let lo = minRoadX;
  let hi = maxRoadX;
  let hasLeftStat = false;
  let hasRightStat = false;
  for (let si = 0; si < stationaryLen; si += 1) {
    const u = stationaryScratch[si]!;
    const sumR = a.radius + u.radius;
    if (sumR <= 0) {
      continue;
    }
    const dy = a.y - u.y;
    const safeR = sumR * 0.67;
    if (!(Math.abs(dy) < safeR)) {
      continue;
    }
    const needDx = Math.sqrt(Math.max(0, safeR * safeR - dy * dy));
    if (curX >= u.x) {
      const edge = u.x + needDx;
      if (edge > lo) {
        lo = edge;
        hasLeftStat = true;
      }
    } else {
      const edge = u.x - needDx;
      if (edge < hi) {
        hi = edge;
        hasRightStat = true;
      }
    }
  }
  if (!hasLeftStat && !hasRightStat) {
    return targetX;
  }
  if (lo <= hi) {
    const effLo = curX < lo ? curX : lo;
    const effHi = curX > hi ? curX : hi;
    targetX = clamp(targetX, effLo, effHi);
  } else {
    const mid =
      hasLeftStat && hasRightStat
        ? clamp((lo + hi) * 0.5, minRoadX, maxRoadX)
        : hasLeftStat
          ? maxRoadX
          : minRoadX;
    const effLo = curX < mid ? curX : mid;
    const effHi = curX > mid ? curX : mid;
    targetX = clamp(targetX, effLo, effHi);
  }
  return clampMoverX(targetX, a.radius, preX, roadLeft, roadRight);
}

function clampApproachStepAgainstMovers(
  moverIdx: number,
  mover: Asher,
  dirX: number,
  pushX: number,
  maxRadius: number,
  marginX: number,
  marginY: number,
  minClearRatio = 0.72,
): number {
  let clamped = pushX;
  const searchX =
    (mover.radius + maxRadius) * ASHER_SEPARATION_RATIO * minClearRatio + clamped + marginX;
  const searchY = (mover.radius + maxRadius) * ASHER_SEPARATION_RATIO * minClearRatio + marginY;
  const cMinX = gridCellX(dirX > 0 ? mover.x - marginX : mover.x - searchX);
  const cMaxX = gridCellX(dirX > 0 ? mover.x + searchX : mover.x + marginX);
  const cMinY = gridCellY(mover.y - searchY);
  const cMaxY = gridCellY(mover.y + searchY);
  for (let cy = cMinY; cy <= cMaxY && clamped > 0; cy += 1) {
    const rowOffset = cy * GRID_COLS;
    for (let cx = cMinX; cx <= cMaxX && clamped > 0; cx += 1) {
      let mi = gridHead[rowOffset + cx]!;
      while (mi !== -1) {
        if (mi !== moverIdx) {
          const other = movingScratch[mi]!;
          const dx = (other.x - mover.x) * dirX;
          if (dx > 0) {
            const minClear =
              (mover.radius + other.radius) * ASHER_SEPARATION_RATIO * minClearRatio;
            const dy = other.y - mover.y;
            // Skip trailing movers behind bypassing leader; let front-most break abreast opposite-dirX clamp.
            if (dy < -minClear * 0.45) { mi = gridNext[mi]!; continue; }
            if (Math.abs(dy) < minClear) {
              const opposeTieBreak =
                approachDirIntentScratch[mi] === -dirX &&
                (dy < -0.5 || (Math.abs(dy) <= 0.5 && mover.id < other.id)) &&
                dx * dx + dy * dy >= (minClear * 0.92) * (minClear * 0.92);
              if (opposeTieBreak) { mi = gridNext[mi]!; continue; }
              const clearDx = Math.sqrt(Math.max(0, minClear * minClear - dy * dy));
              const safeGap = dx - clearDx;
              if (safeGap < clamped) {
                clamped = safeGap > 0 ? safeGap : 0;
                if (clamped <= 0) {
                  return 0;
                }
              }
            }
          }
        }
        mi = gridNext[mi]!;
      }
    }
  }
  return clamped;
}

function separateMovingAshers(
  state: SimState,
  preMoveXs: Float64Array,
  preMoveYs: Float64Array,
): void {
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
  stationaryScratch.length = 0;
  let isMovingSortedById = true;
  let prevMovingId = -Infinity;
  let isStatSortedById = true;
  let prevStatId = -Infinity;
  let statMinY = Number.POSITIVE_INFINITY;
  let statMaxY = Number.NEGATIVE_INFINITY;
  let statMaxR = 0;

  for (let i = 0; i < asherLen; i += 1) {
    const asher = ashers[i]!;
    if (asher.hp <= 0) {
      continue;
    }
    if (asher.vy > 0) {
      asher.x = clampRoadX(asher.x, asher.radius, roadLeft, roadRight);
      const mIdx = movingScratch.length;
      movingScratch.push(asher);
      movingPreXScratch[mIdx] = preMoveXs[i]!;
      movingPreYScratch[mIdx] = preMoveYs[i]!;
      if (asher.id < prevMovingId) {
        isMovingSortedById = false;
      }
      prevMovingId = asher.id;
    } else if (asher.y + asher.radius > TOP_ENGAGE_Y) {
      const sIdx = stationaryScratch.length;
      stationaryScratch.push(asher);
      stationaryPreXScratch[sIdx] = preMoveXs[i]!;
      if (asher.y < statMinY) statMinY = asher.y;
      if (asher.y > statMaxY) statMaxY = asher.y;
      if (asher.radius > statMaxR) statMaxR = asher.radius;
      if (asher.id < prevStatId) {
        isStatSortedById = false;
      }
      prevStatId = asher.id;
    }
  }

  const movingLen = movingScratch.length;
  const stationaryLen = stationaryScratch.length;
  if (movingLen + stationaryLen < 2) {
    movingScratch.length = 0;
    stationaryScratch.length = 0;
    return;
  }

  const midX = (roadLeft + roadRight) / 2;
  const defenseLineY = state.world.defenseLineY;

  // Keep movingScratch, movingPreXScratch, and movingPreYScratch aligned in ascending asher.id order
  if (movingLen > 1 && !isMovingSortedById) {
    for (let i = 1; i < movingLen; i += 1) {
      const keyAsher = movingScratch[i]!;
      const keyPreX = movingPreXScratch[i]!;
      const keyPreY = movingPreYScratch[i]!;
      let k = i - 1;
      while (k >= 0 && movingScratch[k]!.id > keyAsher.id) {
        movingScratch[k + 1] = movingScratch[k]!;
        movingPreXScratch[k + 1] = movingPreXScratch[k]!;
        movingPreYScratch[k + 1] = movingPreYScratch[k]!;
        k -= 1;
      }
      movingScratch[k + 1] = keyAsher;
      movingPreXScratch[k + 1] = keyPreX;
      movingPreYScratch[k + 1] = keyPreY;
    }
  }

  // Sort stationary obstacles in ascending id order once, part halted spitters out of approaching moving Bosses,
  // then resolve lateral overlaps among halted stopRange > 0 non-boss units while leaving Bosses & speed=0 dummies untouched.
  if (stationaryLen > 0) {
    if (stationaryLen > 1 && !isStatSortedById) {
      for (let i = 1; i < stationaryLen; i += 1) {
        const keyAsher = stationaryScratch[i]!;
        const keyPreX = stationaryPreXScratch[i]!;
        let k = i - 1;
        while (k >= 0 && stationaryScratch[k]!.id > keyAsher.id) {
          stationaryScratch[k + 1] = stationaryScratch[k]!;
          stationaryPreXScratch[k + 1] = stationaryPreXScratch[k]!;
          k -= 1;
        }
        stationaryScratch[k + 1] = keyAsher;
        stationaryPreXScratch[k + 1] = keyPreX;
      }
    }
    if (movingLen > 0) {
      partStationarySpittersForMovingBosses(
        movingScratch,
        stationaryScratch,
        stationaryPreXScratch,
        roadLeft,
        roadRight,
        midX,
      );
      partPocketPinchedSpitters(movingScratch, stationaryScratch, stationaryPreXScratch, roadLeft, roadRight, statMinY, statMaxY, statMaxR);
    }
    if (stationaryLen > 1) {
      if (movingLen > 0) {
        for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
          kbRowXScratch[sIdx] = stationaryScratch[sIdx]!.x;
        }
      }
      separateStationaryRangedAshers(
        stationaryScratch,
        stationaryPreXScratch,
        roadLeft,
        roadRight,
        midX,
      );
      if (movingLen > 0) {
        let shiftedAny = false;
        for (let sIdx = 0; sIdx < stationaryLen; sIdx += 1) {
          if (Math.abs(stationaryScratch[sIdx]!.x - kbRowXScratch[sIdx]!) > 1e-6) {
            shiftedAny = true;
            break;
          }
        }
        if (shiftedAny) {
          rollbackStationaryShiftsForEquatorMovers(
            movingScratch,
            stationaryScratch,
            roadLeft,
            roadRight,
            statMinY,
            statMaxY,
            statMaxR,
            MAX_TICK_LATERAL_STEP,
          );
        }
      }
    }
  }

  if (movingLen === 0) {
    movingScratch.length = 0;
    stationaryScratch.length = 0;
    return;
  }

  if (stationaryLen > 0) {
    precomputeStationaryClusters(
      movingLen,
      stationaryLen,
      roadLeft,
      roadRight,
      statMinY,
      statMaxY,
      statMaxR,
    );
  }

  const statStepX = movingLen >= 2 ? MAX_SEPARATION_X_STEP * 0.75 : MAX_SEPARATION_X_STEP * 1.5;
  const deepStatStepX = movingLen >= 2 ? MAX_SEPARATION_X_STEP * 1.15 : MAX_SEPARATION_X_STEP * 1.5;

  // Build deterministic spatial grid and candidate moving-pair list ONCE per tick before sepPass.
  // Because per-tick lateral movement is strictly bounded by MAX_TICK_LATERAL_STEP (<= 4.0px/unit)
  // and vertical separation shift is bounded by ~2.5px/unit, marginX = 9px & marginY = 6px guarantees
  // 100% exact coverage of every pair that can ever overlap across all separation passes.
  let pairCount = 0;
  let maxRadius = 0;
  const sepGridMarginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
  const sepGridMarginY = 6;
  if (movingLen >= 2) {
    gridHead.fill(-1);
    for (let i = movingLen - 1; i >= 0; i -= 1) {
      const a = movingScratch[i]!;
      if (a.radius > maxRadius) {
        maxRadius = a.radius;
      }
      const cell = gridCellY(a.y) * GRID_COLS + gridCellX(a.x);
      gridNext[i] = gridHead[cell]!;
      gridHead[cell] = i;
    }

    const marginX = sepGridMarginX;
    const marginY = sepGridMarginY;
    for (let i = 0; i < movingLen; i += 1) {
      const a = movingScratch[i]!;
      const ax0 = a.x;
      const ay0 = a.y;
      const aRadius = a.radius;
      const searchDistX = (aRadius + maxRadius) * ASHER_SEPARATION_RATIO + marginX;
      const searchDistY = (aRadius + maxRadius) * ASHER_SEPARATION_RATIO + marginY;
      const cMinX = gridCellX(ax0 - searchDistX);
      const cMaxX = gridCellX(ax0 + searchDistX);
      const cMinY = gridCellY(ay0 - searchDistY);
      const cMaxY = gridCellY(ay0 + searchDistY);

      let nCount = 0;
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

      for (let ni = 1; ni < nCount; ni += 1) {
        const key = neighborScratch[ni]!;
        let k = ni - 1;
        while (k >= 0 && neighborScratch[k]! > key) {
          neighborScratch[k + 1] = neighborScratch[k]!;
          k -= 1;
        }
        neighborScratch[k + 1] = key;
      }

      if (nCount > 0) {
        ensurePairScratchCapacity(pairCount + nCount);
        for (let ni = 0; ni < nCount; ni += 1) {
          pairAScratch[pairCount] = i;
          pairBScratch[pairCount] = neighborScratch[ni]!;
          pairCount += 1;
        }
      }
    }
  }

  for (let i = 0; i < movingLen; i += 1) {
    statBrakeExemptScratch[i] = 0;
    tookLocalGapClusterScratch[i] = -1;
  }

  let anyMovingOverlap = false;
  for (let sepPass = 0; sepPass < 6; sepPass += 1) {
    let hadDeepOverlap = false;
    let hadSevereCrush = false;

    for (let i = 0; i < movingLen; i += 1) {
      statPushDirScratch[i] = 0;
    }

    // Step 1: Resolve moving ashers steering around precomputed stationary obstacle clusters
    // (zero per-pass BFS and zero closures; all lateral steps strictly bounded by clampMoverX)
    if (stationaryLen > 0) {
      if (sepPass === 0 && movingLen >= 2) {
        for (let i = 0; i < movingLen; i += 1) {
          approachDirIntentScratch[i] = 0;
          const gIdx = moverRadiusGroupScratch[i]!;
          if (gIdx < 0) continue;
          const a = movingScratch[i]!, minRX = roadLeft + a.radius, maxRX = roadRight - a.radius;
          for (let cIdx = groupClusterStartScratch[gIdx]!; cIdx < groupClusterEndScratch[gIdx]!; cIdx += 1) {
            const flags = clusterFlagsScratch[cIdx]!, canL = (flags & 1) !== 0, canR = (flags & 2) !== 0;
            let intent = 0;
            if (clusterMemberLenScratch[cIdx] === 1) {
              const s = stationaryScratch[clusterMembersScratch[clusterMemberOffsetScratch[cIdx]!]!]!;
              const sR = a.radius + s.radius, sMin = sR * ASHER_SEPARATION_RATIO, sDx = a.x - s.x, sDy = a.y - s.y;
              const effL = canL || (sDx < -1e-3 && (sDy > 0 || (sDy > -sMin * 0.65 && s.x - minRX >= sR * 0.72)));
              const effR = canR || (sDx > 1e-3 && (sDy > 0 || (sDy > -sMin * 0.65 && maxRX - s.x >= sR * 0.72)));
              if (sDx * sDx + sDy * sDy < sMin * sMin || (a.y >= s.y - sMin - 24 && a.y <= s.y && ((!effR && effL && a.x > s.x - sMin) || (!effL && effR && a.x < s.x + sMin)))) intent = resolveBypassDirX(a.id, sDx, s.x, s.id, effL, effR, midX, 1e-3);
            } else if (canL || canR) {
              const cL = clusterLeftScratch[cIdx]!, cR = clusterRightScratch[cIdx]!, cMid = (cL + cR) * 0.5;
              if (a.x > cL && a.x < cR && a.y >= clusterTopYScratch[cIdx]! - 24 && a.y <= clusterMaxYScratch[cIdx]!) intent = resolveBypassDirX(a.id, a.x - cMid, cMid, clusterMinIdScratch[cIdx]!, canL, canR, midX, 5e-4);
            }
            if (intent !== 0) approachDirIntentScratch[i] = approachDirIntentScratch[i] === 0 || approachDirIntentScratch[i] === intent ? intent : 0;
          }
        }
      }
      for (let i = 0; i < movingLen; i += 1) {
        const groupIdx = moverRadiusGroupScratch[i]!;
        if (groupIdx < 0) {
          continue;
        }
        const a = movingScratch[i]!;
        const preXA = movingPreXScratch[i]!;
        const preYA = movingPreYScratch[i]!;
        const minRoadX = roadLeft + a.radius;
        const maxRoadX = roadRight - a.radius;
        const cStart = groupClusterStartScratch[groupIdx]!;
        const cEnd = groupClusterEndScratch[groupIdx]!;

        for (let cIdx = cStart; cIdx < cEnd; cIdx += 1) {
          const cOffset = clusterMemberOffsetScratch[cIdx]!;
          const cLen = clusterMemberLenScratch[cIdx]!;
          const clusterTopY = clusterTopYScratch[cIdx]!;
          const clusterMaxY = clusterMaxYScratch[cIdx]!;

          if (cLen === 1) {
            const seed = stationaryScratch[clusterMembersScratch[cOffset]!]!;
            const seedSumR = a.radius + seed.radius;
            const seedMinDist = seedSumR * ASHER_SEPARATION_RATIO;
            const seedDx = a.x - seed.x;
            const seedDy = a.y - seed.y;
            const seedDistSq = seedDx * seedDx + seedDy * seedDy;
            const seedDirectOverlap = seedDistSq < seedMinDist * seedMinDist;
            const seedInBand =
              a.y >= seed.y - seedMinDist - 24 && a.y <= seed.y + seedMinDist;
            if (!seedDirectOverlap && !seedInBand) {
              continue;
            }
            const seedMildPassSkip =
              sepPass > 0 && seedDistSq >= (seedMinDist * 0.72) * (seedMinDist * 0.72);
            if (seedMildPassSkip && !seedDirectOverlap) {
              continue;
            }

            const flags = clusterFlagsScratch[cIdx]!;
            const canPassLeft = (flags & 1) !== 0;
            const canPassRight = (flags & 2) !== 0;
            const squeezePassLeft =
              !canPassLeft &&
              seedDx < -1e-3 &&
              seedDy > -seedMinDist * 0.65 &&
              seed.x - minRoadX >= seedSumR * 0.72;
            const squeezePassRight =
              !canPassRight &&
              seedDx > 1e-3 &&
              seedDy > -seedMinDist * 0.65 &&
              maxRoadX - seed.x >= seedSumR * 0.72;
            if (squeezePassLeft || squeezePassRight) {
              statBrakeExemptScratch[i] = 1;
            }
            const effectiveCanPassLeft = canPassLeft || squeezePassLeft;
            const effectiveCanPassRight = canPassRight || squeezePassRight;
            const wallBlockedApproach =
              sepPass === 0 &&
              a.y >= seed.y - seedMinDist - 24 &&
              a.y <= seed.y &&
              ((!effectiveCanPassRight && effectiveCanPassLeft && a.x > seed.x - seedMinDist) ||
                (!effectiveCanPassLeft && effectiveCanPassRight && a.x < seed.x + seedMinDist));
            if (!seedDirectOverlap && !wallBlockedApproach) {
              continue;
            }
            const targetAbsDx = seedDirectOverlap
              ? Math.sqrt(Math.max(0, seedMinDist * seedMinDist - seedDy * seedDy))
              : seedMinDist;
            let dirX: number;
            let neededDx: number;
            if (!effectiveCanPassLeft && effectiveCanPassRight && !(seedDy > 0 && seedDx < -1e-3)) {
              dirX = 1;
              neededDx = Math.max(
                0,
                (a.y <= seed.y ? seedMinDist : targetAbsDx) - seedDx,
              );
            } else if (effectiveCanPassLeft && !effectiveCanPassRight && !(seedDy > 0 && seedDx > 1e-3)) {
              dirX = -1;
              neededDx = Math.max(
                0,
                (a.y <= seed.y ? seedMinDist : targetAbsDx) + seedDx,
              );
            } else {
              dirX =
                Math.abs(seedDx) > 1e-3
                  ? seedDx > 0
                    ? 1
                    : -1
                  : seed.x < midX - 1e-3
                    ? 1
                    : seed.x > midX + 1e-3
                      ? -1
                      : (a.id + seed.id) % 2 === 0
                        ? 1
                        : -1;
              neededDx = Math.max(0, targetAbsDx - Math.abs(seedDx));
            }
            if (seedDirectOverlap) {
              const prevDir = statPushDirScratch[i]!;
              statPushDirScratch[i] = prevDir === 0 || prevDir === dirX ? dirX : 0;
            }
            if (seedMildPassSkip) {
              continue;
            }
            const seedDeepOverlap =
              seedDirectOverlap &&
              seedDistSq < (seedMinDist * 0.72) * (seedMinDist * 0.72);
            const maxStep = seedDeepOverlap ? deepStatStepX : statStepX;
            const effectiveNeededDx =
              sepPass === 0
                ? neededDx
                : Math.min(
                    Math.max(0, targetAbsDx - Math.abs(seedDx)),
                    Math.max(0, seedMinDist * 0.75 - Math.sqrt(seedDistSq)),
                  );
            let pushX = Math.min(maxStep, effectiveNeededDx);
            if (pushX > 0 && movingLen >= 2) {
              if (!seedDeepOverlap) {
                pushX = clampApproachStepAgainstMovers(
                  i,
                  a,
                  dirX,
                  pushX,
                  maxRadius,
                  sepGridMarginX,
                  sepGridMarginY,
                );
              } else {
                const safeFloorR = seedSumR * 0.675;
                const neededSafe =
                  Math.abs(seedDy) < safeFloorR
                    ? Math.max(
                        0,
                        Math.sqrt(Math.max(0, safeFloorR * safeFloorR - seedDy * seedDy)) -
                          Math.abs(seedDx),
                      )
                    : 0;
                const moverSafePush = clampApproachStepAgainstMovers(
                  i,
                  a,
                  dirX,
                  pushX,
                  maxRadius,
                  sepGridMarginX,
                  sepGridMarginY,
                  0.60,
                );
                pushX = Math.max(Math.min(pushX, neededSafe), moverSafePush);
              }
            }
            if (pushX > 0) {
              a.x = clampMoverX(a.x + dirX * pushX, a.radius, preXA, roadLeft, roadRight);
            }

            if (a.y > 0) {
              const dxAfter = a.x - seed.x;
              const dyAfter = a.y - seed.y;
              const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
              if (distAfterSq < seedMinDist * seedMinDist) {
                const distAfter = Math.sqrt(distAfterSq);
                const overlapAfter = seedMinDist - distAfter;
                const dirY = dyAfter >= 0 ? 1 : -1;
                const crossingTopCap =
                  dirY < 0 &&
                  ((!effectiveCanPassLeft && effectiveCanPassRight && dxAfter < seedMinDist * 0.5) ||
                    (!effectiveCanPassRight && effectiveCanPassLeft && dxAfter > -seedMinDist * 0.5));
                const squeezingSide = dirY < 0 && (squeezePassLeft || squeezePassRight);
                const origAY = a.y;
                const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
                const engageMinAY = aWasEngageable
                  ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
                  : Math.min(origAY, 0.01);
                const minAY = Math.max(preYA, engageMinAY);
                const maxAY = computeMaxForwardY(a, preYA, origAY, defenseLineY);
                if (!squeezingSide) {
                  if (dirY < 0 && (crossingTopCap || distAfter < seedMinDist * 0.90)) {
                    const shoulderClearing =
                      !crossingTopCap &&
                      ((Math.abs(dxAfter) >= seedMinDist * 0.35 && distAfter >= seedMinDist * 0.72) ||
                        (Math.abs(dxAfter) >= seedMinDist * 0.55 && distAfter >= seedMinDist * 0.67));
                    if (shoulderClearing) {
                      if (statBrakeExemptScratch[i] === 0) statBrakeExemptScratch[i] = 2;
                      if (sepPass === 0) {
                        const tickStep = Math.max(0, origAY - minAY);
                        const brakeY = Math.min(overlapAfter, tickStep * 0.65);
                        a.y = clamp(origAY - brakeY, minAY, maxAY);
                      }
                    } else {
                      const brakeY = Math.min(
                        overlapAfter,
                        Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY),
                      );
                      a.y = clamp(origAY - brakeY, minAY, maxAY);
                    }
                  } else if (sepPass === 0) {
                    const normalY = distAfter > 1e-6 ? Math.abs(dyAfter) / distAfter : 1;
                    const pushY = Math.min(MAX_SEPARATION_Y_STEP, overlapAfter * 0.5 * normalY);
                    a.y = clamp(origAY + dirY * pushY, minAY, maxAY);
                  }
                }
                if (!hadDeepOverlap && !squeezingSide) {
                  const finalDx = a.x - seed.x;
                  const finalDy = a.y - seed.y;
                  if (
                    finalDx * finalDx + finalDy * finalDy <
                    (seedMinDist * 0.75) * (seedMinDist * 0.75)
                  ) {
                    hadDeepOverlap = true;
                  }
                }
              }
            }
            continue;
          }

          // Multi-obstacle cluster (cLen >= 2): fast Y-band reject using precomputed envelope
          const clusterLeft = clusterLeftScratch[cIdx]!;
          const clusterRight = clusterRightScratch[cIdx]!;
          const maxClusterPad = (a.radius + statMaxR) * ASHER_SEPARATION_RATIO;
          if (a.y < clusterTopY - 24 || a.y > clusterMaxY + maxClusterPad) {
            continue;
          }

          let hasDirectOverlap = false;
          let hasDeepDirectOverlap = false;
          for (let ci = 0; ci < cLen; ci += 1) {
            const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
            const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
            const udx = a.x - u.x;
            const udy = a.y - u.y;
            const udSq = udx * udx + udy * udy;
            if (udSq < uMinDist * uMinDist) {
              hasDirectOverlap = true;
              if (udSq < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                hasDeepDirectOverlap = true;
                break;
              }
            }
          }

          const inApproachEnvelope =
            sepPass === 0 &&
            a.x > clusterLeft &&
            a.x < clusterRight &&
            a.y >= clusterTopY - 24 &&
            a.y <= clusterMaxY;
          if (!hasDirectOverlap && !inApproachEnvelope) {
            continue;
          }

          const flags = clusterFlagsScratch[cIdx]!;
          const canPassLeft = (flags & 1) !== 0;
          const canPassRight = (flags & 2) !== 0;
          const minClusterId = clusterMinIdScratch[cIdx]!;

          if (a.y > clusterMaxY) {
            let leftU: Asher | null = null;
            let rightU: Asher | null = null;
            let leftNeedX = minRoadX;
            let rightNeedX = maxRoadX;
            let maxOverlap = 0;
            let anyDeepBelow = false;
            for (let ci = 0; ci < cLen; ci += 1) {
              const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
              const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
              const udx = a.x - u.x;
              const udy = a.y - u.y;
              if (udy >= uMinDist) {
                continue;
              }
              const targetAbsDx = Math.sqrt(Math.max(0, uMinDist * uMinDist - udy * udy));
              if (u.x <= a.x) {
                const edge = u.x + targetAbsDx;
                if (edge > leftNeedX) {
                  leftU = u;
                  leftNeedX = edge;
                }
              } else {
                const edge = u.x - targetAbsDx;
                if (edge < rightNeedX) {
                  rightU = u;
                  rightNeedX = edge;
                }
              }
              const dSq = udx * udx + udy * udy;
              if (dSq < uMinDist * uMinDist) {
                const overlap = uMinDist - Math.sqrt(dSq);
                if (overlap > maxOverlap) {
                  maxOverlap = overlap;
                }
                if (dSq < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                  anyDeepBelow = true;
                }
              }
            }
            if (maxOverlap > 0) {
              let goalX = a.x;
              if (leftNeedX <= rightNeedX) {
                goalX = clamp(a.x, leftNeedX, rightNeedX);
              } else if (leftU !== null && rightU !== null) {
                const sL = a.radius + leftU.radius;
                const sR = a.radius + rightU.radius;
                goalX = clamp(
                  (leftNeedX * sR + rightNeedX * sL) / (sL + sR),
                  minRoadX,
                  maxRoadX,
                );
              } else if (leftU !== null) {
                goalX = maxRoadX;
              } else if (rightU !== null) {
                goalX = minRoadX;
              }
              const dxGoal = goalX - a.x;
              const absDxGoal = Math.abs(dxGoal);
              if (absDxGoal > 1e-3) {
                const outDirX = dxGoal > 0 ? 1 : -1;
                const prevDir = statPushDirScratch[i]!;
                statPushDirScratch[i] = prevDir === 0 || prevDir === outDirX ? outDirX : 0;
                const pushX = Math.min(anyDeepBelow ? deepStatStepX : statStepX, absDxGoal);
                if (pushX > 0) {
                  a.x = clampMoverX(a.x + outDirX * pushX, a.radius, preXA, roadLeft, roadRight);
                }
              }
              const origAY = a.y;
              const maxAY = computeMaxForwardY(a, preYA, origAY, defenseLineY);
              const pushY = Math.min(MAX_SEPARATION_Y_STEP, maxOverlap * 0.5);
              a.y = clamp(origAY + pushY, origAY, maxAY);
              if (!hadDeepOverlap) {
                for (let ci = 0; ci < cLen; ci += 1) {
                  const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                  const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                  const fdx = a.x - u.x;
                  const fdy = a.y - u.y;
                  if (fdx * fdx + fdy * fdy < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                    hadDeepOverlap = true;
                    break;
                  }
                }
              }
            }
          } else if (canPassLeft || canPassRight) {
            const clusterMidX = (clusterLeft + clusterRight) * 0.5;
            const dirX = resolveBypassDirX(a.id, a.x - clusterMidX, clusterMidX, minClusterId, canPassLeft, canPassRight, midX, 5e-4);

            let tookLocalGap = sepPass > 0 && tookLocalGapClusterScratch[i] === cIdx;
            let queuedAtLocalGap = false;
            if (!tookLocalGap && a.y > clusterTopY + 4) {
              let leftU: Asher | null = null;
              let rightU: Asher | null = null;
              for (let ci = 0; ci < cLen; ci += 1) {
                const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                if (u.x <= a.x) {
                  leftU = u;
                } else {
                  rightU = u;
                  break;
                }
              }

              let localGapX = a.x;
              let localMinRatio = 0;
              if (leftU !== null && rightU !== null) {
                const sL = a.radius + leftU.radius;
                const sR = a.radius + rightU.radius;
                const span = rightU.x - leftU.x;
                localGapX = clamp(leftU.x + (span * sL) / (sL + sR), minRoadX, maxRoadX);
                localMinRatio = Math.min(
                  (localGapX - leftU.x) / sL,
                  (rightU.x - localGapX) / sR,
                );
              } else if (leftU !== null && !canPassRight) {
                localGapX = maxRoadX;
                localMinRatio = (maxRoadX - leftU.x) / (a.radius + leftU.radius);
              } else if (rightU !== null && !canPassLeft) {
                localGapX = minRoadX;
                localMinRatio = (rightU.x - minRoadX) / (a.radius + rightU.radius);
              }

              const obstacleToCross = dirX < 0 ? leftU : rightU;
              if (sepPass === 0 && obstacleToCross !== null && localMinRatio >= 0.70) {
                const crossRatio =
                  Math.abs(a.y - obstacleToCross.y) / (a.radius + obstacleToCross.radius);
                if (localMinRatio > crossRatio + 0.02) {
                  // R24-1: Do not yank a trailing mover into a local gap throat already occupied
                  // by a leading mover (nor exempt it from Y-braking), preventing <0.55 sumR crushes.
                  let gapOccupiedByLeader = false;
                  if (movingLen >= 2) {
                    const gapSearchX = (a.radius + maxRadius) * 0.85 + sepGridMarginX;
                    const gapSearchY =
                      (a.radius + maxRadius) * ASHER_SEPARATION_RATIO + sepGridMarginY;
                    const gcMinX = gridCellX(localGapX - gapSearchX);
                    const gcMaxX = gridCellX(localGapX + gapSearchX);
                    const gcMinY = gridCellY(a.y - gapSearchY);
                    const gcMaxY = gridCellY(a.y + gapSearchY);
                    for (let gcy = gcMinY; gcy <= gcMaxY && !gapOccupiedByLeader; gcy += 1) {
                      const rowOffset = gcy * GRID_COLS;
                      for (let gcx = gcMinX; gcx <= gcMaxX && !gapOccupiedByLeader; gcx += 1) {
                        let mi = gridHead[rowOffset + gcx]!;
                        while (mi !== -1) {
                          if (mi !== i) {
                            const other = movingScratch[mi]!;
                            const mSumR = a.radius + other.radius;
                            const mSep = mSumR * ASHER_SEPARATION_RATIO;
                            const mDy = other.y - a.y;
                            if (
                              Math.abs(mDy) < mSep &&
                              Math.abs(other.x - localGapX) < mSumR * 0.85 &&
                              Math.abs(other.x - localGapX) <= Math.abs(a.x - localGapX) + 2
                            ) {
                              const otherLeads =
                                mDy > 0.5 || (Math.abs(mDy) <= 0.5 && other.id < a.id);
                              if (otherLeads) {
                                gapOccupiedByLeader = true;
                                break;
                              }
                            }
                          }
                          mi = gridNext[mi]!;
                        }
                      }
                    }
                  }
                  if (!gapOccupiedByLeader) {
                    const dxGap = localGapX - a.x;
                    const pushX = Math.min(
                      hasDeepDirectOverlap ? deepStatStepX : statStepX,
                      Math.abs(dxGap),
                    );
                    if (pushX > 1e-6) {
                      a.x = clampMoverX(
                        a.x + (dxGap > 0 ? pushX : -pushX),
                        a.radius,
                        preXA,
                        roadLeft,
                        roadRight,
                      );
                    }
                    tookLocalGap = true;
                    tookLocalGapClusterScratch[i] = cIdx;
                    tookLocalGapXScratch[i] = localGapX;
                    statBrakeExemptScratch[i] = 2;
                    if (hasDirectOverlap && Math.abs(dxGap) > 1e-3) {
                      const gapDirX = dxGap > 0 ? 1 : -1;
                      const prevDir = statPushDirScratch[i]!;
                      statPushDirScratch[i] = prevDir === 0 || prevDir === gapDirX ? gapDirX : 0;
                    }
                  } else {
                    // Queue cleanly behind the leader: skip cluster-bypass side shove into the
                    // leader, while STILL running direct spitter push-out & Y-braking below.
                    queuedAtLocalGap = true;
                  }
                }
              }
              const pocketL = leftU !== null && a.y < leftU.y ? leftU : null;
              const pocketR = rightU !== null && a.y < rightU.y ? rightU : null;
              if (!tookLocalGap && localMinRatio < 0.70 && ((pocketL !== null && pocketR !== null) || (leftU === null && !canPassLeft && pocketR !== null) || (rightU === null && !canPassRight && pocketL !== null))) {
                const pocketMinDist = Math.max(pocketL !== null ? a.radius + pocketL.radius : 0, pocketR !== null ? a.radius + pocketR.radius : 0) * ASHER_SEPARATION_RATIO;
                const pocketTopFloorY = (pocketL !== null && pocketR !== null ? Math.min(pocketL.y, pocketR.y) : pocketL !== null ? pocketL.y : pocketR!.y) - 0.666 * pocketMinDist;
                if (a.y > pocketTopFloorY) {
                  const engageMinAY = a.y + a.radius > TOP_ENGAGE_Y ? Math.min(a.y, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5)) : Math.min(a.y, 0.01);
                  const minAY = Math.max(preYA, engageMinAY);
                  if (minAY < a.y) a.y = Math.max(minAY, pocketTopFloorY);
                }
              }
            } else if (tookLocalGap) {
              // Persist local-gap transit across sepPass >= 1 so unrelated deep overlaps
              // elsewhere on the highway never reset tookLocalGap or re-brake gap transit.
              const dxGap = tookLocalGapXScratch[i]! - a.x;
              if (hasDeepDirectOverlap && Math.abs(dxGap) > 1e-6) {
                const pushX = Math.min(deepStatStepX, Math.abs(dxGap));
                a.x = clampMoverX(
                  a.x + (dxGap > 0 ? pushX : -pushX),
                  a.radius,
                  preXA,
                  roadLeft,
                  roadRight,
                );
              }
              if (hasDirectOverlap && Math.abs(dxGap) > 1e-3) {
                const gapDirX = dxGap > 0 ? 1 : -1;
                const prevDir = statPushDirScratch[i]!;
                statPushDirScratch[i] = prevDir === 0 || prevDir === gapDirX ? gapDirX : 0;
              }
            }

            if (!tookLocalGap) {
              if (hasDirectOverlap && !queuedAtLocalGap) {
                const prevDir = statPushDirScratch[i]!;
                statPushDirScratch[i] = prevDir === 0 || prevDir === dirX ? dirX : 0;
              }
              if (sepPass === 0 && !queuedAtLocalGap) {
                const neededDx =
                  dirX > 0 ? Math.max(0, clusterRight - a.x) : Math.max(0, a.x - clusterLeft);
                const maxClusterStep = hasDeepDirectOverlap ? deepStatStepX : statStepX;
                let pushX = Math.min(maxClusterStep, neededDx);
                let blockedByMember = false;
                let deepestPenU: Asher | null = null;
                let deepestPenDepth = 0;
                let deepestPenMinDist = 0;
                for (let ci = 0; ci < cLen; ci += 1) {
                  const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                  const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                  const udy = a.y - u.y;
                  if (Math.abs(udy) < uMinDist) {
                    const udx = a.x - u.x;
                    const udSq = udx * udx + udy * udy;
                    if (udSq < uMinDist * uMinDist) {
                      const ud = Math.sqrt(udSq);
                      const depth = uMinDist - ud;
                      if (depth > deepestPenDepth) {
                        deepestPenDepth = depth;
                        deepestPenMinDist = uMinDist;
                        deepestPenU = u;
                      }
                    }
                    // Only treat u as a lateral path blocker when a is vertically inside u's mid-body
                    // (|udy| < 0.55 * uMinDist), never when gliding around the upper arc above the cluster.
                    if (Math.abs(udy) < uMinDist * 0.55 && (u.x - a.x) * dirX > 0) {
                      const clearDx = Math.sqrt(Math.max(0, uMinDist * uMinDist - udy * udy));
                      const safeGap = Math.abs(u.x - a.x) - clearDx;
                      if (safeGap < pushX) {
                        pushX = Math.max(0, safeGap);
                        blockedByMember = true;
                      }
                    }
                  }
                }
                if (pushX > 0 && movingLen >= 2) {
                  if (!hasDeepDirectOverlap) {
                    pushX = clampApproachStepAgainstMovers(
                      i,
                      a,
                      dirX,
                      pushX,
                      maxRadius,
                      sepGridMarginX,
                      sepGridMarginY,
                    );
                  } else {
                    let neededSafe = 0;
                    for (let ci = 0; ci < cLen; ci += 1) {
                      const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                      const safeFloorR = (a.radius + u.radius) * 0.675;
                      const udy = a.y - u.y;
                      if (Math.abs(udy) < safeFloorR) {
                        const req = Math.max(
                          0,
                          Math.sqrt(Math.max(0, safeFloorR * safeFloorR - udy * udy)) -
                            Math.abs(a.x - u.x),
                        );
                        if (req > neededSafe) {
                          neededSafe = req;
                        }
                      }
                    }
                    const moverSafePush = clampApproachStepAgainstMovers(
                      i,
                      a,
                      dirX,
                      pushX,
                      maxRadius,
                      sepGridMarginX,
                      sepGridMarginY,
                      0.60,
                    );
                    pushX = Math.max(Math.min(pushX, neededSafe), moverSafePush);
                  }
                }
                if (pushX > 0) {
                  a.x = clampMoverX(a.x + dirX * pushX, a.radius, preXA, roadLeft, roadRight);
                } else if (blockedByMember && deepestPenU !== null) {
                  const pDx = a.x - deepestPenU.x;
                  const pDy = a.y - deepestPenU.y;
                  const escapeDirX = Math.abs(pDx) > 1e-3 ? (pDx > 0 ? 1 : -1) : -dirX;
                  const targetAbsDx = Math.sqrt(
                    Math.max(0, deepestPenMinDist * deepestPenMinDist - pDy * pDy),
                  );
                  let escapeStep = Math.min(
                    maxClusterStep,
                    Math.max(0, targetAbsDx - Math.abs(pDx)),
                  );
                  // Keep escape away from any opposite-side cluster member at the same Y
                  for (let ci = 0; ci < cLen; ci += 1) {
                    const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                    if (u === deepestPenU) continue;
                    const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                    const udy = a.y - u.y;
                    if (Math.abs(udy) < uMinDist && (u.x - a.x) * escapeDirX > 0) {
                      const midGap = Math.max(0, (Math.abs(u.x - a.x) - Math.abs(pDx)) * 0.5);
                      if (midGap < escapeStep) {
                        escapeStep = midGap;
                      }
                    }
                  }
                  if (escapeStep > 0) {
                    a.x = clampMoverX(
                      a.x + escapeDirX * escapeStep,
                      a.radius,
                      preXA,
                      roadLeft,
                      roadRight,
                    );
                  }
                }
              } else if (hasDirectOverlap) {
                // On corrective passes (sepPass > 0), only push out of deep penetration (< 0.72 * minDist)
                // so a barely-touching obstacle never overpowers symmetric mover-vs-mover separation.
                let penU: Asher | null = null;
                let penMinDist = 0;
                let penDepth = 0;
                let penDist = 0;
                for (let ci = 0; ci < cLen; ci += 1) {
                  const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                  const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                  const udx = a.x - u.x;
                  const udy = a.y - u.y;
                  const udSq = udx * udx + udy * udy;
                  // Do not trigger opposite-dirX penU reversal when gliding high over the upper arc
                  // (udy < 0 && -udy >= 0.665 * uMinDist -> clearance >= 0.652 sumR / <34.8% pen even at dx=0),
                  // eliminating sepPass=0 vs sepPass=1 oscillation deadlocks while keeping spitter pen < 35%.
                  if (
                    udSq < (uMinDist * 0.72) * (uMinDist * 0.72) &&
                    !(udy < 0 && -udy >= uMinDist * 0.665)
                  ) {
                    const ud = Math.sqrt(udSq);
                    const depth = uMinDist - ud;
                    if (depth > penDepth) {
                      penDepth = depth;
                      penMinDist = uMinDist;
                      penDist = ud;
                      penU = u;
                    }
                  }
                }
                if (penU !== null) {
                  const pDy = a.y - penU.y;
                  const targetAbsDx = Math.sqrt(Math.max(0, penMinDist * penMinDist - pDy * pDy));
                  const pDx = a.x - penU.x;
                  const escapeDirX = Math.abs(pDx) > 1e-3 ? (pDx > 0 ? 1 : -1) : dirX;
                  const neededDx = Math.min(
                    Math.max(0, targetAbsDx - Math.abs(pDx)),
                    Math.max(0, penMinDist * 0.75 - penDist),
                  );
                  let pushX = Math.min(deepStatStepX, neededDx);
                  // Do not overshoot escape into an opposite-side stationary cluster member at the same Y
                  for (let ci = 0; ci < cLen; ci += 1) {
                    const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                    if (u === penU) continue;
                    const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                    const udy = a.y - u.y;
                    if (Math.abs(udy) < uMinDist && (u.x - a.x) * escapeDirX > 0) {
                      const midGap = Math.max(0, (Math.abs(u.x - a.x) - Math.abs(pDx)) * 0.5);
                      if (midGap < pushX) {
                        pushX = midGap;
                      }
                    }
                  }
                  if (pushX > 0) {
                    a.x = clampMoverX(
                      a.x + escapeDirX * pushX,
                      a.radius,
                      preXA,
                      roadLeft,
                      roadRight,
                    );
                  }
                }
              }

              if (a.y > 0) {
                let worstOverlap = 0;
                let worstMinDist = 0;
                let worstDirY = 0;
                let worstNormalY = 1;
                let worstDx = 0, worstDist = 0, worstCi = -1;
                for (let ci = 0; ci < cLen; ci += 1) {
                  const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                  const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                  const dxAfter = a.x - u.x;
                  const dyAfter = a.y - u.y;
                  const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
                  if (distAfterSq < uMinDist * uMinDist) {
                    const distAfter = Math.sqrt(distAfterSq);
                    const overlapAfter = uMinDist - distAfter;
                    if (overlapAfter > worstOverlap) {
                      worstOverlap = overlapAfter;
                      worstMinDist = uMinDist;
                      worstDirY = dyAfter >= 0 ? 1 : -1;
                      worstNormalY = distAfter > 1e-6 ? Math.abs(dyAfter) / distAfter : 1;
                      worstDx = dxAfter; worstDist = distAfter; worstCi = ci;
                    }
                  }
                }
                if (worstOverlap > 0) {
                  const origAY = a.y;
                  const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
                  const engageMinAY = aWasEngageable
                    ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
                    : Math.min(origAY, 0.01);
                  const minAY = Math.max(preYA, engageMinAY);
                  const maxAY = computeMaxForwardY(a, preYA, origAY, defenseLineY);
                  const onOuterFlank = (dirX < 0 && worstCi === 0 && worstDx < 0) || (dirX > 0 && worstCi === cLen - 1 && worstDx > 0);
                  const shoulderClearing = worstDirY < 0 && !queuedAtLocalGap && onOuterFlank &&
                    ((Math.abs(worstDx) >= worstMinDist * 0.35 && worstDist >= worstMinDist * 0.72) ||
                      (Math.abs(worstDx) >= worstMinDist * 0.55 && worstDist >= worstMinDist * 0.67));
                  if (shoulderClearing && (sepPass === 0 || worstOverlap > worstMinDist * 0.10)) {
                    if (statBrakeExemptScratch[i] === 0) statBrakeExemptScratch[i] = 2;
                    if (sepPass === 0) a.y = clamp(origAY - Math.min(worstOverlap, Math.max(0, origAY - minAY) * 0.65), minAY, maxAY);
                  } else if (worstDirY < 0 && (sepPass === 0 || worstOverlap > worstMinDist * 0.10)) {
                    const headOnTop = worstNormalY > 0.65 || worstOverlap > worstMinDist * 0.12;
                    const pushY = headOnTop
                      ? Math.min(worstOverlap, Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY))
                      : Math.min(MAX_SEPARATION_Y_STEP, worstOverlap * 0.5 * worstNormalY);
                    a.y = clamp(origAY - pushY, minAY, maxAY);
                  } else if (worstDirY > 0 && sepPass === 0) {
                    const pushY = Math.min(MAX_SEPARATION_Y_STEP, worstOverlap * 0.5 * worstNormalY);
                    a.y = clamp(origAY + pushY, minAY, maxAY);
                  }
                  if (!hadDeepOverlap) {
                    for (let ci = 0; ci < cLen; ci += 1) {
                      const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                      const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                      const fdx = a.x - u.x;
                      const fdy = a.y - u.y;
                      if (fdx * fdx + fdy * fdy < (uMinDist * 0.75) * (uMinDist * 0.75)) {
                        hadDeepOverlap = true;
                        break;
                      }
                    }
                  }
                }
              }
            }
          } else {
            // Road-spanning stationary blockade (!canPassLeft && !canPassRight):
            // select nearest passable precomputed gap (zero closures) AND brake/separate direct overlaps
            // so movers queue cleanly above spitters instead of walking straight through their centers.
            const gapOffset = clusterGapOffsetScratch[cIdx]!;
            const gapCount = clusterGapCountScratch[cIdx]!;
            selectBestClusterGapInto(a.x, gapOffset, gapCount, bestGapScratch);
            const bestGapX = bestGapScratch.x;
            const bestClearance = bestGapScratch.clearance;

            if (sepPass === 0) {
              const dxGap = bestGapX - a.x;
              const baseStep = Math.max(a.vy, a.speed) * FIXED_DT;
              const softGapStep =
                movingLen >= 2 ? Math.min(statStepX, Math.max(0.9, baseStep * 1.6)) : statStepX;
              const gapStep = hasDeepDirectOverlap
                ? deepStatStepX
                : hasDirectOverlap
                  ? statStepX
                  : softGapStep;
              const pushX = Math.min(gapStep, Math.abs(dxGap));
              if (pushX > 1e-6) {
                a.x = clampMoverX(
                  a.x + (dxGap > 0 ? pushX : -pushX),
                  a.radius,
                  preXA,
                  roadLeft,
                  roadRight,
                );
              }
            }

            const alignedInGap = Math.abs(a.x - bestGapX) <= 4;
            if (alignedInGap) {
              statBrakeExemptScratch[i] = 1;
            }

            if (hasDirectOverlap) {
              let worstU: Asher | null = null;
              let worstOverlap = 0;
              let worstMinDist = 0;
              for (let ci = 0; ci < cLen; ci += 1) {
                const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
                const uMinDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO;
                const dxAfter = a.x - u.x;
                const dyAfter = a.y - u.y;
                const dSq = dxAfter * dxAfter + dyAfter * dyAfter;
                if (dSq < uMinDist * uMinDist) {
                  const overlap = uMinDist - Math.sqrt(dSq);
                  if (overlap > worstOverlap) {
                    worstOverlap = overlap;
                    worstMinDist = uMinDist;
                    worstU = u;
                  }
                }
              }

              if (worstU !== null) {
                const toGap = bestGapX - worstU.x;
                const outDirX =
                  Math.abs(toGap) > 1e-3
                    ? toGap > 0
                      ? 1
                      : -1
                    : a.x >= worstU.x
                      ? 1
                      : -1;
                const prevDir = statPushDirScratch[i]!;
                statPushDirScratch[i] = prevDir === 0 || prevDir === outDirX ? outDirX : 0;

                const dxAfter = a.x - worstU.x;
                const dyAfter = a.y - worstU.y;
                const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
                const distAfter = Math.sqrt(distAfterSq);
                if (a.y > 0 && distAfterSq < worstMinDist * worstMinDist) {
                  const origAY = a.y;
                  const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
                  const engageMinAY = aWasEngageable
                    ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
                    : Math.min(origAY, 0.01);
                  const minAY = Math.max(preYA, engageMinAY);
                  const maxAY = computeMaxForwardY(a, preYA, origAY, defenseLineY);
                  const allowSqueeze = alignedInGap && bestClearance >= -worstMinDist * 0.35;
                  if (dyAfter < 0 && !allowSqueeze && distAfter < worstMinDist * 0.90) {
                    if (alignedInGap) {
                      // Widest gap on a road-spanning row is tighter than the comfort squeeze band:
                      // slow down on sepPass 0 rather than zeroing forward motion back to preYA.
                      if (sepPass === 0) {
                        const tickStep = Math.max(0, origAY - minAY);
                        const brakeY = Math.min(worstMinDist - distAfter, tickStep * 0.55);
                        a.y = clamp(origAY - brakeY, minAY, maxAY);
                      }
                    } else {
                      const brakeY = Math.min(
                        worstMinDist - distAfter,
                        Math.max(MAX_SEPARATION_Y_STEP * 1.5, origAY - minAY),
                      );
                      a.y = clamp(origAY - brakeY, minAY, maxAY);
                    }
                  } else if (dyAfter >= 0 && sepPass === 0) {
                    const pushY = Math.min(MAX_SEPARATION_Y_STEP, (worstMinDist - distAfter) * 0.5);
                    a.y = clamp(origAY + pushY, origAY, maxAY);
                  }
                  if (!allowSqueeze) {
                    const fdx = a.x - worstU.x;
                    const fdy = a.y - worstU.y;
                    const fDistSq = fdx * fdx + fdy * fdy;
                    if (fDistSq < (worstMinDist * 0.75) * (worstMinDist * 0.75)) {
                      hadDeepOverlap = true;
                    }
                    if (fDistSq < (worstMinDist * 0.64) * (worstMinDist * 0.64)) {
                      hadSevereCrush = true;
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // Step 2: Moving-vs-moving separation over the pre-collected deterministic candidate pairs
    if (pairCount > 0) {
      for (let p = 0; p < pairCount; p += 1) {
        const i = pairAScratch[p]!;
        const j = pairBScratch[p]!;
        const a = movingScratch[i]!;
        const b = movingScratch[j]!;
        const sumR = a.radius + b.radius;
        if (sumR <= 0) {
          continue;
        }
        const minDist = sumR * ASHER_SEPARATION_RATIO;
        const dx = a.x - b.x;
        if (dx >= minDist || dx <= -minDist) {
          continue;
        }
        const dy = a.y - b.y;
        if (dy >= minDist || dy <= -minDist) {
          continue;
        }
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist) {
          continue;
        }
        anyMovingOverlap = true;
        const preXA = movingPreXScratch[i]!;
        const preYA = movingPreYScratch[i]!;

          const aHeavy = a.isBoss;
          const bHeavy = b.isBoss;
          const weightA =
            aHeavy && !bHeavy ? 0 : bHeavy && !aHeavy ? 1 : b.radius / sumR;
          const weightB =
            aHeavy && !bHeavy ? 1 : bHeavy && !aHeavy ? 0 : a.radius / sumR;

          const targetAbsDx = Math.sqrt(Math.max(0, minDist * minDist - dy * dy));
          let dirX: number;
          let neededDx: number;
          if (weightA === 0 && weightB === 1) {
            const dxBA = -dx;
            const canPassLeft = a.x - minDist >= roadLeft + b.radius - 1e-3;
            const canPassRight = a.x + minDist <= roadRight - b.radius + 1e-3;
            let bDirX: number;
            if (!canPassLeft && canPassRight) {
              bDirX = 1;
              neededDx = Math.max(0, targetAbsDx - dxBA);
            } else if (canPassLeft && !canPassRight) {
              bDirX = -1;
              neededDx = Math.max(0, targetAbsDx + dxBA);
            } else {
              bDirX =
                Math.abs(dxBA) > 1e-3
                  ? dxBA > 0
                    ? 1
                    : -1
                  : a.x < midX - 1e-3
                    ? 1
                    : a.x > midX + 1e-3
                      ? -1
                      : (a.id + b.id) % 2 === 0
                        ? 1
                        : -1;
              neededDx = Math.max(0, targetAbsDx - Math.abs(dxBA));
            }
            dirX = -bDirX;
          } else if (weightA === 1 && weightB === 0) {
            const canPassLeft = b.x - minDist >= roadLeft + a.radius - 1e-3;
            const canPassRight = b.x + minDist <= roadRight - a.radius + 1e-3;
            if (!canPassLeft && canPassRight) {
              dirX = 1;
              neededDx = Math.max(0, targetAbsDx - dx);
            } else if (canPassLeft && !canPassRight) {
              dirX = -1;
              neededDx = Math.max(0, targetAbsDx + dx);
            } else {
              dirX =
                Math.abs(dx) > 1e-3
                  ? dx > 0
                    ? 1
                    : -1
                  : b.x < midX - 1e-3
                    ? 1
                    : b.x > midX + 1e-3
                      ? -1
                      : (a.id + b.id) % 2 === 0
                        ? 1
                        : -1;
              neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
            }
          } else {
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
            neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
          }

          const pinA = statPushDirScratch[i]!;
          const pinB = statPushDirScratch[j]!;
          const aBlockedX = pinA !== 0 && (dirX > 0 ? pinA < 0 : pinA > 0);
          const bBlockedX = pinB !== 0 && (dirX > 0 ? pinB > 0 : pinB < 0);
          // R24-2: Recognize road guardrails as immovable lateral boundaries so a spitter-steered
          // mover never deadlocks against a wall-pinned mover that already has an open lane down the rail.
          const aWallBlocked =
            (dirX < 0 && a.x <= roadLeft + a.radius + 0.5) ||
            (dirX > 0 && a.x >= roadRight - a.radius - 0.5);
          const bWallBlocked =
            (dirX > 0 && b.x <= roadLeft + b.radius + 0.5) ||
            (dirX < 0 && b.x >= roadRight - b.radius - 0.5);
          const a2ndRow = stationaryLen > 0 && bWallBlocked && !aWallBlocked && pinA === 0 && approachDirIntentScratch[i] === dirX && approachDirIntentScratch[j] === 0;
          const b2ndRow = stationaryLen > 0 && aWallBlocked && !bWallBlocked && pinB === 0 && approachDirIntentScratch[j] === -dirX && approachDirIntentScratch[i] === 0;
          const abreastForWallMerge = Math.abs(dy) <= minDist * 0.45;
          let aWallMergeRightOfWay =
            abreastForWallMerge && aWallBlocked && !bWallBlocked && pinA === 0 && (bBlockedX || b2ndRow);
          let bWallMergeRightOfWay =
            abreastForWallMerge && bWallBlocked && !aWallBlocked && pinB === 0 && (aBlockedX || a2ndRow);
          // Never shove a spitter-blocked neighbor sideways into a stationary spitter's mid-body
          // or into another mover occupying the escape side; wall-merge right-of-way only applies
          // when neck-and-neck and the escape side is clear.
          if (aWallMergeRightOfWay) {
            aWallMergeRightOfWay = isEscapeSideClear(
              j,
              i,
              b,
              -dirX,
              stationaryLen,
              maxRadius,
              sepGridMarginX,
              sepGridMarginY,
            );
          }
          if (bWallMergeRightOfWay) {
            bWallMergeRightOfWay = isEscapeSideClear(
              i,
              j,
              a,
              dirX,
              stationaryLen,
              maxRadius,
              sepGridMarginX,
              sepGridMarginY,
            );
          }
          const deepOverlap = distSq < (minDist * 0.75) * (minDist * 0.75);
          const severeOverlap = distSq < (minDist * 0.64) * (minDist * 0.64);
          const inSpitterBottleneck =
            statPushDirScratch[i] !== 0 ||
            statPushDirScratch[j] !== 0 ||
            statBrakeExemptScratch[i] !== 0 ||
            statBrakeExemptScratch[j] !== 0;
          let weightAX = weightA;
          let weightBX = weightB;
          if (
            weightAX > 0 &&
            weightBX > 0 &&
            (inSpitterBottleneck ? !severeOverlap : distSq >= (minDist * 0.58) * (minDist * 0.58))
          ) {
            if (aWallMergeRightOfWay) {
              weightAX = 0;
              weightBX = 1;
            } else if (bWallMergeRightOfWay) {
              weightAX = 1;
              weightBX = 0;
            } else if (aBlockedX !== bBlockedX) {
              // Never shove an obstacle-pinned mover back into its flanking stationary spitter;
              // grant a bounded doorway-clearing boost (<= 0.75) only at mild overlap (!deepOverlap)
              // so a spitter-grazing mover's per-unit push (<= 0.75 * 1.95 = 1.46px) stays strictly
              // below a symmetric deep-overlap restoring push (0.5 * 3.51 = 1.755px) and never
              // crushes an adjacent pair below 0.55 sumR.
              if (aBlockedX) {
                weightAX = 0;
                if (!deepOverlap) {
                  weightBX = Math.min(0.75, weightB * 1.5);
                }
              } else {
                if (!deepOverlap) {
                  weightAX = Math.min(0.75, weightA * 1.5);
                }
                weightBX = 0;
              }
            } else if (aBlockedX && bBlockedX) {
              // Break symmetric doorway arching between opposing spitters:
              // front-most mover (larger y, tie-break smaller id) keeps doorway right-of-way.
              const aLeads = a.y > b.y + 0.5 || (Math.abs(a.y - b.y) <= 0.5 && a.id < b.id);
              if (aLeads) {
                weightAX = 0;
                if (!deepOverlap) {
                  weightBX = Math.min(0.75, weightB * 1.5);
                }
              } else {
                if (!deepOverlap) {
                  weightAX = Math.min(0.75, weightA * 1.5);
                }
                weightBX = 0;
              }
            }
          }

          const dist = Math.sqrt(distSq);
          const radialOverlap = minDist - dist;
          const penRatio = minDist > 1e-6 ? radialOverlap / minDist : 1;
          const maxPushX = inSpitterBottleneck
            ? severeOverlap
              ? MAX_SEPARATION_X_STEP * 1.48
              : deepOverlap
                ? MAX_SEPARATION_X_STEP * 1.0
                : MAX_SEPARATION_X_STEP * 0.75
            : distSq < (minDist * 0.58) * (minDist * 0.58)
              ? MAX_SEPARATION_X_STEP * 1.45
              : deepOverlap
                ? MAX_SEPARATION_X_STEP * 1.35
                : MAX_SEPARATION_X_STEP * 0.75;
          // Proportional contact stiffness (Hertzian-like): mild grazes push gently while deep overlaps
          // command strong restoring force, so two 85%-clear neighbors never crush a 3rd unit below 55%.
          const stiffness =
            penRatio >= 0.30 ? 0.90 : penRatio >= 0.18 ? 0.55 : 0.28;
          const overlapScaledDx =
            deepOverlap || Math.abs(dy) <= Math.abs(dx) * 0.75
              ? Math.min(neededDx, radialOverlap * (1 + stiffness))
              : Math.min(neededDx, radialOverlap * stiffness * 2.0);
          const pushX =
            aWallMergeRightOfWay || bWallMergeRightOfWay
              ? Math.min(MAX_SEPARATION_X_STEP * 1.35, neededDx)
              : Math.min(
                  maxPushX,
                  overlapScaledDx * stiffness + (deepOverlap ? radialOverlap * 0.35 : 0),
                );

          if (pushX > 0) {
            const preXB = movingPreXScratch[j]!;
            const curAX = a.x;
            const curBX = b.x;
            const nextAX = curAX + dirX * pushX * weightAX;
            const nextBX = curBX - dirX * pushX * weightBX;
            const clampedAX =
              weightAX > 0
                ? clampMoverXInStationaryCorridor(
                    a,
                    curAX,
                    nextAX,
                    preXA,
                    stationaryLen,
                    roadLeft,
                    roadRight,
                    statMinY,
                    statMaxY,
                    statMaxR,
                  )
                : curAX;
            const clampedBX =
              weightBX > 0
                ? clampMoverXInStationaryCorridor(
                    b,
                    curBX,
                    nextBX,
                    preXB,
                    stationaryLen,
                    roadLeft,
                    roadRight,
                    statMinY,
                    statMaxY,
                    statMaxR,
                  )
                : curBX;
            const absDxPair = Math.abs(dx);
            const aBehindB = b.y - a.y > 4 && b.y - a.y > absDxPair * 0.5;
            const bBehindA = a.y - b.y > 4 && a.y - b.y > absDxPair * 0.5;
            const blockedA = weightAX > 0 && !aBehindB ? nextAX - clampedAX : 0;
            const blockedB = weightBX > 0 && !bBehindA ? nextBX - clampedBX : 0;
            a.x =
              weightAX > 0 && blockedB !== 0
                ? clampMoverXInStationaryCorridor(
                    a,
                    clampedAX,
                    clampedAX - blockedB,
                    preXA,
                    stationaryLen,
                    roadLeft,
                    roadRight,
                    statMinY,
                    statMaxY,
                    statMaxR,
                  )
                : clampedAX;
            b.x =
              weightBX > 0 && blockedA !== 0
                ? clampMoverXInStationaryCorridor(
                    b,
                    clampedBX,
                    clampedBX - blockedA,
                    preXB,
                    stationaryLen,
                    roadLeft,
                    roadRight,
                    statMinY,
                    statMaxY,
                    statMaxR,
                  )
                : clampedBX;
          }

          // Apply Y separation & braking uniformly once both units reach y >= 0,
          // clamping newly-entering units (preY < 0 -> y >= 0) to minY = 0 and enforcing
          // strict FIFO (smaller id = front) in the entry staging band so waiting units at y === 0
          // are never skipped or leapfrogged by younger/faster newcomers.
          if (a.y >= 0 && b.y >= 0) {
            const preYB = movingPreYScratch[j]!;
            const dxAfter = a.x - b.x;
            const dyAfter = a.y - b.y;
            const distAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
            if (distAfterSq < minDist * minDist) {
              const distAfter = Math.sqrt(distAfterSq);
              const overlapAfter = minDist - distAfter;
              const deepAfter = distAfterSq < (minDist * 0.78) * (minDist * 0.78);
              const pushY = Math.min(
                deepAfter ? MAX_SEPARATION_Y_STEP * 1.25 : MAX_SEPARATION_Y_STEP * 0.85,
                overlapAfter * (deepAfter ? 0.6 : 0.35),
              );
              const bothAtEntry =
                preYA <= 2 && preYB <= 2 && Math.abs(dyAfter) < 3.0 && a.id !== b.id;
              const dirY = bothAtEntry
                ? a.id < b.id
                  ? 1
                  : -1
                : Math.abs(dyAfter) > 1e-3
                  ? dyAfter > 0
                    ? 1
                    : -1
                  : a.vy !== b.vy
                    ? a.vy > b.vy
                      ? 1
                      : -1
                    : a.id < b.id
                      ? 1
                      : -1;

              const origAY = a.y;
              const origBY = b.y;
              const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
              const bWasEngageable = origBY + b.radius > TOP_ENGAGE_Y;

              const baseMinAY = preYA < 0 ? 0 : preYA;
              const baseMinBY = preYB < 0 ? 0 : preYB;
              const engageMinAY = aWasEngageable
                ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
                : Math.min(origAY, baseMinAY);
              const engageMinBY = bWasEngageable
                ? Math.min(origBY, Math.max(0.01, TOP_ENGAGE_Y - b.radius + 0.5))
                : Math.min(origBY, baseMinBY);
              const minAY = a.isBoss ? origAY : Math.max(baseMinAY, engageMinAY);
              const minBY = b.isBoss ? origBY : Math.max(baseMinBY, engageMinBY);
              const maxAY = computeMaxForwardY(a, preYA, origAY, defenseLineY);
              const maxBY = computeMaxForwardY(b, preYB, origBY, defenseLineY);

              // Traffic-braking queue yield without forward blockedY catapult:
              // trailing unit brakes cleanly toward preY (0 backward movement) ONLY when closing on the front unit
              // (front displaced less than rear), deeply overlapping, or yielding FIFO at the entry line.
              const dispA = origAY - preYA;
              const dispB = origBY - preYB;
              const severeAfter = distAfterSq < (minDist * 0.72) * (minDist * 0.72);
              const aClosingOrSevere =
                dispA > dispB + 0.02 || severeAfter || (bothAtEntry && dirY < 0);
              const bClosingOrSevere =
                dispB > dispA + 0.02 || severeAfter || (bothAtEntry && dirY > 0);
              const shouldBrake =
                (distAfterSq < (minDist * 0.96) * (minDist * 0.96) &&
                  (deepAfter || Math.abs(dyAfter) >= Math.abs(dxAfter) * 0.25)) ||
                bothAtEntry;
              const aBypassY = !severeAfter && (aWallMergeRightOfWay ||
                (pinA === 0 && (bBlockedX || b2ndRow) && b.archetype !== 'spitter' && dispB <= 0.05 && Math.abs(dxAfter) >= sumR * 0.58));
              const bBypassY = !severeAfter && (bWallMergeRightOfWay ||
                (pinB === 0 && (aBlockedX || a2ndRow) && a.archetype !== 'spitter' && dispA <= 0.05 && Math.abs(dxAfter) >= sumR * 0.58));
              const stepA =
                shouldBrake &&
                dirY < 0 &&
                !a.isBoss &&
                aClosingOrSevere &&
                !aBypassY
                  ? Math.min(overlapAfter, Math.max(pushY * weightA, origAY - minAY))
                  : dirY < 0 && (!aClosingOrSevere || aBypassY)
                    ? 0
                    : pushY * weightA;
              const stepB =
                shouldBrake &&
                dirY > 0 &&
                !b.isBoss &&
                bClosingOrSevere &&
                !bBypassY
                  ? Math.min(overlapAfter, Math.max(pushY * weightB, origBY - minBY))
                  : dirY > 0 && (!bClosingOrSevere || bBypassY)
                    ? 0
                    : pushY * weightB;

              const nextAY = origAY + (dirY < 0 ? -stepA : stepA);
              const nextBY = origBY + (dirY > 0 ? -stepB : stepB);
              a.y = weightA > 0 && !a.isBoss ? clamp(nextAY, minAY, maxAY) : origAY;
              b.y = weightB > 0 && !b.isBoss ? clamp(nextBY, minBY, maxBY) : origBY;
              if (!hadDeepOverlap || !hadSevereCrush) {
                const finalDx = a.x - b.x;
                const finalDy = a.y - b.y;
                const finalDistSq = finalDx * finalDx + finalDy * finalDy;
                if (finalDistSq < (minDist * 0.72) * (minDist * 0.72)) {
                  hadDeepOverlap = true;
                }
                if (finalDistSq < (minDist * 0.64) * (minDist * 0.64)) {
                  hadSevereCrush = true;
                }
              }
            }
          }
      }
    }

    if (!hadDeepOverlap || (sepPass >= 3 && !hadSevereCrush)) {
      break;
    }
  }

  // Step 2b: Alternating-order severe-crush relief pass (< 0.562 trigger -> 0.578 relief).
  // Strictly gated to near-visible/visible pairs (y + r > TOP_ENGAGE_Y - 12) so offscreen spawn-line FIFO
  // is untouched, and no-ops completely unless an actual <0.562 sumR crush exists.
  if (pairCount > 0 && anyMovingOverlap) {
    let hasVisibleCrush = false;
    for (let p = 0; p < pairCount; p += 1) {
      const a = movingScratch[pairAScratch[p]!]!;
      const b = movingScratch[pairBScratch[p]!]!;
      if (a.isBoss || b.isBoss) {
        continue;
      }
      if (a.y + a.radius <= TOP_ENGAGE_Y - 12 || b.y + b.radius <= TOP_ENGAGE_Y - 12) {
        continue;
      }
      const sumR = a.radius + b.radius;
      if (sumR <= 0) continue;
      const trig = sumR * 0.562;
      const dx = a.x - b.x;
      if (dx >= trig || dx <= -trig) continue;
      const dy = a.y - b.y;
      if (dy >= trig || dy <= -trig) continue;
      if (dx * dx + dy * dy < trig * trig) {
        hasVisibleCrush = true;
        break;
      }
    }
    for (let crushPass = 0; hasVisibleCrush && crushPass < 8; crushPass += 1) {
      let anyCrushed = false;
      const rev = (crushPass & 1) !== 0;
      for (let pk = 0; pk < pairCount; pk += 1) {
        const p = rev ? pairCount - 1 - pk : pk;
        const i = pairAScratch[p]!;
        const j = pairBScratch[p]!;
        const a = movingScratch[i]!;
        const b = movingScratch[j]!;
        if (a.isBoss || b.isBoss) {
          continue;
        }
        if (a.y + a.radius <= TOP_ENGAGE_Y - 12 || b.y + b.radius <= TOP_ENGAGE_Y - 12) {
          continue;
        }
        const sumR = a.radius + b.radius;
        if (sumR <= 0) {
          continue;
        }
        const crushMin = sumR * 0.578;
        const dx = a.x - b.x;
        if (dx >= crushMin || dx <= -crushMin) {
          continue;
        }
        const dy = a.y - b.y;
        if (dy >= crushMin || dy <= -crushMin) {
          continue;
        }
        const distSq = dx * dx + dy * dy;
        if (distSq >= crushMin * crushMin) {
          continue;
        }
        anyCrushed = true;
        const preXA = movingPreXScratch[i]!;
        const preXB = movingPreXScratch[j]!;
        const weightA = b.radius / sumR;
        const weightB = a.radius / sumR;
        const preDx = preXA - preXB;
        const dirX =
          Math.abs(dx) > 1e-3
            ? dx > 0
              ? 1
              : -1
            : Math.abs(preDx) > 1e-3
              ? preDx > 0
                ? 1
                : -1
              : (a.id + b.id) % 2 === 0
                ? 1
                : -1;
        const targetAbsDx = Math.sqrt(Math.max(0, crushMin * crushMin - dy * dy));
        const neededDx = Math.max(0, targetAbsDx - Math.abs(dx));
        if (neededDx > 1e-6) {
          const step = Math.min(MAX_SEPARATION_X_STEP * 1.4, neededDx);
          const curAX = a.x;
          const curBX = b.x;
          const nextAX = curAX + dirX * step * weightA;
          const nextBX = curBX - dirX * step * weightB;
          const clampedAX =
            weightA > 0
              ? clampMoverXInStationaryCorridor(
                  a,
                  curAX,
                  nextAX,
                  preXA,
                  stationaryLen,
                  roadLeft,
                  roadRight,
                  statMinY,
                  statMaxY,
                  statMaxR,
                )
              : curAX;
          const clampedBX =
            weightB > 0
              ? clampMoverXInStationaryCorridor(
                  b,
                  curBX,
                  nextBX,
                  preXB,
                  stationaryLen,
                  roadLeft,
                  roadRight,
                  statMinY,
                  statMaxY,
                  statMaxR,
                )
              : curBX;
          const blockedA = weightA > 0 ? nextAX - clampedAX : 0;
          const blockedB = weightB > 0 ? nextBX - clampedBX : 0;
          a.x =
            weightA > 0 && blockedB !== 0
              ? clampMoverXInStationaryCorridor(
                  a,
                  clampedAX,
                  clampedAX - blockedB,
                  preXA,
                  stationaryLen,
                  roadLeft,
                  roadRight,
                  statMinY,
                  statMaxY,
                  statMaxR,
                )
              : clampedAX;
          b.x =
            weightB > 0 && blockedA !== 0
              ? clampMoverXInStationaryCorridor(
                  b,
                  clampedBX,
                  clampedBX - blockedA,
                  preXB,
                  stationaryLen,
                  roadLeft,
                  roadRight,
                  statMinY,
                  statMaxY,
                  statMaxR,
                )
              : clampedBX;
        }
        const dxAfter = a.x - b.x;
        const dyAfter = a.y - b.y;
        const dAfterSq = dxAfter * dxAfter + dyAfter * dyAfter;
        const crushBrakeMin = sumR * 0.558;
        if (dAfterSq < crushBrakeMin * crushBrakeMin) {
          const preYA = movingPreYScratch[i]!;
          const preYB = movingPreYScratch[j]!;
          const overlapY = crushBrakeMin - Math.sqrt(dAfterSq);
          let brakeMover: Asher | null = null;
          let brakePreY = 0;
          if (dyAfter <= 0 && !a.isBoss && weightA > 0) {
            brakeMover = a;
            brakePreY = preYA;
          } else if (dyAfter >= 0 && !b.isBoss && weightB > 0) {
            brakeMover = b;
            brakePreY = preYB;
          }
          if (brakeMover !== null) {
            const origY = brakeMover.y;
            if (origY >= 0) {
              const baseMinY = brakePreY < 0 ? 0 : brakePreY;
              const engageMinY =
                origY + brakeMover.radius > TOP_ENGAGE_Y
                  ? Math.min(origY, Math.max(0.01, TOP_ENGAGE_Y - brakeMover.radius + 0.5))
                  : Math.min(origY, baseMinY);
              let minY = Math.max(baseMinY, engageMinY);
              if (origY > minY) {
                const candY = Math.max(minY, origY - overlapY);
                if (
                  stationaryLen > 0 &&
                  candY - (brakeMover.radius + statMaxR) * 0.675 <= statMaxY
                ) {
                  for (let si = 0; si < stationaryLen; si += 1) {
                    const u = stationaryScratch[si]!;
                    if (u.y < origY) {
                      const safeR = (brakeMover.radius + u.radius) * 0.67;
                      const sdx = brakeMover.x - u.x;
                      if (Math.abs(sdx) < safeR) {
                        minY = Math.max(
                          minY,
                          Math.min(origY, u.y + Math.sqrt(Math.max(0, safeR * safeR - sdx * sdx))),
                        );
                      }
                    }
                  }
                }
                brakeMover.y = Math.min(origY, Math.max(minY, candY));
              }
            }
          }
        }
      }
      if (!anyCrushed) {
        break;
      }
    }
  }

  // Step 3: Single post-pass front-to-back (descending y, tie-break ascending id) traffic brake sweep.
  // Only runs when moving overlaps or stationary obstacles exist, propagating queue braking cleanly
  // back through arbitrarily deep columns without ever moving any unit backward below preY.
  if (movingLen >= 2 && (anyMovingOverlap || stationaryLen > 0)) {
    for (let i = 0; i < movingLen; i += 1) {
      movingOrderScratch[i] = i;
    }

    for (let oi = 1; oi < movingLen; oi += 1) {
      const keyIdx = movingOrderScratch[oi]!;
      const keyA = movingScratch[keyIdx]!;
      const keyAtEntry = keyA.y <= 3.0;
      let k = oi - 1;
      while (k >= 0) {
        const prevIdx = movingOrderScratch[k]!;
        const prevA = movingScratch[prevIdx]!;
        const prevAtEntry = prevA.y <= 3.0;
        const keyBeforePrev =
          prevAtEntry && keyAtEntry
            ? keyA.id < prevA.id
            : prevA.y < keyA.y || (prevA.y === keyA.y && prevA.id > keyA.id);
        if (keyBeforePrev) {
          movingOrderScratch[k + 1] = prevIdx;
          k -= 1;
        } else {
          break;
        }
      }
      movingOrderScratch[k + 1] = keyIdx;
    }

    // Reuse gridHead/gridNext already built before sepPass (with +marginX/Y coverage) — zero extra grid rebuild!
    const brakeSearchMarginX = (MAX_TICK_LATERAL_STEP + BOSS_PARTING_MAX_STEP_X) * 2 + 1;
    const brakeSearchMarginY = 6;
    for (let oi = 0; oi < movingLen; oi += 1) {
      const i = movingOrderScratch[oi]!;
      const a = movingScratch[i]!;
      if (a.isBoss || a.y <= 0) {
        continue;
      }
      const preYA = movingPreYScratch[i]!;
      const origAY = a.y;
      const baseMinAY = preYA < 0 ? 0 : preYA;
      const aWasEngageable = origAY + a.radius > TOP_ENGAGE_Y;
      const engageMinAY = aWasEngageable
        ? Math.min(origAY, Math.max(0.01, TOP_ENGAGE_Y - a.radius + 0.5))
        : Math.min(origAY, baseMinAY);
      const minAY = Math.max(baseMinAY, engageMinAY);
      if (a.y <= minAY + 1e-6) {
        continue;
      }

      const statExempt = statBrakeExemptScratch[i]!;
      if (stationaryLen > 0 && statExempt !== 1) {
        const statReqRatio = statExempt === 2 ? 0.665 : 0.90;
        const groupIdx = moverRadiusGroupScratch[i]!;
        if (groupIdx >= 0) {
          const cStart = groupClusterStartScratch[groupIdx]!;
          const cEnd = groupClusterEndScratch[groupIdx]!;
          for (let cIdx = cStart; cIdx < cEnd; cIdx += 1) {
            const cOffset = clusterMemberOffsetScratch[cIdx]!;
            const cLen = clusterMemberLenScratch[cIdx]!;
            for (let ci = 0; ci < cLen; ci += 1) {
              const u = stationaryScratch[clusterMembersScratch[cOffset + ci]!]!;
              if (u.y <= a.y) {
                continue;
              }
              const reqDist = (a.radius + u.radius) * ASHER_SEPARATION_RATIO * statReqRatio;
              const dx = a.x - u.x;
              if (dx >= reqDist || dx <= -reqDist) {
                continue;
              }
              const dy = a.y - u.y;
              if (dx * dx + dy * dy < reqDist * reqDist) {
                const safeY = u.y - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
                if (safeY < a.y) {
                  a.y = Math.max(minAY, safeY);
                  if (a.y <= minAY + 1e-6) {
                    break;
                  }
                }
              }
            }
            if (a.y <= minAY + 1e-6) {
              break;
            }
          }
        }
      }

      if (a.y <= minAY + 1e-6) {
        continue;
      }

      const searchDistX = (a.radius + maxRadius) * ASHER_SEPARATION_RATIO + brakeSearchMarginX;
      const searchDistY = (a.radius + maxRadius) * ASHER_SEPARATION_RATIO + brakeSearchMarginY;
      const cMinX = gridCellX(a.x - searchDistX);
      const cMaxX = gridCellX(a.x + searchDistX);
      const cMinY = gridCellY(a.y - brakeSearchMarginY);
      const cMaxY = gridCellY(a.y + searchDistY);
      for (let cy = cMinY; cy <= cMaxY; cy += 1) {
        const rowOffset = cy * GRID_COLS;
        for (let cx = cMinX; cx <= cMaxX; cx += 1) {
          let j = gridHead[rowOffset + cx]!;
          while (j !== -1) {
            if (j !== i) {
              const b = movingScratch[j]!;
              const preYB = movingPreYScratch[j]!;
              const leadY = b.y - a.y;
              const youngerMustYieldAtEntry =
                preYA <= 2 && preYB <= 2 && a.id > b.id && leadY > -3.0;
              if (leadY > 0.25 || youngerMustYieldAtEntry) {
                const reqDist = (a.radius + b.radius) * ASHER_SEPARATION_RATIO * 0.94;
                const dx = a.x - b.x;
                if (dx < reqDist && dx > -reqDist) {
                  const absDx = dx < 0 ? -dx : dx;
                  const distSq = dx * dx + leadY * leadY;
                  if (youngerMustYieldAtEntry) {
                    if (distSq < reqDist * reqDist) {
                      a.y = minAY;
                      break;
                    }
                  } else {
                    const isDeeplyOverlapping = distSq < (reqDist * 0.74) * (reqDist * 0.74);
                    const dispA = a.y - preYA;
                    const dispB = b.y - preYB;
                    const isClosingOrDeep = dispA > dispB + 0.02 || isDeeplyOverlapping;
                    const isActuallyAhead = leadY >= absDx * 0.28 || isDeeplyOverlapping;
                    const newerLeapfrogAtEntry =
                      preYA <= 2 && preYB <= 2 && leadY < 3.0 && b.id > a.id;
                    const aWallPinLeft = a.x <= roadLeft + a.radius + 0.5;
                    const aWallPinRight = a.x >= roadRight - a.radius - 0.5;
                    const bPin = statPushDirScratch[j]!;
                    const bAway = aWallPinLeft ? 1 : -1;
                    const b2ndRow = stationaryLen > 0 && (aWallPinLeft || aWallPinRight) && dx * bAway < 0 && bPin === 0 && approachDirIntentScratch[j] === bAway && approachDirIntentScratch[i] === 0;
                    let wallMergeBypass =
                      !isDeeplyOverlapping &&
                      statPushDirScratch[i] === 0 &&
                      ((leadY <= reqDist * 0.45 &&
                        ((aWallPinLeft && (bPin === -1 || b2ndRow)) || (aWallPinRight && (bPin === 1 || b2ndRow)))) ||
                        (b.archetype !== 'spitter' && dispB <= 0.05 && ((bPin !== 0 && dx * bPin > 0) || b2ndRow) &&
                          absDx >= (a.radius + b.radius) * 0.58));
                    if (wallMergeBypass && stationaryLen > 0) {
                      const bEscapeDir = bPin !== 0 ? -bPin : bAway;
                      for (let si = 0; si < stationaryLen; si += 1) {
                        const u = stationaryScratch[si]!;
                        const uMinDist = (b.radius + u.radius) * ASHER_SEPARATION_RATIO;
                        if (
                          Math.abs(b.y - u.y) < uMinDist * 0.67 &&
                          (u.x - b.x) * bEscapeDir > -2 &&
                          Math.abs(u.x - b.x) < uMinDist + 4
                        ) {
                          wallMergeBypass = false;
                          break;
                        }
                      }
                    }
                    if (
                      distSq < reqDist * reqDist &&
                      isClosingOrDeep &&
                      isActuallyAhead &&
                      !newerLeapfrogAtEntry &&
                      !wallMergeBypass
                    ) {
                      const safeY = b.y - Math.sqrt(Math.max(0, reqDist * reqDist - dx * dx));
                      if (safeY < a.y) {
                        a.y = Math.max(minAY, safeY);
                        if (a.y <= minAY + 1e-6) {
                          break;
                        }
                      }
                    }
                  }
                }
              }
            }
            j = gridNext[j]!;
          }
          if (a.y <= minAY + 1e-6) {
            break;
          }
        }
        if (a.y <= minAY + 1e-6) {
          break;
        }
      }
    }
  }

  movingScratch.length = 0;
  stationaryScratch.length = 0;
}

function consumeDeferredHeatRefundsInAsherStep(state: SimState, rawHeatAdd: number): number {
  let netHeat = rawHeatAdd;
  if (netHeat <= 0) {
    return 0;
  }
  if (pendingHeatRefundRemainderScratch > 0) {
    const used = Math.min(netHeat, pendingHeatRefundRemainderScratch);
    netHeat = Math.max(0, netHeat - used);
    pendingHeatRefundRemainderScratch = Math.max(0, pendingHeatRefundRemainderScratch - used);
  }
  if (netHeat > 0 && !state.turret.overheated && pendingKillVentRemainderScratch > 0) {
    const maxHeat = sanitizeFinite(
      state.turret.spec.maxHeat,
      DEFAULT_TURRET_SPEC.maxHeat,
      0,
      1_000_000,
    );
    if (maxHeat > 0) {
      const maxPerSec = sanitizeFinite(
        state.cardMods.killHeatRefundMaxPerSec,
        0,
        0,
        1_000_000,
      );
      const availableBudget =
        maxPerSec > 0
          ? sanitizeFinite(state.cardMods.killHeatRefundBudget, 0, 0, maxPerSec)
          : Number.POSITIVE_INFINITY;
      const deferredKillVent = Math.min(
        netHeat,
        pendingKillVentRemainderScratch,
        availableBudget,
      );
      if (deferredKillVent > 0) {
        netHeat = Math.max(0, netHeat - deferredKillVent);
        pendingKillVentRemainderScratch = Math.max(
          0,
          pendingKillVentRemainderScratch - deferredKillVent,
        );
        if (maxPerSec > 0) {
          state.cardMods.killHeatRefundBudget = Math.max(
            0,
            availableBudget - deferredKillVent,
          );
        }
      }
    }
  }
  return netHeat;
}

function applyTurretHeatFlare(
  state: SimState,
  heatAdd: number,
  events: SimEvent[],
): void {
  if (state.hp <= 0 || state.phase === 'defeat') {
    return;
  }
  let safeHeatAdd = sanitizeFinite(heatAdd, 0, 0, 1_000_000);
  if (safeHeatAdd <= 0) {
    return;
  }
  const turret = state.turret;
  if (turret.overheated) {
    return;
  }
  if (deferKillVentInAsherStep) {
    safeHeatAdd = consumeDeferredHeatRefundsInAsherStep(state, safeHeatAdd);
    if (safeHeatAdd <= 0) {
      return;
    }
  }
  const maxHeat = sanitizeFinite(
    turret.spec.maxHeat,
    DEFAULT_TURRET_SPEC.maxHeat,
    0,
    1_000_000,
  );
  if (maxHeat <= 0) {
    return;
  }
  const prevHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
  turret.heat = Math.min(maxHeat, prevHeat + safeHeatAdd);
  if (turret.heat >= maxHeat) {
    enterTurretOverheat(state, events);
  }
  syncTurretThrottleDerived(turret);
}

function applyRangedBarrageDamage(
  state: SimState,
  source: Asher,
  rawDamage: number,
  events: SimEvent[],
): void {
  const safeBase = sanitizeFinite(rawDamage, 0, 0, 1_000_000);
  if (safeBase <= 0) {
    return;
  }
  const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
  const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
  const effectiveBreachMult = breachMult * incomingMult;
  const damage =
    effectiveBreachMult === 1 ? safeBase : Math.round(safeBase * effectiveBreachMult);
  if (damage <= 0) {
    return;
  }
  const attackResult = resolveEnemyAttackOnTurret(state, source, damage, false, events, 'barrage');
  if (deferKillVentInAsherStep && attackResult.unspentHeatRefund > 0) {
    pendingHeatRefundRemainderScratch += attackResult.unspentHeatRefund;
  }
}

const TIDEBRINGER_SUMMON_HELPERS: TidebringerSummonHelpers = {
  beginPlacementBatch: beginPlacementGridBatch,
  recordPlacedAsher: recordPlacedAsherInGrid,
  endPlacementBatch: endPlacementGridBatch,
  findBestLateralX: findBestLateralXForPlacement,
  minClearanceToAshers: minClearanceForPlacement,
  registerAuraEmitter: registerAuraEmitterIfActive,
};

const TIDEBRINGER_ABILITY_CALLBACKS: TidebringerAbilityCallbacks = {
  applyTurretHeatFlare,
  applyRangedBarrageDamage,
  summonHelpers: TIDEBRINGER_SUMMON_HELPERS,
};

function steerAshersOutOfBossCorridor(state: SimState): void {
  if (!isBossCorridorActive(state)) {
    return;
  }

  const roadLeft = state.world.roadLeft;
  const roadRight = state.world.roadRight;
  const centerX = (roadLeft + roadRight) * 0.5;
  const ashers = state.ashers;

  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i]!;
    if (
      asher.isBoss ||
      asher.hp <= 0 ||
      !(asher.vy > 0 || (asher.vy === 0 && asher.speed > 0 && (asher.stopRange ?? 0) > 0)) ||
      !(asher.y < BOSS_PARTING_MAX_Y)
    ) {
      continue;
    }
    const clearance = BOSS_CORRIDOR_HALF_WIDTH + asher.radius;
    const dx = asher.x - centerX;
    const absDx = Math.abs(dx);
    if (absDx >= clearance) {
      continue;
    }
    const dir =
      dx < 0 ? -1 : dx > 0 ? 1 : asher.id % 2 === 0 ? -1 : 1;
    const needed = clearance - absDx;
    const step = needed < BOSS_PARTING_MAX_STEP_X ? needed : BOSS_PARTING_MAX_STEP_X;
    asher.x = clampRoadX(asher.x + dir * step, asher.radius, roadLeft, roadRight);
  }
}

function isCounterSalvoTargetInRange(
  state: SimState,
  target: Asher,
  specRange: number,
): boolean {
  const pastDefenseLine = target.isBoss
    ? target.y > state.world.defenseLineY + 1e-6
    : target.y >= state.world.defenseLineY;
  if (
    target.hp <= 0 ||
    isAsherInvulnerable(target) ||
    isSameTickOffspringId(target.id) ||
    target.y + target.radius <= TOP_ENGAGE_Y ||
    pastDefenseLine
  ) {
    return false;
  }
  if (specRange <= 0) {
    return true;
  }
  const turret = state.turret;
  return Math.hypot(target.x - turret.x, target.y - turret.y) <= specRange + 1e-6;
}

function applyCounterSalvoImpact(
  state: SimState,
  hitTarget: Asher,
  prePenaltyBaseDmg: number,
  isDirect: boolean,
  shotAngle: number,
  events: SimEvent[],
): void {
  const ctx = counterSalvoCtxScratch;
  let dmg = prePenaltyBaseDmg;
  let extraCrit = 0;

  if (isDirect) {
    if (ctx.ricochetBounces > 0) {
      dmg *= ctx.ricochetDirectMult;
    }
    dmg *= ctx.snareDirectDamageMult;
    if (
      ctx.healthyMult !== 1 &&
      hitTarget.maxHp > 0 &&
      hitTarget.hp / hitTarget.maxHp > ctx.healthyThreshold
    ) {
      dmg *= ctx.healthyMult;
    }
  }

  if (ctx.snareActive) {
    hitTarget.snareTicksLeft = Math.max(
      hitTarget.snareTicksLeft ?? 0,
      ctx.snareDurationTicks,
    );
    hitTarget.snareSpeedMult = ctx.snareSlowSpeedMult;
  }

  if (ctx.longRangeActive) {
    const turret = state.turret;
    const distRoad =
      Math.hypot(hitTarget.x - turret.x, hitTarget.y - turret.y) / ROAD_TO_WORLD_SCALE;
    if (distRoad > ctx.longRangeFarThreshold) {
      dmg *= ctx.longRangeFarDamageMult;
      extraCrit += ctx.longRangeFarCritBonus;
    } else if (distRoad < ctx.longRangeNearThreshold) {
      dmg *= ctx.longRangeNearDamageMult;
    }
  }

  fillEffectiveCritStats(state);
  const totalCritChance = clamp(critStatsScratch.critChance + extraCrit, 0, 1);
  const isCrit = nextFloat(state) < totalCritChance;
  if (isCrit) {
    dmg *= critStatsScratch.critMultiplier;
  }

  const app = damageAppScratch[0]!;
  app.rawDamage = dmg;
  app.armorShred = ctx.activeArmorShred;
  app.hitX = hitTarget.x;
  app.hitY = hitTarget.y;
  app.angle = shotAngle;
  app.isCrit = isCrit;
  app.piercedCount = 0;
  app.shrapnelDepth = undefined;
  app.fromOverheatBlast = undefined;
  app.isDot = undefined;
  app.isCounterSalvo = true;
  applyDamageToAsher(state, hitTarget, app, events);

  if (
    hitTarget.hp > 0 &&
    ctx.counterKb > 0 &&
    !isAsherInvulnerable(hitTarget) &&
    !isHeatRangedChargingBraced(hitTarget, state.world.defenseLineY)
  ) {
    const kbResist = clamp(sanitizeFinite(hitTarget.kbResist ?? 0, 0, 0, 1), 0, 1);
    const effectivePush = ctx.counterKb * (1 - kbResist);
    if (effectivePush > 0) {
      let merged = false;
      for (let ki = 0; ki < counterSalvoKbCount; ki += 1) {
        const existing = counterSalvoKbScratch[ki]!;
        if (existing.asher.id === hitTarget.id) {
          existing.push += effectivePush;
          merged = true;
          break;
        }
      }
      if (!merged) {
        let entry = counterSalvoKbScratch[counterSalvoKbCount];
        if (entry === undefined) {
          entry = {
            asher: hitTarget,
            originalY: hitTarget.y,
            push: effectivePush,
          };
          counterSalvoKbScratch.push(entry);
        } else {
          entry.asher = hitTarget;
          entry.originalY = hitTarget.y;
          entry.push = effectivePush;
        }
        counterSalvoKbCount += 1;
      }
    }
  }
}

function triggerHitCounterSalvo(
  state: SimState,
  attacker: Asher,
  isMeleeBreach: boolean,
  events: SimEvent[],
  cardPoolOverride?: readonly UpgradeCardDef[],
): number {
  if (state.hp <= 0 || state.phase === 'defeat') {
    return 0;
  }
  const cm = state.cardMods;
  const counterShots = Math.trunc(sanitizeFinite(cm.counterSalvoShots, 0, 0, 20));
  const heatRefund = sanitizeFinite(cm.counterSalvoHeatRefund, 0, 0, 1_000_000);
  const fireStaggerSec = sanitizeFinite(cm.counterSalvoFireStaggerSec, 0, 0, 60);
  if (counterShots <= 0 && heatRefund <= 0 && fireStaggerSec <= 0) {
    return 0;
  }

  const counterCooldownSec = sanitizeFinite(cm.counterSalvoCooldownSec, 0, 0, 600);
  const curSalvoCdTicks = Math.trunc(
    sanitizeFinite(cm.counterSalvoCooldownTicks, 0, 0, 1_000_000),
  );
  if (counterCooldownSec > 0 && curSalvoCdTicks > 0) {
    return 0;
  }
  if (counterCooldownSec > 0) {
    cm.counterSalvoCooldownTicks = Math.max(1, Math.round(counterCooldownSec * TICK_RATE));
  }
  const counterDamageMult = sanitizeFinite(cm.counterSalvoDamageMult, 1, 0, 100);

  const turret = state.turret;
  const spec = turret.spec;
  const wasNotOverheated = !turret.overheated;
  let unspentHeatRefund = 0;

  if (wasNotOverheated && heatRefund > 0) {
    const curHeat = sanitizeFinite(turret.heat, 0, 0, 1_000_000);
    const nextHeat = Math.max(0, curHeat - heatRefund);
    const appliedRefund = curHeat - nextHeat;
    unspentHeatRefund = Math.max(0, heatRefund - appliedRefund);
    turret.heat = nextHeat;
    syncTurretThrottleDerived(turret);
  }

  if (counterShots > 0) {
    const specRange = sanitizeFinite(spec.range ?? 0, 0, 0, 100_000);

    let target: Asher | null = null;
    const attackerStillOnField =
      (!isMeleeBreach || attacker.isBoss) &&
      attacker.selfDestructOnAttack !== true &&
      attacker.hp > 0;
    if (attackerStillOnField) {
      if (isCounterSalvoTargetInRange(state, attacker, specRange)) {
        target = attacker;
      }
    } else {
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let i = 0; i < state.ashers.length; i += 1) {
        const cand = state.ashers[i]!;
        if (cand.id === attacker.id || !isCounterSalvoTargetInRange(state, cand, specRange)) {
          continue;
        }
        const dx = cand.x - turret.x;
        const dy = cand.y - turret.y;
        const distSq = dx * dx + dy * dy;
        if (
          distSq < bestDistSq ||
          (distSq === bestDistSq && target !== null && cand.id < target.id)
        ) {
          bestDistSq = distSq;
          target = cand;
        }
      }
    }

    if (target !== null) {
      const activeDamageMult = 1 + sanitizeFinite(cm.activeTideDamageBonus, 0, 0, 100);
      const tuningDamageMult = 1 + sanitizeFinite(cm.tuningDamageBonus, 0, 0, 100);
      const activeArmorShred = clamp(
        sanitizeFinite(cm.baseArmorShred, 0, 0, 1) +
          sanitizeFinite(cm.activeTideArmorShredBonus, 0, 0, 1),
        0,
        1,
      );
      const ricochetBounces = Math.max(
        0,
        Math.trunc(sanitizeFinite(cm.ricochetBounces, 0, 0, 100)),
      );
      const ricochetDirectMult = sanitizeFinite(cm.ricochetDirectDamageMult, 1, 0, 100);
      const ricochetBouncedMult = sanitizeFinite(cm.ricochetBouncedDamageMult, 1, 0, 100);
      const ricochetWorldRadius =
        sanitizeFinite(cm.ricochetSearchRadius, 0, 0, 10_000) * RICOCHET_SEARCH_SCALE;
      const ricochetMaxDistSq = ricochetWorldRadius * ricochetWorldRadius;

      const snareDirectDamageMult = sanitizeFinite(cm.snareDirectDamageMult, 1, 0, 100);
      const snareSlowSpeedMult = clamp(
        sanitizeFinite(cm.snareSlowSpeedMult, 1, 0.01, 1),
        0.01,
        1,
      );
      const snareDurationTicks = Math.max(
        0,
        Math.round(sanitizeFinite(cm.snareDurationSec, 0, 0, 1_000) * TICK_RATE),
      );
      const snareActive = snareDurationTicks > 0 && snareSlowSpeedMult < 1;
      const snareKnockbackMult = sanitizeFinite(cm.snareKnockbackMult, 1, 0, 100);

      const healthyThreshold = clamp(
        sanitizeFinite(cm.corpseHealthyThreshold, 1, 0, 1),
        0,
        1,
      );
      const healthyMult = sanitizeFinite(cm.corpseHealthyDamageMult, 1, 0, 100);

      const longRangeFarThreshold = sanitizeFinite(cm.longRangeFarThreshold, 0, 0, 10_000);
      const longRangeFarDamageMult = sanitizeFinite(cm.longRangeFarDamageMult, 1, 0, 100);
      const longRangeFarCritBonus = clamp(
        sanitizeFinite(cm.longRangeFarCritBonus, 0, 0, 1),
        0,
        1,
      );
      const longRangeNearThreshold = sanitizeFinite(cm.longRangeNearThreshold, 0, 0, 10_000);
      const longRangeNearDamageMult = sanitizeFinite(cm.longRangeNearDamageMult, 1, 0, 100);
      const longRangeActive =
        longRangeFarDamageMult !== 1 ||
        longRangeFarCritBonus > 0 ||
        longRangeNearDamageMult !== 1;

      const specOptimalRange = sanitizeFinite(spec.optimalRangeMax ?? 0, 0, 0, 100_000);
      const specFarMult = sanitizeFinite(spec.farRangeDamageMult ?? 1, 1, 0, 10);
      const splitMods = computeSplitProjectileMods(state, cardPoolOverride);
      const counterKb =
        sanitizeFinite(spec.knockback ?? 0, 0, 0, 10_000) *
        splitMods.damageMult *
        snareKnockbackMult;

      const ctx = counterSalvoCtxScratch;
      ctx.activeArmorShred = activeArmorShred;
      ctx.ricochetBounces = ricochetBounces;
      ctx.ricochetDirectMult = ricochetDirectMult;
      ctx.snareDirectDamageMult = snareDirectDamageMult;
      ctx.snareSlowSpeedMult = snareSlowSpeedMult;
      ctx.snareDurationTicks = snareDurationTicks;
      ctx.snareActive = snareActive;
      ctx.healthyThreshold = healthyThreshold;
      ctx.healthyMult = healthyMult;
      ctx.longRangeFarThreshold = longRangeFarThreshold;
      ctx.longRangeFarDamageMult = longRangeFarDamageMult;
      ctx.longRangeFarCritBonus = longRangeFarCritBonus;
      ctx.longRangeNearThreshold = longRangeNearThreshold;
      ctx.longRangeNearDamageMult = longRangeNearDamageMult;
      ctx.longRangeActive = longRangeActive;
      ctx.counterKb = counterKb;

      const acquiredAuras = collectActiveAuraEmitters(state);
      try {
        for (let cs = 0; cs < counterShots; cs += 1) {
          if (target.hp <= 0 || isAsherInvulnerable(target)) {
            break;
          }
          // Counter shot counts as firing and resets hold-fire field repair timer
          state.tideState.hasFiredInTide = true;
          cm.fieldRepairHoldTicks = 0;

          const dx = target.x - turret.x;
          const dy = target.y - turret.y;
          const dist = Math.hypot(dx, dy);
          let distMult = 1;
          if (
            specRange > 0 &&
            specFarMult < 1 &&
            specOptimalRange < specRange &&
            dist > specOptimalRange
          ) {
            const span = specRange - specOptimalRange;
            const t = span > 0 ? clamp((dist - specOptimalRange) / span, 0, 1) : 1;
            distMult = 1 - t * (1 - specFarMult);
          }
          const counterBaseDmg =
            sanitizeFinite(spec.damage, DEFAULT_TURRET_SPEC.damage, 0, 1_000_000_000) *
            tuningDamageMult *
            distMult *
            activeDamageMult *
            counterDamageMult;
          const shotAngle = dist > 1e-6 ? Math.atan2(dy, dx) : -Math.PI / 2;

          applyCounterSalvoImpact(state, target, counterBaseDmg, true, shotAngle, events);

          if (ricochetBounces > 0 && ricochetWorldRadius > 0) {
            counterSalvoVisitedScratch.length = 0;
            counterSalvoVisitedScratch.push(target.id);
            let curSource = target;
            for (let hop = 0; hop < ricochetBounces; hop += 1) {
              let nextTarget: Asher | null = null;
              let bestDistSq = Number.POSITIVE_INFINITY;
              for (let ai = 0; ai < state.ashers.length; ai += 1) {
                const other = state.ashers[ai]!;
                const otherPastDefenseLine = other.isBoss
                  ? other.y > state.world.defenseLineY + 1e-6
                  : other.y >= state.world.defenseLineY;
                if (
                  other.hp <= 0 ||
                  isAsherInvulnerable(other) ||
                  isSameTickOffspringId(other.id) ||
                  other.y + other.radius <= TOP_ENGAGE_Y ||
                  otherPastDefenseLine ||
                  hasHitId(counterSalvoVisitedScratch, other.id)
                ) {
                  continue;
                }
                const rdx = other.x - curSource.x;
                const rdy = other.y - curSource.y;
                const rDistSq = rdx * rdx + rdy * rdy;
                if (rDistSq <= ricochetMaxDistSq) {
                  if (
                    rDistSq < bestDistSq ||
                    (rDistSq === bestDistSq && nextTarget !== null && other.id < nextTarget.id)
                  ) {
                    bestDistSq = rDistSq;
                    nextTarget = other;
                  }
                }
              }
              if (nextTarget === null) {
                break;
              }
              counterSalvoVisitedScratch.push(nextTarget.id);
              const bdx = nextTarget.x - curSource.x;
              const bdy = nextTarget.y - curSource.y;
              const bounceAngle =
                bdx * bdx + bdy * bdy > 1e-9 ? Math.atan2(bdy, bdx) : shotAngle;
              applyCounterSalvoImpact(
                state,
                nextTarget,
                counterBaseDmg * ricochetBouncedMult,
                false,
                bounceAngle,
                events,
              );
              curSource = nextTarget;
            }
          }
        }
      } finally {
        counterSalvoVisitedScratch.length = 0;
        releaseActiveAuraEmitters(acquiredAuras);
      }
    }
  }

  if (wasNotOverheated && fireStaggerSec > 0) {
    const tierSpec = getThrottleTierSpec(turret.throttleTier);
    const baseFireRate = sanitizeFinite(
      spec.fireRate,
      DEFAULT_TURRET_SPEC.fireRate,
      0.01,
      1_000,
    );
    const safeMaxHp = sanitizeFinite(state.maxHp, DEFAULT_MAX_HP, 1, 1_000_000_000);
    const safeHp = sanitizeFinite(state.hp, safeMaxHp, 0, safeMaxHp);
    const missingTenPct = clamp(((safeMaxHp - safeHp) / safeMaxHp) * 10, 0, 10);
    const tuningFireRateMult = 1 + sanitizeFinite(cm.tuningFireRateBonus, 0, 0, 100);
    const effectiveFireRateNow = sanitizeFinite(
      baseFireRate *
        tierSpec.fireRateMult *
        tuningFireRateMult *
        (1 + missingTenPct * sanitizeFinite(cm.missingHpFireRatePer10Pct, 0, 0, 100)),
      baseFireRate,
      0.01,
      1_000,
    );
    const currentShotInterval = 1 / Math.max(0.05, effectiveFireRateNow);
    const staggerCap = currentShotInterval + fireStaggerSec;
    const curCd = sanitizeFinite(turret.fireCooldown, 0, 0, 1_000);
    turret.fireCooldown = Math.min(Math.max(curCd, staggerCap), curCd + fireStaggerSec);
  }
  return unspentHeatRefund;
}

const enemyAttackResultScratch: {
  blockedByAegis: boolean;
  hullDamaged: boolean;
  unspentHeatRefund: number;
} = {
  blockedByAegis: false,
  hullDamaged: false,
  unspentHeatRefund: 0,
};

function resolveEnemyAttackOnTurret(
  state: SimState,
  attacker: Asher,
  rawDamage: number,
  isMeleeBreach: boolean,
  events: SimEvent[],
  attackKind?: 'breach' | 'melee' | 'spit' | 'barrage',
  cardPoolOverride?: readonly UpgradeCardDef[],
): {
  readonly blockedByAegis: boolean;
  readonly hullDamaged: boolean;
  readonly unspentHeatRefund: number;
} {
  const out = enemyAttackResultScratch;
  if (state.hp <= 0 || state.phase === 'defeat') {
    out.blockedByAegis = false;
    out.hullDamaged = false;
    out.unspentHeatRefund = 0;
    return out;
  }

  const cm = state.cardMods;
  const aegisTicks = getAegisRechargeTicks(state);
  const safeRawDamage = sanitizeFinite(rawDamage, 0, 0, 1_000_000_000);

  if (safeRawDamage > 0 && aegisTicks > 0 && cm.aegisReady) {
    cm.aegisReady = false;
    cm.aegisCooldownTicks = aegisTicks;
    // Emit blockedByAegis event for self-destruct breaches (#10) and #8 scorch-hexer ranged spits
    // (preserving the ember-spitter zero-event invariant in rule-cards-batch2.test.ts).
    if (
      attacker.selfDestructOnAttack === true ||
      (attackKind === 'spit' && attacker.kind === 'scorch-hexer')
    ) {
      events.push({
        type: 'turret_hit',
        tick: state.tick,
        targetId: attacker.id,
        damage: 0,
        remainingHp: state.hp,
        sourceX: attacker.x,
        sourceY: attacker.y,
        ...(attackKind !== undefined ? { attackKind } : {}),
        blockedByAegis: true,
      });
    }
    out.blockedByAegis = true;
    out.hullDamaged = false;
    out.unspentHeatRefund = 0;
    return out;
  }

  if (safeRawDamage > 0 && aegisTicks > 0) {
    cm.aegisCooldownTicks = aegisTicks;
  }

  let remainingDmg = safeRawDamage;
  if (remainingDmg > 0 && cm.ventBarrierHp > 0) {
    const curBarrier = sanitizeFinite(cm.ventBarrierHp, 0, 0, 1_000_000_000);
    const absorbed = Math.min(curBarrier, remainingDmg);
    cm.ventBarrierHp = Math.max(0, round2(curBarrier - absorbed));
    remainingDmg = Math.max(0, round2(remainingDmg - absorbed));
  }

  let hullDamaged = false;
  if (remainingDmg > 0) {
    state.hp = Math.max(0, round2(state.hp - remainingDmg));
    state.tideState.breachedInTide += 1;
    const prevHullLoss = sanitizeFinite(
      state.tideState.hullLossInTide ?? 0,
      0,
      0,
      1_000_000_000,
    );
    state.tideState.hullLossInTide = round2(prevHullLoss + remainingDmg);
    hullDamaged = true;
  } else if (safeRawDamage === 0 && isMeleeBreach) {
    state.tideState.breachedInTide += 1;
  }

  if (
    remainingDmg > 0 ||
    (safeRawDamage === 0 && isMeleeBreach) ||
    attacker.selfDestructOnAttack === true ||
    (attacker.turretHeatOnHit ?? 0) > 0 ||
    attackKind === 'spit'
  ) {
    events.push({
      type: 'turret_hit',
      tick: state.tick,
      targetId: attacker.id,
      damage: remainingDmg,
      remainingHp: state.hp,
      sourceX: attacker.x,
      sourceY: attacker.y,
      ...(attackKind !== undefined ? { attackKind } : {}),
    });
  }

  let unspentHeatRefund = 0;
  if (hullDamaged && state.hp > 0) {
    unspentHeatRefund = triggerHitCounterSalvo(
      state,
      attacker,
      isMeleeBreach,
      events,
      cardPoolOverride,
    );
  }

  out.blockedByAegis = false;
  out.hullDamaged = hullDamaged;
  out.unspentHeatRefund = unspentHeatRefund;
  return out;
}

function stepAshersAndBreaches(
  state: SimState,
  events: SimEvent[],
  cardPoolOverride?: readonly UpgradeCardDef[],
): void {
  if (state.phase !== 'combat') {
    return;
  }

  resetCounterSalvoKbScratch();
  removedSummonedEscortsScratch.length = 0;
  deferKillVentInAsherStep = true;
  pendingKillVentRemainderScratch = 0;
  pendingHeatRefundRemainderScratch = 0;
  try {
    stepTidebringerAbilities(state, events, TIDEBRINGER_ABILITY_CALLBACKS);

    if (state.phase === 'combat' && state.hp > 0) {
      const breachMult = sanitizeFinite(state.cardMods.breachDamageMultiplier, 1, 0, 100);
      const incomingMult = sanitizeFinite(state.cardMods.incomingDamageMultiplier, 1, 0, 100);
      const effectiveBreachMult = breachMult * incomingMult;
      const ashers = state.ashers;
      const asherLen = ashers.length;
      ensureGridCapacity(asherLen);
      let pendingHeatOnHit = 0;
      const moveLaw = getActiveTidebringerRuleOverride(state);
      const lawNonBossSpeedMult =
        moveLaw?.kind === 'swarm_tempo_surge'
          ? clamp(sanitizeFinite(moveLaw.enemySpeedMultiplier, 1, 1, 2.5), 1, 2.5)
          : 1;

      for (let i = 0; i < asherLen; i += 1) {
        const asher = ashers[i]!;
        if (asher.hp <= 0) {
          continue;
        }
        maybeTriggerAsherEnrage(asher);
        const snareMult = computeEffectiveSnareMult(asher);
        const effectiveMoveMult = asher.isBoss ? snareMult : snareMult * lawNonBossSpeedMult;
        const snareTicks = Math.max(
          0,
          Math.trunc(sanitizeFinite(asher.snareTicksLeft ?? 0, 0, 0, 1_000_000)),
        );
        if (snareTicks > 0) {
          const nextSnareTicks = snareTicks - 1;
          asher.snareTicksLeft = nextSnareTicks;
          if (nextSnareTicks <= 0) {
            asher.snareTicksLeft = 0;
            asher.snareSpeedMult = 1;
          }
        }
        const preY = asher.y;

        if (
          (asher.phaseTransitionTicks ?? 0) > 0 ||
          (asher.chargeInterruptStaggerTicks ?? 0) > 0
        ) {
          asher.vx = 0;
          asher.vy = 0;
        } else if (isBossEntering(asher)) {
          const safeBossSpeed = sanitizeFinite(asher.speed, 0, 0, 5_000);
          const entranceVy =
            safeBossSpeed > 0 || asher.tidebringerId !== undefined
              ? Math.max(MIN_BOSS_ENTRANCE_SPEED, safeBossSpeed * BOSS_ENTRANCE_SPEED_MULT)
              : 0;
          asher.vx = 0;
          if (entranceVy <= 0) {
            asher.vy = 0;
          } else {
            const entranceStep = entranceVy * FIXED_DT;
            const combatStep = Math.min(
              entranceStep,
              Math.max(MIN_MOVING_ASHER_SPEED, safeBossSpeed) * FIXED_DT,
            );
            const nextCombatY = asher.y + combatStep;
            const nextEntranceY = asher.y + entranceStep;
            if (nextCombatY >= BOSS_ENGAGE_Y) {
              asher.y = BOSS_ENGAGE_Y;
              asher.entranceComplete = true;
              asher.vy = safeBossSpeed;
            } else if (nextEntranceY >= BOSS_ENGAGE_Y) {
              // Smooth deceleration into BOSS_ENGAGE_Y so the final arrival step never exceeds 1.0x combat speed
              asher.vy = entranceVy;
              asher.y = nextCombatY;
            } else {
              asher.vy = entranceVy;
              asher.y = nextEntranceY;
            }
          }
        } else if ((asher.stopRange ?? 0) > 0) {
          const stopY = state.world.defenseLineY - asher.stopRange!;
          if (asher.y >= stopY - SCORCH_HEXER_STOP_TOLERANCE_PX) {
            asher.vy = 0;
            if (!asher.isBoss && (asher.rangedAttackIntervalTicks ?? 0) > 0) {
              const nextCd = (asher.rangedCooldownTicks ?? asher.rangedAttackIntervalTicks!) - 1;
              if (nextCd <= 0) {
                asher.rangedCooldownTicks = asher.rangedAttackIntervalTicks!;
                const spitDamage =
                  effectiveBreachMult === 1
                    ? asher.contactDamage
                    : Math.round(asher.contactDamage * effectiveBreachMult);
                const heatOnHit = sanitizeFinite(asher.turretHeatOnHit ?? 0, 0, 0, 1_000_000);
                if (asher.selfDestructOnAttack === true) {
                  asher.hp = 0;
                  if (!asher.isBoss && asher.summonerBossId !== undefined) {
                    removedSummonedEscortsScratch.push(asher);
                  }
                }
                const evLenBeforeAttack = events.length;
                const attackResult = resolveEnemyAttackOnTurret(
                  state,
                  asher,
                  spitDamage,
                  false,
                  events,
                  'spit',
                  cardPoolOverride,
                );
                for (let eIdx = evLenBeforeAttack; eIdx < events.length; eIdx += 1) {
                  const ev = events[eIdx]!;
                  if (
                    ev.type === 'boss_ability' &&
                    ev.abilityKind === 'charge_interrupt' &&
                    ev.phase === 'trigger'
                  ) {
                    for (let k = 0; k < i; k += 1) {
                      preMoveXScratch[k] = ashers[k]!.x;
                      preMoveYScratch[k] = ashers[k]!.y;
                    }
                    break;
                  }
                }
                if (!attackResult.blockedByAegis && heatOnHit > 0 && state.hp > 0) {
                  pendingHeatOnHit += heatOnHit;
                }
                if (attackResult.unspentHeatRefund > 0) {
                  pendingHeatRefundRemainderScratch += attackResult.unspentHeatRefund;
                }
                if (state.hp <= 0) {
                  break;
                }
                if (asher.hp <= 0) {
                  continue;
                }
              } else {
                asher.rangedCooldownTicks = nextCd;
              }
            }
          } else {
            if (
              !asher.isBoss &&
              asher.tidebringerId === undefined &&
              (asher.turretHeatOnHit ?? 0) > 0 &&
              (asher.rangedAttackIntervalTicks ?? 0) > 0
            ) {
              asher.rangedCooldownTicks = clampRangedReentryCooldown(
                asher.rangedCooldownTicks ?? asher.rangedAttackIntervalTicks!,
                asher.rangedAttackIntervalTicks!,
              );
            }
            if (
              asher.tidebringerId === undefined &&
              asher.speed > 0 &&
              (asher.vy === 0 || (asher.isBoss && asher.vy > asher.speed))
            ) {
              asher.vy = asher.speed;
            }
            asher.x += asher.vx * FIXED_DT;
            asher.y = Math.min(stopY, asher.y + asher.vy * effectiveMoveMult * FIXED_DT);
            if (asher.y >= stopY) {
              asher.vy = 0;
            }
          }
        } else {
          if (
            asher.isBoss &&
            asher.tidebringerId === undefined &&
            (asher.vy === 0 || asher.vy > asher.speed) &&
            asher.speed > 0 &&
            asher.y < state.world.defenseLineY
          ) {
            asher.vy = asher.speed;
          }
          asher.x += asher.vx * FIXED_DT;
          asher.y += asher.vy * effectiveMoveMult * FIXED_DT;
        }

        if (asher.y >= state.world.defenseLineY) {
          let applyContactHit = true;
          if (asher.isBoss) {
            asher.y = state.world.defenseLineY;
            asher.vy = 0;
            if (
              (asher.phaseTransitionTicks ?? 0) > 0 ||
              (asher.chargeInterruptStaggerTicks ?? 0) > 0 ||
              (asher.stopRange ?? 0) > 0
            ) {
              applyContactHit = false;
            } else {
              const nextCd = Math.max(
                0,
                Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 0, 0, 0, 1_000_000)) - 1,
              );
              if (nextCd <= 0) {
                asher.meleeAttackCooldownTicks = Math.max(
                  1,
                  Math.trunc(
                    sanitizeFinite(asher.meleeAttackIntervalTicks ?? 120, 120, 1, 1_000_000),
                  ),
                );
              } else {
                asher.meleeAttackCooldownTicks = nextCd;
                applyContactHit = false;
              }
            }
          } else {
            asher.hp = 0;
            if (asher.summonerBossId !== undefined) {
              removedSummonedEscortsScratch.push(asher);
            }
          }

          if (applyContactHit) {
            const breachDamage =
              effectiveBreachMult === 1
                ? asher.contactDamage
                : Math.round(asher.contactDamage * effectiveBreachMult);
            const heatOnHit = sanitizeFinite(asher.turretHeatOnHit ?? 0, 0, 0, 1_000_000);
            const evLenBeforeAttack = events.length;
            const attackResult = resolveEnemyAttackOnTurret(
              state,
              asher,
              breachDamage,
              true,
              events,
              asher.isBoss ? 'melee' : 'breach',
              cardPoolOverride,
            );
            for (let eIdx = evLenBeforeAttack; eIdx < events.length; eIdx += 1) {
              const ev = events[eIdx]!;
              if (
                ev.type === 'boss_ability' &&
                ev.abilityKind === 'charge_interrupt' &&
                ev.phase === 'trigger'
              ) {
                for (let k = 0; k < i; k += 1) {
                  preMoveXScratch[k] = ashers[k]!.x;
                  preMoveYScratch[k] = ashers[k]!.y;
                }
                break;
              }
            }
            if (!attackResult.blockedByAegis && heatOnHit > 0 && state.hp > 0) {
              pendingHeatOnHit += heatOnHit;
            }
            if (attackResult.unspentHeatRefund > 0) {
              pendingHeatRefundRemainderScratch += attackResult.unspentHeatRefund;
            }
            if (state.hp <= 0) {
              break;
            }
          }

          if (asher.isBoss && asher.hp > 0) {
            preMoveXScratch[i] = asher.x;
            preMoveYScratch[i] = preY;
          }
        } else {
          if (asher.isBoss && (asher.meleeAttackCooldownTicks ?? 0) > 0) {
            asher.meleeAttackCooldownTicks = Math.max(
              0,
              Math.trunc(sanitizeFinite(asher.meleeAttackCooldownTicks ?? 0, 0, 0, 1_000_000)) - 1,
            );
          }
          preMoveXScratch[i] = asher.x;
          preMoveYScratch[i] = preY;
        }
      }

      if (ashers.length > asherLen) {
        ensureGridCapacity(ashers.length);
        for (let k = asherLen; k < ashers.length; k += 1) {
          const child = ashers[k]!;
          preMoveXScratch[k] = child.x;
          preMoveYScratch[k] = child.y;
        }
      }

      let writeIdx = 0;
      for (let i = 0; i < ashers.length; i += 1) {
        const a = ashers[i]!;
        if (a.hp > 0) {
          ashers[writeIdx] = a;
          preMoveXScratch[writeIdx] = preMoveXScratch[i]!;
          preMoveYScratch[writeIdx] = preMoveYScratch[i]!;
          writeIdx += 1;
        }
      }
      ashers.length = writeIdx;

      for (let i = 0; i < removedSummonedEscortsScratch.length; i += 1) {
        notifySummonedEscortKilled(state, removedSummonedEscortsScratch[i]!, events);
      }
      removedSummonedEscortsScratch.length = 0;

      if (state.hp > 0) {
        steerAshersOutOfBossCorridor(state);
        separateMovingAshers(state, preMoveXScratch, preMoveYScratch);
        if (counterSalvoKbCount > 0) {
          for (let ki = 0; ki < counterSalvoKbCount; ki += 1) {
            const entry = counterSalvoKbScratch[ki]!;
            entry.originalY = entry.asher.y;
          }
          applySafeKnockbackBatch(state, counterSalvoKbScratch, false, counterSalvoKbCount);
          resetCounterSalvoKbScratch();
        }
        const netHeatOnHit = consumeDeferredHeatRefundsInAsherStep(state, pendingHeatOnHit);
        deferKillVentInAsherStep = false;
        pendingKillVentRemainderScratch = 0;
        pendingHeatRefundRemainderScratch = 0;
        if (netHeatOnHit > 0 && state.hp > 0) {
          applyTurretHeatFlare(state, netHeatOnHit, events);
          let aliveWrite = 0;
          for (let i = 0; i < ashers.length; i += 1) {
            const a = ashers[i]!;
            if (a.hp > 0) {
              ashers[aliveWrite] = a;
              aliveWrite += 1;
            }
          }
          ashers.length = aliveWrite;
        }
        if (state.hp > 0 && state.phase === 'combat') {
          syncTidebringerPhase1Entrance(state, events, TIDEBRINGER_SUMMON_HELPERS);
        }
      }
    }
  } finally {
    deferKillVentInAsherStep = false;
    pendingKillVentRemainderScratch = 0;
    pendingHeatRefundRemainderScratch = 0;
    resetCounterSalvoKbScratch();
    removedSummonedEscortsScratch.length = 0;
  }

  updateTideProgress(state);

  if (state.hp <= 0) {
    triggerDefeat(state, events);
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
    ...(raw.delivery !== undefined && isValidTurretDelivery(raw.delivery)
      ? { delivery: raw.delivery }
      : {}),
    ...(raw.knockback !== undefined
      ? { knockback: sanitizeFinite(raw.knockback, 0, 0, 10_000) }
      : {}),
    ...(raw.heatSpreadRad !== undefined
      ? { heatSpreadRad: sanitizeFinite(raw.heatSpreadRad, 0, 0, Math.PI / 2) }
      : {}),
    ...(raw.range !== undefined ? { range: sanitizeFinite(raw.range, 0, 0, 100_000) } : {}),
    ...(raw.optimalRangeMax !== undefined
      ? { optimalRangeMax: sanitizeFinite(raw.optimalRangeMax, 0, 0, 100_000) }
      : {}),
    ...(raw.farRangeDamageMult !== undefined
      ? { farRangeDamageMult: sanitizeFinite(raw.farRangeDamageMult, 1, 0, 10) }
      : {}),
    ...(raw.pierceDamageRamp !== undefined
      ? { pierceDamageRamp: sanitizeFinite(raw.pierceDamageRamp, 0, 0, 100) }
      : {}),
    ...(raw.pierceArmorShredRamp !== undefined
      ? { pierceArmorShredRamp: sanitizeFinite(raw.pierceArmorShredRamp, 0, 0, 1) }
      : {}),
    ...(raw.fuseSec !== undefined ? { fuseSec: sanitizeFinite(raw.fuseSec, 0, 0, 60) } : {}),
    ...(raw.blastRadius !== undefined
      ? { blastRadius: sanitizeFinite(raw.blastRadius, 0, 0, 10_000) }
      : {}),
    ...(raw.returnDamageMult !== undefined
      ? { returnDamageMult: sanitizeFinite(raw.returnDamageMult, 0, 0, 100) }
      : {}),
    ...(raw.burnDps !== undefined
      ? { burnDps: sanitizeFinite(raw.burnDps, 0, 0, 1_000_000) }
      : {}),
    ...(raw.burnDurationSec !== undefined
      ? { burnDurationSec: sanitizeFinite(raw.burnDurationSec, 0, 0, 120) }
      : {}),
    ...(raw.feel !== undefined
      ? {
          feel: {
            hitstopMs: sanitizeFinite(raw.feel.hitstopMs, 40, 0, 1_000),
            recoilTier: isValidRecoilTier(raw.feel.recoilTier) ? raw.feel.recoilTier : 'medium',
          },
        }
      : {}),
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
  const clearHealAmount = sanitizeFinite(options.clearHealAmount ?? 0, 0, 0, 1_000_000_000);
  const cardMods = createDefaultCardModifiers();
  if (options.baseArmorShred !== undefined) {
    cardMods.baseArmorShred = sanitizeFinite(options.baseArmorShred, 0, 0, 1);
  }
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
      hullLossInTide: 0,
      intermissionTicksLeft: 0,
      intermissionDurationTicks: 0,
      pendingUpgradeAfterClear: false,
      tideTick: 0,
      pendingSpawns: [],
      bossWarningTicksLeft: 0,
      bossWarningName: '',
      bossWarningEmitted: false,
      hasFiredInTide: false,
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
      fireCooldownTier: DEFAULT_THROTTLE_TIER,
      heat: 0,
      overheated: false,
      overheatExtraLockTicks: 0,
      recoil: 0,
      shotsFired: 0,
      throttleTier: DEFAULT_THROTTLE_TIER,
      throttleLabel: getThrottleTierSpec(DEFAULT_THROTTLE_TIER).label,
      inRedlineZone: false,
      redlineMinRatio: REDLINE_MIN_RATIO,
      redlineMaxRatio: REDLINE_MAX_RATIO,
      redlineDamageBonus: REDLINE_DAMAGE_BONUS,
    },
    ashers: [],
    projectiles: [],
    burnZones: [],
    enableUpgrades: options.enableUpgrades ?? true,
    appliedUpgrades: [],
    ownedTuningCounts: {},
    killHeatRefund: 0,
    clearHealAmount,
    rewardMultiplier: 1,
    cardMods,
    upgradeChoices: [],
    activeDraftKind: null,
    summary: null,
    nextEntityId: 1,
    lastEvents: [],
  };

  registerTideProvider(state, tideProvider);
  if (options.upgradeCards !== undefined) {
    cardPoolRegistry.set(state, options.upgradeCards);
    registerUpgradeCards(state, options.upgradeCards);
  }
  if (options.fieldTunings !== undefined) {
    registerFieldTunings(state, options.fieldTunings);
  }

  const rawStartTide = options.startTide;
  if (
    rawStartTide !== undefined &&
    Number.isFinite(rawStartTide) &&
    Math.trunc(rawStartTide) >= 2 &&
    totalTides >= 2
  ) {
    fastForwardSimToTide(state, rawStartTide, {
      tideProvider,
      upgradeCards: options.upgradeCards,
      fieldTunings: options.fieldTunings,
    });
  } else {
    const initEvents: SimEvent[] = [];
    beginTide(state, 1, initEvents, tideProvider);
    state.tideState.hasFiredInTide = false;
    state.lastEvents = initEvents;
  }
  state.tideState.hasFiredInTide = false;

  return state;
}

function advanceSimTickClock(state: SimState): void {
  const prevTick = state.tick;
  const nextTick = prevTick + 1;
  state.tick = nextTick;
  const tickDeltaMs =
    Math.round((nextTick * 1000) / TICK_RATE) -
    Math.round((prevTick * 1000) / TICK_RATE);
  state.elapsedMs = Number.isFinite(state.elapsedMs)
    ? state.elapsedMs + tickDeltaMs
    : Math.round((nextTick * 1000) / TICK_RATE);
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

    advanceSimTickClock(state);

    const events: SimEvent[] = [];
    const clearedTide = state.tide;

    const wasOverheated = state.turret.overheated;
    state.upgradeChoices = [];
    state.activeDraftKind = null;
    state.projectiles = [];
    state.burnZones = [];
    state.turret.heat = 0;
    state.turret.overheated = false;
    state.turret.overheatExtraLockTicks = 0;
    state.turret.overheatCycleInitialLockSec = 0;
    state.turret.overheatCycleLockCutUsedSec = 0;
    state.turret.fireCooldown = 0;
    state.turret.fireCooldownTier = state.turret.throttleTier;
    state.turret.recoil = 0;
    syncTurretThrottleDerived(state.turret);
    state.cardMods.fieldRepairHoldTicks = 0;
    const sanitizedKillRefundCap = sanitizeFinite(
      state.cardMods.killHeatRefundMaxPerSec,
      0,
      0,
      1_000_000,
    );
    if (sanitizedKillRefundCap > 0) {
      state.cardMods.killHeatRefundBudget = sanitizedKillRefundCap;
    }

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

    const provider = resolveTideProvider(state, tideProviderOverride);
    beginTide(state, clearedTide + 1, events, provider);
    state.tideState.hasFiredInTide = false;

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

  advanceSimTickClock(state);

  const events: SimEvent[] = [];
  sameTickOffspringCount = 0;

  try {
    state.turret.recoil = Math.max(0, state.turret.recoil - FIXED_DT * 9);
    for (let i = 0; i < state.ashers.length; i += 1) {
      const asher = state.ashers[i]!;
      if (asher.hitFlashMs > 0) {
        asher.hitFlashMs = Math.max(0, asher.hitFlashMs - FIXED_DT_MS);
      }
      if ((asher.phaseTransitionTicks ?? 0) > 0) {
        asher.phaseTransitionTicks = Math.max(0, asher.phaseTransitionTicks! - 1);
      }
      if ((asher.chargeInterruptStaggerTicks ?? 0) > 0) {
        asher.chargeInterruptStaggerTicks = Math.max(
          0,
          Math.trunc(sanitizeFinite(asher.chargeInterruptStaggerTicks!, 0, 0, 1_000_000)) - 1,
        );
      }
      if (asher.isBoss && asher.entranceComplete !== true && asher.y >= BOSS_ENGAGE_Y) {
        asher.entranceComplete = true;
        if (
          (asher.phaseTransitionTicks ?? 0) <= 0 &&
          (asher.chargeInterruptStaggerTicks ?? 0) <= 0 &&
          (asher.surgeTicksLeft ?? 0) <= 0
        ) {
          asher.vy = asher.speed;
        }
      }
    }

    if (state.phase === 'combat' && state.hp > 0) {
      const cm = state.cardMods;
      const aegisTicks = getAegisRechargeTicks(state);
      if (aegisTicks > 0 && !cm.aegisReady) {
        const curCd = Math.trunc(sanitizeFinite(cm.aegisCooldownTicks, aegisTicks, 0, 1_000_000));
        const nextCd = curCd - 1;
        if (nextCd <= 0) {
          cm.aegisReady = true;
          cm.aegisCooldownTicks = 0;
        } else {
          cm.aegisCooldownTicks = nextCd;
        }
      }
      const curSalvoCd = Math.trunc(sanitizeFinite(cm.counterSalvoCooldownTicks, 0, 0, 1_000_000));
      if (curSalvoCd > 0) {
        cm.counterSalvoCooldownTicks = curSalvoCd - 1;
      }
    }

    syncTidebringerPhase1Entrance(state, events, TIDEBRINGER_SUMMON_HELPERS);

    const prevTide = state.tide;
    stepBurnZones(state, events);
    updateTurretAim(state, input);
    stepTurret(state, input, events, cardPoolOverride);
    if (state.phase === 'combat' || state.phase === 'intermission') {
      stepProjectilesAndDamage(state, events);
    }
    if (state.phase === 'combat') {
      stepAshersAndBreaches(state, events, cardPoolOverride);
    }

    if (state.phase === 'combat' || state.phase === 'intermission') {
      const provider = resolveTideProvider(state, tideProviderOverride);
      stepTideSpawner(state, events, provider, cardPoolOverride, tuningPoolOverride);
    }

    if (state.tide !== prevTide) {
      state.tideState.hasFiredInTide = false;
    }

    if (state.phase !== 'combat' || state.tide !== prevTide) {
      state.burnZones.length = 0;
    }

    state.lastEvents = events;
    return events;
  } finally {
    sameTickOffspringCount = 0;
  }
}
