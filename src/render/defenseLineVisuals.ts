/**
 * Localized defense-line close-quarters proximity threat solver & procedural renderer.
 * Pure TypeScript: zero Phaser/DOM imports, zero per-frame allocations, zero WebGL strokePath/earcut,
 * WCAG 1.4.11 (>= 3.10:1 float & 8-bit over asphalt, lane dash, centerline, dark backing & hazard stripes),
 * WCAG 2.1 SC 2.3.1 (< 2.0 Hz pulse rate, strictly time-invariant when Flash is OFF).
 */

import { lerpHexColor } from './bossDeathFx';
import { computeBossVisualRadius } from './bossPresentation';
import { clamp, clamp01, resolveSafeIntensity01, sanitizeVisualTimeSec } from './config';
import { tryFillQuadFastBatch } from './fastGraphicsBatch';
import { fillClippedTriangle } from './turretVisuals';

/** Proximity distance (px) above the defense line at which localized lane warnings begin. */
export const DEFENSE_PROXIMITY_WARN_RANGE_PX = 140;
/** Close-quarters critical distance (px) above the defense line escalating to high-contrast coral-amber. */
export const DEFENSE_PROXIMITY_CRITICAL_RANGE_PX = 64;
/** Normalized urgency threshold corresponding to DEFENSE_PROXIMITY_CRITICAL_RANGE_PX. */
export const DEFENSE_PROXIMITY_CRITICAL_URGENCY =
  1 - DEFENSE_PROXIMITY_CRITICAL_RANGE_PX / DEFENSE_PROXIMITY_WARN_RANGE_PX;
/** Warning pulse frequency in Hz (strictly < 2.0 Hz per WCAG 2.1 SC 2.3.1). */
export const DEFENSE_PROXIMITY_PULSE_HZ = 1.5;
/** Maximum distinct lane threat segments retained per frame. */
export const MAX_DEFENSE_LINE_THREATS = 4;

export const DEFENSE_LINE_DEFAULT_ROAD_LEFT = 50;
export const DEFENSE_LINE_DEFAULT_ROAD_RIGHT = 490;
export const DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y = 74;
export const DEFENSE_LINE_DEFAULT_Y = 820;

export const DEFENSE_LINE_THREAT_MIN_HALF_WIDTH = 22;
export const DEFENSE_LINE_THREAT_MAX_HALF_WIDTH = 76;
export const DEFENSE_LINE_THREAT_MERGE_GAP_PX = 10;
export const DEFENSE_LINE_INNER_MARGIN_PX = 4;
export const DEFENSE_LINE_BELOW_CLIP_MARGIN_PX = 6;
export const DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX = 4;

/** Dark backing plate hex ensuring WCAG >= 4.52:1 over hazard stripes (#bc8025) & centerline (#685434). */
export const DEFENSE_LINE_BACKING_HEX = 0x0d1015;
export const DEFENSE_LINE_BACKING_BASE_ALPHA = 0.84;

/**
 * Standard proximity warning amber-gold ramp (steady <= flash channel-wise & luminance-wise):
 * R: 245 <= 253, G: 180 <= 224, B: 69 <= 74.
 * Clears >= 4.84:1 backed (incl. #bc8025 hazard stripe) and >= 3.37:1 bare over #0d1015/#25282f/#333845/#685434.
 */
export const DEFENSE_LINE_WARN_STEADY_HEX = 0xf5b445;
export const DEFENSE_LINE_WARN_FLASH_HEX = 0xfde04a;

/**
 * Boss / critical close-quarters coral-amber ramp (steady <= flash channel-wise & luminance-wise):
 * R: 255 <= 255, G: 158 <= 190, B: 112 <= 140.
 * Clears >= 4.52:1 backed (incl. #bc8025 hazard stripe) and >= 3.13:1 bare over #0d1015/#25282f/#333845/#685434.
 */
export const DEFENSE_LINE_CRITICAL_STEADY_HEX = 0xff9e70;
export const DEFENSE_LINE_CRITICAL_FLASH_HEX = 0xffbe8c;

/** High-urgency clutch threshold at which chevron wings escalate to bold dark-backed silhouette + apex cap. */
export const DEFENSE_LINE_CLUTCH_URGENCY = 0.6;
/**
 * High-contrast clutch chevron apex-cap ramp (steady <= flash channel-wise & luminance-wise):
 * R: 255 <= 255, G: 228 <= 245, B: 184 <= 214.
 * Clears >= 9.5:1 (u >= 0.60) / >= 10.3:1 (Boss u >= 0.78) backed over 0x0d1015 on #bc8025 hazard stripes and >= 5.2:1 bare over road surfaces.
 */
export const DEFENSE_LINE_APEX_CAP_STEADY_HEX = 0xffe4b8;
export const DEFENSE_LINE_APEX_CAP_FLASH_HEX = 0xfff5d6;

const TWO_PI = Math.PI * 2;
const BOSS_MIN_ENGAGE_Y = 148;
const BOSS_HUD_BOTTOM_Y = 130;

export interface DefenseLineThreatSlot {
  x: number;
  halfWidth: number;
  urgency: number;
  isBoss: boolean;
}

