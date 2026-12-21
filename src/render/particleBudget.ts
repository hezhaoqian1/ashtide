import {
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeDtMs,
} from './config';
import type { ParticleBudgetConfig } from './config';
import { PALETTE } from './palette';

export type ParticleKind =
  | 'muzzle_flash'
  | 'hit_spark'
  | 'ash_ring'
  | 'shell_shard'
  | 'overpen_trail';

export interface ParticleItem {
  readonly id: number;
  readonly kind: ParticleKind;
  readonly priority: number;
  readonly x: number;
  readonly y: number;
  readonly x2: number;
  readonly y2: number;
  readonly vx: number;
  readonly vy: number;
  readonly angle: number;
  readonly spin: number;
  readonly size: number;
  readonly endSize: number;
  readonly length: number;
  readonly color: string;
  readonly strokeColor: string;
  readonly alpha: number;
  readonly ageMs: number;
  readonly lifetimeMs: number;
}

export interface ParticleBudgetStats {
  readonly activeCount: number;
  readonly capacity: number;
  readonly evictedCount: number;
  readonly peakActiveCount: number;
}

export interface HitSparkOptions {
  readonly isCrit?: boolean | undefined;
  readonly armorMitigated?: boolean | undefined;
}

export interface KillBurstOptions {
  readonly isBoss?: boolean | undefined;
  readonly color?: string | undefined;
}

interface ParticleSlot {
  active: boolean;
  id: number;
  kind: ParticleKind;
  priority: number;
  x: number;
  y: number;
  x2: number;
  y2: number;
  vx: number;
  vy: number;
  drag: number;
  angle: number;
  spin: number;
  size: number;
  startSize: number;
  endSize: number;
  length: number;
  color: string;
  strokeColor: string;
  alpha: number;
  ageMs: number;
  lifetimeMs: number;
}

const EMPTY_HIT_SPARK_OPTIONS: HitSparkOptions = {};
const EMPTY_KILL_BURST_OPTIONS: KillBurstOptions = {};
const MAX_SAFE_PARTICLE_COORD_ABS = 1e6;
const MIN_SAFE_PARTICLE_RADIUS = 1;
const MAX_SAFE_PARTICLE_RADIUS = 1e4;

function isSafeParticleCoord(value: number): boolean {
  return Number.isFinite(value) && Math.abs(value) <= MAX_SAFE_PARTICLE_COORD_ABS;
}

function isPoisonedOrExpiredSlot(elapsedMs: number, lifeMs: number): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !Number.isFinite(lifeMs) ||
    lifeMs <= 0 ||
    elapsedMs >= lifeMs
  );
}

function createEmptySlot(): ParticleSlot {
  return {
    active: false,
    id: 0,
    kind: 'hit_spark',
    priority: 1,
    x: 0,
    y: 0,
    x2: 0,
    y2: 0,
    vx: 0,
    vy: 0,
    drag: 0,
    angle: 0,
    spin: 0,
    size: 2,
    startSize: 2,
    endSize: 0,
    length: 0,
    color: PALETTE.projectile.core,
    strokeColor: PALETTE.feedback.shellShardRim,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: 100,
  };
}

export class ParticleBudgetPool {
  private config: ParticleBudgetConfig;
  private slots: ParticleSlot[];
  private prngState: number;
  private nextId = 1;
  private activeCount = 0;
  private evictedCount = 0;
  private peakActiveCount = 0;
  private snapshotDirty = true;
  private cachedSnapshot: readonly ParticleItem[] = [];
  private readonly activeViewPool: Array<{
    id: number;
    kind: ParticleKind;
    priority: number;
    x: number;
    y: number;
    x2: number;
    y2: number;
    vx: number;
    vy: number;
    angle: number;
    spin: number;
    size: number;
    endSize: number;
    length: number;
    color: string;
    strokeColor: string;
    alpha: number;
    ageMs: number;
    lifetimeMs: number;
  }> = [];
  private readonly activeViewScratch: ParticleItem[] = [];

  constructor(config?: Partial<ParticleBudgetConfig>, seed = 0x2c91a4f7) {
    this.config = normalizeFeelConfig({ particles: config }, DEFAULT_FEEL_CONFIG).particles;
    this.slots = Array.from({ length: this.config.maxParticles }, createEmptySlot);
    this.prngState = (seed >>> 0) || 0x1b873593;
  }

