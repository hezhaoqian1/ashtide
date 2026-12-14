import { describe, expect, it, vi } from 'vitest';
import {
  DamageNumberPool,
  drawDeliveryProjectile,
  drawTurretBarrelProfile,
  type DeliveryProjectileSnapshot,
  type GraphicsLike,
} from '../src/render/index.ts';
import { createSimState } from '../src/sim/engine.ts';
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
  fillStyleCalls = 0;
  private fillColor = 0xffffff;
  private fillAlpha = 1;

  fillStyle(color: number, alpha = 1): this {
    this.fillStyleCalls += 1;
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
    this.fillStyleCalls = 0;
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

import {
  AshtideScene,
  fillMiteredChevronFast,
  fillMiteredHorizontalChevronFast,
} from '../src/game/AshtideScene.ts';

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

function createMortarSceneHarness() {
  const def = TURRET_BY_ID.cinderlob!;
  const turretSpec = turretDefToSimSpec(def);
  const sim = createSimState(3401, { turretSpec });
  sim.phase = 'combat';
  sim.turret.x = 270;
  sim.turret.y = 856;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;

  const fxSpy = new StrictWebGLSpy();
  const worldSpy = new StrictWebGLSpy();
  const hudSpy = new StrictWebGLSpy();
  const scene = new AshtideScene() as unknown as {
    sim: SimState;
    fxGfx: StrictWebGLSpy;
    worldGfx: StrictWebGLSpy;
    hudGfx: StrictWebGLSpy;
    overlayGfx: StrictWebGLSpy;
    damageNumberPool: DamageNumberPool;
    damageNumberRenderer: { render: () => void };
    overheatReticleLabel: ReturnType<typeof makeLabel>;
    sweepCalloutLabel: ReturnType<typeof makeLabel>;
    onboardingHintLabel: ReturnType<typeof makeLabel>;
    fillDeliveryProjScratch: (p: Projectile, px: number, py: number, isRedline: boolean) => DeliveryProjectileSnapshot;
    renderWorld: (alpha: number) => void;
  };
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

  const barrelSpy = new StrictWebGLSpy();
  drawTurretBarrelProfile(barrelSpy, 270, 856, -Math.PI / 2, 0, 'delayed_mortar', 0, false, false, 0, false);
  expect(barrelSpy.triangles.length).toBeGreaterThan(0);
  const barrelTipAxial = 856 - Math.min(...barrelSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]));
  expect(barrelTipAxial).toBeCloseTo(36.7, 2);
  return { scene, sim, fxSpy, worldSpy, barrelTipAxial };
}