export interface DefenseLineThreatState {
  count: number;
  maxUrgency: number;
  hasBossThreat: boolean;
  readonly slots: readonly DefenseLineThreatSlot[];
}

export interface DefenseLineThreatAsherLike {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hp: number;
  readonly isBoss?: boolean | undefined;
  readonly entranceComplete?: boolean | undefined;
  readonly isEntering?: boolean | undefined;
}

export interface DefenseLineGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(lineWidth: number, color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillTriangle?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
  beginPath(): unknown;
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  closePath?(): unknown;
  fillPath?(): unknown;
  strokePath(): unknown;
}

export interface DefenseLineCueTone {
  backingColor: number;
  backingAlpha: number;
  fgColor: number;
  fgAlpha: number;
  isCritical: boolean;
  visScale: number;
  pulsePhase: number;
  effectiveFlash: number;
}

export function createDefenseLineThreatScratch(): DefenseLineThreatState {
  const slots: DefenseLineThreatSlot[] = [];
  for (let i = 0; i < MAX_DEFENSE_LINE_THREATS; i += 1) {
    slots.push({
      x: 0,
      halfWidth: DEFENSE_LINE_THREAT_MIN_HALF_WIDTH,
      urgency: 0,
      isBoss: false,
    });
  }
  return {
    count: 0,
    maxUrgency: 0,
    hasBossThreat: false,
    slots,
  };
}

export function createDefenseLineCueToneScratch(): DefenseLineCueTone {
  return {
    backingColor: DEFENSE_LINE_BACKING_HEX,
    backingAlpha: 0,
    fgColor: DEFENSE_LINE_WARN_STEADY_HEX,
    fgAlpha: 0,
    isCritical: false,
    visScale: 0,
    pulsePhase: 0,
    effectiveFlash: 0,
  };
}

const INTERNAL_TONE_SCRATCH = createDefenseLineCueToneScratch();

/**
 * Resolves the WCAG-compliant, Flash-monotonic, time-invariant (when Flash is OFF) visual tone
 * for a defense-line threat segment into a preallocated scratch object (zero allocations).
 */
export function fillDefenseLineCueTone(
  out: DefenseLineCueTone,
  urgency: number,
  isBoss: boolean,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): DefenseLineCueTone {
  const u = Number.isFinite(urgency) ? clamp01(urgency) : 0;
  const isCritical = isBoss === true || u >= DEFENSE_PROXIMITY_CRITICAL_URGENCY;
  const visScale = 0.74 + 0.26 * u;
  const clampedFlash = resolveSafeIntensity01(flashVisible === true, flashIntensity);
  const isFlashOn = clampedFlash > 0;
  const isReducedMotion = reducedMotion === true;

  let pulsePhase = 0;
  let effectiveFlash = 0;
  if (isFlashOn) {
    if (!isReducedMotion) {
      const safeTimeSec = sanitizeVisualTimeSec(timeMs);
      pulsePhase = 0.5 + 0.5 * Math.sin(safeTimeSec * DEFENSE_PROXIMITY_PULSE_HZ * TWO_PI);
    }
    effectiveFlash = clampedFlash * (0.45 + 0.55 * pulsePhase);
  }

  const steadyHex = isCritical ? DEFENSE_LINE_CRITICAL_STEADY_HEX : DEFENSE_LINE_WARN_STEADY_HEX;
  const flashHex = isCritical ? DEFENSE_LINE_CRITICAL_FLASH_HEX : DEFENSE_LINE_WARN_FLASH_HEX;
  const fgColor = isFlashOn ? lerpHexColor(steadyHex, flashHex, effectiveFlash) : steadyHex;
  const baseFgAlpha = isCritical ? 0.88 : 0.86;
  const fgAlpha = Math.min(0.98, baseFgAlpha + (0.94 - baseFgAlpha) * u + 0.04 * effectiveFlash);

  out.backingColor = DEFENSE_LINE_BACKING_HEX;
  out.backingAlpha = DEFENSE_LINE_BACKING_BASE_ALPHA * visScale;
  out.fgColor = fgColor;
  out.fgAlpha = fgAlpha;
  out.isCritical = isCritical;
  out.visScale = visScale;
  out.pulsePhase = pulsePhase;
  out.effectiveFlash = effectiveFlash;
  return out;
}

function safeClamp(value: number, min: number, max: number): number {
  if (min > max) {
    return (min + max) * 0.5;
  }
  return clamp(value, min, max);
}

function isHigherPriority(
  aBoss: boolean,
  aUrgency: number,
  bBoss: boolean,
  bUrgency: number,
): boolean {
  if (aBoss !== bBoss) {
    return aBoss;
  }
  return aUrgency > bUrgency;
}

function canMergeSpans(
  aX: number,
  aHalfW: number,
  bX: number,
  bHalfW: number,
  maxHalfW: number,
): boolean {
  const dist = Math.abs(bX - aX);
  if (dist > aHalfW + bHalfW + DEFENSE_LINE_THREAT_MERGE_GAP_PX) {
    return false;
  }
  const left = Math.min(aX - aHalfW, bX - bHalfW);
  const right = Math.max(aX + aHalfW, bX + bHalfW);
  return (right - left) * 0.5 <= maxHalfW;
}

