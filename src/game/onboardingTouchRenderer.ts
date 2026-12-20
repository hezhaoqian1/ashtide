import { resolveSafeIntensity01 } from '../render/config.ts';
import { tryFillQuadFastBatch } from '../render/fastGraphicsBatch.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../render/turretVisuals.ts';
import { REDLINE_MIN_RATIO, TURRET_X, WORLD_HEIGHT, WORLD_WIDTH } from '../sim/constants.ts';
import type { OnboardingViewState } from './onboardingFlow.ts';
import { TOUCH_COOL_PAD_RECT, type TouchAimFingerSnapshot, type TouchRect } from './touchControls.ts';

export interface OnboardingCueRenderInput {
  readonly view: OnboardingViewState;
  readonly bossBarActive: boolean;
  readonly bossLawBadgeActive?: boolean;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly throttleHighlightRect?: TouchRect;
  readonly upgradeHighlightRect?: TouchRect;
  readonly deferBanner?: boolean;
  readonly showRoadHint?: boolean;
}

export interface TouchCoolPadRenderInput {
  readonly active: boolean;
  readonly overheated: boolean;
  readonly heatRatio: number;
  readonly flashEnabled: boolean;
  readonly flashIntensity: number;
  readonly inRedlineZone?: boolean;
  readonly cryoInversion?: boolean;
}

/** Top onboarding banner clearing HUD (0..66), upgradeHeader (131..165), and Boss warning (166+). */
export const ONBOARDING_BANNER_RECT: TouchRect = Object.freeze({ x: 86, y: 74, w: 368, h: 30 });
/** Lowered Y coordinate when the Boss HP bar (y=66..112) owns the upper band. */
export const ONBOARDING_BANNER_BOSS_Y = 118;
/** Lowered Y coordinate clearing Ashencrown's Live Law Badge (y=109..129) and Boss warning (216+). */
export const ONBOARDING_BANNER_LAW_BADGE_Y = 136;
const ONBOARDING_BANNER_BOSS_RECT: TouchRect = Object.freeze({ x: ONBOARDING_BANNER_RECT.x, y: ONBOARDING_BANNER_BOSS_Y, w: ONBOARDING_BANNER_RECT.w, h: ONBOARDING_BANNER_RECT.h });
const ONBOARDING_BANNER_LAW_BADGE_RECT: TouchRect = Object.freeze({ x: ONBOARDING_BANNER_RECT.x, y: ONBOARDING_BANNER_LAW_BADGE_Y, w: ONBOARDING_BANNER_RECT.w, h: ONBOARDING_BANNER_RECT.h });
export const ONBOARDING_STEP_BADGE_WIDTH = 34;
export const ONBOARDING_STEP_BADGE_HEIGHT = 20;
const ONBOARDING_STEP_BADGE_RECT: TouchRect = Object.freeze({ x: ONBOARDING_BANNER_RECT.x + 6, y: ONBOARDING_BANNER_RECT.y + 5, w: ONBOARDING_STEP_BADGE_WIDTH, h: ONBOARDING_STEP_BADGE_HEIGHT });
const ONBOARDING_STEP_BADGE_BOSS_RECT: TouchRect = Object.freeze({ x: ONBOARDING_BANNER_BOSS_RECT.x + 6, y: ONBOARDING_BANNER_BOSS_RECT.y + 5, w: ONBOARDING_STEP_BADGE_WIDTH, h: ONBOARDING_STEP_BADGE_HEIGHT });
const ONBOARDING_STEP_BADGE_LAW_BADGE_RECT: TouchRect = Object.freeze({ x: ONBOARDING_BANNER_LAW_BADGE_RECT.x + 6, y: ONBOARDING_BANNER_LAW_BADGE_RECT.y + 5, w: ONBOARDING_STEP_BADGE_WIDTH, h: ONBOARDING_STEP_BADGE_HEIGHT });
/** Mid-highway Y for Step 1 horizontal aim-sweep chevrons (clears TOP_ENGAGE_Y=74 & DEFENSE_LINE_Y=820). */
export const ONBOARDING_ROAD_GUIDE_Y = 470;
/** Deferred Step 1 cold-boot road hint pill centered at x=270 in pure-asphalt gap (498..522, clear of 464..496 & 528..560 dashes). */
export const ONBOARDING_ROAD_HINT_RECT: TouchRect = Object.freeze({ x: 185, y: 498, w: 170, h: 24 });
/** Default throttle highlight bracket framing [-], tier badge, and [+] while clearing [M] at x=390. */
export const DEFAULT_THROTTLE_HIGHLIGHT_RECT: TouchRect = Object.freeze({ x: 244, y: 912, w: 134, h: 42 });
/** Expanded throttle highlight bracket clearing #21 Gearshift Surge cap (y=911.5..914.5), side bar (x=374.5..379.5), and [M] (x=390, touch left 388). */
export const GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT: TouchRect = Object.freeze({ x: 244, y: 909, w: 137.75, h: 45 });
/** Contact diamond half-extent for the active touch-aim offset tether. */
export const TOUCH_TETHER_DIAMOND_RADIUS = 5;
/** Combat a11y toast Y clearing defense hazard stripe bottom (826) and TOUCH_COOL_PAD_RECT.y (854) / hit top (851). */
export const COMBAT_A11Y_TOAST_Y = 836;

