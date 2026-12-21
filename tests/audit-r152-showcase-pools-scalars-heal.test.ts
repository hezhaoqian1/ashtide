import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef, TurretDelivery, TurretId } from '../src/data/types.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_DUMMY_RESPAWN_MS,
  SHOWCASE_MAX_HIT_POPUPS,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
} from '../src/game/turretShowcase.ts';
import type { ReturningBladePhase } from '../src/render/turretVisuals.ts';

interface ShowcaseDummyInternal {
  id: number;
  x: number;
  y: number;
  radius: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  flashAlpha: number;
  hitBrightCooldownMs: number;
  alive: boolean;
  respawnMs: number;
}

interface BladeReturnArcInternal {
  chordX: number;
  chordY: number;
  length: number;
  perpX: number;
  perpY: number;
  startX: number;
  startY: number;
  durationMs: number;
  progress: number;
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
  ageMs: number;
  maxAgeMs: number;
  spawnOrder: number;
  targetX: number;
  targetY: number;
  fuseDurationMs: number;
  fuseProgress: number;
  bladePhase: ReturningBladePhase;
  hoverRemainingMs: number;
  hasReturnArc: boolean;
  readonly returnArc: BladeReturnArcInternal;
}

interface ShowcaseRingInternal {
  x: number;
  y: number;
  startRadius: number;
  maxRadius: number;
  startAlpha: number;
  color: number;
  lineWidth: number;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface ShowcaseSparkInternal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface ShowcaseHitPopupInternal {
  x: number;
  y: number;
  text: string;
  sepHalfTerm: number;
  value: number;
  color: number;
  isCrit: boolean;
  isBurn: boolean;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface ShowcaseInternals {
  muzzleFlashAlpha: number;
  recoilPx: number;
  fireCooldownMs: number;
  muzzleBrightCooldownMs: number;
  hitBrightCooldownFloorMs: number;
  ringBrightCooldownMs: number;
  hitBrightBurstThisStep: boolean;
  brightOnsetThisStep: boolean;
  brightClockMs: number;
  brightOnsetTimesMs: Float64Array;
  dummies: ShowcaseDummyInternal[];
  projectiles: ShowcaseProjectileInternal[];
  projectileFreePool: ShowcaseProjectileInternal[];
  rings: ShowcaseRingInternal[];
  ringFreePool: ShowcaseRingInternal[];
  sparks: ShowcaseSparkInternal[];
  sparkFreePool: ShowcaseSparkInternal[];
  hitPopups: ShowcaseHitPopupInternal[];
  hitPopupFreePool: ShowcaseHitPopupInternal[];
  fireShot(def: TurretDef, cues: ShowcaseAudioCue[]): void;
  applyHitToDummy(
    dummy: ShowcaseDummyInternal,
    rawDamage: number,
    armorShred: number,
    hitX: number,
    hitY: number,
    dirX: number,
    dirY: number,
    knockbackPx: number,
    isCrit: boolean,
    piercedCount: number,
    isBurn: boolean,
    cues: ShowcaseAudioCue[],
  ): void;
  pushRing(
    x: number,
    y: number,
    startRadius: number,
    maxRadius: number,
    startAlpha: number,
    color: number,
    lineWidth: number,
    durationMs: number,
  ): void;
  emitSparks(
    x: number,
    y: number,
    count: number,
    baseAngle: number,
    arcSpread: number,
    baseSpeed: number,
    color: number,
    size: number,
    durationMs: number,
  ): void;
  pushHitPopup(
    x: number,
    y: number,
    text: string,
    value: number,
    color: number,
    isCrit: boolean,
    isBurn: boolean,
  ): void;
}

const MAX_RECOIL_PX = 14;
const MAX_RINGS = 16;
const MAX_SPARKS = 64;

function maxInAny1000msWindow(timestampsMs: readonly number[]): number {
  let maxCount = 0;
  for (let i = 0; i < timestampsMs.length; i += 1) {
    const start = timestampsMs[i]!;
    let count = 0;
    for (let j = i; j < timestampsMs.length; j += 1) {
      if (timestampsMs[j]! - start < 1000) {
        count += 1;
      } else {
        break;
      }
    }
    if (count > maxCount) maxCount = count;
  }
  return maxCount;
}

function openShowcase(turretId: TurretId): {
  readonly ctrl: TurretShowcaseController;
  readonly internals: ShowcaseInternals;
  readonly cues: ShowcaseAudioCue[];
} {
  const ctrl = new TurretShowcaseController();
  ctrl.open(turretId, 'preview');
  return {
    ctrl,
    internals: ctrl as unknown as ShowcaseInternals,
    cues: [],
  };
}

function stepUntilProjectile(
  turretId: TurretId,
  predicate: (p: ShowcaseProjectileInternal) => boolean,
  maxSteps = 120,
): {
  readonly ctrl: TurretShowcaseController;
  readonly internals: ShowcaseInternals;
  readonly cues: ShowcaseAudioCue[];
  readonly proj: ShowcaseProjectileInternal;
} {
  const { ctrl, internals, cues } = openShowcase(turretId);
  for (let i = 0; i < maxSteps; i += 1) {
    ctrl.stepInto(16, cues);
    const found = internals.projectiles.find(predicate);
    if (found !== undefined) {
      return { ctrl, internals, cues, proj: found };
    }
  }
  throw new Error(`Expected matching projectile for ${turretId} within ${maxSteps} steps`);
}

describe('R152-2 [P1]: TurretShowcaseController flash/recoil/dummy scalar sanitization', () => {
  it('sanitizes poisoned muzzleFlashAlpha (Infinity, 1e308, NaN, negative) across render reads, dt<=0, active steps, and prevents WCAG coalesced onset cap bypass while preserving valid [0,1] coalescing', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const nonFiniteOrNeg = [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      -0.5,
      -0,
    ] as const;

    for (const bad of nonFiniteOrNeg) {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      internals.muzzleFlashAlpha = bad;

      // Render readers never leak poisoned alpha even before stepInto
      expect(Object.is(ctrl.fillRenderState(scratch).muzzleFlashAlpha, 0)).toBe(true);
      expect(Object.is(ctrl.getRenderState().muzzleFlashAlpha, 0)).toBe(true);

      // dt <= 0 heals in place to +0
      ctrl.stepInto(0, cues);
      expect(Object.is(internals.muzzleFlashAlpha, 0)).toBe(true);

      // Active step heals without sticking white
      internals.muzzleFlashAlpha = bad;
      internals.fireCooldownMs = 500;
      ctrl.stepInto(16, cues);
      expect(Object.is(internals.muzzleFlashAlpha, 0)).toBe(true);
    }

    // 1e308 clamps to 1 (never stuck at 1e308 forever) and decays cleanly to 0 within 100ms
    {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      internals.muzzleFlashAlpha = 1e308;
      expect(ctrl.fillRenderState(scratch).muzzleFlashAlpha).toBe(1);
      expect(ctrl.getRenderState().muzzleFlashAlpha).toBe(1);

      ctrl.stepInto(0, cues);
      expect(internals.muzzleFlashAlpha).toBe(1);

      internals.fireCooldownMs = 500;
      ctrl.stepInto(16, cues);
      expect(internals.muzzleFlashAlpha).toBeLessThan(1);
      expect(internals.muzzleFlashAlpha).toBeGreaterThan(0.5);
      for (let t = 0; t < 6; t += 1) ctrl.stepInto(16, cues);
      expect(internals.muzzleFlashAlpha).toBe(0);
    }

    // WCAG onset bypass regression: poisoned muzzleFlashAlpha = Infinity or 1e308 must NOT stay white or bypass 3/1000ms cap
    for (const poisonedMuzzle of [Number.POSITIVE_INFINITY, 1e308] as const) {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      internals.muzzleFlashAlpha = poisonedMuzzle;
      const st0 = ctrl.fillRenderState(scratch);
      const mergedOnsetsMs: number[] = [];
      let prevBright = st0.muzzleFlashAlpha > 0.25;
      let sawDarkMuzzle = false;

      for (let tick = 1; tick <= 240; tick += 1) {
        ctrl.stepInto(16, cues);
        const st = ctrl.fillRenderState(scratch);
        expect(Number.isFinite(st.muzzleFlashAlpha)).toBe(true);
        expect(st.muzzleFlashAlpha).toBeGreaterThanOrEqual(0);
        expect(st.muzzleFlashAlpha).toBeLessThanOrEqual(1);
        if (tick <= 6 && st.muzzleFlashAlpha <= 0.25) sawDarkMuzzle = true;
        const anyBright =
          st.muzzleFlashAlpha > 0.25 || st.dummies.some((d) => d.flashAlpha > 0.22);
        if (anyBright && !prevBright) {
          mergedOnsetsMs.push(tick * 16);
        }
        prevBright = anyBright;
      }

      expect(
        sawDarkMuzzle,
        `muzzleFlashAlpha=${String(poisonedMuzzle)} must decay <=0.25 within 96ms`,
      ).toBe(true);
      expect(
        maxInAny1000msWindow(mergedOnsetsMs),
        `muzzleFlashAlpha=${String(poisonedMuzzle)} must respect <=3 bright onsets/1000ms`,
      ).toBeLessThanOrEqual(3);

      // After 96ms without firing, poisoned 1e308/Infinity must no longer coalesce hits past a full 3/1000ms onset quota
      const bypassCheck = openShowcase('ashrain');
      const d0 = bypassCheck.internals.dummies[0]!;
      bypassCheck.internals.fireCooldownMs = 10_000;
      bypassCheck.internals.muzzleFlashAlpha = poisonedMuzzle;
      for (let t = 0; t < 6; t += 1) bypassCheck.ctrl.stepInto(16, bypassCheck.cues);
      bypassCheck.internals.brightClockMs = 500;
      bypassCheck.internals.brightOnsetTimesMs.set([100, 200, 300]);
      bypassCheck.internals.hitBrightCooldownFloorMs = 0;
      bypassCheck.internals.hitBrightBurstThisStep = false;
      bypassCheck.internals.brightOnsetThisStep = false;
      d0.hitBrightCooldownMs = 0;
      d0.flashAlpha = 0;
      bypassCheck.internals.applyHitToDummy(
        d0, 10, 0, d0.x, d0.y, 0, -1, 0, false, 0, false, bypassCheck.cues,
      );
      expect(
        d0.flashAlpha,
        `muzzleFlashAlpha=${String(poisonedMuzzle)} must not permanently coalesce hits`,
      ).toBeLessThanOrEqual(0.22);
    }

    // Direct applyHitToDummy with muzzleFlashAlpha=Infinity must NOT coalesce when onset quota is full
    {
      const { internals, cues } = openShowcase('ashrain');
      const dummy = internals.dummies[0]!;
      internals.brightClockMs = 500;
      internals.brightOnsetTimesMs.set([100, 200, 300]);
      internals.muzzleBrightCooldownMs = 0;
      internals.hitBrightCooldownFloorMs = 0;
      internals.ringBrightCooldownMs = 0;
      internals.hitBrightBurstThisStep = false;
      internals.brightOnsetThisStep = false;
      dummy.hitBrightCooldownMs = 0;
      dummy.flashAlpha = 0;
      internals.muzzleFlashAlpha = Number.POSITIVE_INFINITY;

      internals.applyHitToDummy(dummy, 10, 0, dummy.x, dummy.y, 0, -1, 0, false, 0, false, cues);
      expect(internals.muzzleFlashAlpha).toBe(0);
      expect(dummy.flashAlpha).toBeLessThanOrEqual(0.22);
    }

    // Valid [0, 1] coalescedWithActiveMuzzle semantics MUST remain intact (muzzleFlashAlpha = 0.8)
    {
      const { internals, cues } = openShowcase('ashrain');
      const dummy = internals.dummies[0]!;
      internals.brightClockMs = 500;
      internals.brightOnsetTimesMs.set([100, 200, 300]);
      internals.muzzleBrightCooldownMs = 0;
      internals.hitBrightCooldownFloorMs = 0;
      internals.ringBrightCooldownMs = 0;
      internals.hitBrightBurstThisStep = false;
      internals.brightOnsetThisStep = false;
      dummy.hitBrightCooldownMs = 0;
      dummy.flashAlpha = 0;
      internals.muzzleFlashAlpha = 0.8;

      internals.applyHitToDummy(dummy, 10, 0, dummy.x, dummy.y, 0, -1, 0, false, 0, false, cues);
      expect(dummy.flashAlpha).toBe(1);
    }

    // Direct fireShot during cooldown with NaN/Infinity muzzleFlashAlpha heals cleanly to 0.25
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY] as const) {
      const { internals, cues } = openShowcase('ashrain');
      internals.muzzleBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
      internals.muzzleFlashAlpha = bad;
      internals.fireShot(TURRET_BY_ID.ashrain, cues);
      expect(internals.muzzleFlashAlpha).toBe(0.25);
    }
  });

