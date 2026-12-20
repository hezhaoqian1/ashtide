import type { TurretDelivery } from '../data/types.ts';
import { sanitizeVisualTimeSec } from '../render/config.ts';
import {
  tryFillConvexPolyFanFastBatch,
  tryFillQuadFastBatch,
} from '../render/fastGraphicsBatch.ts';
import {
  TURRET_VISUALS_ASPHALT_HEX, drawBurnZone, drawDeliveryProjectile, drawTurretBarrelProfile,
  type BurnZonePassMode, type BurnZoneSnapshot, type DeliveryProjectileSnapshot,
  type GraphicsLike, type TurretClipBounds,
} from '../render/turretVisuals.ts';
import type { SettlementRecapHeadlineTone } from './settlementFlow.ts';
import {
  SHOWCASE_AIM_MAX_ANGLE, SHOWCASE_AIM_MIN_ANGLE, SHOWCASE_CLOSE_BTN, SHOWCASE_LANE_RECT,
  SHOWCASE_LAUNCH_BTN, SHOWCASE_MODAL_RECT, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y,
  type TurretShowcaseRenderState,
} from './turretShowcase.ts';

export interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number; }
export interface ShowcaseStatBarRect extends Rect { readonly barX: number; readonly barY: number; readonly barW: number; readonly barH: number; }
export interface SettlementMilestoneExtrasInput {
  readonly hasNewBest: boolean; readonly hasAffordableUnlock: boolean; readonly unlockProgressRatio: number;
  readonly showMilestoneBar: boolean; readonly flashEnabled: boolean; readonly flashIntensity: number; readonly visualTimeMs: number;
  readonly fadeAlpha?: number;
  readonly reducedMotion?: boolean;
}
export type ShowcaseLaunchButtonTone = 'amber' | 'emerald' | 'muted' | 'danger';
export interface ShowcaseModalRenderOptions {
  readonly flashEnabled: boolean; readonly flashIntensity: number; readonly visualTimeMs: number;
  readonly launchButtonTone?: ShowcaseLaunchButtonTone;
  readonly showTurretSwitchers?: boolean;
  readonly activeTurretIndex?: number;
  readonly turretCount?: number;
  readonly equippedTurretIndex?: number;
  readonly unlockedTurretMask?: number;
  readonly affordableTurretMask?: number;
  readonly isTouchMode?: boolean;
  readonly switchPulseDir?: -1 | 0 | 1;
  readonly switchPulseRatio?: number;
  readonly reducedMotion?: boolean;
}

/** Ash breakdown strip Y inside Settlement card (clears title bottom 358 & stats top 390). */
export const SETTLEMENT_BREAKDOWN_Y = 374;
/** Top-right `新纪录！` stamp inside Settlement card (x=46..494, y=288..672). */
export const SETTLEMENT_NEW_BEST_BADGE: Rect = Object.freeze({ x: 374, y: 312, w: 96, h: 24 });
/** Milestone progress bar clearing overlayStats bottom (522) by 7px and CTA top (556) by 5px. */
export const SETTLEMENT_MILESTONE_BAR: Rect = Object.freeze({ x: 100, y: 529, w: 340, h: 22 });
/** Compact "战局复盘" (Run Recap) panel 8px below Settlement card bottom (718) and 118px above BOTTOM_BAR_TOP_Y (910). */
export const SETTLEMENT_RECAP_PANEL: Rect = Object.freeze({ x: 46, y: 726, w: 448, h: 66 });
/** Right-aligned `试射当前炮` Armory trigger clearing divider (138), section title (32..280), and turret grid (190). */
export const ARMORY_PREVIEW_BTN: Rect = Object.freeze({ x: 396, y: 142, w: 112, h: 34 });
/** Square size of the locked-turret live-preview ▶ badge inside each 234x68 Armory turret slot. */
export const ARMORY_LOCKED_PREVIEW_BADGE_SIZE = 24;
/** Compact emerald owned-level checkmark badge dimensions inside each 234x68 Armory bonus slot. */
export const ARMORY_OWNED_BONUS_BADGE_W = 20;
export const ARMORY_OWNED_BONUS_BADGE_H = 16;
/** Tactile celebratory Armory unlock pulse duration in milliseconds. */
export const ARMORY_UNLOCK_PULSE_DURATION_MS = 420;
/** Calm monotonic Showcase turret-switch chevron/switcher highlight duration in milliseconds. */
export const SHOWCASE_SWITCH_PULSE_DURATION_MS = 220;
/** Full-playfield modal veil clearing top HUD bar (0..66) and bottom bar (906..960). */
export const SHOWCASE_VEIL_RECT: Rect = Object.freeze({ x: 0, y: 66, w: 540, h: 840 });
/** Left turret-switcher button inside Showcase header (clears lane y=214 by 28px, hint y=196 by 10px, title x=100 by 12px). */
export const SHOWCASE_PREV_BTN: Rect = Object.freeze({ x: 44, y: 142, w: 44, h: 44 });
/** Right turret-switcher button inside Showcase header (clears lane y=214 by 28px, hint y=196 by 10px, delivery x=440 by 12px). */
export const SHOWCASE_NEXT_BTN: Rect = Object.freeze({ x: 452, y: 142, w: 44, h: 44 });
/** 2x2 stat-bar container below personality copy (556..622) and above CTA buttons (766..814). */
export const SHOWCASE_STAT_BAR_AREA: Rect = Object.freeze({ x: 52, y: 632, w: 436, h: 112 });
/** 6-turret Showcase roster progress strip centered at x=270 (clears stat bars 744 by 5px, touch CTA hitbox 759 by 4px, CTA 766 by 11px). */
export const SHOWCASE_ROSTER_STRIP_RECT: Rect = Object.freeze({ x: 166, y: 749, w: 208, h: 6 });

/** WCAG-verified color tokens shared by Settlement extras, Armory preview, and Turret Showcase. */
export const ARMORY_SHOWCASE_COLORS = Object.freeze({
  settlementCardBg: 0x161922, newBestFill: 0x1f1a0f, newBestBorder: 0xfbbf24,
  milestoneTrough: 0x0e1218, milestoneFillAffordable: 0x22c55e, milestoneFillBuilding: 0x38bdf8,
  milestoneBorderAffordableSteady: 0xf59e0b, milestoneBorderAffordableFlash: 0xfde047, milestoneBorderBuilding: 0x67b8e8,
  armoryPanelBg: 0x11151d, armoryPreviewFill: 0x1a2230, armoryPreviewBorder: 0x7cc7e8,
  unlockPulseSteady: 0xf59e0b, unlockPulseFlash: 0xfde047, unlockPulseHalo: 0xfffbeb,
  modalVeil: 0x05070b, modalChassis: 0x11151d, modalHeaderBg: 0x161c28,
  modalBorderUnlock: 0xf59e0b, modalBorderUnlockFlash: 0xfde047, modalBorderPreview: 0x7cc7e8,
  switcherFill: 0x1a2230, switcherBorder: 0x7cc7e8, switcherChevron: 0xf1f5f9,
  laneAsphalt: TURRET_VISUALS_ASPHALT_HEX, laneBorder: 0x64748b,
  statCellBg: 0x151b26, statTrough: 0x1c2330, statBorder: 0x64748b, statFillAmber: 0xf59e0b, statFillCyan: 0x38bdf8,
  launchFill: 0xf59e0b, launchTrim: 0xfef3c7, launchText: 0x0b0e14,
  launchEmeraldFill: 0x10b981, launchEmeraldTrim: 0xa7f3d0,
  launchMutedFill: 0x1e293b, launchMutedTrim: 0x64748b,
  launchDangerFill: 0xf87171, launchDangerTrim: 0xfecaca,
  closeFill: 0x1a202c, closeTrim: 0x94a3b8, closeText: 0xf1f5f9,
  rosterPipActiveGold: 0xfbbf24, rosterPipActiveUnlocked: 0x7dd3fc, rosterPipActiveLocked: 0xe2e8f0,
  rosterPipEquipped: 0x4ade80, rosterPipUnlocked: 0x38bdf8, rosterPipAffordable: 0xf59e0b, rosterPipLocked: 0x64748b,
  rosterSwipeChevron: 0x94a3b8, switchPulseCyan: 0x38bdf8,
  recapPanelBg: 0x141822, recapBorderBoss: 0xf59e0b, recapBorderDefeat: 0xf87171, recapBorderLoadout: 0x64748b,
});

