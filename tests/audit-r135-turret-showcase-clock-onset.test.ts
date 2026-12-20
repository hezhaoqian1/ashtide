import { describe, expect, it } from 'vitest';
import { TURRET_BY_ID } from '../src/data/turrets.ts';
import type { TurretDef } from '../src/data/types.ts';
import {
  SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS,
  SHOWCASE_TURRET_X,
  TurretShowcaseController,
  createTurretShowcaseRenderScratch,
  type ShowcaseAudioCue,
} from '../src/game/turretShowcase.ts';

interface ShowcaseDummyInternal {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  flashAlpha: number;
  hitBrightCooldownMs: number;
  alive: boolean;
}

interface ShowcaseInternals {
  muzzleFlashAlpha: number;
  muzzleBrightCooldownMs: number;
  hitBrightCooldownFloorMs: number;
  ringBrightCooldownMs: number;
  hitBrightBurstThisStep: boolean;
  brightOnsetThisStep: boolean;
  brightClockMs: number;
  brightOnsetTimesMs: Float64Array;
  dummies: ShowcaseDummyInternal[];
  canOpenShowcaseBrightOnset(): boolean;
  recordShowcaseBrightOnset(): void;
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
}

const ONSET_INIT_MS = -10000;
const MAX_SAFE_CLOCK_MS = 1e12;
const REBASE_TARGET_MS = 1e6;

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

