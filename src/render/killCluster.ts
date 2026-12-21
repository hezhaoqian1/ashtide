import { DEFAULT_ACCESSIBILITY, clamp, clamp01, sanitizeDtMs } from './config';
import type { AccessibilitySettings } from './config';

export type AccessibilityConfig = AccessibilitySettings;

export type KillBurstTier = 'single' | 'sweep' | 'collapse';

export interface KillSample {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly kind: string;
  readonly isBoss: boolean;
  readonly overkillDamage: number;
  readonly angle: number;
  readonly isCrit?: boolean | undefined;
  readonly colorHex?: number | undefined;
}

export interface KillClusterConfig {
  readonly mergeWindowMs?: number | undefined;
  readonly clusterRadiusPx?: number | undefined;
  readonly maxClusters?: number | undefined;
  readonly totalParticleCap?: number | undefined;
  readonly maxRingsPerFlush?: number | undefined;
}

export interface ResolvedKillClusterConfig {
  readonly mergeWindowMs: number;
  readonly clusterRadiusPx: number;
  readonly maxClusters: number;
  readonly totalParticleCap: number;
  readonly maxRingsPerFlush: number;
}

export interface KillClusterOutput {
  readonly tier: KillBurstTier;
  readonly count: number;
  readonly x: number;
  readonly y: number;
  readonly spanRadius: number;
  readonly angle: number;
  readonly isBoss: boolean;
  readonly hasCrit: boolean;
  readonly particleBudget: number;
  readonly ringCount: number;
  readonly ringRadius: number;
  readonly ringAlpha: number;
  readonly chainPointsX: readonly number[];
  readonly chainPointsY: readonly number[];
  readonly chainPointCount: number;
  readonly shakePower: number;
  readonly calloutText: string | null;
  readonly colorHex: number;
}

export const MAX_CLUSTERS = 8;
export const MAX_CHAIN_POINTS = 6;
export const DEFAULT_MERGE_WINDOW_MS = 55;
export const DEFAULT_CLUSTER_RADIUS_PX = 96;
export const DEFAULT_TOTAL_PARTICLE_CAP = 42;
export const DEFAULT_MAX_RINGS_PER_FLUSH = 3;

const DEFAULT_ASH_COLOR_HEX = 0x8d8980;
const MIN_SPAN_RADIUS_PX = 18;
const MAX_SPAN_RADIUS_PX = 140;
const HORDE_COMPRESS_MIN_KILLS = 20;
const HORDE_COMPRESS_TARGET_CLUSTERS = 4;
const MAX_SAFE_RADIUS = 1e4;
const MAX_SAFE_OVERKILL = 1e12;
const MAX_SAFE_ACCESSIBILITY_INTENSITY = 1e6;

const CALLOUT_CACHE_MAX = 64;
const CALLOUT_CACHE: readonly (string | null)[] = Array.from(
  { length: CALLOUT_CACHE_MAX + 1 },
  (_, count) => {
    if (count < 4) {
      return null;
    }
    return count >= 8 ? `连灭 ×${count}` : `扫倒 ×${count}`;
  },
);

interface ClusterScratch {
  active: boolean;
  count: number;
  sumX: number;
  sumY: number;
  centroidX: number;
  centroidY: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  maxSampleRadius: number;
  vecX: number;
  vecY: number;
  fallbackAngle: number;
  isBoss: boolean;
  hasCrit: boolean;
  totalOverkill: number;
  dominantOverkill: number;
  colorHex: number;
  chainX: number[];
  chainY: number[];
  chainCount: number;
  samplesSeen: number;
}

interface MutableKillClusterOutput {
  tier: KillBurstTier;
  count: number;
  x: number;
  y: number;
  spanRadius: number;
  angle: number;
  isBoss: boolean;
  hasCrit: boolean;
  particleBudget: number;
  ringCount: number;
  ringRadius: number;
  ringAlpha: number;
  chainPointsX: number[];
  chainPointsY: number[];
  chainPointCount: number;
  shakePower: number;
  calloutText: string | null;
  colorHex: number;
}

function createZeroChainArray(): number[] {
  return [0, 0, 0, 0, 0, 0];
}

function createClusterScratch(): ClusterScratch {
  return {
    active: false,
    count: 0,
    sumX: 0,
    sumY: 0,
    centroidX: 0,
    centroidY: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    maxSampleRadius: 0,
    vecX: 0,
    vecY: 0,
    fallbackAngle: 0,
    isBoss: false,
    hasCrit: false,
    totalOverkill: 0,
    dominantOverkill: 0,
    colorHex: DEFAULT_ASH_COLOR_HEX,
    chainX: createZeroChainArray(),
    chainY: createZeroChainArray(),
    chainCount: 0,
    samplesSeen: 0,
  };
}

