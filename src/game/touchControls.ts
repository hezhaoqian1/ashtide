import {
  DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  type ThrottleControlsLayout,
} from '../render/throttleRedline.ts';
import {
  DEFENSE_LINE_Y,
  ROAD_LEFT,
  ROAD_RIGHT,
  TOP_ENGAGE_Y,
  TURRET_X,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '../sim/constants.ts';

export interface TouchRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface TouchPoint {
  readonly x: number;
  readonly y: number;
}

export interface TouchAimPointOptions {
  readonly offsetY?: number;
}

export interface TouchThrottleHitRects {
  readonly down: TouchRect;
  readonly up: TouchRect;
}

export type TouchPointerRole = 'aim' | 'cool' | 'ui';

export interface TouchPointerDownEvent {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly wasTouch: boolean;
  readonly role: TouchPointerRole;
  readonly nowMs?: number;
}

export interface TouchPointerMoveEvent {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly isDown: boolean;
  readonly wasTouch: boolean;
  readonly nowMs?: number;
}

export interface TouchPointerMoveResult {
  readonly updatedAim: boolean;
  readonly aimX: number;
  readonly aimY: number;
}

export interface MutableTouchPointerMoveResult {
  updatedAim: boolean;
  aimX: number;
  aimY: number;
}

export function createTouchPointerMoveScratch(): MutableTouchPointerMoveResult {
  return { updatedAim: false, aimX: 0, aimY: 0 };
}

export interface TouchAimFingerSnapshot {
  readonly x: number;
  readonly y: number;
  readonly aimX: number;
  readonly aimY: number;
}

export interface MutableTouchAimFingerSnapshot {
  x: number;
  y: number;
  aimX: number;
  aimY: number;
}

export function createTouchAimFingerScratch(): MutableTouchAimFingerSnapshot {
  return { x: 0, y: 0, aimX: 0, aimY: 0 };
}

export interface TouchInputTrackerOptions {
  readonly initialTouchMode?: boolean;
  readonly aimOffsetY?: number;
}

export interface TouchDeviceProbeEnv {
  readonly matchMedia?: ((query: string) => { readonly matches: boolean } | null | undefined) | undefined;
  readonly maxTouchPoints?: number | undefined;
  readonly innerWidth?: number | undefined;
}

/**
 * Right bunker flank hold-to-cool ("按住散热") pad in logical 540x960 coordinates.
 * Clears turretTagLabel (x=318..382) by 38px on the left, DEFENSE_LINE_Y (820) by 34px above,
 * defense-line touch aim (rawY <= 850) by 4px above, BOTTOM_BAR_TOP_Y (906) by 10px below,
 * and WORLD_WIDTH (540) by 14px on the right.
 */
export const TOUCH_COOL_PAD_RECT: TouchRect = Object.freeze({
  x: 420,
  y: 854,
  w: 106,
  h: 42,
});

/** Horizontal touch slop expanding TOUCH_COOL_PAD_RECT by 6px on each side (x=414..532). */
export const TOUCH_COOL_PAD_SLOP_X = 6;
/** Upward touch slop capped at 3px so hit top stays strictly at y=851 (> rawY=850 defense-line aim). */
export const TOUCH_COOL_PAD_SLOP_Y = 3;

/**
 * Expanded touch hit rect for TOUCH_COOL_PAD_RECT ({ x: 420, y: 854, w: 106, h: 42 }) in logical 540x960 coords.
 * Strictly begins at y=851 (matching TOUCH_ARMORY_PILL_HIT_RECT.y) so right-flank defense-line touch aiming
 * (rawY <= 850 -> aimY <= 808) never misfires Cool Pad, while expanding to 118x54 logical px (~85.2x39.0 CSS px
 * on 390x844, bottom y=905 closing the y=901..905 seam while strictly clearing BOTTOM_BAR_TOP_Y = 906).
 */
export const TOUCH_COOL_PAD_HIT_RECT: TouchRect = Object.freeze({
  x: 414,
  y: 851,
  w: 118,
  h: 54,
});

/** Upward finger-clearance offset so the player's thumb never hides targets or damage numbers. */
export const TOUCH_AIM_OFFSET_Y = -42;

/** Generous touch hit slop around HUD controls when touch input is active. */
export const TOUCH_SLOP_PX = 10;

/** Horizontal slop for tightly packed adjacent bottom-bar pills (7px inter-pill gap). */
export const TOUCH_PILL_SLOP_X = 2;

/**
 * Expanded touch hit rect for ARMORY_PILL ({ x: 14, y: 852, w: 94, h: 28 }) in logical 540x960 coords.
 * Shifts cleanly below rawY = 850 (TOUCH_AIM_MAX_Y - TOUCH_AIM_OFFSET_Y = 808 - (-42)) so Lane-1
 * defense-line touch aiming (rawY <= 850) never misfires the Armory pill, while expanding downward
 * to 104x54 logical px (~75.1x39.0 CSS px on 390x844, bottom y=905 closing the y=901..905 seam while
 * strictly clearing BOTTOM_BAR_TOP_Y = 906, DEFENSE_LINE_Y = 820, turret center x=270, and TOUCH_COOL_PAD_RECT).
 */
export const TOUCH_ARMORY_PILL_HIT_RECT: TouchRect = Object.freeze({
  x: 8,
  y: 851,
  w: 104,
  h: 54,
});

/** Vertical touch slop expanding bottom-bar pills from 32 to 48 logical px (~34.7 CSS px on 390x844). */
export const TOUCH_BOTTOM_BAR_PILL_SLOP_Y = 8;

/** Quiet interval (ms) after last touch activity before sustained genuine mouse input exits touchMode. */
export const TOUCH_MODE_MOUSE_EXIT_QUIET_MS = 500;

/** Strict FIFO cap on modal-suppressed pointer IDs so dropped pointerup events never leak memory. */
export const MAX_SUPPRESSED_POINTERS = 16;

/** Max pointer travel distance (logical px) to treat a touch gesture as a card tap rather than a swipe. */
export const TOUCH_UPGRADE_TAP_MAX_MOVE_PX = 28;

/**
 * One-handed horizontal swipe band inside Live Turret Showcase in logical 540x960 coordinates.
 * Spans the full modal width (x=32..508) across the lower personality-copy + 2x2 stat-bar area
 * plus SHOWCASE_ROSTER_STRIP_RECT (y=749..755) & flanking `<`/`>` chevrons (y=550..757,
 * 207 logical px / ~150 CSS px on 390x844): strictly clears SHOWCASE_LANE_RECT (y=214..540)
 * by 10px above, touch-expanded top switchers (y=133..195) by 355px above, and maintains a
 * strict 2 logical px seam guard above TOUCH_SHOWCASE_LAUNCH_HIT_RECT /
 * TOUCH_SHOWCASE_CLOSE_HIT_RECT (y=759..821, rectsOverlap === false; swipe still strictly
 * requires |dx| >= 48 && |dx| >= 1.6 * |dy|, never taps).
 */
export const SHOWCASE_SWIPE_BAND_RECT: TouchRect = Object.freeze({
  x: 32,
  y: 550,
  w: 476,
  h: 207,
});

/** Minimum horizontal travel (logical px; ~34.7 CSS px on 390x844) to confirm a Showcase swipe. */
export const SHOWCASE_SWIPE_MIN_DX_PX = 48;

/** Minimum |dx| / |dy| dominance ratio rejecting vertical and diagonal drags in Showcase. */
export const SHOWCASE_SWIPE_MIN_DOMINANCE_RATIO = 1.6;

export const TOUCH_AIM_MIN_X = ROAD_LEFT - 12;
export const TOUCH_AIM_MAX_X = ROAD_RIGHT + 12;
export const TOUCH_AIM_MIN_Y = TOP_ENGAGE_Y;
export const TOUCH_AIM_MAX_Y = DEFENSE_LINE_Y - 12;

export const TOUCH_AUDIO_PILL_LEFT_X = 390;
export const TOUCH_BOTTOM_BAR_TOP_Y = 906;

const DEFAULT_TOUCH_AIM_X = TURRET_X;
const DEFAULT_TOUCH_AIM_Y = 420;
const TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X = 2;
const TOUCH_THROTTLE_MAX_RIGHT_SLOP_X = 4;
const TOUCH_FALLBACK_MAX_WIDTH = 900;
const EMPTY_RECT: TouchRect = { x: 0, y: 0, w: 0, h: 0 };

function clamp(value: number, min: number, max: number): number {
  if (value <= min) {
    return min;
  }
  return value >= max ? max : value;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function isValidTimestampMs(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0;
}

function isValidRect(rect: TouchRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.w) &&
    Number.isFinite(rect.h) &&
    Number.isFinite(rect.x + rect.w) &&
    Number.isFinite(rect.y + rect.h) &&
    rect.w > 0 &&
    rect.h > 0
  );
}

