import {
  DEFAULT_ACCESSIBILITY,
  clamp,
  clamp01,
  lerp,
  resolveSafeIntensity01,
  sanitizeCooldownDtMs,
  sanitizeDtMs,
  type AccessibilitySettings,
} from './config';

const FAIL_CLOSED_ACCESSIBILITY: AccessibilitySettings = Object.freeze({
  shakeEnabled: false,
  shakeIntensity: 0,
  flashEnabled: false,
  flashIntensity: 0,
});

/** Heavy impactful hitstop duration on Boss kill (clearly heavier than regular 56ms kill). */
export const BOSS_KILL_HITSTOP_MS = 115;

/** Grand Climax Tide 20 Tidebringer kill hitstop duration (distinct from standard 115ms Boss kill). */
export const BOSS_CLIMAX_KILL_HITSTOP_MS = 145;

export const BOSS_DEATH_TOTAL_DURATION_MS = 2600;
export const BOSS_DEATH_EXPLOSION_STAGE_MS = 920;

export const MAX_SCRAP_PIECES = 40;
export const MIN_SCRAP_PIECES = 36;
export const MAX_SMOKE_PUFFS = 16;
export const MIN_SMOKE_PUFFS = 14;
export const MAX_EXPLOSION_BLASTS = 8;
export const MAX_SHOCK_RINGS = 8;

/** Expanded internal pool capacities supporting Tier 1..4 Tidebringer death profiles (up to 6 stages, 56 scrap, 22 smoke) with zero drops. */
export const BOSS_DEATH_POOL_SCRAP_CAPACITY = 60;
export const BOSS_DEATH_POOL_SMOKE_CAPACITY = 24;
export const BOSS_DEATH_POOL_BLAST_CAPACITY = 10;
export const BOSS_DEATH_POOL_RING_CAPACITY = 10;
const MAX_SCHEDULED_DETONATION_STAGES = 6;

/** WCAG 2.1 SC 2.3.1: strict large-area detonation glow alpha ceiling when flashEnabled=true. */
export const BOSS_DEATH_MAX_CORE_GLOW_ALPHA = 0.62;

/** WCAG 2.1 SC 2.3.1 (< 3 Hz): bright-flash refractory cooldown window across rapid Boss deaths & sibling bursts. */
export const BOSS_DEATH_BRIGHT_COOLDOWN_MS = 340;

/** WCAG 2.1 SC 2.3.1: max primary-core glow disk radius (<= 150px => < 15% of 540x960 viewport). */
export const BOSS_DEATH_MAX_CORE_GLOW_RADIUS = 148;

/** Single-envelope incandescent core glow peak (<= 0.58) and smooth monotonic decay duration. */
const BOSS_DEATH_CORE_GLOW_PEAK_ALPHA = 0.54;
const BOSS_DEATH_CORE_GLOW_DURATION_MS = 560;

/** Rich molten-amber silhouette ring color used when flashEnabled=false (>= 3.0:1 vs #25282f). */
export const BOSS_DEATH_NON_FLASH_RING_COLOR = 0xd4a56a;

/** Reference asphalt tone used for contrast budgets. */
export const BOSS_DEATH_ASPHALT_HEX = 0x25282f;

/** Upper bound matching camera shake displacement ceiling (MAX_SHAKE_PX = 6.5). */
export const BOSS_DEATH_MAX_SHAKE_PX = 6.5;

export const SCRAP_GRAVITY_PX_PER_SEC2 = 920;
export const SCRAP_BOUNCE_RESTITUTION = 0.38;
export const SCRAP_COOL_DURATION_MS = 900;
export const SCRAP_LINGER_UNTIL_MS = 2000;
export const SCRAP_FADE_END_MS = 2600;
export const SCRAP_ROAD_MARGIN_X = 10;
export const SCRAP_ROAD_MARGIN_TOP = 12;
export const SCRAP_ROAD_MARGIN_BOTTOM = 10;

export const SCRAP_BASE_COLORS = [0x334155, 0x475569, 0x3f2e24] as const;
/** Metallic rim highlight palette strictly >= 4.5:1 WCAG contrast against #25282f asphalt. */
export const SCRAP_RIM_COLORS = [0xcbd5e1, 0xfbbf24, 0x94a3b8] as const;
export const SCRAP_MOLTEN_COLOR = 0xff7a2f;

export const SMOKE_SOOT_COLORS = [0x1f2329, 0x2a2e36, 0x35312e] as const;
export const SMOKE_EMBER_COLORS = [0xf59e0b, 0xf97316, 0xd4a56a] as const;

export const BOSS_DETONATION_TIMESTAMPS_MS = [0, 135, 265, 410] as const;

const DEFAULT_ROAD_BOUNDS: BossDeathRoadBounds = {
  left: 50,
  right: 490,
  top: 66,
  bottom: 820,
};

const DEFAULT_VISUAL_RADIUS = 36;
const MAX_FINITE_COORD_ABS = 1e6;
const MAX_FINITE_RADIUS = 1e4;
const MAX_STAGE_TRIGGER_MS = 60_000;
const MAX_SEQUENCE_ELAPSED_MS = 1e12;
const DEFAULT_PRNG_SEED = 0x9e3779b9;
const MAX_PHYSICS_SUBSTEP_MS = 16;
const MAX_SCRAP_UPDATE_SUBSTEPS = Math.ceil(SCRAP_FADE_END_MS / MAX_PHYSICS_SUBSTEP_MS) + 2;
const SCRAP_MIN_REBOUND_VZ = 42;
const SCRAP_MAX_BOUNCES = 2;
const SCRAP_AIR_DRAG_PER_SEC = 0.55;
const SCRAP_GROUND_FRICTION_PER_SEC = 8.5;
const SCRAP_SPIN_FRICTION_PER_SEC = 10.0;
const SCRAP_SETTLE_SPEED_SQ = 36;
const SCRAP_SETTLE_ANGULAR_VEL = 0.35;
const SCRAP_WALL_RESTITUTION = 0.42;
const TWO_PI = Math.PI * 2;

function isPoolSlotTimePoisonedOrExpired(elapsedMs: number, lifeMs: number): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !Number.isFinite(lifeMs) ||
    !(lifeMs > 0) ||
    elapsedMs >= lifeMs
  );
}

interface TimedPoolSlotLike {
  readonly elapsedMs: number;
  readonly lifeMs: number;
}

interface MutableTimedPoolSlotLike extends TimedPoolSlotLike {
  elapsedMs: number;
  alpha: number;
}

interface ActivePoolMetaLike {
  active: boolean;
}

function acquireTimedSlotIndex(
  metaList: readonly ActivePoolMetaLike[],
  slots: readonly TimedPoolSlotLike[],
  capacity: number,
  evictOldestWhenFull: boolean,
): number {
  let oldestIdx = 0;
  let oldestRatio = -1;
  for (let i = 0; i < capacity; i += 1) {
    const m = metaList[i];
    const slot = slots[i];
    if (!m || !slot) {
      continue;
    }
    if (!m.active || isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
      return i;
    }
    if (evictOldestWhenFull) {
      const ratio = slot.elapsedMs / slot.lifeMs;
      if (ratio > oldestRatio) {
        oldestRatio = ratio;
        oldestIdx = i;
      }
    }
  }
  return evictOldestWhenFull ? oldestIdx : -1;
}

function syncHealthyTimedView<V extends TimedPoolSlotLike, S extends V & MutableTimedPoolSlotLike>(
  metaList: readonly ActivePoolMetaLike[],
  slots: readonly S[],
  view: V[],
  capacity: number,
  deactivatePoisoned = false,
): number {
  let count = 0;
  let needsRebuild = false;
  const prevLen = view.length;
  for (let i = 0; i < capacity; i += 1) {
    const m = metaList[i];
    const slot = slots[i];
    if (!m || !slot || !m.active) {
      continue;
    }
    if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
      if (deactivatePoisoned) {
        m.active = false;
        slot.elapsedMs = 0;
        slot.alpha = 0;
      }
      needsRebuild = true;
      continue;
    }
    const viewItem: TimedPoolSlotLike | undefined = view[count];
    if (!needsRebuild && (count >= prevLen || viewItem !== slot)) {
      needsRebuild = true;
    }
    count += 1;
  }
  if (needsRebuild || count !== prevLen) {
    view.length = 0;
    for (let i = 0; i < capacity; i += 1) {
      const m = metaList[i];
      const slot = slots[i];
      if (m && slot && m.active && !isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
        view.push(slot);
      }
    }
  }
  return count;
}

export interface BossDeathRoadBounds {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export type BossExplosionStageKind =
  | 'primary_core'
  | 'left_carapace'
  | 'right_spine'
  | 'furnace_collapse';

export type BossDetonationStageKind =
  | BossExplosionStageKind
  | 'abyssal_rupture'
  | 'sovereign_crown_collapse'
  | 'finale_supernova';

export interface BossDeathProfileOverride {
  readonly detonationTimestampsMs?: readonly number[];
  readonly detonationStageKinds?: readonly BossDetonationStageKind[];
  readonly scrapCount?: number;
  readonly smokeCount?: number;
  readonly primaryCoreColorFlash?: number;
  readonly secondaryShockColorFlash?: number;
  readonly secondaryShockColorSteady?: number;
  readonly maxCoreGlowAlpha?: number;
  readonly maxShakePx?: number;
}

export type ScrapDebrisKind =
  | 'armor_plate'
  | 'iron_spine'
  | 'slag_chunk'
  | 'gear_cog'
  | 'hot_rivet';

export interface BossExplosionBlast {
  readonly stageIndex: number;
  readonly stageKind: BossDetonationStageKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly elapsedMs: number;
  readonly lifeMs: number;
  readonly progress: number;
  readonly alpha: number;
  readonly coreColor: number;
  readonly outerColor: number;
  readonly flashAlpha: number;
  readonly sparkCount: number;
  readonly sparkSeedAngle: number;
}

export interface BossShockRing {
  readonly stageIndex: number;
  readonly stageKind: BossDetonationStageKind;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly lineWidth: number;
  readonly elapsedMs: number;
  readonly lifeMs: number;
  readonly progress: number;
  readonly alpha: number;
  readonly color: number;
  readonly innerColor: number;
  readonly isNonFlashSilhouette: boolean;
}

export interface ScrapDebrisPiece {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly z: number;
  readonly vz: number;
  readonly angle: number;
  readonly angularVel: number;
  readonly sizeW: number;
  readonly sizeH: number;
  readonly kind: ScrapDebrisKind;
  readonly baseColor: number;
  readonly rimColor: number;
  readonly heatRatio: number;
  readonly settled: boolean;
  readonly lifeMs: number;
  readonly elapsedMs: number;
  readonly alpha: number;
  readonly bounceCount: number;
}

export interface BossSmokePuff {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly startRadius: number;
  readonly endRadius: number;
  readonly elapsedMs: number;
  readonly lifeMs: number;
  readonly progress: number;
  readonly alpha: number;
  readonly sootColor: number;
  readonly emberColor: number;
  readonly emberAlpha: number;
  readonly emberOffsetX: number;
  readonly emberOffsetY: number;
}

export interface BossDeathStepFeedback {
  readonly secondaryBlastCount: number;
  readonly secondaryBlastTriggered: boolean;
  readonly shakeImpulse: number;
  readonly shakeMagnitude: number;
  readonly triggeredStageIndex: number;
  readonly triggeredBlastX: number;
  readonly triggeredBlastY: number;
  readonly coreGlowAlpha: number;
  readonly coreGlowX: number;
  readonly coreGlowY: number;
  readonly coreGlowRadius: number;
  readonly nonFlashCueAlpha: number;
  readonly nonFlashCueColor: number;
  readonly nonFlashCueX: number;
  readonly nonFlashCueY: number;
  readonly nonFlashCueRadius: number;
  /** Monotonic origin silhouette cue active across all Flash tiers (0%..100%) on the same 0..560ms decay envelope. */
  readonly originCueAlpha: number;
  readonly originCueColor: number;
  readonly originCueX: number;
  readonly originCueY: number;
  readonly originCueRadius: number;
}

interface MutableBossExplosionBlast {
  stageIndex: number;
  stageKind: BossDetonationStageKind;
  x: number;
  y: number;
  radius: number;
  startRadius: number;
  endRadius: number;
  elapsedMs: number;
  lifeMs: number;
  progress: number;
  alpha: number;
  coreColor: number;
  outerColor: number;
  flashAlpha: number;
  sparkCount: number;
  sparkSeedAngle: number;
}

interface BlastMeta {
  active: boolean;
  flashPeak: number;
  flashCoreColor: number;
}

interface MutableBossShockRing {
  stageIndex: number;
  stageKind: BossDetonationStageKind;
  x: number;
  y: number;
  radius: number;
  startRadius: number;
  endRadius: number;
  lineWidth: number;
  elapsedMs: number;
  lifeMs: number;
  progress: number;
  alpha: number;
  color: number;
  innerColor: number;
  isNonFlashSilhouette: boolean;
}

interface RingMeta {
  active: boolean;
  startLineWidth: number;
  endLineWidth: number;
  flashColor: number;
}

interface MutableScrapDebrisPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  angle: number;
  angularVel: number;
  sizeW: number;
  sizeH: number;
  kind: ScrapDebrisKind;
  baseColor: number;
  rimColor: number;
  heatRatio: number;
  settled: boolean;
  lifeMs: number;
  elapsedMs: number;
  alpha: number;
  bounceCount: number;
}