const ROAD_GUIDE_TRACK_HALF_W = 80;
const ROAD_GUIDE_MAX_OFFSET_PX = 120;
const ROAD_GUIDE_BACKING_ALPHA = 0.84;
const TETHER_MIN_TICK_DIST_PX = 8;
const TETHER_BACKING_PAD_PX = 1.8;
const TETHER_BACKING_ALPHA = 0.88;

/** WCAG 1.4.11 (>= 3.0:1 UI) and 1.4.3 (>= 4.5:1 text) verified color tokens. */
export const ONBOARDING_TOUCH_COLORS = Object.freeze({
  asphalt: TURRET_VISUALS_ASPHALT_HEX,
  bannerFill: 0x11151d, bannerText: 0xf8fafc, confirmText: 0x86efac,
  bannerBorderAmberSteady: 0xf59e0b, bannerBorderAmberFlash: 0xfde047, bannerBorderConfirm: 0x4ade80,
  stepBadgeFill: 0xf59e0b, stepBadgeText: 0x0b0e14,
  confirmBadgeFill: 0x4ade80, confirmBadgeText: 0x0b0e14,
  aimChevronSteady: 0xf59e0b, aimChevronFlash: 0xfde047, aimTrack: 0xcbd5e1,
  throttleBracketSteady: 0xf59e0b, throttleBracketFlash: 0xfde047,
  upgradeRimSteady: 0xf59e0b, upgradeRimFlash: 0xfde047,
  coolPadIdleFill: 0x161c26, coolPadIdleBorder: 0x7cc7e8, coolPadIdleText: 0xe2e8f0,
  coolPadActiveFill: 0x17314a, coolPadActiveBorderSteady: 0x7dd3fc, coolPadActiveBorderFlash: 0xbae6fd, coolPadActiveText: 0xf0f9ff,
  coolPadOverheatFill: 0x2a1619, coolPadOverheatBorderSteady: 0xfca5a5, coolPadOverheatBorderFlash: 0xfee2e2, coolPadOverheatText: 0xfee2e2,
  coolPadHeatTrough: 0x0e1218, coolPadHeatNormal: 0x38bdf8, coolPadHeatCryo: 0x38bdf8, coolPadHeatRedline: 0xf59e0b, coolPadHeatOverheat: 0xf87171,
  touchTetherBacking: 0x0d1015, touchTetherSteady: 0x7cc7e8, touchTetherFlash: 0xbae6fd,
});

const finiteOr = (v: number, fb: number): number => (Number.isFinite(v) ? (v === 0 ? 0 : v) : fb);
const clamp = (v: number, min: number, max: number): number => {
  const r = !Number.isFinite(v) ? min : v < min ? min : v > max ? max : v;
  return r === 0 ? 0 : r;
};
const clamp01 = (v: number): number => clamp(v, 0, 1);
const quantizeStep = (k: number, steps: number): number =>
  k <= 0 ? 0 : k >= 1 ? 1 : Math.round(k * steps) / steps;