function pointInRect(px: number, py: number, rect: TouchRect): boolean {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !isValidRect(rect)) {
    return false;
  }
  return px >= rect.x && px <= rect.x + rect.w && py >= rect.y && py <= rect.y + rect.h;
}

/**
 * Detects whether the runtime environment should boot directly into touch mode.
 * Primary coarse-only pointers return true; fine pointers (including hybrid coarse+fine
 * touchscreen laptops) stay in desktop mode. Falls back to narrow touch viewport detection
 * only when matchMedia is absent, throws, or yields an inconclusive result.
 */
export function detectInitialTouchMode(env?: TouchDeviceProbeEnv | null): boolean {
  if (!env) {
    return false;
  }

  if (typeof env.matchMedia === 'function') {
    let coarse: boolean | undefined;
    let fine: boolean | undefined;
    try {
      coarse = env.matchMedia('(pointer: coarse)')?.matches === true;
      fine = env.matchMedia('(pointer: fine)')?.matches === true;
    } catch {
      coarse = undefined;
      fine = undefined;
    }

    if (coarse === true && fine !== true) {
      return true;
    }
    if (fine === true) {
      return false;
    }
  }

  const maxTouch =
    typeof env.maxTouchPoints === 'number' && Number.isFinite(env.maxTouchPoints)
      ? env.maxTouchPoints
      : 0;
  const width =
    typeof env.innerWidth === 'number' && Number.isFinite(env.innerWidth) ? env.innerWidth : 0;

  return maxTouch > 0 && width > 0 && width <= TOUCH_FALLBACK_MAX_WIDTH;
}

/**
 * Computes the logical turret aim coordinate from a raw touch position.
 * Applies vertical finger-clearance offset (default -42px) and clamps strictly
 * inside the highway engagement corridor so aim never flips below the defense line.
 */
export function computeTouchAimPoint(
  rawX: number,
  rawY: number,
  opts?: TouchAimPointOptions,
): TouchPoint {
  const offsetY =
    opts?.offsetY !== undefined && Number.isFinite(opts.offsetY)
      ? opts.offsetY
      : TOUCH_AIM_OFFSET_Y;

  const x = Number.isFinite(rawX)
    ? clamp(rawX, TOUCH_AIM_MIN_X, TOUCH_AIM_MAX_X)
    : DEFAULT_TOUCH_AIM_X;
  const y = Number.isFinite(rawY)
    ? clamp(rawY + offsetY, TOUCH_AIM_MIN_Y, TOUCH_AIM_MAX_Y)
    : DEFAULT_TOUCH_AIM_Y;

  return { x, y };
}

/**
 * Hit-tests a logical point against a rectangle expanded by non-negative slop margins.
 */
export function hitTestRectWithSlop(
  px: number,
  py: number,
  rect: TouchRect,
  slopX: number,
  slopY?: number,
): boolean {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !isValidRect(rect)) {
    return false;
  }
  const sx = Number.isFinite(slopX) ? Math.max(0, slopX) : 0;
  const sy =
    slopY !== undefined ? (Number.isFinite(slopY) ? Math.max(0, slopY) : 0) : sx;
  return (
    px >= rect.x - sx &&
    px <= rect.x + rect.w + sx &&
    py >= rect.y - sy &&
    py <= rect.y + rect.h + sy
  );
}

