import {
  fillPolyCanvas2DInterleaved,
  fillTriangleCanvas2D,
  hasCanvas2DPolyMethods,
  hasFastFillTriangle,
} from './canvas2dFallback';
import {
  clamp,
  clamp01,
  lerp,
  resolveSafeIntensity01,
  sanitizeDtMs,
  type AccessibilitySettings,
} from './config';
import { tryFillConvexPolyFanFastBatch, tryFillQuadFastBatch } from './fastGraphicsBatch';
import type { GraphicsLike } from './turretVisuals';

/**
 * Narrow WebGL-safe graphics surface restricted strictly to zero-earcut batch fill primitives.
 * Structurally compatible with scene Graphics surfaces and turretVisuals.GraphicsLike.
 */
export type VictoryOutroGraphicsLike = Pick<
  GraphicsLike,
  'fillStyle' | 'fillRect' | 'fillTriangle'
>;

export type ClimaxFlashAccessibility = Pick<
  AccessibilitySettings,
  'flashEnabled' | 'flashIntensity'
> & {
  readonly reducedMotion?: boolean | undefined;
};

export type ClimaxVictoryOutroAct = 'idle' | 'detonation' | 'tide_recede' | 'settlement';

/** Act 1 end timestamp (ms): unobstructed climax detonation, hitstop, supernova & brass chord. */
export const CLIMAX_OUTRO_DETONATION_END_MS = 1500;
/** Act 2 end timestamp (ms): dawn horizon wash, ash-curtain retreat & ceremonial banner. */
export const CLIMAX_OUTRO_RECEDE_END_MS = 3500;
/** Total hold duration before the Grand Victory Settlement modal unlocks (ms). */
export const CLIMAX_OUTRO_TOTAL_MS = 3500;
/** Act 3 settlement backdrop smooth fade-in duration (ms). */
export const CLIMAX_OUTRO_SETTLEMENT_FADE_MS = 220;

/** Ceremonial banner alpha envelope timestamps inside Act 2 (ms). */
export const CLIMAX_OUTRO_BANNER_FADE_IN_START_MS = 1500;
export const CLIMAX_OUTRO_BANNER_FADE_IN_END_MS = 1850;
export const CLIMAX_OUTRO_BANNER_HOLD_END_MS = 3100;
export const CLIMAX_OUTRO_BANNER_FADE_OUT_END_MS = 3500;

/** Portrait viewport & battlefield coordinates (540x960 canvas). */
export const CLIMAX_OUTRO_WORLD_WIDTH = 540;
export const CLIMAX_OUTRO_WORLD_HEIGHT = 960;
export const CLIMAX_OUTRO_CENTER_X = 270;
export const CLIMAX_OUTRO_PLAYFIELD_TOP_Y = 66;
export const CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y = 820;
export const CLIMAX_OUTRO_ROAD_LEFT_X = 50;
export const CLIMAX_OUTRO_ROAD_RIGHT_X = 490;
export const CLIMAX_OUTRO_BOTTOM_BAR_TOP_Y = 868;

/** Ceremonial Act 2 banner copy. */
export const CLIMAX_OUTRO_BANNER_TITLE = '终烬崩解 · 灰潮退散';
export const CLIMAX_OUTRO_BANNER_SUBTITLE = '三律灰冠覆灭 · 防线永存';

/** Pre-allocated deterministic rising dawn-ember mote count (zero per-frame heap allocation). */
export const CLIMAX_OUTRO_DAWN_MOTE_COUNT = 18;

/** Photosensitive safety ceilings (WCAG 2.1 SC 2.3.1): max wash alpha <= 0.42, pulse < 2.0 Hz. */
export const CLIMAX_OUTRO_MAX_WASH_ALPHA = 0.42;
export const CLIMAX_OUTRO_PHOTOSENSITIVE_ALPHA_CAP = 0.48;
export const CLIMAX_OUTRO_MAX_PULSE_HZ = 1.25;

/** Reference backdrop surfaces for WCAG 1.4.11 contrast checks (>= 3.0:1). */
export const CLIMAX_OUTRO_VEIL_BG_HEX = 0x07090d;
export const CLIMAX_OUTRO_CARD_BG_HEX = 0x161922;
export const CLIMAX_OUTRO_ASPHALT_HEX = 0x25282f;
export const CLIMAX_OUTRO_BANNER_PLATE_HEX = 0x0d1017;
export const CLIMAX_OUTRO_BANNER_INNER_HEX = 0x161922;

/** Receding ash-curtain tones. */
export const CLIMAX_OUTRO_ASH_CURTAIN_DARK_HEX = 0x14171f;
export const CLIMAX_OUTRO_ASH_CURTAIN_EDGE_HEX = 0x2a2f3a;
export const CLIMAX_OUTRO_ASH_CURTAIN_WISP_HEX = 0x1e222b;

/**
 * Golden dawn & triumph crest palettes.
 * Every steady->flash pair is strictly luminance-monotonic (0% <= 25% <= 50% <= 75% <= 100%)
 * and meets WCAG >= 3.0:1 against #07090d, #161922, and #25282f even at Flash-OFF.
 */
export const CLIMAX_OUTRO_DAWN_STEADY_HEX = 0xd99226;
export const CLIMAX_OUTRO_DAWN_FLASH_HEX = 0xfbbf24;
export const CLIMAX_OUTRO_DAWN_PEAK_HEX = 0xfde047;

export const CLIMAX_OUTRO_CREST_BODY_STEADY_HEX = 0xc88420;
export const CLIMAX_OUTRO_CREST_BODY_FLASH_HEX = 0xf5a623;
export const CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX = 0xd99226;
export const CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX = 0xfbbf24;
export const CLIMAX_OUTRO_CREST_JEWEL_STEADY_HEX = 0xe6b644;
export const CLIMAX_OUTRO_CREST_JEWEL_FLASH_HEX = 0xfde047;

export interface ClimaxOutroRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly centerX: number;
  readonly centerY: number;
}

/** Ceremonial Act 2 banner plate centered at (270, 340), clearing Top HUD (66) & Bottom Bar (868). */
export const CLIMAX_OUTRO_BANNER_RECT: ClimaxOutroRect = Object.freeze({
  x: 54,
  y: 288,
  w: 432,
  h: 104,
  centerX: 270,
  centerY: 340,
});

/** Act 3 bespoke triumph crown crest bounding box cleanly above the settlement card (y=288..672). */
export const CLIMAX_OUTRO_CREST_BOUNDS: ClimaxOutroRect = Object.freeze({
  x: 136,
  y: 156,
  w: 268,
  h: 48,
  centerX: 270,
  centerY: 180,
});

export interface ClimaxDawnMoteSnapshot {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly alpha: number;
  readonly color: number;
  readonly coreColor: number;
  readonly visible: boolean;
}

export interface ClimaxBannerSpec {
  readonly visible: boolean;
  readonly alpha: number;
  readonly title: string;
  readonly subtitle: string;
  readonly plateRect: ClimaxOutroRect;
  readonly titleX: number;
  readonly titleY: number;
  readonly subtitleX: number;
  readonly subtitleY: number;
  readonly trimColor: number;
  readonly trimAlpha: number;
  readonly accentColor: number;
  readonly accentAlpha: number;
  readonly slideOffsetY: number;
}

export interface ClimaxVictoryOutroSnapshot {
  readonly active: boolean;
  readonly isClimax: boolean;
  readonly act: ClimaxVictoryOutroAct;
  readonly elapsedMs: number;
  readonly totalMs: number;
  readonly actElapsedMs: number;
  readonly actProgress: number;
  readonly totalProgress: number;
  readonly holdingSettlement: boolean;
  readonly settlementReady: boolean;
  readonly settlementElapsedMs: number;
  readonly settlementBackdropAlpha: number;
  readonly dawnWashAlpha: number;
  readonly dawnWashColor: number;
  readonly dawnPeakColor: number;
  readonly ambientGlowAlpha: number;
  readonly curtainRetreatProgress: number;
  readonly curtainBottomY: number;
  readonly curtainAlpha: number;
  readonly bannerAlpha: number;
  readonly bannerTitle: string;
  readonly bannerSubtitle: string;
  readonly bannerRect: ClimaxOutroRect;
  readonly banner: ClimaxBannerSpec;
  readonly motes: readonly ClimaxDawnMoteSnapshot[];
  readonly activeMoteCount: number;
  readonly flashFactor: number;
  readonly flashEnabled?: boolean;
  readonly flashIntensity?: number;
  readonly reducedMotion?: boolean;
  readonly crestAlpha: number;
}

export interface ClimaxVictoryCrestInput {
  readonly centerX?: number | undefined;
  readonly centerY?: number | undefined;
  readonly scale?: number | undefined;
  readonly alpha?: number | undefined;
  readonly visualTimeMs?: number | undefined;
  readonly flashEnabled?: boolean | undefined;
  readonly flashIntensity?: number | undefined;
  readonly reducedMotion?: boolean | undefined;
  readonly accessibility?: Partial<ClimaxFlashAccessibility> | undefined;
}

interface MutableClimaxDawnMote {
  index: number;
  x: number;
  y: number;
  radius: number;
  alpha: number;
  color: number;
  coreColor: number;
  visible: boolean;
}

interface MutableClimaxBannerSpec {
  visible: boolean;
  alpha: number;
  title: string;
  subtitle: string;
  plateRect: ClimaxOutroRect;
  titleX: number;
  titleY: number;
  subtitleX: number;
  subtitleY: number;
  trimColor: number;
  trimAlpha: number;
  accentColor: number;
  accentAlpha: number;
  slideOffsetY: number;
}

interface MutableClimaxVictoryOutroSnapshot {
  active: boolean;
  isClimax: boolean;
  act: ClimaxVictoryOutroAct;
  elapsedMs: number;
  totalMs: number;
  actElapsedMs: number;
  actProgress: number;
  totalProgress: number;
  holdingSettlement: boolean;
  settlementReady: boolean;
  settlementElapsedMs: number;
  settlementBackdropAlpha: number;
  dawnWashAlpha: number;
  dawnWashColor: number;
  dawnPeakColor: number;
  ambientGlowAlpha: number;
  curtainRetreatProgress: number;
  curtainBottomY: number;
  curtainAlpha: number;
  bannerAlpha: number;
  bannerTitle: string;
  bannerSubtitle: string;
  bannerRect: ClimaxOutroRect;
  banner: MutableClimaxBannerSpec;
  motes: readonly ClimaxDawnMoteSnapshot[];
  activeMoteCount: number;
  flashFactor: number;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean;
  crestAlpha: number;
}