  setConfig(config: Partial<ParticleBudgetConfig>): void {
    const prevCapacity = this.slots.length;
    this.config = normalizeFeelConfig(
      { particles: config },
      { ...DEFAULT_FEEL_CONFIG, particles: this.config },
    ).particles;
    const nextCapacity = this.config.maxParticles;
    if (nextCapacity !== prevCapacity) {
      const activeSlots = this.slots
        .filter(
          (slot) =>
            slot.active &&
            !isPoisonedOrExpiredSlot(slot.ageMs, slot.lifetimeMs) &&
            Number.isFinite(slot.priority),
        )
        .sort((a, b) => {
          if (b.priority !== a.priority) {
            return b.priority - a.priority;
          }
          const progA = a.lifetimeMs > 0 ? a.ageMs / a.lifetimeMs : 1;
          const progB = b.lifetimeMs > 0 ? b.ageMs / b.lifetimeMs : 1;
          if (progA !== progB) {
            return progA - progB;
          }
          return b.id - a.id;
        });
      const nextSlots = Array.from({ length: nextCapacity }, createEmptySlot);
      const keepCount = Math.min(activeSlots.length, nextCapacity);
      if (activeSlots.length > nextCapacity) {
        this.evictedCount += activeSlots.length - nextCapacity;
      }
      for (let i = 0; i < keepCount; i += 1) {
        const kept = activeSlots[i];
        if (kept) {
          nextSlots[i] = kept;
        }
      }
      this.slots = nextSlots;
      this.activeCount = keepCount;
      this.peakActiveCount = Math.max(this.peakActiveCount, this.activeCount);
      this.snapshotDirty = true;
    }
  }

  private nextRandom(): number {
    this.prngState = (this.prngState + 0x6d2b79f5) | 0;
    let t = this.prngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private acquireSlot(priority: number): ParticleSlot | null {
    let acquired: ParticleSlot | null = null;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (
        slot &&
        (!slot.active ||
          isPoisonedOrExpiredSlot(slot.ageMs, slot.lifetimeMs) ||
          !Number.isFinite(slot.priority))
      ) {
        if (!slot.active) {
          slot.active = true;
          this.activeCount += 1;
          if (this.activeCount > this.peakActiveCount) {
            this.peakActiveCount = this.activeCount;
          }
        }
        acquired = slot;
        break;
      }
    }

    if (acquired === null) {
      let victimIndex = -1;
      let lowestPriority = Number.POSITIVE_INFINITY;
      let highestProgress = -1;
      let oldestId = Number.POSITIVE_INFINITY;

      for (let i = 0; i < this.slots.length; i += 1) {
        const slot = this.slots[i];
        if (!slot) {
          continue;
        }
        const progress = slot.lifetimeMs > 0 ? slot.ageMs / slot.lifetimeMs : 1;
        const isBetterVictim =
          slot.priority < lowestPriority ||
          (slot.priority === lowestPriority &&
            (progress > highestProgress ||
              (progress === highestProgress && slot.id < oldestId)));
        if (isBetterVictim) {
          lowestPriority = slot.priority;
          highestProgress = progress;
          oldestId = slot.id;
          victimIndex = i;
        }
      }

      if (victimIndex === -1 || priority < lowestPriority) {
        return null;
      }

      const victim = this.slots[victimIndex];
      if (!victim) {
        return null;
      }
      this.evictedCount += 1;
      acquired = victim;
    }

    acquired.id = this.nextId;
    this.nextId += 1;
    acquired.priority = priority;
    acquired.ageMs = 0;
    acquired.alpha = 1;
    acquired.x2 = 0;
    acquired.y2 = 0;
    acquired.vx = 0;
    acquired.vy = 0;
    acquired.drag = 0;
    acquired.spin = 0;
    acquired.length = 0;
    this.snapshotDirty = true;
    return acquired;
  }

  emitMuzzleFlash(x: number, y: number, angle: number, isHeavy = false): void {
    if (!isSafeParticleCoord(x) || !isSafeParticleCoord(y) || !isSafeParticleCoord(angle)) {
      return;
    }

    const flashSlot = this.acquireSlot(1);
    if (flashSlot !== null) {
      flashSlot.kind = 'muzzle_flash';
      flashSlot.x = x;
      flashSlot.y = y;
      flashSlot.angle = angle;
      flashSlot.startSize = isHeavy ? 17 : 12;
      flashSlot.size = flashSlot.startSize;
      flashSlot.endSize = isHeavy ? 5 : 3;
      flashSlot.length = isHeavy ? 26 : 18;
      flashSlot.color = PALETTE.projectile.core;
      flashSlot.strokeColor = PALETTE.projectile.ember;
      flashSlot.lifetimeMs = isHeavy ? 70 : 52;
    }

    const sparkCount = Math.min(this.config.muzzleSparksCount, this.slots.length);
    const baseSpeed = isHeavy ? 280 : 210;
    const sparkLength = isHeavy ? 13 : 9;
    for (let i = 0; i < sparkCount; i += 1) {
      const spread = (this.nextRandom() - 0.5) * 0.42;
      const dir = angle + spread;
      const speed = baseSpeed + this.nextRandom() * 90;
      const slot = this.acquireSlot(1);
      if (slot !== null) {
        slot.kind = 'hit_spark';
        slot.x = x;
        slot.y = y;
        slot.vx = Math.cos(dir) * speed;
        slot.vy = Math.sin(dir) * speed;
        slot.drag = 6.5;
        slot.angle = dir;
        slot.startSize = 1.8;
        slot.size = 1.8;
        slot.endSize = 0.6;
        slot.length = sparkLength;
        slot.color = PALETTE.projectile.ember;
        slot.strokeColor = PALETTE.projectile.core;
        slot.lifetimeMs = 68;
      }
    }
  }

