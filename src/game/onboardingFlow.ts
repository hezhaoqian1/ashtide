import type { TurretId } from '../data/types.ts';
import { resolveSafeIntensity01, sanitizeVisualTimeSec } from '../render/config.ts';
import type { SimPhase } from '../sim/types.ts';

export interface OnboardingProgressSnapshot {
  readonly completed: boolean;
  readonly aimed: boolean;
  readonly shiftedThrottle: boolean;
  readonly pickedCard: boolean;
}

export interface OnboardingProgressPatch {
  readonly completed?: boolean;
  readonly aimed?: boolean;
  readonly shiftedThrottle?: boolean;
  readonly pickedCard?: boolean;
}

export type OnboardingStep = 'aim' | 'throttle_redline' | 'pick_card' | 'done';
export type OnboardingCueTarget = 'road_aim' | 'throttle_bar' | 'upgrade_cards' | 'none';

export interface OnboardingFlowOptions {
  readonly initialProgress: OnboardingProgressSnapshot;
  readonly disabled?: boolean;
}

export interface OnboardingViewInput {
  readonly phase: SimPhase;
  readonly isTouchMode: boolean;
  readonly visualTimeMs: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly reducedMotion?: boolean | undefined;
}

export interface OnboardingViewState {
  readonly active: boolean;
  readonly bannerVisible: boolean;
  readonly step: OnboardingStep;
  readonly cueTarget: OnboardingCueTarget;
  readonly promptText: string;
  readonly stepTag: string;
  readonly confirmText: string;
  readonly confirmAlpha: number;
  readonly pulseAlpha: number;
  readonly aimGuideOffset: number;
}

export interface MutableOnboardingViewState {
  active: boolean;
  bannerVisible: boolean;
  step: OnboardingStep;
  cueTarget: OnboardingCueTarget;
  promptText: string;
  stepTag: string;
  confirmText: string;
  confirmAlpha: number;
  pulseAlpha: number;
  aimGuideOffset: number;
}

export interface OnboardingRunEndInfo {
  readonly finalTide?: number;
  readonly kills?: number;
}

export const DEFAULT_ONBOARDING_PROGRESS: OnboardingProgressSnapshot = {
  completed: false,
  aimed: false,
  shiftedThrottle: false,
  pickedCard: false,
};

export const ONBOARDING_AIM_MOVE_THRESHOLD_PX = 48;
export const ONBOARDING_AIM_TIMEOUT_MS = 9000;
export const ONBOARDING_THROTTLE_TIMEOUT_MS = 16000;
export const ONBOARDING_CONFIRM_STEP_MS = 1100;
export const ONBOARDING_CONFIRM_DONE_MS = 1200;
export const ONBOARDING_MAX_PROMPT_CHARS = 22;

// WCAG 2.1 SC 2.3.1: strictly below 2.0 Hz (1.5 Hz) with steady non-zero floor when flash is disabled.
export const ONBOARDING_PULSE_HZ = 1.5;
export const ONBOARDING_PULSE_STEADY_ALPHA = 0.58;
export const ONBOARDING_PULSE_FLASH_BOOST = 0.04;
export const ONBOARDING_PULSE_SWING_ALPHA = 0.3;

export const ONBOARDING_AIM_GUIDE_HZ = 0.75;
export const ONBOARDING_AIM_GUIDE_AMPLITUDE_PX = 56;

export const ONBOARDING_THERMAL_RESCUE_MIN_TIDE = 2;
export const ONBOARDING_THERMAL_RESCUE_MAX_TIDE = 3;
export const ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO = 0.88;
export const ONBOARDING_THERMAL_MANUAL_COOL_MIN_RATIO = 0.5;
export const ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO = 0.45;
export const ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS = 250;
export const ONBOARDING_THERMAL_RESCUE_DURATION_MS = 7500;
export const ONBOARDING_THERMAL_RESCUE_MAX_TRIGGERS = 2;
export const ONBOARDING_NEW_TURRET_TIP_DURATION_MS = 6500;

export interface NewTurretTipEntry {
  readonly badge: string;
  readonly prompt: string;
}

const NEW_TURRET_TIPS: Readonly<Record<Exclude<TurretId, 'ashrain'>, NewTurretTipEntry>> = Object.freeze({
  ridgebreaker: Object.freeze({ badge: '断脊', prompt: '直线6穿重击退 · 瞄纵列连串并控温' }),
  cinderlob: Object.freeze({ badge: '余烬', prompt: '0.5秒引信爆破 · 预判提前量防过热' }),
  mawbore: Object.freeze({ badge: '裂口', prompt: '贴脸220内满伤 · 远射衰减防锁死' }),
  ashlance: Object.freeze({ badge: '贯灰', prompt: '借前排作踏板 · 纵列连穿越穿伤越高' }),
  tidereel: Object.freeze({ badge: '折潮', prompt: '悬停折返140%重斩 · 借回程弧扫侧翼' }),
});

function getNewTurretTipBit(turretId: string): number {
  switch (turretId) {
    case 'ridgebreaker':
      return 1;
    case 'cinderlob':
      return 2;
    case 'mawbore':
      return 4;
    case 'ashlance':
      return 8;
    case 'tidereel':
      return 16;
    default:
      return 0;
  }
}

/**
 * Returns the concise non-modal first-deployment delivery micro-tip for unlockable turrets
 * (returns `null` for starter `ashrain` or unknown/prototype keys).
 */
export function getNewTurretTip(turretId: string): NewTurretTipEntry | null {
  if (typeof turretId !== 'string' || !Object.prototype.hasOwnProperty.call(NEW_TURRET_TIPS, turretId)) {
    return null;
  }
  return NEW_TURRET_TIPS[turretId as Exclude<TurretId, 'ashrain'>];
}

const TWO_PI = Math.PI * 2;
const CONFIRM_FADE_TAIL_RATIO = 0.35;
const THERMAL_RESCUE_EPISODE_RESET_RATIO = 0.7;
const THERMAL_RESCUE_EARLY_DISMISS_RATIO = 0.55;