const TWO_PI = Math.PI * 2;
const RECEDE_SPAN_MS = CLIMAX_OUTRO_RECEDE_END_MS - CLIMAX_OUTRO_DETONATION_END_MS;
const BANNER_FADE_IN_SPAN_MS =
  CLIMAX_OUTRO_BANNER_FADE_IN_END_MS - CLIMAX_OUTRO_BANNER_FADE_IN_START_MS;
const BANNER_FADE_OUT_SPAN_MS =
  CLIMAX_OUTRO_BANNER_FADE_OUT_END_MS - CLIMAX_OUTRO_BANNER_HOLD_END_MS;

const MAX_STEP_DT_MS = 60_000;
const MAX_TRACKED_ELAPSED_MS = CLIMAX_OUTRO_TOTAL_MS + 3_600_000;

const DAWN_RISE_MS = 450;
const DAWN_SETTLE_START_OFFSET_MS = 1600;
const DAWN_SETTLE_SPAN_MS = RECEDE_SPAN_MS - DAWN_SETTLE_START_OFFSET_MS;
const DAWN_BREATH_HZ = 0.75; // Strictly < 2.0 Hz (WCAG 2.1 SC 2.3.1)
const SETTLEMENT_BREATH_HZ = 0.65; // Strictly < 2.0 Hz (WCAG 2.1 SC 2.3.1)
const CREST_HALO_PULSE_HZ = 0.85; // Strictly < 2.0 Hz (WCAG 2.1 SC 2.3.1)

const DAWN_PEAK_ALPHA_STEADY = 0.18;
const DAWN_PEAK_ALPHA_FLASH = 0.38;
const DAWN_BREATH_BONUS_FLASH = 0.02;

const AMBIENT_ALPHA_STEADY = 0.1;
const AMBIENT_ALPHA_FLASH = 0.22;
const AMBIENT_BREATH_BONUS_FLASH = 0.018;

const CURTAIN_FADE_IN_MS = 160;
const CURTAIN_PEAK_ALPHA = 0.34;
const CURTAIN_FEATHER_MAX_PX = 48;

const MOTE_MIN_X = CLIMAX_OUTRO_ROAD_LEFT_X + 10;
const MOTE_MAX_X = CLIMAX_OUTRO_ROAD_RIGHT_X - 10;
const MOTE_MIN_Y = CLIMAX_OUTRO_PLAYFIELD_TOP_Y + 8;
const MOTE_MAX_Y = CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y - 8;
const MOTE_VERTICAL_SPAN = MOTE_MAX_Y - MOTE_MIN_Y;

const MOTE_STRIDE = 8;
// Precomputed deterministic table for 18 rising dawn-ember motes:
// [baseX, startFrac, riseSpeedPxPerSec, driftAmpPx, driftHz(<1.25), driftPhase, radiusPx, shimmerHz(<1.25)]
const DAWN_MOTE_TABLE = new Float64Array([
  76, 0.12, 64, 9.5, 0.52, 0.3, 2.6, 0.82,
  104, 0.68, 78, 11.0, 0.64, 1.1, 3.4, 0.94,
  132, 0.34, 58, 8.0, 0.46, 2.2, 2.3, 0.76,
  158, 0.84, 86, 12.5, 0.71, 3.0, 3.8, 1.05,
  184, 0.21, 70, 9.0, 0.58, 4.1, 2.9, 0.88,
  210, 0.55, 92, 10.5, 0.68, 5.2, 4.1, 1.12,
  236, 0.91, 62, 7.5, 0.49, 0.8, 2.5, 0.79,
  258, 0.43, 82, 11.5, 0.62, 1.9, 3.6, 0.98,
  278, 0.07, 74, 8.5, 0.55, 2.7, 3.1, 0.91,
  302, 0.73, 88, 12.0, 0.69, 3.8, 4.0, 1.08,
  326, 0.29, 60, 7.0, 0.44, 4.6, 2.4, 0.74,
  352, 0.61, 80, 10.0, 0.61, 5.5, 3.5, 0.96,
  378, 0.16, 68, 9.0, 0.53, 0.5, 2.8, 0.85,
  402, 0.88, 90, 11.5, 0.66, 1.6, 3.9, 1.04,
  426, 0.47, 66, 8.5, 0.48, 2.5, 2.7, 0.81,
  448, 0.77, 76, 10.0, 0.59, 3.4, 3.3, 0.92,
  466, 0.25, 56, 7.5, 0.45, 4.3, 2.2, 0.72,
  270, 0.51, 96, 6.5, 0.57, 5.8, 4.2, 1.14,
]);

// 5 non-overlapping horizontal dawn wash bands covering y = 70..820 (below the 4px y = 66..70 horizon ribbon).
// [y, h, alphaFactor, peakMix]
const DAWN_WASH_BAND_COUNT = 5;
const DAWN_WASH_BANDS = new Float64Array([
  70, 80, 0.88, 0.55,
  150, 114, 0.64, 0.3,
  264, 146, 0.42, 0.12,
  410, 180, 0.24, 0.0,
  590, 230, 0.1, 0.0,
]);

// 4 deterministic receding ash-curtain wisps along the upward-retreating mist edge.
// [centerX, halfW, heightPx]
const ASH_WISP_COUNT = 4;
const ASH_WISP_TABLE = new Float64Array([
  112, 46, 26,
  214, 54, 32,
  326, 54, 30,
  428, 46, 26,
]);

function buildUnitCircleTable(segments: number): Float32Array {
  const count = Math.max(3, Math.trunc(segments));
  const table = new Float32Array(count * 2);
  const step = TWO_PI / count;
  for (let i = 0; i < count; i += 1) {
    const a = i * step;
    table[i * 2] = Math.cos(a);
    table[i * 2 + 1] = Math.sin(a);
  }
  return table;
}

const UNIT_CIRCLE_12 = buildUnitCircleTable(12);
const ELLIPSE_FAN_12_SCRATCH = new Float64Array(24);

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function isValidOutroTimerMs(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= MAX_TRACKED_ELAPSED_MS;
}

function sanitizeOutroTimerMs(value: number, fallback: number): number {
  if (!isValidOutroTimerMs(value)) {
    return fallback;
  }
  return value === 0 ? 0 : value;
}

function smoothstep01(t: number): number {
  const k = clamp01(t);
  return k * k * (3 - 2 * k);
}

const VICTORY_OUTRO_FLASH_MACRO_STEPS = 16;

function quantizeFlashMacroStep(t: number): number {
  const k = clamp01(t);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return Math.round(k * VICTORY_OUTRO_FLASH_MACRO_STEPS) / VICTORY_OUTRO_FLASH_MACRO_STEPS;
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
  const u = r2 < r1 || g2 < g1 || b2 < b1 ? quantizeFlashMacroStep(k) : k;
  const r = Math.round(r1 + (r2 - r1) * u);
  const g = Math.round(g1 + (g2 - g1) * u);
  const bl = Math.round(b1 + (b2 - b1) * u);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

function resolveSafeFlashIntensity(raw: number | undefined): number {
  if (raw === undefined) {
    return 1;
  }
  return resolveSafeIntensity01(true, raw);
}

function hasFlashAccessibilityField(
  accessibility?: Partial<ClimaxFlashAccessibility> | null,
): accessibility is Partial<ClimaxFlashAccessibility> {
  return (
    accessibility !== undefined &&
    accessibility !== null &&
    typeof accessibility === 'object' &&
    (accessibility.flashEnabled !== undefined || accessibility.flashIntensity !== undefined)
  );
}

function resolveMergedFlashEnabled(
  baseEnabled: boolean,
  accessibility?: Partial<ClimaxFlashAccessibility> | null,
): boolean {
  if (accessibility === null || (accessibility !== undefined && typeof accessibility !== 'object')) {
    return false;
  }
  if (accessibility !== undefined && accessibility.flashEnabled !== undefined) {
    return accessibility.flashEnabled === true;
  }
  return baseEnabled;
}

function resolveMergedFlashIntensity(
  baseIntensity: number,
  accessibility?: Partial<ClimaxFlashAccessibility> | null,
): number {
  if (accessibility === null || (accessibility !== undefined && typeof accessibility !== 'object')) {
    return 0;
  }
  if (accessibility !== undefined && accessibility.flashIntensity !== undefined) {
    return resolveSafeIntensity01(true, accessibility.flashIntensity);
  }
  return resolveSafeIntensity01(true, baseIntensity);
}

function resolveFlashFactor(accessibility?: Partial<ClimaxFlashAccessibility> | null): number {
  if (accessibility === undefined) {
    return 1;
  }
  if (accessibility === null || typeof accessibility !== 'object') {
    return 0;
  }
  if (accessibility.flashEnabled !== undefined && accessibility.flashEnabled !== true) {
    return 0;
  }
  return resolveSafeFlashIntensity(accessibility.flashIntensity);
}

function resolveCrestFlashFactor(input?: ClimaxVictoryCrestInput | null): number {
  if (input === undefined) {
    return 1;
  }
  if (input === null || typeof input !== 'object') {
    return 0;
  }
  const hasExplicitEnabled = input.flashEnabled !== undefined;
  const hasExplicitIntensity = input.flashIntensity !== undefined;
  if (hasExplicitEnabled || hasExplicitIntensity) {
    let enabled: boolean;
    if (hasExplicitEnabled) {
      enabled = input.flashEnabled === true;
    } else if (input.accessibility === undefined) {
      enabled = true;
    } else if (input.accessibility === null || typeof input.accessibility !== 'object') {
      enabled = false;
    } else if (input.accessibility.flashEnabled !== undefined) {
      enabled = input.accessibility.flashEnabled === true;
    } else {
      enabled = true;
    }
    if (!enabled) {
      return 0;
    }
    const rawIntensity = hasExplicitIntensity
      ? input.flashIntensity
      : input.accessibility !== null && typeof input.accessibility === 'object'
        ? input.accessibility.flashIntensity
        : undefined;
    return resolveSafeFlashIntensity(rawIntensity);
  }
  return resolveFlashFactor(input.accessibility);
}

function computeDawnWashAlpha(
  act: ClimaxVictoryOutroAct,
  elapsedMs: number,
  flash: number,
  reducedMotion = false,
): number {
  if (act === 'idle' || act === 'detonation') {
    return 0;
  }
  const safeElapsed = Math.max(0, finiteOr(elapsedMs, 0));
  const f = clamp01(flash);
  const peakBase = lerp(DAWN_PEAK_ALPHA_STEADY, DAWN_PEAK_ALPHA_FLASH, f);
  const ambientBase = lerp(AMBIENT_ALPHA_STEADY, AMBIENT_ALPHA_FLASH, f);

  if (act === 'tide_recede') {
    const actElapsed = clamp(safeElapsed - CLIMAX_OUTRO_DETONATION_END_MS, 0, RECEDE_SPAN_MS);
    const breathSec = actElapsed * 0.001;
    // Non-negative breath scaled by flash guarantees 0% <= 25% <= 50% <= 75% <= 100% at every ms.
    const breathBonus = reducedMotion
      ? 0
      : DAWN_BREATH_BONUS_FLASH * f * (0.5 + 0.5 * Math.sin(TWO_PI * DAWN_BREATH_HZ * breathSec));
    if (actElapsed < DAWN_RISE_MS) {
      const k = smoothstep01(actElapsed / DAWN_RISE_MS);
      return Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, (peakBase + breathBonus) * k);
    }
    if (actElapsed < DAWN_SETTLE_START_OFFSET_MS) {
      return Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, peakBase + breathBonus);
    }
    const settleT = smoothstep01((actElapsed - DAWN_SETTLE_START_OFFSET_MS) / DAWN_SETTLE_SPAN_MS);
    const ambientBreath = reducedMotion
      ? 0
      : AMBIENT_BREATH_BONUS_FLASH *
        f *
        (0.5 + 0.5 * Math.sin(TWO_PI * SETTLEMENT_BREATH_HZ * breathSec));
    const settled = lerp(peakBase + breathBonus, ambientBase + ambientBreath, settleT);
    return Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, settled);
  }

  const settleSec = Math.max(0, safeElapsed - CLIMAX_OUTRO_RECEDE_END_MS) * 0.001;
  const ambientBreath = reducedMotion
    ? 0
    : AMBIENT_BREATH_BONUS_FLASH *
      f *
      (0.5 + 0.5 * Math.sin(TWO_PI * SETTLEMENT_BREATH_HZ * settleSec));
  return Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, ambientBase + ambientBreath);
}