function mergeIntoSlot(
  slot: DefenseLineThreatSlot,
  candX: number,
  candHalfW: number,
  candUrgency: number,
  candIsBoss: boolean,
  innerLeft: number,
  innerRight: number,
  minHalfW: number,
  maxHalfW: number,
): void {
  const left = Math.min(slot.x - slot.halfWidth, candX - candHalfW);
  const right = Math.max(slot.x + slot.halfWidth, candX + candHalfW);
  const spanHalf = (right - left) * 0.5;
  const mergedHalfW = safeClamp(spanHalf, minHalfW, maxHalfW);
  const mergedX = safeClamp(
    (left + right) * 0.5,
    innerLeft + mergedHalfW,
    innerRight - mergedHalfW,
  );

  slot.x = mergedX;
  slot.halfWidth = mergedHalfW;
  slot.urgency = candUrgency > slot.urgency ? candUrgency : slot.urgency;
  slot.isBoss = slot.isBoss || candIsBoss;
}

function consolidateMergedSlot(
  slots: readonly DefenseLineThreatSlot[],
  mergedIdx: number,
  count: number,
  innerLeft: number,
  innerRight: number,
  minHalfW: number,
  maxHalfW: number,
): number {
  let activeCount = count;
  let focusIdx = mergedIdx;
  let changed = true;
  while (changed && activeCount > 1) {
    changed = false;
    const focus = slots[focusIdx]!;
    for (let j = 0; j < activeCount; j += 1) {
      if (j === focusIdx) {
        continue;
      }
      const other = slots[j]!;
      if (!canMergeSpans(focus.x, focus.halfWidth, other.x, other.halfWidth, maxHalfW)) {
        continue;
      }
      mergeIntoSlot(
        focus,
        other.x,
        other.halfWidth,
        other.urgency,
        other.isBoss,
        innerLeft,
        innerRight,
        minHalfW,
        maxHalfW,
      );
      const lastIdx = activeCount - 1;
      if (j !== lastIdx) {
        const last = slots[lastIdx]!;
        other.x = last.x;
        other.halfWidth = last.halfWidth;
        other.urgency = last.urgency;
        other.isBoss = last.isBoss;
        if (focusIdx === lastIdx) {
          focusIdx = j;
        }
      }
      activeCount -= 1;
      changed = true;
      break;
    }
  }
  return activeCount;
}

/**
 * Scans active ashers in a single zero-GC pass and populates up to MAX_DEFENSE_LINE_THREATS (4)
 * localized lane warning segments prioritized by (isBoss, urgency).
 */
