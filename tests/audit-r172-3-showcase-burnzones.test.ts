import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef, TurretDelivery, TurretId } from '../src/data/types.ts';
import {
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
} from '../src/game/turretShowcase.ts';

interface ShowcaseBurnZoneInternal {
  x: number;
  y: number;
  radius: number;
  burnDps: number;
  remainingMs: number;
  maxTicks: number;
  spawnOrder: number;
}

interface ShowcaseProjectileInternal {
  delivery: TurretDelivery;
  weaponId: TurretId;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  radius: number;
  baseDamage: number;
  armorShred: number;
  knockbackPx: number;
  ageMs: number;
  maxAgeMs: number;
  spawnOrder: number;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  blastRadius: number;
  fuseDurationMs: number;
  fuseProgress: number;
  burnDps: number;
}

interface ShowcaseDummyInternal {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  shield: number;
  alive: boolean;
}

interface ShowcaseInternals {
  fireCooldownMs: number;
  burnTickAccumMs: number;
  dummies: ShowcaseDummyInternal[];
  projectiles: ShowcaseProjectileInternal[];
  projectileFreePool: ShowcaseProjectileInternal[];
  burnZones: ShowcaseBurnZoneInternal[];
  burnZoneFreePool: ShowcaseBurnZoneInternal[];
  fireShot(def: TurretDef, cues: ShowcaseAudioCue[]): void;
  detonateMortar(p: ShowcaseProjectileInternal, cues: ShowcaseAudioCue[]): void;
  stepBurnZones(dtMs: number, cues: ShowcaseAudioCue[]): void;
}

const MAX_BURN_ZONES = 4;
const MAX_PROJECTILES = 48;
const MORTAR_BURN_DURATION_MS = 2400;
const MAX_BURN_ZONE_REMAINING_MS = 1e6;

function openCinderlobWithBurnZone(): {
  readonly ctrl: TurretShowcaseController;
  readonly internals: ShowcaseInternals;
  readonly cues: ShowcaseAudioCue[];
} {
  const ctrl = new TurretShowcaseController();
  ctrl.open('cinderlob', 'preview');
  const internals = ctrl as unknown as ShowcaseInternals;
  const cues: ShowcaseAudioCue[] = [];
  for (let i = 0; i < 60 && internals.burnZones.length === 0; i += 1) {
    ctrl.stepInto(16, cues);
  }
  expect(internals.burnZones.length).toBeGreaterThan(0);
  internals.fireCooldownMs = 10_000;
  internals.projectiles.length = 0;
  cues.length = 0;
  return { ctrl, internals, cues };
}

function makeHealthyBurnZone(
  internals: ShowcaseInternals,
  x: number,
  y: number,
  remainingMs: number,
  spawnOrder: number,
): ShowcaseBurnZoneInternal {
  const slot = internals.burnZoneFreePool.pop();
  expect(slot).toBeDefined();
  const z = slot!;
  z.x = x;
  z.y = y;
  z.radius = 60;
  z.burnDps = 14;
  z.remainingMs = remainingMs;
  z.maxTicks = 144;
  z.spawnOrder = spawnOrder;
  return z;
}

function makeMortarProjectile(
  targetX: number,
  targetY: number,
  blastRadius = 60,
  burnDps = 14,
): ShowcaseProjectileInternal {
  return {
    delivery: 'delayed_mortar',
    weaponId: 'cinderlob',
    x: targetX,
    y: targetY,
    prevX: targetX,
    prevY: targetY,
    vx: 0,
    vy: 0,
    radius: 7,
    baseDamage: 0,
    armorShred: 0,
    knockbackPx: 0,
    ageMs: 490,
    maxAgeMs: 1800,
    spawnOrder: 1,
    originX: SHOWCASE_TURRET_X,
    originY: 478,
    targetX,
    targetY,
    blastRadius,
    fuseDurationMs: 500,
    fuseProgress: 0.98,
    burnDps,
  };
}

