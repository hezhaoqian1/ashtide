import { describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import { TURRET_X, TURRET_Y } from '../src/sim/constants.ts';
import { createSimState, stepSim } from '../src/sim/engine.ts';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import { turretDefToSimSpec } from '../src/sim/turretAdapter.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

interface RecordedTri {
  readonly order: number;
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
  private seq = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }
  lineStyle(): this { return this; }
  fillRect(): this { return this; }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({
      order: this.seq++,
      color: this.fillColor,
      alpha: this.fillAlpha,
      x0,
      y0,
      x1,
      y1,
      x2,
      y2,
    });
    return this;
  }
  beginPath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  closePath(): this { return this; }
  fillPath(): this { return this; }
  strokePath(): this { return this; }
  setDepth(): this { return this; }
  setScrollFactor(): this { return this; }
  clear(): this {
    this.triangles.length = 0;
    this.seq = 0;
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

type Pt2 = readonly [number, number];

function convexPolySep2D(a: readonly Pt2[], b: readonly Pt2[]): number {
  let maxSep = -Infinity;
  const check = (poly: readonly Pt2[]) => {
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
  check(a);
  check(b);
  return maxSep;
}

function isCyanCoreColor(color: number): boolean {
  const r = (color >> 16) & 0xff;
  const b = color & 0xff;
  return b > r + 80;
}

function isYellowFanColor(color: number): boolean {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return r >= 220 && g >= 150 && b <= 110;
}

function makeLabel() {
  const lbl = {
    setVisible() { return lbl; },
    setPosition() { return lbl; },
    setText() { return lbl; },
    setAlpha() { return lbl; },
    setColor() { return lbl; },
    setScale() { return lbl; },
    setOrigin() { return lbl; },
    setDepth() { return lbl; },
    setStyle() { return lbl; },
  };
  return lbl;
}

function createMawboreScene(seed = 5133) {
  const sim = createSimState(seed, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.mawbore!) });
  sim.phase = 'combat';
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;
  sim.ashers = [];
  const worldGfx = new StrictWebGLSpy();
  const fxGfx = new StrictWebGLSpy();
  const scene = new AshtideScene() as unknown as {
    sim: SimState;
    worldGfx: StrictWebGLSpy;
    fxGfx: StrictWebGLSpy;
    hudGfx: StrictWebGLSpy;
    overlayGfx: StrictWebGLSpy;
    damageNumberPool: DamageNumberPool;
    damageNumberRenderer: { render: () => void };
    overheatReticleLabel: ReturnType<typeof makeLabel>;
    sweepCalloutLabel: ReturnType<typeof makeLabel>;
    onboardingHintLabel: ReturnType<typeof makeLabel>;
    muzzleFlash: { remainingMs: number };
    renderInterp: {
      captureBeforeTick: (state: SimState) => void;
      getProjectilePos: (p: Projectile, alpha: number, out: { x: number; y: number }) => { x: number; y: number };
    };
    fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
    renderWorld: (alpha: number) => void;
  };
  scene.sim = sim;
  scene.worldGfx = worldGfx;
  scene.fxGfx = fxGfx;
  scene.hudGfx = new StrictWebGLSpy();
  scene.overlayGfx = new StrictWebGLSpy();
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageNumberRenderer = { render: () => {} };
  scene.overheatReticleLabel = makeLabel();
  scene.sweepCalloutLabel = makeLabel();
  scene.onboardingHintLabel = makeLabel();
  scene.muzzleFlash.remainingMs = 0;
  return { scene, sim, fxGfx };
}

function extractCyanDiamondHull(snap: DeliveryProjectileSnapshot): readonly Pt2[] {
  const spy = new StrictWebGLSpy();
  drawDeliveryProjectile(spy, snap, true, 1, 250, undefined, undefined, false, 'foreground');
  const cyanTris = spy.triangles.filter((t) => isCyanCoreColor(t.color));
  expect(cyanTris.length).toBeGreaterThanOrEqual(2);
  const rawPts: Pt2[] = [];
  for (const t of cyanTris) {
    for (const pt of [[t.x0, t.y0], [t.x1, t.y1], [t.x2, t.y2]] as const) {
      if (!rawPts.some((q) => Math.hypot(q[0] - pt[0], q[1] - pt[1]) < 1e-3)) rawPts.push(pt);
    }
  }
  const cx = rawPts.reduce((s, p) => s + p[0], 0) / rawPts.length;
  const cy = rawPts.reduce((s, p) => s + p[1], 0) / rawPts.length;
  return rawPts.sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
}

