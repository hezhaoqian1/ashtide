import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONBOARDING_PROGRESS,
  OnboardingFlowController,
  type OnboardingViewState,
} from '../src/game/onboardingFlow.ts';
import {
  COMBAT_A11Y_TOAST_Y,
  DEFAULT_THROTTLE_HIGHLIGHT_RECT,
  GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT,
  ONBOARDING_BANNER_BOSS_Y,
  ONBOARDING_BANNER_LAW_BADGE_Y,
  ONBOARDING_BANNER_RECT,
  ONBOARDING_ROAD_GUIDE_Y,
  ONBOARDING_STEP_BADGE_HEIGHT,
  ONBOARDING_STEP_BADGE_WIDTH,
  ONBOARDING_TOUCH_COLORS,
  TOUCH_TETHER_DIAMOND_RADIUS,
  drawOnboardingCue,
  drawTouchAimTether,
  drawTouchCoolPad,
  getOnboardingBannerRect,
  getOnboardingStepBadgeRect,
  shouldDeferOnboardingBanner,
} from '../src/game/onboardingTouchRenderer.ts';
import {
  TOUCH_AUDIO_PILL_LEFT_X,
  TOUCH_BOTTOM_BAR_TOP_Y,
  TOUCH_COOL_PAD_RECT,
  TOUCH_PILL_SLOP_X,
  TouchInputTracker,
  type TouchRect,
} from '../src/game/touchControls.ts';
import { DEFAULT_THROTTLE_CONTROLS_LAYOUT } from '../src/render/throttleRedline.ts';
import { TURRET_VISUALS_ASPHALT_HEX, type GraphicsLike } from '../src/render/turretVisuals.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../src/sim/constants.ts';

// ---------------------------------------------------------------------------
// WCAG 1.4.11 / 1.4.3 Relative Luminance & Contrast Helpers
// ---------------------------------------------------------------------------

function srgbToLinear(c8: number): number {
  const s = c8 / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: number): number {
  return (
    0.2126 * srgbToLinear((hex >>> 16) & 0xff) +
    0.7152 * srgbToLinear((hex >>> 8) & 0xff) +
    0.0722 * srgbToLinear(hex & 0xff)
  );
}

function blendOverBg(fgHex: number, alpha: number, bgHex: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a));
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a));
  const b = Math.round((fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a));
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function wcagContrast(fgHex: number, bgHex: number): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendedLuminance(fgHex: number, alpha: number, bgHex: number): number {
  return relativeLuminance(blendOverBg(fgHex, alpha, bgHex));
}

function blendedContrast(fgHex: number, alpha: number, bgHex: number): number {
  return wcagContrast(blendOverBg(fgHex, alpha, bgHex), bgHex);
}

function rectContains(outer: TouchRect, inner: TouchRect): boolean {
  return (
    inner.x >= outer.x - 1e-6 &&
    inner.y >= outer.y - 1e-6 &&
    inner.x + inner.w <= outer.x + outer.w + 1e-6 &&
    inner.y + inner.h <= outer.y + outer.h + 1e-6
  );
}

function rectsOverlap(a: TouchRect, b: TouchRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

// ---------------------------------------------------------------------------
// Strict Zero-Earcut / Zero-strokePath Recording Graphics Surface
// ---------------------------------------------------------------------------

interface RecordedRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly alpha: number;
}

interface RecordedTri {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color: number;
  readonly alpha: number;
}

interface StrictRecorderGraphics extends GraphicsLike {
  strokeRect(): unknown;
  fillCircle(): unknown;
  strokeCircle(): unknown;
  arc(): unknown;
  fillRoundedRect(): unknown;
  strokeRoundedRect(): unknown;
  fillPath(): unknown;
}

function createStrictRecorder() {
  let currentColor = 0;
  let currentAlpha = 1;
  let nonFiniteArgs = 0;
  let negZeroArgs = 0;
  let invalidStyleArgs = 0;
  let totalCalls = 0;

  const rects: RecordedRect[] = [];
  const tris: RecordedTri[] = [];
  const forbiddenCalls: Record<string, number> = {
    strokePath: 0,
    strokeRect: 0,
    fillCircle: 0,
    strokeCircle: 0,
    arc: 0,
    fillRoundedRect: 0,
    strokeRoundedRect: 0,
    fillPath: 0,
    lineStyle: 0,
    beginPath: 0,
    moveTo: 0,
    lineTo: 0,
  };

  const checkNums = (...vals: number[]): void => {
    for (const v of vals) {
      if (!Number.isFinite(v)) nonFiniteArgs += 1;
      if (Object.is(v, -0)) negZeroArgs += 1;
    }
  };
  const recordForbidden = (name: string): void => {
    totalCalls += 1;
    forbiddenCalls[name] = (forbiddenCalls[name] ?? 0) + 1;
  };

  const g: StrictRecorderGraphics = {
    fillStyle(color: number, alpha = 1) {
      totalCalls += 1;
      checkNums(color, alpha);
      if (!Number.isInteger(color) || color < 0 || color > 0xffffff || alpha < 0 || alpha > 1) {
        invalidStyleArgs += 1;
      }
      currentColor = color;
      currentAlpha = alpha;
    },
    lineStyle(lineWidth: number, color: number, alpha = 1) {
      checkNums(lineWidth, color, alpha);
      recordForbidden('lineStyle');
    },
    fillRect(x: number, y: number, w: number, h: number) {
      totalCalls += 1;
      checkNums(x, y, w, h);
      rects.push({ x, y, w, h, color: currentColor, alpha: currentAlpha });
    },
    fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) {
      totalCalls += 1;
      checkNums(x0, y0, x1, y1, x2, y2);
      tris.push({ x0, y0, x1, y1, x2, y2, color: currentColor, alpha: currentAlpha });
    },
    beginPath() { recordForbidden('beginPath'); },
    moveTo(x: number, y: number) { checkNums(x, y); recordForbidden('moveTo'); },
    lineTo(x: number, y: number) { checkNums(x, y); recordForbidden('lineTo'); },
    strokePath() { recordForbidden('strokePath'); },
    strokeRect() { recordForbidden('strokeRect'); },
    fillCircle() { recordForbidden('fillCircle'); },
    strokeCircle() { recordForbidden('strokeCircle'); },
    arc() { recordForbidden('arc'); },
    fillRoundedRect() { recordForbidden('fillRoundedRect'); },
    strokeRoundedRect() { recordForbidden('strokeRoundedRect'); },
    fillPath() { recordForbidden('fillPath'); },
  };

  return {
    g,
    rects,
    tris,
    forbiddenCalls,
    getNonFiniteArgs: () => nonFiniteArgs,
    getNegZeroArgs: () => negZeroArgs,
    getInvalidStyleArgs: () => invalidStyleArgs,
    getTotalCalls: () => totalCalls,
    getForbiddenTotal: () => Object.values(forbiddenCalls).reduce((sum, n) => sum + n, 0),
  };
}

function assertCleanRecorder(rec: ReturnType<typeof createStrictRecorder>): void {
  expect(rec.getForbiddenTotal()).toBe(0);
  expect(rec.getNonFiniteArgs()).toBe(0);
  expect(rec.getNegZeroArgs()).toBe(0);
  expect(rec.getInvalidStyleArgs()).toBe(0);
}