/**
 * Hit-tests the mobile hold-to-cool pad: uses TOUCH_COOL_PAD_HIT_RECT (414..532, 851..905) in touch mode
 * so right-flank defense-line aiming (rawY <= 850) is never hijacked, and exact TOUCH_COOL_PAD_RECT for mouse.
 */
export function hitTestTouchCoolPad(px: number, py: number, isTouch: boolean): boolean {
  return pointInRect(px, py, isTouch ? TOUCH_COOL_PAD_HIT_RECT : TOUCH_COOL_PAD_RECT);
}

/**
 * Hit-tests the touch-expanded ARMORY_PILL hit target on the left bunker flank.
 */
export function hitTestTouchArmoryPill(x: number, y: number): boolean {
  return pointInRect(x, y, TOUCH_ARMORY_PILL_HIT_RECT);
}

/**
 * Hit-tests horizontally adjacent bottom-bar pills (e.g., [M]/[V]/[B]) with generous vertical slop
 * (default 8px -> 48 logical px = ~34.7 CSS px on 390x844) while reserving a >= 2 logical px
 * inter-pill dead-zone between adjacent pills and resolving overlapping ties by nearest center X.
 * Returns the matched pill index, or -1 if no pill matches.
 */
export function hitTestTouchBottomBarPills(
  x: number,
  y: number,
  pills: readonly TouchRect[],
  slopY: number = TOUCH_BOTTOM_BAR_PILL_SLOP_Y,
): number {
  if (!Number.isFinite(x) || !Number.isFinite(y) || pills.length === 0) {
    return -1;
  }
  const sy = Number.isFinite(slopY) ? clamp(slopY, 0, WORLD_HEIGHT) : 0;

  let bestIndex = -1;
  let bestDistX = Number.POSITIVE_INFINITY;
  let bestCenterX = Number.POSITIVE_INFINITY;
  let bestLeft = Number.POSITIVE_INFINITY;

  for (let i = 0; i < pills.length; i += 1) {
    const pill = pills[i];
    if (pill === undefined || !isValidRect(pill)) {
      continue;
    }
    const top = pill.y - sy;
    const bottom = pill.y + pill.h + sy;
    if (y < top || y > bottom) {
      continue;
    }

    const pillLeft = pill.x;
    const pillRight = pill.x + pill.w;

    let leftGap = Number.POSITIVE_INFINITY;
    let rightGap = Number.POSITIVE_INFINITY;
    for (let j = 0; j < pills.length; j += 1) {
      if (j === i) {
        continue;
      }
      const other = pills[j];
      if (other === undefined || !isValidRect(other)) {
        continue;
      }
      if (other.y + other.h + sy < top || other.y - sy > bottom) {
        continue;
      }
      const otherLeft = other.x;
      const otherRight = other.x + other.w;
      if (otherRight <= pillLeft) {
        const gap = pillLeft - otherRight;
        if (gap < leftGap) {
          leftGap = gap;
        }
      } else if (otherLeft <= pillLeft && otherRight > pillLeft) {
        leftGap = 0;
      }
      if (otherLeft >= pillRight) {
        const gap = otherLeft - pillRight;
        if (gap < rightGap) {
          rightGap = gap;
        }
      } else if (otherLeft < pillRight && otherRight >= pillRight) {
        rightGap = 0;
      }
    }

    const leftSlop =
      leftGap === Number.POSITIVE_INFINITY
        ? TOUCH_PILL_SLOP_X
        : Math.min(
            TOUCH_PILL_SLOP_X,
            Math.max(0, Math.floor((leftGap - TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X) * 0.5)),
          );
    const rightSlop =
      rightGap === Number.POSITIVE_INFINITY
        ? TOUCH_PILL_SLOP_X
        : Math.min(
            TOUCH_PILL_SLOP_X,
            Math.max(0, Math.floor((rightGap - TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X) * 0.5)),
          );

    if (x < pillLeft - leftSlop || x > pillRight + rightSlop) {
      continue;
    }

    const centerX = pillLeft + pill.w * 0.5;
    const distX = Math.abs(x - centerX);
    if (
      distX < bestDistX ||
      (distX === bestDistX &&
        (centerX < bestCenterX || (centerX === bestCenterX && pillLeft < bestLeft)))
    ) {
      bestDistX = distX;
      bestCenterX = centerX;
      bestLeft = pillLeft;
      bestIndex = i;
    }
  }

  return bestIndex;
}

/**
 * Returns true when logical Y lies inside the bottom HUD bar band (y >= 906) so missed touches
 * on bottom-bar gaps are captured as 'ui' and never snap turret aim downward.
 */
export function isInBottomBarBand(y: number): boolean {
  return Number.isFinite(y) && y >= TOUCH_BOTTOM_BAR_TOP_Y;
}

/**
 * Computes exact or touch-expanded hit rectangles for the bottom-bar throttle [-] and [+] buttons.
 * In touch mode, expands hit zones generously while guaranteeing strict non-overlap and >= 2px
 * horizontal dead-zone clearance from `layout.badge` (when valid), between `down` and `up`, and
 * from the adjacent audio pill (default x=390; right slop capped at 4px -> right edge <= 376).
 */
