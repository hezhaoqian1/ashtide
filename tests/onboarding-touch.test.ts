import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  ONBOARDING_AIM_GUIDE_AMPLITUDE_PX,
  ONBOARDING_AIM_MOVE_THRESHOLD_PX,
  ONBOARDING_AIM_TIMEOUT_MS,
  ONBOARDING_CONFIRM_DONE_MS,
  ONBOARDING_CONFIRM_STEP_MS,
  ONBOARDING_MAX_PROMPT_CHARS,
  ONBOARDING_NEW_TURRET_TIP_DURATION_MS,
  ONBOARDING_PULSE_HZ,
  ONBOARDING_PULSE_STEADY_ALPHA,
  ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO,
  ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS,
  ONBOARDING_THERMAL_MANUAL_COOL_MIN_RATIO,
  ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO,
  ONBOARDING_THERMAL_RESCUE_DURATION_MS,
  ONBOARDING_THERMAL_RESCUE_MAX_TIDE,
  ONBOARDING_THERMAL_RESCUE_MAX_TRIGGERS,
  ONBOARDING_THROTTLE_TIMEOUT_MS,
  OnboardingFlowController,
  createOnboardingViewScratch,
  getNewTurretTip,
} from '../src/game/onboardingFlow.ts';
import {
  MAX_SUPPRESSED_POINTERS,
  SHOWCASE_SWIPE_BAND_RECT,
  SHOWCASE_SWIPE_MIN_DOMINANCE_RATIO,
  SHOWCASE_SWIPE_MIN_DX_PX,
  TOUCH_AIM_MAX_X,
  TOUCH_AIM_MAX_Y,
  TOUCH_AIM_MIN_X,
  TOUCH_AIM_MIN_Y,
  TOUCH_AIM_OFFSET_Y,
  TOUCH_ARMORY_PILL_HIT_RECT,
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_BOTTOM_BAR_PILL_SLOP_Y,
  TOUCH_BOTTOM_BAR_TOP_Y,
  TOUCH_COOL_PAD_HIT_RECT,
  TOUCH_COOL_PAD_RECT,
  TOUCH_COOL_PAD_SLOP_X,
  TOUCH_COOL_PAD_SLOP_Y,
  TOUCH_MODE_MOUSE_EXIT_QUIET_MS,
  TOUCH_PILL_SLOP_X,
  TOUCH_SLOP_PX,
  TOUCH_UPGRADE_TAP_MAX_MOVE_PX,
  TouchInputTracker,
  computeThrottleCycleDelta,
  computeTouchAimPoint,
  createTouchAimFingerScratch,
  createTouchPointerMoveScratch,
  detectInitialTouchMode,
  getTouchThrottleBadgeHitRect,
  getTouchThrottleHitRects,
  hitTestRectWithSlop,
  hitTestTouchArmoryPill,
  hitTestTouchBottomBarPills,
  hitTestTouchCoolPad,
  hitTestTouchShowcaseSwipeBand,
  hitTestTouchThrottleBadge,
  hitTestTouchThrottleControl,
  isInBottomBarBand,
  isTouchTapWithinThreshold,
  resolveShowcaseHorizontalSwipe,
} from '../src/game/touchControls.ts';
import {
  SHOWCASE_NEXT_BTN,
  SHOWCASE_PREV_BTN,
  SHOWCASE_ROSTER_STRIP_RECT,
  SHOWCASE_STAT_BAR_AREA,
} from '../src/game/armoryShowcaseRenderer.ts';
import {
  SHOWCASE_CLOSE_BTN,
  SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN,
  SHOWCASE_MODAL_RECT,
} from '../src/game/turretShowcase.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../src/render/throttleRedline.ts';
import { computeViewportScale } from '../src/render/viewportScale.ts';
import {
  ONBOARDING_TOUCH_COLORS,
  drawTouchCoolPad,
  DEFAULT_THROTTLE_HIGHLIGHT_RECT,
  ONBOARDING_BANNER_RECT,
  ONBOARDING_ROAD_HINT_RECT,
  drawOnboardingCue,
  getOnboardingStepBadgeRect,
} from '../src/game/onboardingTouchRenderer.ts';
import type { GraphicsLike } from '../src/render/turretVisuals.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../src/sim/constants.ts';

