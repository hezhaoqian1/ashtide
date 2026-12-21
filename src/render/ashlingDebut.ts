/**
 * First-appearance tide debut banner state machine & plate renderer for expansion Ashlings.
 * Pure deterministic controller with zero per-frame allocations, zero strokePath,
 * WCAG 1.4.11 (>= 3.0:1 vs #25282f) and strict 0% <= 25% <= 50% <= 100% monotonicity.
 */

import { ASHLING_DEBUT_BY_TIDE, type AshlingDebutMeta } from '../data/ashlingsExpansion.ts';
import { clamp, clamp01, sanitizeCooldownDtMs } from './config';

export const ASHLING_DEBUT_FADE_IN_MS = 160;
export const ASHLING_DEBUT_HOLD_MS = 3060;
export const ASHLING_DEBUT_FADE_OUT_MS = 380;
export const ASHLING_DEBUT_TOTAL_MS =
  ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS + ASHLING_DEBUT_FADE_OUT_MS;

export const ASHLING_DEBUT_PLATE_BASE_Y = 74;
export const ASHLING_DEBUT_PLATE_HEIGHT = 46;
export const ASHLING_DEBUT_CLEAR_Y =
  ASHLING_DEBUT_PLATE_BASE_Y + ASHLING_DEBUT_PLATE_HEIGHT + 4;
export const ASHLING_DEBUT_PLATE_MARGIN_X = 56;
export const ASHLING_DEBUT_BACKDROP_HEX = 0x0c0f15;
export const ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE = 0.38;
export const ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE = 0.48;
export const ASHLING_DEBUT_OVERLAP_HOLD_MS = 350;
export const ASHLING_DEBUT_BACKDROP_SCALE_MIN = 0.32;
export const ASHLING_DEBUT_DUCK_ENTER_MS = 120;
export const ASHLING_DEBUT_DUCK_EXIT_MS = 220;
export const ASHLING_DEBUT_TEXT_DUCK_ATTENUATION = 0.08;
export const ASHLING_DEBUT_TEXT_BACKING_PEAK_ALPHA = 0.74;
export const ASHLING_DEBUT_TEXT_BACKING_REDUCED_MOTION_ALPHA = 0.7;
export const ASHLING_DEBUT_TITLE_ROW_HEIGHT = 17;
export const ASHLING_DEBUT_CUE_ROW_HEIGHT = 16;

export interface AshlingDebutGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
}

export interface AshlingDebutPresence {
  readonly kind: string;
  readonly hp: number;
  readonly y: number;
  readonly radius: number;
}