const PROMPT_AIM_DESKTOP = '移动瞄准 · 自动开火';
const PROMPT_AIM_TOUCH = '按住屏幕拖动瞄准 · 自动开火';
const PROMPT_THROTTLE_DESKTOP = '滚轮/Q·E 换档 · 红线区 +45%伤';
const PROMPT_THROTTLE_TOUCH = '轻点档位或-/+换档 · 红线 +45%伤';
const PROMPT_PICK_CARD_DESKTOP = '点击或按 1/2/3 选卡 · 立刻改写打法';
const PROMPT_PICK_CARD_TOUCH = '轻点一张卡片 · 立刻改写打法';

const STEP_TAG_THERMAL_RESCUE = '降温';
const PROMPT_THERMAL_NEAR_DESKTOP = '即将过热 · 按Q降省热档或空格散热';
const PROMPT_THERMAL_NEAR_TOUCH = '即将过热 · 点-降档或按住右侧散热';
const PROMPT_THERMAL_OVERHEAT_DESKTOP = '过热锁死 · 按Q降省热档防再锁';
const PROMPT_THERMAL_OVERHEAT_TOUCH = '过热锁死 · 点-降省热档防再锁';

const CONFIRM_AIM_TEXT = '✓ 瞄准就绪';
const CONFIRM_THROTTLE_TEXT = '✓ 控温掌握';
const CONFIRM_CARD_TEXT = '✓ 选卡就绪';
const CONFIRM_DONE_TEXT = '✓ 上手完成';
const CONFIRM_THERMAL_DOWNSHIFT_COOL_TEXT = '控温生效 · 省热档可边打边冷';
const CONFIRM_THERMAL_DOWNSHIFT_STEP_TEXT = '控温生效 · 再降省热档可边打边冷';
const CONFIRM_THERMAL_COOLHOLD_TEXT = '控温生效 · 停火可快冷';

const PATCH_BIT_AIMED = 1;
const PATCH_BIT_SHIFTED_THROTTLE = 2;
const PATCH_BIT_PICKED_CARD = 4;
const PATCH_BIT_COMPLETED = 8;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value >= 1 ? 1 : value;
}

function isLiveGameplayPhase(phase: SimPhase): boolean {
  return phase === 'combat' || phase === 'intermission';
}

function buildPatchFromMask(mask: number): OnboardingProgressPatch | null {
  if (mask === 0) {
    return null;
  }
  const patch: {
    completed?: boolean;
    aimed?: boolean;
    shiftedThrottle?: boolean;
    pickedCard?: boolean;
  } = {};
  if ((mask & PATCH_BIT_AIMED) !== 0) {
    patch.aimed = true;
  }
  if ((mask & PATCH_BIT_SHIFTED_THROTTLE) !== 0) {
    patch.shiftedThrottle = true;
  }
  if ((mask & PATCH_BIT_PICKED_CARD) !== 0) {
    patch.pickedCard = true;
  }
  if ((mask & PATCH_BIT_COMPLETED) !== 0) {
    patch.completed = true;
  }
  return patch;
}

export function createOnboardingViewScratch(): MutableOnboardingViewState {
  return {
    active: false,
    bannerVisible: false,
    step: 'done',
    cueTarget: 'none',
    promptText: '',
    stepTag: '',
    confirmText: '',
    confirmAlpha: 0,
    pulseAlpha: 0,
    aimGuideOffset: 0,
  };
}

/**
 * Pure, framework-free controller for Ashtide's first-30s interactive onboarding.
 * Guides new players through aiming, throttle/redline heat management, and upgrade card
 * picking during live play without modal walls or combat pauses.
 *
 * `step(dtMs, phase, bannerDeferred)` is strictly zero-allocation.
 */
export class OnboardingFlowController {
  private readonly disabled: boolean;
  private completed: boolean;
  private aimed: boolean;
  private shiftedThrottle: boolean;
  private pickedCard: boolean;

  private currentStep: OnboardingStep;
  private stepElapsedMs = 0;

  private hasAimAnchor = false;
  private lastAimX = 0;
  private lastAimY = 0;
  private aimMoveAccumPx = 0;
  private hasLandedHit = false;

  private confirmText = '';
  private confirmDurationMs = 0;
  private confirmRemainingMs = 0;

  private pendingPatchMask = 0;
  private stepCompletedCue = false;

  private startedAsNewPlayer: boolean;
  private cooldownMastered = false;
  private thermalRescueMode: 'none' | 'near_overheat' | 'overheat_lock' = 'none';
  private thermalRescueRemainingMs = 0;
  private thermalRescueTriggers = 0;
  private thermalRescueEpisodeActive = false;
  private thermalRescueLockShownInEpisode = false;
  private manualCoolHoldMs = 0;

  private coachedTurretMask = 0;
  private activeTurretTipId: Exclude<TurretId, 'ashrain'> | null = null;
  private turretTipRemainingMs = 0;

  constructor(options: OnboardingFlowOptions) {
    this.disabled = Boolean(options.disabled);
    const init = options.initialProgress;
    const allStepsDone = Boolean(init.aimed) && Boolean(init.shiftedThrottle) && Boolean(init.pickedCard);
    this.completed = Boolean(init.completed) || allStepsDone;
    this.aimed = Boolean(init.aimed) || this.completed;
    this.shiftedThrottle = Boolean(init.shiftedThrottle) || this.completed;
    this.pickedCard = Boolean(init.pickedCard) || this.completed;
    this.startedAsNewPlayer = !this.disabled && !this.completed;
    this.currentStep = this.resolveCurrentStep();
  }

  private resolveCurrentStep(): OnboardingStep {
    if (this.disabled || this.completed) {
      return 'done';
    }
    if (!this.aimed) {
      return 'aim';
    }
    if (!this.shiftedThrottle) {
      return 'throttle_redline';
    }
    if (!this.pickedCard) {
      return 'pick_card';
    }
    this.completed = true;
    return 'done';
  }

