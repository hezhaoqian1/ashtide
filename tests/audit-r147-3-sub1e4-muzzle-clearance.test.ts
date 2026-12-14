import { describe, expect, it, vi } from 'vitest';
import {
  drawDeliveryProjectile,
  getTurretMuzzleTipAxial,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
  type TurretDeliveryKind,
} from '../src/render/index.ts';
import { TURRET_MUZZLE_LENGTH, TURRET_X, TURRET_Y } from '../src/sim/constants.ts';
import { createSimState } from '../src/sim/engine.ts';
import type { Projectile, SimState } from '../src/sim/types.ts';

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

class StrictWebGLSpy implements GraphicsLike {
  readonly triangles: RecordedTri[] = [];
  fillStyle(): this { return this; }
  lineStyle(): this { return this; }
  fillRect(): this { return this; }
  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): this {
    this.triangles.push({ x0, y0, x1, y1, x2, y2 });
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

function createSceneHarness() {
  const sim = createSimState(1473);
  sim.phase = 'combat';
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;
  const scene = new AshtideScene() as unknown as {
    sim: SimState;
    fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
  };
  scene.sim = sim;
  return { scene, sim };
}

function makeBirthProj(delivery: TurretDeliveryKind, vx: number, vy: number): Projectile {
  const px = TURRET_X;
  const py = TURRET_Y - TURRET_MUZZLE_LENGTH;
  return {
    id: 14730,
    weaponId:
      delivery === 'pierce_slug'
        ? 'ridgebreaker'
        : delivery === 'escalating_lance'
          ? 'ashlance'
          : delivery === 'breach_scatter'
            ? 'mawbore'
            : delivery === 'delayed_mortar'
              ? 'cinderlob'
              : delivery === 'returning_blade'
                ? 'tidereel'
                : 'ashrain',
    x: px,
    y: py,
    prevX: px,
    prevY: py,
    vx,
    vy,
    damage: 25,
    baseDamage: 25,
    radius: delivery === 'delayed_mortar' ? 8 : delivery === 'returning_blade' ? 9 : 5,
    pierceLeft: 0,
    piercedCount: 0,
    bouncesLeft: 0,
    bouncedCount: 0,
    lifeTicks: 1,
    traveledDist: 0,
    maxRange: 500,
    hitIds: [],
    isCrit: false,
    inRedline: false,
    delivery,
    ...(delivery === 'delayed_mortar'
      ? { targetX: TURRET_X, targetY: TURRET_Y - 260, blastRadius: 56, fuseTicks: 60, fuseRemainingTicks: 59 }
      : {}),
    ...(delivery === 'returning_blade' ? { bladePhase: 'outbound' as const } : {}),
  };
}

describe('[R147-3 P1] fillDeliveryProjScratch sub-1e-4 upright (0,-1) deadzone parity prevents tail penetration into barrel/chassis', () => {
  it('1. projects & tail-clamps ALL 5 non-rapid deliveries + rapid_stream at sub-1e-4 velocity (vx=0, vy=-1e-5) when aiming upright (-PI/2)', () => {
    const { scene } = createSceneHarness();
    const deliveries: ReadonlyArray<{ delivery: TurretDeliveryKind; minTipAxial: number; expectsClamp: boolean }> = [
      { delivery: 'pierce_slug', minTipAxial: getTurretMuzzleTipAxial('pierce_slug', 0), expectsClamp: true },
      { delivery: 'escalating_lance', minTipAxial: getTurretMuzzleTipAxial('escalating_lance', 0), expectsClamp: true },
      { delivery: 'breach_scatter', minTipAxial: getTurretMuzzleTipAxial('breach_scatter', 0), expectsClamp: true },
      { delivery: 'delayed_mortar', minTipAxial: getTurretMuzzleTipAxial('delayed_mortar', 0), expectsClamp: false },
      { delivery: 'returning_blade', minTipAxial: getTurretMuzzleTipAxial('returning_blade', 0), expectsClamp: false },
      { delivery: 'rapid_stream', minTipAxial: getTurretMuzzleTipAxial('rapid_stream', 0), expectsClamp: true },
    ];

    for (const tc of deliveries) {
      const proj = makeBirthProj(tc.delivery, 0, -1e-5);
      const snap = { ...scene.fillDeliveryProjScratch(proj, proj.x, proj.y, false) };
      expect(
        TURRET_Y - snap.y,
        `${tc.delivery} sub-1e-4 (0,-1e-5): center axial (${(TURRET_Y - snap.y).toFixed(2)}px) MUST project past barrel tip (${tc.minTipAxial.toFixed(2)}px)`,
      ).toBeGreaterThan(tc.minTipAxial);
      if (tc.expectsClamp) {
        expect(snap.muzzleTailClampDist, `${tc.delivery} sub-1e-4 MUST emit muzzleTailClampDist`).toBeDefined();
      }
      // For tailed deliveries & returning_blade, EVERY rendered triangle vertex must stay strictly forward of the barrel tip (0 tail stab into barrel/chassis!)
      if (tc.delivery !== 'delayed_mortar') {
        const spy = new StrictWebGLSpy();
        drawDeliveryProjectile(spy, snap, false, 0, 0);
        expect(spy.triangles.length, `${tc.delivery}: renders projectile triangles`).toBeGreaterThan(0);
        const maxY = Math.max(...spy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
        const minAxial = TURRET_Y - maxY;
        expect(
          minAxial,
          `${tc.delivery} sub-1e-4: rear-most vertex axial (${minAxial.toFixed(2)}px) MUST clear barrel tip (${tc.minTipAxial.toFixed(2)}px) with 0 tail stab`,
        ).toBeGreaterThanOrEqual(tc.minTipAxial - 0.15);
      }
    }
  });

  it('2. also protects tailed deliveries at exact zero velocity (vx=0, vy=0) while preserving m5-11 unshifted parity for stationary mortar/blade and audit-r34 +X deadzone', () => {
    const { scene, sim } = createSceneHarness();
    for (const delivery of ['pierce_slug', 'escalating_lance', 'breach_scatter', 'rapid_stream'] as const) {
      const tipAxial = getTurretMuzzleTipAxial(delivery, 0);
      const proj = makeBirthProj(delivery, 0, 0);
      const snap = { ...scene.fillDeliveryProjScratch(proj, proj.x, proj.y, false) };
      expect(snap.muzzleTailClampDist, `${delivery} (0,0): emits muzzleTailClampDist`).toBeDefined();
      const spy = new StrictWebGLSpy();
      drawDeliveryProjectile(spy, snap, false, 0, 0);
      const minAxial = TURRET_Y - Math.max(...spy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
      expect(
        minAxial,
        `${delivery} (0,0): rear-most vertex (${minAxial.toFixed(2)}px) clears barrel tip (${tipAxial.toFixed(2)}px)`,
      ).toBeGreaterThanOrEqual(tipAxial - 0.15);
    }

    // Stationary mortar & blade preserve m5-11 unshifted (0,0) parity
    for (const delivery of ['delayed_mortar', 'returning_blade'] as const) {
      const proj = makeBirthProj(delivery, 0, 0);
      const snap = scene.fillDeliveryProjScratch(proj, proj.x, proj.y, false);
      expect(snap.x).toBe(proj.x);
      expect(snap.y).toBe(proj.y);
    }

    // Horizontal aim (+X) sub-1e-4 deadzone preserves audit-r34 (fwd === 0 along upright (0,-1) -> unshifted)
    sim.turret.aimAngle = 0;
    const horizProj = makeBirthProj('breach_scatter', 1e-5, 0);
    const horizSnap = scene.fillDeliveryProjScratch(horizProj, TURRET_X + 34, TURRET_Y, false);
    expect(horizSnap.x).toBe(TURRET_X + 34);
    expect(horizSnap.y).toBe(TURRET_Y);
    expect(horizSnap.muzzleTailClampDist).toBeUndefined();
  });
});