const effectiveFlash = (flashEnabled: boolean, flashIntensity: number): number =>
  resolveSafeIntensity01(flashEnabled === true, flashIntensity);
const isValidRect = (r: TouchRect): boolean =>
  Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) &&
  Number.isFinite(r.x + r.w) && Number.isFinite(r.y + r.h) && r.w > 0 && r.h > 0;

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
  const g = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
  const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function drawRectBorder(
  g: GraphicsLike, x: number, y: number, w: number, h: number, thickness: number, color: number, alpha: number,
): void {
  if (
    !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) ||
    !Number.isFinite(x + w) || !Number.isFinite(y + h) ||
    !Number.isFinite(thickness) || !Number.isFinite(color) || !Number.isFinite(alpha) ||
    !(w > 0) || !(h > 0) || !(thickness > 0) || !(alpha > 0) || color < 0 || color > 0xffffff
  ) return;
  const rx = x === 0 ? 0 : x;
  const ry = y === 0 ? 0 : y;
  const t = Math.min(thickness, w * 0.5, h * 0.5);
  if (!(t > 0)) return;
  g.fillStyle(Math.trunc(color) >>> 0, clamp01(alpha));
  g.fillRect(rx, ry, w, t);
  g.fillRect(rx, ry + h - t, w, t);
  const innerH = h - t * 2;
  if (innerH > 0) {
    g.fillRect(rx, ry + t, t, innerH);
    g.fillRect(rx + w - t, ry + t, t, innerH);
  }
}

/** Returns precomputed frozen banner coordinates for normal, Boss-bar, or Boss+Law-badge layouts (zero allocation). */
export function getOnboardingBannerRect(bossBarActive: boolean, bossLawBadgeActive = false): TouchRect {
  return !bossBarActive ? ONBOARDING_BANNER_RECT : bossLawBadgeActive ? ONBOARDING_BANNER_LAW_BADGE_RECT : ONBOARDING_BANNER_BOSS_RECT;
}

/** Returns precomputed frozen left step-tag pill coordinates aligned inside the onboarding banner. */
export function getOnboardingStepBadgeRect(bossBarActive: boolean, bossLawBadgeActive = false): TouchRect {
  return !bossBarActive ? ONBOARDING_STEP_BADGE_RECT : bossLawBadgeActive ? ONBOARDING_STEP_BADGE_LAW_BADGE_RECT : ONBOARDING_STEP_BADGE_BOSS_RECT;
}

/** Defers the onboarding banner while AshtideScene's tide/boss banner plate owns the upper band. */
export function shouldDeferOnboardingBanner(tideBannerRemainingMs: number): boolean {
  return Number.isFinite(tideBannerRemainingMs) && tideBannerRemainingMs > 0;
}