  it('sanitizes poisoned recoilPx (Infinity -> never NaN, 1e308 -> clamps to 14 and decays, NaN/negative -> 0) across render reads, dt<=0, active steps, and direct fireShot', () => {
    const scratch = createTurretShowcaseRenderScratch();
    const nonFiniteOrNeg = [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      Number.NaN,
      -5,
      -0,
    ] as const;

    for (const bad of nonFiniteOrNeg) {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      internals.recoilPx = bad;

      expect(Object.is(ctrl.fillRenderState(scratch).recoilPx, 0)).toBe(true);
      expect(Object.is(ctrl.getRenderState().recoilPx, 0)).toBe(true);

      ctrl.stepInto(0, cues);
      expect(Object.is(internals.recoilPx, 0)).toBe(true);

      // Active step with Infinity must NOT become permanent NaN via Infinity - Infinity
      internals.recoilPx = bad;
      internals.fireCooldownMs = 500;
      ctrl.stepInto(16, cues);
      expect(Number.isFinite(internals.recoilPx)).toBe(true);
      expect(Object.is(internals.recoilPx, 0)).toBe(true);

      // Subsequent shot recovers healthy finite recoil in (0, 14]
      internals.fireShot(TURRET_BY_ID.ashrain, cues);
      expect(Number.isFinite(internals.recoilPx)).toBe(true);
      expect(internals.recoilPx).toBeGreaterThan(0);
      expect(internals.recoilPx).toBeLessThanOrEqual(MAX_RECOIL_PX);
    }

    // 1e308 clamps to 14 and decays cleanly to 0
    {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      internals.recoilPx = 1e308;
      expect(ctrl.fillRenderState(scratch).recoilPx).toBe(MAX_RECOIL_PX);
      expect(ctrl.getRenderState().recoilPx).toBe(MAX_RECOIL_PX);

      ctrl.stepInto(0, cues);
      expect(internals.recoilPx).toBe(MAX_RECOIL_PX);

      internals.fireCooldownMs = 500;
      ctrl.stepInto(16, cues);
      expect(internals.recoilPx).toBeGreaterThan(0);
      expect(internals.recoilPx).toBeLessThan(MAX_RECOIL_PX);

      for (let t = 0; t < 25; t += 1) ctrl.stepInto(16, cues);
      expect(internals.recoilPx).toBe(0);
    }

    // Direct fireShot with recoilPx = NaN does not stay NaN
    {
      const { internals, cues } = openShowcase('ridgebreaker');
      internals.recoilPx = Number.NaN;
      internals.fireShot(TURRET_BY_ID.ridgebreaker, cues);
      expect(Number.isFinite(internals.recoilPx)).toBe(true);
      expect(internals.recoilPx).toBeGreaterThan(0);
      expect(internals.recoilPx).toBeLessThanOrEqual(MAX_RECOIL_PX);
    }
  });