export interface AshlingDebutOverlapCandidate {
  readonly hp: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface EarlyTideAshlingDebutMeta extends AshlingDebutMeta {
  readonly minTide: number;
  readonly maxTide: number;
  readonly maskBit: number;
}

/**
 * Early-tide (T1-T3) high-threat Ashling micro-cues in strict display priority order.
 * Kept isolated from `ASHLING_DEBUT_BY_TIDE` so T1-T5 expansion SSOT invariants remain untouched.
 */
export const EARLY_TIDE_ASHLING_DEBUTS: readonly EarlyTideAshlingDebutMeta[] = Object.freeze([
  Object.freeze({
    ashlingId: 'ember-spitter',
    name: '烬喉远吐',
    debutTide: 3,
    minTide: 3,
    maxTide: 3,
    maskBit: 1,
    title: '危险灰者 · 烬喉远吐',
    cue: '停步高地远程吐酸 · 越过前排优先点杀',
    steadyAccentHex: 0x84cc16,
    accentHex: 0xa3e635,
  }),
  Object.freeze({
    ashlingId: 'fissure-husk',
    name: '裂腔母灰',
    debutTide: 3,
    minTide: 3,
    maxTide: 3,
    maskBit: 2,
    title: '危险灰者 · 裂腔母灰',
    cue: '击杀分裂3只高速幼体 · 留余热扫尾清群',
    steadyAccentHex: 0xd99226,
    accentHex: 0xfb923c,
  }),
  Object.freeze({
    ashlingId: 'cinder-dart',
    name: '掠灰疾足',
    debutTide: 1,
    minTide: 1,
    maxTide: 2,
    maskBit: 4,
    title: '危险灰者 · 掠灰疾足',
    cue: '高速突袭血薄无甲 · 抢先点杀防偷线',
    steadyAccentHex: 0xd99226,
    accentHex: 0xfbbf24,
  }),
]);

export function resolveEarlyAshlingDebutMaskBit(tideNumber: number, ashlingId: string): number {
  if (!Number.isFinite(tideNumber) || ashlingId.length === 0) {
    return 0;
  }
  const tide = Math.trunc(tideNumber);
  for (let i = 0; i < EARLY_TIDE_ASHLING_DEBUTS.length; i += 1) {
    const meta = EARLY_TIDE_ASHLING_DEBUTS[i]!;
    if (meta.ashlingId === ashlingId && tide >= meta.minTide && tide <= meta.maxTide) {
      return meta.maskBit;
    }
  }
  return 0;
}

export interface AshlingDebutUpdateOptions {
  readonly reducedMotion?: boolean | undefined;
}

export type AshlingDebutBannerPass = 'backing' | 'foreground' | 'both';

export interface AshlingDebutDrawOptions {
  readonly reducedMotion?: boolean | undefined;
  readonly backdropAlphaScale?: number | undefined;
  readonly pass?: AshlingDebutBannerPass | undefined;
  readonly compactPlateWidthPx?: number | undefined;
}

export interface AshlingDebutBannerViewState {
  readonly active: boolean;
  readonly alpha: number;
  readonly slideOffsetY: number;
  readonly ashlingId: string;
  readonly title: string;
  readonly cue: string;
  readonly accentHex: number;
  readonly steadyAccentHex: number;
  readonly plateY: number;
  readonly plateHeight: number;
}

interface MutableAshlingDebutBannerViewState {
  active: boolean;
  alpha: number;
  slideOffsetY: number;
  ashlingId: string;
  title: string;
  cue: string;
  accentHex: number;
  steadyAccentHex: number;
  plateY: number;
  plateHeight: number;
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

const ASHLING_DEBUT_FLASH_MACRO_STEPS = 14;

function quantizeMacroStep(t: number, steps: number): number {
  const k = clamp01(t);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return steps > 0 ? Math.round(k * steps) / steps : k;
}

function needsMonotonicMacroQuantize(a: number, b: number): boolean {
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  return r2 < r1 || g2 < g1 || b2 < b1 || r1 < 188 || g1 < 142 || b1 < 70;
}

function resolveOptionalReducedMotion(
  arg?: boolean | { readonly reducedMotion?: boolean | undefined },
): boolean | undefined {
  if (typeof arg === 'boolean') {
    return arg;
  }
  if (
    arg !== null &&
    typeof arg === 'object' &&
    !Array.isArray(arg) &&
    typeof arg.reducedMotion === 'boolean'
  ) {
    return arg.reducedMotion;
  }
  return undefined;
}

/**
 * Resolves the optional smoked-glass backdrop alpha scale fail-closed.
 * Non-finite or negative scales fail closed to `1.0`; non-negative finite scales clamp to `[0.32, 1.0]`.
 */
export function resolveAshlingDebutBackdropAlphaScale(
  arg?: boolean | AshlingDebutDrawOptions,
): number {
  if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) {
    return 1;
  }
  const raw = arg.backdropAlphaScale;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
    return 1;
  }
  return clamp(raw, ASHLING_DEBUT_BACKDROP_SCALE_MIN, 1);
}

/**
 * Maps normalized duck amount (`0` clear .. `1` overlapped) to the smoked-glass backdrop alpha scale.
 * Reduced-motion mode snaps directly to the steady 0.48 glass floor without intermediate animation ramps.
 */
export function computeDebutBannerBackdropAlphaScale(
  duck: number,
  reducedMotion: boolean,
): number {
  const safeDuck = Number.isFinite(duck) ? clamp01(duck) : 0;
  if (safeDuck <= 0) {
    return 1;
  }
  if (reducedMotion) {
    return ASHLING_DEBUT_REDUCED_MOTION_OVERLAP_BACKDROP_SCALE;
  }
  return clamp(
    1 - (1 - ASHLING_DEBUT_OVERLAP_BACKDROP_SCALE) * safeDuck,
    ASHLING_DEBUT_BACKDROP_SCALE_MIN,
    1,
  );
}

/**
 * Computes the localized dark backing strip alpha placed strictly behind Debut Banner text rows
 * while smoked-glass ducking is active (`duck > 0`), restoring >= 8:1 WCAG Chinese text contrast
 * over peak `#fffdf7` hit-flash enemies without opaque-filling the open smoked-glass plate.
 * Reduced-motion mode snaps directly to a steady 0.70 strip floor with zero animation ramps.
 */
export function computeDebutBannerTextBackingAlpha(
  duck: number,
  viewAlpha: number,
  reducedMotion: boolean,
): number {
  if (!Number.isFinite(duck) || duck <= 0 || !Number.isFinite(viewAlpha) || viewAlpha <= 0.01) {
    return 0;
  }
  const safeDuck = clamp01(duck);
  const safeAlpha = clamp01(viewAlpha);
  if (reducedMotion === true) {
    return clamp01(ASHLING_DEBUT_TEXT_BACKING_REDUCED_MOTION_ALPHA * safeAlpha);
  }
  return clamp01(ASHLING_DEBUT_TEXT_BACKING_PEAK_ALPHA * safeDuck * safeAlpha);
}

function isDebutBannerZeroWidthOrControlCode(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x200b && code <= 0x200d) ||
    code === 0x2060 ||
    code === 0xfeff
  );
}

