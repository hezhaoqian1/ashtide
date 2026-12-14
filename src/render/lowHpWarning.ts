/**
 * Defense-line low-HP (<= 35%) four-corner industrial alert brackets & soft corner vignette.
 * Pure deterministic, zero-GC 60Hz state resolver + strict 2-Pass fillRect WebGL renderer:
 * - Pass-1: 0x0d1015@0.86 dark backing L-brackets (zero strokePath / zero earcut)
 * - Pass-2: optional soft inner crimson corner vignette (<= 0.18, Flash-ON only) + foreground L-brackets
 * - Monotonic brick-red (0xe0665c) -> bright-red (0xf87171) via lerpHexRgbMonotonic (WCAG >= 3.05:1)
 * - Strictly < 2.0 Hz non-negative pulse (1.45 Hz, WCAG 2.1 SC 2.3.1), 0Hz freeze under Flash-OFF / reducedMotion
 * - Automatic full edge-ownership yield when overheat border or Boss warning perimeter is active
 */

import { lerpHexRgbMonotonic } from './bossPresentation';
import {
  clamp,
  clamp01,
  resolveSafeIntensity01,
  sanitizeVisualTimeSec,
  type AccessibilitySettings,
} from './config';
import type { BattlePhase } from './contracts';

/** Defense-line HP ratio activation ceiling (<= 35% HP while alive in combat). */
export const LOW_HP_WARNING_THRESHOLD = 0.35;

/**
 * Corner alert oscillation rate in Hz.
 * Strictly below 2.0 Hz to comply with WCAG 2.1 SC 2.3.1 saturated-red flash thresholds.
 */
export const LOW_HP_WARNING_PULSE_HZ = 1.45;

/** Steady brick-red foreground bracket color (RGB 224, 102, 92). */
export const LOW_HP_BRACKET_STEADY_COLOR = 0xe0665c;

/** Flash-ON bright-red foreground bracket color (RGB 248, 113, 113; dR=+24, dG=+11, dB=+21). */
export const LOW_HP_BRACKET_FLASH_COLOR = 0xf87171;

/** Pass-1 high-contrast dark backing color behind the four L-brackets. */
export const LOW_HP_BACKING_COLOR = 0x0d1015;

/** Pass-1 dark backing alpha guaranteeing >= 3.05:1 WCAG contrast across all dark HUD & road surfaces. */
export const LOW_HP_BACKING_ALPHA = 0.86;

/**
 * Restrained deep crimson inner corner vignette color (RGB 196, 62, 64).
 * Every RGB channel exceeds #2f343e (47, 52, 62) so 0%..100% alpha blending stays 100% monotonic
 * in both float and 8-bit luminance across #0d1015/#181c23/#25282f/#2f343e.
 */
export const LOW_HP_VIGNETTE_COLOR = 0xc43e40;

/** Steady foreground bracket alpha baseline at threshold entry (severity = 0). */
export const LOW_HP_BRACKET_STEADY_BASE_ALPHA = 0.68;

/** Additional steady foreground bracket alpha gained from 35% HP down toward 0% HP. */
export const LOW_HP_BRACKET_STEADY_SEVERITY_SPAN = 0.14;

/** Base Flash-ON alpha lift scaled smoothly by effective flash intensity. */
export const LOW_HP_BRACKET_FLASH_BOOST_ALPHA = 0.04;

/** Non-negative Flash-ON pulse alpha swing scaled by effective flash intensity. */
export const LOW_HP_BRACKET_PULSE_SWING_ALPHA = 0.08;

/** Hard ceiling for foreground bracket alpha (0.68 + 0.14 + 0.04 + 0.08 = 0.94). */
export const LOW_HP_BRACKET_MAX_ALPHA = 0.94;

/** Foreground bracket stroke thickness bounds in pixels (smooth severity + flash ramp). */
export const LOW_HP_BRACKET_MIN_THICKNESS_PX = 2.5;
export const LOW_HP_BRACKET_MAX_THICKNESS_PX = 3.5;