function computeBannerAlpha(elapsedMs: number): number {
  const safeElapsed = finiteOr(elapsedMs, 0);
  if (
    safeElapsed < CLIMAX_OUTRO_BANNER_FADE_IN_START_MS ||
    safeElapsed >= CLIMAX_OUTRO_BANNER_FADE_OUT_END_MS
  ) {
    return 0;
  }
  if (safeElapsed < CLIMAX_OUTRO_BANNER_FADE_IN_END_MS) {
    return smoothstep01(
      (safeElapsed - CLIMAX_OUTRO_BANNER_FADE_IN_START_MS) / BANNER_FADE_IN_SPAN_MS,
    );
  }
  if (safeElapsed <= CLIMAX_OUTRO_BANNER_HOLD_END_MS) {
    return 1;
  }
  return (
    1 -
    smoothstep01((safeElapsed - CLIMAX_OUTRO_BANNER_HOLD_END_MS) / BANNER_FADE_OUT_SPAN_MS)
  );
}

function computeBannerSlideOffsetY(elapsedMs: number): number {
  const safeElapsed = finiteOr(elapsedMs, 0);
  if (safeElapsed < CLIMAX_OUTRO_BANNER_FADE_IN_START_MS) {
    return 10;
  }
  if (safeElapsed < CLIMAX_OUTRO_BANNER_FADE_IN_END_MS) {
    const k = smoothstep01(
      (safeElapsed - CLIMAX_OUTRO_BANNER_FADE_IN_START_MS) / BANNER_FADE_IN_SPAN_MS,
    );
    return lerp(10, 0, k);
  }
  if (safeElapsed <= CLIMAX_OUTRO_BANNER_HOLD_END_MS) {
    return 0;
  }
  if (safeElapsed < CLIMAX_OUTRO_BANNER_FADE_OUT_END_MS) {
    const k = smoothstep01(
      (safeElapsed - CLIMAX_OUTRO_BANNER_HOLD_END_MS) / BANNER_FADE_OUT_SPAN_MS,
    );
    return lerp(0, -6, k);
  }
  return -6;
}

function computeMoteAlpha(
  moteIndex: number,
  act: ClimaxVictoryOutroAct,
  actElapsedMs: number,
  recedeSec: number,
  flash: number,
  reducedMotion = false,
): number {
  if (act === 'idle' || act === 'detonation') {
    return 0;
  }
  const f = clamp01(flash);
  const baseIdx = moteIndex * MOTE_STRIDE;
  const shimmerHz = DAWN_MOTE_TABLE[baseIdx + 7] ?? 0.9;
  const driftPhase = DAWN_MOTE_TABLE[baseIdx + 5] ?? 0;

  let envelope = 1;
  if (act === 'tide_recede') {
    envelope = smoothstep01(clamp01(actElapsedMs / 320));
  } else {
    envelope = 0.78;
  }

  const steadyBase = 0.22 + (moteIndex % 3) * 0.03;
  const flashBase = 0.32 + (moteIndex % 3) * 0.03;
  const shimmer = reducedMotion
    ? 0
    : 0.04 * f * (0.5 + 0.5 * Math.sin(TWO_PI * shimmerHz * recedeSec + driftPhase));
  const raw = (lerp(steadyBase, flashBase, f) + shimmer) * envelope;
  return clamp(raw, 0, CLIMAX_OUTRO_MAX_WASH_ALPHA);
}

function fillClampedRect(
  g: VictoryOutroGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    w <= 0 ||
    h <= 0
  ) {
    return;
  }
  const x0 = clamp(x, 0, CLIMAX_OUTRO_WORLD_WIDTH);
  const y0 = clamp(y, 0, CLIMAX_OUTRO_WORLD_HEIGHT);
  const x1 = clamp(x + w, 0, CLIMAX_OUTRO_WORLD_WIDTH);
  const y1 = clamp(y + h, 0, CLIMAX_OUTRO_WORLD_HEIGHT);
  const cw = x1 - x0;
  const ch = y1 - y0;
  if (cw <= 0 || ch <= 0) {
    return;
  }
  g.fillRect(x0, y0, cw, ch);
}

function isUsableVictoryGraphics(
  g: VictoryOutroGraphicsLike | null | undefined,
): g is VictoryOutroGraphicsLike {
  if (
    !g ||
    typeof g !== 'object' ||
    typeof g.fillStyle !== 'function' ||
    typeof g.fillRect !== 'function'
  ) {
    return false;
  }
  return hasFastFillTriangle(g) || hasCanvas2DPolyMethods(g);
}

function fillClampedTriangle(
  g: VictoryOutroGraphicsLike,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): void {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return;
  }
  const cx0 = clamp(x0, 0, CLIMAX_OUTRO_WORLD_WIDTH);
  const cy0 = clamp(y0, 0, CLIMAX_OUTRO_WORLD_HEIGHT);
  const cx1 = clamp(x1, 0, CLIMAX_OUTRO_WORLD_WIDTH);
  const cy1 = clamp(y1, 0, CLIMAX_OUTRO_WORLD_HEIGHT);
  const cx2 = clamp(x2, 0, CLIMAX_OUTRO_WORLD_WIDTH);
  const cy2 = clamp(y2, 0, CLIMAX_OUTRO_WORLD_HEIGHT);
  if (hasFastFillTriangle(g)) {
    g.fillTriangle(cx0, cy0, cx1, cy1, cx2, cy2);
    return;
  }
  fillTriangleCanvas2D(g, cx0, cy0, cx1, cy1, cx2, cy2);
}

function fillDiamond(
  g: VictoryOutroGraphicsLike,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(rx) ||
    !Number.isFinite(ry) ||
    !(rx > 0) ||
    !(ry > 0)
  ) {
    return;
  }
  const topY = cy - ry;
  const rightX = cx + rx;
  const botY = cy + ry;
  const leftX = cx - rx;
  if (
    hasFastFillTriangle(g) &&
    rx * ry > 1e-6 &&
    leftX >= 0 &&
    rightX <= CLIMAX_OUTRO_WORLD_WIDTH &&
    topY >= 0 &&
    botY <= CLIMAX_OUTRO_WORLD_HEIGHT &&
    tryFillQuadFastBatch(g, cx, topY, rightX, cy, cx, botY, leftX, cy)
  ) {
    return;
  }
  fillClampedTriangle(g, cx, topY, rightX, cy, cx, botY);
  fillClampedTriangle(g, cx, topY, cx, botY, leftX, cy);
}

