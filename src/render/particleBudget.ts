import { DEFAULT_FEEL_CONFIG, clamp01, normalizeFeelConfig, sanitizeDtMs } from './config';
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
        .filter((slot) => slot.active)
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
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && !slot.active) {
        slot.active = true;
        this.activeCount += 1;
        if (this.activeCount > this.peakActiveCount) {
          this.peakActiveCount = this.activeCount;
        }
        return slot;
      }
    }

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
    return victim;
  }

  private initSlot(
    priority: number,
    init: (slot: ParticleSlot) => void,
  ): boolean {
    const slot = this.acquireSlot(priority);
    if (!slot) {
      return false;
    }
    slot.id = this.nextId;
    this.nextId += 1;
    slot.priority = priority;
    slot.ageMs = 0;
    slot.alpha = 1;
    slot.x2 = 0;
    slot.y2 = 0;
    slot.vx = 0;
    slot.vy = 0;
    slot.drag = 0;
    slot.spin = 0;
    slot.length = 0;
    init(slot);
    this.snapshotDirty = true;
    return true;
  }

  emitMuzzleFlash(x: number, y: number, angle: number, isHeavy = false): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) {
      return;
    }

    this.initSlot(1, (slot) => {
      slot.kind = 'muzzle_flash';
      slot.x = x;
      slot.y = y;
      slot.angle = angle;
      slot.startSize = isHeavy ? 17 : 12;
      slot.size = slot.startSize;
      slot.endSize = isHeavy ? 5 : 3;
      slot.length = isHeavy ? 26 : 18;
      slot.color = PALETTE.projectile.core;
      slot.strokeColor = PALETTE.projectile.ember;
      slot.lifetimeMs = isHeavy ? 70 : 52;
    });

    const sparkCount = this.config.muzzleSparksCount;
    for (let i = 0; i < sparkCount; i += 1) {
      const spread = (this.nextRandom() - 0.5) * 0.42;
      const dir = angle + spread;
      const speed = (isHeavy ? 280 : 210) + this.nextRandom() * 90;
      this.initSlot(1, (slot) => {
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
        slot.length = isHeavy ? 13 : 9;
        slot.color = PALETTE.projectile.ember;
        slot.strokeColor = PALETTE.projectile.core;
        slot.lifetimeMs = 68;
      });
    }
  }

  emitHitSparks(
    x: number,
    y: number,
    angle: number,
    options: HitSparkOptions = {},
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) {
      return;
    }

    const isCrit = options.isCrit === true;
    const armorMitigated = options.armorMitigated === true;
    const count = isCrit
      ? this.config.hitSparksCrit
      : armorMitigated
        ? this.config.hitSparksArmored
        : this.config.hitSparksNormal;
    const priority = isCrit ? 3 : 2;
    const backAngle = angle + Math.PI;

    for (let i = 0; i < count; i += 1) {
      const spreadRange = armorMitigated ? 1.55 : isCrit ? 1.25 : 1.05;
      const offsetFrac = count > 1 ? i / (count - 1) - 0.5 : 0;
      const jitter = (this.nextRandom() - 0.5) * 0.24;
      const sparkAngle = backAngle + offsetFrac * spreadRange + jitter;
      const speed = (isCrit ? 290 : armorMitigated ? 240 : 215) + this.nextRandom() * 85;
      const lifetimeMs = isCrit ? 140 : armorMitigated ? 95 : 115;

      this.initSlot(priority, (slot) => {
        slot.kind = 'hit_spark';
        slot.x = x;
        slot.y = y;
        slot.vx = Math.cos(sparkAngle) * speed;
        slot.vy = Math.sin(sparkAngle) * speed;
        slot.drag = 6.0;
        slot.angle = sparkAngle;
        slot.startSize = isCrit ? 2.8 : 2.1;
        slot.size = slot.startSize;
        slot.endSize = 0.7;
        slot.length = isCrit ? 20 : armorMitigated ? 12 : 15;
        slot.color = isCrit
          ? PALETTE.damageNumber.crit
          : armorMitigated
            ? PALETTE.damageNumber.armored
            : PALETTE.projectile.core;
        slot.strokeColor = isCrit
          ? PALETTE.projectile.core
          : armorMitigated
            ? PALETTE.enemies.armored.shield
            : PALETTE.projectile.ember;
        slot.lifetimeMs = lifetimeMs;
      });
    }
  }

  emitKillBurst(
    x: number,
    y: number,
    radius: number,
    angle: number,
    options: KillBurstOptions = {},
  ): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return;
    }
    const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 16;
    const safeAngle = Number.isFinite(angle) ? angle : 0;
    const isBoss = options.isBoss === true;

    this.initSlot(4, (slot) => {
      slot.kind = 'ash_ring';
      slot.x = x;
      slot.y = y;
      slot.angle = safeAngle;
      slot.startSize = safeRadius * 0.55;
      slot.size = slot.startSize;
      slot.endSize = safeRadius * (isBoss ? 2.6 : 2.15);
      slot.color = PALETTE.feedback.ashRingOuter;
      slot.strokeColor = PALETTE.feedback.ashRingInner;
      slot.lifetimeMs = this.config.killRingLifetimeMs;
    });

    const shardCount = isBoss
      ? this.config.killShardsBossCount
      : this.config.killShardsCount;
    const shardColor = options.color ?? PALETTE.feedback.shellShardFill;

    for (let i = 0; i < shardCount; i += 1) {
      const sector = (Math.PI * 2 * i) / Math.max(1, shardCount);
      const dir = safeAngle + sector + (this.nextRandom() - 0.5) * 0.45;
      const speed = (isBoss ? 195 : 150) + this.nextRandom() * 95;
      const shardSize = (isBoss ? 7.5 : 5.5) + this.nextRandom() * 3.2;

      this.initSlot(3, (slot) => {
        slot.kind = 'shell_shard';
        slot.x = x + Math.cos(dir) * safeRadius * 0.25;
        slot.y = y + Math.sin(dir) * safeRadius * 0.25;
        slot.vx = Math.cos(dir) * speed;
        slot.vy = Math.sin(dir) * speed;
        slot.drag = 4.4;
        slot.angle = dir + this.nextRandom() * Math.PI;
        slot.spin = (this.nextRandom() - 0.5) * 11;
        slot.startSize = shardSize;
        slot.size = shardSize;
        slot.endSize = shardSize * 0.35;
        slot.color = shardColor;
        slot.strokeColor = PALETTE.feedback.shellShardRim;
        slot.lifetimeMs = this.config.killShardsLifetimeMs;
      });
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
      !Number.isFinite(x1) ||
      !Number.isFinite(y1) ||
      !Number.isFinite(x2) ||
      !Number.isFinite(y2)
    ) {
      return;
    }
    const safePierce = Number.isFinite(piercedCount) && piercedCount > 0 ? piercedCount : 1;
    const width = Math.min(5.2, 2.2 + safePierce * 0.65);

    this.initSlot(3, (slot) => {
      slot.kind = 'overpen_trail';
      slot.x = x1;
      slot.y = y1;
      slot.x2 = x2;
      slot.y2 = y2;
      slot.angle = Math.atan2(y2 - y1, x2 - x1);
      slot.startSize = width;
      slot.size = width;
      slot.endSize = 0.5;
      slot.length = Math.hypot(x2 - x1, y2 - y1);
      slot.color = PALETTE.projectile.overPen;
      slot.strokeColor = PALETTE.projectile.core;
      slot.lifetimeMs = this.config.overPenTrailLifetimeMs;
    });
  }

  update(dtMs: number): void {
    const dt = sanitizeDtMs(dtMs);
    if (dt === 0 || this.activeCount === 0) {
      return;
    }
    const dtSec = dt / 1000;

    for (const slot of this.slots) {
      if (!slot.active) {
        continue;
      }
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifetimeMs) {
        slot.active = false;
        this.activeCount -= 1;
        continue;
      }

      const progress = clamp01(slot.ageMs / slot.lifetimeMs);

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

    this.snapshotDirty = true;
  }

  getActive(): readonly ParticleItem[] {
    if (!this.snapshotDirty) {
      return this.cachedSnapshot;
    }
    const active: ParticleItem[] = [];
    for (const slot of this.slots) {
      if (!slot.active) {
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
      if (!slot || !slot.active) {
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