  it('sanitizes dummy flashAlpha and respawnMs (NaN, Infinity, -Infinity, negative, 1e308) so dead dummies never stick permanently and flashes decay cleanly', () => {
    const nonFiniteOrNeg = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      -0,
    ] as const;

    for (const bad of nonFiniteOrNeg) {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      const dummy = internals.dummies[0]!;
      dummy.flashAlpha = bad;
      dummy.alive = false;
      dummy.hp = 0;
      dummy.respawnMs = bad;

      // dt <= 0 heals both flashAlpha and respawnMs to +0
      ctrl.stepInto(0, cues);
      expect(Object.is(dummy.flashAlpha, 0)).toBe(true);
      expect(Object.is(dummy.respawnMs, 0)).toBe(true);

      // Re-poison and run active step: dead dummy must immediately respawn instead of sticking forever
      dummy.flashAlpha = bad;
      dummy.alive = false;
      dummy.hp = 0;
      dummy.respawnMs = bad;
      ctrl.stepInto(16, cues);
      expect(dummy.alive, `respawnMs=${String(bad)} must respawn instead of sticking dead`).toBe(true);
      expect(dummy.hp).toBe(dummy.maxHp);
      expect(dummy.respawnMs).toBe(0);
      expect(Number.isFinite(dummy.flashAlpha)).toBe(true);
      expect(dummy.flashAlpha).toBeGreaterThanOrEqual(0);
      expect(dummy.flashAlpha).toBeLessThanOrEqual(1);
    }

    // Oversized finite flashAlpha=1e308 and respawnMs=1e308 clamp to [0,1] / [0, SHOWCASE_DUMMY_RESPAWN_MS]
    {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      const dummy = internals.dummies[0]!;
      dummy.flashAlpha = 1e308;
      dummy.alive = false;
      dummy.hp = 0;
      dummy.respawnMs = 1e308;
      internals.fireCooldownMs = 10_000;

      ctrl.stepInto(0, cues);
      expect(dummy.flashAlpha).toBe(1);
      expect(dummy.respawnMs).toBe(SHOWCASE_DUMMY_RESPAWN_MS);

      // After 560ms (35 * 16ms) dummy has respawned and flashAlpha decayed cleanly
      for (let i = 0; i < 35; i += 1) ctrl.stepInto(16, cues);
      expect(dummy.alive).toBe(true);
      expect(dummy.hp).toBe(dummy.maxHp);
      expect(dummy.respawnMs).toBe(0);
      expect(dummy.flashAlpha).toBeLessThanOrEqual(0.22);
    }

    // Healthy dead dummy countdown (300ms) is preserved across dt=0 and ticks down normally
    {
      const { ctrl, internals, cues } = openShowcase('ashrain');
      const dummy = internals.dummies[0]!;
      dummy.alive = false;
      dummy.hp = 0;
      dummy.respawnMs = 300;
      internals.fireCooldownMs = 10_000;

      ctrl.stepInto(0, cues);
      expect(dummy.alive).toBe(false);
      expect(dummy.respawnMs).toBe(300);

      ctrl.stepInto(16, cues);
      expect(dummy.alive).toBe(false);
      expect(dummy.respawnMs).toBe(284);
    }
  });
});

