import { afterEach, describe, expect, it, vi } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import {
  DamageNumberPool,
  drawTurretBarrelProfile,
  getTurretMuzzleTipAxial,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import { createSimState, stepSim } from '../src/sim/engine.ts';
import { turretDefToCreateSimOptions } from '../src/sim/turretAdapter.ts';
import {
  DEFENSE_LINE_Y,
  TURRET_MUZZLE_LENGTH,
  TURRET_X,
  TURRET_Y,
} from '../src/sim/constants.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

const DARK_BACKING_HEX = 0x0d1015;
const SHADOW_HEX = 0x11151d;
const MORTAR_MUZZLE_WALL_R = 37.5;
const BLADE_MUZZLE_WALL_R = 40.8;
const BLADE_MIN_APEX_DIST = TURRET_MUZZLE_LENGTH + 24; // 58px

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
  readonly forbiddenCalls: string[] = [];
  strokePathCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;
  private seq = 0;

  fillStyle(color: number, alpha = 1): this {
    this.fillColor = color;
    this.fillAlpha = alpha;
    return this;
  }

  lineStyle(): this {
    this.forbiddenCalls.push('lineStyle');
    return this;
  }

  fillRect(): this {
    return this;
  }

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

  beginPath(): this {
    return this;
  }
  moveTo(): this {
    return this;
  }
  lineTo(): this {
    return this;
  }
  closePath(): this {
    return this;
  }
  fillPath(): this {
    this.forbiddenCalls.push('fillPath');
    return this;
  }
  strokePath(): this {
    this.strokePathCalls += 1;
    this.forbiddenCalls.push('strokePath');
    return this;
  }

  clear(): this {
    this.triangles.length = 0;
    this.forbiddenCalls.length = 0;
    this.strokePathCalls = 0;
    this.seq = 0;
    return this;
  }
}

vi.mock('phaser', () => {
  class MockScene {
    public constructor(_cfg?: unknown) {}
  }
  return {
    default: {
      Scene: MockScene,
      Scale: { Events: { RESIZE: 'resize' } },
      Input: {
        Events: { GAME_OUT: 'gameout' },
        Keyboard: {
          KeyCodes: {
            SPACE: 32, R: 82, M: 77, V: 86, B: 66, Q: 81, E: 69,
            ONE: 49, TWO: 50, THREE: 51, FOUR: 52,
            NUMPAD_ONE: 97, NUMPAD_TWO: 98, NUMPAD_THREE: 99, NUMPAD_FOUR: 100,
          },
        },
      },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
  };
});

import { AshtideScene } from '../src/game/AshtideScene.ts';

function makeLabel() {
  const lbl = {
    visible: false,
    x: 0,
    y: 0,
    setVisible(v: boolean) {
      lbl.visible = v;
      return lbl;
    },
    setPosition(x: number, y: number) {
      lbl.x = x;
      lbl.y = y;
      return lbl;
    },
    setText() {
      return lbl;
    },
    setAlpha() {
      return lbl;
    },
    setColor() {
      return lbl;
    },
    setScale() {
      return lbl;
    },
    setStyle() {
      return lbl;
    },
  };
  return lbl;
}

interface TestSceneHandle {
  sim: SimState;
  fxGfx: StrictWebGLSpy;
  worldGfx: StrictWebGLSpy;
  hudGfx: StrictWebGLSpy;
  overlayGfx: StrictWebGLSpy;
  visualTimeMs: number;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: { render: () => void };
  overheatReticleLabel: ReturnType<typeof makeLabel>;
  sweepCalloutLabel: ReturnType<typeof makeLabel>;
  onboardingHintLabel: ReturnType<typeof makeLabel>;
  renderInterp: {
    captureBeforeTick: (state: SimState) => void;
    getProjectilePos: (p: Projectile, alpha: number, out: { x: number; y: number }) => { x: number; y: number };
  };
  fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
  renderWorld: (alpha: number) => void;
}

function createSceneHarness(turretId: 'cinderlob' | 'tidereel', seed: number) {
  const scene = new AshtideScene() as unknown as TestSceneHandle;
  const simOpts = turretDefToCreateSimOptions(TURRET_BY_ID[turretId]);
  const sim = createSimState(seed, simOpts);
  sim.phase = 'combat';
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.fireCooldown = 0;

  const fxSpy = new StrictWebGLSpy();
  const worldSpy = new StrictWebGLSpy();
  const hudSpy = new StrictWebGLSpy();

  scene.sim = sim;
  scene.fxGfx = fxSpy;
  scene.worldGfx = worldSpy;
  scene.hudGfx = hudSpy;
  scene.overlayGfx = new StrictWebGLSpy();
  scene.visualTimeMs = 250;
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageNumberRenderer = { render: () => {} };
  scene.overheatReticleLabel = makeLabel();
  scene.sweepCalloutLabel = makeLabel();
  scene.onboardingHintLabel = makeLabel();

  return { scene, sim, fxSpy, worldSpy };
}

function triMinRadiusFrom(tris: readonly RecordedTri[], cx: number, cy: number): number {
  let minR = Infinity;
  for (const t of tris) {
    const r0 = Math.hypot(t.x0 - cx, t.y0 - cy);
    const r1 = Math.hypot(t.x1 - cx, t.y1 - cy);
    const r2 = Math.hypot(t.x2 - cx, t.y2 - cy);
    const m = Math.min(r0, r1, r2);
    if (m < minR) minR = m;
  }
  return minR;
}

function triMinAxialFrom(
  tris: readonly RecordedTri[],
  cx: number,
  cy: number,
  dirX: number,
  dirY: number,
): number {
  let minAx = Infinity;
  for (const t of tris) {
    const a0 = (t.x0 - cx) * dirX + (t.y0 - cy) * dirY;
    const a1 = (t.x1 - cx) * dirX + (t.y1 - cy) * dirY;
    const a2 = (t.x2 - cx) * dirX + (t.y2 - cy) * dirY;
    const m = Math.min(a0, a1, a2);
    if (m < minAx) minAx = m;
  }
  return minAx;
}

function triBounds(tris: readonly RecordedTri[]) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const t of tris) {
    minX = Math.min(minX, t.x0, t.x1, t.x2);
    maxX = Math.max(maxX, t.x0, t.x1, t.x2);
    minY = Math.min(minY, t.y0, t.y1, t.y2);
    maxY = Math.max(maxY, t.y0, t.y1, t.y2);
  }
  return { minX, maxX, minY, maxY };
}

