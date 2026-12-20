import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ACCESSIBILITY,
  DamageNumberPool,
  drawDeliveryProjectile,
  getTurretMuzzleTipAxial,
  type AccessibilitySettings,
  type GraphicsLike,
} from '../src/render/index.ts';
import { DEFENSE_LINE_Y, FIXED_DT_MS, TURRET_X, TURRET_Y } from '../src/sim/constants.ts';
import { createSimState } from '../src/sim/engine.ts';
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

interface HarnessScene {
  sim: SimState;
  worldGfx: StrictWebGLSpy;
  fxGfx: StrictWebGLSpy;
  hudGfx: StrictWebGLSpy;
  overlayGfx: StrictWebGLSpy;
  damageNumberPool: DamageNumberPool;
  damageNumberRenderer: { render: () => void; notifyExternalBrightBurst: () => void; clear: () => void };
  overheatReticleLabel: ReturnType<typeof makeLabel>;
  sweepCalloutLabel: ReturnType<typeof makeLabel>;
  onboardingHintLabel: ReturnType<typeof makeLabel>;
  accessibility: AccessibilitySettings;
  muzzleFlash: { remainingMs: number; bright: boolean };
  impactRings: Array<{ active: boolean; x: number; y: number; elapsedMs: number; lifeMs: number; bright: boolean; color: number; alpha: number; clipToProjectileBounds?: boolean }>;
  particles: Array<{ active: boolean; x: number; y: number; bright: boolean; color: number; alpha: number }>;
  preStepProjectiles: Array<{ id: number; x: number; y: number; inRedline: boolean; preBladePhase?: string; preReturnWillComplete?: boolean }>;
  preStepProjectileCount: number;
  preStepReturningBladeCatchCount: number;
  pointerDownLeft: boolean;
  pointerWorldX: number;
  pointerWorldY: number;
  accumulatorMs: number;
  lastUpdateClockMs: number;
  detectReturningBladeCatches: () => void;
  renderWorld: (alpha: number) => void;
  renderHud: () => void;
  update: (time: number, delta: number) => void;
}

function createTidereelHarness(seed = 3801) {
  const sim = createSimState(seed, { turretSpec: turretDefToSimSpec(TURRET_BY_ID.tidereel!) });
  sim.phase = 'combat';
  sim.turret.x = TURRET_X;
  sim.turret.y = TURRET_Y;
  sim.turret.aimAngle = -Math.PI / 2;
  sim.turret.recoil = 0;
  sim.turret.fireCooldown = 1;
  sim.ashers = [];
  sim.projectiles = [];

  const worldGfx = new StrictWebGLSpy();
  const fxGfx = new StrictWebGLSpy();
  const scene = new AshtideScene() as unknown as HarnessScene;
  scene.sim = sim;
  scene.worldGfx = worldGfx;
  scene.fxGfx = fxGfx;
  scene.hudGfx = new StrictWebGLSpy();
  scene.overlayGfx = new StrictWebGLSpy();
  scene.damageNumberPool = new DamageNumberPool();
  scene.damageNumberRenderer = { render: () => {}, notifyExternalBrightBurst: () => {}, clear: () => {} };
  scene.overheatReticleLabel = makeLabel();
  scene.sweepCalloutLabel = makeLabel();
  scene.onboardingHintLabel = makeLabel();
  scene.renderHud = () => {};
  scene.muzzleFlash.remainingMs = 0;
  // Populate preallocated ring & particle pools cleanly (mirroring AshtideScene.create)
  if (scene.impactRings.length === 0) {
    for (let i = 0; i < 8; i += 1) {
      scene.impactRings.push({
        active: false,
        x: 0,
        y: 0,
        elapsedMs: 0,
        lifeMs: 1,
        bright: true,
        color: 0xffffff,
        alpha: 1,
      });
    }
  } else {
    for (const r of scene.impactRings) r.active = false;
  }
  if (scene.particles.length === 0) {
    for (let i = 0; i < 16; i += 1) {
      scene.particles.push({
        active: false,
        x: 0,
        y: 0,
        bright: true,
        color: 0xffffff,
        alpha: 1,
      });
    }
  } else {
    for (const p of scene.particles) p.active = false;
  }
  return { scene, sim, fxGfx, worldGfx };
}