const TWO_PI = Math.PI * 2;
const MILESTONE_PULSE_HZ = 1.4; // WCAG 2.3.1: strictly < 2.0 Hz
const MODAL_UNLOCK_PULSE_HZ = 1.35; // WCAG 2.3.1: strictly < 2.0 Hz
const LANE_LEFT = SHOWCASE_LANE_RECT.x;
const LANE_RIGHT = LANE_LEFT + SHOWCASE_LANE_RECT.w;
const LANE_TOP = SHOWCASE_LANE_RECT.y;
const LANE_BOTTOM = LANE_TOP + SHOWCASE_LANE_RECT.h;
const LANE_INNER_INSET = 2;
const LANE_INNER_LEFT = LANE_LEFT + LANE_INNER_INSET;
const LANE_INNER_RIGHT = LANE_RIGHT - LANE_INNER_INSET;
const LANE_INNER_TOP = LANE_TOP + LANE_INNER_INSET;
const LANE_INNER_BOTTOM = LANE_BOTTOM - LANE_INNER_INSET;
const SHOWCASE_LANE_CLIP_BOUNDS: TurretClipBounds = Object.freeze({
  minX: LANE_INNER_LEFT,
  maxX: LANE_INNER_RIGHT,
  minY: LANE_INNER_TOP,
  maxY: LANE_INNER_BOTTOM,
});
const SHOWCASE_BAR_TROUGH_FRAME_HEX = 0x708096;
const SHOWCASE_BAR_TROUGH_FRAME_ALPHA = 0.95;
// Matches TurretShowcaseController's WCAG 2.1 SC 2.3.1 throttled blast-ring alpha cap (0.25 + fp tolerance).
const SHOWCASE_THROTTLED_RING_ALPHA_CEIL = 0.25 + 1e-6;

function buildUnitCircleTable(segments: number): Float32Array {
  const count = Math.max(3, Math.trunc(segments));
  const table = new Float32Array(count * 2);
  const step = TWO_PI / count;
  for (let i = 0; i < count; i += 1) {
    table[i * 2] = Math.cos(i * step);
    table[i * 2 + 1] = Math.sin(i * step);
  }
  return table;
}

const UNIT_CIRCLE_8 = buildUnitCircleTable(8);
const UNIT_CIRCLE_12 = buildUnitCircleTable(12);

// Precomputed zero-GC 2x2 grid inside SHOWCASE_STAT_BAR_AREA (colW=210, colGap=16, rowH=48, rowGap=10).
const SHOWCASE_STAT_BAR_RECTS: readonly ShowcaseStatBarRect[] = Object.freeze(
  [0, 1, 2, 3].map((i) => {
    const x = SHOWCASE_STAT_BAR_AREA.x + (i & 1) * (210 + 16);
    const y = SHOWCASE_STAT_BAR_AREA.y + (i >> 1) * (48 + 10);
    return Object.freeze({ x, y, w: 210, h: 48, barX: x + 10, barY: y + 30, barW: 190, barH: 10 });
  }),
);

const finiteOr = (v: number, fb: number): number => (Number.isFinite(v) ? (v === 0 ? 0 : v) : fb);
const clamp = (v: number, min: number, max: number): number => {
  const r = !Number.isFinite(v) ? min : v < min ? min : v > max ? max : v;
  return r === 0 ? 0 : r;
};
const clamp01 = (v: number): number => clamp(v, 0, 1);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp01(t);
const MAX_SAFE_FLASH_INTENSITY = 1e6;
const MAX_SAFE_BADGE_COORD = 65_000;
const quantizeStep = (k: number, steps: number): number =>
  k <= 0 ? 0 : k >= 1 ? 1 : Math.round(k * steps) / steps;
const effectiveFlash = (enabled: boolean, intensity: number): number => {
  if (enabled !== true) return 0;
  if (Number.isNaN(intensity) || intensity === Number.POSITIVE_INFINITY) return 1;
  if (intensity === Number.NEGATIVE_INFINITY || intensity > MAX_SAFE_FLASH_INTENSITY) return 0;
  return clamp01(intensity);
};
const sanitizeColor = (color: number, fallback: number): number =>
  Number.isFinite(color) && color >= 0 && color <= 0xffffff ? (Math.trunc(color) >>> 0) : fallback;
const hasOwn = (obj: object, key: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(obj, key);

const MUZZLE_TIP_OFFSET: Readonly<Record<TurretDelivery, number>> = Object.freeze({
  rapid_stream: 37.5, pierce_slug: 48.5, breach_scatter: 33,
  escalating_lance: 52, delayed_mortar: 31.5, returning_blade: 36,
});

// Zero-GC mutable scratch used only when clamping an oversized burnZone radius inside SHOWCASE_LANE_RECT.
const clampedBurnZoneScratch = { x: 0, y: 0, radius: 0, remainingTicks: 0, maxTicks: 1 };
// Pre-allocated zero-GC scratch for convex polygon disk fans (up to 16 vertices [x, y, ...]).
const SHOWCASE_DISK_SCRATCH_XY = new Float64Array(32);

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r = Math.round(((a >>> 16) & 0xff) + (((b >>> 16) & 0xff) - ((a >>> 16) & 0xff)) * k);
  const g = Math.round(((a >>> 8) & 0xff) + (((b >>> 8) & 0xff) - ((a >>> 8) & 0xff)) * k);
  const bl = Math.round((a & 0xff) + ((b & 0xff) - (a & 0xff)) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function fillQuad(
  g: GraphicsLike, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
): void {
  if (!tryFillQuadFastBatch(g, x0, y0, x1, y1, x2, y2, x3, y3)) {
    g.fillTriangle(x0, y0, x1, y1, x2, y2);
    g.fillTriangle(x0, y0, x2, y2, x3, y3);
  }
}

function fillPolyDisk(g: GraphicsLike, cx: number, cy: number, radius: number, table: Float32Array): void {
  const count = table.length >> 1;
  if (!(radius > 0) || count < 3) return;
  if (count * 2 <= SHOWCASE_DISK_SCRATCH_XY.length) {
    for (let i = 0; i < count; i += 1) {
      SHOWCASE_DISK_SCRATCH_XY[i * 2] = cx + table[i * 2]! * radius;
      SHOWCASE_DISK_SCRATCH_XY[i * 2 + 1] = cy + table[i * 2 + 1]! * radius;
    }
    if (tryFillConvexPolyFanFastBatch(g, SHOWCASE_DISK_SCRATCH_XY, count)) {
      return;
    }
  }
  const firstX = cx + table[0]! * radius;
  const firstY = cy + table[1]! * radius;
  let px = cx + table[2]! * radius;
  let py = cy + table[3]! * radius;
  for (let i = 2; i < count; i += 1) {
    const nx = cx + table[i * 2]! * radius;
    const ny = cy + table[i * 2 + 1]! * radius;
    g.fillTriangle(firstX, firstY, px, py, nx, ny);
    px = nx;
    py = ny;
  }
}

function fillPolyRingRange(
  g: GraphicsLike, cx: number, cy: number, radius: number, width: number, table: Float32Array, startSeg: number, segCount: number,
): void {
  const total = table.length >> 1;
  if (!(radius > 0) || !(width > 0) || segCount <= 0 || total < 3) return;
  const innerR = Math.max(0.5, radius - width * 0.5);
  const outerR = radius + width * 0.5;
  const steps = Math.min(total, segCount);
  for (let s = 0; s < steps; s += 1) {
    const i = (startSeg + s) % total;
    const next = i + 1 < total ? i + 1 : 0;
    const ux0 = table[i * 2]!, uy0 = table[i * 2 + 1]!;
    const ux1 = table[next * 2]!, uy1 = table[next * 2 + 1]!;
    fillQuad(
      g, cx + ux0 * innerR, cy + uy0 * innerR, cx + ux0 * outerR, cy + uy0 * outerR,
      cx + ux1 * outerR, cy + uy1 * outerR, cx + ux1 * innerR, cy + uy1 * innerR,
    );
  }
}

function fillBoxWithBorder(
  g: GraphicsLike, r: Rect, fill: number, fillAlpha: number, borderW: number, border: number, borderAlpha: number,
): void {
  g.fillStyle(fill, fillAlpha);
  g.fillRect(r.x, r.y, r.w, r.h);
  drawRectBorderFast(g, r.x, r.y, r.w, r.h, borderW, border, borderAlpha);
}

/** Returns precomputed zero-GC geometry for stat bar slot `index` (`0..3`) inside `SHOWCASE_STAT_BAR_AREA`. */
export function getShowcaseStatBarRect(index: number): ShowcaseStatBarRect {
  return SHOWCASE_STAT_BAR_RECTS[Math.max(0, Math.min(3, Number.isFinite(index) ? Math.trunc(index) : 0))]!;
}

/** Pure 4-`fillRect` border primitive matching `AshtideScene.drawRectTrimFast` — zero earcut, zero `strokePath`. */
export function drawRectBorderFast(
  g: GraphicsLike, x: number, y: number, w: number, h: number, thickness: number, color: number, alpha: number,
): void {
  if (
    !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h) ||
    !Number.isFinite(thickness) || !Number.isFinite(color) || !Number.isFinite(alpha) ||
    !(w > 0) || !(h > 0) || !(thickness > 0) || !(alpha > 0) || color < 0 || color > 0xffffff
  ) {
    return;
  }
  const nx = x === 0 ? 0 : x;
  const ny = y === 0 ? 0 : y;
  const nw = w === 0 ? 0 : w;
  const nh = h === 0 ? 0 : h;
  const right = nx + nw;
  const bottom = ny + nh;
  if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
    return;
  }
  const t = Math.min(thickness, nw * 0.5, nh * 0.5);
  if (!(t > 0)) {
    return;
  }
  const rawBottomY = bottom - t;
  const rawInnerY = ny + t;
  const rawRightX = right - t;
  if (!Number.isFinite(rawBottomY) || !Number.isFinite(rawInnerY) || !Number.isFinite(rawRightX)) {
    return;
  }
  const bottomY = rawBottomY === 0 ? 0 : rawBottomY;
  const innerY = rawInnerY === 0 ? 0 : rawInnerY;
  const rightX = rawRightX === 0 ? 0 : rawRightX;
  g.fillStyle(Math.trunc(color) >>> 0, clamp01(alpha));
  g.fillRect(nx, ny, nw, t);
  g.fillRect(nx, bottomY, nw, t);
  const innerH = nh - t * 2;
  if (innerH > 0) {
    g.fillRect(nx, innerY, t, innerH);
    g.fillRect(rightX, innerY, t, innerH);
  }
}