/** Foreground bracket L-arm length bounds in pixels (smooth severity growth). */
export const LOW_HP_BRACKET_MIN_ARM_LEN_PX = 18;
export const LOW_HP_BRACKET_MAX_ARM_LEN_PX = 26;

/** Restrained soft corner vignette alpha coefficients (Flash-ON only, hard-capped at 0.18). */
export const LOW_HP_VIGNETTE_BASE_ALPHA = 0.08;
export const LOW_HP_VIGNETTE_SEVERITY_SPAN = 0.1;
export const LOW_HP_VIGNETTE_MAX_ALPHA = 0.18;

/** Corner frame margin inside viewport/safe-zone bounds and dark backing overhang in pixels. */
export const LOW_HP_CORNER_INSET_PX = 6;
export const LOW_HP_BACKING_PAD_PX = 1.5;

/** Default safe-zone insets matching top HUD bar (y=70) and bottom HUD/a11y bar (960-906=54). */
export const DEFAULT_LOW_HP_SAFE_TOP_PX = 70;
export const DEFAULT_LOW_HP_SAFE_BOTTOM_PX = 54;

const TWO_PI = Math.PI * 2;
const BRACKET_THICKNESS_SEVERITY_SPAN_PX = 0.65;
const BRACKET_THICKNESS_FLASH_SPAN_PX = 0.15;
const BRACKET_THICKNESS_PULSE_SPAN_PX = 0.2;
const VIGNETTE_PULSE_FLOOR = 0.65;
const VIGNETTE_PULSE_SWING = 0.35;
/** Upper bound for viewport & inset coordinates preventing WebGL Float32 overflow and ULP collapse. */
const MAX_SAFE_LOW_HP_COORD_PX = 1e6;

export type LowHpWarningPhase = BattlePhase | 'menu' | 'intermission';

export type LowHpWarningYieldReason =
  | 'none'
  | 'overheat_border'
  | 'boss_warning_perimeter'
  | 'both';

export type LowHpWarningAccessibility = Pick<
  AccessibilitySettings,
  'flashEnabled' | 'flashIntensity'
> & {
  readonly reducedMotion?: boolean | undefined;
};

export interface LowHpWarningInput {
  readonly hp: number;
  readonly maxHp: number;
  readonly phase: LowHpWarningPhase | string;
  readonly visualTimeMs: number;
  readonly overheatBorderActive?: boolean | undefined;
  readonly bossWarningPerimeterActive?: boolean | undefined;
}

export interface LowHpWarningState {
  readonly active: boolean;
  readonly yieldedToHigherPriority: boolean;
  readonly yieldReason: LowHpWarningYieldReason;
  readonly hpRatio: number;
  readonly severity: number;
  readonly pulse01: number;
  readonly bracketColor: number;
  readonly bracketAlpha: number;
  readonly bracketThicknessPx: number;
  readonly bracketArmLenPx: number;
  readonly backingColor: number;
  readonly backingAlpha: number;
  readonly vignetteColor: number;
  readonly cornerVignetteAlpha: number;
}

export interface MutableLowHpWarningState {
  active: boolean;
  yieldedToHigherPriority: boolean;
  yieldReason: LowHpWarningYieldReason;
  hpRatio: number;
  severity: number;
  pulse01: number;
  bracketColor: number;
  bracketAlpha: number;
  bracketThicknessPx: number;
  bracketArmLenPx: number;
  backingColor: number;
  backingAlpha: number;
  vignetteColor: number;
  cornerVignetteAlpha: number;
}

/** Minimal duck-typed Phaser Graphics subset enforcing zero strokePath / zero earcut calls. */
export interface LowHpWarningGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
}