function isDebutBannerInvisibleOrWhitespaceCode(code: number): boolean {
  return (
    code <= 0x20 ||
    isDebutBannerZeroWidthOrControlCode(code) ||
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

function estimateDebutBannerTextWidth(
  text: string,
  cjkAdvancePx: number,
  asciiAdvancePx: number,
): number {
  if (
    typeof text !== 'string' ||
    text.length === 0 ||
    !Number.isFinite(cjkAdvancePx) ||
    cjkAdvancePx <= 0 ||
    !Number.isFinite(asciiAdvancePx) ||
    asciiAdvancePx <= 0
  ) {
    return 0;
  }
  let width = 0;
  let hasVisible = false;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (!isDebutBannerInvisibleOrWhitespaceCode(code)) {
      hasVisible = true;
    }
    if (isDebutBannerZeroWidthOrControlCode(code)) {
      continue;
    }
    width += code <= 0x7f || code === 0x00b7 || code === 0x2022 ? asciiAdvancePx : cjkAdvancePx;
  }
  return hasVisible ? width : 0;
}

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  if (k <= 0) {
    return a >>> 0;
  }
  if (k >= 1) {
    return b >>> 0;
  }
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const u =
    r2 < r1 || g2 < g1 || b2 < b1
      ? quantizeMacroStep(k, ASHLING_DEBUT_FLASH_MACRO_STEPS)
      : k;
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const bl = Math.round(b1 + (b2 - b1) * u);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

const MAX_SAFE_DEBUT_COORD_ABS = 65_000;
const MAX_SAFE_DEBUT_SIZE = 1e4;
const DEFAULT_WORLD_WIDTH = 540;

function sanitizeDebutWorldWidth(worldWidth: number): number {
  return Number.isFinite(worldWidth) && worldWidth > 0 && worldWidth <= MAX_SAFE_DEBUT_COORD_ABS
    ? worldWidth
    : DEFAULT_WORLD_WIDTH;
}

export function resolveAshlingDebutPlateWidth(worldWidth: number): number {
  const safeWidth = sanitizeDebutWorldWidth(worldWidth);
  if (safeWidth <= ASHLING_DEBUT_PLATE_MARGIN_X * 2) {
    return safeWidth;
  }
  const innerW = safeWidth - ASHLING_DEBUT_PLATE_MARGIN_X * 2;
  return innerW >= 120 ? innerW : Math.min(safeWidth, 120);
}

export function resolveAshlingDebutPlateX(worldWidth: number): number {
  const safeWidth = sanitizeDebutWorldWidth(worldWidth);
  if (safeWidth <= ASHLING_DEBUT_PLATE_MARGIN_X * 2) {
    return 0;
  }
  const innerW = safeWidth - ASHLING_DEBUT_PLATE_MARGIN_X * 2;
  if (innerW >= 120) {
    return ASHLING_DEBUT_PLATE_MARGIN_X;
  }
  const boxW = Math.min(safeWidth, 120);
  return (safeWidth - boxW) * 0.5;
}

function resolveDebutBannerStripContentWidth(
  text: string,
  measuredWidth: number,
  cjkAdvancePx: number,
  asciiAdvancePx: number,
): number {
  const safeMeasured =
    Number.isFinite(measuredWidth) && measuredWidth > 0 && measuredWidth <= MAX_SAFE_DEBUT_SIZE
      ? measuredWidth
      : 0;
  const estW = estimateDebutBannerTextWidth(text, cjkAdvancePx, asciiAdvancePx);
  if (estW <= 0) {
    return 0;
  }
  return safeMeasured >= estW * 0.72 ? safeMeasured : estW;
}

/**
 * Resolves a compact Debut Banner frame width hugging the measured/estimated title & cue text strips
 * (clamped within `[min(120, fullPlateWidth), fullPlateWidth]`, failing closed to `fullPlateWidth`).
 */
export function resolveAshlingDebutCompactPlateWidth(
  view: AshlingDebutBannerViewState,
  worldWidth: number,
  titleMeasuredWidth = 0,
  cueMeasuredWidth = 0,
): number {
  const fullBoxW = resolveAshlingDebutPlateWidth(worldWidth);
  if (!view || typeof view !== 'object' || Array.isArray(view)) {
    return fullBoxW;
  }
  const leftOffset = Math.max(Math.min(5, fullBoxW) + 1, 10);
  const rightClearMargin = Math.min(2, fullBoxW) + 2;
  const maxStripW = fullBoxW - leftOffset - rightClearMargin;
  if (!(maxStripW > 4)) {
    return fullBoxW;
  }
  const rawTitleW = resolveDebutBannerStripContentWidth(view.title, titleMeasuredWidth, 13.5, 8.5);
  const rawCueW = resolveDebutBannerStripContentWidth(view.cue, cueMeasuredWidth, 10.8, 7);
  const titleStripW = rawTitleW > 0 ? Math.min(maxStripW, rawTitleW + 8) : 0;
  const cueStripW = rawCueW > 0 ? Math.min(maxStripW, rawCueW + 8) : 0;
  const maxContentStripW = titleStripW > cueStripW ? titleStripW : cueStripW;
  if (!(maxContentStripW > 0)) {
    return fullBoxW;
  }
  const minCompactW = Math.min(120, fullBoxW);
  // +6px = 4px inner right breathing room + 2px right accent end cap
  return clamp(Math.ceil(leftOffset + maxContentStripW + 6), minCompactW, fullBoxW);
}

/**
 * Pure zero-allocation exact circle-vs-axis-aligned-rect overlap check for Debut Banner ducking.
 * Non-finite coordinates or non-positive radii/extents fail closed to `false`.
 */
export function isCircleOverlappingDebutBannerRect(
  cx: number,
  cy: number,
  radius: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): boolean {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    !Number.isFinite(boxX) ||
    !Number.isFinite(boxY) ||
    !Number.isFinite(boxW) ||
    !Number.isFinite(boxH) ||
    boxW <= 0 ||
    boxH <= 0
  ) {
    return false;
  }
  const maxX = boxX + boxW;
  const maxY = boxY + boxH;
  const nearestX = cx < boxX ? boxX : cx > maxX ? maxX : cx;
  const nearestY = cy < boxY ? boxY : cy > maxY ? maxY : cy;
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * Pure zero-allocation overlap scan verifying whether a living asher (`hp > 0`, finite geometry)
 * intersects the Debut Banner plate rect `[boxX, boxX + boxW] x [boxY, boxY + boxH]`.
 */
export function hasLivingAsherOverlappingDebutBanner(
  ashers: readonly AshlingDebutOverlapCandidate[],
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): boolean {
  if (
    !Number.isFinite(boxX) ||
    !Number.isFinite(boxY) ||
    !Number.isFinite(boxW) ||
    !Number.isFinite(boxH) ||
    boxW <= 0 ||
    boxH <= 0
  ) {
    return false;
  }
  const maxX = boxX + boxW;
  const maxY = boxY + boxH;
  for (let i = 0; i < ashers.length; i += 1) {
    const asher = ashers[i]!;
    if (
      !Number.isFinite(asher.hp) ||
      asher.hp <= 0 ||
      !Number.isFinite(asher.x) ||
      !Number.isFinite(asher.y) ||
      !Number.isFinite(asher.radius) ||
      asher.radius <= 0
    ) {
      continue;
    }
    const cx = asher.x;
    const cy = asher.y;
    const r = asher.radius;
    const nearestX = cx < boxX ? boxX : cx > maxX ? maxX : cx;
    const nearestY = cy < boxY ? boxY : cy > maxY ? maxY : cy;
    const dx = cx - nearestX;
    const dy = cy - nearestY;
    if (dx * dx + dy * dy <= r * r) {
      return true;
    }
  }
  return false;
}

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    flashVisible !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_DEBUT_COORD_ABS
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
}