describe('R152-2 [P1]: TurretShowcaseController pool slot timing hardening', () => {
  const POISON_TIMINGS: ReadonlyArray<{ readonly label: string; readonly ageMs: number; readonly durationMs: number }> = [
    { label: 'ageMs=NaN', ageMs: Number.NaN, durationMs: 240 },
    { label: 'ageMs=-Infinity', ageMs: Number.NEGATIVE_INFINITY, durationMs: 240 },
    { label: 'ageMs=+Infinity', ageMs: Number.POSITIVE_INFINITY, durationMs: 240 },
    { label: 'ageMs=-5', ageMs: -5, durationMs: 240 },
    { label: 'ageMs===durationMs', ageMs: 240, durationMs: 240 },
    { label: 'durationMs=+Infinity', ageMs: 10, durationMs: Number.POSITIVE_INFINITY },
    { label: 'durationMs=NaN', ageMs: 10, durationMs: Number.NaN },
    { label: 'durationMs=-Infinity', ageMs: 10, durationMs: Number.NEGATIVE_INFINITY },
    { label: 'durationMs=0', ageMs: 0, durationMs: 0 },
    { label: 'durationMs=-20', ageMs: 10, durationMs: -20 },
  ];

  it('evicts poisoned sparks (including ageMs=NaN and durationMs=Infinity) on both dt=0 and dt=16 while preserving healthy sparks', () => {
    for (const tc of POISON_TIMINGS) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues } = openShowcase('ashrain');
        internals.fireCooldownMs = 10_000;
        internals.emitSparks(SHOWCASE_TURRET_X, 340, 2, -Math.PI * 0.5, 0.5, 40, 0xfccf4d, 2.2, 240);
        expect(internals.sparks).toHaveLength(2);
        const poisoned = internals.sparks[0]!;
        const healthy = internals.sparks[1]!;
        poisoned.ageMs = tc.ageMs;
        poisoned.durationMs = tc.durationMs;
        healthy.ageMs = 40;
        healthy.durationMs = 240;
        const origX = healthy.x;
        const origY = healthy.y;
        const poolBefore = internals.sparkFreePool.length;

        ctrl.stepInto(dtMs, cues);
        expect(
          internals.sparks,
          `spark ${tc.label} @ dt=${dtMs}: poisoned spark must be evicted and healthy kept`,
        ).toHaveLength(1);
        expect(internals.sparks[0]).toBe(healthy);
        expect(internals.sparkFreePool.length).toBe(poolBefore + 1);
        if (dtMs === 0) {
          expect(healthy.ageMs).toBe(40);
          expect(healthy.x).toBe(origX);
          expect(healthy.y).toBe(origY);
        } else {
          expect(healthy.ageMs).toBe(56);
        }
      }
    }
  });

  it('evicts poisoned rings and hitPopups (including ageMs=-Infinity and durationMs=Infinity) on both dt=0 and dt=16 while preserving healthy slots', () => {
    for (const tc of POISON_TIMINGS) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues } = openShowcase('ashrain');
        internals.fireCooldownMs = 10_000;

        internals.pushRing(SHOWCASE_TURRET_X, 340, 8, 30, 0.25, 0xf58458, 2, 240);
        internals.pushRing(SHOWCASE_TURRET_X + 20, 340, 8, 30, 0.25, 0xf58458, 2, 240);
        const badRing = internals.rings[0]!;
        const goodRing = internals.rings[1]!;
        badRing.ageMs = tc.ageMs;
        badRing.durationMs = tc.durationMs;
        goodRing.ageMs = 40;
        goodRing.durationMs = 240;
        const ringPoolBefore = internals.ringFreePool.length;

        internals.pushHitPopup(SHOWCASE_TURRET_X, 340, '12', 12, 0xf8fafc, false, false);
        internals.pushHitPopup(SHOWCASE_TURRET_X + 40, 340, '18', 18, 0xf8fafc, false, false);
        const badPopup = internals.hitPopups[0]!;
        const goodPopup = internals.hitPopups[1]!;
        badPopup.ageMs = tc.ageMs;
        badPopup.durationMs = tc.durationMs;
        goodPopup.ageMs = 40;
        goodPopup.durationMs = 520;
        const goodPopupY = goodPopup.y;
        const popupPoolBefore = internals.hitPopupFreePool.length;

        ctrl.stepInto(dtMs, cues);

        expect(
          internals.rings,
          `ring ${tc.label} @ dt=${dtMs}: poisoned ring evicted and healthy kept`,
        ).toHaveLength(1);
        expect(internals.rings[0]).toBe(goodRing);
        expect(internals.ringFreePool.length).toBe(ringPoolBefore + 1);
        expect(goodRing.ageMs).toBe(dtMs === 0 ? 40 : 56);

        expect(
          internals.hitPopups,
          `hitPopup ${tc.label} @ dt=${dtMs}: poisoned popup evicted and healthy kept`,
        ).toHaveLength(1);
        expect(internals.hitPopups[0]).toBe(goodPopup);
        expect(internals.hitPopupFreePool.length).toBe(popupPoolBefore + 1);
        expect(goodPopup.ageMs).toBe(dtMs === 0 ? 40 : 56);
        if (dtMs === 0) {
          expect(goodPopup.y).toBe(goodPopupY);
        }
      }
    }
  });

  it('evicts poisoned ballistic, delayed_mortar, and returning_blade projectiles across NaN/Infinity/<=0 fields on both dt=0 and dt=16 while preserving healthy projectiles', () => {
    // 1. Ballistic (ageMs / maxAgeMs)
    const ballisticCases = [
      { label: 'ageMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.ageMs = Number.NaN; } },
      { label: 'ageMs=-Infinity', apply: (p: ShowcaseProjectileInternal) => { p.ageMs = Number.NEGATIVE_INFINITY; } },
      { label: 'ageMs=-1', apply: (p: ShowcaseProjectileInternal) => { p.ageMs = -1; } },
      { label: 'maxAgeMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.maxAgeMs = Number.POSITIVE_INFINITY; } },
      { label: 'maxAgeMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.maxAgeMs = Number.NaN; } },
      { label: 'maxAgeMs=0', apply: (p: ShowcaseProjectileInternal) => { p.maxAgeMs = 0; } },
    ] as const;

    for (const tc of ballisticCases) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues } = openShowcase('mawbore');
        for (let i = 0; i < 15 && internals.projectiles.length < 2; i += 1) {
          ctrl.stepInto(16, cues);
        }
        expect(internals.projectiles.length).toBeGreaterThanOrEqual(2);
        internals.fireCooldownMs = 10_000;
        const bad = internals.projectiles[0]!;
        const good = internals.projectiles[1]!;
        internals.projectiles.length = 2;
        bad.ageMs = 30;
        bad.maxAgeMs = 1800;
        tc.apply(bad);
        good.ageMs = 30;
        good.maxAgeMs = 1800;
        // Move healthy projectile clear of dummies so it won't be consumed on hit
        good.x = SHOWCASE_TURRET_X - 160;
        good.y = 450;
        good.vx = 0;
        good.vy = -100;
        const poolBefore = internals.projectileFreePool.length;

        ctrl.stepInto(dtMs, cues);
        expect(internals.projectiles, `ballistic ${tc.label} @ dt=${dtMs}`).toHaveLength(1);
        expect(internals.projectiles[0]).toBe(good);
        expect(internals.projectileFreePool.length).toBe(poolBefore + 1);
        expect(good.ageMs).toBe(dtMs === 0 ? 30 : 46);
      }
    }

    // 2. Delayed mortar (ageMs / fuseDurationMs / maxAgeMs) evicted WITHOUT bogus detonation
    const mortarCases = [
      { label: 'ageMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.ageMs = Number.NaN; } },
      { label: 'ageMs=-Infinity', apply: (p: ShowcaseProjectileInternal) => { p.ageMs = Number.NEGATIVE_INFINITY; } },
      { label: 'fuseDurationMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.fuseDurationMs = Number.POSITIVE_INFINITY; } },
      { label: 'fuseDurationMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.fuseDurationMs = Number.NaN; } },
      { label: 'fuseDurationMs=0', apply: (p: ShowcaseProjectileInternal) => { p.fuseDurationMs = 0; } },
      { label: 'fuseDurationMs=-50', apply: (p: ShowcaseProjectileInternal) => { p.fuseDurationMs = -50; } },
      { label: 'maxAgeMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.maxAgeMs = Number.POSITIVE_INFINITY; } },
    ] as const;

    for (const tc of mortarCases) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues, proj } = stepUntilProjectile(
          'cinderlob',
          (p) => p.delivery === 'delayed_mortar',
        );
        internals.fireCooldownMs = 10_000;
        const poolBefore = internals.projectileFreePool.length;
        tc.apply(proj);

        ctrl.stepInto(dtMs, cues);
        expect(internals.projectiles, `mortar ${tc.label} @ dt=${dtMs} evicted`).toHaveLength(0);
        expect(internals.projectileFreePool.length).toBe(poolBefore + 1);
        expect(
          cues.some((c) => c.kind === 'mortar_detonate'),
          `mortar ${tc.label} @ dt=${dtMs} must not bogus-detonate`,
        ).toBe(false);
      }
    }

    // Healthy delayed mortar survives dt=0 untouched and detonates normally on active steps
    {
      const { ctrl, internals, cues, proj } = stepUntilProjectile(
        'cinderlob',
        (p) => p.delivery === 'delayed_mortar',
      );
      internals.fireCooldownMs = 10_000;
      const ageBefore = proj.ageMs;
      ctrl.stepInto(0, cues);
      expect(internals.projectiles).toHaveLength(1);
      expect(proj.ageMs).toBe(ageBefore);
      expect(cues).toHaveLength(0);

      let detonated = false;
      for (let i = 0; i < 40; i += 1) {
        ctrl.stepInto(16, cues);
        if (cues.some((c) => c.kind === 'mortar_detonate')) {
          detonated = true;
          break;
        }
      }
      expect(detonated).toBe(true);
    }

    // 3. Returning blade: outbound, hover (hoverRemainingMs), and return (arc.progress, arc.durationMs)
    const bladeHoverCases = [
      { label: 'hoverRemainingMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.hoverRemainingMs = Number.NaN; } },
      { label: 'hoverRemainingMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.hoverRemainingMs = Number.POSITIVE_INFINITY; } },
      { label: 'hoverRemainingMs=-Infinity', apply: (p: ShowcaseProjectileInternal) => { p.hoverRemainingMs = Number.NEGATIVE_INFINITY; } },
      { label: 'hoverRemainingMs=0', apply: (p: ShowcaseProjectileInternal) => { p.hoverRemainingMs = 0; } },
      { label: 'hoverRemainingMs=-10', apply: (p: ShowcaseProjectileInternal) => { p.hoverRemainingMs = -10; } },
    ] as const;

    for (const tc of bladeHoverCases) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues, proj } = stepUntilProjectile(
          'tidereel',
          (p) => p.delivery === 'returning_blade' && p.bladePhase === 'hover',
        );
        internals.fireCooldownMs = 10_000;
        internals.projectiles.length = 1;
        internals.projectiles[0] = proj;
        const poolBefore = internals.projectileFreePool.length;
        tc.apply(proj);

        ctrl.stepInto(dtMs, cues);
        expect(internals.projectiles, `blade hover ${tc.label} @ dt=${dtMs} evicted`).toHaveLength(0);
        expect(internals.projectileFreePool.length).toBe(poolBefore + 1);
      }
    }

    const bladeReturnCases = [
      { label: 'arc.progress=NaN', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.progress = Number.NaN; } },
      { label: 'arc.progress=-Infinity', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.progress = Number.NEGATIVE_INFINITY; } },
      { label: 'arc.progress=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.progress = Number.POSITIVE_INFINITY; } },
      { label: 'arc.progress=-0.2', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.progress = -0.2; } },
      { label: 'arc.progress=1', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.progress = 1; } },
      { label: 'arc.durationMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.durationMs = Number.POSITIVE_INFINITY; } },
      { label: 'arc.durationMs=NaN', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.durationMs = Number.NaN; } },
      { label: 'arc.durationMs=0', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.durationMs = 0; } },
      { label: 'arc.durationMs=-100', apply: (p: ShowcaseProjectileInternal) => { p.returnArc.durationMs = -100; } },
      { label: 'maxAgeMs=Infinity', apply: (p: ShowcaseProjectileInternal) => { p.maxAgeMs = Number.POSITIVE_INFINITY; } },
    ] as const;

    for (const tc of bladeReturnCases) {
      for (const dtMs of [0, 16] as const) {
        const { ctrl, internals, cues, proj } = stepUntilProjectile(
          'tidereel',
          (p) => p.delivery === 'returning_blade' && p.bladePhase === 'return',
        );
        internals.fireCooldownMs = 10_000;
        internals.projectiles.length = 1;
        internals.projectiles[0] = proj;
        const poolBefore = internals.projectileFreePool.length;
        tc.apply(proj);

        ctrl.stepInto(dtMs, cues);
        expect(internals.projectiles, `blade return ${tc.label} @ dt=${dtMs} evicted`).toHaveLength(0);
        expect(internals.projectileFreePool.length).toBe(poolBefore + 1);
      }
    }

    // Healthy returning blade in outbound, hover, and return phases stays intact across dt=0
    for (const phase of ['outbound', 'hover', 'return'] as const) {
      const { ctrl, internals, cues, proj } = stepUntilProjectile(
        'tidereel',
        (p) => p.delivery === 'returning_blade' && p.bladePhase === phase,
      );
      internals.fireCooldownMs = 10_000;
      internals.projectiles.length = 1;
      internals.projectiles[0] = proj;
      const ageBefore = proj.ageMs;
      const hoverBefore = proj.hoverRemainingMs;
      const progBefore = proj.returnArc.progress;

      ctrl.stepInto(0, cues);
      expect(internals.projectiles, `healthy blade ${phase} kept on dt=0`).toHaveLength(1);
      expect(proj.ageMs).toBe(ageBefore);
      expect(proj.hoverRemainingMs).toBe(hoverBefore);
      expect(proj.returnArc.progress).toBe(progBefore);
    }
  });
});

