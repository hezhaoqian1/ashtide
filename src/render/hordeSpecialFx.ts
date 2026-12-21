import {
  DEFAULT_ACCESSIBILITY,
  MAX_SAFE_VISUAL_TIME_MS,
  clamp,
  clamp01,
  lerp,
  sanitizeCooldownDtMs,
  sanitizeVisualTimeSec,
  type AccessibilitySettings,
} from './config';

/** Reference asphalt tone used for WCAG contrast budgets. */
export const HORDE_FX_ASPHALT_HEX = 0x25282f;

export const MAX_ACID_SPIT_BOLTS = 16;
export const ACID_SPIT_TRAVEL_MS = 190;
export const ACID_SPIT_FADE_MS = 210;
export const ACID_SPIT_LIFE_MS = 400;
export const ACID_SPIT_MUZZLE_MS = 140;

export const MAX_SPLIT_POD_BURSTS = 12;
export const SPLIT_POD_LIFE_MS = 280;

export const MAX_VOLATILE_DETONATIONS = 10;
export const VOLATILE_DETONATE_LIFE_MS = 320;

export const MAX_ENRAGE_IGNITIONS = 10;
export const ENRAGE_IGNITION_LIFE_MS = 340;

/** Horde-wide & per-pool WCAG 2.1 SC 2.3.1 refractory cooldown (340 ms => <= 2.94 Hz < 3.0 Hz) for bright bursts. */
export const HORDE_BRIGHT_COOLDOWN_MS = 340;

export const ACID_SPIT_FLASH_BOLT_COLOR = 0xa3e635;
export const ACID_SPIT_NON_FLASH_BOLT_COLOR = 0x9cd900;
export const ACID_SPIT_FLASH_CORE_COLOR = 0xecfccb;
export const ACID_SPIT_NON_FLASH_CORE_COLOR = 0x84cc16;

export const HEAT_SPIT_FLASH_BOLT_COLOR = 0xfdba74;
export const HEAT_SPIT_NON_FLASH_BOLT_COLOR = 0xe8aa48;
export const HEAT_SPIT_FLASH_CORE_COLOR = 0xfef08a;
export const HEAT_SPIT_NON_FLASH_CORE_COLOR = 0xd99226;

export const SPLIT_POD_FLASH_RING_COLOR = 0xf0abfc;
export const SPLIT_POD_NON_FLASH_RING_COLOR = 0xccb2e6;
export const SPLIT_POD_FLASH_FILAMENT_COLOR = 0xf0abfc;
export const SPLIT_POD_NON_FLASH_FILAMENT_COLOR = 0xccb2e6;

export const VOLATILE_DETONATE_FLASH_RING_COLOR = 0xfdba74;
export const VOLATILE_DETONATE_NON_FLASH_RING_COLOR = 0xe8aa48;
export const VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR = 0xfde047;
export const VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR = 0xe8c010;

export const ENRAGE_IGNITION_FLASH_RING_COLOR = 0xfca5a5;
export const ENRAGE_IGNITION_NON_FLASH_RING_COLOR = 0xf28c8c;
export const ENRAGE_IGNITION_FLASH_SPARK_COLOR = 0xfde047;
export const ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR = 0xd9a838;

/** Continuous combat-state pulse rates strictly below 2.0 Hz (WCAG 2.1 SC 2.3.1). */
export const BULWARK_AURA_PULSE_HZ = 1.35;
export const BULWARK_AURA_MAX_FILL_ALPHA = 0.14;
export const VOLATILE_CORE_PULSE_HZ = 1.8;
export const VOLATILE_CORE_MAX_ALPHA = 0.54;
export const ENRAGED_PULSE_HZ = 1.75;

const TWO_PI = Math.PI * 2;

function isPoisonedOrExpiredSlot(elapsedMs: number, lifeMs: number): boolean {
  return (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    !Number.isFinite(lifeMs) ||
    lifeMs <= 0 ||
    elapsedMs >= lifeMs
  );
}

function syncHealthyViewInPlace<T>(
  metaList: readonly PoolSlotMeta[],
  slotList: readonly T[],
  view: T[],
  capacity: number,
  lifeMs: number,
): void {
  let needsFilter = false;
  let liveCount = 0;
  for (let i = 0; i < capacity; i += 1) {
    const meta = metaList[i];
    if (!meta || !meta.active) {
      continue;
    }
    if (isPoisonedOrExpiredSlot(meta.elapsedMs, lifeMs)) {
      needsFilter = true;
    } else {
      liveCount += 1;
    }
  }
  if (needsFilter || liveCount !== view.length) {
    view.length = 0;
    for (let i = 0; i < capacity; i += 1) {
      const meta = metaList[i];
      const slot = slotList[i];
      if (meta && slot && meta.active && !isPoisonedOrExpiredSlot(meta.elapsedMs, lifeMs)) {
        view.push(slot);
      }
    }
  }
}

const ACID_SPIT_TAIL_LAG = 0.36;
const ACID_SPIT_IMPACT_TRIGGER_PROGRESS = 0.9;
const ACID_SPIT_IMPACT_START_MS = ACID_SPIT_TRAVEL_MS * ACID_SPIT_IMPACT_TRIGGER_PROGRESS;
const ACID_SPIT_IMPACT_SPAN_MS = ACID_SPIT_LIFE_MS - ACID_SPIT_IMPACT_START_MS;
const ACID_SPIT_IMPACT_START_RADIUS = 8;
const ACID_SPIT_IMPACT_END_RADIUS = 34;

const ACID_SPIT_NON_FLASH_TRAIL_PEAK = 0.64;
const HEAT_SPIT_NON_FLASH_TRAIL_PEAK = 0.72;
const ACID_SPIT_FLASH_TRAIL_MAX = 0.92;
const ACID_SPIT_FLASH_CORE_MAX = 0.85;
const ACID_SPIT_NON_FLASH_MUZZLE_PEAK = 0.66;
const HEAT_SPIT_NON_FLASH_MUZZLE_PEAK = 0.78;
const ACID_SPIT_FLASH_MUZZLE_MAX = 0.9;
const ACID_SPIT_NON_FLASH_IMPACT_PEAK = 0.62;
const HEAT_SPIT_NON_FLASH_IMPACT_PEAK = 0.72;
const ACID_SPIT_FLASH_IMPACT_MAX = 0.9;

const SPLIT_POD_DEFAULT_RADIUS = 15;
const SPLIT_POD_NON_FLASH_ALPHA_PEAK = 0.72;
const SPLIT_POD_FLASH_ALPHA_MAX = 0.96;
const SPLIT_POD_MAX_CORE_ALPHA = 0.55;

const SPLIT_FAN_ANGLE_RAD = (55 * Math.PI) / 180;
const SPLIT_FAN_SIN = Math.sin(SPLIT_FAN_ANGLE_RAD);
const SPLIT_FAN_COS = Math.cos(SPLIT_FAN_ANGLE_RAD);

const SPLIT_FAN_TWO_ANGLE_RAD = (48 * Math.PI) / 180;
const SPLIT_FAN_TWO_SIN = Math.sin(SPLIT_FAN_TWO_ANGLE_RAD);
const SPLIT_FAN_TWO_COS = Math.cos(SPLIT_FAN_TWO_ANGLE_RAD);

const VOLATILE_DETONATE_DEFAULT_RADIUS = 16;
const VOLATILE_DETONATE_NON_FLASH_ALPHA_PEAK = 0.72;
const VOLATILE_DETONATE_FLASH_ALPHA_MAX = 0.96;
const VOLATILE_DETONATE_NON_FLASH_HEAT_ALPHA_PEAK = 0.63;
const VOLATILE_DETONATE_FLASH_HEAT_ALPHA_MAX = 0.94;
const VOLATILE_DETONATE_MAX_CORE_ALPHA = 0.54;

const ENRAGE_IGNITION_DEFAULT_RADIUS = 18;
const ENRAGE_IGNITION_NON_FLASH_ALPHA_PEAK = 0.87;
const ENRAGE_IGNITION_FLASH_ALPHA_MAX = 0.96;
const ENRAGE_IGNITION_MAX_CORE_ALPHA = 0.52;

/** Calm peak alpha cap for cooldown-throttled (!bright) rapid repeats (single & 2x-stacked |ΔL| < 0.09 over #181c23..#4e5460 + 0/1/2x Bulwark/Warder auras + #bc8025). */
export const HORDE_THROTTLED_PEAK_ALPHA = 0.14;
/** Calm peak alpha cap for cooldown-throttled (`!slot.bright`) and sliding-window-throttled (`!impactBright`) heat spit impacts (stays |ΔL| < 0.09 even after scene heat boost). */
const HEAT_SPIT_THROTTLED_IMPACT_PEAK = 0.12;
const BRIGHT_WINDOW_MS = 1000;
const BRIGHT_WINDOW_EPS_MS = 1e-6;
const BRIGHT_ONSET_INIT_MS = -10000;
const HORDE_CLOCK_REBASE_MS = 1e9;

const BULWARK_RIM_STEADY_COLOR = 0x64d4ec;
const BULWARK_RIM_FLASH_COLOR = 0x67e8f9;
const BULWARK_FILL_STEADY_COLOR = 0x38bdf8;
const BULWARK_FILL_FLASH_COLOR = 0x67e8f9;
const BULWARK_MEMBER_RIM_STEADY_COLOR = 0x72d0ee;
const BULWARK_MEMBER_RIM_FLASH_COLOR = 0x7dd3fc;

const VOLATILE_OUTER_STEADY_COLOR = 0xf2a63c;
const VOLATILE_OUTER_FLASH_COLOR = 0xfcb852;
const VOLATILE_CORE_STEADY_COLOR = 0xead87a;
const VOLATILE_CORE_FLASH_COLOR = 0xfef08a;

const ENRAGED_VENT_STEADY_COLOR = 0xebce42;
const ENRAGED_VENT_FLASH_COLOR = 0xfde047;
const ENRAGED_VENT_MAX_ALPHA = 0.55;
const ENRAGED_WAKE_STEADY_COLOR = 0xf2b454;
const ENRAGED_WAKE_FLASH_COLOR = 0xffc478;
const ENRAGED_RIM_STEADY_COLOR = 0xf49494;
const ENRAGED_RIM_FLASH_COLOR = 0xfca5a5;

export interface SwarmLodVisualFlags {
  readonly hasBulwarkAura?: boolean;
  readonly isEnraged?: boolean;
  readonly hasHeatAttack?: boolean;
  readonly isVolatile?: boolean;
}

export interface SwarmLodVisualStyle {
  readonly eyeColor: number;
  readonly eyeHighlightColor: number;
  readonly spineColor: number;
  readonly accentColor: number;
  readonly isSpitter: boolean;
  readonly isSplitter: boolean;
  readonly isMite: boolean;
  readonly isHeatSpitter?: boolean;
  readonly isVolatile?: boolean;
  readonly isBulwark?: boolean;
  readonly isEnraged?: boolean;
  readonly isHeavyShield?: boolean;
}

const SWARM_STYLE_SPITTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xa3e635,
  eyeHighlightColor: 0xecfccb,
  spineColor: 0x263329,
  accentColor: 0x84cc16,
  isSpitter: true,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_HEAT_SPITTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfb923c,
  eyeHighlightColor: 0xffedd5,
  spineColor: 0x3b231e,
  accentColor: 0xf97316,
  isSpitter: true,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: true,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_SPLITTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xe879f9,
  eyeHighlightColor: 0xf5d0fe,
  spineColor: 0x32263d,
  accentColor: 0xc084fc,
  isSpitter: false,
  isSplitter: true,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_CINDER_BROOD: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xf0abfc,
  eyeHighlightColor: 0xfdf4ff,
  spineColor: 0x36243d,
  accentColor: 0xe879f9,
  isSpitter: false,
  isSplitter: true,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_MITE: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfde047,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x292524,
  accentColor: 0xf59e0b,
  isSpitter: false,
  isSplitter: false,
  isMite: true,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_VOLATILE: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfdba74,
  eyeHighlightColor: 0xfff7ed,
  spineColor: 0x3d221c,
  accentColor: 0xf97316,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: true,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_SPRINTER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfef08a,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x1b1f27,
  accentColor: 0xf59e0b,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