function fillEllipseFan12(
  g: VictoryOutroGraphicsLike,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(rx) ||
    !Number.isFinite(ry) ||
    !(rx > 0) ||
    !(ry > 0)
  ) {
    return;
  }
  const segs = 12;
  if (
    rx * ry > 1e-6 &&
    cx - rx >= 0 &&
    cx + rx <= CLIMAX_OUTRO_WORLD_WIDTH &&
    cy - ry >= 0 &&
    cy + ry <= CLIMAX_OUTRO_WORLD_HEIGHT
  ) {
    let allInBounds = true;
    for (let i = 0; i < segs; i += 1) {
      const vx = cx + (UNIT_CIRCLE_12[i * 2] ?? 0) * rx;
      const vy = cy + (UNIT_CIRCLE_12[i * 2 + 1] ?? 0) * ry;
      if (
        vx < 0 ||
        vx > CLIMAX_OUTRO_WORLD_WIDTH ||
        vy < 0 ||
        vy > CLIMAX_OUTRO_WORLD_HEIGHT
      ) {
        allInBounds = false;
        break;
      }
      ELLIPSE_FAN_12_SCRATCH[i * 2] = vx;
      ELLIPSE_FAN_12_SCRATCH[i * 2 + 1] = vy;
    }
    if (allInBounds) {
      if (hasFastFillTriangle(g)) {
        if (tryFillConvexPolyFanFastBatch(g, ELLIPSE_FAN_12_SCRATCH, segs)) {
          return;
        }
        const v0x = ELLIPSE_FAN_12_SCRATCH[0]!;
        const v0y = ELLIPSE_FAN_12_SCRATCH[1]!;
        for (let i = 1; i < segs - 1; i += 1) {
          fillClampedTriangle(
            g,
            v0x,
            v0y,
            ELLIPSE_FAN_12_SCRATCH[i * 2]!,
            ELLIPSE_FAN_12_SCRATCH[i * 2 + 1]!,
            ELLIPSE_FAN_12_SCRATCH[(i + 1) * 2]!,
            ELLIPSE_FAN_12_SCRATCH[(i + 1) * 2 + 1]!,
          );
        }
        return;
      }
      fillPolyCanvas2DInterleaved(g, ELLIPSE_FAN_12_SCRATCH, segs);
      return;
    }
  }
  for (let i = 0; i < segs; i += 1) {
    const next = i + 1 === segs ? 0 : i + 1;
    const ax = cx + (UNIT_CIRCLE_12[i * 2] ?? 0) * rx;
    const ay = cy + (UNIT_CIRCLE_12[i * 2 + 1] ?? 0) * ry;
    const bx = cx + (UNIT_CIRCLE_12[next * 2] ?? 0) * rx;
    const by = cy + (UNIT_CIRCLE_12[next * 2 + 1] ?? 0) * ry;
    fillClampedTriangle(g, cx, cy, ax, ay, bx, by);
  }
}

function drawRectFrameFast(
  g: VictoryOutroGraphicsLike,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
): void {
  if (w <= 0 || h <= 0 || thickness <= 0) {
    return;
  }
  const t = Math.min(thickness, w * 0.5, h * 0.5);
  fillClampedRect(g, x, y, w, t);
  fillClampedRect(g, x, y + h - t, w, t);
  const innerH = h - t * 2;
  if (innerH > 0) {
    fillClampedRect(g, x, y + t, t, innerH);
    fillClampedRect(g, x + w - t, y + t, t, innerH);
  }
}

/**
 * Pure, framework-free, zero-allocation controller for the Tide 20 Grand Climax Victory Outro.
 * Orchestrates three sequential acts:
 *  1. detonation  (0..1500ms)   - unobstructed battlefield for climax hitstop & supernova collapse
 *  2. tide_recede (1500..3500ms)- golden dawn horizon wash, ash-curtain retreat & ceremonial banner
 *  3. settlement  (>=3500ms)    - unlocks settlement modal with smooth 220ms fade & ambient glow
 */
export class ClimaxVictoryOutroController {
  private active: boolean;
  private isClimax: boolean;
  private act: ClimaxVictoryOutroAct;
  private elapsedMs: number;
  private settlementElapsedMs: number;
  private lastFlashEnabled: boolean;
  private lastFlashIntensity: number;
  private lastFlashFactor: number;
  private lastReducedMotion: boolean;
  private readonly motePool: MutableClimaxDawnMote[];
  private readonly bannerSpec: MutableClimaxBannerSpec;
  private readonly snapshot: MutableClimaxVictoryOutroSnapshot;

  constructor() {
    this.active = false;
    this.isClimax = false;
    this.act = 'idle';
    this.elapsedMs = 0;
    this.settlementElapsedMs = 0;
    this.lastFlashEnabled = true;
    this.lastFlashIntensity = 1;
    this.lastFlashFactor = 1;
    this.lastReducedMotion = false;

    this.motePool = [];
    for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
      this.motePool.push({
        index: i,
        x: DAWN_MOTE_TABLE[i * MOTE_STRIDE] ?? CLIMAX_OUTRO_CENTER_X,
        y: MOTE_MAX_Y,
        radius: DAWN_MOTE_TABLE[i * MOTE_STRIDE + 6] ?? 3,
        alpha: 0,
        color: CLIMAX_OUTRO_DAWN_STEADY_HEX,
        coreColor: CLIMAX_OUTRO_DAWN_STEADY_HEX,
        visible: false,
      });
    }

    this.bannerSpec = {
      visible: false,
      alpha: 0,
      title: CLIMAX_OUTRO_BANNER_TITLE,
      subtitle: CLIMAX_OUTRO_BANNER_SUBTITLE,
      plateRect: CLIMAX_OUTRO_BANNER_RECT,
      titleX: CLIMAX_OUTRO_BANNER_RECT.centerX,
      titleY: CLIMAX_OUTRO_BANNER_RECT.centerY - 16,
      subtitleX: CLIMAX_OUTRO_BANNER_RECT.centerX,
      subtitleY: CLIMAX_OUTRO_BANNER_RECT.centerY + 20,
      trimColor: CLIMAX_OUTRO_DAWN_FLASH_HEX,
      trimAlpha: 0,
      accentColor: CLIMAX_OUTRO_DAWN_PEAK_HEX,
      accentAlpha: 0,
      slideOffsetY: 0,
    };