const POISON_BURN_ZONE_CASES: ReadonlyArray<{
  readonly label: string;
  readonly apply: (z: ShowcaseBurnZoneInternal) => void;
}> = [
  { label: 'remainingMs=NaN', apply: (z) => { z.remainingMs = Number.NaN; } },
  { label: 'remainingMs=+Infinity', apply: (z) => { z.remainingMs = Number.POSITIVE_INFINITY; } },
  { label: 'remainingMs=-Infinity', apply: (z) => { z.remainingMs = Number.NEGATIVE_INFINITY; } },
  { label: 'remainingMs=0', apply: (z) => { z.remainingMs = 0; } },
  { label: 'remainingMs=-0', apply: (z) => { z.remainingMs = -0; } },
  { label: 'remainingMs=-50', apply: (z) => { z.remainingMs = -50; } },
  { label: 'remainingMs=1e6+1', apply: (z) => { z.remainingMs = MAX_BURN_ZONE_REMAINING_MS + 1; } },
  { label: 'remainingMs=1e308', apply: (z) => { z.remainingMs = 1e308; } },
  { label: 'x=NaN', apply: (z) => { z.x = Number.NaN; } },
  { label: 'x=+Infinity', apply: (z) => { z.x = Number.POSITIVE_INFINITY; } },
  { label: 'y=NaN', apply: (z) => { z.y = Number.NaN; } },
  { label: 'y=-Infinity', apply: (z) => { z.y = Number.NEGATIVE_INFINITY; } },
  { label: 'radius=NaN', apply: (z) => { z.radius = Number.NaN; } },
  { label: 'radius=+Infinity', apply: (z) => { z.radius = Number.POSITIVE_INFINITY; } },
  { label: 'radius=0', apply: (z) => { z.radius = 0; } },
  { label: 'radius=-12', apply: (z) => { z.radius = -12; } },
  { label: 'maxTicks=NaN', apply: (z) => { z.maxTicks = Number.NaN; } },
  { label: 'maxTicks=+Infinity', apply: (z) => { z.maxTicks = Number.POSITIVE_INFINITY; } },
  { label: 'maxTicks=0', apply: (z) => { z.maxTicks = 0; } },
  { label: 'maxTicks=-5', apply: (z) => { z.maxTicks = -5; } },
  { label: 'maxTicks=1e6+1', apply: (z) => { z.maxTicks = MAX_BURN_ZONE_REMAINING_MS + 1; } },
  { label: 'burnDps=NaN', apply: (z) => { z.burnDps = Number.NaN; } },
  { label: 'burnDps=+Infinity', apply: (z) => { z.burnDps = Number.POSITIVE_INFINITY; } },
  { label: 'burnDps=-4', apply: (z) => { z.burnDps = -4; } },
];