export function getTouchThrottleHitRects(
  layout: ThrottleControlsLayout = DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  isTouch = false,
  rightGuardX: number = TOUCH_AUDIO_PILL_LEFT_X,
): TouchThrottleHitRects {
  const downValid = isValidRect(layout.down);
  const upValid = isValidRect(layout.up);

  if (!isTouch) {
    return {
      down: downValid ? layout.down : EMPTY_RECT,
      up: upValid ? layout.up : EMPTY_RECT,
    };
  }

  let innerSlop = TOUCH_SLOP_PX;
  if (downValid && upValid) {
    const innerGap = Math.max(0, layout.up.x - (layout.down.x + layout.down.w));
    innerSlop = innerGap >= 2 ? Math.min(TOUCH_SLOP_PX, Math.floor(innerGap * 0.5) - 1) : 0;
  }

  const badgeValid = isValidRect(layout.badge);
  let downInnerSlop = innerSlop;
  let upInnerSlop = innerSlop;
  if (badgeValid) {
    if (downValid && layout.badge.x + layout.badge.w > layout.down.x) {
      const downToBadgeGap = layout.badge.x - (layout.down.x + layout.down.w);
      downInnerSlop = Math.min(
        downInnerSlop,
        Math.max(0, downToBadgeGap - TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X),
      );
    }
    if (upValid && layout.badge.x < layout.up.x + layout.up.w) {
      const badgeToUpGap = layout.up.x - (layout.badge.x + layout.badge.w);
      upInnerSlop = Math.min(
        upInnerSlop,
        Math.max(0, badgeToUpGap - TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X),
      );
    }
  }

  let downRect: TouchRect = EMPTY_RECT;
  if (downValid) {
    const left = Math.max(0, layout.down.x - TOUCH_SLOP_PX);
    const right = Math.min(WORLD_WIDTH, layout.down.x + layout.down.w + downInnerSlop);
    const top = Math.max(0, layout.down.y - TOUCH_SLOP_PX);
    const bottom = Math.min(WORLD_HEIGHT, layout.down.y + layout.down.h + TOUCH_SLOP_PX);
    downRect = {
      x: left,
      y: top,
      w: Math.max(0, right - left),
      h: Math.max(0, bottom - top),
    };
  }

  let upRect: TouchRect = EMPTY_RECT;
  if (upValid) {
    const upRawRight = layout.up.x + layout.up.w;
    let rightSlop = TOUCH_SLOP_PX;
    if (Number.isNaN(rightGuardX)) {
      rightSlop = Math.min(TOUCH_SLOP_PX, TOUCH_THROTTLE_MAX_RIGHT_SLOP_X);
    } else if (rightGuardX === Number.NEGATIVE_INFINITY) {
      rightSlop = 0;
    } else if (Number.isFinite(rightGuardX)) {
      if (upRawRight >= rightGuardX) {
        rightSlop = 0;
      } else {
        const rightGap = rightGuardX - upRawRight;
        rightSlop =
          rightGap >= 2
            ? Math.min(TOUCH_THROTTLE_MAX_RIGHT_SLOP_X, Math.floor(rightGap * 0.5) - 1)
            : 0;
      }
    }
    const left = Math.max(0, layout.up.x - upInnerSlop);
    const right = Math.min(WORLD_WIDTH, upRawRight + rightSlop);
    const top = Math.max(0, layout.up.y - TOUCH_SLOP_PX);
    const bottom = Math.min(WORLD_HEIGHT, layout.up.y + layout.up.h + TOUCH_SLOP_PX);
    upRect = {
      x: left,
      y: top,
      w: Math.max(0, right - left),
      h: Math.max(0, bottom - top),
    };
  }

  return { down: downRect, up: upRect };
}

/**
 * Hit-tests the throttle [-] / [+] buttons using exact rects for mouse (`isTouch = false`)
 * and expanded non-overlapping touch zones when `isTouch = true`.
 */
export function hitTestTouchThrottleControl(
  px: number,
  py: number,
  layout: ThrottleControlsLayout = DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  isTouch = false,
  rightGuardX: number = TOUCH_AUDIO_PILL_LEFT_X,
): 'down' | 'up' | null {
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    return null;
  }
  const rects = getTouchThrottleHitRects(layout, isTouch, rightGuardX);
  if (pointInRect(px, py, rects.down)) {
    return 'down';
  }
  if (pointInRect(px, py, rects.up)) {
    return 'up';
  }
  return null;
}

/**
 * Computes the exact or touch-expanded hit rectangle for the bottom-bar center throttle tier badge.
 * In touch mode, expands vertically by TOUCH_SLOP_PX (matching [-] / [+]) while preserving the full
 * visible badge width when flanked by >= 2px visual gaps and enforcing strict >= 2px horizontal
 * dead-zone clearance from getTouchThrottleHitRects(layout, true, rightGuardX).
 */
export function getTouchThrottleBadgeHitRect(
  layout: ThrottleControlsLayout = DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  isTouch = false,
  rightGuardX: number = TOUCH_AUDIO_PILL_LEFT_X,
): TouchRect {
  if (!isValidRect(layout.badge)) {
    return EMPTY_RECT;
  }
  if (!isTouch) {
    return layout.badge;
  }

  const throttleRects = getTouchThrottleHitRects(layout, true, rightGuardX);
  const rawLeft = isValidRect(throttleRects.down)
    ? Math.max(
        layout.badge.x,
        throttleRects.down.x + throttleRects.down.w + TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X,
      )
    : layout.badge.x;
  const rawRight = isValidRect(throttleRects.up)
    ? Math.min(
        layout.badge.x + layout.badge.w,
        throttleRects.up.x - TOUCH_BOTTOM_BAR_PILL_MIN_DEADZONE_X,
      )
    : layout.badge.x + layout.badge.w;

  const left = Math.max(0, rawLeft);
  const right = Math.min(WORLD_WIDTH, rawRight);
  const top = Math.max(0, layout.badge.y - TOUCH_SLOP_PX);
  const bottom = Math.min(WORLD_HEIGHT, layout.badge.y + layout.badge.h + TOUCH_SLOP_PX);
  if (right <= left || bottom <= top) {
    return EMPTY_RECT;
  }

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  };
}

/**
 * Hit-tests the center throttle tier badge using exact layout.badge for mouse (`isTouch = false`)
 * and the dead-zone-guarded expanded touch rect when `isTouch = true`.
 */
export function hitTestTouchThrottleBadge(
  px: number,
  py: number,
  layout: ThrottleControlsLayout = DEFAULT_THROTTLE_CONTROLS_LAYOUT,
  isTouch = false,
  rightGuardX: number = TOUCH_AUDIO_PILL_LEFT_X,
): boolean {
  if (!Number.isFinite(px) || !Number.isFinite(py)) {
    return false;
  }
  return pointInRect(px, py, getTouchThrottleBadgeHitRect(layout, isTouch, rightGuardX));
}

/**
 * Computes the 4-tier one-tap cycle delta for the bottom-bar center throttle badge:
 * 0 (省热) -> 1 (标准) -> 2 (急射) -> 3 (超频) -> 0 (省热).
 * Non-finite inputs sanitize to default tier 1 (标准) and return +1 (标准 -> 急射).
 */