// Light coral-red (Tailwind red-300) preserves the heavy ocular visor hue while
// guaranteeing WCAG >= 3.0:1 against #475569 armored hullFill (3.99:1) and >= 4.5:1 vs #25282f asphalt (7.77:1).
const SWARM_STYLE_ARMORED: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfca5a5,
  eyeHighlightColor: 0xfee2e2,
  spineColor: 0x334155,
  accentColor: 0x94a3b8,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_SLAG_AEGIS: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfde68a,
  eyeHighlightColor: 0xfffbeb,
  spineColor: 0x334155,
  accentColor: 0xd4a56a,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: true,
});

// Emerald-teal palette aligned with live #9 ash-warder (0x2dd4bf / 0xccfbf1 / 0x38a89d):
// eyeColor 0x2dd4bf (L=0.514 <= 0.55, CR >= 7.93:1 vs #25282f, >= 4.07:1 vs #475569/#4e5460, >= 3.74:1 vs 2x WarderON);
// accentColor 0x38a89d (L=0.313 <= 0.55, CR >= 5.10:1 vs #25282f, >= 3.78:1 @ 0.95 over 0x243442 spine on #4e5460/#bc8025/2x WarderON).
const SWARM_STYLE_BULWARK: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0x2dd4bf,
  eyeHighlightColor: 0xccfbf1,
  spineColor: 0x243442,
  accentColor: 0x38a89d,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: true,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_KILN_RAM: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfb923c,
  eyeHighlightColor: 0xffedd5,
  spineColor: 0x3a2520,
  accentColor: 0xf97316,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

const SWARM_STYLE_ENRAGED: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfde047,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x451a1a,
  accentColor: 0xf87171,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: true,
  isHeavyShield: false,
});

// Bright ember-orange (Tailwind orange-400) guarantees WCAG >= 3.0:1 against #4e5460 crawler hullFill (3.36:1)
// and >= 4.5:1 against #25282f asphalt (6.52:1).
const SWARM_STYLE_CRAWLER: SwarmLodVisualStyle = Object.freeze({
  eyeColor: 0xfb923c,
  eyeHighlightColor: 0xffffff,
  spineColor: 0x333842,
  accentColor: 0x9ca3af,
  isSpitter: false,
  isSplitter: false,
  isMite: false,
  isHeatSpitter: false,
  isVolatile: false,
  isBulwark: false,
  isEnraged: false,
  isHeavyShield: false,
});

/**
 * Resolves static frozen eye/spine/accent styling for swarm-LOD enemy rendering
 * with zero per-call allocations across all 12 Ashling species and enraged combat state.
 */
export function resolveSwarmLodStyle(
  archetype: string,
  kind: string,
  flags?: SwarmLodVisualFlags,
): SwarmLodVisualStyle {
  if (flags?.isEnraged) {
    return SWARM_STYLE_ENRAGED;
  }
  if (kind === 'scorch-hexer' || (archetype === 'spitter' && flags?.hasHeatAttack)) {
    return SWARM_STYLE_HEAT_SPITTER;
  }
  if (kind === 'ash-warder' || flags?.hasBulwarkAura) {
    return SWARM_STYLE_BULWARK;
  }
  if (kind === 'flare-skitter' || flags?.isVolatile) {
    return SWARM_STYLE_VOLATILE;
  }
  if (kind === 'slag-aegis') {
    return SWARM_STYLE_SLAG_AEGIS;
  }
  if (kind === 'cinder-brood') {
    return SWARM_STYLE_CINDER_BROOD;
  }
  if (kind === 'kiln-ram') {
    return SWARM_STYLE_KILN_RAM;
  }
  if (archetype === 'spitter' || kind === 'ember-spitter') {
    return SWARM_STYLE_SPITTER;
  }
  if (archetype === 'splitter' || kind === 'fissure-husk') {
    return SWARM_STYLE_SPLITTER;
  }
  if (kind === 'ash-mite') {
    return SWARM_STYLE_MITE;
  }
  if (archetype === 'sprinter') {
    return SWARM_STYLE_SPRINTER;
  }
  if (archetype === 'armored') {
    return SWARM_STYLE_ARMORED;
  }
  return SWARM_STYLE_CRAWLER;
}

export type SpitBoltVariant = 'acid' | 'heat';

export interface AcidSpitBolt {
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly headX: number;
  readonly headY: number;
  readonly tailX: number;
  readonly tailY: number;
  readonly travelProgress: number;
  readonly lifeProgress: number;
  readonly variant: SpitBoltVariant;
  readonly boltColor: number;
  readonly coreColor: number;
  readonly trailAlpha: number;
  readonly coreAlpha: number;
  readonly muzzleAlpha: number;
  readonly impactAlpha: number;
  readonly impactRadius: number;
  readonly bright: boolean;
  readonly impactBright: boolean;
}

export interface SplitPodBurst {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly ringRadius: number;
  readonly progress: number;
  readonly splitCount: number;
  readonly ringColor: number;
  readonly filamentColor: number;
  readonly alpha: number;
  readonly coreAlpha: number;
  readonly f0x: number;
  readonly f0y: number;
  readonly f1x: number;
  readonly f1y: number;
  readonly f2x: number;
  readonly f2y: number;
  readonly bright: boolean;
}

export interface VolatileDetonationBurst {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly ringRadius: number;
  readonly heatRingRadius: number;
  readonly progress: number;
  readonly ringColor: number;
  readonly heatRingColor: number;
  readonly alpha: number;
  readonly coreAlpha: number;
  readonly heatAlpha: number;
  readonly hasHeatSpike: boolean;
  readonly bright: boolean;
}

export interface EnrageIgnitionPulse {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly ringRadius: number;
  readonly progress: number;
  readonly ringColor: number;
  readonly sparkColor: number;
  readonly alpha: number;
  readonly coreAlpha: number;
  readonly sparkDist: number;
  readonly bright: boolean;
}

export interface BulwarkAuraTone {
  rimColor: number;
  rimAlpha: number;
  fillColor: number;
  fillAlpha: number;
  memberRimColor: number;
  memberRimAlpha: number;
}

export interface VolatileCoreTone {
  outerColor: number;
  outerAlpha: number;
  coreColor: number;
  coreAlpha: number;
  pulseScale: number;
}

export interface EnragedVisualTone {
  ventColor: number;
  ventAlpha: number;
  wakeColor: number;
  wakeAlpha: number;
  rimColor: number;
  rimAlpha: number;
}

interface MutableAcidSpitBolt {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  headX: number;
  headY: number;
  tailX: number;
  tailY: number;
  travelProgress: number;
  lifeProgress: number;
  variant: SpitBoltVariant;
  boltColor: number;
  coreColor: number;
  trailAlpha: number;
  coreAlpha: number;
  muzzleAlpha: number;
  impactAlpha: number;
  impactRadius: number;
  bright: boolean;
  impactBright: boolean;
}

interface MutableSplitPodBurst {
  x: number;
  y: number;
  radius: number;
  ringRadius: number;
  progress: number;
  splitCount: number;
  ringColor: number;
  filamentColor: number;
  alpha: number;
  coreAlpha: number;
  f0x: number;
  f0y: number;
  f1x: number;
  f1y: number;
  f2x: number;
  f2y: number;
  bright: boolean;
}

interface MutableVolatileDetonationBurst {
  x: number;
  y: number;
  radius: number;
  ringRadius: number;
  heatRingRadius: number;
  progress: number;
  ringColor: number;
  heatRingColor: number;
  alpha: number;
  coreAlpha: number;
  heatAlpha: number;
  hasHeatSpike: boolean;
  bright: boolean;
}

interface MutableEnrageIgnitionPulse {
  x: number;
  y: number;
  radius: number;
  ringRadius: number;
  progress: number;
  ringColor: number;
  sparkColor: number;
  alpha: number;
  coreAlpha: number;
  sparkDist: number;
  bright: boolean;
}

interface PoolSlotMeta {
  active: boolean;
  elapsedMs: number;
  spawnSeq: number;
  bright: boolean;
}

interface SpitSlotMeta extends PoolSlotMeta {
  impactBrightEvaluated: boolean;
  impactBright: boolean;
}

function createEmptySpitSlot(): MutableAcidSpitBolt {
  return {
    sourceX: 0,
    sourceY: 0,
    targetX: 0,
    targetY: 0,
    headX: 0,
    headY: 0,
    tailX: 0,
    tailY: 0,
    travelProgress: 0,
    lifeProgress: 0,
    variant: 'acid',
    boltColor: ACID_SPIT_NON_FLASH_BOLT_COLOR,
    coreColor: ACID_SPIT_NON_FLASH_CORE_COLOR,
    trailAlpha: 0,
    coreAlpha: 0,
    muzzleAlpha: 0,
    impactAlpha: 0,
    impactRadius: ACID_SPIT_IMPACT_START_RADIUS,
    bright: false,
    impactBright: false,
  };
}

function createEmptySplitSlot(): MutableSplitPodBurst {
  return {
    x: 0,
    y: 0,
    radius: SPLIT_POD_DEFAULT_RADIUS,
    ringRadius: SPLIT_POD_DEFAULT_RADIUS * 0.5,
    progress: 0,
    splitCount: 3,
    ringColor: SPLIT_POD_NON_FLASH_RING_COLOR,
    filamentColor: SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
    alpha: 0,
    coreAlpha: 0,
    f0x: 0,
    f0y: 0,
    f1x: 0,
    f1y: 0,
    f2x: 0,
    f2y: 0,
    bright: false,
  };
}

function createEmptyVolatileSlot(): MutableVolatileDetonationBurst {
  return {
    x: 0,
    y: 0,
    radius: VOLATILE_DETONATE_DEFAULT_RADIUS,
    ringRadius: VOLATILE_DETONATE_DEFAULT_RADIUS * 0.45,
    heatRingRadius: VOLATILE_DETONATE_DEFAULT_RADIUS * 0.3,
    progress: 0,
    ringColor: VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
    heatRingColor: VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
    alpha: 0,
    coreAlpha: 0,
    heatAlpha: 0,
    hasHeatSpike: false,
    bright: false,
  };
}

function createEmptyEnrageSlot(): MutableEnrageIgnitionPulse {
  return {
    x: 0,
    y: 0,
    radius: ENRAGE_IGNITION_DEFAULT_RADIUS,
    ringRadius: ENRAGE_IGNITION_DEFAULT_RADIUS * 0.55,
    progress: 0,
    ringColor: ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
    sparkColor: ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
    alpha: 0,
    coreAlpha: 0,
    sparkDist: ENRAGE_IGNITION_DEFAULT_RADIUS * 0.45,
    bright: false,
  };
}

const MAX_SAFE_HORDE_COORD_ABS = 1e6;
const MAX_SAFE_HORDE_RADIUS = 1e4;

function isSafeHordeCoord(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) <= MAX_SAFE_HORDE_COORD_ABS;
}

function isSafeHordeRadius(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) <= MAX_SAFE_HORDE_RADIUS;
}

