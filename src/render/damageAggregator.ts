import { clamp, sanitizeDtMs } from './config';
import type { RenderRoadBounds } from './contracts';
import type { DamageNumberSpawnParams } from './damageNumbers';

export const MAX_BUCKETS = 32;

const MAX_RAW_STAGING = 32;
const BADGE_CACHE_LIMIT = 64;
const LARGE_ENTITY_RADIUS_PX = 30;
// Sustained-horde saturation backpressure: keeps <= ~16 popups & <= ~6 crit plates on screen
// so the 200-entity horde behind them stays clearly readable with zero overlaps & 100% damage conservation.
const SATURATED_ACTIVE_THRESHOLD = 19;
const SATURATED_WINDOW_MS = 250;
const SATURATED_MAX_EMIT = 3;
const BUSY_MAX_EMIT = 4;
const COLD_START_CRIT_THROTTLE_ACTIVE = 6;
const CRIT_SURGE_WINDOW_MS = 155;
const CRIT_LOAD_DECAY_MS = 180;
const MAX_CRIT_SLOTS_WHEN_BUSY = 2;
const EMPTY_AGGREGATED_OUTPUT: readonly AggregatedDamageSpawn[] = Object.freeze([]);

const TIER_CRIT = 0;
const TIER_NORMAL = 1;
const TIER_ARMORED = 2;

type TierCode = typeof TIER_CRIT | typeof TIER_NORMAL | typeof TIER_ARMORED;

export interface DamageAggregatorConfig {
  readonly burstThreshold: number;
  readonly denseActiveThreshold: number;
  readonly clusterRadiusPx: number;
  readonly maxEmitPerFlush: number;
  readonly windowMs: number;
  readonly backpressureThreshold?: number;
  readonly backpressureWindowMs?: number;
}

export const DEFAULT_DAMAGE_AGGREGATOR_CONFIG: DamageAggregatorConfig = {
  burstThreshold: 4,
  denseActiveThreshold: 10,
  clusterRadiusPx: 72,
  maxEmitPerFlush: 6,
  windowMs: 65,
};

export interface AggregatedDamageSpawn extends DamageNumberSpawnParams {
  readonly hitCount: number;
  readonly aggregated: boolean;
  readonly badgeSuffix: string;
}

interface MutableAggregatedDamageSpawn {
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  armorMitigated: boolean;
  isRedline: boolean;
  targetId: string | undefined;
  entityX: number | undefined;
  entityY: number | undefined;
  entityRadius: number | undefined;
  bounds: RenderRoadBounds | null | undefined;
  revealDelayMs: number | undefined;
  hitCount: number;
  aggregated: boolean;
  badgeSuffix: string;
}

interface MutableRawHit {
  x: number;
  y: number;
  damage: number;
  isCrit: boolean;
  armorMitigated: boolean;
  isRedline: boolean;
  targetId: string | undefined;
  entityX: number | undefined;
  entityY: number | undefined;
  entityRadius: number | undefined;
  bounds: RenderRoadBounds | null | undefined;
  revealDelayMs: number | undefined;
}

interface ClusterBucket {
  active: boolean;
  tier: TierCode;
  damageSum: number;
  weightedX: number;
  weightedY: number;
  centroidX: number;
  centroidY: number;
  hitCount: number;
  targetId: string | undefined;
  entityX: number | undefined;
  entityY: number | undefined;
  entityRadius: number | undefined;
  bounds: RenderRoadBounds | null | undefined;
  revealDelayMs: number | undefined;
  hasRevealDelay: boolean;
  armorMitigated: boolean;
  isRedline: boolean;
  redlineDamageSum: number;
  firstOrder: number;
  kept: boolean;
  hasBossHit: boolean;
}

const BADGE_CACHE: readonly string[] = (() => {
  const table: string[] = ['', ''];
  for (let i = 2; i <= BADGE_CACHE_LIMIT; i += 1) {
    table.push(`×${i}`);
  }
  return table;
})();