export function computeThrottleCycleDelta(currentTier: number): -3 | 1 {
  if (!Number.isFinite(currentTier)) {
    return 1;
  }
  const tier = Math.trunc(currentTier);
  return tier >= 3 ? -3 : 1;
}

/**
 * Returns true if pointer travel between down and up stays within the tap threshold
 * so accidental swipes do not confirm upgrade cards on touch screens.
 */
export function isTouchTapWithinThreshold(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  maxMovePx: number = TOUCH_UPGRADE_TAP_MAX_MOVE_PX,
): boolean {
  if (
    !Number.isFinite(startX) ||
    !Number.isFinite(startY) ||
    !Number.isFinite(endX) ||
    !Number.isFinite(endY)
  ) {
    return false;
  }
  const threshold = Number.isFinite(maxMovePx) ? Math.max(0, maxMovePx) : TOUCH_UPGRADE_TAP_MAX_MOVE_PX;
  return Math.hypot(endX - startX, endY - startY) <= threshold;
}

/**
 * Hit-tests the lower one-handed horizontal swipe band inside Live Turret Showcase.
 */
export function hitTestTouchShowcaseSwipeBand(px: number, py: number): boolean {
  return pointInRect(px, py, SHOWCASE_SWIPE_BAND_RECT);
}

/**
 * Resolves a completed horizontal swipe delta inside Live Turret Showcase:
 * returns `1` (next turret) on left swipe (`dx < 0`), `-1` (prev turret) on right swipe (`dx > 0`),
 * or `0` when non-finite, below `SHOWCASE_SWIPE_MIN_DX_PX`, or failing `1.6x` horizontal dominance.
 */
export function resolveShowcaseHorizontalSwipe(dx: number, dy: number): -1 | 0 | 1 {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return 0;
  }
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  if (
    absDx < SHOWCASE_SWIPE_MIN_DX_PX ||
    absDx < absDy * SHOWCASE_SWIPE_MIN_DOMINANCE_RATIO
  ) {
    return 0;
  }
  return dx < 0 ? 1 : -1;
}

interface SecondaryAimPointerState {
  pointerId: number;
  x: number;
  y: number;
  wasTouch: boolean;
}

/**
 * Pure multi-pointer state machine for mobile touch and hybrid mouse input.
 * Tracks aiming finger, hold-to-cool finger, and HUD/UI pill taps independently by `pointerId`
 * so tapping throttle controls or holding the cool pad never interrupts active aiming.
 */
export class TouchInputTracker {
  private touchMode: boolean;
  private readonly aimOffsetY: number;

  private activeAimPointerId: number | null = null;
  private aimPointerWasTouch = false;
  private hasActiveAimFinger = false;

  private readonly secondaryAimPointers: SecondaryAimPointerState[] = [];
  private readonly coolPointerIds = new Set<number>();
  private readonly uiCapturedPointerIds = new Set<number>();
  private readonly suppressedPointerIds = new Map<number, boolean>();
  private readonly activeTouchPointerIds = new Set<number>();

  private lastTouchActivityMs: number | null = null;
  private touchSeenWithoutTimestamp = false;

  private lastRawAimX = DEFAULT_TOUCH_AIM_X;
  private lastRawAimY = DEFAULT_TOUCH_AIM_Y;
  private lastAimX = DEFAULT_TOUCH_AIM_X;
  private lastAimY = DEFAULT_TOUCH_AIM_Y;

  constructor(options?: TouchInputTrackerOptions) {
    this.touchMode = Boolean(options?.initialTouchMode);
    this.touchSeenWithoutTimestamp = this.touchMode;
    this.aimOffsetY =
      options?.aimOffsetY !== undefined && Number.isFinite(options.aimOffsetY)
        ? options.aimOffsetY
        : TOUCH_AIM_OFFSET_Y;
  }

  isTouchModeActive(): boolean {
    return this.touchMode;
  }

  hasActiveTouchPointer(): boolean {
    return this.activeTouchPointerIds.size > 0;
  }

  /** Records the timestamp (ms) of the latest touch activity for hybrid mouse-exit arbitration. */
  recordTouchActivity(nowMs: number): void {
    if (!isValidTimestampMs(nowMs)) {
      return;
    }
    const normalized = normalizeZero(nowMs);
    if (this.lastTouchActivityMs === null || normalized > this.lastTouchActivityMs) {
      this.lastTouchActivityMs = normalized;
    }
    this.touchSeenWithoutTimestamp = false;
  }

  /**
   * Exits sticky touchMode back to desktop mouse mode when no touch finger is currently active
   * and at least `minQuietMs` (default 500ms) have elapsed since the latest touch activity.
   * Returns true if touchMode transitioned from true -> false.
   */
  exitTouchModeOnMouse(
    nowMs: number,
    minQuietMs: number = TOUCH_MODE_MOUSE_EXIT_QUIET_MS,
  ): boolean {
    if (!this.touchMode || !isValidTimestampMs(nowMs) || !Number.isFinite(minQuietMs)) {
      return false;
    }
    if (this.hasActiveTouchPointer() || this.isCoolPadHeld() || this.isAimTouchActive()) {
      return false;
    }
    const normalizedNow = normalizeZero(nowMs);
    const quietMs = Math.max(0, minQuietMs);

    if (this.touchSeenWithoutTimestamp) {
      this.recordTouchActivity(normalizedNow);
      if (quietMs > 0) {
        return false;
      }
    }

    if (this.lastTouchActivityMs !== null && normalizedNow - this.lastTouchActivityMs < quietMs) {
      return false;
    }

    this.touchMode = false;
    for (const [id, wasTouch] of this.suppressedPointerIds) {
      if (wasTouch) {
        this.suppressedPointerIds.delete(id);
      }
    }
    return true;
  }

  getAimPointerId(): number | null {
    return this.activeAimPointerId;
  }

  getCoolPointerId(): number | null {
    for (const id of this.coolPointerIds) {
      return id;
    }
    return null;
  }