  private setConfirmToast(text: string, durationMs: number): void {
    this.confirmText = text;
    this.confirmDurationMs = durationMs;
    this.confirmRemainingMs = durationMs;
  }

  private clearConfirmToast(): void {
    this.confirmText = '';
    this.confirmDurationMs = 0;
    this.confirmRemainingMs = 0;
  }

  private clearThermalRescueState(): void {
    this.thermalRescueMode = 'none';
    this.thermalRescueRemainingMs = 0;
    this.thermalRescueEpisodeActive = false;
    this.thermalRescueLockShownInEpisode = false;
    this.manualCoolHoldMs = 0;
  }

  private clearTurretTip(): void {
    this.activeTurretTipId = null;
    this.turretTipRemainingMs = 0;
  }

  private canRunThermalRescue(tide: number, phase: SimPhase): boolean {
    return (
      this.startedAsNewPlayer &&
      !this.disabled &&
      !this.cooldownMastered &&
      phase === 'combat' &&
      Number.isInteger(tide) &&
      tide >= ONBOARDING_THERMAL_RESCUE_MIN_TIDE &&
      tide <= ONBOARDING_THERMAL_RESCUE_MAX_TIDE
    );
  }

  private completeAimStepInternal(fromTimeout = false): number {
    if (this.aimed) {
      return 0;
    }
    let deltaMask = PATCH_BIT_AIMED;
    this.aimed = true;
    this.stepElapsedMs = 0;

    const justCompletedAll = this.shiftedThrottle && this.pickedCard && !this.completed;
    if (justCompletedAll) {
      this.completed = true;
      deltaMask |= PATCH_BIT_COMPLETED;
    }

    if (!fromTimeout) {
      this.stepCompletedCue = true;
      if (justCompletedAll) {
        this.setConfirmToast(CONFIRM_DONE_TEXT, ONBOARDING_CONFIRM_DONE_MS);
      } else {
        this.setConfirmToast(CONFIRM_AIM_TEXT, ONBOARDING_CONFIRM_STEP_MS);
      }
    }

    this.currentStep = this.resolveCurrentStep();
    this.pendingPatchMask |= deltaMask;
    return deltaMask;
  }

  private completeThrottleStepInternal(fromTimeout = false): number {
    if (this.shiftedThrottle) {
      return 0;
    }
    let deltaMask = PATCH_BIT_SHIFTED_THROTTLE;
    this.shiftedThrottle = true;

    if (this.currentStep === 'throttle_redline') {
      this.stepElapsedMs = 0;
      const justCompletedAll = this.aimed && this.pickedCard && !this.completed;
      if (justCompletedAll) {
        this.completed = true;
        deltaMask |= PATCH_BIT_COMPLETED;
      }

      if (!fromTimeout) {
        this.stepCompletedCue = true;
        if (justCompletedAll) {
          this.setConfirmToast(CONFIRM_DONE_TEXT, ONBOARDING_CONFIRM_DONE_MS);
        } else {
          this.setConfirmToast(CONFIRM_THROTTLE_TEXT, ONBOARDING_CONFIRM_STEP_MS);
        }
      }

      this.currentStep = this.resolveCurrentStep();
    }

    this.pendingPatchMask |= deltaMask;
    return deltaMask;
  }

  private completeCardStepInternal(): number {
    if (this.pickedCard) {
      return 0;
    }
    let deltaMask = PATCH_BIT_PICKED_CARD;
    this.pickedCard = true;
    this.stepCompletedCue = true;

    const allMilestonesDone = this.aimed && this.shiftedThrottle && this.pickedCard;
    if (allMilestonesDone && !this.completed) {
      this.completed = true;
      deltaMask |= PATCH_BIT_COMPLETED;
      this.stepElapsedMs = 0;
      this.currentStep = 'done';
      this.setConfirmToast(CONFIRM_DONE_TEXT, ONBOARDING_CONFIRM_DONE_MS);
    } else {
      // Early Tide 1 card pick before aim/throttle finished: keep unfinished step active
      // and preserve its stepElapsedMs so Tide 2 resumes cleanly without losing the lesson.
      this.currentStep = this.resolveCurrentStep();
      this.setConfirmToast(CONFIRM_CARD_TEXT, ONBOARDING_CONFIRM_STEP_MS);
    }

    this.pendingPatchMask |= deltaMask;
    return deltaMask;
  }

  getStep(): OnboardingStep {
    return this.currentStep;
  }

  isCompleted(): boolean {
    return this.completed;
  }

  isDisabled(): boolean {
    return this.disabled;
  }

  getProgressSnapshot(): OnboardingProgressSnapshot {
    return {
      completed: this.completed,
      aimed: this.aimed,
      shiftedThrottle: this.shiftedThrottle,
      pickedCard: this.pickedCard,
    };
  }

  hasPendingPatch(): boolean {
    return this.pendingPatchMask !== 0;
  }

  consumePendingPatch(): OnboardingProgressPatch | null {
    const mask = this.pendingPatchMask;
    if (mask === 0) {
      return null;
    }
    this.pendingPatchMask = 0;
    return buildPatchFromMask(mask);
  }

  consumeStepCompletedCue(): boolean {
    if (!this.stepCompletedCue) {
      return false;
    }
    this.stepCompletedCue = false;
    return true;
  }