function healHordeBrightCooldown(cd: number): number {
  if (!Number.isFinite(cd) || cd < 0 || cd > HORDE_BRIGHT_COOLDOWN_MS) {
    return HORDE_BRIGHT_COOLDOWN_MS;
  }
  return cd === 0 ? 0 : cd;
}

function tickHordeBrightCooldown(cd: number, dt: number): number {
  if (!Number.isFinite(cd) || cd < 0) {
    return HORDE_BRIGHT_COOLDOWN_MS;
  }
  const clamped = cd > HORDE_BRIGHT_COOLDOWN_MS ? HORDE_BRIGHT_COOLDOWN_MS : cd;
  if (dt <= 0 || clamped <= 0) {
    return clamped === 0 ? 0 : clamped;
  }
  const next = clamped - dt;
  return next <= 0 ? 0 : next;
}

function isHordeBrightCooldownActiveOrCorrupt(cd: number): boolean {
  return !Number.isFinite(cd) || cd !== 0;
}

function isCorruptedHordeClockMs(clockMs: number): boolean {
  return !Number.isFinite(clockMs) || clockMs < 0 || clockMs > MAX_SAFE_VISUAL_TIME_MS;
}

function isCorruptedHordeOnsetTime(t: number, clockMs: number): boolean {
  return !Number.isFinite(t) || t > clockMs || t < BRIGHT_ONSET_INIT_MS;
}

function isCorruptedHordeLastOnsetClockMs(v: number, clockMs: number): boolean {
  return (
    v !== Number.NEGATIVE_INFINITY &&
    (!Number.isFinite(v) || v > clockMs || v < BRIGHT_ONSET_INIT_MS)
  );
}

function isCorruptedHordeBurstClockMs(v: number, clockMs: number): boolean {
  return v !== Number.NEGATIVE_INFINITY && (!Number.isFinite(v) || v < 0 || v > clockMs);
}

function resolveFlashIntensity(accessibility: AccessibilitySettings | null | undefined): number {
  if (
    !accessibility ||
    typeof accessibility !== 'object' ||
    accessibility.flashEnabled !== true ||
    accessibility.reducedMotion === true
  ) {
    return 0;
  }
  const raw = accessibility.flashIntensity;
  if (raw === undefined) {
    return DEFAULT_ACCESSIBILITY.flashIntensity;
  }
  if (!Number.isFinite(raw) || raw <= 0 || raw > MAX_SAFE_HORDE_COORD_ABS) {
    return 0;
  }
  return clamp01(raw);
}

function resolveEffectiveFlash(flashVisible: boolean, flashIntensity: number): number {
  if (
    flashVisible !== true ||
    !Number.isFinite(flashIntensity) ||
    flashIntensity <= 0 ||
    flashIntensity > MAX_SAFE_HORDE_COORD_ABS
  ) {
    return 0;
  }
  return clamp01(flashIntensity);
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
  const r = Math.round(r1 + (r2 - r1) * k);
  const g = Math.round(g1 + (g2 - g1) * k);
  const bl = Math.round(b1 + (b2 - b1) * k);
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

/**
 * Monotonic integer color interpolation for HordeSpecialFx flash ramps:
 * - Preserves exact `a` at `t <= 0` and exact `b` at `t >= 1`.
 * - When all channels are non-decreasing, reserves the final 1 LSB on strictly increasing channels
 *   for `k = 1`.
 * - When green decreases (e.g. split pod `0xccb2e6 -> 0xf0abfc`, G `178 -> 171`), quantizes the
 *   trajectory into `g1 - g2` synchronized macro-steps so every `-1` green drop is paired with its
 *   full proportional share of `+R` and `+B` (zero raw & float luminance inversions at 1% steps).
 * - When R or B decreases while G increases, locks decreasing channels to integer steps of
 *   increasing green so raw & blended float luminance never dip at 1% steps.
 */
function lerpColorHexMonotonic(a: number, b: number, t: number): number {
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
  const dr = r2 - r1;
  const dg = g2 - g1;
  const db = b2 - b1;
  if (dg < 0) {
    const steps = -dg;
    const stepIdx = Math.min(steps - 1, Math.floor(k * steps));
    const frac = stepIdx / steps;
    const r = Math.round(r1 + dr * frac);
    const g = g1 - stepIdx;
    const bl = Math.round(b1 + db * frac);
    return ((r << 16) | (g << 8) | bl) >>> 0;
  }
  const gStep = dg > 0 ? Math.min(dg - 1, Math.ceil(dg * k)) : 0;
  const uDec = dg > 0 ? gStep / dg : k;
  const kDec = uDec * uDec;
  const r =
    dr > 0
      ? Math.min(r2 - 1, Math.ceil(r1 + dr * k))
      : dr < 0
        ? Math.round(r1 + dr * kDec)
        : r1;
  const g = dg > 0 ? g1 + gStep : g1;
  const bl =
    db > 0
      ? Math.min(b2 - 1, Math.ceil(b1 + db * k))
      : db < 0
        ? Math.round(b1 + db * kDec)
        : b1;
  return ((r << 16) | (g << 8) | bl) >>> 0;
}

const ENRAGE_RAMP_STEPS = 15;

/**
 * Synchronized monotonic 15-step flash ramp for enrage ignition pulses (`0 -> 0`, `1 -> 1`):
 * matches exact `db = +15` steps of `ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR` (`0xd9a838`) ->
 * `ENRAGE_IGNITION_FLASH_SPARK_COLOR` (`0xfde047`) with convex alpha curve `u * (0.8 + 0.2 * u)`
 * and constant `1.15` fade exponent so all 3 blended channels `(R, G, B)` stay simultaneously
 * non-decreasing for every `progress in [0, 1]` and `bgB <= 136` (zero float & 8-bit inversions
 * across `#181c23..#bc8025` + 2x Bulwark peaks, `|ΔL(0%->1%)| = 0`, `|ΔL(99%->100%)| < 0.029`).
 */
function syncEnrageFlashRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(ENRAGE_RAMP_STEPS - 1, Math.floor(k * ENRAGE_RAMP_STEPS + 0.5)) /
    ENRAGE_RAMP_STEPS
  );
}

const ACID_SPIT_RAMP_STEPS = 24;
const VOLATILE_CORE_TONE_RAMP_STEPS = 20;
const BULWARK_RIM_RAMP_STEPS = 10;
const BULWARK_FILL_RAMP_STEPS = 6;

/**
 * Synchronized monotonic 24-step flash ramp for acid spit bolts (`0 -> 0`, `1 -> 1`):
 * pairs `ACID_SPIT_NON_FLASH_BOLT_COLOR` (`0x9cd900`) -> `ACID_SPIT_FLASH_BOLT_COLOR` (`0xa3e635`)
 * (`dr=+7, dg=+13, db=+53`) with convex alpha curve `u * (0.65 + 0.35 * u)` so
 * `(fgB - bgB) * a_base` is strictly non-decreasing for all `bgB <= 136` (covering `#181c23..#4e5460`
 * and 2x Bulwark peaks on `#333845`/`#4e5460`). All 3 blended channels `(R, G, B)` are simultaneously
 * non-decreasing for every `env in (0, 1]` (zero float & 8-bit inversions at all `elapsedMs`),
 * while preserving exact 0%/25%/50%/75%/100% step boundaries, strict `0% < 5% < 25% < 50% < 100%`,
 * `|ΔL(0%->1%)| = 0`, and `|ΔL(99%->100%)| < 0.024`.
 */
function syncAcidFlashRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(ACID_SPIT_RAMP_STEPS - 1, Math.floor(k * ACID_SPIT_RAMP_STEPS + 1e-12)) /
    ACID_SPIT_RAMP_STEPS
  );
}

function syncVolatileCoreToneRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(
      VOLATILE_CORE_TONE_RAMP_STEPS - 1,
      Math.floor(k * VOLATILE_CORE_TONE_RAMP_STEPS + 1e-12),
    ) / VOLATILE_CORE_TONE_RAMP_STEPS
  );
}

/**
 * Synchronized monotonic 10-step half-up flash ramp for Bulwark rims (`rim`, `memberRim`),
 * enraged tones (`vent`, `wake`, `rim`), and spit cores (`0 -> 0`, `0.01 -> 0`, `0.05 -> 0.1`,
 * `0.5 -> 0.5`, `1 -> 1`): resolves the `0% === 5%` collision (`22.4` / `R126-3`) while keeping
 * `dr=+11` (`memberRim`) and `dg=+20` (`rim`) advancing by >= 1 LSB per step so all 101 Flash
 * levels × all pulse phases hold 0 float & 0 8-bit inversions over `#0d1015..#4e5460`,
 * `#bc8025`, `#ff8e4a`, `2xBulwarkPeak`, and `2xWarder`.
 */
function syncBulwarkRimRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(
      BULWARK_RIM_RAMP_STEPS - 1,
      Math.floor(k * BULWARK_RIM_RAMP_STEPS + 0.5 + 1e-12),
    ) / BULWARK_RIM_RAMP_STEPS
  );
}

/**
 * Synchronized monotonic 6-step flash ramp for Bulwark aura fills (`0 -> 0`, `0.5 -> 0.5`, `1 -> 1`):
 * holds 0 float & 0 8-bit drops across `#181c23..#4e5460`, `#464b56`, `#bc8025`, and `2xBulwarkPeak`
 * across all pulse phases (`steps >= 7` or 12-step half-up introduce 8-bit inversions over `#bc8025`).
 */
function syncBulwarkFillRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(BULWARK_FILL_RAMP_STEPS - 1, Math.floor(k * BULWARK_FILL_RAMP_STEPS + 1e-12)) /
    BULWARK_FILL_RAMP_STEPS
  );
}

const VOLATILE_RAMP_STEPS = 25;

/**
 * Synchronized monotonic 25-step flash ramp for volatile detonations (`0 -> 0`, `1 -> 1`):
 * pairs `VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR` (`0xe8c010`) -> `0xfde047`
 * (`dr=+21, dg=+32, db=+55`) and `VOLATILE_DETONATE_NON_FLASH_RING_COLOR` (`0xe8aa48`) -> `0xfdba74`
 * (`dr=+21, dg=+16, db=+44`) with convex alpha curve `u * (0.8 + 0.2 * u)` so `(fgB - bgB) * a_base`
 * is strictly non-decreasing for all `bgB <= 136`. Guarantees zero float & 8-bit inversions across
 * all `elapsedMs = 0..319ms`, all volatile layers (ring, heatRing, shard), and all surfaces while
 * keeping exact 0%/100% endpoints, `|ΔL(0%->1%)| = 0`, and `|ΔL(99%->100%)| < 0.027`.
 */
function syncVolatileFlashRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  return (
    Math.min(VOLATILE_RAMP_STEPS - 1, Math.floor(k * VOLATILE_RAMP_STEPS + 1e-12)) /
    VOLATILE_RAMP_STEPS
  );
}

const SPLIT_POD_GREEN_STEPS =
  ((SPLIT_POD_NON_FLASH_RING_COLOR >>> 8) & 0xff) - ((SPLIT_POD_FLASH_RING_COLOR >>> 8) & 0xff);

/**
 * Synchronized monotonic alpha ramp for split pod bursts (`0 -> 0`, `1 -> 1`):
 * combines 35% continuous linear rise (`0% -> 1%` smooth |ΔL| < 0.001) with 65% step-locked lift
 * on the exact `SPLIT_POD_GREEN_STEPS` boundaries of `lerpColorHexMonotonic` so blended R, G, and B
 * stay simultaneously non-decreasing (zero float & 8-bit inversions across all surfaces & elapsed times).
 */
