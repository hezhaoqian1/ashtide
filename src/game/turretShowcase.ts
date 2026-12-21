import { TURRETS, TURRET_BY_ID } from '../data/turrets.ts';
import type { TurretDef, TurretDelivery, TurretId } from '../data/types.ts';
import { sanitizeCooldownDtMs } from '../render/config.ts';
import type { TurretSpecBonuses } from '../sim/turretAdapter.ts';
import {
  getTurretFeelProfile,
  type BurnZoneSnapshot,
  type DeliveryProjectileSnapshot,
  type ReturningBladePhase,
} from '../render/turretVisuals.ts';

/** Modal outer bounds inside the 540x960 Armory panel (x: 18, y: 78, w: 504, h: 816). */
export const SHOWCASE_MODAL_RECT = { x: 32, y: 122, w: 476, h: 724 } as const;
/** Miniature live firing range bounds inside the showcase modal. */
export const SHOWCASE_LANE_RECT = { x: 52, y: 214, w: 436, h: 326 } as const;
export const SHOWCASE_TURRET_X = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w * 0.5; // 270
export const SHOWCASE_TURRET_Y = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h - 34; // 506
export const SHOWCASE_LAUNCH_BTN = { x: 52, y: 766, w: 210, h: 48 } as const;
export const SHOWCASE_CLOSE_BTN = { x: 278, y: 766, w: 210, h: 48 } as const;

export const SHOWCASE_AIM_MIN_ANGLE = -Math.PI + 0.25;
export const SHOWCASE_AIM_MAX_ANGLE = -0.25;
export const SHOWCASE_MANUAL_AIM_HOLD_MS = 2400;
export const SHOWCASE_DUMMY_RESPAWN_MS = 550;
export const SHOWCASE_MAX_HIT_POPUPS = 12;
/** WCAG 2.1 SC 2.3.1 bright flash cooldown (<= 2.86 Hz < 3.0 Hz) for showcase muzzle & per-dummy hits. */
export const SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS = 350;

const SHOWCASE_MUZZLE_COOLDOWN_FLASH_ALPHA = 0.25;
const SHOWCASE_HIT_COOLDOWN_FLASH_ALPHA = 0.22;
const SHOWCASE_RING_COOLDOWN_ALPHA = 0.25;
// Showcase-wide WCAG 2.1 SC 2.3.1 sliding 1100ms span (<= 3 merged muzzle+hit+ring bright onsets => < 3.0 Hz).
const SHOWCASE_BRIGHT_SPAN_MS = 1100;
const SHOWCASE_BRIGHT_SPAN_EPS_MS = 1e-6;
const SHOWCASE_BRIGHT_ONSET_INIT_MS = -10000;
const SHOWCASE_MAX_BRIGHT_PER_SPAN = 3;
const MAX_SAFE_BRIGHT_CLOCK_MS = 1e12;
const SHOWCASE_BRIGHT_CLOCK_REBASE_MS = 1e9;
const SHOWCASE_BRIGHT_CLOCK_REBASE_BASE_MS = 1e6;
const POPUP_TEXT_CACHE_MAX = 512;
const POPUP_TEXT_NORMAL: readonly string[] = Array.from({ length: POPUP_TEXT_CACHE_MAX + 1 }, (_, i) => `${i}`);
const POPUP_TEXT_CRIT: readonly string[] = Array.from({ length: POPUP_TEXT_CACHE_MAX + 1 }, (_, i) => `${i}!`);

const LANE_LEFT = SHOWCASE_LANE_RECT.x;
const LANE_RIGHT = SHOWCASE_LANE_RECT.x + SHOWCASE_LANE_RECT.w;
const LANE_TOP = SHOWCASE_LANE_RECT.y;
const LANE_BOTTOM = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h;

const POPUP_MIN_SEP_X = 34;
// 22px vertical clearance strictly exceeds rendered 13px bold (1.15x crit ~21.85px) hit-number glyph bounds across full 520ms drift.
const POPUP_MIN_SEP_Y = 22;
// 23px x 24px fallback grid step yields 12 rows x 17 cols = 204 cells (>> 11 * 10 = 110 max blocked cells even for 4-char crits).
const POPUP_GRID_STEP_Y = 23;
const POPUP_GRID_STEP_X = 24;
const POPUP_MIN_X = LANE_LEFT + 22;
const POPUP_MAX_X = LANE_RIGHT - 22;
// 27px top spawn margin > 12px ceiling + 14.56px max 520ms drift so popups never compress at the ceiling while clearing top-row bars.
const POPUP_MIN_SPAWN_Y = LANE_TOP + 27;
const POPUP_MAX_SPAWN_Y = LANE_BOTTOM - 28;
// Flat (dx, dy) offset pairs for deterministic zero-GC hit popup de-overlap (X sign alternates per spawn).
// Non-downward offsets (dy <= 0) are tried first so popups stack above/beside dummy HP/shield bars; downward fallbacks flank wide (|dx| >= 56).
const POPUP_CANDIDATE_OFFSETS: readonly number[] = Object.freeze([
  0, 0,
  0, -23,
  38, 0,
  -38, 0,
  48, 0,
  -48, 0,
  24, -23,
  -24, -23,
  0, -46,
  38, -23,
  -38, -23,
  56, 0,
  -56, 0,
  48, -23,
  -48, -23,
  24, -46,
  -24, -46,
  56, -23,
  -56, -23,
  38, -46,
  -38, -46,
  76, 0,
  -76, 0,
  76, -23,
  -76, -23,
  0, -69,
  48, -46,
  -48, -46,
  56, -46,
  -56, -46,
  96, 0,
  -96, 0,
  96, -23,
  -96, -23,
  56, 23,
  -56, 23,
  76, 23,
  -76, 23,
  56, 46,
  -56, 46,
]);

const MAX_STEP_DT_MS = 50;
const MAX_RECOIL_PX = 14;
const MAX_CACHED_DUMMY_BARS = 4;
const MAX_CACHED_DUMMY_OBSTACLES = MAX_CACHED_DUMMY_BARS * 2;
const POPUP_FADE_HOLD_RATIO = 0.72;
const POPUP_FADE_TAIL_SPAN = 1 - POPUP_FADE_HOLD_RATIO;
const MAX_PROJECTILES = 48;
const MAX_BURN_ZONES = 4;
const MAX_RINGS = 16;
const MAX_SPARKS = 64;
const INITIAL_FIRE_COOLDOWN_MS = 120;
const MANUAL_AIM_MAX_Y = SHOWCASE_TURRET_Y - 36;
const SHOWCASE_MAX_FIRE_RATE = 12;
const MUZZLE_OFFSET_PX = 28;
const MORTAR_FUSE_MS = 500;
const MORTAR_BLAST_RADIUS_PX = 60;
const MORTAR_TARGET_MARGIN_PX = MORTAR_BLAST_RADIUS_PX + 4;
const MORTAR_BURN_DURATION_MS = 2400;
const MORTAR_BURN_TICK_INTERVAL_MS = 250;
const MORTAR_MAX_BURN_TICKS_PER_STEP = 4;
const MAX_BURN_TICK_ACCUM_MS = MORTAR_BURN_TICK_INTERVAL_MS * MORTAR_MAX_BURN_TICKS_PER_STEP;
const MAX_BURN_ZONE_REMAINING_MS = 1e6;
const MAX_SHOWCASE_ELAPSED_MS = 1e12;
const MAX_SHOWCASE_FIRE_COOLDOWN_MS = 60_000;
const BLADE_HOVER_DURATION_MS = 450;
const BLADE_FLANK_ARC_PX = 58;
const BLADE_RETURN_Y = SHOWCASE_TURRET_Y - 18;
const HEAT_PEAK_VENT_THRESHOLD = 0.84;
const HEAT_VENT_RESUME_THRESHOLD = 0.34;
const HEAT_VENT_COOL_PER_SEC = 0.92;
const BURN_TICKS_PER_SEC = 60;
const DEG_TO_RAD = Math.PI / 180;
const GOLDEN_ANGLE = 2.399963229728653;
const RAPID_STREAM_TOUR = [0, 1, 2, 3, 2, 1] as const;

const COLOR_SPARK_WARM = 0xfccf4d;
const COLOR_SPARK_HOT = 0xf58458;
const COLOR_SPARK_CYAN = 0x9be5ff;
const COLOR_SPARK_SHIELD = 0x67b8e8;
const COLOR_SPARK_KILL = 0xfde047;
const COLOR_POPUP_NORMAL = 0xf8fafc;
const COLOR_POPUP_CRIT = 0xfde047;
const COLOR_POPUP_BURN = 0xf97316;
const COLOR_POPUP_SHIELD = 0x7dd3fc;

export type ShowcaseMode = 'unlock' | 'preview';

export interface TurretStatBar {
  readonly label: string;
  readonly ratio: number;
  readonly valueText: string;
}

export interface ShowcaseDummyView {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly hpRatio: number;
  readonly shieldRatio: number;
  readonly flashAlpha: number;
  readonly alive: boolean;
  readonly armored: boolean;
}

export interface ShowcaseRingView {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly maxRadius: number;
  readonly alpha: number;
  readonly color: number;
  readonly lineWidth: number;
}

export interface ShowcaseSparkView {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly size: number;
  readonly alpha: number;
  readonly color: number;
}

export interface ShowcaseHitPopupView {
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly value: number;
  readonly alpha: number;
  readonly color: number;
  readonly isCrit: boolean;
  readonly isBurn: boolean;
}

export type ShowcaseAudioCue =
  | { readonly kind: 'fire'; readonly turretId: TurretId; readonly delivery: TurretDelivery; readonly heatRatio: number }
  | {
      readonly kind: 'hit';
      readonly damage: number;
      readonly isCrit: boolean;
      readonly armorMitigated: boolean;
      readonly piercedCount: number;
      readonly isBurn: boolean;
    }
  | { readonly kind: 'mortar_detonate'; readonly radius: number }
  | { readonly kind: 'blade_phase'; readonly phase: 'hover' | 'return' };

export interface TurretShowcaseRenderState {
  readonly open: boolean;
  readonly mode: ShowcaseMode;
  readonly turretDef: TurretDef | null;
  readonly aimAngle: number;
  readonly recoilPx: number;
  readonly heatRatio: number;
  readonly muzzleFlashAlpha: number;
  readonly elapsedMs: number;
  readonly dummies: readonly ShowcaseDummyView[];
  readonly projectiles: readonly DeliveryProjectileSnapshot[];
  readonly burnZones: readonly BurnZoneSnapshot[];
  readonly rings: readonly ShowcaseRingView[];
  readonly sparks: readonly ShowcaseSparkView[];
  readonly hitPopups: readonly ShowcaseHitPopupView[];
  readonly statBars: readonly TurretStatBar[];
  readonly deliveryBadgeText: string;
}

type MutableView<T> = { -readonly [K in keyof T]: T[K] };

export interface MutableDeliveryProjectileSnapshot {
  x: number; y: number; vx: number; vy: number; radius: number;
  delivery: TurretDelivery; weaponId: TurretId; inRedline: boolean;
  piercedCount: number | undefined;
  targetX: number | undefined; targetY: number | undefined;
  blastRadius: number | undefined; fuseProgress: number | undefined;
  bladePhase: ReturningBladePhase | undefined;
}

/** Reusable mutable render-state container assignable to `TurretShowcaseRenderState` for zero-alloc 60Hz fills. */
export interface TurretShowcaseRenderScratch {
  open: boolean; mode: ShowcaseMode; turretDef: TurretDef | null;
  aimAngle: number; recoilPx: number; heatRatio: number; muzzleFlashAlpha: number; elapsedMs: number;
  dummies: MutableView<ShowcaseDummyView>[];
  projectiles: MutableDeliveryProjectileSnapshot[];
  burnZones: MutableView<BurnZoneSnapshot>[];
  rings: MutableView<ShowcaseRingView>[];
  sparks: MutableView<ShowcaseSparkView>[];
  hitPopups: MutableView<ShowcaseHitPopupView>[];
  statBars: readonly TurretStatBar[];
  deliveryBadgeText: string;
}

type RenderScratchPools = Readonly<Pick<
  TurretShowcaseRenderScratch,
  'dummies' | 'projectiles' | 'burnZones' | 'rings' | 'sparks' | 'hitPopups'
>>;

type MutableFireCue = MutableView<Extract<ShowcaseAudioCue, { readonly kind: 'fire' }>>;
type MutableHitCue = MutableView<Extract<ShowcaseAudioCue, { readonly kind: 'hit' }>>;
type MutableMortarCue = MutableView<Extract<ShowcaseAudioCue, { readonly kind: 'mortar_detonate' }>>;
type MutableBladeCue = MutableView<Extract<ShowcaseAudioCue, { readonly kind: 'blade_phase' }>>;

interface ShowcaseDummy {
  readonly id: number;
  readonly anchorX: number;
  readonly anchorY: number;
  x: number;
  y: number;
  readonly radius: number;
  hp: number;
  readonly maxHp: number;
  shield: number;
  readonly maxShield: number;
  readonly shieldDamageReduction: number;
  flashAlpha: number;
  hitBrightCooldownMs: number;
  alive: boolean;
  respawnMs: number;
}

interface BladeReturnArcSlot {
  chordX: number;
  chordY: number;
  length: number;
  perpX: number;
  perpY: number;
  startX: number;
  startY: number;
  durationMs: number;
  progress: number;
}

/** Unified reusable projectile struct for zero-GC 60Hz showcase simulation across all 6 delivery modes. */
interface ShowcaseProjectile {
  delivery: TurretDelivery;
  weaponId: TurretId;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  radius: number;
  baseDamage: number;
  armorShred: number;
  knockbackPx: number;
  inRedline: boolean;
  ageMs: number;
  maxAgeMs: number;
  spawnOrder: number;
  pierceLeft: number;
  piercedCount: number;
  readonly hitIds: number[];
  pierceDamageRamp: number;
  pierceArmorShredRamp: number;
  originX: number;
  originY: number;
  targetX: number;
  targetY: number;
  blastRadius: number;
  fuseDurationMs: number;
  fuseProgress: number;
  burnDps: number;
  maxPierceLeft: number;
  bladePhase: ReturningBladePhase;
  hoverRemainingMs: number;
  hasReturnArc: boolean;
  readonly returnArc: BladeReturnArcSlot;
  returnDamageMult: number;
  returnFlankSign: 1 | -1;
}

interface ShowcaseBurnZone {
  x: number;
  y: number;
  radius: number;
  burnDps: number;
  remainingMs: number;
  maxTicks: number;
  spawnOrder: number;
}