describe('[Audit R37 / Chrome 16807 P1 Closure] M5-14 Painter-Order Overdraw & Tick+2 Separation (RED -> GREEN)', () => {
  it('1. [Chrome P1 #1] multi-pellet breach_scatter draws ALL yellow fan wakes/splinters strictly BEFORE ALL tungsten-cyan diamond cores (0 painter-order erasure)', () => {
    const scenarios = [
      { label: 'normal straight', heat: 0, inRedline: false, aimX: TURRET_X, aimY: 460 },
      { label: 'redline straight', heat: 80, inRedline: true, aimX: TURRET_X, aimY: 460 },
      { label: 'normal angled -105deg', heat: 0, inRedline: false, aimX: 160, aimY: 460 },
    ] as const;

    for (const sc of scenarios) {
      const { scene, sim, fxGfx } = createMawboreScene(5133);
      sim.turret.heat = sc.heat;
      sim.turret.inRedlineZone = sc.inRedline;
      sim.turret.fireCooldown = 0;
      sim.turret.aimAngle = Math.atan2(sc.aimY - TURRET_Y, sc.aimX - TURRET_X);
      scene.renderInterp.captureBeforeTick(sim);
      stepSim(sim, { aimX: sc.aimX, aimY: sc.aimY, holdFire: true });
      sim.ashers = [];
      expect(sim.projectiles.length).toBe(5);

      for (const tickIdx of [0, 1] as const) {
        if (tickIdx > 0) {
          scene.renderInterp.captureBeforeTick(sim);
          stepSim(sim, { aimX: sc.aimX, aimY: sc.aimY, holdFire: false });
          sim.ashers = [];
        }
        // Baseline without projectiles (captures pre-projectile redline ring & post-projectile reticle)
        const saved = sim.projectiles;
        sim.projectiles = [];
        fxGfx.clear();
        scene.renderWorld(0);
        const baseSigs = fxGfx.triangles.map(
          (t) => `${t.color}|${t.alpha.toFixed(4)}|${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)}`,
        );

        // With 5 live pellets
        sim.projectiles = saved;
        fxGfx.clear();
        scene.renderWorld(0);
        const full = fxGfx.triangles;
        const fullSigs = full.map(
          (t) => `${t.color}|${t.alpha.toFixed(4)}|${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)}`,
        );
        let prefix = 0;
        while (prefix < baseSigs.length && prefix < fullSigs.length && fullSigs[prefix] === baseSigs[prefix]) {
          prefix += 1;
        }
        let suffix = 0;
        while (
          suffix < baseSigs.length - prefix &&
          suffix < fullSigs.length - prefix &&
          fullSigs[fullSigs.length - 1 - suffix] === baseSigs[baseSigs.length - 1 - suffix]
        ) {
          suffix += 1;
        }
        const projTris = full.slice(prefix, full.length - suffix);
        const yellowTris = projTris.filter((t) => isYellowFanColor(t.color));
        const cyanTris = projTris.filter((t) => isCyanCoreColor(t.color));
        expect(yellowTris.length, `${sc.label} t+${tickIdx}: emits yellow fan/splinter tris`).toBeGreaterThanOrEqual(5);
        expect(cyanTris.length, `${sc.label} t+${tickIdx}: emits 10 cyan diamond tris`).toBe(10);

        const lastYellowOrder = Math.max(...yellowTris.map((t) => t.order));
        const firstCyanOrder = Math.min(...cyanTris.map((t) => t.order));
        expect(
          lastYellowOrder,
          `${sc.label} t+${tickIdx}: ALL yellow wakes/splinters (maxOrder=${lastYellowOrder}) MUST precede ALL cyan diamonds (minOrder=${firstCyanOrder})`,
        ).toBeLessThan(firstCyanOrder);
      }
    }
  });

  it('2. [Chrome P1 #2] real stepSim volleys maintain > 0.5px 2D cyan separation across ALL 10 pairs at tick+0, tick+1, AND tick+2 (Chrome 3-step progression) across all 4 QA scenarios', () => {
    const scenarios = [
      { label: 'normal_straight', heat: 0, inRedline: false, aimX: TURRET_X, aimY: 460 },
      { label: 'redline_straight', heat: 80, inRedline: true, aimX: TURRET_X, aimY: 460 },
      { label: 'normal_angled105', heat: 0, inRedline: false, aimX: 160, aimY: 460 },
      { label: 'redline_angled105', heat: 80, inRedline: true, aimX: 160, aimY: 460 },
    ] as const;

    for (const sc of scenarios) {
      const { scene, sim } = createMawboreScene(5133);
      sim.turret.heat = sc.heat;
      sim.turret.inRedlineZone = sc.inRedline;
      sim.turret.fireCooldown = 0;
      sim.turret.aimAngle = Math.atan2(sc.aimY - TURRET_Y, sc.aimX - TURRET_X);
      scene.renderInterp.captureBeforeTick(sim);
      stepSim(sim, { aimX: sc.aimX, aimY: sc.aimY, holdFire: true });
      sim.ashers = [];
      expect(sim.projectiles.length).toBe(5);

      for (const stepIdx of [0, 1, 2] as const) {
        if (stepIdx > 0) {
          scene.renderInterp.captureBeforeTick(sim);
          stepSim(sim, { aimX: sc.aimX, aimY: sc.aimY, holdFire: false });
          sim.ashers = [];
        }
        // Check BOTH alpha=0 (exact Chrome frame) and alpha=1 (end of tick, so stepIdx=2 alpha=1 covers tick+3 too!)
        for (const alpha of [0, 1] as const) {
          const hulls = sim.projectiles.map((p) => {
            const pos = scene.renderInterp.getProjectilePos(p, alpha, { x: 0, y: 0 });
            const snap = { ...scene.fillDeliveryProjScratch(p, pos.x, pos.y, sc.inRedline) };
            return extractCyanDiamondHull(snap);
          });
          let minGap = Infinity;
          for (let i = 0; i < hulls.length; i += 1) {
            for (let j = i + 1; j < hulls.length; j += 1) {
              const gap = convexPolySep2D(hulls[i]!, hulls[j]!);
              if (gap < minGap) minGap = gap;
            }
          }
          expect(
            minGap,
            `${sc.label} step=+${stepIdx} alpha=${alpha}: ALL 10 pairwise 2D cyan gaps MUST be > 0.5px (min=${minGap.toFixed(2)}px)`,
          ).toBeGreaterThan(0.5);
        }
      }
    }
  });

  it('3. [2-subpass equivalence] drawDeliveryProjectile foreground_glow + foreground_core equals foreground with zero backing leak and zero extra triangles', () => {
    const scatterSnap: DeliveryProjectileSnapshot = {
      x: 270,
      y: 760,
      vx: 80,
      vy: -980,
      radius: 4.5,
      delivery: 'breach_scatter',
      weaponId: 'mawbore',
      isCrit: false,
      inRedline: true,
    };
    const fgSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(fgSpy, scatterSnap, true, 1, 250, undefined, undefined, false, 'foreground');

    const glowSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(glowSpy, scatterSnap, true, 1, 250, undefined, undefined, false, 'foreground', 'glow');
    const coreSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(coreSpy, scatterSnap, true, 1, 250, undefined, undefined, false, 'foreground', 'core');

    // Zero dark backing (0x0d1015) in either sub-pass
    expect(glowSpy.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
    expect(coreSpy.triangles.some((t) => t.color === 0x0d1015)).toBe(false);
    // Glow sub-pass emits ONLY yellow fan + splinters (0 cyan); Core sub-pass emits ONLY 2 cyan diamond tris (0 yellow)
    expect(glowSpy.triangles.length).toBeGreaterThanOrEqual(1);
    expect(glowSpy.triangles.every((t) => !isCyanCoreColor(t.color))).toBe(true);
    expect(coreSpy.triangles.length).toBe(2);
    expect(coreSpy.triangles.every((t) => isCyanCoreColor(t.color))).toBe(true);
    // Exact triangle count & geometry multiset equivalence vs single 'foreground'
    expect(glowSpy.triangles.length + coreSpy.triangles.length).toBe(fgSpy.triangles.length);
    const sig = (t: RecordedTri) =>
      `${t.color}|${t.alpha.toFixed(5)}|${t.x0.toFixed(3)},${t.y0.toFixed(3)},${t.x1.toFixed(3)},${t.y1.toFixed(3)},${t.x2.toFixed(3)},${t.y2.toFixed(3)}`;
    expect([...glowSpy.triangles, ...coreSpy.triangles].map(sig).sort()).toEqual(fgSpy.triangles.map(sig).sort());
  });
});