function syncSplitFlashRamp(effFlash: number): number {
  const k = clamp01(effFlash);
  if (k <= 0) {
    return 0;
  }
  if (k >= 1) {
    return 1;
  }
  const stepFrac =
    Math.min(SPLIT_POD_GREEN_STEPS - 1, Math.floor(k * SPLIT_POD_GREEN_STEPS)) /
    SPLIT_POD_GREEN_STEPS;
  return 0.35 * k + 0.65 * stepFrac;
}

function sanitizeSplitCount(splitCount: number): 2 | 3 {
  if (!Number.isFinite(splitCount)) {
    return 3;
  }
  return Math.round(splitCount) <= 2 ? 2 : 3;
}

function acquireOldestPoolIndex(
  metaList: readonly PoolSlotMeta[],
  capacity: number,
  incomingBright: boolean,
  lifeMs: number,
): number {
  let oldestAnyIdx = 0;
  let oldestAnyElapsed = -1;
  let oldestAnySeq = Number.POSITIVE_INFINITY;

  let oldestDimIdx = -1;
  let oldestDimElapsed = -1;
  let oldestDimSeq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < capacity; i += 1) {
    const meta = metaList[i];
    if (!meta) {
      continue;
    }
    if (!meta.active || isPoisonedOrExpiredSlot(meta.elapsedMs, lifeMs)) {
      return i;
    }
    if (
      meta.elapsedMs > oldestAnyElapsed ||
      (meta.elapsedMs === oldestAnyElapsed && meta.spawnSeq < oldestAnySeq)
    ) {
      oldestAnyElapsed = meta.elapsedMs;
      oldestAnySeq = meta.spawnSeq;
      oldestAnyIdx = i;
    }
    if (
      !incomingBright &&
      !meta.bright &&
      (meta.elapsedMs > oldestDimElapsed ||
        (meta.elapsedMs === oldestDimElapsed && meta.spawnSeq < oldestDimSeq))
    ) {
      oldestDimElapsed = meta.elapsedMs;
      oldestDimSeq = meta.spawnSeq;
      oldestDimIdx = i;
    }
  }
  if (!incomingBright) {
    return oldestDimIdx;
  }
  return oldestAnyIdx;
}

function easeOutQuad(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - inv * inv;
}

function easeOutBolt(t: number): number {
  const inv = 1 - clamp01(t);
  return 1 - Math.pow(inv, 1.35);
}

/**
 * Allocates a reusable scratch object for `fillBulwarkAuraVisualTone`.
 */
export function createBulwarkAuraToneScratch(): BulwarkAuraTone {
  return {
    rimColor: BULWARK_RIM_STEADY_COLOR,
    rimAlpha: 0.76,
    fillColor: BULWARK_FILL_STEADY_COLOR,
    fillAlpha: 0.06,
    memberRimColor: BULWARK_MEMBER_RIM_STEADY_COLOR,
    memberRimAlpha: 0.8,
  };
}

/**
 * Fills `out` in-place (zero heap allocations) with WCAG 1.4.11 (>= 3.05:1 across #181c23..#333845
 * including 1x and 2x overlapping aura fills & #464b56 shoulder), WCAG 2.1 SC 2.3.1 (<= 1.5 Hz),
 * strictly flash-monotonic cyan-steel Bulwark aura tones.
 */
export function fillBulwarkAuraVisualTone(
  out: BulwarkAuraTone,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
): BulwarkAuraTone {
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const rimRamp = syncBulwarkRimRamp(effFlash);
  const fillRamp = syncBulwarkFillRamp(effFlash);
  const timeSec = sanitizeVisualTimeSec(timeMs);
  const pulse01 = effFlash > 0 ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * BULWARK_AURA_PULSE_HZ) : 0;

  out.rimColor = lerpColorHex(BULWARK_RIM_STEADY_COLOR, BULWARK_RIM_FLASH_COLOR, rimRamp);
  out.rimAlpha = clamp(0.76 + (0.04 + 0.14 * pulse01) * rimRamp, 0, 0.94);
  out.fillColor = lerpColorHex(BULWARK_FILL_STEADY_COLOR, BULWARK_FILL_FLASH_COLOR, fillRamp);
  out.fillAlpha = clamp(
    0.06 + (0.04 + 0.04 * pulse01) * fillRamp,
    0,
    BULWARK_AURA_MAX_FILL_ALPHA,
  );
  out.memberRimColor = lerpColorHex(
    BULWARK_MEMBER_RIM_STEADY_COLOR,
    BULWARK_MEMBER_RIM_FLASH_COLOR,
    rimRamp,
  );
  out.memberRimAlpha = clamp(0.8 + (0.04 + 0.06 * pulse01) * rimRamp, 0, 0.9);
  return out;
}

/**
 * Allocates a reusable scratch object for `fillVolatileCoreVisualTone`.
 */
export function createVolatileCoreToneScratch(): VolatileCoreTone {
  return {
    outerColor: VOLATILE_OUTER_STEADY_COLOR,
    outerAlpha: 0.84,
    coreColor: VOLATILE_CORE_STEADY_COLOR,
    coreAlpha: 0.44,
    pulseScale: 1,
  };
}

/**
 * Fills `out` in-place (zero heap allocations) with WCAG 1.4.11 (>= 3.10:1 for outer glow across
 * #181c23..#333845 including 1x and 2x overlapping Bulwark aura fills; inner core dark-backed
 * over #1b1412), WCAG 2.1 SC 2.3.1 (<= 1.85 Hz), strictly 8-bit flash-monotonic volatile core tones.
 */
export function fillVolatileCoreVisualTone(
  out: VolatileCoreTone,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
): VolatileCoreTone {
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const toneRamp = syncVolatileCoreToneRamp(effFlash);
  const timeSec = sanitizeVisualTimeSec(timeMs);
  const pulse01 =
    effFlash > 0 ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * VOLATILE_CORE_PULSE_HZ) : 0;

  out.outerColor = lerpColorHex(VOLATILE_OUTER_STEADY_COLOR, VOLATILE_OUTER_FLASH_COLOR, toneRamp);
  out.outerAlpha = clamp(0.84 + (0.05 + 0.05 * pulse01) * toneRamp, 0, 0.94);
  out.coreColor = lerpColorHex(VOLATILE_CORE_STEADY_COLOR, VOLATILE_CORE_FLASH_COLOR, toneRamp);
  out.coreAlpha = clamp(0.44 + (0.05 + 0.05 * pulse01) * toneRamp, 0, VOLATILE_CORE_MAX_ALPHA);
  out.pulseScale = 1 + (0.04 + 0.14 * pulse01) * toneRamp;
  return out;
}

/**
 * Allocates a reusable scratch object for `fillEnragedVisualTone`.
 */
export function createEnragedVisualToneScratch(): EnragedVisualTone {
  return {
    ventColor: ENRAGED_VENT_STEADY_COLOR,
    ventAlpha: 0.48,
    wakeColor: ENRAGED_WAKE_STEADY_COLOR,
    wakeAlpha: 0.78,
    rimColor: ENRAGED_RIM_STEADY_COLOR,
    rimAlpha: 0.88,
  };
}

/**
 * Fills `out` in-place (zero heap allocations) with WCAG 1.4.11 (>= 3.05:1 for unbacked trailing
 * wake & flank rim across #181c23..#333845 including 1x and 2x overlapping Bulwark aura fills
 * and #464b56 shoulder; dorsal furnace vents dark-backed over #1c1412), WCAG 2.1 SC 2.3.1 (<= 1.85 Hz),
 * strictly flash-monotonic enraged kiln-ram tones.
 */
export function fillEnragedVisualTone(
  out: EnragedVisualTone,
  flashVisible: boolean,
  flashIntensity: number,
  timeMs: number,
): EnragedVisualTone {
  const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
  const toneRamp = syncBulwarkRimRamp(effFlash);
  const timeSec = sanitizeVisualTimeSec(timeMs);
  const pulse01 = effFlash > 0 ? 0.5 + 0.5 * Math.sin(timeSec * TWO_PI * ENRAGED_PULSE_HZ) : 0;

  out.ventColor = lerpColorHex(ENRAGED_VENT_STEADY_COLOR, ENRAGED_VENT_FLASH_COLOR, toneRamp);
  out.ventAlpha = clamp(0.48 + (0.035 + 0.035 * pulse01) * toneRamp, 0, ENRAGED_VENT_MAX_ALPHA);
  out.wakeColor = lerpColorHex(ENRAGED_WAKE_STEADY_COLOR, ENRAGED_WAKE_FLASH_COLOR, toneRamp);
  out.wakeAlpha = clamp(0.78 + (0.04 + 0.08 * pulse01) * toneRamp, 0, 0.9);
  out.rimColor = lerpColorHex(ENRAGED_RIM_STEADY_COLOR, ENRAGED_RIM_FLASH_COLOR, toneRamp);
  out.rimAlpha = clamp(0.88 + (0.06 + 0.02 * pulse01) * toneRamp, 0, 0.96);
  return out;
}

/**
 * Deterministic, zero-GC controller managing spitter ranged acid/heat spit arcs,
 * splitter 2-way/3-way pod rupture bursts, volatile self-destruct detonations,
 * and kiln-ram enrage ignition pulses with WCAG-safe flash scaling.
 */
export class HordeSpecialFxController {
  private clockMs = 0;
  private globalBrightCooldownMs = 0;
  private externalBrightCooldownMs = 0;
  private globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
  private lastRecordedOnsetClockMs = Number.NEGATIVE_INFINITY;
  private readonly brightOnsetTimesMs = new Float64Array(3);

  private readonly spitSlots: MutableAcidSpitBolt[];
  private readonly spitMeta: SpitSlotMeta[];
  private readonly activeSpitsView: AcidSpitBolt[] = [];
  private activeSpitCount = 0;
  private nextSpitSeq = 0;
  private spitBrightCdMs = 0;

  private readonly splitSlots: MutableSplitPodBurst[];
  private readonly splitMeta: PoolSlotMeta[];
  private readonly activeSplitsView: SplitPodBurst[] = [];
  private activeSplitCount = 0;
  private nextSplitSeq = 0;
  private splitBrightCdMs = 0;
  private lastTriggeredSplitBurst: SplitPodBurst | null = null;

  private readonly volatileSlots: MutableVolatileDetonationBurst[];
  private readonly volatileMeta: PoolSlotMeta[];
  private readonly activeVolatilesView: VolatileDetonationBurst[] = [];
  private activeVolatileCount = 0;
  private nextVolatileSeq = 0;
  private volatileBrightCdMs = 0;

  private readonly enrageSlots: MutableEnrageIgnitionPulse[];
  private readonly enrageMeta: PoolSlotMeta[];
  private readonly activeEnragesView: EnrageIgnitionPulse[] = [];
  private activeEnrageCount = 0;
  private nextEnrageSeq = 0;
  private enrageBrightCdMs = 0;

  constructor() {
    this.brightOnsetTimesMs.fill(BRIGHT_ONSET_INIT_MS);
    this.spitSlots = [];
    this.spitMeta = [];
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      this.spitSlots.push(createEmptySpitSlot());
      this.spitMeta.push({
        active: false,
        elapsedMs: 0,
        spawnSeq: 0,
        bright: false,
        impactBrightEvaluated: false,
        impactBright: false,
      });
    }