/** Renders top onboarding banner and contextual road/throttle/upgrade cues (fillRect + optional fillTriangle, 0 alloc). */
export function drawOnboardingCue(g: GraphicsLike, input: OnboardingCueRenderInput): void {
  const { view } = input;
  const confirmAlpha = clamp01(finiteOr(view.confirmAlpha, 0));
  const showingConfirm = confirmAlpha > 0.01;
  if (!view.active && !showingConfirm) return;

  const hasTri = typeof g.fillTriangle === 'function';
  const c = ONBOARDING_TOUCH_COLORS;
  const effFlash = effectiveFlash(input.flashEnabled, input.flashIntensity);
  const pulse = clamp01(finiteOr(view.pulseAlpha, 0));
  const accentMix = clamp01(quantizeStep(effFlash, 12) * (0.35 + 0.65 * pulse));

  // 1. Top onboarding banner / confirmation toast plate
  if (input.deferBanner !== true && (view.bannerVisible || showingConfirm)) {
    const lawActive = input.bossLawBadgeActive === true;
    const banner = getOnboardingBannerRect(input.bossBarActive, lawActive);
    const badge = getOnboardingStepBadgeRect(input.bossBarActive, lawActive);
    const bannerOpacity = view.bannerVisible ? 1 : confirmAlpha;

    g.fillStyle(c.bannerFill, clamp01(0.95 * bannerOpacity));
    g.fillRect(banner.x, banner.y, banner.w, banner.h);

    const borderColor = showingConfirm ? c.bannerBorderConfirm : lerpColorHex(c.bannerBorderAmberSteady, c.bannerBorderAmberFlash, accentMix);
    const borderAlpha = showingConfirm ? clamp01(bannerOpacity) : clamp01((0.88 + 0.12 * accentMix) * bannerOpacity);
    drawRectBorder(g, banner.x, banner.y, banner.w, banner.h, 1.5, borderColor, borderAlpha);

    // Left step-tag / confirmation badge pill inside banner left edge (34x20)
    const badgeOpacity = clamp(Math.sqrt(bannerOpacity) * 1.12, bannerOpacity, 1);
    g.fillStyle(showingConfirm ? c.confirmBadgeFill : c.stepBadgeFill, clamp01(0.96 * badgeOpacity));
    g.fillRect(badge.x, badge.y, badge.w, badge.h);
  }

  if (!view.active) return;

  // 2. Step 1: Mid-highway horizontal aim-sweep chevron cue
  if (view.cueTarget === 'road_aim') {
    const offset = clamp(finiteOr(view.aimGuideOffset, 0), -ROAD_GUIDE_MAX_OFFSET_PX, ROAD_GUIDE_MAX_OFFSET_PX);
    const cx = TURRET_X + offset;
    const cy = ONBOARDING_ROAD_GUIDE_Y;
    const trackLeft = TURRET_X - ROAD_GUIDE_TRACK_HALF_W;
    const trackW = ROAD_GUIDE_TRACK_HALF_W * 2;

    g.fillStyle(c.touchTetherBacking, ROAD_GUIDE_BACKING_ALPHA);
    g.fillRect(trackLeft - 1, cy - 2, trackW + 2, 4);
    g.fillRect(trackLeft - 1, cy - 5, 4, 10);
    g.fillRect(trackLeft + trackW - 3, cy - 5, 4, 10);
    g.fillRect(cx - 4, cy - 7, 8, 14);
    if (hasTri) {
      g.fillTriangle(cx - 27.5, cy, cx - 10.2, cy - 11.5, cx - 10.2, cy + 11.5);
      g.fillTriangle(cx + 27.5, cy, cx + 10.2, cy - 11.5, cx + 10.2, cy + 11.5);
    } else {
      g.fillRect(cx - 26, cy - 5, 16, 10);
      g.fillRect(cx + 10, cy - 5, 16, 10);
    }

    g.fillStyle(c.aimTrack, clamp(0.55 + 0.25 * accentMix, 0.55, 0.85));
    g.fillRect(trackLeft, cy - 1, trackW, 2);
    g.fillRect(trackLeft, cy - 4, 2, 8);
    g.fillRect(trackLeft + trackW - 2, cy - 4, 2, 8);

    const chevronColor = lerpColorHex(c.aimChevronSteady, c.aimChevronFlash, accentMix);
    g.fillStyle(chevronColor, clamp(0.84 + 0.16 * accentMix, 0.84, 1));
    if (hasTri) {
      g.fillTriangle(cx - 24, cy, cx - 12, cy - 8, cx - 12, cy + 8);
      g.fillTriangle(cx + 24, cy, cx + 12, cy - 8, cx + 12, cy + 8);
    } else {
      g.fillRect(cx - 24, cy - 3, 12, 6);
      g.fillRect(cx + 12, cy - 3, 12, 6);
    }
    g.fillRect(cx - 2, cy - 5, 4, 10);
    if (input.deferBanner === true && input.showRoadHint !== false) {
      const r = ONBOARDING_ROAD_HINT_RECT;
      g.fillStyle(c.bannerFill, 0.92);
      g.fillRect(r.x, r.y, r.w, r.h);
      drawRectBorder(g, r.x, r.y, r.w, r.h, 1.5, chevronColor, clamp(0.95 + 0.05 * accentMix, 0.95, 1));
    }
    return;
  }

  // 3/4. Step 2 (throttle_bar) & Step 3 (upgrade_cards): viewport-clipped highlight rim (+ Step 2 arrow)
  if (view.cueTarget === 'throttle_bar' || view.cueTarget === 'upgrade_cards') {
    const isThrottle = view.cueTarget === 'throttle_bar';
    const rect = isThrottle ? (input.throttleHighlightRect ?? DEFAULT_THROTTLE_HIGHLIGHT_RECT) : input.upgradeHighlightRect;
    if (rect === undefined || !isValidRect(rect)) return;
    const cx = clamp(rect.x, 0, WORLD_WIDTH), cy = clamp(rect.y, 0, WORLD_HEIGHT);
    const cw = clamp(rect.x + rect.w, 0, WORLD_WIDTH) - cx, ch = clamp(rect.y + rect.h, 0, WORLD_HEIGHT) - cy;
    if (!(cw * 0.5 > 0) || !(ch * 0.5 > 0)) return;
    const col = lerpColorHex(isThrottle ? c.throttleBracketSteady : c.upgradeRimSteady, isThrottle ? c.throttleBracketFlash : c.upgradeRimFlash, accentMix);
    const alpha = clamp(0.88 + 0.12 * accentMix, 0.88, 1);
    drawRectBorder(g, cx, cy, cw, ch, 2, col, alpha);
    if (isThrottle && cy >= 12 && cy <= WORLD_HEIGHT) {
      const tipX = clamp(cx + cw * 0.5, 8, WORLD_WIDTH - 8);
      const tipY = cy - 2;
      g.fillStyle(col, alpha);
      if (hasTri) {
        g.fillTriangle(tipX, tipY, tipX - 7, tipY - 8, tipX + 7, tipY - 8);
      } else {
        g.fillRect(tipX - 5, tipY - 6, 10, 3);
        g.fillRect(tipX - 2, tipY - 3, 4, 3);
      }
    }
  }
}

