import { describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import {
  MAX_AIM_ANGLE,
  MIN_AIM_ANGLE,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
} from '../src/sim/constants.ts';
const BOTTOM_BAR_TOP_Y = 906;
import { createSimState, stepSim } from '../src/sim/engine.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { turretDefToSimSpec } from '../src/sim/turretAdapter.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

interface RecordedTri {
  readonly color: number;
  readonly alpha: number;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
    return this;
  }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ color: this.fillColor, alpha: this.fillAlpha, x0, y0, x1, y1, x2, y2 });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  closePath(): this { return this; }
  fillPath(): this { return this; }
  strokePath(): this { return this; }
  clear(): this {
    this.triangles.length = 0;
    return this;
  }
}

const { MockSceneBase } = vi.hoisted(() => {
  class MockScene {
    add = { graphics: () => new StrictWebGLSpy(), text: () => ({}), container: () => ({}) };
    cameras = { main: { width: 540, height: 960, setScroll: () => {}, scrollX: 0, scrollY: 0 } };
    input = { on: () => {}, off: () => {}, keyboard: { on: () => {}, off: () => {} } };
    scale = { on: () => {}, off: () => {}, width: 540, height: 960 };
    events = { on: () => {}, off: () => {}, once: () => {}, emit: () => {} };
    game = { renderer: { type: 2 }, loop: { actualFps: 60 }, canvas: { width: 540, height: 960 } };
    time = { now: 0 };
  }
  return { MockSceneBase: MockScene };
});

vi.mock('phaser', () => ({
  default: {
    Scene: MockSceneBase,
    WEBGL: 2,
    CANVAS: 1,
    Input: { Keyboard: { KeyCodes: { SPACE: 32, R: 82, P: 80, ESC: 27, ENTER: 13 } } },
  },
}));

import { AshtideScene } from '../src/game/AshtideScene.ts';