    this.snapshot = {
      active: false,
      isClimax: false,
      act: 'idle',
      elapsedMs: 0,
      totalMs: CLIMAX_OUTRO_TOTAL_MS,
      actElapsedMs: 0,
      actProgress: 0,
      totalProgress: 0,
      holdingSettlement: false,
      settlementReady: false,
      settlementElapsedMs: 0,
      settlementBackdropAlpha: 0,
      dawnWashAlpha: 0,
      dawnWashColor: CLIMAX_OUTRO_DAWN_STEADY_HEX,
      dawnPeakColor: CLIMAX_OUTRO_DAWN_STEADY_HEX,
      ambientGlowAlpha: 0,
      curtainRetreatProgress: 0,
      curtainBottomY: CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
      curtainAlpha: 0,
      bannerAlpha: 0,
      bannerTitle: CLIMAX_OUTRO_BANNER_TITLE,
      bannerSubtitle: CLIMAX_OUTRO_BANNER_SUBTITLE,
      bannerRect: CLIMAX_OUTRO_BANNER_RECT,
      banner: this.bannerSpec,
      motes: this.motePool,
      activeMoteCount: 0,
      flashFactor: 1,
      flashEnabled: true,
      flashIntensity: 1,
      reducedMotion: false,
      crestAlpha: 0,
    };
  }

  public start(
    isClimax: boolean,
    accessibility?: Partial<ClimaxFlashAccessibility>,
  ): ClimaxVictoryOutroSnapshot {
    this.active = true;
    this.isClimax = isClimax === true;
    if (
      accessibility === null ||
      (accessibility !== undefined && typeof accessibility !== 'object')
    ) {
      this.lastFlashEnabled = false;
      this.lastFlashIntensity = 0;
      this.lastFlashFactor = 0;
    } else if (hasFlashAccessibilityField(accessibility)) {
      this.lastFlashEnabled = resolveMergedFlashEnabled(this.lastFlashEnabled, accessibility);
      this.lastFlashIntensity = resolveMergedFlashIntensity(this.lastFlashIntensity, accessibility);
      this.lastFlashFactor = this.lastFlashEnabled ? this.lastFlashIntensity : 0;
    }
    if (
      accessibility !== null &&
      accessibility !== undefined &&
      typeof accessibility === 'object' &&
      typeof accessibility.reducedMotion === 'boolean'
    ) {
      this.lastReducedMotion = accessibility.reducedMotion;
    }
    if (this.isClimax) {
      this.elapsedMs = 0;
      this.settlementElapsedMs = 0;
      this.act = 'detonation';
    } else {
      // Non-climax defeat/stress goes straight to settlement with zero hold delay.
      this.elapsedMs = CLIMAX_OUTRO_TOTAL_MS;
      this.settlementElapsedMs = CLIMAX_OUTRO_SETTLEMENT_FADE_MS;
      this.act = 'settlement';
    }
    this.syncSnapshot(this.lastFlashFactor, this.lastReducedMotion);
    return this.snapshot;
  }

  public update(
    dtMs: number,
    accessibility?: Partial<ClimaxFlashAccessibility>,
  ): ClimaxVictoryOutroSnapshot {
    if (
      accessibility === null ||
      (accessibility !== undefined && typeof accessibility !== 'object')
    ) {
      this.lastFlashEnabled = false;
      this.lastFlashIntensity = 0;
      this.lastFlashFactor = 0;
    } else if (hasFlashAccessibilityField(accessibility)) {
      this.lastFlashEnabled = resolveMergedFlashEnabled(this.lastFlashEnabled, accessibility);
      this.lastFlashIntensity = resolveMergedFlashIntensity(this.lastFlashIntensity, accessibility);
      this.lastFlashFactor = this.lastFlashEnabled ? this.lastFlashIntensity : 0;
    }
    const flash = this.lastFlashFactor;
    const reducedMotion =
      accessibility !== null &&
      accessibility !== undefined &&
      typeof accessibility === 'object' &&
      typeof accessibility.reducedMotion === 'boolean'
        ? accessibility.reducedMotion
        : this.lastReducedMotion;
    this.lastReducedMotion = reducedMotion;

    this.elapsedMs = sanitizeOutroTimerMs(this.elapsedMs, 0);
    this.settlementElapsedMs = sanitizeOutroTimerMs(this.settlementElapsedMs, 0);

    if (!this.active) {
      this.syncSnapshot(flash, reducedMotion);
      return this.snapshot;
    }

    const safeDt = Math.min(sanitizeDtMs(dtMs), MAX_STEP_DT_MS);
    if (this.isClimax) {
      this.elapsedMs = Math.min(this.elapsedMs + safeDt, MAX_TRACKED_ELAPSED_MS);
      if (this.elapsedMs < CLIMAX_OUTRO_DETONATION_END_MS) {
        this.act = 'detonation';
        this.settlementElapsedMs = 0;
      } else if (this.elapsedMs < CLIMAX_OUTRO_RECEDE_END_MS) {
        this.act = 'tide_recede';
        this.settlementElapsedMs = 0;
      } else {
        this.act = 'settlement';
        this.settlementElapsedMs = Math.min(
          MAX_TRACKED_ELAPSED_MS,
          Math.max(
            this.settlementElapsedMs,
            this.elapsedMs - CLIMAX_OUTRO_RECEDE_END_MS,
          ),
        );
      }
    } else {
      this.act = 'settlement';
      this.elapsedMs = CLIMAX_OUTRO_TOTAL_MS;
      this.settlementElapsedMs = CLIMAX_OUTRO_SETTLEMENT_FADE_MS;
    }

    this.syncSnapshot(flash, reducedMotion);
    return this.snapshot;
  }

  public skipToSettlement(): ClimaxVictoryOutroSnapshot {
    if (!this.active) {
      if (!isValidOutroTimerMs(this.elapsedMs) || !isValidOutroTimerMs(this.settlementElapsedMs)) {
        this.elapsedMs = sanitizeOutroTimerMs(this.elapsedMs, 0);
        this.settlementElapsedMs = sanitizeOutroTimerMs(this.settlementElapsedMs, 0);
        this.syncSnapshot(this.lastFlashFactor, this.lastReducedMotion);
      }
      return this.snapshot;
    }
    this.act = 'settlement';
    const safeElapsed = sanitizeOutroTimerMs(this.elapsedMs, CLIMAX_OUTRO_TOTAL_MS);
    const safeSettlement = sanitizeOutroTimerMs(
      this.settlementElapsedMs,
      CLIMAX_OUTRO_SETTLEMENT_FADE_MS,
    );
    this.elapsedMs = Math.max(safeElapsed, CLIMAX_OUTRO_TOTAL_MS);
    this.settlementElapsedMs = Math.max(
      safeSettlement,
      CLIMAX_OUTRO_SETTLEMENT_FADE_MS,
    );
    this.syncSnapshot(this.lastFlashFactor, this.lastReducedMotion);
    return this.snapshot;
  }

  public reset(): void {
    this.active = false;
    this.isClimax = false;
    this.act = 'idle';
    this.elapsedMs = 0;
    this.settlementElapsedMs = 0;
    this.lastFlashEnabled = true;
    this.lastFlashIntensity = 1;
    this.lastFlashFactor = 1;
    this.lastReducedMotion = false;
    this.syncSnapshot(this.lastFlashFactor, this.lastReducedMotion);
  }

  public isHoldingSettlement(): boolean {
    return (
      this.active &&
      this.isClimax &&
      (this.act === 'detonation' || this.act === 'tide_recede')
    );
  }

  public getSnapshot(): ClimaxVictoryOutroSnapshot {
    if (
      !isValidOutroTimerMs(this.elapsedMs) ||
      !isValidOutroTimerMs(this.settlementElapsedMs) ||
      !isValidOutroTimerMs(this.snapshot.elapsedMs) ||
      !isValidOutroTimerMs(this.snapshot.settlementElapsedMs)
    ) {
      this.syncSnapshot(this.lastFlashFactor, this.lastReducedMotion);
    }
    return this.snapshot;
  }

  private syncSnapshot(flash: number, reducedMotion: boolean): void {
    const elapsedInvalid = !isValidOutroTimerMs(this.elapsedMs);
    const settlementInvalid = !isValidOutroTimerMs(this.settlementElapsedMs);
    if (elapsedInvalid) {
      this.elapsedMs = this.active && !this.isClimax ? CLIMAX_OUTRO_TOTAL_MS : 0;
      if (this.active && this.isClimax) {
        this.act = 'detonation';
        this.settlementElapsedMs = 0;
      }
    } else if (this.elapsedMs === 0) {
      this.elapsedMs = 0;
    }
    if (settlementInvalid) {
      this.settlementElapsedMs =
        this.active && !this.isClimax ? CLIMAX_OUTRO_SETTLEMENT_FADE_MS : 0;
    } else if (this.settlementElapsedMs === 0) {
      this.settlementElapsedMs = 0;
    }

    const snap = this.snapshot;
    const banner = this.bannerSpec;
    const f = clamp01(flash);
    const qf = quantizeFlashMacroStep(f);

    const washColor = lerpColorHex(CLIMAX_OUTRO_DAWN_STEADY_HEX, CLIMAX_OUTRO_DAWN_FLASH_HEX, qf);
    const peakColor = lerpColorHex(CLIMAX_OUTRO_DAWN_STEADY_HEX, CLIMAX_OUTRO_DAWN_PEAK_HEX, qf);

    snap.active = this.active;
    snap.isClimax = this.isClimax;
    snap.act = this.act;
    snap.elapsedMs = this.elapsedMs;
    snap.totalMs = CLIMAX_OUTRO_TOTAL_MS;
    snap.flashFactor = f;
    snap.flashEnabled = this.lastFlashEnabled;
    snap.flashIntensity = this.lastFlashIntensity;
    snap.reducedMotion = reducedMotion;
    snap.dawnWashColor = washColor;
    snap.dawnPeakColor = peakColor;

    if (!this.active || this.act === 'idle') {
      snap.actElapsedMs = 0;
      snap.actProgress = 0;
      snap.totalProgress = 0;
      snap.holdingSettlement = false;
      snap.settlementReady = false;
      snap.settlementElapsedMs = 0;
      snap.settlementBackdropAlpha = 0;
      snap.dawnWashAlpha = 0;
      snap.ambientGlowAlpha = 0;
      snap.curtainRetreatProgress = 0;
      snap.curtainBottomY = CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y;
      snap.curtainAlpha = 0;
      snap.bannerAlpha = 0;
      snap.crestAlpha = 0;
      snap.activeMoteCount = 0;
      this.clearMotes();
      this.syncBanner(banner, 0, 0, washColor, peakColor, qf);
      return;
    }

    if (!this.isClimax) {
      snap.actElapsedMs = CLIMAX_OUTRO_SETTLEMENT_FADE_MS;
      snap.actProgress = 1;
      snap.totalProgress = 1;
      snap.holdingSettlement = false;
      snap.settlementReady = true;
      snap.settlementElapsedMs = CLIMAX_OUTRO_SETTLEMENT_FADE_MS;
      snap.settlementBackdropAlpha = 1;
      snap.dawnWashAlpha = 0;
      snap.ambientGlowAlpha = 0;
      snap.curtainRetreatProgress = 1;
      snap.curtainBottomY = CLIMAX_OUTRO_PLAYFIELD_TOP_Y;
      snap.curtainAlpha = 0;
      snap.bannerAlpha = 0;
      snap.crestAlpha = 0;
      snap.activeMoteCount = 0;
      this.clearMotes();
      this.syncBanner(banner, 0, 0, washColor, peakColor, qf);
      return;
    }

    snap.totalProgress = clamp01(this.elapsedMs / CLIMAX_OUTRO_TOTAL_MS);

    if (this.act === 'detonation') {
      snap.actElapsedMs = this.elapsedMs;
      snap.actProgress = clamp01(this.elapsedMs / CLIMAX_OUTRO_DETONATION_END_MS);
      snap.holdingSettlement = true;
      snap.settlementReady = false;
      snap.settlementElapsedMs = 0;
      snap.settlementBackdropAlpha = 0;
      snap.dawnWashAlpha = 0;
      snap.ambientGlowAlpha = 0;
      snap.curtainRetreatProgress = 0;
      snap.curtainBottomY = CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y;
      snap.curtainAlpha = 0;
      snap.bannerAlpha = 0;
      snap.crestAlpha = 0;
      snap.activeMoteCount = 0;
      this.clearMotes();
      this.syncBanner(banner, 0, 0, washColor, peakColor, qf);
      return;
    }

    if (this.act === 'tide_recede') {
      const actElapsed = clamp(
        this.elapsedMs - CLIMAX_OUTRO_DETONATION_END_MS,
        0,
        RECEDE_SPAN_MS,
      );
      const actProg = clamp01(actElapsed / RECEDE_SPAN_MS);
      const retreatProg = smoothstep01(actProg);
      const curtainFadeIn = smoothstep01(clamp01(actElapsed / CURTAIN_FADE_IN_MS));
      const curtainAlpha = CURTAIN_PEAK_ALPHA * curtainFadeIn * (1 - retreatProg);
      const washAlpha = computeDawnWashAlpha('tide_recede', this.elapsedMs, qf, reducedMotion);
      const bannerAlpha = computeBannerAlpha(this.elapsedMs);
      const slideOffsetY = reducedMotion ? 0 : computeBannerSlideOffsetY(this.elapsedMs);

      snap.actElapsedMs = actElapsed;
      snap.actProgress = actProg;
      snap.holdingSettlement = true;
      snap.settlementReady = false;
      snap.settlementElapsedMs = 0;
      snap.settlementBackdropAlpha = 0;
      snap.dawnWashAlpha = washAlpha;
      snap.ambientGlowAlpha = Math.min(
        CLIMAX_OUTRO_MAX_WASH_ALPHA,
        lerp(AMBIENT_ALPHA_STEADY, AMBIENT_ALPHA_FLASH, qf) * smoothstep01(actProg),
      );
      snap.curtainRetreatProgress = retreatProg;
      snap.curtainBottomY = reducedMotion
        ? CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y
        : lerp(
            CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
            CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
            retreatProg,
          );
      snap.curtainAlpha = clamp(curtainAlpha, 0, CLIMAX_OUTRO_MAX_WASH_ALPHA);
      snap.bannerAlpha = bannerAlpha;
      snap.crestAlpha = 0;
      this.updateMotes(
        'tide_recede',
        actElapsed,
        actElapsed * 0.001,
        washColor,
        peakColor,
        qf,
        reducedMotion,
      );
      snap.activeMoteCount = CLIMAX_OUTRO_DAWN_MOTE_COUNT;
      this.syncBanner(banner, bannerAlpha, slideOffsetY, washColor, peakColor, qf);
      return;
    }

    // Act 3: settlement
    const settleElapsed = Math.max(0, this.settlementElapsedMs);
    const settleFade = smoothstep01(clamp01(settleElapsed / CLIMAX_OUTRO_SETTLEMENT_FADE_MS));
    const washAlpha = computeDawnWashAlpha('settlement', this.elapsedMs, qf, reducedMotion);
    const recedeSec = reducedMotion
      ? 0
      : Math.max(0, this.elapsedMs - CLIMAX_OUTRO_DETONATION_END_MS) * 0.001;

    snap.actElapsedMs = settleElapsed;
    snap.actProgress = settleFade;
    snap.holdingSettlement = false;
    snap.settlementReady = true;
    snap.settlementElapsedMs = settleElapsed;
    snap.settlementBackdropAlpha = settleFade;
    snap.dawnWashAlpha = washAlpha;
    snap.ambientGlowAlpha = washAlpha;
    snap.curtainRetreatProgress = 1;
    snap.curtainBottomY = CLIMAX_OUTRO_PLAYFIELD_TOP_Y;
    snap.curtainAlpha = 0;
    snap.bannerAlpha = 0;
    snap.crestAlpha = settleFade;
    this.updateMotes(
      'settlement',
      settleElapsed,
      recedeSec,
      washColor,
      peakColor,
      qf,
      reducedMotion,
    );
    snap.activeMoteCount = CLIMAX_OUTRO_DAWN_MOTE_COUNT;
    this.syncBanner(banner, 0, 0, washColor, peakColor, qf);
  }

  private clearMotes(): void {
    for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
      const mote = this.motePool[i]!;
      mote.alpha = 0;
      mote.visible = false;
    }
  }

  private updateMotes(
    act: ClimaxVictoryOutroAct,
    actElapsedMs: number,
    recedeSec: number,
    washColor: number,
    peakColor: number,
    flash: number,
    reducedMotion = false,
  ): void {
    const wrappedSec = reducedMotion ? 0 : recedeSec % 600;
    for (let i = 0; i < CLIMAX_OUTRO_DAWN_MOTE_COUNT; i += 1) {
      const baseIdx = i * MOTE_STRIDE;
      const baseX = DAWN_MOTE_TABLE[baseIdx] ?? CLIMAX_OUTRO_CENTER_X;
      const startFrac = DAWN_MOTE_TABLE[baseIdx + 1] ?? 0.5;
      const riseSpeed = DAWN_MOTE_TABLE[baseIdx + 2] ?? 70;
      const driftAmp = DAWN_MOTE_TABLE[baseIdx + 3] ?? 8;
      const driftHz = DAWN_MOTE_TABLE[baseIdx + 4] ?? 0.55;
      const driftPhase = DAWN_MOTE_TABLE[baseIdx + 5] ?? 0;
      const radius = DAWN_MOTE_TABLE[baseIdx + 6] ?? 3;

      const travel = (startFrac * MOTE_VERTICAL_SPAN + riseSpeed * wrappedSec) % MOTE_VERTICAL_SPAN;
      const y = MOTE_MAX_Y - travel;
      const driftX = reducedMotion
        ? 0
        : Math.sin(TWO_PI * driftHz * wrappedSec + driftPhase) * driftAmp;
      const x = clamp(baseX + driftX, MOTE_MIN_X, MOTE_MAX_X);

      // Soft vertical taper near top horizon and bottom defense edge.
      const topFade = clamp01((y - MOTE_MIN_Y) / 44);
      const bottomFade = clamp01((MOTE_MAX_Y - y) / 44);
      const edgeTaper = Math.min(topFade, bottomFade);

      const mote = this.motePool[i]!;
      mote.x = x;
      mote.y = clamp(y, MOTE_MIN_Y, MOTE_MAX_Y);
      mote.radius = radius;
      mote.alpha =
        computeMoteAlpha(i, act, actElapsedMs, wrappedSec, flash, reducedMotion) * edgeTaper;
      mote.color = washColor;
      mote.coreColor = peakColor;
      mote.visible = mote.alpha > 0.002;
    }
  }

  private syncBanner(
    banner: MutableClimaxBannerSpec,
    bannerAlpha: number,
    slideOffsetY: number,
    washColor: number,
    peakColor: number,
    flash: number,
  ): void {
    const a = clamp01(bannerAlpha);
    banner.visible = a > 0.001;
    banner.alpha = a;
    banner.slideOffsetY = slideOffsetY;
    banner.titleX = CLIMAX_OUTRO_BANNER_RECT.centerX;
    banner.titleY = CLIMAX_OUTRO_BANNER_RECT.centerY - 16 + slideOffsetY;
    banner.subtitleX = CLIMAX_OUTRO_BANNER_RECT.centerX;
    banner.subtitleY = CLIMAX_OUTRO_BANNER_RECT.centerY + 20 + slideOffsetY;
    banner.trimColor = washColor;
    banner.trimAlpha = lerp(0.84, 0.96, flash) * a;
    banner.accentColor = peakColor;
    banner.accentAlpha = lerp(0.76, 0.92, flash) * a;
  }
}