function createOutputSlot(): MutableKillClusterOutput {
  return {
    tier: 'single',
    count: 0,
    x: 0,
    y: 0,
    spanRadius: MIN_SPAN_RADIUS_PX,
    angle: 0,
    isBoss: false,
    hasCrit: false,
    particleBudget: 0,
    ringCount: 0,
    ringRadius: 0,
    ringAlpha: 0,
    chainPointsX: createZeroChainArray(),
    chainPointsY: createZeroChainArray(),
    chainPointCount: 0,
    shakePower: 0,
    calloutText: null,
    colorHex: DEFAULT_ASH_COLOR_HEX,
  };
}

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function resolveAccessibilityIntensity(value: number | undefined, fallback: number): number {
  if (value === undefined) {
    return fallback;
  }
  if (!Number.isFinite(value) || value <= 0 || value > MAX_SAFE_ACCESSIBILITY_INTENSITY) {
    return 0;
  }
  return clamp01(value);
}

function blendFiniteConvex(a: number, b: number, rawRatio: number): number {
  if (a === b) {
    return a;
  }
  const r = rawRatio <= 0 ? 0 : rawRatio >= 1 ? 1 : rawRatio;
  if (r === 0) {
    return a;
  }
  if (r === 1) {
    return b;
  }
  const lo = a < b ? a : b;
  const hi = a < b ? b : a;
  const blended = a * (1 - r) + b * r;
  if (!Number.isFinite(blended)) {
    return blended > 0 ? hi : blended < 0 ? lo : a * 0.5 + b * 0.5;
  }
  return blended < lo ? lo : blended > hi ? hi : blended;
}

function sanitizeColorHex(colorHex: number | undefined): number {
  if (colorHex === undefined || !Number.isFinite(colorHex)) {
    return DEFAULT_ASH_COLOR_HEX;
  }
  return Math.floor(clamp(colorHex, 0, 0xffffff));
}

function resolveCalloutText(count: number): string | null {
  if (count < 4) {
    return null;
  }
  if (count <= CALLOUT_CACHE_MAX) {
    return CALLOUT_CACHE[count] ?? null;
  }
  return `连灭 ×${count}`;
}

function resolveTier(count: number, isBoss: boolean): KillBurstTier {
  if (isBoss || count >= 8) {
    return 'collapse';
  }
  if (count >= 3) {
    return 'sweep';
  }
  return 'single';
}

function resolveTierParticleCap(tier: KillBurstTier): number {
  switch (tier) {
    case 'single':
      return 10;
    case 'sweep':
      return 18;
    case 'collapse':
      return 28;
  }
}

function resolveDesiredParticles(
  tier: KillBurstTier,
  count: number,
  isBoss: boolean,
  totalOverkill: number,
): number {
  const highOverkill = totalOverkill >= count * 35;
  switch (tier) {
    case 'single': {
      const base = count >= 2 ? 9 : 7;
      return clamp(base + (highOverkill ? 1 : 0), 6, 10);
    }
    case 'sweep': {
      const scaled = Math.round(10 + count * 1.25 + (highOverkill ? 1 : 0));
      return clamp(scaled, 12, 18);
    }
    case 'collapse': {
      if (isBoss) {
        const bossScaled = Math.round(24 + Math.min(4, Math.log2(Math.max(1, count))));
        return clamp(bossScaled, 24, 28);
      }
      const collapseScaled = Math.round(17 + Math.log2(Math.max(2, count)) * 2.2);
      return clamp(collapseScaled, 20, 28);
    }
  }
}

function resolveRawShakePower(tier: KillBurstTier, count: number, isBoss: boolean): number {
  if (isBoss) {
    return 0.55;
  }
  switch (tier) {
    case 'single':
      return count <= 1 ? 0.1 : Math.min(0.14, 0.1 + 0.03 * Math.log2(count));
    case 'sweep':
      return Math.min(0.24, 0.16 + 0.035 * Math.log2(Math.max(2, count)));
    case 'collapse':
      return Math.min(0.38, 0.26 + 0.03 * Math.log2(Math.max(2, count)));
  }
}

function resolveRingAlpha(
  tier: KillBurstTier,
  isBoss: boolean,
  ringCount: number,
  flashEnabled: boolean,
  flashIntensity: number,
): number {
  if (ringCount <= 0) {
    return 0;
  }
  let mutedAshAlpha: number;
  let peakFlashAlpha: number;
  if (isBoss) {
    mutedAshAlpha = 0.34;
    peakFlashAlpha = 0.78;
  } else if (tier === 'collapse') {
    mutedAshAlpha = 0.32;
    peakFlashAlpha = 0.74;
  } else if (tier === 'sweep') {
    mutedAshAlpha = 0.28;
    peakFlashAlpha = 0.68;
  } else {
    mutedAshAlpha = 0.22;
    peakFlashAlpha = 0.56;
  }
  if (!flashEnabled) {
    return mutedAshAlpha;
  }
  const intensity = clamp01(flashIntensity);
  return mutedAshAlpha + (peakFlashAlpha - mutedAshAlpha) * intensity;
}