interface ScrapMeta {
  active: boolean;
  fadeStartMs: number;
}

interface MutableBossSmokePuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  startRadius: number;
  endRadius: number;
  elapsedMs: number;
  lifeMs: number;
  progress: number;
  alpha: number;
  sootColor: number;
  emberColor: number;
  emberAlpha: number;
  emberOffsetX: number;
  emberOffsetY: number;
}

interface SmokeMeta {
  active: boolean;
  peakAlpha: number;
  flashEmberColor: number;
}

interface MutableBossDeathStepFeedback {
  secondaryBlastCount: number;
  secondaryBlastTriggered: boolean;
  shakeImpulse: number;
  shakeMagnitude: number;
  triggeredStageIndex: number;
  triggeredBlastX: number;
  triggeredBlastY: number;
  coreGlowAlpha: number;
  coreGlowX: number;
  coreGlowY: number;
  coreGlowRadius: number;
  nonFlashCueAlpha: number;
  nonFlashCueColor: number;
  nonFlashCueX: number;
  nonFlashCueY: number;
  nonFlashCueRadius: number;
  originCueAlpha: number;
  originCueColor: number;
  originCueX: number;
  originCueY: number;
  originCueRadius: number;
}

interface ScheduledDetonation {
  stageIndex: number;
  stageKind: BossDetonationStageKind;
  triggerAtMs: number;
  x: number;
  y: number;
  startRadius: number;
  endRadius: number;
  blastLifeMs: number;
  ringLifeMs: number;
  startLineWidth: number;
  endLineWidth: number;
  shakeMagnitude: number;
  flashPeak: number;
  flashCoreColor: number;
  flashRingColor: number;
  sparkCount: number;
  smokeCount: number;
  spawnedVisuals: boolean;
  emittedEvent: boolean;
}

interface MutableRoadBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface MutableAccessibilitySettings {
  shakeEnabled: boolean;
  shakeIntensity: number;
  flashEnabled: boolean;
  flashIntensity: number;
  reducedMotion: boolean;
}

const SCRAP_KINDS: readonly ScrapDebrisKind[] = [
  'armor_plate',
  'iron_spine',
  'slag_chunk',
  'gear_cog',
  'hot_rivet',
] as const;

class XorShift32 {
  private state: number;

  constructor(seed = DEFAULT_PRNG_SEED) {
    const u = seed >>> 0;
    this.state = u === 0 ? DEFAULT_PRNG_SEED : u;
  }

  reseed(seed: number): void {
    const u = seed >>> 0;
    this.state = u === 0 ? DEFAULT_PRNG_SEED : u;
  }

  nextUint32(): number {
    let x = this.state;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    this.state = x >>> 0;
    return this.state;
  }

  next(): number {
    return this.nextUint32() / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, max: number): number {
    const span = max - min + 1;
    if (span <= 1) {
      return min;
    }
    return min + (this.nextUint32() % span);
  }
}

function sanitizeSeed(seed: number | undefined, x: number, y: number): number {
  if (seed !== undefined && Number.isFinite(seed)) {
    const mixed = (Math.imul(Math.trunc(seed), 0x45d9f3b) ^ 0xa5a5a5a5) >>> 0;
    return mixed === 0 ? DEFAULT_PRNG_SEED : mixed;
  }
  const ix = Math.trunc(Number.isFinite(x) ? x * 16 : 0);
  const iy = Math.trunc(Number.isFinite(y) ? y * 16 : 0);
  const mixed = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ DEFAULT_PRNG_SEED) >>> 0;
  return mixed === 0 ? DEFAULT_PRNG_SEED : mixed;
}

function sanitizeRoadBounds(raw: BossDeathRoadBounds, out: MutableRoadBounds): void {
  if (raw == null || typeof raw !== 'object') {
    out.left = DEFAULT_ROAD_BOUNDS.left;
    out.right = DEFAULT_ROAD_BOUNDS.right;
    out.top = DEFAULT_ROAD_BOUNDS.top;
    out.bottom = DEFAULT_ROAD_BOUNDS.bottom;
    return;
  }
  const leftValid = Number.isFinite(raw.left) && Math.abs(raw.left) <= MAX_FINITE_COORD_ABS;
  const rightValid = Number.isFinite(raw.right) && Math.abs(raw.right) <= MAX_FINITE_COORD_ABS;
  const topValid = Number.isFinite(raw.top) && Math.abs(raw.top) <= MAX_FINITE_COORD_ABS;
  const bottomValid = Number.isFinite(raw.bottom) && Math.abs(raw.bottom) <= MAX_FINITE_COORD_ABS;

  const validX = leftValid && rightValid && raw.right > raw.left;
  const validY = topValid && bottomValid && raw.bottom > raw.top;

  out.left = validX ? raw.left : DEFAULT_ROAD_BOUNDS.left;
  out.right = validX ? raw.right : DEFAULT_ROAD_BOUNDS.right;
  out.top = validY ? raw.top : DEFAULT_ROAD_BOUNDS.top;
  out.bottom = validY ? raw.bottom : DEFAULT_ROAD_BOUNDS.bottom;
}

function populateSafeAccessibility(
  raw: AccessibilitySettings | null | undefined,
  out: MutableAccessibilitySettings,
): AccessibilitySettings {
  if (raw === undefined) {
    return DEFAULT_ACCESSIBILITY;
  }
  if (raw === null || typeof raw !== 'object') {
    return FAIL_CLOSED_ACCESSIBILITY;
  }
  const reducedMotion = raw.reducedMotion === true;
  const flashEnabled = !reducedMotion && raw.flashEnabled === true;
  const shakeEnabled = !reducedMotion && raw.shakeEnabled === true;
  out.reducedMotion = reducedMotion;
  out.flashEnabled = flashEnabled;
  out.flashIntensity = resolveSafeIntensity01(flashEnabled, raw.flashIntensity);
  out.shakeEnabled = shakeEnabled;
  out.shakeIntensity = resolveSafeIntensity01(shakeEnabled, raw.shakeIntensity);
  return out;
}

function clampToScrapBounds(
  value: number,
  minEdge: number,
  maxEdge: number,
  fallbackCenter: number,
): number {
  if (minEdge > maxEdge) {
    return fallbackCenter;
  }
  return clamp(value, minEdge, maxEdge);
}

function easeOutBlast(progress: number): number {
  const inv = 1 - clamp01(progress);
  return 1 - inv * inv * Math.sqrt(inv);
}

const BOSS_DEATH_NON_FLASH_OUTER_COLOR = 0x332a25;
const BOSS_DEATH_FLASH_OUTER_COLOR = 0x3b2a25;
const BOSS_DEATH_NON_FLASH_EMBER_COLOR = 0xa8743c;

/**
 * Synchronized macro-step knot schedules preserving exact 0%/50%/100% endpoints,
 * strict 7-tier asphalt progression (0% < 1% < 5% < 10% < 25% < 50% < 100%, R43-J3),
 * and zero 101-step float/8-bit inversions on descending RGB channels across all 6 surfaces.
 */
const BOSS_DEATH_FLASH_KNOT_THRESHOLDS: readonly number[] = [
  0, 0.01, 0.05, 0.1, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1,
];
const BOSS_DEATH_FLASH_KNOT_VALUES: readonly number[] = [
  0, 0.03, 0.07, 0.15, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1,
];
const BOSS_DEATH_OUTER_MACRO_STEPS = 2;
const BOSS_DEATH_SMOKE_EMBER_MACRO_STEPS = 4;

const WARDER_AURA_AUDIT_R = 0x67;
const WARDER_AURA_AUDIT_G = 0xe8;
const WARDER_AURA_AUDIT_B = 0xf9;
const WARDER_AURA_AUDIT_ALPHA = 0.14;
const WARDER_AURA_INV = 1 - WARDER_AURA_AUDIT_ALPHA;
const WARDER_2X_F_R =
  (0x4e * WARDER_AURA_INV + WARDER_AURA_AUDIT_R * WARDER_AURA_AUDIT_ALPHA) * WARDER_AURA_INV +
  WARDER_AURA_AUDIT_R * WARDER_AURA_AUDIT_ALPHA;
const WARDER_2X_F_G =
  (0x54 * WARDER_AURA_INV + WARDER_AURA_AUDIT_G * WARDER_AURA_AUDIT_ALPHA) * WARDER_AURA_INV +
  WARDER_AURA_AUDIT_G * WARDER_AURA_AUDIT_ALPHA;
const WARDER_2X_F_B =
  (0x60 * WARDER_AURA_INV + WARDER_AURA_AUDIT_B * WARDER_AURA_AUDIT_ALPHA) * WARDER_AURA_INV +
  WARDER_AURA_AUDIT_B * WARDER_AURA_AUDIT_ALPHA;
const WARDER_2X_8_R = Math.round(
  Math.round(0x4e * WARDER_AURA_INV + WARDER_AURA_AUDIT_R * WARDER_AURA_AUDIT_ALPHA) *
    WARDER_AURA_INV +
    WARDER_AURA_AUDIT_R * WARDER_AURA_AUDIT_ALPHA,
);
const WARDER_2X_8_G = Math.round(
  Math.round(0x54 * WARDER_AURA_INV + WARDER_AURA_AUDIT_G * WARDER_AURA_AUDIT_ALPHA) *
    WARDER_AURA_INV +
    WARDER_AURA_AUDIT_G * WARDER_AURA_AUDIT_ALPHA,
);
const WARDER_2X_8_B = Math.round(
  Math.round(0x60 * WARDER_AURA_INV + WARDER_AURA_AUDIT_B * WARDER_AURA_AUDIT_ALPHA) *
    WARDER_AURA_INV +
    WARDER_AURA_AUDIT_B * WARDER_AURA_AUDIT_ALPHA,
);

/** Flat 6-tuples [rF, gF, bF, r8, g8, b8] for the 6 combat audit surfaces (zero per-call allocation). */
const BOSS_DEATH_AUDIT_SURFACE_COUNT = 6;
const BOSS_DEATH_AUDIT_SURFACES_FLAT: readonly number[] = [
  0x18, 0x1c, 0x23, 0x18, 0x1c, 0x23,
  0x25, 0x28, 0x2f, 0x25, 0x28, 0x2f,
  0x33, 0x38, 0x45, 0x33, 0x38, 0x45,
  0x4e, 0x54, 0x60, 0x4e, 0x54, 0x60,
  WARDER_2X_F_R, WARDER_2X_F_G, WARDER_2X_F_B, WARDER_2X_8_R, WARDER_2X_8_G, WARDER_2X_8_B,
  0xbc, 0x80, 0x25, 0xbc, 0x80, 0x25,
];