  isAimTouchActive(): boolean {
    return this.activeAimPointerId !== null && this.aimPointerWasTouch;
  }

  isAimPointerActive(): boolean {
    return this.activeAimPointerId !== null;
  }

  isCoolPadHeld(): boolean {
    return this.coolPointerIds.size > 0;
  }

  isUiPointerCaptured(pointerId: number): boolean {
    return this.uiCapturedPointerIds.has(pointerId);
  }

  isPointerSuppressed(pointerId: number): boolean {
    return this.suppressedPointerIds.has(pointerId);
  }

  /**
   * Returns true iff `pointerId` is currently tracked with verified `wasTouch: true` provenance
   * (active primary/secondary aim, any Cool Pad finger, touch-originated UI capture, or touch-originated
   * modal-suppressed finger). Never matches desktop mouse pointers even if a concurrent touch enters touchMode.
   */
  isTouchPointerTracked(pointerId: number): boolean {
    if (!Number.isFinite(pointerId)) {
      return false;
    }
    const normalizedId = normalizeZero(pointerId);
    return (
      this.activeTouchPointerIds.has(normalizedId) ||
      this.suppressedPointerIds.get(normalizedId) === true
    );
  }

  getLastAimPoint(): TouchPoint {
    return { x: this.lastAimX, y: this.lastAimY };
  }

  getActiveAimFinger(out?: MutableTouchAimFingerSnapshot): TouchAimFingerSnapshot | null {
    if (this.activeAimPointerId === null || !this.aimPointerWasTouch || !this.hasActiveAimFinger) {
      return null;
    }
    if (out !== undefined) {
      out.x = this.lastRawAimX;
      out.y = this.lastRawAimY;
      out.aimX = this.lastAimX;
      out.aimY = this.lastAimY;
      return out;
    }
    return {
      x: this.lastRawAimX,
      y: this.lastRawAimY,
      aimX: this.lastAimX,
      aimY: this.lastAimY,
    };
  }

  onPointerDown(ev: TouchPointerDownEvent): void {
    if (!Number.isFinite(ev.pointerId)) {
      return;
    }
    const pointerId = normalizeZero(ev.pointerId);
    // A fresh pointerdown for an ID means it was lifted and newly pressed.
    const wasSuppressedTouch = this.suppressedPointerIds.get(pointerId) === true;
    this.suppressedPointerIds.delete(pointerId);

    if (ev.wasTouch) {
      this.touchMode = true;
      this.activeTouchPointerIds.add(pointerId);
      if (isValidTimestampMs(ev.nowMs)) {
        this.recordTouchActivity(ev.nowMs);
      } else {
        this.touchSeenWithoutTimestamp = true;
      }
    } else {
      const wasActiveTouch = this.activeTouchPointerIds.delete(pointerId);
      if (wasActiveTouch || wasSuppressedTouch) {
        if (isValidTimestampMs(ev.nowMs)) {
          this.recordTouchActivity(ev.nowMs);
        } else {
          this.touchSeenWithoutTimestamp = true;
        }
      }
    }

    // Clear any stale role previously associated with this same pointerId.
    if (this.activeAimPointerId === pointerId) {
      if (ev.role !== 'aim') {
        this.promoteSecondaryAimOrClear();
      } else {
        this.activeAimPointerId = null;
        this.aimPointerWasTouch = false;
        this.hasActiveAimFinger = false;
      }
    }
    this.removeSecondaryAim(pointerId);
    this.coolPointerIds.delete(pointerId);
    this.uiCapturedPointerIds.delete(pointerId);

    if (!ev.wasTouch && ev.role !== 'cool' && this.touchMode && isValidTimestampMs(ev.nowMs)) {
      this.exitTouchModeOnMouse(ev.nowMs);
    }

    if (ev.role === 'ui') {
      this.uiCapturedPointerIds.add(pointerId);
      return;
    }

    if (ev.role === 'cool') {
      this.coolPointerIds.add(pointerId);
      return;
    }

    // Role === 'aim': keep existing primary aiming finger if another finger is already aiming,
    // but still track the secondary held pointer so hand-off and modal suppression work cleanly.
    if (this.activeAimPointerId !== null) {
      this.secondaryAimPointers.push({
        pointerId,
        x: ev.x,
        y: ev.y,
        wasTouch: ev.wasTouch,
      });
      return;
    }

    this.activeAimPointerId = pointerId;
    this.aimPointerWasTouch = ev.wasTouch;
    this.updateAimCoords(ev.x, ev.y, ev.wasTouch);
    this.hasActiveAimFinger = ev.wasTouch;
  }

  onPointerMove(
    ev: TouchPointerMoveEvent,
    out?: MutableTouchPointerMoveResult,
  ): TouchPointerMoveResult {
    if (!Number.isFinite(ev.pointerId)) {
      return this.writeMoveResult(false, out);
    }
    const pointerId = normalizeZero(ev.pointerId);
    if (ev.wasTouch) {
      this.touchMode = true;
      if (ev.isDown) {
        if (this.isTrackedPointer(pointerId)) {
          this.activeTouchPointerIds.add(pointerId);
        }
      } else {
        this.activeTouchPointerIds.delete(pointerId);
      }
      if (isValidTimestampMs(ev.nowMs)) {
        this.recordTouchActivity(ev.nowMs);
      } else {
        this.touchSeenWithoutTimestamp = true;
      }
    } else if (!ev.isDown) {
      const wasActiveTouch = this.activeTouchPointerIds.delete(pointerId);
      if (wasActiveTouch) {
        if (isValidTimestampMs(ev.nowMs)) {
          this.recordTouchActivity(ev.nowMs);
        } else {
          this.touchSeenWithoutTimestamp = true;
        }
      }
    }

    if (this.uiCapturedPointerIds.has(pointerId)) {
      if (!ev.isDown) {
        this.uiCapturedPointerIds.delete(pointerId);
      }
      return this.writeMoveResult(false, out);
    }

    if (this.coolPointerIds.has(pointerId)) {
      if (!ev.isDown) {
        this.coolPointerIds.delete(pointerId);
      } else if (
        Number.isFinite(ev.x) &&
        Number.isFinite(ev.y) &&
        !hitTestRectWithSlop(ev.x, ev.y, TOUCH_COOL_PAD_HIT_RECT, TOUCH_UPGRADE_TAP_MAX_MOVE_PX)
      ) {
        this.coolPointerIds.delete(pointerId);
        this.uiCapturedPointerIds.add(pointerId);
      }
      return this.writeMoveResult(false, out);
    }

    const secondaryIdx = this.findSecondaryAimIndex(pointerId);
    if (secondaryIdx !== -1) {
      if (!ev.isDown) {
        this.secondaryAimPointers.splice(secondaryIdx, 1);
      } else {
        const secondaryAim = this.secondaryAimPointers[secondaryIdx]!;
        if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
          secondaryAim.x = ev.x;
          secondaryAim.y = ev.y;
        }
        if (ev.wasTouch) {
          secondaryAim.wasTouch = true;
        }
      }
      return this.writeMoveResult(false, out);
    }