export function collectDefenseLineThreats(
  out: DefenseLineThreatState,
  ashers: readonly DefenseLineThreatAsherLike[],
  roadLeft = DEFENSE_LINE_DEFAULT_ROAD_LEFT,
  roadRight = DEFENSE_LINE_DEFAULT_ROAD_RIGHT,
  topEngageY = DEFENSE_LINE_DEFAULT_TOP_ENGAGE_Y,
  defenseLineY = DEFENSE_LINE_DEFAULT_Y,
): DefenseLineThreatState {
  out.count = 0;
  out.maxUrgency = 0;
  out.hasBossThreat = false;

  const maxSlots = Math.min(MAX_DEFENSE_LINE_THREATS, out.slots.length);
  if (
    maxSlots <= 0 ||
    !Number.isFinite(roadLeft) ||
    !Number.isFinite(roadRight) ||
    !Number.isFinite(topEngageY) ||
    !Number.isFinite(defenseLineY) ||
    roadRight <= roadLeft + DEFENSE_LINE_INNER_MARGIN_PX * 2 ||
    defenseLineY <= topEngageY
  ) {
    return out;
  }

  const innerLeft = roadLeft + DEFENSE_LINE_INNER_MARGIN_PX;
  const innerRight = roadRight - DEFENSE_LINE_INNER_MARGIN_PX;
  const innerSpan = innerRight - innerLeft;
  const maxHalfW = Math.min(DEFENSE_LINE_THREAT_MAX_HALF_WIDTH, innerSpan * 0.5);
  const minHalfW = Math.min(DEFENSE_LINE_THREAT_MIN_HALF_WIDTH, maxHalfW);
  const warnTopY = defenseLineY - DEFENSE_PROXIMITY_WARN_RANGE_PX;
  const slots = out.slots;
  let count = 0;

  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i];
    if (!asher) {
      continue;
    }
    if (
      !Number.isFinite(asher.hp) ||
      asher.hp <= 0 ||
      !Number.isFinite(asher.x) ||
      !Number.isFinite(asher.y) ||
      !Number.isFinite(asher.radius) ||
      asher.radius <= 0 ||
      asher.radius > 1e4 ||
      Math.abs(asher.x) > 1e6 ||
      Math.abs(asher.y) > 1e6
    ) {
      continue;
    }

    const isBoss = asher.isBoss === true;
    if (asher.y < topEngageY) {
      continue;
    }

    const effR = isBoss ? computeBossVisualRadius(asher.radius) : Math.max(8, asher.radius);
    if (asher.x + effR < roadLeft || asher.x - effR > roadRight) {
      continue;
    }
    if (asher.y - effR > defenseLineY + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX) {
      continue;
    }
    if (isBoss) {
      const bossEngageY = Math.max(BOSS_MIN_ENGAGE_Y, BOSS_HUD_BOTTOM_Y + effR);
      if (
        asher.isEntering === true ||
        asher.entranceComplete === false ||
        (asher.entranceComplete !== true && asher.y < bossEngageY)
      ) {
        continue;
      }
    }

    const leadingEdgeY = asher.y + effR;
    if (leadingEdgeY < warnTopY) {
      continue;
    }

    const distToLine = Math.max(0, defenseLineY - leadingEdgeY);
    const urgency = clamp01(1 - distToLine / DEFENSE_PROXIMITY_WARN_RANGE_PX);
    if (urgency <= 0.01) {
      continue;
    }

    const candHalfW = safeClamp(isBoss ? effR * 1.25 + 10 : effR * 1.4 + 6, minHalfW, maxHalfW);
    const candX = safeClamp(asher.x, innerLeft + candHalfW, innerRight - candHalfW);

    let mergeIdx = -1;
    let bestDist = Infinity;
    for (let s = 0; s < count; s += 1) {
      const slot = slots[s]!;
      if (!canMergeSpans(slot.x, slot.halfWidth, candX, candHalfW, maxHalfW)) {
        continue;
      }
      const dist = Math.abs(candX - slot.x);
      if (dist < bestDist) {
        bestDist = dist;
        mergeIdx = s;
      }
    }

    if (mergeIdx >= 0) {
      mergeIntoSlot(
        slots[mergeIdx]!,
        candX,
        candHalfW,
        urgency,
        isBoss,
        innerLeft,
        innerRight,
        minHalfW,
        maxHalfW,
      );
      count = consolidateMergedSlot(
        slots,
        mergeIdx,
        count,
        innerLeft,
        innerRight,
        minHalfW,
        maxHalfW,
      );
    } else if (count < maxSlots) {
      const slot = slots[count]!;
      slot.x = candX;
      slot.halfWidth = candHalfW;
      slot.urgency = urgency;
      slot.isBoss = isBoss;
      count += 1;
    } else {
      let worstIdx = 0;
      for (let s = 1; s < count; s += 1) {
        const cur = slots[s]!;
        const worst = slots[worstIdx]!;
        if (isHigherPriority(worst.isBoss, worst.urgency, cur.isBoss, cur.urgency)) {
          worstIdx = s;
        }
      }
      const worst = slots[worstIdx]!;
      if (isHigherPriority(isBoss, urgency, worst.isBoss, worst.urgency)) {
        worst.x = candX;
        worst.halfWidth = candHalfW;
        worst.urgency = urgency;
        worst.isBoss = isBoss;
      }
    }
  }

  // In-place insertion sort (<= 4 elements, zero allocation): Boss first, urgency desc, X asc
  for (let i = 1; i < count; i += 1) {
    const cur = slots[i]!;
    const curX = cur.x;
    const curHalfW = cur.halfWidth;
    const curUrgency = cur.urgency;
    const curBoss = cur.isBoss;
    let j = i - 1;
    while (j >= 0) {
      const prev = slots[j]!;
      const curBeforePrev =
        curBoss !== prev.isBoss
          ? curBoss
          : curUrgency !== prev.urgency
            ? curUrgency > prev.urgency
            : curX < prev.x;
      if (!curBeforePrev) {
        break;
      }
      const next = slots[j + 1]!;
      next.x = prev.x;
      next.halfWidth = prev.halfWidth;
      next.urgency = prev.urgency;
      next.isBoss = prev.isBoss;
      j -= 1;
    }
    const dest = slots[j + 1]!;
    dest.x = curX;
    dest.halfWidth = curHalfW;
    dest.urgency = curUrgency;
    dest.isBoss = curBoss;
  }

  let maxUrgency = 0;
  let hasBossThreat = false;
  for (let i = 0; i < count; i += 1) {
    const slot = slots[i]!;
    if (slot.urgency > maxUrgency) {
      maxUrgency = slot.urgency;
    }
    if (slot.isBoss) {
      hasBossThreat = true;
    }
  }
  for (let i = count; i < slots.length; i += 1) {
    const slot = slots[i]!;
    slot.urgency = 0;
    slot.isBoss = false;
  }

  out.count = count;
  out.maxUrgency = maxUrgency;
  out.hasBossThreat = hasBossThreat;
  return out;
}

function hasCanvas2DChevronMethods(g: DefenseLineGraphicsLike): boolean {
  return (
    typeof g.lineStyle === 'function' &&
    typeof g.beginPath === 'function' &&
    typeof g.moveTo === 'function' &&
    typeof g.lineTo === 'function' &&
    typeof g.strokePath === 'function'
  );
}

function isWebGLTriangleGraphics(
  g: DefenseLineGraphicsLike,
): g is DefenseLineGraphicsLike & {
  fillTriangle(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
  ): unknown;
} {
  return typeof g.fillTriangle === 'function';
}

