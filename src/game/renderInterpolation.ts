import { FIXED_DT, FIXED_DT_MS, type Asher, type Projectile, type SimState } from '../sim/index.ts';

export interface Vec2 {
  x: number;
  y: number;
}

export function computeRenderAlpha(
  accumulatorMs: number,
  fixedDtMs: number = FIXED_DT_MS,
): number {
  if (!Number.isFinite(accumulatorMs) || !Number.isFinite(fixedDtMs) || fixedDtMs <= 0) {
    return 1;
  }
  const ratio = accumulatorMs / fixedDtMs;
  if (ratio <= 0) {
    return 0;
  }
  if (ratio >= 1) {
    return 1;
  }
  return ratio;
}

export function lerpScalar(prev: number, curr: number, alpha: number): number {
  if (!Number.isFinite(prev)) {
    return Number.isFinite(curr) ? curr : 0;
  }
  if (!Number.isFinite(curr)) {
    return prev;
  }
  const t = !Number.isFinite(alpha) ? 1 : alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  return prev + (curr - prev) * t;
}

export function lerpAngleRad(prev: number, curr: number, alpha: number): number {
  if (!Number.isFinite(prev)) {
    return Number.isFinite(curr) ? curr : 0;
  }
  if (!Number.isFinite(curr)) {
    return prev;
  }
  const t = !Number.isFinite(alpha) ? 1 : alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  const delta = Math.atan2(Math.sin(curr - prev), Math.cos(curr - prev));
  return prev + delta * t;
}

/**
 * Pure presentation-layer snapshot tracker for fixed-timestep render interpolation.
 * Never mutates SimState and never affects simulation determinism.
 */
export class RenderInterpolationTracker {
  private readonly prevAshers = new Map<number, Vec2>();
  private readonly prevProjectiles = new Map<number, Vec2>();
  private readonly seenIds = new Set<number>();
  private readonly pointPool: Vec2[] = [];
  private prevTurretAngle = -Math.PI / 2;
  private prevTurretRecoil = 0;
  private hasSnapshot = false;

  private acquirePoint(x: number, y: number): Vec2 {
    const recycled = this.pointPool.pop();
    if (recycled !== undefined) {
      recycled.x = x;
      recycled.y = y;
      return recycled;
    }
    return { x, y };
  }

  private releaseUnused(map: Map<number, Vec2>): void {
    for (const [id, pt] of map) {
      if (!this.seenIds.has(id)) {
        map.delete(id);
        if (this.pointPool.length < 256) {
          this.pointPool.push(pt);
        }
      }
    }
    this.seenIds.clear();
  }

  /**
   * Captures current entity positions & turret orientation right before a fixed sim tick.
   */
  public captureBeforeTick(sim: SimState): void {
    this.seenIds.clear();
    for (let i = 0; i < sim.ashers.length; i += 1) {
      const asher = sim.ashers[i]!;
      this.seenIds.add(asher.id);
      const existing = this.prevAshers.get(asher.id);
      if (existing !== undefined) {
        existing.x = asher.x;
        existing.y = asher.y;
      } else {
        this.prevAshers.set(asher.id, this.acquirePoint(asher.x, asher.y));
      }
    }
    this.releaseUnused(this.prevAshers);

    this.seenIds.clear();
    for (let i = 0; i < sim.projectiles.length; i += 1) {
      const proj = sim.projectiles[i]!;
      this.seenIds.add(proj.id);
      const existing = this.prevProjectiles.get(proj.id);
      if (existing !== undefined) {
        existing.x = proj.x;
        existing.y = proj.y;
      } else {
        this.prevProjectiles.set(proj.id, this.acquirePoint(proj.x, proj.y));
      }
    }
    this.releaseUnused(this.prevProjectiles);

    this.prevTurretAngle = sim.turret.aimAngle;
    this.prevTurretRecoil = sim.turret.recoil;
    this.hasSnapshot = true;
  }

  /**
   * Snaps previous state equal to current state (run start, upgrade screen, run end)
   * so there are no stale interpolation trails across discontinuous transitions.
   */
  public snap(sim: SimState): void {
    this.captureBeforeTick(sim);
  }

  public clear(): void {
    for (const pt of this.prevAshers.values()) {
      if (this.pointPool.length < 256) {
        this.pointPool.push(pt);
      }
    }
    for (const pt of this.prevProjectiles.values()) {
      if (this.pointPool.length < 256) {
        this.pointPool.push(pt);
      }
    }
    this.prevAshers.clear();
    this.prevProjectiles.clear();
    this.seenIds.clear();
    this.prevTurretAngle = -Math.PI / 2;
    this.prevTurretRecoil = 0;
    this.hasSnapshot = false;
  }

  public getAsherPos(asher: Asher, alpha: number, out: Vec2): Vec2 {
    const prev = this.prevAshers.get(asher.id);
    if (prev !== undefined) {
      out.x = lerpScalar(prev.x, asher.x, alpha);
      out.y = lerpScalar(prev.y, asher.y, alpha);
      return out;
    }
    if (!this.hasSnapshot) {
      out.x = asher.x;
      out.y = asher.y;
      return out;
    }
    // Newly spawned entity during the latest tick: back-project 1 tick along velocity
    // so even its entry frame glides at the exact same constant speed.
    const backX = asher.x - asher.vx * FIXED_DT;
    const backY = asher.y - asher.vy * FIXED_DT;
    out.x = lerpScalar(backX, asher.x, alpha);
    out.y = lerpScalar(backY, asher.y, alpha);
    return out;
  }

  public getProjectilePos(proj: Projectile, alpha: number, out: Vec2): Vec2 {
    const prev = this.prevProjectiles.get(proj.id);
    if (prev !== undefined) {
      out.x = lerpScalar(prev.x, proj.x, alpha);
      out.y = lerpScalar(prev.y, proj.y, alpha);
      return out;
    }
    if (!this.hasSnapshot) {
      out.x = proj.x;
      out.y = proj.y;
      return out;
    }
    if (proj.bouncedCount > 0) {
      // Point-blank tick-1 ricochet: sim sets prevX/prevY to the bounce point so avoid projecting backwards along post-bounce velocity.
      out.x = lerpScalar(proj.prevX, proj.x, alpha);
      out.y = lerpScalar(proj.prevY, proj.y, alpha);
      return out;
    }
    // Newly fired bolt: sim initializes prevX/prevY at turret center for barrel swept-collision,
    // so back-project 1 tick along velocity to start cleanly at (muzzleX, muzzleY) at exact 1x speed.
    const backX = proj.x - proj.vx * FIXED_DT;
    const backY = proj.y - proj.vy * FIXED_DT;
    out.x = lerpScalar(backX, proj.x, alpha);
    out.y = lerpScalar(backY, proj.y, alpha);
    return out;
  }

  public getTurretAngle(currentAngle: number, alpha: number): number {
    if (!this.hasSnapshot) {
      return currentAngle;
    }
    return lerpAngleRad(this.prevTurretAngle, currentAngle, alpha);
  }

  public getTurretRecoil(currentRecoil: number, alpha: number): number {
    if (!this.hasSnapshot) {
      return currentRecoil;
    }
    return lerpScalar(this.prevTurretRecoil, currentRecoil, alpha);
  }

  public getTrackedAsherCount(): number {
    return this.prevAshers.size;
  }

  public getTrackedProjectileCount(): number {
    return this.prevProjectiles.size;
  }
}