/** Zero-GC linear interpolation between two 24-bit RGB hex colors. */
function srgbChannelToLinear8(channel8Bit: number): number {
  const s = channel8Bit / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function linearToSrgbChannel8(linear: number): number {
  const cl = clamp01(linear);
  const s = cl <= 0.0031308 ? cl * 12.92 : 1.055 * cl ** (1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
}

function rgbRelativeLuminance(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear8(r) +
    0.7152 * srgbChannelToLinear8(g) +
    0.0722 * srgbChannelToLinear8(b)
  );
}

function hexRelativeLuminance(hex: number): number {
  return rgbRelativeLuminance((hex >>> 16) & 0xff, (hex >>> 8) & 0xff, hex & 0xff);
}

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

/** Zero-GC 11-knot monotonic flash quantizer separating 0% < 1% < 5% < 10% < 25% < 50% < 100% cleanly. */
function quantizeBossFlashKnot(t: number): number {
  const k = clamp01(t);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  for (let i = BOSS_DEATH_FLASH_KNOT_THRESHOLDS.length - 1; i >= 1; i -= 1) {
    const threshold = BOSS_DEATH_FLASH_KNOT_THRESHOLDS[i] ?? 1;
    if (k >= threshold - 1e-9) {
      return BOSS_DEATH_FLASH_KNOT_VALUES[i] ?? k;
    }
  }
  return BOSS_DEATH_FLASH_KNOT_VALUES[1] ?? k;
}

/** Zero-GC linear-light RGB interpolation preventing sRGB convexity luminance dips on descending channels. */
function lerpLinearHexColor(fromHex: number, toHex: number, t: number): number {
  const u = clamp01(t);
  if (u <= 0) {
    return fromHex >>> 0;
  }
  if (u >= 1) {
    return toHex >>> 0;
  }
  const fr = srgbChannelToLinear8((fromHex >>> 16) & 0xff);
  const fg = srgbChannelToLinear8((fromHex >>> 8) & 0xff);
  const fb = srgbChannelToLinear8(fromHex & 0xff);
  const tr = srgbChannelToLinear8((toHex >>> 16) & 0xff);
  const tg = srgbChannelToLinear8((toHex >>> 8) & 0xff);
  const tb = srgbChannelToLinear8(toHex & 0xff);
  const r = linearToSrgbChannel8(fr + (tr - fr) * u);
  const g = linearToSrgbChannel8(fg + (tg - fg) * u);
  const b = linearToSrgbChannel8(fb + (tb - fb) * u);
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function blendedLuminanceOverAsphalt(fgHex: number, alpha: number): number {
  const a = clamp01(alpha);
  const inv = 1 - a;
  const bgR = (BOSS_DEATH_ASPHALT_HEX >>> 16) & 0xff;
  const bgG = (BOSS_DEATH_ASPHALT_HEX >>> 8) & 0xff;
  const bgB = BOSS_DEATH_ASPHALT_HEX & 0xff;
  const r = Math.round(((fgHex >>> 16) & 0xff) * a + bgR * inv);
  const g = Math.round(((fgHex >>> 8) & 0xff) * a + bgG * inv);
  const b = Math.round((fgHex & 0xff) * a + bgB * inv);
  return rgbRelativeLuminance(r, g, b);
}

const BOSS_DEATH_ASPHALT_LUMINANCE = blendedLuminanceOverAsphalt(BOSS_DEATH_ASPHALT_HEX, 1);

/**
 * Zero-GC verifier confirming raw, float, and 8-bit composite luminance monotonicity across
 * a knot table (or uniform macro-steps when knots is undefined) and all 6 combat audit surfaces.
 */
function isMonotonicFlashTransition(
  fromHex: number,
  toHex: number,
  steps: number,
  baseAlpha: number,
  alphaSpan: number,
  knots?: readonly number[],
): boolean {
  const count = knots !== undefined ? knots.length - 1 : steps;
  let prevRaw = hexRelativeLuminance(fromHex);
  for (let s = 1; s <= count; s += 1) {
    const q = knots !== undefined ? (knots[s] ?? 1) : s / count;
    const hex = lerpLinearHexColor(fromHex, toHex, q);
    const curRaw = hexRelativeLuminance(hex);
    if (curRaw < prevRaw - 1e-12) {
      return false;
    }
    prevRaw = curRaw;
  }

  for (let surfIdx = 0; surfIdx < BOSS_DEATH_AUDIT_SURFACE_COUNT; surfIdx += 1) {
    const off = surfIdx * 6;
    const bgFR = BOSS_DEATH_AUDIT_SURFACES_FLAT[off] ?? 0;
    const bgFG = BOSS_DEATH_AUDIT_SURFACES_FLAT[off + 1] ?? 0;
    const bgFB = BOSS_DEATH_AUDIT_SURFACES_FLAT[off + 2] ?? 0;
    const bg8R = BOSS_DEATH_AUDIT_SURFACES_FLAT[off + 3] ?? 0;
    const bg8G = BOSS_DEATH_AUDIT_SURFACES_FLAT[off + 4] ?? 0;
    const bg8B = BOSS_DEATH_AUDIT_SURFACES_FLAT[off + 5] ?? 0;

    let prevF = -1;
    let prev8 = -1;
    for (let s = 0; s <= count; s += 1) {
      const q = knots !== undefined ? (knots[s] ?? 1) : s / count;
      const hex = lerpLinearHexColor(fromHex, toHex, q);
      const r = (hex >>> 16) & 0xff;
      const g = (hex >>> 8) & 0xff;
      const b = hex & 0xff;
      const a = clamp01(baseAlpha + alphaSpan * q);
      const inv = 1 - a;
      const curF = rgbRelativeLuminance(
        r * a + bgFR * inv,
        g * a + bgFG * inv,
        b * a + bgFB * inv,
      );
      const cur8 = rgbRelativeLuminance(
        Math.round(r * a + bg8R * inv),
        Math.round(g * a + bg8G * inv),
        Math.round(b * a + bg8B * inv),
      );
      if (s > 0 && (curF < prevF - 1e-12 || cur8 < prev8 - 1e-12)) {
        return false;
      }
      prevF = curF;
      prev8 = cur8;
    }
  }

  return true;
}

/**
 * Preserves already-monotonic 100% flash target colors verbatim (e.g., Stage 0 0xffb454 and Stage 5 0xfef08a),
 * and lifts only dimmer/inverting targets (e.g., Stage 1 0xff8a3d, Stage 2 0xff9438, T2 0xff8c38, T3 0xe879f9,
 * or adversarial custom colors) cleanly along white until all 6 audit surfaces are strictly monotonic
 * (including the optional inner shock ring alpha curve when provided).
 */
function resolveSafeFlashTargetColor(
  steadyHex: number,
  targetHex: number,
  baseAlpha: number,
  alphaSpan: number,
  innerBaseAlpha?: number,
  innerAlphaSpan?: number,
): number {
  const safeTarget = Number.isFinite(targetHex) ? targetHex >>> 0 : steadyHex >>> 0;
  const checkInner = innerBaseAlpha !== undefined && innerAlphaSpan !== undefined;
  if (
    isMonotonicFlashTransition(
      steadyHex,
      safeTarget,
      0,
      baseAlpha,
      alphaSpan,
      BOSS_DEATH_FLASH_KNOT_VALUES,
    ) &&
    (!checkInner ||
      isMonotonicFlashTransition(
        steadyHex,
        safeTarget,
        0,
        innerBaseAlpha,
        innerAlphaSpan,
        BOSS_DEATH_FLASH_KNOT_VALUES,
      ))
  ) {
    return safeTarget;
  }
  for (let k = 1; k <= 64; k += 1) {
    const lifted = lerpHexColor(safeTarget, 0xffffff, k / 64);
    if (
      isMonotonicFlashTransition(
        steadyHex,
        lifted,
        0,
        baseAlpha,
        alphaSpan,
        BOSS_DEATH_FLASH_KNOT_VALUES,
      ) &&
      (!checkInner ||
        isMonotonicFlashTransition(
          steadyHex,
          lifted,
          0,
          innerBaseAlpha,
          innerAlphaSpan,
          BOSS_DEATH_FLASH_KNOT_VALUES,
        ))
    ) {
      return lifted;
    }
  }
  return 0xffffff;
}

/**
 * Guarantees Flash-OFF shock rings and origin cues meet WCAG 1.4.11 >= 3.0:1 over #25282f asphalt
 * (using 3.15 ceiling at alpha 0.58 so t=16ms frame 1 stays >= 3.0:1) and preserve strict raw/float/8-bit
 * luminance monotonicity across all 101 flashIntensity steps and all 6 combat audit surfaces for all Tiers 1-4.
 */
function resolveSafeNonFlashRingColor(
  candidateSteadyColor: number | undefined,
  flashRingColor: number,
): number {
  if (candidateSteadyColor === undefined || !Number.isFinite(candidateSteadyColor)) {
    return BOSS_DEATH_NON_FLASH_RING_COLOR;
  }
  const candidate = candidateSteadyColor >>> 0;
  const steadyLum = blendedLuminanceOverAsphalt(candidate, 0.58);
  const steadyCr =
    (Math.max(steadyLum, BOSS_DEATH_ASPHALT_LUMINANCE) + 0.05) /
    (Math.min(steadyLum, BOSS_DEATH_ASPHALT_LUMINANCE) + 0.05);
  if (steadyCr < 3.15) {
    return BOSS_DEATH_NON_FLASH_RING_COLOR;
  }
  if (hexRelativeLuminance(candidate) > hexRelativeLuminance(flashRingColor) + 1e-6) {
    return BOSS_DEATH_NON_FLASH_RING_COLOR;
  }
  if (
    isMonotonicFlashTransition(
      candidate,
      flashRingColor,
      0,
      0.72,
      0.22,
      BOSS_DEATH_FLASH_KNOT_VALUES,
    ) &&
    isMonotonicFlashTransition(
      candidate,
      flashRingColor,
      0,
      0.54,
      0.165,
      BOSS_DEATH_FLASH_KNOT_VALUES,
    ) &&
    isMonotonicFlashTransition(candidate, 0xfde678, 0, 0.72, 0, BOSS_DEATH_FLASH_KNOT_VALUES)
  ) {
    return candidate;
  }
  return BOSS_DEATH_NON_FLASH_RING_COLOR;
}

export function lerpHexColor(fromHex: number, toHex: number, t: number): number {
  const u = clamp01(t);
  const fr = (fromHex >>> 16) & 0xff;
  const fg = (fromHex >>> 8) & 0xff;
  const fb = fromHex & 0xff;
  const tr = (toHex >>> 16) & 0xff;
  const tg = (toHex >>> 8) & 0xff;
  const tb = toHex & 0xff;
  const r = Math.round(fr + (tr - fr) * u) & 0xff;
  const g = Math.round(fg + (tg - fg) * u) & 0xff;
  const b = Math.round(fb + (tb - fb) * u) & 0xff;
  return ((r << 16) | (g << 8) | b) >>> 0;
}

function createEmptyBlast(): MutableBossExplosionBlast {
  return {
    stageIndex: 0,
    stageKind: 'primary_core',
    x: 0,
    y: 0,
    radius: 0,
    startRadius: 0,
    endRadius: 0,
    elapsedMs: 0,
    lifeMs: 1,
    progress: 0,
    alpha: 0,
    coreColor: BOSS_DEATH_NON_FLASH_RING_COLOR,
    outerColor: 0x332a25,
    flashAlpha: 0,
    sparkCount: 0,
    sparkSeedAngle: 0,
  };
}

function createEmptyRing(): MutableBossShockRing {
  return {
    stageIndex: 0,
    stageKind: 'primary_core',
    x: 0,
    y: 0,
    radius: 0,
    startRadius: 0,
    endRadius: 0,
    lineWidth: 2,
    elapsedMs: 0,
    lifeMs: 1,
    progress: 0,
    alpha: 0,
    color: BOSS_DEATH_NON_FLASH_RING_COLOR,
    innerColor: BOSS_DEATH_NON_FLASH_RING_COLOR,
    isNonFlashSilhouette: false,
  };
}

function createEmptyScrap(): MutableScrapDebrisPiece {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    z: 0,
    vz: 0,
    angle: 0,
    angularVel: 0,
    sizeW: 8,
    sizeH: 6,
    kind: 'armor_plate',
    baseColor: SCRAP_BASE_COLORS[0],
    rimColor: SCRAP_RIM_COLORS[0],
    heatRatio: 0,
    settled: true,
    lifeMs: SCRAP_FADE_END_MS,
    elapsedMs: 0,
    alpha: 0,
    bounceCount: 0,
  };
}

function createEmptySmoke(): MutableBossSmokePuff {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 12,
    startRadius: 12,
    endRadius: 36,
    elapsedMs: 0,
    lifeMs: 1100,
    progress: 0,
    alpha: 0,
    sootColor: SMOKE_SOOT_COLORS[0],
    emberColor: SMOKE_EMBER_COLORS[0],
    emberAlpha: 0,
    emberOffsetX: 0,
    emberOffsetY: 0,
  };
}

function createInitialSchedule(): ScheduledDetonation[] {
  return [
    {
      stageIndex: 0,
      stageKind: 'primary_core',
      triggerAtMs: BOSS_DETONATION_TIMESTAMPS_MS[0],
      x: 0,
      y: 0,
      startRadius: 18,
      endRadius: 178,
      blastLifeMs: 520,
      ringLifeMs: 480,
      startLineWidth: 6.5,
      endLineWidth: 1.8,
      shakeMagnitude: 6.2,
      // Stage 0 carries the sole main bright coreGlow (0.54); keep inner hotspot <= 0.08 so combined composite <= 0.62 * flashIntensity
      flashPeak: 0.08,
      flashCoreColor: 0xffb454,
      flashRingColor: 0xff9f43,
      sparkCount: 14,
      smokeCount: 6,
      spawnedVisuals: false,
      emittedEvent: false,
    },
    {
      stageIndex: 1,
      stageKind: 'left_carapace',
      triggerAtMs: BOSS_DETONATION_TIMESTAMPS_MS[1],
      x: 0,
      y: 0,
      startRadius: 14,
      endRadius: 112,
      blastLifeMs: 420,
      ringLifeMs: 390,
      startLineWidth: 4.6,
      endLineWidth: 1.4,
      shakeMagnitude: 3.8,
      // Warm non-strobe molten core (<= 0.24) while keeping full shockwaves, sparks, smoke, and scrap vivid
      flashPeak: 0.14,
      flashCoreColor: 0xff8a3d,
      flashRingColor: 0xf59e0b,
      sparkCount: 9,
      smokeCount: 3,
      spawnedVisuals: false,
      emittedEvent: false,
    },
    {
      stageIndex: 2,
      stageKind: 'right_spine',
      triggerAtMs: BOSS_DETONATION_TIMESTAMPS_MS[2],
      x: 0,
      y: 0,
      startRadius: 14,
      endRadius: 124,
      blastLifeMs: 440,
      ringLifeMs: 410,
      startLineWidth: 4.8,
      endLineWidth: 1.4,
      shakeMagnitude: 4.2,
      flashPeak: 0.18,
      flashCoreColor: 0xff9438,
      flashRingColor: 0xfbbf24,
      sparkCount: 10,
      smokeCount: 3,
      spawnedVisuals: false,
      emittedEvent: false,
    },
    {
      stageIndex: 3,
      stageKind: 'furnace_collapse',
      triggerAtMs: BOSS_DETONATION_TIMESTAMPS_MS[3],
      x: 0,
      y: 0,
      startRadius: 22,
      endRadius: 196,
      blastLifeMs: 510,
      ringLifeMs: 510,
      startLineWidth: 7.4,
      endLineWidth: 2.0,
      shakeMagnitude: 5.4,
      flashPeak: 0.22,
      flashCoreColor: 0xff9e44,
      flashRingColor: 0xfbbf24,
      sparkCount: 12,
      smokeCount: 3,
      spawnedVisuals: false,
      emittedEvent: false,
    },
    {
      stageIndex: 4,
      stageKind: 'sovereign_crown_collapse',
      triggerAtMs: 640,
      x: 0,
      y: 0,
      startRadius: 20,
      endRadius: 186,
      blastLifeMs: 500,
      ringLifeMs: 490,
      startLineWidth: 6.4,
      endLineWidth: 1.8,
      shakeMagnitude: 5.8,
      flashPeak: 0.2,
      flashCoreColor: 0xfbbf24,
      flashRingColor: 0xfde047,
      sparkCount: 12,
      smokeCount: 3,
      spawnedVisuals: false,
      emittedEvent: false,
    },
    {
      stageIndex: 5,
      stageKind: 'finale_supernova',
      triggerAtMs: 880,
      x: 0,
      y: 0,
      startRadius: 26,
      endRadius: 224,
      blastLifeMs: 560,
      ringLifeMs: 540,
      startLineWidth: 7.8,
      endLineWidth: 2.2,
      shakeMagnitude: BOSS_DEATH_MAX_SHAKE_PX,
      flashPeak: 0.22,
      flashCoreColor: 0xfef08a,
      flashRingColor: 0xfbbf24,
      sparkCount: 14,
      smokeCount: 3,
      spawnedVisuals: false,
      emittedEvent: false,
    },
  ];
}