    if (this.suppressedPointerIds.has(pointerId)) {
      if (!ev.isDown) {
        const wasSuppressedTouch = this.suppressedPointerIds.get(pointerId) === true;
        this.suppressedPointerIds.delete(pointerId);
        if (wasSuppressedTouch && !ev.wasTouch) {
          if (isValidTimestampMs(ev.nowMs)) {
            this.recordTouchActivity(ev.nowMs);
          } else {
            this.touchSeenWithoutTimestamp = true;
          }
        }
      }
      return this.writeMoveResult(false, out);
    }

    if (this.activeAimPointerId === pointerId) {
      if (!ev.isDown) {
        const promotedWithCoords = this.promoteSecondaryAimOrClear();
        return this.writeMoveResult(promotedWithCoords, out);
      }
      if (!Number.isFinite(ev.x) || !Number.isFinite(ev.y)) {
        return this.writeMoveResult(false, out);
      }
      if (ev.wasTouch && !this.aimPointerWasTouch) {
        this.aimPointerWasTouch = true;
      }
      const useTouchOffset = this.aimPointerWasTouch;
      this.updateAimCoords(ev.x, ev.y, useTouchOffset);
      this.hasActiveAimFinger = useTouchOffset;
      return this.writeMoveResult(true, out);
    }

    // Desktop hover aiming when no aim pointer is held. Sustained timestamped mouse hover exits
    // sticky touchMode cleanly after the quiet interval without flickering on emulated mouse events.
    if (
      this.activeAimPointerId === null &&
      !ev.wasTouch &&
      !ev.isDown &&
      Number.isFinite(ev.x) &&
      Number.isFinite(ev.y)
    ) {
      if (this.touchMode && isValidTimestampMs(ev.nowMs)) {
        this.exitTouchModeOnMouse(ev.nowMs);
      }
      if (!this.touchMode) {
        const hoverX = normalizeZero(ev.x);
        const hoverY = normalizeZero(ev.y);
        this.lastRawAimX = hoverX;
        this.lastRawAimY = hoverY;
        this.lastAimX = hoverX;
        this.lastAimY = hoverY;
        return this.writeMoveResult(true, out);
      }
    }