function createMawboreHarness(seed = 5133) {
  const def = TURRET_BY_ID.mawbore!;
  const turretSpec = turretDefToSimSpec(def);
  const sim = createSimState(seed, { turretSpec });
  sim.phase = 'combat';
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;

  const scene = new AshtideScene() as unknown as {
    sim: SimState;
    damageNumberPool: DamageNumberPool;
    renderInterp: {
      captureBeforeTick: (state: SimState) => void;
      getProjectilePos: (p: Projectile, alpha: number, out: { x: number; y: number }) => { x: number; y: number };
    };
    fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
  };
  scene.sim = sim;
  scene.damageNumberPool = new DamageNumberPool();

  const barrelSpy = new StrictWebGLSpy();
  drawTurretBarrelProfile(barrelSpy, TURRET_X, TURRET_Y, -Math.PI / 2, 0, 'breach_scatter', 0, false, false, 0, false);
  expect(barrelSpy.triangles.length).toBeGreaterThan(0);
  const barrelTipAxial = TURRET_Y - Math.min(...barrelSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
  expect(barrelTipAxial).toBeCloseTo(37.6, 2);
  return { scene, sim, barrelTipAxial };
}

type Pt2 = readonly [number, number];

/** Exact 2D Euclidean separation distance between two convex polygons (negative if overlapping). */
function convexPolySeparationPx(a: readonly Pt2[], b: readonly Pt2[]): number {
  let maxSep = -Infinity;
  const checkAxes = (poly: readonly Pt2[]) => {
    for (let i = 0; i < poly.length; i += 1) {
      const p0 = poly[i]!;
      const p1 = poly[(i + 1) % poly.length]!;
      const ex = p1[0] - p0[0];
      const ey = p1[1] - p0[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-9) continue;
      const nx = -ey / len;
      const ny = ex / len;
      let minA = Infinity;
      let maxA = -Infinity;
      for (const p of a) {
        const d = p[0] * nx + p[1] * ny;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      let minB = Infinity;
      let maxB = -Infinity;
      for (const p of b) {
        const d = p[0] * nx + p[1] * ny;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const sep = Math.max(minB - maxA, minA - maxB);
      if (sep > maxSep) maxSep = sep;
    }
  };
  checkAxes(a);
  checkAxes(b);
  return maxSep;
}

/** Extract the 4-vertex tungsten-cyan foreground diamond polygon of a single breach_scatter pellet. */
function extractCyanDiamondHull(snap: DeliveryProjectileSnapshot): readonly Pt2[] {
  const spy = new StrictWebGLSpy();
  drawDeliveryProjectile(spy, snap, true, 1, 250, undefined, undefined, false, 'foreground');
  // Cyan core triangles are 0x2e8fc6..0x3497d0 (B > R + 80)
  const cyanTris = spy.triangles.filter((t) => {
    const r = (t.color >> 16) & 0xff;
    const b = t.color & 0xff;
    return b > r + 80;
  });
  expect(cyanTris.length, 'breach_scatter foreground emits cyan diamond triangles').toBeGreaterThanOrEqual(2);
  // Deduplicate vertices and sort around centroid to build exact convex diamond quad
  const rawPts: Array<Pt2> = [];
  for (const t of cyanTris) {
    for (const pt of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
      if (!rawPts.some((q) => Math.hypot(q[0] - pt[0], q[1] - pt[1]) < 1e-3)) {
        rawPts.push(pt);
      }
    }
  }
  const cx = rawPts.reduce((s, p) => s + p[0], 0) / rawPts.length;
  const cy = rawPts.reduce((s, p) => s + p[1], 0) / rawPts.length;
  return rawPts.sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
}

describe('[Audit R36] M5-14 Flared-Mouth Containment, Outward Monotonicity & Clip Closure (RED -> GREEN)', () => {
  it('1. [R36 #1 P1] tick-0 pellets stay seated inside mawbore flared cowling (|lat| <= 13.5px), expand monotonically outward across ticks 0..6 (no -45deg pinch), and maintain 2D cyan separation across tick 0..1.5', () => {
    const { scene } = createMawboreHarness(5133);
    const makePellet = (id: number, deg: number, tickDist: number, radius = 4.5): Projectile => {
      const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      const mx = TURRET_X;
      const my = TURRET_Y - TURRET_MUZZLE_LENGTH;
      const x = mx + dx * tickDist;
      const y = my + dy * tickDist;
      return {
        id,
        weaponId: 'mawbore',
        x,
        y,
        prevX: mx,
        prevY: my,
        vx: dx * 980,
        vy: dy * 980,
        damage: 18,
        baseDamage: 18,
        radius,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        lifeTicks: 1,
        traveledDist: tickDist,
        maxRange: 460,
        hitIds: [],
        isCrit: false,
        inRedline: false,
        delivery: 'breach_scatter',
      };
    };

    // 1A. Barrel-mouth containment at tick-0 (alpha=0, tickDist=0): ALL 5 canonical pellets stay <= +-13.5px (inside +-14.6px cowling!)
    const spreadDegs = [-9.5, -4.75, 0, 4.75, 9.5] as const;
    for (const deg of spreadDegs) {
      const p = makePellet(100, deg, 0);
      const snap = scene.fillDeliveryProjScratch(p, p.x, p.y, false);
      const latAbs = Math.abs(snap.x - TURRET_X);
      expect(
        latAbs,
        `canonical deg=${deg} tick-0 center |lat| (${latAbs.toFixed(2)}px) MUST sit inside mawbore +-13.5px flared mouth (not 28.6px detached)`,
      ).toBeLessThanOrEqual(13.5);
    }

    // 1B. Strict outward lateral monotonicity across ticks 0..6 (ZERO -45deg inward hourglass pinch!)
    for (const deg of [4.75, 9.5, 18] as const) {
      let prevLat = -Infinity;
      for (let tick = 0; tick <= 6; tick += 0.5) {
        const p = makePellet(200, deg, tick * (980 / 60));
        const snap = scene.fillDeliveryProjScratch(p, p.x, p.y, false);
        const curLat = snap.x - TURRET_X;
        if (Number.isFinite(prevLat)) {
          expect(
            curLat - prevLat,
            `deg=${deg} tick=${tick}: lateral delta (${(curLat - prevLat).toFixed(4)}px) MUST be >= 0px (strict outward monotonicity, zero inward pinch)`,
          ).toBeGreaterThanOrEqual(-1e-6);
        }
        prevLat = curLat;
      }
    }

    // 1C. True 2D cyan diamond separation across tick 0, 0.5, 1.0, 1.5 (zero fused crown!)
    for (const tick of [0, 0.5, 1.0, 1.5] as const) {
      const hulls = spreadDegs.map((deg, idx) => {
        const p = makePellet(300 + idx, deg, tick * (980 / 60));
        const snap = scene.fillDeliveryProjScratch(p, p.x, p.y, false);
        return extractCyanDiamondHull({ ...snap });
      });
      for (let i = 0; i < hulls.length; i += 1) {
        for (let j = i + 1; j < hulls.length; j += 1) {
          const gap = convexPolySeparationPx(hulls[i]!, hulls[j]!);
          expect(
            gap,
            `canonical tick=${tick} pair(${i},${j}): 2D cyan diamond gap (${gap.toFixed(2)}px) > 0.5px`,
          ).toBeGreaterThan(0.5);
        }
      }
    }
  });

  it('2. [R36 #2 P2] legal MAX_AIM_ANGLE (-0.16) & MIN_AIM_ANGLE (-PI+0.16) stay strictly inside WORLD_PROJECTILE_CLIP_BOUNDS (maxY < 906) across r=4.5, r=6 deg=+-50, and R142-1 r=20', () => {
    const { scene, sim } = createMawboreHarness(5133);
    const cases: ReadonlyArray<{ aimAngle: number; deg: number; radius: number }> = [
      { aimAngle: MAX_AIM_ANGLE, deg: 9.5, radius: 4.5 },
      { aimAngle: MAX_AIM_ANGLE, deg: 50, radius: 6 },
      { aimAngle: MAX_AIM_ANGLE, deg: 18, radius: 20 },
      { aimAngle: MIN_AIM_ANGLE, deg: -50, radius: 6 },
      { aimAngle: MIN_AIM_ANGLE, deg: -18, radius: 20 },
    ];
    for (const tc of cases) {
      sim.turret.aimAngle = tc.aimAngle;
      const ax = Math.cos(tc.aimAngle);
      const ay = Math.sin(tc.aimAngle);
      const shotAng = tc.aimAngle + (tc.deg * Math.PI) / 180;
      const mx = TURRET_X + ax * TURRET_MUZZLE_LENGTH;
      const my = TURRET_Y + ay * TURRET_MUZZLE_LENGTH;
      const p: Projectile = {
        id: 400,
        weaponId: 'mawbore',
        x: mx,
        y: my,
        prevX: mx,
        prevY: my,
        vx: Math.cos(shotAng) * 980,
        vy: Math.sin(shotAng) * 980,
        damage: 18,
        baseDamage: 18,
        radius: tc.radius,
        pierceLeft: 0,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        lifeTicks: 1,
        traveledDist: 0,
        maxRange: 460,
        hitIds: [],
        isCrit: false,
        inRedline: false,
        delivery: 'breach_scatter',
      };
      const snap = scene.fillDeliveryProjScratch(p, mx, my, false);
      const spy = new StrictWebGLSpy();
      drawDeliveryProjectile(spy, snap, true, 1, 250);
      const maxY = Math.max(...spy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        maxY,
        `aim=${tc.aimAngle.toFixed(2)} r=${tc.radius} deg=${tc.deg}: maxY (${maxY.toFixed(2)}) < BOTTOM_BAR_TOP_Y (${BOTTOM_BAR_TOP_Y})`,
      ).toBeLessThan(BOTTOM_BAR_TOP_Y - 1);
    }
  });

  it('3. [R36 #3 P2] real jittered stepSim volleys (seed=5133, Normal/Redline/Angled) stay seated in flared mouth & 2D-separated across ALL renderAlpha=0, 0.5, 1.0', () => {
    const scenarios: ReadonlyArray<{ label: string; seed: number; heat: number; inRedline: boolean; aimX: number; aimY: number }> = [
      { label: 'normal straight seed=5133', seed: 5133, heat: 0, inRedline: false, aimX: TURRET_X, aimY: 420 },
      { label: 'redline straight seed=5133', seed: 5133, heat: 72, inRedline: true, aimX: TURRET_X, aimY: 420 },
      { label: 'angled -105deg seed=5133', seed: 5133, heat: 0, inRedline: false, aimX: 160, aimY: 460 },
    ];
    for (const sc of scenarios) {
      const { scene, sim, barrelTipAxial } = createMawboreHarness(sc.seed);
      sim.turret.heat = sc.heat;
      sim.turret.inRedlineZone = sc.inRedline;
      sim.turret.fireCooldown = 0;
      sim.turret.recoil = 0;
      sim.projectiles = [];
      scene.renderInterp.captureBeforeTick(sim);
      stepSim(sim, { aimX: sc.aimX, aimY: sc.aimY, holdFire: true });
      expect(sim.projectiles.length).toBe(5);
      const ax = Math.cos(sim.turret.aimAngle);
      const ay = Math.sin(sim.turret.aimAngle);
      const apx = -ay;
      const apy = ax;

      for (const alpha of [0, 0.5, 1] as const) {
        const snaps = sim.projectiles.map((p) => {
          const pos = scene.renderInterp.getProjectilePos(p, alpha, { x: 0, y: 0 });
          const snap = scene.fillDeliveryProjScratch(p, pos.x, pos.y, sc.inRedline);
          return { ...snap };
        });
        // Sort by lateral coordinate along barrel perpendicular
        snaps.sort(
          (a, b) =>
            ((a.x - TURRET_X) * apx + (a.y - TURRET_Y) * apy) -
            ((b.x - TURRET_X) * apx + (b.y - TURRET_Y) * apy),
        );
        // Mouth containment at alpha=0 (and <= 15.5px at alpha=1)
        const maxLatAbs = Math.max(
          ...snaps.map((s) => Math.abs((s.x - TURRET_X) * apx + (s.y - TURRET_Y) * apy)),
        );
        expect(
          maxLatAbs,
          `${sc.label} alpha=${alpha}: outer |lat| (${maxLatAbs.toFixed(2)}px) stays cohesive inside flared mouth`,
        ).toBeLessThanOrEqual(alpha === 0 ? 13.5 : 15.5);

        // Barrel clearance + 2D diamond separation across ALL adjacent pairs
        const hulls = snaps.map((s) => {
          const allSpy = new StrictWebGLSpy();
          drawDeliveryProjectile(allSpy, s, true, 1, 250);
          const minAx = Math.min(
            ...allSpy.triangles.flatMap((t) => [
              (t.x0 - TURRET_X) * ax + (t.y0 - TURRET_Y) * ay,
              (t.x1 - TURRET_X) * ax + (t.y1 - TURRET_Y) * ay,
              (t.x2 - TURRET_X) * ax + (t.y2 - TURRET_Y) * ay,
            ]),
          );
          expect(minAx, `${sc.label} alpha=${alpha}: clears real 37.6px barrel`).toBeGreaterThanOrEqual(barrelTipAxial);
          return extractCyanDiamondHull(s);
        });
        for (let i = 0; i < hulls.length; i += 1) {
          for (let j = i + 1; j < hulls.length; j += 1) {
            const gap = convexPolySeparationPx(hulls[i]!, hulls[j]!);
            expect(
              gap,
              `${sc.label} alpha=${alpha} pair(${i},${j}): 2D cyan diamond gap (${gap.toFixed(2)}px) > 0.5px`,
            ).toBeGreaterThan(0.5);
          }
        }
      }
    }
  });
});