const DEFAULT_STAGE_TEMPLATES: readonly ScheduledDetonation[] = createInitialSchedule();

/**
 * Zero-GC pre-allocated metallic scrap debris pool with 2.5D parabolic bounce physics,
 * road guardrail reflection, incandescent cooling, and smooth asphalt linger/fade.
 */
export class ScrapDebrisPool {
  private readonly slots: MutableScrapDebrisPiece[];
  private readonly meta: ScrapMeta[];
  private readonly activeView: ScrapDebrisPiece[] = [];
  private readonly roadBounds: MutableRoadBounds = {
    left: DEFAULT_ROAD_BOUNDS.left,
    right: DEFAULT_ROAD_BOUNDS.right,
    top: DEFAULT_ROAD_BOUNDS.top,
    bottom: DEFAULT_ROAD_BOUNDS.bottom,
  };
  private activeCount = 0;

  constructor() {
    this.slots = [];
    this.meta = [];
    for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
      this.slots.push(createEmptyScrap());
      this.meta.push({ active: false, fadeStartMs: SCRAP_LINGER_UNTIL_MS });
    }
  }

  getCapacity(): number {
    return BOSS_DEATH_POOL_SCRAP_CAPACITY;
  }

  getActiveCount(): number {
    this.activeCount = syncHealthyTimedView(
      this.meta,
      this.slots,
      this.activeView,
      BOSS_DEATH_POOL_SCRAP_CAPACITY,
    );
    return this.activeCount;
  }

  getActiveView(): readonly ScrapDebrisPiece[] {
    this.activeCount = syncHealthyTimedView(
      this.meta,
      this.slots,
      this.activeView,
      BOSS_DEATH_POOL_SCRAP_CAPACITY,
    );
    return this.activeView;
  }

  reset(): void {
    for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
      const m = this.meta[i];
      const slot = this.slots[i];
      if (m) {
        m.active = false;
      }
      if (slot) {
        slot.alpha = 0;
        slot.heatRatio = 0;
        slot.settled = true;
      }
    }
    this.activeCount = 0;
    this.activeView.length = 0;
  }

  /**
   * Launches a deterministic radial field of pooled metallic scrap pieces (default 36..40; up to 60 with profile).
   */
  launchBurst(
    originX: number,
    originY: number,
    visualRadius: number,
    roadBounds: BossDeathRoadBounds,
    prng: XorShift32,
    requestedCount?: number,
  ): number {
    this.reset();
    sanitizeRoadBounds(roadBounds, this.roadBounds);

    const minX = this.roadBounds.left + SCRAP_ROAD_MARGIN_X;
    const maxX = this.roadBounds.right - SCRAP_ROAD_MARGIN_X;
    const minY = this.roadBounds.top + SCRAP_ROAD_MARGIN_TOP;
    const maxY = this.roadBounds.bottom - SCRAP_ROAD_MARGIN_BOTTOM;
    const centerX = this.roadBounds.left * 0.5 + this.roadBounds.right * 0.5;
    const centerY = this.roadBounds.top * 0.5 + this.roadBounds.bottom * 0.5;

    const safeOriginX =
      Number.isFinite(originX) && Math.abs(originX) <= MAX_FINITE_COORD_ABS ? originX : centerX;
    const safeOriginY =
      Number.isFinite(originY) && Math.abs(originY) <= MAX_FINITE_COORD_ABS ? originY : centerY;
    const safeRadius =
      Number.isFinite(visualRadius) && visualRadius > 0 && visualRadius <= MAX_FINITE_RADIUS
        ? visualRadius
        : DEFAULT_VISUAL_RADIUS;

    const count =
      requestedCount !== undefined && Number.isFinite(requestedCount)
        ? Math.floor(clamp(requestedCount, 1, BOSS_DEATH_POOL_SCRAP_CAPACITY))
        : prng.int(MIN_SCRAP_PIECES, MAX_SCRAP_PIECES);

    const sectorStep = TWO_PI / count;
    const baseAngleOffset = prng.range(0, TWO_PI);

    for (let i = 0; i < count; i += 1) {
      const slot = this.slots[i];
      const m = this.meta[i];
      if (!slot || !m) {
        continue;
      }

      const kind = this.pickScrapKind(i, prng);
      const launchAngle = baseAngleOffset + i * sectorStep + prng.range(-sectorStep * 0.32, sectorStep * 0.32);
      const spawnDist = prng.range(safeRadius * 0.14, safeRadius * 0.62);
      const startX = clampToScrapBounds(
        safeOriginX + Math.cos(launchAngle) * spawnDist,
        minX,
        maxX,
        centerX,
      );
      const startY = clampToScrapBounds(
        safeOriginY + Math.sin(launchAngle) * spawnDist,
        minY,
        maxY,
        centerY,
      );

      let speedMin = 80;
      let speedMax = 215;
      let vzMin = 190;
      let vzMax = 335;
      let sizeW = 10;
      let sizeH = 8;

      switch (kind) {
        case 'armor_plate':
          speedMin = 70;
          speedMax = 175;
          vzMin = 185;
          vzMax = 295;
          sizeW = prng.range(12, 20);
          sizeH = prng.range(7.5, 13);
          break;
        case 'iron_spine':
          speedMin = 85;
          speedMax = 195;
          vzMin = 195;
          vzMax = 315;
          sizeW = prng.range(14, 22);
          sizeH = prng.range(4, 6.5);
          break;
        case 'slag_chunk':
          speedMin = 105;
          speedMax = 235;
          vzMin = 205;
          vzMax = 340;
          sizeW = prng.range(7.5, 12.5);
          sizeH = prng.range(6, 10.5);
          break;
        case 'gear_cog':
          speedMin = 75;
          speedMax = 185;
          vzMin = 190;
          vzMax = 305;
          sizeW = prng.range(9.5, 14);
          sizeH = sizeW;
          break;
        case 'hot_rivet':
          speedMin = 120;
          speedMax = 248;
          vzMin = 210;
          vzMax = 340;
          sizeW = prng.range(4.8, 7.2);
          sizeH = sizeW;
          break;
      }

      const speed = prng.range(speedMin, speedMax);
      const spinSign = (prng.nextUint32() & 1) === 0 ? 1 : -1;
      const baseColor = SCRAP_BASE_COLORS[prng.int(0, SCRAP_BASE_COLORS.length - 1)] ?? SCRAP_BASE_COLORS[0];
      const rimColor = SCRAP_RIM_COLORS[prng.int(0, SCRAP_RIM_COLORS.length - 1)] ?? SCRAP_RIM_COLORS[0];

      slot.x = startX;
      slot.y = startY;
      slot.vx = Math.cos(launchAngle) * speed;
      slot.vy = Math.sin(launchAngle) * speed;
      slot.z = 0;
      slot.vz = prng.range(vzMin, vzMax);
      slot.angle = prng.range(0, TWO_PI);
      slot.angularVel = spinSign * prng.range(4.2, 13.5);
      slot.sizeW = sizeW;
      slot.sizeH = sizeH;
      slot.kind = kind;
      slot.baseColor = baseColor;
      slot.rimColor = rimColor;
      slot.heatRatio = 1;
      slot.settled = false;
      slot.elapsedMs = 0;
      slot.lifeMs = prng.range(2500, SCRAP_FADE_END_MS);
      slot.alpha = 1;
      slot.bounceCount = 0;

      m.active = true;
      m.fadeStartMs = SCRAP_LINGER_UNTIL_MS;
    }

    this.rebuildActiveView();
    return this.activeCount;
  }

  update(dtMs: number): void {
    const dt = Math.min(sanitizeDtMs(dtMs), 60_000);
    let hasAnyActiveMeta = false;
    for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
      const m = this.meta[i];
      if (m && m.active) {
        hasAnyActiveMeta = true;
        break;
      }
    }
    if (!hasAnyActiveMeta) {
      if (this.activeCount !== 0 || this.activeView.length !== 0) {
        this.activeCount = 0;
        this.activeView.length = 0;
      }
      return;
    }
    if (dt === 0) {
      let expiredAny = false;
      let liveCount = 0;
      for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
        const m = this.meta[i];
        const slot = this.slots[i];
        if (!m || !slot || !m.active) {
          continue;
        }
        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          m.active = false;
          slot.elapsedMs = Number.isFinite(slot.lifeMs) && slot.lifeMs > 0 ? slot.lifeMs : 0;
          slot.alpha = 0;
          slot.heatRatio = 0;
          expiredAny = true;
        } else {
          liveCount += 1;
        }
      }
      if (expiredAny || this.activeCount !== liveCount || this.activeView.length !== liveCount) {
        this.rebuildActiveView();
      }
      return;
    }

    // Fast-path O(60) expiration when dt exceeds maximum scrap lifetime (guards huge finite dt & ULP stall)
    if (dt >= SCRAP_FADE_END_MS) {
      this.expireAllActive();
      return;
    }

    // For multi-substep dt, skip stepping completely if every active piece would expire within this dt
    if (dt > MAX_PHYSICS_SUBSTEP_MS) {
      let maxRemainingLifeMs = 0;
      for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
        const m = this.meta[i];
        const slot = this.slots[i];
        if (!m || !slot || !m.active) {
          continue;
        }
        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          continue;
        }
        const rem = slot.lifeMs - slot.elapsedMs;
        if (rem > maxRemainingLifeMs) {
          maxRemainingLifeMs = rem;
        }
      }
      if (maxRemainingLifeMs <= 0 || dt >= maxRemainingLifeMs) {
        this.expireAllActive();
        return;
      }
    }

    const minX = this.roadBounds.left + SCRAP_ROAD_MARGIN_X;
    const maxX = this.roadBounds.right - SCRAP_ROAD_MARGIN_X;
    const minY = this.roadBounds.top + SCRAP_ROAD_MARGIN_TOP;
    const maxY = this.roadBounds.bottom - SCRAP_ROAD_MARGIN_BOTTOM;
    const centerX = this.roadBounds.left * 0.5 + this.roadBounds.right * 0.5;
    const centerY = this.roadBounds.top * 0.5 + this.roadBounds.bottom * 0.5;

    let remaining = dt;
    let substeps = 0;
    let anyActive = true;
    while (remaining > 0 && substeps < MAX_SCRAP_UPDATE_SUBSTEPS) {
      const subDtMs = remaining > MAX_PHYSICS_SUBSTEP_MS ? MAX_PHYSICS_SUBSTEP_MS : remaining;
      const nextRemaining = remaining - subDtMs;
      if (nextRemaining >= remaining) {
        break;
      }
      remaining = nextRemaining;
      substeps += 1;

      const subDtSec = subDtMs * 0.001;
      const airDamp = Math.exp(-SCRAP_AIR_DRAG_PER_SEC * subDtSec);
      const groundDamp = Math.exp(-SCRAP_GROUND_FRICTION_PER_SEC * subDtSec);
      const spinDamp = Math.exp(-SCRAP_SPIN_FRICTION_PER_SEC * subDtSec);

      anyActive = false;
      for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
        const m = this.meta[i];
        const slot = this.slots[i];
        if (!m || !slot || !m.active) {
          continue;
        }

        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          m.active = false;
          slot.elapsedMs = Number.isFinite(slot.lifeMs) && slot.lifeMs > 0 ? slot.lifeMs : 0;
          slot.alpha = 0;
          slot.heatRatio = 0;
          continue;
        }

        slot.elapsedMs += subDtMs;
        if (!Number.isFinite(slot.elapsedMs) || slot.elapsedMs >= slot.lifeMs) {
          m.active = false;
          slot.alpha = 0;
          slot.heatRatio = 0;
          continue;
        }
        anyActive = true;

        if (!slot.settled) {
          slot.x += slot.vx * subDtSec;
          slot.y += slot.vy * subDtSec;
          slot.angle += slot.angularVel * subDtSec;

          if (slot.z > 0 || slot.vz > 0) {
            slot.vx *= airDamp;
            slot.vy *= airDamp;
            slot.z += slot.vz * subDtSec - 0.5 * SCRAP_GRAVITY_PX_PER_SEC2 * subDtSec * subDtSec;
            slot.vz -= SCRAP_GRAVITY_PX_PER_SEC2 * subDtSec;

            if (slot.z <= 0) {
              slot.z = 0;
              const impactSpeed = slot.vz < 0 ? -slot.vz : 0;
              const reboundVz = impactSpeed * SCRAP_BOUNCE_RESTITUTION;
              if (slot.bounceCount < SCRAP_MAX_BOUNCES && reboundVz >= SCRAP_MIN_REBOUND_VZ) {
                slot.vz = reboundVz;
                slot.bounceCount += 1;
                slot.vx *= 0.62;
                slot.vy *= 0.62;
                slot.angularVel *= 0.58;
              } else {
                slot.vz = 0;
                slot.vx *= 0.52;
                slot.vy *= 0.52;
                slot.angularVel *= 0.45;
              }
            }
          } else {
            slot.vx *= groundDamp;
            slot.vy *= groundDamp;
            slot.angularVel *= spinDamp;
          }

          if (minX > maxX) {
            slot.x = centerX;
            slot.vx = 0;
          } else if (slot.x < minX) {
            slot.x = minX;
            slot.vx = Math.abs(slot.vx) * SCRAP_WALL_RESTITUTION;
            slot.angularVel *= -0.7;
          } else if (slot.x > maxX) {
            slot.x = maxX;
            slot.vx = -Math.abs(slot.vx) * SCRAP_WALL_RESTITUTION;
            slot.angularVel *= -0.7;
          }

          if (minY > maxY) {
            slot.y = centerY;
            slot.vy = 0;
          } else if (slot.y < minY) {
            slot.y = minY;
            slot.vy = Math.abs(slot.vy) * SCRAP_WALL_RESTITUTION;
            slot.angularVel *= -0.7;
          } else if (slot.y > maxY) {
            slot.y = maxY;
            slot.vy = -Math.abs(slot.vy) * SCRAP_WALL_RESTITUTION;
            slot.angularVel *= -0.7;
          }

          if (slot.z === 0 && slot.vz === 0) {
            const speedSq = slot.vx * slot.vx + slot.vy * slot.vy;
            if (speedSq < SCRAP_SETTLE_SPEED_SQ && Math.abs(slot.angularVel) < SCRAP_SETTLE_ANGULAR_VEL) {
              slot.vx = 0;
              slot.vy = 0;
              slot.angularVel = 0;
              slot.settled = true;
            }
          }
        }

        slot.heatRatio = clamp01(1 - slot.elapsedMs / SCRAP_COOL_DURATION_MS);

        if (slot.elapsedMs <= m.fadeStartMs) {
          slot.alpha = 1;
        } else {
          const fadeSpan = Math.max(1, slot.lifeMs - m.fadeStartMs);
          const fadeProgress = clamp01((slot.elapsedMs - m.fadeStartMs) / fadeSpan);
          slot.alpha = Math.pow(1 - fadeProgress, 1.15);
        }
      }

      if (!anyActive) {
        break;
      }
    }

    if (remaining > 0 && anyActive) {
      this.expireAllActive();
      return;
    }

    this.rebuildActiveView();
  }

  private expireAllActive(): void {
    for (let i = 0; i < BOSS_DEATH_POOL_SCRAP_CAPACITY; i += 1) {
      const m = this.meta[i];
      const slot = this.slots[i];
      if (!m || !slot || !m.active) {
        continue;
      }
      m.active = false;
      slot.elapsedMs = Number.isFinite(slot.lifeMs) && slot.lifeMs > 0 ? slot.lifeMs : 0;
      slot.alpha = 0;
      slot.heatRatio = 0;
      slot.settled = true;
    }
    this.rebuildActiveView();
  }

  private pickScrapKind(index: number, prng: XorShift32): ScrapDebrisKind {
    // Guarantee all 5 scrap archetypes appear abundantly across the burst
    if (index < SCRAP_KINDS.length * 4) {
      return SCRAP_KINDS[index % SCRAP_KINDS.length] ?? 'armor_plate';
    }
    const roll = prng.nextUint32() % 10;
    if (roll < 3) {
      return 'armor_plate';
    }
    if (roll < 5) {
      return 'iron_spine';
    }
    if (roll < 7) {
      return 'slag_chunk';
    }
    if (roll < 8) {
      return 'gear_cog';
    }
    return 'hot_rivet';
  }

  private rebuildActiveView(): void {
    this.activeCount = syncHealthyTimedView(
      this.meta,
      this.slots,
      this.activeView,
      BOSS_DEATH_POOL_SCRAP_CAPACITY,
      true,
    );
  }
}

