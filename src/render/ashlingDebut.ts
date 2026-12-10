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

export interface AshlingDebutPresence {
  readonly kind: string;
  readonly hp: number;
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

function lerpColorHex(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r1 = (a >>> 16) & 0xff;
  const g1 = (a >>> 8) & 0xff;
  const b1 = a & 0xff;
  const r2 = (b >>> 16) & 0xff;
  const g2 = (b >>> 8) & 0xff;
  const b2 = b & 0xff;
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (!flashVisible || !Number.isFinite(flashIntensity) || flashIntensity <= 0) {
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

  public onTideEntered(tideNumber: number, isStressMode: boolean): boolean {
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
  ): boolean {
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
  ): boolean {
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
  ): boolean {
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
  ): boolean {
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

  public update(rawDtMs: number): void {
    if (!this.active) {
      return;
    }
    const dt = sanitizeDtMs(rawDtMs);
    if (dt <= 0) {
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
      slideOffsetY = 6 * (1 - k);
    } else if (t > holdEndMs) {
      const outT = clamp01((t - holdEndMs) / ASHLING_DEBUT_FADE_OUT_MS);
      alpha = 1 - outT;
      slideOffsetY = -4 * outT;
    }

    this.viewScratch.active = true;
    this.viewScratch.alpha = alpha;
    this.viewScratch.slideOffsetY = slideOffsetY;
    this.viewScratch.plateY = ASHLING_DEBUT_PLATE_BASE_Y + slideOffsetY;
    this.viewScratch.plateHeight = ASHLING_DEBUT_PLATE_HEIGHT;
  }
}

/**
 * Draws the industrial Ashling debut banner plate cleanly below the top HUD (y in [74, 120]).
 * Strictly zero strokePath (pure fillRect), WCAG >= 3.0:1 vs #25282f, monotonic 0/25/50/100%.
 */
export function drawAshlingDebutBannerPlate(
  g: AshlingDebutGraphicsLike,
  view: AshlingDebutBannerViewState,
  worldWidth: number,
  flashVisible: boolean,
  flashIntensity: number,
): void {
  if (!view.active || view.alpha <= 0.01) {
    return;
  }

  const alpha = clamp01(view.alpha);
  const safeWidth = Number.isFinite(worldWidth) ? worldWidth : 540;
  const boxX = ASHLING_DEBUT_PLATE_MARGIN_X;
  const boxY = view.plateY;
  const boxW = Math.max(120, safeWidth - ASHLING_DEBUT_PLATE_MARGIN_X * 2);
  const boxH = view.plateHeight;

  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const accentColor =
    effFlash > 0 ? lerpColorHex(view.steadyAccentHex, view.accentHex, effFlash) : view.steadyAccentHex;
  const barAlpha = clamp((0.86 + 0.12 * effFlash) * alpha, 0, 0.98);
  const borderAlpha = clamp((0.78 + 0.18 * effFlash) * alpha, 0, 0.96);

  // Industrial obsidian backdrop
  g.fillStyle(ASHLING_DEBUT_BACKDROP_HEX, 0.9 * alpha);
  g.fillRect(boxX, boxY, boxW, boxH);

  // Left 5px species accent vertical bar
  g.fillStyle(accentColor, barAlpha);
  g.fillRect(boxX, boxY, 5, boxH);

  // Top & bottom 1.5px high-contrast border lines + 2px right end cap
  g.fillStyle(accentColor, borderAlpha);
  g.fillRect(boxX, boxY, boxW, 1.5);
  g.fillRect(boxX, boxY + boxH - 1.5, boxW, 1.5);
  g.fillRect(boxX + boxW - 2, boxY, 2, boxH);
}