function drawChevronWebGL(
  g: DefenseLineGraphicsLike & {
    fillTriangle(
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ): unknown;
  },
  cx: number,
  wingY: number,
  tipY: number,
  halfW: number,
  thickness: number,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
): void {
  const dy = tipY - wingY;
  if (!(halfW > 0.5) || !(dy > 0.5) || !(thickness > 0)) {
    return;
  }
  const wingLen = Math.hypot(halfW, dy);
  const vt = (thickness * 0.5 * wingLen) / halfW;
  if (!Number.isFinite(vt) || !(vt > 0)) {
    return;
  }

  const lx = cx - halfW;
  const rx = cx + halfW;
  const wTop = wingY - vt;
  const wBot = wingY + vt;
  const tTop = tipY - vt;
  const tBot = tipY + vt;

  const canFastInteriorY =
    2 * halfW * vt > 1e-6 &&
    Number.isFinite(wTop) &&
    Number.isFinite(tBot) &&
    wTop >= clipMinY &&
    tBot <= clipMaxY &&
    Math.abs(clipMinX) <= FAST_RECT_MAX_COORD &&
    Math.abs(clipMaxX) <= FAST_RECT_MAX_COORD &&
    Math.abs(clipMinY) <= FAST_RECT_MAX_COORD &&
    Math.abs(clipMaxY) <= FAST_RECT_MAX_COORD;

  // Left chevron arm (2 clipped triangles, zero strokePath/earcut)
  if (
    !(
      canFastInteriorY &&
      Number.isFinite(lx) &&
      Number.isFinite(cx) &&
      lx >= clipMinX &&
      cx <= clipMaxX &&
      tryFillQuadFastBatch(g, lx, wTop, cx, tTop, cx, tBot, lx, wBot)
    )
  ) {
    fillClippedTriangle(g, lx, wTop, cx, tTop, cx, tBot, clipMinX, clipMaxX, clipMinY, clipMaxY);
    fillClippedTriangle(g, lx, wTop, cx, tBot, lx, wBot, clipMinX, clipMaxX, clipMinY, clipMaxY);
  }

  // Right chevron arm (2 clipped triangles sharing center seam for razor-sharp V apex)
  if (
    !(
      canFastInteriorY &&
      Number.isFinite(cx) &&
      Number.isFinite(rx) &&
      cx >= clipMinX &&
      rx <= clipMaxX &&
      tryFillQuadFastBatch(g, cx, tTop, rx, wTop, rx, wBot, cx, tBot)
    )
  ) {
    fillClippedTriangle(g, cx, tTop, rx, wTop, rx, wBot, clipMinX, clipMaxX, clipMinY, clipMaxY);
    fillClippedTriangle(g, cx, tTop, rx, wBot, cx, tBot, clipMinX, clipMaxX, clipMinY, clipMaxY);
  }
}

function drawChevronCanvas2D(
  g: DefenseLineGraphicsLike,
  cx: number,
  wingY: number,
  tipY: number,
  halfW: number,
  lineW: number,
  clipMinX: number,
  clipMaxX: number,
  clipMinY: number,
  clipMaxY: number,
): void {
  if (!(halfW > 0.5) || !(tipY - wingY > 0.5) || !(lineW > 0)) {
    return;
  }
  const halfStroke = lineW * 0.5;
  const safeMinX = clipMinX + halfStroke;
  const safeMaxX = clipMaxX - halfStroke;
  const safeMinY = clipMinY + halfStroke;
  const safeMaxY = clipMaxY - halfStroke;
  if (safeMaxX - safeMinX <= 1 || safeMaxY - safeMinY <= 0.5) {
    return;
  }
  const lx = safeClamp(cx - halfW, safeMinX, safeMaxX);
  const rx = safeClamp(cx + halfW, safeMinX, safeMaxX);
  const midX = safeClamp(cx, safeMinX, safeMaxX);
  const wy = safeClamp(wingY, safeMinY, safeMaxY);
  const ty = safeClamp(tipY, safeMinY, safeMaxY);
  if (rx - lx <= 1 || ty - wy <= 0.5) {
    return;
  }
  // Draw left and right legs as two separate 2-point segments so Canvas2D never emits an acute miter spike,
  // guaranteeing every rendered pixel stays strictly within [clipMinX, clipMaxX] x [clipMinY, clipMaxY].
  if (midX > lx + 0.25) {
    g.beginPath();
    g.moveTo(lx, wy);
    g.lineTo(midX, ty);
    g.strokePath();
  }
  if (rx > midX + 0.25) {
    g.beginPath();
    g.moveTo(midX, ty);
    g.lineTo(rx, wy);
    g.strokePath();
  }
}

const FAST_RECT_MAX_COORD = 65536;

function canEmitDefenseLineRect(
  x: number,
  y: number,
  w: number,
  h: number,
  useWebGL: boolean,
): boolean {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    !(w > 0) ||
    !(h > 0)
  ) {
    return false;
  }
  const x2 = x + w;
  const y2 = y + h;
  if (!Number.isFinite(x2) || !Number.isFinite(y2)) {
    return false;
  }
  if (!useWebGL) {
    return true;
  }
  return (
    Math.abs(x) <= FAST_RECT_MAX_COORD &&
    Math.abs(y) <= FAST_RECT_MAX_COORD &&
    Math.abs(w) <= FAST_RECT_MAX_COORD &&
    Math.abs(h) <= FAST_RECT_MAX_COORD &&
    Math.abs(x2) <= FAST_RECT_MAX_COORD &&
    Math.abs(y2) <= FAST_RECT_MAX_COORD &&
    Math.fround(x2) !== Math.fround(x) &&
    Math.fround(y2) !== Math.fround(y)
  );
}