/**
 * Pure, deterministic, engine-agnostic, zero-GC pooled Boss Death Spectacle & Scrap Debris Field controller.
 *
 * Orchestrates three layered post-kill phases across ~2600ms:
 * - Stage 1 (0..920ms): 4 staggered detonations (0ms, 135ms, 265ms, 410ms) with shock rings,
 *   bounded secondary shake impulses, and WCAG 2.1 SC 2.3.1 flash-safe glow/silhouette cues.
 * - Stage 2 (0..2600ms): 36..40 pooled 2.5D bouncing metallic scrap pieces clamped to the highway,
 *   cooling from incandescent slag (0..900ms) into high-contrast rimmed iron plates lingering through 2000ms.
 * - Stage 3 (0..1610ms): 14..16 rising dark soot & glowing ember plumes drifting upward behind debris.
 */
export class BossDeathFxController {
  private readonly prng = new XorShift32(DEFAULT_PRNG_SEED);
  private readonly scrapPool = new ScrapDebrisPool();

  private readonly blastSlots: MutableBossExplosionBlast[] = [];
  private readonly blastMeta: BlastMeta[] = [];
  private readonly activeExplosionsView: BossExplosionBlast[] = [];

  private readonly ringSlots: MutableBossShockRing[] = [];
  private readonly ringMeta: RingMeta[] = [];
  private readonly activeRingsView: BossShockRing[] = [];

  private readonly smokeSlots: MutableBossSmokePuff[] = [];
  private readonly smokeMeta: SmokeMeta[] = [];
  private readonly activeSmokeView: BossSmokePuff[] = [];

  private readonly schedule: ScheduledDetonation[] = createInitialSchedule();
  private readonly roadBounds: MutableRoadBounds = {
    left: DEFAULT_ROAD_BOUNDS.left,
    right: DEFAULT_ROAD_BOUNDS.right,
    top: DEFAULT_ROAD_BOUNDS.top,
    bottom: DEFAULT_ROAD_BOUNDS.bottom,
  };
  private readonly a11yScratch: MutableAccessibilitySettings = {
    shakeEnabled: false,
    shakeIntensity: 0,
    flashEnabled: false,
    flashIntensity: 0,
    reducedMotion: false,
  };

  private readonly feedbackScratch: MutableBossDeathStepFeedback = {
    secondaryBlastCount: 0,
    secondaryBlastTriggered: false,
    shakeImpulse: 0,
    shakeMagnitude: 0,
    triggeredStageIndex: -1,
    triggeredBlastX: 0,
    triggeredBlastY: 0,
    coreGlowAlpha: 0,
    coreGlowX: 0,
    coreGlowY: 0,
    coreGlowRadius: 0,
    nonFlashCueAlpha: 0,
    nonFlashCueColor: BOSS_DEATH_NON_FLASH_RING_COLOR,
    nonFlashCueX: 0,
    nonFlashCueY: 0,
    nonFlashCueRadius: 0,
    originCueAlpha: 0,
    originCueColor: BOSS_DEATH_NON_FLASH_RING_COLOR,
    originCueX: 0,
    originCueY: 0,
    originCueRadius: 0,
  };

  private sequenceRunning = false;
  private sequenceElapsedMs = 0;
  private brightCooldownMs = 0;
  private sequenceBrightAllowed = true;
  private originX = 0;
  private originY = 0;
  private originVisualRadius = DEFAULT_VISUAL_RADIUS;
  private activeStageCount = 4;
  private activeCoreGlowCeiling = BOSS_DEATH_MAX_CORE_GLOW_ALPHA;
  private activeCoreGlowPeak = BOSS_DEATH_CORE_GLOW_PEAK_ALPHA;
  private activeMaxShakePx = BOSS_DEATH_MAX_SHAKE_PX;
  private activeNonFlashRingColor = BOSS_DEATH_NON_FLASH_RING_COLOR;