function resolveRingRadius(tier: KillBurstTier, spanRadius: number, isBoss: boolean, ringCount: number): number {
  if (ringCount <= 0) {
    return 0;
  }
  if (tier === 'collapse') {
    return clamp(spanRadius * (isBoss ? 1.55 : 1.45), 68, 196);
  }
  if (tier === 'sweep') {
    return clamp(spanRadius * 1.35, 48, 128);
  }
  return clamp(spanRadius * 1.45, 26, 64);
}

export function normalizeKillClusterConfig(config?: KillClusterConfig): ResolvedKillClusterConfig {
  const mergeWindowMs = Math.max(0, finiteOr(config?.mergeWindowMs, DEFAULT_MERGE_WINDOW_MS));
  const clusterRadiusPx = Math.max(8, finiteOr(config?.clusterRadiusPx, DEFAULT_CLUSTER_RADIUS_PX));
  const maxClusters = Math.floor(
    clamp(finiteOr(config?.maxClusters, MAX_CLUSTERS), 1, MAX_CLUSTERS),
  );
  const totalParticleCap = Math.max(
    1,
    Math.floor(finiteOr(config?.totalParticleCap, DEFAULT_TOTAL_PARTICLE_CAP)),
  );
  const maxRingsPerFlush = Math.max(
    0,
    Math.floor(finiteOr(config?.maxRingsPerFlush, DEFAULT_MAX_RINGS_PER_FLUSH)),
  );
  return {
    mergeWindowMs,
    clusterRadiusPx,
    maxClusters,
    totalParticleCap,
    maxRingsPerFlush,
  };
}

export class KillClusterer {
  private resolvedConfig: ResolvedKillClusterConfig;
  private readonly pendingPool: ClusterScratch[];
  private pendingClusterCount = 0;
  private pendingKillTotal = 0;
  private pendingElapsedMs = 0;

  private readonly batchPool: ClusterScratch[];
  private readonly outputPool: MutableKillClusterOutput[];
  private readonly outputView: KillClusterOutput[] = [];

  private readonly orderScratch: number[];
  private readonly desiredParticlesScratch: number[];
  private readonly tierCapScratch: number[];
  private readonly chainMergeXScratch: number[];
  private readonly chainMergeYScratch: number[];
  private readonly chainProjScratch: number[];

  constructor(config?: KillClusterConfig) {
    this.resolvedConfig = normalizeKillClusterConfig(config);
    this.pendingPool = Array.from({ length: MAX_CLUSTERS }, createClusterScratch);
    this.batchPool = Array.from({ length: MAX_CLUSTERS }, createClusterScratch);
    this.outputPool = Array.from({ length: MAX_CLUSTERS }, createOutputSlot);
    this.orderScratch = Array.from({ length: MAX_CLUSTERS }, () => 0);
    this.desiredParticlesScratch = Array.from({ length: MAX_CLUSTERS }, () => 0);
    this.tierCapScratch = Array.from({ length: MAX_CLUSTERS }, () => 0);
    this.chainMergeXScratch = createZeroChainArray();
    this.chainMergeYScratch = createZeroChainArray();
    this.chainProjScratch = createZeroChainArray();
  }

  get config(): ResolvedKillClusterConfig {
    return this.resolvedConfig;
  }

  get pendingCount(): number {
    return this.pendingKillTotal;
  }

  get windowElapsedMs(): number {
    return this.pendingElapsedMs;
  }

  setConfig(config: KillClusterConfig): void {
    if (!config || typeof config !== 'object') {
      return;
    }
    this.resolvedConfig = normalizeKillClusterConfig({
      mergeWindowMs: config.mergeWindowMs ?? this.resolvedConfig.mergeWindowMs,
      clusterRadiusPx: config.clusterRadiusPx ?? this.resolvedConfig.clusterRadiusPx,
      maxClusters: config.maxClusters ?? this.resolvedConfig.maxClusters,
      totalParticleCap: config.totalParticleCap ?? this.resolvedConfig.totalParticleCap,
      maxRingsPerFlush: config.maxRingsPerFlush ?? this.resolvedConfig.maxRingsPerFlush,
    });
  }

  reset(): void {
    for (let i = 0; i < this.pendingClusterCount; i += 1) {
      const slot = this.pendingPool[i];
      if (slot) {
        slot.active = false;
        slot.count = 0;
        slot.chainCount = 0;
      }
    }
    this.pendingClusterCount = 0;
    this.pendingKillTotal = 0;
    this.pendingElapsedMs = 0;
    this.outputView.length = 0;
  }

  push(kill: KillSample): void {
    if (!kill || typeof kill !== 'object') {
      return;
    }
    this.pendingClusterCount = this.ingestSample(
      this.pendingPool,
      this.pendingClusterCount,
      kill,
    );
    this.pendingKillTotal += 1;
  }