  emitHitSparks(
    x: number,
    y: number,
    angle: number,
    options: HitSparkOptions = EMPTY_HIT_SPARK_OPTIONS,
  ): void {
    if (!isSafeParticleCoord(x) || !isSafeParticleCoord(y) || !isSafeParticleCoord(angle)) {
      return;
    }

    const safeOptions =
      options !== null && options !== undefined && typeof options === 'object'
        ? options
        : EMPTY_HIT_SPARK_OPTIONS;
    const isCrit = safeOptions.isCrit === true;
    const armorMitigated = safeOptions.armorMitigated === true;
    const rawCount = isCrit
      ? this.config.hitSparksCrit
      : armorMitigated
        ? this.config.hitSparksArmored
        : this.config.hitSparksNormal;
    const count = Math.min(rawCount, this.slots.length);
    const priority = isCrit ? 3 : 2;
    const backAngle = angle + Math.PI;
    const spreadRange = armorMitigated ? 1.55 : isCrit ? 1.25 : 1.05;
    const baseSpeed = isCrit ? 290 : armorMitigated ? 240 : 215;
    const lifetimeMs = isCrit ? 140 : armorMitigated ? 95 : 115;
    const startSize = isCrit ? 2.8 : 2.1;
    const length = isCrit ? 20 : armorMitigated ? 12 : 15;
    const color = isCrit
      ? PALETTE.damageNumber.crit
      : armorMitigated
        ? PALETTE.damageNumber.armored
        : PALETTE.projectile.core;
    const strokeColor = isCrit
      ? PALETTE.projectile.core
      : armorMitigated
        ? PALETTE.enemies.armored.shield
        : PALETTE.projectile.ember;

    for (let i = 0; i < count; i += 1) {
      const offsetFrac = count > 1 ? i / (count - 1) - 0.5 : 0;
      const jitter = (this.nextRandom() - 0.5) * 0.24;
      const sparkAngle = backAngle + offsetFrac * spreadRange + jitter;
      const speed = baseSpeed + this.nextRandom() * 85;

      const slot = this.acquireSlot(priority);
      if (slot !== null) {
        slot.kind = 'hit_spark';
        slot.x = x;
        slot.y = y;
        slot.vx = Math.cos(sparkAngle) * speed;
        slot.vy = Math.sin(sparkAngle) * speed;
        slot.drag = 6.0;
        slot.angle = sparkAngle;
        slot.startSize = startSize;
        slot.size = startSize;
        slot.endSize = 0.7;
        slot.length = length;
        slot.color = color;
        slot.strokeColor = strokeColor;
        slot.lifetimeMs = lifetimeMs;
      }
    }
  }

