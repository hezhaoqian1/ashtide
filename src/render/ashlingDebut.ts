/**
 * First-appearance tide debut banner state machine & plate renderer for expansion Ashlings.
 * Pure deterministic controller with zero per-frame allocations, zero strokePath,
 * WCAG 1.4.11 (>= 3.0:1 vs #25282f) and strict 0% <= 25% <= 50% <= 100% monotonicity.
 */

import { ASHLING_DEBUT_BY_TIDE, type AshlingDebutMeta } from '../data/ashlingsExpansion.ts';
import { clamp, clamp01, sanitizeDtMs } from './config';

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

export interface AshlingDebutGraphicsLike {
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
}

export interface AshlingDebutUpdateOptions {
  readonly reducedMotion?: boolean | undefined;
}

export interface AshlingDebutDrawOptions {
  readonly reducedMotion?: boolean | undefined;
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
  return r2 < r1 || g2 < g1 || b2 < b1 || r1 < 70 || g1 < 70 || b1 < 70;
}

function resolveOptionalReducedMotion(
  arg?: boolean | { readonly reducedMotion?: boolean | undefined },
): boolean | undefined {
  if (typeof arg === 'boolean') {
    return arg;
  }
  if (arg !== undefined && typeof arg.reducedMotion === 'boolean') {
    return arg.reducedMotion;
  }
  return undefined;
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

const MAX_SAFE_DEBUT_COORD_ABS = 1e6;
const MAX_SAFE_DEBUT_SIZE = 1e4;
const DEFAULT_WORLD_WIDTH = 540;

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    !flashVisible ||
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

  private activateMeta(meta: AshlingDebutMeta): void {
    this.shownAshlingIds.add(meta.ashlingId);
    this.active = true;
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
    const dt = sanitizeDtMs(rawDtMs);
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
  const alpha = clamp01(view.alpha);
  const safeWidth =
    Number.isFinite(worldWidth) && worldWidth > 0 && worldWidth <= MAX_SAFE_DEBUT_COORD_ABS
      ? worldWidth
      : DEFAULT_WORLD_WIDTH;
  let boxX: number;
  let boxW: number;
  if (safeWidth <= ASHLING_DEBUT_PLATE_MARGIN_X * 2) {
    boxX = 0;
    boxW = safeWidth;
  } else {
    const innerW = safeWidth - ASHLING_DEBUT_PLATE_MARGIN_X * 2;
    if (innerW >= 120) {
      boxX = ASHLING_DEBUT_PLATE_MARGIN_X;
      boxW = innerW;
    } else {
      boxW = Math.min(safeWidth, 120);
      boxX = (safeWidth - boxW) * 0.5;
    }
  }
  const boxY = reducedMotion ? view.plateY - view.slideOffsetY : view.plateY;
  const boxH = view.plateHeight;

  const effFlash = reducedMotion ? 0 : resolveEffectiveFlash(flashVisible, flashIntensity);
  const rampT =
    effFlash > 0 && needsMonotonicMacroQuantize(view.steadyAccentHex, view.accentHex)
      ? quantizeMacroStep(effFlash, ASHLING_DEBUT_FLASH_MACRO_STEPS)
      : effFlash;
  const accentColor =
    rampT > 0 ? lerpColorHex(view.steadyAccentHex, view.accentHex, rampT) : view.steadyAccentHex;
  const barAlpha = clamp((0.86 + 0.12 * rampT) * alpha, 0, 0.98);
  const borderAlpha = clamp((0.78 + 0.18 * rampT) * alpha, 0, 0.96);

  // Industrial obsidian backdrop
  g.fillStyle(ASHLING_DEBUT_BACKDROP_HEX, 0.9 * alpha);
  g.fillRect(boxX, boxY, boxW, boxH);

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