function extractNewProjTris(
  all: readonly RecordedTri[],
  baseline: readonly RecordedTri[],
): readonly RecordedTri[] {
  if (baseline.length === 0) return all;
  expect(all.length).toBeGreaterThan(baseline.length);
  const offset = all.length - baseline.length;
  // Verify the baseline triangles sit strictly at the tail (post-projectile HUD/reticle overlay),
  // so slicing [0, offset) isolates 100% exact projectile triangles with zero mis-attribution.
  for (let i = 0; i < baseline.length; i += 1) {
    const a = all[offset + i]!;
    const b = baseline[i]!;
    expect(a.color).toBe(b.color);
    expect(a.x0).toBeCloseTo(b.x0, 3);
    expect(a.y0).toBeCloseTo(b.y0, 3);
  }
  return all.slice(0, offset);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('[M5-11] delayed_mortar (cinderlob) & returning_blade (tidereel) outbound birth-frame C0 muzzle clearance', () => {
  it('1. delayed_mortar (cinderlob): C0 continuity sweep (fwd=28..140), real tick-0 alpha=0/0.5/1 interpolation, live renderWorld shell+fin r>=37.5px clearance against real 36.7px barrel with ground reticle 100% pinned, short-range no-overshoot & edge guards', () => {
    expect(getTurretMuzzleTipAxial('delayed_mortar', 0)).toBeCloseTo(36.7, 5);
    const mortarBarrelSpy = new StrictWebGLSpy();
    drawTurretBarrelProfile(mortarBarrelSpy, TURRET_X, TURRET_Y, -Math.PI / 2, 0, 'delayed_mortar', 0, false, false, 0, false);
    expect(mortarBarrelSpy.triangles.length).toBeGreaterThan(0);
    const mortarRealTip = TURRET_Y - Math.min(...mortarBarrelSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(mortarRealTip, 'real cinderlob zero-recoil barrel tip').toBeCloseTo(36.7, 2);
    expect(MORTAR_MUZZLE_WALL_R).toBeGreaterThan(mortarRealTip);

    const { scene, sim, fxSpy, worldSpy } = createSceneHarness('cinderlob', 5110);

    const makeMortar = (id: number, overrides: Partial<Projectile> = {}): Projectile => ({
      id,
      weaponId: 'cinderlob',
      x: TURRET_X,
      y: TURRET_Y - 34,
      prevX: TURRET_X,
      prevY: TURRET_Y - 34,
      vx: 0,
      vy: -640,
      damage: 90,
      baseDamage: 90,
      radius: 7,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 1,
      hitIds: [],
      isCrit: false,
      inRedline: false,
      delivery: 'delayed_mortar',
      originX: TURRET_X,
      originY: TURRET_Y - 34,
      targetX: TURRET_X,
      targetY: 500,
      fuseTicks: 30,
      fuseRemainingTicks: 29,
      mortarProgress: 1 / 30,
      blastRadius: 67,
      ...overrides,
    });

    // A. C0 continuity sweep over fwd = 28..140 across small (r=5), canonical (r=7), enlarged (r=10, 20), plus giant synthetic r=2048
    for (const radius of [5, 7, 10, 20] as const) {
      for (const deg of [0, -14, 14] as const) {
        const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
        const dx = Math.cos(ang);
        const dy = Math.sin(ang);
        const tx = TURRET_X + dx * 360;
        const ty = TURRET_Y + dy * 360;
        let prevRenderFwd = -Infinity;
        let sawShifted = false;
        let sawUnshifted = false;
        for (let fwd = 28; fwd <= 140; fwd += 1) {
          const px = TURRET_X + dx * fwd;
          const py = TURRET_Y + dy * fwd;
          const p = makeMortar(100 + fwd, {
            x: px,
            y: py,
            prevX: px,
            prevY: py,
            vx: dx * 640,
            vy: dy * 640,
            radius,
            targetX: tx,
            targetY: ty,
          });
          const snap = scene.fillDeliveryProjScratch(p, px, py, false);
          // muzzleTailClampDist MUST stay undefined (keeps tests/m5-8b Test 2 contract 100% intact)
          expect(snap.muzzleTailClampDist).toBeUndefined();
          // Ground impact reticle target MUST NEVER shift
          expect(snap.targetX).toBe(tx);
          expect(snap.targetY).toBe(ty);

          const renderFwd = (snap.x - TURRET_X) * dx + (snap.y - TURRET_Y) * dy;
          if (Number.isFinite(prevRenderFwd)) {
            expect(renderFwd, `mortar r=${radius} deg=${deg} fwd=${fwd} monotonic`).toBeGreaterThanOrEqual(
              prevRenderFwd - 1e-6,
            );
            expect(renderFwd - prevRenderFwd, `mortar r=${radius} deg=${deg} fwd=${fwd} C0 step <= 1.05px`).toBeLessThanOrEqual(
              1.05,
            );
          }
          prevRenderFwd = renderFwd;
          if (Math.hypot(snap.x - px, snap.y - py) > 1e-4) {
            sawShifted = true;
            expect(renderFwd).toBeGreaterThan(MORTAR_MUZZLE_WALL_R);
          } else {
            sawUnshifted = true;
            expect(snap.x).toBeCloseTo(px, 6);
            expect(snap.y).toBeCloseTo(py, 6);
          }
        }
        expect(sawShifted, `mortar r=${radius} deg=${deg} projects emerging birth zone`).toBe(true);
        expect(sawUnshifted, `mortar r=${radius} deg=${deg} hands off cleanly to downrange`).toBe(true);
      }
    }
    // Giant synthetic radius (r=2048) remains finite, C0-monotonic & respects targetFwd cap
    let prevGiantMortarFwd = -Infinity;
    for (let fwd = 28; fwd <= 105; fwd += 1) {
      const py = TURRET_Y - fwd;
      const p = makeMortar(1900 + fwd, { y: py, prevY: py, radius: 2048, targetX: TURRET_X, targetY: TURRET_Y - 360 });
      const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, false);
      expect(Number.isFinite(snap.x) && Number.isFinite(snap.y)).toBe(true);
      const rf = TURRET_Y - snap.y;
      expect(rf).toBeLessThanOrEqual(360 + 1e-5);
      if (Number.isFinite(prevGiantMortarFwd)) {
        expect(rf).toBeGreaterThanOrEqual(prevGiantMortarFwd - 1e-6);
      }
      prevGiantMortarFwd = rf;
    }

    // B. Short-range no-overshoot check: shortest legal mortar shot (targetY = DEFENSE_LINE_Y - 12 = 808 -> targetFwd = 52)
    // AND synthetic ultra-short target (targetFwd = 44 < clearStart) never overshoot target and never shift backward
    for (const targetFwd of [52, 44] as const) {
      const targetY = TURRET_Y - targetFwd;
      let prevRenderFwd = -Infinity;
      for (let fwd = 30; fwd <= 62; fwd += 1) {
        const py = TURRET_Y - fwd;
        const p = makeMortar(200 + fwd, {
          x: TURRET_X,
          y: py,
          vx: 0,
          vy: -(targetFwd - 34) / 0.5,
          targetX: TURRET_X,
          targetY,
        });
        const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, false);
        const renderFwd = TURRET_Y - snap.y;
        expect(snap.muzzleTailClampDist).toBeUndefined();
        expect(snap.targetX).toBe(TURRET_X);
        expect(snap.targetY).toBe(targetY);
        if (fwd <= targetFwd) {
          expect(
            renderFwd,
            `short-range targetFwd=${targetFwd} fwd=${fwd}: shell must NEVER overshoot target reticle`,
          ).toBeLessThanOrEqual(targetFwd + 1e-6);
        }
        // Never shifts backward behind actual sim position
        expect(renderFwd, `short-range targetFwd=${targetFwd} fwd=${fwd}: never backward`).toBeGreaterThanOrEqual(
          fwd - 1e-6,
        );
        if (Number.isFinite(prevRenderFwd)) {
          expect(renderFwd).toBeGreaterThanOrEqual(prevRenderFwd - 1e-6);
          expect(renderFwd - prevRenderFwd).toBeLessThanOrEqual(1.05);
        }
        prevRenderFwd = renderFwd;
      }
    }

    // C. Authentic stepSim + renderInterp.captureBeforeTick(sim) tick-0 alpha=0 / 0.5 / 1.0 live renderWorld check
    const targetX = TURRET_X;
    const targetY = 500;
    sim.projectiles = [];
    scene.renderInterp.captureBeforeTick(sim);
    stepSim(sim, { aimX: targetX, aimY: targetY, holdFire: true });
    expect(sim.projectiles.length, 'cinderlob fires 1 real delayed_mortar projectile').toBe(1);
    const liveMortar = sim.projectiles[0]!;
    expect(liveMortar.delivery).toBe('delayed_mortar');
    expect(liveMortar.mortarProgress).toBeCloseTo(1 / 30, 5);
    // Canonical cinderlob has spreadDeg = 1.6deg, so live target sits near (270, 500)
    expect(Math.abs(liveMortar.targetX! - targetX)).toBeLessThanOrEqual(12);
    expect(Math.abs(liveMortar.targetY! - targetY)).toBeLessThanOrEqual(12);
    sim.ashers = [];

    // Non-vacuous interpolation verification at alpha = 0.5
    const interpProbe = { x: 0, y: 0 };
    scene.renderInterp.getProjectilePos(liveMortar, 0.5, interpProbe);
    expect(
      Math.abs(interpProbe.y - liveMortar.y),
      'renderInterp MUST actively back-project tick-0 mortar at alpha=0.5 (non-vacuous)',
    ).toBeGreaterThan(2);

    const savedLiveMortar = liveMortar;
    sim.projectiles = [];
    fxSpy.clear();
    scene.renderWorld(1);
    const mortarBaseTris = fxSpy.triangles.slice();
    sim.projectiles = [savedLiveMortar];

    for (const alpha of [0, 0.5, 1] as const) {
      fxSpy.clear();
      worldSpy.clear();
      scene.renderWorld(alpha);
      expect(fxSpy.strokePathCalls).toBe(0);
      expect(fxSpy.forbiddenCalls).toEqual([]);

      // Ground reticle triangles sit around targetY=500 (y < 620); airborne shell+fin+shadow sit near turret (y > 700)
      const projTris = extractNewProjTris(fxSpy.triangles, mortarBaseTris);
      const reticleTris = projTris.filter((t) => Math.max(t.y0, t.y1, t.y2) < 620);
      const shellTris = projTris.filter((t) => Math.min(t.y0, t.y1, t.y2) > 700);
      expect(reticleTris.length, `alpha=${alpha}: ground reticle renders`).toBeGreaterThan(20);
      expect(shellTris.length, `alpha=${alpha}: airborne shell + fin + backing renders`).toBeGreaterThan(15);

      // Ground impact reticle stays 100% centered on (liveMortar.targetX, liveMortar.targetY)
      const rb = triBounds(reticleTris);
      expect((rb.minX + rb.maxX) * 0.5, `alpha=${alpha}: reticle X pinned`).toBeCloseTo(liveMortar.targetX!, 1);
      expect((rb.minY + rb.maxY) * 0.5, `alpha=${alpha}: reticle Y pinned`).toBeCloseTo(liveMortar.targetY!, 1);

      // Strict Pass-1 backing < Pass-2 foreground ordering on airborne shell
      const shellPass1 = shellTris.filter(
        (t) => t.color === DARK_BACKING_HEX || (t.color === SHADOW_HEX && t.alpha < 0.5),
      );
      const shellPass2 = shellTris.filter(
        (t) => t.color !== DARK_BACKING_HEX && !(t.color === SHADOW_HEX && t.alpha < 0.5),
      );
      expect(shellPass1.length).toBeGreaterThan(5);
      expect(shellPass2.length).toBeGreaterThan(5);
      expect(Math.max(...shellPass1.map((t) => t.order))).toBeLessThan(Math.min(...shellPass2.map((t) => t.order)));

      // ALL airborne mortar shell + rear stabilizer fin backing vertices strictly clear r >= 37.5px & y <= turret.y - 37.5
      const minR = triMinRadiusFrom(shellTris, TURRET_X, TURRET_Y);
      const sb = triBounds(shellTris);
      expect(minR, `alpha=${alpha}: mortar shell+fin backing minR >= 37.5px`).toBeGreaterThanOrEqual(
        MORTAR_MUZZLE_WALL_R - 0.01,
      );
      expect(sb.maxY, `alpha=${alpha}: mortar shell+fin backing maxY <= turret.y - 37.5`).toBeLessThanOrEqual(
        TURRET_Y - MORTAR_MUZZLE_WALL_R + 0.01,
      );
    }

    // Negative control in live renderWorld: deployable & bounced mortar at fwd=34 stay 100% unshifted
    // (their rear stabilizer fin backing genuinely reaches y > TURRET_Y - 37.5 + 10, proving clearance above is non-vacuous!)
    for (const [label, extra] of [
      ['deployable', { isDeployableShot: true }],
      ['bounced', { bouncedCount: 1 }],
    ] as const) {
      sim.projectiles = [makeMortar(295, { x: TURRET_X, y: TURRET_Y - 34, ...extra })];
      fxSpy.clear();
      scene.renderWorld(1);
      const projTris = extractNewProjTris(fxSpy.triangles, mortarBaseTris);
      const shellTris = projTris.filter((t) => Math.min(t.y0, t.y1, t.y2) > 700);
      expect(
        triBounds(shellTris).maxY,
        `${label} mortar at fwd=34 stays unshifted (rear fin backing reaches ~837.3 > 822.5)`,
      ).toBeGreaterThan(TURRET_Y - MORTAR_MUZZLE_WALL_R + 10);
    }

    // D. Rotated turret aim (+22deg right): live renderWorld shell + fin backing clears rotated barrel wall >= 37.5px & r >= 37.5px
    const rotAim = -Math.PI / 2 + (22 * Math.PI) / 180;
    const aimCos = Math.cos(rotAim);
    const aimSin = Math.sin(rotAim);
    sim.turret.aimAngle = rotAim;
    const rotTx = TURRET_X + aimCos * 340;
    const rotTy = TURRET_Y + aimSin * 340;
    const rotMx = TURRET_X + aimCos * TURRET_MUZZLE_LENGTH;
    const rotMy = TURRET_Y + aimSin * TURRET_MUZZLE_LENGTH;
    sim.projectiles = [
      makeMortar(299, {
        x: rotMx,
        y: rotMy,
        prevX: rotMx,
        prevY: rotMy,
        vx: (rotTx - rotMx) / 0.5,
        vy: (rotTy - rotMy) / 0.5,
        originX: rotMx,
        originY: rotMy,
        targetX: rotTx,
        targetY: rotTy,
        mortarProgress: 1 / 30,
      }),
    ];
    fxSpy.clear();
    worldSpy.clear();
    scene.renderWorld(1);
    const rotShellTris = fxSpy.triangles.filter((t) => Math.min(t.y0, t.y1, t.y2) > 700);
    expect(rotShellTris.length).toBeGreaterThan(15);
    expect(triMinAxialFrom(rotShellTris, TURRET_X, TURRET_Y, aimCos, aimSin)).toBeGreaterThanOrEqual(
      MORTAR_MUZZLE_WALL_R - 0.01,
    );
    expect(triMinRadiusFrom(rotShellTris, TURRET_X, TURRET_Y)).toBeGreaterThanOrEqual(MORTAR_MUZZLE_WALL_R - 0.01);

    // E. Shortest legal real mortar shot in live renderWorld (targetY = DEFENSE_LINE_Y - 12 = 808): zero overshoot & zero barrel overlap
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.fireCooldown = 0;
    sim.projectiles = [];
    scene.renderInterp.captureBeforeTick(sim);
    stepSim(sim, { aimX: TURRET_X, aimY: DEFENSE_LINE_Y - 12, holdFire: true });
    expect(sim.projectiles.length).toBe(1);
    const shortMortar = sim.projectiles[0]!;
    sim.ashers = [];
    expect(shortMortar.targetY).toBeCloseTo(DEFENSE_LINE_Y - 12, 3);
    const shortSnap = scene.fillDeliveryProjScratch(shortMortar, shortMortar.x, shortMortar.y, false);
    expect(shortSnap.y, 'short-range shell center never overshoots targetY=808').toBeGreaterThanOrEqual(
      shortMortar.targetY! - 1e-6,
    );
    expect(shortSnap.targetY).toBe(shortMortar.targetY);
    sim.projectiles = [];
    fxSpy.clear();
    scene.renderWorld(0.5);
    const shortBaseTris = fxSpy.triangles.slice();
    sim.projectiles = [shortMortar];
    fxSpy.clear();
    scene.renderWorld(0.5);
    const shortTris = extractNewProjTris(fxSpy.triangles, shortBaseTris);
    // Reticle is clipped to WORLD_HIGHWAY_CLIP_BOUNDS (maxY=820 <= 822.5), shell clears >= 37.5px (maxY <= 822.5)
    expect(triBounds(shortTris).maxY).toBeLessThanOrEqual(TURRET_Y - MORTAR_MUZZLE_WALL_R + 0.01);

    // F. Downrange, deployable, bounced, off-axis, behind-turret, zero-vel, huge-vel & non-finite guards
    const downrange = makeMortar(301, { y: TURRET_Y - 120, prevY: TURRET_Y - 120 });
    const drSnap = scene.fillDeliveryProjScratch(downrange, TURRET_X, TURRET_Y - 120, false);
    expect(drSnap.x).toBe(TURRET_X);
    expect(drSnap.y).toBe(TURRET_Y - 120);
    expect(drSnap.muzzleTailClampDist).toBeUndefined();

    const deployable = makeMortar(302, { isDeployableShot: true });
    const depSnap = scene.fillDeliveryProjScratch(deployable, TURRET_X, TURRET_Y - 34, false);
    expect(depSnap.x).toBe(TURRET_X);
    expect(depSnap.y).toBe(TURRET_Y - 34);

    const bounced = makeMortar(303, { bouncedCount: 1 });
    const bncSnap = scene.fillDeliveryProjScratch(bounced, TURRET_X, TURRET_Y - 34, false);
    expect(bncSnap.x).toBe(TURRET_X);
    expect(bncSnap.y).toBe(TURRET_Y - 34);

    const offAxis = makeMortar(304, { x: TURRET_X + 44 });
    const offSnap = scene.fillDeliveryProjScratch(offAxis, TURRET_X + 44, TURRET_Y - 34, false);
    expect(offSnap.x).toBe(TURRET_X + 44);
    expect(offSnap.y).toBe(TURRET_Y - 34);

    const behind = makeMortar(305, { y: TURRET_Y + 10 });
    const behSnap = scene.fillDeliveryProjScratch(behind, TURRET_X, TURRET_Y + 10, false);
    expect(behSnap.y).toBe(TURRET_Y + 10);

    const zeroVel = makeMortar(306, { vx: 0, vy: 0 });
    const zvSnap = scene.fillDeliveryProjScratch(zeroVel, TURRET_X, TURRET_Y - 34, false);
    expect(zvSnap.x).toBe(TURRET_X);
    expect(zvSnap.y).toBe(TURRET_Y - 34);

    const hugeVel = makeMortar(307, { vx: 1.5e308, vy: -1.5e308, targetX: undefined, targetY: undefined });
    const hvSnap = scene.fillDeliveryProjScratch(
      hugeVel,
      TURRET_X + Math.SQRT1_2 * 34,
      TURRET_Y - Math.SQRT1_2 * 34,
      false,
    );
    expect(Number.isFinite(hvSnap.x) && Number.isFinite(hvSnap.y)).toBe(true);
    expect(Math.hypot(hvSnap.x - TURRET_X, hvSnap.y - TURRET_Y)).toBeGreaterThan(MORTAR_MUZZLE_WALL_R);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const badPosSnap = scene.fillDeliveryProjScratch(makeMortar(308), bad, TURRET_Y - 34, false);
      expect(badPosSnap.y).toBe(TURRET_Y - 34);
      const badVelSnap = scene.fillDeliveryProjScratch(makeMortar(309, { vy: bad }), TURRET_X, TURRET_Y - 34, false);
      expect(badVelSnap.y).toBe(TURRET_Y - 34);
      const badRadSnap = scene.fillDeliveryProjScratch(makeMortar(310, { radius: bad }), TURRET_X, TURRET_Y - 34, false);
      expect(Number.isFinite(badRadSnap.x) && Number.isFinite(badRadSnap.y)).toBe(true);
      const badTgtSnap = scene.fillDeliveryProjScratch(
        makeMortar(311, { targetX: bad, targetY: bad }),
        TURRET_X,
        TURRET_Y - 34,
        false,
      );
      expect(Number.isFinite(badTgtSnap.x) && Number.isFinite(badTgtSnap.y)).toBe(true);
      expect(TURRET_Y - badTgtSnap.y).toBeGreaterThan(MORTAR_MUZZLE_WALL_R);
    }

    // G. Zero trig calls in downrange hot path for delayed_mortar
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    for (const fwd of [220, 320, 480] as const) {
      scene.fillDeliveryProjScratch(makeMortar(320 + fwd, { y: TURRET_Y - fwd }), TURRET_X, TURRET_Y - fwd, false);
    }
    expect(cosSpy, 'downrange delayed_mortar hot path makes 0 Math.cos calls').toHaveBeenCalledTimes(0);
    expect(sinSpy, 'downrange delayed_mortar hot path makes 0 Math.sin calls').toHaveBeenCalledTimes(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
  });

  it('2. returning_blade (tidereel): C0 continuity sweep (fwd=28..140), real tick-0 alpha=0/0.5/1 interpolation, 360deg worst-case sawblade tooth+backing r>=40.8px clearance against real 40.2px fork prongs, close-apex monotonic cap & hover/return shift===0 catcher proof', () => {
    expect(getTurretMuzzleTipAxial('returning_blade', 0)).toBeCloseTo(40.2, 5);
    const bladeBarrelSpy = new StrictWebGLSpy();
    drawTurretBarrelProfile(bladeBarrelSpy, TURRET_X, TURRET_Y, -Math.PI / 2, 0, 'returning_blade', 0, false, false, 0, false);
    expect(bladeBarrelSpy.triangles.length).toBeGreaterThan(0);
    const bladeRealTip = TURRET_Y - Math.min(...bladeBarrelSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(bladeRealTip, 'real tidereel zero-recoil fork prong tip').toBeCloseTo(40.2, 2);
    expect(BLADE_MUZZLE_WALL_R).toBeGreaterThan(bladeRealTip);

    const { scene, sim, fxSpy, worldSpy } = createSceneHarness('tidereel', 5111);

    const makeBlade = (id: number, overrides: Partial<Projectile> = {}): Projectile => ({
      id,
      weaponId: 'tidereel',
      x: TURRET_X,
      y: TURRET_Y - 34,
      prevX: TURRET_X,
      prevY: TURRET_Y,
      vx: 0,
      vy: -1160,
      damage: 38.6,
      baseDamage: 38.6,
      radius: 14.3, // Canonical tidereel bladeRadius = blastRadius(26) * 0.55 = 14.3
      pierceLeft: 3,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 1,
      hitIds: [],
      isCrit: false,
      inRedline: false,
      delivery: 'returning_blade',
      originX: TURRET_X,
      originY: TURRET_Y,
      targetX: TURRET_X,
      targetY: 500,
      blastRadius: 26,
      bladePhase: 'outbound',
      hoverTicksLeft: 27,
      returnDamageMult: 1.4,
      returnFlankSign: 1,
      returnProgress: 0,
      returnTotalTicks: 0,
      ...overrides,
    });

    // A. Outbound C0 continuity sweep over fwd = 28..140 across small (r=7.5), canonical (r=14.3),
    // max upgraded (r=18), enlarged (r=25), plus bladePhase: undefined fallback & giant synthetic r=2048
    for (const radius of [7.5, 14.3, 18, 25] as const) {
      for (const phase of ['outbound', undefined] as const) {
        let prevRenderFwd = -Infinity;
        let sawShifted = false;
        let sawUnshifted = false;
        for (let fwd = 28; fwd <= 140; fwd += 1) {
          const py = TURRET_Y - fwd;
          const p = makeBlade(400 + fwd, {
            x: TURRET_X,
            y: py,
            radius,
            bladePhase: phase,
            targetX: TURRET_X,
            targetY: 500,
          });
          const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, false);
          expect(snap.muzzleTailClampDist).toBeUndefined();
          const renderFwd = TURRET_Y - snap.y;
          if (Number.isFinite(prevRenderFwd)) {
            expect(renderFwd, `blade r=${radius} phase=${String(phase)} fwd=${fwd} monotonic`).toBeGreaterThanOrEqual(
              prevRenderFwd - 1e-6,
            );
            expect(
              renderFwd - prevRenderFwd,
              `blade r=${radius} phase=${String(phase)} fwd=${fwd} C0 step <= 1.05px`,
            ).toBeLessThanOrEqual(1.05);
          }
          prevRenderFwd = renderFwd;
          if (Math.abs(snap.y - py) > 1e-4) {
            sawShifted = true;
            expect(renderFwd).toBeGreaterThan(BLADE_MUZZLE_WALL_R);
          } else {
            sawUnshifted = true;
            expect(snap.x).toBe(TURRET_X);
            expect(snap.y).toBe(py);
          }
        }
        expect(sawShifted, `blade r=${radius} phase=${String(phase)} projects emerging birth zone`).toBe(true);
        expect(sawUnshifted, `blade r=${radius} phase=${String(phase)} hands off cleanly before fwd=140`).toBe(true);
      }
    }
    // Giant synthetic radius (r=2048) remains finite, C0-monotonic & respects targetFwd cap
    let prevGiantBladeFwd = -Infinity;
    for (let fwd = 28; fwd <= 105; fwd += 1) {
      const py = TURRET_Y - fwd;
      const p = makeBlade(4900 + fwd, { y: py, prevY: py, radius: 2048, targetX: TURRET_X, targetY: 500 });
      const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, false);
      expect(Number.isFinite(snap.x) && Number.isFinite(snap.y)).toBe(true);
      const rf = TURRET_Y - snap.y;
      expect(rf).toBeLessThanOrEqual(TURRET_Y - 500 + 1e-5);
      if (Number.isFinite(prevGiantBladeFwd)) {
        expect(rf).toBeGreaterThanOrEqual(prevGiantBladeFwd - 1e-6);
      }
      prevGiantBladeFwd = rf;
    }

    // B. Close-apex monotonic guard (BLADE_MIN_APEX_DIST = 58 & real maxBladeY = 796 -> targetFwd = 64):
    // outbound blade stays C0 monotonic and NEVER overshoots its close hover apex
    for (const [radius, apexDist] of [
      [7.5, BLADE_MIN_APEX_DIST],
      [14.3, TURRET_Y - (DEFENSE_LINE_Y - 24)], // 64px real minimum world apex
      [14.3, BLADE_MIN_APEX_DIST], // 58px synthetic ultra-close apex
    ] as const) {
      const targetY = TURRET_Y - apexDist;
      let prevRenderFwd = -Infinity;
      for (let fwd = 30; fwd <= apexDist + 10; fwd += 1) {
        const py = TURRET_Y - fwd;
        const p = makeBlade(450 + fwd, {
          x: TURRET_X,
          y: py,
          radius,
          targetX: TURRET_X,
          targetY,
          bladePhase: 'outbound',
        });
        const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, false);
        const renderFwd = TURRET_Y - snap.y;
        if (fwd <= apexDist) {
          expect(renderFwd, `close-apex r=${radius} apex=${apexDist} fwd=${fwd} no overshoot`).toBeLessThanOrEqual(
            apexDist + 1e-6,
          );
        }
        expect(renderFwd, `close-apex r=${radius} apex=${apexDist} fwd=${fwd} never backward`).toBeGreaterThanOrEqual(
          fwd - 1e-6,
        );
        if (Number.isFinite(prevRenderFwd)) {
          expect(renderFwd).toBeGreaterThanOrEqual(prevRenderFwd - 1e-6);
          expect(renderFwd - prevRenderFwd).toBeLessThanOrEqual(1.05);
        }
        prevRenderFwd = renderFwd;
      }
    }

    // C. CRITICAL PHASE GUARD: 'hover' and 'return' blades across fwd = 10..65 (including fwd = 34..55)
    // MUST have shift === 0 (100% untouched so returning sawblades fly straight back into catcher prongs!)
    for (const phase of ['hover', 'return'] as const) {
      for (let fwd = 10; fwd <= 65; fwd += 1) {
        const py = TURRET_Y - fwd;
        // Test BOTH upward-pointing (outbound-like) AND downward-pointing (returning) velocities
        for (const vy of [-1160, 1160, 0] as const) {
          const p = makeBlade(500 + fwd, {
            x: TURRET_X,
            y: py,
            vx: 0,
            vy,
            bladePhase: phase,
          });
          const snap = scene.fillDeliveryProjScratch(p, TURRET_X, py, true);
          expect(snap.x, `phase=${phase} fwd=${fwd} vy=${vy}: shiftX === 0`).toBe(TURRET_X);
          expect(snap.y, `phase=${phase} fwd=${fwd} vy=${vy}: shiftY === 0`).toBe(py);
          expect(snap.muzzleTailClampDist).toBeUndefined();
        }
      }
    }

    // Also prove in live renderWorld that a 'return' blade at fwd=40 is NOT pushed out past 39.5px
    // (its teeth genuinely reach inside r < 39.5px toward the catcher prongs!)
    sim.projectiles = [
      makeBlade(590, {
        x: TURRET_X,
        y: TURRET_Y - 40,
        prevX: TURRET_X,
        prevY: TURRET_Y - 40,
        vx: 0,
        vy: 1160,
        bladePhase: 'return',
      }),
    ];
    fxSpy.clear();
    scene.renderWorld(1);
    expect(fxSpy.triangles.length).toBeGreaterThan(20);
    expect(
      triMinRadiusFrom(fxSpy.triangles, TURRET_X, TURRET_Y),
      'returning blade at fwd=40 flies unhindered into catcher zone (r < 39.5px)',
    ).toBeLessThan(BLADE_MUZZLE_WALL_R - 10);

    // D. Authentic stepSim + renderInterp.captureBeforeTick(sim) tick-0 alpha=0 / 0.5 / 1.0 live renderWorld check
    // across ALL 360deg spin angles including exact worst-case tooth tip straight down (timeMs ≈ 450.27ms)
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.fireCooldown = 0;
    sim.projectiles = [];
    scene.renderInterp.captureBeforeTick(sim);
    stepSim(sim, { aimX: TURRET_X, aimY: 500, holdFire: true });
    expect(sim.projectiles.length, 'tidereel fires 1 real returning_blade projectile').toBe(1);
    const liveBlade = sim.projectiles[0]!;
    expect(liveBlade.delivery).toBe('returning_blade');
    expect(liveBlade.bladePhase).toBe('outbound');
    expect(liveBlade.radius).toBeCloseTo(14.3, 3);
    sim.ashers = [];

    // Non-vacuous interpolation verification at alpha = 0.5
    const bladeProbe = { x: 0, y: 0 };
    scene.renderInterp.getProjectilePos(liveBlade, 0.5, bladeProbe);
    expect(
      Math.abs(bladeProbe.y - liveBlade.y),
      'renderInterp MUST actively back-project tick-0 returning_blade at alpha=0.5 (non-vacuous)',
    ).toBeGreaterThan(5);

    sim.projectiles = [];
    fxSpy.clear();
    scene.renderWorld(1);
    const bladeBaseTris = fxSpy.triangles.slice();
    sim.projectiles = [liveBlade];

    const worstDownToothTimeMs = (Math.PI / 2 - 0.22) / 0.003; // ~450.265ms: tooth tip points dead straight down (+Y)
    for (const alpha of [0, 0.5, 1] as const) {
      for (const timeMs of [0, 150, 300, worstDownToothTimeMs, 520] as const) {
        scene.visualTimeMs = timeMs;
        fxSpy.clear();
        worldSpy.clear();
        scene.renderWorld(alpha);
        expect(fxSpy.strokePathCalls).toBe(0);
        expect(fxSpy.forbiddenCalls).toEqual([]);

        const bladeTris = extractNewProjTris(fxSpy.triangles, bladeBaseTris);
        // Strict Pass-1 backing < Pass-2 foreground ordering
        const pass1 = bladeTris.filter((t) => t.color === DARK_BACKING_HEX);
        const pass2 = bladeTris.filter((t) => t.color !== DARK_BACKING_HEX);
        expect(pass1.length, `alpha=${alpha} t=${timeMs}: sawblade Pass-1 backing renders`).toBeGreaterThan(15);
        expect(pass2.length, `alpha=${alpha} t=${timeMs}: sawblade Pass-2 foreground renders`).toBeGreaterThan(15);
        expect(Math.max(...pass1.map((t) => t.order))).toBeLessThan(Math.min(...pass2.map((t) => t.order)));

        // ALL spinning sawblade teeth + Pass-1 mitered backing vertices strictly clear r >= 39.5px & y <= turret.y - 39.5
        const minR = triMinRadiusFrom(bladeTris, TURRET_X, TURRET_Y);
        const bb = triBounds(bladeTris);
        expect(
          minR,
          `alpha=${alpha} t=${timeMs.toFixed(1)}: outbound blade teeth+backing minR >= 39.5px`,
        ).toBeGreaterThanOrEqual(BLADE_MUZZLE_WALL_R - 0.01);
        expect(
          bb.maxY,
          `alpha=${alpha} t=${timeMs.toFixed(1)}: outbound blade teeth+backing maxY <= turret.y - 39.5`,
        ).toBeLessThanOrEqual(TURRET_Y - BLADE_MUZZLE_WALL_R + 0.01);
      }
    }

    // Also verify max upgraded blade radius (r=18) & small blade radius (r=7.5) at worst-case downward tooth angle
    scene.visualTimeMs = worstDownToothTimeMs;
    for (const testRadius of [7.5, 18] as const) {
      sim.projectiles = [makeBlade(610, { radius: testRadius, x: TURRET_X, y: TURRET_Y - 34 })];
      fxSpy.clear();
      scene.renderWorld(1);
      const bladeTris = extractNewProjTris(fxSpy.triangles, bladeBaseTris);
      expect(
        triMinRadiusFrom(bladeTris, TURRET_X, TURRET_Y),
        `r=${testRadius} worst-case downward tooth clears r >= 39.5px`,
      ).toBeGreaterThanOrEqual(BLADE_MUZZLE_WALL_R - 0.01);
      expect(
        triBounds(bladeTris).maxY,
        `r=${testRadius} worst-case downward tooth clears maxY <= turret.y - 39.5`,
      ).toBeLessThanOrEqual(TURRET_Y - BLADE_MUZZLE_WALL_R + 0.01);
    }

    // Negative control in live renderWorld: 'hover', deployable & bounced blades near turret stay 100% unshifted
    for (const [label, extra] of [
      ['hover', { bladePhase: 'hover' as const, x: TURRET_X, y: TURRET_Y - 40, vx: 0, vy: 0 }],
      ['deployable', { isDeployableShot: true, x: TURRET_X, y: TURRET_Y - 34 }],
      ['bounced', { bouncedCount: 1, x: TURRET_X, y: TURRET_Y - 34 }],
    ] as const) {
      sim.projectiles = [makeBlade(615, extra)];
      fxSpy.clear();
      scene.renderWorld(1);
      const bladeTris = extractNewProjTris(fxSpy.triangles, bladeBaseTris);
      expect(
        triMinRadiusFrom(bladeTris, TURRET_X, TURRET_Y),
        `${label} blade stays 100% unshifted (teeth enter r < 39.5 - 10)`,
      ).toBeLessThan(BLADE_MUZZLE_WALL_R - 10);
    }

    // E. Rotated turret aim (+22deg right): outbound blade clears rotated rail plane >= 39.5px & r >= 39.5px
    const rotAim = -Math.PI / 2 + (22 * Math.PI) / 180;
    const aimCos = Math.cos(rotAim);
    const aimSin = Math.sin(rotAim);
    sim.turret.aimAngle = rotAim;
    const rotMx = TURRET_X + aimCos * TURRET_MUZZLE_LENGTH;
    const rotMy = TURRET_Y + aimSin * TURRET_MUZZLE_LENGTH;
    sim.projectiles = [
      makeBlade(620, {
        x: rotMx,
        y: rotMy,
        prevX: TURRET_X,
        prevY: TURRET_Y,
        vx: aimCos * 1160,
        vy: aimSin * 1160,
        targetX: TURRET_X + aimCos * 340,
        targetY: TURRET_Y + aimSin * 340,
      }),
    ];
    for (const timeMs of [0, 120, 240, 360, 480] as const) {
      scene.visualTimeMs = timeMs;
      fxSpy.clear();
      scene.renderWorld(1);
      const bladeTris = extractNewProjTris(fxSpy.triangles, bladeBaseTris);
      expect(triMinAxialFrom(bladeTris, TURRET_X, TURRET_Y, aimCos, aimSin)).toBeGreaterThanOrEqual(
        BLADE_MUZZLE_WALL_R - 0.01,
      );
      expect(triMinRadiusFrom(bladeTris, TURRET_X, TURRET_Y)).toBeGreaterThanOrEqual(BLADE_MUZZLE_WALL_R - 0.01);
    }

    // E2. Full real stepSim lifecycle (outbound -> hover -> return back into catcher prongs):
    // outbound stays monotonic & clears >= 39.5px on launch, while return stays shift === 0 all the way into catcher!
    sim.turret.aimAngle = -Math.PI / 2;
    sim.turret.fireCooldown = 0;
    sim.projectiles = [];
    sim.ashers = [];
    scene.renderInterp.captureBeforeTick(sim);
    stepSim(sim, { aimX: TURRET_X, aimY: 660, holdFire: true });
    expect(sim.projectiles.length).toBe(1);
    let sawOutbound = false;
    let sawHover = false;
    let sawReturnNearTurret = false;
    let prevOutFwd = -Infinity;
    for (let tick = 0; tick < 80 && sim.projectiles.length > 0; tick += 1) {
      const b = sim.projectiles[0]!;
      const snap = scene.fillDeliveryProjScratch(b, b.x, b.y, false);
      expect(snap.muzzleTailClampDist).toBeUndefined();
      if (b.bladePhase === 'outbound') {
        sawOutbound = true;
        const rf = TURRET_Y - snap.y;
        if (Number.isFinite(prevOutFwd)) {
          expect(rf).toBeGreaterThanOrEqual(prevOutFwd - 1e-6);
        }
        prevOutFwd = rf;
      } else if (b.bladePhase === 'hover') {
        sawHover = true;
        expect(snap.x).toBe(b.x);
        expect(snap.y).toBe(b.y);
      } else if (b.bladePhase === 'return') {
        expect(snap.x).toBe(b.x);
        expect(snap.y).toBe(b.y);
        if (Math.hypot(b.x - TURRET_X, b.y - TURRET_Y) < 60) {
          sawReturnNearTurret = true;
        }
      }
      scene.renderInterp.captureBeforeTick(sim);
      stepSim(sim, { aimX: TURRET_X, aimY: 660, holdFire: false });
      sim.ashers = [];
    }
    expect(sawOutbound, 'real lifecycle observed outbound phase').toBe(true);
    expect(sawHover, 'real lifecycle observed hover phase').toBe(true);
    expect(sawReturnNearTurret, 'real lifecycle observed return blade flying <60px into catcher with shift===0').toBe(true);

    // F. Downrange, deployable, bounced, off-axis, behind-turret, zero-vel, huge-vel & non-finite guards
    sim.turret.aimAngle = -Math.PI / 2;
    const downrange = makeBlade(701, { y: TURRET_Y - 120, prevY: TURRET_Y - 120 });
    const drSnap = scene.fillDeliveryProjScratch(downrange, TURRET_X, TURRET_Y - 120, false);
    expect(drSnap.x).toBe(TURRET_X);
    expect(drSnap.y).toBe(TURRET_Y - 120);
    expect(drSnap.muzzleTailClampDist).toBeUndefined();

    const deployable = makeBlade(702, { isDeployableShot: true });
    const depSnap = scene.fillDeliveryProjScratch(deployable, TURRET_X, TURRET_Y - 34, false);
    expect(depSnap.x).toBe(TURRET_X);
    expect(depSnap.y).toBe(TURRET_Y - 34);

    const bounced = makeBlade(703, { bouncedCount: 1 });
    const bncSnap = scene.fillDeliveryProjScratch(bounced, TURRET_X, TURRET_Y - 34, false);
    expect(bncSnap.x).toBe(TURRET_X);
    expect(bncSnap.y).toBe(TURRET_Y - 34);

    const offAxis = makeBlade(704, { x: TURRET_X + 44 });
    const offSnap = scene.fillDeliveryProjScratch(offAxis, TURRET_X + 44, TURRET_Y - 34, false);
    expect(offSnap.x).toBe(TURRET_X + 44);
    expect(offSnap.y).toBe(TURRET_Y - 34);

    const behind = makeBlade(705, { y: TURRET_Y + 10 });
    const behSnap = scene.fillDeliveryProjScratch(behind, TURRET_X, TURRET_Y + 10, false);
    expect(behSnap.y).toBe(TURRET_Y + 10);

    const zeroVel = makeBlade(706, { vx: 0, vy: 0 });
    const zvSnap = scene.fillDeliveryProjScratch(zeroVel, TURRET_X, TURRET_Y - 34, false);
    expect(zvSnap.x).toBe(TURRET_X);
    expect(zvSnap.y).toBe(TURRET_Y - 34);

    const hugeVel = makeBlade(707, { vx: 1.5e308, vy: -1.5e308, targetX: undefined, targetY: undefined });
    const hvSnap = scene.fillDeliveryProjScratch(
      hugeVel,
      TURRET_X + Math.SQRT1_2 * 34,
      TURRET_Y - Math.SQRT1_2 * 34,
      false,
    );
    expect(Number.isFinite(hvSnap.x) && Number.isFinite(hvSnap.y)).toBe(true);
    expect(Math.hypot(hvSnap.x - TURRET_X, hvSnap.y - TURRET_Y)).toBeGreaterThan(BLADE_MUZZLE_WALL_R);

    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const) {
      const badPosSnap = scene.fillDeliveryProjScratch(makeBlade(708), bad, TURRET_Y - 34, false);
      expect(badPosSnap.y).toBe(TURRET_Y - 34);
      const badVelSnap = scene.fillDeliveryProjScratch(makeBlade(709, { vy: bad }), TURRET_X, TURRET_Y - 34, false);
      expect(badVelSnap.y).toBe(TURRET_Y - 34);
      const badRadSnap = scene.fillDeliveryProjScratch(makeBlade(710, { radius: bad }), TURRET_X, TURRET_Y - 34, false);
      expect(Number.isFinite(badRadSnap.x) && Number.isFinite(badRadSnap.y)).toBe(true);
      const badTgtSnap = scene.fillDeliveryProjScratch(
        makeBlade(711, { targetX: bad, targetY: bad }),
        TURRET_X,
        TURRET_Y - 34,
        false,
      );
      expect(Number.isFinite(badTgtSnap.x) && Number.isFinite(badTgtSnap.y)).toBe(true);
      expect(TURRET_Y - badTgtSnap.y).toBeGreaterThan(BLADE_MUZZLE_WALL_R);
    }

    // G. Zero trig calls in downrange hot path for returning_blade
    const cosSpy = vi.spyOn(Math, 'cos');
    const sinSpy = vi.spyOn(Math, 'sin');
    for (const fwd of [220, 320, 480] as const) {
      scene.fillDeliveryProjScratch(makeBlade(720 + fwd, { y: TURRET_Y - fwd }), TURRET_X, TURRET_Y - fwd, false);
    }
    expect(cosSpy, 'downrange returning_blade hot path makes 0 Math.cos calls').toHaveBeenCalledTimes(0);
    expect(sinSpy, 'downrange returning_blade hot path makes 0 Math.sin calls').toHaveBeenCalledTimes(0);
    cosSpy.mockRestore();
    sinSpy.mockRestore();
  });
});
