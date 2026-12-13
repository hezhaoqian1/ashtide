import type { BossAbilityKind, BossAbilityPhase, DeployableKind, SimEvent } from '../sim/types.ts';
import {
  DEFAULT_AUDIO_SETTINGS,
  DEFAULT_SPATIAL_ROAD_LEFT,
  DEFAULT_SPATIAL_ROAD_RIGHT,
  MAX_AUDIO_VOICES,
  MAX_SPATIAL_PAN,
  SPATIAL_PAN_DEADZONE,
  computeSpatialPan,
  isTurretDelivery,
  normalizeAudioSettings,
  resolveAudioWeaponKind,
  resolveBossAudioProfile,
  resolveHitImpactTier,
} from './types.ts';
import type {
  ArmoryAudioAction,
  AudioBufferLike,
  AudioBufferSourceNodeLike,
  AudioContextLike,
  AudioEndedHandler,
  AudioNodeLike,
  AudioParamLike,
  AudioScheduledSourceNodeLike,
  AudioSettings,
  AudioTelemetrySnapshot,
  AudioToneShape,
  AudioWeaponKind,
  BiquadFilterNodeLike,
  BladeAudioPhase,
  BladePhaseEventLike,
  BossAudioProfile,
  BossWarningEventLike,
  CardAudioRarity,
  DynamicsCompressorNodeLike,
  GainNodeLike,
  HitImpactTier,
  MixPreviewCueKind,
  MortarDetonateEventLike,
  OscillatorNodeLike,
  PlayCardDealOptions,
  PlayHitSoundOptions,
  PlayUpgradeSelectOptions,
  ProceduralSoundEngineOptions,
  RunEndAudioOutcome,
  StereoPannerNodeLike,
  ThrottleChangeEventLike,
  TurretDelivery,
  TurretHitAudioVariant,
} from './types.ts';
import {
  DEFAULT_MUSIC_VOLUME,
  ProceduralMusicEngine,
  type MusicStateInput,
  type MusicTelemetrySnapshot,
} from './musicEngine.ts';

export interface BossAbilityEventLike {
  readonly type: 'boss_ability';
  readonly tick?: number | undefined;
  readonly targetId?: number | undefined;
  readonly kind?: string | undefined;
  readonly abilityKind: BossAbilityKind;
  readonly phase: BossAbilityPhase;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly value?: number | undefined;
  readonly backfireShieldDamage?: number | undefined;
  readonly counterplayBreak?: boolean | undefined;
  readonly [key: string]: unknown;
}

export type BossInterruptAudioVariant = 'standard' | 'shield_shatter' | 'bare_core_backfire';

export type SoundEngineEvent =
  | SimEvent
  | BossWarningEventLike
  | BossAbilityEventLike
  | ThrottleChangeEventLike
  | MortarDetonateEventLike
  | BladePhaseEventLike;

export const MAX_VOICES = MAX_AUDIO_VOICES;

const DEFAULT_AUDIO_SEED = 0x41534854;
const NOISE_BUFFER_SEED_SALT = 0x9e3779b9;
const MIN_EXP_VALUE = 0.0001;
const MIN_FREQ_HZ = 20;
const GUARDRAIL_BOUNCE_PAN = 0.62;

interface BossWarningAudioRecipe {
  readonly durationSec: number;
  readonly attackSec: number;
  readonly hornFilter: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly midHz: number;
    readonly midRatio: number;
    readonly endHz: number;
    readonly q: number;
  };
  readonly airFilter: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly midHz: number;
    readonly midRatio: number;
    readonly endHz: number;
    readonly q: number;
  };
  readonly chord: ReadonlyArray<{ readonly shape: AudioToneShape; readonly hz: number }>;
}

const BOSS_WARNING_RECIPES: Readonly<Record<BossAudioProfile, BossWarningAudioRecipe>> = {
  ironspine_horn: {
    durationSec: 1.05,
    attackSec: 0.14,
    hornFilter: { type: 'lowpass', startHz: 180, midHz: 420, midRatio: 0.28, endHz: 140, q: 1.6 },
    airFilter: { type: 'lowpass', startHz: 160, midHz: 300, midRatio: 0.28, endHz: 110, q: 1.0 },
    chord: [
      { shape: 'sawtooth', hz: 55 },
      { shape: 'sawtooth', hz: 55.6 },
      { shape: 'triangle', hz: 82.5 },
      { shape: 'triangle', hz: 110 },
    ],
  },
  molten_siren: {
    durationSec: 1.08,
    attackSec: 0.12,
    hornFilter: { type: 'lowpass', startHz: 260, midHz: 720, midRatio: 0.3, endHz: 220, q: 2.2 },
    airFilter: { type: 'lowpass', startHz: 240, midHz: 480, midRatio: 0.3, endHz: 180, q: 1.1 },
    chord: [
      { shape: 'triangle', hz: 73.4 },
      { shape: 'triangle', hz: 74.1 },
      { shape: 'sine', hz: 110 },
      { shape: 'triangle', hz: 146.8 },
    ],
  },
  abyss_drone: {
    durationSec: 1.15,
    attackSec: 0.16,
    hornFilter: { type: 'lowpass', startHz: 150, midHz: 480, midRatio: 0.26, endHz: 120, q: 2.3 },
    airFilter: { type: 'lowpass', startHz: 130, midHz: 260, midRatio: 0.26, endHz: 95, q: 1.1 },
    chord: [
      { shape: 'sawtooth', hz: 46 },
      { shape: 'sawtooth', hz: 46.6 },
      { shape: 'square', hz: 69 },
      { shape: 'triangle', hz: 92 },
    ],
  },
  finale_brass_choir: {
    durationSec: 1.25,
    attackSec: 0.18,
    hornFilter: { type: 'lowpass', startHz: 200, midHz: 640, midRatio: 0.3, endHz: 170, q: 1.8 },
    airFilter: { type: 'lowpass', startHz: 180, midHz: 380, midRatio: 0.3, endHz: 130, q: 1.0 },
    chord: [
      { shape: 'sawtooth', hz: 36.7 },
      { shape: 'sawtooth', hz: 73.4 },
      { shape: 'triangle', hz: 110 },
      { shape: 'triangle', hz: 146.8 },
    ],
  },
};

interface BossSpawnAudioRecipe {
  readonly shape: AudioToneShape;
  readonly freqs: readonly [number, number];
  readonly hornFilter: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly midHz: number;
    readonly midRatio: number;
    readonly endHz: number;
    readonly q: number;
  };
  readonly noiseStartHz: number;
  readonly noiseFilter: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly q: number;
  };
}

const BOSS_SPAWN_RECIPES: Readonly<Record<BossAudioProfile, BossSpawnAudioRecipe>> = {
  ironspine_horn: {
    shape: 'sawtooth',
    freqs: [55, 55.8],
    hornFilter: { type: 'lowpass', startHz: 240, midHz: 620, midRatio: 0.32, endHz: 200, q: 2.0 },
    noiseStartHz: 320,
    noiseFilter: { type: 'lowpass', startHz: 320, q: 1.0 },
  },
  molten_siren: {
    shape: 'triangle',
    freqs: [73.4, 74.3],
    hornFilter: { type: 'lowpass', startHz: 320, midHz: 860, midRatio: 0.34, endHz: 260, q: 2.2 },
    noiseStartHz: 420,
    noiseFilter: { type: 'lowpass', startHz: 420, q: 1.0 },
  },
  abyss_drone: {
    shape: 'sawtooth',
    freqs: [46, 46.8],
    hornFilter: { type: 'lowpass', startHz: 190, midHz: 520, midRatio: 0.3, endHz: 155, q: 2.4 },
    noiseStartHz: 260,
    noiseFilter: { type: 'lowpass', startHz: 260, q: 1.0 },
  },
  finale_brass_choir: {
    shape: 'sawtooth',
    freqs: [36.7, 73.4],
    hornFilter: { type: 'lowpass', startHz: 280, midHz: 780, midRatio: 0.32, endHz: 220, q: 2.1 },
    noiseStartHz: 360,
    noiseFilter: { type: 'lowpass', startHz: 360, q: 1.0 },
  },
};

const BOSS_PHASE_PITCH_MULT: Readonly<Record<BossAudioProfile, number>> = {
  ironspine_horn: 1,
  molten_siren: 1.18,
  abyss_drone: 0.84,
  finale_brass_choir: 1.08,
};
const TAIL_FADE_SEC = 0.005;
const PREEMPT_STOP_OFFSET_SEC = TAIL_FADE_SEC + 0.001;
const PREEMPT_EXPIRE_OFFSET_SEC = TAIL_FADE_SEC + 0.002;
const STOP_PAD_SEC = 0.005;
const VOICE_EXPIRY_MARGIN_SEC = 0.02;
const MUTE_RAMP_SEC = 0.015;
const NOISE_BUFFER_DURATION_SEC = 1.0;
const VOICE_POOL_SPARE_SLOTS = 6;
const INITIAL_POOLED_SOURCE_CAPACITY = 14;
const ONENDED_EPOCH_COUNT = 4;
const ONENDED_EPOCH_MASK = ONENDED_EPOCH_COUNT - 1;
const MAX_SAFE_AUDIO_TIME_SEC = 1e9;
const MAX_SAFE_SCHEDULE_TIME_SEC = MAX_SAFE_AUDIO_TIME_SEC + 60;
const MAX_SAFE_MUSIC_TIME_SEC = 31_535_940;

const WEAPON_THROTTLE_MS: Readonly<Record<AudioWeaponKind, number>> = {
  heavy_cannon: 80,
  autocannon: 38,
  scattergun: 70,
  pierce_lance: 60,
  boomerang_blade: 70,
  incendiary_mortar: 80,
};

const WEAPON_THROTTLE_KEYS: Readonly<Record<AudioWeaponKind, string>> = {
  heavy_cannon: 'fire:heavy_cannon',
  autocannon: 'fire:autocannon',
  scattergun: 'fire:scattergun',
  pierce_lance: 'fire:pierce_lance',
  boomerang_blade: 'fire:boomerang_blade',
  incendiary_mortar: 'fire:incendiary_mortar',
};

const DELIVERY_THROTTLE_MS: Readonly<Record<TurretDelivery, number>> = {
  rapid_stream: 38,
  pierce_slug: 80,
  breach_scatter: 70,
  escalating_lance: 60,
  delayed_mortar: 80,
  returning_blade: 70,
};

const DELIVERY_THROTTLE_KEYS: Readonly<Record<TurretDelivery, string>> = {
  rapid_stream: 'turret_fire:rapid_stream',
  pierce_slug: 'turret_fire:pierce_slug',
  breach_scatter: 'turret_fire:breach_scatter',
  escalating_lance: 'turret_fire:escalating_lance',
  delayed_mortar: 'turret_fire:delayed_mortar',
  returning_blade: 'turret_fire:returning_blade',
};

export const MORTAR_DETONATE_COOLDOWN_MS = 90;
export const BLADE_PHASE_COOLDOWN_MS = 110;

const HIT_NORMAL_THROTTLE_MS = 35;
export const HIT_LIGHT_THROTTLE_MS = 28;
export const HIT_HEAVY_THROTTLE_MS = 50;
export const HIT_PIERCE_THROTTLE_MS = 18;
const HIT_ARMORED_THROTTLE_MS = 40;
export const HIT_SHIELD_ABSORB_THROTTLE_MS = 38;
export const HIT_SHIELD_BYPASS_THROTTLE_MS = 36;
export const ENEMY_SHIELD_BREAK_THROTTLE_MS = 70;
const HIT_CRIT_THROTTLE_MS = 45;
const MAX_PIERCE_ESCALATION_COUNT = 6;
const PIERCE_PITCH_STEP = 0.06;
const KILL_THROTTLE_MS = 45;
export const MULTI_KILL_SWEEP_THROTTLE_MS = 65;
export const MULTI_KILL_COLLAPSE_THROTTLE_MS = 90;
export const WARDER_COLLAPSE_THROTTLE_MS = 75;
const TURRET_HIT_THROTTLE_MS = 120;
const BOSS_WARNING_THROTTLE_MS = 1000;
const BOSS_PHASE_CHANGE_THROTTLE_MS = 120;
const BOSS_DEATH_THROTTLE_MS = 180;
export const BOSS_ABILITY_COOLDOWN_MS: Readonly<
  Record<BossAbilityKind, Readonly<Record<BossAbilityPhase, number>>>
> = {
  heat_flare: { telegraph: 100, trigger: 100 },
  lunge_surge: { telegraph: 100, trigger: 100 },
  summon: { telegraph: 100, trigger: 100 },
  ranged_barrage: { telegraph: 180, trigger: 180 },
  shield_tether: { telegraph: 200, trigger: 200 },
  charge_interrupt: { telegraph: 180, trigger: 200 },
  rule_override: { telegraph: 320, trigger: 360 },
};
const BOSS_ABILITY_THROTTLE_KEYS: Readonly<
  Record<BossAbilityKind, Readonly<Record<BossAbilityPhase, string>>>
> = {
  heat_flare: {
    telegraph: 'boss_ability:heat_flare:telegraph',
    trigger: 'boss_ability:heat_flare:trigger',
  },
  lunge_surge: {
    telegraph: 'boss_ability:lunge_surge:telegraph',
    trigger: 'boss_ability:lunge_surge:trigger',
  },
  summon: {
    telegraph: 'boss_ability:summon:telegraph',
    trigger: 'boss_ability:summon:trigger',
  },
  ranged_barrage: {
    telegraph: 'boss_ability:ranged_barrage:telegraph',
    trigger: 'boss_ability:ranged_barrage:trigger',
  },
  shield_tether: {
    telegraph: 'boss_ability:shield_tether:telegraph',
    trigger: 'boss_ability:shield_tether:trigger',
  },
  charge_interrupt: {
    telegraph: 'boss_ability:charge_interrupt:telegraph',
    trigger: 'boss_ability:charge_interrupt:trigger',
  },
  rule_override: {
    telegraph: 'boss_ability:rule_override:telegraph',
    trigger: 'boss_ability:rule_override:trigger',
  },
};
const THROTTLE_CHANGE_THROTTLE_MS = 45;
const REDLINE_ENTER_THROTTLE_MS = 750;
export const REDLINE_WARN_COOLDOWN_MS = 900;
export const THERMAL_BRINK_TICK_COOLDOWN_MS = 850;
export const CHAMBER_READY_CLICK_COOLDOWN_MS = 260;
export const HEAT_VENT_COOLDOWN_MS = 260;
export const OVERHEAT_LOCKED_CLICK_COOLDOWN_MS = 280;
export const OVERHEAT_MISFIRE_COOLDOWN_MS = 320;
const SPITTER_SPIT_THROTTLE_MS = 110;
const SPLITTER_RUPTURE_THROTTLE_MS = 90;
export const HEAT_HEX_BOLT_THROTTLE_MS = 120;
export const VOLATILE_DETONATE_THROTTLE_MS = 130;
export const ASHER_ENRAGE_THROTTLE_MS = 220;
export const FLARE_SKITTER_POUNCE_THROTTLE_MS = 110;
export const FLARE_SKITTER_DETONATE_THROTTLE_MS = 130;
export const CINDER_BROOD_SPLIT_THROTTLE_MS = 140;
export const BARRIER_DEFLECT_THROTTLE_MS = 55;
export const SHIELD_BLOCK_CLANG_THROTTLE_MS = 36;
export const ASHLING_SHIELD_SHATTER_THROTTLE_MS = 65;
export const GUARDRAIL_BOUNCE_THROTTLE_MS = 42;
export const OVERKILL_BLAST_THROTTLE_MS = 65;
export const EMBER_DETONATE_THROTTLE_MS = 75;
export const ARC_CHAIN_THROTTLE_MS = 48;
export const SHIELD_DISCHARGE_THROTTLE_MS = 110;
export const DEPLOYABLE_SPAWN_THROTTLE_MS = 140;
export const DEPLOYABLE_FIRE_THROTTLE_MS = 70;
export const QUENCH_CONE_THROTTLE_MS = 120;
export const FUEL_AIR_BLAST_THROTTLE_MS = 95;
export const BULWARK_SLAM_THROTTLE_MS = 130;
export const PAIN_SHACKLE_LINK_THROTTLE_MS = 85;
export const FURNACE_BLAST_THROTTLE_MS = 120;
export const RESONANCE_CRATER_THROTTLE_MS = 120;
export const CAPACITOR_STRIKE_THROTTLE_MS = 95;
export const SLAG_MINE_DETONATE_THROTTLE_MS = 100;
export const CINDERLET_DETONATE_THROTTLE_MS = 75;
export const TRENCH_SPIKE_THROTTLE_MS = 115;
export const EMERGENCY_BULKHEAD_THROTTLE_MS = 250;
export const SLAG_CONTAGION_THROTTLE_MS = 85;
export const BOSS_INTERRUPT_STAGGER_THROTTLE_MS = 200;
export const BOSS_TETHER_BREAK_THROTTLE_MS = 150;
export const COOLANT_BACKWASH_SNAP_THROTTLE_MS = 220;
export const BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS = 200;
export const VOLATILE_ASHFALL_BLAST_THROTTLE_MS = 120;
export const THERMAL_SHIELD_CAPACITOR_THROTTLE_MS = 180;
export const GRAVITY_BARRICADE_BLAST_THROTTLE_MS = 130;
export const KILN_DRAFT_WIND_THROTTLE_MS = 260;
export const SHATTER_BREACH_CONE_THROTTLE_MS = 100;
export const FILAMENT_SPAWN_THROTTLE_MS = 85;
export const CARD_DEAL_THROTTLE_MS = 120;
export const CARD_HOVER_THROTTLE_MS = 45;
export const ARMORY_ACTION_THROTTLE_MS = 55;
export const RUN_END_THROTTLE_MS = 220;
export const MIX_PREVIEW_THROTTLE_MS = 80;
export const BUNKER_CRITICAL_ALERT_THROTTLE_MS = 1400;
export const BUNKER_CRITICAL_HP_THRESHOLD = 0.3;
export const BUNKER_LAST_STAND_HP_THRESHOLD = 0.15;
const MIX_PREVIEW_SPATIAL_PAN = 0.55;
const THROTTLE_TIER_PITCH_HZ: readonly [number, number, number, number] = [380, 510, 660, 840];

interface AudioContextConstructorLike {
  new (): AudioContextLike;
}

interface GlobalAudioScope {
  readonly AudioContext?: AudioContextConstructorLike;
  readonly webkitAudioContext?: AudioContextConstructorLike;
}

interface PooledSourceEntry {
  kind: 'oscillator' | 'buffer';
  source: AudioScheduledSourceNodeLike | null;
  bufferSource: AudioBufferSourceNodeLike | null;
  startTime: number;
  stopTime: number;
  bufferOffset: number;
  ended: boolean;
  readonly onEndedByEpoch: readonly AudioEndedHandler[];
}

interface AudioParamWithCancelAndHoldLike extends AudioParamLike {
  cancelAndHoldAtTime?(cancelTime: number): unknown;
}

type VoicePriority = 1 | 2 | 3 | 4;
type VoiceCategory = 0 | 1 | 2;
const VOICE_CATEGORY_OTHER: VoiceCategory = 0;
const VOICE_CATEGORY_FIRE: VoiceCategory = 1;
const VOICE_CATEGORY_HIT: VoiceCategory = 2;

interface MutableGainEnvelopeSlot {
  gainNode: GainNodeLike | null;
  startTime: number;
  attackEnd: number;
  sustainEnd: number;
  expEnd: number;
  endTime: number;
  peakGain: number;
}

interface PooledVoiceRecord {
  readonly poolIndex: number;
  readonly nodes: AudioNodeLike[];
  readonly gainNodes: GainNodeLike[];
  readonly gainEnvelopes: MutableGainEnvelopeSlot[];
  readonly scheduledSources: PooledSourceEntry[];
  readonly startedSources: AudioScheduledSourceNodeLike[];
  envelopeCount: number;
  scheduledCount: number;
  remainingSources: number;
  generation: number;
  epoch: number;
  inUse: boolean;
  released: boolean;
  fadingOut: boolean;
  tag: string;
  category: VoiceCategory;
  priority: VoicePriority;
  startedAtSec: number;
  expiresAtSec: number;
  fadeStartedAtSec: number;
  panner: StereoPannerNodeLike | null;
  panRecentered: boolean;
}

interface MutablePreparedVoiceSlot {
  throttleKey: string;
  throttleMs: number;
  priority: VoicePriority;
  nowSec: number;
  nowMs: number;
  preemptCandidate: PooledVoiceRecord | null;
  preemptCandidateGeneration: number;
  pan: number;
}

interface PreparedVoiceSlot {
  readonly throttleKey: string;
  readonly throttleMs: number;
  readonly priority: VoicePriority;
  readonly nowSec: number;
  readonly nowMs: number;
  readonly preemptCandidate: PooledVoiceRecord | null;
  readonly preemptCandidateGeneration: number;
  readonly pan: number;
}

interface MutablePlayHitSoundOptions {
  isCrit: boolean;
  armorMitigated: boolean;
  hardness: number | undefined;
  piercedCount: number | undefined;
  damage: number | undefined;
  shieldDamage: number | undefined;
  hpDamage: number | undefined;
  bypassedShield: boolean | undefined;
  impactTier: HitImpactTier | undefined;
}

interface ToneLayerSpec {
  readonly shape: AudioToneShape;
  readonly startHz: number;
  readonly endHz?: number | undefined;
  readonly startOffsetSec?: number | undefined;
  readonly durationSec: number;
  readonly attackSec: number;
  readonly sustainSec?: number | undefined;
  readonly peakGain: number;
  readonly filter?: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly midHz?: number | undefined;
    readonly midRatio?: number | undefined;
    readonly endHz?: number | undefined;
    readonly q: number;
  } | undefined;
}

interface NoiseLayerSpec {
  readonly color: 'white' | 'pink';
  readonly startOffsetSec?: number | undefined;
  readonly durationSec: number;
  readonly attackSec: number;
  readonly sustainSec?: number | undefined;
  readonly peakGain: number;
  readonly filter: {
    readonly type: BiquadFilterType;
    readonly startHz: number;
    readonly midHz?: number | undefined;
    readonly midRatio?: number | undefined;
    readonly endHz?: number | undefined;
    readonly q: number;
  };
}

interface MutableFilterSpec {
  type: BiquadFilterType;
  startHz: number;
  midHz?: number | undefined;
  midRatio?: number | undefined;
  endHz?: number | undefined;
  q: number;
}

interface MutableToneLayerSpec {
  shape: AudioToneShape;
  startHz: number;
  endHz?: number | undefined;
  startOffsetSec?: number | undefined;
  durationSec: number;
  attackSec: number;
  sustainSec?: number | undefined;
  peakGain: number;
  filter?: MutableFilterSpec | undefined;
}

interface MutableNoiseLayerSpec {
  color: 'white' | 'pink';
  startOffsetSec?: number | undefined;
  durationSec: number;
  attackSec: number;
  sustainSec?: number | undefined;
  peakGain: number;
  filter: MutableFilterSpec;
}

function createMutableFilterScratch(): MutableFilterSpec {
  return {
    type: 'lowpass',
    startHz: 1000,
    midHz: undefined,
    midRatio: undefined,
    endHz: undefined,
    q: 1.0,
  };
}

function createMutableToneScratch(): MutableToneLayerSpec {
  return {
    shape: 'sine',
    startHz: 440,
    endHz: undefined,
    startOffsetSec: 0,
    durationSec: 0.05,
    attackSec: 0.001,
    sustainSec: 0,
    peakGain: 0.1,
    filter: undefined,
  };
}

function createMutableNoiseScratch(): MutableNoiseLayerSpec {
  return {
    color: 'white',
    startOffsetSec: 0,
    durationSec: 0.05,
    attackSec: 0.001,
    sustainSec: 0,
    peakGain: 0.1,
    filter: createMutableFilterScratch(),
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

function clampFiniteRange(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  if (value <= min) {
    return min;
  }
  if (value >= max) {
    return max;
  }
  return value;
}

function coalesceMaxFinite(hasPrev: boolean, prev: number, next: number): number {
  if (!hasPrev) {
    return next;
  }
  if (Number.isFinite(next) && (!Number.isFinite(prev) || next > prev)) {
    return next;
  }
  return prev;
}

function shouldPromoteCoalescedX(
  hasPrev: boolean,
  prevMetric: number,
  nextMetric: number,
  prevX: number,
  nextX: number,
): boolean {
  if (!hasPrev) {
    return true;
  }
  if (!Number.isFinite(nextX)) {
    return false;
  }
  if (!Number.isFinite(prevX)) {
    return true;
  }
  return Number.isFinite(nextMetric) && (!Number.isFinite(prevMetric) || nextMetric > prevMetric);
}

function sanitizeThrottleTier(value: number, fallback: 0 | 1 | 2 | 3 = 0): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  if (rounded <= 0) {
    return 0;
  }
  if (rounded === 1) {
    return 1;
  }
  if (rounded === 2) {
    return 2;
  }
  return 3;
}

const BOSS_TETHER_BATCH_SCRATCH_CAP = 8;
const BOSS_TARGET_ID_UNKNOWN = -1;

function normalizeBossTargetId(targetId: number | undefined): number {
  return typeof targetId === 'number' && Number.isFinite(targetId)
    ? Math.trunc(targetId) | 0
    : BOSS_TARGET_ID_UNKNOWN;
}

function containsInt32(buf: Int32Array, count: number, value: number): boolean {
  for (let i = 0; i < count; i += 1) {
    if (buf[i] === value) {
      return true;
    }
  }
  return false;
}

function pushUniqueInt32(buf: Int32Array, count: number, value: number): number {
  if (containsInt32(buf, count, value)) {
    return count;
  }
  if (count >= buf.length) {
    return -1;
  }
  buf[count] = value;
  return count + 1;
}

function sanitizePiercedCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const floored = Math.floor(value);
  return floored >= MAX_PIERCE_ESCALATION_COUNT ? MAX_PIERCE_ESCALATION_COUNT : floored;
}

function sanitizeCardChoiceCount(value: number | undefined): number {
  return Math.round(clampFiniteRange(value, 1, 4, 3));
}

function sanitizeCardHoverIndex(value: number | undefined): number {
  return Math.floor(clampFiniteRange(value, 0, 3, 0));
}

function isArmoryAudioAction(value: unknown): value is ArmoryAudioAction {
  return (
    value === 'open' ||
    value === 'close' ||
    value === 'equip' ||
    value === 'unlock_card' ||
    value === 'unlock_bonus' ||
    value === 'reject' ||
    value === 'arm_restart' ||
    value === 'showcase_open' ||
    value === 'showcase_close'
  );
}

function isPureShieldAbsorbHit(
  shieldDamage: number | undefined,
  hpDamage: number | undefined,
  damage: number | undefined,
): boolean {
  if (shieldDamage === undefined || !Number.isFinite(shieldDamage) || shieldDamage <= 0) {
    return false;
  }
  if (hpDamage !== undefined) {
    return Number.isFinite(hpDamage) && hpDamage <= 0;
  }
  if (damage !== undefined && (!Number.isFinite(damage) || damage > shieldDamage)) {
    return false;
  }
  return true;
}

function sanitizeAudioTimeSec(raw: number, maxSec: number): number {
  return Number.isFinite(raw) && raw >= 0 && raw <= maxSec ? raw : 0;
}

function classifyVoiceCategory(throttleKey: string): VoiceCategory {
  if (
    throttleKey.startsWith('fire:') ||
    throttleKey.startsWith('turret_fire:') ||
    throttleKey.startsWith('deployable_fire:') ||
    throttleKey === 'card:deployable_fire'
  ) {
    return VOICE_CATEGORY_FIRE;
  }
  if (
    throttleKey.startsWith('hit:') &&
    throttleKey !== 'hit:shield_break' &&
    throttleKey !== 'hit:shield_break:boss'
  ) {
    return VOICE_CATEGORY_HIT;
  }
  return VOICE_CATEGORY_OTHER;
}

function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

function safeExpValue(value: number): number {
  if (!Number.isFinite(value) || value < MIN_EXP_VALUE) {
    return MIN_EXP_VALUE;
  }
  return value;
}

function safeFreqHz(hz: number, maxFreqHz: number): number {
  if (!Number.isFinite(hz)) {
    return MIN_FREQ_HZ;
  }
  const upper = Number.isFinite(maxFreqHz) && maxFreqHz > MIN_FREQ_HZ ? maxFreqHz : 20000;
  if (hz < MIN_FREQ_HZ) {
    return MIN_FREQ_HZ;
  }
  if (hz > upper) {
    return upper;
  }
  return hz;
}

function hashSeed(seed: number): number {
  const normalized = Number.isFinite(seed) ? Math.trunc(seed) : DEFAULT_AUDIO_SEED;
  let state = ((normalized >>> 0) ^ 0x9e3779b9) >>> 0;
  state = Math.imul(state ^ (state >>> 16), 0x85ebca6b) >>> 0;
  state = Math.imul(state ^ (state >>> 13), 0xc2b2ae35) >>> 0;
  return (state ^ (state >>> 16)) >>> 0;
}

function safeDisconnect(node: AudioNodeLike | null | undefined): void {
  if (!node) {
    return;
  }
  try {
    node.disconnect();
  } catch {
    // Ignore nodes that are already disconnected or closed.
  }
}

function safeStop(source: { stop(when?: number): void } | null | undefined): void {
  if (!source) {
    return;
  }
  try {
    source.stop();
  } catch {
    // Ignore sources that have not started or already ended.
  }
}

function safeStopAt(
  source: { stop(when?: number): void } | null | undefined,
  when: number,
): void {
  if (!source) {
    return;
  }
  try {
    source.stop(when);
  } catch {
    try {
      source.stop();
    } catch {
      // Ignore sources that have not started or already ended.
    }
  }
}

function sampleScheduledGainEnvelope(env: MutableGainEnvelopeSlot, t: number): number {
  if (!Number.isFinite(t) || t <= env.startTime || t >= env.endTime) {
    return 0;
  }
  if (t < env.attackEnd) {
    const span = env.attackEnd - env.startTime;
    const ratio = span > 0 ? (t - env.startTime) / span : 1;
    return env.peakGain * Math.max(0, Math.min(1, ratio));
  }
  if (t <= env.sustainEnd) {
    return env.peakGain;
  }
  if (t < env.expEnd) {
    const span = env.expEnd - env.sustainEnd;
    if (span <= 0) {
      return MIN_EXP_VALUE;
    }
    const ratio = Math.max(0, Math.min(1, (t - env.sustainEnd) / span));
    return env.peakGain * Math.pow(MIN_EXP_VALUE / env.peakGain, ratio);
  }
  const tailSpan = env.endTime - env.expEnd;
  if (tailSpan <= 0) {
    return 0;
  }
  const tailRatio = Math.max(0, Math.min(1, (t - env.expEnd) / tailSpan));
  return MIN_EXP_VALUE * (1 - tailRatio);
}

function rampGainNodeToZero(
  gainNode: GainNodeLike,
  fadeStart: number,
  fadeEnd: number,
  env?: MutableGainEnvelopeSlot,
): boolean {
  const gainParam = gainNode.gain as AudioParamWithCancelAndHoldLike | undefined;
  if (
    gainParam === undefined ||
    gainParam === null ||
    typeof gainParam.linearRampToValueAtTime !== 'function'
  ) {
    return false;
  }
  try {
    // Unstarted future-offset layer: cancel future automation and clamp strictly to 0 (zero 0.0001 pop)
    if (env !== undefined && env.startTime > fadeStart) {
      if (
        typeof gainParam.cancelScheduledValues !== 'function' ||
        typeof gainParam.setValueAtTime !== 'function'
      ) {
        return false;
      }
      gainParam.cancelScheduledValues(fadeStart);
      gainParam.setValueAtTime(0, fadeStart);
      gainParam.value = 0;
      return true;
    }

    let held = false;
    if (typeof gainParam.cancelAndHoldAtTime === 'function') {
      try {
        gainParam.cancelAndHoldAtTime(fadeStart);
        held = true;
      } catch {
        held = false;
      }
    }
    if (!held) {
      if (
        typeof gainParam.cancelScheduledValues !== 'function' ||
        typeof gainParam.setValueAtTime !== 'function'
      ) {
        return false;
      }
      const rawCurrent = gainParam.value;
      const sampled = env !== undefined ? sampleScheduledGainEnvelope(env, fadeStart) : 0;
      const anchor =
        Number.isFinite(rawCurrent) && rawCurrent > MIN_EXP_VALUE
          ? rawCurrent
          : sampled > MIN_EXP_VALUE
            ? sampled
            : MIN_EXP_VALUE;
      gainParam.cancelScheduledValues(fadeStart);
      gainParam.setValueAtTime(anchor, fadeStart);
    }
    gainParam.linearRampToValueAtTime(0, fadeEnd);
    return true;
  } catch {
    return false;
  }
}

function defaultContextFactory(): AudioContextLike | null {
  const scope = globalThis as unknown as GlobalAudioScope;
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext;
  if (typeof Ctor !== 'function') {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export class ProceduralSoundEngine {
  private readonly contextFactory: () => AudioContextLike | null;
  private readonly maxVoices: number;
  private readonly fireCategoryBudget: number;
  private readonly hitCategoryBudget: number;
  private readonly baseSeed: number;

  private rngState: number;
  private currentSettings: AudioSettings;
  private lastMasterRampStartTime = 0;
  private lastMasterRampStartGain: number;
  private lastMasterRampEndTime = 0;
  private lastMasterRampEndGain: number;
  private lastObservedTimeSec = 0;

  private ctx: AudioContextLike | null = null;
  private voiceBus: GainNodeLike | null = null;
  private compressor: DynamicsCompressorNodeLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private whiteNoiseBuffer: AudioBufferLike | null = null;
  private pinkNoiseBuffer: AudioBufferLike | null = null;

  private musicEngine: ProceduralMusicEngine | null = null;
  private musicVolume = DEFAULT_MUSIC_VOLUME;
  private musicEnabled = true;
  private musicSuspendedByHost = false;
  private musicHeavyDuckUntilSec = 0;
  private musicHeavyDuckRawUntilSec = 0;
  private spatialPanEnabled = true;
  private spatialRoadLeft = DEFAULT_SPATIAL_ROAD_LEFT;
  private spatialRoadRight = DEFAULT_SPATIAL_ROAD_RIGHT;
  private nextVoicePan = 0;

  private isUnlocked = false;
  private unlockAttemptToken = 0;
  private resumeInFlightToken = 0;
  private pendingPreviewKind: MixPreviewCueKind | null = null;
  private pendingPreviewLevel = 1;
  private pendingPreviewToken = 0;
  private lastBunkerAlertTier: 0 | 1 | 2 = 0;
  private disposed = false;
  private playedCount = 0;
  private throttledCount = 0;
  private peakActiveVoices = 0;
  private preemptCount = 0;

  private readonly activeVoiceHandles: PooledVoiceRecord[] = [];
  private readonly fadingVoiceHandles: PooledVoiceRecord[] = [];
  private readonly voiceRecordPool: PooledVoiceRecord[];
  private readonly freeVoiceQueue: PooledVoiceRecord[];
  private freeVoiceHead = 0;
  private freeVoiceTail = 0;
  private freeVoiceCount = 0;
  private activeBossClimaxHandle: PooledVoiceRecord | null = null;
  private activeBossClimaxGeneration = 0;
  private readonly lastPlayedMs = new Map<string, number>();
  private readonly preparedSlotScratch: MutablePreparedVoiceSlot = {
    throttleKey: '',
    throttleMs: 0,
    priority: 1,
    nowSec: 0,
    nowMs: 0,
    preemptCandidate: null,
    preemptCandidateGeneration: 0,
    pan: 0,
  };
  private readonly hitOptsScratch: MutablePlayHitSoundOptions = {
    isCrit: false,
    armorMitigated: false,
    hardness: undefined,
    piercedCount: undefined,
    damage: undefined,
    shieldDamage: undefined,
    hpDamage: undefined,
    bypassedShield: undefined,
    impactTier: undefined,
  };
  private readonly bossPhaseTargetIdsScratch = new Int32Array(BOSS_TETHER_BATCH_SCRATCH_CAP);
  private readonly bossTetherLockTargetIdsScratch = new Int32Array(BOSS_TETHER_BATCH_SCRATCH_CAP);
  private readonly bossTetherBreakTargetIdsScratch = new Int32Array(BOSS_TETHER_BATCH_SCRATCH_CAP);
  private readonly toneFilterScratchPool: readonly [
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
  ] = [
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
    createMutableFilterScratch(),
  ];
  private readonly toneScratchPool: readonly [
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
  ] = [
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
    createMutableToneScratch(),
  ];
  private readonly noiseScratchPool: readonly [
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
  ] = [
    createMutableNoiseScratch(),
    createMutableNoiseScratch(),
    createMutableNoiseScratch(),
    createMutableNoiseScratch(),
  ];
  private readonly tonesViews: readonly [
    readonly [],
    readonly [MutableToneLayerSpec],
    readonly [MutableToneLayerSpec, MutableToneLayerSpec],
    readonly [MutableToneLayerSpec, MutableToneLayerSpec, MutableToneLayerSpec],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
    readonly [
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
      MutableToneLayerSpec,
    ],
  ] = [
    [],
    [this.toneScratchPool[0]],
    [this.toneScratchPool[0], this.toneScratchPool[1]],
    [this.toneScratchPool[0], this.toneScratchPool[1], this.toneScratchPool[2]],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
    ],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
      this.toneScratchPool[4],
    ],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
      this.toneScratchPool[4],
      this.toneScratchPool[5],
    ],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
      this.toneScratchPool[4],
      this.toneScratchPool[5],
      this.toneScratchPool[6],
    ],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
      this.toneScratchPool[4],
      this.toneScratchPool[5],
      this.toneScratchPool[6],
      this.toneScratchPool[7],
    ],
    [
      this.toneScratchPool[0],
      this.toneScratchPool[1],
      this.toneScratchPool[2],
      this.toneScratchPool[3],
      this.toneScratchPool[4],
      this.toneScratchPool[5],
      this.toneScratchPool[6],
      this.toneScratchPool[7],
      this.toneScratchPool[8],
    ],
  ];
  private readonly noisesViews: readonly [
    readonly [],
    readonly [MutableNoiseLayerSpec],
    readonly [MutableNoiseLayerSpec, MutableNoiseLayerSpec],
    readonly [MutableNoiseLayerSpec, MutableNoiseLayerSpec, MutableNoiseLayerSpec],
    readonly [
      MutableNoiseLayerSpec,
      MutableNoiseLayerSpec,
      MutableNoiseLayerSpec,
      MutableNoiseLayerSpec,
    ],
  ] = [
    [],
    [this.noiseScratchPool[0]],
    [this.noiseScratchPool[0], this.noiseScratchPool[1]],
    [this.noiseScratchPool[0], this.noiseScratchPool[1], this.noiseScratchPool[2]],
    [
      this.noiseScratchPool[0],
      this.noiseScratchPool[1],
      this.noiseScratchPool[2],
      this.noiseScratchPool[3],
    ],
  ];

  constructor(options: ProceduralSoundEngineOptions = {}) {
    const opts: ProceduralSoundEngineOptions | undefined =
      options !== null && typeof options === 'object' ? options : undefined;
    this.contextFactory =
      opts !== undefined && typeof opts.contextFactory === 'function'
        ? opts.contextFactory
        : defaultContextFactory;
    this.currentSettings = normalizeAudioSettings(opts?.settings, DEFAULT_AUDIO_SETTINGS);
    const initialGain = this.effectiveMasterGain();
    this.lastMasterRampStartGain = initialGain;
    this.lastMasterRampEndGain = initialGain;

    const rawMaxVoices = opts?.maxVoices;
    this.maxVoices =
      rawMaxVoices !== undefined && Number.isFinite(rawMaxVoices) && rawMaxVoices >= 1
        ? Math.floor(rawMaxVoices)
        : MAX_VOICES;
    this.fireCategoryBudget = Math.max(4, Math.floor(this.maxVoices * 0.35));
    this.hitCategoryBudget = Math.max(5, Math.floor(this.maxVoices * 0.4));

    const rawSeed = opts?.seed ?? DEFAULT_AUDIO_SEED;
    this.baseSeed = hashSeed(rawSeed);
    this.rngState = this.baseSeed;

    const poolCapacity = this.maxVoices + VOICE_POOL_SPARE_SLOTS;
    this.voiceRecordPool = new Array<PooledVoiceRecord>(poolCapacity);
    this.freeVoiceQueue = new Array<PooledVoiceRecord>(poolCapacity);
    for (let i = 0; i < poolCapacity; i += 1) {
      const record = this.createPooledVoiceRecord(i);
      this.voiceRecordPool[i] = record;
      this.freeVoiceQueue[i] = record;
    }
    this.freeVoiceHead = 0;
    this.freeVoiceTail = 0;
    this.freeVoiceCount = poolCapacity;
  }

  get settings(): AudioSettings {
    return { ...this.currentSettings };
  }

  getSettings(): AudioSettings {
    return { ...this.currentSettings };
  }

  unlock(): void {
    if (this.disposed) {
      return;
    }

    if (this.ctx === null) {
      let created: AudioContextLike | null = null;
      try {
        created = this.contextFactory();
      } catch {
        created = null;
      }
      if (!created || created.state === 'closed') {
        return;
      }
      try {
        this.initializeGraph(created);
      } catch {
        this.teardownGraphReferences();
        try {
          void Promise.resolve(created.close()).catch(() => undefined);
        } catch {
          // Ignore synchronous close error.
        }
        return;
      }
    }

    const targetCtx = this.ctx;
    if (targetCtx === null || targetCtx.state === 'closed') {
      this.isUnlocked = false;
      this.resumeInFlightToken = 0;
      this.lastBunkerAlertTier = 0;
      this.clearPendingMixPreviewCue();
      return;
    }

    const prevToken = this.unlockAttemptToken;
    const carryPending =
      this.pendingPreviewKind !== null &&
      this.pendingPreviewToken !== 0 &&
      this.pendingPreviewToken === prevToken;
    const attemptToken = (this.unlockAttemptToken += 1);
    if (targetCtx.state === 'running') {
      this.isUnlocked = true;
      this.resumeInFlightToken = 0;
      if (carryPending) {
        this.pendingPreviewToken = attemptToken;
        void Promise.resolve().then(() => {
          if (
            !this.disposed &&
            this.ctx === targetCtx &&
            this.unlockAttemptToken === attemptToken
          ) {
            if (targetCtx.state === 'running') {
              this.flushPendingMixPreviewCue(attemptToken);
            } else {
              this.isUnlocked = false;
              this.clearPendingMixPreviewCue();
            }
          }
        });
      }
      return;
    }

    // Do not report unlocked or queue voices while context is still suspended/interrupted.
    this.isUnlocked = false;
    this.resumeInFlightToken = 0;
    if (targetCtx.state === 'suspended' || targetCtx.state === 'interrupted') {
      this.resumeInFlightToken = attemptToken;
      if (carryPending) {
        this.pendingPreviewToken = attemptToken;
      }
      try {
        const resumeResult = targetCtx.resume();
        if ((targetCtx.state as string) === 'running') {
          this.isUnlocked = true;
          this.resumeInFlightToken = 0;
        }
        void Promise.resolve(resumeResult)
          .then(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlockAttemptToken === attemptToken
            ) {
              if (targetCtx.state === 'running') {
                this.isUnlocked = true;
                if (this.resumeInFlightToken === attemptToken) {
                  this.resumeInFlightToken = 0;
                }
                this.flushPendingMixPreviewCue(attemptToken);
              } else {
                this.isUnlocked = false;
                if (this.resumeInFlightToken === attemptToken) {
                  this.resumeInFlightToken = 0;
                }
                this.clearPendingMixPreviewCue();
              }
            }
          })
          .catch(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlockAttemptToken === attemptToken
            ) {
              if (targetCtx.state !== 'running') {
                this.isUnlocked = false;
              }
              if (this.resumeInFlightToken === attemptToken) {
                this.resumeInFlightToken = 0;
              }
              this.clearPendingMixPreviewCue();
            }
          });
      } catch {
        // Silently swallow synchronous autoplay-policy failure.
        this.isUnlocked = false;
        if (this.resumeInFlightToken === attemptToken) {
          this.resumeInFlightToken = 0;
        }
        this.clearPendingMixPreviewCue();
      }
    } else {
      this.clearPendingMixPreviewCue();
    }
  }

  setSettings(partial: Partial<AudioSettings>): AudioSettings {
    this.nextVoicePan = 0;
    const prevEffective = this.effectiveMasterGain();
    this.currentSettings = normalizeAudioSettings(partial, this.currentSettings);
    const nextEffective = this.effectiveMasterGain();
    if (prevEffective !== nextEffective) {
      this.applyMasterGainRamp();
    }
    if (nextEffective <= 0) {
      this.clearPendingMixPreviewCue();
      if (this.musicEngine !== null && !this.musicSuspendedByHost) {
        this.musicSuspendedByHost = true;
        this.musicHeavyDuckUntilSec = 0;
        this.musicHeavyDuckRawUntilSec = 0;
        this.musicEngine.suspend(this.resolveSafeMusicTime());
      }
    }
    return this.getSettings();
  }

  toggleMute(): boolean {
    this.setMuted(!this.currentSettings.muted);
    return this.currentSettings.muted;
  }

  setMuted(muted: boolean): void {
    this.setSettings({ muted: Boolean(muted) });
  }

  setMasterVolume(volume: number): void {
    this.setSettings({ masterVolume: volume });
  }

  isAudioUnlocked(): boolean {
    return (
      this.isUnlocked &&
      !this.disposed &&
      this.ctx !== null &&
      this.ctx.state === 'running'
    );
  }

  getTelemetry(): AudioTelemetrySnapshot {
    if (this.ctx !== null) {
      const nowSec = this.getSafeCurrentTime();
      this.syncAudioClock(nowSec);
      this.pruneExpiredVoices(nowSec);
    }
    const unlocked = this.isAudioUnlocked();
    return {
      unlocked,
      activeVoices: this.activeVoiceHandles.length,
      maxVoices: this.maxVoices,
      playedCount: this.playedCount,
      throttledCount: this.throttledCount,
      settings: this.getSettings(),
      peakActiveVoices: this.peakActiveVoices,
      preemptCount: this.preemptCount,
      fadingVoices: this.fadingVoiceHandles.length,
    };
  }

  setMusicVolume(volume: number): void {
    if (!Number.isFinite(volume)) {
      return;
    }
    this.musicVolume = clamp01(volume);
    if (this.musicVolume <= 0) {
      this.musicHeavyDuckUntilSec = 0;
      this.musicHeavyDuckRawUntilSec = 0;
      if (this.pendingPreviewKind === 'music') {
        this.clearPendingMixPreviewCue();
      }
    } else if (this.pendingPreviewKind === 'music') {
      this.pendingPreviewLevel = this.musicVolume;
    }
    if (this.musicEngine !== null) {
      this.musicEngine.setVolume(this.musicVolume);
    }
  }

  getMusicVolume(): number {
    return this.musicEngine !== null ? this.musicEngine.getVolume() : this.musicVolume;
  }

  setMusicEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    this.musicEnabled = next;
    if (!next) {
      this.musicHeavyDuckUntilSec = 0;
      this.musicHeavyDuckRawUntilSec = 0;
      if (this.pendingPreviewKind === 'music') {
        this.clearPendingMixPreviewCue();
      }
    }
    if (this.musicEngine !== null) {
      this.musicEngine.setEnabled(next);
    }
  }

  isMusicEnabled(): boolean {
    return this.musicEnabled;
  }

  private resolveSafeMusicTime(nowSec?: number): number {
    if (
      nowSec !== undefined &&
      Number.isFinite(nowSec) &&
      nowSec >= 0 &&
      nowSec <= MAX_SAFE_MUSIC_TIME_SEC
    ) {
      return nowSec;
    }
    return Math.min(this.getSafeCurrentTime(), MAX_SAFE_MUSIC_TIME_SEC);
  }

  updateMusic(state: MusicStateInput, nowSec?: number): void {
    if (
      this.disposed ||
      state === null ||
      state === undefined ||
      typeof state !== 'object'
    ) {
      return;
    }
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    if (ctx === null || masterGain === null) {
      return;
    }
    const resolvedNow = this.resolveSafeMusicTime(nowSec);

    if (ctx.state === 'closed') {
      if (this.musicEngine !== null) {
        this.musicEngine.update(
          ctx,
          masterGain,
          this.whiteNoiseBuffer,
          this.pinkNoiseBuffer,
          state,
          resolvedNow,
        );
      }
      return;
    }

    if (!this.isUnlocked || ctx.state !== 'running') {
      if (this.musicEngine !== null && !this.musicSuspendedByHost) {
        this.musicSuspendedByHost = true;
        this.musicHeavyDuckUntilSec = 0;
        this.musicHeavyDuckRawUntilSec = 0;
        this.musicEngine.suspend(resolvedNow);
      }
      return;
    }

    if (
      state.tabHidden ||
      this.currentSettings.muted ||
      this.currentSettings.masterVolume <= 0
    ) {
      if (this.musicEngine !== null && !this.musicSuspendedByHost) {
        this.musicSuspendedByHost = true;
        this.musicHeavyDuckUntilSec = 0;
        this.musicHeavyDuckRawUntilSec = 0;
        this.musicEngine.suspend(resolvedNow);
      }
      return;
    }

    if (!this.musicEnabled || this.musicVolume <= 0) {
      if (this.musicEngine !== null) {
        this.musicEngine.update(
          ctx,
          masterGain,
          this.whiteNoiseBuffer,
          this.pinkNoiseBuffer,
          state,
          resolvedNow,
        );
      }
      return;
    }

    if (this.musicEngine === null) {
      this.musicEngine = new ProceduralMusicEngine({
        musicVolume: this.musicVolume,
        musicEnabled: this.musicEnabled,
        spatialPanEnabled: this.spatialPanEnabled,
        seed: (this.baseSeed ^ 0x4d555343) >>> 0,
      });
    }

    this.musicSuspendedByHost = false;
    this.musicEngine.update(
      ctx,
      masterGain,
      this.whiteNoiseBuffer,
      this.pinkNoiseBuffer,
      state,
      resolvedNow,
    );
  }

  resetMusic(): void {
    const shouldStaySuspended =
      this.musicSuspendedByHost ||
      this.currentSettings.muted ||
      this.currentSettings.masterVolume <= 0 ||
      !this.isUnlocked ||
      (this.ctx !== null && this.ctx.state !== 'running');
    this.musicSuspendedByHost = shouldStaySuspended;
    this.musicHeavyDuckUntilSec = 0;
    this.musicHeavyDuckRawUntilSec = 0;
    this.lastBunkerAlertTier = 0;
    this.lastPlayedMs.delete('bunker:critical_alert');
    if (this.musicEngine !== null) {
      this.musicEngine.reset(shouldStaySuspended);
    }
  }

  suspendMusic(nowSec?: number): void {
    this.musicHeavyDuckUntilSec = 0;
    this.musicHeavyDuckRawUntilSec = 0;
    if (this.musicEngine === null || this.musicSuspendedByHost) {
      return;
    }
    const resolvedNow = this.resolveSafeMusicTime(nowSec);
    this.musicSuspendedByHost = true;
    this.musicEngine.suspend(resolvedNow);
  }

  getMusicTelemetry(): MusicTelemetrySnapshot {
    if (this.musicEngine !== null) {
      return this.musicEngine.getTelemetry();
    }
    return {
      initialized: false,
      playing: false,
      mode: 'silent',
      bossId: null,
      bossForm: 1,
      bpm: 0,
      musicVolume: this.musicVolume,
      musicEnabled: this.musicEnabled,
      activeMusicVoices: 0,
      duckGain: 1,
    };
  }

  setSpatialPanEnabled(enabled: boolean): void {
    this.spatialPanEnabled = Boolean(enabled);
    if (!this.spatialPanEnabled) {
      this.nextVoicePan = 0;
      const ctx = this.ctx;
      if (ctx !== null && ctx.state !== 'closed' && !this.disposed) {
        const now = this.getSafeCurrentTime();
        const isRunning = ctx.state === 'running';
        this.recenterSfxVoiceListPanners(this.activeVoiceHandles, now, isRunning);
        this.recenterSfxVoiceListPanners(this.fadingVoiceHandles, now, isRunning);
      }
    }
    this.musicEngine?.setSpatialPanEnabled(this.spatialPanEnabled);
  }

  private recenterSfxVoiceListPanners(
    list: readonly PooledVoiceRecord[],
    now: number,
    isRunning: boolean,
  ): void {
    for (let i = 0; i < list.length; i += 1) {
      const handle = list[i];
      if (handle === undefined || handle.released || handle.panRecentered) {
        continue;
      }
      const panner = handle.panner;
      if (panner === null) {
        continue;
      }
      handle.panRecentered = true;
      try {
        const panParam = panner.pan;
        if (!isRunning || handle.startedAtSec > now) {
          panParam.cancelScheduledValues(0);
          panParam.setValueAtTime(0, now);
          panParam.value = 0;
        } else {
          const currentPan = Number.isFinite(panParam.value) ? panParam.value : 0;
          panParam.cancelScheduledValues(now);
          panParam.setValueAtTime(currentPan, now);
          panParam.linearRampToValueAtTime(0, now + MUTE_RAMP_SEC);
        }
      } catch {
        // Ignore panner ramp failure during teardown.
      }
    }
  }

  isSpatialPanEnabled(): boolean {
    return this.spatialPanEnabled;
  }

  setSpatialBounds(roadLeft: number, roadRight: number): void {
    if (Number.isFinite(roadLeft) && Number.isFinite(roadRight) && roadRight > roadLeft) {
      this.spatialRoadLeft = roadLeft;
      this.spatialRoadRight = roadRight;
    }
  }

  setNextVoicePan(pan: number): void {
    if (this.disposed || !this.spatialPanEnabled || !Number.isFinite(pan)) {
      this.nextVoicePan = 0;
      return;
    }
    const clamped =
      pan <= -MAX_SPATIAL_PAN ? -MAX_SPATIAL_PAN : pan >= MAX_SPATIAL_PAN ? MAX_SPATIAL_PAN : pan;
    this.nextVoicePan = Math.abs(clamped) < SPATIAL_PAN_DEADZONE ? 0 : clamped;
  }

  setNextVoicePanFromX(x: number, maxPan = MAX_SPATIAL_PAN): void {
    if (this.disposed || !this.spatialPanEnabled) {
      this.nextVoicePan = 0;
      return;
    }
    const clampedMax =
      Number.isFinite(maxPan) && maxPan > 0
        ? maxPan > MAX_SPATIAL_PAN
          ? MAX_SPATIAL_PAN
          : maxPan
        : 0;
    this.nextVoicePan = computeSpatialPan(
      x,
      this.spatialRoadLeft,
      this.spatialRoadRight,
      clampedMax,
    );
  }

  clearNextVoicePan(): void {
    this.nextVoicePan = 0;
  }

  private clearPendingMixPreviewCue(): void {
    this.pendingPreviewKind = null;
    this.pendingPreviewLevel = 1;
    this.pendingPreviewToken = 0;
  }

  private flushPendingMixPreviewCue(token: number): void {
    const kind = this.pendingPreviewKind;
    if (kind === null || this.pendingPreviewToken !== token) {
      return;
    }
    const level = this.pendingPreviewLevel;
    this.clearPendingMixPreviewCue();
    if (this.currentSettings.muted || this.currentSettings.masterVolume <= 0) {
      return;
    }
    if (kind === 'music' && (!this.musicEnabled || level <= 0)) {
      return;
    }
    this.playMixPreviewCue(kind, level);
  }

  consumeSimEvents(events: readonly SoundEngineEvent[]): void {
    if (
      events === null ||
      typeof events !== 'object' ||
      typeof events.length !== 'number' ||
      !Number.isFinite(events.length) ||
      events.length <= 0 ||
      !this.canSynthesize()
    ) {
      this.nextVoicePan = 0;
      return;
    }

    let tideChimedInBatch = false;
    let hasGuardrailBounce = false;
    let guardrailSide: 'left' | 'right' | undefined = undefined;
    let guardrailX = Number.NaN;
    let hasOverkillBlast = false;
    let maxOverkillRadius = 0;
    let overkillX = Number.NaN;
    let hasEmberDetonate = false;
    let maxEmberCharges = 0;
    let emberX = Number.NaN;
    let hasArcChain = false;
    let arcChainViaPylon = false;
    let arcChainXSum = 0;
    let arcChainXCount = 0;
    let hasPainShackle = false;
    let painShackleXSum = 0;
    let painShackleXCount = 0;
    let hasShieldDischarge = false;
    let maxShieldSpent = 0;
    let hasDeployableSpawn = false;
    let deployableSpawnKind: DeployableKind | undefined = undefined;
    let deployableSpawnX = Number.NaN;
    let hasDeployableFire = false;
    let deployableFireKind: DeployableKind | undefined = undefined;
    let deployableFireX = Number.NaN;
    let hasQuenchCone = false;
    let maxQuenchVentedHeat = 0;
    let quenchX = Number.NaN;
    let hasFuelAirBlast = false;
    let maxFuelAirRadius = 0;
    let fuelAirX = Number.NaN;
    let hasBulwarkSlam = false;
    let maxBulwarkSlamRadius = 0;
    let bulwarkSlamX = Number.NaN;
    let hasFurnaceBlast = false;
    let maxFurnaceStacks = 0;
    let furnaceX = Number.NaN;
    let hasResonanceCrater = false;
    let maxResonanceHitCount = 0;
    let resonanceX = Number.NaN;
    let hasCapacitorStrike = false;
    let maxCapacitorHopCount = 0;
    let capacitorX = Number.NaN;
    let hasSlagMineDetonate = false;
    let slagMineEmpowered = false;
    let slagMineX = Number.NaN;
    let hasCinderletDetonate = false;
    let maxCinderletHitCount = 0;
    let cinderletX = Number.NaN;
    let hasTrenchSpike = false;
    let maxTrenchSpikeHitCount = 0;
    let trenchSpikeX = Number.NaN;
    let hasEmergencyBulkhead = false;
    let maxEmergencyBulkheadInvulnTicks = 0;
    let hasSlagContagion = false;
    let maxSlagContagionTargets = 0;
    let maxSlagContagionChainDepth = 0;
    let slagContagionX = Number.NaN;
    let hasVolatileAshfallBlast = false;
    let maxVolatileAshfallRadius = 0;
    let maxVolatileAshfallTurretRadius = 0;
    let volatileAshfallHitTurret = false;
    let volatileAshfallX = Number.NaN;
    let volatileAshfallTurretX = Number.NaN;
    let hasThermalShieldCapacitor = false;
    let thermalShieldCancelledOverheat = false;
    let maxThermalShieldBarrier = 0;
    let hasGravityBarricadeBlast = false;
    let maxGravityBarricadeRadius = 0;
    let gravityBarricadeX = Number.NaN;
    let hasKilnDraftWind = false;
    let maxKilnDraftDurationTicks = 0;
    let hasShatterBreachCone = false;
    let maxShatterBreachHitCount = 0;
    let shatterBreachX = Number.NaN;
    let hasFilamentSpawn = false;
    let filamentSpawnXSum = 0;
    let filamentSpawnXCount = 0;
    let piercedHitCount = 0;
    let piercedHitXSum = 0;
    let piercedHitXCount = 0;
    let maxPiercedCount = 0;
    let maxPiercedHardness: number | undefined = undefined;
    let maxPiercedDamage: number | undefined = undefined;
    let maxPiercedDamageAtMaxCount: number | undefined = undefined;
    let normalKillCount = 0;
    let normalKillXSum = 0;
    let normalKillXCount = 0;
    let firstNormalKillKind: string | undefined = undefined;
    let hasCritNormalKill = false;
    let hasWarderKill = false;
    let bossPhaseCount = 0;
    let bossPhaseOverflow = false;
    let hasTurretHit = false;
    let hasAnyKill = false;
    let tetherBreakCount = 0;
    let tetherBreakOverflow = false;
    let tetherLockCount = 0;
    let tetherLockOverflow = false;
    let hasExplicitCounterplayTetherBreak = false;
    let hasCounterplayHeatFlareVent = false;
    let bossInterruptVariantRank: 0 | 1 | 2 | 3 = 0;
    let hasBossInterruptBackfireShield = false;
    let maxBossInterruptBackfireShield = 0;

    try {
      for (let i = 0; i < events.length; i += 1) {
        const event = events[i];
        if (event === undefined || event === null || typeof event !== 'object') {
          continue;
        }
        switch (event.type) {
          case 'fire': {
            this.nextVoicePan = 0;
            const eventDelivery =
              'delivery' in event && isTurretDelivery((event as { readonly delivery?: unknown }).delivery)
                ? (event as { readonly delivery: TurretDelivery }).delivery
                : undefined;
            this.playFire(event.weaponId, event.heatRatio, event.inRedline, eventDelivery);
            break;
          }
          case 'mortar_detonate': {
            const mortarX =
              'x' in event && typeof (event as { readonly x?: unknown }).x === 'number'
                ? (event as { readonly x: number }).x
                : Number.NaN;
            this.setNextVoicePanFromX(mortarX);
            const detIntensity =
              'intensity' in event && typeof event.intensity === 'number'
                ? event.intensity
                : event.radius;
            this.playMortarDetonate(detIntensity);
            break;
          }
          case 'blade_phase': {
            const rawBladeX = (event as { readonly x?: unknown }).x;
            const bladeX = typeof rawBladeX === 'number' ? rawBladeX : Number.NaN;
            this.setNextVoicePanFromX(bladeX);
            this.playBladeHoverOrReturn(event.phase ?? 'return');
            break;
          }
          case 'blade_return': {
            const rawBladeReturnX = (event as { readonly x?: unknown }).x;
            const bladeReturnX = typeof rawBladeReturnX === 'number' ? rawBladeReturnX : Number.NaN;
            this.setNextVoicePanFromX(bladeReturnX);
            this.playBladeHoverOrReturn('return');
            break;
          }
          case 'hit': {
            const isArmored = event.armorMitigated > 0;
            const isShieldBypass = event.bypassedShield === true;
            const hasShieldAbsorb = isPureShieldAbsorbHit(
              event.shieldDamage,
              event.hpDamage,
              event.damage,
            );
            if (!event.isCrit && !isArmored && !isShieldBypass && !hasShieldAbsorb) {
              const pc = sanitizePiercedCount(event.piercedCount);
              if (pc >= 1) {
                if (Number.isFinite(event.x)) {
                  piercedHitXSum += event.x;
                  piercedHitXCount += 1;
                }
                if (piercedHitCount === 0 || pc > maxPiercedCount) {
                  maxPiercedCount = pc;
                  maxPiercedHardness = event.hardness;
                  maxPiercedDamageAtMaxCount = Number.isFinite(event.damage)
                    ? event.damage
                    : undefined;
                } else if (
                  pc === maxPiercedCount &&
                  Number.isFinite(event.damage) &&
                  (maxPiercedDamageAtMaxCount === undefined ||
                    event.damage > maxPiercedDamageAtMaxCount)
                ) {
                  maxPiercedHardness = event.hardness;
                  maxPiercedDamageAtMaxCount = event.damage;
                }
                if (
                  Number.isFinite(event.damage) &&
                  (maxPiercedDamage === undefined ||
                    !Number.isFinite(maxPiercedDamage) ||
                    event.damage > maxPiercedDamage)
                ) {
                  maxPiercedDamage = event.damage;
                }
                piercedHitCount += 1;
                break;
              }
            }
            this.setNextVoicePanFromX(event.x);
            const hitOpts = this.hitOptsScratch;
            hitOpts.isCrit = event.isCrit;
            hitOpts.armorMitigated = isArmored;
            hitOpts.hardness = event.hardness;
            hitOpts.piercedCount = event.piercedCount;
            hitOpts.damage = event.damage;
            hitOpts.shieldDamage = event.shieldDamage;
            hitOpts.hpDamage = event.hpDamage;
            hitOpts.bypassedShield = isShieldBypass;
            hitOpts.impactTier = undefined;
            this.playHit(hitOpts);
            break;
          }
          case 'kill':
            hasAnyKill = true;
            if (event.isBoss) {
              this.setNextVoicePanFromX(event.x);
              this.playKill(true, event.kind);
            } else {
              normalKillCount += 1;
              if (Number.isFinite(event.x)) {
                normalKillXSum += event.x;
                normalKillXCount += 1;
              }
              if (normalKillCount === 1) {
                firstNormalKillKind = event.kind;
              }
              if (event.isCrit) {
                hasCritNormalKill = true;
              }
              if (event.kind === 'ash-warder') {
                hasWarderKill = true;
              }
            }
            break;
          case 'overheat':
            this.nextVoicePan = 0;
            this.playOverheat(event.entered);
            break;
          case 'overheat_blast':
            this.nextVoicePan = 0;
            this.playOverheatBlast();
            break;
          case 'turret_hit': {
            hasTurretHit = true;
            const hitVariant: TurretHitAudioVariant | undefined =
              event.isSelfBurn === true || event.targetId <= 0
                ? 'self_burn'
                : event.attackKind === 'melee'
                  ? 'boss_melee'
                  : event.attackKind === 'barrage'
                    ? 'boss_barrage'
                    : undefined;
            if (hitVariant === 'self_burn') {
              this.nextVoicePan = 0;
            } else {
              this.setNextVoicePanFromX(event.sourceX);
            }
            this.playTurretHit(hitVariant);
            break;
          }
          case 'boss_warning': {
            this.nextVoicePan = 0;
            const primaryName =
              typeof event.name === 'string' && event.name.trim().length > 0
                ? event.name
                : undefined;
            const fallbackName =
              primaryName === undefined &&
              'bossName' in event &&
              typeof event.bossName === 'string' &&
              event.bossName.trim().length > 0
                ? event.bossName
                : undefined;
            this.playBossWarningHorn(primaryName ?? fallbackName ?? event.tide);
            break;
          }
          case 'boss_spawn':
            this.setNextVoicePanFromX(event.x);
            this.playBossSpawn(event.name);
            break;
          case 'boss_phase_change': {
            const nextPhaseCount = pushUniqueInt32(
              this.bossPhaseTargetIdsScratch,
              bossPhaseCount,
              normalizeBossTargetId(event.targetId),
            );
            if (nextPhaseCount < 0) {
              bossPhaseOverflow = true;
            } else {
              bossPhaseCount = nextPhaseCount;
            }
            this.nextVoicePan = 0;
            this.playBossPhaseChange(event.toForm, event.kind);
            break;
          }
          case 'boss_ability':
            if (
              event.abilityKind === 'heat_flare' &&
              event.phase === 'trigger' &&
              'counterplayBreak' in event &&
              event.counterplayBreak === true &&
              (event.value === undefined ||
                (typeof event.value === 'number' && Number.isFinite(event.value) && event.value === 0))
            ) {
              hasCounterplayHeatFlareVent = true;
              break;
            }
            if (event.abilityKind === 'charge_interrupt' && event.phase === 'trigger') {
              const rawBackfireShield =
                'backfireShieldDamage' in event && typeof event.backfireShieldDamage === 'number'
                  ? event.backfireShieldDamage
                  : undefined;
              const hasShieldBackfire =
                rawBackfireShield !== undefined &&
                Number.isFinite(rawBackfireShield) &&
                rawBackfireShield > 0;
              const isBareCoreBackfire =
                !hasShieldBackfire &&
                'counterplayBreak' in event &&
                event.counterplayBreak === true &&
                (event.kind === undefined ||
                  event.kind === 'tidebringer-ashencrown' ||
                  event.kind === 'tidebringer-veilcaster');
              const variantRank: 1 | 2 | 3 = hasShieldBackfire
                ? 3
                : isBareCoreBackfire
                  ? 2
                  : 1;
              if (variantRank > bossInterruptVariantRank) {
                bossInterruptVariantRank = variantRank;
              }
              if (hasShieldBackfire) {
                maxBossInterruptBackfireShield = coalesceMaxFinite(
                  hasBossInterruptBackfireShield,
                  maxBossInterruptBackfireShield,
                  rawBackfireShield,
                );
                hasBossInterruptBackfireShield = true;
              }
              break;
            }
            if (
              event.abilityKind === 'shield_tether' &&
              event.phase === 'trigger' &&
              typeof event.value === 'number' &&
              Number.isFinite(event.value)
            ) {
              if (event.value <= 0) {
                const counterplayBreak =
                  'counterplayBreak' in event && typeof event.counterplayBreak === 'boolean'
                    ? event.counterplayBreak
                    : undefined;
                if (counterplayBreak === true) {
                  hasExplicitCounterplayTetherBreak = true;
                } else if (counterplayBreak === undefined) {
                  const nextBreakCount = pushUniqueInt32(
                    this.bossTetherBreakTargetIdsScratch,
                    tetherBreakCount,
                    normalizeBossTargetId(event.targetId),
                  );
                  if (nextBreakCount < 0) {
                    tetherBreakOverflow = true;
                  } else {
                    tetherBreakCount = nextBreakCount;
                  }
                }
                break;
              }
              const nextLockCount = pushUniqueInt32(
                this.bossTetherLockTargetIdsScratch,
                tetherLockCount,
                normalizeBossTargetId(event.targetId),
              );
              if (nextLockCount < 0) {
                tetherLockOverflow = true;
              } else {
                tetherLockCount = nextLockCount;
              }
            }
            this.setNextVoicePanFromX(
              typeof event.x === 'number' ? event.x : Number.NaN,
            );
            this.playBossAbility(event.abilityKind, event.phase, event.value);
            break;
          case 'tide_start':
          case 'tide_clear':
            if (!tideChimedInBatch) {
              tideChimedInBatch = true;
              this.nextVoicePan = 0;
              this.playTideChime();
            }
            break;
          case 'upgrade_picked':
            this.nextVoicePan = 0;
            this.playUpgradeSelect();
            break;
          case 'throttle_change':
            this.nextVoicePan = 0;
            this.playThrottleChange(event.tier, event.prevTier);
            break;
          case 'guardrail_bounce':
            if (!hasGuardrailBounce) {
              hasGuardrailBounce = true;
              guardrailSide = event.side;
              guardrailX = event.x;
            } else if (guardrailSide === undefined && event.side !== undefined) {
              guardrailSide = event.side;
              if (Number.isFinite(event.x) || !Number.isFinite(guardrailX)) {
                guardrailX = event.x;
              }
            } else if (!Number.isFinite(guardrailX) && Number.isFinite(event.x)) {
              guardrailX = event.x;
            }
            break;
          case 'overkill_blast': {
            const prevMax = maxOverkillRadius;
            if (
              shouldPromoteCoalescedX(
                hasOverkillBlast,
                prevMax,
                event.radiusPx,
                overkillX,
                event.x,
              )
            ) {
              overkillX = event.x;
            }
            maxOverkillRadius = coalesceMaxFinite(hasOverkillBlast, prevMax, event.radiusPx);
            hasOverkillBlast = true;
            break;
          }
          case 'ember_detonate': {
            const prevMax = maxEmberCharges;
            if (
              shouldPromoteCoalescedX(
                hasEmberDetonate,
                prevMax,
                event.charges,
                emberX,
                event.x,
              )
            ) {
              emberX = event.x;
            }
            maxEmberCharges = coalesceMaxFinite(hasEmberDetonate, prevMax, event.charges);
            hasEmberDetonate = true;
            break;
          }
          case 'arc_chain': {
            const midX =
              Number.isFinite(event.fromX) && Number.isFinite(event.toX)
                ? (event.fromX + event.toX) * 0.5
                : Number.isFinite(event.toX)
                  ? event.toX
                  : event.fromX;
            if (event.arcSource === 'shackle') {
              hasPainShackle = true;
              if (Number.isFinite(midX)) {
                painShackleXSum += midX;
                painShackleXCount += 1;
              }
            } else if (event.arcSource !== 'capacitor') {
              hasArcChain = true;
              if (Number.isFinite(midX)) {
                arcChainXSum += midX;
                arcChainXCount += 1;
              }
              if (event.viaPylon || event.arcSource === 'pylon') {
                arcChainViaPylon = true;
              }
            }
            break;
          }
          case 'shield_discharge':
            maxShieldSpent = coalesceMaxFinite(hasShieldDischarge, maxShieldSpent, event.shieldSpent);
            hasShieldDischarge = true;
            break;
          case 'deployable_spawn':
            if (!hasDeployableSpawn) {
              hasDeployableSpawn = true;
              deployableSpawnKind = event.kind;
              deployableSpawnX = event.x;
            } else if (
              event.kind === 'arc_pylon' ||
              (event.kind === 'weld_drone' && deployableSpawnKind !== 'arc_pylon') ||
              (deployableSpawnKind === undefined && event.kind !== undefined)
            ) {
              deployableSpawnKind = event.kind;
              if (Number.isFinite(event.x) || !Number.isFinite(deployableSpawnX)) {
                deployableSpawnX = event.x;
              }
            } else if (!Number.isFinite(deployableSpawnX) && Number.isFinite(event.x)) {
              deployableSpawnX = event.x;
            }
            break;
          case 'deployable_fire':
            if (!hasDeployableFire) {
              hasDeployableFire = true;
              deployableFireKind = event.kind;
              deployableFireX = event.x;
            } else if (
              event.kind === 'arc_pylon' ||
              (event.kind === 'weld_drone' && deployableFireKind !== 'arc_pylon') ||
              (deployableFireKind === undefined && event.kind !== undefined)
            ) {
              deployableFireKind = event.kind;
              if (Number.isFinite(event.x) || !Number.isFinite(deployableFireX)) {
                deployableFireX = event.x;
              }
            } else if (!Number.isFinite(deployableFireX) && Number.isFinite(event.x)) {
              deployableFireX = event.x;
            }
            break;
          case 'quench_cone': {
            const prevMax = maxQuenchVentedHeat;
            if (
              shouldPromoteCoalescedX(
                hasQuenchCone,
                prevMax,
                event.ventedHeat,
                quenchX,
                event.x,
              )
            ) {
              quenchX = event.x;
            }
            maxQuenchVentedHeat = coalesceMaxFinite(hasQuenchCone, prevMax, event.ventedHeat);
            hasQuenchCone = true;
            break;
          }
          case 'fuel_air_blast': {
            const prevMax = maxFuelAirRadius;
            if (
              shouldPromoteCoalescedX(
                hasFuelAirBlast,
                prevMax,
                event.radiusPx,
                fuelAirX,
                event.x,
              )
            ) {
              fuelAirX = event.x;
            }
            maxFuelAirRadius = coalesceMaxFinite(hasFuelAirBlast, prevMax, event.radiusPx);
            hasFuelAirBlast = true;
            break;
          }
          case 'bulwark_slam': {
            const prevMax = maxBulwarkSlamRadius;
            if (
              shouldPromoteCoalescedX(
                hasBulwarkSlam,
                prevMax,
                event.radiusPx,
                bulwarkSlamX,
                event.x,
              )
            ) {
              bulwarkSlamX = event.x;
            }
            maxBulwarkSlamRadius = coalesceMaxFinite(hasBulwarkSlam, prevMax, event.radiusPx);
            hasBulwarkSlam = true;
            break;
          }
          case 'furnace_blast': {
            const prevMax = maxFurnaceStacks;
            if (
              shouldPromoteCoalescedX(
                hasFurnaceBlast,
                prevMax,
                event.stacks,
                furnaceX,
                event.x,
              )
            ) {
              furnaceX = event.x;
            }
            maxFurnaceStacks = coalesceMaxFinite(hasFurnaceBlast, prevMax, event.stacks);
            hasFurnaceBlast = true;
            break;
          }
          case 'resonance_crater': {
            const prevMax = maxResonanceHitCount;
            if (
              shouldPromoteCoalescedX(
                hasResonanceCrater,
                prevMax,
                event.hitCount,
                resonanceX,
                event.x,
              )
            ) {
              resonanceX = event.x;
            }
            maxResonanceHitCount = coalesceMaxFinite(hasResonanceCrater, prevMax, event.hitCount);
            hasResonanceCrater = true;
            break;
          }
          case 'capacitor_strike': {
            const prevMax = maxCapacitorHopCount;
            if (
              shouldPromoteCoalescedX(
                hasCapacitorStrike,
                prevMax,
                event.hopCount,
                capacitorX,
                event.x,
              )
            ) {
              capacitorX = event.x;
            }
            maxCapacitorHopCount = coalesceMaxFinite(hasCapacitorStrike, prevMax, event.hopCount);
            hasCapacitorStrike = true;
            break;
          }
          case 'slag_mine_detonate':
            if (!hasSlagMineDetonate) {
              hasSlagMineDetonate = true;
              slagMineX = event.x;
            } else if (
              Number.isFinite(event.x) &&
              ((event.empowered === true && !slagMineEmpowered) || !Number.isFinite(slagMineX))
            ) {
              slagMineX = event.x;
            }
            if (event.empowered === true) {
              slagMineEmpowered = true;
            }
            break;
          case 'cinderlet_detonate': {
            const prevMax = maxCinderletHitCount;
            if (
              shouldPromoteCoalescedX(
                hasCinderletDetonate,
                prevMax,
                event.hitCount,
                cinderletX,
                event.x,
              )
            ) {
              cinderletX = event.x;
            }
            maxCinderletHitCount = coalesceMaxFinite(hasCinderletDetonate, prevMax, event.hitCount);
            hasCinderletDetonate = true;
            break;
          }
          case 'trench_spike': {
            if (event.hitCount !== undefined && event.hitCount <= 0) {
              break;
            }
            const prevMax = maxTrenchSpikeHitCount;
            if (
              shouldPromoteCoalescedX(
                hasTrenchSpike,
                prevMax,
                event.hitCount,
                trenchSpikeX,
                event.x,
              )
            ) {
              trenchSpikeX = event.x;
            }
            maxTrenchSpikeHitCount = coalesceMaxFinite(hasTrenchSpike, prevMax, event.hitCount);
            hasTrenchSpike = true;
            break;
          }
          case 'emergency_bulkhead':
            maxEmergencyBulkheadInvulnTicks = coalesceMaxFinite(
              hasEmergencyBulkhead,
              maxEmergencyBulkheadInvulnTicks,
              event.invulnTicks,
            );
            hasEmergencyBulkhead = true;
            break;
          case 'slag_contagion': {
            const prevMax = maxSlagContagionTargets;
            if (
              shouldPromoteCoalescedX(
                hasSlagContagion,
                prevMax,
                event.targetCount,
                slagContagionX,
                event.x,
              )
            ) {
              slagContagionX = event.x;
            }
            maxSlagContagionTargets = coalesceMaxFinite(
              hasSlagContagion,
              prevMax,
              event.targetCount,
            );
            maxSlagContagionChainDepth = coalesceMaxFinite(
              hasSlagContagion,
              maxSlagContagionChainDepth,
              event.chainDepth,
            );
            hasSlagContagion = true;
            break;
          }
          case 'volatile_ashfall_blast': {
            const prevMax = maxVolatileAshfallRadius;
            const prevTurretMax = maxVolatileAshfallTurretRadius;
            const nextHitTurret = event.hitTurret === true;
            if (nextHitTurret) {
              if (
                shouldPromoteCoalescedX(
                  volatileAshfallHitTurret,
                  prevTurretMax,
                  event.radiusPx,
                  volatileAshfallTurretX,
                  event.x,
                )
              ) {
                volatileAshfallTurretX = event.x;
              }
              maxVolatileAshfallTurretRadius = coalesceMaxFinite(
                volatileAshfallHitTurret,
                prevTurretMax,
                event.radiusPx,
              );
              volatileAshfallHitTurret = true;
            }
            if (
              shouldPromoteCoalescedX(
                hasVolatileAshfallBlast,
                prevMax,
                event.radiusPx,
                volatileAshfallX,
                event.x,
              )
            ) {
              volatileAshfallX = event.x;
            }
            maxVolatileAshfallRadius = coalesceMaxFinite(
              hasVolatileAshfallBlast,
              prevMax,
              event.radiusPx,
            );
            hasVolatileAshfallBlast = true;
            break;
          }
          case 'thermal_shield_capacitor':
            if (event.cancelledOverheat === true) {
              thermalShieldCancelledOverheat = true;
            }
            maxThermalShieldBarrier = coalesceMaxFinite(
              hasThermalShieldCapacitor,
              maxThermalShieldBarrier,
              event.barrierConsumed,
            );
            hasThermalShieldCapacitor = true;
            break;
          case 'gravity_barricade_blast': {
            const prevMax = maxGravityBarricadeRadius;
            if (
              shouldPromoteCoalescedX(
                hasGravityBarricadeBlast,
                prevMax,
                event.radiusPx,
                gravityBarricadeX,
                event.x,
              )
            ) {
              gravityBarricadeX = event.x;
            }
            maxGravityBarricadeRadius = coalesceMaxFinite(
              hasGravityBarricadeBlast,
              prevMax,
              event.radiusPx,
            );
            hasGravityBarricadeBlast = true;
            break;
          }
          case 'kiln_draft_wind':
            if (event.active === true) {
              maxKilnDraftDurationTicks = coalesceMaxFinite(
                hasKilnDraftWind,
                maxKilnDraftDurationTicks,
                event.durationTicks,
              );
              hasKilnDraftWind = true;
            }
            break;
          case 'shatter_breach_cone': {
            const prevMax = maxShatterBreachHitCount;
            if (
              shouldPromoteCoalescedX(
                hasShatterBreachCone,
                prevMax,
                event.hitCount,
                shatterBreachX,
                event.x,
              )
            ) {
              shatterBreachX = event.x;
            }
            maxShatterBreachHitCount = coalesceMaxFinite(
              hasShatterBreachCone,
              prevMax,
              event.hitCount,
            );
            hasShatterBreachCone = true;
            break;
          }
          case 'filament_spawn': {
            hasFilamentSpawn = true;
            const midX = (event.x1 + event.x2) * 0.5;
            if (Number.isFinite(midX)) {
              filamentSpawnXSum += midX;
              filamentSpawnXCount += 1;
            }
            break;
          }
          case 'upgrade_offered':
          case 'run_end':
            break;
        }
      }

      let shouldPlayBossTetherBreak = hasExplicitCounterplayTetherBreak;
      if (
        !shouldPlayBossTetherBreak &&
        (tetherBreakCount > 0 || tetherBreakOverflow) &&
        (!hasTurretHit || hasAnyKill)
      ) {
        if (tetherBreakOverflow && !bossPhaseOverflow && !tetherLockOverflow) {
          shouldPlayBossTetherBreak = true;
        }
        for (let i = 0; !shouldPlayBossTetherBreak && i < tetherBreakCount; i += 1) {
          const tid = this.bossTetherBreakTargetIdsScratch[i]!;
          const suppressedByPhase =
            bossPhaseOverflow ||
            (tid === BOSS_TARGET_ID_UNKNOWN
              ? bossPhaseCount > 0
              : containsInt32(this.bossPhaseTargetIdsScratch, bossPhaseCount, tid) ||
                containsInt32(
                  this.bossPhaseTargetIdsScratch,
                  bossPhaseCount,
                  BOSS_TARGET_ID_UNKNOWN,
                ));
          const suppressedByLock =
            tetherLockOverflow ||
            (tid === BOSS_TARGET_ID_UNKNOWN
              ? tetherLockCount > 0
              : containsInt32(this.bossTetherLockTargetIdsScratch, tetherLockCount, tid) ||
                containsInt32(
                  this.bossTetherLockTargetIdsScratch,
                  tetherLockCount,
                  BOSS_TARGET_ID_UNKNOWN,
                ));
          if (!suppressedByPhase && !suppressedByLock) {
            shouldPlayBossTetherBreak = true;
          }
        }
      }
      if (hasEmergencyBulkhead) {
        this.nextVoicePan = 0;
        this.playEmergencyBulkhead(maxEmergencyBulkheadInvulnTicks);
      }
      if (bossInterruptVariantRank === 3) {
        this.nextVoicePan = 0;
        this.playBossInterruptStagger('shield_shatter', maxBossInterruptBackfireShield);
      } else if (bossInterruptVariantRank === 2) {
        this.nextVoicePan = 0;
        this.playBossInterruptStagger('bare_core_backfire');
      } else if (bossInterruptVariantRank === 1) {
        this.nextVoicePan = 0;
        this.playBossInterruptStagger();
      }
      if (shouldPlayBossTetherBreak) {
        this.nextVoicePan = 0;
        this.playBossTetherBreak();
      }
      if (hasCounterplayHeatFlareVent) {
        this.nextVoicePan = 0;
        this.playBossHeatFlareDeflect();
      }
      if (hasQuenchCone) {
        this.setNextVoicePanFromX(quenchX);
        this.playQuenchCone(maxQuenchVentedHeat);
      }
      if (hasFuelAirBlast) {
        this.setNextVoicePanFromX(fuelAirX);
        this.playFuelAirBlast(maxFuelAirRadius);
      }
      if (hasBulwarkSlam) {
        this.setNextVoicePanFromX(bulwarkSlamX);
        this.playBulwarkSlam(maxBulwarkSlamRadius);
      }
      if (hasTrenchSpike) {
        this.setNextVoicePanFromX(trenchSpikeX);
        this.playTrenchSpike(maxTrenchSpikeHitCount);
      }
      if (hasFurnaceBlast) {
        this.setNextVoicePanFromX(furnaceX);
        this.playFurnaceBlast(maxFurnaceStacks);
      }
      if (hasResonanceCrater) {
        this.setNextVoicePanFromX(resonanceX);
        this.playResonanceCrater(maxResonanceHitCount);
      }
      if (hasShieldDischarge) {
        this.nextVoicePan = 0;
        this.playShieldDischarge(maxShieldSpent);
      }
      if (hasThermalShieldCapacitor) {
        this.nextVoicePan = 0;
        this.playThermalShieldCapacitor(
          thermalShieldCancelledOverheat,
          maxThermalShieldBarrier,
        );
      }
      if (hasVolatileAshfallBlast) {
        const chosenX =
          volatileAshfallHitTurret && Number.isFinite(volatileAshfallTurretX)
            ? volatileAshfallTurretX
            : volatileAshfallX;
        const chosenRadius =
          volatileAshfallHitTurret && Number.isFinite(maxVolatileAshfallTurretRadius)
            ? maxVolatileAshfallTurretRadius
            : maxVolatileAshfallRadius;
        this.setNextVoicePanFromX(chosenX);
        this.playVolatileAshfallBlast(chosenRadius, volatileAshfallHitTurret);
      }
      if (hasGravityBarricadeBlast) {
        this.setNextVoicePanFromX(gravityBarricadeX);
        this.playGravityBarricadeBlast(maxGravityBarricadeRadius);
      }
      if (hasShatterBreachCone) {
        this.setNextVoicePanFromX(shatterBreachX);
        this.playShatterBreachCone(maxShatterBreachHitCount);
      }
      if (hasDeployableSpawn) {
        this.setNextVoicePanFromX(deployableSpawnX);
        this.playDeployableSpawn(deployableSpawnKind);
      }
      if (hasEmberDetonate) {
        this.setNextVoicePanFromX(emberX);
        this.playEmberDetonate(maxEmberCharges);
      }
      if (hasSlagMineDetonate) {
        this.setNextVoicePanFromX(slagMineX);
        this.playSlagMineDetonate(slagMineEmpowered);
      }
      if (hasCinderletDetonate) {
        this.setNextVoicePanFromX(cinderletX);
        this.playCinderletDetonate(maxCinderletHitCount);
      }
      if (normalKillCount > 0 && this.canSynthesize()) {
        const killAvgX = normalKillXCount > 0 ? normalKillXSum / normalKillXCount : Number.NaN;
        if (normalKillCount >= 3) {
          this.setNextVoicePanFromX(killAvgX);
          const playedSweep = this.playMultiKillSweep(
            normalKillCount,
            hasCritNormalKill,
            hasWarderKill,
          );
          if (!playedSweep && hasWarderKill) {
            this.setNextVoicePanFromX(killAvgX);
            this.playWarderBarrierCollapse();
          }
        } else if (hasWarderKill) {
          this.setNextVoicePanFromX(killAvgX);
          this.playWarderBarrierCollapse();
        } else {
          this.setNextVoicePanFromX(killAvgX);
          this.playKill(false, firstNormalKillKind);
        }
      }
      if (hasSlagContagion) {
        this.setNextVoicePanFromX(slagContagionX);
        this.playSlagContagion(maxSlagContagionTargets, maxSlagContagionChainDepth);
      }
      if (hasOverkillBlast) {
        this.setNextVoicePanFromX(overkillX);
        this.playOverkillBlast(maxOverkillRadius);
      }
      if (hasArcChain) {
        this.setNextVoicePanFromX(
          arcChainXCount > 0 ? arcChainXSum / arcChainXCount : Number.NaN,
        );
        this.playArcChain(arcChainViaPylon);
      }
      if (hasCapacitorStrike) {
        this.setNextVoicePanFromX(capacitorX);
        this.playCapacitorStrike(maxCapacitorHopCount);
      }
      if (hasPainShackle) {
        this.setNextVoicePanFromX(
          painShackleXCount > 0 ? painShackleXSum / painShackleXCount : Number.NaN,
        );
        this.playPainShackleLink();
      }
      if (hasKilnDraftWind) {
        this.nextVoicePan = 0;
        this.playKilnDraftWind(maxKilnDraftDurationTicks);
      }
      if (hasFilamentSpawn) {
        this.setNextVoicePanFromX(
          filamentSpawnXCount > 0 ? filamentSpawnXSum / filamentSpawnXCount : Number.NaN,
        );
        this.playFilamentSpawn();
      }
      if (hasGuardrailBounce) {
        if (guardrailSide === 'left') {
          this.setNextVoicePan(-GUARDRAIL_BOUNCE_PAN);
        } else if (guardrailSide === 'right') {
          this.setNextVoicePan(GUARDRAIL_BOUNCE_PAN);
        } else {
          this.setNextVoicePanFromX(guardrailX);
        }
        this.playGuardrailBounce(guardrailSide);
      }
      if (hasDeployableFire) {
        this.setNextVoicePanFromX(deployableFireX);
        this.playDeployableFire(deployableFireKind);
      }
      if (piercedHitCount > 0 && this.canSynthesize()) {
        this.setNextVoicePanFromX(
          piercedHitXCount > 0 ? piercedHitXSum / piercedHitXCount : Number.NaN,
        );
        const hitOpts = this.hitOptsScratch;
        hitOpts.isCrit = false;
        hitOpts.armorMitigated = false;
        hitOpts.hardness = maxPiercedHardness;
        hitOpts.piercedCount = maxPiercedCount;
        hitOpts.damage = maxPiercedDamage;
        hitOpts.shieldDamage = undefined;
        hitOpts.hpDamage = undefined;
        hitOpts.bypassedShield = false;
        hitOpts.impactTier = undefined;
        const beforePlayed = this.playedCount;
        const beforeThrottled = this.throttledCount;
        this.playHit(hitOpts);
        if (
          piercedHitCount > 1 &&
          (this.playedCount !== beforePlayed || this.throttledCount !== beforeThrottled)
        ) {
          this.throttledCount += piercedHitCount - 1;
        }
      }
    } finally {
      this.nextVoicePan = 0;
    }
  }

  playFire(
    weaponId: string,
    heatRatio = 0,
    inRedlineOverride?: boolean,
    delivery?: TurretDelivery,
  ): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const explicitDelivery =
      delivery !== undefined && isTurretDelivery(delivery)
        ? delivery
        : isTurretDelivery(weaponId)
          ? weaponId
          : undefined;
    if (explicitDelivery !== undefined) {
      const clampedHeat = clamp01(heatRatio);
      const inRedline =
        typeof inRedlineOverride === 'boolean'
          ? inRedlineOverride
          : clampedHeat >= 0.7 && clampedHeat <= 0.9;
      return this.playTurretFire(explicitDelivery, inRedline, clampedHeat);
    }

    const kind = resolveAudioWeaponKind(weaponId);
    const slot = this.prepareVoiceSlot(
      WEAPON_THROTTLE_KEYS[kind],
      WEAPON_THROTTLE_MS[kind],
      1,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    switch (kind) {
      case 'heavy_cannon': {
        const base = dbToGain(-6);
        this.setScratchTone(0, 'sine', 150 * pitch, 42 * pitch, 0.22, 0.002, base * 0.85);
        this.setScratchNoise(
          0,
          'white',
          0.22,
          0.002,
          base * 0.65,
          'bandpass',
          420 * pitch,
          undefined,
          1.2,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }

      case 'autocannon': {
        const base = dbToGain(-11);
        const clampedHeat = clamp01(heatRatio);
        const inRedline =
          typeof inRedlineOverride === 'boolean'
            ? inRedlineOverride
            : clampedHeat >= 0.7 && clampedHeat <= 0.9;
        const heatLift = clampedHeat > 0.7 ? 1 + ((clampedHeat - 0.7) / 0.3) * 0.22 : 1;
        const effectivePitch = pitch * heatLift;
        this.setScratchTone(
          0,
          'triangle',
          320 * effectivePitch,
          120 * effectivePitch,
          0.06,
          0.001,
          base * (inRedline ? 0.88 : 0.8),
        );
        if (inRedline) {
          // Crisp resonant chamber overtone when firing inside the [70%, 90%] +45% redline sweet spot
          this.setScratchTone(
            1,
            'sine',
            640 * effectivePitch,
            390 * effectivePitch,
            0.055,
            0.001,
            base * 0.42,
          );
        }
        this.setScratchNoise(
          0,
          'white',
          0.06,
          0.001,
          base * (inRedline ? 0.62 : 0.55),
          'highpass',
          1800 * effectivePitch,
          undefined,
          0.9,
        );
        return this.renderVoice(
          inRedline ? this.tonesViews[2] : this.tonesViews[1],
          this.noisesViews[1],
          slot,
        );
      }

      case 'scattergun': {
        const base = dbToGain(-6.5);
        this.setScratchTone(0, 'sine', 180 * pitch, 60 * pitch, 0.165, 0.002, base * 0.7);
        this.setScratchNoise(
          0,
          'white',
          0.165,
          0.002,
          base * 0.85,
          'bandpass',
          1100 * pitch,
          450 * pitch,
          0.7,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }

      case 'pierce_lance': {
        const base = dbToGain(-7);
        this.setScratchTone(0, 'sawtooth', 1800 * pitch, 520 * pitch, 0.13, 0.001, base * 0.65);
        this.setScratchToneFilter(0, 'highpass', 900 * pitch, undefined, 1.0);
        this.setScratchTone(1, 'sine', 2400 * pitch, 1100 * pitch, 0.13, 0.001, base * 0.55);
        return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
      }

      case 'boomerang_blade': {
        const base = dbToGain(-8);
        this.setScratchTone(0, 'sine', 680 * pitch, 420 * pitch, 0.18, 0.008, base * 0.55);
        this.setScratchNoise(
          0,
          'pink',
          0.18,
          0.008,
          base * 0.85,
          'bandpass',
          420 * pitch,
          520 * pitch,
          2.8,
          0,
          0,
          1150 * pitch,
          0.45,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }

      case 'incendiary_mortar': {
        const base = dbToGain(-7);
        this.setScratchTone(0, 'sine', 190 * pitch, 75 * pitch, 0.11, 0.002, base * 0.85);
        this.setScratchNoise(
          0,
          'white',
          0.11,
          0.002,
          base * 0.45,
          'highpass',
          3200 * pitch,
          undefined,
          1.0,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }
    }
  }

  playTurretFire(
    delivery: TurretDelivery = 'rapid_stream',
    inRedline = false,
    heatRatio = 0,
  ): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const resolvedDelivery: TurretDelivery = isTurretDelivery(delivery)
      ? delivery
      : 'rapid_stream';
    const slot = this.prepareVoiceSlot(
      DELIVERY_THROTTLE_KEYS[resolvedDelivery],
      DELIVERY_THROTTLE_MS[resolvedDelivery],
      1,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const clampedHeat = clamp01(heatRatio);
    const redlineActive = Boolean(inRedline);

    switch (resolvedDelivery) {
      case 'rapid_stream': {
        const base = dbToGain(-11);
        const heatLift = clampedHeat > 0.7 ? 1 + ((clampedHeat - 0.7) / 0.3) * 0.22 : 1;
        const effectivePitch = pitch * heatLift;
        this.setScratchTone(
          0,
          'triangle',
          320 * effectivePitch,
          120 * effectivePitch,
          0.06,
          0.001,
          base * (redlineActive ? 0.88 : 0.8),
        );
        if (redlineActive) {
          this.setScratchTone(
            1,
            'sine',
            680 * effectivePitch,
            410 * effectivePitch,
            0.055,
            0.001,
            base * 0.44,
          );
        }
        this.setScratchNoise(
          0,
          'white',
          0.06,
          0.001,
          base * (redlineActive ? 0.66 : 0.55),
          'highpass',
          (redlineActive ? 2350 : 1800) * effectivePitch,
          undefined,
          redlineActive ? 1.3 : 0.9,
        );
        return this.renderVoice(
          redlineActive ? this.tonesViews[2] : this.tonesViews[1],
          this.noisesViews[1],
          slot,
        );
      }

      case 'pierce_slug': {
        // Heavy low-end railgun thump (110Hz -> 42Hz) + metallic high-Q crack transient
        const base = dbToGain(-6.5);
        this.setScratchTone(
          0,
          'sine',
          110 * pitch,
          42 * pitch,
          0.24,
          0.002,
          base * (redlineActive ? 0.86 : 0.8),
        );
        this.setScratchTone(
          1,
          'triangle',
          1950 * pitch,
          740 * pitch,
          0.042,
          0.001,
          base * (redlineActive ? 0.42 : 0.34),
        );
        this.setScratchToneFilter(1, 'bandpass', 2400 * pitch, 1150 * pitch, 4.8);
        this.setScratchNoise(
          0,
          'white',
          0.095,
          0.001,
          base * 0.46,
          'bandpass',
          1650 * pitch,
          520 * pitch,
          3.2,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'breach_scatter': {
        // Wide thunderous shotgun blast: broadband filtered noise burst + chesty 140Hz -> 38Hz sweep
        const base = dbToGain(-7);
        this.setScratchTone(
          0,
          'sine',
          140 * pitch,
          38 * pitch,
          0.19,
          0.002,
          base * (redlineActive ? 0.82 : 0.76),
        );
        this.setScratchNoise(
          0,
          'white',
          0.175,
          0.002,
          base * (redlineActive ? 0.68 : 0.62),
          'bandpass',
          1250 * pitch,
          340 * pitch,
          0.55,
        );
        this.setScratchNoise(
          1,
          'pink',
          0.15,
          0.002,
          base * 0.34,
          'lowpass',
          580 * pitch,
          160 * pitch,
          0.8,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[2], slot);
      }

      case 'escalating_lance': {
        // Hyper-fast high-voltage magnetic needle zip-crack (1400Hz -> 420Hz tight saw/square sweep)
        const base = dbToGain(-7.5);
        this.setScratchTone(
          0,
          'sawtooth',
          1400 * pitch,
          420 * pitch,
          0.115,
          0.001,
          base * (redlineActive ? 0.72 : 0.65),
        );
        this.setScratchToneFilter(0, 'bandpass', 2100 * pitch, 680 * pitch, 2.6);
        this.setScratchTone(
          1,
          'square',
          2800 * pitch,
          920 * pitch,
          0.075,
          0.001,
          base * (redlineActive ? 0.38 : 0.32),
        );
        this.setScratchToneFilter(1, 'highpass', 1400 * pitch, undefined, 1.5);
        this.setScratchNoise(
          0,
          'white',
          0.045,
          0.001,
          base * 0.42,
          'highpass',
          3400 * pitch,
          undefined,
          1.8,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'delayed_mortar': {
        // Hollow metallic mortar tube thump (190Hz -> 68Hz damped sine + hollow tube ring)
        const base = dbToGain(-7);
        this.setScratchTone(
          0,
          'sine',
          190 * pitch,
          68 * pitch,
          0.155,
          0.002,
          base * (redlineActive ? 0.86 : 0.8),
        );
        this.setScratchTone(1, 'triangle', 380 * pitch, 165 * pitch, 0.085, 0.002, base * 0.34);
        this.setScratchToneFilter(1, 'bandpass', 460 * pitch, undefined, 3.4);
        this.setScratchNoise(
          0,
          'pink',
          0.095,
          0.002,
          base * 0.38,
          'bandpass',
          950 * pitch,
          320 * pitch,
          1.6,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'returning_blade': {
        // Metallic whirling sawblade whoosh-zing on launch
        const base = dbToGain(-7.5);
        this.setScratchTone(
          0,
          'triangle',
          760 * pitch,
          440 * pitch,
          0.185,
          0.006,
          base * (redlineActive ? 0.56 : 0.48),
        );
        this.setScratchToneFilter(0, 'bandpass', 1100 * pitch, 620 * pitch, 2.4);
        this.setScratchTone(
          1,
          'sine',
          1880 * pitch,
          1240 * pitch,
          0.11,
          0.003,
          base * (redlineActive ? 0.32 : 0.24),
        );
        this.setScratchNoise(
          0,
          'pink',
          0.195,
          0.01,
          base * 0.72,
          'bandpass',
          420 * pitch,
          480 * pitch,
          3.0,
          0,
          0,
          1280 * pitch,
          0.42,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }
    }
  }

  playMortarDetonate(intensityOrRadius = 1): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('mortar_detonate', MORTAR_DETONATE_COOLDOWN_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    let normalizedScale = 1;
    if (Number.isFinite(intensityOrRadius) && intensityOrRadius > 0) {
      normalizedScale =
        intensityOrRadius > 2
          ? Math.min(1.2, Math.max(0.55, intensityOrRadius / 70))
          : Math.min(1.2, Math.max(0.4, intensityOrRadius));
    }
    const base = dbToGain(-5.5) * Math.min(1.0, 0.75 + 0.25 * normalizedScale);

    // Deep resonant sub-bass blast drop (96Hz -> 30Hz)
    this.setScratchTone(0, 'sine', 96 * pitch, 30 * pitch, 0.34, 0.003, base * 0.74, 0);
    // Mid-low concussive shell body punch
    this.setScratchTone(1, 'sawtooth', 165 * pitch, 48 * pitch, 0.2, 0.002, base * 0.3, 0);
    this.setScratchToneFilter(1, 'lowpass', 620 * pitch, 140 * pitch, 1.4);

    // Broad resonant low-end blast rumble
    this.setScratchNoise(
      0,
      'pink',
      0.4,
      0.003,
      base * 0.46,
      'lowpass',
      920 * pitch,
      130 * pitch,
      1.0,
      0,
      0,
      380 * pitch,
      0.42,
    );
    // Staggered crackling cinder tail (+75ms)
    this.setScratchNoise(
      1,
      'white',
      0.28,
      0.006,
      base * 0.28,
      'bandpass',
      3400 * pitch,
      1550 * pitch,
      3.2,
      0.075,
    );
    // Secondary cinder ember crackle snap (+170ms)
    this.setScratchNoise(
      2,
      'white',
      0.14,
      0.002,
      base * 0.2,
      'highpass',
      2600 * pitch,
      undefined,
      2.0,
      0.17,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[3], slot);
  }

  playBladeHoverOrReturn(phase: BladeAudioPhase = 'return'): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const resolvedPhase: BladeAudioPhase = phase === 'hover' ? 'hover' : 'return';
    const slot = this.prepareVoiceSlot(
      resolvedPhase === 'hover' ? 'blade:hover' : 'blade:return',
      BLADE_PHASE_COOLDOWN_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    if (resolvedPhase === 'hover') {
      // Subtle rhythmic double-pulse apex metallic hum/whirr
      this.setScratchTone(0, 'triangle', 420 * pitch, 460 * pitch, 0.095, 0.008, 0.14, 0);
      this.setScratchToneFilter(0, 'bandpass', 920 * pitch, undefined, 3.2);
      this.setScratchTone(1, 'triangle', 460 * pitch, 510 * pitch, 0.095, 0.008, 0.135, 0.085);
      this.setScratchToneFilter(1, 'bandpass', 1040 * pitch, undefined, 3.4);
      this.setScratchNoise(
        0,
        'pink',
        0.185,
        0.012,
        0.15,
        'bandpass',
        780 * pitch,
        840 * pitch,
        3.6,
        0,
        0,
        1220 * pitch,
        0.5,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    // Return sweep: rising metallic doppler pull + steel edge shimmer + whirling air-cut
    this.setScratchTone(0, 'sawtooth', 540 * pitch, 920 * pitch, 0.15, 0.008, 0.15, 0);
    this.setScratchToneFilter(0, 'bandpass', 1180 * pitch, 1960 * pitch, 3.0);
    this.setScratchTone(1, 'sine', 1260 * pitch, 1780 * pitch, 0.12, 0.006, 0.105, 0.02);
    this.setScratchNoise(
      0,
      'pink',
      0.16,
      0.01,
      0.17,
      'bandpass',
      520 * pitch,
      680 * pitch,
      2.8,
      0,
      0,
      1520 * pitch,
      0.55,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playBladeReturn(): boolean {
    return this.playBladeHoverOrReturn('return');
  }

  playHit(opts: PlayHitSoundOptions): boolean {
    if (!this.canSynthesize()) {
      return false;
    }
    if (opts === null || typeof opts !== 'object') {
      this.nextVoicePan = 0;
      return false;
    }

    const tier = resolveHitImpactTier(opts.damage, opts.impactTier);
    const isPureShieldAbsorb = isPureShieldAbsorbHit(
      opts.shieldDamage,
      opts.hpDamage,
      opts.damage,
    );

    if (opts.isCrit) {
      const slot = this.prepareVoiceSlot('hit:crit', HIT_CRIT_THROTTLE_MS, 2);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-5);
      if (tier === 'heavy') {
        this.setScratchTone(0, 'sine', 135 * pitch, 48 * pitch, 0.15, 0.001, base * 0.64);
        this.setScratchTone(1, 'triangle', 1680 * pitch, 2580 * pitch, 0.145, 0.001, base * 0.42);
        this.setScratchTone(
          2,
          'sine',
          2520 * pitch,
          3200 * pitch,
          0.11,
          0.001,
          base * 0.2,
          0.006,
        );
        this.setScratchNoise(
          0,
          'white',
          0.042,
          0.001,
          base * 0.24,
          'highpass',
          3200 * pitch,
          undefined,
          1.4,
        );
        return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
      }
      this.setScratchTone(0, 'sine', 160 * pitch, 65 * pitch, 0.135, 0.001, base * 0.85);
      this.setScratchTone(1, 'triangle', 1600 * pitch, 2400 * pitch, 0.135, 0.001, base * 0.65);
      return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
    }

    if (opts.bypassedShield === true) {
      const slot = this.prepareVoiceSlot('hit:shield_bypass', HIT_SHIELD_BYPASS_THROTTLE_MS, 2);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-7.5);
      this.setScratchTone(0, 'triangle', 290 * pitch, 120 * pitch, 0.052, 0.001, base * 0.62);
      this.setScratchTone(1, 'sawtooth', 1960 * pitch, 980 * pitch, 0.068, 0.001, base * 0.36);
      this.setScratchToneFilter(1, 'bandpass', 2400 * pitch, 1300 * pitch, 3.6);
      this.setScratchNoise(
        0,
        'white',
        0.044,
        0.001,
        base * 0.32,
        'highpass',
        3600 * pitch,
        undefined,
        1.8,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    if (isPureShieldAbsorb) {
      const slot = this.prepareVoiceSlot('hit:shield_absorb', HIT_SHIELD_ABSORB_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-7.5);
      this.setScratchTone(0, 'sine', 1160 * pitch, 940 * pitch, 0.092, 0.001, base * 0.52);
      this.setScratchTone(1, 'triangle', 1840 * pitch, 1460 * pitch, 0.088, 0.001, base * 0.4);
      this.setScratchToneFilter(1, 'bandpass', 2100 * pitch, undefined, 4.6);
      this.setScratchNoise(
        0,
        'white',
        0.065,
        0.001,
        base * 0.36,
        'bandpass',
        2900 * pitch,
        1850 * pitch,
        4.2,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    if (opts.armorMitigated) {
      const slot = this.prepareVoiceSlot('hit:armored', HIT_ARMORED_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-8);
      this.setScratchTone(0, 'sine', 1480 * pitch, undefined, 0.085, 0.001, base * 0.6);
      this.setScratchTone(1, 'sine', 2190 * pitch, undefined, 0.085, 0.001, base * 0.5);
      this.setScratchNoise(
        0,
        'white',
        0.085,
        0.001,
        base * 0.45,
        'bandpass',
        2600 * pitch,
        undefined,
        4.5,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    const pierceCount = sanitizePiercedCount(opts.piercedCount);
    const isPiercedHit = pierceCount >= 1;

    if (!isPiercedHit && tier === 'light') {
      const slot = this.prepareVoiceSlot('hit:light', HIT_LIGHT_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-10.5);
      const hardness = opts.hardness !== undefined ? clamp01(opts.hardness) : 0.35;
      this.setScratchTone(0, 'triangle', 390 * pitch, 185 * pitch, 0.03, 0.001, base * 0.72);
      this.setScratchNoise(
        0,
        'white',
        0.028,
        0.001,
        base * (0.42 + hardness * 0.16),
        'bandpass',
        2100 * pitch,
        undefined,
        2.1,
      );
      return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
    }

    if (tier === 'heavy') {
      const slot = this.prepareVoiceSlot(
        isPiercedHit ? 'hit:pierce' : 'hit:heavy',
        isPiercedHit ? HIT_PIERCE_THROTTLE_MS : HIT_HEAVY_THROTTLE_MS,
        2,
      );
      if (!slot) {
        return false;
      }
      const pierceScale = 1 + pierceCount * PIERCE_PITCH_STEP;
      const effectivePitch = isPiercedHit ? pierceScale : this.nextPitchFactor();
      const base = dbToGain(-6.2);
      const hardness = opts.hardness !== undefined ? clamp01(opts.hardness) : 0.35;
      const noiseMix = 0.34 + hardness * 0.12;
      const hasHarmonicPing = pierceCount >= 2;

      this.setScratchTone(
        0,
        'sine',
        128 * effectivePitch,
        44 * effectivePitch,
        0.11,
        0.001,
        hasHarmonicPing ? base * 0.54 : base * 0.64,
      );
      this.setScratchTone(
        1,
        'triangle',
        310 * effectivePitch,
        115 * effectivePitch,
        0.082,
        0.001,
        hasHarmonicPing ? base * 0.32 : base * 0.38,
      );
      this.setScratchToneFilter(
        1,
        'lowpass',
        1150 * effectivePitch,
        340 * effectivePitch,
        1.3,
      );

      if (hasHarmonicPing) {
        const pingGainFactor = 0.16 + Math.min(4, pierceCount - 2) * 0.025;
        this.setScratchTone(
          2,
          'sine',
          880 * pierceScale,
          undefined,
          0.065,
          0.001,
          base * pingGainFactor,
        );
        this.setScratchToneFilter(2, 'bandpass', 880 * pierceScale, undefined, 6.0);
      }

      this.setScratchNoise(
        0,
        'white',
        0.088,
        0.001,
        hasHarmonicPing ? base * noiseMix * 0.74 : base * noiseMix,
        'bandpass',
        1250 * effectivePitch,
        380 * effectivePitch,
        1.2,
      );

      return this.renderVoice(
        hasHarmonicPing ? this.tonesViews[3] : this.tonesViews[2],
        this.noisesViews[1],
        slot,
      );
    }

    const slot = this.prepareVoiceSlot(
      isPiercedHit ? 'hit:pierce' : 'hit:normal',
      isPiercedHit ? HIT_PIERCE_THROTTLE_MS : HIT_NORMAL_THROTTLE_MS,
      1,
    );
    if (!slot) {
      return false;
    }
    const pierceScale = 1 + pierceCount * PIERCE_PITCH_STEP;
    const effectivePitch = isPiercedHit ? pierceScale : this.nextPitchFactor();
    const base = dbToGain(-9);
    const hardness = opts.hardness !== undefined ? clamp01(opts.hardness) : 0.35;
    const noiseMix = 0.45 + hardness * 0.2;
    const hasHarmonicPing = pierceCount >= 2;

    this.setScratchTone(
      0,
      'triangle',
      260 * effectivePitch,
      110 * effectivePitch,
      0.045,
      0.001,
      hasHarmonicPing ? base * 0.6 : base * 0.8,
    );

    if (hasHarmonicPing) {
      const pingGainFactor = 0.16 + Math.min(4, pierceCount - 2) * 0.025;
      this.setScratchTone(1, 'sine', 880 * pierceScale, undefined, 0.06, 0.001, base * pingGainFactor);
      this.setScratchToneFilter(1, 'bandpass', 880 * pierceScale, undefined, 6.0);
    }

    this.setScratchNoise(
      0,
      'white',
      0.045,
      0.001,
      hasHarmonicPing ? base * noiseMix * 0.72 : base * noiseMix,
      'bandpass',
      1400 * effectivePitch,
      undefined,
      1.6,
    );

    return this.renderVoice(
      hasHarmonicPing ? this.tonesViews[2] : this.tonesViews[1],
      this.noisesViews[1],
      slot,
    );
  }

  playKill(isBoss = false, kind?: string): boolean {
    if (isBoss) {
      if (resolveBossAudioProfile(kind) === 'finale_brass_choir') {
        return this.playBossClimaxDeath();
      }
      return this.playBossDeathExplosion(kind);
    }

    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:normal', KILL_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const base = dbToGain(-6);
    const durationSec = 0.17;

    this.setScratchTone(0, 'sine', 140 * pitch, 48 * pitch, durationSec, 0.002, base * 0.78);
    this.setScratchNoise(
      0,
      'white',
      durationSec,
      0.002,
      base * 0.8,
      'bandpass',
      1300 * pitch,
      380 * pitch,
      1.1,
    );
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playMultiKillSweep(killCount: number, hasCrit = false, hasWarder = false): boolean {
    if (!this.canSynthesize() || !Number.isFinite(killCount)) {
      this.nextVoicePan = 0;
      return false;
    }

    const count = Math.floor(killCount);
    if (count < 3) {
      this.nextVoicePan = 0;
      return false;
    }

    if (count >= 7) {
      const slot = this.prepareVoiceSlot('kill:collapse', MULTI_KILL_COLLAPSE_THROTTLE_MS, 3);
      if (!slot) {
        return false;
      }
      const slotNowMs = slot.nowMs;

      const pitch = this.nextPitchFactor();
      const intensityBoost = 1 + Math.min(5, count - 7) * 0.016;
      const base = Math.min(dbToGain(-4.5), dbToGain(-5.2) * intensityBoost);

      // Deep sub-impact chest thump
      this.setScratchTone(0, 'sine', 94 * pitch, 32 * pitch, 0.26, 0.002, base * 0.68);
      // Structural crunch body
      this.setScratchTone(1, 'sawtooth', 285 * pitch, 105 * pitch, 0.16, 0.003, base * 0.26);
      this.setScratchToneFilter(1, 'lowpass', 840 * pitch, 220 * pitch, 1.3);
      // Staggered industrial fifth confirmation
      this.setScratchTone(
        2,
        'triangle',
        660 * pitch,
        990 * pitch,
        0.14,
        0.003,
        base * (hasCrit ? 0.3 : 0.22),
        0.032,
      );
      this.setScratchToneFilter(2, 'bandpass', 880 * pitch, undefined, 2.6);
      if (hasWarder) {
        // Descending warder barrier-shatter ring
        this.setScratchTone(
          3,
          'sine',
          1360 * pitch,
          420 * pitch,
          0.17,
          0.002,
          base * 0.28,
          0.018,
        );
        this.setScratchToneFilter(3, 'bandpass', 980 * pitch, undefined, 3.4);
      }
      // Wide ash-collapse tail
      this.setScratchNoise(
        0,
        'white',
        0.26,
        0.003,
        base * 0.58,
        'bandpass',
        1800 * pitch,
        340 * pitch,
        0.9,
      );
      const playedCollapse = this.renderVoice(
        hasWarder ? this.tonesViews[4] : this.tonesViews[3],
        this.noisesViews[1],
        slot,
      );
      if (playedCollapse && hasWarder) {
        this.lastPlayedMs.set('kill:warder', slotNowMs);
      }
      return playedCollapse;
    }

    const slot = this.prepareVoiceSlot('kill:sweep', MULTI_KILL_SWEEP_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }
    const slotNowMs = slot.nowMs;

    const pitch = this.nextPitchFactor();
    const intensityBoost = 1 + Math.min(3, count - 3) * 0.025;
    const base = Math.min(dbToGain(-4.5), dbToGain(-6) * intensityBoost);

    // Weighty punch
    this.setScratchTone(0, 'sine', 135 * pitch, 44 * pitch, 0.19, 0.002, base * 0.66);
    // Crisp ceramic/ash shatter harmonic
    this.setScratchTone(1, 'triangle', 520 * pitch, 220 * pitch, 0.11, 0.002, base * 0.26);
    this.setScratchToneFilter(1, 'bandpass', 480 * pitch, 240 * pitch, 2.2);
    let toneCount: 2 | 3 | 4 = 2;
    if (hasWarder) {
      // Descending barrier-shatter chime
      this.setScratchTone(
        toneCount,
        'sine',
        1320 * pitch,
        420 * pitch,
        0.15,
        0.002,
        base * 0.28,
        0.012,
      );
      this.setScratchToneFilter(toneCount, 'bandpass', 960 * pitch, undefined, 3.2);
      toneCount = 3;
    }
    if (hasCrit) {
      // Crisp high brass glint
      this.setScratchTone(
        toneCount,
        'triangle',
        1480 * pitch,
        2120 * pitch,
        0.095,
        0.001,
        base * 0.24,
        0.01,
      );
      toneCount = toneCount === 3 ? 4 : 3;
    }
    // Fuller ash-sweep wash
    this.setScratchNoise(
      0,
      'white',
      0.2,
      0.002,
      base * 0.62,
      'bandpass',
      1550 * pitch,
      400 * pitch,
      1.0,
    );
    const playedSweep = this.renderVoice(this.tonesViews[toneCount], this.noisesViews[1], slot);
    if (playedSweep && hasWarder) {
      this.lastPlayedMs.set('kill:warder', slotNowMs);
    }
    return playedSweep;
  }

  playWarderBarrierCollapse(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:warder', WARDER_COLLAPSE_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const base = dbToGain(-5.8);

    // Solid body drop
    this.setScratchTone(0, 'sine', 132 * pitch, 46 * pitch, 0.18, 0.002, base * 0.62);
    // Crisp teal-glass barrier collapse descent
    this.setScratchTone(1, 'sine', 1340 * pitch, 410 * pitch, 0.17, 0.002, base * 0.34);
    this.setScratchToneFilter(1, 'bandpass', 1020 * pitch, 460 * pitch, 3.2);
    // Subtle brittle crack transient
    this.setScratchTone(2, 'triangle', 2180 * pitch, 1240 * pitch, 0.065, 0.001, base * 0.18);
    this.setScratchToneFilter(2, 'highpass', 1200 * pitch, undefined, 1.6);
    // Crystalline shatter hiss
    this.setScratchNoise(
      0,
      'white',
      0.15,
      0.001,
      base * 0.46,
      'bandpass',
      2400 * pitch,
      850 * pitch,
      1.8,
    );
    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playBossDeathExplosion(bossKind?: string): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-4.5);
    const profile = resolveBossAudioProfile(bossKind);
    const isFinale = profile === 'finale_brass_choir';
    const isHeavy = profile === 'molten_siren';
    const isAbyssal = profile === 'abyss_drone';
    const subStart = isFinale ? 50 : isAbyssal ? 58 : isHeavy ? 74 : 68;
    const subEnd = isFinale ? 20 : isAbyssal ? 22 : isHeavy ? 28 : 26;
    const tailStart = isFinale ? 42 : isAbyssal ? 48 : isHeavy ? 62 : 56;
    const tailEnd = isFinale ? 20 : isAbyssal ? 20 : 24;
    const coreStart = isFinale ? 110 : isAbyssal ? 122 : isHeavy ? 185 : 145;
    const coreEnd = isFinale ? 28 : isAbyssal ? 32 : isHeavy ? 48 : 38;
    const coreLpStart = isFinale ? 580 : isAbyssal ? 640 : isHeavy ? 960 : 780;
    const coreLpEnd = isFinale ? 115 : isAbyssal ? 125 : isHeavy ? 190 : 150;
    const d1Start = isFinale ? 1480 : isAbyssal ? 1280 : isHeavy ? 2240 : 1720;
    const d1End = isFinale ? 980 : isAbyssal ? 880 : isHeavy ? 1620 : 1280;
    const d2Start = isFinale ? 2080 : isAbyssal ? 1820 : isHeavy ? 2960 : 2380;
    const d2End = isFinale ? 1380 : isAbyssal ? 1260 : isHeavy ? 2180 : 1760;
    const d3Start = isFinale ? 1240 : isAbyssal ? 1120 : isHeavy ? 1880 : 1490;
    const d3End = isFinale ? 820 : isAbyssal ? 740 : isHeavy ? 1320 : 1080;

    // Heavy primary sub-bass drop (Ironspine 68->26 / Veilcaster 74->28 / Breachfang 58->22)
    this.setScratchTone(0, 'sine', subStart, subEnd, 0.32, 0.003, base * 0.72, 0);
    // Deep hull-collapse sub tail extending past secondary detonation
    this.setScratchTone(1, 'sine', tailStart, tailEnd, 0.56, 0.02, base * 0.42, 0.06, 0.08);
    // Staggered secondary blast core punch (+140ms)
    this.setScratchTone(2, 'sawtooth', coreStart, coreEnd, 0.26, 0.002, base * 0.36, 0.14);
    this.setScratchToneFilter(2, 'lowpass', coreLpStart, coreLpEnd, 1.4);
    // High-passed metallic/prism/anvil debris clatter transients (+260ms..+480ms)
    this.setScratchTone(3, 'triangle', d1Start, d1End, 0.075, 0.001, base * 0.18, 0.26);
    this.setScratchToneFilter(
      3,
      'highpass',
      isFinale ? 920 : isAbyssal ? 820 : isHeavy ? 1350 : 1100,
      undefined,
      1.6,
    );
    this.setScratchTone(
      4,
      isHeavy ? 'sine' : 'square',
      d2Start,
      d2End,
      0.08,
      0.001,
      base * 0.13,
      0.355,
    );
    this.setScratchToneFilter(
      4,
      'highpass',
      isFinale ? 1300 : isAbyssal ? 1150 : isHeavy ? 1850 : 1500,
      undefined,
      2.0,
    );
    this.setScratchTone(5, 'triangle', d3Start, d3End, 0.095, 0.001, base * 0.15, 0.465);
    this.setScratchToneFilter(
      5,
      'highpass',
      isFinale ? 780 : isAbyssal ? 760 : isHeavy ? 1250 : 1000,
      undefined,
      1.8,
    );

    // Broadband explosion rumble burst
    this.setScratchNoise(
      0,
      'pink',
      0.58,
      0.004,
      base * 0.48,
      'lowpass',
      1100,
      140,
      0.9,
      0,
      0.06,
      420,
      0.4,
    );
    // Initial detonation shock crack
    this.setScratchNoise(1, 'white', 0.19, 0.002, base * 0.34, 'bandpass', 1500, 380, 0.8, 0);
    // Staggered secondary blast crack burst (+140ms)
    this.setScratchNoise(2, 'white', 0.22, 0.002, base * 0.38, 'bandpass', 2100, 460, 1.1, 0.14);

    return this.renderVoice(this.tonesViews[6], this.noisesViews[3], slot);
  }

  /**
   * Grand Climax Tide 20 Tidebringer defeat cue: 6-stage cascading industrial collapse
   * resolving into a resonant +580ms industrial brass victory triad chord (D3/A3/D4/F#4).
   */
  playBossClimaxDeath(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-4.2);

    // Stage 1 (0ms): Colossal primary core implosion drop (64 Hz -> 22 Hz)
    this.setScratchTone(0, 'sine', 64, 22, 0.42, 0.003, base * 0.68, 0);
    // Stage 2 (+120ms): Carapace fracture sweep
    this.setScratchTone(1, 'sawtooth', 156, 42, 0.24, 0.002, base * 0.3, 0.12);
    this.setScratchToneFilter(1, 'lowpass', 820, 160, 1.4);
    // Stage 3 (+245ms): Metallic crown shatter clang
    this.setScratchTone(2, 'triangle', 1840, 1220, 0.11, 0.001, base * 0.16, 0.245);
    this.setScratchToneFilter(2, 'highpass', 1050, undefined, 1.8);
    // Stage 4 (+380ms): Secondary abyssal rupture sub punch
    this.setScratchTone(3, 'sawtooth', 124, 32, 0.26, 0.002, base * 0.32, 0.38);
    this.setScratchToneFilter(3, 'lowpass', 680, 130, 1.5);
    // Stage 5 (+530ms): Final sovereign furnace collapse drop
    this.setScratchTone(4, 'sine', 82, 26, 0.32, 0.003, base * 0.46, 0.53);
    // Stage 6 (+580ms): Resonant industrial brass victory fanfare chord (D3 + A3 + D4 + F#4)
    this.setScratchTone(5, 'sawtooth', 146.83, undefined, 0.78, 0.055, base * 0.22, 0.58, 0.26);
    this.setScratchToneFilter(5, 'lowpass', 360, 420, 1.5, 980, 0.45);
    this.setScratchTone(6, 'sawtooth', 220, undefined, 0.76, 0.06, base * 0.18, 0.59, 0.24);
    this.setScratchToneFilter(6, 'lowpass', 440, 520, 1.4, 1180, 0.45);
    this.setScratchTone(7, 'triangle', 293.66, undefined, 0.75, 0.065, base * 0.18, 0.6, 0.24);
    this.setScratchToneFilter(7, 'lowpass', 620, 760, 1.2, 1520, 0.45);
    this.setScratchTone(8, 'triangle', 369.99, undefined, 0.72, 0.07, base * 0.15, 0.615, 0.22);
    this.setScratchToneFilter(8, 'lowpass', 760, 880, 1.2, 1840, 0.45);

    // Deep sustained furnace rumble across stages 1..5
    this.setScratchNoise(
      0,
      'pink',
      0.68,
      0.004,
      base * 0.44,
      'lowpass',
      1200,
      140,
      0.9,
      0,
      0.14,
      460,
      0.48,
    );
    // Primary core crack (0ms)
    this.setScratchNoise(1, 'white', 0.18, 0.002, base * 0.32, 'bandpass', 1650, 400, 0.85, 0);
    // Secondary crown shatter blast (+245ms)
    this.setScratchNoise(2, 'white', 0.2, 0.002, base * 0.32, 'bandpass', 2200, 520, 1.1, 0.245);
    // Final supernova rupture crack (+530ms)
    this.setScratchNoise(3, 'white', 0.24, 0.002, base * 0.34, 'bandpass', 2450, 480, 1.0, 0.53);

    const played = this.renderVoice(this.tonesViews[9], this.noisesViews[4], slot);
    if (played) {
      const latest = this.activeVoiceHandles[this.activeVoiceHandles.length - 1];
      if (latest !== undefined && latest.tag === 'kill:boss') {
        this.activeBossClimaxHandle = latest;
        this.activeBossClimaxGeneration = latest.generation;
      } else {
        this.activeBossClimaxHandle = null;
        this.activeBossClimaxGeneration = 0;
      }
    }
    return played;
  }

  playOverheat(entered: boolean): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('overheat', 0, 3, true);
    if (!slot) {
      return false;
    }

    if (entered) {
      const base = dbToGain(-5.5);
      // Heavier metallic breach-jam slam (square 180Hz -> 72Hz, 50ms)
      this.setScratchTone(0, 'square', 180, 72, 0.05, 0.001, base * 0.46);
      // Heavy low breach-lock sub-thud (sine 120Hz -> 46Hz, 95ms)
      this.setScratchTone(1, 'sine', 120, 46, 0.095, 0.002, base * 0.54);
      // Fuller pressurized steam blowoff hiss (white noise bandpass 3100Hz -> 820Hz, Q = 2.0, 520ms)
      this.setScratchNoise(0, 'white', 0.52, 0.005, base * 0.72, 'bandpass', 3100, 820, 2.0);
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    const base = dbToGain(-8);
    this.setScratchTone(0, 'triangle', 880, 1320, 0.07, 0.001, base * 0.85);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
  }

  playOverheatBlast(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('overheat_blast', 0, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    this.setScratchTone(0, 'sine', 110, 34, 0.32, 0.003, base * 0.9);
    this.setScratchNoise(0, 'white', 0.32, 0.003, base * 0.75, 'lowpass', 380, undefined, 0.9);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playTurretHit(variant?: TurretHitAudioVariant): boolean {
    if (variant === 'self_burn') {
      this.nextVoicePan = 0;
    }
    if (!this.canSynthesize()) {
      return false;
    }

    const throttleKey =
      variant === 'self_burn'
        ? 'turret_hit:self_burn'
        : variant === 'boss_melee'
          ? 'turret_hit:boss_melee'
          : variant === 'boss_barrage'
            ? 'turret_hit:boss_barrage'
            : 'turret_hit';
    const slot = this.prepareVoiceSlot(throttleKey, TURRET_HIT_THROTTLE_MS, 3);
    if (!slot) {
      return false;
    }

    if (variant === 'self_burn') {
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-6.5);
      // Internal thermal scorch thump (sine 126Hz -> 46Hz, 165ms)
      this.setScratchTone(0, 'sine', 126 * pitch, 46 * pitch, 0.165, 0.002, base * 0.58, 0);
      // Scorched metallic heat-stress buzz (bandpass sawtooth 680Hz -> 290Hz, +6ms, 115ms)
      this.setScratchTone(1, 'sawtooth', 680 * pitch, 290 * pitch, 0.115, 0.002, base * 0.34, 0.006);
      this.setScratchToneFilter(1, 'bandpass', 1450 * pitch, 620 * pitch, 2.4);
      // High-mid thermal hiss/crackle (white noise bandpass 3300Hz -> 1250Hz, Q = 2.2, 190ms)
      this.setScratchNoise(
        0,
        'white',
        0.19,
        0.003,
        base * 0.54,
        'bandpass',
        3300 * pitch,
        1250 * pitch,
        2.2,
        0.004,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    if (variant === 'boss_melee') {
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-5.2);
      // Seismic heavy defense-line slam sub drop (sine 74Hz -> 28Hz, 320ms)
      this.setScratchTone(0, 'sine', 74 * pitch, 28 * pitch, 0.32, 0.002, base * 0.58, 0);
      // Stressed iron plate crunch (lowpass sawtooth 210Hz -> 64Hz, 185ms)
      this.setScratchTone(1, 'sawtooth', 210 * pitch, 64 * pitch, 0.185, 0.001, base * 0.32, 0);
      this.setScratchToneFilter(1, 'lowpass', 820 * pitch, 190 * pitch, 1.8);
      // Hull-frame metallic stress groan (+18ms bandpass triangle 340Hz -> 132Hz, 140ms)
      this.setScratchTone(2, 'triangle', 340 * pitch, 132 * pitch, 0.14, 0.002, base * 0.14, 0.018);
      this.setScratchToneFilter(2, 'bandpass', 620 * pitch, 280 * pitch, 2.6);
      // Low-mid seismic impact rumble (pink noise lowpass 950Hz -> 180Hz, 250ms)
      this.setScratchNoise(
        0,
        'pink',
        0.25,
        0.002,
        base * 0.34,
        'lowpass',
        950 * pitch,
        180 * pitch,
        1.2,
        0,
      );
      return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
    }

    if (variant === 'boss_barrage') {
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-5.8);
      // Punchy artillery impact drop (sine 150Hz -> 55Hz, 175ms)
      this.setScratchTone(0, 'sine', 150 * pitch, 55 * pitch, 0.175, 0.001, base * 0.58, 0);
      // Sharp midrange shell-crack transient (bandpass triangle 920Hz -> 260Hz, 68ms)
      this.setScratchTone(1, 'triangle', 920 * pitch, 260 * pitch, 0.068, 0.001, base * 0.36, 0);
      this.setScratchToneFilter(1, 'bandpass', 1350 * pitch, 520 * pitch, 2.0);
      // Crisp artillery blast noise (white noise bandpass 2200Hz -> 540Hz, Q = 1.6, 160ms)
      this.setScratchNoise(
        0,
        'white',
        0.16,
        0.001,
        base * 0.46,
        'bandpass',
        2200 * pitch,
        540 * pitch,
        1.6,
        0,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    const base = dbToGain(-5.5);
    this.setScratchTone(0, 'sine', 95, 38, 0.24, 0.002, base * 0.85);
    this.setScratchTone(1, 'square', 520, undefined, 0.09, 0.002, base * 0.48, 0);
    this.setScratchToneFilter(1, 'lowpass', 1100, undefined, 1.0);
    this.setScratchTone(2, 'square', 390, undefined, 0.09, 0.002, base * 0.48, 0.15);
    this.setScratchToneFilter(2, 'lowpass', 1100, undefined, 1.0);
    return this.renderVoice(this.tonesViews[3], this.noisesViews[0], slot);
  }

  playBossWarningHorn(bossHint?: string | number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_warning', BOSS_WARNING_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const throttleKey = slot.throttleKey;
    const throttleMs = slot.throttleMs;
    const priority = slot.priority;
    const now = slot.nowSec;
    const nowMs = slot.nowMs;
    const preemptCandidate = slot.preemptCandidate;
    const preemptCandidateGeneration = slot.preemptCandidateGeneration;
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;

    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    const pinkBuffer = this.pinkNoiseBuffer;
    if (!ctx || !voiceBus || !pinkBuffer) {
      return false;
    }

    const record = this.acquireVoiceRecord();
    if (record === null) {
      if (!this.disposed) {
        this.throttledCount += 1;
      }
      return false;
    }

    const acquiredGeneration = record.generation;
    const base = dbToGain(-4.5);
    const recipe = BOSS_WARNING_RECIPES[resolveBossAudioProfile(bossHint)];
    const durationSec = recipe.durationSec;
    const attackSec = recipe.attackSec;
    const nodes = record.nodes;
    const gainNodes = record.gainNodes;

    try {
      const hornFilter = ctx.createBiquadFilter();
      nodes.push(hornFilter);
      this.configureFilter(hornFilter, recipe.hornFilter, now, durationSec);

      const hornGain = ctx.createGain();
      nodes.push(hornGain);
      gainNodes.push(hornGain);
      const hornEnd = this.scheduleADREnvelope(
        hornGain.gain,
        now,
        base * 0.23,
        attackSec,
        durationSec,
        0,
        record,
        hornGain,
      );
      hornFilter.connect(hornGain);
      hornGain.connect(voiceBus);

      for (let i = 0; i < recipe.chord.length; i += 1) {
        const voice = recipe.chord[i]!;
        const osc = ctx.createOscillator();
        this.pushPooledOscillatorSource(record, osc, now, hornEnd + STOP_PAD_SEC);
        osc.type = voice.shape;
        const clampedHz = safeFreqHz(voice.hz, this.getMaxFreqHz());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
      }

      const airFilter = ctx.createBiquadFilter();
      nodes.push(airFilter);
      this.configureFilter(airFilter, recipe.airFilter, now, durationSec);

      const airGain = ctx.createGain();
      nodes.push(airGain);
      gainNodes.push(airGain);
      const airEnd = this.scheduleADREnvelope(
        airGain.gain,
        now,
        base * 0.22,
        attackSec,
        durationSec,
        0,
        record,
        airGain,
      );

      const airSource = ctx.createBufferSource();
      const airEntry = this.pushPooledBufferSource(
        record,
        airSource,
        now,
        airEnd + STOP_PAD_SEC,
        0,
      );
      airSource.buffer = pinkBuffer;
      airSource.loop = true;
      airSource.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(voiceBus);
      airEntry.bufferOffset = this.nextBufferOffset(pinkBuffer);

      return this.commitVoice(
        record,
        acquiredGeneration,
        throttleKey,
        throttleMs,
        priority,
        now,
        nowMs,
        preemptCandidate,
        preemptCandidateGeneration,
      );
    } catch {
      this.abortVoiceRecord(record, acquiredGeneration);
      return false;
    }
  }

  playBossSpawn(bossHint?: string | number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_spawn', 0, 4, true);
    if (!slot) {
      return false;
    }

    const throttleKey = slot.throttleKey;
    const throttleMs = slot.throttleMs;
    const priority = slot.priority;
    const now = slot.nowSec;
    const nowMs = slot.nowMs;
    const voicePan = slot.pan;
    const preemptCandidate = slot.preemptCandidate;
    const preemptCandidateGeneration = slot.preemptCandidateGeneration;
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;

    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    const pinkBuffer = this.pinkNoiseBuffer;
    if (!ctx || !voiceBus || !pinkBuffer) {
      return false;
    }

    const record = this.acquireVoiceRecord();
    if (record === null) {
      if (!this.disposed) {
        this.throttledCount += 1;
      }
      return false;
    }

    const acquiredGeneration = record.generation;
    const base = dbToGain(-4);
    const recipe = BOSS_SPAWN_RECIPES[resolveBossAudioProfile(bossHint)];
    const durationSec = 1.67;
    const attackSec = 0.22;
    const sustainSec = 0.9;
    const nodes = record.nodes;
    const gainNodes = record.gainNodes;

    try {
      const voiceOutput = this.attachOptionalVoicePanner(ctx, voiceBus, record, voicePan, now);

      const hornFilter = ctx.createBiquadFilter();
      nodes.push(hornFilter);
      this.configureFilter(hornFilter, recipe.hornFilter, now, durationSec);

      const hornGain = ctx.createGain();
      nodes.push(hornGain);
      gainNodes.push(hornGain);
      const hornEnd = this.scheduleADREnvelope(
        hornGain.gain,
        now,
        base * 0.55,
        attackSec,
        durationSec,
        sustainSec,
        record,
        hornGain,
      );
      hornFilter.connect(hornGain);
      hornGain.connect(voiceOutput);

      for (let i = 0; i < recipe.freqs.length; i += 1) {
        const hz = recipe.freqs[i]!;
        const osc = ctx.createOscillator();
        this.pushPooledOscillatorSource(record, osc, now, hornEnd + STOP_PAD_SEC);
        osc.type = recipe.shape;
        const clampedHz = safeFreqHz(hz, this.getMaxFreqHz());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
      }

      const noiseFilter = ctx.createBiquadFilter();
      nodes.push(noiseFilter);
      this.configureFilter(noiseFilter, recipe.noiseFilter, now, durationSec);

      const noiseGain = ctx.createGain();
      nodes.push(noiseGain);
      gainNodes.push(noiseGain);
      const noiseEnd = this.scheduleADREnvelope(
        noiseGain.gain,
        now,
        base * 0.55,
        attackSec,
        durationSec,
        sustainSec,
        record,
        noiseGain,
      );

      const noiseSource = ctx.createBufferSource();
      const noiseEntry = this.pushPooledBufferSource(
        record,
        noiseSource,
        now,
        noiseEnd + STOP_PAD_SEC,
        0,
      );
      noiseSource.buffer = pinkBuffer;
      noiseSource.loop = true;
      noiseSource.connect(noiseFilter);
      noiseFilter.connect(noiseGain);
      noiseGain.connect(voiceOutput);
      noiseEntry.bufferOffset = this.nextBufferOffset(pinkBuffer);

      return this.commitVoice(
        record,
        acquiredGeneration,
        throttleKey,
        throttleMs,
        priority,
        now,
        nowMs,
        preemptCandidate,
        preemptCandidateGeneration,
      );
    } catch {
      this.abortVoiceRecord(record, acquiredGeneration);
      return false;
    }
  }

  playBossPhaseChange(toForm = 2, bossKind?: string): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('boss_phase_change', BOSS_PHASE_CHANGE_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    const isForm3 = Number.isFinite(toForm) && toForm >= 3;
    const pm = BOSS_PHASE_PITCH_MULT[resolveBossAudioProfile(bossKind)];

    // Deep pitch-drop sub impact
    this.setScratchTone(0, 'sine', (isForm3 ? 92 : 84) * pm, 30 * pm, 0.46, 0.004, base * 0.58, 0);
    // Heavy armored hydraulic growl
    this.setScratchTone(
      1,
      'sawtooth',
      (isForm3 ? 124 : 110) * pm,
      44 * pm,
      0.48,
      0.012,
      base * 0.38,
      0,
    );
    this.setScratchToneFilter(1, 'lowpass', (isForm3 ? 760 : 640) * pm, 160 * pm, 2.0);
    // Metallic armor-shear clang pair
    this.setScratchTone(
      2,
      'square',
      (isForm3 ? 1180 : 980) * pm,
      (isForm3 ? 520 : 440) * pm,
      0.16,
      0.002,
      base * 0.2,
      0.015,
    );
    this.setScratchToneFilter(2, 'bandpass', 1850 * pm, 780 * pm, 3.6);
    this.setScratchTone(
      3,
      'triangle',
      (isForm3 ? 1735 : 1440) * pm,
      (isForm3 ? 860 : 720) * pm,
      0.14,
      0.002,
      base * 0.16,
      0.02,
    );
    this.setScratchToneFilter(3, 'highpass', 900 * pm, undefined, 1.4);

    if (isForm3) {
      // Rising molten core hum unique to Form 3
      this.setScratchTone(4, 'sawtooth', 74 * pm, 148 * pm, 0.56, 0.14, base * 0.36, 0.12, 0.08);
      this.setScratchToneFilter(4, 'lowpass', 220 * pm, 280 * pm, 2.4, 540 * pm, 0.65);
      this.setScratchTone(5, 'triangle', 111 * pm, 222 * pm, 0.52, 0.14, base * 0.24, 0.14, 0.06);
      this.setScratchToneFilter(5, 'bandpass', 320 * pm, 680 * pm, 1.8);
    }

    // Gritty metallic armor-shear crunch noise
    this.setScratchNoise(
      0,
      'white',
      0.24,
      0.003,
      base * 0.3,
      'bandpass',
      2400,
      480,
      2.2,
      0.005,
      0,
      1100,
      0.45,
    );
    // Heavy low armor body rumble
    this.setScratchNoise(1, 'pink', 0.42, 0.01, base * 0.28, 'lowpass', 520, 180, 1.2, 0);

    return this.renderVoice(
      isForm3 ? this.tonesViews[6] : this.tonesViews[4],
      this.noisesViews[2],
      slot,
    );
  }

  playBossAbility(
    abilityKind: BossAbilityKind,
    phase: BossAbilityPhase,
    value?: number,
    backfireShieldDamage?: number,
    counterplayBreak?: boolean,
  ): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    if (
      typeof abilityKind !== 'string' ||
      !Object.prototype.hasOwnProperty.call(BOSS_ABILITY_COOLDOWN_MS, abilityKind) ||
      (phase !== 'telegraph' && phase !== 'trigger')
    ) {
      this.nextVoicePan = 0;
      return false;
    }

    if (abilityKind === 'charge_interrupt' && phase === 'trigger') {
      const hasShieldBackfire =
        typeof backfireShieldDamage === 'number' &&
        Number.isFinite(backfireShieldDamage) &&
        backfireShieldDamage > 0;
      if (hasShieldBackfire) {
        return this.playBossInterruptStagger('shield_shatter', backfireShieldDamage);
      }
      if (counterplayBreak === true) {
        return this.playBossInterruptStagger('bare_core_backfire');
      }
      return this.playBossInterruptStagger();
    }
    if (
      abilityKind === 'shield_tether' &&
      phase === 'trigger' &&
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value <= 0
    ) {
      return this.playBossTetherBreak();
    }
    if (
      abilityKind === 'heat_flare' &&
      phase === 'trigger' &&
      counterplayBreak === true &&
      (value === undefined ||
        (typeof value === 'number' && Number.isFinite(value) && value === 0))
    ) {
      return this.playBossHeatFlareDeflect();
    }

    const hasOwnCooldown = Object.prototype.hasOwnProperty.call(
      BOSS_ABILITY_COOLDOWN_MS,
      abilityKind,
    );
    if (!hasOwnCooldown) {
      return false;
    }
    const abilityCooldown = BOSS_ABILITY_COOLDOWN_MS[abilityKind];
    const throttleMs =
      abilityCooldown !== undefined && Object.prototype.hasOwnProperty.call(abilityCooldown, phase)
        ? abilityCooldown[phase]
        : 100;
    const hasOwnThrottleKey = Object.prototype.hasOwnProperty.call(
      BOSS_ABILITY_THROTTLE_KEYS,
      abilityKind,
    );
    const abilityThrottleKeys = hasOwnThrottleKey
      ? BOSS_ABILITY_THROTTLE_KEYS[abilityKind]
      : undefined;
    const throttleKey =
      abilityThrottleKeys !== undefined &&
      Object.prototype.hasOwnProperty.call(abilityThrottleKeys, phase)
        ? abilityThrottleKeys[phase]
        : 'boss_ability:unknown';
    const priority: VoicePriority =
      phase === 'trigger' ? (abilityKind === 'rule_override' ? 4 : 3) : 2;
    const slot = this.prepareVoiceSlot(throttleKey, throttleMs, priority, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-7);
    switch (abilityKind) {
      case 'heat_flare': {
        if (phase === 'telegraph') {
          this.setScratchTone(0, 'sine', 280, 640, 0.32, 0.02, base * 0.65);
          return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
        }
        this.setScratchTone(0, 'sawtooth', 420, 130, 0.26, 0.004, base * 0.65);
        this.setScratchToneFilter(0, 'bandpass', 1100, 420, 1.8);
        this.setScratchNoise(0, 'white', 0.24, 0.005, base * 0.58, 'bandpass', 2200, 900, 2.0);
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }

      case 'lunge_surge': {
        if (phase === 'telegraph') {
          this.setScratchTone(0, 'triangle', 150, 240, 0.28, 0.015, base * 0.7);
          return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
        }
        this.setScratchTone(0, 'sawtooth', 165, 58, 0.3, 0.004, base * 0.8);
        this.setScratchToneFilter(0, 'lowpass', 540, 160, 1.6);
        this.setScratchNoise(0, 'pink', 0.24, 0.004, base * 0.55, 'lowpass', 460, undefined, 1.1);
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }

      case 'ranged_barrage': {
        if (phase === 'telegraph') {
          // Tense rising triple-pip harmonic chirp staircase (distinct from heat_flare)
          this.setScratchTone(0, 'triangle', 620, 780, 0.062, 0.002, base * 0.4, 0);
          this.setScratchToneFilter(0, 'bandpass', 1100, 1450, 3.4);
          this.setScratchTone(1, 'triangle', 840, 1060, 0.062, 0.002, base * 0.45, 0.075);
          this.setScratchToneFilter(1, 'bandpass', 1500, 1950, 3.6);
          this.setScratchTone(2, 'triangle', 1140, 1480, 0.088, 0.002, base * 0.5, 0.15);
          this.setScratchToneFilter(2, 'bandpass', 2050, 2700, 3.8);
          this.setScratchNoise(
            0,
            'white',
            0.21,
            0.03,
            base * 0.16,
            'bandpass',
            1400,
            2800,
            3.2,
            0.02,
          );
          return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
        }
        // Crisp staggered 3-burst caustic/arcane volley launch (well-spaced pitch-drop pips)
        this.setScratchTone(0, 'sawtooth', 1180, 340, 0.072, 0.001, base * 0.44, 0);
        this.setScratchToneFilter(0, 'bandpass', 1900, 640, 2.6);
        this.setScratchTone(1, 'sawtooth', 1290, 370, 0.072, 0.001, base * 0.46, 0.068);
        this.setScratchToneFilter(1, 'bandpass', 2100, 700, 2.6);
        this.setScratchTone(2, 'sawtooth', 1420, 320, 0.088, 0.001, base * 0.5, 0.136);
        this.setScratchToneFilter(2, 'bandpass', 2350, 600, 2.4);
        this.setScratchNoise(0, 'white', 0.042, 0.001, base * 0.3, 'bandpass', 3000, 1150, 2.4, 0);
        this.setScratchNoise(
          1,
          'white',
          0.042,
          0.001,
          base * 0.32,
          'bandpass',
          3200,
          1250,
          2.4,
          0.068,
        );
        this.setScratchNoise(
          2,
          'white',
          0.052,
          0.001,
          base * 0.36,
          'bandpass',
          3400,
          1100,
          2.2,
          0.136,
        );
        return this.renderVoice(this.tonesViews[3], this.noisesViews[3], slot);
      }

      case 'shield_tether': {
        if (phase === 'telegraph') {
          // Resonant crystalline/metallic dual-oscillator phase lock sweep
          this.setScratchTone(0, 'sine', 540, 1080, 0.28, 0.014, base * 0.42);
          this.setScratchTone(1, 'triangle', 816, 1624, 0.28, 0.018, base * 0.34);
          this.setScratchToneFilter(1, 'bandpass', 1200, 2600, 4.5);
          return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
        }
        // Crisp metallic-glass harmonic chord snap + brief steady fifth lock hum
        this.setScratchTone(0, 'sine', 1760, 1568, 0.11, 0.001, base * 0.36, 0);
        this.setScratchTone(1, 'triangle', 2637, 2349, 0.095, 0.001, base * 0.28, 0);
        this.setScratchToneFilter(1, 'bandpass', 2900, 2200, 5.0);
        this.setScratchTone(2, 'sine', 440, undefined, 0.3, 0.012, base * 0.38, 0.02, 0.11);
        this.setScratchTone(3, 'triangle', 660, undefined, 0.3, 0.014, base * 0.26, 0.02, 0.1);
        this.setScratchToneFilter(3, 'bandpass', 960, undefined, 3.4);
        this.setScratchNoise(
          0,
          'white',
          0.032,
          0.001,
          base * 0.22,
          'highpass',
          4200,
          undefined,
          2.4,
          0,
        );
        return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
      }

      case 'charge_interrupt': {
        // Non-telegraph trigger phase delegates above to zero-GC playBossInterruptStagger().
        // Hydraulic pressure vent + low iron groan (telegraph)
        this.setScratchTone(0, 'sawtooth', 108, 76, 0.3, 0.022, base * 0.44, 0, 0.04);
        this.setScratchToneFilter(0, 'lowpass', 380, 210, 2.8, 520, 0.45);
        this.setScratchTone(1, 'triangle', 72, 54, 0.28, 0.018, base * 0.4);
        this.setScratchNoise(
          0,
          'white',
          0.26,
          0.006,
          base * 0.42,
          'bandpass',
          2600,
          940,
          2.6,
          0.01,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'rule_override': {
        if (phase === 'telegraph') {
          // Ominous slow low-brass + sub-fifth warning swell (C2/G2 brass over G1 sub-fifth)
          this.setScratchTone(0, 'sawtooth', 65.4, undefined, 0.54, 0.14, base * 0.28, 0, 0.1);
          this.setScratchToneFilter(0, 'lowpass', 150, 210, 2.2, 420, 0.62);
          this.setScratchTone(1, 'sawtooth', 66.1, undefined, 0.54, 0.14, base * 0.26, 0, 0.1);
          this.setScratchToneFilter(1, 'lowpass', 150, 210, 2.2, 420, 0.62);
          this.setScratchTone(2, 'triangle', 98.1, undefined, 0.52, 0.15, base * 0.24, 0, 0.08);
          this.setScratchToneFilter(2, 'lowpass', 220, 520, 1.8);
          this.setScratchTone(3, 'sine', 49, undefined, 0.54, 0.12, base * 0.34, 0, 0.1);
          this.setScratchNoise(
            0,
            'pink',
            0.5,
            0.12,
            base * 0.22,
            'lowpass',
            160,
            150,
            1.2,
            0,
            0.08,
            320,
            0.55,
          );
          return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
        }
        // Solemn industrial anvil strike + dark low-brass power chord (ascending harmonic roots for Laws 1/2/3, safely gain-bounded)
        const lawScale = value === 2 ? 1.1225 : value === 3 ? 1.2599 : 1;
        this.setScratchTone(0, 'sine', 98 * lawScale, 36 * lawScale, 0.34, 0.002, base * 0.4, 0);
        this.setScratchTone(
          1,
          'square',
          1180 * lawScale,
          1140 * lawScale,
          0.38,
          0.001,
          base * 0.18,
          0,
        );
        this.setScratchToneFilter(1, 'bandpass', 1320 * lawScale, 1080 * lawScale, 6.5);
        this.setScratchTone(
          2,
          'triangle',
          2840 * lawScale,
          2720 * lawScale,
          0.28,
          0.001,
          base * 0.14,
          0,
        );
        this.setScratchToneFilter(2, 'highpass', 1800, undefined, 3.0);
        this.setScratchTone(
          3,
          'sawtooth',
          65.4 * lawScale,
          undefined,
          0.62,
          0.035,
          base * 0.24,
          0.018,
          0.16,
        );
        this.setScratchToneFilter(3, 'lowpass', 480 * lawScale, 170 * lawScale, 2.0);
        this.setScratchTone(
          4,
          'sawtooth',
          98.1 * lawScale,
          undefined,
          0.6,
          0.04,
          base * 0.2,
          0.018,
          0.14,
        );
        this.setScratchToneFilter(4, 'lowpass', 560 * lawScale, 200 * lawScale, 1.9);
        this.setScratchTone(
          5,
          'triangle',
          130.8 * lawScale,
          undefined,
          0.56,
          0.045,
          base * 0.16,
          0.022,
          0.12,
        );
        this.setScratchToneFilter(5, 'lowpass', 680 * lawScale, 240 * lawScale, 1.6);
        this.setScratchNoise(0, 'white', 0.055, 0.001, base * 0.22, 'bandpass', 3200, 1400, 3.0, 0);
        this.setScratchNoise(1, 'pink', 0.44, 0.012, base * 0.18, 'lowpass', 340, 120, 1.1, 0.01);
        return this.renderVoice(this.tonesViews[6], this.noisesViews[2], slot);
      }

      case 'summon': {
        this.setScratchTone(0, 'triangle', 520, 340, 0.14, 0.004, base * 0.55);
        return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
      }

      default: {
        this.preparedSlotScratch.preemptCandidate = null;
        this.preparedSlotScratch.preemptCandidateGeneration = 0;
        return false;
      }
    }
  }

  playTideChime(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('tide_chime', 0, 2, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-9);
    this.setScratchTone(0, 'sine', 440, undefined, 0.38, 0.01, base * 0.7);
    this.setScratchTone(1, 'sine', 660, undefined, 0.38, 0.01, base * 0.45);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
  }

  playUpgradeSelect(opts?: PlayUpgradeSelectOptions): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const isLegacyCall = opts === undefined || opts === null || typeof opts !== 'object';
    const slot = this.prepareVoiceSlot('upgrade_select', 0, isLegacyCall ? 2 : 3, true);
    if (!slot) {
      return false;
    }

    if (isLegacyCall) {
      const base = dbToGain(-8);
      this.setScratchTone(0, 'triangle', 520, 780, 0.09, 0.001, base * 0.85);
      return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
    }

    const pitch = this.nextPitchFactor();
    const isFieldTuning = opts.draftKind === 'field_tuning' || opts.category === '野战整备';
    if (isFieldTuning) {
      // Industrial pneumatic torque-wrench seat + crisp latch-pin snap (84ms total)
      this.setScratchTone(0, 'triangle', 320 * pitch, 480 * pitch, 0.072, 0.001, 0.21, 0);
      this.setScratchToneFilter(0, 'bandpass', 950 * pitch, 1450 * pitch, 2.2);
      this.setScratchTone(1, 'square', 1180 * pitch, 880 * pitch, 0.058, 0.001, 0.12, 0.026);
      this.setScratchToneFilter(1, 'bandpass', 1900 * pitch, 1400 * pitch, 3.4);
      this.setScratchNoise(
        0,
        'white',
        0.068,
        0.001,
        0.13,
        'bandpass',
        2900 * pitch,
        1500 * pitch,
        2.6,
        0,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    const rarity: CardAudioRarity =
      opts.rarity === 'relic' ? 'relic' : opts.rarity === 'rare' ? 'rare' : 'common';

    // Subtle category timbre tint without overriding rarity hierarchy
    let bodyPitchMult = 1.0;
    let transientFilterHz = 2600;
    let ringQ = 2.2;
    let subGainBonus = 0;
    let transientGainBonus = 0;
    let ringGainBonus = 0;
    let durBonusSec = 0;
    switch (opts.category) {
      case '炮体改造':
        bodyPitchMult = 0.88;
        transientFilterHz = 2100;
        subGainBonus = 0.025;
        break;
      case '弹道附加':
        bodyPitchMult = 1.06;
        transientFilterHz = 3600;
        transientGainBonus = 0.035;
        break;
      case '生存':
        transientFilterHz = 2500;
        ringQ = 4.6;
        ringGainBonus = 0.025;
        break;
      case '潮汐':
        bodyPitchMult = 0.84;
        transientFilterHz = 1850;
        ringQ = 2.6;
        subGainBonus = 0.045;
        durBonusSec = 0.02;
        break;
      default:
        break;
    }

    if (rarity === 'relic') {
      // Sovereign seal thump + shimmering D-major / fifth brass-bell chord (4 tones + 1 noise, headroom < 0.80)
      this.setScratchTone(
        0,
        'sine',
        146.83 * bodyPitchMult * pitch,
        73.42 * bodyPitchMult * pitch,
        0.26 + durBonusSec,
        0.002,
        0.21 + subGainBonus,
        0,
      );
      this.setScratchTone(
        1,
        'sawtooth',
        293.66 * pitch,
        undefined,
        0.42 + durBonusSec,
        0.016,
        0.15,
        0.016,
        0.07,
      );
      this.setScratchToneFilter(
        1,
        'lowpass',
        620 * pitch,
        950 * pitch,
        2.0,
        2100 * pitch,
        0.35,
      );
      this.setScratchTone(
        2,
        'triangle',
        440 * pitch,
        587.33 * pitch,
        0.41 + durBonusSec,
        0.012,
        0.135 + ringGainBonus,
        0.048,
        0.05,
      );
      this.setScratchToneFilter(2, 'bandpass', 1350 * pitch, 2350 * pitch, ringQ + 0.4);
      this.setScratchTone(
        3,
        'sine',
        1174.66 * pitch,
        1760 * pitch,
        0.42 + durBonusSec,
        0.014,
        0.11,
        0.088,
        0.04,
      );
      this.setScratchToneFilter(3, 'highpass', 1400 * pitch, undefined, 1.6);
      this.setScratchNoise(
        0,
        'white',
        0.052,
        0.001,
        0.1 + transientGainBonus,
        'bandpass',
        (transientFilterHz + 500) * pitch,
        1200 * pitch,
        2.6,
        0,
      );
      return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
    }

    if (rarity === 'rare') {
      // Richer resonant metallic triad shimmer + tighter bright transient
      this.setScratchTone(
        0,
        'triangle',
        293.66 * bodyPitchMult * pitch,
        undefined,
        0.24 + durBonusSec,
        0.002,
        0.2 + subGainBonus,
        0,
        0.02,
      );
      this.setScratchToneFilter(0, 'lowpass', 1650 * pitch, 2600 * pitch, 1.7);
      this.setScratchTone(
        1,
        'triangle',
        369.99 * pitch,
        440 * pitch,
        0.25 + durBonusSec,
        0.004,
        0.14 + ringGainBonus,
        0.024,
      );
      this.setScratchToneFilter(1, 'bandpass', 1400 * pitch, 2400 * pitch, ringQ + 0.6);
      this.setScratchTone(
        2,
        'sine',
        880 * pitch,
        1174.66 * pitch,
        0.26 + durBonusSec,
        0.006,
        0.125,
        0.052,
      );
      this.setScratchToneFilter(2, 'highpass', 1200 * pitch, undefined, 1.8);
      this.setScratchNoise(
        0,
        'white',
        0.032,
        0.001,
        0.11 + transientGainBonus,
        'bandpass',
        (transientFilterHz + 650) * pitch,
        1800 * pitch,
        3.2,
        0,
      );
      return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
    }

    // Common rule card: decisive card snap + warm rising fifth confirmation (D4 -> A4 / A4 -> D5)
    this.setScratchTone(
      0,
      'triangle',
      293.66 * bodyPitchMult * pitch,
      440 * bodyPitchMult * pitch,
      0.155 + durBonusSec,
      0.002,
      0.22 + subGainBonus,
      0,
    );
    this.setScratchToneFilter(0, 'lowpass', 1450 * pitch, 2200 * pitch, 1.4);
    this.setScratchTone(
      1,
      'sine',
      440 * pitch,
      587.33 * pitch,
      0.165 + durBonusSec,
      0.004,
      0.145 + ringGainBonus,
      0.032,
    );
    this.setScratchToneFilter(1, 'bandpass', 1200 * pitch, 1750 * pitch, ringQ);
    this.setScratchNoise(
      0,
      'white',
      0.036,
      0.001,
      0.105 + transientGainBonus,
      'highpass',
      transientFilterHz * pitch,
      undefined,
      1.4,
      0,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playCardDeal(opts?: PlayCardDealOptions): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('ui:card_deal', CARD_DEAL_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const safeOpts = opts !== null && typeof opts === 'object' ? opts : undefined;
    const draftKind = safeOpts?.draftKind === 'field_tuning' ? 'field_tuning' : 'rule_card';
    if (draftKind === 'field_tuning') {
      // Crisp pneumatic tray slide + 2 short staggered mechanical rail ticks
      this.setScratchTone(0, 'triangle', 620 * pitch, 460 * pitch, 0.036, 0.001, 0.13, 0.022);
      this.setScratchToneFilter(0, 'bandpass', 1200 * pitch, 850 * pitch, 2.4);
      this.setScratchTone(1, 'triangle', 840 * pitch, 980 * pitch, 0.045, 0.001, 0.15, 0.072);
      this.setScratchToneFilter(1, 'bandpass', 1650 * pitch, 1950 * pitch, 2.6);
      this.setScratchNoise(
        0,
        'white',
        0.14,
        0.008,
        0.11,
        'bandpass',
        920 * pitch,
        2650 * pitch,
        2.2,
        0,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    const choiceCount = sanitizeCardChoiceCount(safeOpts?.choiceCount);
    const highestRarity: CardAudioRarity =
      safeOpts?.highestRarity === 'relic'
        ? 'relic'
        : safeOpts?.highestRarity === 'rare'
          ? 'rare'
          : 'common';
    const countScale = (choiceCount - 1) / 3;
    const pingStepSec = 0.042 + (1 - countScale) * 0.008;
    const hasThirdPing = choiceCount >= 3;
    const countLiftHz = countScale * 28;
    const rarityBright = highestRarity === 'rare' ? 1.12 : 1.0;

    // Staggered tactile card-fan pings (2..3 pings scaled with choiceCount)
    // Relic stays in true D-major (D5/F#5/A5) to align harmonically with the D6->A6 shimmer tail
    const p0Hz = (highestRarity === 'relic' ? 587.33 : 540 + countLiftHz) * rarityBright * pitch;
    const p1Hz = (highestRarity === 'relic' ? 739.99 : 660 + countLiftHz) * rarityBright * pitch;
    const p2Hz = (highestRarity === 'relic' ? 880 : 790 + countLiftHz) * rarityBright * pitch;
    const pingFilterStart =
      (highestRarity === 'relic' ? 2300 : highestRarity === 'rare' ? 2100 : 1550) * pitch;
    const pingFilterEnd =
      (highestRarity === 'relic' ? 1680 : highestRarity === 'rare' ? 1550 : 1120) * pitch;

    this.setScratchTone(0, 'triangle', p0Hz, p0Hz * 1.08, 0.052, 0.001, 0.125, 0);
    this.setScratchToneFilter(0, 'bandpass', pingFilterStart, pingFilterEnd, 2.0);
    this.setScratchTone(1, 'triangle', p1Hz, p1Hz * 1.08, 0.052, 0.001, 0.135, pingStepSec);
    this.setScratchToneFilter(1, 'bandpass', pingFilterStart * 1.1, pingFilterEnd * 1.1, 2.0);
    if (hasThirdPing) {
      this.setScratchTone(2, 'triangle', p2Hz, p2Hz * 1.08, 0.056, 0.001, 0.145, pingStepSec * 2);
      this.setScratchToneFilter(2, 'bandpass', pingFilterStart * 1.2, pingFilterEnd * 1.2, 2.1);
    }

    // Soft paper/metal air-fan brush scaling with choiceCount
    this.setScratchNoise(
      0,
      'white',
      0.115 + countScale * 0.055,
      0.006,
      0.095,
      'bandpass',
      (highestRarity === 'rare' ? 2150 : 1850) * pitch,
      (highestRarity === 'rare' ? 3750 : 3200) * pitch,
      1.6,
      0,
    );

    const lastPingOffset = hasThirdPing ? pingStepSec * 2 : pingStepSec;
    if (highestRarity === 'relic') {
      // Shimmering high crystalline/brass overtone tail
      const shimmerIdx: 2 | 3 = hasThirdPing ? 3 : 2;
      this.setScratchTone(
        shimmerIdx,
        'sine',
        1174.66 * pitch,
        1760 * pitch,
        0.34,
        0.014,
        0.145,
        lastPingOffset + 0.022,
        0.05,
      );
      this.setScratchToneFilter(shimmerIdx, 'bandpass', 1800 * pitch, 3100 * pitch, 2.2);
      this.setScratchNoise(
        1,
        'pink',
        0.24,
        0.018,
        0.075,
        'bandpass',
        2400 * pitch,
        4200 * pitch,
        2.6,
        0.03,
      );
      return this.renderVoice(
        hasThirdPing ? this.tonesViews[4] : this.tonesViews[3],
        this.noisesViews[2],
        slot,
      );
    }

    if (highestRarity === 'rare') {
      // Brighter upper harmonic glint for rare draft offer
      const shimmerIdx: 2 | 3 = hasThirdPing ? 3 : 2;
      this.setScratchTone(
        shimmerIdx,
        'sine',
        1760 * pitch,
        2217 * pitch,
        0.16,
        0.008,
        0.105,
        lastPingOffset + 0.018,
      );
      this.setScratchToneFilter(shimmerIdx, 'highpass', 1350 * pitch, undefined, 1.8);
      return this.renderVoice(
        hasThirdPing ? this.tonesViews[4] : this.tonesViews[3],
        this.noisesViews[1],
        slot,
      );
    }

    return this.renderVoice(
      hasThirdPing ? this.tonesViews[3] : this.tonesViews[2],
      this.noisesViews[1],
      slot,
    );
  }

  playCardHover(index?: number, rarity?: CardAudioRarity): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('ui:card_hover', CARD_HOVER_THROTTLE_MS, 1, true);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const idx = sanitizeCardHoverIndex(index);
    // Tight micro-detune (+-0.8%) preserves strict monotonic index ascent (step +4.5%) across consecutive draws
    const microDetune = 1 + (pitch - 1) * 0.16;
    const indexPitch = (1 + idx * 0.045) * microDetune;

    // Low-fatigue metallic detent (32ms, peakGain 0.072)
    this.setScratchTone(0, 'triangle', 940 * indexPitch, 1180 * indexPitch, 0.032, 0.001, 0.072, 0);
    this.setScratchToneFilter(0, 'bandpass', 1550 * indexPitch, 1850 * indexPitch, 2.6);

    if (rarity === 'relic') {
      // Delicate high crystalline shimmer (total span 46ms <= 48ms, combined peak 0.128 <= 0.14)
      this.setScratchTone(
        1,
        'sine',
        2349.3 * indexPitch,
        2637 * indexPitch,
        0.04,
        0.002,
        0.056,
        0.006,
      );
      this.setScratchToneFilter(1, 'highpass', 1800 * indexPitch, undefined, 2.0);
      return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
    }

    if (rarity === 'rare') {
      // Soft metallic harmonic glint (total span 44ms <= 48ms, combined peak 0.114 <= 0.14)
      this.setScratchTone(
        1,
        'sine',
        1880 * indexPitch,
        2120 * indexPitch,
        0.038,
        0.002,
        0.042,
        0.006,
      );
      this.setScratchToneFilter(1, 'highpass', 1500 * indexPitch, undefined, 1.8);
      return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
    }

    return this.renderVoice(this.tonesViews[1], this.noisesViews[0], slot);
  }

  playArmoryAction(action: ArmoryAudioAction): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }
    if (!isArmoryAudioAction(action)) {
      return false;
    }

    const slot = this.prepareVoiceSlot('ui:armory', ARMORY_ACTION_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    switch (action) {
      case 'open': {
        // Heavy blast-door slide opening (ascending filter + hydraulic rail + latch release)
        this.setScratchTone(0, 'sawtooth', 92 * pitch, 148 * pitch, 0.19, 0.015, 0.14, 0);
        this.setScratchToneFilter(0, 'lowpass', 280 * pitch, 880 * pitch, 1.9);
        this.setScratchTone(1, 'triangle', 640 * pitch, 920 * pitch, 0.055, 0.002, 0.11, 0.025);
        this.setScratchToneFilter(1, 'bandpass', 1350 * pitch, 1850 * pitch, 2.5);
        this.setScratchNoise(
          0,
          'pink',
          0.21,
          0.012,
          0.19,
          'bandpass',
          260 * pitch,
          1180 * pitch,
          1.8,
          0,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'close': {
        // Heavy blast-door slide closing (descending lowpass settle + damped bolt thud)
        this.setScratchTone(0, 'sawtooth', 142 * pitch, 78 * pitch, 0.18, 0.006, 0.15, 0);
        this.setScratchToneFilter(0, 'lowpass', 820 * pitch, 210 * pitch, 1.8);
        this.setScratchTone(1, 'sine', 115 * pitch, 54 * pitch, 0.095, 0.002, 0.19, 0.095);
        this.setScratchNoise(
          0,
          'pink',
          0.19,
          0.006,
          0.18,
          'lowpass',
          1250 * pitch,
          220 * pitch,
          1.5,
          0,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'equip': {
        // Weighty mechanical breech-lock clack (low housing seat + metallic bolt snap)
        this.setScratchTone(0, 'sine', 175 * pitch, 84 * pitch, 0.115, 0.001, 0.24, 0);
        this.setScratchTone(1, 'triangle', 760 * pitch, 1120 * pitch, 0.068, 0.001, 0.16, 0.022);
        this.setScratchToneFilter(1, 'bandpass', 1600 * pitch, 2150 * pitch, 3.0);
        this.setScratchNoise(
          0,
          'white',
          0.044,
          0.001,
          0.15,
          'bandpass',
          3200 * pitch,
          1650 * pitch,
          2.8,
          0.02,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'unlock_card': {
        // Forged vault unlock thump + ascending metallic triad + steel release clink
        this.setScratchTone(0, 'sine', 146.83 * pitch, 73.42 * pitch, 0.14, 0.002, 0.18, 0);
        this.setScratchTone(1, 'triangle', 440 * pitch, undefined, 0.17, 0.003, 0.145, 0.02);
        this.setScratchToneFilter(1, 'bandpass', 1200 * pitch, 1700 * pitch, 2.2);
        this.setScratchTone(2, 'triangle', 554.37 * pitch, undefined, 0.18, 0.003, 0.145, 0.068);
        this.setScratchToneFilter(2, 'bandpass', 1500 * pitch, 2100 * pitch, 2.2);
        this.setScratchTone(3, 'sine', 659.25 * pitch, 880 * pitch, 0.24, 0.005, 0.14, 0.116);
        this.setScratchToneFilter(3, 'highpass', 1100 * pitch, undefined, 1.5);
        this.setScratchNoise(
          0,
          'white',
          0.042,
          0.001,
          0.1,
          'bandpass',
          2900 * pitch,
          1700 * pitch,
          3.4,
          0,
        );
        return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
      }

      case 'unlock_bonus': {
        // Hydraulic calibration step-up + chime confirmation
        this.setScratchTone(0, 'sawtooth', 240 * pitch, 520 * pitch, 0.135, 0.006, 0.14, 0);
        this.setScratchToneFilter(0, 'lowpass', 760 * pitch, 1950 * pitch, 2.1);
        this.setScratchTone(1, 'sine', 783.99 * pitch, 1046.5 * pitch, 0.21, 0.004, 0.165, 0.082);
        this.setScratchToneFilter(1, 'bandpass', 1600 * pitch, 2200 * pitch, 2.0);
        this.setScratchTone(2, 'sine', 1568 * pitch, undefined, 0.17, 0.005, 0.085, 0.088);
        this.setScratchNoise(
          0,
          'white',
          0.125,
          0.006,
          0.12,
          'bandpass',
          1100 * pitch,
          2850 * pitch,
          2.4,
          0,
        );
        return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
      }

      case 'reject': {
        // Dull double-tap mechanical lockout thud (low descending damped square + triangle)
        this.setScratchTone(0, 'square', 195 * pitch, 142 * pitch, 0.068, 0.002, 0.17, 0);
        this.setScratchToneFilter(0, 'lowpass', 560 * pitch, 260 * pitch, 1.6);
        this.setScratchTone(1, 'triangle', 158 * pitch, 108 * pitch, 0.095, 0.002, 0.21, 0.074);
        this.setScratchToneFilter(1, 'lowpass', 460 * pitch, 190 * pitch, 1.5);
        this.setScratchNoise(
          0,
          'pink',
          0.036,
          0.001,
          0.09,
          'lowpass',
          680 * pitch,
          260 * pitch,
          1.2,
          0,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'arm_restart': {
        // Cautious double-pulse safety switch click
        this.setScratchTone(0, 'triangle', 680 * pitch, 590 * pitch, 0.044, 0.001, 0.15, 0);
        this.setScratchToneFilter(0, 'bandpass', 1350 * pitch, 1150 * pitch, 3.0);
        this.setScratchTone(1, 'triangle', 860 * pitch, 940 * pitch, 0.052, 0.001, 0.165, 0.072);
        this.setScratchToneFilter(1, 'bandpass', 1750 * pitch, 1950 * pitch, 3.2);
        this.setScratchNoise(
          0,
          'white',
          0.022,
          0.001,
          0.095,
          'highpass',
          2400 * pitch,
          undefined,
          1.8,
          0,
        );
        this.setScratchNoise(
          1,
          'white',
          0.024,
          0.001,
          0.105,
          'highpass',
          2800 * pitch,
          undefined,
          1.8,
          0.072,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[2], slot);
      }

      case 'showcase_open': {
        // Crisp bright ascending range-shutter click
        this.setScratchTone(0, 'triangle', 880 * pitch, 1280 * pitch, 0.052, 0.001, 0.14, 0);
        this.setScratchToneFilter(0, 'bandpass', 1700 * pitch, 2550 * pitch, 2.6);
        this.setScratchTone(1, 'sine', 1760 * pitch, 2093 * pitch, 0.064, 0.002, 0.09, 0.018);
        this.setScratchToneFilter(1, 'highpass', 1400 * pitch, undefined, 1.5);
        this.setScratchNoise(
          0,
          'white',
          0.055,
          0.001,
          0.11,
          'highpass',
          2600 * pitch,
          3600 * pitch,
          1.6,
          0,
        );
        return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
      }

      case 'showcase_close': {
        // Crisp damped descending range-shutter click
        this.setScratchTone(0, 'triangle', 780 * pitch, 460 * pitch, 0.056, 0.001, 0.14, 0);
        this.setScratchToneFilter(0, 'lowpass', 1650 * pitch, 680 * pitch, 2.0);
        this.setScratchNoise(
          0,
          'white',
          0.046,
          0.001,
          0.1,
          'bandpass',
          2100 * pitch,
          950 * pitch,
          2.4,
          0,
        );
        return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
      }
    }
  }

  playRunEnd(outcome: RunEndAudioOutcome): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }
    if (outcome !== 'victory' && outcome !== 'defeat') {
      return false;
    }
    if (outcome === 'victory' && this.isBossClimaxActive()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('run_end', RUN_END_THROTTLE_MS, 4, true);
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    // Gentle musical pitch variance (+-1.25%) keeps D-major resolution & minor drop richly in tune
    const detune = 1 + (pitch - 1) * 0.25;

    if (outcome === 'victory') {
      // Triumphant staggered D-major brass fanfare (D3 foundation -> F#4 -> A4 -> D5, 560ms, headroom < 0.78)
      this.setScratchTone(0, 'sawtooth', 146.83 * detune, undefined, 0.56, 0.022, 0.21, 0, 0.14);
      this.setScratchToneFilter(
        0,
        'lowpass',
        380 * detune,
        680 * detune,
        1.7,
        1480 * detune,
        0.35,
      );
      this.setScratchTone(
        1,
        'triangle',
        369.99 * detune,
        undefined,
        0.515,
        0.018,
        0.16,
        0.045,
        0.12,
      );
      this.setScratchToneFilter(1, 'lowpass', 1450 * detune, 2200 * detune, 1.4);
      this.setScratchTone(2, 'triangle', 440 * detune, undefined, 0.47, 0.016, 0.16, 0.09, 0.1);
      this.setScratchToneFilter(2, 'bandpass', 1550 * detune, 2400 * detune, 1.8);
      this.setScratchTone(
        3,
        'sine',
        587.33 * detune,
        undefined,
        0.425,
        0.018,
        0.16,
        0.135,
        0.09,
      );
      this.setScratchToneFilter(3, 'highpass', 520 * detune, undefined, 1.2);
      this.setScratchNoise(
        0,
        'white',
        0.24,
        0.02,
        0.06,
        'bandpass',
        3400 * detune,
        2100 * detune,
        2.2,
        0.12,
      );
      return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
    }

    // Somber furnace power-down / depressurization (sub-bass drop + muted minor third drop + dying steam hiss, 520ms, headroom < 0.72)
    this.setScratchTone(0, 'sine', 110 * detune, 46.25 * detune, 0.52, 0.012, 0.24, 0, 0.04);
    this.setScratchTone(1, 'triangle', 220 * detune, 185 * detune, 0.26, 0.012, 0.15, 0);
    this.setScratchToneFilter(1, 'lowpass', 640 * detune, 280 * detune, 1.4);
    this.setScratchTone(
      2,
      'triangle',
      174.61 * detune,
      146.83 * detune,
      0.385,
      0.016,
      0.15,
      0.135,
    );
    this.setScratchToneFilter(2, 'lowpass', 520 * detune, 190 * detune, 1.5);
    this.setScratchNoise(
      0,
      'pink',
      0.48,
      0.024,
      0.14,
      'lowpass',
      1450 * detune,
      180 * detune,
      1.1,
      0.02,
    );
    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playMixPreviewCue(kind: MixPreviewCueKind, level?: number): boolean {
    this.nextVoicePan = 0;
    if (
      kind !== 'master' &&
      kind !== 'music' &&
      kind !== 'spatial_left' &&
      kind !== 'spatial_right'
    ) {
      return false;
    }

    const resolvedLevel = level === undefined ? (kind === 'music' ? this.musicVolume : 1) : level;
    if (
      typeof resolvedLevel !== 'number' ||
      !Number.isFinite(resolvedLevel) ||
      resolvedLevel <= 0
    ) {
      return false;
    }

    if (kind === 'music' && !this.musicEnabled) {
      return false;
    }

    if (!this.canSynthesize()) {
      if (
        !this.disposed &&
        !this.currentSettings.muted &&
        this.currentSettings.masterVolume > 0 &&
        this.ctx !== null &&
        (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') &&
        this.resumeInFlightToken !== 0 &&
        this.resumeInFlightToken === this.unlockAttemptToken
      ) {
        this.pendingPreviewKind = kind;
        this.pendingPreviewLevel = resolvedLevel;
        this.pendingPreviewToken = this.resumeInFlightToken;
      }
      return false;
    }

    this.clearPendingMixPreviewCue();

    if (kind === 'spatial_left') {
      this.setNextVoicePan(-MIX_PREVIEW_SPATIAL_PAN);
    } else if (kind === 'spatial_right') {
      this.setNextVoicePan(MIX_PREVIEW_SPATIAL_PAN);
    }

    const slot = this.prepareVoiceSlot('ui:mix_preview', MIX_PREVIEW_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    let onsetDelaySec = 0;
    if (
      this.lastMasterRampEndTime > slot.nowSec &&
      this.lastMasterRampEndGain > this.lastMasterRampStartGain &&
      this.lastMasterRampStartGain < this.lastMasterRampEndGain * 0.5
    ) {
      const remainingRamp = this.lastMasterRampEndTime - slot.nowSec;
      onsetDelaySec = remainingRamp > MUTE_RAMP_SEC ? MUTE_RAMP_SEC : remainingRamp;
    }

    const clampedLevel = clamp01(resolvedLevel);
    const gainScale = 0.25 + 0.75 * clampedLevel;

    if (kind === 'master') {
      this.setScratchTone(
        0,
        'triangle',
        440,
        undefined,
        0.085,
        0.003,
        0.068 * gainScale,
        onsetDelaySec,
      );
      this.setScratchTone(
        1,
        'sine',
        659.25,
        undefined,
        0.08,
        0.003,
        0.048 * gainScale,
        onsetDelaySec + 0.008,
      );
    } else if (kind === 'music') {
      this.setScratchTone(
        0,
        'sine',
        587.33,
        undefined,
        0.135,
        0.004,
        0.076 * gainScale,
        onsetDelaySec,
      );
      this.setScratchTone(
        1,
        'sine',
        880,
        undefined,
        0.125,
        0.004,
        0.052 * gainScale,
        onsetDelaySec + 0.012,
      );
    } else {
      this.setScratchTone(
        0,
        'sine',
        739.99,
        undefined,
        0.115,
        0.003,
        0.072 * gainScale,
        onsetDelaySec,
      );
      this.setScratchTone(
        1,
        'triangle',
        880,
        undefined,
        0.105,
        0.003,
        0.048 * gainScale,
        onsetDelaySec + 0.01,
      );
    }

    return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
  }

  playBunkerCriticalAlert(hpRatio = 0.25): boolean {
    this.nextVoicePan = 0;
    if (
      typeof hpRatio !== 'number' ||
      !Number.isFinite(hpRatio) ||
      hpRatio <= 0 ||
      hpRatio > BUNKER_CRITICAL_HP_THRESHOLD
    ) {
      return false;
    }

    if (!this.canSynthesize()) {
      return false;
    }

    const tier: 1 | 2 = hpRatio <= BUNKER_LAST_STAND_HP_THRESHOLD ? 2 : 1;
    const nowMs = this.getSafeCurrentTime() * 1000;
    const prevMs = this.lastPlayedMs.get('bunker:critical_alert');
    const isEscalation =
      tier === 2 &&
      this.lastBunkerAlertTier === 1 &&
      prevMs !== undefined &&
      nowMs >= prevMs &&
      nowMs - prevMs < BUNKER_CRITICAL_ALERT_THROTTLE_MS;
    const effectiveThrottleMs = isEscalation ? 0 : BUNKER_CRITICAL_ALERT_THROTTLE_MS;
    const slot = this.prepareVoiceSlot(
      'bunker:critical_alert',
      effectiveThrottleMs,
      3,
      true,
    );
    if (!slot) {
      return false;
    }
    const slotNowMs = slot.nowMs;

    let played: boolean;
    if (tier === 2) {
      // Crimson Last-Stand: tight sub thump + urgent rising double klaxon pulse
      this.setScratchTone(0, 'sine', 92, 44, 0.13, 0.002, 0.115, 0);
      this.setScratchTone(1, 'triangle', 370, 349.23, 0.095, 0.003, 0.082, 0.008);
      this.setScratchToneFilter(1, 'lowpass', 1180, 640, 1.4);
      this.setScratchTone(2, 'triangle', 440, 370, 0.11, 0.003, 0.088, 0.125);
      this.setScratchToneFilter(2, 'lowpass', 1320, 700, 1.5);
      played = this.renderVoice(this.tonesViews[3], this.noisesViews[0], slot);
    } else {
      // Amber Critical: warm sub pulse + filtered warning tone
      this.setScratchTone(0, 'sine', 84, 42, 0.15, 0.003, 0.095, 0);
      this.setScratchTone(1, 'triangle', 330, 293.66, 0.13, 0.004, 0.068, 0.012);
      this.setScratchToneFilter(1, 'lowpass', 920, 520, 1.2);
      played = this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
    }
    if (played) {
      this.lastPlayedMs.set('bunker:critical_alert', slotNowMs);
      this.lastBunkerAlertTier = tier;
    }
    return played;
  }

  playThrottleChange(tier: number, prevTier?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const clampedTier = sanitizeThrottleTier(tier, 0);
    const clampedPrevTier =
      prevTier !== undefined ? sanitizeThrottleTier(prevTier, clampedTier) : clampedTier;

    const slot = this.prepareVoiceSlot('throttle_change', THROTTLE_CHANGE_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    const baseHz = THROTTLE_TIER_PITCH_HZ[clampedTier];
    const endHz =
      clampedTier > clampedPrevTier
        ? baseHz * 1.12
        : clampedTier < clampedPrevTier
          ? baseHz * 0.9
          : undefined;

    // Crisp pitch-stepped industrial resonant body (48ms)
    this.setScratchTone(0, 'triangle', baseHz, endHz, 0.048, 0.002, 0.13);
    // Tactile high-passed steel ratchet click transient (22ms)
    this.setScratchNoise(
      0,
      'white',
      0.022,
      0.001,
      0.08,
      'highpass',
      2400 + clampedTier * 300,
      undefined,
      1.5,
    );
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playRedlineEnter(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('redline_enter', REDLINE_ENTER_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    // Warm rising turbine hum fundamental (240Hz -> 440Hz triangle, 210ms, resonant lowpass swell)
    this.setScratchTone(0, 'triangle', 240, 440, 0.21, 0.015, 0.082);
    this.setScratchToneFilter(0, 'lowpass', 750, 2100, 2.0);
    // Exact fifth harmonic rising glide (360Hz -> 660Hz sine, 210ms)
    this.setScratchTone(1, 'sine', 360, 660, 0.21, 0.02, 0.056);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
  }

  playRedlineWarnPulse(heatRatio?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const hasHeatRatio = heatRatio !== undefined && Number.isFinite(heatRatio);
    const urgency = hasHeatRatio ? clamp01((heatRatio - 0.9) / 0.1) : 0;
    const throttleMs = hasHeatRatio
      ? Math.round(520 - urgency * 240)
      : REDLINE_WARN_COOLDOWN_MS;
    const pitchScale = hasHeatRatio ? 1 + urgency * 0.42 : 1;
    const secondTickOffsetSec = hasHeatRatio ? 0.058 - urgency * 0.018 : 0.058;

    const slot = this.prepareVoiceSlot('redline_warn_pulse', throttleMs, 2, true);
    if (!slot) {
      return false;
    }

    // Tight metallic tick 1: crisp rising thermal chirp (1180Hz -> 1420Hz scaled by urgency, 36ms)
    this.setScratchTone(0, 'triangle', 1180 * pitchScale, 1420 * pitchScale, 0.036, 0.002, 0.052, 0);
    this.setScratchToneFilter(0, 'bandpass', 1650 * pitchScale, undefined, 2.6);
    // Tight metallic tick 2 (+58ms -> +40ms): stepped-up imminent-overheat chirp (1360Hz -> 1680Hz scaled by urgency, 42ms)
    this.setScratchTone(
      1,
      'triangle',
      1360 * pitchScale,
      1680 * pitchScale,
      0.042,
      0.002,
      0.062,
      secondTickOffsetSec,
    );
    this.setScratchToneFilter(1, 'bandpass', 1950 * pitchScale, undefined, 2.8);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
  }

  playThermalBrinkTick(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'thermal_brink_tick',
      THERMAL_BRINK_TICK_COOLDOWN_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    // Subtle crisp metallic thermal pressure tick on Overheat Brink rising edge (35ms, peakGain <= 0.12, zero-GC)
    this.setScratchTone(0, 'triangle', 1520, 1880, 0.035, 0.002, 0.068);
    this.setScratchToneFilter(0, 'bandpass', 2100, undefined, 2.8);
    this.setScratchNoise(0, 'white', 0.018, 0.001, 0.032, 'bandpass', 3200, 2200, 3.0);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playChamberReadyClick(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'ui:chamber_ready',
      CHAMBER_READY_CLICK_COOLDOWN_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    // Subtle, ultra-crisp metallic bolt-seat click (~22ms, combined peakGain <= 0.085, zero-GC)
    this.setScratchTone(0, 'triangle', 2420, 1860, 0.022, 0.001, 0.048);
    this.setScratchToneFilter(0, 'bandpass', 2600, undefined, 3.6);
    this.setScratchNoise(0, 'white', 0.014, 0.001, 0.032, 'highpass', 4200, 2800, 2.2);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playHeatVent(isKillVent = false): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('heat_vent', HEAT_VENT_COOLDOWN_MS, 2, true);
    if (!slot) {
      return false;
    }

    if (isKillVent) {
      // Brighter metallic relief valve pop for kill-vent heat refund (32ms)
      this.setScratchTone(0, 'triangle', 2480, 1480, 0.032, 0.001, 0.026);
      // Brisk pneumatic steam-release hiss (bandpass 3600Hz -> 1650Hz, Q = 2.4, 88ms)
      this.setScratchNoise(0, 'white', 0.088, 0.003, 0.062, 'bandpass', 3600, 1650, 2.4);
      return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
    }

    // Subtle metallic relief valve tick for active [Space] barrel cooling (24ms)
    this.setScratchTone(0, 'triangle', 1720, 1120, 0.024, 0.001, 0.017);
    // Gentle pneumatic steam-release hiss (bandpass 2800Hz -> 1350Hz, Q = 2.0, 72ms)
    this.setScratchNoise(0, 'white', 0.072, 0.004, 0.048, 'bandpass', 2800, 1350, 2.0);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playOverheatLockedClick(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'overheat_locked_click',
      OVERHEAT_LOCKED_CLICK_COOLDOWN_MS,
      1,
      true,
    );
    if (!slot) {
      return false;
    }

    // Crisp dry-fire jammed-breech metallic clack when clicking while overheated
    this.setScratchTone(0, 'square', 240, 135, 0.022, 0.001, 0.055);
    this.setScratchToneFilter(0, 'bandpass', 950, undefined, 2.2);
    this.setScratchNoise(0, 'white', 0.028, 0.001, 0.042, 'bandpass', 2400, 1400, 3.0);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playOverheatMisfireClick(): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'overheat_misfire',
      OVERHEAT_MISFIRE_COOLDOWN_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    // Hollow dry striker pin (triangle 340Hz -> 150Hz, 44ms)
    this.setScratchTone(0, 'triangle', 340, 150, 0.044, 0.001, 0.036);
    // Dull jammed bolt thud (sine 145Hz -> 76Hz, 50ms)
    this.setScratchTone(1, 'sine', 145, 76, 0.05, 0.002, 0.028);
    // Crisp dry firing-pin click (white noise bandpass 2600Hz -> 1200Hz, Q = 3.2, 22ms)
    this.setScratchNoise(0, 'white', 0.022, 0.001, 0.042, 'bandpass', 2600, 1200, 3.2);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playSpitterAcidSpit(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('spitter_spit', SPITTER_SPIT_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    // Brief descending liquid-ember triangle chirp (580Hz -> 240Hz, 75ms)
    this.setScratchTone(0, 'triangle', 580, 240, 0.075, 0.002, 0.065);
    // Pressurized bandpass-filtered noise hiss (1400Hz -> 520Hz, Q = 2.4, 90ms)
    this.setScratchNoise(0, 'white', 0.09, 0.002, 0.095, 'bandpass', 1400, 520, 2.4);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playSplitterRupture(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('splitter_rupture', SPLITTER_RUPTURE_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    // Short low-mid carapace pop (240Hz -> 130Hz triangle, 55ms)
    this.setScratchTone(0, 'triangle', 240, 130, 0.055, 0.002, 0.085);
    // Crisp high-passed spore crackle burst (1900Hz, 70ms)
    this.setScratchNoise(0, 'white', 0.07, 0.001, 0.075, 'highpass', 1900, undefined, 1.4);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playHeatHexBolt(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('heat_hex_bolt', HEAT_HEX_BOLT_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    // Scorching thermal zap (sawtooth 560Hz -> 210Hz through resonant lowpass 1850Hz -> 540Hz, 145ms)
    this.setScratchTone(0, 'sawtooth', 560, 210, 0.145, 0.002, 0.14);
    this.setScratchToneFilter(0, 'lowpass', 1850, 540, 1.8);
    // Scorching thermal plasma hiss (white noise bandpass 2800Hz -> 920Hz, Q = 2.4, 190ms)
    this.setScratchNoise(0, 'white', 0.19, 0.003, 0.16, 'bandpass', 2800, 920, 2.4);
    // Brief falling sear sizzle crackle (white noise highpass 3800Hz -> 2400Hz, +25ms, 75ms)
    this.setScratchNoise(1, 'white', 0.075, 0.001, 0.09, 'highpass', 3800, 2400, 1.6, 0.025);
    return this.renderVoice(this.tonesViews[1], this.noisesViews[2], slot);
  }

  playVolatileDetonate(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('volatile_detonate', VOLATILE_DETONATE_THROTTLE_MS, 3, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-6.5);
    // Punchy low thermal detonation thump (sine 155Hz -> 42Hz, 220ms)
    this.setScratchTone(0, 'sine', 155, 42, 0.22, 0.002, base * 0.72);
    // Crisp volatile snap crack (triangle 980Hz -> 240Hz, 70ms)
    this.setScratchTone(1, 'triangle', 980, 240, 0.07, 0.001, base * 0.42);
    // Volatile combustion burst (white noise bandpass 3200Hz -> 680Hz, Q = 1.8, 190ms)
    this.setScratchNoise(0, 'white', 0.19, 0.002, base * 0.56, 'bandpass', 3200, 680, 1.8);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playAsherEnrage(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot('asher_enrage', ASHER_ENRAGE_THROTTLE_MS, 2, true);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-7);
    // Rising heavy metallic furnace growl (sawtooth 88Hz -> 168Hz, lowpass 420Hz -> 980Hz, 280ms)
    this.setScratchTone(0, 'sawtooth', 88, 168, 0.28, 0.018, base * 0.46);
    this.setScratchToneFilter(0, 'lowpass', 420, 980, 2.2);
    // Rising sub-sine pressure swell (sine 72Hz -> 118Hz, 240ms)
    this.setScratchTone(1, 'sine', 72, 118, 0.24, 0.015, base * 0.42);
    // Pressurized pink-noise furnace draft surge (bandpass 450Hz -> 1350Hz, Q = 1.9, 260ms)
    this.setScratchNoise(0, 'pink', 0.26, 0.016, base * 0.48, 'bandpass', 450, 1350, 1.9);
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playFlareSkitterPounce(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'flare_skitter_pounce',
      FLARE_SKITTER_POUNCE_THROTTLE_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Nimble upward spring-coil leap chirp (390Hz -> 1180Hz triangle, bandpass 720 -> 1950Hz, 105ms)
    this.setScratchTone(0, 'triangle', 390 * pitch, 1180 * pitch, 0.105, 0.002, 0.145, 0);
    this.setScratchToneFilter(0, 'bandpass', 720 * pitch, 1950 * pitch, 2.2);
    // Sharp metallic-spring ignition glint (+12ms upward sawtooth 860Hz -> 1840Hz, 68ms)
    this.setScratchTone(1, 'sawtooth', 860 * pitch, 1840 * pitch, 0.068, 0.001, 0.088, 0.012);
    this.setScratchToneFilter(1, 'bandpass', 1450 * pitch, 2900 * pitch, 3.1);
    // High-tension volatile fuse sizzle (white noise upward bandpass 2400 -> 4600Hz, Q = 2.8, 105ms)
    this.setScratchNoise(
      0,
      'white',
      0.105,
      0.002,
      0.165,
      'bandpass',
      2400 * pitch,
      4600 * pitch,
      2.8,
      0,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playFlareSkitterDetonate(hasHeatSpike = true): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'flare_skitter_detonate',
      FLARE_SKITTER_DETONATE_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const withHeatSpike = Boolean(hasHeatSpike);

    // Tight pressurized ember pop (sine 235Hz -> 68Hz, 155ms)
    this.setScratchTone(0, 'sine', 235 * pitch, 68 * pitch, 0.155, 0.001, 0.25, 0);
    // Snappy flash-bang ignition crack (sawtooth 1580Hz -> 390Hz, bandpass 2250 -> 760Hz, 58ms)
    this.setScratchTone(1, 'sawtooth', 1580 * pitch, 390 * pitch, 0.058, 0.001, 0.185, 0);
    this.setScratchToneFilter(1, 'bandpass', 2250 * pitch, 760 * pitch, 2.1);
    if (withHeatSpike) {
      // Crisp high-mid heat-sting harmonic (+14ms triangle 1920Hz -> 1240Hz, resonant bandpass Q = 3.4)
      this.setScratchTone(2, 'triangle', 1920 * pitch, 1240 * pitch, 0.145, 0.002, 0.135, 0.014);
      this.setScratchToneFilter(2, 'bandpass', 2150 * pitch, 1420 * pitch, 3.4);
    }
    // Sharp flash-bang air-snap crack (white noise highpass 2900 -> 1650Hz, Q = 1.5, 65ms)
    this.setScratchNoise(
      0,
      'white',
      0.065,
      0.001,
      0.195,
      'highpass',
      2900 * pitch,
      1650 * pitch,
      1.5,
      0,
    );
    // Pressurized thermal hiss tail (+18ms white noise bandpass 4200 -> 1350Hz, Q = 2.3, ends at 230ms)
    this.setScratchNoise(
      1,
      'white',
      0.212,
      0.003,
      0.175,
      'bandpass',
      4200 * pitch,
      1350 * pitch,
      2.3,
      0.018,
    );
    return this.renderVoice(
      withHeatSpike ? this.tonesViews[3] : this.tonesViews[2],
      this.noisesViews[2],
      slot,
    );
  }

  playCinderBroodSplit(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'cinder_brood_split',
      CINDER_BROOD_SPLIT_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Heavy armored carapace collapse drop (sine 118Hz -> 38Hz, 215ms)
    this.setScratchTone(0, 'sine', 118 * pitch, 38 * pitch, 0.215, 0.002, 0.27, 0);
    // Crisp percussive chitinous shell fracture transient (sawtooth 1120Hz -> 290Hz, 52ms)
    this.setScratchTone(1, 'sawtooth', 1120 * pitch, 290 * pitch, 0.052, 0.001, 0.165, 0);
    this.setScratchToneFilter(1, 'bandpass', 1480 * pitch, 520 * pitch, 2.6);
    // Resonant low-mid organic sac rupture pulse #1 (+20ms triangle 310Hz -> 135Hz, Q = 3.0)
    this.setScratchTone(2, 'triangle', 310 * pitch, 135 * pitch, 0.165, 0.004, 0.16, 0.02);
    this.setScratchToneFilter(2, 'bandpass', 460 * pitch, 210 * pitch, 3.0);
    // Subtle 55ms staggered twin-sac echo pulse #2 (+75ms triangle 275Hz -> 118Hz, ends at 260ms)
    this.setScratchTone(3, 'triangle', 275 * pitch, 118 * pitch, 0.185, 0.004, 0.135, 0.075);
    this.setScratchToneFilter(3, 'bandpass', 410 * pitch, 185 * pitch, 3.2);
    // Brittle chitin shell crack burst (white noise bandpass 2150 -> 780Hz, Q = 2.2, 75ms)
    this.setScratchNoise(
      0,
      'white',
      0.075,
      0.001,
      0.185,
      'bandpass',
      2150 * pitch,
      780 * pitch,
      2.2,
      0,
    );
    // Staggered twin-sac organic cinder release wash (+55ms pink noise bandpass 880 -> 290Hz, ends at 260ms)
    this.setScratchNoise(
      1,
      'pink',
      0.205,
      0.004,
      0.17,
      'bandpass',
      880 * pitch,
      290 * pitch,
      1.9,
      0.055,
    );
    return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
  }

  playBarrierDeflect(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'barrier:deflect',
      BARRIER_DEFLECT_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    // Crisp ascending metallic cyan harmonic ring (660Hz -> 980Hz triangle, 145ms)
    this.setScratchTone(0, 'triangle', 660 * pitch, 980 * pitch, 0.145, 0.002, 0.14);
    this.setScratchToneFilter(0, 'bandpass', 1150 * pitch, 1850 * pitch, 1.8);
    // Shimmering octave harmonic chime (1320Hz -> 1760Hz sine, +8ms, 130ms)
    this.setScratchTone(1, 'sine', 1320 * pitch, 1760 * pitch, 0.13, 0.002, 0.11, 0.008);
    // Short crisp filtered deflect surface ping (white noise bandpass 3200Hz -> 2200Hz, Q = 3.4, 55ms)
    this.setScratchNoise(
      0,
      'white',
      0.055,
      0.001,
      0.08,
      'bandpass',
      3200 * pitch,
      2200 * pitch,
      3.4,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playShieldBlockClang(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'hit:shield_block',
      SHIELD_BLOCK_CLANG_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    // Heavy dull obsidian-iron plate fundamental clang (280Hz -> 210Hz triangle, 115ms)
    this.setScratchTone(0, 'triangle', 280 * pitch, 210 * pitch, 0.115, 0.001, 0.17);
    this.setScratchToneFilter(0, 'lowpass', 1100 * pitch, 620 * pitch, 2.0);
    // Inharmonic metallic iron-plate bell overtone (590Hz -> 470Hz sine, 95ms)
    this.setScratchTone(1, 'sine', 590 * pitch, 470 * pitch, 0.095, 0.001, 0.12);
    // Tight bandpass metallic deflection transient (white noise 1400Hz -> 1050Hz, Q = 4.5, 55ms)
    this.setScratchNoise(
      0,
      'white',
      0.055,
      0.001,
      0.1,
      'bandpass',
      1400 * pitch,
      1050 * pitch,
      4.5,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playAshlingShieldShatter(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'fx:ashling_shield_shatter',
      ASHLING_SHIELD_SHATTER_THROTTLE_MS,
      2,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const base = dbToGain(-7.5);

    // Crisp high crystalline crack descending chirp (sine bandpass, 120ms)
    this.setScratchTone(0, 'sine', 1620 * pitch, 640 * pitch, 0.12, 0.001, base * 0.42);
    this.setScratchToneFilter(0, 'bandpass', 1850 * pitch, 820 * pitch, 2.8);
    // Short brittle shard fracture transient (triangle highpass, 50ms)
    this.setScratchTone(1, 'triangle', 2680 * pitch, 1480 * pitch, 0.05, 0.001, base * 0.28);
    this.setScratchToneFilter(1, 'highpass', 1650 * pitch, undefined, 1.8);
    // Short bandpassed crystalline shatter hiss (white noise, 110ms)
    this.setScratchNoise(
      0,
      'white',
      0.11,
      0.001,
      base * 0.38,
      'bandpass',
      3100 * pitch,
      1250 * pitch,
      2.2,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playEnemyShieldBreak(isBoss = false): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const boss = Boolean(isBoss);
    const slot = this.prepareVoiceSlot(
      boss ? 'hit:shield_break:boss' : 'hit:shield_break',
      ENEMY_SHIELD_BREAK_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    const base = dbToGain(boss ? -5.4 : -6.2);

    // Depressurized armor-shield collapse sub-drop
    this.setScratchTone(
      0,
      'sine',
      (boss ? 118 : 150) * pitch,
      (boss ? 36 : 48) * pitch,
      boss ? 0.185 : 0.145,
      0.001,
      base * 0.6,
    );
    // Shield shatter descending sweep
    this.setScratchTone(
      1,
      'triangle',
      (boss ? 1680 : 1860) * pitch,
      (boss ? 520 : 620) * pitch,
      boss ? 0.16 : 0.13,
      0.001,
      base * 0.34,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      (boss ? 1950 : 2200) * pitch,
      760 * pitch,
      3.2,
    );
    // Staggered (+14ms) crystalline shard shimmer overtone
    this.setScratchTone(
      2,
      'sine',
      2640 * pitch,
      1980 * pitch,
      0.11,
      0.001,
      base * 0.2,
      0.014,
    );
    // High-frequency fracture blast hiss
    this.setScratchNoise(
      0,
      'white',
      boss ? 0.17 : 0.14,
      0.001,
      base * 0.4,
      'bandpass',
      3400 * pitch,
      1100 * pitch,
      2.0,
    );
    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playGuardrailBounce(side?: 'left' | 'right'): boolean {
    if (!this.canSynthesize()) {
      return false;
    }
    if (this.nextVoicePan === 0 && (side === 'left' || side === 'right')) {
      this.setNextVoicePan(side === 'left' ? -GUARDRAIL_BOUNCE_PAN : GUARDRAIL_BOUNCE_PAN);
    }

    const slot = this.prepareVoiceSlot(
      'card:guardrail_bounce',
      GUARDRAIL_BOUNCE_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const sideScale = side === 'left' ? 0.96 : side === 'right' ? 1.04 : 1.0;
    const jitter = 0.985 + this.nextRandom() * 0.03;
    const pitch = sideScale * jitter;

    // Crisp highway-steel ricochet fundamental ping (1180Hz -> 1620Hz triangle, 75ms)
    this.setScratchTone(0, 'triangle', 1180 * pitch, 1620 * pitch, 0.075, 0.001, 0.058);
    this.setScratchToneFilter(0, 'bandpass', 1650 * pitch, 2400 * pitch, 3.6);
    // Bright harmonic steel overtone shimmer (2360Hz -> 1840Hz sine, 62ms)
    this.setScratchTone(1, 'sine', 2360 * pitch, 1840 * pitch, 0.062, 0.001, 0.034);
    // Short crisp metallic rail graze transient (white noise bandpass 3600Hz -> 2500Hz, Q = 3.8, 36ms)
    this.setScratchNoise(
      0,
      'white',
      0.036,
      0.001,
      0.024,
      'bandpass',
      3600 * pitch,
      2500 * pitch,
      3.8,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playOverkillBlast(radiusPx?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:overkill_blast',
      OVERKILL_BLAST_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 40, 180, 90);
    const intensity = (clampedRadius - 40) / 140;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.72 + intensity * 0.42;
    const durScale = 0.85 + intensity * 0.35;
    const lowShift = 1.08 - intensity * 0.22;

    // Directional concussive sub-punch (sine 195Hz -> 46Hz, smoothly deepened by radius)
    this.setScratchTone(
      0,
      'sine',
      195 * lowShift * pitch,
      46 * lowShift * pitch,
      0.145 * durScale,
      0.001,
      0.165 * gainScale,
    );
    // Crisp directional shatter snap (sawtooth 860Hz -> 230Hz through bandpass)
    this.setScratchTone(
      1,
      'sawtooth',
      860 * pitch,
      230 * pitch,
      0.068 * durScale,
      0.001,
      0.092 * gainScale,
    );
    this.setScratchToneFilter(1, 'bandpass', 1650 * pitch, 520 * pitch, 1.9);
    // Crisp pressure crack & directional shrapnel burst (white noise bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.125 * durScale,
      0.001,
      0.125 * gainScale,
      'bandpass',
      (2800 - intensity * 500) * pitch,
      (640 - intensity * 140) * pitch,
      1.5,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playEmberDetonate(charges?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const clampedCharges = clampFiniteRange(charges, 1, 4, 1);
    const slot = this.prepareVoiceSlot(
      'card:ember_detonate',
      EMBER_DETONATE_THROTTLE_MS,
      clampedCharges >= 2 ? 3 : 2,
      false,
    );
    if (!slot) {
      return false;
    }

    const chargeNorm = (clampedCharges - 1) / 3;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.68 + chargeNorm * 0.38;
    const durScale = 0.82 + chargeNorm * 0.45;
    const weightDrop = 1.0 - chargeNorm * 0.22;

    // Immediate thermal primer ignition snap (triangle 1180..1340Hz -> 340Hz, 42ms)
    this.setScratchTone(
      0,
      'triangle',
      (1180 + chargeNorm * 160) * pitch,
      340 * pitch,
      0.042,
      0.001,
      0.115 * gainScale,
      0,
    );
    // Delayed (+14ms) deep thermite thump scaled by charge weight (sine)
    this.setScratchTone(
      1,
      'sine',
      132 * weightDrop * pitch,
      36 * weightDrop * pitch,
      0.205 * durScale,
      0.002,
      0.195 * gainScale,
      0.014,
    );
    // Delayed (+14ms) lowpass thermite combustion bloom (pink noise lowpass)
    this.setScratchNoise(
      0,
      'pink',
      0.215 * durScale,
      0.003,
      0.145 * gainScale,
      'lowpass',
      (1450 - chargeNorm * 280) * pitch,
      (240 - chargeNorm * 50) * pitch,
      1.3 + chargeNorm * 0.5,
      0.014,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playArcChain(viaPylon?: boolean): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:arc_chain',
      ARC_CHAIN_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();
    // Sharp high-voltage electric arc snap-zap (sawtooth 2450Hz -> 860Hz, 68ms)
    this.setScratchTone(0, 'sawtooth', 2450 * pitch, 860 * pitch, 0.068, 0.001, 0.105);
    this.setScratchToneFilter(0, 'bandpass', 3200 * pitch, 1450 * pitch, 2.6);
    if (viaPylon === true) {
      // Unmistakably distinct lower Tesla-transformer harmonic coil hum/ring (220Hz -> 330Hz, 135ms)
      this.setScratchTone(1, 'triangle', 220 * pitch, 330 * pitch, 0.135, 0.004, 0.115, 0.004);
      this.setScratchToneFilter(1, 'bandpass', 440 * pitch, 660 * pitch, 3.4);
    }
    // Crisp high-voltage plasma arc crackle (white noise highpass 3800Hz -> 2200Hz, 55ms)
    this.setScratchNoise(
      0,
      'white',
      0.055,
      0.001,
      0.095,
      'highpass',
      3800 * pitch,
      2200 * pitch,
      1.8,
    );
    return this.renderVoice(
      viaPylon === true ? this.tonesViews[2] : this.tonesViews[1],
      this.noisesViews[1],
      slot,
    );
  }

  playShieldDischarge(shieldSpent?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:shield_discharge',
      SHIELD_DISCHARGE_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const clampedSpent = clampFiniteRange(shieldSpent, 1, 30, 10);
    const scaleNorm = (clampedSpent - 1) / 29;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.72 + scaleNorm * 0.44;
    const durScale = 0.84 + scaleNorm * 0.38;

    // Capacitive electromagnetic discharge surge (ascending sawtooth through sweeping bandpass)
    this.setScratchTone(
      0,
      'sawtooth',
      (210 + scaleNorm * 50) * pitch,
      (640 + scaleNorm * 220) * pitch,
      0.165 * durScale,
      0.005,
      0.125 * gainScale,
    );
    this.setScratchToneFilter(0, 'bandpass', 480 * pitch, (1950 + scaleNorm * 450) * pitch, 2.2);
    // Ascending harmonic chime shimmer (sine octave lift, +12ms)
    this.setScratchTone(
      1,
      'sine',
      (720 + scaleNorm * 140) * pitch,
      (1440 + scaleNorm * 320) * pitch,
      0.175 * durScale,
      0.003,
      0.115 * gainScale,
      0.012,
    );
    // Filtered capacitive release hiss (white noise bandpass 2400Hz -> 4200Hz)
    this.setScratchNoise(
      0,
      'white',
      0.18 * durScale,
      0.004,
      0.095 * gainScale,
      'bandpass',
      2400 * pitch,
      4200 * pitch,
      2.1,
      0.006,
    );
    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playDeployableSpawn(kind?: DeployableKind): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:deployable_spawn',
      DEPLOYABLE_SPAWN_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    if (kind === 'arc_pylon') {
      // High-voltage arc pylon deploy: rising coil hum + ascending harmonic shimmer + corona hiss
      this.setScratchTone(0, 'sawtooth', 140 * pitch, 420 * pitch, 0.24, 0.014, 0.13);
      this.setScratchToneFilter(0, 'bandpass', 320 * pitch, 1180 * pitch, 2.8);
      this.setScratchTone(1, 'sine', 840 * pitch, 1680 * pitch, 0.2, 0.008, 0.105, 0.03);
      this.setScratchNoise(
        0,
        'white',
        0.21,
        0.01,
        0.085,
        'highpass',
        3400 * pitch,
        5200 * pitch,
        2.0,
        0.015,
      );
      return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
    }

    if (kind === 'weld_drone') {
      // Precision electric arc-weld drone deploy: micro-servo rail lock + twin bright arc-weld chirps + fine spark crackle
      this.setScratchTone(0, 'triangle', 760 * pitch, 1340 * pitch, 0.048, 0.002, 0.088, 0);
      this.setScratchToneFilter(0, 'bandpass', 1120 * pitch, 1960 * pitch, 2.8);
      this.setScratchTone(1, 'sine', 2320 * pitch, 3180 * pitch, 0.052, 0.001, 0.098, 0.022);
      this.setScratchTone(2, 'square', 1860 * pitch, 2640 * pitch, 0.062, 0.001, 0.072, 0.068);
      this.setScratchToneFilter(2, 'bandpass', 2480 * pitch, 3420 * pitch, 4.2);
      this.setScratchNoise(
        0,
        'white',
        0.095,
        0.001,
        0.085,
        'bandpass',
        5400 * pitch,
        3600 * pitch,
        3.6,
        0.024,
      );
      return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
    }

    // Shoulder autocannon / default mechanical deploy: steel clamp-lock thud + crisp dual-latch click
    this.setScratchTone(0, 'triangle', 215 * pitch, 78 * pitch, 0.115, 0.002, 0.15, 0);
    this.setScratchToneFilter(0, 'lowpass', 760 * pitch, 280 * pitch, 1.6);
    this.setScratchTone(1, 'square', 1120 * pitch, 680 * pitch, 0.032, 0.001, 0.075, 0.024);
    this.setScratchToneFilter(1, 'bandpass', 1650 * pitch, undefined, 3.0);
    this.setScratchTone(2, 'square', 1480 * pitch, 940 * pitch, 0.038, 0.001, 0.08, 0.062);
    this.setScratchToneFilter(2, 'bandpass', 2150 * pitch, undefined, 3.2);
    this.setScratchNoise(
      0,
      'white',
      0.045,
      0.001,
      0.065,
      'bandpass',
      2400 * pitch,
      1350 * pitch,
      2.8,
      0.024,
    );
    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playDeployableFire(kind?: DeployableKind): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:deployable_fire',
      DEPLOYABLE_FIRE_THROTTLE_MS,
      1,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    if (kind === 'arc_pylon') {
      // Quiet compact brighter mini-spark tick (priority 1, <= 0.09 peak, <= 0.055s)
      this.setScratchTone(0, 'sine', 1750 * pitch, 920 * pitch, 0.042, 0.001, 0.046);
      this.setScratchNoise(
        0,
        'white',
        0.032,
        0.001,
        0.038,
        'highpass',
        3400 * pitch,
        undefined,
        1.6,
      );
      return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
    }

    if (kind === 'weld_drone') {
      // Quiet compact precision repair-arc zap (priority 1, <= 0.09 peak, <= 0.055s)
      this.setScratchTone(0, 'sine', 2520 * pitch, 1820 * pitch, 0.04, 0.001, 0.044);
      this.setScratchNoise(
        0,
        'white',
        0.032,
        0.001,
        0.036,
        'bandpass',
        4900 * pitch,
        3200 * pitch,
        3.4,
      );
      return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
    }

    // Quiet compact pneumatic/mechanical flank sentry pop (priority 1, <= 0.09 peak, <= 0.055s)
    this.setScratchTone(0, 'triangle', 460 * pitch, 185 * pitch, 0.048, 0.001, 0.052);
    this.setScratchNoise(
      0,
      'white',
      0.034,
      0.001,
      0.034,
      'bandpass',
      2200 * pitch,
      1150 * pitch,
      2.2,
    );
    return this.renderVoice(this.tonesViews[1], this.noisesViews[1], slot);
  }

  playQuenchCone(ventedHeat?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:quench_cone',
      QUENCH_CONE_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const clampedHeat = clampFiniteRange(ventedHeat, 5, 60, 25);
    const heatNorm = (clampedHeat - 5) / 55;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.72 + heatNorm * 0.42;
    const durScale = 0.88 + heatNorm * 0.22;

    // Brief pressurized valve-pop (triangle 340 -> 140 Hz)
    this.setScratchTone(
      0,
      'triangle',
      340 * pitch,
      140 * pitch,
      0.056 * durScale,
      0.001,
      0.125 * gainScale,
      0,
    );
    // Crisp crystalline frost-shatter shimmer harmonic 1 (ascending sine 1850 -> 2650 Hz)
    this.setScratchTone(
      1,
      'sine',
      1850 * pitch,
      2650 * pitch,
      0.165 * durScale,
      0.002,
      0.085 * gainScale,
      0.01,
    );
    // Crisp crystalline frost-shatter shimmer harmonic 2 (descending triangle 2900 -> 2150 Hz)
    this.setScratchTone(
      2,
      'triangle',
      2900 * pitch,
      2150 * pitch,
      0.145 * durScale,
      0.002,
      0.068 * gainScale,
      0.018,
    );
    // Pressurized cryo-vent frost hiss (white bandpass sweep 4800 -> 1600 Hz, 191-239ms)
    this.setScratchNoise(
      0,
      'white',
      0.217 * durScale,
      0.004,
      0.135 * gainScale,
      'bandpass',
      4800 * pitch,
      1600 * pitch,
      1.8,
      0.004,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playFuelAirBlast(radiusPx?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:fuel_air_blast',
      FUEL_AIR_BLAST_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 60, 190, 115);
    const radNorm = (clampedRadius - 60) / 130;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.74 + radNorm * 0.34;
    const durScale = 0.88 + radNorm * 0.22;
    const weightShift = 1.06 - radNorm * 0.14;

    // Stage 1: brief vacuum-inhale whoosh (+0ms ascending filtered pink noise 380 -> 1250 Hz, 32ms)
    this.setScratchNoise(
      0,
      'pink',
      0.032,
      0.004,
      0.066 * gainScale,
      'bandpass',
      380 * pitch,
      1250 * pitch,
      1.5,
      0,
    );
    // Stage 2a: deep concussive sub-boom (+26ms triangle 145 -> 38 Hz, 211-264ms)
    this.setScratchTone(
      0,
      'triangle',
      145 * weightShift * pitch,
      38 * weightShift * pitch,
      0.24 * durScale,
      0.002,
      0.192 * gainScale,
      0.026,
    );
    // Stage 2b: thermobaric body growl (+26ms sawtooth lowpass 620 -> 140 Hz)
    this.setScratchTone(
      1,
      'sawtooth',
      210 * weightShift * pitch,
      56 * weightShift * pitch,
      0.195 * durScale,
      0.002,
      0.074 * gainScale,
      0.026,
    );
    this.setScratchToneFilter(1, 'lowpass', 620 * pitch, 140 * pitch, 1.4);
    // Stage 2c: heavy lowpass thermobaric blast roar (+26ms pink noise, 211-264ms)
    this.setScratchNoise(
      1,
      'pink',
      0.24 * durScale,
      0.003,
      0.112 * gainScale,
      'lowpass',
      (1150 - radNorm * 220) * pitch,
      (185 - radNorm * 35) * pitch,
      1.2,
      0.026,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[2], slot);
  }

  playBulwarkSlam(radiusPx?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:bulwark_slam',
      BULWARK_SLAM_THROTTLE_MS,
      3,
      false,
    );
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 70, 200, 130);
    const radNorm = (clampedRadius - 70) / 130;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.75 + radNorm * 0.35;
    const durScale = 0.87 + radNorm * 0.25;
    const weightShift = 1.05 - radNorm * 0.12;

    // Seismic metallic bass anvil hit (triangle 190 -> 58 Hz)
    this.setScratchTone(
      0,
      'triangle',
      190 * weightShift * pitch,
      58 * weightShift * pitch,
      0.175 * durScale,
      0.001,
      0.178 * gainScale,
      0,
    );
    // Inharmonic metallic shield plate overtone (sine 540 -> 390 Hz)
    this.setScratchTone(
      1,
      'sine',
      540 * pitch,
      390 * pitch,
      0.145 * durScale,
      0.001,
      0.105 * gainScale,
      0,
    );
    // Directional kinetic barrier pressure burst (white bandpass 1800 -> 520 Hz, 148-190ms)
    this.setScratchNoise(
      0,
      'white',
      0.17 * durScale,
      0.002,
      0.125 * gainScale,
      'bandpass',
      1800 * pitch,
      520 * pitch,
      1.6,
      0.002,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playPainShackleLink(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:pain_shackle_link',
      PAIN_SHACKLE_LINK_THROTTLE_MS,
      2,
      false,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Primary sharp metallic chain-link clink (+0ms triangle 1420 -> 1080 Hz, 55ms)
    this.setScratchTone(0, 'triangle', 1420 * pitch, 1080 * pitch, 0.055, 0.001, 0.044, 0);
    // Secondary taut chain ring (+18ms sine 2280 -> 1960 Hz, 65ms)
    this.setScratchTone(1, 'sine', 2280 * pitch, 1960 * pitch, 0.065, 0.001, 0.036, 0.018);
    // Tight high-Q bandpass metallic scrape (white bandpass 3600 -> 2500 Hz, Q=4.0, 42ms)
    this.setScratchNoise(
      0,
      'white',
      0.042,
      0.001,
      0.026,
      'bandpass',
      3600 * pitch,
      2500 * pitch,
      4.0,
      0,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[1], slot);
  }

  playFurnaceBlast(stacks?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:furnace_blast',
      FURNACE_BLAST_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedStacks = clampFiniteRange(stacks, 1, 8, 1);
    const stackNorm = (clampedStacks - 1) / 7;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.78 + stackNorm * 0.28;
    const durScale = 0.88 + stackNorm * 0.24;
    const subDropShift = 1.0 - stackNorm * 0.16;

    // Heavy pressurized furnace sub-bass punch (sine 112..94 -> 32..27 Hz)
    this.setScratchTone(
      0,
      'sine',
      112 * subDropShift * pitch,
      32 * subDropShift * pitch,
      0.24 * durScale,
      0.002,
      0.21 * gainScale,
      0,
    );
    // Stack-scaled brassy furnace overpressure body (sawtooth lowpass)
    this.setScratchTone(
      1,
      'sawtooth',
      (195 + stackNorm * 45) * pitch,
      (62 + stackNorm * 12) * pitch,
      0.19 * durScale,
      0.003,
      (0.075 + stackNorm * 0.055) * gainScale,
      0.004,
    );
    this.setScratchToneFilter(
      1,
      'lowpass',
      (540 + stackNorm * 340) * pitch,
      (165 + stackNorm * 65) * pitch,
      1.8 + stackNorm * 0.6,
    );
    // Stack-weighted pressurized chamber harmonic ring (triangle bandpass)
    this.setScratchTone(
      2,
      'triangle',
      (390 + stackNorm * 140) * pitch,
      (175 + stackNorm * 45) * pitch,
      0.13 * durScale,
      0.002,
      (0.045 + stackNorm * 0.05) * gainScale,
      0.008,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      (780 + stackNorm * 320) * pitch,
      (340 + stackNorm * 90) * pitch,
      2.4,
    );
    // Pressurized steam/valve relief noise burst (white bandpass 3400..4050 -> 1150..1000 Hz)
    this.setScratchNoise(
      0,
      'white',
      0.18 * durScale,
      0.002,
      0.115 * gainScale,
      'bandpass',
      (3400 + stackNorm * 650) * pitch,
      (1150 - stackNorm * 150) * pitch,
      2.1,
      0,
    );
    // Deep kiln firebox exhaust rumble (pink lowpass)
    this.setScratchNoise(
      1,
      'pink',
      0.24 * durScale,
      0.004,
      0.11 * gainScale,
      'lowpass',
      (880 + stackNorm * 180) * pitch,
      150 * pitch,
      1.1,
      0.006,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
  }

  playResonanceCrater(hitCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:resonance_crater',
      RESONANCE_CRATER_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 1, 8, 1);
    const hitNorm = (clampedHits - 1) / 7;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.82 + hitNorm * 0.22;
    const durScale = 0.9 + hitNorm * 0.2;
    const ringScale = 1.0 + hitNorm * 0.18;

    // Deep downward pitch-swept seismic crater thud (sine 148 -> 36 Hz)
    this.setScratchTone(
      0,
      'sine',
      148 * pitch,
      36 * pitch,
      0.21 * durScale,
      0.002,
      0.22 * gainScale,
      0,
    );
    // Primary metallic resonant crater bell overtone scaled gently by hitCount
    this.setScratchTone(
      1,
      'triangle',
      620 * ringScale * pitch,
      495 * ringScale * pitch,
      0.23 * durScale,
      0.002,
      (0.09 + hitNorm * 0.045) * gainScale,
      0.006,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      840 * ringScale * pitch,
      560 * ringScale * pitch,
      4.2,
    );
    // Inharmonic steel-anvil upper ringing partial
    this.setScratchTone(
      2,
      'sine',
      1495 * ringScale * pitch,
      1280 * ringScale * pitch,
      0.185 * durScale,
      0.001,
      (0.055 + hitNorm * 0.035) * gainScale,
      0.01,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      1580 * ringScale * pitch,
      1260 * ringScale * pitch,
      5.4,
    );
    // Seismic slag-bed impact crunch (pink bandpass 980 -> 240 Hz)
    this.setScratchNoise(
      0,
      'pink',
      0.16 * durScale,
      0.002,
      0.13 * gainScale,
      'bandpass',
      980 * pitch,
      240 * pitch,
      1.5,
      0,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playCapacitorStrike(hopCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:capacitor_strike',
      CAPACITOR_STRIKE_THROTTLE_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedHops = clampFiniteRange(hopCount, 1, 6, 1);
    const hopNorm = (clampedHops - 1) / 5;
    const stepScale = 1.0 + (clampedHops - 1) * 0.095;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.84 + hopNorm * 0.22;

    // Tight high-voltage electric discharge transient snap (square bandpass)
    this.setScratchTone(
      0,
      'square',
      2680 * stepScale * pitch,
      740 * stepScale * pitch,
      0.052,
      0.001,
      0.135 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      'bandpass',
      3100 * stepScale * pitch,
      1250 * stepScale * pitch,
      3.2,
    );
    // Pitch-stepped secondary capacitor arc discharge chirp (+24ms rising sawtooth)
    this.setScratchTone(
      1,
      'sawtooth',
      1540 * stepScale * pitch,
      2280 * stepScale * pitch,
      0.072 + hopNorm * 0.032,
      0.001,
      (0.095 + hopNorm * 0.04) * gainScale,
      0.024,
    );
    this.setScratchToneFilter(1, 'highpass', 1180 * stepScale * pitch, undefined, 2.0);
    // Primary high-voltage spark snap burst (white highpass)
    this.setScratchNoise(
      0,
      'white',
      0.036,
      0.001,
      0.13 * gainScale,
      'highpass',
      4400 * stepScale * pitch,
      2600 * stepScale * pitch,
      2.4,
      0,
    );
    // Pitch-stepped electric crackle tail (+28ms white bandpass)
    this.setScratchNoise(
      1,
      'white',
      0.078 + hopNorm * 0.042,
      0.001,
      (0.095 + hopNorm * 0.04) * gainScale,
      'bandpass',
      3600 * stepScale * pitch,
      1950 * stepScale * pitch,
      3.8,
      0.028,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[2], slot);
  }

  playSlagMineDetonate(empowered?: boolean): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const isEmpowered = empowered === true;
    const slot = this.prepareVoiceSlot(
      'card:slag_mine_detonate',
      SLAG_MINE_DETONATE_THROTTLE_MS,
      isEmpowered ? 3 : 2,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Sharp metallic firing-pin snap at t=0 (square bandpass 2120 -> 920 Hz, 28ms)
    this.setScratchTone(0, 'square', 2120 * pitch, 920 * pitch, 0.028, 0.001, 0.125, 0);
    this.setScratchToneFilter(0, 'bandpass', 2650 * pitch, 1400 * pitch, 4.6);
    // Dirty mid-low slag charge detonation crunch (+16ms lowpass sawtooth)
    this.setScratchTone(
      1,
      'sawtooth',
      (isEmpowered ? 185 : 205) * pitch,
      (isEmpowered ? 52 : 62) * pitch,
      isEmpowered ? 0.19 : 0.155,
      0.002,
      isEmpowered ? 0.195 : 0.165,
      0.016,
    );
    this.setScratchToneFilter(
      1,
      'lowpass',
      (isEmpowered ? 920 : 760) * pitch,
      180 * pitch,
      2.1,
    );
    if (isEmpowered) {
      // Crisp high-contrast molten-ring overtone unique to empowered slag mines (+20ms)
      this.setScratchTone(2, 'triangle', 1760 * pitch, 1320 * pitch, 0.175, 0.002, 0.135, 0.02);
      this.setScratchToneFilter(2, 'bandpass', 2050 * pitch, 1420 * pitch, 5.2);
    }
    // Crisp metallic trigger-pin click transient at t=0 (white highpass)
    this.setScratchNoise(0, 'white', 0.026, 0.001, 0.11, 'highpass', 3400 * pitch, undefined, 2.2, 0);
    // Dirty mid-low slag shrapnel crunch wash (+16ms pink bandpass 840 -> 220 Hz)
    this.setScratchNoise(
      1,
      'pink',
      isEmpowered ? 0.195 : 0.16,
      0.002,
      isEmpowered ? 0.17 : 0.14,
      'bandpass',
      840 * pitch,
      220 * pitch,
      1.4,
      0.016,
    );

    return this.renderVoice(
      isEmpowered ? this.tonesViews[3] : this.tonesViews[2],
      this.noisesViews[2],
      slot,
    );
  }

  playCinderletDetonate(hitCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 0, 6, 0);
    const slot = this.prepareVoiceSlot(
      'card:cinderlet_detonate',
      CINDERLET_DETONATE_THROTTLE_MS,
      clampedHits >= 3 ? 3 : 2,
      true,
    );
    if (!slot) {
      return false;
    }

    const hitNorm = clampedHits / 6;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.78 + hitNorm * 0.28;
    const durScale = 0.88 + hitNorm * 0.22;

    // Crisp pyro-casing crack transient at t=0 (triangle bandpass 1480 -> 310 Hz)
    this.setScratchTone(
      0,
      'triangle',
      1480 * pitch,
      310 * pitch,
      0.036,
      0.001,
      0.13 * gainScale,
      0,
    );
    this.setScratchToneFilter(0, 'bandpass', 2100 * pitch, 780 * pitch, 2.8);
    // Compact bomblet concussive pop (+6ms sine 168..146 -> 46..40 Hz)
    this.setScratchTone(
      1,
      'sine',
      (168 - hitNorm * 22) * pitch,
      (46 - hitNorm * 6) * pitch,
      0.145 * durScale,
      0.001,
      0.19 * gainScale,
      0.006,
    );
    // Hot cinder ember-spark zip (+22ms sawtooth highpass)
    this.setScratchTone(
      2,
      'sawtooth',
      (920 + hitNorm * 280) * pitch,
      (460 + hitNorm * 120) * pitch,
      0.088 * durScale,
      0.001,
      (0.055 + hitNorm * 0.04) * gainScale,
      0.022,
    );
    this.setScratchToneFilter(2, 'highpass', 1250 * pitch, undefined, 2.2);
    // Sharp cinder-spark burst at t=0 (white highpass)
    this.setScratchNoise(
      0,
      'white',
      0.072 * durScale,
      0.001,
      0.115 * gainScale,
      'highpass',
      (3600 + hitNorm * 700) * pitch,
      1650 * pitch,
      2.1,
      0,
    );
    // Compact hot-ash puff (+8ms pink bandpass)
    this.setScratchNoise(
      1,
      'pink',
      0.155 * durScale,
      0.002,
      0.125 * gainScale,
      'bandpass',
      (1280 + hitNorm * 260) * pitch,
      290 * pitch,
      1.3,
      0.008,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
  }

  playTrenchSpike(hitCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:trench_spike',
      TRENCH_SPIKE_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 1, 8, 1);
    const hitNorm = (clampedHits - 1) / 7;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.8 + hitNorm * 0.24;
    const durScale = 0.88 + hitNorm * 0.22;

    // Mechanical trench-piston launch thud at t=0 (triangle lowpass 162 -> 44 Hz)
    this.setScratchTone(
      0,
      'triangle',
      162 * pitch,
      44 * pitch,
      0.165 * durScale,
      0.001,
      0.205 * gainScale,
      0,
    );
    this.setScratchToneFilter(0, 'lowpass', 520 * pitch, 150 * pitch, 1.5);
    // Upward steel-spike shear eruption (+4ms rising sawtooth bandpass)
    this.setScratchTone(
      1,
      'sawtooth',
      (380 + hitNorm * 70) * pitch,
      (1180 + hitNorm * 240) * pitch,
      0.082 * durScale,
      0.001,
      (0.095 + hitNorm * 0.035) * gainScale,
      0.004,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      (720 + hitNorm * 140) * pitch,
      (2150 + hitNorm * 350) * pitch,
      3.2,
    );
    // Impaling steel-spike resonant clash (+24ms square high-Q bandpass)
    this.setScratchTone(
      2,
      'square',
      (1640 + hitNorm * 260) * pitch,
      (1220 + hitNorm * 160) * pitch,
      0.145 * durScale,
      0.001,
      (0.075 + hitNorm * 0.035) * gainScale,
      0.024,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      (1920 + hitNorm * 280) * pitch,
      (1340 + hitNorm * 180) * pitch,
      4.8,
    );
    // Rising metallic blade-shear scrape burst at t=0 (white bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.095 * durScale,
      0.001,
      0.125 * gainScale,
      'bandpass',
      (2400 + hitNorm * 450) * pitch,
      (4100 + hitNorm * 650) * pitch,
      3.4,
      0,
    );
    // Trench-lip gravel/earth eject wash (+12ms pink lowpass)
    this.setScratchNoise(
      1,
      'pink',
      0.175 * durScale,
      0.002,
      0.12 * gainScale,
      'lowpass',
      1050 * pitch,
      210 * pitch,
      1.3,
      0.012,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
  }

  playEmergencyBulkhead(invulnTicks?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:emergency_bulkhead',
      EMERGENCY_BULKHEAD_THROTTLE_MS,
      4,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedTicks = clampFiniteRange(invulnTicks, 30, 240, 132);
    const durNorm = (clampedTicks - 30) / 210;
    const pitch = this.nextPitchFactor();
    const tailScale = 0.88 + durNorm * 0.24;

    // Massive blast-door hull-slam sub-drop at t=0 (sine 126 -> 33 Hz)
    this.setScratchTone(0, 'sine', 126 * pitch, 33 * pitch, 0.24 * tailScale, 0.002, 0.235, 0);
    // Heavy hydraulic deadbolt lock clank (+18ms square bandpass 420 -> 155 Hz)
    this.setScratchTone(1, 'square', 420 * pitch, 155 * pitch, 0.072, 0.001, 0.135, 0.018);
    this.setScratchToneFilter(1, 'bandpass', 680 * pitch, 260 * pitch, 3.6);
    // Ascending invulnerability field lock root (+48ms triangle bandpass A4 -> A5)
    this.setScratchTone(
      2,
      'triangle',
      440 * pitch,
      880 * pitch,
      0.25 * tailScale,
      0.004,
      0.135,
      0.048,
    );
    this.setScratchToneFilter(2, 'bandpass', 720 * pitch, 1520 * pitch, 2.4);
    // Upper crystalline safety-field fifth lock (+78ms sine E5 -> E6)
    this.setScratchTone(
      3,
      'sine',
      659 * pitch,
      1318 * pitch,
      0.235 * tailScale,
      0.005,
      0.115,
      0.078,
    );
    // Heavy bulkhead kinetic concussion at t=0 (pink lowpass)
    this.setScratchNoise(
      0,
      'pink',
      0.205 * tailScale,
      0.002,
      0.145,
      'lowpass',
      920 * pitch,
      140 * pitch,
      1.2,
      0,
    );
    // Pressurized heat-flush steam purge (+22ms white highpass)
    this.setScratchNoise(
      1,
      'white',
      0.165 * tailScale,
      0.002,
      0.115,
      'highpass',
      3100 * pitch,
      1450 * pitch,
      2.0,
      0.022,
    );

    return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
  }

  playSlagContagion(targetCount?: number, chainDepth?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const clampedTargets = clampFiniteRange(targetCount, 1, 6, 1);
    const clampedDepth = clampFiniteRange(chainDepth, 1, 4, 1);
    const slot = this.prepareVoiceSlot(
      'card:slag_contagion',
      SLAG_CONTAGION_THROTTLE_MS,
      clampedDepth >= 2 ? 3 : 2,
      true,
    );
    if (!slot) {
      return false;
    }

    const targetNorm = (clampedTargets - 1) / 5;
    const depthNorm = (clampedDepth - 1) / 3;
    const chainPitchMult = 1.0 + depthNorm * 0.24;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.8 + targetNorm * 0.16 + depthNorm * 0.1;
    const durScale = 0.9 + targetNorm * 0.16;

    // Wet corrosive rupture pop at t=0 (triangle high-Q bandpass)
    this.setScratchTone(
      0,
      'triangle',
      520 * chainPitchMult * pitch,
      165 * chainPitchMult * pitch,
      0.088 * durScale,
      0.002,
      0.135 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      'bandpass',
      940 * chainPitchMult * pitch,
      310 * chainPitchMult * pitch,
      4.4,
    );
    // Corrosive tendril splash-whip sweep (+18ms rising sawtooth high-Q bandpass)
    this.setScratchTone(
      1,
      'sawtooth',
      (290 + targetNorm * 90) * chainPitchMult * pitch,
      (640 + targetNorm * 160) * chainPitchMult * pitch,
      0.135 * durScale,
      0.004,
      (0.085 + targetNorm * 0.03) * gainScale,
      0.018,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      780 * chainPitchMult * pitch,
      1880 * chainPitchMult * pitch,
      4.8,
    );
    // Escalating chain-depth toxic blight shimmer (+44ms sine bandpass)
    this.setScratchTone(
      2,
      'sine',
      (1120 + depthNorm * 320) * chainPitchMult * pitch,
      (760 + depthNorm * 220) * chainPitchMult * pitch,
      0.14 * durScale,
      0.003,
      (0.065 + depthNorm * 0.04) * gainScale,
      0.044,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      1420 * chainPitchMult * pitch,
      880 * chainPitchMult * pitch,
      3.8,
    );
    // Acid-slag corrosive sizzle hiss (+4ms white resonant bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.175 * durScale,
      0.004,
      0.14 * gainScale,
      'bandpass',
      (4600 + targetNorm * 700) * pitch,
      (1850 + depthNorm * 450) * pitch,
      3.4,
      0.004,
    );
    // Bubbling molten-slag boil wash (+12ms pink bandpass)
    this.setScratchNoise(
      1,
      'pink',
      0.195 * durScale,
      0.006,
      0.125 * gainScale,
      'bandpass',
      (1180 + targetNorm * 240) * pitch,
      360 * pitch,
      2.6,
      0.012,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
  }

  playBossInterruptStagger(
    variant: BossInterruptAudioVariant = 'standard',
    backfireShieldDamage?: number,
  ): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'boss:interrupt_stagger',
      BOSS_INTERRUPT_STAGGER_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    if (variant === 'shield_shatter') {
      const clampedShield = clampFiniteRange(backfireShieldDamage, 1, 300, 60);
      const shatterNorm = (clampedShield - 1) / 299;
      const gainScale = 0.9 + shatterNorm * 0.14;
      const durScale = 0.92 + shatterNorm * 0.14;

      // Heavy armor-cracking sub-impact drop at t=0
      this.setScratchTone(
        0,
        'sine',
        (154 - shatterNorm * 14) * pitch,
        (38 - shatterNorm * 4) * pitch,
        0.215 * durScale,
        0.002,
        0.21 * gainScale,
        0,
      );
      // Brutal metallic armor-plate shear crunch at t=0
      this.setScratchTone(
        1,
        'sawtooth',
        (1780 + shatterNorm * 180) * pitch,
        (340 + shatterNorm * 40) * pitch,
        0.078 * durScale,
        0.001,
        0.145 * gainScale,
        0,
      );
      this.setScratchToneFilter(
        1,
        'bandpass',
        (2450 + shatterNorm * 250) * pitch,
        740 * pitch,
        3.2,
      );
      // Crystalline barrier fracture splinter 1 (+12ms high-Q bandpass)
      this.setScratchTone(
        2,
        'triangle',
        (2640 + shatterNorm * 260) * pitch,
        (1180 + shatterNorm * 120) * pitch,
        0.135 * durScale,
        0.001,
        0.135 * gainScale,
        0.012,
      );
      this.setScratchToneFilter(
        2,
        'bandpass',
        (3100 + shatterNorm * 300) * pitch,
        1420 * pitch,
        5.4,
      );
      // Secondary high-Q glass-armor shatter ring (+48ms square bandpass)
      this.setScratchTone(
        3,
        'square',
        (2120 + shatterNorm * 180) * pitch,
        (1340 + shatterNorm * 100) * pitch,
        0.125 * durScale,
        0.001,
        0.095 * gainScale,
        0.048,
      );
      this.setScratchToneFilter(
        3,
        'bandpass',
        (2520 + shatterNorm * 220) * pitch,
        1520 * pitch,
        5.8,
      );
      // Grounded metallic confirmation drop (+108ms)
      this.setScratchTone(
        4,
        'triangle',
        (920 + shatterNorm * 80) * pitch,
        (580 + shatterNorm * 40) * pitch,
        0.185 * durScale,
        0.002,
        0.115 * gainScale,
        0.108,
      );
      this.setScratchToneFilter(4, 'bandpass', 1220 * pitch, 760 * pitch, 3.4);
      // Sharp crystalline shield-shatter crack burst at t=0 (white highpass)
      this.setScratchNoise(
        0,
        'white',
        0.105 * durScale,
        0.001,
        0.165 * gainScale,
        'highpass',
        (3800 + shatterNorm * 500) * pitch,
        1450 * pitch,
        2.6,
        0,
      );
      // Heavy armor-plate debris crunch rumble (+12ms pink bandpass)
      this.setScratchNoise(
        1,
        'pink',
        0.21 * durScale,
        0.002,
        0.125 * gainScale,
        'bandpass',
        (980 + shatterNorm * 160) * pitch,
        210 * pitch,
        1.5,
        0.012,
      );

      return this.renderVoice(this.tonesViews[5], this.noisesViews[2], slot);
    }

    if (variant === 'bare_core_backfire') {
      // Deep bare-core implosion sub-drop at t=0 (sine 122 -> 30 Hz)
      this.setScratchTone(0, 'sine', 122 * pitch, 30 * pitch, 0.265, 0.002, 0.235, 0);
      // Molten core overload groan-snap (+6ms sawtooth lowpass)
      this.setScratchTone(1, 'sawtooth', 310 * pitch, 96 * pitch, 0.165, 0.002, 0.115, 0.006);
      this.setScratchToneFilter(1, 'lowpass', 1280 * pitch, 260 * pitch, 2.4);
      // Resonant core-detonation bell chime root (+24ms ascending sine A5 -> E6)
      this.setScratchTone(2, 'sine', 880 * pitch, 1318 * pitch, 0.185, 0.002, 0.135, 0.024);
      // Resonant core-detonation harmonic fifth chime (+88ms ascending triangle C#6 -> A6)
      this.setScratchTone(3, 'triangle', 1109 * pitch, 1760 * pitch, 0.21, 0.002, 0.12, 0.088);
      this.setScratchToneFilter(3, 'bandpass', 1580 * pitch, 2380 * pitch, 4.2);
      // High bare-core overtone confirmation shimmer (+155ms sine G6 -> E6)
      this.setScratchTone(4, 'sine', 1568 * pitch, 1318 * pitch, 0.205, 0.003, 0.105, 0.155);
      // Core-rupture pressure flash crack at t=0 (white bandpass)
      this.setScratchNoise(
        0,
        'white',
        0.082,
        0.001,
        0.145,
        'bandpass',
        3600 * pitch,
        1200 * pitch,
        2.2,
        0,
      );
      // Deep molten core-vent blast tail (+16ms pink lowpass)
      this.setScratchNoise(
        1,
        'pink',
        0.255,
        0.003,
        0.135,
        'lowpass',
        840 * pitch,
        150 * pitch,
        1.3,
        0.016,
      );

      return this.renderVoice(this.tonesViews[5], this.noisesViews[2], slot);
    }

    // Heavy visceral armor-break core impact drop (sine 142 -> 42 Hz, 220ms)
    this.setScratchTone(0, 'sine', 142 * pitch, 42 * pitch, 0.22, 0.002, 0.23, 0);
    // Sharp armor-plate fracture crack transient at t=0 (sawtooth bandpass 1480 -> 380 Hz)
    this.setScratchTone(1, 'sawtooth', 1480 * pitch, 380 * pitch, 0.062, 0.001, 0.15, 0);
    this.setScratchToneFilter(1, 'bandpass', 2200 * pitch, 780 * pitch, 3.0);
    // Resonant downward confirmation chime step 1 (+26ms C6 -> A5 triangle bell)
    this.setScratchTone(2, 'triangle', 1046 * pitch, 880 * pitch, 0.165, 0.002, 0.14, 0.026);
    this.setScratchToneFilter(2, 'bandpass', 1350 * pitch, 960 * pitch, 3.6);
    // Resonant downward confirmation chime step 2 (+105ms G5 -> C5 grounded sine resolution)
    this.setScratchTone(3, 'sine', 784 * pitch, 523 * pitch, 0.215, 0.003, 0.155, 0.105);
    // Visceral armor-plate shatter crack burst at t=0 (white bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.068,
      0.001,
      0.165,
      'bandpass',
      3100 * pitch,
      1050 * pitch,
      2.4,
      0,
    );
    // Armored stagger recoil exhale rumble (+10ms pink lowpass)
    this.setScratchNoise(
      1,
      'pink',
      0.19,
      0.003,
      0.12,
      'lowpass',
      680 * pitch,
      170 * pitch,
      1.3,
      0.01,
    );

    return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
  }

  playBossTetherBreak(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'boss:tether_break',
      BOSS_TETHER_BREAK_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Taut crystalline shield-snap release transient at t=0 (triangle high-Q bandpass 2340 -> 1180 Hz)
    this.setScratchTone(0, 'triangle', 2340 * pitch, 1180 * pitch, 0.075, 0.001, 0.155, 0);
    this.setScratchToneFilter(0, 'bandpass', 2850 * pitch, 1450 * pitch, 5.0);
    // Primary downward crystalline unlink shimmer (+14ms sine 1760 -> 740 Hz)
    this.setScratchTone(1, 'sine', 1760 * pitch, 740 * pitch, 0.185, 0.002, 0.145, 0.014);
    // Upper glassy harmonic shimmer tail (+32ms sine bandpass 2640 -> 1320 Hz)
    this.setScratchTone(2, 'sine', 2640 * pitch, 1320 * pitch, 0.175, 0.003, 0.095, 0.032);
    this.setScratchToneFilter(2, 'bandpass', 2900 * pitch, 1500 * pitch, 4.2);
    // Crisp crystalline tether-snap air release at t=0 (white highpass 4600 -> 2200 Hz)
    this.setScratchNoise(
      0,
      'white',
      0.115,
      0.001,
      0.125,
      'highpass',
      4600 * pitch,
      2200 * pitch,
      2.6,
      0,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playCoolantBackwashSnap(snaredCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'boss:coolant_backwash_snap',
      COOLANT_BACKWASH_SNAP_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedSnared = clampFiniteRange(snaredCount, 0, 30, 0);
    const snareNorm = clampedSnared / 30;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.88 + snareNorm * 0.16;
    const durScale = 0.92 + snareNorm * 0.18;

    // Cryo-backwash pressure sub-drop at t=0 (sine 138..122 -> 46..40 Hz)
    this.setScratchTone(
      0,
      'sine',
      (138 - snareNorm * 16) * pitch,
      (46 - snareNorm * 6) * pitch,
      0.155 * durScale,
      0.002,
      0.175 * gainScale,
      0,
    );
    // Flash-freeze crystal fracture snap (+4ms triangle high-Q bandpass)
    this.setScratchTone(
      1,
      'triangle',
      (2960 + snareNorm * 260) * pitch,
      (1480 + snareNorm * 120) * pitch,
      0.068 * durScale,
      0.001,
      0.115 * gainScale,
      0.004,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      (3400 + snareNorm * 320) * pitch,
      1650 * pitch,
      4.6,
    );
    // Ascending crystalline frost shimmer harmonic 1 (+22ms sine bandpass)
    this.setScratchTone(
      2,
      'sine',
      (1640 + snareNorm * 160) * pitch,
      (2720 + snareNorm * 320) * pitch,
      0.195 * durScale,
      0.003,
      (0.095 + snareNorm * 0.025) * gainScale,
      0.022,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      2100 * pitch,
      (3250 + snareNorm * 350) * pitch,
      4.2,
    );
    // High rime-ice crystal bell overtone (+56ms sine highpass)
    this.setScratchTone(
      3,
      'sine',
      (3180 + snareNorm * 240) * pitch,
      (3960 + snareNorm * 300) * pitch,
      0.185 * durScale,
      0.003,
      (0.068 + snareNorm * 0.028) * gainScale,
      0.056,
    );
    this.setScratchToneFilter(3, 'highpass', 2400 * pitch, undefined, 2.6);
    // Pressurized cryo-coolant backwash spray sweep (+2ms white bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.245 * durScale,
      0.003,
      (0.13 + snareNorm * 0.02) * gainScale,
      'bandpass',
      (5400 + snareNorm * 500) * pitch,
      (1750 - snareNorm * 180) * pitch,
      2.6,
      0.002,
    );
    // Crystalline frost-glaze high-frequency sparkle tail (+36ms white highpass)
    this.setScratchNoise(
      1,
      'white',
      0.215 * durScale,
      0.004,
      (0.075 + snareNorm * 0.025) * gainScale,
      'highpass',
      (5800 + snareNorm * 400) * pitch,
      3600 * pitch,
      3.2,
      0.036,
    );

    return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
  }

  playBossHeatFlareDeflect(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'boss:heat_flare_deflect',
      BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Crisp pressurized coolant relief-valve snap at t=0 (triangle bandpass 2520 -> 1520 Hz, 56ms)
    this.setScratchTone(0, 'triangle', 2520 * pitch, 1520 * pitch, 0.056, 0.001, 0.145, 0);
    this.setScratchToneFilter(0, 'bandpass', 2950 * pitch, 1650 * pitch, 3.8);
    // Ascending harmonic confirmation chime root (+18ms sine D5 -> A5, 160ms)
    this.setScratchTone(1, 'sine', 587 * pitch, 880 * pitch, 0.16, 0.002, 0.135, 0.018);
    // Bright crystalline overtone chime fifth (+58ms sine bandpass A5 -> D6, 175ms)
    this.setScratchTone(2, 'sine', 880 * pitch, 1175 * pitch, 0.175, 0.002, 0.115, 0.058);
    this.setScratchToneFilter(2, 'bandpass', 1240 * pitch, 1760 * pitch, 3.6);
    // Pressurized coolant steam-vent sweep at t=0 (white bandpass 4200 -> 1550 Hz, Q = 2.4, 155ms)
    this.setScratchNoise(
      0,
      'white',
      0.155,
      0.003,
      0.15,
      'bandpass',
      4200 * pitch,
      1550 * pitch,
      2.4,
      0,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  playVolatileAshfallBlast(radiusPx?: number, hitTurret?: boolean): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:volatile_ashfall_blast',
      VOLATILE_ASHFALL_BLAST_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 40, 220, 110);
    const radiusNorm = (clampedRadius - 40) / 180;
    const isTurretHit = hitTurret === true;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.84 + radiusNorm * 0.18;
    const durScale = 0.88 + radiusNorm * 0.24;

    // Deep volcanic ash-blast sub-bass rumble drop at t=0 (sine 118..96 -> 32..28 Hz)
    this.setScratchTone(
      0,
      'sine',
      (118 - radiusNorm * 22) * pitch,
      (32 - radiusNorm * 4) * pitch,
      0.24 * durScale,
      0.002,
      0.21 * gainScale,
      0,
    );
    // Heavy scorched ash-fall mid-low blast body (+6ms lowpass sawtooth)
    this.setScratchTone(
      1,
      'sawtooth',
      (186 - radiusNorm * 20) * pitch,
      (54 - radiusNorm * 6) * pitch,
      0.185 * durScale,
      0.002,
      0.115 * gainScale,
      0.006,
    );
    this.setScratchToneFilter(
      1,
      'lowpass',
      (680 + radiusNorm * 220) * pitch,
      145 * pitch,
      1.7,
    );
    if (isTurretHit) {
      // High-contrast turret hazard impact warning burst (+10ms square bandpass)
      this.setScratchTone(
        2,
        'square',
        980 * pitch,
        540 * pitch,
        0.145 * durScale,
        0.001,
        0.125 * gainScale,
        0.01,
      );
      this.setScratchToneFilter(2, 'bandpass', 1480 * pitch, 760 * pitch, 4.2);
      // Secondary metallic turret warning alert chime (+45ms triangle bandpass)
      this.setScratchTone(
        3,
        'triangle',
        1560 * pitch,
        1120 * pitch,
        0.11 * durScale,
        0.001,
        0.085 * gainScale,
        0.045,
      );
      this.setScratchToneFilter(3, 'bandpass', 1920 * pitch, 1240 * pitch, 4.6);
    }
    // Deep billowing ash-cloud detonation roar at t=0 (pink lowpass)
    this.setScratchNoise(
      0,
      'pink',
      0.265 * durScale,
      0.003,
      (isTurretHit ? 0.145 : 0.135) * gainScale,
      'lowpass',
      (860 + radiusNorm * 220) * pitch,
      135 * pitch,
      1.2,
      0,
    );
    // Scorched hot-ash sizzle hiss tail (+28ms white bandpass)
    this.setScratchNoise(
      1,
      'white',
      0.22 * durScale,
      0.006,
      (isTurretHit ? 0.12 : 0.115) * gainScale,
      'bandpass',
      (4200 + radiusNorm * 550) * pitch,
      1550 * pitch,
      2.8,
      0.028,
    );

    return this.renderVoice(
      isTurretHit ? this.tonesViews[4] : this.tonesViews[2],
      this.noisesViews[2],
      slot,
    );
  }

  playThermalShieldCapacitor(cancelledOverheat?: boolean, barrierConsumed?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:thermal_shield_capacitor',
      THERMAL_SHIELD_CAPACITOR_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedBarrier = clampFiniteRange(barrierConsumed, 0, 120, 30);
    const barrierNorm = clampedBarrier / 120;
    const isCancelled = cancelledOverheat === true;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.85 + barrierNorm * 0.16;
    const durScale = 0.9 + barrierNorm * 0.2;

    // Electromagnetic capacitor bleed discharge snap at t=0 (sawtooth bandpass)
    this.setScratchTone(
      0,
      'sawtooth',
      (1680 + barrierNorm * 240) * pitch,
      (540 + barrierNorm * 80) * pitch,
      0.068 * durScale,
      0.001,
      0.12 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      'bandpass',
      (2200 + barrierNorm * 320) * pitch,
      820 * pitch,
      3.6,
    );
    // Shield-to-cooling crisp ascending resonance root (+16ms triangle bandpass)
    this.setScratchTone(
      1,
      'triangle',
      (523 + barrierNorm * 65) * pitch,
      (isCancelled ? 1175 : 880) * pitch,
      0.185 * durScale,
      0.002,
      0.145 * gainScale,
      0.016,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      920 * pitch,
      (isCancelled ? 2350 : 1680) * pitch,
      3.0,
    );
    // Ascending harmonic cooling fifth shimmer (+48ms sine)
    this.setScratchTone(
      2,
      'sine',
      (isCancelled ? 1175 : 880) * pitch,
      (isCancelled ? 1976 : 1318) * pitch,
      0.21 * durScale,
      0.003,
      (isCancelled ? 0.13 : 0.1) * gainScale,
      0.048,
    );
    if (isCancelled) {
      // Bright radiant upper relief harmonic bloom on cancelled overheat (+82ms sine highpass)
      this.setScratchTone(
        3,
        'sine',
        1976 * pitch,
        2637 * pitch,
        0.22 * durScale,
        0.004,
        0.105 * gainScale,
        0.082,
      );
      this.setScratchToneFilter(3, 'highpass', 1500 * pitch, undefined, 1.8);
    }
    // Pressurized capacitor bleed and thermal cooling hiss (+4ms white bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.175 * durScale,
      0.002,
      0.115 * gainScale,
      'bandpass',
      (isCancelled ? 5200 : 4100) * pitch,
      (isCancelled ? 2100 : 1450) * pitch,
      2.8,
      0.004,
    );

    return this.renderVoice(
      isCancelled ? this.tonesViews[4] : this.tonesViews[3],
      this.noisesViews[1],
      slot,
    );
  }

  playGravityBarricadeBlast(radiusPx?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:gravity_barricade_blast',
      GRAVITY_BARRICADE_BLAST_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 50, 240, 120);
    const radiusNorm = (clampedRadius - 50) / 190;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.84 + radiusNorm * 0.18;
    const durScale = 0.9 + radiusNorm * 0.22;

    // Magnetic gravity-well inward suction riser at t=0 (sine 54 -> 164..190 Hz)
    this.setScratchTone(
      0,
      'sine',
      54 * pitch,
      (164 + radiusNorm * 26) * pitch,
      0.064,
      0.008,
      0.145 * gainScale,
      0,
    );
    // Outward gravity-collapse sub-bass blast drop (+58ms sine 176..158 -> 31 Hz)
    this.setScratchTone(
      1,
      'sine',
      (176 - radiusNorm * 18) * pitch,
      31 * pitch,
      0.23 * durScale,
      0.002,
      0.22 * gainScale,
      0.058,
    );
    // Metallic barricade resonant rail hum (+48ms triangle high-Q bandpass)
    this.setScratchTone(
      2,
      'triangle',
      (460 + radiusNorm * 70) * pitch,
      (285 + radiusNorm * 35) * pitch,
      0.24 * durScale,
      0.003,
      0.11 * gainScale,
      0.048,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      (720 + radiusNorm * 140) * pitch,
      340 * pitch,
      4.8,
    );
    // High magnetic-coil metallic tension overtone (+60ms square high-Q bandpass)
    this.setScratchTone(
      3,
      'square',
      (1140 + radiusNorm * 160) * pitch,
      620 * pitch,
      0.125 * durScale,
      0.002,
      0.068 * gainScale,
      0.06,
    );
    this.setScratchToneFilter(3, 'bandpass', 1380 * pitch, 680 * pitch, 5.4);
    // Inward magnetic suction whoosh at t=0 (rising pink bandpass 240 -> 1180 Hz)
    this.setScratchNoise(
      0,
      'pink',
      0.066,
      0.008,
      0.095 * gainScale,
      'bandpass',
      240 * pitch,
      1180 * pitch,
      2.4,
      0,
    );
    // Outward barricade blast pressure tail (+58ms pink lowpass)
    this.setScratchNoise(
      1,
      'pink',
      0.22 * durScale,
      0.002,
      0.135 * gainScale,
      'lowpass',
      (1050 + radiusNorm * 220) * pitch,
      155 * pitch,
      1.4,
      0.058,
    );

    return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
  }

  playKilnDraftWind(durationTicks?: number): boolean {
    this.nextVoicePan = 0;
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:kiln_draft_wind',
      KILN_DRAFT_WIND_THROTTLE_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedTicks = clampFiniteRange(durationTicks, 30, 360, 180);
    const durNorm = (clampedTicks - 30) / 330;
    const pitch = this.nextPitchFactor();
    const durScale = 0.85 + durNorm * 0.32;
    const gainScale = 0.86 + durNorm * 0.14;

    // Warm kiln-chamber ascending resonant core at t=0 (sine lowpass)
    this.setScratchTone(
      0,
      'sine',
      168 * pitch,
      (246 + durNorm * 38) * pitch,
      0.36 * durScale,
      0.032,
      0.125 * gainScale,
      0,
    );
    this.setScratchToneFilter(0, 'lowpass', 360 * pitch, 580 * pitch, 1.8);
    // Hollow kiln-flue warm fifth cavity resonance (+24ms triangle bandpass)
    this.setScratchTone(
      1,
      'triangle',
      252 * pitch,
      (370 + durNorm * 54) * pitch,
      0.33 * durScale,
      0.028,
      0.088 * gainScale,
      0.024,
    );
    this.setScratchToneFilter(1, 'bandpass', 420 * pitch, 680 * pitch, 3.2);
    // Rising thermal updraft filtered wind rush at t=0 (arching pink bandpass)
    this.setScratchNoise(
      0,
      'pink',
      0.42 * durScale,
      0.035,
      0.175 * gainScale,
      'bandpass',
      320 * pitch,
      760 * pitch,
      2.6,
      0,
      0.04,
      (1240 + durNorm * 280) * pitch,
      0.48,
    );
    // Hot flue draft upper air shimmer (+28ms arching white bandpass)
    this.setScratchNoise(
      1,
      'white',
      0.34 * durScale,
      0.026,
      0.085 * gainScale,
      'bandpass',
      1480 * pitch,
      2650 * pitch,
      3.4,
      0.028,
      0,
      3150 * pitch,
      0.52,
    );

    return this.renderVoice(this.tonesViews[2], this.noisesViews[2], slot);
  }

  playShatterBreachCone(hitCount?: number): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:shatter_breach_cone',
      SHATTER_BREACH_CONE_THROTTLE_MS,
      3,
      true,
    );
    if (!slot) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 1, 10, 1);
    const hitNorm = (clampedHits - 1) / 9;
    const pitch = this.nextPitchFactor();
    const gainScale = 0.84 + hitNorm * 0.18;
    const durScale = 0.9 + hitNorm * 0.18;
    const sharpScale = 1.0 + hitNorm * 0.22;

    // Crisp crystalline shield-breach fracture snap at t=0 (triangle high-Q bandpass)
    this.setScratchTone(
      0,
      'triangle',
      2480 * sharpScale * pitch,
      1120 * sharpScale * pitch,
      0.062 * durScale,
      0.001,
      0.145 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      'bandpass',
      2950 * sharpScale * pitch,
      1380 * pitch,
      4.6 + hitNorm * 1.2,
    );
    // Directional piercing cone breach punch at t=0 (sawtooth bandpass)
    this.setScratchTone(
      1,
      'sawtooth',
      (680 + hitNorm * 140) * pitch,
      (195 + hitNorm * 30) * pitch,
      0.115 * durScale,
      0.001,
      0.115 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      1,
      'bandpass',
      (1420 + hitNorm * 320) * pitch,
      420 * pitch,
      2.6,
    );
    // Crystalline shard splinter ring (+20ms sine high-Q bandpass)
    this.setScratchTone(
      2,
      'sine',
      3240 * sharpScale * pitch,
      1960 * sharpScale * pitch,
      0.135 * durScale,
      0.001,
      (0.095 + hitNorm * 0.03) * gainScale,
      0.02,
    );
    this.setScratchToneFilter(
      2,
      'bandpass',
      3520 * sharpScale * pitch,
      2100 * pitch,
      5.2,
    );
    // Directional fan wind-rip and shard debris sweep (+4ms white bandpass)
    this.setScratchNoise(
      0,
      'white',
      0.175 * durScale,
      0.002,
      0.145 * gainScale,
      'bandpass',
      (5400 + hitNorm * 900) * pitch,
      (1650 + hitNorm * 250) * pitch,
      2.6 + hitNorm * 0.8,
      0.004,
    );
    // Secondary flying crystalline shrapnel hiss tail (+32ms white highpass)
    this.setScratchNoise(
      1,
      'white',
      0.145 * durScale,
      0.002,
      (0.085 + hitNorm * 0.025) * gainScale,
      'highpass',
      (4600 + hitNorm * 700) * pitch,
      2300 * pitch,
      2.2,
      0.032,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
  }

  playFilamentSpawn(): boolean {
    if (!this.canSynthesize()) {
      return false;
    }

    const slot = this.prepareVoiceSlot(
      'card:filament_spawn',
      FILAMENT_SPAWN_THROTTLE_MS,
      2,
      true,
    );
    if (!slot) {
      return false;
    }

    const pitch = this.nextPitchFactor();

    // Taut incandescent wire arc-pull rising tension at t=0 (sawtooth high-Q bandpass)
    this.setScratchTone(0, 'sawtooth', 1180 * pitch, 2240 * pitch, 0.125, 0.002, 0.105, 0);
    this.setScratchToneFilter(0, 'bandpass', 1480 * pitch, 2780 * pitch, 6.2);
    // High-Q metallic electric filament twang ring (+16ms triangle bandpass)
    this.setScratchTone(1, 'triangle', 2760 * pitch, 2080 * pitch, 0.145, 0.001, 0.092, 0.016);
    this.setScratchToneFilter(1, 'bandpass', 3120 * pitch, 2240 * pitch, 6.8);
    // Incandescent filament core electric sing overtone (+30ms sine)
    this.setScratchTone(2, 'sine', 1840 * pitch, 2420 * pitch, 0.12, 0.002, 0.072, 0.03);
    // Fine electric arc micro-sparks burst (+2ms white highpass)
    this.setScratchNoise(
      0,
      'white',
      0.095,
      0.001,
      0.095,
      'highpass',
      5400 * pitch,
      3200 * pitch,
      3.2,
      0.002,
    );

    return this.renderVoice(this.tonesViews[3], this.noisesViews[1], slot);
  }

  pruneExpired(): number {
    if (this.disposed) {
      return 0;
    }
    const before = this.activeVoiceHandles.length + this.fadingVoiceHandles.length;
    const nowSec = this.getSafeCurrentTime();
    this.syncAudioClock(nowSec);
    this.pruneExpiredVoices(nowSec);
    const after = this.activeVoiceHandles.length + this.fadingVoiceHandles.length;
    return Math.max(0, before - after);
  }

  stopAllVoices(): void {
    if (this.disposed) {
      return;
    }
    let activeGuard = this.activeVoiceHandles.length + 1;
    while (this.activeVoiceHandles.length > 0 && activeGuard > 0) {
      activeGuard -= 1;
      const handle = this.activeVoiceHandles[this.activeVoiceHandles.length - 1];
      if (handle !== undefined) {
        this.releaseVoiceRecord(handle, true);
      } else {
        this.activeVoiceHandles.pop();
      }
    }
    let fadingGuard = this.fadingVoiceHandles.length + 1;
    while (this.fadingVoiceHandles.length > 0 && fadingGuard > 0) {
      fadingGuard -= 1;
      const handle = this.fadingVoiceHandles[this.fadingVoiceHandles.length - 1];
      if (handle !== undefined) {
        this.releaseVoiceRecord(handle, true);
      } else {
        this.fadingVoiceHandles.pop();
      }
    }
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;
  }

  resetRun(): void {
    if (this.disposed) {
      return;
    }
    this.lastPlayedMs.clear();
    this.lastBunkerAlertTier = 0;
    this.nextVoicePan = 0;
    this.musicHeavyDuckUntilSec = 0;
    this.musicHeavyDuckRawUntilSec = 0;
    this.stopAllVoices();
    this.lastPlayedMs.clear();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.isUnlocked = false;
    this.unlockAttemptToken += 1;
    this.resumeInFlightToken = 0;
    this.lastBunkerAlertTier = 0;
    this.clearPendingMixPreviewCue();

    for (let i = this.activeVoiceHandles.length - 1; i >= 0; i -= 1) {
      const handle = this.activeVoiceHandles[i];
      if (handle !== undefined) {
        this.releaseVoiceRecord(handle, true);
      }
    }
    this.activeVoiceHandles.length = 0;
    for (let i = this.fadingVoiceHandles.length - 1; i >= 0; i -= 1) {
      const handle = this.fadingVoiceHandles[i];
      if (handle !== undefined) {
        this.releaseVoiceRecord(handle, true);
      }
    }
    this.fadingVoiceHandles.length = 0;
    this.activeBossClimaxHandle = null;
    this.activeBossClimaxGeneration = 0;
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;
    this.peakActiveVoices = 0;
    this.preemptCount = 0;
    this.lastPlayedMs.clear();

    const ctxToClose = this.ctx;
    if (this.musicEngine !== null) {
      this.musicEngine.dispose();
      this.musicEngine = null;
    }
    this.musicSuspendedByHost = false;
    this.musicHeavyDuckUntilSec = 0;
    this.musicHeavyDuckRawUntilSec = 0;
    this.nextVoicePan = 0;
    safeDisconnect(this.voiceBus);
    safeDisconnect(this.compressor);
    safeDisconnect(this.masterGain);
    this.teardownGraphReferences();

    if (ctxToClose && ctxToClose.state !== 'closed') {
      try {
        void Promise.resolve(ctxToClose.close()).catch(() => undefined);
      } catch {
        // Ignore synchronous close error.
      }
    }
  }

  private initializeGraph(ctx: AudioContextLike): void {
    const now = sanitizeAudioTimeSec(ctx.currentTime, MAX_SAFE_AUDIO_TIME_SEC);

    let voiceBus: GainNodeLike | null = null;
    let compressor: DynamicsCompressorNodeLike | null = null;
    let masterGain: GainNodeLike | null = null;

    try {
      voiceBus = ctx.createGain();
      voiceBus.gain.value = 1;
      voiceBus.gain.setValueAtTime(1, now);

      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.threshold.setValueAtTime(-10, now);
      compressor.knee.value = 12;
      compressor.knee.setValueAtTime(12, now);
      compressor.ratio.value = 6;
      compressor.ratio.setValueAtTime(6, now);
      compressor.attack.value = 0.003;
      compressor.attack.setValueAtTime(0.003, now);
      compressor.release.value = 0.12;
      compressor.release.setValueAtTime(0.12, now);

      masterGain = ctx.createGain();
      const initialGain = this.effectiveMasterGain();
      masterGain.gain.value = initialGain;
      masterGain.gain.setValueAtTime(initialGain, now);
      this.lastMasterRampStartTime = now;
      this.lastMasterRampStartGain = initialGain;
      this.lastMasterRampEndTime = now;
      this.lastMasterRampEndGain = initialGain;
      this.lastObservedTimeSec = now;

      voiceBus.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      const sampleRate =
        Number.isFinite(ctx.sampleRate) && ctx.sampleRate >= 1000
          ? Math.round(ctx.sampleRate)
          : 44100;
      const bufferLength = Math.max(256, Math.round(sampleRate * NOISE_BUFFER_DURATION_SEC));

      const whiteBuffer = ctx.createBuffer(1, bufferLength, sampleRate);
      const pinkBuffer = ctx.createBuffer(1, bufferLength, sampleRate);
      this.populateNoiseBuffers(whiteBuffer, pinkBuffer);

      this.ctx = ctx;
      this.voiceBus = voiceBus;
      this.compressor = compressor;
      this.masterGain = masterGain;
      this.whiteNoiseBuffer = whiteBuffer;
      this.pinkNoiseBuffer = pinkBuffer;
      this.lastPlayedMs.clear();
      this.lastBunkerAlertTier = 0;
    } catch (err) {
      safeDisconnect(voiceBus);
      safeDisconnect(compressor);
      safeDisconnect(masterGain);
      throw err;
    }
  }

  private teardownGraphReferences(): void {
    if (this.musicEngine !== null) {
      this.musicEngine.dispose();
      this.musicEngine = null;
    }
    this.musicSuspendedByHost = false;
    this.musicHeavyDuckUntilSec = 0;
    this.musicHeavyDuckRawUntilSec = 0;
    this.nextVoicePan = 0;
    this.lastBunkerAlertTier = 0;
    this.activeVoiceHandles.length = 0;
    this.fadingVoiceHandles.length = 0;
    this.activeBossClimaxHandle = null;
    this.activeBossClimaxGeneration = 0;
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;
    this.resetVoiceRecordPool(true);
    this.ctx = null;
    this.voiceBus = null;
    this.compressor = null;
    this.masterGain = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
    this.lastObservedTimeSec = 0;
  }

  private populateNoiseBuffers(
    whiteBuffer: AudioBufferLike,
    pinkBuffer: AudioBufferLike,
  ): void {
    let localState = (this.baseSeed ^ NOISE_BUFFER_SEED_SALT) >>> 0;

    const whiteData = whiteBuffer.getChannelData(0);
    for (let i = 0; i < whiteData.length; i += 1) {
      localState = (localState + 0x6d2b79f5) >>> 0;
      let t = localState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      whiteData[i] = (((t ^ (t >>> 14)) >>> 0) / 0x100000000) * 2 - 1;
    }

    const pinkData = pinkBuffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < pinkData.length; i += 1) {
      localState = (localState + 0x6d2b79f5) >>> 0;
      let t = localState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const white = (((t ^ (t >>> 14)) >>> 0) / 0x100000000) * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
      pinkData[i] = sample < -1 ? -1 : sample > 1 ? 1 : sample;
    }
  }

  private effectiveMasterGain(): number {
    return this.currentSettings.muted ? 0 : this.currentSettings.masterVolume;
  }

  private sampleCurrentMasterGain(now: number): number {
    if (now <= this.lastMasterRampStartTime) {
      return this.lastMasterRampStartGain;
    }
    if (
      now >= this.lastMasterRampEndTime ||
      this.lastMasterRampEndTime <= this.lastMasterRampStartTime
    ) {
      return this.lastMasterRampEndGain;
    }
    const progress =
      (now - this.lastMasterRampStartTime) /
      (this.lastMasterRampEndTime - this.lastMasterRampStartTime);
    return clamp01(
      this.lastMasterRampStartGain +
        (this.lastMasterRampEndGain - this.lastMasterRampStartGain) * progress,
    );
  }

  private applyMasterGainRamp(): void {
    if (!this.ctx || !this.masterGain || this.ctx.state === 'closed') {
      return;
    }
    const now = this.getSafeCurrentTime();
    this.syncAudioClock(now, false);
    const target = this.effectiveMasterGain();

    if (this.ctx.state !== 'running') {
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(target, now);
        this.masterGain.gain.value = target;

        this.lastMasterRampStartTime = now;
        this.lastMasterRampStartGain = target;
        this.lastMasterRampEndTime = now;
        this.lastMasterRampEndGain = target;
      } catch {
        // Degrade silently so HUD mute/volume toggles never throw into UI handlers.
      }
      return;
    }

    const current = this.sampleCurrentMasterGain(now);
    const rampEnd = now + MUTE_RAMP_SEC;

    try {
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(current, now);
      this.masterGain.gain.linearRampToValueAtTime(target, rampEnd);

      this.lastMasterRampStartTime = now;
      this.lastMasterRampStartGain = current;
      this.lastMasterRampEndTime = rampEnd;
      this.lastMasterRampEndGain = target;
    } catch {
      // Degrade silently so HUD mute/volume toggles never throw into UI handlers.
    }
  }

  private canSynthesize(): boolean {
    const ready =
      !this.disposed &&
      this.isUnlocked &&
      this.ctx !== null &&
      this.voiceBus !== null &&
      this.masterGain !== null &&
      this.ctx.state === 'running' &&
      !this.currentSettings.muted &&
      this.currentSettings.masterVolume > 0;
    if (!ready) {
      this.nextVoicePan = 0;
    }
    return ready;
  }

  private consumeNextVoicePan(): number {
    const pan = this.spatialPanEnabled ? this.nextVoicePan : 0;
    this.nextVoicePan = 0;
    return Number.isFinite(pan) ? pan : 0;
  }

  private getSafeCurrentTime(): number {
    return sanitizeAudioTimeSec(this.ctx?.currentTime ?? 0, MAX_SAFE_AUDIO_TIME_SEC);
  }

  private getMaxFreqHz(): number {
    const sr = this.ctx?.sampleRate ?? 44100;
    return Number.isFinite(sr) && sr >= 1000 ? sr * 0.45 : 20000;
  }

  private nextRandom(): number {
    const nextState = (this.rngState + 0x6d2b79f5) >>> 0;
    this.rngState = nextState;
    let t = nextState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  }

  private nextPitchFactor(): number {
    return 0.95 + this.nextRandom() * 0.1;
  }

  private nextBufferOffset(buffer: AudioBufferLike): number {
    if (buffer.sampleRate <= 0 || buffer.length <= 0) {
      return 0;
    }
    const durationSec = buffer.length / buffer.sampleRate;
    if (!Number.isFinite(durationSec) || durationSec <= 0.01) {
      return 0;
    }
    return this.nextRandom() * durationSec * 0.75;
  }

  private createPooledVoiceRecord(poolIndex: number): PooledVoiceRecord {
    const scheduledSources = new Array<PooledSourceEntry>(INITIAL_POOLED_SOURCE_CAPACITY);
    const gainEnvelopes = new Array<MutableGainEnvelopeSlot>(INITIAL_POOLED_SOURCE_CAPACITY);
    const record: PooledVoiceRecord = {
      poolIndex,
      nodes: [],
      gainNodes: [],
      gainEnvelopes,
      scheduledSources,
      startedSources: [],
      envelopeCount: 0,
      scheduledCount: 0,
      remainingSources: 0,
      generation: 0,
      epoch: 0,
      inUse: false,
      released: true,
      fadingOut: false,
      tag: '',
      category: VOICE_CATEGORY_OTHER,
      priority: 1,
      startedAtSec: 0,
      expiresAtSec: 0,
      fadeStartedAtSec: 0,
      panner: null,
      panRecentered: false,
    };
    for (let i = 0; i < INITIAL_POOLED_SOURCE_CAPACITY; i += 1) {
      scheduledSources[i] = this.createPooledSourceEntry(record, i);
      gainEnvelopes[i] = this.createPooledGainEnvelopeSlot();
    }
    return record;
  }

  private createPooledGainEnvelopeSlot(): MutableGainEnvelopeSlot {
    return {
      gainNode: null,
      startTime: 0,
      attackEnd: 0,
      sustainEnd: 0,
      expEnd: 0,
      endTime: 0,
      peakGain: 0,
    };
  }

  private appendGainEnvelope(
    record: PooledVoiceRecord,
    gainNode: GainNodeLike,
    startTime: number,
    attackEnd: number,
    sustainEnd: number,
    expEnd: number,
    endTime: number,
    peakGain: number,
  ): void {
    const idx = record.envelopeCount;
    const envelopes = record.gainEnvelopes;
    while (envelopes.length <= idx) {
      envelopes.push(this.createPooledGainEnvelopeSlot());
    }
    const env = envelopes[idx]!;
    env.gainNode = gainNode;
    env.startTime = startTime;
    env.attackEnd = attackEnd;
    env.sustainEnd = sustainEnd;
    env.expEnd = expEnd;
    env.endTime = endTime;
    env.peakGain = peakGain;
    record.envelopeCount = idx + 1;
  }

  private createPooledSourceEntry(
    record: PooledVoiceRecord,
    sourceIndex: number,
  ): PooledSourceEntry {
    const onEndedByEpoch = new Array<AudioEndedHandler>(ONENDED_EPOCH_COUNT);
    for (let epoch = 0; epoch < ONENDED_EPOCH_COUNT; epoch += 1) {
      onEndedByEpoch[epoch] = this.createPooledSourceEndedHandler(record, sourceIndex, epoch);
    }
    return {
      kind: 'oscillator',
      source: null,
      bufferSource: null,
      startTime: 0,
      stopTime: 0,
      bufferOffset: 0,
      ended: false,
      onEndedByEpoch,
    };
  }

  private createPooledSourceEndedHandler(
    record: PooledVoiceRecord,
    sourceIndex: number,
    expectedEpoch: number,
  ): AudioEndedHandler {
    const engine = this;
    return function onPooledSourceEnded(this: unknown, ev?: unknown): void {
      if (!record.inUse || record.released || record.epoch !== expectedEpoch) {
        return;
      }
      if (sourceIndex >= record.scheduledCount) {
        return;
      }
      const entry = record.scheduledSources[sourceIndex];
      if (entry === undefined || entry.ended || entry.source === null) {
        return;
      }
      if (ev !== undefined && ev !== null && typeof ev === 'object' && 'target' in ev) {
        const target = (ev as { readonly target?: unknown }).target;
        if (target !== undefined && target !== entry.source) {
          return;
        }
      }
      if (
        this !== undefined &&
        this !== null &&
        typeof this === 'object' &&
        'disconnect' in this &&
        'start' in this &&
        this !== entry.source
      ) {
        return;
      }

      const currentGeneration = record.generation;
      entry.ended = true;
      const src = entry.source;
      entry.source = null;
      entry.bufferSource = null;
      src.onended = null;
      record.remainingSources -= 1;
      const shouldRelease = record.remainingSources <= 0;
      safeDisconnect(src);

      if (
        shouldRelease &&
        record.inUse &&
        !record.released &&
        record.generation === currentGeneration
      ) {
        engine.releaseVoiceRecord(record, false);
      }
    };
  }

  private acquireVoiceRecord(): PooledVoiceRecord | null {
    while (this.freeVoiceCount === 0 && this.fadingVoiceHandles.length > 0 && !this.disposed) {
      const oldestFading = this.findOldestFadingVoiceHandle();
      if (oldestFading === null) {
        break;
      }
      this.removeFadingVoiceHandle(oldestFading);
      if (oldestFading.inUse && !oldestFading.released) {
        this.releaseVoiceRecord(oldestFading, true);
      }
    }
    if (this.disposed || this.freeVoiceCount === 0) {
      return null;
    }
    const capacity = this.freeVoiceQueue.length;
    const record = this.freeVoiceQueue[this.freeVoiceHead]!;
    this.freeVoiceHead += 1;
    if (this.freeVoiceHead >= capacity) {
      this.freeVoiceHead = 0;
    }
    this.freeVoiceCount -= 1;

    record.generation += 1;
    record.epoch = (record.epoch + 1) & ONENDED_EPOCH_MASK;
    record.inUse = true;
    record.released = false;
    record.fadingOut = false;
    record.envelopeCount = 0;
    record.scheduledCount = 0;
    record.remainingSources = 0;
    record.nodes.length = 0;
    record.gainNodes.length = 0;
    record.startedSources.length = 0;
    record.tag = '';
    record.category = VOICE_CATEGORY_OTHER;
    record.priority = 1;
    record.startedAtSec = 0;
    record.expiresAtSec = 0;
    record.fadeStartedAtSec = 0;
    record.panner = null;
    record.panRecentered = false;
    return record;
  }

  private returnVoiceRecordToPool(record: PooledVoiceRecord): void {
    if (!record.inUse) {
      return;
    }
    record.inUse = false;
    record.released = true;
    record.fadingOut = false;
    const envelopes = record.gainEnvelopes;
    for (let j = 0; j < record.envelopeCount; j += 1) {
      const env = envelopes[j];
      if (env !== undefined) {
        env.gainNode = null;
      }
    }
    record.envelopeCount = 0;
    record.scheduledCount = 0;
    record.remainingSources = 0;
    record.nodes.length = 0;
    record.gainNodes.length = 0;
    record.startedSources.length = 0;
    record.tag = '';
    record.category = VOICE_CATEGORY_OTHER;
    record.fadeStartedAtSec = 0;
    record.panner = null;
    record.panRecentered = false;

    const capacity = this.freeVoiceQueue.length;
    if (this.freeVoiceCount < capacity) {
      this.freeVoiceQueue[this.freeVoiceTail] = record;
      this.freeVoiceTail += 1;
      if (this.freeVoiceTail >= capacity) {
        this.freeVoiceTail = 0;
      }
      this.freeVoiceCount += 1;
    }
  }

  private ensurePooledSourceEntry(record: PooledVoiceRecord, index: number): PooledSourceEntry {
    const entries = record.scheduledSources;
    while (entries.length <= index) {
      entries.push(this.createPooledSourceEntry(record, entries.length));
    }
    return entries[index]!;
  }

  private pushPooledOscillatorSource(
    record: PooledVoiceRecord,
    source: OscillatorNodeLike,
    startTime: number,
    stopTime: number,
  ): PooledSourceEntry {
    const idx = record.scheduledCount;
    const entry = this.ensurePooledSourceEntry(record, idx);
    entry.kind = 'oscillator';
    entry.source = source;
    entry.bufferSource = null;
    entry.startTime = startTime;
    entry.stopTime = stopTime;
    entry.bufferOffset = 0;
    entry.ended = false;
    record.scheduledCount = idx + 1;
    return entry;
  }

  private pushPooledBufferSource(
    record: PooledVoiceRecord,
    source: AudioBufferSourceNodeLike,
    startTime: number,
    stopTime: number,
    bufferOffset: number,
  ): PooledSourceEntry {
    const idx = record.scheduledCount;
    const entry = this.ensurePooledSourceEntry(record, idx);
    entry.kind = 'buffer';
    entry.source = source;
    entry.bufferSource = source;
    entry.startTime = startTime;
    entry.stopTime = stopTime;
    entry.bufferOffset = bufferOffset;
    entry.ended = false;
    record.scheduledCount = idx + 1;
    return entry;
  }

  private releaseVoiceRecord(record: PooledVoiceRecord, stopSources: boolean): void {
    if (record.released || !record.inUse) {
      return;
    }
    record.released = true;
    record.fadingOut = false;
    record.generation += 1;
    if (this.activeBossClimaxHandle === record) {
      this.activeBossClimaxHandle = null;
      this.activeBossClimaxGeneration = 0;
    }
    this.removeActiveVoiceHandle(record);
    this.removeFadingVoiceHandle(record);

    const sources = record.scheduledSources;
    const sourceCount = record.scheduledCount;
    for (let i = 0; i < sourceCount; i += 1) {
      const entry = sources[i];
      if (entry !== undefined) {
        const src = entry.source;
        entry.source = null;
        entry.bufferSource = null;
        entry.ended = false;
        if (src !== null) {
          src.onended = null;
          if (stopSources) {
            safeStop(src);
          }
          safeDisconnect(src);
        }
      }
    }
    const nodes = record.nodes;
    for (let i = 0; i < nodes.length; i += 1) {
      safeDisconnect(nodes[i]);
    }
    this.returnVoiceRecordToPool(record);
  }

  private abortVoiceRecord(record: PooledVoiceRecord, acquiredGeneration: number): void {
    if (this.disposed) {
      this.resetVoiceRecordPool(false);
      return;
    }
    if (!record.inUse || record.generation !== acquiredGeneration) {
      return;
    }
    record.released = true;
    record.generation += 1;
    const sources = record.scheduledSources;
    const sourceCount = record.scheduledCount;
    for (let i = 0; i < sourceCount; i += 1) {
      const entry = sources[i];
      if (entry !== undefined) {
        const src = entry.source;
        entry.source = null;
        entry.bufferSource = null;
        entry.ended = false;
        if (src !== null) {
          src.onended = null;
          safeDisconnect(src);
        }
      }
    }
    const nodes = record.nodes;
    for (let i = 0; i < nodes.length; i += 1) {
      safeDisconnect(nodes[i]);
    }
    this.returnVoiceRecordToPool(record);
  }

  private resetVoiceRecordPool(stopSources: boolean): void {
    const pool = this.voiceRecordPool;
    const capacity = pool.length;
    for (let i = 0; i < capacity; i += 1) {
      const record = pool[i];
      if (record === undefined) {
        continue;
      }
      record.released = true;
      record.generation += 1;
      const sources = record.scheduledSources;
      for (let j = 0; j < sources.length; j += 1) {
        const entry = sources[j];
        if (entry !== undefined) {
          const src = entry.source;
          entry.source = null;
          entry.bufferSource = null;
          entry.ended = false;
          if (src !== null) {
            src.onended = null;
            if (stopSources) {
              safeStop(src);
            }
            safeDisconnect(src);
          }
        }
      }
      const nodes = record.nodes;
      for (let j = 0; j < nodes.length; j += 1) {
        safeDisconnect(nodes[j]);
      }
      const envelopes = record.gainEnvelopes;
      for (let j = 0; j < envelopes.length; j += 1) {
        const env = envelopes[j];
        if (env !== undefined) {
          env.gainNode = null;
        }
      }
      record.envelopeCount = 0;
      record.scheduledCount = 0;
      record.remainingSources = 0;
      record.nodes.length = 0;
      record.gainNodes.length = 0;
      record.startedSources.length = 0;
      record.tag = '';
      record.category = VOICE_CATEGORY_OTHER;
      record.fadeStartedAtSec = 0;
      record.panner = null;
      record.panRecentered = false;
      record.fadingOut = false;
      record.inUse = false;
      this.freeVoiceQueue[i] = record;
    }
    this.fadingVoiceHandles.length = 0;
    this.activeBossClimaxHandle = null;
    this.activeBossClimaxGeneration = 0;
    this.freeVoiceHead = 0;
    this.freeVoiceTail = 0;
    this.freeVoiceCount = capacity;
  }

  private isBossClimaxActive(): boolean {
    const climaxHandle = this.activeBossClimaxHandle;
    if (climaxHandle === null) {
      return false;
    }
    const nowSec = this.getSafeCurrentTime();
    this.syncAudioClock(nowSec);
    this.pruneExpiredVoices(nowSec);
    if (
      this.activeBossClimaxHandle === null ||
      climaxHandle.released ||
      !climaxHandle.inUse ||
      climaxHandle.fadingOut ||
      climaxHandle.generation !== this.activeBossClimaxGeneration ||
      climaxHandle.tag !== 'kill:boss' ||
      !this.hasActiveVoiceHandle(climaxHandle)
    ) {
      this.activeBossClimaxHandle = null;
      this.activeBossClimaxGeneration = 0;
      return false;
    }
    return true;
  }

  private hasActiveVoiceHandle(handle: PooledVoiceRecord): boolean {
    const handles = this.activeVoiceHandles;
    for (let i = 0; i < handles.length; i += 1) {
      if (handles[i] === handle) {
        return true;
      }
    }
    return false;
  }

  private removeActiveVoiceHandle(handle: PooledVoiceRecord): boolean {
    if (this.activeBossClimaxHandle === handle) {
      this.activeBossClimaxHandle = null;
      this.activeBossClimaxGeneration = 0;
    }
    const handles = this.activeVoiceHandles;
    for (let i = 0; i < handles.length; i += 1) {
      if (handles[i] === handle) {
        const lastHandle = handles.pop();
        if (lastHandle !== undefined && i < handles.length) {
          handles[i] = lastHandle;
        }
        return true;
      }
    }
    return false;
  }

  private removeFadingVoiceHandle(handle: PooledVoiceRecord): boolean {
    const handles = this.fadingVoiceHandles;
    for (let i = 0; i < handles.length; i += 1) {
      if (handles[i] === handle) {
        const lastHandle = handles.pop();
        if (lastHandle !== undefined && i < handles.length) {
          handles[i] = lastHandle;
        }
        return true;
      }
    }
    return false;
  }

  private findOldestFadingVoiceHandle(): PooledVoiceRecord | null {
    const handles = this.fadingVoiceHandles;
    let oldest: PooledVoiceRecord | null = null;
    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i];
      if (handle === undefined) {
        continue;
      }
      if (oldest === null || handle.expiresAtSec < oldest.expiresAtSec) {
        oldest = handle;
      }
    }
    return oldest;
  }

  private fadeOutVoiceRecord(record: PooledVoiceRecord, nowSec: number): void {
    if (record.released || !record.inUse || record.fadingOut) {
      return;
    }
    const safeNow = Number.isFinite(nowSec) && nowSec >= 0 ? nowSec : 0;
    const currentCtxTime = this.getSafeCurrentTime();
    const fadeStart = safeNow > currentCtxTime ? safeNow : currentCtxTime;
    const fadeEnd = fadeStart + TAIL_FADE_SEC;
    const fadeStopAt = fadeStart + PREEMPT_STOP_OFFSET_SEC;
    const recordGen = record.generation;

    const gainNodes = record.gainNodes;
    const gainEnvelopes = record.gainEnvelopes;
    const envelopeCount = record.envelopeCount;
    let rampedGainCount = 0;
    for (let i = 0; i < gainNodes.length; i += 1) {
      const gainNode = gainNodes[i];
      let env: MutableGainEnvelopeSlot | undefined;
      if (gainNode !== undefined) {
        if (i < envelopeCount && gainEnvelopes[i]?.gainNode === gainNode) {
          env = gainEnvelopes[i];
        } else {
          for (let j = 0; j < envelopeCount; j += 1) {
            if (gainEnvelopes[j]?.gainNode === gainNode) {
              env = gainEnvelopes[j];
              break;
            }
          }
        }
      }
      if (gainNode !== undefined && rampGainNodeToZero(gainNode, fadeStart, fadeEnd, env)) {
        rampedGainCount += 1;
      }
      if (
        this.disposed ||
        record.released ||
        !record.inUse ||
        record.fadingOut ||
        record.generation !== recordGen
      ) {
        return;
      }
    }

    this.preemptCount += 1;

    if (gainNodes.length === 0 || rampedGainCount < gainNodes.length) {
      this.releaseVoiceRecord(record, true);
      return;
    }

    record.fadingOut = true;
    record.fadeStartedAtSec = fadeStart;
    record.expiresAtSec = fadeStart + PREEMPT_EXPIRE_OFFSET_SEC;
    this.removeActiveVoiceHandle(record);
    this.fadingVoiceHandles.push(record);

    const sources = record.scheduledSources;
    const sourceCount = record.scheduledCount;
    let scheduledSourceCount = 0;
    for (let i = 0; i < sourceCount; i += 1) {
      if (this.disposed || record.released || !record.inUse || record.generation !== recordGen) {
        return;
      }
      const entry = sources[i];
      if (entry === undefined || entry.ended || entry.source === null) {
        continue;
      }
      scheduledSourceCount += 1;
      const minValidStop = entry.startTime + 0.001;
      const desiredStop = fadeStopAt > minValidStop ? fadeStopAt : minValidStop;
      const stopAt = entry.stopTime < desiredStop ? entry.stopTime : desiredStop;
      safeStopAt(entry.source, stopAt);
    }

    if (
      scheduledSourceCount === 0 &&
      !this.disposed &&
      record.inUse &&
      !record.released &&
      record.generation === recordGen
    ) {
      this.releaseVoiceRecord(record, false);
    }
  }

  private syncAudioClock(nowSec: number, reanchorMasterGain = true): void {
    if (nowSec < this.lastObservedTimeSec) {
      this.lastObservedTimeSec = nowSec;
      this.lastPlayedMs.clear();
      this.lastBunkerAlertTier = 0;
      this.musicHeavyDuckUntilSec = 0;
      this.musicHeavyDuckRawUntilSec = 0;
      this.lastMasterRampStartTime = nowSec;
      this.lastMasterRampEndTime = nowSec;
      if (reanchorMasterGain) {
        const settledGain = this.effectiveMasterGain();
        this.lastMasterRampStartGain = settledGain;
        this.lastMasterRampEndGain = settledGain;
        if (this.masterGain !== null && this.ctx !== null && this.ctx.state !== 'closed') {
          try {
            this.masterGain.gain.cancelScheduledValues(nowSec);
            this.masterGain.gain.setValueAtTime(settledGain, nowSec);
            this.masterGain.gain.value = settledGain;
          } catch {
            // Ignore scheduling errors on closed or invalid audio context state.
          }
        }
      } else {
        this.lastMasterRampStartGain = this.lastMasterRampEndGain;
      }
      const fading = this.fadingVoiceHandles;
      for (let i = fading.length - 1; i >= 0; i -= 1) {
        const handle = fading[i];
        if (handle !== undefined) {
          this.releaseVoiceRecord(handle, true);
        }
      }
      fading.length = 0;
      this.pruneExpiredVoices(nowSec);
      return;
    }
    this.lastObservedTimeSec = nowSec;
  }

  private attachOptionalVoicePanner(
    ctx: AudioContextLike,
    voiceBus: GainNodeLike,
    record: PooledVoiceRecord,
    voicePan: number,
    nowSec: number,
  ): AudioNodeLike {
    if (
      this.spatialPanEnabled &&
      Number.isFinite(voicePan) &&
      voicePan !== 0 &&
      typeof ctx.createStereoPanner === 'function'
    ) {
      const panner = ctx.createStereoPanner();
      record.nodes.push(panner);
      record.panner = panner;
      record.panRecentered = false;
      panner.pan.value = voicePan;
      panner.pan.setValueAtTime(voicePan, nowSec);
      panner.connect(voiceBus);
      return panner;
    }
    return voiceBus;
  }

  private pruneExpiredVoices(nowSec: number): void {
    const handles = this.activeVoiceHandles;
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      const handle = handles[i];
      if (handle === undefined) {
        continue;
      }
      if (nowSec < handle.startedAtSec) {
        this.releaseVoiceRecord(handle, true);
      } else if (nowSec >= handle.expiresAtSec) {
        this.releaseVoiceRecord(handle, false);
      }
    }
    const fading = this.fadingVoiceHandles;
    for (let i = fading.length - 1; i >= 0; i -= 1) {
      const handle = fading[i];
      if (handle === undefined) {
        continue;
      }
      if (nowSec < handle.fadeStartedAtSec || nowSec >= handle.expiresAtSec) {
        this.releaseVoiceRecord(handle, true);
      }
    }
  }

  private isBetterPreemptionCandidate(
    handle: PooledVoiceRecord,
    current: PooledVoiceRecord | null,
  ): boolean {
    if (current === null) {
      return true;
    }
    if (handle.priority !== current.priority) {
      return handle.priority < current.priority;
    }
    if (handle.startedAtSec !== current.startedAtSec) {
      return handle.startedAtSec < current.startedAtSec;
    }
    return handle.expiresAtSec < current.expiresAtSec;
  }

  private findPreemptionCandidate(priority: VoicePriority): PooledVoiceRecord | null {
    const handles = this.activeVoiceHandles;
    let fallbackCandidate: PooledVoiceRecord | null = null;

    if (this.maxVoices >= 8) {
      let fireCount = 0;
      let hitCount = 0;
      for (let i = 0; i < handles.length; i += 1) {
        const handle = handles[i];
        if (handle === undefined) {
          continue;
        }
        if (handle.category === VOICE_CATEGORY_FIRE) {
          fireCount += 1;
        } else if (handle.category === VOICE_CATEGORY_HIT) {
          hitCount += 1;
        }
      }

      const fireOverBudget = fireCount > this.fireCategoryBudget;
      const hitOverBudget = hitCount > this.hitCategoryBudget;
      let overBudgetCandidate: PooledVoiceRecord | null = null;

      for (let i = 0; i < handles.length; i += 1) {
        const handle = handles[i];
        if (handle === undefined || handle.priority >= priority) {
          continue;
        }
        const isOverBudget =
          (fireOverBudget && handle.category === VOICE_CATEGORY_FIRE) ||
          (hitOverBudget && handle.category === VOICE_CATEGORY_HIT);
        if (isOverBudget && this.isBetterPreemptionCandidate(handle, overBudgetCandidate)) {
          overBudgetCandidate = handle;
        }
        if (this.isBetterPreemptionCandidate(handle, fallbackCandidate)) {
          fallbackCandidate = handle;
        }
      }

      return overBudgetCandidate !== null &&
        (fallbackCandidate === null || overBudgetCandidate.priority <= fallbackCandidate.priority)
        ? overBudgetCandidate
        : fallbackCandidate;
    }

    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i];
      if (handle === undefined || handle.priority >= priority) {
        continue;
      }
      if (this.isBetterPreemptionCandidate(handle, fallbackCandidate)) {
        fallbackCandidate = handle;
      }
    }
    return fallbackCandidate;
  }

  private prepareVoiceSlot(
    throttleKey: string,
    throttleMs: number,
    priority: VoicePriority,
    singleVoice = false,
  ): PreparedVoiceSlot | null {
    const voicePan = this.consumeNextVoicePan();
    const nowSec = this.getSafeCurrentTime();
    this.syncAudioClock(nowSec);
    const nowMs = nowSec * 1000;
    if (throttleMs > 0) {
      const prevMs = this.lastPlayedMs.get(throttleKey);
      if (prevMs !== undefined && nowMs >= prevMs && nowMs - prevMs < throttleMs) {
        this.throttledCount += 1;
        return null;
      }
    }

    this.pruneExpiredVoices(nowSec);

    let preemptCandidate: PooledVoiceRecord | null = null;
    if (singleVoice) {
      const handles = this.activeVoiceHandles;
      for (let i = 0; i < handles.length; i += 1) {
        const handle = handles[i];
        if (handle !== undefined && handle.tag === throttleKey) {
          preemptCandidate = handle;
          break;
        }
      }
    }

    if (preemptCandidate === null && this.activeVoiceHandles.length >= this.maxVoices) {
      preemptCandidate = this.findPreemptionCandidate(priority);
      if (preemptCandidate === null) {
        this.throttledCount += 1;
        return null;
      }
    }

    const slot = this.preparedSlotScratch;
    slot.throttleKey = throttleKey;
    slot.throttleMs = throttleMs;
    slot.priority = priority;
    slot.nowSec = nowSec;
    slot.nowMs = nowMs;
    slot.preemptCandidate = preemptCandidate;
    slot.preemptCandidateGeneration = preemptCandidate !== null ? preemptCandidate.generation : 0;
    slot.pan = voicePan;
    return slot;
  }

  private scheduleADREnvelope(
    gainParam: AudioParamLike,
    startTime: number,
    peakGain: number,
    attackSec: number,
    totalDurationSec: number,
    sustainSec = 0,
    outRecord?: PooledVoiceRecord,
    gainNode?: GainNodeLike,
  ): number {
    const safeStart = sanitizeAudioTimeSec(startTime, MAX_SAFE_SCHEDULE_TIME_SEC);
    const finiteDuration = Number.isFinite(totalDurationSec) ? totalDurationSec : 0.05;
    const safeDuration = Math.max(0.012, finiteDuration);
    const tailSec = Math.min(TAIL_FADE_SEC, safeDuration * 0.25);
    const finiteAttack = Number.isFinite(attackSec) ? attackSec : 0.001;
    const safeAttack = Math.max(0.001, Math.min(finiteAttack, safeDuration - tailSec - 0.002));
    const safePeak = safeExpValue(peakGain);
    const finiteSustain = Number.isFinite(sustainSec) && sustainSec > 0 ? sustainSec : 0;

    const attackEnd = safeStart + safeAttack;
    const maxSustainEnd = safeStart + safeDuration - tailSec - 0.001;
    const sustainEnd = Math.min(maxSustainEnd, attackEnd + finiteSustain);
    const expEnd = safeStart + safeDuration - tailSec;
    const endTime = safeStart + safeDuration;

    gainParam.value = 0;
    gainParam.setValueAtTime(0, safeStart);
    gainParam.linearRampToValueAtTime(safePeak, attackEnd);
    if (sustainEnd > attackEnd) {
      gainParam.setValueAtTime(safePeak, sustainEnd);
    }
    gainParam.exponentialRampToValueAtTime(MIN_EXP_VALUE, expEnd);
    gainParam.linearRampToValueAtTime(0, endTime);

    if (outRecord !== undefined && gainNode !== undefined) {
      this.appendGainEnvelope(
        outRecord,
        gainNode,
        safeStart,
        attackEnd,
        sustainEnd,
        expEnd,
        endTime,
        safePeak,
      );
    }

    return endTime;
  }

  private scheduleFreqParam(
    freqParam: AudioParamLike,
    startTime: number,
    durationSec: number,
    startHz: number,
    endHz?: number,
    midHz?: number,
    midRatio = 0.5,
  ): void {
    const safeStart = sanitizeAudioTimeSec(startTime, MAX_SAFE_SCHEDULE_TIME_SEC);
    const maxHz = this.getMaxFreqHz();
    const sHz = safeFreqHz(startHz, maxHz);
    freqParam.value = sHz;
    freqParam.setValueAtTime(sHz, safeStart);

    const finiteDur = Number.isFinite(durationSec) ? durationSec : 0.05;
    const safeDur = Math.max(0.005, finiteDur);
    if (midHz !== undefined && endHz !== undefined) {
      const finiteRatio = Number.isFinite(midRatio) ? midRatio : 0.5;
      const ratio = Math.min(0.85, Math.max(0.15, finiteRatio));
      const mHz = safeFreqHz(midHz, maxHz);
      const eHz = safeFreqHz(endHz, maxHz);
      freqParam.exponentialRampToValueAtTime(mHz, safeStart + safeDur * ratio);
      freqParam.exponentialRampToValueAtTime(eHz, safeStart + safeDur);
      return;
    }

    if (endHz !== undefined) {
      const eHz = safeFreqHz(endHz, maxHz);
      freqParam.exponentialRampToValueAtTime(eHz, safeStart + safeDur);
    }
  }

  private configureFilter(
    filter: BiquadFilterNodeLike,
    spec: {
      readonly type: BiquadFilterType;
      readonly startHz: number;
      readonly midHz?: number | undefined;
      readonly midRatio?: number | undefined;
      readonly endHz?: number | undefined;
      readonly q: number;
    },
    startTime: number,
    durationSec: number,
  ): void {
    const safeStart = sanitizeAudioTimeSec(startTime, MAX_SAFE_SCHEDULE_TIME_SEC);
    filter.type = spec.type;
    const safeQ = Number.isFinite(spec.q) && spec.q > 0 ? spec.q : 1.0;
    filter.Q.value = safeQ;
    filter.Q.setValueAtTime(safeQ, safeStart);
    this.scheduleFreqParam(
      filter.frequency,
      safeStart,
      durationSec,
      spec.startHz,
      spec.endHz,
      spec.midHz,
      spec.midRatio,
    );
  }

  private setScratchTone(
    idx: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
    shape: AudioToneShape,
    startHz: number,
    endHz: number | undefined,
    durationSec: number,
    attackSec: number,
    peakGain: number,
    startOffsetSec = 0,
    sustainSec = 0,
  ): void {
    const tone = this.toneScratchPool[idx];
    tone.shape = shape;
    tone.startHz = startHz;
    tone.endHz = endHz;
    tone.startOffsetSec = startOffsetSec;
    tone.durationSec = durationSec;
    tone.attackSec = attackSec;
    tone.sustainSec = sustainSec;
    tone.peakGain = peakGain;
    tone.filter = undefined;
  }

  private setScratchToneFilter(
    idx: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8,
    type: BiquadFilterType,
    startHz: number,
    endHz: number | undefined,
    q: number,
    midHz?: number,
    midRatio?: number,
  ): void {
    const flt = this.toneFilterScratchPool[idx];
    flt.type = type;
    flt.startHz = startHz;
    flt.midHz = midHz;
    flt.midRatio = midRatio;
    flt.endHz = endHz;
    flt.q = q;
    this.toneScratchPool[idx].filter = flt;
  }

  private setScratchNoise(
    idx: 0 | 1 | 2 | 3,
    color: 'white' | 'pink',
    durationSec: number,
    attackSec: number,
    peakGain: number,
    filterType: BiquadFilterType,
    filterStartHz: number,
    filterEndHz: number | undefined,
    filterQ: number,
    startOffsetSec = 0,
    sustainSec = 0,
    filterMidHz?: number,
    filterMidRatio?: number,
  ): void {
    const noise = this.noiseScratchPool[idx];
    noise.color = color;
    noise.startOffsetSec = startOffsetSec;
    noise.durationSec = durationSec;
    noise.attackSec = attackSec;
    noise.sustainSec = sustainSec;
    noise.peakGain = peakGain;
    const flt = noise.filter;
    flt.type = filterType;
    flt.startHz = filterStartHz;
    flt.midHz = filterMidHz;
    flt.midRatio = filterMidRatio;
    flt.endHz = filterEndHz;
    flt.q = filterQ;
  }

  private renderVoice(
    tones: readonly ToneLayerSpec[],
    noises: readonly NoiseLayerSpec[],
    slot: PreparedVoiceSlot,
  ): boolean {
    const throttleKey = slot.throttleKey;
    const throttleMs = slot.throttleMs;
    const priority = slot.priority;
    const baseTime = slot.nowSec;
    const nowMs = slot.nowMs;
    const voicePan = slot.pan;
    const preemptCandidate = slot.preemptCandidate;
    const preemptCandidateGeneration = slot.preemptCandidateGeneration;
    this.preparedSlotScratch.preemptCandidate = null;
    this.preparedSlotScratch.preemptCandidateGeneration = 0;

    const ctx = this.ctx;
    const voiceBus = this.voiceBus;
    if (!ctx || !voiceBus) {
      return false;
    }

    const record = this.acquireVoiceRecord();
    if (record === null) {
      if (!this.disposed) {
        this.throttledCount += 1;
      }
      return false;
    }

    const acquiredGeneration = record.generation;
    const nodes = record.nodes;
    const gainNodes = record.gainNodes;

    try {
      const voiceOutput = this.attachOptionalVoicePanner(ctx, voiceBus, record, voicePan, baseTime);

      for (let i = 0; i < tones.length; i += 1) {
        const tone = tones[i]!;
        const offset =
          tone.startOffsetSec !== undefined && Number.isFinite(tone.startOffsetSec)
            ? Math.max(0, tone.startOffsetSec)
            : 0;
        const startTime = baseTime + offset;
        const osc = ctx.createOscillator();
        const entry = this.pushPooledOscillatorSource(
          record,
          osc,
          startTime,
          startTime + STOP_PAD_SEC,
        );
        osc.type = tone.shape;
        this.scheduleFreqParam(osc.frequency, startTime, tone.durationSec, tone.startHz, tone.endHz);

        const gainNode = ctx.createGain();
        nodes.push(gainNode);
        gainNodes.push(gainNode);
        const endTime = this.scheduleADREnvelope(
          gainNode.gain,
          startTime,
          tone.peakGain,
          tone.attackSec,
          tone.durationSec,
          tone.sustainSec ?? 0,
          record,
          gainNode,
        );

        if (tone.filter) {
          const filter = ctx.createBiquadFilter();
          nodes.push(filter);
          this.configureFilter(filter, tone.filter, startTime, tone.durationSec);
          osc.connect(filter);
          filter.connect(gainNode);
        } else {
          osc.connect(gainNode);
        }

        gainNode.connect(voiceOutput);
        entry.stopTime = endTime + STOP_PAD_SEC;
      }

      for (let i = 0; i < noises.length; i += 1) {
        const noise = noises[i]!;
        const buffer = noise.color === 'pink' ? this.pinkNoiseBuffer : this.whiteNoiseBuffer;
        if (!buffer) {
          continue;
        }
        const offset =
          noise.startOffsetSec !== undefined && Number.isFinite(noise.startOffsetSec)
            ? Math.max(0, noise.startOffsetSec)
            : 0;
        const startTime = baseTime + offset;
        const source: AudioBufferSourceNodeLike = ctx.createBufferSource();
        const entry = this.pushPooledBufferSource(
          record,
          source,
          startTime,
          startTime + STOP_PAD_SEC,
          0,
        );
        source.buffer = buffer;
        source.loop = true;

        const filter = ctx.createBiquadFilter();
        nodes.push(filter);
        this.configureFilter(filter, noise.filter, startTime, noise.durationSec);

        const gainNode = ctx.createGain();
        nodes.push(gainNode);
        gainNodes.push(gainNode);
        const endTime = this.scheduleADREnvelope(
          gainNode.gain,
          startTime,
          noise.peakGain,
          noise.attackSec,
          noise.durationSec,
          noise.sustainSec ?? 0,
          record,
          gainNode,
        );

        source.connect(filter);
        filter.connect(gainNode);
        gainNode.connect(voiceOutput);

        entry.stopTime = endTime + STOP_PAD_SEC;
        entry.bufferOffset = this.nextBufferOffset(buffer);
      }

      return this.commitVoice(
        record,
        acquiredGeneration,
        throttleKey,
        throttleMs,
        priority,
        baseTime,
        nowMs,
        preemptCandidate,
        preemptCandidateGeneration,
      );
    } catch {
      this.abortVoiceRecord(record, acquiredGeneration);
      return false;
    }
  }

  private commitVoice(
    record: PooledVoiceRecord,
    acquiredGeneration: number,
    throttleKey: string,
    throttleMs: number,
    priority: VoicePriority,
    nowSec: number,
    nowMs: number,
    preemptCandidate: PooledVoiceRecord | null,
    preemptCandidateGeneration: number,
  ): boolean {
    if (this.disposed) {
      this.resetVoiceRecordPool(false);
      return false;
    }
    if (!record.inUse || record.generation !== acquiredGeneration) {
      return false;
    }

    const sourceCount = record.scheduledCount;
    if (sourceCount === 0) {
      this.abortVoiceRecord(record, acquiredGeneration);
      return false;
    }

    const hasValidPreemptBeforeStart =
      preemptCandidate !== null &&
      preemptCandidate.inUse &&
      !preemptCandidate.released &&
      !preemptCandidate.fadingOut &&
      preemptCandidate.generation === preemptCandidateGeneration &&
      this.hasActiveVoiceHandle(preemptCandidate);
    if (!hasValidPreemptBeforeStart && this.activeVoiceHandles.length >= this.maxVoices) {
      this.abortVoiceRecord(record, acquiredGeneration);
      if (!this.disposed) {
        this.throttledCount += 1;
      }
      return false;
    }

    const scheduledSources = record.scheduledSources;
    const startedSources = record.startedSources;
    startedSources.length = 0;
    try {
      for (let i = 0; i < sourceCount; i += 1) {
        const entry = scheduledSources[i]!;
        const src = entry.source;
        if (src === null) {
          continue;
        }
        if (entry.kind === 'buffer' && entry.bufferSource !== null) {
          entry.bufferSource.start(entry.startTime, entry.bufferOffset);
        } else {
          src.start(entry.startTime);
        }
        startedSources.push(src);
        src.stop(entry.stopTime);
      }
    } catch {
      for (let i = 0; i < startedSources.length; i += 1) {
        const src = startedSources[i]!;
        src.onended = null;
        safeStop(src);
        safeDisconnect(src);
      }
      startedSources.length = 0;
      this.abortVoiceRecord(record, acquiredGeneration);
      return false;
    }
    startedSources.length = 0;

    if (this.disposed) {
      this.resetVoiceRecordPool(true);
      return false;
    }
    if (!record.inUse || record.generation !== acquiredGeneration) {
      return false;
    }

    if (
      preemptCandidate !== null &&
      preemptCandidate.inUse &&
      !preemptCandidate.released &&
      !preemptCandidate.fadingOut &&
      preemptCandidate.generation === preemptCandidateGeneration &&
      this.hasActiveVoiceHandle(preemptCandidate)
    ) {
      this.fadeOutVoiceRecord(preemptCandidate, nowSec);
    }

    if (this.disposed) {
      this.resetVoiceRecordPool(true);
      return false;
    }
    if (!record.inUse || record.generation !== acquiredGeneration) {
      return false;
    }

    if (this.activeVoiceHandles.length >= this.maxVoices) {
      record.released = true;
      record.generation += 1;
      for (let i = 0; i < sourceCount; i += 1) {
        const entry = scheduledSources[i];
        if (entry !== undefined) {
          const src = entry.source;
          entry.source = null;
          entry.bufferSource = null;
          entry.ended = false;
          if (src !== null) {
            src.onended = null;
            safeStop(src);
            safeDisconnect(src);
          }
        }
      }
      const nodes = record.nodes;
      for (let i = 0; i < nodes.length; i += 1) {
        safeDisconnect(nodes[i]);
      }
      this.returnVoiceRecordToPool(record);
      if (!this.disposed) {
        this.throttledCount += 1;
      }
      return false;
    }

    let maxStopTime = 0;
    for (let i = 0; i < sourceCount; i += 1) {
      const stopTime = scheduledSources[i]!.stopTime;
      if (stopTime > maxStopTime) {
        maxStopTime = stopTime;
      }
    }

    record.tag = throttleKey;
    record.category = classifyVoiceCategory(throttleKey);
    record.priority = priority;
    record.startedAtSec = nowSec;
    record.expiresAtSec = maxStopTime + VOICE_EXPIRY_MARGIN_SEC;
    record.fadeStartedAtSec = 0;
    record.remainingSources = sourceCount;
    record.released = false;

    this.activeVoiceHandles.push(record);
    if (this.activeVoiceHandles.length > this.peakActiveVoices) {
      this.peakActiveVoices = this.activeVoiceHandles.length;
    }
    this.playedCount += 1;
    if (throttleMs > 0) {
      this.lastPlayedMs.set(throttleKey, nowMs);
    }
    if (nowSec < this.lastObservedTimeSec) {
      this.lastObservedTimeSec = nowSec;
    }

    const activeEpoch = record.epoch;
    for (let i = 0; i < sourceCount; i += 1) {
      if (record.released || !record.inUse || record.generation !== acquiredGeneration) {
        break;
      }
      const entry = scheduledSources[i]!;
      entry.ended = false;
      if (entry.source !== null) {
        entry.source.onended = entry.onEndedByEpoch[activeEpoch]!;
      }
    }

    if (
      priority >= 3 &&
      this.musicEngine !== null &&
      this.musicEnabled &&
      this.musicVolume > 0 &&
      !this.musicSuspendedByHost
    ) {
      try {
        if (this.musicEngine.isGraphInitialized()) {
          const duckNowSec = Math.min(nowSec, MAX_SAFE_MUSIC_TIME_SEC);
          if (priority >= 4) {
            this.musicEngine.triggerDuck(0.3, 0.015, 0.22, 0.5, duckNowSec);
            this.musicHeavyDuckUntilSec = duckNowSec + 0.015 + 0.22 + 0.23;
            this.musicHeavyDuckRawUntilSec = nowSec + 0.015 + 0.22 + 0.23;
          } else if (
            nowSec >= this.musicHeavyDuckRawUntilSec &&
            (nowSec > MAX_SAFE_MUSIC_TIME_SEC || duckNowSec >= this.musicHeavyDuckUntilSec)
          ) {
            this.musicEngine.triggerDuck(0.62, 0.015, 0.08, 0.26, duckNowSec);
          }
        }
      } catch {
        // Sidechain ducking must never abort or corrupt a committed SFX voice.
      }
    }

    return true;
  }
}