/**
 * Deterministic state machine tracking first-appearance debut banners per run.
 * Zero per-frame object allocations: `getViewState()` always returns the same reused scratch object.
 */
export class AshlingDebutBannerController {
  private readonly shownAshlingIds = new Set<string>();
  private active = false;
  private activeIsEarlyTide = false;
  private elapsedMs = 0;
  private reducedMotion = false;
  private readonly viewScratch: MutableAshlingDebutBannerViewState = {
    active: false,
    alpha: 0,
    slideOffsetY: 0,
    ashlingId: '',
    title: '',
    cue: '',
    accentHex: 0x67e8f9,
    steadyAccentHex: 0x5ea3cc,
    plateY: ASHLING_DEBUT_PLATE_BASE_Y,
    plateHeight: ASHLING_DEBUT_PLATE_HEIGHT,
  };

  public setReducedMotion(reducedMotion: boolean): void {
    this.reducedMotion = Boolean(reducedMotion);
    if (this.active) {
      this.syncViewState();
    }
  }

  public onTideEntered(
    tideNumber: number,
    isStressMode: boolean,
    reducedMotion?: boolean,
  ): boolean {
    if (typeof reducedMotion === 'boolean') {
      this.reducedMotion = reducedMotion;
    }
    if (isStressMode || !Number.isFinite(tideNumber)) {
      return false;
    }
    const meta = ASHLING_DEBUT_BY_TIDE[Math.trunc(tideNumber)];
    if (meta === undefined || this.shownAshlingIds.has(meta.ashlingId)) {
      return false;
    }

    this.activateMeta(meta);
    return true;
  }

