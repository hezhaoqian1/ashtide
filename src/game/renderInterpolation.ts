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

const TWO_PI = Math.PI * 2;

export function lerpScalar(prev: number, curr: number, alpha: number): number {
  if (!Number.isFinite(prev)) {
    return Number.isFinite(curr) ? curr : 0;
  }
  if (!Number.isFinite(curr)) {
    return prev;
  }
  const t = !Number.isFinite(alpha) ? 1 : alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  if (t === 0) {
    return prev;
  }
  if (t === 1) {
    return curr;
  }
  if (prev === curr) {
    return prev;
  }
  const diff = curr - prev;
  const lo = prev < curr ? prev : curr;
  const hi = prev < curr ? curr : prev;
  const blended = Number.isFinite(diff) ? prev + diff * t : prev * (1 - t) + curr * t;
  if (!Number.isFinite(blended)) {
    return blended > 0 ? hi : blended < 0 ? lo : prev * 0.5 + curr * 0.5;
  }
  return blended < lo ? lo : blended > hi ? hi : blended;
}

export function lerpAngleRad(prev: number, curr: number, alpha: number): number {
  if (!Number.isFinite(prev)) {
    return Number.isFinite(curr) ? curr : 0;
  }
  if (!Number.isFinite(curr)) {
    return prev;
  }
  const t = !Number.isFinite(alpha) ? 1 : alpha <= 0 ? 0 : alpha >= 1 ? 1 : alpha;
  if (t === 0) {
    return prev;
  }
  if (t === 1) {
    return curr;
  }
  if (prev === curr) {
    return prev;
  }
  const rawDiff = curr - prev;
  const diff = Number.isFinite(rawDiff) ? rawDiff : (curr % TWO_PI) - (prev % TWO_PI);
  const delta = Math.atan2(Math.sin(diff), Math.cos(diff));
  return prev + delta * t;
}

interface TrackedVec2 {
  x: number;
  y: number;
  gen: number;
}

/**
 * Pure presentation-layer snapshot tracker for fixed-timestep render interpolation.
 * Never mutates SimState and never affects simulation determinism.
 */
export class RenderInterpolationTracker {
  private readonly prevAshers = new Map<number, TrackedVec2>();
  private readonly prevProjectiles = new Map<number, TrackedVec2>();
  private readonly pointPool: TrackedVec2[] = [];
  private captureGen = 0;
  private prevTurretAngle = -Math.PI / 2;
  private prevTurretRecoil = 0;
  private hasSnapshot = false;

  private readonly recyclePoint = (pt: TrackedVec2): void => {
    if (this.pointPool.length < 512) {
      this.pointPool.push(pt);
    }
  };

  private readonly pruneUnusedAsher = (pt: TrackedVec2, id: number): void => {
    if (pt.gen !== this.captureGen) {
      this.prevAshers.delete(id);
      if (this.pointPool.length < 512) {
        this.pointPool.push(pt);
      }
    }
  };

  private readonly pruneUnusedProjectile = (pt: TrackedVec2, id: number): void => {
    if (pt.gen !== this.captureGen) {
      this.prevProjectiles.delete(id);
      if (this.pointPool.length < 512) {
        this.pointPool.push(pt);
      }
    }
  };

  private acquirePoint(x: number, y: number, gen: number): TrackedVec2 {
    const recycled = this.pointPool.pop();
    if (recycled !== undefined) {
      recycled.x = x;
      recycled.y = y;
      recycled.gen = gen;
      return recycled;
    }
    return { x, y, gen };
  }

