import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  getTurretMuzzleTipAxial,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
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
    return this;
  }
  strokePath(): this {
    return this;
  }
  clear(): this {
    this.triangles.length = 0;
    return this;
  }
}

class StrictCanvas2DSpy {
  fillPathCalls = 0;
  fillStyle(): this {
    return this;
  }
  lineStyle(): this {
    return this;
  }
  fillRect(): this {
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
    this.fillPathCalls += 1;
    return this;
  }
  strokePath(): this {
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

import { AshtideScene, fillQuadFast } from '../src/game/AshtideScene.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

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

function createHarness(
  turretId: 'ashlance' | 'ridgebreaker' | 'mawbore' | 'ashrain' | 'cinderlob' | 'tidereel',
  preserveSimTurretY = false,
) {
  const def = TURRET_BY_ID[turretId]!;
  const turretSpec = turretDefToSimSpec(def);
  const sim = createSimState(3301, { turretSpec });
  sim.phase = 'combat';
  if (!preserveSimTurretY) {
    sim.turret.x = 270;
    sim.turret.y = 840;
  }
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;

  const scene = new AshtideScene() as unknown as {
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
  };
  const fxSpy = new StrictWebGLSpy();
  const worldSpy = new StrictWebGLSpy();
  const hudSpy = new StrictWebGLSpy();
  scene.sim = sim;
  scene.fxGfx = fxSpy;
  scene.worldGfx = worldSpy;
  scene.hudGfx = hudSpy;
  scene.overlayGfx = new StrictWebGLSpy();
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageNumberRenderer = { render: () => {} };
  scene.overheatReticleLabel = makeLabel();
  scene.sweepCalloutLabel = makeLabel();
  scene.onboardingHintLabel = makeLabel();

  // Measure EXACT rendered barrel tip from drawTurretBarrelProfile at recoil = 0 (worst-case zero-recoil tip)
  const barrelSpy = new StrictWebGLSpy();
  expect(turretSpec.delivery, `${turretId} turretSpec MUST define delivery`).toBeDefined();
  drawTurretBarrelProfile(
    barrelSpy,
    270,
    840,
    -Math.PI / 2,
    0,
    turretSpec.delivery!,
    0,
    false,
    false,
    0,
    false,
  );
  expect(barrelSpy.triangles.length, `${turretId} barrelSpy MUST emit non-zero barrel triangles`).toBeGreaterThan(0);
  const barrelMinY = Math.min(...barrelSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
  const barrelTipAxial = 840 - barrelMinY;
  return { scene, sim, fxSpy, worldSpy, barrelMinY, barrelTipAxial, turretSpec };
}

describe('[Audit R33] Deep Cross-Commit 5-Defect Closure (RED -> GREEN)', () => {
  it('1. [R33 #1 P1] escalating_lance & pierce_slug clear ACTUAL drawTurretBarrelProfile tip across renderAlpha=0..1 (recoil=0) & getTurretMuzzleTipAxial(pierce_slug) >= 49.5', () => {
    expect(getTurretMuzzleTipAxial('pierce_slug', 0)).toBeGreaterThanOrEqual(49.5);

    for (const [turretId, radius, speed] of [
      ['ashlance', 5, 1600],
      ['ridgebreaker', 6, 1350],
    ] as const) {
      const { scene, sim, fxSpy, worldSpy, barrelMinY, barrelTipAxial, turretSpec } = createHarness(turretId);
      // Verify actual barrel backing apex is strictly measured (>56.9 for ashlance, >=49.5 for ridgebreaker)
      expect(barrelTipAxial).toBeGreaterThan(turretId === 'ashlance' ? 56.5 : 49.4);

      const dt = 1 / 60;
      sim.turret.recoil = 0;
      sim.projectiles = [];
      scene.renderInterp.captureBeforeTick(sim);
      sim.turret.recoil = 1;
      sim.projectiles = [
        {
          id: 1,
          weaponId: turretSpec.id,
          delivery: turretSpec.delivery,
          x: 270,
          y: 840 - 34 - speed * dt,
          prevX: 270,
          prevY: 840 - 34,
          vx: 0,
          vy: -speed,
          damage: 60,
          baseDamage: 60,
          radius,
          pierceLeft: 4,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          lifeTicks: 60,
          traveledDist: 34 + speed * dt,
          maxRange: 900,
          hitIds: [],
          isCrit: true,
          inRedline: true,
        },
      ];

      for (const alpha of [0, 0.25, 0.5, 1] as const) {
        fxSpy.clear();
        worldSpy.clear();
        scene.renderWorld(alpha);
        expect(fxSpy.triangles.length, `${turretId} alpha=${alpha} emits proj tris`).toBeGreaterThanOrEqual(6);
        const maxProjY = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        // At alpha=0 (renderRecoil=0), projectile MUST clear the exact zero-recoil barrel tip (barrelMinY)!
        expect(
          maxProjY,
          `${turretId} alpha=${alpha}: maxProjY (${maxProjY.toFixed(3)}) <= actual barrelMinY (${barrelMinY.toFixed(3)})`,
        ).toBeLessThanOrEqual(barrelMinY + 0.01);
      }
    }
  });

  it('2. [R33 #2 P1] trifurcate-prism (±12.88°) spread shots for pierce_slug & escalating_lance clear ACTUAL barrel plane at renderAlpha=0 with C0 aim-sweep continuity & 0 downrange trig', () => {
    for (const [turretId, radius, speed] of [
      ['ridgebreaker', 6, 1350],
      ['ashlance', 5, 1600],
    ] as const) {
      const { scene, sim, fxSpy, worldSpy, barrelMinY, turretSpec } = createHarness(turretId);
      const dt = 1 / 60;
      sim.turret.recoil = 0;
      sim.projectiles = [];
      scene.renderInterp.captureBeforeTick(sim);
      sim.turret.recoil = 1;
      sim.projectiles = [-12.88, 0, 12.88].map((deg, idx) => {
        const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
        const vx = Math.cos(ang) * speed;
        const vy = Math.sin(ang) * speed;
        return {
          id: 10 + idx,
          weaponId: turretSpec.id,
          delivery: turretSpec.delivery,
          x: 270 + vx * dt,
          y: 840 - 34 + vy * dt,
          prevX: 270,
          prevY: 840 - 34,
          vx,
          vy,
          damage: 60,
          baseDamage: 60,
          radius,
          pierceLeft: 4,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          lifeTicks: 60,
          traveledDist: 34 + speed * dt,
          maxRange: 900,
          hitIds: [],
          isCrit: true,
          inRedline: true,
        };
      });

      fxSpy.clear();
      worldSpy.clear();
      scene.renderWorld(0);
      expect(fxSpy.triangles.length).toBeGreaterThanOrEqual(18);
      const maxProjY = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        maxProjY,
        `${turretId} trifurcate-prism ±12.88° alpha=0: maxProjY (${maxProjY.toFixed(3)}) <= barrelMinY (${barrelMinY.toFixed(3)})`,
      ).toBeLessThanOrEqual(barrelMinY + 0.01);

      // Downrange projectiles must skip Math.cos/Math.sin completely (0 trig calls)
      const cosSpy = vi.spyOn(Math, 'cos');
      const sinSpy = vi.spyOn(Math, 'sin');
      const farProj = { ...sim.projectiles[0]!, x: 270, y: 840 - 260, vx: 0, vy: -speed };
      const farSnap = scene.fillDeliveryProjScratch(farProj, 270, 840 - 260, true);
      expect(farSnap.muzzleTailClampDist).toBeUndefined();
      expect(cosSpy).toHaveBeenCalledTimes(0);
      expect(sinSpy).toHaveBeenCalledTimes(0);
      cosSpy.mockRestore();
      sinSpy.mockRestore();
    }
  });

  it('3. [R33 #3 P1] mawbore & ashrain actual-spec barrel cross-check at renderAlpha=0 (zero-recoil birth frame)', () => {
    for (const [turretId, radius, speed, spreads] of [
      ['mawbore', 4.5, 980, [-18, -9, 0, 9, 18]],
      ['ashrain', 4, 1100, [-8, 0, 8]],
    ] as const) {
      const { scene, sim, fxSpy, worldSpy, barrelMinY, turretSpec } = createHarness(turretId);
      const dt = 1 / 60;
      sim.turret.recoil = 0;
      sim.projectiles = [];
      scene.renderInterp.captureBeforeTick(sim);
      sim.turret.recoil = 1;
      sim.projectiles = spreads.map((deg, idx) => {
        const ang = -Math.PI / 2 + (deg * Math.PI) / 180;
        const vx = Math.cos(ang) * speed;
        const vy = Math.sin(ang) * speed;
        return {
          id: 50 + idx,
          weaponId: turretSpec.id,
          delivery: turretSpec.delivery,
          x: 270 + vx * dt,
          y: 840 - 34 + vy * dt,
          prevX: 270,
          prevY: 840 - 34,
          vx,
          vy,
          damage: 30,
          baseDamage: 30,
          radius,
          pierceLeft: 1,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          lifeTicks: 60,
          traveledDist: 34 + speed * dt,
          maxRange: 900,
          hitIds: [],
          isCrit: true,
          inRedline: true,
        };
      });

      fxSpy.clear();
      worldSpy.clear();
      scene.renderWorld(0);
      expect(fxSpy.triangles.length).toBeGreaterThanOrEqual(spreads.length * 6);
      const maxProjY = Math.max(...fxSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        maxProjY,
        `${turretId} alpha=0: maxProjY (${maxProjY.toFixed(3)}) <= actual barrelMinY (${barrelMinY.toFixed(3)})`,
      ).toBeLessThanOrEqual(barrelMinY + 0.01);
    }
  });

  it('4. [R33 #4 P2] pierce_slug clamped wakeHalfW stays C0-continuous across radius=6,15,20,25,40 (no +4.848px width snap at full-wake handoff)', () => {
    for (const radius of [6, 15, 20, 25, 40] as const) {
      const baseSpy = new StrictWebGLSpy();
      const baseProj: DeliveryProjectileSnapshot = {
        x: 270,
        y: 500,
        vx: 0,
        vy: -1350,
        radius,
        delivery: 'pierce_slug',
        inRedline: false,
        isCrit: false,
      };
      drawDeliveryProjectile(baseSpy, baseProj, true, 0.5, 250);
      const unclampedMaxLat = Math.max(...baseSpy.triangles.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]));

      let prevLat = NaN;
      // Fine 0.1px sweep around 45..62 where r=15..40 reach fullWakeLen=46
      for (let clamp10 = 400; clamp10 <= 620; clamp10 += 1) {
        const clampDist = clamp10 * 0.1;
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, { ...baseProj, muzzleTailClampDist: clampDist }, true, 0.5, 250);
        const maxLat = Math.max(...spy.triangles.flatMap((t) => [Math.abs(t.x0 - 270), Math.abs(t.x1 - 270), Math.abs(t.x2 - 270)]));
        expect(
          maxLat,
          `r=${radius} clamp=${clampDist.toFixed(1)}: maxLat (${maxLat.toFixed(2)}) <= unclamped (${unclampedMaxLat.toFixed(2)}) + 0.5`,
        ).toBeLessThanOrEqual(unclampedMaxLat + 0.5);
        if (Number.isFinite(prevLat)) {
          expect(
            Math.abs(maxLat - prevLat),
            `r=${radius} clamp=${clampDist.toFixed(1)}: 0.1px step width delta (${Math.abs(maxLat - prevLat).toFixed(3)}) <= 0.25px (no C0 snap)`,
          ).toBeLessThanOrEqual(0.25);
        }
        prevLat = maxLat;
      }
    }
  });