describe('R152-2 [P1]: findMostExpiredSlotIndex poisoned slot prioritization', () => {
  it('evicts poisoned slots (slot-0 NaN tie-break, non-0 NaN, -Infinity, durationMs=Infinity/<=0) before healthy slots in rings, sparks, and hitPopups', () => {
    // 1. Rings (capacity 16): non-0 slot NaN must be evicted over nearly-expired healthy slot 0
    {
      const { internals } = openShowcase('ashrain');
      for (let i = 0; i < MAX_RINGS; i += 1) {
        internals.pushRing(SHOWCASE_TURRET_X, 340, 8, 30, 0.2, 0xf58458, 2, 240);
        internals.rings[i]!.ageMs = i === 0 ? 220 : 10;
        internals.rings[i]!.spawnOrder = i + 1;
      }
      internals.rings[7]!.ageMs = Number.NaN;

      internals.pushRing(SHOWCASE_TURRET_X, 340, 8, 30, 0.2, 0x9be5ff, 2, 240);
      expect(internals.rings).toHaveLength(MAX_RINGS);
      expect(internals.rings[7]!.color).toBe(0x9be5ff);
      expect(internals.rings[7]!.ageMs).toBe(0);
      expect(internals.rings[0]!.ageMs).toBe(220);
    }

    // 2. Rings: slot-0 NaN with higher spawnOrder must lose tie-break to older poisoned slot-3 NaN
    {
      const { internals } = openShowcase('ashrain');
      for (let i = 0; i < MAX_RINGS; i += 1) {
        internals.pushRing(SHOWCASE_TURRET_X, 340, 8, 30, 0.2, 0xf58458, 2, 240);
        internals.rings[i]!.ageMs = 10;
        internals.rings[i]!.spawnOrder = 100 + i;
      }
      internals.rings[0]!.ageMs = Number.NaN;
      internals.rings[0]!.spawnOrder = 500;
      internals.rings[3]!.ageMs = Number.NaN;
      internals.rings[3]!.spawnOrder = 1;

      internals.pushRing(SHOWCASE_TURRET_X, 340, 8, 30, 0.2, 0x67b8e8, 2, 240);
      expect(internals.rings[3]!.color).toBe(0x67b8e8);
      expect(internals.rings[3]!.ageMs).toBe(0);
    }

    // 3. Sparks (capacity 64): slot-0 poisoned with -Infinity, negative ageMs, durationMs=Infinity/0/-5 must be evicted over nearly-expired healthy slot 1
    const slot0Poisons: ReadonlyArray<{ readonly label: string; readonly ageMs: number; readonly durationMs: number }> = [
      { label: 'ageMs=-Infinity', ageMs: Number.NEGATIVE_INFINITY, durationMs: 200 },
      { label: 'ageMs=-10', ageMs: -10, durationMs: 200 },
      { label: 'durationMs=Infinity', ageMs: 10, durationMs: Number.POSITIVE_INFINITY },
      { label: 'durationMs=0', ageMs: 10, durationMs: 0 },
      { label: 'durationMs=-5', ageMs: 10, durationMs: -5 },
    ];

    for (const tc of slot0Poisons) {
      const { internals } = openShowcase('ashrain');
      internals.emitSparks(SHOWCASE_TURRET_X, 340, MAX_SPARKS, -Math.PI * 0.5, 0.5, 50, 0xfccf4d, 2, 200);
      expect(internals.sparks).toHaveLength(MAX_SPARKS);
      for (let i = 0; i < MAX_SPARKS; i += 1) {
        internals.sparks[i]!.ageMs = i === 1 ? 190 : 10;
        internals.sparks[i]!.durationMs = 200;
        internals.sparks[i]!.spawnOrder = i + 1;
      }
      internals.sparks[0]!.ageMs = tc.ageMs;
      internals.sparks[0]!.durationMs = tc.durationMs;

      internals.emitSparks(SHOWCASE_TURRET_X, 340, 1, -Math.PI * 0.5, 0.1, 50, 0x9be5ff, 2, 200);
      expect(
        internals.sparks[0]!.color,
        `sparks slot-0 ${tc.label} must be evicted first`,
      ).toBe(0x9be5ff);
      expect(internals.sparks[0]!.ageMs).toBe(0);
      expect(internals.sparks[1]!.ageMs).toBe(190);
    }

    // 4. HitPopups (capacity 12): non-0 poisoned slot evicted first; all-healthy preserves most-expired eviction
    {
      const { internals } = openShowcase('ashrain');
      for (let i = 0; i < SHOWCASE_MAX_HIT_POPUPS; i += 1) {
        internals.pushHitPopup(SHOWCASE_TURRET_X, 340, `${i + 1}`, i + 1, 0xf8fafc, false, false);
        internals.hitPopups[i]!.ageMs = i === 2 ? 480 : 20;
        internals.hitPopups[i]!.durationMs = 520;
        internals.hitPopups[i]!.spawnOrder = i + 1;
      }
      internals.hitPopups[9]!.durationMs = Number.POSITIVE_INFINITY;

      internals.pushHitPopup(SHOWCASE_TURRET_X, 340, '99', 99, 0xfde047, true, false);
      expect(internals.hitPopups).toHaveLength(SHOWCASE_MAX_HIT_POPUPS);
      expect(internals.hitPopups[9]!.value).toBe(99);
      expect(internals.hitPopups[2]!.ageMs).toBe(480);

      // Now all slots are healthy -> next push evicts most-expired healthy slot 2
      internals.pushHitPopup(SHOWCASE_TURRET_X, 340, '77', 77, 0xfde047, true, false);
      expect(internals.hitPopups[2]!.value).toBe(77);
    }
  });
});