const DEFAULT_LOW_HP_WARNING_ACCESSIBILITY: LowHpWarningAccessibility = Object.freeze({
  flashEnabled: true,
  flashIntensity: 1,
  reducedMotion: false,
});

function writeInactiveState(
  state: MutableLowHpWarningState,
  hpRatio: number,
  yieldedToHigherPriority: boolean,
  yieldReason: LowHpWarningYieldReason,
): LowHpWarningState {
  state.active = false;
  state.yieldedToHigherPriority = yieldedToHigherPriority;
  state.yieldReason = yieldReason;
  state.hpRatio = hpRatio;
  state.severity = 0;
  state.pulse01 = 0;
  state.bracketColor = LOW_HP_BRACKET_STEADY_COLOR;
  state.bracketAlpha = 0;
  state.bracketThicknessPx = 0;
  state.bracketArmLenPx = 0;
  state.backingColor = LOW_HP_BACKING_COLOR;
  state.backingAlpha = 0;
  state.vignetteColor = LOW_HP_VIGNETTE_COLOR;
  state.cornerVignetteAlpha = 0;
  return state;
}

/** Allocate a reusable mutable state scratch object once outside the 60Hz loop. */
export function createLowHpWarningScratch(): MutableLowHpWarningState {
  return {
    active: false,
    yieldedToHigherPriority: false,
    yieldReason: 'none',
    hpRatio: 0,
    severity: 0,
    pulse01: 0,
    bracketColor: LOW_HP_BRACKET_STEADY_COLOR,
    bracketAlpha: 0,
    bracketThicknessPx: 0,
    bracketArmLenPx: 0,
    backingColor: LOW_HP_BACKING_COLOR,
    backingAlpha: 0,
    vignetteColor: LOW_HP_VIGNETTE_COLOR,
    cornerVignetteAlpha: 0,
  };
}

/**
 * Resolve defense-line low-HP corner alert state in-place (zero heap allocation when `out` is provided).
 * Fails closed on non-finite inputs, invalid HP bounds, non-combat phases, and higher-priority edge owners.
 */
