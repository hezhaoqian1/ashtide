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
  FireEventLike,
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
  | FireEventLike
  | BossWarningEventLike
  | BossAbilityEventLike
  | ThrottleChangeEventLike
  | MortarDetonateEventLike
  | BladePhaseEventLike;

export const MAX_VOICES = MAX_AUDIO_VOICES;
const MAX_SAFE_AUDIO_VOICES = 64;

const DEFAULT_AUDIO_SEED = 0x41534854;
const NOISE_BUFFER_SEED_SALT = 0x9e3779b9;
const MIN_EXP_VALUE = 0.0001;
const MIN_FREQ_HZ = 20;
const GUARDRAIL_BOUNCE_PAN = 0.62;
const isFiniteNum = Number.isFinite;
const OSC_SHAPES: readonly AudioToneShape[] = ['sine', 'triangle', 'sawtooth', 'square'];
const FLT_TYPES: readonly BiquadFilterType[] = ['lowpass', 'bandpass', 'highpass'];
const NOISE_COLORS: readonly ('white' | 'pink')[] = ['white', 'pink'];
type ToneShapeCode = 0 | 1 | 2 | 3;
type FilterTypeCode = 0 | 1 | 2;
type NoiseColorCode = 0 | 1;
type ToneScratchIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
type NoiseScratchIndex = 0 | 1 | 2 | 3;
const T_SINE: ToneShapeCode = 0;
const T_TRI: ToneShapeCode = 1;
const T_SAW: ToneShapeCode = 2;
const T_SQR: ToneShapeCode = 3;
const F_LP: FilterTypeCode = 0;
const F_BP: FilterTypeCode = 1;
const F_HP: FilterTypeCode = 2;
const N_WHITE: NoiseColorCode = 0;
const N_PINK: NoiseColorCode = 1;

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
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 180, midHz: 420, midRatio: 0.28, endHz: 140, q: 1.6 },
    airFilter: { type: FLT_TYPES[F_LP]!, startHz: 160, midHz: 300, midRatio: 0.28, endHz: 110, q: 1.0 },
    chord: [
      { shape: OSC_SHAPES[T_SAW]!, hz: 55 },
      { shape: OSC_SHAPES[T_SAW]!, hz: 55.6 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 82.5 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 110 },
    ],
  },
  molten_siren: {
    durationSec: 1.08,
    attackSec: 0.12,
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 260, midHz: 720, midRatio: 0.3, endHz: 220, q: 2.2 },
    airFilter: { type: FLT_TYPES[F_LP]!, startHz: 240, midHz: 480, midRatio: 0.3, endHz: 180, q: 1.1 },
    chord: [
      { shape: OSC_SHAPES[T_TRI]!, hz: 73.4 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 74.1 },
      { shape: OSC_SHAPES[T_SINE]!, hz: 110 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 146.8 },
    ],
  },
  abyss_drone: {
    durationSec: 1.15,
    attackSec: 0.16,
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 150, midHz: 480, midRatio: 0.26, endHz: 120, q: 2.3 },
    airFilter: { type: FLT_TYPES[F_LP]!, startHz: 130, midHz: 260, midRatio: 0.26, endHz: 95, q: 1.1 },
    chord: [
      { shape: OSC_SHAPES[T_SAW]!, hz: 46 },
      { shape: OSC_SHAPES[T_SAW]!, hz: 46.6 },
      { shape: OSC_SHAPES[T_SQR]!, hz: 69 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 92 },
    ],
  },
  finale_brass_choir: {
    durationSec: 1.25,
    attackSec: 0.18,
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 200, midHz: 640, midRatio: 0.3, endHz: 170, q: 1.8 },
    airFilter: { type: FLT_TYPES[F_LP]!, startHz: 180, midHz: 380, midRatio: 0.3, endHz: 130, q: 1.0 },
    chord: [
      { shape: OSC_SHAPES[T_SAW]!, hz: 36.7 },
      { shape: OSC_SHAPES[T_SAW]!, hz: 73.4 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 110 },
      { shape: OSC_SHAPES[T_TRI]!, hz: 146.8 },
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
    shape: OSC_SHAPES[T_SAW]!,
    freqs: [55, 55.8],
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 240, midHz: 620, midRatio: 0.32, endHz: 200, q: 2.0 },
    noiseStartHz: 320,
    noiseFilter: { type: FLT_TYPES[F_LP]!, startHz: 320, q: 1.0 },
  },
  molten_siren: {
    shape: OSC_SHAPES[T_TRI]!,
    freqs: [73.4, 74.3],
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 320, midHz: 860, midRatio: 0.34, endHz: 260, q: 2.2 },
    noiseStartHz: 420,
    noiseFilter: { type: FLT_TYPES[F_LP]!, startHz: 420, q: 1.0 },
  },
  abyss_drone: {
    shape: OSC_SHAPES[T_SAW]!,
    freqs: [46, 46.8],
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 190, midHz: 520, midRatio: 0.3, endHz: 155, q: 2.4 },
    noiseStartHz: 260,
    noiseFilter: { type: FLT_TYPES[F_LP]!, startHz: 260, q: 1.0 },
  },
  finale_brass_choir: {
    shape: OSC_SHAPES[T_SAW]!,
    freqs: [36.7, 73.4],
    hornFilter: { type: FLT_TYPES[F_LP]!, startHz: 280, midHz: 780, midRatio: 0.32, endHz: 220, q: 2.1 },
    noiseStartHz: 360,
    noiseFilter: { type: FLT_TYPES[F_LP]!, startHz: 360, q: 1.0 },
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
export const BLADE_CATCH_THROTTLE_MS = 85;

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

function isActiveVoiceTimePoisoned(handle: PooledVoiceRecord): boolean {
  const start = handle.startedAtSec;
  const exp = handle.expiresAtSec;
  return (
    !isFiniteNum(start) ||
    start < 0 ||
    start > MAX_SAFE_AUDIO_TIME_SEC ||
    !isFiniteNum(exp) ||
    exp < start ||
    exp > MAX_SAFE_SCHEDULE_TIME_SEC
  );
}

function isFadingVoiceTimePoisoned(handle: PooledVoiceRecord): boolean {
  const fadeStart = handle.fadeStartedAtSec;
  const exp = handle.expiresAtSec;
  const start = handle.startedAtSec;
  return (
    !isFiniteNum(fadeStart) ||
    fadeStart < 0 ||
    fadeStart > MAX_SAFE_AUDIO_TIME_SEC ||
    !isFiniteNum(exp) ||
    exp < fadeStart ||
    exp > MAX_SAFE_SCHEDULE_TIME_SEC ||
    !isFiniteNum(start) ||
    start < 0 ||
    start > MAX_SAFE_AUDIO_TIME_SEC ||
    exp < start
  );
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
    color: NOISE_COLORS[N_WHITE]!,
    startOffsetSec: 0,
    durationSec: 0.05,
    attackSec: 0.001,
    sustainSec: 0,
    peakGain: 0.1,
    filter: createMutableFilterScratch(),
  };
}

type TonesViewsTuple = readonly [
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
];

type NoisesViewsTuple = readonly [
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
];

interface ScratchPools {
  readonly a: readonly MutableToneLayerSpec[];
  readonly b: readonly MutableFilterSpec[];
  readonly c: readonly MutableNoiseLayerSpec[];
  readonly t: TonesViewsTuple;
  readonly n: NoisesViewsTuple;
  readonly bh: number[];
  readonly bv: number[];
  readonly bx: number[];
  readonly bxv: number[];
  readonly rh: number[];
  readonly rc: number[];
  readonly rfv: number[];
  readonly rfvc: number[];
  readonly rfvr: number[];
  readonly rx: number[];
  readonly rxc: number[];
  readonly rxr: number[];
  readonly dh: number[];
  readonly dk: (DeployableKind | undefined)[];
  readonly dx: number[];
  readonly dxr: number[];
}

function coalesceSlot(s: ScratchPools, k: number, val: number, x: number): void {
  if (s.bh[k] === 0) {
    s.bh[k] = 1;
    s.bv[k] = val;
    s.bx[k] = x;
    s.bxv[k] = isFiniteNum(x) ? val : Number.NaN;
    return;
  }
  if (
    isFiniteNum(x) &&
    (!isFiniteNum(s.bx[k]!) || (isFiniteNum(val) && (!isFiniteNum(s.bxv[k]!) || val > s.bxv[k]!)))
  ) {
    s.bx[k] = x;
    s.bxv[k] = val;
  }
  s.bv[k] = coalesceMaxFinite(true, s.bv[k]!, val);
}

function coalesceRankedSlot(
  s: ScratchPools,
  k: number,
  hitCount: number,
  val: number,
  valRank: number,
  x: number,
): void {
  if (s.rh[k] === 0) {
    s.rh[k] = 1;
    s.rc[k] = hitCount;
    if (isFiniteNum(val)) {
      s.rfv[k] = val;
      s.rfvc[k] = hitCount;
      s.rfvr[k] = valRank;
    } else {
      s.rfv[k] = Number.NaN;
      s.rfvc[k] = -1;
      s.rfvr[k] = -2;
    }
    if (isFiniteNum(x)) {
      s.rx[k] = x;
      s.rxc[k] = hitCount;
      s.rxr[k] = valRank;
    } else {
      s.rx[k] = Number.NaN;
      s.rxc[k] = -1;
      s.rxr[k] = -2;
    }
    return;
  }
  if (hitCount > s.rc[k]!) {
    s.rc[k] = hitCount;
  }
  if (
    isFiniteNum(val) &&
    (!isFiniteNum(s.rfv[k]!) ||
      hitCount > s.rfvc[k]! ||
      (hitCount === s.rfvc[k]! && valRank > s.rfvr[k]!))
  ) {
    s.rfv[k] = val;
    s.rfvc[k] = hitCount;
    s.rfvr[k] = valRank;
  }
  if (
    isFiniteNum(x) &&
    (!isFiniteNum(s.rx[k]!) ||
      hitCount > s.rxc[k]! ||
      (hitCount === s.rxc[k]! && valRank > s.rxr[k]!))
  ) {
    s.rx[k] = x;
    s.rxc[k] = hitCount;
    s.rxr[k] = valRank;
  }
}

function coalesceDeployable(
  s: ScratchPools,
  k: 0 | 1,
  kind: DeployableKind | undefined,
  x: number,
): void {
  const rank =
    kind === 'arc_pylon' ? 3 : kind === 'weld_drone' ? 2 : kind !== undefined ? 1 : 0;
  if (s.dh[k] === 0) {
    s.dh[k] = 1;
    s.dk[k] = kind;
    s.dx[k] = x;
    s.dxr[k] = isFiniteNum(x) ? rank : -1;
    return;
  }
  const curRank =
    s.dk[k] === 'arc_pylon' ? 3 : s.dk[k] === 'weld_drone' ? 2 : s.dk[k] !== undefined ? 1 : 0;
  if (rank > curRank) {
    s.dk[k] = kind;
  }
  if (isFiniteNum(x) && (!isFiniteNum(s.dx[k]!) || rank > s.dxr[k]!)) {
    s.dx[k] = x;
    s.dxr[k] = rank;
  }
}

function updateSpatialMean(prevMean: number, nextCount: number, x: number): number {
  return nextCount === 1 ? x : prevMean + (x / nextCount - prevMean / nextCount);
}

function isBossTargetSuppressed(
  buf: Int32Array,
  count: number,
  overflow: boolean,
  tid: number,
): boolean {
  return (
    overflow ||
    (tid === BOSS_TARGET_ID_UNKNOWN
      ? count > 0
      : containsInt32(buf, count, tid) || containsInt32(buf, count, BOSS_TARGET_ID_UNKNOWN))
  );
}

function createPool<T>(count: number, factory: () => T): readonly T[] {
  const out: T[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(factory());
  }
  return out;
}

function createPrefixViews<T>(pool: readonly T[]): readonly (readonly T[])[] {
  const views: (readonly T[])[] = [[]];
  for (let len = 1; len <= pool.length; len += 1) {
    const view: T[] = [];
    for (let i = 0; i < len; i += 1) {
      view.push(pool[i]!);
    }
    views.push(view);
  }
  return views;
}

function putTone(
  s: ScratchPools,
  idx: ToneScratchIndex,
  shape: ToneShapeCode,
  startHz: number,
  endHz: number | undefined,
  durationSec: number,
  attackSec: number,
  peakGain: number,
  freqScale = 1,
  startOffsetSec = 0,
  sustainSec = 0,
): void {
  const tone = s.a[idx]!;
  tone.shape = OSC_SHAPES[shape]!;
  tone.startHz = freqScale === 1 ? startHz : startHz * freqScale;
  tone.endHz =
    endHz === undefined || endHz === 0 ? undefined : freqScale === 1 ? endHz : endHz * freqScale;
  tone.startOffsetSec = startOffsetSec;
  tone.durationSec = durationSec;
  tone.attackSec = attackSec;
  tone.sustainSec = sustainSec;
  tone.peakGain = peakGain;
  tone.filter = undefined;
}

function putFilteredTone(
  s: ScratchPools,
  idx: ToneScratchIndex,
  shape: ToneShapeCode,
  startHz: number,
  endHz: number | undefined,
  durationSec: number,
  attackSec: number,
  peakGain: number,
  fltType: FilterTypeCode,
  fltStartHz: number,
  fltEndHz: number | undefined,
  fltQ: number,
  freqScale = 1,
  startOffsetSec = 0,
  sustainSec = 0,
  fltMidHz?: number,
  fltMidRatio?: number,
): void {
  const tone = s.a[idx]!;
  tone.shape = OSC_SHAPES[shape]!;
  tone.startHz = freqScale === 1 ? startHz : startHz * freqScale;
  tone.endHz =
    endHz === undefined || endHz === 0 ? undefined : freqScale === 1 ? endHz : endHz * freqScale;
  tone.startOffsetSec = startOffsetSec;
  tone.durationSec = durationSec;
  tone.attackSec = attackSec;
  tone.sustainSec = sustainSec;
  tone.peakGain = peakGain;
  const flt = s.b[idx]!;
  flt.type = FLT_TYPES[fltType]!;
  flt.startHz = freqScale === 1 ? fltStartHz : fltStartHz * freqScale;
  flt.midHz =
    fltMidHz === undefined ? undefined : freqScale === 1 ? fltMidHz : fltMidHz * freqScale;
  flt.midRatio = fltMidRatio;
  flt.endHz =
    fltEndHz === undefined || fltEndHz === 0
      ? undefined
      : freqScale === 1
        ? fltEndHz
        : fltEndHz * freqScale;
  flt.q = fltQ;
  tone.filter = flt;
}

function putNoise(
  s: ScratchPools,
  idx: NoiseScratchIndex,
  color: NoiseColorCode,
  durationSec: number,
  attackSec: number,
  peakGain: number,
  fltType: FilterTypeCode,
  fltStartHz: number,
  fltEndHz: number | undefined,
  fltQ: number,
  freqScale = 1,
  startOffsetSec = 0,
  sustainSec = 0,
  fltMidHz?: number,
  fltMidRatio?: number,
): void {
  const noise = s.c[idx]!;
  noise.color = NOISE_COLORS[color]!;
  noise.startOffsetSec = startOffsetSec;
  noise.durationSec = durationSec;
  noise.attackSec = attackSec;
  noise.sustainSec = sustainSec;
  noise.peakGain = peakGain;
  const flt = noise.filter;
  flt.type = FLT_TYPES[fltType]!;
  flt.startHz = freqScale === 1 ? fltStartHz : fltStartHz * freqScale;
  flt.midHz =
    fltMidHz === undefined ? undefined : freqScale === 1 ? fltMidHz : fltMidHz * freqScale;
  flt.midRatio = fltMidRatio;
  flt.endHz =
    fltEndHz === undefined || fltEndHz === 0
      ? undefined
      : freqScale === 1
        ? fltEndHz
        : fltEndHz * freqScale;
  flt.q = fltQ;
}