    this.splitSlots = [];
    this.splitMeta = [];
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      this.splitSlots.push(createEmptySplitSlot());
      this.splitMeta.push({ active: false, elapsedMs: 0, spawnSeq: 0, bright: false });
    }

    this.volatileSlots = [];
    this.volatileMeta = [];
    for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
      this.volatileSlots.push(createEmptyVolatileSlot());
      this.volatileMeta.push({ active: false, elapsedMs: 0, spawnSeq: 0, bright: false });
    }

    this.enrageSlots = [];
    this.enrageMeta = [];
    for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
      this.enrageSlots.push(createEmptyEnrageSlot());
      this.enrageMeta.push({ active: false, elapsedMs: 0, spawnSeq: 0, bright: false });
    }
  }

  private canOpenBrightOnset(maxAllowed: number): boolean {
    const times = this.brightOnsetTimesMs;
    const now = this.clockMs;
    const windowMs = BRIGHT_WINDOW_MS + BRIGHT_WINDOW_EPS_MS;
    let recent = 0;
    for (let i = 0; i < times.length; i += 1) {
      if (now - times[i]! <= windowMs) {
        recent += 1;
      }
    }
    return recent < maxAllowed;
  }

  private recordBrightOnset(): void {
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
    times[oldestIdx] = this.clockMs;
    this.lastRecordedOnsetClockMs = this.clockMs;
  }

  private failClosedResetClockAndOnsets(): void {
    this.clockMs = 0;
    this.globalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
    this.externalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
    this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    this.lastRecordedOnsetClockMs = 0;
    this.brightOnsetTimesMs.fill(0);
  }

  private sanitizeClockAndOnsets(): boolean {
    if (isCorruptedHordeClockMs(this.clockMs)) {
      this.failClosedResetClockAndOnsets();
      return true;
    }
    if (this.clockMs === 0) {
      this.clockMs = 0;
    }
    let healed = false;
    const times = this.brightOnsetTimesMs;
    for (let i = 0; i < times.length; i += 1) {
      const t = times[i]!;
      if (isCorruptedHordeOnsetTime(t, this.clockMs)) {
        times[i] = this.clockMs;
        healed = true;
      } else if (t === 0) {
        times[i] = 0;
      }
    }
    if (isCorruptedHordeLastOnsetClockMs(this.lastRecordedOnsetClockMs, this.clockMs)) {
      this.lastRecordedOnsetClockMs = Number.NEGATIVE_INFINITY;
      healed = true;
    } else if (this.lastRecordedOnsetClockMs === 0) {
      this.lastRecordedOnsetClockMs = 0;
    }
    if (isCorruptedHordeBurstClockMs(this.globalBrightBurstClockMs, this.clockMs)) {
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
      healed = true;
    } else if (this.globalBrightBurstClockMs === 0) {
      this.globalBrightBurstClockMs = 0;
    }
    if (healed) {
      this.globalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
      this.externalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    }
    return healed;
  }

  private healGlobalAndExternalCooldowns(): void {
    if (
      !Number.isFinite(this.globalBrightCooldownMs) ||
      this.globalBrightCooldownMs < 0 ||
      this.globalBrightCooldownMs > HORDE_BRIGHT_COOLDOWN_MS
    ) {
      this.globalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    } else if (this.globalBrightCooldownMs === 0) {
      this.globalBrightCooldownMs = 0;
    }

    if (
      !Number.isFinite(this.externalBrightCooldownMs) ||
      this.externalBrightCooldownMs < 0 ||
      this.externalBrightCooldownMs > HORDE_BRIGHT_COOLDOWN_MS
    ) {
      this.externalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    } else if (this.externalBrightCooldownMs === 0) {
      this.externalBrightCooldownMs = 0;
    }
  }

  private consumeBrightBurst(poolCooldownMs: number): boolean {
    this.sanitizeClockAndOnsets();
    this.healGlobalAndExternalCooldowns();
    if (poolCooldownMs > 0 || this.externalBrightCooldownMs > 0) {
      return false;
    }
    if (this.globalBrightCooldownMs <= 0) {
      if (!this.canOpenBrightOnset(3)) {
        return false;
      }
      this.globalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
      this.globalBrightBurstClockMs = this.clockMs;
      this.recordBrightOnset();
      return true;
    }
    return this.clockMs === this.globalBrightBurstClockMs;
  }

  triggerSpitterAttack(
    sourceX: number,
    sourceY: number,
    targetX: number,
    targetY: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    variant: SpitBoltVariant = 'acid',
  ): void {
    if (
      !isSafeHordeCoord(sourceX) ||
      !isSafeHordeCoord(sourceY) ||
      !isSafeHordeCoord(targetX) ||
      !isSafeHordeCoord(targetY)
    ) {
      return;
    }

    this.spitBrightCdMs = healHordeBrightCooldown(this.spitBrightCdMs);
    const isBright = this.consumeBrightBurst(this.spitBrightCdMs);
    if (isBright) {
      this.spitBrightCdMs = HORDE_BRIGHT_COOLDOWN_MS;
    }

    const idx = acquireOldestPoolIndex(
      this.spitMeta,
      MAX_ACID_SPIT_BOLTS,
      isBright,
      ACID_SPIT_LIFE_MS,
    );
    if (idx < 0) {
      return;
    }
    const slot = this.spitSlots[idx];
    const meta = this.spitMeta[idx];
    if (!slot || !meta) {
      return;
    }

    this.nextSpitSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextSpitSeq;
    meta.bright = isBright;
    meta.impactBrightEvaluated = false;
    meta.impactBright = false;

    slot.sourceX = sourceX;
    slot.sourceY = sourceY;
    slot.targetX = targetX;
    slot.targetY = targetY;
    slot.variant = variant === 'heat' ? 'heat' : 'acid';
    slot.bright = isBright;
    slot.impactBright = false;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncSpitSlot(slot, 0, flashIntensity > 0, flashIntensity, false);
    this.rebuildSpitView();
  }

  triggerSplitterRupture(
    x: number,
    y: number,
    radius: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    splitCount = 3,
  ): void {
    this.lastTriggeredSplitBurst = null;
    if (!isSafeHordeCoord(x) || !isSafeHordeCoord(y) || !isSafeHordeRadius(radius)) {
      return;
    }

    const safeRadius = radius > 0 ? clamp(radius, 2, 160) : SPLIT_POD_DEFAULT_RADIUS;

    this.splitBrightCdMs = healHordeBrightCooldown(this.splitBrightCdMs);
    const isBright = this.consumeBrightBurst(this.splitBrightCdMs);
    if (isBright) {
      this.splitBrightCdMs = HORDE_BRIGHT_COOLDOWN_MS;
    }

    const idx = acquireOldestPoolIndex(
      this.splitMeta,
      MAX_SPLIT_POD_BURSTS,
      isBright,
      SPLIT_POD_LIFE_MS,
    );
    if (idx < 0) {
      this.lastTriggeredSplitBurst = null;
      return;
    }
    const slot = this.splitSlots[idx];
    const meta = this.splitMeta[idx];
    if (!slot || !meta) {
      return;
    }

    this.nextSplitSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextSplitSeq;
    meta.bright = isBright;

    slot.x = x;
    slot.y = y;
    slot.radius = safeRadius;
    slot.splitCount = sanitizeSplitCount(splitCount);
    slot.bright = isBright;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncSplitSlot(slot, 0, flashIntensity > 0, flashIntensity);
    this.lastTriggeredSplitBurst = slot;
    this.rebuildSplitView();
  }

  triggerVolatileDetonation(
    x: number,
    y: number,
    radius: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    heatAdded = 0,
  ): void {
    if (!isSafeHordeCoord(x) || !isSafeHordeCoord(y) || !isSafeHordeRadius(radius)) {
      return;
    }

    const safeRadius = radius > 0 ? clamp(radius, 4, 220) : VOLATILE_DETONATE_DEFAULT_RADIUS;
    const hasHeatSpike = Number.isFinite(heatAdded) && heatAdded > 0;

    this.volatileBrightCdMs = healHordeBrightCooldown(this.volatileBrightCdMs);
    const isBright = this.consumeBrightBurst(this.volatileBrightCdMs);
    if (isBright) {
      this.volatileBrightCdMs = HORDE_BRIGHT_COOLDOWN_MS;
    }

    const idx = acquireOldestPoolIndex(
      this.volatileMeta,
      MAX_VOLATILE_DETONATIONS,
      isBright,
      VOLATILE_DETONATE_LIFE_MS,
    );
    if (idx < 0) {
      return;
    }
    const slot = this.volatileSlots[idx];
    const meta = this.volatileMeta[idx];
    if (!slot || !meta) {
      return;
    }

    this.nextVolatileSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextVolatileSeq;
    meta.bright = isBright;

    slot.x = x;
    slot.y = y;
    slot.radius = safeRadius;
    slot.hasHeatSpike = hasHeatSpike;
    slot.bright = isBright;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncVolatileSlot(slot, 0, flashIntensity > 0, flashIntensity);
    this.rebuildVolatileView();
  }

  triggerEnrageIgnition(
    x: number,
    y: number,
    radius: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
  ): void {
    if (!isSafeHordeCoord(x) || !isSafeHordeCoord(y) || !isSafeHordeRadius(radius)) {
      return;
    }

    const safeRadius = radius > 0 ? clamp(radius, 4, 220) : ENRAGE_IGNITION_DEFAULT_RADIUS;

    this.enrageBrightCdMs = healHordeBrightCooldown(this.enrageBrightCdMs);
    const isBright = this.consumeBrightBurst(this.enrageBrightCdMs);
    if (isBright) {
      this.enrageBrightCdMs = HORDE_BRIGHT_COOLDOWN_MS;
    }

    const idx = acquireOldestPoolIndex(
      this.enrageMeta,
      MAX_ENRAGE_IGNITIONS,
      isBright,
      ENRAGE_IGNITION_LIFE_MS,
    );
    if (idx < 0) {
      return;
    }
    const slot = this.enrageSlots[idx];
    const meta = this.enrageMeta[idx];
    if (!slot || !meta) {
      return;
    }

    this.nextEnrageSeq += 1;
    meta.active = true;
    meta.elapsedMs = 0;
    meta.spawnSeq = this.nextEnrageSeq;
    meta.bright = isBright;

    slot.x = x;
    slot.y = y;
    slot.radius = safeRadius;
    slot.bright = isBright;

    const flashIntensity = resolveFlashIntensity(accessibility);
    this.syncEnrageSlot(slot, 0, flashIntensity > 0, flashIntensity);
    this.rebuildEnrageView();
  }

  /**
   * Advances all WCAG 2.1 SC 2.3.1 bright-flash refractory cooldowns using wall-clock dtMs,
   * so cooldowns keep draining even when pools are empty or during hitstop freeze (zero GC).
   */
  tickBrightCooldowns(dtMs: number): void {
    const healedClockOrOnsets = this.sanitizeClockAndOnsets();
    const dt = Math.min(sanitizeCooldownDtMs(dtMs), 60_000);
    if (
      !Number.isFinite(this.globalBrightCooldownMs) ||
      this.globalBrightCooldownMs < 0 ||
      this.globalBrightCooldownMs > HORDE_BRIGHT_COOLDOWN_MS ||
      !Number.isFinite(this.externalBrightCooldownMs) ||
      this.externalBrightCooldownMs < 0 ||
      this.externalBrightCooldownMs > HORDE_BRIGHT_COOLDOWN_MS
    ) {
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    }
    if (healedClockOrOnsets) {
      this.spitBrightCdMs = healHordeBrightCooldown(this.spitBrightCdMs);
      this.splitBrightCdMs = healHordeBrightCooldown(this.splitBrightCdMs);
      this.volatileBrightCdMs = healHordeBrightCooldown(this.volatileBrightCdMs);
      this.enrageBrightCdMs = healHordeBrightCooldown(this.enrageBrightCdMs);
      return;
    }
    if (dt > 0) {
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
      if (!Number.isFinite(this.clockMs + dt) || this.clockMs + dt > MAX_SAFE_VISUAL_TIME_MS) {
        this.failClosedResetClockAndOnsets();
        this.spitBrightCdMs = healHordeBrightCooldown(this.spitBrightCdMs);
        this.splitBrightCdMs = healHordeBrightCooldown(this.splitBrightCdMs);
        this.volatileBrightCdMs = healHordeBrightCooldown(this.volatileBrightCdMs);
        this.enrageBrightCdMs = healHordeBrightCooldown(this.enrageBrightCdMs);
        return;
      }
      this.clockMs += dt;
      if (this.clockMs >= HORDE_CLOCK_REBASE_MS) {
        const shift = this.clockMs;
        this.clockMs = 0;
        const times = this.brightOnsetTimesMs;
        for (let i = 0; i < times.length; i += 1) {
          const shifted = times[i]! - shift;
          times[i] = shifted < BRIGHT_ONSET_INIT_MS ? BRIGHT_ONSET_INIT_MS : shifted;
        }
        if (Number.isFinite(this.lastRecordedOnsetClockMs)) {
          const shiftedLast = this.lastRecordedOnsetClockMs - shift;
          this.lastRecordedOnsetClockMs =
            shiftedLast < BRIGHT_ONSET_INIT_MS ? Number.NEGATIVE_INFINITY : shiftedLast;
        }
      }
    }
    this.globalBrightCooldownMs = tickHordeBrightCooldown(this.globalBrightCooldownMs, dt);
    this.externalBrightCooldownMs = tickHordeBrightCooldown(this.externalBrightCooldownMs, dt);
    this.spitBrightCdMs = tickHordeBrightCooldown(this.spitBrightCdMs, dt);
    this.splitBrightCdMs = tickHordeBrightCooldown(this.splitBrightCdMs, dt);
    this.volatileBrightCdMs = tickHordeBrightCooldown(this.volatileBrightCdMs, dt);
    this.enrageBrightCdMs = tickHordeBrightCooldown(this.enrageBrightCdMs, dt);
  }

  update(
    dtMs: number,
    accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY,
    tickCooldowns = true,
  ): void {
    const dt = Math.min(sanitizeCooldownDtMs(dtMs), 60_000);
    if (tickCooldowns === true) {
      this.tickBrightCooldowns(dt);
    } else if (dt > 0) {
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    }

    if (!this.isActive()) {
      return;
    }

    const flashIntensity = resolveFlashIntensity(accessibility);
    const flashVisible = flashIntensity > 0;

    if (this.activeSpitCount > 0) {
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        const meta = this.spitMeta[i];
        const slot = this.spitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        const prevElapsed = meta.elapsedMs;
        const nextElapsed = prevElapsed + dt;
        if (
          isPoisonedOrExpiredSlot(prevElapsed, ACID_SPIT_LIFE_MS) ||
          isPoisonedOrExpiredSlot(nextElapsed, ACID_SPIT_LIFE_MS)
        ) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          meta.impactBrightEvaluated = false;
          meta.impactBright = false;
          slot.bright = false;
          slot.impactBright = false;
          slot.trailAlpha = 0;
          slot.coreAlpha = 0;
          slot.muzzleAlpha = 0;
          slot.impactAlpha = 0;
          continue;
        }
        meta.elapsedMs = nextElapsed;
        if (
          meta.bright &&
          !meta.impactBrightEvaluated &&
          clamp01(meta.elapsedMs / ACID_SPIT_TRAVEL_MS) >= ACID_SPIT_IMPACT_TRIGGER_PROGRESS
        ) {
          meta.impactBrightEvaluated = true;
          this.sanitizeClockAndOnsets();
          this.healGlobalAndExternalCooldowns();
          this.spitBrightCdMs = healHordeBrightCooldown(this.spitBrightCdMs);
          if (
            this.externalBrightCooldownMs <= 0 &&
            meta.spawnSeq === this.nextSpitSeq &&
            this.canOpenBrightOnset(2)
          ) {
            meta.impactBright = true;
            slot.impactBright = true;
            this.recordBrightOnset();
            this.globalBrightCooldownMs = HORDE_BRIGHT_COOLDOWN_MS;
            this.spitBrightCdMs = HORDE_BRIGHT_COOLDOWN_MS;
            this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
          } else {
            meta.impactBright = false;
            slot.impactBright = false;
          }
        }
        this.syncSpitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity, meta.impactBright);
      }
      this.rebuildSpitView();
    }

    if (this.activeSplitCount > 0) {
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
        const meta = this.splitMeta[i];
        const slot = this.splitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        const prevElapsed = meta.elapsedMs;
        const nextElapsed = prevElapsed + dt;
        if (
          isPoisonedOrExpiredSlot(prevElapsed, SPLIT_POD_LIFE_MS) ||
          isPoisonedOrExpiredSlot(nextElapsed, SPLIT_POD_LIFE_MS)
        ) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          if (slot === this.lastTriggeredSplitBurst) {
            this.lastTriggeredSplitBurst = null;
          }
          continue;
        }
        meta.elapsedMs = nextElapsed;
        this.syncSplitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      this.rebuildSplitView();
    }

    if (this.activeVolatileCount > 0) {
      for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
        const meta = this.volatileMeta[i];
        const slot = this.volatileSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        const prevElapsed = meta.elapsedMs;
        const nextElapsed = prevElapsed + dt;
        if (
          isPoisonedOrExpiredSlot(prevElapsed, VOLATILE_DETONATE_LIFE_MS) ||
          isPoisonedOrExpiredSlot(nextElapsed, VOLATILE_DETONATE_LIFE_MS)
        ) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          slot.heatAlpha = 0;
          continue;
        }
        meta.elapsedMs = nextElapsed;
        this.syncVolatileSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      this.rebuildVolatileView();
    }

    if (this.activeEnrageCount > 0) {
      for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
        const meta = this.enrageMeta[i];
        const slot = this.enrageSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        const prevElapsed = meta.elapsedMs;
        const nextElapsed = prevElapsed + dt;
        if (
          isPoisonedOrExpiredSlot(prevElapsed, ENRAGE_IGNITION_LIFE_MS) ||
          isPoisonedOrExpiredSlot(nextElapsed, ENRAGE_IGNITION_LIFE_MS)
        ) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          continue;
        }
        meta.elapsedMs = nextElapsed;
        this.syncEnrageSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      this.rebuildEnrageView();
    }
  }

  /**
   * Zero-advance accessibility resync for mid-hitstop or instant setting toggles
   * across all four active pools without advancing elapsed timers.
   */
  syncAccessibility(accessibility: AccessibilitySettings = DEFAULT_ACCESSIBILITY): void {
    if (!this.isActive()) {
      return;
    }

    const flashIntensity = resolveFlashIntensity(accessibility);
    const flashVisible = flashIntensity > 0;

    if (this.activeSpitCount > 0) {
      let expired = false;
      for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
        const meta = this.spitMeta[i];
        const slot = this.spitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        if (isPoisonedOrExpiredSlot(meta.elapsedMs, ACID_SPIT_LIFE_MS)) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          meta.impactBrightEvaluated = false;
          meta.impactBright = false;
          slot.bright = false;
          slot.impactBright = false;
          slot.trailAlpha = 0;
          slot.coreAlpha = 0;
          slot.muzzleAlpha = 0;
          slot.impactAlpha = 0;
          expired = true;
          continue;
        }
        this.syncSpitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity, meta.impactBright);
      }
      if (expired) {
        this.rebuildSpitView();
      }
    }

    if (this.activeSplitCount > 0) {
      let expired = false;
      for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
        const meta = this.splitMeta[i];
        const slot = this.splitSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        if (isPoisonedOrExpiredSlot(meta.elapsedMs, SPLIT_POD_LIFE_MS)) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          if (slot === this.lastTriggeredSplitBurst) {
            this.lastTriggeredSplitBurst = null;
          }
          expired = true;
          continue;
        }
        this.syncSplitSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      if (expired) {
        this.rebuildSplitView();
      }
    }

    if (this.activeVolatileCount > 0) {
      let expired = false;
      for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
        const meta = this.volatileMeta[i];
        const slot = this.volatileSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        if (isPoisonedOrExpiredSlot(meta.elapsedMs, VOLATILE_DETONATE_LIFE_MS)) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          slot.heatAlpha = 0;
          expired = true;
          continue;
        }
        this.syncVolatileSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      if (expired) {
        this.rebuildVolatileView();
      }
    }

    if (this.activeEnrageCount > 0) {
      let expired = false;
      for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
        const meta = this.enrageMeta[i];
        const slot = this.enrageSlots[i];
        if (!meta || !slot || !meta.active) {
          continue;
        }
        if (isPoisonedOrExpiredSlot(meta.elapsedMs, ENRAGE_IGNITION_LIFE_MS)) {
          meta.active = false;
          meta.elapsedMs = 0;
          meta.bright = false;
          slot.bright = false;
          slot.alpha = 0;
          slot.coreAlpha = 0;
          expired = true;
          continue;
        }
        this.syncEnrageSlot(slot, meta.elapsedMs, flashVisible, flashIntensity);
      }
      if (expired) {
        this.rebuildEnrageView();
      }
    }
  }

  getActiveSpitsView(): readonly AcidSpitBolt[] {
    if (this.activeSpitCount > 0) {
      syncHealthyViewInPlace(
        this.spitMeta,
        this.spitSlots,
        this.activeSpitsView,
        MAX_ACID_SPIT_BOLTS,
        ACID_SPIT_LIFE_MS,
      );
    }
    return this.activeSpitsView;
  }

  getActiveSplitsView(): readonly SplitPodBurst[] {
    if (this.activeSplitCount > 0) {
      syncHealthyViewInPlace(
        this.splitMeta,
        this.splitSlots,
        this.activeSplitsView,
        MAX_SPLIT_POD_BURSTS,
        SPLIT_POD_LIFE_MS,
      );
    }
    return this.activeSplitsView;
  }

  /**
   * Returns the exact pooled SplitPodBurst written by the most recent valid
   * `triggerSplitterRupture()` call (zero-GC), or null if none / invalid / expired / reset.
   */
  getLastTriggeredSplitBurst(): SplitPodBurst | null {
    const burst = this.lastTriggeredSplitBurst;
    if (!burst) {
      return null;
    }
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      if (this.splitSlots[i] === burst) {
        const meta = this.splitMeta[i];
        if (!meta || !meta.active || isPoisonedOrExpiredSlot(meta.elapsedMs, SPLIT_POD_LIFE_MS)) {
          return null;
        }
        return burst;
      }
    }
    return null;
  }

  getActiveVolatileDetonationsView(): readonly VolatileDetonationBurst[] {
    if (this.activeVolatileCount > 0) {
      syncHealthyViewInPlace(
        this.volatileMeta,
        this.volatileSlots,
        this.activeVolatilesView,
        MAX_VOLATILE_DETONATIONS,
        VOLATILE_DETONATE_LIFE_MS,
      );
    }
    return this.activeVolatilesView;
  }

  getActiveEnrageIgnitionsView(): readonly EnrageIgnitionPulse[] {
    if (this.activeEnrageCount > 0) {
      syncHealthyViewInPlace(
        this.enrageMeta,
        this.enrageSlots,
        this.activeEnragesView,
        MAX_ENRAGE_IGNITIONS,
        ENRAGE_IGNITION_LIFE_MS,
      );
    }
    return this.activeEnragesView;
  }

  isActive(): boolean {
    return (
      this.activeSpitCount > 0 ||
      this.activeSplitCount > 0 ||
      this.activeVolatileCount > 0 ||
      this.activeEnrageCount > 0
    );
  }

  hasActiveBrightCooldown(): boolean {
    if (
      isCorruptedHordeClockMs(this.clockMs) ||
      isCorruptedHordeLastOnsetClockMs(this.lastRecordedOnsetClockMs, this.clockMs) ||
      isCorruptedHordeBurstClockMs(this.globalBrightBurstClockMs, this.clockMs)
    ) {
      return true;
    }
    const times = this.brightOnsetTimesMs;
    for (let i = 0; i < times.length; i += 1) {
      if (isCorruptedHordeOnsetTime(times[i]!, this.clockMs)) {
        return true;
      }
    }
    return (
      isHordeBrightCooldownActiveOrCorrupt(this.globalBrightCooldownMs) ||
      isHordeBrightCooldownActiveOrCorrupt(this.externalBrightCooldownMs) ||
      isHordeBrightCooldownActiveOrCorrupt(this.spitBrightCdMs) ||
      isHordeBrightCooldownActiveOrCorrupt(this.splitBrightCdMs) ||
      isHordeBrightCooldownActiveOrCorrupt(this.volatileBrightCdMs) ||
      isHordeBrightCooldownActiveOrCorrupt(this.enrageBrightCdMs) ||
      !this.canOpenBrightOnset(1)
    );
  }

  /**
   * [R76-D2 / R117-1] Cross-channel WCAG 2.3.1 anti-strobe bright-gate interlock hook:
   * monotonically raises the horde-wide and external bright refractory cooldowns (clamped to
   * `[0, 340]ms`, recovering non-finite/negative/over-ceiling cooldowns fail-closed, ignoring
   * non-finite or `<= 0` inputs, recording distinct-timestamp onsets for the 1000ms <=3Hz window,
   * zero heap allocations).
   */
  notifyExternalBrightBurst(cooldownMs = HORDE_BRIGHT_COOLDOWN_MS): void {
    this.sanitizeClockAndOnsets();
    this.healGlobalAndExternalCooldowns();
    this.spitBrightCdMs = healHordeBrightCooldown(this.spitBrightCdMs);
    this.splitBrightCdMs = healHordeBrightCooldown(this.splitBrightCdMs);
    this.volatileBrightCdMs = healHordeBrightCooldown(this.volatileBrightCdMs);
    this.enrageBrightCdMs = healHordeBrightCooldown(this.enrageBrightCdMs);
    if (!Number.isFinite(cooldownMs) || cooldownMs <= 0) {
      return;
    }
    const clamped = Math.min(cooldownMs, HORDE_BRIGHT_COOLDOWN_MS);
    const hadActiveCooldown = this.globalBrightCooldownMs > 0;
    if (clamped > this.globalBrightCooldownMs) {
      this.globalBrightCooldownMs = clamped;
    }
    if (clamped > this.externalBrightCooldownMs) {
      this.externalBrightCooldownMs = clamped;
    }
    this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    if (!hadActiveCooldown || this.clockMs > this.lastRecordedOnsetClockMs) {
      this.recordBrightOnset();
    }
  }

  reset(preserveCooldown = false): void {
    const preserve = preserveCooldown === true;
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      const meta = this.spitMeta[i];
      const slot = this.spitSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
        meta.bright = false;
        meta.impactBrightEvaluated = false;
        meta.impactBright = false;
      }
      if (slot) {
        slot.variant = 'acid';
        slot.bright = false;
        slot.impactBright = false;
        slot.trailAlpha = 0;
        slot.coreAlpha = 0;
        slot.muzzleAlpha = 0;
        slot.impactAlpha = 0;
      }
    }
    this.activeSpitCount = 0;
    this.activeSpitsView.length = 0;
    this.nextSpitSeq = 0;
    this.spitBrightCdMs = preserve ? healHordeBrightCooldown(this.spitBrightCdMs) : 0;

    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      const meta = this.splitMeta[i];
      const slot = this.splitSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
        meta.bright = false;
      }
      if (slot) {
        slot.splitCount = 3;
        slot.bright = false;
        slot.alpha = 0;
        slot.coreAlpha = 0;
      }
    }
    this.activeSplitCount = 0;
    this.activeSplitsView.length = 0;
    this.nextSplitSeq = 0;
    this.splitBrightCdMs = preserve ? healHordeBrightCooldown(this.splitBrightCdMs) : 0;
    this.lastTriggeredSplitBurst = null;

    for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
      const meta = this.volatileMeta[i];
      const slot = this.volatileSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
        meta.bright = false;
      }
      if (slot) {
        slot.bright = false;
        slot.alpha = 0;
        slot.coreAlpha = 0;
        slot.heatAlpha = 0;
        slot.hasHeatSpike = false;
      }
    }
    this.activeVolatileCount = 0;
    this.activeVolatilesView.length = 0;
    this.nextVolatileSeq = 0;
    this.volatileBrightCdMs = preserve ? healHordeBrightCooldown(this.volatileBrightCdMs) : 0;

    for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
      const meta = this.enrageMeta[i];
      const slot = this.enrageSlots[i];
      if (meta) {
        meta.active = false;
        meta.elapsedMs = 0;
        meta.spawnSeq = 0;
        meta.bright = false;
      }
      if (slot) {
        slot.bright = false;
        slot.alpha = 0;
        slot.coreAlpha = 0;
      }
    }
    this.activeEnrageCount = 0;
    this.activeEnragesView.length = 0;
    this.nextEnrageSeq = 0;
    if (preserve) {
      this.sanitizeClockAndOnsets();
      this.enrageBrightCdMs = healHordeBrightCooldown(this.enrageBrightCdMs);
      this.globalBrightCooldownMs = healHordeBrightCooldown(this.globalBrightCooldownMs);
      this.externalBrightCooldownMs = healHordeBrightCooldown(this.externalBrightCooldownMs);
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
    } else {
      this.enrageBrightCdMs = 0;
      this.clockMs = 0;
      this.globalBrightCooldownMs = 0;
      this.externalBrightCooldownMs = 0;
      this.globalBrightBurstClockMs = Number.NEGATIVE_INFINITY;
      this.lastRecordedOnsetClockMs = Number.NEGATIVE_INFINITY;
      this.brightOnsetTimesMs.fill(BRIGHT_ONSET_INIT_MS);
    }
  }

  private syncSpitSlot(
    slot: MutableAcidSpitBolt,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
    impactBright: boolean,
  ): void {
    const travelProgress = clamp01(elapsedMs / ACID_SPIT_TRAVEL_MS);
    const lifeProgress = clamp01(elapsedMs / ACID_SPIT_LIFE_MS);
    const fadeProgress =
      elapsedMs <= ACID_SPIT_TRAVEL_MS
        ? 0
        : clamp01((elapsedMs - ACID_SPIT_TRAVEL_MS) / ACID_SPIT_FADE_MS);

    const headT = travelProgress >= 1 ? 1 : easeOutBolt(travelProgress);
    const tailT =
      elapsedMs <= ACID_SPIT_TRAVEL_MS
        ? Math.max(0, headT - ACID_SPIT_TAIL_LAG)
        : lerp(1 - ACID_SPIT_TAIL_LAG, 1, easeOutQuad(fadeProgress));

    slot.travelProgress = travelProgress;
    slot.lifeProgress = lifeProgress;
    slot.headX = lerp(slot.sourceX, slot.targetX, headT);
    slot.headY = lerp(slot.sourceY, slot.targetY, headT);
    slot.tailX = lerp(slot.sourceX, slot.targetX, tailT);
    slot.tailY = lerp(slot.sourceY, slot.targetY, tailT);

    const envelopeExp = 1.15;
    const trailEnvelope = fadeProgress <= 0 ? 1 : Math.pow(1 - fadeProgress, envelopeExp);
    const muzzleEnvelope =
      elapsedMs < ACID_SPIT_MUZZLE_MS
        ? Math.pow(1 - clamp01(elapsedMs / ACID_SPIT_MUZZLE_MS), envelopeExp)
        : 0;

    let impactEnvelope = 0;
    if (travelProgress >= ACID_SPIT_IMPACT_TRIGGER_PROGRESS) {
      const impactT = clamp01((elapsedMs - ACID_SPIT_IMPACT_START_MS) / ACID_SPIT_IMPACT_SPAN_MS);
      impactEnvelope = Math.pow(1 - impactT, envelopeExp);
      slot.impactRadius = lerp(
        ACID_SPIT_IMPACT_START_RADIUS,
        ACID_SPIT_IMPACT_END_RADIUS,
        easeOutQuad(fadeProgress),
      );
    } else {
      slot.impactRadius = ACID_SPIT_IMPACT_START_RADIUS;
    }

    const effectiveImpactBright =
      slot.bright && impactBright && travelProgress >= ACID_SPIT_IMPACT_TRIGGER_PROGRESS;
    slot.impactBright = effectiveImpactBright;

    const isHeat = slot.variant === 'heat';
    if (!slot.bright) {
      slot.boltColor = isHeat ? HEAT_SPIT_NON_FLASH_BOLT_COLOR : ACID_SPIT_NON_FLASH_BOLT_COLOR;
      slot.coreColor = isHeat ? HEAT_SPIT_NON_FLASH_CORE_COLOR : ACID_SPIT_NON_FLASH_CORE_COLOR;
      slot.trailAlpha = clamp(
        HORDE_THROTTLED_PEAK_ALPHA * trailEnvelope,
        0,
        HORDE_THROTTLED_PEAK_ALPHA,
      );
      slot.coreAlpha = 0;
      slot.muzzleAlpha = clamp(
        HORDE_THROTTLED_PEAK_ALPHA * muzzleEnvelope,
        0,
        HORDE_THROTTLED_PEAK_ALPHA,
      );
      const throttledImpactPeak = isHeat
        ? HEAT_SPIT_THROTTLED_IMPACT_PEAK
        : HORDE_THROTTLED_PEAK_ALPHA;
      slot.impactAlpha = clamp(throttledImpactPeak * impactEnvelope, 0, throttledImpactPeak);
      return;
    }

    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const colorRamp = isHeat ? syncVolatileFlashRamp(effFlash) : syncAcidFlashRamp(effFlash);
    const alphaRamp = isHeat
      ? colorRamp * (0.8 + 0.2 * colorRamp)
      : colorRamp * (0.65 + 0.35 * colorRamp);
    const coreRamp = syncBulwarkRimRamp(effFlash);
    slot.boltColor = isHeat
      ? lerpColorHexMonotonic(HEAT_SPIT_NON_FLASH_BOLT_COLOR, HEAT_SPIT_FLASH_BOLT_COLOR, colorRamp)
      : lerpColorHexMonotonic(ACID_SPIT_NON_FLASH_BOLT_COLOR, ACID_SPIT_FLASH_BOLT_COLOR, colorRamp);
    slot.coreColor = isHeat
      ? lerpColorHex(HEAT_SPIT_NON_FLASH_CORE_COLOR, HEAT_SPIT_FLASH_CORE_COLOR, coreRamp)
      : lerpColorHex(ACID_SPIT_NON_FLASH_CORE_COLOR, ACID_SPIT_FLASH_CORE_COLOR, coreRamp);
    const nonFlashTrailPeak = isHeat
      ? HEAT_SPIT_NON_FLASH_TRAIL_PEAK
      : ACID_SPIT_NON_FLASH_TRAIL_PEAK;
    slot.trailAlpha = clamp(
      lerp(nonFlashTrailPeak, ACID_SPIT_FLASH_TRAIL_MAX, alphaRamp) * trailEnvelope,
      0,
      ACID_SPIT_FLASH_TRAIL_MAX,
    );
    slot.coreAlpha =
      coreRamp > 0
        ? clamp(ACID_SPIT_FLASH_CORE_MAX * coreRamp * trailEnvelope, 0, ACID_SPIT_FLASH_CORE_MAX)
        : 0;
    const nonFlashMuzzlePeak = isHeat
      ? HEAT_SPIT_NON_FLASH_MUZZLE_PEAK
      : ACID_SPIT_NON_FLASH_MUZZLE_PEAK;
    slot.muzzleAlpha = clamp(
      lerp(nonFlashMuzzlePeak, ACID_SPIT_FLASH_MUZZLE_MAX, alphaRamp) * muzzleEnvelope,
      0,
      ACID_SPIT_FLASH_MUZZLE_MAX,
    );
    if (effectiveImpactBright) {
      const nonFlashImpactPeak = isHeat
        ? HEAT_SPIT_NON_FLASH_IMPACT_PEAK
        : ACID_SPIT_NON_FLASH_IMPACT_PEAK;
      slot.impactAlpha = clamp(
        lerp(nonFlashImpactPeak, ACID_SPIT_FLASH_IMPACT_MAX, alphaRamp) * impactEnvelope,
        0,
        ACID_SPIT_FLASH_IMPACT_MAX,
      );
    } else {
      const throttledImpactPeak = isHeat
        ? HEAT_SPIT_THROTTLED_IMPACT_PEAK
        : HORDE_THROTTLED_PEAK_ALPHA;
      slot.impactAlpha = clamp(throttledImpactPeak * impactEnvelope, 0, throttledImpactPeak);
    }
  }

  private syncSplitSlot(
    slot: MutableSplitPodBurst,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(elapsedMs / SPLIT_POD_LIFE_MS);
    const eased = easeOutQuad(progress);

    slot.progress = progress;
    slot.ringRadius = lerp(slot.radius * 0.5, slot.radius * 2.4, eased);

    const filamentLength = lerp(slot.radius * 0.4, slot.radius * 2.1, eased);
    const isTwoWay = slot.splitCount === 2;
    const fanDx = (isTwoWay ? SPLIT_FAN_TWO_SIN : SPLIT_FAN_SIN) * filamentLength;
    const fanDy = (isTwoWay ? SPLIT_FAN_TWO_COS : SPLIT_FAN_COS) * filamentLength;

    // 3-way downward split fan (-55/0/+55 deg) or 2-way downward fan (-48/+48 deg, f1 finite midpoint)
    slot.f0x = slot.x - fanDx;
    slot.f0y = slot.y + fanDy;
    slot.f1x = slot.x;
    slot.f1y = slot.y + filamentLength;
    slot.f2x = slot.x + fanDx;
    slot.f2y = slot.y + fanDy;

    if (!slot.bright) {
      slot.ringColor = SPLIT_POD_NON_FLASH_RING_COLOR;
      slot.filamentColor = SPLIT_POD_NON_FLASH_FILAMENT_COLOR;
      slot.alpha = clamp(
        HORDE_THROTTLED_PEAK_ALPHA * Math.pow(1 - progress, 1.15),
        0,
        HORDE_THROTTLED_PEAK_ALPHA,
      );
      slot.coreAlpha = 0;
      return;
    }

    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const rampFlash = syncSplitFlashRamp(effFlash);
    slot.ringColor = lerpColorHexMonotonic(
      SPLIT_POD_NON_FLASH_RING_COLOR,
      SPLIT_POD_FLASH_RING_COLOR,
      effFlash,
    );
    slot.filamentColor = lerpColorHexMonotonic(
      SPLIT_POD_NON_FLASH_FILAMENT_COLOR,
      SPLIT_POD_FLASH_FILAMENT_COLOR,
      effFlash,
    );
    const peakAlpha = lerp(SPLIT_POD_NON_FLASH_ALPHA_PEAK, SPLIT_POD_FLASH_ALPHA_MAX, rampFlash);
    const decayExp = lerp(1.15, 1.1, rampFlash);
    slot.alpha = clamp(peakAlpha * Math.pow(1 - progress, decayExp), 0, 1);
    slot.coreAlpha =
      effFlash > 0
        ? clamp(
            SPLIT_POD_MAX_CORE_ALPHA * effFlash * Math.pow(1 - progress, 1.55),
            0,
            SPLIT_POD_MAX_CORE_ALPHA * effFlash,
          )
        : 0;
  }

  private syncVolatileSlot(
    slot: MutableVolatileDetonationBurst,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(elapsedMs / VOLATILE_DETONATE_LIFE_MS);
    const eased = easeOutQuad(progress);

    slot.progress = progress;
    slot.ringRadius = lerp(slot.radius * 0.45, slot.radius * 2.8, eased);
    slot.heatRingRadius = lerp(slot.radius * 0.3, slot.radius * 2.15, easeOutBolt(progress));

    if (!slot.bright) {
      slot.ringColor = VOLATILE_DETONATE_NON_FLASH_RING_COLOR;
      slot.heatRingColor = VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR;
      const calmAlpha = clamp(
        HORDE_THROTTLED_PEAK_ALPHA * Math.pow(1 - progress, 1.15),
        0,
        HORDE_THROTTLED_PEAK_ALPHA,
      );
      slot.alpha = calmAlpha;
      slot.coreAlpha = 0;
      // Single-layer outer ring is amortized cross-pool by drawHordeSpecialFx; suppress secondary heatAlpha on !bright.
      slot.heatAlpha = 0;
      return;
    }

    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const colorRamp = syncVolatileFlashRamp(effFlash);
    const alphaRamp = colorRamp * (0.8 + 0.2 * colorRamp);
    slot.ringColor = lerpColorHexMonotonic(
      VOLATILE_DETONATE_NON_FLASH_RING_COLOR,
      VOLATILE_DETONATE_FLASH_RING_COLOR,
      colorRamp,
    );
    slot.heatRingColor = lerpColorHexMonotonic(
      VOLATILE_DETONATE_NON_FLASH_HEAT_RING_COLOR,
      VOLATILE_DETONATE_FLASH_HEAT_RING_COLOR,
      colorRamp,
    );
    const peakAlpha = lerp(
      VOLATILE_DETONATE_NON_FLASH_ALPHA_PEAK,
      VOLATILE_DETONATE_FLASH_ALPHA_MAX,
      alphaRamp,
    );
    const decayExp = lerp(1.15, 1.1, alphaRamp);
    slot.alpha = clamp(peakAlpha * Math.pow(1 - progress, decayExp), 0, 1);
    slot.coreAlpha =
      effFlash > 0
        ? clamp(
            VOLATILE_DETONATE_MAX_CORE_ALPHA * effFlash * Math.pow(1 - progress, 1.55),
            0,
            VOLATILE_DETONATE_MAX_CORE_ALPHA * effFlash,
          )
        : 0;
    if (slot.hasHeatSpike) {
      const peakHeatAlpha = lerp(
        VOLATILE_DETONATE_NON_FLASH_HEAT_ALPHA_PEAK,
        VOLATILE_DETONATE_FLASH_HEAT_ALPHA_MAX,
        alphaRamp,
      );
      slot.heatAlpha = clamp(peakHeatAlpha * Math.pow(1 - progress, 1.15), 0, 1);
    } else {
      slot.heatAlpha = 0;
    }
  }

  private syncEnrageSlot(
    slot: MutableEnrageIgnitionPulse,
    elapsedMs: number,
    flashVisible: boolean,
    flashIntensity: number,
  ): void {
    const progress = clamp01(elapsedMs / ENRAGE_IGNITION_LIFE_MS);
    const eased = easeOutQuad(progress);

    slot.progress = progress;
    slot.ringRadius = lerp(slot.radius * 0.55, slot.radius * 2.55, eased);
    slot.sparkDist = lerp(slot.radius * 0.45, slot.radius * 2.35, easeOutBolt(progress));

    if (!slot.bright) {
      slot.ringColor = ENRAGE_IGNITION_NON_FLASH_RING_COLOR;
      slot.sparkColor = ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR;
      slot.alpha = clamp(
        HORDE_THROTTLED_PEAK_ALPHA * Math.pow(1 - progress, 1.15),
        0,
        HORDE_THROTTLED_PEAK_ALPHA,
      );
      slot.coreAlpha = 0;
      return;
    }

    const effFlash = resolveEffectiveFlash(flashVisible, flashIntensity);
    const colorRamp = syncEnrageFlashRamp(effFlash);
    const alphaRamp = colorRamp * (0.8 + 0.2 * colorRamp);
    slot.ringColor = lerpColorHexMonotonic(
      ENRAGE_IGNITION_NON_FLASH_RING_COLOR,
      ENRAGE_IGNITION_FLASH_RING_COLOR,
      colorRamp,
    );
    slot.sparkColor = lerpColorHexMonotonic(
      ENRAGE_IGNITION_NON_FLASH_SPARK_COLOR,
      ENRAGE_IGNITION_FLASH_SPARK_COLOR,
      colorRamp,
    );
    const peakAlpha = lerp(
      ENRAGE_IGNITION_NON_FLASH_ALPHA_PEAK,
      ENRAGE_IGNITION_FLASH_ALPHA_MAX,
      alphaRamp,
    );
    slot.alpha = clamp(peakAlpha * Math.pow(1 - progress, 1.15), 0, 1);
    slot.coreAlpha =
      effFlash > 0
        ? clamp(
            ENRAGE_IGNITION_MAX_CORE_ALPHA * effFlash * Math.pow(1 - progress, 1.55),
            0,
            ENRAGE_IGNITION_MAX_CORE_ALPHA * effFlash,
          )
        : 0;
  }

  private rebuildSpitView(): void {
    const view = this.activeSpitsView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_ACID_SPIT_BOLTS; i += 1) {
      const meta = this.spitMeta[i];
      const slot = this.spitSlots[i];
      if (meta && slot && meta.active) {
        count += 1;
        if (!isPoisonedOrExpiredSlot(meta.elapsedMs, ACID_SPIT_LIFE_MS)) {
          view.push(slot);
        }
      }
    }
    this.activeSpitCount = count;
  }

  private rebuildSplitView(): void {
    const view = this.activeSplitsView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_SPLIT_POD_BURSTS; i += 1) {
      const meta = this.splitMeta[i];
      const slot = this.splitSlots[i];
      if (meta && slot && meta.active) {
        count += 1;
        if (!isPoisonedOrExpiredSlot(meta.elapsedMs, SPLIT_POD_LIFE_MS)) {
          view.push(slot);
        }
      }
    }
    this.activeSplitCount = count;
  }

  private rebuildVolatileView(): void {
    const view = this.activeVolatilesView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_VOLATILE_DETONATIONS; i += 1) {
      const meta = this.volatileMeta[i];
      const slot = this.volatileSlots[i];
      if (meta && slot && meta.active) {
        count += 1;
        if (!isPoisonedOrExpiredSlot(meta.elapsedMs, VOLATILE_DETONATE_LIFE_MS)) {
          view.push(slot);
        }
      }
    }
    this.activeVolatileCount = count;
  }

  private rebuildEnrageView(): void {
    const view = this.activeEnragesView;
    view.length = 0;
    let count = 0;
    for (let i = 0; i < MAX_ENRAGE_IGNITIONS; i += 1) {
      const meta = this.enrageMeta[i];
      const slot = this.enrageSlots[i];
      if (meta && slot && meta.active) {
        count += 1;
        if (!isPoisonedOrExpiredSlot(meta.elapsedMs, ENRAGE_IGNITION_LIFE_MS)) {
          view.push(slot);
        }
      }
    }
    this.activeEnrageCount = count;
  }
}