/** Renders the Settlement `新纪录！` stamp and unlock milestone progress bar (WCAG >= 3.0:1, flash-monotonic). */
export function drawSettlementMilestoneExtras(g: GraphicsLike, input: SettlementMilestoneExtrasInput): void {
  const masterAlpha = clamp01(finiteOr(input.fadeAlpha ?? 1, 1));
  if (masterAlpha <= 0.001) return;
  const effFlash = effectiveFlash(input.flashEnabled, input.flashIntensity);
  const c = ARMORY_SHOWCASE_COLORS;

  if (input.hasNewBest) {
    fillBoxWithBorder(
      g,
      SETTLEMENT_NEW_BEST_BADGE,
      c.newBestFill,
      0.98 * masterAlpha,
      1.5,
      c.newBestBorder,
      1 * masterAlpha,
    );
  }
  if (!input.showMilestoneBar) return;

  const bar = SETTLEMENT_MILESTONE_BAR;
  const ratio = clamp01(finiteOr(input.unlockProgressRatio, 0));
  g.fillStyle(c.milestoneTrough, 0.96 * masterAlpha);
  g.fillRect(bar.x, bar.y, bar.w, bar.h);

  const innerW = (bar.w - 4) * ratio;
  if (innerW > 0.5) {
    // 0.56 alpha keeps bar-vs-trough >= 3.3:1 AND centered light teaser text >= 5.1:1 AA.
    g.fillStyle(input.hasAffordableUnlock ? c.milestoneFillAffordable : c.milestoneFillBuilding, 0.56 * masterAlpha);
    g.fillRect(bar.x + 2, bar.y + 2, innerW, bar.h - 4);
  }
  if (input.hasAffordableUnlock) {
    const pulse01 =
      effFlash > 0 && input.reducedMotion !== true
        ? 0.5 + 0.5 * Math.sin(sanitizeVisualTimeSec(input.visualTimeMs) * TWO_PI * MILESTONE_PULSE_HZ)
        : 0;
    const effRamp = quantizeStep(effFlash, 12);
    const borderColor = lerpColorHex(c.milestoneBorderAffordableSteady, c.milestoneBorderAffordableFlash, effRamp * (0.45 + 0.55 * pulse01));
    drawRectBorderFast(
      g,
      bar.x,
      bar.y,
      bar.w,
      bar.h,
      1.5,
      borderColor,
      clamp(0.88 + (0.04 + 0.08 * pulse01) * effRamp, 0.88, 1) * masterAlpha,
    );
  } else {
    drawRectBorderFast(g, bar.x, bar.y, bar.w, bar.h, 1.5, c.milestoneBorderBuilding, 0.92 * masterAlpha);
  }
}

/** Renders the static Settlement "战局复盘" panel beneath the main Settlement card (pure fillRect + 3px left accent rail, WCAG >= 3.0:1, 0Hz). */
export function drawSettlementRecapPanel(
  g: GraphicsLike,
  tone: SettlementRecapHeadlineTone,
  fadeAlpha = 1,
): void {
  const masterAlpha = clamp01(finiteOr(fadeAlpha, 1));
  if (masterAlpha <= 0.001) return;
  const c = ARMORY_SHOWCASE_COLORS;
  const accent =
    tone === 'boss_close'
      ? c.recapBorderBoss
      : tone === 'defeat_cause'
        ? c.recapBorderDefeat
        : c.recapBorderLoadout;
  const p = SETTLEMENT_RECAP_PANEL;
  g.fillStyle(c.recapPanelBg, 0.95 * masterAlpha);
  g.fillRect(p.x, p.y, p.w, p.h);
  drawRectBorderFast(g, p.x, p.y, p.w, p.h, 1.5, accent, 0.95 * masterAlpha);
  g.fillStyle(accent, masterAlpha);
  g.fillRect(p.x, p.y, 3, p.h);
}

/** Renders the right-aligned `试射当前炮` Armory preview button with WCAG >= 3.0:1 trim. */
export function drawArmoryPreviewButton(g: GraphicsLike, flashEnabled: boolean, flashIntensity = 1): void {
  const b = ARMORY_PREVIEW_BTN;
  const c = ARMORY_SHOWCASE_COLORS;
  const effFlash = effectiveFlash(flashEnabled, flashIntensity);
  g.fillStyle(c.armoryPreviewFill, 0.98);
  g.fillRect(b.x, b.y, b.w, b.h);
  if (effFlash > 0) {
    g.fillStyle(0xbae6fd, lerp(0, 0.16, effFlash));
    g.fillRect(b.x + 2, b.y + 2, b.w - 4, 3);
  }
  g.fillStyle(lerpColorHex(0x38bdf8, 0x7dd3fc, effFlash), lerp(0.9, 0.98, effFlash));
  g.fillRect(b.x + 3, b.y + 5, 2.5, b.h - 10);
  drawRectBorderFast(g, b.x, b.y, b.w, b.h, 1.5, c.armoryPreviewBorder, lerp(0.94, 1, effFlash));
}

/**
 * Renders a compact cyan-trimmed live-preview `▶` badge on the right side of a locked,
 * unaffordable Armory turret slot (zero-earcut, zero `strokePath`, zero-GC, WCAG >= 3.0:1).
 */
export function drawArmoryLockedTurretPreviewBadge(g: GraphicsLike, slotRect: Rect): void {
  if (
    !Number.isFinite(slotRect.x) ||
    !Number.isFinite(slotRect.y) ||
    !Number.isFinite(slotRect.w) ||
    !Number.isFinite(slotRect.h) ||
    Math.abs(slotRect.x) > MAX_SAFE_BADGE_COORD ||
    Math.abs(slotRect.y) > MAX_SAFE_BADGE_COORD ||
    slotRect.w > MAX_SAFE_BADGE_COORD ||
    slotRect.h > MAX_SAFE_BADGE_COORD ||
    !(slotRect.w > 0) ||
    !(slotRect.h > 0)
  ) {
    return;
  }
  const size = ARMORY_LOCKED_PREVIEW_BADGE_SIZE;
  const badgeX = slotRect.x + slotRect.w - 32;
  const badgeY = slotRect.y + 20;
  if (
    !Number.isFinite(badgeX) ||
    !Number.isFinite(badgeY) ||
    !Number.isFinite(badgeX + size) ||
    !Number.isFinite(badgeY + size) ||
    Math.abs(badgeX) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeY) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeX + size) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeY + size) > MAX_SAFE_BADGE_COORD ||
    badgeX < slotRect.x ||
    badgeY < slotRect.y ||
    badgeX + size > slotRect.x + slotRect.w ||
    badgeY + size > slotRect.y + slotRect.h
  ) {
    return;
  }
  const c = ARMORY_SHOWCASE_COLORS;
  g.fillStyle(c.armoryPreviewFill, 0.96);
  g.fillRect(badgeX, badgeY, size, size);
  drawRectBorderFast(g, badgeX, badgeY, size, size, 1, c.armoryPreviewBorder, 0.92);
  const cx = badgeX + size * 0.5;
  const cy = badgeY + size * 0.5;
  g.fillStyle(0x7dd3fc, 1);
  g.fillTriangle(cx - 4, cy - 5.5, cx + 5.5, cy, cx - 4, cy + 5.5);
}

