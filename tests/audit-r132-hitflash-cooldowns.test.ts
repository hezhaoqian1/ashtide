import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCESSIBILITY, MAX_SAFE_VISUAL_TIME_MS } from '../src/render/config.ts';
import { HitFlashController } from '../src/render/hitFlash.ts';

// ---------------------------------------------------------------------------
// R132-1 Helpers: HitFlashController Internal State Probe
// ---------------------------------------------------------------------------

const BRIGHT_COOLDOWN_MS = 340;

interface MutableHitFlashInternals {
  clockMs: number;
  lastGlobalBrightBurstMs: number;
  lastOwnBrightBurstMs: number;
  externalBurstLockedAtMs: number;
  currentBurstBrightCount: number;
  brightActiveCount: number;
  readonly lastTriggerMs: Map<string, number>;
  readonly lastBrightFlashMs: Map<string, number>;
}

function asMutableHitFlash(ctrl: HitFlashController): MutableHitFlashInternals {
  return ctrl as unknown as MutableHitFlashInternals;
}

// ===========================================================================
// R132-1 [P1]: HitFlashController Fail-Closed Clock & Burst Timestamp Self-Heal
// ===========================================================================

describe('R132-1 [P1]: HitFlashController fail-closed clock & burst timestamp self-heal', () => {
  const CORRUPT_CLOCK_VALUES: readonly number[] = [
    Number.NaN,
    -10,
    Number.NEGATIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    1e15,
    MAX_SAFE_VISUAL_TIME_MS + 1,
    Number.MAX_VALUE,
  ];

  it('1A. fails closed in trigger() on corrupted clockMs (NaN, -10, ±Infinity, 1e15) and corrupted per-target lastBrightFlashMs, preventing 60 Hz full-white strobe bypass, and recovers cleanly after 340ms', () => {
    for (const badClock of CORRUPT_CLOCK_VALUES) {
      const ctrl = new HitFlashController();
      const intern = asMutableHitFlash(ctrl);
      intern.clockMs = badClock;

      // Non-mutating getters fail closed BEFORE trigger()
      expect(ctrl.globalBrightCooldownRemainingMs, `clock=${badClock} pre-trigger global cd`).toBe(
        BRIGHT_COOLDOWN_MS,
      );
      expect(ctrl.ownBrightCooldownRemainingMs, `clock=${badClock} pre-trigger own cd`).toBe(
        BRIGHT_COOLDOWN_MS,
      );
      expect(ctrl.isBrightBurstActiveThisTick, `clock=${badClock} pre-trigger activeThisTick`).toBe(
        false,
      );
      expect(ctrl.isGlobalBurstLocked, `clock=${badClock} pre-trigger globalLocked`).toBe(true);

      const prevOwnGen = ctrl.brightBurstGeneration;
      const prevGlobalGen = ctrl.globalBrightBurstGeneration;

      // Trigger MUST fail closed (strobe-suppressed), NOT open full-white flash
      ctrl.trigger('target-a', 0.2);
      const st = ctrl.getFlashState('target-a', DEFAULT_ACCESSIBILITY);
      expect(st.active, `clock=${badClock} flash active`).toBe(true);
      expect(st.suppressedStrobe, `clock=${badClock} MUST suppress strobe`).toBe(true);
      expect(st.alpha, `clock=${badClock} suppressed alpha < 0.15`).toBeLessThan(0.15);
      expect(ctrl.brightBurstGeneration, `clock=${badClock} own gen unchanged`).toBe(prevOwnGen);
      expect(ctrl.globalBrightBurstGeneration, `clock=${badClock} global gen unchanged`).toBe(
        prevGlobalGen,
      );
      expect(intern.clockMs, `clock=${badClock} healed to 0`).toBe(0);
      expect(ctrl.globalBrightCooldownRemainingMs, `clock=${badClock} post-trigger global cd`).toBe(
        BRIGHT_COOLDOWN_MS,
      );
      expect(ctrl.ownBrightCooldownRemainingMs, `clock=${badClock} post-trigger own cd`).toBe(
        BRIGHT_COOLDOWN_MS,
      );

      // Still suppressed mid-window (+160ms)
      ctrl.update(160);
      ctrl.trigger('target-b', 0.2);
      expect(
        ctrl.getFlashState('target-b', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        `clock=${badClock} still suppressed at +160ms`,
      ).toBe(true);

      // Clean timed recovery at +340ms total (+180ms more)
      ctrl.update(180);
      expect(ctrl.globalBrightCooldownRemainingMs, `clock=${badClock} drained global`).toBe(0);
      expect(ctrl.ownBrightCooldownRemainingMs, `clock=${badClock} drained own`).toBe(0);
      ctrl.trigger('target-c', 0.2);
      const recovered = ctrl.getFlashState('target-c', DEFAULT_ACCESSIBILITY);
      expect(recovered.suppressedStrobe, `clock=${badClock} recovered bright`).toBe(false);
      expect(recovered.alpha, `clock=${badClock} recovered full alpha`).toBeGreaterThan(0.8);
    }

    // Corrupted per-target lastBrightFlashMs (NaN, +Infinity, > clockMs) fails closed to rapid-repeat suppression
    for (const badTs of [Number.NaN, Number.POSITIVE_INFINITY, 1500] as const) {
      const ctrl = new HitFlashController();
      ctrl.update(1000);
      asMutableHitFlash(ctrl).lastBrightFlashMs.set('repeat-target', badTs);

      ctrl.trigger('repeat-target', 0.2);
      const st = ctrl.getFlashState('repeat-target', DEFAULT_ACCESSIBILITY);
      expect(st.suppressedStrobe, `lastBrightFlashMs=${badTs} MUST suppress rapid repeat`).toBe(
        true,
      );
      expect(st.alpha, `lastBrightFlashMs=${badTs} alpha suppressed`).toBeLessThan(0.15);

      // Clean recovery after 340ms
      ctrl.update(BRIGHT_COOLDOWN_MS);
      ctrl.trigger('repeat-target', 0.2);
      expect(
        ctrl.getFlashState('repeat-target', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        `lastBrightFlashMs=${badTs} recovers after 340ms`,
      ).toBe(false);
    }

    // Legitimate -0 clockMs normalizes cleanly and allows normal bright burst
    const negZeroCtrl = new HitFlashController();
    asMutableHitFlash(negZeroCtrl).clockMs = -0;
    negZeroCtrl.trigger('neg-zero-ok', 0.2);
    expect(negZeroCtrl.getFlashState('neg-zero-ok', DEFAULT_ACCESSIBILITY).suppressedStrobe).toBe(
      false,
    );
    expect(Object.is(asMutableHitFlash(negZeroCtrl).clockMs, 0)).toBe(true);
  });

  it('1B. fails closed in trigger() and getters on corrupted lastGlobalBrightBurstMs, lastOwnBrightBurstMs, and externalBurstLockedAtMs (NaN, +Infinity, > clockMs), while preserving legitimate -Infinity initial sentinel', () => {
    // Baseline: fresh controller has -Infinity sentinels and returns 0 cooldown cleanly
    const fresh = new HitFlashController();
    expect(fresh.globalBrightCooldownRemainingMs).toBe(0);
    expect(fresh.ownBrightCooldownRemainingMs).toBe(0);
    expect(fresh.isGlobalBurstLocked).toBe(false);
    expect(fresh.isBrightBurstActiveThisTick).toBe(false);

    const fields = [
      'lastGlobalBrightBurstMs',
      'lastOwnBrightBurstMs',
      'externalBurstLockedAtMs',
    ] as const;

    for (const field of fields) {
      for (const badVal of [Number.NaN, Number.POSITIVE_INFINITY, 1500] as const) {
        const ctrl = new HitFlashController();
        ctrl.update(500);
        const intern = asMutableHitFlash(ctrl);
        intern[field] = badVal;

        // Getters fail closed BEFORE mutating calls
        expect(
          ctrl.globalBrightCooldownRemainingMs,
          `${field}=${badVal} pre-trigger global cd`,
        ).toBe(BRIGHT_COOLDOWN_MS);
        expect(ctrl.isBrightBurstActiveThisTick, `${field}=${badVal} activeThisTick`).toBe(false);
        expect(ctrl.isGlobalBurstLocked, `${field}=${badVal} globalLocked`).toBe(true);
        if (field === 'lastOwnBrightBurstMs') {
          expect(ctrl.ownBrightCooldownRemainingMs, `${field}=${badVal} own cd`).toBe(
            BRIGHT_COOLDOWN_MS,
          );
        } else {
          expect(
            ctrl.ownBrightCooldownRemainingMs,
            `${field}=${badVal} preserves clean own sentinel`,
          ).toBe(0);
        }

        const prevOwnGen = ctrl.brightBurstGeneration;
        const prevGlobalGen = ctrl.globalBrightBurstGeneration;

        // trigger() MUST suppress strobe instead of falling through to opensNewGlobalBurst = true
        ctrl.trigger('victim', 0.2);
        const st = ctrl.getFlashState('victim', DEFAULT_ACCESSIBILITY);
        expect(st.suppressedStrobe, `${field}=${badVal} trigger MUST suppress strobe`).toBe(true);
        expect(st.alpha, `${field}=${badVal} alpha suppressed`).toBeLessThan(0.15);
        expect(ctrl.brightBurstGeneration, `${field}=${badVal} own gen unchanged`).toBe(prevOwnGen);
        expect(ctrl.globalBrightBurstGeneration, `${field}=${badVal} global gen unchanged`).toBe(
          prevGlobalGen,
        );
        expect(ctrl.globalBrightCooldownRemainingMs, `${field}=${badVal} post-trigger global`).toBe(
          BRIGHT_COOLDOWN_MS,
        );

        // Timed 340ms recovery restores bright eligibility
        ctrl.update(BRIGHT_COOLDOWN_MS);
        expect(ctrl.globalBrightCooldownRemainingMs, `${field}=${badVal} drained global`).toBe(0);
        expect(ctrl.ownBrightCooldownRemainingMs, `${field}=${badVal} drained own`).toBe(0);
        ctrl.trigger('recovered', 0.2);
        expect(
          ctrl.getFlashState('recovered', DEFAULT_ACCESSIBILITY).suppressedStrobe,
          `${field}=${badVal} recovered bright`,
        ).toBe(false);
      }
    }

    // Same-tick co-burst corruption guard: open bright on 'e1', corrupt burst timestamp, retry same-tick 'e2'
    for (const field of fields) {
      const ctrl = new HitFlashController();
      ctrl.trigger('e1', 0.2);
      expect(ctrl.getFlashState('e1', DEFAULT_ACCESSIBILITY).suppressedStrobe).toBe(false);
      asMutableHitFlash(ctrl)[field] = Number.NaN;
      ctrl.trigger('e2', 0.2);
      expect(
        ctrl.getFlashState('e2', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        `same-tick co-burst ${field}=NaN MUST fail closed`,
      ).toBe(true);
    }
  });

  it('1C. update() fails closed with 340ms refractory window on clockMs overflow (1e12 + dt, Number.MAX_VALUE) and corrupted timestamps (even with dt=0 or dt=500), then drains cleanly to 0 after 340ms', () => {
    // 1. Overflow when valid clockMs === MAX_SAFE_VISUAL_TIME_MS (1e12) advances by +16ms
    {
      const ctrl = new HitFlashController();
      const intern = asMutableHitFlash(ctrl);
      intern.clockMs = MAX_SAFE_VISUAL_TIME_MS;
      intern.lastGlobalBrightBurstMs = MAX_SAFE_VISUAL_TIME_MS;
      intern.lastOwnBrightBurstMs = MAX_SAFE_VISUAL_TIME_MS;

      ctrl.update(16);
      expect(intern.clockMs, 'overflow resets clockMs to 0').toBe(0);
      expect(ctrl.globalBrightCooldownRemainingMs, 'overflow locks global to 340ms').toBe(
        BRIGHT_COOLDOWN_MS,
      );
      expect(ctrl.ownBrightCooldownRemainingMs, 'overflow locks own to 340ms').toBe(
        BRIGHT_COOLDOWN_MS,
      );
      expect(ctrl.isGlobalBurstLocked, 'overflow locks global burst').toBe(true);
      expect(ctrl.isBrightBurstActiveThisTick, 'overflow blocks same-tick co-burst').toBe(false);

      ctrl.trigger('during-overflow-refractory', 0.2);
      expect(
        ctrl.getFlashState('during-overflow-refractory', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        'trigger during overflow refractory MUST suppress strobe',
      ).toBe(true);

      // Clean drain after 340ms
      ctrl.update(BRIGHT_COOLDOWN_MS);
      expect(ctrl.globalBrightCooldownRemainingMs, 'overflow drained global').toBe(0);
      expect(ctrl.ownBrightCooldownRemainingMs, 'overflow drained own').toBe(0);
      ctrl.trigger('after-overflow-recovery', 0.2);
      expect(
        ctrl.getFlashState('after-overflow-recovery', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        'bright restored 340ms after overflow',
      ).toBe(false);
    }

    // 2. Corrupted clockMs (Number.MAX_VALUE, NaN, -10, ±Infinity, 1e15) across update(0), update(16), update(500)
    for (const badClock of CORRUPT_CLOCK_VALUES) {
      for (const dt of [0, 16, 500] as const) {
        const ctrl = new HitFlashController();
        ctrl.trigger('active-entry', 0.2);
        const intern = asMutableHitFlash(ctrl);
        intern.clockMs = badClock;

        ctrl.update(dt);
        expect(intern.clockMs, `update(${dt}) badClock=${badClock} healed to 0`).toBe(0);
        expect(
          ctrl.globalBrightCooldownRemainingMs,
          `update(${dt}) badClock=${badClock} holds full 340ms refractory`,
        ).toBe(BRIGHT_COOLDOWN_MS);
        expect(
          ctrl.ownBrightCooldownRemainingMs,
          `update(${dt}) badClock=${badClock} holds full 340ms own refractory`,
        ).toBe(BRIGHT_COOLDOWN_MS);
        if (dt === 500) {
          // Existing active flash entries still advance & expire instead of freezing forever
          expect(ctrl.activeCount, `update(500) badClock=${badClock} expires old entries`).toBe(0);
        }

        // Next valid update(340) drains cleanly to 0
        ctrl.update(BRIGHT_COOLDOWN_MS);
        expect(ctrl.globalBrightCooldownRemainingMs, `update(${dt}) badClock=${badClock} drained`).toBe(
          0,
        );
        expect(ctrl.ownBrightCooldownRemainingMs, `update(${dt}) badClock=${badClock} own drained`).toBe(
          0,
        );
      }
    }

    // 3. Corrupted burst timestamps healed on update(0) and update(500) without immediate drain
    for (const badBurst of [Number.NaN, Number.POSITIVE_INFINITY, 2000] as const) {
      for (const dt of [0, 500] as const) {
        const ctrl = new HitFlashController();
        ctrl.update(500);
        asMutableHitFlash(ctrl).lastGlobalBrightBurstMs = badBurst;
        ctrl.update(dt);
        expect(
          ctrl.globalBrightCooldownRemainingMs,
          `update(${dt}) badBurst=${badBurst} holds full 340ms`,
        ).toBe(BRIGHT_COOLDOWN_MS);
        ctrl.update(BRIGHT_COOLDOWN_MS);
        expect(ctrl.globalBrightCooldownRemainingMs, `update(${dt}) badBurst=${badBurst} drained`).toBe(
          0,
        );
      }
    }
  });

  it('1D. notifyExternalBrightBurst() and reset(true) self-heal corrupted state fail-closed without dropping cross-pool strobe locks, while reset(false) and clean-0 contracts remain intact', () => {
    const scenarios: ReadonlyArray<{
      readonly label: string;
      readonly corrupt: (intern: MutableHitFlashInternals) => void;
      readonly expectOwnLocked: boolean;
    }> = [
      { label: 'clockMs=NaN', corrupt: (i) => { i.clockMs = Number.NaN; }, expectOwnLocked: true },
      { label: 'clockMs=-50', corrupt: (i) => { i.clockMs = -50; }, expectOwnLocked: true },
      { label: 'clockMs=1e15', corrupt: (i) => { i.clockMs = 1e15; }, expectOwnLocked: true },
      {
        label: 'lastGlobalBrightBurstMs=NaN',
        corrupt: (i) => { i.lastGlobalBrightBurstMs = Number.NaN; },
        expectOwnLocked: false,
      },
      {
        label: 'lastGlobalBrightBurstMs=+Inf',
        corrupt: (i) => { i.lastGlobalBrightBurstMs = Number.POSITIVE_INFINITY; },
        expectOwnLocked: false,
      },
      {
        label: 'lastGlobalBrightBurstMs>clockMs',
        corrupt: (i) => { i.lastGlobalBrightBurstMs = i.clockMs + 500; },
        expectOwnLocked: false,
      },
      {
        label: 'lastOwnBrightBurstMs=NaN',
        corrupt: (i) => { i.lastOwnBrightBurstMs = Number.NaN; },
        expectOwnLocked: true,
      },
      {
        label: 'externalBurstLockedAtMs=NaN',
        corrupt: (i) => { i.externalBurstLockedAtMs = Number.NaN; },
        expectOwnLocked: false,
      },
    ];

    for (const sc of scenarios) {
      // notifyExternalBrightBurst across valid (340, 100), co-burst (340, true), and invalid (NaN) inputs
      for (const [callLabel, cd, allowCo] of [
        ['(340, false)', 340, false],
        ['(100, false)', 100, false],
        ['(340, true)', 340, true],
        ['(NaN, false)', Number.NaN, false],
      ] as const) {
        const ctrl = new HitFlashController();
        ctrl.update(400);
        sc.corrupt(asMutableHitFlash(ctrl));

        ctrl.notifyExternalBrightBurst(cd, allowCo);
        expect(
          ctrl.globalBrightCooldownRemainingMs,
          `notify${callLabel} on ${sc.label}: global cd === 340`,
        ).toBe(BRIGHT_COOLDOWN_MS);
        expect(
          ctrl.isGlobalBurstLocked,
          `notify${callLabel} on ${sc.label}: global burst locked`,
        ).toBe(true);
        expect(
          ctrl.isBrightBurstActiveThisTick,
          `notify${callLabel} on ${sc.label}: blocks same-tick co-burst`,
        ).toBe(false);

        ctrl.trigger('blocked-after-notify', 0.2);
        expect(
          ctrl.getFlashState('blocked-after-notify', DEFAULT_ACCESSIBILITY).suppressedStrobe,
          `notify${callLabel} on ${sc.label}: trigger suppressed`,
        ).toBe(true);

        ctrl.update(BRIGHT_COOLDOWN_MS);
        expect(
          ctrl.globalBrightCooldownRemainingMs,
          `notify${callLabel} on ${sc.label}: drained after 340ms`,
        ).toBe(0);
      }

      // reset(true) preserves fail-closed lock
      const ctrlReset = new HitFlashController();
      ctrlReset.update(400);
      sc.corrupt(asMutableHitFlash(ctrlReset));
      ctrlReset.reset(true);
      expect(
        ctrlReset.globalBrightCooldownRemainingMs,
        `reset(true) on ${sc.label}: global cd === 340`,
      ).toBe(BRIGHT_COOLDOWN_MS);
      expect(
        ctrlReset.ownBrightCooldownRemainingMs,
        `reset(true) on ${sc.label}: own cd`,
      ).toBe(sc.expectOwnLocked ? BRIGHT_COOLDOWN_MS : 0);
      expect(ctrlReset.isGlobalBurstLocked, `reset(true) on ${sc.label}: locked`).toBe(true);
      expect(
        ctrlReset.isBrightBurstActiveThisTick,
        `reset(true) on ${sc.label}: blocks same-tick co-burst`,
      ).toBe(false);

      ctrlReset.trigger('blocked-after-reset', 0.2);
      expect(
        ctrlReset.getFlashState('blocked-after-reset', DEFAULT_ACCESSIBILITY).suppressedStrobe,
        `reset(true) on ${sc.label}: trigger suppressed`,
      ).toBe(true);

      ctrlReset.update(BRIGHT_COOLDOWN_MS);
      expect(ctrlReset.globalBrightCooldownRemainingMs, `reset(true) on ${sc.label}: drained`).toBe(
        0,
      );

      // reset(false) & reset('true') still clear cleanly to 0
      const ctrlClear = new HitFlashController();
      ctrlClear.update(400);
      sc.corrupt(asMutableHitFlash(ctrlClear));
      ctrlClear.reset(false);
      expect(ctrlClear.globalBrightCooldownRemainingMs, `reset(false) on ${sc.label}`).toBe(0);
      expect(ctrlClear.ownBrightCooldownRemainingMs, `reset(false) own on ${sc.label}`).toBe(0);

      sc.corrupt(asMutableHitFlash(ctrlClear));
      ctrlClear.reset('true' as unknown as boolean);
      expect(ctrlClear.globalBrightCooldownRemainingMs, `reset('true') on ${sc.label}`).toBe(0);
    }

    // Clean-0 contract: fresh controller + notifyExternalBrightBurst(NaN / 0 / -10) stays 0
    const clean = new HitFlashController();
    for (const badCd of [Number.NaN, 0, -10, Number.POSITIVE_INFINITY] as const) {
      clean.notifyExternalBrightBurst(badCd, false);
      expect(clean.globalBrightCooldownRemainingMs, `clean notify(${badCd}) stays 0`).toBe(0);
    }
  });

  it('1E. purges corrupted/future lastTriggerMs while active (preventing forged isSameFrame re-peak) and heals future lastBrightFlashMs in (oldClockMs, oldClockMs + dt]', () => {
    // 1) Corrupted lastTriggerMs (NaN, +Infinity, clockMs + 16, clockMs + 80) while bright entry is active
    for (const badTriggerTs of [Number.NaN, Number.POSITIVE_INFINITY, 16, 80] as const) {
      const ctrl = new HitFlashController();
      ctrl.trigger('target-a', 0);
      const initial = ctrl.getFlashState('target-a', DEFAULT_ACCESSIBILITY);
      expect(initial.suppressedStrobe).toBe(false);
      expect(initial.alpha).toBeGreaterThan(0.8);

      const intern = asMutableHitFlash(ctrl);
      intern.lastTriggerMs.set('target-a', badTriggerTs);

      // Step 16ms (or up to 80ms for the +80 case) while target-a entry remains active (< 100ms)
      const steps = badTriggerTs === 80 ? 5 : 1;
      for (let i = 0; i < steps; i += 1) {
        ctrl.update(16);
      }
      expect(
        intern.lastTriggerMs.has('target-a'),
        `badTriggerTs=${badTriggerTs}: corrupted lastTriggerMs must be purged during update() even while entry is active`,
      ).toBe(false);

      // Trigger again inside the 340ms strobe window — MUST NOT forge isSameFrame=true / re-peak full white!
      ctrl.trigger('target-a', 0);
      const st = ctrl.getFlashState('target-a', DEFAULT_ACCESSIBILITY);
      expect(st.suppressedStrobe, `badTriggerTs=${badTriggerTs}: repeat trigger must suppress strobe`).toBe(true);
      expect(st.alpha, `badTriggerTs=${badTriggerTs}: repeat trigger alpha must stay suppressed < 0.15`).toBeLessThan(0.15);
    }

    // 2) Corrupted future lastBrightFlashMs in (oldClockMs, oldClockMs + dt] (e.g. 100 at clockMs=0 followed by update(500))
    const ctrlFutureBright = new HitFlashController();
    const internFB = asMutableHitFlash(ctrlFutureBright);
    internFB.lastBrightFlashMs.set('target-b', 100);
    ctrlFutureBright.update(500);
    expect(
      internFB.lastBrightFlashMs.get('target-b'),
      'future lastBrightFlashMs > oldClockMs must heal to new clockMs (500) rather than look expired',
    ).toBe(500);

    ctrlFutureBright.trigger('target-b', 0);
    const stBlocked = ctrlFutureBright.getFlashState('target-b', DEFAULT_ACCESSIBILITY);
    expect(stBlocked.suppressedStrobe, 'trigger immediately after future lastBrightFlashMs heal must fail closed').toBe(true);
    expect(stBlocked.alpha).toBeLessThan(0.15);

    // Clean recovery after 340ms
    ctrlFutureBright.update(BRIGHT_COOLDOWN_MS);
    ctrlFutureBright.trigger('target-b', 0);
    const stRecovered = ctrlFutureBright.getFlashState('target-b', DEFAULT_ACCESSIBILITY);
    expect(stRecovered.suppressedStrobe, 'recovers cleanly after 340ms').toBe(false);
    expect(stRecovered.alpha).toBeGreaterThan(0.5);
  });
});