  /**
   * Captures current entity positions & turret orientation right before a fixed sim tick.
   */
  public captureBeforeTick(sim: SimState): void {
    this.captureGen += 1;
    const gen = this.captureGen;
    const ashers = sim.ashers;
    const asherLen = ashers.length;
    for (let i = 0; i < asherLen; i += 1) {
      const asher = ashers[i]!;
      const existing = this.prevAshers.get(asher.id);
      if (existing !== undefined) {
        existing.x = asher.x;
        existing.y = asher.y;
        existing.gen = gen;
      } else {
        this.prevAshers.set(asher.id, this.acquirePoint(asher.x, asher.y, gen));
      }
    }
    if (this.prevAshers.size > asherLen) {
      this.prevAshers.forEach(this.pruneUnusedAsher);
    }

    const projectiles = sim.projectiles;
    const projLen = projectiles.length;
    for (let i = 0; i < projLen; i += 1) {
      const proj = projectiles[i]!;
      const existing = this.prevProjectiles.get(proj.id);
      if (existing !== undefined) {
        existing.x = proj.x;
        existing.y = proj.y;
        existing.gen = gen;
      } else {
        this.prevProjectiles.set(proj.id, this.acquirePoint(proj.x, proj.y, gen));
      }
    }
    if (this.prevProjectiles.size > projLen) {
      this.prevProjectiles.forEach(this.pruneUnusedProjectile);
    }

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
    if (this.prevAshers.size > 0) {
      this.prevAshers.forEach(this.recyclePoint);
      this.prevAshers.clear();
    }
    if (this.prevProjectiles.size > 0) {
      this.prevProjectiles.forEach(this.recyclePoint);
      this.prevProjectiles.clear();
    }
    this.prevTurretAngle = -Math.PI / 2;
    this.prevTurretRecoil = 0;
    this.hasSnapshot = false;
  }

  public getAsherPos(asher: Asher, alpha: number, out: Vec2): Vec2 {
    const prev = this.prevAshers.get(asher.id);
    if (prev !== undefined) {
      const px = prev.x;
      const py = prev.y;
      const cx = asher.x;
      const cy = asher.y;
      if (
        Number.isFinite(alpha) &&
        Number.isFinite(px) &&
        Number.isFinite(py) &&
        Number.isFinite(cx) &&
        Number.isFinite(cy)
      ) {
        if (alpha <= 0) {
          out.x = px;
          out.y = py;
          return out;
        }
        if (alpha >= 1) {
          out.x = cx;
          out.y = cy;
          return out;
        }
        const dx = cx - px;
        const dy = cy - py;
        if (Number.isFinite(dx) && Number.isFinite(dy)) {
          if (px === cx) {
            out.x = px;
          } else {
            const bx = px + dx * alpha;
            const loX = px < cx ? px : cx;
            const hiX = px < cx ? cx : px;
            out.x = bx < loX ? loX : bx > hiX ? hiX : bx;
          }
          if (py === cy) {
            out.y = py;
          } else {
            const by = py + dy * alpha;
            const loY = py < cy ? py : cy;
            const hiY = py < cy ? cy : py;
            out.y = by < loY ? loY : by > hiY ? hiY : by;
          }
          return out;
        }
      }
      out.x = lerpScalar(px, cx, alpha);
      out.y = lerpScalar(py, cy, alpha);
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
      const px = prev.x;
      const py = prev.y;
      const cx = proj.x;
      const cy = proj.y;
      if (
        Number.isFinite(alpha) &&
        Number.isFinite(px) &&
        Number.isFinite(py) &&
        Number.isFinite(cx) &&
        Number.isFinite(cy)
      ) {
        if (alpha <= 0) {
          out.x = px;
          out.y = py;
          return out;
        }
        if (alpha >= 1) {
          out.x = cx;
          out.y = cy;
          return out;
        }
        const dx = cx - px;
        const dy = cy - py;
        if (Number.isFinite(dx) && Number.isFinite(dy)) {
          if (px === cx) {
            out.x = px;
          } else {
            const bx = px + dx * alpha;
            const loX = px < cx ? px : cx;
            const hiX = px < cx ? cx : px;
            out.x = bx < loX ? loX : bx > hiX ? hiX : bx;
          }
          if (py === cy) {
            out.y = py;
          } else {
            const by = py + dy * alpha;
            const loY = py < cy ? py : cy;
            const hiY = py < cy ? cy : py;
            out.y = by < loY ? loY : by > hiY ? hiY : by;
          }
          return out;
        }
      }
      out.x = lerpScalar(px, cx, alpha);
      out.y = lerpScalar(py, cy, alpha);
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