/**
 * Renders a compact emerald `✓` badge in the top-right corner of an owned, non-maxed Armory bonus slot
 * to disambiguate owned levels from an unowned cyan next-target slot (zero-earcut, zero `strokePath`, zero-GC).
 */
export function drawArmoryOwnedBonusBadge(g: GraphicsLike, slotRect: Rect): void {
  if (
    !Number.isFinite(slotRect.x) ||
    !Number.isFinite(slotRect.y) ||
    !Number.isFinite(slotRect.w) ||
    !Number.isFinite(slotRect.h) ||
    Math.abs(slotRect.x) > MAX_SAFE_BADGE_COORD ||
    Math.abs(slotRect.y) > MAX_SAFE_BADGE_COORD ||
    slotRect.w > MAX_SAFE_BADGE_COORD ||
    slotRect.h > MAX_SAFE_BADGE_COORD ||
    !(slotRect.w > 0) ||
    !(slotRect.h > 0)
  ) {
    return;
  }
  const w = ARMORY_OWNED_BONUS_BADGE_W;
  const h = ARMORY_OWNED_BONUS_BADGE_H;
  const badgeX = slotRect.x + slotRect.w - 28;
  const badgeY = slotRect.y + 8;
  if (
    !Number.isFinite(badgeX) ||
    !Number.isFinite(badgeY) ||
    !Number.isFinite(badgeX + w) ||
    !Number.isFinite(badgeY + h) ||
    Math.abs(badgeX) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeY) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeX + w) > MAX_SAFE_BADGE_COORD ||
    Math.abs(badgeY + h) > MAX_SAFE_BADGE_COORD ||
    badgeX < slotRect.x ||
    badgeY < slotRect.y ||
    badgeX + w > slotRect.x + slotRect.w ||
    badgeY + h > slotRect.y + slotRect.h
  ) {
    return;
  }
  g.fillStyle(0x14291f, 0.98);
  g.fillRect(badgeX, badgeY, w, h);
  drawRectBorderFast(g, badgeX, badgeY, w, h, 1, 0x4ade80, 0.96);
  const cx = badgeX + w * 0.5;
  const cy = badgeY + h * 0.5;
  g.fillStyle(0x86efac, 1);
  fillQuad(g, cx - 5.1, cy + 0.8, cx - 3.9, cy - 0.4, cx - 1.2, cy + 2.2, cx - 1.2, cy + 4.7);
  fillQuad(g, cx - 1.2, cy + 4.7, cx - 1.2, cy + 2.2, cx + 4.1, cy - 3.8, cx + 5.4, cy - 2.6);
}

/** Draws a 420ms celebratory border pulse around a newly unlocked Armory slot (`progress01` in `[0, 1)`). */
export function drawArmoryUnlockPulse(
  g: GraphicsLike, rect: Rect, progress01: number, flashEnabled: boolean, flashIntensity: number,
): void {
  if (
    !Number.isFinite(progress01) || progress01 < 0 || progress01 >= 1 ||
    !Number.isFinite(rect.x) || !Number.isFinite(rect.y) || !Number.isFinite(rect.w) || !Number.isFinite(rect.h) ||
    !Number.isFinite(rect.x + rect.w) || !Number.isFinite(rect.y + rect.h) ||
    !(rect.w > 0) || !(rect.h > 0) || !(rect.w * 0.5 > 0) || !(rect.h * 0.5 > 0)
  ) {
    return;
  }
  const c = ARMORY_SHOWCASE_COLORS;
  const effFlash = effectiveFlash(flashEnabled, flashIntensity);
  const fade = 1 - progress01;
  drawRectBorderFast(
    g, rect.x, rect.y, rect.w, rect.h, 2 + effFlash * 1.2,
    lerpColorHex(c.unlockPulseSteady, c.unlockPulseFlash, effFlash), clamp((0.22 + 0.78 * effFlash) * fade, 0, 1),
  );
  if (effFlash > 0) {
    const pad = 1.5 + progress01 * 5;
    const haloAlpha = clamp(0.45 * effFlash * fade * fade, 0, 0.65);
    if (haloAlpha > 0.01) {
      const hx = rect.x - pad;
      const hy = rect.y - pad;
      const hw = rect.w + pad * 2;
      const hh = rect.h + pad * 2;
      if (
        Number.isFinite(hx) && Number.isFinite(hy) && Number.isFinite(hw) && Number.isFinite(hh) &&
        Number.isFinite(hx + hw) && Number.isFinite(hy + hh)
      ) {
        drawRectBorderFast(
          g, hx, hy, hw, hh, 1.5,
          lerpColorHex(c.unlockPulseSteady, c.unlockPulseHalo, effFlash), haloAlpha,
        );
      }
    }
  }
}

function drawShowcaseFiringLane(g: GraphicsLike): void {
  const { x: lx, y: ly, w: lw, h: lh } = SHOWCASE_LANE_RECT;
  g.fillStyle(ARMORY_SHOWCASE_COLORS.laneAsphalt, 1);
  g.fillRect(lx, ly, lw, lh);
  g.fillStyle(0x1a1e26, 0.96);
  g.fillRect(lx + 2, ly + 2, 10, lh - 4);
  g.fillRect(lx + lw - 12, ly + 2, 10, lh - 4);
  g.fillStyle(0x475569, 0.78);
  g.fillRect(lx + 12, ly + 2, 2, lh - 4);
  g.fillRect(lx + lw - 14, ly + 2, 2, lh - 4);
  g.fillStyle(0x4b5563, 0.65);
  for (let y = ly + 14; y + 14 <= SHOWCASE_TURRET_Y - 36; y += 30) {
    g.fillRect(SHOWCASE_TURRET_X - 2, y, 4, 14);
  }
  const hazardY = SHOWCASE_TURRET_Y - 27;
  const hazardLeft = lx + 14;
  const hazardRight = lx + lw - 14;
  g.fillStyle(0x181c24, 0.96);
  g.fillRect(hazardLeft, hazardY, hazardRight - hazardLeft, 6);
  g.fillStyle(0xd97706, 0.85);
  for (let x = hazardLeft + 4; x + 12 <= hazardRight - 2; x += 22) {
    g.fillRect(x, hazardY + 1, 12, 4);
  }
  drawRectBorderFast(g, lx, ly, lw, lh, 1.5, ARMORY_SHOWCASE_COLORS.laneBorder, 1);
}