/**
 * Renders Act 2 (golden dawn wash, horizon rays, receding ash curtain, 18 rising dawn-ember motes,
 * and ceremonial banner plate/trim) and Act 3 (gentle golden dawn ambient glow + lingering motes).
 *
 * Strictly zero-allocation and WebGL-safe: emits ONLY fillStyle, fillRect, and fillTriangle.
 */
export function drawClimaxTideRecede(
  g: VictoryOutroGraphicsLike,
  snapshot: ClimaxVictoryOutroSnapshot,
  accessibility?: Partial<ClimaxFlashAccessibility>,
): void {
  if (
    !isUsableVictoryGraphics(g) ||
    !snapshot ||
    typeof snapshot !== 'object' ||
    snapshot.active !== true ||
    snapshot.isClimax !== true ||
    (snapshot.act !== 'tide_recede' && snapshot.act !== 'settlement')
  ) {
    return;
  }

  const hasInvalidA11yOverride =
    accessibility === null || (accessibility !== undefined && typeof accessibility !== 'object');
  const hasFlashOverride = hasInvalidA11yOverride || hasFlashAccessibilityField(accessibility);
  const hasReducedMotionOverride =
    accessibility !== null &&
    accessibility !== undefined &&
    typeof accessibility === 'object' &&
    typeof accessibility.reducedMotion === 'boolean';
  const hasCorruptFlashFactor =
    snapshot.flashFactor !== undefined &&
    (!Number.isFinite(snapshot.flashFactor) || snapshot.flashFactor > 1e6);
  const hasCorruptFlashIntensity =
    snapshot.flashIntensity !== undefined &&
    (!Number.isFinite(snapshot.flashIntensity) || snapshot.flashIntensity > 1e6);
  const hasCorruptBaseFlash = hasCorruptFlashFactor || hasCorruptFlashIntensity;
  const baseFlash = hasCorruptBaseFlash ? 0 : resolveSafeFlashIntensity(snapshot.flashFactor);
  const baseFlashEnabled =
    snapshot.flashEnabled !== undefined ? snapshot.flashEnabled === true : baseFlash > 0;
  const hasBaseFlashDisabledConflict =
    !baseFlashEnabled && (snapshot.flashFactor === undefined || baseFlash > 0);
  const baseFlashIntensity = hasCorruptBaseFlash
    ? 0
    : snapshot.flashIntensity === undefined
      ? baseFlash > 0
        ? baseFlash
        : 1
      : resolveSafeIntensity01(true, snapshot.flashIntensity);
  const mergedFlashEnabled = hasFlashOverride
    ? resolveMergedFlashEnabled(baseFlashEnabled, accessibility)
    : baseFlashEnabled;
  const mergedFlashIntensity = hasFlashOverride
    ? resolveMergedFlashIntensity(baseFlashIntensity, accessibility)
    : baseFlashIntensity;
  const flash = hasFlashOverride
    ? (mergedFlashEnabled ? mergedFlashIntensity : 0)
    : (baseFlashEnabled ? baseFlash : 0);
  const qf = quantizeFlashMacroStep(flash);
  const reducedMotion = hasReducedMotionOverride
    ? accessibility.reducedMotion === true
    : snapshot.reducedMotion === true;
  const resumeMotionFromTime =
    !reducedMotion && hasReducedMotionOverride && snapshot.reducedMotion === true;
  const recomputeFlashVisuals =
    hasFlashOverride ||
    hasReducedMotionOverride ||
    hasCorruptBaseFlash ||
    hasBaseFlashDisabledConflict ||
    snapshot.flashFactor !== flash;
  const washAlpha = recomputeFlashVisuals
    ? computeDawnWashAlpha(snapshot.act, snapshot.elapsedMs, qf, reducedMotion)
    : clamp(finiteOr(snapshot.dawnWashAlpha, 0), 0, CLIMAX_OUTRO_MAX_WASH_ALPHA);
  const washColor = lerpColorHex(CLIMAX_OUTRO_DAWN_STEADY_HEX, CLIMAX_OUTRO_DAWN_FLASH_HEX, qf);
  const peakColor = lerpColorHex(CLIMAX_OUTRO_DAWN_STEADY_HEX, CLIMAX_OUTRO_DAWN_PEAK_HEX, qf);

  // 1. Non-overlapping golden dawn horizon wash bands (y = 70..820) + 4px horizon ribbon (y = 66..70),
  //    guaranteed <= 0.42 Porter-Duff composite alpha at every pixel.
  if (washAlpha > 0.001) {
    for (let i = 0; i < DAWN_WASH_BAND_COUNT; i += 1) {
      const idx = i * 4;
      const bandY = DAWN_WASH_BANDS[idx] ?? CLIMAX_OUTRO_PLAYFIELD_TOP_Y;
      const bandH = DAWN_WASH_BANDS[idx + 1] ?? 0;
      const alphaFactor = DAWN_WASH_BANDS[idx + 2] ?? 0;
      const peakMix = DAWN_WASH_BANDS[idx + 3] ?? 0;
      const bandAlpha = Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, washAlpha * alphaFactor);
      if (bandAlpha > 0.001 && bandH > 0) {
        const bandColor = peakMix > 0 ? lerpColorHex(washColor, peakColor, peakMix) : washColor;
        g.fillStyle(bandColor, bandAlpha);
        fillClampedRect(g, 0, bandY, CLIMAX_OUTRO_WORLD_WIDTH, bandH);
      }
    }

    // Three pairwise-disjoint golden sunrise fan rays descending below the horizon ribbon (y = 70..460).
    // Worst-case Porter-Duff composite with Band 0 stays <= 0.399 at washAlpha=0.40 and <= 0.4173 < 0.42 at washAlpha=0.42.
    const rayAlpha = Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, washAlpha * 0.18);
    if (rayAlpha > 0.001) {
      g.fillStyle(peakColor, rayAlpha);
      fillClampedTriangle(g, 270, 70, 190, 460, 350, 460);
      fillClampedTriangle(g, 268, 70, 48, 360, 146, 410);
      fillClampedTriangle(g, 272, 70, 394, 410, 492, 360);
    }

    // Crisp golden sunrise ribbon directly along the upper horizon break (y = 66..70, strictly disjoint from Band 0 & rays).
    const ribbonAlpha = Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, washAlpha * 0.94);
    if (ribbonAlpha > 0.001) {
      g.fillStyle(peakColor, ribbonAlpha);
      fillClampedRect(g, 0, CLIMAX_OUTRO_PLAYFIELD_TOP_Y, CLIMAX_OUTRO_WORLD_WIDTH, 4);
    }
  }

  // 2. Receding ash-curtain sweep retreating upward off the highway (Act 2 only).
  //    Under reducedMotion, pin bottom edge at CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y for in-place alpha fade.
  const curtainAlpha = clamp(finiteOr(snapshot.curtainAlpha, 0), 0, CLIMAX_OUTRO_MAX_WASH_ALPHA);
  const curtainBottomY = reducedMotion
    ? CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y
    : resumeMotionFromTime
      ? lerp(
          CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
          CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
          clamp01(finiteOr(snapshot.curtainRetreatProgress, 0)),
        )
      : clamp(
          finiteOr(snapshot.curtainBottomY, CLIMAX_OUTRO_PLAYFIELD_TOP_Y),
          CLIMAX_OUTRO_PLAYFIELD_TOP_Y,
          CLIMAX_OUTRO_PLAYFIELD_BOTTOM_Y,
        );
  if (
    snapshot.act === 'tide_recede' &&
    curtainAlpha > 0.001 &&
    curtainBottomY > CLIMAX_OUTRO_PLAYFIELD_TOP_Y + 1
  ) {
    const totalCurtainH = curtainBottomY - CLIMAX_OUTRO_PLAYFIELD_TOP_Y;
    const featherH = Math.min(CURTAIN_FEATHER_MAX_PX, totalCurtainH * 0.35);
    const bodyH = totalCurtainH - featherH;

    if (bodyH > 0.5) {
      g.fillStyle(CLIMAX_OUTRO_ASH_CURTAIN_DARK_HEX, curtainAlpha);
      fillClampedRect(g, 0, CLIMAX_OUTRO_PLAYFIELD_TOP_Y, CLIMAX_OUTRO_WORLD_WIDTH, bodyH);
    }
    if (featherH > 0.5) {
      g.fillStyle(CLIMAX_OUTRO_ASH_CURTAIN_EDGE_HEX, curtainAlpha * 0.58);
      fillClampedRect(
        g,
        0,
        CLIMAX_OUTRO_PLAYFIELD_TOP_Y + bodyH,
        CLIMAX_OUTRO_WORLD_WIDTH,
        featherH,
      );
    }

    // Deterministic retreating ash-wisp triangles strictly inside highway bounds.
    const wispAlpha = curtainAlpha * 0.45;
    if (wispAlpha > 0.001 && totalCurtainH > 12) {
      g.fillStyle(CLIMAX_OUTRO_ASH_CURTAIN_WISP_HEX, wispAlpha);
      for (let i = 0; i < ASH_WISP_COUNT; i += 1) {
        const idx = i * 3;
        const wx = ASH_WISP_TABLE[idx] ?? CLIMAX_OUTRO_CENTER_X;
        const hw = ASH_WISP_TABLE[idx + 1] ?? 40;
        const wh = Math.min(ASH_WISP_TABLE[idx + 2] ?? 24, totalCurtainH);
        const baseY = Math.max(CLIMAX_OUTRO_PLAYFIELD_TOP_Y, curtainBottomY - wh);
        fillClampedTriangle(
          g,
          clamp(wx - hw, CLIMAX_OUTRO_ROAD_LEFT_X, CLIMAX_OUTRO_ROAD_RIGHT_X),
          baseY,
          clamp(wx + hw, CLIMAX_OUTRO_ROAD_LEFT_X, CLIMAX_OUTRO_ROAD_RIGHT_X),
          baseY,
          clamp(wx, CLIMAX_OUTRO_ROAD_LEFT_X, CLIMAX_OUTRO_ROAD_RIGHT_X),
          curtainBottomY,
        );
      }
    }
  }

  // 3. 18 deterministic rising dawn-ember motes (zero allocation, diamond fillTriangle pairs).
  const motes = snapshot.motes;
  const moteCount = Array.isArray(motes) ? Math.min(motes.length, CLIMAX_OUTRO_DAWN_MOTE_COUNT) : 0;
  const recedeSec = reducedMotion
    ? 0
    : Math.max(0, finiteOr(snapshot.elapsedMs, 0) - CLIMAX_OUTRO_DETONATION_END_MS) * 0.001;
  const wrappedSec = recedeSec % 600;
  for (let i = 0; i < moteCount; i += 1) {
    const mote = motes[i];
    if (!mote || typeof mote !== 'object' || (!reducedMotion && !resumeMotionFromTime && mote.visible !== true)) {
      continue;
    }
    const baseIdx = i * MOTE_STRIDE;
    let mx: number;
    let my: number;
    if (reducedMotion) {
      mx = clamp(DAWN_MOTE_TABLE[baseIdx] ?? CLIMAX_OUTRO_CENTER_X, MOTE_MIN_X, MOTE_MAX_X);
      my = clamp(
        MOTE_MAX_Y - (DAWN_MOTE_TABLE[baseIdx + 1] ?? 0.5) * MOTE_VERTICAL_SPAN,
        MOTE_MIN_Y,
        MOTE_MAX_Y,
      );
    } else if (resumeMotionFromTime) {
      const baseX = DAWN_MOTE_TABLE[baseIdx] ?? CLIMAX_OUTRO_CENTER_X;
      const startFrac = DAWN_MOTE_TABLE[baseIdx + 1] ?? 0.5;
      const riseSpeed = DAWN_MOTE_TABLE[baseIdx + 2] ?? 70;
      const driftAmp = DAWN_MOTE_TABLE[baseIdx + 3] ?? 8;
      const driftHz = DAWN_MOTE_TABLE[baseIdx + 4] ?? 0.55;
      const driftPhase = DAWN_MOTE_TABLE[baseIdx + 5] ?? 0;
      const travel =
        (startFrac * MOTE_VERTICAL_SPAN + riseSpeed * wrappedSec) % MOTE_VERTICAL_SPAN;
      const driftX = Math.sin(TWO_PI * driftHz * wrappedSec + driftPhase) * driftAmp;
      mx = clamp(baseX + driftX, MOTE_MIN_X, MOTE_MAX_X);
      my = clamp(MOTE_MAX_Y - travel, MOTE_MIN_Y, MOTE_MAX_Y);
    } else {
      mx = clamp(finiteOr(mote.x, CLIMAX_OUTRO_CENTER_X), MOTE_MIN_X, MOTE_MAX_X);
      my = clamp(finiteOr(mote.y, MOTE_MAX_Y), MOTE_MIN_Y, MOTE_MAX_Y);
    }
    const r = clamp(finiteOr(mote.radius, 3), 1, 8);

    const topFade = clamp01((my - MOTE_MIN_Y) / 44);
    const bottomFade = clamp01((MOTE_MAX_Y - my) / 44);
    const edgeTaper = Math.min(topFade, bottomFade);
    const moteAlpha = recomputeFlashVisuals
      ? computeMoteAlpha(i, snapshot.act, snapshot.actElapsedMs, wrappedSec, qf, reducedMotion) *
        edgeTaper
      : clamp(finiteOr(mote.alpha, 0), 0, CLIMAX_OUTRO_MAX_WASH_ALPHA);

    if (moteAlpha <= 0.002) {
      continue;
    }

    // Soft outer golden ember halo diamond.
    g.fillStyle(washColor, Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, moteAlpha * 0.72));
    fillDiamond(g, mx, my, r * 1.45, r * 1.85);

    // Bright inner dawn-ember core diamond.
    g.fillStyle(peakColor, Math.min(CLIMAX_OUTRO_MAX_WASH_ALPHA, moteAlpha));
    fillDiamond(g, mx, my, r * 0.72, r * 0.96);
  }

  // 4. Ceremonial Act 2 Title/Subtitle Banner Plate & High-Contrast Golden Trim.
  const bannerAlpha = clamp01(finiteOr(snapshot.bannerAlpha, 0));
  if (snapshot.act === 'tide_recede' && bannerAlpha > 0.001) {
    const slideY = reducedMotion
      ? 0
      : resumeMotionFromTime
        ? clamp(computeBannerSlideOffsetY(snapshot.elapsedMs), -12, 16)
        : clamp(finiteOr(snapshot.banner?.slideOffsetY, 0), -12, 16);
    const px = CLIMAX_OUTRO_BANNER_RECT.x;
    const py = CLIMAX_OUTRO_BANNER_RECT.y + slideY;
    const pw = CLIMAX_OUTRO_BANNER_RECT.w;
    const ph = CLIMAX_OUTRO_BANNER_RECT.h;
    const cx = CLIMAX_OUTRO_BANNER_RECT.centerX;

    const trimAlpha = lerp(0.84, 0.96, qf) * bannerAlpha;
    const accentAlpha = lerp(0.76, 0.92, qf) * bannerAlpha;

    // Dark obsidian matte plate providing high contrast for golden typography & trim.
    g.fillStyle(CLIMAX_OUTRO_BANNER_PLATE_HEX, 0.88 * bannerAlpha);
    fillClampedRect(g, px, py, pw, ph);

    // Subtle inset ceremonial slate panel.
    g.fillStyle(CLIMAX_OUTRO_BANNER_INNER_HEX, 0.72 * bannerAlpha);
    fillClampedRect(g, px + 6, py + 6, pw - 12, ph - 12);

    // Golden outer frame constructed strictly from 4 fillRect strips (zero strokeRect).
    g.fillStyle(washColor, trimAlpha);
    drawRectFrameFast(g, px, py, pw, ph, 2);

    // Subtle inner golden hairline accent bars (top & bottom centered rails).
    g.fillStyle(peakColor, accentAlpha);
    fillClampedRect(g, cx - 136, py + 6, 272, 2);
    fillClampedRect(g, cx - 108, py + ph - 8, 216, 2);

    // Four beveled ceremonial corner triangles.
    const cornerSize = 10;
    g.fillStyle(washColor, trimAlpha);
    fillClampedTriangle(g, px, py, px + cornerSize, py, px, py + cornerSize);
    fillClampedTriangle(g, px + pw, py, px + pw - cornerSize, py, px + pw, py + cornerSize);
    fillClampedTriangle(g, px, py + ph, px + cornerSize, py + ph, px, py + ph - cornerSize);
    fillClampedTriangle(
      g,
      px + pw,
      py + ph,
      px + pw - cornerSize,
      py + ph,
      px + pw,
      py + ph - cornerSize,
    );

    // Centered top & bottom diamond crests on the banner frame.
    g.fillStyle(peakColor, accentAlpha);
    fillDiamond(g, cx, py + 1, 7, 4);
    fillDiamond(g, cx, py + ph - 1, 6, 3.5);
  }
}