export function formatAggregatedBadge(hitCount: number): string {
  if (!Number.isFinite(hitCount) || hitCount < 2) {
    return '';
  }
  const count = Math.floor(hitCount);
  if (count < 2) {
    return '';
  }
  if (count <= BADGE_CACHE_LIMIT) {
    return BADGE_CACHE[count] ?? `×${count}`;
  }
  return `×${count}`;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

export function normalizeDamageAggregatorConfig(
  partial?: Partial<DamageAggregatorConfig>,
  base: DamageAggregatorConfig = DEFAULT_DAMAGE_AGGREGATOR_CONFIG,
): DamageAggregatorConfig {
  const burstThreshold = Math.max(1, Math.floor(finiteOr(partial?.burstThreshold, base.burstThreshold)));
  const denseActiveThreshold = Math.max(
    0,
    Math.floor(finiteOr(partial?.denseActiveThreshold, base.denseActiveThreshold)),
  );
  const clusterRadiusPx = clamp(finiteOr(partial?.clusterRadiusPx, base.clusterRadiusPx), 0, 2000);
  const maxEmitPerFlush = clamp(
    Math.floor(finiteOr(partial?.maxEmitPerFlush, base.maxEmitPerFlush)),
    1,
    MAX_BUCKETS,
  );
  const windowMs = clamp(finiteOr(partial?.windowMs, base.windowMs), 0, 1000);
  const rawBpThreshold = partial?.backpressureThreshold ?? base.backpressureThreshold;
  const rawBpWindowMs = partial?.backpressureWindowMs ?? base.backpressureWindowMs;
  const out: DamageAggregatorConfig = {
    burstThreshold,
    denseActiveThreshold,
    clusterRadiusPx,
    maxEmitPerFlush,
    windowMs,
    ...(rawBpThreshold !== undefined
      ? { backpressureThreshold: Math.max(0, Math.floor(finiteOr(rawBpThreshold, 21))) }
      : {}),
    ...(rawBpWindowMs !== undefined
      ? { backpressureWindowMs: clamp(finiteOr(rawBpWindowMs, 220), 0, 1000) }
      : {}),
  };
  return out;
}

function sanitizeActiveCount(activePopupCount: number): number {
  if (!Number.isFinite(activePopupCount) || activePopupCount <= 0) {
    return 0;
  }
  return Math.floor(activePopupCount);
}

function resolveTier(isCrit: boolean, armorMitigated: boolean): TierCode {
  if (isCrit) {
    return TIER_CRIT;
  }
  return armorMitigated ? TIER_ARMORED : TIER_NORMAL;
}

function sanitizeTargetId(targetId: string | undefined): string | undefined {
  return typeof targetId === 'string' && targetId.length > 0 ? targetId : undefined;
}

function sanitizeOptionalCoord(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function sanitizeOptionalRadius(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : undefined;
}

function sanitizeOptionalDelay(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : undefined;
}

function createEmptyOutputItem(): MutableAggregatedDamageSpawn {
  return {
    x: 0,
    y: 0,
    damage: 0,
    isCrit: false,
    armorMitigated: false,
    isRedline: false,
    targetId: undefined,
    entityX: undefined,
    entityY: undefined,
    entityRadius: undefined,
    bounds: undefined,
    revealDelayMs: undefined,
    hitCount: 1,
    aggregated: false,
    badgeSuffix: '',
  };
}

function createEmptyRawHit(): MutableRawHit {
  return {
    x: 0,
    y: 0,
    damage: 0,
    isCrit: false,
    armorMitigated: false,
    isRedline: false,
    targetId: undefined,
    entityX: undefined,
    entityY: undefined,
    entityRadius: undefined,
    bounds: undefined,
    revealDelayMs: undefined,
  };
}

function createEmptyBucket(): ClusterBucket {
  return {
    active: false,
    tier: TIER_NORMAL,
    damageSum: 0,
    weightedX: 0,
    weightedY: 0,
    centroidX: 0,
    centroidY: 0,
    hitCount: 0,
    targetId: undefined,
    entityX: undefined,
    entityY: undefined,
    entityRadius: undefined,
    bounds: undefined,
    revealDelayMs: undefined,
    hasRevealDelay: false,
    armorMitigated: false,
    isRedline: false,
    redlineDamageSum: 0,
    firstOrder: 0,
    kept: false,
    hasBossHit: false,
  };
}

function clearBucket(bucket: ClusterBucket): void {
  bucket.active = false;
  bucket.tier = TIER_NORMAL;
  bucket.damageSum = 0;
  bucket.weightedX = 0;
  bucket.weightedY = 0;
  bucket.centroidX = 0;
  bucket.centroidY = 0;
  bucket.hitCount = 0;
  bucket.targetId = undefined;
  bucket.entityX = undefined;
  bucket.entityY = undefined;
  bucket.entityRadius = undefined;
  bucket.bounds = undefined;
  bucket.revealDelayMs = undefined;
  bucket.hasRevealDelay = false;
  bucket.armorMitigated = false;
  bucket.isRedline = false;
  bucket.redlineDamageSum = 0;
  bucket.firstOrder = 0;
  bucket.kept = false;
  bucket.hasBossHit = false;
}

function clearRawHit(raw: MutableRawHit): void {
  raw.x = 0;
  raw.y = 0;
  raw.damage = 0;
  raw.isCrit = false;
  raw.armorMitigated = false;
  raw.isRedline = false;
  raw.targetId = undefined;
  raw.entityX = undefined;
  raw.entityY = undefined;
  raw.entityRadius = undefined;
  raw.bounds = undefined;
  raw.revealDelayMs = undefined;
}

function initBucketFromHit(
  bucket: ClusterBucket,
  x: number,
  y: number,
  damage: number,
  isCrit: boolean,
  armorMitigated: boolean,
  isRedline: boolean,
  targetId: string | undefined,
  entityX: number | undefined,
  entityY: number | undefined,
  entityRadius: number | undefined,
  bounds: RenderRoadBounds | null | undefined,
  revealDelayMs: number | undefined,
  order: number,
): void {
  bucket.active = true;
  bucket.tier = resolveTier(isCrit, armorMitigated);
  bucket.damageSum = damage;
  bucket.weightedX = x * damage;
  bucket.weightedY = y * damage;
  bucket.centroidX = x;
  bucket.centroidY = y;
  bucket.hitCount = 1;
  bucket.targetId = targetId;
  bucket.entityX = entityX;
  bucket.entityY = entityY;
  bucket.entityRadius = entityRadius;
  bucket.bounds = bounds;
  bucket.revealDelayMs = revealDelayMs;
  bucket.hasRevealDelay = revealDelayMs !== undefined;
  bucket.armorMitigated = armorMitigated;
  bucket.isRedline = isRedline;
  bucket.redlineDamageSum = isRedline ? damage : 0;
  bucket.firstOrder = order;
  bucket.kept = false;
  bucket.hasBossHit = entityRadius !== undefined && entityRadius >= LARGE_ENTITY_RADIUS_PX;
}

function retainMixedTargetBossAnchor(
  bucket: ClusterBucket,
  otherX: number | undefined,
  otherY: number | undefined,
  otherRadius: number | undefined,
  clusterRadiusPx: number,
): void {
  bucket.targetId = undefined;
  const cx = bucket.centroidX;
  const cy = bucket.centroidY;

  const ax = bucket.entityX;
  const ay = bucket.entityY;
  const ar = bucket.entityRadius;
  let aInRange = false;
  let aDistSq = Number.POSITIVE_INFINITY;
  if (ax !== undefined && ay !== undefined && ar !== undefined && ar >= LARGE_ENTITY_RADIUS_PX) {
    const dx = cx - ax;
    const dy = cy - ay;
    aDistSq = dx * dx + dy * dy;
    const maxDist = ar + clusterRadiusPx + 40;
    aInRange = aDistSq <= maxDist * maxDist;
  }

  let bInRange = false;
  let bDistSq = Number.POSITIVE_INFINITY;
  if (
    otherX !== undefined &&
    otherY !== undefined &&
    otherRadius !== undefined &&
    otherRadius >= LARGE_ENTITY_RADIUS_PX
  ) {
    const dx = cx - otherX;
    const dy = cy - otherY;
    bDistSq = dx * dx + dy * dy;
    const maxDist = otherRadius + clusterRadiusPx + 40;
    bInRange = bDistSq <= maxDist * maxDist;
  }

  if (aInRange && bInRange) {
    if (otherRadius! > ar! || (otherRadius! === ar! && bDistSq < aDistSq)) {
      bucket.entityX = otherX;
      bucket.entityY = otherY;
      bucket.entityRadius = otherRadius;
    }
    return;
  }
  if (aInRange) {
    return;
  }
  if (bInRange) {
    bucket.entityX = otherX;
    bucket.entityY = otherY;
    bucket.entityRadius = otherRadius;
    return;
  }
  bucket.entityX = undefined;
  bucket.entityY = undefined;
  bucket.entityRadius = undefined;
}

function addHitToBucket(
  bucket: ClusterBucket,
  x: number,
  y: number,
  damage: number,
  isRedline: boolean,
  targetId: string | undefined,
  entityX: number | undefined,
  entityY: number | undefined,
  entityRadius: number | undefined,
  bounds: RenderRoadBounds | null | undefined,
  revealDelayMs: number | undefined,
  clusterRadiusPx: number,
): void {
  if (isRedline) {
    bucket.redlineDamageSum += damage;
  }
  const prevDamage = bucket.damageSum;
  const nextDamage = prevDamage + damage;
  bucket.isRedline = bucket.redlineDamageSum >= nextDamage * 0.5;
  const nextWeightedX = bucket.weightedX + x * damage;
  const nextWeightedY = bucket.weightedY + y * damage;
  bucket.damageSum = nextDamage;
  bucket.weightedX = nextWeightedX;
  bucket.weightedY = nextWeightedY;

  const cx = nextWeightedX / nextDamage;
  const cy = nextWeightedY / nextDamage;
  if (Number.isFinite(cx) && Number.isFinite(cy)) {
    bucket.centroidX = cx;
    bucket.centroidY = cy;
  } else {
    const ratio = damage / nextDamage;
    bucket.centroidX = bucket.centroidX + (x - bucket.centroidX) * ratio;
    bucket.centroidY = bucket.centroidY + (y - bucket.centroidY) * ratio;
  }

  bucket.hitCount += 1;
  if (entityRadius !== undefined && entityRadius >= LARGE_ENTITY_RADIUS_PX) {
    bucket.hasBossHit = true;
  }

  if (bucket.targetId !== undefined && bucket.targetId === targetId) {
    if (entityX !== undefined && entityY !== undefined) {
      bucket.entityX = entityX;
      bucket.entityY = entityY;
      if (entityRadius !== undefined) {
        bucket.entityRadius = entityRadius;
      }
    }
  } else {
    retainMixedTargetBossAnchor(bucket, entityX, entityY, entityRadius, clusterRadiusPx);
  }

  if (bucket.bounds === undefined && bounds !== undefined) {
    bucket.bounds = bounds;
  }

  if (revealDelayMs !== undefined) {
    if (bucket.hasRevealDelay && bucket.revealDelayMs !== undefined) {
      if (revealDelayMs < bucket.revealDelayMs) {
        bucket.revealDelayMs = revealDelayMs;
      }
    } else {
      bucket.revealDelayMs = revealDelayMs;
      bucket.hasRevealDelay = true;
    }
  }
}

function mergeBucketInto(
  target: ClusterBucket,
  source: ClusterBucket,
  clusterRadiusPx: number,
): void {
  const prevDamage = target.damageSum;
  const nextDamage = prevDamage + source.damageSum;
  const nextWeightedX = target.weightedX + source.weightedX;
  const nextWeightedY = target.weightedY + source.weightedY;
  target.damageSum = nextDamage;
  target.weightedX = nextWeightedX;
  target.weightedY = nextWeightedY;

  const cx = nextWeightedX / nextDamage;
  const cy = nextWeightedY / nextDamage;
  if (Number.isFinite(cx) && Number.isFinite(cy)) {
    target.centroidX = cx;
    target.centroidY = cy;
  } else {
    const ratio = source.damageSum / nextDamage;
    target.centroidX = target.centroidX + (source.centroidX - target.centroidX) * ratio;
    target.centroidY = target.centroidY + (source.centroidY - target.centroidY) * ratio;
  }

  target.hitCount += source.hitCount;
  target.redlineDamageSum += source.redlineDamageSum;
  target.isRedline = target.redlineDamageSum >= nextDamage * 0.5;
  target.hasBossHit = target.hasBossHit || source.hasBossHit;

  if (target.targetId === undefined || target.targetId !== source.targetId) {
    retainMixedTargetBossAnchor(
      target,
      source.entityX,
      source.entityY,
      source.entityRadius,
      clusterRadiusPx,
    );
  } else if (
    target.entityX === undefined &&
    source.entityX !== undefined &&
    source.entityY !== undefined
  ) {
    target.entityX = source.entityX;
    target.entityY = source.entityY;
    target.entityRadius = source.entityRadius;
  }

  if (target.bounds === undefined && source.bounds !== undefined) {
    target.bounds = source.bounds;
  }

  if (source.hasRevealDelay && source.revealDelayMs !== undefined) {
    if (target.hasRevealDelay && target.revealDelayMs !== undefined) {
      if (source.revealDelayMs < target.revealDelayMs) {
        target.revealDelayMs = source.revealDelayMs;
      }
    } else {
      target.revealDelayMs = source.revealDelayMs;
      target.hasRevealDelay = true;
    }
  }
}

function compareBuckets(a: ClusterBucket, b: ClusterBucket): number {
  if (a.tier !== b.tier) {
    return a.tier - b.tier;
  }
  if (a.damageSum !== b.damageSum) {
    return b.damageSum - a.damageSum;
  }
  return a.firstOrder - b.firstOrder;
}

function sortIndicesInPlace(
  indices: number[],
  count: number,
  buckets: readonly ClusterBucket[],
): void {
  for (let i = 1; i < count; i += 1) {
    const keyIdx = indices[i];
    if (keyIdx === undefined) {
      continue;
    }
    const keyBucket = buckets[keyIdx];
    if (!keyBucket) {
      continue;
    }
    let j = i - 1;
    while (j >= 0) {
      const prevIdx = indices[j];
      if (prevIdx === undefined) {
        break;
      }
      const prevBucket = buckets[prevIdx];
      if (!prevBucket || compareBuckets(prevBucket, keyBucket) <= 0) {
        break;
      }
      indices[j + 1] = prevIdx;
      j -= 1;
    }
    indices[j + 1] = keyIdx;
  }
}

function copyBucketToOutput(bucket: ClusterBucket, out: MutableAggregatedDamageSpawn): void {
  const aggregated = bucket.hitCount > 1;
  out.x = bucket.centroidX;
  out.y = bucket.centroidY;
  out.damage = bucket.damageSum;
  out.isCrit = bucket.tier === TIER_CRIT;
  out.armorMitigated = aggregated
    ? bucket.tier === TIER_ARMORED
    : bucket.armorMitigated;
  out.isRedline = bucket.redlineDamageSum >= bucket.damageSum * 0.5;
  out.targetId = bucket.targetId;
  out.entityX = bucket.entityX;
  out.entityY = bucket.entityY;
  out.entityRadius = bucket.entityRadius;
  out.bounds = bucket.bounds;
  out.revealDelayMs = bucket.hasRevealDelay ? bucket.revealDelayMs : undefined;
  out.hitCount = bucket.hitCount;
  out.aggregated = aggregated;
  out.badgeSuffix = formatAggregatedBadge(bucket.hitCount);
}

function copySanitizedParamsToOutput(
  hit: DamageNumberSpawnParams,
  out: MutableAggregatedDamageSpawn,
): void {
  out.x = Number.isFinite(hit.x) ? hit.x : 0;
  out.y = Number.isFinite(hit.y) ? hit.y : 0;
  out.damage = hit.damage;
  out.isCrit = Boolean(hit.isCrit);
  out.armorMitigated = Boolean(hit.armorMitigated);
  out.isRedline = Boolean(hit.isRedline);
  out.targetId = sanitizeTargetId(hit.targetId);
  out.entityX = sanitizeOptionalCoord(hit.entityX);
  out.entityY = sanitizeOptionalCoord(hit.entityY);
  out.entityRadius = sanitizeOptionalRadius(hit.entityRadius);
  out.bounds = hit.bounds;
  out.revealDelayMs = sanitizeOptionalDelay(hit.revealDelayMs);
  out.hitCount = 1;
  out.aggregated = false;
  out.badgeSuffix = '';
}

function copyRawHitToOutput(raw: MutableRawHit, out: MutableAggregatedDamageSpawn): void {
  out.x = raw.x;
  out.y = raw.y;
  out.damage = raw.damage;
  out.isCrit = raw.isCrit;
  out.armorMitigated = raw.armorMitigated;
  out.isRedline = raw.isRedline;
  out.targetId = raw.targetId;
  out.entityX = raw.entityX;
  out.entityY = raw.entityY;
  out.entityRadius = raw.entityRadius;
  out.bounds = raw.bounds;
  out.revealDelayMs = raw.revealDelayMs;
  out.hitCount = 1;
  out.aggregated = false;
  out.badgeSuffix = '';
}

export class DenseDamageAggregator {
  private currentConfig: DamageAggregatorConfig;

  // Fixed zero-GC pre-allocated pools
  private readonly batchBuckets: ClusterBucket[];
  private readonly pendingBuckets: ClusterBucket[];
  private readonly pendingRaw: MutableRawHit[];
  private readonly outputPool: MutableAggregatedDamageSpawn[];
  private readonly outputView: AggregatedDamageSpawn[] = [];
  private readonly sortIndicesScratch: number[];
  private readonly keptIndicesScratch: number[] = [];

  // Buffered temporal coalescing state
  private pendingRawCount = 0;
  private pendingBucketCount = 0;
  private pendingHitCount = 0;
  private pendingOrderSeq = 0;
  private pendingClustered = false;
  private pendingHasCrit = false;
  private recentCritLoad = 0;
  private elapsedWindowMs = 0;

  constructor(config?: Partial<DamageAggregatorConfig>) {
    this.currentConfig = normalizeDamageAggregatorConfig(
      config,
      DEFAULT_DAMAGE_AGGREGATOR_CONFIG,
    );
    this.batchBuckets = Array.from({ length: MAX_BUCKETS }, createEmptyBucket);
    this.pendingBuckets = Array.from({ length: MAX_BUCKETS }, createEmptyBucket);
    this.pendingRaw = Array.from({ length: MAX_RAW_STAGING }, createEmptyRawHit);
    this.outputPool = Array.from({ length: MAX_BUCKETS }, createEmptyOutputItem);
    this.sortIndicesScratch = Array.from({ length: MAX_BUCKETS }, (_, i) => i);
  }

  get config(): DamageAggregatorConfig {
    return this.currentConfig;
  }

  get pendingCount(): number {
    return this.pendingHitCount;
  }

  get pendingElapsedMs(): number {
    return this.elapsedWindowMs;
  }

  setConfig(partial: Partial<DamageAggregatorConfig>): void {
    this.currentConfig = normalizeDamageAggregatorConfig(partial, this.currentConfig);
  }

  clear(): void {
    for (let i = 0; i < this.pendingRawCount; i += 1) {
      const raw = this.pendingRaw[i];
      if (raw) {
        clearRawHit(raw);
      }
    }
    for (let i = 0; i < this.pendingBucketCount; i += 1) {
      const bucket = this.pendingBuckets[i];
      if (bucket) {
        clearBucket(bucket);
      }
    }
    this.pendingRawCount = 0;
    this.pendingBucketCount = 0;
    this.pendingHitCount = 0;
    this.pendingOrderSeq = 0;
    this.pendingClustered = false;
    this.pendingHasCrit = false;
    this.recentCritLoad = 0;
    this.elapsedWindowMs = 0;
    this.outputView.length = 0;
  }

  aggregateBatch(
    hits: readonly DamageNumberSpawnParams[],
    activePopupCount = 0,
  ): readonly AggregatedDamageSpawn[] {
    const out = this.outputView;
    out.length = 0;
    if (hits.length === 0) {
      return out;
    }

    let validCount = 0;
    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      if (hit && Number.isFinite(hit.damage) && hit.damage > 0) {
        validCount += 1;
      }
    }
    if (validCount === 0) {
      return out;
    }

    const safeActive = sanitizeActiveCount(activePopupCount);
    const isDense =
      validCount >= this.currentConfig.burstThreshold ||
      safeActive >= this.currentConfig.denseActiveThreshold;

    if (!isDense) {
      let outIdx = 0;
      for (let i = 0; i < hits.length; i += 1) {
        const hit = hits[i];
        if (!hit || !Number.isFinite(hit.damage) || hit.damage <= 0) {
          continue;
        }
        const slot = this.acquireOutputSlot(outIdx);
        copySanitizedParamsToOutput(hit, slot);
        out.push(slot);
        outIdx += 1;
      }
      return out;
    }

    let bucketCount = 0;
    let orderSeq = 0;
    const radiusSq = this.currentConfig.clusterRadiusPx * this.currentConfig.clusterRadiusPx;

    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i];
      if (!hit || !Number.isFinite(hit.damage) || hit.damage <= 0) {
        continue;
      }
      bucketCount = this.ingestIntoBucketPool(
        this.batchBuckets,
        bucketCount,
        Number.isFinite(hit.x) ? hit.x : 0,
        Number.isFinite(hit.y) ? hit.y : 0,
        hit.damage,
        Boolean(hit.isCrit),
        Boolean(hit.armorMitigated),
        Boolean(hit.isRedline),
        sanitizeTargetId(hit.targetId),
        sanitizeOptionalCoord(hit.entityX),
        sanitizeOptionalCoord(hit.entityY),
        sanitizeOptionalRadius(hit.entityRadius),
        hit.bounds,
        sanitizeOptionalDelay(hit.revealDelayMs),
        orderSeq,
        radiusSq,
      );
      orderSeq += 1;
    }

    this.emitCappedBuckets(
      this.batchBuckets,
      bucketCount,
      safeActive,
      validCount >= this.currentConfig.burstThreshold,
    );

    for (let i = 0; i < bucketCount; i += 1) {
      const bucket = this.batchBuckets[i];
      if (bucket) {
        clearBucket(bucket);
      }
    }

    return out;
  }

  enqueue(hit: DamageNumberSpawnParams): boolean {
    if (!Number.isFinite(hit.damage) || hit.damage <= 0) {
      return false;
    }

    const x = Number.isFinite(hit.x) ? hit.x : 0;
    const y = Number.isFinite(hit.y) ? hit.y : 0;
    const damage = hit.damage;
    const isCrit = Boolean(hit.isCrit);
    const armorMitigated = Boolean(hit.armorMitigated);
    const isRedline = Boolean(hit.isRedline);
    const targetId = sanitizeTargetId(hit.targetId);
    const entityX = sanitizeOptionalCoord(hit.entityX);
    const entityY = sanitizeOptionalCoord(hit.entityY);
    const entityRadius = sanitizeOptionalRadius(hit.entityRadius);
    const bounds = hit.bounds;
    const revealDelayMs = sanitizeOptionalDelay(hit.revealDelayMs);

    if (!this.pendingClustered) {
      const nextCount = this.pendingRawCount + 1;
      if (nextCount < this.currentConfig.burstThreshold && this.pendingRawCount < MAX_RAW_STAGING) {
        const raw = this.pendingRaw[this.pendingRawCount];
        if (raw) {
          raw.x = x;
          raw.y = y;
          raw.damage = damage;
          raw.isCrit = isCrit;
          raw.armorMitigated = armorMitigated;
          raw.isRedline = isRedline;
          raw.targetId = targetId;
          raw.entityX = entityX;
          raw.entityY = entityY;
          raw.entityRadius = entityRadius;
          raw.bounds = bounds;
          raw.revealDelayMs = revealDelayMs;
          this.pendingRawCount = nextCount;
          this.pendingHitCount += 1;
          if (isCrit) {
            this.pendingHasCrit = true;
          }
          return true;
        }
      }
      this.promotePendingRawToBuckets();
    }

    const radiusSq = this.currentConfig.clusterRadiusPx * this.currentConfig.clusterRadiusPx;
    this.pendingBucketCount = this.ingestIntoBucketPool(
      this.pendingBuckets,
      this.pendingBucketCount,
      x,
      y,
      damage,
      isCrit,
      armorMitigated,
      isRedline,
      targetId,
      entityX,
      entityY,
      entityRadius,
      bounds,
      revealDelayMs,
      this.pendingOrderSeq,
      radiusSq,
    );
    this.pendingOrderSeq += 1;
    this.pendingHitCount += 1;
    if (isCrit) {
      this.pendingHasCrit = true;
    }
    return true;
  }

  flush(dtMs: number, activePopupCount = 0): readonly AggregatedDamageSpawn[] {
    const dt = sanitizeDtMs(dtMs);
    const safeActive = sanitizeActiveCount(activePopupCount);
    if (safeActive === 0) {
      this.recentCritLoad = 0;
    } else if (dt > 0 && this.recentCritLoad > 0) {
      this.recentCritLoad = Math.min(
        safeActive,
        Math.max(0, this.recentCritLoad - dt / CRIT_LOAD_DECAY_MS),
      );
    }

    if (this.pendingHitCount === 0) {
      this.elapsedWindowMs = 0;
      return EMPTY_AGGREGATED_OUTPUT;
    }

    const denseActive = safeActive >= this.currentConfig.denseActiveThreshold;

    const bpThreshold = this.currentConfig.backpressureThreshold ?? SATURATED_ACTIVE_THRESHOLD;
    const bpWindowMs = this.currentConfig.backpressureWindowMs ?? SATURATED_WINDOW_MS;
    const burstActive =
      this.pendingHitCount >= this.currentConfig.burstThreshold && safeActive > 0;
    const critColdStartActive =
      this.pendingHasCrit && (safeActive >= 4 || (safeActive >= 3 && this.recentCritLoad >= 2.5));

    if ((denseActive || burstActive || critColdStartActive) && this.currentConfig.windowMs > 0) {
      const saturatedWindow =
        safeActive >= bpThreshold ||
        (safeActive >= COLD_START_CRIT_THROTTLE_ACTIVE && this.pendingHitCount >= MAX_BUCKETS);
      const critSurgeWindow =
        this.pendingHasCrit && this.recentCritLoad >= 2.5 && safeActive >= 3;
      const effectiveWindowMs = saturatedWindow
        ? Math.max(
            this.currentConfig.windowMs,
            bpWindowMs,
            safeActive >= this.currentConfig.denseActiveThreshold &&
              this.pendingHitCount >= MAX_BUCKETS
              ? SATURATED_WINDOW_MS
              : 0,
          )
        : critSurgeWindow
          ? Math.max(this.currentConfig.windowMs, Math.min(bpWindowMs, CRIT_SURGE_WINDOW_MS))
          : this.currentConfig.windowMs;
      this.elapsedWindowMs += dt;
      if (this.elapsedWindowMs < effectiveWindowMs) {
        return EMPTY_AGGREGATED_OUTPUT;
      }
    }

    this.outputView.length = 0;
    return this.emitPending(denseActive, safeActive);
  }

  flushNow(activePopupCount = 0): readonly AggregatedDamageSpawn[] {
    if (this.pendingHitCount === 0) {
      this.elapsedWindowMs = 0;
      return EMPTY_AGGREGATED_OUTPUT;
    }

    this.outputView.length = 0;
    const safeActive = sanitizeActiveCount(activePopupCount);
    const denseActive = safeActive >= this.currentConfig.denseActiveThreshold;
    return this.emitPending(denseActive, safeActive);
  }

  private emitPending(denseActive: boolean, safeActive: number): readonly AggregatedDamageSpawn[] {
    const out = this.outputView;
    const bufferedMs = this.elapsedWindowMs;
    const critColdStartActive =
      this.pendingHasCrit && (safeActive >= 4 || (safeActive >= 3 && this.recentCritLoad >= 2.5));
    const isDense =
      denseActive ||
      this.pendingClustered ||
      this.pendingHitCount >= this.currentConfig.burstThreshold ||
      critColdStartActive;

    if (!isDense && !this.pendingClustered) {
      let emittedCrits = 0;
      for (let i = 0; i < this.pendingRawCount; i += 1) {
        const raw = this.pendingRaw[i];
        if (!raw) {
          continue;
        }
        const slot = this.acquireOutputSlot(i);
        copyRawHitToOutput(raw, slot);
        if (slot.isCrit) {
          emittedCrits += 1;
        }
        if (bufferedMs > 0 && slot.revealDelayMs !== undefined) {
          slot.revealDelayMs = Math.max(0, slot.revealDelayMs - bufferedMs);
        }
        out.push(slot);
        clearRawHit(raw);
      }
      if (emittedCrits > 0) {
        this.recentCritLoad += emittedCrits;
      }
      this.pendingRawCount = 0;
      this.pendingHitCount = 0;
      this.pendingOrderSeq = 0;
      this.pendingHasCrit = false;
      this.elapsedWindowMs = 0;
      return out;
    }

    if (!this.pendingClustered) {
      this.promotePendingRawToBuckets();
    }

    this.emitCappedBuckets(
      this.pendingBuckets,
      this.pendingBucketCount,
      safeActive,
      this.pendingHitCount >= this.currentConfig.burstThreshold,
    );
    let emittedCrits = 0;
    for (let i = 0; i < out.length; i += 1) {
      const slot = this.outputPool[i];
      if (slot) {
        if (slot.isCrit) {
          emittedCrits += 1;
        }
        if (bufferedMs > 0 && slot.revealDelayMs !== undefined) {
          slot.revealDelayMs = Math.max(0, slot.revealDelayMs - bufferedMs);
        }
      }
    }
    if (emittedCrits > 0) {
      this.recentCritLoad += emittedCrits;
    }

    for (let i = 0; i < this.pendingBucketCount; i += 1) {
      const bucket = this.pendingBuckets[i];
      if (bucket) {
        clearBucket(bucket);
      }
    }
    this.pendingBucketCount = 0;
    this.pendingRawCount = 0;
    this.pendingHitCount = 0;
    this.pendingOrderSeq = 0;
    this.pendingClustered = false;
    this.pendingHasCrit = false;
    this.elapsedWindowMs = 0;

    return out;
  }

  private promotePendingRawToBuckets(): void {
    const radiusSq = this.currentConfig.clusterRadiusPx * this.currentConfig.clusterRadiusPx;
    for (let i = 0; i < this.pendingRawCount; i += 1) {
      const raw = this.pendingRaw[i];
      if (!raw) {
        continue;
      }
      this.pendingBucketCount = this.ingestIntoBucketPool(
        this.pendingBuckets,
        this.pendingBucketCount,
        raw.x,
        raw.y,
        raw.damage,
        raw.isCrit,
        raw.armorMitigated,
        raw.isRedline,
        raw.targetId,
        raw.entityX,
        raw.entityY,
        raw.entityRadius,
        raw.bounds,
        raw.revealDelayMs,
        this.pendingOrderSeq,
        radiusSq,
      );
      this.pendingOrderSeq += 1;
      clearRawHit(raw);
    }
    this.pendingRawCount = 0;
    this.pendingClustered = true;
  }

  private acquireOutputSlot(index: number): MutableAggregatedDamageSpawn {
    let slot = this.outputPool[index];
    if (slot === undefined) {
      slot = createEmptyOutputItem();
      this.outputPool.push(slot);
    }
    return slot;
  }

  private ingestIntoBucketPool(
    buckets: ClusterBucket[],
    bucketCount: number,
    x: number,
    y: number,
    damage: number,
    isCrit: boolean,
    armorMitigated: boolean,
    isRedline: boolean,
    targetId: string | undefined,
    entityX: number | undefined,
    entityY: number | undefined,
    entityRadius: number | undefined,
    bounds: RenderRoadBounds | null | undefined,
    revealDelayMs: number | undefined,
    orderSeq: number,
    radiusSq: number,
  ): number {
    const tier = resolveTier(isCrit, armorMitigated);
    const isBossHit = entityRadius !== undefined && entityRadius >= LARGE_ENTITY_RADIUS_PX;
    const clusterRadiusPx = this.currentConfig.clusterRadiusPx;
    let bestInRadiusIdx = -1;
    let bestInRadiusDistSq = Number.POSITIVE_INFINITY;
    let bestSameTierSameBossIdx = -1;
    let bestSameTierSameBossDistSq = Number.POSITIVE_INFINITY;
    let bestSameTierIdx = -1;
    let bestSameTierDistSq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < bucketCount; i += 1) {
      const bucket = buckets[i];
      if (!bucket || !bucket.active || bucket.tier !== tier) {
        continue;
      }
      const dx = x - bucket.centroidX;
      const dy = y - bucket.centroidY;
      const distSq = dx * dx + dy * dy;
      const sameBoss = bucket.hasBossHit === isBossHit;
      if (distSq < bestSameTierDistSq) {
        bestSameTierDistSq = distSq;
        bestSameTierIdx = i;
      }
      if (sameBoss && distSq < bestSameTierSameBossDistSq) {
        bestSameTierSameBossDistSq = distSq;
        bestSameTierSameBossIdx = i;
      }
      if (sameBoss && distSq <= radiusSq && distSq < bestInRadiusDistSq) {
        bestInRadiusDistSq = distSq;
        bestInRadiusIdx = i;
      }
    }

    if (bestInRadiusIdx !== -1) {
      const target = buckets[bestInRadiusIdx];
      if (target) {
        addHitToBucket(
          target,
          x,
          y,
          damage,
          isRedline,
          targetId,
          entityX,
          entityY,
          entityRadius,
          bounds,
          revealDelayMs,
          clusterRadiusPx,
        );
      }
      return bucketCount;
    }

    if (bucketCount < MAX_BUCKETS) {
      const nextBucket = buckets[bucketCount];
      if (nextBucket) {
        initBucketFromHit(
          nextBucket,
          x,
          y,
          damage,
          isCrit,
          armorMitigated,
          isRedline,
          targetId,
          entityX,
          entityY,
          entityRadius,
          bounds,
          revealDelayMs,
          orderSeq,
        );
        return bucketCount + 1;
      }
    }

    // Pool is full (MAX_BUCKETS): fold into nearest same-tier bucket (preferring same Boss class).
    const fullTargetIdx =
      bestSameTierSameBossIdx !== -1 ? bestSameTierSameBossIdx : bestSameTierIdx;
    if (fullTargetIdx !== -1) {
      const target = buckets[fullTargetIdx];
      if (target) {
        addHitToBucket(
          target,
          x,
          y,
          damage,
          isRedline,
          targetId,
          entityX,
          entityY,
          entityRadius,
          bounds,
          revealDelayMs,
          clusterRadiusPx,
        );
      }
      return bucketCount;
    }

    // Pool is full and NO bucket of this tier exists yet: compact the closest pair of another tier
    // (preferring non-crit tiers so crit spatial resolution stays intact) and reuse the freed slot.
    const freedIndex = this.compactClosestSameTierPair(buckets, bucketCount);
    if (freedIndex !== -1) {
      const freedBucket = buckets[freedIndex];
      if (freedBucket) {
        initBucketFromHit(
          freedBucket,
          x,
          y,
          damage,
          isCrit,
          armorMitigated,
          isRedline,
          targetId,
          entityX,
          entityY,
          entityRadius,
          bounds,
          revealDelayMs,
          orderSeq,
        );
      }
    }
    return bucketCount;
  }

  private compactClosestSameTierPair(buckets: ClusterBucket[], bucketCount: number): number {
    let bestNonCritSameBossA = -1;
    let bestNonCritSameBossB = -1;
    let bestNonCritSameBossDistSq = Number.POSITIVE_INFINITY;
    let bestNonCritA = -1;
    let bestNonCritB = -1;
    let bestNonCritDistSq = Number.POSITIVE_INFINITY;
    let bestAnyA = -1;
    let bestAnyB = -1;
    let bestAnyDistSq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < bucketCount; i += 1) {
      const a = buckets[i];
      if (!a || !a.active) {
        continue;
      }
      for (let j = i + 1; j < bucketCount; j += 1) {
        const b = buckets[j];
        if (!b || !b.active || b.tier !== a.tier) {
          continue;
        }
        const dx = a.centroidX - b.centroidX;
        const dy = a.centroidY - b.centroidY;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestAnyDistSq) {
          bestAnyDistSq = distSq;
          bestAnyA = i;
          bestAnyB = j;
        }
        if (a.tier !== TIER_CRIT) {
          if (distSq < bestNonCritDistSq) {
            bestNonCritDistSq = distSq;
            bestNonCritA = i;
            bestNonCritB = j;
          }
          if (a.hasBossHit === b.hasBossHit && distSq < bestNonCritSameBossDistSq) {
            bestNonCritSameBossDistSq = distSq;
            bestNonCritSameBossA = i;
            bestNonCritSameBossB = j;
          }
        }
      }
    }

    const keepIdx =
      bestNonCritSameBossA !== -1
        ? bestNonCritSameBossA
        : bestNonCritA !== -1
          ? bestNonCritA
          : bestAnyA;
    const dropIdx =
      bestNonCritSameBossB !== -1
        ? bestNonCritSameBossB
        : bestNonCritB !== -1
          ? bestNonCritB
          : bestAnyB;
    if (keepIdx === -1 || dropIdx === -1) {
      return -1;
    }
    const keepBucket = buckets[keepIdx];
    const dropBucket = buckets[dropIdx];
    if (!keepBucket || !dropBucket) {
      return -1;
    }
    mergeBucketInto(keepBucket, dropBucket, this.currentConfig.clusterRadiusPx);
    clearBucket(dropBucket);
    return dropIdx;
  }

  private emitCappedBuckets(
    buckets: ClusterBucket[],
    bucketCount: number,
    safeActive = 0,
    isBurst = false,
  ): void {
    const out = this.outputView;
    out.length = 0;
    if (bucketCount <= 0) {
      return;
    }

    const sortIndices = this.sortIndicesScratch;
    for (let i = 0; i < bucketCount; i += 1) {
      sortIndices[i] = i;
    }
    sortIndicesInPlace(sortIndices, bucketCount, buckets);

    const baseCap = this.currentConfig.maxEmitPerFlush;
    const bpThreshold = this.currentConfig.backpressureThreshold ?? SATURATED_ACTIVE_THRESHOLD;
    const cap =
      safeActive >= bpThreshold ||
      safeActive >= SATURATED_ACTIVE_THRESHOLD ||
      safeActive >= COLD_START_CRIT_THROTTLE_ACTIVE ||
      (isBurst && safeActive >= 4)
        ? Math.min(baseCap, SATURATED_MAX_EMIT)
        : isBurst
          ? Math.min(baseCap, BUSY_MAX_EMIT)
          : baseCap;
    const critSlotLimit =
      safeActive >= 4 ||
      safeActive >= bpThreshold ||
      (safeActive >= 3 && this.recentCritLoad >= 2.5)
        ? 1
        : isBurst
          ? Math.min(cap, MAX_CRIT_SLOTS_WHEN_BUSY)
          : cap;

    let critBucketTotal = 0;
    if (critSlotLimit < cap) {
      for (let i = 0; i < bucketCount; i += 1) {
        if (buckets[i]?.tier === TIER_CRIT) {
          critBucketTotal += 1;
        }
      }
    }

    if (bucketCount <= cap && critBucketTotal <= critSlotLimit) {
      for (let i = 0; i < bucketCount; i += 1) {
        const idx = sortIndices[i];
        const bucket = idx !== undefined ? buckets[idx] : undefined;
        if (!bucket) {
          continue;
        }
        const slot = this.acquireOutputSlot(out.length);
        copyBucketToOutput(bucket, slot);
        out.push(slot);
      }
      return;
    }

    for (let i = 0; i < bucketCount; i += 1) {
      const bucket = buckets[i];
      if (bucket) {
        bucket.kept = false;
      }
    }

    const keptIndices = this.keptIndicesScratch;
    keptIndices.length = 0;

    let hasCritKept = false;
    let hasNormalKept = false;
    let hasArmoredKept = false;
    let keptCritCount = 0;

    // Pass 1: reserve at least one kept slot per present tier (crit -> normal -> armored)
    // so every tier stays pure and never dilutes into another tier during overflow folding.
    for (let i = 0; i < bucketCount && keptIndices.length < cap; i += 1) {
      const idx = sortIndices[i];
      if (idx === undefined) {
        continue;
      }
      const bucket = buckets[idx];
      if (!bucket) {
        continue;
      }
      if (bucket.tier === TIER_CRIT && !hasCritKept) {
        bucket.kept = true;
        hasCritKept = true;
        keptCritCount += 1;
        keptIndices.push(idx);
      } else if (bucket.tier === TIER_NORMAL && !hasNormalKept) {
        bucket.kept = true;
        hasNormalKept = true;
        keptIndices.push(idx);
      } else if (bucket.tier === TIER_ARMORED && !hasArmoredKept) {
        bucket.kept = true;
        hasArmoredKept = true;
        keptIndices.push(idx);
      }
    }

    // Pass 2: fill remaining emission budget prioritizing crits (up to critSlotLimit when busy) then normals/armored.
    for (let i = 0; i < bucketCount && keptIndices.length < cap; i += 1) {
      const idx = sortIndices[i];
      if (idx === undefined) {
        continue;
      }
      const bucket = buckets[idx];
      if (!bucket || bucket.kept) {
        continue;
      }
      if (bucket.tier === TIER_CRIT && keptCritCount >= critSlotLimit) {
        continue;
      }
      bucket.kept = true;
      if (bucket.tier === TIER_CRIT) {
        keptCritCount += 1;
      }
      keptIndices.push(idx);
    }

    // Pass 3: fold overflow buckets into the nearest kept bucket of the same tier
    // (preferring same Boss class first; 100% damage conservation, deterministic tie-breaking).
    const clusterRadiusPx = this.currentConfig.clusterRadiusPx;
    for (let i = 0; i < bucketCount; i += 1) {
      const overflow = buckets[i];
      if (!overflow || !overflow.active || overflow.kept) {
        continue;
      }
      let bestSameTierSameBossIdx = -1;
      let bestSameTierSameBossDistSq = Number.POSITIVE_INFINITY;
      let bestSameTierIdx = -1;
      let bestSameTierDistSq = Number.POSITIVE_INFINITY;
      let bestNonCritFallbackIdx = -1;
      let bestNonCritFallbackDistSq = Number.POSITIVE_INFINITY;
      let bestAnyFallbackIdx = -1;
      let bestAnyFallbackDistSq = Number.POSITIVE_INFINITY;

      for (let k = 0; k < keptIndices.length; k += 1) {
        const keptIdx = keptIndices[k];
        if (keptIdx === undefined) {
          continue;
        }
        const kept = buckets[keptIdx];
        if (!kept) {
          continue;
        }
        const dx = overflow.centroidX - kept.centroidX;
        const dy = overflow.centroidY - kept.centroidY;
        const distSq = dx * dx + dy * dy;

        if (kept.tier === overflow.tier) {
          if (kept.hasBossHit === overflow.hasBossHit && distSq < bestSameTierSameBossDistSq) {
            bestSameTierSameBossDistSq = distSq;
            bestSameTierSameBossIdx = keptIdx;
          }
          if (distSq < bestSameTierDistSq) {
            bestSameTierDistSq = distSq;
            bestSameTierIdx = keptIdx;
          }
        }
        if (kept.tier !== TIER_CRIT && distSq < bestNonCritFallbackDistSq) {
          bestNonCritFallbackDistSq = distSq;
          bestNonCritFallbackIdx = keptIdx;
        }
        if (distSq < bestAnyFallbackDistSq) {
          bestAnyFallbackDistSq = distSq;
          bestAnyFallbackIdx = keptIdx;
        }
      }

      const targetIdx =
        bestSameTierSameBossIdx !== -1
          ? bestSameTierSameBossIdx
          : bestSameTierIdx !== -1
            ? bestSameTierIdx
            : bestNonCritFallbackIdx !== -1
              ? bestNonCritFallbackIdx
              : bestAnyFallbackIdx;
      const target = targetIdx !== -1 ? buckets[targetIdx] : undefined;
      if (target) {
        mergeBucketInto(target, overflow, clusterRadiusPx);
      }
      overflow.active = false;
    }

    sortIndicesInPlace(keptIndices, keptIndices.length, buckets);

    for (let i = 0; i < keptIndices.length; i += 1) {
      const idx = keptIndices[i];
      const bucket = idx !== undefined ? buckets[idx] : undefined;
      if (!bucket) {
        continue;
      }
      const slot = this.acquireOutputSlot(out.length);
      copyBucketToOutput(bucket, slot);
      out.push(slot);
    }
  }
}