describe('R135-3 [P1]: TurretShowcaseController bright clock & partial onset hardening', () => {
  it('fails closed on partial brightOnsetTimesMs corruption (1-of-3 & 2-of-3 slots), fills all 3 slots with now, locks all 3 bright cooldowns to 350ms, blocks direct muzzle/hit/ring flashes, and recovers cleanly after 1150ms', () => {
    const CORRUPTED_ONSETS = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      999_999,
      500.001,
      ONSET_INIT_MS - 1,
      -1e9,
    ] as const;

    const makePatterns = (bad: number): ReadonlyArray<{ readonly label: string; readonly slots: readonly [number, number, number] }> => [
      { label: `slot0=${String(bad)}`, slots: [bad, ONSET_INIT_MS, ONSET_INIT_MS] },
      { label: `slot1=${String(bad)}`, slots: [ONSET_INIT_MS, bad, ONSET_INIT_MS] },
      { label: `slot2=${String(bad)}`, slots: [ONSET_INIT_MS, ONSET_INIT_MS, bad] },
      { label: `slots01=${String(bad)}`, slots: [bad, bad, ONSET_INIT_MS] },
      { label: `mixedValid+bad=${String(bad)}`, slots: [450, bad, ONSET_INIT_MS] },
    ];

    const cues: ShowcaseAudioCue[] = [];

    for (const bad of CORRUPTED_ONSETS) {
      for (const pattern of makePatterns(bad)) {
        // 1. canOpenShowcaseBrightOnset() fails closed & locks all 3 onset slots + all 3 cooldowns
        const ctrl = new TurretShowcaseController();
        ctrl.open('ashrain', 'preview');
        const internals = ctrl as unknown as ShowcaseInternals;
        internals.brightClockMs = 500;
        internals.muzzleBrightCooldownMs = 0;
        internals.hitBrightCooldownFloorMs = 0;
        internals.ringBrightCooldownMs = 0;
        internals.brightOnsetTimesMs[0] = pattern.slots[0];
        internals.brightOnsetTimesMs[1] = pattern.slots[1];
        internals.brightOnsetTimesMs[2] = pattern.slots[2];

        expect(
          internals.canOpenShowcaseBrightOnset(),
          `${pattern.label}: canOpenShowcaseBrightOnset fails closed`,
        ).toBe(false);
        expect(internals.brightClockMs).toBe(500);
        expect(Array.from(internals.brightOnsetTimesMs)).toEqual([500, 500, 500]);
        expect(
          internals.muzzleBrightCooldownMs,
          `${pattern.label}: locks muzzleBrightCooldownMs to 350ms`,
        ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(
          internals.hitBrightCooldownFloorMs,
          `${pattern.label}: locks hitBrightCooldownFloorMs to 350ms`,
        ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(
          internals.ringBrightCooldownMs,
          `${pattern.label}: locks ringBrightCooldownMs to 350ms`,
        ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

        // 2. Clean recovery after 23 x 50ms = 1150ms while closed
        ctrl.close();
        for (let i = 0; i < 22; i += 1) ctrl.decayBrightCooldowns(50);
        expect(
          internals.canOpenShowcaseBrightOnset(),
          `${pattern.label}: still locked at exact 1100ms span boundary`,
        ).toBe(false);
        ctrl.decayBrightCooldowns(50);
        expect(
          internals.canOpenShowcaseBrightOnset(),
          `${pattern.label}: recovers cleanly at 1150ms`,
        ).toBe(true);
        expect(internals.muzzleBrightCooldownMs).toBe(0);
        expect(internals.hitBrightCooldownFloorMs).toBe(0);
        expect(internals.ringBrightCooldownMs).toBe(0);

        // 3. Direct fireShot() with partial onset corruption fails closed <= 0.25 (even if brightOnsetThisStep was true)
        const ctrlFire = new TurretShowcaseController();
        ctrlFire.open('ashrain', 'preview');
        const fireInt = ctrlFire as unknown as ShowcaseInternals;
        fireInt.brightClockMs = 500;
        fireInt.muzzleFlashAlpha = 0;
        fireInt.muzzleBrightCooldownMs = 0;
        fireInt.hitBrightCooldownFloorMs = 0;
        fireInt.ringBrightCooldownMs = 0;
        fireInt.brightOnsetThisStep = true;
        fireInt.brightOnsetTimesMs.set(pattern.slots);
        cues.length = 0;
        fireInt.fireShot(TURRET_BY_ID.ashrain, cues);
        expect(
          fireInt.muzzleFlashAlpha,
          `${pattern.label}: direct fireShot fails closed <= 0.25`,
        ).toBeLessThanOrEqual(0.25);
        expect(fireInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(fireInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(fireInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(Array.from(fireInt.brightOnsetTimesMs)).toEqual([500, 500, 500]);

        // 4. Direct applyHitToDummy() with partial onset corruption fails closed <= 0.22
        //    even when coalescedWithActiveMuzzle (muzzleFlashAlpha === 1) or hitBrightBurstThisStep === true
        const ctrlHit = new TurretShowcaseController();
        ctrlHit.open('ashrain', 'preview');
        const hitInt = ctrlHit as unknown as ShowcaseInternals;
        const dummy = hitInt.dummies[0]!;
        hitInt.brightClockMs = 500;
        hitInt.muzzleFlashAlpha = 1;
        hitInt.hitBrightCooldownFloorMs = 0;
        hitInt.muzzleBrightCooldownMs = 0;
        hitInt.ringBrightCooldownMs = 0;
        hitInt.hitBrightBurstThisStep = true;
        hitInt.brightOnsetThisStep = true;
        dummy.hitBrightCooldownMs = 0;
        dummy.flashAlpha = 0;
        hitInt.brightOnsetTimesMs.set(pattern.slots);
        cues.length = 0;
        hitInt.applyHitToDummy(dummy, 10, 0, dummy.x, dummy.y, 0, -1, 0, false, 0, false, cues);
        expect(
          dummy.flashAlpha,
          `${pattern.label}: direct applyHitToDummy fails closed <= 0.22`,
        ).toBeLessThanOrEqual(0.22);
        expect(hitInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(Array.from(hitInt.brightOnsetTimesMs)).toEqual([500, 500, 500]);

        // 5. Direct pushRing() with partial onset corruption fails closed <= 0.25
        const ctrlRing = new TurretShowcaseController();
        ctrlRing.open('cinderlob', 'preview');
        const ringInt = ctrlRing as unknown as ShowcaseInternals;
        ringInt.brightClockMs = 500;
        ringInt.ringBrightCooldownMs = 0;
        ringInt.muzzleBrightCooldownMs = 0;
        ringInt.hitBrightCooldownFloorMs = 0;
        ringInt.brightOnsetThisStep = true;
        ringInt.brightOnsetTimesMs.set(pattern.slots);
        ringInt.pushRing(SHOWCASE_TURRET_X, 340, 10, 44, 0.95, 0xf58458, 3.0, 260);
        const stRing = ctrlRing.getRenderState();
        expect(stRing.rings).toHaveLength(1);
        expect(
          stRing.rings[0]!.alpha,
          `${pattern.label}: direct pushRing fails closed <= 0.25`,
        ).toBeLessThanOrEqual(0.25);
        expect(ringInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
        expect(Array.from(ringInt.brightOnsetTimesMs)).toEqual([500, 500, 500]);
      }
    }
  });

  it('locks all 3 bright cooldowns to 350ms and skips clock advance/cooldown decay on the heal tick for corrupted brightClockMs, then recovers cleanly post-heal', () => {
    const CORRUPTED_CLOCKS = [
      Number.NaN,
      -50,
      -0.001,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      MAX_SAFE_CLOCK_MS + 1,
      1e20,
    ] as const;

    const cues: ShowcaseAudioCue[] = [];

    for (const badClock of CORRUPTED_CLOCKS) {
      // 1. Direct canOpenShowcaseBrightOnset() heals clock=0, fills all 3 onsets=0, locks all 3 cooldowns=350ms
      const ctrlCheck = new TurretShowcaseController();
      ctrlCheck.open('ashrain', 'preview');
      const checkInt = ctrlCheck as unknown as ShowcaseInternals;
      checkInt.muzzleBrightCooldownMs = 0;
      checkInt.hitBrightCooldownFloorMs = 0;
      checkInt.ringBrightCooldownMs = 0;
      checkInt.brightClockMs = badClock;

      expect(
        checkInt.canOpenShowcaseBrightOnset(),
        `brightClockMs=${String(badClock)}: canOpenShowcaseBrightOnset fails closed`,
      ).toBe(false);
      expect(Object.is(checkInt.brightClockMs, 0)).toBe(true);
      expect(Array.from(checkInt.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      expect(checkInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(checkInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(checkInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 2. Closed heal tick via decayBrightCooldowns(50): does NOT advance clock or drain cooldowns on heal tick
      const ctrlClosed = new TurretShowcaseController();
      ctrlClosed.open('ashrain', 'preview');
      ctrlClosed.close();
      const closedInt = ctrlClosed as unknown as ShowcaseInternals;
      closedInt.muzzleBrightCooldownMs = 0;
      closedInt.hitBrightCooldownFloorMs = 0;
      closedInt.ringBrightCooldownMs = 0;
      closedInt.brightClockMs = badClock;

      ctrlClosed.decayBrightCooldowns(50);
      expect(
        Object.is(closedInt.brightClockMs, 0),
        `brightClockMs=${String(badClock)}: heal tick skips brightClockMs += 50`,
      ).toBe(true);
      expect(Array.from(closedInt.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      expect(
        closedInt.muzzleBrightCooldownMs,
        `brightClockMs=${String(badClock)}: heal tick holds muzzleBrightCooldownMs at 350ms`,
      ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(closedInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(closedInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 6 post-heal ticks (300ms): cooldowns still armed at 50ms
      for (let i = 0; i < 6; i += 1) ctrlClosed.decayBrightCooldowns(50);
      expect(closedInt.brightClockMs).toBe(300);
      expect(closedInt.muzzleBrightCooldownMs).toBe(50);
      expect(closedInt.hitBrightCooldownFloorMs).toBe(50);
      expect(closedInt.ringBrightCooldownMs).toBe(50);
      expect(closedInt.canOpenShowcaseBrightOnset()).toBe(false);

      // 7th post-heal tick (350ms): cooldowns reach 0, onset span still locked
      ctrlClosed.decayBrightCooldowns(50);
      expect(closedInt.brightClockMs).toBe(350);
      expect(closedInt.muzzleBrightCooldownMs).toBe(0);
      expect(closedInt.hitBrightCooldownFloorMs).toBe(0);
      expect(closedInt.ringBrightCooldownMs).toBe(0);
      expect(closedInt.canOpenShowcaseBrightOnset()).toBe(false);

      // 15 more ticks -> 22 post-heal ticks (1100ms exact): still locked
      for (let i = 0; i < 15; i += 1) ctrlClosed.decayBrightCooldowns(50);
      expect(closedInt.brightClockMs).toBe(1100);
      expect(closedInt.canOpenShowcaseBrightOnset()).toBe(false);

      // 23rd post-heal tick (1150ms): cleanly recovered
      ctrlClosed.decayBrightCooldowns(50);
      expect(closedInt.brightClockMs).toBe(1150);
      expect(closedInt.canOpenShowcaseBrightOnset()).toBe(true);

      // Reopen and confirm full-bright muzzle, hit, and ring flashes are restored
      ctrlClosed.open('ashrain', 'preview');
      let sawBrightMuzzle = false;
      for (let tick = 0; tick < 12; tick += 1) {
        ctrlClosed.stepInto(16, cues);
        if (cues.some((c) => c.kind === 'fire') && ctrlClosed.getRenderState().muzzleFlashAlpha >= 0.99) {
          sawBrightMuzzle = true;
          break;
        }
      }
      expect(sawBrightMuzzle, `brightClockMs=${String(badClock)}: full-bright muzzle restored post-heal`).toBe(true);

      // 3. Open heal tick on scheduled fire tick (step 8 @ 128ms): skips clock advance, locks cooldowns, fails closed <= 0.25
      const ctrlOpen = new TurretShowcaseController();
      ctrlOpen.open('ashrain', 'preview');
      const openInt = ctrlOpen as unknown as ShowcaseInternals;
      for (let tick = 0; tick < 7; tick += 1) ctrlOpen.stepInto(16, cues);
      openInt.muzzleBrightCooldownMs = 0;
      openInt.hitBrightCooldownFloorMs = 0;
      openInt.ringBrightCooldownMs = 0;
      openInt.brightClockMs = badClock;

      ctrlOpen.stepInto(16, cues);
      expect(cues.some((c) => c.kind === 'fire')).toBe(true);
      expect(
        Object.is(openInt.brightClockMs, 0),
        `open stepInto heal tick skips brightClockMs += 16 for ${String(badClock)}`,
      ).toBe(true);
      expect(ctrlOpen.getRenderState().muzzleFlashAlpha).toBeLessThanOrEqual(0.25);
      expect(openInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // Subsequent open simulation recovers full-bright flashes within 2500ms without wedging
      let recoveredMuzzle = false;
      let recoveredHit = false;
      for (let tick = 0; tick < 50; tick += 1) {
        ctrlOpen.stepInto(50, cues);
        const st = ctrlOpen.getRenderState();
        if (st.muzzleFlashAlpha >= 0.99) recoveredMuzzle = true;
        if (st.dummies.some((d) => d.flashAlpha >= 0.99)) recoveredHit = true;
      }
      expect(recoveredMuzzle, `open stepInto recovers bright muzzle for ${String(badClock)}`).toBe(true);
      expect(recoveredHit, `open stepInto recovers bright hit for ${String(badClock)}`).toBe(true);
    }

      // 4. Zero/invalid dtMs (0, NaN, -16, +Infinity) also heal corrupted brightClockMs/onsets immediately (closed & open)
    for (const zeroDt of [0, -16, Number.NaN, Number.POSITIVE_INFINITY]) {
      const ctrlZero = new TurretShowcaseController();
      ctrlZero.open('ashrain', 'preview');
      ctrlZero.close();
      const zeroInt = ctrlZero as unknown as ShowcaseInternals;
      zeroInt.brightClockMs = Number.NaN;
      zeroInt.muzzleBrightCooldownMs = 0;
      zeroInt.hitBrightCooldownFloorMs = 0;
      zeroInt.ringBrightCooldownMs = 0;

      ctrlZero.decayBrightCooldowns(zeroDt);
      expect(Object.is(zeroInt.brightClockMs, 0)).toBe(true);
      expect(Array.from(zeroInt.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      expect(zeroInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(zeroInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(zeroInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      const ctrlOpenZero = new TurretShowcaseController();
      ctrlOpenZero.open('ashrain', 'preview');
      const openZeroInt = ctrlOpenZero as unknown as ShowcaseInternals;
      openZeroInt.brightClockMs = 500;
      openZeroInt.brightOnsetTimesMs.set([Number.NaN, ONSET_INIT_MS, ONSET_INIT_MS]);
      openZeroInt.muzzleBrightCooldownMs = 0;
      openZeroInt.hitBrightCooldownFloorMs = 0;
      openZeroInt.ringBrightCooldownMs = 0;

      ctrlOpenZero.stepInto(zeroDt, cues);
      expect(openZeroInt.brightClockMs).toBe(500);
      expect(Array.from(openZeroInt.brightOnsetTimesMs)).toEqual([500, 500, 500]);
      expect(openZeroInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openZeroInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openZeroInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
    }

    // 5. Open stepInto heal tick with partial onset corruption on scheduled fire tick skips clock advance & fails closed <= 0.25
    {
      const ctrlPartialOpen = new TurretShowcaseController();
      ctrlPartialOpen.open('ashrain', 'preview');
      const pInt = ctrlPartialOpen as unknown as ShowcaseInternals;
      for (let tick = 0; tick < 7; tick += 1) ctrlPartialOpen.stepInto(16, cues);
      const clockBeforeHeal = pInt.brightClockMs;
      expect(clockBeforeHeal).toBe(112);
      pInt.muzzleBrightCooldownMs = 0;
      pInt.hitBrightCooldownFloorMs = 0;
      pInt.ringBrightCooldownMs = 0;
      pInt.brightOnsetTimesMs.set([999_999, ONSET_INIT_MS, ONSET_INIT_MS]);

      ctrlPartialOpen.stepInto(16, cues);
      expect(cues.some((c) => c.kind === 'fire')).toBe(true);
      expect(pInt.brightClockMs).toBe(clockBeforeHeal);
      expect(Array.from(pInt.brightOnsetTimesMs)).toEqual([clockBeforeHeal, clockBeforeHeal, clockBeforeHeal]);
      expect(ctrlPartialOpen.getRenderState().muzzleFlashAlpha).toBeLessThanOrEqual(0.25);
      expect(pInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(pInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(pInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
    }
  });

  it('sanitizes corrupted brightClockMs and partial brightOnsetTimesMs inside close() and open() (resetState) so newly spawned dummies inherit 350ms fail-closed lock', () => {
    const cases: ReadonlyArray<{
      readonly label: string;
      readonly corrupt: (internals: ShowcaseInternals) => void;
      readonly expectedClock: number;
    }> = [
      {
        label: 'corrupted brightClockMs=NaN',
        corrupt: (i) => {
          i.brightClockMs = Number.NaN;
        },
        expectedClock: 0,
      },
      {
        label: 'partial brightOnsetTimesMs=[999999, -10000, -10000]',
        corrupt: (i) => {
          i.brightClockMs = 420;
          i.brightOnsetTimesMs.set([999_999, ONSET_INIT_MS, ONSET_INIT_MS]);
        },
        expectedClock: 420,
      },
    ];

    const cues: ShowcaseAudioCue[] = [];
    for (const tc of cases) {
      // 1. close() heals clock/onsets and locks all 3 cooldowns to 350ms
      const ctrlClose = new TurretShowcaseController();
      ctrlClose.open('ashrain', 'preview');
      const closeInt = ctrlClose as unknown as ShowcaseInternals;
      closeInt.muzzleBrightCooldownMs = 0;
      closeInt.hitBrightCooldownFloorMs = 0;
      closeInt.ringBrightCooldownMs = 0;
      tc.corrupt(closeInt);

      ctrlClose.close();
      expect(closeInt.brightClockMs, `${tc.label}: close() heals clock`).toBe(tc.expectedClock);
      expect(Array.from(closeInt.brightOnsetTimesMs)).toEqual([tc.expectedClock, tc.expectedClock, tc.expectedClock]);
      expect(closeInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(closeInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(closeInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);

      // 2. open() heals clock/onsets BEFORE spawning dummies so every dummy starts with hitBrightCooldownMs === 350
      const ctrlOpen = new TurretShowcaseController();
      ctrlOpen.open('ashrain', 'preview');
      const openInt = ctrlOpen as unknown as ShowcaseInternals;
      openInt.muzzleBrightCooldownMs = 0;
      openInt.hitBrightCooldownFloorMs = 0;
      openInt.ringBrightCooldownMs = 0;
      tc.corrupt(openInt);

      ctrlOpen.open('ridgebreaker', 'preview');
      expect(openInt.brightClockMs, `${tc.label}: open() heals clock`).toBe(tc.expectedClock);
      expect(Array.from(openInt.brightOnsetTimesMs)).toEqual([tc.expectedClock, tc.expectedClock, tc.expectedClock]);
      expect(openInt.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openInt.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openInt.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(openInt.dummies.length).toBeGreaterThan(0);
      for (let d = 0; d < openInt.dummies.length; d += 1) {
        expect(
          openInt.dummies[d]!.hitBrightCooldownMs,
          `${tc.label}: reopened dummy[${d}] inherits 350ms fail-closed lock`,
        ).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      }

      // Immediate shot on reopened showcase stays fail-closed <= 0.25
      let peakMuzzle = 0;
      for (let tick = 0; tick < 10; tick += 1) {
        ctrlOpen.stepInto(16, cues);
        if (cues.some((c) => c.kind === 'fire')) {
          peakMuzzle = Math.max(peakMuzzle, ctrlOpen.getRenderState().muzzleFlashAlpha);
        }
      }
      expect(peakMuzzle).toBeGreaterThan(0);
      expect(peakMuzzle).toBeLessThanOrEqual(0.25);
    }
  });

  it('performs lossless 1e9 clock rebase preserving exact now-t deltas, clamping old/cold slots to -10000, normalizing -0 to +0, guarding post-add overflow, and sustaining < 3 Hz across the 1e9 boundary', () => {
    // 1. Exact delta preservation across 1e9 rebase (offset = brightClockMs - 1e6)
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      ctrl.close();
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = 1e9 - 16;
      internals.brightOnsetTimesMs.set([999_999_100, 999_999_500, 999_999_900]);

      ctrl.decayBrightCooldowns(16);
      expect(internals.brightClockMs).toBe(REBASE_TARGET_MS);
      expect(Array.from(internals.brightOnsetTimesMs)).toEqual([999_100, 999_500, 999_900]);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(false);

      // 200ms later: oldest delta is exact 1100ms (still <= 1100 + 1e-6 -> locked)
      for (let i = 0; i < 4; i += 1) ctrl.decayBrightCooldowns(50);
      expect(internals.brightClockMs).toBe(REBASE_TARGET_MS + 200);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(false);

      // +1ms -> oldest delta is 1101ms (> 1100 + 1e-6 -> opens at exact millisecond!)
      ctrl.decayBrightCooldowns(1);
      expect(internals.brightClockMs).toBe(REBASE_TARGET_MS + 201);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(true);
    }

    // 2. Cold-start sentinel (-10000) & ancient timestamps clamp safely to -10000 (no false corruption on next tick)
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      ctrl.close();
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = 1e9 - 10;
      internals.brightOnsetTimesMs.set([ONSET_INIT_MS, 500, 999_999_800]);

      ctrl.decayBrightCooldowns(20);
      expect(internals.brightClockMs).toBe(REBASE_TARGET_MS);
      expect(internals.brightOnsetTimesMs[0]).toBe(ONSET_INIT_MS);
      expect(internals.brightOnsetTimesMs[1]).toBe(ONSET_INIT_MS);
      expect(internals.brightOnsetTimesMs[2]).toBe(999_790);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(true);

      // Next tick must advance cleanly with zero false-positive corruption reset
      ctrl.decayBrightCooldowns(50);
      expect(internals.brightClockMs).toBe(REBASE_TARGET_MS + 50);
      expect(internals.muzzleBrightCooldownMs).toBe(0);
    }

    // 3. -0 normalization on brightClockMs and brightOnsetTimesMs (not treated as corruption)
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = -0;
      internals.brightOnsetTimesMs.set([-0, ONSET_INIT_MS, ONSET_INIT_MS]);
      internals.muzzleBrightCooldownMs = 0;
      internals.hitBrightCooldownFloorMs = 0;
      internals.ringBrightCooldownMs = 0;

      expect(internals.canOpenShowcaseBrightOnset()).toBe(true);
      expect(Object.is(internals.brightClockMs, 0)).toBe(true);
      expect(Object.is(internals.brightOnsetTimesMs[0], 0)).toBe(true);
      expect(internals.muzzleBrightCooldownMs).toBe(0);
      expect(internals.hitBrightCooldownFloorMs).toBe(0);
      expect(internals.ringBrightCooldownMs).toBe(0);
    }

    // 4. Post-add overflow guard (brightClockMs + clampedDtMs > MAX_SAFE_BRIGHT_CLOCK_MS = 1e12) fails closed
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      ctrl.close();
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = MAX_SAFE_CLOCK_MS - 10;
      internals.brightOnsetTimesMs.set([MAX_SAFE_CLOCK_MS - 500, ONSET_INIT_MS, ONSET_INIT_MS]);
      internals.muzzleBrightCooldownMs = 0;
      internals.hitBrightCooldownFloorMs = 0;
      internals.ringBrightCooldownMs = 0;

      ctrl.decayBrightCooldowns(50);
      expect(Object.is(internals.brightClockMs, 0)).toBe(true);
      expect(Array.from(internals.brightOnsetTimesMs)).toEqual([0, 0, 0]);
      expect(internals.muzzleBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(internals.hitBrightCooldownFloorMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(internals.ringBrightCooldownMs).toBe(SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(false);

      // Recovers cleanly after 23 x 50ms = 1150ms
      for (let i = 0; i < 23; i += 1) ctrl.decayBrightCooldowns(50);
      expect(internals.canOpenShowcaseBrightOnset()).toBe(true);
    }

    // 5. Live open showcase crossing 1e9 sustains < 3.0 Hz (<= 3 bright onsets / 1000ms) with zero freeze
    {
      const ctrl = new TurretShowcaseController();
      ctrl.open('ashrain', 'preview');
      const internals = ctrl as unknown as ShowcaseInternals;
      internals.brightClockMs = 1e9 - 200;
      const scratch = createTurretShowcaseRenderScratch();
      const cues: ShowcaseAudioCue[] = [];
      const muzzleOnsetsMs: number[] = [];
      const dummyOnsetsMs: number[] = [];
      const mergedOnsetsMs: number[] = [];
      let prevMuzzleBright = false;
      let prevDummyBright = false;
      let prevAnyBright = false;
      let rebasedObserved = false;

      for (let tick = 1; tick <= 240; tick += 1) {
        ctrl.stepInto(16, cues);
        const st = ctrl.fillRenderState(scratch);
        const wallMs = tick * 16;
        if (internals.brightClockMs >= REBASE_TARGET_MS && internals.brightClockMs < REBASE_TARGET_MS + 10_000) {
          rebasedObserved = true;
        }
        expect(internals.brightClockMs).toBeLessThan(1e9);

        const muzzleBright = st.muzzleFlashAlpha > 0.25;
        const dummyBright = st.dummies.some((d) => d.flashAlpha > 0.22);
        const anyBright = muzzleBright || dummyBright;
        if (muzzleBright && !prevMuzzleBright) muzzleOnsetsMs.push(wallMs);
        if (dummyBright && !prevDummyBright) dummyOnsetsMs.push(wallMs);
        if (anyBright && !prevAnyBright) mergedOnsetsMs.push(wallMs);
        prevMuzzleBright = muzzleBright;
        prevDummyBright = dummyBright;
        prevAnyBright = anyBright;
      }

      expect(rebasedObserved, 'live simulation crossed 1e9 and rebased cleanly to 1e6').toBe(true);
      expect(muzzleOnsetsMs.length).toBeGreaterThanOrEqual(6);
      expect(dummyOnsetsMs.length).toBeGreaterThanOrEqual(4);
      expect(mergedOnsetsMs.length).toBeGreaterThanOrEqual(6);
      expect(maxInAny1000msWindow(muzzleOnsetsMs)).toBeLessThanOrEqual(3);
      expect(maxInAny1000msWindow(dummyOnsetsMs)).toBeLessThanOrEqual(3);
      expect(maxInAny1000msWindow(mergedOnsetsMs)).toBeLessThanOrEqual(3);
    }
  });

  it('preserves exact 7 x 50ms = 350ms recovery for cooldown-only corruption while healthy brightClockMs advances normally', () => {
    const ctrl = new TurretShowcaseController();
    ctrl.open('ashrain', 'preview');
    ctrl.close();
    const internals = ctrl as unknown as ShowcaseInternals;
    internals.brightClockMs = 500;
    internals.brightOnsetTimesMs.set([ONSET_INIT_MS, ONSET_INIT_MS, ONSET_INIT_MS]);
    internals.muzzleBrightCooldownMs = Number.NaN;
    internals.hitBrightCooldownFloorMs = 0;
    internals.ringBrightCooldownMs = 0;

    ctrl.decayBrightCooldowns(50);
    expect(internals.brightClockMs).toBe(550);
    expect(internals.muzzleBrightCooldownMs).toBe(300);

    for (let i = 0; i < 5; i += 1) ctrl.decayBrightCooldowns(50);
    expect(internals.muzzleBrightCooldownMs).toBe(50);
    ctrl.decayBrightCooldowns(50);
    expect(internals.muzzleBrightCooldownMs).toBe(0);
    expect(internals.brightClockMs).toBe(850);
  });
});