function assertInsideViewport(rec: ReturnType<typeof createStrictRecorder>): void {
  const viewport: TouchRect = { x: 0, y: 0, w: WORLD_WIDTH, h: WORLD_HEIGHT };
  for (const r of rec.rects) {
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
    expect(rectContains(viewport, r)).toBe(true);
  }
  for (const t of rec.tris) {
    expect(Math.min(t.x0, t.x1, t.x2)).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.max(t.x0, t.x1, t.x2)).toBeLessThanOrEqual(WORLD_WIDTH + 1e-6);
    expect(Math.min(t.y0, t.y1, t.y2)).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.max(t.y0, t.y1, t.y2)).toBeLessThanOrEqual(WORLD_HEIGHT + 1e-6);
  }
}

function maxLuminance(
  rects: readonly RecordedRect[],
  tris: readonly RecordedTri[],
  bgHex: number,
): number {
  let best = 0;
  for (const r of rects) {
    const lum = blendedLuminance(r.color, r.alpha, bgHex);
    if (lum > best) best = lum;
  }
  for (const t of tris) {
    const lum = blendedLuminance(t.color, t.alpha, bgHex);
    if (lum > best) best = lum;
  }
  return best;
}

// ---------------------------------------------------------------------------
// 1. Multi-Touch Config in src/main.ts (C5-1)
// ---------------------------------------------------------------------------

describe('src/main.ts multi-touch configuration (C5-1)', () => {
  it('configures Phaser input.activePointers >= 3 for simultaneous two-thumb input', () => {
    const mainSource = readFileSync(resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const inputBlock = mainSource.match(/input\s*:\s*\{[^}]*activePointers\s*:\s*(\d+)[^}]*\}/s);
    expect(inputBlock).not.toBeNull();
    const activePointers = Number(inputBlock![1]);
    expect(Number.isInteger(activePointers)).toBe(true);
    expect(activePointers).toBeGreaterThanOrEqual(3);
  });
});

// ---------------------------------------------------------------------------
// 2. Strict Zero-Earcut, Zero-strokePath, Finite Geometry Across All 3 Draw Functions
// ---------------------------------------------------------------------------