/**
 * Renders the Act 3 bespoke triumph crown & winged filigree crest cleanly ABOVE the settlement
 * card (default y = 156..204, centered at x = 270).
 *
 * Strictly zero-allocation and WebGL-safe: emits ONLY fillStyle, fillRect, and fillTriangle.
 * All structural colors meet WCAG >= 3.0:1 vs #07090d and #161922 and stay strictly monotonic
 * across all 6 [B] Flash levels (OFF == 0% <= 25% <= 50% <= 75% <= 100%).
 */
export function drawClimaxVictoryCrest(
  g: VictoryOutroGraphicsLike,
  input?: ClimaxVictoryCrestInput,
): void {
  if (!isUsableVictoryGraphics(g)) {
    return;
  }
  const baseAlpha = clamp01(finiteOr(input?.alpha, 1));
  const scale = clamp(finiteOr(input?.scale, 1), 0, 2);
  if (baseAlpha <= 0.001 || scale <= 0.001) {
    return;
  }

  const cx = clamp(
    finiteOr(input?.centerX, CLIMAX_OUTRO_CREST_BOUNDS.centerX),
    0,
    CLIMAX_OUTRO_WORLD_WIDTH,
  );
  const cy = clamp(
    finiteOr(input?.centerY, CLIMAX_OUTRO_CREST_BOUNDS.centerY),
    0,
    CLIMAX_OUTRO_WORLD_HEIGHT,
  );
  const flash = resolveCrestFlashFactor(input);
  const qf = quantizeFlashMacroStep(flash);
  const reducedMotion =
    typeof input?.reducedMotion === 'boolean'
      ? input.reducedMotion
      : input?.accessibility?.reducedMotion === true;
  const rawVisualTimeMs = input?.visualTimeMs;
  const safeVisualTimeMs =
    rawVisualTimeMs !== undefined &&
    Number.isFinite(rawVisualTimeMs) &&
    rawVisualTimeMs >= 0 &&
    rawVisualTimeMs <= 1e12
      ? rawVisualTimeMs
      : 0;
  const timeSec = (safeVisualTimeMs % 600_000) * 0.001;

  const bodyColor = lerpColorHex(
    CLIMAX_OUTRO_CREST_BODY_STEADY_HEX,
    CLIMAX_OUTRO_CREST_BODY_FLASH_HEX,
    qf,
  );
  const trimColor = lerpColorHex(
    CLIMAX_OUTRO_CREST_TRIM_STEADY_HEX,
    CLIMAX_OUTRO_CREST_TRIM_FLASH_HEX,
    qf,
  );
  const jewelColor = lerpColorHex(
    CLIMAX_OUTRO_CREST_JEWEL_STEADY_HEX,
    CLIMAX_OUTRO_CREST_JEWEL_FLASH_HEX,
    qf,
  );

  // 1. Soft golden dawn aura behind the crown (photosensitive-safe <= 0.27 <= 0.42, steady at 0%).
  const haloPulse = reducedMotion
    ? 0
    : 0.03 * qf * (0.5 + 0.5 * Math.sin(TWO_PI * CREST_HALO_PULSE_HZ * timeSec));
  const haloAlpha = Math.min(
    CLIMAX_OUTRO_MAX_WASH_ALPHA,
    (lerp(0.12, 0.24, qf) + haloPulse) * baseAlpha,
  );
  if (haloAlpha > 0.001) {
    g.fillStyle(trimColor, haloAlpha);
    fillEllipseFan12(g, cx, cy, 56 * scale, 22 * scale);
  }

  const bodyAlpha = lerp(0.88, 0.96, qf) * baseAlpha;
  const trimAlpha = lerp(0.9, 0.98, qf) * baseAlpha;
  const jewelAlpha = lerp(0.92, 1.0, qf) * baseAlpha;

  // 2. Symmetrical swept armored wings flanking the victory crown (body gold).
  g.fillStyle(bodyColor, bodyAlpha);
  // Left wing tiers (primary, lower feather, inner upper feather)
  fillClampedTriangle(
    g,
    cx - 34 * scale,
    cy + 6 * scale,
    cx - 132 * scale,
    cy - 10 * scale,
    cx - 106 * scale,
    cy + 6 * scale,
  );
  fillClampedTriangle(
    g,
    cx - 36 * scale,
    cy + 12 * scale,
    cx - 102 * scale,
    cy + 4 * scale,
    cx - 80 * scale,
    cy + 16 * scale,
  );
  fillClampedTriangle(
    g,
    cx - 30 * scale,
    cy - 2 * scale,
    cx - 88 * scale,
    cy - 16 * scale,
    cx - 72 * scale,
    cy - 2 * scale,
  );
  // Right wing tiers (mirrored)
  fillClampedTriangle(
    g,
    cx + 34 * scale,
    cy + 6 * scale,
    cx + 132 * scale,
    cy - 10 * scale,
    cx + 106 * scale,
    cy + 6 * scale,
  );
  fillClampedTriangle(
    g,
    cx + 36 * scale,
    cy + 12 * scale,
    cx + 102 * scale,
    cy + 4 * scale,
    cx + 80 * scale,
    cy + 16 * scale,
  );
  fillClampedTriangle(
    g,
    cx + 30 * scale,
    cy - 2 * scale,
    cx + 88 * scale,
    cy - 16 * scale,
    cx + 72 * scale,
    cy - 2 * scale,
  );

  // 3. Crown base band & flanking spires (body gold).
  fillClampedRect(g, cx - 36 * scale, cy + 8 * scale, 72 * scale, 10 * scale);
  fillClampedTriangle(
    g,
    cx - 34 * scale,
    cy + 9 * scale,
    cx - 28 * scale,
    cy - 16 * scale,
    cx - 12 * scale,
    cy + 9 * scale,
  );
  fillClampedTriangle(
    g,
    cx + 12 * scale,
    cy + 9 * scale,
    cx + 28 * scale,
    cy - 16 * scale,
    cx + 34 * scale,
    cy + 9 * scale,
  );

  // 4. High-contrast golden trim edges, central pinnacle spire & filigree base rail.
  g.fillStyle(trimColor, trimAlpha);
  // Wing upper ridges
  fillClampedTriangle(
    g,
    cx - 38 * scale,
    cy - 3 * scale,
    cx - 124 * scale,
    cy - 10 * scale,
    cx - 110 * scale,
    cy - 4 * scale,
  );
  fillClampedTriangle(
    g,
    cx + 38 * scale,
    cy - 3 * scale,
    cx + 124 * scale,
    cy - 10 * scale,
    cx + 110 * scale,
    cy - 4 * scale,
  );
  // Flanking spire inner facets
  fillClampedTriangle(
    g,
    cx - 29 * scale,
    cy + 7 * scale,
    cx - 26 * scale,
    cy - 12 * scale,
    cx - 17 * scale,
    cy + 7 * scale,
  );
  fillClampedTriangle(
    g,
    cx + 17 * scale,
    cy + 7 * scale,
    cx + 26 * scale,
    cy - 12 * scale,
    cx + 29 * scale,
    cy + 7 * scale,
  );
  // Central sovereign pinnacle spire (reaches y = cy - 24 = 156)
  fillClampedTriangle(
    g,
    cx - 15 * scale,
    cy + 9 * scale,
    cx,
    cy - 24 * scale,
    cx + 15 * scale,
    cy + 9 * scale,
  );
  // Crown lower trim lip & ceremonial foundation rail (reaches y = cy + 23..24 = 203..204)
  fillClampedRect(g, cx - 40 * scale, cy + 15 * scale, 80 * scale, 3 * scale);
  fillClampedRect(g, cx - 116 * scale, cy + 20 * scale, 232 * scale, 3 * scale);

  // 5. Radiant sovereign jewel highlights, spire tips & rail end-cap studs.
  g.fillStyle(jewelColor, jewelAlpha);
  // Central spire bright ridge facet
  fillClampedTriangle(
    g,
    cx - 6 * scale,
    cy + 6 * scale,
    cx,
    cy - 21 * scale,
    cx + 6 * scale,
    cy + 6 * scale,
  );
  // Central solar diamond gem
  fillDiamond(g, cx, cy + 10 * scale, 7 * scale, 5.5 * scale);
  // Flanking crown band gems
  fillDiamond(g, cx - 20 * scale, cy + 13 * scale, 3.5 * scale, 3 * scale);
  fillDiamond(g, cx + 20 * scale, cy + 13 * scale, 3.5 * scale, 3 * scale);
  // Flanking spire finial tips
  fillDiamond(g, cx - 28 * scale, cy - 18 * scale, 3 * scale, 3 * scale);
  fillDiamond(g, cx + 28 * scale, cy - 18 * scale, 3 * scale, 3 * scale);
  // Ceremonial rail end-cap studs (bottom vertex at cy + 24 = 204)
  fillDiamond(g, cx - 122 * scale, cy + 21 * scale, 4 * scale, 3 * scale);
  fillDiamond(g, cx + 122 * scale, cy + 21 * scale, 4 * scale, 3 * scale);
}