  it('5. [R33 #5 P2] fillQuadFast rejects out-of-range coordinates (>1e6) & huge clipBounds cleanly with 0 triangles / 0 Canvas2D paths', () => {
    const webgl = new StrictWebGLSpy();
    const c2d = new StrictCanvas2DSpy();
    const hugeClip = { minX: -1e50, maxX: 1e50, minY: -1e50, maxY: 1e50 };

    fillQuadFast(webgl as never, 1e40, 0, 1e40 + 10, 0, 1e40 + 10, 10, 1e40, 10, hugeClip);
    fillQuadFast(webgl as never, 1e40, 0, 1e40 + 10, 0, 1e40 + 10, 10, 1e40, 10);
    fillQuadFast(webgl as never, 10, 10, 20, 10, 20, 20, 10, 20, hugeClip);
    expect(webgl.triangles.length, 'WebGL fillQuadFast rejects >1e6 coords & >1e6 clipBounds').toBe(0);

    fillQuadFast(c2d as never, 1e40, 0, 1e40 + 10, 0, 1e40 + 10, 10, 1e40, 10, hugeClip);
    fillQuadFast(c2d as never, 1e40, 0, 1e40 + 10, 0, 1e40 + 10, 10, 1e40, 10);
    expect(c2d.fillPathCalls, 'Canvas2D fillQuadFast rejects >1e6 coords & >1e6 clipBounds').toBe(0);

    // Valid quad inside <=1e6 still emits cleanly
    fillQuadFast(webgl as never, 10, 10, 20, 10, 20, 20, 10, 20, { minX: 0, maxX: 100, minY: 0, maxY: 100 });
    expect(webgl.triangles.length).toBe(2);
  });