  constructor() {
    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      this.blastSlots.push(createEmptyBlast());
      this.blastMeta.push({
        active: false,
        flashPeak: BOSS_DEATH_MAX_CORE_GLOW_ALPHA,
        flashCoreColor: 0xffb454,
      });
    }
    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      this.ringSlots.push(createEmptyRing());
      this.ringMeta.push({
        active: false,
        startLineWidth: 6,
        endLineWidth: 1.5,
        flashColor: 0xff9f43,
      });
    }
    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      this.smokeSlots.push(createEmptySmoke());
      this.smokeMeta.push({
        active: false,
        peakAlpha: 0.38,
        flashEmberColor: SMOKE_EMBER_COLORS[0],
      });
    }
  }

  private restoreStageFromTemplate(stageIdx: number): ScheduledDetonation | undefined {
    const stage = this.schedule[stageIdx];
    const tpl = DEFAULT_STAGE_TEMPLATES[stageIdx];
    if (!stage || !tpl) {
      return stage;
    }
    stage.stageIndex = tpl.stageIndex;
    stage.stageKind = tpl.stageKind;
    stage.triggerAtMs = tpl.triggerAtMs;
    stage.startRadius = tpl.startRadius;
    stage.endRadius = tpl.endRadius;
    stage.blastLifeMs = tpl.blastLifeMs;
    stage.ringLifeMs = tpl.ringLifeMs;
    stage.startLineWidth = tpl.startLineWidth;
    stage.endLineWidth = tpl.endLineWidth;
    stage.shakeMagnitude = tpl.shakeMagnitude;
    stage.flashPeak = tpl.flashPeak;
    stage.flashCoreColor = tpl.flashCoreColor;
    stage.flashRingColor = tpl.flashRingColor;
    stage.sparkCount = tpl.sparkCount;
    stage.smokeCount = tpl.smokeCount;
    stage.spawnedVisuals = false;
    stage.emittedEvent = false;
    return stage;
  }

  triggerBossDeath(
    x: number,
    y: number,
    visualRadius: number,
    roadBounds: BossDeathRoadBounds,
    seed?: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    deathProfile?: BossDeathProfileOverride,
  ): void {
    const cd = this.brightCooldownMs;
    let allowBright = false;
    if (!Number.isFinite(cd) || cd < 0 || cd > BOSS_DEATH_BRIGHT_COOLDOWN_MS) {
      this.brightCooldownMs = BOSS_DEATH_BRIGHT_COOLDOWN_MS;
      allowBright = false;
    } else if (cd > 0) {
      allowBright = false;
    } else {
      this.brightCooldownMs = BOSS_DEATH_BRIGHT_COOLDOWN_MS;
      allowBright = true;
    }
    this.reset(true);
    this.sequenceBrightAllowed = allowBright;
    sanitizeRoadBounds(roadBounds, this.roadBounds);
    const safeA11y = populateSafeAccessibility(accessibility, this.a11yScratch);

    const centerX = this.roadBounds.left * 0.5 + this.roadBounds.right * 0.5;
    const centerY = this.roadBounds.top * 0.5 + this.roadBounds.bottom * 0.5;
    const safeX = Number.isFinite(x) && Math.abs(x) <= MAX_FINITE_COORD_ABS ? x : centerX;
    const safeY = Number.isFinite(y) && Math.abs(y) <= MAX_FINITE_COORD_ABS ? y : centerY;
    const safeRadius =
      Number.isFinite(visualRadius) && visualRadius > 0 && visualRadius <= MAX_FINITE_RADIUS
        ? visualRadius
        : DEFAULT_VISUAL_RADIUS;

    this.prng.reseed(sanitizeSeed(seed, safeX, safeY));
    this.originX = safeX;
    this.originY = safeY;
    this.originVisualRadius = safeRadius;
    this.sequenceRunning = true;
    this.sequenceElapsedMs = 0;

    if (deathProfile == null || typeof deathProfile !== 'object') {
      this.activeStageCount = 4;
      this.activeCoreGlowCeiling = BOSS_DEATH_MAX_CORE_GLOW_ALPHA;
      this.activeCoreGlowPeak = BOSS_DEATH_CORE_GLOW_PEAK_ALPHA;
      this.activeMaxShakePx = BOSS_DEATH_MAX_SHAKE_PX;
      this.activeNonFlashRingColor = BOSS_DEATH_NON_FLASH_RING_COLOR;

      // Distribute 14..16 smoke puffs across the 4 staged detonations (6 + 3 + 3 + 2..4)
      const totalSmokeBudget = this.prng.int(MIN_SMOKE_PUFFS, MAX_SMOKE_PUFFS);
      const stage3SmokeCount = Math.max(2, totalSmokeBudget - 12);

      const stage0 = this.restoreStageFromTemplate(0);
      const stage1 = this.restoreStageFromTemplate(1);
      const stage2 = this.restoreStageFromTemplate(2);
      const stage3 = this.restoreStageFromTemplate(3);

      if (stage0) {
        stage0.x = safeX;
        stage0.y = safeY;
        stage0.smokeCount = 6;
        stage0.flashCoreColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage0.flashCoreColor,
          0.72,
          0,
          0.34,
          0.1,
        );
        stage0.flashRingColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage0.flashRingColor,
          0.72,
          0.22,
          0.54,
          0.165,
        );
      }
      if (stage1) {
        stage1.x = safeX - safeRadius * 0.55;
        stage1.y = safeY - safeRadius * 0.28;
        stage1.smokeCount = 3;
        stage1.flashCoreColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage1.flashCoreColor,
          0.72,
          0,
          0.34,
          0.1,
        );
        stage1.flashRingColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage1.flashRingColor,
          0.72,
          0.22,
          0.54,
          0.165,
        );
      }
      if (stage2) {
        stage2.x = safeX + safeRadius * 0.52;
        stage2.y = safeY + safeRadius * 0.22;
        stage2.smokeCount = 3;
        stage2.flashCoreColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage2.flashCoreColor,
          0.72,
          0,
          0.34,
          0.1,
        );
        stage2.flashRingColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage2.flashRingColor,
          0.72,
          0.22,
          0.54,
          0.165,
        );
      }
      if (stage3) {
        stage3.x = safeX;
        stage3.y = safeY;
        stage3.smokeCount = stage3SmokeCount;
        stage3.flashCoreColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage3.flashCoreColor,
          0.72,
          0,
          0.34,
          0.1,
        );
        stage3.flashRingColor = resolveSafeFlashTargetColor(
          this.activeNonFlashRingColor,
          stage3.flashRingColor,
          0.72,
          0.22,
          0.54,
          0.165,
        );
      }

      // Launch Stage 2 radial metallic scrap debris immediately on Boss destruction
      this.scrapPool.launchBurst(safeX, safeY, safeRadius, this.roadBounds, this.prng);

      // Spawn Stage 0 (0ms) primary core visuals immediately honoring accessibility so 115ms hitstop frames are flash-safe
      if (stage0) {
        this.spawnDetonationVisuals(stage0, 0, safeA11y);
        stage0.spawnedVisuals = true;
      }

      this.rebuildVisualViews();
      return;
    }

    // Profile-driven multi-tier Boss death spectacle (Tier 1..4: 4..6 stages, up to 56 scrap & 22 smoke, zero drops)
    const rawTimestamps =
      Array.isArray(deathProfile.detonationTimestampsMs) &&
      deathProfile.detonationTimestampsMs.length > 0
        ? deathProfile.detonationTimestampsMs
        : BOSS_DETONATION_TIMESTAMPS_MS;
    const stageCount = Math.floor(clamp(rawTimestamps.length, 1, MAX_SCHEDULED_DETONATION_STAGES));
    this.activeStageCount = stageCount;

    const rawGlowMax =
      deathProfile.maxCoreGlowAlpha !== undefined && Number.isFinite(deathProfile.maxCoreGlowAlpha)
        ? deathProfile.maxCoreGlowAlpha
        : BOSS_DEATH_MAX_CORE_GLOW_ALPHA;
    this.activeCoreGlowCeiling = clamp(rawGlowMax, 0, BOSS_DEATH_MAX_CORE_GLOW_ALPHA);
    this.activeCoreGlowPeak = Math.min(BOSS_DEATH_CORE_GLOW_PEAK_ALPHA, this.activeCoreGlowCeiling);

    const rawShakeMax =
      deathProfile.maxShakePx !== undefined && Number.isFinite(deathProfile.maxShakePx)
        ? deathProfile.maxShakePx
        : BOSS_DEATH_MAX_SHAKE_PX;
    this.activeMaxShakePx = clamp(rawShakeMax, 0, BOSS_DEATH_MAX_SHAKE_PX);
    this.activeNonFlashRingColor = resolveSafeNonFlashRingColor(
      deathProfile.secondaryShockColorSteady,
      deathProfile.secondaryShockColorFlash ?? 0xff9f43,
    );

    const totalSmokeBudget =
      deathProfile.smokeCount !== undefined && Number.isFinite(deathProfile.smokeCount)
        ? Math.floor(clamp(deathProfile.smokeCount, 1, BOSS_DEATH_POOL_SMOKE_CAPACITY))
        : this.prng.int(MIN_SMOKE_PUFFS, MAX_SMOKE_PUFFS);
    const stage0Smoke =
      stageCount === 1
        ? totalSmokeBudget
        : Math.min(totalSmokeBudget, Math.max(1, Math.ceil(totalSmokeBudget * 0.3)));
    const remainingSmoke = Math.max(0, totalSmokeBudget - stage0Smoke);
    const laterStages = Math.max(1, stageCount - 1);
    const baseLaterSmoke = Math.floor(remainingSmoke / laterStages);
    const extraLaterSmoke = remainingSmoke % laterStages;

    for (let i = 0; i < stageCount; i += 1) {
      const stage = this.restoreStageFromTemplate(i);
      if (!stage) {
        continue;
      }
      const ts = rawTimestamps[i];
      stage.triggerAtMs =
        ts !== undefined && Number.isFinite(ts) && ts >= 0
          ? Math.min(ts, MAX_STAGE_TRIGGER_MS)
          : stage.triggerAtMs;
      const customKind = deathProfile.detonationStageKinds?.[i];
      if (customKind !== undefined) {
        stage.stageKind = customKind;
      }
      stage.shakeMagnitude = Math.min(stage.shakeMagnitude, this.activeMaxShakePx);
      if (deathProfile.primaryCoreColorFlash !== undefined) {
        stage.flashCoreColor = deathProfile.primaryCoreColorFlash;
      }
      if (deathProfile.secondaryShockColorFlash !== undefined) {
        stage.flashRingColor = deathProfile.secondaryShockColorFlash;
      }
      stage.flashCoreColor = resolveSafeFlashTargetColor(
        this.activeNonFlashRingColor,
        stage.flashCoreColor,
        0.72,
        0,
        0.34,
        0.1,
      );
      stage.flashRingColor = resolveSafeFlashTargetColor(
        this.activeNonFlashRingColor,
        stage.flashRingColor,
        0.72,
        0.22,
        0.54,
        0.165,
      );

      if (i === 0 || i === stageCount - 1) {
        stage.x = safeX;
        stage.y = safeY;
      } else if (i === 1) {
        stage.x = safeX - safeRadius * 0.55;
        stage.y = safeY - safeRadius * 0.28;
      } else if (i === 2) {
        stage.x = safeX + safeRadius * 0.52;
        stage.y = safeY + safeRadius * 0.22;
      } else if (i === 3) {
        stage.x = safeX - safeRadius * 0.38;
        stage.y = safeY + safeRadius * 0.42;
      } else {
        stage.x = safeX + safeRadius * 0.42;
        stage.y = safeY - safeRadius * 0.36;
      }

      stage.smokeCount =
        i === 0
          ? stage0Smoke
          : baseLaterSmoke + (i - 1 < extraLaterSmoke ? 1 : 0);
    }

    const requestedScrap =
      deathProfile.scrapCount !== undefined && Number.isFinite(deathProfile.scrapCount)
        ? deathProfile.scrapCount
        : undefined;
    this.scrapPool.launchBurst(safeX, safeY, safeRadius, this.roadBounds, this.prng, requestedScrap);

    const stage0 = this.schedule[0];
    if (stage0) {
      this.spawnDetonationVisuals(stage0, 0, safeA11y);
      stage0.spawnedVisuals = true;
    }

    this.rebuildVisualViews();
  }

  update(
    dtMs: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): BossDeathStepFeedback {
    const fb = this.feedbackScratch;
    fb.secondaryBlastCount = 0;
    fb.secondaryBlastTriggered = false;
    fb.shakeImpulse = 0;
    fb.shakeMagnitude = 0;
    fb.triggeredStageIndex = -1;
    fb.triggeredBlastX = this.originX;
    fb.triggeredBlastY = this.originY;
    fb.coreGlowAlpha = 0;
    fb.coreGlowX = this.originX;
    fb.coreGlowY = this.originY;
    fb.coreGlowRadius = 0;
    fb.nonFlashCueAlpha = 0;
    fb.nonFlashCueColor = this.activeNonFlashRingColor;
    fb.nonFlashCueX = this.originX;
    fb.nonFlashCueY = this.originY;
    fb.nonFlashCueRadius = 0;
    fb.originCueAlpha = 0;
    fb.originCueColor = this.activeNonFlashRingColor;
    fb.originCueX = this.originX;
    fb.originCueY = this.originY;
    fb.originCueRadius = 0;

    this.tickBrightCooldown(dtMs);

    if (!this.sequenceRunning) {
      return fb;
    }

    const dt = Math.min(sanitizeDtMs(dtMs), 60_000);
    const safeA11y = populateSafeAccessibility(accessibility, this.a11yScratch);
    const flashIntensity = this.sequenceBrightAllowed ? safeA11y.flashIntensity : 0;
    const flashAllowed = flashIntensity > 0;
    const shakeIntensity = safeA11y.shakeIntensity;
    const shakeAllowed = shakeIntensity > 0;

    // Advance already-active visuals by dt before spawning newly crossed stages
    this.advanceBlasts(dt, flashAllowed, flashIntensity);
    this.advanceRings(dt, flashAllowed, flashIntensity);
    this.advanceSmoke(dt, flashAllowed, flashIntensity);
    this.scrapPool.update(dt);

    if (!Number.isFinite(this.sequenceElapsedMs) || this.sequenceElapsedMs < 0) {
      this.sequenceElapsedMs = 0;
    } else if (this.sequenceElapsedMs > MAX_SEQUENCE_ELAPSED_MS) {
      this.sequenceElapsedMs = MAX_SEQUENCE_ELAPSED_MS;
    }
    this.sequenceElapsedMs = Math.min(MAX_SEQUENCE_ELAPSED_MS, this.sequenceElapsedMs + dt);

    // Evaluate staggered multi-stage detonations (4..6 stages depending on Boss tier)
    let triggeredCount = 0;
    let maxRawShake = 0;
    let lastTriggeredStage = -1;
    let lastBlastX = this.originX;
    let lastBlastY = this.originY;

    for (let i = 0; i < this.activeStageCount; i += 1) {
      const stage = this.schedule[i];
      if (!stage || stage.emittedEvent) {
        continue;
      }
      if (this.sequenceElapsedMs >= stage.triggerAtMs) {
        if (!stage.spawnedVisuals) {
          const excessMs = Math.max(0, this.sequenceElapsedMs - stage.triggerAtMs);
          this.spawnDetonationVisuals(stage, excessMs, safeA11y);
          stage.spawnedVisuals = true;
        }
        stage.emittedEvent = true;
        triggeredCount += 1;
        if (stage.shakeMagnitude > maxRawShake) {
          maxRawShake = stage.shakeMagnitude;
        }
        lastTriggeredStage = stage.stageIndex;
        lastBlastX = stage.x;
        lastBlastY = stage.y;
      }
    }

    this.rebuildVisualViews();

    const appliedShake = shakeAllowed
      ? clamp(maxRawShake * shakeIntensity, 0, this.activeMaxShakePx)
      : 0;

    fb.secondaryBlastCount = triggeredCount;
    fb.secondaryBlastTriggered = triggeredCount > 0;
    fb.shakeImpulse = appliedShake;
    fb.shakeMagnitude = appliedShake;
    fb.triggeredStageIndex = lastTriggeredStage;
    fb.triggeredBlastX = lastBlastX;
    fb.triggeredBlastY = lastBlastY;

    // Compute WCAG 2.1 SC 2.3.1 flash-safe single-envelope incandescent core glow or molten-amber non-flash silhouette cue
    this.populateFeedbackGlowAndCue(fb, flashAllowed, flashIntensity);

    // Check if entire spectacle has completed cleanly
    if (!this.hasPendingOrActiveWork()) {
      this.sequenceRunning = false;
    }

    return fb;
  }

  /**
   * Zero-advance accessibility resync (e.g. toggling [B] Flash-OFF during 115ms boss_kill hitstop freeze
   * or right after triggerBossDeath) without advancing timers, spawning stages, or emitting shakes.
   */
  syncAccessibility(
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): BossDeathStepFeedback {
    const fb = this.feedbackScratch;
    fb.secondaryBlastCount = 0;
    fb.secondaryBlastTriggered = false;
    fb.shakeImpulse = 0;
    fb.shakeMagnitude = 0;
    fb.triggeredStageIndex = -1;
    fb.triggeredBlastX = this.originX;
    fb.triggeredBlastY = this.originY;
    fb.coreGlowAlpha = 0;
    fb.coreGlowX = this.originX;
    fb.coreGlowY = this.originY;
    fb.coreGlowRadius = 0;
    fb.nonFlashCueAlpha = 0;
    fb.nonFlashCueColor = this.activeNonFlashRingColor;
    fb.nonFlashCueX = this.originX;
    fb.nonFlashCueY = this.originY;
    fb.nonFlashCueRadius = 0;
    fb.originCueAlpha = 0;
    fb.originCueColor = this.activeNonFlashRingColor;
    fb.originCueX = this.originX;
    fb.originCueY = this.originY;
    fb.originCueRadius = 0;

    if (!this.sequenceRunning) {
      return fb;
    }

    const safeA11y = populateSafeAccessibility(accessibility, this.a11yScratch);
    const flashIntensity = this.sequenceBrightAllowed ? safeA11y.flashIntensity : 0;
    const flashAllowed = flashIntensity > 0;

    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      const m = this.blastMeta[i];
      const slot = this.blastSlots[i];
      if (m && slot && m.active) {
        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          m.active = false;
          slot.elapsedMs = 0;
          slot.alpha = 0;
          slot.flashAlpha = 0;
          continue;
        }
        this.syncBlastVisuals(slot, m, flashAllowed, flashIntensity);
      }
    }
    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      const m = this.ringMeta[i];
      const slot = this.ringSlots[i];
      if (m && slot && m.active) {
        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          m.active = false;
          slot.elapsedMs = 0;
          slot.alpha = 0;
          continue;
        }
        this.syncRingVisuals(slot, m, flashAllowed, flashIntensity);
      }
    }
    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      const m = this.smokeMeta[i];
      const slot = this.smokeSlots[i];
      if (m && slot && m.active) {
        if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
          m.active = false;
          slot.elapsedMs = 0;
          slot.alpha = 0;
          slot.emberAlpha = 0;
          continue;
        }
        this.syncSmokeVisuals(slot, m, flashAllowed, flashIntensity);
      }
    }

    this.rebuildVisualViews();
    this.populateFeedbackGlowAndCue(fb, flashAllowed, flashIntensity);
    return fb;
  }

  private populateFeedbackGlowAndCue(
    fb: MutableBossDeathStepFeedback,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    const safeElapsedMs =
      Number.isFinite(this.sequenceElapsedMs) && this.sequenceElapsedMs >= 0
        ? this.sequenceElapsedMs
        : BOSS_DEATH_CORE_GLOW_DURATION_MS;
    const withinEnvelope = safeElapsedMs < BOSS_DEATH_CORE_GLOW_DURATION_MS;
    const glowProgress = withinEnvelope
      ? clamp01(safeElapsedMs / BOSS_DEATH_CORE_GLOW_DURATION_MS)
      : 1;
    const envelopeDecay = withinEnvelope ? Math.pow(1 - glowProgress, 3.6) : 0;
    const startGlowRadius = clamp(this.originVisualRadius * 1.05, 24, 48);
    const envelopeRadius = withinEnvelope
      ? clamp(
          lerp(startGlowRadius, BOSS_DEATH_MAX_CORE_GLOW_RADIUS, easeOutBlast(glowProgress)),
          0,
          BOSS_DEATH_MAX_CORE_GLOW_RADIUS,
        )
      : 0;

    // [R26-R1] Monotonic origin silhouette cue active across ALL Flash tiers (0%..100%) on the exact
    // 0..560ms single-envelope timeline, preventing 5%..50% brightness inversion & early shutoff while
    // preserving legacy nonFlashCueAlpha === 0 when flashAllowed=true.
    const steadyCueAlpha = withinEnvelope ? clamp(0.72 * envelopeDecay, 0, 0.72) : 0;
    fb.originCueAlpha = steadyCueAlpha;
    const qOriginFlash = flashAllowed ? quantizeBossFlashKnot(flashIntensity) : 0;
    fb.originCueColor = flashAllowed
      ? lerpLinearHexColor(this.activeNonFlashRingColor, 0xfde678, qOriginFlash)
      : this.activeNonFlashRingColor;
    fb.originCueX = this.originX;
    fb.originCueY = this.originY;
    fb.originCueRadius = steadyCueAlpha > 0 ? envelopeRadius : 0;

    if (flashAllowed) {
      const glowCeiling = this.activeCoreGlowCeiling * flashIntensity;
      if (withinEnvelope) {
        const rawGlowAlpha = this.activeCoreGlowPeak * flashIntensity * envelopeDecay;
        fb.coreGlowAlpha = clamp(rawGlowAlpha, 0, glowCeiling);
        fb.coreGlowX = this.originX;
        fb.coreGlowY = this.originY;
        fb.coreGlowRadius = fb.coreGlowAlpha > 0 ? envelopeRadius : 0;
      } else {
        fb.coreGlowAlpha = 0;
        fb.coreGlowX = this.originX;
        fb.coreGlowY = this.originY;
        fb.coreGlowRadius = 0;
      }
      fb.nonFlashCueAlpha = 0;
      fb.nonFlashCueX = this.originX;
      fb.nonFlashCueY = this.originY;
      fb.nonFlashCueRadius = 0;
    } else {
      // Single-envelope smooth non-flash origin cue sharing the exact 0..560ms decay timeline
      // (zero secondary-stage ~7.3Hz re-spiking and strictly lum(0%) <= lum(50%) <= lum(100%)).
      fb.coreGlowAlpha = 0;
      fb.coreGlowX = this.originX;
      fb.coreGlowY = this.originY;
      fb.coreGlowRadius = 0;
      fb.nonFlashCueAlpha = steadyCueAlpha;
      fb.nonFlashCueX = this.originX;
      fb.nonFlashCueY = this.originY;
      fb.nonFlashCueRadius = steadyCueAlpha > 0 ? envelopeRadius : 0;
    }
  }

  getActiveExplosionsView(): readonly BossExplosionBlast[] {
    syncHealthyTimedView(
      this.blastMeta,
      this.blastSlots,
      this.activeExplosionsView,
      BOSS_DEATH_POOL_BLAST_CAPACITY,
    );
    return this.activeExplosionsView;
  }

  getActiveRingsView(): readonly BossShockRing[] {
    syncHealthyTimedView(
      this.ringMeta,
      this.ringSlots,
      this.activeRingsView,
      BOSS_DEATH_POOL_RING_CAPACITY,
    );
    return this.activeRingsView;
  }

  getActiveScrapView(): readonly ScrapDebrisPiece[] {
    return this.scrapPool.getActiveView();
  }

  getActiveSmokeView(): readonly BossSmokePuff[] {
    syncHealthyTimedView(
      this.smokeMeta,
      this.smokeSlots,
      this.activeSmokeView,
      BOSS_DEATH_POOL_SMOKE_CAPACITY,
    );
    return this.activeSmokeView;
  }

  getSequenceElapsedMs(): number {
    const v = this.sequenceElapsedMs;
    if (!Number.isFinite(v) || v <= 0) {
      return 0;
    }
    return v > MAX_SEQUENCE_ELAPSED_MS ? MAX_SEQUENCE_ELAPSED_MS : v;
  }

  public tickBrightCooldown(dtMs: number): void {
    const safeDt = sanitizeCooldownDtMs(dtMs);
    if (!Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs < 0) {
      this.brightCooldownMs = BOSS_DEATH_BRIGHT_COOLDOWN_MS;
      return;
    }
    const clamped =
      this.brightCooldownMs > BOSS_DEATH_BRIGHT_COOLDOWN_MS
        ? BOSS_DEATH_BRIGHT_COOLDOWN_MS
        : this.brightCooldownMs;
    if (safeDt <= 0 || clamped <= 0) {
      this.brightCooldownMs = clamped === 0 ? 0 : clamped;
      return;
    }
    const next = clamped - safeDt;
    this.brightCooldownMs = next <= 0 ? 0 : next;
  }

  public notifyExternalBrightBurst(
    cooldownMs = BOSS_DEATH_BRIGHT_COOLDOWN_MS,
  ): void {
    const current =
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > BOSS_DEATH_BRIGHT_COOLDOWN_MS
        ? BOSS_DEATH_BRIGHT_COOLDOWN_MS
        : this.brightCooldownMs === 0
          ? 0
          : this.brightCooldownMs;
    const safeCd =
      !Number.isFinite(cooldownMs) || cooldownMs < 0
        ? BOSS_DEATH_BRIGHT_COOLDOWN_MS
        : cooldownMs > BOSS_DEATH_BRIGHT_COOLDOWN_MS
          ? BOSS_DEATH_BRIGHT_COOLDOWN_MS
          : cooldownMs === 0
            ? 0
            : cooldownMs;
    this.brightCooldownMs = current >= safeCd ? current : safeCd;
  }

  public getBrightCooldownRemainingMs(): number {
    if (
      !Number.isFinite(this.brightCooldownMs) ||
      this.brightCooldownMs < 0 ||
      this.brightCooldownMs > BOSS_DEATH_BRIGHT_COOLDOWN_MS
    ) {
      return BOSS_DEATH_BRIGHT_COOLDOWN_MS;
    }
    return this.brightCooldownMs === 0 ? 0 : this.brightCooldownMs;
  }

  public hasActiveBrightCooldown(): boolean {
    return !Number.isFinite(this.brightCooldownMs) || this.brightCooldownMs !== 0;
  }

  isActive(): boolean {
    return this.sequenceRunning && this.hasPendingOrActiveWork();
  }

  public reset(preserveCooldown = false): void {
    this.sequenceRunning = false;
    this.sequenceElapsedMs = 0;
    if (preserveCooldown === true) {
      if (
        !Number.isFinite(this.brightCooldownMs) ||
        this.brightCooldownMs < 0 ||
        this.brightCooldownMs > BOSS_DEATH_BRIGHT_COOLDOWN_MS
      ) {
        this.brightCooldownMs = BOSS_DEATH_BRIGHT_COOLDOWN_MS;
      } else if (this.brightCooldownMs === 0) {
        this.brightCooldownMs = 0;
      }
      this.sequenceBrightAllowed = this.brightCooldownMs === 0;
    } else {
      this.brightCooldownMs = 0;
      this.sequenceBrightAllowed = true;
    }
    this.activeStageCount = 4;
    this.activeCoreGlowCeiling = BOSS_DEATH_MAX_CORE_GLOW_ALPHA;
    this.activeCoreGlowPeak = BOSS_DEATH_CORE_GLOW_PEAK_ALPHA;
    this.activeMaxShakePx = BOSS_DEATH_MAX_SHAKE_PX;
    this.activeNonFlashRingColor = BOSS_DEATH_NON_FLASH_RING_COLOR;

    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      const m = this.blastMeta[i];
      if (m) {
        m.active = false;
      }
    }
    this.activeExplosionsView.length = 0;

    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      const m = this.ringMeta[i];
      if (m) {
        m.active = false;
      }
    }
    this.activeRingsView.length = 0;

    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      const m = this.smokeMeta[i];
      if (m) {
        m.active = false;
      }
    }
    this.activeSmokeView.length = 0;

    for (let i = 0; i < this.schedule.length; i += 1) {
      const stage = this.schedule[i];
      if (stage) {
        stage.spawnedVisuals = false;
        stage.emittedEvent = false;
      }
    }

    this.scrapPool.reset();

    const fb = this.feedbackScratch;
    fb.secondaryBlastCount = 0;
    fb.secondaryBlastTriggered = false;
    fb.shakeImpulse = 0;
    fb.shakeMagnitude = 0;
    fb.triggeredStageIndex = -1;
    fb.triggeredBlastX = 0;
    fb.triggeredBlastY = 0;
    fb.coreGlowAlpha = 0;
    fb.coreGlowX = 0;
    fb.coreGlowY = 0;
    fb.coreGlowRadius = 0;
    fb.nonFlashCueAlpha = 0;
    fb.nonFlashCueColor = BOSS_DEATH_NON_FLASH_RING_COLOR;
    fb.nonFlashCueX = 0;
    fb.nonFlashCueY = 0;
    fb.nonFlashCueRadius = 0;
    fb.originCueAlpha = 0;
    fb.originCueColor = BOSS_DEATH_NON_FLASH_RING_COLOR;
    fb.originCueX = 0;
    fb.originCueY = 0;
    fb.originCueRadius = 0;
  }

  private hasPendingOrActiveWork(): boolean {
    if (
      this.getActiveExplosionsView().length > 0 ||
      this.getActiveRingsView().length > 0 ||
      this.getActiveSmokeView().length > 0 ||
      this.scrapPool.getActiveCount() > 0
    ) {
      return true;
    }
    for (let i = 0; i < this.activeStageCount; i += 1) {
      const stage = this.schedule[i];
      if (stage && !stage.emittedEvent) {
        return true;
      }
    }
    return false;
  }

  private spawnDetonationVisuals(
    stage: ScheduledDetonation,
    initialElapsedMs: number,
    accessibility: AccessibilitySettings,
  ): void {
    const rm = accessibility?.reducedMotion === true;
    const rawFlashIntensity =
      !rm && accessibility != null && typeof accessibility === 'object'
        ? resolveSafeIntensity01(accessibility.flashEnabled, accessibility.flashIntensity)
        : 0;
    const flashIntensity = this.sequenceBrightAllowed ? rawFlashIntensity : 0;
    const flashAllowed = flashIntensity > 0;

    this.spawnBlastSlot(stage, initialElapsedMs, flashAllowed, flashIntensity);
    this.spawnRingSlot(stage, initialElapsedMs, flashAllowed, flashIntensity);
    this.spawnSmokePuffsForStage(stage, initialElapsedMs, flashAllowed, flashIntensity);
  }

  private spawnBlastSlot(
    stage: ScheduledDetonation,
    initialElapsedMs: number,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    if (initialElapsedMs >= stage.blastLifeMs) {
      return;
    }
    const idx = this.acquireBlastIndex();
    const slot = this.blastSlots[idx];
    const m = this.blastMeta[idx];
    if (!slot || !m) {
      return;
    }

    m.active = true;
    m.flashPeak = stage.flashPeak;
    m.flashCoreColor = stage.flashCoreColor;

    slot.stageIndex = stage.stageIndex;
    slot.stageKind = stage.stageKind;
    slot.x = stage.x;
    slot.y = stage.y;
    slot.startRadius = stage.startRadius;
    slot.endRadius = stage.endRadius;
    slot.elapsedMs = initialElapsedMs;
    slot.lifeMs = stage.blastLifeMs;
    slot.sparkCount = stage.sparkCount;
    slot.sparkSeedAngle = this.prng.range(0, TWO_PI);

    this.syncBlastVisuals(slot, m, flashAllowed, flashIntensity);
  }

  private spawnRingSlot(
    stage: ScheduledDetonation,
    initialElapsedMs: number,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    if (initialElapsedMs >= stage.ringLifeMs) {
      return;
    }
    const idx = this.acquireRingIndex();
    const slot = this.ringSlots[idx];
    const m = this.ringMeta[idx];
    if (!slot || !m) {
      return;
    }

    m.active = true;
    m.startLineWidth = stage.startLineWidth;
    m.endLineWidth = stage.endLineWidth;
    m.flashColor = stage.flashRingColor;

    slot.stageIndex = stage.stageIndex;
    slot.stageKind = stage.stageKind;
    slot.x = stage.x;
    slot.y = stage.y;
    slot.startRadius = stage.startRadius;
    slot.endRadius = stage.endRadius;
    slot.elapsedMs = initialElapsedMs;
    slot.lifeMs = stage.ringLifeMs;

    this.syncRingVisuals(slot, m, flashAllowed, flashIntensity);
  }

  private spawnSmokePuffsForStage(
    stage: ScheduledDetonation,
    initialElapsedMs: number,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    const minX = this.roadBounds.left + 8;
    const maxX = this.roadBounds.right - 8;
    const minY = this.roadBounds.top + 8;
    const maxY = this.roadBounds.bottom - 12;
    const centerX = this.roadBounds.left * 0.5 + this.roadBounds.right * 0.5;
    const centerY = this.roadBounds.top * 0.5 + this.roadBounds.bottom * 0.5;
    const spreadRadius = Math.max(12, this.originVisualRadius * 0.65);

    for (let k = 0; k < stage.smokeCount; k += 1) {
      const idx = this.acquireSmokeIndex();
      if (idx === -1) {
        break;
      }
      const slot = this.smokeSlots[idx];
      const m = this.smokeMeta[idx];
      if (!slot || !m) {
        continue;
      }

      const lifeMs = this.prng.range(1050, 1200);
      if (initialElapsedMs >= lifeMs) {
        continue;
      }

      const ang = this.prng.range(0, TWO_PI);
      const dist = this.prng.range(4, spreadRadius);
      const startX = clampToScrapBounds(stage.x + Math.cos(ang) * dist, minX, maxX, centerX);
      const startY = clampToScrapBounds(stage.y + Math.sin(ang) * dist * 0.75, minY, maxY, centerY);

      const vx = this.prng.range(-15, 15);
      const vy = -this.prng.range(18, 42);
      const dtSec = initialElapsedMs * 0.001;
      const damp = dtSec > 0 ? Math.exp(-1.4 * dtSec) : 1;

      const startRadius = this.prng.range(10, 18);
      const endRadius = this.prng.range(28, 48);
      const sootColor =
        SMOKE_SOOT_COLORS[this.prng.int(0, SMOKE_SOOT_COLORS.length - 1)] ?? SMOKE_SOOT_COLORS[0];
      const flashEmberColor =
        SMOKE_EMBER_COLORS[this.prng.int(0, SMOKE_EMBER_COLORS.length - 1)] ??
        SMOKE_EMBER_COLORS[0];

      m.active = true;
      m.peakAlpha = this.prng.range(0.3, 0.44);
      m.flashEmberColor = flashEmberColor;

      slot.x = clampToScrapBounds(startX + vx * dtSec, minX, maxX, centerX);
      slot.y = clampToScrapBounds(startY + vy * dtSec, minY, maxY, centerY);
      slot.vx = vx * damp;
      slot.vy = vy * damp;
      slot.startRadius = startRadius;
      slot.endRadius = endRadius;
      slot.elapsedMs = initialElapsedMs;
      slot.lifeMs = lifeMs;
      slot.sootColor = sootColor;
      slot.emberOffsetX = this.prng.range(-10, 10);
      slot.emberOffsetY = this.prng.range(-8, 8);

      this.syncSmokeVisuals(slot, m, flashAllowed, flashIntensity);
    }
  }

  private advanceBlasts(dtMs: number, flashAllowed: boolean, flashIntensity: number): void {
    for (let i = 0; i < BOSS_DEATH_POOL_BLAST_CAPACITY; i += 1) {
      const m = this.blastMeta[i];
      const slot = this.blastSlots[i];
      if (!m || !slot || !m.active) {
        continue;
      }
      if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
        m.active = false;
        slot.elapsedMs = 0;
        slot.alpha = 0;
        slot.flashAlpha = 0;
        continue;
      }
      slot.elapsedMs += dtMs;
      if (!Number.isFinite(slot.elapsedMs) || slot.elapsedMs >= slot.lifeMs) {
        m.active = false;
        slot.alpha = 0;
        slot.flashAlpha = 0;
        continue;
      }
      this.syncBlastVisuals(slot, m, flashAllowed, flashIntensity);
    }
  }

  private syncBlastVisuals(
    slot: MutableBossExplosionBlast,
    meta: BlastMeta,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(slot.elapsedMs / slot.lifeMs);
    const eased = easeOutBlast(progress);
    slot.progress = progress;
    slot.radius = lerp(slot.startRadius, slot.endRadius, eased);
    slot.alpha = Math.pow(1 - progress, 1.35);

    if (flashAllowed) {
      const rawFlash = meta.flashPeak * flashIntensity * Math.pow(1 - progress, 1.75);
      slot.flashAlpha = clamp(rawFlash, 0, this.activeCoreGlowCeiling * flashIntensity);
      const qFlash = quantizeBossFlashKnot(flashIntensity);
      const qOuter = quantizeMacroStep(flashIntensity, BOSS_DEATH_OUTER_MACRO_STEPS);
      slot.coreColor = lerpLinearHexColor(this.activeNonFlashRingColor, meta.flashCoreColor, qFlash);
      slot.outerColor = lerpLinearHexColor(
        BOSS_DEATH_NON_FLASH_OUTER_COLOR,
        BOSS_DEATH_FLASH_OUTER_COLOR,
        qOuter,
      );
    } else {
      slot.flashAlpha = 0;
      slot.coreColor = this.activeNonFlashRingColor;
      slot.outerColor = BOSS_DEATH_NON_FLASH_OUTER_COLOR;
    }
  }

  private advanceRings(dtMs: number, flashAllowed: boolean, flashIntensity: number): void {
    for (let i = 0; i < BOSS_DEATH_POOL_RING_CAPACITY; i += 1) {
      const m = this.ringMeta[i];
      const slot = this.ringSlots[i];
      if (!m || !slot || !m.active) {
        continue;
      }
      if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
        m.active = false;
        slot.elapsedMs = 0;
        slot.alpha = 0;
        continue;
      }
      slot.elapsedMs += dtMs;
      if (!Number.isFinite(slot.elapsedMs) || slot.elapsedMs >= slot.lifeMs) {
        m.active = false;
        slot.alpha = 0;
        continue;
      }
      this.syncRingVisuals(slot, m, flashAllowed, flashIntensity);
    }
  }

  private syncRingVisuals(
    slot: MutableBossShockRing,
    meta: RingMeta,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(slot.elapsedMs / slot.lifeMs);
    const eased = easeOutBlast(progress);
    slot.progress = progress;
    slot.radius = lerp(slot.startRadius, slot.endRadius, eased);
    slot.lineWidth = lerp(meta.startLineWidth, meta.endLineWidth, progress);

    if (flashAllowed) {
      slot.isNonFlashSilhouette = false;
      const qFlash = quantizeBossFlashKnot(flashIntensity);
      // Smoothly interpolate steady -> flash color on synchronized macro-steps (zero-GC) so
      // 0%->1% onset stays < 0.03, all 101 steps across all 6 surfaces have zero float/8-bit inversions,
      // and the drawn inner shock ring meets WCAG 1.4.11 >= 3.0:1 across the entire >0%..100% range.
      const ringColor = lerpLinearHexColor(this.activeNonFlashRingColor, meta.flashColor, qFlash);
      slot.color = ringColor;
      slot.innerColor = ringColor;
      // Floor 0.72 keeps 1%..100% flash >= 3.48:1 over #333845 lane dash and strictly monotonic 0%..100% (R43-J3);
      // 0.75 exponent sustains WCAG >= 3.0:1 visibility through mid-detonation t=240ms across all Flash tiers (R26-R1).
      slot.alpha = (0.72 + 0.22 * qFlash) * Math.pow(1 - progress, 0.75);
    } else {
      slot.isNonFlashSilhouette = true;
      slot.color = this.activeNonFlashRingColor;
      slot.innerColor = this.activeNonFlashRingColor;
      // 0xd4a56a @ 0.72 over #333845 lane dash = 3.49:1 (WCAG >= 3.0:1, R43-J3); exponent 0.75 matches flash decay
      // so lum(0%) <= lum(50%) <= lum(100%) holds across the entire progress in [0, 1] lifetime and CR >= 3.0:1 at t=240ms.
      slot.alpha = 0.72 * Math.pow(1 - progress, 0.75);
    }
  }

  private advanceSmoke(dtMs: number, flashAllowed: boolean, flashIntensity: number): void {
    const dtSec = dtMs * 0.001;
    const damp = dtSec > 0 ? Math.exp(-1.4 * dtSec) : 1;
    const minX = this.roadBounds.left + 8;
    const maxX = this.roadBounds.right - 8;
    const minY = this.roadBounds.top + 8;
    const maxY = this.roadBounds.bottom - 12;
    const centerX = this.roadBounds.left * 0.5 + this.roadBounds.right * 0.5;
    const centerY = this.roadBounds.top * 0.5 + this.roadBounds.bottom * 0.5;

    for (let i = 0; i < BOSS_DEATH_POOL_SMOKE_CAPACITY; i += 1) {
      const m = this.smokeMeta[i];
      const slot = this.smokeSlots[i];
      if (!m || !slot || !m.active) {
        continue;
      }
      if (isPoolSlotTimePoisonedOrExpired(slot.elapsedMs, slot.lifeMs)) {
        m.active = false;
        slot.elapsedMs = 0;
        slot.alpha = 0;
        slot.emberAlpha = 0;
        continue;
      }
      slot.elapsedMs += dtMs;
      if (!Number.isFinite(slot.elapsedMs) || slot.elapsedMs >= slot.lifeMs) {
        m.active = false;
        slot.alpha = 0;
        slot.emberAlpha = 0;
        continue;
      }

      if (dtSec > 0) {
        slot.x = clampToScrapBounds(slot.x + slot.vx * dtSec, minX, maxX, centerX);
        slot.y = clampToScrapBounds(slot.y + slot.vy * dtSec, minY, maxY, centerY);
        slot.vx *= damp;
        slot.vy *= damp;
      }

      this.syncSmokeVisuals(slot, m, flashAllowed, flashIntensity);
    }
  }

  private syncSmokeVisuals(
    slot: MutableBossSmokePuff,
    meta: SmokeMeta,
    flashAllowed: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(slot.elapsedMs / slot.lifeMs);
    slot.progress = progress;
    const easedRadius = 1 - (1 - progress) * (1 - progress);
    slot.radius = lerp(slot.startRadius, slot.endRadius, easedRadius);

    // Smooth fade-in over first 12% and atmospheric fade-out afterward, capped <= 0.44
    const fadeIn = progress < 0.12 ? progress / 0.12 : 1;
    const fadeOut = Math.pow(1 - progress, 1.35);
    slot.alpha = clamp(meta.peakAlpha * fadeIn * fadeOut, 0, 0.44);

    const emberProgress = clamp01(progress / 0.68);
    const emberFalloff = Math.pow(1 - emberProgress, 1.6);
    if (flashAllowed) {
      const qEmber = quantizeMacroStep(flashIntensity, BOSS_DEATH_SMOKE_EMBER_MACRO_STEPS);
      slot.emberColor = lerpLinearHexColor(
        BOSS_DEATH_NON_FLASH_EMBER_COLOR,
        meta.flashEmberColor,
        qEmber,
      );
      // Smooth synchronized monotonic ramp: 0% (0.30) -> 50% (0.49) -> 100% (0.68), zero 0%->1% cliff.
      slot.emberAlpha = clamp((0.3 + 0.38 * qEmber) * emberFalloff, 0, 0.68);
    } else {
      slot.emberColor = BOSS_DEATH_NON_FLASH_EMBER_COLOR;
      slot.emberAlpha = clamp(0.3 * emberFalloff, 0, 0.3);
    }
  }

  private acquireBlastIndex(): number {
    return acquireTimedSlotIndex(
      this.blastMeta,
      this.blastSlots,
      BOSS_DEATH_POOL_BLAST_CAPACITY,
      true,
    );
  }

  private acquireRingIndex(): number {
    return acquireTimedSlotIndex(
      this.ringMeta,
      this.ringSlots,
      BOSS_DEATH_POOL_RING_CAPACITY,
      true,
    );
  }

  private acquireSmokeIndex(): number {
    return acquireTimedSlotIndex(
      this.smokeMeta,
      this.smokeSlots,
      BOSS_DEATH_POOL_SMOKE_CAPACITY,
      false,
    );
  }

  private rebuildVisualViews(): void {
    syncHealthyTimedView(
      this.blastMeta,
      this.blastSlots,
      this.activeExplosionsView,
      BOSS_DEATH_POOL_BLAST_CAPACITY,
      true,
    );
    syncHealthyTimedView(
      this.ringMeta,
      this.ringSlots,
      this.activeRingsView,
      BOSS_DEATH_POOL_RING_CAPACITY,
      true,
    );
    syncHealthyTimedView(
      this.smokeMeta,
      this.smokeSlots,
      this.activeSmokeView,
      BOSS_DEATH_POOL_SMOKE_CAPACITY,
      true,
    );
  }
}