/** Renders right-bunker hold-to-cool ("按住散热") pad strictly inside TOUCH_COOL_PAD_RECT (WCAG >= 3.0:1). */
export function drawTouchCoolPad(g: GraphicsLike, input: TouchCoolPadRenderInput): void {
  const c = ONBOARDING_TOUCH_COLORS;
  const { x, y, w, h } = TOUCH_COOL_PAD_RECT;
  const effFlash = effectiveFlash(input.flashEnabled, input.flashIntensity);
  const heat = input.heatRatio === Number.POSITIVE_INFINITY ? 1 : clamp01(finiteOr(input.heatRatio, 0));

  if (input.active) {
    const borderColor = lerpColorHex(c.coolPadActiveBorderSteady, c.coolPadActiveBorderFlash, effFlash);
    g.fillStyle(c.coolPadActiveFill, 0.96);
    g.fillRect(x, y, w, h);
    g.fillStyle(borderColor, clamp(0.76 + 0.2 * effFlash, 0.76, 0.96));
    g.fillRect(x + 6, y + 5, w - 12, 3);
    drawRectBorder(g, x, y, w, h, 2, borderColor, clamp(0.9 + 0.1 * effFlash, 0.9, 1));
  } else if (input.overheated) {
    const borderColor = lerpColorHex(c.coolPadOverheatBorderSteady, c.coolPadOverheatBorderFlash, effFlash);
    g.fillStyle(c.coolPadOverheatFill, 0.96);
    g.fillRect(x, y, w, h);
    g.fillStyle(borderColor, clamp(0.6 + 0.34 * effFlash, 0.6, 0.94));
    g.fillRect(x + 6, y + 5, w - 12, 2.5);
    drawRectBorder(g, x, y, w, h, 2, borderColor, clamp(0.88 + 0.12 * effFlash, 0.88, 1));
  } else {
    g.fillStyle(c.coolPadIdleFill, 0.95);
    g.fillRect(x, y, w, h);
    drawRectBorder(g, x, y, w, h, 1.5, c.coolPadIdleBorder, 0.94);
  }

  // Bottom heat gauge strip strictly inside TOUCH_COOL_PAD_RECT
  const stripX = x + 6;
  const stripY = y + h - 8;
  const stripW = w - 12;
  g.fillStyle(c.coolPadHeatTrough, 0.95);
  g.fillRect(stripX, stripY, stripW, 4);

  const fillW = stripW * heat;
  if (fillW > 0.5) {
    const heatColor = input.overheated ? c.coolPadHeatOverheat : input.cryoInversion === true ? (input.inRedlineZone === true ? c.coolPadHeatCryo : c.coolPadHeatNormal) : (input.inRedlineZone ?? heat >= REDLINE_MIN_RATIO) ? c.coolPadHeatRedline : c.coolPadHeatNormal;
    g.fillStyle(heatColor, 0.96);
    g.fillRect(stripX, stripY, fillW, 4);
  }
}