interface ShowcaseRing {
  x: number;
  y: number;
  startRadius: number;
  maxRadius: number;
  startAlpha: number;
  color: number;
  lineWidth: number;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface ShowcaseSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: number;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface ShowcaseHitPopup {
  x: number;
  y: number;
  text: string;
  sepHalfTerm: number;
  value: number;
  color: number;
  isCrit: boolean;
  isBurn: boolean;
  ageMs: number;
  durationMs: number;
  spawnOrder: number;
}

interface DummyBlueprint {
  readonly x: number;
  readonly y: number;
  readonly maxHp: number;
  readonly radius?: number;
  readonly maxShield?: number;
  readonly shieldDamageReduction?: number;
}

type DeliveryPhysics = { readonly speed: number; readonly knockbackPx: number; readonly radius: number };
interface SegmentHitSlot {
  dummy: ShowcaseDummy | null;
  t: number;
  hitX: number;
  hitY: number;
}

const DELIVERY_BADGE_TEXT: Readonly<Record<TurretDelivery, string>> = {
  rapid_stream: '高速弹幕',
  pierce_slug: '重穿击退',
  breach_scatter: '五霰爆散',
  escalating_lance: '递升穿甲',
  delayed_mortar: '延时焦区',
  returning_blade: '悬停折返',
};

const DELIVERY_PHYSICS: Readonly<Record<TurretDelivery, DeliveryPhysics>> = {
  rapid_stream: { speed: 680, knockbackPx: 4, radius: 4.5 },
  pierce_slug: { speed: 860, knockbackPx: 18, radius: 6.5 },
  breach_scatter: { speed: 640, knockbackPx: 9.5, radius: 5.5 },
  escalating_lance: { speed: 1100, knockbackPx: 2.5, radius: 5 },
  delayed_mortar: { speed: 520, knockbackPx: 12, radius: 7 },
  returning_blade: { speed: 560, knockbackPx: 6, radius: 14 },
};

const DUMMY_FORMATIONS: Readonly<Record<TurretDelivery, readonly DummyBlueprint[]>> = (() => {
  const cx = SHOWCASE_TURRET_X;
  return {
    pierce_slug: [
      { x: cx, y: 412, maxHp: 175 },
      { x: cx, y: 344, maxHp: 150, radius: 17, maxShield: 95, shieldDamageReduction: 0.45 },
      { x: cx, y: 276, maxHp: 175 },
      { x: cx + 94, y: 338, maxHp: 165 },
    ],
    escalating_lance: [
      { x: cx, y: 412, maxHp: 120 },
      { x: cx, y: 344, maxHp: 130 },
      { x: cx, y: 276, maxHp: 120, radius: 17, maxShield: 85, shieldDamageReduction: 0.35 },
      { x: cx + 94, y: 338, maxHp: 120 },
    ],
    breach_scatter: [
      { x: cx - 64, y: 368, maxHp: 210 },
      { x: cx - 22, y: 344, maxHp: 220 },
      { x: cx + 22, y: 346, maxHp: 220 },
      { x: cx + 64, y: 370, maxHp: 210 },
    ],
    delayed_mortar: [
      { x: cx - 26, y: 304, maxHp: 115 },
      { x: cx + 24, y: 300, maxHp: 115 },
      { x: cx - 16, y: 352, maxHp: 115 },
      { x: cx + 22, y: 348, maxHp: 115 },
    ],
    returning_blade: [
      { x: cx, y: 396, maxHp: 115 },
      { x: cx, y: 304, maxHp: 115 },
      { x: cx - 54, y: 348, maxHp: 115 },
      { x: cx + 54, y: 352, maxHp: 115 },
    ],
    rapid_stream: [
      { x: cx - 98, y: 348, maxHp: 125 },
      { x: cx - 32, y: 306, maxHp: 130 },
      { x: cx + 36, y: 326, maxHp: 130 },
      { x: cx + 98, y: 362, maxHp: 125 },
    ],
  };
})();

const EMPTY_FROZEN_LIST: readonly never[] = Object.freeze([]);
const CLOSED_RENDER_STATE: TurretShowcaseRenderState = Object.freeze({
  open: false, mode: 'preview', turretDef: null,
  aimAngle: -Math.PI * 0.5, recoilPx: 0, heatRatio: 0, muzzleFlashAlpha: 0, elapsedMs: 0,
  dummies: EMPTY_FROZEN_LIST, projectiles: EMPTY_FROZEN_LIST, burnZones: EMPTY_FROZEN_LIST,
  rings: EMPTY_FROZEN_LIST, sparks: EMPTY_FROZEN_LIST, hitPopups: EMPTY_FROZEN_LIST,
  statBars: EMPTY_FROZEN_LIST, deliveryBadgeText: '',
});

function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value <= min ? min : value > max ? max : value;
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function clampRatio01(value: number): number {
  if (value === Number.POSITIVE_INFINITY) return 1;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 : value;
}

function finiteNonNeg(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function sanitizeShowcaseCooldownMs(cd: number): number {
  if (!Number.isFinite(cd) || cd < 0 || cd > SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS) {
    return SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
  }
  return cd === 0 ? 0 : cd;
}

function sanitizeShowcaseScalarTimerMs(value: number, maxMs: number): number {
  if (!Number.isFinite(value) || value < 0 || value > maxMs) {
    return 0;
  }
  return value === 0 ? 0 : value;
}

function decayShowcaseCooldownMs(cd: number, clampedDtMs: number): number {
  const safeCd = sanitizeShowcaseCooldownMs(cd);
  return safeCd > 0 ? Math.max(0, safeCd - clampedDtMs) : 0;
}

function sanitizeBonusRatio(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

function scaleStatWithBonus(base: number, bonusRatio: number): number {
  const safeBase = finiteNonNeg(base);
  if (!Number.isFinite(bonusRatio) || bonusRatio <= 0) {
    return safeBase;
  }
  const product = safeBase * (1 + bonusRatio);
  if (!Number.isFinite(product)) {
    return safeBase;
  }
  const scaled = Number(product.toFixed(2));
  return scaled === 0 ? 0 : scaled;
}

function getDeliveryPhysics(delivery: TurretDelivery): DeliveryPhysics {
  return hasOwn(DELIVERY_PHYSICS, delivery) ? DELIVERY_PHYSICS[delivery] : DELIVERY_PHYSICS.rapid_stream;
}

function computeRawImpactScore(def: TurretDef, damageBonusRatio = 0): number {
  const s = def.stats;
  const effectiveDamage = scaleStatWithBonus(s.damage, damageBonusRatio);
  const effectiveBurnDps = s.burnDps > 0 ? scaleStatWithBonus(s.burnDps, damageBonusRatio) : 0;
  const baseVolley = effectiveDamage * Math.max(1, finiteNonNeg(s.projectileCount));
  const rampBonus = 1 + finiteNonNeg(s.returnDamageMult) * 0.65 + finiteNonNeg(s.pierceDamageRamp) * 1.5;
  const volleyScore = baseVolley > 0 ? baseVolley * rampBonus : 0;
  return volleyScore + effectiveBurnDps * finiteNonNeg(s.burnDurationSec) * 0.5;
}

function computeRawCoverageScore(def: TurretDef): number {
  const s = def.stats;
  return (
    Math.max(1, finiteNonNeg(s.pierce)) * 12 +
    finiteNonNeg(s.blastRadius) * 1.15 +
    Math.max(0, finiteNonNeg(s.projectileCount) - 1) * 11 +
    (finiteNonNeg(s.pierceDamageRamp) > 0 ? 10 : 0)
  );
}

function computeRawThermalControlScore(def: TurretDef, coolRateBonusRatio = 0): number {
  const s = def.stats;
  const heatLoad = Math.max(1, finiteNonNeg(s.fireRate) * finiteNonNeg(s.heatPerShot));
  const effectiveCool = scaleStatWithBonus(s.coolPerSec, coolRateBonusRatio);
  return (effectiveCool / heatLoad) * (1.2 / Math.max(0.6, finiteNonNeg(s.overheatLockSec) || 1.2));
}

const STAT_REFERENCE_MAX = (() => {
  let maxImpact = 1e-6;
  let maxFireRate = 1e-6;
  let maxCoverage = 1e-6;
  let maxThermal = 1e-6;
  for (let i = 0; i < TURRETS.length; i += 1) {
    const t = TURRETS[i]!;
    maxImpact = Math.max(maxImpact, computeRawImpactScore(t));
    maxFireRate = Math.max(maxFireRate, finiteNonNeg(t.stats.fireRate));
    maxCoverage = Math.max(maxCoverage, computeRawCoverageScore(t));
    maxThermal = Math.max(maxThermal, computeRawThermalControlScore(t));
  }
  return { maxImpact, maxFireRate, maxCoverage, maxThermal };
})();

function formatImpactValueText(def: TurretDef, damageBonusRatio = 0): string {
  const s = def.stats;
  const dmg = scaleStatWithBonus(s.damage, damageBonusRatio);
  const count = Math.max(1, Math.round(finiteNonNeg(s.projectileCount)));
  if (count > 1) return `${Math.round(dmg)}×${count}`;
  const returnMult = finiteNonNeg(s.returnDamageMult);
  if (returnMult > 0) {
    const returnDmg = dmg * returnMult;
    return Number.isFinite(returnDmg) ? `${Math.round(dmg)}+${Math.round(returnDmg)}` : `${Math.round(dmg)}+返`;
  }
  if (finiteNonNeg(s.burnDps) > 0) return `${Math.round(dmg)}+灼`;
  if (finiteNonNeg(s.pierceDamageRamp) > 0) return `${Math.round(dmg)}↑`;
  return dmg < 20 ? dmg.toFixed(1) : `${Math.round(dmg)}`;
}

function formatCoverageValueText(def: TurretDef): string {
  const s = def.stats;
  const pierce = Math.max(1, Math.round(finiteNonNeg(s.pierce)));
  const blast = Math.round(finiteNonNeg(s.blastRadius));
  const count = Math.max(1, Math.round(finiteNonNeg(s.projectileCount)));
  if (def.delivery === 'delayed_mortar' && blast > 0) return `R${blast}爆`;
  if (count > 1) return `${count}弹·${pierce}穿`;
  if (blast > 0) return `${pierce}穿·R${blast}`;
  if (finiteNonNeg(s.pierceDamageRamp) > 0) return `${pierce}穿↑`;
  return `${pierce}穿`;
}

/** Returns the concise Chinese mechanic tag for any canonical turret delivery. */
export function getDeliveryBadgeText(delivery: TurretDelivery): string {
  return hasOwn(DELIVERY_BADGE_TEXT, delivery) ? DELIVERY_BADGE_TEXT[delivery] : DELIVERY_BADGE_TEXT.rapid_stream;
}

/**
 * Computes 4 normalized stat bars in [0.12, 1.0] across all 6 canonical turrets
 * so players immediately grasp a weapon's profile in the Armory showcase,
 * optionally applying permanent Armory meta bonuses (`barrel_calibration`, `cooling_manifold`).
 */
export function computeTurretStatBars(
  def: TurretDef,
  bonuses?: TurretSpecBonuses,
): readonly TurretStatBar[] {
  const damageBonusRatio = sanitizeBonusRatio(bonuses?.damageBonusRatio);
  const coolRateBonusRatio = sanitizeBonusRatio(bonuses?.coolRateBonusRatio);
  const effectiveCool = scaleStatWithBonus(def.stats.coolPerSec, coolRateBonusRatio);

  const impactRatio = clamp(Math.pow(clampRatio01(computeRawImpactScore(def, damageBonusRatio) / STAT_REFERENCE_MAX.maxImpact), 0.55), 0.12, 1.0);
  const fireRateRatio = clamp(Math.pow(clampRatio01(finiteNonNeg(def.stats.fireRate) / STAT_REFERENCE_MAX.maxFireRate), 0.55), 0.12, 1.0);
  const coverageRatio = clamp(clampRatio01(computeRawCoverageScore(def) / STAT_REFERENCE_MAX.maxCoverage), 0.12, 1.0);
  const thermalRatio = clamp(clampRatio01(computeRawThermalControlScore(def, coolRateBonusRatio) / STAT_REFERENCE_MAX.maxThermal), 0.12, 1.0);

  return Object.freeze([
    Object.freeze({ label: '单发威力', ratio: impactRatio, valueText: formatImpactValueText(def, damageBonusRatio) }),
    Object.freeze({ label: '倾泻射速', ratio: fireRateRatio, valueText: `${Number(finiteNonNeg(def.stats.fireRate).toFixed(2))}/s` }),
    Object.freeze({ label: '贯穿 / 范围', ratio: coverageRatio, valueText: formatCoverageValueText(def) }),
    Object.freeze({ label: '散热控温', ratio: thermalRatio, valueText: `${effectiveCool.toFixed(1)}/s` }),
  ]);
}

function clampDummyPosition(dummy: ShowcaseDummy): void {
  const pad = dummy.radius + 6;
  dummy.x = clamp(dummy.x, LANE_LEFT + pad, LANE_RIGHT - pad);
  dummy.y = clamp(dummy.y, LANE_TOP + pad, SHOWCASE_TURRET_Y - dummy.radius - 44);
}

function formatHitPopupText(displayValue: number, isCrit: boolean, isBurn: boolean): string {
  const critMark = !isBurn && isCrit;
  if (displayValue >= 0 && displayValue <= POPUP_TEXT_CACHE_MAX) {
    return critMark ? POPUP_TEXT_CRIT[displayValue]! : POPUP_TEXT_NORMAL[displayValue]!;
  }
  return critMark ? `${displayValue}!` : `${displayValue}`;
}

function compareSegmentHits(a: SegmentHitSlot, b: SegmentHitSlot): number {
  if (a.t !== b.t) return a.t - b.t;
  return (a.dummy?.id ?? 0) - (b.dummy?.id ?? 0);
}

function isValidShowcaseSlotTiming(ageMs: number, durMs: number): boolean {
  return Number.isFinite(ageMs) && ageMs >= 0 && Number.isFinite(durMs) && durMs > 0 && ageMs < durMs;
}

function slotExpiryFrac(ageMs: number, durMs: number): number {
  return Number.isFinite(ageMs) && ageMs >= 0 && Number.isFinite(durMs) && durMs > 0
    ? ageMs / durMs
    : Number.POSITIVE_INFINITY;
}

function finiteOrderOrNegInf(order: number): number {
  return Number.isFinite(order) ? order : Number.NEGATIVE_INFINITY;
}

function isValidBurnZone(z: ShowcaseBurnZone): boolean {
  return (
    Number.isFinite(z.remainingMs) &&
    z.remainingMs > 0 &&
    z.remainingMs <= MAX_BURN_ZONE_REMAINING_MS &&
    Number.isFinite(z.x) &&
    Number.isFinite(z.y) &&
    Number.isFinite(z.radius) &&
    z.radius > 0 &&
    Number.isFinite(z.maxTicks) &&
    z.maxTicks > 0 &&
    z.maxTicks <= MAX_BURN_ZONE_REMAINING_MS &&
    Number.isFinite(z.burnDps) &&
    z.burnDps >= 0
  );
}

function burnZoneEvictionKey(z: ShowcaseBurnZone): number {
  return isValidBurnZone(z) ? z.remainingMs : Number.NEGATIVE_INFINITY;
}

function isValidProjectileSlot(p: ShowcaseProjectile): boolean {
  if (!isValidShowcaseSlotTiming(p.ageMs, p.maxAgeMs)) return false;
  if (p.delivery === 'delayed_mortar') {
    return (
      isValidShowcaseSlotTiming(p.ageMs, p.fuseDurationMs) &&
      Number.isFinite(p.originX) &&
      Number.isFinite(p.originY) &&
      Number.isFinite(p.targetX) &&
      Number.isFinite(p.targetY) &&
      Number.isFinite(p.blastRadius) &&
      p.blastRadius > 0
    );
  }
  if (p.delivery === 'returning_blade') {
    if (p.bladePhase === 'outbound') {
      return (
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        Number.isFinite(p.targetX) &&
        Number.isFinite(p.targetY)
      );
    }
    if (p.bladePhase === 'hover') {
      return (
        Number.isFinite(p.hoverRemainingMs) &&
        p.hoverRemainingMs > 0 &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y)
      );
    }
    return (
      p.hasReturnArc &&
      Number.isFinite(p.returnArc.durationMs) &&
      p.returnArc.durationMs > 0 &&
      isValidShowcaseSlotTiming(p.returnArc.progress, 1)
    );
  }
  return (
    p.x - p.radius >= LANE_LEFT &&
    p.x + p.radius <= LANE_RIGHT &&
    p.y - p.radius >= LANE_TOP &&
    p.y + p.radius <= LANE_BOTTOM
  );
}

function findMostExpiredSlotIndex<
  T extends { readonly ageMs: number; readonly durationMs: number; readonly spawnOrder: number },
>(list: readonly T[]): number {
  let evictIdx = 0;
  let best = list[0]!;
  let maxFrac = slotExpiryFrac(best.ageMs, best.durationMs);
  let bestOrder = finiteOrderOrNegInf(best.spawnOrder);
  for (let i = 1; i < list.length; i += 1) {
    const item = list[i]!;
    const frac = slotExpiryFrac(item.ageMs, item.durationMs);
    const order = finiteOrderOrNegInf(item.spawnOrder);
    if (frac > maxFrac || (frac === maxFrac && order < bestOrder)) {
      maxFrac = frac;
      bestOrder = order;
      evictIdx = i;
    }
  }
  return evictIdx;
}

function segmentCircleHitT(
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number, radius: number,
): number | null {
  const fx = ax - cx;
  const fy = ay - cy;
  const rSq = radius * radius;
  if (fx * fx + fy * fy <= rSq) return 0;
  const dx = bx - ax;
  const dy = by - ay;
  const a = dx * dx + dy * dy;
  if (a <= 1e-9) return null;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * (fx * fx + fy * fy - rSq);
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

function resolveAimAngleFromPointer(x: number, y: number): number {
  const dx = x - SHOWCASE_TURRET_X;
  const dy = y - SHOWCASE_TURRET_Y;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return -Math.PI * 0.5;
  if (dy >= 0) return dx < 0 ? SHOWCASE_AIM_MIN_ANGLE : dx > 0 ? SHOWCASE_AIM_MAX_ANGLE : -Math.PI * 0.5;
  return clamp(Math.atan2(dy, dx), SHOWCASE_AIM_MIN_ANGLE, SHOWCASE_AIM_MAX_ANGLE);
}

function computeRayDistToLaneInset(
  startX: number, startY: number, dirX: number, dirY: number, minX: number, maxX: number, minY: number,
): number {
  let maxDist = Infinity;
  if (dirX < -1e-6) maxDist = Math.min(maxDist, (minX - startX) / dirX);
  else if (dirX > 1e-6) maxDist = Math.min(maxDist, (maxX - startX) / dirX);
  if (dirY < -1e-6) maxDist = Math.min(maxDist, (minY - startY) / dirY);
  return Number.isFinite(maxDist) && maxDist > 0 ? maxDist : 0;
}

function resolveBladeReturnFlankSign(apexX: number, apexY: number, preferredSign: 1 | -1): 1 | -1 {
  const chordX = SHOWCASE_TURRET_X - apexX;
  const chordY = BLADE_RETURN_Y - apexY;
  const length = Math.hypot(chordX, chordY);
  if (length <= 1e-4) return preferredSign;
  const perpX = -chordY / length;
  const perpY = chordX / length;
  const midX = (apexX + SHOWCASE_TURRET_X) * 0.5;
  const midY = (apexY + BLADE_RETURN_Y) * 0.5;
  const prefX = midX + perpX * preferredSign * BLADE_FLANK_ARC_PX;
  const prefY = midY + perpY * preferredSign * BLADE_FLANK_ARC_PX;
  if (prefX >= LANE_LEFT + 24 && prefX <= LANE_RIGHT - 24 && prefY >= LANE_TOP + 24 && prefY <= SHOWCASE_TURRET_Y - 36) {
    return preferredSign;
  }
  const alt: 1 | -1 = preferredSign === 1 ? -1 : 1;
  const altX = midX + perpX * alt * BLADE_FLANK_ARC_PX;
  const altY = midY + perpY * alt * BLADE_FLANK_ARC_PX;
  if (altX >= LANE_LEFT + 24 && altX <= LANE_RIGHT - 24 && altY >= LANE_TOP + 24 && altY <= SHOWCASE_TURRET_Y - 36) {
    return alt;
  }
  return prefY <= altY ? preferredSign : alt;
}

const createInternalProjectileSlot = (): ShowcaseProjectile => ({
  delivery: 'rapid_stream',
  weaponId: 'ashrain',
  x: 0, y: 0, prevX: 0, prevY: 0, vx: 0, vy: 0, radius: 0,
  baseDamage: 0, armorShred: 0, knockbackPx: 0, inRedline: false,
  ageMs: 0, maxAgeMs: 1800, spawnOrder: 0,
  pierceLeft: 0, piercedCount: 0, hitIds: [],
  pierceDamageRamp: 0, pierceArmorShredRamp: 0,
  originX: 0, originY: 0, targetX: 0, targetY: 0,
  blastRadius: 0, fuseDurationMs: 1, fuseProgress: 0, burnDps: 0,
  maxPierceLeft: 0, bladePhase: 'outbound', hoverRemainingMs: 0,
  hasReturnArc: false,
  returnArc: { chordX: 0, chordY: 0, length: 0, perpX: 1, perpY: 0, startX: 0, startY: 0, durationMs: 1, progress: 0 },
  returnDamageMult: 1, returnFlankSign: 1,
});
const createInternalBurnZoneSlot = (): ShowcaseBurnZone =>
  ({ x: 0, y: 0, radius: 0, burnDps: 0, remainingMs: 0, maxTicks: 1, spawnOrder: 0 });
const createInternalRingSlot = (): ShowcaseRing =>
  ({ x: 0, y: 0, startRadius: 0, maxRadius: 0, startAlpha: 0, color: 0, lineWidth: 1, ageMs: 0, durationMs: 1, spawnOrder: 0 });
const createInternalSparkSlot = (): ShowcaseSpark =>
  ({ x: 0, y: 0, vx: 0, vy: 0, size: 1, color: 0, ageMs: 0, durationMs: 1, spawnOrder: 0 });
const createInternalHitPopupSlot = (): ShowcaseHitPopup =>
  ({ x: 0, y: 0, text: '', sepHalfTerm: 0, value: 0, color: 0, isCrit: false, isBurn: false, ageMs: 0, durationMs: 1, spawnOrder: 0 });
const createSegmentHitSlot = (): SegmentHitSlot => ({ dummy: null, t: 0, hitX: 0, hitY: 0 });
const createFireCueSlot = (): MutableFireCue => ({ kind: 'fire', turretId: 'ashrain', delivery: 'rapid_stream', heatRatio: 0 });
const createHitCueSlot = (): MutableHitCue =>
  ({ kind: 'hit', damage: 0, isCrit: false, armorMitigated: false, piercedCount: 0, isBurn: false });
const createMortarCueSlot = (): MutableMortarCue => ({ kind: 'mortar_detonate', radius: 0 });
const createBladeCueSlot = (): MutableBladeCue => ({ kind: 'blade_phase', phase: 'hover' });

function cloneAudioCue(cue: ShowcaseAudioCue): ShowcaseAudioCue {
  switch (cue.kind) {
    case 'fire':
      return { kind: 'fire', turretId: cue.turretId, delivery: cue.delivery, heatRatio: cue.heatRatio };
    case 'hit':
      return {
        kind: 'hit',
        damage: cue.damage,
        isCrit: cue.isCrit,
        armorMitigated: cue.armorMitigated,
        piercedCount: cue.piercedCount,
        isBurn: cue.isBurn,
      };
    case 'mortar_detonate':
      return { kind: 'mortar_detonate', radius: cue.radius };
    case 'blade_phase':
      return { kind: 'blade_phase', phase: cue.phase };
  }
}

const RENDER_SCRATCH_POOLS = new WeakMap<TurretShowcaseRenderScratch, RenderScratchPools>();

const createDummySlot = (): MutableView<ShowcaseDummyView> =>
  ({ id: 0, x: 0, y: 0, radius: 0, hpRatio: 0, shieldRatio: 0, flashAlpha: 0, alive: false, armored: false });
const createProjectileSlot = (): MutableDeliveryProjectileSnapshot => ({
  x: 0, y: 0, vx: 0, vy: 0, radius: 0, delivery: 'rapid_stream', weaponId: 'ashrain', inRedline: false,
  piercedCount: undefined, targetX: undefined, targetY: undefined,
  blastRadius: undefined, fuseProgress: undefined, bladePhase: undefined,
});
const createBurnZoneSlot = (): MutableView<BurnZoneSnapshot> => ({ x: 0, y: 0, radius: 0, remainingTicks: 0, maxTicks: 1 });
const createRingSlot = (): MutableView<ShowcaseRingView> => ({ x: 0, y: 0, radius: 0, maxRadius: 0, alpha: 0, color: 0, lineWidth: 0 });
const createSparkSlot = (): MutableView<ShowcaseSparkView> => ({ x: 0, y: 0, vx: 0, vy: 0, size: 0, alpha: 0, color: 0 });
const createHitPopupSlot = (): MutableView<ShowcaseHitPopupView> =>
  ({ x: 0, y: 0, text: '', value: 0, alpha: 0, color: 0, isCrit: false, isBurn: false });

function writeDummyView(dst: MutableView<ShowcaseDummyView>, d: ShowcaseDummy): void {
  dst.id = d.id; dst.x = d.x; dst.y = d.y; dst.radius = d.radius;
  dst.hpRatio = d.maxHp > 0 ? clamp01(d.hp / d.maxHp) : 0;
  dst.shieldRatio = d.maxShield > 0 ? clamp01(d.shield / d.maxShield) : 0;
  dst.flashAlpha = clamp01(d.flashAlpha); dst.alive = d.alive; dst.armored = d.maxShield > 0;
}

function writeProjectileSnapshot(dst: MutableDeliveryProjectileSnapshot, p: ShowcaseProjectile): void {
  dst.x = p.x; dst.y = p.y; dst.vx = p.vx; dst.vy = p.vy; dst.radius = p.radius;
  dst.delivery = p.delivery; dst.weaponId = p.weaponId; dst.inRedline = p.inRedline;
  if (p.delivery === 'delayed_mortar') {
    dst.piercedCount = undefined; dst.bladePhase = undefined;
    dst.targetX = p.targetX; dst.targetY = p.targetY; dst.blastRadius = p.blastRadius;
    dst.fuseProgress = clamp01(p.fuseProgress);
  } else {
    dst.piercedCount = p.piercedCount;
    dst.targetX = dst.targetY = dst.blastRadius = dst.fuseProgress = undefined;
    dst.bladePhase = p.delivery === 'returning_blade' ? p.bladePhase : undefined;
  }
}

function writeBurnZoneSnapshot(dst: MutableView<BurnZoneSnapshot>, z: ShowcaseBurnZone): void {
  dst.x = z.x; dst.y = z.y; dst.radius = z.radius;
  dst.remainingTicks = finiteNonNeg(z.remainingMs) * 0.001 * BURN_TICKS_PER_SEC;
  dst.maxTicks = z.maxTicks;
}

function writeRingView(dst: MutableView<ShowcaseRingView>, r: ShowcaseRing): void {
  const t = clamp01(r.ageMs / r.durationMs);
  dst.x = r.x; dst.y = r.y; dst.maxRadius = r.maxRadius; dst.color = r.color; dst.lineWidth = r.lineWidth;
  dst.radius = Math.min(r.maxRadius, r.startRadius + (r.maxRadius - r.startRadius) * t);
  dst.alpha = clamp01(r.startAlpha * (1 - t));
}

function writeSparkView(dst: MutableView<ShowcaseSparkView>, s: ShowcaseSpark): void {
  dst.x = s.x; dst.y = s.y; dst.vx = s.vx; dst.vy = s.vy; dst.size = s.size; dst.color = s.color;
  dst.alpha = clamp01(1 - s.ageMs / s.durationMs);
}

function writeHitPopupView(dst: MutableView<ShowcaseHitPopupView>, h: ShowcaseHitPopup): void {
  const t = clamp01(h.ageMs / h.durationMs);
  dst.x = h.x; dst.y = h.y; dst.text = h.text; dst.value = h.value;
  dst.alpha = t <= POPUP_FADE_HOLD_RATIO ? 1 : clamp01(1 - (t - POPUP_FADE_HOLD_RATIO) / POPUP_FADE_TAIL_SPAN);
  dst.color = h.color; dst.isCrit = h.isCrit; dst.isBurn = h.isBurn;
}

function prefillPool<T>(capacity: number, createSlot: () => T): T[] {
  const pool = new Array<T>(capacity);
  for (let i = 0; i < capacity; i += 1) pool[i] = createSlot();
  return pool;
}

function createScratchPools(): RenderScratchPools {
  return {
    dummies: prefillPool(4, createDummySlot),
    projectiles: prefillPool(MAX_PROJECTILES, createProjectileSlot),
    burnZones: prefillPool(MAX_BURN_ZONES, createBurnZoneSlot),
    rings: prefillPool(MAX_RINGS, createRingSlot),
    sparks: prefillPool(MAX_SPARKS, createSparkSlot),
    hitPopups: prefillPool(SHOWCASE_MAX_HIT_POPUPS, createHitPopupSlot),
  };
}

function syncViewList<TSrc, TDst>(
  src: readonly TSrc[], outArr: TDst[], pool: TDst[],
  createSlot: () => TDst, writeSlot: (dst: TDst, item: TSrc) => void,
): void {
  const count = src.length;
  for (let i = 0; i < count; i += 1) {
    let slot = pool[i];
    if (slot === undefined) { slot = createSlot(); pool[i] = slot; }
    writeSlot(slot, src[i]!);
    outArr[i] = slot;
  }
  outArr.length = count;
}

function mapViewList<TSrc, TDst>(
  src: readonly TSrc[], createSlot: () => TDst, writeSlot: (dst: TDst, item: TSrc) => void,
): TDst[] {
  const out = new Array<TDst>(src.length);
  for (let i = 0; i < src.length; i += 1) {
    const slot = createSlot();
    writeSlot(slot, src[i]!);
    out[i] = slot;
  }
  return out;
}

function syncBurnZoneViews(
  src: readonly ShowcaseBurnZone[],
  outArr: MutableView<BurnZoneSnapshot>[],
  pool: MutableView<BurnZoneSnapshot>[],
): void {
  let write = 0;
  for (let i = 0; i < src.length; i += 1) {
    const z = src[i]!;
    if (!isValidBurnZone(z)) continue;
    let slot = pool[write];
    if (slot === undefined) { slot = createBurnZoneSlot(); pool[write] = slot; }
    writeBurnZoneSnapshot(slot, z);
    outArr[write++] = slot;
  }
  outArr.length = write;
}

function mapBurnZoneViews(src: readonly ShowcaseBurnZone[]): MutableView<BurnZoneSnapshot>[] {
  const out: MutableView<BurnZoneSnapshot>[] = [];
  for (let i = 0; i < src.length; i += 1) {
    const z = src[i]!;
    if (!isValidBurnZone(z)) continue;
    const slot = createBurnZoneSlot();
    writeBurnZoneSnapshot(slot, z);
    out.push(slot);
  }
  return out;
}

/** Allocates a reusable zero-GC scratch container with pre-allocated element pools for `fillRenderState()`. */
export function createTurretShowcaseRenderScratch(): TurretShowcaseRenderScratch {
  const scratch: TurretShowcaseRenderScratch = {
    open: false, mode: 'preview', turretDef: null,
    aimAngle: -Math.PI * 0.5, recoilPx: 0, heatRatio: 0, muzzleFlashAlpha: 0, elapsedMs: 0,
    dummies: [], projectiles: [], burnZones: [], rings: [], sparks: [], hitPopups: [],
    statBars: EMPTY_FROZEN_LIST, deliveryBadgeText: '',
  };
  RENDER_SCRATCH_POOLS.set(scratch, createScratchPools());
  return scratch;
}

/**
 * Pure, deterministic miniature Firing Range simulation for the Armory Turret Showcase.
 * Framework-free with zero engine or browser dependencies; projectile and burn-zone
 * snapshots plug directly into `drawTurretBarrelProfile`, `drawDeliveryProjectile`, and `drawBurnZone`.
 */
export class TurretShowcaseController {
  private openState = false;
  private mode: ShowcaseMode = 'preview';
  private turretId: TurretId | null = null;
  private turretDef: TurretDef | null = null;
  private effectiveDamage = 0;
  private effectiveCoolPerSec = 0;
  private effectiveBurnDps = 0;
  private statBars: readonly TurretStatBar[] = EMPTY_FROZEN_LIST;
  private deliveryBadgeText = '';

  private aimAngle = -Math.PI * 0.5;
  private manualAimAngle = -Math.PI * 0.5;
  private manualAimRemainingMs = 0;
  private manualTargetX = SHOWCASE_TURRET_X;
  private manualTargetY = 334;
  private autoAimX = SHOWCASE_TURRET_X;
  private autoAimY = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h * 0.4;

  private recoilPx = 0;
  private heatRatio = 0;
  private venting = false;
  private muzzleFlashAlpha = 0;
  private muzzleBrightCooldownMs = 0;
  private hitBrightCooldownFloorMs = 0;
  private ringBrightCooldownMs = 0;
  private hitBrightBurstThisStep = false;
  private brightOnsetThisStep = false;
  private knockedDummyThisStep = false;
  private brightClockMs = 0;
  private readonly brightOnsetTimesMs = new Float64Array(SHOWCASE_MAX_BRIGHT_PER_SPAN).fill(
    SHOWCASE_BRIGHT_ONSET_INIT_MS,
  );
  private elapsedMs = 0;
  private fireCooldownMs = INITIAL_FIRE_COOLDOWN_MS;
  private burnTickAccumMs = 0;

  private shotSequence = 0;
  private sparkSeed = 1;
  private nextBladeFlankSign: 1 | -1 = 1;
  private spawnSeq = 0;

  private readonly dummies: ShowcaseDummy[] = [];
  private readonly projectiles: ShowcaseProjectile[] = [];
  private readonly projectileFreePool: ShowcaseProjectile[] = prefillPool(MAX_PROJECTILES, createInternalProjectileSlot);
  private readonly burnZones: ShowcaseBurnZone[] = [];
  private readonly burnZoneFreePool: ShowcaseBurnZone[] = prefillPool(MAX_BURN_ZONES, createInternalBurnZoneSlot);
  private readonly rings: ShowcaseRing[] = [];
  private readonly ringFreePool: ShowcaseRing[] = prefillPool(MAX_RINGS, createInternalRingSlot);
  private readonly sparks: ShowcaseSpark[] = [];
  private readonly sparkFreePool: ShowcaseSpark[] = prefillPool(MAX_SPARKS, createInternalSparkSlot);
  private readonly hitPopups: ShowcaseHitPopup[] = [];
  private readonly hitPopupFreePool: ShowcaseHitPopup[] = prefillPool(SHOWCASE_MAX_HIT_POPUPS, createInternalHitPopupSlot);
  private readonly liveDummyBarBounds = new Float64Array(MAX_CACHED_DUMMY_OBSTACLES * 4);
  private liveBarCount = 0;
  private readonly segmentHitsScratch: SegmentHitSlot[] = [];
  private readonly segmentHitPool: SegmentHitSlot[] = prefillPool(4, createSegmentHitSlot);
  private readonly stepCuesScratch: ShowcaseAudioCue[] = [];
  private readonly fireCuePool: MutableFireCue[] = prefillPool(4, createFireCueSlot);
  private readonly hitCuePool: MutableHitCue[] = prefillPool(32, createHitCueSlot);
  private readonly mortarCuePool: MutableMortarCue[] = prefillPool(4, createMortarCueSlot);
  private readonly bladeCuePool: MutableBladeCue[] = prefillPool(8, createBladeCueSlot);
  private fireCueCursor = 0;
  private hitCueCursor = 0;
  private mortarCueCursor = 0;
  private bladeCueCursor = 0;

  private resetState(): void {
    this.openState = false;
    this.mode = 'preview';
    this.turretId = null;
    this.turretDef = null;
    this.effectiveDamage = 0;
    this.effectiveCoolPerSec = 0;
    this.effectiveBurnDps = 0;
    this.statBars = EMPTY_FROZEN_LIST;
    this.deliveryBadgeText = '';
    this.aimAngle = this.manualAimAngle = -Math.PI * 0.5;
    this.manualAimRemainingMs = 0;
    this.manualTargetX = SHOWCASE_TURRET_X;
    this.manualTargetY = 334;
    this.autoAimX = SHOWCASE_TURRET_X;
    this.autoAimY = SHOWCASE_LANE_RECT.y + SHOWCASE_LANE_RECT.h * 0.4;
    this.recoilPx = this.heatRatio = this.muzzleFlashAlpha = this.elapsedMs = this.burnTickAccumMs = 0;
    this.venting = false;
    this.hitBrightBurstThisStep = false;
    this.brightOnsetThisStep = false;
    this.knockedDummyThisStep = false;
    this.fireCooldownMs = INITIAL_FIRE_COOLDOWN_MS;
    this.shotSequence = 0;
    this.sparkSeed = 1;
    this.nextBladeFlankSign = 1;
    this.spawnSeq = 0;
    this.sanitizeShowcaseBrightClock();
    this.muzzleBrightCooldownMs = sanitizeShowcaseCooldownMs(this.muzzleBrightCooldownMs);
    this.hitBrightCooldownFloorMs = sanitizeShowcaseCooldownMs(this.hitBrightCooldownFloorMs);
    this.ringBrightCooldownMs = sanitizeShowcaseCooldownMs(this.ringBrightCooldownMs);
    for (let i = 0; i < this.dummies.length; i += 1) {
      const dummyCooldown = sanitizeShowcaseCooldownMs(this.dummies[i]!.hitBrightCooldownMs);
      if (dummyCooldown > this.hitBrightCooldownFloorMs) {
        this.hitBrightCooldownFloorMs = dummyCooldown;
      }
    }
    this.dummies.length = 0;
    for (let i = 0; i < this.projectiles.length; i += 1) {
      const p = this.projectiles[i]!;
      p.hitIds.length = 0;
      p.hasReturnArc = false;
      this.projectileFreePool.push(p);
    }
    this.projectiles.length = 0;
    for (let i = 0; i < this.burnZones.length; i += 1) this.burnZoneFreePool.push(this.burnZones[i]!);
    this.burnZones.length = 0;
    for (let i = 0; i < this.rings.length; i += 1) this.ringFreePool.push(this.rings[i]!);
    this.rings.length = 0;
    for (let i = 0; i < this.sparks.length; i += 1) this.sparkFreePool.push(this.sparks[i]!);
    this.sparks.length = 0;
    for (let i = 0; i < this.hitPopups.length; i += 1) this.hitPopupFreePool.push(this.hitPopups[i]!);
    this.hitPopups.length = 0;
    this.liveBarCount = 0;
    for (let i = 0; i < this.segmentHitPool.length; i += 1) this.segmentHitPool[i]!.dummy = null;
    this.segmentHitsScratch.length = 0;
    this.stepCuesScratch.length = 0;
    this.fireCueCursor = this.hitCueCursor = this.mortarCueCursor = this.bladeCueCursor = 0;
  }

  public open(turretId: TurretId, mode: ShowcaseMode, bonuses?: TurretSpecBonuses): void {
    this.resetState();
    const def = hasOwn(TURRET_BY_ID, turretId) ? TURRET_BY_ID[turretId] : undefined;
    if (!def) return;

    const damageBonusRatio = sanitizeBonusRatio(bonuses?.damageBonusRatio);
    const coolRateBonusRatio = sanitizeBonusRatio(bonuses?.coolRateBonusRatio);

    this.openState = true;
    this.mode = mode === 'unlock' ? 'unlock' : 'preview';
    this.turretId = def.id;
    this.turretDef = def;
    this.effectiveDamage = scaleStatWithBonus(def.stats.damage, damageBonusRatio);
    this.effectiveCoolPerSec = scaleStatWithBonus(def.stats.coolPerSec, coolRateBonusRatio);
    this.effectiveBurnDps =
      def.stats.burnDps > 0 ? scaleStatWithBonus(def.stats.burnDps, damageBonusRatio) : 14;
    this.statBars = computeTurretStatBars(def, {
      damageBonusRatio,
      coolRateBonusRatio,
    });
    this.deliveryBadgeText = getDeliveryBadgeText(def.delivery);

    const blueprints = hasOwn(DUMMY_FORMATIONS, def.delivery)
      ? DUMMY_FORMATIONS[def.delivery]
      : DUMMY_FORMATIONS.rapid_stream;
    for (let i = 0; i < blueprints.length; i += 1) {
      const bp = blueprints[i]!;
      const maxShield = bp.maxShield ?? 0;
      const dummy: ShowcaseDummy = {
        id: i + 1,
        anchorX: bp.x, anchorY: bp.y, x: bp.x, y: bp.y,
        radius: bp.radius ?? 15,
        hp: bp.maxHp, maxHp: bp.maxHp,
        shield: maxShield, maxShield,
        shieldDamageReduction: bp.shieldDamageReduction ?? 0,
        flashAlpha: 0, hitBrightCooldownMs: this.hitBrightCooldownFloorMs, alive: true, respawnMs: 0,
      };
      clampDummyPosition(dummy);
      this.dummies.push(dummy);
    }
  }

  /**
   * Synchronizes permanent meta bonuses (`barrel_calibration`, `cooling_manifold`) into an already-open
   * Showcase without resetting firing-range dummies, projectiles, or elapsed time.
   * Returns `true` iff effective damage, cooling, or burn DPS changed (0 allocs on no-op).
   */
  public syncMetaBonuses(bonuses?: TurretSpecBonuses): boolean {
    if (!this.openState || this.turretDef === null) {
      return false;
    }
    const def = this.turretDef;
    const damageBonusRatio = sanitizeBonusRatio(bonuses?.damageBonusRatio);
    const coolRateBonusRatio = sanitizeBonusRatio(bonuses?.coolRateBonusRatio);
    const nextDamage = scaleStatWithBonus(def.stats.damage, damageBonusRatio);
    const nextCool = scaleStatWithBonus(def.stats.coolPerSec, coolRateBonusRatio);
    const nextBurn =
      def.stats.burnDps > 0 ? scaleStatWithBonus(def.stats.burnDps, damageBonusRatio) : 14;
    if (
      nextDamage === this.effectiveDamage &&
      nextCool === this.effectiveCoolPerSec &&
      nextBurn === this.effectiveBurnDps
    ) {
      return false;
    }
    this.effectiveDamage = nextDamage;
    this.effectiveCoolPerSec = nextCool;
    this.effectiveBurnDps = nextBurn;
    this.statBars = computeTurretStatBars(def, {
      damageBonusRatio,
      coolRateBonusRatio,
    });
    return true;
  }

  public close(): void { this.resetState(); }
  public isOpen(): boolean { return this.openState; }
  public getTurretId(): TurretId | null { return this.turretId; }
  public getMode(): ShowcaseMode { return this.mode; }
  public getTurretDef(): TurretDef | null { return this.turretDef; }
  public getStatBars(): readonly TurretStatBar[] { return this.statBars; }
  public clearManualAim(): void { this.manualAimRemainingMs = 0; }

  public setManualAim(x: number, y: number): void {
    if (!this.openState || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const safeAimY = Math.min(y, MANUAL_AIM_MAX_Y);
    const clampedAngle = resolveAimAngleFromPointer(x, safeAimY);
    this.manualAimAngle = this.aimAngle = clampedAngle;
    this.manualAimRemainingMs = SHOWCASE_MANUAL_AIM_HOLD_MS;

    const minX = LANE_LEFT + 28;
    const maxX = LANE_RIGHT - 28;
    const minY = LANE_TOP + 28;
    const maxY = SHOWCASE_TURRET_Y - 64;
    if (y <= maxY) {
      this.manualTargetX = clamp(x, minX, maxX);
      this.manualTargetY = clamp(y, minY, maxY);
    } else {
      this.manualTargetX = clamp(SHOWCASE_TURRET_X + Math.cos(clampedAngle) * 175, minX, maxX);
      this.manualTargetY = clamp(SHOWCASE_TURRET_Y + Math.sin(clampedAngle) * 175, minY, maxY);
    }
  }

  private lockShowcaseBrightCooldowns(): void {
    this.muzzleBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
    this.hitBrightCooldownFloorMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
    this.ringBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
    this.hitBrightBurstThisStep = false;
    this.brightOnsetThisStep = false;
  }

  private failClosedResetShowcaseBrightClock(): void {
    this.brightClockMs = 0;
    const times = this.brightOnsetTimesMs;
    for (let i = 0; i < times.length; i += 1) {
      times[i] = 0;
    }
    this.lockShowcaseBrightCooldowns();
  }

  private rebaseShowcaseBrightClock(): void {
    const offset = this.brightClockMs - SHOWCASE_BRIGHT_CLOCK_REBASE_BASE_MS;
    this.brightClockMs = SHOWCASE_BRIGHT_CLOCK_REBASE_BASE_MS;
    const times = this.brightOnsetTimesMs;
    for (let i = 0; i < times.length; i += 1) {
      const t = times[i]!;
      if (t > SHOWCASE_BRIGHT_ONSET_INIT_MS) {
        const shifted = t - offset;
        times[i] =
          shifted <= SHOWCASE_BRIGHT_ONSET_INIT_MS
            ? SHOWCASE_BRIGHT_ONSET_INIT_MS
            : shifted === 0
              ? 0
              : shifted;
      }
    }
  }

  private sanitizeShowcaseBrightClock(): boolean {
    const times = this.brightOnsetTimesMs;
    if (
      !Number.isFinite(this.brightClockMs) ||
      this.brightClockMs < 0 ||
      this.brightClockMs > MAX_SAFE_BRIGHT_CLOCK_MS
    ) {
      this.failClosedResetShowcaseBrightClock();
      return true;
    }
    if (this.brightClockMs === 0) {
      this.brightClockMs = 0;
    }
    const now = this.brightClockMs;
    let onsetCorrupted = false;
    for (let i = 0; i < times.length; i += 1) {
      const t = times[i]!;
      if (!Number.isFinite(t) || t > now || t < SHOWCASE_BRIGHT_ONSET_INIT_MS) {
        onsetCorrupted = true;
        break;
      }
      if (t === 0) {
        times[i] = 0;
      }
    }
    if (onsetCorrupted) {
      for (let i = 0; i < times.length; i += 1) {
        times[i] = now;
      }
      this.lockShowcaseBrightCooldowns();
      return true;
    }
    return false;
  }

  private decayControllerBrightCooldowns(clampedDtMs: number): void {
    if (this.sanitizeShowcaseBrightClock()) {
      return;
    }
    const next = this.brightClockMs + clampedDtMs;
    if (!Number.isFinite(next) || next > MAX_SAFE_BRIGHT_CLOCK_MS) {
      this.failClosedResetShowcaseBrightClock();
      return;
    }
    this.brightClockMs = next === 0 ? 0 : next;
    if (this.brightClockMs >= SHOWCASE_BRIGHT_CLOCK_REBASE_MS) {
      this.rebaseShowcaseBrightClock();
    }
    this.muzzleBrightCooldownMs = decayShowcaseCooldownMs(this.muzzleBrightCooldownMs, clampedDtMs);
    this.hitBrightCooldownFloorMs = decayShowcaseCooldownMs(this.hitBrightCooldownFloorMs, clampedDtMs);
    this.ringBrightCooldownMs = decayShowcaseCooldownMs(this.ringBrightCooldownMs, clampedDtMs);
  }

  private canOpenShowcaseBrightOnset(): boolean {
    this.sanitizeShowcaseBrightClock();
    const times = this.brightOnsetTimesMs;
    const now = this.brightClockMs;
    const spanMs = SHOWCASE_BRIGHT_SPAN_MS + SHOWCASE_BRIGHT_SPAN_EPS_MS;
    let recent = 0;
    for (let i = 0; i < times.length; i += 1) {
      if (now - times[i]! <= spanMs) {
        recent += 1;
      }
    }
    return recent < SHOWCASE_MAX_BRIGHT_PER_SPAN;
  }

  private recordShowcaseBrightOnset(): void {
    this.sanitizeShowcaseBrightClock();
    const times = this.brightOnsetTimesMs;
    let oldestIdx = 0;
    let oldestTime = times[0]!;
    for (let i = 1; i < times.length; i += 1) {
      const t = times[i]!;
      if (t < oldestTime) {
        oldestTime = t;
        oldestIdx = i;
      }
    }
    times[oldestIdx] = this.brightClockMs;
  }

  /**
   * Decays controller-level WCAG 2.1 SC 2.3.1 (< 3 Hz) bright-flash cooldowns using wall-safe dtMs
   * while closed so reopening after >= 350ms wall time fires full-bright while rapid close/reopen stays clamped.
   * No-op while Showcase is open (where `stepInto()` already owns cooldown decay).
   */
  public decayBrightCooldowns(dtMs: number): void {
    if (this.openState) return;
    const safeDtMs = sanitizeCooldownDtMs(dtMs);
    if (safeDtMs <= 0) {
      this.sanitizeShowcaseBrightClock();
      return;
    }
    this.decayControllerBrightCooldowns(Math.min(MAX_STEP_DT_MS, safeDtMs));
  }

  private sanitizeShowcaseTimers(): void {
    this.elapsedMs = sanitizeShowcaseScalarTimerMs(this.elapsedMs, MAX_SHOWCASE_ELAPSED_MS);
    this.fireCooldownMs = sanitizeShowcaseScalarTimerMs(
      this.fireCooldownMs,
      MAX_SHOWCASE_FIRE_COOLDOWN_MS,
    );
    this.manualAimRemainingMs = sanitizeShowcaseScalarTimerMs(
      this.manualAimRemainingMs,
      SHOWCASE_MANUAL_AIM_HOLD_MS,
    );
    this.burnTickAccumMs = sanitizeShowcaseScalarTimerMs(
      this.burnTickAccumMs,
      MAX_BURN_TICK_ACCUM_MS,
    );
    this.muzzleFlashAlpha = clamp01(this.muzzleFlashAlpha);
    this.recoilPx = clamp(this.recoilPx, 0, MAX_RECOIL_PX);
    for (let i = 0; i < this.dummies.length; i += 1) {
      const dummy = this.dummies[i]!;
      dummy.flashAlpha = clamp01(dummy.flashAlpha);
      dummy.respawnMs = clamp(dummy.respawnMs, 0, SHOWCASE_DUMMY_RESPAWN_MS);
    }
  }

  public stepInto(dtMs: number, outCues: ShowcaseAudioCue[]): readonly ShowcaseAudioCue[] {
    outCues.length = 0;
    this.fireCueCursor = this.hitCueCursor = this.mortarCueCursor = this.bladeCueCursor = 0;
    this.hitBrightBurstThisStep = false;
    this.brightOnsetThisStep = false;
    this.knockedDummyThisStep = false;
    const safeDtMs = sanitizeCooldownDtMs(dtMs);
    if (safeDtMs <= 0) {
      this.sanitizeShowcaseBrightClock();
      this.sanitizeShowcaseTimers();
      this.stepRings(0);
      this.stepSparks(0, 0);
      this.stepHitPopups(0, 0);
      this.stepBurnZones(0, outCues);
      this.stepProjectiles(0, 0, outCues);
      return outCues;
    }
    if (!this.openState || this.turretDef === null) {
      this.decayBrightCooldowns(safeDtMs);
      return outCues;
    }

    const clampedDtMs = Math.min(MAX_STEP_DT_MS, safeDtMs);
    const dtSec = clampedDtMs * 0.001;
    const def = this.turretDef;
    this.sanitizeShowcaseTimers();
    const nextElapsedMs = this.elapsedMs + clampedDtMs;
    this.elapsedMs = nextElapsedMs > MAX_SHOWCASE_ELAPSED_MS ? 0 : nextElapsedMs;

    this.recoilPx = Math.max(0, this.recoilPx - this.recoilPx * Math.min(1, dtSec * 14) - dtSec * 12);
    this.muzzleFlashAlpha = Math.max(0, this.muzzleFlashAlpha - dtSec * 11);
    this.decayControllerBrightCooldowns(clampedDtMs);
    if (this.venting) {
      this.heatRatio = clamp(this.heatRatio - HEAT_VENT_COOL_PER_SEC * dtSec, 0, 0.88);
      if (this.heatRatio <= HEAT_VENT_RESUME_THRESHOLD) this.venting = false;
    } else {
      this.heatRatio = clamp(this.heatRatio - (this.effectiveCoolPerSec / 100) * 0.55 * dtSec, 0, 0.88);
    }

    this.stepRings(clampedDtMs);
    this.stepSparks(clampedDtMs, dtSec);
    this.stepHitPopups(clampedDtMs, dtSec);
    this.stepDummies(clampedDtMs, dtSec);
    this.stepBurnZones(clampedDtMs, outCues);
    this.stepProjectiles(clampedDtMs, dtSec, outCues);
    if (this.knockedDummyThisStep && this.hitPopups.length > 0) {
      this.reconcileFreshHitPopups();
    }
    this.stepAim(def, clampedDtMs, dtSec);

    this.fireCooldownMs = sanitizeShowcaseScalarTimerMs(
      this.fireCooldownMs,
      MAX_SHOWCASE_FIRE_COOLDOWN_MS,
    );
    if (this.venting) {
      this.fireCooldownMs = Math.max(0, this.fireCooldownMs - clampedDtMs);
    } else {
      this.fireCooldownMs -= clampedDtMs;
      if (this.fireCooldownMs <= 0) {
        this.fireShot(def, outCues);
        const baseIntervalMs = 1000 / clamp(finiteNonNeg(def.stats.fireRate), 0.5, SHOWCASE_MAX_FIRE_RATE);
        this.fireCooldownMs = Math.max(0, this.fireCooldownMs + baseIntervalMs);
      }
    }

    return outCues;
  }

  public step(dtMs: number): readonly ShowcaseAudioCue[] {
    this.stepInto(dtMs, this.stepCuesScratch);
    const count = this.stepCuesScratch.length;
    if (count === 0) return EMPTY_FROZEN_LIST;
    const result = new Array<ShowcaseAudioCue>(count);
    for (let i = 0; i < count; i += 1) {
      result[i] = cloneAudioCue(this.stepCuesScratch[i]!);
    }
    this.stepCuesScratch.length = 0;
    return result;
  }

  public fillRenderState(out: TurretShowcaseRenderScratch): TurretShowcaseRenderState {
    if (!this.openState || this.turretDef === null) {
      out.open = false; out.mode = 'preview'; out.turretDef = null;
      out.aimAngle = -Math.PI * 0.5;
      out.recoilPx = out.heatRatio = out.muzzleFlashAlpha = out.elapsedMs = 0;
      out.dummies.length = out.projectiles.length = out.burnZones.length = 0;
      out.rings.length = out.sparks.length = out.hitPopups.length = 0;
      out.statBars = EMPTY_FROZEN_LIST; out.deliveryBadgeText = '';
      return out;
    }

    let pools = RENDER_SCRATCH_POOLS.get(out);
    if (pools === undefined) { pools = createScratchPools(); RENDER_SCRATCH_POOLS.set(out, pools); }

    out.open = true; out.mode = this.mode; out.turretDef = this.turretDef;
    out.aimAngle = this.aimAngle; out.recoilPx = clamp(this.recoilPx, 0, MAX_RECOIL_PX); out.heatRatio = this.heatRatio;
    out.muzzleFlashAlpha = clamp01(this.muzzleFlashAlpha);
    out.elapsedMs = sanitizeShowcaseScalarTimerMs(this.elapsedMs, MAX_SHOWCASE_ELAPSED_MS);
    syncViewList(this.dummies, out.dummies, pools.dummies, createDummySlot, writeDummyView);
    syncViewList(this.projectiles, out.projectiles, pools.projectiles, createProjectileSlot, writeProjectileSnapshot);
    syncBurnZoneViews(this.burnZones, out.burnZones, pools.burnZones);
    syncViewList(this.rings, out.rings, pools.rings, createRingSlot, writeRingView);
    syncViewList(this.sparks, out.sparks, pools.sparks, createSparkSlot, writeSparkView);
    syncViewList(this.hitPopups, out.hitPopups, pools.hitPopups, createHitPopupSlot, writeHitPopupView);
    out.statBars = this.statBars; out.deliveryBadgeText = this.deliveryBadgeText;
    return out;
  }

  public getRenderState(): TurretShowcaseRenderState {
    if (!this.openState || this.turretDef === null) return CLOSED_RENDER_STATE;

    return {
      open: true, mode: this.mode, turretDef: this.turretDef,
      aimAngle: this.aimAngle, recoilPx: clamp(this.recoilPx, 0, MAX_RECOIL_PX), heatRatio: this.heatRatio,
      muzzleFlashAlpha: clamp01(this.muzzleFlashAlpha),
      elapsedMs: sanitizeShowcaseScalarTimerMs(this.elapsedMs, MAX_SHOWCASE_ELAPSED_MS),
      dummies: mapViewList(this.dummies, createDummySlot, writeDummyView),
      projectiles: mapViewList(this.projectiles, createProjectileSlot, writeProjectileSnapshot),
      burnZones: mapBurnZoneViews(this.burnZones),
      rings: mapViewList(this.rings, createRingSlot, writeRingView),
      sparks: mapViewList(this.sparks, createSparkSlot, writeSparkView),
      hitPopups: mapViewList(this.hitPopups, createHitPopupSlot, writeHitPopupView),
      statBars: this.statBars, deliveryBadgeText: this.deliveryBadgeText,
    };
  }

  private stepAim(def: TurretDef, dtMs: number, dtSec: number): void {
    this.manualAimRemainingMs = sanitizeShowcaseScalarTimerMs(
      this.manualAimRemainingMs,
      SHOWCASE_MANUAL_AIM_HOLD_MS,
    );
    if (this.manualAimRemainingMs > 0) {
      this.manualAimRemainingMs = Math.max(0, this.manualAimRemainingMs - dtMs);
      this.aimAngle = this.manualAimAngle;
      return;
    }
    this.updateAutoAimPoint(def);
    const desired = resolveAimAngleFromPointer(this.autoAimX, this.autoAimY);
    const maxTurn = 4.2 * dtSec;
    const diff = desired - this.aimAngle;
    this.aimAngle = clamp(
      Math.abs(diff) <= maxTurn ? desired : this.aimAngle + Math.sign(diff) * maxTurn,
      SHOWCASE_AIM_MIN_ANGLE,
      SHOWCASE_AIM_MAX_ANGLE,
    );
  }

  private setAutoAim(x: number, y: number): void { this.autoAimX = x; this.autoAimY = y; }

  private updateAutoAimPoint(def: TurretDef): void {
    const tSec = this.elapsedMs * 0.001;
    switch (def.delivery) {
      case 'pierce_slug':
      case 'escalating_lance': {
        const centerAlive =
          (this.dummies[0]?.alive ?? false) || (this.dummies[1]?.alive ?? false) || (this.dummies[2]?.alive ?? false);
        if (this.elapsedMs % 3800 < 2650 && centerAlive) { this.setAutoAim(SHOWCASE_TURRET_X, 344); return; }
        const flank = this.dummies[3];
        if (flank && flank.alive) this.setAutoAim(flank.x, flank.y);
        else this.setAutoAim(SHOWCASE_TURRET_X, 344);
        return;
      }
      case 'breach_scatter':
        this.setAutoAim(SHOWCASE_TURRET_X + Math.sin(tSec * 1.35) * 34, 352); return;
      case 'delayed_mortar':
        this.setAutoAim(SHOWCASE_TURRET_X + Math.sin(tSec * 0.9) * 14, 334 + Math.cos(tSec * 0.7) * 8); return;
      case 'returning_blade':
        this.setAutoAim(SHOWCASE_TURRET_X + Math.sin(tSec * 0.8) * 6, 268); return;
      case 'rapid_stream':
      default: {
        const preferred = this.dummies[RAPID_STREAM_TOUR[Math.floor(this.elapsedMs / 520) % RAPID_STREAM_TOUR.length]!];
        if (preferred && preferred.alive) { this.setAutoAim(preferred.x, preferred.y); return; }
        let bestAlive: ShowcaseDummy | null = null;
        let bestDist = Infinity;
        const refX = preferred ? preferred.anchorX : SHOWCASE_TURRET_X;
        for (let i = 0; i < this.dummies.length; i += 1) {
          const d = this.dummies[i]!;
          if (!d.alive) continue;
          const dist = Math.abs(d.x - refX);
          if (dist < bestDist) { bestDist = dist; bestAlive = d; }
        }
        if (bestAlive) this.setAutoAim(bestAlive.x, bestAlive.y);
        else this.setAutoAim(refX, 334);
      }
    }
  }

  private emitFireCue(cues: ShowcaseAudioCue[], turretId: TurretId, delivery: TurretDelivery, heatRatio: number): void {
    const idx = this.fireCueCursor++;
    let slot = this.fireCuePool[idx];
    if (slot === undefined) { slot = createFireCueSlot(); this.fireCuePool[idx] = slot; }
    slot.turretId = turretId;
    slot.delivery = delivery;
    slot.heatRatio = heatRatio;
    cues.push(slot);
  }

  private emitHitCue(
    cues: ShowcaseAudioCue[], damage: number, isCrit: boolean, armorMitigated: boolean, piercedCount: number, isBurn: boolean,
  ): void {
    const idx = this.hitCueCursor++;
    let slot = this.hitCuePool[idx];
    if (slot === undefined) { slot = createHitCueSlot(); this.hitCuePool[idx] = slot; }
    slot.damage = damage;
    slot.isCrit = isCrit;
    slot.armorMitigated = armorMitigated;
    slot.piercedCount = piercedCount;
    slot.isBurn = isBurn;
    cues.push(slot);
  }

  private emitMortarDetonateCue(cues: ShowcaseAudioCue[], radius: number): void {
    const idx = this.mortarCueCursor++;
    let slot = this.mortarCuePool[idx];
    if (slot === undefined) { slot = createMortarCueSlot(); this.mortarCuePool[idx] = slot; }
    slot.radius = radius;
    cues.push(slot);
  }

  private emitBladePhaseCue(cues: ShowcaseAudioCue[], phase: 'hover' | 'return'): void {
    const idx = this.bladeCueCursor++;
    let slot = this.bladeCuePool[idx];
    if (slot === undefined) { slot = createBladeCueSlot(); this.bladeCuePool[idx] = slot; }
    slot.phase = phase;
    cues.push(slot);
  }

  private acquireProjectileSlot(
    def: TurretDef, delivery: TurretDelivery, muzzleX: number, muzzleY: number, physics: DeliveryPhysics, inRedline: boolean,
  ): ShowcaseProjectile {
    let slot: ShowcaseProjectile;
    if (this.projectiles.length < MAX_PROJECTILES) {
      slot = this.projectileFreePool.pop() ?? createInternalProjectileSlot();
      this.projectiles.push(slot);
    } else {
      let oldestIdx = 0;
      let oldestValid = isValidProjectileSlot(this.projectiles[0]!);
      let oldestOrder = finiteOrderOrNegInf(this.projectiles[0]!.spawnOrder);
      for (let i = 1; i < this.projectiles.length; i += 1) {
        const p = this.projectiles[i]!;
        const valid = isValidProjectileSlot(p);
        const order = finiteOrderOrNegInf(p.spawnOrder);
        if ((!valid && oldestValid) || (valid === oldestValid && order < oldestOrder)) {
          oldestValid = valid;
          oldestOrder = order;
          oldestIdx = i;
        }
      }
      slot = this.projectiles[oldestIdx]!;
    }
    slot.delivery = delivery;
    slot.weaponId = def.id;
    slot.x = muzzleX;
    slot.y = muzzleY;
    slot.prevX = muzzleX;
    slot.prevY = muzzleY;
    slot.vx = 0;
    slot.vy = 0;
    slot.radius = physics.radius;
    slot.baseDamage = this.effectiveDamage;
    slot.armorShred = def.stats.armorShred;
    slot.knockbackPx = physics.knockbackPx;
    slot.inRedline = inRedline;
    slot.ageMs = 0;
    slot.maxAgeMs = 1800;
    slot.spawnOrder = ++this.spawnSeq;
    slot.pierceLeft = 0;
    slot.piercedCount = 0;
    slot.hitIds.length = 0;
    slot.pierceDamageRamp = 0;
    slot.pierceArmorShredRamp = 0;
    slot.originX = muzzleX;
    slot.originY = muzzleY;
    slot.targetX = muzzleX;
    slot.targetY = muzzleY;
    slot.blastRadius = 0;
    slot.fuseDurationMs = 1;
    slot.fuseProgress = 0;
    slot.burnDps = 0;
    slot.maxPierceLeft = 0;
    slot.bladePhase = 'outbound';
    slot.hoverRemainingMs = 0;
    slot.hasReturnArc = false;
    slot.returnDamageMult = 1;
    slot.returnFlankSign = 1;
    return slot;
  }

  private fireShot(def: TurretDef, cues: ShowcaseAudioCue[]): void {
    this.shotSequence += 1;
    const delivery = def.delivery;
    const recoilImpulse = getTurretFeelProfile(delivery).recoilImpulsePx;
    this.recoilPx = Math.min(MAX_RECOIL_PX, Math.max(clamp(this.recoilPx, 0, MAX_RECOIL_PX) * 0.45, recoilImpulse));
    this.sanitizeShowcaseBrightClock();
    this.muzzleBrightCooldownMs = sanitizeShowcaseCooldownMs(this.muzzleBrightCooldownMs);
    if (
      this.muzzleBrightCooldownMs <= 0 &&
      (this.brightOnsetThisStep || this.canOpenShowcaseBrightOnset())
    ) {
      this.muzzleFlashAlpha = 1;
      this.muzzleBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
      if (!this.brightOnsetThisStep) {
        this.brightOnsetThisStep = true;
        this.recordShowcaseBrightOnset();
      }
    } else {
      this.muzzleFlashAlpha = Math.max(clamp01(this.muzzleFlashAlpha), SHOWCASE_MUZZLE_COOLDOWN_FLASH_ALPHA);
    }

    this.heatRatio = clamp(this.heatRatio + (finiteNonNeg(def.stats.heatPerShot) / 100) * 1.35, 0, 0.88);
    const inRedline = this.heatRatio >= 0.7;
    if (this.heatRatio >= HEAT_PEAK_VENT_THRESHOLD) this.venting = true;
    this.emitFireCue(cues, def.id, delivery, this.heatRatio);

    const muzzleX = SHOWCASE_TURRET_X + Math.cos(this.aimAngle) * MUZZLE_OFFSET_PX;
    const muzzleY = SHOWCASE_TURRET_Y + Math.sin(this.aimAngle) * MUZZLE_OFFSET_PX;
    this.emitSparks(muzzleX, muzzleY, 3, this.aimAngle, 0.45, 95, COLOR_SPARK_WARM, 2.2, 160);
    const physics = getDeliveryPhysics(delivery);

    if (delivery === 'delayed_mortar') {
      let targetX: number;
      let targetY: number;
      if (this.manualAimRemainingMs > 0) {
        targetX = this.manualTargetX;
        targetY = this.manualTargetY;
      } else {
        this.updateAutoAimPoint(def);
        targetX = this.autoAimX;
        targetY = this.autoAimY;
      }
      const tx = clamp(targetX, LANE_LEFT + MORTAR_TARGET_MARGIN_PX, LANE_RIGHT - MORTAR_TARGET_MARGIN_PX);
      const ty = clamp(targetY, LANE_TOP + MORTAR_TARGET_MARGIN_PX, SHOWCASE_TURRET_Y - 76);
      const fuseSec = MORTAR_FUSE_MS * 0.001;
      const slot = this.acquireProjectileSlot(def, delivery, muzzleX, muzzleY, physics, inRedline);
      slot.vx = (tx - muzzleX) / fuseSec;
      slot.vy = (ty - muzzleY) / fuseSec;
      slot.targetX = tx;
      slot.targetY = ty;
      slot.blastRadius = MORTAR_BLAST_RADIUS_PX;
      slot.fuseDurationMs = MORTAR_FUSE_MS;
      slot.fuseProgress = 0;
      slot.burnDps = this.effectiveBurnDps;
      return;
    }

    if (delivery === 'returning_blade') {
      const dirX = Math.cos(this.aimAngle);
      const dirY = Math.sin(this.aimAngle);
      const desiredDist =
        this.manualAimRemainingMs > 0
          ? clamp(Math.hypot(this.manualTargetX - muzzleX, this.manualTargetY - muzzleY), 130, 224)
          : 218;
      const maxRayDist = computeRayDistToLaneInset(
        muzzleX, muzzleY, dirX, dirY, LANE_LEFT + 36, LANE_RIGHT - 36, LANE_TOP + 34,
      );
      const travelDist = Math.max(48, Math.min(desiredDist, maxRayDist));
      const apexX = clamp(muzzleX + dirX * travelDist, LANE_LEFT + 36, LANE_RIGHT - 36);
      const apexY = clamp(muzzleY + dirY * travelDist, LANE_TOP + 34, SHOWCASE_TURRET_Y - 32);
      const dx = apexX - muzzleX;
      const dy = apexY - muzzleY;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const preferredSign = this.nextBladeFlankSign;
      this.nextBladeFlankSign = preferredSign === 1 ? -1 : 1;
      const maxPierceLeft = Math.max(0, Math.trunc(def.stats.pierce) - 1);

      const slot = this.acquireProjectileSlot(def, delivery, muzzleX, muzzleY, physics, inRedline);
      slot.vx = (dx / dist) * physics.speed;
      slot.vy = (dy / dist) * physics.speed;
      slot.maxAgeMs = 3200;
      slot.pierceLeft = maxPierceLeft;
      slot.maxPierceLeft = maxPierceLeft;
      slot.targetX = apexX;
      slot.targetY = apexY;
      slot.bladePhase = 'outbound';
      slot.hoverRemainingMs = BLADE_HOVER_DURATION_MS;
      slot.returnDamageMult = def.stats.returnDamageMult > 0 ? def.stats.returnDamageMult : 1.34;
      slot.returnFlankSign = resolveBladeReturnFlankSign(apexX, apexY, preferredSign);
      return;
    }

    const count = Math.max(1, Math.trunc(def.stats.projectileCount));
    const pierceLeft = Math.max(0, Math.trunc(def.stats.pierce) - 1);
    const baseSpreadRad = finiteNonNeg(def.stats.spreadDeg) * DEG_TO_RAD;
    const heatSpreadRad = finiteNonNeg(def.stats.heatSpreadDeg) * this.heatRatio * 0.45 * DEG_TO_RAD;
    const pierceDamageRamp = finiteNonNeg(def.stats.pierceDamageRamp);
    const pierceArmorShredRamp = finiteNonNeg(def.stats.pierceArmorShredRamp);

    for (let i = 0; i < count; i += 1) {
      let angleOffset = 0;
      if (count > 1) angleOffset = (i / (count - 1) - 0.5) * (baseSpreadRad + heatSpreadRad * 0.35);
      else if (baseSpreadRad > 0 || heatSpreadRad > 0) {
        angleOffset = Math.sin((this.shotSequence + i) * GOLDEN_ANGLE) * (baseSpreadRad + heatSpreadRad) * 0.5;
      }
      const shotAngle = this.aimAngle + angleOffset;
      const slot = this.acquireProjectileSlot(def, delivery, muzzleX, muzzleY, physics, inRedline);
      slot.vx = Math.cos(shotAngle) * physics.speed;
      slot.vy = Math.sin(shotAngle) * physics.speed;
      slot.pierceDamageRamp = pierceDamageRamp;
      slot.pierceArmorShredRamp = pierceArmorShredRamp;
      slot.pierceLeft = pierceLeft;
    }
  }

  private stepDummies(dtMs: number, dtSec: number): void {
    const springFactor = Math.min(1, dtSec * 5.2);
    for (let i = 0; i < this.dummies.length; i += 1) {
      const dummy = this.dummies[i]!;
      dummy.flashAlpha = Math.max(0, clamp01(dummy.flashAlpha) - dtSec * 4.5);
      dummy.hitBrightCooldownMs = decayShowcaseCooldownMs(dummy.hitBrightCooldownMs, dtMs);
      if (!dummy.alive) {
        dummy.respawnMs = clamp(dummy.respawnMs, 0, SHOWCASE_DUMMY_RESPAWN_MS) - dtMs;
        if (dummy.respawnMs <= 0) {
          dummy.alive = true;
          dummy.respawnMs = 0;
          dummy.hp = dummy.maxHp;
          dummy.shield = dummy.maxShield;
          dummy.x = dummy.anchorX;
          dummy.y = dummy.anchorY;
          dummy.flashAlpha = SHOWCASE_HIT_COOLDOWN_FLASH_ALPHA;
          clampDummyPosition(dummy);
          this.knockedDummyThisStep = true;
        }
        continue;
      }
      dummy.x += (dummy.anchorX - dummy.x) * springFactor;
      dummy.y += (dummy.anchorY - dummy.y) * springFactor;
      clampDummyPosition(dummy);
    }
  }

  private stepProjectiles(dtMs: number, dtSec: number, cues: ShowcaseAudioCue[]): void {
    const active = dtMs > 0;
    let write = 0;
    for (let i = 0; i < this.projectiles.length; i += 1) {
      const p = this.projectiles[i]!;
      let keep = isValidShowcaseSlotTiming(p.ageMs, p.maxAgeMs);

      if (keep) {
        if (p.delivery === 'delayed_mortar') {
          keep =
            isValidShowcaseSlotTiming(p.ageMs, p.fuseDurationMs) &&
            Number.isFinite(p.originX) &&
            Number.isFinite(p.originY) &&
            Number.isFinite(p.targetX) &&
            Number.isFinite(p.targetY) &&
            Number.isFinite(p.blastRadius) &&
            p.blastRadius > 0;
          if (keep && active) {
            p.ageMs += dtMs;
            const progress = clampRatio01(p.ageMs / p.fuseDurationMs);
            p.fuseProgress = progress;
            p.x = p.originX + (p.targetX - p.originX) * progress;
            p.y = p.originY + (p.targetY - p.originY) * progress;
            if (p.ageMs >= p.fuseDurationMs || progress >= 1) {
              p.fuseProgress = 1;
              p.x = p.targetX;
              p.y = p.targetY;
              this.detonateMortar(p, cues);
              keep = false;
            } else {
              keep = isValidShowcaseSlotTiming(p.ageMs, p.maxAgeMs);
            }
          }
        } else if (p.delivery === 'returning_blade') {
          if (active) p.ageMs += dtMs;
          keep =
            this.stepReturningBlade(p, dtMs, dtSec, cues) &&
            isValidShowcaseSlotTiming(p.ageMs, p.maxAgeMs);
        } else {
          if (active) {
            p.ageMs += dtMs;
            p.prevX = p.x;
            p.prevY = p.y;
            p.x += p.vx * dtSec;
            p.y += p.vy * dtSec;
          }
          const consumed = active && this.resolveBallisticHits(p, cues);
          keep =
            !consumed &&
            isValidShowcaseSlotTiming(p.ageMs, p.maxAgeMs) &&
            p.x - p.radius >= LANE_LEFT &&
            p.x + p.radius <= LANE_RIGHT &&
            p.y - p.radius >= LANE_TOP &&
            p.y + p.radius <= LANE_BOTTOM;
        }
      }

      if (keep) {
        this.projectiles[write++] = p;
      } else {
        p.hitIds.length = 0;
        p.hasReturnArc = false;
        this.projectileFreePool.push(p);
      }
    }
    this.projectiles.length = write;
  }

  private stepReturningBlade(p: ShowcaseProjectile, dtMs: number, dtSec: number, cues: ShowcaseAudioCue[]): boolean {
    const active = dtMs > 0;
    if (active) {
      p.prevX = p.x;
      p.prevY = p.y;
    }

    if (p.bladePhase === 'outbound') {
      const toApexX = p.targetX - p.x;
      const toApexY = p.targetY - p.y;
      const dist = Math.hypot(toApexX, toApexY);
      if (!Number.isFinite(dist)) return false;
      if (!active) return true;
      const stepDist = DELIVERY_PHYSICS.returning_blade.speed * dtSec;
      const reachedApex = dist <= stepDist + 1e-4;
      if (reachedApex) { p.x = p.targetX; p.y = p.targetY; }
      else { p.x += (toApexX / dist) * stepDist; p.y += (toApexY / dist) * stepDist; }

      this.resolveBladeSweepHits(p, 1.0, false, cues);
      if (reachedApex) {
        p.bladePhase = 'hover';
        p.vx = p.vy = 0;
        p.hoverRemainingMs = BLADE_HOVER_DURATION_MS;
        this.pushRing(p.x, p.y, 8, 28, 0.72, COLOR_SPARK_HOT, 2.2, 240);
        this.emitBladePhaseCue(cues, 'hover');
      }
      return true;
    }

    if (p.bladePhase === 'hover') {
      if (
        !Number.isFinite(p.hoverRemainingMs) ||
        p.hoverRemainingMs <= 0 ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y)
      ) {
        return false;
      }
      if (!active) return true;
      p.hoverRemainingMs -= dtMs;
      this.resolveBladeSweepHits(p, 1.0, false, cues);
      if (p.hoverRemainingMs <= 0) {
        const chordX = SHOWCASE_TURRET_X - p.x;
        const chordY = BLADE_RETURN_Y - p.y;
        const length = Math.hypot(chordX, chordY);
        if (!Number.isFinite(length)) return false;
        const perpX = length > 1e-4 ? -chordY / length : 1;
        const perpY = length > 1e-4 ? chordX / length : 0;
        const durationMs = Math.max(260, (length / DELIVERY_PHYSICS.returning_blade.speed) * 1000);
        p.bladePhase = 'return';
        p.hitIds.length = 0;
        p.pierceLeft = p.maxPierceLeft;
        p.piercedCount = 0;
        const arc = p.returnArc;
        arc.chordX = chordX;
        arc.chordY = chordY;
        arc.length = length;
        arc.perpX = perpX;
        arc.perpY = perpY;
        arc.startX = p.x;
        arc.startY = p.y;
        arc.durationMs = durationMs;
        arc.progress = 0;
        p.hasReturnArc = true;
        const retSec = durationMs * 0.001;
        const arcOffset = 4 * p.returnFlankSign * BLADE_FLANK_ARC_PX;
        p.vx = (chordX + perpX * arcOffset) / retSec;
        p.vy = (chordY + perpY * arcOffset) / retSec;
        this.pushRing(p.x, p.y, 10, 32, 0.85, COLOR_SPARK_KILL, 2.6, 220);
        this.emitBladePhaseCue(cues, 'return');
      }
      return true;
    }

    if (!p.hasReturnArc) return false;
    const arc = p.returnArc;
    if (
      !Number.isFinite(arc.durationMs) ||
      arc.durationMs <= 0 ||
      !isValidShowcaseSlotTiming(arc.progress, 1)
    ) {
      return false;
    }
    if (!active) return true;
    const nextProgress = clampRatio01(arc.progress + dtMs / arc.durationMs);
    arc.progress = nextProgress;
    const arcScale = 4 * nextProgress * (1 - nextProgress) * p.returnFlankSign * BLADE_FLANK_ARC_PX;
    const nextX = clamp(arc.startX + arc.chordX * nextProgress + arc.perpX * arcScale, LANE_LEFT + 16, LANE_RIGHT - 16);
    const nextY = clamp(arc.startY + arc.chordY * nextProgress + arc.perpY * arcScale, LANE_TOP + 16, LANE_BOTTOM - 16);
    const invDt = dtSec > 1e-6 ? 1 / dtSec : 0;
    p.vx = (nextX - p.prevX) * invDt;
    p.vy = (nextY - p.prevY) * invDt;
    p.x = nextX;
    p.y = nextY;

    this.resolveBladeSweepHits(p, p.returnDamageMult, true, cues);
    return nextProgress < 1;
  }

  private resolveBladeSweepHits(
    p: ShowcaseProjectile, damageMult: number, isEmpoweredReturn: boolean, cues: ShowcaseAudioCue[],
  ): void {
    if (p.pierceLeft < 0) return;
    const hits = this.collectSegmentHits(p, p.bladePhase === 'return' ? p.radius + 6 : p.radius + 3);
    const speed = Math.hypot(p.vx, p.vy);
    const dirX = speed > 1e-3 ? p.vx / speed : 0;
    const dirY = speed > 1e-3 ? p.vy / speed : isEmpoweredReturn ? 1 : -1;

    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i]!;
      const dummy = hit.dummy;
      if (dummy === null || !dummy.alive) continue;
      p.hitIds.push(dummy.id);
      this.applyHitToDummy(
        dummy, p.baseDamage * damageMult, p.armorShred, hit.hitX, hit.hitY,
        dirX, dirY, p.knockbackPx, isEmpoweredReturn, p.piercedCount, false, cues,
      );
      if (p.pierceLeft > 0) { p.pierceLeft -= 1; p.piercedCount += 1; }
      else { p.pierceLeft = -1; break; }
    }
  }

  private resolveBallisticHits(p: ShowcaseProjectile, cues: ShowcaseAudioCue[]): boolean {
    const hits = this.collectSegmentHits(p, p.radius);
    if (hits.length === 0) return false;
    const speed = Math.hypot(p.vx, p.vy) || 1;
    const dirX = p.vx / speed;
    const dirY = p.vy / speed;

    for (let i = 0; i < hits.length; i += 1) {
      const hit = hits[i]!;
      const dummy = hit.dummy;
      if (dummy === null || !dummy.alive) continue;
      p.hitIds.push(dummy.id);
      const pierceIndex = p.piercedCount;
      const isEscalatedBackline = p.delivery === 'escalating_lance' && pierceIndex >= 2;
      this.applyHitToDummy(
        dummy,
        p.baseDamage * (1 + p.pierceDamageRamp * pierceIndex),
        clamp01(p.armorShred + p.pierceArmorShredRamp * pierceIndex),
        hit.hitX, hit.hitY, dirX, dirY, p.knockbackPx, isEscalatedBackline, pierceIndex, false, cues,
      );
      if (isEscalatedBackline) this.pushRing(hit.hitX, hit.hitY, 5, 26, 0.9, COLOR_SPARK_KILL, 2.4, 220);
      if (p.pierceLeft > 0) { p.pierceLeft -= 1; p.piercedCount += 1; }
      else return true;
    }
    return false;
  }

  private collectSegmentHits(p: ShowcaseProjectile, hitRadius: number): readonly SegmentHitSlot[] {
    const matches = this.segmentHitsScratch;
    matches.length = 0;
    for (let i = 0; i < this.dummies.length; i += 1) {
      const dummy = this.dummies[i]!;
      if (!dummy.alive || p.hitIds.includes(dummy.id)) continue;
      const t = segmentCircleHitT(p.prevX, p.prevY, p.x, p.y, dummy.x, dummy.y, dummy.radius + hitRadius);
      if (t !== null) {
        const idx = matches.length;
        let slot = this.segmentHitPool[idx];
        if (slot === undefined) { slot = createSegmentHitSlot(); this.segmentHitPool[idx] = slot; }
        slot.dummy = dummy;
        slot.t = t;
        slot.hitX = p.prevX + (p.x - p.prevX) * t;
        slot.hitY = p.prevY + (p.y - p.prevY) * t;
        matches.push(slot);
      }
    }
    for (let i = 1; i < matches.length; i += 1) {
      const cur = matches[i]!;
      let j = i - 1;
      while (j >= 0 && compareSegmentHits(matches[j]!, cur) > 0) {
        matches[j + 1] = matches[j]!;
        j -= 1;
      }
      matches[j + 1] = cur;
    }
    return matches;
  }

  private detonateMortar(p: ShowcaseProjectile, cues: ShowcaseAudioCue[]): void {
    const { targetX: tx, targetY: ty, blastRadius } = p;
    if (!Number.isFinite(tx) || !Number.isFinite(ty) || !Number.isFinite(blastRadius) || blastRadius <= 0) {
      return;
    }
    this.emitMortarDetonateCue(cues, blastRadius);
    this.pushRing(tx, ty, 10, blastRadius + 4, 0.95, COLOR_SPARK_HOT, 3.6, 320);
    this.pushRing(tx, ty, 6, blastRadius * 0.72, 0.85, COLOR_SPARK_KILL, 2.2, 240);
    this.emitSparks(tx, ty, 12, -Math.PI * 0.5, Math.PI * 2, 145, COLOR_SPARK_HOT, 3.0, 300);

    for (let i = 0; i < this.dummies.length; i += 1) {
      const dummy = this.dummies[i]!;
      if (!dummy.alive) continue;
      const dx = dummy.x - tx;
      const dy = dummy.y - ty;
      const dist = Math.hypot(dx, dy);
      if (dist <= blastRadius + dummy.radius) {
        this.applyHitToDummy(
          dummy, p.baseDamage, p.armorShred, dummy.x, dummy.y,
          dist > 1e-4 ? dx / dist : 0, dist > 1e-4 ? dy / dist : -1,
          p.knockbackPx, false, 0, false, cues,
        );
      }
    }

    const maxTicks = Math.max(1, Math.round(MORTAR_BURN_DURATION_MS * 0.001 * BURN_TICKS_PER_SEC));
    const spawnOrder = ++this.spawnSeq;
    let slot: ShowcaseBurnZone;
    if (this.burnZones.length < MAX_BURN_ZONES) {
      slot = this.burnZoneFreePool.pop() ?? createInternalBurnZoneSlot();
      this.burnZones.push(slot);
    } else {
      let oldestIdx = 0;
      let oldestRem = burnZoneEvictionKey(this.burnZones[0]!);
      let oldestOrder = finiteOrderOrNegInf(this.burnZones[0]!.spawnOrder);
      for (let i = 1; i < this.burnZones.length; i += 1) {
        const z = this.burnZones[i]!;
        const rem = burnZoneEvictionKey(z);
        const order = finiteOrderOrNegInf(z.spawnOrder);
        if (rem < oldestRem || (rem === oldestRem && order < oldestOrder)) {
          oldestRem = rem;
          oldestOrder = order;
          oldestIdx = i;
        }
      }
      const lastIdx = this.burnZones.length - 1;
      slot = this.burnZones[oldestIdx]!;
      if (oldestIdx !== lastIdx) this.burnZones[oldestIdx] = this.burnZones[lastIdx]!;
      this.burnZones[lastIdx] = slot;
    }
    slot.x = tx; slot.y = ty; slot.radius = blastRadius;
    slot.burnDps = finiteNonNeg(p.burnDps); slot.remainingMs = MORTAR_BURN_DURATION_MS; slot.maxTicks = maxTicks;
    slot.spawnOrder = spawnOrder;
  }

  private stepBurnZones(dtMs: number, cues: ShowcaseAudioCue[]): void {
    if (this.burnZones.length === 0) { this.burnTickAccumMs = 0; return; }

    let write = 0;
    for (let i = 0; i < this.burnZones.length; i += 1) {
      const zone = this.burnZones[i]!;
      if (isValidBurnZone(zone)) {
        if (dtMs > 0) zone.remainingMs -= dtMs;
        if (!(dtMs > 0) || isValidBurnZone(zone)) {
          this.burnZones[write++] = zone;
          continue;
        }
      }
      this.burnZoneFreePool.push(zone);
    }
    this.burnZones.length = write;
    if (write === 0) { this.burnTickAccumMs = 0; return; }
    if (!(dtMs > 0)) return;

    this.burnTickAccumMs = sanitizeShowcaseScalarTimerMs(
      this.burnTickAccumMs,
      MAX_BURN_TICK_ACCUM_MS,
    );
    this.burnTickAccumMs += dtMs;
    if (!Number.isFinite(this.burnTickAccumMs) || this.burnTickAccumMs < 0) {
      this.burnTickAccumMs = 0;
    }
    let burnTicks = 0;
    while (
      this.burnTickAccumMs >= MORTAR_BURN_TICK_INTERVAL_MS &&
      burnTicks < MORTAR_MAX_BURN_TICKS_PER_STEP
    ) {
      this.burnTickAccumMs -= MORTAR_BURN_TICK_INTERVAL_MS;
      burnTicks += 1;
      const tickSec = MORTAR_BURN_TICK_INTERVAL_MS * 0.001;
      for (let dIdx = 0; dIdx < this.dummies.length; dIdx += 1) {
        const dummy = this.dummies[dIdx]!;
        if (!dummy.alive) continue;
        let bestBurnDps = 0;
        for (let zIdx = 0; zIdx < this.burnZones.length; zIdx += 1) {
          const z = this.burnZones[zIdx]!;
          const dx = dummy.x - z.x;
          const dy = dummy.y - z.y;
          const reach = z.radius + dummy.radius;
          if (
            dx * dx + dy * dy <= reach * reach &&
            Number.isFinite(z.burnDps) &&
            z.burnDps > bestBurnDps
          ) {
            bestBurnDps = z.burnDps;
          }
        }
        if (bestBurnDps > 0) {
          this.applyHitToDummy(
            dummy, bestBurnDps * tickSec, 0.35, dummy.x, dummy.y - 6,
            0, -1, 0, false, 0, true, cues,
          );
        }
      }
    }
    if (
      !Number.isFinite(this.burnTickAccumMs) ||
      this.burnTickAccumMs >= MORTAR_BURN_TICK_INTERVAL_MS
    ) {
      this.burnTickAccumMs = 0;
    }
  }

  private applyHitToDummy(
    dummy: ShowcaseDummy,
    rawDamage: number,
    armorShred: number,
    hitX: number,
    hitY: number,
    dirX: number,
    dirY: number,
    knockbackPx: number,
    isCrit: boolean,
    piercedCount: number,
    isBurn: boolean,
    cues: ShowcaseAudioCue[],
  ): void {
    const safeRaw = finiteNonNeg(rawDamage);
    if (safeRaw <= 0 || !dummy.alive) return;

    let armorMitigated = false;
    let appliedDamage = safeRaw;
    if (dummy.shield > 0) {
      const effectiveDr = clamp01(dummy.shieldDamageReduction * (1 - clamp01(armorShred)));
      if (effectiveDr > 0) { armorMitigated = true; appliedDamage = safeRaw * (1 - effectiveDr); }
      if (appliedDamage >= dummy.shield) {
        const overflow = appliedDamage - dummy.shield;
        dummy.shield = 0;
        dummy.hp = Math.max(0, dummy.hp - overflow);
        this.pushRing(dummy.x, dummy.y, dummy.radius * 0.7, dummy.radius + 16, 0.9, COLOR_SPARK_SHIELD, 2.4, 240);
      } else {
        dummy.shield -= appliedDamage;
      }
    } else {
      dummy.hp = Math.max(0, dummy.hp - appliedDamage);
    }

    this.sanitizeShowcaseBrightClock();
    this.hitBrightCooldownFloorMs = sanitizeShowcaseCooldownMs(this.hitBrightCooldownFloorMs);
    dummy.hitBrightCooldownMs = sanitizeShowcaseCooldownMs(dummy.hitBrightCooldownMs);
    this.muzzleFlashAlpha = clamp01(this.muzzleFlashAlpha);
    dummy.flashAlpha = clamp01(dummy.flashAlpha);
    const coalescedWithActiveMuzzle =
      this.muzzleFlashAlpha > SHOWCASE_MUZZLE_COOLDOWN_FLASH_ALPHA;
    const canFlashBright =
      dummy.hitBrightCooldownMs <= 0 &&
      (this.hitBrightCooldownFloorMs <= 0 || this.hitBrightBurstThisStep) &&
      (this.hitBrightBurstThisStep ||
        this.brightOnsetThisStep ||
        coalescedWithActiveMuzzle ||
        this.canOpenShowcaseBrightOnset());
    if (canFlashBright) {
      dummy.flashAlpha = isBurn ? Math.max(dummy.flashAlpha, 0.55) : 1;
      dummy.hitBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
      this.hitBrightCooldownFloorMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
      if (!this.hitBrightBurstThisStep) {
        this.hitBrightBurstThisStep = true;
        if (!this.brightOnsetThisStep && !coalescedWithActiveMuzzle) {
          this.brightOnsetThisStep = true;
          this.recordShowcaseBrightOnset();
        }
      }
    } else {
      dummy.flashAlpha = Math.max(dummy.flashAlpha, SHOWCASE_HIT_COOLDOWN_FLASH_ALPHA);
    }
    if (knockbackPx > 0 && dummy.hp > 0) {
      dummy.x += dirX * knockbackPx;
      dummy.y += dirY * knockbackPx;
      clampDummyPosition(dummy);
      this.knockedDummyThisStep = true;
    }

    const sparkColor = isBurn
      ? COLOR_SPARK_HOT
      : isCrit
        ? COLOR_SPARK_KILL
        : armorMitigated
          ? COLOR_SPARK_SHIELD
          : this.turretDef?.delivery === 'escalating_lance'
            ? COLOR_SPARK_CYAN
            : COLOR_SPARK_WARM;
    this.emitSparks(
      hitX, hitY, isBurn ? 2 : isCrit ? 6 : 4, Math.atan2(dirY, dirX) + Math.PI, 1.35,
      isBurn ? 55 : 105, sparkColor, isBurn ? 2.0 : 2.6, isBurn ? 190 : 230,
    );

    const displayValue = Math.max(1, Math.round(appliedDamage));
    const popupColor = isBurn
      ? COLOR_POPUP_BURN
      : isCrit ? COLOR_POPUP_CRIT : armorMitigated ? COLOR_POPUP_SHIELD : COLOR_POPUP_NORMAL;
    const hasShield = dummy.shield > 0 && dummy.maxShield > 0;
    const popupText = formatHitPopupText(displayValue, isCrit, isBurn);
    const desiredPopupY = dummy.y - dummy.radius - (hasShield ? 28 : 21);
    let spawnPopupX = dummy.x + ((this.sparkSeed % 5) - 2) * 4;
    if (desiredPopupY < POPUP_MIN_SPAWN_Y && dummy.hp > 0) {
      const barR = clamp(dummy.radius, 4, 36);
      const barMargin = barR + 6;
      const barDx = clamp(dummy.x, LANE_LEFT + barMargin, LANE_RIGHT - barMargin);
      const barW = clamp(barR * 2.1, 24, SHOWCASE_LANE_RECT.w - 10);
      const barX = clamp(barDx - barW * 0.5, LANE_LEFT + 5, LANE_RIGHT - 5 - barW);
      const barCenterX = barX + barW * 0.5;
      const popupHalfW = (popupText.length * 4.2 + 3.5) * (isCrit ? 1.15 : 1);
      const barHalfClear = barW * 0.5 + 1;
      const bodyHalfClear = barR + 2;
      const lateralOffset = (bodyHalfClear > barHalfClear ? bodyHalfClear : barHalfClear) + popupHalfW + 3;
      const rightX = barCenterX + lateralOffset;
      const leftX = barCenterX - lateralOffset;
      spawnPopupX = (this.sparkSeed & 1) === 0
        ? (rightX <= POPUP_MAX_X ? rightX : leftX)
        : (leftX >= POPUP_MIN_X ? leftX : rightX);
    }
    this.pushHitPopup(
      spawnPopupX,
      desiredPopupY,
      popupText,
      displayValue, popupColor, isCrit, isBurn,
    );

    this.emitHitCue(cues, appliedDamage, isCrit, armorMitigated, piercedCount, isBurn);

    if (dummy.hp <= 0) {
      dummy.hp = dummy.shield = 0;
      dummy.alive = false;
      dummy.respawnMs = SHOWCASE_DUMMY_RESPAWN_MS;
      this.pushRing(dummy.x, dummy.y, dummy.radius * 0.6, dummy.radius + 22, 0.9, COLOR_SPARK_KILL, 2.6, 260);
      this.emitSparks(dummy.x, dummy.y, 10, -Math.PI * 0.5, Math.PI * 2, 130, COLOR_SPARK_KILL, 2.8, 280);
    }
  }

  private pushRing(
    x: number, y: number, startRadius: number, maxRadius: number,
    startAlpha: number, color: number, lineWidth: number, durationMs: number,
  ): void {
    const cx = clamp(x, LANE_LEFT, LANE_RIGHT);
    const cy = clamp(y, LANE_TOP, LANE_BOTTOM);
    const maxAllowed = Math.min(cx - LANE_LEFT, LANE_RIGHT - cx, cy - LANE_TOP, LANE_BOTTOM - cy);
    if (!(maxAllowed > 0) || !(maxRadius > 0)) return;

    const safeStartAlpha = clamp01(finiteNonNeg(startAlpha));
    let resolvedAlpha = safeStartAlpha;
    if (safeStartAlpha > SHOWCASE_RING_COOLDOWN_ALPHA) {
      this.sanitizeShowcaseBrightClock();
      this.ringBrightCooldownMs = sanitizeShowcaseCooldownMs(this.ringBrightCooldownMs);
      if (
        this.ringBrightCooldownMs <= 0 &&
        (this.brightOnsetThisStep || this.canOpenShowcaseBrightOnset())
      ) {
        this.ringBrightCooldownMs = SHOWCASE_BRIGHT_FLASH_COOLDOWN_MS;
        if (!this.brightOnsetThisStep) {
          this.brightOnsetThisStep = true;
          this.recordShowcaseBrightOnset();
        }
      } else {
        resolvedAlpha = SHOWCASE_RING_COOLDOWN_ALPHA;
      }
    }

    const clampedMax = Math.min(maxRadius, maxAllowed);
    const clampedStart = Math.max(0, Math.min(finiteNonNeg(startRadius), clampedMax));
    const safeDuration = Math.max(1, finiteNonNeg(durationMs));
    const spawnOrder = ++this.spawnSeq;
    let slot: ShowcaseRing;
    if (this.rings.length < MAX_RINGS) {
      slot = this.ringFreePool.pop() ?? createInternalRingSlot();
      this.rings.push(slot);
    } else {
      slot = this.rings[findMostExpiredSlotIndex(this.rings)]!;
    }
    slot.x = cx; slot.y = cy; slot.startRadius = clampedStart; slot.maxRadius = clampedMax;
    slot.startAlpha = resolvedAlpha; slot.color = color; slot.lineWidth = lineWidth;
    slot.ageMs = 0; slot.durationMs = safeDuration; slot.spawnOrder = spawnOrder;
  }

  private emitSparks(
    x: number, y: number, count: number, baseAngle: number, arcSpread: number,
    baseSpeed: number, color: number, size: number, durationMs: number,
  ): void {
    const sx = clamp(x, LANE_LEFT + size, LANE_RIGHT - size);
    const sy = clamp(y, LANE_TOP + size, LANE_BOTTOM - size);
    const safeDuration = Math.max(1, finiteNonNeg(durationMs));
    for (let i = 0; i < count; i += 1) {
      this.sparkSeed += 1;
      const frac = count > 1 ? i / (count - 1) - 0.5 : 0;
      const angle = baseAngle + frac * arcSpread + Math.sin(this.sparkSeed * GOLDEN_ANGLE) * 0.28;
      const speed = baseSpeed * (0.72 + 0.56 * (0.5 + 0.5 * Math.cos(this.sparkSeed * 1.73205)));
      const vx = Math.cos(angle) * speed;
      const vy = Math.sin(angle) * speed;
      const spawnOrder = ++this.spawnSeq;
      let slot: ShowcaseSpark;
      if (this.sparks.length < MAX_SPARKS) {
        slot = this.sparkFreePool.pop() ?? createInternalSparkSlot();
        this.sparks.push(slot);
      } else {
        slot = this.sparks[findMostExpiredSlotIndex(this.sparks)]!;
      }
      slot.x = sx; slot.y = sy; slot.vx = vx; slot.vy = vy;
      slot.size = size; slot.color = color; slot.ageMs = 0; slot.durationMs = safeDuration; slot.spawnOrder = spawnOrder;
    }
  }

  private hasHitPopupOverlap(cx: number, cy: number, candSepTerm: number, evictIdx: number): boolean {
    const popups = this.hitPopups;
    const len = popups.length;
    for (let i = 0; i < len; i += 1) {
      if (i === evictIdx) continue;
      const existing = popups[i]!;
      const dy = existing.y - cy;
      if (dy >= POPUP_MIN_SEP_Y || dy <= -POPUP_MIN_SEP_Y) continue;
      const textSep = existing.sepHalfTerm + candSepTerm;
      const minSepX = textSep > POPUP_MIN_SEP_X ? textSep : POPUP_MIN_SEP_X;
      const dx = existing.x - cx;
      if (dx < minSepX && dx > -minSepX) {
        return true;
      }
    }
    return false;
  }

  private prepareLiveDummyBarBounds(popupHalfW: number, popupHalfH: number, maxRisePx: number): void {
    const bounds = this.liveDummyBarBounds;
    const dummies = this.dummies;
    const limit = dummies.length < MAX_CACHED_DUMMY_BARS ? dummies.length : MAX_CACHED_DUMMY_BARS;
    const maxBarW = SHOWCASE_LANE_RECT.w - 10;
    const minBarX = LANE_LEFT + 5;
    const maxHpY = LANE_BOTTOM - 7;
    let write = 0;
    for (let i = 0; i < limit; i += 1) {
      const d = dummies[i]!;
      if (!d.alive || d.hp <= 0) continue;
      const rawR = d.radius;
      const r = rawR < 4 ? 4 : rawR > 36 ? 36 : rawR;
      const margin = r + 6;
      const minDx = LANE_LEFT + margin;
      const maxDx = LANE_RIGHT - margin;
      const dx = d.x < minDx ? minDx : d.x > maxDx ? maxDx : d.x;
      const ax = d.anchorX < minDx ? minDx : d.anchorX > maxDx ? maxDx : d.anchorX;
      const leftDx = dx < ax ? dx : ax;
      const rightDx = dx > ax ? dx : ax;
      const minDy = LANE_TOP + margin;
      const maxDy = LANE_BOTTOM - margin;
      const dy = d.y < minDy ? minDy : d.y > maxDy ? maxDy : d.y;
      const ay = d.anchorY < minDy ? minDy : d.anchorY > maxDy ? maxDy : d.anchorY;
      const topDy = dy < ay ? dy : ay;
      const botDy = dy > ay ? dy : ay;
      const rawBarW = r * 2.1;
      const barW = rawBarW < 24 ? 24 : rawBarW > maxBarW ? maxBarW : rawBarW;
      const maxBarX = LANE_RIGHT - 5 - barW;
      const rawBarLeft = leftDx - barW * 0.5;
      const barLeft = rawBarLeft < minBarX ? minBarX : rawBarLeft > maxBarX ? maxBarX : rawBarLeft;
      const rawBarRight = rightDx - barW * 0.5;
      const barRight = rawBarRight < minBarX ? minBarX : rawBarRight > maxBarX ? maxBarX : rawBarRight;
      const hasShield = d.shield > 0 && d.maxShield > 0;
      const barYOffset = hasShield ? 11 : 9;
      const minHpY = LANE_TOP + (hasShield ? 8 : 3);
      const rawTopHpY = topDy - r - barYOffset;
      const topHpBarY = rawTopHpY < minHpY ? minHpY : rawTopHpY > maxHpY ? maxHpY : rawTopHpY;
      const rawBotHpY = botDy - r - barYOffset;
      const botHpBarY = rawBotHpY < minHpY ? minHpY : rawBotHpY > maxHpY ? maxHpY : rawBotHpY;
      const shieldY = topHpBarY - 5 > LANE_TOP + 3 ? topHpBarY - 5 : LANE_TOP + 3;
      const barTop = (hasShield ? shieldY : topHpBarY) - 1;
      bounds[write] = barLeft - 1 - popupHalfW;
      bounds[write + 1] = barRight + barW + 1 + popupHalfW;
      bounds[write + 2] = barTop - popupHalfH;
      bounds[write + 3] = botHpBarY + 5 + popupHalfH + maxRisePx;
      write += 4;
      const bodyPad = r + 2;
      bounds[write] = leftDx - bodyPad - popupHalfW;
      bounds[write + 1] = rightDx + bodyPad + popupHalfW;
      bounds[write + 2] = topDy - bodyPad - popupHalfH;
      bounds[write + 3] = botDy + bodyPad + popupHalfH + maxRisePx;
      write += 4;
    }
    this.liveBarCount = write >> 2;
  }

  private hasLiveDummyBarOverlap(cx: number, cy: number): boolean {
    const bounds = this.liveDummyBarBounds;
    const end = this.liveBarCount << 2;
    for (let i = 0; i < end; i += 4) {
      if (
        cx > bounds[i]! &&
        cx < bounds[i + 1]! &&
        cy > bounds[i + 2]! &&
        cy < bounds[i + 3]!
      ) {
        return true;
      }
    }
    return false;
  }

  private resolveHitPopupPosition(
    slot: ShowcaseHitPopup,
    baseX: number,
    baseY: number,
    xSign: 1 | -1,
    candSepTerm: number,
    skipIdx: number,
    popupHalfW: number,
  ): void {
    const safeHalfW = popupHalfW > 22 ? popupHalfW : 22;
    const minX = LANE_LEFT + safeHalfW;
    const maxX = LANE_RIGHT - safeHalfW;
    let resolvedX = baseX < minX ? minX : baseX > maxX ? maxX : baseX;
    let resolvedY = baseY;
    let placed = false;

    for (let i = 0; i < POPUP_CANDIDATE_OFFSETS.length; i += 2) {
      const rawX = baseX + POPUP_CANDIDATE_OFFSETS[i]! * xSign;
      const candX = rawX < minX ? minX : rawX > maxX ? maxX : rawX;
      const rawY = baseY + POPUP_CANDIDATE_OFFSETS[i + 1]!;
      const candY = rawY < POPUP_MIN_SPAWN_Y ? POPUP_MIN_SPAWN_Y : rawY > POPUP_MAX_SPAWN_Y ? POPUP_MAX_SPAWN_Y : rawY;
      if (this.hasLiveDummyBarOverlap(candX, candY)) {
        continue;
      }
      if (!this.hasHitPopupOverlap(candX, candY, candSepTerm, skipIdx)) {
        resolvedX = candX;
        resolvedY = candY;
        placed = true;
        break;
      }
    }

    if (!placed) {
      outer: for (let gy = POPUP_MIN_SPAWN_Y; gy <= POPUP_MAX_SPAWN_Y; gy += POPUP_GRID_STEP_Y) {
        for (let gx = minX; gx <= maxX; gx += POPUP_GRID_STEP_X) {
          if (this.hasLiveDummyBarOverlap(gx, gy)) {
            continue;
          }
          if (!this.hasHitPopupOverlap(gx, gy, candSepTerm, skipIdx)) {
            resolvedX = gx;
            resolvedY = gy;
            placed = true;
            break outer;
          }
        }
      }
    }

    if (!placed) {
      outerFallback: for (let gy = POPUP_MIN_SPAWN_Y; gy <= POPUP_MAX_SPAWN_Y; gy += POPUP_GRID_STEP_Y) {
        for (let gx = minX; gx <= maxX; gx += POPUP_GRID_STEP_X) {
          if (!this.hasHitPopupOverlap(gx, gy, candSepTerm, skipIdx)) {
            resolvedX = gx;
            resolvedY = gy;
            break outerFallback;
          }
        }
      }
    }

    slot.x = resolvedX;
    slot.y = resolvedY;
  }

  private reconcileFreshHitPopups(): void {
    const popups = this.hitPopups;
    const len = popups.length;
    for (let i = 0; i < len; i += 1) {
      const h = popups[i]!;
      const scale = h.isCrit ? 1.15 : 1;
      const popupHalfW = (h.text.length * 4.2 + 3.5) * scale + 0.5;
      const popupHalfH = 9.5 * scale + 0.5;
      const remRisePx = Math.ceil(28 * Math.max(0, h.durationMs - h.ageMs) * 0.001);
      this.prepareLiveDummyBarBounds(popupHalfW, popupHalfH, remRisePx);
      if (!this.hasLiveDummyBarOverlap(h.x, h.y)) continue;
      const fullRisePx = Math.ceil(28 * h.durationMs * 0.001);
      if (fullRisePx > remRisePx) {
        this.prepareLiveDummyBarBounds(popupHalfW, popupHalfH, fullRisePx);
      }
      const xSign: 1 | -1 = (h.spawnOrder & 1) === 0 ? 1 : -1;
      this.resolveHitPopupPosition(h, h.x, h.y, xSign, h.sepHalfTerm + 8, i, popupHalfW);
    }
  }

  private pushHitPopup(
    x: number, y: number, text: string, value: number, color: number, isCrit: boolean, isBurn: boolean,
  ): void {
    const full = this.hitPopups.length >= SHOWCASE_MAX_HIT_POPUPS;
    const evictIdx = full ? findMostExpiredSlotIndex(this.hitPopups) : -1;
    const baseX = clamp(x, POPUP_MIN_X, POPUP_MAX_X);
    const baseY = clamp(y, POPUP_MIN_SPAWN_Y, POPUP_MAX_SPAWN_Y);
    const spawnOrder = ++this.spawnSeq;
    const xSign: 1 | -1 = (spawnOrder & 1) === 0 ? 1 : -1;
    const textLen = text.length;
    const scale = isCrit ? 1.15 : 1;
    const popupHalfW = (textLen * 4.2 + 3.5) * scale + 0.5;
    const popupHalfH = 9.5 * scale + 0.5;
    const sepHalfTerm = textLen * 5 + (isCrit ? 3 : 0);
    const candSepTerm = sepHalfTerm + 8;

    const durationMs = isBurn ? 420 : 520;
    const maxRisePx = Math.ceil(28 * (durationMs * 0.001));
    this.prepareLiveDummyBarBounds(popupHalfW, popupHalfH, maxRisePx);

    let slot: ShowcaseHitPopup;
    let skipIdx: number;
    if (full) {
      slot = this.hitPopups[evictIdx]!;
      skipIdx = evictIdx;
    } else {
      slot = this.hitPopupFreePool.pop() ?? createInternalHitPopupSlot();
      skipIdx = this.hitPopups.length;
      this.hitPopups.push(slot);
    }
    slot.text = text; slot.sepHalfTerm = sepHalfTerm; slot.value = value;
    slot.color = color; slot.isCrit = isCrit; slot.isBurn = isBurn;
    slot.ageMs = 0; slot.durationMs = durationMs; slot.spawnOrder = spawnOrder;
    this.resolveHitPopupPosition(slot, baseX, baseY, xSign, candSepTerm, skipIdx, popupHalfW);
  }

  private stepRings(dtMs: number): void {
    let write = 0;
    for (let i = 0; i < this.rings.length; i += 1) {
      const r = this.rings[i]!;
      if (isValidShowcaseSlotTiming(r.ageMs, r.durationMs)) {
        if (dtMs > 0) r.ageMs += dtMs;
        if (isValidShowcaseSlotTiming(r.ageMs, r.durationMs)) {
          this.rings[write++] = r;
          continue;
        }
      }
      this.ringFreePool.push(r);
    }
    this.rings.length = write;
  }

  private stepSparks(dtMs: number, dtSec: number): void {
    const drag = Math.max(0, 1 - dtSec * 3.2);
    let write = 0;
    for (let i = 0; i < this.sparks.length; i += 1) {
      const s = this.sparks[i]!;
      if (!isValidShowcaseSlotTiming(s.ageMs, s.durationMs)) {
        this.sparkFreePool.push(s);
        continue;
      }
      if (dtMs > 0) {
        s.ageMs += dtMs;
        if (!isValidShowcaseSlotTiming(s.ageMs, s.durationMs)) {
          this.sparkFreePool.push(s);
          continue;
        }
        s.x += s.vx * dtSec;
        s.y += s.vy * dtSec;
        s.vx *= drag;
        s.vy *= drag;
      }
      if (
        s.x - s.size >= LANE_LEFT && s.x + s.size <= LANE_RIGHT &&
        s.y - s.size >= LANE_TOP && s.y + s.size <= LANE_BOTTOM
      ) {
        this.sparks[write++] = s;
      } else {
        this.sparkFreePool.push(s);
      }
    }
    this.sparks.length = write;
  }

  private stepHitPopups(dtMs: number, dtSec: number): void {
    let write = 0;
    for (let i = 0; i < this.hitPopups.length; i += 1) {
      const h = this.hitPopups[i]!;
      if (isValidShowcaseSlotTiming(h.ageMs, h.durationMs)) {
        if (dtMs > 0) h.ageMs += dtMs;
        if (isValidShowcaseSlotTiming(h.ageMs, h.durationMs)) {
          if (dtMs > 0) h.y = Math.max(LANE_TOP + 12, h.y - 28 * dtSec);
          this.hitPopups[write++] = h;
          continue;
        }
      }
      this.hitPopupFreePool.push(h);
    }
    this.hitPopups.length = write;
  }
}