function drawShowcaseDummies(g: GraphicsLike, state: TurretShowcaseRenderState, effFlash: number): void {
  const dummies = state.dummies;
  const count = dummies.length;
  if (count === 0) return;

  // Pass 1: ALL dark shadows, outer outlines, shield arc backings, and HP/shield bar dark backings
  // strictly before ANY Pass-2 bright body/arc/hit-flash/bar-fill (0 darkAfterBright, 0 GC, 0 orphan/dup fillStyle).
  let hasAlive = false;
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    if (!hasAlive) {
      g.fillStyle(0x0d1016, 0.45);
      hasAlive = true;
    }
    fillPolyDisk(g, dx, dy + 3, r * 0.92, UNIT_CIRCLE_8);
  }
  if (!hasAlive) return;

  g.fillStyle(0x0b0e14, 1);
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    fillPolyDisk(g, dx, dy, r + 1.5, UNIT_CIRCLE_8);
  }

  let anyShield = false;
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
    if (!(shieldRatio > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    if (!anyShield) {
      // Dark backing ring strictly before Pass-2 cyan shield arc (>= 4.5:1 even over bright burn/flash).
      g.fillStyle(0x0d1015, 0.9);
      anyShield = true;
    }
    fillPolyRingRange(g, dx, dy, r + 3.2, 4.4, UNIT_CIRCLE_12, 6, 6);
  }

  g.fillStyle(0x0f131a, 0.95);
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
    const barW = clamp(r * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
    const barX = clamp(dx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
    const hpBarY = clamp(dy - r - (shieldRatio > 0 ? 11 : 9), LANE_TOP + (shieldRatio > 0 ? 8 : 3), LANE_BOTTOM - 7);
    g.fillRect(barX - 1, hpBarY - 1, barW + 2, 6);
  }

  if (anyShield) {
    g.fillStyle(0x0f131a, 0.92);
    for (let i = 0; i < count; i += 1) {
      const d = dummies[i];
      if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
      const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
      if (!(shieldRatio > 0)) continue;
      const r = clamp(d.radius, 4, 36);
      const margin = r + 6;
      const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
      const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
      const barW = clamp(r * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
      const barX = clamp(dx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
      const hpBarY = clamp(dy - r - 11, LANE_TOP + 8, LANE_BOTTOM - 7);
      const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
      g.fillRect(barX - 1, shieldY - 1, barW + 2, 4);
    }
  }

  // Pass 2: ALL bright dummy hulls, inner plates, center pips, cyan shield arcs, hit-flash rims/disks, and bar bright fills.
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    // Lifted outer hulls clear WCAG 1.4.11 >= 3.05:1 over both 0x0b0e14 outline and lane asphalt (0x25282f).
    g.fillStyle(d.armored ? 0x728196 : 0x68748a, 1);
    fillPolyDisk(g, dx, dy, r, UNIT_CIRCLE_8);
    g.fillStyle(d.armored ? 0x94a3b8 : 0x828fa4, 1);
    fillPolyDisk(g, dx, dy, r * (d.armored ? 0.62 : 0.56), UNIT_CIRCLE_8);
    g.fillStyle(0xe2e8f0, 0.78);
    fillPolyDisk(g, dx, dy, Math.max(2, r * 0.22), UNIT_CIRCLE_8);
  }

  if (anyShield) {
    g.fillStyle(0x7dd3fc, 0.92);
    for (let i = 0; i < count; i += 1) {
      const d = dummies[i];
      if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
      const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
      if (!(shieldRatio > 0)) continue;
      const r = clamp(d.radius, 4, 36);
      const margin = r + 6;
      const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
      const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
      fillPolyRingRange(g, dx, dy, r + 3.2, 2.2, UNIT_CIRCLE_12, 6, 6);
    }
  }

  let lastHitColor = -1;
  let lastHitAlpha = -1;
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const hitAlpha = clamp01(finiteOr(d.flashAlpha, 0));
    if (!(hitAlpha > 0.01)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    const brightBoost = clamp01((hitAlpha - 0.25) / 0.3);
    const rimRamp = quantizeStep(effFlash, 12);
    const rimLow = lerpColorHex(0xeed0b8, 0xf2d4b8, brightBoost);
    const rimHigh = lerpColorHex(0xfdeab8, 0xfef3c7, brightBoost);
    const rimColor = lerpColorHex(rimLow, rimHigh, rimRamp);
    const rimAlpha = clamp(((0.45 + 0.2 * brightBoost) + 0.3 * rimRamp) * hitAlpha, 0, 0.95);
    if (rimColor !== lastHitColor || rimAlpha !== lastHitAlpha) {
      g.fillStyle(rimColor, rimAlpha);
      lastHitColor = rimColor;
      lastHitAlpha = rimAlpha;
    }
    fillPolyRingRange(g, dx, dy, r + 1.4, 2.4, UNIT_CIRCLE_8, 0, 8);
    if (effFlash > 0 && brightBoost > 0) {
      const diskAlpha = clamp(0.78 * effFlash * hitAlpha * brightBoost, 0, 0.85);
      if (diskAlpha > 0.01) {
        // Warm ivory-white (255,251,235) >= all dummy hull/plate/center-pip RGB channels (max 209,217,228): 0 float/8-bit inversions across 0%..100%.
        if (0xfffbeb !== lastHitColor || diskAlpha !== lastHitAlpha) {
          g.fillStyle(0xfffbeb, diskAlpha);
          lastHitColor = 0xfffbeb;
          lastHitAlpha = diskAlpha;
        }
        fillPolyDisk(g, dx, dy, r * 0.94, UNIT_CIRCLE_8);
      }
    }
  }

  // Single-batch Pass-2 1px steel-gray trough frame (>= 3.4:1 vs asphalt, >= 4.2:1 vs 0x0f131a trough, >= 3.2:1 below HP fill).
  g.fillStyle(SHOWCASE_BAR_TROUGH_FRAME_HEX, SHOWCASE_BAR_TROUGH_FRAME_ALPHA);
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
    const barW = clamp(r * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
    const barX = clamp(dx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
    const hpBarY = clamp(dy - r - (shieldRatio > 0 ? 11 : 9), LANE_TOP + (shieldRatio > 0 ? 8 : 3), LANE_BOTTOM - 7);
    const frameX = barX - 1;
    const frameW = barW + 2;
    const hpFrameY = hpBarY - 1;
    g.fillRect(frameX, hpFrameY, frameW, 1);
    g.fillRect(frameX, hpFrameY + 5, frameW, 1);
    g.fillRect(frameX, hpBarY, 1, 4);
    g.fillRect(barX + barW, hpBarY, 1, 4);
    if (shieldRatio > 0) {
      const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
      const shieldFrameY = shieldY - 1;
      g.fillRect(frameX, shieldFrameY, frameW, 1);
      g.fillRect(frameX, shieldFrameY + 3, frameW, 1);
      g.fillRect(frameX, shieldY, 1, 2);
      g.fillRect(barX + barW, shieldY, 1, 2);
    }
  }

  let hpStyled = false;
  for (let i = 0; i < count; i += 1) {
    const d = dummies[i];
    if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
    const hpRatio = clamp01(finiteOr(d.hpRatio, 0));
    if (!(hpRatio > 0)) continue;
    const r = clamp(d.radius, 4, 36);
    const margin = r + 6;
    const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
    const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
    const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
    const barW = clamp(r * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
    const barX = clamp(dx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
    const hpBarY = clamp(dy - r - (shieldRatio > 0 ? 11 : 9), LANE_TOP + (shieldRatio > 0 ? 8 : 3), LANE_BOTTOM - 7);
    if (!hpStyled) {
      g.fillStyle(0xe2e8f0, 0.96);
      hpStyled = true;
    }
    g.fillRect(barX, hpBarY, barW * hpRatio, 4);
  }

  if (anyShield) {
    g.fillStyle(0x7dd3fc, 0.96);
    for (let i = 0; i < count; i += 1) {
      const d = dummies[i];
      if (!d || !d.alive || !Number.isFinite(d.x) || !Number.isFinite(d.y) || !Number.isFinite(d.radius) || !(d.radius > 0)) continue;
      const shieldRatio = clamp01(finiteOr(d.shieldRatio, 0));
      if (!(shieldRatio > 0)) continue;
      const r = clamp(d.radius, 4, 36);
      const margin = r + 6;
      const dx = clamp(d.x, LANE_LEFT + margin, LANE_RIGHT - margin);
      const dy = clamp(d.y, LANE_TOP + margin, LANE_BOTTOM - margin);
      const barW = clamp(r * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
      const barX = clamp(dx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
      const hpBarY = clamp(dy - r - 11, LANE_TOP + 8, LANE_BOTTOM - 7);
      const shieldY = Math.max(LANE_TOP + 3, hpBarY - 5);
      g.fillRect(barX, shieldY, barW * shieldRatio, 2);
    }
  }
}

function drawShowcaseTurretAndMuzzle(
  g: GraphicsLike, state: TurretShowcaseRenderState, flashVisible: boolean, effFlash: number, reducedMotion = false,
): void {
  const def = state.turretDef;
  if (def === null) return;
  const heat = clamp01(finiteOr(state.heatRatio, 0));
  const inRedline = heat >= 0.7;
  const safeAimAngle = clamp(finiteOr(state.aimAngle, -Math.PI * 0.5), SHOWCASE_AIM_MIN_ANGLE, SHOWCASE_AIM_MAX_ANGLE);
  const safeRecoil = clamp(finiteOr(state.recoilPx, 0), 0, 18);
  const recoil = reducedMotion === true ? 0 : safeRecoil;

  g.fillStyle(0x0b0e14, 1);
  fillPolyDisk(g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, 21, UNIT_CIRCLE_8);
  g.fillStyle(0x2b3038, 1);
  fillPolyDisk(g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, 19.5, UNIT_CIRCLE_8);
  g.fillStyle(0x4a525d, 1);
  fillPolyDisk(g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, 14.5, UNIT_CIRCLE_8);

  g.fillStyle(0x11151d, 1);
  fillPolyRingRange(g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, 16.8, 3.4, UNIT_CIRCLE_8, 0, 8);
  const ringColor = inRedline
    ? lerpColorHex(0xf2a33c, 0xfde047, effFlash)
    : heat >= 0.45 ? lerpColorHex(0xe89b3c, 0xfccf4d, effFlash) : lerpColorHex(0x67b8e8, 0x9be2ff, effFlash);
  g.fillStyle(ringColor, lerp(0.76, 0.94, effFlash));
  fillPolyRingRange(g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, 16.8, 2.2, UNIT_CIRCLE_8, 0, 8);

  drawTurretBarrelProfile(
    g, SHOWCASE_TURRET_X, SHOWCASE_TURRET_Y, safeAimAngle, recoil, def.delivery, heat, inRedline, flashVisible, effFlash, false,
  );

  const muzzleA = clamp01(finiteOr(state.muzzleFlashAlpha, 0));
  if (muzzleA > 0.02) {
    const muzzleFlash = reducedMotion === true ? 0 : effFlash;
    const cos = Math.cos(safeAimAngle), sin = Math.sin(safeAimAngle);
    const perpX = -sin, perpY = cos;
    const tipOffset = hasOwn(MUZZLE_TIP_OFFSET, def.delivery) ? MUZZLE_TIP_OFFSET[def.delivery] : 37.5;
    const baseDist = Math.max(18, tipOffset - recoil);
    const mx = SHOWCASE_TURRET_X + cos * baseDist, my = SHOWCASE_TURRET_Y + sin * baseDist;
    const brightBoost = clamp01((muzzleA - 0.25) / 0.35);
    const muzzleRamp = quantizeStep(muzzleFlash, 12);
    const outerLen = 10 + 10 * muzzleFlash, outerHalfW = 4.5 + 3.5 * muzzleFlash;
    const outerLow = lerpColorHex(0xd8a696, 0xe2b296, brightBoost);
    const outerHigh = lerpColorHex(0xf5c8b6, 0xfde6be, brightBoost);
    const outerAlpha = clamp((0.42 + (0.34 + 0.16 * brightBoost) * muzzleRamp) * muzzleA, 0, 0.94);
    g.fillStyle(lerpColorHex(outerLow, outerHigh, muzzleRamp), outerAlpha);
    g.fillTriangle(mx + perpX * outerHalfW, my + perpY * outerHalfW, mx + cos * outerLen, my + sin * outerLen, mx - perpX * outerHalfW, my - perpY * outerHalfW);
    if (muzzleFlash > 0 && brightBoost > 0) {
      const coreAlpha = clamp(0.92 * muzzleFlash * muzzleA * brightBoost, 0, 0.96);
      if (coreAlpha > 0.01) {
        const coreLen = 6 + 7 * muzzleFlash, coreHalfW = 2.2 + 1.8 * muzzleFlash;
        g.fillStyle(lerpColorHex(0xfef3c7, 0xfffbeb, muzzleFlash), coreAlpha);
        g.fillTriangle(mx + perpX * coreHalfW, my + perpY * coreHalfW, mx + cos * coreLen, my + sin * coreLen, mx - perpX * coreHalfW, my - perpY * coreHalfW);
      }
    }
  }
}

function drawShowcaseTurretSwitchers(
  g: GraphicsLike, pulseDir: -1 | 0 | 1, pulseRatio: number,
): void {
  const c = ARMORY_SHOWCASE_COLORS;
  fillBoxWithBorder(g, SHOWCASE_PREV_BTN, c.switcherFill, 0.98, 1.5, c.switcherBorder, 1);
  if (pulseDir === -1 && pulseRatio > 0) {
    drawRectBorderFast(
      g, SHOWCASE_PREV_BTN.x, SHOWCASE_PREV_BTN.y, SHOWCASE_PREV_BTN.w, SHOWCASE_PREV_BTN.h,
      2, c.switchPulseCyan, 0.9 * pulseRatio,
    );
  }
  const prevCx = SHOWCASE_PREV_BTN.x + SHOWCASE_PREV_BTN.w * 0.5;
  const prevCy = SHOWCASE_PREV_BTN.y + SHOWCASE_PREV_BTN.h * 0.5;
  g.fillStyle(c.switcherChevron, 1);
  g.fillTriangle(prevCx - 7, prevCy, prevCx + 5, prevCy - 9, prevCx + 5, prevCy + 9);

  fillBoxWithBorder(g, SHOWCASE_NEXT_BTN, c.switcherFill, 0.98, 1.5, c.switcherBorder, 1);
  if (pulseDir === 1 && pulseRatio > 0) {
    drawRectBorderFast(
      g, SHOWCASE_NEXT_BTN.x, SHOWCASE_NEXT_BTN.y, SHOWCASE_NEXT_BTN.w, SHOWCASE_NEXT_BTN.h,
      2, c.switchPulseCyan, 0.9 * pulseRatio,
    );
  }
  const nextCx = SHOWCASE_NEXT_BTN.x + SHOWCASE_NEXT_BTN.w * 0.5;
  const nextCy = SHOWCASE_NEXT_BTN.y + SHOWCASE_NEXT_BTN.h * 0.5;
  g.fillStyle(c.switcherChevron, 1);
  g.fillTriangle(nextCx + 7, nextCy, nextCx - 5, nextCy - 9, nextCx - 5, nextCy + 9);
}

const SHOWCASE_ROSTER_MAX_PIPS = 6;
const SHOWCASE_ROSTER_PIP_W = 28;
const SHOWCASE_ROSTER_PIP_GAP = 8;

function drawShowcaseRosterStrip(
  g: GraphicsLike, isUnlock: boolean, opts: ShowcaseModalRenderOptions,
  pulseDir: -1 | 0 | 1, pulseRatio: number, prevSolidColor = -1,
): void {
  const rawActive = opts.activeTurretIndex;
  if (rawActive === undefined || !Number.isFinite(rawActive)) return;
  const rawCount = opts.turretCount;
  const count = rawCount === undefined
    ? SHOWCASE_ROSTER_MAX_PIPS
    : rawCount === Number.POSITIVE_INFINITY
      ? SHOWCASE_ROSTER_MAX_PIPS
      : !Number.isFinite(rawCount)
        ? 1
        : Math.max(1, Math.min(SHOWCASE_ROSTER_MAX_PIPS, Math.trunc(rawCount)));
  const activeIdx = Math.trunc(rawActive);
  if (activeIdx < 0 || activeIdx >= count) return;

  const rawEquipped = opts.equippedTurretIndex;
  const equippedIdx = rawEquipped !== undefined && Number.isFinite(rawEquipped) ? Math.trunc(rawEquipped) : -1;
  const rawUnlocked = opts.unlockedTurretMask;
  const unlockedMask = rawUnlocked !== undefined && Number.isFinite(rawUnlocked) && rawUnlocked > 0
    ? (Math.trunc(rawUnlocked) >>> 0)
    : 0;
  const rawAffordable = opts.affordableTurretMask;
  const affordableMask = rawAffordable !== undefined && Number.isFinite(rawAffordable) && rawAffordable > 0
    ? (Math.trunc(rawAffordable) >>> 0)
    : 0;

  const strip = SHOWCASE_ROSTER_STRIP_RECT;
  const totalW = count * SHOWCASE_ROSTER_PIP_W + (count - 1) * SHOWCASE_ROSTER_PIP_GAP;
  const startX = strip.x + (strip.w - totalW) * 0.5;
  const stepX = SHOWCASE_ROSTER_PIP_W + SHOWCASE_ROSTER_PIP_GAP;
  const c = ARMORY_SHOWCASE_COLORS;

  let lastPipColor = prevSolidColor;
  for (let i = 0; i < count; i += 1) {
    const bit = 1 << i;
    const isEquipped = i === equippedIdx;
    const isUnlocked = (unlockedMask & bit) !== 0;
    const isAffordableLocked = !isUnlocked && (affordableMask & bit) !== 0;
    const pipX = startX + i * stepX;
    if (i === activeIdx) {
      const color = isEquipped || isUnlock || isAffordableLocked
        ? c.rosterPipActiveGold
        : isUnlocked
          ? c.rosterPipActiveUnlocked
          : c.rosterPipActiveLocked;
      if (color !== lastPipColor) {
        g.fillStyle(color, 1);
        lastPipColor = color;
      }
      g.fillRect(pipX, strip.y, SHOWCASE_ROSTER_PIP_W, strip.h);
    } else {
      const color = isEquipped
        ? c.rosterPipEquipped
        : isUnlocked
          ? c.rosterPipUnlocked
          : isAffordableLocked
            ? c.rosterPipAffordable
            : c.rosterPipLocked;
      if (color !== lastPipColor) {
        g.fillStyle(color, 1);
        lastPipColor = color;
      }
      g.fillRect(pipX, strip.y + 1, SHOWCASE_ROSTER_PIP_W, strip.h - 2);
    }
  }

  if (opts.isTouchMode === true && count > 1) {
    const topY = strip.y;
    const bottomY = strip.y + strip.h;
    const cy = topY + strip.h * 0.5;
    const endX = startX + totalW;
    g.fillStyle(c.rosterSwipeChevron, 0.9);
    g.fillTriangle(startX - 14, cy, startX - 9, topY, startX - 9, bottomY);
    g.fillTriangle(endX + 14, cy, endX + 9, topY, endX + 9, bottomY);
    if (pulseDir === -1 && pulseRatio > 0) {
      g.fillStyle(c.switchPulseCyan, pulseRatio);
      g.fillTriangle(startX - 14, cy, startX - 9, topY, startX - 9, bottomY);
    } else if (pulseDir === 1 && pulseRatio > 0) {
      g.fillStyle(c.switchPulseCyan, pulseRatio);
      g.fillTriangle(endX + 14, cy, endX + 9, topY, endX + 9, bottomY);
    }
  }
}

function isRenderableShowcaseProjectile(proj: DeliveryProjectileSnapshot | null | undefined): proj is DeliveryProjectileSnapshot {
  if (!proj) return false;
  if (
    !Number.isFinite(proj.x) || !Number.isFinite(proj.y) ||
    !Number.isFinite(proj.vx) || !Number.isFinite(proj.vy) ||
    !Number.isFinite(proj.radius) || !(proj.radius > 0) || proj.radius > 64
  ) return false;
  if (proj.x < LANE_LEFT || proj.x > LANE_RIGHT || proj.y < LANE_TOP || proj.y > LANE_BOTTOM) return false;
  if (
    (proj.targetX !== undefined && (!Number.isFinite(proj.targetX) || proj.targetX < LANE_LEFT || proj.targetX > LANE_RIGHT)) ||
    (proj.targetY !== undefined && (!Number.isFinite(proj.targetY) || proj.targetY < LANE_TOP || proj.targetY > LANE_BOTTOM)) ||
    (proj.blastRadius !== undefined && (!Number.isFinite(proj.blastRadius) || !(proj.blastRadius > 0) || proj.blastRadius > 160))
  ) return false;
  return true;
}

function drawShowcaseBurnZone(
  g: GraphicsLike,
  zone: BurnZoneSnapshot | null | undefined,
  flashVisible: boolean,
  effFlash: number,
  elapsedMs: number,
  reducedMotion: boolean,
  passMode: BurnZonePassMode,
): void {
  if (!zone) return;
  if (
    !Number.isFinite(zone.x) || !Number.isFinite(zone.y) ||
    !Number.isFinite(zone.radius) || !(zone.radius > 0) ||
    !Number.isFinite(zone.remainingTicks) || !(zone.remainingTicks > 0) ||
    !Number.isFinite(zone.maxTicks) || !(zone.maxTicks > 0)
  ) return;
  if (zone.x <= LANE_INNER_LEFT || zone.x >= LANE_INNER_RIGHT || zone.y <= LANE_INNER_TOP || zone.y >= LANE_INNER_BOTTOM) return;
  const maxR = Math.min(zone.x - LANE_INNER_LEFT, LANE_INNER_RIGHT - zone.x, zone.y - LANE_INNER_TOP, LANE_INNER_BOTTOM - zone.y);
  if (!(maxR > 1)) return;
  if (zone.radius > maxR) {
    clampedBurnZoneScratch.x = zone.x;
    clampedBurnZoneScratch.y = zone.y;
    clampedBurnZoneScratch.radius = maxR;
    clampedBurnZoneScratch.remainingTicks = zone.remainingTicks;
    clampedBurnZoneScratch.maxTicks = zone.maxTicks;
    drawBurnZone(
      g, clampedBurnZoneScratch, flashVisible, effFlash, elapsedMs, SHOWCASE_LANE_CLIP_BOUNDS, reducedMotion, passMode,
    );
  } else {
    drawBurnZone(
      g, zone, flashVisible, effFlash, elapsedMs, SHOWCASE_LANE_CLIP_BOUNDS, reducedMotion, passMode,
    );
  }
}

function drawShowcaseMutedLockIcon(g: GraphicsLike, btn: Rect): void {
  const iconCx = btn.x + 22;
  const cy = btn.y + btn.h * 0.5;
  g.fillStyle(0x94a3b8, 0.95);
  g.fillRect(iconCx - 3, cy - 7, 6, 2);
  g.fillRect(iconCx - 3, cy - 5, 2, 4);
  g.fillRect(iconCx + 1, cy - 5, 2, 4);
  g.fillStyle(0xcbd5e1, 0.92);
  g.fillRect(iconCx - 5, cy - 1, 10, 8);
  g.fillStyle(0x1e293b, 1);
  g.fillRect(iconCx - 1, cy + 1.5, 2, 3);
}

/**
 * Renders the complete live Turret Showcase modal in strict Painter's order.
 * Strictly zero-earcut, zero-`strokePath`, zero-GC, and WCAG / flash-monotonic.
 */
export function drawTurretShowcaseModal(
  g: GraphicsLike, state: TurretShowcaseRenderState, opts: ShowcaseModalRenderOptions,
): void {
  if (!state.open || state.turretDef === null) return;
  const c = ARMORY_SHOWCASE_COLORS;
  const effFlash = effectiveFlash(opts.flashEnabled, opts.flashIntensity);
  const flashVisible = effFlash > 0;
  const reducedMotion = opts.reducedMotion === true;
  const elapsedMs = sanitizeVisualTimeSec(state.elapsedMs) * 1000;
  const switchPulseDir: -1 | 0 | 1 =
    opts.switchPulseDir === -1 ? -1 : opts.switchPulseDir === 1 ? 1 : 0;
  const switchPulseRatio =
    switchPulseDir !== 0 && opts.switchPulseRatio !== undefined
      ? clamp01(opts.switchPulseRatio)
      : 0;

  // 1. Dark modal veil covering 0..540 x 66..906
  g.fillStyle(c.modalVeil, 0.84);
  g.fillRect(SHOWCASE_VEIL_RECT.x, SHOWCASE_VEIL_RECT.y, SHOWCASE_VEIL_RECT.w, SHOWCASE_VEIL_RECT.h);

  // 2. Modal chassis + mode-colored WCAG >= 3.0:1 border
  const { x: mx, y: my, w: mw, h: mh } = SHOWCASE_MODAL_RECT;
  const isUnlock = state.mode === 'unlock';
  fillBoxWithBorder(g, SHOWCASE_MODAL_RECT, c.modalChassis, 0.99, 2, isUnlock ? c.modalBorderUnlock : c.modalBorderPreview, 1);
  g.fillStyle(c.modalHeaderBg, 0.96);
  g.fillRect(mx + 2, my + 2, mw - 4, 84);
  if (isUnlock) {
    const pulse01 =
      flashVisible && !reducedMotion
        ? 0.5 + 0.5 * Math.sin(sanitizeVisualTimeSec(opts.visualTimeMs) * TWO_PI * MODAL_UNLOCK_PULSE_HZ)
        : 0;
    const arm = 16;
    g.fillStyle(lerpColorHex(c.modalBorderUnlock, c.modalBorderUnlockFlash, effFlash * (0.45 + 0.55 * pulse01)), 1);
    g.fillRect(mx, my, arm, 3); g.fillRect(mx, my, 3, arm);
    g.fillRect(mx + mw - arm, my, arm, 3); g.fillRect(mx + mw - 3, my, 3, arm);
    g.fillRect(mx, my + mh - 3, arm, 3); g.fillRect(mx, my + mh - arm, 3, arm);
    g.fillRect(mx + mw - arm, my + mh - 3, arm, 3); g.fillRect(mx + mw - 3, my + mh - arm, 3, arm);
  }

  // 3. Miniature firing lane -> header turret switchers -> 4. BurnZones -> 5. Dummies -> 6. Turret + Muzzle -> 7. Projectiles
  drawShowcaseFiringLane(g);
  if (opts.showTurretSwitchers !== false) {
    drawShowcaseTurretSwitchers(g, switchPulseDir, switchPulseRatio);
  }
  const burnZoneCount = state.burnZones.length;
  if (burnZoneCount === 1) {
    drawShowcaseBurnZone(g, state.burnZones[0], flashVisible, effFlash, elapsedMs, reducedMotion, 'both');
  } else if (burnZoneCount > 1) {
    for (let i = 0; i < burnZoneCount; i += 1) {
      drawShowcaseBurnZone(g, state.burnZones[i], flashVisible, effFlash, elapsedMs, reducedMotion, 'backing');
    }
    for (let i = 0; i < burnZoneCount; i += 1) {
      drawShowcaseBurnZone(g, state.burnZones[i], flashVisible, effFlash, elapsedMs, reducedMotion, 'foreground');
    }
  }
  // Suppress pure-white 0xfffbeb transient dummy hit-flash disks & muzzle cores under reducedMotion
  // while keeping static burnZone/barrel effFlash parity with standalone drawBurnZone(reducedMotion).
  const transientFlash = reducedMotion ? 0 : effFlash;
  drawShowcaseDummies(g, state, transientFlash);
  drawShowcaseTurretAndMuzzle(g, state, flashVisible, effFlash, reducedMotion);
  const projCount = state.projectiles.length;
  if (projCount === 1) {
    const proj = state.projectiles[0];
    if (isRenderableShowcaseProjectile(proj)) {
      drawDeliveryProjectile(
        g, proj, flashVisible, effFlash, elapsedMs, SHOWCASE_LANE_CLIP_BOUNDS, SHOWCASE_LANE_CLIP_BOUNDS, reducedMotion, 'both',
      );
    }
  } else if (projCount > 1) {
    for (let i = 0; i < projCount; i += 1) {
      const proj = state.projectiles[i];
      if (!isRenderableShowcaseProjectile(proj)) continue;
      drawDeliveryProjectile(
        g, proj, flashVisible, effFlash, elapsedMs, SHOWCASE_LANE_CLIP_BOUNDS, SHOWCASE_LANE_CLIP_BOUNDS, reducedMotion, 'backing',
      );
    }
    for (let i = 0; i < projCount; i += 1) {
      const proj = state.projectiles[i];
      if (!isRenderableShowcaseProjectile(proj)) continue;
      drawDeliveryProjectile(
        g, proj, flashVisible, effFlash, elapsedMs, SHOWCASE_LANE_CLIP_BOUNDS, SHOWCASE_LANE_CLIP_BOUNDS, reducedMotion, 'foreground',
      );
    }
  }

  // 8. Impact/blast rings (12-gon triangle-strip ring) & sparks (fillRect chips)
  // Preserves R111 0.55 Flash-OFF / reducedMotion scale parity while quantizing the 0%..100% Flash ramp to 12 monotonic steps
  // (0 float & 0 8-bit drops over dark lane surfaces); WCAG 2.1 SC 2.3.1 < 3 Hz gating + 0.25 throttled cap live in turretShowcase.ts.
  // Normalize overlapping throttled rings by 1 / activeThrottledRingCount so stacked calm rings stay strictly |ΔL| < 0.09 (bit-identical when count <= 1).
  const ringScale = lerp(0.55, 1.0, quantizeStep(transientFlash, 12));
  const ringCount = state.rings.length;
  let activeThrottledRingCount = 0;
  if (ringCount > 1) {
    for (let i = 0; i < ringCount; i += 1) {
      const ring = state.rings[i];
      if (!ring) continue;
      if (!Number.isFinite(ring.x) || !Number.isFinite(ring.y)) continue;
      if (ring.x <= LANE_INNER_LEFT || ring.x >= LANE_INNER_RIGHT || ring.y <= LANE_INNER_TOP || ring.y >= LANE_INNER_BOTTOM) continue;
      const lw = clamp(finiteOr(ring.lineWidth, 2), 1, 8);
      const maxR = Math.min(ring.x - LANE_INNER_LEFT, LANE_INNER_RIGHT - ring.x, ring.y - LANE_INNER_TOP, LANE_INNER_BOTTOM - ring.y) - lw * 0.5;
      const rr = Math.min(finiteOr(ring.radius, 0), maxR);
      if (!(rr > 0.5)) continue;
      const rawAlpha = clamp01(finiteOr(ring.alpha, 0));
      if (rawAlpha > 0.01 && rawAlpha <= SHOWCASE_THROTTLED_RING_ALPHA_CEIL) {
        activeThrottledRingCount += 1;
      }
    }
  }
  const throttledRingInvCount = activeThrottledRingCount > 1 ? 1 / activeThrottledRingCount : 1;
  let lastFxColor = -1;
  let lastFxAlpha = -1;
  for (let i = 0; i < ringCount; i += 1) {
    const ring = state.rings[i];
    if (!ring) continue;
    if (!Number.isFinite(ring.x) || !Number.isFinite(ring.y)) continue;
    if (ring.x <= LANE_INNER_LEFT || ring.x >= LANE_INNER_RIGHT || ring.y <= LANE_INNER_TOP || ring.y >= LANE_INNER_BOTTOM) continue;
    const lw = clamp(finiteOr(ring.lineWidth, 2), 1, 8);
    const maxR = Math.min(ring.x - LANE_INNER_LEFT, LANE_INNER_RIGHT - ring.x, ring.y - LANE_INNER_TOP, LANE_INNER_BOTTOM - ring.y) - lw * 0.5;
    const rr = Math.min(finiteOr(ring.radius, 0), maxR);
    const rawAlpha = clamp01(finiteOr(ring.alpha, 0));
    const baseRa = rawAlpha * ringScale;
    if (!(rr > 0.5) || !(baseRa > 0.01)) continue;
    const ra =
      throttledRingInvCount < 1 && rawAlpha <= SHOWCASE_THROTTLED_RING_ALPHA_CEIL
        ? baseRa * throttledRingInvCount
        : baseRa;
    const ringColor = sanitizeColor(ring.color, c.modalBorderUnlock);
    if (ringColor !== lastFxColor || ra !== lastFxAlpha) {
      g.fillStyle(ringColor, ra);
      lastFxColor = ringColor;
      lastFxAlpha = ra;
    }
    fillPolyRingRange(g, ring.x, ring.y, rr, lw, UNIT_CIRCLE_12, 0, 12);
  }
  const sparkScale = lerp(0.45, 1.0, transientFlash);
  for (let i = 0; i < state.sparks.length; i += 1) {
    const spark = state.sparks[i];
    if (!spark) continue;
    if (!Number.isFinite(spark.x) || !Number.isFinite(spark.y) || !Number.isFinite(spark.size) || !(spark.size > 0)) continue;
    const sz = clamp(spark.size, 0.5, 16);
    const half = sz * 0.5;
    if (spark.x - half < LANE_INNER_LEFT || spark.x + half > LANE_INNER_RIGHT || spark.y - half < LANE_INNER_TOP || spark.y + half > LANE_INNER_BOTTOM) continue;
    const sa = clamp01(finiteOr(spark.alpha, 0)) * sparkScale;
    if (!(sa > 0.01)) continue;
    const sparkColor = sanitizeColor(spark.color, c.modalBorderUnlock);
    if (sparkColor !== lastFxColor || sa !== lastFxAlpha) {
      g.fillStyle(sparkColor, sa);
      lastFxColor = sparkColor;
      lastFxAlpha = sa;
    }
    g.fillRect(spark.x - half, spark.y - half, sz, sz);
  }

  // 9. 4 normalized stat bars in 2x2 SHOWCASE_STAT_BAR_AREA
  const barCount = Math.min(4, state.statBars.length);
  for (let i = 0; i < barCount; i += 1) {
    const bar = state.statBars[i];
    if (!bar) continue;
    const cell = getShowcaseStatBarRect(i);
    const ratio = clamp01(finiteOr(bar.ratio, 0));
    fillBoxWithBorder(g, cell, c.statCellBg, 0.96, 1, c.statBorder, 1);
    g.fillStyle(c.statTrough, 1);
    g.fillRect(cell.barX, cell.barY, cell.barW, cell.barH);
    const fillW = (cell.barW - 2) * ratio;
    if (fillW > 0.5) {
      g.fillStyle(i < 2 ? c.statFillAmber : c.statFillCyan, 0.96);
      g.fillRect(cell.barX + 1, cell.barY + 1, fillW, cell.barH - 2);
    }
    drawRectBorderFast(g, cell.barX, cell.barY, cell.barW, cell.barH, 1, c.statBorder, 1);
  }

  // 9.5. Segmented 6-turret roster progress strip (pure fillRect + touch-only fillTriangle chevrons, zero earcut, zero strobe)
  drawShowcaseRosterStrip(g, isUnlock, opts, switchPulseDir, switchPulseRatio, barCount > 0 ? c.statBorder : -1);

  // 10. Action buttons: SHOWCASE_LAUNCH_BTN & SHOWCASE_CLOSE_BTN
  const tone = opts.launchButtonTone ?? 'amber';
  const launchFill =
    tone === 'emerald'
      ? c.launchEmeraldFill
      : tone === 'muted'
        ? c.launchMutedFill
        : tone === 'danger'
          ? c.launchDangerFill
          : c.launchFill;
  const launchTrim =
    tone === 'emerald'
      ? c.launchEmeraldTrim
      : tone === 'muted'
        ? c.launchMutedTrim
        : tone === 'danger'
          ? c.launchDangerTrim
          : c.launchTrim;
  fillBoxWithBorder(g, SHOWCASE_LAUNCH_BTN, launchFill, 0.98, 2, launchTrim, 1);
  if (tone === 'muted') {
    drawShowcaseMutedLockIcon(g, SHOWCASE_LAUNCH_BTN);
  }
  fillBoxWithBorder(g, SHOWCASE_CLOSE_BTN, c.closeFill, 0.98, 1.5, c.closeTrim, 1);
}