  flushReady(
    dtMs: number,
    accessibility: Partial<AccessibilityConfig> = DEFAULT_ACCESSIBILITY,
  ): readonly KillClusterOutput[] {
    if (this.pendingKillTotal === 0) {
      this.pendingElapsedMs = 0;
      this.outputView.length = 0;
      return this.outputView;
    }

    if (
      !Number.isFinite(this.pendingElapsedMs) ||
      this.pendingElapsedMs < 0 ||
      this.pendingElapsedMs === 0
    ) {
      this.pendingElapsedMs = 0;
    }
    const dt = sanitizeDtMs(dtMs);
    this.pendingElapsedMs += dt;

    if (this.pendingElapsedMs < this.resolvedConfig.mergeWindowMs) {
      this.outputView.length = 0;
      return this.outputView;
    }

    return this.flushPendingInternal(accessibility);
  }

  flushNow(
    accessibility: Partial<AccessibilityConfig> = DEFAULT_ACCESSIBILITY,
  ): readonly KillClusterOutput[] {
    if (this.pendingKillTotal === 0) {
      this.pendingElapsedMs = 0;
      this.outputView.length = 0;
      return this.outputView;
    }
    return this.flushPendingInternal(accessibility);
  }

  clusterBatch(
    kills: readonly KillSample[],
    accessibility: Partial<AccessibilityConfig> = DEFAULT_ACCESSIBILITY,
  ): readonly KillClusterOutput[] {
    if (
      !kills ||
      typeof kills !== 'object' ||
      typeof kills.length !== 'number' ||
      !Number.isFinite(kills.length) ||
      kills.length <= 0
    ) {
      this.outputView.length = 0;
      return this.outputView;
    }
    const inputLength = kills.length;

    let activeCount = 0;
    let validCount = 0;
    for (let i = 0; i < inputLength; i += 1) {
      const sample = kills[i];
      if (!sample || typeof sample !== 'object') {
        continue;
      }
      activeCount = this.ingestSample(this.batchPool, activeCount, sample);
      validCount += 1;
    }

    const finalCount = this.consolidatePool(this.batchPool, activeCount, validCount);
    return this.finalizePool(this.batchPool, finalCount, accessibility);
  }

  private flushPendingInternal(
    accessibility: Partial<AccessibilityConfig>,
  ): readonly KillClusterOutput[] {
    const activeCount = this.pendingClusterCount;
    const totalKills = this.pendingKillTotal;
    const finalCount = this.consolidatePool(this.pendingPool, activeCount, totalKills);
    const result = this.finalizePool(this.pendingPool, finalCount, accessibility);

    for (let i = 0; i < finalCount; i += 1) {
      const slot = this.pendingPool[i];
      if (slot) {
        slot.active = false;
        slot.count = 0;
        slot.chainCount = 0;
      }
    }
    this.pendingClusterCount = 0;
    this.pendingKillTotal = 0;
    this.pendingElapsedMs = 0;
    return result;
  }

  private ingestSample(
    pool: ClusterScratch[],
    activeCount: number,
    kill: KillSample,
  ): number {
    if (!kill || typeof kill !== 'object') {
      return activeCount;
    }
    const x = Number.isFinite(kill.x) ? kill.x : 0;
    const y = Number.isFinite(kill.y) ? kill.y : 0;
    const radius =
      Number.isFinite(kill.radius) && kill.radius > 0
        ? Math.min(kill.radius, MAX_SAFE_RADIUS)
        : 16;
    const overkill =
      Number.isFinite(kill.overkillDamage) && kill.overkillDamage > 0
        ? Math.min(kill.overkillDamage, MAX_SAFE_OVERKILL)
        : 0;
    const angle = Number.isFinite(kill.angle) ? kill.angle : 0;
    const isBoss = kill.isBoss === true;
    const isCrit = kill.isCrit === true;
    const colorHex = sanitizeColorHex(kill.colorHex);

    const radiusSq = this.resolvedConfig.clusterRadiusPx * this.resolvedConfig.clusterRadiusPx;
    let nearestIndex = -1;
    let nearestDistSq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < activeCount; i += 1) {
      const cluster = pool[i];
      if (!cluster) {
        continue;
      }
      const dx = x - cluster.centroidX;
      const dy = y - cluster.centroidY;
      const distSq = dx * dx + dy * dy;
      if (nearestIndex === -1 || distSq < nearestDistSq) {
        nearestDistSq = distSq;
        nearestIndex = i;
      }
    }

    if (nearestIndex !== -1 && nearestDistSq <= radiusSq) {
      const target = pool[nearestIndex];
      if (target) {
        this.appendSampleToCluster(target, x, y, radius, overkill, angle, isBoss, isCrit, colorHex);
      }
      return activeCount;
    }

    if (activeCount < this.resolvedConfig.maxClusters) {
      const fresh = pool[activeCount];
      if (fresh) {
        this.initClusterFromSample(fresh, x, y, radius, overkill, angle, isBoss, isCrit, colorHex);
        return activeCount + 1;
      }
    }

