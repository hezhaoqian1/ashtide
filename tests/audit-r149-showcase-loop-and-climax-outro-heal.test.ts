import { describe, expect, it } from 'vitest';
import {
  SHOWCASE_AIM_MAX_ANGLE,
  SHOWCASE_AIM_MIN_ANGLE,
  SHOWCASE_LANE_RECT,
  SHOWCASE_MANUAL_AIM_HOLD_MS,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
} from '../src/game/turretShowcase.ts';
import { DEFAULT_ACCESSIBILITY } from '../src/render/config.ts';
import {
  CLIMAX_OUTRO_DAWN_MOTE_COUNT,
  CLIMAX_OUTRO_SETTLEMENT_FADE_MS,
  CLIMAX_OUTRO_TOTAL_MS,
  ClimaxVictoryOutroController,
  type ClimaxVictoryOutroSnapshot,
} from '../src/render/victoryOutro.ts';

interface ShowcaseBurnZoneInternal {
  x: number;
  y: number;
  radius: number;
  burnDps: number;
  remainingMs: number;
  maxTicks: number;
  spawnOrder: number;
}

interface ShowcaseInternals {
  elapsedMs: number;
  fireCooldownMs: number;
  manualAimRemainingMs: number;
  burnTickAccumMs: number;
  venting: boolean;
  heatRatio: number;
  aimAngle: number;
  burnZones: ShowcaseBurnZoneInternal[];
  burnZoneFreePool: ShowcaseBurnZoneInternal[];
  stepBurnZones(dtMs: number, cues: ShowcaseAudioCue[]): void;
}

interface ClimaxOutroInternals {
  elapsedMs: number;
  settlementElapsedMs: number;
  syncSnapshot(flash: number, reducedMotion: boolean): void;
}

const MAX_SHOWCASE_ELAPSED_MS = 1e12;
const MAX_SHOWCASE_FIRE_COOLDOWN_MS = 60_000;
const MORTAR_BURN_TICK_INTERVAL_MS = 250;
const MAX_TRACKED_OUTRO_ELAPSED_MS = CLIMAX_OUTRO_TOTAL_MS + 3_600_000;

function openCinderlobWithActiveBurnZone(): {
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
  return { ctrl, internals, cues };
}

function assertOutroSnapshotFinite(snap: ClimaxVictoryOutroSnapshot): void {
  expect(Number.isFinite(snap.elapsedMs)).toBe(true);
  expect(Number.isFinite(snap.actElapsedMs)).toBe(true);
  expect(Number.isFinite(snap.actProgress)).toBe(true);
  expect(Number.isFinite(snap.totalProgress)).toBe(true);
  expect(Number.isFinite(snap.settlementElapsedMs)).toBe(true);
  expect(Number.isFinite(snap.settlementBackdropAlpha)).toBe(true);
  expect(Number.isFinite(snap.dawnWashAlpha)).toBe(true);
  expect(Number.isFinite(snap.ambientGlowAlpha)).toBe(true);
  expect(Number.isFinite(snap.curtainRetreatProgress)).toBe(true);
  expect(Number.isFinite(snap.curtainBottomY)).toBe(true);
  expect(Number.isFinite(snap.curtainAlpha)).toBe(true);
  expect(Number.isFinite(snap.bannerAlpha)).toBe(true);
  expect(Number.isFinite(snap.crestAlpha)).toBe(true);
  expect(Number.isFinite(snap.banner.alpha)).toBe(true);
  expect(Number.isFinite(snap.banner.slideOffsetY)).toBe(true);
  expect(snap.motes).toHaveLength(CLIMAX_OUTRO_DAWN_MOTE_COUNT);
  for (let i = 0; i < snap.motes.length; i += 1) {
    const mote = snap.motes[i]!;
    expect(Number.isFinite(mote.x)).toBe(true);
    expect(Number.isFinite(mote.y)).toBe(true);
    expect(Number.isFinite(mote.alpha)).toBe(true);
  }
}