describe('[Audit R34] Multi-Commit Quality Audit 3-Defect Closure (RED -> GREEN)', () => {
  it('1. [R34 #1 P1] fillMiteredChevronFast & fillMiteredHorizontalChevronFast reject >1e6 coords/dims, >1e6 computed miter vertices & non-finite color with 0 fillStyle & 0 fillTriangle', () => {
    const spy = new StrictWebGLSpy();
    const g = spy as unknown as Phaser.GameObjects.Graphics;

    // Trigger A: finite 1e50 center coords (previously emitted 4 Float32 Infinity triangles)
    fillMiteredChevronFast(g, 1e50, 10, 0, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(g, 1e50, 10, 0, 10, 4, 0xffffff, 1);

    // Trigger B: finite 1e50 apex coords (previously miterOffsetY = 2e49, apexOuterY = 1.2e50 -> Float32 Infinity)
    fillMiteredChevronFast(g, 0, 1e50, 0, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(g, 0, 1e50, 0, 10, 4, 0xffffff, 1);

    // Trigger B2: near-1e6 apex + steep miter pushing computed apexOuterY / apexOuterX > 1e6
    fillMiteredChevronFast(g, 0, 9.9e5, 0, 10, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(g, 0, 9.9e5, 0, 10, 4, 0xffffff, 1);

    // Trigger B3: huge halfW / halfH / thickness > 1e4
    fillMiteredChevronFast(g, 100, 100, 120, 2e4, 4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(g, 100, 100, 120, 2e4, 4, 0xffffff, 1);
    fillMiteredChevronFast(g, 100, 100, 120, 100, 2e4, 0xffffff, 1);
    fillMiteredHorizontalChevronFast(g, 100, 100, 120, 100, 2e4, 0xffffff, 1);

    // Trigger C: non-finite color when !skipFillStyle
    fillMiteredChevronFast(g, 270, 300, 312, 8, 2.4, Number.NaN, 0.9);
    fillMiteredHorizontalChevronFast(g, 300, 260, 272, 8, 2.4, Number.POSITIVE_INFINITY, 0.9);

    expect(spy.fillStyleCalls, 'out-of-range / NaN-color chevrons emit 0 fillStyle calls').toBe(0);
    expect(spy.triangles.length, 'out-of-range / NaN-color chevrons emit 0 triangles').toBe(0);

    // Valid chevron with skipFillStyle=true and NaN color still emits cleanly (color unused when skipFillStyle=true)
    fillMiteredChevronFast(g, 270, 300, 312, 8, 2.4, Number.NaN, 0.9, true);
    expect(spy.fillStyleCalls).toBe(0);
    expect(spy.triangles.length).toBe(4);
  });

  it('2. [R34 #2 P1] delayed_mortar with omitted, NaN, or zero fuse/mortarProgress fields matches resolveMortarProgress(0.5 -> 1.48x) and clears real 36.7px mortar crown', () => {
    const { scene, barrelTipAxial } = createMortarSceneHarness();
    const cases: ReadonlyArray<{ label: string; extra: Partial<Projectile> }> = [
      { label: 'all optional fuse fields omitted', extra: {} },
      { label: 'mortarProgress=NaN, fuseTicks=NaN', extra: { mortarProgress: Number.NaN, fuseTicks: Number.NaN, fuseRemainingTicks: Number.NaN } },
      { label: 'fuseTicks=0, fuseRemainingTicks=0', extra: { fuseTicks: 0, fuseRemainingTicks: 0 } },
    ];
    const invalidReticleClip = { minX: 1, maxX: 0, minY: 1, maxY: 0 };

    for (const tc of cases) {
      const p: Projectile = {
        id: 3420,
        weaponId: 'cinderlob',
        x: 270,
        y: 822, // fwd = 34 from turret.y = 856
        prevX: 270,
        prevY: 822,
        vx: 0,
        vy: -300,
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
        ...tc.extra,
      };
      const snap = scene.fillDeliveryProjScratch(p, 270, 822, false);
      const projSpy = new StrictWebGLSpy();
      drawDeliveryProjectile(projSpy, snap, false, 0, 0, undefined, invalidReticleClip, false, 'both');
      const solidTris = projSpy.triangles.filter((t) => t.alpha >= 0.6);
      expect(solidTris.length).toBeGreaterThanOrEqual(6);
      const minAxial = Math.min(...solidTris.flatMap((t) => [856 - t.y0, 856 - t.y1, 856 - t.y2]));
      expect(
        minAxial,
        `delayed_mortar (${tc.label}): minAxial (${minAxial.toFixed(3)}) MUST clear real 36.7px mortar crown (${barrelTipAxial.toFixed(3)})`,
      ).toBeGreaterThanOrEqual(barrelTipAxial - 1e-2);
    }
  });

  it('3. [R34 #3 + R23-AUD-2 + R35] sub-1e-4 velocity honors upright (0,-1) deadzone without +X projection divergence, while TRUE overflowing Math.hypot aligns fillDeliveryProjScratch, drawDeliveryProjectile, and live rapid_stream fast-path', () => {
    const { scene, sim, fxSpy, worldSpy } = createMortarSceneHarness();
    sim.turret.aimAngle = 0; // pointing +X
    const baseProj: Projectile = {
      id: 3430,
      weaponId: 'mawbore',
      x: 304, // fwd = 34 along +X from turret.x = 270
      y: 856,
      prevX: 304,
      prevY: 856,
      vx: 1e-5,
      vy: 0,
      damage: 25,
      baseDamage: 25,
      radius: 5,
      pierceLeft: 0,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 1,
      hitIds: [],
      isCrit: false,
      inRedline: false,
      delivery: 'breach_scatter',
    };
    // A. Sub-1e-4 deadzone: fillDeliveryProjScratch does NOT project +X (0 deg divergence from R23-AUD-2 (0,-1) fallback)
    const tinySnap = scene.fillDeliveryProjScratch(baseProj, 304, 856, false);
    expect(tinySnap.x, 'sub-1e-4 velocity stays unshifted (honors R23-AUD-2 deadzone)').toBe(304);
    expect(tinySnap.y).toBe(856);
    expect(tinySnap.muzzleTailClampDist).toBeUndefined();
    const tinySpy = new StrictWebGLSpy();
    const zeroSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(tinySpy, tinySnap, false, 0, 0);
    drawDeliveryProjectile(zeroSpy, { ...tinySnap, vx: 0, vy: 0 }, false, 0, 0);
    expect(tinySpy.triangles).toEqual(zeroSpy.triangles);

    // B. TRUE overflowing Math.hypot velocity (1.79e308, 2e307 -> Math.hypot === Infinity, angle ~6.4 deg near +X):
    // exercises else if (!Number.isFinite(speed)) in BOTH AshtideScene.fillDeliveryProjScratch AND turretVisuals.drawDeliveryProjectile!
    const hugeProj: Projectile = { ...baseProj, id: 3431, vx: 1.79e308, vy: 2e307 };
    expect(Number.isFinite(Math.hypot(hugeProj.vx, hugeProj.vy)), 'hugeProj MUST genuinely overflow Math.hypot to Infinity').toBe(false);
    const hugeSnap = scene.fillDeliveryProjScratch(hugeProj, 304, 856, false);
    expect(hugeSnap.x).toBeGreaterThan(308);
    expect(Number.isFinite(hugeSnap.x) && Number.isFinite(hugeSnap.y)).toBe(true);
    const hugeSpy = new StrictWebGLSpy();
    drawDeliveryProjectile(hugeSpy, hugeSnap, false, 0, 0);
    expect(hugeSpy.triangles.length).toBeGreaterThanOrEqual(6);
    const xs = hugeSpy.triangles.flatMap((t) => [t.x0, t.x1, t.x2]);
    const ys = hugeSpy.triangles.flatMap((t) => [t.y0, t.y1, t.y2]);
    for (const v of [...xs, ...ys]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanY = Math.max(...ys) - Math.min(...ys);
    expect(spanX, `overflow near-+X scatter pellet orients along +X (spanX=${spanX.toFixed(2)} > spanY=${spanY.toFixed(2)})`).toBeGreaterThan(spanY);
    expect(Math.min(...xs), 'overflow near-+X scatter pellet clears r=38.5 muzzle wall along +X').toBeGreaterThanOrEqual(270 + 38.5 - 0.15);

    // C. Live renderWorld rapid_stream fast-path (AshtideScene.ts !Number.isFinite(speed) & sub-1e-4 deadzone branches)
    sim.turret.aimAngle = -Math.PI / 2;
    sim.projectiles = [];
    fxSpy.clear();
    worldSpy.clear();
    scene.renderWorld(1);
    const baseCount = fxSpy.triangles.length;

    // C1: Sub-1e-4 (1e-5, 0) in rapid_stream fast-path emits upright (0, -1) vertical tracer (spanY > spanX, 0 NaN)
    const rapidTiny: Projectile = {
      ...baseProj,
      id: 3432,
      weaponId: 'ashrain',
      delivery: 'rapid_stream',
      x: 270,
      y: 400,
      prevX: 270,
      prevY: 400,
      vx: 1e-5,
      vy: 0,
    };
    sim.projectiles = [rapidTiny];
    fxSpy.clear();
    worldSpy.clear();
    scene.renderWorld(1);
    const tinyRapidTris = fxSpy.triangles.slice(0, fxSpy.triangles.length - baseCount);
    expect(tinyRapidTris.length, 'rapid_stream sub-1e-4 emits backing+sheath+core tris').toBeGreaterThanOrEqual(6);
    const rtXs = tinyRapidTris.flatMap((t) => [t.x0, t.x1, t.x2]);
    const rtYs = tinyRapidTris.flatMap((t) => [t.y0, t.y1, t.y2]);
    expect(Math.max(...rtYs) - Math.min(...rtYs), 'rapid_stream sub-1e-4 deadzone orients upright (0,-1)').toBeGreaterThan(
      Math.max(...rtXs) - Math.min(...rtXs) + 10,
    );

    // C2: Overflowing Math.hypot (1.5e308, 1.5e308) in rapid_stream fast-path emits finite diagonal tracer (spanX > 10 && spanY > 10, 0 NaN)
    const rapidHuge: Projectile = { ...rapidTiny, id: 3433, vx: 1.5e308, vy: 1.5e308 };
    expect(Number.isFinite(Math.hypot(rapidHuge.vx, rapidHuge.vy)), 'rapidHuge MUST genuinely overflow Math.hypot to Infinity').toBe(false);
    sim.projectiles = [rapidHuge];
    fxSpy.clear();
    worldSpy.clear();
    scene.renderWorld(1);
    const hugeRapidTris = fxSpy.triangles.slice(0, fxSpy.triangles.length - baseCount);
    expect(hugeRapidTris.length, 'rapid_stream overflow emits backing+sheath+core tris').toBeGreaterThanOrEqual(6);
    const rhXs = hugeRapidTris.flatMap((t) => [t.x0, t.x1, t.x2]);
    const rhYs = hugeRapidTris.flatMap((t) => [t.y0, t.y1, t.y2]);
    for (const v of [...rhXs, ...rhYs]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(Math.max(...rhXs) - Math.min(...rhXs), 'rapid_stream overflow diagonal has finite spanX > 10').toBeGreaterThan(10);
    expect(Math.max(...rhYs) - Math.min(...rhYs), 'rapid_stream overflow diagonal has finite spanY > 10').toBeGreaterThan(10);
  });
});