describe('R172-3 [P2]: TurretShowcaseController burnZones zero-dt pruning, full-pool eviction, and clean snapshot parity', () => {
  it('prunes all poisoned burnZones immediately on stepInto(0), stepInto(NaN), and negative/non-finite dt while preserving healthy slots and emitting 0 burn hits', () => {
    const nonPositiveDts = [
      0,
      Number.NaN,
      -16,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      1e308,
    ] as const;

    for (const tc of POISON_BURN_ZONE_CASES) {
      for (const dtMs of nonPositiveDts) {
        const { ctrl, internals, cues } = openCinderlobWithBurnZone();
        const scratch = createTurretShowcaseRenderScratch();
        const poisoned = internals.burnZones[0]!;
        const healthy = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 35, 340, 1200, 77);
        internals.burnZones.push(healthy);
        tc.apply(poisoned);

        // Legal multi-tick accumulator must NOT fire burn hits on dt <= 0 / NaN
        internals.burnTickAccumMs = 500;
        const hpBefore = internals.dummies.map((d) => d.hp);
        const poolBefore = internals.burnZoneFreePool.length;

        ctrl.stepInto(dtMs, cues);

        expect(
          internals.burnZones,
          `burnZone ${tc.label} @ dt=${String(dtMs)}: poisoned slot must be pruned and healthy preserved`,
        ).toHaveLength(1);
        expect(internals.burnZones[0]).toBe(healthy);
        expect(healthy.remainingMs).toBe(1200);
        expect(internals.burnZoneFreePool.length).toBe(poolBefore + 1);
        expect(internals.burnTickAccumMs).toBe(500);
        expect(cues).toHaveLength(0);
        expect(internals.dummies.map((d) => d.hp)).toEqual(hpBefore);

        const scratchSnap = ctrl.fillRenderState(scratch);
        const clonedSnap = ctrl.getRenderState();
        expect(scratchSnap.burnZones).toHaveLength(1);
        expect(clonedSnap.burnZones).toHaveLength(1);
        expect(scratchSnap.burnZones[0]!.x).toBe(SHOWCASE_TURRET_X + 35);
        expect(clonedSnap.burnZones).toEqual(scratchSnap.burnZones);
      }
    }

    // Sole poisoned zone resets burnTickAccumMs to 0 and leaves empty snapshots on stepInto(0) / stepInto(NaN)
    for (const dtMs of [0, Number.NaN] as const) {
      const { ctrl, internals, cues } = openCinderlobWithBurnZone();
      const scratch = createTurretShowcaseRenderScratch();
      const poolBefore = internals.burnZoneFreePool.length;
      internals.burnZones[0]!.remainingMs = Number.NaN;
      internals.burnTickAccumMs = 200;

      ctrl.stepInto(dtMs, cues);

      expect(internals.burnZones).toHaveLength(0);
      expect(internals.burnZoneFreePool.length).toBe(poolBefore + 1);
      expect(internals.burnTickAccumMs).toBe(0);
      expect(ctrl.fillRenderState(scratch).burnZones).toHaveLength(0);
      expect(ctrl.getRenderState().burnZones).toHaveLength(0);
    }

    // Direct stepBurnZones(0) and stepBurnZones(NaN) prune poisoned zones without ticking or damaging dummies
    for (const dtMs of [0, Number.NaN, -10] as const) {
      const { internals, cues } = openCinderlobWithBurnZone();
      const poisoned = internals.burnZones[0]!;
      const healthy = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X, 330, 1500, 88);
      internals.burnZones.push(healthy);
      poisoned.remainingMs = Number.POSITIVE_INFINITY;
      internals.burnTickAccumMs = 500;
      const hpBefore = internals.dummies.map((d) => d.hp);

      internals.stepBurnZones(dtMs, cues);

      expect(internals.burnZones).toHaveLength(1);
      expect(internals.burnZones[0]).toBe(healthy);
      expect(healthy.remainingMs).toBe(1500);
      expect(cues).toHaveLength(0);
      expect(internals.dummies.map((d) => d.hp)).toEqual(hpBefore);
    }
  });

  it('prunes poisoned burnZones (including huge-finite 1e308 / >1e6 and non-finite coords/radius/maxTicks) on active stepInto(16) while preserving legal <=1e6 zones', () => {
    for (const tc of POISON_BURN_ZONE_CASES) {
      const { ctrl, internals, cues } = openCinderlobWithBurnZone();
      const poisoned = internals.burnZones[0]!;
      const healthy = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 20, 330, 10_000, 99);
      internals.burnZones.push(healthy);
      tc.apply(poisoned);
      const poolBefore = internals.burnZoneFreePool.length;

      ctrl.stepInto(16, cues);

      expect(
        internals.burnZones,
        `active step ${tc.label}: poisoned zone evicted and legal 10_000ms zone preserved`,
      ).toHaveLength(1);
      expect(internals.burnZones[0]).toBe(healthy);
      expect(healthy.remainingMs).toBeCloseTo(9984, 6);
      expect(internals.burnZoneFreePool.length).toBe(poolBefore + 1);
    }
  });

  it('evicts poisoned burnZones before healthy slots when detonateMortar hits a full 4/4 pool (both slot 0 and non-0 slots, plus multi-poisoned spawnOrder tie-break)', () => {
    for (const tc of POISON_BURN_ZONE_CASES) {
      for (const poisonIdx of [0, 2] as const) {
        const { ctrl, internals, cues } = openCinderlobWithBurnZone();
        const scratch = createTurretShowcaseRenderScratch();
        const base = internals.burnZones[0]!;
        base.x = SHOWCASE_TURRET_X - 40;
        base.y = 320;
        base.radius = 60;
        base.burnDps = 14;
        base.remainingMs = 400;
        base.maxTicks = 144;
        base.spawnOrder = 1;

        const z1 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X - 15, 325, 1200, 2);
        const z2 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 15, 330, 1800, 3);
        const z3 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 40, 335, 2100, 4);
        internals.burnZones.push(z1, z2, z3);
        expect(internals.burnZones).toHaveLength(MAX_BURN_ZONES);

        const poisonedSlot = internals.burnZones[poisonIdx]!;
        const healthySlots = internals.burnZones.filter((_, idx) => idx !== poisonIdx);
        tc.apply(poisonedSlot);

        const incoming = makeMortarProjectile(SHOWCASE_TURRET_X + 55, 310, 60, 18);
        internals.detonateMortar(incoming, cues);

        expect(
          internals.burnZones,
          `detonateMortar full 4/4 poison@${poisonIdx} (${tc.label}): keeps cap 4`,
        ).toHaveLength(MAX_BURN_ZONES);
        for (const h of healthySlots) {
          expect(
            internals.burnZones.includes(h),
            `detonateMortar full 4/4 poison@${poisonIdx} (${tc.label}): healthy slot (rem=${h.remainingMs}) must survive`,
          ).toBe(true);
        }
        const latest = internals.burnZones[MAX_BURN_ZONES - 1]!;
        expect(latest).toBe(poisonedSlot);
        expect(latest.x).toBe(SHOWCASE_TURRET_X + 55);
        expect(latest.y).toBe(310);
        expect(latest.remainingMs).toBe(MORTAR_BURN_DURATION_MS);
        expect(latest.burnDps).toBe(18);

        const snap = ctrl.fillRenderState(scratch);
        expect(snap.burnZones).toHaveLength(MAX_BURN_ZONES);
        for (const bz of snap.burnZones) {
          expect(Number.isFinite(bz.x)).toBe(true);
          expect(Number.isFinite(bz.y)).toBe(true);
          expect(Number.isFinite(bz.radius) && bz.radius > 0).toBe(true);
          expect(Number.isFinite(bz.remainingTicks) && bz.remainingTicks > 0).toBe(true);
          expect(Number.isFinite(bz.maxTicks) && bz.maxTicks > 0).toBe(true);
        }
      }
    }

    // Multi-poisoned tie-break: slot 0 poisoned (spawnOrder=500) loses to older poisoned slot 2 (spawnOrder=1)
    {
      const { internals, cues } = openCinderlobWithBurnZone();
      const z0 = internals.burnZones[0]!;
      z0.remainingMs = Number.NaN;
      z0.spawnOrder = 500;
      const z1 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X - 10, 325, 300, 10);
      const z2 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 10, 330, Number.POSITIVE_INFINITY, 1);
      const z3 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 30, 335, 900, 20);
      internals.burnZones.push(z1, z2, z3);

      internals.detonateMortar(makeMortarProjectile(SHOWCASE_TURRET_X, 305), cues);

      expect(internals.burnZones).toHaveLength(MAX_BURN_ZONES);
      expect(internals.burnZones.includes(z1)).toBe(true);
      expect(internals.burnZones.includes(z3)).toBe(true);
      expect(internals.burnZones[MAX_BURN_ZONES - 1]).toBe(z2);
      expect(internals.burnZones[MAX_BURN_ZONES - 1]!.remainingMs).toBe(MORTAR_BURN_DURATION_MS);
    }

    // Tied remainingMs with poisoned spawnOrder=NaN evicts the NaN spawnOrder slot
    {
      const { internals, cues } = openCinderlobWithBurnZone();
      const z0 = internals.burnZones[0]!;
      z0.remainingMs = 500;
      z0.spawnOrder = 10;
      const z1 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X - 10, 325, 500, 12);
      const z2 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 10, 330, 500, Number.NaN);
      const z3 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 30, 335, 1800, 14);
      internals.burnZones.push(z1, z2, z3);

      internals.detonateMortar(makeMortarProjectile(SHOWCASE_TURRET_X + 20, 315), cues);

      expect(internals.burnZones.includes(z0)).toBe(true);
      expect(internals.burnZones.includes(z1)).toBe(true);
      expect(internals.burnZones.includes(z3)).toBe(true);
      expect(internals.burnZones[MAX_BURN_ZONES - 1]).toBe(z2);
    }

    // All-healthy 4/4 pool still evicts lowest remainingMs (tie-broken by oldest spawnOrder) and places latest at index 3
    {
      const { internals, cues } = openCinderlobWithBurnZone();
      const z0 = internals.burnZones[0]!;
      z0.remainingMs = 1500;
      z0.spawnOrder = 1;
      const z1 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X - 10, 325, 450, 5);
      const z2 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 10, 330, 450, 2);
      const z3 = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 30, 335, 2000, 6);
      internals.burnZones.push(z1, z2, z3);

      internals.detonateMortar(makeMortarProjectile(SHOWCASE_TURRET_X + 5, 300), cues);

      expect(internals.burnZones.includes(z0)).toBe(true);
      expect(internals.burnZones.includes(z1)).toBe(true);
      expect(internals.burnZones.includes(z3)).toBe(true);
      expect(internals.burnZones[MAX_BURN_ZONES - 1]).toBe(z2);
      expect(z2.remainingMs).toBe(MORTAR_BURN_DURATION_MS);
    }

    // Guard against poisoned mortar projectile passed directly to detonateMortar
    {
      const { internals, cues } = openCinderlobWithBurnZone();
      const healthy = internals.burnZones[0]!;
      healthy.remainingMs = 1400;
      internals.detonateMortar(makeMortarProjectile(Number.NaN, 320, 60, 14), cues);
      internals.detonateMortar(makeMortarProjectile(SHOWCASE_TURRET_X, 320, 0, 14), cues);
      expect(internals.burnZones).toHaveLength(1);
      expect(internals.burnZones[0]).toBe(healthy);

      // Non-finite burnDps on valid mortar detonates cleanly with burnDps sanitized to 0
      internals.detonateMortar(makeMortarProjectile(SHOWCASE_TURRET_X, 320, 60, Number.NaN), cues);
      expect(internals.burnZones).toHaveLength(2);
      expect(internals.burnZones[1]!.burnDps).toBe(0);
    }
  });

  it('omits poisoned burnZones from both fillRenderState and getRenderState with zero-GC slot reuse and exact snapshot parity even prior to stepInto', () => {
    const { ctrl, internals, cues } = openCinderlobWithBurnZone();
    const scratch = createTurretShowcaseRenderScratch();
    const poisoned = internals.burnZones[0]!;
    const healthy = makeHealthyBurnZone(internals, SHOWCASE_TURRET_X + 25, 336, 1600, 42);
    internals.burnZones.push(healthy);
    poisoned.remainingMs = Number.NaN;
    poisoned.x = Number.NaN;

    const burnArrRef = scratch.burnZones;
    const snapA = ctrl.fillRenderState(scratch);
    const clonedA = ctrl.getRenderState();
    expect(snapA.burnZones).toBe(burnArrRef);
    expect(snapA.burnZones).toHaveLength(1);
    expect(clonedA.burnZones).toEqual(snapA.burnZones);
    expect(snapA.burnZones[0]!.x).toBe(SHOWCASE_TURRET_X + 25);
    expect(snapA.burnZones[0]!.remainingTicks).toBeCloseTo(1600 * 0.001 * 60, 6);

    const slotRefA = snapA.burnZones[0]!;
    // Repeated fillRenderState calls reuse exact array and slot references (zero-GC)
    const snapB = ctrl.fillRenderState(scratch);
    expect(snapB.burnZones).toBe(burnArrRef);
    expect(snapB.burnZones[0]).toBe(slotRefA);

    // After stepInto(0) prunes the poisoned slot, snapshot parity & slot reuse remain identical
    ctrl.stepInto(0, cues);
    expect(internals.burnZones).toHaveLength(1);
    const snapC = ctrl.fillRenderState(scratch);
    expect(snapC.burnZones).toBe(burnArrRef);
    expect(snapC.burnZones[0]).toBe(slotRefA);
    expect(ctrl.getRenderState().burnZones).toEqual(snapC.burnZones);
  });

  it('hardens sibling projectile pool full-capacity eviction and poisoned mortar coord pruning', () => {
    // 1. Full 48/48 projectile pool prioritizes evicting a poisoned slot over healthy oldest slot 0
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');
    const internals = ctrl as unknown as ShowcaseInternals;
    const cues: ShowcaseAudioCue[] = [];
    for (let i = 0; i < MAX_PROJECTILES; i += 1) {
      internals.fireShot(TURRET_BY_ID.ashrain, cues);
    }
    expect(internals.projectiles).toHaveLength(MAX_PROJECTILES);
    const oldestHealthy = internals.projectiles[0]!;
    const poisonedProj = internals.projectiles[20]!;
    for (let i = 0; i < MAX_PROJECTILES; i += 1) {
      internals.projectiles[i]!.spawnOrder = i + 1;
      internals.projectiles[i]!.ageMs = 10;
      internals.projectiles[i]!.maxAgeMs = 1800;
    }
    poisonedProj.ageMs = Number.NaN;
    poisonedProj.spawnOrder = 999;

    internals.fireShot(TURRET_BY_ID.ashrain, cues);

    expect(internals.projectiles).toHaveLength(MAX_PROJECTILES);
    expect(internals.projectiles[0]).toBe(oldestHealthy);
    expect(oldestHealthy.ageMs).toBe(10);
    expect(Number.isFinite(poisonedProj.ageMs)).toBe(true);
    expect(poisonedProj.ageMs).toBe(0);

    // 2. Poisoned delayed_mortar coords/blastRadius are pruned on stepInto(0) without bogus detonation
    const mortarCtrl = new TurretShowcaseController();
    mortarCtrl.open('cinderlob', 'preview');
    const mInternals = mortarCtrl as unknown as ShowcaseInternals;
    const mCues: ShowcaseAudioCue[] = [];
    for (let i = 0; i < 40 && mInternals.projectiles.length === 0; i += 1) {
      mortarCtrl.stepInto(16, mCues);
    }
    expect(mInternals.projectiles.length).toBeGreaterThan(0);
    mInternals.projectiles.length = 1;
    mInternals.projectiles[0]!.targetX = Number.NaN;

    mortarCtrl.stepInto(0, mCues);
    expect(mInternals.projectiles).toHaveLength(0);
    expect(mCues.some((c) => c.kind === 'mortar_detonate')).toBe(false);
  });
});