describe('R149-1 [P1]: TurretShowcaseController burn-zone loop cap and scalar timer self-healing', () => {
  it('pre-heals corrupted burnTickAccumMs (including +Infinity and 1e12), bounds burn loop iterations, and resumes burn ticks cleanly', () => {
    const badAccumValues = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      -500,
      MORTAR_BURN_TICK_INTERVAL_MS * 4 + 1,
      10_000,
      1e9,
      1e12,
      Number.POSITIVE_INFINITY,
    ] as const;

    for (const badAccum of badAccumValues) {
      const { ctrl, internals, cues } = openCinderlobWithActiveBurnZone();
      internals.burnZones[0]!.remainingMs = 2000;
      internals.burnTickAccumMs = badAccum;

      const t0 = performance.now();
      ctrl.stepInto(16, cues);
      const elapsedWallMs = performance.now() - t0;

      expect(
        elapsedWallMs,
        `burnTickAccumMs=${String(badAccum)} finishes without main-thread spin`,
      ).toBeLessThan(50);
      expect(
        Number.isFinite(internals.burnTickAccumMs),
        `burnTickAccumMs=${String(badAccum)} heals to finite`,
      ).toBe(true);
      expect(internals.burnTickAccumMs).toBeGreaterThanOrEqual(0);
      expect(internals.burnTickAccumMs).toBeLessThan(MORTAR_BURN_TICK_INTERVAL_MS);

      const burnHitsOnHealTick = cues.filter((c) => c.kind === 'hit' && c.isBurn).length;
      expect(
        burnHitsOnHealTick,
        `burnTickAccumMs=${String(badAccum)} does not burst unbounded burn ticks on heal step`,
      ).toBe(0);

      // Resumes ticking normally within 250ms instead of stalling permanently
      let sawBurnHitAfterHeal = false;
      for (let tick = 0; tick < 20; tick += 1) {
        ctrl.stepInto(16, cues);
        if (cues.some((c) => c.kind === 'hit' && c.isBurn)) {
          sawBurnHitAfterHeal = true;
          break;
        }
      }
      expect(
        sawBurnHitAfterHeal,
        `burnTickAccumMs=${String(badAccum)} resumes burn ticks cleanly after heal`,
      ).toBe(true);
    }
  });

  it('preserves legal multi-tick burnTickAccumMs up to 4 ticks while capping direct oversized stepBurnZones dtMs', () => {
    // Legal 2-tick accumulator (500ms <= 1000ms) executes without being wiped
    const legal = openCinderlobWithActiveBurnZone();
    legal.internals.burnZones[0]!.remainingMs = 2000;
    legal.internals.burnTickAccumMs = 500;
    legal.ctrl.stepInto(16, legal.cues);
    expect(legal.internals.burnTickAccumMs).toBeCloseTo(16, 6);
    expect(legal.cues.some((c) => c.kind === 'hit' && c.isBurn)).toBe(true);

    // Legal 4-tick boundary accumulator (1000ms === 4 * 250ms) executes cleanly without wipe
    const maxLegal = openCinderlobWithActiveBurnZone();
    maxLegal.internals.burnZones[0]!.remainingMs = 2000;
    maxLegal.internals.burnTickAccumMs = MORTAR_BURN_TICK_INTERVAL_MS * 4;
    maxLegal.ctrl.stepInto(16, maxLegal.cues);
    expect(maxLegal.internals.burnTickAccumMs).toBeCloseTo(16, 6);
    expect(maxLegal.cues.some((c) => c.kind === 'hit' && c.isBurn)).toBe(true);

    // Direct stepBurnZones with huge dtMs is strictly capped at 4 ticks
    const capped = openCinderlobWithActiveBurnZone();
    const zone = capped.internals.burnZones[0]!;
    zone.remainingMs = 10_000;
    capped.internals.burnTickAccumMs = 0;
    capped.cues.length = 0;
    capped.internals.stepBurnZones(5000, capped.cues);
    expect(Number.isFinite(capped.internals.burnTickAccumMs)).toBe(true);
    expect(capped.internals.burnTickAccumMs).toBeGreaterThanOrEqual(0);
    expect(capped.internals.burnTickAccumMs).toBeLessThan(MORTAR_BURN_TICK_INTERVAL_MS);
    const maxPossibleFourTickHits = 4 * 4;
    const burnHits = capped.cues.filter((c) => c.kind === 'hit' && c.isBurn).length;
    expect(burnHits).toBeGreaterThan(0);
    expect(burnHits).toBeLessThanOrEqual(maxPossibleFourTickHits);
  });

  it('expires and recycles burn zones with non-finite or non-positive remainingMs while keeping healthy zones alive', () => {
    const badRemainingValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      0,
    ] as const;

    for (const badRemaining of badRemainingValues) {
      const { ctrl, internals, cues } = openCinderlobWithActiveBurnZone();
      const scratch = createTurretShowcaseRenderScratch();
      const initialPoolLen = internals.burnZoneFreePool.length;
      internals.burnZones[0]!.remainingMs = badRemaining;

      // Render state never leaks NaN/Infinity even prior to stepInto
      const preSnap = ctrl.fillRenderState(scratch);
      for (const z of preSnap.burnZones) {
        expect(Number.isFinite(z.remainingTicks)).toBe(true);
        expect(z.remainingTicks).toBeGreaterThanOrEqual(0);
      }

      ctrl.stepInto(16, cues);
      expect(
        internals.burnZones.length,
        `zone.remainingMs=${String(badRemaining)} expires immediately`,
      ).toBe(0);
      expect(internals.burnZoneFreePool.length).toBeGreaterThan(initialPoolLen);
      expect(internals.burnTickAccumMs).toBe(0);
    }

    // Paired corrupted + healthy zone: only corrupted zone is removed
    const { ctrl, internals, cues } = openCinderlobWithActiveBurnZone();
    const healthySlot = internals.burnZoneFreePool.pop()!;
    healthySlot.x = internals.burnZones[0]!.x;
    healthySlot.y = internals.burnZones[0]!.y;
    healthySlot.radius = internals.burnZones[0]!.radius;
    healthySlot.burnDps = internals.burnZones[0]!.burnDps;
    healthySlot.remainingMs = 1200;
    healthySlot.maxTicks = 144;
    healthySlot.spawnOrder = 999;
    internals.burnZones[0]!.remainingMs = Number.POSITIVE_INFINITY;
    internals.burnZones.push(healthySlot);

    ctrl.stepInto(16, cues);
    expect(internals.burnZones).toHaveLength(1);
    expect(internals.burnZones[0]).toBe(healthySlot);
    expect(internals.burnZones[0]!.remainingMs).toBeCloseTo(1184, 6);
  });

  it('self-heals corrupted elapsedMs, fireCooldownMs, and manualAimRemainingMs inside stepInto/stepAim', () => {
    const cues: ShowcaseAudioCue[] = [];
    const scratch = createTurretShowcaseRenderScratch();

    // 1. elapsedMs corruption
    const badElapsedValues = [
      Number.NaN,
      Number.NEGATIVE_INFINITY,
      -100,
      Number.POSITIVE_INFINITY,
      MAX_SHOWCASE_ELAPSED_MS + 1,
      1e20,
    ] as const;

    for (const badElapsed of badElapsedValues) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.elapsedMs = badElapsed;

      ctrl.stepInto(16, cues);
      const state = ctrl.fillRenderState(scratch);
      expect(state.elapsedMs, `elapsedMs=${String(badElapsed)} heals to 16`).toBe(16);
      expect(Number.isFinite(state.aimAngle)).toBe(true);
      expect(state.aimAngle).toBeGreaterThanOrEqual(SHOWCASE_AIM_MIN_ANGLE);
      expect(state.aimAngle).toBeLessThanOrEqual(SHOWCASE_AIM_MAX_ANGLE);

      // Zero dt also heals corrupted elapsedMs to +0
      internals.elapsedMs = badElapsed;
      ctrl.stepInto(0, cues);
      expect(Object.is(internals.elapsedMs, 0)).toBe(true);
    }

    // Post-add overflow on elapsedMs wraps cleanly to 0
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.elapsedMs = MAX_SHOWCASE_ELAPSED_MS - 10;
      ctrl.stepInto(50, cues);
      expect(Object.is(internals.elapsedMs, 0)).toBe(true);
    }

    // 2. fireCooldownMs corruption (NaN / +Infinity / >60_000 / negative) heals and restores firing
    const badCooldownValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      MAX_SHOWCASE_FIRE_COOLDOWN_MS + 1,
      1e9,
    ] as const;

    for (const badCd of badCooldownValues) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.fireCooldownMs = badCd;

      ctrl.stepInto(16, cues);
      expect(
        cues.some((c) => c.kind === 'fire'),
        `fireCooldownMs=${String(badCd)} heals to 0 and fires immediately`,
      ).toBe(true);
      expect(Number.isFinite(internals.fireCooldownMs)).toBe(true);
      expect(internals.fireCooldownMs).toBeGreaterThanOrEqual(0);
      expect(internals.fireCooldownMs).toBeLessThanOrEqual(MAX_SHOWCASE_FIRE_COOLDOWN_MS);

      // Venting path also heals corrupted fireCooldownMs to 0 without NaN propagation
      internals.venting = true;
      internals.heatRatio = 0.8;
      internals.fireCooldownMs = badCd;
      ctrl.stepInto(16, cues);
      expect(Object.is(internals.fireCooldownMs, 0)).toBe(true);
    }

    // 3. manualAimRemainingMs corruption releases permanent manual-aim lock so auto-aim resumes
    const badManualAimValues = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -50,
      SHOWCASE_MANUAL_AIM_HOLD_MS + 1,
      1e9,
    ] as const;

    for (const badHold of badManualAimValues) {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 8, SHOWCASE_LANE_RECT.y + 280);
      const lockedAngle = ctrl.getRenderState().aimAngle;
      internals.manualAimRemainingMs = badHold;

      ctrl.stepInto(16, cues);
      expect(
        Object.is(internals.manualAimRemainingMs, 0),
        `manualAimRemainingMs=${String(badHold)} heals to 0`,
      ).toBe(true);
      expect(
        ctrl.getRenderState().aimAngle,
        `manualAimRemainingMs=${String(badHold)} unlocks auto-aim sweep`,
      ).not.toBe(lockedAngle);
    }

    // Legal manualAimRemainingMs at exact max (2400ms) is preserved
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      ctrl.setManualAim(SHOWCASE_LANE_RECT.x + 8, SHOWCASE_LANE_RECT.y + 280);
      const lockedAngle = ctrl.getRenderState().aimAngle;
      expect(internals.manualAimRemainingMs).toBe(SHOWCASE_MANUAL_AIM_HOLD_MS);
      ctrl.stepInto(16, cues);
      expect(internals.manualAimRemainingMs).toBe(SHOWCASE_MANUAL_AIM_HOLD_MS - 16);
      expect(ctrl.getRenderState().aimAngle).toBe(lockedAngle);
    }
  });
});