  /**
   * Arrival-synced zero-allocation debut trigger: fires on the exact tick the debuting
   * Ashling species fully clears below `clearY` (`y - radius >= clearY`) so the opaque
   * debut banner plate never occludes the emerging unit.
   */
  public onSpeciesEmerged(
    tideNumber: number,
    ashers: readonly {
      readonly kind: string;
      readonly hp: number;
      readonly y: number;
      readonly radius: number;
    }[],
    clearY: number,
    isStressMode: boolean,
    reducedMotion?: boolean,
  ): boolean {
    if (typeof reducedMotion === 'boolean') {
      this.reducedMotion = reducedMotion;
    }
    if (isStressMode || !Number.isFinite(tideNumber) || !Number.isFinite(clearY)) {
      return false;
    }
    const meta = ASHLING_DEBUT_BY_TIDE[Math.trunc(tideNumber)];
    if (meta === undefined || this.shownAshlingIds.has(meta.ashlingId)) {
      return false;
    }
    for (let i = 0; i < ashers.length; i += 1) {
      const asher = ashers[i]!;
      if (
        asher.hp > 0 &&
        asher.kind === meta.ashlingId &&
        Number.isFinite(asher.y) &&
        Number.isFinite(asher.radius) &&
        asher.radius >= 0 &&
        asher.y - asher.radius >= clearY
      ) {
        this.activateMeta(meta);
        return true;
      }
    }
    return false;
  }

  /**
   * Early-kill dead-zone fallback: fires the tide's debut banner when the debuting Ashling
   * species is engaged/killed in the upper emergence zone before any unit reaches `y - r >= 124`,
   * guaranteeing first-encounter tactical cue delivery with zero live-unit occlusion.
   */
  public onSpeciesEngaged(
    tideNumber: number,
    ashlingId: string,
    isStressMode: boolean,
    reducedMotion?: boolean,
  ): boolean {
    if (typeof reducedMotion === 'boolean') {
      this.reducedMotion = reducedMotion;
    }
    if (isStressMode || !Number.isFinite(tideNumber) || ashlingId.length === 0) {
      return false;
    }
    const meta = ASHLING_DEBUT_BY_TIDE[Math.trunc(tideNumber)];
    if (
      meta === undefined ||
      meta.ashlingId !== ashlingId ||
      this.shownAshlingIds.has(meta.ashlingId)
    ) {
      return false;
    }
    this.activateMeta(meta);
    return true;
  }