  /**
   * Advances onboarding timers and timeout fallbacks.
   * When `bannerDeferred` is true (e.g., a central tide/card/debut banner hides onboarding HUD),
   * freezes `confirmRemainingMs` and `stepElapsedMs` so confirmation toasts and step timeouts
   * are never silently consumed while hidden.
   * Strictly zero-allocation on every frame.
   * Returns `true` if a step completed during this frame.
   */
  step(dtMs: number, phase: SimPhase, bannerDeferred = false): boolean {
    if (this.disabled) {
      return false;
    }
    if (phase !== 'combat') {
      this.clearThermalRescueState();
      this.clearTurretTip();
    }
    const maxConfirmMs =
      Number.isFinite(this.confirmDurationMs) &&
      this.confirmDurationMs > 0 &&
      this.confirmDurationMs <= ONBOARDING_CONFIRM_DONE_MS
        ? this.confirmDurationMs
        : ONBOARDING_CONFIRM_DONE_MS;
    if (!Number.isFinite(this.confirmRemainingMs) || this.confirmRemainingMs < 0) {
      this.clearConfirmToast();
    } else if (this.confirmRemainingMs > maxConfirmMs) {
      this.confirmRemainingMs = maxConfirmMs;
    }

    if (!Number.isFinite(this.thermalRescueRemainingMs) || this.thermalRescueRemainingMs < 0) {
      this.thermalRescueMode = 'none';
      this.thermalRescueRemainingMs = 0;
      this.manualCoolHoldMs = 0;
    } else if (this.thermalRescueRemainingMs > ONBOARDING_THERMAL_RESCUE_DURATION_MS) {
      this.thermalRescueRemainingMs = ONBOARDING_THERMAL_RESCUE_DURATION_MS;
    }

    if (!Number.isFinite(this.turretTipRemainingMs) || this.turretTipRemainingMs < 0) {
      this.clearTurretTip();
    } else if (this.turretTipRemainingMs > ONBOARDING_NEW_TURRET_TIP_DURATION_MS) {
      this.turretTipRemainingMs = ONBOARDING_NEW_TURRET_TIP_DURATION_MS;
    }

    if (!Number.isFinite(this.stepElapsedMs) || this.stepElapsedMs < 0) {
      this.stepElapsedMs = 0;
    }

    const safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    if (safeDt <= 0 || bannerDeferred === true || phase === 'boss_intro') {
      return false;
    }

    const hadConfirmBefore = this.confirmRemainingMs > 0;
    if (hadConfirmBefore) {
      this.confirmRemainingMs -= safeDt;
      if (this.confirmRemainingMs <= 0) {
        this.clearConfirmToast();
      }
    }

    const hadThermalRescueBefore = this.thermalRescueMode !== 'none';
    if (
      hadThermalRescueBefore &&
      !hadConfirmBefore &&
      this.thermalRescueRemainingMs > 0
    ) {
      this.thermalRescueRemainingMs -= safeDt;
      if (this.thermalRescueRemainingMs <= 0) {
        this.thermalRescueMode = 'none';
        this.thermalRescueRemainingMs = 0;
        this.manualCoolHoldMs = 0;
      }
    }

    if (
      this.completed &&
      this.activeTurretTipId !== null &&
      !hadConfirmBefore &&
      !hadThermalRescueBefore &&
      this.turretTipRemainingMs > 0
    ) {
      this.turretTipRemainingMs -= safeDt;
      if (this.turretTipRemainingMs <= 0) {
        this.clearTurretTip();
      }
    }

    if (this.completed || this.currentStep === 'done') {
      return false;
    }

    if (this.currentStep === 'aim') {
      if (phase === 'combat') {
        this.stepElapsedMs += safeDt;
        if (this.stepElapsedMs >= ONBOARDING_AIM_TIMEOUT_MS) {
          return this.completeAimStepInternal(true) !== 0;
        }
      }
      return false;
    }

    if (this.currentStep === 'throttle_redline') {
      if (phase === 'combat') {
        this.stepElapsedMs += safeDt;
        if (this.stepElapsedMs >= ONBOARDING_THROTTLE_TIMEOUT_MS) {
          return this.completeThrottleStepInternal(true) !== 0;
        }
      }
      return false;
    }

    return false;
  }

  recordAimMove(aimX: number, aimY: number): OnboardingProgressPatch | null {
    if (this.disabled || this.completed || this.currentStep !== 'aim') {
      return null;
    }
    if (!Number.isFinite(aimX) || !Number.isFinite(aimY)) {
      return null;
    }
    if (!this.hasAimAnchor) {
      this.hasAimAnchor = true;
      this.lastAimX = aimX;
      this.lastAimY = aimY;
      return null;
    }
    const dx = aimX - this.lastAimX;
    const dy = aimY - this.lastAimY;
    this.lastAimX = aimX;
    this.lastAimY = aimY;
    if (!Number.isFinite(this.aimMoveAccumPx) || this.aimMoveAccumPx < 0) {
      this.aimMoveAccumPx = 0;
    }
    this.aimMoveAccumPx += Math.hypot(dx, dy);

    if (this.aimMoveAccumPx >= ONBOARDING_AIM_MOVE_THRESHOLD_PX && this.hasLandedHit) {
      return buildPatchFromMask(this.completeAimStepInternal());
    }
    return null;
  }

  recordHit(kills?: number): OnboardingProgressPatch | null {
    if (this.disabled || this.completed) {
      return null;
    }
    if (kills !== undefined && (!Number.isFinite(kills) || kills <= 0)) {
      return null;
    }
    this.hasLandedHit = true;
    if (!Number.isFinite(this.aimMoveAccumPx) || this.aimMoveAccumPx < 0) {
      this.aimMoveAccumPx = 0;
    }
    if (this.currentStep === 'aim' && this.aimMoveAccumPx >= ONBOARDING_AIM_MOVE_THRESHOLD_PX) {
      return buildPatchFromMask(this.completeAimStepInternal());
    }
    return null;
  }

  recordKills(kills: number): OnboardingProgressPatch | null {
    if (!Number.isFinite(kills) || kills <= 0) {
      return null;
    }
    return this.recordHit(kills);
  }

  recordThrottleChange(): OnboardingProgressPatch | null {
    if (this.disabled || this.completed) {
      return null;
    }
    return buildPatchFromMask(this.completeThrottleStepInternal());
  }