    if (nearestIndex !== -1) {
      const overflowTarget = pool[nearestIndex];
      if (overflowTarget) {
        this.appendSampleToCluster(
          overflowTarget,
          x,
          y,
          radius,
          overkill,
          angle,
          isBoss,
          isCrit,
          colorHex,
        );
      }
    }
    return activeCount;
  }

  private initClusterFromSample(
    cluster: ClusterScratch,
    x: number,
    y: number,
    radius: number,
    overkill: number,
    angle: number,
    isBoss: boolean,
    isCrit: boolean,
    colorHex: number,
  ): void {
    const weight = 1 + Math.min(4, overkill * 0.025) + (isBoss ? 2 : 0);
    cluster.active = true;
    cluster.count = 1;
    cluster.sumX = x;
    cluster.sumY = y;
    cluster.centroidX = x;
    cluster.centroidY = y;
    cluster.minX = x;
    cluster.maxX = x;
    cluster.minY = y;
    cluster.maxY = y;
    cluster.maxSampleRadius = radius;
    cluster.vecX = Math.cos(angle) * weight;
    cluster.vecY = Math.sin(angle) * weight;
    cluster.fallbackAngle = angle;
    cluster.isBoss = isBoss;
    cluster.hasCrit = isCrit;
    cluster.totalOverkill = overkill;
    cluster.dominantOverkill = overkill;
    cluster.colorHex = colorHex;
    cluster.chainX[0] = x;
    cluster.chainY[0] = y;
    cluster.chainCount = 1;
    cluster.samplesSeen = 1;
  }

  private appendSampleToCluster(
    cluster: ClusterScratch,
    x: number,
    y: number,
    radius: number,
    overkill: number,
    angle: number,
    isBoss: boolean,
    isCrit: boolean,
    colorHex: number,
  ): void {
    const nextCount = cluster.count + 1;
    const weight = 1 + Math.min(4, overkill * 0.025) + (isBoss ? 2 : 0);
    cluster.count = nextCount;
    if (isCrit) {
      cluster.hasCrit = true;
    }
    cluster.sumX += x;
    cluster.sumY += y;
    const cx = cluster.sumX / nextCount;
    const cy = cluster.sumY / nextCount;
    const sampleRatio = 1 / nextCount;
    cluster.centroidX = Number.isFinite(cx)
      ? cx
      : blendFiniteConvex(cluster.centroidX, x, sampleRatio);
    cluster.centroidY = Number.isFinite(cy)
      ? cy
      : blendFiniteConvex(cluster.centroidY, y, sampleRatio);

    if (x < cluster.minX) {
      cluster.minX = x;
    }
    if (x > cluster.maxX) {
      cluster.maxX = x;
    }
    if (y < cluster.minY) {
      cluster.minY = y;
    }
    if (y > cluster.maxY) {
      cluster.maxY = y;
    }
    if (radius > cluster.maxSampleRadius) {
      cluster.maxSampleRadius = radius;
    }

    cluster.vecX += Math.cos(angle) * weight;
    cluster.vecY += Math.sin(angle) * weight;
    cluster.totalOverkill = Math.min(MAX_SAFE_OVERKILL, cluster.totalOverkill + overkill);

    if (isBoss && !cluster.isBoss) {
      cluster.isBoss = true;
      cluster.dominantOverkill = overkill;
      cluster.colorHex = colorHex;
      cluster.fallbackAngle = angle;
    } else if (isBoss === cluster.isBoss && overkill > cluster.dominantOverkill) {
      cluster.dominantOverkill = overkill;
      cluster.colorHex = colorHex;
    }

    cluster.samplesSeen += 1;
    if (cluster.chainCount < MAX_CHAIN_POINTS) {
      const idx = cluster.chainCount;
      cluster.chainX[idx] = x;
      cluster.chainY[idx] = y;
      cluster.chainCount = idx + 1;
    } else if ((cluster.samplesSeen & 1) === 0) {
      // Deterministic stride replacement on slots 2..5 keeps anchor endpoints and spans large collapses.
      const replaceIdx = 2 + ((cluster.samplesSeen >>> 1) % (MAX_CHAIN_POINTS - 2));
      cluster.chainX[replaceIdx] = x;
      cluster.chainY[replaceIdx] = y;
    }
  }

  private consolidatePool(
    pool: ClusterScratch[],
    initialCount: number,
    totalKills: number,
  ): number {
    let activeCount = initialCount;
    const radiusSq = this.resolvedConfig.clusterRadiusPx * this.resolvedConfig.clusterRadiusPx;

    // Pass 1: merge any clusters whose running centroids drifted within clusterRadiusPx.
    while (activeCount > 1) {
      let bestA = -1;
      let bestB = -1;
      let bestDistSq = radiusSq;

      for (let i = 0; i < activeCount; i += 1) {
        const a = pool[i];
        if (!a) {
          continue;
        }
        for (let j = i + 1; j < activeCount; j += 1) {
          const b = pool[j];
          if (!b) {
            continue;
          }
          const dx = a.centroidX - b.centroidX;
          const dy = a.centroidY - b.centroidY;
          const distSq = dx * dx + dy * dy;
          if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            bestA = i;
            bestB = j;
          }
        }
      }

      if (bestA === -1 || bestB === -1) {
        break;
      }
      activeCount = this.mergeClustersInPool(pool, activeCount, bestA, bestB);
    }

    // Pass 2: honor maxClusters (in case config shrank mid-window) and during massive simultaneous
    // horde collapses (20+ kills), coalesce nearest clusters down to at most 4 dramatic ash-collapse zones.
    const hordeTarget =
      totalKills >= HORDE_COMPRESS_MIN_KILLS
        ? Math.min(HORDE_COMPRESS_TARGET_CLUSTERS, this.resolvedConfig.maxClusters)
        : this.resolvedConfig.maxClusters;
    if (activeCount > hordeTarget) {
      while (activeCount > hordeTarget) {
        let bestA = -1;
        let bestB = -1;
        let bestDistSq = Number.POSITIVE_INFINITY;

        for (let i = 0; i < activeCount; i += 1) {
          const a = pool[i];
          if (!a) {
            continue;
          }
          for (let j = i + 1; j < activeCount; j += 1) {
            const b = pool[j];
            if (!b) {
              continue;
            }
            const dx = a.centroidX - b.centroidX;
            const dy = a.centroidY - b.centroidY;
            const distSq = dx * dx + dy * dy;
            if (bestA === -1 || distSq < bestDistSq) {
              bestDistSq = distSq;
              bestA = i;
              bestB = j;
            }
          }
        }

        if (bestA === -1 || bestB === -1) {
          break;
        }
        activeCount = this.mergeClustersInPool(pool, activeCount, bestA, bestB);
      }
    }

    return activeCount;
  }

  private mergeClustersInPool(
    pool: ClusterScratch[],
    activeCount: number,
    indexA: number,
    indexB: number,
  ): number {
    const a = pool[indexA];
    const b = pool[indexB];
    if (!a || !b) {
      return activeCount;
    }

    const prevCountA = a.count;
    const totalCount = prevCountA + b.count;
    a.count = totalCount;
    a.sumX += b.sumX;
    a.sumY += b.sumY;
    const cx = a.sumX / totalCount;
    const cy = a.sumY / totalCount;
    const ratioB = b.count / totalCount;
    a.centroidX = Number.isFinite(cx)
      ? cx
      : blendFiniteConvex(a.centroidX, b.centroidX, ratioB);
    a.centroidY = Number.isFinite(cy)
      ? cy
      : blendFiniteConvex(a.centroidY, b.centroidY, ratioB);

    if (b.minX < a.minX) {
      a.minX = b.minX;
    }
    if (b.maxX > a.maxX) {
      a.maxX = b.maxX;
    }
    if (b.minY < a.minY) {
      a.minY = b.minY;
    }
    if (b.maxY > a.maxY) {
      a.maxY = b.maxY;
    }
    if (b.maxSampleRadius > a.maxSampleRadius) {
      a.maxSampleRadius = b.maxSampleRadius;
    }

    a.vecX += b.vecX;
    a.vecY += b.vecY;
    a.totalOverkill = Math.min(MAX_SAFE_OVERKILL, a.totalOverkill + b.totalOverkill);
    a.hasCrit = a.hasCrit || b.hasCrit;

    if (b.isBoss && !a.isBoss) {
      a.isBoss = true;
      a.dominantOverkill = b.dominantOverkill;
      a.colorHex = b.colorHex;
      a.fallbackAngle = b.fallbackAngle;
    } else if (b.isBoss === a.isBoss && b.dominantOverkill > a.dominantOverkill) {
      a.dominantOverkill = b.dominantOverkill;
      a.colorHex = b.colorHex;
    }

    // Interleave chain samples from both clusters into scratch, keeping <= MAX_CHAIN_POINTS.
    let mergedLen = 0;
    let ia = 0;
    let ib = 0;
    while (mergedLen < MAX_CHAIN_POINTS && (ia < a.chainCount || ib < b.chainCount)) {
      if (ia < a.chainCount) {
        this.chainMergeXScratch[mergedLen] = a.chainX[ia] ?? a.centroidX;
        this.chainMergeYScratch[mergedLen] = a.chainY[ia] ?? a.centroidY;
        mergedLen += 1;
        ia += 1;
      }
      if (mergedLen < MAX_CHAIN_POINTS && ib < b.chainCount) {
        this.chainMergeXScratch[mergedLen] = b.chainX[ib] ?? b.centroidX;
        this.chainMergeYScratch[mergedLen] = b.chainY[ib] ?? b.centroidY;
        mergedLen += 1;
        ib += 1;
      }
    }
    for (let k = 0; k < mergedLen; k += 1) {
      a.chainX[k] = this.chainMergeXScratch[k] ?? a.centroidX;
      a.chainY[k] = this.chainMergeYScratch[k] ?? a.centroidY;
    }
    a.chainCount = mergedLen;
    a.samplesSeen += b.samplesSeen;

    b.active = false;
    b.count = 0;
    b.chainCount = 0;

    // Shift pool references left so all pre-allocated ClusterScratch instances stay pooled.
    for (let k = indexB; k < activeCount - 1; k += 1) {
      const next = pool[k + 1];
      if (next) {
        pool[k] = next;
      }
    }
    pool[activeCount - 1] = b;
    return activeCount - 1;
  }

  private finalizePool(
    pool: ClusterScratch[],
    activeCount: number,
    accessibility: Partial<AccessibilityConfig>,
  ): readonly KillClusterOutput[] {
    this.outputView.length = 0;
    if (activeCount <= 0) {
      return this.outputView;
    }

    const validAcc =
      accessibility !== null && accessibility !== undefined && typeof accessibility === 'object';
    const reducedMotion = validAcc && accessibility.reducedMotion === true;
    const flashEnabled =
      validAcc &&
      !reducedMotion &&
      (accessibility.flashEnabled === undefined
        ? DEFAULT_ACCESSIBILITY.flashEnabled
        : accessibility.flashEnabled === true);
    const flashIntensity = validAcc
      ? resolveAccessibilityIntensity(
          accessibility.flashIntensity,
          DEFAULT_ACCESSIBILITY.flashIntensity,
        )
      : 0;
    const shakeEnabled =
      validAcc &&
      !reducedMotion &&
      (accessibility.shakeEnabled === undefined
        ? DEFAULT_ACCESSIBILITY.shakeEnabled
        : accessibility.shakeEnabled === true);
    const shakeIntensity = validAcc
      ? resolveAccessibilityIntensity(
          accessibility.shakeIntensity,
          DEFAULT_ACCESSIBILITY.shakeIntensity,
        )
      : 0;
    const shakeScale = shakeEnabled ? shakeIntensity : 0;

    // Deterministically order indices by priority: boss first, then count desc, then overkill desc.
    for (let i = 0; i < activeCount; i += 1) {
      this.orderScratch[i] = i;
    }
    for (let i = 1; i < activeCount; i += 1) {
      const keyIdx = this.orderScratch[i] ?? i;
      const keyCluster = pool[keyIdx];
      if (!keyCluster) {
        continue;
      }
      let j = i - 1;
      while (j >= 0) {
        const cmpIdx = this.orderScratch[j] ?? j;
        const cmpCluster = pool[cmpIdx];
        if (!cmpCluster || !this.hasHigherPriority(keyCluster, cmpCluster)) {
          break;
        }
        this.orderScratch[j + 1] = cmpIdx;
        j -= 1;
      }
      this.orderScratch[j + 1] = keyIdx;
    }

    // Pass 1: populate output slots and gather desired particle budgets & capped rings.
    let totalDesiredParticles = 0;
    let remainingRings = this.resolvedConfig.maxRingsPerFlush;

    for (let outIdx = 0; outIdx < activeCount; outIdx += 1) {
      const clusterIdx = this.orderScratch[outIdx] ?? outIdx;
      const cluster = pool[clusterIdx];
      const out = this.outputPool[outIdx];
      if (!cluster || !out) {
        continue;
      }

      const tier = resolveTier(cluster.count, cluster.isBoss);
      const vecLenSq = cluster.vecX * cluster.vecX + cluster.vecY * cluster.vecY;
      const angle = vecLenSq > 1e-8 ? Math.atan2(cluster.vecY, cluster.vecX) : cluster.fallbackAngle;

      const halfW = cluster.maxX * 0.5 - cluster.minX * 0.5;
      const halfH = cluster.maxY * 0.5 - cluster.minY * 0.5;
      const spanRadius = clamp(
        Math.hypot(halfW, halfH) + cluster.maxSampleRadius,
        MIN_SPAN_RADIUS_PX,
        MAX_SPAN_RADIUS_PX,
      );

      // Boss solo/duo may receive up to 2 concentric rings; any cluster with count >= 3 caps at 1.
      const desiredRings = cluster.isBoss && cluster.count < 3 ? 2 : 1;
      const ringCount = remainingRings > 0 ? Math.min(desiredRings, remainingRings) : 0;
      remainingRings -= ringCount;

      const desiredParticles = resolveDesiredParticles(
        tier,
        cluster.count,
        cluster.isBoss,
        cluster.totalOverkill,
      );
      this.desiredParticlesScratch[outIdx] = desiredParticles;
      this.tierCapScratch[outIdx] = resolveTierParticleCap(tier);
      totalDesiredParticles += desiredParticles;

      const rawShake = resolveRawShakePower(tier, cluster.count, cluster.isBoss);

      out.tier = tier;
      out.count = cluster.count;
      out.x = cluster.centroidX;
      out.y = cluster.centroidY;
      out.spanRadius = spanRadius;
      out.angle = angle;
      out.isBoss = cluster.isBoss;
      out.hasCrit = cluster.hasCrit;
      out.particleBudget = desiredParticles;
      out.ringCount = ringCount;
      out.ringRadius = resolveRingRadius(tier, spanRadius, cluster.isBoss, ringCount);
      out.ringAlpha = resolveRingAlpha(
        tier,
        cluster.isBoss,
        ringCount,
        flashEnabled,
        flashIntensity,
      );
      out.shakePower = shakeScale <= 0 ? 0 : rawShake * shakeScale;
      out.calloutText = resolveCalloutText(cluster.count);
      out.colorHex = cluster.colorHex;

      this.writeOrderedChainPoints(cluster, angle, out);
      this.outputView.push(out);
    }

    // Pass 2: enforce flush-wide totalParticleCap strictly without exceeding per-tier caps.
    const cap = this.resolvedConfig.totalParticleCap;
    const producedCount = this.outputView.length;
    if (totalDesiredParticles > cap && producedCount > 0) {
      const scale = cap / totalDesiredParticles;
      let allocated = 0;

      for (let i = 0; i < producedCount; i += 1) {
        const out = this.outputPool[i];
        if (!out) {
          continue;
        }
        const desired = this.desiredParticlesScratch[i] ?? 0;
        const tierCap = this.tierCapScratch[i] ?? 28;
        const base = Math.min(tierCap, Math.floor(desired * scale));
        out.particleBudget = base;
        allocated += base;
      }

      // Guarantee every active cluster gets at least 1 particle when cap allows.
      if (cap >= producedCount) {
        for (let i = 0; i < producedCount; i += 1) {
          const out = this.outputPool[i];
          if (!out || out.particleBudget >= 1) {
            continue;
          }
          if (allocated < cap) {
            out.particleBudget = 1;
            allocated += 1;
          } else {
            // Borrow 1 particle from the highest-allocated slot (> 1) to stay strictly <= cap.
            let donorIdx = -1;
            let donorMax = 1;
            for (let d = 0; d < producedCount; d += 1) {
              const donor = this.outputPool[d];
              if (donor && donor.particleBudget > donorMax) {
                donorMax = donor.particleBudget;
                donorIdx = d;
              }
            }
            if (donorIdx !== -1) {
              const donor = this.outputPool[donorIdx];
              if (donor) {
                donor.particleBudget -= 1;
                out.particleBudget = 1;
              }
            }
          }
        }
      }

      // Distribute any leftover particles within cap in priority order, respecting tier caps.
      let remainder = cap - allocated;
      while (remainder > 0) {
        let progressed = false;
        for (let i = 0; i < producedCount && remainder > 0; i += 1) {
          const out = this.outputPool[i];
          const tierCap = this.tierCapScratch[i] ?? 28;
          if (out && out.particleBudget < tierCap) {
            out.particleBudget += 1;
            remainder -= 1;
            progressed = true;
          }
        }
        if (!progressed) {
          break;
        }
      }
    }

    return this.outputView;
  }

  private hasHigherPriority(candidate: ClusterScratch, other: ClusterScratch): boolean {
    if (candidate.isBoss !== other.isBoss) {
      return candidate.isBoss;
    }
    if (candidate.count !== other.count) {
      return candidate.count > other.count;
    }
    return candidate.totalOverkill > other.totalOverkill;
  }

  private writeOrderedChainPoints(
    cluster: ClusterScratch,
    angle: number,
    out: MutableKillClusterOutput,
  ): void {
    const n = cluster.chainCount;
    out.chainPointCount = n;
    if (n <= 0) {
      return;
    }

    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const cx = cluster.centroidX;
    const cy = cluster.centroidY;

    for (let i = 0; i < n; i += 1) {
      const px = cluster.chainX[i] ?? cx;
      const py = cluster.chainY[i] ?? cy;
      out.chainPointsX[i] = px;
      out.chainPointsY[i] = py;
      const proj = (px - cx) * dirX + (py - cy) * dirY;
      this.chainProjScratch[i] = Number.isFinite(proj) ? proj : 0;
    }

    // Insertion sort <= 6 chain coordinates along dominant impact vector for clean sweep arcs.
    for (let i = 1; i < n; i += 1) {
      const px = out.chainPointsX[i] ?? cx;
      const py = out.chainPointsY[i] ?? cy;
      const proj = this.chainProjScratch[i] ?? 0;
      let j = i - 1;
      while (j >= 0 && (this.chainProjScratch[j] ?? 0) > proj) {
        out.chainPointsX[j + 1] = out.chainPointsX[j] ?? cx;
        out.chainPointsY[j + 1] = out.chainPointsY[j] ?? cy;
        this.chainProjScratch[j + 1] = this.chainProjScratch[j] ?? 0;
        j -= 1;
      }
      out.chainPointsX[j + 1] = px;
      out.chainPointsY[j + 1] = py;
      this.chainProjScratch[j + 1] = proj;
    }
  }
}