    return this.writeMoveResult(false, out);
  }

  onPointerUp(pointerId: number, nowMs?: number): void {
    if (!Number.isFinite(pointerId)) {
      return;
    }
    const normalizedId = normalizeZero(pointerId);
    const wasActiveTouch = this.activeTouchPointerIds.delete(normalizedId);
    const wasSuppressedTouch = this.suppressedPointerIds.get(normalizedId) === true;
    this.suppressedPointerIds.delete(normalizedId);
    if (wasActiveTouch || wasSuppressedTouch) {
      if (isValidTimestampMs(nowMs)) {
        this.recordTouchActivity(nowMs);
      } else {
        this.touchSeenWithoutTimestamp = true;
      }
    }
    this.removeSecondaryAim(normalizedId);
    this.uiCapturedPointerIds.delete(normalizedId);
    this.coolPointerIds.delete(normalizedId);

    if (this.activeAimPointerId === normalizedId) {
      this.promoteSecondaryAimOrClear();
    }
  }

  onPointerCancel(pointerId: number, nowMs?: number): void {
    this.onPointerUp(pointerId, nowMs);
  }

  /**
   * Transitions cleanly into a modal phase (upgrade / armory / settlement):
   * any pointer already held down from combat is marked suppressed until lifted and
   * newly pressed, preventing accidental card/CTA triggers. Removes moved pointers from
   * `activeTouchPointerIds` and enforces a strict FIFO cap (`MAX_SUPPRESSED_POINTERS`)
   * so dropped `pointerup` events never leak or lock out mouse exit. Preserves `isTouchModeActive()`.
   */
  beginModalSession(nowMs?: number): void {
    let suppressedTouch = this.activeTouchPointerIds.size > 0;
    if (this.activeAimPointerId !== null) {
      const aimWasTouch =
        this.aimPointerWasTouch || this.activeTouchPointerIds.has(this.activeAimPointerId);
      if (aimWasTouch) {
        suppressedTouch = true;
      }
      this.suppressPointer(this.activeAimPointerId, aimWasTouch);
    }
    for (let i = 0; i < this.secondaryAimPointers.length; i += 1) {
      const secondary = this.secondaryAimPointers[i]!;
      const secondaryWasTouch =
        secondary.wasTouch || this.activeTouchPointerIds.has(secondary.pointerId);
      if (secondaryWasTouch) {
        suppressedTouch = true;
      }
      this.suppressPointer(secondary.pointerId, secondaryWasTouch);
    }
    for (const id of this.coolPointerIds) {
      this.suppressPointer(id, this.activeTouchPointerIds.has(id));
    }
    for (const id of this.uiCapturedPointerIds) {
      this.suppressPointer(id, this.activeTouchPointerIds.has(id));
    }
    this.activeAimPointerId = null;
    this.aimPointerWasTouch = false;
    this.hasActiveAimFinger = false;
    this.secondaryAimPointers.length = 0;
    this.coolPointerIds.clear();
    this.uiCapturedPointerIds.clear();
    this.activeTouchPointerIds.clear();
    if (suppressedTouch) {
      if (isValidTimestampMs(nowMs)) {
        this.recordTouchActivity(nowMs);
      } else {
        this.touchSeenWithoutTimestamp = true;
      }
    }
  }

  /**
   * Clears all held pointers (for focus loss, visibility change, or reset)
   * while preserving `isTouchModeActive()`.
   */
  resetAllPointers(): void {
    this.activeAimPointerId = null;
    this.aimPointerWasTouch = false;
    this.hasActiveAimFinger = false;
    this.secondaryAimPointers.length = 0;
    this.coolPointerIds.clear();
    this.uiCapturedPointerIds.clear();
    this.suppressedPointerIds.clear();
    this.activeTouchPointerIds.clear();
  }

  /**
   * Clears ONLY touch-originated pointers (aim, secondary aim, cool pad, UI capture,
   * and touch-originated modal-suppressed pointers) while strictly preserving any live
   * desktop mouse pointers and `isTouchModeActive()`.
   */
  resetTouchPointers(nowMs?: number): void {
    let clearedAnyTouch = this.activeTouchPointerIds.size > 0;
    for (const id of this.activeTouchPointerIds) {
      this.coolPointerIds.delete(id);
      this.uiCapturedPointerIds.delete(id);
    }
    for (let i = this.secondaryAimPointers.length - 1; i >= 0; i -= 1) {
      const entry = this.secondaryAimPointers[i]!;
      if (entry.wasTouch || this.activeTouchPointerIds.has(entry.pointerId)) {
        this.secondaryAimPointers.splice(i, 1);
        clearedAnyTouch = true;
      }
    }
    for (const [id, wasTouch] of this.suppressedPointerIds) {
      if (wasTouch) {
        this.suppressedPointerIds.delete(id);
        clearedAnyTouch = true;
      }
    }
    if (
      this.activeAimPointerId !== null &&
      (this.aimPointerWasTouch || this.activeTouchPointerIds.has(this.activeAimPointerId))
    ) {
      this.promoteSecondaryAimOrClear();
      clearedAnyTouch = true;
    }
    this.activeTouchPointerIds.clear();
    if (clearedAnyTouch) {
      if (isValidTimestampMs(nowMs)) {
        this.recordTouchActivity(nowMs);
      } else {
        this.touchSeenWithoutTimestamp = true;
      }
    }
  }

  private suppressPointer(pointerId: number, wasTouch: boolean): void {
    this.activeTouchPointerIds.delete(pointerId);
    if (this.suppressedPointerIds.has(pointerId)) {
      this.suppressedPointerIds.delete(pointerId);
    } else {
      while (this.suppressedPointerIds.size >= MAX_SUPPRESSED_POINTERS) {
        const oldest = this.suppressedPointerIds.keys().next();
        if (oldest.done) {
          break;
        }
        this.suppressedPointerIds.delete(oldest.value);
      }
    }
    this.suppressedPointerIds.set(pointerId, wasTouch);
  }

  private isTrackedPointer(pointerId: number): boolean {
    return (
      this.activeAimPointerId === pointerId ||
      this.coolPointerIds.has(pointerId) ||
      this.uiCapturedPointerIds.has(pointerId) ||
      this.findSecondaryAimIndex(pointerId) !== -1
    );
  }

  private findSecondaryAimIndex(pointerId: number): number {
    for (let i = 0; i < this.secondaryAimPointers.length; i += 1) {
      if (this.secondaryAimPointers[i]!.pointerId === pointerId) {
        return i;
      }
    }
    return -1;
  }

  private removeSecondaryAim(pointerId: number): void {
    const idx = this.findSecondaryAimIndex(pointerId);
    if (idx !== -1) {
      this.secondaryAimPointers.splice(idx, 1);
    }
  }

  private promoteSecondaryAimOrClear(): boolean {
    this.activeAimPointerId = null;
    if (this.secondaryAimPointers.length > 0) {
      const promoted = this.secondaryAimPointers.shift()!;
      this.activeAimPointerId = promoted.pointerId;
      this.aimPointerWasTouch = promoted.wasTouch;
      this.updateAimCoords(promoted.x, promoted.y, promoted.wasTouch);
      this.hasActiveAimFinger = promoted.wasTouch;
      return (
        promoted.wasTouch ||
        (Number.isFinite(promoted.x) && Number.isFinite(promoted.y))
      );
    }
    this.aimPointerWasTouch = false;
    this.hasActiveAimFinger = false;
    return false;
  }

  private writeMoveResult(
    updatedAim: boolean,
    out?: MutableTouchPointerMoveResult,
  ): TouchPointerMoveResult {
    if (out !== undefined) {
      out.updatedAim = updatedAim;
      out.aimX = this.lastAimX;
      out.aimY = this.lastAimY;
      return out;
    }
    return { updatedAim, aimX: this.lastAimX, aimY: this.lastAimY };
  }

  private updateAimCoords(rawX: number, rawY: number, useTouchOffset: boolean): void {
    if (useTouchOffset) {
      const finiteX = Number.isFinite(rawX);
      const finiteY = Number.isFinite(rawY);
      const aimX = finiteX
        ? clamp(rawX, TOUCH_AIM_MIN_X, TOUCH_AIM_MAX_X)
        : DEFAULT_TOUCH_AIM_X;
      const aimY = finiteY
        ? clamp(rawY + this.aimOffsetY, TOUCH_AIM_MIN_Y, TOUCH_AIM_MAX_Y)
        : DEFAULT_TOUCH_AIM_Y;
      this.lastAimX = aimX;
      this.lastAimY = aimY;
      this.lastRawAimX = finiteX ? clamp(rawX, 0, WORLD_WIDTH) : aimX;
      this.lastRawAimY = finiteY ? clamp(rawY, 0, WORLD_HEIGHT) : aimY;
      return;
    }
    if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
      const normalizedX = normalizeZero(rawX);
      const normalizedY = normalizeZero(rawY);
      this.lastRawAimX = normalizedX;
      this.lastAimX = normalizedX;
      this.lastRawAimY = normalizedY;
      this.lastAimY = normalizedY;
    }
  }
}