  recordRedlineEntered(): OnboardingProgressPatch | null {
    if (this.disabled || this.completed) {
      return null;
    }
    return buildPatchFromMask(this.completeThrottleStepInternal());
  }

  recordCardPicked(): OnboardingProgressPatch | null {
    if (this.disabled || this.completed) {
      return null;
    }
    return buildPatchFromMask(this.completeCardStepInternal());
  }

  /**
   * Monitors turret thermal state during Tides 2..3 combat for new players so those who
   * upshift after Step 2 or overheat without knowing how to cool down receive a concise
   * cooldown rescue micro-cue without starving Tide 2-3 budget during Tide 1.
   * Strictly zero-allocation on every frame.
   */
  recordThermalState(
    tide: number,
    heatRatio: number,
    overheated: boolean,
    throttleTier: number,
    phase: SimPhase,
    bannerDeferred = false,
  ): boolean {
    if (phase !== 'combat') {
      this.clearThermalRescueState();
      return false;
    }
    if (
      !Number.isInteger(tide) ||
      !Number.isFinite(heatRatio) ||
      !Number.isInteger(throttleTier) ||
      throttleTier < 0 ||
      throttleTier > 3
    ) {
      return false;
    }
    if (!this.canRunThermalRescue(tide, phase)) {
      if (this.thermalRescueMode !== 'none') {
        this.thermalRescueMode = 'none';
        this.thermalRescueRemainingMs = 0;
        this.manualCoolHoldMs = 0;
      }
      return false;
    }

    const tier = throttleTier === 0 ? 0 : throttleTier;
    const deferredByBanner = bannerDeferred === true;
    const hasConfirmToast =
      Number.isFinite(this.confirmRemainingMs) && this.confirmRemainingMs > 0;
    const deferredByHud = deferredByBanner || hasConfirmToast;

    if (this.thermalRescueMode !== 'none') {
      if (tier <= 0) {
        this.thermalRescueMode = 'none';
        this.thermalRescueRemainingMs = 0;
        this.manualCoolHoldMs = 0;
        if (!overheated && heatRatio < THERMAL_RESCUE_EPISODE_RESET_RATIO) {
          this.thermalRescueEpisodeActive = false;
          this.thermalRescueLockShownInEpisode = false;
        }
        return false;
      }
      if (overheated && tier > 0 && this.thermalRescueMode === 'near_overheat') {
        this.thermalRescueMode = 'overheat_lock';
        this.thermalRescueRemainingMs = ONBOARDING_THERMAL_RESCUE_DURATION_MS;
        this.thermalRescueLockShownInEpisode = true;
        this.manualCoolHoldMs = 0;
      } else if (this.thermalRescueMode === 'overheat_lock' && !overheated) {
        this.manualCoolHoldMs = 0;
        if (tier >= 2 && heatRatio >= ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO) {
          this.thermalRescueMode = 'near_overheat';
          this.thermalRescueRemainingMs = ONBOARDING_THERMAL_RESCUE_DURATION_MS;
        } else {
          this.thermalRescueMode = 'none';
          this.thermalRescueRemainingMs = 0;
          if (heatRatio < THERMAL_RESCUE_EPISODE_RESET_RATIO) {
            this.thermalRescueEpisodeActive = false;
            this.thermalRescueLockShownInEpisode = false;
          }
        }
      } else if (
        this.thermalRescueMode === 'near_overheat' &&
        !deferredByHud &&
        !overheated &&
        (!Number.isFinite(this.manualCoolHoldMs) || this.manualCoolHoldMs <= 0) &&
        heatRatio < THERMAL_RESCUE_EARLY_DISMISS_RATIO
      ) {
        this.thermalRescueMode = 'none';
        this.thermalRescueRemainingMs = 0;
        this.thermalRescueEpisodeActive = false;
        this.thermalRescueLockShownInEpisode = false;
        this.manualCoolHoldMs = 0;
      }
      return false;
    }

    if (!overheated && heatRatio < THERMAL_RESCUE_EPISODE_RESET_RATIO) {
      this.thermalRescueEpisodeActive = false;
      this.thermalRescueLockShownInEpisode = false;
    }

    if (deferredByBanner) {
      return false;
    }

    // Do not steal focus while Step 1 or Step 2 owns the combat onboarding banner.
    if (
      !this.completed &&
      (this.currentStep === 'aim' || this.currentStep === 'throttle_redline')
    ) {
      return false;
    }

    const desired: 'none' | 'near_overheat' | 'overheat_lock' = overheated
      ? tier > 0
        ? 'overheat_lock'
        : 'none'
      : tier >= 2 && heatRatio >= ONBOARDING_THERMAL_NEAR_OVERHEAT_RATIO
        ? 'near_overheat'
        : 'none';

    if (desired === 'none') {
      return false;
    }
    if (
      this.thermalRescueEpisodeActive &&
      !(desired === 'overheat_lock' && !this.thermalRescueLockShownInEpisode)
    ) {
      return false;
    }
    if (this.thermalRescueTriggers >= ONBOARDING_THERMAL_RESCUE_MAX_TRIGGERS) {
      return false;
    }

    if (Number.isFinite(this.confirmRemainingMs) && this.confirmRemainingMs > 0) {
      // Preempt stale '✓ 上手完成' celebration toast immediately if the turret enters active overheat lockout.
      if (
        desired === 'overheat_lock' &&
        this.completed &&
        this.confirmText === CONFIRM_DONE_TEXT
      ) {
        this.clearConfirmToast();
      } else {
        return false;
      }
    }

    this.thermalRescueMode = desired;
    this.thermalRescueRemainingMs = ONBOARDING_THERMAL_RESCUE_DURATION_MS;
    this.thermalRescueTriggers += 1;
    this.thermalRescueEpisodeActive = true;
    this.thermalRescueLockShownInEpisode = desired === 'overheat_lock';
    return true;
  }