/**
 * Draws localized defense-line proximity warning rails and downward directional chevrons
 * strictly clipped to [roadLeft, roadRight] x [topEngageY, defenseLineY + 6] (chevrons <= defenseLineY - 4).
 * Zero draw calls & zero allocations on calm frames (state.count === 0).
 */
export function drawDefenseLineProximityCue(
  g: DefenseLineGraphicsLike,
  state: DefenseLineThreatState,
  roadLeft: number,
  roadRight: number,
  topEngageY: number,
  defenseLineY: number,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
  reducedMotion = false,
): void {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    typeof g.fillRect !== 'function' ||
    !state ||
    typeof state !== 'object' ||
    !Array.isArray(state.slots) ||
    !Number.isFinite(state.count)
  ) {
    return;
  }
  const drawCount = Math.min(
    Math.floor(state.count),
    state.slots.length,
    MAX_DEFENSE_LINE_THREATS,
  );
  if (drawCount <= 0) {
    return;
  }
  if (
    !Number.isFinite(roadLeft) ||
    !Number.isFinite(roadRight) ||
    !Number.isFinite(topEngageY) ||
    !Number.isFinite(defenseLineY) ||
    roadRight <= roadLeft + DEFENSE_LINE_INNER_MARGIN_PX * 2 ||
    defenseLineY <= topEngageY + DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX
  ) {
    return;
  }

  const clipMinX = roadLeft;
  const clipMaxX = roadRight;
  const clipMinY = topEngageY;
  const clipMaxY = defenseLineY + DEFENSE_LINE_BELOW_CLIP_MARGIN_PX;
  const chevronMaxY = defenseLineY - DEFENSE_LINE_CHEVRON_MAX_Y_OFFSET_PX;
  const clipSpanX = clipMaxX - clipMinX;
  const clipSpanY = clipMaxY - clipMinY;
  if (
    !Number.isFinite(clipMaxY) ||
    !Number.isFinite(chevronMaxY) ||
    !Number.isFinite(clipSpanX) ||
    !Number.isFinite(clipSpanY) ||
    clipSpanX <= 0 ||
    clipSpanY <= 0
  ) {
    return;
  }
  const useWebGL = isWebGLTriangleGraphics(g);
  if (!useWebGL && !hasCanvas2DChevronMethods(g)) {
    return;
  }
  if (
    useWebGL &&
    (Math.abs(clipMinX) > FAST_RECT_MAX_COORD ||
      Math.abs(clipMaxX) > FAST_RECT_MAX_COORD ||
      Math.abs(clipMinY) > FAST_RECT_MAX_COORD ||
      Math.abs(clipMaxY) > FAST_RECT_MAX_COORD ||
      Math.fround(clipMaxX) === Math.fround(clipMinX) ||
      Math.fround(clipMaxY) === Math.fround(clipMinY))
  ) {
    return;
  }
  const maxAllowedHalfW = clipSpanX * 0.5;

  // Reverse priority painter's order: paint lower-priority slots first so Boss / highest-urgency
  // backing, rail, end-caps & chevrons always render strictly on top of overlapping mob segments.
  for (let i = drawCount - 1; i >= 0; i -= 1) {
    const slot = state.slots[i];
    if (
      !slot ||
      !Number.isFinite(slot.x) ||
      !Number.isFinite(slot.halfWidth) ||
      slot.halfWidth <= 0 ||
      !Number.isFinite(slot.urgency) ||
      slot.urgency <= 0
    ) {
      continue;
    }

    const u = clamp01(slot.urgency);
    if (u <= 0.01) {
      continue;
    }

    const isBoss = slot.isBoss === true;
    const halfW = Math.min(slot.halfWidth, maxAllowedHalfW);
    const segLeft = safeClamp(slot.x - halfW, clipMinX, clipMaxX);
    const segRight = safeClamp(slot.x + halfW, clipMinX, clipMaxX);
    const segW = segRight - segLeft;
    if (!Number.isFinite(segW) || segW < 4) {
      continue;
    }
    const segCenterX = (segLeft + segRight) * 0.5;

    const isReducedMotion = reducedMotion === true;
    const tone = fillDefenseLineCueTone(
      INTERNAL_TONE_SCRATCH,
      u,
      isBoss,
      flashVisible,
      flashIntensity,
      timeMs,
      isReducedMotion,
    );
    const isCritical = tone.isCritical;

    // 1. Dark backing plate directly behind the threatened defense-line rail (0x0d1015 @ 0.84 * visScale)
    const railH = isCritical ? 4.0 + 0.5 * u : 3.5 + 0.6 * u;
    const railTop = safeClamp(defenseLineY - railH * 0.5, clipMinY, clipMaxY);
    const railBot = safeClamp(defenseLineY + railH * 0.5, clipMinY, clipMaxY);
    const clampedRailH = railBot - railTop;

    const bkLeft = safeClamp(segLeft - 2, clipMinX, clipMaxX);
    const bkRight = safeClamp(segRight + 2, clipMinX, clipMaxX);
    const bkTop = safeClamp(railTop - 2.2, clipMinY, clipMaxY);
    const bkBot = safeClamp(railBot + 2.2, clipMinY, clipMaxY);
    const bkW = bkRight - bkLeft;
    const bkH = bkBot - bkTop;
    if (canEmitDefenseLineRect(bkLeft, bkTop, bkW, bkH, useWebGL)) {
      g.fillStyle(tone.backingColor, tone.backingAlpha);
      g.fillRect(bkLeft, bkTop, bkW, bkH);
    }

    // 2. High-contrast segment warning rail (3.5..4.5px) + compact lane end-caps
    const canDrawRail = canEmitDefenseLineRect(segLeft, railTop, segW, clampedRailH, useWebGL);
    const capW = Math.min(2.5, segW * 0.15);
    const capTop = safeClamp(railTop - 1.4, clipMinY, clipMaxY);
    const capBot = safeClamp(railBot + 1.4, clipMinY, clipMaxY);
    const capH = capBot - capTop;
    const canDrawLeftCap = capW >= 1 && canEmitDefenseLineRect(segLeft, capTop, capW, capH, useWebGL);
    const canDrawRightCap =
      capW >= 1 && canEmitDefenseLineRect(segRight - capW, capTop, capW, capH, useWebGL);
    if (canDrawRail || canDrawLeftCap || canDrawRightCap) {
      g.fillStyle(tone.fgColor, tone.fgAlpha);
      if (canDrawRail) {
        g.fillRect(segLeft, railTop, segW, clampedRailH);
      }
      if (canDrawLeftCap) {
        g.fillRect(segLeft, capTop, capW, capH);
      }
      if (canDrawRightCap) {
        g.fillRect(segRight - capW, capTop, capW, capH);
      }
    }

    // 3. 1-3 downward warning chevrons just above defenseLineY - 8 (strictly <= defenseLineY - 4);
    //    high-urgency (u >= 0.60, critical & Boss) lanes escalate to bolder, taller dark-backed wings + apex cap.
    if (chevronMaxY - clipMinY < 8) {
      continue;
    }

    const isClutchThreat = isBoss || isCritical || u >= DEFENSE_LINE_CLUTCH_URGENCY;
    const clutchBoost = isBoss
      ? 1
      : u >= DEFENSE_LINE_CLUTCH_URGENCY
        ? 0.6 + 0.4 * clamp01((u - DEFENSE_LINE_CLUTCH_URGENCY) / (1 - DEFENSE_LINE_CLUTCH_URGENCY))
        : isClutchThreat
          ? 0.35
          : 0;
    const clutch = clutchBoost * clamp01((segW - 14) / 20);

    const fgLineW = (isCritical ? 2.1 : 1.85) + 0.35 * u + 0.65 * clutch;
    const bkLineW = fgLineW + 2.2 + 1.2 * clutch;
    const halfBkStroke = bkLineW * 0.5;
    const strokePad = halfBkStroke + 0.8;
    const rawChevHalfW = (isBoss ? 6.2 : 5.2) + 1.6 * u + 2.2 * clutch;
    const rawChevH = (isBoss ? 5.2 : 4.2) + 1.8 * u + 3.6 * clutch;

    // Cascade 3 -> 2 -> 1 chevron count so backed chevrons remain strictly non-overlapping on narrow segments
    let chevronCount: 1 | 2 | 3 = isBoss || segW >= 88 ? 3 : 2;
    let chevHalfW = 0;
    let spread = 0;

    if (chevronCount === 3) {
      const fit3 = Math.max(3.2, (segW - strokePad * 2 - 8) / 6);
      const hw3 = Math.min(rawChevHalfW, fit3);
      const maxSpread3 = segW * 0.5 - hw3 - strokePad - 1;
      const spread3 = Math.min(maxSpread3, Math.max(hw3 * 2 + 4, segW * 0.3));
      if (spread3 >= hw3 * 2 + bkLineW) {
        chevHalfW = hw3;
        spread = spread3;
      } else {
        chevronCount = 2;
      }
    }

    if (chevronCount === 2) {
      const fit2 = Math.max(3.2, (segW - strokePad * 2 - 6) / 4);
      const hw2 = Math.min(rawChevHalfW, fit2);
      const maxSpread2 = segW * 0.5 - hw2 - strokePad - 1;
      const spread2 = Math.min(maxSpread2, Math.max(hw2 + 3.5, segW * 0.24));
      if (spread2 >= hw2 + halfBkStroke) {
        chevHalfW = hw2;
        spread = spread2;
      } else {
        chevronCount = 1;
      }
    }

    if (chevronCount === 1) {
      const fit1 = segW * 0.5 - strokePad;
      if (fit1 < 1.5) {
        continue;
      }
      chevHalfW = Math.min(rawChevHalfW, fit1);
      spread = 0;
    }

    const chevH = clutch > 0 ? Math.min(rawChevH, chevHalfW * 1.35 + 1.6) : rawChevH;
    const bobY = isReducedMotion ? 0 : tone.effectiveFlash * 1.4 * tone.pulsePhase;
    const bkApexVt = (bkLineW * 0.5 * Math.hypot(chevHalfW, chevH)) / chevHalfW;
    const minWingY = clipMinY + strokePad;
    const maxTipY = chevronMaxY - Math.max(strokePad, bkApexVt) - (clutch > 0 ? 0.05 : 0);
    if (maxTipY < minWingY + 2) {
      continue;
    }
    const minTipY = Math.min(maxTipY, minWingY + chevH);
    const tipY = safeClamp(defenseLineY - 9.2 + bobY, minTipY, maxTipY);
    const maxWingY = tipY - 2;
    if (maxWingY < minWingY) {
      continue;
    }
    const wingY = safeClamp(tipY - chevH, minWingY, maxWingY);
    if (tipY - wingY < 1.8) {
      continue;
    }

    const bkHalfW = chevHalfW + 1.0;
    const bkWingY = tipY - (bkHalfW / chevHalfW) * (tipY - wingY);

    // Seat the high-contrast clutch apex cap strictly inside the upper V-pocket (y <= tipY - botClear)
    // so ALL 4 corners stay covered by BOTH WebGL dark backing triangles AND Canvas2D butt-capped V strokes
    // with zero extra Canvas2D-only backing rects (exact WebGL/Canvas2D rect parity).
    const apexBotClear = 0.45;
    let apexCapW = 0;
    let apexCapH = 0;
    let hasApexCap = false;
    if (clutch > 0) {
      const actualH = tipY - wingY;
      const actualSlope = actualH / chevHalfW;
      const actualBkVt = (bkLineW * 0.5 * Math.hypot(chevHalfW, actualH)) / chevHalfW;
      const maxSafeCapH = Math.min(
        actualBkVt - apexBotClear - 0.5,
        actualH * 0.78 - apexBotClear,
      );
      apexCapH = Math.min(1.8 + 0.4 * clutch, Math.max(0, maxSafeCapH));
      const maxSafeHalfCapW = Math.max(
        0,
        (actualBkVt + apexBotClear - 0.5) / Math.max(0.5, actualSlope),
      );
      apexCapW = Math.min(3.2 + 1.4 * clutch, chevHalfW * 0.85, maxSafeHalfCapW * 2);
      hasApexCap = apexCapW >= 2.0 && apexCapH >= 1.6;
    }

    for (let pass = 0; pass < 2; pass += 1) {
      const isBack = pass === 0;
      const lineW = isBack ? bkLineW : fgLineW;
      const passColor = isBack ? tone.backingColor : tone.fgColor;
      const passAlpha = isBack ? tone.backingAlpha : tone.fgAlpha;
      if (useWebGL) {
        g.fillStyle(passColor, passAlpha);
      } else {
        g.lineStyle(lineW, passColor, passAlpha);
      }
      const passWingY = useWebGL && isBack ? bkWingY : wingY;
      const passHalfW = useWebGL && isBack ? bkHalfW : chevHalfW;
      for (let k = 0; k < chevronCount; k += 1) {
        const cx =
          chevronCount === 1
            ? segCenterX
            : chevronCount === 2
              ? k === 0
                ? segCenterX - spread
                : segCenterX + spread
              : segCenterX + (k - 1) * spread;
        if (useWebGL) {
          drawChevronWebGL(g, cx, passWingY, tipY, passHalfW, lineW, clipMinX, clipMaxX, clipMinY, chevronMaxY);
        } else {
          drawChevronCanvas2D(g, cx, passWingY, tipY, passHalfW, lineW, clipMinX, clipMaxX, clipMinY, chevronMaxY);
        }
      }
    }

    // High-contrast clutch apex cap seated strictly inside the upper V-pocket (y in [tipY - topOff, tipY - botClear])
    // so both WebGL backing triangles and Canvas2D butt-capped 0x0d1015 strokes enclose all 4 corners.
    if (hasApexCap) {
      const apexColor =
        tone.effectiveFlash > 0
          ? lerpHexColor(
              DEFENSE_LINE_APEX_CAP_STEADY_HEX,
              DEFENSE_LINE_APEX_CAP_FLASH_HEX,
              tone.effectiveFlash,
            )
          : DEFENSE_LINE_APEX_CAP_STEADY_HEX;
      let styledApex = false;
      const apexTop = safeClamp(tipY - apexBotClear - apexCapH, clipMinY, chevronMaxY);
      const apexBot = safeClamp(tipY - apexBotClear, clipMinY, chevronMaxY);
      const clampedCapH = apexBot - apexTop;
      for (let k = 0; k < chevronCount; k += 1) {
        const cx =
          chevronCount === 1
            ? segCenterX
            : chevronCount === 2
              ? k === 0
                ? segCenterX - spread
                : segCenterX + spread
              : segCenterX + (k - 1) * spread;
        const capLeft = safeClamp(cx - apexCapW * 0.5, clipMinX, clipMaxX);
        const capRight = safeClamp(cx + apexCapW * 0.5, clipMinX, clipMaxX);
        const clampedCapW = capRight - capLeft;
        if (canEmitDefenseLineRect(capLeft, apexTop, clampedCapW, clampedCapH, useWebGL)) {
          if (!styledApex) {
            g.fillStyle(apexColor, tone.fgAlpha);
            styledApex = true;
          }
          g.fillRect(capLeft, apexTop, clampedCapW, clampedCapH);
        }
      }
    }
  }
}