describe('OnboardingFlowController', () => {
  it('completes the full 3-step happy path with patches, confirmation toasts, and adaptive micro-copy', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    expect(ctrl.getStep()).toBe('aim');
    expect(ctrl.isCompleted()).toBe(false);

    // Step 1: Aim view state (desktop vs touch, <= 22 chars)
    const aimDesktop = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const aimTouch = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(aimDesktop.active).toBe(true);
    expect(aimDesktop.bannerVisible).toBe(true);
    expect(aimDesktop.cueTarget).toBe('road_aim');
    expect(aimDesktop.stepTag).toBe('1/3');
    expect(aimDesktop.promptText).not.toBe(aimTouch.promptText);
    expect(aimDesktop.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(aimTouch.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(Math.abs(aimDesktop.aimGuideOffset)).toBeLessThanOrEqual(
      ONBOARDING_AIM_GUIDE_AMPLITUDE_PX,
    );
    expect(aimDesktop.aimGuideOffset).not.toBe(0);

    // Move aim < 48px + hit should NOT complete Step 1 yet
    expect(ctrl.recordAimMove(270, 500)).toBeNull();
    expect(ctrl.recordAimMove(290, 500)).toBeNull(); // 20px
    expect(ctrl.recordHit()).toBeNull();
    expect(ctrl.getStep()).toBe('aim');

    // Move another 30px (total 50px >= 48px) completes Step 1 immediately
    const patch1 = ctrl.recordAimMove(320, 500);
    expect(patch1).toEqual({ aimed: true });
    expect(ctrl.consumePendingPatch()).toEqual({ aimed: true });
    expect(ctrl.consumePendingPatch()).toBeNull();
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    expect(ctrl.getStep()).toBe('throttle_redline');

    // Step 1 completion toast is visible for 1100ms alongside Step 2 prompt
    const throttleDesktop = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const throttleTouch = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(throttleDesktop.bannerVisible).toBe(true);
    expect(throttleDesktop.cueTarget).toBe('throttle_bar');
    expect(throttleDesktop.stepTag).toBe('2/3');
    expect(throttleDesktop.confirmText).toBe('✓ 瞄准就绪');
    expect(throttleDesktop.confirmAlpha).toBe(1);
    expect(throttleDesktop.aimGuideOffset).toBe(0);
    expect(throttleDesktop.promptText).not.toBe(throttleTouch.promptText);
    expect(throttleDesktop.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(throttleTouch.promptText).toBe('轻点档位或-/+换档 · 红线 +45%伤');
    expect(throttleTouch.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(throttleTouch.promptText).toContain('档位');
    expect(throttleTouch.promptText).toContain('-/+');

    // Toast fades out cleanly after ONBOARDING_CONFIRM_STEP_MS
    ctrl.step(ONBOARDING_CONFIRM_STEP_MS, 'combat');
    const afterToast = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1600,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(afterToast.confirmAlpha).toBe(0);
    expect(afterToast.confirmText).toBe('');

    // Step 2: Throttle change completes Step 2
    const patch2 = ctrl.recordThrottleChange();
    expect(patch2).toEqual({ shiftedThrottle: true });
    expect(ctrl.consumePendingPatch()).toEqual({ shiftedThrottle: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    expect(ctrl.getStep()).toBe('pick_card');

    // Step 3 during combat stays out of the player's way while confirmation fades
    const waitCombat = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 2000,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(waitCombat.bannerVisible).toBe(false);
    expect(waitCombat.cueTarget).toBe('none');
    expect(waitCombat.promptText).toBe('');
    expect(waitCombat.stepTag).toBe('');
    expect(waitCombat.pulseAlpha).toBe(0);
    expect(waitCombat.confirmText).toBe('✓ 控温掌握');
    expect(waitCombat.confirmAlpha).toBe(1);

    ctrl.step(ONBOARDING_CONFIRM_STEP_MS, 'intermission');

    // Step 3 activates cleanly when phase enters 'upgrade'
    const upgradeDesktop = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: false,
      visualTimeMs: 3200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const upgradeTouch = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: true,
      visualTimeMs: 3200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(upgradeDesktop.active).toBe(true);
    expect(upgradeDesktop.bannerVisible).toBe(true);
    expect(upgradeDesktop.cueTarget).toBe('upgrade_cards');
    expect(upgradeDesktop.stepTag).toBe('3/3');
    expect(upgradeDesktop.promptText).not.toBe(upgradeTouch.promptText);
    expect(upgradeDesktop.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(upgradeTouch.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);

    // Picking a card completes onboarding
    const patch3 = ctrl.recordCardPicked();
    expect(patch3).toEqual({ pickedCard: true, completed: true });
    expect(ctrl.consumePendingPatch()).toEqual({ pickedCard: true, completed: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    expect(ctrl.isCompleted()).toBe(true);
    expect(ctrl.getStep()).toBe('done');
    expect(ctrl.getProgressSnapshot()).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });

    // Final confirmation toast displays for 1200ms then controller becomes fully inactive
    const doneToast = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 3500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(doneToast.active).toBe(true);
    expect(doneToast.bannerVisible).toBe(false);
    expect(doneToast.confirmText).toBe('✓ 上手完成');
    expect(doneToast.confirmAlpha).toBe(1);

    ctrl.step(ONBOARDING_CONFIRM_DONE_MS - 100, 'combat');
    const fadingToast = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 4600,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(fadingToast.confirmAlpha).toBeGreaterThan(0);
    expect(fadingToast.confirmAlpha).toBeLessThan(1);

    ctrl.step(200, 'combat');
    const finished = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 4800,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(finished.active).toBe(false);
    expect(finished.bannerVisible).toBe(false);
    expect(finished.confirmAlpha).toBe(0);
    expect(finished.confirmText).toBe('');
    expect(finished.pulseAlpha).toBe(0);
  });

  it('remembers early throttle shift during Step 1 and skips Step 2 seamlessly', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    expect(ctrl.getStep()).toBe('aim');

    // Player shifts throttle while still on Step 1: marks shiftedThrottle silently without stealing focus from Step 1
    const earlyPatch = ctrl.recordThrottleChange();
    expect(earlyPatch).toEqual({ shiftedThrottle: true });
    expect(ctrl.getStep()).toBe('aim');
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const stillAimView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 300,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(stillAimView.confirmText).toBe('');
    expect(stillAimView.confirmAlpha).toBe(0);

    // Complete Step 1 via aim movement + kill
    ctrl.recordAimMove(100, 400);
    ctrl.recordAimMove(100 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    const aimPatch = ctrl.recordKills(1);
    expect(aimPatch).toEqual({ aimed: true });

    // Skips 'throttle_redline' directly to 'pick_card'
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.consumePendingPatch()).toEqual({ aimed: true, shiftedThrottle: true });
  });

  it('completes Step 2 when entering redline zone without explicit throttle button press', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });

    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.recordRedlineEntered()).toEqual({ shiftedThrottle: true });
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    const redlineToastView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 600,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(redlineToastView.confirmText).toBe('✓ 控温掌握');
    expect(redlineToastView.confirmAlpha).toBe(1);
    // Second redline trigger is a no-op
    expect(ctrl.recordRedlineEntered()).toBeNull();

    // When pickedCard is already done, both recordThrottleChange() and recordRedlineEntered() finish with '✓ 上手完成'
    for (const trigger of ['throttle', 'redline'] as const) {
      const lastStepCtrl = new OnboardingFlowController({
        initialProgress: {
          completed: false,
          aimed: true,
          shiftedThrottle: false,
          pickedCard: true,
        },
      });
      const patch =
        trigger === 'throttle'
          ? lastStepCtrl.recordThrottleChange()
          : lastStepCtrl.recordRedlineEntered();
      expect(patch).toEqual({ shiftedThrottle: true, completed: true });
      expect(lastStepCtrl.isCompleted()).toBe(true);
      expect(lastStepCtrl.getStep()).toBe('done');
      expect(lastStepCtrl.consumeStepCompletedCue()).toBe(true);
      const doneToast = lastStepCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 800,
        flashEnabled: true,
        flashIntensity: 1,
      });
      expect(doneToast.confirmText).toBe('✓ 上手完成');
      expect(doneToast.confirmAlpha).toBe(1);
    }
  });

  it('never soft-locks: timeout fallbacks advance both Step 1 (9s) and Step 2 (16s)', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    // Non-combat phase does not tick Step 1 timeout
    expect(ctrl.step(ONBOARDING_AIM_TIMEOUT_MS, 'victory')).toBe(false);
    expect(ctrl.getStep()).toBe('aim');

    // Step 1 times out at 9000ms of combat (silent fallback without false celebratory toast/cue)
    expect(ctrl.step(ONBOARDING_AIM_TIMEOUT_MS - 100, 'combat')).toBe(false);
    expect(ctrl.getStep()).toBe('aim');
    expect(ctrl.step(100, 'combat')).toBe(true);
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.consumePendingPatch()).toEqual({ aimed: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(false);

    // Step 2 pauses during intermission/boss_intro and times out strictly after 16000ms of combat
    const halfThrottleTimeout = Math.floor(ONBOARDING_THROTTLE_TIMEOUT_MS / 2);
    expect(ctrl.step(halfThrottleTimeout, 'combat')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS, 'intermission')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS, 'boss_intro')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - halfThrottleTimeout - 100, 'combat')).toBe(
      false,
    );
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.step(100, 'combat')).toBe(true);
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.consumePendingPatch()).toEqual({ shiftedThrottle: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const timeoutThrottleToast = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(timeoutThrottleToast.confirmText).toBe('');
    expect(timeoutThrottleToast.confirmAlpha).toBe(0);

    // NaN / negative dtMs are safely ignored
    expect(ctrl.step(Number.NaN, 'combat')).toBe(false);
    expect(ctrl.step(-500, 'combat')).toBe(false);
  });

  it('shows upgrade card cue if upgrade phase arrives early, resumes unfinished throttle/aim on Tide 2, and preserves progress across resetForNewRun', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    // Partial aim progress before run reset
    ctrl.recordAimMove(200, 500);
    ctrl.recordAimMove(230, 500); // 30px < 48px
    ctrl.resetForNewRun();

    // After reset, previous 30px travel was cleared so moving 25px + hit does not complete Step 1
    ctrl.recordAimMove(200, 500);
    ctrl.recordAimMove(225, 500);
    expect(ctrl.recordHit()).toBeNull();
    expect(ctrl.getStep()).toBe('aim');

    // Complete Step 1 (aim), advance to Step 2 (throttle_redline), and spend 6s in Tide 1 combat
    ctrl.recordAimMove(260, 500); // +35px => 60px >= 48px
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    ctrl.consumePendingPatch();
    ctrl.step(6000, 'combat');

    // Tide 1 clears (~10s total) before the 16s throttle timeout -> enters upgrade phase early!
    // Cue must switch cleanly to upgrade_cards with consistent step === 'pick_card'.
    const earlyUpgrade = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: true,
      visualTimeMs: 400,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(earlyUpgrade.bannerVisible).toBe(true);
    expect(earlyUpgrade.step).toBe('pick_card');
    expect(earlyUpgrade.cueTarget).toBe('upgrade_cards');
    expect(earlyUpgrade.stepTag).toBe('3/3');

    // Picking a Tide 1 card early marks pickedCard without throwing away the unfinished throttle lesson
    expect(ctrl.recordCardPicked()).toEqual({ pickedCard: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    expect(ctrl.isCompleted()).toBe(false);
    expect(ctrl.getStep()).toBe('throttle_redline');

    // A second upgrade screen later stays completely out of the way because pickedCard is already done
    const secondUpgrade = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: true,
      visualTimeMs: 800,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(secondUpgrade.bannerVisible).toBe(false);
    expect(secondUpgrade.cueTarget).toBe('none');

    // Tide 2 resumes Step 2 from preserved elapsed time (only 10s left of the 16s timeout)
    // Timeout fallback completes onboarding silently without emitting a false celebratory toast/cue
    expect(ctrl.step(9900, 'combat')).toBe(false);
    expect(ctrl.step(100, 'combat')).toBe(true);
    expect(ctrl.isCompleted()).toBe(true);
    expect(ctrl.getStep()).toBe('done');
    expect(ctrl.consumePendingPatch()).toEqual({
      pickedCard: true,
      shiftedThrottle: true,
      completed: true,
    });
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const doneView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 1200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(doneView.confirmText).toBe('');
    expect(doneView.confirmAlpha).toBe(0);
    expect(doneView.active).toBe(false);

    // Regression: Step 2 timeout firing while an earlier real '✓ 选卡就绪' toast & cue are still active
    // must NOT clobber the legitimate prior toast or swallow the unconsumed cue, nor emit '✓ 控温掌握'/'✓ 上手完成'
    const preserveCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    preserveCtrl.step(15500, 'combat');
    expect(preserveCtrl.recordCardPicked()).toEqual({ pickedCard: true });
    // Intentionally leave stepCompletedCue unconsumed; advance 500ms so Step 2 times out while '✓ 选卡就绪' still has 600ms left
    expect(preserveCtrl.step(500, 'combat')).toBe(true);
    expect(preserveCtrl.isCompleted()).toBe(true);
    expect(preserveCtrl.getStep()).toBe('done');
    expect(preserveCtrl.consumeStepCompletedCue()).toBe(true);
    const preservedView = preserveCtrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(preservedView.confirmText).toBe('✓ 选卡就绪');
    expect(preservedView.confirmAlpha).toBeGreaterThan(0);
    expect(preservedView.bannerVisible).toBe(false);
    expect(preservedView.step).toBe('done');
    expect(preservedView.active).toBe(true); // stays active solely while prior toast fades
    preserveCtrl.step(650, 'combat');
    const fadedView = preserveCtrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 1150,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(fadedView.confirmAlpha).toBe(0);
    expect(fadedView.active).toBe(false);

    // Also verify completing 'aim' last (when throttle & card were already done) emits '✓ 上手完成'
    const aimLastCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: false,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    expect(aimLastCtrl.getStep()).toBe('aim');
    aimLastCtrl.recordAimMove(200, 400);
    aimLastCtrl.recordAimMove(260, 400);
    expect(aimLastCtrl.recordHit()).toEqual({ aimed: true, completed: true });
    expect(aimLastCtrl.getStep()).toBe('done');
    const aimDoneView = aimLastCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(aimDoneView.confirmText).toBe('✓ 上手完成');
    expect(aimDoneView.confirmAlpha).toBe(1);
  });

  it('stays completely inactive for returning players (completed: true) and disabled/stress mode', () => {
    const returning = new OnboardingFlowController({
      initialProgress: {
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    const stressDisabled = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: true,
    });

    for (const ctrl of [returning, stressDisabled]) {
      expect(ctrl.getStep()).toBe('done');
      expect(ctrl.step(20_000, 'combat')).toBe(false);
      expect(ctrl.recordAimMove(100, 300)).toBeNull();
      expect(ctrl.recordAimMove(300, 300)).toBeNull();
      expect(ctrl.recordHit()).toBeNull();
      expect(ctrl.recordThrottleChange()).toBeNull();
      expect(ctrl.recordCardPicked()).toBeNull();
      expect(ctrl.consumePendingPatch()).toBeNull();

      for (const phase of ['combat', 'upgrade', 'victory'] as const) {
        const view = ctrl.getViewState({
          phase,
          isTouchMode: true,
          visualTimeMs: 1234,
          flashEnabled: true,
          flashIntensity: 1,
        });
        expect(view.active).toBe(false);
        expect(view.bannerVisible).toBe(false);
        expect(view.cueTarget).toBe('none');
        expect(view.promptText).toBe('');
        expect(view.pulseAlpha).toBe(0);
        expect(view.confirmAlpha).toBe(0);
        expect(view.aimGuideOffset).toBe(0);
      }
    }
  });

  it('enforces WCAG 2.3.1 safe pulse rate (<2Hz), steady flash-OFF value, and 0% <= 50% <= 100% monotonicity', () => {
    expect(ONBOARDING_PULSE_HZ).toBe(1.5);
    expect(ONBOARDING_PULSE_HZ).toBeLessThan(2.0);

    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    const scratch = createOnboardingViewScratch();
    const samplesMs = [0, 83, 166, 250, 333, 500, 667, 750, 917, 1000, 1333];

    for (const t of samplesMs) {
      const flashOff = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: t,
        flashEnabled: false,
        flashIntensity: 1,
      });
      const intensity0 = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: t,
        flashEnabled: true,
        flashIntensity: 0,
      });
      const intensity50 = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: t,
        flashEnabled: true,
        flashIntensity: 0.5,
      });
      const intensity100 = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: t,
        flashEnabled: true,
        flashIntensity: 1,
      });

      // Flash OFF and 0% produce steady non-zero pulseAlpha and zero aimGuideOffset
      expect(flashOff.pulseAlpha).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
      expect(intensity0.pulseAlpha).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
      expect(flashOff.pulseAlpha).toBeGreaterThan(0);
      expect(flashOff.aimGuideOffset).toBe(0);
      expect(intensity0.aimGuideOffset).toBe(0);

      // Strict monotonicity: 0% <= 50% <= 100%
      expect(intensity0.pulseAlpha).toBeLessThanOrEqual(intensity50.pulseAlpha);
      expect(intensity50.pulseAlpha).toBeLessThanOrEqual(intensity100.pulseAlpha);
      expect(intensity100.pulseAlpha).toBeLessThanOrEqual(1);

      // Bounds & monotonicity check on aimGuideOffset (|0%| <= |50%| <= |100%|)
      expect(Math.abs(intensity0.aimGuideOffset)).toBeLessThanOrEqual(
        Math.abs(intensity50.aimGuideOffset),
      );
      expect(Math.abs(intensity50.aimGuideOffset)).toBeLessThanOrEqual(
        Math.abs(intensity100.aimGuideOffset),
      );
      expect(Math.abs(intensity100.aimGuideOffset)).toBeLessThanOrEqual(
        ONBOARDING_AIM_GUIDE_AMPLITUDE_PX,
      );

      // Non-finite flashIntensity (-Infinity -> 0, NaN -> 1) stays finite and monotonic
      const negInf = ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: t,
        flashEnabled: true,
        flashIntensity: Number.NEGATIVE_INFINITY,
      });
      expect(negInf.pulseAlpha).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
      expect(negInf.aimGuideOffset).toBe(0);

      // Optional scratch reuse writes in-place without allocating
      const reused = ctrl.getViewState(
        {
          phase: 'combat',
          isTouchMode: false,
          visualTimeMs: t,
          flashEnabled: true,
          flashIntensity: 1,
        },
        scratch,
      );
      expect(reused).toBe(scratch);
      expect(reused.pulseAlpha).toBe(intensity100.pulseAlpha);
    }
  });

  it('handles recordRunEnded cleanly: keeps pick_card pending after real run if no card picked yet, and graduates cleanly if card was picked', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });

    // Early death on Tide 1 keeps throttle_redline pending cleanly
    expect(ctrl.recordRunEnded({ finalTide: 1, kills: 4 })).toBeNull();
    expect(ctrl.getStep()).toBe('throttle_redline');

    // Run reaching Tide 2 or 10+ kills graduates basic steps and keeps only pick_card pending
    const patch = ctrl.recordRunEnded({ finalTide: 2, kills: 12 });
    expect(patch).toEqual({ shiftedThrottle: true });
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.isCompleted()).toBe(false);

    // Hides banner on victory/defeat overlays
    const defeatView = ctrl.getViewState({
      phase: 'defeat',
      isTouchMode: false,
      visualTimeMs: 1000,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(defeatView.bannerVisible).toBe(false);
    expect(defeatView.cueTarget).toBe('none');

    // If a player picked a card early on Tide 1 and then ended the run before finishing throttle,
    // recordRunEnded completes onboarding with a fully consistent snapshot.
    const earlyCardCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    expect(earlyCardCtrl.recordCardPicked()).toEqual({ pickedCard: true });
    expect(earlyCardCtrl.isCompleted()).toBe(false);
    expect(earlyCardCtrl.recordRunEnded({ finalTide: 2, kills: 18 })).toEqual({
      shiftedThrottle: true,
      completed: true,
    });
    expect(earlyCardCtrl.isCompleted()).toBe(true);
    expect(earlyCardCtrl.getStep()).toBe('done');
    expect(earlyCardCtrl.getProgressSnapshot()).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
  });

  it('[Audit db13d24d P1-1/P1-2/P2-3/P2-4] clears confirm toast on run end & defeat/victory, preserves manualCoolHoldMs on zero/NaN dt, resets thermal episode on low-heat unlock, and rejects non-integer tides', () => {
    // 1. [db13d24d P1-1] recordRunEnded clears confirm toast & stepCompletedCue (even when completed===true),
    // and getViewState suppresses confirm toast on defeat/victory so stale toasts never bleed into settlement or next run
    const toastCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(toastCtrl.recordCardPicked()).toEqual({ pickedCard: true, completed: true });
    expect(toastCtrl.isCompleted()).toBe(true);
    expect(
      toastCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 100,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmAlpha,
    ).toBeGreaterThan(0);

    // Even before recordRunEnded(), defeat/victory phase must never surface a lingering combat confirm toast
    const defeatPreEnd = toastCtrl.getViewState({
      phase: 'defeat',
      isTouchMode: false,
      visualTimeMs: 120,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(defeatPreEnd.confirmAlpha).toBe(0);
    expect(defeatPreEnd.confirmText).toBe('');
    const victoryPreEnd = toastCtrl.getViewState({
      phase: 'victory',
      isTouchMode: false,
      visualTimeMs: 120,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(victoryPreEnd.confirmAlpha).toBe(0);
    expect(victoryPreEnd.confirmText).toBe('');

    // recordRunEnded() clears confirmRemainingMs & stepCompletedCue even when completed===true
    toastCtrl.recordRunEnded({ finalTide: 1, kills: 10 });
    expect(toastCtrl.consumeStepCompletedCue()).toBe(false);
    const nextRunCombatView = toastCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 140,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(nextRunCombatView.confirmAlpha).toBe(0);
    expect(nextRunCombatView.confirmText).toBe('');

    // [Audit af9da76f P2] resetForNewRun() must also clear pending stepCompletedCue on mid-run restart
    const restartCueCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(restartCueCtrl.recordCardPicked()).toEqual({ pickedCard: true, completed: true });
    restartCueCtrl.resetForNewRun();
    expect(restartCueCtrl.consumeStepCompletedCue()).toBe(false);

    // 2. [db13d24d P1-2] recordManualCoolHold with dtMs <= 0 or NaN during combat must NOT reset accumulated hold progress
    const holdCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    holdCtrl.recordCardPicked();
    expect(holdCtrl.recordManualCoolHold(180, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(0, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(-16, 0.8, false, 'combat')).toBe(false);
    expect(holdCtrl.recordManualCoolHold(Number.NaN, 0.8, false, 'combat')).toBe(false);
    // 180 + 80 = 260 >= ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS (250) -> resolves cleanly
    expect(holdCtrl.recordManualCoolHold(80, 0.8, false, 'combat')).toBe(true);

    // 3. [db13d24d P2-3] overheat_lock unlocking directly into low heat (< 0.70) resets thermalRescueEpisodeActive immediately
    const unlockCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    unlockCtrl.recordCardPicked();
    expect(unlockCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(unlockCtrl.isThermalRescueActive()).toBe(true);
    // Unlock straight to 0.35 (< THERMAL_RESCUE_EPISODE_RESET_RATIO = 0.7) -> episode must reset on the same frame
    expect(unlockCtrl.recordThermalState(2, 0.35, false, 2, 'combat')).toBe(false);
    expect(unlockCtrl.isThermalRescueActive()).toBe(false);
    // Immediate re-spike on the very next frame must re-trigger thermal rescue (2nd of 2 max triggers)
    expect(unlockCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(unlockCtrl.isThermalRescueActive()).toBe(true);

    // 3b. [Audit 0b6aa45f Finding 4] Tier-0 + low-heat (< 0.70, !overheated) dismisses active rescue AND resets
    // thermalRescueEpisodeActive so an immediate next-frame upshift + re-spike re-triggers thermal rescue,
    // while Tier-0 at high heat (>= 0.70) keeps episode latch armed.
    const tier0LowHeatCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    tier0LowHeatCtrl.recordCardPicked();
    tier0LowHeatCtrl.step(1300, 'combat');
    expect(tier0LowHeatCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(tier0LowHeatCtrl.isThermalRescueActive()).toBe(true);
    // Drop to Tier 0 at low heat (0.35): must clear rescue AND reset thermalRescueEpisodeActive on the same frame
    expect(tier0LowHeatCtrl.recordThermalState(2, 0.35, false, 0, 'combat')).toBe(false);
    expect(tier0LowHeatCtrl.isThermalRescueActive()).toBe(false);
    // Immediate next-frame upshift to Tier 2 + re-spike (0.92) MUST re-trigger thermal rescue (2nd of 2 triggers)
    expect(tier0LowHeatCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(tier0LowHeatCtrl.isThermalRescueActive()).toBe(true);

    const tier0HighHeatCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    tier0HighHeatCtrl.recordCardPicked();
    tier0HighHeatCtrl.step(1300, 'combat');
    expect(tier0HighHeatCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    // Drop to Tier 0 while still hot (0.80 >= 0.70): dismisses active prompt but MUST NOT reset episode latch
    expect(tier0HighHeatCtrl.recordThermalState(2, 0.8, false, 0, 'combat')).toBe(false);
    expect(tier0HighHeatCtrl.isThermalRescueActive()).toBe(false);
    expect(tier0HighHeatCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(false);
    expect(tier0HighHeatCtrl.isThermalRescueActive()).toBe(false);

    // 4. [db13d24d P2-4] Non-integer fractional tides must be rejected by recordThermalState
    const tideCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    tideCtrl.recordCardPicked();
    tideCtrl.step(1300, 'combat'); // expire '✓ 上手完成' confirm toast so near_overheat isn't HUD-deferred
    expect(tideCtrl.recordThermalState(2.5, 0.95, false, 2, 'combat')).toBe(false);
    expect(tideCtrl.isThermalRescueActive()).toBe(false);
    expect(tideCtrl.recordThermalState(2, 0.95, false, 2, 'combat')).toBe(true);
    expect(tideCtrl.isThermalRescueActive()).toBe(true);
  });

  it('Audit #6: bannerDeferred freezes confirmRemainingMs and stepElapsedMs so confirm toasts and step timeouts survive central banners', () => {
    const viewInput = {
      phase: 'combat' as const,
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // 1. Card pick ('✓ 上手完成', 1200ms) stays frozen across a 1500ms central card banner, then plays & fades cleanly over 1200ms
    const doneCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(doneCtrl.getStep()).toBe('pick_card');
    expect(doneCtrl.recordCardPicked()).toEqual({ pickedCard: true, completed: true });
    expect(doneCtrl.isCompleted()).toBe(true);
    expect(doneCtrl.getStep()).toBe('done');

    for (let elapsed = 0; elapsed < 1500; elapsed += 50) {
      expect(doneCtrl.step(50, 'combat', true)).toBe(false);
    }
    const afterDeferredDone = doneCtrl.getViewState(viewInput);
    expect(afterDeferredDone.active).toBe(true);
    expect(afterDeferredDone.confirmText).toBe('✓ 上手完成');
    expect(afterDeferredDone.confirmAlpha).toBe(1);

    // Un-deferred: full 1200ms confirm toast plays (steady before 35% fade tail, fading during tail, then inactive)
    expect(doneCtrl.step(780, 'combat', false)).toBe(false);
    const beforeTail = doneCtrl.getViewState(viewInput);
    expect(beforeTail.active).toBe(true);
    expect(beforeTail.confirmText).toBe('✓ 上手完成');
    expect(beforeTail.confirmAlpha).toBe(1);

    expect(doneCtrl.step(220, 'combat', false)).toBe(false); // 200ms left in 420ms fade tail
    const midFade = doneCtrl.getViewState(viewInput);
    expect(midFade.active).toBe(true);
    expect(midFade.confirmText).toBe('✓ 上手完成');
    expect(midFade.confirmAlpha).toBeCloseTo(200 / (ONBOARDING_CONFIRM_DONE_MS * 0.35), 5);
    expect(midFade.confirmAlpha).toBeGreaterThan(0);
    expect(midFade.confirmAlpha).toBeLessThan(1);

    expect(doneCtrl.step(200, 'combat', false)).toBe(false);
    const finishedDone = doneCtrl.getViewState(viewInput);
    expect(finishedDone.active).toBe(false);
    expect(finishedDone.confirmText).toBe('');
    expect(finishedDone.confirmAlpha).toBe(0);

    // 2. Step 1 timeout budget (9000ms) is NOT consumed while bannerDeferred = true (e.g., 1500ms Tide 1 banner)
    const step1TimeoutCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    for (let elapsed = 0; elapsed < 1500; elapsed += 50) {
      expect(step1TimeoutCtrl.step(50, 'combat', true)).toBe(false);
    }
    expect(step1TimeoutCtrl.getStep()).toBe('aim');
    expect(step1TimeoutCtrl.step(ONBOARDING_AIM_TIMEOUT_MS - 100, 'combat', false)).toBe(false);
    expect(step1TimeoutCtrl.getStep()).toBe('aim');
    expect(step1TimeoutCtrl.step(100, 'combat', false)).toBe(true);
    expect(step1TimeoutCtrl.getStep()).toBe('throttle_redline');

    // 3. Step 1 manual completion ('✓ 瞄准就绪', 1100ms) & Step 2 timeout budget (16000ms) both freeze while bannerDeferred = true
    const aimConfirmCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    aimConfirmCtrl.recordAimMove(200, 400);
    aimConfirmCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    expect(aimConfirmCtrl.recordHit(1)).toEqual({ aimed: true });
    expect(aimConfirmCtrl.getStep()).toBe('throttle_redline');

    // 1500ms (> 1100ms) deferred banner preserves full '✓ 瞄准就绪' toast and freezes Step 2 stepElapsedMs at 0
    expect(aimConfirmCtrl.step(1500, 'combat', true)).toBe(false);
    const preservedAimToast = aimConfirmCtrl.getViewState(viewInput);
    expect(preservedAimToast.confirmText).toBe('✓ 瞄准就绪');
    expect(preservedAimToast.confirmAlpha).toBe(1);

    // Un-deferred: plays & fades over exact ONBOARDING_CONFIRM_STEP_MS (1100ms)
    expect(aimConfirmCtrl.step(ONBOARDING_CONFIRM_STEP_MS - 100, 'combat', false)).toBe(false);
    const fadingAimToast = aimConfirmCtrl.getViewState(viewInput);
    expect(fadingAimToast.confirmText).toBe('✓ 瞄准就绪');
    expect(fadingAimToast.confirmAlpha).toBeGreaterThan(0);
    expect(fadingAimToast.confirmAlpha).toBeLessThan(1);

    expect(aimConfirmCtrl.step(100, 'combat', false)).toBe(false);
    const clearedAimToast = aimConfirmCtrl.getViewState(viewInput);
    expect(clearedAimToast.confirmText).toBe('');
    expect(clearedAimToast.confirmAlpha).toBe(0);

    // Step 2 still has exact remaining timeout (16000 - 1100 = 14900ms), and mid-step deferral (e.g., Ashling Debut) also freezes it
    expect(
      aimConfirmCtrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - ONBOARDING_CONFIRM_STEP_MS - 100, 'combat', false),
    ).toBe(false);
    expect(aimConfirmCtrl.getStep()).toBe('throttle_redline');
    expect(aimConfirmCtrl.step(2000, 'combat', true)).toBe(false);
    expect(aimConfirmCtrl.getStep()).toBe('throttle_redline');
    expect(aimConfirmCtrl.step(100, 'combat')).toBe(true); // 2-arg default stays bannerDeferred = false
    expect(aimConfirmCtrl.getStep()).toBe('pick_card');

    // 4. Mid-toast interruption: a banner appearing mid-toast pauses remaining duration cleanly and resumes afterward
    const midInterruptCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    midInterruptCtrl.recordCardPicked();
    midInterruptCtrl.step(600, 'combat', false); // 600ms remaining
    midInterruptCtrl.step(2000, 'combat', true); // paused behind banner
    const resumedToast = midInterruptCtrl.getViewState(viewInput);
    expect(resumedToast.confirmText).toBe('✓ 上手完成');
    expect(resumedToast.confirmAlpha).toBe(1);
    midInterruptCtrl.step(599, 'combat', false); // 1ms remaining
    expect(midInterruptCtrl.getViewState(viewInput).confirmAlpha).toBeGreaterThan(0);
    midInterruptCtrl.step(1, 'combat', false);
    expect(midInterruptCtrl.getViewState(viewInput).confirmAlpha).toBe(0);
  });

  it('BUG-5A: syncExternalProgress monotonically merges multi-tab progress, clears stale patches/timers on completion, and preserves single-tab confirm toasts', () => {
    const viewInput = {
      phase: 'combat' as const,
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // 1. Fresh controller receives external completed=true while holding active aim toast & unflushed patch
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    ctrl.recordAimMove(200, 400);
    ctrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    expect(ctrl.recordHit(1)).toEqual({ aimed: true });
    expect(ctrl.hasPendingPatch()).toBe(true);
    expect(ctrl.getViewState(viewInput).confirmText).toBe('✓ 瞄准就绪');
    expect(ctrl.getViewState(viewInput).confirmAlpha).toBe(1);
    expect(ctrl.step(1000, 'combat', false)).toBe(false); // accrue stepElapsedMs on throttle_redline

    expect(
      ctrl.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }),
    ).toBe(true);
    expect(ctrl.isCompleted()).toBe(true);
    expect(ctrl.getStep()).toBe('done');
    expect(ctrl.getProgressSnapshot()).toEqual({
      completed: true,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
    });
    expect(ctrl.hasPendingPatch()).toBe(false);
    expect(ctrl.consumePendingPatch()).toBeNull();
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const doneView = ctrl.getViewState(viewInput);
    expect(doneView.active).toBe(false);
    expect(doneView.bannerVisible).toBe(false);
    expect(doneView.cueTarget).toBe('none');
    expect(doneView.confirmText).toBe('');
    expect(doneView.confirmAlpha).toBe(0);

    // Steady-state no-op returns false (O(1) zero-churn) and never regresses on stale false fields
    expect(
      ctrl.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }),
    ).toBe(false);
    expect(
      ctrl.syncExternalProgress({
        completed: false,
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
      }),
    ).toBe(false);
    expect(ctrl.isCompleted()).toBe(true);

    // 2. Partial external advancement: advances step cleanly without double-triggering confirm toasts or losing timeout budget
    const partialCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    expect(partialCtrl.step(4000, 'combat', false)).toBe(false);
    expect(partialCtrl.syncExternalProgress({ aimed: true })).toBe(true);
    expect(partialCtrl.getStep()).toBe('throttle_redline');
    expect(partialCtrl.isCompleted()).toBe(false);
    expect(partialCtrl.consumeStepCompletedCue()).toBe(false);
    expect(partialCtrl.getViewState(viewInput).confirmAlpha).toBe(0);
    // Reset stepElapsedMs grants full Step 2 timeout budget (16000ms)
    expect(partialCtrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - 100, 'combat', false)).toBe(false);
    expect(partialCtrl.getStep()).toBe('throttle_redline');

    // External pickedCard while throttle still incomplete keeps currentStep on first incomplete step ('throttle_redline')
    expect(partialCtrl.syncExternalProgress({ pickedCard: true })).toBe(true);
    expect(partialCtrl.getStep()).toBe('throttle_redline');
    expect(partialCtrl.isCompleted()).toBe(false);
    expect(partialCtrl.getProgressSnapshot()).toEqual({
      completed: false,
      aimed: true,
      shiftedThrottle: false,
      pickedCard: true,
    });
    // Upgrade view now hides Step 3 banner because pickedCard is already externally satisfied
    expect(
      partialCtrl.getViewState({ ...viewInput, phase: 'upgrade' }).bannerVisible,
    ).toBe(false);

    // Completing final remaining milestone externally transitions cleanly to completed=true & done
    expect(partialCtrl.syncExternalProgress({ shiftedThrottle: true })).toBe(true);
    expect(partialCtrl.isCompleted()).toBe(true);
    expect(partialCtrl.getStep()).toBe('done');
    expect(partialCtrl.getViewState(viewInput).active).toBe(false);

    // 3. Selective stale pendingPatch clearing: preserves local unflushed milestone not yet in external state
    const patchCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    patchCtrl.recordAimMove(200, 400);
    patchCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    patchCtrl.recordHit(1);
    expect(patchCtrl.hasPendingPatch()).toBe(true);
    // External only reports shiftedThrottle -> aimed remains pending, shiftedThrottle is NOT duplicated
    expect(patchCtrl.syncExternalProgress({ shiftedThrottle: true })).toBe(true);
    expect(patchCtrl.getStep()).toBe('pick_card');
    expect(patchCtrl.consumePendingPatch()).toEqual({ aimed: true });
    // Now external reports aimed=true on a fresh unflushed aim patch -> clears redundant patch bit cleanly
    const redundantCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    redundantCtrl.recordAimMove(200, 400);
    redundantCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    redundantCtrl.recordHit(1);
    expect(redundantCtrl.hasPendingPatch()).toBe(true);
    expect(redundantCtrl.syncExternalProgress({ aimed: true })).toBe(true);
    expect(redundantCtrl.hasPendingPatch()).toBe(false);
    expect(redundantCtrl.consumePendingPatch()).toBeNull();

    // 4. Single-tab local completion toast survival: synchronous subscribe echo after local recordCardPicked() is a no-op
    const localDoneCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(localDoneCtrl.recordCardPicked()).toEqual({ pickedCard: true, completed: true });
    expect(localDoneCtrl.consumePendingPatch()).toEqual({ pickedCard: true, completed: true });
    expect(
      localDoneCtrl.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }),
    ).toBe(false);
    const preservedToast = localDoneCtrl.getViewState(viewInput);
    expect(preservedToast.active).toBe(true);
    expect(preservedToast.confirmText).toBe('✓ 上手完成');
    expect(preservedToast.confirmAlpha).toBe(1);

    // 5. Disabled controller ignores external sync
    const disabledCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: true,
    });
    expect(disabledCtrl.syncExternalProgress({ completed: true })).toBe(false);
    expect(disabledCtrl.isCompleted()).toBe(false);
  });

  it('triggers Pre-Tide-3 thermal cooldown rescue for new players, escalates in-place, and resolves cleanly on high-heat downshift', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    const scratch = createOnboardingViewScratch();

    // Complete Steps 1-3 as a new player upshifting on Tide 1 + picking card
    ctrl.recordAimMove(200, 400);
    ctrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    ctrl.recordHit(1);
    ctrl.recordThrottleChange();
    ctrl.recordCardPicked();
    expect(ctrl.isCompleted()).toBe(true);
    expect(ctrl.consumePendingPatch()).toEqual({
      aimed: true,
      shiftedThrottle: true,
      pickedCard: true,
      completed: true,
    });
    // Synchronous MetaStore subscribe echo after local Step 3 completion must NOT wipe new-player rescue eligibility
    expect(
      ctrl.syncExternalProgress({
        completed: true,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }),
    ).toBe(false);
    // Drain '✓ 上手完成' toast
    ctrl.step(ONBOARDING_CONFIRM_DONE_MS + 50, 'combat', false);
    expect(ctrl.consumeStepCompletedCue()).toBe(true);

    // Tide 2 combat: Tier 1 @ 92% heat (!overheated), Tier 2 @ 87% heat, and Tier 0 overheat (cannot downshift) do NOT trigger rescue
    expect(ctrl.recordThermalState(2, 0.92, false, 1, 'combat')).toBe(false);
    expect(
      ctrl.recordThermalState(2, ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO - 0.01, false, 2, 'combat'),
    ).toBe(false);
    expect(ctrl.recordThermalState(2, 1.0, true, 0, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Tier 2 @ 88% heat triggers near_overheat rescue
    expect(
      ctrl.recordThermalState(2, ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO, false, 2, 'combat'),
    ).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    const desktopView = ctrl.getViewState(
      {
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 167,
        flashEnabled: true,
        flashIntensity: 1,
      },
      scratch,
    );
    expect(desktopView).toBe(scratch);
    expect(desktopView.active).toBe(true);
    expect(desktopView.bannerVisible).toBe(true);
    expect(desktopView.stepTag).toBe('降温');
    expect(desktopView.cueTarget).toBe('throttle_bar');
    expect(desktopView.promptText).toBe('即将过热 · 按Q降省热档或空格散热');
    expect(desktopView.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);

    const touchView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 167,
      flashEnabled: false,
      flashIntensity: 1,
    });
    expect(touchView.promptText).toBe('即将过热 · 点-降档或按住右侧散热');
    expect(touchView.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(ONBOARDING_PULSE_HZ).toBeLessThan(2.0);
    expect(touchView.pulseAlpha).toBe(ONBOARDING_PULSE_STEADY_ALPHA);

    // Monotonicity with flashIntensity (0 <= 0.5 <= 1) at peak pulse phase
    const p0 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 167,
      flashEnabled: true,
      flashIntensity: 0,
    }).pulseAlpha;
    const p50 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 167,
      flashEnabled: true,
      flashIntensity: 0.5,
    }).pulseAlpha;
    const p100 = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 167,
      flashEnabled: true,
      flashIntensity: 1,
    }).pulseAlpha;
    expect(p0).toBe(ONBOARDING_PULSE_STEADY_ALPHA);
    expect(p50).toBeGreaterThanOrEqual(p0);
    expect(p100).toBeGreaterThanOrEqual(p50);

    // Escalating from near_overheat -> overheat_lock after 4000ms refreshes full 7500ms timer without burning trigger #2
    ctrl.step(4000, 'combat', false);
    expect(ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(true);
    const ohDesktop = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const ohTouch = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(ohDesktop.promptText).toBe('过热锁死 · 按Q降省热档防再锁');
    expect(ohTouch.promptText).toBe('过热锁死 · 点-降省热档防再锁');
    expect(ohDesktop.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(ohTouch.promptText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);

    // Timer was refreshed to full duration (survives 7400ms after escalation)
    ctrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS - 100, 'combat', false);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Tier 3 -> 2 downshift (still an overheat tier) must NOT dismiss rescue or mark mastery; non-finite newTier rejected
    expect(ctrl.recordThrottleDown(1.0, true, 2)).toBe(false);
    expect(ctrl.recordThrottleDown(1.0, true, Number.NaN)).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Downshifting to Tier 0 resolves rescue immediately with truthful Tier-0 confirm text (no duplicate '✓ ' prefix)
    expect(ctrl.recordThrottleDown(1.0, true, 0)).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    const confirmView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 300,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(confirmView.active).toBe(true);
    expect(confirmView.bannerVisible).toBe(false);
    expect(confirmView.confirmText).toBe('控温生效 · 省热档可边打边冷');
    expect(confirmView.confirmText.startsWith('✓')).toBe(false);
    expect(confirmView.confirmText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(confirmView.confirmAlpha).toBe(1);

    // Toast fades cleanly after ONBOARDING_CONFIRM_STEP_MS (1100ms)
    ctrl.step(ONBOARDING_CONFIRM_STEP_MS + 50, 'combat', false);
    const doneView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 400,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(doneView.active).toBe(false);
    expect(doneView.confirmAlpha).toBe(0);

    // Cooldown mastered -> never re-triggers even on Tide 3 overheat
    expect(ctrl.recordThermalState(2, 0.2, false, 0, 'combat')).toBe(false);
    expect(ctrl.recordThermalState(3, 1.0, true, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Tier 2 -> 1 downshift resolves rescue with truthful Tier-1 guidance (never falsely claiming already in Tier 0)
    const stepCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(stepCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(stepCtrl.recordThrottleDown(1.0, true, 1)).toBe(true);
    const stepConfirm = stepCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 300,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(stepConfirm.confirmText).toBe('控温生效 · 再降省热档可边打边冷');
    expect(stepConfirm.confirmText.startsWith('✓')).toBe(false);
    expect(stepConfirm.confirmText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
  });

  it('distinguishes accidental low-heat downshifts from meaningful cooldown actions and handles manual cool-hold resolution', () => {
    // 1. Accidental low-heat Q tap does NOT falsely mark cooldown mastered
    const ctrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(ctrl.recordThrottleDown(0, false, 0)).toBe(false);
    expect(ctrl.recordThrottleDown(ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO - 0.01, false, 0)).toBe(
      false,
    );
    expect(ctrl.recordThrottleDown(Number.NaN, false, 0)).toBe(false);
    expect(ctrl.recordThrottleDown(0.8, false, 2)).toBe(false);

    // Rescue still fires on Tide 2 near-overheat
    expect(ctrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Holding manual cool while overheated does NOT count; releasing early resets timer
    expect(ctrl.recordManualCoolHold(300, 1.0, true, 'combat')).toBe(false);
    expect(ctrl.recordManualCoolHold(150, 0.85, false, 'combat')).toBe(false);
    ctrl.resetManualCoolHold();
    expect(ctrl.recordManualCoolHold(150, 0.85, false, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Continuous hold reaching >= 250ms resolves rescue with cool-hold confirmation toast (no duplicate '✓ ' prefix)
    expect(
      ctrl.recordManualCoolHold(ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS - 150, 0.82, false, 'combat'),
    ).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    expect(ctrl.consumeStepCompletedCue()).toBe(true);
    const confirmView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(confirmView.confirmText).toBe('控温生效 · 停火可快冷');
    expect(confirmView.confirmText.startsWith('✓')).toBe(false);
    expect(confirmView.confirmText.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
    expect(confirmView.confirmAlpha).toBe(1);
    expect(ctrl.recordThermalState(3, 1.0, true, 2, 'combat')).toBe(false);

    // Genuine mastery persists across resetForNewRun() when onboarding is not yet completed
    ctrl.resetForNewRun();
    expect(ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);

    // 2. Proactive high-heat downshift (to Tier <= 1) or manual cool hold before rescue silently marks mastery without toast
    const proactiveDownshift = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(
      proactiveDownshift.recordThrottleDown(ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO, false, 2),
    ).toBe(false);
    expect(
      proactiveDownshift.recordThrottleDown(ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO, false, 1),
    ).toBe(true);
    expect(proactiveDownshift.consumeStepCompletedCue()).toBe(false);
    expect(
      proactiveDownshift.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 0,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmAlpha,
    ).toBe(0);
    expect(proactiveDownshift.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);

    const proactiveCool = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(
      proactiveCool.recordManualCoolHold(
        300,
        ONBOARDING_THERMAL_MANUAL_COOL_MIN_RATIO - 0.05,
        false,
        'combat',
      ),
    ).toBe(false);
    expect(
      proactiveCool.recordManualCoolHold(
        ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS,
        ONBOARDING_THERMAL_MANUAL_COOL_MIN_RATIO,
        false,
        'combat',
      ),
    ).toBe(true);
    expect(proactiveCool.consumeStepCompletedCue()).toBe(false);
    expect(proactiveCool.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
  });

  it('enforces Step 1/2 focus priority, banner/confirm deferral without burning budget, 2-episode anti-nag cap with Run-2 re-arm, early dismiss, phase clearing, and Tide <= 3 cutoff', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    // Step 1 ('aim') and Step 2 ('throttle_redline') never lose focus to thermal rescue
    expect(ctrl.recordThermalState(1, 1.0, true, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    ctrl.recordAimMove(200, 400);
    ctrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    ctrl.recordHit(1);
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.recordThermalState(1, 1.0, true, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Completing Step 2 -> 'pick_card' displays '✓ 控温掌握' confirm toast; while toast or bannerDeferred is active,
    // recordThermalState MUST defer without burning episode budget or leaking cueTarget='throttle_bar'
    ctrl.recordThrottleChange();
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.recordThermalState(1, 0.92, false, 2, 'combat', false)).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    expect(
      ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 50,
        flashEnabled: true,
        flashIntensity: 1,
      }).cueTarget,
    ).toBe('none');

    // Drain '✓ 控温掌握' toast; Tide 1 never triggers, and while bannerDeferred=true on Tide 2, spike + cool must NOT burn Episode 1!
    ctrl.step(ONBOARDING_CONFIRM_STEP_MS + 50, 'combat', false);
    expect(ctrl.recordThermalState(1, 0.92, false, 2, 'combat', false)).toBe(false);
    expect(ctrl.recordThermalState(2, 0.92, false, 2, 'combat', true)).toBe(false);
    expect(ctrl.recordThermalState(2, 0.4, false, 2, 'combat', true)).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Once bannerDeferred=false and no confirm toast is active on Tide 2, Episode 1 fires cleanly
    expect(ctrl.recordThermalState(2, 0.9, false, 2, 'combat', false)).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // While active & bannerDeferred=true, timer freezes AND low-heat early-dismiss does NOT silently discard rescue behind a banner
    ctrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS + 1000, 'combat', true);
    expect(ctrl.recordThermalState(2, 0.4, false, 2, 'combat', true)).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Episode 1 times out once not deferred, and staying at >= 70% heat must NOT immediately burn Episode 2
    ctrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    expect(ctrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(false);
    expect(ctrl.recordThermalState(2, 0.72, false, 2, 'combat')).toBe(false);
    expect(ctrl.recordThermalState(2, 0.95, false, 2, 'combat')).toBe(false);

    // Dropping below 0.70 resets episode latch -> Episode 2 triggers on Tide 3
    expect(ctrl.recordThermalState(2, 0.65, false, 2, 'combat')).toBe(false);
    expect(ctrl.recordThermalState(ONBOARDING_THERMAL_RESCUE_MAX_TIDE, 0.91, false, 2, 'combat')).toBe(
      true,
    );
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Early dismiss when heat drops below 0.55 while not overheated (and not deferred)
    expect(ctrl.recordThermalState(3, 0.54, false, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // After ONBOARDING_THERMAL_RESCUE_MAX_TRIGGERS (2) episodes in Run 1, silently stops nagging in Run 1
    expect(ONBOARDING_THERMAL_RESCUE_MAX_TRIGGERS).toBe(2);
    expect(ctrl.recordThermalState(3, 0.2, false, 2, 'combat')).toBe(false);
    expect(ctrl.recordThermalState(3, 1.0, true, 2, 'combat')).toBe(false);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Because player NEVER mastered cooldown and onboarding is still uncompleted, resetForNewRun() MUST re-arm rescue for Run 2!
    ctrl.resetForNewRun();
    expect(ctrl.isCompleted()).toBe(false);
    expect(ctrl.recordThermalState(2, 0.91, false, 2, 'combat')).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // Non-combat phases clear active rescue even if step() is called with bannerDeferred=true
    ctrl.step(16, 'upgrade', true);
    expect(ctrl.isThermalRescueActive()).toBe(false);

    // Non-combat phases clear active rescue immediately and never display '降温' banner; Tide >= 4 ignores & clears
    for (const nonCombat of ['upgrade', 'intermission', 'boss_intro', 'defeat', 'victory'] as const) {
      const completedNewCtrl = new OnboardingFlowController({
        initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
      });
      completedNewCtrl.recordCardPicked();
      completedNewCtrl.step(ONBOARDING_CONFIRM_DONE_MS + 50, 'combat', false);
      expect(completedNewCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
      expect(completedNewCtrl.isThermalRescueActive()).toBe(true);
      const nonCombatView = completedNewCtrl.getViewState({
        phase: nonCombat,
        isTouchMode: false,
        visualTimeMs: 100,
        flashEnabled: true,
        flashIntensity: 1,
      });
      expect(nonCombatView.bannerVisible).toBe(false);
      expect(nonCombatView.stepTag).toBe('');
      expect(completedNewCtrl.recordThermalState(2, 0.9, false, 2, nonCombat)).toBe(false);
      expect(completedNewCtrl.isThermalRescueActive()).toBe(false);
    }

    // Even before Step 3 completes, upgrade phase shows Step 3 ('3/3') and never thermal rescue ('降温')
    const phaseCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(phaseCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    const upgradeView = phaseCtrl.getViewState({
      phase: 'upgrade',
      isTouchMode: false,
      visualTimeMs: 100,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(upgradeView.bannerVisible).toBe(true);
    expect(upgradeView.stepTag).toBe('3/3');
    expect(phaseCtrl.recordThermalState(2, 0.9, false, 2, 'upgrade')).toBe(false);
    expect(phaseCtrl.isThermalRescueActive()).toBe(false);
    phaseCtrl.resetForNewRun();

    // Tide 4 and non-finite inputs never trigger and clear active rescue
    expect(phaseCtrl.recordThermalState(3, 0.9, false, 2, 'combat')).toBe(true);
    expect(
      phaseCtrl.recordThermalState(ONBOARDING_THERMAL_RESCUE_MAX_TIDE + 1, 0.95, true, 2, 'combat'),
    ).toBe(false);
    expect(phaseCtrl.isThermalRescueActive()).toBe(false);
    expect(phaseCtrl.recordThermalState(2, Number.NaN, true, 2, 'combat')).toBe(false);
    expect(phaseCtrl.recordThermalState(2, 0.95, false, Number.POSITIVE_INFINITY, 'combat')).toBe(
      false,
    );
    expect(phaseCtrl.recordThermalState(Number.NaN, 0.95, true, 2, 'combat')).toBe(false);
    expect(phaseCtrl.recordManualCoolHold(Number.NaN, 0.9, false, 'combat')).toBe(false);
  });

  it('guarantees zero intrusion on returning players, disabled controllers, external sync completion, and post-completion restarts', () => {
    const viewIn = {
      phase: 'combat' as const,
      isTouchMode: false,
      visualTimeMs: 150,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // Returning player (completed=true at init)
    const veteran = new OnboardingFlowController({
      initialProgress: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    expect(veteran.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(veteran.recordThrottleDown(1.0, true)).toBe(false);
    expect(veteran.recordManualCoolHold(500, 0.9, false, 'combat')).toBe(false);
    expect(veteran.isThermalRescueActive()).toBe(false);
    expect(veteran.getViewState(viewIn).active).toBe(false);

    // Disabled controller
    const disabled = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
      disabled: true,
    });
    expect(disabled.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(disabled.isThermalRescueActive()).toBe(false);
    expect(disabled.getViewState(viewIn).active).toBe(false);

    // External completion sync immediately clears active thermal rescue and prevents future triggers
    const synced = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(synced.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(synced.isThermalRescueActive()).toBe(true);
    expect(synced.syncExternalProgress({ completed: true })).toBe(true);
    expect(synced.isThermalRescueActive()).toBe(false);
    expect(synced.getViewState(viewIn).active).toBe(false);
    expect(synced.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);

    // New player who finishes Run 1 onboarding becomes a returning player on Run 2 after resetForNewRun()
    const run2 = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    run2.recordCardPicked();
    run2.resetForNewRun();
    expect(run2.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(run2.isThermalRescueActive()).toBe(false);
  });

  it('R1-B audit repros: protects Tide 2-3 budget from Tide 1 overheats, clears stale overheat_lock on unlock, preempts done toast on lockout, guards non-combat downshift, updates double-downshift toast, and resets hold on non-combat step', () => {
    // [P0-1] Tide 1 Tier-2 double-overheat MUST NOT burn Tide 2-3 thermal rescue triggers
    const t1Ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    t1Ctrl.recordAimMove(200, 400);
    t1Ctrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    t1Ctrl.recordHit(1);
    t1Ctrl.recordThrottleChange();
    t1Ctrl.step(ONBOARDING_CONFIRM_STEP_MS + 50, 'combat', false);
    // Two full overheat cycles during Tide 1 must NOT trigger or consume budget
    expect(t1Ctrl.recordThermalState(1, 0.9, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.recordThermalState(1, 1.0, true, 2, 'combat')).toBe(false);
    expect(t1Ctrl.recordThermalState(1, 0.3, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.recordThermalState(1, 0.92, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.recordThermalState(1, 1.0, true, 2, 'combat')).toBe(false);
    expect(t1Ctrl.isThermalRescueActive()).toBe(false);
    // Pick card -> enter Tide 2 -> Episode 1 MUST fire cleanly!
    t1Ctrl.recordCardPicked();
    t1Ctrl.step(ONBOARDING_CONFIRM_DONE_MS + 50, 'combat', false);
    expect(t1Ctrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(t1Ctrl.isThermalRescueActive()).toBe(true);
    expect(
      t1Ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 100,
        flashEnabled: true,
        flashIntensity: 1,
      }).promptText,
    ).toBe('即将过热 · 点-降档或按住右侧散热');

    // [P1-1] overheat_lock must NOT display stale '过热锁死' once !overheated (even if heatRatio >= 0.55)
    expect(t1Ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(t1Ctrl.isThermalRescueActive()).toBe(true);
    // Unlocked at 0.62 heat -> must clear stale '过热锁死'
    expect(t1Ctrl.recordThermalState(2, 0.62, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.isThermalRescueActive()).toBe(false);
    // Re-trigger Episode 2 as overheat_lock, then unlock while still at 0.90 heat & Tier 2 -> switches truthfully to near_overheat
    expect(t1Ctrl.recordThermalState(2, 0.4, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(t1Ctrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(false);
    expect(t1Ctrl.isThermalRescueActive()).toBe(true);
    expect(
      t1Ctrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 120,
        flashEnabled: true,
        flashIntensity: 1,
      }).promptText,
    ).toBe('即将过热 · 按Q降省热档或空格散热');

    // [P1-2] Active overheat_lock on Tide 2 preempts stale '✓ 上手完成' toast when bannerDeferred=false
    const preemptCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    preemptCtrl.recordCardPicked();
    // Near-overheat still defers politely behind '✓ 上手完成'
    expect(preemptCtrl.recordThermalState(2, 0.92, false, 2, 'combat', false)).toBe(false);
    expect(preemptCtrl.isThermalRescueActive()).toBe(false);
    // Actual overheat lockout while bannerDeferred=false preempts '✓ 上手完成' immediately
    expect(preemptCtrl.recordThermalState(2, 1.0, true, 2, 'combat', false)).toBe(true);
    expect(preemptCtrl.isThermalRescueActive()).toBe(true);
    const preemptView = preemptCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 100,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(preemptView.confirmAlpha).toBe(0);
    expect(preemptView.bannerVisible).toBe(true);
    expect(preemptView.stepTag).toBe('降温');

    // [P2-1] Rapid double-downshift (Tier 2 -> 1 -> 0) updates confirm toast to Tier-0 copy truthfully
    expect(preemptCtrl.recordThrottleDown(1.0, true, 1, 'combat')).toBe(true);
    expect(
      preemptCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 120,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmText,
    ).toBe('控温生效 · 再降省热档可边打边冷');
    expect(preemptCtrl.recordThrottleDown(0.95, true, 0, 'combat')).toBe(false);
    expect(
      preemptCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 140,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmText,
    ).toBe('控温生效 · 省热档可边打边冷');

    // [P1-3] Non-combat recordThrottleDown MUST NOT latch cooldownMastered
    const nonCombatDownCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(nonCombatDownCtrl.recordThrottleDown(0.8, false, 0, 'intermission')).toBe(false);
    expect(nonCombatDownCtrl.recordThrottleDown(0.8, false, 0, 'upgrade')).toBe(false);
    expect(nonCombatDownCtrl.recordThermalState(2, 0.91, false, 2, 'combat')).toBe(true);
    expect(nonCombatDownCtrl.isThermalRescueActive()).toBe(true);

    // [P2-2] Non-combat step() clears manualCoolHoldMs even when thermalRescueMode === 'none'
    const holdResetCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(holdResetCtrl.recordManualCoolHold(180, 0.75, false, 'combat')).toBe(false);
    holdResetCtrl.step(16, 'upgrade', true);
    expect(holdResetCtrl.recordManualCoolHold(100, 0.75, false, 'combat')).toBe(false);
    expect(holdResetCtrl.recordThermalState(2, 0.91, false, 2, 'combat')).toBe(true);
  });

  it('R1-C deep-audit repros: preserves near_overheat during active manualCoolHold across 0.55/0.50 thresholds, truncates/guards throttleTier bounds, and refreshes confirm toast duration on Tier 2->1->0 upgrade', () => {
    // [P1] Holding manual cool while heat naturally drops below 0.55 and 0.50 MUST keep near_overheat alive
    // until 250ms completes, preserving confirm toast, stepCompletedCue, and cooldownMastered
    const holdCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(holdCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(holdCtrl.isThermalRescueActive()).toBe(true);
    expect(holdCtrl.recordManualCoolHold(150, 0.58, false, 'combat')).toBe(false);
    // Heat drops below 0.55 (early dismiss threshold) while still holding
    expect(holdCtrl.recordThermalState(2, 0.52, false, 2, 'combat')).toBe(false);
    expect(holdCtrl.isThermalRescueActive()).toBe(true);
    // Heat drops below 0.50 (manual cool min ratio) while still holding
    expect(holdCtrl.recordThermalState(2, 0.46, false, 2, 'combat')).toBe(false);
    expect(holdCtrl.isThermalRescueActive()).toBe(true);
    // Completing remaining 100ms MUST master cooldown AND emit confirm toast + cue
    expect(holdCtrl.recordManualCoolHold(100, 0.46, false, 'combat')).toBe(true);
    expect(holdCtrl.isThermalRescueActive()).toBe(false);
    expect(holdCtrl.consumeStepCompletedCue()).toBe(true);
    const holdView = holdCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 300,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(holdView.confirmText).toBe('控温生效 · 停火可快冷');
    expect(holdView.confirmAlpha).toBe(1);
    expect(holdCtrl.recordThermalState(3, 1.0, true, 2, 'combat')).toBe(false);

    // [P2-1] Fractional tier 0.5 truncates to 0 (no false overheat_lock); near_overheat clears at tier <= 0; negative tier rejected
    const tierCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(tierCtrl.recordThermalState(2, 1.0, true, 0.5, 'combat')).toBe(false);
    expect(tierCtrl.isThermalRescueActive()).toBe(false);
    expect(tierCtrl.recordThrottleDown(0.9, true, -1, 'combat')).toBe(false);
    expect(tierCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(tierCtrl.isThermalRescueActive()).toBe(true);
    // Direct state shift to tier 0 without overheat clears stale near_overheat prompt
    expect(tierCtrl.recordThermalState(2, 0.8, false, 0, 'combat')).toBe(false);
    expect(tierCtrl.isThermalRescueActive()).toBe(false);

    // [P2-2] Tier 2 -> 1 -> 0 confirm upgrade near end of 1100ms toast refreshes full confirmRemainingMs (alpha back to 1)
    const upgradeCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    expect(upgradeCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(upgradeCtrl.recordThrottleDown(1.0, true, 1, 'combat')).toBe(true);
    upgradeCtrl.step(950, 'combat', false);
    const fadingView = upgradeCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1000,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(fadingView.confirmText).toBe('控温生效 · 再降省热档可边打边冷');
    expect(fadingView.confirmAlpha).toBeLessThan(0.5);
    expect(upgradeCtrl.recordThrottleDown(0.95, true, 0, 'combat')).toBe(false);
    const refreshedView = upgradeCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1050,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(refreshedView.confirmText).toBe('控温生效 · 省热档可边打边冷');
    expect(refreshedView.confirmAlpha).toBe(1);
    // Still full opacity 500ms later (would have expired at 1100ms without refresh!)
    upgradeCtrl.step(500, 'combat', false);
    const after500View = upgradeCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1550,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(after500View.confirmText).toBe('控温生效 · 省热档可边打边冷');
    expect(after500View.confirmAlpha).toBe(1);
  });

  it('Audit P1-2: resets manualCoolHoldMs across all thermalRescueMode exits/transitions while preserving Tide 1 proactive cool hold', () => {
    const newPlayerProgress = {
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    };

    // 1. step() rescue timeout expiry clears partial manualCoolHoldMs
    const timeoutCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(timeoutCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(timeoutCtrl.recordManualCoolHold(180, 0.85, false, 'combat')).toBe(false);
    timeoutCtrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(timeoutCtrl.isThermalRescueActive()).toBe(false);
    // 100ms alone (< 250ms) MUST NOT combine with stale 180ms to falsely master cooldown
    expect(timeoutCtrl.recordManualCoolHold(100, 0.85, false, 'combat')).toBe(false);
    expect(timeoutCtrl.recordThermalState(2, 0.5, false, 2, 'combat')).toBe(false);
    expect(timeoutCtrl.recordThermalState(3, 0.92, false, 2, 'combat')).toBe(true);

    // 2. recordThermalState() leaving canRunThermalRescue (Tide 3 -> Tide 4) clears manualCoolHoldMs
    const tideExitCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(tideExitCtrl.recordThermalState(3, 0.9, false, 2, 'combat')).toBe(true);
    expect(tideExitCtrl.recordManualCoolHold(180, 0.85, false, 'combat')).toBe(false);
    expect(tideExitCtrl.recordThermalState(4, 0.85, false, 2, 'combat')).toBe(false);
    expect(tideExitCtrl.isThermalRescueActive()).toBe(false);
    expect(tideExitCtrl.recordManualCoolHold(100, 0.85, false, 'combat')).toBe(false);

    // 3. recordThermalState() tier <= 0 dismissal clears manualCoolHoldMs
    const tierZeroCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(tierZeroCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(tierZeroCtrl.recordManualCoolHold(180, 0.85, false, 'combat')).toBe(false);
    expect(tierZeroCtrl.recordThermalState(2, 0.85, false, 0, 'combat')).toBe(false);
    expect(tierZeroCtrl.isThermalRescueActive()).toBe(false);
    expect(tierZeroCtrl.recordManualCoolHold(100, 0.85, false, 'combat')).toBe(false);

    // 4. near_overheat -> overheat_lock escalation -> unlock back to near_overheat clears manualCoolHoldMs
    const escalateBackCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(escalateBackCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(escalateBackCtrl.recordManualCoolHold(180, 0.88, false, 'combat')).toBe(false);
    expect(escalateBackCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(escalateBackCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(false);
    expect(escalateBackCtrl.isThermalRescueActive()).toBe(true);
    expect(escalateBackCtrl.recordManualCoolHold(100, 0.88, false, 'combat')).toBe(false);
    expect(escalateBackCtrl.isThermalRescueActive()).toBe(true);

    // 5. near_overheat -> overheat_lock -> unlock to 'none' (heatRatio < 0.88) clears manualCoolHoldMs
    const unlockNoneCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(unlockNoneCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(unlockNoneCtrl.recordManualCoolHold(180, 0.88, false, 'combat')).toBe(false);
    expect(unlockNoneCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    expect(unlockNoneCtrl.recordThermalState(2, 0.65, false, 2, 'combat')).toBe(false);
    expect(unlockNoneCtrl.isThermalRescueActive()).toBe(false);
    expect(unlockNoneCtrl.recordManualCoolHold(100, 0.65, false, 'combat')).toBe(false);

    // 6. Tide 1 proactive manual cool hold (while thermalRescueMode === 'none') still works across recordThermalState(1, ...) ticks
    const tide1ProactiveCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(tide1ProactiveCtrl.recordManualCoolHold(150, 0.75, false, 'combat')).toBe(false);
    expect(tide1ProactiveCtrl.recordThermalState(1, 0.72, false, 2, 'combat')).toBe(false);
    expect(
      tide1ProactiveCtrl.recordManualCoolHold(
        ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS - 150,
        0.7,
        false,
        'combat',
      ),
    ).toBe(true);
    expect(tide1ProactiveCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
  });

  it('Audit P1-3: enforces strict integer [0..3] throttle tier bounds in recordThrottleDown and recordThermalState', () => {
    const newPlayerProgress = {
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    };

    // 1. recordThrottleDown rejects -0.5, 0.9, 1.9, -1, 4 without mastering cooldown or dismissing active rescue
    const downCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(downCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(downCtrl.isThermalRescueActive()).toBe(true);

    for (const invalidTier of [-0.5, 0.9, 1.9, -1, 4, 3.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        downCtrl.recordThrottleDown(0.92, true, invalidTier, 'combat'),
        `recordThrottleDown invalid tier ${String(invalidTier)}`,
      ).toBe(false);
      expect(downCtrl.isThermalRescueActive()).toBe(true);
    }

    // Valid integer -0 normalizes to 0 and resolves cleanly with Tier-0 confirm copy
    expect(downCtrl.recordThrottleDown(0.92, true, -0, 'combat')).toBe(true);
    expect(downCtrl.isThermalRescueActive()).toBe(false);
    expect(
      downCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 100,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmText,
    ).toBe('控温生效 · 省热档可边打边冷');

    // 2. recordThermalState rejects -0.5, 0.9, 1.9, 2.5, -1, 4 both when idle and when rescue is active
    const stateCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    for (const invalidTier of [-0.5, 0.9, 1.9, 2.5, -1, 4]) {
      expect(
        stateCtrl.recordThermalState(2, 1.0, true, invalidTier, 'combat'),
        `recordThermalState idle overheat invalid tier ${String(invalidTier)}`,
      ).toBe(false);
      expect(
        stateCtrl.recordThermalState(2, 0.95, false, invalidTier, 'combat'),
        `recordThermalState idle near-overheat invalid tier ${String(invalidTier)}`,
      ).toBe(false);
      expect(stateCtrl.isThermalRescueActive()).toBe(false);
    }

    // Activate genuine rescue at Tier 2 -> invalid -0.5 or 0.9 MUST NOT falsely dismiss it as tier <= 0
    expect(stateCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(stateCtrl.isThermalRescueActive()).toBe(true);
    for (const invalidTier of [-0.5, 0.9, 1.9, -1, 4]) {
      expect(
        stateCtrl.recordThermalState(2, 0.92, false, invalidTier, 'combat'),
        `recordThermalState active invalid tier ${String(invalidTier)}`,
      ).toBe(false);
      expect(stateCtrl.isThermalRescueActive()).toBe(true);
    }
    // Genuine Tier 0 integer still clears active rescue
    expect(stateCtrl.recordThermalState(2, 0.92, false, 0, 'combat')).toBe(false);
    expect(stateCtrl.isThermalRescueActive()).toBe(false);
  });

  it('Audit P2-3: non-finite tide (NaN / ±Infinity) in recordThermalState returns false without dismissing active thermal rescue or clearing manualCoolHoldMs', () => {
    const newPlayerProgress = {
      completed: false,
      aimed: true,
      shiftedThrottle: true,
      pickedCard: false,
    };

    // 1. While idle, non-finite tide never activates rescue or consumes trigger budget
    const idleCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    for (const badTide of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(idleCtrl.recordThermalState(badTide, 0.92, false, 2, 'combat')).toBe(false);
      expect(idleCtrl.isThermalRescueActive()).toBe(false);
    }

    // 2. While Tide 2 thermal rescue is active + partial manualCoolHoldMs = 180ms:
    //    synthetic NaN / ±Infinity tide returns false WITHOUT dismissing rescue or clearing manualCoolHoldMs
    const activeCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(activeCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(activeCtrl.isThermalRescueActive()).toBe(true);
    expect(activeCtrl.recordManualCoolHold(180, 0.9, false, 'combat')).toBe(false);
    expect(activeCtrl.isThermalRescueActive()).toBe(true);

    for (const badTide of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        activeCtrl.recordThermalState(badTide, 0.9, false, 2, 'combat'),
        `recordThermalState non-finite tide ${String(badTide)}`,
      ).toBe(false);
      expect(activeCtrl.isThermalRescueActive()).toBe(true);
    }

    // Subsequent 80ms manual cool hold (180 + 80 = 260 >= 250ms) STILL resolves the active rescue cleanly
    expect(activeCtrl.recordManualCoolHold(80, 0.9, false, 'combat')).toBe(true);
    expect(activeCtrl.isThermalRescueActive()).toBe(false);
    expect(
      activeCtrl.getViewState({
        phase: 'combat',
        isTouchMode: false,
        visualTimeMs: 100,
        flashEnabled: true,
        flashIntensity: 1,
      }).confirmText,
    ).toBe('控温生效 · 停火可快冷');

    // 3. Finite out-of-range tide (e.g. Tide 4) still legitimately dismisses active Tide 2 rescue
    const outOfRangeCtrl = new OnboardingFlowController({ initialProgress: newPlayerProgress });
    expect(outOfRangeCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(outOfRangeCtrl.recordManualCoolHold(180, 0.9, false, 'combat')).toBe(false);
    expect(outOfRangeCtrl.recordThermalState(4, 0.9, false, 2, 'combat')).toBe(false);
    expect(outOfRangeCtrl.isThermalRescueActive()).toBe(false);
    expect(outOfRangeCtrl.recordManualCoolHold(80, 0.9, false, 'combat')).toBe(false);
  });

  it('[Audit 88df49f9 P1] expired near_overheat banner still triggers overheat_lock rescue in the same hot episode while budget remains without double-triggering overheat_lock', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    // Complete Tide 1 onboarding & expire '✓ 上手完成' toast while preserving startedAsNewPlayer=true
    ctrl.recordCardPicked();
    ctrl.step(1300, 'combat', false);

    // 1. Trigger near_overheat on Tide 2 (trigger 1/2)
    expect(ctrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);

    // 2. Let near_overheat expire after full 7500ms while heat stays in [0.70, 0.98] (episode still active)
    ctrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(ctrl.isThermalRescueActive()).toBe(false);
    // Still near_overheat (not locked) in same hot episode MUST stay suppressed (no near_overheat spam)
    expect(ctrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(false);

    // 3. Immediately entering actual overheat lockout MUST still fire overheat_lock rescue (budget 2/2)
    expect(ctrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
    expect(ctrl.isThermalRescueActive()).toBe(true);
    const lockView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 100,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(lockView.promptText).toContain('过热锁死');

    // 4. After overheat_lock itself expires in the same episode, it MUST NOT re-trigger even on fresh ctrl with remaining budget
    const lockOnceCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    lockOnceCtrl.recordCardPicked();
    lockOnceCtrl.step(1300, 'combat', false);
    expect(lockOnceCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true); // trigger 1/2 (overheat_lock)
    lockOnceCtrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(lockOnceCtrl.isThermalRescueActive()).toBe(false);
    // Same continuous overheat episode (heat never dropped < 0.70) MUST NOT spam overheat_lock again
    expect(lockOnceCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);

    // 5. Escalation path (near_overheat -> overheat_lock BEFORE expiry) ALSO marks lock shown in episode
    const escalateCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    escalateCtrl.recordCardPicked();
    escalateCtrl.step(1300, 'combat', false);
    expect(escalateCtrl.recordThermalState(2, 0.9, false, 2, 'combat')).toBe(true); // trigger 1/2
    expect(escalateCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false); // in-place escalation
    escalateCtrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(escalateCtrl.isThermalRescueActive()).toBe(false);
    expect(escalateCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(false);
    // Cooling below 0.70 resets episode cleanly so a brand-new overheat later uses trigger 2/2
    expect(escalateCtrl.recordThermalState(2, 0.5, false, 2, 'combat')).toBe(false);
    expect(escalateCtrl.recordThermalState(2, 1.0, true, 2, 'combat')).toBe(true);
  });
});

describe('TouchControls & TouchInputTracker', () => {
  it('places TOUCH_COOL_PAD_RECT safely inside right bunker flank with >= 35 CSS px touch target on 390x844 while clearing rawY <= 850 defense-line aim', () => {
    const TURRET_TAG_RIGHT_X = 382;
    const maxDefenseAimRawY = TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y; // 850

    // Raw visual rect clearance
    expect(Object.isFrozen(TOUCH_COOL_PAD_RECT)).toBe(true);
    expect(Object.isFrozen(TOUCH_COOL_PAD_HIT_RECT)).toBe(true);
    expect(TOUCH_COOL_PAD_RECT.x).toBeGreaterThan(TURRET_TAG_RIGHT_X);
    expect(TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w).toBeLessThanOrEqual(WORLD_WIDTH);
    expect(TOUCH_COOL_PAD_RECT.y).toBeGreaterThan(DEFENSE_LINE_Y);
    expect(TOUCH_COOL_PAD_RECT.y).toBeGreaterThan(maxDefenseAimRawY);
    expect(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h).toBeLessThan(TOUCH_BOTTOM_BAR_TOP_Y);

    // Explicit TOUCH_COOL_PAD_HIT_RECT (118x54 logical, y=851..905) matches TOUCH_ARMORY_PILL_HIT_RECT vertical band
    const expandedLeft = TOUCH_COOL_PAD_HIT_RECT.x;
    const expandedRight = TOUCH_COOL_PAD_HIT_RECT.x + TOUCH_COOL_PAD_HIT_RECT.w;
    const expandedTop = TOUCH_COOL_PAD_HIT_RECT.y;
    const expandedBottom = TOUCH_COOL_PAD_HIT_RECT.y + TOUCH_COOL_PAD_HIT_RECT.h;
    const expandedW = TOUCH_COOL_PAD_HIT_RECT.w;
    const expandedH = TOUCH_COOL_PAD_HIT_RECT.h;

    expect(expandedW).toBe(118);
    expect(expandedH).toBe(54);
    expect(expandedLeft).toBe(TOUCH_COOL_PAD_RECT.x - TOUCH_COOL_PAD_SLOP_X);
    expect(expandedRight).toBe(TOUCH_COOL_PAD_RECT.x + TOUCH_COOL_PAD_RECT.w + TOUCH_COOL_PAD_SLOP_X);
    expect(expandedTop).toBe(TOUCH_COOL_PAD_RECT.y - TOUCH_COOL_PAD_SLOP_Y);
    expect(expandedTop).toBe(TOUCH_ARMORY_PILL_HIT_RECT.y);
    expect(expandedTop).toBeGreaterThan(maxDefenseAimRawY);
    expect(expandedLeft).toBeGreaterThan(TURRET_TAG_RIGHT_X);
    expect(expandedRight).toBeLessThanOrEqual(WORLD_WIDTH);
    expect(expandedTop).toBeGreaterThan(DEFENSE_LINE_Y);
    expect(expandedBottom).toBe(905);
    expect(expandedBottom).toBeLessThan(TOUCH_BOTTOM_BAR_TOP_Y);
    // Also clears bottom-bar touch slop top edges (throttle 907, a11y pills 909)
    expect(expandedBottom).toBeLessThan(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.y - TOUCH_SLOP_PX);

    // Verify real CSS tap-target size on 390x844 portrait phone (~85.2 x 39.0 CSS px)
    const mobileViewport = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });
    const cssTouchHeight = expandedH * (mobileViewport.displayHeight / WORLD_HEIGHT);
    const cssTouchWidth = expandedW * (mobileViewport.displayWidth / WORLD_WIDTH);
    expect(cssTouchHeight).toBeGreaterThanOrEqual(35);
    expect(cssTouchWidth).toBeGreaterThanOrEqual(80);

    // Hit-test verifies slop only applies in touch mode and strictly rejects rawY <= 850
    expect(hitTestTouchCoolPad(TOUCH_COOL_PAD_RECT.x - 4, TOUCH_COOL_PAD_RECT.y, false)).toBe(false);
    expect(hitTestTouchCoolPad(TOUCH_COOL_PAD_RECT.x - 4, TOUCH_COOL_PAD_RECT.y, true)).toBe(true);
    expect(hitTestTouchCoolPad(TOUCH_COOL_PAD_RECT.x, maxDefenseAimRawY, true)).toBe(false);
    expect(hitTestTouchCoolPad(TURRET_TAG_RIGHT_X, TOUCH_COOL_PAD_RECT.y + 10, true)).toBe(false);
  });

  it('applies upward finger-clearance offset and clamps cleanly in computeTouchAimPoint', () => {
    expect(TOUCH_AIM_OFFSET_Y).toBe(-42);
    expect(TOUCH_AIM_MIN_X).toBe(ROAD_LEFT - 12);
    expect(TOUCH_AIM_MAX_X).toBe(ROAD_RIGHT + 12);
    expect(TOUCH_AIM_MIN_Y).toBe(TOP_ENGAGE_Y);
    expect(TOUCH_AIM_MAX_Y).toBe(DEFENSE_LINE_Y - 12);

    // Standard playfield drag applies exact -42px upward offset
    expect(computeTouchAimPoint(270, 500)).toEqual({ x: 270, y: 458 });

    // Custom offset override
    expect(computeTouchAimPoint(270, 500, { offsetY: -60 })).toEqual({ x: 270, y: 440 });

    // Extreme values clamp cleanly inside road/engage corridor and never flip below defense line
    expect(computeTouchAimPoint(-500, -100)).toEqual({ x: TOUCH_AIM_MIN_X, y: TOUCH_AIM_MIN_Y });
    expect(computeTouchAimPoint(2000, 950)).toEqual({ x: TOUCH_AIM_MAX_X, y: TOUCH_AIM_MAX_Y });
    expect(computeTouchAimPoint(270, 900).y).toBeLessThan(DEFENSE_LINE_Y);

    // NaN / Infinity inputs return finite clamped coordinates
    const nanAim = computeTouchAimPoint(Number.NaN, Number.POSITIVE_INFINITY, {
      offsetY: Number.NaN,
    });
    expect(Number.isFinite(nanAim.x)).toBe(true);
    expect(Number.isFinite(nanAim.y)).toBe(true);
    expect(nanAim.x).toBeGreaterThanOrEqual(TOUCH_AIM_MIN_X);
    expect(nanAim.x).toBeLessThanOrEqual(TOUCH_AIM_MAX_X);
    expect(nanAim.y).toBeGreaterThanOrEqual(TOUCH_AIM_MIN_Y);
    expect(nanAim.y).toBeLessThanOrEqual(TOUCH_AIM_MAX_Y);
  });

  it('expands throttle touch hit zones without colliding with each other or AUDIO_PILL (x=382)', () => {
    const mouseRects = getTouchThrottleHitRects(DEFAULT_THROTTLE_CONTROLS_LAYOUT, false);
    const touchRects = getTouchThrottleHitRects(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);

    // Mouse mode matches exact rects
    expect(mouseRects.down).toEqual(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down);
    expect(mouseRects.up).toEqual(DEFAULT_THROTTLE_CONTROLS_LAYOUT.up);
    expect(
      hitTestTouchThrottleControl(
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.x - 4,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.y,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        false,
      ),
    ).toBeNull();

    // Touch mode expands generously
    expect(touchRects.down.w).toBeGreaterThan(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.w);
    expect(touchRects.down.h).toBe(DEFAULT_THROTTLE_CONTROLS_LAYOUT.down.h + TOUCH_SLOP_PX * 2);
    expect(touchRects.up.w).toBeGreaterThan(DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w);
    expect(touchRects.up.h).toBe(DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.h + TOUCH_SLOP_PX * 2);

    // Strict non-overlap between down, up, and AUDIO_PILL (including AUDIO_PILL touch slop)
    const downRight = touchRects.down.x + touchRects.down.w;
    const upLeft = touchRects.up.x;
    const upRight = touchRects.up.x + touchRects.up.w;
    expect(downRight).toBeLessThan(upLeft);
    expect(upRight).toBeLessThan(TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X);
    expect(upRight).toBeLessThan(TOUCH_AUDIO_PILL_LEFT_X);
    expect(touchRects.down.y).toBeGreaterThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(touchRects.down.y + touchRects.down.h).toBeLessThanOrEqual(WORLD_HEIGHT);

    // Verify hit-testing boundaries
    expect(
      hitTestTouchThrottleControl(242, 910, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBe('down');
    expect(
      hitTestTouchThrottleControl(375, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBe('up');
    expect(
      hitTestTouchThrottleControl(375, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false),
    ).toBeNull();
    // AUDIO_PILL territory must never trigger throttle 'up'
    expect(
      hitTestTouchThrottleControl(
        TOUCH_AUDIO_PILL_LEFT_X,
        930,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        true,
      ),
    ).toBeNull();
    expect(
      hitTestTouchThrottleControl(
        TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X,
        930,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        true,
      ),
    ).toBeNull();
    // Center of badge between down & up is neutral
    expect(
      hitTestTouchThrottleControl(311, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBeNull();
    // NaN coordinates safely return null
    expect(
      hitTestTouchThrottleControl(Number.NaN, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBeNull();
  });

  it('supports hitTestRectWithSlop and tap-vs-drag threshold disambiguation', () => {
    const pill = { x: 14, y: 852, w: 94, h: 28 };
    expect(hitTestRectWithSlop(6, 845, pill, 0)).toBe(false);
    expect(hitTestRectWithSlop(6, 845, pill, TOUCH_SLOP_PX)).toBe(true);
    expect(hitTestRectWithSlop(Number.NaN, 860, pill, TOUCH_SLOP_PX)).toBe(false);
    expect(hitTestRectWithSlop(20, 860, { x: 0, y: 0, w: 0, h: 10 }, TOUCH_SLOP_PX)).toBe(false);

    expect(isTouchTapWithinThreshold(200, 400, 210, 415)).toBe(true);
    expect(
      isTouchTapWithinThreshold(200, 400, 200 + TOUCH_UPGRADE_TAP_MAX_MOVE_PX, 400),
    ).toBe(true);
    expect(
      isTouchTapWithinThreshold(200, 400, 200 + TOUCH_UPGRADE_TAP_MAX_MOVE_PX + 1, 400),
    ).toBe(false);
    expect(isTouchTapWithinThreshold(Number.NaN, 400, 200, 400)).toBe(false);
  });

  it('keeps multi-touch aiming uninterrupted while a second finger taps UI pills', () => {
    const tracker = new TouchInputTracker({ initialTouchMode: false });
    expect(tracker.isTouchModeActive()).toBe(false);

    // Finger #1 starts aiming on highway
    tracker.onPointerDown({ pointerId: 1, x: 250, y: 540, wasTouch: true, role: 'aim' });
    expect(tracker.isTouchModeActive()).toBe(true);
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.getAimPointerId()).toBe(1);
    expect(tracker.getActiveAimFinger()).toEqual({
      x: 250,
      y: 540,
      aimX: 250,
      aimY: 498,
    });

    // Finger #2 taps bottom-bar [+] throttle button ('ui')
    tracker.onPointerDown({ pointerId: 2, x: 350, y: 930, wasTouch: true, role: 'ui' });
    expect(tracker.isUiPointerCaptured(2)).toBe(true);
    expect(tracker.isAimTouchActive()).toBe(true);

    // Finger #2 moving must NOT move aim
    const uiMove = tracker.onPointerMove({
      pointerId: 2,
      x: 360,
      y: 928,
      isDown: true,
      wasTouch: true,
    });
    expect(uiMove.updatedAim).toBe(false);
    expect(uiMove.aimX).toBe(250);
    expect(uiMove.aimY).toBe(498);

    // Finger #2 lifts -> Finger #1 is STILL aiming & firing uninterrupted!
    tracker.onPointerUp(2);
    expect(tracker.isUiPointerCaptured(2)).toBe(false);
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.getAimPointerId()).toBe(1);

    // Finger #1 continues dragging smoothly
    const aimMove = tracker.onPointerMove({
      pointerId: 1,
      x: 330,
      y: 460,
      isDown: true,
      wasTouch: true,
    });
    expect(aimMove).toEqual({ updatedAim: true, aimX: 330, aimY: 418 });
    expect(tracker.getActiveAimFinger()).toEqual({
      x: 330,
      y: 460,
      aimX: 330,
      aimY: 418,
    });

    // Stray synthetic mouse event never clears touch mode
    tracker.onPointerUp(1);
    expect(tracker.isAimTouchActive()).toBe(false);
    expect(tracker.getActiveAimFinger()).toBeNull();
    const syntheticHover = tracker.onPointerMove({
      pointerId: 0,
      x: 100,
      y: 100,
      isDown: false,
      wasTouch: false,
    });
    expect(syntheticHover.updatedAim).toBe(false);
    expect(tracker.isTouchModeActive()).toBe(true);
  });

  it('supports simultaneous aiming + hold-to-cool pad across two fingers cleanly', () => {
    const tracker = new TouchInputTracker({ initialTouchMode: true });

    // Finger #1 aims
    tracker.onPointerDown({ pointerId: 1, x: 220, y: 500, wasTouch: true, role: 'aim' });
    // Finger #2 holds TOUCH_COOL_PAD_RECT
    tracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });

    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.isCoolPadHeld()).toBe(true);
    expect(tracker.getCoolPointerId()).toBe(2);

    // Finger #1 can keep repositioning aim while Finger #2 vents heat
    const reposition = tracker.onPointerMove({
      pointerId: 1,
      x: 360,
      y: 420,
      isDown: true,
      wasTouch: true,
    });
    expect(reposition).toEqual({ updatedAim: true, aimX: 360, aimY: 378 });
    expect(tracker.isCoolPadHeld()).toBe(true);

    // Finger #2 wiggling on cool pad does not disturb aim
    const coolMove = tracker.onPointerMove({
      pointerId: 2,
      x: 476,
      y: 866,
      isDown: true,
      wasTouch: true,
    });
    expect(coolMove.updatedAim).toBe(false);

    // Releasing Finger #2 resumes firing while Finger #1 stays active
    tracker.onPointerUp(2);
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.getCoolPointerId()).toBeNull();
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.getActiveAimFinger()).toEqual({
      x: 360,
      y: 420,
      aimX: 360,
      aimY: 378,
    });
  });

  it('suppresses combat-held pointers across modal transitions and resets pointers without clearing touch mode', () => {
    const tracker = new TouchInputTracker({ initialTouchMode: false });

    tracker.onPointerDown({ pointerId: 1, x: 270, y: 500, wasTouch: true, role: 'aim' });
    tracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });
    expect(tracker.isTouchModeActive()).toBe(true);

    // Enter upgrade/armory/settlement modal while fingers are still held down
    tracker.beginModalSession();
    expect(tracker.isAimTouchActive()).toBe(false);
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.getActiveAimFinger()).toBeNull();
    expect(tracker.isPointerSuppressed(1)).toBe(true);
    expect(tracker.isPointerSuppressed(2)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(true);

    // Still-held Finger #1 moving is ignored
    const suppressedMove = tracker.onPointerMove({
      pointerId: 1,
      x: 300,
      y: 400,
      isDown: true,
      wasTouch: true,
    });
    expect(suppressedMove.updatedAim).toBe(false);

    // Lifting Finger #1 unsuppresses it for fresh modal taps
    tracker.onPointerUp(1);
    expect(tracker.isPointerSuppressed(1)).toBe(false);

    // resetAllPointers clears all state cleanly while preserving touch mode
    tracker.onPointerDown({ pointerId: 5, x: 260, y: 480, wasTouch: true, role: 'aim' });
    tracker.resetAllPointers();
    expect(tracker.isAimTouchActive()).toBe(false);
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.isPointerSuppressed(2)).toBe(false);
    expect(tracker.getActiveAimFinger()).toBeNull();
    expect(tracker.isTouchModeActive()).toBe(true);
  });

  it('handles secondary aim fingers, lost pointerup, desktop mouse coords, NaN inputs, and narrow layouts safely', () => {
    // 1. Desktop mouse hover/drag does NOT apply -42px touch offset
    const mouseTracker = new TouchInputTracker({ initialTouchMode: false });
    const hover = mouseTracker.onPointerMove({
      pointerId: 0,
      x: 270,
      y: 500,
      isDown: false,
      wasTouch: false,
    });
    expect(hover).toEqual({ updatedAim: true, aimX: 270, aimY: 500 });
    expect(mouseTracker.isTouchModeActive()).toBe(false);

    mouseTracker.onPointerDown({ pointerId: 0, x: 260, y: 480, wasTouch: false, role: 'aim' });
    expect(mouseTracker.isAimPointerActive()).toBe(true);
    expect(mouseTracker.isAimTouchActive()).toBe(false);
    expect(mouseTracker.getActiveAimFinger()).toBeNull();
    expect(mouseTracker.getLastAimPoint()).toEqual({ x: 260, y: 480 });
    mouseTracker.onPointerUp(0);

    // 2. Secondary aim finger does not hijack active primary aim finger AND is suppressed across modal transitions
    const touchTracker = new TouchInputTracker({ initialTouchMode: true });
    touchTracker.onPointerDown({ pointerId: 1, x: 200, y: 500, wasTouch: true, role: 'aim' });
    touchTracker.onPointerDown({ pointerId: 3, x: 400, y: 300, wasTouch: true, role: 'aim' });
    expect(touchTracker.getAimPointerId()).toBe(1);
    const strayMove = touchTracker.onPointerMove({
      pointerId: 3,
      x: 420,
      y: 280,
      isDown: true,
      wasTouch: true,
    });
    expect(strayMove.updatedAim).toBe(false);
    const scratchFinger = createTouchAimFingerScratch();
    const fingerView = touchTracker.getActiveAimFinger(scratchFinger);
    expect(fingerView).toBe(scratchFinger);
    expect(fingerView).toEqual({
      x: 200,
      y: 500,
      aimX: 200,
      aimY: 458,
    });

    // Entering a modal while BOTH primary (#1) and secondary (#3) aim fingers are held suppresses BOTH!
    touchTracker.beginModalSession();
    expect(touchTracker.isPointerSuppressed(1)).toBe(true);
    expect(touchTracker.isPointerSuppressed(3)).toBe(true);
    touchTracker.onPointerUp(1);
    touchTracker.onPointerUp(3);
    expect(touchTracker.isPointerSuppressed(1)).toBe(false);
    expect(touchTracker.isPointerSuppressed(3)).toBe(false);

    // 3. NaN move does not corrupt aim state
    touchTracker.onPointerDown({ pointerId: 1, x: 200, y: 500, wasTouch: true, role: 'aim' });
    const nanMove = touchTracker.onPointerMove({
      pointerId: 1,
      x: Number.NaN,
      y: 400,
      isDown: true,
      wasTouch: true,
    });
    expect(nanMove.updatedAim).toBe(false);
    expect(touchTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });

    // 4. Lost pointerup recovery via pointermove with isDown: false (including getCoolPointerId())
    touchTracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });
    touchTracker.onPointerDown({ pointerId: 4, x: 350, y: 930, wasTouch: true, role: 'ui' });
    expect(touchTracker.getCoolPointerId()).toBe(2);
    touchTracker.onPointerMove({ pointerId: 1, x: 200, y: 500, isDown: false, wasTouch: true });
    touchTracker.onPointerMove({ pointerId: 2, x: 470, y: 870, isDown: false, wasTouch: true });
    touchTracker.onPointerMove({ pointerId: 4, x: 350, y: 930, isDown: false, wasTouch: true });
    expect(touchTracker.isAimTouchActive()).toBe(false);
    expect(touchTracker.isCoolPadHeld()).toBe(false);
    expect(touchTracker.getCoolPointerId()).toBeNull();
    expect(touchTracker.isUiPointerCaptured(4)).toBe(false);

    // 5. Custom tightly spaced & flush-to-guard throttle layouts never bleed past rightGuardX
    const tightLayout = {
      down: { x: 250, y: 917, w: 30, h: 32 },
      badge: { x: 281, y: 917, w: 4, h: 32 },
      up: { x: 286, y: 917, w: 30, h: 32 },
    };
    const tightTouch = getTouchThrottleHitRects(tightLayout, true, 320);
    expect(tightTouch.down.x + tightTouch.down.w).toBeLessThan(tightTouch.up.x);
    expect(tightTouch.up.x + tightTouch.up.w).toBeLessThan(320);

    const flushGuardLayout = {
      down: { x: 250, y: 917, w: 38, h: 32 },
      badge: { x: 290, y: 917, w: 42, h: 32 },
      up: { x: TOUCH_AUDIO_PILL_LEFT_X - 38, y: 917, w: 38, h: 32 }, // right edge === TOUCH_AUDIO_PILL_LEFT_X
    };
    const flushTouch = getTouchThrottleHitRects(
      flushGuardLayout,
      true,
      TOUCH_AUDIO_PILL_LEFT_X,
    );
    expect(flushTouch.up.x + flushTouch.up.w).toBe(TOUCH_AUDIO_PILL_LEFT_X);
    expect(
      hitTestTouchThrottleControl(
        TOUCH_AUDIO_PILL_LEFT_X + 1,
        930,
        flushGuardLayout,
        true,
        TOUCH_AUDIO_PILL_LEFT_X,
      ),
    ).toBeNull();

    // 6. Accessibility pills with TOUCH_PILL_SLOP_X + TOUCH_SLOP_PX stay strictly disjoint
    const audioPill = { x: 390, y: 917, w: 42, h: 32 };
    const shakePill = { x: 439, y: 917, w: 42, h: 32 };
    const flashPill = { x: 488, y: 917, w: 42, h: 32 };
    expect(audioPill.x + audioPill.w + TOUCH_PILL_SLOP_X).toBeLessThan(
      shakePill.x - TOUCH_PILL_SLOP_X,
    );
    expect(shakePill.x + shakePill.w + TOUCH_PILL_SLOP_X).toBeLessThan(
      flashPill.x - TOUCH_PILL_SLOP_X,
    );
    expect(hitTestRectWithSlop(435.5, 930, audioPill, TOUCH_PILL_SLOP_X, TOUCH_SLOP_PX)).toBe(false);
    expect(hitTestRectWithSlop(435.5, 930, shakePill, TOUCH_PILL_SLOP_X, TOUCH_SLOP_PX)).toBe(false);

    // 7. Mid-drag wasTouch promotion keeps isAimTouchActive() and getActiveAimFinger() consistent
    const hybridTracker = new TouchInputTracker({ initialTouchMode: false });
    hybridTracker.onPointerDown({ pointerId: 7, x: 250, y: 500, wasTouch: false, role: 'aim' });
    expect(hybridTracker.isAimTouchActive()).toBe(false);
    const promoted = hybridTracker.onPointerMove({
      pointerId: 7,
      x: 280,
      y: 480,
      isDown: true,
      wasTouch: true,
    });
    expect(promoted).toEqual({ updatedAim: true, aimX: 280, aimY: 438 });
    expect(hybridTracker.isAimTouchActive()).toBe(true);
    expect(hybridTracker.getActiveAimFinger()).toEqual({
      x: 280,
      y: 480,
      aimX: 280,
      aimY: 438,
    });
  });

  it('mutates and returns the caller scratch reference identically in onPointerMove(ev, scratch)', () => {
    const scratch = createTouchPointerMoveScratch();
    expect(scratch).toEqual({ updatedAim: false, aimX: 0, aimY: 0 });

    const dirtyScratch = () => {
      scratch.updatedAim = true;
      scratch.aimX = -999;
      scratch.aimY = -999;
    };

    // Compare scratch-reusing tracker against an identical non-scratch tracker
    const scratchTracker = new TouchInputTracker({ initialTouchMode: false, aimOffsetY: -60 });
    const allocTracker = new TouchInputTracker({ initialTouchMode: false, aimOffsetY: -60 });

    // Desktop hover update reuses scratch reference with identical coords (including -0 normalization)
    const hoverEvent = { pointerId: 0, x: 245, y: 515, isDown: false, wasTouch: false };
    const hoverScratch = scratchTracker.onPointerMove(hoverEvent, scratch);
    const hoverAlloc = allocTracker.onPointerMove(hoverEvent);
    expect(hoverScratch).toBe(scratch);
    expect(hoverScratch).toEqual(hoverAlloc);
    expect(scratch).toEqual({ updatedAim: true, aimX: 245, aimY: 515 });

    const negZeroHover = scratchTracker.onPointerMove(
      { pointerId: 0, x: -0, y: -0, isDown: false, wasTouch: false },
      scratch,
    );
    const negZeroAlloc = allocTracker.onPointerMove({
      pointerId: 0,
      x: -0,
      y: -0,
      isDown: false,
      wasTouch: false,
    });
    expect(negZeroHover).toBe(scratch);
    expect(negZeroHover).toEqual(negZeroAlloc);
    expect(Object.is(scratch.aimX, 0)).toBe(true);
    expect(Object.is(scratch.aimY, 0)).toBe(true);

    // Desktop mouse drag (wasTouch: false, isDown: true) reuses scratch without touch offset
    scratchTracker.onPointerDown({ pointerId: -0, x: 260, y: 480, wasTouch: false, role: 'aim' });
    allocTracker.onPointerDown({ pointerId: -0, x: 260, y: 480, wasTouch: false, role: 'aim' });
    expect(Object.is(scratchTracker.getAimPointerId(), 0)).toBe(true);
    const desktopDragEvent = { pointerId: 0, x: 295, y: 440, isDown: true, wasTouch: false };
    const desktopDragScratch = scratchTracker.onPointerMove(desktopDragEvent, scratch);
    const desktopDragAlloc = allocTracker.onPointerMove(desktopDragEvent);
    expect(desktopDragScratch).toBe(scratch);
    expect(desktopDragScratch).toEqual(desktopDragAlloc);
    expect(scratch).toEqual({ updatedAim: true, aimX: 295, aimY: 440 });
    scratchTracker.onPointerUp(0);
    allocTracker.onPointerUp(0);

    // Touch drag update (normal + out-of-bounds clamped + -0 normalization) matches computeTouchAimPoint
    scratchTracker.onPointerDown({ pointerId: -0, x: -0, y: -0, wasTouch: true, role: 'aim' });
    allocTracker.onPointerDown({ pointerId: -0, x: -0, y: -0, wasTouch: true, role: 'aim' });
    expect(Object.is(scratchTracker.getAimPointerId(), 0)).toBe(true);
    const negZeroFinger = scratchTracker.getActiveAimFinger();
    expect(negZeroFinger).not.toBeNull();
    expect(Object.is(negZeroFinger?.x, 0)).toBe(true);
    expect(Object.is(negZeroFinger?.y, 0)).toBe(true);
    scratchTracker.onPointerUp(0);
    allocTracker.onPointerUp(0);

    scratchTracker.onPointerDown({ pointerId: 1, x: 270, y: 500, wasTouch: true, role: 'aim' });
    allocTracker.onPointerDown({ pointerId: 1, x: 270, y: 500, wasTouch: true, role: 'aim' });

    const dragEvent = { pointerId: 1, x: 312, y: 460, isDown: true, wasTouch: true };
    const dragScratch = scratchTracker.onPointerMove(dragEvent, scratch);
    const dragAlloc = allocTracker.onPointerMove(dragEvent);
    const expectedDrag = computeTouchAimPoint(312, 460, { offsetY: -60 });
    expect(dragScratch).toBe(scratch);
    expect(dragScratch).toEqual(dragAlloc);
    expect(scratch).toEqual({ updatedAim: true, aimX: expectedDrag.x, aimY: expectedDrag.y });

    const clampEvent = { pointerId: 1, x: -300, y: 1200, isDown: true, wasTouch: true };
    const clampScratch = scratchTracker.onPointerMove(clampEvent, scratch);
    const clampAlloc = allocTracker.onPointerMove(clampEvent);
    const expectedClamped = computeTouchAimPoint(-300, 1200, { offsetY: -60 });
    expect(clampScratch).toBe(scratch);
    expect(clampScratch).toEqual(clampAlloc);
    expect(scratch).toEqual({ updatedAim: true, aimX: expectedClamped.x, aimY: expectedClamped.y });

    // Every non-aiming move branch must overwrite dirty scratch fields to { updatedAim: false, aimX: last, aimY: last }
    scratchTracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });
    allocTracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });
    scratchTracker.onPointerDown({ pointerId: 3, x: 350, y: 930, wasTouch: true, role: 'ui' });
    allocTracker.onPointerDown({ pointerId: 3, x: 350, y: 930, wasTouch: true, role: 'ui' });
    scratchTracker.onPointerDown({ pointerId: 4, x: 380, y: 320, wasTouch: true, role: 'aim' });
    allocTracker.onPointerDown({ pointerId: 4, x: 380, y: 320, wasTouch: true, role: 'aim' });

    const nonUpdatingEvents = [
      { pointerId: 2, x: 472, y: 868, isDown: true, wasTouch: true }, // cool pad
      { pointerId: 3, x: 352, y: 928, isDown: true, wasTouch: true }, // ui captured
      { pointerId: 4, x: 390, y: 310, isDown: true, wasTouch: true }, // secondary aim
      { pointerId: 4, x: 390, y: 310, isDown: false, wasTouch: true }, // lost pointerup on secondary aim
      { pointerId: 1, x: Number.NaN, y: 400, isDown: true, wasTouch: true }, // NaN coord on active aim
      { pointerId: Number.NaN, x: 200, y: 400, isDown: true, wasTouch: true }, // non-finite pointerId
      { pointerId: 1, x: 200, y: 400, isDown: false, wasTouch: true }, // lost pointerup on active aim (no secondary held)
    ];
    for (const ev of nonUpdatingEvents) {
      dirtyScratch();
      const resScratch = scratchTracker.onPointerMove(ev, scratch);
      const resAlloc = allocTracker.onPointerMove(ev);
      expect(resScratch).toBe(scratch);
      expect(resScratch).toEqual(resAlloc);
      expect(scratch).toEqual({
        updatedAim: false,
        aimX: expectedClamped.x,
        aimY: expectedClamped.y,
      });
    }

    // Suppressed pointer after modal transition also overwrites dirty scratch in-place
    scratchTracker.onPointerDown({ pointerId: 6, x: 260, y: 460, wasTouch: true, role: 'aim' });
    allocTracker.onPointerDown({ pointerId: 6, x: 260, y: 460, wasTouch: true, role: 'aim' });
    const modalAim = computeTouchAimPoint(260, 460, { offsetY: -60 });
    scratchTracker.beginModalSession();
    allocTracker.beginModalSession();
    dirtyScratch();
    const suppressedEvent = { pointerId: 6, x: 300, y: 420, isDown: true, wasTouch: true };
    const suppressedScratch = scratchTracker.onPointerMove(suppressedEvent, scratch);
    const suppressedAlloc = allocTracker.onPointerMove(suppressedEvent);
    expect(suppressedScratch).toBe(scratch);
    expect(suppressedScratch).toEqual(suppressedAlloc);
    expect(scratch).toEqual({ updatedAim: false, aimX: modalAim.x, aimY: modalAim.y });

    // Verify duplicate property getters are removed from TouchInputTracker
    expect('touchModeActive' in scratchTracker).toBe(false);
    expect('aimPointerId' in scratchTracker).toBe(false);
    expect('coolPointerId' in scratchTracker).toBe(false);
  });

  it('P0-2: onPointerCancel clears aim/cool/UI/suppressed pointers without lockout and lifting/canceling Finger #1 smoothly promotes Finger #2 to active aim', () => {
    const tracker = new TouchInputTracker({ initialTouchMode: true });

    // 1. Cancel aim finger -> releases aim cleanly so next touch can immediately acquire aim
    tracker.onPointerDown({ pointerId: 1, x: 240, y: 500, wasTouch: true, role: 'aim' });
    tracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: true, role: 'cool' });
    tracker.onPointerDown({ pointerId: 3, x: 350, y: 930, wasTouch: true, role: 'ui' });
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.isCoolPadHeld()).toBe(true);
    expect(tracker.isUiPointerCaptured(3)).toBe(true);

    // Canceling cool pad releases cool pad without interrupting Finger #1 aim
    tracker.onPointerCancel(2);
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.getCoolPointerId()).toBeNull();
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.getAimPointerId()).toBe(1);

    // Canceling UI pointer releases UI capture cleanly
    tracker.onPointerCancel(3);
    expect(tracker.isUiPointerCaptured(3)).toBe(false);

    // Canceling aim pointer clears aim completely (no permanent aim lockout)
    tracker.onPointerCancel(1);
    expect(tracker.isAimTouchActive()).toBe(false);
    expect(tracker.isAimPointerActive()).toBe(false);
    expect(tracker.getAimPointerId()).toBeNull();
    expect(tracker.getActiveAimFinger()).toBeNull();

    // Fresh finger immediately acquires aim
    tracker.onPointerDown({ pointerId: 10, x: 260, y: 480, wasTouch: true, role: 'aim' });
    expect(tracker.getAimPointerId()).toBe(10);
    expect(tracker.isAimTouchActive()).toBe(true);

    // Modal-suppressed pointer cleared cleanly by onPointerCancel
    tracker.beginModalSession();
    expect(tracker.isPointerSuppressed(10)).toBe(true);
    tracker.onPointerCancel(10);
    expect(tracker.isPointerSuppressed(10)).toBe(false);
    tracker.onPointerCancel(Number.NaN);

    // 2. Two-finger & three-finger aim hand-off: lifting Finger #1 promotes Finger #2 (then Finger #3) seamlessly
    tracker.onPointerDown({ pointerId: 1, x: 200, y: 500, wasTouch: true, role: 'aim' });
    tracker.onPointerDown({ pointerId: 2, x: 350, y: 420, wasTouch: true, role: 'aim' });
    tracker.onPointerDown({ pointerId: 3, x: 420, y: 360, wasTouch: true, role: 'aim' });
    expect(tracker.getAimPointerId()).toBe(1);

    // Finger #2 moves while still secondary -> does not hijack Finger #1
    expect(
      tracker.onPointerMove({ pointerId: 2, x: 360, y: 410, isDown: true, wasTouch: true })
        .updatedAim,
    ).toBe(false);
    expect(tracker.getAimPointerId()).toBe(1);

    // Lift Finger #1 -> Finger #2 is immediately promoted to active aim!
    tracker.onPointerUp(1);
    expect(tracker.getAimPointerId()).toBe(2);
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.isAimPointerActive()).toBe(true);
    expect(tracker.getActiveAimFinger()).toEqual({
      x: 360,
      y: 410,
      aimX: 360,
      aimY: 368,
    });

    // Finger #2 now actively steers aim
    const handoffMove = tracker.onPointerMove({
      pointerId: 2,
      x: 310,
      y: 390,
      isDown: true,
      wasTouch: true,
    });
    expect(handoffMove).toEqual({ updatedAim: true, aimX: 310, aimY: 348 });

    // Cancel Finger #2 -> Finger #3 is promoted seamlessly!
    tracker.onPointerCancel(2);
    expect(tracker.getAimPointerId()).toBe(3);
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(tracker.getActiveAimFinger()).toEqual({
      x: 420,
      y: 360,
      aimX: 420,
      aimY: 318,
    });

    // Lift final Finger #3 -> cleanly returns to no active aim finger
    tracker.onPointerUp(3);
    expect(tracker.getAimPointerId()).toBeNull();
    expect(tracker.isAimTouchActive()).toBe(false);
    expect(tracker.isAimPointerActive()).toBe(false);
    expect(tracker.getActiveAimFinger()).toBeNull();

    // 3. Lost pointerup on active Finger #1 (isDown: false on move) while Finger #2 is held -> promotes Finger #2 instead of orphaning it!
    tracker.onPointerDown({ pointerId: 11, x: 200, y: 500, wasTouch: true, role: 'aim' });
    tracker.onPointerDown({ pointerId: 12, x: 360, y: 410, wasTouch: true, role: 'aim' });
    const lostUpScratch = createTouchPointerMoveScratch();
    const lostUpRes = tracker.onPointerMove(
      { pointerId: 11, x: 200, y: 500, isDown: false, wasTouch: true },
      lostUpScratch,
    );
    expect(lostUpRes).toBe(lostUpScratch);
    expect(lostUpRes).toEqual({ updatedAim: true, aimX: 360, aimY: 368 });
    expect(tracker.getAimPointerId()).toBe(12);
    expect(tracker.isAimTouchActive()).toBe(true);
    expect(
      tracker.onPointerMove({ pointerId: 12, x: 320, y: 390, isDown: true, wasTouch: true }),
    ).toEqual({ updatedAim: true, aimX: 320, aimY: 348 });
    tracker.onPointerUp(12);

    // 4. Mixed mouse + touch hand-off with NaN secondary coords -> never leaks out-of-bounds mouse coords into active touch aim!
    const mixedTracker = new TouchInputTracker({ initialTouchMode: false });
    mixedTracker.onPointerDown({ pointerId: 1, x: 10, y: 900, wasTouch: false, role: 'aim' });
    expect(mixedTracker.getLastAimPoint()).toEqual({ x: 10, y: 900 });
    mixedTracker.onPointerDown({ pointerId: 2, x: Number.NaN, y: 500, wasTouch: true, role: 'aim' });
    mixedTracker.onPointerUp(1);
    expect(mixedTracker.getAimPointerId()).toBe(2);
    expect(mixedTracker.isAimTouchActive()).toBe(true);
    const promotedTouchAim = mixedTracker.getLastAimPoint();
    expect(promotedTouchAim.x).toBeGreaterThanOrEqual(TOUCH_AIM_MIN_X);
    expect(promotedTouchAim.x).toBeLessThanOrEqual(TOUCH_AIM_MAX_X);
    expect(promotedTouchAim.y).toBe(458);
    expect(promotedTouchAim.y).toBeLessThanOrEqual(TOUCH_AIM_MAX_Y);
    expect(mixedTracker.getActiveAimFinger()).toEqual({
      x: TURRET_X,
      y: 500,
      aimX: TURRET_X,
      aimY: 458,
    });

    // Touch active + mouse secondary -> lifting touch promotes mouse cleanly (aimPointerWasTouch=false, no touch tether)
    mixedTracker.onPointerDown({ pointerId: 3, x: 300, y: 400, wasTouch: false, role: 'aim' });
    mixedTracker.onPointerUp(2);
    expect(mixedTracker.getAimPointerId()).toBe(3);
    expect(mixedTracker.isAimPointerActive()).toBe(true);
    expect(mixedTracker.isAimTouchActive()).toBe(false);
    expect(mixedTracker.getActiveAimFinger()).toBeNull();
    expect(mixedTracker.getLastAimPoint()).toEqual({ x: 300, y: 400 });

    // Mouse secondary with NaN coords promoted after touch lifts -> preserves finite aim coords without NaN
    mixedTracker.onPointerUp(3);
    mixedTracker.onPointerDown({ pointerId: 4, x: 200, y: 500, wasTouch: true, role: 'aim' });
    mixedTracker.onPointerDown({
      pointerId: 5,
      x: Number.NaN,
      y: Number.NaN,
      wasTouch: false,
      role: 'aim',
    });
    const nanMousePromoted = mixedTracker.onPointerMove({
      pointerId: 4,
      x: 200,
      y: 500,
      isDown: false,
      wasTouch: true,
    });
    expect(nanMousePromoted).toEqual({ updatedAim: false, aimX: 200, aimY: 458 });
    expect(mixedTracker.getAimPointerId()).toBe(5);
    expect(mixedTracker.isAimTouchActive()).toBe(false);
    expect(mixedTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });
    mixedTracker.onPointerUp(5);
  });

  it('Audit D8b: TOUCH_ARMORY_PILL_HIT_RECT & hitTestTouchArmoryPill expand armory tap target (>= 30 CSS px) with strict neighbor clearance', () => {
    const RAW_ARMORY_PILL = { x: 14, y: 852, w: 94, h: 28 };

    expect(TOUCH_ARMORY_PILL_HIT_RECT).toEqual({ x: 8, y: 851, w: 104, h: 54 });
    expect(Object.isFrozen(TOUCH_ARMORY_PILL_HIT_RECT)).toBe(true);

    // Strictly encloses raw ARMORY_PILL
    expect(TOUCH_ARMORY_PILL_HIT_RECT.x).toBeLessThanOrEqual(RAW_ARMORY_PILL.x);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y).toBeLessThanOrEqual(RAW_ARMORY_PILL.y);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.x + TOUCH_ARMORY_PILL_HIT_RECT.w).toBeGreaterThanOrEqual(
      RAW_ARMORY_PILL.x + RAW_ARMORY_PILL.w,
    );
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y + TOUCH_ARMORY_PILL_HIT_RECT.h).toBeGreaterThanOrEqual(
      RAW_ARMORY_PILL.y + RAW_ARMORY_PILL.h,
    );

    // Strict clearance from viewport edge, DEFENSE_LINE_Y, BOTTOM_BAR_TOP_Y (<= 905), TURRET_X, and TOUCH_COOL_PAD_RECT
    expect(TOUCH_ARMORY_PILL_HIT_RECT.x).toBeGreaterThanOrEqual(0);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y).toBeGreaterThan(DEFENSE_LINE_Y);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y + TOUCH_ARMORY_PILL_HIT_RECT.h).toBeLessThanOrEqual(905);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y + TOUCH_ARMORY_PILL_HIT_RECT.h).toBeLessThan(
      TOUCH_BOTTOM_BAR_TOP_Y,
    );
    expect(TOUCH_ARMORY_PILL_HIT_RECT.x + TOUCH_ARMORY_PILL_HIT_RECT.w).toBeLessThan(TURRET_X);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.x + TOUCH_ARMORY_PILL_HIT_RECT.w).toBeLessThan(
      TOUCH_COOL_PAD_RECT.x - TOUCH_COOL_PAD_SLOP_X,
    );

    // >= 30 CSS px tall at 390/540 scale (390x844 phone)
    const mobileViewport = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });
    const cssHeight = TOUCH_ARMORY_PILL_HIT_RECT.h * (mobileViewport.displayHeight / WORLD_HEIGHT);
    expect(cssHeight).toBeGreaterThanOrEqual(30);

    // Hit-test boundaries & NaN resilience
    expect(hitTestTouchArmoryPill(61, 866)).toBe(true); // raw pill center
    expect(hitTestTouchArmoryPill(8, 851)).toBe(true); // expanded top-left
    expect(hitTestTouchArmoryPill(112, 905)).toBe(true); // expanded bottom-right
    expect(hitTestTouchArmoryPill(7.9, 866)).toBe(false);
    expect(hitTestTouchArmoryPill(112.1, 866)).toBe(false);
    expect(hitTestTouchArmoryPill(61, 850.9)).toBe(false);
    expect(hitTestTouchArmoryPill(61, 905.1)).toBe(false);
    expect(hitTestTouchArmoryPill(61, 906)).toBe(false);
    expect(hitTestTouchArmoryPill(Number.NaN, 866)).toBe(false);
    expect(hitTestTouchArmoryPill(61, Number.POSITIVE_INFINITY)).toBe(false);
    expect(hitTestTouchArmoryPill(61, Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it('Audit #1: TOUCH_ARMORY_PILL_HIT_RECT has zero overlap with Lane-1 defense-line touch aiming (x in [50..116], y in [842..850]) while covering visual pill and clearing bottom bar', () => {
    const RAW_ARMORY_PILL = { x: 14, y: 852, w: 94, h: 28 };
    const maxDefenseAimRawY = TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y; // 808 - (-42) = 850
    expect(maxDefenseAimRawY).toBe(850);
    expect(TOUCH_ARMORY_PILL_HIT_RECT.y).toBeGreaterThan(maxDefenseAimRawY);

    // Every Lane-1 defense-line aim thumb point (x in [50, 116], y in [842, 850]) MUST NOT trigger Armory pill
    for (let x = ROAD_LEFT; x <= 116; x += 1) {
      for (let y = 842; y <= 850; y += 1) {
        const aim = computeTouchAimPoint(x, y);
        expect(aim.y).toBeLessThanOrEqual(TOUCH_AIM_MAX_Y);
        expect(hitTestTouchArmoryPill(x, y)).toBe(false);
      }
    }

    // Visual pill center, all 4 corners, and downward touch slop hit cleanly
    expect(hitTestTouchArmoryPill(RAW_ARMORY_PILL.x + RAW_ARMORY_PILL.w * 0.5, RAW_ARMORY_PILL.y + RAW_ARMORY_PILL.h * 0.5)).toBe(true);
    expect(hitTestTouchArmoryPill(RAW_ARMORY_PILL.x, RAW_ARMORY_PILL.y)).toBe(true);
    expect(hitTestTouchArmoryPill(RAW_ARMORY_PILL.x + RAW_ARMORY_PILL.w, RAW_ARMORY_PILL.y)).toBe(true);
    expect(hitTestTouchArmoryPill(RAW_ARMORY_PILL.x, RAW_ARMORY_PILL.y + RAW_ARMORY_PILL.h)).toBe(true);
    expect(hitTestTouchArmoryPill(RAW_ARMORY_PILL.x + RAW_ARMORY_PILL.w, RAW_ARMORY_PILL.y + RAW_ARMORY_PILL.h)).toBe(true);
    expect(hitTestTouchArmoryPill(61, 895)).toBe(true);
    expect(hitTestTouchArmoryPill(10, 892)).toBe(true);

    // Bottom edge <= 905 clears TOUCH_BOTTOM_BAR_TOP_Y (906) cleanly
    const hitBottomY = TOUCH_ARMORY_PILL_HIT_RECT.y + TOUCH_ARMORY_PILL_HIT_RECT.h;
    expect(hitBottomY).toBeLessThanOrEqual(905);
    expect(hitBottomY).toBeLessThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(isInBottomBarBand(hitBottomY)).toBe(false);
  });

  it('Audit D8b + Wave-7 BUG-2: hitTestTouchBottomBarPills expands vertical slop, reserves >= 2px inter-pill dead-zones, and resolves overlaps deterministically without array-order bias', () => {
    expect(TOUCH_BOTTOM_BAR_PILL_SLOP_Y).toBe(8);

    // 1. Real AshtideScene bottom-bar pills (7px gap): [M], [V], [B]
    const scenePills = [
      { x: 390, y: 917, w: 42, h: 32 }, // centerX = 411, span [390..432], touch [388..434]
      { x: 439, y: 917, w: 42, h: 32 }, // centerX = 460, span [439..481], touch [437..483]
      { x: 488, y: 917, w: 42, h: 32 }, // centerX = 509, span [488..530], touch [486..532]
    ] as const;

    // Expanded vertical height = 32 + 16 = 48 logical px (~34.7 CSS px on 390x844), staying inside [906, 960]
    const expandedH = scenePills[0].h + TOUCH_BOTTOM_BAR_PILL_SLOP_Y * 2;
    expect(expandedH).toBe(48);
    expect(expandedH * (390 / 540)).toBeGreaterThanOrEqual(34);
    expect(scenePills[0].y - TOUCH_BOTTOM_BAR_PILL_SLOP_Y).toBeGreaterThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(scenePills[0].y + scenePills[0].h + TOUCH_BOTTOM_BAR_PILL_SLOP_Y).toBeLessThanOrEqual(
      WORLD_HEIGHT,
    );

    // Direct hits & vertical slop bounds (909..957)
    expect(hitTestTouchBottomBarPills(404, 909, scenePills)).toBe(0);
    expect(hitTestTouchBottomBarPills(454, 957, scenePills)).toBe(1);
    expect(hitTestTouchBottomBarPills(504, 933, scenePills)).toBe(2);
    expect(hitTestTouchBottomBarPills(404, 908.9, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(454, 957.1, scenePills)).toBe(-1);

    // Outer left clears throttle [+] touch hit rect (right edge 376) with 12px dead-zone (376..388)
    const throttleTouch = getTouchThrottleHitRects(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
    expect(
      hitTestTouchBottomBarPills(throttleTouch.up.x + throttleTouch.up.w, 933, scenePills),
    ).toBe(-1);
    expect(hitTestTouchBottomBarPills(388, 933, scenePills)).toBe(0);
    expect(hitTestTouchBottomBarPills(387.9, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(532, 933, scenePills)).toBe(2);
    expect(hitTestTouchBottomBarPills(532.1, 933, scenePills)).toBe(-1);

    // 3px dead-zones across 7px gaps: [434..437] and [483..486]
    expect(hitTestTouchBottomBarPills(434, 933, scenePills)).toBe(0);
    expect(hitTestTouchBottomBarPills(435, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(435.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(436, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(437, 933, scenePills)).toBe(1);
    expect(hitTestTouchBottomBarPills(483, 933, scenePills)).toBe(1);
    expect(hitTestTouchBottomBarPills(484, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(484.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(485, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(486, 933, scenePills)).toBe(2);

    // 2. Tight 4px-gap pills: [382..426], [430..474], [478..522] -> 1px inner slop, 2px dead-zones (427..429, 475..477)
    const tightGapPills = [
      { x: 382, y: 917, w: 44, h: 32 },
      { x: 430, y: 917, w: 44, h: 32 },
      { x: 478, y: 917, w: 44, h: 32 },
    ] as const;
    expect(hitTestTouchBottomBarPills(427, 933, tightGapPills)).toBe(0);
    expect(hitTestTouchBottomBarPills(428, 933, tightGapPills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(429, 933, tightGapPills)).toBe(1);
    expect(hitTestTouchBottomBarPills(475, 933, tightGapPills)).toBe(1);
    expect(hitTestTouchBottomBarPills(476, 933, tightGapPills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(477, 933, tightGapPills)).toBe(2);

    // 3. Unequal-width adjacent pills (4px gap, midpoint 382): 2px dead-zone strictly isolates both pills
    const unequalPills = [
      { x: 300, y: 917, w: 80, h: 32 }, // centerX = 340, span [300..380], touch right 381
      { x: 384, y: 917, w: 20, h: 32 }, // centerX = 394, span [384..404], touch left 383
    ] as const;
    expect(hitTestTouchBottomBarPills(381, 933, unequalPills)).toBe(0);
    expect(hitTestTouchBottomBarPills(382, 933, unequalPills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(383, 933, unequalPills)).toBe(1);

    // 4. Reversed ordering, concentric pills, overlapping unequal-width pills,
    //    and distant non-adjacent pills keep zero array-order bias & zero slop theft
    const reversedPills = [scenePills[2], scenePills[1], scenePills[0]] as const;
    expect(hitTestTouchBottomBarPills(434, 933, reversedPills)).toBe(2); // AUDIO
    expect(hitTestTouchBottomBarPills(435.5, 933, reversedPills)).toBe(-1); // dead-zone
    expect(hitTestTouchBottomBarPills(437, 933, reversedPills)).toBe(1); // SHAKE
    expect(hitTestTouchBottomBarPills(484.5, 933, reversedPills)).toBe(-1); // dead-zone
    expect(hitTestTouchBottomBarPills(486, 933, reversedPills)).toBe(0); // FLASH

    const outerPill = { x: 400, y: 917, w: 40, h: 32 }; // centerX = 420, left = 400
    const innerPill = { x: 410, y: 917, w: 20, h: 32 }; // centerX = 420, left = 410
    expect(hitTestTouchBottomBarPills(420, 933, [outerPill, innerPill])).toBe(0);
    expect(hitTestTouchBottomBarPills(420, 933, [innerPill, outerPill])).toBe(1); // deterministic lower left X

    // Overlapping unequal-width pills clamp overlapping edge slop to 0 so narrower pill cannot steal wider pill taps
    const overlapWideLeft = { x: 300, y: 917, w: 80, h: 32 }; // [300..380], centerX = 340
    const overlapNarrowRight = { x: 376, y: 917, w: 20, h: 32 }; // [376..396], centerX = 386
    expect(hitTestTouchBottomBarPills(375, 933, [overlapWideLeft, overlapNarrowRight])).toBe(0);
    expect(hitTestTouchBottomBarPills(375, 933, [overlapNarrowRight, overlapWideLeft])).toBe(1);
    const overlapNarrowLeft = { x: 300, y: 917, w: 20, h: 32 }; // [300..320], centerX = 310
    const overlapWideRight = { x: 316, y: 917, w: 80, h: 32 }; // [316..396], centerX = 356
    expect(hitTestTouchBottomBarPills(321, 933, [overlapNarrowLeft, overlapWideRight])).toBe(1);
    expect(hitTestTouchBottomBarPills(321, 933, [overlapWideRight, overlapNarrowLeft])).toBe(0);

    const distantClusterPills = [
      { x: 14, y: 917, w: 60, h: 32 },
      ...scenePills,
    ] as const;
    expect(hitTestTouchBottomBarPills(387.9, 933, distantClusterPills)).toBe(-1); // AUDIO left stops at 388
    expect(hitTestTouchBottomBarPills(388, 933, distantClusterPills)).toBe(1); // AUDIO

    // 5. Custom slopY, empty/invalid pills, and NaN/Infinity resilience
    expect(hitTestTouchBottomBarPills(404, 916, scenePills, 0)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, 917, scenePills, 0)).toBe(0);
    expect(hitTestTouchBottomBarPills(404, 916, scenePills, -5)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, 916, scenePills, Number.NaN)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, 916, scenePills, Number.POSITIVE_INFINITY)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, -500, scenePills, Number.MAX_VALUE)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, 933, [])).toBe(-1);
    expect(
      hitTestTouchBottomBarPills(404, 933, [
        { x: Number.NaN, y: 917, w: 44, h: 32 },
        { x: 382, y: 917, w: 0, h: 32 },
        { x: 382, y: 917, w: 44, h: 32 },
      ]),
    ).toBe(2);
    expect(hitTestTouchBottomBarPills(Number.NaN, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(404, Number.NaN, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(Number.POSITIVE_INFINITY, 933, scenePills)).toBe(-1);
  });

  it('Audit D1: isInBottomBarBand guards y >= 906 and rejects NaN/Infinity', () => {
    expect(isInBottomBarBand(TOUCH_BOTTOM_BAR_TOP_Y)).toBe(true);
    expect(isInBottomBarBand(906)).toBe(true);
    expect(isInBottomBarBand(930)).toBe(true);
    expect(isInBottomBarBand(WORLD_HEIGHT)).toBe(true);
    expect(isInBottomBarBand(905.999)).toBe(false);
    expect(isInBottomBarBand(DEFENSE_LINE_Y)).toBe(false);
    expect(isInBottomBarBand(0)).toBe(false);
    expect(isInBottomBarBand(-10)).toBe(false);
    expect(isInBottomBarBand(Number.NaN)).toBe(false);
    expect(isInBottomBarBand(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isInBottomBarBand(Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it('Audit D1 (Hybrid laptop): exitTouchModeOnMouse rejects emulated mouse (< 500ms) or held touch, and exits cleanly after >= 500ms quiet', () => {
    expect(TOUCH_MODE_MOUSE_EXIT_QUIET_MS).toBe(500);

    // 1. Full timestamped touch lifecycle: rejects while held & within < 500ms, exits cleanly at >= 500ms
    const tracker = new TouchInputTracker({ initialTouchMode: false });
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.exitTouchModeOnMouse(1000)).toBe(false); // already false

    tracker.onPointerDown({
      pointerId: 1,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    expect(tracker.isTouchModeActive()).toBe(true);
    expect(tracker.hasActiveTouchPointer()).toBe(true);

    // Even far in the future, held touch finger MUST prevent exiting touch mode
    expect(tracker.exitTouchModeOnMouse(10_000)).toBe(false);
    expect(tracker.isTouchModeActive()).toBe(true);

    // Touch drag & lift refresh last touch activity timestamp
    tracker.onPointerMove({
      pointerId: 1,
      x: 290,
      y: 480,
      isDown: true,
      wasTouch: true,
      nowMs: 1100,
    });
    tracker.onPointerUp(1, 1200);
    expect(tracker.hasActiveTouchPointer()).toBe(false);

    // Emulated compatibility mouse events < 500ms after lift are rejected
    expect(tracker.exitTouchModeOnMouse(1210)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(1699)).toBe(false);
    expect(tracker.isTouchModeActive()).toBe(true);

    // Non-finite inputs never corrupt or falsely exit touch mode
    expect(tracker.exitTouchModeOnMouse(Number.NaN)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(Number.POSITIVE_INFINITY)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(2000, Number.NaN)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(2000, Number.POSITIVE_INFINITY)).toBe(false);
    expect(tracker.isTouchModeActive()).toBe(true);

    // Genuine mouse input at >= 500ms exits touch mode cleanly and restores desktop hover aiming
    expect(tracker.exitTouchModeOnMouse(1700)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(false);
    expect(tracker.exitTouchModeOnMouse(1800)).toBe(false); // idempotent once exited
    const desktopHover = tracker.onPointerMove({
      pointerId: 0,
      x: 310,
      y: 440,
      isDown: false,
      wasTouch: false,
    });
    expect(desktopHover).toEqual({ updatedAim: true, aimX: 310, aimY: 440 });

    // 2. Non-aim touch fingers (cool pad, UI pill) keep hasActiveTouchPointer() true while held,
    //    and beginModalSession() anchors touch activity while clearing activeTouchPointerIds (R26-7)
    tracker.onPointerDown({
      pointerId: 2,
      x: 470,
      y: 870,
      wasTouch: true,
      role: 'cool',
      nowMs: 2000,
    });
    expect(tracker.isTouchModeActive()).toBe(true);
    expect(tracker.hasActiveTouchPointer()).toBe(true);
    expect(tracker.exitTouchModeOnMouse(2400)).toBe(false);
    tracker.onPointerCancel(2, 2400);
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.exitTouchModeOnMouse(2899)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(2900)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(false);

    // UI pill hold from t=3000 blocks mouse exit at t=5000; 0-arg beginModalSession() anchors touch activity
    // so immediate compatibility mouse (t=5016) cannot kill touchMode, while dropped pointerup recovers at t=5516
    tracker.onPointerDown({
      pointerId: 20,
      x: 350,
      y: 930,
      wasTouch: true,
      role: 'ui',
      nowMs: 3000,
    });
    expect(tracker.hasActiveTouchPointer()).toBe(true);
    expect(tracker.exitTouchModeOnMouse(5000)).toBe(false);

    tracker.beginModalSession();
    expect(tracker.isPointerSuppressed(20)).toBe(true);
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.exitTouchModeOnMouse(5016)).toBe(false); // anchors modal touch release at 5016
    expect(tracker.isPointerSuppressed(20)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(true);
    expect(tracker.exitTouchModeOnMouse(5515)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(5516)).toBe(true); // dropped-pointerup recovery >= 500ms after anchor
    expect(tracker.isTouchModeActive()).toBe(false);
    expect(tracker.isPointerSuppressed(20)).toBe(false);

    // Delivered pointercancel on a suppressed touch finger after timestamped beginModalSession(6200) refreshes quiet window
    tracker.onPointerDown({
      pointerId: 21,
      x: 350,
      y: 930,
      wasTouch: true,
      role: 'ui',
      nowMs: 6000,
    });
    tracker.beginModalSession(6200);
    expect(tracker.isPointerSuppressed(21)).toBe(true);
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.exitTouchModeOnMouse(6500)).toBe(false);
    tracker.onPointerCancel(21, 6500);
    expect(tracker.isPointerSuppressed(21)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(6999)).toBe(false);
    expect(tracker.exitTouchModeOnMouse(7000)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(false);

    // 3. Explicit recordTouchActivity + custom minQuietMs works seamlessly
    const explicitTracker = new TouchInputTracker({ initialTouchMode: false });
    explicitTracker.onPointerDown({ pointerId: 3, x: 250, y: 500, wasTouch: true, role: 'ui' });
    explicitTracker.onPointerUp(3);
    explicitTracker.recordTouchActivity(3000);
    expect(explicitTracker.hasActiveTouchPointer()).toBe(false);
    expect(explicitTracker.exitTouchModeOnMouse(3799, 800)).toBe(false);
    expect(explicitTracker.exitTouchModeOnMouse(3800, 800)).toBe(true);
    expect(explicitTracker.isTouchModeActive()).toBe(false);

    // 4. Sustained timestamped mouse hover via onPointerMove exits touch mode after quiet window without flickering early
    const hoverTracker = new TouchInputTracker({ initialTouchMode: false });
    hoverTracker.onPointerDown({
      pointerId: 4,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    hoverTracker.onPointerUp(4, 1000);
    const earlyEmulatedHover = hoverTracker.onPointerMove({
      pointerId: 0,
      x: 300,
      y: 420,
      isDown: false,
      wasTouch: false,
      nowMs: 1450,
    });
    expect(earlyEmulatedHover.updatedAim).toBe(false);
    expect(hoverTracker.isTouchModeActive()).toBe(true);

    const genuineMouseHover = hoverTracker.onPointerMove({
      pointerId: 0,
      x: 300,
      y: 420,
      isDown: false,
      wasTouch: false,
      nowMs: 1500,
    });
    expect(hoverTracker.isTouchModeActive()).toBe(false);
    expect(genuineMouseHover).toEqual({ updatedAim: true, aimX: 300, aimY: 420 });

    // 5. Untimestamped touch safely anchors on first emulated mouse probe and exits after >= 500ms
    const untimestampedTracker = new TouchInputTracker({ initialTouchMode: false });
    untimestampedTracker.onPointerDown({ pointerId: 5, x: 260, y: 500, wasTouch: true, role: 'aim' });
    untimestampedTracker.onPointerUp(5);
    expect(untimestampedTracker.exitTouchModeOnMouse(2000)).toBe(false); // anchors at 2000
    expect(untimestampedTracker.exitTouchModeOnMouse(2499)).toBe(false);
    expect(untimestampedTracker.exitTouchModeOnMouse(2500)).toBe(true);
    expect(untimestampedTracker.isTouchModeActive()).toBe(false);

    // 6. Genuine timestamped mouse click (onPointerDown wasTouch:false) rejects early emulated mousedown and exits after >= 500ms
    const clickTracker = new TouchInputTracker({ initialTouchMode: false });
    clickTracker.onPointerDown({
      pointerId: 6,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    clickTracker.onPointerUp(6, 1000);
    clickTracker.onPointerDown({
      pointerId: 0,
      x: 280,
      y: 460,
      wasTouch: false,
      role: 'aim',
      nowMs: 1200,
    });
    expect(clickTracker.isTouchModeActive()).toBe(true);
    clickTracker.onPointerUp(0, 1250);
    clickTracker.onPointerDown({
      pointerId: 0,
      x: 280,
      y: 460,
      wasTouch: false,
      role: 'aim',
      nowMs: 1500,
    });
    expect(clickTracker.isTouchModeActive()).toBe(false);
    clickTracker.onPointerUp(0, 1550);

    // 7. Audit DEFECT-6: initialTouchMode: true anchors on first mouse event and stays active for full 500ms quiet window,
    //    while explicit minQuietMs=0 still exits immediately
    const hybridBootTracker = new TouchInputTracker({ initialTouchMode: true });
    expect(hybridBootTracker.hasActiveTouchPointer()).toBe(false);
    expect(hybridBootTracker.exitTouchModeOnMouse(16)).toBe(false); // anchors startup synthetic mouse at 16ms
    expect(hybridBootTracker.isTouchModeActive()).toBe(true);
    expect(hybridBootTracker.exitTouchModeOnMouse(515)).toBe(false); // 499ms elapsed -> still touch mode
    expect(hybridBootTracker.isTouchModeActive()).toBe(true);
    expect(hybridBootTracker.exitTouchModeOnMouse(516)).toBe(true); // 500ms elapsed -> exits cleanly
    expect(hybridBootTracker.isTouchModeActive()).toBe(false);

    const immediateBootExitTracker = new TouchInputTracker({ initialTouchMode: true });
    expect(immediateBootExitTracker.exitTouchModeOnMouse(16, 0)).toBe(true);
    expect(immediateBootExitTracker.isTouchModeActive()).toBe(false);

    // 8. Red-Team Fix #3: stray untracked touch onPointerMove never leaks into activeTouchPointerIds,
    //    while tracked mid-drag wasTouch promotion IS tracked until lifted
    const orphanTracker = new TouchInputTracker({ initialTouchMode: false });
    orphanTracker.onPointerMove({
      pointerId: 99,
      x: 250,
      y: 500,
      isDown: true,
      wasTouch: true,
      nowMs: 1000,
    });
    expect(orphanTracker.isTouchModeActive()).toBe(true);
    expect(orphanTracker.hasActiveTouchPointer()).toBe(false);
    expect(orphanTracker.exitTouchModeOnMouse(1499)).toBe(false);
    expect(orphanTracker.exitTouchModeOnMouse(1500)).toBe(true);
    expect(orphanTracker.isTouchModeActive()).toBe(false);

    orphanTracker.onPointerDown({
      pointerId: 7,
      x: 250,
      y: 500,
      wasTouch: false,
      role: 'aim',
      nowMs: 1600,
    });
    expect(orphanTracker.hasActiveTouchPointer()).toBe(false);
    orphanTracker.onPointerMove({
      pointerId: 7,
      x: 280,
      y: 480,
      isDown: true,
      wasTouch: true,
      nowMs: 1700,
    });
    expect(orphanTracker.isTouchModeActive()).toBe(true);
    expect(orphanTracker.hasActiveTouchPointer()).toBe(true);
    expect(orphanTracker.exitTouchModeOnMouse(5000)).toBe(false);
    orphanTracker.onPointerUp(7, 1900);
    expect(orphanTracker.hasActiveTouchPointer()).toBe(false);
    expect(orphanTracker.exitTouchModeOnMouse(2399)).toBe(false);
    expect(orphanTracker.exitTouchModeOnMouse(2400)).toBe(true);

    // 9. Red-Team Fix #4: long hold (>500ms) + untimestamped onPointerUp/onPointerCancel anchors release
    //    so immediate compatibility mouse (16ms later) cannot prematurely exit touchMode
    const longHoldTracker = new TouchInputTracker({ initialTouchMode: false });
    longHoldTracker.onPointerDown({
      pointerId: 1,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    longHoldTracker.onPointerUp(1); // held until t=3000 without passing nowMs
    expect(longHoldTracker.hasActiveTouchPointer()).toBe(false);
    expect(longHoldTracker.exitTouchModeOnMouse(3016)).toBe(false); // 16ms compatibility mouse anchored
    expect(longHoldTracker.exitTouchModeOnMouse(3515)).toBe(false);
    expect(longHoldTracker.exitTouchModeOnMouse(3516)).toBe(true);

    longHoldTracker.onPointerDown({
      pointerId: 2,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'cool',
      nowMs: 4000,
    });
    longHoldTracker.onPointerCancel(2, Number.NaN); // invalid nowMs on active touch cancel also anchors
    expect(longHoldTracker.exitTouchModeOnMouse(6016)).toBe(false);
    expect(longHoldTracker.exitTouchModeOnMouse(6515)).toBe(false);
    expect(longHoldTracker.exitTouchModeOnMouse(6516)).toBe(true);

    // 10. Red-Team Fix #5: reject negative nowMs, accept 0/-0, reject backward timestamps, and honor minQuietMs <= 0
    const tsTracker = new TouchInputTracker({ initialTouchMode: true });
    expect(tsTracker.exitTouchModeOnMouse(-1)).toBe(false);
    expect(tsTracker.exitTouchModeOnMouse(-1, 0)).toBe(false);
    expect(tsTracker.isTouchModeActive()).toBe(true);
    const negHover = tsTracker.onPointerMove({
      pointerId: 0,
      x: 260,
      y: 450,
      isDown: false,
      wasTouch: false,
      nowMs: -5,
    });
    expect(negHover.updatedAim).toBe(false);
    expect(tsTracker.isTouchModeActive()).toBe(true);

    // Negative touch timestamps never corrupt activity clock; untimestamped fallback anchors cleanly
    tsTracker.onPointerDown({
      pointerId: 8,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: -10,
    });
    tsTracker.onPointerUp(8, -5);
    expect(tsTracker.exitTouchModeOnMouse(100)).toBe(false);
    expect(tsTracker.exitTouchModeOnMouse(599)).toBe(false);
    expect(tsTracker.exitTouchModeOnMouse(600)).toBe(true);

    // Valid timestamp 0 / -0 and backward-clock rejection even at minQuietMs = 0
    const zeroTsTracker = new TouchInputTracker({ initialTouchMode: false });
    zeroTsTracker.onPointerDown({
      pointerId: 9,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: -0,
    });
    zeroTsTracker.onPointerUp(9, 0);
    expect(zeroTsTracker.exitTouchModeOnMouse(499)).toBe(false);
    expect(zeroTsTracker.exitTouchModeOnMouse(0, 0)).toBe(true);

    zeroTsTracker.onPointerDown({
      pointerId: 10,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    zeroTsTracker.onPointerUp(10, 1000);
    expect(zeroTsTracker.exitTouchModeOnMouse(999, 0)).toBe(false); // backward clock rejected
    expect(zeroTsTracker.exitTouchModeOnMouse(1000, 0)).toBe(true);

    // minQuietMs <= 0 exits immediately even after untimestamped touch (while anchoring timestamp)
    const zeroQuietTracker = new TouchInputTracker({ initialTouchMode: false });
    zeroQuietTracker.onPointerDown({ pointerId: 11, x: 260, y: 500, wasTouch: true, role: 'aim' });
    zeroQuietTracker.onPointerUp(11);
    expect(zeroQuietTracker.exitTouchModeOnMouse(2000, 0)).toBe(true);
    expect(zeroQuietTracker.isTouchModeActive()).toBe(false);

    zeroQuietTracker.onPointerDown({ pointerId: 12, x: 260, y: 500, wasTouch: true, role: 'aim' });
    zeroQuietTracker.onPointerUp(12);
    expect(zeroQuietTracker.exitTouchModeOnMouse(2500, -10)).toBe(true);
    expect(zeroQuietTracker.isTouchModeActive()).toBe(false);
  });

  it('R26-7: 200 modal transitions with dropped pointerup keep hasActiveTouchPointer() false, bound suppressedPointerIds <= 16 (FIFO), and allow mouse exit after >= 500ms', () => {
    expect(MAX_SUPPRESSED_POINTERS).toBe(16);
    const tracker = new TouchInputTracker({ initialTouchMode: false });
    const roles = ['aim', 'cool', 'ui'] as const;

    for (let i = 1; i <= 200; i += 1) {
      const role = roles[(i - 1) % roles.length]!;
      const nowMs = i * 10;
      tracker.onPointerDown({
        pointerId: i,
        x: role === 'cool' ? 470 : 270,
        y: role === 'cool' ? 870 : role === 'ui' ? 930 : 500,
        wasTouch: true,
        role,
        nowMs,
      });
      expect(tracker.hasActiveTouchPointer()).toBe(true);

      // Modal opens and browser drops pointerup!
      tracker.beginModalSession();
      expect(tracker.hasActiveTouchPointer()).toBe(false);
      expect(tracker.isPointerSuppressed(i)).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(true);
    }

    // Suppressed pointer set is strictly bounded to <= 16 with FIFO eviction (1..184 evicted, 185..200 retained)
    let suppressedCount = 0;
    for (let i = 1; i <= 200; i += 1) {
      const isSuppressed = tracker.isPointerSuppressed(i);
      if (isSuppressed) {
        suppressedCount += 1;
      }
      if (i <= 184) {
        expect(isSuppressed).toBe(false);
      } else {
        expect(isSuppressed).toBe(true);
      }
    }
    expect(suppressedCount).toBe(16);
    expect(tracker.hasActiveTouchPointer()).toBe(false);

    // Moving a still-held suppressed finger remains ignored AND never re-leaks activeTouchPointerIds
    const movedSuppressed = tracker.onPointerMove({
      pointerId: 200,
      x: 310,
      y: 440,
      isDown: true,
      wasTouch: true,
      nowMs: 2100,
    });
    expect(movedSuppressed.updatedAim).toBe(false);
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.isPointerSuppressed(200)).toBe(true);

    // Quiet window (< 500ms after last touch activity at 2100ms) rejects mouse exit,
    // and >= 500ms exits cleanly while clearing stale suppressedPointerIds!
    expect(tracker.exitTouchModeOnMouse(2599)).toBe(false);
    expect(tracker.isTouchModeActive()).toBe(true);
    expect(tracker.exitTouchModeOnMouse(2600)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(false);
    for (let i = 185; i <= 200; i += 1) {
      expect(tracker.isPointerSuppressed(i)).toBe(false);
    }

    // Pure dropped-pointerup recovery after 200 modal cycles WITHOUT any post-modal touch onPointerMove:
    // (a) 0-arg beginModalSession() anchors on first mouse event and recovers >= 500ms later
    const pureDroppedUntimed = new TouchInputTracker({ initialTouchMode: false });
    for (let i = 1; i <= 200; i += 1) {
      pureDroppedUntimed.onPointerDown({
        pointerId: i,
        x: 270,
        y: 500,
        wasTouch: true,
        role: roles[(i - 1) % roles.length]!,
        nowMs: i * 10,
      });
      pureDroppedUntimed.beginModalSession();
      expect(pureDroppedUntimed.hasActiveTouchPointer()).toBe(false);
    }
    expect(pureDroppedUntimed.exitTouchModeOnMouse(3000)).toBe(false); // anchors untimestamped modal touch
    expect(pureDroppedUntimed.isPointerSuppressed(200)).toBe(true);
    expect(pureDroppedUntimed.exitTouchModeOnMouse(3499)).toBe(false);
    expect(pureDroppedUntimed.exitTouchModeOnMouse(3500)).toBe(true);
    expect(pureDroppedUntimed.isTouchModeActive()).toBe(false);
    for (let i = 185; i <= 200; i += 1) {
      expect(pureDroppedUntimed.isPointerSuppressed(i)).toBe(false);
    }

    // (b) Timestamped beginModalSession(nowMs) recovers on the very first mouse event >= 500ms after modal open
    const pureDroppedTimed = new TouchInputTracker({ initialTouchMode: false });
    for (let i = 1; i <= 200; i += 1) {
      const nowMs = i * 10;
      pureDroppedTimed.onPointerDown({
        pointerId: i,
        x: 270,
        y: 500,
        wasTouch: true,
        role: roles[(i - 1) % roles.length]!,
        nowMs,
      });
      pureDroppedTimed.beginModalSession(nowMs);
      expect(pureDroppedTimed.hasActiveTouchPointer()).toBe(false);
    }
    expect(pureDroppedTimed.exitTouchModeOnMouse(2499)).toBe(false);
    expect(pureDroppedTimed.exitTouchModeOnMouse(2500)).toBe(true);
    expect(pureDroppedTimed.isTouchModeActive()).toBe(false);
    for (let i = 185; i <= 200; i += 1) {
      expect(pureDroppedTimed.isPointerSuppressed(i)).toBe(false);
    }

    // Map<number, boolean> mouse-vs-touch release:
    // 1. Releasing a suppressed MOUSE pointer via onPointerUp clears suppression WITHOUT polluting touch timestamps
    const suppressedMouseUpTracker = new TouchInputTracker({ initialTouchMode: false });
    suppressedMouseUpTracker.onPointerDown({
      pointerId: 1,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    suppressedMouseUpTracker.onPointerUp(1, 1000);
    suppressedMouseUpTracker.onPointerDown({
      pointerId: 0,
      x: 260,
      y: 450,
      wasTouch: false,
      role: 'aim',
      nowMs: 1200,
    });
    suppressedMouseUpTracker.beginModalSession();
    expect(suppressedMouseUpTracker.isPointerSuppressed(0)).toBe(true);
    suppressedMouseUpTracker.onPointerUp(0, 1400);
    expect(suppressedMouseUpTracker.isPointerSuppressed(0)).toBe(false);
    expect(suppressedMouseUpTracker.exitTouchModeOnMouse(1500)).toBe(true); // lastTouch(1000) + 500ms
    expect(suppressedMouseUpTracker.isTouchModeActive()).toBe(false);

    // 2. Releasing a suppressed MOUSE pointer via onPointerMove(isDown: false, wasTouch: false) also does NOT pollute touch timestamps
    const suppressedMouseMoveTracker = new TouchInputTracker({ initialTouchMode: false });
    suppressedMouseMoveTracker.onPointerDown({
      pointerId: 1,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    suppressedMouseMoveTracker.onPointerUp(1, 1000);
    suppressedMouseMoveTracker.onPointerDown({
      pointerId: 0,
      x: 260,
      y: 450,
      wasTouch: false,
      role: 'aim',
      nowMs: 1200,
    });
    suppressedMouseMoveTracker.beginModalSession();
    expect(suppressedMouseMoveTracker.isPointerSuppressed(0)).toBe(true);
    const suppressedMouseLift = suppressedMouseMoveTracker.onPointerMove({
      pointerId: 0,
      x: 260,
      y: 450,
      isDown: false,
      wasTouch: false,
      nowMs: 1400,
    });
    expect(suppressedMouseLift.updatedAim).toBe(false);
    expect(suppressedMouseMoveTracker.isPointerSuppressed(0)).toBe(false);
    expect(suppressedMouseMoveTracker.exitTouchModeOnMouse(1500)).toBe(true);
    expect(suppressedMouseMoveTracker.isTouchModeActive()).toBe(false);

    // 3. Releasing a suppressed TOUCH pointer via lost-pointerup onPointerMove(isDown: false, wasTouch: false)
    //    clears suppression AND refreshes (timestamped) or anchors (untimestamped) touch activity
    const suppressedTouchMoveTimed = new TouchInputTracker({ initialTouchMode: false });
    suppressedTouchMoveTimed.onPointerDown({
      pointerId: 7,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    suppressedTouchMoveTimed.beginModalSession(1500);
    expect(suppressedTouchMoveTimed.isPointerSuppressed(7)).toBe(true);
    const lostUpTimed = suppressedTouchMoveTimed.onPointerMove({
      pointerId: 7,
      x: 270,
      y: 500,
      isDown: false,
      wasTouch: false,
      nowMs: 2200,
    });
    expect(lostUpTimed.updatedAim).toBe(false);
    expect(suppressedTouchMoveTimed.isPointerSuppressed(7)).toBe(false);
    expect(suppressedTouchMoveTimed.exitTouchModeOnMouse(2699)).toBe(false);
    expect(suppressedTouchMoveTimed.exitTouchModeOnMouse(2700)).toBe(true);

    const suppressedTouchMoveUntimed = new TouchInputTracker({ initialTouchMode: false });
    suppressedTouchMoveUntimed.onPointerDown({
      pointerId: 8,
      x: 270,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    suppressedTouchMoveUntimed.beginModalSession(1500);
    expect(suppressedTouchMoveUntimed.isPointerSuppressed(8)).toBe(true);
    const lostUpUntimed = suppressedTouchMoveUntimed.onPointerMove({
      pointerId: 8,
      x: 270,
      y: 500,
      isDown: false,
      wasTouch: false,
    });
    expect(lostUpUntimed.updatedAim).toBe(false);
    expect(suppressedTouchMoveUntimed.isPointerSuppressed(8)).toBe(false);
    expect(suppressedTouchMoveUntimed.exitTouchModeOnMouse(3000)).toBe(false); // anchored at 3000
    expect(suppressedTouchMoveUntimed.exitTouchModeOnMouse(3499)).toBe(false);
    expect(suppressedTouchMoveUntimed.exitTouchModeOnMouse(3500)).toBe(true);
  });

  it('Audit DEFECT-6: initialTouchMode survives startup synthetic mouse for 500ms and compatibility pointerdown never drops touchMode mid-cool-pad or aim hold', () => {
    // 1. Startup synthetic mouse hover at t=16ms & t=515ms must not kill initialTouchMode: true; exits at t=516ms
    const startupTracker = new TouchInputTracker({ initialTouchMode: true });
    const earlyHover = startupTracker.onPointerMove({
      pointerId: 0,
      x: 270,
      y: 450,
      isDown: false,
      wasTouch: false,
      nowMs: 16,
    });
    expect(earlyHover.updatedAim).toBe(false);
    expect(startupTracker.isTouchModeActive()).toBe(true);

    const midHover = startupTracker.onPointerMove({
      pointerId: 0,
      x: 280,
      y: 440,
      isDown: false,
      wasTouch: false,
      nowMs: 515,
    });
    expect(midHover.updatedAim).toBe(false);
    expect(startupTracker.isTouchModeActive()).toBe(true);

    const genuineHover = startupTracker.onPointerMove({
      pointerId: 0,
      x: 290,
      y: 430,
      isDown: false,
      wasTouch: false,
      nowMs: 516,
    });
    expect(startupTracker.isTouchModeActive()).toBe(false);
    expect(genuineHover).toEqual({ updatedAim: true, aimX: 290, aimY: 430 });

    // Explicit minQuietMs = 0 exits immediately on fresh initialTouchMode: true
    const immediateTracker = new TouchInputTracker({ initialTouchMode: true });
    expect(immediateTracker.exitTouchModeOnMouse(16, 0)).toBe(true);
    expect(immediateTracker.isTouchModeActive()).toBe(false);

    // 2. Compatibility mouse pointerdown reusing same pointerId mid-cool-pad hold (> 500ms later) MUST NOT drop touchMode
    const coolHoldTracker = new TouchInputTracker({ initialTouchMode: false });
    coolHoldTracker.onPointerDown({
      pointerId: 1,
      x: 470,
      y: 870,
      wasTouch: true,
      role: 'cool',
      nowMs: 1000,
    });
    expect(coolHoldTracker.isTouchModeActive()).toBe(true);
    expect(coolHoldTracker.isCoolPadHeld()).toBe(true);

    // Compatibility mouse pointerdown reuses pointerId=1 at t=2000 (> 500ms after t=1000)
    coolHoldTracker.onPointerDown({
      pointerId: 1,
      x: 470,
      y: 870,
      wasTouch: false,
      role: 'cool',
      nowMs: 2000,
    });
    expect(coolHoldTracker.isTouchModeActive()).toBe(true);
    expect(coolHoldTracker.isCoolPadHeld()).toBe(true);
    // Subsequent synthetic mouse move while cool pad is still held also cannot drop touchMode
    expect(coolHoldTracker.exitTouchModeOnMouse(3000)).toBe(false);
    expect(coolHoldTracker.isTouchModeActive()).toBe(true);

    // Releasing cool pad allows genuine mouse exit cleanly
    coolHoldTracker.onPointerUp(1, 3000);
    expect(coolHoldTracker.isCoolPadHeld()).toBe(false);
    expect(coolHoldTracker.exitTouchModeOnMouse(3600)).toBe(true);
    expect(coolHoldTracker.isTouchModeActive()).toBe(false);

    // 3. Compatibility mouse pointerdown reusing same pointerId mid-aim-touch hold (> 500ms later) MUST NOT drop touchMode
    //    AND refreshes lastTouchActivityMs so subsequent mouse events honor the full 500ms quiet window
    const aimHoldTracker = new TouchInputTracker({ initialTouchMode: false });
    aimHoldTracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    expect(aimHoldTracker.isAimTouchActive()).toBe(true);
    aimHoldTracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 500,
      wasTouch: false,
      role: 'aim',
      nowMs: 2000,
    });
    expect(aimHoldTracker.isTouchModeActive()).toBe(true);
    expect(aimHoldTracker.exitTouchModeOnMouse(2016)).toBe(false);
    expect(aimHoldTracker.exitTouchModeOnMouse(2499)).toBe(false);
    aimHoldTracker.onPointerUp(1, 2499);
    expect(aimHoldTracker.exitTouchModeOnMouse(2499)).toBe(false);
    expect(aimHoldTracker.exitTouchModeOnMouse(2500)).toBe(true);
    expect(aimHoldTracker.isTouchModeActive()).toBe(false);

    // Untimestamped compatibility mouse pointerdown reusing an active touch pointerId also anchors cleanly
    const aimHoldUntimedTracker = new TouchInputTracker({ initialTouchMode: false });
    aimHoldUntimedTracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 1000,
    });
    aimHoldUntimedTracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 500,
      wasTouch: false,
      role: 'aim',
    });
    expect(aimHoldUntimedTracker.isTouchModeActive()).toBe(true);
    aimHoldUntimedTracker.onPointerUp(1);
    expect(aimHoldUntimedTracker.exitTouchModeOnMouse(3000)).toBe(false); // anchored at 3000
    expect(aimHoldUntimedTracker.exitTouchModeOnMouse(3499)).toBe(false);
    expect(aimHoldUntimedTracker.exitTouchModeOnMouse(3500)).toBe(true);
  });

  it('detectInitialTouchMode accurately separates coarse-only mobile devices from desktop/hybrid laptops with safe fallbacks', () => {
    // 1. Coarse-only phone/tablet -> true
    expect(
      detectInitialTouchMode({
        matchMedia: (query) => ({ matches: query === '(pointer: coarse)' }),
        maxTouchPoints: 5,
        innerWidth: 390,
      }),
    ).toBe(true);

    // 2. Fine desktop pointer (even on a narrow browser window) -> false
    expect(
      detectInitialTouchMode({
        matchMedia: (query) => ({ matches: query === '(pointer: fine)' }),
        maxTouchPoints: 0,
        innerWidth: 500,
      }),
    ).toBe(false);

    // 3. Hybrid Windows touchscreen laptop (both coarse and fine match) -> false
    expect(
      detectInitialTouchMode({
        matchMedia: (query) => ({
          matches: query === '(pointer: coarse)' || query === '(pointer: fine)',
        }),
        maxTouchPoints: 10,
        innerWidth: 800,
      }),
    ).toBe(false);

    // 4. Throwing matchMedia + narrow touch fallback (<= 900px) -> true; inconclusive matchMedia also falls back
    expect(
      detectInitialTouchMode({
        matchMedia: () => {
          throw new Error('matchMedia unavailable');
        },
        maxTouchPoints: 5,
        innerWidth: 390,
      }),
    ).toBe(true);
    expect(
      detectInitialTouchMode({
        matchMedia: () => undefined,
        maxTouchPoints: 1,
        innerWidth: 900,
      }),
    ).toBe(true);

    // 5. Wide touch fallback (innerWidth > 900, e.g. 1280px touchscreen desktop/laptop) -> false
    expect(
      detectInitialTouchMode({
        maxTouchPoints: 10,
        innerWidth: 1280,
      }),
    ).toBe(false);
    expect(
      detectInitialTouchMode({
        matchMedia: () => null,
        maxTouchPoints: 10,
        innerWidth: 901,
      }),
    ).toBe(false);

    // 6. Node/Vitest env with no matchMedia and no maxTouchPoints (or non-positive/non-finite values) -> false
    expect(detectInitialTouchMode({})).toBe(false);
    expect(detectInitialTouchMode({ innerWidth: 390 })).toBe(false);
    expect(detectInitialTouchMode({ maxTouchPoints: 0, innerWidth: 390 })).toBe(false);
    expect(detectInitialTouchMode({ maxTouchPoints: Number.NaN, innerWidth: 390 })).toBe(false);
    expect(
      detectInitialTouchMode({ maxTouchPoints: 5, innerWidth: Number.POSITIVE_INFINITY }),
    ).toBe(false);
    expect(detectInitialTouchMode({ maxTouchPoints: 5, innerWidth: 0 })).toBe(false);

    // 7. null / undefined env -> false
    expect(detectInitialTouchMode(null)).toBe(false);
    expect(detectInitialTouchMode(undefined)).toBe(false);
    expect(detectInitialTouchMode()).toBe(false);
  });
});

describe('P2-5 Onboarding timeout phase gating & silent fallback', () => {
  it('pauses Step 1 and Step 2 timeout timers during intermission/boss_intro and advances without false celebratory toast or cue on timeout', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    // Step 1 does NOT tick during intermission, boss_intro, upgrade, victory, or defeat
    for (const phase of ['intermission', 'boss_intro', 'upgrade', 'victory', 'defeat'] as const) {
      expect(ctrl.step(ONBOARDING_AIM_TIMEOUT_MS * 2, phase)).toBe(false);
      expect(ctrl.getStep()).toBe('aim');
    }

    // Step 1 times out strictly in combat -> advances + returns patch, but ZERO false toast/cue
    expect(ctrl.step(ONBOARDING_AIM_TIMEOUT_MS - 50, 'combat')).toBe(false);
    expect(ctrl.step(50, 'combat')).toBe(true);
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.consumePendingPatch()).toEqual({ aimed: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const afterStep1Timeout = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 500,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(afterStep1Timeout.confirmText).toBe('');
    expect(afterStep1Timeout.confirmAlpha).toBe(0);

    // Step 2 does NOT tick during intermission or boss_intro (even for 32s each!)
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS * 2, 'intermission')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS * 2, 'boss_intro')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS * 2, 'upgrade')).toBe(false);
    expect(ctrl.getStep()).toBe('throttle_redline');

    // Step 2 times out strictly after 16s of combat -> advances + returns patch, ZERO false toast/cue
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS - 100, 'combat')).toBe(false);
    expect(ctrl.step(5000, 'boss_intro')).toBe(false);
    expect(ctrl.step(5000, 'intermission')).toBe(false);
    expect(ctrl.getStep()).toBe('throttle_redline');
    expect(ctrl.step(100, 'combat')).toBe(true);
    expect(ctrl.getStep()).toBe('pick_card');
    expect(ctrl.consumePendingPatch()).toEqual({ shiftedThrottle: true });
    expect(ctrl.consumeStepCompletedCue()).toBe(false);
    const afterStep2Timeout = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1000,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(afterStep2Timeout.confirmText).toBe('');
    expect(afterStep2Timeout.confirmAlpha).toBe(0);

    // Step 2 timeout when pickedCard was already done completes onboarding silently (no false celebratory toast/cue)
    const lastThrottleTimeoutCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: true,
      },
    });
    expect(lastThrottleTimeoutCtrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS, 'combat')).toBe(true);
    expect(lastThrottleTimeoutCtrl.isCompleted()).toBe(true);
    expect(lastThrottleTimeoutCtrl.getStep()).toBe('done');
    expect(lastThrottleTimeoutCtrl.consumePendingPatch()).toEqual({
      shiftedThrottle: true,
      completed: true,
    });
    expect(lastThrottleTimeoutCtrl.consumeStepCompletedCue()).toBe(false);
    const silentDoneView = lastThrottleTimeoutCtrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 1200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(silentDoneView.confirmText).toBe('');
    expect(silentDoneView.confirmAlpha).toBe(0);
    expect(silentDoneView.active).toBe(false);

    // Step 1 timeout when shiftedThrottle & pickedCard were already done also completes silently without false celebratory toast/cue
    const lastAimTimeoutCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: false,
        shiftedThrottle: true,
        pickedCard: true,
      },
    });
    expect(lastAimTimeoutCtrl.step(ONBOARDING_AIM_TIMEOUT_MS, 'combat')).toBe(true);
    expect(lastAimTimeoutCtrl.isCompleted()).toBe(true);
    expect(lastAimTimeoutCtrl.getStep()).toBe('done');
    expect(lastAimTimeoutCtrl.consumePendingPatch()).toEqual({
      aimed: true,
      completed: true,
    });
    expect(lastAimTimeoutCtrl.consumeStepCompletedCue()).toBe(false);
    const silentAimDoneView = lastAimTimeoutCtrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1400,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(silentAimDoneView.confirmText).toBe('');
    expect(silentAimDoneView.confirmAlpha).toBe(0);
    expect(silentAimDoneView.active).toBe(false);
  });
});

describe('Mobile viewport & pure-module contracts', () => {
  it('hardens index.html with viewport-fit=cover, safe-area shell, zero-padding #app, unclipped canvas, and gesture suppression', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('apple-mobile-web-app-capable');
    expect(html).toContain('theme-color');
    expect(html).toContain('touch-action: none');
    expect(html).toContain('overscroll-behavior: none');
    expect(html).toContain('user-select: none');
    expect(html).toContain('env(safe-area-inset-');

    // <div id="viewport-shell"> wraps <div id="app"></div>
    expect(html).toMatch(/<div\s+id="viewport-shell">\s*<div\s+id="app"><\/div>\s*<\/div>/);

    // Strip CSS comments inside <style> before validating every matching rule block
    const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
    expect(styleMatch).not.toBeNull();
    const css = (styleMatch?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/box-sizing\s*:\s*border-box/);

    // #viewport-shell owns fixed viewport bounds + all 4 safe-area-inset paddings
    const viewportShellBlocks = [...css.matchAll(/#viewport-shell\s*\{([^}]*)\}/g)];
    expect(viewportShellBlocks.length).toBeGreaterThanOrEqual(1);
    const viewportShellCss = viewportShellBlocks.map((m) => m[1] ?? '').join('\n');
    expect(viewportShellCss).toMatch(/position\s*:\s*fixed\b/);
    expect(viewportShellCss).toMatch(/inset\s*:\s*0\b/);
    expect(viewportShellCss).toMatch(/height\s*:\s*100dvh\b/);
    expect(viewportShellCss).toMatch(/padding\s*:[^;]*env\(safe-area-inset-top/);
    expect(viewportShellCss).toMatch(/padding\s*:[^;]*env\(safe-area-inset-right/);
    expect(viewportShellCss).toMatch(/padding\s*:[^;]*env\(safe-area-inset-bottom/);
    expect(viewportShellCss).toMatch(/padding\s*:[^;]*env\(safe-area-inset-left/);

    // Every #app CSS block stays scoped inside #viewport-shell with zero safe-area / non-zero padding
    const appBlocks = [...css.matchAll(/(?:^|[},\s])#app\s*\{([^}]*)\}/g)];
    expect(appBlocks.length).toBeGreaterThanOrEqual(1);
    const appCss = appBlocks.map((m) => m[1] ?? '').join('\n');
    expect(appCss).not.toContain('env(safe-area-inset-');
    expect(appCss).not.toMatch(/position\s*:\s*fixed\b/i);
    expect(appCss).not.toMatch(/\b100(?:vw|vh|dvh)\b/i);
    expect(appCss).toMatch(/width\s*:\s*100%/);
    expect(appCss).toMatch(/height\s*:\s*100%/);
    const appPaddingMatches = [...appCss.matchAll(/padding(?:-[a-z-]+)?\s*:\s*([^;}]+)/gi)];
    expect(appPaddingMatches.length).toBeGreaterThanOrEqual(1);
    for (const match of appPaddingMatches) {
      expect((match[1] ?? '').trim()).toMatch(/^0(?:px)?(?:\s+0(?:px)?)*$/);
    }

    // Every #app canvas CSS block does NOT set max-width / max-height (prevents aspect-ratio squash)
    const canvasBlocks = [...css.matchAll(/#app\s+canvas\s*\{([^}]*)\}/g)];
    expect(canvasBlocks.length).toBeGreaterThanOrEqual(1);
    const canvasCss = canvasBlocks.map((m) => m[1] ?? '').join('\n');
    expect(canvasCss).not.toMatch(/\bmax-(?:width|height|inline-size|block-size)\b/i);

    // Wave-14: seamless HUD-matched backdrop (#0d1015) across theme-color/shell/#app + portrait shadow-free framing
    expect(html).toContain('<meta name="theme-color" content="#0d1015"');
    expect(viewportShellCss).toMatch(/background\s*:\s*#0d1015\b/i);
    expect(appCss).toMatch(/background\s*:\s*#0d1015\b/i);
    expect(css).toMatch(/@media\s*\(\s*max-aspect-ratio\s*:\s*9\s*\/\s*16\s*\)\s*\{[\s\S]*#app\s+canvas\s*\{[^}]*box-shadow\s*:\s*none\b/);
  });

  it('Wave-7 BUG-1: right-flank Cool Pad shifts to y=854..896 with explicit touch hit rect (414..532, 851..905) protecting rawY <= 850 defense-line aim', () => {
    const maxDefenseAimRawY = TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y; // 808 - (-42) = 850
    expect(maxDefenseAimRawY).toBe(850);

    // Shifted visual rect: { x: 420, y: 854, w: 106, h: 42 } -> bottom 896 (10px clear of bottom bar 906)
    expect(TOUCH_COOL_PAD_RECT).toEqual({ x: 420, y: 854, w: 106, h: 42 });
    expect(TOUCH_COOL_PAD_HIT_RECT).toEqual({ x: 414, y: 851, w: 118, h: 54 });
    expect(TOUCH_COOL_PAD_RECT.y).toBeGreaterThan(maxDefenseAimRawY);
    expect(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h).toBe(896);
    expect(TOUCH_BOTTOM_BAR_TOP_Y - (TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h)).toBe(10);

    // Every right-flank defense-line aim point (x in [414..532], rawY in [839..850]) MUST NOT trigger Cool Pad
    for (let x = 414; x <= 532; x += 2) {
      for (let y = 839; y <= 850; y += 1) {
        const aim = computeTouchAimPoint(x, y);
        expect(aim.y).toBeLessThanOrEqual(TOUCH_AIM_MAX_Y);
        expect(hitTestTouchCoolPad(x, y, true)).toBe(false);
      }
    }

    // Touch hit rect exact inclusive boundaries: x in [414..532], y in [851..905] (symmetric with Armory pill y=851..905)
    expect(hitTestTouchCoolPad(414, 851, true)).toBe(true);
    expect(hitTestTouchCoolPad(532, 905, true)).toBe(true);
    expect(hitTestTouchCoolPad(473, 875, true)).toBe(true);
    expect(hitTestTouchCoolPad(413.9, 875, true)).toBe(false);
    expect(hitTestTouchCoolPad(532.1, 875, true)).toBe(false);
    expect(hitTestTouchCoolPad(473, 850.9, true)).toBe(false);
    expect(hitTestTouchCoolPad(473, 905.1, true)).toBe(false);
    expect(hitTestTouchCoolPad(473, 906, true)).toBe(false);

    // Mouse mode strictly uses visual rect (420..526, 854..896)
    expect(hitTestTouchCoolPad(420, 854, false)).toBe(true);
    expect(hitTestTouchCoolPad(526, 896, false)).toBe(true);
    expect(hitTestTouchCoolPad(420, 853.9, false)).toBe(false);
    expect(hitTestTouchCoolPad(419.9, 875, false)).toBe(false);
    expect(hitTestTouchCoolPad(473, 896.1, false)).toBe(false);
  });

  it('Wave-7 BUG-2: bottom-bar [+] vs [M]/[V]/[B] reserves >= 12 logical px dead-zone, clears #21 highlight (381.75), and guarantees >= 2 logical px inter-pill dead-zones', () => {
    expect(TOUCH_AUDIO_PILL_LEFT_X).toBe(390);

    const scenePills = [
      { x: 390, y: 917, w: 42, h: 32 }, // [M]: [390..432]
      { x: 439, y: 917, w: 42, h: 32 }, // [V]: [439..481]
      { x: 488, y: 917, w: 42, h: 32 }, // [B]: [488..530]
    ] as const;

    const throttleTouch = getTouchThrottleHitRects(
      DEFAULT_THROTTLE_CONTROLS_LAYOUT,
      true,
      TOUCH_AUDIO_PILL_LEFT_X,
    );
    const upRight = throttleTouch.up.x + throttleTouch.up.w;
    expect(upRight).toBeLessThanOrEqual(376);

    // [+] right edge (376) to [M] touch left edge (388): >= 12 logical px (~8.67 CSS px on 390x844, 3x wider than 4px)
    const audioTouchLeft = TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X;
    expect(audioTouchLeft).toBeGreaterThanOrEqual(388);
    expect(audioTouchLeft - upRight).toBeGreaterThanOrEqual(12);
    expect((audioTouchLeft - upRight) * (390 / WORLD_WIDTH)).toBeGreaterThanOrEqual(8.6);

    // Strictly clears #21 Gearshift Surge throttle highlight right edge (381.75) by >= 6.25 logical px
    const gearshiftHighlightRightX = 244 + 137.75;
    expect(audioTouchLeft - gearshiftHighlightRightX).toBeGreaterThanOrEqual(6.25);

    for (const deadX of [377, 380, 381.75, 382, 385, 387.9]) {
      expect(hitTestTouchThrottleControl(deadX, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBeNull();
      expect(hitTestTouchBottomBarPills(deadX, 933, scenePills)).toBe(-1);
    }

    // Legacy center coordinates (404, 454, 504) stay strictly inside raw pills [0], [1], [2]
    expect(hitTestTouchBottomBarPills(404, 933, scenePills)).toBe(0);
    expect(hitTestTouchBottomBarPills(454, 933, scenePills)).toBe(1);
    expect(hitTestTouchBottomBarPills(504, 933, scenePills)).toBe(2);

    // Inter-pill dead-zones: [M] right=434, [V] left=437 (3px dead-zone); [V] right=483, [B] left=486 (3px dead-zone)
    expect(hitTestTouchBottomBarPills(434, 933, scenePills)).toBe(0);
    expect(hitTestTouchBottomBarPills(434.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(435.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(436.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(437, 933, scenePills)).toBe(1);

    expect(hitTestTouchBottomBarPills(483, 933, scenePills)).toBe(1);
    expect(hitTestTouchBottomBarPills(483.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(484.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(485.5, 933, scenePills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(486, 933, scenePills)).toBe(2);

    // 4px-gap pills also reserve >= 2px dead-zone (midpoint returns -1)
    const gap4Pills = [
      { x: 390, y: 917, w: 42, h: 32 }, // [390..432] -> touch right 433
      { x: 436, y: 917, w: 42, h: 32 }, // [436..478] -> touch left 435
    ] as const;
    expect(hitTestTouchBottomBarPills(433, 933, gap4Pills)).toBe(0);
    expect(hitTestTouchBottomBarPills(434, 933, gap4Pills)).toBe(-1);
    expect(hitTestTouchBottomBarPills(435, 933, gap4Pills)).toBe(1);

    // [Audit a6be2992 P2-6] Overlapping pills sharing an exact left or right edge clamp that shared edge slop to 0
    const sharedLeft = [
      { x: 300, y: 917, w: 40, h: 32 },
      { x: 300, y: 917, w: 80, h: 32 },
    ] as const;
    expect(hitTestTouchBottomBarPills(299, 933, sharedLeft)).toBe(-1);
    expect(hitTestTouchBottomBarPills(300, 933, sharedLeft)).toBe(0);
    expect(hitTestTouchBottomBarPills(381, 933, sharedLeft)).toBe(1);
    const sharedRight = [
      { x: 300, y: 917, w: 80, h: 32 },
      { x: 340, y: 917, w: 40, h: 32 },
    ] as const;
    expect(hitTestTouchBottomBarPills(381, 933, sharedRight)).toBe(-1);
    expect(hitTestTouchBottomBarPills(380, 933, sharedRight)).toBe(1);
    expect(hitTestTouchBottomBarPills(299, 933, sharedRight)).toBe(0);
  });

  it('Wave-8 BUG-4: TOUCH_COOL_PAD_HIT_RECT & TOUCH_ARMORY_PILL_HIT_RECT cover y=851..905 (h=54) to close the y=901..905 seam while strictly clearing rawY <= 850 and BOTTOM_BAR_TOP_Y = 906', () => {
    const maxDefenseAimRawY = TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y; // 850
    expect(maxDefenseAimRawY).toBe(850);
    expect(TOUCH_BOTTOM_BAR_TOP_Y).toBe(906);

    expect(TOUCH_COOL_PAD_HIT_RECT).toEqual({ x: 414, y: 851, w: 118, h: 54 });
    expect(TOUCH_ARMORY_PILL_HIT_RECT).toEqual({ x: 8, y: 851, w: 104, h: 54 });

    // Seam strip y=901..905 hits Cool Pad and Armory Pill cleanly
    expect(hitTestTouchCoolPad(470, 903, true)).toBe(true);
    expect(hitTestTouchArmoryPill(55, 903)).toBe(true);
    for (let y = 901; y <= 905; y += 1) {
      expect(hitTestTouchCoolPad(470, y, true)).toBe(true);
      expect(hitTestTouchArmoryPill(55, y)).toBe(true);
      expect(isInBottomBarBand(y)).toBe(false);
    }

    // Strict exclusion of defense-line aim ceiling (y=850) and bottom-bar top (y=906)
    expect(hitTestTouchCoolPad(470, 850, true)).toBe(false);
    expect(hitTestTouchCoolPad(470, 906, true)).toBe(false);
    expect(hitTestTouchArmoryPill(55, 850)).toBe(false);
    expect(hitTestTouchArmoryPill(55, 906)).toBe(false);
    expect(isInBottomBarBand(906)).toBe(true);

    // Verify expanded height = 54 logical px (~39.0 CSS px on 390x844 phone)
    const mobileViewport = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });
    const cssHeight = TOUCH_COOL_PAD_HIT_RECT.h * (mobileViewport.displayHeight / WORLD_HEIGHT);
    expect(cssHeight).toBeGreaterThanOrEqual(38.5);
  });

  it('exits touchMode immediately when a mouse pointerId with a lost Cool Pad pointerup is freshly pressed after the quiet window (Wave-10 P2-1)', () => {
    // (a) Stale mouse Cool Pad pointerId reused as aim after quiet window must exit touchMode immediately
    for (const nextRole of ['aim', 'ui'] as const) {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
      tracker.onPointerUp(10, 1050);
      expect(tracker.isTouchModeActive()).toBe(true);

      // Mouse clicks Cool Pad inside 500ms quiet window, then pointerup is lost (e.g., dragged off-canvas)
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 1200 });
      expect(tracker.isTouchModeActive()).toBe(true);
      expect(tracker.isCoolPadHeld()).toBe(true);

      // After >500ms quiet window, same mouse pointerId clicks playfield/UI -> must clear stale cool role & exit touchMode
      tracker.onPointerDown({ pointerId: 1, x: 260, y: 400, wasTouch: false, role: nextRole, nowMs: 2200 });
      expect(tracker.isCoolPadHeld()).toBe(false);
      expect(tracker.isTouchModeActive()).toBe(false);
      if (nextRole === 'aim') {
        expect(tracker.getAimPointerId()).toBe(1);
      } else {
        expect(tracker.isUiPointerCaptured(1)).toBe(true);
      }
    }

    // (b) Negative guard: another active Cool Pad pointer must keep touchMode active
    {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
      tracker.onPointerUp(10, 1050);
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 1200 });
      tracker.onPointerDown({ pointerId: 2, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 1250 });

      tracker.onPointerDown({ pointerId: 1, x: 260, y: 400, wasTouch: false, role: 'aim', nowMs: 2200 });
      expect(tracker.isCoolPadHeld()).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(true);
    }

    // (c) Audit DEFECT-6 guard: reused pointerId that was an active touch finger still refreshes quiet window
    {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 470, y: 870, wasTouch: true, role: 'cool', nowMs: 1000 });
      // Lost touch pointerup; same ID arrives as mouse at t=2200 -> refreshes lastTouchActivityMs=2200, stays in touchMode
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 400, wasTouch: false, role: 'aim', nowMs: 2200 });
      expect(tracker.isCoolPadHeld()).toBe(false);
      expect(tracker.isTouchModeActive()).toBe(true);
      expect(tracker.exitTouchModeOnMouse(2699)).toBe(false);
      expect(tracker.exitTouchModeOnMouse(2700)).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(false);
    }

    // (d) Cool Pad guard: mouse pressing/re-pressing role:'cool' must never produce isCoolPadHeld() && !isTouchModeActive()
    {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: true, role: 'cool', nowMs: 1000 });
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 2000 });
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 2600 });
      expect(tracker.isCoolPadHeld()).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(true);
    }
    {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
      tracker.onPointerUp(10, 1050);
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 1200 });
      tracker.onPointerDown({ pointerId: 1, x: 470, y: 870, wasTouch: false, role: 'cool', nowMs: 2200 });
      expect(tracker.isCoolPadHeld()).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(true);
    }

    // (e) Wave-12 P2-3: modal-suppressed touch pointer with lost pointerup reused as mouse still refreshes quiet window
    for (const nextRole of ['ui', 'aim'] as const) {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
      tracker.beginModalSession(1010);
      // Finger held through modal > 500ms, pointerup dropped; same ID reused as mouse at t=2200
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 400, wasTouch: false, role: nextRole, nowMs: 2200 });
      expect(tracker.isTouchModeActive()).toBe(true);
      expect(tracker.exitTouchModeOnMouse(2699)).toBe(false);
      expect(tracker.exitTouchModeOnMouse(2700)).toBe(true);
      expect(tracker.isTouchModeActive()).toBe(false);
    }
    // Negative guard: modal-suppressed mouse pointer (wasTouch=false) does NOT falsely refresh touch quiet window
    {
      const tracker = new TouchInputTracker();
      tracker.onPointerDown({ pointerId: 10, x: 260, y: 500, wasTouch: true, role: 'aim', nowMs: 1000 });
      tracker.onPointerUp(10, 1050);
      tracker.onPointerDown({ pointerId: 1, x: 260, y: 500, wasTouch: false, role: 'aim', nowMs: 1200 });
      tracker.beginModalSession(1210);
      tracker.onPointerDown({ pointerId: 1, x: 260, y: 400, wasTouch: false, role: 'aim', nowMs: 2200 });
      expect(tracker.isTouchModeActive()).toBe(false);
    }
  });

  it('Wave-21B: getTouchThrottleBadgeHitRect and hitTestTouchThrottleBadge provide centered non-overlapping touch hit-testing with strict >=2px dead-zones', () => {
    // Desktop mouse mode returns exact layout.badge
    const mouseBadge = getTouchThrottleBadgeHitRect(DEFAULT_THROTTLE_CONTROLS_LAYOUT, false);
    expect(mouseBadge).toEqual(DEFAULT_THROTTLE_CONTROLS_LAYOUT.badge);
    expect(hitTestTouchThrottleBadge(311, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(true);
    expect(hitTestTouchThrottleBadge(290, 917, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(true);
    expect(hitTestTouchThrottleBadge(332, 949, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(true);
    expect(hitTestTouchThrottleBadge(289, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(false);
    expect(hitTestTouchThrottleBadge(333, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(false);
    expect(hitTestTouchThrottleBadge(311, 916, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(false);
    expect(hitTestTouchThrottleBadge(311, 950, DEFAULT_THROTTLE_CONTROLS_LAYOUT, false)).toBe(false);

    // Touch mode: strict >= 2px clearance from down (240..288) and up (334..376), preserving full visible badge (290..332) expanded vertically by TOUCH_SLOP_PX (907..959)
    const throttleRects = getTouchThrottleHitRects(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
    const touchBadge = getTouchThrottleBadgeHitRect(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
    expect(throttleRects.down).toEqual({ x: 240, y: 907, w: 48, h: 52 });
    expect(throttleRects.up).toEqual({ x: 334, y: 907, w: 42, h: 52 });
    expect(touchBadge).toEqual({ x: 290, y: 907, w: 42, h: 52 });
    expect(touchBadge.x).toBeGreaterThanOrEqual(throttleRects.down.x + throttleRects.down.w + 2);
    expect(touchBadge.x + touchBadge.w).toBeLessThanOrEqual(throttleRects.up.x - 2);
    expect(touchBadge.y).toBe(throttleRects.down.y);
    expect(touchBadge.h).toBe(throttleRects.down.h);
    expect(touchBadge.y).toBeGreaterThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(touchBadge.y + touchBadge.h).toBeLessThanOrEqual(WORLD_HEIGHT);

    // Locked invariant: hitTestTouchThrottleControl stays null at badge center (311, 930) while badge hits cleanly
    expect(
      hitTestTouchThrottleControl(311, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBeNull();
    expect(hitTestTouchThrottleBadge(311, 930, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(true);
    expect(hitTestTouchThrottleBadge(311, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(true);
    expect(hitTestTouchThrottleBadge(290, 907, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(true);
    expect(hitTestTouchThrottleBadge(332, 959, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(true);

    // Strict 2px visual-gap dead-zones at x=289 and x=333 return null/false for ALL throttle hit-testers
    expect(hitTestTouchThrottleControl(289, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBeNull();
    expect(hitTestTouchThrottleBadge(289, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(false);
    expect(hitTestTouchThrottleControl(333, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBeNull();
    expect(hitTestTouchThrottleBadge(333, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(false);

    // Exhaustive integer grid scan: ZERO overlap between down/up and badge across entire throttle strip
    for (let x = 235; x <= 395; x += 1) {
      for (let y = 900; y <= 960; y += 1) {
        const ctrl = hitTestTouchThrottleControl(x, y, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
        const badge = hitTestTouchThrottleBadge(x, y, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
        expect(ctrl !== null && badge, `overlap at (${x}, ${y})`).toBe(false);
      }
    }

    // Edge cases: NaN/Infinity coords, invalid badge rect, squeezed layout (right <= left), missing flanks, world clamping
    expect(hitTestTouchThrottleBadge(Number.NaN, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(
      false,
    );
    expect(
      hitTestTouchThrottleBadge(311, Number.POSITIVE_INFINITY, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
    ).toBe(false);
    expect(
      getTouchThrottleBadgeHitRect(
        {
          down: DEFAULT_THROTTLE_CONTROLS_LAYOUT.down,
          badge: { x: 290, y: 917, w: 0, h: 32 },
          up: DEFAULT_THROTTLE_CONTROLS_LAYOUT.up,
        },
        true,
      ),
    ).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(
      getTouchThrottleBadgeHitRect(
        {
          down: DEFAULT_THROTTLE_CONTROLS_LAYOUT.down,
          badge: { x: Number.NaN, y: 917, w: 42, h: 32 },
          up: DEFAULT_THROTTLE_CONTROLS_LAYOUT.up,
        },
        false,
      ),
    ).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    // Genuinely squeezed badge (rawLeft=307 >= rawRight=307) returns EMPTY_RECT; tight 8px badge preserves clean 6px center with zero overlap
    expect(
      getTouchThrottleBadgeHitRect(
        {
          down: { x: 260, y: 917, w: 45, h: 32 },
          badge: { x: 306, y: 917, w: 2, h: 32 },
          up: { x: 309, y: 917, w: 45, h: 32 },
        },
        true,
      ),
    ).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    const tight8pxLayout = {
      down: { x: 260, y: 917, w: 45, h: 32 },
      badge: { x: 306, y: 917, w: 8, h: 32 },
      up: { x: 315, y: 917, w: 45, h: 32 },
    };
    const tight8pxRects = getTouchThrottleHitRects(tight8pxLayout, true);
    const tight8pxBadge = getTouchThrottleBadgeHitRect(tight8pxLayout, true);
    expect(tight8pxBadge).toEqual({ x: 307, y: 907, w: 6, h: 52 });
    expect(tight8pxBadge.x).toBeGreaterThanOrEqual(tight8pxRects.down.x + tight8pxRects.down.w + 2);
    expect(tight8pxBadge.x + tight8pxBadge.w).toBeLessThanOrEqual(tight8pxRects.up.x - 2);
    expect(
      getTouchThrottleBadgeHitRect(
        {
          down: { x: 0, y: 0, w: 0, h: 0 },
          badge: { x: 290, y: 952, w: 42, h: 8 },
          up: { x: 0, y: 0, w: 0, h: 0 },
        },
        true,
      ),
    ).toEqual({ x: 290, y: 942, w: 42, h: 18 });
  });

  it('Wave-31B: getTouchThrottleHitRects respects center badge so entire visible badge (290..332) hits badge (>=30 CSS px on 390x844) without flank hijacking', () => {
    const throttleRects = getTouchThrottleHitRects(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
    const touchBadge = getTouchThrottleBadgeHitRect(DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);

    expect(throttleRects.down).toEqual({ x: 240, y: 907, w: 48, h: 52 });
    expect(touchBadge).toEqual({ x: 290, y: 907, w: 42, h: 52 });
    expect(throttleRects.up).toEqual({ x: 334, y: 907, w: 42, h: 52 });

    // 1. Every logical X across the ENTIRE visible badge (290..332) — including 290..298 ("标") and 324..332 ("准") —
    //    hits the badge and NEVER fires down/up!
    for (let x = 290; x <= 332; x += 1) {
      expect(
        hitTestTouchThrottleBadge(x, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
        `expected badge hit at x=${x}`,
      ).toBe(true);
      expect(
        hitTestTouchThrottleControl(x, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true),
        `expected no flank hijack at x=${x}`,
      ).toBeNull();
    }
    // Visual gap dead-zones at x=289 and x=333 stay neutral
    expect(hitTestTouchThrottleControl(289, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBeNull();
    expect(hitTestTouchThrottleBadge(289, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(false);
    expect(hitTestTouchThrottleControl(333, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBeNull();
    expect(hitTestTouchThrottleBadge(333, 933, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true)).toBe(false);

    // 2. On 390x844@3x portrait, down / badge / up touch targets are ALL >= 30 CSS px wide with 0 integer-grid overlap
    const mobileViewport = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });
    const cssScaleX = mobileViewport.displayWidth / WORLD_WIDTH;
    expect(touchBadge.w * cssScaleX).toBeGreaterThanOrEqual(30);
    expect(throttleRects.down.w * cssScaleX).toBeGreaterThanOrEqual(30);
    expect(throttleRects.up.w * cssScaleX).toBeGreaterThanOrEqual(30);

    for (let x = 235; x <= 395; x += 1) {
      for (let y = 900; y <= 960; y += 1) {
        const ctrl = hitTestTouchThrottleControl(x, y, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
        const badge = hitTestTouchThrottleBadge(x, y, DEFAULT_THROTTLE_CONTROLS_LAYOUT, true);
        expect(ctrl !== null && badge, `overlap at (${x}, ${y})`).toBe(false);
      }
    }

    // 3. Wide-gap custom layouts preserve inner slop up to min(TOUCH_SLOP_PX, gap - 2); invalid badge falls back to symmetric innerSlop
    const wideGapLayout = {
      down: { x: 200, y: 917, w: 38, h: 32 }, // 200..238
      badge: { x: 254, y: 917, w: 42, h: 32 }, // 254..296 (16px gap on each side -> full 10px slop)
      up: { x: 312, y: 917, w: 38, h: 32 }, // 312..350
    };
    const wideRects = getTouchThrottleHitRects(wideGapLayout, true);
    expect(wideRects.down).toEqual({ x: 190, y: 907, w: 58, h: 52 }); // 190..248 (+10 right)
    expect(wideRects.up).toEqual({ x: 302, y: 907, w: 52, h: 52 }); // 302..354 (-10 left, +4 right)
    expect(getTouchThrottleBadgeHitRect(wideGapLayout, true)).toEqual({
      x: 254,
      y: 907,
      w: 42,
      h: 52,
    });

    const mediumGapLayout = {
      down: { x: 220, y: 917, w: 38, h: 32 }, // 220..258
      badge: { x: 266, y: 917, w: 42, h: 32 }, // 266..308 (8px gap -> 6px slop, reserving 2px dead-zone)
      up: { x: 316, y: 917, w: 38, h: 32 }, // 316..354
    };
    const mediumRects = getTouchThrottleHitRects(mediumGapLayout, true);
    expect(mediumRects.down).toEqual({ x: 210, y: 907, w: 54, h: 52 }); // 210..264 (2px clear of 266)
    expect(mediumRects.up).toEqual({ x: 310, y: 907, w: 48, h: 52 }); // 310..358 (2px clear of 308)
    expect(getTouchThrottleBadgeHitRect(mediumGapLayout, true)).toEqual({
      x: 266,
      y: 907,
      w: 42,
      h: 52,
    });

    const invalidBadgeLayout = {
      down: DEFAULT_THROTTLE_CONTROLS_LAYOUT.down,
      badge: { x: 290, y: 917, w: 0, h: 32 },
      up: DEFAULT_THROTTLE_CONTROLS_LAYOUT.up,
    };
    const fallbackRects = getTouchThrottleHitRects(invalidBadgeLayout, true);
    expect(fallbackRects.down).toEqual({ x: 240, y: 907, w: 58, h: 52 }); // 240..298 (full innerSlop=10)
    expect(fallbackRects.up).toEqual({ x: 324, y: 907, w: 52, h: 52 }); // 324..376 (full innerSlop=10)

    // 4. Single-flank layouts (invalid up or invalid down + valid badge) still protect badge with >= 2px clearance
    const downOnlyLayout = {
      down: DEFAULT_THROTTLE_CONTROLS_LAYOUT.down,
      badge: DEFAULT_THROTTLE_CONTROLS_LAYOUT.badge,
      up: { x: 0, y: 0, w: 0, h: 0 },
    };
    const downOnlyRects = getTouchThrottleHitRects(downOnlyLayout, true);
    const downOnlyBadge = getTouchThrottleBadgeHitRect(downOnlyLayout, true);
    expect(downOnlyRects.down).toEqual({ x: 240, y: 907, w: 48, h: 52 });
    expect(downOnlyRects.up).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(downOnlyBadge).toEqual({ x: 290, y: 907, w: 42, h: 52 });
    expect(downOnlyBadge.x - (downOnlyRects.down.x + downOnlyRects.down.w)).toBeGreaterThanOrEqual(
      2,
    );

    const upOnlyLayout = {
      down: { x: 0, y: 0, w: 0, h: 0 },
      badge: DEFAULT_THROTTLE_CONTROLS_LAYOUT.badge,
      up: DEFAULT_THROTTLE_CONTROLS_LAYOUT.up,
    };
    const upOnlyRects = getTouchThrottleHitRects(upOnlyLayout, true);
    const upOnlyBadge = getTouchThrottleBadgeHitRect(upOnlyLayout, true);
    expect(upOnlyRects.down).toEqual({ x: 0, y: 0, w: 0, h: 0 });
    expect(upOnlyRects.up).toEqual({ x: 334, y: 907, w: 42, h: 52 });
    expect(upOnlyBadge).toEqual({ x: 290, y: 907, w: 42, h: 52 });
    expect(upOnlyRects.up.x - (upOnlyBadge.x + upOnlyBadge.w)).toBeGreaterThanOrEqual(2);
  });

  it('Wave-21B: computeThrottleCycleDelta implements full 4-tier 0->1->2->3->0 cycling and sanitizes edge inputs', () => {
    expect(computeThrottleCycleDelta(0)).toBe(1); // 省热 -> 标准
    expect(computeThrottleCycleDelta(1)).toBe(1); // 标准 -> 急射
    expect(computeThrottleCycleDelta(2)).toBe(1); // 急射 -> 超频
    expect(computeThrottleCycleDelta(3)).toBe(-3); // 超频 -> 省热

    // Closed-loop 4-tap cycle from default tier 1
    let tier = 1;
    const visited: number[] = [tier];
    for (let i = 0; i < 4; i += 1) {
      tier += computeThrottleCycleDelta(tier);
      visited.push(tier);
    }
    expect(visited).toEqual([1, 2, 3, 0, 1]);

    // Out-of-range, fractional, signed-zero, and non-finite inputs sanitize safely
    expect(computeThrottleCycleDelta(-5)).toBe(1);
    expect(computeThrottleCycleDelta(-0)).toBe(1);
    expect(computeThrottleCycleDelta(2.9)).toBe(1);
    expect(computeThrottleCycleDelta(3.1)).toBe(-3);
    expect(computeThrottleCycleDelta(99)).toBe(-3);
    expect(computeThrottleCycleDelta(Number.NaN)).toBe(1);
    expect(computeThrottleCycleDelta(Number.POSITIVE_INFINITY)).toBe(1);
    expect(computeThrottleCycleDelta(Number.NEGATIVE_INFINITY)).toBe(1);
  });

  it('R7B-01: Hold-to-Cool cancels immediately on drag-off past slop without hijacking aim, while keeping jitter inside slop held', () => {
    const tracker = new TouchInputTracker({ initialTouchMode: true });
    const scratch = createTouchPointerMoveScratch();

    // Establish an existing combat aim coordinate before touching the Cool Pad
    tracker.onPointerDown({ pointerId: 1, x: 220, y: 500, wasTouch: true, role: 'aim', nowMs: 900 });
    tracker.onPointerUp(1, 950);
    expect(tracker.getLastAimPoint()).toEqual({ x: 220, y: 458 });

    // Accidental touch at the top edge of TOUCH_COOL_PAD_HIT_RECT (y=851, 1px below max aim rawY=850)
    tracker.onPointerDown({
      pointerId: 10,
      x: 450,
      y: 851,
      wasTouch: true,
      role: 'cool',
      nowMs: 1000,
    });
    expect(tracker.isCoolPadHeld()).toBe(true);
    expect(tracker.getCoolPointerId()).toBe(10);
    expect(tracker.isUiPointerCaptured(10)).toBe(false);
    expect(tracker.hasActiveTouchPointer()).toBe(true);

    // 1. Natural finger jitter inside TOUCH_COOL_PAD_HIT_RECT + TOUCH_UPGRADE_TAP_MAX_MOVE_PX (28px) keeps cool held
    const slopMinX = TOUCH_COOL_PAD_HIT_RECT.x - TOUCH_UPGRADE_TAP_MAX_MOVE_PX; // 386
    const slopMaxX =
      TOUCH_COOL_PAD_HIT_RECT.x + TOUCH_COOL_PAD_HIT_RECT.w + TOUCH_UPGRADE_TAP_MAX_MOVE_PX; // 560
    const slopMinY = TOUCH_COOL_PAD_HIT_RECT.y - TOUCH_UPGRADE_TAP_MAX_MOVE_PX; // 823
    const slopMaxY =
      TOUCH_COOL_PAD_HIT_RECT.y + TOUCH_COOL_PAD_HIT_RECT.h + TOUCH_UPGRADE_TAP_MAX_MOVE_PX; // 933
    const jitterPoints = [
      { x: 440, y: 845 },
      { x: 490, y: 880 },
      { x: slopMinX, y: slopMinY },
      { x: slopMaxX, y: slopMaxY },
    ];
    for (let i = 0; i < jitterPoints.length; i += 1) {
      const pt = jitterPoints[i]!;
      const res = tracker.onPointerMove(
        {
          pointerId: 10,
          x: pt.x,
          y: pt.y,
          isDown: true,
          wasTouch: true,
          nowMs: 1005 + i * 5,
        },
        scratch,
      );
      expect(res).toBe(scratch);
      expect(res).toEqual({ updatedAim: false, aimX: 220, aimY: 458 });
      expect(tracker.isCoolPadHeld()).toBe(true);
      expect(tracker.getCoolPointerId()).toBe(10);
      expect(tracker.isUiPointerCaptured(10)).toBe(false);
    }

    // 2. Transient non-finite coords do not spuriously cancel hold-to-cool
    tracker.onPointerMove({
      pointerId: 10,
      x: Number.NaN,
      y: 400,
      isDown: true,
      wasTouch: true,
      nowMs: 1030,
    });
    tracker.onPointerMove({
      pointerId: 10,
      x: 450,
      y: Number.POSITIVE_INFINITY,
      isDown: true,
      wasTouch: true,
      nowMs: 1035,
    });
    expect(tracker.isCoolPadHeld()).toBe(true);
    expect(tracker.isUiPointerCaptured(10)).toBe(false);

    // 3. Dragging thumb onto the highway (270, 400) immediately ends cool hold and captures pointer as UI (no aim hijack)
    const dragOff = tracker.onPointerMove(
      {
        pointerId: 10,
        x: 270,
        y: 400,
        isDown: true,
        wasTouch: true,
        nowMs: 1050,
      },
      scratch,
    );
    expect(dragOff).toBe(scratch);
    expect(dragOff).toEqual({ updatedAim: false, aimX: 220, aimY: 458 });
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.getCoolPointerId()).toBeNull();
    expect(tracker.isUiPointerCaptured(10)).toBe(true);
    expect(tracker.hasActiveTouchPointer()).toBe(true);
    expect(tracker.getLastAimPoint()).toEqual({ x: 220, y: 458 });

    // Dragging back onto the Cool Pad without lifting does NOT re-arm cool or hijack aim
    const dragBack = tracker.onPointerMove({
      pointerId: 10,
      x: 470,
      y: 870,
      isDown: true,
      wasTouch: true,
      nowMs: 1080,
    });
    expect(dragBack).toEqual({ updatedAim: false, aimX: 220, aimY: 458 });
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.isUiPointerCaptured(10)).toBe(true);

    // Lifting cleans uiCapturedPointerIds and activeTouchPointerIds
    tracker.onPointerUp(10, 1100);
    expect(tracker.isUiPointerCaptured(10)).toBe(false);
    expect(tracker.hasActiveTouchPointer()).toBe(false);
    expect(tracker.isCoolPadHeld()).toBe(false);

    // 4. Exact 1px-outside slop boundary cancels on all 4 edges; onPointerCancel / lost pointerup clean up without leaking
    const outOfSlopCases = [
      { id: 11, x: 450, y: slopMinY - 1, cleanup: 'cancel' as const },
      { id: 12, x: slopMinX - 1, y: 870, cleanup: 'up' as const },
      { id: 13, x: 450, y: slopMaxY + 1, cleanup: 'move_up' as const },
      { id: 14, x: slopMaxX + 1, y: 870, cleanup: 'cancel' as const },
    ];
    for (const c of outOfSlopCases) {
      tracker.onPointerDown({ pointerId: c.id, x: 470, y: 870, wasTouch: true, role: 'cool', nowMs: 1200 });
      expect(tracker.isCoolPadHeld()).toBe(true);
      const res = tracker.onPointerMove({
        pointerId: c.id,
        x: c.x,
        y: c.y,
        isDown: true,
        wasTouch: true,
        nowMs: 1210,
      });
      expect(res.updatedAim).toBe(false);
      expect(tracker.isCoolPadHeld()).toBe(false);
      expect(tracker.isUiPointerCaptured(c.id)).toBe(true);
      if (c.cleanup === 'cancel') {
        tracker.onPointerCancel(c.id, 1220);
      } else if (c.cleanup === 'up') {
        tracker.onPointerUp(c.id, 1220);
      } else {
        tracker.onPointerMove({
          pointerId: c.id,
          x: c.x,
          y: c.y,
          isDown: false,
          wasTouch: true,
          nowMs: 1220,
        });
      }
      expect(tracker.isUiPointerCaptured(c.id)).toBe(false);
    }

    // Lost pointerup (isDown: false) outside slop deletes from coolPointerIds without leaking into uiCapturedPointerIds
    tracker.onPointerDown({ pointerId: 15, x: 470, y: 870, wasTouch: true, role: 'cool', nowMs: 1300 });
    tracker.onPointerMove({ pointerId: 15, x: 200, y: 300, isDown: false, wasTouch: true, nowMs: 1310 });
    expect(tracker.isCoolPadHeld()).toBe(false);
    expect(tracker.isUiPointerCaptured(15)).toBe(false);

    // 5. Multi-touch isolation: dragging off one cool finger preserves second cool finger and concurrent aim finger
    tracker.onPointerDown({ pointerId: 21, x: 200, y: 500, wasTouch: true, role: 'aim', nowMs: 1400 });
    tracker.onPointerDown({ pointerId: 22, x: 460, y: 870, wasTouch: true, role: 'cool', nowMs: 1410 });
    tracker.onPointerDown({ pointerId: 23, x: 490, y: 880, wasTouch: true, role: 'cool', nowMs: 1420 });
    tracker.onPointerMove({ pointerId: 22, x: 270, y: 400, isDown: true, wasTouch: true, nowMs: 1430 });
    expect(tracker.isUiPointerCaptured(22)).toBe(true);
    expect(tracker.isCoolPadHeld()).toBe(true);
    expect(tracker.getCoolPointerId()).toBe(23);
    tracker.onPointerMove({ pointerId: 23, x: 270, y: 400, isDown: true, wasTouch: true, nowMs: 1440 });
    expect(tracker.isUiPointerCaptured(23)).toBe(true);
    expect(tracker.isCoolPadHeld()).toBe(false);
    const aimMove = tracker.onPointerMove({
      pointerId: 21,
      x: 340,
      y: 420,
      isDown: true,
      wasTouch: true,
      nowMs: 1450,
    });
    expect(aimMove).toEqual({ updatedAim: true, aimX: 340, aimY: 378 });
    expect(tracker.getAimPointerId()).toBe(21);
    tracker.onPointerUp(21, 1460);
    tracker.onPointerUp(22, 1460);
    tracker.onPointerUp(23, 1460);
    expect(tracker.isUiPointerCaptured(22)).toBe(false);
    expect(tracker.isUiPointerCaptured(23)).toBe(false);
  });

  it('Wave-25A: SHOWCASE_SWIPE_BAND_RECT has strict zero overlap with Showcase lane/buttons, covers info+stat area, and resolveShowcaseHorizontalSwipe enforces 48px + 1.6x dominance + signed direction safely', () => {
    const rectsOverlap = (
      a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    // 1. Exported constants & immutability
    expect(Object.isFrozen(SHOWCASE_SWIPE_BAND_RECT)).toBe(true);
    expect(SHOWCASE_SWIPE_BAND_RECT).toEqual({ x: 32, y: 550, w: 476, h: 207 });
    expect(SHOWCASE_SWIPE_MIN_DX_PX).toBe(48);
    expect(SHOWCASE_SWIPE_MIN_DOMINANCE_RATIO).toBe(1.6);

    // 2. Strictly inside SHOWCASE_MODAL_RECT & covers full lower info + 2x2 stat-bar thumb zone
    const bandTop = SHOWCASE_SWIPE_BAND_RECT.y;
    const bandBottom = SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h;
    const bandLeft = SHOWCASE_SWIPE_BAND_RECT.x;
    const bandRight = SHOWCASE_SWIPE_BAND_RECT.x + SHOWCASE_SWIPE_BAND_RECT.w;
    expect(bandLeft).toBeGreaterThanOrEqual(SHOWCASE_MODAL_RECT.x);
    expect(bandRight).toBeLessThanOrEqual(SHOWCASE_MODAL_RECT.x + SHOWCASE_MODAL_RECT.w);
    expect(bandTop).toBeGreaterThanOrEqual(SHOWCASE_MODAL_RECT.y);
    expect(bandBottom).toBeLessThanOrEqual(SHOWCASE_MODAL_RECT.y + SHOWCASE_MODAL_RECT.h);

    // Covers personality copy (y=556..622) & SHOWCASE_STAT_BAR_AREA (x=52..488, y=632..744)
    expect(bandTop).toBeLessThanOrEqual(556);
    expect(bandLeft).toBeLessThanOrEqual(SHOWCASE_STAT_BAR_AREA.x);
    expect(bandRight).toBeGreaterThanOrEqual(SHOWCASE_STAT_BAR_AREA.x + SHOWCASE_STAT_BAR_AREA.w);
    expect(bandBottom).toBeGreaterThanOrEqual(SHOWCASE_STAT_BAR_AREA.y + SHOWCASE_STAT_BAR_AREA.h);

    // 3. Strictly zero overlap & verified vertical clearances with ALL interactive Showcase hit rects
    const laneBottom = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h; // 540
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, SHOWCASE_LANE_RECT)).toBe(false);
    expect(bandTop - laneBottom).toBe(10);

    const switcherTouchSlop = 9;
    const touchPrevHit = {
      x: SHOWCASE_PREV_BTN.x - switcherTouchSlop,
      y: SHOWCASE_PREV_BTN.y - switcherTouchSlop,
      w: SHOWCASE_PREV_BTN.w + switcherTouchSlop * 2,
      h: SHOWCASE_PREV_BTN.h + switcherTouchSlop * 2,
    };
    const touchNextHit = {
      x: SHOWCASE_NEXT_BTN.x - switcherTouchSlop,
      y: SHOWCASE_NEXT_BTN.y - switcherTouchSlop,
      w: SHOWCASE_NEXT_BTN.w + switcherTouchSlop * 2,
      h: SHOWCASE_NEXT_BTN.h + switcherTouchSlop * 2,
    };
    expect(touchPrevHit.y + touchPrevHit.h).toBeLessThanOrEqual(200);
    expect(touchNextHit.y + touchNextHit.h).toBeLessThanOrEqual(200);
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchPrevHit)).toBe(false);
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchNextHit)).toBe(false);

    const touchLaunchHit = { x: SHOWCASE_LAUNCH_BTN.x, y: 759, w: SHOWCASE_LAUNCH_BTN.w, h: 62 };
    const touchCloseHit = { x: SHOWCASE_CLOSE_BTN.x, y: 759, w: SHOWCASE_CLOSE_BTN.w, h: 62 };
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchLaunchHit)).toBe(false);
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchCloseHit)).toBe(false);
    expect(touchLaunchHit.y - bandBottom).toBe(2);
    expect(touchCloseHit.y - bandBottom).toBe(2);
    expect(bandBottom).toBeGreaterThanOrEqual(
      SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h,
    );

    // Comfortable one-handed thumb target on 390x844 portrait
    const mobileViewport = computeViewportScale({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      logicalWidth: WORLD_WIDTH,
      logicalHeight: WORLD_HEIGHT,
    });
    const scale390 = mobileViewport.displayWidth / WORLD_WIDTH;
    expect(SHOWCASE_SWIPE_BAND_RECT.w * scale390).toBeGreaterThanOrEqual(340);
    expect(SHOWCASE_SWIPE_BAND_RECT.h * scale390).toBeGreaterThanOrEqual(140);
    expect(SHOWCASE_SWIPE_MIN_DX_PX * scale390).toBeGreaterThanOrEqual(34);

    // 4. hitTestTouchShowcaseSwipeBand exact boundary, outside-edge, interactive-rect, and non-finite checks
    expect(hitTestTouchShowcaseSwipeBand(bandLeft, bandTop)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(bandRight, bandTop)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(bandLeft, bandBottom)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(bandRight, bandBottom)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(270, 650)).toBe(true);

    expect(hitTestTouchShowcaseSwipeBand(bandLeft - 1, 650)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(bandRight + 1, 650)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(270, bandTop - 1)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(270, bandBottom + 1)).toBe(false);

    // Must reject lane bottom (540), turret base (506), switcher centers, and touch CTA top (759)
    expect(hitTestTouchShowcaseSwipeBand(270, laneBottom)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(270, 506)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(SHOWCASE_PREV_BTN.x + 22, SHOWCASE_PREV_BTN.y + 22)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(SHOWCASE_NEXT_BTN.x + 22, SHOWCASE_NEXT_BTN.y + 22)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(150, 759)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(380, 759)).toBe(false);

    expect(hitTestTouchShowcaseSwipeBand(Number.NaN, 650)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(270, Number.NaN)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(Number.POSITIVE_INFINITY, 650)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(270, Number.NEGATIVE_INFINITY)).toBe(false);

    // 5. resolveShowcaseHorizontalSwipe exact threshold (47px vs 48px), 1.6x dominance, signed directions, and non-finite guards
    expect(resolveShowcaseHorizontalSwipe(0, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-0, -0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-47, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-47.99, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(47, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(47.99, 0)).toBe(0);

    // Exact 48px horizontal threshold: swipe LEFT (dx < 0) -> +1 (next), swipe RIGHT (dx > 0) -> -1 (prev)
    expect(resolveShowcaseHorizontalSwipe(-48, 0)).toBe(1);
    expect(resolveShowcaseHorizontalSwipe(48, 0)).toBe(-1);
    expect(resolveShowcaseHorizontalSwipe(-140, 15)).toBe(1);
    expect(resolveShowcaseHorizontalSwipe(140, -15)).toBe(-1);

    // Dominance ratio 1.6x exact boundary: |dx| >= |dy| * 1.6
    expect(resolveShowcaseHorizontalSwipe(-48, 30)).toBe(1);
    expect(resolveShowcaseHorizontalSwipe(-48, -30)).toBe(1);
    expect(resolveShowcaseHorizontalSwipe(48, 30)).toBe(-1);
    expect(resolveShowcaseHorizontalSwipe(48, -30)).toBe(-1);
    expect(resolveShowcaseHorizontalSwipe(-48, 30.1)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-48, -30.1)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(48, 30.1)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(48, -30.1)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-80, 50)).toBe(1);
    expect(resolveShowcaseHorizontalSwipe(-80, 50.1)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(80, 50)).toBe(-1);
    expect(resolveShowcaseHorizontalSwipe(80, 50.1)).toBe(0);

    // Reject vertical and 45-degree diagonal drags
    expect(resolveShowcaseHorizontalSwipe(0, 120)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(0, -120)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(20, 140)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-100, 100)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(100, -100)).toBe(0);

    // Reject non-finite inputs cleanly
    expect(resolveShowcaseHorizontalSwipe(Number.NaN, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(0, Number.NaN)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-100, Number.NaN)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(Number.POSITIVE_INFINITY, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(Number.NEGATIVE_INFINITY, 0)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(-100, Number.POSITIVE_INFINITY)).toBe(0);
    expect(resolveShowcaseHorizontalSwipe(100, Number.NEGATIVE_INFINITY)).toBe(0);
  });

  it('Wave-26D R13-B-1: hitTestTouchShowcaseSwipeBand covers roster strip (y=749..755) and flanking </> chevrons down to y=757 with strict 2px seam guard above y=759 CTAs', () => {
    const rectsOverlap = (
      a: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
      b: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    ): boolean =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    const touchLaunchHit = { x: SHOWCASE_LAUNCH_BTN.x, y: 759, w: SHOWCASE_LAUNCH_BTN.w, h: 62 };
    const touchCloseHit = { x: SHOWCASE_CLOSE_BTN.x, y: 759, w: SHOWCASE_CLOSE_BTN.w, h: 62 };
    const bandBottom = SHOWCASE_SWIPE_BAND_RECT.y + SHOWCASE_SWIPE_BAND_RECT.h;

    // Roster strip center, flanking < / > chevrons, and bottom edge y=757 must be inside swipe band
    expect(hitTestTouchShowcaseSwipeBand(270, 752)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(155, 752)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(385, 752)).toBe(true);
    expect(hitTestTouchShowcaseSwipeBand(270, 757)).toBe(true);

    // 2 logical px seam guard above y=759 touch CTA hit rects
    expect(hitTestTouchShowcaseSwipeBand(270, 758)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(150, 759)).toBe(false);
    expect(hitTestTouchShowcaseSwipeBand(380, 759)).toBe(false);

    expect(bandBottom).toBe(757);
    expect(bandBottom).toBeGreaterThanOrEqual(
      SHOWCASE_ROSTER_STRIP_RECT.y + SHOWCASE_ROSTER_STRIP_RECT.h,
    );
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchLaunchHit)).toBe(false);
    expect(rectsOverlap(SHOWCASE_SWIPE_BAND_RECT, touchCloseHit)).toBe(false);
    expect(touchLaunchHit.y - bandBottom).toBe(2);
    expect(touchCloseHit.y - bandBottom).toBe(2);
  });

  it('Wave-27B R14-B-1: OnboardingFlowController treats boss_intro as non-live phase in getViewState and freezes timers/confirm toast in step()', () => {
    const ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });

    // Step 1 ('aim'): boss_intro hides banner/cue while combat and intermission show them
    for (const isTouchMode of [false, true]) {
      const introAim = ctrl.getViewState({
        phase: 'boss_intro',
        isTouchMode,
        visualTimeMs: 500,
        flashEnabled: true,
        flashIntensity: 1,
      });
      expect(introAim.bannerVisible).toBe(false);
      expect(introAim.cueTarget).toBe('none');
      expect(introAim.promptText).toBe('');
      expect(introAim.stepTag).toBe('');
      expect(introAim.pulseAlpha).toBe(0);
      expect(introAim.aimGuideOffset).toBe(0);
    }

    expect(
      ctrl.getViewState({
        phase: 'combat',
        isTouchMode: true,
        visualTimeMs: 500,
        flashEnabled: true,
        flashIntensity: 1,
      }).bannerVisible,
    ).toBe(true);
    expect(
      ctrl.getViewState({
        phase: 'intermission',
        isTouchMode: true,
        visualTimeMs: 500,
        flashEnabled: true,
        flashIntensity: 1,
      }).bannerVisible,
    ).toBe(true);

    // Complete Step 1 -> active confirm toast + Step 2 ('throttle_redline')
    ctrl.recordAimMove(200, 400);
    ctrl.recordAimMove(260, 400);
    ctrl.recordHit(1);
    expect(ctrl.getStep()).toBe('throttle_redline');

    // Step 2 ('throttle_redline'): boss_intro hides banner/cue AND step(dt, 'boss_intro') freezes confirm toast & timeout
    for (const isTouchMode of [false, true]) {
      const introThrottle = ctrl.getViewState({
        phase: 'boss_intro',
        isTouchMode,
        visualTimeMs: 700,
        flashEnabled: true,
        flashIntensity: 1,
      });
      expect(introThrottle.bannerVisible).toBe(false);
      expect(introThrottle.cueTarget).toBe('none');
      expect(introThrottle.promptText).toBe('');
      expect(introThrottle.stepTag).toBe('');
      expect(introThrottle.pulseAlpha).toBe(0);
    }

    expect(ctrl.step(ONBOARDING_CONFIRM_STEP_MS * 3, 'boss_intro')).toBe(false);
    expect(ctrl.step(ONBOARDING_THROTTLE_TIMEOUT_MS * 2, 'boss_intro')).toBe(false);
    expect(ctrl.getStep()).toBe('throttle_redline');

    // Returning to combat preserves confirm toast alpha=1 and restores Step 2 banner
    const resumedCombat = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 900,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(resumedCombat.bannerVisible).toBe(true);
    expect(resumedCombat.cueTarget).toBe('throttle_bar');
    expect(resumedCombat.confirmAlpha).toBe(1);
  });

  it('Wave-31H: drawTouchCoolPad honors #26 cryoInversion & inRedlineZone semantics with backward-compatible fallback and WCAG >= 3.0:1 cryo token', () => {
    const recordCoolPadFillColor = (
      input: Parameters<typeof drawTouchCoolPad>[1],
    ): number | undefined => {
      const stripX = TOUCH_COOL_PAD_RECT.x + 6;
      const stripY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h - 8;
      const stripW = TOUCH_COOL_PAD_RECT.w - 12;
      let fillColor = 0;
      const fills: Array<{ x: number; y: number; w: number; h: number; color: number }> = [];
      const g: GraphicsLike = {
        fillStyle(color: number) {
          fillColor = color;
          return this;
        },
        lineStyle() {
          return this;
        },
        fillRect(x: number, y: number, w: number, h: number) {
          fills.push({ x, y, w, h, color: fillColor });
          return this;
        },
        fillTriangle() {
          return this;
        },
        beginPath() {
          return this;
        },
        moveTo() {
          return this;
        },
        lineTo() {
          return this;
        },
        strokePath() {
          return this;
        },
      };
      drawTouchCoolPad(g, input);
      const heatFill = fills.find(
        (r) =>
          r.x === stripX &&
          r.y === stripY &&
          r.h === 4 &&
          r.color !== ONBOARDING_TOUCH_COLORS.coolPadHeatTrough &&
          r.w <= stripW,
      );
      return heatFill?.color;
    };

    const relativeLum = (hex: number): number => {
      const ch = [(hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
    };
    const contrast = (fg: number, bg: number): number => {
      const l1 = relativeLum(fg);
      const l2 = relativeLum(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    // 1. Ice-cyan cryo token exposed on ONBOARDING_TOUCH_COLORS with > 8:1 WCAG 1.4.11 contrast
    const cryoColor = ONBOARDING_TOUCH_COLORS.coolPadHeatCryo;
    expect(cryoColor).toBe(0x38bdf8);
    expect(contrast(cryoColor, ONBOARDING_TOUCH_COLORS.coolPadHeatTrough)).toBeGreaterThan(8.0);
    expect(contrast(cryoColor, 0x0b0f17)).toBeGreaterThan(8.0);

    // 2. Under #26 cryoInversion: 22% sweet spot -> ice-cyan 0x38bdf8; 78% hot (non-redline) -> normal, NOT amber redline
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: false,
        heatRatio: 0.22,
        flashEnabled: true,
        flashIntensity: 1,
        inRedlineZone: true,
        cryoInversion: true,
      }),
    ).toBe(0x38bdf8);

    const cryoHotColor = recordCoolPadFillColor({
      active: false,
      overheated: false,
      heatRatio: 0.78,
      flashEnabled: true,
      flashIntensity: 1,
      inRedlineZone: false,
      cryoInversion: true,
    });
    expect(cryoHotColor).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatNormal);
    expect(cryoHotColor).not.toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatRedline);

    // Overheat still overrides cryoInversion cleanly
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: true,
        heatRatio: 1,
        flashEnabled: true,
        flashIntensity: 1,
        inRedlineZone: false,
        cryoInversion: true,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatOverheat);

    // 3. Explicit inRedlineZone without cryoInversion overrides raw REDLINE_MIN_RATIO threshold
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: false,
        heatRatio: 0.62,
        flashEnabled: true,
        flashIntensity: 1,
        inRedlineZone: true,
        cryoInversion: false,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatRedline);
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: false,
        heatRatio: 0.92,
        flashEnabled: true,
        flashIntensity: 1,
        inRedlineZone: false,
        cryoInversion: false,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatNormal);

    // 4. Omitted optional fields strictly fall back to legacy heat >= REDLINE_MIN_RATIO logic
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: false,
        heatRatio: 0.22,
        flashEnabled: true,
        flashIntensity: 1,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatNormal);
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: false,
        heatRatio: 0.78,
        flashEnabled: true,
        flashIntensity: 1,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatRedline);
    expect(
      recordCoolPadFillColor({
        active: false,
        overheated: true,
        heatRatio: 0.78,
        flashEnabled: true,
        flashIntensity: 1,
      }),
    ).toBe(ONBOARDING_TOUCH_COLORS.coolPadHeatOverheat);
  });

  it('keeps onboardingFlow.ts and touchControls.ts pure with zero Phaser/DOM/meta coupling', () => {
    const onboardingSrc = readFileSync(
      resolve(process.cwd(), 'src/game/onboardingFlow.ts'),
      'utf8',
    );
    const touchSrc = readFileSync(resolve(process.cwd(), 'src/game/touchControls.ts'), 'utf8');

    for (const src of [onboardingSrc, touchSrc]) {
      expect(src).not.toMatch(/\bphaser\b/i);
      expect(src).not.toMatch(/\bwindow\b/);
      expect(src).not.toMatch(/\bdocument\b/);
      expect(src).not.toMatch(/:\s*any\b|\bas\s+any\b|<any>|any\[\]/);
      expect(src).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
      expect(src).not.toMatch(/\.\.\/meta\b/);
    }
  });

  it('[Wave-17 P2-4] guards getTouchThrottleHitRects against -Infinity/NaN rightGuardX and enforces atomic non-touch aim coordinate pairs on down and secondary promotion', () => {
    const upRawRight = DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.x + DEFAULT_THROTTLE_CONTROLS_LAYOUT.up.w; // 372

    // 1. rightGuardX = -Infinity: guard is infinitely to the left -> rightSlop = 0 (right edge stops at upRawRight = 372)
    const negInfRects = getTouchThrottleHitRects(
      DEFAULT_THROTTLE_CONTROLS_LAYOUT,
      true,
      Number.NEGATIVE_INFINITY,
    );
    expect(negInfRects.up.x + negInfRects.up.w).toBe(upRawRight);
    expect(
      hitTestTouchThrottleControl(
        upRawRight + 1,
        930,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        true,
        Number.NEGATIVE_INFINITY,
      ),
    ).toBeNull();

    // 2. rightGuardX = NaN: conservative right slop cap (<= upRawRight + 4 = 376, never bleeds past dead-zone)
    const nanRects = getTouchThrottleHitRects(
      DEFAULT_THROTTLE_CONTROLS_LAYOUT,
      true,
      Number.NaN,
    );
    expect(nanRects.up.x + nanRects.up.w).toBeLessThanOrEqual(upRawRight + 4);
    expect(nanRects.up.x + nanRects.up.w).toBe(376);
    expect(
      hitTestTouchThrottleControl(
        377,
        930,
        DEFAULT_THROTTLE_CONTROLS_LAYOUT,
        true,
        Number.NaN,
      ),
    ).toBeNull();

    // 3. rightGuardX = +Infinity: explicit unguarded contract preserves full TOUCH_SLOP_PX (372 + 10 = 382)
    const posInfRects = getTouchThrottleHitRects(
      DEFAULT_THROTTLE_CONTROLS_LAYOUT,
      true,
      Number.POSITIVE_INFINITY,
    );
    expect(posInfRects.up.x + posInfRects.up.w).toBe(upRawRight + TOUCH_SLOP_PX);

    // 4. Primary non-touch pointerdown with half-NaN coordinates must not tear X or Y
    const primaryTracker = new TouchInputTracker({ initialTouchMode: false });
    primaryTracker.onPointerDown({ pointerId: 1, x: 200, y: 458, wasTouch: false, role: 'aim' });
    primaryTracker.onPointerUp(1);
    expect(primaryTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });

    primaryTracker.onPointerDown({
      pointerId: 2,
      x: 300,
      y: Number.NaN,
      wasTouch: false,
      role: 'aim',
    });
    expect(primaryTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });
    primaryTracker.onPointerUp(2);

    primaryTracker.onPointerDown({
      pointerId: 3,
      x: Number.NaN,
      y: 500,
      wasTouch: false,
      role: 'aim',
    });
    expect(primaryTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });
    primaryTracker.onPointerUp(3);

    // 5. Secondary non-touch aim with half-NaN / half-Infinity promoted on primary release:
    //    must preserve prior aim without X/Y tearing AND return updatedAim: false!
    for (const [badX, badY] of [
      [300, Number.NaN],
      [Number.NaN, 500],
      [300, Number.POSITIVE_INFINITY],
      [Number.NEGATIVE_INFINITY, 500],
    ] as const) {
      const promoTracker = new TouchInputTracker({ initialTouchMode: false });
      promoTracker.onPointerDown({ pointerId: 10, x: 200, y: 500, wasTouch: true, role: 'aim' });
      expect(promoTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });

      promoTracker.onPointerDown({
        pointerId: 11,
        x: badX,
        y: badY,
        wasTouch: false,
        role: 'aim',
      });
      const res = promoTracker.onPointerMove({
        pointerId: 10,
        x: 200,
        y: 500,
        isDown: false,
        wasTouch: true,
      });
      expect(res).toEqual({ updatedAim: false, aimX: 200, aimY: 458 });
      expect(promoTracker.getAimPointerId()).toBe(11);
      expect(promoTracker.getLastAimPoint()).toEqual({ x: 200, y: 458 });
      promoTracker.onPointerUp(11);
    }

    // 6. Control: valid finite secondary non-touch aim promotes with updatedAim: true and exact coords
    const validPromo = new TouchInputTracker({ initialTouchMode: false });
    validPromo.onPointerDown({ pointerId: 20, x: 200, y: 500, wasTouch: true, role: 'aim' });
    validPromo.onPointerDown({ pointerId: 21, x: 310, y: 420, wasTouch: false, role: 'aim' });
    const validRes = validPromo.onPointerMove({
      pointerId: 20,
      x: 200,
      y: 500,
      isDown: false,
      wasTouch: true,
    });
    expect(validRes).toEqual({ updatedAim: true, aimX: 310, aimY: 420 });
    expect(validPromo.getLastAimPoint()).toEqual({ x: 310, y: 420 });
  });
});

describe('[Wave-18 P2-1] Cross-tab onboarding completion persistence', () => {
  it('marks completed: true in pending persist patch when local unflushed progress merges with partial external progress to complete onboarding, while keeping 0 patch when external is already completed', () => {
    // 1. Tab A has unflushed aimed + shiftedThrottle; Tab B syncs only pickedCard: true (completed: false)
    const mergedCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    mergedCtrl.recordAimMove(200, 400);
    mergedCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    expect(mergedCtrl.recordHit(1)).toEqual({ aimed: true });
    expect(mergedCtrl.recordThrottleChange()).toEqual({ shiftedThrottle: true });
    expect(mergedCtrl.hasPendingPatch()).toBe(true);
    expect(mergedCtrl.isCompleted()).toBe(false);

    expect(
      mergedCtrl.syncExternalProgress({
        aimed: false,
        shiftedThrottle: false,
        pickedCard: true,
        completed: false,
      }),
    ).toBe(true);
    expect(mergedCtrl.isCompleted()).toBe(true);
    expect(mergedCtrl.getStep()).toBe('done');
    expect(mergedCtrl.hasPendingPatch()).toBe(true);
    expect(mergedCtrl.consumePendingPatch()).toEqual({
      aimed: true,
      shiftedThrottle: true,
      completed: true,
    });
    expect(mergedCtrl.consumePendingPatch()).toBeNull();

    // 2. Local already had aimed + shiftedThrottle with 0 pending mask; partial external pickedCard completes onboarding -> persists completed: true
    const alreadyFlushedCtrl = new OnboardingFlowController({
      initialProgress: {
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
        completed: false,
      },
    });
    expect(alreadyFlushedCtrl.hasPendingPatch()).toBe(false);
    expect(
      alreadyFlushedCtrl.syncExternalProgress({
        aimed: false,
        shiftedThrottle: false,
        pickedCard: true,
        completed: false,
      }),
    ).toBe(true);
    expect(alreadyFlushedCtrl.isCompleted()).toBe(true);
    expect(alreadyFlushedCtrl.consumePendingPatch()).toEqual({ completed: true });
    expect(alreadyFlushedCtrl.consumePendingPatch()).toBeNull();

    // 3. Negative guard A: external already reports completed: true -> pending patch clears to null
    const externalDoneCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    externalDoneCtrl.recordAimMove(200, 400);
    externalDoneCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    externalDoneCtrl.recordHit(1);
    externalDoneCtrl.recordThrottleChange();
    expect(externalDoneCtrl.hasPendingPatch()).toBe(true);
    expect(externalDoneCtrl.syncExternalProgress({ completed: true })).toBe(true);
    expect(externalDoneCtrl.isCompleted()).toBe(true);
    expect(externalDoneCtrl.hasPendingPatch()).toBe(false);
    expect(externalDoneCtrl.consumePendingPatch()).toBeNull();

    // 4. Negative guard B: external already has all 3 milestones satisfied -> 0 pending patch
    const externalAllThreeCtrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    externalAllThreeCtrl.recordAimMove(200, 400);
    externalAllThreeCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    externalAllThreeCtrl.recordHit(1);
    externalAllThreeCtrl.recordThrottleChange();
    expect(
      externalAllThreeCtrl.syncExternalProgress({
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
        completed: false,
      }),
    ).toBe(true);
    expect(externalAllThreeCtrl.isCompleted()).toBe(true);
    expect(externalAllThreeCtrl.hasPendingPatch()).toBe(false);
    expect(externalAllThreeCtrl.consumePendingPatch()).toBeNull();

    // 5. Negative guard C: already-completed controller with 0 pending mask ignores stale all-false snapshot (O(1) no-op)
    expect(
      externalDoneCtrl.syncExternalProgress({
        aimed: false,
        shiftedThrottle: false,
        pickedCard: false,
        completed: false,
      }),
    ).toBe(false);
    expect(externalDoneCtrl.consumePendingPatch()).toBeNull();
  });

  it('43. [Wave-31N] preserves suppressed mouse pointers on touch-mode exit, queues completed patch on combined external onboarding merge, and replaces 100vh/100vw fallback on #viewport-shell', () => {
    // 1. Touch/Mouse hybrid modal suppression: exitTouchModeOnMouse deletes touch-suppressed entries
    //    while strictly preserving non-touch (wasTouch=false) suppressed mouse pointers until release.
    const tracker = new TouchInputTracker({ initialTouchMode: false });
    tracker.onPointerDown({
      pointerId: 10,
      x: 240,
      y: 480,
      wasTouch: true,
      role: 'aim',
      nowMs: 100,
    });
    tracker.onPointerUp(10, 100);
    expect(tracker.isTouchModeActive()).toBe(true);

    tracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 460,
      wasTouch: false,
      role: 'aim',
      nowMs: 400,
    });
    expect(tracker.isTouchModeActive()).toBe(true);

    tracker.beginModalSession(500);
    expect(tracker.isPointerSuppressed(1)).toBe(true);
    expect(tracker.isTouchPointerTracked(1)).toBe(false);

    expect(tracker.exitTouchModeOnMouse(700)).toBe(true);
    expect(tracker.isTouchModeActive()).toBe(false);
    expect(tracker.isPointerSuppressed(1)).toBe(true);
    expect(
      tracker.onPointerMove({
        pointerId: 1,
        x: 280,
        y: 440,
        isDown: true,
        wasTouch: false,
        nowMs: 720,
      }).updatedAim,
    ).toBe(false);
    expect(tracker.isPointerSuppressed(1)).toBe(true);
    tracker.onPointerUp(1, 750);
    expect(tracker.isPointerSuppressed(1)).toBe(false);

    // Hybrid stale touch + held mouse suppression: exitTouchModeOnMouse clears touch entry (20) only
    const hybridTracker = new TouchInputTracker({ initialTouchMode: false });
    hybridTracker.onPointerDown({
      pointerId: 20,
      x: 220,
      y: 500,
      wasTouch: true,
      role: 'aim',
      nowMs: 100,
    });
    hybridTracker.beginModalSession(100); // dropped pointerup leaves touch pointer 20 suppressed
    expect(hybridTracker.isPointerSuppressed(20)).toBe(true);
    expect(hybridTracker.isTouchPointerTracked(20)).toBe(true);

    hybridTracker.onPointerDown({
      pointerId: 1,
      x: 260,
      y: 460,
      wasTouch: false,
      role: 'aim',
      nowMs: 400,
    });
    hybridTracker.beginModalSession(500);
    expect(hybridTracker.isPointerSuppressed(20)).toBe(true);
    expect(hybridTracker.isPointerSuppressed(1)).toBe(true);

    expect(hybridTracker.exitTouchModeOnMouse(700)).toBe(true);
    expect(hybridTracker.isTouchModeActive()).toBe(false);
    expect(hybridTracker.isPointerSuppressed(20)).toBe(false);
    expect(hybridTracker.isTouchPointerTracked(20)).toBe(false);
    expect(hybridTracker.isPointerSuppressed(1)).toBe(true);
    hybridTracker.onPointerCancel(1, 750);
    expect(hybridTracker.isPointerSuppressed(1)).toBe(false);

    // 2. Onboarding combined external completion queues PATCH_BIT_COMPLETED when external did not complete
    const combinedCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(combinedCtrl.hasPendingPatch()).toBe(false);
    expect(combinedCtrl.syncExternalProgress({ pickedCard: true })).toBe(true);
    expect(combinedCtrl.isCompleted()).toBe(true);
    expect(combinedCtrl.getStep()).toBe('done');
    expect(combinedCtrl.hasPendingPatch()).toBe(true);
    expect(combinedCtrl.consumePendingPatch()).toEqual({ completed: true });
    expect(combinedCtrl.hasPendingPatch()).toBe(false);
    expect(combinedCtrl.consumePendingPatch()).toBeNull();

    // Preserves unflushed local milestone bit while adding completed: true on combined merge
    const localPlusExtCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: false,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    localPlusExtCtrl.recordAimMove(200, 400);
    localPlusExtCtrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    expect(localPlusExtCtrl.recordHit(1)).toEqual({ aimed: true });
    expect(localPlusExtCtrl.syncExternalProgress({ pickedCard: true })).toBe(true);
    expect(localPlusExtCtrl.isCompleted()).toBe(true);
    expect(localPlusExtCtrl.consumePendingPatch()).toEqual({ aimed: true, completed: true });
    expect(localPlusExtCtrl.hasPendingPatch()).toBe(false);

    // Negative controls: external already sets completed: true OR all 3 flags -> zero redundant write
    const extDoneCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(extDoneCtrl.syncExternalProgress({ completed: true })).toBe(true);
    expect(extDoneCtrl.isCompleted()).toBe(true);
    expect(extDoneCtrl.hasPendingPatch()).toBe(false);
    expect(extDoneCtrl.consumePendingPatch()).toBeNull();

    const extAllFlagsCtrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: true,
        pickedCard: false,
      },
    });
    expect(
      extAllFlagsCtrl.syncExternalProgress({
        aimed: true,
        shiftedThrottle: true,
        pickedCard: true,
      }),
    ).toBe(true);
    expect(extAllFlagsCtrl.isCompleted()).toBe(true);
    expect(extAllFlagsCtrl.hasPendingPatch()).toBe(false);
    expect(extAllFlagsCtrl.consumePendingPatch()).toBeNull();

    // 3. index.html #viewport-shell uses 100% fallback before 100dvh and forbids 100vh/100vw
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
    expect(styleMatch).not.toBeNull();
    const css = (styleMatch?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    const viewportShellBlocks = [...css.matchAll(/#viewport-shell\s*\{([^}]*)\}/g)];
    expect(viewportShellBlocks.length).toBeGreaterThanOrEqual(1);
    const viewportShellCss = viewportShellBlocks.map((m) => m[1] ?? '').join('\n');
    expect(viewportShellCss).toMatch(/position\s*:\s*fixed\b/);
    expect(viewportShellCss).toMatch(/inset\s*:\s*0\b/);
    expect(viewportShellCss).toMatch(/width\s*:\s*100%/);
    expect(viewportShellCss).toMatch(/height\s*:\s*100%\s*;[\s\S]*height\s*:\s*100dvh\b/);
    expect(viewportShellCss).not.toMatch(/\b100vh\b/i);
    expect(viewportShellCss).not.toMatch(/\b100vw\b/i);
  });

  it('44. [Wave-32I] drawOnboardingCue renders banner, badges, road hint, throttle cue, upgrade rim & confirm toast via fillRect fallback when fillTriangle is absent (Canvas2D)', () => {
    const rects: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      color: number;
      alpha: number;
    }> = [];
    let curColor = 0;
    let curAlpha = 1;
    const canvasGfx = {
      fillStyle(color: number, alpha = 1) {
        curColor = color;
        curAlpha = alpha;
        return this;
      },
      lineStyle() {
        throw new Error('forbidden lineStyle');
      },
      fillRect(x: number, y: number, w: number, h: number) {
        rects.push({ x, y, w, h, color: curColor, alpha: curAlpha });
        return this;
      },
      beginPath() {
        throw new Error('forbidden beginPath');
      },
      moveTo() {
        throw new Error('forbidden moveTo');
      },
      lineTo() {
        throw new Error('forbidden lineTo');
      },
      strokePath() {
        throw new Error('forbidden strokePath');
      },
    };
    const g = canvasGfx as unknown as GraphicsLike;
    const c = ONBOARDING_TOUCH_COLORS;
    const badge = getOnboardingStepBadgeRect(false, false);

    // 1. Step 1 (road_aim) with top banner
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const step1View = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 250,
      flashEnabled: false,
      flashIntensity: 0,
    });
    expect(step1View.cueTarget).toBe('road_aim');
    rects.length = 0;
    expect(() =>
      drawOnboardingCue(g, {
        view: step1View,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
      }),
    ).not.toThrow();
    expect(
      rects.some(
        (r) =>
          r.color === c.bannerFill &&
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w &&
          r.h === ONBOARDING_BANNER_RECT.h,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) =>
          r.color === c.stepBadgeFill &&
          r.x === badge.x &&
          r.y === badge.y &&
          r.w === badge.w &&
          r.h === badge.h,
      ),
    ).toBe(true);
    // Fallback chevron backing & foreground rects flanking cx
    const cx = TURRET_X + step1View.aimGuideOffset;
    expect(
      rects.some(
        (r) => r.color === c.aimChevronSteady && r.w === 12 && r.h === 6 && Math.abs(r.x - (cx - 24)) < 1e-6,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) => r.color === c.aimChevronSteady && r.w === 12 && r.h === 6 && Math.abs(r.x - (cx + 12)) < 1e-6,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) => r.color === c.touchTetherBacking && r.w === 16 && r.h === 10 && Math.abs(r.x - (cx - 26)) < 1e-6,
      ),
    ).toBe(true);

    // 2. Step 1 (road_aim) with deferBanner + showRoadHint
    rects.length = 0;
    expect(() =>
      drawOnboardingCue(g, {
        view: step1View,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
        deferBanner: true,
        showRoadHint: true,
      }),
    ).not.toThrow();
    expect(
      rects.some(
        (r) =>
          r.color === c.bannerFill &&
          r.x === ONBOARDING_ROAD_HINT_RECT.x &&
          r.y === ONBOARDING_ROAD_HINT_RECT.y &&
          r.w === ONBOARDING_ROAD_HINT_RECT.w &&
          r.h === ONBOARDING_ROAD_HINT_RECT.h,
      ),
    ).toBe(true);

    // 3. Step 2 (throttle_bar) with downward pointer rect fallback
    ctrl.recordAimMove(200, 400);
    ctrl.recordAimMove(200 + ONBOARDING_AIM_MOVE_THRESHOLD_PX, 400);
    ctrl.recordHit(1);
    ctrl.step(ONBOARDING_CONFIRM_STEP_MS, 'combat');
    const step2View = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1400,
      flashEnabled: false,
      flashIntensity: 0,
    });
    expect(step2View.cueTarget).toBe('throttle_bar');
    rects.length = 0;
    expect(() =>
      drawOnboardingCue(g, {
        view: step2View,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
        throttleHighlightRect: DEFAULT_THROTTLE_HIGHLIGHT_RECT,
      }),
    ).not.toThrow();
    const tipX = DEFAULT_THROTTLE_HIGHLIGHT_RECT.x + DEFAULT_THROTTLE_HIGHLIGHT_RECT.w * 0.5;
    const tipY = DEFAULT_THROTTLE_HIGHLIGHT_RECT.y - 2;
    expect(
      rects.some(
        (r) =>
          r.color === c.throttleBracketSteady &&
          Math.abs(r.x - (tipX - 5)) < 1e-6 &&
          Math.abs(r.y - (tipY - 6)) < 1e-6 &&
          r.w === 10 &&
          r.h === 3,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) =>
          r.color === c.throttleBracketSteady &&
          Math.abs(r.x - (tipX - 2)) < 1e-6 &&
          Math.abs(r.y - (tipY - 3)) < 1e-6 &&
          r.w === 4 &&
          r.h === 3,
      ),
    ).toBe(true);

    // 4. Step 3 (upgrade_cards) with focus rim
    ctrl.recordThrottleChange();
    ctrl.step(ONBOARDING_CONFIRM_STEP_MS, 'combat');
    const step3View = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: false,
      visualTimeMs: 2600,
      flashEnabled: false,
      flashIntensity: 0,
    });
    expect(step3View.cueTarget).toBe('upgrade_cards');
    const cardRim = { x: 42, y: 200, w: 456, h: 360 };
    rects.length = 0;
    expect(() =>
      drawOnboardingCue(g, {
        view: step3View,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
        upgradeHighlightRect: cardRim,
      }),
    ).not.toThrow();
    expect(
      rects.some(
        (r) => r.color === c.bannerFill && r.x === ONBOARDING_BANNER_RECT.x && r.y === ONBOARDING_BANNER_RECT.y,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) => r.color === c.stepBadgeFill && r.x === badge.x && r.y === badge.y,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) => r.color === c.upgradeRimSteady && r.x === cardRim.x && r.y === cardRim.y && r.w === cardRim.w,
      ),
    ).toBe(true);

    // 5. Completion toast (step='done', bannerVisible=false, confirmAlpha=1 -> emerald badge + border)
    ctrl.recordCardPicked();
    const doneView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 2800,
      flashEnabled: false,
      flashIntensity: 0,
    });
    expect(doneView.step).toBe('done');
    expect(doneView.bannerVisible).toBe(false);
    expect(doneView.confirmAlpha).toBeGreaterThan(0.5);
    rects.length = 0;
    expect(() =>
      drawOnboardingCue(g, {
        view: doneView,
        bossBarActive: false,
        flashEnabled: false,
        flashIntensity: 0,
      }),
    ).not.toThrow();
    expect(
      rects.some(
        (r) => r.color === c.bannerFill && r.x === ONBOARDING_BANNER_RECT.x && r.y === ONBOARDING_BANNER_RECT.y,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) => r.color === c.confirmBadgeFill && r.x === badge.x && r.y === badge.y && r.w === badge.w && r.h === badge.h,
      ),
    ).toBe(true);
    expect(
      rects.some(
        (r) =>
          r.color === c.bannerBorderConfirm &&
          r.x === ONBOARDING_BANNER_RECT.x &&
          r.y === ONBOARDING_BANNER_RECT.y &&
          r.w === ONBOARDING_BANNER_RECT.w,
      ),
    ).toBe(true);
  });

  it('[Commit M10] New-turret first-deployment micro-tip covers all 5 unlockable turrets cleanly, respects bannerDeferred/expiry/phase-exit/session-dedupe, and never disturbs Run-1 onboarding', () => {
    const viewIn = {
      phase: 'combat' as const,
      isTouchMode: false,
      visualTimeMs: 2000,
      flashEnabled: true,
      flashIntensity: 1,
    };

    // 1. Starter turret ('ashrain'), unknown keys, and prototype keys return null cleanly
    expect(getNewTurretTip('ashrain')).toBeNull();
    expect(getNewTurretTip('unknown-turret')).toBeNull();
    expect(getNewTurretTip('toString')).toBeNull();
    expect(getNewTurretTip('constructor')).toBeNull();
    expect(getNewTurretTip('__proto__')).toBeNull();

    // 2. All 5 unlockable turrets have crisp 2-char badges & <= 22-char / <= 260px (13px CJK) prompts inside the 308px text slot
    const unlockableIds = ['ridgebreaker', 'cinderlob', 'mawbore', 'ashlance', 'tidereel'] as const;
    for (const id of unlockableIds) {
      const tip = getNewTurretTip(id);
      expect(tip, `${id} must define a delivery micro-tip`).not.toBeNull();
      expect(tip!.badge.length).toBe(2);
      expect(tip!.prompt.length).toBeLessThanOrEqual(ONBOARDING_MAX_PROMPT_CHARS);
      let estWidthPx = 0;
      for (let i = 0; i < tip!.prompt.length; i += 1) {
        estWidthPx += tip!.prompt.charCodeAt(i) > 0xff ? 13 : 7.4;
      }
      expect(estWidthPx, `${id} prompt must fit comfortably inside 308px banner slot`).toBeLessThanOrEqual(260);
    }

    // 3. Disabled or incomplete Run-1 controllers reject triggerNewTurretTip without burning session dedupe
    const disabledCtrl = new OnboardingFlowController({
      initialProgress: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
      disabled: true,
    });
    expect(disabledCtrl.triggerNewTurretTip('ridgebreaker')).toBe(false);
    expect(disabledCtrl.isNewTurretTipActive()).toBe(false);

    const run1Ctrl = new OnboardingFlowController({
      initialProgress: DEFAULT_ONBOARDING_PROGRESS,
    });
    expect(run1Ctrl.triggerNewTurretTip('ridgebreaker')).toBe(false);
    expect(run1Ctrl.isNewTurretTipActive()).toBe(false);
    // Completing Run-1 onboarding later still allows 'ridgebreaker' to coach once
    run1Ctrl.syncExternalProgress({ completed: true, aimed: true, shiftedThrottle: true, pickedCard: true });
    expect(run1Ctrl.triggerNewTurretTip('ridgebreaker')).toBe(true);
    expect(run1Ctrl.isNewTurretTipActive()).toBe(true);

    // 4. Full lifecycle on completed veteran controller: deferred during 1500ms wave banner, visible for exact 6500ms, calm cueTarget='none'
    const ctrl = new OnboardingFlowController({
      initialProgress: { completed: true, aimed: true, shiftedThrottle: true, pickedCard: true },
    });
    expect(ctrl.triggerNewTurretTip('ashrain')).toBe(false);
    expect(ctrl.triggerNewTurretTip('ridgebreaker')).toBe(true);
    expect(ctrl.isNewTurretTipActive()).toBe(true);

    // Deferred behind 1500ms Tide-1 wave banner: remaining duration stays frozen
    for (let t = 0; t < 1500; t += 50) {
      expect(ctrl.step(50, 'combat', true)).toBe(false);
    }
    const visibleView = ctrl.getViewState(viewIn);
    expect(visibleView.active).toBe(true);
    expect(visibleView.bannerVisible).toBe(true);
    expect(visibleView.step).toBe('done');
    expect(visibleView.cueTarget).toBe('none');
    expect(visibleView.pulseAlpha).toBe(0);
    expect(visibleView.stepTag).toBe('断脊');
    expect(visibleView.promptText).toBe(getNewTurretTip('ridgebreaker')!.prompt);

    // Exact duration: still active at duration - 1ms, dismissed cleanly at duration
    expect(ctrl.step(ONBOARDING_NEW_TURRET_TIP_DURATION_MS - 1, 'combat', false)).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(true);
    expect(ctrl.getViewState(viewIn).bannerVisible).toBe(true);
    expect(ctrl.step(1, 'combat', false)).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(false);
    expect(ctrl.getViewState(viewIn).active).toBe(false);
    expect(ctrl.getViewState(viewIn).bannerVisible).toBe(false);

    // 5. Session-scoped deduplication: re-launching with 'ridgebreaker' NEVER nags twice, while switching to 'cinderlob' coaches once
    ctrl.resetForNewRun();
    expect(ctrl.triggerNewTurretTip('ridgebreaker')).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(false);

    expect(ctrl.triggerNewTurretTip('cinderlob')).toBe(true);
    const cinderView = ctrl.getViewState(viewIn);
    expect(cinderView.bannerVisible).toBe(true);
    expect(cinderView.stepTag).toBe('余烬');
    expect(cinderView.promptText).toBe(getNewTurretTip('cinderlob')!.prompt);

    // 6. Leaving combat (e.g. Tide-1 clear -> 'intermission' / 'upgrade') immediately dismisses the tip so it never leaks into Tide 2
    expect(ctrl.step(16, 'intermission', false)).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(false);
    expect(ctrl.getViewState(viewIn).active).toBe(false);

    // 7. recordRunEnded / resetForNewRun clears any active tip cleanly
    expect(ctrl.triggerNewTurretTip('mawbore')).toBe(true);
    expect(ctrl.isNewTurretTipActive()).toBe(true);
    ctrl.recordRunEnded({ finalTide: 1, kills: 3 });
    expect(ctrl.isNewTurretTipActive()).toBe(false);
    expect(ctrl.triggerNewTurretTip('mawbore')).toBe(false);

    // 8. [Commit M11 hardening] Non-finite/non-positive dtMs, non-string turretId, and same-frame thermal-rescue expiry snapshot
    expect(ctrl.triggerNewTurretTip(null as unknown as 'ashlance')).toBe(false);
    expect(ctrl.triggerNewTurretTip(123 as unknown as 'ashlance')).toBe(false);
    expect(ctrl.triggerNewTurretTip('ashlance')).toBe(true);
    for (const badDt of [Number.NaN, 0, -50, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(ctrl.step(badDt, 'combat', false)).toBe(false);
    }
    expect(ctrl.step(ONBOARDING_NEW_TURRET_TIP_DURATION_MS - 1, 'combat', false)).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(true);
    expect(ctrl.step(1, 'combat', false)).toBe(false);
    expect(ctrl.isNewTurretTipActive()).toBe(false);

    // Same-frame thermal rescue expiry must NOT consume turret-tip countdown in the exact frame thermal rescue expires
    const rescueThenTipCtrl = new OnboardingFlowController({
      initialProgress: { completed: false, aimed: true, shiftedThrottle: true, pickedCard: false },
    });
    rescueThenTipCtrl.recordCardPicked();
    rescueThenTipCtrl.step(ONBOARDING_CONFIRM_DONE_MS, 'combat', false);
    expect(rescueThenTipCtrl.recordThermalState(2, 0.92, false, 2, 'combat')).toBe(true);
    expect(rescueThenTipCtrl.triggerNewTurretTip('tidereel')).toBe(true);
    // Advance full ONBOARDING_THERMAL_RESCUE_DURATION_MS (7500ms > 6500ms) in one tick:
    // thermal rescue expires this frame, so hadThermalRescueBefore freezes turretTipRemainingMs at full 6500ms!
    rescueThenTipCtrl.step(ONBOARDING_THERMAL_RESCUE_DURATION_MS, 'combat', false);
    expect(rescueThenTipCtrl.isThermalRescueActive()).toBe(false);
    expect(rescueThenTipCtrl.isNewTurretTipActive()).toBe(true);
    rescueThenTipCtrl.step(ONBOARDING_NEW_TURRET_TIP_DURATION_MS - 1, 'combat', false);
    expect(rescueThenTipCtrl.isNewTurretTipActive()).toBe(true);
    rescueThenTipCtrl.step(1, 'combat', false);
    expect(rescueThenTipCtrl.isNewTurretTipActive()).toBe(false);
  });
});