  /**
   * Records a combat throttle downshift (e.g. Q / scroll-down / touch `-`).
   * Requires combat phase and landing at Tier <= 1 in a meaningful heat context so
   * intermission/upgrade shifts, accidental low-heat taps, or Tier 3->2 shifts leave
   * rescue armed. Rapid Tier 2->1->0 downshifts truthfully upgrade the active confirm toast.
   * Strictly zero-allocation.
   */
  recordThrottleDown(
    heatRatio: number,
    overheated: boolean,
    newTier = 0,
    phase: SimPhase = 'combat',
  ): boolean {
    if (this.disabled || !this.startedAsNewPlayer || phase !== 'combat') {
      return false;
    }
    if (!Number.isInteger(newTier) || newTier < 0 || newTier > 3) {
      return false;
    }
    const tier = newTier === 0 ? 0 : newTier;
    if (this.cooldownMastered) {
      if (
        tier === 0 &&
        Number.isFinite(this.confirmRemainingMs) &&
        this.confirmRemainingMs > 0 &&
        this.confirmText === CONFIRM_THERMAL_DOWNSHIFT_STEP_TEXT
      ) {
        this.setConfirmToast(CONFIRM_THERMAL_DOWNSHIFT_COOL_TEXT, ONBOARDING_CONFIRM_STEP_MS);
      }
      return false;
    }
    if (tier > 1) {
      return false;
    }
    const meaningful =
      this.thermalRescueMode !== 'none' ||
      overheated ||
      (Number.isFinite(heatRatio) && heatRatio >= ONBOARDING_THERMAL_DOWNSHIFT_MIN_RATIO);
    if (!meaningful) {
      return false;
    }
    const wasShowingRescue = this.thermalRescueMode !== 'none';
    this.cooldownMastered = true;
    this.clearThermalRescueState();
    if (wasShowingRescue) {
      this.stepCompletedCue = true;
      this.setConfirmToast(
        tier <= 0 ? CONFIRM_THERMAL_DOWNSHIFT_COOL_TEXT : CONFIRM_THERMAL_DOWNSHIFT_STEP_TEXT,
        ONBOARDING_CONFIRM_STEP_MS,
      );
    }
    return true;
  }

  /**
   * Accumulates continuous manual pause-to-cool hold time (Space / RMB / touch cool pad)
   * while heated and not overheated. Strictly zero-allocation on every frame.
   */
  recordManualCoolHold(
    dtMs: number,
    heatRatio: number,
    overheated: boolean,
    phase: SimPhase,
  ): boolean {
    if (this.disabled || !this.startedAsNewPlayer || this.cooldownMastered) {
      return false;
    }
    const safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 0;
    if (phase !== 'combat' || overheated) {
      this.manualCoolHoldMs = 0;
      return false;
    }
    if (!Number.isFinite(this.manualCoolHoldMs) || this.manualCoolHoldMs < 0) {
      this.manualCoolHoldMs = 0;
    }
    if (safeDt <= 0) {
      return false;
    }
    const meaningful =
      this.thermalRescueMode !== 'none' ||
      (Number.isFinite(heatRatio) && heatRatio >= ONBOARDING_THERMAL_MANUAL_COOL_MIN_RATIO);
    if (!meaningful) {
      this.manualCoolHoldMs = 0;
      return false;
    }
    this.manualCoolHoldMs += safeDt;
    if (this.manualCoolHoldMs >= ONBOARDING_THERMAL_MANUAL_COOL_HOLD_MS) {
      const wasShowingRescue = this.thermalRescueMode !== 'none';
      this.cooldownMastered = true;
      this.clearThermalRescueState();
      if (wasShowingRescue) {
        this.stepCompletedCue = true;
        this.setConfirmToast(CONFIRM_THERMAL_COOLHOLD_TEXT, ONBOARDING_CONFIRM_STEP_MS);
      }
      return true;
    }
    return false;
  }

  resetManualCoolHold(): void {
    this.manualCoolHoldMs = 0;
  }

  isThermalRescueActive(): boolean {
    return (
      !this.disabled &&
      this.startedAsNewPlayer &&
      !this.cooldownMastered &&
      this.thermalRescueMode !== 'none' &&
      Number.isFinite(this.thermalRescueRemainingMs) &&
      this.thermalRescueRemainingMs > 0
    );
  }

  /**
   * Arms a one-shot, non-modal Tide-1 delivery micro-tip when a veteran player deploys
   * a newly unlocked or freshly equipped unlockable turret for the first time this session.
   * Rejects without burning the session dedupe bit when disabled or Run-1 onboarding is incomplete.
   */
  triggerNewTurretTip(turretId: TurretId): boolean {
    if (this.disabled || !this.completed || typeof turretId !== 'string') {
      return false;
    }
    const bit = getNewTurretTipBit(turretId);
    if (bit === 0 || (this.coachedTurretMask & bit) !== 0) {
      return false;
    }
    this.coachedTurretMask |= bit;
    this.activeTurretTipId = turretId as Exclude<TurretId, 'ashrain'>;
    this.turretTipRemainingMs = ONBOARDING_NEW_TURRET_TIP_DURATION_MS;
    return true;
  }

  isNewTurretTipActive(): boolean {
    return (
      !this.disabled &&
      this.completed &&
      this.activeTurretTipId !== null &&
      Number.isFinite(this.turretTipRemainingMs) &&
      this.turretTipRemainingMs > 0
    );
  }

