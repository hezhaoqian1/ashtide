import {
  DEFAULT_FEEL_CONFIG,
  clamp,
  clamp01,
  normalizeFeelConfig,
  sanitizeCooldownDtMs,
  sanitizeDtMs,
} from './config';
import type { DamageNumberTierConfig, DamageNumbersConfig, PartialFeelConfig } from './config';
import type { RenderRoadBounds } from './contracts';
import { PALETTE } from './palette';

export type DamageNumberTier = 'normal' | 'crit' | 'armored';

export interface DamageNumberSpawnParams {
  readonly x: number;
  readonly y: number;
  readonly damage: number;
  readonly isCrit: boolean;
  readonly armorMitigated: boolean;
  readonly targetId?: string | undefined;
  readonly entityX?: number | undefined;
  readonly entityY?: number | undefined;
  readonly entityRadius?: number | undefined;
  readonly entityTopClearancePx?: number | undefined;
  readonly entityBottomClearancePx?: number | undefined;
  readonly entityBarHalfWidthPx?: number | undefined;
  readonly bounds?: RenderRoadBounds | null | undefined;
  readonly revealDelayMs?: number | undefined;
  readonly badgeSuffix?: string | undefined;
  readonly isRedline?: boolean | undefined;
}

export interface PendingImpactSlash {
  readonly id: number;
  readonly originX: number;
  readonly originY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly alpha: number;
}

export interface BossSilhouetteExtents {
  readonly halfWidth?: number | undefined;
  readonly topExtent?: number | undefined;
  readonly bottomExtent?: number | undefined;
}

export interface DamageNumberItem {
  readonly id: number;
  readonly text: string;
  readonly damage: number;
  readonly x: number;
  readonly y: number;
  readonly tier: DamageNumberTier;
  readonly fontSizePx: number;
  readonly color: string;
  readonly strokeColor: string;
  readonly scale: number;
  readonly alpha: number;
  readonly ageMs: number;
  readonly lifetimeMs: number;
  readonly targetId: string | null;
  readonly originX: number;
  readonly originY: number;
  readonly comboIndex: number;
  readonly boxWidth: number;
  readonly boxHeight: number;
  readonly tiltRad: number;
  readonly slashAlpha: number;
}

const SAFE_MARGIN_X = 36;
const SAFE_MARGIN_Y = 24;
const CRIT_TOP_TAB_CLEARANCE_PX = 18;
const ENTITY_BODY_CORE_RATIO = 0.72;
const NON_BOSS_HULL_RIM_PAD_PX = 2;
const NON_BOSS_BAR_CLEAR_GAP_Y = 2;
const NON_BOSS_MIN_BAR_HALF_W_PX = 22;
export const MAX_ENTITY_BAR_CLEARANCE_PX = 64;
export const MAX_NON_BOSS_FLIPPED_BARS = 16;
export const MAX_NON_BOSS_SOFT_AVOID_BODIES = 36;
const MAX_NON_BOSS_SOFT_AVOID_RADIUS_PX = 100_000;
const SOFT_AVOID_INFLIGHT_STEP_60HZ_PX = 3;
const SOFT_AVOID_INFLIGHT_FRAME_MS = 1000 / 60;
const SOFT_AVOID_INFLIGHT_MAX_STEP_PER_CALL_PX = 6;
const SOFT_AVOID_INFLIGHT_CLEAR_PAD_PX = 0.5;
const SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX = 39.5;
const SOFT_AVOID_INFLIGHT_NAT_DISP_GUARD_PX = 12;
const SOFT_AVOID_DIAG_FACTOR = 0.7071067811865476;
const SOFT_BODY_MAX_RING = 3;
const SOFT_BODY_MAX_DIST_PX = 125;
const SOFT_BODY_MAX_DIST_SQ = SOFT_BODY_MAX_DIST_PX * SOFT_BODY_MAX_DIST_PX;
const NON_BOSS_SOFT_BAR_MIN_TOP_Y = 105;
const NON_BOSS_SOFT_BAR_TOP_OFFSET_PX = 17.5;
const NON_BOSS_SOFT_BAR_BOT_OFFSET_PX = 6.5;
const NON_BOSS_SOFT_BAR_AREA_WEIGHT = 0.25;
const NON_BOSS_FLIPPED_BAR_DIRTY_EPS = 1e-3;
const NON_BOSS_FLIPPED_BAR_MOVE_RESET_PX = 4;
const NON_BOSS_FLIPPED_BAR_HOLD_PAD_PX = 0.5;
const BOSS_CROWN_WIDTH_RATIO = 0.9;
const BOSS_SILHOUETTE_BOTTOM_RATIO = 0.85;
const BOSS_SILHOUETTE_MOVE_RESET_PX = 4;
const BOSS_SILHOUETTE_MOVE_RESET_PX_SQ =
  BOSS_SILHOUETTE_MOVE_RESET_PX * BOSS_SILHOUETTE_MOVE_RESET_PX;
const BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX = 24;
const BOSS_CROWN_CLEAR_GAP_Y = 2;
const BOSS_CROWN_CLAMP_PAD_PX = 0.5;
const SHOULDER_CLEAR_GAP_X = 10;
const SHOULDER_TIGHT_GAP_X = 4;
const BOSS_SHOULDER_CORRIDOR_NUDGE_PX = 20;
const LARGE_ENTITY_WALL_HUG_RADIUS_PX = 30;
const BELOW_FEET_GAP_Y = 4;
const BELOW_FEET_MAX_RISE_PX = 2;
const OVERLAP_GAP_X = 6;
const OVERLAP_GAP_Y = 4;
const CORRIDOR_FLANK_PAD_PX = 2;
const MAX_CORRIDOR_EVICT_DIST = 140;
const MAX_CORRIDOR_EVICT_DIST_SQ = MAX_CORRIDOR_EVICT_DIST * MAX_CORRIDOR_EVICT_DIST;
const STD_POPUP_MAX_WIDTH = 125;
const MAX_STD_FRAME_DISP = 136;
const MAX_STD_FRAME_DISP_SQ = MAX_STD_FRAME_DISP * MAX_STD_FRAME_DISP;
// Narrow-window midline-to-wall adjacent-row diagonal reach (e.g. 203x77 crit plate at x=270 ->
// wall x=155.5/384.5, y±81.5 is 140.54px) strictly for wide crit plates (boxWidth > 125) while
// preserving <=145px single-frame cap (NEVER applied to standard popups boxWidth <= 125).
const MAX_WIDE_WALL_DIAG_DISP = 141;
const MAX_WIDE_WALL_DIAG_DISP_SQ = MAX_WIDE_WALL_DIAG_DISP * MAX_WIDE_WALL_DIAG_DISP;
const MAX_RESIDUAL_WIDE_PASS1_CALLS = 6;
const MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS = 16;
const MAX_RESIDUAL_WIDE_SWAP_TRIALS = 24;
const MAX_RESIDUAL_WIDE_OVERLAP_PROBES = 96;
const MAX_RESIDUAL_WIDE_PAIR_CHECKS = 24;
const MAX_RESIDUAL_WIDE_EDGE_SAMPLES = 16;
// Minimum pre-collision frame-sync displacement leaving <= 20px of MAX_STD_FRAME_DISP (136px)
// budget so only genuinely deadlocked >=116px setBounds/sync shifts can fire the scoped escape
// hatch (moderate 48..115px follow shifts into saturation keep single-budget <=145px cap).
const LARGE_FRAME_SYNC_ORIGIN_PX = MAX_STD_FRAME_DISP - 20;
const LARGE_FRAME_SYNC_ORIGIN_PX_SQ =
  LARGE_FRAME_SYNC_ORIGIN_PX * LARGE_FRAME_SYNC_ORIGIN_PX;
const ENTITY_FOLLOW_MS = 120;
const ENTITY_FOLLOW_RATIO = 0.55;
const COMBO_WINDOW_MS = 520;
const MAX_COMBO_ENTRIES = 128;
const COMBO_STEP_X = 15;
const CRIT_COMBO_STEP_X = 20;
const RIGHT_WALL_MIRROR_MARGIN_PX = 104;
const CRIT_OVERSHOOT_RATIO = 0.62;
const CRIT_OVERSHOOT_SCALE = 0.94;
const CRIT_TILT_START_RAD = -0.08;
const CRIT_TILT_REST_RAD = -0.019;
const CRIT_SLASH_DURATION_MS = 130;
const EMPTY_PENDING_SLASHES: readonly PendingImpactSlash[] = [];
const MAX_DAMAGE_COORD_PX = 1_000_000;

function isSafeDamageCoord(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) <= MAX_DAMAGE_COORD_PX;
}

function clampDamageCoord(v: number): number {
  return v > MAX_DAMAGE_COORD_PX
    ? MAX_DAMAGE_COORD_PX
    : v < -MAX_DAMAGE_COORD_PX
      ? -MAX_DAMAGE_COORD_PX
      : v;
}

interface SafeRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface MutableSafeRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface PlacementEvalScratch {
  overlaps: boolean;
  minClearanceSq: number;
}

interface TargetComboEntry {
  count: number;
  lastSpawnTimeMs: number;
  dirX: 1 | -1;
}

interface ComboTaperSpec {
  readonly scaleMult: number;
  readonly alphaMult: number;
  readonly riseMult: number;
  readonly driftVx: number;
}

interface EntityAnchor {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly topClearancePx: number;
  readonly bottomClearancePx: number;
  readonly barHalfWidthPx: number;
}

interface MutableEntityAnchor {
  x: number;
  y: number;
  radius: number;
  topClearancePx: number;
  bottomClearancePx: number;
  barHalfWidthPx: number;
}

interface MutableVisualBox {
  boxWidth: number;
  boxHeight: number;
}

interface MutableRoadBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  orientation: 'vertical' | 'horizontal' | undefined;
}

interface TierSpec {
  readonly config: DamageNumberTierConfig;
  readonly color: string;
  readonly strokeColor: string;
}

const NO_TARGET_COMBO_TAPER: ComboTaperSpec = Object.freeze({
  scaleMult: 1,
  alphaMult: 1,
  riseMult: 1,
  driftVx: 0,
});

const CRIT_COMBO_TAPER_POS: readonly [ComboTaperSpec, ComboTaperSpec] = Object.freeze([
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: 4 }),
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: 8 }),
]);

const CRIT_COMBO_TAPER_NEG: readonly [ComboTaperSpec, ComboTaperSpec] = Object.freeze([
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: -4 }),
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: -8 }),
]);

const STD_COMBO_TAPER_POS: readonly [
  ComboTaperSpec,
  ComboTaperSpec,
  ComboTaperSpec,
  ComboTaperSpec,
] = Object.freeze([
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: 4 }),
  Object.freeze({ scaleMult: 0.93, alphaMult: 0.9, riseMult: 0.86, driftVx: 8 }),
  Object.freeze({ scaleMult: 0.88, alphaMult: 0.82, riseMult: 0.74, driftVx: 11 }),
  Object.freeze({ scaleMult: 0.85, alphaMult: 0.78, riseMult: 0.66, driftVx: 13 }),
]);

const STD_COMBO_TAPER_NEG: readonly [
  ComboTaperSpec,
  ComboTaperSpec,
  ComboTaperSpec,
  ComboTaperSpec,
] = Object.freeze([
  Object.freeze({ scaleMult: 1, alphaMult: 1, riseMult: 1, driftVx: -4 }),
  Object.freeze({ scaleMult: 0.93, alphaMult: 0.9, riseMult: 0.86, driftVx: -8 }),
  Object.freeze({ scaleMult: 0.88, alphaMult: 0.82, riseMult: 0.74, driftVx: -11 }),
  Object.freeze({ scaleMult: 0.85, alphaMult: 0.78, riseMult: 0.66, driftVx: -13 }),
]);

function sanitizeEntityBarClearancePx(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value > MAX_ENTITY_BAR_CLEARANCE_PX ? MAX_ENTITY_BAR_CLEARANCE_PX : value;
}

function computeNonBossProtectedHalfX(
  entityRadius: number,
  topClearancePx: number,
  bottomClearancePx: number,
  barHalfWidthPx = 0,
): number {
  const hullR = entityRadius + NON_BOSS_HULL_RIM_PAD_PX;
  if (topClearancePx <= 0 && bottomClearancePx <= 0 && barHalfWidthPx <= 0) {
    return hullR;
  }
  const barHalfW = Math.ceil(entityRadius * 1.125 + 1.5);
  let protectedHalfX = barHalfW > NON_BOSS_MIN_BAR_HALF_W_PX ? barHalfW : NON_BOSS_MIN_BAR_HALF_W_PX;
  if (barHalfWidthPx > protectedHalfX) {
    protectedHalfX = barHalfWidthPx;
  }
  return hullR > protectedHalfX ? hullR : protectedHalfX;
}

function computeNonBossBelowFeetGapY(bottomClearancePx: number): number {
  if (bottomClearancePx <= 0) {
    return BELOW_FEET_GAP_Y;
  }
  const padded = bottomClearancePx + NON_BOSS_BAR_CLEAR_GAP_Y;
  return padded > BELOW_FEET_GAP_Y ? padded : BELOW_FEET_GAP_Y;
}

function isBetterSoftAvoidCandidate(
  candBodyArea: number,
  candSoftScore: number,
  candDistSq: number,
  bestBodyArea: number,
  bestSoftScore: number,
  bestDistSq: number,
  hasBest: boolean,
): boolean {
  if (!hasBest) {
    return true;
  }
  const candClearBody = candBodyArea <= 1e-4;
  const bestClearBody = bestBodyArea <= 1e-4;
  if (candClearBody !== bestClearBody) {
    return candClearBody;
  }
  if (!candClearBody) {
    if (candBodyArea < bestBodyArea - 1e-4) {
      return true;
    }
    if (candBodyArea > bestBodyArea + 1e-4) {
      return false;
    }
  }
  if (candSoftScore < bestSoftScore - 1e-4) {
    return true;
  }
  if (candSoftScore > bestSoftScore + 1e-4) {
    return false;
  }
  return candDistSq < bestDistSq - 1e-4;
}

function isBetterSoftAvoidPathCandidate(
  candT0BodyArea: number,
  candBodyArea: number,
  candSoftScore: number,
  candDistSq: number,
  bestT0BodyArea: number,
  bestBodyArea: number,
  bestSoftScore: number,
  bestDistSq: number,
  hasBest: boolean,
): boolean {
  if (!hasBest) {
    return true;
  }
  const candPathClear = candBodyArea <= 1e-4;
  const bestPathClear = bestBodyArea <= 1e-4;
  if (candPathClear !== bestPathClear) {
    return candPathClear;
  }
  if (!candPathClear) {
    const candT0Clear = candT0BodyArea <= 1e-4;
    const bestT0Clear = bestT0BodyArea <= 1e-4;
    if (candT0Clear !== bestT0Clear) {
      return candT0Clear;
    }
    if (!candT0Clear) {
      if (candT0BodyArea < bestT0BodyArea - 1e-4) {
        return true;
      }
      if (candT0BodyArea > bestT0BodyArea + 1e-4) {
        return false;
      }
    }
    if (candBodyArea < bestBodyArea - 1e-4) {
      return true;
    }
    if (candBodyArea > bestBodyArea + 1e-4) {
      return false;
    }
  }
  if (candSoftScore < bestSoftScore - 1e-4) {
    return true;
  }
  if (candSoftScore > bestSoftScore + 1e-4) {
    return false;
  }
  return candDistSq < bestDistSq - 1e-4;
}

function fillNormalizedRoadBounds(
  bounds: RenderRoadBounds | null | undefined,
  out: MutableRoadBounds,
): RenderRoadBounds | null {
  if (!bounds) {
    return null;
  }
  if (
    !Number.isFinite(bounds.left) ||
    !Number.isFinite(bounds.right) ||
    !Number.isFinite(bounds.top) ||
    !Number.isFinite(bounds.bottom)
  ) {
    return null;
  }
  const clampedLeft = clampDamageCoord(bounds.left);
  const clampedRight = clampDamageCoord(bounds.right);
  const clampedTop = clampDamageCoord(bounds.top);
  const clampedBottom = clampDamageCoord(bounds.bottom);
  const left = Math.min(clampedLeft, clampedRight);
  const right = Math.max(clampedLeft, clampedRight);
  const top = Math.min(clampedTop, clampedBottom);
  const bottom = Math.max(clampedTop, clampedBottom);
  out.left = left;
  out.right = right;
  out.top = top;
  out.bottom = bottom;
  out.orientation = bounds.orientation;
  return out;
}

function fillVisualBox(
  tier: DamageNumberTier,
  text: string,
  fontSizePx: number,
  scaleMult: number,
  out: MutableVisualBox,
): MutableVisualBox {
  const len = Math.max(1, text.length);
  switch (tier) {
    case 'crit':
      out.boxWidth = Math.max(
        62,
        Math.ceil(Math.max(58, len * fontSizePx * 0.68 + 20) * scaleMult + 6),
      );
      out.boxHeight = Math.max(
        fontSizePx + 32,
        Math.ceil((Math.max(30, fontSizePx + 4) + 23) * scaleMult + 6),
      );
      return out;
    case 'armored':
      out.boxWidth = Math.max(50, (len * fontSizePx * 0.62 + 26) * scaleMult);
      out.boxHeight = (fontSizePx * 0.92 + 4) * scaleMult;
      return out;
    case 'normal':
      out.boxWidth = Math.max(36, (len * fontSizePx * 0.62 + 10) * scaleMult);
      out.boxHeight = Math.ceil((fontSizePx * 1.08 + 4) * scaleMult);
      return out;
  }
}

function fillSafeRect(
  risePx: number,
  boxWidth: number,
  boxHeight: number,
  bounds: RenderRoadBounds | null,
  reserveRiseHeadroom: boolean,
  extraTopPadPx: number,
  out: MutableSafeRect,
): SafeRect | null {
  if (!bounds) {
    return null;
  }
  const padX = Math.max(SAFE_MARGIN_X, boxWidth * 0.5 + 4);
  const rawMinX = bounds.left + padX;
  const rawMaxX = bounds.right - padX;
  if (rawMinX <= rawMaxX) {
    out.minX = rawMinX;
    out.maxX = rawMaxX;
  } else {
    const midX = bounds.left * 0.5 + bounds.right * 0.5;
    out.minX = midX;
    out.maxX = midX;
  }

  const height = bounds.bottom - bounds.top;
  const desiredPadY = Math.max(SAFE_MARGIN_Y, boxHeight * 0.5 + 4);
  const safeExtraTop =
    Number.isFinite(extraTopPadPx) && extraTopPadPx > 0 ? extraTopPadPx : 0;
  const padY = Math.min(desiredPadY, height * 0.25);
  const topPadY = Math.min(desiredPadY + safeExtraTop, height * 0.25);
  const maxY = bounds.bottom - padY;
  const headroom = reserveRiseHeadroom ? Math.max(0, risePx) : 0;
  out.minY = Math.min(maxY, bounds.top + topPadY + headroom);
  out.maxY = maxY;
  return out;
}

function resolveComboTaper(
  tier: DamageNumberTier,
  comboIndex: number,
  dirX: 1 | -1,
): ComboTaperSpec {
  if (tier === 'crit') {
    const table = dirX > 0 ? CRIT_COMBO_TAPER_POS : CRIT_COMBO_TAPER_NEG;
    return comboIndex > 0 ? table[1] : table[0];
  }
  const table = dirX > 0 ? STD_COMBO_TAPER_POS : STD_COMBO_TAPER_NEG;
  switch (comboIndex) {
    case 0:
      return table[0];
    case 1:
      return table[1];
    case 2:
      return table[2];
    default:
      return table[3];
  }
}

export function countDamageNumberOverlaps(
  items: readonly DamageNumberItem[],
  minSpacingX = DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingX,
  minSpacingY = DEFAULT_FEEL_CONFIG.damageNumbers.minSpacingY,
): number {
  const safeMinX = Number.isFinite(minSpacingX) ? Math.max(0, minSpacingX) : 0;
  const safeMinY = Number.isFinite(minSpacingY) ? Math.max(0, minSpacingY) : 0;
  let overlaps = 0;

  for (let i = 0; i < items.length; i += 1) {
    const a = items[i];
    if (!a) {
      continue;
    }
    for (let j = i + 1; j < items.length; j += 1) {
      const b = items[j];
      if (!b) {
        continue;
      }
      const reqX = Math.max(safeMinX, (a.boxWidth + b.boxWidth) * 0.5 + OVERLAP_GAP_X);
      const reqY = Math.max(safeMinY, (a.boxHeight + b.boxHeight) * 0.5 + OVERLAP_GAP_Y);
      if (Math.abs(a.x - b.x) < reqX - 1e-4 && Math.abs(a.y - b.y) < reqY - 1e-4) {
        overlaps += 1;
      }
    }
  }

  return overlaps;
}

interface DamageNumberSlot {
  active: boolean;
  id: number;
  text: string;
  damage: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  originX: number;
  originY: number;
  risePx: number;
  driftVx: number;
  sepOffsetX: number;
  sepOffsetY: number;
  tier: DamageNumberTier;
  fontSizePx: number;
  color: string;
  strokeColor: string;
  popScaleStart: number;
  popDurationMs: number;
  comboScaleMult: number;
  comboAlphaMult: number;
  scale: number;
  alpha: number;
  ageMs: number;
  lifetimeMs: number;
  targetId: string | null;
  lastTargetX: number;
  lastTargetY: number;
  hasEntityAnchor: boolean;
  entityRadius: number;
  entityTopClearancePx: number;
  entityBottomClearancePx: number;
  entityBarHalfWidthPx: number;
  comboIndex: number;
  boxWidth: number;
  boxHeight: number;
  tiltRad: number;
  slashAlpha: number;
  slashElapsedMs: number;
  revealDelayMs: number;
  rendered: boolean;
  hasBoundsOverride: boolean;
  overrideBounds: RenderRoadBounds | null;
  overrideBoundsBuf: MutableRoadBounds;
}

const MAX_SAFE_REVEAL_DELAY_MS = 60_000;
const MAX_SAFE_SLOT_LIFETIME_MS = 60_000;

function isSlotPoisonedOrExpired(slot: DamageNumberSlot): boolean {
  return (
    !Number.isFinite(slot.revealDelayMs) ||
    slot.revealDelayMs < 0 ||
    slot.revealDelayMs > MAX_SAFE_REVEAL_DELAY_MS ||
    !Number.isFinite(slot.ageMs) ||
    slot.ageMs < 0 ||
    !Number.isFinite(slot.lifetimeMs) ||
    slot.lifetimeMs <= 0 ||
    slot.lifetimeMs > MAX_SAFE_SLOT_LIFETIME_MS ||
    slot.ageMs >= slot.lifetimeMs
  );
}

function createEmptySlot(): DamageNumberSlot {
  return {
    active: false,
    id: 0,
    text: '',
    damage: 0,
    startX: 0,
    startY: 0,
    x: 0,
    y: 0,
    originX: 0,
    originY: 0,
    risePx: 0,
    driftVx: 0,
    sepOffsetX: 0,
    sepOffsetY: 0,
    tier: 'normal',
    fontSizePx: DEFAULT_FEEL_CONFIG.damageNumbers.normal.fontSizePx,
    color: PALETTE.damageNumber.normal,
    strokeColor: PALETTE.damageNumber.stroke,
    popScaleStart: 1,
    popDurationMs: 0,
    comboScaleMult: 1,
    comboAlphaMult: 1,
    scale: 1,
    alpha: 1,
    ageMs: 0,
    lifetimeMs: DEFAULT_FEEL_CONFIG.damageNumbers.normal.lifetimeMs,
    targetId: null,
    lastTargetX: 0,
    lastTargetY: 0,
    hasEntityAnchor: false,
    entityRadius: 0,
    entityTopClearancePx: 0,
    entityBottomClearancePx: 0,
    entityBarHalfWidthPx: 0,
    comboIndex: 0,
    boxWidth: 46,
    boxHeight: 36,
    tiltRad: 0,
    slashAlpha: 0,
    slashElapsedMs: 0,
    revealDelayMs: 0,
    rendered: false,
    hasBoundsOverride: false,
    overrideBounds: null,
    overrideBoundsBuf: { left: 0, right: 0, top: 0, bottom: 0, orientation: undefined },
  };
}

function slotToItem(slot: DamageNumberSlot): DamageNumberItem {
  return {
    id: slot.id,
    text: slot.text,
    damage: slot.damage,
    x: slot.x,
    y: slot.y,
    tier: slot.tier,
    fontSizePx: slot.fontSizePx,
    color: slot.color,
    strokeColor: slot.strokeColor,
    scale: slot.scale,
    alpha: slot.alpha,
    ageMs: slot.ageMs,
    lifetimeMs: slot.lifetimeMs,
    targetId: slot.targetId,
    originX: slot.originX,
    originY: slot.originY,
    comboIndex: slot.comboIndex,
    boxWidth: slot.boxWidth,
    boxHeight: slot.boxHeight,
    tiltRad: slot.tiltRad,
    slashAlpha: slot.slashAlpha,
  };
}

interface MutableDamageNumberItem {
  id: number;
  text: string;
  damage: number;
  x: number;
  y: number;
  tier: DamageNumberTier;
  fontSizePx: number;
  color: string;
  strokeColor: string;
  scale: number;
  alpha: number;
  ageMs: number;
  lifetimeMs: number;
  targetId: string | null;
  originX: number;
  originY: number;
  comboIndex: number;
  boxWidth: number;
  boxHeight: number;
  tiltRad: number;
  slashAlpha: number;
}

interface MutablePendingImpactSlash {
  id: number;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  alpha: number;
}

function copySlotToItem(slot: DamageNumberSlot, out: MutableDamageNumberItem): void {
  out.id = slot.id;
  out.text = slot.text;
  out.damage = slot.damage;
  out.x = slot.x;
  out.y = slot.y;
  out.tier = slot.tier;
  out.fontSizePx = slot.fontSizePx;
  out.color = slot.color;
  out.strokeColor = slot.strokeColor;
  out.scale = slot.scale;
  out.alpha = slot.alpha;
  out.ageMs = slot.ageMs;
  out.lifetimeMs = slot.lifetimeMs;
  out.targetId = slot.targetId;
  out.originX = slot.originX;
  out.originY = slot.originY;
  out.comboIndex = slot.comboIndex;
  out.boxWidth = slot.boxWidth;
  out.boxHeight = slot.boxHeight;
  out.tiltRad = slot.tiltRad;
  out.slashAlpha = slot.slashAlpha;
}

export class DamageNumberPool {
  private config: DamageNumbersConfig;
  private slots: DamageNumberSlot[];
  private roadBounds: RenderRoadBounds | null;
  private readonly roadBoundsScratch: MutableRoadBounds = {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    orientation: undefined,
  };
  private prngState: number;
  private nextId = 1;
  private clockMs = 0;
  private targetComboMap = new Map<string, TargetComboEntry>();
  private readonly comboEntryPool: TargetComboEntry[] = [];
  private oldestComboKey: string | null = null;
  private oldestComboTimeMs = Number.POSITIVE_INFINITY;
  private oldestComboEntry: TargetComboEntry | null = null;
  private readonly comboResultScratch: { comboIndex: number; dirX: 1 | -1 } = {
    comboIndex: 0,
    dirX: 1,
  };
  private readonly entityAnchorScratch: MutableEntityAnchor = {
    x: 0,
    y: 0,
    radius: 0,
    topClearancePx: 0,
    bottomClearancePx: 0,
    barHalfWidthPx: 0,
  };
  private readonly visualBoxScratch: MutableVisualBox = { boxWidth: 0, boxHeight: 0 };
  private readonly boundsOverrideScratch: MutableRoadBounds = {
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    orientation: undefined,
  };
  private tierSpecNormal: TierSpec;
  private tierSpecArmored: TierSpec;
  private tierSpecCrit: TierSpec;
  private readonly activeIndicesScratch: number[] = [];
  private readonly placementScratch: PlacementEvalScratch = {
    overlaps: false,
    minClearanceSq: Number.POSITIVE_INFINITY,
  };
  private readonly flightRectScratchA: MutableSafeRect = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private readonly flightRectScratchB: MutableSafeRect = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private packedOx: Float64Array;
  private packedOy: Float64Array;
  private packedReqX: Float64Array;
  private packedReqY: Float64Array;
  private packedInvReqX: Float64Array;
  private packedInvReqY: Float64Array;
  private packedCount = 0;
  private readonly dnGridHead = new Int32Array(12 * 12);
  private dnGridNext: Int32Array;
  private dnGridOriginX = 0;
  private dnGridOriginY = 0;
  private dnGridInvCell = 1 / 96;
  private dnGridActive = false;
  private colMinX: Float64Array;
  private colMaxX: Float64Array;
  private colMinY: Float64Array;
  private colMaxY: Float64Array;
  private colStartX: Float64Array;
  private colStartY: Float64Array;
  private frameSyncOriginX: Float64Array;
  private frameSyncOriginY: Float64Array;
  private hasFrameSyncOrigin: Uint8Array;
  private largeFrameSyncOrigin: Uint8Array;
  private colHasRect: Uint8Array;
  private setBoundsNeedsDodge: Uint8Array;
  private failedRelocMask: Uint8Array;
  private readonly residualPartnerTriedX = new Float64Array(6);
  private readonly residualPartnerTriedY = new Float64Array(6);
  private relocatedThisFrame: Uint8Array;
  private relocBackoffFrames: Uint8Array;
  private corridorBackoffFrames: Uint8Array;
  private bossSilhouetteBackoffFrames: Uint8Array;
  private nonBossFlippedBarBackoffFrames: Uint8Array;
  private readonly nonBossFlippedBarRects = new Float64Array(MAX_NON_BOSS_FLIPPED_BARS * 4);
  private readonly nonBossFlippedBarStaging = new Float64Array(MAX_NON_BOSS_FLIPPED_BARS * 4);
  private readonly nonBossFlippedBarBackoffAnchor = new Float64Array(
    MAX_NON_BOSS_FLIPPED_BARS * 4,
  );
  private nonBossFlippedBarCount = 0;
  private nonBossFlippedBarBackoffAnchorCount = 0;
  private nonBossFlippedBarMaxY = Number.NEGATIVE_INFINITY;
  private readonly nonBossSoftAvoidBodies = new Float64Array(MAX_NON_BOSS_SOFT_AVOID_BODIES * 3);
  private readonly nonBossSoftAvoidTargetIds: (string | null)[] = new Array<string | null>(
    MAX_NON_BOSS_SOFT_AVOID_BODIES,
  ).fill(null);
  private nonBossSoftAvoidCount = 0;
  private nonBossSoftAvoidMinY = Number.POSITIVE_INFINITY;
  private nonBossSoftAvoidMaxY = Number.NEGATIVE_INFINITY;
  private readonly softAvoidAreaScratch = { bodyArea: 0, barArea: 0 };
  private readonly softAvoidPathScratch = { t0BodyArea: 0, bodyArea: 0, barArea: 0, score: 0 };
  private hasSeededSoftFb = false;
  private seededSoftFbX = 0;
  private seededSoftFbY = 0;
  private seededSoftFbT0BodyArea = Number.POSITIVE_INFINITY;
  private seededSoftFbBodyArea = Number.POSITIVE_INFINITY;
  private seededSoftFbScore = Number.POSITIVE_INFINITY;
  private seededSoftFbDistSq = Number.POSITIVE_INFINITY;
  private seededSoftFbDirX: 1 | -1 = 1;
  private seededSoftFbBelow = false;
  private relocAttemptsUsed = 0;
  private relocFailedUsed = 0;
  private readonly activeViewPool: MutableDamageNumberItem[] = [];
  private readonly activeViewScratch: DamageNumberItem[] = [];
  private readonly pendingSlashPool: MutablePendingImpactSlash[] = [];
  private readonly pendingSlashScratch: PendingImpactSlash[] = [];
  private readonly resolveSafeRectScratch: MutableSafeRect = {
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };
  private readonly resolvePosScratch: {
    x: number;
    y: number;
    resolvedDirX: 1 | -1;
    hadOverlap: boolean;
    placedBelowEntity: boolean;
  } = { x: 0, y: 0, resolvedDirX: 1, hadOverlap: false, placedBelowEntity: false };
  private collisionsDirty = false;
  private snapshotDirty = true;
  private cachedSnapshot: readonly DamageNumberItem[] = [];
  private corridorActive = false;
  private corridorJustActivated = false;
  private corridorMinX = 0;
  private corridorMaxX = 0;
  private corridorMaxY = Number.POSITIVE_INFINITY;
  private bossSilhouetteActive = false;
  private bossSilhouetteJustActivated = false;
  private bossSilhouetteX = 0;
  private bossSilhouetteY = 0;
  private bossSilhouetteRadius = 0;
  private bossSilhouetteHalfX = 0;
  private bossSilhouetteTopExtent = 0;
  private bossSilhouetteBottomExtent = 0;
  private hasBossSilhouetteBackoffAnchor = false;
  private bossSilhouetteBackoffAnchorX = 0;
  private bossSilhouetteBackoffAnchorY = 0;
  private bossSilhouetteBackoffAnchorHalfX = 0;
  private bossSilhouetteBackoffAnchorTop = 0;
  private bossSilhouetteBackoffAnchorBottom = 0;

  private static buildTierSpec(
    config: DamageNumberTierConfig,
    color: string,
    strokeColor: string,
  ): TierSpec {
    return Object.freeze({ config, color, strokeColor });
  }

  constructor(
    config?: PartialFeelConfig['damageNumbers'],
    seed = 0x5a17c3d1,
    bounds: RenderRoadBounds | null = null,
  ) {
    this.config = normalizeFeelConfig({ damageNumbers: config }, DEFAULT_FEEL_CONFIG).damageNumbers;
    this.tierSpecNormal = DamageNumberPool.buildTierSpec(
      this.config.normal,
      PALETTE.damageNumber.normal,
      PALETTE.damageNumber.stroke,
    );
    this.tierSpecArmored = DamageNumberPool.buildTierSpec(
      this.config.armored,
      PALETTE.damageNumber.armored,
      PALETTE.damageNumber.stroke,
    );
    this.tierSpecCrit = DamageNumberPool.buildTierSpec(
      this.config.crit,
      PALETTE.damageNumber.crit,
      PALETTE.damageNumber.critStroke,
    );
    const cap = this.config.maxActive;
    this.slots = Array.from({ length: cap }, createEmptySlot);
    this.packedOx = new Float64Array(cap);
    this.packedOy = new Float64Array(cap);
    this.packedReqX = new Float64Array(cap);
    this.packedReqY = new Float64Array(cap);
    this.packedInvReqX = new Float64Array(cap);
    this.packedInvReqY = new Float64Array(cap);
    this.dnGridNext = new Int32Array(cap);
    this.colMinX = new Float64Array(cap);
    this.colMaxX = new Float64Array(cap);
    this.colMinY = new Float64Array(cap);
    this.colMaxY = new Float64Array(cap);
    this.colStartX = new Float64Array(cap);
    this.colStartY = new Float64Array(cap);
    this.frameSyncOriginX = new Float64Array(cap);
    this.frameSyncOriginY = new Float64Array(cap);
    this.hasFrameSyncOrigin = new Uint8Array(cap);
    this.largeFrameSyncOrigin = new Uint8Array(cap);
    this.colHasRect = new Uint8Array(cap);
    this.setBoundsNeedsDodge = new Uint8Array(cap);
    this.failedRelocMask = new Uint8Array(cap);
    this.relocatedThisFrame = new Uint8Array(cap);
    this.relocBackoffFrames = new Uint8Array(cap);
    this.corridorBackoffFrames = new Uint8Array(cap);
    this.bossSilhouetteBackoffFrames = new Uint8Array(cap);
    this.nonBossFlippedBarBackoffFrames = new Uint8Array(cap);
    this.roadBounds = fillNormalizedRoadBounds(bounds, this.roadBoundsScratch);
    this.prngState = (seed >>> 0) || 0x9e3779b9;
  }

  get bounds(): RenderRoadBounds | null {
    return this.roadBounds;
  }

  setBounds(bounds: RenderRoadBounds | null): void {
    this.roadBounds = fillNormalizedRoadBounds(bounds, this.roadBoundsScratch);
    if (this.roadBounds === null) {
      return;
    }

    const activeIndices = this.activeIndicesScratch;
    activeIndices.length = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.active && !isSlotPoisonedOrExpired(slot) && !slot.hasBoundsOverride) {
        activeIndices.push(i);
      }
    }
    const activeLen = activeIndices.length;
    if (activeLen === 0) {
      return;
    }

    // Zero-GC in-place insertion sort by current Y ascending (tie-break by id) so vertical
    // tightening preserves relative row order & stagger instead of pancaking onto rect.minY.
    for (let i = 1; i < activeLen; i += 1) {
      const keyIdx = activeIndices[i]!;
      const keySlot = this.slots[keyIdx]!;
      const keyY = keySlot.y;
      const keyId = keySlot.id;
      let j = i - 1;
      while (j >= 0) {
        const cmpIdx = activeIndices[j]!;
        const cmpSlot = this.slots[cmpIdx]!;
        if (cmpSlot.y > keyY || (cmpSlot.y === keyY && cmpSlot.id > keyId)) {
          activeIndices[j + 1] = cmpIdx;
          j -= 1;
        } else {
          break;
        }
      }
      activeIndices[j + 1] = keyIdx;
    }

    const colMinX = this.colMinX;
    const colMaxX = this.colMaxX;
    const colMinY = this.colMinY;
    const colMaxY = this.colMaxY;
    const colStartX = this.colStartX;
    const colStartY = this.colStartY;
    const frameSyncOriginX = this.frameSyncOriginX;
    const frameSyncOriginY = this.frameSyncOriginY;
    const hasFrameSyncOrigin = this.hasFrameSyncOrigin;
    const colHasRect = this.colHasRect;
    let maxBoxHeight = 0;
    let topLift = 0;
    let bottomLift = 0;

    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      const slot = this.slots[slotIdx]!;
      if (
        hasFrameSyncOrigin[slotIdx] === 1 &&
        (slot.rendered || slot.ageMs > 0) &&
        slot.revealDelayMs <= 0
      ) {
        colStartX[k] = frameSyncOriginX[slotIdx]!;
        colStartY[k] = frameSyncOriginY[slotIdx]!;
      } else {
        colStartX[k] = slot.x;
        colStartY[k] = slot.y;
      }
      if (slot.boxHeight > maxBoxHeight) {
        maxBoxHeight = slot.boxHeight;
      }
      const rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
      if (rect !== null) {
        colHasRect[k] = 1;
        colMinX[k] = rect.minX;
        colMaxX[k] = rect.maxX;
        colMinY[k] = rect.minY;
        colMaxY[k] = rect.maxY;
        const topDeficit = rect.minY - slot.y;
        if (topDeficit > topLift) {
          topLift = topDeficit;
        }
        const bottomDeficit = slot.y - rect.maxY;
        if (bottomDeficit > bottomLift) {
          bottomLift = bottomDeficit;
        }
      } else {
        colHasRect[k] = 0;
      }
    }

    const safeClusterGap = Math.max(this.config.minSpacingY, maxBoxHeight + OVERLAP_GAP_Y) + 4;
    let movedAny = false;

    if (topLift > 0) {
      const needsDodge = this.setBoundsNeedsDodge;
      let dodgeCount = 0;
      let hasPendingDodge = false;
      let hasPrev = false;
      let prevOrigY = 0;
      let prevTargetY = 0;

      // Pass 1 (zero-GC): shift every slot vertically/horizontally to its post-lift base
      // coordinate FIRST so Pass 2 dodge probes check true post-shift neighbor positions
      // instead of stale pre-shift coordinates ([R35-6]).
      for (let k = 0; k < activeLen; k += 1) {
        needsDodge[k] = 0;
        if (colHasRect[k] !== 1) {
          continue;
        }
        const slot = this.slots[activeIndices[k]!]!;
        const origX = slot.x;
        const origY = slot.y;
        const minX = colMinX[k]!;
        const maxX = colMaxX[k]!;
        const minY = colMinY[k]!;
        const maxY = colMaxY[k]!;

        let rawTargetY: number;
        if (!hasPrev) {
          rawTargetY = origY + topLift;
        } else {
          const origGap = origY - prevOrigY;
          const stepGap = origGap < safeClusterGap ? origGap : safeClusterGap;
          const pushedY = prevTargetY + stepGap;
          rawTargetY = origY > pushedY ? origY : pushedY;
        }

        const baseTargetY = clamp(rawTargetY, minY, maxY);
        const baseX = clamp(origX, minX, maxX);
        hasPrev = true;
        prevOrigY = origY;
        prevTargetY = baseTargetY;

        if (baseX !== origX || baseTargetY !== origY) {
          slot.x = baseX;
          slot.y = baseTargetY;
          slot.startX += baseX - origX;
          slot.startY += baseTargetY - origY;
          movedAny = true;
        }

        if (slot.hasEntityAnchor && (baseTargetY > origY || baseX !== origX)) {
          const halfW = slot.boxWidth * 0.5;
          const halfH = slot.boxHeight * 0.5;
          const er = slot.entityRadius;
          const isLargeBoss = er >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
          const topClear = isLargeBoss ? 0 : slot.entityTopClearancePx;
          const botClear = isLargeBoss ? 0 : slot.entityBottomClearancePx;
          const barHalfW = isLargeBoss ? 0 : slot.entityBarHalfWidthPx;
          if (
            this.overlapsEntityBody(
              slot.x,
              slot.y,
              halfW,
              halfH,
              slot.lastTargetX,
              slot.lastTargetY,
              er,
              topClear,
              botClear,
              barHalfW,
            )
          ) {
            needsDodge[k] = 1;
            dodgeCount += 1;
            if (slot.revealDelayMs > 0) {
              hasPendingDodge = true;
            }
          }
        }
      }

      // Pass 2 (zero-GC): dodge flagged slots against true post-shift coordinates.
      // Process already-revealed slots first so invisible pending slots never displace them,
      // then resolve any pending slots against the revealed slots' final dodged coordinates.
      if (dodgeCount > 0) {
        const minSpX = this.config.minSpacingX;
        const minSpY = this.config.minSpacingY;
        const maxPhase = hasPendingDodge ? 2 : 1;
        for (let phase = 0; phase < maxPhase; phase += 1) {
          const wantPending = phase === 1;
          for (let k = 0; k < activeLen; k += 1) {
            if (needsDodge[k] !== 1) {
              continue;
            }
            const slot = this.slots[activeIndices[k]!]!;
            if ((slot.revealDelayMs > 0) !== wantPending) {
              continue;
            }
            const curX = slot.x;
            const curY = slot.y;
            const minX = colMinX[k]!;
            const maxX = colMaxX[k]!;
            const minY = colMinY[k]!;
            const maxY = colMaxY[k]!;
            const halfW = slot.boxWidth * 0.5;
            const halfH = slot.boxHeight * 0.5;
            const ex = slot.lastTargetX;
            const ey = slot.lastTargetY;
            const er = slot.entityRadius;
            const isLargeBoss = er >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
            const topClear = isLargeBoss ? 0 : slot.entityTopClearancePx;
            const botClear = isLargeBoss ? 0 : slot.entityBottomClearancePx;
            const barHalfW = isLargeBoss ? 0 : slot.entityBarHalfWidthPx;
            const coreR = er * ENTITY_BODY_CORE_RATIO;
            const nonBossHalfX = computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
            const nonBossBotR =
              er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
            const bodyHalfX = isLargeBoss ? er * BOSS_CROWN_WIDTH_RATIO : nonBossHalfX;
            const bodyBotR = isLargeBoss ? coreR : nonBossBotR;
            const roadMidX = minX * 0.5 + maxX * 0.5;
            const prefSide: 1 | -1 =
              ex > roadMidX + 8 ? -1 : ex < roadMidX - 8 ? 1 : slot.driftVx < 0 ? -1 : 1;
            const oppSide: 1 | -1 = prefSide === 1 ? -1 : 1;
            const hasNonBossBarPad = !isLargeBoss && (topClear > 0 || botClear > 0 || barHalfW > 0);
            const wideOffX = hasNonBossBarPad
              ? Math.max(er + SHOULDER_CLEAR_GAP_X, nonBossHalfX + SHOULDER_TIGHT_GAP_X) + halfW
              : er + halfW + SHOULDER_CLEAR_GAP_X;
            const tightOffX = hasNonBossBarPad
              ? Math.max(er + SHOULDER_TIGHT_GAP_X, nonBossHalfX + 2) + halfW
              : er + halfW + SHOULDER_TIGHT_GAP_X;
            const shoulderY = clamp(
              ey - (halfH > 28 ? halfH * 0.5 : er * 0.35),
              minY,
              maxY,
            );
            const shoulderStepX = Math.max(minSpX, slot.boxWidth + OVERLAP_GAP_X + 2);
            const shoulderStepY = Math.max(minSpY, slot.boxHeight + OVERLAP_GAP_Y + 2);
            const rawLowerShoulderY = shoulderY + shoulderStepY;
            const hasLowerShoulderY =
              isLargeBoss &&
              rawLowerShoulderY <= maxY &&
              rawLowerShoulderY <= ey + er + halfH + 6;
            const upperShoulderStepY = Math.max(er + halfH + 8, slot.boxHeight + OVERLAP_GAP_Y + 4);
            const rawUpperShoulderY = isLargeBoss
              ? Math.max(minY, shoulderY - upperShoulderStepY)
              : curY;
            const hasUpperShoulderY = shoulderY - rawUpperShoulderY > 1e-4;
            const rawBelowY =
              ey + er + halfH + (isLargeBoss ? BELOW_FEET_GAP_Y : computeNonBossBelowFeetGapY(botClear));
            const belowY = rawBelowY <= maxY ? rawBelowY : -1;
            const canFitFlank =
              this.corridorActive && this.canFitOutsideCorridor(halfW, minX, maxX);
            const avoidCorr =
              this.corridorActive && this.canAvoidCorridor(halfW, halfH, minX, maxX, maxY);
            const entityInCorridor =
              avoidCorr &&
              canFitFlank &&
              ex + er > this.corridorMinX &&
              ex - er < this.corridorMaxX;

            const preOrigX = colStartX[k]!;
            const preOrigY = colStartY[k]!;
            const pass1Dx = curX - preOrigX;
            const pass1Dy = curY - preOrigY;
            const pass1DistSq = pass1Dx * pass1Dx + pass1Dy * pass1Dy;
            const enforcePass2Cap =
              (slot.rendered || slot.ageMs > 0) &&
              slot.revealDelayMs <= 0 &&
              pass1DistSq <= MAX_STD_FRAME_DISP_SQ + 1e-6;
            let nextX = curX;
            let nextY = curY;
            let dodgedEntity = false;
            let dodgedBelowEntity = false;
            let fallbackX = curX;
            let fallbackY = curY;
            let fallbackBelowEntity = false;
            let fallbackDistSq = Number.POSITIVE_INFINITY;

            // Boss rows: 0=natural shoulderY, 1=lowerShoulderY, 2=upperShoulderY, 3=below-feet.
            // Non-Boss rows: 0=natural shoulderY, 1=below-feet, 2=upper curY shoulder (if below-feet exceeded 136px).
            const totalRows = isLargeBoss ? 4 : 3;
            for (let row = 0; row < totalRows && !dodgedEntity; row += 1) {
              const isBelowRow = isLargeBoss ? row === 3 : row === 1;
              let rowY = shoulderY;
              if (!isBelowRow) {
                if (isLargeBoss && row === 1) {
                  if (!hasLowerShoulderY) {
                    continue;
                  }
                  rowY = rawLowerShoulderY;
                } else if (row === 2) {
                  if (!hasUpperShoulderY) {
                    continue;
                  }
                  rowY = rawUpperShoulderY;
                }
              }
              const maxPi = isBelowRow ? (isLargeBoss ? 3 : 1) : isLargeBoss ? 10 : 8;
              for (let pi = 0; pi < maxPi; pi += 1) {
                let candX = curX;
                let candY = rowY;
                let isBelow = false;
                if (!isBelowRow) {
                  switch (pi) {
                    case 0:
                      candX = ex + prefSide * wideOffX;
                      break;
                    case 1:
                      candX = ex + prefSide * tightOffX;
                      break;
                    case 2:
                      candX = ex + oppSide * wideOffX;
                      break;
                    case 3:
                      candX = ex + oppSide * tightOffX;
                      break;
                    case 4:
                    case 5: {
                      if (!entityInCorridor) {
                        continue;
                      }
                      const side = pi === 4 ? prefSide : oppSide;
                      const flankX =
                        side === 1
                          ? this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX
                          : this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
                      const natWideX = ex + side * wideOffX;
                      const delta = flankX - natWideX;
                      if (
                        (delta < 0 ? -delta : delta) > BOSS_SHOULDER_CORRIDOR_NUDGE_PX ||
                        (side === 1 ? flankX < ex + er + halfW : flankX > ex - er - halfW)
                      ) {
                        continue;
                      }
                      candX = flankX;
                      break;
                    }
                    case 6:
                    case 7: {
                      if (!isLargeBoss || row > 0) {
                        continue;
                      }
                      const side = pi === 6 ? prefSide : oppSide;
                      if (side === 1 ? ex + tightOffX <= maxX : ex - tightOffX >= minX) {
                        continue;
                      }
                      candX = side === 1 ? maxX : minX;
                      const signedDistEx = side === 1 ? candX - ex : ex - candX;
                      if (signedDistEx < coreR + halfW + SHOULDER_TIGHT_GAP_X) {
                        continue;
                      }
                      break;
                    }
                    default: {
                      const side = pi === 8 ? prefSide : oppSide;
                      candX = ex + side * (wideOffX + shoulderStepX);
                      break;
                    }
                  }
                } else {
                  if (belowY < minY || belowY > maxY) {
                    continue;
                  }
                  const belowStepX = Math.max(minSpX, slot.boxWidth + OVERLAP_GAP_X);
                  candX =
                    pi === 0
                      ? clamp(ex, minX, maxX)
                      : pi === 1
                        ? clamp(ex + prefSide * belowStepX, minX, maxX)
                        : clamp(ex + oppSide * belowStepX, minX, maxX);
                  candY = belowY;
                  isBelow = true;
                  if (avoidCorr && this.overlapsCorridor(candX, candY, halfW, halfH)) {
                    if (canFitFlank) {
                      candX = this.projectToCorridorFlankX(candX, halfW, minX, maxX, prefSide);
                    } else {
                      continue;
                    }
                  }
                }
                if (candX < minX || candX > maxX || candY < minY || candY > maxY) {
                  continue;
                }
                if (avoidCorr && this.overlapsCorridor(candX, candY, halfW, halfH)) {
                  continue;
                }
                if (
                  this.overlapsEntityBody(
                    candX,
                    candY,
                    halfW,
                    halfH,
                    ex,
                    ey,
                    er,
                    topClear,
                    botClear,
                    barHalfW,
                  )
                ) {
                  continue;
                }
                if (
                  !isLargeBoss &&
                  this.bossSilhouetteActive &&
                  this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH)
                ) {
                  continue;
                }
                if (this.overlapsNonBossFlippedBar(candX, candY, halfW, halfH)) {
                  continue;
                }
                if (
                  !this.overlapsOtherRevealed(
                    activeLen,
                    k,
                    candX,
                    candY,
                    slot.boxWidth,
                    slot.boxHeight,
                    minSpX,
                    minSpY,
                  )
                ) {
                  const dxEntity = candX - ex;
                  const candBelowEntity =
                    isBelow &&
                    (dxEntity < 0 ? -dxEntity : dxEntity) < halfW + bodyHalfX &&
                    candY > ey &&
                    candY - slot.risePx < ey + halfH + bodyBotR;
                  const fdx = candX - preOrigX;
                  const fdy = candY - preOrigY;
                  const candDistSq = fdx * fdx + fdy * fdy;
                  if (candDistSq <= MAX_STD_FRAME_DISP_SQ + 1e-6) {
                    nextX = candX;
                    nextY = candY;
                    dodgedEntity = true;
                    dodgedBelowEntity = candBelowEntity;
                    break;
                  }
                  if (candDistSq < fallbackDistSq) {
                    fallbackDistSq = candDistSq;
                    fallbackX = candX;
                    fallbackY = candY;
                    fallbackBelowEntity = candBelowEntity;
                  }
                }
              }
            }
            if (!dodgedEntity && fallbackDistSq < Number.POSITIVE_INFINITY) {
              if (!enforcePass2Cap) {
                nextX = fallbackX;
                nextY = fallbackY;
                dodgedEntity = true;
                dodgedBelowEntity = fallbackBelowEntity;
              } else {
                // Already-visible slot with Pass-1 lift <= MAX_STD_FRAME_DISP: never teleport > 136px
                // on fallbackDistSq ([R63-D2]). First try axis-preserving projections into the 136px disk
                // around (preOrigX, preOrigY) that clear entity/Boss/corridor/neighbors in one frame.
                const fbFdy = fallbackY - preOrigY;
                const fbAbsFdy = fbFdy < 0 ? -fbFdy : fbFdy;
                const tightHullEdgeOffX = bodyHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
                for (let ax = 0; ax < 3 && !dodgedEntity; ax += 1) {
                  const projX =
                    ax === 0
                      ? fallbackX
                      : ax === 1
                        ? ex + prefSide * tightHullEdgeOffX
                        : ex + oppSide * tightHullEdgeOffX;
                  if (projX < minX || projX > maxX) {
                    continue;
                  }
                  const pfdx = projX - preOrigX;
                  const pAbsFdx = pfdx < 0 ? -pfdx : pfdx;
                  if (pAbsFdx > MAX_STD_FRAME_DISP - 1e-4) {
                    continue;
                  }
                  const maxProjDy = Math.sqrt(Math.max(0, MAX_STD_FRAME_DISP_SQ - pfdx * pfdx));
                  const projY = clamp(
                    clamp(fallbackY, preOrigY - maxProjDy, preOrigY + maxProjDy),
                    minY,
                    maxY,
                  );
                  const pdy = projY - preOrigY;
                  if (
                    pfdx * pfdx + pdy * pdy <= MAX_STD_FRAME_DISP_SQ + 1e-6 &&
                    !(avoidCorr && this.overlapsCorridor(projX, projY, halfW, halfH)) &&
                    !this.overlapsEntityBody(
                      projX,
                      projY,
                      halfW,
                      halfH,
                      ex,
                      ey,
                      er,
                      topClear,
                      botClear,
                      barHalfW,
                    ) &&
                    !(
                      !isLargeBoss &&
                      this.bossSilhouetteActive &&
                      this.overlapsPaddedBossSilhouette(projX, projY, halfW, halfH)
                    ) &&
                    !this.overlapsNonBossFlippedBar(projX, projY, halfW, halfH) &&
                    !this.overlapsOtherRevealed(
                      activeLen,
                      k,
                      projX,
                      projY,
                      slot.boxWidth,
                      slot.boxHeight,
                      minSpX,
                      minSpY,
                    )
                  ) {
                    const dxEntity = projX - ex;
                    nextX = projX;
                    nextY = projY;
                    dodgedEntity = true;
                    dodgedBelowEntity =
                      (dxEntity < 0 ? -dxEntity : dxEntity) < halfW + bodyHalfX &&
                      projY > ey &&
                      projY - slot.risePx < ey + halfH + bodyBotR;
                  }
                }
                if (!dodgedEntity && fbAbsFdy <= MAX_STD_FRAME_DISP - 1e-4) {
                  const maxProjDx = Math.sqrt(Math.max(0, MAX_STD_FRAME_DISP_SQ - fbFdy * fbFdy));
                  const projX = clamp(
                    clamp(fallbackX, preOrigX - maxProjDx, preOrigX + maxProjDx),
                    minX,
                    maxX,
                  );
                  const pdx = projX - preOrigX;
                  if (
                    pdx * pdx + fbFdy * fbFdy <= MAX_STD_FRAME_DISP_SQ + 1e-6 &&
                    !(avoidCorr && this.overlapsCorridor(projX, fallbackY, halfW, halfH)) &&
                    !this.overlapsEntityBody(
                      projX,
                      fallbackY,
                      halfW,
                      halfH,
                      ex,
                      ey,
                      er,
                      topClear,
                      botClear,
                      barHalfW,
                    ) &&
                    !(
                      !isLargeBoss &&
                      this.bossSilhouetteActive &&
                      this.overlapsPaddedBossSilhouette(projX, fallbackY, halfW, halfH)
                    ) &&
                    !this.overlapsNonBossFlippedBar(projX, fallbackY, halfW, halfH) &&
                    !this.overlapsOtherRevealed(
                      activeLen,
                      k,
                      projX,
                      fallbackY,
                      slot.boxWidth,
                      slot.boxHeight,
                      minSpX,
                      minSpY,
                    )
                  ) {
                    const dxEntity = projX - ex;
                    nextX = projX;
                    nextY = fallbackY;
                    dodgedEntity = true;
                    dodgedBelowEntity =
                      fallbackBelowEntity &&
                      (dxEntity < 0 ? -dxEntity : dxEntity) < halfW + bodyHalfX &&
                      fallbackY > ey &&
                      fallbackY - slot.risePx < ey + halfH + bodyBotR;
                  }
                }
                if (!dodgedEntity) {
                  // Bounded step along cur -> fallback strictly inside (MAX_STD_FRAME_DISP - 2) disk
                  const stepCap = MAX_STD_FRAME_DISP - 2;
                  const vx = fallbackX - curX;
                  const vy = fallbackY - curY;
                  const qa = vx * vx + vy * vy;
                  const qc = pass1DistSq - stepCap * stepCap;
                  if (qa > 1e-6 && qc < 0) {
                    const qb = 2 * (pass1Dx * vx + pass1Dy * vy);
                    const qDisc = qb * qb - 4 * qa * qc;
                    const tMax = qDisc > 0 ? Math.min(1, (-qb + Math.sqrt(qDisc)) / (2 * qa)) : 0;
                    if (tMax > 1e-4) {
                      for (let si = 0; si < 3; si += 1) {
                        const t = tMax * (1 - si * 0.15);
                        const sx = curX + vx * t;
                        const sy = curY + vy * t;
                        if (sx < minX || sx > maxX || sy < minY || sy > maxY) {
                          continue;
                        }
                        const sfdx = sx - preOrigX;
                        const sfdy = sy - preOrigY;
                        if (sfdx * sfdx + sfdy * sfdy > MAX_STD_FRAME_DISP_SQ + 1e-6) {
                          continue;
                        }
                        if (avoidCorr && this.overlapsCorridor(sx, sy, halfW, halfH)) {
                          continue;
                        }
                        if (
                          !isLargeBoss &&
                          this.bossSilhouetteActive &&
                          this.overlapsPaddedBossSilhouette(sx, sy, halfW, halfH)
                        ) {
                          continue;
                        }
                        if (this.overlapsNonBossFlippedBar(sx, sy, halfW, halfH)) {
                          continue;
                        }
                        if (
                          !this.overlapsOtherRevealed(
                            activeLen,
                            k,
                            sx,
                            sy,
                            slot.boxWidth,
                            slot.boxHeight,
                            minSpX,
                            minSpY,
                          )
                        ) {
                          nextX = sx;
                          nextY = sy;
                          dodgedEntity = true;
                          dodgedBelowEntity = false;
                          break;
                        }
                      }
                    }
                  }
                }
              }
            }

            if (dodgedEntity && (nextX !== curX || nextY !== curY)) {
              const dx = nextX - curX;
              const dy = nextY - curY;
              slot.x = nextX;
              slot.y = nextY;
              slot.startX += dx;
              slot.startY += dy;
              if (dodgedBelowEntity && slot.risePx > BELOW_FEET_MAX_RISE_PX) {
                const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
                const easedRise = 1 - Math.pow(1 - progress, 4);
                slot.startY -= (slot.risePx - BELOW_FEET_MAX_RISE_PX) * easedRise;
                slot.risePx = BELOW_FEET_MAX_RISE_PX;
              }
              if (isLargeBoss) {
                this.alignDriftAwayFromBoss(slot);
              } else {
                this.alignDriftAwayFromOwnBody(slot);
                if (this.bossSilhouetteActive) {
                  this.alignDriftAwayFromBossSilhouette(slot);
                }
              }
              if (this.corridorActive) {
                this.alignDriftAwayFromCorridor(slot);
              }
              movedAny = true;
            }
          }
        }
      }
    } else if (bottomLift > 0) {
      let hasPrev = false;
      let prevOrigY = 0;
      let prevTargetY = 0;
      for (let k = activeLen - 1; k >= 0; k -= 1) {
        if (colHasRect[k] !== 1) {
          continue;
        }
        const slot = this.slots[activeIndices[k]!]!;
        const origX = slot.x;
        const origY = slot.y;
        const minX = colMinX[k]!;
        const maxX = colMaxX[k]!;
        const minY = colMinY[k]!;
        const maxY = colMaxY[k]!;

        let rawTargetY: number;
        if (!hasPrev) {
          rawTargetY = origY - bottomLift;
        } else {
          const origGap = prevOrigY - origY;
          const stepGap = origGap < safeClusterGap ? origGap : safeClusterGap;
          const pushedY = prevTargetY - stepGap;
          rawTargetY = origY < pushedY ? origY : pushedY;
        }

        const nextX = clamp(origX, minX, maxX);
        const nextY = clamp(rawTargetY, minY, maxY);
        hasPrev = true;
        prevOrigY = origY;
        prevTargetY = nextY;

        if (nextX !== origX || nextY !== origY) {
          const dx = nextX - origX;
          const dy = nextY - origY;
          slot.x = nextX;
          slot.y = nextY;
          slot.startX += dx;
          slot.startY += dy;
          movedAny = true;
        }
      }
    } else {
      for (let k = 0; k < activeLen; k += 1) {
        if (colHasRect[k] !== 1) {
          continue;
        }
        const slot = this.slots[activeIndices[k]!]!;
        const origX = slot.x;
        const nextX = clamp(origX, colMinX[k]!, colMaxX[k]!);
        if (nextX !== origX) {
          const dx = nextX - origX;
          slot.x = nextX;
          slot.startX += dx;
          movedAny = true;
        }
      }
    }

    if (movedAny) {
      this.relocBackoffFrames.fill(0);
      this.corridorBackoffFrames.fill(0);
      this.bossSilhouetteBackoffFrames.fill(0);
      this.nonBossFlippedBarBackoffFrames.fill(0);
      this.syncNonBossFlippedBarBackoffAnchor();
      if (this.bossSilhouetteActive) {
        this.hasBossSilhouetteBackoffAnchor = true;
        this.bossSilhouetteBackoffAnchorX = this.bossSilhouetteX;
        this.bossSilhouetteBackoffAnchorY = this.bossSilhouetteY;
        this.bossSilhouetteBackoffAnchorHalfX = this.bossSilhouetteHalfX;
        this.bossSilhouetteBackoffAnchorTop = this.bossSilhouetteTopExtent;
        this.bossSilhouetteBackoffAnchorBottom = this.bossSilhouetteBottomExtent;
      }
      const largeFrameSyncOrigin = this.largeFrameSyncOrigin;
      for (let k = 0; k < activeLen; k += 1) {
        const slotIdx = activeIndices[k]!;
        const slot = this.slots[slotIdx]!;
        if ((!slot.rendered && slot.ageMs <= 0) || slot.revealDelayMs > 0) {
          hasFrameSyncOrigin[slotIdx] = 0;
          largeFrameSyncOrigin[slotIdx] = 0;
          continue;
        }
        const fdx = slot.x - colStartX[k]!;
        const fdy = slot.y - colStartY[k]!;
        const movedSq = fdx * fdx + fdy * fdy;
        if (movedSq > 1e-8) {
          if (movedSq <= MAX_STD_FRAME_DISP_SQ + 1e-6) {
            frameSyncOriginX[slotIdx] = colStartX[k]!;
            frameSyncOriginY[slotIdx] = colStartY[k]!;
            hasFrameSyncOrigin[slotIdx] = 1;
            largeFrameSyncOrigin[slotIdx] = movedSq >= LARGE_FRAME_SYNC_ORIGIN_PX_SQ ? 1 : 0;
          } else {
            hasFrameSyncOrigin[slotIdx] = 0;
            largeFrameSyncOrigin[slotIdx] = 0;
          }
        }
      }
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  private hasActiveSlot(): boolean {
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.active && !isSlotPoisonedOrExpired(slot)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Configures a vertical corridor exclusion band `[minX, maxX]` from road top down to `maxY`
   * (e.g. Tidebringer Boss entrance warning lane). Popups that physically fit on either flank
   * route outside `[minX, maxX]` while keeping strict road containment and 0-overlap guarantees.
   * Dirty-checked and zero-GC so 60Hz callers incur zero unnecessary work when values are unchanged.
   * Like `roadBounds`, corridor exclusion persists across `clear()` until `clearCorridorExclusion()`.
   */
  setCorridorExclusion(minX: number, maxX: number, maxY?: number): void {
    if (!isSafeDamageCoord(minX) || !isSafeDamageCoord(maxX) || minX >= maxX) {
      this.clearCorridorExclusion();
      return;
    }
    const nextMaxY =
      maxY !== undefined && isSafeDamageCoord(maxY) ? maxY : Number.POSITIVE_INFINITY;
    if (
      this.corridorActive &&
      this.corridorMinX === minX &&
      this.corridorMaxX === maxX &&
      this.corridorMaxY === nextMaxY
    ) {
      return;
    }
    const wasCorridorActive = this.corridorActive;
    this.corridorActive = true;
    this.corridorMinX = minX;
    this.corridorMaxX = maxX;
    this.corridorMaxY = nextMaxY;
    this.relocBackoffFrames.fill(0);
    this.corridorBackoffFrames.fill(0);
    if (this.hasActiveSlot()) {
      if (!wasCorridorActive) {
        this.corridorJustActivated = true;
      }
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    } else {
      this.corridorJustActivated = false;
    }
  }

  /**
   * Explicitly clears any active corridor exclusion band. Dirty-checked and zero-GC.
   */
  clearCorridorExclusion(): void {
    if (!this.corridorActive) {
      return;
    }
    this.corridorActive = false;
    this.corridorJustActivated = false;
    this.corridorMinX = 0;
    this.corridorMaxX = 0;
    this.corridorMaxY = Number.POSITIVE_INFINITY;
    this.relocBackoffFrames.fill(0);
    this.corridorBackoffFrames.fill(0);
    if (this.hasActiveSlot()) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  /**
   * Configures the active Boss visual hull silhouette exclusion box for non-Boss escort popups.
   * Optional `extents` override the default `(0.9r, 1.0r, 0.85r)` hull box when real Boss armor
   * wings, crown spikes, or lower jaw extend further (e.g. `1.12r / 1.08r / 1.18r`).
   * Non-finite coordinates or non-positive radius clear the exclusion. Dirty-checked and zero-GC.
   */
  setBossSilhouetteExclusion(
    x: number,
    y: number,
    radius: number,
    extents?: BossSilhouetteExtents,
  ): void {
    if (!isSafeDamageCoord(x) || !isSafeDamageCoord(y) || !isSafeDamageCoord(radius) || radius <= 0) {
      this.clearBossSilhouetteExclusion();
      return;
    }
    const rawHalfW = extents?.halfWidth;
    const rawTopExt = extents?.topExtent;
    const rawBotExt = extents?.bottomExtent;
    const nextHalfX =
      rawHalfW !== undefined && isSafeDamageCoord(rawHalfW) && rawHalfW > 0
        ? rawHalfW
        : radius * BOSS_CROWN_WIDTH_RATIO;
    const nextTopExtent =
      rawTopExt !== undefined && isSafeDamageCoord(rawTopExt) && rawTopExt > 0 ? rawTopExt : radius;
    const nextBottomExtent =
      rawBotExt !== undefined && isSafeDamageCoord(rawBotExt) && rawBotExt > 0
        ? rawBotExt
        : radius * BOSS_SILHOUETTE_BOTTOM_RATIO;
    if (
      this.bossSilhouetteActive &&
      this.bossSilhouetteX === x &&
      this.bossSilhouetteY === y &&
      this.bossSilhouetteRadius === radius &&
      this.bossSilhouetteHalfX === nextHalfX &&
      this.bossSilhouetteTopExtent === nextTopExtent &&
      this.bossSilhouetteBottomExtent === nextBottomExtent
    ) {
      return;
    }
    const wasActive = this.bossSilhouetteActive;
    const prevBossX = this.bossSilhouetteX;
    const prevBossY = this.bossSilhouetteY;
    const prevBossHalfX = this.bossSilhouetteHalfX;
    const prevBossTopExtent = this.bossSilhouetteTopExtent;
    const prevBossBottomExtent = this.bossSilhouetteBottomExtent;
    this.bossSilhouetteActive = true;
    this.bossSilhouetteX = x;
    this.bossSilhouetteY = y;
    this.bossSilhouetteRadius = radius;
    this.bossSilhouetteHalfX = nextHalfX;
    this.bossSilhouetteTopExtent = nextTopExtent;
    this.bossSilhouetteBottomExtent = nextBottomExtent;

    if (!wasActive || !this.hasBossSilhouetteBackoffAnchor) {
      this.hasBossSilhouetteBackoffAnchor = true;
      this.bossSilhouetteBackoffAnchorX = x;
      this.bossSilhouetteBackoffAnchorY = y;
      this.bossSilhouetteBackoffAnchorHalfX = nextHalfX;
      this.bossSilhouetteBackoffAnchorTop = nextTopExtent;
      this.bossSilhouetteBackoffAnchorBottom = nextBottomExtent;
    } else {
      const moveDx = x - this.bossSilhouetteBackoffAnchorX;
      const moveDy = y - this.bossSilhouetteBackoffAnchorY;
      const halfXDelta = nextHalfX - this.bossSilhouetteBackoffAnchorHalfX;
      const topDelta = nextTopExtent - this.bossSilhouetteBackoffAnchorTop;
      const botDelta = nextBottomExtent - this.bossSilhouetteBackoffAnchorBottom;
      if (
        moveDx * moveDx + moveDy * moveDy > BOSS_SILHOUETTE_MOVE_RESET_PX_SQ ||
        (halfXDelta < 0 ? -halfXDelta : halfXDelta) > BOSS_SILHOUETTE_MOVE_RESET_PX ||
        (topDelta < 0 ? -topDelta : topDelta) > BOSS_SILHOUETTE_MOVE_RESET_PX ||
        (botDelta < 0 ? -botDelta : botDelta) > BOSS_SILHOUETTE_MOVE_RESET_PX
      ) {
        this.bossSilhouetteBackoffFrames.fill(0);
        this.bossSilhouetteBackoffAnchorX = x;
        this.bossSilhouetteBackoffAnchorY = y;
        this.bossSilhouetteBackoffAnchorHalfX = nextHalfX;
        this.bossSilhouetteBackoffAnchorTop = nextTopExtent;
        this.bossSilhouetteBackoffAnchorBottom = nextBottomExtent;
      }
    }

    const paddedHalfX = nextHalfX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = y - nextTopExtent - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = y + nextBottomExtent + BOSS_CROWN_CLAMP_PAD_PX;

    let dirty = false;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active || isSlotPoisonedOrExpired(slot) || slot.revealDelayMs > 0) {
        continue;
      }
      if (slot.hasEntityAnchor && slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
        continue;
      }
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;
      const dx = slot.x - x;
      const absDx = dx < 0 ? -dx : dx;
      const nearPadded =
        absDx < halfW + paddedHalfX &&
        slot.y + halfH > paddedTopY &&
        slot.y - halfH < paddedBotY;
      if (wasActive && nearPadded) {
        const rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
        const beforeX = slot.x;
        const beforeY = slot.y;
        const originX =
          this.hasFrameSyncOrigin[i] === 1 ? this.frameSyncOriginX[i]! : beforeX;
        const originY =
          this.hasFrameSyncOrigin[i] === 1 ? this.frameSyncOriginY[i]! : beforeY;
        this.holdSlotOutsideBossSilhouette(
          slot,
          beforeX,
          beforeY,
          originX,
          originY,
          prevBossX,
          prevBossY,
          prevBossHalfX,
          prevBossTopExtent,
          prevBossBottomExtent,
          rect,
          true,
        );
        if (slot.x !== beforeX || slot.y !== beforeY) {
          if (this.hasFrameSyncOrigin[i] === 0) {
            this.frameSyncOriginX[i] = beforeX;
            this.frameSyncOriginY[i] = beforeY;
            this.hasFrameSyncOrigin[i] = 1;
          }
          const syncDx = slot.x - this.frameSyncOriginX[i]!;
          const syncDy = slot.y - this.frameSyncOriginY[i]!;
          this.largeFrameSyncOrigin[i] =
            syncDx * syncDx + syncDy * syncDy >= LARGE_FRAME_SYNC_ORIGIN_PX_SQ ? 1 : 0;
          slot.sepOffsetX += slot.x - beforeX;
          slot.sepOffsetY += slot.y - beforeY;
          this.relocBackoffFrames[i] = 0;
          dirty = true;
        }
      }
      this.alignDriftAwayFromBossSilhouette(slot);
      if (
        !dirty &&
        nearPadded &&
        (!wasActive || this.bossSilhouetteBackoffFrames[i]! === 0) &&
        this.overlapsBossSilhouette(slot.x, slot.y, halfW, halfH)
      ) {
        dirty = true;
      }
    }

    if (!wasActive) {
      this.relocBackoffFrames.fill(0);
      this.bossSilhouetteBackoffFrames.fill(0);
      this.bossSilhouetteJustActivated = dirty;
    }

    if (dirty) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  /**
   * Explicitly clears any active Boss hull silhouette exclusion box. Dirty-checked and zero-GC.
   */
  clearBossSilhouetteExclusion(): void {
    if (!this.bossSilhouetteActive) {
      return;
    }
    this.bossSilhouetteActive = false;
    this.bossSilhouetteJustActivated = false;
    this.bossSilhouetteX = 0;
    this.bossSilhouetteY = 0;
    this.bossSilhouetteRadius = 0;
    this.bossSilhouetteHalfX = 0;
    this.bossSilhouetteTopExtent = 0;
    this.bossSilhouetteBottomExtent = 0;
    this.hasBossSilhouetteBackoffAnchor = false;
    this.bossSilhouetteBackoffAnchorX = 0;
    this.bossSilhouetteBackoffAnchorY = 0;
    this.bossSilhouetteBackoffAnchorHalfX = 0;
    this.bossSilhouetteBackoffAnchorTop = 0;
    this.bossSilhouetteBackoffAnchorBottom = 0;
    this.bossSilhouetteBackoffFrames.fill(0);
    if (this.hasActiveSlot()) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  /**
   * Configures up to `MAX_NON_BOSS_FLIPPED_BARS` (16) flat `[minX, maxX, minY, maxY]` exclusion
   * rectangles for top-edge non-Boss `flippedBelow` HP bars. Dirty-checked (`epsilon = 1e-3`)
   * and strictly zero-GC so 60Hz callers pay O(1) when unchanged and mid/bottom-road popups skip
   * intersection checks via `nonBossFlippedBarMaxY`.
   */
  setNonBossFlippedBarExclusions(
    rectsFlat: Float64Array | readonly number[] | null | undefined,
    count: number,
  ): void {
    let validCount = 0;
    let nextMaxY = Number.NEGATIVE_INFINITY;
    const staging = this.nonBossFlippedBarStaging;

    if (rectsFlat != null && Number.isFinite(count) && count > 0) {
      const clampedCount =
        count > MAX_NON_BOSS_FLIPPED_BARS ? MAX_NON_BOSS_FLIPPED_BARS : Math.floor(count);
      const availRects = Math.floor(rectsFlat.length / 4);
      const limit = clampedCount < availRects ? clampedCount : availRects;
      for (let i = 0; i < limit; i += 1) {
        const base = i * 4;
        const minX = rectsFlat[base]!;
        const maxX = rectsFlat[base + 1]!;
        const minY = rectsFlat[base + 2]!;
        const maxY = rectsFlat[base + 3]!;
        if (
          !isSafeDamageCoord(minX) ||
          !isSafeDamageCoord(maxX) ||
          !isSafeDamageCoord(minY) ||
          !isSafeDamageCoord(maxY) ||
          maxX <= minX ||
          maxY <= minY
        ) {
          continue;
        }
        const outBase = validCount * 4;
        staging[outBase] = minX;
        staging[outBase + 1] = maxX;
        staging[outBase + 2] = minY;
        staging[outBase + 3] = maxY;
        if (maxY > nextMaxY) {
          nextMaxY = maxY;
        }
        validCount += 1;
      }
    }

    const stored = this.nonBossFlippedBarRects;
    let changed = validCount !== this.nonBossFlippedBarCount;
    if (!changed) {
      const len = validCount * 4;
      for (let i = 0; i < len; i += 1) {
        const delta = staging[i]! - stored[i]!;
        if ((delta < 0 ? -delta : delta) > NON_BOSS_FLIPPED_BAR_DIRTY_EPS) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) {
      return;
    }

    const prevCount = this.nonBossFlippedBarCount;
    const prevMaxY = this.nonBossFlippedBarMaxY;
    const copyLen = validCount * 4;
    if (validCount === 0) {
      this.nonBossFlippedBarCount = 0;
      this.nonBossFlippedBarMaxY = Number.NEGATIVE_INFINITY;
      this.nonBossFlippedBarBackoffAnchorCount = 0;
      this.nonBossFlippedBarBackoffFrames.fill(0);
      return;
    }

    const anchor = this.nonBossFlippedBarBackoffAnchor;
    let shouldResetBackoff = validCount !== this.nonBossFlippedBarBackoffAnchorCount;
    if (!shouldResetBackoff) {
      for (let i = 0; i < copyLen; i += 1) {
        const delta = staging[i]! - anchor[i]!;
        if ((delta < 0 ? -delta : delta) > NON_BOSS_FLIPPED_BAR_MOVE_RESET_PX) {
          shouldResetBackoff = true;
          break;
        }
      }
    }
    if (shouldResetBackoff) {
      this.nonBossFlippedBarBackoffFrames.fill(0);
      for (let i = 0; i < copyLen; i += 1) {
        anchor[i] = staging[i]!;
      }
      this.nonBossFlippedBarBackoffAnchorCount = validCount;
    }

    let dirty = false;
    if (prevCount > 0) {
      const backoff = this.nonBossFlippedBarBackoffFrames;
      for (let i = 0; i < this.slots.length; i += 1) {
        const slot = this.slots[i];
        if (!slot || !slot.active || isSlotPoisonedOrExpired(slot) || slot.revealDelayMs > 0) {
          continue;
        }
        if (backoff[i]! > 0) {
          continue;
        }
        const halfH = slot.boxHeight * 0.5;
        if (slot.y - halfH > nextMaxY) {
          continue;
        }
        const halfW = slot.boxWidth * 0.5;
        if (!this.overlapsBarRects(staging, validCount, nextMaxY, slot.x, slot.y, halfW, halfH)) {
          continue;
        }
        if (
          (slot.rendered || slot.ageMs > 0) &&
          !this.overlapsBarRects(stored, prevCount, prevMaxY, slot.x, slot.y, halfW, halfH)
        ) {
          const rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
          const beforeX = slot.x;
          const beforeY = slot.y;
          this.holdSlotOutsideNonBossFlippedBars(
            slot,
            i,
            beforeX,
            beforeY,
            rect,
            stored,
            prevCount,
            staging,
            validCount,
            nextMaxY,
          );
          if (slot.x !== beforeX || slot.y !== beforeY) {
            if (this.hasFrameSyncOrigin[i] === 0) {
              this.frameSyncOriginX[i] = beforeX;
              this.frameSyncOriginY[i] = beforeY;
              this.hasFrameSyncOrigin[i] = 1;
            }
            const syncDx = slot.x - this.frameSyncOriginX[i]!;
            const syncDy = slot.y - this.frameSyncOriginY[i]!;
            this.largeFrameSyncOrigin[i] =
              syncDx * syncDx + syncDy * syncDy >= LARGE_FRAME_SYNC_ORIGIN_PX_SQ ? 1 : 0;
            slot.sepOffsetX += slot.x - beforeX;
            slot.sepOffsetY += slot.y - beforeY;
            this.relocBackoffFrames[i] = 0;
            dirty = true;
            continue;
          }
        }
        dirty = true;
      }
    }

    for (let i = 0; i < copyLen; i += 1) {
      stored[i] = staging[i]!;
    }
    this.nonBossFlippedBarCount = validCount;
    this.nonBossFlippedBarMaxY = nextMaxY;

    if (prevCount === 0) {
      for (let i = 0; i < this.slots.length; i += 1) {
        const slot = this.slots[i];
        if (!slot || !slot.active || isSlotPoisonedOrExpired(slot) || slot.revealDelayMs > 0) {
          continue;
        }
        const halfH = slot.boxHeight * 0.5;
        if (slot.y - halfH > nextMaxY) {
          continue;
        }
        if (this.overlapsNonBossFlippedBar(slot.x, slot.y, slot.boxWidth * 0.5, halfH)) {
          dirty = true;
          break;
        }
      }
    }
    if (dirty) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  /**
   * Registers up to `MAX_NON_BOSS_SOFT_AVOID_BODIES` living non-Boss enemy bodies (`[cx, cy, r]`)
   * as spawn-time soft preferences so fresh popups steer off neighboring Ashling heads/eyes
   * without causing popup overlaps, mid-flight jumps, or per-frame heap allocations.
   * Invalid / `|coord| > MAX_DAMAGE_COORD_PX` / non-positive entries fail closed.
   */
  setNonBossBodyAvoidance(
    bodiesFlat: Float64Array | readonly number[] | null | undefined,
    count: number,
    targetIds?: readonly (string | null)[] | null,
  ): void {
    const prevCount = this.nonBossSoftAvoidCount;
    let validCount = 0;
    let nextMinY = Number.POSITIVE_INFINITY;
    let nextMaxY = Number.NEGATIVE_INFINITY;
    const dst = this.nonBossSoftAvoidBodies;
    const idDst = this.nonBossSoftAvoidTargetIds;

    if (bodiesFlat != null && Number.isFinite(count) && count > 0) {
      const clampedCount =
        count > MAX_NON_BOSS_SOFT_AVOID_BODIES ? MAX_NON_BOSS_SOFT_AVOID_BODIES : Math.floor(count);
      const avail = Math.floor(bodiesFlat.length / 3);
      const limit = clampedCount < avail ? clampedCount : avail;
      for (let i = 0; i < limit; i += 1) {
        const base = i * 3;
        const cx = bodiesFlat[base]!;
        const cy = bodiesFlat[base + 1]!;
        const r = bodiesFlat[base + 2]!;
        if (
          !isSafeDamageCoord(cx) ||
          !isSafeDamageCoord(cy) ||
          !Number.isFinite(r) ||
          r <= 0 ||
          r > MAX_NON_BOSS_SOFT_AVOID_RADIUS_PX
        ) {
          continue;
        }
        const paddedR = r + NON_BOSS_HULL_RIM_PAD_PX;
        const outBase = validCount * 3;
        dst[outBase] = cx;
        dst[outBase + 1] = cy;
        dst[outBase + 2] = paddedR;
        const rawId = targetIds != null && i < targetIds.length ? targetIds[i] : null;
        const entryId = typeof rawId === 'string' && rawId.length > 0 ? rawId : null;
        idDst[validCount] = entryId;
        const hasOverheadBar =
          entryId !== null && entryId !== '-1' && cy - r >= NON_BOSS_SOFT_BAR_MIN_TOP_Y;
        const loY = hasOverheadBar ? cy - r - NON_BOSS_SOFT_BAR_TOP_OFFSET_PX : cy - paddedR;
        const hiY = cy + paddedR;
        if (loY < nextMinY) nextMinY = loY;
        if (hiY > nextMaxY) nextMaxY = hiY;
        validCount += 1;
      }
    }

    for (let i = validCount; i < prevCount; i += 1) {
      idDst[i] = null;
    }
    this.nonBossSoftAvoidCount = validCount;
    this.nonBossSoftAvoidMinY = nextMinY;
    this.nonBossSoftAvoidMaxY = nextMaxY;
  }

  private resetSeededSoftFallback(): void {
    this.hasSeededSoftFb = false;
    this.seededSoftFbT0BodyArea = Number.POSITIVE_INFINITY;
    this.seededSoftFbBodyArea = Number.POSITIVE_INFINITY;
    this.seededSoftFbScore = Number.POSITIVE_INFINITY;
    this.seededSoftFbDistSq = Number.POSITIVE_INFINITY;
    this.seededSoftFbBelow = false;
  }

  private considerSeededSoftFallback(
    x: number,
    y: number,
    t0BodyArea: number,
    bodyArea: number,
    score: number,
    distSq: number,
    dirX: 1 | -1,
    placedBelow: boolean,
  ): void {
    const hadBest = this.hasSeededSoftFb;
    if (
      !isBetterSoftAvoidPathCandidate(
        t0BodyArea,
        bodyArea,
        score,
        distSq,
        this.seededSoftFbT0BodyArea,
        this.seededSoftFbBodyArea,
        this.seededSoftFbScore,
        this.seededSoftFbDistSq,
        hadBest,
      )
    ) {
      return;
    }
    const t0StrictlyBetter =
      !hadBest ||
      (t0BodyArea <= 1e-4 && this.seededSoftFbT0BodyArea > 1e-4) ||
      t0BodyArea < this.seededSoftFbT0BodyArea - 1e-4;
    const bodyStrictlyBetter =
      !hadBest ||
      t0StrictlyBetter ||
      (bodyArea <= 1e-4 && this.seededSoftFbBodyArea > 1e-4) ||
      bodyArea < this.seededSoftFbBodyArea - 1e-4;
    this.hasSeededSoftFb = true;
    this.seededSoftFbX = x;
    this.seededSoftFbY = y;
    if (!hadBest || t0BodyArea < this.seededSoftFbT0BodyArea) {
      this.seededSoftFbT0BodyArea = t0BodyArea;
    }
    if (t0StrictlyBetter || bodyArea < this.seededSoftFbBodyArea) {
      this.seededSoftFbBodyArea = bodyArea;
    }
    if (bodyStrictlyBetter || score < this.seededSoftFbScore) {
      this.seededSoftFbScore = score;
    }
    this.seededSoftFbDistSq = distSq;
    this.seededSoftFbDirX = dirX;
    this.seededSoftFbBelow = placedBelow;
  }

  private shouldSkipSoftAvoidEntry(
    entryId: string | null | undefined,
    bx: number,
    by: number,
    ownEntityX: number,
    ownEntityY: number,
    hasOwnEntity: boolean,
    ownTargetId: string | null,
  ): boolean {
    if (entryId === null || entryId === undefined || entryId === '-1') {
      return false;
    }
    if (ownTargetId !== null && entryId === ownTargetId) {
      return true;
    }
    if (ownTargetId === null && hasOwnEntity) {
      const odx = bx - ownEntityX;
      const ody = by - ownEntityY;
      if (odx > -1 && odx < 1 && ody > -1 && ody < 1) {
        return true;
      }
    }
    return false;
  }

  private evaluateSoftAvoidOverlap(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    ownEntityX: number,
    ownEntityY: number,
    hasOwnEntity: boolean,
    ownTargetId: string | null,
    out: { bodyArea: number; barArea: number },
  ): void {
    out.bodyArea = 0;
    out.barArea = 0;
    const count = this.nonBossSoftAvoidCount;
    if (count === 0 || cy + halfH < this.nonBossSoftAvoidMinY || cy - halfH > this.nonBossSoftAvoidMaxY) {
      return;
    }
    const bodies = this.nonBossSoftAvoidBodies;
    const ids = this.nonBossSoftAvoidTargetIds;
    const topY = cy - halfH;
    const botY = cy + halfH;
    let bodyArea = 0;
    let barArea = 0;
    for (let i = 0; i < count; i += 1) {
      const entryId = ids[i];
      const base = i * 3;
      const bx = bodies[base]!;
      const by = bodies[base + 1]!;
      if (
        this.shouldSkipSoftAvoidEntry(
          entryId,
          bx,
          by,
          ownEntityX,
          ownEntityY,
          hasOwnEntity,
          ownTargetId,
        )
      ) {
        continue;
      }
      const br = bodies[base + 2]!;
      const dx = cx - bx;
      const absDx = dx < 0 ? -dx : dx;
      const dy = cy - by;
      const absDy = dy < 0 ? -dy : dy;
      const reqX = halfW + br;
      const reqY = halfH + br;
      if (absDx < reqX && absDy < reqY) {
        bodyArea += (reqX - absDx) * (reqY - absDy);
      }
      if (entryId !== null && entryId !== undefined && entryId !== '-1') {
        const rawR = br - NON_BOSS_HULL_RIM_PAD_PX;
        if (rawR > 0 && by - rawR >= NON_BOSS_SOFT_BAR_MIN_TOP_Y) {
          const barTop = by - rawR - NON_BOSS_SOFT_BAR_TOP_OFFSET_PX;
          const barBot = by - rawR - NON_BOSS_SOFT_BAR_BOT_OFFSET_PX;
          if (botY > barTop && topY < barBot) {
            const barHalfW = Math.ceil(rawR * 1.125 + 1.5);
            const barHalfX =
              barHalfW > NON_BOSS_MIN_BAR_HALF_W_PX ? barHalfW : NON_BOSS_MIN_BAR_HALF_W_PX;
            const barReqX = halfW + barHalfX;
            if (absDx < barReqX) {
              const ovY = (botY < barBot ? botY : barBot) - (topY > barTop ? topY : barTop);
              if (ovY > 0) {
                barArea += (barReqX - absDx) * ovY;
              }
            }
          }
        }
      }
    }
    out.bodyArea = bodyArea;
    out.barArea = barArea;
  }

  private evaluateSoftAvoidPathScoreInto(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    risePx: number,
    entityAnchor: { readonly x: number; readonly y: number } | null,
    ownTargetId: string | null,
    out: { t0BodyArea: number; bodyArea: number; barArea: number; score: number },
  ): void {
    out.t0BodyArea = 0;
    out.bodyArea = 0;
    out.barArea = 0;
    out.score = 0;
    if (this.nonBossSoftAvoidCount === 0) {
      return;
    }
    const hasOwn = entityAnchor !== null;
    const ownX = hasOwn ? entityAnchor.x : 0;
    const ownY = hasOwn ? entityAnchor.y : 0;
    const scratch = this.softAvoidAreaScratch;
    this.evaluateSoftAvoidOverlap(cx, cy, halfW, halfH, ownX, ownY, hasOwn, ownTargetId, scratch);
    const t0BodyArea = scratch.bodyArea;
    let bodyArea = t0BodyArea;
    let barArea = scratch.barArea;
    if (risePx > 2) {
      this.evaluateSoftAvoidOverlap(
        cx,
        cy - risePx * 0.6,
        halfW,
        halfH,
        ownX,
        ownY,
        hasOwn,
        ownTargetId,
        scratch,
      );
      bodyArea += 0.5 * scratch.bodyArea;
      barArea += 0.5 * scratch.barArea;
    }
    out.t0BodyArea = t0BodyArea;
    out.bodyArea = bodyArea;
    out.barArea = barArea;
    out.score = bodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * barArea;
  }

  private overlapsNearbyNonBossBody(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    ownEntityX: number,
    ownEntityY: number,
    hasOwnEntity: boolean,
    ownTargetId: string | null,
  ): boolean {
    const count = this.nonBossSoftAvoidCount;
    if (count === 0 || cy + halfH < this.nonBossSoftAvoidMinY || cy - halfH > this.nonBossSoftAvoidMaxY) {
      return false;
    }
    const bodies = this.nonBossSoftAvoidBodies;
    const ids = this.nonBossSoftAvoidTargetIds;
    const topY = cy - halfH;
    const botY = cy + halfH;
    for (let i = 0; i < count; i += 1) {
      const entryId = ids[i];
      const base = i * 3;
      const bx = bodies[base]!;
      const by = bodies[base + 1]!;
      if (
        this.shouldSkipSoftAvoidEntry(
          entryId,
          bx,
          by,
          ownEntityX,
          ownEntityY,
          hasOwnEntity,
          ownTargetId,
        )
      ) {
        continue;
      }
      const br = bodies[base + 2]!;
      const dx = cx - bx;
      const absDx = dx < 0 ? -dx : dx;
      const dy = cy - by;
      const absDy = dy < 0 ? -dy : dy;
      if (absDx < halfW + br && absDy < halfH + br) {
        return true;
      }
      if (entryId !== null && entryId !== undefined && entryId !== '-1') {
        const rawR = br - NON_BOSS_HULL_RIM_PAD_PX;
        if (rawR > 0 && by - rawR >= NON_BOSS_SOFT_BAR_MIN_TOP_Y) {
          const barTop = by - rawR - NON_BOSS_SOFT_BAR_TOP_OFFSET_PX;
          const barBot = by - rawR - NON_BOSS_SOFT_BAR_BOT_OFFSET_PX;
          if (botY > barTop && topY < barBot) {
            const barHalfW = Math.ceil(rawR * 1.125 + 1.5);
            const barHalfX =
              barHalfW > NON_BOSS_MIN_BAR_HALF_W_PX ? barHalfW : NON_BOSS_MIN_BAR_HALF_W_PX;
            if (absDx < halfW + barHalfX) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  private overlapsNearbyNonBossPath(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    risePx: number,
    entityAnchor: { readonly x: number; readonly y: number } | null,
    ownTargetId: string | null,
  ): boolean {
    if (this.nonBossSoftAvoidCount === 0) {
      return false;
    }
    const hasOwn = entityAnchor !== null;
    const ownX = hasOwn ? entityAnchor.x : 0;
    const ownY = hasOwn ? entityAnchor.y : 0;
    if (this.overlapsNearbyNonBossBody(cx, cy, halfW, halfH, ownX, ownY, hasOwn, ownTargetId)) {
      return true;
    }
    if (risePx > 2) {
      return this.overlapsNearbyNonBossBody(
        cx,
        cy - risePx * 0.6,
        halfW,
        halfH,
        ownX,
        ownY,
        hasOwn,
        ownTargetId,
      );
    }
    return false;
  }

  private tryFindSoftBodyClearPocket(
    initialX: number,
    initialY: number,
    halfW: number,
    halfH: number,
    risePx: number,
    dirSign: 1 | -1,
    safeRect: SafeRect | null,
    avoidCorridor: boolean,
    avoidBossSilhouette: boolean,
    avoidEntityBody: boolean,
    entityAnchor: { readonly x: number; readonly y: number; readonly radius: number } | null,
    entityTopClear: number,
    entityBotClear: number,
    entityBarHalfW: number,
    checkPackedOverlap: boolean,
    ownTargetId: string | null,
  ): boolean {
    const stepX = halfW + 24;
    const wideStepX = Math.min(116, Math.max(stepX + 26, halfW * 2 + 24));
    const stepYUp = Math.max(26, halfH + 14);
    const stepYDown = Math.max(22, halfH + 10);
    const pathScratch = this.softAvoidPathScratch;
    this.evaluateSoftAvoidPathScoreInto(
      initialX,
      initialY,
      halfW,
      halfH,
      risePx,
      entityAnchor,
      ownTargetId,
      pathScratch,
    );
    const initialT0BodyArea = pathScratch.t0BodyArea;
    const initialBodyArea = pathScratch.bodyArea;
    const initialScore = pathScratch.score;
    let bestX = initialX;
    let bestY = initialY;
    let bestT0BodyArea = initialT0BodyArea;
    let bestBodyArea = initialBodyArea;
    let bestScore = initialScore;

    for (let probe = 0; probe < 18; probe += 1) {
      let cx = initialX;
      let cy = initialY;
      switch (probe) {
        case 0:
          cx = initialX + dirSign * stepX;
          break;
        case 1:
          cx = initialX - dirSign * stepX;
          break;
        case 2:
          cx = initialX + dirSign * stepX;
          cy = initialY - 20;
          break;
        case 3:
          cx = initialX - dirSign * stepX;
          cy = initialY - 20;
          break;
        case 4:
          cy = initialY - stepYUp;
          break;
        case 5:
          cy = initialY + stepYDown;
          break;
        case 6:
          cx = initialX + dirSign * stepX;
          cy = initialY + 20;
          break;
        case 7:
          cx = initialX - dirSign * stepX;
          cy = initialY + 20;
          break;
        case 8:
          cx = initialX + dirSign * wideStepX;
          break;
        case 9:
          cx = initialX - dirSign * wideStepX;
          break;
        case 10:
          cx = initialX + dirSign * wideStepX;
          cy = initialY - 20;
          break;
        case 11:
          cx = initialX - dirSign * wideStepX;
          cy = initialY - 20;
          break;
        case 12:
          cx = initialX + dirSign * wideStepX;
          cy = initialY + 20;
          break;
        case 13:
          cx = initialX - dirSign * wideStepX;
          cy = initialY + 20;
          break;
        case 14:
          cy = initialY - (stepYUp + 22);
          break;
        case 15:
          cx = initialX + dirSign * stepX;
          cy = initialY - (stepYUp + 16);
          break;
        case 16:
          cx = initialX - dirSign * stepX;
          cy = initialY - (stepYUp + 16);
          break;
        default:
          cy = initialY + (stepYDown + 22);
          break;
      }
      if (safeRect !== null) {
        cx = clamp(cx, safeRect.minX, safeRect.maxX);
        cy = clamp(cy, safeRect.minY, safeRect.maxY);
      }
      if (avoidCorridor && this.overlapsCorridor(cx, cy, halfW, halfH)) {
        continue;
      }
      if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(cx, cy, halfW, halfH)) {
        continue;
      }
      if (
        avoidEntityBody &&
        entityAnchor !== null &&
        this.overlapsEntityBody(
          cx,
          cy,
          halfW,
          halfH,
          entityAnchor.x,
          entityAnchor.y,
          entityAnchor.radius,
          entityTopClear,
          entityBotClear,
          entityBarHalfW,
        )
      ) {
        continue;
      }
      if (this.overlapsNonBossFlippedBar(cx, cy, halfW, halfH)) {
        continue;
      }
      if (checkPackedOverlap && this.hasPackedOverlapFast(cx, cy)) {
        continue;
      }
      this.evaluateSoftAvoidPathScoreInto(
        cx,
        cy,
        halfW,
        halfH,
        risePx,
        entityAnchor,
        ownTargetId,
        pathScratch,
      );
      const candT0BodyArea = pathScratch.t0BodyArea;
      const candBodyArea = pathScratch.bodyArea;
      const score = pathScratch.score;
      if (score <= 1e-4) {
        this.resolvePosScratch.x = cx;
        this.resolvePosScratch.y = cy;
        return true;
      }
      if (candT0BodyArea > initialT0BodyArea + 1e-4) {
        continue;
      }
      if (candT0BodyArea >= initialT0BodyArea - 1e-4 && candBodyArea > initialBodyArea + 1e-4) {
        continue;
      }
      if (
        isBetterSoftAvoidPathCandidate(
          candT0BodyArea,
          candBodyArea,
          score,
          0,
          bestT0BodyArea,
          bestBodyArea,
          bestScore,
          0,
          true,
        )
      ) {
        const t0Better =
          (candT0BodyArea <= 1e-4 && bestT0BodyArea > 1e-4) ||
          candT0BodyArea < bestT0BodyArea - 1e-4;
        const bodyBetter =
          t0Better ||
          (candBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
          candBodyArea < bestBodyArea - 1e-4;
        if (candT0BodyArea < bestT0BodyArea) {
          bestT0BodyArea = candT0BodyArea;
        }
        if (t0Better || candBodyArea < bestBodyArea) {
          bestBodyArea = candBodyArea;
        }
        if (bodyBetter || score < bestScore) {
          bestScore = score;
        }
        bestX = cx;
        bestY = cy;
      }
    }

    const t0Improved =
      bestT0BodyArea < initialT0BodyArea - 1e-4 &&
      (bestT0BodyArea <= initialT0BodyArea * 0.75 || initialT0BodyArea - bestT0BodyArea >= 32);
    const bodyImproved =
      bestBodyArea < initialBodyArea - 1e-4 &&
      (bestBodyArea <= initialBodyArea * 0.75 || initialBodyArea - bestBodyArea >= 32);
    const scoreImproved = bestScore <= initialScore * 0.75 || initialScore - bestScore >= 32;
    if (
      (bestX !== initialX || bestY !== initialY) &&
      bestT0BodyArea <= initialT0BodyArea + 1e-4 &&
      (t0Improved || (bestBodyArea <= initialBodyArea + 1e-4 && (bodyImproved || scoreImproved)))
    ) {
      this.resolvePosScratch.x = bestX;
      this.resolvePosScratch.y = bestY;
      return true;
    }
    return false;
  }

  private alignDriftAwayFromNearbyNonBoss(slot: DamageNumberSlot): void {
    if (this.nonBossSoftAvoidCount === 0 || slot.driftVx === 0) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const apexY = slot.y - slot.risePx * 0.7;
    const driftFactor = (slot.lifetimeMs / 1000) * 0.45 * 0.85;
    const apexXCur = slot.x + slot.driftVx * driftFactor;
    const hasOwn = slot.hasEntityAnchor;
    const ownX = slot.lastTargetX;
    const ownY = slot.lastTargetY;
    const ownTargetId = slot.targetId;
    if (!this.overlapsNearbyNonBossBody(apexXCur, apexY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId)) {
      return;
    }
    const apexXAlt = slot.x - slot.driftVx * driftFactor;
    const fullDriftXAlt = slot.x - slot.driftVx * ((slot.lifetimeMs / 1000) * 0.45);
    if (this.overlapsNearbyNonBossBody(apexXAlt, apexY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId)) {
      return;
    }
    if (
      this.corridorActive &&
      (this.overlapsCorridor(apexXAlt, apexY, halfW, halfH) ||
        this.overlapsCorridor(apexXAlt, slot.y, halfW, halfH))
    ) {
      return;
    }
    if (
      this.bossSilhouetteActive &&
      (this.overlapsPaddedBossSilhouette(apexXAlt, apexY, halfW, halfH) ||
        this.overlapsPaddedBossSilhouette(apexXAlt, slot.y, halfW, halfH))
    ) {
      return;
    }
    if (
      this.overlapsNonBossFlippedBar(apexXAlt, apexY, halfW, halfH) ||
      this.overlapsNonBossFlippedBar(apexXAlt, slot.y, halfW, halfH) ||
      this.overlapsNonBossFlippedBar(fullDriftXAlt, slot.y, halfW, halfH)
    ) {
      return;
    }
    if (
      hasOwn &&
      slot.entityRadius > 0 &&
      slot.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX &&
      this.overlapsEntityBody(
        apexXAlt,
        apexY,
        halfW,
        halfH,
        ownX,
        ownY,
        slot.entityRadius,
        slot.entityTopClearancePx,
        slot.entityBottomClearancePx,
        slot.entityBarHalfWidthPx,
      )
    ) {
      return;
    }
    slot.driftVx = -slot.driftVx;
  }

  private overlapsOtherActiveSlotForSoftNudge(
    selfSlot: DamageNumberSlot,
    candX: number,
    candY: number,
    halfW: number,
    halfH: number,
  ): boolean {
    const minSpacingX = this.config.minSpacingX;
    const minSpacingY = this.config.minSpacingY;
    for (let i = 0; i < this.slots.length; i += 1) {
      const other = this.slots[i]!;
      if (!other.active || isSlotPoisonedOrExpired(other) || other.revealDelayMs > 0 || other === selfSlot) {
        continue;
      }
      const rawReqX = halfW + other.boxWidth * 0.5 + OVERLAP_GAP_X;
      const rawReqY = halfH + other.boxHeight * 0.5 + OVERLAP_GAP_Y;
      const reqX = (minSpacingX > rawReqX ? minSpacingX : rawReqX) - 1e-5;
      const reqY = (minSpacingY > rawReqY ? minSpacingY : rawReqY) - 1e-5;
      const candAbsDx = candX >= other.x ? candX - other.x : other.x - candX;
      const candAbsDy = candY >= other.y ? candY - other.y : other.y - candY;
      if (candAbsDx < reqX && candAbsDy < reqY) {
        const curAbsDx = selfSlot.x >= other.x ? selfSlot.x - other.x : other.x - selfSlot.x;
        const curAbsDy = selfSlot.y >= other.y ? selfSlot.y - other.y : other.y - selfSlot.y;
        const alreadyPreFlushOverlap = curAbsDx < reqX && curAbsDy < reqY;
        const strictlySeparating =
          alreadyPreFlushOverlap &&
          candAbsDx >= curAbsDx - 1e-4 &&
          candAbsDy >= curAbsDy - 1e-4 &&
          (candAbsDx > curAbsDx + 1e-4 || candAbsDy > curAbsDy + 1e-4);
        if (!strictlySeparating) {
          return true;
        }
      }
    }
    return false;
  }

  private canAcceptSoftAvoidNudge(
    slot: DamageNumberSlot,
    candX: number,
    candY: number,
    halfW: number,
    halfH: number,
  ): boolean {
    if (!Number.isFinite(candX) || !Number.isFinite(candY)) {
      return false;
    }
    if (this.corridorActive && this.overlapsCorridor(candX, candY, halfW, halfH)) {
      return false;
    }
    if (
      this.isBossSilhouetteSubject(slot) &&
      this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH)
    ) {
      return false;
    }
    if (slot.hasEntityAnchor && slot.entityRadius > 0) {
      const isBossAnchor = slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
      if (
        this.overlapsEntityBody(
          candX,
          candY,
          halfW,
          halfH,
          slot.lastTargetX,
          slot.lastTargetY,
          slot.entityRadius,
          isBossAnchor ? 0 : slot.entityTopClearancePx,
          isBossAnchor ? 0 : slot.entityBottomClearancePx,
          isBossAnchor ? 0 : slot.entityBarHalfWidthPx,
        )
      ) {
        return false;
      }
    }
    if (this.nonBossFlippedBarCount > 0 && this.overlapsNonBossFlippedBar(candX, candY, halfW, halfH)) {
      return false;
    }
    if (this.overlapsOtherActiveSlotForSoftNudge(slot, candX, candY, halfW, halfH)) {
      return false;
    }
    return true;
  }

  private holdSlotSoftAvoidNaturalMotion(
    slot: DamageNumberSlot,
    prevX: number,
    prevY: number,
    rect: SafeRect | null,
    originX: number,
    originY: number,
  ): void {
    const curX = slot.x;
    const curY = slot.y;
    if (this.nonBossSoftAvoidCount === 0 || (curX === prevX && curY === prevY)) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    if (curY + halfH < this.nonBossSoftAvoidMinY || curY - halfH > this.nonBossSoftAvoidMaxY) {
      return;
    }
    const scratch = this.softAvoidAreaScratch;
    const hasOwn = slot.hasEntityAnchor;
    const ownX = slot.lastTargetX;
    const ownY = slot.lastTargetY;
    const ownTargetId = slot.targetId;
    this.evaluateSoftAvoidOverlap(curX, curY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId, scratch);
    const curBodyArea = scratch.bodyArea;
    const curScore = curBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * scratch.barArea;
    if (curScore <= 1e-4) {
      return;
    }

    const curOriginDist = Math.hypot(curX - originX, curY - originY);
    const maxAllowedOriginDist =
      curOriginDist > SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX
        ? curOriginDist
        : SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX;

    let bestX = curX;
    let bestY = curY;
    let bestScore = curScore - 1e-4;
    for (let mode = 0; mode < 3; mode += 1) {
      const candX = mode === 0 ? curX : prevX;
      const candY = mode === 1 ? curY : prevY;
      if (Math.abs(candX - curX) <= 1e-4 && Math.abs(candY - curY) <= 1e-4) {
        continue;
      }
      if (
        rect !== null &&
        (candX < rect.minX - 1e-4 ||
          candX > rect.maxX + 1e-4 ||
          candY < rect.minY - 1e-4 ||
          candY > rect.maxY + 1e-4)
      ) {
        continue;
      }
      if (Math.hypot(candX - originX, candY - originY) > maxAllowedOriginDist + 1e-4) {
        continue;
      }
      if (!this.canAcceptSoftAvoidNudge(slot, candX, candY, halfW, halfH)) {
        continue;
      }
      this.evaluateSoftAvoidOverlap(candX, candY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId, scratch);
      if (scratch.bodyArea > curBodyArea + 1e-4) {
        continue;
      }
      const nextScore = scratch.bodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * scratch.barArea;
      if (nextScore < bestScore) {
        bestScore = nextScore;
        bestX = candX;
        bestY = candY;
      }
    }

    if (bestX !== curX || bestY !== curY) {
      slot.x = bestX;
      slot.y = bestY;
    }
  }

  private nudgeSlotAwayFromNonBossSoftAvoidBodies(
    slot: DamageNumberSlot,
    activeDtMs: number,
    rect: SafeRect | null,
    originX: number,
    originY: number,
  ): void {
    const count = this.nonBossSoftAvoidCount;
    if (count === 0 || !Number.isFinite(activeDtMs) || activeDtMs <= 0) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const curX = slot.x;
    const curY = slot.y;
    if (curY + halfH < this.nonBossSoftAvoidMinY || curY - halfH > this.nonBossSoftAvoidMaxY) {
      return;
    }

    const bodies = this.nonBossSoftAvoidBodies;
    const ids = this.nonBossSoftAvoidTargetIds;
    const ownTargetId = slot.targetId;
    const hasOwn = slot.hasEntityAnchor;
    const ownX = slot.lastTargetX;
    const ownY = slot.lastTargetY;
    const topY = curY - halfH;
    const botY = curY + halfH;
    let gradX = 0;
    let gradY = 0;
    let curBodyArea = 0;
    let curBarArea = 0;
    let bodyOverlapCount = 0;
    let singleClearPen = Number.POSITIVE_INFINITY;
    let fallbackDirX = slot.driftVx < 0 ? -1 : 1;

    for (let i = 0; i < count; i += 1) {
      const entryId = ids[i];
      const base = i * 3;
      const bx = bodies[base]!;
      const by = bodies[base + 1]!;
      if (this.shouldSkipSoftAvoidEntry(entryId, bx, by, ownX, ownY, hasOwn, ownTargetId)) {
        continue;
      }
      const isTelegraph = entryId === null || entryId === undefined || entryId === '-1';
      const br = bodies[base + 2]!;
      const dx = curX - bx;
      const dy = curY - by;
      const absDx = dx < 0 ? -dx : dx;
      const absDy = dy < 0 ? -dy : dy;
      const reqX = halfW + br;
      const reqY = halfH + br;
      if (absDx < reqX && absDy < reqY) {
        const penX = reqX - absDx;
        const penY = reqY - absDy;
        curBodyArea += penX * penY;
        bodyOverlapCount += 1;
        const dirX = dx > 1e-4 ? 1 : dx < -1e-4 ? -1 : fallbackDirX;
        fallbackDirX = dirX;
        gradX += dirX * penY;
        if (dy > 1e-4) {
          gradY += penX;
        } else if (dy < -1e-4) {
          gradY -= penX;
        }
        const minPen = penX < penY ? penX : penY;
        if (minPen < singleClearPen) {
          singleClearPen = minPen;
        }
      }
      if (!isTelegraph) {
        const rawR = br - NON_BOSS_HULL_RIM_PAD_PX;
        if (rawR > 0 && by - rawR >= NON_BOSS_SOFT_BAR_MIN_TOP_Y) {
          const barTop = by - rawR - NON_BOSS_SOFT_BAR_TOP_OFFSET_PX;
          const barBot = by - rawR - NON_BOSS_SOFT_BAR_BOT_OFFSET_PX;
          if (botY > barTop && topY < barBot) {
            const barHalfW = Math.ceil(rawR * 1.125 + 1.5);
            const barHalfX =
              barHalfW > NON_BOSS_MIN_BAR_HALF_W_PX ? barHalfW : NON_BOSS_MIN_BAR_HALF_W_PX;
            const barReqX = halfW + barHalfX;
            if (absDx < barReqX) {
              const ovY = (botY < barBot ? botY : barBot) - (topY > barTop ? topY : barTop);
              if (ovY > 0) {
                const barPenX = barReqX - absDx;
                curBarArea += barPenX * ovY;
                const bDirX = dx > 1e-4 ? 1 : dx < -1e-4 ? -1 : fallbackDirX;
                fallbackDirX = bDirX;
                gradX += NON_BOSS_SOFT_BAR_AREA_WEIGHT * bDirX * ovY;
                // Always clear overhead HP bars upward or sideways, never downward toward the enemy head
                gradY -= NON_BOSS_SOFT_BAR_AREA_WEIGHT * barPenX;
              }
            }
          }
        }
      }
    }

    const curScore = curBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * curBarArea;
    if (curScore <= 1e-4) {
      return;
    }

    const rawStepPx = (SOFT_AVOID_INFLIGHT_STEP_60HZ_PX * activeDtMs) / SOFT_AVOID_INFLIGHT_FRAME_MS;
    let stepCap =
      curBodyArea <= 1e-4
        ? SOFT_AVOID_INFLIGHT_STEP_60HZ_PX
        : SOFT_AVOID_INFLIGHT_MAX_STEP_PER_CALL_PX;
    const natDist = Math.hypot(curX - originX, curY - originY);
    if (natDist > SOFT_AVOID_INFLIGHT_NAT_DISP_GUARD_PX) {
      const remBudget = Math.max(0, SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX - natDist - 1e-6);
      if (remBudget <= 1e-4) {
        return;
      }
      if (remBudget < stepCap) {
        stepCap = remBudget;
      }
    }
    const maxStepPx = rawStepPx > stepCap ? stepCap : rawStepPx;
    if (maxStepPx <= 1e-4) {
      return;
    }

    if (Math.abs(gradX) <= 1e-4 && Math.abs(gradY) <= 1e-4) {
      gradX = fallbackDirX * maxStepPx;
    }
    const gradMag = Math.hypot(gradX, gradY);
    const primaryStep =
      bodyOverlapCount === 1 && curBarArea <= 1e-4 && Number.isFinite(singleClearPen)
        ? Math.min(maxStepPx, singleClearPen + SOFT_AVOID_INFLIGHT_CLEAR_PAD_PX)
        : maxStepPx;
    const primaryDx = gradMag > 1e-6 ? (gradX / gradMag) * primaryStep : fallbackDirX * primaryStep;
    const primaryDy = gradMag > 1e-6 ? (gradY / gradMag) * primaryStep : 0;
    const sideSign = gradX > 1e-4 ? 1 : gradX < -1e-4 ? -1 : fallbackDirX;
    const diagStep = maxStepPx * SOFT_AVOID_DIAG_FACTOR;
    const scratch = this.softAvoidAreaScratch;

    let bestX = curX;
    let bestY = curY;
    let bestScore = curScore - 1e-4;
    for (let attempt = 0; attempt < 9; attempt += 1) {
      let stepDx = 0;
      let stepDy = 0;
      if (attempt === 0) {
        stepDx = primaryDx;
        stepDy = primaryDy;
      } else if (attempt === 1) {
        stepDx = sideSign * maxStepPx;
      } else if (attempt === 2) {
        stepDy = -maxStepPx;
      } else if (attempt === 3) {
        stepDx = sideSign * diagStep;
        stepDy = -diagStep;
      } else if (attempt === 4) {
        stepDx = sideSign * diagStep;
        stepDy = diagStep;
      } else if (attempt === 5) {
        stepDx = -sideSign * maxStepPx;
      } else if (attempt === 6) {
        stepDy = maxStepPx;
      } else if (attempt === 7) {
        stepDx = -sideSign * diagStep;
        stepDy = -diagStep;
      } else {
        stepDx = -sideSign * diagStep;
        stepDy = diagStep;
      }
      let candX = curX + stepDx;
      let candY = curY + stepDy;
      if (rect !== null) {
        candX = clamp(candX, rect.minX, rect.maxX);
        candY = clamp(candY, rect.minY, rect.maxY);
      }
      if (Math.abs(candX - curX) <= 1e-4 && Math.abs(candY - curY) <= 1e-4) {
        continue;
      }
      if (
        natDist > SOFT_AVOID_INFLIGHT_NAT_DISP_GUARD_PX &&
        Math.hypot(candX - originX, candY - originY) > SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX + 1e-4
      ) {
        continue;
      }
      if (!this.canAcceptSoftAvoidNudge(slot, candX, candY, halfW, halfH)) {
        continue;
      }
      this.evaluateSoftAvoidOverlap(candX, candY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId, scratch);
      if (scratch.bodyArea > curBodyArea + 1e-4) {
        continue;
      }
      const nextScore = scratch.bodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * scratch.barArea;
      if (nextScore < bestScore) {
        bestScore = nextScore;
        bestX = candX;
        bestY = candY;
        if (nextScore <= 1e-4) {
          break;
        }
      }
    }

    if (bestX === curX && bestY === curY) {
      const halfStepPx = maxStepPx * 0.5;
      const halfDiagStep = diagStep * 0.5;
      for (let attempt = 0; attempt < 9; attempt += 1) {
        let stepDx = 0;
        let stepDy = 0;
        if (attempt === 0) {
          stepDx = primaryDx * 0.5;
          stepDy = primaryDy * 0.5;
        } else if (attempt === 1) {
          stepDx = sideSign * halfStepPx;
        } else if (attempt === 2) {
          stepDx = -sideSign * halfStepPx;
        } else if (attempt === 3) {
          stepDy = -halfStepPx;
        } else if (attempt === 4) {
          stepDy = halfStepPx;
        } else if (attempt === 5) {
          stepDx = sideSign * halfDiagStep;
          stepDy = -halfDiagStep;
        } else if (attempt === 6) {
          stepDx = sideSign * halfDiagStep;
          stepDy = halfDiagStep;
        } else if (attempt === 7) {
          stepDx = -sideSign * halfDiagStep;
          stepDy = -halfDiagStep;
        } else {
          stepDx = -sideSign * halfDiagStep;
          stepDy = halfDiagStep;
        }
        let candX = curX + stepDx;
        let candY = curY + stepDy;
        if (rect !== null) {
          candX = clamp(candX, rect.minX, rect.maxX);
          candY = clamp(candY, rect.minY, rect.maxY);
        }
        if (Math.abs(candX - curX) <= 1e-4 && Math.abs(candY - curY) <= 1e-4) {
          continue;
        }
        if (
          natDist > SOFT_AVOID_INFLIGHT_NAT_DISP_GUARD_PX &&
          Math.hypot(candX - originX, candY - originY) > SOFT_AVOID_INFLIGHT_FRAME_DISP_CAP_PX + 1e-4
        ) {
          continue;
        }
        if (!this.canAcceptSoftAvoidNudge(slot, candX, candY, halfW, halfH)) {
          continue;
        }
        this.evaluateSoftAvoidOverlap(candX, candY, halfW, halfH, ownX, ownY, hasOwn, ownTargetId, scratch);
        if (scratch.bodyArea > curBodyArea + 1e-4) {
          continue;
        }
        const nextScore = scratch.bodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * scratch.barArea;
        if (nextScore < bestScore) {
          bestScore = nextScore;
          bestX = candX;
          bestY = candY;
          if (nextScore <= 1e-4) {
            break;
          }
        }
      }
    }

    if (bestX !== curX || bestY !== curY) {
      slot.x = bestX;
      slot.y = bestY;
    }
  }

  private syncNonBossFlippedBarBackoffAnchor(): void {
    const count = this.nonBossFlippedBarCount;
    this.nonBossFlippedBarBackoffAnchorCount = count;
    const len = count * 4;
    const stored = this.nonBossFlippedBarRects;
    const anchor = this.nonBossFlippedBarBackoffAnchor;
    for (let i = 0; i < len; i += 1) {
      anchor[i] = stored[i]!;
    }
  }

  private overlapsBarRects(
    rects: Float64Array,
    count: number,
    maxY: number,
    x: number,
    y: number,
    halfW: number,
    halfH: number,
  ): boolean {
    if (count === 0 || y - halfH > maxY) {
      return false;
    }
    const left = x - halfW;
    const right = x + halfW;
    const top = y - halfH;
    const bottom = y + halfH;
    for (let i = 0; i < count; i += 1) {
      const base = i * 4;
      if (
        right > rects[base]! &&
        left < rects[base + 1]! &&
        bottom > rects[base + 2]! &&
        top < rects[base + 3]!
      ) {
        return true;
      }
    }
    return false;
  }

  private overlapsNonBossFlippedBar(x: number, y: number, halfW: number, halfH: number): boolean {
    return this.overlapsBarRects(
      this.nonBossFlippedBarRects,
      this.nonBossFlippedBarCount,
      this.nonBossFlippedBarMaxY,
      x,
      y,
      halfW,
      halfH,
    );
  }

  private overlapsOtherRevealedSlot(
    selfSlotIdx: number,
    cx: number,
    cy: number,
    selfBoxW: number,
    selfBoxH: number,
  ): boolean {
    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    const slots = this.slots;
    for (let i = 0; i < slots.length; i += 1) {
      if (i === selfSlotIdx) {
        continue;
      }
      const other = slots[i];
      if (!other || !other.active || isSlotPoisonedOrExpired(other) || other.revealDelayMs > 0) {
        continue;
      }
      const rawReqX = (selfBoxW + other.boxWidth) * 0.5 + OVERLAP_GAP_X;
      const reqX = minX > rawReqX ? minX : rawReqX;
      const dx = other.x - cx;
      if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
        continue;
      }
      const rawReqY = (selfBoxH + other.boxHeight) * 0.5 + OVERLAP_GAP_Y;
      const reqY = minY > rawReqY ? minY : rawReqY;
      const dy = other.y - cy;
      if ((dy < 0 ? -dy : dy) < reqY - 1e-4) {
        return true;
      }
    }
    return false;
  }

  private alignDriftAwayFromFlippedBarBox(
    slot: DamageNumberSlot,
    bMinX: number,
    bMaxX: number,
    bMinY: number,
    bMaxY: number,
  ): void {
    if (slot.driftVx === 0) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const onLeft = slot.x <= bMinX - halfW + 1e-4;
    const onRight = slot.x >= bMaxX + halfW - 1e-4;
    if (!((onLeft && slot.driftVx > 0) || (onRight && slot.driftVx < 0))) {
      return;
    }
    const halfH = slot.boxHeight * 0.5;
    if (slot.y + halfH <= bMinY + 1e-4 || slot.y - halfH >= bMaxY - 1e-4) {
      return;
    }
    const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
    const easedRise = 1 - Math.pow(1 - progress, 4);
    const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
    const prevDrift = slot.driftVx * factor;
    slot.driftVx = -slot.driftVx;
    slot.sepOffsetX += prevDrift - slot.driftVx * factor;
  }

  private isFlippedBarHoldCandidateValid(
    slot: DamageNumberSlot,
    slotIdx: number,
    candX: number,
    candY: number,
    halfW: number,
    halfH: number,
    origX: number,
    origY: number,
    rect: SafeRect | null,
    curRects: Float64Array,
    curCount: number,
    curMaxY: number,
    allowPreexistingBossPad = false,
  ): boolean {
    if (
      rect !== null &&
      (candX < rect.minX || candX > rect.maxX || candY < rect.minY || candY > rect.maxY)
    ) {
      return false;
    }
    const moveDx = candX - origX;
    const moveDy = candY - origY;
    if (moveDx * moveDx + moveDy * moveDy > MAX_STD_FRAME_DISP_SQ) {
      return false;
    }
    if (this.overlapsBarRects(curRects, curCount, curMaxY, candX, candY, halfW, halfH)) {
      return false;
    }
    if (this.corridorActive && this.overlapsCorridor(candX, candY, halfW, halfH)) {
      return false;
    }
    if (
      this.isBossSilhouetteSubject(slot) &&
      (allowPreexistingBossPad
        ? this.overlapsBossSilhouetteStrict(candX, candY, halfW, halfH)
        : this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH))
    ) {
      return false;
    }
    if (slot.hasEntityAnchor && slot.entityRadius > 0) {
      const isBoss = slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
      if (
        this.overlapsEntityBody(
          candX,
          candY,
          halfW,
          halfH,
          slot.lastTargetX,
          slot.lastTargetY,
          slot.entityRadius,
          isBoss ? 0 : slot.entityTopClearancePx,
          isBoss ? 0 : slot.entityBottomClearancePx,
          isBoss ? 0 : slot.entityBarHalfWidthPx,
        )
      ) {
        return false;
      }
    }
    if (this.overlapsOtherRevealedSlot(slotIdx, candX, candY, slot.boxWidth, slot.boxHeight)) {
      return false;
    }
    return true;
  }

  private findOverlappingNonBossFlippedBarIndex(
    x: number,
    y: number,
    halfW: number,
    halfH: number,
  ): number {
    const count = this.nonBossFlippedBarCount;
    if (count === 0 || y - halfH > this.nonBossFlippedBarMaxY) {
      return -1;
    }
    const rects = this.nonBossFlippedBarRects;
    const left = x - halfW;
    const right = x + halfW;
    const top = y - halfH;
    const bottom = y + halfH;
    for (let i = 0; i < count; i += 1) {
      const base = i * 4;
      if (
        right > rects[base]! &&
        left < rects[base + 1]! &&
        bottom > rects[base + 2]! &&
        top < rects[base + 3]!
      ) {
        return i;
      }
    }
    return -1;
  }

  private holdSlotOutsideNonBossFlippedBars(
    slot: DamageNumberSlot,
    slotIdx: number,
    prevX: number,
    prevY: number,
    rect: SafeRect | null,
    prevRects: Float64Array = this.nonBossFlippedBarRects,
    prevCount: number = this.nonBossFlippedBarCount,
    curRects: Float64Array = this.nonBossFlippedBarRects,
    curCount: number = this.nonBossFlippedBarCount,
    curMaxY: number = this.nonBossFlippedBarMaxY,
  ): boolean {
    if (curCount === 0) {
      return false;
    }
    const halfH = slot.boxHeight * 0.5;
    if (slot.y - halfH > curMaxY) {
      return false;
    }
    const halfW = slot.boxWidth * 0.5;
    const left = slot.x - halfW;
    const right = slot.x + halfW;
    const top = slot.y - halfH;
    const bottom = slot.y + halfH;

    let uMinX = Number.POSITIVE_INFINITY;
    let uMaxX = Number.NEGATIVE_INFINITY;
    let uMinY = Number.POSITIVE_INFINITY;
    let uMaxY = Number.NEGATIVE_INFINITY;
    let overlapCount = 0;

    const advancingBars = prevRects !== curRects;
    let refMinX = Number.POSITIVE_INFINITY;
    let refMaxX = Number.NEGATIVE_INFINITY;
    let refMinY = Number.POSITIVE_INFINITY;
    let refMaxY = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < curCount; i += 1) {
      const base = i * 4;
      const bMinX = curRects[base]!;
      const bMaxX = curRects[base + 1]!;
      const bMinY = curRects[base + 2]!;
      const bMaxY = curRects[base + 3]!;
      if (right > bMinX && left < bMaxX && bottom > bMinY && top < bMaxY) {
        if (bMinX < uMinX) uMinX = bMinX;
        if (bMaxX > uMaxX) uMaxX = bMaxX;
        if (bMinY < uMinY) uMinY = bMinY;
        if (bMaxY > uMaxY) uMaxY = bMaxY;
        overlapCount += 1;

        if (advancingBars) {
          let bestPrevIdx = -1;
          let bestPrevDelta = BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX + 1e-4;
          for (let j = 0; j < prevCount; j += 1) {
            const pBase = j * 4;
            const d0 = bMinX - prevRects[pBase]!;
            const d1 = bMaxX - prevRects[pBase + 1]!;
            const d2 = bMinY - prevRects[pBase + 2]!;
            const d3 = bMaxY - prevRects[pBase + 3]!;
            const a0 = d0 < 0 ? -d0 : d0;
            const a1 = d1 < 0 ? -d1 : d1;
            const a2 = d2 < 0 ? -d2 : d2;
            const a3 = d3 < 0 ? -d3 : d3;
            let maxD = a0 > a1 ? a0 : a1;
            if (a2 > maxD) maxD = a2;
            if (a3 > maxD) maxD = a3;
            if (maxD <= bestPrevDelta) {
              bestPrevDelta = maxD;
              bestPrevIdx = j;
            }
          }
          if (bestPrevIdx < 0) {
            return false;
          }
          const pBase = bestPrevIdx * 4;
          const pMinX = prevRects[pBase]!;
          const pMaxX = prevRects[pBase + 1]!;
          const pMinY = prevRects[pBase + 2]!;
          const pMaxY = prevRects[pBase + 3]!;
          if (pMinX < refMinX) refMinX = pMinX;
          if (pMaxX > refMaxX) refMaxX = pMaxX;
          if (pMinY < refMinY) refMinY = pMinY;
          if (pMaxY > refMaxY) refMaxY = pMaxY;
        }
      }
    }
    if (overlapCount === 0) {
      return false;
    }
    if (!advancingBars) {
      refMinX = uMinX;
      refMaxX = uMaxX;
      refMinY = uMinY;
      refMaxY = uMaxY;
    }

    const origX = this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
    const origY = this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;

    const mBelow = prevY - halfH - refMaxY;
    const mLeft = refMinX - (prevX + halfW);
    const mRight = prevX - halfW - refMaxX;
    const mAbove = refMinY - (prevY + halfH);

    let triedMask = 0;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let bestAxis = -1;
      let bestMargin = -1e-4;
      if ((triedMask & 1) === 0 && mBelow >= bestMargin) {
        bestMargin = mBelow;
        bestAxis = 0;
      }
      if ((triedMask & 2) === 0 && (bestAxis < 0 ? mLeft >= bestMargin : mLeft > bestMargin)) {
        bestMargin = mLeft;
        bestAxis = 1;
      }
      if ((triedMask & 4) === 0 && (bestAxis < 0 ? mRight >= bestMargin : mRight > bestMargin)) {
        bestMargin = mRight;
        bestAxis = 2;
      }
      if ((triedMask & 8) === 0 && (bestAxis < 0 ? mAbove >= bestMargin : mAbove > bestMargin)) {
        bestMargin = mAbove;
        bestAxis = 3;
      }
      if (bestAxis < 0) {
        break;
      }
      triedMask |= 1 << bestAxis;

      let candX = slot.x;
      let candY = slot.y;
      if (bestAxis === 0) {
        const minClearY = uMaxY + halfH + NON_BOSS_FLIPPED_BAR_HOLD_PAD_PX;
        const prefClearY = uMaxY + halfH + NON_BOSS_BAR_CLEAR_GAP_Y;
        candY = prevY >= prefClearY ? prefClearY : prevY > minClearY ? prevY : minClearY;
      } else if (bestAxis === 1) {
        const maxClearX = uMinX - halfW - NON_BOSS_FLIPPED_BAR_HOLD_PAD_PX;
        const prefClearX = uMinX - halfW - NON_BOSS_BAR_CLEAR_GAP_Y;
        candX = prevX <= prefClearX ? prefClearX : prevX < maxClearX ? prevX : maxClearX;
      } else if (bestAxis === 2) {
        const minClearX = uMaxX + halfW + NON_BOSS_FLIPPED_BAR_HOLD_PAD_PX;
        const prefClearX = uMaxX + halfW + NON_BOSS_BAR_CLEAR_GAP_Y;
        candX = prevX >= prefClearX ? prefClearX : prevX > minClearX ? prevX : minClearX;
      } else {
        const maxClearY = uMinY - halfH - NON_BOSS_FLIPPED_BAR_HOLD_PAD_PX;
        const prefClearY = uMinY - halfH - NON_BOSS_BAR_CLEAR_GAP_Y;
        candY = prevY <= prefClearY ? prefClearY : prevY < maxClearY ? prevY : maxClearY;
      }

      if (
        this.isFlippedBarHoldCandidateValid(
          slot,
          slotIdx,
          candX,
          candY,
          halfW,
          halfH,
          origX,
          origY,
          rect,
          curRects,
          curCount,
          curMaxY,
        )
      ) {
        slot.x = candX;
        slot.y = candY;
        this.alignDriftAwayFromFlippedBarBox(slot, uMinX, uMaxX, uMinY, uMaxY);
        return true;
      }
    }

    if (
      !advancingBars &&
      (prevX !== slot.x || prevY !== slot.y) &&
      this.isFlippedBarHoldCandidateValid(
        slot,
        slotIdx,
        prevX,
        prevY,
        halfW,
        halfH,
        origX,
        origY,
        rect,
        curRects,
        curCount,
        curMaxY,
        true,
      )
    ) {
      slot.x = prevX;
      slot.y = prevY;
      this.alignDriftAwayFromFlippedBarBox(slot, uMinX, uMaxX, uMinY, uMaxY);
      return true;
    }
    return false;
  }

  private tryPickNonBossFlippedBarDodgePocket(
    anchorX: number,
    anchorY: number,
    initialX: number,
    initialY: number,
    entityAnchor: EntityAnchor | null,
    avoidEntityBody: boolean,
    entityTopClear: number,
    entityBotClear: number,
    entityBarHalfW: number,
    safeRect: SafeRect | null,
    resolvedDirX: 1 | -1,
    halfW: number,
    halfH: number,
    risePx: number,
    avoidCorridor: boolean,
    avoidBossSilhouette: boolean,
    ownTargetId: string | null = null,
  ): boolean {
    const barIdx = this.findOverlappingNonBossFlippedBarIndex(initialX, initialY, halfW, halfH);
    if (barIdx < 0) {
      return false;
    }
    const minX = safeRect ? safeRect.minX : Number.NEGATIVE_INFINITY;
    const maxX = safeRect ? safeRect.maxX : Number.POSITIVE_INFINITY;
    const minY = safeRect ? safeRect.minY : Number.NEGATIVE_INFINITY;
    const maxY = safeRect ? safeRect.maxY : Number.POSITIVE_INFINITY;

    const base = barIdx * 4;
    const bMinX = this.nonBossFlippedBarRects[base]!;
    const bMaxX = this.nonBossFlippedBarRects[base + 1]!;
    const bMinY = this.nonBossFlippedBarRects[base + 2]!;
    const bMaxY = this.nonBossFlippedBarRects[base + 3]!;
    const pad = NON_BOSS_BAR_CLEAR_GAP_Y;
    const leftOutX = bMinX - halfW - pad;
    const rightOutX = bMaxX + halfW + pad;
    const belowY = bMaxY + halfH + pad;
    const belowAllY = this.nonBossFlippedBarMaxY + halfH + pad;
    const aboveY = bMinY - halfH - pad;
    const leftOk = minX <= leftOutX;
    const rightOk = rightOutX <= maxX;
    const barMidX = (bMinX + bMaxX) * 0.5;
    let prefSide: 1 | -1;
    if (Math.abs(anchorX - barMidX) > 1e-4) {
      prefSide = anchorX >= barMidX ? 1 : -1;
    } else if (safeRect) {
      const roadMidX = (minX + maxX) * 0.5;
      prefSide = anchorX > roadMidX + 8 ? -1 : anchorX < roadMidX - 8 ? 1 : resolvedDirX;
    } else {
      prefSide = resolvedDirX;
    }
    if (prefSide === -1 && !leftOk && rightOk) {
      prefSide = 1;
    } else if (prefSide === 1 && !rightOk && leftOk) {
      prefSide = -1;
    }
    const primX = prefSide === 1 ? rightOutX : leftOutX;
    const oppX = prefSide === 1 ? leftOutX : rightOutX;
    const stepX = Math.max(this.config.minSpacingX, Math.ceil(halfW * 2 + OVERLAP_GAP_X + 2));
    const stepY = Math.max(this.config.minSpacingY, Math.ceil(halfH * 2 + OVERLAP_GAP_Y + 2));

    const checkSoftAvoid = this.nonBossSoftAvoidCount > 0;
    let bestX = initialX;
    let bestY = initialY;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let bestT0BodyArea = Number.POSITIVE_INFINITY;
    let bestBodyArea = Number.POSITIVE_INFINITY;
    let bestSoftScore = Number.POSITIVE_INFINITY;
    let bestDirX: 1 | -1 = resolvedDirX;

    for (let c = 0; c < 14; c += 1) {
      let tx = initialX;
      let ty = initialY;
      let candDirX: 1 | -1 = resolvedDirX;
      switch (c) {
        case 0: tx = initialX; ty = belowY; break;
        case 1: tx = anchorX; ty = belowY; break;
        case 2: tx = primX; ty = initialY; candDirX = prefSide; break;
        case 3: tx = primX; ty = anchorY; candDirX = prefSide; break;
        case 4: tx = oppX; ty = initialY; candDirX = prefSide === 1 ? -1 : 1; break;
        case 5: tx = oppX; ty = anchorY; candDirX = prefSide === 1 ? -1 : 1; break;
        case 6: tx = initialX; ty = belowAllY; break;
        case 7: tx = anchorX; ty = belowAllY; break;
        case 8: tx = primX; ty = belowY; candDirX = prefSide; break;
        case 9: tx = oppX; ty = belowY; candDirX = prefSide === 1 ? -1 : 1; break;
        case 10: tx = primX + prefSide * stepX; ty = initialY; candDirX = prefSide; break;
        case 11: tx = oppX - prefSide * stepX; ty = initialY; candDirX = prefSide === 1 ? -1 : 1; break;
        case 12: tx = initialX; ty = belowY + stepY; break;
        default: tx = initialX; ty = aboveY; break;
      }
      if (tx < minX || tx > maxX || ty < minY || ty > maxY) {
        continue;
      }
      const ddx = tx - anchorX;
      const ddy = ty - anchorY;
      const distSq = ddx * ddx + ddy * ddy;
      if (
        (!checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4)) &&
        distSq >= bestDistSq
      ) {
        continue;
      }
      if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
        continue;
      }
      if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
        continue;
      }
      if (
        avoidEntityBody &&
        entityAnchor !== null &&
        this.overlapsEntityBody(
          tx,
          ty,
          halfW,
          halfH,
          entityAnchor.x,
          entityAnchor.y,
          entityAnchor.radius,
          entityTopClear,
          entityBotClear,
          entityBarHalfW,
        )
      ) {
        continue;
      }
      if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
        continue;
      }
      if (this.hasPackedOverlapFast(tx, ty)) {
        continue;
      }
      if (checkSoftAvoid) {
        const pathScratch = this.softAvoidPathScratch;
        this.evaluateSoftAvoidPathScoreInto(
          tx,
          ty,
          halfW,
          halfH,
          risePx,
          entityAnchor,
          ownTargetId,
          pathScratch,
        );
        const softT0BodyArea = pathScratch.t0BodyArea;
        const softBodyArea = pathScratch.bodyArea;
        const softScore = pathScratch.score;
        const hadBest = bestDistSq < Number.POSITIVE_INFINITY;
        if (
          isBetterSoftAvoidPathCandidate(
            softT0BodyArea,
            softBodyArea,
            softScore,
            distSq,
            bestT0BodyArea,
            bestBodyArea,
            bestSoftScore,
            bestDistSq,
            hadBest,
          )
        ) {
          const t0StrictlyBetter =
            !hadBest ||
            (softT0BodyArea <= 1e-4 && bestT0BodyArea > 1e-4) ||
            softT0BodyArea < bestT0BodyArea - 1e-4;
          const bodyStrictlyBetter =
            !hadBest ||
            t0StrictlyBetter ||
            (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
            softBodyArea < bestBodyArea - 1e-4;
          if (!hadBest || softT0BodyArea < bestT0BodyArea) {
            bestT0BodyArea = softT0BodyArea;
          }
          if (t0StrictlyBetter || softBodyArea < bestBodyArea) {
            bestBodyArea = softBodyArea;
          }
          if (bodyStrictlyBetter || softScore < bestSoftScore) {
            bestSoftScore = softScore;
          }
          bestDistSq = distSq;
          bestX = tx;
          bestY = ty;
          bestDirX = candDirX;
        }
      } else {
        bestDistSq = distSq;
        bestX = tx;
        bestY = ty;
        bestDirX = candDirX;
      }
    }

    if (bestDistSq === Number.POSITIVE_INFINITY) {
      return false;
    }

    const dirAfterBoss = avoidBossSilhouette
      ? this.resolveBossSilhouetteFlankDirX(bestX, bestY, halfW, halfH, risePx, bestDirX)
      : bestDirX;
    const finalDirX = avoidCorridor
      ? this.resolveFlankDirX(bestX, bestY, halfW, halfH, dirAfterBoss)
      : dirAfterBoss;
    const placedBelow =
      avoidEntityBody &&
      entityAnchor !== null &&
      this.isPlacedDirectlyBelowEntity(bestX, bestY, halfW, halfH, risePx, entityAnchor);

    if (checkSoftAvoid && bestBodyArea > 1e-4) {
      this.considerSeededSoftFallback(
        bestX,
        bestY,
        bestT0BodyArea,
        bestBodyArea,
        bestSoftScore,
        bestDistSq,
        finalDirX,
        placedBelow,
      );
      return false;
    }

    this.resolvePosScratch.x = bestX;
    this.resolvePosScratch.y = bestY;
    this.resolvePosScratch.resolvedDirX = finalDirX;
    this.resolvePosScratch.hadOverlap = false;
    this.resolvePosScratch.placedBelowEntity = placedBelow;
    return true;
  }

  private isBossSilhouetteSubject(slot: DamageNumberSlot): boolean {
    return (
      this.bossSilhouetteActive &&
      !(slot.hasEntityAnchor && slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX)
    );
  }

  private overlapsBossSilhouette(x: number, y: number, halfW: number, halfH: number): boolean {
    if (!this.bossSilhouetteActive) {
      return false;
    }
    const bossHalfX = this.bossSilhouetteHalfX;
    const bossTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
    const bossBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
    const dx = x - this.bossSilhouetteX;
    return (
      (dx < 0 ? -dx : dx) < halfW + bossHalfX - 1e-4 &&
      y + halfH > bossTopY + 1e-4 &&
      y - halfH < bossBottomY - 1e-4
    );
  }

  private overlapsBossSilhouetteStrict(x: number, y: number, halfW: number, halfH: number): boolean {
    if (!this.bossSilhouetteActive) {
      return false;
    }
    const bossHalfX = this.bossSilhouetteHalfX;
    const bossTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
    const bossBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
    const dx = x - this.bossSilhouetteX;
    return (
      (dx < 0 ? -dx : dx) < halfW + bossHalfX &&
      y + halfH > bossTopY &&
      y - halfH < bossBottomY
    );
  }

  private overlapsPaddedBossSilhouette(x: number, y: number, halfW: number, halfH: number): boolean {
    if (!this.bossSilhouetteActive) {
      return false;
    }
    const bossHalfX = this.bossSilhouetteHalfX;
    const bossTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
    const bossBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
    const dx = x - this.bossSilhouetteX;
    return (
      (dx < 0 ? -dx : dx) < halfW + bossHalfX + BOSS_CROWN_CLAMP_PAD_PX - 1e-9 &&
      y + halfH > bossTopY - BOSS_CROWN_CLAMP_PAD_PX + 1e-9 &&
      y - halfH < bossBottomY + BOSS_CROWN_CLAMP_PAD_PX - 1e-9
    );
  }

  private projectOutsideBossSilhouetteX(
    x: number,
    halfW: number,
    minX: number,
    maxX: number,
    prefSide: 1 | -1,
  ): number {
    const bossHalfX = this.bossSilhouetteHalfX;
    const leftEdge = this.bossSilhouetteX - bossHalfX - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const rightEdge = this.bossSilhouetteX + bossHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const leftOk = minX <= leftEdge;
    const rightOk = rightEdge <= maxX;
    if (!leftOk && !rightOk) {
      const tightLeft = this.bossSilhouetteX - bossHalfX - halfW;
      const tightRight = this.bossSilhouetteX + bossHalfX + halfW;
      const tightLeftOk = minX <= tightLeft;
      const tightRightOk = tightRight <= maxX;
      if (tightLeftOk && !tightRightOk) {
        return tightLeft;
      }
      if (tightRightOk && !tightLeftOk) {
        return tightRight;
      }
      if (tightLeftOk && tightRightOk) {
        return prefSide < 0 ? tightLeft : tightRight;
      }
      return clamp(x, minX, maxX);
    }
    if (leftOk && !rightOk) {
      return leftEdge;
    }
    if (rightOk && !leftOk) {
      return rightEdge;
    }
    if (x < this.bossSilhouetteX - 1e-4) {
      return leftEdge;
    }
    if (x > this.bossSilhouetteX + 1e-4) {
      return rightEdge;
    }
    return prefSide < 0 ? leftEdge : rightEdge;
  }

  private alignDriftAwayFromBossSilhouette(slot: DamageNumberSlot): void {
    if (!this.isBossSilhouetteSubject(slot) || slot.driftVx === 0) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const bossHalfX = this.bossSilhouetteHalfX;
    const clearX = halfW + bossHalfX;
    const onLeft = slot.x <= this.bossSilhouetteX - clearX + 1e-4;
    const onRight = slot.x >= this.bossSilhouetteX + clearX - 1e-4;
    if (!((onLeft && slot.driftVx > 0) || (onRight && slot.driftVx < 0))) {
      return;
    }
    const halfH = slot.boxHeight * 0.5;
    const bossTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
    if (slot.y + halfH <= bossTopY + 1e-4) {
      return;
    }
    const bossBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
    if (slot.y - slot.risePx - halfH >= bossBottomY - 1e-4) {
      return;
    }
    const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
    const easedRise = 1 - Math.pow(1 - progress, 4);
    const remainingRise = slot.risePx * (1 - easedRise);
    if (slot.y - remainingRise - halfH >= bossBottomY - 1e-4) {
      return;
    }
    const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
    const prevDrift = slot.driftVx * factor;
    slot.driftVx = -slot.driftVx;
    const nextDrift = slot.driftVx * factor;
    slot.sepOffsetX += prevDrift - nextDrift;
  }

  private resolveBossSilhouetteFlankDirX(
    x: number,
    y: number,
    halfW: number,
    halfH: number,
    risePx: number,
    fallbackDirX: 1 | -1,
  ): 1 | -1 {
    if (!this.bossSilhouetteActive) {
      return fallbackDirX;
    }
    const bossHalfX = this.bossSilhouetteHalfX;
    const bossTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
    const bossBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
    const dx = x - this.bossSilhouetteX;
    const absDx = dx < 0 ? -dx : dx;
    if (
      absDx <= halfW + bossHalfX + 96 &&
      y + halfH > bossTopY - 48 &&
      y - risePx - halfH < bossBottomY + 24
    ) {
      if (dx < -1e-4) {
        return -1;
      }
      if (dx > 1e-4) {
        return 1;
      }
    }
    return fallbackDirX;
  }

  private overlapsCorridor(x: number, y: number, halfW: number, halfH: number): boolean {
    if (!this.corridorActive) {
      return false;
    }
    if (y - halfH >= this.corridorMaxY) {
      return false;
    }
    return x + halfW > this.corridorMinX && x - halfW < this.corridorMaxX;
  }

  private canFitOutsideCorridor(halfW: number, safeMinX: number, safeMaxX: number): boolean {
    if (!this.corridorActive) {
      return false;
    }
    const leftOk = safeMinX <= this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
    const rightOk = this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX <= safeMaxX;
    return leftOk || rightOk;
  }

  private canFitBelowCorridor(halfH: number, safeMaxY: number): boolean {
    if (!this.corridorActive || !Number.isFinite(this.corridorMaxY)) {
      return false;
    }
    return this.corridorMaxY + halfH + 0.5 <= safeMaxY;
  }

  private canAvoidCorridor(
    halfW: number,
    halfH: number,
    safeMinX: number,
    safeMaxX: number,
    safeMaxY: number,
  ): boolean {
    return (
      this.canFitOutsideCorridor(halfW, safeMinX, safeMaxX) ||
      this.canFitBelowCorridor(halfH, safeMaxY)
    );
  }

  private projectToCorridorFlankX(
    originX: number,
    halfW: number,
    safeMinX: number,
    safeMaxX: number,
    tieDirX: 1 | -1,
  ): number {
    const leftEdge = this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
    const rightEdge = this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX;
    const leftOk = safeMinX <= leftEdge;
    const rightOk = rightEdge <= safeMaxX;
    if (!leftOk && !rightOk) {
      return originX;
    }
    if (leftOk && !rightOk) {
      return leftEdge;
    }
    if (rightOk && !leftOk) {
      return rightEdge;
    }
    const corridorMidX = this.corridorMinX * 0.5 + this.corridorMaxX * 0.5;
    if (originX < corridorMidX - 1e-4) {
      return leftEdge;
    }
    if (originX > corridorMidX + 1e-4) {
      return rightEdge;
    }
    return tieDirX < 0 ? leftEdge : rightEdge;
  }

  private alignDriftAwayFromBoss(slot: DamageNumberSlot): void {
    if (
      !slot.hasEntityAnchor ||
      slot.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX ||
      slot.driftVx === 0
    ) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const er = slot.entityRadius;
    const ey = slot.lastTargetY;
    if (slot.y + halfH <= ey - er + 1e-4 || slot.y - halfH >= ey + er * ENTITY_BODY_CORE_RATIO - 1e-4) {
      return;
    }
    const bossHalfX = halfW + er * BOSS_CROWN_WIDTH_RATIO;
    const onLeft = slot.x <= slot.lastTargetX - bossHalfX + 1e-4;
    const onRight = slot.x >= slot.lastTargetX + bossHalfX - 1e-4;
    if ((onLeft && slot.driftVx > 0) || (onRight && slot.driftVx < 0)) {
      const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
      const prevDrift = slot.driftVx * factor;
      slot.driftVx = -slot.driftVx;
      const nextDrift = slot.driftVx * factor;
      slot.sepOffsetX += prevDrift - nextDrift;
    }
  }

  private alignDriftAwayFromOwnBody(slot: DamageNumberSlot): void {
    if (
      !slot.hasEntityAnchor ||
      slot.entityRadius <= 0 ||
      slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX ||
      slot.driftVx === 0
    ) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const er = slot.entityRadius;
    const topClear = slot.entityTopClearancePx;
    const botClear = slot.entityBottomClearancePx;
    const barHalfW = slot.entityBarHalfWidthPx;
    const bodyTopR = er + (topClear > NON_BOSS_HULL_RIM_PAD_PX ? topClear : NON_BOSS_HULL_RIM_PAD_PX);
    const bodyBotR = er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
    const ey = slot.lastTargetY;
    if (slot.y + halfH <= ey - bodyTopR + 1e-4 || slot.y - halfH >= ey + bodyBotR - 1e-4) {
      return;
    }
    const bodyHalfX = halfW + computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
    const onLeft = slot.x <= slot.lastTargetX - bodyHalfX + 1e-4;
    const onRight = slot.x >= slot.lastTargetX + bodyHalfX - 1e-4;
    if ((onLeft && slot.driftVx > 0) || (onRight && slot.driftVx < 0)) {
      const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
      const prevDrift = slot.driftVx * factor;
      slot.driftVx = -slot.driftVx;
      const nextDrift = slot.driftVx * factor;
      slot.sepOffsetX += prevDrift - nextDrift;
    }
  }

  private alignDriftAwayFromCorridor(slot: DamageNumberSlot): void {
    if (!this.corridorActive || slot.driftVx === 0) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    if (slot.y - halfH >= this.corridorMaxY) {
      return;
    }
    const onLeftFlank = slot.x + halfW <= this.corridorMinX + 1e-4;
    const onRightFlank = slot.x - halfW >= this.corridorMaxX - 1e-4;
    if ((onLeftFlank && slot.driftVx > 0) || (onRightFlank && slot.driftVx < 0)) {
      const progress = slot.lifetimeMs > 0 ? clamp01(slot.ageMs / slot.lifetimeMs) : 0;
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const factor = (slot.lifetimeMs / 1000) * 0.45 * easedRise;
      const prevDrift = slot.driftVx * factor;
      slot.driftVx = -slot.driftVx;
      const nextDrift = slot.driftVx * factor;
      slot.sepOffsetX += prevDrift - nextDrift;
    }
  }

  private resolveFlankDirX(
    x: number,
    y: number,
    halfW: number,
    halfH: number,
    fallbackDirX: 1 | -1,
  ): 1 | -1 {
    if (!this.corridorActive || y - halfH >= this.corridorMaxY) {
      return fallbackDirX;
    }
    if (x + halfW <= this.corridorMinX + 1e-4) {
      return -1;
    }
    if (x - halfW >= this.corridorMaxX - 1e-4) {
      return 1;
    }
    return fallbackDirX;
  }

  setConfig(config: PartialFeelConfig['damageNumbers']): void {
    const prevCapacity = this.slots.length;
    this.config = normalizeFeelConfig(
      { damageNumbers: config },
      { ...DEFAULT_FEEL_CONFIG, damageNumbers: this.config },
    ).damageNumbers;
    this.tierSpecNormal = DamageNumberPool.buildTierSpec(
      this.config.normal,
      PALETTE.damageNumber.normal,
      PALETTE.damageNumber.stroke,
    );
    this.tierSpecArmored = DamageNumberPool.buildTierSpec(
      this.config.armored,
      PALETTE.damageNumber.armored,
      PALETTE.damageNumber.stroke,
    );
    this.tierSpecCrit = DamageNumberPool.buildTierSpec(
      this.config.crit,
      PALETTE.damageNumber.crit,
      PALETTE.damageNumber.critStroke,
    );
    const nextCapacity = this.config.maxActive;
    if (nextCapacity !== prevCapacity) {
      const activeSlots = this.slots
        .filter((slot) => slot.active && !isSlotPoisonedOrExpired(slot))
        .sort((a, b) => {
          const critDiff = (b.tier === 'crit' ? 1 : 0) - (a.tier === 'crit' ? 1 : 0);
          if (critDiff !== 0) {
            return critDiff;
          }
          const ratioA = a.lifetimeMs > 0 ? a.ageMs / a.lifetimeMs : 1;
          const ratioB = b.lifetimeMs > 0 ? b.ageMs / b.lifetimeMs : 1;
          if (ratioA !== ratioB) {
            return ratioA - ratioB;
          }
          return b.id - a.id;
        });
      const nextSlots = Array.from({ length: nextCapacity }, createEmptySlot);
      const keepCount = Math.min(activeSlots.length, nextCapacity);
      for (let i = 0; i < keepCount; i += 1) {
        const kept = activeSlots[i];
        if (kept) {
          nextSlots[i] = kept;
        }
      }
      this.slots = nextSlots;
      this.packedOx = new Float64Array(nextCapacity);
      this.packedOy = new Float64Array(nextCapacity);
      this.packedReqX = new Float64Array(nextCapacity);
      this.packedReqY = new Float64Array(nextCapacity);
      this.packedInvReqX = new Float64Array(nextCapacity);
      this.packedInvReqY = new Float64Array(nextCapacity);
      this.dnGridNext = new Int32Array(nextCapacity);
      this.colMinX = new Float64Array(nextCapacity);
      this.colMaxX = new Float64Array(nextCapacity);
      this.colMinY = new Float64Array(nextCapacity);
      this.colMaxY = new Float64Array(nextCapacity);
      this.colStartX = new Float64Array(nextCapacity);
      this.colStartY = new Float64Array(nextCapacity);
      this.frameSyncOriginX = new Float64Array(nextCapacity);
      this.frameSyncOriginY = new Float64Array(nextCapacity);
      this.hasFrameSyncOrigin = new Uint8Array(nextCapacity);
      this.largeFrameSyncOrigin = new Uint8Array(nextCapacity);
      this.colHasRect = new Uint8Array(nextCapacity);
      this.setBoundsNeedsDodge = new Uint8Array(nextCapacity);
      this.failedRelocMask = new Uint8Array(nextCapacity);
      this.relocatedThisFrame = new Uint8Array(nextCapacity);
      this.relocBackoffFrames = new Uint8Array(nextCapacity);
      this.corridorBackoffFrames = new Uint8Array(nextCapacity);
      this.bossSilhouetteBackoffFrames = new Uint8Array(nextCapacity);
      this.nonBossFlippedBarBackoffFrames = new Uint8Array(nextCapacity);
      this.syncNonBossFlippedBarBackoffAnchor();
      if (this.bossSilhouetteActive) {
        this.hasBossSilhouetteBackoffAnchor = true;
        this.bossSilhouetteBackoffAnchorX = this.bossSilhouetteX;
        this.bossSilhouetteBackoffAnchorY = this.bossSilhouetteY;
        this.bossSilhouetteBackoffAnchorHalfX = this.bossSilhouetteHalfX;
        this.bossSilhouetteBackoffAnchorTop = this.bossSilhouetteTopExtent;
        this.bossSilhouetteBackoffAnchorBottom = this.bossSilhouetteBottomExtent;
      }
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
    if (!this.config.handoffEnabled) {
      let released = false;
      for (const slot of this.slots) {
        if (slot.active && !isSlotPoisonedOrExpired(slot) && slot.revealDelayMs > 0) {
          slot.revealDelayMs = 0;
          if (slot.tier === 'crit') {
            slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
          }
          released = true;
        }
      }
      if (released) {
        this.collisionsDirty = true;
        this.snapshotDirty = true;
      }
    }
  }

  private nextRandom(): number {
    this.prngState = (this.prngState + 0x6d2b79f5) | 0;
    let t = this.prngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private allocateSlotIndex(): number {
    let oldestNonCritIndex = -1;
    let oldestNonCritRatio = -1;
    let oldestNonCritId = Number.POSITIVE_INFINITY;
    let oldestAnyIndex = 0;
    let oldestAnyRatio = -1;
    let oldestAnyId = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active || isSlotPoisonedOrExpired(slot)) {
        return i;
      }
      const ratio = slot.lifetimeMs > 0 ? slot.ageMs / slot.lifetimeMs : 1;
      if (ratio > oldestAnyRatio || (ratio === oldestAnyRatio && slot.id < oldestAnyId)) {
        oldestAnyRatio = ratio;
        oldestAnyId = slot.id;
        oldestAnyIndex = i;
      }
      if (
        slot.tier !== 'crit' &&
        (ratio > oldestNonCritRatio ||
          (ratio === oldestNonCritRatio && slot.id < oldestNonCritId))
      ) {
        oldestNonCritRatio = ratio;
        oldestNonCritId = slot.id;
        oldestNonCritIndex = i;
      }
    }
    return oldestNonCritIndex !== -1 ? oldestNonCritIndex : oldestAnyIndex;
  }

  private readonly purgeStaleComboEntry = (entry: TargetComboEntry, id: string): void => {
    if (this.clockMs - entry.lastSpawnTimeMs > COMBO_WINDOW_MS) {
      this.targetComboMap.delete(id);
      if (this.comboEntryPool.length < MAX_COMBO_ENTRIES) {
        this.comboEntryPool.push(entry);
      }
    }
  };

  private pendingComboRebaseShiftMs = 0;

  private readonly rebaseComboEntry = (entry: TargetComboEntry): void => {
    entry.lastSpawnTimeMs -= this.pendingComboRebaseShiftMs;
  };

  private readonly recycleComboEntry = (entry: TargetComboEntry): void => {
    if (this.comboEntryPool.length < MAX_COMBO_ENTRIES) {
      this.comboEntryPool.push(entry);
    }
  };

  private readonly findOldestComboEntry = (entry: TargetComboEntry, id: string): void => {
    if (this.oldestComboKey === null || entry.lastSpawnTimeMs < this.oldestComboTimeMs) {
      this.oldestComboKey = id;
      this.oldestComboTimeMs = entry.lastSpawnTimeMs;
      this.oldestComboEntry = entry;
    }
  };

  private evictOldestComboEntry(): boolean {
    this.oldestComboKey = null;
    this.oldestComboTimeMs = Number.POSITIVE_INFINITY;
    this.oldestComboEntry = null;
    this.targetComboMap.forEach(this.findOldestComboEntry);
    return this.consumeEvictedComboEntry();
  }

  private consumeEvictedComboEntry(): boolean {
    const oldestKey = this.oldestComboKey;
    const evicted = this.oldestComboEntry;
    this.oldestComboKey = null;
    this.oldestComboEntry = null;
    if (oldestKey === null) {
      return false;
    }
    this.targetComboMap.delete(oldestKey);
    if (evicted !== null && this.comboEntryPool.length < MAX_COMBO_ENTRIES) {
      this.comboEntryPool.push(evicted);
    }
    return true;
  }

  private purgeStaleCombos(): void {
    if (this.targetComboMap.size === 0) {
      return;
    }
    this.targetComboMap.forEach(this.purgeStaleComboEntry);
  }

  private consumeTargetCombo(
    targetId: string | null,
    anchorX: number,
    bounds: RenderRoadBounds | null,
  ): { readonly comboIndex: number; readonly dirX: 1 | -1 } {
    const out = this.comboResultScratch;
    const defaultDirX: 1 | -1 =
      bounds !== null && anchorX > bounds.right - RIGHT_WALL_MIRROR_MARGIN_PX ? -1 : 1;
    if (targetId === null) {
      out.comboIndex = 0;
      out.dirX = defaultDirX;
      return out;
    }
    const existing = this.targetComboMap.get(targetId);
    if (existing) {
      if (this.clockMs - existing.lastSpawnTimeMs <= COMBO_WINDOW_MS) {
        const comboIndex = existing.count;
        existing.count = comboIndex + 1;
        existing.lastSpawnTimeMs = this.clockMs;
        out.comboIndex = comboIndex;
        out.dirX = existing.dirX;
        return out;
      }
      // Refresh stale entry in place and re-insert to keep LRU insertion order accurate without GC
      this.targetComboMap.delete(targetId);
      existing.count = 1;
      existing.lastSpawnTimeMs = this.clockMs;
      existing.dirX = defaultDirX;
      this.targetComboMap.set(targetId, existing);
      out.comboIndex = 0;
      out.dirX = defaultDirX;
      return out;
    }
    if (this.targetComboMap.size >= MAX_COMBO_ENTRIES) {
      this.purgeStaleCombos();
      while (this.targetComboMap.size >= MAX_COMBO_ENTRIES) {
        if (!this.evictOldestComboEntry()) {
          break;
        }
      }
    }
    let entry = this.comboEntryPool.pop();
    if (entry) {
      entry.count = 1;
      entry.lastSpawnTimeMs = this.clockMs;
      entry.dirX = defaultDirX;
    } else {
      entry = {
        count: 1,
        lastSpawnTimeMs: this.clockMs,
        dirX: defaultDirX,
      };
    }
    this.targetComboMap.set(targetId, entry);
    out.comboIndex = 0;
    out.dirX = defaultDirX;
    return out;
  }

  private findLatestTargetSlot(targetId: string, ignoreIndex: number): DamageNumberSlot | null {
    let latest: DamageNumberSlot | null = null;
    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const candidate = this.slots[i];
      if (!candidate || !candidate.active || isSlotPoisonedOrExpired(candidate) || candidate.targetId !== targetId) {
        continue;
      }
      if (latest === null || candidate.id > latest.id) {
        latest = candidate;
      }
    }
    return latest;
  }

  private packActivePlacementSlots(
    boxWidth: number,
    boxHeight: number,
    ignoreIndex: number,
  ): number {
    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    const ox = this.packedOx;
    const oy = this.packedOy;
    const rx = this.packedReqX;
    const ry = this.packedReqY;
    const irx = this.packedInvReqX;
    const iry = this.packedInvReqY;
    let count = 0;
    let maxReqX = 0;
    let maxReqY = 0;
    let minSlotX = Number.POSITIVE_INFINITY;
    let minSlotY = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.slots.length; i += 1) {
      if (i === ignoreIndex) {
        continue;
      }
      const other = this.slots[i];
      if (!other || !other.active || isSlotPoisonedOrExpired(other)) {
        continue;
      }
      const rawReqX = (boxWidth + other.boxWidth) * 0.5 + OVERLAP_GAP_X;
      const rawReqY = (boxHeight + other.boxHeight) * 0.5 + OVERLAP_GAP_Y;
      const reqX = minX > rawReqX ? minX : rawReqX;
      const reqY = minY > rawReqY ? minY : rawReqY;
      ox[count] = other.x;
      oy[count] = other.y;
      rx[count] = reqX;
      ry[count] = reqY;
      irx[count] = 1 / (reqX > 1 ? reqX : 1);
      iry[count] = 1 / (reqY > 1 ? reqY : 1);
      if (reqX > maxReqX) maxReqX = reqX;
      if (reqY > maxReqY) maxReqY = reqY;
      if (other.x < minSlotX) minSlotX = other.x;
      if (other.y < minSlotY) minSlotY = other.y;
      count += 1;
    }

    this.packedCount = count;

    if (count > 12) {
      const cellSize = Math.max(96, maxReqX, maxReqY);
      const invCell = 1 / cellSize;
      this.dnGridOriginX = minSlotX;
      this.dnGridOriginY = minSlotY;
      this.dnGridInvCell = invCell;
      const head = this.dnGridHead;
      const next = this.dnGridNext;
      head.fill(-1);
      for (let i = 0; i < count; i += 1) {
        let cx = Math.floor((ox[i]! - minSlotX) * invCell);
        if (cx < 0) cx = 0;
        else if (cx > 11) cx = 11;
        let cy = Math.floor((oy[i]! - minSlotY) * invCell);
        if (cy < 0) cy = 0;
        else if (cy > 11) cy = 11;
        const cell = cy * 12 + cx;
        next[i] = head[cell]!;
        head[cell] = i;
      }
      this.dnGridActive = true;
    } else {
      this.dnGridActive = false;
    }
    return count;
  }

  private hasPackedOverlapFast(x: number, y: number): boolean {
    const ox = this.packedOx;
    const oy = this.packedOy;
    const rx = this.packedReqX;
    const ry = this.packedReqY;

    if (!this.dnGridActive) {
      const count = this.packedCount;
      for (let i = 0; i < count; i += 1) {
        const dx = x - ox[i]!;
        if ((dx < 0 ? -dx : dx) < rx[i]!) {
          const dy = y - oy[i]!;
          if ((dy < 0 ? -dy : dy) < ry[i]!) {
            return true;
          }
        }
      }
      return false;
    }

    const invCell = this.dnGridInvCell;
    const rawCx = Math.floor((x - this.dnGridOriginX) * invCell);
    const rawCy = Math.floor((y - this.dnGridOriginY) * invCell);
    const minCx = rawCx <= 1 ? 0 : rawCx - 1 > 11 ? 11 : rawCx - 1;
    const maxCx = rawCx + 1 < 0 ? 0 : rawCx + 1 >= 11 ? 11 : rawCx + 1;
    const minCy = rawCy <= 1 ? 0 : rawCy - 1 > 11 ? 11 : rawCy - 1;
    const maxCy = rawCy + 1 < 0 ? 0 : rawCy + 1 >= 11 ? 11 : rawCy + 1;
    const head = this.dnGridHead;
    const next = this.dnGridNext;

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const rowOff = cy * 12;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        let idx = head[rowOff + cx]!;
        while (idx !== -1) {
          const dx = x - ox[idx]!;
          if ((dx < 0 ? -dx : dx) < rx[idx]!) {
            const dy = y - oy[idx]!;
            if ((dy < 0 ? -dy : dy) < ry[idx]!) {
              return true;
            }
          }
          idx = next[idx]!;
        }
      }
    }
    return false;
  }

  private evaluatePackedPlacement(
    x: number,
    y: number,
    pruneBelowClearanceSq: number,
    out: PlacementEvalScratch,
  ): PlacementEvalScratch {
    const count = this.packedCount;
    const ox = this.packedOx;
    const oy = this.packedOy;
    const rx = this.packedReqX;
    const ry = this.packedReqY;
    const irx = this.packedInvReqX;
    const iry = this.packedInvReqY;
    let overlaps = false;
    let best = Number.POSITIVE_INFINITY;

    for (let i = 0; i < count; i += 1) {
      const dx = x - ox[i]!;
      const dy = y - oy[i]!;
      const absDx = dx < 0 ? -dx : dx;
      const absDy = dy < 0 ? -dy : dy;
      if (absDx < rx[i]! && absDy < ry[i]!) {
        overlaps = true;
        if (best <= pruneBelowClearanceSq) {
          out.overlaps = true;
          out.minClearanceSq = best;
          return out;
        }
      }
      const nx = dx * irx[i]!;
      const ny = dy * iry[i]!;
      const distSq = nx * nx + ny * ny;
      if (distSq < best) {
        best = distSq;
        if (overlaps && best <= pruneBelowClearanceSq) {
          out.overlaps = true;
          out.minClearanceSq = best;
          return out;
        }
      }
    }

    out.overlaps = overlaps;
    out.minClearanceSq = best;
    return out;
  }

  private overlapsEntityBody(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    entityX: number,
    entityY: number,
    entityRadius: number,
    topClearancePx = 0,
    bottomClearancePx = 0,
    barHalfWidthPx = 0,
  ): boolean {
    if (entityRadius <= 0) {
      return false;
    }
    const dx = cx - entityX;
    const absDx = dx < 0 ? -dx : dx;
    if (entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
      const coreR = entityRadius * ENTITY_BODY_CORE_RATIO;
      return (
        absDx < halfW + entityRadius * BOSS_CROWN_WIDTH_RATIO &&
        cy + halfH > entityY - entityRadius &&
        cy - halfH < entityY + coreR
      );
    }
    if (topClearancePx <= 0 && bottomClearancePx <= 0 && barHalfWidthPx <= 0) {
      const hullR = entityRadius + NON_BOSS_HULL_RIM_PAD_PX;
      const dy = cy - entityY;
      return absDx < halfW + hullR && (dy < 0 ? -dy : dy) < halfH + hullR;
    }
    const bodyHalfX = computeNonBossProtectedHalfX(
      entityRadius,
      topClearancePx,
      bottomClearancePx,
      barHalfWidthPx,
    );
    const topPad =
      topClearancePx > NON_BOSS_HULL_RIM_PAD_PX ? topClearancePx : NON_BOSS_HULL_RIM_PAD_PX;
    const botPad =
      bottomClearancePx > NON_BOSS_HULL_RIM_PAD_PX ? bottomClearancePx : NON_BOSS_HULL_RIM_PAD_PX;
    return (
      absDx < halfW + bodyHalfX &&
      cy + halfH > entityY - entityRadius - topPad &&
      cy - halfH < entityY + entityRadius + botPad
    );
  }

  private isPlacedDirectlyBelowEntity(
    cx: number,
    cy: number,
    halfW: number,
    halfH: number,
    risePx: number,
    entityAnchor: EntityAnchor,
  ): boolean {
    const er = entityAnchor.radius;
    if (er <= 0) {
      return false;
    }
    const isLargeBoss = er >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const topClear = isLargeBoss ? 0 : entityAnchor.topClearancePx;
    const botClear = isLargeBoss ? 0 : entityAnchor.bottomClearancePx;
    const barHalfW = isLargeBoss ? 0 : entityAnchor.barHalfWidthPx;
    const bodyHalfX = isLargeBoss
      ? er * BOSS_CROWN_WIDTH_RATIO
      : computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
    const bodyBotR = isLargeBoss
      ? er * ENTITY_BODY_CORE_RATIO
      : er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
    const dx = cx - entityAnchor.x;
    return (
      (dx < 0 ? -dx : dx) < halfW + bodyHalfX &&
      cy > entityAnchor.y &&
      cy - risePx < entityAnchor.y + halfH + bodyBotR
    );
  }

  private tryPickEntityDodgePocket(
    entityAnchor: EntityAnchor,
    safeRect: SafeRect,
    comboDirX: 1 | -1,
    halfW: number,
    halfH: number,
    risePx: number,
    jx: number,
    jy: number,
    avoidCorridor: boolean,
    canFitFlank: boolean,
    canFitBelow: boolean,
    belowCorridorY: number,
    ownTargetId: string | null = null,
    avoidPaddedBossSilhouette = false,
  ): boolean {
    const minX = safeRect.minX;
    const maxX = safeRect.maxX;
    const minY = safeRect.minY;
    const maxY = safeRect.maxY;
    const ex = entityAnchor.x;
    const ey = entityAnchor.y;
    const er = entityAnchor.radius;
    const isLargeBoss = er >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const topClear = isLargeBoss ? 0 : entityAnchor.topClearancePx;
    const botClear = isLargeBoss ? 0 : entityAnchor.bottomClearancePx;
    const barHalfW = isLargeBoss ? 0 : entityAnchor.barHalfWidthPx;
    const nonBossHalfX = computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
    const roadMidX = (minX + maxX) * 0.5;
    const preferredSide: 1 | -1 =
      ex > roadMidX + 8 ? -1 : ex < roadMidX - 8 ? 1 : comboDirX;
    const oppositeSide: 1 | -1 = preferredSide === 1 ? -1 : 1;
    const shoulderY = clamp(
      ey - (halfH > 28 ? halfH * 0.5 : er * 0.35),
      minY,
      maxY,
    );
    const hasNonBossBarPad = !isLargeBoss && (topClear > 0 || botClear > 0 || barHalfW > 0);
    const wideOffsetX = hasNonBossBarPad
      ? Math.max(er + SHOULDER_CLEAR_GAP_X, nonBossHalfX + SHOULDER_TIGHT_GAP_X) + halfW
      : er + halfW + SHOULDER_CLEAR_GAP_X;
    const tightOffsetX = hasNonBossBarPad
      ? Math.max(er + SHOULDER_TIGHT_GAP_X, nonBossHalfX + 2) + halfW
      : er + halfW + SHOULDER_TIGHT_GAP_X;
    const coreR = er * ENTITY_BODY_CORE_RATIO;
    const entityInCorridor =
      avoidCorridor &&
      canFitFlank &&
      ex + er > this.corridorMinX &&
      ex - er < this.corridorMaxX;
    const rawBelowY =
      ey + er + halfH + (isLargeBoss ? BELOW_FEET_GAP_Y : computeNonBossBelowFeetGapY(botClear));
    const belowFeetY = rawBelowY <= maxY ? rawBelowY : -1;
    const microJx = clamp(jx, -1.5, 1.5);
    const microJy = clamp(jy, -1.2, 1.2);

    const upperShoulderStepY = Math.max(er + halfH + 8, halfH * 2 + OVERLAP_GAP_Y + 4);
    const upperShoulderY = Math.max(minY, shoulderY - upperShoulderStepY);
    const hasUpperShoulderY = shoulderY - upperShoulderY > 1e-4;
    const lowerShoulderStepY = Math.max(
      this.config.minSpacingY,
      halfH * 2 + OVERLAP_GAP_Y + 2,
    );
    const lowerShoulderY = shoulderY + lowerShoulderStepY;
    const hasLowerShoulderY =
      isLargeBoss && lowerShoulderY <= maxY && lowerShoulderY <= ey + er + halfH + 6;
    const shoulderRowCount = 1 + (hasUpperShoulderY ? 1 : 0) + (hasLowerShoulderY ? 1 : 0);
    let blockedByFlippedBar = false;
    const checkSoftAvoid = this.nonBossSoftAvoidCount > 0;
    let hasSoftFb = false;
    let softFbX = 0;
    let softFbY = 0;
    let softFbDirX: 1 | -1 = preferredSide;
    let softFbBelow = false;
    let softFbT0BodyArea = Number.POSITIVE_INFINITY;
    let softFbBodyArea = Number.POSITIVE_INFINITY;
    let softFbScore = Number.POSITIVE_INFINITY;

    for (let row = 0; row < shoulderRowCount; row += 1) {
      let py: number;
      if (row === 0) {
        py = shoulderY;
      } else if (row === 1 && hasUpperShoulderY) {
        py = upperShoulderY;
      } else {
        py = lowerShoulderY;
      }
      for (let pi = 0; pi < 8; pi += 1) {
        let px: number;
        let pDirX: 1 | -1 = preferredSide;

        switch (pi) {
          case 0:
            px = ex + preferredSide * wideOffsetX;
            pDirX = preferredSide;
            break;
          case 1:
            px = ex + preferredSide * tightOffsetX;
            pDirX = preferredSide;
            break;
          case 2:
            px = ex + oppositeSide * wideOffsetX;
            pDirX = oppositeSide;
            break;
          case 3:
            px = ex + oppositeSide * tightOffsetX;
            pDirX = oppositeSide;
            break;
          case 4:
          case 5: {
            if (!entityInCorridor) {
              continue;
            }
            const side = pi === 4 ? preferredSide : oppositeSide;
            const flankX =
              side === 1
                ? this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX
                : this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
            const natWideX = ex + side * wideOffsetX;
            const delta = flankX - natWideX;
            if (
              (delta < 0 ? -delta : delta) > BOSS_SHOULDER_CORRIDOR_NUDGE_PX ||
              (side === 1 ? flankX < ex + er + halfW : flankX > ex - er - halfW)
            ) {
              continue;
            }
            px = flankX;
            pDirX = side;
            break;
          }
          default: {
            if (er < LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
              continue;
            }
            const side = pi === 6 ? preferredSide : oppositeSide;
            if (side === 1 ? ex + tightOffsetX <= maxX : ex - tightOffsetX >= minX) {
              continue;
            }
            px = side === 1 ? maxX : minX;
            const signedDistEx = side === 1 ? px - ex : ex - px;
            if (signedDistEx < coreR + halfW + SHOULDER_TIGHT_GAP_X) {
              continue;
            }
            pDirX = side;
            break;
          }
        }

        if (px < minX || px > maxX || py < minY || py > maxY) {
          continue;
        }
        if (avoidCorridor && this.overlapsCorridor(px, py, halfW, halfH)) {
          continue;
        }
        if (this.overlapsEntityBody(px, py, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW)) {
          continue;
        }
        if (
          !isLargeBoss &&
          this.bossSilhouetteActive &&
          (avoidPaddedBossSilhouette
            ? this.overlapsPaddedBossSilhouette(px, py, halfW, halfH)
            : this.overlapsBossSilhouetteStrict(px, py, halfW, halfH))
        ) {
          continue;
        }
        if (this.overlapsNonBossFlippedBar(px, py, halfW, halfH)) {
          blockedByFlippedBar = true;
          continue;
        }
        if (this.hasPackedOverlapFast(px, py)) {
          continue;
        }

        let finalX = px;
        let finalY = py;
        const applyJy = py > minY + 1e-4 ? microJy : 0;
        if (microJx !== 0 || applyJy !== 0) {
          const candX = clamp(px + microJx, minX, maxX);
          const candY = clamp(py + applyJy, minY, maxY);
          const minShoulderDist =
            pi >= 6
              ? Math.max(
                  coreR + halfW + SHOULDER_TIGHT_GAP_X,
                  halfW + er * BOSS_CROWN_WIDTH_RATIO + BOSS_CROWN_CLAMP_PAD_PX,
                )
              : er + halfW;
          const signedCandDist = pDirX === 1 ? candX - ex : ex - candX;
          if (
            signedCandDist >= minShoulderDist &&
            !(avoidCorridor && this.overlapsCorridor(candX, candY, halfW, halfH)) &&
            !this.overlapsEntityBody(candX, candY, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW) &&
            !(
              !isLargeBoss &&
              this.bossSilhouetteActive &&
              this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH)
            ) &&
            !this.overlapsNonBossFlippedBar(candX, candY, halfW, halfH) &&
            !this.hasPackedOverlapFast(candX, candY)
          ) {
            finalX = candX;
            finalY = candY;
          }
        }

        if (checkSoftAvoid) {
          const pathScratch = this.softAvoidPathScratch;
          this.evaluateSoftAvoidPathScoreInto(
            finalX,
            finalY,
            halfW,
            halfH,
            risePx,
            entityAnchor,
            ownTargetId,
            pathScratch,
          );
          const softT0BodyArea = pathScratch.t0BodyArea;
          const softBodyArea = pathScratch.bodyArea;
          const softScore = pathScratch.score;
          if (softScore > 1e-4) {
            if (
              isBetterSoftAvoidPathCandidate(
                softT0BodyArea,
                softBodyArea,
                softScore,
                0,
                softFbT0BodyArea,
                softFbBodyArea,
                softFbScore,
                0,
                hasSoftFb,
              )
            ) {
              const t0Better =
                !hasSoftFb ||
                (softT0BodyArea <= 1e-4 && softFbT0BodyArea > 1e-4) ||
                softT0BodyArea < softFbT0BodyArea - 1e-4;
              const bodyBetter =
                !hasSoftFb ||
                t0Better ||
                (softBodyArea <= 1e-4 && softFbBodyArea > 1e-4) ||
                softBodyArea < softFbBodyArea - 1e-4;
              hasSoftFb = true;
              if (softT0BodyArea < softFbT0BodyArea) {
                softFbT0BodyArea = softT0BodyArea;
              }
              if (t0Better || softBodyArea < softFbBodyArea) {
                softFbBodyArea = softBodyArea;
              }
              if (bodyBetter || softScore < softFbScore) {
                softFbScore = softScore;
              }
              softFbX = finalX;
              softFbY = finalY;
              softFbDirX = pDirX;
              softFbBelow = false;
            }
            continue;
          }
        }

        this.resolvePosScratch.x = finalX;
        this.resolvePosScratch.y = finalY;
        const dirAfterBoss =
          !isLargeBoss && this.bossSilhouetteActive
            ? this.resolveBossSilhouetteFlankDirX(finalX, finalY, halfW, halfH, risePx, pDirX)
            : pDirX;
        this.resolvePosScratch.resolvedDirX = avoidCorridor
          ? this.resolveFlankDirX(finalX, finalY, halfW, halfH, dirAfterBoss)
          : dirAfterBoss;
        this.resolvePosScratch.hadOverlap = false;
        this.resolvePosScratch.placedBelowEntity = false;
        return true;
      }
    }

    if (belowFeetY >= minY && belowFeetY <= maxY) {
      let px = clamp(ex, minX, maxX);
      let py = belowFeetY;
      let belowOk = true;
      if (avoidCorridor && this.overlapsCorridor(px, py, halfW, halfH)) {
        if (canFitFlank) {
          px = this.projectToCorridorFlankX(px, halfW, minX, maxX, preferredSide);
        } else if (canFitBelow) {
          py = belowCorridorY;
        } else {
          belowOk = false;
        }
      }
      if (
        belowOk &&
        px >= minX &&
        px <= maxX &&
        py >= minY &&
        py <= maxY &&
        !(avoidCorridor && this.overlapsCorridor(px, py, halfW, halfH)) &&
        !this.overlapsEntityBody(px, py, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW) &&
        !(
          !isLargeBoss &&
          this.bossSilhouetteActive &&
          (avoidPaddedBossSilhouette
            ? this.overlapsPaddedBossSilhouette(px, py, halfW, halfH)
            : this.overlapsBossSilhouetteStrict(px, py, halfW, halfH))
        )
      ) {
        if (this.overlapsNonBossFlippedBar(px, py, halfW, halfH)) {
          blockedByFlippedBar = true;
        } else if (!this.hasPackedOverlapFast(px, py)) {
          let finalX = px;
          let finalY = py;
          const applyJy = py > minY + 1e-4 ? microJy : 0;
          if (microJx !== 0 || applyJy !== 0) {
            const candX = clamp(px + microJx, minX, maxX);
            const candY = clamp(py + applyJy, minY, maxY);
            if (
              !(avoidCorridor && this.overlapsCorridor(candX, candY, halfW, halfH)) &&
              !this.overlapsEntityBody(candX, candY, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW) &&
              !(
                !isLargeBoss &&
                this.bossSilhouetteActive &&
                this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH)
              ) &&
              !this.overlapsNonBossFlippedBar(candX, candY, halfW, halfH) &&
              !this.hasPackedOverlapFast(candX, candY)
            ) {
              finalX = candX;
              finalY = candY;
            }
          }

          const candPlacedBelow = this.isPlacedDirectlyBelowEntity(
            finalX,
            finalY,
            halfW,
            halfH,
            risePx,
            entityAnchor,
          );
          if (checkSoftAvoid) {
            const pathScratch = this.softAvoidPathScratch;
            this.evaluateSoftAvoidPathScoreInto(
              finalX,
              finalY,
              halfW,
              halfH,
              risePx,
              entityAnchor,
              ownTargetId,
              pathScratch,
            );
            const softT0BodyArea = pathScratch.t0BodyArea;
            const softBodyArea = pathScratch.bodyArea;
            const softScore = pathScratch.score;
            if (softScore > 1e-4) {
              if (
                isBetterSoftAvoidPathCandidate(
                  softT0BodyArea,
                  softBodyArea,
                  softScore,
                  0,
                  softFbT0BodyArea,
                  softFbBodyArea,
                  softFbScore,
                  0,
                  hasSoftFb,
                )
              ) {
                const t0Better =
                  !hasSoftFb ||
                  (softT0BodyArea <= 1e-4 && softFbT0BodyArea > 1e-4) ||
                  softT0BodyArea < softFbT0BodyArea - 1e-4;
                const bodyBetter =
                  !hasSoftFb ||
                  t0Better ||
                  (softBodyArea <= 1e-4 && softFbBodyArea > 1e-4) ||
                  softBodyArea < softFbBodyArea - 1e-4;
                hasSoftFb = true;
                if (softT0BodyArea < softFbT0BodyArea) {
                  softFbT0BodyArea = softT0BodyArea;
                }
                if (t0Better || softBodyArea < softFbBodyArea) {
                  softFbBodyArea = softBodyArea;
                }
                if (bodyBetter || softScore < softFbScore) {
                  softFbScore = softScore;
                }
                softFbX = finalX;
                softFbY = finalY;
                softFbDirX = preferredSide;
                softFbBelow = candPlacedBelow;
              }
            } else {
              this.resolvePosScratch.x = finalX;
              this.resolvePosScratch.y = finalY;
              const dirAfterBoss =
                !isLargeBoss && this.bossSilhouetteActive
                  ? this.resolveBossSilhouetteFlankDirX(
                      finalX,
                      finalY,
                      halfW,
                      halfH,
                      risePx,
                      preferredSide,
                    )
                  : preferredSide;
              this.resolvePosScratch.resolvedDirX = avoidCorridor
                ? this.resolveFlankDirX(finalX, finalY, halfW, halfH, dirAfterBoss)
                : dirAfterBoss;
              this.resolvePosScratch.hadOverlap = false;
              this.resolvePosScratch.placedBelowEntity = candPlacedBelow;
              return true;
            }
          } else {
            this.resolvePosScratch.x = finalX;
            this.resolvePosScratch.y = finalY;
            const dirAfterBoss =
              !isLargeBoss && this.bossSilhouetteActive
                ? this.resolveBossSilhouetteFlankDirX(
                    finalX,
                    finalY,
                    halfW,
                    halfH,
                    risePx,
                    preferredSide,
                  )
                : preferredSide;
            this.resolvePosScratch.resolvedDirX = avoidCorridor
              ? this.resolveFlankDirX(finalX, finalY, halfW, halfH, dirAfterBoss)
              : dirAfterBoss;
            this.resolvePosScratch.hadOverlap = false;
            this.resolvePosScratch.placedBelowEntity = candPlacedBelow;
            return true;
          }
        }
      }
    }

    if (blockedByFlippedBar && this.nonBossFlippedBarCount > 0) {
      const belowBarY = this.nonBossFlippedBarMaxY + halfH + NON_BOSS_BAR_CLEAR_GAP_Y;
      if (
        belowBarY >= minY &&
        belowBarY <= maxY &&
        belowBarY > shoulderY &&
        belowBarY - shoulderY <= MAX_STD_FRAME_DISP
      ) {
        for (let pi = 0; pi < 4; pi += 1) {
          const side: 1 | -1 = pi < 2 ? preferredSide : oppositeSide;
          const offX = (pi & 1) === 0 ? wideOffsetX : tightOffsetX;
          const px = ex + side * offX;
          const py = belowBarY;
          if (px < minX || px > maxX) {
            continue;
          }
          if (avoidCorridor && this.overlapsCorridor(px, py, halfW, halfH)) {
            continue;
          }
          if (this.overlapsEntityBody(px, py, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW)) {
            continue;
          }
          if (
            !isLargeBoss &&
            this.bossSilhouetteActive &&
            (avoidPaddedBossSilhouette
              ? this.overlapsPaddedBossSilhouette(px, py, halfW, halfH)
              : this.overlapsBossSilhouetteStrict(px, py, halfW, halfH))
          ) {
            continue;
          }
          if (this.overlapsNonBossFlippedBar(px, py, halfW, halfH)) {
            continue;
          }
          if (this.hasPackedOverlapFast(px, py)) {
            continue;
          }
          const candPlacedBelow = this.isPlacedDirectlyBelowEntity(
            px,
            py,
            halfW,
            halfH,
            risePx,
            entityAnchor,
          );
          if (checkSoftAvoid) {
            const pathScratch = this.softAvoidPathScratch;
            this.evaluateSoftAvoidPathScoreInto(
              px,
              py,
              halfW,
              halfH,
              risePx,
              entityAnchor,
              ownTargetId,
              pathScratch,
            );
            const softT0BodyArea = pathScratch.t0BodyArea;
            const softBodyArea = pathScratch.bodyArea;
            const softScore = pathScratch.score;
            if (softScore > 1e-4) {
              if (
                isBetterSoftAvoidPathCandidate(
                  softT0BodyArea,
                  softBodyArea,
                  softScore,
                  0,
                  softFbT0BodyArea,
                  softFbBodyArea,
                  softFbScore,
                  0,
                  hasSoftFb,
                )
              ) {
                const t0Better =
                  !hasSoftFb ||
                  (softT0BodyArea <= 1e-4 && softFbT0BodyArea > 1e-4) ||
                  softT0BodyArea < softFbT0BodyArea - 1e-4;
                const bodyBetter =
                  !hasSoftFb ||
                  t0Better ||
                  (softBodyArea <= 1e-4 && softFbBodyArea > 1e-4) ||
                  softBodyArea < softFbBodyArea - 1e-4;
                hasSoftFb = true;
                if (softT0BodyArea < softFbT0BodyArea) {
                  softFbT0BodyArea = softT0BodyArea;
                }
                if (t0Better || softBodyArea < softFbBodyArea) {
                  softFbBodyArea = softBodyArea;
                }
                if (bodyBetter || softScore < softFbScore) {
                  softFbScore = softScore;
                }
                softFbX = px;
                softFbY = py;
                softFbDirX = side;
                softFbBelow = candPlacedBelow;
              }
              continue;
            }
          }
          this.resolvePosScratch.x = px;
          this.resolvePosScratch.y = py;
          const dirAfterBoss =
            !isLargeBoss && this.bossSilhouetteActive
              ? this.resolveBossSilhouetteFlankDirX(px, py, halfW, halfH, risePx, side)
              : side;
          this.resolvePosScratch.resolvedDirX = avoidCorridor
            ? this.resolveFlankDirX(px, py, halfW, halfH, dirAfterBoss)
            : dirAfterBoss;
          this.resolvePosScratch.hadOverlap = false;
          this.resolvePosScratch.placedBelowEntity = candPlacedBelow;
          return true;
        }
      }
    }

    if (hasSoftFb) {
      const dirAfterBoss =
        !isLargeBoss && this.bossSilhouetteActive
          ? this.resolveBossSilhouetteFlankDirX(softFbX, softFbY, halfW, halfH, risePx, softFbDirX)
          : softFbDirX;
      const finalFbDirX = avoidCorridor
        ? this.resolveFlankDirX(softFbX, softFbY, halfW, halfH, dirAfterBoss)
        : dirAfterBoss;
      if (softFbBodyArea <= 1e-4) {
        this.resolvePosScratch.x = softFbX;
        this.resolvePosScratch.y = softFbY;
        this.resolvePosScratch.resolvedDirX = finalFbDirX;
        this.resolvePosScratch.hadOverlap = false;
        this.resolvePosScratch.placedBelowEntity = softFbBelow;
        return true;
      }
      const fdx = softFbX - ex;
      const fdy = softFbY - ey;
      this.considerSeededSoftFallback(
        softFbX,
        softFbY,
        softFbT0BodyArea,
        softFbBodyArea,
        softFbScore,
        fdx * fdx + fdy * fdy,
        finalFbDirX,
        softFbBelow,
      );
      return false;
    }

    return false;
  }

  private tryPickBossSilhouetteDodgePocket(
    origX: number,
    origY: number,
    entityAnchor: EntityAnchor | null,
    safeRect: SafeRect | null,
    prefSide: 1 | -1,
    halfW: number,
    halfH: number,
    risePx: number,
    jx: number,
    jy: number,
    avoidCorridor: boolean,
    ownTargetId: string | null = null,
  ): boolean {
    if (!this.bossSilhouetteActive) {
      return false;
    }
    const minX = safeRect ? safeRect.minX : Number.NEGATIVE_INFINITY;
    const maxX = safeRect ? safeRect.maxX : Number.POSITIVE_INFINITY;
    const minY = safeRect ? safeRect.minY : Number.NEGATIVE_INFINITY;
    const maxY = safeRect ? safeRect.maxY : Number.POSITIVE_INFINITY;
    const bx = this.bossSilhouetteX;
    const by = this.bossSilhouetteY;
    const bossHalfX = this.bossSilhouetteHalfX;
    const leftOutX = bx - bossHalfX - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const rightOutX = bx + bossHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const aboveY = by - this.bossSilhouetteTopExtent - halfH - BOSS_CROWN_CLAMP_PAD_PX;
    const belowY = by + this.bossSilhouetteBottomExtent + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    const primFlankX = prefSide === 1 ? rightOutX : leftOutX;
    const oppFlankX = prefSide === 1 ? leftOutX : rightOutX;
    const clampedOrigX = safeRect ? clamp(origX, minX, maxX) : origX;
    const clampedOrigY = safeRect ? clamp(origY, minY, maxY) : origY;
    const stepX = Math.max(this.config.minSpacingX, halfW * 2 + OVERLAP_GAP_X + 2);
    const stepY = Math.max(this.config.minSpacingY, halfH * 2 + OVERLAP_GAP_Y + 2);
    const hasOwnEntity = entityAnchor !== null && entityAnchor.radius > 0;
    const ex = entityAnchor ? entityAnchor.x : 0;
    const ey = entityAnchor ? entityAnchor.y : 0;
    const er = entityAnchor ? entityAnchor.radius : 0;
    const ownTopClear =
      entityAnchor !== null && er < LARGE_ENTITY_WALL_HUG_RADIUS_PX
        ? entityAnchor.topClearancePx
        : 0;
    const ownBotClear =
      entityAnchor !== null && er < LARGE_ENTITY_WALL_HUG_RADIUS_PX
        ? entityAnchor.bottomClearancePx
        : 0;
    const ownBarHalfW =
      entityAnchor !== null && er < LARGE_ENTITY_WALL_HUG_RADIUS_PX
        ? entityAnchor.barHalfWidthPx
        : 0;

    const checkSoftAvoid = this.nonBossSoftAvoidCount > 0;
    let bestX = clampedOrigX;
    let bestY = clampedOrigY;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestT0BodyArea = Number.POSITIVE_INFINITY;
    let bestBodyArea = Number.POSITIVE_INFINITY;
    let bestSoftScore = Number.POSITIVE_INFINITY;

    for (let c = 0; c < 23; c += 1) {
      let px = clampedOrigX;
      let py = clampedOrigY;
      switch (c) {
        case 0:
          px = primFlankX;
          py = clampedOrigY;
          break;
        case 1:
          px = primFlankX;
          py = clampedOrigY - stepY;
          break;
        case 2:
          px = primFlankX;
          py = clampedOrigY + stepY;
          break;
        case 3:
          px = primFlankX;
          py = clampedOrigY - stepY * 2;
          break;
        case 4:
          px = primFlankX;
          py = clampedOrigY + stepY * 2;
          break;
        case 5:
          px = primFlankX + prefSide * stepX;
          py = clampedOrigY;
          break;
        case 6:
          px = primFlankX + prefSide * stepX;
          py = clampedOrigY - stepY;
          break;
        case 7:
          px = clampedOrigX;
          py = aboveY;
          break;
        case 8:
          px = clampedOrigX + prefSide * stepX;
          py = aboveY;
          break;
        case 9:
          px = clampedOrigX - prefSide * stepX;
          py = aboveY;
          break;
        case 10:
          px = primFlankX;
          py = aboveY;
          break;
        case 11:
          px = oppFlankX;
          py = clampedOrigY;
          break;
        case 12:
          px = oppFlankX;
          py = clampedOrigY - stepY;
          break;
        case 13:
          px = oppFlankX;
          py = clampedOrigY + stepY;
          break;
        case 14:
          px = oppFlankX;
          py = clampedOrigY - stepY * 2;
          break;
        case 15:
          px = oppFlankX;
          py = clampedOrigY + stepY * 2;
          break;
        case 16:
          px = clampedOrigX;
          py = belowY;
          break;
        case 17:
          px = clampedOrigX + prefSide * stepX;
          py = belowY;
          break;
        case 18:
          px = clampedOrigX - prefSide * stepX;
          py = belowY;
          break;
        case 19:
          px = primFlankX;
          py = belowY;
          break;
        case 20:
          if (minX <= leftOutX && rightOutX <= maxX) {
            continue;
          }
          px = clampedOrigX;
          py = aboveY - stepY;
          break;
        case 21:
          if (minX <= leftOutX && rightOutX <= maxX) {
            continue;
          }
          px = clampedOrigX;
          py = belowY + stepY;
          break;
        default:
          px = this.projectOutsideBossSilhouetteX(clampedOrigX, halfW, minX, maxX, prefSide);
          py = clampedOrigY;
          break;
      }

      if (px < minX || px > maxX || py < minY || py > maxY) {
        continue;
      }
      if (avoidCorridor && this.overlapsCorridor(px, py, halfW, halfH)) {
        continue;
      }
      if (this.overlapsPaddedBossSilhouette(px, py, halfW, halfH)) {
        continue;
      }
      if (
        hasOwnEntity &&
        this.overlapsEntityBody(px, py, halfW, halfH, ex, ey, er, ownTopClear, ownBotClear, ownBarHalfW)
      ) {
        continue;
      }
      if (this.overlapsNonBossFlippedBar(px, py, halfW, halfH)) {
        continue;
      }
      const ddx = px - clampedOrigX;
      const ddy = py - clampedOrigY;
      const isDirectlyBelowBoss =
        c >= 16 && c <= 18 && Math.abs(px - bx) < halfW + bossHalfX;
      const score = ddx * ddx + ddy * ddy + (isDirectlyBelowBoss ? 64 : 0);
      if (
        (!checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4)) &&
        score >= bestScore
      ) {
        continue;
      }
      if (this.hasPackedOverlapFast(px, py)) {
        continue;
      }
      if (checkSoftAvoid) {
        const pathScratch = this.softAvoidPathScratch;
        this.evaluateSoftAvoidPathScoreInto(
          px,
          py,
          halfW,
          halfH,
          risePx,
          entityAnchor,
          ownTargetId,
          pathScratch,
        );
        const softT0BodyArea = pathScratch.t0BodyArea;
        const softBodyArea = pathScratch.bodyArea;
        const softScore = pathScratch.score;
        const hadBest = bestScore < Number.POSITIVE_INFINITY;
        if (
          isBetterSoftAvoidPathCandidate(
            softT0BodyArea,
            softBodyArea,
            softScore,
            score,
            bestT0BodyArea,
            bestBodyArea,
            bestSoftScore,
            bestScore,
            hadBest,
          )
        ) {
          const t0StrictlyBetter =
            !hadBest ||
            (softT0BodyArea <= 1e-4 && bestT0BodyArea > 1e-4) ||
            softT0BodyArea < bestT0BodyArea - 1e-4;
          const bodyStrictlyBetter =
            !hadBest ||
            t0StrictlyBetter ||
            (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
            softBodyArea < bestBodyArea - 1e-4;
          if (!hadBest || softT0BodyArea < bestT0BodyArea) {
            bestT0BodyArea = softT0BodyArea;
          }
          if (t0StrictlyBetter || softBodyArea < bestBodyArea) {
            bestBodyArea = softBodyArea;
          }
          if (bodyStrictlyBetter || softScore < bestSoftScore) {
            bestSoftScore = softScore;
          }
          bestScore = score;
          bestX = px;
          bestY = py;
        }
      } else {
        bestScore = score;
        bestX = px;
        bestY = py;
      }
    }

    if (bestScore === Number.POSITIVE_INFINITY) {
      return false;
    }

    let finalX = bestX;
    let finalY = bestY;
    const microJx = clamp(jx, -1.5, 1.5);
    const microJy = bestY > minY + 1e-4 ? clamp(jy, -1.2, 1.2) : 0;
    if (microJx !== 0 || microJy !== 0) {
      const candX = safeRect ? clamp(bestX + microJx, minX, maxX) : bestX + microJx;
      const candY = safeRect ? clamp(bestY + microJy, minY, maxY) : bestY + microJy;
      if (
        !(avoidCorridor && this.overlapsCorridor(candX, candY, halfW, halfH)) &&
        !this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH) &&
        !(
          hasOwnEntity &&
          this.overlapsEntityBody(candX, candY, halfW, halfH, ex, ey, er, ownTopClear, ownBotClear, ownBarHalfW)
        ) &&
        !this.overlapsNonBossFlippedBar(candX, candY, halfW, halfH) &&
        !this.hasPackedOverlapFast(candX, candY)
      ) {
        let microSoftOk = true;
        if (checkSoftAvoid) {
          const pathScratch = this.softAvoidPathScratch;
          this.evaluateSoftAvoidPathScoreInto(
            candX,
            candY,
            halfW,
            halfH,
            risePx,
            entityAnchor,
            ownTargetId,
            pathScratch,
          );
          if (
            pathScratch.t0BodyArea > bestT0BodyArea + 1e-4 ||
            pathScratch.bodyArea > bestBodyArea + 1e-4 ||
            (bestBodyArea <= 1e-4 && pathScratch.score > bestSoftScore + 1e-4)
          ) {
            microSoftOk = false;
          }
        }
        if (microSoftOk) {
          finalX = candX;
          finalY = candY;
          if (checkSoftAvoid) {
            const pathScratch = this.softAvoidPathScratch;
            bestT0BodyArea = pathScratch.t0BodyArea;
            bestBodyArea = pathScratch.bodyArea;
            bestSoftScore = pathScratch.score;
          }
        }
      }
    }

    const dirAfterBoss = this.resolveBossSilhouetteFlankDirX(
      finalX,
      finalY,
      halfW,
      halfH,
      risePx,
      prefSide,
    );
    const finalDirX = avoidCorridor
      ? this.resolveFlankDirX(finalX, finalY, halfW, halfH, dirAfterBoss)
      : dirAfterBoss;
    const placedBelow =
      hasOwnEntity &&
      entityAnchor !== null &&
      this.isPlacedDirectlyBelowEntity(finalX, finalY, halfW, halfH, risePx, entityAnchor);

    if (checkSoftAvoid && bestBodyArea > 1e-4) {
      const sdx = finalX - clampedOrigX;
      const sdy = finalY - clampedOrigY;
      this.considerSeededSoftFallback(
        finalX,
        finalY,
        bestT0BodyArea,
        bestBodyArea,
        bestSoftScore,
        sdx * sdx + sdy * sdy,
        finalDirX,
        placedBelow,
      );
      return false;
    }

    this.resolvePosScratch.x = finalX;
    this.resolvePosScratch.y = finalY;
    this.resolvePosScratch.resolvedDirX = finalDirX;
    this.resolvePosScratch.hadOverlap = false;
    this.resolvePosScratch.placedBelowEntity = placedBelow;
    return true;
  }

  private resolvePosition(
    baseX: number,
    baseY: number,
    comboDirX: 1 | -1,
    useTargetCascade: boolean,
    risePx: number,
    boxWidth: number,
    boxHeight: number,
    ignoreIndex: number,
    bounds: RenderRoadBounds | null,
    reserveRiseHeadroom: boolean,
    entityAnchor: EntityAnchor | null,
    chainedFrom: DamageNumberSlot | null,
    tier: DamageNumberTier,
    ownTargetId: string | null = null,
  ): {
    readonly x: number;
    readonly y: number;
    readonly resolvedDirX: 1 | -1;
    readonly hadOverlap: boolean;
    readonly placedBelowEntity: boolean;
  } {
    this.resolvePosScratch.placedBelowEntity = false;
    this.resetSeededSoftFallback();
    const hasSafeRect = fillSafeRect(
      risePx,
      boxWidth,
      boxHeight,
      bounds,
      reserveRiseHeadroom,
      tier === 'crit' ? CRIT_TOP_TAB_CLEARANCE_PX : 0,
      this.resolveSafeRectScratch,
    );
    const safeRect = hasSafeRect ? this.resolveSafeRectScratch : null;
    const jitterScaleX = useTargetCascade ? Math.min(1.5, this.config.jitterX * 0.1) : this.config.jitterX;
    const jitterScaleY = useTargetCascade ? Math.min(1.2, this.config.jitterY * 0.12) : this.config.jitterY;
    const jx = (this.nextRandom() * 2 - 1) * jitterScaleX;
    const jy = (this.nextRandom() * 2 - 1) * jitterScaleY;

    const halfW = boxWidth * 0.5;
    const halfH = boxHeight * 0.5;
    const safeMinX = safeRect ? safeRect.minX : Number.NEGATIVE_INFINITY;
    const safeMaxX = safeRect ? safeRect.maxX : Number.POSITIVE_INFINITY;
    const safeMinY = safeRect ? safeRect.minY : Number.NEGATIVE_INFINITY;
    const safeMaxY = safeRect ? safeRect.maxY : Number.POSITIVE_INFINITY;
    const canFitFlank =
      this.corridorActive && this.canFitOutsideCorridor(halfW, safeMinX, safeMaxX);
    const canFitBelow =
      this.corridorActive && this.canFitBelowCorridor(halfH, safeMaxY);
    const avoidCorridor = canFitFlank || canFitBelow;
    const leftFlankEdge = canFitFlank ? this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX : 0;
    const rightFlankEdge = canFitFlank ? this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX : 0;
    const leftFlankOk = canFitFlank && safeMinX <= leftFlankEdge;
    const rightFlankOk = canFitFlank && rightFlankEdge <= safeMaxX;
    const belowCorridorY = canFitBelow
      ? Math.max(
          safeMinY,
          Math.min(safeMaxY, this.corridorMaxY + halfH + CORRIDOR_FLANK_PAD_PX),
        )
      : 0;

    let plannedX = baseX;
    let plannedY = baseY;
    let packedCount = -1;
    let avoidEntityBody = entityAnchor !== null && entityAnchor.radius > 0;
    let triedEntityDodge = false;
    const isLargeBoss =
      entityAnchor !== null && entityAnchor.radius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const entityTopClear =
      !isLargeBoss && entityAnchor !== null ? entityAnchor.topClearancePx : 0;
    const entityBotClear =
      !isLargeBoss && entityAnchor !== null ? entityAnchor.bottomClearancePx : 0;
    const entityBarHalfW =
      !isLargeBoss && entityAnchor !== null ? entityAnchor.barHalfWidthPx : 0;
    const avoidBossSilhouette = this.bossSilhouetteActive && !isLargeBoss;
    let bossPrefSide: 1 | -1 = comboDirX;
    let bossLeftOutX = 0;
    let bossRightOutX = 0;
    let bossLeftOutOk = false;
    let bossRightOutOk = false;
    let bossAboveOutY = 0;
    let bossBelowOutY = 0;
    let bossAboveOutOk = false;
    let bossBelowOutOk = false;
    let effectiveComboDirX: 1 | -1 = comboDirX;
    if (avoidBossSilhouette) {
      const bossSilHalfX = this.bossSilhouetteHalfX;
      const bossSilTopY = this.bossSilhouetteY - this.bossSilhouetteTopExtent;
      const bossSilBottomY = this.bossSilhouetteY + this.bossSilhouetteBottomExtent;
      bossLeftOutX = this.bossSilhouetteX - bossSilHalfX - halfW - BOSS_CROWN_CLAMP_PAD_PX;
      bossRightOutX = this.bossSilhouetteX + bossSilHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
      bossLeftOutOk = safeMinX <= bossLeftOutX;
      bossRightOutOk = bossRightOutX <= safeMaxX;
      bossAboveOutY = bossSilTopY - halfH - BOSS_CROWN_CLAMP_PAD_PX;
      bossBelowOutY = bossSilBottomY + halfH + BOSS_CROWN_CLAMP_PAD_PX;
      bossAboveOutOk = safeMinY <= bossAboveOutY;
      bossBelowOutOk = bossBelowOutY <= safeMaxY;
      const rawOutwardSide: 1 | -1 = baseX >= this.bossSilhouetteX ? 1 : -1;
      if (rawOutwardSide === -1 && !bossLeftOutOk && bossRightOutOk) {
        bossPrefSide = 1;
      } else if (rawOutwardSide === 1 && !bossRightOutOk && bossLeftOutOk) {
        bossPrefSide = -1;
      } else {
        bossPrefSide = rawOutwardSide;
      }
      const inBossFlankZone =
        Math.abs(baseX - this.bossSilhouetteX) <= halfW + bossSilHalfX + 96 &&
        baseY + halfH > bossSilTopY - 40 &&
        baseY - risePx - halfH < bossSilBottomY + 24;
      if (inBossFlankZone) {
        effectiveComboDirX = bossPrefSide;
      }
    }
    let resolvedDirX: 1 | -1 = effectiveComboDirX;

    let nonBossBarCeilingY = Number.POSITIVE_INFINITY;
    if (
      chainedFrom === null &&
      entityAnchor !== null &&
      entityAnchor.radius > 0 &&
      plannedY < entityAnchor.y
    ) {
      // Ensure initial overhead anchor above Boss crowns (full 1.0*r crown rim) and non-Bosses
      // (full 1.0*r + max(2, topClearance) hull+bar rim, lifting tall crits cleanly when overhead room allows).
      const crownCeilingY = isLargeBoss
        ? entityAnchor.y - entityAnchor.radius - halfH - BOSS_CROWN_CLEAR_GAP_Y
        : entityTopClear > 0
          ? entityAnchor.y -
            entityAnchor.radius -
            (entityTopClear > NON_BOSS_HULL_RIM_PAD_PX
              ? entityTopClear
              : NON_BOSS_HULL_RIM_PAD_PX) -
            halfH -
            NON_BOSS_BAR_CLEAR_GAP_Y
          : entityAnchor.y -
            (entityAnchor.radius + NON_BOSS_HULL_RIM_PAD_PX) -
            halfH -
            BOSS_CROWN_CLAMP_PAD_PX;
      if (!isLargeBoss && entityTopClear > 0) {
        nonBossBarCeilingY = crownCeilingY;
      }
      if (plannedY > crownCeilingY) {
        plannedY = crownCeilingY;
      }
    }

    const nonBossFacePad =
      !isLargeBoss && entityAnchor && safeRect
        ? safeRect.minY >= entityAnchor.y
          ? entityBotClear > NON_BOSS_HULL_RIM_PAD_PX
            ? entityBotClear
            : NON_BOSS_HULL_RIM_PAD_PX
          : entityTopClear > NON_BOSS_HULL_RIM_PAD_PX
            ? entityTopClear
            : NON_BOSS_HULL_RIM_PAD_PX
        : NON_BOSS_HULL_RIM_PAD_PX;
    const faceClearY =
      entityAnchor && safeRect
        ? Math.max(
            entityAnchor.radius + halfH + nonBossFacePad,
            halfH + entityAnchor.radius * ENTITY_BODY_CORE_RATIO,
          ) + (tier === 'crit' && safeRect.minY >= entityAnchor.y ? CRIT_TOP_TAB_CLEARANCE_PX : 0)
        : 0;

    if (chainedFrom !== null) {
      // Consecutive hits on the same target climb cleanly along an upper-right diagonal
      // (+15px right per step, mirroring to upper-left along the right wall).
      const reqX = Math.max(
        this.config.minSpacingX,
        (boxWidth + chainedFrom.boxWidth) * 0.5 + OVERLAP_GAP_X,
      );
      const reqY = Math.max(
        this.config.minSpacingY,
        (boxHeight + chainedFrom.boxHeight) * 0.5 + OVERLAP_GAP_Y,
      );
      const diagStepX = (tier === 'crit' ? CRIT_COMBO_STEP_X : COMBO_STEP_X) * effectiveComboDirX;
      // Add jitterScaleY headroom so random vertical micro-jitter can never trigger a false overlap
      const diagStepY = Math.ceil(reqY + jitterScaleY) + 1;
      const candidateX = chainedFrom.x + diagStepX;
      const candidateY = chainedFrom.y - diagStepY;

      if (safeRect && candidateY < safeRect.minY) {
        // Near the top HUD edge where climbing higher would clip: continue smoothly sideways
        // along the same cascade direction instead of dropping back onto the enemy/kill ring.
        const sideStepX = (Math.ceil(reqX + jitterScaleX) + 1) * effectiveComboDirX;
        const sideX = chainedFrom.x + sideStepX;
        if (sideX >= safeRect.minX && sideX <= safeRect.maxX) {
          plannedX = sideX;
          plannedY = Math.max(safeRect.minY, chainedFrom.y - 4);
        } else {
          plannedX = clamp(chainedFrom.x - sideStepX, safeRect.minX, safeRect.maxX);
          plannedY = Math.max(safeRect.minY, chainedFrom.y - 4);
        }
      } else {
        plannedX = candidateX;
        plannedY = candidateY;
      }
    } else if (
      entityAnchor &&
      safeRect &&
      plannedY < safeRect.minY &&
      Math.abs(safeRect.minY - entityAnchor.y) < faceClearY &&
      Math.abs(clamp(plannedX, safeRect.minX, safeRect.maxX) - entityAnchor.x) <
        halfW +
          (isLargeBoss
            ? entityAnchor.radius * BOSS_CROWN_WIDTH_RATIO
            : computeNonBossProtectedHalfX(
                entityAnchor.radius,
                entityTopClear,
                entityBotClear,
                entityBarHalfW,
              ))
    ) {
      // First hit clamped by bounds.top onto the enemy's face/head: prioritize clean left/right
      // shoulder pockets (preferring the side further from the nearest road wall and respecting
      // active Boss corridor exclusion + existing popups) or below-feet pocket before any fallback.
      packedCount = this.packActivePlacementSlots(boxWidth, boxHeight, ignoreIndex);
      triedEntityDodge = true;
      if (
        this.tryPickEntityDodgePocket(
          entityAnchor,
          safeRect,
          effectiveComboDirX,
          halfW,
          halfH,
          risePx,
          jx,
          jy,
          avoidCorridor,
          canFitFlank,
          canFitBelow,
          belowCorridorY,
          ownTargetId,
          avoidBossSilhouette,
        )
      ) {
        return this.resolvePosScratch;
      }
      avoidEntityBody = true;
      const roadMidX = (safeRect.minX + safeRect.maxX) * 0.5;
      const nonBossFallbackHalfX = computeNonBossProtectedHalfX(
        entityAnchor.radius,
        entityTopClear,
        entityBotClear,
        entityBarHalfW,
      );
      const clearOffsetX =
        !isLargeBoss && (entityTopClear > 0 || entityBotClear > 0 || entityBarHalfW > 0)
          ? Math.max(
              entityAnchor.radius + SHOULDER_CLEAR_GAP_X,
              nonBossFallbackHalfX + SHOULDER_TIGHT_GAP_X,
            ) + halfW
          : entityAnchor.radius + halfW + SHOULDER_CLEAR_GAP_X;
      const preferredSide: 1 | -1 =
        entityAnchor.x > roadMidX + 8
          ? -1
          : entityAnchor.x < roadMidX - 8
            ? 1
            : effectiveComboDirX;
      const preferredX = entityAnchor.x + preferredSide * clearOffsetX;
      const oppositeX = entityAnchor.x - preferredSide * clearOffsetX;
      const preferredFits = preferredX >= safeRect.minX && preferredX <= safeRect.maxX;
      const oppositeFits = oppositeX >= safeRect.minX && oppositeX <= safeRect.maxX;
      plannedY = clamp(
        entityAnchor.y - (halfH > 28 ? halfH * 0.5 : entityAnchor.radius * 0.35),
        safeRect.minY,
        safeRect.maxY,
      );
      if (preferredFits) {
        plannedX = preferredX;
        resolvedDirX = preferredSide;
      } else if (oppositeFits) {
        plannedX = oppositeX;
        resolvedDirX = preferredSide === 1 ? -1 : 1;
      } else {
        plannedX = clamp(preferredX, safeRect.minX, safeRect.maxX);
        resolvedDirX = preferredSide;
      }
    }

    const origAnchorX = safeRect ? clamp(plannedX, safeRect.minX, safeRect.maxX) : plannedX;
    let anchorX = origAnchorX;
    const origAnchorY = safeRect ? clamp(plannedY, safeRect.minY, safeRect.maxY) : plannedY;
    let anchorY = origAnchorY;
    let initialX = safeRect ? clamp(plannedX + jx, safeRect.minX, safeRect.maxX) : plannedX + jx;
    let initialY = safeRect ? clamp(plannedY + jy, safeRect.minY, safeRect.maxY) : plannedY + jy;

    const corridorTieDirX: 1 | -1 =
      jx < -1e-4
        ? -1
        : jx > 1e-4
          ? 1
          : useTargetCascade
            ? resolvedDirX
            : (this.nextId & 1) === 0
              ? -1
              : 1;

    if (avoidCorridor) {
      if (canFitFlank) {
        if (this.overlapsCorridor(anchorX, anchorY, halfW, halfH)) {
          anchorX = this.projectToCorridorFlankX(anchorX, halfW, safeMinX, safeMaxX, corridorTieDirX);
        }
        if (this.overlapsCorridor(initialX, initialY, halfW, halfH)) {
          const corridorMidX = this.corridorMinX * 0.5 + this.corridorMaxX * 0.5;
          const projSourceX =
            Math.abs(origAnchorX - corridorMidX) > 1e-4 ? origAnchorX : initialX;
          initialX = this.projectToCorridorFlankX(
            projSourceX,
            halfW,
            safeMinX,
            safeMaxX,
            corridorTieDirX,
          );
        }
        resolvedDirX = this.resolveFlankDirX(initialX, initialY, halfW, halfH, resolvedDirX);
      } else if (canFitBelow) {
        // Wide popup (e.g. aggregated crit plate wider than either flank) falls back vertically
        // cleanly below corridorMaxY + halfH within [safeMinY, safeMaxY] ([D3a-corridor]).
        if (this.overlapsCorridor(anchorX, anchorY, halfW, halfH)) {
          anchorY = belowCorridorY;
        }
        if (this.overlapsCorridor(initialX, initialY, halfW, halfH)) {
          initialY = belowCorridorY;
        }
      }
    }

    if (this.hasSeededSoftFb) {
      const sdx = this.seededSoftFbX - anchorX;
      const sdy = this.seededSoftFbY - anchorY;
      this.seededSoftFbDistSq = sdx * sdx + sdy * sdy;
    }

    if (chainedFrom !== null && entityAnchor !== null && safeRect !== null) {
      if (
        this.overlapsEntityBody(
          initialX,
          initialY,
          halfW,
          halfH,
          entityAnchor.x,
          entityAnchor.y,
          entityAnchor.radius,
          entityTopClear,
          entityBotClear,
          entityBarHalfW,
        )
      ) {
        if (packedCount < 0) {
          packedCount = this.packActivePlacementSlots(boxWidth, boxHeight, ignoreIndex);
        }
        triedEntityDodge = true;
        if (
          this.tryPickEntityDodgePocket(
            entityAnchor,
            safeRect,
            resolvedDirX,
            halfW,
            halfH,
            risePx,
            jx,
            jy,
            avoidCorridor,
            canFitFlank,
            canFitBelow,
            belowCorridorY,
            ownTargetId,
            avoidBossSilhouette,
          )
        ) {
          return this.resolvePosScratch;
        }
        avoidEntityBody = true;
      } else if (Math.abs(initialY - entityAnchor.y) < faceClearY) {
        avoidEntityBody = true;
      }
    }

    if (packedCount < 0) {
      packedCount = this.packActivePlacementSlots(boxWidth, boxHeight, ignoreIndex);
    }
    if (
      chainedFrom === null &&
      avoidEntityBody &&
      entityAnchor !== null &&
      anchorY < entityAnchor.y &&
      initialY > anchorY &&
      !(avoidCorridor && this.overlapsCorridor(initialX, anchorY, halfW, halfH)) &&
      !this.overlapsEntityBody(
        anchorX,
        anchorY,
        halfW,
        halfH,
        entityAnchor.x,
        entityAnchor.y,
        entityAnchor.radius,
        entityTopClear,
        entityBotClear,
        entityBarHalfW,
      ) &&
      (this.overlapsEntityBody(
        initialX,
        initialY,
        halfW,
        halfH,
        entityAnchor.x,
        entityAnchor.y,
        entityAnchor.radius,
        entityTopClear,
        entityBotClear,
        entityBarHalfW,
      ) ||
        (entityTopClear > 0 && initialY > nonBossBarCeilingY))
    ) {
      initialY = anchorY;
    }
    let initialOverlapsEntity =
      avoidEntityBody &&
      entityAnchor !== null &&
      this.overlapsEntityBody(
        initialX,
        initialY,
        halfW,
        halfH,
        entityAnchor.x,
        entityAnchor.y,
        entityAnchor.radius,
        entityTopClear,
        entityBotClear,
        entityBarHalfW,
      );
    if (
      !triedEntityDodge &&
      avoidEntityBody &&
      entityAnchor !== null &&
      safeRect !== null &&
      initialOverlapsEntity
    ) {
      triedEntityDodge = true;
      if (
        this.tryPickEntityDodgePocket(
          entityAnchor,
          safeRect,
          resolvedDirX,
          halfW,
          halfH,
          risePx,
          jx,
          jy,
          avoidCorridor,
          canFitFlank,
          canFitBelow,
          belowCorridorY,
          ownTargetId,
          avoidBossSilhouette,
        )
      ) {
        return this.resolvePosScratch;
      }
    }

    if (
      avoidBossSilhouette &&
      this.hasSeededSoftFb &&
      this.overlapsPaddedBossSilhouette(this.seededSoftFbX, this.seededSoftFbY, halfW, halfH)
    ) {
      this.resetSeededSoftFallback();
    }
    let bossSilhouetteDodgeDeferred = false;
    if (
      avoidBossSilhouette &&
      this.overlapsPaddedBossSilhouette(initialX, initialY, halfW, halfH)
    ) {
      if (
        !this.overlapsPaddedBossSilhouette(anchorX, anchorY, halfW, halfH) &&
        !(avoidCorridor && this.overlapsCorridor(anchorX, anchorY, halfW, halfH)) &&
        !(
          avoidEntityBody &&
          entityAnchor !== null &&
          this.overlapsEntityBody(
            anchorX,
            anchorY,
            halfW,
            halfH,
            entityAnchor.x,
            entityAnchor.y,
            entityAnchor.radius,
            entityTopClear,
            entityBotClear,
            entityBarHalfW,
          )
        ) &&
        !this.hasPackedOverlapFast(anchorX, anchorY)
      ) {
        initialX = anchorX;
        initialY = anchorY;
        initialOverlapsEntity = false;
      } else if (
        this.tryPickBossSilhouetteDodgePocket(
          anchorX,
          anchorY,
          entityAnchor,
          safeRect,
          bossPrefSide,
          halfW,
          halfH,
          risePx,
          jx,
          jy,
          avoidCorridor,
          ownTargetId,
        )
      ) {
        return this.resolvePosScratch;
      } else if (this.nonBossSoftAvoidCount > 0) {
        bossSilhouetteDodgeDeferred = true;
      }
    }

    const initialOverlapsBossSilhouette =
      avoidBossSilhouette && this.overlapsPaddedBossSilhouette(initialX, initialY, halfW, halfH);
    let initialOverlapsFlippedBar = this.overlapsNonBossFlippedBar(
      initialX,
      initialY,
      halfW,
      halfH,
    );
    if (
      initialOverlapsFlippedBar &&
      !initialOverlapsEntity &&
      !initialOverlapsBossSilhouette &&
      !bossSilhouetteDodgeDeferred
    ) {
      if (
        !this.overlapsNonBossFlippedBar(anchorX, anchorY, halfW, halfH) &&
        !(avoidCorridor && this.overlapsCorridor(anchorX, anchorY, halfW, halfH)) &&
        !(
          avoidEntityBody &&
          entityAnchor !== null &&
          this.overlapsEntityBody(
            anchorX,
            anchorY,
            halfW,
            halfH,
            entityAnchor.x,
            entityAnchor.y,
            entityAnchor.radius,
            entityTopClear,
            entityBotClear,
            entityBarHalfW,
          )
        ) &&
        !(avoidBossSilhouette && this.overlapsPaddedBossSilhouette(anchorX, anchorY, halfW, halfH)) &&
        !this.hasPackedOverlapFast(anchorX, anchorY)
      ) {
        initialX = anchorX;
        initialY = anchorY;
        initialOverlapsFlippedBar = false;
      } else if (
        this.tryPickNonBossFlippedBarDodgePocket(
          anchorX,
          anchorY,
          initialX,
          initialY,
          entityAnchor,
          avoidEntityBody,
          entityTopClear,
          entityBotClear,
          entityBarHalfW,
          safeRect,
          resolvedDirX,
          halfW,
          halfH,
          risePx,
          avoidCorridor,
          avoidBossSilhouette,
          ownTargetId,
        )
      ) {
        return this.resolvePosScratch;
      }
    }

    if (
      !initialOverlapsEntity &&
      !initialOverlapsBossSilhouette &&
      !bossSilhouetteDodgeDeferred &&
      !initialOverlapsFlippedBar &&
      (packedCount === 0 || !this.hasPackedOverlapFast(initialX, initialY))
    ) {
      let chosenX = initialX;
      let chosenY = initialY;
      let shouldCommitInitial = true;
      if (
        this.nonBossSoftAvoidCount > 0 &&
        this.overlapsNearbyNonBossPath(initialX, initialY, halfW, halfH, risePx, entityAnchor, ownTargetId)
      ) {
        if (
          this.tryFindSoftBodyClearPocket(
            initialX,
            initialY,
            halfW,
            halfH,
            risePx,
            resolvedDirX,
            safeRect,
            avoidCorridor,
            avoidBossSilhouette,
            avoidEntityBody,
            entityAnchor,
            entityTopClear,
            entityBotClear,
            entityBarHalfW,
            packedCount > 0,
            ownTargetId,
          )
        ) {
          chosenX = this.resolvePosScratch.x;
          chosenY = this.resolvePosScratch.y;
        }
        const pathScratch = this.softAvoidPathScratch;
        this.evaluateSoftAvoidPathScoreInto(
          chosenX,
          chosenY,
          halfW,
          halfH,
          risePx,
          entityAnchor,
          ownTargetId,
          pathScratch,
        );
        if (pathScratch.bodyArea > 1e-4) {
          shouldCommitInitial = false;
          const dirAfterBoss = avoidBossSilhouette
            ? this.resolveBossSilhouetteFlankDirX(
                chosenX,
                chosenY,
                halfW,
                halfH,
                risePx,
                resolvedDirX,
              )
            : resolvedDirX;
          const candDirX = avoidCorridor
            ? this.resolveFlankDirX(chosenX, chosenY, halfW, halfH, dirAfterBoss)
            : dirAfterBoss;
          const candBelow =
            avoidEntityBody &&
            entityAnchor !== null &&
            this.isPlacedDirectlyBelowEntity(
              chosenX,
              chosenY,
              halfW,
              halfH,
              risePx,
              entityAnchor,
            );
          const cdx = chosenX - anchorX;
          const cdy = chosenY - anchorY;
          this.considerSeededSoftFallback(
            chosenX,
            chosenY,
            pathScratch.t0BodyArea,
            pathScratch.bodyArea,
            pathScratch.score,
            cdx * cdx + cdy * cdy,
            candDirX,
            candBelow,
          );
        }
      }
      if (shouldCommitInitial) {
        this.resolvePosScratch.x = chosenX;
        this.resolvePosScratch.y = chosenY;
        const dirAfterBoss = avoidBossSilhouette
          ? this.resolveBossSilhouetteFlankDirX(
              chosenX,
              chosenY,
              halfW,
              halfH,
              risePx,
              resolvedDirX,
            )
          : resolvedDirX;
        this.resolvePosScratch.resolvedDirX = avoidCorridor
          ? this.resolveFlankDirX(chosenX, chosenY, halfW, halfH, dirAfterBoss)
          : dirAfterBoss;
        this.resolvePosScratch.hadOverlap = false;
        this.resolvePosScratch.placedBelowEntity =
          avoidEntityBody &&
          entityAnchor !== null &&
          this.isPlacedDirectlyBelowEntity(chosenX, chosenY, halfW, halfH, risePx, entityAnchor);
        return this.resolvePosScratch;
      }
    }

    // For target-anchored combo cascades, try gentle nudges strictly along the same diagonal first (zero tuple allocations)
    if (useTargetCascade) {
      const fanStepX = Math.max(15, Math.ceil(boxWidth * 0.55));
      const fanStepY = Math.max(14, Math.ceil(boxHeight * 0.55));
      const checkCascadeSoft = this.nonBossSoftAvoidCount > 0;
      let hasCascadeSoftFb = false;
      let cascadeSoftFbX = 0;
      let cascadeSoftFbY = 0;
      let cascadeSoftFbT0BodyArea = Number.POSITIVE_INFINITY;
      let cascadeSoftFbBodyArea = Number.POSITIVE_INFINITY;
      let cascadeSoftFbScore = Number.POSITIVE_INFINITY;
      for (let ci = 0; ci < 8; ci += 1) {
        let offX = 0;
        let offY = 0;
        switch (ci) {
          case 0:
            offX = resolvedDirX * COMBO_STEP_X;
            offY = -fanStepY;
            break;
          case 1:
            offX = resolvedDirX * fanStepX;
            offY = -fanStepY * 0.5;
            break;
          case 2:
            offX = resolvedDirX * fanStepX;
            offY = 0;
            break;
          case 3:
            offX = 0;
            offY = -fanStepY;
            break;
          case 4:
            offX = resolvedDirX * fanStepX * 1.5;
            offY = -fanStepY;
            break;
          case 5:
            offX = resolvedDirX * fanStepX * 2;
            offY = 0;
            break;
          case 6:
            offX = -resolvedDirX * fanStepX;
            offY = -fanStepY * 0.5;
            break;
          default:
            offX = 0;
            offY = -fanStepY * 1.8;
            break;
        }
        const tx = initialX + offX;
        const ty = initialY + offY;
        if (
          safeRect &&
          (tx < safeRect.minX || tx > safeRect.maxX || ty < safeRect.minY || ty > safeRect.maxY)
        ) {
          continue;
        }
        if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
          continue;
        }
        if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          avoidEntityBody &&
          entityAnchor !== null &&
          this.overlapsEntityBody(
            tx,
            ty,
            halfW,
            halfH,
            entityAnchor.x,
            entityAnchor.y,
            entityAnchor.radius,
            entityTopClear,
            entityBotClear,
            entityBarHalfW,
          )
        ) {
          continue;
        }
        if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
          continue;
        }
        if (!this.hasPackedOverlapFast(tx, ty)) {
          if (checkCascadeSoft) {
            const pathScratch = this.softAvoidPathScratch;
            this.evaluateSoftAvoidPathScoreInto(
              tx,
              ty,
              halfW,
              halfH,
              risePx,
              entityAnchor,
              ownTargetId,
              pathScratch,
            );
            const softT0BodyArea = pathScratch.t0BodyArea;
            const softBodyArea = pathScratch.bodyArea;
            const softScore = pathScratch.score;
            if (softScore > 1e-4) {
              if (
                isBetterSoftAvoidPathCandidate(
                  softT0BodyArea,
                  softBodyArea,
                  softScore,
                  0,
                  cascadeSoftFbT0BodyArea,
                  cascadeSoftFbBodyArea,
                  cascadeSoftFbScore,
                  0,
                  hasCascadeSoftFb,
                )
              ) {
                const t0Better =
                  !hasCascadeSoftFb ||
                  (softT0BodyArea <= 1e-4 && cascadeSoftFbT0BodyArea > 1e-4) ||
                  softT0BodyArea < cascadeSoftFbT0BodyArea - 1e-4;
                const bodyBetter =
                  !hasCascadeSoftFb ||
                  t0Better ||
                  (softBodyArea <= 1e-4 && cascadeSoftFbBodyArea > 1e-4) ||
                  softBodyArea < cascadeSoftFbBodyArea - 1e-4;
                hasCascadeSoftFb = true;
                if (softT0BodyArea < cascadeSoftFbT0BodyArea) {
                  cascadeSoftFbT0BodyArea = softT0BodyArea;
                }
                if (t0Better || softBodyArea < cascadeSoftFbBodyArea) {
                  cascadeSoftFbBodyArea = softBodyArea;
                }
                if (bodyBetter || softScore < cascadeSoftFbScore) {
                  cascadeSoftFbScore = softScore;
                }
                cascadeSoftFbX = tx;
                cascadeSoftFbY = ty;
              }
              continue;
            }
          }
          this.resolvePosScratch.x = tx;
          this.resolvePosScratch.y = ty;
          const dirAfterBoss = avoidBossSilhouette
            ? this.resolveBossSilhouetteFlankDirX(tx, ty, halfW, halfH, risePx, resolvedDirX)
            : resolvedDirX;
          this.resolvePosScratch.resolvedDirX = avoidCorridor
            ? this.resolveFlankDirX(tx, ty, halfW, halfH, dirAfterBoss)
            : dirAfterBoss;
          this.resolvePosScratch.hadOverlap = false;
          this.resolvePosScratch.placedBelowEntity =
            avoidEntityBody &&
            entityAnchor !== null &&
            this.isPlacedDirectlyBelowEntity(tx, ty, halfW, halfH, risePx, entityAnchor);
          return this.resolvePosScratch;
        }
      }
      if (hasCascadeSoftFb) {
        const dirAfterBoss = avoidBossSilhouette
          ? this.resolveBossSilhouetteFlankDirX(
              cascadeSoftFbX,
              cascadeSoftFbY,
              halfW,
              halfH,
              risePx,
              resolvedDirX,
            )
          : resolvedDirX;
        const finalFbDirX = avoidCorridor
          ? this.resolveFlankDirX(cascadeSoftFbX, cascadeSoftFbY, halfW, halfH, dirAfterBoss)
          : dirAfterBoss;
        const fbBelow =
          avoidEntityBody &&
          entityAnchor !== null &&
          this.isPlacedDirectlyBelowEntity(
            cascadeSoftFbX,
            cascadeSoftFbY,
            halfW,
            halfH,
            risePx,
            entityAnchor,
          );
        if (cascadeSoftFbBodyArea <= 1e-4) {
          this.resolvePosScratch.x = cascadeSoftFbX;
          this.resolvePosScratch.y = cascadeSoftFbY;
          this.resolvePosScratch.resolvedDirX = finalFbDirX;
          this.resolvePosScratch.hadOverlap = false;
          this.resolvePosScratch.placedBelowEntity = fbBelow;
          return this.resolvePosScratch;
        }
        const cdx = cascadeSoftFbX - anchorX;
        const cdy = cascadeSoftFbY - anchorY;
        this.considerSeededSoftFallback(
          cascadeSoftFbX,
          cascadeSoftFbY,
          cascadeSoftFbT0BodyArea,
          cascadeSoftFbBodyArea,
          cascadeSoftFbScore,
          cdx * cdx + cdy * cdy,
          finalFbDirX,
          fbBelow,
        );
      }
    }

    // Near bounds.top where overhead is occupied and climbing upward would clip minY, prefer a
    // clean entity shoulder/below-feet pocket before coarse downward grid rings ([R33-B]).
    if (
      !triedEntityDodge &&
      avoidEntityBody &&
      entityAnchor !== null &&
      safeRect !== null &&
      initialY - Math.max(this.config.minSpacingY, boxHeight + OVERLAP_GAP_Y) < safeRect.minY
    ) {
      triedEntityDodge = true;
      if (
        this.tryPickEntityDodgePocket(
          entityAnchor,
          safeRect,
          resolvedDirX,
          halfW,
          halfH,
          risePx,
          jx,
          jy,
          avoidCorridor,
          canFitFlank,
          canFitBelow,
          belowCorridorY,
          ownTargetId,
          avoidBossSilhouette,
        )
      ) {
        return this.resolvePosScratch;
      }
    }

    const dirSign = useTargetCascade ? resolvedDirX : this.nextRandom() < 0.5 ? -1 : 1;
    const rawStepX = Math.max(
      1,
      this.config.minSpacingX + 2,
      Math.ceil(boxWidth * (tier === 'crit' ? 0.92 : 0.72) + OVERLAP_GAP_X),
    );
    const rawStepY = Math.max(
      1,
      this.config.minSpacingY + 2,
      Math.ceil(boxHeight * (tier === 'crit' ? 0.85 : 0.76) + OVERLAP_GAP_Y),
    );
    // Bound grid stride to <= 1/4 of available safeRect span so wide aggregated crit plates
    // (e.g. 200px wide on a 460px road) can still explore left/center/right columns instead of
    // collapsing maxValidMagX to 0.
    const stepX =
      safeRect && safeRect.maxX - safeRect.minX > 1
        ? Math.max(1, Math.min(rawStepX, Math.max(24, Math.floor((safeRect.maxX - safeRect.minX) * 0.25))))
        : rawStepX;
    const stepY =
      safeRect && safeRect.maxY - safeRect.minY > 1
        ? Math.max(1, Math.min(rawStepY, Math.max(20, Math.floor((safeRect.maxY - safeRect.minY) * 0.25))))
        : rawStepY;
    const microX = jx * 0.15;
    const microY = jy * 0.15;
    let ringBaseX = safeRect
      ? clamp(anchorX + microX, safeRect.minX, safeRect.maxX)
      : anchorX + microX;
    let ringBaseY = safeRect
      ? clamp(anchorY + microY, safeRect.minY, safeRect.maxY)
      : anchorY + microY;
    if (avoidCorridor && this.overlapsCorridor(ringBaseX, ringBaseY, halfW, halfH)) {
      if (canFitFlank) {
        ringBaseX = this.projectToCorridorFlankX(
          ringBaseX,
          halfW,
          safeMinX,
          safeMaxX,
          corridorTieDirX,
        );
      } else if (canFitBelow) {
        ringBaseY = belowCorridorY;
      }
    }
    if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(ringBaseX, ringBaseY, halfW, halfH)) {
      const projBossX = this.projectOutsideBossSilhouetteX(
        ringBaseX,
        halfW,
        safeMinX,
        safeMaxX,
        bossPrefSide,
      );
      if (
        !this.overlapsPaddedBossSilhouette(projBossX, ringBaseY, halfW, halfH) &&
        !(avoidCorridor && this.overlapsCorridor(projBossX, ringBaseY, halfW, halfH))
      ) {
        ringBaseX = projBossX;
      }
    }

    // Precompute valid grid index bounds so out-of-road candidates are skipped in O(1)
    const minValidGy = safeRect ? Math.ceil((safeRect.minY - ringBaseY) / stepY) : -12;
    const maxValidGy = safeRect ? Math.floor((safeRect.maxY - ringBaseY) / stepY) : 12;
    const minValidGx = safeRect ? Math.ceil((safeRect.minX - ringBaseX) / stepX) : -12;
    const maxValidGx = safeRect ? Math.floor((safeRect.maxX - ringBaseX) / stepX) : 12;
    const maxValidMagX = safeRect
      ? Math.max(Math.abs(minValidGx), Math.abs(maxValidGx))
      : 12;

    let hasSoftBodyFallback = this.hasSeededSoftFb;
    let softBodyFallbackX = this.hasSeededSoftFb ? this.seededSoftFbX : initialX;
    let softBodyFallbackY = this.hasSeededSoftFb ? this.seededSoftFbY : initialY;
    let softBodyFallbackT0BodyArea = this.hasSeededSoftFb
      ? this.seededSoftFbT0BodyArea
      : Number.POSITIVE_INFINITY;
    let softBodyFallbackBodyArea = this.hasSeededSoftFb
      ? this.seededSoftFbBodyArea
      : Number.POSITIVE_INFINITY;
    let softBodyFallbackScore = this.hasSeededSoftFb
      ? this.seededSoftFbScore
      : Number.POSITIVE_INFINITY;
    let softBodyFallbackDistSq = this.hasSeededSoftFb
      ? this.seededSoftFbDistSq
      : Number.POSITIVE_INFINITY;
    let hasSoftBodyFallbackMeta = this.hasSeededSoftFb;
    const softBodyFallbackSeededDirX: 1 | -1 = this.hasSeededSoftFb
      ? this.seededSoftFbDirX
      : resolvedDirX;
    const softBodyFallbackSeededBelow = this.hasSeededSoftFb ? this.seededSoftFbBelow : false;
    let hasFarRingFallback = false;
    let farRingFallbackX = initialX;
    let farRingFallbackY = initialY;
    let farRingFallbackT0BodyArea = Number.POSITIVE_INFINITY;
    let farRingFallbackBodyArea = Number.POSITIVE_INFINITY;
    let farRingFallbackScore = Number.POSITIVE_INFINITY;
    let farRingFallbackDistSq = Number.POSITIVE_INFINITY;
    let hasFlippedBarFallback = false;
    let flippedBarFallbackX = initialX;
    let flippedBarFallbackY = initialY;
    let hasEntityOverlapFallback = false;
    let entityFallbackX = initialX;
    let entityFallbackY = initialY;
    let hasBossSilhouetteFallback = false;
    let bossSilhouetteFallbackX = initialX;
    let bossSilhouetteFallbackY = initialY;
    if (
      (initialOverlapsEntity || initialOverlapsBossSilhouette || initialOverlapsFlippedBar) &&
      !this.hasPackedOverlapFast(initialX, initialY)
    ) {
      if (initialOverlapsBossSilhouette) {
        hasBossSilhouetteFallback = true;
        bossSilhouetteFallbackX = initialX;
        bossSilhouetteFallbackY = initialY;
      } else if (initialOverlapsEntity) {
        hasEntityOverlapFallback = true;
        entityFallbackX = initialX;
        entityFallbackY = initialY;
      } else {
        hasFlippedBarFallback = true;
        flippedBarFallbackX = initialX;
        flippedBarFallbackY = initialY;
      }
    }

    // Fast Pass 1: spatial-grid overlap-only search finds the exact first overlap-free spot in O(1)/candidate
    const checkRingSoftAvoid = this.nonBossSoftAvoidCount > 0;
    for (let ring = 1; ring <= 12; ring += 1) {
      const gyStart = -ring > minValidGy ? -ring : minValidGy;
      const gyEnd = ring < maxValidGy ? ring : maxValidGy;
      const inSoftRing = checkRingSoftAvoid && ring <= SOFT_BODY_MAX_RING;
      for (let gy = gyStart; gy <= gyEnd; gy += 1) {
        const ty = ringBaseY + gy * stepY;
        const absGy = gy < 0 ? -gy : gy;
        const startMagX = absGy === ring ? 0 : ring;
        const endMagX = inSoftRing
          ? ring
          : ring < maxValidMagX
            ? ring
            : maxValidMagX;
        for (let magX = startMagX; magX <= endMagX; magX += 1) {
          const sideLimit = magX === 0 ? 1 : 2;
          const gx1 = magX * dirSign;
          for (let sideIdx = 0; sideIdx < sideLimit; sideIdx += 1) {
            let tx =
              magX === 0
                ? ringBaseX
                : sideIdx === 0
                  ? ringBaseX + gx1 * stepX
                  : ringBaseX - gx1 * stepX;
            if (safeRect) {
              if (tx < safeRect.minX) {
                if (inSoftRing && tx + stepX > safeRect.minX + 1e-4) {
                  tx = safeRect.minX;
                } else {
                  continue;
                }
              } else if (tx > safeRect.maxX) {
                if (inSoftRing && tx - stepX < safeRect.maxX - 1e-4) {
                  tx = safeRect.maxX;
                } else {
                  continue;
                }
              }
            }
            if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
              continue;
            }
            if (this.hasPackedOverlapFast(tx, ty)) {
              continue;
            }
            if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              if (!hasBossSilhouetteFallback) {
                hasBossSilhouetteFallback = true;
                bossSilhouetteFallbackX = tx;
                bossSilhouetteFallbackY = ty;
              }
              continue;
            }
            if (
              avoidEntityBody &&
              entityAnchor !== null &&
              this.overlapsEntityBody(
                tx,
                ty,
                halfW,
                halfH,
                entityAnchor.x,
                entityAnchor.y,
                entityAnchor.radius,
                entityTopClear,
                entityBotClear,
                entityBarHalfW,
              )
            ) {
              if (!hasEntityOverlapFallback) {
                hasEntityOverlapFallback = true;
                entityFallbackX = tx;
                entityFallbackY = ty;
              }
              continue;
            }
            if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
              if (!hasFlippedBarFallback) {
                hasFlippedBarFallback = true;
                flippedBarFallbackX = tx;
                flippedBarFallbackY = ty;
              }
              continue;
            }
            if (inSoftRing) {
              const sdx = tx - anchorX;
              const sdy = ty - anchorY;
              const softDistSq = sdx * sdx + sdy * sdy;
              let withinSoftLocal = softDistSq <= SOFT_BODY_MAX_DIST_SQ;
              if (withinSoftLocal && entityAnchor !== null && !isLargeBoss) {
                const edx = tx - entityAnchor.x;
                const edy = ty - entityAnchor.y;
                if (edx * edx + edy * edy > SOFT_BODY_MAX_DIST_SQ) {
                  withinSoftLocal = false;
                }
              }
              if (withinSoftLocal) {
                if (
                  !this.overlapsNearbyNonBossPath(
                    tx,
                    ty,
                    halfW,
                    halfH,
                    risePx,
                    entityAnchor,
                    ownTargetId,
                  )
                ) {
                  this.resolvePosScratch.x = tx;
                  this.resolvePosScratch.y = ty;
                  const dirAfterBoss = avoidBossSilhouette
                    ? this.resolveBossSilhouetteFlankDirX(
                        tx,
                        ty,
                        halfW,
                        halfH,
                        risePx,
                        resolvedDirX,
                      )
                    : resolvedDirX;
                  this.resolvePosScratch.resolvedDirX = avoidCorridor
                    ? this.resolveFlankDirX(tx, ty, halfW, halfH, dirAfterBoss)
                    : dirAfterBoss;
                  this.resolvePosScratch.hadOverlap = false;
                  this.resolvePosScratch.placedBelowEntity =
                    avoidEntityBody &&
                    entityAnchor !== null &&
                    this.isPlacedDirectlyBelowEntity(tx, ty, halfW, halfH, risePx, entityAnchor);
                  return this.resolvePosScratch;
                }
                const pathScratch = this.softAvoidPathScratch;
                this.evaluateSoftAvoidPathScoreInto(
                  tx,
                  ty,
                  halfW,
                  halfH,
                  risePx,
                  entityAnchor,
                  ownTargetId,
                  pathScratch,
                );
                const softT0BodyArea = pathScratch.t0BodyArea;
                const softBodyArea = pathScratch.bodyArea;
                const softScore = pathScratch.score;
                if (
                  isBetterSoftAvoidPathCandidate(
                    softT0BodyArea,
                    softBodyArea,
                    softScore,
                    softDistSq,
                    softBodyFallbackT0BodyArea,
                    softBodyFallbackBodyArea,
                    softBodyFallbackScore,
                    softBodyFallbackDistSq,
                    hasSoftBodyFallback,
                  )
                ) {
                  const t0StrictlyBetter =
                    !hasSoftBodyFallback ||
                    (softT0BodyArea <= 1e-4 && softBodyFallbackT0BodyArea > 1e-4) ||
                    softT0BodyArea < softBodyFallbackT0BodyArea - 1e-4;
                  const bodyStrictlyBetter =
                    !hasSoftBodyFallback ||
                    t0StrictlyBetter ||
                    (softBodyArea <= 1e-4 && softBodyFallbackBodyArea > 1e-4) ||
                    softBodyArea < softBodyFallbackBodyArea - 1e-4;
                  if (!hasSoftBodyFallback || softT0BodyArea < softBodyFallbackT0BodyArea) {
                    softBodyFallbackT0BodyArea = softT0BodyArea;
                  }
                  if (t0StrictlyBetter || softBodyArea < softBodyFallbackBodyArea) {
                    softBodyFallbackBodyArea = softBodyArea;
                  }
                  if (bodyStrictlyBetter || softScore < softBodyFallbackScore) {
                    softBodyFallbackScore = softScore;
                  }
                  softBodyFallbackDistSq = softDistSq;
                  softBodyFallbackX = tx;
                  softBodyFallbackY = ty;
                  hasSoftBodyFallback = true;
                  hasSoftBodyFallbackMeta = false;
                }
              } else if (!hasSoftBodyFallback) {
                const pathScratch = this.softAvoidPathScratch;
                this.evaluateSoftAvoidPathScoreInto(
                  tx,
                  ty,
                  halfW,
                  halfH,
                  risePx,
                  entityAnchor,
                  ownTargetId,
                  pathScratch,
                );
                const softT0BodyArea = pathScratch.t0BodyArea;
                const softBodyArea = pathScratch.bodyArea;
                const softScore = pathScratch.score;
                if (
                  isBetterSoftAvoidPathCandidate(
                    softT0BodyArea,
                    softBodyArea,
                    softScore,
                    softDistSq,
                    farRingFallbackT0BodyArea,
                    farRingFallbackBodyArea,
                    farRingFallbackScore,
                    farRingFallbackDistSq,
                    hasFarRingFallback,
                  )
                ) {
                  const t0StrictlyBetter =
                    !hasFarRingFallback ||
                    (softT0BodyArea <= 1e-4 && farRingFallbackT0BodyArea > 1e-4) ||
                    softT0BodyArea < farRingFallbackT0BodyArea - 1e-4;
                  const bodyStrictlyBetter =
                    !hasFarRingFallback ||
                    t0StrictlyBetter ||
                    (softBodyArea <= 1e-4 && farRingFallbackBodyArea > 1e-4) ||
                    softBodyArea < farRingFallbackBodyArea - 1e-4;
                  if (!hasFarRingFallback || softT0BodyArea < farRingFallbackT0BodyArea) {
                    farRingFallbackT0BodyArea = softT0BodyArea;
                  }
                  if (t0StrictlyBetter || softBodyArea < farRingFallbackBodyArea) {
                    farRingFallbackBodyArea = softBodyArea;
                  }
                  if (bodyStrictlyBetter || softScore < farRingFallbackScore) {
                    farRingFallbackScore = softScore;
                  }
                  farRingFallbackDistSq = softDistSq;
                  farRingFallbackX = tx;
                  farRingFallbackY = ty;
                  hasFarRingFallback = true;
                }
              }
              continue;
            }
            this.resolvePosScratch.x = tx;
            this.resolvePosScratch.y = ty;
            const dirAfterBoss = avoidBossSilhouette
              ? this.resolveBossSilhouetteFlankDirX(
                  tx,
                  ty,
                  halfW,
                  halfH,
                  risePx,
                  resolvedDirX,
                )
              : resolvedDirX;
            this.resolvePosScratch.resolvedDirX = avoidCorridor
              ? this.resolveFlankDirX(tx, ty, halfW, halfH, dirAfterBoss)
              : dirAfterBoss;
            this.resolvePosScratch.hadOverlap = false;
            this.resolvePosScratch.placedBelowEntity =
              avoidEntityBody &&
              entityAnchor !== null &&
              this.isPlacedDirectlyBelowEntity(tx, ty, halfW, halfH, risePx, entityAnchor);
            return this.resolvePosScratch;
          }
        }
      }
      if (ring === SOFT_BODY_MAX_RING && (hasSoftBodyFallback || hasFarRingFallback)) {
        break;
      }
    }

    if (hasSoftBodyFallback) {
      this.resolvePosScratch.x = softBodyFallbackX;
      this.resolvePosScratch.y = softBodyFallbackY;
      if (hasSoftBodyFallbackMeta) {
        this.resolvePosScratch.resolvedDirX = softBodyFallbackSeededDirX;
        this.resolvePosScratch.placedBelowEntity = softBodyFallbackSeededBelow;
      } else {
        const dirAfterBoss = avoidBossSilhouette
          ? this.resolveBossSilhouetteFlankDirX(
              softBodyFallbackX,
              softBodyFallbackY,
              halfW,
              halfH,
              risePx,
              resolvedDirX,
            )
          : resolvedDirX;
        this.resolvePosScratch.resolvedDirX = avoidCorridor
          ? this.resolveFlankDirX(softBodyFallbackX, softBodyFallbackY, halfW, halfH, dirAfterBoss)
          : dirAfterBoss;
        this.resolvePosScratch.placedBelowEntity =
          avoidEntityBody &&
          entityAnchor !== null &&
          this.isPlacedDirectlyBelowEntity(
            softBodyFallbackX,
            softBodyFallbackY,
            halfW,
            halfH,
            risePx,
            entityAnchor,
          );
      }
      this.resolvePosScratch.hadOverlap = false;
      return this.resolvePosScratch;
    }

    if (hasFarRingFallback) {
      this.resolvePosScratch.x = farRingFallbackX;
      this.resolvePosScratch.y = farRingFallbackY;
      const dirAfterBoss = avoidBossSilhouette
        ? this.resolveBossSilhouetteFlankDirX(
            farRingFallbackX,
            farRingFallbackY,
            halfW,
            halfH,
            risePx,
            resolvedDirX,
          )
        : resolvedDirX;
      this.resolvePosScratch.resolvedDirX = avoidCorridor
        ? this.resolveFlankDirX(farRingFallbackX, farRingFallbackY, halfW, halfH, dirAfterBoss)
        : dirAfterBoss;
      this.resolvePosScratch.hadOverlap = false;
      this.resolvePosScratch.placedBelowEntity =
        avoidEntityBody &&
        entityAnchor !== null &&
        this.isPlacedDirectlyBelowEntity(
          farRingFallbackX,
          farRingFallbackY,
          halfW,
          halfH,
          risePx,
          entityAnchor,
        );
      return this.resolvePosScratch;
    }

    // Fast Pass 1b (zero-GC): if coarse ring strides stepped over narrow open pockets
    // (common for wide aggregated crit/normal plates under Boss Warning bounds), scan
    // safeRect on a bounded fine lattice (<= 11x15 probes, plus exact flank edges when
    // corridor or Boss silhouette exclusion is active) and pick the nearest overlap-free spot.
    if (safeRect) {
      const spanX = safeRect.maxX - safeRect.minX;
      const spanY = safeRect.maxY - safeRect.minY;
      const cols = spanX > 1 ? Math.min(10, Math.max(2, Math.ceil(spanX / 22))) : 0;
      const rows = spanY > 1 ? Math.min(14, Math.max(2, Math.ceil(spanY / 24))) : 0;
      const corrExtraCols = canFitFlank ? 2 : 0;
      const bossExtraCols = avoidBossSilhouette ? 2 : 0;
      const corrExtraRows = canFitBelow ? 1 : 0;
      const bossExtraRows = avoidBossSilhouette ? 2 : 0;
      const checkFineSoft = this.nonBossSoftAvoidCount > 0;
      let fineBestX = ringBaseX;
      let fineBestY = ringBaseY;
      let fineBestDistSq = Number.POSITIVE_INFINITY;
      let fineBestT0BodyArea = Number.POSITIVE_INFINITY;
      let fineBestBodyArea = Number.POSITIVE_INFINITY;
      let fineBestSoftScore = Number.POSITIVE_INFINITY;
      for (let ry = 0; ry <= rows + corrExtraRows + bossExtraRows; ry += 1) {
        let ty: number;
        if (ry <= rows) {
          ty =
            rows === 0
              ? safeRect.minY
              : ry === rows
                ? safeRect.maxY
                : safeRect.minY + (spanY * ry) / rows;
        } else if (ry <= rows + corrExtraRows) {
          ty = belowCorridorY;
        } else if (ry === rows + corrExtraRows + 1) {
          if (!bossAboveOutOk) {
            continue;
          }
          ty = bossAboveOutY;
        } else {
          if (!bossBelowOutOk) {
            continue;
          }
          ty = bossBelowOutY;
        }
        const ddy = ty - ringBaseY;
        const ddySq = ddy * ddy;
        if (
          (!checkFineSoft || (fineBestBodyArea <= 1e-4 && fineBestSoftScore <= 1e-4)) &&
          ddySq >= fineBestDistSq
        ) {
          continue;
        }
        for (let cx = 0; cx <= cols + corrExtraCols + bossExtraCols; cx += 1) {
          let tx: number;
          if (cx <= cols) {
            tx =
              cols === 0 ? safeRect.minX : cx === cols ? safeRect.maxX : safeRect.minX + (spanX * cx) / cols;
          } else if (cx <= cols + corrExtraCols) {
            if (cx === cols + 1) {
              if (!leftFlankOk) {
                continue;
              }
              tx = leftFlankEdge;
            } else {
              if (!rightFlankOk) {
                continue;
              }
              tx = rightFlankEdge;
            }
          } else if (cx === cols + corrExtraCols + 1) {
            if (!bossLeftOutOk) {
              continue;
            }
            tx = bossLeftOutX;
          } else {
            if (!bossRightOutOk) {
              continue;
            }
            tx = bossRightOutX;
          }
          if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
            continue;
          }
          const ddx = tx - ringBaseX;
          const distSq = ddx * ddx + ddySq;
          const pruneFineByDist =
            !checkFineSoft || (fineBestBodyArea <= 1e-4 && fineBestSoftScore <= 1e-4);
          if ((!pruneFineByDist || distSq < fineBestDistSq) && !this.hasPackedOverlapFast(tx, ty)) {
            if (avoidBossSilhouette && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              if (!hasBossSilhouetteFallback) {
                hasBossSilhouetteFallback = true;
                bossSilhouetteFallbackX = tx;
                bossSilhouetteFallbackY = ty;
              }
            } else if (
              avoidEntityBody &&
              entityAnchor !== null &&
              this.overlapsEntityBody(
                tx,
                ty,
                halfW,
                halfH,
                entityAnchor.x,
                entityAnchor.y,
                entityAnchor.radius,
                entityTopClear,
                entityBotClear,
                entityBarHalfW,
              )
            ) {
              if (!hasEntityOverlapFallback) {
                hasEntityOverlapFallback = true;
                entityFallbackX = tx;
                entityFallbackY = ty;
              }
            } else if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
              if (!hasFlippedBarFallback) {
                hasFlippedBarFallback = true;
                flippedBarFallbackX = tx;
                flippedBarFallbackY = ty;
              }
            } else if (checkFineSoft) {
              const pathScratch = this.softAvoidPathScratch;
              this.evaluateSoftAvoidPathScoreInto(
                tx,
                ty,
                halfW,
                halfH,
                risePx,
                entityAnchor,
                ownTargetId,
                pathScratch,
              );
              const softT0BodyArea = pathScratch.t0BodyArea;
              const softBodyArea = pathScratch.bodyArea;
              const softScore = pathScratch.score;
              const hadBest = fineBestDistSq < Number.POSITIVE_INFINITY;
              if (
                isBetterSoftAvoidPathCandidate(
                  softT0BodyArea,
                  softBodyArea,
                  softScore,
                  distSq,
                  fineBestT0BodyArea,
                  fineBestBodyArea,
                  fineBestSoftScore,
                  fineBestDistSq,
                  hadBest,
                )
              ) {
                const t0StrictlyBetter =
                  !hadBest ||
                  (softT0BodyArea <= 1e-4 && fineBestT0BodyArea > 1e-4) ||
                  softT0BodyArea < fineBestT0BodyArea - 1e-4;
                const bodyStrictlyBetter =
                  !hadBest ||
                  t0StrictlyBetter ||
                  (softBodyArea <= 1e-4 && fineBestBodyArea > 1e-4) ||
                  softBodyArea < fineBestBodyArea - 1e-4;
                if (!hadBest || softT0BodyArea < fineBestT0BodyArea) {
                  fineBestT0BodyArea = softT0BodyArea;
                }
                if (t0StrictlyBetter || softBodyArea < fineBestBodyArea) {
                  fineBestBodyArea = softBodyArea;
                }
                if (bodyStrictlyBetter || softScore < fineBestSoftScore) {
                  fineBestSoftScore = softScore;
                }
                fineBestDistSq = distSq;
                fineBestX = tx;
                fineBestY = ty;
              }
            } else {
              fineBestDistSq = distSq;
              fineBestX = tx;
              fineBestY = ty;
            }
          }
        }
      }
      if (fineBestDistSq < Number.POSITIVE_INFINITY) {
        this.resolvePosScratch.x = fineBestX;
        this.resolvePosScratch.y = fineBestY;
        const dirAfterBoss = avoidBossSilhouette
          ? this.resolveBossSilhouetteFlankDirX(
              fineBestX,
              fineBestY,
              halfW,
              halfH,
              risePx,
              resolvedDirX,
            )
          : resolvedDirX;
        this.resolvePosScratch.resolvedDirX = avoidCorridor
          ? this.resolveFlankDirX(fineBestX, fineBestY, halfW, halfH, dirAfterBoss)
          : dirAfterBoss;
        this.resolvePosScratch.hadOverlap = false;
        this.resolvePosScratch.placedBelowEntity =
          avoidEntityBody &&
          entityAnchor !== null &&
          this.isPlacedDirectlyBelowEntity(fineBestX, fineBestY, halfW, halfH, risePx, entityAnchor);
        return this.resolvePosScratch;
      }
    }

    if (hasFlippedBarFallback) {
      this.resolvePosScratch.x = flippedBarFallbackX;
      this.resolvePosScratch.y = flippedBarFallbackY;
      const dirAfterBoss = avoidBossSilhouette
        ? this.resolveBossSilhouetteFlankDirX(
            flippedBarFallbackX,
            flippedBarFallbackY,
            halfW,
            halfH,
            risePx,
            resolvedDirX,
          )
        : resolvedDirX;
      this.resolvePosScratch.resolvedDirX = avoidCorridor
        ? this.resolveFlankDirX(
            flippedBarFallbackX,
            flippedBarFallbackY,
            halfW,
            halfH,
            dirAfterBoss,
          )
        : dirAfterBoss;
      this.resolvePosScratch.hadOverlap = false;
      this.resolvePosScratch.placedBelowEntity =
        avoidEntityBody &&
        entityAnchor !== null &&
        this.isPlacedDirectlyBelowEntity(
          flippedBarFallbackX,
          flippedBarFallbackY,
          halfW,
          halfH,
          risePx,
          entityAnchor,
        );
      return this.resolvePosScratch;
    }

    if (hasEntityOverlapFallback) {
      this.resolvePosScratch.x = entityFallbackX;
      this.resolvePosScratch.y = entityFallbackY;
      const dirAfterBoss = avoidBossSilhouette
        ? this.resolveBossSilhouetteFlankDirX(
            entityFallbackX,
            entityFallbackY,
            halfW,
            halfH,
            risePx,
            resolvedDirX,
          )
        : resolvedDirX;
      this.resolvePosScratch.resolvedDirX = avoidCorridor
        ? this.resolveFlankDirX(entityFallbackX, entityFallbackY, halfW, halfH, dirAfterBoss)
        : dirAfterBoss;
      this.resolvePosScratch.hadOverlap = false;
      return this.resolvePosScratch;
    }

    if (hasBossSilhouetteFallback) {
      this.resolvePosScratch.x = bossSilhouetteFallbackX;
      this.resolvePosScratch.y = bossSilhouetteFallbackY;
      this.resolvePosScratch.resolvedDirX = avoidCorridor
        ? this.resolveFlankDirX(
            bossSilhouetteFallbackX,
            bossSilhouetteFallbackY,
            halfW,
            halfH,
            resolvedDirX,
          )
        : resolvedDirX;
      this.resolvePosScratch.hadOverlap = false;
      return this.resolvePosScratch;
    }

    // Rare Fallback Pass 2 (only when flanks or entire safe zone is saturated):
    // First relax corridor exclusion so saturated flanks never force overlapping popups!
    if (avoidCorridor) {
      if (safeRect) {
        const spanX = safeRect.maxX - safeRect.minX;
        const spanY = safeRect.maxY - safeRect.minY;
        const cols = spanX > 1 ? Math.min(10, Math.max(2, Math.ceil(spanX / 22))) : 0;
        const rows = spanY > 1 ? Math.min(14, Math.max(2, Math.ceil(spanY / 24))) : 0;
        let relaxBestX = origAnchorX;
        let relaxBestY = origAnchorY;
        let relaxBestDistSq = Number.POSITIVE_INFINITY;
        for (let ry = 0; ry <= rows; ry += 1) {
          const ty =
            rows === 0 ? safeRect.minY : ry === rows ? safeRect.maxY : safeRect.minY + (spanY * ry) / rows;
          const ddy = ty - origAnchorY;
          const ddySq = ddy * ddy;
          if (ddySq >= relaxBestDistSq) {
            continue;
          }
          for (let cx = 0; cx <= cols; cx += 1) {
            const tx =
              cols === 0 ? safeRect.minX : cx === cols ? safeRect.maxX : safeRect.minX + (spanX * cx) / cols;
            const ddx = tx - origAnchorX;
            const distSq = ddx * ddx + ddySq;
            if (distSq < relaxBestDistSq && !this.hasPackedOverlapFast(tx, ty)) {
              relaxBestDistSq = distSq;
              relaxBestX = tx;
              relaxBestY = ty;
            }
          }
        }
        if (relaxBestDistSq < Number.POSITIVE_INFINITY) {
          this.resolvePosScratch.x = relaxBestX;
          this.resolvePosScratch.y = relaxBestY;
          this.resolvePosScratch.resolvedDirX = resolvedDirX;
          this.resolvePosScratch.hadOverlap = false;
          return this.resolvePosScratch;
        }
      } else if (!this.hasPackedOverlapFast(origAnchorX, origAnchorY)) {
        this.resolvePosScratch.x = origAnchorX;
        this.resolvePosScratch.y = origAnchorY;
        this.resolvePosScratch.resolvedDirX = resolvedDirX;
        this.resolvePosScratch.hadOverlap = false;
        return this.resolvePosScratch;
      }
    }

    // Rare Fallback Pass 2b (entire road saturated): pick highest-clearance position
    const evalScratch = this.placementScratch;
    this.evaluatePackedPlacement(initialX, initialY, Number.NEGATIVE_INFINITY, evalScratch);
    let fallbackX = initialX;
    let fallbackY = initialY;
    let bestClearance = evalScratch.minClearanceSq;

    if (useTargetCascade) {
      const fanStepX = Math.max(15, Math.ceil(boxWidth * 0.55));
      const fanStepY = Math.max(14, Math.ceil(boxHeight * 0.55));
      for (let ci = 0; ci < 8; ci += 1) {
        let offX = 0;
        let offY = 0;
        switch (ci) {
          case 0:
            offX = resolvedDirX * COMBO_STEP_X;
            offY = -fanStepY;
            break;
          case 1:
            offX = resolvedDirX * fanStepX;
            offY = -fanStepY * 0.5;
            break;
          case 2:
            offX = resolvedDirX * fanStepX;
            offY = 0;
            break;
          case 3:
            offX = 0;
            offY = -fanStepY;
            break;
          case 4:
            offX = resolvedDirX * fanStepX * 1.5;
            offY = -fanStepY;
            break;
          case 5:
            offX = resolvedDirX * fanStepX * 2;
            offY = 0;
            break;
          case 6:
            offX = -resolvedDirX * fanStepX;
            offY = -fanStepY * 0.5;
            break;
          default:
            offX = 0;
            offY = -fanStepY * 1.8;
            break;
        }
        const tx = initialX + offX;
        const ty = initialY + offY;
        if (
          safeRect &&
          (tx < safeRect.minX || tx > safeRect.maxX || ty < safeRect.minY || ty > safeRect.maxY)
        ) {
          continue;
        }
        this.evaluatePackedPlacement(tx, ty, bestClearance, evalScratch);
        if (evalScratch.minClearanceSq > bestClearance) {
          bestClearance = evalScratch.minClearanceSq;
          fallbackX = tx;
          fallbackY = ty;
        }
      }
    }

    for (let ring = 1; ring <= 6; ring += 1) {
      const gyStart = -ring > minValidGy ? -ring : minValidGy;
      const gyEnd = ring < maxValidGy ? ring : maxValidGy;
      for (let gy = gyStart; gy <= gyEnd; gy += 1) {
        const ty = ringBaseY + gy * stepY;
        const absGy = gy < 0 ? -gy : gy;
        const startMagX = absGy === ring ? 0 : ring;
        const endMagX = ring < maxValidMagX ? ring : maxValidMagX;
        for (let magX = startMagX; magX <= endMagX; magX += 1) {
          if (magX === 0) {
            if (!safeRect || (ringBaseX >= safeRect.minX && ringBaseX <= safeRect.maxX)) {
              this.evaluatePackedPlacement(ringBaseX, ty, bestClearance, evalScratch);
              if (evalScratch.minClearanceSq > bestClearance) {
                bestClearance = evalScratch.minClearanceSq;
                fallbackX = ringBaseX;
                fallbackY = ty;
              }
            }
          } else {
            const gx1 = magX * dirSign;
            const tx1 = ringBaseX + gx1 * stepX;
            if (!safeRect || (tx1 >= safeRect.minX && tx1 <= safeRect.maxX)) {
              this.evaluatePackedPlacement(tx1, ty, bestClearance, evalScratch);
              if (evalScratch.minClearanceSq > bestClearance) {
                bestClearance = evalScratch.minClearanceSq;
                fallbackX = tx1;
                fallbackY = ty;
              }
            }
            const tx2 = ringBaseX - gx1 * stepX;
            if (!safeRect || (tx2 >= safeRect.minX && tx2 <= safeRect.maxX)) {
              this.evaluatePackedPlacement(tx2, ty, bestClearance, evalScratch);
              if (evalScratch.minClearanceSq > bestClearance) {
                bestClearance = evalScratch.minClearanceSq;
                fallbackX = tx2;
                fallbackY = ty;
              }
            }
          }
        }
      }
    }

    this.resolvePosScratch.x = fallbackX;
    this.resolvePosScratch.y = fallbackY;
    this.resolvePosScratch.resolvedDirX = resolvedDirX;
    this.resolvePosScratch.hadOverlap = true;
    return this.resolvePosScratch;
  }

  private tierSpec(tier: DamageNumberTier): TierSpec {
    switch (tier) {
      case 'crit':
        return this.tierSpecCrit;
      case 'armored':
        return this.tierSpecArmored;
      case 'normal':
        return this.tierSpecNormal;
    }
  }

  private fillSlotFlightRect(slot: DamageNumberSlot, out: MutableSafeRect): SafeRect | null {
    const effectiveBounds = slot.hasBoundsOverride ? slot.overrideBounds : this.roadBounds;
    return fillSafeRect(
      0,
      slot.boxWidth,
      slot.boxHeight,
      effectiveBounds,
      false,
      slot.tier === 'crit' ? CRIT_TOP_TAB_CLEARANCE_PX : 0,
      out,
    );
  }

  private flushCollisions(): void {
    if (!this.collisionsDirty) {
      return;
    }
    this.collisionsDirty = false;
    this.resolveActiveCollisions();
  }

  spawn(params: DamageNumberSpawnParams): DamageNumberItem {
    this.flushCollisions();
    return slotToItem(this.spawnInternal(params));
  }

  spawnBatch(batch: readonly DamageNumberSpawnParams[], deferCollisionFlush = false): void {
    if (batch.length === 0) {
      return;
    }
    if (!deferCollisionFlush) {
      this.flushCollisions();
    }
    for (let i = 0; i < batch.length; i += 1) {
      const params = batch[i];
      if (params) {
        this.spawnInternal(params);
      }
    }
  }

  private spawnInternal(params: DamageNumberSpawnParams): DamageNumberSlot {
    const safeX = Number.isFinite(params.x) ? clampDamageCoord(params.x) : 0;
    const safeY = Number.isFinite(params.y) ? clampDamageCoord(params.y) : 0;
    const safeDamage = Number.isFinite(params.damage) && params.damage > 0 ? params.damage : 0;
    const roundedDamage = safeDamage > 0 ? Math.max(1, Math.round(safeDamage)) : 0;

    const tier: DamageNumberTier = params.isCrit
      ? 'crit'
      : params.armorMitigated
        ? 'armored'
        : 'normal';
    const { config: tierCfg, color, strokeColor } = this.tierSpec(tier);

    const targetId =
      typeof params.targetId === 'string' && params.targetId.length > 0 ? params.targetId : null;
    const rawEntityX = params.entityX;
    const rawEntityY = params.entityY;
    const hasEntityAnchor =
      rawEntityX !== undefined &&
      rawEntityY !== undefined &&
      Number.isFinite(rawEntityX) &&
      Number.isFinite(rawEntityY);
    const safeEntityRadius =
      params.entityRadius !== undefined && Number.isFinite(params.entityRadius)
        ? Math.min(100_000, Math.max(0, params.entityRadius))
        : 0;
    const isLargeBoss = safeEntityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const safeTopClearancePx =
      hasEntityAnchor && safeEntityRadius > 0 && !isLargeBoss
        ? sanitizeEntityBarClearancePx(params.entityTopClearancePx)
        : 0;
    const safeBottomClearancePx =
      hasEntityAnchor && safeEntityRadius > 0 && !isLargeBoss
        ? sanitizeEntityBarClearancePx(params.entityBottomClearancePx)
        : 0;
    const safeBarHalfWidthPx =
      hasEntityAnchor && safeEntityRadius > 0 && !isLargeBoss
        ? sanitizeEntityBarClearancePx(params.entityBarHalfWidthPx)
        : 0;

    const anchorEntityX = hasEntityAnchor ? clampDamageCoord(rawEntityX) : safeX;
    const anchorEntityY = hasEntityAnchor ? clampDamageCoord(rawEntityY) : safeY;
    const originX = anchorEntityX;
    const originY = hasEntityAnchor ? anchorEntityY - safeEntityRadius : safeY;
    const baseAnchorX = anchorEntityX;
    let entityAnchor: EntityAnchor | null = null;
    if (hasEntityAnchor) {
      this.entityAnchorScratch.x = anchorEntityX;
      this.entityAnchorScratch.y = anchorEntityY;
      this.entityAnchorScratch.radius = safeEntityRadius;
      this.entityAnchorScratch.topClearancePx = safeTopClearancePx;
      this.entityAnchorScratch.bottomClearancePx = safeBottomClearancePx;
      this.entityAnchorScratch.barHalfWidthPx = safeBarHalfWidthPx;
      entityAnchor = this.entityAnchorScratch;
    }

    const hasBoundsOverride = params.bounds !== undefined;
    const effectiveBounds = hasBoundsOverride
      ? fillNormalizedRoadBounds(params.bounds, this.boundsOverrideScratch)
      : this.roadBounds;

    const combo = this.consumeTargetCombo(
      targetId,
      baseAnchorX,
      effectiveBounds,
    );
    const comboIndex = combo.comboIndex;
    const comboDirX = combo.dirX;
    const taper =
      targetId !== null
        ? resolveComboTaper(tier, comboIndex, comboDirX)
        : NO_TARGET_COMBO_TAPER;

    const suffix =
      typeof params.badgeSuffix === 'string' && params.badgeSuffix.length > 0
        ? params.badgeSuffix
        : '';
    const text =
      tier === 'crit'
        ? `${this.config.critBadge}${roundedDamage}${suffix}`
        : `${roundedDamage}${suffix}`;
    const peakVisualScale =
      tier !== 'armored' && tierCfg.popDurationMs > 0
        ? Math.max(1, tierCfg.popScaleStart) * taper.scaleMult
        : taper.scaleMult;
    fillVisualBox(tier, text, tierCfg.fontSizePx, peakVisualScale, this.visualBoxScratch);
    const boxWidth = this.visualBoxScratch.boxWidth;
    const boxHeight = this.visualBoxScratch.boxHeight;
    // Clear overhead HP + shield micro-bars; when non-Boss callers supply entityTopClearancePx,
    // lift baseAnchorY cleanly above entityY - entityRadius - max(2, topClearance) - halfH - 2.
    const defaultBaseAnchorY = hasEntityAnchor
      ? anchorEntityY - safeEntityRadius - (tier === 'crit' ? 38 : 30)
      : safeY;
    const baseAnchorY =
      hasEntityAnchor && safeTopClearancePx > 0
        ? Math.min(
            defaultBaseAnchorY,
            anchorEntityY -
              safeEntityRadius -
              (safeTopClearancePx > NON_BOSS_HULL_RIM_PAD_PX
                ? safeTopClearancePx
                : NON_BOSS_HULL_RIM_PAD_PX) -
              boxHeight * 0.5 -
              NON_BOSS_BAR_CLEAR_GAP_Y,
          )
        : defaultBaseAnchorY;

    const slotIndex = this.allocateSlotIndex();
    const slot = this.slots[slotIndex] ?? createEmptySlot();
    this.slots[slotIndex] = slot;
    const chainedFrom =
      targetId !== null && comboIndex > 0 ? this.findLatestTargetSlot(targetId, slotIndex) : null;
    const effectiveRisePx = tierCfg.risePx * taper.riseMult;

    const pos = this.resolvePosition(
      baseAnchorX,
      baseAnchorY,
      comboDirX,
      targetId !== null,
      effectiveRisePx,
      boxWidth,
      boxHeight,
      slotIndex,
      effectiveBounds,
      !hasEntityAnchor,
      entityAnchor,
      chainedFrom,
      tier,
      targetId,
    );

    if (targetId !== null && pos.resolvedDirX !== comboDirX) {
      const entry = this.targetComboMap.get(targetId);
      if (entry) {
        entry.dirX = pos.resolvedDirX;
      }
    }
    const resolvedDriftVx =
      pos.resolvedDirX === comboDirX ? taper.driftVx : -taper.driftVx;

    const safeRevealDelayMs =
      this.config.handoffEnabled &&
      params.revealDelayMs !== undefined &&
      Number.isFinite(params.revealDelayMs) &&
      params.revealDelayMs > 0
        ? Math.min(MAX_SAFE_REVEAL_DELAY_MS, params.revealDelayMs)
        : 0;

    slot.active = true;
    slot.id = this.nextId;
    this.nextId += 1;
    slot.text = text;
    slot.damage = roundedDamage;
    slot.startX = pos.x;
    slot.startY = pos.y;
    slot.x = pos.x;
    slot.y = pos.y;
    slot.originX = originX;
    slot.originY = originY;
    slot.risePx = pos.placedBelowEntity
      ? Math.min(effectiveRisePx, BELOW_FEET_MAX_RISE_PX)
      : effectiveRisePx;
    slot.driftVx = resolvedDriftVx;
    slot.sepOffsetX = 0;
    slot.sepOffsetY = 0;
    slot.tier = tier;
    slot.fontSizePx = tierCfg.fontSizePx;
    const isRedlineNormal = tier === 'normal' && params.isRedline === true;
    slot.color = isRedlineNormal ? '#ffd685' : color;
    slot.strokeColor = isRedlineNormal ? '#3b1406' : strokeColor;
    slot.popScaleStart = tierCfg.popScaleStart;
    slot.popDurationMs = tierCfg.popDurationMs;
    slot.comboScaleMult = taper.scaleMult;
    slot.comboAlphaMult = taper.alphaMult;
    slot.scale = (tierCfg.popDurationMs > 0 ? tierCfg.popScaleStart : 1) * taper.scaleMult;
    slot.alpha = taper.alphaMult;
    slot.ageMs = 0;
    slot.lifetimeMs = tierCfg.lifetimeMs;
    slot.targetId = targetId;
    slot.lastTargetX = anchorEntityX;
    slot.lastTargetY = anchorEntityY;
    slot.hasEntityAnchor = hasEntityAnchor;
    slot.entityRadius = safeEntityRadius;
    slot.entityTopClearancePx = safeTopClearancePx;
    slot.entityBottomClearancePx = safeBottomClearancePx;
    slot.entityBarHalfWidthPx = safeBarHalfWidthPx;
    slot.comboIndex = comboIndex;
    slot.boxWidth = boxWidth;
    slot.boxHeight = boxHeight;
    if (hasEntityAnchor && safeEntityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
      this.alignDriftAwayFromBoss(slot);
      if (this.corridorActive) {
        this.alignDriftAwayFromCorridor(slot);
      }
    } else {
      if (this.nonBossSoftAvoidCount > 0) {
        this.alignDriftAwayFromNearbyNonBoss(slot);
      }
      if (hasEntityAnchor && safeEntityRadius > 0) {
        this.alignDriftAwayFromOwnBody(slot);
      }
      if (this.bossSilhouetteActive) {
        this.alignDriftAwayFromBossSilhouette(slot);
      }
      if (this.corridorActive) {
        this.alignDriftAwayFromCorridor(slot);
      }
    }
    slot.tiltRad = tier === 'crit' ? CRIT_TILT_START_RAD : 0;
    slot.slashAlpha = tier === 'crit' ? 1 : 0;
    slot.slashElapsedMs = 0;
    slot.revealDelayMs = safeRevealDelayMs;
    slot.rendered = false;
    slot.hasBoundsOverride = hasBoundsOverride;
    if (hasBoundsOverride && effectiveBounds !== null) {
      const buf = slot.overrideBoundsBuf;
      buf.left = effectiveBounds.left;
      buf.right = effectiveBounds.right;
      buf.top = effectiveBounds.top;
      buf.bottom = effectiveBounds.bottom;
      buf.orientation = effectiveBounds.orientation;
      slot.overrideBounds = buf;
    } else {
      slot.overrideBounds = null;
    }
    this.relocBackoffFrames[slotIndex] = 0;
    this.corridorBackoffFrames[slotIndex] = 0;
    this.bossSilhouetteBackoffFrames[slotIndex] = 0;
    this.nonBossFlippedBarBackoffFrames[slotIndex] = 0;
    this.hasFrameSyncOrigin[slotIndex] = 0;
    this.largeFrameSyncOrigin[slotIndex] = 0;

    if (safeRevealDelayMs <= 0 && pos.hadOverlap) {
      this.collisionsDirty = true;
    }
    this.snapshotDirty = true;

    return slot;
  }

  syncTargetPositions(
    lookup: (
      targetId: string,
    ) => {
      readonly x: number;
      readonly y: number;
      readonly entityTopClearancePx?: number | undefined;
      readonly entityBottomClearancePx?: number | undefined;
      readonly entityBarHalfWidthPx?: number | undefined;
    } | null,
  ): void {
    let changedRevealed = false;

    for (let slotIdx = 0; slotIdx < this.slots.length; slotIdx += 1) {
      const slot = this.slots[slotIdx]!;
      if (!slot.active || isSlotPoisonedOrExpired(slot) || slot.targetId === null) {
        continue;
      }
      const isPending = slot.revealDelayMs > 0;
      const shouldFollow = isPending || slot.ageMs < ENTITY_FOLLOW_MS;
      const pos = lookup(slot.targetId);
      if (!pos || !isSafeDamageCoord(pos.x) || !isSafeDamageCoord(pos.y)) {
        continue;
      }
      const prevTopClear = slot.entityTopClearancePx;
      const prevBotClear = slot.entityBottomClearancePx;
      const prevBarHalfW = slot.entityBarHalfWidthPx;
      let clearanceChanged = false;
      if (
        slot.hasEntityAnchor &&
        slot.entityRadius > 0 &&
        slot.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX
      ) {
        if (pos.entityTopClearancePx !== undefined) {
          const nextTop = sanitizeEntityBarClearancePx(pos.entityTopClearancePx);
          if (nextTop !== slot.entityTopClearancePx) {
            slot.entityTopClearancePx = nextTop;
            clearanceChanged = true;
          }
        }
        if (pos.entityBottomClearancePx !== undefined) {
          const nextBot = sanitizeEntityBarClearancePx(pos.entityBottomClearancePx);
          if (nextBot !== slot.entityBottomClearancePx) {
            slot.entityBottomClearancePx = nextBot;
            clearanceChanged = true;
          }
        }
        if (pos.entityBarHalfWidthPx !== undefined) {
          const nextBarHalfW = sanitizeEntityBarClearancePx(pos.entityBarHalfWidthPx);
          if (nextBarHalfW !== slot.entityBarHalfWidthPx) {
            slot.entityBarHalfWidthPx = nextBarHalfW;
            clearanceChanged = true;
          }
        }
      }
      const prevTargetX = slot.lastTargetX;
      const prevTargetY = slot.lastTargetY;
      const dx = pos.x - prevTargetX;
      const dy = pos.y - prevTargetY;
      slot.lastTargetX = pos.x;
      slot.lastTargetY = pos.y;
      if (dx === 0 && dy === 0 && !clearanceChanged) {
        continue;
      }

      const prevX = slot.x;
      const prevY = slot.y;
      let rect: SafeRect | null = null;
      let hasRectComputed = false;

      if (shouldFollow) {
        // Pending popups stay 100% locked to moving enemies during the brief freeze/flash handoff
        const followRatio = isPending ? 1 : ENTITY_FOLLOW_RATIO;
        const followDx = dx * followRatio;
        const followDy = dy * followRatio;
        rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
        hasRectComputed = true;

        // [R67-F1] Clamp proposed target position into flight rect BEFORE evaluating the
        // MAX_STD_FRAME_DISP_SQ follow-cap so a diagonal upward surge + ceiling lift can never
        // pass pre-clamp checks and then exceed 145px once snapped back onto rect.minY.
        let clampedTargetX = slot.x + followDx;
        let clampedTargetY = slot.y + followDy;
        if (rect) {
          clampedTargetX = clamp(clampedTargetX, rect.minX, rect.maxX);
          clampedTargetY = clamp(clampedTargetY, rect.minY, rect.maxY);
        }
        let effDx = clampedTargetX - slot.x;
        let effDy = clampedTargetY - slot.y;
        if (!isPending && this.hasFrameSyncOrigin[slotIdx] === 1) {
          const origX = this.frameSyncOriginX[slotIdx]!;
          const origY = this.frameSyncOriginY[slotIdx]!;
          const nx = clampedTargetX - origX;
          const ny = clampedTargetY - origY;
          if (nx * nx + ny * ny > MAX_STD_FRAME_DISP_SQ) {
            const ox = slot.x - origX;
            const oy = slot.y - origY;
            const qa = effDx * effDx + effDy * effDy;
            const qc = ox * ox + oy * oy - MAX_STD_FRAME_DISP_SQ;
            if (qa > 1e-8 && qc < 0) {
              const qb = 2 * (ox * effDx + oy * effDy);
              const qDisc = qb * qb - 4 * qa * qc;
              const tMax = qDisc > 0 ? clamp01((-qb + Math.sqrt(qDisc)) / (2 * qa)) : 0;
              effDx *= tMax;
              effDy *= tMax;
            } else {
              effDx = 0;
              effDy = 0;
            }
          }
        }

        slot.originX += isPending ? followDx : effDx;
        slot.originY += isPending ? followDy : effDy;
        slot.startX += effDx;
        slot.startY += effDy;
        slot.x += effDx;
        slot.y += effDy;

        if (rect) {
          slot.startX = clamp(slot.startX, rect.minX, rect.maxX);
          slot.startY = clamp(slot.startY, rect.minY, rect.maxY);
          slot.x = clamp(slot.x, rect.minX, rect.maxX);
          slot.y = clamp(slot.y, rect.minY, rect.maxY);
        }
      }

      let heldMoved = false;
      if (
        !isPending &&
        slot.hasEntityAnchor &&
        slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX
      ) {
        const halfW = slot.boxWidth * 0.5;
        const halfH = slot.boxHeight * 0.5;
        const er = slot.entityRadius;
        const adx = slot.x - pos.x;
        const nearBossCrown =
          (adx < 0 ? -adx : adx) < halfW + er * BOSS_CROWN_WIDTH_RATIO + BOSS_CROWN_CLAMP_PAD_PX &&
          slot.y + halfH > pos.y - er - BOSS_CROWN_CLAMP_PAD_PX &&
          slot.y - halfH < pos.y + er * ENTITY_BODY_CORE_RATIO + BOSS_CROWN_CLAMP_PAD_PX;
        if (shouldFollow || nearBossCrown) {
          if (!hasRectComputed) {
            rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
            hasRectComputed = true;
          }
          const beforeHoldX = slot.x;
          const beforeHoldY = slot.y;
          const bossOriginX =
            this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
          const bossOriginY =
            this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;
          this.holdSlotOutsideBossCrown(
            slot,
            prevX,
            prevY,
            prevTargetX,
            prevTargetY,
            rect,
            true,
            bossOriginX,
            bossOriginY,
          );
          if (slot.x !== beforeHoldX) {
            slot.sepOffsetX += slot.x - beforeHoldX;
            heldMoved = true;
          }
          if (slot.y !== beforeHoldY) {
            slot.sepOffsetY += slot.y - beforeHoldY;
            heldMoved = true;
          }
          if (heldMoved) {
            this.alignDriftAwayFromBoss(slot);
          }
        }
      } else if (!isPending) {
        if (slot.hasEntityAnchor && slot.entityRadius > 0) {
          const halfW = slot.boxWidth * 0.5;
          const halfH = slot.boxHeight * 0.5;
          const er = slot.entityRadius;
          const topClear = slot.entityTopClearancePx;
          const botClear = slot.entityBottomClearancePx;
          const barHalfW = slot.entityBarHalfWidthPx;
          const bodyHalfX = computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
          const bodyTopR =
            er + (topClear > NON_BOSS_HULL_RIM_PAD_PX ? topClear : NON_BOSS_HULL_RIM_PAD_PX);
          const bodyBotR =
            er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
          const adx = slot.x - pos.x;
          const nearOwnBody =
            (adx < 0 ? -adx : adx) < halfW + bodyHalfX + BOSS_CROWN_CLAMP_PAD_PX &&
            slot.y + halfH > pos.y - bodyTopR - BOSS_CROWN_CLAMP_PAD_PX &&
            slot.y - halfH < pos.y + bodyBotR + BOSS_CROWN_CLAMP_PAD_PX;
          if (shouldFollow || nearOwnBody) {
            if (!hasRectComputed) {
              rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
              hasRectComputed = true;
            }
            const beforeHoldX = slot.x;
            const beforeHoldY = slot.y;
            const ownOriginX =
              this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
            const ownOriginY =
              this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;
            this.holdSlotOutsideOwnBody(
              slot,
              prevX,
              prevY,
              prevTargetX,
              prevTargetY,
              rect,
              true,
              prevTopClear,
              prevBotClear,
              prevBarHalfW,
              ownOriginX,
              ownOriginY,
            );
            if (slot.x !== beforeHoldX) {
              slot.sepOffsetX += slot.x - beforeHoldX;
              heldMoved = true;
            }
            if (slot.y !== beforeHoldY) {
              slot.sepOffsetY += slot.y - beforeHoldY;
              heldMoved = true;
            }
            if (heldMoved) {
              this.alignDriftAwayFromOwnBody(slot);
            }
          }
        }
        if (this.bossSilhouetteActive && (shouldFollow || heldMoved)) {
          if (!hasRectComputed) {
            rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
            hasRectComputed = true;
          }
          const beforeHoldX = slot.x;
          const beforeHoldY = slot.y;
          const originX =
            this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
          const originY =
            this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;
          this.holdSlotOutsideBossSilhouette(
            slot,
            prevX,
            prevY,
            originX,
            originY,
            this.bossSilhouetteX,
            this.bossSilhouetteY,
            this.bossSilhouetteHalfX,
            this.bossSilhouetteTopExtent,
            this.bossSilhouetteBottomExtent,
            rect,
            false,
          );
          if (slot.x !== beforeHoldX) {
            slot.sepOffsetX += slot.x - beforeHoldX;
            heldMoved = true;
          }
          if (slot.y !== beforeHoldY) {
            slot.sepOffsetY += slot.y - beforeHoldY;
            heldMoved = true;
          }
          this.alignDriftAwayFromBossSilhouette(slot);
        }
      }

      if (!isPending && this.nonBossFlippedBarCount > 0 && (shouldFollow || heldMoved)) {
        if (slot.y - slot.boxHeight * 0.5 <= this.nonBossFlippedBarMaxY) {
          if (!hasRectComputed) {
            rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
            hasRectComputed = true;
          }
          const beforeHoldX = slot.x;
          const beforeHoldY = slot.y;
          this.holdSlotOutsideNonBossFlippedBars(slot, slotIdx, prevX, prevY, rect);
          if (slot.x !== beforeHoldX) {
            slot.sepOffsetX += slot.x - beforeHoldX;
            heldMoved = true;
          }
          if (slot.y !== beforeHoldY) {
            slot.sepOffsetY += slot.y - beforeHoldY;
            heldMoved = true;
          }
        }
      }

      if (!isPending && this.nonBossSoftAvoidCount > 0 && (shouldFollow || heldMoved)) {
        if (!hasRectComputed) {
          rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
          hasRectComputed = true;
        }
        const beforeHoldX = slot.x;
        const beforeHoldY = slot.y;
        const softOriginX =
          this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
        const softOriginY =
          this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;
        this.holdSlotSoftAvoidNaturalMotion(
          slot,
          prevX,
          prevY,
          rect,
          softOriginX,
          softOriginY,
        );
        if (slot.x !== beforeHoldX) {
          slot.sepOffsetX += slot.x - beforeHoldX;
          heldMoved = true;
        }
        if (slot.y !== beforeHoldY) {
          slot.sepOffsetY += slot.y - beforeHoldY;
          heldMoved = true;
        }
      }

      if (!isPending && (shouldFollow || heldMoved)) {
        if (this.hasFrameSyncOrigin[slotIdx] === 0) {
          this.frameSyncOriginX[slotIdx] = prevX;
          this.frameSyncOriginY[slotIdx] = prevY;
          this.hasFrameSyncOrigin[slotIdx] = 1;
        }
        const syncDx = slot.x - this.frameSyncOriginX[slotIdx]!;
        const syncDy = slot.y - this.frameSyncOriginY[slotIdx]!;
        this.largeFrameSyncOrigin[slotIdx] =
          syncDx * syncDx + syncDy * syncDy >= LARGE_FRAME_SYNC_ORIGIN_PX_SQ ? 1 : 0;
        this.corridorBackoffFrames[slotIdx] = 0;
        if (heldMoved) {
          this.relocBackoffFrames[slotIdx] = 0;
        }
        changedRevealed = true;
      }
    }

    if (changedRevealed) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  private expireSlotAt(slot: DamageNumberSlot, slotIdx: number): void {
    slot.active = false;
    slot.rendered = false;
    slot.revealDelayMs = 0;
    slot.ageMs = 0;
    slot.slashElapsedMs = 0;
    slot.entityTopClearancePx = 0;
    slot.entityBottomClearancePx = 0;
    slot.entityBarHalfWidthPx = 0;
    this.relocBackoffFrames[slotIdx] = 0;
    this.corridorBackoffFrames[slotIdx] = 0;
    this.bossSilhouetteBackoffFrames[slotIdx] = 0;
    this.nonBossFlippedBarBackoffFrames[slotIdx] = 0;
    this.hasFrameSyncOrigin[slotIdx] = 0;
    this.largeFrameSyncOrigin[slotIdx] = 0;
  }

  private finishExpiredSlots(): void {
    this.relocBackoffFrames.fill(0);
    this.corridorBackoffFrames.fill(0);
    this.bossSilhouetteBackoffFrames.fill(0);
    this.nonBossFlippedBarBackoffFrames.fill(0);
    if (!this.hasActiveSlot()) {
      this.corridorJustActivated = false;
      this.bossSilhouetteJustActivated = false;
    }
  }

  private purgePoisonedSlots(): void {
    let expiredAny = false;
    for (let slotIdx = 0; slotIdx < this.slots.length; slotIdx += 1) {
      const slot = this.slots[slotIdx]!;
      if (slot.active && isSlotPoisonedOrExpired(slot)) {
        this.expireSlotAt(slot, slotIdx);
        expiredAny = true;
      }
    }
    if (expiredAny) {
      this.finishExpiredSlots();
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  advancePendingReveals(rawDtMs: number): void {
    const dt = sanitizeCooldownDtMs(rawDtMs);
    if (dt === 0) {
      this.purgePoisonedSlots();
      return;
    }

    let changed = false;
    let expiredAny = false;
    for (let slotIdx = 0; slotIdx < this.slots.length; slotIdx += 1) {
      const slot = this.slots[slotIdx]!;
      if (!slot.active) {
        continue;
      }
      if (isSlotPoisonedOrExpired(slot)) {
        this.expireSlotAt(slot, slotIdx);
        changed = true;
        expiredAny = true;
        continue;
      }
      if (slot.revealDelayMs <= 0) {
        continue;
      }
      const consumed = Math.min(dt, slot.revealDelayMs);
      slot.slashElapsedMs += consumed;
      slot.revealDelayMs -= dt;
      if (slot.revealDelayMs <= 1e-9) {
        slot.revealDelayMs = 0;
        if (slot.tier === 'crit') {
          slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
        }
        changed = true;
      }
    }

    if (expiredAny) {
      this.finishExpiredSlots();
    }
    if (changed) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
  }

  private readonly partialSepScratch = {
    gain: 0,
    axis: 0 as 0 | 1 | 2,
    nextA: 0,
    nextB: 0,
  };

  private separatePairX(
    a: DamageNumberSlot,
    b: DamageNumberSlot,
    dx: number,
    absDx: number,
    reqX: number,
    needX: number,
    rectA: SafeRect | null,
    rectB: SafeRect | null,
    aStartX: number,
    aStartY: number,
    bStartX: number,
    bStartY: number,
  ): boolean {
    const sign =
      dx > 1e-4
        ? 1
        : dx < -1e-4
          ? -1
          : b.driftVx !== a.driftVx
            ? b.driftVx > a.driftVx
              ? 1
              : -1
            : b.id > a.id
              ? 1
              : -1;
    const half = needX * 0.5;
    const prevAx = a.x;
    const prevBx = b.x;

    let hasBoundA = rectA !== null;
    let minAx = rectA ? rectA.minX : Number.NEGATIVE_INFINITY;
    let maxAx = rectA ? rectA.maxX : Number.POSITIVE_INFINITY;
    if (a.boxWidth <= STD_POPUP_MAX_WIDTH || (a.rendered && a.revealDelayMs <= 0)) {
      const aDy = a.y - aStartY;
      const aRemSq = MAX_STD_FRAME_DISP_SQ - aDy * aDy;
      const aMaxDx = aRemSq > 0 ? Math.sqrt(aRemSq) : 0;
      const limMinA = prevAx < aStartX - aMaxDx ? prevAx : aStartX - aMaxDx;
      const limMaxA = prevAx > aStartX + aMaxDx ? prevAx : aStartX + aMaxDx;
      if (limMinA > minAx) minAx = limMinA;
      if (limMaxA < maxAx) maxAx = limMaxA;
      if (minAx > maxAx) {
        minAx = prevAx;
        maxAx = prevAx;
      }
      hasBoundA = true;
    }

    let hasBoundB = rectB !== null;
    let minBx = rectB ? rectB.minX : Number.NEGATIVE_INFINITY;
    let maxBx = rectB ? rectB.maxX : Number.POSITIVE_INFINITY;
    if (b.boxWidth <= STD_POPUP_MAX_WIDTH || (b.rendered && b.revealDelayMs <= 0)) {
      const bDy = b.y - bStartY;
      const bRemSq = MAX_STD_FRAME_DISP_SQ - bDy * bDy;
      const bMaxDx = bRemSq > 0 ? Math.sqrt(bRemSq) : 0;
      const limMinB = prevBx < bStartX - bMaxDx ? prevBx : bStartX - bMaxDx;
      const limMaxB = prevBx > bStartX + bMaxDx ? prevBx : bStartX + bMaxDx;
      if (limMinB > minBx) minBx = limMinB;
      if (limMaxB < maxBx) maxBx = limMaxB;
      if (minBx > maxBx) {
        minBx = prevBx;
        maxBx = prevBx;
      }
      hasBoundB = true;
    }

    let nextAx = prevAx - sign * half;
    let nextBx = prevBx + sign * half;
    if (hasBoundA) {
      const clampedA = clamp(nextAx, minAx, maxAx);
      const remA = nextAx - clampedA;
      nextAx = clampedA;
      nextBx -= remA;
    }
    if (hasBoundB) {
      const clampedB = clamp(nextBx, minBx, maxBx);
      const remB = nextBx - clampedB;
      nextBx = clampedB;
      nextAx -= remB;
      if (hasBoundA) {
        nextAx = clamp(nextAx, minAx, maxAx);
      }
    }
    const achievedX = Math.abs(nextBx - nextAx);
    if (achievedX >= reqX - 1e-4) {
      a.sepOffsetX += nextAx - prevAx;
      b.sepOffsetX += nextBx - prevBx;
      a.x = nextAx;
      b.x = nextBx;
      return true;
    }
    const gainX = achievedX - absDx;
    if (gainX > this.partialSepScratch.gain + 1e-4) {
      this.partialSepScratch.gain = gainX;
      this.partialSepScratch.axis = 1;
      this.partialSepScratch.nextA = nextAx;
      this.partialSepScratch.nextB = nextBx;
    }
    return false;
  }

  private separatePairY(
    a: DamageNumberSlot,
    b: DamageNumberSlot,
    dy: number,
    absDy: number,
    reqY: number,
    needY: number,
    rectA: SafeRect | null,
    rectB: SafeRect | null,
    aStartX: number,
    aStartY: number,
    bStartX: number,
    bStartY: number,
  ): boolean {
    const sign = dy > 1e-4 ? 1 : dy < -1e-4 ? -1 : b.id > a.id ? -1 : 1;
    const half = needY * 0.5;
    const prevAy = a.y;
    const prevBy = b.y;

    let hasBoundA = rectA !== null;
    let minAy = rectA ? rectA.minY : Number.NEGATIVE_INFINITY;
    let maxAy = rectA ? rectA.maxY : Number.POSITIVE_INFINITY;
    if (a.boxWidth <= STD_POPUP_MAX_WIDTH || (a.rendered && a.revealDelayMs <= 0)) {
      const aDx = a.x - aStartX;
      const aRemSq = MAX_STD_FRAME_DISP_SQ - aDx * aDx;
      const aMaxDy = aRemSq > 0 ? Math.sqrt(aRemSq) : 0;
      const limMinA = prevAy < aStartY - aMaxDy ? prevAy : aStartY - aMaxDy;
      const limMaxA = prevAy > aStartY + aMaxDy ? prevAy : aStartY + aMaxDy;
      if (limMinA > minAy) minAy = limMinA;
      if (limMaxA < maxAy) maxAy = limMaxA;
      if (minAy > maxAy) {
        minAy = prevAy;
        maxAy = prevAy;
      }
      hasBoundA = true;
    }

    let hasBoundB = rectB !== null;
    let minBy = rectB ? rectB.minY : Number.NEGATIVE_INFINITY;
    let maxBy = rectB ? rectB.maxY : Number.POSITIVE_INFINITY;
    if (b.boxWidth <= STD_POPUP_MAX_WIDTH || (b.rendered && b.revealDelayMs <= 0)) {
      const bDx = b.x - bStartX;
      const bRemSq = MAX_STD_FRAME_DISP_SQ - bDx * bDx;
      const bMaxDy = bRemSq > 0 ? Math.sqrt(bRemSq) : 0;
      const limMinB = prevBy < bStartY - bMaxDy ? prevBy : bStartY - bMaxDy;
      const limMaxB = prevBy > bStartY + bMaxDy ? prevBy : bStartY + bMaxDy;
      if (limMinB > minBy) minBy = limMinB;
      if (limMaxB < maxBy) maxBy = limMaxB;
      if (minBy > maxBy) {
        minBy = prevBy;
        maxBy = prevBy;
      }
      hasBoundB = true;
    }

    let nextAy = prevAy - sign * half;
    let nextBy = prevBy + sign * half;
    if (hasBoundA) {
      const clampedA = clamp(nextAy, minAy, maxAy);
      const remA = nextAy - clampedA;
      nextAy = clampedA;
      nextBy -= remA;
    }
    if (hasBoundB) {
      const clampedB = clamp(nextBy, minBy, maxBy);
      const remB = nextBy - clampedB;
      nextBy = clampedB;
      nextAy -= remB;
      if (hasBoundA) {
        nextAy = clamp(nextAy, minAy, maxAy);
      }
    }
    const achievedY = Math.abs(nextBy - nextAy);
    if (achievedY >= reqY - 1e-4) {
      a.sepOffsetY += nextAy - prevAy;
      b.sepOffsetY += nextBy - prevBy;
      a.y = nextAy;
      b.y = nextBy;
      return true;
    }
    const gainY = achievedY - absDy;
    if (gainY > this.partialSepScratch.gain + 1e-4) {
      this.partialSepScratch.gain = gainY;
      this.partialSepScratch.axis = 2;
      this.partialSepScratch.nextA = nextAy;
      this.partialSepScratch.nextB = nextBy;
    }
    return false;
  }

  private overlapsOtherRevealed(
    activeLen: number,
    selfOrderIdx: number,
    cx: number,
    cy: number,
    selfBoxW: number,
    selfBoxH: number,
    minX: number,
    minY: number,
    ignoreOrderIdx = -1,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const selfSlot = this.slots[activeIndices[selfOrderIdx]!]!;
    const skipPending = selfSlot.revealDelayMs <= 0;
    for (let oi = 0; oi < activeLen; oi += 1) {
      if (oi === selfOrderIdx || oi === ignoreOrderIdx) {
        continue;
      }
      const other = this.slots[activeIndices[oi]!]!;
      if (skipPending && other.revealDelayMs > 0) {
        continue;
      }
      const rawReqX = (selfBoxW + other.boxWidth) * 0.5 + OVERLAP_GAP_X;
      const reqX = minX > rawReqX ? minX : rawReqX;
      const dx = other.x - cx;
      if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
        continue;
      }
      const rawReqY = (selfBoxH + other.boxHeight) * 0.5 + OVERLAP_GAP_Y;
      const reqY = minY > rawReqY ? minY : rawReqY;
      const dy = other.y - cy;
      if ((dy < 0 ? -dy : dy) < reqY - 1e-4) {
        return true;
      }
    }
    return false;
  }

  private tryRelocateSlotBelowCorridor(
    activeLen: number,
    slotOrderIdx: number,
    m: DamageNumberSlot,
    origX: number,
    origY: number,
    halfW: number,
    halfH: number,
    hasRect: boolean,
    rMinX: number,
    rMaxX: number,
    rMinY: number,
    rMaxY: number,
    minX: number,
    minY: number,
    allowUnboundedWide: boolean,
  ): boolean {
    const frameOrigX = this.colStartX[slotOrderIdx]!;
    const frameOrigY = this.colStartY[slotOrderIdx]!;
    const floorY = Math.max(
      rMinY,
      Math.min(rMaxY, this.corridorMaxY + halfH + CORRIDOR_FLANK_PAD_PX),
    );
    // Only bypass MAX_CORRIDOR_EVICT_DIST_SQ on the single activation frame when Boss corridor
    // turns on mid-flight ([D3a-corridor] Case B); mid-lifetime evictions strictly enforce <= 140px
    // from frame-start origin so wide plates never snap 200-363px across the road ([R31-D1a]).
    const bypassDistCap = allowUnboundedWide && m.boxWidth > STD_POPUP_MAX_WIDTH;
    const clampedOrigX = hasRect ? clamp(origX, rMinX, rMaxX) : origX;
    const stepX = Math.max(24, Math.ceil(Math.max(minX, m.boxWidth + OVERLAP_GAP_X) * 0.5));
    const stepY = Math.max(24, Math.ceil(Math.max(minY, m.boxHeight + OVERLAP_GAP_Y) * 0.65));
    let belowBestX = origX;
    let belowBestY = origY;
    let belowBestDistSq = Number.POSITIVE_INFINITY;
    const isLargeBoss =
      m.hasEntityAnchor && m.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const avoidOwnEntityBody = m.hasEntityAnchor && m.entityRadius > 0;
    const ownTopClear = avoidOwnEntityBody && !isLargeBoss ? m.entityTopClearancePx : 0;
    const ownBotClear = avoidOwnEntityBody && !isLargeBoss ? m.entityBottomClearancePx : 0;
    const ownBarHalfW = avoidOwnEntityBody && !isLargeBoss ? m.entityBarHalfWidthPx : 0;
    const ownShoulderOffX =
      avoidOwnEntityBody && !isLargeBoss
        ? computeNonBossProtectedHalfX(m.entityRadius, ownTopClear, ownBotClear, ownBarHalfW) +
          halfW +
          2
        : 0;
    const maxColCount = avoidOwnEntityBody && !isLargeBoss ? 7 : 5;
    const avoidBossSil = this.isBossSilhouetteSubject(m);
    const maxRowCount = floorY < rMaxY - 1e-4 ? 5 : 1;

    for (let ri = 0; ri < maxRowCount; ri += 1) {
      const ty =
        ri === 0
          ? floorY
          : ri === maxRowCount - 1
            ? rMaxY
            : Math.min(rMaxY, floorY + ri * stepY);
      if (ri > 0 && ty <= floorY + 1e-4) {
        continue;
      }
      const ddy = ty - origY;
      const ddySq = ddy * ddy;
      const fdy = ty - frameOrigY;
      const fdySq = fdy * fdy;
      if (!bypassDistCap && fdySq > MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6) {
        if (fdy >= 0) {
          break;
        }
        continue;
      }
      if (ddySq >= belowBestDistSq) {
        continue;
      }
      const maxRowDx = bypassDistCap
        ? Number.POSITIVE_INFINITY
        : Math.sqrt(Math.max(0, MAX_CORRIDOR_EVICT_DIST_SQ - fdySq));
      for (let ci = 0; ci < maxColCount; ci += 1) {
        let rawTx: number;
        switch (ci) {
          case 0:
            rawTx = clampedOrigX;
            break;
          case 1:
            rawTx = clampedOrigX - stepX;
            break;
          case 2:
            rawTx = clampedOrigX + stepX;
            break;
          case 3:
            rawTx = hasRect
              ? bypassDistCap
                ? rMinX
                : Math.max(rMinX, frameOrigX - maxRowDx)
              : clampedOrigX - stepX * 2;
            break;
          case 4:
            rawTx = hasRect
              ? bypassDistCap
                ? rMaxX
                : Math.min(rMaxX, frameOrigX + maxRowDx)
              : clampedOrigX + stepX * 2;
            break;
          case 5:
            rawTx = m.lastTargetX - ownShoulderOffX;
            break;
          default:
            rawTx = m.lastTargetX + ownShoulderOffX;
            break;
        }
        const tx = hasRect ? clamp(rawTx, rMinX, rMaxX) : rawTx;
        if (!bypassDistCap) {
          const fdx = tx - frameOrigX;
          if (fdx * fdx + fdySq > MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6) {
            continue;
          }
        }
        const ddx = tx - origX;
        const distSq = ddx * ddx + ddySq;
        if (distSq >= belowBestDistSq) {
          continue;
        }
        if (this.overlapsCorridor(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          avoidOwnEntityBody &&
          this.overlapsEntityBody(
            tx,
            ty,
            halfW,
            halfH,
            m.lastTargetX,
            m.lastTargetY,
            m.entityRadius,
            ownTopClear,
            ownBotClear,
            ownBarHalfW,
          )
        ) {
          continue;
        }
        if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          !this.overlapsOtherRevealed(
            activeLen,
            slotOrderIdx,
            tx,
            ty,
            m.boxWidth,
            m.boxHeight,
            minX,
            minY,
          )
        ) {
          belowBestDistSq = distSq;
          belowBestX = tx;
          belowBestY = ty;
        }
      }
      if (belowBestDistSq < Number.POSITIVE_INFINITY && ri === 0) {
        break;
      }
    }

    if (belowBestDistSq < Number.POSITIVE_INFINITY) {
      m.sepOffsetX += belowBestX - origX;
      m.sepOffsetY += belowBestY - origY;
      m.x = belowBestX;
      m.y = belowBestY;
      if (avoidOwnEntityBody && !isLargeBoss) {
        this.alignDriftAwayFromOwnBody(m);
      }
      return true;
    }
    return false;
  }

  private tryRelocateSlotOutOfCorridor(
    activeLen: number,
    slotOrderIdx: number,
    minX: number,
    minY: number,
    allowUnboundedWide = false,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const m = this.slots[activeIndices[slotOrderIdx]!]!;
    const halfW = m.boxWidth * 0.5;
    const halfH = m.boxHeight * 0.5;
    if (!this.overlapsCorridor(m.x, m.y, halfW, halfH)) {
      return false;
    }
    const hasRect = this.colHasRect[slotOrderIdx] === 1;
    const rMinX = hasRect ? this.colMinX[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxX = hasRect ? this.colMaxX[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const rMinY = hasRect ? this.colMinY[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxY = hasRect ? this.colMaxY[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const canFitFlank = this.canFitOutsideCorridor(halfW, rMinX, rMaxX);
    const canFitBelow = this.canFitBelowCorridor(halfH, rMaxY);
    if (!canFitFlank && !canFitBelow) {
      return false;
    }

    const origX = m.x;
    const origY = m.y;
    const frameOrigX = this.colStartX[slotOrderIdx]!;
    const frameOrigY = this.colStartY[slotOrderIdx]!;
    const isLargeBoss =
      m.hasEntityAnchor && m.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const avoidOwnEntityBody = m.hasEntityAnchor && m.entityRadius > 0;
    const ownTopClear = avoidOwnEntityBody && !isLargeBoss ? m.entityTopClearancePx : 0;
    const ownBotClear = avoidOwnEntityBody && !isLargeBoss ? m.entityBottomClearancePx : 0;
    const ownBarHalfW = avoidOwnEntityBody && !isLargeBoss ? m.entityBarHalfWidthPx : 0;
    const avoidBossSil = this.isBossSilhouetteSubject(m);

    // 1. If popup center is below corridorMaxY (e.g. spawned below corridor and its top edge merely
    //    grazed corridorMaxY late in its rise), hold cleanly below corridorMaxY without jumping sideways,
    //    unless doing so would push the popup into its own entity body/bars or active Boss silhouette.
    if (Number.isFinite(this.corridorMaxY) && origY >= this.corridorMaxY - 2) {
      const floorY = this.corridorMaxY + halfH + 0.5;
      const dyFloor = floorY - origY;
      const fdxFloor = origX - frameOrigX;
      const fdyFloor = floorY - frameOrigY;
      if (
        floorY <= rMaxY &&
        fdxFloor * fdxFloor + fdyFloor * fdyFloor <= MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6 &&
        !(
          avoidOwnEntityBody &&
          this.overlapsEntityBody(
            origX,
            floorY,
            halfW,
            halfH,
            m.lastTargetX,
            m.lastTargetY,
            m.entityRadius,
            ownTopClear,
            ownBotClear,
            ownBarHalfW,
          )
        ) &&
        !(avoidBossSil && this.overlapsPaddedBossSilhouette(origX, floorY, halfW, halfH)) &&
        !this.overlapsOtherRevealed(activeLen, slotOrderIdx, origX, floorY, m.boxWidth, m.boxHeight, minX, minY)
      ) {
        m.sepOffsetY += dyFloor;
        m.y = floorY;
        return true;
      }
    }

    // 1b. Vertical below-corridor fallback for wide popups (e.g. aggregated crits wider than either
    //     flank) so they push cleanly below corridorMaxY + halfH within [rMinY, rMaxY] ([D3a-corridor]).
    if (!canFitFlank && canFitBelow) {
      return this.tryRelocateSlotBelowCorridor(
        activeLen,
        slotOrderIdx,
        m,
        origX,
        origY,
        halfW,
        halfH,
        hasRect,
        rMinX,
        rMaxX,
        rMinY,
        rMaxY,
        minX,
        minY,
        allowUnboundedWide,
      );
    }

    // 2. Route cleanly onto nearest open flank within MAX_CORRIDOR_EVICT_DIST (zero heap allocations)
    const leftEdge = this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
    const rightEdge = this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX;
    const leftOk = rMinX <= leftEdge;
    const rightOk = rightEdge <= rMaxX;
    const corridorMidX = this.corridorMinX * 0.5 + this.corridorMaxX * 0.5;
    let primIsLeft: boolean;
    if (leftOk && !rightOk) {
      primIsLeft = true;
    } else if (rightOk && !leftOk) {
      primIsLeft = false;
    } else if (origX < corridorMidX - 1e-4) {
      primIsLeft = true;
    } else if (origX > corridorMidX + 1e-4) {
      primIsLeft = false;
    } else {
      primIsLeft = (m.id & 1) === 0;
    }

    const primEdge = primIsLeft ? leftEdge : rightEdge;
    const rawPrimOuter = primIsLeft
      ? hasRect
        ? rMinX
        : leftEdge - 40
      : hasRect
        ? rMaxX
        : rightEdge + 40;
    const altOk = primIsLeft ? rightOk : leftOk;
    const altEdge = primIsLeft ? rightEdge : leftEdge;
    const rawAltOuter = primIsLeft
      ? hasRect
        ? rMaxX
        : rightEdge + 40
      : hasRect
        ? rMinX
        : leftEdge - 40;

    const primEdgeFrameDx = primEdge - frameOrigX;
    const primEdgeInRange = primEdgeFrameDx * primEdgeFrameDx <= MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6;
    const altEdgeFrameDx = altEdge - frameOrigX;
    const altEdgeInRange =
      altOk && altEdgeFrameDx * altEdgeFrameDx <= MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6;

    if (!primEdgeInRange && !altEdgeInRange) {
      return canFitBelow
        ? this.tryRelocateSlotBelowCorridor(
            activeLen,
            slotOrderIdx,
            m,
            origX,
            origY,
            halfW,
            halfH,
            hasRect,
            rMinX,
            rMaxX,
            rMinY,
            rMaxY,
            minX,
            minY,
            false,
          )
        : false;
    }

    // Fast path: direct horizontal projection onto primary flank edge at same Y (1 overlap check)
    const clampedOrigY = hasRect ? clamp(origY, rMinY, rMaxY) : origY;
    let primFastTested = false;
    if (primEdgeInRange) {
      const fastFdy = clampedOrigY - frameOrigY;
      if (
        primEdgeFrameDx * primEdgeFrameDx + fastFdy * fastFdy <= MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6 &&
        !this.overlapsCorridor(primEdge, clampedOrigY, halfW, halfH) &&
        !(
          avoidOwnEntityBody &&
          this.overlapsEntityBody(
            primEdge,
            clampedOrigY,
            halfW,
            halfH,
            m.lastTargetX,
            m.lastTargetY,
            m.entityRadius,
            ownTopClear,
            ownBotClear,
            ownBarHalfW,
          )
        ) &&
        !(avoidBossSil && this.overlapsPaddedBossSilhouette(primEdge, clampedOrigY, halfW, halfH))
      ) {
        primFastTested = true;
        if (
          !this.overlapsOtherRevealed(
            activeLen,
            slotOrderIdx,
            primEdge,
            clampedOrigY,
            m.boxWidth,
            m.boxHeight,
            minX,
            minY,
          )
        ) {
          m.sepOffsetX += primEdge - origX;
          m.sepOffsetY += clampedOrigY - origY;
          m.x = primEdge;
          m.y = clampedOrigY;
          if (isLargeBoss) {
            this.alignDriftAwayFromBoss(m);
          } else {
            if (avoidOwnEntityBody) {
              this.alignDriftAwayFromOwnBody(m);
            }
            if (avoidBossSil) {
              this.alignDriftAwayFromBossSilhouette(m);
            }
          }
          this.alignDriftAwayFromCorridor(m);
          return true;
        }
      }
    }

    // Bounded local vertical band around origY strictly within MAX_CORRIDOR_EVICT_DIST_SQ
    // from frame-start origin, clamping outer-flank candidates along each row's exact circular reach.
    const stepY = Math.max(24, Math.ceil(Math.max(minY, m.boxHeight + OVERLAP_GAP_Y) * 0.65));
    const hasNonBossOuterShoulder = avoidOwnEntityBody && !isLargeBoss;
    const ownBodyHalfX = hasNonBossOuterShoulder
      ? computeNonBossProtectedHalfX(m.entityRadius, ownTopClear, ownBotClear, ownBarHalfW)
      : 0;
    const ownPrimShoulderX = hasNonBossOuterShoulder
      ? primIsLeft
        ? m.lastTargetX - ownBodyHalfX - halfW - 2
        : m.lastTargetX + ownBodyHalfX + halfW + 2
      : 0;
    let bestX = origX;
    let bestY = origY;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let testedMinY = hasRect && clampedOrigY <= rMinY + 1e-4;
    let testedMaxY = hasRect && clampedOrigY >= rMaxY - 1e-4;

    for (let yi = 0; yi < 9; yi += 1) {
      let ty: number;
      if (yi === 0) {
        ty = clampedOrigY;
      } else {
        const mag = ((yi + 1) >> 1) * stepY;
        const rawTy = (yi & 1) === 1 ? origY - mag : origY + mag;
        if (hasRect) {
          if (rawTy <= rMinY + 1e-4) {
            if (testedMinY) {
              continue;
            }
            testedMinY = true;
            ty = rMinY;
          } else if (rawTy >= rMaxY - 1e-4) {
            if (testedMaxY) {
              continue;
            }
            testedMaxY = true;
            ty = rMaxY;
          } else {
            ty = rawTy;
          }
        } else {
          ty = rawTy;
        }
      }
      const fdy = ty - frameOrigY;
      const fdySq = fdy * fdy;
      if (fdySq > MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6) {
        continue;
      }
      const ddy = ty - origY;
      const ddySq = ddy * ddy;
      if (ddySq >= bestDistSq) {
        continue;
      }
      const maxRowDx = Math.sqrt(Math.max(0, MAX_CORRIDOR_EVICT_DIST_SQ - fdySq));
      let rowCxCount = 0;
      let cx0 = 0;
      let cx1 = 0;
      let cx2 = 0;
      let cx3 = 0;
      let cx4 = 0;
      if (primEdgeInRange && Math.abs(primEdgeFrameDx) <= maxRowDx) {
        cx0 = primEdge;
        rowCxCount = 1;
      }
      const rowPrimOuter = primIsLeft
        ? Math.max(rawPrimOuter, frameOrigX - maxRowDx)
        : Math.min(rawPrimOuter, frameOrigX + maxRowDx);
      if (primIsLeft ? rowPrimOuter < primEdge - 4 : rowPrimOuter > primEdge + 4) {
        if (rowCxCount === 0) cx0 = rowPrimOuter;
        else cx1 = rowPrimOuter;
        rowCxCount += 1;
      }
      if (altEdgeInRange && Math.abs(altEdgeFrameDx) <= maxRowDx) {
        if (rowCxCount === 0) cx0 = altEdge;
        else if (rowCxCount === 1) cx1 = altEdge;
        else cx2 = altEdge;
        rowCxCount += 1;
      }
      if (altOk) {
        const rowAltOuter = primIsLeft
          ? Math.min(rawAltOuter, frameOrigX + maxRowDx)
          : Math.max(rawAltOuter, frameOrigX - maxRowDx);
        if (primIsLeft ? rowAltOuter > altEdge + 4 : rowAltOuter < altEdge - 4) {
          if (rowCxCount === 0) cx0 = rowAltOuter;
          else if (rowCxCount === 1) cx1 = rowAltOuter;
          else if (rowCxCount === 2) cx2 = rowAltOuter;
          else cx3 = rowAltOuter;
          rowCxCount += 1;
        }
      }
      if (
        hasNonBossOuterShoulder &&
        ownPrimShoulderX >= rMinX &&
        ownPrimShoulderX <= rMaxX &&
        (primIsLeft ? ownPrimShoulderX <= primEdge + 1e-4 : ownPrimShoulderX >= primEdge - 1e-4) &&
        Math.abs(ownPrimShoulderX - frameOrigX) <= maxRowDx
      ) {
        if (rowCxCount === 0) cx0 = ownPrimShoulderX;
        else if (rowCxCount === 1) cx1 = ownPrimShoulderX;
        else if (rowCxCount === 2) cx2 = ownPrimShoulderX;
        else if (rowCxCount === 3) cx3 = ownPrimShoulderX;
        else cx4 = ownPrimShoulderX;
        rowCxCount += 1;
      }

      for (let ci = 0; ci < rowCxCount; ci += 1) {
        const tx = ci === 0 ? cx0 : ci === 1 ? cx1 : ci === 2 ? cx2 : ci === 3 ? cx3 : cx4;
        if (yi === 0 && primFastTested && tx === primEdge) {
          continue;
        }
        const fdx = tx - frameOrigX;
        if (fdx * fdx + fdySq > MAX_CORRIDOR_EVICT_DIST_SQ + 1e-6) {
          continue;
        }
        const ddx = tx - origX;
        const distSq = ddx * ddx + ddySq;
        if (distSq >= bestDistSq) {
          continue;
        }
        if (this.overlapsCorridor(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          avoidOwnEntityBody &&
          this.overlapsEntityBody(
            tx,
            ty,
            halfW,
            halfH,
            m.lastTargetX,
            m.lastTargetY,
            m.entityRadius,
            ownTopClear,
            ownBotClear,
            ownBarHalfW,
          )
        ) {
          continue;
        }
        if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          !this.overlapsOtherRevealed(
            activeLen,
            slotOrderIdx,
            tx,
            ty,
            m.boxWidth,
            m.boxHeight,
            minX,
            minY,
          )
        ) {
          bestDistSq = distSq;
          bestX = tx;
          bestY = ty;
        }
      }
    }

    if (bestDistSq < Number.POSITIVE_INFINITY) {
      m.sepOffsetX += bestX - origX;
      m.sepOffsetY += bestY - origY;
      m.x = bestX;
      m.y = bestY;
      if (isLargeBoss) {
        this.alignDriftAwayFromBoss(m);
      } else {
        if (avoidOwnEntityBody) {
          this.alignDriftAwayFromOwnBody(m);
        }
        if (avoidBossSil) {
          this.alignDriftAwayFromBossSilhouette(m);
        }
      }
      this.alignDriftAwayFromCorridor(m);
      return true;
    }

    // 3. Post-flank below-corridor fallback: when flanks are saturated or out of range, evacuate
    //    standard/armored popups cleanly below corridorMaxY within MAX_CORRIDOR_EVICT_DIST_SQ ([R31-D1b]).
    if (canFitBelow) {
      return this.tryRelocateSlotBelowCorridor(
        activeLen,
        slotOrderIdx,
        m,
        origX,
        origY,
        halfW,
        halfH,
        hasRect,
        rMinX,
        rMaxX,
        rMinY,
        rMaxY,
        minX,
        minY,
        false,
      );
    }
    return false;
  }

  private tryRelocateSlotOutOfBossSilhouette(
    activeLen: number,
    slotOrderIdx: number,
    minX: number,
    minY: number,
    respectCorridor: boolean,
    allowMultiFrameStep = false,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const m = this.slots[activeIndices[slotOrderIdx]!]!;
    if (!this.isBossSilhouetteSubject(m)) {
      return false;
    }
    const halfW = m.boxWidth * 0.5;
    const halfH = m.boxHeight * 0.5;
    if (!this.overlapsBossSilhouette(m.x, m.y, halfW, halfH)) {
      return false;
    }
    const hasRect = this.colHasRect[slotOrderIdx] === 1;
    const rMinX = hasRect ? this.colMinX[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxX = hasRect ? this.colMaxX[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const rMinY = hasRect ? this.colMinY[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxY = hasRect ? this.colMaxY[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const avoidCorr =
      respectCorridor &&
      this.corridorActive &&
      this.canAvoidCorridor(halfW, halfH, rMinX, rMaxX, rMaxY);

    const origX = m.x;
    const origY = m.y;
    const frameOrigX = this.colStartX[slotOrderIdx]!;
    const frameOrigY = this.colStartY[slotOrderIdx]!;
    // Never bypass MAX_STD_FRAME_DISP for already-visible popups (m.rendered || m.ageMs > 0), even when the
    // Boss silhouette just activated ([R52-BUG-1]). If no clear escape lies within 136px on
    // activation, glide smoothly toward the nearest clear escape across 2 frames instead.
    const enforceDispCap = m.rendered || m.ageMs > 0;
    const maxDisp = MAX_STD_FRAME_DISP;
    const maxDispSq = MAX_STD_FRAME_DISP_SQ;
    const trackUncappedTarget = enforceDispCap && allowMultiFrameStep;

    const clampedOrigX = hasRect ? clamp(origX, rMinX, rMaxX) : origX;
    const clampedOrigY = hasRect ? clamp(origY, rMinY, rMaxY) : origY;
    const bx = this.bossSilhouetteX;
    const by = this.bossSilhouetteY;
    const bossHalfX = this.bossSilhouetteHalfX;
    const leftOutX = bx - bossHalfX - halfW - BOSS_CROWN_CLAMP_PAD_PX;
    const rightOutX = bx + bossHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX;
    const aboveY = by - this.bossSilhouetteTopExtent - halfH - BOSS_CROWN_CLAMP_PAD_PX;
    const belowY = by + this.bossSilhouetteBottomExtent + halfH + BOSS_CROWN_CLAMP_PAD_PX;
    const leftOutOk = rMinX <= leftOutX;
    const rightOutOk = rightOutX <= rMaxX;
    const rawSide: 1 | -1 = origX >= bx ? 1 : -1;
    let prefSide: 1 | -1;
    if (rawSide === -1 && !leftOutOk && rightOutOk) {
      prefSide = 1;
    } else if (rawSide === 1 && !rightOutOk && leftOutOk) {
      prefSide = -1;
    } else {
      prefSide = rawSide;
    }
    const stepX = Math.max(minX, Math.ceil(m.boxWidth + OVERLAP_GAP_X + 2));
    const stepY = Math.max(minY, Math.ceil(m.boxHeight + OVERLAP_GAP_Y + 2));
    const hasOwnEntity = m.hasEntityAnchor && m.entityRadius > 0;
    const ownEx = m.lastTargetX;
    const ownEy = m.lastTargetY;
    const ownEr = m.entityRadius;
    const ownTopClear = ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? m.entityTopClearancePx : 0;
    const ownBotClear = ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? m.entityBottomClearancePx : 0;
    const ownBarHalfW = ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? m.entityBarHalfWidthPx : 0;

    let bestX = origX;
    let bestY = origY;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let fallbackX = origX;
    let fallbackY = origY;
    let fallbackDistSq = Number.POSITIVE_INFINITY;
    let uncappedX = origX;
    let uncappedY = origY;
    let uncappedDistSq = Number.POSITIVE_INFINITY;

    const primFlankX = prefSide === 1 ? rightOutX : leftOutX;
    const oppFlankX = prefSide === 1 ? leftOutX : rightOutX;
    for (let c = 0; c < 23; c += 1) {
      let tx = clampedOrigX;
      let ty = clampedOrigY;
      switch (c) {
        case 0: tx = primFlankX; ty = clampedOrigY; break;
        case 1: tx = primFlankX; ty = clampedOrigY - stepY; break;
        case 2: tx = primFlankX; ty = clampedOrigY + stepY; break;
        case 3: tx = primFlankX; ty = clampedOrigY - stepY * 2; break;
        case 4: tx = primFlankX; ty = clampedOrigY + stepY * 2; break;
        case 5: tx = primFlankX + prefSide * stepX; ty = clampedOrigY; break;
        case 6: tx = primFlankX + prefSide * stepX; ty = clampedOrigY - stepY; break;
        case 7: tx = clampedOrigX; ty = aboveY; break;
        case 8: tx = clampedOrigX + prefSide * stepX; ty = aboveY; break;
        case 9: tx = clampedOrigX - prefSide * stepX; ty = aboveY; break;
        case 10: tx = primFlankX; ty = aboveY; break;
        case 11: tx = oppFlankX; ty = clampedOrigY; break;
        case 12: tx = oppFlankX; ty = clampedOrigY - stepY; break;
        case 13: tx = oppFlankX; ty = clampedOrigY + stepY; break;
        case 14: tx = oppFlankX; ty = clampedOrigY - stepY * 2; break;
        case 15: tx = oppFlankX; ty = clampedOrigY + stepY * 2; break;
        case 16: tx = clampedOrigX; ty = belowY; break;
        case 17: tx = clampedOrigX + prefSide * stepX; ty = belowY; break;
        case 18: tx = clampedOrigX - prefSide * stepX; ty = belowY; break;
        case 19: tx = primFlankX; ty = belowY; break;
        case 20:
          if (leftOutOk && rightOutOk) {
            continue;
          }
          tx = clampedOrigX;
          ty = aboveY - stepY;
          break;
        case 21:
          if (leftOutOk && rightOutOk) {
            continue;
          }
          tx = clampedOrigX;
          ty = belowY + stepY;
          break;
        default:
          tx = this.projectOutsideBossSilhouetteX(clampedOrigX, halfW, rMinX, rMaxX, prefSide);
          ty = clampedOrigY;
          break;
      }
      if (tx < rMinX || tx > rMaxX || ty < rMinY || ty > rMaxY) {
        continue;
      }
      let exceedsDispCap = false;
      if (enforceDispCap) {
        const fdx = tx - frameOrigX;
        const fdy = ty - frameOrigY;
        if (fdx * fdx + fdy * fdy > maxDispSq + 1e-6) {
          if (!trackUncappedTarget) {
            continue;
          }
          exceedsDispCap = true;
        }
      }
      if (avoidCorr && this.overlapsCorridor(tx, ty, halfW, halfH)) {
        continue;
      }
      if (this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
        continue;
      }
      const ddx = tx - origX;
      const ddy = ty - origY;
      const distSq = ddx * ddx + ddy * ddy;
      if (exceedsDispCap) {
        if (distSq >= uncappedDistSq) {
          continue;
        }
        if (
          !this.overlapsOtherRevealed(
            activeLen,
            slotOrderIdx,
            tx,
            ty,
            m.boxWidth,
            m.boxHeight,
            minX,
            minY,
          )
        ) {
          uncappedDistSq = distSq;
          uncappedX = tx;
          uncappedY = ty;
        }
        continue;
      }
      const hitsOwnBody =
        hasOwnEntity &&
        this.overlapsEntityBody(tx, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW);
      if (hitsOwnBody) {
        if (bestDistSq < Number.POSITIVE_INFINITY || distSq >= fallbackDistSq) {
          continue;
        }
      } else if (distSq >= bestDistSq) {
        continue;
      }
      if (
        !this.overlapsOtherRevealed(
          activeLen,
          slotOrderIdx,
          tx,
          ty,
          m.boxWidth,
          m.boxHeight,
          minX,
          minY,
        )
      ) {
        if (hitsOwnBody) {
          fallbackDistSq = distSq;
          fallbackX = tx;
          fallbackY = ty;
        } else {
          bestDistSq = distSq;
          bestX = tx;
          bestY = ty;
        }
      }
    }

    if (bestDistSq === Number.POSITIVE_INFINITY && hasRect) {
      const gridMinX = enforceDispCap ? Math.max(rMinX, frameOrigX - maxDisp) : rMinX;
      const gridMaxX = enforceDispCap ? Math.min(rMaxX, frameOrigX + maxDisp) : rMaxX;
      const gridMinY = enforceDispCap ? Math.max(rMinY, frameOrigY - maxDisp) : rMinY;
      const gridMaxY = enforceDispCap ? Math.min(rMaxY, frameOrigY + maxDisp) : rMaxY;
      if (gridMinX <= gridMaxX && gridMinY <= gridMaxY) {
        const spanX = gridMaxX - gridMinX;
        const spanY = gridMaxY - gridMinY;
        const cols = spanX > 1 ? Math.min(8, Math.max(2, Math.ceil(spanX / 36))) : 0;
        const rows = spanY > 1 ? Math.min(10, Math.max(2, Math.ceil(spanY / 36))) : 0;
        for (let ry = 0; ry <= rows; ry += 1) {
          const ty =
            rows === 0 ? gridMinY : ry === rows ? gridMaxY : gridMinY + (spanY * ry) / rows;
          const fdy = ty - frameOrigY;
          const fdySq = fdy * fdy;
          if (enforceDispCap && fdySq > maxDispSq + 1e-6) {
            continue;
          }
          const ddy = ty - origY;
          const ddySq = ddy * ddy;
          if (ddySq >= bestDistSq) {
            continue;
          }
          for (let cx = 0; cx <= cols; cx += 1) {
            const tx =
              cols === 0 ? gridMinX : cx === cols ? gridMaxX : gridMinX + (spanX * cx) / cols;
            if (enforceDispCap) {
              const fdx = tx - frameOrigX;
              if (fdx * fdx + fdySq > maxDispSq + 1e-6) {
                continue;
              }
            }
            const ddx = tx - origX;
            const distSq = ddx * ddx + ddySq;
            if (
              distSq >= bestDistSq &&
              (bestDistSq < Number.POSITIVE_INFINITY || distSq >= fallbackDistSq)
            ) {
              continue;
            }
            if (avoidCorr && this.overlapsCorridor(tx, ty, halfW, halfH)) {
              continue;
            }
            if (this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              continue;
            }
            const hitsOwnBody =
              hasOwnEntity &&
              this.overlapsEntityBody(tx, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW);
            if (hitsOwnBody) {
              if (bestDistSq < Number.POSITIVE_INFINITY || distSq >= fallbackDistSq) {
                continue;
              }
            } else if (distSq >= bestDistSq) {
              continue;
            }
            if (
              !this.overlapsOtherRevealed(
                activeLen,
                slotOrderIdx,
                tx,
                ty,
                m.boxWidth,
                m.boxHeight,
                minX,
                minY,
              )
            ) {
              if (hitsOwnBody) {
                fallbackDistSq = distSq;
                fallbackX = tx;
                fallbackY = ty;
              } else {
                bestDistSq = distSq;
                bestX = tx;
                bestY = ty;
              }
            }
          }
        }
      }
    }

    const hasClearBest = bestDistSq < Number.POSITIVE_INFINITY;
    if (hasClearBest || fallbackDistSq < Number.POSITIVE_INFINITY) {
      const chosenX = hasClearBest ? bestX : fallbackX;
      const chosenY = hasClearBest ? bestY : fallbackY;
      m.sepOffsetX += chosenX - origX;
      m.sepOffsetY += chosenY - origY;
      m.x = chosenX;
      m.y = chosenY;
      if (hasOwnEntity && hasClearBest) {
        this.alignDriftAwayFromOwnBody(m);
      }
      this.alignDriftAwayFromBossSilhouette(m);
      if (avoidCorr) {
        this.alignDriftAwayFromCorridor(m);
      }
      return true;
    }

    if (trackUncappedTarget) {
      if (uncappedDistSq === Number.POSITIVE_INFINITY && hasRect && rMinX <= rMaxX && rMinY <= rMaxY) {
        const spanX = rMaxX - rMinX;
        const spanY = rMaxY - rMinY;
        const cols = spanX > 1 ? Math.min(8, Math.max(2, Math.ceil(spanX / 36))) : 0;
        const rows = spanY > 1 ? Math.min(10, Math.max(2, Math.ceil(spanY / 36))) : 0;
        for (let ry = 0; ry <= rows; ry += 1) {
          const ty = rows === 0 ? rMinY : ry === rows ? rMaxY : rMinY + (spanY * ry) / rows;
          const ddy = ty - origY;
          const ddySq = ddy * ddy;
          if (ddySq >= uncappedDistSq) {
            continue;
          }
          for (let cx = 0; cx <= cols; cx += 1) {
            const tx = cols === 0 ? rMinX : cx === cols ? rMaxX : rMinX + (spanX * cx) / cols;
            const ddx = tx - origX;
            const distSq = ddx * ddx + ddySq;
            if (distSq >= uncappedDistSq) {
              continue;
            }
            if (avoidCorr && this.overlapsCorridor(tx, ty, halfW, halfH)) {
              continue;
            }
            if (this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              continue;
            }
            if (
              !this.overlapsOtherRevealed(
                activeLen,
                slotOrderIdx,
                tx,
                ty,
                m.boxWidth,
                m.boxHeight,
                minX,
                minY,
              )
            ) {
              uncappedDistSq = distSq;
              uncappedX = tx;
              uncappedY = ty;
            }
          }
        }
      }
      if (uncappedDistSq < Number.POSITIVE_INFINITY) {
        const stepCap = MAX_STD_FRAME_DISP - 4;
        const ox = origX - frameOrigX;
        const oy = origY - frameOrigY;
        const vx = uncappedX - origX;
        const vy = uncappedY - origY;
        const qa = vx * vx + vy * vy;
        const qc = ox * ox + oy * oy - stepCap * stepCap;
        if (qa > 1e-6 && qc < 0) {
          const qb = 2 * (ox * vx + oy * vy);
          const qDisc = qb * qb - 4 * qa * qc;
          const tMax = qDisc > 0 ? Math.min(1, (-qb + Math.sqrt(qDisc)) / (2 * qa)) : 0;
          if (tMax > 1e-4) {
            for (let si = 0; si < 5; si += 1) {
              const t = tMax * (1 - si * 0.15);
              const sx = origX + vx * t;
              const sy = origY + vy * t;
              if (sx < rMinX || sx > rMaxX || sy < rMinY || sy > rMaxY) {
                continue;
              }
              const sfdx = sx - frameOrigX;
              const sfdy = sy - frameOrigY;
              if (sfdx * sfdx + sfdy * sfdy > maxDispSq + 1e-6) {
                continue;
              }
              if (avoidCorr && this.overlapsCorridor(sx, sy, halfW, halfH)) {
                continue;
              }
              const remDx = uncappedX - sx;
              const remDy = uncappedY - sy;
              if (remDx * remDx + remDy * remDy >= qa - 1) {
                continue;
              }
              if (
                !this.overlapsOtherRevealed(
                  activeLen,
                  slotOrderIdx,
                  sx,
                  sy,
                  m.boxWidth,
                  m.boxHeight,
                  minX,
                  minY,
                )
              ) {
                m.sepOffsetX += sx - origX;
                m.sepOffsetY += sy - origY;
                m.x = sx;
                m.y = sy;
                this.alignDriftAwayFromBossSilhouette(m);
                if (avoidCorr) {
                  this.alignDriftAwayFromCorridor(m);
                }
                return true;
              }
            }
          }
        }
      }
    }
    return false;
  }

  private evictSlotsFromNonBossFlippedBars(
    activeLen: number,
    minX: number,
    minY: number,
    respectCorridor: boolean,
  ): void {
    if (this.nonBossFlippedBarCount === 0) {
      return;
    }
    const activeIndices = this.activeIndicesScratch;
    const barBackoff = this.nonBossFlippedBarBackoffFrames;
    const maxY = this.nonBossFlippedBarMaxY;
    let evictFails = 0;
    const maxEvictFails = 6;
    for (let k = 0; k < activeLen && evictFails < maxEvictFails; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (barBackoff[slotIdx]! > 0) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      const halfH = slot.boxHeight * 0.5;
      if (slot.y - halfH > maxY) {
        continue;
      }
      const halfW = slot.boxWidth * 0.5;
      if (!this.overlapsNonBossFlippedBar(slot.x, slot.y, halfW, halfH)) {
        continue;
      }
      if (
        this.tryRelocateSlotOutOfNonBossFlippedBars(
          activeLen,
          k,
          minX,
          minY,
          respectCorridor,
        )
      ) {
        this.relocatedThisFrame[slotIdx] = 1;
        this.snapshotDirty = true;
      } else {
        barBackoff[slotIdx] = 12;
        evictFails += 1;
      }
    }
  }

  private tryRelocateSlotOutOfNonBossFlippedBars(
    activeLen: number,
    slotOrderIdx: number,
    minX: number,
    minY: number,
    respectCorridor: boolean,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const m = this.slots[activeIndices[slotOrderIdx]!]!;
    const halfW = m.boxWidth * 0.5;
    const halfH = m.boxHeight * 0.5;
    const barIdx = this.findOverlappingNonBossFlippedBarIndex(m.x, m.y, halfW, halfH);
    if (barIdx < 0) {
      return false;
    }

    const hasRect = this.colHasRect[slotOrderIdx] === 1;
    const rMinX = hasRect ? this.colMinX[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxX = hasRect ? this.colMaxX[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const rMinY = hasRect ? this.colMinY[slotOrderIdx]! : Number.NEGATIVE_INFINITY;
    const rMaxY = hasRect ? this.colMaxY[slotOrderIdx]! : Number.POSITIVE_INFINITY;
    const avoidCorr =
      respectCorridor &&
      this.corridorActive &&
      this.canAvoidCorridor(halfW, halfH, rMinX, rMaxX, rMaxY);
    const avoidBossSil = this.isBossSilhouetteSubject(m);

    const origX = m.x;
    const origY = m.y;
    const frameOrigX = this.colStartX[slotOrderIdx]!;
    const frameOrigY = this.colStartY[slotOrderIdx]!;
    // Strictly enforce MAX_STD_FRAME_DISP for already-visible popups (including hitstop rendered && ageMs === 0).
    const enforceDispCap = m.rendered || m.ageMs > 0;
    const maxDisp = MAX_STD_FRAME_DISP;
    const maxDispSq = MAX_STD_FRAME_DISP_SQ;

    const clampedOrigX = hasRect ? clamp(origX, rMinX, rMaxX) : origX;
    const clampedOrigY = hasRect ? clamp(origY, rMinY, rMaxY) : origY;
    const barBase = barIdx * 4;
    const bMinX = this.nonBossFlippedBarRects[barBase]!;
    const bMaxX = this.nonBossFlippedBarRects[barBase + 1]!;
    const bMinY = this.nonBossFlippedBarRects[barBase + 2]!;
    const bMaxY = this.nonBossFlippedBarRects[barBase + 3]!;
    const pad = NON_BOSS_BAR_CLEAR_GAP_Y;
    const leftOutX = bMinX - halfW - pad;
    const rightOutX = bMaxX + halfW + pad;
    const belowY = bMaxY + halfH + pad;
    const belowAllY = this.nonBossFlippedBarMaxY + halfH + pad;
    const aboveY = bMinY - halfH - pad;
    const leftOutOk = rMinX <= leftOutX;
    const rightOutOk = rightOutX <= rMaxX;
    const barMidX = (bMinX + bMaxX) * 0.5;
    const rawSide: 1 | -1 = origX >= barMidX ? 1 : -1;
    let prefSide: 1 | -1;
    if (rawSide === -1 && !leftOutOk && rightOutOk) {
      prefSide = 1;
    } else if (rawSide === 1 && !rightOutOk && leftOutOk) {
      prefSide = -1;
    } else {
      prefSide = rawSide;
    }
    const primFlankX = prefSide === 1 ? rightOutX : leftOutX;
    const oppFlankX = prefSide === 1 ? leftOutX : rightOutX;
    const stepX = Math.max(minX, Math.ceil(m.boxWidth + OVERLAP_GAP_X + 2));
    const stepY = Math.max(minY, Math.ceil(m.boxHeight + OVERLAP_GAP_Y + 2));

    const hasOwnEntity = m.hasEntityAnchor && m.entityRadius > 0;
    const ownEx = m.lastTargetX;
    const ownEy = m.lastTargetY;
    const ownEr = m.entityRadius;
    const ownIsLargeBoss = ownEr >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const ownTopClear = ownIsLargeBoss ? 0 : m.entityTopClearancePx;
    const ownBotClear = ownIsLargeBoss ? 0 : m.entityBottomClearancePx;
    const ownBarHalfW = ownIsLargeBoss ? 0 : m.entityBarHalfWidthPx;
    const requireOwnClear =
      hasOwnEntity &&
      !this.overlapsEntityBody(
        origX,
        origY,
        halfW,
        halfH,
        ownEx,
        ownEy,
        ownEr,
        ownTopClear,
        ownBotClear,
        ownBarHalfW,
      );

    let bestX = origX;
    let bestY = origY;
    let bestDistSq = Number.POSITIVE_INFINITY;

    for (let c = 0; c < 18; c += 1) {
      let tx = clampedOrigX;
      let ty = clampedOrigY;
      switch (c) {
        case 0: tx = clampedOrigX; ty = belowY; break;
        case 1: tx = primFlankX; ty = clampedOrigY; break;
        case 2: tx = oppFlankX; ty = clampedOrigY; break;
        case 3: tx = clampedOrigX; ty = belowAllY; break;
        case 4: tx = primFlankX; ty = belowY; break;
        case 5: tx = oppFlankX; ty = belowY; break;
        case 6: tx = primFlankX; ty = belowAllY; break;
        case 7: tx = oppFlankX; ty = belowAllY; break;
        case 8: tx = clampedOrigX; ty = belowY + stepY; break;
        case 9: tx = primFlankX + prefSide * stepX; ty = clampedOrigY; break;
        case 10: tx = oppFlankX - prefSide * stepX; ty = clampedOrigY; break;
        case 11: tx = primFlankX + prefSide * stepX; ty = belowY; break;
        case 12: tx = oppFlankX - prefSide * stepX; ty = belowY; break;
        case 13: tx = clampedOrigX + prefSide * stepX; ty = belowAllY; break;
        case 14: tx = clampedOrigX - prefSide * stepX; ty = belowAllY; break;
        case 15: tx = clampedOrigX; ty = aboveY; break;
        case 16: tx = clampedOrigX; ty = belowAllY + stepY; break;
        default: tx = clampedOrigX; ty = belowAllY + stepY * 2; break;
      }
      if (tx < rMinX || tx > rMaxX || ty < rMinY || ty > rMaxY) {
        continue;
      }
      if (enforceDispCap) {
        const fdx = tx - frameOrigX;
        const fdy = ty - frameOrigY;
        if (fdx * fdx + fdy * fdy > maxDispSq + 1e-6) {
          continue;
        }
      }
      const ddx = tx - origX;
      const ddy = ty - origY;
      const distSq = ddx * ddx + ddy * ddy;
      if (distSq >= bestDistSq) {
        continue;
      }
      if (avoidCorr && this.overlapsCorridor(tx, ty, halfW, halfH)) {
        continue;
      }
      if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
        continue;
      }
      if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
        continue;
      }
      if (
        requireOwnClear &&
        this.overlapsEntityBody(
          tx,
          ty,
          halfW,
          halfH,
          ownEx,
          ownEy,
          ownEr,
          ownTopClear,
          ownBotClear,
          ownBarHalfW,
        )
      ) {
        continue;
      }
      if (
        !this.overlapsOtherRevealed(
          activeLen,
          slotOrderIdx,
          tx,
          ty,
          m.boxWidth,
          m.boxHeight,
          minX,
          minY,
        )
      ) {
        bestDistSq = distSq;
        bestX = tx;
        bestY = ty;
      }
    }

    if (bestDistSq === Number.POSITIVE_INFINITY && hasRect) {
      const gridMinX = enforceDispCap ? Math.max(rMinX, frameOrigX - maxDisp) : rMinX;
      const gridMaxX = enforceDispCap ? Math.min(rMaxX, frameOrigX + maxDisp) : rMaxX;
      const gridMinY = enforceDispCap ? Math.max(rMinY, frameOrigY - maxDisp) : rMinY;
      const gridMaxY = enforceDispCap ? Math.min(rMaxY, frameOrigY + maxDisp) : rMaxY;
      if (gridMinX <= gridMaxX && gridMinY <= gridMaxY) {
        const spanX = gridMaxX - gridMinX;
        const spanY = gridMaxY - gridMinY;
        const cols = spanX > 1 ? Math.min(8, Math.max(2, Math.ceil(spanX / 32))) : 0;
        const rows = spanY > 1 ? Math.min(8, Math.max(2, Math.ceil(spanY / 32))) : 0;
        for (let ry = 0; ry <= rows; ry += 1) {
          const ty =
            rows === 0 ? gridMinY : ry === rows ? gridMaxY : gridMinY + (spanY * ry) / rows;
          const fdy = ty - frameOrigY;
          const fdySq = fdy * fdy;
          if (enforceDispCap && fdySq > maxDispSq + 1e-6) {
            continue;
          }
          const ddy = ty - origY;
          const ddySq = ddy * ddy;
          if (ddySq >= bestDistSq) {
            continue;
          }
          for (let cx = 0; cx <= cols; cx += 1) {
            const tx =
              cols === 0 ? gridMinX : cx === cols ? gridMaxX : gridMinX + (spanX * cx) / cols;
            if (enforceDispCap) {
              const fdx = tx - frameOrigX;
              if (fdx * fdx + fdySq > maxDispSq + 1e-6) {
                continue;
              }
            }
            const ddx = tx - origX;
            const distSq = ddx * ddx + ddySq;
            if (distSq >= bestDistSq) {
              continue;
            }
            if (avoidCorr && this.overlapsCorridor(tx, ty, halfW, halfH)) {
              continue;
            }
            if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              continue;
            }
            if (this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
              continue;
            }
            if (
              requireOwnClear &&
              this.overlapsEntityBody(
                tx,
                ty,
                halfW,
                halfH,
                ownEx,
                ownEy,
                ownEr,
                ownTopClear,
                ownBotClear,
                ownBarHalfW,
              )
            ) {
              continue;
            }
            if (
              !this.overlapsOtherRevealed(
                activeLen,
                slotOrderIdx,
                tx,
                ty,
                m.boxWidth,
                m.boxHeight,
                minX,
                minY,
              )
            ) {
              bestDistSq = distSq;
              bestX = tx;
              bestY = ty;
            }
          }
        }
      }
    }

    if (bestDistSq < Number.POSITIVE_INFINITY) {
      m.sepOffsetX += bestX - origX;
      m.sepOffsetY += bestY - origY;
      m.x = bestX;
      m.y = bestY;
      if (m.driftVx !== 0 && bestY + halfH > bMinY && bestY - halfH < bMaxY) {
        if ((bestX <= bMinX - halfW && m.driftVx > 0) || (bestX >= bMaxX + halfW && m.driftVx < 0)) {
          const progress = m.lifetimeMs > 0 ? clamp01(m.ageMs / m.lifetimeMs) : 0;
          const easedRise = 1 - Math.pow(1 - progress, 4);
          const factor = (m.lifetimeMs / 1000) * 0.45 * easedRise;
          const prevDrift = m.driftVx * factor;
          m.driftVx = -m.driftVx;
          m.sepOffsetX += prevDrift - m.driftVx * factor;
        }
      }
      if (hasOwnEntity) {
        if (ownIsLargeBoss) {
          this.alignDriftAwayFromBoss(m);
        } else {
          this.alignDriftAwayFromOwnBody(m);
        }
      }
      if (avoidBossSil) {
        this.alignDriftAwayFromBossSilhouette(m);
      }
      if (avoidCorr) {
        this.alignDriftAwayFromCorridor(m);
      }
      return true;
    }

    return false;
  }

  private countRevealedOverlaps(activeLen: number, minX: number, minY: number): number {
    const activeIndices = this.activeIndicesScratch;
    let overlaps = 0;
    for (let ai = 0; ai < activeLen; ai += 1) {
      const a = this.slots[activeIndices[ai]!]!;
      const aBoxW = a.boxWidth;
      const aBoxH = a.boxHeight;
      for (let bi = ai + 1; bi < activeLen; bi += 1) {
        const b = this.slots[activeIndices[bi]!]!;
        const rawReqX = (aBoxW + b.boxWidth) * 0.5 + OVERLAP_GAP_X;
        const reqX = minX > rawReqX ? minX : rawReqX;
        const dx = b.x - a.x;
        if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
          continue;
        }
        const rawReqY = (aBoxH + b.boxHeight) * 0.5 + OVERLAP_GAP_Y;
        const reqY = minY > rawReqY ? minY : rawReqY;
        const dy = b.y - a.y;
        if ((dy < 0 ? -dy : dy) < reqY - 1e-4) {
          overlaps += 1;
        }
      }
    }
    return overlaps;
  }

  private hasAnyRevealedOverlap(activeLen: number, minX: number, minY: number): boolean {
    const activeIndices = this.activeIndicesScratch;
    for (let ai = 0; ai < activeLen; ai += 1) {
      const a = this.slots[activeIndices[ai]!]!;
      const aBoxW = a.boxWidth;
      const aBoxH = a.boxHeight;
      for (let bi = ai + 1; bi < activeLen; bi += 1) {
        const b = this.slots[activeIndices[bi]!]!;
        const rawReqX = (aBoxW + b.boxWidth) * 0.5 + OVERLAP_GAP_X;
        const reqX = minX > rawReqX ? minX : rawReqX;
        const dx = b.x - a.x;
        if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
          continue;
        }
        const rawReqY = (aBoxH + b.boxHeight) * 0.5 + OVERLAP_GAP_Y;
        const reqY = minY > rawReqY ? minY : rawReqY;
        const dy = b.y - a.y;
        if ((dy < 0 ? -dy : dy) < reqY - 1e-4) {
          return true;
        }
      }
    }
    return false;
  }

  private applyCorridorBoundsToRect(
    slot: DamageNumberSlot,
    hasBaseRect: boolean,
    baseMinX: number,
    baseMaxX: number,
    baseMinY: number,
    baseMaxY: number,
    out: MutableSafeRect,
  ): SafeRect | null {
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const effMinX = hasBaseRect ? baseMinX : Number.NEGATIVE_INFINITY;
    const effMaxX = hasBaseRect ? baseMaxX : Number.POSITIVE_INFINITY;
    const effMinY = hasBaseRect ? baseMinY : Number.NEGATIVE_INFINITY;
    const effMaxY = hasBaseRect ? baseMaxY : Number.POSITIVE_INFINITY;

    let minX = effMinX;
    let maxX = effMaxX;
    let minY = effMinY;
    const maxY = effMaxY;
    let constrained = hasBaseRect;

    if (this.corridorActive) {
      const canFitFlank = this.canFitOutsideCorridor(halfW, effMinX, effMaxX);
      if (canFitFlank && slot.y - halfH < this.corridorMaxY) {
        const leftEdge = this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
        const rightEdge = this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX;
        if (slot.x + halfW <= this.corridorMinX + 1e-4 && effMinX <= leftEdge) {
          maxX = leftEdge < maxX ? leftEdge : maxX;
          constrained = true;
        } else if (slot.x - halfW >= this.corridorMaxX - 1e-4 && rightEdge <= effMaxX) {
          minX = rightEdge > minX ? rightEdge : minX;
          constrained = true;
        }
      } else if (
        (canFitFlank || this.canFitBelowCorridor(halfH, effMaxY)) &&
        slot.y - halfH >= this.corridorMaxY - 1e-4 &&
        Number.isFinite(this.corridorMaxY) &&
        slot.x + halfW > this.corridorMinX &&
        slot.x - halfW < this.corridorMaxX
      ) {
        const floorY = Math.min(effMaxY, this.corridorMaxY + halfH + 0.5);
        if (this.canFitBelowCorridor(halfH, effMaxY)) {
          minY = floorY > minY ? floorY : minY;
          constrained = true;
        }
      }
    }

    if (!constrained) {
      return null;
    }
    out.minX = minX;
    out.maxX = maxX;
    out.minY = minY;
    out.maxY = maxY;
    return out;
  }

  private applyBossCrownBoundsToRect(
    slot: DamageNumberSlot,
    baseRect: SafeRect | null,
    out: MutableSafeRect,
  ): SafeRect | null {
    if (!slot.hasEntityAnchor || slot.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
      return baseRect;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const ex = slot.lastTargetX;
    const ey = slot.lastTargetY;
    const er = slot.entityRadius;
    const bossHalfX = halfW + er * BOSS_CROWN_WIDTH_RATIO;
    const bossLeftX = ex - bossHalfX;
    const bossRightX = ex + bossHalfX;
    const bossTopY = ey - er - halfH;
    const bossBotY = ey + er * ENTITY_BODY_CORE_RATIO + halfH;
    const paddedLeftX = bossLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bossRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bossTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bossBotY + BOSS_CROWN_CLAMP_PAD_PX;

    let minX = baseRect ? baseRect.minX : Number.NEGATIVE_INFINITY;
    let maxX = baseRect ? baseRect.maxX : Number.POSITIVE_INFINITY;
    let minY = baseRect ? baseRect.minY : Number.NEGATIVE_INFINITY;
    let maxY = baseRect ? baseRect.maxY : Number.POSITIVE_INFINITY;
    let constrained = baseRect !== null;

    const dx = slot.x - ex;
    const absDx = dx < 0 ? -dx : dx;
    const clearX = absDx - bossHalfX;
    const isTop = slot.y < ey;
    const clearY = isTop ? bossTopY - slot.y : slot.y - bossBotY;
    const isRight = dx >= 0;
    const xClear = clearX >= BOSS_CROWN_CLAMP_PAD_PX;
    const yClear = clearY >= BOSS_CROWN_CLAMP_PAD_PX;

    let constrainX = false;
    let constrainY = false;
    if (xClear && !yClear) {
      // Left/right flank strip (including the 0.5px vertical corner collar where clearY < pad):
      // hold X strictly >= bossHalfX + pad so neither flank nor corner X-pushes enter B_pad.
      constrainX = true;
    } else if (yClear && !xClear) {
      // Top/bottom slab (including the 0.5px horizontal corner collar where clearX < pad):
      // hold Y strictly outside [paddedTopY, paddedBotY] so neither band nor corner Y-pushes enter B_pad.
      constrainY = true;
    } else if (!xClear && !yClear) {
      // Inside the 0.5px boundary collar or exact corner-vertex bevel outside B (within 1e-4):
      // push outward to >= pad on every side that is already on/outside B (never trapping slots
      // that are already strictly deep inside B).
      if (clearX >= -1e-4) {
        constrainX = true;
      }
      if (clearY >= -1e-4) {
        constrainY = true;
      }
    }
    // Fallback if baseRect makes the primary corner axis infeasible while the orthogonal axis is clear
    const canConstrainX = isRight ? bossRightX <= maxX : minX <= bossLeftX;
    const canConstrainY = isTop ? minY <= bossTopY : bossBotY <= maxY;
    if (constrainX && !canConstrainX && clearY >= -1e-4) {
      constrainY = true;
    } else if (constrainY && !canConstrainY && clearX >= -1e-4) {
      constrainX = true;
    }
    // Note: when xClear && yClear (strictly >= pad outside on BOTH axes), any single 1D separation
    // step preserves >= pad on the orthogonal axis and immediately enters the flank/slab constraint
    // on the next step — keeping both open half-planes unobstructed during dense saturation.

    if (constrainX && canConstrainX) {
      if (isRight) {
        const wallX = paddedRightX <= maxX ? paddedRightX : maxX;
        if (wallX > minX) {
          minX = wallX;
          constrained = true;
        }
      } else {
        const wallX = paddedLeftX >= minX ? paddedLeftX : minX;
        if (wallX < maxX) {
          maxX = wallX;
          constrained = true;
        }
      }
    }
    if (constrainY && canConstrainY) {
      if (isTop) {
        const wallY = paddedTopY >= minY ? paddedTopY : minY;
        if (wallY < maxY) {
          maxY = wallY;
          constrained = true;
        }
      } else {
        const wallY = paddedBotY <= maxY ? paddedBotY : maxY;
        if (wallY > minY) {
          minY = wallY;
          constrained = true;
        }
      }
    }

    if (!constrained) {
      return null;
    }
    out.minX = minX;
    out.maxX = maxX;
    out.minY = minY;
    out.maxY = maxY;
    return out;
  }

  private holdSlotOutsideBossCrown(
    slot: DamageNumberSlot,
    prevX: number,
    prevY: number,
    prevTargetX: number,
    prevTargetY: number,
    rect: SafeRect | null,
    allowEscape = false,
    originX = prevX,
    originY = prevY,
  ): void {
    if (!slot.hasEntityAnchor || slot.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const ex = slot.lastTargetX;
    const ey = slot.lastTargetY;
    const er = slot.entityRadius;
    const bossHalfX = halfW + er * BOSS_CROWN_WIDTH_RATIO;
    const bossLeftX = ex - bossHalfX;
    const bossRightX = ex + bossHalfX;
    const bossTopY = ey - er - halfH;
    const bossBotY = ey + er * ENTITY_BODY_CORE_RATIO + halfH;
    const paddedLeftX = bossLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bossRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bossTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bossBotY + BOSS_CROWN_CLAMP_PAD_PX;

    const dx = slot.x - ex;
    const absDx = dx < 0 ? -dx : dx;
    const entersPaddedBossCrown =
      absDx < bossHalfX + BOSS_CROWN_CLAMP_PAD_PX &&
      slot.y > paddedTopY &&
      slot.y < paddedBotY;
    if (
      !entersPaddedBossCrown &&
      !this.overlapsEntityBody(slot.x, slot.y, halfW, halfH, ex, ey, er)
    ) {
      return;
    }

    const prevBossLeftX = prevTargetX - bossHalfX;
    const prevBossRightX = prevTargetX + bossHalfX;
    const prevBossTopY = prevTargetY - er - halfH;
    const prevBossBotY = prevTargetY + er * ENTITY_BODY_CORE_RATIO + halfH;

    const wasTop = prevY <= prevBossTopY + 1e-4 && (!rect || rect.minY <= bossTopY);
    const wasBot = prevY >= prevBossBotY - 1e-4 && (!rect || bossBotY <= rect.maxY);
    const wasRight = prevX >= prevBossRightX - 1e-4 && (!rect || bossRightX <= rect.maxX);
    const wasLeft = prevX <= prevBossLeftX + 1e-4 && (!rect || rect.minX <= bossLeftX);

    const bossMoveDx = ex - prevTargetX;
    const bossMoveDy = ey - prevTargetY;
    const bossTeleported =
      allowEscape &&
      ((bossMoveDx < 0 ? -bossMoveDx : bossMoveDx) > BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX ||
        (bossMoveDy < 0 ? -bossMoveDy : bossMoveDy) > BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX);

    const hasYHold = wasTop || wasBot;
    const hasXHold = wasRight || wasLeft;
    let holdAxisY = hasYHold && !hasXHold;
    if (hasYHold && hasXHold) {
      const prevClearY = wasTop ? prevBossTopY - prevY : prevY - prevBossBotY;
      const prevClearX = wasRight ? prevX - prevBossRightX : prevBossLeftX - prevX;
      holdAxisY = prevClearY > prevClearX;
    }

    let candX = slot.x;
    let candY = slot.y;
    if (!bossTeleported) {
      if (holdAxisY) {
        if (wasTop) {
          const heldY = rect ? Math.max(rect.minY, paddedTopY) : paddedTopY;
          if (candY > heldY) {
            candY = heldY;
          }
        } else {
          const heldY = rect ? Math.min(rect.maxY, paddedBotY) : paddedBotY;
          if (candY < heldY) {
            candY = heldY;
          }
        }
      } else if (wasRight) {
        let heldX = rect ? Math.min(rect.maxX, paddedRightX) : paddedRightX;
        if (
          this.corridorActive &&
          slot.y - halfH < this.corridorMaxY &&
          prevX + halfW <= this.corridorMinX + 1e-4 &&
          heldX + halfW > this.corridorMinX
        ) {
          const corrCap = this.corridorMinX - halfW;
          if (corrCap >= bossRightX) {
            heldX = Math.min(heldX, corrCap);
          }
        }
        if (candX < heldX) {
          candX = heldX;
        }
      } else if (wasLeft) {
        let heldX = rect ? Math.max(rect.minX, paddedLeftX) : paddedLeftX;
        if (
          this.corridorActive &&
          slot.y - halfH < this.corridorMaxY &&
          prevX - halfW >= this.corridorMaxX - 1e-4 &&
          heldX - halfW < this.corridorMaxX
        ) {
          const corrCap = this.corridorMaxX + halfW;
          if (corrCap <= bossLeftX) {
            heldX = Math.max(heldX, corrCap);
          }
        }
        if (candX > heldX) {
          candX = heldX;
        }
      }
    }

    const primDx = candX - originX;
    const primDy = candY - originY;
    if (
      (candX !== slot.x || candY !== slot.y) &&
      primDx * primDx + primDy * primDy <= MAX_STD_FRAME_DISP_SQ
    ) {
      slot.x = candX;
      slot.y = candY;
    }

    // Escape fallback if primary side was blocked by road bounds or Boss teleported/surged > 24px
    // so an advancing/pushed Boss never buries an already-clear popup while respecting <= MAX_STD_FRAME_DISP jump cap
    // and corridor-saturation parity (never fighting prior saturation relaxation or stationary update() ticks).
    if (
      allowEscape &&
      (prevTargetX !== ex || prevTargetY !== ey) &&
      !this.overlapsEntityBody(prevX, prevY, halfW, halfH, prevTargetX, prevTargetY, er) &&
      this.overlapsEntityBody(slot.x, slot.y, halfW, halfH, ex, ey, er)
    ) {
      const wasInCorridor =
        this.corridorActive && this.overlapsCorridor(prevX, prevY, halfW, halfH);
      const avoidCorr =
        this.corridorActive &&
        !wasInCorridor &&
        this.canAvoidCorridor(
          halfW,
          halfH,
          rect ? rect.minX : Number.NEGATIVE_INFINITY,
          rect ? rect.maxX : Number.POSITIVE_INFINITY,
          rect ? rect.maxY : Number.POSITIVE_INFINITY,
        );
      let bestX = slot.x;
      let bestY = slot.y;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let side = 0; side < 4; side += 1) {
        let cx = slot.x;
        let cy = slot.y;
        switch (side) {
          case 0:
            cy = rect ? clamp(paddedTopY, rect.minY, rect.maxY) : paddedTopY;
            break;
          case 1:
            cy = rect ? clamp(paddedBotY, rect.minY, rect.maxY) : paddedBotY;
            break;
          case 2:
            cx = rect ? clamp(paddedLeftX, rect.minX, rect.maxX) : paddedLeftX;
            break;
          default:
            cx = rect ? clamp(paddedRightX, rect.minX, rect.maxX) : paddedRightX;
            break;
        }
        if (this.overlapsEntityBody(cx, cy, halfW, halfH, ex, ey, er)) {
          continue;
        }
        if (avoidCorr && this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        if (wasInCorridor && !this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        const jdx = cx - originX;
        const jdy = cy - originY;
        const distSq = jdx * jdx + jdy * jdy;
        if (distSq <= MAX_STD_FRAME_DISP_SQ && distSq < bestDistSq) {
          bestDistSq = distSq;
          bestX = cx;
          bestY = cy;
        }
      }
      if (bestDistSq < Number.POSITIVE_INFINITY) {
        slot.x = bestX;
        slot.y = bestY;
      }
    }
  }

  private applyOwnBodyBoundsToRect(
    slot: DamageNumberSlot,
    baseRect: SafeRect | null,
    out: MutableSafeRect,
  ): SafeRect | null {
    if (
      !slot.hasEntityAnchor ||
      slot.entityRadius <= 0 ||
      slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX
    ) {
      return baseRect;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const ex = slot.lastTargetX;
    const ey = slot.lastTargetY;
    const er = slot.entityRadius;
    const topClear = slot.entityTopClearancePx;
    const botClear = slot.entityBottomClearancePx;
    const barHalfW = slot.entityBarHalfWidthPx;
    const bodyHalfX = halfW + computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
    const bodyTopHalfY =
      halfH + er + (topClear > NON_BOSS_HULL_RIM_PAD_PX ? topClear : NON_BOSS_HULL_RIM_PAD_PX);
    const bodyBotHalfY =
      halfH + er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
    const dx = slot.x - ex;
    const absDx = dx < 0 ? -dx : dx;
    const bodyLeftX = ex - bodyHalfX;
    const bodyRightX = ex + bodyHalfX;
    const bodyTopY = ey - bodyTopHalfY;
    const bodyBotY = ey + bodyBotHalfY;
    const clearX = absDx - bodyHalfX;
    const topClearDist = bodyTopY - slot.y;
    const botClearDist = slot.y - bodyBotY;
    const isTop =
      topClear === 0 && botClear === 0 ? slot.y - ey < 0 : topClearDist >= botClearDist;
    const clearY = isTop ? topClearDist : botClearDist;
    const xClear = clearX >= BOSS_CROWN_CLAMP_PAD_PX;
    const yClear = clearY >= BOSS_CROWN_CLAMP_PAD_PX;
    if (xClear && yClear) {
      return baseRect;
    }

    const paddedLeftX = bodyLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bodyRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bodyTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bodyBotY + BOSS_CROWN_CLAMP_PAD_PX;

    let minX = baseRect ? baseRect.minX : Number.NEGATIVE_INFINITY;
    let maxX = baseRect ? baseRect.maxX : Number.POSITIVE_INFINITY;
    let minY = baseRect ? baseRect.minY : Number.NEGATIVE_INFINITY;
    let maxY = baseRect ? baseRect.maxY : Number.POSITIVE_INFINITY;
    let constrained = baseRect !== null;

    const isRight = dx >= 0;

    let constrainX = false;
    let constrainY = false;
    if (xClear && !yClear) {
      constrainX = true;
    } else if (yClear && !xClear) {
      constrainY = true;
    } else if (!xClear && !yClear) {
      if (clearX >= -1e-4) {
        constrainX = true;
      }
      if (clearY >= -1e-4) {
        constrainY = true;
      }
    }

    const canConstrainX = isRight ? bodyRightX <= maxX : minX <= bodyLeftX;
    const canConstrainY = isTop ? minY <= bodyTopY : bodyBotY <= maxY;
    if (constrainX && !canConstrainX && clearY >= -1e-4) {
      constrainY = true;
    } else if (constrainY && !canConstrainY && clearX >= -1e-4) {
      constrainX = true;
    }

    if (constrainX && canConstrainX) {
      if (isRight) {
        const wallX = paddedRightX <= maxX ? paddedRightX : maxX;
        if (wallX > minX) {
          minX = wallX;
          constrained = true;
        }
      } else {
        const wallX = paddedLeftX >= minX ? paddedLeftX : minX;
        if (wallX < maxX) {
          maxX = wallX;
          constrained = true;
        }
      }
    }
    if (constrainY && canConstrainY) {
      if (isTop) {
        const wallY = paddedTopY >= minY ? paddedTopY : minY;
        if (wallY < maxY) {
          maxY = wallY;
          constrained = true;
        }
      } else {
        const wallY = paddedBotY <= maxY ? paddedBotY : maxY;
        if (wallY > minY) {
          minY = wallY;
          constrained = true;
        }
      }
    }

    if (!constrained) {
      return null;
    }
    out.minX = minX;
    out.maxX = maxX;
    out.minY = minY;
    out.maxY = maxY;
    return out;
  }

  private holdSlotOutsideOwnBody(
    slot: DamageNumberSlot,
    prevX: number,
    prevY: number,
    prevTargetX: number,
    prevTargetY: number,
    rect: SafeRect | null,
    allowEscape = false,
    prevTopClear = slot.entityTopClearancePx,
    prevBotClear = slot.entityBottomClearancePx,
    prevBarHalfW = slot.entityBarHalfWidthPx,
    originX = prevX,
    originY = prevY,
  ): void {
    if (
      !slot.hasEntityAnchor ||
      slot.entityRadius <= 0 ||
      slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX
    ) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const ex = slot.lastTargetX;
    const ey = slot.lastTargetY;
    const er = slot.entityRadius;
    const topClear = slot.entityTopClearancePx;
    const botClear = slot.entityBottomClearancePx;
    const barHalfW = slot.entityBarHalfWidthPx;
    const bodyHalfX = halfW + computeNonBossProtectedHalfX(er, topClear, botClear, barHalfW);
    const bodyTopHalfY =
      halfH + er + (topClear > NON_BOSS_HULL_RIM_PAD_PX ? topClear : NON_BOSS_HULL_RIM_PAD_PX);
    const bodyBotHalfY =
      halfH + er + (botClear > NON_BOSS_HULL_RIM_PAD_PX ? botClear : NON_BOSS_HULL_RIM_PAD_PX);
    const dx = slot.x - ex;
    const absDx = dx < 0 ? -dx : dx;
    if (absDx >= bodyHalfX + BOSS_CROWN_CLAMP_PAD_PX) {
      return;
    }
    const bodyLeftX = ex - bodyHalfX;
    const bodyRightX = ex + bodyHalfX;
    const bodyTopY = ey - bodyTopHalfY;
    const bodyBotY = ey + bodyBotHalfY;
    const paddedLeftX = bodyLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bodyRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bodyTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bodyBotY + BOSS_CROWN_CLAMP_PAD_PX;
    if (slot.y <= paddedTopY || slot.y >= paddedBotY) {
      return;
    }

    const prevBodyHalfX =
      prevTopClear === topClear && prevBotClear === botClear && prevBarHalfW === barHalfW
        ? bodyHalfX
        : halfW + computeNonBossProtectedHalfX(er, prevTopClear, prevBotClear, prevBarHalfW);
    const prevBodyTopHalfY =
      prevTopClear === topClear
        ? bodyTopHalfY
        : halfH +
          er +
          (prevTopClear > NON_BOSS_HULL_RIM_PAD_PX ? prevTopClear : NON_BOSS_HULL_RIM_PAD_PX);
    const prevBodyBotHalfY =
      prevBotClear === botClear
        ? bodyBotHalfY
        : halfH +
          er +
          (prevBotClear > NON_BOSS_HULL_RIM_PAD_PX ? prevBotClear : NON_BOSS_HULL_RIM_PAD_PX);
    const prevLeftX = prevTargetX - prevBodyHalfX;
    const prevRightX = prevTargetX + prevBodyHalfX;
    const prevTopY = prevTargetY - prevBodyTopHalfY;
    const prevBotY = prevTargetY + prevBodyBotHalfY;

    const wasTop = prevY <= prevTopY + 1e-4 && (!rect || rect.minY <= bodyTopY);
    const wasBot = prevY >= prevBotY - 1e-4 && (!rect || bodyBotY <= rect.maxY);
    const wasRight = prevX >= prevRightX - 1e-4 && (!rect || bodyRightX <= rect.maxX);
    const wasLeft = prevX <= prevLeftX + 1e-4 && (!rect || rect.minX <= bodyLeftX);

    const hasYHold = wasTop || wasBot;
    const hasXHold = wasRight || wasLeft;
    let holdAxisY = hasYHold && !hasXHold;
    if (hasYHold && hasXHold) {
      const prevClearY = wasTop ? prevTopY - prevY : prevY - prevBotY;
      const prevClearX = wasRight ? prevX - prevRightX : prevLeftX - prevX;
      holdAxisY = prevClearY > prevClearX;
    }

    let candX = slot.x;
    let candY = slot.y;
    if (holdAxisY) {
      if (wasTop) {
        const heldY = rect ? Math.max(rect.minY, paddedTopY) : paddedTopY;
        if (candY > heldY) {
          candY = heldY;
        }
      } else {
        const heldY = rect ? Math.min(rect.maxY, paddedBotY) : paddedBotY;
        if (candY < heldY) {
          candY = heldY;
        }
      }
    } else if (wasRight) {
      let heldX = rect ? Math.min(rect.maxX, paddedRightX) : paddedRightX;
      if (
        this.corridorActive &&
        slot.y - halfH < this.corridorMaxY &&
        prevX + halfW <= this.corridorMinX + 1e-4 &&
        heldX + halfW > this.corridorMinX
      ) {
        const corrCap = this.corridorMinX - halfW;
        if (corrCap >= bodyRightX) {
          heldX = Math.min(heldX, corrCap);
        }
      }
      if (candX < heldX) {
        candX = heldX;
      }
    } else if (wasLeft) {
      let heldX = rect ? Math.max(rect.minX, paddedLeftX) : paddedLeftX;
      if (
        this.corridorActive &&
        slot.y - halfH < this.corridorMaxY &&
        prevX - halfW >= this.corridorMaxX - 1e-4 &&
        heldX - halfW < this.corridorMaxX
      ) {
        const corrCap = this.corridorMaxX + halfW;
        if (corrCap <= bodyLeftX) {
          heldX = Math.max(heldX, corrCap);
        }
      }
      if (candX > heldX) {
        candX = heldX;
      }
    }

    const primDx = candX - originX;
    const primDy = candY - originY;
    const wasInCorridor =
      this.corridorActive && this.overlapsCorridor(prevX, prevY, halfW, halfH);
    const primCrossesCorridor =
      this.corridorActive &&
      wasInCorridor !== this.overlapsCorridor(candX, candY, halfW, halfH);
    if (
      (candX !== slot.x || candY !== slot.y) &&
      primDx * primDx + primDy * primDy <= MAX_STD_FRAME_DISP_SQ &&
      !primCrossesCorridor &&
      !(this.bossSilhouetteActive && this.overlapsPaddedBossSilhouette(candX, candY, halfW, halfH))
    ) {
      slot.x = candX;
      slot.y = candY;
    }

    // Escape fallback when top-clamped or squeezed against a road edge while a moving target
    // newly encroaches on an already-clear popup (never fighting saturation relaxation or update()).
    if (
      allowEscape &&
      (prevTargetX !== ex ||
        prevTargetY !== ey ||
        prevTopClear !== topClear ||
        prevBotClear !== botClear ||
        prevBarHalfW !== barHalfW) &&
      !this.overlapsEntityBody(
        prevX,
        prevY,
        halfW,
        halfH,
        prevTargetX,
        prevTargetY,
        er,
        prevTopClear,
        prevBotClear,
        prevBarHalfW,
      ) &&
      this.overlapsEntityBody(slot.x, slot.y, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW)
    ) {
      const avoidCorr =
        this.corridorActive &&
        !wasInCorridor &&
        this.canAvoidCorridor(
          halfW,
          halfH,
          rect ? rect.minX : Number.NEGATIVE_INFINITY,
          rect ? rect.maxX : Number.POSITIVE_INFINITY,
          rect ? rect.maxY : Number.POSITIVE_INFINITY,
        );
      let bestX = slot.x;
      let bestY = slot.y;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let side = 0; side < 4; side += 1) {
        let cx = slot.x;
        let cy = slot.y;
        switch (side) {
          case 0:
            cx = rect ? clamp(paddedLeftX, rect.minX, rect.maxX) : paddedLeftX;
            break;
          case 1:
            cx = rect ? clamp(paddedRightX, rect.minX, rect.maxX) : paddedRightX;
            break;
          case 2:
            cy = rect ? clamp(paddedBotY, rect.minY, rect.maxY) : paddedBotY;
            break;
          default:
            cy = rect ? clamp(paddedTopY, rect.minY, rect.maxY) : paddedTopY;
            break;
        }
        if (this.overlapsEntityBody(cx, cy, halfW, halfH, ex, ey, er, topClear, botClear, barHalfW)) {
          continue;
        }
        if (avoidCorr && this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        if (wasInCorridor && !this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        if (this.bossSilhouetteActive && this.overlapsPaddedBossSilhouette(cx, cy, halfW, halfH)) {
          continue;
        }
        const jdx = cx - originX;
        const jdy = cy - originY;
        const distSq = jdx * jdx + jdy * jdy;
        if (distSq <= MAX_STD_FRAME_DISP_SQ && distSq < bestDistSq) {
          bestDistSq = distSq;
          bestX = cx;
          bestY = cy;
        }
      }
      if (bestDistSq < Number.POSITIVE_INFINITY) {
        slot.x = bestX;
        slot.y = bestY;
      }
    }
  }

  private applyBossSilhouetteBoundsToRect(
    slot: DamageNumberSlot,
    baseRect: SafeRect | null,
    out: MutableSafeRect,
  ): SafeRect | null {
    if (!this.isBossSilhouetteSubject(slot)) {
      return baseRect;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const bx = this.bossSilhouetteX;
    const by = this.bossSilhouetteY;
    const bossHalfX = halfW + this.bossSilhouetteHalfX;
    const bossLeftX = bx - bossHalfX;
    const bossRightX = bx + bossHalfX;
    const bossTopY = by - this.bossSilhouetteTopExtent - halfH;
    const bossBotY = by + this.bossSilhouetteBottomExtent + halfH;
    const paddedLeftX = bossLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bossRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bossTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bossBotY + BOSS_CROWN_CLAMP_PAD_PX;

    let minX = baseRect ? baseRect.minX : Number.NEGATIVE_INFINITY;
    let maxX = baseRect ? baseRect.maxX : Number.POSITIVE_INFINITY;
    let minY = baseRect ? baseRect.minY : Number.NEGATIVE_INFINITY;
    let maxY = baseRect ? baseRect.maxY : Number.POSITIVE_INFINITY;
    let constrained = baseRect !== null;

    const dx = slot.x - bx;
    const absDx = dx < 0 ? -dx : dx;
    const clearX = absDx - bossHalfX;
    const isTop = slot.y < by;
    const clearY = isTop ? bossTopY - slot.y : slot.y - bossBotY;
    const isRight = dx >= 0;
    const xClear = clearX >= BOSS_CROWN_CLAMP_PAD_PX;
    const yClear = clearY >= BOSS_CROWN_CLAMP_PAD_PX;

    let constrainX = false;
    let constrainY = false;
    if (xClear && !yClear) {
      constrainX = true;
    } else if (yClear && !xClear) {
      constrainY = true;
    } else if (!xClear && !yClear) {
      if (clearX >= -1e-4) {
        constrainX = true;
      }
      if (clearY >= -1e-4) {
        constrainY = true;
      }
    }

    const canConstrainX = isRight ? bossRightX <= maxX : minX <= bossLeftX;
    const canConstrainY = isTop ? minY <= bossTopY : bossBotY <= maxY;
    if (constrainX && !canConstrainX && clearY >= -1e-4) {
      constrainY = true;
    } else if (constrainY && !canConstrainY && clearX >= -1e-4) {
      constrainX = true;
    }

    if (constrainX && canConstrainX) {
      if (isRight) {
        const wallX = paddedRightX <= maxX ? paddedRightX : maxX;
        if (wallX > minX) {
          minX = wallX;
          constrained = true;
        }
      } else {
        const wallX = paddedLeftX >= minX ? paddedLeftX : minX;
        if (wallX < maxX) {
          maxX = wallX;
          constrained = true;
        }
      }
    }
    if (constrainY && canConstrainY) {
      if (isTop) {
        const wallY = paddedTopY >= minY ? paddedTopY : minY;
        if (wallY < maxY) {
          maxY = wallY;
          constrained = true;
        }
      } else {
        const wallY = paddedBotY <= maxY ? paddedBotY : maxY;
        if (wallY > minY) {
          minY = wallY;
          constrained = true;
        }
      }
    }

    if (!constrained) {
      return null;
    }
    out.minX = minX;
    out.maxX = maxX;
    out.minY = minY;
    out.maxY = maxY;
    return out;
  }

  private holdSlotOutsideBossSilhouette(
    slot: DamageNumberSlot,
    prevX: number,
    prevY: number,
    originX: number,
    originY: number,
    prevBossX: number,
    prevBossY: number,
    prevBossHalfX: number,
    prevBossTopExtent: number,
    prevBossBottomExtent: number,
    rect: SafeRect | null,
    allowEscape = false,
  ): void {
    if (!this.isBossSilhouetteSubject(slot)) {
      return;
    }
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    const bx = this.bossSilhouetteX;
    const by = this.bossSilhouetteY;
    const curHalfX = this.bossSilhouetteHalfX;
    const curTopExt = this.bossSilhouetteTopExtent;
    const curBotExt = this.bossSilhouetteBottomExtent;
    const bossHalfX = halfW + curHalfX;
    const bossLeftX = bx - bossHalfX;
    const bossRightX = bx + bossHalfX;
    const bossTopY = by - curTopExt - halfH;
    const bossBotY = by + curBotExt + halfH;
    const paddedLeftX = bossLeftX - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedRightX = bossRightX + BOSS_CROWN_CLAMP_PAD_PX;
    const paddedTopY = bossTopY - BOSS_CROWN_CLAMP_PAD_PX;
    const paddedBotY = bossBotY + BOSS_CROWN_CLAMP_PAD_PX;

    if (!this.overlapsPaddedBossSilhouette(slot.x, slot.y, halfW, halfH)) {
      return;
    }

    const prevHalfXTotal = halfW + prevBossHalfX;
    const prevBossLeftX = prevBossX - prevHalfXTotal;
    const prevBossRightX = prevBossX + prevHalfXTotal;
    const prevBossTopY = prevBossY - prevBossTopExtent - halfH;
    const prevBossBotY = prevBossY + prevBossBottomExtent + halfH;

    const wasTop = prevY <= prevBossTopY + 1e-4 && (!rect || rect.minY <= bossTopY);
    const wasBot = prevY >= prevBossBotY - 1e-4 && (!rect || bossBotY <= rect.maxY);
    const wasRight = prevX >= prevBossRightX - 1e-4 && (!rect || bossRightX <= rect.maxX);
    const wasLeft = prevX <= prevBossLeftX + 1e-4 && (!rect || rect.minX <= bossLeftX);

    const bossMoveDx = bx - prevBossX;
    const bossMoveDy = by - prevBossY;
    const bossTeleported =
      allowEscape &&
      ((bossMoveDx < 0 ? -bossMoveDx : bossMoveDx) > BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX ||
        (bossMoveDy < 0 ? -bossMoveDy : bossMoveDy) > BOSS_SILHOUETTE_TELEPORT_THRESHOLD_PX);

    const hasYHold = wasTop || wasBot;
    const hasXHold = wasRight || wasLeft;
    let holdAxisY = hasYHold && !hasXHold;
    if (hasYHold && hasXHold) {
      const prevClearY = wasTop ? prevBossTopY - prevY : prevY - prevBossBotY;
      const prevClearX = wasRight ? prevX - prevBossRightX : prevBossLeftX - prevX;
      holdAxisY = prevClearY > prevClearX;
    }

    let candX = slot.x;
    let candY = slot.y;
    if (!bossTeleported) {
      if (holdAxisY) {
        if (wasTop) {
          const heldY = rect ? Math.max(rect.minY, paddedTopY) : paddedTopY;
          if (candY > heldY) {
            candY = heldY;
          }
        } else {
          const heldY = rect ? Math.min(rect.maxY, paddedBotY) : paddedBotY;
          if (candY < heldY) {
            candY = heldY;
          }
        }
      } else if (wasRight) {
        let heldX = rect ? Math.min(rect.maxX, paddedRightX) : paddedRightX;
        if (
          this.corridorActive &&
          slot.y - halfH < this.corridorMaxY &&
          prevX + halfW <= this.corridorMinX + 1e-4 &&
          heldX + halfW > this.corridorMinX
        ) {
          const corrCap = this.corridorMinX - halfW;
          if (corrCap >= bossRightX) {
            heldX = Math.min(heldX, corrCap);
          }
        }
        if (candX < heldX) {
          candX = heldX;
        }
      } else if (wasLeft) {
        let heldX = rect ? Math.max(rect.minX, paddedLeftX) : paddedLeftX;
        if (
          this.corridorActive &&
          slot.y - halfH < this.corridorMaxY &&
          prevX - halfW >= this.corridorMaxX - 1e-4 &&
          heldX - halfW < this.corridorMaxX
        ) {
          const corrCap = this.corridorMaxX + halfW;
          if (corrCap <= bossLeftX) {
            heldX = Math.max(heldX, corrCap);
          }
        }
        if (candX > heldX) {
          candX = heldX;
        }
      }
    }

    const primDx = candX - originX;
    const primDy = candY - originY;
    const wasInCorridor =
      this.corridorActive && this.overlapsCorridor(prevX, prevY, halfW, halfH);
    const primCrossesCorridor =
      this.corridorActive &&
      wasInCorridor !== this.overlapsCorridor(candX, candY, halfW, halfH);
    if (
      (candX !== slot.x || candY !== slot.y) &&
      primDx * primDx + primDy * primDy <= MAX_STD_FRAME_DISP_SQ &&
      !primCrossesCorridor
    ) {
      slot.x = candX;
      slot.y = candY;
    }

    const prevDxBoss = prevX - prevBossX;
    const overlapsPrevBoss =
      (prevDxBoss < 0 ? -prevDxBoss : prevDxBoss) <
        prevHalfXTotal + BOSS_CROWN_CLAMP_PAD_PX - 1e-9 &&
      prevY + halfH > prevBossY - prevBossTopExtent - BOSS_CROWN_CLAMP_PAD_PX + 1e-9 &&
      prevY - halfH < prevBossY + prevBossBottomExtent + BOSS_CROWN_CLAMP_PAD_PX - 1e-9;
    const bossChanged =
      prevBossX !== bx ||
      prevBossY !== by ||
      prevBossHalfX !== curHalfX ||
      prevBossTopExtent !== curTopExt ||
      prevBossBottomExtent !== curBotExt;
    const slotMovedBeforeHold = prevX !== slot.x || prevY !== slot.y;

    // Wall/ceiling/bottom-clamped & Boss-teleport escape fallback: shift a previously-clear
    // popup to the nearest clear side (above crown, below jaw, or opposite flank) inside `rect`
    // within MAX_STD_FRAME_DISP, preserving corridor parity and non-Boss own-body clearance.
    if (
      allowEscape &&
      (bossChanged || slotMovedBeforeHold) &&
      !overlapsPrevBoss &&
      this.overlapsPaddedBossSilhouette(slot.x, slot.y, halfW, halfH)
    ) {
      const avoidCorr =
        this.corridorActive &&
        !wasInCorridor &&
        this.canAvoidCorridor(
          halfW,
          halfH,
          rect ? rect.minX : Number.NEGATIVE_INFINITY,
          rect ? rect.maxX : Number.POSITIVE_INFINITY,
          rect ? rect.maxY : Number.POSITIVE_INFINITY,
        );
      const hasOwnEntity = slot.hasEntityAnchor && slot.entityRadius > 0;
      const ownEx = slot.lastTargetX;
      const ownEy = slot.lastTargetY;
      const ownEr = slot.entityRadius;
      const ownTopClear =
        ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? slot.entityTopClearancePx : 0;
      const ownBotClear =
        ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? slot.entityBottomClearancePx : 0;
      const ownBarHalfW =
        ownEr < LARGE_ENTITY_WALL_HUG_RADIUS_PX ? slot.entityBarHalfWidthPx : 0;
      let bestX = slot.x;
      let bestY = slot.y;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (let side = 0; side < 4; side += 1) {
        let cx = slot.x;
        let cy = slot.y;
        switch (side) {
          case 0:
            cy = rect ? clamp(paddedTopY, rect.minY, rect.maxY) : paddedTopY;
            break;
          case 1:
            cy = rect ? clamp(paddedBotY, rect.minY, rect.maxY) : paddedBotY;
            break;
          case 2:
            cx = rect ? clamp(paddedLeftX, rect.minX, rect.maxX) : paddedLeftX;
            break;
          default:
            cx = rect ? clamp(paddedRightX, rect.minX, rect.maxX) : paddedRightX;
            break;
        }
        if (this.overlapsPaddedBossSilhouette(cx, cy, halfW, halfH)) {
          continue;
        }
        if (avoidCorr && this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        if (wasInCorridor && !this.overlapsCorridor(cx, cy, halfW, halfH)) {
          continue;
        }
        if (
          hasOwnEntity &&
          this.overlapsEntityBody(cx, cy, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW)
        ) {
          continue;
        }
        const jdx = cx - originX;
        const jdy = cy - originY;
        const distSq = jdx * jdx + jdy * jdy;
        if (distSq <= MAX_STD_FRAME_DISP_SQ && distSq < bestDistSq) {
          bestDistSq = distSq;
          bestX = cx;
          bestY = cy;
        }
      }
      if (bestDistSq < Number.POSITIVE_INFINITY) {
        slot.x = bestX;
        slot.y = bestY;
      }
    }
  }

  private tryRelocateOverlappingSlot(
    activeLen: number,
    slotOrderIdx: number,
    blockerOrderIdx: number,
    minX: number,
    minY: number,
    respectCorridor = false,
    respectBossCrown = false,
    respectBossSilhouette = false,
    respectOwnBody = false,
    respectFlippedBars = true,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const m = this.slots[activeIndices[slotOrderIdx]!]!;
    const blocker = this.slots[activeIndices[blockerOrderIdx]!]!;
    const hasRect = this.colHasRect[slotOrderIdx] === 1;
    const rMinX = hasRect ? this.colMinX[slotOrderIdx]! : m.x - 180;
    const rMaxX = hasRect ? this.colMaxX[slotOrderIdx]! : m.x + 180;
    const rMinY = hasRect ? this.colMinY[slotOrderIdx]! : m.y - 180;
    const rMaxY = hasRect ? this.colMaxY[slotOrderIdx]! : m.y + 180;
    const spanX = Math.max(0, rMaxX - rMinX);
    const spanY = Math.max(0, rMaxY - rMinY);
    const origX = m.x;
    const origY = m.y;
    const frameOrigX = this.colStartX[slotOrderIdx]!;
    const frameOrigY = this.colStartY[slotOrderIdx]!;
    const halfW = m.boxWidth * 0.5;
    const halfH = m.boxHeight * 0.5;
    const avoidBossBody =
      respectBossCrown &&
      m.hasEntityAnchor &&
      m.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const avoidOwnBody =
      respectOwnBody &&
      m.hasEntityAnchor &&
      m.entityRadius > 0 &&
      m.entityRadius < LARGE_ENTITY_WALL_HUG_RADIUS_PX;
    const avoidBossSil = respectBossSilhouette && this.isBossSilhouetteSubject(m);
    const avoidFlippedBars = respectFlippedBars && this.nonBossFlippedBarCount > 0;
    const canFitFlank =
      respectCorridor &&
      this.corridorActive &&
      this.canFitOutsideCorridor(
        halfW,
        hasRect ? rMinX : Number.NEGATIVE_INFINITY,
        hasRect ? rMaxX : Number.POSITIVE_INFINITY,
      );
    const canFitBelow =
      respectCorridor &&
      this.corridorActive &&
      this.canFitBelowCorridor(halfH, hasRect ? rMaxY : Number.POSITIVE_INFINITY);
    const avoidCorridor = canFitFlank || canFitBelow;

    const checkSoftAvoid = this.nonBossSoftAvoidCount > 0;
    const hasOwnSoft = m.hasEntityAnchor;
    const ownSoftId = m.targetId;
    const softAreaScratch = this.softAvoidAreaScratch;
    let bestX = origX;
    let bestY = origY;
    let bestDistSq = Number.POSITIVE_INFINITY;
    let bestBodyArea = Number.POSITIVE_INFINITY;
    let bestSoftScore = Number.POSITIVE_INFINITY;
    // 1. Direct neighbor-edge escapes around the blocker (cardinal, vertical-under/over blocker, and diagonals)
    const bReqX = Math.max(minX, (m.boxWidth + blocker.boxWidth) * 0.5 + OVERLAP_GAP_X) + 0.5;
    const bReqY = Math.max(minY, (m.boxHeight + blocker.boxHeight) * 0.5 + OVERLAP_GAP_Y) + 0.5;
    // Hard local radius cap preserves single-frame jump <= 145px ([R22-6], [R26-3], [R57-FIND-1])
    // including ~4-6px rise/follow for standard popups and already-rendered revealed wide crit
    // plates (boxWidth > 125). Prefer vertical/tiered dodges within MAX_STD_FRAME_DISP (136px)
    // first; only unrendered initial wide-plate placement (e.g. spawn/bounds layout before first
    // frame) may probe past 136px to settle wide 1803×46 plates cleanly in one pass.
    const isWidePlate = m.boxWidth > STD_POPUP_MAX_WIDTH;
    const isRevealedWide = isWidePlate && m.rendered && m.revealDelayMs <= 0;
    const maxRelocDist =
      isWidePlate && !isRevealedWide && bReqX > 134
        ? Math.min(240, Math.max(142, Math.ceil(bReqX + 28)))
        : MAX_STD_FRAME_DISP;
    const maxRelocDistSq = maxRelocDist * maxRelocDist;
    // 1. Direct neighbor-edge escapes around the blocker (cardinal, vertical-under/over blocker,
    //    diagonals, half-step vertical nudges for narrow pockets, and road-wall hugs within maxRelocDist)
    const ownEx = m.lastTargetX;
    const ownEy = m.lastTargetY;
    const ownEr = m.entityRadius;
    const ownTopClear = avoidOwnBody ? m.entityTopClearancePx : 0;
    const ownBotClear = avoidOwnBody ? m.entityBottomClearancePx : 0;
    const ownBarHalfW = avoidOwnBody ? m.entityBarHalfWidthPx : 0;
    const ownMaxBarClear = ownTopClear > ownBotClear ? ownTopClear : ownBotClear;
    const nearOwnEntity =
      avoidOwnBody &&
      Math.abs(origX - ownEx) < halfW + ownEr + 80 &&
      Math.abs(origY - ownEy) < halfH + ownEr + ownMaxBarClear + 80;
    const candCount = avoidBossBody || avoidBossSil || nearOwnEntity ? 19 : 14;
    const bossEx = avoidBossSil ? this.bossSilhouetteX : m.lastTargetX;
    const bossEy = avoidBossSil ? this.bossSilhouetteY : m.lastTargetY;
    const bossEr = avoidBossSil ? this.bossSilhouetteRadius : m.entityRadius;
    const bossTopExt = avoidBossSil ? this.bossSilhouetteTopExtent : m.entityRadius;
    const ownNonBossHalfX = avoidOwnBody
      ? computeNonBossProtectedHalfX(ownEr, ownTopClear, ownBotClear, ownBarHalfW)
      : 0;
    const bossShoulderOffX = avoidBossSil
      ? this.bossSilhouetteHalfX + halfW + BOSS_CROWN_CLAMP_PAD_PX
      : avoidOwnBody && (ownTopClear > 0 || ownBotClear > 0 || ownBarHalfW > 0)
        ? Math.max(bossEr + SHOULDER_TIGHT_GAP_X, ownNonBossHalfX + 2) + halfW
        : bossEr + halfW + SHOULDER_TIGHT_GAP_X;
    const bossShoulderY = bossEy - (halfH > 28 ? halfH * 0.5 : bossEr * 0.35);
    for (let c = 0; c < candCount; c += 1) {
      let rawTx = origX;
      let rawTy = origY;
      switch (c) {
        case 0: rawTy = blocker.y + bReqY; break;
        case 1: rawTy = blocker.y - bReqY; break;
        case 2: rawTx = blocker.x - bReqX; break;
        case 3: rawTx = blocker.x + bReqX; break;
        case 4: rawTx = blocker.x; rawTy = blocker.y + bReqY; break;
        case 5: rawTx = blocker.x; rawTy = blocker.y - bReqY; break;
        case 6: rawTx = blocker.x - bReqX; rawTy = blocker.y + bReqY; break;
        case 7: rawTx = blocker.x + bReqX; rawTy = blocker.y + bReqY; break;
        case 8: rawTx = blocker.x - bReqX; rawTy = blocker.y - bReqY; break;
        case 9: rawTx = blocker.x + bReqX; rawTy = blocker.y - bReqY; break;
        case 10: rawTy = origY + 22; break;
        case 11: rawTy = origY - 22; break;
        case 12: rawTx = rMinX; break;
        case 13: rawTx = rMaxX; break;
        case 14: rawTx = bossEx + bossShoulderOffX; rawTy = bossShoulderY; break;
        case 15: rawTx = bossEx - bossShoulderOffX; rawTy = bossShoulderY; break;
        case 16: rawTx = bossEx + bossShoulderOffX; rawTy = origY; break;
        case 17: rawTx = bossEx - bossShoulderOffX; rawTy = origY; break;
        default:
          rawTx = avoidBossSil ? origX : bossEx;
          rawTy =
            avoidOwnBody && !avoidBossSil
              ? ownEy + ownEr + halfH + computeNonBossBelowFeetGapY(ownBotClear)
              : bossEy - bossTopExt - halfH - BOSS_CROWN_CLEAR_GAP_Y;
          break;
      }
      const tx = hasRect ? clamp(rawTx, rMinX, rMaxX) : rawTx;
      const ty = hasRect ? clamp(rawTy, rMinY, rMaxY) : rawTy;
      if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
        continue;
      }
      if (
        (avoidBossBody || avoidOwnBody) &&
        this.overlapsEntityBody(tx, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW)
      ) {
        continue;
      }
      if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
        continue;
      }
      if (avoidFlippedBars && this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
        continue;
      }
      const cdx = tx - origX;
      const cdy = ty - origY;
      if (cdx * cdx + cdy * cdy <= 1e-4) {
        continue;
      }
      const fdx = tx - frameOrigX;
      const fdy = ty - frameOrigY;
      const frameDistSq = fdx * fdx + fdy * fdy;
      const pruneByDist =
        !checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4);
      if (
        frameDistSq <= maxRelocDistSq &&
        (!pruneByDist || frameDistSq < bestDistSq) &&
        !this.overlapsOtherRevealed(activeLen, slotOrderIdx, tx, ty, m.boxWidth, m.boxHeight, minX, minY)
      ) {
        if (checkSoftAvoid) {
          this.evaluateSoftAvoidOverlap(
            tx,
            ty,
            halfW,
            halfH,
            ownEx,
            ownEy,
            hasOwnSoft,
            ownSoftId,
            softAreaScratch,
          );
          const softBodyArea = softAreaScratch.bodyArea;
          const softScore = softBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * softAreaScratch.barArea;
          const hadBest = bestDistSq < Number.POSITIVE_INFINITY;
          if (
            isBetterSoftAvoidCandidate(
              softBodyArea,
              softScore,
              frameDistSq,
              bestBodyArea,
              bestSoftScore,
              bestDistSq,
              hadBest,
            )
          ) {
            const bodyStrictlyBetter =
              !hadBest ||
              (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
              softBodyArea < bestBodyArea - 1e-4;
            if (!hadBest || softBodyArea < bestBodyArea) {
              bestBodyArea = softBodyArea;
            }
            if (bodyStrictlyBetter || softScore < bestSoftScore) {
              bestSoftScore = softScore;
            }
            bestDistSq = frameDistSq;
            bestX = tx;
            bestY = ty;
          }
        } else {
          bestDistSq = frameDistSq;
          bestX = tx;
          bestY = ty;
        }
      }
    }

    if (bestDistSq === Number.POSITIVE_INFINITY || (checkSoftAvoid && bestBodyArea > 1e-4)) {
      // 2. Bounded local expanding ring grid scan scaled to max(self, blocker) box so normals/crits
      //    can step cleanly past wide 105-154x77 crit plates within maxRelocDistSq <= 136px.
      const refW = m.boxWidth > blocker.boxWidth ? m.boxWidth : blocker.boxWidth;
      const refH = m.boxHeight > blocker.boxHeight ? m.boxHeight : blocker.boxHeight;
      const wideStepRef =
        isWidePlate && bReqX > 142
          ? Math.min(240, Math.max(142, Math.ceil(bReqX + 28)))
          : maxRelocDist;
      const stepXUpper =
        isWidePlate && bReqX > 142
          ? isRevealedWide
            ? Math.min(64, Math.ceil(wideStepRef / 3))
            : Math.ceil(maxRelocDist / 3)
          : 46;
      const stepX = Math.max(
        16,
        Math.min(
          stepXUpper,
          Math.ceil(refW * 0.52),
          Math.max(isWidePlate && bReqX > 142 ? stepXUpper : 24, Math.floor(spanX * 0.16)),
        ),
      );
      const stepY = Math.max(
        14,
        Math.min(42, Math.ceil(refH * 0.55), Math.max(22, Math.floor(spanY * 0.14))),
      );
      for (let ring = 1; ring <= 3; ring += 1) {
        for (let gy = -ring; gy <= ring; gy += 1) {
          const rawTy = origY + gy * stepY;
          if (hasRect && (rawTy <= rMinY - stepY || rawTy >= rMaxY + stepY)) {
            continue;
          }
          const ty = hasRect ? clamp(rawTy, rMinY, rMaxY) : rawTy;
          const fdy = ty - frameOrigY;
          const fdySq = fdy * fdy;
          if (fdySq > maxRelocDistSq) {
            continue;
          }
          const cdy = ty - origY;
          const cdySq = cdy * cdy;
          for (let gx = -ring; gx <= ring; gx += 1) {
            if (gx !== -ring && gx !== ring && gy !== -ring && gy !== ring) {
              continue;
            }
            const rawTx = origX + gx * stepX;
            if (hasRect && (rawTx <= rMinX - stepX || rawTx >= rMaxX + stepX)) {
              continue;
            }
            const tx = hasRect ? clamp(rawTx, rMinX, rMaxX) : rawTx;
            if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
              continue;
            }
            if (
              (avoidBossBody || avoidOwnBody) &&
              this.overlapsEntityBody(tx, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW)
            ) {
              continue;
            }
            if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
              continue;
            }
            if (avoidFlippedBars && this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
              continue;
            }
            const cdx = tx - origX;
            if (cdx * cdx + cdySq <= 1e-4) {
              continue;
            }
            const fdx = tx - frameOrigX;
            const frameDistSq = fdx * fdx + fdySq;
            const pruneByDist =
              !checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4);
            if (
              frameDistSq <= maxRelocDistSq &&
              (!pruneByDist || frameDistSq < bestDistSq) &&
              !this.overlapsOtherRevealed(activeLen, slotOrderIdx, tx, ty, m.boxWidth, m.boxHeight, minX, minY)
            ) {
              if (checkSoftAvoid) {
                this.evaluateSoftAvoidOverlap(
                  tx,
                  ty,
                  halfW,
                  halfH,
                  ownEx,
                  ownEy,
                  hasOwnSoft,
                  ownSoftId,
                  softAreaScratch,
                );
                const softBodyArea = softAreaScratch.bodyArea;
                const softScore =
                  softBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * softAreaScratch.barArea;
                const hadBest = bestDistSq < Number.POSITIVE_INFINITY;
                if (
                  isBetterSoftAvoidCandidate(
                    softBodyArea,
                    softScore,
                    frameDistSq,
                    bestBodyArea,
                    bestSoftScore,
                    bestDistSq,
                    hadBest,
                  )
                ) {
                  const bodyStrictlyBetter =
                    !hadBest ||
                    (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
                    softBodyArea < bestBodyArea - 1e-4;
                  if (!hadBest || softBodyArea < bestBodyArea) {
                    bestBodyArea = softBodyArea;
                  }
                  if (bodyStrictlyBetter || softScore < bestSoftScore) {
                    bestSoftScore = softScore;
                  }
                  bestDistSq = frameDistSq;
                  bestX = tx;
                  bestY = ty;
                }
              } else {
                bestDistSq = frameDistSq;
                bestX = tx;
                bestY = ty;
              }
            }
          }
        }
        if (bestDistSq < Number.POSITIVE_INFINITY && (!checkSoftAvoid || bestBodyArea <= 1e-4)) {
          break;
        }
      }
    }

    // 2b. For ultra-wide crit plates (boxWidth > 125) when Stage 1 + grid scan miss exact
    //     blocker-edge clearance within MAX_STD_FRAME_DISP (136px), probe vertical/tiered
    //     diagonal pockets (origX ± {52, 92}, blocker.y ± bReqY) within 136px ([R57-FIND-1]),
    //     plus wall-hug adjacent-row pockets (rMinX/rMaxX, blocker.y ± bReqY) within 141px
    //     for midline-to-wall escapes (~140.54px in Boss Warning bounds, [R87-F4]).
    if (
      (bestDistSq === Number.POSITIVE_INFINITY || (checkSoftAvoid && bestBodyArea > 1e-4)) &&
      isWidePlate
    ) {
      const wallDiagMaxDistSq =
        bReqX > 134 && MAX_WIDE_WALL_DIAG_DISP_SQ > maxRelocDistSq
          ? MAX_WIDE_WALL_DIAG_DISP_SQ
          : maxRelocDistSq;
      for (let wc = 0; wc < 12; wc += 1) {
        const isWallDiag = wc >= 8;
        const signX = (wc & 1) === 0 ? -1 : 1;
        const signY = (wc & 2) === 0 ? 1 : -1;
        const rawTx = isWallDiag
          ? signX < 0
            ? rMinX
            : rMaxX
          : origX + signX * ((wc & 4) === 0 ? 52 : 92);
        const rawTy = blocker.y + signY * bReqY;
        const tx = hasRect ? clamp(rawTx, rMinX, rMaxX) : rawTx;
        const ty = hasRect ? clamp(rawTy, rMinY, rMaxY) : rawTy;
        if (avoidCorridor && this.overlapsCorridor(tx, ty, halfW, halfH)) {
          continue;
        }
        if (
          (avoidBossBody || avoidOwnBody) &&
          this.overlapsEntityBody(tx, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW)
        ) {
          continue;
        }
        if (avoidBossSil && this.overlapsPaddedBossSilhouette(tx, ty, halfW, halfH)) {
          continue;
        }
        if (avoidFlippedBars && this.overlapsNonBossFlippedBar(tx, ty, halfW, halfH)) {
          continue;
        }
        const cdx = tx - origX;
        const cdy = ty - origY;
        if (cdx * cdx + cdy * cdy <= 1e-4) {
          continue;
        }
        const fdx = tx - frameOrigX;
        const fdy = ty - frameOrigY;
        const frameDistSq = fdx * fdx + fdy * fdy;
        const limSq = isWallDiag ? wallDiagMaxDistSq : maxRelocDistSq;
        const pruneByDist =
          !checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4);
        if (
          frameDistSq <= limSq &&
          (!pruneByDist || frameDistSq < bestDistSq) &&
          !this.overlapsOtherRevealed(activeLen, slotOrderIdx, tx, ty, m.boxWidth, m.boxHeight, minX, minY)
        ) {
          if (checkSoftAvoid) {
            this.evaluateSoftAvoidOverlap(
              tx,
              ty,
              halfW,
              halfH,
              ownEx,
              ownEy,
              hasOwnSoft,
              ownSoftId,
              softAreaScratch,
            );
            const softBodyArea = softAreaScratch.bodyArea;
            const softScore =
              softBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * softAreaScratch.barArea;
            const hadBest = bestDistSq < Number.POSITIVE_INFINITY;
            if (
              isBetterSoftAvoidCandidate(
                softBodyArea,
                softScore,
                frameDistSq,
                bestBodyArea,
                bestSoftScore,
                bestDistSq,
                hadBest,
              )
            ) {
              const bodyStrictlyBetter =
                !hadBest ||
                (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
                softBodyArea < bestBodyArea - 1e-4;
              if (!hadBest || softBodyArea < bestBodyArea) {
                bestBodyArea = softBodyArea;
              }
              if (bodyStrictlyBetter || softScore < bestSoftScore) {
                bestSoftScore = softScore;
              }
              bestDistSq = frameDistSq;
              bestX = tx;
              bestY = ty;
            }
          } else {
            bestDistSq = frameDistSq;
            bestX = tx;
            bestY = ty;
          }
        }
      }
    }

    // 3. When corridor exclusion is active and the current flank is full, probe opposite flank
    //    strictly within maxRelocDistSq so wide corridors never trigger cross-road teleports ([R22-6]).
    if (
      (bestDistSq === Number.POSITIVE_INFINITY || (checkSoftAvoid && bestBodyArea > 1e-4)) &&
      canFitFlank
    ) {
      const corridorMidX = this.corridorMinX * 0.5 + this.corridorMaxX * 0.5;
      const leftEdge = this.corridorMinX - halfW - CORRIDOR_FLANK_PAD_PX;
      const rightEdge = this.corridorMaxX + halfW + CORRIDOR_FLANK_PAD_PX;
      const oppX = origX < corridorMidX ? rightEdge : leftEdge;
      const oppFits = origX < corridorMidX ? (!hasRect || oppX <= rMaxX) : (!hasRect || rMinX <= oppX);
      if (oppFits) {
        const oppDx = oppX - frameOrigX;
        const oppDxSq = oppDx * oppDx;
        if (oppDxSq <= maxRelocDistSq) {
          const oppStepY = Math.max(minY, Math.ceil(m.boxHeight + OVERLAP_GAP_Y));
          for (let oi = 0; oi < 5; oi += 1) {
            let rawTy: number;
            switch (oi) {
              case 0: rawTy = origY; break;
              case 1: rawTy = origY - oppStepY; break;
              case 2: rawTy = origY + oppStepY; break;
              case 3: rawTy = origY - oppStepY * 2; break;
              default: rawTy = origY + oppStepY * 2; break;
            }
            const ty = hasRect ? clamp(rawTy, rMinY, rMaxY) : rawTy;
            if (this.overlapsCorridor(oppX, ty, halfW, halfH)) {
              continue;
            }
            if (
              (avoidBossBody || avoidOwnBody) &&
              this.overlapsEntityBody(oppX, ty, halfW, halfH, ownEx, ownEy, ownEr, ownTopClear, ownBotClear, ownBarHalfW)
            ) {
              continue;
            }
            if (avoidBossSil && this.overlapsPaddedBossSilhouette(oppX, ty, halfW, halfH)) {
              continue;
            }
            if (avoidFlippedBars && this.overlapsNonBossFlippedBar(oppX, ty, halfW, halfH)) {
              continue;
            }
            const fdy = ty - frameOrigY;
            const frameDistSq = oppDxSq + fdy * fdy;
            const pruneByDist =
              !checkSoftAvoid || (bestBodyArea <= 1e-4 && bestSoftScore <= 1e-4);
            if (frameDistSq > maxRelocDistSq || (pruneByDist && frameDistSq >= bestDistSq)) {
              continue;
            }
            const cdx = oppX - origX;
            const cdy = ty - origY;
            if (cdx * cdx + cdy * cdy <= 1e-4) {
              continue;
            }
            if (
              !this.overlapsOtherRevealed(activeLen, slotOrderIdx, oppX, ty, m.boxWidth, m.boxHeight, minX, minY)
            ) {
              if (checkSoftAvoid) {
                this.evaluateSoftAvoidOverlap(
                  oppX,
                  ty,
                  halfW,
                  halfH,
                  ownEx,
                  ownEy,
                  hasOwnSoft,
                  ownSoftId,
                  softAreaScratch,
                );
                const softBodyArea = softAreaScratch.bodyArea;
                const softScore =
                  softBodyArea + NON_BOSS_SOFT_BAR_AREA_WEIGHT * softAreaScratch.barArea;
                const hadBest = bestDistSq < Number.POSITIVE_INFINITY;
                if (
                  isBetterSoftAvoidCandidate(
                    softBodyArea,
                    softScore,
                    frameDistSq,
                    bestBodyArea,
                    bestSoftScore,
                    bestDistSq,
                    hadBest,
                  )
                ) {
                  const bodyStrictlyBetter =
                    !hadBest ||
                    (softBodyArea <= 1e-4 && bestBodyArea > 1e-4) ||
                    softBodyArea < bestBodyArea - 1e-4;
                  if (!hadBest || softBodyArea < bestBodyArea) {
                    bestBodyArea = softBodyArea;
                  }
                  if (bodyStrictlyBetter || softScore < bestSoftScore) {
                    bestSoftScore = softScore;
                  }
                  bestDistSq = frameDistSq;
                  bestX = oppX;
                  bestY = ty;
                }
              } else {
                bestDistSq = frameDistSq;
                bestX = oppX;
                bestY = ty;
              }
            }
          }
        }
      }
    }

    if (bestDistSq < Number.POSITIVE_INFINITY) {
      m.sepOffsetX += bestX - origX;
      m.sepOffsetY += bestY - origY;
      m.x = bestX;
      m.y = bestY;
      if (avoidBossBody) {
        this.alignDriftAwayFromBoss(m);
      } else {
        if (checkSoftAvoid) {
          this.alignDriftAwayFromNearbyNonBoss(m);
        }
        if (avoidOwnBody) {
          this.alignDriftAwayFromOwnBody(m);
        }
        if (avoidBossSil) {
          this.alignDriftAwayFromBossSilhouette(m);
        }
      }
      if (avoidCorridor) {
        this.alignDriftAwayFromCorridor(m);
      }
      return true;
    }
    return false;
  }

  private runPostPassRelocation(
    activeLen: number,
    minX: number,
    minY: number,
    respectCorridor: boolean,
    recordBackoff: boolean,
    maxTotalAttempts: number,
    maxTotalFailed: number,
    respectBossCrown = false,
    respectBossSilhouette = false,
    respectOwnBody = false,
    respectFlippedBars = true,
  ): void {
    const activeIndices = this.activeIndicesScratch;
    const failedMask = this.failedRelocMask;
    const relocatedThisFrame = this.relocatedThisFrame;
    const backoff = this.relocBackoffFrames;
    const corridorBackoff = this.corridorBackoffFrames;
    const bossSilBackoff = this.bossSilhouetteBackoffFrames;
    failedMask.fill(0, 0, activeLen);

    // Bounded outer sweeps: relocate overlapping slots in a clean batch (respecting <= 1
    // relocation/slot/frame, maxRelocDist, and live clearance against already-placed slots),
    // then run at most ONE bounded pairwise settling pass AFTER the batch sweep instead of
    // O(N) full 24-pass separations inside the per-slot loop ([R28-A5]).
    const maxOuterSweeps = 4;
    const postSweepSepPasses = 24;
    const maxFailsAfterMoveInSweep = 2;
    let sweepOverlapsBefore = -1;

    for (
      let outerSweep = 0;
      outerSweep < maxOuterSweeps &&
      this.relocAttemptsUsed < maxTotalAttempts &&
      this.relocFailedUsed < maxTotalFailed;
      outerSweep += 1
    ) {
      let movedInSweep = 0;
      let failedInSweep = 0;
      for (
        let ai = activeLen - 1;
        ai >= 1 &&
        this.relocAttemptsUsed < maxTotalAttempts &&
        this.relocFailedUsed < maxTotalFailed &&
        !(movedInSweep > 0 && failedInSweep >= maxFailsAfterMoveInSweep);
        ai -= 1
      ) {
        const aSlotIdx = activeIndices[ai]!;
        const a = this.slots[aSlotIdx]!;
        for (
          let bi = ai - 1;
          bi >= 0 &&
          this.relocAttemptsUsed < maxTotalAttempts &&
          this.relocFailedUsed < maxTotalFailed &&
          !(movedInSweep > 0 && failedInSweep >= maxFailsAfterMoveInSweep);
          bi -= 1
        ) {
          const bSlotIdx = activeIndices[bi]!;
          const aSkipped =
            failedMask[ai] === 1 ||
            relocatedThisFrame[aSlotIdx] === 1 ||
            backoff[aSlotIdx]! > 0 ||
            (respectCorridor && corridorBackoff[aSlotIdx]! > 0) ||
            (respectBossSilhouette && bossSilBackoff[aSlotIdx]! > 0);
          const bSkipped =
            failedMask[bi] === 1 ||
            relocatedThisFrame[bSlotIdx] === 1 ||
            backoff[bSlotIdx]! > 0 ||
            (respectCorridor && corridorBackoff[bSlotIdx]! > 0) ||
            (respectBossSilhouette && bossSilBackoff[bSlotIdx]! > 0);
          if (aSkipped && bSkipped) {
            continue;
          }
          const b = this.slots[bSlotIdx]!;
          const rawReqX = (a.boxWidth + b.boxWidth) * 0.5 + OVERLAP_GAP_X;
          const reqX = minX > rawReqX ? minX : rawReqX;
          const dx = b.x - a.x;
          if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
            continue;
          }
          const rawReqY = (a.boxHeight + b.boxHeight) * 0.5 + OVERLAP_GAP_Y;
          const reqY = minY > rawReqY ? minY : rawReqY;
          const dy = b.y - a.y;
          if ((dy < 0 ? -dy : dy) >= reqY - 1e-4) {
            continue;
          }
          if (sweepOverlapsBefore < 0) {
            sweepOverlapsBefore = this.countRevealedOverlaps(activeLen, minX, minY);
          }

          const firstK = b.id > a.id ? bi : ai;
          const secondK = firstK === bi ? ai : bi;
          const firstSlotIdx = activeIndices[firstK]!;
          const secondSlotIdx = activeIndices[secondK]!;
          let moved = false;
          let movedSlotIdx = -1;
          let movedOrderIdx = -1;
          if (
            failedMask[firstK] === 0 &&
            relocatedThisFrame[firstSlotIdx] === 0 &&
            backoff[firstSlotIdx] === 0 &&
            (!respectCorridor || corridorBackoff[firstSlotIdx] === 0) &&
            (!respectBossSilhouette || bossSilBackoff[firstSlotIdx] === 0) &&
            this.relocAttemptsUsed < maxTotalAttempts &&
            this.relocFailedUsed < maxTotalFailed
          ) {
            this.relocAttemptsUsed += 1;
            moved = this.tryRelocateOverlappingSlot(
              activeLen,
              firstK,
              secondK,
              minX,
              minY,
              respectCorridor,
              respectBossCrown,
              respectBossSilhouette,
              respectOwnBody,
              respectFlippedBars,
            );
            if (moved) {
              movedSlotIdx = firstSlotIdx;
              movedOrderIdx = firstK;
            } else {
              failedMask[firstK] = 1;
              if (recordBackoff) {
                backoff[firstSlotIdx] = 6;
                if (this.corridorActive) {
                  corridorBackoff[firstSlotIdx] = 12;
                }
              } else if (respectCorridor && !respectOwnBody) {
                corridorBackoff[firstSlotIdx] = 12;
              }
              this.relocFailedUsed += 1;
              failedInSweep += 1;
            }
          }
          if (
            !moved &&
            failedMask[secondK] === 0 &&
            relocatedThisFrame[secondSlotIdx] === 0 &&
            backoff[secondSlotIdx] === 0 &&
            (!respectCorridor || corridorBackoff[secondSlotIdx] === 0) &&
            (!respectBossSilhouette || bossSilBackoff[secondSlotIdx] === 0) &&
            this.relocAttemptsUsed < maxTotalAttempts &&
            this.relocFailedUsed < maxTotalFailed &&
            !(movedInSweep > 0 && failedInSweep >= maxFailsAfterMoveInSweep)
          ) {
            this.relocAttemptsUsed += 1;
            moved = this.tryRelocateOverlappingSlot(
              activeLen,
              secondK,
              firstK,
              minX,
              minY,
              respectCorridor,
              respectBossCrown,
              respectBossSilhouette,
              respectOwnBody,
              respectFlippedBars,
            );
            if (moved) {
              movedSlotIdx = secondSlotIdx;
              movedOrderIdx = secondK;
            } else {
              failedMask[secondK] = 1;
              if (recordBackoff) {
                backoff[secondSlotIdx] = 6;
                if (this.corridorActive) {
                  corridorBackoff[secondSlotIdx] = 12;
                }
              } else if (respectCorridor && !respectOwnBody) {
                corridorBackoff[secondSlotIdx] = 12;
              }
              this.relocFailedUsed += 1;
              failedInSweep += 1;
            }
          }
          if (moved) {
            movedInSweep += 1;
            if (movedSlotIdx >= 0) {
              relocatedThisFrame[movedSlotIdx] = 1;
            }
            if (movedOrderIdx === ai) {
              break;
            }
          }
        }
      }

      if (movedInSweep === 0) {
        break;
      }

      // Relocated slots are placed strictly overlap-free; if the batch cleared all overlaps,
      // reset backoff (preserving corridorBackoff on slots currently resting inside the corridor
      // so saturated corridor slots do not ping-pong back into full flanks on frame N+1).
      if (!this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        failedMask.fill(0, 0, activeLen);
        backoff.fill(0);
        if (respectCorridor) {
          this.clearNonCorridorBackoff(activeLen);
        }
        break;
      }

      // Slots moved in this batch freed local pockets: run ONE bounded pairwise settling pass
      // after the sweep and only reset backoff when total overlap count actually decreases.
      this.runPairwiseSeparation(
        activeLen,
        minX,
        minY,
        postSweepSepPasses,
        respectCorridor,
        true,
        respectBossCrown,
        respectBossSilhouette,
        respectOwnBody,
      );
      const overlapsAfter = this.countRevealedOverlaps(activeLen, minX, minY);
      if (overlapsAfter < sweepOverlapsBefore) {
        failedMask.fill(0, 0, activeLen);
        backoff.fill(0);
        if (respectCorridor) {
          this.clearNonCorridorBackoff(activeLen);
        }
      }
      if (overlapsAfter === 0) {
        break;
      }
      sweepOverlapsBefore = overlapsAfter;
    }
  }

  private clearNonCorridorBackoff(activeLen: number): void {
    const activeIndices = this.activeIndicesScratch;
    const corridorBackoff = this.corridorBackoffFrames;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (corridorBackoff[slotIdx]! === 0) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (!this.overlapsCorridor(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)) {
        corridorBackoff[slotIdx] = 0;
      }
    }
  }

  private stampBossSilhouetteBackoff(activeLen: number): void {
    const activeIndices = this.activeIndicesScratch;
    const bossSilBackoff = this.bossSilhouetteBackoffFrames;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (bossSilBackoff[slotIdx]! > 0) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (
        this.isBossSilhouetteSubject(slot) &&
        this.overlapsBossSilhouette(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)
      ) {
        bossSilBackoff[slotIdx] = 12;
      }
    }
  }

  private hasOverlappingLargeSyncSlot(activeLen: number, minX: number, minY: number): boolean {
    const activeIndices = this.activeIndicesScratch;
    const largeSync = this.largeFrameSyncOrigin;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (largeSync[slotIdx] !== 1) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (
        this.overlapsOtherRevealed(
          activeLen,
          k,
          slot.x,
          slot.y,
          slot.boxWidth,
          slot.boxHeight,
          minX,
          minY,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  private prepareLargeSyncEscapeHatch(
    activeLen: number,
    minX: number,
    minY: number,
    clearNonCorridor: boolean,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const largeSync = this.largeFrameSyncOrigin;
    const colStartX = this.colStartX;
    const colStartY = this.colStartY;
    const relocBackoff = this.relocBackoffFrames;
    const relocated = this.relocatedThisFrame;
    const corridorBackoff = this.corridorBackoffFrames;
    let preparedAny = false;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (largeSync[slotIdx] !== 1) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (
        !this.overlapsOtherRevealed(
          activeLen,
          k,
          slot.x,
          slot.y,
          slot.boxWidth,
          slot.boxHeight,
          minX,
          minY,
        )
      ) {
        continue;
      }
      colStartX[k] = slot.x;
      colStartY[k] = slot.y;
      relocBackoff[slotIdx] = 0;
      relocated[slotIdx] = 0;
      if (
        clearNonCorridor &&
        corridorBackoff[slotIdx]! > 0 &&
        !this.overlapsCorridor(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)
      ) {
        corridorBackoff[slotIdx] = 0;
      }
      preparedAny = true;
    }
    return preparedAny;
  }

  private clearRelocatedForOverlappingLargeSync(
    activeLen: number,
    minX: number,
    minY: number,
    clearNonCorridor: boolean,
  ): void {
    const activeIndices = this.activeIndicesScratch;
    const largeSync = this.largeFrameSyncOrigin;
    const relocated = this.relocatedThisFrame;
    const corridorBackoff = this.corridorBackoffFrames;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (largeSync[slotIdx] !== 1) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (
        !this.overlapsOtherRevealed(
          activeLen,
          k,
          slot.x,
          slot.y,
          slot.boxWidth,
          slot.boxHeight,
          minX,
          minY,
        )
      ) {
        continue;
      }
      relocated[slotIdx] = 0;
      if (
        clearNonCorridor &&
        corridorBackoff[slotIdx]! > 0 &&
        !this.overlapsCorridor(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)
      ) {
        corridorBackoff[slotIdx] = 0;
      }
    }
  }

  private clearRelocatedForOverlapping(activeLen: number, minX: number, minY: number): void {
    const activeIndices = this.activeIndicesScratch;
    const relocated = this.relocatedThisFrame;
    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (relocated[slotIdx] === 0) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      if (
        this.overlapsOtherRevealed(
          activeLen,
          k,
          slot.x,
          slot.y,
          slot.boxWidth,
          slot.boxHeight,
          minX,
          minY,
        )
      ) {
        relocated[slotIdx] = 0;
      }
    }
  }

  private violatesResidualWideExclusions(
    slot: DamageNumberSlot,
    x: number,
    y: number,
    avoidCorridor: boolean,
  ): boolean {
    const halfW = slot.boxWidth * 0.5;
    const halfH = slot.boxHeight * 0.5;
    if (avoidCorridor && this.corridorActive && this.overlapsCorridor(x, y, halfW, halfH)) {
      return true;
    }
    if (
      this.isBossSilhouetteSubject(slot) &&
      this.overlapsPaddedBossSilhouette(x, y, halfW, halfH)
    ) {
      return true;
    }
    if (slot.hasEntityAnchor && slot.entityRadius > 0) {
      const isBossAnchor = slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
      if (
        this.overlapsEntityBody(
          x,
          y,
          halfW,
          halfH,
          slot.lastTargetX,
          slot.lastTargetY,
          slot.entityRadius,
          isBossAnchor ? 0 : slot.entityTopClearancePx,
          isBossAnchor ? 0 : slot.entityBottomClearancePx,
          isBossAnchor ? 0 : slot.entityBarHalfWidthPx,
        )
      ) {
        return true;
      }
    }
    if (this.nonBossFlippedBarCount > 0 && this.overlapsNonBossFlippedBar(x, y, halfW, halfH)) {
      return true;
    }
    return false;
  }

  private tryPlaceUnrenderedWideInFlightRect(
    activeLen: number,
    uOrderIdx: number,
    minX: number,
    minY: number,
    avoidCorridor: boolean,
  ): boolean {
    const activeIndices = this.activeIndicesScratch;
    const u = this.slots[activeIndices[uOrderIdx]!]!;
    const hasRect = this.colHasRect[uOrderIdx] === 1;
    const rMinX = hasRect ? this.colMinX[uOrderIdx]! : u.x - 240;
    const rMaxX = hasRect ? this.colMaxX[uOrderIdx]! : u.x + 240;
    const rMinY = hasRect ? this.colMinY[uOrderIdx]! : u.y - 240;
    const rMaxY = hasRect ? this.colMaxY[uOrderIdx]! : u.y + 240;
    const checkCorridor = avoidCorridor && this.corridorActive;
    const refX = u.originX;
    const refY = u.originY;

    let bestX = u.x;
    let bestY = u.y;
    let bestDistSq = Number.POSITIVE_INFINITY;

    const midX = (rMinX + rMaxX) * 0.5;
    const spanX = rMaxX - rMinX;
    const colCount = spanX > 2 ? 3 : spanX > 1e-4 ? 2 : 1;
    const edgeSampleCount =
      activeLen > MAX_RESIDUAL_WIDE_EDGE_SAMPLES ? MAX_RESIDUAL_WIDE_EDGE_SAMPLES : activeLen;
    const spanY = rMaxY - rMinY;

    const hasVerticalSpan = spanY > 1e-4;
    const rowSteps = hasVerticalSpan ? 8 : 0;

    for (let ci = 0; ci < colCount; ci += 1) {
      const cx = ci === 0 ? rMinX : ci === 1 ? rMaxX : midX;
      let testedMinY = false;
      let testedMaxY = false;
      // Bounded edge-hugging rows (<= 16 strided samples when activeLen > 16) + 9-row flight sweep.
      // When the vertical flight strip collapses (spanY <= 1e-4), all candidates clamp to rMinY.
      if (hasVerticalSpan) {
        for (let si = 0; si < edgeSampleCount; si += 1) {
          const oi =
            edgeSampleCount === activeLen
              ? si
              : Math.floor((si * activeLen) / edgeSampleCount);
          if (oi === uOrderIdx) {
            continue;
          }
          const other = this.slots[activeIndices[oi]!]!;
          const rawReqY = (u.boxHeight + other.boxHeight) * 0.5 + OVERLAP_GAP_Y;
          const reqY = (minY > rawReqY ? minY : rawReqY) + 0.5;
          for (let dir = -1; dir <= 1; dir += 2) {
            const cy = hasRect ? clamp(other.y + dir * reqY, rMinY, rMaxY) : other.y + dir * reqY;
            if (hasRect) {
              if (cy === rMinY) {
                if (testedMinY) {
                  continue;
                }
                testedMinY = true;
              } else if (cy === rMaxY) {
                if (testedMaxY) {
                  continue;
                }
                testedMaxY = true;
              }
            }
            if (this.violatesResidualWideExclusions(u, cx, cy, checkCorridor)) {
              continue;
            }
            const dx = cx - refX;
            const dy = cy - refY;
            const distSq = dx * dx + dy * dy;
            if (
              distSq < bestDistSq &&
              !this.overlapsOtherRevealed(activeLen, uOrderIdx, cx, cy, u.boxWidth, u.boxHeight, minX, minY)
            ) {
              bestDistSq = distSq;
              bestX = cx;
              bestY = cy;
            }
          }
        }
      }
      for (let r = 0; r <= rowSteps; r += 1) {
        if (r === 0 && testedMinY) {
          continue;
        }
        if (r === 8 && testedMaxY) {
          continue;
        }
        const cy = r === 8 ? rMaxY : rMinY + spanY * (r * 0.125);
        if (this.violatesResidualWideExclusions(u, cx, cy, checkCorridor)) {
          continue;
        }
        const dx = cx - refX;
        const dy = cy - refY;
        const distSq = dx * dx + dy * dy;
        if (
          distSq < bestDistSq &&
          !this.overlapsOtherRevealed(activeLen, uOrderIdx, cx, cy, u.boxWidth, u.boxHeight, minX, minY)
        ) {
          bestDistSq = distSq;
          bestX = cx;
          bestY = cy;
        }
      }
    }

    if (bestDistSq < Number.POSITIVE_INFINITY) {
      u.sepOffsetX += bestX - u.x;
      u.sepOffsetY += bestY - u.y;
      u.x = bestX;
      u.y = bestY;
      return true;
    }
    return false;
  }

  private resolveResidualUnrenderedWideOverlaps(
    activeLen: number,
    minX: number,
    minY: number,
    preferOutsideCorridor: boolean,
  ): void {
    const activeIndices = this.activeIndicesScratch;
    let hasUnrenderedWide = false;
    for (let k = 0; k < activeLen; k += 1) {
      const s = this.slots[activeIndices[k]!]!;
      if (!s.rendered && s.boxWidth > STD_POPUP_MAX_WIDTH) {
        hasUnrenderedWide = true;
        break;
      }
    }
    if (!hasUnrenderedWide) {
      return;
    }

    const preferCorridorNow = preferOutsideCorridor && this.corridorActive;
    let pass1Calls = 0;
    let totalPlacementCalls = 0;

    // Pass 1: Directly place any still-overlapping unrendered wide plate into an open pocket
    // across its full flight rect (0 visible jump since !rendered), under strict per-frame budget.
    for (
      let k = 0;
      k < activeLen &&
      pass1Calls < MAX_RESIDUAL_WIDE_PASS1_CALLS &&
      totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
      k += 1
    ) {
      const s = this.slots[activeIndices[k]!]!;
      if (s.rendered || s.boxWidth <= STD_POPUP_MAX_WIDTH) {
        continue;
      }
      if (
        !this.overlapsOtherRevealed(activeLen, k, s.x, s.y, s.boxWidth, s.boxHeight, minX, minY)
      ) {
        continue;
      }
      let placed = false;
      if (
        preferCorridorNow &&
        pass1Calls < MAX_RESIDUAL_WIDE_PASS1_CALLS &&
        totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS
      ) {
        pass1Calls += 1;
        totalPlacementCalls += 1;
        placed = this.tryPlaceUnrenderedWideInFlightRect(activeLen, k, minX, minY, true);
      }
      if (
        !placed &&
        pass1Calls < MAX_RESIDUAL_WIDE_PASS1_CALLS &&
        totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS
      ) {
        pass1Calls += 1;
        totalPlacementCalls += 1;
        placed = this.tryPlaceUnrenderedWideInFlightRect(activeLen, k, minX, minY, false);
      }
      if (placed && !this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        return;
      }
    }

    if (
      totalPlacementCalls >= MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS ||
      !this.hasAnyRevealedOverlap(activeLen, minX, minY)
    ) {
      return;
    }

    // Pass 2: If a newly spawned/unrendered wide plate displaced rendered wide plates into a
    // <=136px deadlock (e.g. [R26-3] Test A frame 5), vacate the unrendered wide plate into an
    // open flight-rect pocket while letting an overlapping rendered wide plate take its vacated
    // spot strictly within MAX_STD_FRAME_DISP (136px) of colStartX/Y and active exclusions,
    // strictly bounded by per-frame pair/swap/placement budgets to prevent O(N^5) stalls.
    const colStartX = this.colStartX;
    const colStartY = this.colStartY;
    const colHasRect = this.colHasRect;
    const colMinX = this.colMinX;
    const colMaxX = this.colMaxX;
    const colMinY = this.colMinY;
    const colMaxY = this.colMaxY;
    const triedX = this.residualPartnerTriedX;
    const triedY = this.residualPartnerTriedY;

    let pairChecks = 0;
    let swapTrials = 0;
    let overlapProbes = 0;

    for (
      let ai = activeLen - 1;
      ai >= 1 &&
      pairChecks < MAX_RESIDUAL_WIDE_PAIR_CHECKS &&
      swapTrials < MAX_RESIDUAL_WIDE_SWAP_TRIALS &&
      overlapProbes < MAX_RESIDUAL_WIDE_OVERLAP_PROBES &&
      totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
      ai -= 1
    ) {
      const a = this.slots[activeIndices[ai]!]!;
      for (
        let bi = ai - 1;
        bi >= 0 &&
        pairChecks < MAX_RESIDUAL_WIDE_PAIR_CHECKS &&
        swapTrials < MAX_RESIDUAL_WIDE_SWAP_TRIALS &&
        overlapProbes < MAX_RESIDUAL_WIDE_OVERLAP_PROBES &&
        totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
        bi -= 1
      ) {
        const b = this.slots[activeIndices[bi]!]!;
        if (a.boxWidth <= STD_POPUP_MAX_WIDTH && b.boxWidth <= STD_POPUP_MAX_WIDTH) {
          continue;
        }
        const rawReqX = (a.boxWidth + b.boxWidth) * 0.5 + OVERLAP_GAP_X;
        const reqX = minX > rawReqX ? minX : rawReqX;
        const dx = b.x - a.x;
        if ((dx < 0 ? -dx : dx) >= reqX - 1e-4) {
          continue;
        }
        const rawReqY = (a.boxHeight + b.boxHeight) * 0.5 + OVERLAP_GAP_Y;
        const reqY = minY > rawReqY ? minY : rawReqY;
        const dy = b.y - a.y;
        if ((dy < 0 ? -dy : dy) >= reqY - 1e-4) {
          continue;
        }
        pairChecks += 1;

        let resolvedPair = false;
        for (
          let ui = activeLen - 1;
          ui >= 0 &&
          !resolvedPair &&
          swapTrials < MAX_RESIDUAL_WIDE_SWAP_TRIALS &&
          overlapProbes < MAX_RESIDUAL_WIDE_OVERLAP_PROBES &&
          totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
          ui -= 1
        ) {
          if (ui === ai || ui === bi) {
            continue;
          }
          const u = this.slots[activeIndices[ui]!]!;
          if (u.rendered || u.boxWidth <= STD_POPUP_MAX_WIDTH) {
            continue;
          }
          const origUx = u.x;
          const origUy = u.y;
          const origUsepX = u.sepOffsetX;
          const origUsepY = u.sepOffsetY;

          for (
            let role = 0;
            role < 2 &&
            !resolvedPair &&
            swapTrials < MAX_RESIDUAL_WIDE_SWAP_TRIALS &&
            overlapProbes < MAX_RESIDUAL_WIDE_OVERLAP_PROBES &&
            totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
            role += 1
          ) {
            const moverIdx = role === 0 ? ai : bi;
            const partnerIdx = role === 0 ? bi : ai;
            const mover = role === 0 ? a : b;
            const partner = role === 0 ? b : a;
            if (mover.boxWidth <= STD_POPUP_MAX_WIDTH) {
              continue;
            }
            const mHasRect = colHasRect[moverIdx] === 1;
            const mTargetX = mHasRect ? clamp(origUx, colMinX[moverIdx]!, colMaxX[moverIdx]!) : origUx;
            const mTargetY = mHasRect ? clamp(origUy, colMinY[moverIdx]!, colMaxY[moverIdx]!) : origUy;
            const mFdx = mTargetX - colStartX[moverIdx]!;
            const mFdy = mTargetY - colStartY[moverIdx]!;
            if (mFdx * mFdx + mFdy * mFdy > MAX_STD_FRAME_DISP_SQ) {
              continue;
            }
            if (this.violatesResidualWideExclusions(mover, mTargetX, mTargetY, preferCorridorNow)) {
              continue;
            }
            if (overlapProbes >= MAX_RESIDUAL_WIDE_OVERLAP_PROBES) {
              break;
            }
            overlapProbes += 1;
            if (
              this.overlapsOtherRevealed(
                activeLen,
                moverIdx,
                mTargetX,
                mTargetY,
                mover.boxWidth,
                mover.boxHeight,
                minX,
                minY,
                ui,
              )
            ) {
              continue;
            }

            const origMx = mover.x;
            const origMy = mover.y;
            const origMsepX = mover.sepOffsetX;
            const origMsepY = mover.sepOffsetY;
            const origPx = partner.x;
            const origPy = partner.y;
            const origPsepX = partner.sepOffsetX;
            const origPsepY = partner.sepOffsetY;

            mover.sepOffsetX += mTargetX - origMx;
            mover.sepOffsetY += mTargetY - origMy;
            mover.x = mTargetX;
            mover.y = mTargetY;

            const pHasRect = colHasRect[partnerIdx] === 1;
            const pMinX = pHasRect ? colMinX[partnerIdx]! : origPx - 180;
            const pMaxX = pHasRect ? colMaxX[partnerIdx]! : origPx + 180;
            const pMinY = pHasRect ? colMinY[partnerIdx]! : origPy - 180;
            const pMaxY = pHasRect ? colMaxY[partnerIdx]! : origPy + 180;
            const pStartX = colStartX[partnerIdx]!;
            const pStartY = colStartY[partnerIdx]!;
            let triedCount = 0;

            for (
              let pc = 0;
              pc < 6 &&
              !resolvedPair &&
              swapTrials < MAX_RESIDUAL_WIDE_SWAP_TRIALS &&
              overlapProbes < MAX_RESIDUAL_WIDE_OVERLAP_PROBES &&
              totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS;
              pc += 1
            ) {
              let rawPx = origPx;
              let rawPy = origPy;
              switch (pc) {
                case 0: break;
                case 1: rawPx = pStartX; rawPy = pStartY; break;
                case 2: rawPx = pMinX; rawPy = origPy; break;
                case 3: rawPx = pMaxX; rawPy = origPy; break;
                case 4: rawPx = pMinX; rawPy = pStartY; break;
                default: rawPx = pMaxX; rawPy = pStartY; break;
              }
              const candPx = pHasRect ? clamp(rawPx, pMinX, pMaxX) : rawPx;
              const candPy = pHasRect ? clamp(rawPy, pMinY, pMaxY) : rawPy;
              let isDuplicate = false;
              for (let ti = 0; ti < triedCount; ti += 1) {
                if (triedX[ti] === candPx && triedY[ti] === candPy) {
                  isDuplicate = true;
                  break;
                }
              }
              if (isDuplicate) {
                continue;
              }
              triedX[triedCount] = candPx;
              triedY[triedCount] = candPy;
              triedCount += 1;

              const pFdx = candPx - pStartX;
              const pFdy = candPy - pStartY;
              if (pFdx * pFdx + pFdy * pFdy > MAX_STD_FRAME_DISP_SQ) {
                continue;
              }
              const partnerMoved = candPx !== origPx || candPy !== origPy;
              if (
                partnerMoved &&
                this.violatesResidualWideExclusions(partner, candPx, candPy, preferCorridorNow)
              ) {
                continue;
              }
              if (overlapProbes >= MAX_RESIDUAL_WIDE_OVERLAP_PROBES) {
                break;
              }
              overlapProbes += 1;
              if (
                this.overlapsOtherRevealed(
                  activeLen,
                  partnerIdx,
                  candPx,
                  candPy,
                  partner.boxWidth,
                  partner.boxHeight,
                  minX,
                  minY,
                  ui,
                )
              ) {
                continue;
              }

              swapTrials += 1;
              partner.sepOffsetX = origPsepX + (candPx - origPx);
              partner.sepOffsetY = origPsepY + (candPy - origPy);
              partner.x = candPx;
              partner.y = candPy;

              let placedU = false;
              if (
                preferCorridorNow &&
                totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS
              ) {
                totalPlacementCalls += 1;
                placedU = this.tryPlaceUnrenderedWideInFlightRect(activeLen, ui, minX, minY, true);
              }
              if (
                !placedU &&
                totalPlacementCalls < MAX_RESIDUAL_WIDE_TOTAL_PLACEMENTS
              ) {
                totalPlacementCalls += 1;
                placedU = this.tryPlaceUnrenderedWideInFlightRect(activeLen, ui, minX, minY, false);
              }
              if (placedU) {
                resolvedPair = true;
              } else {
                u.x = origUx;
                u.y = origUy;
                u.sepOffsetX = origUsepX;
                u.sepOffsetY = origUsepY;
              }
            }

            if (!resolvedPair) {
              mover.x = origMx;
              mover.y = origMy;
              mover.sepOffsetX = origMsepX;
              mover.sepOffsetY = origMsepY;
              partner.x = origPx;
              partner.y = origPy;
              partner.sepOffsetX = origPsepX;
              partner.sepOffsetY = origPsepY;
            }
          }
        }

        if (resolvedPair && !this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
          return;
        }
      }
    }
  }

  private resolveActiveCollisions(): void {
    const activeIndices = this.activeIndicesScratch;
    activeIndices.length = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.active && !isSlotPoisonedOrExpired(slot) && slot.revealDelayMs <= 0) {
        activeIndices.push(i);
      }
    }
    const corridorJustActivated = this.corridorJustActivated;
    this.corridorJustActivated = false;
    const bossSilhouetteJustActivated = this.bossSilhouetteJustActivated;
    this.bossSilhouetteJustActivated = false;
    const activeLen = activeIndices.length;
    if (
      activeLen === 0 ||
      (activeLen < 2 &&
        !this.corridorActive &&
        !this.bossSilhouetteActive &&
        this.nonBossFlippedBarCount === 0)
    ) {
      this.hasFrameSyncOrigin.fill(0);
      this.largeFrameSyncOrigin.fill(0);
      return;
    }

    // Precompute per-slot flight bounds & frame-start coords once across all separation passes
    const colMinX = this.colMinX;
    const colMaxX = this.colMaxX;
    const colMinY = this.colMinY;
    const colMaxY = this.colMaxY;
    const colStartX = this.colStartX;
    const colStartY = this.colStartY;
    const frameSyncOriginX = this.frameSyncOriginX;
    const frameSyncOriginY = this.frameSyncOriginY;
    const hasFrameSyncOrigin = this.hasFrameSyncOrigin;
    const largeFrameSyncOrigin = this.largeFrameSyncOrigin;
    const colHasRect = this.colHasRect;
    const scratchA = this.flightRectScratchA;
    let anyCanFitOutsideCorridor = false;
    let anyBossAnchor = false;
    let anyNonBossAnchor = false;
    let anyBossSilhouetteSubject = false;
    let hadLargeFrameSyncOrigin = false;

    for (let k = 0; k < activeLen; k += 1) {
      const slotIdx = activeIndices[k]!;
      const slot = this.slots[slotIdx]!;
      if (hasFrameSyncOrigin[slotIdx] === 1) {
        colStartX[k] = frameSyncOriginX[slotIdx]!;
        colStartY[k] = frameSyncOriginY[slotIdx]!;
        hasFrameSyncOrigin[slotIdx] = 0;
        if (largeFrameSyncOrigin[slotIdx] === 1) {
          hadLargeFrameSyncOrigin = true;
        }
      } else {
        colStartX[k] = slot.x;
        colStartY[k] = slot.y;
        largeFrameSyncOrigin[slotIdx] = 0;
      }
      const slotIsLargeBoss =
        slot.hasEntityAnchor && slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
      if (!anyBossAnchor && slotIsLargeBoss) {
        anyBossAnchor = true;
      } else if (!anyNonBossAnchor && slot.hasEntityAnchor && slot.entityRadius > 0 && !slotIsLargeBoss) {
        anyNonBossAnchor = true;
      }
      if (!anyBossSilhouetteSubject && this.bossSilhouetteActive && !slotIsLargeBoss) {
        anyBossSilhouetteSubject = true;
      }
      const rect = this.fillSlotFlightRect(slot, scratchA);
      if (rect !== null) {
        colHasRect[k] = 1;
        colMinX[k] = rect.minX;
        colMaxX[k] = rect.maxX;
        colMinY[k] = rect.minY;
        colMaxY[k] = rect.maxY;
        if (
          this.corridorActive &&
          !anyCanFitOutsideCorridor &&
          this.canAvoidCorridor(
            slot.boxWidth * 0.5,
            slot.boxHeight * 0.5,
            rect.minX,
            rect.maxX,
            rect.maxY,
          )
        ) {
          anyCanFitOutsideCorridor = true;
        }
      } else {
        colHasRect[k] = 0;
        if (
          this.corridorActive &&
          !anyCanFitOutsideCorridor &&
          this.canAvoidCorridor(
            slot.boxWidth * 0.5,
            slot.boxHeight * 0.5,
            Number.NEGATIVE_INFINITY,
            Number.POSITIVE_INFINITY,
            Number.POSITIVE_INFINITY,
          )
        ) {
          anyCanFitOutsideCorridor = true;
        }
      }
    }

    const minX = this.config.minSpacingX;
    const minY = this.config.minSpacingY;
    const useCorridor = this.corridorActive && anyCanFitOutsideCorridor;
    const respectBoss = anyBossAnchor || anyBossSilhouetteSubject;

    this.relocAttemptsUsed = 0;
    this.relocFailedUsed = 0;
    this.relocatedThisFrame.fill(0);

    if (anyBossSilhouetteSubject) {
      const bossSilBackoff = this.bossSilhouetteBackoffFrames;
      let bossEvictFails = 0;
      const maxBossEvictFails = 6;
      for (let k = 0; k < activeLen && bossEvictFails < maxBossEvictFails; k += 1) {
        const slotIdx = activeIndices[k]!;
        if (bossSilBackoff[slotIdx]! > 0) {
          continue;
        }
        const slot = this.slots[slotIdx]!;
        if (
          this.isBossSilhouetteSubject(slot) &&
          this.overlapsBossSilhouette(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)
        ) {
          if (
            this.tryRelocateSlotOutOfBossSilhouette(
              activeLen,
              k,
              minX,
              minY,
              useCorridor,
              bossSilhouetteJustActivated,
            )
          ) {
            this.relocatedThisFrame[slotIdx] = 1;
          } else {
            bossSilBackoff[slotIdx] = 12;
            bossEvictFails += 1;
          }
        }
      }
    }

    if (!useCorridor) {
      if (activeLen < 2) {
        if (this.nonBossFlippedBarCount > 0) {
          this.evictSlotsFromNonBossFlippedBars(activeLen, minX, minY, false);
        }
        hasFrameSyncOrigin.fill(0);
        largeFrameSyncOrigin.fill(0);
        return;
      }
      const respectOwnBodyNow = anyNonBossAnchor && activeLen <= 32;
      const respectAnyEntity = respectBoss || respectOwnBodyNow;
      const hasFlippedBars = this.nonBossFlippedBarCount > 0;
      const hasConstrainedReloc = respectAnyEntity || hasFlippedBars;
      this.runPairwiseSeparation(
        activeLen,
        minX,
        minY,
        32,
        false,
        true,
        anyBossAnchor,
        anyBossSilhouetteSubject,
        respectOwnBodyNow,
      );
      // Targeted zero-GC post-pass relocation: bounded per-frame budget + failedRelocMask +
      // cross-frame relocBackoffFrames prevent both O(N^3) blowup and repeat-frame wasted scans.
      this.runPostPassRelocation(
        activeLen,
        minX,
        minY,
        false,
        !hasConstrainedReloc,
        hasConstrainedReloc ? 20 : 32,
        hasConstrainedReloc ? 8 : 14,
        anyBossAnchor,
        anyBossSilhouetteSubject,
        respectOwnBodyNow,
      );
      // Final pairwise settling if a deep vertical stack still has residual micro-penetration
      // after bounded relocation (bounded by circular MAX_STD_FRAME_DISP, zero extra reloc probes).
      if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        if (respectAnyEntity) {
          if (respectOwnBodyNow && respectBoss) {
            // Relax non-Boss own-body directly while preserving higher-priority Boss constraints
            // instead of stalling for 24 allowFlip=false passes with own-body still active.
            this.runPairwiseSeparation(
              activeLen,
              minX,
              minY,
              24,
              false,
              true,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
            this.runPostPassRelocation(
              activeLen,
              minX,
              minY,
              false,
              false,
              26,
              10,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
            if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
              this.runPairwiseSeparation(
                activeLen,
                minX,
                minY,
                24,
                false,
                false,
                anyBossAnchor,
                anyBossSilhouetteSubject,
                false,
              );
            }
          } else {
            this.runPairwiseSeparation(
              activeLen,
              minX,
              minY,
              24,
              false,
              false,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              respectOwnBodyNow,
            );
          }
          if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
            this.relocAttemptsUsed = 0;
            this.relocFailedUsed = 0;
            this.clearRelocatedForOverlapping(activeLen, minX, minY);
            this.runPairwiseSeparation(activeLen, minX, minY, 24, false, true, false, false, false);
            this.runPostPassRelocation(activeLen, minX, minY, false, true, 32, 14, false, false, false, false);
            if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
              this.runPairwiseSeparation(activeLen, minX, minY, 32, false, false, false, false, false);
            }
            if (
              anyBossSilhouetteSubject &&
              !(hadLargeFrameSyncOrigin && this.hasOverlappingLargeSyncSlot(activeLen, minX, minY))
            ) {
              this.stampBossSilhouetteBackoff(activeLen);
            }
          }
        } else if (hasFlippedBars) {
          this.relocAttemptsUsed = 0;
          this.relocFailedUsed = 0;
          this.clearRelocatedForOverlapping(activeLen, minX, minY);
          this.runPairwiseSeparation(activeLen, minX, minY, 24, false, true, false, false, false);
          this.runPostPassRelocation(activeLen, minX, minY, false, true, 32, 14, false, false, false, false);
          if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
            this.runPairwiseSeparation(activeLen, minX, minY, 32, false, false, false, false, false);
          }
        } else {
          this.runPairwiseSeparation(activeLen, minX, minY, 48, false, false, false, false, false);
        }
      }
      // Escape hatch for preserved large-sync deadlocks ([R63-R2], [R68-D2]): ONLY fire when at
      // least one currently overlapping revealed slot experienced a >= 116px setBounds/sync shift
      // (leaving <= 20px of MAX_STD_FRAME_DISP budget), and ONLY re-anchor colStartX/Y & clear
      // backoff/relocated flags for those overlapping large-sync slots (NEVER clear pool-wide
      // relocBackoffFrames or re-anchor non-sync / moderate-follow slots).
      if (
        hadLargeFrameSyncOrigin &&
        this.prepareLargeSyncEscapeHatch(activeLen, minX, minY, false)
      ) {
        this.relocAttemptsUsed = 0;
        this.relocFailedUsed = 0;
        if (respectAnyEntity) {
          this.runPairwiseSeparation(
            activeLen,
            minX,
            minY,
            24,
            false,
            true,
            anyBossAnchor,
            anyBossSilhouetteSubject,
            respectOwnBodyNow,
          );
          this.runPostPassRelocation(
            activeLen,
            minX,
            minY,
            false,
            false,
            20,
            8,
            anyBossAnchor,
            anyBossSilhouetteSubject,
            respectOwnBodyNow,
          );
          if (respectOwnBodyNow && respectBoss && this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
            this.runPairwiseSeparation(
              activeLen,
              minX,
              minY,
              24,
              false,
              true,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
            this.runPostPassRelocation(
              activeLen,
              minX,
              minY,
              false,
              false,
              26,
              10,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
          }
        }
        if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
          this.relocAttemptsUsed = 0;
          this.relocFailedUsed = 0;
          this.clearRelocatedForOverlappingLargeSync(activeLen, minX, minY, false);
          this.runPairwiseSeparation(activeLen, minX, minY, 24, false, true, false, false, false);
          this.runPostPassRelocation(activeLen, minX, minY, false, true, 32, 14, false, false, false, false);
          if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
            this.runPairwiseSeparation(activeLen, minX, minY, 32, false, false, false, false, false);
          }
        }
        if (anyBossSilhouetteSubject) {
          this.stampBossSilhouetteBackoff(activeLen);
        }
      }
      if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        this.resolveResidualUnrenderedWideOverlaps(activeLen, minX, minY, false);
      }
      if (this.nonBossFlippedBarCount > 0) {
        this.evictSlotsFromNonBossFlippedBars(activeLen, minX, minY, false);
      }
      hasFrameSyncOrigin.fill(0);
      largeFrameSyncOrigin.fill(0);
      return;
    }

    // Evict active slots currently overlapping the corridor onto nearby flanks, gated by
    // cross-frame corridorBackoffFrames and a per-frame failed-eviction cap ([R22-6]).
    const corridorBackoff = this.corridorBackoffFrames;
    let corridorEvictFails = 0;
    const maxCorridorEvictFails = 6;
    for (let k = 0; k < activeLen && corridorEvictFails < maxCorridorEvictFails; k += 1) {
      const slotIdx = activeIndices[k]!;
      if (corridorBackoff[slotIdx]! > 0) {
        continue;
      }
      const slot = this.slots[slotIdx]!;
      const halfW = slot.boxWidth * 0.5;
      const halfH = slot.boxHeight * 0.5;
      if (!this.overlapsCorridor(slot.x, slot.y, halfW, halfH)) {
        continue;
      }
      const hasRect = colHasRect[k] === 1;
      const rMinX = hasRect ? colMinX[k]! : Number.NEGATIVE_INFINITY;
      const rMaxX = hasRect ? colMaxX[k]! : Number.POSITIVE_INFINITY;
      const rMaxY = hasRect ? colMaxY[k]! : Number.POSITIVE_INFINITY;
      if (!this.canAvoidCorridor(halfW, halfH, rMinX, rMaxX, rMaxY)) {
        continue;
      }
      if (
        this.tryRelocateSlotOutOfCorridor(
          activeLen,
          k,
          minX,
          minY,
          corridorJustActivated,
        )
      ) {
        this.relocatedThisFrame[slotIdx] = 1;
      } else {
        corridorBackoff[slotIdx] = 12;
        corridorEvictFails += 1;
      }
    }
    if (activeLen < 2) {
      if (this.nonBossFlippedBarCount > 0) {
        this.evictSlotsFromNonBossFlippedBars(activeLen, minX, minY, true);
      }
      hasFrameSyncOrigin.fill(0);
      largeFrameSyncOrigin.fill(0);
      return;
    }

    // During active Boss corridor exclusion, keep non-Boss own-body walls active for all
    // normal/burst densities (<= 32 popups), relaxing under synthetic 48-64 corridor saturation
    // where flanks are physically full and corridor relaxation immediately supersedes them.
    const corridorRespectOwnBody = anyNonBossAnchor && activeLen <= 32;
    this.runPairwiseSeparation(
      activeLen,
      minX,
      minY,
      32,
      true,
      true,
      anyBossAnchor,
      anyBossSilhouetteSubject,
      corridorRespectOwnBody,
    );

    // Constrained post-pass shares the per-frame budget with the relaxed fallback below and
    // records corridorBackoff (not relocBackoff) while still respecting cross-frame backoff.
    this.runPostPassRelocation(
      activeLen,
      minX,
      minY,
      true,
      false,
      respectBoss ? 14 : 18,
      respectBoss ? 5 : 6,
      anyBossAnchor,
      anyBossSilhouetteSubject,
      corridorRespectOwnBody,
    );

    // Relax lower-priority non-Boss own-body BEFORE relaxing Boss entrance corridor walls so
    // tight flank bursts settle cleanly outside the corridor without spurious corridor breaches.
    if (corridorRespectOwnBody && this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
      this.runPairwiseSeparation(
        activeLen,
        minX,
        minY,
        24,
        true,
        true,
        anyBossAnchor,
        anyBossSilhouetteSubject,
        false,
      );
      this.runPostPassRelocation(
        activeLen,
        minX,
        minY,
        true,
        false,
        respectBoss ? 18 : 22,
        respectBoss ? 7 : 8,
        anyBossAnchor,
        anyBossSilhouetteSubject,
        false,
      );
    }

    // Saturation safety net: if both flanks are physically full and an overlap still remains,
    // relax corridor walls so we never trade corridor aesthetics for overlapping numbers.
    // Preserves relocBackoffFrames across frames ([R24-6a]) and shares the 14-failure frame cap.
    // After relaxed separation/relocation completes, stamp corridorBackoff=12 on slots currently
    // intersecting the corridor so frame N+1 does not immediately re-evict them into saturated flanks ([R31-D1c]).
    if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
      const relaxAfterCorridor = respectBoss || this.nonBossFlippedBarCount > 0;
      this.runPairwiseSeparation(
        activeLen,
        minX,
        minY,
        24,
        false,
        true,
        anyBossAnchor,
        anyBossSilhouetteSubject,
      );
      this.runPostPassRelocation(
        activeLen,
        minX,
        minY,
        false,
        !relaxAfterCorridor,
        relaxAfterCorridor ? 24 : 32,
        relaxAfterCorridor ? 9 : 14,
        anyBossAnchor,
        anyBossSilhouetteSubject,
      );
      if (relaxAfterCorridor && this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        this.clearRelocatedForOverlapping(activeLen, minX, minY);
        this.runPairwiseSeparation(activeLen, minX, minY, 24, false, true, false, false);
        this.runPostPassRelocation(activeLen, minX, minY, false, true, 32, 14, false, false, false, false);
        if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
          this.runPairwiseSeparation(activeLen, minX, minY, 32, false, false, false, false);
        }
        if (
          anyBossSilhouetteSubject &&
          !(hadLargeFrameSyncOrigin && this.hasOverlappingLargeSyncSlot(activeLen, minX, minY))
        ) {
          this.stampBossSilhouetteBackoff(activeLen);
        }
      }
      for (let k = 0; k < activeLen; k += 1) {
        const slotIdx = activeIndices[k]!;
        if (corridorBackoff[slotIdx]! > 0) {
          continue;
        }
        const slot = this.slots[slotIdx]!;
        if (this.overlapsCorridor(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)) {
          corridorBackoff[slotIdx] = 12;
        }
      }
    }
    // Corridor-aware escape hatch for preserved large-sync deadlocks ([R63-R2], [R68-D2]):
    // ONLY fire when at least one currently overlapping revealed slot experienced a >= 116px
    // setBounds/sync shift (leaving <= 20px of MAX_STD_FRAME_DISP budget), and ONLY re-anchor
    // colStartX/Y & clear backoff/relocated flags for those overlapping large-sync slots (NEVER
    // clear pool-wide relocBackoffFrames or re-anchor non-sync / moderate-follow slots).
    if (
      hadLargeFrameSyncOrigin &&
      this.prepareLargeSyncEscapeHatch(activeLen, minX, minY, true)
    ) {
      this.relocAttemptsUsed = 0;
      this.relocFailedUsed = 0;

      let fallbackCorrEvictFails = 0;
      for (let k = 0; k < activeLen && fallbackCorrEvictFails < maxCorridorEvictFails; k += 1) {
        const slotIdx = activeIndices[k]!;
        if (largeFrameSyncOrigin[slotIdx] !== 1) {
          continue;
        }
        const slot = this.slots[slotIdx]!;
        const halfW = slot.boxWidth * 0.5;
        const halfH = slot.boxHeight * 0.5;
        if (
          !this.overlapsCorridor(slot.x, slot.y, halfW, halfH) ||
          !this.overlapsOtherRevealed(
            activeLen,
            k,
            slot.x,
            slot.y,
            slot.boxWidth,
            slot.boxHeight,
            minX,
            minY,
          )
        ) {
          continue;
        }
        const hasRect = colHasRect[k] === 1;
        const rMinX = hasRect ? colMinX[k]! : Number.NEGATIVE_INFINITY;
        const rMaxX = hasRect ? colMaxX[k]! : Number.POSITIVE_INFINITY;
        const rMaxY = hasRect ? colMaxY[k]! : Number.POSITIVE_INFINITY;
        if (!this.canAvoidCorridor(halfW, halfH, rMinX, rMaxX, rMaxY)) {
          continue;
        }
        if (this.tryRelocateSlotOutOfCorridor(activeLen, k, minX, minY, false)) {
          this.relocatedThisFrame[slotIdx] = 1;
          corridorBackoff[slotIdx] = 0;
        } else {
          corridorBackoff[slotIdx] = 12;
          fallbackCorrEvictFails += 1;
        }
      }

      if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
        const fallbackRespectEntity = respectBoss || corridorRespectOwnBody;
        if (fallbackRespectEntity) {
          this.runPairwiseSeparation(
            activeLen,
            minX,
            minY,
            24,
            true,
            true,
            anyBossAnchor,
            anyBossSilhouetteSubject,
            corridorRespectOwnBody,
          );
          this.runPostPassRelocation(
            activeLen,
            minX,
            minY,
            true,
            false,
            24,
            10,
            anyBossAnchor,
            anyBossSilhouetteSubject,
            corridorRespectOwnBody,
          );
          if (
            corridorRespectOwnBody &&
            respectBoss &&
            this.hasAnyRevealedOverlap(activeLen, minX, minY)
          ) {
            this.runPairwiseSeparation(
              activeLen,
              minX,
              minY,
              24,
              true,
              true,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
            this.runPostPassRelocation(
              activeLen,
              minX,
              minY,
              true,
              false,
              28,
              12,
              anyBossAnchor,
              anyBossSilhouetteSubject,
              false,
            );
          }
        }
        if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
          this.relocAttemptsUsed = 0;
          this.relocFailedUsed = 0;
          this.clearRelocatedForOverlappingLargeSync(activeLen, minX, minY, true);
          this.runPairwiseSeparation(activeLen, minX, minY, 24, true, true, false, false, false);
          this.runPostPassRelocation(activeLen, minX, minY, true, false, 32, 14, false, false, false);
        }
        if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
          this.relocAttemptsUsed = 0;
          this.relocFailedUsed = 0;
          this.clearRelocatedForOverlappingLargeSync(activeLen, minX, minY, false);
          this.runPairwiseSeparation(activeLen, minX, minY, 24, false, true, false, false, false);
          this.runPostPassRelocation(activeLen, minX, minY, false, true, 32, 14, false, false, false, false);
          if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
            this.runPairwiseSeparation(activeLen, minX, minY, 32, false, false, false, false, false);
          }
        }
      }
      if (anyBossSilhouetteSubject) {
        this.stampBossSilhouetteBackoff(activeLen);
      }
      for (let k = 0; k < activeLen; k += 1) {
        const slotIdx = activeIndices[k]!;
        if (corridorBackoff[slotIdx]! > 0) {
          continue;
        }
        const slot = this.slots[slotIdx]!;
        if (this.overlapsCorridor(slot.x, slot.y, slot.boxWidth * 0.5, slot.boxHeight * 0.5)) {
          corridorBackoff[slotIdx] = 12;
        }
      }
    }
    if (this.hasAnyRevealedOverlap(activeLen, minX, minY)) {
      this.resolveResidualUnrenderedWideOverlaps(activeLen, minX, minY, true);
    }
    if (this.nonBossFlippedBarCount > 0) {
      this.evictSlotsFromNonBossFlippedBars(activeLen, minX, minY, true);
    }
    hasFrameSyncOrigin.fill(0);
    largeFrameSyncOrigin.fill(0);
  }

  private runPairwiseSeparation(
    activeLen: number,
    minX: number,
    minY: number,
    maxPasses: number,
    respectCorridor = false,
    allowFlip = true,
    respectBossCrown = false,
    respectBossSilhouette = false,
    respectOwnBody = false,
  ): void {
    const activeIndices = this.activeIndicesScratch;
    const colMinX = this.colMinX;
    const colMaxX = this.colMaxX;
    const colMinY = this.colMinY;
    const colMaxY = this.colMaxY;
    const colHasRect = this.colHasRect;
    const scratchA = this.flightRectScratchA;
    const scratchB = this.flightRectScratchB;
    const partial = this.partialSepScratch;

    for (let pass = 0; pass < maxPasses; pass += 1) {
      let movedAny = false;
      const allowUnjamFlip =
        allowFlip &&
        (pass === 6 || pass === 10 || pass === 14 || pass === 18 || pass === 22 || pass === 26);
      const flipTargetOrdinal = allowUnjamFlip ? ((pass - 6) >> 2) : 0;
      let flipEligibleSeen = 0;
      let flippedOneThisPass = false;
      for (let ai = 0; ai < activeLen; ai += 1) {
        const a = this.slots[activeIndices[ai]!]!;
        const aBoxW = a.boxWidth;
        const aBoxH = a.boxHeight;
        for (let bi = ai + 1; bi < activeLen; bi += 1) {
          const b = this.slots[activeIndices[bi]!]!;
          const rawReqX = (aBoxW + b.boxWidth) * 0.5 + OVERLAP_GAP_X;
          const reqX = minX > rawReqX ? minX : rawReqX;
          const dx = b.x - a.x;
          const absDx = dx < 0 ? -dx : dx;
          if (absDx >= reqX) {
            continue;
          }
          const rawReqY = (aBoxH + b.boxHeight) * 0.5 + OVERLAP_GAP_Y;
          const reqY = minY > rawReqY ? minY : rawReqY;
          const dy = b.y - a.y;
          const absDy = dy < 0 ? -dy : dy;
          if (absDy >= reqY) {
            continue;
          }

          let rectA: SafeRect | null = null;
          if (respectCorridor) {
            rectA = this.applyCorridorBoundsToRect(
              a,
              colHasRect[ai] === 1,
              colMinX[ai]!,
              colMaxX[ai]!,
              colMinY[ai]!,
              colMaxY[ai]!,
              scratchA,
            );
          } else if (colHasRect[ai] === 1) {
            scratchA.minX = colMinX[ai]!;
            scratchA.maxX = colMaxX[ai]!;
            scratchA.minY = colMinY[ai]!;
            scratchA.maxY = colMaxY[ai]!;
            rectA = scratchA;
          }
          if (respectBossCrown) {
            rectA = this.applyBossCrownBoundsToRect(a, rectA, scratchA);
          }
          if (respectBossSilhouette) {
            rectA = this.applyBossSilhouetteBoundsToRect(a, rectA, scratchA);
          }
          if (respectOwnBody) {
            rectA = this.applyOwnBodyBoundsToRect(a, rectA, scratchA);
          }
          let rectB: SafeRect | null = null;
          if (respectCorridor) {
            rectB = this.applyCorridorBoundsToRect(
              b,
              colHasRect[bi] === 1,
              colMinX[bi]!,
              colMaxX[bi]!,
              colMinY[bi]!,
              colMaxY[bi]!,
              scratchB,
            );
          } else if (colHasRect[bi] === 1) {
            scratchB.minX = colMinX[bi]!;
            scratchB.maxX = colMaxX[bi]!;
            scratchB.minY = colMinY[bi]!;
            scratchB.maxY = colMaxY[bi]!;
            rectB = scratchB;
          }
          if (respectBossCrown) {
            rectB = this.applyBossCrownBoundsToRect(b, rectB, scratchB);
          }
          if (respectBossSilhouette) {
            rectB = this.applyBossSilhouetteBoundsToRect(b, rectB, scratchB);
          }
          if (respectOwnBody) {
            rectB = this.applyOwnBodyBoundsToRect(b, rectB, scratchB);
          }

          const canSepX =
            (rectA === null || rectA.maxX - rectA.minX >= 1) &&
            (rectB === null || rectB.maxX - rectB.minX >= 1);
          const canSepY =
            (rectA === null || rectA.maxY - rectA.minY >= 1) &&
            (rectB === null || rectB.maxY - rectB.minY >= 1);

          const sepPad = !allowFlip && pass >= maxPasses - 8 ? 0.05 : 1;
          const needX = reqX - absDx + sepPad;
          const needY = reqY - absDy + sepPad;

          partial.gain = 0;
          partial.axis = 0;
          let preferX = !canSepY || (canSepX && needX <= needY * 1.15);
          // Break wall-to-wall 1D wedges (e.g., horizontal row pinned left-to-right or vertical column
          // pinned top-to-bottom under Boss Warning top=308) by cross-axis splitting ONE jammed pair,
          // then letting subsequent minimum-penetration passes settle the ripple cleanly.
          let flippedWideToX = false;
          if (allowUnjamFlip && !flippedOneThisPass && canSepX && canSepY) {
            const canFlipY = preferX && needY <= 135;
            const canFlipX = !preferX && needX <= Math.max(135, Math.ceil(reqX + 4));
            if (canFlipY || canFlipX) {
              if (flipEligibleSeen >= flipTargetOrdinal) {
                preferX = !preferX;
                flippedOneThisPass = true;
                if (
                  canFlipX &&
                  ((a.boxWidth > STD_POPUP_MAX_WIDTH && a.rendered && a.revealDelayMs <= 0) ||
                    (b.boxWidth > STD_POPUP_MAX_WIDTH && b.rendered && b.revealDelayMs <= 0))
                ) {
                  flippedWideToX = true;
                }
              }
              flipEligibleSeen += 1;
            }
          }
          const aStartX = this.colStartX[ai]!;
          const aStartY = this.colStartY[ai]!;
          const bStartX = this.colStartX[bi]!;
          const bStartY = this.colStartY[bi]!;
          let resolved = false;
          if (preferX) {
            resolved =
              canSepX &&
              this.separatePairX(
                a,
                b,
                dx,
                absDx,
                reqX,
                needX,
                rectA,
                rectB,
                aStartX,
                aStartY,
                bStartX,
                bStartY,
              );
            // When an unjam flip breaks a jammed vertical column of revealed ultra-wide plates
            // ([R57-FIND-1]), commit the bounded <= 136px partial horizontal glide step instead of
            // falling back to separatePairY (which only bounces the overlap back up/down the stack).
            const commitWideHorizontalGlide =
              !resolved &&
              flippedWideToX &&
              this.partialSepScratch.axis === 1 &&
              partial.gain >= 40;
            if (!resolved && !commitWideHorizontalGlide && canSepY) {
              resolved = this.separatePairY(
                a,
                b,
                dy,
                absDy,
                reqY,
                needY,
                rectA,
                rectB,
                aStartX,
                aStartY,
                bStartX,
                bStartY,
              );
            }
          } else {
            resolved =
              (canSepY &&
                this.separatePairY(
                  a,
                  b,
                  dy,
                  absDy,
                  reqY,
                  needY,
                  rectA,
                  rectB,
                  aStartX,
                  aStartY,
                  bStartX,
                  bStartY,
                )) ||
              (canSepX &&
                this.separatePairX(
                  a,
                  b,
                  dx,
                  absDx,
                  reqX,
                  needX,
                  rectA,
                  rectB,
                  aStartX,
                  aStartY,
                  bStartX,
                  bStartY,
                ));
          }

          if (!resolved && partial.axis !== 0) {
            if (partial.axis === 1) {
              a.sepOffsetX += partial.nextA - a.x;
              b.sepOffsetX += partial.nextB - b.x;
              a.x = partial.nextA;
              b.x = partial.nextB;
            } else {
              a.sepOffsetY += partial.nextA - a.y;
              b.sepOffsetY += partial.nextB - b.y;
              a.y = partial.nextA;
              b.y = partial.nextB;
            }
            resolved = true;
          }
          if (resolved) {
            movedAny = true;
          }
        }
      }
      if (!movedAny) {
        break;
      }
    }
  }

  update(dtMs: number): void {
    const rawDt = sanitizeDtMs(dtMs);
    if (rawDt === 0) {
      this.purgePoisonedSlots();
      return;
    }
    const dt = Math.min(rawDt, 60_000);
    if (!Number.isFinite(this.clockMs + dt)) {
      this.clockMs = 0;
      this.targetComboMap.clear();
    } else {
      this.clockMs += dt;
    }
    this.purgeStaleCombos();
    if (this.clockMs >= 1e9) {
      this.pendingComboRebaseShiftMs = this.clockMs;
      this.clockMs = 0;
      if (this.targetComboMap.size > 0) {
        this.targetComboMap.forEach(this.rebaseComboEntry);
      }
    }

    const baseFadeStart = clamp01(this.config.fadeOutStartRatio);
    const critFadeStart =
      baseFadeStart <= 0 || baseFadeStart >= 1
        ? baseFadeStart
        : clamp01(baseFadeStart + 0.03);

    let changed = false;
    let expiredAny = false;
    const backoff = this.relocBackoffFrames;
    const corridorBackoff = this.corridorBackoffFrames;
    const bossSilBackoff = this.bossSilhouetteBackoffFrames;
    const flippedBarBackoff = this.nonBossFlippedBarBackoffFrames;

    for (let slotIdx = 0; slotIdx < this.slots.length; slotIdx += 1) {
      const slot = this.slots[slotIdx]!;
      if (!slot.active) {
        continue;
      }
      if (isSlotPoisonedOrExpired(slot)) {
        this.expireSlotAt(slot, slotIdx);
        changed = true;
        expiredAny = true;
        continue;
      }
      if (backoff[slotIdx]! > 0) {
        backoff[slotIdx] = backoff[slotIdx]! - 1;
      }
      if (corridorBackoff[slotIdx]! > 0) {
        corridorBackoff[slotIdx] = corridorBackoff[slotIdx]! - 1;
      }
      if (bossSilBackoff[slotIdx]! > 0) {
        bossSilBackoff[slotIdx] = bossSilBackoff[slotIdx]! - 1;
      }
      if (flippedBarBackoff[slotIdx]! > 0) {
        flippedBarBackoff[slotIdx] = flippedBarBackoff[slotIdx]! - 1;
      }

      let activeDt = dt;
      if (slot.revealDelayMs > 0) {
        if (dt < slot.revealDelayMs - 1e-9) {
          slot.revealDelayMs -= dt;
          slot.slashElapsedMs += dt;
          continue;
        }
        slot.slashElapsedMs += slot.revealDelayMs;
        activeDt = Math.max(0, dt - slot.revealDelayMs);
        slot.revealDelayMs = 0;
        if (slot.tier === 'crit') {
          slot.slashAlpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
        }
        changed = true;
        if (activeDt <= 1e-9) {
          continue;
        }
      }

      changed = true;
      slot.ageMs += activeDt;
      slot.slashElapsedMs += activeDt;
      if (!Number.isFinite(slot.ageMs) || slot.ageMs >= slot.lifetimeMs) {
        this.expireSlotAt(slot, slotIdx);
        expiredAny = true;
        continue;
      }

      const progress = clamp01(slot.ageMs / slot.lifetimeMs);
      // easeOutQuart: quick pop into clear reading position, steady hover for legibility
      const easedRise = 1 - Math.pow(1 - progress, 4);
      const driftDist = slot.driftVx * (slot.lifetimeMs / 1000) * 0.45 * easedRise;

      const prevX = slot.x;
      const prevY = slot.y;
      if (slot.rendered && this.hasFrameSyncOrigin[slotIdx] === 0) {
        this.frameSyncOriginX[slotIdx] = prevX;
        this.frameSyncOriginY[slotIdx] = prevY;
        this.hasFrameSyncOrigin[slotIdx] = 1;
        this.largeFrameSyncOrigin[slotIdx] = 0;
      }
      const rawX = slot.startX + driftDist + slot.sepOffsetX;
      const rawY = slot.startY - slot.risePx * easedRise + slot.sepOffsetY;
      const rect = this.fillSlotFlightRect(slot, this.flightRectScratchA);
      slot.x = rect ? clamp(rawX, rect.minX, rect.maxX) : rawX;
      slot.y = rect ? clamp(rawY, rect.minY, rect.maxY) : rawY;
      // Hold already-clear Boss-anchored and non-Boss popups outside their target hull/crown so
      // upward risePx, lateral driftVx, or downward sepOffsetY rebound never drags a popup across the hull.
      this.holdSlotOutsideBossCrown(slot, prevX, prevY, slot.lastTargetX, slot.lastTargetY, rect, false);
      this.holdSlotOutsideOwnBody(slot, prevX, prevY, slot.lastTargetX, slot.lastTargetY, rect, false);
      if (this.bossSilhouetteActive) {
        this.holdSlotOutsideBossSilhouette(
          slot,
          prevX,
          prevY,
          prevX,
          prevY,
          this.bossSilhouetteX,
          this.bossSilhouetteY,
          this.bossSilhouetteHalfX,
          this.bossSilhouetteTopExtent,
          this.bossSilhouetteBottomExtent,
          rect,
          false,
        );
      }
      // Hold already-below-corridor slots at >= corridorMaxY + halfH so upward risePx never drags
      // wide crits or lower popups back into the Boss entrance corridor (triggering eviction jumps/backoff).
      if (this.corridorActive && Number.isFinite(this.corridorMaxY)) {
        const halfW = slot.boxWidth * 0.5;
        const halfH = slot.boxHeight * 0.5;
        const maxY = rect ? rect.maxY : Number.POSITIVE_INFINITY;
        if (
          prevY - halfH >= this.corridorMaxY - 1e-4 &&
          slot.x + halfW > this.corridorMinX &&
          slot.x - halfW < this.corridorMaxX &&
          this.canFitBelowCorridor(halfH, maxY)
        ) {
          const belowFloorY = Math.min(maxY, this.corridorMaxY + halfH + 0.5);
          const belowFloorIsBoss =
            slot.hasEntityAnchor && slot.entityRadius >= LARGE_ENTITY_WALL_HUG_RADIUS_PX;
          const belowFloorHitsOwn =
            slot.hasEntityAnchor &&
            slot.entityRadius > 0 &&
            this.overlapsEntityBody(
              slot.x,
              belowFloorY,
              halfW,
              halfH,
              slot.lastTargetX,
              slot.lastTargetY,
              slot.entityRadius,
              belowFloorIsBoss ? 0 : slot.entityTopClearancePx,
              belowFloorIsBoss ? 0 : slot.entityBottomClearancePx,
              belowFloorIsBoss ? 0 : slot.entityBarHalfWidthPx,
            );
          if (
            slot.y < belowFloorY &&
            !belowFloorHitsOwn &&
            !(
              this.isBossSilhouetteSubject(slot) &&
              this.overlapsPaddedBossSilhouette(slot.x, belowFloorY, halfW, halfH)
            )
          ) {
            slot.y = belowFloorY;
          }
        }
      }
      if (this.nonBossFlippedBarCount > 0) {
        this.holdSlotOutsideNonBossFlippedBars(slot, slotIdx, prevX, prevY, rect);
      }
      if (this.nonBossSoftAvoidCount > 0) {
        const softOriginX =
          this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginX[slotIdx]! : prevX;
        const softOriginY =
          this.hasFrameSyncOrigin[slotIdx] === 1 ? this.frameSyncOriginY[slotIdx]! : prevY;
        this.holdSlotSoftAvoidNaturalMotion(slot, prevX, prevY, rect, softOriginX, softOriginY);
        this.nudgeSlotAwayFromNonBossSoftAvoidBodies(
          slot,
          activeDt,
          rect,
          softOriginX,
          softOriginY,
        );
      }
      // Absorb clamp deficit into sepOffset so expiring a top/side neighbor never causes a sudden teleport
      if (slot.x !== rawX) {
        slot.sepOffsetX += slot.x - rawX;
      }
      if (slot.y !== rawY) {
        slot.sepOffsetY += slot.y - rawY;
      }

      let popScale: number;
      if (slot.popDurationMs > 0 && slot.ageMs < slot.popDurationMs) {
        const popT = clamp01(slot.ageMs / slot.popDurationMs);
        if (slot.tier === 'crit' && slot.popScaleStart > 1) {
          if (popT <= CRIT_OVERSHOOT_RATIO) {
            const u = popT / CRIT_OVERSHOOT_RATIO;
            const eased = 1 - Math.pow(1 - u, 2);
            popScale = slot.popScaleStart + (CRIT_OVERSHOOT_SCALE - slot.popScaleStart) * eased;
          } else {
            const u = (popT - CRIT_OVERSHOOT_RATIO) / (1 - CRIT_OVERSHOOT_RATIO);
            const eased = 1 - Math.pow(1 - u, 2);
            popScale = CRIT_OVERSHOOT_SCALE + (1 - CRIT_OVERSHOOT_SCALE) * eased;
          }
        } else {
          popScale = 1 + (slot.popScaleStart - 1) * Math.pow(1 - popT, 2);
        }
      } else {
        popScale = 1;
      }
      slot.scale = popScale * slot.comboScaleMult;

      if (slot.tier === 'crit') {
        const tiltDuration = slot.popDurationMs > 0 ? slot.popDurationMs * 1.4 : 180;
        const tiltT = clamp01(slot.ageMs / Math.max(1, tiltDuration));
        const tiltEased = 1 - Math.pow(1 - tiltT, 2);
        slot.tiltRad = CRIT_TILT_START_RAD + (CRIT_TILT_REST_RAD - CRIT_TILT_START_RAD) * tiltEased;
        slot.slashAlpha =
          slot.slashElapsedMs < CRIT_SLASH_DURATION_MS
            ? clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS)
            : 0;
      } else {
        slot.tiltRad = 0;
        slot.slashAlpha = 0;
      }

      const fadeStart = slot.tier === 'crit' ? critFadeStart : baseFadeStart;
      const baseAlpha =
        progress <= fadeStart || fadeStart >= 1
          ? 1
          : clamp01(1 - (progress - fadeStart) / (1 - fadeStart));
      slot.alpha = baseAlpha * slot.comboAlphaMult;
    }

    if (expiredAny) {
      this.finishExpiredSlots();
    }
    if (changed) {
      this.collisionsDirty = true;
      this.snapshotDirty = true;
    }
    if (!this.collisionsDirty) {
      this.hasFrameSyncOrigin.fill(0);
      this.largeFrameSyncOrigin.fill(0);
    }
  }

  getActive(): readonly DamageNumberItem[] {
    this.flushCollisions();
    if (!this.snapshotDirty && this.cachedSnapshot.length === this.getActiveCount()) {
      return this.cachedSnapshot;
    }
    const active: DamageNumberItem[] = [];
    for (const slot of this.slots) {
      if (!slot.active || isSlotPoisonedOrExpired(slot) || slot.revealDelayMs > 0) {
        continue;
      }
      slot.rendered = true;
      active.push(slotToItem(slot));
    }
    this.cachedSnapshot = active;
    this.snapshotDirty = false;
    return this.cachedSnapshot;
  }

  getActiveView(): readonly DamageNumberItem[] {
    this.flushCollisions();
    const out = this.activeViewScratch;
    let outLen = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (!slot || !slot.active || isSlotPoisonedOrExpired(slot) || slot.revealDelayMs > 0) {
        continue;
      }
      slot.rendered = true;
      let item = this.activeViewPool[outLen];
      if (item === undefined) {
        item = slotToItem(slot) as MutableDamageNumberItem;
        this.activeViewPool.push(item);
      } else {
        copySlotToItem(slot, item);
      }
      out[outLen] = item;
      outLen += 1;
    }
    if (out.length !== outLen) {
      out.length = outLen;
    }
    return out;
  }

  getPendingCritSlashesView(): readonly PendingImpactSlash[] {
    const out = this.pendingSlashScratch;
    out.length = 0;
    let poolIdx = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (
        !slot ||
        !slot.active ||
        isSlotPoisonedOrExpired(slot) ||
        slot.revealDelayMs <= 0 ||
        slot.tier !== 'crit' ||
        !Number.isFinite(slot.slashElapsedMs) ||
        slot.slashElapsedMs < 0 ||
        slot.slashElapsedMs >= CRIT_SLASH_DURATION_MS
      ) {
        continue;
      }
      let slash = this.pendingSlashPool[poolIdx];
      const alpha = clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS);
      if (slash === undefined) {
        slash = {
          id: slot.id,
          originX: slot.originX,
          originY: slot.originY,
          targetX: slot.x,
          targetY: slot.y,
          alpha,
        };
        this.pendingSlashPool.push(slash);
      } else {
        slash.id = slot.id;
        slash.originX = slot.originX;
        slash.originY = slot.originY;
        slash.targetX = slot.x;
        slash.targetY = slot.y;
        slash.alpha = alpha;
      }
      out.push(slash);
      poolIdx += 1;
    }
    return out;
  }

  getActiveCount(): number {
    let count = 0;
    for (let i = 0; i < this.slots.length; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.active && !isSlotPoisonedOrExpired(slot) && slot.revealDelayMs <= 0) {
        count += 1;
      }
    }
    return count;
  }

  getPendingCount(): number {
    let count = 0;
    for (const slot of this.slots) {
      if (slot.active && !isSlotPoisonedOrExpired(slot) && slot.revealDelayMs > 0) {
        count += 1;
      }
    }
    return count;
  }

  getPendingCritSlashes(): readonly PendingImpactSlash[] {
    let slashes: PendingImpactSlash[] | null = null;
    for (const slot of this.slots) {
      if (
        !slot.active ||
        isSlotPoisonedOrExpired(slot) ||
        slot.revealDelayMs <= 0 ||
        slot.tier !== 'crit' ||
        !Number.isFinite(slot.slashElapsedMs) ||
        slot.slashElapsedMs < 0 ||
        slot.slashElapsedMs >= CRIT_SLASH_DURATION_MS
      ) {
        continue;
      }
      if (slashes === null) {
        slashes = [];
      }
      slashes.push({
        id: slot.id,
        originX: slot.originX,
        originY: slot.originY,
        targetX: slot.x,
        targetY: slot.y,
        alpha: clamp01(1 - slot.slashElapsedMs / CRIT_SLASH_DURATION_MS),
      });
    }
    return slashes ?? EMPTY_PENDING_SLASHES;
  }

  /**
   * Clears active popup slots and transient combo/collision/Boss-silhouette state.
   * Preserves static geometry configuration (`roadBounds` and corridor exclusion) — call
   * `clearCorridorExclusion()` explicitly to disable an active corridor exclusion zone.
   */
  clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.rendered = false;
      slot.revealDelayMs = 0;
      slot.slashElapsedMs = 0;
      slot.entityTopClearancePx = 0;
      slot.entityBottomClearancePx = 0;
      slot.entityBarHalfWidthPx = 0;
    }
    if (this.targetComboMap.size > 0) {
      this.targetComboMap.forEach(this.recycleComboEntry);
      this.targetComboMap.clear();
    }
    this.oldestComboKey = null;
    this.oldestComboTimeMs = Number.POSITIVE_INFINITY;
    this.oldestComboEntry = null;
    this.corridorJustActivated = false;
    this.bossSilhouetteActive = false;
    this.bossSilhouetteJustActivated = false;
    this.bossSilhouetteX = 0;
    this.bossSilhouetteY = 0;
    this.bossSilhouetteRadius = 0;
    this.bossSilhouetteHalfX = 0;
    this.bossSilhouetteTopExtent = 0;
    this.bossSilhouetteBottomExtent = 0;
    this.hasBossSilhouetteBackoffAnchor = false;
    this.bossSilhouetteBackoffAnchorX = 0;
    this.bossSilhouetteBackoffAnchorY = 0;
    this.bossSilhouetteBackoffAnchorHalfX = 0;
    this.bossSilhouetteBackoffAnchorTop = 0;
    this.bossSilhouetteBackoffAnchorBottom = 0;
    this.relocatedThisFrame.fill(0);
    this.relocBackoffFrames.fill(0);
    this.corridorBackoffFrames.fill(0);
    this.bossSilhouetteBackoffFrames.fill(0);
    this.nonBossFlippedBarBackoffFrames.fill(0);
    this.nonBossFlippedBarCount = 0;
    this.nonBossFlippedBarBackoffAnchorCount = 0;
    this.nonBossFlippedBarMaxY = Number.NEGATIVE_INFINITY;
    this.nonBossSoftAvoidCount = 0;
    this.nonBossSoftAvoidTargetIds.fill(null);
    this.nonBossSoftAvoidMinY = Number.POSITIVE_INFINITY;
    this.nonBossSoftAvoidMaxY = Number.NEGATIVE_INFINITY;
    this.hasFrameSyncOrigin.fill(0);
    this.largeFrameSyncOrigin.fill(0);
    this.clockMs = 0;
    this.collisionsDirty = false;
    this.cachedSnapshot = [];
    this.snapshotDirty = false;
  }

  get capacity(): number {
    return this.slots.length;
  }
}
