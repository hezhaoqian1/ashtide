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
}

export interface TouchPointerMoveEvent {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly isDown: boolean;
  readonly wasTouch: boolean;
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

/**
 * Right bunker flank hold-to-cool ("按住散热") pad in logical 540x960 coordinates.
 * Clears turretTagLabel (x=318..382) by 38px on the left, DEFENSE_LINE_Y (820) by 26px above,
 * BOTTOM_BAR_TOP_Y (906) by 14px below, and WORLD_WIDTH (540) by 14px on the right.
 */
export const TOUCH_COOL_PAD_RECT: TouchRect = {
  x: 420,
  y: 846,
  w: 106,
  h: 46,
};

/**
 * Touch slop expanding TOUCH_COOL_PAD_RECT to 118x60 logical px (~85x43 CSS px on 390x844,
 * strictly >= 42 CSS px tall) while clearing turretTagLabel, DEFENSE_LINE_Y, and BOTTOM_BAR_TOP_Y.
 */
export const TOUCH_COOL_PAD_SLOP_X = 6;
export const TOUCH_COOL_PAD_SLOP_Y = 7;

/** Upward finger-clearance offset so the player's thumb never hides targets or damage numbers. */
export const TOUCH_AIM_OFFSET_Y = -42;

/** Generous touch hit slop around HUD controls when touch input is active. */
export const TOUCH_SLOP_PX = 10;

/** Horizontal slop for tightly packed adjacent bottom-bar pills (6px inter-pill gap). */
export const TOUCH_PILL_SLOP_X = 2;

/** Max pointer travel distance (logical px) to treat a touch gesture as a card tap rather than a swipe. */
export const TOUCH_UPGRADE_TAP_MAX_MOVE_PX = 28;

export const TOUCH_AIM_MIN_X = ROAD_LEFT - 12;
export const TOUCH_AIM_MAX_X = ROAD_RIGHT + 12;
export const TOUCH_AIM_MIN_Y = TOP_ENGAGE_Y;
export const TOUCH_AIM_MAX_Y = DEFENSE_LINE_Y - 12;

export const TOUCH_AUDIO_PILL_LEFT_X = 382;
export const TOUCH_BOTTOM_BAR_TOP_Y = 906;

const DEFAULT_TOUCH_AIM_X = TURRET_X;
const DEFAULT_TOUCH_AIM_Y = 420;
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

function isValidRect(rect: TouchRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.w) &&
    Number.isFinite(rect.h) &&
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
 * Hit-tests the mobile hold-to-cool pad, expanding to 118x60 logical px (>= 42 CSS px tall on 390x844) in touch mode.
 */
export function hitTestTouchCoolPad(px: number, py: number, isTouch: boolean): boolean {
  if (!isTouch) {
    return hitTestRectWithSlop(px, py, TOUCH_COOL_PAD_RECT, 0, 0);
  }
  return hitTestRectWithSlop(
    px,
    py,
    TOUCH_COOL_PAD_RECT,
    TOUCH_COOL_PAD_SLOP_X,
    TOUCH_COOL_PAD_SLOP_Y,
  );
}

/**
 * Computes exact or touch-expanded hit rectangles for the bottom-bar throttle [-] and [+] buttons.
 * In touch mode, expands hit zones generously while guaranteeing strict non-overlap between
 * `down`, `up`, and the adjacent audio pill (default x=382).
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

  let downRect: TouchRect = EMPTY_RECT;
  if (downValid) {
    const left = Math.max(0, layout.down.x - TOUCH_SLOP_PX);
    const right = Math.min(WORLD_WIDTH, layout.down.x + layout.down.w + innerSlop);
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
    if (Number.isFinite(rightGuardX)) {
      if (upRawRight >= rightGuardX) {
        rightSlop = 0;
      } else {
        const rightGap = rightGuardX - upRawRight;
        rightSlop = rightGap >= 2 ? Math.min(TOUCH_SLOP_PX, Math.floor(rightGap * 0.5) - 1) : 0;
      }
    }
    const left = Math.max(0, layout.up.x - innerSlop);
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
  private readonly suppressedPointerIds = new Set<number>();

  private lastRawAimX = DEFAULT_TOUCH_AIM_X;
  private lastRawAimY = DEFAULT_TOUCH_AIM_Y;
  private lastAimX = DEFAULT_TOUCH_AIM_X;
  private lastAimY = DEFAULT_TOUCH_AIM_Y;

  constructor(options?: TouchInputTrackerOptions) {
    this.touchMode = Boolean(options?.initialTouchMode);
    this.aimOffsetY =
      options?.aimOffsetY !== undefined && Number.isFinite(options.aimOffsetY)
        ? options.aimOffsetY
        : TOUCH_AIM_OFFSET_Y;
  }

  isTouchModeActive(): boolean {
    return this.touchMode;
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
    if (ev.wasTouch) {
      this.touchMode = true;
    }

    // A fresh pointerdown for an ID means it was lifted and newly pressed.
    this.suppressedPointerIds.delete(pointerId);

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
    if (ev.wasTouch) {
      this.touchMode = true;
    }

    if (this.uiCapturedPointerIds.has(ev.pointerId)) {
      if (!ev.isDown) {
        this.uiCapturedPointerIds.delete(ev.pointerId);
      }
      return this.writeMoveResult(false, out);
    }

    if (this.coolPointerIds.has(ev.pointerId)) {
      if (!ev.isDown) {
        this.coolPointerIds.delete(ev.pointerId);
      }
      return this.writeMoveResult(false, out);
    }

    const secondaryIdx = this.findSecondaryAimIndex(ev.pointerId);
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

    if (this.suppressedPointerIds.has(ev.pointerId)) {
      if (!ev.isDown) {
        this.suppressedPointerIds.delete(ev.pointerId);
      }
      return this.writeMoveResult(false, out);
    }

    if (this.activeAimPointerId === ev.pointerId) {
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

    // Desktop hover aiming when no touch session is active and no aim pointer is held.
    if (
      this.activeAimPointerId === null &&
      !ev.wasTouch &&
      !ev.isDown &&
      !this.touchMode &&
      Number.isFinite(ev.x) &&
      Number.isFinite(ev.y)
    ) {
      const hoverX = normalizeZero(ev.x);
      const hoverY = normalizeZero(ev.y);
      this.lastRawAimX = hoverX;
      this.lastRawAimY = hoverY;
      this.lastAimX = hoverX;
      this.lastAimY = hoverY;
      return this.writeMoveResult(true, out);
    }

    return this.writeMoveResult(false, out);
  }

  onPointerUp(pointerId: number): void {
    if (!Number.isFinite(pointerId)) {
      return;
    }
    const normalizedId = normalizeZero(pointerId);
    this.suppressedPointerIds.delete(normalizedId);
    this.removeSecondaryAim(normalizedId);
    this.uiCapturedPointerIds.delete(normalizedId);
    this.coolPointerIds.delete(normalizedId);

    if (this.activeAimPointerId === normalizedId) {
      this.promoteSecondaryAimOrClear();
    }
  }

  onPointerCancel(pointerId: number): void {
    this.onPointerUp(pointerId);
  }

  /**
   * Transitions cleanly into a modal phase (upgrade / armory / settlement):
   * any pointer already held down from combat is marked suppressed until lifted and
   * newly pressed, preventing accidental card/CTA triggers. Preserves `isTouchModeActive()`.
   */
  beginModalSession(): void {
    if (this.activeAimPointerId !== null) {
      this.suppressedPointerIds.add(this.activeAimPointerId);
    }
    for (let i = 0; i < this.secondaryAimPointers.length; i += 1) {
      this.suppressedPointerIds.add(this.secondaryAimPointers[i]!.pointerId);
    }
    for (const id of this.coolPointerIds) {
      this.suppressedPointerIds.add(id);
    }
    for (const id of this.uiCapturedPointerIds) {
      this.suppressedPointerIds.add(id);
    }
    this.activeAimPointerId = null;
    this.aimPointerWasTouch = false;
    this.hasActiveAimFinger = false;
    this.secondaryAimPointers.length = 0;
    this.coolPointerIds.clear();
    this.uiCapturedPointerIds.clear();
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
        Number.isFinite(promoted.x) ||
        Number.isFinite(promoted.y)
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
    if (Number.isFinite(rawX)) {
      const normalizedX = normalizeZero(rawX);
      this.lastRawAimX = normalizedX;
      this.lastAimX = normalizedX;
    }
    if (Number.isFinite(rawY)) {
      const normalizedY = normalizeZero(rawY);
      this.lastRawAimY = normalizedY;
      this.lastAimY = normalizedY;
    }
  }
}