function triggerSyntheticCatch(scene: HarnessScene, inRedline: boolean) {
  scene.sim.projectiles = [];
  scene.preStepProjectiles[0] = {
    id: 99381,
    x: TURRET_X,
    y: TURRET_Y - 24,
    inRedline,
    preBladePhase: 'return',
    preReturnWillComplete: true,
  };
  scene.preStepProjectileCount = 1;
  scene.preStepReturningBladeCatchCount = 1;
  scene.detectReturningBladeCatches();
}

function diffTriangles(base: readonly RecordedTri[], full: readonly RecordedTri[]): RecordedTri[] {
  const sig = (t: RecordedTri) =>
    `${t.color}|${t.alpha.toFixed(4)}|${t.x0.toFixed(2)},${t.y0.toFixed(2)},${t.x1.toFixed(2)},${t.y1.toFixed(2)},${t.x2.toFixed(2)},${t.y2.toFixed(2)}`;
  const counts = new Map<string, number>();
  for (const t of base) counts.set(sig(t), (counts.get(sig(t)) ?? 0) + 1);
  const out: RecordedTri[] = [];
  for (const t of full) {
    const k = sig(t);
    const c = counts.get(k) ?? 0;
    if (c > 0) counts.set(k, c - 1);
    else out.push(t);
  }
  return out;
}