  emitKillBurst(
    x: number,
    y: number,
    radius: number,
    angle: number,
    options: KillBurstOptions = EMPTY_KILL_BURST_OPTIONS,
  ): void {
    if (!isSafeParticleCoord(x) || !isSafeParticleCoord(y)) {
      return;
    }
    const rawRadius = Number.isFinite(radius) && radius > 0 ? radius : 16;
    const safeRadius = clamp(rawRadius, MIN_SAFE_PARTICLE_RADIUS, MAX_SAFE_PARTICLE_RADIUS);
    const safeAngle = isSafeParticleCoord(angle) ? angle : 0;
    const safeOptions =
      options !== null && options !== undefined && typeof options === 'object'
        ? options
        : EMPTY_KILL_BURST_OPTIONS;
    const isBoss = safeOptions.isBoss === true;

    const ringSlot = this.acquireSlot(4);
    if (ringSlot !== null) {
      ringSlot.kind = 'ash_ring';
      ringSlot.x = x;
      ringSlot.y = y;
      ringSlot.angle = safeAngle;
      ringSlot.startSize = safeRadius * 0.55;
      ringSlot.size = ringSlot.startSize;
      ringSlot.endSize = safeRadius * (isBoss ? 2.6 : 2.15);
      ringSlot.color = PALETTE.feedback.ashRingOuter;
      ringSlot.strokeColor = PALETTE.feedback.ashRingInner;
      ringSlot.lifetimeMs = this.config.killRingLifetimeMs;
    }

    const rawShardCount = isBoss
      ? this.config.killShardsBossCount
      : this.config.killShardsCount;
    const shardCount = Math.min(rawShardCount, this.slots.length);
    const shardColor = safeOptions.color ?? PALETTE.feedback.shellShardFill;
    const invCount = (Math.PI * 2) / Math.max(1, shardCount);
    const baseSpeed = isBoss ? 195 : 150;
    const baseSize = isBoss ? 7.5 : 5.5;
    const shardLifetimeMs = this.config.killShardsLifetimeMs;

    for (let i = 0; i < shardCount; i += 1) {
      const sector = invCount * i;
      const dir = safeAngle + sector + (this.nextRandom() - 0.5) * 0.45;
      const speed = baseSpeed + this.nextRandom() * 95;
      const shardSize = baseSize + this.nextRandom() * 3.2;

      const slot = this.acquireSlot(3);
      if (slot !== null) {
        const cosDir = Math.cos(dir);
        const sinDir = Math.sin(dir);
        slot.kind = 'shell_shard';
        slot.x = x + cosDir * safeRadius * 0.25;
        slot.y = y + sinDir * safeRadius * 0.25;
        slot.vx = cosDir * speed;
        slot.vy = sinDir * speed;
        slot.drag = 4.4;
        slot.angle = dir + this.nextRandom() * Math.PI;
        slot.spin = (this.nextRandom() - 0.5) * 11;
        slot.startSize = shardSize;
        slot.size = shardSize;
        slot.endSize = shardSize * 0.35;
        slot.color = shardColor;
        slot.strokeColor = PALETTE.feedback.shellShardRim;
        slot.lifetimeMs = shardLifetimeMs;
      }
    }
  }

  emitOverPenTrail(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    piercedCount: number,
  ): void {
    if (
      !isSafeParticleCoord(x1) ||
      !isSafeParticleCoord(y1) ||
      !isSafeParticleCoord(x2) ||
      !isSafeParticleCoord(y2)
    ) {
      return;
    }
    const safePierce =
      Number.isFinite(piercedCount) && piercedCount > 0 ? Math.min(piercedCount, 1e4) : 1;
    const width = Math.min(5.2, 2.2 + safePierce * 0.65);

    const slot = this.acquireSlot(3);
    if (slot !== null) {
      slot.kind = 'overpen_trail';
      slot.x = x1;
      slot.y = y1;
      slot.x2 = x2;
      slot.y2 = y2;
      const rawDx = x2 - x1;
      const rawDy = y2 - y1;
      const rawLen = Math.hypot(rawDx, rawDy);
      slot.angle =
        Number.isFinite(rawDx) && Number.isFinite(rawDy)
          ? Math.atan2(rawDy, rawDx)
          : Math.atan2(y2 * 0.5 - y1 * 0.5, x2 * 0.5 - x1 * 0.5);
      slot.startSize = width;
      slot.size = width;
      slot.endSize = 0.5;
      slot.length = Number.isFinite(rawLen) ? rawLen : 0;
      slot.color = PALETTE.projectile.overPen;
      slot.strokeColor = PALETTE.projectile.core;
      slot.lifetimeMs = this.config.overPenTrailLifetimeMs;
    }
  }

  update(dtMs: number): void {
    const dt = Math.min(sanitizeDtMs(dtMs), 60_000);
    if (this.activeCount === 0) {
      this.activeCount = 0;
      return;
    }
    const dtSec = dt / 1000;
    let live = 0;
    let changed = dt > 0;

    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active) {
        continue;
      }
      const prevAge = slot.ageMs;
      const lifeMs = slot.lifetimeMs;
      const nextAge = prevAge + dt;
      if (
        isPoisonedOrExpiredSlot(prevAge, lifeMs) ||
        isPoisonedOrExpiredSlot(nextAge, lifeMs)
      ) {
        slot.active = false;
        slot.ageMs = 0;
        changed = true;
        continue;
      }
      live += 1;
      if (dt === 0) {
        continue;
      }
      slot.ageMs = nextAge;

      const progress = clamp01(nextAge / lifeMs);