  recordRunEnded(info?: OnboardingRunEndInfo): OnboardingProgressPatch | null {
    if (this.disabled) {
      return null;
    }
    this.hasAimAnchor = false;
    this.aimMoveAccumPx = 0;
    this.hasLandedHit = false;
    this.stepElapsedMs = 0;
    this.clearThermalRescueState();
    this.clearTurretTip();
    this.clearConfirmToast();
    this.stepCompletedCue = false;

    if (this.completed) {
      return null;
    }

    let deltaMask = 0;
    const finalTide =
      info?.finalTide !== undefined && Number.isFinite(info.finalTide) ? info.finalTide : 0;
    const kills = info?.kills !== undefined && Number.isFinite(info.kills) ? info.kills : 0;

    if (this.pickedCard) {
      if (!this.aimed) {
        this.aimed = true;
        deltaMask |= PATCH_BIT_AIMED;
      }
      if (!this.shiftedThrottle) {
        this.shiftedThrottle = true;
        deltaMask |= PATCH_BIT_SHIFTED_THROTTLE;
      }
      this.completed = true;
      deltaMask |= PATCH_BIT_COMPLETED;
    } else if (finalTide >= 2 || kills >= 10) {
      if (!this.aimed) {
        this.aimed = true;
        deltaMask |= PATCH_BIT_AIMED;
      }
      if (!this.shiftedThrottle) {
        this.shiftedThrottle = true;
        deltaMask |= PATCH_BIT_SHIFTED_THROTTLE;
      }
    }

    this.currentStep = this.resolveCurrentStep();
    this.pendingPatchMask |= deltaMask;
    return buildPatchFromMask(deltaMask);
  }

  resetForNewRun(): void {
    this.hasAimAnchor = false;
    this.aimMoveAccumPx = 0;
    this.hasLandedHit = false;
    this.stepElapsedMs = 0;
    this.clearConfirmToast();
    this.clearThermalRescueState();
    this.clearTurretTip();
    this.stepCompletedCue = false;
    this.startedAsNewPlayer = !this.disabled && !this.completed;
    this.thermalRescueTriggers = 0;
    if (!this.startedAsNewPlayer) {
      this.cooldownMastered = false;
    }
    this.currentStep = this.resolveCurrentStep();
  }

  /**
   * Monotonically merges externally-synced onboarding progress (e.g. cross-tab storage sync)
   * without regressing local state or double-triggering confirm toasts.
   * Clears stale pending patch bits already satisfied externally and clears active step/confirm
   * timers when external sync transitions the controller to completed.
   * Returns `true` iff internal controller state actually changed (O(1) steady-state no-op).
   */
  syncExternalProgress(progress: OnboardingProgressPatch | OnboardingProgressSnapshot): boolean {
    if (this.disabled || !progress) {
      return false;
    }

    const extCompleted = progress.completed === true;
    const extAimed = progress.aimed === true || extCompleted;
    const extShiftedThrottle = progress.shiftedThrottle === true || extCompleted;
    const extPickedCard = progress.pickedCard === true || extCompleted;

    const prevAimed = this.aimed;
    const prevShiftedThrottle = this.shiftedThrottle;
    const prevPickedCard = this.pickedCard;
    const prevCompleted = this.completed;
    const prevStep = this.currentStep;
    const prevPendingMask = this.pendingPatchMask;

    const rawAimed = prevAimed || extAimed;
    const rawShiftedThrottle = prevShiftedThrottle || extShiftedThrottle;
    const rawPickedCard = prevPickedCard || extPickedCard;
    const nextCompleted =
      prevCompleted || extCompleted || (rawAimed && rawShiftedThrottle && rawPickedCard);
    const nextAimed = rawAimed || nextCompleted;
    const nextShiftedThrottle = rawShiftedThrottle || nextCompleted;
    const nextPickedCard = rawPickedCard || nextCompleted;

    let satisfiedMask = 0;
    if (extAimed) {
      satisfiedMask |= PATCH_BIT_AIMED;
    }
    if (extShiftedThrottle) {
      satisfiedMask |= PATCH_BIT_SHIFTED_THROTTLE;
    }
    if (extPickedCard) {
      satisfiedMask |= PATCH_BIT_PICKED_CARD;
    }
    const extAllDone = extCompleted || (extAimed && extShiftedThrottle && extPickedCard);
    if (extAllDone) {
      satisfiedMask |=
        PATCH_BIT_AIMED |
        PATCH_BIT_SHIFTED_THROTTLE |
        PATCH_BIT_PICKED_CARD |
        PATCH_BIT_COMPLETED;
    }
    let nextPendingMask = prevPendingMask & ~satisfiedMask;
    if (nextCompleted && !extAllDone && (nextPendingMask !== 0 || !prevCompleted)) {
      nextPendingMask |= PATCH_BIT_COMPLETED;
    }

    this.aimed = nextAimed;
    this.shiftedThrottle = nextShiftedThrottle;
    this.pickedCard = nextPickedCard;
    this.completed = nextCompleted;
    this.pendingPatchMask = nextPendingMask;

    const nextStep = this.resolveCurrentStep();
    const changed =
      nextAimed !== prevAimed ||
      nextShiftedThrottle !== prevShiftedThrottle ||
      nextPickedCard !== prevPickedCard ||
      nextCompleted !== prevCompleted ||
      nextStep !== prevStep ||
      nextPendingMask !== prevPendingMask;

    if (!changed) {
      return false;
    }

    this.currentStep = nextStep;
    if (nextCompleted && !prevCompleted) {
      this.stepElapsedMs = 0;
      this.hasAimAnchor = false;
      this.aimMoveAccumPx = 0;
      this.hasLandedHit = false;
      this.stepCompletedCue = false;
      this.startedAsNewPlayer = false;
      this.clearThermalRescueState();
      this.clearConfirmToast();
    } else if (nextStep !== prevStep) {
      this.stepElapsedMs = 0;
      if (nextAimed && !prevAimed) {
        this.hasAimAnchor = false;
        this.aimMoveAccumPx = 0;
        this.hasLandedHit = false;
      }
    }
    return true;
  }