describe('[Audit R38] M5-16A+B+C 5-Defect Closure (RED -> GREEN)', () => {
  it('1. [R38 #1 P1] Flash-OFF catch ring & sparks render backed with WCAG >= 3.0:1, preserve Normal vs Redline spark hue, and have ZERO 0%->1% opacity cliff', () => {
    for (const inRedline of [false, true] as const) {
      // Flash = 0%
      const h0 = createTidereelHarness(3810);
      h0.scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
      h0.fxGfx.clear();
      h0.worldGfx.clear();
      h0.scene.renderWorld(1);
      const base0 = [...h0.worldGfx.triangles, ...h0.fxGfx.triangles];
      triggerSyntheticCatch(h0.scene, inRedline);
      h0.fxGfx.clear();
      h0.worldGfx.clear();
      h0.scene.renderWorld(1);
      const diff0 = diffTriangles(base0, [...h0.worldGfx.triangles, ...h0.fxGfx.triangles]);

      const dark0 = diff0.filter((t) => t.color === 0x0d1015);
      const bright0 = diff0.filter((t) => t.color !== 0x0d1015);
      expect(
        dark0.length,
        `redline=${inRedline} flash=0%: catch ring + 3 sparks MUST emit Pass-1 0x0d1015 dark backings`,
      ).toBeGreaterThanOrEqual(20);
      expect(bright0.length).toBeGreaterThanOrEqual(20);

      // Every foreground catch-ring & spark triangle at flash=0% MUST have alpha >= 0.70 (NOT 0.15 / 0.0467!)
      const minFgAlpha0 = Math.min(...bright0.map((t) => t.alpha));
      expect(
        minFgAlpha0,
        `redline=${inRedline} flash=0%: min foreground alpha (${minFgAlpha0.toFixed(4)}) >= 0.70 (no 1.30:1/1.07:1 collapse)`,
      ).toBeGreaterThanOrEqual(0.7);

      // Flash = 1% — verify smooth continuity (no 19x 0%->1% cliff!)
      const h1 = createTidereelHarness(3810);
      h1.scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 0.01 };
      h1.fxGfx.clear();
      h1.worldGfx.clear();
      h1.scene.renderWorld(1);
      const base1 = [...h1.worldGfx.triangles, ...h1.fxGfx.triangles];
      triggerSyntheticCatch(h1.scene, inRedline);
      h1.fxGfx.clear();
      h1.worldGfx.clear();
      h1.scene.renderWorld(1);
      const diff1 = diffTriangles(base1, [...h1.worldGfx.triangles, ...h1.fxGfx.triangles]);
      const bright1 = diff1.filter((t) => t.color !== 0x0d1015);
      const minFgAlpha1 = Math.min(...bright1.map((t) => t.alpha));
      expect(
        Math.abs(minFgAlpha1 - minFgAlpha0),
        `redline=${inRedline}: 0%->1% Flash alpha jump (${Math.abs(minFgAlpha1 - minFgAlpha0).toFixed(4)}) <= 0.03 (no 19x cliff)`,
      ).toBeLessThanOrEqual(0.03);
    }

    // Normal vs Redline spark hues at flash=0% stay distinct (cyan 0x5ea3cc vs warm gold 0xd99226)
    const hNorm = createTidereelHarness(3811);
    hNorm.scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    triggerSyntheticCatch(hNorm.scene, false);
    hNorm.fxGfx.clear();
    hNorm.scene.renderWorld(1);
    const normColors = new Set(hNorm.fxGfx.triangles.map((t) => t.color));
    expect(normColors.has(0x5ea3cc), 'Normal catch sparks render crisp cyan 0x5ea3cc at flash=0%').toBe(true);

    const hRed = createTidereelHarness(3811);
    hRed.scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: false, flashIntensity: 0 };
    triggerSyntheticCatch(hRed.scene, true);
    hRed.fxGfx.clear();
    hRed.scene.renderWorld(1);
    const redColors = new Set(hRed.fxGfx.triangles.map((t) => t.color));
    expect(redColors.has(0xd99226), 'Redline catch sparks render warm gold 0xd99226 at flash=0%').toBe(true);
  });

  it('2. [R38 #2 P1] center-aim (-90 deg, catchY=819.8 < DEFENSE_LINE_Y=820) catch ring renders full unclipped lower semicircle (not guillotined at y=820)', () => {
    const { scene, fxGfx } = createTidereelHarness(3820);
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: true, flashEnabled: true, flashIntensity: 1 };
    scene.sim.turret.aimAngle = -Math.PI / 2;

    fxGfx.clear();
    scene.renderWorld(1);
    const baseTris = fxGfx.triangles.slice();

    triggerSyntheticCatch(scene, false);
    const ring = scene.impactRings.find((r) => r.active);
    expect(ring).toBeDefined();
    expect(ring!.y).toBeCloseTo(TURRET_Y - getTurretMuzzleTipAxial('returning_blade', 0), 2);
    expect(ring!.y).toBeLessThan(DEFENSE_LINE_Y);

    // Advance ring halfway (r ~ 21px -> bottom edge reaches ~841px, well past y=820!)
    ring!.elapsedMs = 75;
    fxGfx.clear();
    scene.renderWorld(1);
    const ringTris = diffTriangles(baseTris, fxGfx.triangles);
    expect(ringTris.length).toBeGreaterThan(0);
    const maxY = Math.max(...ringTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    const minY = Math.min(...ringTris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(
      maxY,
      `-90deg catch ring bottom edge (${maxY.toFixed(2)}) MUST extend below DEFENSE_LINE_Y (${DEFENSE_LINE_Y}) — not guillotined flat at 820`,
    ).toBeGreaterThan(DEFENSE_LINE_Y + 18);
    expect(ringTris.length).toBeGreaterThanOrEqual(28);
    expect(maxY).toBeLessThan(906);
    expect(minY).toBeLessThan(ring!.y - 18);
  });

  it('3. [R38 #3 P1] same-tick returning-blade catch + fire event does NOT starve muzzleFlash.bright', () => {
    const { scene, sim } = createTidereelHarness(3830);
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, flashEnabled: true, flashIntensity: 1 };
    // Reset all cross-pool bright cooldowns
    sim.turret.fireCooldown = 0;
    sim.turret.heat = 0;
    sim.turret.overheated = false;
    // Place a returning blade 1 tick away from completing its catch into tidereel
    const blade: Projectile = {
      id: 99383,
      weaponId: 'tidereel',
      x: TURRET_X,
      y: TURRET_Y - 22,
      prevX: TURRET_X,
      prevY: TURRET_Y - 38,
      vx: 0,
      vy: 880,
      damage: 40,
      baseDamage: 40,
      radius: 14.3,
      pierceLeft: 4,
      piercedCount: 0,
      bouncesLeft: 0,
      bouncedCount: 0,
      lifeTicks: 40,
      hitIds: [],
      isCrit: false,
      inRedline: false,
      delivery: 'returning_blade',
      bladePhase: 'return',
      returnProgress: 19 / 20,
      returnTotalTicks: 20,
      returnStartX: TURRET_X,
      returnStartY: 420,
      returnFlankSign: 1,
      blastRadius: 24,
    };
    sim.projectiles = [blade];

    // Hold fire so BOTH fire AND blade catch occur on the exact same tick inside update()!
    scene.pointerDownLeft = true;
    scene.pointerWorldX = TURRET_X;
    scene.pointerWorldY = 420;
    scene.accumulatorMs = 0;
    scene.lastUpdateClockMs = 1000;
    scene.update(1000 + FIXED_DT_MS, FIXED_DT_MS);

    expect(sim.turret.shotsFired, 'new tidereel shot fired on the same tick as blade catch').toBeGreaterThanOrEqual(1);
    expect(
      scene.muzzleFlash.bright,
      'same-tick blade catch MUST NOT starve muzzleFlash.bright (consumeSimEvents must run BEFORE detectReturningBladeCatches)',
    ).toBe(true);
    const activeCatchRing = scene.impactRings.find((r) => r.active && Math.abs(r.x - TURRET_X) < 1);
    expect(activeCatchRing, 'blade catch ring still emitted on the same tick').toBeDefined();
    expect(activeCatchRing!.bright, 'blade catch ring shares same-tick bright burst token with muzzleFlash').toBe(true);
  });

  it('4. [R38 #4 P2] returning_blade return-phase wakeCore draws strictly BEFORE outerRing & all 4 sawblade teeth (0 overdraw of blade teeth)', () => {
    const spy = new StrictWebGLSpy();
    drawDeliveryProjectile(
      spy,
      {
        x: 270,
        y: 440,
        vx: 0,
        vy: 880,
        radius: 14.3,
        delivery: 'returning_blade',
        weaponId: 'tidereel',
        bladePhase: 'return',
        isCrit: false,
        inRedline: false,
      },
      true,
      1,
      0,
      undefined,
      undefined,
      true,
      'foreground',
    );
    // Wake core is 0xfffbeb at flash=100%, trailing along -Y (minY < 440 - 30)
    const wakeCoreTris = spy.triangles.filter((t) => t.color === 0xfffbeb);
    expect(wakeCoreTris.length, 'emits 1 bright wakeCore triangle').toBe(1);
    const wakeCoreOrder = wakeCoreTris[0]!.order;

    // Outer cutting ring & 4 teeth share BLADE_HOT_FLASH (non-0xfffbeb, non-hub metallic) — find all blade teeth at r ~= toothOuterR (22.93)
    const bladeR = Math.max(9.5, 14.3 * 1.24);
    const toothOuterR = bladeR + 5.2;
    const toothTris = spy.triangles.filter((t) => {
      if (t.color === 0xfffbeb) return false;
      const maxR = Math.max(
        Math.hypot(t.x0 - 270, t.y0 - 440),
        Math.hypot(t.x1 - 270, t.y1 - 440),
        Math.hypot(t.x2 - 270, t.y2 - 440),
      );
      return Math.abs(maxR - toothOuterR) < 0.25;
    });
    expect(toothTris.length, 'finds all 4 sawblade tooth triangles').toBe(4);
    const firstToothOrder = Math.min(...toothTris.map((t) => t.order));
    expect(
      wakeCoreOrder,
      `wakeCore draw order (${wakeCoreOrder}) MUST precede ALL 4 sawblade teeth (minToothOrder=${firstToothOrder})`,
    ).toBeLessThan(firstToothOrder);
  });

  it('5. [Chrome 16807 P2] OS prefers-reduced-motion (isReducedMotionActive()=true with accessibility.reducedMotion=false) suppresses catch sparks cleanly', () => {
    const { scene } = createTidereelHarness(3850);
    scene.accessibility = { ...DEFAULT_ACCESSIBILITY, reducedMotion: false, flashEnabled: true, flashIntensity: 1 };
    // Simulate OS prefers-reduced-motion: reduce (prefersReducedMotion=true while in-game checkbox is false)
    (scene as unknown as { prefersReducedMotion: boolean }).prefersReducedMotion = true;
    triggerSyntheticCatch(scene, false);

    const activeRings = scene.impactRings.filter((r) => r.active);
    const activeSparks = scene.particles.filter((p) => p.active);
    expect(activeRings.length, 'still emits accessible catch ring under OS reduced-motion').toBe(1);
    expect(activeSparks.length, 'emits 0 catch sparks when OS prefers-reduced-motion is active').toBe(0);
  });
});