export function resolveLowHpWarningState(
  input: LowHpWarningInput,
  a11y: LowHpWarningAccessibility = DEFAULT_LOW_HP_WARNING_ACCESSIBILITY,
  out?: MutableLowHpWarningState,
): LowHpWarningState {
  const state =
    out != null && typeof out === 'object' && !Array.isArray(out)
      ? out
      : createLowHpWarningScratch();

  if (
    input == null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    !Number.isFinite(input.hp) ||
    !Number.isFinite(input.maxHp) ||
    !Number.isFinite(input.visualTimeMs) ||
    input.maxHp <= 0 ||
    input.hp <= 0
  ) {
    return writeInactiveState(state, 0, false, 'none');
  }

  const rawRatio = input.hp / input.maxHp;
  if (!Number.isFinite(rawRatio) || rawRatio <= 0) {
    return writeInactiveState(state, 0, false, 'none');
  }

  const hpRatio = clamp01(rawRatio);
  if (input.phase !== 'combat' || rawRatio > LOW_HP_WARNING_THRESHOLD) {
    return writeInactiveState(state, hpRatio, false, 'none');
  }

  // Edge ownership priority: completely yield to overheat 4-side border or Boss warning perimeter
  const overheatActive = input.overheatBorderActive === true;
  const bossPerimeterActive = input.bossWarningPerimeterActive === true;
  if (overheatActive || bossPerimeterActive) {
    const yieldReason: LowHpWarningYieldReason =
      overheatActive && bossPerimeterActive
        ? 'both'
        : bossPerimeterActive
          ? 'boss_warning_perimeter'
          : 'overheat_border';
    return writeInactiveState(state, hpRatio, true, yieldReason);
  }

  const severity = clamp01((LOW_HP_WARNING_THRESHOLD - hpRatio) / LOW_HP_WARNING_THRESHOLD);

  const hasA11y = a11y != null && typeof a11y === 'object' && !Array.isArray(a11y);
  const reducedMotion = hasA11y && a11y.reducedMotion === true;
  const flashIntensity = hasA11y
    ? resolveSafeIntensity01(a11y.flashEnabled === true, a11y.flashIntensity)
    : 0;
  const flashVisible = !reducedMotion && flashIntensity > 0;
  const effFlash = flashVisible ? flashIntensity : 0;

  const timeSec = sanitizeVisualTimeSec(input.visualTimeMs);
  const pulse01 = flashVisible
    ? clamp01(0.5 + 0.5 * Math.sin(timeSec * TWO_PI * LOW_HP_WARNING_PULSE_HZ))
    : 0;

  const bracketColor = lerpHexRgbMonotonic(
    LOW_HP_BRACKET_STEADY_COLOR,
    LOW_HP_BRACKET_FLASH_COLOR,
    effFlash,
  );

  const steadyBracketAlpha =
    LOW_HP_BRACKET_STEADY_BASE_ALPHA + LOW_HP_BRACKET_STEADY_SEVERITY_SPAN * severity;
  const bracketAlpha = clamp(
    steadyBracketAlpha +
      (LOW_HP_BRACKET_FLASH_BOOST_ALPHA + LOW_HP_BRACKET_PULSE_SWING_ALPHA * pulse01) * effFlash,
    0,
    LOW_HP_BRACKET_MAX_ALPHA,
  );

  const bracketThicknessPx = clamp(
    LOW_HP_BRACKET_MIN_THICKNESS_PX +
      BRACKET_THICKNESS_SEVERITY_SPAN_PX * severity +
      (BRACKET_THICKNESS_FLASH_SPAN_PX + BRACKET_THICKNESS_PULSE_SPAN_PX * pulse01) * effFlash,
    LOW_HP_BRACKET_MIN_THICKNESS_PX,
    LOW_HP_BRACKET_MAX_THICKNESS_PX,
  );

  const bracketArmLenPx =
    LOW_HP_BRACKET_MIN_ARM_LEN_PX +
    (LOW_HP_BRACKET_MAX_ARM_LEN_PX - LOW_HP_BRACKET_MIN_ARM_LEN_PX) * severity;

  const cornerVignetteAlpha =
    effFlash > 0
      ? clamp(
          (LOW_HP_VIGNETTE_BASE_ALPHA +
            LOW_HP_VIGNETTE_SEVERITY_SPAN *
              severity *
              (VIGNETTE_PULSE_FLOOR + VIGNETTE_PULSE_SWING * pulse01)) *
            effFlash,
          0,
          LOW_HP_VIGNETTE_MAX_ALPHA,
        )
      : 0;

  state.active = true;
  state.yieldedToHigherPriority = false;
  state.yieldReason = 'none';
  state.hpRatio = hpRatio;
  state.severity = severity;
  state.pulse01 = pulse01;
  state.bracketColor = bracketColor;
  state.bracketAlpha = bracketAlpha;
  state.bracketThicknessPx = bracketThicknessPx;
  state.bracketArmLenPx = bracketArmLenPx;
  state.backingColor = LOW_HP_BACKING_COLOR;
  state.backingAlpha = LOW_HP_BACKING_ALPHA;
  state.vignetteColor = LOW_HP_VIGNETTE_COLOR;
  state.cornerVignetteAlpha = cornerVignetteAlpha;
  return state;
}

/**
 * Draw four-corner industrial alert brackets using strict 2-Pass fillRect geometry (zero strokePath, zero GC).
 * Pass-1 renders 0x0d1015@0.86 dark backing L-brackets across all 4 corners first;
 * Pass-2 renders optional subtle inner corner vignette (Flash-ON only, non-overlapping with backing)
 * followed by bright foreground L-brackets strictly inside [0, width] x [safeTopPx, height - safeBottomPx].
 */