function fillTetherDiamond(g: GraphicsLike, cx: number, cy: number, r: number, hasTri: boolean): void {
  if (tryFillQuadFastBatch(g, cx + r, cy, cx, cy - r, cx - r, cy, cx, cy + r)) return;
  if (hasTri) {
    g.fillTriangle(cx + r, cy, cx, cy - r, cx - r, cy);
    g.fillTriangle(cx + r, cy, cx - r, cy, cx, cy + r);
  } else {
    g.fillRect(cx - r, cy - r * 0.45, r * 2, r * 0.9);
    g.fillRect(cx - r * 0.45, cy - r, r * 0.9, r * 2);
  }
}

/** Renders upward contact diamond + 3 vertical guide ticks from fingertip to offset aim reticle (clamped 540x960). */
export function drawTouchAimTether(g: GraphicsLike, finger: TouchAimFingerSnapshot | null, flashEnabled: boolean, flashIntensity: number): void {
  if (
    finger === null ||
    !Number.isFinite(finger.x) || !Number.isFinite(finger.y) ||
    !Number.isFinite(finger.aimX) || !Number.isFinite(finger.aimY)
  ) return;

  const hasTri = typeof g.fillTriangle === 'function';
  const c = ONBOARDING_TOUCH_COLORS;
  const effFlash = effectiveFlash(flashEnabled, flashIntensity);
  const r = TOUCH_TETHER_DIAMOND_RADIUS;
  const backR = r + TETHER_BACKING_PAD_PX;

  const fx = clamp(finger.x, backR, WORLD_WIDTH - backR);
  const fy = clamp(finger.y, backR, WORLD_HEIGHT - backR);
  const ax = clamp(finger.aimX, 2, WORLD_WIDTH - 2);
  const ay = clamp(finger.aimY, 3, WORLD_HEIGHT - 3);
  const hasTicks = Math.hypot(ax - fx, ay - fy) >= TETHER_MIN_TICK_DIST_PX;
  const tetherColor = lerpColorHex(c.touchTetherSteady, c.touchTetherFlash, effFlash);

  // Pass 1: crisp dark backing (0x0d1015 @ 0.88) behind contact diamond (r+1.8) & 4x6 guide ticks
  g.fillStyle(c.touchTetherBacking, TETHER_BACKING_ALPHA);
  fillTetherDiamond(g, fx, fy, backR, hasTri);
  if (hasTicks) {
    for (let i = 1; i <= 3; i += 1) {
      g.fillRect(fx + (ax - fx) * (i * 0.25) - 2, fy + (ay - fy) * (i * 0.25) - 3, 4, 6);
    }
  }

  // Pass 2: colored contact diamond (r=5) + 3 evenly spaced 2x4 guide ticks
  g.fillStyle(tetherColor, clamp(0.68 + 0.24 * effFlash, 0.68, 0.92));
  fillTetherDiamond(g, fx, fy, r, hasTri);
  if (hasTicks) {
    const flashScale = 0.8 + 0.2 * effFlash;
    for (let i = 1; i <= 3; i += 1) {
      g.fillStyle(tetherColor, clamp((0.6 + 0.1 * i) * flashScale, 0, 0.96));
      g.fillRect(fx + (ax - fx) * (i * 0.25) - 1, fy + (ay - fy) * (i * 0.25) - 2, 2, 4);
    }
  }
}