describe('R149-2 [P1]: ClimaxVictoryOutroController timer self-healing across update, skipToSettlement, and getSnapshot', () => {
  const BAD_OUTRO_TIMERS = [
    Number.NaN,
    Number.NEGATIVE_INFINITY,
    -1,
    -500,
    Number.POSITIVE_INFINITY,
    MAX_TRACKED_OUTRO_ELAPSED_MS + 1,
    1e12,
  ] as const;

  it('self-heals corrupted elapsedMs in update() so Act 1 never stalls and Act 3 never produces NaN settlement', () => {
    for (const badElapsed of BAD_OUTRO_TIMERS) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, DEFAULT_ACCESSIBILITY);
      const internals = ctrl as unknown as ClimaxOutroInternals;
      internals.elapsedMs = badElapsed;

      const snap = ctrl.update(16, DEFAULT_ACCESSIBILITY);
      assertOutroSnapshotFinite(snap);
      expect(snap.elapsedMs, `elapsedMs=${String(badElapsed)} heals to 16`).toBe(16);
      expect(snap.act).toBe('detonation');
      expect(snap.settlementElapsedMs).toBe(0);
      expect(snap.holdingSettlement).toBe(true);

      // Advances cleanly to full-alpha Act 3 settlement
      const settled = ctrl.update(CLIMAX_OUTRO_TOTAL_MS + CLIMAX_OUTRO_SETTLEMENT_FADE_MS, DEFAULT_ACCESSIBILITY);
      assertOutroSnapshotFinite(settled);
      expect(settled.act).toBe('settlement');
      expect(settled.settlementReady).toBe(true);
      expect(settled.settlementBackdropAlpha).toBe(1);
      expect(settled.crestAlpha).toBe(1);
    }
  });

  it('self-heals corrupted settlementElapsedMs in update() without locking settlementBackdropAlpha at 0', () => {
    for (const badSettlement of BAD_OUTRO_TIMERS) {
      const ctrl = new ClimaxVictoryOutroController();
      ctrl.start(true, DEFAULT_ACCESSIBILITY);
      ctrl.update(3600, DEFAULT_ACCESSIBILITY);
      const internals = ctrl as unknown as ClimaxOutroInternals;
      internals.settlementElapsedMs = badSettlement;

      const snap = ctrl.update(16, DEFAULT_ACCESSIBILITY);
      assertOutroSnapshotFinite(snap);
      expect(snap.act).toBe('settlement');
      expect(snap.elapsedMs).toBe(3616);
      expect(snap.settlementElapsedMs).toBe(116);
      expect(snap.settlementBackdropAlpha).toBeGreaterThan(0.5);

      const full = ctrl.update(120, DEFAULT_ACCESSIBILITY);
      assertOutroSnapshotFinite(full);
      expect(full.settlementBackdropAlpha).toBe(1);
      expect(full.crestAlpha).toBe(1);
    }
  });

  it('self-heals corrupted elapsedMs and settlementElapsedMs directly inside skipToSettlement()', () => {
    for (const badTimer of BAD_OUTRO_TIMERS) {
      // Corrupted elapsedMs
      const ctrlA = new ClimaxVictoryOutroController();
      ctrlA.start(true, DEFAULT_ACCESSIBILITY);
      (ctrlA as unknown as ClimaxOutroInternals).elapsedMs = badTimer;
      const snapA = ctrlA.skipToSettlement();
      assertOutroSnapshotFinite(snapA);
      expect(snapA.act).toBe('settlement');
      expect(snapA.elapsedMs).toBe(CLIMAX_OUTRO_TOTAL_MS);
      expect(snapA.settlementElapsedMs).toBe(CLIMAX_OUTRO_SETTLEMENT_FADE_MS);
      expect(snapA.settlementReady).toBe(true);
      expect(snapA.holdingSettlement).toBe(false);
      expect(snapA.settlementBackdropAlpha).toBe(1);
      expect(snapA.crestAlpha).toBe(1);

      // Follow-up update preserves full-alpha settlement
      const nextA = ctrlA.update(16, DEFAULT_ACCESSIBILITY);
      assertOutroSnapshotFinite(nextA);
      expect(nextA.act).toBe('settlement');
      expect(nextA.settlementBackdropAlpha).toBe(1);

      // Corrupted settlementElapsedMs + both corrupted together
      const ctrlB = new ClimaxVictoryOutroController();
      ctrlB.start(true, DEFAULT_ACCESSIBILITY);
      const intB = ctrlB as unknown as ClimaxOutroInternals;
      intB.elapsedMs = badTimer;
      intB.settlementElapsedMs = badTimer;
      const snapB = ctrlB.skipToSettlement();
      assertOutroSnapshotFinite(snapB);
      expect(snapB.act).toBe('settlement');
      expect(snapB.elapsedMs).toBe(CLIMAX_OUTRO_TOTAL_MS);
      expect(snapB.settlementElapsedMs).toBe(CLIMAX_OUTRO_SETTLEMENT_FADE_MS);
      expect(snapB.settlementBackdropAlpha).toBe(1);
      expect(snapB.crestAlpha).toBe(1);
    }

    // Valid post-settlement progress (> 3500ms / > 220ms) is preserved on skipToSettlement()
    const ctrlValid = new ClimaxVictoryOutroController();
    ctrlValid.start(true, DEFAULT_ACCESSIBILITY);
    ctrlValid.update(4000, DEFAULT_ACCESSIBILITY);
    const snapValid = ctrlValid.skipToSettlement();
    assertOutroSnapshotFinite(snapValid);
    expect(snapValid.elapsedMs).toBe(4000);
    expect(snapValid.settlementElapsedMs).toBe(500);
    expect(snapValid.settlementBackdropAlpha).toBe(1);
  });

  it('never emits NaN from getSnapshot() or syncSnapshot() and preserves zero-alloc snapshot/mote identity', () => {
    const ctrl = new ClimaxVictoryOutroController();
    const baseSnap = ctrl.getSnapshot();
    const baseBanner = baseSnap.banner;
    const baseMotes = baseSnap.motes;
    const baseMoteRefs = baseMotes.slice();
    const internals = ctrl as unknown as ClimaxOutroInternals;

    // Active climax with corrupted elapsedMs -> getSnapshot() heals in place
    ctrl.start(true, DEFAULT_ACCESSIBILITY);
    ctrl.update(2000, DEFAULT_ACCESSIBILITY);
    internals.elapsedMs = Number.NaN;
    const healedSnap1 = ctrl.getSnapshot();
    expect(healedSnap1).toBe(baseSnap);
    expect(healedSnap1.banner).toBe(baseBanner);
    expect(healedSnap1.motes).toBe(baseMotes);
    for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
      expect(healedSnap1.motes[i]).toBe(baseMoteRefs[i]);
    }
    assertOutroSnapshotFinite(healedSnap1);
    expect(healedSnap1.elapsedMs).toBe(0);
    expect(healedSnap1.act).toBe('detonation');

    // Direct syncSnapshot() with corrupted settlementElapsedMs -> never emits NaN
    ctrl.update(3600, DEFAULT_ACCESSIBILITY);
    internals.settlementElapsedMs = Number.NaN;
    internals.syncSnapshot(1, false);
    const healedSnap2 = ctrl.getSnapshot();
    expect(healedSnap2).toBe(baseSnap);
    assertOutroSnapshotFinite(healedSnap2);
    expect(healedSnap2.settlementElapsedMs).toBe(0);

    // Idle controller with corrupted timers -> getSnapshot() and update() never emit NaN
    ctrl.reset();
    internals.elapsedMs = Number.NaN;
    internals.settlementElapsedMs = Number.POSITIVE_INFINITY;
    const healedIdle = ctrl.getSnapshot();
    expect(healedIdle).toBe(baseSnap);
    assertOutroSnapshotFinite(healedIdle);
    expect(healedIdle.elapsedMs).toBe(0);
    expect(healedIdle.settlementElapsedMs).toBe(0);
  });
});