  getViewState(
    input: OnboardingViewInput,
    out?: MutableOnboardingViewState,
  ): OnboardingViewState {
    const state = out ?? createOnboardingViewScratch();

    if (this.disabled || !input || typeof input !== 'object') {
      state.active = false;
      state.bannerVisible = false;
      state.step = 'done';
      state.cueTarget = 'none';
      state.promptText = '';
      state.stepTag = '';
      state.confirmText = '';
      state.confirmAlpha = 0;
      state.pulseAlpha = 0;
      state.aimGuideOffset = 0;
      return state;
    }

    const confirmAlpha =
      input.phase === 'defeat' || input.phase === 'victory' ? 0 : this.computeConfirmAlpha();
    const confirmText = confirmAlpha > 0 ? this.confirmText : '';

    let bannerVisible = false;
    let displayStep: OnboardingStep = this.currentStep;
    let cueTarget: OnboardingCueTarget = 'none';
    let promptText = '';
    let stepTag = '';

    if (!this.completed) {
      if (input.phase === 'upgrade' && !this.pickedCard) {
        bannerVisible = true;
        displayStep = 'pick_card';
        cueTarget = 'upgrade_cards';
        promptText = input.isTouchMode ? PROMPT_PICK_CARD_TOUCH : PROMPT_PICK_CARD_DESKTOP;
        stepTag = '3/3';
      } else if (this.currentStep === 'aim' && isLiveGameplayPhase(input.phase)) {
        bannerVisible = true;
        cueTarget = 'road_aim';
        promptText = input.isTouchMode ? PROMPT_AIM_TOUCH : PROMPT_AIM_DESKTOP;
        stepTag = '1/3';
      } else if (this.currentStep === 'throttle_redline' && isLiveGameplayPhase(input.phase)) {
        bannerVisible = true;
        cueTarget = 'throttle_bar';
        promptText = input.isTouchMode ? PROMPT_THROTTLE_TOUCH : PROMPT_THROTTLE_DESKTOP;
        stepTag = '2/3';
      }
    }

    if (
      !bannerVisible &&
      confirmAlpha <= 0 &&
      input.phase === 'combat' &&
      this.startedAsNewPlayer &&
      !this.cooldownMastered &&
      this.thermalRescueMode !== 'none' &&
      Number.isFinite(this.thermalRescueRemainingMs) &&
      this.thermalRescueRemainingMs > 0
    ) {
      bannerVisible = true;
      cueTarget = 'throttle_bar';
      stepTag = STEP_TAG_THERMAL_RESCUE;
      promptText =
        this.thermalRescueMode === 'overheat_lock'
          ? input.isTouchMode
            ? PROMPT_THERMAL_OVERHEAT_TOUCH
            : PROMPT_THERMAL_OVERHEAT_DESKTOP
          : input.isTouchMode
            ? PROMPT_THERMAL_NEAR_TOUCH
            : PROMPT_THERMAL_NEAR_DESKTOP;
    }

    if (
      !bannerVisible &&
      confirmAlpha <= 0 &&
      input.phase === 'combat' &&
      this.completed &&
      this.activeTurretTipId !== null &&
      Number.isFinite(this.turretTipRemainingMs) &&
      this.turretTipRemainingMs > 0
    ) {
      const tip = getNewTurretTip(this.activeTurretTipId);
      if (tip !== null) {
        bannerVisible = true;
        cueTarget = 'none';
        stepTag = tip.badge;
        promptText = tip.prompt;
      }
    }

    const active = !this.completed || confirmAlpha > 0 || bannerVisible;

    const timeSec = sanitizeVisualTimeSec(input.visualTimeMs);
    const effectiveFlash = resolveSafeIntensity01(input.flashEnabled === true, input.flashIntensity);
    const reducedMotion = input.reducedMotion === true;

    let pulseAlpha = 0;
    if (bannerVisible && cueTarget !== 'none') {
      if (effectiveFlash > 0) {
        const pulse01 = reducedMotion
          ? 0
          : 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * ONBOARDING_PULSE_HZ);
        pulseAlpha = clamp01(
          ONBOARDING_PULSE_STEADY_ALPHA +
            (ONBOARDING_PULSE_FLASH_BOOST + ONBOARDING_PULSE_SWING_ALPHA * pulse01) *
              effectiveFlash,
        );
      } else {
        pulseAlpha = ONBOARDING_PULSE_STEADY_ALPHA;
      }
    }

    let aimGuideOffset = 0;
    if (bannerVisible && cueTarget === 'road_aim' && effectiveFlash > 0 && !reducedMotion) {
      const rawOffset =
        Math.sin(timeSec * TWO_PI * ONBOARDING_AIM_GUIDE_HZ) *
        ONBOARDING_AIM_GUIDE_AMPLITUDE_PX *
        effectiveFlash;
      aimGuideOffset = rawOffset === 0 ? 0 : rawOffset;
    }

    state.active = active;
    state.bannerVisible = bannerVisible;
    state.step = displayStep;
    state.cueTarget = cueTarget;
    state.promptText = promptText;
    state.stepTag = stepTag;
    state.confirmText = confirmText;
    state.confirmAlpha = confirmAlpha;
    state.pulseAlpha = pulseAlpha;
    state.aimGuideOffset = aimGuideOffset;
    return state;
  }

  private computeConfirmAlpha(): number {
    if (
      !Number.isFinite(this.confirmRemainingMs) ||
      this.confirmRemainingMs <= 0 ||
      !Number.isFinite(this.confirmDurationMs) ||
      this.confirmDurationMs <= 0 ||
      this.confirmText.length === 0
    ) {
      return 0;
    }
    const clampedDuration =
      this.confirmDurationMs > ONBOARDING_CONFIRM_DONE_MS
        ? ONBOARDING_CONFIRM_DONE_MS
        : this.confirmDurationMs;
    const clampedRemaining =
      this.confirmRemainingMs > clampedDuration ? clampedDuration : this.confirmRemainingMs;
    const fadeWindow = clampedDuration * CONFIRM_FADE_TAIL_RATIO;
    if (fadeWindow <= 0 || clampedRemaining >= fadeWindow) {
      return 1;
    }
    return clamp01(clampedRemaining / fadeWindow);
  }
}