  it('6. [R33-R2 #1 P1] tidereel returning_blade clears ACTUAL drawTurretBarrelProfile(..., recoil=0) 40.2px fork prongs across r=7.5/14.3 & renderAlpha=0..1, and getTurretMuzzleTipAxial >= 40.2', () => {
    const { scene, sim, fxSpy, barrelTipAxial } = createHarness('tidereel');
    expect(barrelTipAxial, 'tidereel zero-recoil fork prongs reach 40.2px').toBeCloseTo(40.2, 2);
    expect(getTurretMuzzleTipAxial('returning_blade', 0)).toBeGreaterThanOrEqual(barrelTipAxial - 1e-3);

    const turX = sim.turret.x;
    const turY = sim.turret.y;
    sim.turret.aimAngle = -Math.PI / 2;
    for (const radius of [7.5, 14.3, 20] as const) {
      for (const renderAlpha of [0, 0.25, 0.5, 1] as const) {
        const dt = 1 / 60;
        const speed = 780;
        const blade: Projectile = {
          id: 6000 + Math.round(radius * 10) + Math.round(renderAlpha * 100),
          weaponId: 'tidereel',
          x: turX,
          y: turY - 34 - speed * dt,
          prevX: turX,
          prevY: turY - 34,
          vx: 0,
          vy: -speed,
          damage: 30,
          baseDamage: 30,
          radius,
          pierceLeft: 99,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          lifeTicks: 90,
          traveledDist: speed * dt,
          maxRange: 500,
          hitIds: [],
          isCrit: false,
          inRedline: false,
          delivery: 'returning_blade',
          bladePhase: 'outbound',
          targetX: turX,
          targetY: turY - 260,
        };
        sim.projectiles = [];
        scene.renderInterp.captureBeforeTick(sim);
        sim.projectiles = [blade];
        // Sweep worst-case spin phases via visualTimeMs
        for (const tMs of [0, 140, 280, 420]) {
          scene.visualTimeMs = tMs;
          fxSpy.clear();
          scene.renderWorld(renderAlpha);
          expect(fxSpy.triangles.length, `tidereel r=${radius} alpha=${renderAlpha} emits blade tris`).toBeGreaterThanOrEqual(8);
          const minAxial = Math.min(
            ...fxSpy.triangles.flatMap((t) => [turY - t.y0, turY - t.y1, turY - t.y2]),
          );
          expect(
            minAxial,
            `tidereel r=${radius} alpha=${renderAlpha} tMs=${tMs}: minAxial (${minAxial.toFixed(3)}) MUST clear real 40.2px fork prongs (${barrelTipAxial.toFixed(3)})`,
          ).toBeGreaterThanOrEqual(barrelTipAxial - 1e-2);
        }
      }
    }
  });