export function drawLowHpCornerBrackets(
  g: LowHpWarningGraphicsLike,
  width: number,
  height: number,
  state: LowHpWarningState,
  safeTopPx: number = DEFAULT_LOW_HP_SAFE_TOP_PX,
  safeBottomPx: number = DEFAULT_LOW_HP_SAFE_BOTTOM_PX,
  sideInsetPx: number = LOW_HP_CORNER_INSET_PX,
): boolean {
  if (
    g == null ||
    typeof g !== 'object' ||
    Array.isArray(g) ||
    typeof g.fillStyle !== 'function' ||
    typeof g.fillRect !== 'function' ||
    state == null ||
    typeof state !== 'object' ||
    Array.isArray(state) ||
    state.active !== true
  ) {
    return false;
  }
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_SAFE_LOW_HP_COORD_PX ||
    height > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(safeTopPx) ||
    Math.abs(safeTopPx) > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(safeBottomPx) ||
    Math.abs(safeBottomPx) > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(sideInsetPx) ||
    Math.abs(sideInsetPx) > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(state.bracketAlpha) ||
    state.bracketAlpha <= 0 ||
    !Number.isFinite(state.bracketThicknessPx) ||
    state.bracketThicknessPx <= 0 ||
    state.bracketThicknessPx > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(state.bracketArmLenPx) ||
    state.bracketArmLenPx <= 0 ||
    state.bracketArmLenPx > MAX_SAFE_LOW_HP_COORD_PX ||
    !Number.isFinite(state.bracketColor) ||
    !Number.isFinite(state.backingColor)
  ) {
    return false;
  }

  const safeTop = safeTopPx > 0 ? safeTopPx : 0;
  const safeBottom = safeBottomPx > 0 ? safeBottomPx : 0;
  const safeBottomY = height - safeBottom;
  const availH = safeBottomY - safeTop;
  if (availH <= 4 || width <= 4) {
    return false;
  }

  const vertInset = Math.min(LOW_HP_CORNER_INSET_PX, availH * 0.1);
  const requestedSideInset = Math.max(LOW_HP_CORNER_INSET_PX, sideInsetPx);
  const horizInset = Math.min(requestedSideInset, width * 0.1);
  const outerLeft = horizInset;
  const outerRight = width - horizInset;
  const outerTop = safeTop + vertInset;
  const outerBottom = safeBottomY - vertInset;
  const outerW = outerRight - outerLeft;
  const outerH = outerBottom - outerTop;
  if (outerW <= 4 || outerH <= 4) {
    return false;
  }

  const pad = Math.min(LOW_HP_BACKING_PAD_PX, outerW * 0.08, outerH * 0.08);
  const maxBackArm = Math.min(outerW * 0.45, outerH * 0.45);
  const maxFgArm = maxBackArm - pad * 2;
  if (maxFgArm <= 1) {
    return false;
  }

  const armLen = Math.min(state.bracketArmLenPx, maxFgArm);
  const thick = Math.min(state.bracketThicknessPx, armLen * 0.5);
  const fgVertLen = armLen - thick;
  if (armLen <= 0 || thick <= 0 || fgVertLen <= 0) {
    return false;
  }

  const fgLeft = outerLeft + pad;
  const fgRight = outerRight - pad;
  const fgTop = outerTop + pad;
  const fgBottom = outerBottom - pad;

  const backArm = armLen + pad * 2;
  const backThick = thick + pad * 2;
  const backVertLen = backArm - backThick;

  const backingAlpha = resolveSafeIntensity01(true, state.backingAlpha);
  const bracketAlpha = resolveSafeIntensity01(true, state.bracketAlpha);
  if (bracketAlpha <= 0) {
    return false;
  }
  const rawVignetteAlpha = resolveSafeIntensity01(true, state.cornerVignetteAlpha);
  const vignetteAlpha =
    rawVignetteAlpha > LOW_HP_VIGNETTE_MAX_ALPHA ? LOW_HP_VIGNETTE_MAX_ALPHA : rawVignetteAlpha;

  // Pass-1: Dark backing L-brackets across all 4 corners (non-overlapping horizontal + vertical arms)
  if (backingAlpha > 0) {
    g.fillStyle(state.backingColor >>> 0, backingAlpha);
    // Top-Left
    g.fillRect(outerLeft, outerTop, backArm, backThick);
    g.fillRect(outerLeft, outerTop + backThick, backThick, backVertLen);
    // Top-Right
    g.fillRect(outerRight - backArm, outerTop, backArm, backThick);
    g.fillRect(outerRight - backThick, outerTop + backThick, backThick, backVertLen);
    // Bottom-Left
    g.fillRect(outerLeft, outerBottom - backThick, backArm, backThick);
    g.fillRect(outerLeft, outerBottom - backArm, backThick, backVertLen);
    // Bottom-Right
    g.fillRect(outerRight - backArm, outerBottom - backThick, backArm, backThick);
    g.fillRect(outerRight - backThick, outerBottom - backArm, backThick, backVertLen);
  }

  // Pass-2a: Optional restrained inner corner vignette (Flash-ON only, strictly clear of dark backing)
  if (vignetteAlpha > 0 && Number.isFinite(state.vignetteColor)) {
    const innerLeft = outerLeft + backThick;
    const innerRight = outerRight - backThick;
    const innerTop = outerTop + backThick;
    const innerBottom = outerBottom - backThick;
    const innerW = innerRight - innerLeft;
    const innerH = innerBottom - innerTop;
    const vigSpan = Math.min(armLen * 1.15, innerW * 0.42, innerH * 0.42);
    const vigThick = Math.min(Math.max(4, thick * 1.8), vigSpan * 0.45);
    const vigVertLen = vigSpan - vigThick;

    if (vigSpan > 1 && vigThick > 0.5 && vigVertLen > 0) {
      g.fillStyle(state.vignetteColor >>> 0, vignetteAlpha);
      // Top-Left inner pocket
      g.fillRect(innerLeft, innerTop, vigSpan, vigThick);
      g.fillRect(innerLeft, innerTop + vigThick, vigThick, vigVertLen);
      // Top-Right inner pocket
      g.fillRect(innerRight - vigSpan, innerTop, vigSpan, vigThick);
      g.fillRect(innerRight - vigThick, innerTop + vigThick, vigThick, vigVertLen);
      // Bottom-Left inner pocket
      g.fillRect(innerLeft, innerBottom - vigThick, vigSpan, vigThick);
      g.fillRect(innerLeft, innerBottom - vigSpan, vigThick, vigVertLen);
      // Bottom-Right inner pocket
      g.fillRect(innerRight - vigSpan, innerBottom - vigThick, vigSpan, vigThick);
      g.fillRect(innerRight - vigThick, innerBottom - vigSpan, vigThick, vigVertLen);
    }
  }

  // Pass-2b: Bright foreground L-brackets strictly on top of Pass-1 backing
  g.fillStyle(state.bracketColor >>> 0, bracketAlpha);
  // Top-Left
  g.fillRect(fgLeft, fgTop, armLen, thick);
  g.fillRect(fgLeft, fgTop + thick, thick, fgVertLen);
  // Top-Right
  g.fillRect(fgRight - armLen, fgTop, armLen, thick);
  g.fillRect(fgRight - thick, fgTop + thick, thick, fgVertLen);
  // Bottom-Left
  g.fillRect(fgLeft, fgBottom - thick, armLen, thick);
  g.fillRect(fgLeft, fgBottom - armLen, thick, fgVertLen);
  // Bottom-Right
  g.fillRect(fgRight - armLen, fgBottom - thick, armLen, thick);
  g.fillRect(fgRight - thick, fgBottom - armLen, thick, fgVertLen);

  return true;
}