  /**
   * Early-tide (T1-T3) arrival-synced danger micro-cue trigger.
   * Never clobbers an active banner; scans `EARLY_TIDE_ASHLING_DEBUTS` in priority order
   * and activates the first eligible unshown species that cleared below `clearY`.
   */
  public onEarlySpeciesEmerged(
    tideNumber: number,
    ashers: readonly AshlingDebutPresence[],
    clearY: number,
    isStressMode: boolean,
    reducedMotion?: boolean,
  ): boolean {
    if (typeof reducedMotion === 'boolean') {
      this.reducedMotion = reducedMotion;
    }
    if (
      this.active ||
      isStressMode ||
      !Number.isFinite(tideNumber) ||
      !Number.isFinite(clearY)
    ) {
      return false;
    }
    const tide = Math.trunc(tideNumber);
    for (let m = 0; m < EARLY_TIDE_ASHLING_DEBUTS.length; m += 1) {
      const meta = EARLY_TIDE_ASHLING_DEBUTS[m]!;
      if (
        tide < meta.minTide ||
        tide > meta.maxTide ||
        this.shownAshlingIds.has(meta.ashlingId)
      ) {
        continue;
      }
      for (let i = 0; i < ashers.length; i += 1) {
        const asher = ashers[i]!;
        if (
          asher.hp > 0 &&
          asher.kind === meta.ashlingId &&
          Number.isFinite(asher.y) &&
          Number.isFinite(asher.radius) &&
          asher.radius >= 0 &&
          asher.y - asher.radius >= clearY
        ) {
          this.activateMeta(meta, true);
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Early-tide (T1-T3) upper-zone kill fallback trigger.
   * Never clobbers an active banner and deduplicates once per run via `shownAshlingIds`.
   */
  public onEarlySpeciesEngaged(
    tideNumber: number,
    ashlingId: string,
    isStressMode: boolean,
    reducedMotion?: boolean,
  ): boolean {
    if (typeof reducedMotion === 'boolean') {
      this.reducedMotion = reducedMotion;
    }
    if (
      this.active ||
      isStressMode ||
      !Number.isFinite(tideNumber) ||
      ashlingId.length === 0
    ) {
      return false;
    }
    const tide = Math.trunc(tideNumber);
    for (let i = 0; i < EARLY_TIDE_ASHLING_DEBUTS.length; i += 1) {
      const meta = EARLY_TIDE_ASHLING_DEBUTS[i]!;
      if (meta.ashlingId === ashlingId && tide >= meta.minTide && tide <= meta.maxTide) {
        if (this.shownAshlingIds.has(meta.ashlingId)) {
          return false;
        }
        this.activateMeta(meta, true);
        return true;
      }
    }
    return false;
  }

  /** Returns true only when an active banner belongs to the T1-T3 early-tide danger micro-cue set. */
  public isEarlyTideActive(): boolean {
    return this.active && this.activeIsEarlyTide;
  }

  /**
   * Preempts an active T1-T3 early-tide danger cue (never T6+ expansion debuts) so an urgent
   * onboarding overheat-lockout rescue cue can claim the top slot without 3.6s starvation.
   * If interrupted before half of its readable hold duration, un-marks the species in
   * `shownAshlingIds` and returns its ID so the caller can re-deliver the cue after cooldown.
   */
  public preemptEarlyTideBanner(): string | null {
    if (!this.active || !this.activeIsEarlyTide) {
      return null;
    }
    const interruptedId = this.viewScratch.ashlingId;
    const shouldRequeue =
      interruptedId.length > 0 &&
      Number.isFinite(this.elapsedMs) &&
      this.elapsedMs >= 0 &&
      this.elapsedMs < ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS * 0.5;
    if (shouldRequeue) {
      this.shownAshlingIds.delete(interruptedId);
    }
    this.dismiss();
    return shouldRequeue ? interruptedId : null;
  }

  private activateMeta(meta: AshlingDebutMeta, isEarlyTide = false): void {
    this.shownAshlingIds.add(meta.ashlingId);
    this.active = true;
    this.activeIsEarlyTide = isEarlyTide;
    this.elapsedMs = 0;
    this.viewScratch.ashlingId = meta.ashlingId;
    this.viewScratch.title = meta.title;
    this.viewScratch.cue = meta.cue;
    this.viewScratch.accentHex = meta.accentHex;
    this.viewScratch.steadyAccentHex = meta.steadyAccentHex;
    this.syncViewState();
  }

  public update(
    rawDtMs: number,
    reducedMotionOrOptions?: boolean | AshlingDebutUpdateOptions,
  ): void {
    const resolvedRm = resolveOptionalReducedMotion(reducedMotionOrOptions);
    if (resolvedRm !== undefined) {
      this.reducedMotion = resolvedRm;
    }
    if (!this.active) {
      return;
    }
    if (!Number.isFinite(this.elapsedMs) || this.elapsedMs < 0) {
      this.dismiss();
      return;
    }
    const dt = sanitizeCooldownDtMs(rawDtMs);
    if (dt <= 0) {
      if (resolvedRm !== undefined) {
        this.syncViewState();
      }
      return;
    }
    this.elapsedMs += dt;
    if (this.elapsedMs >= ASHLING_DEBUT_TOTAL_MS) {
      this.dismiss();
      return;
    }
    this.syncViewState();
  }

  public dismiss(): void {
    this.active = false;
    this.activeIsEarlyTide = false;
    this.elapsedMs = 0;
    this.viewScratch.active = false;
    this.viewScratch.alpha = 0;
    this.viewScratch.slideOffsetY = 0;
    this.viewScratch.plateY = ASHLING_DEBUT_PLATE_BASE_Y;
    this.viewScratch.plateHeight = ASHLING_DEBUT_PLATE_HEIGHT;
  }

  public reset(): void {
    this.shownAshlingIds.clear();
    this.reducedMotion = false;
    this.dismiss();
    this.viewScratch.ashlingId = '';
    this.viewScratch.title = '';
    this.viewScratch.cue = '';
  }

  public getViewState(): AshlingDebutBannerViewState {
    return this.viewScratch;
  }

  private syncViewState(): void {
    if (!this.active) {
      this.viewScratch.active = false;
      this.viewScratch.alpha = 0;
      this.viewScratch.slideOffsetY = 0;
      this.viewScratch.plateY = ASHLING_DEBUT_PLATE_BASE_Y;
      this.viewScratch.plateHeight = ASHLING_DEBUT_PLATE_HEIGHT;
      return;
    }
    if (!Number.isFinite(this.elapsedMs) || this.elapsedMs < 0) {
      this.dismiss();
      return;
    }

    const t = clamp(this.elapsedMs, 0, ASHLING_DEBUT_TOTAL_MS);
    let alpha = 1;
    let slideOffsetY = 0;
    const holdEndMs = ASHLING_DEBUT_FADE_IN_MS + ASHLING_DEBUT_HOLD_MS;

    if (t < ASHLING_DEBUT_FADE_IN_MS) {
      const k = easeOutQuad(t / ASHLING_DEBUT_FADE_IN_MS);
      alpha = clamp(0.15 + 0.85 * k, 0, 1);
      slideOffsetY = this.reducedMotion ? 0 : -6 * (1 - k);
    } else if (t > holdEndMs) {
      const outT = clamp01((t - holdEndMs) / ASHLING_DEBUT_FADE_OUT_MS);
      alpha = 1 - outT;
      slideOffsetY = this.reducedMotion ? 0 : -4 * outT;
    }

    this.viewScratch.active = true;
    this.viewScratch.alpha = alpha;
    this.viewScratch.slideOffsetY = slideOffsetY;
    this.viewScratch.plateY = ASHLING_DEBUT_PLATE_BASE_Y + slideOffsetY;
    this.viewScratch.plateHeight = ASHLING_DEBUT_PLATE_HEIGHT;
  }
}

/**
 * Draws the industrial Ashling debut banner plate cleanly below the top HUD (y in [68, 120], settling at [74, 120]).
 * Strictly zero strokePath (pure fillRect), WCAG >= 3.0:1 vs #25282f, 1%-step monotonic 0..100%.
 */
export function drawAshlingDebutBannerPlate(
  g: AshlingDebutGraphicsLike,
  view: AshlingDebutBannerViewState,
  worldWidth: number,
  flashVisible: boolean,
  flashIntensity: number,
  reducedMotionOrOptions: boolean | AshlingDebutDrawOptions = false,
  pass?: AshlingDebutBannerPass,
  compactPlateWidthPx?: number,
): void {
  if (!g || !view || !view.active || !Number.isFinite(view.alpha) || view.alpha <= 0.01) {
    return;
  }
  if (
    !Number.isFinite(view.plateY) ||
    !Number.isFinite(view.plateHeight) ||
    Math.abs(view.plateY) > MAX_SAFE_DEBUT_COORD_ABS ||
    view.plateHeight <= 0 ||
    view.plateHeight > MAX_SAFE_DEBUT_SIZE
  ) {
    return;
  }

  const reducedMotion = resolveOptionalReducedMotion(reducedMotionOrOptions) === true;
  const backdropAlphaScale = resolveAshlingDebutBackdropAlphaScale(reducedMotionOrOptions);
  const resolvedPass =
    pass !== undefined
      ? pass
      : typeof reducedMotionOrOptions === 'object' &&
          reducedMotionOrOptions !== null &&
          !Array.isArray(reducedMotionOrOptions)
        ? reducedMotionOrOptions.pass
        : undefined;
  const drawBacking = resolvedPass !== 'foreground';
  const drawForeground = resolvedPass !== 'backing';
  const alpha = clamp01(view.alpha);
  const boxX = resolveAshlingDebutPlateX(worldWidth);
  const fullBoxW = resolveAshlingDebutPlateWidth(worldWidth);
  const rawCompactW =
    compactPlateWidthPx !== undefined
      ? compactPlateWidthPx
      : typeof reducedMotionOrOptions === 'object' &&
          reducedMotionOrOptions !== null &&
          !Array.isArray(reducedMotionOrOptions)
        ? reducedMotionOrOptions.compactPlateWidthPx
        : undefined;
  const minCompactW = Math.min(120, fullBoxW);
  const boxW =
    typeof rawCompactW === 'number' && Number.isFinite(rawCompactW) && rawCompactW > 0
      ? clamp(rawCompactW, minCompactW, fullBoxW)
      : fullBoxW;
  if (reducedMotion && !Number.isFinite(view.slideOffsetY)) {
    return;
  }
  const boxY = reducedMotion ? view.plateY - view.slideOffsetY : view.plateY;
  const boxH = view.plateHeight;
  if (
    !Number.isFinite(boxY) ||
    !Number.isFinite(boxH) ||
    boxH <= 0 ||
    Math.abs(boxY) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxY + boxH) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxX) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxX + boxW) > MAX_SAFE_DEBUT_COORD_ABS
  ) {
    return;
  }

  if (drawBacking) {
    const backdropAlpha =
      backdropAlphaScale === 1 ? 0.9 * alpha : 0.9 * alpha * backdropAlphaScale;
    // Industrial obsidian backdrop (ducks to smoked glass when active enemies overlap plate)
    g.fillStyle(ASHLING_DEBUT_BACKDROP_HEX, backdropAlpha);
    g.fillRect(boxX, boxY, boxW, boxH);
  }

  if (drawForeground) {
    const effFlash = reducedMotion ? 0 : resolveEffectiveFlash(flashVisible, flashIntensity);
    const rampT =
      effFlash > 0 && needsMonotonicMacroQuantize(view.steadyAccentHex, view.accentHex)
        ? quantizeMacroStep(effFlash, ASHLING_DEBUT_FLASH_MACRO_STEPS)
        : effFlash;
    const accentColor =
      rampT > 0 ? lerpColorHex(view.steadyAccentHex, view.accentHex, rampT) : view.steadyAccentHex;
    const barAlpha = clamp((0.86 + 0.12 * rampT) * alpha, 0, 0.98);
    const borderAlpha = clamp((0.78 + 0.18 * rampT) * alpha, 0, 0.96);

    // Left 5px species accent vertical bar
    g.fillStyle(accentColor, barAlpha);
    g.fillRect(boxX, boxY, Math.min(5, boxW), boxH);

    // Top & bottom 1.5px high-contrast border lines + 2px right end cap
    const borderH = Math.min(1.5, boxH);
    const capW = Math.min(2, boxW);
    g.fillStyle(accentColor, borderAlpha);
    g.fillRect(boxX, boxY, boxW, borderH);
    g.fillRect(boxX, boxY + boxH - borderH, boxW, borderH);
    g.fillRect(boxX + boxW - capW, boxY, capW, boxH);
  }
}

/**
 * Draws compact zero-GC localized dark backing strips strictly behind the Debut Banner title
 * and Chinese subtitle text rows when smoked-glass ducking is active (`duck > 0`).
 * Uses `ASHLING_DEBUT_BACKDROP_HEX` and pure `fillRect` (zero `strokePath`), keeping the outer
 * smoked-glass panel translucent so overlapping enemies remain un-sliced and legible behind it.
 */
export function drawAshlingDebutTextBackingStrips(
  g: AshlingDebutGraphicsLike,
  view: AshlingDebutBannerViewState,
  worldWidth: number,
  duck: number,
  reducedMotion: boolean,
  titleMeasuredWidth = 0,
  cueMeasuredWidth = 0,
): void {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    typeof g.fillRect !== 'function' ||
    !view ||
    typeof view !== 'object' ||
    view.active !== true ||
    !Number.isFinite(view.alpha) ||
    view.alpha <= 0.01 ||
    !Number.isFinite(duck) ||
    duck <= 0
  ) {
    return;
  }
  if (
    !Number.isFinite(view.plateY) ||
    !Number.isFinite(view.plateHeight) ||
    Math.abs(view.plateY) > MAX_SAFE_DEBUT_COORD_ABS ||
    view.plateHeight <= 0 ||
    view.plateHeight > MAX_SAFE_DEBUT_SIZE
  ) {
    return;
  }
  const isReducedMotion = reducedMotion === true;
  if (isReducedMotion && !Number.isFinite(view.slideOffsetY)) {
    return;
  }
  const stripAlpha = computeDebutBannerTextBackingAlpha(duck, view.alpha, isReducedMotion);
  if (!(stripAlpha > 0.01)) {
    return;
  }
  const boxX = resolveAshlingDebutPlateX(worldWidth);
  const boxW = resolveAshlingDebutPlateWidth(worldWidth);
  const boxY = isReducedMotion ? view.plateY - view.slideOffsetY : view.plateY;
  const boxH = view.plateHeight;
  if (
    !Number.isFinite(boxY) ||
    !Number.isFinite(boxH) ||
    boxH <= 0 ||
    Math.abs(boxY) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxY + boxH) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxX) > MAX_SAFE_DEBUT_COORD_ABS ||
    Math.abs(boxX + boxW) > MAX_SAFE_DEBUT_COORD_ABS
  ) {
    return;
  }

  const borderH = Math.min(1.5, boxH);
  const leftClearX = boxX + Math.min(5, boxW) + 1;
  const rightClearX = boxX + boxW - Math.min(2, boxW) - 2;
  const stripX = Math.max(leftClearX, boxX + 10);
  const maxStripW = rightClearX - stripX;
  const innerTop = boxY + borderH + 0.5;
  const innerBottom = boxY + boxH - borderH - 0.5;
  if (!(maxStripW > 4) || !(innerBottom > innerTop + 2)) {
    return;
  }

  const rawTitleW = resolveDebutBannerStripContentWidth(view.title, titleMeasuredWidth, 13.5, 8.5);
  const rawCueW = resolveDebutBannerStripContentWidth(view.cue, cueMeasuredWidth, 10.8, 7);

  const titleTop = Math.max(innerTop, boxY + 5);
  const titleBottom = Math.min(innerBottom, titleTop + ASHLING_DEBUT_TITLE_ROW_HEIGHT);
  const titleH = titleBottom - titleTop;
  const titleW = rawTitleW > 0 ? Math.min(maxStripW, rawTitleW + 8) : 0;

  const cueTop = Math.max(innerTop, boxY + 25);
  const cueBottom = Math.min(innerBottom, cueTop + ASHLING_DEBUT_CUE_ROW_HEIGHT);
  const cueH = cueBottom - cueTop;
  const cueW = rawCueW > 0 ? Math.min(maxStripW, rawCueW + 8) : 0;

  const drawTitle = titleW > 0 && titleH > 0;
  const drawCue = cueW > 0 && cueH > 0;
  if (!drawTitle && !drawCue) {
    return;
  }

  g.fillStyle(ASHLING_DEBUT_BACKDROP_HEX, stripAlpha);
  if (drawTitle) {
    g.fillRect(stripX, titleTop, titleW, titleH);
  }
  if (drawCue) {
    g.fillRect(stripX, cueTop, cueW, cueH);
  }
}