  it('7. [R33-R2 #2 P1] cinderlob & tidereel clear real zero-recoil barrels under authentic zero-card stepSim defensive aims (200,820)/(200,830)/(220,844)/(230,840), smooth lat=23..43 with 0 cliff & 0 downrange trig', () => {
    const aimPoints: ReadonlyArray<{ label: string; aimX: number; aimY: number }> = [
      { label: 'defense-line flank (200,820)', aimX: 200, aimY: 820 },
      { label: 'low flank (200,830)', aimX: 200, aimY: 830 },
      { label: 'extreme bottom flank (220,844)', aimX: 220, aimY: 844 },
      { label: 'near-center low flank (230,840)', aimX: 230, aimY: 840 },
    ];

    for (const turretId of ['cinderlob', 'tidereel'] as const) {
      const { barrelTipAxial } = createHarness(turretId, true);
      const expectedTip = turretId === 'cinderlob' ? 36.7 : 40.2;
      expect(barrelTipAxial, `${turretId} real zero-recoil barrel tip`).toBeCloseTo(expectedTip, 2);

      for (const pt of aimPoints) {
        const { scene, sim, fxSpy } = createHarness(turretId, true);
        // Zero cards, zero heat, real stepSim firing toward defensive aim point!
        sim.turret.heat = 0;
        sim.turret.fireCooldown = 0;
        sim.turret.overheated = false;
        sim.projectiles = [];
        scene.renderInterp.captureBeforeTick(sim);
        stepSim(sim, { holdFire: true, aimX: pt.aimX, aimY: pt.aimY });
        expect(sim.projectiles.length, `${turretId} @ ${pt.label} fires real tick-0 projectile`).toBeGreaterThanOrEqual(1);
        const p = sim.projectiles[0]!;
        const turX = sim.turret.x;
        const turY = sim.turret.y;
        const ax = Math.cos(sim.turret.aimAngle);
        const ay = Math.sin(sim.turret.aimAngle);

        for (const renderAlpha of [0, 0.5, 1] as const) {
          fxSpy.clear();
          // Isolate ONLY projectile airborne shell / sawblade triangles (for delayed_mortar, exclude ground reticle around targetX/Y by testing via fillDeliveryProjScratch + drawDeliveryProjectile with reticle disabled via invalid reticleClipBounds)
          const pos = scene.renderInterp.getProjectilePos(p, renderAlpha, { x: 0, y: 0 });
          const snap = scene.fillDeliveryProjScratch(p, pos.x, pos.y, false);
          // Target ground reticle MUST remain 100% untouched
          expect(snap.targetX).toBe(p.targetX);
          expect(snap.targetY).toBe(p.targetY);
          const projSpy = new StrictWebGLSpy();
          // For delayed_mortar pass invalid reticleClipBounds so projSpy captures ONLY airborne shell + fin backing + drop-shadow
          const invalidReticleClip = turretId === 'cinderlob' ? { minX: 1, maxX: 0, minY: 1, maxY: 0 } : undefined;
          for (const tMs of turretId === 'tidereel' ? [0, 140, 280, 420] : [0]) {
            projSpy.triangles.length = 0;
            drawDeliveryProjectile(projSpy, snap, false, 0, tMs, undefined, invalidReticleClip, false, 'both');
            expect(projSpy.triangles.length, `${turretId} @ ${pt.label} alpha=${renderAlpha} emits airborne tris`).toBeGreaterThanOrEqual(6);
            // Exclude translucent ground drop-shadow (alpha < 0.6) when measuring solid shell/fin casing clearance; check ALL solid backing+fg vertices!
            const solidTris = projSpy.triangles.filter((t) => t.alpha >= 0.6);
            expect(solidTris.length).toBeGreaterThanOrEqual(6);
            const minBarrelAxial = Math.min(
              ...solidTris.flatMap((t) => [
                (t.x0 - turX) * ax + (t.y0 - turY) * ay,
                (t.x1 - turX) * ax + (t.y1 - turY) * ay,
                (t.x2 - turX) * ax + (t.y2 - turY) * ay,
              ]),
            );
            expect(
              minBarrelAxial,
              `${turretId} @ ${pt.label} alpha=${renderAlpha} tMs=${tMs}: minBarrelAxial (${minBarrelAxial.toFixed(3)}) MUST clear real barrel tip (${barrelTipAxial.toFixed(3)})`,
            ).toBeGreaterThanOrEqual(barrelTipAxial - 1e-2);
          }
        }
      }

      // Smooth lat sweep over [23, 43] (0 teleport cliff across lat=24 or lat=34.5..42)
      const { scene, sim } = createHarness(turretId, true);
      const turX = sim.turret.x;
      const turY = sim.turret.y;
      sim.turret.aimAngle = -Math.PI / 2;
      let prevShift = NaN;
      for (let lat10 = 230; lat10 <= 430; lat10 += 1) {
        const lat = lat10 * 0.1;
        const p: Projectile = {
          id: 7500 + lat10,
          weaponId: turretId,
          x: turX + lat,
          y: turY - 24,
          prevX: turX + lat,
          prevY: turY - 24,
          vx: 0,
          vy: -600,
          damage: 30,
          baseDamage: 30,
          radius: turretId === 'cinderlob' ? 7 : 14.3,
          pierceLeft: 99,
          piercedCount: 0,
          bouncesLeft: 0,
          bouncedCount: 0,
          lifeTicks: 90,
          traveledDist: 24,
          maxRange: 500,
          hitIds: [],
          isCrit: false,
          inRedline: false,
          delivery: turretId === 'cinderlob' ? 'delayed_mortar' : 'returning_blade',
          bladePhase: turretId === 'tidereel' ? 'outbound' : undefined,
          targetX: turX + lat,
          targetY: turY - 240,
        };
        const snap = scene.fillDeliveryProjScratch(p, p.x, p.y, false);
        const shift = (turY - snap.y) - 24;
        if (Number.isFinite(prevShift)) {
          expect(
            Math.abs(shift - prevShift),
            `${turretId} lat=${lat.toFixed(1)}: 0.1px lat step shift delta (${Math.abs(shift - prevShift).toFixed(3)}) <= 1.2px (0 cliff)`,
          ).toBeLessThanOrEqual(1.2);
        }
        prevShift = shift;
      }
      expect(prevShift, `${turretId} lat=43 cleanly exits to shift===0`).toBeCloseTo(0, 6);

      // Downrange 0-trig proof
      const cosSpy = vi.spyOn(Math, 'cos');
      const sinSpy = vi.spyOn(Math, 'sin');
      const farProj: Projectile = {
        id: 7999,
        weaponId: turretId,
        x: turX,
        y: turY - 350,
        prevX: turX,
        prevY: turY - 340,
        vx: 0,
        vy: -600,
        damage: 30,
        baseDamage: 30,
        radius: turretId === 'cinderlob' ? 7 : 14.3,
        pierceLeft: 99,
        piercedCount: 0,
        bouncesLeft: 0,
        bouncedCount: 0,
        lifeTicks: 90,
        traveledDist: 350,
        maxRange: 500,
        hitIds: [],
        isCrit: false,
        inRedline: false,
        delivery: turretId === 'cinderlob' ? 'delayed_mortar' : 'returning_blade',
        bladePhase: turretId === 'tidereel' ? 'outbound' : undefined,
        targetX: turX,
        targetY: turY - 450,
      };
      scene.fillDeliveryProjScratch(farProj, farProj.x, farProj.y, false);
      expect(cosSpy.mock.calls.length, `${turretId} downrange triggers 0 Math.cos`).toBe(0);
      expect(sinSpy.mock.calls.length, `${turretId} downrange triggers 0 Math.sin`).toBe(0);
      cosSpy.mockRestore();
      sinSpy.mockRestore();
    }
  });
});