      if (slot.vx !== 0 || slot.vy !== 0) {
        slot.x += slot.vx * dtSec;
        slot.y += slot.vy * dtSec;
        if (slot.drag > 0) {
          const damp = Math.exp(-slot.drag * dtSec);
          slot.vx *= damp;
          slot.vy *= damp;
        }
      }

      if (slot.spin !== 0) {
        slot.angle += slot.spin * dtSec;
      }

      if (slot.kind === 'ash_ring') {
        const eased = 1 - Math.pow(1 - progress, 2.2);
        slot.size = slot.startSize + (slot.endSize - slot.startSize) * eased;
        slot.alpha = Math.pow(1 - progress, 1.3);
      } else {
        slot.size = slot.startSize + (slot.endSize - slot.startSize) * progress;
        slot.alpha = Math.pow(1 - progress, 1.45);
      }
    }

    if (this.activeCount !== live) {
      this.activeCount = live;
      changed = true;
    }
    if (changed) {
      this.snapshotDirty = true;
    }
  }

  getActive(): readonly ParticleItem[] {
    if (!this.snapshotDirty) {
      let poisonedFound = false;
      let liveCount = 0;
      for (let i = 0; i < this.slots.length; i += 1) {
        const slot = this.slots[i];
        if (!slot || !slot.active) {
          continue;
        }
        if (isPoisonedOrExpiredSlot(slot.ageMs, slot.lifetimeMs)) {
          poisonedFound = true;
          break;
        }
        liveCount += 1;
      }
      if (!poisonedFound && liveCount === this.cachedSnapshot.length) {
        return this.cachedSnapshot;
      }
    }
    const active: ParticleItem[] = [];
    for (const slot of this.slots) {
      if (!slot.active || isPoisonedOrExpiredSlot(slot.ageMs, slot.lifetimeMs)) {
        continue;
      }
      active.push({
        id: slot.id,
        kind: slot.kind,
        priority: slot.priority,
        x: slot.x,
        y: slot.y,
        x2: slot.x2,
        y2: slot.y2,
        vx: slot.vx,
        vy: slot.vy,
        angle: slot.angle,
        spin: slot.spin,
        size: slot.size,
        endSize: slot.endSize,
        length: slot.length,
        color: slot.color,
        strokeColor: slot.strokeColor,
        alpha: slot.alpha,
        ageMs: slot.ageMs,
        lifetimeMs: slot.lifetimeMs,
      });
    }
    this.cachedSnapshot = active;
    this.snapshotDirty = false;
    return this.cachedSnapshot;
  }

  getActiveView(): readonly ParticleItem[] {
    const out = this.activeViewScratch;
    out.length = 0;
    let poolIdx = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active || isPoisonedOrExpiredSlot(slot.ageMs, slot.lifetimeMs)) {
        continue;
      }
      let item = this.activeViewPool[poolIdx];
      if (item === undefined) {
        item = {
          id: slot.id,
          kind: slot.kind,
          priority: slot.priority,
          x: slot.x,
          y: slot.y,
          x2: slot.x2,
          y2: slot.y2,
          vx: slot.vx,
          vy: slot.vy,
          angle: slot.angle,
          spin: slot.spin,
          size: slot.size,
          endSize: slot.endSize,
          length: slot.length,
          color: slot.color,
          strokeColor: slot.strokeColor,
          alpha: slot.alpha,
          ageMs: slot.ageMs,
          lifetimeMs: slot.lifetimeMs,
        };
        this.activeViewPool.push(item);
      } else {
        item.id = slot.id;
        item.kind = slot.kind;
        item.priority = slot.priority;
        item.x = slot.x;
        item.y = slot.y;
        item.x2 = slot.x2;
        item.y2 = slot.y2;
        item.vx = slot.vx;
        item.vy = slot.vy;
        item.angle = slot.angle;
        item.spin = slot.spin;
        item.size = slot.size;
        item.endSize = slot.endSize;
        item.length = slot.length;
        item.color = slot.color;
        item.strokeColor = slot.strokeColor;
        item.alpha = slot.alpha;
        item.ageMs = slot.ageMs;
        item.lifetimeMs = slot.lifetimeMs;
      }
      out.push(item);
      poolIdx += 1;
    }
    return out;
  }

  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
    }
    this.activeCount = 0;
    this.evictedCount = 0;
    this.peakActiveCount = 0;
    this.cachedSnapshot = [];
    this.snapshotDirty = false;
  }

  stats(): ParticleBudgetStats {
    return {
      activeCount: this.activeCount,
      capacity: this.slots.length,
      evictedCount: this.evictedCount,
      peakActiveCount: this.peakActiveCount,
    };
  }
}