describe('onboardingTouchRenderer draw safety & behavioral coverage', () => {
  it('renders Step 1 (aim), Step 2 (throttle_redline), Step 3 (pick_card), confirm toast, and inactive no-op cleanly', () => {
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });

    // Step 1: road_aim
    const aimView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const recAim = createStrictRecorder();
    drawOnboardingCue(recAim.g, {
      view: aimView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recAim);
    assertInsideViewport(recAim);
    expect(recAim.rects.length).toBeGreaterThanOrEqual(10); // banner + 4 border + badge + track + 2 end ticks + center pip
    expect(recAim.tris.length).toBe(2); // left & right sweeping chevrons

    // Complete Step 1 -> Step 2 active WITH green confirmation toast active!
    ctrl.recordAimMove(200, 460);
    ctrl.recordAimMove(270, 460);
    ctrl.recordHit();
    const throttleToastView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 400,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const recToast = createStrictRecorder();
    drawOnboardingCue(recToast.g, {
      view: throttleToastView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recToast);
    assertInsideViewport(recToast);
    expect(recToast.rects.some((r) => r.color === ONBOARDING_TOUCH_COLORS.bannerBorderConfirm)).toBe(true);
    expect(recToast.tris.length).toBe(1); // downward throttle indicator triangle

    // Fade toast -> Step 2 amber throttle_bar with default highlight rect
    ctrl.step(1200, 'combat');
    const throttleView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 600,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const recThrottle = createStrictRecorder();
    drawOnboardingCue(recThrottle.g, {
      view: throttleView,
      bossBarActive: true,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recThrottle);
    assertInsideViewport(recThrottle);
    expect(recThrottle.rects.some((r) => r.y === ONBOARDING_BANNER_BOSS_Y)).toBe(true);
    expect(recThrottle.tris.length).toBe(1);

    // Step 3: upgrade_cards (with and without upgradeHighlightRect)
    const upgradeView = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: true,
      visualTimeMs: 900,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const cardRect: TouchRect = { x: 40, y: 204, w: 460, h: 140 };
    const recUpgradeWithCard = createStrictRecorder();
    drawOnboardingCue(recUpgradeWithCard.g, {
      view: upgradeView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
      upgradeHighlightRect: cardRect,
    });
    assertCleanRecorder(recUpgradeWithCard);
    assertInsideViewport(recUpgradeWithCard);

    const recUpgradeNoCard = createStrictRecorder();
    drawOnboardingCue(recUpgradeNoCard.g, {
      view: upgradeView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recUpgradeNoCard);
    expect(recUpgradeWithCard.rects.length).toBe(recUpgradeNoCard.rects.length + 4);

    // Confirm-only toast when onboarding is done (bannerVisible=false, confirmAlpha > 0.01)
    ctrl.recordThrottleChange();
    ctrl.recordCardPicked();
    const doneToastView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const recDoneToast = createStrictRecorder();
    drawOnboardingCue(recDoneToast.g, {
      view: doneToastView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recDoneToast);
    assertInsideViewport(recDoneToast);
    expect(recDoneToast.rects.length).toBe(6); // chassis + 4 green border rects + confirm badge
    expect(recDoneToast.tris.length).toBe(0);

    // Inactive no-op emits strictly 0 draw calls
    ctrl.step(1500, 'combat');
    const inactiveView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 2800,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const recInactive = createStrictRecorder();
    drawOnboardingCue(recInactive.g, {
      view: inactiveView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(recInactive.getTotalCalls()).toBe(0);

    // Sub-threshold confirmAlpha (<= 0.01) with active=false also emits 0 draw calls
    const subThresholdView: OnboardingViewState = { ...inactiveView, confirmAlpha: 0.01 };
    const recSubThreshold = createStrictRecorder();
    drawOnboardingCue(recSubThreshold.g, {
      view: subThresholdView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(recSubThreshold.getTotalCalls()).toBe(0);

    // Waiting for upgrade during combat (active=true, bannerVisible=false, cueTarget='none', confirmAlpha=0) -> 0 draw calls
    const waitingView: OnboardingViewState = { ...inactiveView, active: true };
    const recWaiting = createStrictRecorder();
    drawOnboardingCue(recWaiting.g, {
      view: waitingView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(recWaiting.getTotalCalls()).toBe(0);

    // Confirm toast still draws cleanly even if view.active is false while confirmAlpha > 0.01
    const confirmOnlyView: OnboardingViewState = { ...inactiveView, confirmAlpha: 0.6 };
    const recConfirmOnly = createStrictRecorder();
    drawOnboardingCue(recConfirmOnly.g, {
      view: confirmOnlyView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recConfirmOnly);
    assertInsideViewport(recConfirmOnly);
    expect(recConfirmOnly.rects.length).toBe(6);
    expect(recConfirmOnly.tris.length).toBe(0);
  });

  it('guards malformed/non-finite onboarding inputs and keeps road aim chevrons inside the highway', () => {
    const malformedAim: OnboardingViewState = {
      active: true,
      bannerVisible: true,
      step: 'aim',
      cueTarget: 'road_aim',
      promptText: '',
      stepTag: '1/3',
      confirmText: '',
      confirmAlpha: Number.NaN,
      pulseAlpha: Number.POSITIVE_INFINITY,
      aimGuideOffset: 99999,
    };
    const rec = createStrictRecorder();
    drawOnboardingCue(rec.g, {
      view: malformedAim,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: Number.NaN,
    });
    assertCleanRecorder(rec);
    assertInsideViewport(rec);
    for (const tri of rec.tris) {
      expect(Math.min(tri.x0, tri.x1, tri.x2)).toBeGreaterThanOrEqual(ROAD_LEFT);
      expect(Math.max(tri.x0, tri.x1, tri.x2)).toBeLessThanOrEqual(ROAD_RIGHT);
    }

    // Invalid custom highlight rects (-0, NaN, <= 0, x+w Infinity overflow, subnormal w->t=0) are cleanly skipped
    const badUpgrade: OnboardingViewState = {
      ...malformedAim,
      step: 'pick_card',
      cueTarget: 'upgrade_cards',
      aimGuideOffset: -0,
    };
    const degenerateRects: readonly TouchRect[] = [
      { x: Number.NaN, y: -0, w: -20, h: 0 },
      { x: 1e308, y: 200, w: 1e308, h: 40 },
      { x: 100, y: 200, w: Number.MIN_VALUE, h: 40 },
    ];
    for (const rect of degenerateRects) {
      const recBadRect = createStrictRecorder();
      drawOnboardingCue(recBadRect.g, {
        view: badUpgrade,
        bossBarActive: false,
        flashEnabled: true,
        flashIntensity: Number.NEGATIVE_INFINITY,
        upgradeHighlightRect: rect,
      });
      assertCleanRecorder(recBadRect);
      expect(recBadRect.rects.length).toBe(6); // banner only, degenerate card rim skipped
      for (const r of recBadRect.rects) {
        expect(r.w).toBeGreaterThan(0);
        expect(r.h).toBeGreaterThan(0);
      }
    }
  });

  it('renders drawTouchCoolPad cleanly across idle, active, overheated, and malformed heat inputs', () => {
    const cases = [
      { active: false, overheated: false, heatRatio: 0, flashEnabled: true, flashIntensity: 1 },
      { active: false, overheated: false, heatRatio: 0.45, flashEnabled: false, flashIntensity: 1 },
      { active: false, overheated: false, heatRatio: 0.82, flashEnabled: true, flashIntensity: 0.5 },
      { active: true, overheated: false, heatRatio: 0.6, flashEnabled: true, flashIntensity: 1 },
      { active: true, overheated: true, heatRatio: 0.9, flashEnabled: true, flashIntensity: 1 },
      { active: false, overheated: true, heatRatio: 1, flashEnabled: true, flashIntensity: 1 },
      { active: false, overheated: true, heatRatio: Number.NaN, flashEnabled: true, flashIntensity: Number.NaN },
      { active: true, overheated: false, heatRatio: Number.POSITIVE_INFINITY, flashEnabled: true, flashIntensity: Number.NEGATIVE_INFINITY },
      { active: false, overheated: false, heatRatio: -3, flashEnabled: false, flashIntensity: Number.POSITIVE_INFINITY },
    ] as const;

    for (const input of cases) {
      const rec = createStrictRecorder();
      drawTouchCoolPad(rec.g, input);
      assertCleanRecorder(rec);
      expect(rec.tris.length).toBe(0);
      expect(rec.rects.length).toBeGreaterThanOrEqual(6);
      for (const r of rec.rects) {
        expect(rectContains(TOUCH_COOL_PAD_RECT, r)).toBe(true);
      }
    }
  });

  it('renders drawTouchAimTether cleanly for active touch drags, clamps extreme coords, and no-ops on null/NaN', () => {
    // Null finger -> 0 calls
    const recNull = createStrictRecorder();
    drawTouchAimTether(recNull.g, null, true, 1);
    expect(recNull.getTotalCalls()).toBe(0);

    // Non-finite coords -> 0 calls
    const badFingers = [
      { x: Number.NaN, y: 500, aimX: 270, aimY: 458 },
      { x: 270, y: Number.POSITIVE_INFINITY, aimX: 270, aimY: 458 },
      { x: 270, y: 500, aimX: Number.NEGATIVE_INFINITY, aimY: 458 },
      { x: 270, y: 500, aimX: 270, aimY: Number.NaN },
    ];
    for (const bad of badFingers) {
      const recBad = createStrictRecorder();
      drawTouchAimTether(recBad.g, bad, true, 1);
      expect(recBad.getTotalCalls()).toBe(0);
    }

    // Real TouchInputTracker finger drag -> 2 diamond triangles (r=5) + 3 evenly spaced vertical guide ticks
    const tracker = new TouchInputTracker({ initialTouchMode: true });
    tracker.onPointerDown({ pointerId: 1, x: 270, y: 500, wasTouch: true, role: 'aim' });
    const finger = tracker.getActiveAimFinger();
    expect(finger).not.toBeNull();

    const recActive = createStrictRecorder();
    drawTouchAimTether(recActive.g, finger, true, 1);
    assertCleanRecorder(recActive);
    assertInsideViewport(recActive);
    expect(recActive.tris.length).toBe(2);
    expect(recActive.rects.length).toBe(3);

    // Verify diamond spans exact radius=5 around fingertip (270, 500)
    const minY = Math.min(...recActive.tris.flatMap((t) => [t.y0, t.y1, t.y2]));
    const maxY = Math.max(...recActive.tris.flatMap((t) => [t.y0, t.y1, t.y2]));
    expect(minY).toBe(500 - TOUCH_TETHER_DIAMOND_RADIUS);
    expect(maxY).toBe(500 + TOUCH_TETHER_DIAMOND_RADIUS);

    // Verify 3 ticks progress monotonically upward from fingertip (500) toward offset reticle (458)
    const tickCentersY = recActive.rects.map((r) => r.y + r.h * 0.5);
    expect(tickCentersY[0]!).toBeCloseTo(489.5, 4);
    expect(tickCentersY[1]!).toBeCloseTo(479.0, 4);
    expect(tickCentersY[2]!).toBeCloseTo(468.5, 4);

    // Out-of-viewport extreme coordinates remain strictly clamped inside 540x960
    const recExtreme = createStrictRecorder();
    drawTouchAimTether(
      recExtreme.g,
      { x: -120, y: -40, aimX: 700, aimY: 1200 },
      true,
      1,
    );
    assertCleanRecorder(recExtreme);
    assertInsideViewport(recExtreme);
    expect(recExtreme.tris.length).toBe(2);
    expect(recExtreme.rects.length).toBe(3);

    // Zero-distance clamped contact (finger at top engage edge) draws contact diamond without stacked ticks
    const recZeroDist = createStrictRecorder();
    drawTouchAimTether(
      recZeroDist.g,
      { x: 270, y: TOP_ENGAGE_Y, aimX: 270, aimY: TOP_ENGAGE_Y },
      false,
      1,
    );
    assertCleanRecorder(recZeroDist);
    assertInsideViewport(recZeroDist);
    expect(recZeroDist.tris.length).toBe(2);
    expect(recZeroDist.rects.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 3. WCAG 1.4.11 (>= 3.0:1 UI) & WCAG 1.4.3 (>= 4.5:1 Text) Contrast Verification
// ---------------------------------------------------------------------------

describe('WCAG 1.4.11 & 1.4.3 contrast verification', () => {
  it('enforces >= 3.0:1 UI contrast on banner, step/confirm badges, road chevrons, cool pad states, and aim tether', () => {
    const c = ONBOARDING_TOUCH_COLORS;
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;

    // Banner borders vs both asphalt and banner chassis (steady alpha = 0.88 & full)
    expect(blendedContrast(c.bannerBorderAmberSteady, 0.88, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(c.bannerBorderAmberSteady, 0.88, c.bannerFill)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.bannerBorderAmberFlash, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.bannerBorderConfirm, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.bannerBorderConfirm, c.bannerFill)).toBeGreaterThanOrEqual(3.0);

    // Step & confirm badge pills vs banner chassis
    expect(blendedContrast(c.stepBadgeFill, 0.96, c.bannerFill)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(c.confirmBadgeFill, 0.96, c.bannerFill)).toBeGreaterThanOrEqual(3.0);

    // Road aim steady chevron vs asphalt
    expect(blendedContrast(c.aimChevronSteady, 0.84, asphalt)).toBeGreaterThanOrEqual(3.0);

    // Cool pad borders vs BOTH asphalt and respective fills (idle / active / overheated)
    expect(blendedContrast(c.coolPadIdleBorder, 0.94, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(c.coolPadIdleBorder, 0.94, c.coolPadIdleFill)).toBeGreaterThanOrEqual(3.0);

    expect(blendedContrast(c.coolPadActiveBorderSteady, 0.9, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(c.coolPadActiveBorderSteady, 0.9, c.coolPadActiveFill)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.coolPadActiveBorderFlash, c.coolPadActiveFill)).toBeGreaterThanOrEqual(3.0);

    expect(blendedContrast(c.coolPadOverheatBorderSteady, 0.88, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(c.coolPadOverheatBorderSteady, 0.88, c.coolPadOverheatFill)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.coolPadOverheatBorderFlash, c.coolPadOverheatFill)).toBeGreaterThanOrEqual(3.0);

    // Heat gauge strip colors vs dark trough
    expect(wcagContrast(c.coolPadHeatNormal, c.coolPadHeatTrough)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.coolPadHeatRedline, c.coolPadHeatTrough)).toBeGreaterThanOrEqual(3.0);
    expect(wcagContrast(c.coolPadHeatOverheat, c.coolPadHeatTrough)).toBeGreaterThanOrEqual(3.0);

    // Touch aim tether contact diamond at steady flash-OFF alpha vs asphalt
    expect(blendedContrast(c.touchTetherSteady, 0.68, asphalt)).toBeGreaterThanOrEqual(3.0);

    // Verify ACTUAL emitted steady-state (flashEnabled=false) border & cue draws satisfy >= 3.0:1
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const steadyAimView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 0,
      flashEnabled: false,
      flashIntensity: 1,
    });
    const recAim = createStrictRecorder();
    drawOnboardingCue(recAim.g, {
      view: steadyAimView,
      bossBarActive: false,
      flashEnabled: false,
      flashIntensity: 1,
    });
    const bannerTopBorder = recAim.rects.find(
      (r) => r.w === ONBOARDING_BANNER_RECT.w && r.h <= 2 && r.y === ONBOARDING_BANNER_RECT.y,
    );
    expect(bannerTopBorder).toBeDefined();
    expect(blendedContrast(bannerTopBorder!.color, bannerTopBorder!.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    expect(blendedContrast(bannerTopBorder!.color, bannerTopBorder!.alpha, c.bannerFill)).toBeGreaterThanOrEqual(3.0);
    expect(recAim.tris.length).toBe(2);
    for (const tri of recAim.tris) {
      expect(blendedContrast(tri.color, tri.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    }

    for (const padCase of [
      { active: false, overheated: false, fill: c.coolPadIdleFill },
      { active: true, overheated: false, fill: c.coolPadActiveFill },
      { active: false, overheated: true, fill: c.coolPadOverheatFill },
    ]) {
      const recPad = createStrictRecorder();
      drawTouchCoolPad(recPad.g, {
        active: padCase.active,
        overheated: padCase.overheated,
        heatRatio: 0.5,
        flashEnabled: false,
        flashIntensity: 1,
      });
      const topBorder = recPad.rects.find(
        (r) => r.w === TOUCH_COOL_PAD_RECT.w && r.h <= 2 && r.y === TOUCH_COOL_PAD_RECT.y,
      );
      expect(topBorder).toBeDefined();
      expect(blendedContrast(topBorder!.color, topBorder!.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
      expect(blendedContrast(topBorder!.color, topBorder!.alpha, padCase.fill)).toBeGreaterThanOrEqual(3.0);
    }

    const recTether = createStrictRecorder();
    drawTouchAimTether(recTether.g, { x: 270, y: 500, aimX: 270, aimY: 458 }, false, 1);
    expect(recTether.tris.length).toBeGreaterThan(0);
    expect(recTether.rects.length).toBe(3);
    for (const tri of recTether.tris) {
      expect(blendedContrast(tri.color, tri.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    }
    for (const rect of recTether.rects) {
      expect(blendedContrast(rect.color, rect.alpha, asphalt)).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('enforces >= 4.5:1 WCAG 1.4.3 AA text contrast for banner, step/confirm badges, and all cool pad states', () => {
    const c = ONBOARDING_TOUCH_COLORS;
    expect(wcagContrast(c.bannerText, c.bannerFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.confirmText, c.bannerFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.stepBadgeText, c.stepBadgeFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.confirmBadgeText, c.confirmBadgeFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.coolPadIdleText, c.coolPadIdleFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.coolPadActiveText, c.coolPadActiveFill)).toBeGreaterThanOrEqual(4.5);
    expect(wcagContrast(c.coolPadOverheatText, c.coolPadOverheatFill)).toBeGreaterThanOrEqual(4.5);
  });

  it('enforces >= 3.0:1 WCAG 1.4.11 contrast for drawTouchAimTether i=1..3 ticks & diamond over #333845 highway lane dashes (Flash-OFF) and strict 0% <= 50% <= 100% monotonicity', () => {
    const LANE_DASH_HEX = 0x333845;
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;
    const finger = { x: 270, y: 500, aimX: 270, aimY: 458 };

    // Continuous float-channel composite contrast (in addition to 8-bit rounded blendedContrast)
    const floatBlendedContrast = (fgHex: number, alpha: number, bgHex: number): number => {
      const a = Math.max(0, Math.min(1, alpha));
      const r = ((fgHex >>> 16) & 0xff) * a + ((bgHex >>> 16) & 0xff) * (1 - a);
      const g = ((fgHex >>> 8) & 0xff) * a + ((bgHex >>> 8) & 0xff) * (1 - a);
      const b = (fgHex & 0xff) * a + (bgHex & 0xff) * (1 - a);
      const l1 = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
      const l2 = relativeLuminance(bgHex);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const render = (flashEnabled: boolean, flashIntensity: number) => {
      const rec = createStrictRecorder();
      drawTouchAimTether(rec.g, finger, flashEnabled, flashIntensity);
      assertCleanRecorder(rec);
      assertInsideViewport(rec);
      return rec;
    };

    const off = render(false, 1);
    const on0 = render(true, 0);
    const on50 = render(true, 0.5);
    const on100 = render(true, 1);

    expect(off.rects).toEqual(on0.rects);
    expect(off.tris).toEqual(on0.tris);
    expect(on0.rects).toHaveLength(3);
    expect(on0.tris).toHaveLength(2);

    // Every tick (starting with dimmest i=1) & contact diamond must meet >= 3.0:1 (and i=1 >= 3.05:1) over #333845 & #25282f at Flash-OFF
    for (const bg of [LANE_DASH_HEX, asphalt] as const) {
      for (const tri of on0.tris) {
        expect(blendedContrast(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
        expect(floatBlendedContrast(tri.color, tri.alpha, bg)).toBeGreaterThanOrEqual(3.0);
      }
      for (let idx = 0; idx < on0.rects.length; idx += 1) {
        const r0 = on0.rects[idx]!;
        const r50 = on50.rects[idx]!;
        const r100 = on100.rects[idx]!;

        expect(blendedContrast(r0.color, r0.alpha, bg)).toBeGreaterThanOrEqual(3.0);
        expect(floatBlendedContrast(r0.color, r0.alpha, bg)).toBeGreaterThanOrEqual(3.0);
        if (bg === LANE_DASH_HEX && idx === 0) {
          expect(blendedContrast(r0.color, r0.alpha, bg)).toBeGreaterThanOrEqual(3.05);
          expect(floatBlendedContrast(r0.color, r0.alpha, bg)).toBeGreaterThanOrEqual(3.05);
        }

        // Strict per-tick monotonicity across 0% <= 50% <= 100%
        const lum0 = blendedLuminance(r0.color, r0.alpha, bg);
        const lum50 = blendedLuminance(r50.color, r50.alpha, bg);
        const lum100 = blendedLuminance(r100.color, r100.alpha, bg);
        expect(lum0).toBeLessThanOrEqual(lum50 + 1e-9);
        expect(lum50).toBeLessThanOrEqual(lum100 + 1e-9);
        expect(lum100).toBeGreaterThan(lum0);
      }

      // Per-tick alpha progression i=1 < i=2 < i=3 preserved at every flash tier
      for (const sample of [on0, on50, on100]) {
        expect(sample.rects[0]!.alpha).toBeLessThan(sample.rects[1]!.alpha);
        expect(sample.rects[1]!.alpha).toBeLessThan(sample.rects[2]!.alpha);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4. WCAG 2.3.1 Flash Monotonicity (0% <= 50% <= 100%) & Steady flashEnabled=false
// ---------------------------------------------------------------------------

describe('WCAG 2.3.1 flash monotonicity and steady flashEnabled=false', () => {
  it('enforces 0% <= 50% <= 100% monotonicity and steady flashEnabled=false across onboarding cues', () => {
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;

    const sampleCue = (
      visualTimeMs: number,
      flashEnabled: boolean,
      flashIntensity: number,
      phase: 'combat' | 'upgrade' = 'combat',
    ) => {
      const view = ctrl.getViewState({
        phase,
        isTouchMode: true,
        visualTimeMs,
        flashEnabled,
        flashIntensity,
      });
      const rec = createStrictRecorder();
      drawOnboardingCue(rec.g, {
        view,
        bossBarActive: false,
        flashEnabled,
        flashIntensity,
        upgradeHighlightRect: { x: 40, y: 204, w: 460, h: 140 },
      });
      assertCleanRecorder(rec);
      return rec;
    };

    // Steady flashEnabled=false across timestamps and intensities (Step 1 road_aim)
    const offA = sampleCue(100, false, 1);
    const offB = sampleCue(450, false, 0.25);
    const on0 = sampleCue(250, true, 0);
    expect(offA.rects).toEqual(offB.rects);
    expect(offA.tris).toEqual(offB.tris);
    expect(offA.rects).toEqual(on0.rects);
    expect(offA.tris).toEqual(on0.tris);
    expect(maxLuminance(offA.rects, offA.tris, asphalt)).toBeGreaterThan(0.2);

    // Strict 0% <= 50% <= 100% across Step 1 (road_aim), Step 2 (throttle_bar), Step 3 (upgrade_cards)
    const steps: Array<{ phase: 'combat' | 'upgrade'; advance?: () => void }> = [
      { phase: 'combat' },
      {
        phase: 'combat',
        advance: () => {
          ctrl.recordAimMove(200, 450);
          ctrl.recordAimMove(270, 450);
          ctrl.recordHit();
          ctrl.step(1200, 'combat');
        },
      },
      { phase: 'upgrade' },
    ];

    for (const step of steps) {
      step.advance?.();
      for (const t of [125, 250, 500, 833]) {
        const r0 = sampleCue(t, true, 0, step.phase);
        const r50 = sampleCue(t, true, 0.5, step.phase);
        const r100 = sampleCue(t, true, 1, step.phase);

        const lum0 = maxLuminance(r0.rects, r0.tris, asphalt);
        const lum50 = maxLuminance(r50.rects, r50.tris, asphalt);
        const lum100 = maxLuminance(r100.rects, r100.tris, asphalt);

        expect(lum0).toBeLessThanOrEqual(lum50 + 1e-9);
        expect(lum50).toBeLessThanOrEqual(lum100 + 1e-9);
        expect(lum100).toBeGreaterThan(lum0);
      }
    }
  });

  it('enforces 0% <= 50% <= 100% monotonicity and steady flashEnabled=false for overheated & active cool pad', () => {
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;
    for (const mode of [
      { active: false, overheated: true },
      { active: true, overheated: false },
    ] as const) {
      const render = (flashEnabled: boolean, flashIntensity: number) => {
        const rec = createStrictRecorder();
        drawTouchCoolPad(rec.g, { ...mode, heatRatio: 0.9, flashEnabled, flashIntensity });
        assertCleanRecorder(rec);
        return rec;
      };

      const offA = render(false, 1);
      const offB = render(false, 0);
      const on0 = render(true, 0);
      const on50 = render(true, 0.5);
      const on100 = render(true, 1);

      expect(offA.rects).toEqual(offB.rects);
      expect(offA.rects).toEqual(on0.rects);

      const lum0 = maxLuminance(on0.rects, on0.tris, asphalt);
      const lum50 = maxLuminance(on50.rects, on50.tris, asphalt);
      const lum100 = maxLuminance(on100.rects, on100.tris, asphalt);
      expect(lum0).toBeGreaterThan(0.2);
      expect(lum0).toBeLessThanOrEqual(lum50 + 1e-9);
      expect(lum50).toBeLessThanOrEqual(lum100 + 1e-9);
      expect(lum100).toBeGreaterThan(lum0);
    }
  });

  it('enforces 0% <= 50% <= 100% monotonicity and steady flashEnabled=false for touch aim tether', () => {
    const asphalt = TURRET_VISUALS_ASPHALT_HEX;
    const finger = { x: 270, y: 500, aimX: 270, aimY: 458 };
    const render = (flashEnabled: boolean, flashIntensity: number) => {
      const rec = createStrictRecorder();
      drawTouchAimTether(rec.g, finger, flashEnabled, flashIntensity);
      assertCleanRecorder(rec);
      return rec;
    };

    const offA = render(false, 1);
    const offB = render(false, 0.3);
    const on0 = render(true, 0);
    const on50 = render(true, 0.5);
    const on100 = render(true, 1);

    expect(offA.rects).toEqual(offB.rects);
    expect(offA.tris).toEqual(offB.tris);
    expect(offA.rects).toEqual(on0.rects);
    expect(offA.tris).toEqual(on0.tris);

    const lum0 = maxLuminance(on0.rects, on0.tris, asphalt);
    const lum50 = maxLuminance(on50.rects, on50.tris, asphalt);
    const lum100 = maxLuminance(on100.rects, on100.tris, asphalt);
    expect(lum0).toBeGreaterThan(0.2);
    expect(lum0).toBeLessThanOrEqual(lum50 + 1e-9);
    expect(lum50).toBeLessThanOrEqual(lum100 + 1e-9);
    expect(lum100).toBeGreaterThan(lum0);
  });
});

// ---------------------------------------------------------------------------
// 5. Layout Non-Overlap & Zero-GC Precomputed Rects
// ---------------------------------------------------------------------------

describe('Layout non-overlap and zero-GC geometry invariants', () => {
  it('clears top HUD, upgradeHeader/subHint, Boss HP bar/warning, [M] audio pill, and keeps cool pad contained', () => {
    // Frozen zero-GC banner & badge references
    const normalBanner = getOnboardingBannerRect(false);
    const bossBanner = getOnboardingBannerRect(true);
    expect(normalBanner).toBe(ONBOARDING_BANNER_RECT);
    expect(getOnboardingBannerRect(true)).toBe(bossBanner);
    expect(Object.isFrozen(normalBanner)).toBe(true);
    expect(Object.isFrozen(bossBanner)).toBe(true);

    // Normal banner (y=74..104) clears top HUD (0..66), upgradeHeader (131..165), upgradeSubHint (178..194)
    expect(normalBanner.y).toBeGreaterThan(66);
    expect(normalBanner.y + normalBanner.h).toBeLessThan(131);
    expect(normalBanner.y + normalBanner.h).toBeLessThan(178);
    expect(normalBanner.y + normalBanner.h).toBeLessThan(204);

    // Boss-shifted banner (y=118..148) clears Boss HP bar (66..112) and Boss warning (150+ / 166+)
    expect(bossBanner.y).toBe(ONBOARDING_BANNER_BOSS_Y);
    expect(bossBanner.y).toBeGreaterThan(112);
    expect(bossBanner.y + bossBanner.h).toBeLessThan(150);
    expect(bossBanner.y + bossBanner.h).toBeLessThan(166);

    // Step badge (34x20) sits cleanly inside both banner positions with zero GC
    for (const bossActive of [false, true]) {
      const banner = getOnboardingBannerRect(bossActive);
      const badge = getOnboardingStepBadgeRect(bossActive);
      expect(getOnboardingStepBadgeRect(bossActive)).toBe(badge);
      expect(Object.isFrozen(badge)).toBe(true);
      expect(badge.w).toBe(ONBOARDING_STEP_BADGE_WIDTH);
      expect(badge.h).toBe(ONBOARDING_STEP_BADGE_HEIGHT);
      expect(rectContains(banner, badge)).toBe(true);
    }

    // Road guide Y sits cleanly in highway corridor
    expect(ONBOARDING_ROAD_GUIDE_Y).toBeGreaterThan(bossBanner.y + bossBanner.h);
    expect(ONBOARDING_ROAD_GUIDE_Y).toBeGreaterThan(TOP_ENGAGE_Y);
    expect(ONBOARDING_ROAD_GUIDE_Y).toBeLessThan(DEFENSE_LINE_Y);

    // Default throttle highlight encloses [-]/tier/[+] and strictly clears [M] audio pill (x=390)
    const audioPill: TouchRect = { x: TOUCH_AUDIO_PILL_LEFT_X, y: 917, w: 42, h: 32 };
    expect(rectContains(DEFAULT_THROTTLE_HIGHLIGHT_RECT, DEFAULT_THROTTLE_CONTROLS_LAYOUT.down)).toBe(true);
    expect(rectContains(DEFAULT_THROTTLE_HIGHLIGHT_RECT, DEFAULT_THROTTLE_CONTROLS_LAYOUT.badge)).toBe(true);
    expect(rectContains(DEFAULT_THROTTLE_HIGHLIGHT_RECT, DEFAULT_THROTTLE_CONTROLS_LAYOUT.up)).toBe(true);
    expect(DEFAULT_THROTTLE_HIGHLIGHT_RECT.y).toBeGreaterThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(DEFAULT_THROTTLE_HIGHLIGHT_RECT.y + DEFAULT_THROTTLE_HIGHLIGHT_RECT.h).toBeLessThanOrEqual(WORLD_HEIGHT);
    expect(DEFAULT_THROTTLE_HIGHLIGHT_RECT.x + DEFAULT_THROTTLE_HIGHLIGHT_RECT.w).toBeLessThan(TOUCH_AUDIO_PILL_LEFT_X);
    expect(DEFAULT_THROTTLE_HIGHLIGHT_RECT.x + DEFAULT_THROTTLE_HIGHLIGHT_RECT.w).toBeLessThan(
      TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X,
    );
    expect(rectsOverlap(DEFAULT_THROTTLE_HIGHLIGHT_RECT, audioPill)).toBe(false);
  });

  it('Audit DEFECT-5: deferBanner: true suppresses top-band banner & confirm plates while keeping road_aim, throttle_bar, and upgrade_cards spatial cues intact', () => {
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });

    // 1. Step 1 (road_aim, bannerVisible: true) under both normal & boss bar layouts
    const aimView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    for (const bossBarActive of [false, true]) {
      const rec = createStrictRecorder();
      drawOnboardingCue(rec.g, {
        view: aimView,
        bossBarActive,
        flashEnabled: true,
        flashIntensity: 1,
        deferBanner: true,
      });
      assertCleanRecorder(rec);
      assertInsideViewport(rec);
      expect(rec.rects.filter((r) => r.y < 160)).toHaveLength(0);
      // Mid-highway road_aim track + end ticks + pip + 2 chevrons around y=470 still draw
      expect(rec.rects.length).toBe(4);
      expect(rec.tris.length).toBe(2);
      for (const r of rec.rects) {
        expect(Math.abs(r.y + r.h * 0.5 - ONBOARDING_ROAD_GUIDE_Y)).toBeLessThanOrEqual(4);
      }
      for (const tri of rec.tris) {
        const midY = (tri.y0 + tri.y1 + tri.y2) / 3;
        expect(Math.abs(midY - ONBOARDING_ROAD_GUIDE_Y)).toBeLessThanOrEqual(8);
      }
    }

    // 2. Step 2 (throttle_bar) BOTH while green showingConfirm is active AND after confirm fades
    ctrl.recordAimMove(200, 460);
    ctrl.recordAimMove(270, 460);
    ctrl.recordHit();
    const throttleWithConfirm = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 400,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(throttleWithConfirm.bannerVisible).toBe(true);
    expect(throttleWithConfirm.confirmAlpha).toBeGreaterThan(0.01);

    for (const bossBarActive of [false, true]) {
      const rec = createStrictRecorder();
      drawOnboardingCue(rec.g, {
        view: throttleWithConfirm,
        bossBarActive,
        flashEnabled: true,
        flashIntensity: 1,
        deferBanner: true,
      });
      assertCleanRecorder(rec);
      assertInsideViewport(rec);
      expect(rec.rects.filter((r) => r.y < 160)).toHaveLength(0);
      // Throttle highlight bracket at y=912 (4 border rects) + downward triangle still draw
      expect(rec.rects.length).toBe(4);
      expect(rec.tris.length).toBe(1);
      expect(rec.rects.some((r) => r.y === DEFAULT_THROTTLE_HIGHLIGHT_RECT.y)).toBe(true);
    }

    // 3. Step 3 (upgrade_cards) skips top banner plate while keeping card highlight rim
    const upgradeView = ctrl.getViewState({
      phase: 'upgrade',
      isTouchMode: true,
      visualTimeMs: 900,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const cardRect: TouchRect = { x: 40, y: 204, w: 460, h: 140 };
    const recUpgrade = createStrictRecorder();
    drawOnboardingCue(recUpgrade.g, {
      view: upgradeView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
      upgradeHighlightRect: cardRect,
      deferBanner: true,
    });
    assertCleanRecorder(recUpgrade);
    assertInsideViewport(recUpgrade);
    expect(recUpgrade.rects.filter((r) => r.y < 160)).toHaveLength(0);
    expect(recUpgrade.rects.length).toBe(4);
    expect(recUpgrade.rects.some((r) => r.y === cardRect.y)).toBe(true);

    // 4. Confirm-only done toast (bannerVisible=false, showingConfirm=true) emits 0 draw calls when deferBanner: true
    ctrl.recordThrottleChange();
    ctrl.recordCardPicked();
    const doneToastView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 1200,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(doneToastView.bannerVisible).toBe(false);
    expect(doneToastView.confirmAlpha).toBeGreaterThan(0.01);
    const recDoneDeferred = createStrictRecorder();
    drawOnboardingCue(recDoneDeferred.g, {
      view: doneToastView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
      deferBanner: true,
    });
    expect(recDoneDeferred.getTotalCalls()).toBe(0);

    // 5. deferBanner: false preserves top-band banner plate & badge
    const recNotDeferred = createStrictRecorder();
    drawOnboardingCue(recNotDeferred.g, {
      view: aimView,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
      deferBanner: false,
    });
    assertCleanRecorder(recNotDeferred);
    expect(recNotDeferred.rects.filter((r) => r.y < 160).length).toBe(6);
  });

  it('Audit D5, D7 & DEFECT-8: keeps COMBAT_A11Y_TOAST_Y at 836 (>= 2px clear of hazard stripe, >= 10px clear of TOUCH_COOL_PAD_RECT) and defers onboarding banner during active tide banners', () => {
    // Combat a11y toast Y=836 clears defense hazard stripe bottom (DEFENSE_LINE_Y + 6 = 826) and shifted TOUCH_COOL_PAD_RECT.y (854)
    const hazardStripeBottom = DEFENSE_LINE_Y + 6;
    expect(COMBAT_A11Y_TOAST_Y).toBe(836);
    expect(COMBAT_A11Y_TOAST_Y).toBeGreaterThan(hazardStripeBottom);
    expect(COMBAT_A11Y_TOAST_Y).toBeLessThan(TOUCH_COOL_PAD_RECT.y);
    // 16px-tall toast text (+/-8px -> y=828..844) clears hazard stripe by >= 2px, Cool Pad by >= 10px, and heat strip (888..892)
    const toastHalfH = 8;
    expect(COMBAT_A11Y_TOAST_Y - toastHalfH - hazardStripeBottom).toBeGreaterThanOrEqual(2);
    expect(TOUCH_COOL_PAD_RECT.y - (COMBAT_A11Y_TOAST_Y + toastHalfH)).toBeGreaterThanOrEqual(10);
    const coolPadHeatStripTop = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h - 8;
    expect(COMBAT_A11Y_TOAST_Y + toastHalfH).toBeLessThan(coolPadHeatStripTop);

    // Banner arbitration defers onboarding banner strictly while tideBannerRemainingMs > 0 (finite)
    expect(shouldDeferOnboardingBanner(2200)).toBe(true);
    expect(shouldDeferOnboardingBanner(1)).toBe(true);
    expect(shouldDeferOnboardingBanner(0.001)).toBe(true);
    expect(shouldDeferOnboardingBanner(0)).toBe(false);
    expect(shouldDeferOnboardingBanner(-0)).toBe(false);
    expect(shouldDeferOnboardingBanner(-1)).toBe(false);
    expect(shouldDeferOnboardingBanner(-500)).toBe(false);
    expect(shouldDeferOnboardingBanner(Number.NaN)).toBe(false);
    expect(shouldDeferOnboardingBanner(Number.POSITIVE_INFINITY)).toBe(false);
    expect(shouldDeferOnboardingBanner(Number.NEGATIVE_INFINITY)).toBe(false);
  });

  it('Ashencrown Live Law Badge clearance: ONBOARDING_BANNER_LAW_BADGE_Y=136 clears y=109..129 & Boss warning 216+, preserves Boss/normal layouts with 0 GC & 0 earcut', () => {
    expect(ONBOARDING_BANNER_LAW_BADGE_Y).toBe(136);

    const normalBanner = getOnboardingBannerRect(false, true);
    const bossBanner = getOnboardingBannerRect(true, false);
    const lawBanner = getOnboardingBannerRect(true, true);

    // Zero stray shift when bossBarActive=false, normal Boss shift when bossLawBadgeActive=false
    expect(normalBanner).toBe(ONBOARDING_BANNER_RECT);
    expect(normalBanner.y).toBe(74);
    expect(bossBanner).toBe(getOnboardingBannerRect(true));
    expect(bossBanner.y).toBe(ONBOARDING_BANNER_BOSS_Y);

    // Frozen zero-GC Law Badge banner clears Live Law Badge (109..129) by >= 7px and Boss warning (216+) by 50px
    expect(getOnboardingBannerRect(true, true)).toBe(lawBanner);
    expect(Object.isFrozen(lawBanner)).toBe(true);
    expect(lawBanner.x).toBe(ONBOARDING_BANNER_RECT.x);
    expect(lawBanner.y).toBe(136);
    expect(lawBanner.w).toBe(ONBOARDING_BANNER_RECT.w);
    expect(lawBanner.h).toBe(ONBOARDING_BANNER_RECT.h);
    expect(lawBanner.y).toBeGreaterThan(129);
    expect(lawBanner.y - 129).toBeGreaterThanOrEqual(7);
    expect(lawBanner.y + lawBanner.h).toBe(166);
    expect(lawBanner.y + lawBanner.h).toBeLessThan(216);
    expect(ONBOARDING_ROAD_GUIDE_Y).toBeGreaterThan(lawBanner.y + lawBanner.h);

    // Step badge aligns strictly inside Law Badge banner with zero GC
    const lawBadge = getOnboardingStepBadgeRect(true, true);
    expect(getOnboardingStepBadgeRect(true, true)).toBe(lawBadge);
    expect(Object.isFrozen(lawBadge)).toBe(true);
    expect(lawBadge.w).toBe(ONBOARDING_STEP_BADGE_WIDTH);
    expect(lawBadge.h).toBe(ONBOARDING_STEP_BADGE_HEIGHT);
    expect(lawBadge.y).toBe(141);
    expect(rectContains(lawBanner, lawBadge)).toBe(true);
    expect(getOnboardingStepBadgeRect(true, false)).toBe(getOnboardingStepBadgeRect(true));
    expect(getOnboardingStepBadgeRect(false, true)).toBe(getOnboardingStepBadgeRect(false));

    // drawOnboardingCue with bossBarActive=true & bossLawBadgeActive=true paints banner & badge strictly inside y=136..166 with 0 earcut
    const ctrl = new OnboardingFlowController({ initialProgress: DEFAULT_ONBOARDING_PROGRESS });
    const aimView = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: true,
      visualTimeMs: 250,
      flashEnabled: true,
      flashIntensity: 1,
    });
    const rec = createStrictRecorder();
    drawOnboardingCue(rec.g, {
      view: aimView,
      bossBarActive: true,
      bossLawBadgeActive: true,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(rec);
    assertInsideViewport(rec);
    const topBandRects = rec.rects.filter((r) => r.y < 200);
    expect(topBandRects).toHaveLength(6); // chassis + 4 border rects + step badge
    for (const r of topBandRects) {
      expect(r.y).toBeGreaterThanOrEqual(136);
      expect(r.y + r.h).toBeLessThanOrEqual(166);
    }

    // deferBanner=true still suppresses Law Badge-shifted banner while preserving mid-highway road_aim chevrons
    const recDeferred = createStrictRecorder();
    drawOnboardingCue(recDeferred.g, {
      view: aimView,
      bossBarActive: true,
      bossLawBadgeActive: true,
      flashEnabled: true,
      flashIntensity: 1,
      deferBanner: true,
    });
    assertCleanRecorder(recDeferred);
    expect(recDeferred.rects.filter((r) => r.y < 200)).toHaveLength(0);
    expect(recDeferred.tris).toHaveLength(2);
  });

  it('BUG-5B: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT cleanly frames #21 cap & vertical bars with zero border overlap and clears AUDIO_PILL (x=382)', () => {
    expect(Object.isFrozen(GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT)).toBe(true);

    const layout = DEFAULT_THROTTLE_CONTROLS_LAYOUT;
    // Exact #21 换档脉涌 geometry from AshtideScene.ts drawBottomBarThrottleControls
    const gearshiftCapBar: TouchRect = {
      x: layout.badge.x,
      y: layout.badge.y - 5.5,
      w: layout.badge.w,
      h: 3,
    };
    const gearshiftVerticalBar: TouchRect = {
      x: layout.up.x + layout.up.w + 2.5,
      y: layout.up.y,
      w: 5,
      h: layout.up.h,
    };
    const audioPill: TouchRect = { x: TOUCH_AUDIO_PILL_LEFT_X, y: 917, w: 42, h: 32 };

    // Outer bounds sit cleanly in bottom bar and strictly left of AUDIO_PILL (x=390, touch left=388)
    expect(GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.y).toBeGreaterThan(TOUCH_BOTTOM_BAR_TOP_Y);
    expect(
      GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.y + GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.h,
    ).toBeLessThanOrEqual(WORLD_HEIGHT);
    expect(
      GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.x + GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.w,
    ).toBeLessThan(TOUCH_AUDIO_PILL_LEFT_X);
    expect(rectsOverlap(GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT, audioPill)).toBe(false);

    // Inner clear interior (inside the 2px drawRectBorder strips) strictly encloses throttle controls AND #21 cap/vertical bars
    const borderThickness = 2;
    const innerClearRect: TouchRect = {
      x: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.x + borderThickness,
      y: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.y + borderThickness,
      w: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.w - borderThickness * 2,
      h: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.h - borderThickness * 2,
    };
    expect(rectContains(innerClearRect, layout.down)).toBe(true);
    expect(rectContains(innerClearRect, layout.badge)).toBe(true);
    expect(rectContains(innerClearRect, layout.up)).toBe(true);
    expect(rectContains(innerClearRect, gearshiftCapBar)).toBe(true);
    expect(rectContains(innerClearRect, gearshiftVerticalBar)).toBe(true);

    // Render Step 2 cue with GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT and assert all 4 emitted border strips have ZERO overlap
    const ctrl = new OnboardingFlowController({
      initialProgress: {
        completed: false,
        aimed: true,
        shiftedThrottle: false,
        pickedCard: false,
      },
    });
    const view = ctrl.getViewState({
      phase: 'combat',
      isTouchMode: false,
      visualTimeMs: 300,
      flashEnabled: true,
      flashIntensity: 1,
    });
    expect(view.cueTarget).toBe('throttle_bar');

    const rec = createStrictRecorder();
    drawOnboardingCue(rec.g, {
      view,
      bossBarActive: false,
      flashEnabled: true,
      flashIntensity: 1,
      throttleHighlightRect: GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT,
      deferBanner: true,
    });
    assertCleanRecorder(rec);
    assertInsideViewport(rec);

    // Exactly 4 border rects + 1 downward indicator triangle
    expect(rec.rects).toHaveLength(4);
    expect(rec.tris).toHaveLength(1);
    for (const strip of rec.rects) {
      expect(rectsOverlap(strip, gearshiftCapBar)).toBe(false);
      expect(rectsOverlap(strip, gearshiftVerticalBar)).toBe(false);
      expect(rectsOverlap(strip, layout.down)).toBe(false);
      expect(rectsOverlap(strip, layout.badge)).toBe(false);
      expect(rectsOverlap(strip, layout.up)).toBe(false);
      expect(rectsOverlap(strip, audioPill)).toBe(false);
    }
  });

  it('Wave-7 BUG-1 & BUG-2: shifted Cool Pad (y=854..896) clears defense-line aim (<=850), COMBAT_A11Y_TOAST_Y, and bottom bar, while #21 highlight clears [M] touch left (>=388) by >=6.25px', () => {
    expect(TOUCH_COOL_PAD_RECT).toEqual({ x: 420, y: 854, w: 106, h: 42 });
    expect(TOUCH_COOL_PAD_RECT.y).toBeGreaterThan(850);
    expect(TOUCH_COOL_PAD_RECT.y).toBeGreaterThan(COMBAT_A11Y_TOAST_Y + 8);
    expect(TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h).toBeLessThan(TOUCH_BOTTOM_BAR_TOP_Y);

    // Centered label Y (854 + 42/2 = 875) sits symmetrically between active top accent bar (859..862) and heat strip (888..892)
    const labelCenterY = TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h * 0.5;
    const recActive = createStrictRecorder();
    drawTouchCoolPad(recActive.g, {
      active: true,
      overheated: false,
      heatRatio: 0.75,
      flashEnabled: true,
      flashIntensity: 1,
    });
    assertCleanRecorder(recActive);
    for (const r of recActive.rects) {
      expect(rectContains(TOUCH_COOL_PAD_RECT, r)).toBe(true);
    }
    const accentBar = recActive.rects.find((r) => r.y === TOUCH_COOL_PAD_RECT.y + 5 && r.h === 3);
    const heatTrough = recActive.rects.find((r) => r.y === TOUCH_COOL_PAD_RECT.y + TOUCH_COOL_PAD_RECT.h - 8 && r.h === 4);
    expect(accentBar).toBeDefined();
    expect(heatTrough).toBeDefined();
    expect(labelCenterY - (accentBar!.y + accentBar!.h)).toBeGreaterThanOrEqual(6);
    expect(heatTrough!.y - labelCenterY).toBeGreaterThanOrEqual(6);

    // #21 Gearshift Surge highlight right edge (381.75) strictly clears [M] touch left (388) by >= 6.25px
    const gsRightX =
      GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.x + GEARSHIFT_SURGE_THROTTLE_HIGHLIGHT_RECT.w;
    const audioTouchLeftX = TOUCH_AUDIO_PILL_LEFT_X - TOUCH_PILL_SLOP_X;
    expect(audioTouchLeftX).toBeGreaterThanOrEqual(388);
    expect(audioTouchLeftX - gsRightX).toBeGreaterThanOrEqual(6.25);
  });
});

// ---------------------------------------------------------------------------
// 6. Pure Module Isolation & Lean Size Guard
// ---------------------------------------------------------------------------

describe('src/game/onboardingTouchRenderer.ts module purity', () => {
  it('stays 100% pure without Phaser, DOM, any, ts-ignore, forbidden terminology, or earcut/strokePath calls', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/game/onboardingTouchRenderer.ts'),
      'utf8',
    );
    const lines = source.split(/\r?\n/);
    expect(lines.length).toBeLessThanOrEqual(340);

    expect(source).not.toMatch(/\bphaser\b/i);
    expect(source).not.toMatch(/\bwindow\b/);
    expect(source).not.toMatch(/\bdocument\b/);
    expect(source).not.toMatch(/\b(?:HTML|Offscreen)?Canvas(?:RenderingContext2D|Element)?\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    expect(source).not.toMatch(/@ts-ignore|@ts-expect-error|eslint-disable/);
    expect(source).not.toMatch(/(?:^|[^a-z])waves?(?:[^a-z]|$)|\bzombies?\b|僵尸/i);
    expect(source).not.toMatch(
      /\.\s*(strokePath|strokeRect|fillCircle|strokeCircle|arc|fillRoundedRect|strokeRoundedRect|fillPath|lineStyle|beginPath|moveTo|lineTo)\s*\(/,
    );
  });
});