function clamp01(value: number): number {
  if (!isFiniteNum(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

const DANGER_HEAT_AUDIO_THRESHOLD = 0.9;

function normalizeMortarScale(intensityOrRadius: number | undefined): number {
  if (intensityOrRadius !== undefined && isFiniteNum(intensityOrRadius) && intensityOrRadius > 0) {
    return intensityOrRadius > 2
      ? Math.min(1.2, Math.max(0.55, intensityOrRadius / 70))
      : Math.min(1.2, Math.max(0.4, intensityOrRadius));
  }
  return 1;
}

function appendDangerStrainTone(
  s: ScratchPools,
  baseToneCount: 1 | 2,
  base: number,
  pitch: number,
  clampedHeat: number,
  redlineMaxRatio?: number,
): readonly ToneLayerSpec[] {
  const dangerThreshold =
    redlineMaxRatio !== undefined && isFiniteNum(redlineMaxRatio)
      ? Math.max(clamp01(redlineMaxRatio), DANGER_HEAT_AUDIO_THRESHOLD)
      : DANGER_HEAT_AUDIO_THRESHOLD;
  if (clampedHeat <= dangerThreshold) {
    return s.t[baseToneCount];
  }
  const dangerT = clamp01((clampedHeat - dangerThreshold) / (1 - dangerThreshold));
  putFilteredTone(
    s,
    baseToneCount,
    T_TRI,
    1080 + dangerT * 260,
    1480 + dangerT * 340,
    0.055 + dangerT * 0.02,
    0.001,
    base * (0.18 + dangerT * 0.08),
    F_BP,
    1650 + dangerT * 380,
    2250 + dangerT * 420,
    4.4,
    pitch,
    0.008,
  );
  return baseToneCount === 1 ? s.t[2] : s.t[3];
}

function clampFiniteRange(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined || !isFiniteNum(value)) {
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
  if (isFiniteNum(next) && (!isFiniteNum(prev) || next > prev)) {
    return next;
  }
  return prev;
}

function sanitizeThrottleTier(value: number, fallback: 0 | 1 | 2 | 3 = 0): 0 | 1 | 2 | 3 {
  if (!isFiniteNum(value)) {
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
  return typeof targetId === 'number' && isFiniteNum(targetId)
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
  if (value === undefined || !isFiniteNum(value) || value <= 0) {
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
  if (shieldDamage === undefined || !isFiniteNum(shieldDamage) || shieldDamage <= 0) {
    return false;
  }
  if (hpDamage !== undefined) {
    return isFiniteNum(hpDamage) && hpDamage <= 0;
  }
  if (damage !== undefined && (!isFiniteNum(damage) || damage > shieldDamage)) {
    return false;
  }
  return true;
}

function sanitizeAudioTimeSec(raw: number, maxSec: number): number {
  return isFiniteNum(raw) && raw >= 0 && raw <= maxSec ? raw : 0;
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
  if (!isFiniteNum(value) || value < MIN_EXP_VALUE) {
    return MIN_EXP_VALUE;
  }
  return value;
}

function safeFreqHz(hz: number, maxFreqHz: number): number {
  if (!isFiniteNum(hz)) {
    return MIN_FREQ_HZ;
  }
  const upper = isFiniteNum(maxFreqHz) && maxFreqHz > MIN_FREQ_HZ ? maxFreqHz : 20000;
  if (hz < MIN_FREQ_HZ) {
    return MIN_FREQ_HZ;
  }
  if (hz > upper) {
    return upper;
  }
  return hz;
}

function hashSeed(seed: number): number {
  const normalized = isFiniteNum(seed) ? Math.trunc(seed) : DEFAULT_AUDIO_SEED;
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
  if (!isFiniteNum(t) || t <= env.startTime || t >= env.endTime) {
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
        isFiniteNum(rawCurrent) && rawCurrent > MIN_EXP_VALUE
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
  private readonly fireCap: number;
  private readonly hitCap: number;
  private readonly baseSeed: number;

  private rngState: number;
  private currentSettings: AudioSettings;
  private rmpT0 = 0;
  private rmpG0: number;
  private rmpT1 = 0;
  private rmpG1: number;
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
  private dckRaw = 0;
  private spatialPanEnabled = true;
  private roadL = DEFAULT_SPATIAL_ROAD_LEFT;
  private roadR = DEFAULT_SPATIAL_ROAD_RIGHT;
  private nextVoicePan = 0;
  private ovrHits = 0;
  private fabHits = 0;
  private blkHits = 0;
  private qchHits = 0;
  private frnHits = 0;
  private grvHits = 0;
  private vabHits = 0;
  private smnHits = 0;
  private embHits = 0;

  private isUnlocked = false;
  private unlTok = 0;
  private resTok = 0;
  private prvKind: MixPreviewCueKind | null = null;
  private pendingPreviewLevel = 1;
  private prvTok = 0;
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
  ] = createPool(9, createMutableFilterScratch) as unknown as readonly [
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
    MutableFilterSpec,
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
  ] = createPool(9, createMutableToneScratch) as unknown as readonly [
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
    MutableToneLayerSpec,
  ];
  private readonly noiseScratchPool: readonly [
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
  ] = createPool(4, createMutableNoiseScratch) as unknown as readonly [
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
    MutableNoiseLayerSpec,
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
  ] = createPrefixViews(this.toneScratchPool) as unknown as readonly [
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
  ] = createPrefixViews(this.noiseScratchPool) as unknown as readonly [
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
  ];
  private readonly s: ScratchPools = {
    a: this.toneScratchPool,
    b: this.toneFilterScratchPool,
    c: this.noiseScratchPool,
    t: this.tonesViews,
    n: this.noisesViews,
    bh: new Array<number>(6).fill(0),
    bv: new Array<number>(6).fill(0),
    bx: new Array<number>(6).fill(Number.NaN),
    bxv: new Array<number>(6).fill(Number.NaN),
    rh: new Array<number>(11).fill(0),
    rc: new Array<number>(11).fill(0),
    rfv: new Array<number>(11).fill(Number.NaN),
    rfvc: new Array<number>(11).fill(-1),
    rfvr: new Array<number>(11).fill(-2),
    rx: new Array<number>(11).fill(Number.NaN),
    rxc: new Array<number>(11).fill(-1),
    rxr: new Array<number>(11).fill(-2),
    dh: [0, 0],
    dk: [undefined, undefined],
    dx: [Number.NaN, Number.NaN],
    dxr: [-1, -1],
  };

  constructor(options: ProceduralSoundEngineOptions = {}) {
    const opts: ProceduralSoundEngineOptions | undefined =
      options !== null && typeof options === 'object' ? options : undefined;
    this.contextFactory =
      opts !== undefined && typeof opts.contextFactory === 'function'
        ? opts.contextFactory
        : defaultContextFactory;
    this.currentSettings = normalizeAudioSettings(opts?.settings, DEFAULT_AUDIO_SETTINGS);
    const initialGain = this.effGain();
    this.rmpG0 = initialGain;
    this.rmpG1 = initialGain;

    const rawMaxVoices = opts?.maxVoices;
    this.maxVoices =
      rawMaxVoices !== undefined && isFiniteNum(rawMaxVoices) && rawMaxVoices >= 1
        ? Math.min(MAX_SAFE_AUDIO_VOICES, Math.floor(rawMaxVoices))
        : MAX_VOICES;
    this.fireCap = Math.max(4, Math.floor(this.maxVoices * 0.35));
    this.hitCap = Math.max(5, Math.floor(this.maxVoices * 0.4));

    const rawSeed = opts?.seed ?? DEFAULT_AUDIO_SEED;
    this.baseSeed = hashSeed(rawSeed);
    this.rngState = this.baseSeed;

    const poolCapacity = this.maxVoices + VOICE_POOL_SPARE_SLOTS;
    this.voiceRecordPool = new Array<PooledVoiceRecord>(poolCapacity);
    this.freeVoiceQueue = new Array<PooledVoiceRecord>(poolCapacity);
    for (let i = 0; i < poolCapacity; i += 1) {
      const record = this.mkRec(i);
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
      this.resTok = 0;
      this.lastBunkerAlertTier = 0;
      this.clrPrev();
      return;
    }

    const prevToken = this.unlTok;
    const carryPending =
      this.prvKind !== null &&
      this.prvTok !== 0 &&
      this.prvTok === prevToken;
    const attemptToken = (this.unlTok += 1);
    if (targetCtx.state === 'running') {
      this.isUnlocked = true;
      this.resTok = 0;
      if (carryPending) {
        this.prvTok = attemptToken;
        void Promise.resolve().then(() => {
          if (
            !this.disposed &&
            this.ctx === targetCtx &&
            this.unlTok === attemptToken
          ) {
            if (targetCtx.state === 'running') {
              this.flsPrev(attemptToken);
            } else {
              this.isUnlocked = false;
              this.clrPrev();
            }
          }
        });
      }
      return;
    }

    // Do not report unlocked or queue voices while context is still suspended/interrupted.
    this.isUnlocked = false;
    this.resTok = 0;
    if (targetCtx.state === 'suspended' || targetCtx.state === 'interrupted') {
      this.resTok = attemptToken;
      if (carryPending) {
        this.prvTok = attemptToken;
      }
      try {
        const resumeResult = targetCtx.resume();
        if ((targetCtx.state as string) === 'running') {
          this.isUnlocked = true;
          this.resTok = 0;
        }
        void Promise.resolve(resumeResult)
          .then(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlTok === attemptToken
            ) {
              if (targetCtx.state === 'running') {
                this.isUnlocked = true;
                if (this.resTok === attemptToken) {
                  this.resTok = 0;
                }
                this.flsPrev(attemptToken);
              } else {
                this.isUnlocked = false;
                if (this.resTok === attemptToken) {
                  this.resTok = 0;
                }
                this.clrPrev();
              }
            }
          })
          .catch(() => {
            if (
              !this.disposed &&
              this.ctx === targetCtx &&
              this.unlTok === attemptToken
            ) {
              if (targetCtx.state !== 'running') {
                this.isUnlocked = false;
              }
              if (this.resTok === attemptToken) {
                this.resTok = 0;
              }
              this.clrPrev();
            }
          });
      } catch {
        // Silently swallow synchronous autoplay-policy failure.
        this.isUnlocked = false;
        if (this.resTok === attemptToken) {
          this.resTok = 0;
        }
        this.clrPrev();
      }
    } else {
      this.clrPrev();
    }
  }

  setSettings(partial: Partial<AudioSettings>): AudioSettings {
    this.nextVoicePan = 0;
    const prevEffective = this.effGain();
    this.currentSettings = normalizeAudioSettings(partial, this.currentSettings);
    const nextEffective = this.effGain();
    if (prevEffective !== nextEffective) {
      this.applyMasterGainRamp();
    }
    if (nextEffective <= 0) {
      this.clrPrev();
      if (this.musicEngine !== null && !this.musicSuspendedByHost) {
        this.musicSuspendedByHost = true;
        this.musicHeavyDuckUntilSec = 0;
        this.dckRaw = 0;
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
      const nowSec = this.safeNow();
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
    if (!isFiniteNum(volume)) {
      return;
    }
    this.musicVolume = clamp01(volume);
    if (this.musicVolume <= 0) {
      this.musicHeavyDuckUntilSec = 0;
      this.dckRaw = 0;
      if (this.prvKind === 'music') {
        this.clrPrev();
      }
    } else if (this.prvKind === 'music') {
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
      this.dckRaw = 0;
      if (this.prvKind === 'music') {
        this.clrPrev();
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
      isFiniteNum(nowSec) &&
      nowSec >= 0 &&
      nowSec <= MAX_SAFE_MUSIC_TIME_SEC
    ) {
      return nowSec;
    }
    return Math.min(this.safeNow(), MAX_SAFE_MUSIC_TIME_SEC);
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
        this.dckRaw = 0;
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
        this.dckRaw = 0;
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
    this.dckRaw = 0;
    this.lastBunkerAlertTier = 0;
    this.lastPlayedMs.delete('bunker:critical_alert');
    if (this.musicEngine !== null) {
      this.musicEngine.reset(shouldStaySuspended);
    }
  }

  suspendMusic(nowSec?: number): void {
    this.musicHeavyDuckUntilSec = 0;
    this.dckRaw = 0;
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
        const now = this.safeNow();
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
          const currentPan = isFiniteNum(panParam.value) ? panParam.value : 0;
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
    if (isFiniteNum(roadLeft) && isFiniteNum(roadRight) && roadRight > roadLeft) {
      this.roadL = roadLeft;
      this.roadR = roadRight;
    }
  }

  setNextVoicePan(pan: number): void {
    if (this.disposed || !this.spatialPanEnabled || !isFiniteNum(pan)) {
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
      isFiniteNum(maxPan) && maxPan > 0
        ? maxPan > MAX_SPATIAL_PAN
          ? MAX_SPATIAL_PAN
          : maxPan
        : 0;
    this.nextVoicePan = computeSpatialPan(
      x,
      this.roadL,
      this.roadR,
      clampedMax,
    );
  }

  clearNextVoicePan(): void {
    this.nextVoicePan = 0;
  }

  private clrPrev(): void {
    this.prvKind = null;
    this.pendingPreviewLevel = 1;
    this.prvTok = 0;
  }

  private flsPrev(token: number): void {
    const kind = this.prvKind;
    if (kind === null || this.prvTok !== token) {
      return;
    }
    const level = this.pendingPreviewLevel;
    this.clrPrev();
    if (this.currentSettings.muted || this.currentSettings.masterVolume <= 0) {
      return;
    }
    if (kind === 'music' && (!this.musicEnabled || level <= 0)) {
      return;
    }
    this.playMixPreviewCue(kind, level);
  }

  consumeSimEvents(
    events: readonly SoundEngineEvent[],
    redlineMaxRatioOverride?: number,
  ): void {
    if (
      events === null ||
      typeof events !== 'object' ||
      typeof events.length !== 'number' ||
      !isFiniteNum(events.length) ||
      events.length <= 0 ||
      !this.canSynthesize()
    ) {
      this.z();
      return;
    }

    const sc = this.s;
    for (let k = 0; k < 6; k += 1) {
      sc.bh[k] = 0;
    }
    for (let k = 0; k < 11; k += 1) {
      sc.rh[k] = 0;
    }
    sc.dh[0] = 0;
    sc.dh[1] = 0;
    let tideChimedInBatch = false;
    let hasGuardrailBounce = false;
    let guardrailSide: 'left' | 'right' | undefined = undefined;
    let guardrailX = Number.NaN;
    let hasArcChain = false;
    let arcChainViaPylon = false;
    let arcChainXMean = 0;
    let arcChainXCount = 0;
    let hasPainShackle = false;
    let painShackleXMean = 0;
    let painShackleXCount = 0;
    let hasShieldDischarge = false;
    let maxShieldSpent = 0;
    let hasEmergencyBulkhead = false;
    let maxEmergencyBulkheadInvulnTicks = 0;
    let maxSlagContagionChainDepth = 0;
    let hasThermalShieldCapacitor = false;
    let thermalShieldCancelledOverheat = false;
    let maxThermalShieldBarrier = 0;
    let hasKilnDraftWind = false;
    let maxKilnDraftDurationTicks = 0;
    let hasFilamentSpawn = false;
    let filamentSpawnXMean = 0;
    let filamentSpawnXCount = 0;
    let piercedHitCount = 0;
    let piercedHitXMean = 0;
    let piercedHitXCount = 0;
    let maxPiercedCount = 0;
    let maxPiercedHardness: number | undefined = undefined;
    let maxPiercedDamage: number | undefined = undefined;
    let maxPiercedDamageAtMaxCount: number | undefined = undefined;
    let normalKillCount = 0;
    let normalKillXMean = 0;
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
    let hasOverheatBlast = false;
    let bestOverheatBlastClusterTier = 0;
    let hasMortarDetonate = false;
    let bestMortarClusterTier = 0;
    let bestMortarHitCount = 0;
    let bestMortarIntensity: number | undefined = undefined;
    let bestMortarIntensityCluster = -1;
    let bestMortarIntensityRank = -1;
    let bestMortarX = Number.NaN;
    let bestMortarXCluster = -1;
    let bestMortarXRank = -2;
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
            this.z();
            const eventDelivery =
              'delivery' in event && isTurretDelivery((event as { readonly delivery?: unknown }).delivery)
                ? (event as { readonly delivery: TurretDelivery }).delivery
                : undefined;
            const rawEventRedlineMax =
              'redlineMaxRatio' in event
                ? (event as { readonly redlineMaxRatio?: unknown }).redlineMaxRatio
                : undefined;
            const eventRedlineMax =
              typeof rawEventRedlineMax === 'number' && isFiniteNum(rawEventRedlineMax)
                ? rawEventRedlineMax
                : redlineMaxRatioOverride;
            if (eventRedlineMax !== undefined) {
              this.playFire(
                event.weaponId,
                event.heatRatio,
                event.inRedline,
                eventDelivery,
                eventRedlineMax,
              );
            } else {
              this.playFire(event.weaponId, event.heatRatio, event.inRedline, eventDelivery);
            }
            break;
          }
          case 'mortar_detonate': {
            const mortarX =
              'x' in event && typeof (event as { readonly x?: unknown }).x === 'number'
                ? (event as { readonly x: number }).x
                : Number.NaN;
            const hasValidIntensity =
              'intensity' in event &&
              typeof event.intensity === 'number' &&
              isFiniteNum(event.intensity) &&
              event.intensity > 0;
            const hasValidRadius =
              typeof event.radius === 'number' &&
              isFiniteNum(event.radius) &&
              event.radius > 0;
            const detIntensity = hasValidIntensity
              ? event.intensity
              : hasValidRadius
                ? event.radius
                : undefined;
            const detIntensityRank =
              detIntensity !== undefined ? normalizeMortarScale(detIntensity) : -1;
            const rawHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 1
                ? Math.trunc(event.hitCount)
                : 0;
            const mortarClusterTier = rawHitCount >= 3 ? Math.min(6, rawHitCount) : 0;
            if (!hasMortarDetonate) {
              hasMortarDetonate = true;
              bestMortarClusterTier = mortarClusterTier;
              bestMortarHitCount = rawHitCount;
            } else if (
              mortarClusterTier > bestMortarClusterTier ||
              (mortarClusterTier === bestMortarClusterTier && rawHitCount > bestMortarHitCount)
            ) {
              bestMortarClusterTier = mortarClusterTier;
              bestMortarHitCount = rawHitCount;
            }
            if (
              detIntensity !== undefined &&
              (bestMortarIntensity === undefined ||
                mortarClusterTier > bestMortarIntensityCluster ||
                (mortarClusterTier === bestMortarIntensityCluster &&
                  detIntensityRank > bestMortarIntensityRank))
            ) {
              bestMortarIntensity = detIntensity;
              bestMortarIntensityCluster = mortarClusterTier;
              bestMortarIntensityRank = detIntensityRank;
            }
            if (
              isFiniteNum(mortarX) &&
              (!isFiniteNum(bestMortarX) ||
                mortarClusterTier > bestMortarXCluster ||
                (mortarClusterTier === bestMortarXCluster && detIntensityRank > bestMortarXRank))
            ) {
              bestMortarX = mortarX;
              bestMortarXCluster = mortarClusterTier;
              bestMortarXRank = detIntensityRank;
            }
            break;
          }
          case 'blade_phase': {
            const rawBladeX = (event as { readonly x?: unknown }).x;
            const bladeX = typeof rawBladeX === 'number' ? rawBladeX : Number.NaN;
            this.x(bladeX);
            this.playBladeHoverOrReturn(event.phase ?? 'return');
            break;
          }
          case 'blade_return': {
            const rawBladeReturnX = (event as { readonly x?: unknown }).x;
            const bladeReturnX = typeof rawBladeReturnX === 'number' ? rawBladeReturnX : Number.NaN;
            this.x(bladeReturnX);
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
                if (isFiniteNum(event.x)) {
                  piercedHitXCount += 1;
                  piercedHitXMean = updateSpatialMean(piercedHitXMean, piercedHitXCount, event.x);
                }
                if (piercedHitCount === 0 || pc > maxPiercedCount) {
                  maxPiercedCount = pc;
                  maxPiercedHardness = event.hardness;
                  maxPiercedDamageAtMaxCount = isFiniteNum(event.damage)
                    ? event.damage
                    : undefined;
                } else if (
                  pc === maxPiercedCount &&
                  isFiniteNum(event.damage) &&
                  (maxPiercedDamageAtMaxCount === undefined ||
                    event.damage > maxPiercedDamageAtMaxCount)
                ) {
                  maxPiercedHardness = event.hardness;
                  maxPiercedDamageAtMaxCount = event.damage;
                }
                if (
                  isFiniteNum(event.damage) &&
                  (maxPiercedDamage === undefined ||
                    !isFiniteNum(maxPiercedDamage) ||
                    event.damage > maxPiercedDamage)
                ) {
                  maxPiercedDamage = event.damage;
                }
                piercedHitCount += 1;
                break;
              }
            }
            this.x(event.x);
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
              this.x(event.x);
              this.playKill(true, event.kind);
            } else {
              normalKillCount += 1;
              if (isFiniteNum(event.x)) {
                normalKillXCount += 1;
                normalKillXMean = updateSpatialMean(normalKillXMean, normalKillXCount, event.x);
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
            this.z();
            this.playOverheat(event.entered);
            break;
          case 'overheat_blast': {
            const rawHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 1
                ? Math.trunc(event.hitCount)
                : 0;
            const overheatClusterTier = rawHitCount >= 3 ? Math.min(6, rawHitCount) : 0;
            if (!hasOverheatBlast || overheatClusterTier > bestOverheatBlastClusterTier) {
              hasOverheatBlast = true;
              bestOverheatBlastClusterTier = overheatClusterTier;
            }
            break;
          }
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
              this.z();
            } else {
              this.x(event.sourceX);
            }
            this.playTurretHit(hitVariant);
            break;
          }
          case 'boss_warning': {
            this.z();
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
            this.x(event.x);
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
            this.z();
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
                (typeof event.value === 'number' && isFiniteNum(event.value) && event.value === 0))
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
                isFiniteNum(rawBackfireShield) &&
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
              isFiniteNum(event.value)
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
            this.x(
              typeof event.x === 'number' ? event.x : Number.NaN,
            );
            this.playBossAbility(event.abilityKind, event.phase, event.value);
            break;
          case 'tide_start':
          case 'tide_clear':
            if (!tideChimedInBatch) {
              tideChimedInBatch = true;
              this.z();
              this.playTideChime();
            }
            break;
          case 'upgrade_picked':
            this.z();
            this.playUpgradeSelect();
            break;
          case 'throttle_change':
            this.z();
            this.playThrottleChange(event.tier, event.prevTier);
            break;
          case 'guardrail_bounce':
            if (!hasGuardrailBounce) {
              hasGuardrailBounce = true;
              guardrailSide = event.side;
              guardrailX = event.x;
            } else if (guardrailSide === undefined && event.side !== undefined) {
              guardrailSide = event.side;
              if (isFiniteNum(event.x) || !isFiniteNum(guardrailX)) {
                guardrailX = event.x;
              }
            } else if (!isFiniteNum(guardrailX) && isFiniteNum(event.x)) {
              guardrailX = event.x;
            }
            break;
          case 'overkill_blast': {
            const okX = typeof event.x === 'number' ? event.x : Number.NaN;
            const okRadius = typeof event.radiusPx === 'number' ? event.radiusPx : Number.NaN;
            const okHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 4
                ? Math.min(7, Math.trunc(event.hitCount))
                : 0;
            const okRadiusRank = isFiniteNum(okRadius)
              ? okRadius > 0
                ? clampFiniteRange(okRadius, 40, 180, 90)
                : 0
              : -1;
            coalesceRankedSlot(sc, 0, okHitCount, okRadius, okRadiusRank, okX);
            break;
          }
          case 'ember_detonate': {
            const embX = typeof event.x === 'number' ? event.x : Number.NaN;
            const embCharges = typeof event.charges === 'number' ? event.charges : Number.NaN;
            const embHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 5
                ? Math.min(8, Math.trunc(event.hitCount))
                : 0;
            const embChargeRank = isFiniteNum(embCharges)
              ? embCharges > 0
                ? clampFiniteRange(embCharges, 1, 4, 1)
                : 0
              : -1;
            coalesceRankedSlot(sc, 10, embHitCount, embCharges, embChargeRank, embX);
            break;
          }
          case 'arc_chain': {
            const midX =
              isFiniteNum(event.fromX) && isFiniteNum(event.toX)
                ? event.fromX * 0.5 + event.toX * 0.5
                : isFiniteNum(event.toX)
                  ? event.toX
                  : event.fromX;
            if (event.arcSource === 'shackle') {
              hasPainShackle = true;
              if (isFiniteNum(midX)) {
                painShackleXCount += 1;
                painShackleXMean = updateSpatialMean(painShackleXMean, painShackleXCount, midX);
              }
            } else if (event.arcSource !== 'capacitor') {
              hasArcChain = true;
              if (isFiniteNum(midX)) {
                arcChainXCount += 1;
                arcChainXMean = updateSpatialMean(arcChainXMean, arcChainXCount, midX);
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
            coalesceDeployable(sc, 0, event.kind, event.x);
            break;
          case 'deployable_fire':
            coalesceDeployable(sc, 1, event.kind, event.x);
            break;
          case 'quench_cone': {
            const qchX = typeof event.x === 'number' ? event.x : Number.NaN;
            const qchHeat =
              typeof event.ventedHeat === 'number' ? event.ventedHeat : Number.NaN;
            const qchHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 5
                ? Math.min(8, Math.trunc(event.hitCount))
                : 0;
            const qchHeatRank = isFiniteNum(qchHeat)
              ? qchHeat > 0
                ? clampFiniteRange(qchHeat, 5, 60, 25)
                : 0
              : -1;
            coalesceRankedSlot(sc, 1, qchHitCount, qchHeat, qchHeatRank, qchX);
            break;
          }
          case 'fuel_air_blast': {
            const fabX = typeof event.x === 'number' ? event.x : Number.NaN;
            const fabRadius = typeof event.radiusPx === 'number' ? event.radiusPx : Number.NaN;
            const fabHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 4
                ? Math.min(7, Math.trunc(event.hitCount))
                : 0;
            const fabRadiusRank = isFiniteNum(fabRadius)
              ? fabRadius > 0
                ? clampFiniteRange(fabRadius, 60, 190, 115)
                : 0
              : -1;
            coalesceRankedSlot(sc, 2, fabHitCount, fabRadius, fabRadiusRank, fabX);
            break;
          }
          case 'bulwark_slam': {
            const blkX = typeof event.x === 'number' ? event.x : Number.NaN;
            const blkRadius = typeof event.radiusPx === 'number' ? event.radiusPx : Number.NaN;
            const blkHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 6
                ? Math.min(9, Math.trunc(event.hitCount))
                : 0;
            const blkRadiusRank = isFiniteNum(blkRadius)
              ? blkRadius > 0
                ? clampFiniteRange(blkRadius, 70, 200, 130)
                : 0
              : -1;
            coalesceRankedSlot(sc, 3, blkHitCount, blkRadius, blkRadiusRank, blkX);
            break;
          }
          case 'furnace_blast': {
            const frnX = typeof event.x === 'number' ? event.x : Number.NaN;
            const frnStacks =
              typeof event.stacks === 'number' ? event.stacks : Number.NaN;
            const frnHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 5
                ? Math.min(8, Math.trunc(event.hitCount))
                : 0;
            const frnStacksRank = isFiniteNum(frnStacks)
              ? frnStacks > 0
                ? clampFiniteRange(frnStacks, 1, 8, 1)
                : 0
              : -1;
            coalesceRankedSlot(sc, 4, frnHitCount, frnStacks, frnStacksRank, frnX);
            break;
          }
          case 'resonance_crater':
            coalesceSlot(sc, 0, event.hitCount, event.x);
            break;
          case 'capacitor_strike':
            coalesceSlot(sc, 1, event.hopCount, event.x);
            break;
          case 'slag_mine_detonate': {
            const smnX = typeof event.x === 'number' ? event.x : Number.NaN;
            const smnHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 5
                ? Math.min(8, Math.trunc(event.hitCount))
                : 0;
            coalesceRankedSlot(sc, event.empowered === true ? 8 : 9, smnHitCount, 0, 0, smnX);
            break;
          }
          case 'cinderlet_detonate':
            coalesceSlot(sc, 2, event.hitCount, event.x);
            break;
          case 'trench_spike':
            if (event.hitCount !== undefined && event.hitCount <= 0) {
              break;
            }
            coalesceSlot(sc, 3, event.hitCount, event.x);
            break;
          case 'emergency_bulkhead':
            maxEmergencyBulkheadInvulnTicks = coalesceMaxFinite(
              hasEmergencyBulkhead,
              maxEmergencyBulkheadInvulnTicks,
              event.invulnTicks,
            );
            hasEmergencyBulkhead = true;
            break;
          case 'slag_contagion':
            maxSlagContagionChainDepth = coalesceMaxFinite(
              sc.bh[4] !== 0,
              maxSlagContagionChainDepth,
              event.chainDepth,
            );
            coalesceSlot(sc, 4, event.targetCount, event.x);
            break;
          case 'volatile_ashfall_blast': {
            const vabX = typeof event.x === 'number' ? event.x : Number.NaN;
            const vabRadius =
              typeof event.radiusPx === 'number' ? event.radiusPx : Number.NaN;
            const vabHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 6
                ? Math.min(9, Math.trunc(event.hitCount))
                : 0;
            const vabRadiusRank = isFiniteNum(vabRadius)
              ? vabRadius > 0
                ? clampFiniteRange(vabRadius, 40, 220, 110)
                : 0
              : -1;
            coalesceRankedSlot(
              sc,
              event.hitTurret === true ? 6 : 7,
              vabHitCount,
              vabRadius,
              vabRadiusRank,
              vabX,
            );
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
            const grvX = typeof event.x === 'number' ? event.x : Number.NaN;
            const grvRadius =
              typeof event.radiusPx === 'number' ? event.radiusPx : Number.NaN;
            const grvHitCount =
              typeof event.hitCount === 'number' &&
              isFiniteNum(event.hitCount) &&
              event.hitCount >= 5
                ? Math.min(8, Math.trunc(event.hitCount))
                : 0;
            const grvRadiusRank = isFiniteNum(grvRadius)
              ? grvRadius > 0
                ? clampFiniteRange(grvRadius, 50, 240, 120)
                : 0
              : -1;
            coalesceRankedSlot(sc, 5, grvHitCount, grvRadius, grvRadiusRank, grvX);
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
          case 'shatter_breach_cone':
            coalesceSlot(sc, 5, event.hitCount, event.x);
            break;
          case 'filament_spawn': {
            hasFilamentSpawn = true;
            const midX = (event.x1 + event.x2) * 0.5;
            if (isFiniteNum(midX)) {
              filamentSpawnXCount += 1;
              filamentSpawnXMean = updateSpatialMean(
                filamentSpawnXMean,
                filamentSpawnXCount,
                midX,
              );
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
          if (
            !isBossTargetSuppressed(
              this.bossPhaseTargetIdsScratch,
              bossPhaseCount,
              bossPhaseOverflow,
              tid,
            ) &&
            !isBossTargetSuppressed(
              this.bossTetherLockTargetIdsScratch,
              tetherLockCount,
              tetherLockOverflow,
              tid,
            )
          ) {
            shouldPlayBossTetherBreak = true;
          }
        }
      }
      if (hasEmergencyBulkhead) {
        this.z();
        this.playEmergencyBulkhead(maxEmergencyBulkheadInvulnTicks);
      }
      if (bossInterruptVariantRank === 3) {
        this.z();
        this.playBossInterruptStagger('shield_shatter', maxBossInterruptBackfireShield);
      } else if (bossInterruptVariantRank === 2) {
        this.z();
        this.playBossInterruptStagger('bare_core_backfire');
      } else if (bossInterruptVariantRank === 1) {
        this.z();
        this.playBossInterruptStagger();
      }
      if (shouldPlayBossTetherBreak) {
        this.z();
        this.playBossTetherBreak();
      }
      if (hasCounterplayHeatFlareVent) {
        this.z();
        this.playBossHeatFlareDeflect();
      }
      if (hasOverheatBlast) {
        this.z();
        this.playOverheatBlast(bestOverheatBlastClusterTier);
      }
      if (hasMortarDetonate) {
        this.x(bestMortarX);
        this.playMortarDetonate(bestMortarIntensity, bestMortarHitCount);
      }
      const bh = sc.bh;
      const bv = sc.bv;
      const bx = sc.bx;
      const rh = sc.rh;
      const rc = sc.rc;
      const rfv = sc.rfv;
      const rx = sc.rx;
      if (rh[1] !== 0) {
        this.x(rx[1]!);
        this.qchHits = rc[1]!;
        this.playQuenchCone(rfv[1]!);
      }
      if (rh[2] !== 0) {
        this.x(rx[2]!);
        this.fabHits = rc[2]!;
        this.playFuelAirBlast(rfv[2]!);
      }
      if (rh[3] !== 0) {
        this.x(rx[3]!);
        this.blkHits = rc[3]!;
        this.playBulwarkSlam(rfv[3]!);
      }
      if (bh[3] !== 0) {
        this.x(bx[3]!);
        this.playTrenchSpike(bv[3]!);
      }
      if (rh[4] !== 0) {
        this.x(rx[4]!);
        this.frnHits = rc[4]!;
        this.playFurnaceBlast(rfv[4]!);
      }
      if (bh[0] !== 0) {
        this.x(bx[0]!);
        this.playResonanceCrater(bv[0]!);
      }
      if (hasShieldDischarge) {
        this.z();
        this.playShieldDischarge(maxShieldSpent);
      }
      if (hasThermalShieldCapacitor) {
        this.z();
        this.playThermalShieldCapacitor(
          thermalShieldCancelledOverheat,
          maxThermalShieldBarrier,
        );
      }
      if (rh[6] !== 0 || rh[7] !== 0) {
        const hasVabTurret = rh[6] !== 0;
        const hasVabNorm = rh[7] !== 0;
        const chosenX = hasVabTurret
          ? isFiniteNum(rx[6]!)
            ? rx[6]!
            : hasVabNorm
              ? rx[7]!
              : Number.NaN
          : rx[7]!;
        const chosenRadius = hasVabTurret
          ? isFiniteNum(rfv[6]!)
            ? rfv[6]!
            : hasVabNorm
              ? rfv[7]!
              : Number.NaN
          : rfv[7]!;
        this.x(chosenX);
        this.vabHits = hasVabTurret ? rc[6]! : rc[7]!;
        this.playVolatileAshfallBlast(chosenRadius, hasVabTurret);
      }
      if (rh[5] !== 0) {
        this.x(rx[5]!);
        this.grvHits = rc[5]!;
        this.playGravityBarricadeBlast(rfv[5]!);
      }
      if (bh[5] !== 0) {
        this.x(bx[5]!);
        this.playShatterBreachCone(bv[5]!);
      }
      if (sc.dh[0] !== 0) {
        this.x(sc.dx[0]!);
        this.playDeployableSpawn(sc.dk[0]);
      }
      if (rh[10] !== 0) {
        this.x(rx[10]!);
        this.embHits = rc[10]!;
        this.playEmberDetonate(rfv[10]!);
      }
      if (rh[8] !== 0 || rh[9] !== 0) {
        const hasSmnEmp = rh[8] !== 0;
        const hasSmnNorm = rh[9] !== 0;
        const chosenX = hasSmnEmp
          ? isFiniteNum(rx[8]!)
            ? rx[8]!
            : hasSmnNorm
              ? rx[9]!
              : Number.NaN
          : rx[9]!;
        this.x(chosenX);
        this.smnHits = hasSmnEmp ? rc[8]! : rc[9]!;
        this.playSlagMineDetonate(hasSmnEmp);
      }
      if (bh[2] !== 0) {
        this.x(bx[2]!);
        this.playCinderletDetonate(bv[2]!);
      }
      if (normalKillCount > 0 && this.canSynthesize()) {
        const killAvgX = normalKillXCount > 0 ? normalKillXMean : Number.NaN;
        if (normalKillCount >= 3) {
          this.x(killAvgX);
          const playedSweep = this.playMultiKillSweep(
            normalKillCount,
            hasCritNormalKill,
            hasWarderKill,
          );
          if (!playedSweep && hasWarderKill) {
            this.x(killAvgX);
            this.playWarderBarrierCollapse();
          }
        } else if (hasWarderKill) {
          this.x(killAvgX);
          this.playWarderBarrierCollapse();
        } else {
          this.x(killAvgX);
          this.playKill(false, firstNormalKillKind);
        }
      }
      if (bh[4] !== 0) {
        this.x(bx[4]!);
        this.playSlagContagion(bv[4]!, maxSlagContagionChainDepth);
      }
      if (rh[0] !== 0) {
        this.x(rx[0]!);
        this.ovrHits = rc[0]!;
        this.playOverkillBlast(rfv[0]!);
      }
      if (hasArcChain) {
        this.x(arcChainXCount > 0 ? arcChainXMean : Number.NaN);
        this.playArcChain(arcChainViaPylon);
      }
      if (bh[1] !== 0) {
        this.x(bx[1]!);
        this.playCapacitorStrike(bv[1]!);
      }
      if (hasPainShackle) {
        this.x(painShackleXCount > 0 ? painShackleXMean : Number.NaN);
        this.playPainShackleLink();
      }
      if (hasKilnDraftWind) {
        this.z();
        this.playKilnDraftWind(maxKilnDraftDurationTicks);
      }
      if (hasFilamentSpawn) {
        this.x(filamentSpawnXCount > 0 ? filamentSpawnXMean : Number.NaN);
        this.playFilamentSpawn();
      }
      if (hasGuardrailBounce) {
        if (guardrailSide === 'left') {
          this.setNextVoicePan(-GUARDRAIL_BOUNCE_PAN);
        } else if (guardrailSide === 'right') {
          this.setNextVoicePan(GUARDRAIL_BOUNCE_PAN);
        } else {
          this.x(guardrailX);
        }
        this.playGuardrailBounce(guardrailSide);
      }
      if (sc.dh[1] !== 0) {
        this.x(sc.dx[1]!);
        this.playDeployableFire(sc.dk[1]);
      }
      if (piercedHitCount > 0 && this.canSynthesize()) {
        this.x(piercedHitXCount > 0 ? piercedHitXMean : Number.NaN);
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
      this.ovrHits = 0;
      this.fabHits = 0;
      this.blkHits = 0;
      this.qchHits = 0;
      this.frnHits = 0;
      this.grvHits = 0;
      this.vabHits = 0;
      this.smnHits = 0;
      this.embHits = 0;
      this.z();
    }
  }

  playFire(
    weaponId: string,
    heatRatio = 0,
    inRedlineOverride?: boolean,
    delivery?: TurretDelivery,
    redlineMaxRatio?: number,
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
      const redlineUpper =
        redlineMaxRatio !== undefined && isFiniteNum(redlineMaxRatio)
          ? clamp01(redlineMaxRatio)
          : 0.9;
      const inRedline =
        typeof inRedlineOverride === 'boolean'
          ? inRedlineOverride
          : clampedHeat >= 0.7 && clampedHeat <= redlineUpper;
      return redlineMaxRatio !== undefined
        ? this.playTurretFire(explicitDelivery, inRedline, clampedHeat, redlineMaxRatio)
        : this.playTurretFire(explicitDelivery, inRedline, clampedHeat);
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

    const pitch = this.p();

    const s = this.s;
    switch (kind) {
      case 'heavy_cannon': {
        const base = dbToGain(-6);
        putTone(s, 0, T_SINE, 150, 42, 0.22, 0.002, base * 0.85, pitch);
        putNoise(s, 0, N_WHITE, 0.22, 0.002, base * 0.65, F_BP, 420 * pitch, 0, 1.2);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }

      case 'autocannon': {
        const base = dbToGain(-11);
        const clampedHeat = clamp01(heatRatio);
        const redlineUpper =
          redlineMaxRatio !== undefined && isFiniteNum(redlineMaxRatio)
            ? clamp01(redlineMaxRatio)
            : 0.9;
        const inRedline =
          typeof inRedlineOverride === 'boolean'
            ? inRedlineOverride
            : clampedHeat >= 0.7 && clampedHeat <= redlineUpper;
        const heatLift = clampedHeat > 0.7 ? 1 + ((clampedHeat - 0.7) / 0.3) * 0.22 : 1;
        const effectivePitch = pitch * heatLift;
        putTone(s, 0, T_TRI, 320, 120, 0.06, 0.001, base * (inRedline ? 0.88 : 0.8), effectivePitch);
        if (inRedline) {
          // Crisp resonant chamber overtone when firing inside the [70%, 90%] +45% redline sweet spot
          putTone(s, 1, T_SINE, 640, 390, 0.055, 0.001, base * 0.42, effectivePitch);
        }
        putNoise(s, 0, N_WHITE, 0.06, 0.001, base * (inRedline ? 0.62 : 0.55), F_HP, 1800 * effectivePitch, 0, 0.9);
        return this.renderVoice(
          inRedline ? s.t[2] : s.t[1],
          s.n[1],
          slot,
        );
      }

      case 'scattergun': {
        const base = dbToGain(-6.5);
        putTone(s, 0, T_SINE, 180, 60, 0.165, 0.002, base * 0.7, pitch);
        putNoise(s, 0, N_WHITE, 0.165, 0.002, base * 0.85, F_BP, 1100, 450, 0.7, pitch);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }

      case 'pierce_lance': {
        const base = dbToGain(-7);
        putFilteredTone(s, 0, T_SAW, 1800, 520, 0.13, 0.001, base * 0.65, F_HP, 900, 0, 1.0, pitch);
        putTone(s, 1, T_SINE, 2400, 1100, 0.13, 0.001, base * 0.55, pitch);
        return this.renderVoice(s.t[2], s.n[0], slot);
      }

      case 'boomerang_blade': {
        const base = dbToGain(-8);
        putTone(s, 0, T_SINE, 680, 420, 0.18, 0.008, base * 0.55, pitch);
        putNoise(s, 0, N_PINK, 0.18, 0.008, base * 0.85, F_BP, 420, 520, 2.8, pitch, 0, 0, 1150, 0.45);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }

      case 'incendiary_mortar': {
        const base = dbToGain(-7);
        putTone(s, 0, T_SINE, 190, 75, 0.11, 0.002, base * 0.85, pitch);
        putNoise(s, 0, N_WHITE, 0.11, 0.002, base * 0.45, F_HP, 3200 * pitch, 0, 1.0);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }
    }
  }

  playTurretFire(
    delivery: TurretDelivery = 'rapid_stream',
    inRedline = false,
    heatRatio = 0,
    redlineMaxRatio?: number,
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

    const pitch = this.p();
    const clampedHeat = clamp01(heatRatio);
    const redlineActive = Boolean(inRedline);

    const s = this.s;
    switch (resolvedDelivery) {
      case 'rapid_stream': {
        const base = dbToGain(-11);
        const heatLift = clampedHeat > 0.7 ? 1 + ((clampedHeat - 0.7) / 0.3) * 0.22 : 1;
        const effectivePitch = pitch * heatLift;
        putTone(s, 0, T_TRI, 320, 120, 0.06, 0.001, base * (redlineActive ? 0.88 : 0.8), effectivePitch);
        if (redlineActive) {
          putTone(s, 1, T_SINE, 680, 410, 0.055, 0.001, base * 0.44, effectivePitch);
        }
        putNoise(s, 0, N_WHITE, 0.06, 0.001, base * (redlineActive ? 0.66 : 0.55), F_HP, redlineActive ? 2350 : 1800, 0, redlineActive ? 1.3 : 0.9, effectivePitch);
        return this.renderVoice(
          appendDangerStrainTone(s, redlineActive ? 2 : 1, base, pitch, clampedHeat, redlineMaxRatio),
          s.n[1],
          slot,
        );
      }

      case 'pierce_slug': {
        // Heavy low-end railgun thump (110Hz -> 42Hz) + metallic high-Q crack transient
        const base = dbToGain(-6.5);
        putTone(s, 0, T_SINE, 110, 42, 0.24, 0.002, base * (redlineActive ? 0.86 : 0.8), pitch);
        putFilteredTone(s, 1, T_TRI, 1950, 740, 0.042, 0.001, base * (redlineActive ? 0.42 : 0.34), F_BP, 2400, 1150, 4.8, pitch);
        putNoise(s, 0, N_WHITE, 0.095, 0.001, base * 0.46, F_BP, 1650, 520, 3.2, pitch);
        return this.renderVoice(appendDangerStrainTone(s, 2, base, pitch, clampedHeat, redlineMaxRatio), s.n[1], slot);
      }

      case 'breach_scatter': {
        // Wide thunderous shotgun blast: broadband filtered noise burst + chesty 140Hz -> 38Hz sweep
        const base = dbToGain(-7);
        putTone(s, 0, T_SINE, 140, 38, 0.19, 0.002, base * (redlineActive ? 0.82 : 0.76), pitch);
        putNoise(s, 0, N_WHITE, 0.175, 0.002, base * (redlineActive ? 0.68 : 0.62), F_BP, 1250, 340, 0.55, pitch);
        putNoise(s, 1, N_PINK, 0.15, 0.002, base * 0.34, F_LP, 580, 160, 0.8, pitch);
        return this.renderVoice(appendDangerStrainTone(s, 1, base, pitch, clampedHeat, redlineMaxRatio), s.n[2], slot);
      }

      case 'escalating_lance': {
        // Hyper-fast high-voltage magnetic needle zip-crack (1400Hz -> 420Hz tight saw/square sweep)
        const base = dbToGain(-7.5);
        putFilteredTone(s, 0, T_SAW, 1400, 420, 0.115, 0.001, base * (redlineActive ? 0.72 : 0.65), F_BP, 2100, 680, 2.6, pitch);
        putFilteredTone(s, 1, T_SQR, 2800, 920, 0.075, 0.001, base * (redlineActive ? 0.38 : 0.32), F_HP, 1400, 0, 1.5, pitch);
        putNoise(s, 0, N_WHITE, 0.045, 0.001, base * 0.42, F_HP, 3400 * pitch, 0, 1.8);
        return this.renderVoice(appendDangerStrainTone(s, 2, base, pitch, clampedHeat, redlineMaxRatio), s.n[1], slot);
      }

      case 'delayed_mortar': {
        // Hollow metallic mortar tube thump (190Hz -> 68Hz damped sine + hollow tube ring)
        const base = dbToGain(-7);
        putTone(s, 0, T_SINE, 190, 68, 0.155, 0.002, base * (redlineActive ? 0.86 : 0.8), pitch);
        putFilteredTone(s, 1, T_TRI, 380, 165, 0.085, 0.002, base * 0.34, F_BP, 460, 0, 3.4, pitch);
        putNoise(s, 0, N_PINK, 0.095, 0.002, base * 0.38, F_BP, 950, 320, 1.6, pitch);
        return this.renderVoice(appendDangerStrainTone(s, 2, base, pitch, clampedHeat, redlineMaxRatio), s.n[1], slot);
      }

      case 'returning_blade': {
        // Metallic whirling sawblade whoosh-zing on launch
        const base = dbToGain(-7.5);
        putFilteredTone(s, 0, T_TRI, 760, 440, 0.185, 0.006, base * (redlineActive ? 0.56 : 0.48), F_BP, 1100, 620, 2.4, pitch);
        putTone(s, 1, T_SINE, 1880, 1240, 0.11, 0.003, base * (redlineActive ? 0.32 : 0.24), pitch);
        putNoise(s, 0, N_PINK, 0.195, 0.01, base * 0.72, F_BP, 420, 480, 3.0, pitch, 0, 0, 1280, 0.42);
        return this.renderVoice(appendDangerStrainTone(s, 2, base, pitch, clampedHeat, redlineMaxRatio), s.n[1], slot);
      }
    }
  }

  playMortarDetonate(intensityOrRadius = 1, clusterHitCount = 0): boolean {
    const slot = this.b('mortar_detonate', MORTAR_DETONATE_COOLDOWN_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.p();
    const normalizedScale = normalizeMortarScale(intensityOrRadius);
    const base = dbToGain(-5.5) * Math.min(1.0, 0.75 + 0.25 * normalizedScale);

    // Deep resonant sub-bass blast drop (96Hz -> 30Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 96, 30, 0.34, 0.003, base * 0.74, pitch);
    // Mid-low concussive shell body punch
    putFilteredTone(s, 1, T_SAW, 165, 48, 0.2, 0.002, base * 0.3, F_LP, 620, 140, 1.4, pitch);

    // Broad resonant low-end blast rumble
    putNoise(s, 0, N_PINK, 0.4, 0.003, base * 0.46, F_LP, 920, 130, 1.0, pitch, 0, 0, 380, 0.42);
    // Staggered crackling cinder tail (+75ms)
    putNoise(s, 1, N_WHITE, 0.28, 0.006, base * 0.28, F_BP, 3400, 1550, 3.2, pitch, 0.075);
    // Secondary cinder ember crackle snap (+170ms)
    putNoise(s, 2, N_WHITE, 0.14, 0.002, base * 0.2, F_HP, 2600 * pitch, 0, 2.0, 1, 0.17);

    const isClusterHit =
      typeof clusterHitCount === 'number' &&
      isFiniteNum(clusterHitCount) &&
      clusterHitCount >= 3;
    if (isClusterHit) {
      const clusterTier = Math.min(3, Math.trunc(clusterHitCount) - 3);
      // Incandescent bronze-gold harmonic confirmation resonance (+18ms)
      putFilteredTone(
        s,
        2,
        T_TRI,
        520 + clusterTier * 45,
        780 + clusterTier * 65,
        0.14,
        0.002,
        base * (0.2 + clusterTier * 0.02),
        F_BP,
        1180 + clusterTier * 90,
        1680 + clusterTier * 110,
        3.2,
        pitch,
        0.018,
      );
      return this.renderVoice(s.t[3], s.n[3], slot);
    }

    return this.renderVoice(s.t[2], s.n[3], slot);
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

    const pitch = this.p();

    const s = this.s;
    if (resolvedPhase === 'hover') {
      // Subtle rhythmic double-pulse apex metallic hum/whirr
      putFilteredTone(s, 0, T_TRI, 420, 460, 0.095, 0.008, 0.14, F_BP, 920, 0, 3.2, pitch);
      putFilteredTone(s, 1, T_TRI, 460, 510, 0.095, 0.008, 0.135, F_BP, 1040, 0, 3.4, pitch, 0.085);
      putNoise(s, 0, N_PINK, 0.185, 0.012, 0.15, F_BP, 780, 840, 3.6, pitch, 0, 0, 1220, 0.5);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    // Return sweep: rising metallic doppler pull + steel edge shimmer + whirling air-cut
    putFilteredTone(s, 0, T_SAW, 540, 920, 0.15, 0.008, 0.15, F_BP, 1180, 1960, 3.0, pitch);
    putTone(s, 1, T_SINE, 1260, 1780, 0.12, 0.006, 0.105, pitch, 0.02);
    putNoise(s, 0, N_PINK, 0.16, 0.01, 0.17, F_BP, 520, 680, 2.8, pitch, 0, 0, 1520, 0.55);
    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playBladeReturn(): boolean {
    return this.playBladeHoverOrReturn('return');
  }

  playBladeCatch(inRedline = false): boolean {
    const slot = this.b('blade:catch', BLADE_CATCH_THROTTLE_MS, 2, 3);
    if (!slot) {
      return false;
    }

    const redline = Boolean(inRedline);
    const pitch = this.p();
    const s = this.s;

    // Short mid-low mechanical magnetic latch clack (420Hz -> 165Hz triangle, 44ms)
    putFilteredTone(
      s,
      0,
      T_TRI,
      420,
      165,
      0.044,
      0.001,
      redline ? 0.14 : 0.15,
      F_LP,
      1350,
      520,
      1.6,
      pitch,
    );
    // High-Q damped metallic rail shing resonance (+8ms staggered, 1480Hz -> 1240Hz, Q = 6.2)
    putFilteredTone(
      s,
      1,
      T_TRI,
      1480,
      1240,
      redline ? 0.094 : 0.09,
      0.002,
      redline ? 0.095 : 0.105,
      F_BP,
      1520,
      1260,
      6.2,
      pitch,
      0.008,
    );
    if (redline) {
      // Overcharged high-fifth -> octave thermal harmonic shimmer (+11ms, 2220Hz -> 2960Hz)
      putTone(s, 2, T_SINE, 2220, 2960, 0.104, 0.002, 0.115, pitch, 0.011);
    }
    // High-Q metallic fork-catcher detent contact transient (white noise bandpass)
    putNoise(
      s,
      0,
      N_WHITE,
      redline ? 0.044 : 0.036,
      0.001,
      redline ? 0.078 : 0.07,
      F_BP,
      redline ? 3950 : 2900,
      redline ? 2850 : 1950,
      redline ? 5.2 : 5.5,
      pitch,
    );
    return this.renderVoice(redline ? s.t[3] : s.t[2], s.n[1], slot);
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

    const s = this.s;
    if (opts.isCrit) {
      const slot = this.prepareVoiceSlot('hit:crit', HIT_CRIT_THROTTLE_MS, 2);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-5);
      if (tier === 'heavy') {
        putTone(s, 0, T_SINE, 135, 48, 0.15, 0.001, base * 0.64, pitch);
        putTone(s, 1, T_TRI, 1680, 2580, 0.145, 0.001, base * 0.42, pitch);
        putTone(s, 2, T_SINE, 2520, 3200, 0.11, 0.001, base * 0.2, pitch, 0.006);
        putNoise(s, 0, N_WHITE, 0.042, 0.001, base * 0.24, F_HP, 3200 * pitch, 0, 1.4);
        return this.renderVoice(s.t[3], s.n[1], slot);
      }
      putTone(s, 0, T_SINE, 160, 65, 0.135, 0.001, base * 0.85, pitch);
      putTone(s, 1, T_TRI, 1600, 2400, 0.135, 0.001, base * 0.65, pitch);
      return this.renderVoice(s.t[2], s.n[0], slot);
    }

    if (opts.bypassedShield === true) {
      const slot = this.prepareVoiceSlot('hit:shield_bypass', HIT_SHIELD_BYPASS_THROTTLE_MS, 2);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-7.5);
      putTone(s, 0, T_TRI, 290, 120, 0.052, 0.001, base * 0.62, pitch);
      putFilteredTone(s, 1, T_SAW, 1960, 980, 0.068, 0.001, base * 0.36, F_BP, 2400, 1300, 3.6, pitch);
      putNoise(s, 0, N_WHITE, 0.044, 0.001, base * 0.32, F_HP, 3600 * pitch, 0, 1.8);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    if (isPureShieldAbsorb) {
      const slot = this.prepareVoiceSlot('hit:shield_absorb', HIT_SHIELD_ABSORB_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-7.5);
      putTone(s, 0, T_SINE, 1160, 940, 0.092, 0.001, base * 0.52, pitch);
      putFilteredTone(s, 1, T_TRI, 1840, 1460, 0.088, 0.001, base * 0.4, F_BP, 2100, 0, 4.6, pitch);
      putNoise(s, 0, N_WHITE, 0.065, 0.001, base * 0.36, F_BP, 2900, 1850, 4.2, pitch);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    if (opts.armorMitigated) {
      const slot = this.prepareVoiceSlot('hit:armored', HIT_ARMORED_THROTTLE_MS, 1);
      if (!slot) {
        return false;
      }
      const pitch = this.nextPitchFactor();
      const base = dbToGain(-8);
      putTone(s, 0, T_SINE, 1480 * pitch, 0, 0.085, 0.001, base * 0.6);
      putTone(s, 1, T_SINE, 2190 * pitch, 0, 0.085, 0.001, base * 0.5);
      putNoise(s, 0, N_WHITE, 0.085, 0.001, base * 0.45, F_BP, 2600 * pitch, 0, 4.5);
      return this.renderVoice(s.t[2], s.n[1], slot);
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
      putTone(s, 0, T_TRI, 390, 185, 0.03, 0.001, base * 0.72, pitch);
      putNoise(s, 0, N_WHITE, 0.028, 0.001, base * (0.42 + hardness * 0.16), F_BP, 2100 * pitch, 0, 2.1);
      return this.renderVoice(s.t[1], s.n[1], slot);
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

      putTone(s, 0, T_SINE, 128, 44, 0.11, 0.001, hasHarmonicPing ? base * 0.54 : base * 0.64, effectivePitch);
      putFilteredTone(s, 1, T_TRI, 310, 115, 0.082, 0.001, hasHarmonicPing ? base * 0.32 : base * 0.38, F_LP, 1150, 340, 1.3, effectivePitch);

      if (hasHarmonicPing) {
        const pingGainFactor = 0.16 + Math.min(4, pierceCount - 2) * 0.025;
        putFilteredTone(s, 2, T_SINE, 880, 0, 0.065, 0.001, base * pingGainFactor, F_BP, 880, 0, 6.0, pierceScale);
      }

      putNoise(s, 0, N_WHITE, 0.088, 0.001, hasHarmonicPing ? base * noiseMix * 0.74 : base * noiseMix, F_BP, 1250, 380, 1.2, effectivePitch);

      return this.renderVoice(
        hasHarmonicPing ? s.t[3] : s.t[2],
        s.n[1],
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

    putTone(s, 0, T_TRI, 260, 110, 0.045, 0.001, hasHarmonicPing ? base * 0.6 : base * 0.8, effectivePitch);

    if (hasHarmonicPing) {
      const pingGainFactor = 0.16 + Math.min(4, pierceCount - 2) * 0.025;
      putFilteredTone(s, 1, T_SINE, 880, 0, 0.06, 0.001, base * pingGainFactor, F_BP, 880, 0, 6.0, pierceScale);
    }

    putNoise(s, 0, N_WHITE, 0.045, 0.001, hasHarmonicPing ? base * noiseMix * 0.72 : base * noiseMix, F_BP, 1400 * effectivePitch, 0, 1.6);

    return this.renderVoice(
      hasHarmonicPing ? s.t[2] : s.t[1],
      s.n[1],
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

    const pitch = this.p();
    const base = dbToGain(-6);
    const durationSec = 0.17;

    const s = this.s;
    putTone(s, 0, T_SINE, 140, 48, durationSec, 0.002, base * 0.78, pitch);
    putNoise(s, 0, N_WHITE, durationSec, 0.002, base * 0.8, F_BP, 1300, 380, 1.1, pitch);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playMultiKillSweep(killCount: number, hasCrit = false, hasWarder = false): boolean {
    if (!this.canSynthesize() || !isFiniteNum(killCount)) {
      this.nextVoicePan = 0;
      return false;
    }

    const count = Math.floor(killCount);
    if (count < 3) {
      this.nextVoicePan = 0;
      return false;
    }

    const s = this.s;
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
      this.setScratchTone(0, OSC_SHAPES[T_SINE]!, 94 * pitch, 32 * pitch, 0.26, 0.002, base * 0.68);
      // Structural crunch body
      this.setScratchTone(1, OSC_SHAPES[T_SAW]!, 285 * pitch, 105 * pitch, 0.16, 0.003, base * 0.26);
      this.setScratchToneFilter(1, FLT_TYPES[F_LP]!, 840 * pitch, 220 * pitch, 1.3);
      // Staggered industrial fifth confirmation
      this.setScratchTone(
        2,
        OSC_SHAPES[T_TRI]!,
        660 * pitch,
        990 * pitch,
        0.14,
        0.003,
        base * (hasCrit ? 0.3 : 0.22),
        0.032,
      );
      this.setScratchToneFilter(2, FLT_TYPES[F_BP]!, 880 * pitch, undefined, 2.6);
      if (hasWarder) {
        // Descending warder barrier-shatter ring
        this.setScratchTone(
          3,
          OSC_SHAPES[T_SINE]!,
          1360 * pitch,
          420 * pitch,
          0.17,
          0.002,
          base * 0.28,
          0.018,
        );
        this.setScratchToneFilter(3, FLT_TYPES[F_BP]!, 980 * pitch, undefined, 3.4);
      }
      // Wide ash-collapse tail
      this.setScratchNoise(
        0,
        NOISE_COLORS[N_WHITE]!,
        0.26,
        0.003,
        base * 0.58,
        FLT_TYPES[F_BP]!,
        1800 * pitch,
        340 * pitch,
        0.9,
      );
      const playedCollapse = this.renderVoice(
        hasWarder ? s.t[4] : s.t[3],
        s.n[1],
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
    this.setScratchTone(0, OSC_SHAPES[T_SINE]!, 135 * pitch, 44 * pitch, 0.19, 0.002, base * 0.66);
    // Crisp ceramic/ash shatter harmonic
    this.setScratchTone(1, OSC_SHAPES[T_TRI]!, 520 * pitch, 220 * pitch, 0.11, 0.002, base * 0.26);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 480 * pitch, 240 * pitch, 2.2);
    let toneCount: 2 | 3 | 4 = 2;
    if (hasWarder) {
      // Descending barrier-shatter chime
      this.setScratchTone(
        toneCount,
        OSC_SHAPES[T_SINE]!,
        1320 * pitch,
        420 * pitch,
        0.15,
        0.002,
        base * 0.28,
        0.012,
      );
      this.setScratchToneFilter(toneCount, FLT_TYPES[F_BP]!, 960 * pitch, undefined, 3.2);
      toneCount = 3;
    }
    if (hasCrit) {
      // Crisp high brass glint
      this.setScratchTone(
        toneCount,
        OSC_SHAPES[T_TRI]!,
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
      NOISE_COLORS[N_WHITE]!,
      0.2,
      0.002,
      base * 0.62,
      FLT_TYPES[F_BP]!,
      1550 * pitch,
      400 * pitch,
      1.0,
    );
    const playedSweep = this.renderVoice(s.t[toneCount], s.n[1], slot);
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
    this.setScratchTone(0, OSC_SHAPES[T_SINE]!, 132 * pitch, 46 * pitch, 0.18, 0.002, base * 0.62);
    // Crisp teal-glass barrier collapse descent
    this.setScratchTone(1, OSC_SHAPES[T_SINE]!, 1340 * pitch, 410 * pitch, 0.17, 0.002, base * 0.34);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 1020 * pitch, 460 * pitch, 3.2);
    // Subtle brittle crack transient
    this.setScratchTone(2, OSC_SHAPES[T_TRI]!, 2180 * pitch, 1240 * pitch, 0.065, 0.001, base * 0.18);
    this.setScratchToneFilter(2, FLT_TYPES[F_HP]!, 1200 * pitch, undefined, 1.6);
    // Crystalline shatter hiss
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.15,
      0.001,
      base * 0.46,
      FLT_TYPES[F_BP]!,
      2400 * pitch,
      850 * pitch,
      1.8,
    );
    const s = this.s;
    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playBossDeathExplosion(bossKind?: string): boolean {
    const slot = this.b('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, 1);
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
    const s = this.s;
    putTone(s, 0, T_SINE, subStart, subEnd, 0.32, 0.003, base * 0.72);
    // Deep hull-collapse sub tail extending past secondary detonation
    putTone(s, 1, T_SINE, tailStart, tailEnd, 0.56, 0.02, base * 0.42, 1, 0.06, 0.08);
    // Staggered secondary blast core punch (+140ms)
    putFilteredTone(s, 2, T_SAW, coreStart, coreEnd, 0.26, 0.002, base * 0.36, F_LP, coreLpStart, coreLpEnd, 1.4, 1, 0.14);
    // High-passed metallic/prism/anvil debris clatter transients (+260ms..+480ms)
    putFilteredTone(s, 3, T_TRI, d1Start, d1End, 0.075, 0.001, base * 0.18, F_HP, isFinale ? 920 : isAbyssal ? 820 : isHeavy ? 1350 : 1100, 0, 1.6, 1, 0.26);
    putFilteredTone(s, 4, isHeavy ? T_SINE : T_SQR, d2Start, d2End, 0.08, 0.001, base * 0.13, F_HP, isFinale ? 1300 : isAbyssal ? 1150 : isHeavy ? 1850 : 1500, 0, 2.0, 1, 0.355);
    putFilteredTone(s, 5, T_TRI, d3Start, d3End, 0.095, 0.001, base * 0.15, F_HP, isFinale ? 780 : isAbyssal ? 760 : isHeavy ? 1250 : 1000, 0, 1.8, 1, 0.465);

    // Broadband explosion rumble burst
    putNoise(s, 0, N_PINK, 0.58, 0.004, base * 0.48, F_LP, 1100, 140, 0.9, 1, 0, 0.06, 420, 0.4);
    // Initial detonation shock crack
    putNoise(s, 1, N_WHITE, 0.19, 0.002, base * 0.34, F_BP, 1500, 380, 0.8);
    // Staggered secondary blast crack burst (+140ms)
    putNoise(s, 2, N_WHITE, 0.22, 0.002, base * 0.38, F_BP, 2100, 460, 1.1, 1, 0.14);

    return this.renderVoice(s.t[6], s.n[3], slot);
  }

  /**
   * Grand Climax Tide 20 Tidebringer defeat cue: 6-stage cascading industrial collapse
   * resolving into a resonant +580ms industrial brass victory triad chord (D3/A3/D4/F#4).
   */
  playBossClimaxDeath(): boolean {
    const slot = this.b('kill:boss', BOSS_DEATH_THROTTLE_MS, 4, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-4.2);

    // Stage 1 (0ms): Colossal primary core implosion drop (64 Hz -> 22 Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 64, 22, 0.42, 0.003, base * 0.68);
    // Stage 2 (+120ms): Carapace fracture sweep
    putFilteredTone(s, 1, T_SAW, 156, 42, 0.24, 0.002, base * 0.3, F_LP, 820, 160, 1.4, 1, 0.12);
    // Stage 3 (+245ms): Metallic crown shatter clang
    putFilteredTone(s, 2, T_TRI, 1840, 1220, 0.11, 0.001, base * 0.16, F_HP, 1050, 0, 1.8, 1, 0.245);
    // Stage 4 (+380ms): Secondary abyssal rupture sub punch
    putFilteredTone(s, 3, T_SAW, 124, 32, 0.26, 0.002, base * 0.32, F_LP, 680, 130, 1.5, 1, 0.38);
    // Stage 5 (+530ms): Final sovereign furnace collapse drop
    putTone(s, 4, T_SINE, 82, 26, 0.32, 0.003, base * 0.46, 1, 0.53);
    // Stage 6 (+580ms): Resonant industrial brass victory fanfare chord (D3 + A3 + D4 + F#4)
    putFilteredTone(s, 5, T_SAW, 146.83, 0, 0.78, 0.055, base * 0.22, F_LP, 360, 420, 1.5, 1, 0.58, 0.26, 980, 0.45);
    putFilteredTone(s, 6, T_SAW, 220, 0, 0.76, 0.06, base * 0.18, F_LP, 440, 520, 1.4, 1, 0.59, 0.24, 1180, 0.45);
    putFilteredTone(s, 7, T_TRI, 293.66, 0, 0.75, 0.065, base * 0.18, F_LP, 620, 760, 1.2, 1, 0.6, 0.24, 1520, 0.45);
    putFilteredTone(s, 8, T_TRI, 369.99, 0, 0.72, 0.07, base * 0.15, F_LP, 760, 880, 1.2, 1, 0.615, 0.22, 1840, 0.45);

    // Deep sustained furnace rumble across stages 1..5
    putNoise(s, 0, N_PINK, 0.68, 0.004, base * 0.44, F_LP, 1200, 140, 0.9, 1, 0, 0.14, 460, 0.48);
    // Primary core crack (0ms)
    putNoise(s, 1, N_WHITE, 0.18, 0.002, base * 0.32, F_BP, 1650, 400, 0.85);
    // Secondary crown shatter blast (+245ms)
    putNoise(s, 2, N_WHITE, 0.2, 0.002, base * 0.32, F_BP, 2200, 520, 1.1, 1, 0.245);
    // Final supernova rupture crack (+530ms)
    putNoise(s, 3, N_WHITE, 0.24, 0.002, base * 0.34, F_BP, 2450, 480, 1.0, 1, 0.53);

    const played = this.renderVoice(s.t[9], s.n[4], slot);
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
    const slot = this.b('overheat', 0, 3, 3);
    if (!slot) {
      return false;
    }

    const s = this.s;
    if (entered) {
      const base = dbToGain(-5.5);
      // Heavier metallic breach-jam slam (square 180Hz -> 72Hz, 50ms)
      putTone(s, 0, T_SQR, 180, 72, 0.05, 0.001, base * 0.46);
      // Heavy low breach-lock sub-thud (sine 120Hz -> 46Hz, 95ms)
      putTone(s, 1, T_SINE, 120, 46, 0.095, 0.002, base * 0.54);
      // Fuller pressurized steam blowoff hiss (white noise bandpass 3100Hz -> 820Hz, Q = 2.0, 520ms)
      putNoise(s, 0, N_WHITE, 0.52, 0.005, base * 0.72, F_BP, 3100, 820, 2.0);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    const base = dbToGain(-8);
    putTone(s, 0, T_TRI, 880, 1320, 0.07, 0.001, base * 0.85);
    return this.renderVoice(s.t[1], s.n[0], slot);
  }

  playOverheatBlast(clusterHitCount = 0): boolean {
    const slot = this.b('overheat_blast', 0, 3, 2);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    const s = this.s;
    putTone(s, 0, T_SINE, 110, 34, 0.32, 0.003, base * 0.9);
    putNoise(s, 0, N_WHITE, 0.32, 0.003, base * 0.75, F_LP, 380, 0, 0.9);

    const isClusterHit =
      typeof clusterHitCount === 'number' &&
      isFiniteNum(clusterHitCount) &&
      clusterHitCount >= 3;
    if (isClusterHit) {
      const clusterTier = Math.min(3, Math.trunc(clusterHitCount) - 3);
      // Staggered (+16ms) bandpass-filtered triangle molten thermal-vent shock resonance
      putFilteredTone(
        s,
        1,
        T_TRI,
        420 + clusterTier * 48,
        175 + clusterTier * 22,
        0.21 + clusterTier * 0.025,
        0.003,
        base * (0.34 + clusterTier * 0.055),
        F_BP,
        760 + clusterTier * 110,
        320 + clusterTier * 45,
        2.8,
        1,
        0.016,
      );
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playTurretHit(variant?: TurretHitAudioVariant): boolean {
    if (variant === 'self_burn') {
      this.z();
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

    const s = this.s;
    if (variant === 'self_burn') {
      const pitch = this.p();
      const base = dbToGain(-6.5);
      // Internal thermal scorch thump (sine 126Hz -> 46Hz, 165ms)
      putTone(s, 0, T_SINE, 126, 46, 0.165, 0.002, base * 0.58, pitch);
      // Scorched metallic heat-stress buzz (bandpass sawtooth 680Hz -> 290Hz, +6ms, 115ms)
      putFilteredTone(s, 1, T_SAW, 680, 290, 0.115, 0.002, base * 0.34, F_BP, 1450, 620, 2.4, pitch, 0.006);
      // High-mid thermal hiss/crackle (white noise bandpass 3300Hz -> 1250Hz, Q = 2.2, 190ms)
      putNoise(s, 0, N_WHITE, 0.19, 0.003, base * 0.54, F_BP, 3300, 1250, 2.2, pitch, 0.004);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    if (variant === 'boss_melee') {
      const pitch = this.p();
      const base = dbToGain(-5.2);
      // Seismic heavy defense-line slam sub drop (sine 74Hz -> 28Hz, 320ms)
      putTone(s, 0, T_SINE, 74, 28, 0.32, 0.002, base * 0.58, pitch);
      // Stressed iron plate crunch (lowpass sawtooth 210Hz -> 64Hz, 185ms)
      putFilteredTone(s, 1, T_SAW, 210, 64, 0.185, 0.001, base * 0.32, F_LP, 820, 190, 1.8, pitch);
      // Hull-frame metallic stress groan (+18ms bandpass triangle 340Hz -> 132Hz, 140ms)
      putFilteredTone(s, 2, T_TRI, 340, 132, 0.14, 0.002, base * 0.14, F_BP, 620, 280, 2.6, pitch, 0.018);
      // Low-mid seismic impact rumble (pink noise lowpass 950Hz -> 180Hz, 250ms)
      putNoise(s, 0, N_PINK, 0.25, 0.002, base * 0.34, F_LP, 950, 180, 1.2, pitch);
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    if (variant === 'boss_barrage') {
      const pitch = this.p();
      const base = dbToGain(-5.8);
      // Punchy artillery impact drop (sine 150Hz -> 55Hz, 175ms)
      putTone(s, 0, T_SINE, 150, 55, 0.175, 0.001, base * 0.58, pitch);
      // Sharp midrange shell-crack transient (bandpass triangle 920Hz -> 260Hz, 68ms)
      putFilteredTone(s, 1, T_TRI, 920, 260, 0.068, 0.001, base * 0.36, F_BP, 1350, 520, 2.0, pitch);
      // Crisp artillery blast noise (white noise bandpass 2200Hz -> 540Hz, Q = 1.6, 160ms)
      putNoise(s, 0, N_WHITE, 0.16, 0.001, base * 0.46, F_BP, 2200, 540, 1.6, pitch);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    const base = dbToGain(-5.5);
    putTone(s, 0, T_SINE, 95, 38, 0.24, 0.002, base * 0.85);
    putFilteredTone(s, 1, T_SQR, 520, 0, 0.09, 0.002, base * 0.48, F_LP, 1100, 0, 1.0);
    putFilteredTone(s, 2, T_SQR, 390, 0, 0.09, 0.002, base * 0.48, F_LP, 1100, 0, 1.0, 1, 0.15);
    return this.renderVoice(s.t[3], s.n[0], slot);
  }

  playBossWarningHorn(bossHint?: string | number): boolean {
    const slot = this.b('boss_warning', BOSS_WARNING_THROTTLE_MS, 4, 3);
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
      this.cfgFlt(hornFilter, recipe.hornFilter, now, durationSec);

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
        const clampedHz = safeFreqHz(voice.hz, this.maxFq());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
      }

      const airFilter = ctx.createBiquadFilter();
      nodes.push(airFilter);
      this.cfgFlt(airFilter, recipe.airFilter, now, durationSec);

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
      const airEntry = this.pushBuf(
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
      this.abortRec(record, acquiredGeneration);
      return false;
    }
  }

  playBossSpawn(bossHint?: string | number): boolean {
    const slot = this.b('boss_spawn', 0, 4, 1);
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
      const voiceOutput = this.addPan(ctx, voiceBus, record, voicePan, now);

      const hornFilter = ctx.createBiquadFilter();
      nodes.push(hornFilter);
      this.cfgFlt(hornFilter, recipe.hornFilter, now, durationSec);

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
        const clampedHz = safeFreqHz(hz, this.maxFq());
        osc.frequency.value = clampedHz;
        osc.frequency.setValueAtTime(clampedHz, now);
        osc.connect(hornFilter);
      }

      const noiseFilter = ctx.createBiquadFilter();
      nodes.push(noiseFilter);
      this.cfgFlt(noiseFilter, recipe.noiseFilter, now, durationSec);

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
      const noiseEntry = this.pushBuf(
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
      this.abortRec(record, acquiredGeneration);
      return false;
    }
  }

  playBossPhaseChange(toForm = 2, bossKind?: string): boolean {
    const slot = this.b('boss_phase_change', BOSS_PHASE_CHANGE_THROTTLE_MS, 4, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-5);
    const isForm3 = isFiniteNum(toForm) && toForm >= 3;
    const pm = BOSS_PHASE_PITCH_MULT[resolveBossAudioProfile(bossKind)];

    // Deep pitch-drop sub impact
    const s = this.s;
    putTone(s, 0, T_SINE, isForm3 ? 92 : 84, 30, 0.46, 0.004, base * 0.58, pm);
    // Heavy armored hydraulic growl
    putFilteredTone(s, 1, T_SAW, isForm3 ? 124 : 110, 44, 0.48, 0.012, base * 0.38, F_LP, isForm3 ? 760 : 640, 160, 2.0, pm);
    // Metallic armor-shear clang pair
    putFilteredTone(s, 2, T_SQR, isForm3 ? 1180 : 980, isForm3 ? 520 : 440, 0.16, 0.002, base * 0.2, F_BP, 1850, 780, 3.6, pm, 0.015);
    putFilteredTone(s, 3, T_TRI, isForm3 ? 1735 : 1440, isForm3 ? 860 : 720, 0.14, 0.002, base * 0.16, F_HP, 900, 0, 1.4, pm, 0.02);

    if (isForm3) {
      // Rising molten core hum unique to Form 3
      putFilteredTone(s, 4, T_SAW, 74, 148, 0.56, 0.14, base * 0.36, F_LP, 220, 280, 2.4, pm, 0.12, 0.08, 540, 0.65);
      putFilteredTone(s, 5, T_TRI, 111, 222, 0.52, 0.14, base * 0.24, F_BP, 320, 680, 1.8, pm, 0.14, 0.06);
    }

    // Gritty metallic armor-shear crunch noise
    putNoise(s, 0, N_WHITE, 0.24, 0.003, base * 0.3, F_BP, 2400, 480, 2.2, 1, 0.005, 0, 1100, 0.45);
    // Heavy low armor body rumble
    putNoise(s, 1, N_PINK, 0.42, 0.01, base * 0.28, F_LP, 520, 180, 1.2);

    return this.renderVoice(
      isForm3 ? s.t[6] : s.t[4],
      s.n[2],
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
      this.z();
      return false;
    }

    if (abilityKind === 'charge_interrupt' && phase === 'trigger') {
      const hasShieldBackfire =
        typeof backfireShieldDamage === 'number' &&
        isFiniteNum(backfireShieldDamage) &&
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
      isFiniteNum(value) &&
      value <= 0
    ) {
      return this.playBossTetherBreak();
    }
    if (
      abilityKind === 'heat_flare' &&
      phase === 'trigger' &&
      counterplayBreak === true &&
      (value === undefined ||
        (typeof value === 'number' && isFiniteNum(value) && value === 0))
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
    const s = this.s;
    switch (abilityKind) {
      case 'heat_flare': {
        if (phase === 'telegraph') {
          putTone(s, 0, T_SINE, 280, 640, 0.32, 0.02, base * 0.65);
          return this.renderVoice(s.t[1], s.n[0], slot);
        }
        putFilteredTone(s, 0, T_SAW, 420, 130, 0.26, 0.004, base * 0.65, F_BP, 1100, 420, 1.8);
        putNoise(s, 0, N_WHITE, 0.24, 0.005, base * 0.58, F_BP, 2200, 900, 2.0);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }

      case 'lunge_surge': {
        if (phase === 'telegraph') {
          putTone(s, 0, T_TRI, 150, 240, 0.28, 0.015, base * 0.7);
          return this.renderVoice(s.t[1], s.n[0], slot);
        }
        putFilteredTone(s, 0, T_SAW, 165, 58, 0.3, 0.004, base * 0.8, F_LP, 540, 160, 1.6);
        putNoise(s, 0, N_PINK, 0.24, 0.004, base * 0.55, F_LP, 460, 0, 1.1);
        return this.renderVoice(s.t[1], s.n[1], slot);
      }

      case 'ranged_barrage': {
        if (phase === 'telegraph') {
          // Tense rising triple-pip harmonic chirp staircase (distinct from heat_flare)
          putFilteredTone(s, 0, T_TRI, 620, 780, 0.062, 0.002, base * 0.4, F_BP, 1100, 1450, 3.4);
          putFilteredTone(s, 1, T_TRI, 840, 1060, 0.062, 0.002, base * 0.45, F_BP, 1500, 1950, 3.6, 1, 0.075);
          putFilteredTone(s, 2, T_TRI, 1140, 1480, 0.088, 0.002, base * 0.5, F_BP, 2050, 2700, 3.8, 1, 0.15);
          putNoise(s, 0, N_WHITE, 0.21, 0.03, base * 0.16, F_BP, 1400, 2800, 3.2, 1, 0.02);
          return this.renderVoice(s.t[3], s.n[1], slot);
        }
        // Crisp staggered 3-burst caustic/arcane volley launch (well-spaced pitch-drop pips)
        putFilteredTone(s, 0, T_SAW, 1180, 340, 0.072, 0.001, base * 0.44, F_BP, 1900, 640, 2.6);
        putFilteredTone(s, 1, T_SAW, 1290, 370, 0.072, 0.001, base * 0.46, F_BP, 2100, 700, 2.6, 1, 0.068);
        putFilteredTone(s, 2, T_SAW, 1420, 320, 0.088, 0.001, base * 0.5, F_BP, 2350, 600, 2.4, 1, 0.136);
        putNoise(s, 0, N_WHITE, 0.042, 0.001, base * 0.3, F_BP, 3000, 1150, 2.4);
        putNoise(s, 1, N_WHITE, 0.042, 0.001, base * 0.32, F_BP, 3200, 1250, 2.4, 1, 0.068);
        putNoise(s, 2, N_WHITE, 0.052, 0.001, base * 0.36, F_BP, 3400, 1100, 2.2, 1, 0.136);
        return this.renderVoice(s.t[3], s.n[3], slot);
      }

      case 'shield_tether': {
        if (phase === 'telegraph') {
          // Resonant crystalline/metallic dual-oscillator phase lock sweep
          putTone(s, 0, T_SINE, 540, 1080, 0.28, 0.014, base * 0.42);
          putFilteredTone(s, 1, T_TRI, 816, 1624, 0.28, 0.018, base * 0.34, F_BP, 1200, 2600, 4.5);
          return this.renderVoice(s.t[2], s.n[0], slot);
        }
        // Crisp metallic-glass harmonic chord snap + brief steady fifth lock hum
        putTone(s, 0, T_SINE, 1760, 1568, 0.11, 0.001, base * 0.36);
        putFilteredTone(s, 1, T_TRI, 2637, 2349, 0.095, 0.001, base * 0.28, F_BP, 2900, 2200, 5.0);
        putTone(s, 2, T_SINE, 440, 0, 0.3, 0.012, base * 0.38, 1, 0.02, 0.11);
        putFilteredTone(s, 3, T_TRI, 660, 0, 0.3, 0.014, base * 0.26, F_BP, 960, 0, 3.4, 1, 0.02, 0.1);
        putNoise(s, 0, N_WHITE, 0.032, 0.001, base * 0.22, F_HP, 4200, 0, 2.4);
        return this.renderVoice(s.t[4], s.n[1], slot);
      }

      case 'charge_interrupt': {
        // Non-telegraph trigger phase delegates above to zero-GC playBossInterruptStagger().
        // Hydraulic pressure vent + low iron groan (telegraph)
        putFilteredTone(s, 0, T_SAW, 108, 76, 0.3, 0.022, base * 0.44, F_LP, 380, 210, 2.8, 1, 0, 0.04, 520, 0.45);
        putTone(s, 1, T_TRI, 72, 54, 0.28, 0.018, base * 0.4);
        putNoise(s, 0, N_WHITE, 0.26, 0.006, base * 0.42, F_BP, 2600, 940, 2.6, 1, 0.01);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'rule_override': {
        if (phase === 'telegraph') {
          // Ominous slow low-brass + sub-fifth warning swell (C2/G2 brass over G1 sub-fifth)
          putFilteredTone(s, 0, T_SAW, 65.4, 0, 0.54, 0.14, base * 0.28, F_LP, 150, 210, 2.2, 1, 0, 0.1, 420, 0.62);
          putFilteredTone(s, 1, T_SAW, 66.1, 0, 0.54, 0.14, base * 0.26, F_LP, 150, 210, 2.2, 1, 0, 0.1, 420, 0.62);
          putFilteredTone(s, 2, T_TRI, 98.1, 0, 0.52, 0.15, base * 0.24, F_LP, 220, 520, 1.8, 1, 0, 0.08);
          putTone(s, 3, T_SINE, 49, 0, 0.54, 0.12, base * 0.34, 1, 0, 0.1);
          putNoise(s, 0, N_PINK, 0.5, 0.12, base * 0.22, F_LP, 160, 150, 1.2, 1, 0, 0.08, 320, 0.55);
          return this.renderVoice(s.t[4], s.n[1], slot);
        }
        // Solemn industrial anvil strike + dark low-brass power chord (ascending harmonic roots for Laws 1/2/3, safely gain-bounded)
        const lawScale = value === 2 ? 1.1225 : value === 3 ? 1.2599 : 1;
        putTone(s, 0, T_SINE, 98, 36, 0.34, 0.002, base * 0.4, lawScale);
        putFilteredTone(s, 1, T_SQR, 1180, 1140, 0.38, 0.001, base * 0.18, F_BP, 1320, 1080, 6.5, lawScale);
        putFilteredTone(s, 2, T_TRI, 2840 * lawScale, 2720 * lawScale, 0.28, 0.001, base * 0.14, F_HP, 1800, 0, 3.0);
        putFilteredTone(s, 3, T_SAW, 65.4, 0, 0.62, 0.035, base * 0.24, F_LP, 480, 170, 2.0, lawScale, 0.018, 0.16);
        putFilteredTone(s, 4, T_SAW, 98.1, 0, 0.6, 0.04, base * 0.2, F_LP, 560, 200, 1.9, lawScale, 0.018, 0.14);
        putFilteredTone(s, 5, T_TRI, 130.8, 0, 0.56, 0.045, base * 0.16, F_LP, 680, 240, 1.6, lawScale, 0.022, 0.12);
        putNoise(s, 0, N_WHITE, 0.055, 0.001, base * 0.22, F_BP, 3200, 1400, 3.0);
        putNoise(s, 1, N_PINK, 0.44, 0.012, base * 0.18, F_LP, 340, 120, 1.1, 1, 0.01);
        return this.renderVoice(s.t[6], s.n[2], slot);
      }

      case 'summon': {
        putTone(s, 0, T_TRI, 520, 340, 0.14, 0.004, base * 0.55);
        return this.renderVoice(s.t[1], s.n[0], slot);
      }

      default: {
        this.preparedSlotScratch.preemptCandidate = null;
        this.preparedSlotScratch.preemptCandidateGeneration = 0;
        return false;
      }
    }
  }

  playTideChime(): boolean {
    const slot = this.b('tide_chime', 0, 2, 3);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-9);
    const s = this.s;
    putTone(s, 0, T_SINE, 440, 0, 0.38, 0.01, base * 0.7);
    putTone(s, 1, T_SINE, 660, 0, 0.38, 0.01, base * 0.45);
    return this.renderVoice(s.t[2], s.n[0], slot);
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

    const s = this.s;
    if (isLegacyCall) {
      const base = dbToGain(-8);
      putTone(s, 0, T_TRI, 520, 780, 0.09, 0.001, base * 0.85);
      return this.renderVoice(s.t[1], s.n[0], slot);
    }

    const pitch = this.nextPitchFactor();
    const isFieldTuning = opts.draftKind === 'field_tuning' || opts.category === '野战整备';
    if (isFieldTuning) {
      // Industrial pneumatic torque-wrench seat + crisp latch-pin snap (84ms total)
      putFilteredTone(s, 0, T_TRI, 320, 480, 0.072, 0.001, 0.21, F_BP, 950, 1450, 2.2, pitch);
      putFilteredTone(s, 1, T_SQR, 1180, 880, 0.058, 0.001, 0.12, F_BP, 1900, 1400, 3.4, pitch, 0.026);
      putNoise(s, 0, N_WHITE, 0.068, 0.001, 0.13, F_BP, 2900, 1500, 2.6, pitch);
      return this.renderVoice(s.t[2], s.n[1], slot);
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
      putTone(s, 0, T_SINE, 146.83 * bodyPitchMult, 73.42 * bodyPitchMult, 0.26 + durBonusSec, 0.002, 0.21 + subGainBonus, pitch);
      putFilteredTone(s, 1, T_SAW, 293.66, 0, 0.42 + durBonusSec, 0.016, 0.15, F_LP, 620, 950, 2.0, pitch, 0.016, 0.07, 2100, 0.35);
      putFilteredTone(s, 2, T_TRI, 440, 587.33, 0.41 + durBonusSec, 0.012, 0.135 + ringGainBonus, F_BP, 1350, 2350, ringQ + 0.4, pitch, 0.048, 0.05);
      putFilteredTone(s, 3, T_SINE, 1174.66, 1760, 0.42 + durBonusSec, 0.014, 0.11, F_HP, 1400, 0, 1.6, pitch, 0.088, 0.04);
      putNoise(s, 0, N_WHITE, 0.052, 0.001, 0.1 + transientGainBonus, F_BP, transientFilterHz + 500, 1200, 2.6, pitch);
      return this.renderVoice(s.t[4], s.n[1], slot);
    }

    if (rarity === 'rare') {
      // Richer resonant metallic triad shimmer + tighter bright transient
      putFilteredTone(s, 0, T_TRI, 293.66 * bodyPitchMult, 0, 0.24 + durBonusSec, 0.002, 0.2 + subGainBonus, F_LP, 1650, 2600, 1.7, pitch, 0, 0.02);
      putFilteredTone(s, 1, T_TRI, 369.99, 440, 0.25 + durBonusSec, 0.004, 0.14 + ringGainBonus, F_BP, 1400, 2400, ringQ + 0.6, pitch, 0.024);
      putFilteredTone(s, 2, T_SINE, 880, 1174.66, 0.26 + durBonusSec, 0.006, 0.125, F_HP, 1200, 0, 1.8, pitch, 0.052);
      putNoise(s, 0, N_WHITE, 0.032, 0.001, 0.11 + transientGainBonus, F_BP, transientFilterHz + 650, 1800, 3.2, pitch);
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    // Common rule card: decisive card snap + warm rising fifth confirmation (D4 -> A4 / A4 -> D5)
    putFilteredTone(s, 0, T_TRI, 293.66 * bodyPitchMult, 440 * bodyPitchMult, 0.155 + durBonusSec, 0.002, 0.22 + subGainBonus, F_LP, 1450, 2200, 1.4, pitch);
    putFilteredTone(s, 1, T_SINE, 440, 587.33, 0.165 + durBonusSec, 0.004, 0.145 + ringGainBonus, F_BP, 1200, 1750, ringQ, pitch, 0.032);
    putNoise(s, 0, N_WHITE, 0.036, 0.001, 0.105 + transientGainBonus, F_HP, transientFilterHz * pitch, 0, 1.4);
    return this.renderVoice(s.t[2], s.n[1], slot);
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
    const s = this.s;
    if (draftKind === 'field_tuning') {
      // Crisp pneumatic tray slide + 2 short staggered mechanical rail ticks
      putFilteredTone(s, 0, T_TRI, 620, 460, 0.036, 0.001, 0.13, F_BP, 1200, 850, 2.4, pitch, 0.022);
      putFilteredTone(s, 1, T_TRI, 840, 980, 0.045, 0.001, 0.15, F_BP, 1650, 1950, 2.6, pitch, 0.072);
      putNoise(s, 0, N_WHITE, 0.14, 0.008, 0.11, F_BP, 920, 2650, 2.2, pitch);
      return this.renderVoice(s.t[2], s.n[1], slot);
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

    putFilteredTone(s, 0, T_TRI, p0Hz, p0Hz * 1.08, 0.052, 0.001, 0.125, F_BP, pingFilterStart, pingFilterEnd, 2.0);
    putFilteredTone(s, 1, T_TRI, p1Hz, p1Hz * 1.08, 0.052, 0.001, 0.135, F_BP, pingFilterStart * 1.1, pingFilterEnd * 1.1, 2.0, 1, pingStepSec);
    if (hasThirdPing) {
      putFilteredTone(s, 2, T_TRI, p2Hz, p2Hz * 1.08, 0.056, 0.001, 0.145, F_BP, pingFilterStart * 1.2, pingFilterEnd * 1.2, 2.1, 1, pingStepSec * 2);
    }

    // Soft paper/metal air-fan brush scaling with choiceCount
    putNoise(s, 0, N_WHITE, 0.115 + countScale * 0.055, 0.006, 0.095, F_BP, highestRarity === 'rare' ? 2150 : 1850, highestRarity === 'rare' ? 3750 : 3200, 1.6, pitch);

    const lastPingOffset = hasThirdPing ? pingStepSec * 2 : pingStepSec;
    if (highestRarity === 'relic') {
      // Shimmering high crystalline/brass overtone tail
      const shimmerIdx: 2 | 3 = hasThirdPing ? 3 : 2;
      putFilteredTone(s, shimmerIdx, T_SINE, 1174.66, 1760, 0.34, 0.014, 0.145, F_BP, 1800, 3100, 2.2, pitch, lastPingOffset + 0.022, 0.05);
      putNoise(s, 1, N_PINK, 0.24, 0.018, 0.075, F_BP, 2400, 4200, 2.6, pitch, 0.03);
      return this.renderVoice(
        hasThirdPing ? s.t[4] : s.t[3],
        s.n[2],
        slot,
      );
    }

    if (highestRarity === 'rare') {
      // Brighter upper harmonic glint for rare draft offer
      const shimmerIdx: 2 | 3 = hasThirdPing ? 3 : 2;
      putFilteredTone(s, shimmerIdx, T_SINE, 1760, 2217, 0.16, 0.008, 0.105, F_HP, 1350, 0, 1.8, pitch, lastPingOffset + 0.018);
      return this.renderVoice(
        hasThirdPing ? s.t[4] : s.t[3],
        s.n[1],
        slot,
      );
    }

    return this.renderVoice(
      hasThirdPing ? s.t[3] : s.t[2],
      s.n[1],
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
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 940, 1180, 0.032, 0.001, 0.072, F_BP, 1550, 1850, 2.6, indexPitch);

    if (rarity === 'relic') {
      // Delicate high crystalline shimmer (total span 46ms <= 48ms, combined peak 0.128 <= 0.14)
      putFilteredTone(s, 1, T_SINE, 2349.3, 2637, 0.04, 0.002, 0.056, F_HP, 1800, 0, 2.0, indexPitch, 0.006);
      return this.renderVoice(s.t[2], s.n[0], slot);
    }

    if (rarity === 'rare') {
      // Soft metallic harmonic glint (total span 44ms <= 48ms, combined peak 0.114 <= 0.14)
      putFilteredTone(s, 1, T_SINE, 1880, 2120, 0.038, 0.002, 0.042, F_HP, 1500, 0, 1.8, indexPitch, 0.006);
      return this.renderVoice(s.t[2], s.n[0], slot);
    }

    return this.renderVoice(s.t[1], s.n[0], slot);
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

    const s = this.s;
    switch (action) {
      case 'open': {
        // Heavy blast-door slide opening (ascending filter + hydraulic rail + latch release)
        putFilteredTone(s, 0, T_SAW, 92, 148, 0.19, 0.015, 0.14, F_LP, 280, 880, 1.9, pitch);
        putFilteredTone(s, 1, T_TRI, 640, 920, 0.055, 0.002, 0.11, F_BP, 1350, 1850, 2.5, pitch, 0.025);
        putNoise(s, 0, N_PINK, 0.21, 0.012, 0.19, F_BP, 260, 1180, 1.8, pitch);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'close': {
        // Heavy blast-door slide closing (descending lowpass settle + damped bolt thud)
        putFilteredTone(s, 0, T_SAW, 142, 78, 0.18, 0.006, 0.15, F_LP, 820, 210, 1.8, pitch);
        putTone(s, 1, T_SINE, 115, 54, 0.095, 0.002, 0.19, pitch, 0.095);
        putNoise(s, 0, N_PINK, 0.19, 0.006, 0.18, F_LP, 1250, 220, 1.5, pitch);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'equip': {
        // Weighty mechanical breech-lock clack (low housing seat + metallic bolt snap)
        putTone(s, 0, T_SINE, 175, 84, 0.115, 0.001, 0.24, pitch);
        putFilteredTone(s, 1, T_TRI, 760, 1120, 0.068, 0.001, 0.16, F_BP, 1600, 2150, 3.0, pitch, 0.022);
        putNoise(s, 0, N_WHITE, 0.044, 0.001, 0.15, F_BP, 3200, 1650, 2.8, pitch, 0.02);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'unlock_card': {
        // Forged vault unlock thump + ascending metallic triad + steel release clink
        putTone(s, 0, T_SINE, 146.83, 73.42, 0.14, 0.002, 0.18, pitch);
        putFilteredTone(s, 1, T_TRI, 440, 0, 0.17, 0.003, 0.145, F_BP, 1200, 1700, 2.2, pitch, 0.02);
        putFilteredTone(s, 2, T_TRI, 554.37, 0, 0.18, 0.003, 0.145, F_BP, 1500, 2100, 2.2, pitch, 0.068);
        putFilteredTone(s, 3, T_SINE, 659.25, 880, 0.24, 0.005, 0.14, F_HP, 1100, 0, 1.5, pitch, 0.116);
        putNoise(s, 0, N_WHITE, 0.042, 0.001, 0.1, F_BP, 2900, 1700, 3.4, pitch);
        return this.renderVoice(s.t[4], s.n[1], slot);
      }

      case 'unlock_bonus': {
        // Hydraulic calibration step-up + chime confirmation
        putFilteredTone(s, 0, T_SAW, 240, 520, 0.135, 0.006, 0.14, F_LP, 760, 1950, 2.1, pitch);
        putFilteredTone(s, 1, T_SINE, 783.99, 1046.5, 0.21, 0.004, 0.165, F_BP, 1600, 2200, 2.0, pitch, 0.082);
        putTone(s, 2, T_SINE, 1568 * pitch, 0, 0.17, 0.005, 0.085, 1, 0.088);
        putNoise(s, 0, N_WHITE, 0.125, 0.006, 0.12, F_BP, 1100, 2850, 2.4, pitch);
        return this.renderVoice(s.t[3], s.n[1], slot);
      }

      case 'reject': {
        // Dull double-tap mechanical lockout thud (low descending damped square + triangle)
        putFilteredTone(s, 0, T_SQR, 195, 142, 0.068, 0.002, 0.17, F_LP, 560, 260, 1.6, pitch);
        putFilteredTone(s, 1, T_TRI, 158, 108, 0.095, 0.002, 0.21, F_LP, 460, 190, 1.5, pitch, 0.074);
        putNoise(s, 0, N_PINK, 0.036, 0.001, 0.09, F_LP, 680, 260, 1.2, pitch);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'arm_restart': {
        // Cautious double-pulse safety switch click
        putFilteredTone(s, 0, T_TRI, 680, 590, 0.044, 0.001, 0.15, F_BP, 1350, 1150, 3.0, pitch);
        putFilteredTone(s, 1, T_TRI, 860, 940, 0.052, 0.001, 0.165, F_BP, 1750, 1950, 3.2, pitch, 0.072);
        putNoise(s, 0, N_WHITE, 0.022, 0.001, 0.095, F_HP, 2400 * pitch, 0, 1.8);
        putNoise(s, 1, N_WHITE, 0.024, 0.001, 0.105, F_HP, 2800 * pitch, 0, 1.8, 1, 0.072);
        return this.renderVoice(s.t[2], s.n[2], slot);
      }

      case 'showcase_open': {
        // Crisp bright ascending range-shutter click
        putFilteredTone(s, 0, T_TRI, 880, 1280, 0.052, 0.001, 0.14, F_BP, 1700, 2550, 2.6, pitch);
        putFilteredTone(s, 1, T_SINE, 1760, 2093, 0.064, 0.002, 0.09, F_HP, 1400, 0, 1.5, pitch, 0.018);
        putNoise(s, 0, N_WHITE, 0.055, 0.001, 0.11, F_HP, 2600, 3600, 1.6, pitch);
        return this.renderVoice(s.t[2], s.n[1], slot);
      }

      case 'showcase_close': {
        // Crisp damped descending range-shutter click
        putFilteredTone(s, 0, T_TRI, 780, 460, 0.056, 0.001, 0.14, F_LP, 1650, 680, 2.0, pitch);
        putNoise(s, 0, N_WHITE, 0.046, 0.001, 0.1, F_BP, 2100, 950, 2.4, pitch);
        return this.renderVoice(s.t[1], s.n[1], slot);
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

    const s = this.s;
    if (outcome === 'victory') {
      // Triumphant staggered D-major brass fanfare (D3 foundation -> F#4 -> A4 -> D5, 560ms, headroom < 0.78)
      putFilteredTone(s, 0, T_SAW, 146.83, 0, 0.56, 0.022, 0.21, F_LP, 380, 680, 1.7, detune, 0, 0.14, 1480, 0.35);
      putFilteredTone(s, 1, T_TRI, 369.99, 0, 0.515, 0.018, 0.16, F_LP, 1450, 2200, 1.4, detune, 0.045, 0.12);
      putFilteredTone(s, 2, T_TRI, 440, 0, 0.47, 0.016, 0.16, F_BP, 1550, 2400, 1.8, detune, 0.09, 0.1);
      putFilteredTone(s, 3, T_SINE, 587.33, 0, 0.425, 0.018, 0.16, F_HP, 520, 0, 1.2, detune, 0.135, 0.09);
      putNoise(s, 0, N_WHITE, 0.24, 0.02, 0.06, F_BP, 3400, 2100, 2.2, detune, 0.12);
      return this.renderVoice(s.t[4], s.n[1], slot);
    }

    // Somber furnace power-down / depressurization (sub-bass drop + muted minor third drop + dying steam hiss, 520ms, headroom < 0.72)
    putTone(s, 0, T_SINE, 110, 46.25, 0.52, 0.012, 0.24, detune, 0, 0.04);
    putFilteredTone(s, 1, T_TRI, 220, 185, 0.26, 0.012, 0.15, F_LP, 640, 280, 1.4, detune);
    putFilteredTone(s, 2, T_TRI, 174.61, 146.83, 0.385, 0.016, 0.15, F_LP, 520, 190, 1.5, detune, 0.135);
    putNoise(s, 0, N_PINK, 0.48, 0.024, 0.14, F_LP, 1450, 180, 1.1, detune, 0.02);
    return this.renderVoice(s.t[3], s.n[1], slot);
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
      !isFiniteNum(resolvedLevel) ||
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
        this.resTok !== 0 &&
        this.resTok === this.unlTok
      ) {
        this.prvKind = kind;
        this.pendingPreviewLevel = resolvedLevel;
        this.prvTok = this.resTok;
      }
      return false;
    }

    this.clrPrev();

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
      this.rmpT1 > slot.nowSec &&
      this.rmpG1 > this.rmpG0 &&
      this.rmpG0 < this.rmpG1 * 0.5
    ) {
      const remainingRamp = this.rmpT1 - slot.nowSec;
      onsetDelaySec = remainingRamp > MUTE_RAMP_SEC ? MUTE_RAMP_SEC : remainingRamp;
    }

    const clampedLevel = clamp01(resolvedLevel);
    const gainScale = 0.25 + 0.75 * clampedLevel;

    const s = this.s;
    if (kind === 'master') {
      putTone(s, 0, T_TRI, 440, 0, 0.085, 0.003, 0.068 * gainScale, 1, onsetDelaySec);
      putTone(s, 1, T_SINE, 659.25, 0, 0.08, 0.003, 0.048 * gainScale, 1, onsetDelaySec + 0.008);
    } else if (kind === 'music') {
      putTone(s, 0, T_SINE, 587.33, 0, 0.135, 0.004, 0.076 * gainScale, 1, onsetDelaySec);
      putTone(s, 1, T_SINE, 880, 0, 0.125, 0.004, 0.052 * gainScale, 1, onsetDelaySec + 0.012);
    } else {
      putTone(s, 0, T_SINE, 739.99, 0, 0.115, 0.003, 0.072 * gainScale, 1, onsetDelaySec);
      putTone(s, 1, T_TRI, 880, 0, 0.105, 0.003, 0.048 * gainScale, 1, onsetDelaySec + 0.01);
    }

    return this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
  }

  playBunkerCriticalAlert(hpRatio = 0.25): boolean {
    this.nextVoicePan = 0;
    if (
      typeof hpRatio !== 'number' ||
      !isFiniteNum(hpRatio) ||
      hpRatio <= 0 ||
      hpRatio > BUNKER_CRITICAL_HP_THRESHOLD
    ) {
      return false;
    }

    if (!this.canSynthesize()) {
      return false;
    }

    const tier: 1 | 2 = hpRatio <= BUNKER_LAST_STAND_HP_THRESHOLD ? 2 : 1;
    const nowMs = this.safeNow() * 1000;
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
    const s = this.s;
    if (tier === 2) {
      // Crimson Last-Stand: tight sub thump + urgent rising double klaxon pulse
      putTone(s, 0, T_SINE, 92, 44, 0.13, 0.002, 0.115);
      putFilteredTone(s, 1, T_TRI, 370, 349.23, 0.095, 0.003, 0.082, F_LP, 1180, 640, 1.4, 1, 0.008);
      putFilteredTone(s, 2, T_TRI, 440, 370, 0.11, 0.003, 0.088, F_LP, 1320, 700, 1.5, 1, 0.125);
      played = this.renderVoice(this.tonesViews[3], this.noisesViews[0], slot);
    } else {
      // Amber Critical: warm sub pulse + filtered warning tone
      putTone(s, 0, T_SINE, 84, 42, 0.15, 0.003, 0.095);
      putFilteredTone(s, 1, T_TRI, 330, 293.66, 0.13, 0.004, 0.068, F_LP, 920, 520, 1.2, 1, 0.012);
      played = this.renderVoice(this.tonesViews[2], this.noisesViews[0], slot);
    }
    if (played) {
      this.lastPlayedMs.set('bunker:critical_alert', slotNowMs);
      this.lastBunkerAlertTier = tier;
    }
    return played;
  }

  playThrottleChange(tier: number, prevTier?: number): boolean {
    this.z();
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
    const s = this.s;
    putTone(s, 0, T_TRI, baseHz, endHz, 0.048, 0.002, 0.13);
    // Tactile high-passed steel ratchet click transient (22ms)
    putNoise(s, 0, N_WHITE, 0.022, 0.001, 0.08, F_HP, 2400 + clampedTier * 300, 0, 1.5);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playRedlineEnter(): boolean {
    const slot = this.b('redline_enter', REDLINE_ENTER_THROTTLE_MS, 2, 3);
    if (!slot) {
      return false;
    }

    // Warm rising turbine hum fundamental (240Hz -> 440Hz triangle, 210ms, resonant lowpass swell)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 240, 440, 0.21, 0.015, 0.082, F_LP, 750, 2100, 2.0);
    // Exact fifth harmonic rising glide (360Hz -> 660Hz sine, 210ms)
    putTone(s, 1, T_SINE, 360, 660, 0.21, 0.02, 0.056);
    return this.renderVoice(s.t[2], s.n[0], slot);
  }

  playRedlineWarnPulse(heatRatio?: number, redlineMaxRatio?: number): boolean {
    this.z();
    if (!this.canSynthesize()) {
      return false;
    }

    const hasHeatRatio = heatRatio !== undefined && isFiniteNum(heatRatio);
    const clampedHeat = hasHeatRatio ? clamp01(heatRatio) : 0;
    const warnThreshold =
      redlineMaxRatio !== undefined && isFiniteNum(redlineMaxRatio)
        ? Math.max(clamp01(redlineMaxRatio), DANGER_HEAT_AUDIO_THRESHOLD)
        : DANGER_HEAT_AUDIO_THRESHOLD;
    const urgency =
      hasHeatRatio && warnThreshold < 1
        ? clamp01((clampedHeat - warnThreshold) / (1 - warnThreshold))
        : 0;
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
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 1180, 1420, 0.036, 0.002, 0.052, F_BP, 1650, 0, 2.6, pitchScale);
    // Tight metallic tick 2 (+58ms -> +40ms): stepped-up imminent-overheat chirp (1360Hz -> 1680Hz scaled by urgency, 42ms)
    putFilteredTone(s, 1, T_TRI, 1360, 1680, 0.042, 0.002, 0.062, F_BP, 1950, 0, 2.8, pitchScale, secondTickOffsetSec);
    return this.renderVoice(s.t[2], s.n[0], slot);
  }

  playThermalBrinkTick(): boolean {
    const slot = this.b('thermal_brink_tick', THERMAL_BRINK_TICK_COOLDOWN_MS, 2, 3);
    if (!slot) {
      return false;
    }

    // Subtle crisp metallic thermal pressure tick on Overheat Brink rising edge (35ms, peakGain <= 0.12, zero-GC)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 1520, 1880, 0.035, 0.002, 0.068, F_BP, 2100, 0, 2.8);
    putNoise(s, 0, N_WHITE, 0.018, 0.001, 0.032, F_BP, 3200, 2200, 3.0);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playChamberReadyClick(): boolean {
    const slot = this.b('ui:chamber_ready', CHAMBER_READY_CLICK_COOLDOWN_MS, 2, 3);
    if (!slot) {
      return false;
    }

    // Subtle, ultra-crisp metallic bolt-seat click (~22ms, combined peakGain <= 0.085, zero-GC)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 2420, 1860, 0.022, 0.001, 0.048, F_BP, 2600, 0, 3.6);
    putNoise(s, 0, N_WHITE, 0.014, 0.001, 0.032, F_HP, 4200, 2800, 2.2);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playHeatVent(isKillVent = false): boolean {
    const slot = this.b('heat_vent', HEAT_VENT_COOLDOWN_MS, 2, 3);
    if (!slot) {
      return false;
    }

    const s = this.s;
    if (isKillVent) {
      // Brighter metallic relief valve pop for kill-vent heat refund (32ms)
      putTone(s, 0, T_TRI, 2480, 1480, 0.032, 0.001, 0.026);
      // Brisk pneumatic steam-release hiss (bandpass 3600Hz -> 1650Hz, Q = 2.4, 88ms)
      putNoise(s, 0, N_WHITE, 0.088, 0.003, 0.062, F_BP, 3600, 1650, 2.4);
      return this.renderVoice(s.t[1], s.n[1], slot);
    }

    // Subtle metallic relief valve tick for active [Space] barrel cooling (24ms)
    putTone(s, 0, T_TRI, 1720, 1120, 0.024, 0.001, 0.017);
    // Gentle pneumatic steam-release hiss (bandpass 2800Hz -> 1350Hz, Q = 2.0, 72ms)
    putNoise(s, 0, N_WHITE, 0.072, 0.004, 0.048, F_BP, 2800, 1350, 2.0);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playOverheatLockedClick(): boolean {
    const slot = this.b('overheat_locked_click', OVERHEAT_LOCKED_CLICK_COOLDOWN_MS, 1, 3);
    if (!slot) {
      return false;
    }

    // Crisp dry-fire jammed-breech metallic clack when clicking while overheated
    const s = this.s;
    putFilteredTone(s, 0, T_SQR, 240, 135, 0.022, 0.001, 0.055, F_BP, 950, 0, 2.2);
    putNoise(s, 0, N_WHITE, 0.028, 0.001, 0.042, F_BP, 2400, 1400, 3.0);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playOverheatMisfireClick(): boolean {
    const slot = this.b('overheat_misfire', OVERHEAT_MISFIRE_COOLDOWN_MS, 2, 3);
    if (!slot) {
      return false;
    }

    // Hollow dry striker pin (triangle 340Hz -> 150Hz, 44ms)
    const s = this.s;
    putTone(s, 0, T_TRI, 340, 150, 0.044, 0.001, 0.036);
    // Dull jammed bolt thud (sine 145Hz -> 76Hz, 50ms)
    putTone(s, 1, T_SINE, 145, 76, 0.05, 0.002, 0.028);
    // Crisp dry firing-pin click (white noise bandpass 2600Hz -> 1200Hz, Q = 3.2, 22ms)
    putNoise(s, 0, N_WHITE, 0.022, 0.001, 0.042, F_BP, 2600, 1200, 3.2);
    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playSpitterAcidSpit(): boolean {
    const slot = this.b('spitter_spit', SPITTER_SPIT_THROTTLE_MS, 2, 1);
    if (!slot) {
      return false;
    }

    // Brief descending liquid-ember triangle chirp (580Hz -> 240Hz, 75ms)
    const s = this.s;
    putTone(s, 0, T_TRI, 580, 240, 0.075, 0.002, 0.065);
    // Pressurized bandpass-filtered noise hiss (1400Hz -> 520Hz, Q = 2.4, 90ms)
    putNoise(s, 0, N_WHITE, 0.09, 0.002, 0.095, F_BP, 1400, 520, 2.4);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playSplitterRupture(): boolean {
    const slot = this.b('splitter_rupture', SPLITTER_RUPTURE_THROTTLE_MS, 2, 1);
    if (!slot) {
      return false;
    }

    // Short low-mid carapace pop (240Hz -> 130Hz triangle, 55ms)
    const s = this.s;
    putTone(s, 0, T_TRI, 240, 130, 0.055, 0.002, 0.085);
    // Crisp high-passed spore crackle burst (1900Hz, 70ms)
    putNoise(s, 0, N_WHITE, 0.07, 0.001, 0.075, F_HP, 1900, 0, 1.4);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playHeatHexBolt(): boolean {
    const slot = this.b('heat_hex_bolt', HEAT_HEX_BOLT_THROTTLE_MS, 2, 1);
    if (!slot) {
      return false;
    }

    // Scorching thermal zap (sawtooth 560Hz -> 210Hz through resonant lowpass 1850Hz -> 540Hz, 145ms)
    const s = this.s;
    putFilteredTone(s, 0, T_SAW, 560, 210, 0.145, 0.002, 0.14, F_LP, 1850, 540, 1.8);
    // Scorching thermal plasma hiss (white noise bandpass 2800Hz -> 920Hz, Q = 2.4, 190ms)
    putNoise(s, 0, N_WHITE, 0.19, 0.003, 0.16, F_BP, 2800, 920, 2.4);
    // Brief falling sear sizzle crackle (white noise highpass 3800Hz -> 2400Hz, +25ms, 75ms)
    putNoise(s, 1, N_WHITE, 0.075, 0.001, 0.09, F_HP, 3800, 2400, 1.6, 1, 0.025);
    return this.renderVoice(s.t[1], s.n[2], slot);
  }

  playVolatileDetonate(): boolean {
    const slot = this.b('volatile_detonate', VOLATILE_DETONATE_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-6.5);
    // Punchy low thermal detonation thump (sine 155Hz -> 42Hz, 220ms)
    const s = this.s;
    putTone(s, 0, T_SINE, 155, 42, 0.22, 0.002, base * 0.72);
    // Crisp volatile snap crack (triangle 980Hz -> 240Hz, 70ms)
    putTone(s, 1, T_TRI, 980, 240, 0.07, 0.001, base * 0.42);
    // Volatile combustion burst (white noise bandpass 3200Hz -> 680Hz, Q = 1.8, 190ms)
    putNoise(s, 0, N_WHITE, 0.19, 0.002, base * 0.56, F_BP, 3200, 680, 1.8);
    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playAsherEnrage(): boolean {
    const slot = this.b('asher_enrage', ASHER_ENRAGE_THROTTLE_MS, 2, 1);
    if (!slot) {
      return false;
    }

    const base = dbToGain(-7);
    // Rising heavy metallic furnace growl (sawtooth 88Hz -> 168Hz, lowpass 420Hz -> 980Hz, 280ms)
    const s = this.s;
    putFilteredTone(s, 0, T_SAW, 88, 168, 0.28, 0.018, base * 0.46, F_LP, 420, 980, 2.2);
    // Rising sub-sine pressure swell (sine 72Hz -> 118Hz, 240ms)
    putTone(s, 1, T_SINE, 72, 118, 0.24, 0.015, base * 0.42);
    // Pressurized pink-noise furnace draft surge (bandpass 450Hz -> 1350Hz, Q = 1.9, 260ms)
    putNoise(s, 0, N_PINK, 0.26, 0.016, base * 0.48, F_BP, 450, 1350, 1.9);
    return this.renderVoice(s.t[2], s.n[1], slot);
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
    this.setScratchTone(0, OSC_SHAPES[T_TRI]!, 390 * pitch, 1180 * pitch, 0.105, 0.002, 0.145, 0);
    this.setScratchToneFilter(0, FLT_TYPES[F_BP]!, 720 * pitch, 1950 * pitch, 2.2);
    // Sharp metallic-spring ignition glint (+12ms upward sawtooth 860Hz -> 1840Hz, 68ms)
    this.setScratchTone(1, OSC_SHAPES[T_SAW]!, 860 * pitch, 1840 * pitch, 0.068, 0.001, 0.088, 0.012);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 1450 * pitch, 2900 * pitch, 3.1);
    // High-tension volatile fuse sizzle (white noise upward bandpass 2400 -> 4600Hz, Q = 2.8, 105ms)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.105,
      0.002,
      0.165,
      FLT_TYPES[F_BP]!,
      2400 * pitch,
      4600 * pitch,
      2.8,
      0,
    );
    const s = this.s;
    return this.renderVoice(s.t[2], s.n[1], slot);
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
    this.setScratchTone(0, OSC_SHAPES[T_SINE]!, 235 * pitch, 68 * pitch, 0.155, 0.001, 0.25, 0);
    // Snappy flash-bang ignition crack (sawtooth 1580Hz -> 390Hz, bandpass 2250 -> 760Hz, 58ms)
    this.setScratchTone(1, OSC_SHAPES[T_SAW]!, 1580 * pitch, 390 * pitch, 0.058, 0.001, 0.185, 0);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 2250 * pitch, 760 * pitch, 2.1);
    if (withHeatSpike) {
      // Crisp high-mid heat-sting harmonic (+14ms triangle 1920Hz -> 1240Hz, resonant bandpass Q = 3.4)
      this.setScratchTone(2, OSC_SHAPES[T_TRI]!, 1920 * pitch, 1240 * pitch, 0.145, 0.002, 0.135, 0.014);
      this.setScratchToneFilter(2, FLT_TYPES[F_BP]!, 2150 * pitch, 1420 * pitch, 3.4);
    }
    // Sharp flash-bang air-snap crack (white noise highpass 2900 -> 1650Hz, Q = 1.5, 65ms)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.065,
      0.001,
      0.195,
      FLT_TYPES[F_HP]!,
      2900 * pitch,
      1650 * pitch,
      1.5,
      0,
    );
    // Pressurized thermal hiss tail (+18ms white noise bandpass 4200 -> 1350Hz, Q = 2.3, ends at 230ms)
    this.setScratchNoise(
      1,
      NOISE_COLORS[N_WHITE]!,
      0.212,
      0.003,
      0.175,
      FLT_TYPES[F_BP]!,
      4200 * pitch,
      1350 * pitch,
      2.3,
      0.018,
    );
    const s = this.s;
    return this.renderVoice(
      withHeatSpike ? s.t[3] : s.t[2],
      s.n[2],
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
    this.setScratchTone(0, OSC_SHAPES[T_SINE]!, 118 * pitch, 38 * pitch, 0.215, 0.002, 0.27, 0);
    // Crisp percussive chitinous shell fracture transient (sawtooth 1120Hz -> 290Hz, 52ms)
    this.setScratchTone(1, OSC_SHAPES[T_SAW]!, 1120 * pitch, 290 * pitch, 0.052, 0.001, 0.165, 0);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 1480 * pitch, 520 * pitch, 2.6);
    // Resonant low-mid organic sac rupture pulse #1 (+20ms triangle 310Hz -> 135Hz, Q = 3.0)
    this.setScratchTone(2, OSC_SHAPES[T_TRI]!, 310 * pitch, 135 * pitch, 0.165, 0.004, 0.16, 0.02);
    this.setScratchToneFilter(2, FLT_TYPES[F_BP]!, 460 * pitch, 210 * pitch, 3.0);
    // Subtle 55ms staggered twin-sac echo pulse #2 (+75ms triangle 275Hz -> 118Hz, ends at 260ms)
    this.setScratchTone(3, OSC_SHAPES[T_TRI]!, 275 * pitch, 118 * pitch, 0.185, 0.004, 0.135, 0.075);
    this.setScratchToneFilter(3, FLT_TYPES[F_BP]!, 410 * pitch, 185 * pitch, 3.2);
    // Brittle chitin shell crack burst (white noise bandpass 2150 -> 780Hz, Q = 2.2, 75ms)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.075,
      0.001,
      0.185,
      FLT_TYPES[F_BP]!,
      2150 * pitch,
      780 * pitch,
      2.2,
      0,
    );
    // Staggered twin-sac organic cinder release wash (+55ms pink noise bandpass 880 -> 290Hz, ends at 260ms)
    this.setScratchNoise(
      1,
      NOISE_COLORS[N_PINK]!,
      0.205,
      0.004,
      0.17,
      FLT_TYPES[F_BP]!,
      880 * pitch,
      290 * pitch,
      1.9,
      0.055,
    );
    const s = this.s;
    return this.renderVoice(s.t[4], s.n[2], slot);
  }

  playBarrierDeflect(): boolean {
    const slot = this.b('barrier:deflect', BARRIER_DEFLECT_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.p();
    // Crisp ascending metallic cyan harmonic ring (660Hz -> 980Hz triangle, 145ms)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 660, 980, 0.145, 0.002, 0.14, F_BP, 1150, 1850, 1.8, pitch);
    // Shimmering octave harmonic chime (1320Hz -> 1760Hz sine, +8ms, 130ms)
    putTone(s, 1, T_SINE, 1320, 1760, 0.13, 0.002, 0.11, pitch, 0.008);
    // Short crisp filtered deflect surface ping (white noise bandpass 3200Hz -> 2200Hz, Q = 3.4, 55ms)
    putNoise(s, 0, N_WHITE, 0.055, 0.001, 0.08, F_BP, 3200, 2200, 3.4, pitch);
    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playShieldBlockClang(): boolean {
    const slot = this.b('hit:shield_block', SHIELD_BLOCK_CLANG_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.p();
    // Heavy dull obsidian-iron plate fundamental clang (280Hz -> 210Hz triangle, 115ms)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 280, 210, 0.115, 0.001, 0.17, F_LP, 1100, 620, 2.0, pitch);
    // Inharmonic metallic iron-plate bell overtone (590Hz -> 470Hz sine, 95ms)
    putTone(s, 1, T_SINE, 590, 470, 0.095, 0.001, 0.12, pitch);
    // Tight bandpass metallic deflection transient (white noise 1400Hz -> 1050Hz, Q = 4.5, 55ms)
    putNoise(s, 0, N_WHITE, 0.055, 0.001, 0.1, F_BP, 1400, 1050, 4.5, pitch);
    return this.renderVoice(s.t[2], s.n[1], slot);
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
    const s = this.s;
    putFilteredTone(s, 0, T_SINE, 1620, 640, 0.12, 0.001, base * 0.42, F_BP, 1850, 820, 2.8, pitch);
    // Short brittle shard fracture transient (triangle highpass, 50ms)
    putFilteredTone(s, 1, T_TRI, 2680, 1480, 0.05, 0.001, base * 0.28, F_HP, 1650, 0, 1.8, pitch);
    // Short bandpassed crystalline shatter hiss (white noise, 110ms)
    putNoise(s, 0, N_WHITE, 0.11, 0.001, base * 0.38, F_BP, 3100, 1250, 2.2, pitch);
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
    const s = this.s;
    putTone(s, 0, T_SINE, boss ? 118 : 150, boss ? 36 : 48, boss ? 0.185 : 0.145, 0.001, base * 0.6, pitch);
    // Shield shatter descending sweep
    putFilteredTone(s, 1, T_TRI, boss ? 1680 : 1860, boss ? 520 : 620, boss ? 0.16 : 0.13, 0.001, base * 0.34, F_BP, boss ? 1950 : 2200, 760, 3.2, pitch);
    // Staggered (+14ms) crystalline shard shimmer overtone
    putTone(s, 2, T_SINE, 2640, 1980, 0.11, 0.001, base * 0.2, pitch, 0.014);
    // High-frequency fracture blast hiss
    putNoise(s, 0, N_WHITE, boss ? 0.17 : 0.14, 0.001, base * 0.4, F_BP, 3400, 1100, 2.0, pitch);
    return this.renderVoice(s.t[3], s.n[1], slot);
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
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 1180, 1620, 0.075, 0.001, 0.058, F_BP, 1650, 2400, 3.6, pitch);
    // Bright harmonic steel overtone shimmer (2360Hz -> 1840Hz sine, 62ms)
    putTone(s, 1, T_SINE, 2360, 1840, 0.062, 0.001, 0.034, pitch);
    // Short crisp metallic rail graze transient (white noise bandpass 3600Hz -> 2500Hz, Q = 3.8, 36ms)
    putNoise(s, 0, N_WHITE, 0.036, 0.001, 0.024, F_BP, 3600, 2500, 3.8, pitch);
    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playOverkillBlast(radiusPx?: number, hitCount?: number): boolean {
    const queuedHits = this.ovrHits;
    this.ovrHits = 0;
    const slot = this.b('card:overkill_blast', OVERKILL_BLAST_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const clampedRadius = clampFiniteRange(radiusPx, 40, 180, 90);
    const intensity = (clampedRadius - 40) / 140;
    const pitch = this.p();
    const gainScale = 0.72 + intensity * 0.42;
    const durScale = 0.85 + intensity * 0.35;
    const lowShift = 1.08 - intensity * 0.22;

    // Directional concussive sub-punch (sine 195Hz -> 46Hz, smoothly deepened by radius)
    const s = this.s;
    putTone(s, 0, T_SINE, 195 * lowShift, 46 * lowShift, 0.145 * durScale, 0.001, 0.165 * gainScale, pitch);
    // Crisp directional shatter snap (sawtooth 860Hz -> 230Hz through bandpass)
    putFilteredTone(s, 1, T_SAW, 860, 230, 0.068 * durScale, 0.001, 0.092 * gainScale, F_BP, 1650, 520, 1.9, pitch);
    // Crisp pressure crack & directional shrapnel burst (white noise bandpass)
    putNoise(s, 0, N_WHITE, 0.125 * durScale, 0.001, 0.125 * gainScale, F_BP, 2800 - intensity * 500, 640 - intensity * 140, 1.5, pitch);

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 4
    ) {
      const clusterNorm = Math.min(1, (Math.min(7, Math.trunc(resolvedHitCount)) - 4) / 3);
      // Staggered (+14ms) bright industrial steel-shatter harmonic shrapnel resonance
      putFilteredTone(
        s,
        2,
        T_TRI,
        620 + clusterNorm * 140,
        280 + clusterNorm * 60,
        (0.098 + clusterNorm * 0.022) * durScale,
        0.002,
        (0.068 + clusterNorm * 0.032) * gainScale,
        F_BP,
        980 + clusterNorm * 240,
        440 + clusterNorm * 110,
        3.2,
        pitch,
        0.014,
      );
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playEmberDetonate(charges?: number): boolean {
    const rawHits = this.embHits;
    this.embHits = 0;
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
    const pitch = this.p();
    const gainScale = 0.68 + chargeNorm * 0.38;
    const durScale = 0.82 + chargeNorm * 0.45;
    const weightDrop = 1.0 - chargeNorm * 0.22;

    // Immediate thermal primer ignition snap (triangle 1180..1340Hz -> 340Hz, 42ms)
    const s = this.s;
    putTone(s, 0, T_TRI, 1180 + chargeNorm * 160, 340, 0.042, 0.001, 0.115 * gainScale, pitch);
    // Delayed (+14ms) deep thermite thump scaled by charge weight (sine)
    putTone(s, 1, T_SINE, 132 * weightDrop, 36 * weightDrop, 0.205 * durScale, 0.002, 0.195 * gainScale, pitch, 0.014);
    // Delayed (+14ms) lowpass thermite combustion bloom (pink noise lowpass)
    putNoise(s, 0, N_PINK, 0.215 * durScale, 0.003, 0.145 * gainScale, F_LP, 1450 - chargeNorm * 280, 240 - chargeNorm * 50, 1.3 + chargeNorm * 0.5, pitch, 0.014);

    const hasCluster = typeof rawHits === 'number' && isFiniteNum(rawHits) && rawHits >= 5;
    if (hasCluster) {
      const clusterNorm = (Math.min(8, Math.trunc(rawHits)) - 5) / 3;
      // Staggered (+22ms) thermite-crystal harmonic bell resonance for large clusters (5..8+)
      putFilteredTone(
        s,
        2,
        T_TRI,
        1540 + clusterNorm * 280,
        1020 + clusterNorm * 180,
        (0.155 + clusterNorm * 0.025) * durScale,
        0.001,
        (0.08 + clusterNorm * 0.026) * gainScale,
        F_BP,
        1920 + clusterNorm * 340,
        1180 + clusterNorm * 180,
        4.4 + clusterNorm * 0.9,
        pitch,
        0.022,
      );
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playArcChain(viaPylon?: boolean): boolean {
    const slot = this.b('card:arc_chain', ARC_CHAIN_THROTTLE_MS, 2);
    if (!slot) {
      return false;
    }

    const pitch = this.p();
    // Sharp high-voltage electric arc snap-zap (sawtooth 2450Hz -> 860Hz, 68ms)
    const s = this.s;
    putFilteredTone(s, 0, T_SAW, 2450, 860, 0.068, 0.001, 0.105, F_BP, 3200, 1450, 2.6, pitch);
    if (viaPylon === true) {
      // Unmistakably distinct lower Tesla-transformer harmonic coil hum/ring (220Hz -> 330Hz, 135ms)
      putFilteredTone(s, 1, T_TRI, 220, 330, 0.135, 0.004, 0.115, F_BP, 440, 660, 3.4, pitch, 0.004);
    }
    // Crisp high-voltage plasma arc crackle (white noise highpass 3800Hz -> 2200Hz, 55ms)
    putNoise(s, 0, N_WHITE, 0.055, 0.001, 0.095, F_HP, 3800, 2200, 1.8, pitch);
    return this.renderVoice(
      viaPylon === true ? s.t[2] : s.t[1],
      s.n[1],
      slot,
    );
  }

  playShieldDischarge(shieldSpent?: number): boolean {
    const slot = this.b('card:shield_discharge', SHIELD_DISCHARGE_THROTTLE_MS, 3, 2);
    if (!slot) {
      return false;
    }

    const clampedSpent = clampFiniteRange(shieldSpent, 1, 30, 10);
    const scaleNorm = (clampedSpent - 1) / 29;
    const pitch = this.p();
    const gainScale = 0.72 + scaleNorm * 0.44;
    const durScale = 0.84 + scaleNorm * 0.38;

    // Capacitive electromagnetic discharge surge (ascending sawtooth through sweeping bandpass)
    const s = this.s;
    putFilteredTone(s, 0, T_SAW, 210 + scaleNorm * 50, 640 + scaleNorm * 220, 0.165 * durScale, 0.005, 0.125 * gainScale, F_BP, 480, 1950 + scaleNorm * 450, 2.2, pitch);
    // Ascending harmonic chime shimmer (sine octave lift, +12ms)
    putTone(s, 1, T_SINE, 720 + scaleNorm * 140, 1440 + scaleNorm * 320, 0.175 * durScale, 0.003, 0.115 * gainScale, pitch, 0.012);
    // Filtered capacitive release hiss (white noise bandpass 2400Hz -> 4200Hz)
    putNoise(s, 0, N_WHITE, 0.18 * durScale, 0.004, 0.095 * gainScale, F_BP, 2400, 4200, 2.1, pitch, 0.006);

    const surgeSpent = Math.trunc(clampedSpent);
    if (surgeSpent >= 25) {
      const surgeNorm = (surgeSpent - 25) / 5;
      // Staggered (+22ms) crystalline capacitive harmonic chime for full-barrier discharge (25..30)
      putFilteredTone(
        s,
        2,
        T_TRI,
        1680 + surgeNorm * 360,
        2280 + surgeNorm * 460,
        (0.125 + surgeNorm * 0.025) * durScale,
        0.002,
        (0.044 + surgeNorm * 0.016) * gainScale,
        F_BP,
        2040 + surgeNorm * 420,
        2820 + surgeNorm * 520,
        4.8 + surgeNorm * 1.0,
        pitch,
        0.022,
      );
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playDeployableSpawn(kind?: DeployableKind): boolean {
    const slot = this.b('card:deployable_spawn', DEPLOYABLE_SPAWN_THROTTLE_MS, 3);
    if (!slot) {
      return false;
    }

    const pitch = this.p();

    const s = this.s;
    if (kind === 'arc_pylon') {
      // High-voltage arc pylon deploy: rising coil hum + ascending harmonic shimmer + corona hiss
      putFilteredTone(s, 0, T_SAW, 140, 420, 0.24, 0.014, 0.13, F_BP, 320, 1180, 2.8, pitch);
      putTone(s, 1, T_SINE, 840, 1680, 0.2, 0.008, 0.105, pitch, 0.03);
      putNoise(s, 0, N_WHITE, 0.21, 0.01, 0.085, F_HP, 3400, 5200, 2.0, pitch, 0.015);
      return this.renderVoice(s.t[2], s.n[1], slot);
    }

    if (kind === 'weld_drone') {
      // Precision electric arc-weld drone deploy: micro-servo rail lock + twin bright arc-weld chirps + fine spark crackle
      putFilteredTone(s, 0, T_TRI, 760, 1340, 0.048, 0.002, 0.088, F_BP, 1120, 1960, 2.8, pitch);
      putTone(s, 1, T_SINE, 2320, 3180, 0.052, 0.001, 0.098, pitch, 0.022);
      putFilteredTone(s, 2, T_SQR, 1860, 2640, 0.062, 0.001, 0.072, F_BP, 2480, 3420, 4.2, pitch, 0.068);
      putNoise(s, 0, N_WHITE, 0.095, 0.001, 0.085, F_BP, 5400, 3600, 3.6, pitch, 0.024);
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    // Shoulder autocannon / default mechanical deploy: steel clamp-lock thud + crisp dual-latch click
    putFilteredTone(s, 0, T_TRI, 215, 78, 0.115, 0.002, 0.15, F_LP, 760, 280, 1.6, pitch);
    putFilteredTone(s, 1, T_SQR, 1120, 680, 0.032, 0.001, 0.075, F_BP, 1650, 0, 3.0, pitch, 0.024);
    putFilteredTone(s, 2, T_SQR, 1480, 940, 0.038, 0.001, 0.08, F_BP, 2150, 0, 3.2, pitch, 0.062);
    putNoise(s, 0, N_WHITE, 0.045, 0.001, 0.065, F_BP, 2400, 1350, 2.8, pitch, 0.024);
    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playDeployableFire(kind?: DeployableKind): boolean {
    const slot = this.b('card:deployable_fire', DEPLOYABLE_FIRE_THROTTLE_MS, 1);
    if (!slot) {
      return false;
    }

    const pitch = this.p();

    const s = this.s;
    if (kind === 'arc_pylon') {
      // Quiet compact brighter mini-spark tick (priority 1, <= 0.09 peak, <= 0.055s)
      putTone(s, 0, T_SINE, 1750, 920, 0.042, 0.001, 0.046, pitch);
      putNoise(s, 0, N_WHITE, 0.032, 0.001, 0.038, F_HP, 3400 * pitch, 0, 1.6);
      return this.renderVoice(s.t[1], s.n[1], slot);
    }

    if (kind === 'weld_drone') {
      // Quiet compact precision repair-arc zap (priority 1, <= 0.09 peak, <= 0.055s)
      putTone(s, 0, T_SINE, 2520, 1820, 0.04, 0.001, 0.044, pitch);
      putNoise(s, 0, N_WHITE, 0.032, 0.001, 0.036, F_BP, 4900, 3200, 3.4, pitch);
      return this.renderVoice(s.t[1], s.n[1], slot);
    }

    // Quiet compact pneumatic/mechanical flank sentry pop (priority 1, <= 0.09 peak, <= 0.055s)
    putTone(s, 0, T_TRI, 460, 185, 0.048, 0.001, 0.052, pitch);
    putNoise(s, 0, N_WHITE, 0.034, 0.001, 0.034, F_BP, 2200, 1150, 2.2, pitch);
    return this.renderVoice(s.t[1], s.n[1], slot);
  }

  playQuenchCone(ventedHeat?: number, hitCount?: number): boolean {
    const queuedHits = this.qchHits;
    this.qchHits = 0;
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
    const s = this.s;
    putTone(s, 0, T_TRI, 340, 140, 0.056 * durScale, 0.001, 0.125 * gainScale, pitch);
    // Crisp crystalline frost-shatter shimmer harmonic 1 (ascending sine 1850 -> 2650 Hz)
    putTone(s, 1, T_SINE, 1850, 2650, 0.165 * durScale, 0.002, 0.085 * gainScale, pitch, 0.01);
    // Crisp crystalline frost-shatter shimmer harmonic 2 (descending triangle 2900 -> 2150 Hz)
    putTone(s, 2, T_TRI, 2900, 2150, 0.145 * durScale, 0.002, 0.068 * gainScale, pitch, 0.018);
    // Pressurized cryo-vent frost hiss (white bandpass sweep 4800 -> 1600 Hz, 191-239ms)
    putNoise(s, 0, N_WHITE, 0.217 * durScale, 0.004, 0.135 * gainScale, F_BP, 4800, 1600, 1.8, pitch, 0.004);

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 5
    ) {
      const clusterNorm = Math.min(1, (Math.min(8, Math.trunc(resolvedHitCount)) - 5) / 3);
      // Staggered (+24ms) crystalline cryo-shatter harmonic resonance for large clusters (5..8+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        1320 + clusterNorm * 320,
        940 + clusterNorm * 200,
        (0.132 + clusterNorm * 0.028) * durScale,
        0.002,
        (0.062 + clusterNorm * 0.028) * gainScale,
        F_BP,
        2100 + clusterNorm * 450,
        1350 + clusterNorm * 250,
        3.4,
        pitch,
        0.024,
      );
      return this.renderVoice(s.t[4], s.n[1], slot);
    }

    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playFuelAirBlast(radiusPx?: number, hitCount?: number): boolean {
    const queuedHits = this.fabHits;
    this.fabHits = 0;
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
    const s = this.s;
    putNoise(s, 0, N_PINK, 0.032, 0.004, 0.066 * gainScale, F_BP, 380, 1250, 1.5, pitch);
    // Stage 2a: deep concussive sub-boom (+26ms triangle 145 -> 38 Hz, 211-264ms)
    putTone(s, 0, T_TRI, 145 * weightShift, 38 * weightShift, 0.24 * durScale, 0.002, 0.192 * gainScale, pitch, 0.026);
    // Stage 2b: thermobaric body growl (+26ms sawtooth lowpass 620 -> 140 Hz)
    putFilteredTone(s, 1, T_SAW, 210 * weightShift, 56 * weightShift, 0.195 * durScale, 0.002, 0.074 * gainScale, F_LP, 620, 140, 1.4, pitch, 0.026);
    // Stage 2c: heavy lowpass thermobaric blast roar (+26ms pink noise, 211-264ms)
    putNoise(s, 1, N_PINK, 0.24 * durScale, 0.003, 0.112 * gainScale, F_LP, 1150 - radNorm * 220, 185 - radNorm * 35, 1.2, pitch, 0.026);

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 4
    ) {
      const clusterNorm = Math.min(1, (Math.min(7, Math.trunc(resolvedHitCount)) - 4) / 3);
      // Stage 2d: staggered (+34ms) thermobaric overpressure ring resonance for large clusters (4..7+)
      putFilteredTone(
        s,
        2,
        T_TRI,
        340 + clusterNorm * 95,
        125 + clusterNorm * 35,
        (0.16 + clusterNorm * 0.035) * durScale,
        0.003,
        (0.068 + clusterNorm * 0.032) * gainScale,
        F_BP,
        580 + clusterNorm * 160,
        230 + clusterNorm * 55,
        2.6,
        pitch,
        0.034,
      );
      return this.renderVoice(s.t[3], s.n[2], slot);
    }

    return this.renderVoice(s.t[2], s.n[2], slot);
  }

  playBulwarkSlam(radiusPx?: number, hitCount?: number): boolean {
    const queuedHits = this.blkHits;
    this.blkHits = 0;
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
    const s = this.s;
    putTone(s, 0, T_TRI, 190 * weightShift, 58 * weightShift, 0.175 * durScale, 0.001, 0.178 * gainScale, pitch);
    // Inharmonic metallic shield plate overtone (sine 540 -> 390 Hz)
    putTone(s, 1, T_SINE, 540, 390, 0.145 * durScale, 0.001, 0.105 * gainScale, pitch);
    // Directional kinetic barrier pressure burst (white bandpass 1800 -> 520 Hz, 148-190ms)
    putNoise(s, 0, N_WHITE, 0.17 * durScale, 0.002, 0.125 * gainScale, F_BP, 1800, 520, 1.6, pitch, 0.002);

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 6
    ) {
      const clusterNorm = Math.min(1, (Math.min(9, Math.trunc(resolvedHitCount)) - 6) / 3);
      // Staggered (+18ms) seismic barrier harmonic shock chime for massive 6..9+ defensive slams
      putFilteredTone(
        s,
        2,
        T_TRI,
        290 + clusterNorm * 75,
        165 + clusterNorm * 40,
        (0.125 + clusterNorm * 0.024) * durScale,
        0.002,
        (0.072 + clusterNorm * 0.032) * gainScale,
        F_BP,
        640 + clusterNorm * 180,
        380 + clusterNorm * 90,
        3.2,
        pitch,
        0.018,
      );
      return this.renderVoice(s.t[3], s.n[1], slot);
    }

    return this.renderVoice(s.t[2], s.n[1], slot);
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
    const s = this.s;
    putTone(s, 0, T_TRI, 1420, 1080, 0.055, 0.001, 0.044, pitch);
    // Secondary taut chain ring (+18ms sine 2280 -> 1960 Hz, 65ms)
    putTone(s, 1, T_SINE, 2280, 1960, 0.065, 0.001, 0.036, pitch, 0.018);
    // Tight high-Q bandpass metallic scrape (white bandpass 3600 -> 2500 Hz, Q=4.0, 42ms)
    putNoise(s, 0, N_WHITE, 0.042, 0.001, 0.026, F_BP, 3600, 2500, 4.0, pitch);

    return this.renderVoice(s.t[2], s.n[1], slot);
  }

  playFurnaceBlast(stacks?: number, hitCount?: number): boolean {
    const queuedHits = this.frnHits;
    this.frnHits = 0;
    const slot = this.b('card:furnace_blast', FURNACE_BLAST_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const clampedStacks = clampFiniteRange(stacks, 1, 8, 1);
    const stackNorm = (clampedStacks - 1) / 7;
    const pitch = this.p();
    const gainScale = 0.78 + stackNorm * 0.28;
    const durScale = 0.88 + stackNorm * 0.24;
    const subDropShift = 1.0 - stackNorm * 0.16;

    // Heavy pressurized furnace sub-bass punch (sine 112..94 -> 32..27 Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 112 * subDropShift, 32 * subDropShift, 0.24 * durScale, 0.002, 0.21 * gainScale, pitch);
    // Stack-scaled brassy furnace overpressure body (sawtooth lowpass)
    putFilteredTone(s, 1, T_SAW, 195 + stackNorm * 45, 62 + stackNorm * 12, 0.19 * durScale, 0.003, (0.075 + stackNorm * 0.055) * gainScale, F_LP, 540 + stackNorm * 340, 165 + stackNorm * 65, 1.8 + stackNorm * 0.6, pitch, 0.004);
    // Stack-weighted pressurized chamber harmonic ring (triangle bandpass)
    putFilteredTone(s, 2, T_TRI, 390 + stackNorm * 140, 175 + stackNorm * 45, 0.13 * durScale, 0.002, (0.045 + stackNorm * 0.05) * gainScale, F_BP, 780 + stackNorm * 320, 340 + stackNorm * 90, 2.4, pitch, 0.008);
    // Pressurized steam/valve relief noise burst (white bandpass 3400..4050 -> 1150..1000 Hz)
    putNoise(s, 0, N_WHITE, 0.18 * durScale, 0.002, 0.115 * gainScale, F_BP, 3400 + stackNorm * 650, 1150 - stackNorm * 150, 2.1, pitch);
    // Deep kiln firebox exhaust rumble (pink lowpass)
    putNoise(s, 1, N_PINK, 0.24 * durScale, 0.004, 0.11 * gainScale, F_LP, 880 + stackNorm * 180, 150, 1.1, pitch, 0.006);

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 5
    ) {
      const clusterNorm = Math.min(1, (Math.min(8, Math.trunc(resolvedHitCount)) - 5) / 3);
      // Staggered (+22ms) blast-furnace overpressure slag-bell resonance for large clusters (5..8+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        560 + clusterNorm * 160,
        275 + clusterNorm * 65,
        (0.14 + clusterNorm * 0.025) * durScale,
        0.002,
        (0.064 + clusterNorm * 0.028) * gainScale,
        F_BP,
        1120 + clusterNorm * 320,
        480 + clusterNorm * 110,
        3.3,
        pitch,
        0.022,
      );
      return this.renderVoice(s.t[4], s.n[2], slot);
    }

    return this.renderVoice(s.t[3], s.n[2], slot);
  }

  playResonanceCrater(hitCount?: number): boolean {
    const slot = this.b('card:resonance_crater', RESONANCE_CRATER_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 1, 8, 1);
    const hitNorm = (clampedHits - 1) / 7;
    const pitch = this.p();
    const gainScale = 0.82 + hitNorm * 0.22;
    const durScale = 0.9 + hitNorm * 0.2;
    const ringScale = 1.0 + hitNorm * 0.18;

    // Deep downward pitch-swept seismic crater thud (sine 148 -> 36 Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 148, 36, 0.21 * durScale, 0.002, 0.22 * gainScale, pitch);
    // Primary metallic resonant crater bell overtone scaled gently by hitCount
    putFilteredTone(s, 1, T_TRI, 620 * ringScale, 495 * ringScale, 0.23 * durScale, 0.002, (0.09 + hitNorm * 0.045) * gainScale, F_BP, 840 * ringScale, 560 * ringScale, 4.2, pitch, 0.006);
    // Inharmonic steel-anvil upper ringing partial
    putFilteredTone(s, 2, T_SINE, 1495 * ringScale, 1280 * ringScale, 0.185 * durScale, 0.001, (0.055 + hitNorm * 0.035) * gainScale, F_BP, 1580 * ringScale, 1260 * ringScale, 5.4, pitch, 0.01);
    // Seismic slag-bed impact crunch (pink bandpass 980 -> 240 Hz)
    putNoise(s, 0, N_PINK, 0.16 * durScale, 0.002, 0.13 * gainScale, F_BP, 980, 240, 1.5, pitch);

    const clusterHits = Math.trunc(clampedHits);
    if (clusterHits >= 5) {
      const clusterNorm = (clusterHits - 5) / 3;
      // Staggered (+26ms) seismic steel-anvil upper harmonic ring for large clusters (5..8+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        2180 + clusterNorm * 360,
        1580 + clusterNorm * 280,
        (0.155 + clusterNorm * 0.025) * durScale,
        0.001,
        (0.068 + clusterNorm * 0.024) * gainScale,
        F_BP,
        2460 + clusterNorm * 400,
        1720 + clusterNorm * 300,
        5.2 + clusterNorm * 0.9,
        pitch,
        0.026,
      );
      return this.renderVoice(s.t[4], s.n[1], slot);
    }

    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playCapacitorStrike(hopCount?: number): boolean {
    const slot = this.b('card:capacitor_strike', CAPACITOR_STRIKE_THROTTLE_MS, 2, 1);
    if (!slot) {
      return false;
    }

    const clampedHops = clampFiniteRange(hopCount, 1, 6, 1);
    const hopNorm = (clampedHops - 1) / 5;
    const stepScale = 1.0 + (clampedHops - 1) * 0.095;
    const pitch = this.p();
    const gainScale = 0.84 + hopNorm * 0.22;

    // Tight high-voltage electric discharge transient snap (square bandpass)
    const s = this.s;
    putFilteredTone(s, 0, T_SQR, 2680 * stepScale, 740 * stepScale, 0.052, 0.001, 0.135 * gainScale, F_BP, 3100 * stepScale, 1250 * stepScale, 3.2, pitch);
    // Pitch-stepped secondary capacitor arc discharge chirp (+24ms rising sawtooth)
    putFilteredTone(s, 1, T_SAW, 1540 * stepScale, 2280 * stepScale, 0.072 + hopNorm * 0.032, 0.001, (0.095 + hopNorm * 0.04) * gainScale, F_HP, 1180 * stepScale, 0, 2.0, pitch, 0.024);
    // Primary high-voltage spark snap burst (white highpass)
    putNoise(s, 0, N_WHITE, 0.036, 0.001, 0.13 * gainScale, F_HP, 4400 * stepScale, 2600 * stepScale, 2.4, pitch);
    // Pitch-stepped electric crackle tail (+28ms white bandpass)
    putNoise(s, 1, N_WHITE, 0.078 + hopNorm * 0.042, 0.001, (0.095 + hopNorm * 0.04) * gainScale, F_BP, 3600 * stepScale, 1950 * stepScale, 3.8, pitch, 0.028);

    const clusterHops = Math.trunc(clampedHops);
    if (clusterHops >= 4) {
      const clusterNorm = (clusterHops - 4) / 2;
      // Staggered (+26ms) high-voltage Tesla crystalline harmonic chime for multi-hop chains (4..6)
      putFilteredTone(
        s,
        2,
        T_TRI,
        2420 + clusterNorm * 420,
        1740 + clusterNorm * 300,
        0.088 + clusterNorm * 0.024,
        0.001,
        (0.062 + clusterNorm * 0.024) * gainScale,
        F_BP,
        2780 + clusterNorm * 480,
        1920 + clusterNorm * 340,
        5.0 + clusterNorm * 0.9,
        pitch,
        0.026,
      );
      return this.renderVoice(s.t[3], s.n[2], slot);
    }

    return this.renderVoice(s.t[2], s.n[2], slot);
  }

  playSlagMineDetonate(empowered?: boolean): boolean {
    const rawHits = this.smnHits;
    this.smnHits = 0;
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

    const pitch = this.p();

    // Sharp metallic firing-pin snap at t=0 (square bandpass 2120 -> 920 Hz, 28ms)
    const s = this.s;
    putFilteredTone(s, 0, T_SQR, 2120, 920, 0.028, 0.001, 0.125, F_BP, 2650, 1400, 4.6, pitch);
    // Dirty mid-low slag charge detonation crunch (+16ms lowpass sawtooth)
    putFilteredTone(s, 1, T_SAW, isEmpowered ? 185 : 205, isEmpowered ? 52 : 62, isEmpowered ? 0.19 : 0.155, 0.002, isEmpowered ? 0.195 : 0.165, F_LP, isEmpowered ? 920 : 760, 180, 2.1, pitch, 0.016);
    if (isEmpowered) {
      // Crisp high-contrast molten-ring overtone unique to empowered slag mines (+20ms)
      putFilteredTone(s, 2, T_TRI, 1760, 1320, 0.175, 0.002, 0.135, F_BP, 2050, 1420, 5.2, pitch, 0.02);
    }
    // Crisp metallic trigger-pin click transient at t=0 (white highpass)
    putNoise(s, 0, N_WHITE, 0.026, 0.001, 0.11, F_HP, 3400 * pitch, 0, 2.2);
    // Dirty mid-low slag shrapnel crunch wash (+16ms pink bandpass 840 -> 220 Hz)
    putNoise(s, 1, N_PINK, isEmpowered ? 0.195 : 0.16, 0.002, isEmpowered ? 0.17 : 0.14, F_BP, 840, 220, 1.4, pitch, 0.016);

    const hasCluster = typeof rawHits === 'number' && isFiniteNum(rawHits) && rawHits >= 5;
    if (hasCluster) {
      const clusterNorm = (Math.min(8, Math.trunc(rawHits)) - 5) / 3;
      // Staggered (+24ms) shrapnel molten-bell overtone resonance for large clusters (5..8+)
      putFilteredTone(
        s,
        isEmpowered ? 3 : 2,
        T_TRI,
        isEmpowered ? 2280 + clusterNorm * 320 : 1440 + clusterNorm * 240,
        isEmpowered ? 1620 + clusterNorm * 220 : 980 + clusterNorm * 160,
        isEmpowered ? 0.148 + clusterNorm * 0.024 : 0.122 + clusterNorm * 0.022,
        0.001,
        (isEmpowered ? 0.082 : 0.088) + clusterNorm * 0.026,
        F_BP,
        isEmpowered ? 2620 + clusterNorm * 380 : 1780 + clusterNorm * 300,
        isEmpowered ? 1740 + clusterNorm * 240 : 1120 + clusterNorm * 180,
        4.6 + clusterNorm * 0.9,
        pitch,
        0.024,
      );
      return this.renderVoice(
        isEmpowered ? s.t[4] : s.t[3],
        s.n[2],
        slot,
      );
    }

    return this.renderVoice(
      isEmpowered ? s.t[3] : s.t[2],
      s.n[2],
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
    const pitch = this.p();
    const gainScale = 0.78 + hitNorm * 0.28;
    const durScale = 0.88 + hitNorm * 0.22;

    // Crisp pyro-casing crack transient at t=0 (triangle bandpass 1480 -> 310 Hz)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 1480, 310, 0.036, 0.001, 0.13 * gainScale, F_BP, 2100, 780, 2.8, pitch);
    // Compact bomblet concussive pop (+6ms sine 168..146 -> 46..40 Hz)
    putTone(s, 1, T_SINE, 168 - hitNorm * 22, 46 - hitNorm * 6, 0.145 * durScale, 0.001, 0.19 * gainScale, pitch, 0.006);
    // Hot cinder ember-spark zip (+22ms sawtooth highpass)
    putFilteredTone(s, 2, T_SAW, 920 + hitNorm * 280, 460 + hitNorm * 120, 0.088 * durScale, 0.001, (0.055 + hitNorm * 0.04) * gainScale, F_HP, 1250, 0, 2.2, pitch, 0.022);
    // Sharp cinder-spark burst at t=0 (white highpass)
    putNoise(s, 0, N_WHITE, 0.072 * durScale, 0.001, 0.115 * gainScale, F_HP, 3600 + hitNorm * 700, 1650, 2.1, pitch);
    // Compact hot-ash puff (+8ms pink bandpass)
    putNoise(s, 1, N_PINK, 0.155 * durScale, 0.002, 0.125 * gainScale, F_BP, 1280 + hitNorm * 260, 290, 1.3, pitch, 0.008);

    const clusterHits = Math.trunc(clampedHits);
    if (clusterHits >= 4) {
      const clusterNorm = (clusterHits - 4) / 2;
      // Staggered (+24ms) pyro-cinder crystal harmonic bell for large clusters (4..6+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        1940 + clusterNorm * 340,
        1340 + clusterNorm * 240,
        (0.112 + clusterNorm * 0.018) * durScale,
        0.001,
        (0.068 + clusterNorm * 0.024) * gainScale,
        F_BP,
        2260 + clusterNorm * 380,
        1520 + clusterNorm * 260,
        4.8 + clusterNorm * 0.9,
        pitch,
        0.024,
      );
      return this.renderVoice(s.t[4], s.n[2], slot);
    }

    return this.renderVoice(s.t[3], s.n[2], slot);
  }

  playTrenchSpike(hitCount?: number): boolean {
    const slot = this.b('card:trench_spike', TRENCH_SPIKE_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const clampedHits = clampFiniteRange(hitCount, 1, 8, 1);
    const hitNorm = (clampedHits - 1) / 7;
    const pitch = this.p();
    const gainScale = 0.8 + hitNorm * 0.24;
    const durScale = 0.88 + hitNorm * 0.22;

    // Mechanical trench-piston launch thud at t=0 (triangle lowpass 162 -> 44 Hz)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 162, 44, 0.165 * durScale, 0.001, 0.205 * gainScale, F_LP, 520, 150, 1.5, pitch);
    // Upward steel-spike shear eruption (+4ms rising sawtooth bandpass)
    putFilteredTone(s, 1, T_SAW, 380 + hitNorm * 70, 1180 + hitNorm * 240, 0.082 * durScale, 0.001, (0.095 + hitNorm * 0.035) * gainScale, F_BP, 720 + hitNorm * 140, 2150 + hitNorm * 350, 3.2, pitch, 0.004);
    // Impaling steel-spike resonant clash (+24ms square high-Q bandpass)
    putFilteredTone(s, 2, T_SQR, 1640 + hitNorm * 260, 1220 + hitNorm * 160, 0.145 * durScale, 0.001, (0.075 + hitNorm * 0.035) * gainScale, F_BP, 1920 + hitNorm * 280, 1340 + hitNorm * 180, 4.8, pitch, 0.024);
    // Rising metallic blade-shear scrape burst at t=0 (white bandpass)
    putNoise(s, 0, N_WHITE, 0.095 * durScale, 0.001, 0.125 * gainScale, F_BP, 2400 + hitNorm * 450, 4100 + hitNorm * 650, 3.4, pitch);
    // Trench-lip gravel/earth eject wash (+12ms pink lowpass)
    putNoise(s, 1, N_PINK, 0.175 * durScale, 0.002, 0.12 * gainScale, F_LP, 1050, 210, 1.3, pitch, 0.012);

    const clusterHits = Math.trunc(clampedHits);
    if (clusterHits >= 5) {
      const clusterNorm = (clusterHits - 5) / 3;
      // Staggered (+28ms) steel-spike impale anvil harmonic bell for large clusters (5..8+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        2320 + clusterNorm * 360,
        1660 + clusterNorm * 260,
        (0.125 + clusterNorm * 0.022) * durScale,
        0.001,
        (0.068 + clusterNorm * 0.024) * gainScale,
        F_BP,
        2620 + clusterNorm * 400,
        1820 + clusterNorm * 280,
        5.2 + clusterNorm * 0.9,
        pitch,
        0.028,
      );
      return this.renderVoice(s.t[4], s.n[2], slot);
    }

    return this.renderVoice(s.t[3], s.n[2], slot);
  }

  playEmergencyBulkhead(invulnTicks?: number): boolean {
    const slot = this.b('card:emergency_bulkhead', EMERGENCY_BULKHEAD_THROTTLE_MS, 4, 3);
    if (!slot) {
      return false;
    }

    const clampedTicks = clampFiniteRange(invulnTicks, 30, 240, 132);
    const durNorm = (clampedTicks - 30) / 210;
    const pitch = this.p();
    const tailScale = 0.88 + durNorm * 0.24;

    // Massive blast-door hull-slam sub-drop at t=0 (sine 126 -> 33 Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 126, 33, 0.24 * tailScale, 0.002, 0.235, pitch);
    // Heavy hydraulic deadbolt lock clank (+18ms square bandpass 420 -> 155 Hz)
    putFilteredTone(s, 1, T_SQR, 420, 155, 0.072, 0.001, 0.135, F_BP, 680, 260, 3.6, pitch, 0.018);
    // Ascending invulnerability field lock root (+48ms triangle bandpass A4 -> A5)
    putFilteredTone(s, 2, T_TRI, 440, 880, 0.25 * tailScale, 0.004, 0.135, F_BP, 720, 1520, 2.4, pitch, 0.048);
    // Upper crystalline safety-field fifth lock (+78ms sine E5 -> E6)
    putTone(s, 3, T_SINE, 659, 1318, 0.235 * tailScale, 0.005, 0.115, pitch, 0.078);
    // Heavy bulkhead kinetic concussion at t=0 (pink lowpass)
    putNoise(s, 0, N_PINK, 0.205 * tailScale, 0.002, 0.145, F_LP, 920, 140, 1.2, pitch);
    // Pressurized heat-flush steam purge (+22ms white highpass)
    putNoise(s, 1, N_WHITE, 0.165 * tailScale, 0.002, 0.115, F_HP, 3100, 1450, 2.0, pitch, 0.022);

    return this.renderVoice(s.t[4], s.n[2], slot);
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
    const pitch = this.p();
    const gainScale = 0.8 + targetNorm * 0.16 + depthNorm * 0.1;
    const durScale = 0.9 + targetNorm * 0.16;

    // Wet corrosive rupture pop at t=0 (triangle high-Q bandpass)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 520 * chainPitchMult, 165 * chainPitchMult, 0.088 * durScale, 0.002, 0.135 * gainScale, F_BP, 940 * chainPitchMult, 310 * chainPitchMult, 4.4, pitch);
    // Corrosive tendril splash-whip sweep (+18ms rising sawtooth high-Q bandpass)
    putFilteredTone(s, 1, T_SAW, (290 + targetNorm * 90) * chainPitchMult, (640 + targetNorm * 160) * chainPitchMult, 0.135 * durScale, 0.004, (0.085 + targetNorm * 0.03) * gainScale, F_BP, 780 * chainPitchMult, 1880 * chainPitchMult, 4.8, pitch, 0.018);
    // Escalating chain-depth toxic blight shimmer (+44ms sine bandpass)
    putFilteredTone(s, 2, T_SINE, (1120 + depthNorm * 320) * chainPitchMult, (760 + depthNorm * 220) * chainPitchMult, 0.14 * durScale, 0.003, (0.065 + depthNorm * 0.04) * gainScale, F_BP, 1420 * chainPitchMult, 880 * chainPitchMult, 3.8, pitch, 0.044);
    // Acid-slag corrosive sizzle hiss (+4ms white resonant bandpass)
    putNoise(s, 0, N_WHITE, 0.175 * durScale, 0.004, 0.14 * gainScale, F_BP, 4600 + targetNorm * 700, 1850 + depthNorm * 450, 3.4, pitch, 0.004);
    // Bubbling molten-slag boil wash (+12ms pink bandpass)
    putNoise(s, 1, N_PINK, 0.195 * durScale, 0.006, 0.125 * gainScale, F_BP, 1180 + targetNorm * 240, 360, 2.6, pitch, 0.012);

    const clusterTargets = Math.trunc(clampedTargets);
    if (clusterTargets >= 4) {
      const clusterNorm = (clusterTargets - 4) / 2;
      // Staggered (+30ms) molten-slag crystalline harmonic overtone for multi-target outbreaks (4..6+)
      putFilteredTone(
        s,
        3,
        T_TRI,
        (1840 + clusterNorm * 320) * chainPitchMult,
        (1260 + clusterNorm * 220) * chainPitchMult,
        (0.132 + clusterNorm * 0.022) * durScale,
        0.002,
        (0.058 + clusterNorm * 0.024 + depthNorm * 0.01) * gainScale,
        F_BP,
        (2180 + clusterNorm * 360) * chainPitchMult,
        (1440 + clusterNorm * 240) * chainPitchMult,
        4.6 + clusterNorm * 0.8 + depthNorm * 0.4,
        pitch,
        0.03,
      );
      return this.renderVoice(s.t[4], s.n[2], slot);
    }

    return this.renderVoice(s.t[3], s.n[2], slot);
  }

  playBossInterruptStagger(
    variant: BossInterruptAudioVariant = 'standard',
    backfireShieldDamage?: number,
  ): boolean {
    const slot = this.b('boss:interrupt_stagger', BOSS_INTERRUPT_STAGGER_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const pitch = this.p();

    const s = this.s;
    if (variant === 'shield_shatter') {
      const clampedShield = clampFiniteRange(backfireShieldDamage, 1, 300, 60);
      const shatterNorm = (clampedShield - 1) / 299;
      const gainScale = 0.9 + shatterNorm * 0.14;
      const durScale = 0.92 + shatterNorm * 0.14;

      // Heavy armor-cracking sub-impact drop at t=0
      putTone(s, 0, T_SINE, 154 - shatterNorm * 14, 38 - shatterNorm * 4, 0.215 * durScale, 0.002, 0.21 * gainScale, pitch);
      // Brutal metallic armor-plate shear crunch at t=0
      putFilteredTone(s, 1, T_SAW, 1780 + shatterNorm * 180, 340 + shatterNorm * 40, 0.078 * durScale, 0.001, 0.145 * gainScale, F_BP, 2450 + shatterNorm * 250, 740, 3.2, pitch);
      // Crystalline barrier fracture splinter 1 (+12ms high-Q bandpass)
      putFilteredTone(s, 2, T_TRI, 2640 + shatterNorm * 260, 1180 + shatterNorm * 120, 0.135 * durScale, 0.001, 0.135 * gainScale, F_BP, 3100 + shatterNorm * 300, 1420, 5.4, pitch, 0.012);
      // Secondary high-Q glass-armor shatter ring (+48ms square bandpass)
      putFilteredTone(s, 3, T_SQR, 2120 + shatterNorm * 180, 1340 + shatterNorm * 100, 0.125 * durScale, 0.001, 0.095 * gainScale, F_BP, 2520 + shatterNorm * 220, 1520, 5.8, pitch, 0.048);
      // Grounded metallic confirmation drop (+108ms)
      putFilteredTone(s, 4, T_TRI, 920 + shatterNorm * 80, 580 + shatterNorm * 40, 0.185 * durScale, 0.002, 0.115 * gainScale, F_BP, 1220, 760, 3.4, pitch, 0.108);
      // Sharp crystalline shield-shatter crack burst at t=0 (white highpass)
      putNoise(s, 0, N_WHITE, 0.105 * durScale, 0.001, 0.165 * gainScale, F_HP, 3800 + shatterNorm * 500, 1450, 2.6, pitch);
      // Heavy armor-plate debris crunch rumble (+12ms pink bandpass)
      putNoise(s, 1, N_PINK, 0.21 * durScale, 0.002, 0.125 * gainScale, F_BP, 980 + shatterNorm * 160, 210, 1.5, pitch, 0.012);

      return this.renderVoice(s.t[5], s.n[2], slot);
    }

    if (variant === 'bare_core_backfire') {
      // Deep bare-core implosion sub-drop at t=0 (sine 122 -> 30 Hz)
      putTone(s, 0, T_SINE, 122, 30, 0.265, 0.002, 0.235, pitch);
      // Molten core overload groan-snap (+6ms sawtooth lowpass)
      putFilteredTone(s, 1, T_SAW, 310, 96, 0.165, 0.002, 0.115, F_LP, 1280, 260, 2.4, pitch, 0.006);
      // Resonant core-detonation bell chime root (+24ms ascending sine A5 -> E6)
      putTone(s, 2, T_SINE, 880, 1318, 0.185, 0.002, 0.135, pitch, 0.024);
      // Resonant core-detonation harmonic fifth chime (+88ms ascending triangle C#6 -> A6)
      putFilteredTone(s, 3, T_TRI, 1109, 1760, 0.21, 0.002, 0.12, F_BP, 1580, 2380, 4.2, pitch, 0.088);
      // High bare-core overtone confirmation shimmer (+155ms sine G6 -> E6)
      putTone(s, 4, T_SINE, 1568, 1318, 0.205, 0.003, 0.105, pitch, 0.155);
      // Core-rupture pressure flash crack at t=0 (white bandpass)
      putNoise(s, 0, N_WHITE, 0.082, 0.001, 0.145, F_BP, 3600, 1200, 2.2, pitch);
      // Deep molten core-vent blast tail (+16ms pink lowpass)
      putNoise(s, 1, N_PINK, 0.255, 0.003, 0.135, F_LP, 840, 150, 1.3, pitch, 0.016);

      return this.renderVoice(s.t[5], s.n[2], slot);
    }

    // Heavy visceral armor-break core impact drop (sine 142 -> 42 Hz, 220ms)
    putTone(s, 0, T_SINE, 142, 42, 0.22, 0.002, 0.23, pitch);
    // Sharp armor-plate fracture crack transient at t=0 (sawtooth bandpass 1480 -> 380 Hz)
    putFilteredTone(s, 1, T_SAW, 1480, 380, 0.062, 0.001, 0.15, F_BP, 2200, 780, 3.0, pitch);
    // Resonant downward confirmation chime step 1 (+26ms C6 -> A5 triangle bell)
    putFilteredTone(s, 2, T_TRI, 1046, 880, 0.165, 0.002, 0.14, F_BP, 1350, 960, 3.6, pitch, 0.026);
    // Resonant downward confirmation chime step 2 (+105ms G5 -> C5 grounded sine resolution)
    putTone(s, 3, T_SINE, 784, 523, 0.215, 0.003, 0.155, pitch, 0.105);
    // Visceral armor-plate shatter crack burst at t=0 (white bandpass)
    putNoise(s, 0, N_WHITE, 0.068, 0.001, 0.165, F_BP, 3100, 1050, 2.4, pitch);
    // Armored stagger recoil exhale rumble (+10ms pink lowpass)
    putNoise(s, 1, N_PINK, 0.19, 0.003, 0.12, F_LP, 680, 170, 1.3, pitch, 0.01);

    return this.renderVoice(s.t[4], s.n[2], slot);
  }

  playBossTetherBreak(): boolean {
    const slot = this.b('boss:tether_break', BOSS_TETHER_BREAK_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const pitch = this.p();

    // Taut crystalline shield-snap release transient at t=0 (triangle high-Q bandpass 2340 -> 1180 Hz)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 2340, 1180, 0.075, 0.001, 0.155, F_BP, 2850, 1450, 5.0, pitch);
    // Primary downward crystalline unlink shimmer (+14ms sine 1760 -> 740 Hz)
    putTone(s, 1, T_SINE, 1760, 740, 0.185, 0.002, 0.145, pitch, 0.014);
    // Upper glassy harmonic shimmer tail (+32ms sine bandpass 2640 -> 1320 Hz)
    putFilteredTone(s, 2, T_SINE, 2640, 1320, 0.175, 0.003, 0.095, F_BP, 2900, 1500, 4.2, pitch, 0.032);
    // Crisp crystalline tether-snap air release at t=0 (white highpass 4600 -> 2200 Hz)
    putNoise(s, 0, N_WHITE, 0.115, 0.001, 0.125, F_HP, 4600, 2200, 2.6, pitch);

    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playCoolantBackwashSnap(snaredCount?: number): boolean {
    const slot = this.b('boss:coolant_backwash_snap', COOLANT_BACKWASH_SNAP_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const clampedSnared = clampFiniteRange(snaredCount, 0, 30, 0);
    const snareNorm = clampedSnared / 30;
    const pitch = this.p();
    const gainScale = 0.88 + snareNorm * 0.16;
    const durScale = 0.92 + snareNorm * 0.18;

    // Cryo-backwash pressure sub-drop at t=0 (sine 138..122 -> 46..40 Hz)
    const s = this.s;
    putTone(s, 0, T_SINE, 138 - snareNorm * 16, 46 - snareNorm * 6, 0.155 * durScale, 0.002, 0.175 * gainScale, pitch);
    // Flash-freeze crystal fracture snap (+4ms triangle high-Q bandpass)
    putFilteredTone(s, 1, T_TRI, 2960 + snareNorm * 260, 1480 + snareNorm * 120, 0.068 * durScale, 0.001, 0.115 * gainScale, F_BP, 3400 + snareNorm * 320, 1650, 4.6, pitch, 0.004);
    // Ascending crystalline frost shimmer harmonic 1 (+22ms sine bandpass)
    putFilteredTone(s, 2, T_SINE, 1640 + snareNorm * 160, 2720 + snareNorm * 320, 0.195 * durScale, 0.003, (0.095 + snareNorm * 0.025) * gainScale, F_BP, 2100, 3250 + snareNorm * 350, 4.2, pitch, 0.022);
    // High rime-ice crystal bell overtone (+56ms sine highpass)
    putFilteredTone(s, 3, T_SINE, 3180 + snareNorm * 240, 3960 + snareNorm * 300, 0.185 * durScale, 0.003, (0.068 + snareNorm * 0.028) * gainScale, F_HP, 2400, 0, 2.6, pitch, 0.056);
    // Pressurized cryo-coolant backwash spray sweep (+2ms white bandpass)
    putNoise(s, 0, N_WHITE, 0.245 * durScale, 0.003, (0.13 + snareNorm * 0.02) * gainScale, F_BP, 5400 + snareNorm * 500, 1750 - snareNorm * 180, 2.6, pitch, 0.002);
    // Crystalline frost-glaze high-frequency sparkle tail (+36ms white highpass)
    putNoise(s, 1, N_WHITE, 0.215 * durScale, 0.004, (0.075 + snareNorm * 0.025) * gainScale, F_HP, 5800 + snareNorm * 400, 3600, 3.2, pitch, 0.036);

    return this.renderVoice(s.t[4], s.n[2], slot);
  }

  playBossHeatFlareDeflect(): boolean {
    const slot = this.b('boss:heat_flare_deflect', BOSS_HEAT_FLARE_DEFLECT_THROTTLE_MS, 3, 1);
    if (!slot) {
      return false;
    }

    const pitch = this.p();

    // Crisp pressurized coolant relief-valve snap at t=0 (triangle bandpass 2520 -> 1520 Hz, 56ms)
    const s = this.s;
    putFilteredTone(s, 0, T_TRI, 2520, 1520, 0.056, 0.001, 0.145, F_BP, 2950, 1650, 3.8, pitch);
    // Ascending harmonic confirmation chime root (+18ms sine D5 -> A5, 160ms)
    putTone(s, 1, T_SINE, 587, 880, 0.16, 0.002, 0.135, pitch, 0.018);
    // Bright crystalline overtone chime fifth (+58ms sine bandpass A5 -> D6, 175ms)
    putFilteredTone(s, 2, T_SINE, 880, 1175, 0.175, 0.002, 0.115, F_BP, 1240, 1760, 3.6, pitch, 0.058);
    // Pressurized coolant steam-vent sweep at t=0 (white bandpass 4200 -> 1550 Hz, Q = 2.4, 155ms)
    putNoise(s, 0, N_WHITE, 0.155, 0.003, 0.15, F_BP, 4200, 1550, 2.4, pitch);

    return this.renderVoice(s.t[3], s.n[1], slot);
  }

  playVolatileAshfallBlast(radiusPx?: number, hitTurret?: boolean): boolean {
    const rawHits = this.vabHits;
    this.vabHits = 0;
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
      OSC_SHAPES[T_SINE]!,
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
      OSC_SHAPES[T_SAW]!,
      (186 - radiusNorm * 20) * pitch,
      (54 - radiusNorm * 6) * pitch,
      0.185 * durScale,
      0.002,
      0.115 * gainScale,
      0.006,
    );
    this.setScratchToneFilter(
      1,
      FLT_TYPES[F_LP]!,
      (680 + radiusNorm * 220) * pitch,
      145 * pitch,
      1.7,
    );
    if (isTurretHit) {
      // High-contrast turret hazard impact warning burst (+10ms square bandpass)
      this.setScratchTone(
        2,
        OSC_SHAPES[T_SQR]!,
        980 * pitch,
        540 * pitch,
        0.145 * durScale,
        0.001,
        0.125 * gainScale,
        0.01,
      );
      this.setScratchToneFilter(2, FLT_TYPES[F_BP]!, 1480 * pitch, 760 * pitch, 4.2);
      // Secondary metallic turret warning alert chime (+45ms triangle bandpass)
      this.setScratchTone(
        3,
        OSC_SHAPES[T_TRI]!,
        1560 * pitch,
        1120 * pitch,
        0.11 * durScale,
        0.001,
        0.085 * gainScale,
        0.045,
      );
      this.setScratchToneFilter(3, FLT_TYPES[F_BP]!, 1920 * pitch, 1240 * pitch, 4.6);
    }
    // Deep billowing ash-cloud detonation roar at t=0 (pink lowpass)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_PINK]!,
      0.265 * durScale,
      0.003,
      (isTurretHit ? 0.145 : 0.135) * gainScale,
      FLT_TYPES[F_LP]!,
      (860 + radiusNorm * 220) * pitch,
      135 * pitch,
      1.2,
      0,
    );
    // Scorched hot-ash sizzle hiss tail (+28ms white bandpass)
    this.setScratchNoise(
      1,
      NOISE_COLORS[N_WHITE]!,
      0.22 * durScale,
      0.006,
      (isTurretHit ? 0.12 : 0.115) * gainScale,
      FLT_TYPES[F_BP]!,
      (4200 + radiusNorm * 550) * pitch,
      1550 * pitch,
      2.8,
      0.028,
    );

    const hasCluster = typeof rawHits === 'number' && isFiniteNum(rawHits) && rawHits >= 6;
    if (hasCluster) {
      const clusterNorm = (Math.min(9, Math.trunc(rawHits)) - 6) / 3;
      // Staggered (+20ms) volcanic molten-bell overtone resonance for large clusters (6..9+)
      putFilteredTone(
        this.s,
        isTurretHit ? 4 : 2,
        T_TRI,
        1240 + clusterNorm * 220,
        860 + clusterNorm * 140,
        (0.155 + clusterNorm * 0.025) * durScale,
        0.001,
        (0.072 + clusterNorm * 0.026) * gainScale,
        F_BP,
        1680 + clusterNorm * 320,
        1040 + clusterNorm * 160,
        4.2 + clusterNorm * 0.8,
        pitch,
        0.02,
      );
      return this.renderVoice(
        isTurretHit ? this.tonesViews[5] : this.tonesViews[3],
        this.noisesViews[2],
        slot,
      );
    }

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
      OSC_SHAPES[T_SAW]!,
      (1680 + barrierNorm * 240) * pitch,
      (540 + barrierNorm * 80) * pitch,
      0.068 * durScale,
      0.001,
      0.12 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      FLT_TYPES[F_BP]!,
      (2200 + barrierNorm * 320) * pitch,
      820 * pitch,
      3.6,
    );
    // Shield-to-cooling crisp ascending resonance root (+16ms triangle bandpass)
    this.setScratchTone(
      1,
      OSC_SHAPES[T_TRI]!,
      (523 + barrierNorm * 65) * pitch,
      (isCancelled ? 1175 : 880) * pitch,
      0.185 * durScale,
      0.002,
      0.145 * gainScale,
      0.016,
    );
    this.setScratchToneFilter(
      1,
      FLT_TYPES[F_BP]!,
      920 * pitch,
      (isCancelled ? 2350 : 1680) * pitch,
      3.0,
    );
    // Ascending harmonic cooling fifth shimmer (+48ms sine)
    this.setScratchTone(
      2,
      OSC_SHAPES[T_SINE]!,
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
        OSC_SHAPES[T_SINE]!,
        1976 * pitch,
        2637 * pitch,
        0.22 * durScale,
        0.004,
        0.105 * gainScale,
        0.082,
      );
      this.setScratchToneFilter(3, FLT_TYPES[F_HP]!, 1500 * pitch, undefined, 1.8);
    }
    // Pressurized capacitor bleed and thermal cooling hiss (+4ms white bandpass)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.175 * durScale,
      0.002,
      0.115 * gainScale,
      FLT_TYPES[F_BP]!,
      (isCancelled ? 5200 : 4100) * pitch,
      (isCancelled ? 2100 : 1450) * pitch,
      2.8,
      0.004,
    );

    const heavyBarrier = Math.trunc(clampedBarrier);
    if (!isCancelled && heavyBarrier >= 60) {
      const heavyNorm = (heavyBarrier - 60) / 60;
      // Staggered (+42ms) crystalline thermal-condenser harmonic bell for heavy barrier dumps (60..120)
      putFilteredTone(
        this.s,
        3,
        T_TRI,
        1520 + heavyNorm * 280,
        2140 + heavyNorm * 380,
        (0.165 + heavyNorm * 0.025) * durScale,
        0.003,
        (0.052 + heavyNorm * 0.024) * gainScale,
        F_BP,
        1860 + heavyNorm * 340,
        2580 + heavyNorm * 440,
        4.4 + heavyNorm * 0.8,
        pitch,
        0.042,
      );
      return this.renderVoice(this.tonesViews[4], this.noisesViews[1], slot);
    }

    return this.renderVoice(
      isCancelled ? this.tonesViews[4] : this.tonesViews[3],
      this.noisesViews[1],
      slot,
    );
  }

  playGravityBarricadeBlast(radiusPx?: number, hitCount?: number): boolean {
    const queuedHits = this.grvHits;
    this.grvHits = 0;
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
      OSC_SHAPES[T_SINE]!,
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
      OSC_SHAPES[T_SINE]!,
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
      OSC_SHAPES[T_TRI]!,
      (460 + radiusNorm * 70) * pitch,
      (285 + radiusNorm * 35) * pitch,
      0.24 * durScale,
      0.003,
      0.11 * gainScale,
      0.048,
    );
    this.setScratchToneFilter(
      2,
      FLT_TYPES[F_BP]!,
      (720 + radiusNorm * 140) * pitch,
      340 * pitch,
      4.8,
    );
    // High magnetic-coil metallic tension overtone (+60ms square high-Q bandpass)
    this.setScratchTone(
      3,
      OSC_SHAPES[T_SQR]!,
      (1140 + radiusNorm * 160) * pitch,
      620 * pitch,
      0.125 * durScale,
      0.002,
      0.068 * gainScale,
      0.06,
    );
    this.setScratchToneFilter(3, FLT_TYPES[F_BP]!, 1380 * pitch, 680 * pitch, 5.4);
    // Inward magnetic suction whoosh at t=0 (rising pink bandpass 240 -> 1180 Hz)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_PINK]!,
      0.066,
      0.008,
      0.095 * gainScale,
      FLT_TYPES[F_BP]!,
      240 * pitch,
      1180 * pitch,
      2.4,
      0,
    );
    // Outward barricade blast pressure tail (+58ms pink lowpass)
    this.setScratchNoise(
      1,
      NOISE_COLORS[N_PINK]!,
      0.22 * durScale,
      0.002,
      0.135 * gainScale,
      FLT_TYPES[F_LP]!,
      (1050 + radiusNorm * 220) * pitch,
      155 * pitch,
      1.4,
      0.058,
    );

    const resolvedHitCount = hitCount !== undefined ? hitCount : queuedHits;
    if (
      typeof resolvedHitCount === 'number' &&
      isFiniteNum(resolvedHitCount) &&
      resolvedHitCount >= 5
    ) {
      const clusterNorm = Math.min(1, (Math.min(8, Math.trunc(resolvedHitCount)) - 5) / 3);
      // Staggered (+64ms) magnetic-collapse harmonic rail resonance for large clusters (5..8+)
      putFilteredTone(
        this.s,
        4,
        T_TRI,
        780 + clusterNorm * 190,
        410 + clusterNorm * 95,
        (0.145 + clusterNorm * 0.028) * durScale,
        0.002,
        (0.062 + clusterNorm * 0.028) * gainScale,
        F_BP,
        1460 + clusterNorm * 340,
        720 + clusterNorm * 160,
        3.6,
        pitch,
        0.064,
      );
      return this.renderVoice(this.tonesViews[5], this.noisesViews[2], slot);
    }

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
      OSC_SHAPES[T_SINE]!,
      168 * pitch,
      (246 + durNorm * 38) * pitch,
      0.36 * durScale,
      0.032,
      0.125 * gainScale,
      0,
    );
    this.setScratchToneFilter(0, FLT_TYPES[F_LP]!, 360 * pitch, 580 * pitch, 1.8);
    // Hollow kiln-flue warm fifth cavity resonance (+24ms triangle bandpass)
    this.setScratchTone(
      1,
      OSC_SHAPES[T_TRI]!,
      252 * pitch,
      (370 + durNorm * 54) * pitch,
      0.33 * durScale,
      0.028,
      0.088 * gainScale,
      0.024,
    );
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 420 * pitch, 680 * pitch, 3.2);
    // Rising thermal updraft filtered wind rush at t=0 (arching pink bandpass)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_PINK]!,
      0.42 * durScale,
      0.035,
      0.175 * gainScale,
      FLT_TYPES[F_BP]!,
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
      NOISE_COLORS[N_WHITE]!,
      0.34 * durScale,
      0.026,
      0.085 * gainScale,
      FLT_TYPES[F_BP]!,
      1480 * pitch,
      2650 * pitch,
      3.4,
      0.028,
      0,
      3150 * pitch,
      0.52,
    );

    const longTicks = Math.trunc(clampedTicks);
    if (longTicks >= 240) {
      const draftNorm = (longTicks - 240) / 120;
      // Staggered (+36ms) warm forge-ember harmonic resonance for long updraft (240..360)
      putFilteredTone(
        this.s,
        2,
        T_TRI,
        740 + draftNorm * 140,
        1110 + draftNorm * 210,
        (0.26 + draftNorm * 0.04) * durScale,
        0.022,
        (0.056 + draftNorm * 0.024) * gainScale,
        F_BP,
        980 + draftNorm * 180,
        1560 + draftNorm * 260,
        3.8 + draftNorm * 0.7,
        pitch,
        0.036,
      );
      return this.renderVoice(this.tonesViews[3], this.noisesViews[2], slot);
    }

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
      OSC_SHAPES[T_TRI]!,
      2480 * sharpScale * pitch,
      1120 * sharpScale * pitch,
      0.062 * durScale,
      0.001,
      0.145 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      0,
      FLT_TYPES[F_BP]!,
      2950 * sharpScale * pitch,
      1380 * pitch,
      4.6 + hitNorm * 1.2,
    );
    // Directional piercing cone breach punch at t=0 (sawtooth bandpass)
    this.setScratchTone(
      1,
      OSC_SHAPES[T_SAW]!,
      (680 + hitNorm * 140) * pitch,
      (195 + hitNorm * 30) * pitch,
      0.115 * durScale,
      0.001,
      0.115 * gainScale,
      0,
    );
    this.setScratchToneFilter(
      1,
      FLT_TYPES[F_BP]!,
      (1420 + hitNorm * 320) * pitch,
      420 * pitch,
      2.6,
    );
    // Crystalline shard splinter ring (+20ms sine high-Q bandpass)
    this.setScratchTone(
      2,
      OSC_SHAPES[T_SINE]!,
      3240 * sharpScale * pitch,
      1960 * sharpScale * pitch,
      0.135 * durScale,
      0.001,
      (0.095 + hitNorm * 0.03) * gainScale,
      0.02,
    );
    this.setScratchToneFilter(
      2,
      FLT_TYPES[F_BP]!,
      3520 * sharpScale * pitch,
      2100 * pitch,
      5.2,
    );
    // Directional fan wind-rip and shard debris sweep (+4ms white bandpass)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.175 * durScale,
      0.002,
      0.145 * gainScale,
      FLT_TYPES[F_BP]!,
      (5400 + hitNorm * 900) * pitch,
      (1650 + hitNorm * 250) * pitch,
      2.6 + hitNorm * 0.8,
      0.004,
    );
    // Secondary flying crystalline shrapnel hiss tail (+32ms white highpass)
    this.setScratchNoise(
      1,
      NOISE_COLORS[N_WHITE]!,
      0.145 * durScale,
      0.002,
      (0.085 + hitNorm * 0.025) * gainScale,
      FLT_TYPES[F_HP]!,
      (4600 + hitNorm * 700) * pitch,
      2300 * pitch,
      2.2,
      0.032,
    );

    const clusterHits = Math.trunc(clampedHits);
    if (clusterHits >= 5) {
      const clusterNorm = (clusterHits - 5) / 5;
      // Staggered (+28ms) crystalline shard harmonic bell resonance for large clusters (5..10)
      this.setScratchTone(
        3,
        OSC_SHAPES[T_TRI]!,
        (2760 + clusterNorm * 440) * pitch,
        (1880 + clusterNorm * 320) * pitch,
        (0.115 + clusterNorm * 0.022) * durScale,
        0.001,
        (0.068 + clusterNorm * 0.026) * gainScale,
        0.028,
      );
      this.setScratchToneFilter(
        3,
        FLT_TYPES[F_BP]!,
        (3150 + clusterNorm * 520) * pitch,
        (2040 + clusterNorm * 340) * pitch,
        5.4 + clusterNorm * 1.0,
      );
      return this.renderVoice(this.tonesViews[4], this.noisesViews[2], slot);
    }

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
    this.setScratchTone(0, OSC_SHAPES[T_SAW]!, 1180 * pitch, 2240 * pitch, 0.125, 0.002, 0.105, 0);
    this.setScratchToneFilter(0, FLT_TYPES[F_BP]!, 1480 * pitch, 2780 * pitch, 6.2);
    // High-Q metallic electric filament twang ring (+16ms triangle bandpass)
    this.setScratchTone(1, OSC_SHAPES[T_TRI]!, 2760 * pitch, 2080 * pitch, 0.145, 0.001, 0.092, 0.016);
    this.setScratchToneFilter(1, FLT_TYPES[F_BP]!, 3120 * pitch, 2240 * pitch, 6.8);
    // Incandescent filament core electric sing overtone (+30ms sine)
    this.setScratchTone(2, OSC_SHAPES[T_SINE]!, 1840 * pitch, 2420 * pitch, 0.12, 0.002, 0.072, 0.03);
    // Fine electric arc micro-sparks burst (+2ms white highpass)
    this.setScratchNoise(
      0,
      NOISE_COLORS[N_WHITE]!,
      0.095,
      0.001,
      0.095,
      FLT_TYPES[F_HP]!,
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
    const nowSec = this.safeNow();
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
    this.ovrHits = 0;
    this.fabHits = 0;
    this.blkHits = 0;
    this.qchHits = 0;
    this.frnHits = 0;
    this.grvHits = 0;
    this.vabHits = 0;
    this.smnHits = 0;
    this.embHits = 0;
    this.musicHeavyDuckUntilSec = 0;
    this.dckRaw = 0;
    this.stopAllVoices();
    this.lastPlayedMs.clear();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.isUnlocked = false;
    this.unlTok += 1;
    this.resTok = 0;
    this.lastBunkerAlertTier = 0;
    this.ovrHits = 0;
    this.fabHits = 0;
    this.blkHits = 0;
    this.qchHits = 0;
    this.frnHits = 0;
    this.grvHits = 0;
    this.vabHits = 0;
    this.smnHits = 0;
    this.embHits = 0;
    this.clrPrev();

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
    this.dckRaw = 0;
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
      const initialGain = this.effGain();
      masterGain.gain.value = initialGain;
      masterGain.gain.setValueAtTime(initialGain, now);
      this.rmpT0 = now;
      this.rmpG0 = initialGain;
      this.rmpT1 = now;
      this.rmpG1 = initialGain;
      this.lastObservedTimeSec = now;

      voiceBus.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      const sampleRate =
        isFiniteNum(ctx.sampleRate) && ctx.sampleRate >= 1000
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
    this.dckRaw = 0;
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

  private effGain(): number {
    return this.currentSettings.muted ? 0 : this.currentSettings.masterVolume;
  }

  private sampleCurrentMasterGain(now: number): number {
    const fallback = clamp01(this.effGain());
    if (
      !isFiniteNum(this.rmpG0) ||
      !isFiniteNum(this.rmpG1) ||
      !isFiniteNum(this.rmpT0) ||
      !isFiniteNum(this.rmpT1)
    ) {
      const anchor = sanitizeAudioTimeSec(now, MAX_SAFE_AUDIO_TIME_SEC);
      this.rmpT0 = anchor;
      this.rmpT1 = anchor;
      this.rmpG0 = fallback;
      this.rmpG1 = fallback;
      return fallback;
    }
    const g0 = clamp01(this.rmpG0);
    const g1 = clamp01(this.rmpG1);
    if (g0 !== this.rmpG0) {
      this.rmpG0 = g0;
    }
    if (g1 !== this.rmpG1) {
      this.rmpG1 = g1;
    }
    if (!isFiniteNum(now)) {
      return fallback;
    }
    if (now <= this.rmpT0) {
      return g0;
    }
    if (now >= this.rmpT1 || this.rmpT1 <= this.rmpT0) {
      return g1;
    }
    const span = this.rmpT1 - this.rmpT0;
    if (!isFiniteNum(span) || span <= 0) {
      return fallback;
    }
    const progress = (now - this.rmpT0) / span;
    const interpolated = g0 + (g1 - g0) * progress;
    return isFiniteNum(interpolated) ? clamp01(interpolated) : fallback;
  }

  private applyMasterGainRamp(): void {
    if (!this.ctx || !this.masterGain || this.ctx.state === 'closed') {
      return;
    }
    const now = this.safeNow();
    this.syncAudioClock(now, false);
    const target = clamp01(this.effGain());

    if (this.ctx.state !== 'running') {
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(target, now);
        this.masterGain.gain.value = target;

        this.rmpT0 = now;
        this.rmpG0 = target;
        this.rmpT1 = now;
        this.rmpG1 = target;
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

      this.rmpT0 = now;
      this.rmpG0 = current;
      this.rmpT1 = rampEnd;
      this.rmpG1 = target;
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
    return isFiniteNum(pan) ? pan : 0;
  }

  private safeNow(): number {
    return sanitizeAudioTimeSec(this.ctx?.currentTime ?? 0, MAX_SAFE_AUDIO_TIME_SEC);
  }

  private maxFq(): number {
    const sr = this.ctx?.sampleRate ?? 44100;
    return isFiniteNum(sr) && sr >= 1000 ? sr * 0.45 : 20000;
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
    if (!isFiniteNum(durationSec) || durationSec <= 0.01) {
      return 0;
    }
    return this.nextRandom() * durationSec * 0.75;
  }

  private mkRec(poolIndex: number): PooledVoiceRecord {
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
      scheduledSources[i] = this.mkSrc(record, i);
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

  private addEnv(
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

  private mkSrc(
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

  private getSrc(record: PooledVoiceRecord, index: number): PooledSourceEntry {
    const entries = record.scheduledSources;
    while (entries.length <= index) {
      entries.push(this.mkSrc(record, entries.length));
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
    const entry = this.getSrc(record, idx);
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

  private pushBuf(
    record: PooledVoiceRecord,
    source: AudioBufferSourceNodeLike,
    startTime: number,
    stopTime: number,
    bufferOffset: number,
  ): PooledSourceEntry {
    const idx = record.scheduledCount;
    const entry = this.getSrc(record, idx);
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

  private abortRec(record: PooledVoiceRecord, acquiredGeneration: number): void {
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
    const nowSec = this.safeNow();
    this.syncAudioClock(nowSec);
    this.pruneExpiredVoices(nowSec);
    if (
      this.activeBossClimaxHandle === null ||
      climaxHandle.released ||
      !climaxHandle.inUse ||
      climaxHandle.fadingOut ||
      climaxHandle.generation !== this.activeBossClimaxGeneration ||
      climaxHandle.tag !== 'kill:boss' ||
      !this.hasAct(climaxHandle)
    ) {
      this.activeBossClimaxHandle = null;
      this.activeBossClimaxGeneration = 0;
      return false;
    }
    return true;
  }

  private hasAct(handle: PooledVoiceRecord): boolean {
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
    let oldestPoisoned = false;
    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i];
      if (handle === undefined) {
        continue;
      }
      const poisoned = isFadingVoiceTimePoisoned(handle);
      if (
        oldest === null ||
        (poisoned && !oldestPoisoned) ||
        (!poisoned && !oldestPoisoned && handle.expiresAtSec < oldest.expiresAtSec)
      ) {
        oldest = handle;
        oldestPoisoned = poisoned;
      }
    }
    return oldest;
  }

  private fadeOutVoiceRecord(record: PooledVoiceRecord, nowSec: number): void {
    if (record.released || !record.inUse || record.fadingOut) {
      return;
    }
    if (isActiveVoiceTimePoisoned(record)) {
      this.preemptCount += 1;
      this.releaseVoiceRecord(record, true);
      return;
    }
    const safeNow = isFiniteNum(nowSec) && nowSec >= 0 ? nowSec : 0;
    const currentCtxTime = this.safeNow();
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
    const safeNow = sanitizeAudioTimeSec(nowSec, MAX_SAFE_AUDIO_TIME_SEC);
    if (
      !isFiniteNum(this.lastObservedTimeSec) ||
      this.lastObservedTimeSec < 0 ||
      this.lastObservedTimeSec > MAX_SAFE_AUDIO_TIME_SEC
    ) {
      this.lastObservedTimeSec = safeNow;
      return;
    }
    if (safeNow < this.lastObservedTimeSec) {
      this.lastObservedTimeSec = safeNow;
      this.lastPlayedMs.clear();
      this.lastBunkerAlertTier = 0;
      this.musicHeavyDuckUntilSec = 0;
      this.dckRaw = 0;
      this.rmpT0 = safeNow;
      this.rmpT1 = safeNow;
      if (reanchorMasterGain) {
        const settledGain = clamp01(this.effGain());
        this.rmpG0 = settledGain;
        this.rmpG1 = settledGain;
        if (this.masterGain !== null && this.ctx !== null && this.ctx.state !== 'closed') {
          try {
            this.masterGain.gain.cancelScheduledValues(safeNow);
            this.masterGain.gain.setValueAtTime(settledGain, safeNow);
            this.masterGain.gain.value = settledGain;
          } catch {
            // Ignore scheduling errors on closed or invalid audio context state.
          }
        }
      } else {
        const safeG1 = isFiniteNum(this.rmpG1) ? clamp01(this.rmpG1) : clamp01(this.effGain());
        this.rmpG0 = safeG1;
        this.rmpG1 = safeG1;
      }
      const fading = this.fadingVoiceHandles;
      for (let i = fading.length - 1; i >= 0; i -= 1) {
        const handle = fading[i];
        if (handle !== undefined) {
          this.releaseVoiceRecord(handle, true);
        }
      }
      fading.length = 0;
      this.pruneExpiredVoices(safeNow);
      return;
    }
    this.lastObservedTimeSec = safeNow;
  }

  private addPan(
    ctx: AudioContextLike,
    voiceBus: GainNodeLike,
    record: PooledVoiceRecord,
    voicePan: number,
    nowSec: number,
  ): AudioNodeLike {
    if (
      this.spatialPanEnabled &&
      isFiniteNum(voicePan) &&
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
    const hasFiniteNow = isFiniteNum(nowSec) && nowSec >= 0;
    const handles = this.activeVoiceHandles;
    for (let i = handles.length - 1; i >= 0; i -= 1) {
      const handle = handles[i];
      if (handle === undefined) {
        continue;
      }
      if (isActiveVoiceTimePoisoned(handle) || (hasFiniteNow && nowSec < handle.startedAtSec)) {
        this.releaseVoiceRecord(handle, true);
      } else if (hasFiniteNow && nowSec >= handle.expiresAtSec) {
        this.releaseVoiceRecord(handle, false);
      }
    }
    const fading = this.fadingVoiceHandles;
    for (let i = fading.length - 1; i >= 0; i -= 1) {
      const handle = fading[i];
      if (handle === undefined) {
        continue;
      }
      if (
        isFadingVoiceTimePoisoned(handle) ||
        (hasFiniteNow && (nowSec < handle.fadeStartedAtSec || nowSec >= handle.expiresAtSec))
      ) {
        this.releaseVoiceRecord(handle, true);
      }
    }
  }

  private betPre(
    handle: PooledVoiceRecord,
    current: PooledVoiceRecord | null,
  ): boolean {
    if (current === null) {
      return true;
    }
    const handlePoisoned = isActiveVoiceTimePoisoned(handle);
    const currentPoisoned = isActiveVoiceTimePoisoned(current);
    if (handlePoisoned !== currentPoisoned) {
      return handlePoisoned;
    }
    if (handlePoisoned) {
      return false;
    }
    if (handle.priority !== current.priority) {
      return handle.priority < current.priority;
    }
    if (handle.startedAtSec !== current.startedAtSec) {
      return handle.startedAtSec < current.startedAtSec;
    }
    return handle.expiresAtSec < current.expiresAtSec;
  }

  private findPre(priority: VoicePriority): PooledVoiceRecord | null {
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

      const fireOverBudget = fireCount > this.fireCap;
      const hitOverBudget = hitCount > this.hitCap;
      let overBudgetCandidate: PooledVoiceRecord | null = null;

      for (let i = 0; i < handles.length; i += 1) {
        const handle = handles[i];
        if (handle === undefined || (!isActiveVoiceTimePoisoned(handle) && handle.priority >= priority)) {
          continue;
        }
        const isOverBudget =
          (fireOverBudget && handle.category === VOICE_CATEGORY_FIRE) ||
          (hitOverBudget && handle.category === VOICE_CATEGORY_HIT);
        if (isOverBudget && this.betPre(handle, overBudgetCandidate)) {
          overBudgetCandidate = handle;
        }
        if (this.betPre(handle, fallbackCandidate)) {
          fallbackCandidate = handle;
        }
      }

      return overBudgetCandidate !== null &&
        (fallbackCandidate === null ||
          (!isActiveVoiceTimePoisoned(fallbackCandidate) &&
            (isActiveVoiceTimePoisoned(overBudgetCandidate) ||
              overBudgetCandidate.priority <= fallbackCandidate.priority)))
        ? overBudgetCandidate
        : fallbackCandidate;
    }

    for (let i = 0; i < handles.length; i += 1) {
      const handle = handles[i];
      if (handle === undefined || (!isActiveVoiceTimePoisoned(handle) && handle.priority >= priority)) {
        continue;
      }
      if (this.betPre(handle, fallbackCandidate)) {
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
    const nowSec = this.safeNow();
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
      preemptCandidate = this.findPre(priority);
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
    const finiteDuration = isFiniteNum(totalDurationSec) ? totalDurationSec : 0.05;
    const safeDuration = Math.max(0.012, finiteDuration);
    const tailSec = Math.min(TAIL_FADE_SEC, safeDuration * 0.25);
    const finiteAttack = isFiniteNum(attackSec) ? attackSec : 0.001;
    const safeAttack = Math.max(0.001, Math.min(finiteAttack, safeDuration - tailSec - 0.002));
    const safePeak = safeExpValue(peakGain);
    const finiteSustain = isFiniteNum(sustainSec) && sustainSec > 0 ? sustainSec : 0;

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
      this.addEnv(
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
    const maxHz = this.maxFq();
    const sHz = safeFreqHz(startHz, maxHz);
    freqParam.value = sHz;
    freqParam.setValueAtTime(sHz, safeStart);

    const finiteDur = isFiniteNum(durationSec) ? durationSec : 0.05;
    const safeDur = Math.max(0.005, finiteDur);
    if (midHz !== undefined && endHz !== undefined) {
      const finiteRatio = isFiniteNum(midRatio) ? midRatio : 0.5;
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

  private cfgFlt(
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
    const safeQ = isFiniteNum(spec.q) && spec.q > 0 ? spec.q : 1.0;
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

  private b(
    key: string,
    ms: number,
    priority: VoicePriority,
    flags = 0,
  ): PreparedVoiceSlot | null {
    if ((flags & 2) !== 0) {
      this.nextVoicePan = 0;
    }
    if (!this.canSynthesize()) {
      return null;
    }
    return this.prepareVoiceSlot(key, ms, priority, (flags & 1) !== 0);
  }

  private p(): number {
    return this.nextPitchFactor();
  }

  private x(posX: number): void {
    this.setNextVoicePanFromX(posX);
  }

  private z(): void {
    this.nextVoicePan = 0;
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
      const voiceOutput = this.addPan(ctx, voiceBus, record, voicePan, baseTime);

      for (let i = 0; i < tones.length; i += 1) {
        const tone = tones[i]!;
        const offset =
          tone.startOffsetSec !== undefined && isFiniteNum(tone.startOffsetSec)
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
          this.cfgFlt(filter, tone.filter, startTime, tone.durationSec);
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
          noise.startOffsetSec !== undefined && isFiniteNum(noise.startOffsetSec)
            ? Math.max(0, noise.startOffsetSec)
            : 0;
        const startTime = baseTime + offset;
        const source: AudioBufferSourceNodeLike = ctx.createBufferSource();
        const entry = this.pushBuf(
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
        this.cfgFlt(filter, noise.filter, startTime, noise.durationSec);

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
      this.abortRec(record, acquiredGeneration);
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
      this.abortRec(record, acquiredGeneration);
      return false;
    }

    const hasValidPreemptBeforeStart =
      preemptCandidate !== null &&
      preemptCandidate.inUse &&
      !preemptCandidate.released &&
      !preemptCandidate.fadingOut &&
      preemptCandidate.generation === preemptCandidateGeneration &&
      this.hasAct(preemptCandidate);
    if (!hasValidPreemptBeforeStart && this.activeVoiceHandles.length >= this.maxVoices) {
      this.abortRec(record, acquiredGeneration);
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
      this.abortRec(record, acquiredGeneration);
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
      this.hasAct(preemptCandidate)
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
    if (
      !isFiniteNum(this.lastObservedTimeSec) ||
      this.lastObservedTimeSec < 0 ||
      this.lastObservedTimeSec > MAX_SAFE_AUDIO_TIME_SEC ||
      nowSec < this.lastObservedTimeSec
    ) {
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
            this.dckRaw = nowSec + 0.015 + 0.22 + 0.23;
          } else {
            if (
              !isFiniteNum(this.dckRaw) ||
              this.dckRaw < 0 ||
              this.dckRaw > MAX_SAFE_SCHEDULE_TIME_SEC
            ) {
              this.dckRaw = 0;
            }
            if (
              !isFiniteNum(this.musicHeavyDuckUntilSec) ||
              this.musicHeavyDuckUntilSec < 0 ||
              this.musicHeavyDuckUntilSec > MAX_SAFE_SCHEDULE_TIME_SEC
            ) {
              this.musicHeavyDuckUntilSec = 0;
            }
            if (
              nowSec >= this.dckRaw &&
              (nowSec > MAX_SAFE_MUSIC_TIME_SEC || duckNowSec >= this.musicHeavyDuckUntilSec)
            ) {
              this.musicEngine.triggerDuck(0.62, 0.015, 0.08, 0.26, duckNowSec);
            }
          }
        }
      } catch {
        // Sidechain ducking must never abort or corrupt a committed SFX voice.
      }
    }

    return true;
  }
}
